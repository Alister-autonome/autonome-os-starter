import type {
  ArtworkKey,
  DataCollection,
  DataRecord,
  SiteConfig,
  TemplateId,
  TemplateMeta,
  WorkflowTriggerType,
} from "./types.js";

export const TEMPLATE_CATALOG: TemplateMeta[] = [
  {
    id: "atelier-studio",
    name: "Atelier Studio",
    category: "Agency & Portfolio",
    badge: "Template 01",
    description:
      "Warm editorial grid with refined serif/sans balance for design studios, consulting practices, and agencies.",
    palette: { bg: "#faf9f6", surface: "#ffffff", text: "#141413", accent: "#2563eb" },
    tags: ["Editorial", "Portfolio", "B2B"],
  },
  {
    id: "saas-prism",
    name: "Prism SaaS",
    category: "Product & AI Launch",
    badge: "Template 02",
    description:
      "Crisp linear clarity with luminous blue-indigo highlights built for developer tools, AI apps, and SaaS launches.",
    palette: { bg: "#f8fafc", surface: "#ffffff", text: "#0f172a", accent: "#3b63fb" },
    tags: ["SaaS", "Developer Tool", "AI App"],
  },
  {
    id: "obsidian-noir",
    name: "Obsidian Noir",
    category: "Luxury Showcase",
    badge: "Template 03",
    description:
      "High-contrast midnight canvas paired with champagne-gold accents for flagship hardware, flagship brands, and studios.",
    palette: { bg: "#0b0d12", surface: "#141821", text: "#f8fafc", accent: "#d4af37" },
    tags: ["Dark Mode", "Flagship", "High Contrast"],
  },
  {
    id: "directory-hub",
    name: "Atlas Directory",
    category: "Catalog & Marketplace",
    badge: "Template 04",
    description:
      "Search-ready structured card directory for ecosystems, integrations, listings, and curated resource hubs.",
    palette: { bg: "#f4f6f8", surface: "#ffffff", text: "#111827", accent: "#057a55" },
    tags: ["Directory", "Catalog", "Searchable"],
  },
  {
    id: "founder-folio",
    name: "Kanso Minimal",
    category: "Creator & Consultant",
    badge: "Template 05",
    description:
      "Focused single-column rhythm ideal for founders, independent builders, advisors, and technical educators.",
    palette: { bg: "#ffffff", surface: "#f8f9fa", text: "#18181b", accent: "#dc2626" },
    tags: ["Minimal", "Personal Site", "Educator"],
  },
  {
    id: "kinetic-launch",
    name: "Kinetic Bold",
    category: "Events & Campaigns",
    badge: "Template 06",
    description:
      "High-energy typographic bands designed for workshops, product drops, open-source releases, and community cohorts.",
    palette: { bg: "#fefce8", surface: "#ffffff", text: "#111111", accent: "#ea580c" },
    tags: ["Campaign", "Cohort", "Launchpad"],
  },
];

export const DEFAULT_COLLECTION_SEED: DataCollection[] = [
  {
    slug: "projects",
    name: "Featured Work & Releases",
    description: "Primary showcase cards synced live into every published starter site.",
    icon: "layers",
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    slug: "services",
    name: "Capabilities & Packages",
    description: "Modular service offerings, MCP integrations, and consulting tiers.",
    icon: "zap",
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    slug: "contacts",
    name: "Inbound Submissions",
    description: "Leads and contact requests captured automatically from your live sites.",
    icon: "inbox",
    createdAt: "2026-12-01T00:00:00Z",
  },
];

export const DEFAULT_RECORD_SEED: DataRecord[] = [
  {
    id: "rec-proj-1",
    collectionSlug: "projects",
    title: "Autonomous Research Pipeline",
    subtitle: "Cloudflare Workers + MCP Orchestrator",
    summary:
      "End-to-end edge workflow connecting private SQLite state, remote MCP tools, and streaming synthesis.",
    status: "featured",
    badge: "Featured Build",
    metric: "14ms edge p95",
    tags: ["MCP", "Workers AI", "SQLite DO"],
    artworkKey: "prism-mesh",
    externalUrl: null,
    metadata: { stack: "Cloudflare Workers", license: "Open Source" },
    featured: true,
    updatedAt: "2026-12-05T10:00:00Z",
  },
  {
    id: "rec-proj-2",
    collectionSlug: "projects",
    title: "Local Dev Shell Bridge",
    subtitle: "Zero-Dependency Node Runner + Tunnel",
    summary:
      "Execute build checks, git scripts, and local CLI diagnostics straight from your browser-based Agent Studio.",
    status: "featured",
    badge: "Shell Bridge",
    metric: "Bearer Auth",
    tags: ["Shell", "CLI", "Cloudflared"],
    artworkKey: "noir-monolith",
    externalUrl: null,
    metadata: { runtime: "Node 22+", protocol: "HTTP/JSON" },
    featured: true,
    updatedAt: "2026-12-05T09:00:00Z",
  },
  {
    id: "rec-proj-3",
    collectionSlug: "projects",
    title: "Design Token Compiler",
    subtitle: "Automated Light & Dark System",
    summary:
      "Generates contrast-safe accessible CSS variables and previews across desktop, tablet, and mobile viewports.",
    status: "active",
    badge: "UI System",
    metric: "WCAG AA+",
    tags: ["Tokens", "Accessibility", "CSS"],
    artworkKey: "studio-arch",
    externalUrl: null,
    metadata: { format: "CSS Variables", contrast: "4.5:1+" },
    featured: false,
    updatedAt: "2026-12-04T15:00:00Z",
  },
  {
    id: "rec-proj-4",
    collectionSlug: "projects",
    title: "Curated Ecosystem Directory",
    subtitle: "Filterable Multi-Tenant Catalog",
    summary:
      "Publish searchable directories backed directly by Durable Object SQLite collections without external databases.",
    status: "active",
    badge: "Catalog",
    metric: "Zero External DB",
    tags: ["Directory", "Search", "Edge API"],
    artworkKey: "atlas-grid",
    externalUrl: null,
    metadata: { storage: "DO SQLite", endpoint: "/api/records" },
    featured: true,
    updatedAt: "2026-12-04T12:00:00Z",
  },
  {
    id: "rec-serv-1",
    collectionSlug: "services",
    title: "BYO MCP Server Integration",
    subtitle: "Connect Any Streamable HTTP Endpoint",
    summary:
      "Plug in GitHub, Notion, Linear, Postgres, or custom Cloudflare Worker MCP tools into one unified control plane.",
    status: "featured",
    badge: "MCP Ready",
    metric: "JSON-RPC 2.0",
    tags: ["MCP", "Discovery", "Tools"],
    artworkKey: "kanso-wave",
    externalUrl: null,
    metadata: { transport: "Streamable HTTP + SSE" },
    featured: true,
    updatedAt: "2026-12-03T11:00:00Z",
  },
  {
    id: "rec-serv-2",
    collectionSlug: "services",
    title: "Agentic Site Customization",
    subtitle: "Workers AI + BYO OpenAI / Claude",
    summary:
      "Run multi-turn chat sessions and repeatable workflows that update copy, swap templates, and publish live.",
    status: "active",
    badge: "AI Studio",
    metric: "1-Click Publish",
    tags: ["Workers AI", "BYO Key", "Workflows"],
    artworkKey: "kinetic-pulse",
    externalUrl: null,
    metadata: { models: "Llama 3.3 / GPT-4o / Claude" },
    featured: false,
    updatedAt: "2026-12-02T14:00:00Z",
  },
  {
    id: "rec-cont-1",
    collectionSlug: "contacts",
    title: "Maya Lin — Product Studio",
    subtitle: "maya@northstar-labs.example",
    summary: "Interested in deploying Autonome OS Starter for our internal MCP tooling portal.",
    status: "new",
    badge: "Inbound Lead",
    metric: "Today",
    tags: ["MCP", "Starter Fork"],
    artworkKey: "studio-arch",
    externalUrl: null,
    metadata: { email: "maya@northstar-labs.example", siteSlug: "autonome-lab" },
    featured: false,
    updatedAt: "2026-12-06T08:00:00Z",
  },
  {
    id: "rec-cont-2",
    collectionSlug: "contacts",
    title: "Daniel Cho — DevRel Team",
    subtitle: "daniel@edgecraft.example",
    summary: "Looking to hook up our local CLI shell bridge during a live developer workshop.",
    status: "new",
    badge: "Workshop",
    metric: "Yesterday",
    tags: ["Shell Bridge", "Demo"],
    artworkKey: "prism-mesh",
    externalUrl: null,
    metadata: { email: "daniel@edgecraft.example", siteSlug: "pulse-launch" },
    featured: false,
    updatedAt: "2026-12-05T16:30:00Z",
  },
];

export function defaultSiteConfigFor(templateId: TemplateId): SiteConfig {
  switch (templateId) {
    case "saas-prism":
      return {
        brandName: "Pulse Launch",
        tagline: "Edge AI Workspace & Developer Control Plane",
        heroEyebrow: "Built on Cloudflare Workers",
        heroHeadline: "Ship AI Agents & Websites From One Control Plane.",
        heroSubheadline:
          "Connect any remote MCP server, attach a local Shell bridge, and deploy live edge experiences backed by SQLite Durable Objects.",
        ctaLabel: "Launch Workspace",
        accentColor: "#3b63fb",
        collectionFilter: "all",
        email: "hello@autonome-starter.dev",
        location: "Global Edge · Workers",
        showSubmissionForm: true,
        stats: [
          { label: "Cold Start", value: "< 5ms" },
          { label: "MCP Protocol", value: "2025-03" },
          { label: "Storage", value: "SQLite DO" },
        ],
      };
    case "obsidian-noir":
      return {
        brandName: "Obsidian Studio",
        tagline: "Flagship Engineering & AI Systems",
        heroEyebrow: "Flagship Architecture",
        heroHeadline: "Precision Agent Infrastructure. Built for Builders.",
        heroSubheadline:
          "Orchestrate bespoke tools, local shell workflows, and high-contrast digital flagships directly at the network edge.",
        ctaLabel: "Request Access",
        accentColor: "#d4af37",
        collectionFilter: "featured",
        email: "studio@autonome-starter.dev",
        location: "Sydney · San Francisco",
        showSubmissionForm: true,
        stats: [
          { label: "Edge Locations", value: "300+" },
          { label: "Templates", value: "6" },
          { label: "Auth", value: "BYO Key" },
        ],
      };
    case "directory-hub":
      return {
        brandName: "Atlas Directory",
        tagline: "Curated MCP Tools, Templates & Workflows",
        heroEyebrow: "Open Ecosystem Catalog",
        heroHeadline: "Discover Ready-To-Run Modules From One Live Index.",
        heroSubheadline:
          "Every directory card streams straight from your Durable Object collections — edit via UI, MCP, or natural-language chat.",
        ctaLabel: "Submit Entry",
        accentColor: "#057a55",
        collectionFilter: "all",
        email: "directory@autonome-starter.dev",
        location: "Edge Index",
        showSubmissionForm: true,
        stats: [
          { label: "Collections", value: "3+" },
          { label: "API Access", value: "REST + MCP" },
          { label: "License", value: "MIT" },
        ],
      };
    case "founder-folio":
      return {
        brandName: "Kanso Notes",
        tagline: "Independent Builder, Tutorials & Open Source",
        heroEyebrow: "Builder Playbook",
        heroHeadline: "Simple Systems That Scale Without Infrastructure Drag.",
        heroSubheadline:
          "An open starter kit demonstrating how a single Worker hosts your data store, agent studio, MCP server, and published sites.",
        ctaLabel: "Get in Touch",
        accentColor: "#dc2626",
        collectionFilter: "projects",
        email: "builder@autonome-starter.dev",
        location: "Remote · Worldwide",
        showSubmissionForm: true,
        stats: [
          { label: "Workers", value: "1 Binary" },
          { label: "External DBs", value: "0 Required" },
          { label: "Setup Time", value: "2 Mins" },
        ],
      };
    case "kinetic-launch":
      return {
        brandName: "Kinetic Cohort",
        tagline: "Live Workshops, Releases & Builder Sprints",
        heroEyebrow: "Open Starter Edition",
        heroHeadline: "Build Your Own Agentic OS on Cloudflare in 10 Minutes.",
        heroSubheadline:
          "Bring your own MCP server, wire your own Shell bridge, and ship customized templates live during the tutorial.",
        ctaLabel: "Join Cohort",
        accentColor: "#ea580c",
        collectionFilter: "all",
        email: "team@autonome-starter.dev",
        location: "Live Stream · Global",
        showSubmissionForm: true,
        stats: [
          { label: "Templates", value: "6 Base" },
          { label: "Shell Bridge", value: "Included" },
          { label: "Deploy", value: "1 Command" },
        ],
      };
    case "atelier-studio":
    default:
      return {
        brandName: "Autonome Lab",
        tagline: "Open Agentic Workspace & Publishing Starter",
        heroEyebrow: "Open-Source Tutorial Base",
        heroHeadline: "Bring Your Own MCP, Shell & AI Agent to Cloudflare.",
        heroSubheadline:
          "Fork this starter to host SQLite data collections, connect remote MCP servers and local shells, and publish custom websites from one clean UI.",
        ctaLabel: "Start a Project",
        accentColor: "#2563eb",
        collectionFilter: "all",
        email: "hello@autonome-starter.dev",
        location: "Cloudflare Workers Edge",
        showSubmissionForm: true,
        stats: [
          { label: "Starter Templates", value: "6" },
          { label: "Protocols", value: "MCP + REST" },
          { label: "Runtime", value: "Workers DO" },
        ],
      };
  }
}

export function defaultWorkflowsForSite(slug: string, brandName: string): Array<{
  name: string;
  description: string;
  prompt: string;
  triggerType: WorkflowTriggerType;
}> {
  return [
    {
      name: "Weekly Spotlight Refresh",
      description: `Update ${brandName} announcement banner with the latest active builds from Data Collections.`,
      prompt:
        "Inspect the featured records in Data Collections and add or refine a high-contrast customHtml spotlight banner highlighting the newest featured item, then publish the site.",
      triggerType: "manual",
    },
    {
      name: "Data Collection Copy Sync",
      description: "Align hero subheadline and CTA copy with active projects and services.",
      prompt:
        "Review active records and sharpen heroSubheadline and ctaLabel on this site so visitors immediately see our latest capabilities, keeping the current template and accent color, then publish.",
      triggerType: "on_record_change",
    },
    {
      name: "Conversion Banner Polish",
      description: "Tune headline clarity and add a call-to-action ribbon above the fold.",
      prompt:
        "Refresh ctaLabel to encourage tutorial visitors to fork the repo or book a chat, and keep button styling clean and accessible, then publish.",
      triggerType: "weekly",
    },
  ];
}

export function normalizeArtworkKey(raw: unknown): ArtworkKey {
  const valid: ArtworkKey[] = [
    "studio-arch",
    "prism-mesh",
    "noir-monolith",
    "atlas-grid",
    "kanso-wave",
    "kinetic-pulse",
  ];
  return valid.includes(raw as ArtworkKey) ? (raw as ArtworkKey) : "studio-arch";
}
