import { DEFAULT_SITE_SLUG, validateAuthHeaderName, validateRemoteEndpointUrl } from "./store-utils.js";
import { publicView } from "./public-view.js";
import { GALLERY } from "./flows/gallery.js";
import { catalog } from "./flows/gatekeepers.js";
import { docOp } from "./flows/host.js";
import { deleteFlow, definitionFrom, saveFlow, timezoneOf } from "./flows/routes.js";
import { STEP_TYPES, checkDefinition, describeSteps } from "./flows/rules.js";
import {
  checkInputs,
  clearDedupe,
  listDedupeCounts,
  startRun,
  testFlow,
  type Flow,
  type Run,
  type RunData,
  type RunDeps,
} from "./flows/runs.js";
import { condense, summariseRunForAi } from "./flows/run-summary.js";
import { flowSuggestionsFor } from "./flows/suggestions.js";
import { getSchedule, saveSchedule } from "./flows/triggers.js";
import { getFlowVersion, listFlowVersions } from "./flows/versions.js";
import type {
  McpServerRecord,
  McpServerWithSecret,
  McpToolSpec,
  StoreFetcher,
  TemplateId,
  WorkersAiBinding,
  WorkspaceOverview,
} from "./types.js";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const MAX_MCP_REQUEST_BYTES = 1_500_000;
const MAX_MCP_RESPONSE_BYTES = 2 * 1024 * 1024;
const REMOTE_MCP_TIMEOUT_MS = 30_000;
const MAX_DISCOVERED_TOOLS = 200;

const stripControl = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error("Remote MCP response exceeded 2 MB limit.");
    }
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Remote MCP response exceeded 2 MB limit.");
    }
    text += decoder.decode(value, { stream: true });
  }
}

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
  // Collaborative data workflow tools (OpenFilm-style: agents draft/test/inspect; humans approve writes in Studio UI).
  {
    name: "list_gatekeepers",
    description: "Discover available workflow step types, Gatekeepers (Convert, Workspace, connected MCP servers), collections, and ready-made gallery templates.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "check_flow",
    description: "Validate a workflow definition and check approval rules, returning human-readable step descriptions and any step needing await_approval.",
    inputSchema: {
      type: "object",
      properties: { definition: { type: "object", description: "Workflow definition JSON." } },
      required: ["definition"],
    },
  },
  {
    name: "test_flow",
    description: "Dry-run a workflow definition (or saved flowId when authenticated) on sample inputs. Changes nothing and holds back writes.",
    inputSchema: {
      type: "object",
      properties: {
        definition: { type: "object", description: "Workflow definition JSON (optional if flowId is given)." },
        flowId: { type: "string", description: "Saved workflow id (requires MCP_API_KEY)." },
        inputs: { type: "object", description: "Input values by name, e.g. { data: 'csv...' }." },
        timezone: { type: "string", description: "IANA timezone, defaults to UTC." },
        forEachLimit: { type: "number", description: "Optional cap on items processed per loop in this test." },
        compact: { type: "boolean", description: "When true, condenses large lists in step outputs to 1 example + count." },
      },
    },
  },
  {
    name: "list_flows",
    description: "List all saved data workflows in this workspace.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_flow",
    description: "Read a single saved data workflow by id, including its definition and sample data.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "save_flow",
    description: "Create or update a saved data workflow. Enforces all Gatekeeper and approval rules before saving.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Existing flow_... id to update (omit to create a new workflow)." },
        definition: { type: "object", description: "Workflow definition JSON." },
        sample: { type: "object", description: "Optional sample inputs saved with the workflow (max 100 KB)." },
      },
      required: ["definition"],
    },
  },
  {
    name: "delete_flow",
    description: "Delete a saved data workflow, its finished runs, and its dedupe keys. Refuses while a run is running or waiting.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "run_flow",
    description: "Start a real run of a saved workflow. Runs that reach an await_approval step pause for human approval in the Studio UI; agents cannot approve runs.",
    inputSchema: {
      type: "object",
      properties: {
        flowId: { type: "string" },
        inputs: { type: "object" },
        timezone: { type: "string" },
      },
      required: ["flowId"],
    },
  },
  {
    name: "list_flow_runs",
    description: "List workflow runs (newest first), optionally filtered by flowId, status, and limit.",
    inputSchema: {
      type: "object",
      properties: {
        flowId: { type: "string" },
        status: { type: "string", enum: ["running", "waiting", "succeeded", "failed", "declined"] },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "get_flow_run",
    description: "Inspect a workflow run's status, step outputs, data problems, charts, summary, and approval prompt.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        compact: { type: "boolean", description: "When true, condenses large lists in step outputs to 1 example + count." },
      },
      required: ["id"],
    },
  },
  {
    name: "get_flow_schedule",
    description: "Read a saved workflow's cron schedule, next run time, and failure auto-pause state.",
    inputSchema: {
      type: "object",
      properties: { flowId: { type: "string" } },
      required: ["flowId"],
    },
  },
  {
    name: "set_flow_schedule",
    description: "Enable, update, or pause a workflow's 5-field cron schedule (minimum interval 15 minutes).",
    inputSchema: {
      type: "object",
      properties: {
        flowId: { type: "string" },
        enabled: { type: "boolean" },
        cron: { type: "string", description: "5-field cron expression, e.g. '0 9 * * 1-5'." },
        timezone: { type: "string", description: "IANA timezone, e.g. 'Australia/Sydney' or 'UTC'." },
        inputs: { type: "object", description: "Optional inputs used when the schedule fires (defaults to sample)." },
      },
      required: ["flowId", "enabled", "cron"],
    },
  },
  {
    name: "list_flow_versions",
    description: "List saved version history and plain-English step diffs for a workflow.",
    inputSchema: {
      type: "object",
      properties: { flowId: { type: "string" } },
      required: ["flowId"],
    },
  },
  {
    name: "restore_flow_version",
    description: "Restore a previous saved version of a workflow (recorded as a new version).",
    inputSchema: {
      type: "object",
      properties: { flowId: { type: "string" }, versionId: { type: "string" } },
      required: ["flowId", "versionId"],
    },
  },
  {
    name: "clear_flow_dedupe",
    description: "List or clear remembered dedupe keys for a workflow (or a single loop stepId).",
    inputSchema: {
      type: "object",
      properties: {
        flowId: { type: "string" },
        stepId: { type: "string", description: "Optional loop step id to clear only that loop's keys." },
        dryRun: { type: "boolean", description: "When true, returns counts without deleting keys." },
      },
      required: ["flowId"],
    },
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

/** Compares two secrets without the time taken saying how much of them matched. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= (x[i] as number) ^ (y[i] as number);
  return diff === 0;
}

/** What a caller without MCP_API_KEY may still do in open demo mode: look, never change. */
const READ_ONLY_TOOLS = new Set([
  "ping_workspace",
  "list_sites",
  "list_workflows",
  "list_records",
  "list_gatekeepers",
  "check_flow",
  "test_flow",
]);

export interface McpFlowDeps {
  ai?: WorkersAiBinding;
  fetch?: typeof fetch;
  launch?: RunDeps["launch"];
}

export async function handleBuiltInMcpRequest(
  request: Request,
  fullStore: StoreFetcher,
  origin: string,
  access: { apiKey?: string; /** AUTH_REQUIRED=true: no key means no access at all. */ locked: boolean },
  flowDeps: McpFlowDeps = {},
): Promise<Response> {
  const key = access.apiKey?.trim();
  const trusted = Boolean(key) && (await sameSecret((request.headers.get("authorization") || "").trim(), `Bearer ${key}`));
  if (!trusted && (key || access.locked)) {
    return Response.json(
      {
        error: key
          ? "Unauthorized — set Authorization: Bearer <MCP_API_KEY>"
          : "This workspace is locked. Set the MCP_API_KEY secret to use /mcp.",
      },
      { status: 401 },
    );
  }
  const store = trusted ? fullStore : publicView(fullStore);
  const visibleTools = trusted
    ? WORKSPACE_MCP_TOOLS
    : WORKSPACE_MCP_TOOLS.filter((t) => READ_ONLY_TOOLS.has(t.name));

  if (request.method === "GET") {
    return Response.json({
      name: "autonome-os-mcp",
      version: "1.0.0",
      protocolVersion: MCP_PROTOCOL_VERSION,
      endpoint: `${origin}/mcp`,
      authRequired: Boolean(key?.trim()),
      tools: visibleTools,
      clientSnippet: {
        mcpServers: {
          "autonome-os": {
            url: `${origin}/mcp`,
            ...(key?.trim()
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

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_MCP_REQUEST_BYTES) {
    return Response.json({ error: "MCP request payload too large (max 1.5 MB)." }, { status: 413 });
  }

  let body: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    body = JSON.parse(rawBody) as typeof body;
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
    return jsonRpcResult(rpcId, { tools: visibleTools });
  }

  if (method === "resources/list") {
    const overview = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
    const resources = [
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
    ];
    if (trusted) {
      const flows = await docOp<Flow[]>(store, { op: "list", kind: "flow" });
      resources.push({
        uri: "autonome://flows",
        name: "Saved Workflows",
        mimeType: "application/json",
      });
      for (const f of flows) {
        resources.push({
          uri: `autonome://flows/${f.id}`,
          name: `${f.definition.name} (${f.id})`,
          mimeType: "application/json",
        });
      }
    }
    return jsonRpcResult(rpcId, { resources });
  }

  if (method === "resources/read") {
    const uri = String(params.uri ?? "");
    const overview = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
    if (uri === "autonome://overview") {
      return jsonRpcResult(rpcId, {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(overview, null, 2) }],
      });
    }
    if (uri === "autonome://flows") {
      if (!trusted) return jsonRpcError(rpcId, -32001, "Set the MCP_API_KEY secret and send it to read saved workflows.");
      const flows = await docOp<Flow[]>(store, { op: "list", kind: "flow" });
      return jsonRpcResult(rpcId, {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(flows, null, 2) }],
      });
    }
    const flowMatch = uri.match(/^autonome:\/\/flows\/(flow_[a-z0-9]+)$/);
    if (flowMatch) {
      if (!trusted) return jsonRpcError(rpcId, -32001, "Set the MCP_API_KEY secret and send it to read saved workflows.");
      const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowMatch[1]! });
      if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowMatch[1]}`);
      return jsonRpcResult(rpcId, {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(flow, null, 2) }],
      });
    }
    const runMatch = uri.match(/^autonome:\/\/runs\/(run_[a-z0-9]+)$/);
    if (runMatch) {
      if (!trusted) return jsonRpcError(rpcId, -32001, "Set the MCP_API_KEY secret and send it to read workflow runs.");
      const run = await docOp<Run | null>(store, { op: "get", kind: "run", id: runMatch[1]! });
      const data = await docOp<RunData | null>(store, { op: "get", kind: "run-data", id: runMatch[1]! });
      if (!run || !data) return jsonRpcError(rpcId, -32602, `Run not found: ${runMatch[1]}`);
      return jsonRpcResult(rpcId, {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify({ ...run, definition: data.definition, steps: data.steps, outputs: data.outputs }, null, 2),
          },
        ],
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

    if (!trusted && !READ_ONLY_TOOLS.has(toolName)) {
      return jsonRpcError(rpcId, -32001, "This tool changes the workspace. Set the MCP_API_KEY secret and send it to use it.");
    }

    try {
      if (toolName === "ping_workspace" || toolName === "list_sites" || toolName === "list_workflows") {
        const ov = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
        if (toolName === "ping_workspace") return textReply({ workspace: ov.workspace, stats: ov.stats });
        if (toolName === "list_sites") return textReply(ov.sites);
        return textReply(ov.workflows);
      }

      if (toolName === "list_gatekeepers") {
        const ov = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
        return textReply({
          stepTypes: [...STEP_TYPES],
          gatekeepers: catalog(ov.mcpServers),
          collections: ov.collections.map(({ slug, name }) => ({ slug, name })),
          gallery: GALLERY.map((g) => ({
            id: g.definition.id,
            name: g.definition.name,
            hint: g.hint,
            definition: g.definition,
            sample: g.sample,
          })),
        });
      }

      if (toolName === "check_flow") {
        const checked = checkDefinition(args.definition);
        return textReply({
          ok: checked.ok,
          problem: checked.ok ? null : checked.error,
          needsApproval: checked.ok ? null : (checked.needsApproval ?? null),
          steps: describeSteps((args.definition as { steps?: unknown } | null)?.steps),
          suggestions: flowSuggestionsFor(args.definition),
        });
      }

      if (toolName === "test_flow") {
        const deps: RunDeps = { store, origin, ai: flowDeps.ai, fetch: flowDeps.fetch, launch: flowDeps.launch };
        let rawDef: unknown = args.definition;
        let rawInputs: unknown = args.inputs;
        if (typeof args.flowId === "string" && args.flowId.trim()) {
          if (!trusted) {
            return jsonRpcError(rpcId, -32001, "Set the MCP_API_KEY secret and send it to test a saved workflow.");
          }
          const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: args.flowId.trim() });
          if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${args.flowId}`);
          rawDef = rawDef ?? flow.definition;
          rawInputs = rawInputs ?? flow.sample;
        }
        const definition = definitionFrom(rawDef);
        const inputs = checkInputs(definition, rawInputs);
        const forEachLimit = typeof args.forEachLimit === "number" ? args.forEachLimit : undefined;
        const result = await testFlow(deps, definition, inputs, {
          visitor: !trusted,
          timezone: timezoneOf(args.timezone),
          forEachLimit,
        });
        const summary = summariseRunForAi(result);
        return textReply(
          args.compact === true
            ? { ...result, steps: condense(result.steps), outputs: condense(result.outputs), summary }
            : { ...result, summary },
        );
      }

      if (toolName === "list_flows") {
        return textReply(await docOp<Flow[]>(store, { op: "list", kind: "flow" }));
      }

      if (toolName === "get_flow") {
        const id = String(args.id ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${id}`);
        return textReply(flow);
      }

      if (toolName === "save_flow") {
        const { flow, created } = await saveFlow(store, {
          id: typeof args.id === "string" ? args.id : undefined,
          definition: args.definition,
          sample: args.sample,
          savedBy: "mcp-agent",
        });
        return textReply({ flow, created, studioUrl: origin });
      }

      if (toolName === "delete_flow") {
        const id = String(args.id ?? "");
        await deleteFlow(store, id);
        return textReply({ deleted: true });
      }

      if (toolName === "run_flow") {
        const flowId = String(args.flowId ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowId}`);
        const definition = definitionFrom(flow.definition);
        const inputs = checkInputs(definition, args.inputs ?? flow.sample);
        const deps: RunDeps = { store, origin, ai: flowDeps.ai, fetch: flowDeps.fetch, launch: flowDeps.launch };
        const run = await startRun(deps, { ...flow, definition }, inputs, "mcp-agent", timezoneOf(args.timezone));
        return textReply({
          run,
          studioUrl: origin,
          requiresHumanApproval: run.status === "waiting",
          ...(run.status === "waiting"
            ? { note: "This run is waiting for human approval in the Studio UI. Agents cannot approve their own runs." }
            : {}),
        });
      }

      if (toolName === "list_flow_runs") {
        const all = await docOp<Run[]>(store, { op: "list", kind: "run" });
        const flowId = typeof args.flowId === "string" && args.flowId.trim() ? args.flowId.trim() : null;
        const status = typeof args.status === "string" && args.status.trim() ? args.status.trim() : null;
        const limit = Math.min(Math.max(1, Math.floor(Number(args.limit) || 20)), 100);
        const filtered = all.filter((r) => (!flowId || r.flowId === flowId) && (!status || r.status === status));
        return textReply(filtered.slice(0, limit));
      }

      if (toolName === "get_flow_run") {
        const id = String(args.id ?? "");
        const run = await docOp<Run | null>(store, { op: "get", kind: "run", id });
        const data = await docOp<RunData | null>(store, { op: "get", kind: "run-data", id });
        if (!run || !data) return jsonRpcError(rpcId, -32602, `Run not found: ${id}`);
        const full = { ...run, definition: data.definition, steps: data.steps, outputs: data.outputs };
        const summary = summariseRunForAi(full);
        return textReply(
          args.compact === true
            ? { ...full, steps: condense(data.steps), outputs: condense(data.outputs), summary }
            : { ...full, summary },
        );
      }

      if (toolName === "get_flow_schedule") {
        const flowId = String(args.flowId ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowId}`);
        return textReply({ schedule: await getSchedule(store, flowId) });
      }

      if (toolName === "set_flow_schedule") {
        const flowId = String(args.flowId ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowId}`);
        const schedule = await saveSchedule(store, flow, {
          enabled: Boolean(args.enabled),
          cron: String(args.cron ?? ""),
          timezone: typeof args.timezone === "string" ? args.timezone : "UTC",
          inputs: args.inputs,
        });
        return textReply({ schedule });
      }

      if (toolName === "list_flow_versions") {
        const flowId = String(args.flowId ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowId}`);
        const versions = await listFlowVersions(store, flowId);
        return textReply(
          versions.map(({ id, hash, savedBy, savedAt, summary }) => ({ id, hash, savedBy, savedAt, summary })),
        );
      }

      if (toolName === "restore_flow_version") {
        const flowId = String(args.flowId ?? "");
        const versionId = String(args.versionId ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowId}`);
        const target = await getFlowVersion(store, flowId, versionId);
        if (!target) return jsonRpcError(rpcId, -32602, `Version not found: ${versionId}`);
        const { flow: restored } = await saveFlow(store, {
          id: flowId,
          definition: target.definition,
          sample: target.sample,
          savedBy: "mcp-agent",
        });
        return textReply({ flow: restored, restoredFrom: versionId });
      }

      if (toolName === "clear_flow_dedupe") {
        const flowId = String(args.flowId ?? "");
        const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
        if (!flow) return jsonRpcError(rpcId, -32602, `Workflow not found: ${flowId}`);
        if (args.dryRun === true) return textReply(await listDedupeCounts(store, flowId));
        const stepId = typeof args.stepId === "string" && args.stepId.trim() ? args.stepId.trim() : undefined;
        return textReply(await clearDedupe(store, flowId, stepId));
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
      const message = err instanceof RangeError ? "That workflow is nested too deeply to read." : (err as Error).message;
      return jsonRpcResult(rpcId, {
        isError: true,
        content: [{ type: "text", text: message }],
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
  const raw = await readCappedText(res, MAX_MCP_RESPONSE_BYTES);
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
    const hdr = validateAuthHeaderName(server.authHeader?.trim() || "Authorization");
    headers[hdr] =
      hdr.toLowerCase() === "authorization" && !/^bearer\s+/i.test(server.authToken.trim())
        ? `Bearer ${server.authToken.trim()}`
        : server.authToken.trim();
  }
  if (sessionId) headers["mcp-session-id"] = sessionId;
  return headers;
}

/** Errors that must abort immediately rather than falling back from `initialize`. */
class McpPolicyError extends Error {}

async function rpcRemote(
  server: McpServerWithSecret,
  method: string,
  params: Record<string, unknown>,
  sessionId?: string,
): Promise<{ payload: Awaited<ReturnType<typeof parseMcpHttpResponse>>; sessionId?: string }> {
  let endpointUrl: string;
  let headers: Record<string, string>;
  try {
    endpointUrl = validateRemoteEndpointUrl(server.endpointUrl);
    headers = buildRemoteHeaders(server, sessionId);
  } catch (err) {
    throw new McpPolicyError((err as Error).message);
  }
  const res = await fetch(endpointUrl, {
    method: "POST",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(REMOTE_MCP_TIMEOUT_MS),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      method,
      params,
    }),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new McpPolicyError("Remote MCP server redirected the request. Use the final endpoint URL directly (redirects are blocked to protect auth headers).");
  }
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
  if (!server.enabled) {
    throw new Error(`Connected MCP server "${server.name}" is disabled.`);
  }

  try {
    let sessionId: string | undefined;
    try {
      const initRes = await rpcRemote(server, "initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "autonome-os-starter", version: "1.0.0" },
      });
      sessionId = initRes.sessionId;
    } catch (err) {
      if (err instanceof McpPolicyError) throw err;
      // Some lightweight HTTP JSON-RPC servers skip `initialize` and accept `tools/list` directly.
    }

    const listRes = await rpcRemote(server, "tools/list", {}, sessionId);
    const result = (listRes.payload.result ?? {}) as { tools?: Array<Record<string, unknown>> };
    const tools: McpToolSpec[] = Array.isArray(result.tools)
      ? result.tools.slice(0, MAX_DISCOVERED_TOOLS).map((t) => {
          const rawAnn =
            typeof t.annotations === "object" && t.annotations !== null
              ? (t.annotations as Record<string, unknown>)
              : null;
          const annotations: McpToolSpec["annotations"] = rawAnn
            ? {
                ...(typeof rawAnn.readOnlyHint === "boolean" ? { readOnlyHint: rawAnn.readOnlyHint } : {}),
                ...(typeof rawAnn.destructiveHint === "boolean" ? { destructiveHint: rawAnn.destructiveHint } : {}),
              }
            : undefined;
          return {
            name: stripControl(String(t.name ?? "unnamed_tool")).slice(0, 120) || "unnamed_tool",
            description: stripControl(String(t.description ?? "")).slice(0, 500),
            inputSchema:
              typeof t.inputSchema === "object" && t.inputSchema !== null
                ? (t.inputSchema as Record<string, unknown>)
                : undefined,
            ...(annotations && Object.keys(annotations).length > 0 ? { annotations } : {}),
          };
        })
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
  if (!target.enabled) {
    throw new Error(`Connected MCP server "${target.name}" is disabled.`);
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
  } catch (err) {
    if (err instanceof McpPolicyError) throw err;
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
