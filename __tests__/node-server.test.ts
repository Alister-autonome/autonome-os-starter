import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import net from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GALLERY } from "../src/flows/gallery.js";
import { docOp } from "../src/flows/host.js";
import type { Flow, Run } from "../src/flows/runs.js";
import { guardedFetch } from "../src/node/fetch-guard.js";
import { MAX_BODY_BYTES, startServer } from "../src/node/server.js";
import type { DataRecord } from "../src/types.js";

const dirs: string[] = [];
const servers: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function boot(database: string, vars: Record<string, string> = {}) {
  const app = startServer({ database, port: 0, host: "127.0.0.1", vars: { AUTH_REQUIRED: "true", ...vars } });
  servers.push(app);
  const base = `http://127.0.0.1:${await app.ready}`;
  let cookie = "";
  const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", origin: base, cookie, ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    return res;
  };
  return { app, base, call };
}

const tempDb = () => {
  const dir = mkdtempSync(join(tmpdir(), "autonome-"));
  dirs.push(dir);
  return join(dir, "data", "autonome.sqlite");
};

async function until<T>(get: () => Promise<T>, done: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const v = await get();
    if (done(v)) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

describe("the Node server", () => {
  it("runs a workflow through approval, and keeps everything when it restarts", async () => {
    const database = tempDb();
    const first = await boot(database);
    expect((await first.call("/api/overview")).status).toBe(401);
    expect((await first.call("/api/auth/sign-up/email", { name: "Me", email: "me@example.com", password: "password12345" })).status).toBe(200);
    const g = structuredClone(GALLERY.find((x) => x.definition.id === "import-contacts")!);
    const flow = (await (await first.call("/api/flows", { definition: g.definition, sample: g.sample })).json()) as Flow;
    const run = (await (await first.call(`/api/flows/${flow.id}/run`, { inputs: g.sample })).json()) as Run;
    const read = async () => (await (await first.call(`/api/flow-runs/${run.id}`)).json()) as Run;
    expect((await until(read, (r) => r.status !== "running")).status).toBe("waiting");
    await first.app.close();
    servers.length = 0;

    const second = await boot(database);
    await second.call("/api/auth/sign-in/email", { email: "me@example.com", password: "password12345" });
    expect((await second.call(`/api/flow-runs/${run.id}/decide`, { approve: true })).status).toBe(200);
    const done = await until(async () => (await (await second.call(`/api/flow-runs/${run.id}`)).json()) as Run, (r) => r.status !== "running");
    expect(done.status).toBe("succeeded");
    const records = (await (await second.call("/api/records?collection=contacts")).json()) as { records: DataRecord[] };
    expect(records.records.filter((r) => r.badge === "Imported")).toHaveLength(2);
  });

  it("carries on a run the last stop cut short", async () => {
    const database = tempDb();
    const first = await boot(database);
    const { definition, sample } = GALLERY.find((x) => x.definition.id === "spreadsheet-to-json")!;
    const run = { id: "run_cut", flowId: "f", flowName: "x", status: "running", leg: 1, decision: null, approval: null, startedBy: "me", startedAt: new Date().toISOString() };
    await docOp(first.app.store, { op: "put", kind: "run-data", id: run.id, doc: { definition, inputs: sample, timezone: "UTC", steps: {}, outputs: null } });
    await docOp(first.app.store, { op: "put", kind: "run", id: run.id, doc: run });
    await first.app.close();
    servers.length = 0;

    const second = await boot(database);
    const after = await until(() => docOp<Run>(second.app.store, { op: "get", kind: "run", id: run.id }), (r) => r.status !== "running");
    expect(after.status).toBe("succeeded");
  });

  it("turns away what it shouldn't take", async () => {
    const { base, call } = await boot(tempDb());
    expect((await call("/api/health")).status).toBe(200);
    expect((await call("/api/flows/test", "x".repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
    const raw = (line: string, host = "127.0.0.1") =>
      new Promise<string>((resolve, reject) => {
        const s = net.connect(Number(new URL(base).port), "127.0.0.1", () => s.end(`${line}\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
        let out = "";
        s.on("data", (d) => (out += d)).on("end", () => resolve(out.split("\r\n")[0] ?? "")).on("error", reject);
      });
    expect(await raw("GET //evil.example/api/health HTTP/1.1")).toContain("400");
    expect(await raw("TRACE / HTTP/1.1")).toContain("405");
    // A name that isn't this computer's (DNS rebinding) is refused unless PUBLIC_URL says it's ours.
    expect(await raw("GET /api/health HTTP/1.1", "evil.example")).toContain("400");
    expect(await raw("GET /api/health HTTP/1.1", "localhost:1234")).toContain("200");
    const named = await boot(tempDb(), { PUBLIC_URL: "http://app.example" });
    expect((await named.call("/api/health")).status).toBe(200);
  });

  it("keeps a workflow's web calls off private networks", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://[::127.0.0.1]/",
      "http://169.254.169.254/latest/meta-data",
      "http://localhost:1/",
      "http://10.0.0.1/",
      "ftp://example.com/",
    ]) {
      await expect(guardedFetch(url)).rejects.toThrow();
    }
  });
});
