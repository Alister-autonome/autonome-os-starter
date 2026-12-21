/**
 * A loop of single writes sent as one call, where the app supports it and it
 * is provably the same (rule 4, "batched writes"; rule 11, the row's
 * `batch`). The engine (src/engine/run.ts) asks here, for a for_each whose
 * carried step is a connected-app write: is the call one a catalog row says
 * may be batched, and does every item's RESOLVED call differ only in the part
 * the style joins? If so, the items' parts are joined, in item order, into
 * chunks of the row's `max_items`, one call per chunk. Anything else -- a
 * different range, spreadsheet, connection, query, header or other body key
 * on any item -- is not batched, and each item makes its own call as before.
 *
 * Pure and dependency-light (the bundled rows only, src/lib/generated-batch-
 * operations.ts): the engine bundles it.
 */
import { BUNDLED_BATCH_ROWS } from "./generated-batch-operations";
import { BATCH_STYLES, compilePathPattern, type OperationBatch } from "./provider-operations";

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null;
}

/** JSON with keys sorted, so two configs that differ only in key order compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const o = obj(value);
  if (o) return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

/** The catalog's batch rule for a resolved connected-app call, by its method and path: null when none applies. */
export function batchRuleFor(config: unknown, switchedOff: ReadonlySet<string> = new Set()): OperationBatch | null {
  const c = obj(config);
  if (!c) return null;
  const method = (typeof c.method === "string" ? c.method : "GET").trim().toUpperCase();
  const path = typeof c.path === "string" ? c.path.trim() : "";
  if (!path || method === "GET" || method === "HEAD") return null;
  for (const row of BUNDLED_BATCH_ROWS) {
    // A row the platform owner switched off in /admin -> Operations isn't batched either.
    if (switchedOff.has(row.id) || row.method !== method || !(BATCH_STYLES as readonly string[]).includes(row.batch.style)) continue;
    if (compilePathPattern(row.path).test(path)) return row.batch;
  }
  return null;
}

/**
 * The batchable rows the platform owner switched off in /admin -> Operations
 * (provider_operation.enabled = 0): their call is never batched. Read for
 * the engine's definition answer; an unreadable table is "none switched off"
 * only for rows that ship on, as the catalog itself reads it.
 */
export async function batchRowsSwitchedOff(db: D1Database): Promise<string[]> {
  const ids = BUNDLED_BATCH_ROWS.map((r) => r.id);
  if (!ids.length) return [];
  try {
    const { results } = await db.prepare(`select "id" from "provider_operation" where "enabled" = 0 and "id" in (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: string }>();
    return (results ?? []).map((r) => r.id);
  } catch {
    return [];
  }
}

/** The part of one item's resolved call that the style joins: Sheets' `body.values`, a list of rows (each a list). Null when it isn't that shape. */
function batchedPart(style: OperationBatch["style"], config: Obj): unknown[] | null {
  if (style === "sheets_values_append") {
    const body = obj(config.body);
    const values = body?.values;
    if (!Array.isArray(values) || !values.length || !values.every((row) => Array.isArray(row))) return null;
    return values;
  }
  return null;
}

/** One item's call with the joined part taken out: what must be identical across the items. */
function withoutBatchedPart(style: OperationBatch["style"], config: Obj): string {
  if (style === "sheets_values_append") {
    const body = { ...(obj(config.body) ?? {}) };
    delete body.values;
    return canonical({ ...config, method: String(config.method ?? "GET").toUpperCase(), body });
  }
  return canonical(config);
}

export interface BatchPlan {
  rule: OperationBatch;
  /** Each item's part, in item order (the same order as the configs given). */
  parts: unknown[][];
}

/**
 * Whether these resolved calls (one per item that will be written, in item
 * order) can be sent as one call per chunk: the same batch rule, every call
 * identical once the joined part is taken out, and that part the right shape
 * on every item. At least two items, or there is nothing to gain.
 */
export function planBatch(configs: readonly unknown[], switchedOff: ReadonlySet<string> = new Set()): BatchPlan | null {
  if (configs.length < 2) return null;
  const first = obj(configs[0]);
  const rule = batchRuleFor(first, switchedOff);
  if (!first || !rule) return null;
  const shape = withoutBatchedPart(rule.style, first);
  const parts: unknown[][] = [];
  for (const raw of configs) {
    const c = obj(raw);
    if (!c) return null;
    const part = batchedPart(rule.style, c);
    if (!part || withoutBatchedPart(rule.style, c) !== shape) return null;
    parts.push(part);
  }
  return { rule, parts };
}

/** The one call for a chunk of items: the first item's call with every item's part joined in order. */
export function batchedConfig(rule: OperationBatch, firstConfig: unknown, parts: readonly unknown[][]): Obj {
  const c = obj(firstConfig) ?? {};
  if (rule.style === "sheets_values_append") {
    return { ...c, body: { ...(obj(c.body) ?? {}), values: parts.flat() } };
  }
  return c;
}

/** Splits the item indices into chunks of at most the rule's max_items, in order. */
export function chunksOf<T>(items: readonly T[], rule: OperationBatch): T[][] {
  const size = Math.max(2, rule.max_items);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** How many calls these parts make: max_items a call, and a new call before one would pass `maxChars` of rows (the engine claims and sends the same way). */
export function chunkCount(parts: readonly unknown[][], rule: OperationBatch, maxChars: number): number {
  let calls = 0;
  let inCall = 0;
  let chars = 0;
  for (const part of parts) {
    const size = JSON.stringify(part).length;
    if (inCall === 0 || inCall >= rule.max_items || chars + size > maxChars) {
      calls += 1;
      inCall = 0;
      chars = 0;
    }
    inCall += 1;
    chars += size;
  }
  return calls;
}

/** "Added 64 rows in 1 request instead of 64." -- the run detail's line for a batched loop. */
export function batchedWords(batched: { rows: number; requests: number; items: number }, dryRun = false): string {
  const req = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;
  if (dryRun) return `When this runs for real it would add ${batched.rows} ${batched.rows === 1 ? "row" : "rows"} in ${req(batched.requests)} instead of ${batched.items}.`;
  return `Added ${batched.rows} ${batched.rows === 1 ? "row" : "rows"} in ${req(batched.requests)} instead of ${batched.items}.`;
}
