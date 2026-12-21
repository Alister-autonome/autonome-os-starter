/**
 * The in-memory steps: filter, map, group_by, count, derive, aggregate,
 * sort, lookup. Pure, no side effects, so they run for real in a test.
 * Deliberately a FIXED VOCABULARY, not an expression language: there is no
 * eval here and there never should be. The moment a blueprint can carry an
 * expression, it stops being a thing a person can read and approve.
 */
import { coerceNumber, compareValue, itemValue, tidyNumber } from "../conditions";
import { PyTypeError, ValueError, compareCodePoints, hasKey, isDict, isPy, pyGet, pyItem, pyRound2, pyStr, pyStrip, pyTruthy } from "../py";
import { resolvePath } from "../templates";
import { parseDateLoose, runToday } from "../time";
import { mapKeepFields, mapKeepProblem } from "../../lib/map-keep";
import { mapRowsColumns, mapRowsProblem, sheetRows } from "../../lib/map-rows";
import { get, type DriverContext } from "./common";

function inputList(config: unknown, step: string): unknown[] {
  const items = get(config, "input");
  if (!Array.isArray(items)) throw new ValueError(`${step}: config.input must resolve to a list`);
  return items;
}

/** Keeps items whose condition passes; `condition.field` is a path INTO EACH ITEM. */
export async function runFilter(config: unknown): Promise<unknown> {
  const items = inputList(config, "filter");
  const condition = pyTruthy(get(config, "condition")) ? get(config, "condition") : {};
  const keep = (item: unknown, cond: unknown): boolean => {
    if (hasKey(cond, "and") && Array.isArray((cond as Record<string, unknown>).and)) {
      return ((cond as Record<string, unknown>).and as unknown[]).every((sub) => keep(item, sub));
    }
    const operator = pyGet(cond, "operator", "always");
    if (operator === "always") return true;
    const field = pyGet(cond, "field");
    let actual: unknown;
    try {
      actual = pyTruthy(field) ? resolvePath(item, field) : item;
    } catch (err) {
      if (isPy(err, "KeyError", "IndexError", "TypeError")) return operator === "ne";
      throw err;
    }
    return compareValue(actual, operator, pyGet(cond, "value"));
  };
  const kept = items.filter((item) => keep(item, condition));
  return { items: kept, count: kept.length };
}

/** One field from each item ("organizer.email"); no field passes items through. */
export async function runMap(config: unknown): Promise<unknown> {
  const items = inputList(config, "map");
  const field = get(config, "field");
  const picked = items.map((item) => {
    if (!pyTruthy(field)) return item;
    try {
      return resolvePath(item, field);
    } catch (err) {
      if (isPy(err, "KeyError", "IndexError", "TypeError")) return null;
      throw err;
    }
  });
  // "flatten": true (TypeScript only): a list of lists becomes one list, one
  // level deep, with the empty values dropped -- every loop item's rows as one
  // list of rows ({ "input": "{{ steps.loop.output.items }}", "field": "rows",
  // "flatten": true }). A value that isn't a list is kept as one item.
  // "keep" (TypeScript only, map-keep.ts) copies named fields of each parent
  // item onto every record flattened out of it: { "file_name": "file_name" }.
  // "as_rows" (TypeScript only, map-rows.ts) then turns every record into one
  // spreadsheet row, its cells in the columns' order: the "values" ONE
  // Sheets append takes, so a batch is one write rather than one per row.
  let columns: string[] | null = null;
  if (isDict(config)) {
    const keepProblem = mapKeepProblem(config);
    if (keepProblem) throw new ValueError(`map's "keep" ${keepProblem}`);
    const rowsProblem = mapRowsProblem(config);
    if (rowsProblem) throw new ValueError(`map's "as_rows" ${rowsProblem}`);
    columns = mapRowsColumns(config);
  }
  const asRows = (list: unknown[]): unknown => {
    if (!columns) return null;
    const made = sheetRows(list, columns);
    if ("problem" in made) throw new ValueError(`This step ${made.problem}`);
    return { items: made.rows, count: made.rows.length };
  };
  if (get(config, "flatten") === true) {
    const keep = isDict(config) ? mapKeepFields(config) : [];
    const flat: unknown[] = [];
    items.forEach((parent, index) => {
      const value = picked[index];
      const rows = Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined) : value !== null && value !== undefined ? [value] : [];
      if (!keep.length) {
        flat.push(...rows);
        return;
      }
      const carried = Object.fromEntries(keep.map(([name, from]) => [name, itemValue(parent, from)]));
      for (const row of rows) flat.push(isDict(row) ? { ...row, ...carried } : row);
    });
    return asRows(flat) ?? { items: flat, count: flat.length };
  }
  return asRows(picked) ?? { items: picked };
}

/** {"groups": {"<key>": [items...]}}, keyed by the value at `field` as text. */
export async function runGroupBy(config: unknown): Promise<unknown> {
  const items = inputList(config, "group_by");
  const field = pyItem(config, "field");
  const groups = new Map<string, unknown[]>();
  for (const item of items) {
    let key: unknown;
    try {
      key = resolvePath(item, field);
    } catch (err) {
      if (isPy(err, "KeyError", "IndexError", "TypeError")) key = null;
      else throw err;
    }
    const k = pyStr(key);
    if (!groups.has(k)) groups.set(k, []);
    (groups.get(k) as unknown[]).push(item);
  }
  return { groups: Object.fromEntries(groups) };
}

/** A list's length, or a count per key of group_by's groups. */
export async function runCount(config: unknown): Promise<unknown> {
  const value = get(config, "input");
  if (Array.isArray(value)) return { count: value.length };
  if (isDict(value)) {
    const counts: Record<string, number> = {};
    for (const [k, v] of Object.entries(value)) counts[k] = Array.isArray(v) ? v.length : 1;
    return { counts };
  }
  throw new ValueError("count: config.input must resolve to a list, or a dict of lists (e.g. group_by's output.groups)");
}

function iterable(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return Array.from(value);
  if (isDict(value)) return Object.keys(value);
  if (value === null || value === undefined || value === false || value === 0) return [];
  throw new PyTypeError(`'${typeof value === "number" ? "int" : typeof value}' object is not iterable`);
}

/**
 * Adds computed fields to every item. "days overdue" is not a field any
 * accounting API returns -- MYOB gives a due date and expects the
 * subtraction. days_since / days_until / copy / sum_of / subtract, and
 * nothing else. A field that can't be computed is null rather than failing
 * the step: one malformed record shouldn't stop the other two hundred.
 */
export async function runDerive(config: unknown, ctx: DriverContext): Promise<unknown> {
  const items = inputList(config, "derive");
  const fields = (pyTruthy(get(config, "fields")) ? get(config, "fields") : []) as unknown[];
  // Today in the run's zone: an invoice due yesterday in Melbourne is one
  // day overdue at 7am there, not zero because it is still yesterday in UTC.
  const today = runToday(ctx.clock.now(), ctx.clock.zone);
  const derived = items.map((item) => {
    const row: Record<string, unknown> = isDict(item) ? { ...item } : { value: item };
    for (const field of iterable(fields)) {
      const name = pyGet(field, "name");
      if (!pyTruthy(name)) continue;
      const f = field as Record<string, unknown>;
      const key = pyStr(name);
      if ("copy" in f) row[key] = itemValue(item, f.copy);
      else if ("days_since" in f) {
        const when = parseDateLoose(itemValue(item, f.days_since), ctx.clock.zone);
        row[key] = when !== null ? Math.round((today - when) / 86_400_000) : null;
      } else if ("days_until" in f) {
        const when = parseDateLoose(itemValue(item, f.days_until), ctx.clock.zone);
        row[key] = when !== null ? Math.round((when - today) / 86_400_000) : null;
      } else if ("sum_of" in f) {
        const numbers = iterable(pyTruthy(f.sum_of) ? f.sum_of : []).map((path) => coerceNumber(itemValue(item, path)));
        const present = numbers.filter((n): n is number => n !== null);
        row[key] = present.length ? tidyNumber(present.reduce((a, b) => a + b, 0)) : null;
      } else if ("subtract" in f) {
        const paths = iterable(pyTruthy(f.subtract) ? f.subtract : []);
        const left = paths.length > 0 ? coerceNumber(itemValue(item, paths[0])) : null;
        const right = paths.length > 1 ? coerceNumber(itemValue(item, paths[1])) : null;
        row[key] = left !== null && right !== null ? tidyNumber(left - right) : null;
      } else row[key] = null;
    }
    return row;
  });
  return { items: derived, count: derived.length };
}

/**
 * Totals a list, optionally per group: sum / max / min / avg / count. The
 * output is a LIST of groups in first-seen order (what a digest or a route
 * consumes directly). The grouped-by value appears as "key" and under its
 * own name, because "key" is not what anybody calls it.
 */
export async function runAggregate(config: unknown): Promise<unknown> {
  const items = inputList(config, "aggregate");
  const measures = (pyTruthy(get(config, "measures")) ? get(config, "measures") : []) as unknown[];
  const groupField = get(config, "group_by");
  // A Map, not an object: an object would put keys that look like numbers
  // ("1001") first, and group order is what a digest's rows and a route's
  // sends follow.
  const buckets = new Map<string, { raw: unknown; members: unknown[] }>();
  for (const item of items) {
    const raw = pyTruthy(groupField) ? itemValue(item, groupField) : null;
    const key = pyStr(raw);
    if (!buckets.has(key)) buckets.set(key, { raw, members: [] });
    (buckets.get(key) as { members: unknown[] }).members.push(item);
  }
  const groups: Record<string, unknown>[] = [];
  for (const { raw, members } of buckets.values()) {
    const row: Record<string, unknown> = { key: raw, items: members, count: members.length };
    // Only plain names get the alias; "Customer.Name" would read as two hops.
    if (typeof groupField === "string" && groupField && !groupField.includes(".") && !(groupField in row)) row[groupField] = raw;
    for (const measure of iterable(measures)) {
      const name = pyGet(measure, "name");
      if (!pyTruthy(name)) continue;
      const m = measure as Record<string, unknown>;
      const key = pyStr(name);
      if (pyTruthy(pyGet(m, "count"))) {
        row[key] = members.length;
        continue;
      }
      const op = (["sum", "max", "min", "avg"] as const).find((o) => o in m);
      if (!op) {
        row[key] = null;
        continue;
      }
      const numbers = members.map((member) => coerceNumber(itemValue(member, m[op]))).filter((n): n is number => n !== null);
      if (!numbers.length) row[key] = null;
      else if (op === "sum") row[key] = tidyNumber(numbers.reduce((a, b) => a + b, 0));
      else if (op === "max") row[key] = tidyNumber(numbers.reduce((a, b) => (b > a ? b : a)));
      else if (op === "min") row[key] = tidyNumber(numbers.reduce((a, b) => (b < a ? b : a)));
      else row[key] = pyRound2(numbers.reduce((a, b) => a + b, 0) / numbers.length);
    }
    groups.push(row);
  }
  return { groups, count: groups.length };
}

/**
 * Orders a list and optionally keeps the first N -- {input, by, order?,
 * limit?}. Numbers as numbers, then dates, then text; an item with no value
 * at "by" sorts LAST whichever way the list runs.
 */
export async function runSort(config: unknown, ctx: DriverContext): Promise<unknown> {
  const items = inputList(config, "sort");
  const by = get(config, "by");
  if (typeof by !== "string" || !pyStrip(by)) throw new ValueError("sort: config.by must name the field to sort by");
  const orderRaw = get(config, "order");
  const order = pyStr(pyTruthy(orderRaw) ? orderRaw : "asc").toLowerCase();
  if (order !== "asc" && order !== "desc") throw new ValueError('sort: config.order must be "asc" or "desc"');
  const descending = order === "desc";
  type Key = { kind: number; value: number | string };
  const keyOf = (item: unknown): Key | null => {
    const raw = itemValue(item, by);
    if (raw === null || raw === undefined || raw === "") return null;
    const number = coerceNumber(raw);
    if (number !== null) return { kind: 0, value: number };
    const when = parseDateLoose(raw, ctx.clock.zone);
    if (when !== null) return { kind: 1, value: when / 1000 };
    return { kind: 2, value: pyStr(raw).toLowerCase() };
  };
  const keyed = items.map((item) => ({ item, key: keyOf(item) }));
  const present = keyed.filter((k) => k.key !== null) as { item: unknown; key: Key }[];
  const missing = keyed.filter((k) => k.key === null).map((k) => k.item);
  const compare = (a: Key, b: Key): number => {
    if (a.kind !== b.kind) return a.kind - b.kind;
    if (typeof a.value === "string" && typeof b.value === "string") return compareCodePoints(a.value, b.value);
    return (a.value as number) < (b.value as number) ? -1 : (a.value as number) > (b.value as number) ? 1 : 0;
  };
  // Stable either way, as Python's sort(reverse=True) is.
  present.sort((a, b) => (descending ? compare(b.key, a.key) : compare(a.key, b.key)));
  let ordered = [...present.map((p) => p.item), ...missing];
  const limit = get(config, "limit");
  if (limit !== null && limit !== "") {
    const count = coerceNumber(limit);
    if (count === null || count < 1) throw new ValueError("sort: config.limit must be a whole number of 1 or more");
    ordered = ordered.slice(0, Math.trunc(count));
  }
  return { items: ordered, count: ordered.length };
}

/**
 * Attaches to each item the first matching record from another list --
 * {input, from, on, from_on?, as}. Keys compare as text (42 meets "42"). An
 * item with no match gets null and is counted, never dropped: dropping would
 * turn "email everyone" into "email the ones we could look up".
 */
export async function runLookup(config: unknown): Promise<unknown> {
  const items = inputList(config, "lookup");
  const source = get(config, "from");
  if (!Array.isArray(source)) throw new ValueError("lookup: config.from must resolve to a list (the records to look up in)");
  const on = get(config, "on");
  if (typeof on !== "string" || !pyStrip(on)) throw new ValueError("lookup: config.on must name the field on each item to match by");
  const fromOn = pyTruthy(get(config, "from_on")) ? get(config, "from_on") : on;
  if (typeof fromOn !== "string" || !pyStrip(fromOn)) throw new ValueError("lookup: config.from_on must name the field on the other list to match against");
  const alias = get(config, "as");
  if (typeof alias !== "string" || !pyStrip(alias) || alias.includes(".")) {
    throw new ValueError('lookup: config.as must be a plain field name to store the match under (e.g. "customer")');
  }
  const index = new Map<string, unknown>();
  for (const record of source) {
    const key = itemValue(record, fromOn);
    if (key === null || key === undefined) continue;
    // First one wins, like route's rules.
    if (!index.has(pyStr(key))) index.set(pyStr(key), record);
  }
  let matched = 0;
  const out = items.map((item) => {
    const key = itemValue(item, on);
    const found = key !== null && key !== undefined && index.has(pyStr(key)) ? index.get(pyStr(key)) : null;
    if (found !== null && found !== undefined) matched += 1;
    const row: Record<string, unknown> = isDict(item) ? { ...item } : { value: item };
    row[alias] = found === undefined ? null : found;
    return row;
  });
  return { items: out, count: out.length, matched, unmatched: out.length - matched };
}
