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
