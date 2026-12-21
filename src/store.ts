import { DurableObject } from "cloudflare:workers";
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
  truncatePreview,
  validateAuthHeaderName,
  validateRemoteEndpointUrl,
} from "./store-utils.js";
import { runDocOp, type DocOp, type DocTable } from "./flows/store.js";
import type {
  AutonomeEnv,
  DataCollection,
  DataRecord,
  McpServerRecord,
  McpServerWithSecret,
  McpToolSpec,
  PublishedSite,
  RecordStatus,
  ShellBridgeRecord,
  ShellBridgeWithSecret,
  ShellHistoryEntry,
  SiteConfig,
  SiteMessageRecord,
  SiteThreadSummary,
  SiteWorkflowRecord,
  TemplateId,
  WorkflowTriggerType,
  WorkspaceOverview,
} from "./types.js";

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class WorkspaceStore extends DurableObject<AutonomeEnv> {
  #initialized = false;

  #ensureSchemaAndSeed(): void {
    if (this.#initialized) return;
    const sql = this.ctx.storage.sql;

    sql.exec(`
      CREATE TABLE IF NOT EXISTS collections (
        slug TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        icon TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        collection_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL,
        summary TEXT NOT NULL,
        status TEXT NOT NULL,
        badge TEXT NOT NULL,
        metric TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        artwork_key TEXT NOT NULL,
        external_url TEXT,
        metadata_json TEXT NOT NULL,
        featured INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection_slug, updated_at DESC);

      CREATE TABLE IF NOT EXISTS published_sites (
        slug TEXT PRIMARY KEY,
        template_id TEXT NOT NULL,
        config_json TEXT NOT NULL,
        custom_css TEXT,
        custom_html TEXT,
        published_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS site_threads (
        id TEXT PRIMARY KEY,
        site_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_site_threads_slug ON site_threads(site_slug, updated_at DESC);

      CREATE TABLE IF NOT EXISTS site_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        actions_json TEXT NOT NULL,
        provider_used TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_site_messages_thread ON site_messages(thread_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS site_workflows (
        id TEXT PRIMARY KEY,
        site_slug TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        prompt TEXT NOT NULL,
        trigger_type TEXT NOT NULL DEFAULT 'manual',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        last_run_summary TEXT,
        run_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_site_workflows_slug ON site_workflows(site_slug, created_at ASC);

      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        transport TEXT NOT NULL DEFAULT 'streamable_http',
        auth_header TEXT NOT NULL DEFAULT 'Authorization',
        auth_token TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        tools_json TEXT NOT NULL DEFAULT '[]',
        last_synced_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shell_bridges (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        default_cwd TEXT NOT NULL DEFAULT '',
        auth_token TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_checked_at TEXT,
        last_status TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shell_history (
        id TEXT PRIMARY KEY,
        command TEXT NOT NULL,
        mode TEXT NOT NULL,
        target_name TEXT,
        output TEXT NOT NULL,
        exit_code INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_records (
        model TEXT NOT NULL,
        id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (model, id)
      );
      CREATE INDEX IF NOT EXISTS idx_auth_records_model ON auth_records(model);

      CREATE TABLE IF NOT EXISTS flow_docs (
        kind TEXT NOT NULL,
        id TEXT NOT NULL,
        part INTEGER NOT NULL,
        data TEXT NOT NULL,
        created INTEGER NOT NULL,
        PRIMARY KEY (kind, id, part)
      );
    `);

    const colCount = sql.exec(`SELECT COUNT(*) AS cnt FROM collections`).one();
    if (Number(colCount.cnt ?? 0) === 0) {
      for (const c of DEFAULT_COLLECTION_SEED) {
        sql.exec(
          `INSERT INTO collections (slug, name, description, icon, created_at) VALUES (?, ?, ?, ?, ?)`,
          c.slug,
          c.name,
          c.description,
          c.icon,
          c.createdAt,
        );
      }
      for (const r of DEFAULT_RECORD_SEED) {
        this.#insertOrReplaceRecord(r);
      }
    }

    const siteCount = sql.exec(`SELECT COUNT(*) AS cnt FROM published_sites`).one();
    if (Number(siteCount.cnt ?? 0) === 0) {
      const now = new Date().toISOString();
      const starterSites: Array<{ slug: string; templateId: TemplateId }> = [
        { slug: DEFAULT_SITE_SLUG, templateId: "atelier-studio" },
        { slug: "pulse-launch", templateId: "saas-prism" },
      ];
      for (const item of starterSites) {
        const cfg = defaultSiteConfigFor(item.templateId);
        sql.exec(
          `INSERT INTO published_sites (slug, template_id, config_json, custom_css, custom_html, published_at, updated_at)
           VALUES (?, ?, ?, NULL, NULL, ?, ?)`,
          item.slug,
          item.templateId,
          JSON.stringify(cfg),
          now,
          now,
        );
      }
    }

    const existingSites = sql.exec(`SELECT slug, config_json FROM published_sites`).toArray();
    for (const row of existingSites) {
      const cfg = parseJson<Partial<SiteConfig>>(row.config_json, {});
      this.#ensureSiteWorkspaceDefaults(String(row.slug), cfg.brandName);
    }

    this.#initialized = true;
  }

  #ensureSiteWorkspaceDefaults(siteSlug: string, brandName?: string): void {
    const sql = this.ctx.storage.sql;
    const slug = sanitizeSlug(siteSlug);
    const label = brandName?.trim() || slug;
    const now = new Date().toISOString();

    const thrCount = sql
      .exec(`SELECT COUNT(*) AS cnt FROM site_threads WHERE site_slug = ?`, slug)
      .one();
    if (Number(thrCount.cnt ?? 0) === 0) {
      const threadId = makeId("thr");
      sql.exec(
        `INSERT INTO site_threads (id, site_slug, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
        threadId,
        slug,
        "Launch & Brand Design",
        now,
        now,
      );
      sql.exec(
        `INSERT INTO site_messages (id, thread_id, role, content, actions_json, provider_used, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        makeId("msg"),
        threadId,
        "assistant",
        `Workspace ready for ${label} (/sites/${slug}). Ask me to switch templates, rewrite headlines & colors, add records, inject custom CSS/HTML, or call connected MCP tools.`,
        JSON.stringify([]),
        "system",
        now,
      );
    }

    const wfCount = sql
      .exec(`SELECT COUNT(*) AS cnt FROM site_workflows WHERE site_slug = ?`, slug)
      .one();
    if (Number(wfCount.cnt ?? 0) === 0) {
      for (const wf of defaultWorkflowsForSite(slug, label)) {
        sql.exec(
          `INSERT INTO site_workflows (
             id, site_slug, name, description, prompt, trigger_type, enabled,
             last_run_at, last_run_summary, run_count, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, 0, ?, ?)`,
          makeId("wf"),
          slug,
          wf.name,
          wf.description,
          wf.prompt,
          wf.triggerType,
          now,
          now,
        );
      }
    }
  }

  #flowDocs: DocTable = {
    read: (kind, id) =>
      this.ctx.storage.sql
        .exec(`SELECT data FROM flow_docs WHERE kind = ? AND id = ? ORDER BY part`, kind, id)
        .toArray()
        .map((r) => String(r.data)),
    write: (kind, id, parts) => {
      const sql = this.ctx.storage.sql;
      const old = sql
        .exec(`SELECT created FROM flow_docs WHERE kind = ? AND id = ? LIMIT 1`, kind, id)
        .toArray()[0];
      const created = Number(old?.created ?? Date.now());
      this.ctx.storage.transactionSync(() => {
      sql.exec(`DELETE FROM flow_docs WHERE kind = ? AND id = ?`, kind, id);
      parts.forEach((data, part) =>
        sql.exec(
          `INSERT INTO flow_docs (kind, id, part, data, created) VALUES (?, ?, ?, ?, ?)`,
          kind,
          id,
          part,
          data,
          created,
        ),
      );
      });
    },
    remove: (kind, id) => {
      this.ctx.storage.sql.exec(`DELETE FROM flow_docs WHERE kind = ? AND id = ?`, kind, id);
    },
    ids: (kind) =>
      this.ctx.storage.sql
        .exec(`SELECT id FROM flow_docs WHERE kind = ? AND part = 0 ORDER BY created DESC, rowid DESC`, kind)
        .toArray()
        .map((r) => String(r.id)),
  };

  #insertOrReplaceRecord(r: DataRecord): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO records (
        id, collection_slug, title, subtitle, summary, status, badge, metric,
        tags_json, artwork_key, external_url, metadata_json, featured, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id,
      r.collectionSlug,
      r.title,
      r.subtitle,
      r.summary,
      r.status,
      r.badge,
      r.metric,
      JSON.stringify(r.tags),
      r.artworkKey,
      r.externalUrl ?? null,
      JSON.stringify(r.metadata ?? {}),
      r.featured ? 1 : 0,
      r.updatedAt,
    );
  }

  #mapCollectionRow(row: Record<string, unknown>): DataCollection {
    return {
      slug: String(row.slug),
      name: String(row.name),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? "layers"),
      createdAt: String(row.created_at),
    };
  }

  #mapRecordRow(row: Record<string, unknown>): DataRecord {
    const rawStatus = String(row.status ?? "active");
    const status: RecordStatus =
      rawStatus === "featured" ||
      rawStatus === "draft" ||
      rawStatus === "new" ||
      rawStatus === "archived"
        ? rawStatus
        : "active";
    return {
      id: String(row.id),
      collectionSlug: String(row.collection_slug),
      title: String(row.title),
      subtitle: String(row.subtitle ?? ""),
      summary: String(row.summary ?? ""),
      status,
      badge: String(row.badge ?? ""),
      metric: String(row.metric ?? ""),
      tags: parseJson<string[]>(row.tags_json, []),
      artworkKey: normalizeArtworkKey(row.artwork_key),
      externalUrl: row.external_url ? String(row.external_url) : null,
      metadata: parseJson<Record<string, string>>(row.metadata_json, {}),
      featured: Number(row.featured ?? 0) === 1,
      updatedAt: String(row.updated_at),
    };
  }

  #mapSiteRow(row: Record<string, unknown>, origin: string): PublishedSite {
    const slug = String(row.slug);
    const templateId = normalizeTemplateId(row.template_id);
    const parsedConfig = parseJson<Partial<SiteConfig>>(row.config_json, {});
    return {
      slug,
      templateId,
      config: { ...defaultSiteConfigFor(templateId), ...parsedConfig },
      customCss: row.custom_css ? String(row.custom_css) : null,
      customHtml: row.custom_html ? String(row.custom_html) : null,
      publishedAt: String(row.published_at),
      updatedAt: String(row.updated_at),
      liveUrl: siteLiveUrl(origin, slug),
    };
  }

  #mapThreadRow(row: Record<string, unknown>): SiteThreadSummary {
    const id = String(row.id);
    const stats = this.ctx.storage.sql
      .exec(`SELECT COUNT(*) AS cnt FROM site_messages WHERE thread_id = ?`, id)
      .one();
    const latest = this.ctx.storage.sql
      .exec(
        `SELECT content FROM site_messages WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        id,
      )
      .toArray();
    return {
      id,
      siteSlug: String(row.site_slug),
      title: String(row.title),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messageCount: Number(stats.cnt ?? 0),
      lastMessagePreview: truncatePreview(latest[0]?.content ? String(latest[0].content) : null),
    };
  }

  #mapMessageRow(row: Record<string, unknown>): SiteMessageRecord {
    return {
      id: String(row.id),
      threadId: String(row.thread_id),
      role: row.role === "user" ? "user" : "assistant",
      content: String(row.content),
      actions: parseJson<string[]>(row.actions_json, []),
      providerUsed: row.provider_used ? String(row.provider_used) : null,
      createdAt: String(row.created_at),
    };
  }

  #mapWorkflowRow(row: Record<string, unknown>): SiteWorkflowRecord {
    const rawTrigger = String(row.trigger_type ?? "manual");
    const triggerType: WorkflowTriggerType =
      rawTrigger === "on_record_change" || rawTrigger === "weekly" ? rawTrigger : "manual";
    return {
      id: String(row.id),
      siteSlug: String(row.site_slug),
      name: String(row.name),
      description: String(row.description ?? ""),
      prompt: String(row.prompt),
      triggerType,
      enabled: Number(row.enabled ?? 1) === 1,
      lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
      lastRunSummary: row.last_run_summary ? String(row.last_run_summary) : null,
      runCount: Number(row.run_count ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  #mapMcpRow(row: Record<string, unknown>): McpServerWithSecret {
    const transport = row.transport === "http_json" ? "http_json" : "streamable_http";
    const authToken = String(row.auth_token ?? "");
    return {
      id: String(row.id),
      name: String(row.name),
      endpointUrl: String(row.endpoint_url),
      transport,
      authHeader: String(row.auth_header || "Authorization"),
      hasAuthToken: Boolean(authToken.trim()),
      authToken,
      enabled: Number(row.enabled ?? 1) === 1,
      tools: parseJson<McpToolSpec[]>(row.tools_json, []),
      lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  #publicMcp(item: McpServerWithSecret): McpServerRecord {
    const { authToken: _secret, ...rest } = item;
    return rest;
  }

  #mapBridgeRow(row: Record<string, unknown>): ShellBridgeWithSecret {
    const authToken = String(row.auth_token ?? "");
    return {
      id: String(row.id),
      name: String(row.name),
      endpointUrl: String(row.endpoint_url),
      defaultCwd: String(row.default_cwd ?? ""),
      hasAuthToken: Boolean(authToken.trim()),
      authToken,
      enabled: Number(row.enabled ?? 1) === 1,
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      lastStatus: row.last_status ? String(row.last_status) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  #publicBridge(item: ShellBridgeWithSecret): ShellBridgeRecord {
    const { authToken: _secret, ...rest } = item;
    return rest;
  }

  #mapShellHistoryRow(row: Record<string, unknown>): ShellHistoryEntry {
    const rawMode = String(row.mode ?? "builtin");
    const mode: ShellHistoryEntry["mode"] =
      rawMode === "bridge" || rawMode === "mcp" || rawMode === "ai" ? rawMode : "builtin";
    return {
      id: String(row.id),
      command: String(row.command),
      mode,
      targetName: row.target_name ? String(row.target_name) : null,
      output: String(row.output ?? ""),
      exitCode: Number(row.exit_code ?? 0),
      durationMs: Number(row.duration_ms ?? 0),
      createdAt: String(row.created_at),
    };
  }

  #listCollections(): DataCollection[] {
    return this.ctx.storage.sql
      .exec(`SELECT * FROM collections ORDER BY created_at ASC`)
      .toArray()
      .map((r) => this.#mapCollectionRow(r));
  }

  #listRecords(collectionSlug?: string): DataRecord[] {
    const rows = collectionSlug
      ? this.ctx.storage.sql
          .exec(
            `SELECT * FROM records WHERE collection_slug = ? ORDER BY featured DESC, updated_at DESC`,
            sanitizeSlug(collectionSlug, "projects"),
          )
          .toArray()
      : this.ctx.storage.sql
          .exec(`SELECT * FROM records ORDER BY featured DESC, updated_at DESC`)
          .toArray();
    return rows.map((r) => this.#mapRecordRow(r));
  }

  #listSites(origin: string): PublishedSite[] {
    return this.ctx.storage.sql
      .exec(`SELECT * FROM published_sites ORDER BY updated_at DESC`)
      .toArray()
      .map((r) => this.#mapSiteRow(r, origin));
  }

  #getSite(slug: string, origin: string): PublishedSite | null {
    const rows = this.ctx.storage.sql
      .exec(`SELECT * FROM published_sites WHERE slug = ?`, sanitizeSlug(slug))
      .toArray();
    return rows[0] ? this.#mapSiteRow(rows[0], origin) : null;
  }

  #getOverview(origin: string): WorkspaceOverview {
    const collections = this.#listCollections();
    const records = this.#listRecords();
    const sites = this.#listSites(origin);
    const threads = this.ctx.storage.sql
      .exec(`SELECT * FROM site_threads ORDER BY updated_at DESC`)
      .toArray()
      .map((r) => this.#mapThreadRow(r));
    const workflows = this.ctx.storage.sql
      .exec(`SELECT * FROM site_workflows ORDER BY updated_at DESC, created_at ASC`)
      .toArray()
      .map((r) => this.#mapWorkflowRow(r));
    const mcpServers = this.ctx.storage.sql
      .exec(`SELECT * FROM mcp_servers ORDER BY created_at DESC`)
      .toArray()
      .map((r) => this.#publicMcp(this.#mapMcpRow(r)));
    const shellBridges = this.ctx.storage.sql
      .exec(`SELECT * FROM shell_bridges ORDER BY created_at DESC`)
      .toArray()
      .map((r) => this.#publicBridge(this.#mapBridgeRow(r)));
    const shellHistory = this.ctx.storage.sql
      .exec(`SELECT * FROM shell_history ORDER BY created_at DESC, rowid DESC LIMIT 40`)
      .toArray()
      .map((r) => this.#mapShellHistoryRow(r));

    return {
      workspace: {
        name: this.env.WORKSPACE_NAME || "Autonome OS",
        tagline:
          this.env.WORKSPACE_TAGLINE ||
          "Bring Your Own MCP, Shell & AI Agent — Hosted on Cloudflare Workers",
      },
      collections,
      records,
      sites,
      threads,
      workflows,
      mcpServers,
      shellBridges,
      shellHistory,
      templates: TEMPLATE_CATALOG,
      stats: computeOverviewStats({
        collections,
        records,
        sites,
        mcpServers,
        shellBridges,
        workflows,
      }),
    };
  }

  override async fetch(request: Request): Promise<Response> {
    this.#ensureSchemaAndSeed();
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const publicOrigin = url.searchParams.get("origin") || request.headers.get("x-public-origin") || "";

    if (request.method === "GET" && path === "/internal/overview") {
      return Response.json(this.#getOverview(publicOrigin));
    }

    // Collections
    if (path === "/internal/collections" && request.method === "GET") {
      return Response.json({ collections: this.#listCollections() });
    }
    if (path === "/internal/collections" && request.method === "POST") {
      try {
        const body = (await request.json()) as {
          slug: string;
          name: string;
          description?: string;
          icon?: string;
        };
        const slug = sanitizeSlug(body.slug || body.name, "");
        if (!slug || !body.name?.trim()) {
          return Response.json({ error: "Collection slug and name are required." }, { status: 400 });
        }
        const now = new Date().toISOString();
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO collections (slug, name, description, icon, created_at) VALUES (?, ?, ?, ?, ?)`,
          slug,
          body.name.trim(),
          body.description?.trim() ?? "",
          body.icon?.trim() || "layers",
          now,
        );
        return Response.json(
          this.#listCollections().find((c) => c.slug === slug),
          { status: 201 },
        );
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
    }

    // Records
    if (path === "/internal/flows/op" && request.method === "POST") {
      return Response.json({ result: runDocOp(this.#flowDocs, (await request.json()) as DocOp) });
    }
    if (path === "/internal/records/bulk" && request.method === "POST") {
      const { records } = (await request.json()) as { records: DataRecord[] };
      this.ctx.storage.transactionSync(() => {
        for (const record of records) this.#insertOrReplaceRecord(record);
      });
      return Response.json({ saved: records.length }, { status: 201 });
    }
    if (path === "/internal/records" && request.method === "GET") {
      const col = url.searchParams.get("collection") || undefined;
      return Response.json({ records: this.#listRecords(col) });
    }
    if (path === "/internal/records" && request.method === "POST") {
      try {
        const body = (await request.json()) as Partial<DataRecord>;
        if (!body.title?.trim()) {
          return Response.json({ error: "Record title is required." }, { status: 400 });
        }
        const id = body.id?.trim() || makeId("rec");
        const collectionSlug = sanitizeSlug(body.collectionSlug || "projects", "projects");
        const existingRows = this.ctx.storage.sql
          .exec(`SELECT * FROM records WHERE id = ?`, id)
          .toArray();
        const existing = existingRows[0] ? this.#mapRecordRow(existingRows[0]) : null;
        const record: DataRecord = {
          id,
          collectionSlug,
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
        this.#insertOrReplaceRecord(record);
        return Response.json(record, { status: 201 });
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
    }
    const recDeleteMatch = path.match(/^\/internal\/records\/([a-zA-Z0-9_-]+)$/);
    if (recDeleteMatch && request.method === "DELETE") {
      this.ctx.storage.sql.exec(`DELETE FROM records WHERE id = ?`, recDeleteMatch[1]!);
      return Response.json({ deleted: true });
    }

    // Sites
    if (path === "/internal/sites" && request.method === "GET") {
      return Response.json({
        sites: this.#listSites(publicOrigin),
        templates: TEMPLATE_CATALOG,
      });
    }
    if ((path === "/internal/sites/draft" || path === "/internal/sites/publish") && request.method === "POST") {
      try {
        const body = (await request.json()) as {
          slug: string;
          templateId?: TemplateId;
          config?: Partial<SiteConfig>;
          customCss?: string | null;
          customHtml?: string | null;
        };
        const slug = sanitizeSlug(body.slug);
        const existing = this.#getSite(slug, publicOrigin);
        const templateId = normalizeTemplateId(body.templateId ?? existing?.templateId);
        const mergedConfig = mergeSiteConfig(templateId, existing, body.config);
        const customCss = body.customCss !== undefined ? body.customCss : existing?.customCss ?? null;
        const customHtml = body.customHtml !== undefined ? body.customHtml : existing?.customHtml ?? null;
        const now = new Date().toISOString();
        const publishedAt =
          path === "/internal/sites/publish" ? now : existing?.publishedAt ?? now;
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO published_sites (slug, template_id, config_json, custom_css, custom_html, published_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          slug,
          templateId,
          JSON.stringify(mergedConfig),
          customCss,
          customHtml,
          publishedAt,
          now,
        );
        this.#ensureSiteWorkspaceDefaults(slug, mergedConfig.brandName);
        return Response.json(this.#getSite(slug, publicOrigin));
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
    }

    const siteMatch = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)$/);
    if (siteMatch && request.method === "GET") {
      const site = this.#getSite(siteMatch[1]!, publicOrigin);
      if (!site) return Response.json({ error: "Site not found" }, { status: 404 });
      return Response.json({
        site,
        records: this.#listRecords(),
        collections: this.#listCollections(),
      });
    }
    if (siteMatch && request.method === "DELETE") {
      const clean = sanitizeSlug(siteMatch[1]!);
      const total = this.ctx.storage.sql.exec(`SELECT COUNT(*) AS cnt FROM published_sites`).one();
      if (Number(total.cnt ?? 0) <= 1) {
        return Response.json(
          { error: "At least one published site must remain active." },
          { status: 400 },
        );
      }
      this.ctx.storage.sql.exec(
        `DELETE FROM site_messages WHERE thread_id IN (SELECT id FROM site_threads WHERE site_slug = ?)`,
        clean,
      );
      this.ctx.storage.sql.exec(`DELETE FROM site_threads WHERE site_slug = ?`, clean);
      this.ctx.storage.sql.exec(`DELETE FROM site_workflows WHERE site_slug = ?`, clean);
      this.ctx.storage.sql.exec(`DELETE FROM published_sites WHERE slug = ?`, clean);
      return Response.json({ deleted: true });
    }

    const siteSubmitMatch = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)\/submit$/);
    if (siteSubmitMatch && request.method === "POST") {
      const slug = sanitizeSlug(siteSubmitMatch[1]!);
      const body = (await request.json().catch(() => ({}))) as {
        name?: string;
        email?: string;
        message?: string;
        itemTitle?: string;
      };
      if (!body.name?.trim() || !body.email?.trim() || !body.message?.trim()) {
        return Response.json(
          { error: "Name, email, and message are required." },
          { status: 400 },
        );
      }
      const record: DataRecord = {
        id: makeId("rec"),
        collectionSlug: "contacts",
        title: body.name.trim(),
        subtitle: body.email.trim(),
        summary: body.message.trim(),
        status: "new",
        badge: "Site Enquiry",
        metric: `/${slug}`,
        tags: [slug, body.itemTitle?.trim() ? "Item" : "Contact"].filter(Boolean),
        artworkKey: "studio-arch",
        externalUrl: null,
        metadata: {
          email: body.email.trim(),
          siteSlug: slug,
          ...(body.itemTitle ? { itemTitle: body.itemTitle.trim() } : {}),
        },
        featured: false,
        updatedAt: new Date().toISOString(),
      };
      this.#insertOrReplaceRecord(record);
      return Response.json({ ok: true, record }, { status: 201 });
    }

    // Site AI Chat Threads & Messages
    const siteThreadsMatch = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)\/threads$/);
    if (siteThreadsMatch && request.method === "GET") {
      const slug = sanitizeSlug(siteThreadsMatch[1]!);
      const threads = this.ctx.storage.sql
        .exec(`SELECT * FROM site_threads WHERE site_slug = ? ORDER BY updated_at DESC`, slug)
        .toArray()
        .map((r) => this.#mapThreadRow(r));
      return Response.json({ threads });
    }
    if (siteThreadsMatch && request.method === "POST") {
      const slug = sanitizeSlug(siteThreadsMatch[1]!);
      const site = this.#getSite(slug, publicOrigin);
      if (!site) return Response.json({ error: `Site "${slug}" not found.` }, { status: 404 });
      const body = (await request.json().catch(() => ({}))) as { title?: string };
      const now = new Date().toISOString();
      const id = makeId("thr");
      const title = body.title?.trim() || "New AI Chat";
      this.ctx.storage.sql.exec(
        `INSERT INTO site_threads (id, site_slug, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
        id,
        slug,
        title,
        now,
        now,
      );
      this.ctx.storage.sql.exec(
        `INSERT INTO site_messages (id, thread_id, role, content, actions_json, provider_used, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        makeId("msg"),
        id,
        "assistant",
        `New AI session ready for ${site.config.brandName} (/sites/${slug}).`,
        JSON.stringify([]),
        "system",
        now,
      );
      const row = this.ctx.storage.sql.exec(`SELECT * FROM site_threads WHERE id = ?`, id).one();
      return Response.json(this.#mapThreadRow(row), { status: 201 });
    }

    const threadMatch = path.match(/^\/internal\/threads\/([a-zA-Z0-9_-]+)$/);
    if (threadMatch && request.method === "DELETE") {
      this.ctx.storage.sql.exec(`DELETE FROM site_messages WHERE thread_id = ?`, threadMatch[1]!);
      this.ctx.storage.sql.exec(`DELETE FROM site_threads WHERE id = ?`, threadMatch[1]!);
      return Response.json({ deleted: true });
    }

    const threadMsgsMatch = path.match(/^\/internal\/threads\/([a-zA-Z0-9_-]+)\/messages$/);
    if (threadMsgsMatch && request.method === "GET") {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM site_threads WHERE id = ?`, threadMsgsMatch[1]!)
        .toArray();
      if (!rows[0]) return Response.json({ error: "Thread not found" }, { status: 404 });
      const messages = this.ctx.storage.sql
        .exec(
          `SELECT * FROM site_messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC`,
          threadMsgsMatch[1]!,
        )
        .toArray()
        .map((r) => this.#mapMessageRow(r));
      return Response.json({ thread: this.#mapThreadRow(rows[0]), messages });
    }
    if (threadMsgsMatch && request.method === "POST") {
      const thrRows = this.ctx.storage.sql
        .exec(`SELECT * FROM site_threads WHERE id = ?`, threadMsgsMatch[1]!)
        .toArray();
      if (!thrRows[0]) return Response.json({ error: "Thread not found" }, { status: 404 });
      const thread = this.#mapThreadRow(thrRows[0]);
      const body = (await request.json()) as {
        role: "user" | "assistant";
        content: string;
        actions?: string[];
        providerUsed?: string | null;
      };
      const content = body.content?.trim() ?? "";
      if (!content) return Response.json({ error: "Message content is required." }, { status: 400 });
      const now = new Date().toISOString();
      const id = makeId("msg");
      this.ctx.storage.sql.exec(
        `INSERT INTO site_messages (id, thread_id, role, content, actions_json, provider_used, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        thread.id,
        body.role === "user" ? "user" : "assistant",
        content,
        JSON.stringify(Array.isArray(body.actions) ? body.actions : []),
        body.providerUsed ?? null,
        now,
      );
      const shouldRename =
        body.role === "user" && (thread.title === "New AI Chat" || thread.title === "New Chat");
      const nextTitle = shouldRename
        ? content.length > 48
          ? `${content.slice(0, 45).trim()}...`
          : content
        : thread.title;
      this.ctx.storage.sql.exec(
        `UPDATE site_threads SET title = ?, updated_at = ? WHERE id = ?`,
        nextTitle,
        now,
        thread.id,
      );
      const row = this.ctx.storage.sql.exec(`SELECT * FROM site_messages WHERE id = ?`, id).one();
      return Response.json(this.#mapMessageRow(row), { status: 201 });
    }

    // Site Workflows
    const siteWfMatch = path.match(/^\/internal\/sites\/([a-zA-Z0-9_-]+)\/workflows$/);
    if (siteWfMatch && request.method === "GET") {
      const slug = sanitizeSlug(siteWfMatch[1]!);
      const workflows = this.ctx.storage.sql
        .exec(`SELECT * FROM site_workflows WHERE site_slug = ? ORDER BY created_at ASC`, slug)
        .toArray()
        .map((r) => this.#mapWorkflowRow(r));
      return Response.json({ workflows });
    }
    if (siteWfMatch && request.method === "POST") {
      const slug = sanitizeSlug(siteWfMatch[1]!);
      const site = this.#getSite(slug, publicOrigin);
      if (!site) return Response.json({ error: `Site "${slug}" not found.` }, { status: 404 });
      const body = (await request.json()) as {
        id?: string;
        name: string;
        description?: string;
        prompt: string;
        triggerType?: WorkflowTriggerType;
        enabled?: boolean;
      };
      if (!body.name?.trim() || !body.prompt?.trim()) {
        return Response.json(
          { error: "Workflow name and prompt are required." },
          { status: 400 },
        );
      }
      const id = body.id?.trim() || makeId("wf");
      const existingRows = this.ctx.storage.sql
        .exec(`SELECT * FROM site_workflows WHERE id = ?`, id)
        .toArray();
      const existing = existingRows[0] ? this.#mapWorkflowRow(existingRows[0]) : null;
      const now = new Date().toISOString();
      const triggerType: WorkflowTriggerType =
        body.triggerType === "on_record_change" || body.triggerType === "weekly"
          ? body.triggerType
          : "manual";
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO site_workflows (
           id, site_slug, name, description, prompt, trigger_type, enabled,
           last_run_at, last_run_summary, run_count, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        slug,
        body.name.trim(),
        body.description?.trim() ?? existing?.description ?? "",
        body.prompt.trim(),
        triggerType,
        body.enabled === false ? 0 : 1,
        existing?.lastRunAt ?? null,
        existing?.lastRunSummary ?? null,
        existing?.runCount ?? 0,
        existing?.createdAt ?? now,
        now,
      );
      const saved = this.ctx.storage.sql.exec(`SELECT * FROM site_workflows WHERE id = ?`, id).one();
      return Response.json(this.#mapWorkflowRow(saved), { status: 201 });
    }

    const wfCompleteMatch = path.match(/^\/internal\/workflows\/([a-zA-Z0-9_-]+)\/complete$/);
    if (wfCompleteMatch && request.method === "POST") {
      const existing = this.ctx.storage.sql
        .exec(`SELECT * FROM site_workflows WHERE id = ?`, wfCompleteMatch[1]!)
        .toArray();
      if (!existing[0]) return Response.json({ error: "Workflow not found" }, { status: 404 });
      const body = (await request.json().catch(() => ({}))) as { summary?: string };
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec(
        `UPDATE site_workflows SET last_run_at = ?, last_run_summary = ?, run_count = run_count + 1, updated_at = ? WHERE id = ?`,
        now,
        body.summary?.trim() || "Workflow completed.",
        now,
        wfCompleteMatch[1]!,
      );
      const updated = this.ctx.storage.sql
        .exec(`SELECT * FROM site_workflows WHERE id = ?`, wfCompleteMatch[1]!)
        .one();
      return Response.json(this.#mapWorkflowRow(updated));
    }

    const wfMatch = path.match(/^\/internal\/workflows\/([a-zA-Z0-9_-]+)$/);
    if (wfMatch && request.method === "GET") {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM site_workflows WHERE id = ?`, wfMatch[1]!)
        .toArray();
      if (!rows[0]) return Response.json({ error: "Workflow not found" }, { status: 404 });
      return Response.json(this.#mapWorkflowRow(rows[0]));
    }
    if (wfMatch && request.method === "DELETE") {
      this.ctx.storage.sql.exec(`DELETE FROM site_workflows WHERE id = ?`, wfMatch[1]!);
      return Response.json({ deleted: true });
    }

    // BYO MCP Servers
    if (path === "/internal/mcp-servers" && request.method === "GET") {
      const list = this.ctx.storage.sql
        .exec(`SELECT * FROM mcp_servers ORDER BY created_at DESC`)
        .toArray()
        .map((r) => this.#publicMcp(this.#mapMcpRow(r)));
      return Response.json({ mcpServers: list });
    }
    if (path === "/internal/mcp-servers" && request.method === "POST") {
      const body = (await request.json()) as {
        id?: string;
        name: string;
        endpointUrl: string;
        transport?: "streamable_http" | "http_json";
        authHeader?: string;
        authToken?: string;
        enabled?: boolean;
      };
      if (!body.name?.trim() || !body.endpointUrl?.trim()) {
        return Response.json(
          { error: "MCP server name and endpointUrl are required." },
          { status: 400 },
        );
      }
      const id = body.id?.trim() || makeId("mcp");
      const existingRows = this.ctx.storage.sql
        .exec(`SELECT * FROM mcp_servers WHERE id = ?`, id)
        .toArray();
      const existing = existingRows[0] ? this.#mapMcpRow(existingRows[0]) : null;
      let endpointUrl: string;
      let authHeader: string;
      try {
        endpointUrl = validateRemoteEndpointUrl(body.endpointUrl);
        authHeader = validateAuthHeaderName(body.authHeader?.trim() || existing?.authHeader || "Authorization");
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
      const now = new Date().toISOString();
      const originChanged = existing ? new URL(endpointUrl).origin !== new URL(existing.endpointUrl).origin : false;
      const authToken =
        body.authToken !== undefined ? body.authToken : originChanged ? "" : existing?.authToken ?? "";
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO mcp_servers (
           id, name, endpoint_url, transport, auth_header, auth_token, enabled,
           tools_json, last_synced_at, last_error, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        body.name.trim(),
        endpointUrl,
        body.transport === "http_json" ? "http_json" : "streamable_http",
        authHeader,
        authToken,
        body.enabled === false ? 0 : 1,
        JSON.stringify(existing?.tools ?? []),
        existing?.lastSyncedAt ?? null,
        existing?.lastError ?? null,
        existing?.createdAt ?? now,
        now,
      );
      const saved = this.ctx.storage.sql.exec(`SELECT * FROM mcp_servers WHERE id = ?`, id).one();
      return Response.json(this.#publicMcp(this.#mapMcpRow(saved)), { status: 201 });
    }

    const mcpSecretMatch = path.match(/^\/internal\/mcp-servers\/([a-zA-Z0-9_-]+)\/secret$/);
    if (mcpSecretMatch && request.method === "GET") {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM mcp_servers WHERE id = ?`, mcpSecretMatch[1]!)
        .toArray();
      if (!rows[0]) return Response.json({ error: "MCP server not found" }, { status: 404 });
      return Response.json(this.#mapMcpRow(rows[0]));
    }

    const mcpToolsMatch = path.match(/^\/internal\/mcp-servers\/([a-zA-Z0-9_-]+)\/tools$/);
    if (mcpToolsMatch && request.method === "POST") {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM mcp_servers WHERE id = ?`, mcpToolsMatch[1]!)
        .toArray();
      if (!rows[0]) return Response.json({ error: "MCP server not found" }, { status: 404 });
      const body = (await request.json()) as {
        tools?: McpToolSpec[];
        lastError?: string | null;
      };
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec(
        `UPDATE mcp_servers SET tools_json = ?, last_synced_at = ?, last_error = ?, updated_at = ? WHERE id = ?`,
        JSON.stringify(Array.isArray(body.tools) ? body.tools : []),
        now,
        body.lastError ?? null,
        now,
        mcpToolsMatch[1]!,
      );
      const updated = this.ctx.storage.sql
        .exec(`SELECT * FROM mcp_servers WHERE id = ?`, mcpToolsMatch[1]!)
        .one();
      return Response.json(this.#publicMcp(this.#mapMcpRow(updated)));
    }

    const mcpMatch = path.match(/^\/internal\/mcp-servers\/([a-zA-Z0-9_-]+)$/);
    if (mcpMatch && request.method === "DELETE") {
      this.ctx.storage.sql.exec(`DELETE FROM mcp_servers WHERE id = ?`, mcpMatch[1]!);
      return Response.json({ deleted: true });
    }

    // BYO Shell Bridges
    if (path === "/internal/shell-bridges" && request.method === "GET") {
      const bridges = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_bridges ORDER BY created_at DESC`)
        .toArray()
        .map((r) => this.#publicBridge(this.#mapBridgeRow(r)));
      return Response.json({ shellBridges: bridges });
    }
    if (path === "/internal/shell-bridges" && request.method === "POST") {
      const body = (await request.json()) as {
        id?: string;
        name: string;
        endpointUrl: string;
        defaultCwd?: string;
        authToken?: string;
        enabled?: boolean;
      };
      if (!body.name?.trim() || !body.endpointUrl?.trim()) {
        return Response.json(
          { error: "Shell bridge name and endpointUrl are required." },
          { status: 400 },
        );
      }
      const id = body.id?.trim() || makeId("shb");
      const existingRows = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_bridges WHERE id = ?`, id)
        .toArray();
      const existing = existingRows[0] ? this.#mapBridgeRow(existingRows[0]) : null;
      let endpointUrl: string;
      try {
        endpointUrl = validateRemoteEndpointUrl(body.endpointUrl).replace(/\/+$/, "");
      } catch (err) {
        return Response.json({ error: (err as Error).message }, { status: 400 });
      }
      const now = new Date().toISOString();
      const originChanged = existing ? new URL(endpointUrl).origin !== new URL(existing.endpointUrl).origin : false;
      const authToken =
        body.authToken !== undefined ? body.authToken : originChanged ? "" : existing?.authToken ?? "";
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO shell_bridges (
           id, name, endpoint_url, default_cwd, auth_token, enabled,
           last_checked_at, last_status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        body.name.trim(),
        endpointUrl,
        body.defaultCwd?.trim() ?? existing?.defaultCwd ?? "",
        authToken,
        body.enabled === false ? 0 : 1,
        existing?.lastCheckedAt ?? null,
        existing?.lastStatus ?? null,
        existing?.createdAt ?? now,
        now,
      );
      const saved = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_bridges WHERE id = ?`, id)
        .one();
      return Response.json(this.#publicBridge(this.#mapBridgeRow(saved)), { status: 201 });
    }

    const bridgeSecretMatch = path.match(/^\/internal\/shell-bridges\/([a-zA-Z0-9_-]+)\/secret$/);
    if (bridgeSecretMatch && request.method === "GET") {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_bridges WHERE id = ?`, bridgeSecretMatch[1]!)
        .toArray();
      if (!rows[0]) return Response.json({ error: "Shell bridge not found" }, { status: 404 });
      return Response.json(this.#mapBridgeRow(rows[0]));
    }

    const bridgeStatusMatch = path.match(/^\/internal\/shell-bridges\/([a-zA-Z0-9_-]+)\/status$/);
    if (bridgeStatusMatch && request.method === "POST") {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_bridges WHERE id = ?`, bridgeStatusMatch[1]!)
        .toArray();
      if (!rows[0]) return Response.json({ error: "Shell bridge not found" }, { status: 404 });
      const body = (await request.json()) as { status: string };
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec(
        `UPDATE shell_bridges SET last_checked_at = ?, last_status = ?, updated_at = ? WHERE id = ?`,
        now,
        body.status || "checked",
        now,
        bridgeStatusMatch[1]!,
      );
      const updated = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_bridges WHERE id = ?`, bridgeStatusMatch[1]!)
        .one();
      return Response.json(this.#publicBridge(this.#mapBridgeRow(updated)));
    }

    const bridgeMatch = path.match(/^\/internal\/shell-bridges\/([a-zA-Z0-9_-]+)$/);
    if (bridgeMatch && request.method === "DELETE") {
      this.ctx.storage.sql.exec(`DELETE FROM shell_bridges WHERE id = ?`, bridgeMatch[1]!);
      return Response.json({ deleted: true });
    }

    // Shell Execution History
    if (path === "/internal/shell/history" && request.method === "GET") {
      const history = this.ctx.storage.sql
        .exec(`SELECT * FROM shell_history ORDER BY created_at DESC, rowid DESC LIMIT 40`)
        .toArray()
        .map((r) => this.#mapShellHistoryRow(r));
      return Response.json({ history });
    }
    if (path === "/internal/shell/history" && request.method === "POST") {
      const body = (await request.json()) as Omit<ShellHistoryEntry, "id" | "createdAt">;
      const id = makeId("shh");
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec(
        `INSERT INTO shell_history (id, command, mode, target_name, output, exit_code, duration_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        body.command,
        body.mode || "builtin",
        body.targetName ?? null,
        body.output ?? "",
        Number(body.exitCode ?? 0),
        Number(body.durationMs ?? 0),
        now,
      );
      const saved = this.ctx.storage.sql.exec(`SELECT * FROM shell_history WHERE id = ?`, id).one();
      return Response.json(this.#mapShellHistoryRow(saved), { status: 201 });
    }
    if (path === "/internal/shell/history" && request.method === "DELETE") {
      this.ctx.storage.sql.exec(`DELETE FROM shell_history`);
      return Response.json({ cleared: true });
    }

    // Generic JSON auth store backing BetterAuth (auth_records table)
    if (path === "/internal/auth/op" && request.method === "POST") {
      const payload = (await request.json()) as AuthOpPayload;
      const model = String(payload.model || "user");
      const loadModelRows = () =>
        this.ctx.storage.sql
          .exec(`SELECT data_json FROM auth_records WHERE model = ?`, model)
          .toArray()
          .map((r) => parseJson<Record<string, unknown>>(r.data_json, {}));

      if (payload.op === "create") {
        const record = { ...(payload.data ?? {}) };
        const id = String(record.id || makeId("auth"));
        record.id = id;
        const now = new Date().toISOString();
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO auth_records (model, id, data_json, updated_at) VALUES (?, ?, ?, ?)`,
          model,
          id,
          JSON.stringify(record),
          now,
        );
        return Response.json({ result: record });
      }

      const all = loadModelRows();
      const matched = all.filter((r) => matchesWhere(r, payload.where));

      if (payload.op === "findOne") {
        return Response.json({ result: matched[0] ?? null });
      }
      if (payload.op === "findMany") {
        const sorted = sortAuthRows(matched, payload.sortBy);
        const start = Number(payload.offset ?? 0);
        const end = payload.limit ? start + Number(payload.limit) : undefined;
        return Response.json({ result: sorted.slice(start, end) });
      }
      if (payload.op === "count") {
        return Response.json({ result: matched.length });
      }
      if (payload.op === "update" || payload.op === "updateMany") {
        const targets = payload.op === "update" ? matched.slice(0, 1) : matched;
        const now = new Date().toISOString();
        let updatedCount = 0;
        let lastUpdated: Record<string, unknown> | null = null;
        for (const row of targets) {
          const next = { ...row, ...(payload.update ?? {}) };
          const id = String(next.id || row.id);
          this.ctx.storage.sql.exec(
            `INSERT OR REPLACE INTO auth_records (model, id, data_json, updated_at) VALUES (?, ?, ?, ?)`,
            model,
            id,
            JSON.stringify(next),
            now,
          );
          updatedCount += 1;
          lastUpdated = next;
        }
        return Response.json({
          result: payload.op === "update" ? lastUpdated : updatedCount,
        });
      }
      if (payload.op === "delete" || payload.op === "deleteMany") {
        const targets = payload.op === "delete" ? matched.slice(0, 1) : matched;
        for (const row of targets) {
          if (row.id) {
            this.ctx.storage.sql.exec(
              `DELETE FROM auth_records WHERE model = ? AND id = ?`,
              model,
              String(row.id),
            );
          }
        }
        return Response.json({
          result: payload.op === "delete" ? (targets[0] ?? null) : targets.length,
        });
      }
      return Response.json({ error: `Unsupported auth op: ${payload.op}` }, { status: 400 });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  }
}
