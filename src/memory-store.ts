import { matchesWhere, sortAuthRows, type AuthOpPayload } from "./auth-store-ops.js";
import {
  DEFAULT_COLLECTION_SEED,
  DEFAULT_RECORD_SEED,
  TEMPLATE_CATALOG,
  defaultSiteConfigFor,
  defaultWorkflowsForSite,
  normalizeArtworkKey,
} from "./seed.js";
import {
  DEFAULT_SITE_SLUG,
  computeOverviewStats,
  makeId,
  mergeSiteConfig,
  normalizeTemplateId,
  sanitizeSlug,
  siteLiveUrl,
  summarizeThread,
} from "./store-utils.js";
import type {
  DataCollection,
  DataRecord,
  McpServerRecord,
  McpServerWithSecret,
  McpToolSpec,
  PublishedSite,
  ShellBridgeRecord,
  ShellBridgeWithSecret,
  ShellHistoryEntry,
  SiteConfig,
  SiteMessageRecord,
  SiteWorkflowRecord,
  StoreFetcher,
  TemplateId,
  WorkflowTriggerType,
  WorkspaceOverview,
} from "./types.js";

export function createMemoryStoreFetcher(): StoreFetcher {
  const collections = new Map<string, DataCollection>(
    structuredClone(DEFAULT_COLLECTION_SEED).map((c) => [c.slug, c]),
  );
  const records = new Map<string, DataRecord>(
    structuredClone(DEFAULT_RECORD_SEED).map((r) => [r.id, r]),
  );
  const sites = new Map<string, Omit<PublishedSite, "liveUrl">>();
  const threads = new Map<string, { id: string; siteSlug: string; title: string; createdAt: string; updatedAt: string }>();
  const messagesByThread = new Map<string, SiteMessageRecord[]>();
  const workflows = new Map<string, SiteWorkflowRecord>();
  const mcpServers = new Map<string, McpServerWithSecret>();
  const shellBridges = new Map<string, ShellBridgeWithSecret>();
  const shellHistory: ShellHistoryEntry[] = [];
  const authRecords = new Map<string, Map<string, Record<string, unknown>>>();

  const ensureSiteDefaults = (slug: string, brandName?: string) => {
    const now = new Date().toISOString();
    const label = brandName || slug;
    if (![...threads.values()].some((t) => t.siteSlug === slug)) {
      const id = makeId("thr");
      threads.set(id, { id, siteSlug: slug, title: "Launch & Brand Design", createdAt: now, updatedAt: now });
      messagesByThread.set(id, [
        {
          id: makeId("msg"),
          threadId: id,
          role: "assistant",
          content: `Workspace ready for ${label} (/sites/${slug}).`,
          actions: [],
          providerUsed: "system",
          createdAt: now,
        },
      ]);
    }
    if (![...workflows.values()].some((w) => w.siteSlug === slug)) {
      for (const wf of defaultWorkflowsForSite(slug, label)) {
        const id = makeId("wf");
        workflows.set(id, {
          id,
          siteSlug: slug,
          name: wf.name,
          description: wf.description,
          prompt: wf.prompt,
          triggerType: wf.triggerType,
          enabled: true,
          lastRunAt: null,
          lastRunSummary: null,
          runCount: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  };

  for (const seed of [
    { slug: DEFAULT_SITE_SLUG, templateId: "atelier-studio" as TemplateId },
    { slug: "pulse-launch", templateId: "saas-prism" as TemplateId },
  ]) {
    const now = "2026-12-06T00:00:00Z";
    const cfg = defaultSiteConfigFor(seed.templateId);
    sites.set(seed.slug, {
      slug: seed.slug,
      templateId: seed.templateId,
      config: cfg,
      customCss: null,
      customHtml: null,
      publishedAt: now,
      updatedAt: now,
    });
    ensureSiteDefaults(seed.slug, cfg.brandName);
  }

  const withLiveUrl = (s: Omit<PublishedSite, "liveUrl">, origin: string): PublishedSite => ({
    ...s,
    liveUrl: siteLiveUrl(origin, s.slug),
  });

  const publicMcp = ({ authToken: _s, ...rest }: McpServerWithSecret): McpServerRecord => rest;
  const publicBridge = ({ authToken: _s, ...rest }: ShellBridgeWithSecret): ShellBridgeRecord => rest;

  const getOverview = (origin: string): WorkspaceOverview => {
    const colList = [...collections.values()];
    const recList = [...records.values()];
    const siteList = [...sites.values()].map((s) => withLiveUrl(s, origin));
    const thrList = [...threads.values()].map((t) =>
      summarizeThread(t, messagesByThread.get(t.id) ?? []),
    );
    const wfList = [...workflows.values()];
    const mcpList = [...mcpServers.values()].map(publicMcp);
    const bridgeList = [...shellBridges.values()].map(publicBridge);
    return {
      workspace: {
        name: "Autonome OS",
        tagline: "Bring Your Own MCP, Shell & AI Agent — Hosted on Cloudflare Workers",
      },
      collections: colList,
      records: recList,
      sites: siteList,
      threads: thrList,
      workflows: wfList,
      mcpServers: mcpList,
      shellBridges: bridgeList,
      shellHistory: shellHistory.slice(0, 40),
      templates: TEMPLATE_CATALOG,
      stats: computeOverviewStats({
        collections: colList,
        records: recList,
        sites: siteList,
        mcpServers: mcpList,
        shellBridges: bridgeList,
        workflows: wfList,
      }),
    };
  };

  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const req = input instanceof Request ? input : new Request(input, init);
      const url = new URL(req.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";
      const method = (init?.method || req.method || "GET").toUpperCase();
      const publicOrigin = url.searchParams.get("origin") || req.headers.get("x-public-origin") || "";
      const readBody = async <T>(): Promise<T> =>
        JSON.parse((await req.text()) || "{}") as T;

      if (method === "GET" && path === "/internal/overview") {
        return Response.json(getOverview(publicOrigin));
      }

      if (path === "/internal/collections" && method === "GET") {
        return Response.json({ collections: [...collections.values()] });
      }
      if (path === "/internal/collections" && method === "POST") {
        const body = await readBody<{ slug: string; name: string; description?: string; icon?: string }>();
        const slug = sanitizeSlug(body.slug || body.name, "");
        if (!slug || !body.name?.trim()) {
          return Response.json({ error: "Collection slug and name are required." }, { status: 400 });
        }
        const item: DataCollection = {
          slug,
          name: body.name.trim(),
          description: body.description?.trim() ?? "",
          icon: body.icon?.trim() || "layers",
          createdAt: new Date().toISOString(),
        };
        collections.set(slug, item);
        return Response.json(item, { status: 201 });
      }

      if (path === "/internal/records" && method === "GET") {
        const col = url.searchParams.get("collection");
        const list = [...records.values()].filter((r) => !col || r.collectionSlug === col);
        return Response.json({ records: list });
      }
      if (path === "/internal/records" && method === "POST") {
        const body = await readBody<Partial<DataRecord>>();
        if (!body.title?.trim()) return Response.json({ error: "Record title is required." }, { status: 400 });
        const id = body.id?.trim() || makeId("rec");
        const existing = records.get(id);
        const rec: DataRecord = {
          id,
          collectionSlug: sanitizeSlug(body.collectionSlug || "projects", "projects"),
          title: body.title.trim(),
          subtitle: body.subtitle?.trim() ?? existing?.subtitle ?? "",
          summary: body.summary?.trim() ?? existing?.summary ?? "",
          status: body.status ?? existing?.status ?? "active",
          badge: body.badge?.trim() ?? existing?.badge ?? "Item",
          metric: body.metric?.trim() ?? existing?.metric ?? "",
          tags: Array.isArray(body.tags) ? body.tags : existing?.tags ?? [],
          artworkKey: normalizeArtworkKey(body.artworkKey ?? existing?.artworkKey),
          externalUrl: body.externalUrl !== undefined ? body.externalUrl : existing?.externalUrl ?? null,
          metadata: body.metadata ?? existing?.metadata ?? {},
          featured: body.featured !== undefined ? Boolean(body.featured) : existing?.featured ?? false,
          updatedAt: new Date().toISOString(),
        };
        records.set(id, rec);
        return Response.json(rec, { status: 201 });
      }
      const delRec = path.match(/^\/internal\/records\/([a-zA-Z0-9_-]+)$/);
      if (delRec && method === "DELETE") {
        records.delete(delRec[1]!);
        return Response.json({ deleted: true });
      }

      if (path === "/internal/sites" && method === "GET") {
        return Response.json({
          sites: [...sites.values()].map((s) => withLiveUrl(s, publicOrigin)),
          templates: TEMPLATE_CATALOG,
        });
      }
      if ((path === "/internal/sites/draft" || path === "/internal/sites/publish") && method === "POST") {
        const body = await readBody<{
          slug: string;
          templateId?: TemplateId;
          config?: Partial<SiteConfig>;
          customCss?: string | null;
          customHtml?: string | null;
        }>();
        const slug = sanitizeSlug(body.slug);
        const existingRaw = sites.get(slug);
        const existing = existingRaw ? withLiveUrl(existingRaw, publicOrigin) : null;
        const templateId = normalizeTemplateId(body.templateId ?? existing?.templateId);
        const config = mergeSiteConfig(templateId, existing, body.config);
        const now = new Date().toISOString();
        const next: Omit<PublishedSite, "liveUrl"> = {
          slug,
          templateId,
          config,
          customCss: body.customCss !== undefined ? body.customCss : existing?.customCss ?? null,
          customHtml: body.customHtml !== undefined ? body.customHtml : existing?.customHtml ?? null,
          publishedAt: path === "/internal/sites/publish" ? now : existing?.publishedAt ?? now,
          updatedAt: now,
        };
        sites.set(slug, next);
        ensureSiteDefaults(slug, config.brandName);
        return Response.json(withLiveUrl(next, publicOrigin));
      }

      const siteMatch = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)$/);
      if (siteMatch && method === "GET") {
        const s = sites.get(sanitizeSlug(siteMatch[1]!));
        if (!s) return Response.json({ error: "Site not found" }, { status: 404 });
        return Response.json({
          site: withLiveUrl(s, publicOrigin),
          records: [...records.values()],
          collections: [...collections.values()],
        });
      }
      if (siteMatch && method === "DELETE") {
        if (sites.size <= 1) {
          return Response.json({ error: "At least one published site must remain active." }, { status: 400 });
        }
        sites.delete(sanitizeSlug(siteMatch[1]!));
        return Response.json({ deleted: true });
      }

      const siteSubmit = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)\/submit$/);
      if (siteSubmit && method === "POST") {
        const body = await readBody<{ name?: string; email?: string; message?: string; itemTitle?: string }>();
        if (!body.name?.trim() || !body.email?.trim() || !body.message?.trim()) {
          return Response.json({ error: "Name, email, and message are required." }, { status: 400 });
        }
        const rec: DataRecord = {
          id: makeId("rec"),
          collectionSlug: "contacts",
          title: body.name.trim(),
          subtitle: body.email.trim(),
          summary: body.message.trim(),
          status: "new",
          badge: "Site Enquiry",
          metric: `/${sanitizeSlug(siteSubmit[1]!)}`,
          tags: [sanitizeSlug(siteSubmit[1]!)],
          artworkKey: "studio-arch",
          externalUrl: null,
          metadata: { email: body.email.trim(), siteSlug: sanitizeSlug(siteSubmit[1]!) },
          featured: false,
          updatedAt: new Date().toISOString(),
        };
        records.set(rec.id, rec);
        return Response.json({ ok: true, record: rec }, { status: 201 });
      }

      const thrMatch = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)\/threads$/);
      if (thrMatch && method === "GET") {
        const slug = sanitizeSlug(thrMatch[1]!);
        return Response.json({
          threads: [...threads.values()]
            .filter((t) => t.siteSlug === slug)
            .map((t) => summarizeThread(t, messagesByThread.get(t.id) ?? [])),
        });
      }
      if (thrMatch && method === "POST") {
        const slug = sanitizeSlug(thrMatch[1]!);
        const s = sites.get(slug);
        if (!s) return Response.json({ error: "Site not found" }, { status: 404 });
        const body = await readBody<{ title?: string }>();
        const id = makeId("thr");
        const now = new Date().toISOString();
        const thr = { id, siteSlug: slug, title: body.title?.trim() || "New AI Chat", createdAt: now, updatedAt: now };
        threads.set(id, thr);
        const starter: SiteMessageRecord = {
          id: makeId("msg"),
          threadId: id,
          role: "assistant",
          content: `New AI session ready for ${s.config.brandName} (/sites/${slug}).`,
          actions: [],
          providerUsed: "system",
          createdAt: now,
        };
        messagesByThread.set(id, [starter]);
        return Response.json(summarizeThread(thr, [starter]), { status: 201 });
      }

      const thrDel = path.match(/^\/internal\/threads\/([a-zA-Z0-9_-]+)$/);
      if (thrDel && method === "DELETE") {
        threads.delete(thrDel[1]!);
        messagesByThread.delete(thrDel[1]!);
        return Response.json({ deleted: true });
      }

      const thrMsgs = path.match(/^\/internal\/threads\/([a-zA-Z0-9_-]+)\/messages$/);
      if (thrMsgs && method === "GET") {
        const t = threads.get(thrMsgs[1]!);
        if (!t) return Response.json({ error: "Thread not found" }, { status: 404 });
        const list = messagesByThread.get(t.id) ?? [];
        return Response.json({ thread: summarizeThread(t, list), messages: list });
      }
      if (thrMsgs && method === "POST") {
        const t = threads.get(thrMsgs[1]!);
        if (!t) return Response.json({ error: "Thread not found" }, { status: 404 });
        const body = await readBody<{
          role: "user" | "assistant";
          content: string;
          actions?: string[];
          providerUsed?: string | null;
        }>();
        const list = messagesByThread.get(t.id) ?? [];
        const msg: SiteMessageRecord = {
          id: makeId("msg"),
          threadId: t.id,
          role: body.role === "user" ? "user" : "assistant",
          content: body.content.trim(),
          actions: body.actions ?? [],
          providerUsed: body.providerUsed ?? null,
          createdAt: new Date().toISOString(),
        };
        list.push(msg);
        messagesByThread.set(t.id, list);
        t.updatedAt = msg.createdAt;
        return Response.json(msg, { status: 201 });
      }

      const siteWf = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)\/workflows$/);
      if (siteWf && method === "POST") {
        const slug = sanitizeSlug(siteWf[1]!);
        const body = await readBody<{
          id?: string;
          name: string;
          description?: string;
          prompt: string;
          triggerType?: WorkflowTriggerType;
        }>();
        const id = body.id?.trim() || makeId("wf");
        const now = new Date().toISOString();
        const wf: SiteWorkflowRecord = {
          id,
          siteSlug: slug,
          name: body.name.trim(),
          description: body.description?.trim() ?? "",
          prompt: body.prompt.trim(),
          triggerType: body.triggerType ?? "manual",
          enabled: true,
          lastRunAt: null,
          lastRunSummary: null,
          runCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        workflows.set(id, wf);
        return Response.json(wf, { status: 201 });
      }

      const wfComp = path.match(/^\/internal\/workflows\/([a-zA-Z0-9_-]+)\/complete$/);
      if (wfComp && method === "POST") {
        const wf = workflows.get(wfComp[1]!);
        if (!wf) return Response.json({ error: "Workflow not found" }, { status: 404 });
        const body = await readBody<{ summary?: string }>();
        wf.runCount += 1;
        wf.lastRunAt = new Date().toISOString();
        wf.lastRunSummary = body.summary?.trim() || "Workflow completed.";
        return Response.json(wf);
      }

      const wfSingle = path.match(/^\/internal\/workflows\/([a-zA-Z0-9_-]+)$/);
      if (wfSingle && method === "GET") {
        const wf = workflows.get(wfSingle[1]!);
        if (!wf) return Response.json({ error: "Workflow not found" }, { status: 404 });
        return Response.json(wf);
      }
      if (wfSingle && method === "DELETE") {
        workflows.delete(wfSingle[1]!);
        return Response.json({ deleted: true });
      }

      if (path === "/internal/mcp-servers" && method === "GET") {
        return Response.json({ mcpServers: [...mcpServers.values()].map(publicMcp) });
      }
      if (path === "/internal/mcp-servers" && method === "POST") {
        const body = await readBody<{
          id?: string;
          name: string;
          endpointUrl: string;
          transport?: "streamable_http" | "http_json";
          authHeader?: string;
          authToken?: string;
        }>();
        const id = body.id?.trim() || makeId("mcp");
        const now = new Date().toISOString();
        const token = body.authToken ?? "";
        const item: McpServerWithSecret = {
          id,
          name: body.name.trim(),
          endpointUrl: body.endpointUrl.trim(),
          transport: body.transport === "http_json" ? "http_json" : "streamable_http",
          authHeader: body.authHeader?.trim() || "Authorization",
          authToken: token,
          hasAuthToken: Boolean(token.trim()),
          enabled: true,
          tools: mcpServers.get(id)?.tools ?? [],
          lastSyncedAt: null,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };
        mcpServers.set(id, item);
        return Response.json(publicMcp(item), { status: 201 });
      }
      const mcpSec = path.match(/^\/internal\/mcp-servers\/([a-zA-Z0-9_-]+)\/secret$/);
      if (mcpSec && method === "GET") {
        const item = mcpServers.get(mcpSec[1]!);
        if (!item) return Response.json({ error: "MCP server not found" }, { status: 404 });
        return Response.json(item);
      }
      const mcpTools = path.match(/^\/internal\/mcp-servers\/([a-zA-Z0-9_-]+)\/tools$/);
      if (mcpTools && method === "POST") {
        const item = mcpServers.get(mcpTools[1]!);
        if (!item) return Response.json({ error: "MCP server not found" }, { status: 404 });
        const body = await readBody<{ tools?: McpToolSpec[]; lastError?: string | null }>();
        item.tools = body.tools ?? [];
        item.lastSyncedAt = new Date().toISOString();
        item.lastError = body.lastError ?? null;
        return Response.json(publicMcp(item));
      }
      const mcpDel = path.match(/^\/internal\/mcp-servers\/([a-zA-Z0-9_-]+)$/);
      if (mcpDel && method === "DELETE") {
        mcpServers.delete(mcpDel[1]!);
        return Response.json({ deleted: true });
      }

      if (path === "/internal/shell-bridges" && method === "GET") {
        return Response.json({ shellBridges: [...shellBridges.values()].map(publicBridge) });
      }
      if (path === "/internal/shell-bridges" && method === "POST") {
        const body = await readBody<{
          id?: string;
          name: string;
          endpointUrl: string;
          defaultCwd?: string;
          authToken?: string;
        }>();
        const id = body.id?.trim() || makeId("shb");
        const now = new Date().toISOString();
        const token = body.authToken ?? "";
        const item: ShellBridgeWithSecret = {
          id,
          name: body.name.trim(),
          endpointUrl: body.endpointUrl.trim().replace(/\/+$/, ""),
          defaultCwd: body.defaultCwd?.trim() ?? "",
          authToken: token,
          hasAuthToken: Boolean(token.trim()),
          enabled: true,
          lastCheckedAt: null,
          lastStatus: null,
          createdAt: now,
          updatedAt: now,
        };
        shellBridges.set(id, item);
        return Response.json(publicBridge(item), { status: 201 });
      }
      const brSec = path.match(/^\/internal\/shell-bridges\/([a-zA-Z0-9_-]+)\/secret$/);
      if (brSec && method === "GET") {
        const item = shellBridges.get(brSec[1]!);
        if (!item) return Response.json({ error: "Shell bridge not found" }, { status: 404 });
        return Response.json(item);
      }
      const brStatus = path.match(/^\/internal\/shell-bridges\/([a-zA-Z0-9_-]+)\/status$/);
      if (brStatus && method === "POST") {
        const item = shellBridges.get(brStatus[1]!);
        if (!item) return Response.json({ error: "Shell bridge not found" }, { status: 404 });
        const body = await readBody<{ status: string }>();
        item.lastCheckedAt = new Date().toISOString();
        item.lastStatus = body.status;
        return Response.json(publicBridge(item));
      }
      const brDel = path.match(/^\/internal\/shell-bridges\/([a-zA-Z0-9_-]+)$/);
      if (brDel && method === "DELETE") {
        shellBridges.delete(brDel[1]!);
        return Response.json({ deleted: true });
      }

      if (path === "/internal/shell/history" && method === "GET") {
        return Response.json({ history: shellHistory.slice(0, 40) });
      }
      if (path === "/internal/shell/history" && method === "POST") {
        const body = await readBody<Omit<ShellHistoryEntry, "id" | "createdAt">>();
        const entry: ShellHistoryEntry = {
          id: makeId("shh"),
          ...body,
          createdAt: new Date().toISOString(),
        };
        shellHistory.unshift(entry);
        return Response.json(entry, { status: 201 });
      }
      if (path === "/internal/shell/history" && method === "DELETE") {
        shellHistory.length = 0;
        return Response.json({ cleared: true });
      }

      if (path === "/internal/auth/op" && method === "POST") {
        const payload = await readBody<AuthOpPayload>();
        const model = String(payload.model || "user");
        let bucket = authRecords.get(model);
        if (!bucket) {
          bucket = new Map();
          authRecords.set(model, bucket);
        }

        if (payload.op === "create") {
          const rec = { ...(payload.data ?? {}) };
          const id = String(rec.id || makeId("auth"));
          rec.id = id;
          bucket.set(id, rec);
          return Response.json({ result: rec });
        }

        const matched = [...bucket.values()].filter((r) => matchesWhere(r, payload.where));
        if (payload.op === "findOne") return Response.json({ result: matched[0] ?? null });
        if (payload.op === "findMany") {
          const sorted = sortAuthRows(matched, payload.sortBy);
          const start = Number(payload.offset ?? 0);
          const end = payload.limit ? start + Number(payload.limit) : undefined;
          return Response.json({ result: sorted.slice(start, end) });
        }
        if (payload.op === "count") return Response.json({ result: matched.length });
        if (payload.op === "update" || payload.op === "updateMany") {
          const targets = payload.op === "update" ? matched.slice(0, 1) : matched;
          let updated: Record<string, unknown> | null = null;
          for (const row of targets) {
            const next = { ...row, ...(payload.update ?? {}) };
            bucket.set(String(next.id || row.id), next);
            updated = next;
          }
          return Response.json({ result: payload.op === "update" ? updated : targets.length });
        }
        if (payload.op === "delete" || payload.op === "deleteMany") {
          const targets = payload.op === "delete" ? matched.slice(0, 1) : matched;
          for (const row of targets) {
            if (row.id) bucket.delete(String(row.id));
          }
          return Response.json({
            result: payload.op === "delete" ? (targets[0] ?? null) : targets.length,
          });
        }
        return Response.json({ error: `Unsupported auth op: ${payload.op}` }, { status: 400 });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    },
  };
}
