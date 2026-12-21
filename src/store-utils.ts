import type {
  DataCollection,
  DataRecord,
  McpServerRecord,
  PublishedSite,
  ShellBridgeRecord,
  ShellHistoryEntry,
  SiteThreadSummary,
  SiteWorkflowRecord,
  TemplateId,
  WorkspaceOverview,
} from "./types.js";
import { TEMPLATE_CATALOG, defaultSiteConfigFor } from "./seed.js";

export const DEFAULT_SITE_SLUG = "autonome-lab";

export function sanitizeSlug(raw: string, fallback = DEFAULT_SITE_SLUG): string {
  const cleaned = String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function isTemplateId(raw: unknown): raw is TemplateId {
  return TEMPLATE_CATALOG.some((t) => t.id === raw);
}

export function normalizeTemplateId(raw: unknown, fallback: TemplateId = "atelier-studio"): TemplateId {
  return isTemplateId(raw) ? raw : fallback;
}

export function siteLiveUrl(origin: string, slug: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return cleanOrigin ? `${cleanOrigin}/sites/${slug}` : `/sites/${slug}`;
}

export function mergeSiteConfig(
  templateId: TemplateId,
  existing: PublishedSite | null | undefined,
  incoming?: Partial<PublishedSite["config"]>,
): PublishedSite["config"] {
  const defaults = defaultSiteConfigFor(templateId);
  const existingConfig = existing && existing.templateId === templateId ? existing.config : undefined;
  return {
    ...defaults,
    ...(existingConfig ?? {}),
    ...(incoming ?? {}),
    stats:
      incoming?.stats && incoming.stats.length > 0
        ? incoming.stats
        : existing?.config?.stats && existing.config.stats.length > 0
          ? existing.config.stats
          : defaults.stats,
  };
}

export function computeOverviewStats(input: {
  collections: DataCollection[];
  records: DataRecord[];
  sites: PublishedSite[];
  mcpServers: McpServerRecord[];
  shellBridges: ShellBridgeRecord[];
  workflows: SiteWorkflowRecord[];
}): WorkspaceOverview["stats"] {
  const discoveredMcpToolsCount = input.mcpServers.reduce(
    (sum, s) => sum + (s.tools?.length ?? 0),
    0,
  );
  return {
    totalCollections: input.collections.length,
    totalRecords: input.records.length,
    publishedSitesCount: input.sites.length,
    connectedMcpCount: input.mcpServers.filter((s) => s.enabled).length,
    discoveredMcpToolsCount,
    shellBridgesCount: input.shellBridges.filter((b) => b.enabled).length,
    totalWorkflowsCount: input.workflows.length,
  };
}

export function truncatePreview(text: string | null | undefined): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
}

export function summarizeThread(
  thread: Omit<SiteThreadSummary, "messageCount" | "lastMessagePreview">,
  messages: Array<{ content: string }>,
): SiteThreadSummary {
  const last = messages[messages.length - 1];
  return {
    ...thread,
    messageCount: messages.length,
    lastMessagePreview: truncatePreview(last?.content),
  };
}

const METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "metadata.google.internal",
  "metadata.goog",
  "fd00:ec2::254",
  "100.100.100.200",
]);

/** Validates an owner-configured remote MCP or Shell Bridge endpoint URL. */
export function validateRemoteEndpointUrl(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Endpoint URL must be a valid http:// or https:// URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Endpoint URL must use http:// or https://.");
  }
  if (url.username || url.password) {
    throw new Error("Endpoint URL must not contain embedded credentials. Use the auth token field instead.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (METADATA_HOSTS.has(host)) {
    throw new Error("Cloud metadata endpoints are not allowed as connection targets.");
  }
  return trimmed;
}

const FORBIDDEN_AUTH_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "content-type",
  "accept",
  "mcp-session-id",
  "cookie",
  "origin",
  "referer",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-real-ip",
]);

/** Validates a custom authentication header name before sending it to a remote MCP server. */
export function validateAuthHeaderName(raw: string): string {
  const trimmed = String(raw ?? "").trim() || "Authorization";
  if (trimmed.length > 64 || !/^[A-Za-z0-9-]+$/.test(trimmed)) {
    throw new Error("Auth header name may only contain letters, numbers, and hyphens (max 64 chars).");
  }
  if (FORBIDDEN_AUTH_HEADERS.has(trimmed.toLowerCase())) {
    throw new Error(`Header "${trimmed}" cannot be used as an auth header.`);
  }
  return trimmed;
}
