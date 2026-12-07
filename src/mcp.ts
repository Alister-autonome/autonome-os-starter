import { DEFAULT_SITE_SLUG } from "./store-utils.js";
import type {
  McpServerRecord,
  McpServerWithSecret,
  McpToolSpec,
  StoreFetcher,
  TemplateId,
  WorkspaceOverview,
} from "./types.js";

const MCP_PROTOCOL_VERSION = "2025-03-26";

async function storeJson<T>(
  store: StoreFetcher,
  origin: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const target = `https://store${path}${sep}origin=${encodeURIComponent(origin)}`;
  const res = await store.fetch(target, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Store error (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export const WORKSPACE_MCP_TOOLS: Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> = [
  {
    name: "list_sites",
    description: "List all published websites hosted in Autonome OS.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "switch_template",
    description: "Switch a site's visual template layout (draft or immediate publish).",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        templateId: {
          type: "string",
          enum: [
            "atelier-studio",
            "saas-prism",
            "obsidian-noir",
            "directory-hub",
            "founder-folio",
            "kinetic-launch",
          ],
        },
        publish: { type: "boolean" },
      },
      required: ["templateId"],
    },
  },
  {
    name: "update_site_config",
    description: "Update branding, headline, accent color, CTA label, or collection filter.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        brandName: { type: "string" },
        tagline: { type: "string" },
        heroHeadline: { type: "string" },
        heroSubheadline: { type: "string" },
        ctaLabel: { type: "string" },
        accentColor: { type: "string" },
        publish: { type: "boolean" },
      },
    },
  },
  {
    name: "update_custom_code",
    description: "Inject sanitized custom HTML above the hero or custom CSS rules.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        customCss: { type: "string" },
        customHtml: { type: "string" },
        publish: { type: "boolean" },
      },
    },
  },
  {
    name: "publish_site",
    description: "Publish the target site live at /sites/<slug>.",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string" } },
    },
  },
  {
    name: "list_records",
    description: "List records from SQLite Data Collections (optionally filtered by collectionSlug).",
    inputSchema: {
      type: "object",
      properties: { collectionSlug: { type: "string" } },
    },
  },
  {
    name: "upsert_record",
    description: "Create or update a record in a Data Collection (projects, services, contacts).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        collectionSlug: { type: "string" },
        title: { type: "string" },
        subtitle: { type: "string" },
        summary: { type: "string" },
        badge: { type: "string" },
        metric: { type: "string" },
        featured: { type: "boolean" },
      },
      required: ["title"],
    },
  },
  {
    name: "delete_record",
    description: "Delete a record by ID from Data Collections.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "list_workflows",
    description: "List saved AI site automation workflows across published sites.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "ping_workspace",
    description: "Verify connectivity and inspect high-level workspace stats.",
    inputSchema: { type: "object", properties: {} },
  },
];

function jsonRpcResult(id: unknown, result: unknown, status = 200): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result }, { status });
}

function jsonRpcError(id: unknown, code: number, message: string, status = 200): Response {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
    { status },
  );
}

function checkMcpAuth(request: Request, mcpApiKey?: string): boolean {
  if (!mcpApiKey?.trim()) return true;
  const auth = request.headers.get("authorization") || "";
  return auth.trim() === `Bearer ${mcpApiKey.trim()}`;
}

export async function handleBuiltInMcpRequest(
  request: Request,
  store: StoreFetcher,
  origin: string,
  mcpApiKey?: string,
): Promise<Response> {
  if (!checkMcpAuth(request, mcpApiKey)) {
    return Response.json(
      { error: "Unauthorized — set Authorization: Bearer <MCP_API_KEY>" },
      { status: 401 },
    );
  }

  if (request.method === "GET") {
    return Response.json({
      name: "autonome-os-mcp",
      version: "1.0.0",
      protocolVersion: MCP_PROTOCOL_VERSION,
      endpoint: `${origin}/mcp`,
      authRequired: Boolean(mcpApiKey?.trim()),
      tools: WORKSPACE_MCP_TOOLS,
      clientSnippet: {
        mcpServers: {
          "autonome-os": {
            url: `${origin}/mcp`,
            ...(mcpApiKey?.trim()
              ? { headers: { Authorization: "Bearer YOUR_MCP_API_KEY" } }
              : {}),
          },
        },
      },
    });
  }

  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonRpcError(null, -32700, "Invalid JSON-RPC payload", 400);
  }

  const rpcId = body.id ?? null;
  const method = body.method ?? "";
  const params = body.params ?? {};

  if (method === "notifications/initialized") {
    return new Response(null, { status: 204 });
  }

  if (method === "initialize") {
    return jsonRpcResult(rpcId, {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: { name: "autonome-os-mcp", version: "1.0.0" },
    });
  }

  if (method === "ping") {
    return jsonRpcResult(rpcId, { ok: true, timestamp: new Date().toISOString() });
  }

  if (method === "tools/list") {
    return jsonRpcResult(rpcId, { tools: WORKSPACE_MCP_TOOLS });
  }

  if (method === "resources/list") {
    const overview = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
    return jsonRpcResult(rpcId, {
      resources: [
        {
          uri: "autonome://overview",
          name: "Workspace Overview",
          mimeType: "application/json",
        },
        ...overview.sites.map((s) => ({
          uri: `autonome://sites/${s.slug}`,
          name: `${s.config.brandName} (/${s.slug})`,
          mimeType: "application/json",
        })),
      ],
    });
  }

  if (method === "resources/read") {
    const uri = String(params.uri ?? "");
    const overview = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
    if (uri === "autonome://overview") {
      return jsonRpcResult(rpcId, {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(overview, null, 2) }],
      });
    }
    const siteMatch = uri.match(/^autonome:\/\/sites\/([a-zA-Z0-9_-]+)$/);
    if (siteMatch) {
      const site = overview.sites.find((s) => s.slug === siteMatch[1]);
      if (!site) return jsonRpcError(rpcId, -32602, `Site not found: ${siteMatch[1]}`);
      return jsonRpcResult(rpcId, {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(site, null, 2) }],
      });
    }
    return jsonRpcError(rpcId, -32602, `Unknown resource URI: ${uri}`);
  }

  if (method === "tools/call") {
    const toolName = String(params.name ?? "");
    const args = (params.arguments as Record<string, unknown>) ?? {};
    const textReply = (payload: unknown) =>
      jsonRpcResult(rpcId, {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      });

    try {
      if (toolName === "ping_workspace" || toolName === "list_sites" || toolName === "list_workflows") {
        const ov = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
        if (toolName === "ping_workspace") return textReply({ workspace: ov.workspace, stats: ov.stats });
        if (toolName === "list_sites") return textReply(ov.sites);
        return textReply(ov.workflows);
      }

      if (toolName === "list_records") {
        const col = typeof args.collectionSlug === "string" ? args.collectionSlug : "";
        const q = col ? `?collection=${encodeURIComponent(col)}` : "";
        return textReply(await storeJson(store, origin, `/internal/records${q}`));
      }

      if (toolName === "upsert_record") {
        const created = await storeJson(store, origin, "/internal/records", {
          method: "POST",
          body: JSON.stringify(args),
        });
        return textReply(created);
      }

      if (toolName === "delete_record") {
        const id = String(args.id ?? "");
        return textReply(
          await storeJson(store, origin, `/internal/records/${encodeURIComponent(id)}`, {
            method: "DELETE",
          }),
        );
      }

      if (
        toolName === "switch_template" ||
        toolName === "update_site_config" ||
        toolName === "update_custom_code" ||
        toolName === "publish_site"
      ) {
        const slug = typeof args.slug === "string" && args.slug.trim() ? args.slug.trim() : DEFAULT_SITE_SLUG;
        const route = args.publish === false ? "/internal/sites/draft" : "/internal/sites/publish";
        const body: Record<string, unknown> = { slug };
        if (toolName === "switch_template") {
          body.templateId = args.templateId as TemplateId;
        } else if (toolName === "update_site_config") {
          const { slug: _s, publish: _p, ...cfg } = args;
          body.config = cfg;
        } else if (toolName === "update_custom_code") {
          if (args.customCss !== undefined) body.customCss = args.customCss;
          if (args.customHtml !== undefined) body.customHtml = args.customHtml;
        }
        return textReply(
          await storeJson(store, origin, route, { method: "POST", body: JSON.stringify(body) }),
        );
      }

      return jsonRpcError(rpcId, -32601, `Unknown tool: ${toolName}`);
    } catch (err) {
      return jsonRpcResult(rpcId, {
        isError: true,
        content: [{ type: "text", text: (err as Error).message }],
      });
    }
  }

  return jsonRpcError(rpcId, -32601, `Unsupported MCP method: ${method}`);
}

/** Parses either application/json or SSE text/event-stream JSON-RPC frames. */
async function parseMcpHttpResponse(res: Response): Promise<{
  jsonrpc?: string;
  result?: unknown;
  error?: { code?: number; message?: string };
}> {
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`Remote MCP HTTP ${res.status}: ${raw.slice(0, 240)}`);
  }
  if (ctype.includes("text/event-stream") || raw.trimStart().startsWith("event:") || raw.trimStart().startsWith("data:")) {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== "[DONE]");
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(dataLines[i]!) as {
          jsonrpc?: string;
          result?: unknown;
          error?: { code?: number; message?: string };
        };
      } catch {
        // inspect earlier event frame
      }
    }
    throw new Error("Remote MCP SSE stream contained no valid JSON-RPC payload.");
  }
  return JSON.parse(raw) as {
    jsonrpc?: string;
    result?: unknown;
    error?: { code?: number; message?: string };
  };
}

function buildRemoteHeaders(server: McpServerWithSecret, sessionId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (server.authToken?.trim()) {
    const hdr = server.authHeader?.trim() || "Authorization";
    headers[hdr] =
      hdr.toLowerCase() === "authorization" && !/^bearer\s+/i.test(server.authToken.trim())
        ? `Bearer ${server.authToken.trim()}`
        : server.authToken.trim();
  }
  if (sessionId) headers["mcp-session-id"] = sessionId;
  return headers;
}

async function rpcRemote(
  server: McpServerWithSecret,
  method: string,
  params: Record<string, unknown>,
  sessionId?: string,
): Promise<{ payload: Awaited<ReturnType<typeof parseMcpHttpResponse>>; sessionId?: string }> {
  const res = await fetch(server.endpointUrl, {
    method: "POST",
    headers: buildRemoteHeaders(server, sessionId),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      method,
      params,
    }),
  });
  const nextSession = res.headers.get("mcp-session-id") || sessionId;
  const payload = await parseMcpHttpResponse(res);
  if (payload.error) {
    throw new Error(`Remote MCP error (${payload.error.code ?? -1}): ${payload.error.message ?? "Unknown"}`);
  }
  return { payload, sessionId: nextSession };
}

export async function discoverRemoteMcpServer(
  store: StoreFetcher,
  origin: string,
  serverId: string,
): Promise<McpServerRecord> {
  const server = await storeJson<McpServerWithSecret>(
    store,
    origin,
    `/internal/mcp-servers/${encodeURIComponent(serverId)}/secret`,
  );

  try {
    let sessionId: string | undefined;
    try {
      const initRes = await rpcRemote(server, "initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "autonome-os-starter", version: "1.0.0" },
      });
      sessionId = initRes.sessionId;
    } catch {
      // Some lightweight HTTP JSON-RPC servers skip `initialize` and accept `tools/list` directly.
    }

    const listRes = await rpcRemote(server, "tools/list", {}, sessionId);
    const result = (listRes.payload.result ?? {}) as { tools?: Array<Record<string, unknown>> };
    const tools: McpToolSpec[] = Array.isArray(result.tools)
      ? result.tools.map((t) => ({
          name: String(t.name ?? "unnamed_tool"),
          description: String(t.description ?? ""),
          inputSchema:
            typeof t.inputSchema === "object" && t.inputSchema !== null
              ? (t.inputSchema as Record<string, unknown>)
              : undefined,
        }))
      : [];

    return await storeJson<McpServerRecord>(
      store,
      origin,
      `/internal/mcp-servers/${encodeURIComponent(server.id)}/tools`,
      {
        method: "POST",
        body: JSON.stringify({ tools, lastError: null }),
      },
    );
  } catch (err) {
    await storeJson<McpServerRecord>(
      store,
      origin,
      `/internal/mcp-servers/${encodeURIComponent(server.id)}/tools`,
      {
        method: "POST",
        body: JSON.stringify({ tools: server.tools, lastError: (err as Error).message }),
      },
    );
    throw err;
  }
}

export async function invokeRemoteMcpTool(
  store: StoreFetcher,
  origin: string,
  serverIdOrName: string,
  toolName: string,
  args: Record<string, unknown> = {},
): Promise<{ serverName: string; toolName: string; result: unknown }> {
  const overview = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
  const target = overview.mcpServers.find(
    (s) =>
      s.id === serverIdOrName ||
      s.name.toLowerCase() === serverIdOrName.toLowerCase(),
  );
  if (!target) {
    throw new Error(`Connected MCP server "${serverIdOrName}" not found.`);
  }
  const server = await storeJson<McpServerWithSecret>(
    store,
    origin,
    `/internal/mcp-servers/${encodeURIComponent(target.id)}/secret`,
  );

  let sessionId: string | undefined;
  try {
    const initRes = await rpcRemote(server, "initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "autonome-os-starter", version: "1.0.0" },
    });
    sessionId = initRes.sessionId;
  } catch {
    // Allow direct tools/call if server is stateless
  }

  const callRes = await rpcRemote(
    server,
    "tools/call",
    { name: toolName, arguments: args },
    sessionId,
  );
  return {
    serverName: server.name,
    toolName,
    result: callRes.payload.result,
  };
}
