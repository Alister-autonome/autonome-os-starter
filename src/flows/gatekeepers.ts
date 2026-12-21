/**
 * Gatekeepers: the only doors a workflow has to anything outside the plan. An `app_call` step names one (its `binding`)
 * and one of its methods; the engine never sees how it is done or any credential.
 *
 * To add an app, add a Gatekeeper to BUILT_IN. `kind` decides how it is guarded, here and nowhere else:
 *   "convert" works on the data in hand, so it also runs in a test;
 *   "read"    brings data in, so it also runs in a test;
 *   "write"   changes something: a test only says what it would do, and a real run needs a person's approval first.
 */
import { invokeRemoteMcpTool } from "../mcp.js";
import { PRIVATE_COLLECTION } from "../public-view.js";
import type { DataCollection, DataRecord, McpServerRecord, McpToolSpec, StoreFetcher } from "../types.js";
import { CHART_TYPES, makeChart, type ChartType } from "./charts.js";
import { COLUMN_TYPES, READ_FORMATS, WRITE_FORMATS, buildFile, mapColumns, readTable, type ColumnRule, type ReadFormat, type WriteFormat } from "./tables.js";

export type GatekeeperKind = "convert" | "read" | "write";

/** One setting, as the builder draws it. "rows" is a list from an earlier step; "columns" is the column mapper. */
export interface FieldSpec {
  key: string;
  label: string;
  type: "text" | "value" | "rows" | "select" | "columns" | "toggle" | "json" | "collection";
  options?: { value: string; label: string }[];
  hint?: string;
  required?: boolean;
  default?: unknown;
}

export interface CallContext {
  store: StoreFetcher;
  origin: string;
  /** Names this call within this run, the same every time the run is replayed. */
  callId: string;
}

interface Method {
  label: string;
  hint: string;
  kind: GatekeeperKind;
  /** What a card says this step does. */
  sentence: (args: Record<string, unknown>) => string;
  fields: FieldSpec[];
  run: (args: Record<string, unknown>, ctx: CallContext) => Promise<unknown> | unknown;
}

export interface Gatekeeper {
  binding: string;
  label: string;
  methods: Record<string, Method>;
}

const text = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const rowsOf = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error("This step needs a list of records. Open it and choose which earlier step they come from.");
  return v;
};
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => {
  if (v === undefined || v === null || v === "") return fallback;
  if (!allowed.includes(v as T)) throw new Error(`"${text(v)}" isn't one of: ${allowed.join(", ")}.`);
  return v as T;
};

async function storeJson<T>(ctx: CallContext, path: string, init?: RequestInit): Promise<T> {
  const res = await ctx.store.fetch(`https://store${path}${path.includes("?") ? "&" : "?"}origin=${encodeURIComponent(ctx.origin)}`, {
    ...init,
    headers: { "content-type": "application/json" },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The workspace answered ${res.status}.`);
  return body;
}

const FORMAT_LABELS: Record<string, string> = {
  auto: "Work it out for me", csv: "CSV (commas)", tsv: "TSV (tabs)", semicolon: "CSV with semicolons", pipe: "Separated by |",
  json: "JSON", ndjson: "JSON, one record a line", markdown: "Markdown table",
};
const CHART_LABELS: Record<string, string> = { bar: "Bar chart", line: "Line chart", pie: "Pie chart" };
const formatOptions = (list: readonly string[]) => list.map((value) => ({ value, label: FORMAT_LABELS[value] ?? value }));

const CONVERT: Gatekeeper = {
  binding: "CONVERT",
  label: "Convert",
  methods: {
    readTable: {
      label: "Read a file or pasted data",
      hint: "CSV, TSV or JSON becomes rows the next steps can use",
      kind: "convert",
      sentence: (a) => (a.format && a.format !== "auto" ? `Reads ${FORMAT_LABELS[text(a.format)] ?? text(a.format)} into rows` : "Works out the format and reads it into rows"),
      fields: [
        { key: "text", label: "The data", type: "value", required: true, default: "{{ inputs.data }}", hint: "Usually what's given when the workflow runs" },
        { key: "format", label: "Format", type: "select", options: formatOptions(READ_FORMATS), default: "auto" },
        { key: "records_at", label: "Where the records are (JSON only)", type: "text", hint: 'For example "data.items". Leave empty for a plain list.' },
      ],
      run: (a) => readTable(text(a.text), oneOf<ReadFormat>(a.format, READ_FORMATS, "auto"), text(a.records_at).trim()),
    },
    mapColumns: {
      label: "Choose and rename columns",
      hint: "Pick columns, rename them, and turn text into numbers, dates or yes/no",
      kind: "convert",
      sentence: (a) => {
        const rules = Array.isArray(a.columns) ? (a.columns as ColumnRule[]).filter((r) => r?.from) : [];
        if (!rules.length) return "No columns chosen yet";
        const names = rules.slice(0, 4).map((r) => (r.to && r.to !== r.from ? `${r.from} → ${r.to}` : r.from));
        return names.join(", ") + (rules.length > 4 ? ` and ${rules.length - 4} more` : "");
      },
      fields: [
        { key: "rows", label: "Records", type: "rows", required: true },
        { key: "columns", label: "Columns", type: "columns", required: true },
        { key: "keep_others", label: "Keep the other columns too", type: "toggle", default: false },
      ],
      run: (a) => {
        const rules = (Array.isArray(a.columns) ? a.columns : []).map((r: ColumnRule) => ({
          from: text(r?.from), to: text(r?.to), type: oneOf(r?.type, COLUMN_TYPES, "keep"),
        }));
        return mapColumns(rowsOf(a.rows), rules, a.keep_others === true);
      },
    },
    buildFile: {
      label: "Make a file",
      hint: "Rows become a CSV, TSV, JSON or Markdown file to download",
      kind: "convert",
      sentence: (a) => `Makes a ${FORMAT_LABELS[text(a.format) || "csv"] ?? text(a.format)} file called “${text(a.filename) || "converted"}”`,
      fields: [
        { key: "rows", label: "Records", type: "rows", required: true },
        { key: "format", label: "File type", type: "select", options: formatOptions(WRITE_FORMATS), default: "csv" },
        { key: "filename", label: "File name", type: "value", default: "converted" },
        { key: "keep_formulas", label: "Let cells starting with = run as formulas", type: "toggle", default: false, hint: "Leave off for data from other people" },
      ],
      run: (a) => buildFile(rowsOf(a.rows), oneOf<WriteFormat>(a.format, WRITE_FORMATS, "csv"), text(a.filename), { keepFormulas: a.keep_formulas === true }),
    },
    makeChart: {
      label: "Make a chart",
      hint: "Turn rows into a bar, line or pie chart to inspect in the builder",
      kind: "convert",
      sentence: (a) => {
        const kind = CHART_LABELS[text(a.chart_type) || "bar"] ?? "Bar chart";
        return `${kind} of “${text(a.value_column) || "value"}” by “${text(a.label_column) || "label"}”`;
      },
      fields: [
        { key: "rows", label: "Records", type: "rows", required: true },
        {
          key: "chart_type",
          label: "Chart type",
          type: "select",
          options: CHART_TYPES.map((value) => ({ value, label: CHART_LABELS[value] ?? value })),
          default: "bar",
        },
        { key: "label_column", label: "Label column", type: "text", required: true },
        { key: "value_column", label: "Number column", type: "text", required: true },
        { key: "title", label: "Chart title", type: "text" },
      ],
      run: (a) =>
        makeChart(rowsOf(a.rows), {
          type: oneOf<ChartType>(a.chart_type, CHART_TYPES, "bar"),
          labelColumn: text(a.label_column),
          valueColumn: text(a.value_column),
          title: text(a.title),
        }),
    },
  },
};

const MAX_SAVED = 5_000;

const WORKSPACE: Gatekeeper = {
  binding: "WORKSPACE",
  label: "Workspace",
  methods: {
    listRecords: {
      label: "Read a collection",
      hint: "The records in one of this workspace's Data Collections",
      kind: "read",
      sentence: (a) => `Reads every record in “${text(a.collection)}”`,
      fields: [{ key: "collection", label: "Collection", type: "collection", required: true }],
      run: async (a, ctx) => {
        const { records } = await storeJson<{ records: DataRecord[] }>(ctx, `/internal/records?collection=${encodeURIComponent(text(a.collection))}`);
        const rows = records.map(({ metadata, ...r }) => ({ ...metadata, ...r, tags: r.tags.join(", ") }));
        return { rows, count: rows.length };
      },
    },
    saveRecords: {
      label: "Save to a collection",
      hint: "Adds the rows to this workspace's Data Collections",
      kind: "write",
      sentence: (a) => `Adds the records to “${text(a.collection)}”${text(a.collection) && a.collection !== PRIVATE_COLLECTION ? ", which published sites can show" : ""}`,
      fields: [
        { key: "rows", label: "Records", type: "rows", required: true },
        { key: "collection", label: "Collection", type: "collection", required: true, default: PRIVATE_COLLECTION, hint: "Contacts is private. Records in every other collection can be seen on your published sites." },
        { key: "title", label: "Column to use as the title", type: "text", required: true },
        { key: "subtitle", label: "Column to show under it", type: "text" },
      ],
      run: async (a, ctx) => {
        const rows = rowsOf(a.rows) as Record<string, unknown>[];
        if (rows.length > MAX_SAVED) throw new Error(`That's ${rows.length} records. Save at most ${MAX_SAVED} at a time.`);
        const collection = text(a.collection);
        const { collections } = await storeJson<{ collections: DataCollection[] }>(ctx, "/internal/collections");
        if (!collections.some((c) => c.slug === collection)) throw new Error(`There's no collection called "${collection}".`);
        const titleKey = text(a.title);
        const untitled = rows.findIndex((r) => !text(r?.[titleKey]).trim());
        if (untitled >= 0) throw new Error(`Record ${untitled + 1} has nothing in "${titleKey}" to use as its title. Nothing was saved.`);
        const now = new Date().toISOString();
        const records: DataRecord[] = rows.map((r, i) => ({
          // The same id if this call is ever repeated, so it can't add a record twice.
          id: `flow-${ctx.callId}-${i + 1}`,
          collectionSlug: collection,
          title: text(r[titleKey]),
          subtitle: a.subtitle ? text(r[text(a.subtitle)]) : "",
          summary: "",
          status: "new",
          badge: "Imported",
          metric: "",
          tags: ["import"],
          artworkKey: "studio-arch",
          externalUrl: null,
          metadata: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, text(v)])),
          featured: false,
          updatedAt: now,
        }));
        await storeJson(ctx, "/internal/records/bulk", { method: "POST", body: JSON.stringify({ records }) });
        return { saved: records.length, collection };
      },
    },
  },
};

export const BUILT_IN: readonly Gatekeeper[] = [CONVERT, WORKSPACE];

/** Each connected MCP server is a Gatekeeper too. Its tools are writes unless their name says they only read. */
const MCP_PREFIX = "MCP:";

/**
 * An MCP tool only reads when its name starts with a read word followed by a word break: get_invoice, listFiles,
 * search. A name that only starts with those letters (checkout, getOrCreate, readyToShip) or anything else changes
 * something, as far as approvals go.
 */
export const READ_TOOL = /^(get|list|search|read|find|lookup|fetch|query|describe|count|check|show|view)(?=$|[_\-.\dA-Z])(?!(?:Or|_or_|-or-)(?:Create|Update|create|update))/;

/**
 * Fail-closed classification for remote MCP tools: destructive or non-readOnly hints upgrade a tool to "write",
 * while readOnlyHint: true never downgrades a tool whose name doesn't start with a read word.
 */
export function isReadOnlyMcpTool(name: string, annotations?: McpToolSpec["annotations"]): boolean {
  if (annotations?.destructiveHint === true || annotations?.readOnlyHint === false) return false;
  return READ_TOOL.test(name);
}

export function mcpGatekeeper(server: McpServerRecord): Gatekeeper {
  return {
    binding: MCP_PREFIX + server.id,
    label: server.name,
    methods: Object.fromEntries(
      server.tools.map((tool) => [tool.name, mcpMethod(server.id, server.name, tool.name, tool.description, tool.annotations)]),
    ),
  };
}

function mcpMethod(
  serverId: string,
  label: string,
  tool: string,
  description = "",
  annotations?: McpToolSpec["annotations"],
): Method {
  return {
    label: tool,
    hint: description.slice(0, 160),
    kind: isReadOnlyMcpTool(tool, annotations) ? "read" : "write",
    sentence: () => `Uses ${tool} on ${label}`,
    fields: [{ key: "args", label: "What to send (JSON)", type: "json", default: {}, hint: description.slice(0, 300) }],
    run: async (a, ctx) => {
      const { result } = await invokeRemoteMcpTool(ctx.store, ctx.origin, serverId, tool, (a.args ?? {}) as Record<string, unknown>);
      return result;
    },
  };
}

/** The method a step names, or null. An MCP tool resolves by name alone; the server itself is looked up when it is called. */
export function findMethod(binding: unknown, method: unknown): Method | null {
  if (typeof binding !== "string" || typeof method !== "string" || !method) return null;
  if (binding.startsWith(MCP_PREFIX)) return mcpMethod(binding.slice(MCP_PREFIX.length), "a connected MCP server", method);
  const gatekeeper = BUILT_IN.find((g) => g.binding === binding);
  return gatekeeper && Object.prototype.hasOwnProperty.call(gatekeeper.methods, method) ? (gatekeeper.methods[method] as Method) : null;
}

export const reachesOutside = (binding: unknown) => typeof binding === "string" && binding.startsWith(MCP_PREFIX);

/** What the builder needs to draw every gatekeeper, without the code behind it. */
export function catalog(servers: readonly McpServerRecord[]) {
  return [...BUILT_IN, ...servers.filter((s) => s.enabled).map(mcpGatekeeper)].map((g) => ({
    binding: g.binding,
    label: g.label,
    methods: Object.entries(g.methods).map(([name, { label, hint, kind, fields }]) => ({ name, label, hint, kind, fields })),
  }));
}
