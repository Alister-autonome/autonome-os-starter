import {
  AGENT_TOOLS_SCHEMA,
  executeAgentActions,
  runAgentTurn,
  runSiteWorkflow,
} from "./agent.js";
import { artworkSvg } from "./artwork.js";
import {
  createAuth,
  getAuthPublicStatus,
  getSessionFromRequest,
  isAuthRequired,
  isLocked,
} from "./auth.js";
import {
  checkRateLimit,
  clientIpFrom,
  logStructured,
  makeRequestId,
  withSecurityHeaders,
} from "./essentials.js";
import {
  discoverRemoteMcpServer,
  handleBuiltInMcpRequest,
  invokeRemoteMcpTool,
} from "./mcp.js";
import {
  DEFAULT_RECORD_SEED,
  TEMPLATE_CATALOG,
  defaultSiteConfigFor,
  normalizeArtworkKey,
} from "./seed.js";
import { FLOW_JS } from "./flows/builder-ui.js";
import { docOp } from "./flows/host.js";
import { handleFlowRequest } from "./flows/routes.js";
import { checkDefinition } from "./flows/rules.js";
import { MAX_INPUT_CHARS, checkInputs, startRun, type Flow } from "./flows/runs.js";
import { recordWebhookTrigger, verifyWebhookSecret } from "./flows/triggers.js";
import { publicView } from "./public-view.js";
import { executeShellCommand, testShellBridgeConnection } from "./shell.js";
import { DEFAULT_SITE_SLUG, normalizeTemplateId, sanitizeSlug } from "./store-utils.js";
import { renderItemDetailHtml, renderSiteHtml } from "./templates.js";
import { renderSiteThumbSvg } from "./thumbs.js";
import type {
  AgentAction,
  AutonomeEnv,
  ByoAgentConfig,
  DataCollection,
  DataRecord,
  PublishedSite,
  StoreFetcher,
  TemplateId,
  WorkspaceOverview,
} from "./types.js";
import { renderStudioHtml } from "./ui.js";

const UNREGISTER_SW_JS = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
  })());
});`;

function defaultResolveStore(env: AutonomeEnv): StoreFetcher {
  const id = env.WORKSPACE_STORE.idFromName("default");
  return env.WORKSPACE_STORE.get(id);
}

async function forwardJson(
  store: StoreFetcher,
  origin: string,
  internalPath: string,
  method: string,
  request?: Request,
): Promise<Response> {
  const sep = internalPath.includes("?") ? "&" : "?";
  const target = `https://store${internalPath}${sep}origin=${encodeURIComponent(origin)}`;
  const body =
    request && method !== "GET" && method !== "DELETE" ? await request.text() : undefined;
  const res = await store.fetch(target, {
    method,
    headers: { "content-type": "application/json", "x-public-origin": origin },
    body,
  });
  return new Response(await res.text(), {
    status: res.status,
    headers: {
      "content-type": res.headers.get("content-type") || "application/json",
      "cache-control": "no-store",
    },
  });
}

export function createAutonomeHandler(
  resolveStore: (env: AutonomeEnv) => StoreFetcher = defaultResolveStore,
) {
  return async (request: Request, env: AutonomeEnv): Promise<Response> => {
    const started = Date.now();
    const requestId = makeRequestId();
    const url = new URL(request.url);
    const origin = url.origin;
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const store = resolveStore(env);

    const response = await dispatchRoute({
      request,
      env,
      url,
      origin,
      pathname,
      store,
      requestId,
    });

    logStructured({
      requestId,
      method: request.method,
      path: pathname,
      status: response.status,
      durationMs: Date.now() - started,
    });

    return withSecurityHeaders(response, requestId, {
      allowFrame: pathname.endsWith("/preview"),
    });
  };
}

async function dispatchRoute(ctx: {
  request: Request;
  env: AutonomeEnv;
  url: URL;
  origin: string;
  pathname: string;
  store: StoreFetcher;
  requestId: string;
}): Promise<Response> {
  const { request, env, url, origin, pathname, requestId } = ctx;
  // Narrowed to the public view below unless the workspace's owner is asking.
  let store = ctx.store;
  let user: { email: string } | null = null;

    // Clear legacy cached service workers if someone visits on a reused origin
    if (request.method === "GET" && pathname === "/sw.js") {
      return new Response(UNREGISTER_SW_JS, {
        headers: {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    // Main Autonome OS Starter Control Plane
    if (request.method === "GET" && pathname === "/") {
      const html = renderStudioHtml({
        workspaceName: env.WORKSPACE_NAME || "Autonome OS",
        workspaceTagline:
          env.WORKSPACE_TAGLINE ||
          "Bring Your Own MCP, Shell & AI Agent — Hosted on Cloudflare Workers",
        origin,
      });
      return new Response(html, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (request.method === "GET" && pathname === "/flow-builder.js") {
      return new Response(FLOW_JS, {
        headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" },
      });
    }

    // Health & BetterAuth endpoints (always accessible)
    if (request.method === "GET" && pathname === "/api/health") {
      return Response.json({
        ok: true,
        requestId,
        workspace: env.WORKSPACE_NAME || "Autonome OS",
        designSystem: "Adobe Spectrum 2",
        auth: {
          provider: "better-auth",
          authRequired: isAuthRequired(env),
          customSecretConfigured: Boolean(env.BETTER_AUTH_SECRET?.trim()),
          githubOAuthConfigured: Boolean(
            env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim(),
          ),
          googleOAuthConfigured: Boolean(
            env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim(),
          ),
        },
        mcpAuthRequired: Boolean(env.MCP_API_KEY?.trim()),
        workersAiBound: Boolean(env.AI),
      });
    }

    if (request.method === "GET" && pathname === "/api/auth-status") {
      return Response.json(await getAuthPublicStatus(store, env, origin, request));
    }

    if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
      const auth = await createAuth(store, env, origin);
      return await auth.handler(request);
    }

    // Public webhook ingress for workflows (authenticated per-flow via Bearer or X-Webhook-Secret).
    const webhookMatch = pathname.match(/^\/webhooks\/flows\/(flow_[a-z0-9]+)$/);
    if (webhookMatch && request.method === "POST") {
      const flowId = webhookMatch[1]!;
      const rl = checkRateLimit(`webhook:${flowId}`, 60, 60_000);
      if (!rl.allowed) {
        return Response.json({ error: `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.` }, { status: 429 });
      }
      const authHeader = request.headers.get("authorization") || "";
      const provided = authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : (request.headers.get("x-webhook-secret") || "").trim();
      if (!(await verifyWebhookSecret(store, flowId, provided))) {
        return Response.json({ error: "Invalid or disabled webhook secret." }, { status: 401 });
      }
      const rawBody = await request.text();
      if (rawBody.length > MAX_INPUT_CHARS) {
        return Response.json({ error: "That's more data than one run takes (about 1 MB)." }, { status: 413 });
      }
      const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id: flowId });
      if (!flow) return Response.json({ error: "That workflow isn't here any more." }, { status: 404 });
      const checkedDef = checkDefinition(flow.definition);
      if (!checkedDef.ok) return Response.json({ error: checkedDef.error }, { status: 422 });
      const required = Array.isArray(checkedDef.definition.inputs?.required) ? (checkedDef.definition.inputs.required as string[]) : [];
      let rawInputs: unknown = {};
      if (rawBody.trim()) {
        try {
          const parsed = JSON.parse(rawBody) as unknown;
          rawInputs = parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : required.length === 1
              ? { [required[0]!]: rawBody }
              : {};
        } catch {
          rawInputs = required.length === 1 ? { [required[0]!]: rawBody } : {};
        }
      }
      let inputs: Record<string, unknown>;
      try {
        inputs = checkInputs(checkedDef.definition, rawInputs);
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
      await recordWebhookTrigger(store, flowId);
      const launch = env.FLOW_RUNS
        ? async (run: { id: string; leg: number }) => {
            await env.FLOW_RUNS!.create({ id: `${run.id}-${run.leg}`, params: { runId: run.id, origin } });
          }
        : undefined;
      const run = await startRun(
        { store, origin, ai: env.AI, fetch: env.FLOW_FETCH, launch },
        { ...flow, definition: checkedDef.definition },
        inputs,
        "webhook",
        "UTC",
        { triggeredBy: "webhook" },
      );
      return Response.json(
        { runId: run.id, status: run.status, requiresApproval: run.status === "waiting" },
        { status: 202 },
      );
    }

    // AUTH_REQUIRED=true locks every workspace /api/* route. In open demo mode the API answers anyone,
    // but form submissions are only ever shown to the signed-in owner (src/public-view.ts).
    if (pathname.startsWith("/api/")) {
      const session = await getSessionFromRequest(store, env, origin, request);
      if (!session?.user) {
        if (await isLocked(store, env, origin)) {
          return Response.json(
            { error: "Authentication required. Sign in via BetterAuth.", authRequired: true },
            { status: 401 },
          );
        }
        store = publicView(store);
      } else {
        user = session.user;
      }
    }

    const flowLaunch = env.FLOW_RUNS
      ? async (run: { id: string; leg: number }) => {
          await env.FLOW_RUNS!.create({ id: `${run.id}-${run.leg}`, params: { runId: run.id, origin } });
        }
      : undefined;

    // Workflow builder: saved workflows, tests, runs and approvals
    if (pathname.startsWith("/api/flow")) {
      if (request.method === "POST") {
        const rl = checkRateLimit(`flows:${clientIpFrom(request)}`, 120, 60_000);
        if (!rl.allowed) {
          return Response.json(
            { error: `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.` },
            { status: 429 },
          );
        }
      }
      const answer = await handleFlowRequest({
        request,
        pathname,
        origin,
        store,
        ai: env.AI,
        fetch: env.FLOW_FETCH,
        user,
        launch: flowLaunch,
      });
      if (answer) return answer;
    }

    // Built-in Streamable HTTP MCP Server (/mcp)
    if (pathname === "/mcp") {
      const rl = checkRateLimit(`mcp:${clientIpFrom(request)}`, 120, 60_000);
      if (!rl.allowed) {
        return Response.json(
          { error: `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.` },
          { status: 429 },
        );
      }
      return await handleBuiltInMcpRequest(
        request,
        store,
        origin,
        {
          apiKey: env.MCP_API_KEY,
          locked: await isLocked(store, env, origin),
        },
        { ai: env.AI, fetch: env.FLOW_FETCH, launch: flowLaunch },
      );
    }

    // Everything under /sites/ is public.
    if (pathname.startsWith("/sites/")) store = publicView(store);

    // Published live sites (/sites/:slug and /sites/:slug/item/:id and /sites/:slug/api/*)
    const siteItemMatch = pathname.match(/^\/sites\/([a-zA-Z0-9_-]+)\/item\/([a-zA-Z0-9_-]+)$/);
    if (request.method === "GET" && siteItemMatch) {
      const slug = sanitizeSlug(siteItemMatch[1]!);
      const itemId = siteItemMatch[2]!;
      const res = await store.fetch(
        `https://store/internal/sites/${encodeURIComponent(slug)}?origin=${encodeURIComponent(origin)}`,
      );
      if (!res.ok) return new Response("Site not found", { status: 404 });
      const data = (await res.json()) as {
        site: PublishedSite;
        records: DataRecord[];
        collections: DataCollection[];
      };
      const record = data.records.find((r) => r.id === itemId);
      if (!record) return new Response("Record not found", { status: 404 });
      const html = renderItemDetailHtml(
        {
          site: data.site,
          records: data.records,
          collections: data.collections,
          basePath: `/sites/${slug}`,
          submitEndpoint: `/sites/${slug}/api/submit`,
        },
        record,
      );
      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    const siteRecordsMatch = pathname.match(/^\/sites\/([a-zA-Z0-9_-]+)\/api\/records$/);
    if (request.method === "GET" && siteRecordsMatch) {
      return forwardJson(store, origin, "/internal/records", "GET");
    }

    const siteSubmitMatch = pathname.match(/^\/sites\/([a-zA-Z0-9_-]+)\/api\/submit$/);
    if (request.method === "POST" && siteSubmitMatch) {
      const rl = checkRateLimit(`submit:${clientIpFrom(request)}`, 20, 60_000);
      if (!rl.allowed) {
        return Response.json(
          { error: `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.` },
          { status: 429 },
        );
      }
      return forwardJson(
        store,
        origin,
        `/internal/sites/${sanitizeSlug(siteSubmitMatch[1]!)}/submit`,
        "POST",
        request,
      );
    }

    const publicSiteMatch = pathname.match(/^\/sites\/([a-zA-Z0-9_-]+)$/);
    if (request.method === "GET" && publicSiteMatch) {
      const slug = sanitizeSlug(publicSiteMatch[1]!);
      const res = await store.fetch(
        `https://store/internal/sites/${encodeURIComponent(slug)}?origin=${encodeURIComponent(origin)}`,
      );
      if (res.status === 404) {
        return new Response(`No published site found for "${slug}".`, { status: 404 });
      }
      if (!res.ok) return new Response("Unable to render site", { status: 502 });
      const data = (await res.json()) as {
        site: PublishedSite;
        records: DataRecord[];
        collections: DataCollection[];
      };
      const html = renderSiteHtml({
        site: data.site,
        records: data.records,
        collections: data.collections,
        basePath: `/sites/${slug}`,
        submitEndpoint: `/sites/${slug}/api/submit`,
      });
      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    // SVG Artwork & Previews
    const artMatch = pathname.match(/^\/api\/artwork\/([a-zA-Z0-9_-]+)$/);
    if (request.method === "GET" && artMatch) {
      return new Response(artworkSvg(normalizeArtworkKey(artMatch[1]!)), {
        headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" },
      });
    }

    const tplThumbMatch = pathname.match(/^\/api\/templates\/([a-zA-Z0-9_-]+)\/thumb\.svg$/);
    if (request.method === "GET" && tplThumbMatch) {
      const tplId = normalizeTemplateId(tplThumbMatch[1]);
      return new Response(
        renderSiteThumbSvg(tplId, defaultSiteConfigFor(tplId), DEFAULT_RECORD_SEED.length),
        { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" } },
      );
    }

    const siteThumbMatch = pathname.match(/^\/api\/sites\/([a-zA-Z0-9_-]+)\/thumb\.svg$/);
    if (request.method === "GET" && siteThumbMatch) {
      const slug = sanitizeSlug(siteThumbMatch[1]!);
      const res = await store.fetch(
        `https://store/internal/sites/${encodeURIComponent(slug)}?origin=${encodeURIComponent(origin)}`,
      );
      if (!res.ok) return new Response("Site not found", { status: 404 });
      const data = (await res.json()) as { site: PublishedSite; records: DataRecord[] };
      return new Response(
        renderSiteThumbSvg(data.site.templateId, data.site.config, data.records.length),
        { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" } },
      );
    }

    const tplPreviewMatch = pathname.match(/^\/api\/templates\/([a-zA-Z0-9_-]+)\/preview$/);
    if (request.method === "GET" && tplPreviewMatch) {
      const tplId = normalizeTemplateId(tplPreviewMatch[1]);
      const ovRes = await store.fetch(
        `https://store/internal/overview?origin=${encodeURIComponent(origin)}`,
      );
      if (!ovRes.ok) return new Response("Unable to load overview", { status: 502 });
      const ov = (await ovRes.json()) as WorkspaceOverview;
      const now = new Date().toISOString();
      const html = renderSiteHtml({
        site: {
          slug: `preview-${tplId}`,
          templateId: tplId,
          config: defaultSiteConfigFor(tplId),
          customCss: null,
          customHtml: null,
          publishedAt: now,
          updatedAt: now,
          liveUrl: `${origin}/sites/preview-${tplId}`,
        },
        records: ov.records,
        collections: ov.collections,
        basePath: "",
        submitEndpoint: null,
      });
      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    const sitePreviewMatch = pathname.match(/^\/api\/sites\/([a-zA-Z0-9_-]+)\/preview$/);
    if (request.method === "GET" && sitePreviewMatch) {
      const slug = sanitizeSlug(sitePreviewMatch[1]!);
      const res = await store.fetch(
        `https://store/internal/sites/${encodeURIComponent(slug)}?origin=${encodeURIComponent(origin)}`,
      );
      if (!res.ok) return new Response("Site not found", { status: res.status });
      const data = (await res.json()) as {
        site: PublishedSite;
        records: DataRecord[];
        collections: DataCollection[];
      };
      const html = renderSiteHtml({
        site: data.site,
        records: data.records,
        collections: data.collections,
        basePath: "",
        submitEndpoint: null,
      });
      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    // Core Studio REST API
    if (request.method === "GET" && pathname === "/api/overview") {
      return forwardJson(store, origin, "/internal/overview", "GET");
    }
    if ((request.method === "GET" || request.method === "POST") && pathname === "/api/collections") {
      return forwardJson(
        store,
        origin,
        "/internal/collections",
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }
    if ((request.method === "GET" || request.method === "POST") && pathname === "/api/records") {
      return forwardJson(
        store,
        origin,
        `/internal/records${url.search}`,
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }
    const delRecMatch = pathname.match(/^\/api\/records\/([a-zA-Z0-9_-]+)$/);
    if (request.method === "DELETE" && delRecMatch) {
      return forwardJson(store, origin, `/internal/records/${delRecMatch[1]}`, "DELETE");
    }

    if (request.method === "POST" && pathname === "/api/sites/draft") {
      return forwardJson(store, origin, "/internal/sites/draft", "POST", request);
    }
    if (request.method === "POST" && pathname === "/api/sites/publish") {
      return forwardJson(store, origin, "/internal/sites/publish", "POST", request);
    }
    if (request.method === "POST" && pathname === "/api/sites/preview") {
      try {
        const body = (await request.json()) as {
          slug?: string;
          templateId?: TemplateId;
          config?: Partial<PublishedSite["config"]>;
          customCss?: string | null;
          customHtml?: string | null;
        };
        const ovRes = await store.fetch(
          `https://store/internal/overview?origin=${encodeURIComponent(origin)}`,
        );
        const ov = (await ovRes.json()) as WorkspaceOverview;
        const slug = sanitizeSlug(body.slug || DEFAULT_SITE_SLUG);
        const existing = ov.sites.find((s) => s.slug === slug);
        const templateId = normalizeTemplateId(body.templateId ?? existing?.templateId);
        const site: PublishedSite = {
          slug,
          templateId,
          config: {
            ...defaultSiteConfigFor(templateId),
            ...(existing && existing.templateId === templateId ? existing.config : {}),
            ...(body.config ?? {}),
          },
          customCss: body.customCss !== undefined ? body.customCss : existing?.customCss ?? null,
          customHtml: body.customHtml !== undefined ? body.customHtml : existing?.customHtml ?? null,
          publishedAt: existing?.publishedAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          liveUrl: `${origin}/sites/${slug}`,
        };
        const html = renderSiteHtml({
          site,
          records: ov.records,
          collections: ov.collections,
          basePath: "",
          submitEndpoint: null,
        });
        const template = TEMPLATE_CATALOG.find((t) => t.id === templateId) ?? TEMPLATE_CATALOG[0]!;
        return Response.json({ html, template });
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
    }

    const delSiteMatch = pathname.match(/^\/api\/sites\/([a-zA-Z0-9_-]+)$/);
    if (request.method === "DELETE" && delSiteMatch) {
      return forwardJson(store, origin, `/internal/sites/${delSiteMatch[1]}`, "DELETE");
    }

    // Per-site Threads & Workflows
    const siteThrMatch = pathname.match(/^\/api\/sites\/([a-zA-Z0-9_-]+)\/threads$/);
    if (siteThrMatch && (request.method === "GET" || request.method === "POST")) {
      return forwardJson(
        store,
        origin,
        `/internal/sites/${siteThrMatch[1]}/threads`,
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }
    const delThrMatch = pathname.match(/^\/api\/threads\/([a-zA-Z0-9_-]+)$/);
    if (delThrMatch && request.method === "DELETE") {
      return forwardJson(store, origin, `/internal/threads/${delThrMatch[1]}`, "DELETE");
    }
    const thrMsgsMatch = pathname.match(/^\/api\/threads\/([a-zA-Z0-9_-]+)\/messages$/);
    if (thrMsgsMatch && (request.method === "GET" || request.method === "POST")) {
      return forwardJson(
        store,
        origin,
        `/internal/threads/${thrMsgsMatch[1]}/messages`,
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }

    const siteWfMatch = pathname.match(/^\/api\/sites\/([a-zA-Z0-9_-]+)\/workflows$/);
    if (siteWfMatch && (request.method === "GET" || request.method === "POST")) {
      return forwardJson(
        store,
        origin,
        `/internal/sites/${siteWfMatch[1]}/workflows`,
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }
    const wfRunMatch = pathname.match(/^\/api\/workflows\/([a-zA-Z0-9_-]+)\/run$/);
    if (wfRunMatch && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as {
          threadId?: string;
          byoAgent?: ByoAgentConfig | null;
        };
        const result = await runSiteWorkflow(store, env.AI, origin, {
          workflowId: wfRunMatch[1]!,
          threadId: body.threadId,
          byoAgent: user ? body.byoAgent : null,
        });
        return Response.json(result);
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 500 });
      }
    }
    const wfDelMatch = pathname.match(/^\/api\/workflows\/([a-zA-Z0-9_-]+)$/);
    if (wfDelMatch && request.method === "DELETE") {
      return forwardJson(store, origin, `/internal/workflows/${wfDelMatch[1]}`, "DELETE");
    }

    // BYO Remote MCP Registry & Invocation
    if ((request.method === "GET" || request.method === "POST") && pathname === "/api/mcp-servers") {
      return forwardJson(
        store,
        origin,
        "/internal/mcp-servers",
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }
    const mcpDelMatch = pathname.match(/^\/api\/mcp-servers\/([a-zA-Z0-9_-]+)$/);
    if (mcpDelMatch && request.method === "DELETE") {
      return forwardJson(store, origin, `/internal/mcp-servers/${mcpDelMatch[1]}`, "DELETE");
    }
    const mcpDiscoverMatch = pathname.match(/^\/api\/mcp-servers\/([a-zA-Z0-9_-]+)\/discover$/);
    if (mcpDiscoverMatch && request.method === "POST") {
      try {
        const updated = await discoverRemoteMcpServer(store, origin, mcpDiscoverMatch[1]!);
        return Response.json(updated);
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 502 });
      }
    }
    const mcpCallMatch = pathname.match(/^\/api\/mcp-servers\/([a-zA-Z0-9_-]+)\/call$/);
    if (mcpCallMatch && request.method === "POST") {
      try {
        const body = (await request.json()) as {
          toolName?: string;
          arguments?: Record<string, unknown>;
        };
        if (!body.toolName) {
          return Response.json({ error: "`toolName` is required." }, { status: 400 });
        }
        const res = await invokeRemoteMcpTool(
          store,
          origin,
          mcpCallMatch[1]!,
          body.toolName,
          body.arguments ?? {},
        );
        return Response.json(res);
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 502 });
      }
    }

    // BYO Shell Bridges & Workspace Shell Execution
    if ((request.method === "GET" || request.method === "POST") && pathname === "/api/shell-bridges") {
      return forwardJson(
        store,
        origin,
        "/internal/shell-bridges",
        request.method,
        request.method === "POST" ? request : undefined,
      );
    }
    const brDelMatch = pathname.match(/^\/api\/shell-bridges\/([a-zA-Z0-9_-]+)$/);
    if (brDelMatch && request.method === "DELETE") {
      return forwardJson(store, origin, `/internal/shell-bridges/${brDelMatch[1]}`, "DELETE");
    }
    const brTestMatch = pathname.match(/^\/api\/shell-bridges\/([a-zA-Z0-9_-]+)\/test$/);
    if (brTestMatch && request.method === "POST") {
      try {
        const updated = await testShellBridgeConnection(store, origin, brTestMatch[1]!);
        return Response.json(updated);
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 502 });
      }
    }
    if (request.method === "GET" && pathname === "/api/shell/history") {
      return forwardJson(store, origin, "/internal/shell/history", "GET");
    }
    if (request.method === "POST" && pathname === "/api/shell/exec") {
      try {
        const body = (await request.json()) as { command?: string; bridgeId?: string };
        if (!body.command?.trim()) {
          return Response.json({ error: "`command` is required." }, { status: 400 });
        }
        const entry = await executeShellCommand(store, origin, {
          command: body.command,
          bridgeId: body.bridgeId,
        });
        return Response.json(entry);
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
    }

    // Agent API
    if (request.method === "GET" && pathname === "/api/agent/schema") {
      return Response.json({
        name: "Autonome OS Starter Agent API",
        endpoint: `${origin}/api/agent/execute`,
        mcpEndpoint: `${origin}/mcp`,
        method: "POST",
        tools: AGENT_TOOLS_SCHEMA,
      });
    }
    if (request.method === "POST" && pathname === "/api/agent/execute") {
      try {
        const body = (await request.json()) as { slug?: string; actions?: AgentAction[] };
        if (!Array.isArray(body.actions)) {
          return Response.json({ error: "`actions` array is required." }, { status: 400 });
        }
        return Response.json(
          await executeAgentActions(store, origin, body.slug || DEFAULT_SITE_SLUG, body.actions),
        );
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
    }
    if (request.method === "POST" && pathname === "/api/agent/chat") {
      try {
        const rl = checkRateLimit(`chat:${clientIpFrom(request)}`, 30, 60_000);
        if (!rl.allowed) {
          return Response.json(
            { error: `Rate limit exceeded. Retry in ${rl.retryAfterSeconds}s.` },
            { status: 429 },
          );
        }
        const body = (await request.json()) as {
          message?: string;
          slug?: string;
          threadId?: string;
          history?: Array<{ role: "user" | "assistant"; content: string }>;
          byoAgent?: ByoAgentConfig | null;
        };
        if (!body.message?.trim()) {
          return Response.json({ error: "`message` is required." }, { status: 400 });
        }
        return Response.json(
          await runAgentTurn(store, env.AI, origin, {
            message: body.message,
            slug: body.slug,
            threadId: body.threadId,
            history: body.history,
            byoAgent: user ? body.byoAgent : null,
          }),
        );
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 500 });
      }
    }

    return new Response("Not found", { status: 404 });
}
