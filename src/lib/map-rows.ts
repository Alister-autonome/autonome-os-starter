/**
 * A map step's "as_rows" (TypeScript engine only): every record turned into
 * one spreadsheet row, its cells in the order the columns are named --
 *
 *   { "input": "{{ steps.all_rows.output.items }}",
 *     "as_rows": ["name", "phone", "email", "file_name"] }
 *
 * gives `items` as a list of lists, `[["Ann Lee", "'+61 412 345 678",
 * "ann@acme.example", "ann.jpg"], ...]`, and `count`. That list is exactly
 * what Google Sheets' values:append (and Excel's rows/add) take as
 * "values", so ONE call carries every row:
 *
 *   "body": { "values": "{{ steps.rows.output.items }}" }
 *
 * A reference that is the WHOLE value keeps its type, so the body gets the
 * list itself, not its text. Before this a plan appended a sheet's rows
 * with a for_each of single-row appends, and a batch of 66 contacts ran
 * into Google's "Write requests per minute per user" quota at the 66th:
 * rows 1-65 written, the rest not, and the step after never ran.
 *
 * Applied after "field", "flatten" and "keep", so one map step can make a
 * loop's rows into one list, carry each file's name onto them and turn them
 * into sheet rows. Each column is a path into the record (a record's own
 * field of exactly that name first, so "first name" and "e.mail" work); a
 * row that is already a list of values is read by index ("0", "1").
 * A cell is: nothing (missing or null) -> ""; a number or true/false as it
 * is; text cut to MAX_ROW_CELL_CHARS (50,000, Sheets' own limit for a
 * cell); a list or an object as its JSON text, built no longer than that
 * (boundedJson). Text a spreadsheet would read as a formula gets a leading
 * apostrophe (csv.ts's guard, the same rule as a CSV file), and so does
 * text starting with "+" or "-" that isn't a plain signed number, judged
 * after leading spaces and line breaks: with Sheets' USER_ENTERED,
 * "+61 412 345 678" is read as a formula and shows #ERROR!.
 * The apostrophe is how Sheets and Excel mark typed text; neither shows it
 * in the cell.
 *
 * At most MAX_SHEET_ROWS rows and MAX_SHEET_ROWS_CHARS characters of cell
 * text in one step -- Google recommends keeping a request under 2 MB --
 * counted as the cells are made, and the step fails with a sentence the
 * moment it passes either rather than cutting rows.
 *
 * ONE set of rules for the validator, the engine (runMap), the drawer and
 * describeStep. No imports beyond csv.ts: the drawer runs this in the
 * browser and the engine in a Worker.
 */
import { looksLikeFormula } from "./csv";

export const MAX_ROW_COLUMNS = 50;
export const MAX_ROW_COLUMN_CHARS = 100;
export const MAX_SHEET_ROWS = 10_000;
/** Google Sheets' own limit for one cell. */
export const MAX_ROW_CELL_CHARS = 50_000;
export const MAX_SHEET_ROWS_CHARS = 2_000_000;

/** Names that reach an object's machinery rather than a field. */
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);
/** A plain number with an optional sign: "+5" and "-12.5" stay numbers in a sheet. */
const PLAIN_SIGNED_NUMBER = /^[+-]?\d+(?:\.\d+)?$/;

/** Why a map's "as_rows" can't be used, as the rest of a sentence after `<path>.as_rows`, or null. */
export function mapRowsProblem(config: Record<string, unknown>): string | null {
  const columns = config.as_rows;
  if (columns === undefined || columns === null) return null;
  const example = 'like ["name", "phone", "email"]';
  if (!Array.isArray(columns)) return `is the columns of each row, in order, ${example}.`;
  if (!columns.length) return `names no column: leave it out, or list the columns in order, ${example}.`;
  if (columns.length > MAX_ROW_COLUMNS) return `names ${columns.length} columns; a row has at most ${MAX_ROW_COLUMNS}.`;
  for (const column of columns) {
    if (typeof column !== "string" || !column.trim()) return `has a column that isn't a field name: each one is a field of the record, ${example}.`;
    const name = column.trim();
    if (name.length > MAX_ROW_COLUMN_CHARS) return `has a column name of ${name.length} characters; at most ${MAX_ROW_COLUMN_CHARS}.`;
    if (name.includes("{{") || name.includes("}}")) return `has "${name.slice(0, 40)}": a column is a field of each record, like "email" or "card.owner", with no {{ }}.`;
    if (name.split(".").some((part) => !part.trim() || RESERVED_NAMES.has(part.trim()))) return `has "${name.slice(0, 40)}", which isn't a field of a record: "__proto__", "constructor", "prototype" and empty parts can't be read.`;
  }
  return null;
}

/** The columns, trimmed, when "as_rows" is usable; else null. */
export function mapRowsColumns(config: Record<string, unknown>): string[] | null {
  if (mapRowsProblem(config) !== null || !Array.isArray(config.as_rows)) return null;
  return (config.as_rows as string[]).map((c) => c.trim());
}

/** 10000 -> "10,000": a whole number with thousands commas, the same in every locale. */
function withCommas(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * A list or an object as JSON text of at most `max` characters, built
 * piece by piece and abandoned the moment it passes the limit -- never the
 * whole value stringified first and cut after (500,000 cells sharing one
 * 6 KB object once took gigabytes). Plain data only: what JSON.stringify
 * would write for it, up to the cut (no toJSON, a cycle or a depth past 20
 * written as null).
 */
export function boundedJson(value: unknown, max: number): string {
  const parts: string[] = [];
  let length = 0;
  const STOP = Symbol("stop");
  const push = (text: string) => {
    parts.push(text);
    length += text.length;
    if (length > max) throw STOP;
  };
  const seen = new Set<object>();
  const walk = (v: unknown, depth: number): void => {
    if (v === null || typeof v === "function" || typeof v === "symbol" || v === undefined) return push("null");
    if (typeof v === "number") return push(Number.isFinite(v) ? String(v) : "null");
    if (typeof v === "boolean") return push(String(v));
    if (typeof v === "bigint") return push(v.toString());
    if (typeof v === "string") return push(JSON.stringify(v.length > max ? v.slice(0, max) : v));
    if (typeof v !== "object" || depth > 20 || seen.has(v)) return push("null");
    seen.add(v);
    if (Array.isArray(v)) {
      push("[");
      v.forEach((item, i) => {
        if (i) push(",");
        walk(item, depth + 1);
      });
      push("]");
    } else {
      push("{");
      let first = true;
      for (const key of Object.keys(v)) {
        const item = (v as Record<string, unknown>)[key];
        if (item === undefined || typeof item === "function" || typeof item === "symbol") continue;
        if (!first) push(",");
        first = false;
        push(`${JSON.stringify(key.length > max ? key.slice(0, max) : key)}:`);
        walk(item, depth + 1);
      }
      push("}");
    }
    seen.delete(v);
  };
  try {
    walk(value, 0);
  } catch (err) {
    if (err !== STOP) throw err;
  }
  const text = parts.join("");
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * Whether a spreadsheet would read a cell's text as a formula: csv.ts's
 * guard, and also text starting "+" or "-" that isn't a plain signed number
 * (Sheets' USER_ENTERED reads "+61 412 ..." and "- item" as formulas), each
 * judged after leading spaces and line breaks.
 */
export function sheetCellNeedsGuard(text: string): boolean {
  if (looksLikeFormula(text)) return true;
  const trimmed = text.replace(/^[ \n]+/, "");
  return (trimmed.startsWith("+") || trimmed.startsWith("-")) && !PLAIN_SIGNED_NUMBER.test(trimmed);
}

/** One value as a spreadsheet cell: "" for nothing, numbers and true/false as they are, text cut and kept from being read as a formula. */
export function sheetCell(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? value : "";
  if (typeof value === "boolean") return value;
  let text = typeof value === "string" ? value : boundedJson(value, MAX_ROW_CELL_CHARS);
  if (text.length > MAX_ROW_CELL_CHARS) text = text.slice(0, MAX_ROW_CELL_CHARS);
  // The apostrophe counts toward the cell's limit, so a guarded cell keeps one character fewer.
  if (sheetCellNeedsGuard(text)) return `'${text.length >= MAX_ROW_CELL_CHARS ? text.slice(0, MAX_ROW_CELL_CHARS - 1) : text}`;
  return text;
}

/**
 * A path into one row's source: a record's own field of exactly that name
 * first ("first name", "e.mail"), then a dotted path; a list (a row that is
 * already a list of values) by its index, "0" for the first.
 */
function columnValue(record: unknown, column: string): unknown {
  if (record === null || typeof record !== "object") return undefined;
  if (!Array.isArray(record) && Object.prototype.hasOwnProperty.call(record, column)) return (record as Record<string, unknown>)[column];
  let node: unknown = record;
  for (const part of column.split(".")) {
    if (Array.isArray(node)) {
      if (!/^-?\d+$/.test(part)) return undefined;
      const index = Number(part);
      node = node[index < 0 ? node.length + index : index];
    } else if (node && typeof node === "object" && Object.prototype.hasOwnProperty.call(node, part)) {
      node = (node as Record<string, unknown>)[part];
    } else return undefined;
  }
  return node;
}

/**
 * Every record as a row of cells, in the columns' order. A record is read
 * by its fields, a list by its indexes ("0", "1"); anything else (plain
 * text, a number) fills the first column and leaves the rest empty. Text is
 * counted as each cell is made and the work stops the moment it passes the
 * cap. Returns the rows, or the sentence that says why they can't be one
 * call (too many rows, too much text).
 */
export function sheetRows(records: unknown[], columns: string[]): { rows: (string | number | boolean)[][] } | { problem: string } {
  if (records.length > MAX_SHEET_ROWS) {
    return { problem: `has ${records.length} rows; one step makes at most ${withCommas(MAX_SHEET_ROWS)} rows for one call. Filter the list first, or split it.` };
  }
  const tooMuch = { problem: `holds more than ${withCommas(MAX_SHEET_ROWS_CHARS)} characters of text; one call carries at most that (about 2 MB, what Google recommends for one request). Filter the list first, or split it.` };
  let chars = 0;
  const rows: (string | number | boolean)[][] = [];
  for (const record of records) {
    const container = record !== null && typeof record === "object";
    const row: (string | number | boolean)[] = [];
    for (let index = 0; index < columns.length; index += 1) {
      const cell = sheetCell(container ? columnValue(record, columns[index]) : index === 0 ? record : undefined);
      chars += typeof cell === "string" ? cell.length : String(cell).length;
      if (chars > MAX_SHEET_ROWS_CHARS) return tooMuch;
      row.push(cell);
    }
    rows.push(row);
  }
  return { rows };
}
