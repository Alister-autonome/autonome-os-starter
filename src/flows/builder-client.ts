/**
 * Visual Workflow Builder client: numbered spine of cards, lanes for branches and rules, "+" insertion,
 * settings panel, inline Spectrum 2 SVG charts, and live test/run overlays.
 * Bundled to src/flows/builder-ui.generated.ts by scripts/build-builder.mjs and served at /flow-builder.js.
 */

export {};

type Obj = Record<string, unknown>;
type StepFamily = "read" | "change" | "decide" | "wait" | "tell";
type RunStatus = "running" | "waiting" | "succeeded" | "failed" | "declined";

interface BuilderKit {
  api<T = unknown>(path: string, method?: string, body?: unknown): Promise<T>;
  toast(message: string, error?: boolean): void;
  signIn(): void;
}

interface FieldOption {
  value: string;
  label: string;
}

interface FieldSpec {
  key: string;
  label: string;
  type: string;
  options?: FieldOption[];
  hint?: string;
  required?: boolean;
  default?: unknown;
}

interface MethodInfo {
  name: string;
  label: string;
  hint: string;
  kind: "convert" | "read" | "write";
  fields: FieldSpec[];
}

interface GatekeeperInfo {
  binding: string;
  label: string;
  methods: MethodInfo[];
}

interface CollectionInfo {
  slug: string;
  name: string;
}

interface ConditionSpec {
  field?: string;
  operator?: string;
  value?: unknown;
}

interface StepNode {
  id: string;
  name?: string;
  type: string;
  config?: Obj;
  condition?: ConditionSpec;
  on_failure?: string;
}

interface UiField {
  key: string;
  label?: string;
  type?: string;
  help?: string;
}

interface FlowDef {
  id: string;
  name: string;
  version: string;
  inputs?: { required?: string[] };
  ui?: { fields?: UiField[] };
  outputs?: unknown;
  steps: StepNode[];
}

interface FlowRecord {
  id: string;
  definition: FlowDef;
  sample: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface GalleryRecord {
  definition: FlowDef;
  hint: string;
  sample: Record<string, unknown>;
}

interface RunProgress {
  stepId: string;
  stepName: string;
  done: number | null;
  of: number | null;
  updatedAt: string;
}

interface ScheduleRecord {
  flowId: string;
  enabled: boolean;
  cron: string;
  timezone: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastSkippedAt: string | null;
  consecutiveFailures: number;
  autoPausedReason: string | null;
}

interface WebhookRecord {
  flowId: string;
  enabled: boolean;
  secretPreview: string;
  rotatedAt: string;
  lastTriggeredAt: string | null;
  triggerCount: number;
}

interface VersionSummary {
  id: string;
  savedBy: string;
  savedAt: string;
  summary: string;
}

interface FlowSuggestion {
  id: string;
  kind: string;
  stepId: string | null;
  title: string;
  why: string;
}

interface RunRecord {
  id: string;
  flowId: string;
  flowName: string;
  status: RunStatus;
  startedBy: string;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  failedStep: string | null;
  approval: { stepId: string; prompt: string } | null;
  decision: { approved: boolean; by: string; at: string; note: string } | null;
  progress?: RunProgress | null;
  definition?: FlowDef;
  steps?: Record<string, StepResult>;
  outputs?: unknown;
}

interface StepResult {
  status?: string;
  error?: string;
  simulated?: boolean;
  output?: unknown;
}

interface ChartPoint {
  label: string;
  value: number;
}

interface ChartSpec {
  type: string;
  title?: string;
  points: ChartPoint[];
  total?: number;
}

interface FlowsApiResponse {
  signedIn: boolean;
  flows: FlowRecord[];
  runs: RunRecord[];
  schedules?: Record<string, ScheduleRecord>;
  webhooks?: Record<string, WebhookRecord>;
  gatekeepers: GatekeeperInfo[];
  collections: CollectionInfo[];
  gallery: GalleryRecord[];
}

interface CheckResponse {
  problem: string | null;
  needsApproval: string | null;
  steps: Record<string, { sentence: string; family: StepFamily }>;
  suggestions?: FlowSuggestion[];
}

interface TestResponse {
  ok: boolean;
  error: string | null;
  failedStep: string | null;
  steps: Record<string, StepResult>;
  outputs: unknown;
}

interface OverlayState {
  kind: "columns" | "test" | "run";
  steps: Record<string, StepResult>;
  failedStep?: string | null;
  error?: string | null;
  waitingAt?: string | null;
  declinedAt?: string | null;
  done?: boolean;
}

interface EditorState {
  mode: "edit" | "run";
  id: string | null;
  run?: RunRecord;
  def: FlowDef;
  sample: Record<string, unknown>;
  selected: string | null;
  undo: Array<{ def: FlowDef; selected: string | null }>;
  words: Record<string, { sentence?: string; family?: StepFamily }>;
  problem: string | null;
  needsApproval?: string | null;
  suggestions?: FlowSuggestion[];
  versions?: VersionSummary[];
  dedupeCount?: number;
  freshWebhookSecret?: string | null;
  overlay: OverlayState | null;
  busy: string;
  dirty: boolean;
  stale?: boolean;
  leaving?: boolean;
  confirmDelete?: boolean;
}

interface StepKind {
  label: string;
  hint?: string;
  family: StepFamily;
  icon: string;
  fields: FieldSpec[];
  args?: boolean;
}

interface BuilderTarget {
  flowId?: string;
  runId?: string;
}

declare global {
  interface Window {
    FlowBuilder: {
      mount(el: HTMLElement, tools: BuilderKit, target?: BuilderTarget): Promise<void>;
      unsaved(): boolean;
    };
  }
}

let host: HTMLElement | null = null;
let kit!: BuilderKit;
let root: HTMLDivElement | null = null;
let data: FlowsApiResponse | null = null;
let ed: EditorState | null = null;
let checkTimer = 0;
let checkTurn = 0;
let pollTimer = 0;

const esc = (s: unknown): string =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const zone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
};

// -- what a step can be ---------------------------------------------------

const ICONS: Record<string, string> = {
  readTable: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  mapColumns: '<path d="M4 7h7M4 17h7M15 7h5M15 17h5"/><path d="M11 7c3 0 1 10 4 10M11 17c3 0 1-10 4-10"/>',
  buildFile: '<path d="M6 3h8l4 4v14H6z"/><path d="M12 10v7M9 14l3 3 3-3"/>',
  makeChart: '<path d="M4 20h16"/><rect x="6" y="12" width="3" height="6" rx="1"/><rect x="11" y="7" width="3" height="11" rx="1"/><rect x="16" y="10" width="3" height="8" rx="1"/>',
  listRecords: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  saveRecords: '<ellipse cx="11" cy="6" rx="7" ry="3"/><path d="M4 6v12c0 1.7 3.1 3 7 3M18 6v5M17 14v7M14 18l3 3 3-3"/>',
  http_request: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  filter: '<path d="M4 5h16l-6 8v6l-4-2v-4z"/>',
  derive: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h6M9 12h.01M12 12h.01M15 12h.01M9 16h.01M12 16h.01M15 16h.01"/>',
  aggregate: '<path d="M17 5H7l5 7-5 7h10"/>',
  sort: '<path d="M7 4v16M4 17l3 3 3-3M13 6h8M13 12h5M13 18h3"/>',
  lookup: '<circle cx="9" cy="12" r="5"/><circle cx="15" cy="12" r="5"/>',
  map: '<path d="M4 6h4M4 12h4M4 18h4M12 6h8M12 12h8M12 18h8"/>',
  count: '<path d="M9 4L7 20M17 4l-2 16M4 9h16M4 15h16"/>',
  group_by: '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5"/><path d="M15 7h4M5 17h4"/>',
  llm_generate: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
  for_each: '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-12 2-12 7"/>',
  route: '<path d="M12 3v18M12 5h6l2 2-2 2h-6M12 11H6l-2 2 2 2h6"/>',
  await_approval: '<path d="M8 12V6a1.5 1.5 0 0 1 3 0V4.500a1.500 1.500 0 0 1 3 0V6a1.500 1.500 0 0 1 3 0v8a7 7 0 0 1-7 7c-3 0-4-2-6-6a1.500 1.500 0 0 1 2.600-1.500z"/>',
  start: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  other: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
};

const rowsField: FieldSpec = { key: "input", label: "Records", type: "rows" };
const TYPES: Record<string, { label: string; hint: string; family: StepFamily; fields: FieldSpec[] }> = {
  filter: { label: "Keep only some", hint: "Records that pass a rule", family: "change", fields: [rowsField, { key: "condition", label: "Keep a record when", type: "condition" }] },
  derive: { label: "Work something out", hint: "Days since a date, sums and differences", family: "change", fields: [rowsField, { key: "fields", label: "New columns", type: "derive" }] },
  aggregate: { label: "Summarise and total", hint: "Sum, highest, lowest or average, per group or overall", family: "change", fields: [rowsField, { key: "group_by", label: "One line for each", type: "column", hint: "Leave empty for one total" }, { key: "measures", label: "What to work out", type: "measures" }] },
  sort: { label: "Sort and take the top", hint: "Newest first, the five largest", family: "change", fields: [rowsField, { key: "by", label: "Sort by", type: "column" }, { key: "order", label: "Order", type: "select", options: [{ value: "asc", label: "Smallest or earliest first" }, { value: "desc", label: "Largest or latest first" }], default: "asc" }, { key: "limit", label: "Keep only the first", type: "number", hint: "Leave empty to keep them all" }] },
  lookup: { label: "Match up two lists", hint: "Put each order's customer on the order", family: "change", fields: [rowsField, { key: "on", label: "Match by this column", type: "column" }, { key: "from", label: "Look in", type: "rows" }, { key: "from_on", label: "Its matching column", type: "text", hint: "Leave empty if it has the same name" }, { key: "as", label: "Call the match", type: "text", default: "match" }] },
  map: { label: "Pull out one field", hint: "A list of records becomes a list of emails", family: "change", fields: [rowsField, { key: "field", label: "Field", type: "column" }] },
  group_by: { label: "Group by a field", hint: "One group for each value", family: "change", fields: [rowsField, { key: "field", label: "Field", type: "column" }] },
  count: { label: "Count", hint: "How many records there are", family: "change", fields: [rowsField] },
  llm_generate: { label: "Ask AI", hint: "Pull facts out of text, summarise or draft", family: "change", fields: [{ key: "prompt", label: "What to do", type: "long" }, { key: "output", label: "What comes back", type: "select", options: [{ value: "text", label: "Text" }, { value: "json", label: "Data the next steps can use" }], default: "text" }, { key: "system_prompt", label: "Rules it must follow", type: "long" }] },
  http_request: { label: "Call a web address", hint: "Read from a public API", family: "read", fields: [{ key: "method", label: "What to do", type: "select", options: [{ value: "GET", label: "Read from it (GET)" }, { value: "POST", label: "Send to it (POST)" }, { value: "PUT", label: "Replace (PUT)" }, { value: "PATCH", label: "Change (PATCH)" }, { value: "DELETE", label: "Delete (DELETE)" }], default: "GET" }, { key: "url", label: "Address", type: "value" }, { key: "body", label: "What to send (JSON)", type: "json" }, { key: "headers", label: "Headers (JSON)", type: "json", hint: "Keys typed here are saved with the workflow. Only the owner can see them." }] },
  await_approval: { label: "Wait for approval", hint: "Stop here until you say go", family: "wait", fields: [{ key: "prompt", label: "What to ask", type: "long" }] },
  for_each: {
    label: "For each record",
    hint: "Do one thing for every record in a list",
    family: "decide",
    fields: [
      rowsField,
      { key: "on_item_failure", label: "If one fails", type: "select", options: [{ value: "stop", label: "Stop the run" }, { value: "skip", label: "Skip it and carry on" }], default: "stop" },
      { key: "dedupe_key", label: "Never repeat for the same", type: "value", hint: "For example {{ loop.item.email }}. Leave empty to do every record each time." },
      { key: "dedupe_window", label: "Remember records", type: "select", options: [{ value: "ever", label: "For good" }, { value: "day", label: "For the day" }, { value: "week", label: "For the week" }], default: "ever" },
      { key: "max_per_second", label: "At most, per second", type: "number", hint: "Slows down loops that call rate-limited APIs." },
      { key: "parallel", label: "Work on up to (1–5)", type: "number", hint: "For read-only loops only. Leave empty for 1 at a time." },
    ],
  },
  branch: { label: "Choose a path", hint: "One rule decides where the run goes", family: "decide", fields: [{ key: "branches", label: "Paths, first that fits runs", type: "paths" }] },
  route: { label: "Rules for each record", hint: "Each record goes to the first rule that fits", family: "decide", fields: [rowsField, { key: "rules", label: "Rules, first that fits wins", type: "rules" }] },
};

const PALETTE: Array<[string, string[]]> = [
  ["Get data", ["CONVERT.readTable", "WORKSPACE.listRecords", "http_request"]],
  ["Change the data", ["CONVERT.mapColumns", "filter", "derive", "aggregate", "sort", "lookup", "map", "group_by", "count", "llm_generate"]],
  ["Decide", ["await_approval", "branch", "for_each", "route"]],
  ["Finish", ["CONVERT.makeChart", "CONVERT.buildFile", "WORKSPACE.saveRecords"]],
];
const CONTAINERS = ["for_each", "route", "branch"];
const OPERATORS: Array<[string, string]> = [
  ["eq", "is"],
  ["ne", "is not"],
  ["contains", "contains"],
  ["starts_with", "starts with"],
  ["gt", "is more than"],
  ["lt", "is less than"],
  ["exists", "is filled in"],
  ["always", "always"],
];
const COLUMN_TYPES: Array<[string, string]> = [
  ["keep", "Leave as it is"],
  ["text", "Text"],
  ["number", "Number"],
  ["yes_no", "Yes or no"],
  ["date_dmy", "Date (day first)"],
  ["date_mdy", "Date (month first)"],
  ["date_iso", "Date (year first)"],
];

const methodOf = (binding: unknown, name: unknown): (MethodInfo & { app: string }) | null => {
  const g = (data?.gatekeepers || []).find((x) => x.binding === binding);
  const m = g && g.methods.find((x) => x.name === name);
  return m ? { ...m, app: g.label } : null;
};

function kindOf(step: StepNode): StepKind {
  const c = step.config || {};
  if (step.type === "app_call") {
    const m = methodOf(c.binding, c.method);
    if (!m) return { label: "Connected app", family: "tell", icon: "other", fields: [], args: true };
    const own = c.binding === "CONVERT" || c.binding === "WORKSPACE";
    return {
      label: own ? m.label : `${m.label} · ${m.app}`,
      hint: m.hint,
      icon: own ? String(c.method) : "other",
      fields: m.fields,
      args: true,
      family: m.kind === "write" ? "tell" : m.kind === "read" || c.method === "readTable" ? "read" : "change",
    };
  }
  const t = TYPES[step.type];
  if (!t) return { label: step.type, family: "change", icon: "other", fields: [] };
  const sends = step.type === "http_request" && !["GET", "HEAD"].includes(String(c.method || "GET").toUpperCase());
  return { ...t, icon: step.type, label: sends ? "Send to a web address" : t.label, family: sends ? "tell" : t.family };
}

const glyph = (icon: string, family: StepFamily): string =>
  `<span class="fb-glyph f-${family}" aria-hidden="true"><svg viewBox="0 0 24 24">${ICONS[icon] || ICONS.other}</svg></span>`;

// -- the plan, by address: "steps.2.config.branches.0.steps.1" ------------

const at = (path: string, from: unknown = ed?.def): unknown =>
  path.split(".").reduce<unknown>((node, key) => {
    if (node === null || node === undefined) return undefined;
    return (node as Record<string, unknown>)[key];
  }, from);

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("."));
const keyOf = (path: string): string => path.slice(path.lastIndexOf(".") + 1);
const inList = (path: string): boolean => /^\d+$/.test(keyOf(path));
const topIndex = (path: string): number => Number(path.split(".")[1]);
const newId = (): string => `step_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function earlier(path: string): StepNode[] {
  const found: StepNode[] = [];
  let here = path;
  while (here) {
    if (inList(here) && keyOf(parentOf(here)) !== "branches" && keyOf(parentOf(here)) !== "rules") {
      const list = arr<StepNode>(at(parentOf(here)));
      for (let i = Number(keyOf(here)) - 1; i >= 0; i -= 1) if (list[i]) found.push(list[i]!);
    }
    here = here.includes(".") ? parentOf(here) : "";
  }
  return found;
}

function carrierOf(path: string): StepNode | null {
  const m = /^(.*)\.config\.(?:step|rules\.\d+\.step)$/.exec(path);
  return m ? ((at(m[1]!) as StepNode | undefined) ?? null) : null;
}

function listRef(step: StepNode): string | null {
  const base = `steps.${step.id}.output`;
  const c = step.config || {};
  if (step.type === "app_call") {
    return c.binding === "WORKSPACE" || c.binding === "CONVERT"
      ? ["readTable", "mapColumns", "listRecords"].includes(String(c.method))
        ? `${base}.result.rows`
        : null
      : `${base}.result`;
  }
  if (["filter", "derive", "sort", "lookup", "map"].includes(step.type)) return `${base}.items`;
  if (step.type === "aggregate") return `${base}.groups`;
  if (step.type === "llm_generate") return c.output === "json" ? `${base}.data.records` : null;
  return step.type === "http_request" ? `${base}.body` : null;
}

const refPath = (value: unknown): string | null => {
  const m = /^\s*\{\{\s*([\w.]+)\s*\}\}\s*$/.exec(typeof value === "string" ? value : "");
  return m ? m[1]! : null;
};

function resolve(path: string | null): unknown {
  const overlay = ed?.overlay?.steps || {};
  return path ? at(path, { steps: overlay, inputs: ed?.sample || {} }) : undefined;
}

function columnsIn(reference: unknown): string[] {
  const value = resolve(refPath(reference));
  const seen = new Set<string>();
  for (const r of arr(value).slice(0, 50)) if (isObj(r)) for (const k of Object.keys(r)) seen.add(k);
  return [...seen];
}

const nameOf = (step: StepNode): string => step.name || kindOf(step).label;

// -- talking to the server ------------------------------------------------

async function load(): Promise<void> {
  data = await kit.api<FlowsApiResponse>("/api/flows");
}

function changed(redrawPanel: boolean): void {
  if (!ed) return;
  ed.dirty = true;
  window.clearTimeout(checkTimer);
  checkTimer = window.setTimeout(check, 350);
  drawCanvas();
  drawBar();
  if (redrawPanel) drawPanel();
}

function remember(): void {
  if (!ed) return;
  ed.undo.push(clone({ def: ed.def, selected: ed.selected }));
  if (ed.undo.length > 50) ed.undo.shift();
}

async function check(): Promise<void> {
  if (!ed) return;
  const turn = ++checkTurn;
  const mine = ed;
  try {
    const res = await kit.api<CheckResponse>("/api/flows/check", "POST", { definition: ed.def });
    if (turn !== checkTurn || mine !== ed) return;
    ed.words = res.steps;
    ed.problem = res.problem;
    ed.needsApproval = res.needsApproval;
    ed.suggestions = res.suggestions || [];
  } catch (err) {
    if (mine === ed) ed.problem = (err as Error).message;
  }
  if (mine === ed) {
    drawCanvas();
    drawBar();
  }
}

async function loadFlowExtras(id: string): Promise<void> {
  if (!ed || !data?.signedIn || ed.id !== id) return;
  const mine = ed;
  const [vers, dedupe] = await Promise.all([
    kit.api<{ versions: VersionSummary[] }>(`/api/flows/${id}/versions`).catch(() => null),
    kit.api<{ total: number }>(`/api/flows/${id}/dedupe`).catch(() => null),
  ]);
  if (mine !== ed) return;
  if (vers) ed.versions = vers.versions;
  if (dedupe) ed.dedupeCount = dedupe.total;
  if (ed.selected === "start") drawPanel();
}

async function test(upTo?: number): Promise<void> {
  if (!ed) return;
  const mine = ed;
  const partial = upTo !== undefined;
  const definition = partial ? { ...ed.def, outputs: undefined, steps: ed.def.steps.slice(0, upTo) } : ed.def;
  ed.busy = partial ? "Reading your data…" : "Testing…";
  drawBar();
  try {
    const res = await kit.api<TestResponse>("/api/flows/test", "POST", { definition, inputs: ed.sample, timezone: zone() });
    if (mine !== ed) return;
    ed.overlay = { ...res, kind: partial ? "columns" : "test" };
    if (!partial && res.failedStep) ed.selected = findPath(res.failedStep) || ed.selected;
  } catch (err) {
    if (mine === ed && !partial) kit.toast((err as Error).message, true);
  }
  if (mine !== ed) return;
  ed.busy = "";
  draw();
}

async function save(): Promise<boolean> {
  if (!data?.signedIn) {
    kit.signIn();
    return false;
  }
  if (!ed) return false;
  ed.busy = "Saving…";
  drawBar();
  try {
    const flow = await kit.api<FlowRecord>("/api/flows", "POST", {
      id: ed.id || undefined,
      definition: ed.def,
      sample: ed.sample,
    });
    ed.id = flow.id;
    ed.dirty = false;
    kit.toast("Saved");
    await load();
    void loadFlowExtras(flow.id);
    return true;
  } catch (err) {
    kit.toast((err as Error).message, true);
    return false;
  } finally {
    ed.busy = "";
    drawBar();
  }
}

async function openRun(id: string): Promise<void> {
  window.clearTimeout(pollTimer);
  const run = await kit.api<RunRecord>(`/api/flow-runs/${id}`);
  const keep = ed && ed.run && ed.run.id === id ? ed.selected : null;
  ed = {
    mode: "run",
    id: run.flowId,
    run,
    def: run.definition!,
    sample: {},
    selected: keep,
    undo: [],
    words: ed?.run?.id === id ? ed.words : {},
    problem: null,
    busy: "",
    dirty: false,
    overlay: {
      kind: "run",
      steps: run.steps || {},
      failedStep: run.failedStep,
      error: run.error,
      waitingAt: run.status === "waiting" ? run.approval?.stepId ?? null : null,
      declinedAt: run.status === "declined" ? run.approval?.stepId ?? null : null,
      done: run.status === "succeeded",
    },
  };
  draw();
  if (!Object.keys(ed.words).length) {
    const mine = ed;
    const res = await kit.api<CheckResponse>("/api/flows/check", "POST", { definition: ed.def }).catch(() => null);
    if (res && mine === ed) {
      ed.words = res.steps;
      drawCanvas();
    }
  }
  if (run.status === "running") {
    pollTimer = window.setTimeout(() => {
      if (ed && ed.run && ed.run.id === id && root?.isConnected) {
        openRun(id).catch((err) => kit.toast((err as Error).message, true));
      }
    }, 1200);
  }
}

async function decide(approve: boolean): Promise<void> {
  if (!ed?.run) return;
  try {
    await kit.api(`/api/flow-runs/${ed.run.id}/decide`, "POST", { approve });
  } catch (err) {
    kit.toast((err as Error).message, true);
  }
  await openRun(ed.run.id);
}

// -- drawing: the front page ----------------------------------------------

const STATUS: Record<RunStatus, [string, string]> = {
  running: ["blue", "Running"],
  waiting: ["amber", "Waiting for you"],
  succeeded: ["green", "Done"],
  failed: ["red", "Failed"],
  declined: ["", "Declined"],
};
const pill = (status: RunStatus): string => `<span class="s2-pill ${STATUS[status][0]}">${STATUS[status][1]}</span>`;
const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function drawHome(): void {
  if (!root || !data) return;
  const waiting = data.runs.filter((r) => r.status === "waiting");
  root.innerHTML =
    '<div class="scroll"><div class="wrap">' +
    '<div class="fb-row" style="flex-wrap:wrap;gap:12px"><div style="flex:1;min-width:240px"><h1 style="margin:0;font-size:24px">Workflow Builder</h1><p class="fb-note" style="margin:4px 0 0">Turn data from one shape into another, see each step, and test before anything is saved.</p></div>' +
    '<button class="s2-btn primary" data-act="new" type="button">Start from scratch</button></div>' +
    (waiting.length
      ? `<section><h2 style="font-size:16px;margin:0 0 10px">Waiting for you</h2><div class="grid">${waiting
          .map(
            (r) =>
              `<button type="button" class="s2-card fb-go" data-act="open-run" data-id="${esc(r.id)}"><span>${pill("waiting")}</span><strong>${esc(r.flowName)}</strong><span class="fb-note">${esc(r.approval?.prompt)}</span></button>`,
          )
          .join("")}</div></section>`
      : "") +
    (data.flows.length
      ? `<section><h2 style="font-size:16px;margin:0 0 10px">Your workflows</h2><div class="grid">${data.flows
          .map(
            (f) =>
              `<button type="button" class="s2-card fb-go" data-act="open-flow" data-id="${esc(f.id)}"><strong>${esc(f.definition.name)}</strong><span class="fb-note">${plural(f.definition.steps.length, "step")} · changed ${esc(when(f.updatedAt))}</span></button>`,
          )
          .join("")}</div></section>`
      : "") +
    `<section><h2 style="font-size:16px;margin:0 0 10px">Ready to use</h2><div class="grid">${data.gallery
      .map(
        (g, i) =>
          `<button type="button" class="s2-card fb-go" data-act="open-gallery" data-id="${i}"><strong>${esc(g.definition.name)}</strong><span class="fb-note">${esc(g.hint)}</span></button>`,
      )
      .join("")}</div></section>` +
    (data.runs.length
      ? `<section><h2 style="font-size:16px;margin:0 0 10px">Runs</h2><div class="s2-table-wrap"><table><thead><tr><th>Workflow</th><th>Started</th><th>Result</th><th></th></tr></thead><tbody>${data.runs
          .slice(0, 20)
          .map(
            (r) =>
              `<tr><td>${esc(r.flowName)}</td><td>${esc(when(r.startedAt))}</td><td>${pill(r.status)}</td><td><button type="button" class="s2-btn quiet sm" data-act="open-run" data-id="${esc(r.id)}">Open</button></td></tr>`,
          )
          .join("")}</tbody></table></div></section>`
      : "") +
    (data.signedIn
      ? ""
      : '<p class="fb-note">You can open and test any of these now. <button type="button" class="s2-btn secondary sm" data-act="sign-in">Sign in</button> to save a workflow or run it for real.</p>') +
    "</div></div>";
}

// -- drawing: the editor --------------------------------------------------

function openEditor(def: FlowDef, sample?: Record<string, unknown>, id?: string): void {
  window.clearTimeout(pollTimer);
  ed = {
    mode: "edit",
    id: id || null,
    def: clone(def),
    sample: clone(sample || {}),
    selected: "start",
    undo: [],
    words: {},
    problem: null,
    needsApproval: null,
    overlay: null,
    busy: "",
    dirty: !id,
  };
  draw();
  void check();
  if (id) void loadFlowExtras(id);
}

function draw(): void {
  if (!root) return;
  if (!ed) return drawHome();
  if (!root.querySelector(".fb-work")) {
    root.innerHTML =
      '<div class="fb-bar"></div><div class="fb-banners" aria-live="polite"></div><div class="fb-work"><div class="fb-canvas"></div><aside class="fb-panel" aria-label="Settings"></aside></div>';
  }
  drawBar();
  drawCanvas();
  drawPanel();
}

function drawBar(): void {
  if (!root || !ed) return;
  const bar = root.querySelector(".fb-bar");
  if (!bar) return;
  const run = ed.run;
  const back = '<button type="button" class="s2-btn quiet sm" data-act="home" aria-label="Back to all workflows">←</button>';
  const typing = document.activeElement && document.activeElement.classList.contains("fb-name");
  if (run) {
    bar.innerHTML = `${back}<strong style="flex:1">${esc(run.flowName)}</strong><span class="fb-note">Started ${esc(when(run.startedAt))}</span>${pill(run.status)}<button type="button" class="s2-btn secondary sm" data-act="edit-flow">Open the workflow</button>`;
  } else if (typing) {
    const note = bar.querySelector(".fb-note");
    if (note) note.textContent = "Not saved yet";
  } else {
    bar.innerHTML =
      `${back}<input class="fb-name" aria-label="Workflow name" maxlength="100" value="${esc(ed.def.name)}" />` +
      `<span class="fb-note" role="status">${esc(ed.busy || (ed.dirty ? "Not saved yet" : "Saved"))}</span>` +
      `<button type="button" class="s2-btn quiet sm" data-act="undo" ${ed.undo.length ? "" : "disabled"}>Undo</button>` +
      (ed.id ? '<button type="button" class="s2-btn quiet sm" data-act="delete">Delete</button>' : "") +
      `<button type="button" class="s2-btn secondary sm" data-act="test" ${ed.busy ? "disabled" : ""}>Test</button>` +
      `<button type="button" class="s2-btn secondary sm" data-act="save" ${ed.busy ? "disabled" : ""}>Save</button>` +
      `<button type="button" class="s2-btn primary sm" data-act="run" ${ed.busy ? "disabled" : ""}>Run</button>`;
  }
  let banner = "";
  const o = ed.overlay;
  if (run && run.status === "waiting") {
    banner = `<div class="fb-banner"><span><strong>${esc(run.approval?.prompt)}</strong><br>Nothing after this step happens until you decide. Click the steps to check the data first.</span><button type="button" class="s2-btn primary sm" data-act="approve">Approve and carry on</button><button type="button" class="s2-btn secondary sm" data-act="decline">Decline</button></div>`;
  } else if (run && run.status === "running") {
    const p = run.progress;
    const progressText =
      p && p.stepName
        ? typeof p.done === "number" && typeof p.of === "number" && p.of > 0
          ? `“${p.stepName}”: ${p.done} of ${p.of}`
          : `On “${p.stepName}”`
        : "Running. This page updates by itself.";
    banner = `<div class="fb-banner"><span>${esc(progressText)}</span></div>`;
  } else if (run && run.status === "declined") {
    banner = `<div class="fb-banner"><span>Declined by ${esc(run.decision?.by)}. Nothing after the approval ran.</span></div>`;
  } else if (run && run.status === "succeeded") {
    banner = '<div class="fb-banner good"><span>Done. Click a step to see its data or download a file.</span></div>';
  } else if (o && o.error) {
    banner = `<div class="fb-banner bad"><span>${esc(o.error)}</span></div>`;
  } else if (ed.problem && ed.def.steps.length) {
    banner = `<div class="fb-banner"><span>${esc(ed.problem)}</span>${ed.needsApproval ? '<button type="button" class="s2-btn secondary sm" data-act="add-approval">Add the approval</button>' : ""}</div>`;
  } else if (o && o.kind === "test" && !ed.stale) {
    banner = '<div class="fb-banner good"><span>The test worked. Nothing was saved or sent. Click a step to see its data.</span></div>';
  }
  const banners = root.querySelector(".fb-banners");
  if (banners) banners.innerHTML = banner;
}

function markOf(step: StepNode, path: string): [string, string] {
  const o = ed?.overlay;
  if (!o || o.kind === "columns") return ["", ""];
  if (o.waitingAt === step.id) return ["waiting", "Waiting for you"];
  if (o.declinedAt === step.id) return ["skipped", "Declined"];
  if (o.failedStep === step.id) return ["failed", "Failed"];
  const r = o.steps[step.id];
  if (!r) return o.kind === "run" && !o.done && !carrierOf(path) ? ["unreached", ""] : ["", ""];
  if (r.status === "error") return ["failed", "Failed"];
  if (r.status === "skipped") return ["skipped", "Skipped"];
  const out = r.output;
  if (step.type === "await_approval") return o.kind === "run" ? ["", "Approved"] : ["held", "Would ask you here"];
  if (r.simulated || (isObj(out) && out.simulated)) return ["held", "Held back in a test"];
  const v = isObj(out) && isObj(out.result) ? out.result : out;
  if (isObj(v)) {
    if (v.problem_count) return ["waiting", `${plural(Number(v.problem_count), "cell")} to check`];
    if (isObj(v.chart)) return ["", "Chart ready"];
    if (v.filename) return ["", "File ready"];
    if (typeof v.saved === "number") return ["", `${v.saved} saved`];
    if (typeof v.count === "number") return ["", plural(v.count, step.type === "aggregate" ? "group" : "record")];
    if (Array.isArray(v.items)) return ["", plural(v.items.length, "record")];
  }
  return ["", "Done"];
}

const plain = (text: unknown): string =>
  String(text).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, ref: string) => {
    const v = resolve(ref);
    return typeof v === "string" || typeof v === "number" ? String(v).slice(0, 60) : `[${ref.split(".").pop()!.replace(/_/g, " ")}]`;
  });

function card(step: StepNode, path: string, number: number | null): string {
  const k = kindOf(step);
  const words = ed?.words[step.id] || {};
  const family = words.family || k.family;
  const [state, mark] = markOf(step, path);
  const small = number === null;
  const name = nameOf(step);
  const list = inList(path) ? arr(at(parentOf(path))) : null;
  const i = list ? Number(keyOf(path)) : 0;
  const said = step.type === "await_approval" ? plain(step.config?.prompt || "") : plain(words.sentence || "");
  const sentence = said && said.toLowerCase() !== name.toLowerCase() ? said : "";
  const conditional = step.condition && step.condition.operator && step.condition.operator !== "always";
  return (
    `<div class="fb-card ${small ? "sm " : ""}${family === "wait" ? "wait " : ""}${state}${ed?.selected === path ? " sel" : ""}">` +
    `<button type="button" class="fb-open" data-act="select" data-path="${esc(path)}" aria-label="${esc((small ? "" : `Step ${number}: `) + name + (mark ? `. ${mark}` : ""))}"${ed?.selected === path ? ' aria-current="true"' : ""}></button>` +
    glyph(k.icon, family) +
    `<div class="fb-text" style="pointer-events:none"><div class="fb-verb">${small ? "" : `<span class="fb-num">${number} · </span>`}<span class="f-${family}">${esc(k.label)}</span></div>` +
    `<div class="fb-title">${esc(name)}</div>${sentence && !small ? `<div class="fb-sentence">${esc(sentence)}</div>` : ""}` +
    `${conditional ? '<div class="fb-sentence">Only runs when its rule is true</div>' : ""}</div>` +
    `<div class="fb-side">${
      ed?.run
        ? ""
        : `<div class="fb-tools">${
            list
              ? `<button type="button" data-act="up" data-path="${esc(path)}" aria-label="Move ${esc(name)} up" ${i ? "" : "disabled"}>↑</button><button type="button" data-act="down" data-path="${esc(path)}" aria-label="Move ${esc(name)} down" ${i < list.length - 1 ? "" : "disabled"}>↓</button>`
              : ""
          }<button type="button" data-act="remove" data-path="${esc(path)}" aria-label="${list ? "Delete " : "Change "}${esc(name)}">${list ? "✕" : "⇄"}</button></div>`
    }${mark ? `<span class="fb-mark ${state}">${esc(mark)}</span>` : ""}</div></div>`
  );
}

const plus = (list: string, index: number, label: string): string =>
  `<div class="fb-link">${ed?.run ? "" : `<button type="button" class="fb-plus" data-act="add" data-list="${esc(list)}" data-index="${index}" aria-label="${esc(label)}" title="${esc(label)}">+</button>`}</div>`;

function ruleWords(c: ConditionSpec | undefined, label?: string): string {
  if (label) return label;
  if (!c || c.operator === "always") return "Everything else";
  const op = (OPERATORS.find((o) => o[0] === c.operator) || ["", c.operator || ""])[1];
  return `${String(c.field || "…").split(".").pop()} ${op}${["exists", "always"].includes(c.operator || "") ? "" : ` ${c.value ?? "…"}`}`;
}

function lanes(step: StepNode, path: string): string {
  const c = step.config || {};
  const slot = (inner: StepNode | null | undefined, where: string): string =>
    inner ? card(inner, where, null) : `<button type="button" class="s2-btn secondary sm" data-act="add" data-slot="${esc(where)}">Choose what happens</button>`;
  if (step.type === "for_each") {
    return `<div class="fb-lanes loop"><span class="fb-pill">For every record</span>${slot(c.step as StepNode | undefined, `${path}.config.step`)}</div>`;
  }
  if (step.type === "route") {
    const rules = arr<{ label?: string; when?: ConditionSpec; step?: StepNode | null }>(c.rules);
    return `<div class="fb-lanes route">${rules
      .map(
        (r, i) =>
          `<div class="fb-lane"><div><span class="fb-pill${r.when?.operator === "always" ? " other" : ""}">${i + 1} · ${esc(ruleWords(r.when, r.label))}</span></div>${slot(r.step, `${path}.config.rules.${i}.step`)}</div>`,
      )
      .join("")}</div>`;
  }
  const lane = (label: string, list: StepNode[], where: string, other = false): string =>
    `<div class="fb-lane"><div><span class="fb-pill${other ? " other" : ""}">${esc(label)}</span></div>` +
    (list.length ? "" : '<span class="fb-note">Nothing runs on this path.</span>') +
    list.map((s, j) => (j ? '<div class="fb-link"></div>' : "") + card(s, `${where}.${j}`, null)).join("") +
    plus(where, list.length, `Add a step to ${label}`) +
    "</div>";
  const branches = arr<{ label?: string; condition?: ConditionSpec; steps?: StepNode[] }>(c.branches);
  return `<div class="fb-lanes">${branches
    .map((b, i) => lane(ruleWords(b.condition, b.label), arr<StepNode>(b.steps), `${path}.config.branches.${i}.steps`))
    .join("")}${lane("Otherwise", arr<StepNode>(c.default_steps), `${path}.config.default_steps`, true)}</div>`;
}

function drawCanvas(): void {
  if (!root || !ed) return;
  const box = root.querySelector(".fb-canvas");
  if (!box) return;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const focused = active && box.contains(active) ? active.dataset : null;
  const inputs = arr<string>(ed.def.inputs?.required);
  let html =
    `<div class="fb-spine"><div class="fb-card${ed.selected === "start" ? " sel" : ""}"><button type="button" class="fb-open" data-act="select" data-path="start" aria-label="Step 1: how it starts"></button>${glyph("start", "decide")}` +
    `<div class="fb-text" style="pointer-events:none"><div class="fb-verb"><span class="fb-num">1 · </span><span class="f-decide">Starts</span></div><div class="fb-title">When you press Run</div><div class="fb-sentence">${inputs.length ? `Asks for ${esc(inputs.map(labelFor).join(", "))}` : "Asks for nothing"}</div></div></div>`;
  ed.def.steps.forEach((step, i) => {
    html += plus("steps", i, i ? `Add a step after step ${i + 1}` : "Add a step at the start") + card(step, `steps.${i}`, i + 2);
    if (CONTAINERS.includes(step.type)) html += `<div class="fb-link" style="height:14px"></div>${lanes(step, `steps.${i}`)}<span class="fb-then">then</span>`;
    if (step.type === "await_approval") html += '<p class="fb-declined">- - Declined: the run stops</p>';
  });
  html += `<div class="fb-link"></div>${ed.run ? '<span class="fb-note">End</span>' : `<button type="button" class="s2-btn secondary" data-act="add" data-list="steps" data-index="${ed.def.steps.length}">+ Add a step</button>`}</div>`;
  box.innerHTML = html;
  if (focused && focused.act) {
    const same = [...box.querySelectorAll<HTMLElement>(`[data-act="${focused.act}"]`)].find(
      (b) => b.dataset.path === focused.path && b.dataset.list === focused.list && b.dataset.index === focused.index,
    );
    if (same) same.focus({ preventScroll: true });
  }
}

// -- the settings panel ---------------------------------------------------

const uiFields = (): UiField[] => arr<UiField>(ed?.def.ui?.fields);
const labelFor = (key: string): string => uiFields().find((f) => f.key === key)?.label || key.replace(/_/g, " ");
const options = (list: Array<[string, string]>, value: unknown): string =>
  list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("");
const set = (path: string): string => ` data-set="${esc(path)}"`;
const asText = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

function tokens(path: string): Array<[string, string]> {
  const list: Array<[string, string]> = arr<string>(ed?.def.inputs?.required).map((k) => [`{{ inputs.${k} }}`, labelFor(k)]);
  for (const s of earlier(path)) {
    const ref = listRef(s);
    if (ref) list.push([`{{ ${ref.replace(/\.(rows|items|groups)$/, ".count")} }}`, `How many: ${nameOf(s)}`]);
    if (s.type === "llm_generate") list.push([`{{ steps.${s.id}.output.text }}`, `The answer: ${nameOf(s)}`]);
  }
  const carrier = carrierOf(path);
  if (carrier) {
    for (const c of columnsIn(carrier.config?.input).filter((col) => /^\w+$/.test(col))) {
      list.unshift([`{{ loop.item.${c} }}`, `This record's ${c}`]);
    }
  }
  list.push(["{{ today_start }}", "Today"]);
  return list;
}

function condition(raw: ConditionSpec | undefined, base: string, path: string, kind: "record" | "run"): string {
  const c = raw || {};
  const field =
    kind === "record"
      ? `<input class="s2-input" list="fb-columns" placeholder="column" aria-label="Column" value="${esc(c.field)}"${set(`${base}.field`)} />`
      : `<select class="s2-select" aria-label="What to look at"${set(`${base}.field`)}>${options(
          ([["", "Choose…"]] as Array<[string, string]>).concat(
            tokens(path)
              .filter((t) => !t[0].includes("today"))
              .map((t): [string, string] => [refPath(t[0]) || "", t[1]]),
            c.field && !tokens(path).some((t) => refPath(t[0]) === c.field) ? [[c.field, c.field]] : [],
          ),
          c.field,
        )}</select>`;
  return (
    `<div class="fb-row">${c.operator === "always" ? "" : field}<select class="s2-select" aria-label="Rule" data-redraw="1"${set(`${base}.operator`)}>${options(OPERATORS, c.operator || "eq")}</select>` +
    (["exists", "always"].includes(c.operator || "")
      ? ""
      : `<input class="s2-input" placeholder="value" aria-label="Value" value="${esc(asText(c.value))}"${set(`${base}.value`)} data-kind="scalar" />`) +
    "</div>"
  );
}

const addButton = (act: string, base: string, label: string): string =>
  `<button type="button" class="s2-btn quiet sm" style="align-self:flex-start" data-act="${esc(act)}" data-base="${esc(base)}">+ ${esc(label)}</button>`;
const removeButton = (path: string, label: string): string =>
  `<button type="button" class="fb-x" data-act="drop" data-path="${esc(path)}" aria-label="Remove ${esc(label)}">×</button>`;

function fieldHtml(f: FieldSpec, base: string, step: StepNode, path: string): string {
  const where = `${base}.${f.key}`;
  const value = at(where) ?? f.default;
  const id = `fb-${where.replace(/\W/g, "-")}`;
  const wrap = (inner: string, forId = false): string =>
    `<div class="s2-field">${forId ? `<label for="${id}">` : "<label>"}${esc(f.label)}</label>${inner}${f.hint ? `<span class="fb-hint">${esc(f.hint)}</span>` : ""}</div>`;
  if (f.type === "rows") {
    const choices = earlier(path)
      .map((s): [string | null, StepNode] => [listRef(s), s])
      .filter((x): x is [string, StepNode] => Boolean(x[0]))
      .map(([ref, s]): [string, string] => [`{{ ${ref} }}`, `From “${nameOf(s)}”`]);
    const known = !value || choices.some((c) => c[0] === value);
    return wrap(
      `<select class="s2-select" id="${id}" data-redraw="1"${set(where)}>${options(
        ([["", "Choose a step…"]] as Array<[string, string]>).concat(choices, known ? [] : [[String(value), asText(value)]]),
        value,
      )}</select>`,
      true,
    );
  }
  if (f.type === "select") {
    return wrap(
      `<select class="s2-select" id="${id}" data-redraw="1"${set(where)}>${options((f.options || []).map((o): [string, string] => [o.value, o.label]), value)}</select>`,
      true,
    );
  }
  if (f.type === "collection") {
    return wrap(
      `<select class="s2-select" id="${id}"${set(where)}>${options(
        ([["", "Choose…"]] as Array<[string, string]>).concat((data?.collections || []).map((c): [string, string] => [c.slug, c.name])),
        value,
      )}</select>`,
      true,
    );
  }
  if (f.type === "toggle") {
    return `<div class="s2-field"><label class="fb-check"><input type="checkbox"${value === true ? " checked" : ""}${set(where)} /> ${esc(f.label)}</label>${f.hint ? `<span class="fb-hint">${esc(f.hint)}</span>` : ""}</div>`;
  }
  if (f.type === "number") {
    return wrap(`<input class="s2-input" type="number" min="1" step="1" id="${id}" value="${esc(asText(value))}"${set(where)} data-kind="number" />`, true);
  }
  if (f.type === "column") {
    return wrap(`<input class="s2-input" list="fb-columns" id="${id}" value="${esc(asText(value))}"${set(where)} />`, true);
  }
  if (f.type === "json") {
    return wrap(
      `<textarea class="s2-textarea" id="${id}"${set(where)} data-kind="json" spellcheck="false">${esc(
        value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value, null, 2),
      )}</textarea>`,
      true,
    );
  }
  if (f.type === "condition") return wrap(condition(value as ConditionSpec | undefined, where, path, "record"));
  if (f.type === "columns") {
    const rules = arr<{ from?: string; to?: string; type?: string }>(value);
    return wrap(
      `<div style="display:flex;flex-direction:column;gap:6px">${rules
        .map(
          (r, i) =>
            `<div class="fb-row"><input class="s2-input" list="fb-columns" aria-label="Column" placeholder="column" value="${esc(r.from)}"${set(`${where}.${i}.from`)} /><span aria-hidden="true">→</span><input class="s2-input" aria-label="New name" placeholder="${esc(r.from || "new name")}" value="${esc(r.to)}"${set(`${where}.${i}.to`)} /><select class="s2-select" aria-label="Type"${set(`${where}.${i}.type`)}>${options(COLUMN_TYPES, r.type || "keep")}</select>${removeButton(`${where}.${i}`, r.from || "column")}</div>`,
        )
        .join("")}<div class="fb-row">${addButton("add-column", where, "Add a column")}${
        panelColumns(step).length ? `<button type="button" class="s2-btn secondary sm" data-act="all-columns" data-base="${esc(where)}">Use every column</button>` : ""
      }</div></div>`,
    );
  }
  if (f.type === "measures") {
    const ops: Array<[string, string]> = [
      ["sum", "Total of"],
      ["avg", "Average of"],
      ["max", "Highest"],
      ["min", "Lowest"],
      ["count", "How many"],
    ];
    return wrap(
      `<div style="display:flex;flex-direction:column;gap:6px">${arr<Obj>(value)
        .map((m, i) => {
          const op = (ops.find((o) => o[0] in m) || ["sum"])[0];
          return `<div class="fb-row"><select class="s2-select" aria-label="What to work out" data-op="${esc(`${where}.${i}`)}">${options(ops, op)}</select>${
            op === "count" ? "" : `<input class="s2-input" list="fb-columns" aria-label="Column" placeholder="column" value="${esc(m[op])}"${set(`${where}.${i}.${op}`)} />`
          }<input class="s2-input" aria-label="Call it" placeholder="call it" value="${esc(m.name)}"${set(`${where}.${i}.name`)} />${removeButton(`${where}.${i}`, String(m.name || "total"))}</div>`;
        })
        .join("")}${addButton("add-measure", where, "Add a total")}</div>`,
    );
  }
  if (f.type === "derive") {
    const ops: Array<[string, string]> = [
      ["days_since", "Days since"],
      ["days_until", "Days until"],
      ["subtract", "First minus second"],
      ["sum_of", "Add up"],
      ["copy", "Copy of"],
    ];
    return wrap(
      `<div style="display:flex;flex-direction:column;gap:6px">${arr<Obj>(value)
        .map((d, i) => {
          const op = (ops.find((o) => o[0] in d) || ["days_since"])[0];
          const many = op === "subtract" || op === "sum_of";
          return `<div class="fb-row"><input class="s2-input" aria-label="New column" placeholder="new column" value="${esc(d.name)}"${set(`${where}.${i}.name`)} /><select class="s2-select" aria-label="How" data-op="${esc(`${where}.${i}`)}">${options(ops, op)}</select><input class="s2-input" ${many ? "" : 'list="fb-columns" '}aria-label="${many ? "Columns, separated by commas" : "Column"}" placeholder="${many ? "column, column" : "column"}" value="${esc(many ? arr(d[op]).join(", ") : d[op])}"${set(`${where}.${i}.${op}`)}${many ? ' data-kind="list"' : ""} />${removeButton(`${where}.${i}`, String(d.name || "column"))}</div>`;
        })
        .join("")}${addButton("add-derive", where, "Add a column")}</div>`,
    );
  }
  if (f.type === "paths" || f.type === "rules") {
    const rules = f.type === "rules";
    const items = arr<{ label?: string; when?: ConditionSpec; condition?: ConditionSpec }>(value);
    return wrap(
      `<div style="display:flex;flex-direction:column;gap:10px">${items
        .map(
          (b, i) =>
            `<div class="s2-well" style="display:flex;flex-direction:column;gap:6px"><div class="fb-row"><input class="s2-input" aria-label="Name" placeholder="Name (optional)" value="${esc(b.label)}"${set(`${where}.${i}.label`)} />${
              items.length > 1 ? removeButton(`${where}.${i}`, b.label || `path ${i + 1}`) : ""
            }</div>${condition(rules ? b.when : b.condition, `${where}.${i}${rules ? ".when" : ".condition"}`, path, rules ? "record" : "run")}</div>`,
        )
        .join("")}${addButton(rules ? "add-rule" : "add-path", where, rules ? "Add a rule" : "Add a path")}</div>`,
    );
  }
  const insert =
    f.type === "value" || f.type === "long"
      ? `<select class="s2-select" data-insert="${id}" aria-label="Insert a value into ${esc(f.label)}" style="font-size:12px;padding:5px 8px">${options(([["", "Insert a value…"]] as Array<[string, string]>).concat(tokens(path)), "")}</select>`
      : "";
  return wrap(
    (f.type === "long"
      ? `<textarea class="s2-textarea" id="${id}" style="font-family:inherit;font-size:13px"${set(where)}>${esc(asText(value))}</textarea>`
      : `<input class="s2-input" id="${id}" value="${esc(asText(value))}"${set(where)} />`) + insert,
    true,
  );
}

const sourceOf = (step: StepNode): unknown => {
  const c = step.config || {};
  return step.type === "app_call" ? (c.args as Obj | undefined)?.rows : c.input;
};
const panelColumns = (step: StepNode): string[] => columnsIn(sourceOf(step));

function drawPanel(): void {
  if (!root || !ed) return;
  const box = root.querySelector<HTMLElement>(".fb-panel");
  if (!box) return;
  if (ed.selected === "start") return drawStart(box);
  const step = ed.selected ? (at(ed.selected) as StepNode | undefined) : null;
  if (!step) {
    box.innerHTML = `<p class="fb-note">Click a step to see ${ed.run ? "its data." : "and change what it does."}</p>`;
    return;
  }
  const path = ed.selected!;
  const k = kindOf(step);
  let html = `<div class="fb-row" style="gap:10px">${glyph(k.icon, k.family)}<div><h3>${esc(ed.run ? nameOf(step) : k.label)}</h3><span class="fb-hint">${esc(k.hint)}</span></div></div>`;
  if (!ed.run) {
    const base = `${path}.config${k.args ? ".args" : ""}`;
    const carried = carrierOf(path);
    const cols = panelColumns(step);
    html +=
      `<div class="s2-field"><label for="fb-stepname">Name</label><input class="s2-input" id="fb-stepname" maxlength="120" placeholder="${esc(k.label)}" value="${esc(step.name)}"${set(`${path}.name`)} /></div>` +
      k.fields
        .filter((f) => !(step.type === "http_request" && f.key === "body" && ["GET", "DELETE"].includes(String(step.config?.method || "GET"))))
        .map((f) => fieldHtml(f, base, step, path))
        .join("") +
      `<datalist id="fb-columns">${cols.map((c) => `<option value="${esc(c)}"></option>`).join("")}</datalist>` +
      (cols.length ? `<span class="fb-hint">Columns in this data: ${esc(cols.join(", "))}</span>` : "") +
      `<details${step.condition ? " open" : ""}><summary class="fb-note" style="cursor:pointer">More settings</summary><div style="display:flex;flex-direction:column;gap:12px;padding-top:10px">` +
      (carried || step.type === "await_approval"
        ? ""
        : `<div class="s2-field"><label>Only run this step when</label>${
            step.condition
              ? `<div class="fb-row"><div style="flex:1">${condition(step.condition, `${path}.condition`, path, "run")}</div>${removeButton(`${path}.condition`, "rule")}</div>`
              : addButton("add-condition", `${path}.condition`, "Add a rule")
          }</div>`) +
      (carried || CONTAINERS.includes(step.type) || step.type === "await_approval"
        ? ""
        : `<div class="s2-field"><label for="fb-onfail">If it fails</label><select class="s2-select" id="fb-onfail"${set(`${path}.on_failure`)}>${options([["halt", "Stop the run"], ["continue", "Carry on without it"]], step.on_failure || "halt")}</select></div>`) +
      `<div class="s2-field"><label for="fb-json">This step as JSON</label><textarea class="s2-textarea" id="fb-json" data-json="${esc(path)}" spellcheck="false" style="min-height:150px">${esc(JSON.stringify(step, null, 2))}</textarea><span class="fb-hint">For anything the form doesn't cover. It is used when you click away.</span></div></div></details>`;
  }
  box.innerHTML = html + resultHtml(step);
}

function drawStart(box: HTMLElement): void {
  if (!ed) return;
  const inputs = arr<string>(ed.def.inputs?.required);
  if (ed.run) {
    box.innerHTML = `<h3>Started by ${esc(ed.run.startedBy)}</h3><p class="fb-note">${esc(when(ed.run.startedAt))}</p>`;
    return;
  }
  box.innerHTML =
    '<div><h3>What it asks for</h3><span class="fb-hint">Filled in each time the workflow runs.</span></div>' +
    inputs
      .map(
        (key) =>
          `<div class="s2-well" style="display:flex;flex-direction:column;gap:8px"><div class="fb-row"><input class="s2-input" aria-label="Question" data-label="${esc(key)}" value="${esc(labelFor(key))}" /><button type="button" class="fb-x" data-act="drop-input" data-key="${esc(key)}" aria-label="Remove ${esc(labelFor(key))}">×</button></div>${dataField(`fb-sample-${key}`, key, "Test data", ed?.sample[key], "data-sample")}</div>`,
      )
      .join("") +
    addButton("add-input", "", "Ask for something else") +
    '<p class="fb-hint">Test uses this data and changes nothing. Test data is saved with the workflow, so use a small sample rather than real records.</p>' +
    suggestionsHtml() +
    (ed.id && data?.signedIn ? triggersAndHistoryHtml(ed.id) : "");
}

function suggestionsHtml(): string {
  const list = ed?.suggestions || [];
  if (!list.length) return "";
  return `<details class="s2-well" style="display:flex;flex-direction:column;gap:8px"><summary style="cursor:pointer;font-size:13px;font-weight:700">Suggestions (${list.length})</summary>${list
    .map((s) => `<div style="font-size:12.5px"><strong>${esc(s.title)}</strong><div class="fb-hint">${esc(s.why)}</div></div>`)
    .join("")}</details>`;
}

function triggersAndHistoryHtml(flowId: string): string {
  const sched = data?.schedules?.[flowId];
  const hook = data?.webhooks?.[flowId];
  const versions = ed?.versions || [];
  const dedupeCount = ed?.dedupeCount;
  const freshSecret = ed?.freshWebhookSecret;
  const endpointUrl = `${window.location.origin}/webhooks/flows/${flowId}`;
  return (
    `<details class="s2-well" style="display:flex;flex-direction:column;gap:8px"${sched?.enabled ? " open" : ""}><summary style="cursor:pointer;font-size:13px;font-weight:700">Schedule${sched?.enabled ? " · On" : ""}</summary>` +
    `<div style="display:flex;flex-direction:column;gap:8px;padding-top:6px">` +
    (sched?.autoPausedReason ? `<span style="color:var(--s2-negative);font-size:12px">${esc(sched.autoPausedReason)}</span>` : "") +
    `<label class="fb-check"><input type="checkbox" id="fb-sched-enabled"${sched?.enabled ? " checked" : ""} /> Run on a schedule</label>` +
    `<div class="s2-field"><label for="fb-sched-cron">Cron (5 fields, min 15 min)</label><input class="s2-input" id="fb-sched-cron" value="${esc(sched?.cron || "0 9 * * 1-5")}" placeholder="0 9 * * 1-5" /></div>` +
    `<div class="s2-field"><label for="fb-sched-tz">Time zone</label><input class="s2-input" id="fb-sched-tz" value="${esc(sched?.timezone || zone())}" /></div>` +
    (sched?.nextRunAt ? `<span class="fb-hint">Next run: ${esc(when(sched.nextRunAt))}</span>` : "") +
    `<button type="button" class="s2-btn secondary sm" data-act="save-schedule" style="align-self:flex-start">Save schedule</button></div></details>` +
    `<details class="s2-well" style="display:flex;flex-direction:column;gap:8px"${hook?.enabled || freshSecret ? " open" : ""}><summary style="cursor:pointer;font-size:13px;font-weight:700">Webhook trigger${hook?.enabled ? " · On" : ""}</summary>` +
    `<div style="display:flex;flex-direction:column;gap:8px;padding-top:6px">` +
    `<span class="fb-hint">POST to this URL with <code>Authorization: Bearer &lt;secret&gt;</code> or <code>X-Webhook-Secret</code>.</span>` +
    `<input class="s2-input" readonly value="${esc(endpointUrl)}" aria-label="Webhook URL" />` +
    (freshSecret ? `<div class="s2-field"><label>New secret (shown once)</label><input class="s2-input" readonly value="${esc(freshSecret)}" aria-label="Webhook secret" /></div>` : hook?.secretPreview ? `<span class="fb-hint">Active secret: ${esc(hook.secretPreview)} · Triggered ${hook.triggerCount} time${hook.triggerCount === 1 ? "" : "s"}</span>` : "") +
    `<div class="fb-row"><button type="button" class="s2-btn secondary sm" data-act="rotate-webhook">${hook?.enabled ? "Rotate secret" : "Enable webhook"}</button>${hook?.enabled ? '<button type="button" class="s2-btn quiet sm" data-act="disable-webhook">Disable</button>' : ""}</div></div></details>` +
    (versions.length
      ? `<details class="s2-well" style="display:flex;flex-direction:column;gap:8px"><summary style="cursor:pointer;font-size:13px;font-weight:700">Version history (${versions.length})</summary><div style="display:flex;flex-direction:column;gap:8px;padding-top:6px">${versions
          .slice(0, 10)
          .map(
            (v, idx) =>
              `<div style="display:flex;gap:8px;align-items:center;font-size:12px"><div style="flex:1;min-width:0"><strong>${esc(v.savedBy)}</strong> · ${esc(when(v.savedAt))}<div class="fb-hint">${esc(v.summary)}</div></div>${idx === 0 ? '<span class="fb-hint">Current</span>' : `<button type="button" class="s2-btn quiet sm" data-act="restore-version" data-id="${esc(v.id)}">Restore</button>`}</div>`,
          )
          .join("")}</div></details>`
      : "") +
    (typeof dedupeCount === "number" && dedupeCount > 0
      ? `<div class="s2-well" style="display:flex;align-items:center;gap:8px;font-size:12.5px"><span style="flex:1">Remembering ${plural(dedupeCount, "record")}</span><button type="button" class="s2-btn quiet sm" data-act="clear-dedupe">Forget</button></div>`
      : "")
  );
}

function dataField(id: string, key: string, label: string, value: unknown, attr: string): string {
  return `<div class="s2-field"><label for="${esc(id)}">${esc(label)}</label><textarea class="s2-textarea" id="${esc(id)}" ${attr}="${esc(key)}" spellcheck="false" style="min-height:130px">${esc(asText(value))}</textarea><label class="s2-btn secondary sm" style="align-self:flex-start;color:var(--s2-ink)">Choose a file<input type="file" class="fb-sr" data-file="${esc(id)}" accept=".csv,.tsv,.txt,.json,.ndjson,.jsonl,text/*,application/json" /></label></div>`;
}

function table(rows: unknown[]): string {
  const cols = [...new Set(rows.slice(0, 50).flatMap((r) => (isObj(r) ? Object.keys(r) : ["value"])))].slice(0, 20);
  return (
    `<div class="s2-table-wrap"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows
      .slice(0, 8)
      .map(
        (r) =>
          `<tr>${cols
            .map((c) => {
              const t = asText(isObj(r) ? r[c] : r);
              return `<td title="${esc(t.slice(0, 300))}">${esc(t.slice(0, 80))}</td>`;
            })
            .join("")}</tr>`,
      )
      .join("")}</tbody></table></div>` + (rows.length > 8 ? `<span class="fb-hint">The first 8 of ${rows.length}</span>` : "")
  );
}

const CHART_PALETTE = ["var(--s2-accent)", "var(--s2-positive)", "var(--fb-violet)", "var(--s2-notice)", "var(--s2-negative)", "var(--s2-ink-muted)"];
const fmtNum = (n: unknown): string => {
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n ?? "");
  return Math.abs(num) >= 1000 ? num.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(Math.round(num * 100) / 100);
};

function chartHtml(chart: ChartSpec): string {
  const points = arr<ChartPoint>(chart.points).filter((p) => isObj(p) && typeof p.value === "number" && Number.isFinite(p.value));
  if (!points.length) {
    return `<div class="fb-chart">${chart.title ? `<div class="fb-chart-title">${esc(chart.title)}</div>` : ""}<span class="fb-note">No numbers to chart.</span></div>`;
  }
  const title = chart.title ? `<div class="fb-chart-title">${esc(chart.title)}</div>` : "";
  const total = Number(chart.total);
  let body = "";
  let note = "";
  if (chart.type === "pie") {
    const sum = points.reduce((s, p) => s + Math.max(0, p.value), 0);
    const hasNeg = points.some((p) => p.value < 0);
    if (sum > 0 && !hasNeg) {
      const cx = 80;
      const cy = 80;
      const r = 64;
      let angle = -Math.PI / 2;
      const slices = points
        .map((p, i) => {
          const frac = p.value / sum;
          const color = CHART_PALETTE[i % CHART_PALETTE.length];
          if (frac >= 0.9999) {
            return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"><title>${esc(`${p.label}: ${fmtNum(p.value)} (100%)`)}</title></circle>`;
          }
          const next = angle + frac * Math.PI * 2;
          const x1 = cx + r * Math.cos(angle);
          const y1 = cy + r * Math.sin(angle);
          const x2 = cx + r * Math.cos(next);
          const y2 = cy + r * Math.sin(next);
          const large = frac > 0.5 ? 1 : 0;
          angle = next;
          return `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${color}" stroke="var(--s2-layer)" stroke-width="1.5"><title>${esc(`${p.label}: ${fmtNum(p.value)} (${Math.round(frac * 100)}%)`)}</title></path>`;
        })
        .join("");
      const legend = `<div class="fb-chart-legend">${points
        .map((p, i) => {
          const pct = Math.round((p.value / sum) * 100);
          return `<div class="fb-chart-legend-row"><span class="fb-chart-swatch" style="background:${CHART_PALETTE[i % CHART_PALETTE.length]}"></span><span class="fb-chart-legend-label" title="${esc(p.label)}">${esc(p.label)}</span><span>${esc(fmtNum(p.value))} (${pct}%)</span></div>`;
        })
        .join("")}</div>`;
      body = `<svg viewBox="0 0 160 160" style="max-width:170px;margin:0 auto" role="img" aria-label="${esc(chart.title || "Pie chart")}">${slices}<circle cx="80" cy="80" r="28" fill="var(--s2-layer)" /></svg>${legend}`;
    } else {
      note = '<span class="fb-hint">Pie charts need positive values only. Showing bars instead.</span>';
    }
  }
  if (chart.type === "line") {
    const w = 340;
    const h = 160;
    const padL = 12;
    const padR = 12;
    const padT = 14;
    const padB = 26;
    const vals = points.map((p) => p.value);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;
    const stepX = points.length > 1 ? (w - padL - padR) / (points.length - 1) : 0;
    const coords = points.map((p, i): [number, number] => [
      points.length > 1 ? padL + i * stepX : w / 2,
      padT + (1 - (p.value - minV) / span) * (h - padT - padB),
    ]);
    const poly = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const dots = coords
      .map(
        ([x, y], i) =>
          `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="var(--s2-accent)"><title>${esc(`${points[i]!.label}: ${fmtNum(points[i]!.value)}`)}</title></circle>`,
      )
      .join("");
    body =
      `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(chart.title || "Line chart")}">` +
      `<line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="var(--s2-border-strong)" stroke-width="1" />` +
      (coords.length > 1 ? `<polyline fill="none" stroke="var(--s2-accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${poly}" />` : "") +
      dots +
      `<text x="${padL}" y="${h - 8}" font-size="10" fill="var(--s2-ink-muted)">${esc(points[0]!.label.slice(0, 18))}</text>` +
      (points.length > 1 ? `<text x="${w - padR}" y="${h - 8}" font-size="10" text-anchor="end" fill="var(--s2-ink-muted)">${esc(points[points.length - 1]!.label.slice(0, 18))}</text>` : "") +
      `</svg><div class="fb-chart-total">Min: ${esc(fmtNum(minV))} · Max: ${esc(fmtNum(maxV))}</div>`;
  }
  if (!body) {
    const rowH = 26;
    const w = 340;
    const labelW = 112;
    const valW = 58;
    const barW = w - labelW - valW - 12;
    const maxAbs = Math.max(...points.map((p) => Math.abs(p.value)), 1);
    const h = points.length * rowH + 6;
    const bars = points
      .map((p, i) => {
        const y = i * rowH + 4;
        const bw = Math.max(2, (Math.abs(p.value) / maxAbs) * barW);
        const fill = p.value < 0 ? "var(--s2-negative)" : CHART_PALETTE[i % CHART_PALETTE.length];
        const shortLabel = p.label.length > 16 ? `${p.label.slice(0, 15)}…` : p.label;
        return (
          `<text x="${labelW - 6}" y="${y + 15}" font-size="11" text-anchor="end" fill="var(--s2-ink)">${esc(shortLabel)}</text>` +
          `<rect x="${labelW}" y="${y + 4}" width="${bw.toFixed(1)}" height="14" rx="4" fill="${fill}"><title>${esc(`${p.label}: ${fmtNum(p.value)}`)}</title></rect>` +
          `<text x="${w - 4}" y="${y + 15}" font-size="11" text-anchor="end" fill="var(--s2-ink-muted)">${esc(fmtNum(p.value))}</text>`
        );
      })
      .join("");
    body = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(chart.title || "Bar chart")}">${bars}</svg>`;
  }
  return `<div class="fb-chart">${title}${note}${body}${Number.isFinite(total) ? `<div class="fb-chart-total">Total: ${esc(fmtNum(total))} (${plural(points.length, "point")})</div>` : ""}</div>`;
}

function resultHtml(step: StepNode): string {
  const o = ed?.overlay;
  const r = o && o.steps[step.id];
  if (o && o.failedStep === step.id) {
    return `<div class="fb-result"><h3>What went wrong</h3><span style="color:var(--s2-negative);font-size:13px">${esc(o.error)}</span></div>`;
  }
  if (!r || o.kind === "columns") return "";
  if (r.status !== "success") {
    return `<div class="fb-result"><h3>Result</h3><span class="fb-note">${esc(r.status === "skipped" ? "Skipped: its rule wasn't true." : r.error)}</span></div>`;
  }
  const out = r.output;
  if (isObj(out) && out.simulated) {
    const wouldSend = isObj(out.would_send) ? out.would_send : {};
    const rows = wouldSend.rows;
    return `<div class="fb-result"><h3>What it would do</h3><span class="fb-hint">A test never does this for real.</span>${
      Array.isArray(rows) ? table(rows) : `<pre class="s2-code">${esc(JSON.stringify(wouldSend, null, 2).slice(0, 4000))}</pre>`
    }</div>`;
  }
  const v = isObj(out) && out.result !== undefined ? out.result : out;
  let html = "";
  if (isObj(v) && isObj(v.chart) && Array.isArray(v.chart.points)) html += chartHtml(v.chart as unknown as ChartSpec);
  if (isObj(v) && v.filename && typeof v.text === "string") {
    html += `<button type="button" class="s2-btn primary" data-act="download" data-id="${esc(step.id)}">Download ${esc(v.filename)}</button><pre class="s2-code">${esc(v.text.replace(/^\uFEFF/, "").slice(0, 1500))}${v.text.length > 1500 ? "\n…" : ""}</pre>`;
  }
  if (isObj(v) && Number(v.problem_count) > 0 && Array.isArray(v.problems)) {
    const count = Number(v.problem_count);
    const problems = v.problems as Array<{ row: number; column: string; value: unknown; wanted: string }>;
    html += `<div class="s2-well" style="background:var(--s2-notice-soft);font-size:12.5px"><strong>${plural(count, "cell")} couldn't be changed and ${count === 1 ? "was" : "were"} left as ${count === 1 ? "it was" : "they were"}</strong><br>${problems
      .slice(0, 6)
      .map(
        (p) =>
          `Record ${esc(p.row)}, ${esc(p.column)}: “${esc(asText(p.value).slice(0, 60))}” isn't a ${
            String(p.wanted).startsWith("date") ? "date in that order" : p.wanted === "number" ? "number" : "yes or no"
          }`,
      )
      .join("<br>")}</div>`;
  }
  for (const n of arr(isObj(v) && v.notes)) html += `<span class="fb-hint">${esc(n)}</span>`;
  const candidates = isObj(v) ? [v, v.rows, v.items, v.groups, v.records, isObj(v.data) ? v.data.records : undefined, v.body] : [v];
  const rows = candidates.find((x): x is unknown[] => Array.isArray(x));
  if (rows && rows.length) html += table(rows);
  else if (rows) html += '<span class="fb-note">No records came through.</span>';
  else if (!html) {
    const preview = typeof v === "string" ? v : isObj(v) && typeof v.text === "string" ? v.text : JSON.stringify(v, null, 2) || "";
    html = `<pre class="s2-code">${esc(preview.slice(0, 4000))}</pre>`;
  }
  return `<div class="fb-result"><h3>Result${o.kind === "test" ? " of the last test" : ""}</h3>${html}</div>`;
}

// -- changing the plan ----------------------------------------------------

function write(path: string, value: unknown): void {
  if (!ed) return;
  const keys = path.split(".");
  let node: Record<string, unknown> = ed.def as unknown as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const k = keys[i]!;
    if (node[k] === undefined || node[k] === null || typeof node[k] !== "object") {
      node[k] = /^\d+$/.test(keys[i + 1]!) ? [] : {};
    }
    node = node[k] as Record<string, unknown>;
  }
  const last = keys[keys.length - 1]!;
  if (value === undefined) {
    if (Array.isArray(node)) node.splice(Number(last), 1);
    else delete node[last];
  } else {
    node[last] = value;
  }
}

function readField(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): unknown {
  if (el instanceof HTMLInputElement && el.type === "checkbox") return el.checked;
  const text = el.value;
  if (el.dataset.kind === "number") return text === "" ? undefined : Number(text);
  if (el.dataset.kind === "scalar") {
    return text === "true" ? true : text === "false" ? false : text.trim() !== "" && String(Number(text)) === text.trim() ? Number(text) : text;
  }
  if (el.dataset.kind === "list") return text.split(",").map((t) => t.trim()).filter(Boolean);
  if (el.dataset.kind === "json") {
    if (!text.trim()) return undefined;
    try {
      const v: unknown = JSON.parse(text);
      el.style.borderColor = "";
      return v;
    } catch {
      el.style.borderColor = "var(--s2-negative)";
      return text;
    }
  }
  return text === "" && el.tagName === "INPUT" ? undefined : text;
}

function findPath(id: string, steps: StepNode[] = ed?.def.steps || [], base = "steps"): string | null {
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    const here = `${base}.${i}`;
    if (!s) continue;
    if (s.id === id) return here;
    const c = s.config || {};
    if ((c.step as StepNode | undefined)?.id === id) return `${here}.config.step`;
    const rules = arr<{ step?: StepNode }>(c.rules);
    for (let r = 0; r < rules.length; r += 1) if (rules[r]!.step?.id === id) return `${here}.config.rules.${r}.step`;
    const branches = arr<{ steps?: StepNode[] }>(c.branches);
    for (let b = 0; b < branches.length; b += 1) {
      const f = findPath(id, arr<StepNode>(branches[b]!.steps), `${here}.config.branches.${b}.steps`);
      if (f) return f;
    }
    const f = findPath(id, arr<StepNode>(c.default_steps), `${here}.config.default_steps`);
    if (f) return f;
  }
  return null;
}

function makeStep(key: string, path: string): StepNode {
  const [binding, method] = key.includes("/") ? key.split("/") : key.includes(".") ? key.split(".") : [null, null];
  const step: StepNode = { id: newId(), name: "", type: method ? "app_call" : key, config: {} };
  if (method) step.config = { binding, method, args: {} };
  const kind = kindOf(step);
  step.name = kind.label;
  const into = (method ? step.config!.args : step.config) as Obj;
  for (const f of kind.fields) if (f.default !== undefined) into[f.key] = clone(f.default);
  if (into.text === "{{ inputs.data }}" && !arr<string>(ed?.def.inputs?.required).includes("data")) into.text = "";
  const source = earlier(path).map(listRef).find(Boolean);
  for (const f of kind.fields) if (f.type === "rows" && f.key !== "from" && source) into[f.key] = `{{ ${source} }}`;
  if (key === "filter") into.condition = { field: "", operator: "exists" };
  if (key === "aggregate") into.measures = [{ name: "how_many", count: true }];
  if (key === "derive") into.fields = [{ name: "", days_since: "" }];
  if (key === "await_approval") into.prompt = source ? `Carry on with {{ ${source.replace(/\.(rows|items|groups)$/, ".count")} }} records?` : "Carry on?";
  if (key === "branch") into.branches = [{ label: "", condition: { field: "", operator: "gt", value: 0 }, steps: [] }];
  if (key === "route") into.rules = [{ label: "", when: { field: "", operator: "eq", value: "" }, step: null }];
  return step;
}

function palette(target: { slot?: string; list?: string; index?: number }): void {
  if (!data || !ed) return;
  const nested = Boolean(target.slot || target.list !== "steps");
  const item = (key: string, label: string, hint: string | undefined, icon: string, family: StepFamily): string =>
    `<button type="button" data-pick="${esc(key)}">${glyph(icon, family)}<span><b>${esc(label)}</b><small>${esc(hint)}</small></span></button>`;
  const groups: Array<[string, string[]]> = PALETTE.map(([name, keys]) => [
    name,
    keys
      .filter((k) => !(nested && CONTAINERS.includes(k)) && !(target.slot && k === "await_approval"))
      .map((key) => {
        const [binding, method] = key.split(".");
        const k = kindOf(method ? { id: "", type: "app_call", config: { binding, method } } : { id: "", type: key, config: {} });
        return item(key, k.label, k.hint, k.icon, k.family);
      }),
  ]);
  for (const g of data.gatekeepers.filter((gk) => gk.binding.startsWith("MCP:"))) {
    groups.push([g.label, g.methods.map((m) => item(`${g.binding}/${m.name}`, m.name, m.hint, "other", m.kind === "write" ? "tell" : "read"))]);
  }
  const dialog = openDialog(
    `<h2 style="margin:0;font-size:17px">Add a step</h2>${groups
      .filter((g) => g[1].length)
      .map(([name, items]) => `<div><div class="fb-group">${esc(name)}</div><div class="fb-pal">${items.join("")}</div></div>`)
      .join("")}`,
    "Add a step",
  );
  dialog.addEventListener("click", (e) => {
    const pick = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-pick]");
    if (!pick || !ed) return;
    dialog.close();
    remember();
    const path = target.slot || `${target.list}.${target.index}`;
    const step = makeStep(pick.dataset.pick!, path);
    if (target.slot) write(target.slot, step);
    else {
      if (!at(target.list!)) write(target.list!, []);
      (at(target.list!) as StepNode[]).splice(target.index!, 0, step);
    }
    ed.overlay = keepColumns();
    select(path);
    changed(true);
  });
}

function openDialog(html: string, label: string): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = "s2-dialog fb";
  dialog.style.cssText = "display:block;margin:auto;color:var(--s2-ink);width:min(680px,94vw)";
  dialog.setAttribute("aria-label", label);
  dialog.innerHTML = `<div style="display:flex;flex-direction:column;gap:14px">${html}</div>`;
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog || (e.target as HTMLElement | null)?.closest("[data-close]")) dialog.close();
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}

const keepColumns = (): OverlayState | null => (ed?.overlay ? { kind: "columns", steps: ed.overlay.steps } : null);

function select(path: string): void {
  if (!ed) return;
  ed.selected = path;
  if (path === "start" || ed.run) return;
  const step = at(path) as StepNode | undefined;
  if (!step) return;
  const carrier = carrierOf(path);
  const source = carrier ? carrier.config?.input : sourceOf(step);
  if (refPath(source) && !columnsIn(source).length && topIndex(path) > 0 && !ed.busy) void test(topIndex(path));
}

async function runDialog(): Promise<void> {
  if (!data?.signedIn) return kit.signIn();
  if (!ed) return;
  if ((ed.dirty || !ed.id) && !(await save())) return;
  const inputs = arr<string>(ed.def.inputs?.required);
  const dialog = openDialog(
    `<h2 style="margin:0;font-size:17px">Run “${esc(ed.def.name)}”</h2>${inputs
      .map((k) => dataField(`fb-run-${k}`, k, labelFor(k), "", "data-run"))
      .join("")}<p class="fb-hint">This runs for real. It still stops and asks you before it changes anything. The data is kept with the run so you can check it, for your last 50 runs.</p><div class="fb-row" style="justify-content:flex-end"><button type="button" class="s2-btn secondary" data-close="1">Cancel</button><button type="button" class="s2-btn primary" data-go="1">Run</button></div>`,
    "Run",
  );
  dialog.addEventListener("change", onFile);
  dialog.addEventListener("click", async (e) => {
    const go = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-go]");
    if (!go || !ed) return;
    go.disabled = true;
    try {
      const values = Object.fromEntries([...dialog.querySelectorAll<HTMLTextAreaElement>("[data-run]")].map((t) => [t.dataset.run!, t.value]));
      const run = await kit.api<RunRecord>(`/api/flows/${ed.id}/run`, "POST", { inputs: values, timezone: zone() });
      dialog.close();
      await openRun(run.id);
    } catch (err) {
      go.disabled = false;
      kit.toast((err as Error).message, true);
    }
  });
}

async function onFile(e: Event): Promise<void> {
  const input = (e.target as HTMLElement | null)?.closest<HTMLInputElement>("[data-file]");
  const file = input && input.files?.[0];
  if (!file || !input) return;
  if (file.size > 1_000_000) {
    kit.toast("That file is over 1 MB. Split it and run it in parts.", true);
    input.value = "";
    return;
  }
  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  if (text.includes("\u0000")) {
    kit.toast("That isn't a text file. Save the spreadsheet as CSV first.", true);
    input.value = "";
    return;
  }
  const box = document.getElementById(input.dataset.file!) as HTMLTextAreaElement | null;
  if (!box) return;
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true }));
  kit.toast(`${file.name} is in`);
}

function download(stepId: string): void {
  const out = ed?.overlay?.steps[stepId]?.output as { result?: { text: string; mime: string; filename: string } } | undefined;
  const file = out?.result;
  if (!file) return;
  const url = URL.createObjectURL(new Blob([file.text], { type: file.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file.filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// -- events ---------------------------------------------------------------

const ACTS: Record<string, (d: DOMStringMap) => unknown> = {
  home: async () => {
    if (ed && ed.mode === "edit" && ed.dirty && ed.undo.length && !ed.leaving) {
      ed.leaving = true;
      kit.toast("Not saved. Press ← again to leave without saving.", true);
      return;
    }
    window.clearTimeout(pollTimer);
    ed = null;
    if (root) root.innerHTML = "";
    await load();
    draw();
  },
  new: () =>
    openEditor(
      {
        id: "new",
        name: "New workflow",
        version: "1",
        inputs: { required: ["data"] },
        ui: { fields: [{ key: "data", label: "Your data", type: "textarea" }] },
        steps: [],
      },
      {},
    ),
  "open-flow": (d) => {
    const f = data?.flows.find((x) => x.id === d.id);
    if (f) openEditor(f.definition, f.sample, f.id);
  },
  "open-gallery": (d) => {
    const g = data?.gallery[Number(d.id)];
    if (g) openEditor(g.definition, g.sample);
  },
  "open-run": (d) => openRun(d.id!),
  "edit-flow": async () => {
    await load();
    const f = data?.flows.find((x) => x.id === ed?.run?.flowId);
    if (f) openEditor(f.definition, f.sample, f.id);
    else kit.toast("That workflow has been deleted.", true);
  },
  "sign-in": () => kit.signIn(),
  test: () => test(),
  save,
  run: runDialog,
  approve: () => decide(true),
  decline: () => decide(false),
  delete: async () => {
    if (!ed) return;
    if (!ed.confirmDelete) {
      ed.confirmDelete = true;
      kit.toast("Press Delete again to remove this workflow and its runs.", true);
      return;
    }
    await kit.api(`/api/flows/${ed.id}`, "DELETE");
    ed = null;
    if (root) root.innerHTML = "";
    await load();
    draw();
  },
  undo: () => {
    if (!ed) return;
    const last = ed.undo.pop();
    if (last) {
      ed.def = last.def;
      ed.selected = last.selected;
      changed(true);
    }
  },
  select: (d) => {
    select(d.path!);
    drawCanvas();
    drawPanel();
  },
  add: (d) => palette(d.slot ? { slot: d.slot } : { list: d.list, index: Number(d.index) }),
  up: (d) => move(d.path!, -1),
  down: (d) => move(d.path!, 1),
  remove: (d) => {
    if (!ed) return;
    if (!inList(d.path!)) return palette({ slot: d.path });
    remember();
    write(d.path!, undefined);
    ed.selected = "start";
    ed.overlay = keepColumns();
    changed(true);
    kit.toast("Step deleted. Undo puts it back.");
  },
  "add-approval": () => {
    if (!ed?.needsApproval) return;
    const path = findPath(ed.needsApproval);
    if (!path) return;
    remember();
    const index = topIndex(path);
    ed.def.steps.splice(index, 0, makeStep("await_approval", `steps.${index}`));
    ed.selected = `steps.${index}`;
    ed.overlay = keepColumns();
    changed(true);
  },
  drop: (d) => {
    remember();
    write(d.path!, undefined);
    changed(true);
  },
  "add-column": (d) => grow(d.base!, { from: "", to: "", type: "keep" }),
  "all-columns": (d) => {
    if (!ed?.selected) return;
    remember();
    const existing = arr<{ from?: string }>(at(d.base!));
    const used = new Set(existing.map((r) => r.from));
    const step = at(ed.selected) as StepNode;
    write(
      d.base!,
      existing.filter((r) => r.from).concat(panelColumns(step).filter((c) => !used.has(c)).map((c) => ({ from: c, to: c, type: "keep" }))),
    );
    changed(true);
  },
  "add-measure": (d) => grow(d.base!, { name: "", sum: "" }),
  "add-derive": (d) => grow(d.base!, { name: "", days_since: "" }),
  "add-path": (d) => grow(d.base!, { label: "", condition: { field: "", operator: "gt", value: 0 }, steps: [] }),
  "add-rule": (d) => grow(d.base!, { label: "", when: { operator: "always" }, step: null }),
  "add-condition": (d) => {
    remember();
    write(d.base!, { field: "", operator: "gt", value: 0 });
    changed(true);
  },
  "add-input": () => {
    if (!ed) return;
    remember();
    const names = arr<string>(ed.def.inputs?.required);
    let n = names.length + 1;
    while (names.includes(`input_${n}`)) n += 1;
    write("inputs.required", names.concat(`input_${n}`));
    write("ui.fields", uiFields().concat({ key: `input_${n}`, label: `Question ${n}`, type: "textarea" }));
    changed(true);
  },
  "drop-input": (d) => {
    if (!ed) return;
    remember();
    write("inputs.required", arr<string>(ed.def.inputs?.required).filter((k) => k !== d.key));
    write("ui.fields", uiFields().filter((f) => f.key !== d.key));
    delete ed.sample[d.key!];
    changed(true);
  },
  download: (d) => download(d.id!),
  "save-schedule": async () => {
    if (!ed?.id) return;
    const enabled = (document.getElementById("fb-sched-enabled") as HTMLInputElement | null)?.checked ?? false;
    const cron = (document.getElementById("fb-sched-cron") as HTMLInputElement | null)?.value ?? "";
    const timezone = (document.getElementById("fb-sched-tz") as HTMLInputElement | null)?.value ?? zone();
    await kit.api(`/api/flows/${ed.id}/schedule`, "PUT", { enabled, cron, timezone, inputs: ed.sample });
    kit.toast(enabled ? "Schedule saved" : "Schedule paused");
    await load();
    drawPanel();
  },
  "rotate-webhook": async () => {
    if (!ed?.id) return;
    const res = await kit.api<{ secret: string }>(`/api/flows/${ed.id}/webhook`, "POST");
    ed.freshWebhookSecret = res.secret;
    kit.toast("Webhook secret generated. Copy it now — it won't be shown again.");
    await load();
    drawPanel();
  },
  "disable-webhook": async () => {
    if (!ed?.id) return;
    await kit.api(`/api/flows/${ed.id}/webhook`, "DELETE");
    ed.freshWebhookSecret = null;
    kit.toast("Webhook disabled");
    await load();
    drawPanel();
  },
  "restore-version": async (d) => {
    if (!ed?.id || !d.id) return;
    const res = await kit.api<{ flow: FlowRecord }>(`/api/flows/${ed.id}/versions/${d.id}/restore`, "POST");
    ed.def = clone(res.flow.definition);
    ed.sample = clone(res.flow.sample);
    ed.dirty = false;
    ed.overlay = null;
    kit.toast("Version restored");
    await load();
    await loadFlowExtras(ed.id);
    draw();
  },
  "clear-dedupe": async () => {
    if (!ed?.id) return;
    const res = await kit.api<{ removed: number }>(`/api/flows/${ed.id}/dedupe`, "DELETE");
    ed.dedupeCount = 0;
    kit.toast(`Forgot ${plural(res.removed, "record")}`);
    drawPanel();
  },
};

function grow(path: string, item: unknown): void {
  remember();
  write(path, arr(at(path)).concat(item));
  changed(true);
}

function move(path: string, by: number): void {
  if (!ed) return;
  remember();
  const list = at(parentOf(path)) as StepNode[];
  const i = Number(keyOf(path));
  const [step] = list.splice(i, 1);
  list.splice(i + by, 0, step!);
  ed.selected = `${parentOf(path)}.${i + by}`;
  ed.overlay = keepColumns();
  changed(true);
}

async function onClick(e: Event): Promise<void> {
  const el = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-act]");
  if (!el || el.disabled) return;
  const fn = ACTS[el.dataset.act!];
  if (!fn) return;
  try {
    await fn(el.dataset);
  } catch (err) {
    kit.toast((err as Error).message, true);
  }
}

let lastEdit: EventTarget | null = null;
function onInput(e: Event): void {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (!ed || ed.run) return;
  const d = el.dataset;
  if (el.classList.contains("fb-name") || d.set || d.op || d.label) {
    if (lastEdit !== el) {
      remember();
      lastEdit = el;
    }
  }
  if (el.classList.contains("fb-name")) {
    ed.def.name = el.value;
    changed(false);
  } else if (d.sample) {
    ed.sample[d.sample] = el.value;
    ed.overlay = null;
    ed.dirty = true;
    drawCanvas();
    drawBar();
  } else if (d.label) {
    const fields = uiFields();
    const f = fields.find((x) => x.key === d.label);
    if (f) f.label = el.value;
    else write("ui.fields", fields.concat({ key: d.label, label: el.value, type: "textarea" }));
    changed(false);
  } else if (d.set) {
    const val = readField(el);
    write(d.set, val === undefined && /\.\d+\.\w+$/.test(d.set) ? "" : val);
    ed.overlay = keepColumns();
    changed(Boolean(d.redraw));
    if (d.redraw && /\.(rows|input)$/.test(d.set)) {
      select(ed.selected!);
      drawPanel();
    }
  }
}

function onChange(e: Event): void {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const d = el.dataset;
  if (d.file) {
    void onFile(e);
    return;
  }
  if (!ed || ed.run) return;
  if (d.insert) {
    const box = document.getElementById(d.insert) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!box) return;
    const start = box.selectionStart ?? box.value.length;
    box.value = box.value.slice(0, start) + el.value + box.value.slice(box.selectionEnd ?? start);
    el.value = "";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  } else if (d.op) {
    const item = at(d.op) as Obj;
    const oldKey = Object.keys(item).find((k) => k !== "name");
    const old = oldKey ? item[oldKey] : undefined;
    const text = Array.isArray(old) ? String(old[0] || "") : typeof old === "string" ? old : "";
    write(d.op, {
      name: item.name,
      [el.value]: el.value === "count" ? true : ["subtract", "sum_of"].includes(el.value) ? (text ? [text] : []) : text,
    });
    changed(true);
  } else if (d.json) {
    try {
      const step: unknown = JSON.parse(el.value);
      if (!isObj(step) || typeof step.type !== "string" || typeof step.id !== "string") {
        throw new Error('A step needs an "id" and a "type".');
      }
      remember();
      write(d.json, step);
      changed(true);
    } catch (err) {
      kit.toast(`That JSON can't be used: ${(err as Error).message}`, true);
    }
  }
}

window.FlowBuilder = {
  async mount(el, tools, target) {
    kit = tools;
    if (root && host === el && root.isConnected) {
      if (!data) return;
      const was = data.signedIn;
      await load().catch(() => {});
      if (target?.runId) {
        return openRun(target.runId).catch((err) => kit.toast((err as Error).message, true));
      }
      if (target?.flowId) {
        const flow = data.flows.find((f) => f.id === target.flowId);
        if (flow) {
          openEditor(flow.definition, flow.sample, flow.id);
          return;
        }
      }
      if (!ed && data.signedIn !== was) draw();
      return;
    }
    host = el;
    root = document.createElement("div");
    root.className = "fb";
    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    el.replaceChildren(root);
    root.innerHTML = '<div class="scroll"><div class="wrap">Loading…</div></div>';
    try {
      await load();
    } catch (err) {
      root.textContent = (err as Error).message;
      return;
    }
    root.innerHTML = "";
    if (target?.runId) {
      return openRun(target.runId).catch((err) => {
        ed = null;
        kit.toast((err as Error).message, true);
        draw();
      });
    }
    if (target?.flowId && data) {
      const flow = data.flows.find((f) => f.id === target.flowId);
      if (flow) {
        openEditor(flow.definition, flow.sample, flow.id);
        return;
      }
    }
    if (ed && ed.run) {
      return openRun(ed.run.id).catch((err) => {
        ed = null;
        kit.toast((err as Error).message, true);
        draw();
      });
    }
    draw();
  },
  unsaved: () => Boolean(ed && ed.mode === "edit" && ed.dirty && ed.undo.length),
};

window.addEventListener("beforeunload", (e) => {
  if (window.FlowBuilder.unsaved()) e.preventDefault();
});
