/**
 * The operations catalog: one row per thing a person can do with a
 * connected app -- "search contacts in HubSpot", "read the rows of a sheet",
 * "create a draft in Gmail" -- and the ONE place three things read from:
 *
 *   - the drafter, which is told each row's path, body shape, output shape
 *     and notes for the apps a company has connected (`operationsDoc`), so
 *     it stops guessing provider paths from training data;
 *   - the describer (`describe-step.ts`), which matches a saved step against
 *     the rows and renders the row's sentence, so the card says "Find
 *     contacts in HubSpot where lifecycle stage is lead" rather than "Read
 *     from HubSpot";
 *   - the drawer's picker, which lists the rows for the step's app so a
 *     person adds "Search contacts" rather than typing a path.
 *
 * Rows come from two places and are merged by id. The bundled rows live in
 * `operations/<provider>.json` (git is their history; `npm run generate`
 * bundles them; `check:operations` proves each one renders). The platform
 * owner edits, disables or adds rows from /admin -> Operations, stored in
 * `provider_operation` (migration 0045): a row there with the same id as a
 * bundled one overrides whichever fields it sets; a row with a new id is
 * the owner's own. Test runs report back into the same table -- how often
 * each operation succeeded, and the last error when it failed -- so when a
 * provider changes an API the owner sees it here first and fixes the row
 * without a deploy.
 *
 * An operation is data, not code. The one piece of code per row is the
 * `filter.style`, chosen from a fixed list below, which knows how to word
 * one provider's query language.
 */

export const OPERATION_INTENTS = ["search", "list", "get", "create", "update", "delete", "send", "upload", "download"] as const;
export type OperationIntent = (typeof OPERATION_INTENTS)[number];

export const FILTER_STYLES = ["quote", "gmail", "drive", "odata", "hubspot", "xero", "graph_search"] as const;
export type FilterStyle = (typeof FILTER_STYLES)[number];

export interface OperationFilter {
  /** Where the filter lives in the step's config: "query.q", "query.$filter", "body.filterGroups". */
  from: string;
  /** How to word it. Default "quote". */
  style?: FilterStyle;
}

/**
 * How a loop of this call may be sent as ONE call (rule 11: behaviour of the
 * provider, in its row). A closed list of styles, each built in code by
 * src/lib/batch-writes.ts, and only where provably the same as the calls it
 * replaces:
 *  - "sheets_values_append": a Sheets values:append. Rows appended by one
 *    call each, to the same range with the same options, are the same rows
 *    appended in one call, in the same order.
 * Microsoft Graph's $batch and HubSpot's batch create are left out: each
 * sub-request of a Graph $batch succeeds or fails on its own (a 200 with
 * failed parts inside) and runs in no guaranteed order, and a HubSpot batch
 * create fails as a whole on one bad record and answers in its own shape --
 * neither is the same as the separate calls, so neither is batched.
 */
export const BATCH_STYLES = ["sheets_values_append"] as const;
export type BatchStyle = (typeof BATCH_STYLES)[number];
export interface OperationBatch {
  style: BatchStyle;
  /** At most this many items' rows in one call. */
  max_items: number;
}

export interface Operation {
  /** Stable id, "<provider>.<snake_case>". The owner's overrides are keyed by it. */
  id: string;
  /** Nango provider key: "hubspot", "google-mail", "microsoft". */
  provider: string;
  intent: OperationIntent;
  /** What kind of thing, in words: "contacts", "one contact", "a draft". May use {path.<name>}. */
  object: string;
  method: string;
  /** The path with {name} placeholders: "/crm/v3/objects/{object}/search". */
  path: string;
  filter?: OperationFilter;
  /** Two config paths that bound a time window, e.g. ["query.timeMin", "query.timeMax"]. */
  window?: [string, string];
  /** Where a page-size limit lives: "query.maxResults", "body.limit". */
  limit?: string;
  /**
   * The sentence on the card. Placeholders: {app} {object} {filter} {window}
   * {limit} {subject} {path.<name>} {query.<key>} {body.<dotted>}. A segment
   * in [square brackets] is dropped when a placeholder inside it is empty.
   */
  sentence: string;
  /** For the drafter: where the answer is, e.g. "body.results[] with properties.<name>; body.total". */
  output: string;
  /** For the drafter: the gotchas, in one or two sentences. */
  notes: string;
  /** A loop of this call may be sent as one call (bundled rows only; the owner's panel doesn't edit it). */
  batch?: OperationBatch;
  /** A complete config the drafter can copy and the drawer can prefill. Must match this row's own method and path. */
  example: Record<string, unknown>;
  /** The provider's own documentation for this call, when known -- shown in the panel and the drawer, never fetched. */
  docs_url?: string;
  /** Nango's tested implementation of this call: a path under operations/reference, bundled into generated-operation-references.ts for the AI editor and the owner. */
  reference?: string;
  /**
   * The call reads (or writes) ONE PERSON'S own account -- their mailbox,
   * calendar, drive, their own chats -- rather than a record the company
   * shares. Through a company connection that person is whoever connected
   * the app, not whoever is asking, so an assistant may read a personal row
   * only for the person who connected it (agent-live.ts `refuseReadPath`).
   * Set in operations/*.json; a path with a `me` segment is personal whether
   * or not it says so (`isPersonalRow`), and a row the owner adds for a
   * provider whose bundled rows are all personal is personal too.
   */
  personal?: boolean;
  enabled: boolean;
  /** "bundled" from operations/*.json; "owner" added from /admin; "bundled+owner" a bundled row with owner edits. */
  source: "bundled" | "owner" | "bundled+owner";
  verified_count: number;
  failure_count: number;
  last_error: string | null;
  last_failed_at: string | null;
}

/** What operations/*.json holds per row: the Operation minus what the app derives. `enabled: false` ships a row switched off (plumbing an importer found) until the owner turns it on. */
export type BundledOperation = Omit<Operation, "enabled" | "source" | "verified_count" | "failure_count" | "last_error" | "last_failed_at"> & { enabled?: boolean };

/** A provider_operation row. Every editable column is nullable so a row can carry only what it overrides (or only counters). */
export interface ProviderOperationRow {
  id: string;
  provider: string;
  intent: string | null;
  object: string | null;
  method: string | null;
  path: string | null;
  filter_json: string | null;
  window_json: string | null;
  limit_from: string | null;
  sentence: string | null;
  output: string | null;
  notes: string | null;
  example_json: string | null;
  docs_url: string | null;
  enabled: number | null;
  verified_count: number;
  failure_count: number;
  last_error: string | null;
  last_failed_at: string | null;
  updated_at: string;
  updated_by: string | null;
}

// -- merging ----------------------------------------------------------------------

function parseJson<T>(text: string | null): T | undefined {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** A path segment that is exactly `me`: through a company connection it names whoever connected the app, not the person asking. */
export function pathHasMeSegment(path: string): boolean {
  return path.split("/").some((segment) => segment.toLowerCase() === "me");
}

/**
 * A SharePoint site that is one person's own OneDrive ("contoso-my.sharepoint.com,..."):
 * read like a personal row, whatever shared row the path fits (H2). Every
 * cloud's spelling counts -- .us (GCC High), .cn, .de, and the "-mil" and
 * "-df" hosts -- so the rule doesn't end at the commercial one (NEW-9).
 */
export function isPersonalSitePath(path: string): boolean {
  return /-my\.sharepoint[.-]/i.test(path);
}

/** Whether a row reads one person's own account (see `Operation.personal`). A `me` segment is personal whatever the row says. */
export function isPersonalRow(op: Pick<Operation, "personal" | "path">): boolean {
  return op.personal === true || pathHasMeSegment(op.path);
}

/**
 * Providers whose every bundled row is personal -- a mailbox, a calendar, a
 * drive: the connection IS one person's account. A row the owner adds for
 * one of these is personal too, because the owner's panel has no switch for
 * it and the safe reading of "a new Gmail call" is "somebody's Gmail".
 */
export function personalProviders(bundled: readonly Pick<BundledOperation, "provider" | "personal" | "path">[]): Set<string> {
  const all = new Map<string, boolean>();
  for (const op of bundled) all.set(op.provider, (all.get(op.provider) ?? true) && isPersonalRow(op));
  return new Set([...all].filter(([, personal]) => personal).map(([provider]) => provider));
}

/** Bundled rows with the owner's rows laid over them: same id overrides the fields it sets; a new id is the owner's own row. */
export function mergeOperations(bundled: BundledOperation[], rows: ProviderOperationRow[]): Operation[] {
  const byId = new Map<string, ProviderOperationRow>(rows.map((r) => [r.id, r]));
  const wholeAccount = personalProviders(bundled);
  const merged: Operation[] = bundled.map((b) => {
    const row = byId.get(b.id);
    byId.delete(b.id);
    if (!row) return { ...b, enabled: b.enabled ?? true, source: "bundled", verified_count: 0, failure_count: 0, last_error: null, last_failed_at: null };
    const edited = [row.intent, row.object, row.method, row.path, row.filter_json, row.window_json, row.limit_from, row.sentence, row.output, row.notes, row.example_json, row.docs_url, row.enabled].some((v) => v !== null);
    return {
      ...b,
      intent: (row.intent as OperationIntent | null) ?? b.intent,
      object: row.object ?? b.object,
      method: row.method ?? b.method,
      path: row.path ?? b.path,
      filter: row.filter_json !== null ? parseJson<OperationFilter>(row.filter_json) : b.filter,
      window: row.window_json !== null ? parseJson<[string, string]>(row.window_json) : b.window,
      limit: row.limit_from ?? b.limit,
      sentence: row.sentence ?? b.sentence,
      output: row.output ?? b.output,
      notes: row.notes ?? b.notes,
      example: row.example_json !== null ? (parseJson<Record<string, unknown>>(row.example_json) ?? b.example) : b.example,
      docs_url: row.docs_url ?? b.docs_url,
      enabled: row.enabled === null ? (b.enabled ?? true) : row.enabled === 1,
      source: edited ? "bundled+owner" : "bundled",
      verified_count: row.verified_count,
      failure_count: row.failure_count,
      last_error: row.last_error,
      last_failed_at: row.last_failed_at,
    };
  });
  for (const row of byId.values()) {
    // An owner-only row has to be whole; a counters-only row for an id no
    // longer bundled is a leftover and is not an operation.
    if (!row.method || !row.path || !row.sentence) continue;
    merged.push({
      id: row.id,
      provider: row.provider,
      intent: (OPERATION_INTENTS as readonly string[]).includes(row.intent ?? "") ? (row.intent as OperationIntent) : "get",
      object: row.object ?? "records",
      method: row.method,
      path: row.path,
      filter: parseJson<OperationFilter>(row.filter_json),
      window: parseJson<[string, string]>(row.window_json),
      limit: row.limit_from ?? undefined,
      sentence: row.sentence,
      output: row.output ?? "",
      notes: row.notes ?? "",
      example: parseJson<Record<string, unknown>>(row.example_json) ?? { method: row.method, path: row.path },
      docs_url: row.docs_url ?? undefined,
      ...(wholeAccount.has(row.provider) || pathHasMeSegment(row.path) ? { personal: true } : {}),
      enabled: row.enabled === null ? true : row.enabled === 1,
      source: "owner",
      verified_count: row.verified_count,
      failure_count: row.failure_count,
      last_error: row.last_error,
      last_failed_at: row.last_failed_at,
    });
  }
  return merged.sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
}

// -- matching ---------------------------------------------------------------------

/** "{name}" matches one path segment; "{name*}" matches across slashes (a OneDrive file path). */
const PLACEHOLDER_RE = /\{([a-zA-Z_][a-zA-Z0-9_]*)(\*)?\}/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "/crm/v3/objects/{object}/search" -> a regex with one named group per placeholder. A step's own "{{ }}" template is one segment. */
export function compilePathPattern(pattern: string): RegExp {
  let source = "^";
  let last = 0;
  for (const m of pattern.matchAll(PLACEHOLDER_RE)) {
    source += escapeRegExp(pattern.slice(last, m.index));
    source += m[2] ? `(?<${m[1]}>.+?)` : `(?<${m[1]}>[^/]+?)`;
    last = (m.index ?? 0) + m[0].length;
  }
  source += escapeRegExp(pattern.slice(last)) + "$";
  return new RegExp(source, "i");
}

/** Literal characters in a pattern -- the more, the more specific the row. */
function literalLength(pattern: string): number {
  return pattern.replace(PLACEHOLDER_RE, "").length;
}

export interface OperationMatch {
  operation: Operation;
  pathValues: Record<string, string>;
}

/**
 * The most specific enabled row whose method and path pattern fit this
 * step. `provider` narrows the rows when known (the connection's Nango
 * provider); without it every provider's rows are tried, which the
 * patterns are distinctive enough to survive.
 */
export function matchOperation(config: Record<string, unknown>, operations: readonly Operation[], provider?: string | null): OperationMatch | null {
  const method = (typeof config.method === "string" ? config.method : "GET").toUpperCase();
  const path = typeof config.path === "string" ? config.path.trim() : "";
  if (!path) return null;
  // Most specific pattern first; between two rows on the same path (Graph's
  // "$filter" list and "$search" of the same /me/messages), the one whose
  // filter the step actually carries.
  const hasFilter = (op: Operation) => (op.filter && getPath(config, op.filter.from) !== undefined ? 1 : 0);
  const candidates = operations
    .filter((op) => op.enabled && op.method.toUpperCase() === method && (!provider || op.provider === provider))
    .sort((a, b) => literalLength(b.path) - literalLength(a.path) || hasFilter(b) - hasFilter(a));
  for (const op of candidates) {
    const m = compilePathPattern(op.path).exec(path);
    if (m) return { operation: op, pathValues: { ...(m.groups ?? {}) } };
  }
  return null;
}

// -- wording ----------------------------------------------------------------------

/** Words for a value inside a sentence: "{{ }}" references become words through `refWords`; anything else is shown as is. */
export type RefWords = (value: string) => string;

function getPath(root: Record<string, unknown>, dotted: string): unknown {
  let node: unknown = root;
  for (const part of dotted.split(".")) {
    if (node && typeof node === "object") node = (node as Record<string, unknown>)[part];
    else return undefined;
  }
  return node;
}

function fieldWords(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
}

const HUBSPOT_OPERATORS: Record<string, string> = {
  EQ: "is",
  NEQ: "is not",
  LT: "is less than",
  LTE: "is at most",
  GT: "is more than",
  GTE: "is at least",
  BETWEEN: "is between",
  IN: "is one of",
  NOT_IN: "is not one of",
  HAS_PROPERTY: "is set",
  NOT_HAS_PROPERTY: "is not set",
  CONTAINS_TOKEN: "contains",
  NOT_CONTAINS_TOKEN: "does not contain",
};

/** Drive's query language: `modifiedTime > '{{ now-7 }}' and trashed = false` -> "changed since 7 days ago". */
function driveWords(q: string, words: RefWords): string {
  const clauses = q
    .split(/\s+and\s+/i)
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      let m: RegExpExecArray | null;
      if (/^trashed\s*=\s*false$/i.test(c)) return null;
      if ((m = /^name\s*=\s*'([^']*)'$/i.exec(c))) return `named "${words(m[1])}"`;
      if ((m = /^name\s+contains\s+'([^']*)'$/i.exec(c))) return `whose name contains "${words(m[1])}"`;
      if ((m = /^fullText\s+contains\s+'([^']*)'$/i.exec(c))) return `containing "${words(m[1])}"`;
      if ((m = /^mimeType\s*=\s*'application\/vnd\.google-apps\.(\w+)'$/i.exec(c))) return `that are ${m[1]}s`;
      if ((m = /^mimeType\s*=\s*'([^']*)'$/i.exec(c))) return `of type ${m[1]}`;
      if ((m = /^modifiedTime\s*>=?\s*'([^']*)'$/i.exec(c))) return `changed since ${words(m[1])}`;
      if ((m = /^createdTime\s*>=?\s*'([^']*)'$/i.exec(c))) return `created since ${words(m[1])}`;
      if ((m = /^'([^']*)'\s+in\s+parents$/i.exec(c))) return `in the folder ${words(m[1])}`;
      if ((m = /^'([^']*)'\s+in\s+owners$/i.exec(c))) return `owned by ${words(m[1])}`;
      if (/^sharedWithMe(\s*=\s*true)?$/i.test(c)) return "shared with you";
      return `where ${words(c)}`;
    })
    .filter((c): c is string => c !== null);
  return clauses.join(", ");
}

/** OData / MYOB / Graph $filter: `Status eq 'Open' and BalanceDueAmount gt 0` -> "status is Open and balance due amount is more than 0". */
function odataWords(filter: string, words: RefWords): string {
  const ops: Record<string, string> = { eq: "is", ne: "is not", gt: "is more than", ge: "is at least", lt: "is less than", le: "is at most" };
  return filter
    .split(/\s+(and|or)\s+/i)
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === "and" || lower === "or") return lower;
      const m = /^(\S+)\s+(eq|ne|gt|ge|lt|le)\s+(.+)$/i.exec(part.trim());
      if (!m) return words(part.trim());
      const value = m[3].replace(/^datetime'|^'|'$/g, "");
      return `${fieldWords(m[1].split("/").pop() ?? m[1])} ${ops[m[2].toLowerCase()]} ${words(value)}`;
    })
    .join(" ");
}

/** HubSpot's search body: filterGroups[].filters[] {propertyName, operator, value|values}. Groups are OR, filters inside a group are AND. */
function hubspotWords(groups: unknown, words: RefWords): string {
  if (!Array.isArray(groups)) return "";
  const groupWords = groups
    .map((g) => {
      const filters = g && typeof g === "object" ? (g as { filters?: unknown }).filters : null;
      if (!Array.isArray(filters)) return "";
      return filters
        .map((f) => {
          const r = (f && typeof f === "object" ? f : {}) as { propertyName?: unknown; operator?: unknown; value?: unknown; values?: unknown; highValue?: unknown };
          const name = typeof r.propertyName === "string" ? fieldWords(r.propertyName.replace(/^hs_/, "")) : "a field";
          const op = typeof r.operator === "string" ? HUBSPOT_OPERATORS[r.operator] ?? r.operator.toLowerCase() : "is";
          if (r.operator === "HAS_PROPERTY" || r.operator === "NOT_HAS_PROPERTY") return `${name} ${op}`;
          if (r.operator === "BETWEEN") return `${name} is between ${words(String(r.value ?? ""))} and ${words(String(r.highValue ?? ""))}`;
          const value = Array.isArray(r.values) ? r.values.map((v) => words(String(v))).join(", ") : words(String(r.value ?? ""));
          return `${name} ${op} ${value}`;
        })
        .join(" and ");
    })
    .filter(Boolean);
  return groupWords.join(", or ");
}

/** Xero's where clause: `Status=="AUTHORISED" && Type=="ACCREC"` -> "status is AUTHORISED and type is ACCREC". */
function xeroWords(where: string, words: RefWords): string {
  return where
    .split(/\s*(&&|\|\|)\s*/)
    .map((part) => {
      if (part === "&&") return "and";
      if (part === "||") return "or";
      const m = /^(\S+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(part.trim());
      if (!m) return words(part.trim());
      const ops: Record<string, string> = { "==": "is", "!=": "is not", ">": "is more than", ">=": "is at least", "<": "is less than", "<=": "is at most" };
      return `${fieldWords(m[1].replace(/\.ToString\(\)$/, ""))} ${ops[m[2]]} ${words(m[3].replace(/^"|"$/g, "").replace(/^DateTime\((.*)\)$/, "$1"))}`;
    })
    .join(" ");
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** "contacts" -> "contact", "companies" -> "company", "notes" -> "note". Only for a path segment the sentence asks to singularise. */
function singular(word: string): string {
  if (/ies$/.test(word)) return word.replace(/ies$/, "y");
  if (/(ss|us)$/.test(word)) return word;
  if (/s$/.test(word)) return word.slice(0, -1);
  return word;
}

function filterWords(op: Operation, config: Record<string, unknown>, words: RefWords): string {
  if (!op.filter) return "";
  const raw = getPath(config, op.filter.from);
  const style = op.filter.style ?? "quote";
  if (style === "hubspot") return hubspotWords(raw, words);
  if (typeof raw !== "string" || !raw.trim()) return "";
  if (style === "drive") return driveWords(raw, words);
  if (style === "odata") return odataWords(raw, words);
  if (style === "xero") return xeroWords(raw, words);
  if (style === "gmail" || style === "graph_search") return `"${words(raw.replace(/^"|"$/g, ""))}"`;
  return `"${words(raw)}"`;
}

function windowWords(op: Operation, config: Record<string, unknown>, words: RefWords): string {
  if (!op.window) return "";
  const from = getPath(config, op.window[0]);
  const to = getPath(config, op.window[1]);
  const f = typeof from === "string" && from.trim() ? words(from) : "";
  const t = typeof to === "string" && to.trim() ? words(to) : "";
  if (f && t) return `between ${f} and ${t}`;
  if (f) return `since ${f}`;
  if (t) return `until ${t}`;
  return "";
}

function limitWords(op: Operation, config: Record<string, unknown>): string {
  if (!op.limit) return "";
  const value = getPath(config, op.limit);
  return typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value)) ? String(value) : "";
}

/** The first {"$mime": {...}} inside a body, or null. */
export function findMime(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findMime(item);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.$mime && typeof record.$mime === "object") return record.$mime as Record<string, unknown>;
  for (const item of Object.values(record)) {
    const found = findMime(item);
    if (found) return found;
  }
  return null;
}

/**
 * Fills a row's sentence for one step. Unknown placeholders render empty, so
 * an optional segment around them disappears rather than leaking braces;
 * `check:operations` proves every bundled row renders cleanly for its own
 * example.
 */
export function renderSentence(match: OperationMatch, config: Record<string, unknown>, app: string, words: RefWords): string {
  const { operation: op, pathValues } = match;
  const mime = findMime(config.body);
  const subject = mime && typeof mime.subject === "string" ? words(mime.subject) : "";
  const values: Record<string, string> = {
    app,
    filter: filterWords(op, config, words),
    window: windowWords(op, config, words),
    limit: limitWords(op, config),
    subject,
  };
  const lookup = (rawKey: string): string => {
    // "{path.object:one}" -- the singular of a plural path segment.
    const [key, modifier] = rawKey.split(":");
    const value = ((): string => {
      if (key in values) return values[key];
      if (key.startsWith("path.")) {
        const v = pathValues[key.slice(5)];
        return v ? words(safeDecode(v)) : "";
      }
      if (key.startsWith("query.") || key.startsWith("body.")) {
        const v = getPath(config, key);
        if (v === undefined || v === null || v === "") return "";
        if (typeof v === "string") return words(v);
        if (Array.isArray(v)) return v.map((x) => words(String(x))).join(", ");
        if (typeof v === "object") {
          // A "properties" object on an update: "lead status to In progress".
          return Object.entries(v as Record<string, unknown>)
            .map(([k, val]) => `${fieldWords(k.replace(/^hs_/, ""))} to ${typeof val === "string" ? words(val) : JSON.stringify(val)}`)
            .join(", ");
        }
        return String(v);
      }
      return "";
    })();
    return modifier === "one" ? singular(value) : value;
  };
  const KEY_RE = /\{([a-zA-Z0-9_.$]+(?::[a-z]+)?)\}/g;
  // {object} may itself carry placeholders ("{path.object}").
  values.object = op.object.replace(KEY_RE, (_, k: string) => (k === "object" ? "" : lookup(k))).trim();
  const fill = (text: string) => text.replace(KEY_RE, (_, k: string) => lookup(k));
  // Optional segments first: drop the whole [..] when any placeholder inside is empty.
  const withOptionals = op.sentence.replace(/\[([^\]]*)\]/g, (_, inner: string) => {
    const keys = [...inner.matchAll(KEY_RE)].map((m) => m[1]);
    return keys.every((k) => lookup(k) !== "") ? fill(inner) : "";
  });
  return fill(withOptionals).replace(/\s+/g, " ").replace(/\s+([,.])/g, "$1").trim();
}

// -- for the drafter ----------------------------------------------------------------

/**
 * The rows for a company's connected providers, as facts the drafter is
 * told. Compact: the model needs the shape, not prose. Rows the owner has
 * disabled are left out, which is how a broken call is taken away from the
 * drafter the moment it breaks.
 */
export function operationsDoc(operations: readonly Operation[], providers: readonly string[], appNames: Record<string, string> = {}): string {
  const wanted = new Set(providers);
  const rows = operations.filter((op) => op.enabled && wanted.has(op.provider));
  if (rows.length === 0) return "";
  const lines = rows.map((op) => {
    const app = appNames[op.provider] ?? op.provider;
    const notes = op.notes ? ` ${op.notes}` : "";
    const output = op.output ? ` Output: ${op.output}.` : "";
    return `- [${op.provider}] ${op.intent} ${op.object.replace(/\{[^}]*\}/g, "").trim() || "records"} in ${app}: ${op.method} ${op.path} -- e.g. ${JSON.stringify(op.example)}.${output}${notes}`;
  });
  return `\n\nKNOWN OPERATIONS for the connected apps -- these exact method/path/query/body shapes are how each app is read or changed. Use them, with the placeholders in {braces} filled in, in preference to anything you remember about the provider; a call not listed here is a guess and should be avoided when a listed one does the job:\n${lines.join("\n")}`;
}

/** A row checked the way the check and the admin form check it: the sentence reads, the example fits the pattern, the id is well-formed. */
export function validateOperation(op: Pick<Operation, "id" | "provider" | "intent" | "method" | "path" | "sentence" | "example" | "filter" | "object">): string | null {
  if (!/^[a-z0-9-]+\.[a-z0-9_]+$/.test(op.id)) return `id "${op.id}" must look like "<provider>.<snake_case_name>"`;
  if (!op.id.startsWith(`${op.provider}.`)) return `id "${op.id}" must start with its provider "${op.provider}."`;
  if (!(OPERATION_INTENTS as readonly string[]).includes(op.intent)) return `intent "${op.intent}" must be one of ${OPERATION_INTENTS.join(", ")}`;
  if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(op.method)) return `method "${op.method}" isn't an HTTP method`;
  if (!op.path.startsWith("/") || /[\s?#]/.test(op.path)) return `path "${op.path}" must start with "/" and carry no query string`;
  if (!op.sentence.includes("{app}")) return `the sentence must name the app with {app}`;
  if (op.filter && op.filter.style && !(FILTER_STYLES as readonly string[]).includes(op.filter.style)) return `filter style "${op.filter.style}" must be one of ${FILTER_STYLES.join(", ")}`;
  const example = op.example ?? {};
  const exampleMethod = (typeof example.method === "string" ? example.method : "GET").toUpperCase();
  if (exampleMethod !== op.method.toUpperCase()) return `the example's method (${exampleMethod}) must be the row's (${op.method})`;
  if (typeof example.path !== "string" || !compilePathPattern(op.path).test(example.path)) return `the example's path must fit the pattern "${op.path}"`;
  return null;
}

// -- storage ------------------------------------------------------------------------

export const OPERATION_EDITABLE_FIELDS = ["intent", "object", "method", "path", "filter", "window", "limit", "sentence", "output", "notes", "example", "docs_url", "enabled"] as const;
export type OperationEditableField = (typeof OPERATION_EDITABLE_FIELDS)[number];

/** What the owner may send for a row: any subset of the editable fields. `null` clears an override back to the bundled value. */
export type OperationEdit = Partial<{
  intent: OperationIntent | null;
  object: string | null;
  method: string | null;
  path: string | null;
  filter: OperationFilter | null;
  window: [string, string] | null;
  limit: string | null;
  sentence: string | null;
  output: string | null;
  notes: string | null;
  example: Record<string, unknown> | null;
  docs_url: string | null;
  enabled: boolean | null;
}>;

export async function listOperationRows(db: D1Database): Promise<ProviderOperationRow[]> {
  const { results } = await db.prepare(`select * from "provider_operation" order by "provider", "id"`).all<ProviderOperationRow>();
  return results ?? [];
}

/** The catalog as the app should read it: bundled rows with the owner's layer over them. */
export async function listOperations(db: D1Database, bundled: BundledOperation[]): Promise<Operation[]> {
  return mergeOperations(bundled, await listOperationRows(db));
}

/**
 * Writes the owner's edit for one id. Only the fields present in `edit` are
 * touched: a value sets the override, `null` clears it (the bundled value
 * shows through again), an absent field is left as it was. Counters are
 * never touched here.
 */
export async function upsertOperationEdit(db: D1Database, id: string, provider: string, edit: OperationEdit, updatedBy: string | null): Promise<void> {
  const now = new Date().toISOString();
  const columns: Record<string, string | number | null> = {};
  if ("intent" in edit) columns.intent = edit.intent ?? null;
  if ("object" in edit) columns.object = edit.object ?? null;
  if ("method" in edit) columns.method = edit.method ? edit.method.toUpperCase() : null;
  if ("path" in edit) columns.path = edit.path ?? null;
  if ("filter" in edit) columns.filter_json = edit.filter ? JSON.stringify(edit.filter) : null;
  if ("window" in edit) columns.window_json = edit.window ? JSON.stringify(edit.window) : null;
  if ("limit" in edit) columns.limit_from = edit.limit ?? null;
  if ("sentence" in edit) columns.sentence = edit.sentence ?? null;
  if ("output" in edit) columns.output = edit.output ?? null;
  if ("notes" in edit) columns.notes = edit.notes ?? null;
  if ("example" in edit) columns.example_json = edit.example ? JSON.stringify(edit.example) : null;
  if ("docs_url" in edit) columns.docs_url = edit.docs_url ?? null;
  if ("enabled" in edit) columns.enabled = edit.enabled === null || edit.enabled === undefined ? null : edit.enabled ? 1 : 0;
  const names = Object.keys(columns);
  const insertCols = ["id", "provider", ...names, "updated_at", "updated_by"];
  const updates = [...names.map((n) => `"${n}" = excluded."${n}"`), `"updated_at" = excluded."updated_at"`, `"updated_by" = excluded."updated_by"`];
  await db
    .prepare(
      `insert into "provider_operation" (${insertCols.map((c) => `"${c}"`).join(", ")}) values (${insertCols.map(() => "?").join(", ")})
       on conflict("id") do update set ${updates.join(", ")}`,
    )
    .bind(id, provider, ...names.map((n) => columns[n]), now, updatedBy)
    .run();
}

/** Removes the owner's row: a bundled id goes back to exactly what ships; an owner-only id ceases to exist. Counters go with it. */
export async function deleteOperationRow(db: D1Database, id: string): Promise<void> {
  await db.prepare(`delete from "provider_operation" where "id" = ?`).bind(id).run();
}

/** A test run went through this operation for real and the provider answered. */
export async function recordOperationSuccess(db: D1Database, id: string, provider: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `insert into "provider_operation" ("id", "provider", "verified_count", "updated_at") values (?, ?, 1, ?)
       on conflict("id") do update set "verified_count" = "provider_operation"."verified_count" + 1`,
    )
    .bind(id, provider, now)
    .run();
}

/** A step matching this operation failed in a test run. The error is the engine's, already stripped of hosts; kept short. */
export async function recordOperationFailure(db: D1Database, id: string, provider: string, error: string): Promise<void> {
  const now = new Date().toISOString();
  const short = error.length > 300 ? `${error.slice(0, 297)}...` : error;
  await db
    .prepare(
      `insert into "provider_operation" ("id", "provider", "failure_count", "last_error", "last_failed_at", "updated_at") values (?, ?, 1, ?, ?, ?)
       on conflict("id") do update set "failure_count" = "provider_operation"."failure_count" + 1, "last_error" = excluded."last_error", "last_failed_at" = excluded."last_failed_at"`,
    )
    .bind(id, provider, short, now, now)
    .run();
}

/** Every connected-app step in a definition, with its path through the plan -- for attributing a test run's outcome to operations. */
export function proxyStepsIn(definition: unknown): { id: string; config: Record<string, unknown> }[] {
  const found: { id: string; config: Record<string, unknown> }[] = [];
  const walk = (steps: unknown) => {
    if (!Array.isArray(steps)) return;
    for (const step of steps) {
      if (!step || typeof step !== "object") continue;
      const s = step as Record<string, unknown>;
      const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
      if (s.type === "nango_proxy" && typeof s.id === "string") found.push({ id: s.id, config });
      walk(config.step ? [config.step] : []);
      if (Array.isArray(config.rules)) walk(config.rules.map((r) => (r && typeof r === "object" ? (r as Record<string, unknown>).step : null)));
      if (Array.isArray(config.branches)) for (const b of config.branches) walk(b && typeof b === "object" ? (b as Record<string, unknown>).steps : null);
      walk(config.default_steps);
    }
  };
  walk((definition as { steps?: unknown } | null)?.steps);
  return found;
}

/** Parses the owner's edit body from /admin. Only the fields present are an edit; `null` clears an override. Returns the edit or a sentence. */
export function readOperationEdit(body: Record<string, unknown>): { edit: OperationEdit } | { error: string } {
  const edit: OperationEdit = {};
  const text = (key: string, max: number): string | null | undefined => {
    if (!(key in body)) return undefined;
    const v = body[key];
    if (v === null || v === "") return null;
    if (typeof v !== "string") return undefined;
    return v.length > max ? v.slice(0, max) : v;
  };
  const intent = text("intent", 20);
  if (intent !== undefined) {
    if (intent !== null && !(OPERATION_INTENTS as readonly string[]).includes(intent)) return { error: `intent must be one of ${OPERATION_INTENTS.join(", ")}.` };
    edit.intent = intent as OperationIntent | null;
  }
  for (const [key, max] of [["object", 120], ["method", 10], ["path", 500], ["sentence", 300], ["output", 500], ["notes", 2000], ["limit", 80], ["docs_url", 500]] as const) {
    const v = text(key, max);
    if (v !== undefined) (edit as Record<string, unknown>)[key] = v;
  }
  if (typeof edit.docs_url === "string" && !/^https:\/\/[^\s"'<>]+$/.test(edit.docs_url)) return { error: "docs_url must be an https link." };
  if ("filter" in body) {
    const f = body.filter;
    if (f === null) edit.filter = null;
    else if (f && typeof f === "object" && typeof (f as { from?: unknown }).from === "string") {
      const style = (f as { style?: unknown }).style;
      if (style !== undefined && !(FILTER_STYLES as readonly string[]).includes(String(style))) return { error: `filter.style must be one of ${FILTER_STYLES.join(", ")}.` };
      edit.filter = { from: (f as { from: string }).from, ...(style ? { style: style as FilterStyle } : {}) };
    } else return { error: 'filter must be { "from": "query.q", "style": "gmail" } or null.' };
  }
  if ("window" in body) {
    const w = body.window;
    if (w === null) edit.window = null;
    else if (Array.isArray(w) && w.length === 2 && w.every((x) => typeof x === "string")) edit.window = [w[0] as string, w[1] as string];
    else return { error: 'window must be two config paths, e.g. ["query.timeMin", "query.timeMax"], or null.' };
  }
  if ("example" in body) {
    const e = body.example;
    if (e === null) edit.example = null;
    else if (e && typeof e === "object" && !Array.isArray(e)) edit.example = e as Record<string, unknown>;
    else return { error: "example must be a config object with method and path, or null." };
  }
  if ("enabled" in body) {
    if (body.enabled === null) edit.enabled = null;
    else if (typeof body.enabled === "boolean") edit.enabled = body.enabled;
    else return { error: "enabled must be true, false or null." };
  }
  return { edit };
}

/**
 * The reference implementation for a prompt: the whole file when it fits,
 * else its head, with a line saying so. Shown to the model that edits or
 * repairs ONE step, never to the drafter of a whole plan -- one file is a
 * few thousand characters, and a plan can touch ten calls.
 */
export function referenceForPrompt(reference: { file: string; source: string }, maxChars = 12000): string {
  const source = reference.source.length > maxChars ? `${reference.source.slice(0, maxChars)}\n// ... (cut here; the request shape above is the part that matters)` : reference.source;
  return `\n\nA TESTED IMPLEMENTATION OF THIS CALL (${reference.file}) -- TypeScript that has run against real accounts. Copy the REQUEST SHAPE it builds (method, path, query, body, headers) into the step's config; do not copy code, this plan has no code in it. "input.<name>" there is a "{{ }}" reference here.\n\`\`\`ts\n${source}\n\`\`\``;
}

/**
 * What each connected app can broadly do, in a few lines.
 *
 * The assistant used to be handed the whole catalog -- every row, with its
 * method, path, example body and notes. For two connected apps that was 48
 * rows and about 8,900 tokens, and it showed: an assistant's input went from
 * 1,600 tokens to 11,900 the day it landed, and a turn went from roughly 20
 * seconds to 90. In a chat that is the difference between an answer and a
 * person asking again because they think it did not hear them -- and since
 * turns for one conversation run in order, the second question then waits
 * behind the first.
 *
 * It was the wrong document for this reader. An assistant decides and
 * describes; a step it proposes becomes a BRIEF that the drafter turns into
 * real steps (newPlanFromStepUrl), and the drafter has the full catalog. So
 * the assistant needs to know what an app can do -- enough to say "Teams can
 * read your calendar" instead of inventing that it cannot -- not the exact
 * request shape of every call.
 *
 * One line per app, the distinct things it can do, deduplicated. The precise
 * shapes stay with the two readers that write requests: the drafter, and the
 * single-step editor (rule 11).
 */
export function capabilitiesDoc(operations: readonly Operation[], providers: readonly string[], appNames: Record<string, string> = {}): string {
  const wanted = new Set(providers);
  const byProvider = new Map<string, Set<string>>();
  for (const op of operations) {
    if (!op.enabled || !wanted.has(op.provider)) continue;
    // Placeholders come out of the object ("one {chatId}" -> "one"), and what
    // is left is sometimes an article with nothing after it. "get one" tells
    // a reader nothing, so it is dropped rather than listed.
    const object = op.object.replace(/\{[^}]*\}/g, "").replace(/\s+/g, " ").trim();
    if (!object || /^(a|an|one|several|the)$/i.test(object)) continue;
    const set = byProvider.get(op.provider) ?? new Set<string>();
    set.add(`${op.intent} ${object}`);
    byProvider.set(op.provider, set);
  }
  if (byProvider.size === 0) return "";
  const lines = [...byProvider.entries()].map(([provider, things]) => {
    const app = appNames[provider] ?? provider;
    return `- ${app} ("${provider}"): ${[...things].sort().join("; ")}.`;
  });
  return `\n\nWHAT EACH CONNECTED APP CAN DO, as plans already know how to call it. Use this to judge whether something is possible before saying it is not; the exact request shape is the drafter's job, not yours, so describe what should happen rather than writing the call:\n${lines.join("\n")}`;
}
