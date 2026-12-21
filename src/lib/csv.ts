/**
 * A CSV file from rows, for "Make a document" with `format: "csv"`
 * (document-step.ts, document-create.ts). No imports: the engine's test
 * preview and the app's upload build the same bytes.
 *
 *  - RFC 4180: fields separated by commas, records by CRLF; a field with a
 *    comma, a double quote, a CR or an LF is wrapped in double quotes and
 *    every double quote inside it doubled.
 *  - A UTF-8 byte-order mark first, so Excel opens "José" as José rather
 *    than as mojibake (Excel reads a CSV without one in the machine's legacy
 *    code page).
 *  - Formula injection: a cell that starts with =, @, a tab or a CR (after
 *    any leading spaces), or with a fullwidth ＝ ＋ － ＠, is something
 *    Excel, Sheets and LibreOffice may run as a formula ("=HYPERLINK(...)"
 *    from a scanned business card is somebody else's text). So is one
 *    starting + or - -- unless it is plainly a number or a phone number
 *    (digits, spaces, ( ) . - and one leading sign: "+61 412 345 678",
 *    "-12"), which is left alone so contact lists stay readable. A guarded
 *    cell is prefixed with a single quote, which the spreadsheet shows as
 *    text (OWASP's CSV injection guidance). A JS number is never guarded.
 */

export const CSV_MIME = "text/csv";
export const CSV_BOM = "﻿";

/** The most rows and columns one CSV takes from a plan, and the longest cell. */
export const MAX_CSV_ROWS = 10_000;
export const MAX_CSV_COLUMNS = 50;
export const MAX_CSV_CELL_CHARS = 5_000;

/** Always a formula's start, judged after leading spaces and line breaks: = @ tab CR, and the fullwidth ＝ ＋ － ＠ some spreadsheets read as their ASCII twins. */
const ALWAYS_FORMULA_START = /^[=@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;
/** A plain number or phone number: one optional sign, then digits, literal spaces, ( ) . and -, with at least one digit. */
const PLAIN_NUMBER = /^[+-]?[0-9 ().-]*[0-9][0-9 ().-]*$/;

/** Whether a cell's text would be read as a formula. */
export function looksLikeFormula(text: string): boolean {
  // Leading spaces and line breaks are skipped: "\n=cmd" is still a formula to a spreadsheet that trims them.
  const trimmed = text.replace(/^[ \n]+/, "");
  if (ALWAYS_FORMULA_START.test(trimmed)) return true;
  if (trimmed.startsWith("+") || trimmed.startsWith("-")) return !PLAIN_NUMBER.test(trimmed);
  return false;
}

/** A cell a spreadsheet would read as a formula, made text. */
export function neutraliseFormula(text: string): string {
  return looksLikeFormula(text) ? `'${text}` : text;
}

/** One value as CSV text: null and undefined are empty; a list or an object is its JSON. */
function cellString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

/** One value's text as it is written (before quoting): cut to its limit and neutralised -- a JS number is a number, never a formula ("-12" stays -12). */
export function csvCellText(value: unknown): string {
  const raw = cellString(value).slice(0, MAX_CSV_CELL_CHARS);
  return typeof value === "number" ? raw : neutraliseFormula(raw);
}

/** Text quoted per RFC 4180 when it has to be, and nothing else done to it. */
export function quoteCsvText(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One field, neutralised, cut to its limit and quoted when it has to be. */
export function csvField(value: unknown): string {
  return quoteCsvText(csvCellText(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * The columns a CSV has: the ones named, else every key the rows use in the
 * order first seen (at most MAX_CSV_COLUMNS).
 */
export function csvColumns(rows: readonly unknown[], named?: readonly string[] | null): string[] {
  if (named && named.length > 0) return named.slice(0, MAX_CSV_COLUMNS).map(String);
  const seen: string[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    for (const key of Object.keys(row)) {
      if (!seen.includes(key)) seen.push(key);
      if (seen.length >= MAX_CSV_COLUMNS) return seen;
    }
  }
  return seen;
}

/**
 * The CSV text, BOM first, header row then one record per row (a row that
 * isn't an object is skipped), CRLF after every record. A header is
 * neutralised and quoted like any other field.
 */
export function toCsv(rows: readonly unknown[], named?: readonly string[] | null): string {
  const columns = csvColumns(rows, named);
  const lines = [columns.map(csvField).join(",")];
  let count = 0;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    lines.push(columns.map((c) => csvField(row[c])).join(","));
    count += 1;
    if (count >= MAX_CSV_ROWS) break;
  }
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------------------
// Adding rows to a CSV that exists ("Make a document", format "csv", mode
// "append"). The file is read with a real RFC 4180 parser, its cells kept
// exactly as they were (written back re-quoted, never re-guarded or
// trimmed), and the new rows written under its header.
// ---------------------------------------------------------------------------

/** What a CSV's text is, cell by cell: every record a list of its fields, the byte-order mark (if any) taken off. */
export interface ParsedCsv {
  records: string[][];
  hadBom: boolean;
  /** The first line break the file uses ("\r\n" when it has none). */
  lineEnding: "\r\n" | "\n" | "\r";
}

/** How much a parse may keep before it stops with a sentence (so a hostile file can't fill the isolate's memory). */
export interface CsvParseLimits {
  /** The most records, blank lines included. */
  maxRecords?: number;
  /** The most fields in any one record. */
  maxFieldsPerRecord?: number;
  /** The most fields in the header (the first record that isn't a blank line). */
  maxHeaderFields?: number;
  /** The most fields in all. */
  maxCells?: number;
}

/** The limits an append parses with: the row and column caps, with room for a header and a trailing blank line. */
export const CSV_APPEND_PARSE_LIMITS: Required<CsvParseLimits> = {
  maxRecords: MAX_CSV_ROWS + 2,
  maxFieldsPerRecord: 1_000,
  maxHeaderFields: MAX_CSV_COLUMNS,
  maxCells: (MAX_CSV_ROWS + 2) * MAX_CSV_COLUMNS,
};

const isBlankRecord = (r: readonly string[]) => r.length === 1 && r[0] === "";

/**
 * RFC 4180, leniently, in ONE pass over the text (no backtracking, no
 * expression with two quantifiers over the same characters): fields
 * separated by commas, records by CRLF, LF or a lone CR; a field that opens
 * with a double quote runs to the matching close, a doubled quote inside it
 * is one quote, and commas and line breaks inside it are text. A quote in
 * the middle of an unquoted field, or text after a closing quote, is kept as
 * text (as Excel reads it). A final line break makes no empty record. A
 * quote that is never closed is refused: the file is cut short or isn't a
 * CSV, and guessing where the cell ends would move every cell after it. So
 * is passing any of `limits` -- the moment it is passed, before anything
 * more is kept.
 */
export function parseCsv(input: string, limits: CsvParseLimits = {}): ParsedCsv | { problem: string } {
  const maxRecords = limits.maxRecords ?? Infinity;
  const maxFields = limits.maxFieldsPerRecord ?? Infinity;
  const maxHeader = limits.maxHeaderFields ?? Infinity;
  const maxCells = limits.maxCells ?? Infinity;
  let i = 0;
  const n = input.length;
  const hadBom = n > 0 && input.charCodeAt(0) === 0xfeff;
  if (hadBom) i = 1;
  const records: string[][] = [];
  let lineEnding: ParsedCsv["lineEnding"] | null = null;
  let cells = 0;
  let headerSeen = false;
  if (i >= n) return { records, hadBom, lineEnding: "\r\n" };
  let record: string[] = [];
  const tooMany = (what: string) => ({ problem: `${what}, past what a Flow adds rows to. Start a new file (a Make a document step that makes a CSV), or move older rows out of this one.` });
  // Keeps a finished record, or says which limit it passed.
  const keep = (done: string[]): { problem: string } | null => {
    if (!headerSeen && !isBlankRecord(done)) {
      headerSeen = true;
      if (done.length > maxHeader) return { problem: `has ${done.length} columns; a Flow adds rows to a CSV of at most ${maxHeader}.` };
    }
    if (records.length + 1 > maxRecords) return tooMany(`has more than ${maxRecords} lines`);
    records.push(done);
    return null;
  };
  for (;;) {
    let field: string;
    if (input.charCodeAt(i) === 34 /* " */) {
      i += 1;
      const parts: string[] = [];
      for (;;) {
        const close = input.indexOf('"', i);
        if (close < 0) return { problem: `has a double quote that is never closed (in line ${records.length + 1}), so where its cells end can't be told. Open it in a spreadsheet, save it as a CSV again, and run this again.` };
        parts.push(input.slice(i, close));
        if (input.charCodeAt(close + 1) === 34) {
          parts.push('"');
          i = close + 2;
          continue;
        }
        i = close + 1;
        break;
      }
      // Anything between the closing quote and the next comma or line break is kept as text.
      let k = i;
      while (k < n) {
        const c = input.charCodeAt(k);
        if (c === 44 || c === 13 || c === 10) break;
        k += 1;
      }
      if (k > i) parts.push(input.slice(i, k));
      field = parts.join("");
      i = k;
    } else {
      let k = i;
      while (k < n) {
        const c = input.charCodeAt(k);
        if (c === 44 || c === 13 || c === 10) break;
        k += 1;
      }
      field = input.slice(i, k);
      i = k;
    }
    record.push(field);
    cells += 1;
    if (record.length > maxFields) return { problem: `has a line with more than ${maxFields} cells, which isn't a list of records a Flow can add to.` };
    if (cells > maxCells) return tooMany(`has more than ${maxCells} cells`);
    if (i >= n) {
      const stop = keep(record);
      if (stop) return stop;
      break;
    }
    const c = input.charCodeAt(i);
    if (c === 44) {
      i += 1;
      if (i >= n) {
        record.push("");
        const stop = keep(record);
        if (stop) return stop;
        break;
      }
      continue;
    }
    // A line break: CRLF, LF or a lone CR. The first one seen is the file's own.
    const crlf = c === 13 && input.charCodeAt(i + 1) === 10;
    lineEnding ??= crlf ? "\r\n" : c === 13 ? "\r" : "\n";
    i += crlf ? 2 : 1;
    const stop = keep(record);
    if (stop) return stop;
    record = [];
    if (i >= n) break;
  }
  return { records, hadBom, lineEnding: lineEnding ?? "\r\n" };
}

/** A header's or a dedupe column's name, compared: as it would be written (formula guard), trimmed, case ignored. */
export function csvNameKey(name: string): string {
  return neutraliseFormula(name).trim().toLowerCase();
}

/** A cell's value, compared for "already in the file": as it would be written (formula guard), trimmed, case ignored. */
export function csvValueKey(value: string): string {
  return neutraliseFormula(value).trim().toLowerCase();
}

export interface CsvAppendOptions {
  /** The fields to take from each record (and the order of any new columns); absent: every key, first seen first. */
  columns?: readonly string[] | null;
  /** Skip a record whose value in this column (trimmed, case ignored) is already in the file or earlier in the same batch. */
  dedupeColumn?: string | null;
}

export interface CsvAppendResult {
  /** The whole new file: the file's own BOM (or none) and line ending, header, every existing record exactly as it was, then the new ones. */
  text: string;
  appended: number;
  skipped_duplicates: number;
  /** Data records in the file after the append (the header not counted). */
  rows_total: number;
  /** Data records the file had before (the header not counted). */
  rows_before: number;
  /** The header after the append. */
  columns: string[];
  /** Columns the new records brought that the file didn't have, added at the end of the header. */
  columns_added: string[];
  /** The file already ends with exactly these rows, as they would be written (a replayed or retried run): nothing is added. */
  already_added: boolean;
}

/** The biggest file an append writes: Drive's simple media upload takes 5 MB (csv.ts has no imports; document-step.ts holds the same number). */
export const MAX_CSV_APPEND_OUTPUT_BYTES = 5 * 1024 * 1024;
/** The most distinct field names read from the records before giving up (anything near it is past the column cap anyway). */
const MAX_DISTINCT_RECORD_KEYS = 1_000;

/**
 * The file's text with `rows` added under its header.
 *
 *  - The text must have no NUL character (a UTF-16 file read as UTF-8 is
 *    full of them). Blank lines before the header and after the last record
 *    are dropped.
 *  - The existing header row is the column order. A record's field goes
 *    under the header column with the same name (as it would be written,
 *    trimmed, case ignored -- so a column the guard wrote as '@handle is the
 *    @handle a record brings); a column the record lacks is empty. A header
 *    naming the same column twice is refused (a field couldn't tell which).
 *    Columns the records have that the file doesn't are added at the end of
 *    the header (MAX_CSV_COLUMNS in all, else refused -- the file's own
 *    columns are never dropped to make room). An empty file takes its header
 *    from the records. A blank header cell is never filled.
 *  - Existing cells are written back as they were parsed -- re-quoted per
 *    RFC 4180, never re-guarded, trimmed or stripped of an apostrophe.
 *    Records keep their own number of cells. The file keeps its own BOM (or
 *    none) and its own line ending; an empty file gets a BOM and CRLF, as a
 *    CSV this app makes does.
 *  - New cells go through the formula guard (csvCellText), the header's new
 *    names too.
 *  - With a dedupe column, a record whose value there (as it would be
 *    written, trimmed, case ignored) is already in that column of the file,
 *    or earlier in the same batch, is skipped and counted. A blank value is
 *    never a duplicate.
 *  - When the file already ENDS with exactly the rows that would be added
 *    (a run replayed after its write landed but its answer was lost), nothing
 *    is added: already_added.
 *  - At most MAX_CSV_ROWS data records after the append, and at most
 *    MAX_CSV_APPEND_OUTPUT_BYTES written, else refused.
 *
 * A refusal is { problem }: a whole sentence.
 */
export function appendRowsToCsv(existing: string, rows: readonly unknown[], options: CsvAppendOptions = {}): CsvAppendResult | { problem: string } {
  if (existing.includes("\u0000")) {
    return { problem: "The CSV file has NUL characters in it, so it isn't plain UTF-8 text (it may be saved as UTF-16 or \"Unicode Text\"). Save it as \"CSV UTF-8 (Comma delimited)\" and run this again." };
  }
  const parsed = parseCsv(existing, CSV_APPEND_PARSE_LIMITS);
  if ("problem" in parsed) return { problem: `The CSV file ${parsed.problem}` };
  const records = parsed.records;
  let start = 0;
  while (start < records.length && isBlankRecord(records[start])) start += 1;
  let end = records.length;
  while (end > start && isBlankRecord(records[end - 1])) end -= 1;
  const header = start < end ? records[start] : [];
  const data = records.slice(start + 1, end);
  const emptyFile = header.length === 0;
  const eol = emptyFile ? "\r\n" : parsed.lineEnding;
  const bom = emptyFile || parsed.hadBom ? CSV_BOM : "";

  const headerKeys = header.map(csvNameKey);
  const seenHeader = new Set<string>();
  for (let h = 0; h < headerKeys.length; h += 1) {
    const key = headerKeys[h];
    if (!key) continue;
    if (seenHeader.has(key)) return { problem: `The CSV file names the column "${header[h].trim().slice(0, 60)}" twice in its first line, so which one a row's field belongs under can't be told. Rename one of them in the file and run this again.` };
    seenHeader.add(key);
  }

  // The fields the records bring: the named columns, else every key first seen first (never capped before the file's own are matched).
  let incoming: string[];
  if (options.columns && options.columns.length > 0) incoming = options.columns.map(String);
  else {
    incoming = [];
    const seen = new Set<string>();
    outer: for (const row of rows) {
      if (!isRecord(row)) continue;
      for (const key of Object.keys(row)) {
        if (seen.has(key)) continue;
        seen.add(key);
        incoming.push(key);
        if (incoming.length >= MAX_DISTINCT_RECORD_KEYS) break outer;
      }
    }
  }
  const added: string[] = [];
  const addedKeys = new Set<string>();
  for (const column of incoming) {
    const key = csvNameKey(column);
    if (!key) continue; // a blank (or whitespace) name never becomes, or fills, a column
    if (!seenHeader.has(key) && !addedKeys.has(key)) {
      added.push(column);
      addedKeys.add(key);
    }
  }
  const finalHeaderKeys = [...headerKeys, ...added.map(csvNameKey)];
  if (finalHeaderKeys.length > MAX_CSV_COLUMNS) {
    return { problem: `The new records would take the CSV file to ${finalHeaderKeys.length} columns; a Flow's CSV may have at most ${MAX_CSV_COLUMNS}. Name the columns to keep in the step's "columns".` };
  }
  if (added.length > 0 && header.length > 0 && data.some((r) => r.length > header.length)) {
    return { problem: `The CSV file has lines with more cells than its header has columns, so new columns can't be added at the end without landing under the wrong name. Give those cells a column name in the file's first line, or name only the file's own columns in the step's "columns".` };
  }

  // Which key of a record fills each column (a record's own spelling of the name); a blank header cell is filled by nothing.
  const sourceFor = finalHeaderKeys.map((key) => (key ? (incoming.find((c) => csvNameKey(c) === key) ?? null) : null));

  let dedupeIndex = -1;
  const seen = new Set<string>();
  if (options.dedupeColumn && options.dedupeColumn.trim()) {
    const want = csvNameKey(options.dedupeColumn);
    dedupeIndex = want ? finalHeaderKeys.indexOf(want) : -1;
    if (dedupeIndex < 0) return { problem: `The column to skip duplicates by, "${options.dedupeColumn.trim()}", isn't a column of the CSV file or of the new records. Pick one of its columns.` };
    if (dedupeIndex < header.length) {
      for (const record of data) {
        const value = record[dedupeIndex];
        if (typeof value === "string" && value.trim()) seen.add(csvValueKey(value));
      }
    }
  }

  const newRows: string[][] = [];
  let skipped = 0;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const cells = sourceFor.map((source) => (source === null ? "" : csvCellText(row[source])));
    if (dedupeIndex >= 0) {
      const value = cells[dedupeIndex];
      if (value.trim()) {
        const key = csvValueKey(value);
        if (seen.has(key)) {
          skipped += 1;
          continue;
        }
        seen.add(key);
      }
    }
    newRows.push(cells);
  }
  const columns = header.length > 0 ? [...header, ...added] : added;
  const unchanged = (alreadyAdded: boolean): CsvAppendResult => ({ text: existing, appended: 0, skipped_duplicates: skipped, rows_total: data.length, rows_before: data.length, columns: header, columns_added: [], already_added: alreadyAdded });

  // A replay: the file already ends with exactly these rows, cell for cell, as they would be written.
  if (newRows.length > 0 && data.length >= newRows.length) {
    const tail = data.slice(data.length - newRows.length);
    if (tail.every((record, r) => record.length === newRows[r].length && record.every((cell, c) => cell === newRows[r][c]))) return unchanged(true);
  }
  if (newRows.length === 0) return unchanged(false);

  const total = data.length + newRows.length;
  if (total > MAX_CSV_ROWS) {
    return { problem: `The CSV file has ${data.length} rows, and adding ${newRows.length} would take it past ${MAX_CSV_ROWS}, the most a Flow writes to one CSV. Start a new file (a Make a document step that makes a CSV), or move older rows out of this one.` };
  }
  const headerLine = [...header.map(quoteCsvText), ...added.map((a) => csvField(a))].join(",");
  const lines = [headerLine, ...data.map((r) => r.map(quoteCsvText).join(",")), ...newRows.map((r) => r.map(quoteCsvText).join(","))];
  const text = `${bom}${lines.join(eol)}${eol}`;
  if (new TextEncoder().encode(text).length > MAX_CSV_APPEND_OUTPUT_BYTES) {
    return { problem: `Adding these rows would take the CSV file past ${MAX_CSV_APPEND_OUTPUT_BYTES / (1024 * 1024)} MB, the most a Flow writes to one CSV. Start a new file (a Make a document step that makes a CSV), or move older rows out of this one.` };
  }
  return { text, appended: newRows.length, skipped_duplicates: skipped, rows_total: total, rows_before: data.length, columns, columns_added: added, already_added: false };
}
