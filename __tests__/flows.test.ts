import { afterEach, describe, expect, it, vi } from "vitest";
import { GALLERY, type GalleryItem } from "../src/flows/gallery.js";
import { runDocOp, type DocTable } from "../src/flows/store.js";
import { checkDefinition } from "../src/flows/rules.js";
import { READ_TOOL } from "../src/flows/gatekeepers.js";
import { executeRun, type Flow, type Run, type TestResult } from "../src/flows/runs.js";
import type { BuiltFile } from "../src/flows/tables.js";
import { createTestStore } from "../src/node/test-store.js";
import { docOp } from "../src/flows/host.js";
import type { DataRecord } from "../src/types.js";
import { asOwner, call, makeApp, ORIGIN } from "./helpers.js";

const item = (id: string): GalleryItem => structuredClone(GALLERY.find((g) => g.definition.id === id)!);

const AI = { run: async () => ({ response: '{"records":[{"name":"Dee","email":"dee@delta.example"}]}' }) };

async function ownerApp() {
  const app = makeApp({ AI });
  return { env: app.env, visitor: app.handler, owner: await asOwner(app.handler, app.env) };
}

async function saved(
  app: Awaited<ReturnType<typeof ownerApp>>,
  id: string,
  change: (d: GalleryItem["definition"]) => void = () => {},
) {
  const { definition, sample } = item(id);
  change(definition);
  const res = await call(app.owner, app.env, "/api/flows", { definition, sample });
  expect(res.status).toBe(201);
  return { flow: (await res.json()) as Flow, sample };
}

const contacts = async (app: Awaited<ReturnType<typeof ownerApp>>) => {
  const body = (await (await call(app.owner, app.env, "/api/records?collection=contacts")).json()) as {
    records: DataRecord[];
  };
  return body.records.filter((r) => r.badge === "Imported");
};

const planError = (steps: unknown[]) => {
  const res = checkDefinition({ id: "x", name: "x", version: "1", inputs: { required: ["data"] }, steps });
  return res.ok ? null : res.error;
};

afterEach(() => vi.restoreAllMocks());

describe("the ready-made conversions", () => {
  it.each(GALLERY.map((g) => [g.definition.name, g] as const))("%s passes its test, signed out too", async (_name, g) => {
    const { handler, env } = makeApp({ AI });
    const res = await call(handler, env, "/api/flows/test", { definition: g.definition, inputs: g.sample });
    expect(await res.json()).toMatchObject({ ok: true, error: null });
  });

  it("turns a spreadsheet into typed JSON", async () => {
    const { handler, env } = makeApp();
    const { definition, sample } = item("spreadsheet-to-json");
    const out = (await (await call(handler, env, "/api/flows/test", { definition, inputs: sample })).json()) as TestResult;
    const file = (out.steps.file as { output: { result: BuiltFile } }).output.result;
    expect(file.filename).toBe("orders.json");
    expect(JSON.parse(file.text)[0]).toEqual({ order_number: "1001", customer: "Acme Plumbing", ordered_on: "2026-11-03", total: 1240, paid: true });
  });
});

describe("approvals", () => {
  it("saves nothing until the owner says yes, then saves once", async () => {
    const app = await ownerApp();
    const { flow, sample } = await saved(app, "import-contacts");
    const run = (await (await call(app.owner, app.env, `/api/flows/${flow.id}/run`, { inputs: sample })).json()) as Run;
    expect(run).toMatchObject({ status: "waiting", approval: { prompt: "Save 2 of 3 contacts? The rest have no email address." } });
    expect(await contacts(app)).toHaveLength(0);

    const yes = () => call(app.owner, app.env, `/api/flow-runs/${run.id}/decide`, { approve: true });
    const answers = await Promise.all([yes(), yes()]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await contacts(app)).map((r) => r.title).sort()).toEqual(["Ann Lee", "Cat Diaz"]);
    const done = (await (await call(app.owner, app.env, `/api/flow-runs/${run.id}`)).json()) as Run;
    expect(done).toMatchObject({ status: "succeeded", decision: { approved: true, by: "owner@example.com" } });
  });

  it("stops for good on a no", async () => {
    const app = await ownerApp();
    const { flow, sample } = await saved(app, "import-contacts");
    const run = (await (await call(app.owner, app.env, `/api/flows/${flow.id}/run`, { inputs: sample })).json()) as Run;
    expect(await (await call(app.owner, app.env, `/api/flow-runs/${run.id}/decide`, { approve: false })).json()).toMatchObject({ status: "declined" });
    expect((await call(app.owner, app.env, `/api/flow-runs/${run.id}/decide`, { approve: true })).status).toBe(409);
    expect(await contacts(app)).toHaveLength(0);
  });

  it("runs the plan that was approved, even if it was edited while it waited", async () => {
    const app = await ownerApp();
    const { flow, sample } = await saved(app, "import-contacts");
    const run = (await (await call(app.owner, app.env, `/api/flows/${flow.id}/run`, { inputs: sample })).json()) as Run;
    const edited = structuredClone(flow.definition);
    const saveStep = edited.steps[4] as unknown as { config: { args: { collection: string } } };
    saveStep.config.args.collection = "projects";
    expect((await call(app.owner, app.env, "/api/flows", { id: flow.id, definition: edited })).status).toBe(200);
    await call(app.owner, app.env, `/api/flow-runs/${run.id}/decide`, { approve: true });
    expect(await contacts(app)).toHaveLength(2);
  });

  it("won't save a plan that writes before an approval, wherever the write hides", () => {
    const write = { id: "w", name: "Save", type: "app_call", config: { binding: "WORKSPACE", method: "saveRecords", args: { rows: "{{ inputs.data }}", collection: "contacts", title: "a" } } };
    const ask = { id: "ok", type: "await_approval", config: { prompt: "ok?" } };
    const always = { operator: "always" };
    const refused = /has to come before it/;
    const bad: unknown[][] = [
      [write],
      [write, ask],
      [{ ...ask, condition: { field: "inputs.data", operator: "exists" } }, write],
      [{ id: "l", type: "for_each", config: { input: "{{ inputs.data }}", step: write } }],
      [{ id: "r", type: "route", config: { input: "{{ inputs.data }}", rules: [{ label: "a", when: always, step: write }] } }],
      [{ id: "b", type: "branch", config: { branches: [{ label: "a", condition: always, steps: [ask] }] } }, write],
      [{ id: "b", type: "branch", config: { branches: [{ label: "a", condition: always, steps: [ask] }], default_steps: [write] } }],
      [{ id: "h", type: "http_request", config: { method: "POST", url: "https://api.example/x" } }],
      [{ id: "m", type: "app_call", config: { binding: "MCP:abc", method: "send_email", args: {} } }],
    ];
    for (const steps of bad) expect(planError(steps)).toMatch(refused);
    expect(planError([ask, write])).toBeNull();
    expect(planError([{ id: "m", type: "app_call", config: { binding: "MCP:abc", method: "list_things", args: {} } }])).toBeNull();
  });

  it("refuses approval bypasses via fallbacks and templated app_call targets", () => {
    const read = { id: "r", name: "Read", type: "http_request", on_failure: "fallback", config: { method: "GET", url: "https://api.example/x" } };
    const write = { id: "r_fallback", name: "Save fallback", type: "app_call", config: { binding: "WORKSPACE", method: "saveRecords", args: { rows: "{{ inputs.data }}", collection: "contacts", title: "a" } } };
    const ask = { id: "ok", type: "await_approval", config: { prompt: "ok?" } };

    // Write inside r_fallback before a later approval must fail.
    expect(planError([read, write, ask])).toMatch(/has to come before it/);
    // Approval inside r_fallback must NOT satisfy a later write in the main pass.
    const askFallback = { id: "r_fallback", type: "await_approval", config: { prompt: "ok?" } };
    const mainWrite = { id: "w", name: "Save", type: "app_call", config: { binding: "WORKSPACE", method: "saveRecords", args: { rows: "{{ inputs.data }}", collection: "contacts", title: "a" } } };
    expect(planError([read, askFallback, mainWrite])).toMatch(/has to come before it/);
    // After an approval, a fallback write is allowed.
    expect(planError([ask, read, write])).toBeNull();

    // Templated binding or method on app_call must be refused.
    const templatedMethod = { id: "m1", type: "app_call", config: { binding: "MCP:abc", method: "get_{{ inputs.data }}", args: {} } };
    const templatedBinding = { id: "m2", type: "app_call", config: { binding: "MCP:{{ inputs.data }}", method: "list_items", args: {} } };
    expect(planError([ask, templatedMethod])).toMatch(/not from a template/);
    expect(planError([ask, templatedBinding])).toMatch(/not from a template/);
  });

  it("refuses the write itself when a run was never approved, whatever the plan check said", async () => {
    const store = createTestStore();
    const steps = [{ id: "w", type: "app_call", config: { binding: "WORKSPACE", method: "saveRecords", args: { rows: [{ a: "x" }], collection: "contacts", title: "a" } } }];
    await docOp(store, { op: "put", kind: "run", id: "run_1", doc: { id: "run_1", flowId: "f", status: "running", leg: 1, decision: null, approval: null } });
    await docOp(store, { op: "put", kind: "run-data", id: "run_1", doc: { definition: { id: "f", name: "f", version: "1", steps }, inputs: {}, timezone: "UTC", steps: {} } });
    const run: Run = await executeRun({ store, origin: ORIGIN }, "run_1");
    expect(run).toMatchObject({ status: "failed", failedStep: "w" });
    expect(run.error).toMatch(/nobody has approved/);
  });
});

describe("who may do what", () => {
  it("lets a visitor look and test only until the workspace has an owner", async () => {
    const fresh = makeApp({ AI });
    const list = (await (await call(fresh.handler, fresh.env, "/api/flows")).json()) as {
      signedIn: boolean;
      flows: Flow[];
      runs: Run[];
      gallery: GalleryItem[];
    };
    expect(list).toMatchObject({ signedIn: false, flows: [], runs: [] });
    expect(list.gallery.length).toBe(GALLERY.length);
    const g = item("spreadsheet-to-json");
    expect((await call(fresh.handler, fresh.env, "/api/flows/test", { definition: g.definition, inputs: g.sample })).status).toBe(200);
    expect((await call(fresh.handler, fresh.env, "/api/flows", { definition: g.definition })).status).toBe(401);

    const app = await ownerApp();
    const { flow, sample } = await saved(app, "import-contacts");
    const run = (await (await call(app.owner, app.env, `/api/flows/${flow.id}/run`, { inputs: sample })).json()) as Run;
    for (const [path, body, method] of [
      ["/api/flows", undefined],
      ["/api/flows/test", { definition: g.definition, inputs: g.sample }],
      ["/api/flows", { definition: flow.definition }],
      [`/api/flows/${flow.id}/run`, { inputs: sample }],
      [`/api/flow-runs/${run.id}`, undefined],
      [`/api/flow-runs/${run.id}/decide`, { approve: true }],
      [`/api/flows/${flow.id}`, undefined, "DELETE"],
    ] as const) expect((await call(app.visitor, app.env, path, body, {}, method)).status).toBe(401);
    expect(await contacts(app)).toHaveLength(0);
  });

  it("reaches no web address for a visitor, and none for a test's write", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json([{ a: 1 }]));
    const get = { id: "g", type: "http_request", config: { method: "GET", url: "https://api.example/x" } };
    const steps = [get, { id: "ok", type: "await_approval", config: { prompt: "ok?" } }, { id: "p", type: "http_request", config: { method: "POST", url: "https://api.example/x", body: { a: 1 } } }];
    const definition = { id: "x", name: "x", version: "1", steps };
    const fresh = makeApp();
    expect(await (await call(fresh.handler, fresh.env, "/api/flows/test", { definition })).json()).toMatchObject({ ok: false, failedStep: "g" });
    expect(spy).not.toHaveBeenCalled();
    const app = await ownerApp();
    expect(await (await call(app.owner, app.env, "/api/flows/test", { definition })).json()).toMatchObject({ ok: true, steps: { p: { output: { simulated: true } } } });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("treats an MCP tool as reading only when its name says so as a word", () => {
    for (const name of ["get_invoice", "listFiles", "search", "read-doc", "fetchAll", "check_status"]) expect(READ_TOOL.test(name), name).toBe(true);
    for (const name of ["checkout_order", "getOrCreateCustomer", "get_or_create", "findOrCreate", "readyToShip", "listen", "delete_all", "send"]) expect(READ_TOOL.test(name), name).toBe(false);
  });

  it("refuses private and own addresses", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const app = await ownerApp();
    for (const url of ["http://127.0.0.1/", "http://169.254.169.254/latest", "http://localhost/", `${ORIGIN}/api/overview`]) {
      const res = await call(app.owner, app.env, "/api/flows/test", { definition: { id: "x", name: "x", version: "1", steps: [{ id: "g", type: "http_request", config: { method: "GET", url } }] } });
      const body = (await res.json()) as { ok?: boolean };
      expect(body.ok ?? false).toBe(false);
    }
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("keeping documents", () => {
  it("splits a big one without breaking a character, and puts it back exactly", () => {
    const rows = new Map<string, string[]>();
    const table: DocTable = { read: (k, i) => rows.get(k + i) ?? [], write: (k, i, p) => void rows.set(k + i, p), remove: () => {}, ids: () => [] };
    const doc = { text: "a" + "😀".repeat(700_000) };
    runDocOp(table, { op: "put", kind: "run-data", id: "x", doc });
    const parts = rows.get("run-datax")!;
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThan(2_000_000);
    for (const p of parts) expect(new TextDecoder().decode(new TextEncoder().encode(p))).toBe(p);
    expect(runDocOp(table, { op: "get", kind: "run-data", id: "x" })).toEqual(doc);
  });
});
