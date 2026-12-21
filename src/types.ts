export type TemplateId =
  | "atelier-studio"
  | "saas-prism"
  | "obsidian-noir"
  | "directory-hub"
  | "founder-folio"
  | "kinetic-launch";

export type ArtworkKey =
  | "studio-arch"
  | "prism-mesh"
  | "noir-monolith"
  | "atlas-grid"
  | "kanso-wave"
  | "kinetic-pulse";

export interface TemplateMeta {
  id: TemplateId;
  name: string;
  category: string;
  badge: string;
  description: string;
  palette: {
    bg: string;
    surface: string;
    text: string;
    accent: string;
  };
  tags: string[];
}

export interface SiteConfig {
  brandName: string;
  tagline: string;
  heroEyebrow: string;
  heroHeadline: string;
  heroSubheadline: string;
  ctaLabel: string;
  accentColor: string;
  collectionFilter: "all" | "projects" | "services" | "featured";
  email: string;
  location: string;
  showSubmissionForm: boolean;
  stats: Array<{ label: string; value: string }>;
}

export interface PublishedSite {
  slug: string;
  templateId: TemplateId;
  config: SiteConfig;
  customCss: string | null;
  customHtml: string | null;
  publishedAt: string;
  updatedAt: string;
  liveUrl: string;
}

export interface DataCollection {
  slug: string;
  name: string;
  description: string;
  icon: string;
  createdAt: string;
}

export type RecordStatus = "active" | "featured" | "draft" | "new" | "archived";

export interface DataRecord {
  id: string;
  collectionSlug: string;
  title: string;
  subtitle: string;
  summary: string;
  status: RecordStatus;
  badge: string;
  metric: string;
  tags: string[];
  artworkKey: ArtworkKey;
  externalUrl: string | null;
  metadata: Record<string, string>;
  featured: boolean;
  updatedAt: string;
}

export interface SiteThreadSummary {
  id: string;
  siteSlug: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessagePreview: string | null;
}

export interface SiteMessageRecord {
  id: string;
  threadId: string;
  role: "user" | "assistant";
  content: string;
  actions: string[];
  providerUsed: string | null;
  createdAt: string;
}

export type WorkflowTriggerType = "manual" | "on_record_change" | "weekly";

export interface SiteWorkflowRecord {
  id: string;
  siteSlug: string;
  name: string;
  description: string;
  prompt: string;
  triggerType: WorkflowTriggerType;
  enabled: boolean;
  lastRunAt: string | null;
  lastRunSummary: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
}

export interface McpServerRecord {
  id: string;
  name: string;
  endpointUrl: string;
  transport: "streamable_http" | "http_json";
  authHeader: string;
  hasAuthToken: boolean;
  enabled: boolean;
  tools: McpToolSpec[];
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface McpServerWithSecret extends McpServerRecord {
  authToken: string;
}

export interface ShellBridgeRecord {
  id: string;
  name: string;
  endpointUrl: string;
  defaultCwd: string;
  hasAuthToken: boolean;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShellBridgeWithSecret extends ShellBridgeRecord {
  authToken: string;
}

export interface ShellHistoryEntry {
  id: string;
  command: string;
  mode: "builtin" | "bridge" | "mcp" | "ai";
  targetName: string | null;
  output: string;
  exitCode: number;
  durationMs: number;
  createdAt: string;
}

export interface WorkspaceOverview {
  workspace: {
    name: string;
    tagline: string;
  };
  collections: DataCollection[];
  records: DataRecord[];
  sites: PublishedSite[];
  threads: SiteThreadSummary[];
  workflows: SiteWorkflowRecord[];
  mcpServers: McpServerRecord[];
  shellBridges: ShellBridgeRecord[];
  shellHistory: ShellHistoryEntry[];
  templates: TemplateMeta[];
  stats: {
    totalCollections: number;
    totalRecords: number;
    publishedSitesCount: number;
    connectedMcpCount: number;
    discoveredMcpToolsCount: number;
    shellBridgesCount: number;
    totalWorkflowsCount: number;
  };
}

export interface StoreFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface AutonomeEnv {
  WORKSPACE_STORE: DurableObjectNamespace;
  AI?: WorkersAiBinding;
  /** The Cloudflare Workflow that runs saved workflows (src/index.ts). Without it they run inside the request. */
  /** fetch() for a workflow's web calls. Set on a server you host to keep them off your private network. */
  FLOW_FETCH?: typeof fetch;
  FLOW_RUNS?: Workflow<{ runId: string; origin: string }>;
  WORKSPACE_NAME?: string;
  WORKSPACE_TAGLINE?: string;
  MCP_API_KEY?: string;
  BETTER_AUTH_SECRET?: string;
  AUTH_REQUIRED?: string;
  /** Comma-separated addresses that may sign in. Unset: only the first account ever created. */
  ALLOWED_EMAILS?: string;
  PUBLIC_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export interface ByoAgentConfig {
  provider: "openai_compatible" | "anthropic";
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

export interface AgentAction {
  tool:
    | "switch_template"
    | "update_site_config"
    | "update_custom_code"
    | "upsert_record"
    | "delete_record"
    | "create_new_site"
    | "publish_site"
    | "call_mcp_tool"
    | "run_shell_command";
  args?: Record<string, unknown>;
}

export interface ExecutedActionRecord {
  tool: string;
  ok: boolean;
  summary: string;
}
