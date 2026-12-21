import type { DataRecord, ShellHistoryEntry, StoreFetcher } from "./types.js";

/** Form submissions people sent through a published site. Only the workspace owner may read them. */
export const PRIVATE_COLLECTION = "contacts";

const refuse = (what: string) =>
  Response.json({ error: `Sign in as this workspace's owner to ${what}.`, authRequired: true }, { status: 403 });

/** A built-in command's printout, unless it can list records. Bridge, MCP and AI output belongs to the owner. */
const isPublicHistory = (h: ShellHistoryEntry) =>
  h.mode === "builtin" && !/\brecords\b|\bcontacts\b/i.test(h.command);

/**
 * The store as a signed-out visitor may use it. Used for published sites, for `/mcp` without a key, and for `/api/*`
 * in open demo mode, so no single route (or the AI agent, which goes through the same store) has to remember:
 *
 *  - form submissions and the owner's shell output are never in an answer;
 *  - a saved credential is never used: no command on the owner's shell bridge, no call on a token-protected MCP server;
 *  - connections can't be added, changed or removed: each makes this server call an address of the caller's choosing,
 *    and pointing a saved one somewhere else would hand over its token.
 */
export function publicView(store: StoreFetcher): StoreFetcher {
  return {
    async fetch(input, init) {
      const isRequest = input instanceof Request;
      const path = new URL(isRequest ? input.url : String(input)).pathname;
      const method = (init?.method ?? (isRequest ? input.method : "GET")).toUpperCase();
      const connection = /^\/internal\/(mcp-servers|shell-bridges)(\/|$)/.test(path);

      if (connection && method === "DELETE") return refuse("remove a connection");
      // A new connection makes this server call whatever address it names: not something a stranger may set up.
      if (connection && method === "POST" && /^\/internal\/[a-z-]+$/.test(path)) return refuse("connect an MCP server or shell bridge");

      // Every use of a saved connection starts by reading it with its token here.
      if (connection && /\/secret$/.test(path)) return refuse("use a saved connection");

      const res = await store.fetch(input, init);
      if (!res.ok || method !== "GET") return res;
      if (!(res.headers.get("content-type") ?? "").includes("application/json")) return res;
      const data = (await res.json()) as Record<string, unknown> | null;
      if (data && typeof data === "object") {
        if (Array.isArray(data.records)) {
          data.records = (data.records as DataRecord[]).filter((r) => r.collectionSlug !== PRIVATE_COLLECTION);
        }
        for (const key of ["shellHistory", "history"]) {
          if (Array.isArray(data[key])) data[key] = (data[key] as ShellHistoryEntry[]).filter(isPublicHistory);
        }
        if (Array.isArray(data.mcpServers)) data.mcpServers = [];
        if (Array.isArray(data.shellBridges)) data.shellBridges = [];
        if (data.stats && typeof data.stats === "object") {
          const stats = data.stats as Record<string, unknown>;
          stats.connectedMcpCount = 0;
          stats.discoveredMcpToolsCount = 0;
          stats.shellBridgesCount = 0;
        }
      }
      return Response.json(data, { status: res.status });
    },
  };
}
