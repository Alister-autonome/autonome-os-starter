/**
 * Autonome OS Starter as an ordinary Node server: the same router and the same store as on Cloudflare, in one process,
 * with everything kept in one SQLite file. Run `node dist/server.mjs`, or the Docker image.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createAutonomeHandler } from "../handler.js";
import { WorkspaceStore } from "../store.js";
import type { AutonomeEnv, StoreFetcher } from "../types.js";
import { openAiCompatible } from "./ai.js";
import { guardedFetch } from "./fetch-guard.js";
import { NodeRunner } from "./runner.js";
import { durableStorage, openDatabase } from "./sqlite.js";

export const MAX_BODY_BYTES = 10 * 1024 * 1024;
/** The names a server with no PUBLIC_URL answers to. Anything else needs PUBLIC_URL, so a page can't rebind a name to it. */
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

export interface ServerOptions {
  /** The SQLite file. ":memory:" for a throwaway one. */
  database: string;
  port: number;
  host?: string;
  /** process.env, or anything shaped like it. */
  vars: Record<string, string | undefined>;
}

const VAR_NAMES = [
  "WORKSPACE_NAME", "WORKSPACE_TAGLINE", "MCP_API_KEY", "BETTER_AUTH_SECRET", "AUTH_REQUIRED", "ALLOWED_EMAILS",
  "PUBLIC_URL", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
] as const;

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY_BYTES) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Who sent this: the socket, or with TRUST_PROXY the address the proxy in front of us (a load balancer) saw. */
function clientAddress(req: IncomingMessage, trustProxy: boolean): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return (trustProxy && forwarded.length ? forwarded[forwarded.length - 1] : req.socket.remoteAddress) ?? "unknown";
}

export function startServer(options: ServerOptions) {
  const { vars } = options;
  if (options.database !== ":memory:") mkdirSync(dirname(options.database), { recursive: true });
  const db = openDatabase(options.database);
  const durable = new WorkspaceStore(durableStorage(db), {} as AutonomeEnv);
  const store: StoreFetcher = { fetch: (input, init) => durable.fetch(new Request(input, init)) };
  const publicUrl = vars.PUBLIC_URL?.replace(/\/+$/, "");
  const trustProxy = vars.TRUST_PROXY === "true";

  const env: AutonomeEnv = { WORKSPACE_STORE: {} as DurableObjectNamespace, FLOW_FETCH: guardedFetch };
  for (const name of VAR_NAMES) if (vars[name]) env[name] = vars[name];
  if (vars.AI_BASE_URL && vars.AI_MODEL) env.AI = openAiCompatible(vars.AI_BASE_URL, vars.AI_MODEL, vars.AI_API_KEY);
  const runner = new NodeRunner(db, () => ({ store, origin: "", ai: env.AI, fetch: guardedFetch }));
  env.FLOW_RUNS = runner.binding as unknown as AutonomeEnv["FLOW_RUNS"];
  const handler = createAutonomeHandler(() => store);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const base = publicUrl ?? `http://${req.headers.host ?? "localhost"}`;
    const method = req.method ?? "GET";
    if (!METHODS.has(method)) {
      res.writeHead(405, { allow: [...METHODS].join(", ") }).end();
      return;
    }
    // Only a path ("/x?y"). "//evil.example/x" would otherwise be read as another host, and the origin taken from it.
    const target = req.url ?? "/";
    let url: URL;
    try {
      if (!target.startsWith("/") || target.startsWith("//")) throw new TypeError("not a path");
      url = new URL(target, base);
      if (url.origin !== new URL(base).origin) throw new TypeError("wrong origin");
      if (!publicUrl && !LOCAL_HOST.test(url.hostname)) throw new TypeError("set PUBLIC_URL to answer to this name");
    } catch {
      res.writeHead(400).end("Bad request");
      return;
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.startsWith(":") || v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one);
    }
    // The router trusts this header for rate limits, as Cloudflare sets it. Here we set it, whatever the client sent.
    headers.set("cf-connecting-ip", clientAddress(req, trustProxy));
    const body = method === "GET" || method === "HEAD" ? undefined : new Uint8Array(await readBody(req));
    const response = await handler(new Request(url, { method, headers, body }), env);
    const out: Record<string, string | string[]> = {};
    response.headers.forEach((v, k) => {
      if (k !== "set-cookie") out[k] = v;
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(response.status, out);
    if (response.body && method !== "HEAD") for await (const chunk of response.body) res.write(chunk);
    res.end();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (err instanceof BodyTooLarge && !res.headersSent) {
        req.resume(); // the rest is read and dropped; requestTimeout bounds how long that can take
        return void res.writeHead(413, { "content-type": "application/json" }).end('{"error":"That request is too large."}');
      }
      if (res.headersSent || req.destroyed) return void res.destroy();
      console.error(JSON.stringify({ level: "error", message: (err as Error).message }));
      res.writeHead(500, { "content-type": "application/json" }).end('{"error":"Something went wrong on the server."}');
    });
  });
  server.requestTimeout = 120_000;

  const ready = new Promise<number>((resolve) => {
    server.listen(options.port, options.host ?? "0.0.0.0", async () => {
      const port = (server.address() as { port: number }).port;
      const origin = publicUrl ?? `http://localhost:${port}`;
      // Runs that were going when the server stopped carry on, as a Workflow would after a restart.
      await runner.resume(origin).catch(() => 0);
      runner.startScheduler(origin);
      resolve(port);
    });
  });

  async function close(): Promise<void> {
    const closed = new Promise<void>((done) => server.close(() => done()));
    server.closeIdleConnections();
    await Promise.race([closed, new Promise((done) => setTimeout(done, 5_000))]);
    server.closeAllConnections();
    await runner.settle(10_000);
    db.close();
  }

  return { ready, close, runner, store };
}
