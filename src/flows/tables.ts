/**
 * Reading and writing tables: CSV, TSV, JSON and friends to rows, and rows back to a file. Pure functions, no limits that
 * drop data quietly: anything changed or not understood is counted and said.
 */
import { itemValue } from "../engine/conditions.js";
import { looksLikeFormula } from "../lib/csv.js";

export type Row = Record<string, unknown>;

export const READ_FORMATS = ["auto", "csv", "tsv", "semicolon", "pipe", "json", "ndjson"] as const;
export const WRITE_FORMATS = ["csv", "tsv", "json", "ndjson", "markdown"] as const;
export const COLUMN_TYPES = ["keep", "text", "number", "yes_no", "date_dmy", "date_mdy", "date_iso"] as const;
export type ReadFormat = (typeof READ_FORMATS)[number];
export type WriteFormat = (typeof WRITE_FORMATS)[number];
export type ColumnType = (typeof COLUMN_TYPES)[number];

const DELIMITERS: Partial<Record<ReadFormat, string>> = { csv: ",", tsv: "\t", semicolon: ";", pipe: "|" };

/** Own property always, so a column called "__proto__" is only ever data. */
const row = (entries: Iterable<readonly [string, unknown]>): Row => Object.fromEntries(entries);
const isRow = (v: unknown): v is Row => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** More significant digits than a double keeps exactly: 15 always survive, so anything longer is at risk. */
const MAX_EXACT_DIGITS = 15;
const significantDigits = (numeral: string) => numeral.replace(/[eE].*$/, "").replace(/[^\d]/g, "").replace(/^0+/, "").length;

/**
 * JSON.parse, except a number too long to hold exactly (an account id, a card number, a 20-digit amount) stays as its
 * own digits, as text. `kept` counts them so the step can say so.
 */
function parseJson(text: string, kept = { count: 0 }): unknown {
  const keepLongNumbers = (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== "number" || !context?.source || significantDigits(context.source) <= MAX_EXACT_DIGITS) return value;
    kept.count += 1;
    return context.source;
  };
  return JSON.parse(text, keepLongNumbers as (key: string, value: unknown) => unknown);
}

/** RFC 4180 with any one-character delimiter. A quote only opens a quoted cell at the cell's start, as spreadsheets read it. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];
  let i = 0;
  const n = text.length;
  let lineStart = 0;
  while (i < n) {
    if (!line.length) lineStart = i;
    let cell = "";
    if (text[i] === '"') {
      const openedOn = lines.length + 1;
      i += 1;
      for (;;) {
        const close = text.indexOf('"', i);
        if (close < 0) throw new Error(`Record ${openedOn} opens a double quote that never closes, so its cells can't be told apart. Fix that line and try again.`);
        cell += text.slice(i, close);
        i = close + 1;
        if (text[i] !== '"') break;
        cell += '"';
        i += 1;
      }
    }
    const from = i;
    while (i < n && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i += 1;
    line.push(cell + text.slice(from, i));
    if (i < n && text[i] === delimiter) {
      i += 1;
      if (i === n) line.push("");
      else continue;
    }
    // A line with nothing on it at all is skipped; one that held "" is a record with one empty cell.
    const blank = i === lineStart;
    if (text[i] === "\r" && text[i + 1] === "\n") i += 1;
    i += 1;
    if (!blank) lines.push(line);
    line = [];
  }
  return lines;
}

/** The delimiter the header line uses most, outside its quotes. */
function sniffDelimiter(text: string): ReadFormat {
  const header = text.slice(0, 20_000).replace(/"(?:[^"]|"")*"/g, "").split(/\r\n|\n|\r/).find((l) => l.trim()) ?? "";
  const formats: ReadFormat[] = ["csv", "tsv", "semicolon", "pipe"];
  const count = (f: ReadFormat) => header.split(DELIMITERS[f] as string).length - 1;
  return formats.reduce((best, f) => (count(f) > count(best) ? f : best), "csv");
}

function detect(text: string): ReadFormat {
  const t = text.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      parseJson(t);
      return "json";
    } catch {
      const first = t.split(/\r?\n/, 1)[0] as string;
      try {
        if (isRow(parseJson(first))) return "ndjson";
      } catch {
        // Not one record a line either: say what is wrong with it as JSON.
      }
      return "json";
    }
  }
  return sniffDelimiter(text);
}

/** Unique, non-empty names for a header's cells. */
function columnNames(header: string[], width: number): string[] {
  const used = new Set<string>();
  return Array.from({ length: width }, (_, i) => {
    const base = (header[i] ?? "").trim() || `column_${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name); k += 1) name = `${base}_${k}`;
    used.add(name);
    return name;
  });
}

export interface ReadTable {
  rows: Row[];
  count: number;
  columns: string[];
  format: ReadFormat;
  notes: string[];
}

export function readTable(text: string, format: ReadFormat = "auto", recordsAt = ""): ReadTable {
  const body = text.replace(/^﻿/, "");
  if (!body.trim()) throw new Error("There's no data to read. Paste it in, or choose a file.");
  const as = format === "auto" ? detect(body) : format;
  const notes: string[] = [];
  const kept = { count: 0 };
  let rows: Row[];

  if (as === "json" || as === "ndjson") {
    let list: unknown;
    if (as === "ndjson") {
      list = body.split(/\r?\n/).flatMap((l, i) => {
        if (!l.trim()) return [];
        try {
          return [parseJson(l, kept)];
        } catch {
          throw new Error(`Line ${i + 1} isn't valid JSON.`);
        }
      });
    } else {
      try {
        list = parseJson(body, kept);
      } catch (err) {
        throw new Error(`This isn't valid JSON: ${(err as Error).message}`);
      }
      if (recordsAt) {
        list = itemValue(list, recordsAt);
        if (!Array.isArray(list)) throw new Error(`There's no list at "${recordsAt}" in this JSON.`);
      } else if (isRow(list)) {
        const lists = Object.entries(list).filter(([, v]) => Array.isArray(v));
        if (lists.length === 1) {
          notes.push(`Read the list in "${lists[0]![0]}".`);
          list = lists[0]![1];
        } else if (lists.length > 1) {
          throw new Error(`This JSON holds several lists (${lists.map(([k]) => k).join(", ")}). Name the one to read in "Where the records are".`);
        } else list = [list];
      }
    }
    if (!Array.isArray(list)) throw new Error("This JSON isn't a list of records.");
    rows = list.map((v) => (isRow(v) ? v : { value: v }));
    if (kept.count) notes.push(`${kept.count} ${kept.count === 1 ? "number was" : "numbers were"} too long to hold exactly, so ${kept.count === 1 ? "it is" : "they are"} kept as text, digit for digit.`);
  } else {
    const lines = parseDelimited(body, DELIMITERS[as] as string);
    const header = lines.shift() ?? [];
    const width = lines.reduce((w, l) => Math.max(w, l.length), header.length);
    const names = columnNames(header, width);
    if (width > header.length) notes.push(`Some lines have more cells than the header. The extra ones are in ${names.slice(header.length).join(", ")}.`);
    const short = lines.filter((l) => l.length < header.length).length;
    if (short) notes.push(`${short} ${short === 1 ? "line has" : "lines have"} fewer cells than the header. The missing ones are empty.`);
    rows = lines.map((l) => row(names.map((name, i) => [name, l[i] ?? ""])));
    return { rows, count: rows.length, columns: names, format: as, notes };
  }
  return { rows, count: rows.length, columns: columnsOf(rows), format: as, notes };
}

export function columnsOf(rows: readonly Row[]): string[] {
  const seen = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) seen.add(k);
  return [...seen];
}

// -- changing columns ---------------------------------------------------------

export interface ColumnRule {
  from: string;
  to?: string;
  type?: ColumnType;
}

/** A time after a date: "T10:00", " 10:00:00.123Z", "T23:30:00-08:00". A date's time is dropped, and counted. */
const TIME = /[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?/;
const TWO_DIGIT_YEAR = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2}$/;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function realDate(y: number, m: number, d: number): string | undefined {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? `${pad(y, 4)}-${pad(m)}-${pad(d)}` : undefined;
}

/** The value as `type`, or undefined when it can't honestly be one. Empty stays empty (null). */
export function convertValue(value: unknown, type: ColumnType): unknown {
  if (type === "keep") return value;
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return type === "text" ? "" : null;
  if (type === "text") return typeof value === "object" ? JSON.stringify(value) : String(value);
  const text = String(value).trim();
  if (type === "number") {
    if (typeof value === "number") return value;
    // "$1,234.50", "(50.00)" (an accountant's minus) and "12%" as 12; "1.234,50" is not guessed at.
    const m = /^(\()?([+-])?\s*[$€£¥]?\s*([+-])?(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*%?(\))?$/.exec(text);
    if (!m || (!m[4] && !m[5]) || Boolean(m[1]) !== Boolean(m[6]) || (m[2] && m[3])) return undefined;
    if (significantDigits(`${m[4] ?? ""}${m[5] ?? ""}`) > MAX_EXACT_DIGITS) return undefined;
    const digits = `${(m[4] ?? "0").replace(/,/g, "")}${m[5] ?? ""}`;
    const n = Number(digits);
    if (!m[5] && !Number.isSafeInteger(n)) return undefined;
    return m[1] || m[2] === "-" || m[3] === "-" ? -n : n;
  }
  if (type === "yes_no") {
    if (/^(yes|y|true|t|1|on)$/i.test(text)) return true;
    return /^(no|n|false|f|0|off)$/i.test(text) ? false : undefined;
  }
  const iso = new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:${TIME.source})?$`).exec(text);
  if (iso) return realDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(text);
  if (parts) {
    if (type === "date_iso") return undefined; // 03/04/2026 could be either: the person has to say which.
    const [a, b] = [Number(parts[1]), Number(parts[2])];
    const short = Number(parts[3]);
    const y = parts[3]!.length === 4 ? short : short + (short < 50 ? 2000 : 1900);
    return type === "date_dmy" ? realDate(y, b, a) : realDate(y, a, b);
  }
  // "3 March 2026", "3-Mar-2026", "March 3, 2026": the month is a word, so there is nothing to guess.
  const worded = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{4})$/i.exec(text);
  const american = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(text);
  const [day, month, year] = worded ? [worded[1], worded[2], worded[3]] : american ? [american[2], american[1], american[3]] : [];
  const m = month ? MONTHS.findIndex((name) => name.startsWith(month.toLowerCase())) : -1;
  return m < 0 ? undefined : realDate(Number(year), m + 1, Number(day));
}

export interface MappedRows {
  rows: Row[];
  count: number;
  columns: string[];
  /** Cells that couldn't be changed to the type asked for. They keep the value they had. */
  problem_count: number;
  /** What was changed in a way worth knowing: times dropped from dates, two-digit years read as a century. */
  notes: string[];
  problems: { row: number; column: string; value: unknown; wanted: ColumnType }[];
}

const has = (r: Row, key: string) => Object.prototype.hasOwnProperty.call(r, key);

export function mapColumns(rows: readonly unknown[], rules: readonly ColumnRule[], keepOthers = false): MappedRows {
  const named = rules.filter((r) => r.from?.trim());
  if (!named.length) throw new Error("Choose at least one column.");
  const records = rows.map((r) => (isRow(r) ? r : { value: r }));
  const targets = named.map((r) => r.to?.trim() || r.from);
  const twice = targets.find((t, i) => targets.indexOf(t) !== i);
  if (twice) throw new Error(`Two columns are both called "${twice}". Give one another name.`);
  if (records.length) {
    const head = (path: string) => path.split(".")[0] as string;
    const gone = named.filter((r) => !records.some((rec) => has(rec, r.from) || has(rec, head(r.from))));
    if (gone.length) throw new Error(`The data has no column called "${gone[0]!.from}". It has: ${columnsOf(records).slice(0, 30).join(", ")}.`);
  }
  const used = new Set(named.map((r) => r.from));
  const problems: MappedRows["problems"] = [];
  let problemCount = 0;
  let timesDropped = 0;
  let twoDigitYears = 0;
  const out = records.map((rec, index) => {
    const cells: [string, unknown][] = named.map((rule, i) => {
      const value = has(rec, rule.from) ? rec[rule.from] : itemValue(rec, rule.from);
      const type = rule.type ?? "keep";
      const converted = convertValue(value ?? null, type);
      if (converted !== undefined) {
        if (type.startsWith("date") && typeof value === "string" && converted !== null) {
          if (TIME.test(value.trim())) timesDropped += 1;
          if (TWO_DIGIT_YEAR.test(value.trim())) twoDigitYears += 1;
        }
        return [targets[i] as string, converted];
      }
      problemCount += 1;
      if (problems.length < 50) problems.push({ row: index + 1, column: rule.from, value, wanted: type });
      return [targets[i] as string, value];
    });
    const rest = keepOthers ? Object.entries(rec).filter(([k]) => !used.has(k) && !targets.includes(k)) : [];
    return row([...cells, ...rest]);
  });
  const notes: string[] = [];
  if (timesDropped) notes.push(`${timesDropped} ${timesDropped === 1 ? "date had a time" : "dates had times"}, which ${timesDropped === 1 ? "was" : "were"} dropped. Use "Leave as it is" to keep ${timesDropped === 1 ? "it" : "them"}.`);
  if (twoDigitYears) notes.push(`${twoDigitYears} ${twoDigitYears === 1 ? "date has" : "dates have"} a two-digit year: 00 to 49 were read as 2000 to 2049, 50 to 99 as 1950 to 1999. Check birth dates and far-off expiry dates.`);
  return { rows: out, count: out.length, columns: out.length ? columnsOf(out) : targets, problem_count: problemCount, notes, problems };
}

// -- writing a file -----------------------------------------------------------

export interface BuiltFile {
  filename: string;
  mime: string;
  text: string;
  count: number;
  columns: string[];
  notes: string[];
}

const FILE_TYPES: Record<WriteFormat, { ext: string; mime: string }> = {
  csv: { ext: "csv", mime: "text/csv;charset=utf-8" },
  tsv: { ext: "tsv", mime: "text/tab-separated-values;charset=utf-8" },
  json: { ext: "json", mime: "application/json" },
  ndjson: { ext: "ndjson", mime: "application/x-ndjson" },
  markdown: { ext: "md", mime: "text/markdown;charset=utf-8" },
};

const cellText = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** A plain file name: no folders, no control characters, and the right ending. */
export function fileName(name: string, format: WriteFormat): string {
  const { ext } = FILE_TYPES[format];
  const base = name.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, " ").replace(/\.(csv|tsv|json|ndjson|md)$/i, "").replace(/^[\s.]+/, "").trim().slice(0, 100);
  return `${base || "converted"}.${ext}`;
}

export function buildFile(
  rows: readonly unknown[],
  format: WriteFormat,
  name = "converted",
  options: { keepFormulas?: boolean } = {},
): BuiltFile {
  const records = rows.map((r) => (isRow(r) ? r : { value: r }));
  const columns = columnsOf(records);
  const notes: string[] = records.length ? [] : ["There were no records, so the file is empty."];
  let text: string;
  if (format === "json") text = `${JSON.stringify(records, null, 2)}\n`;
  else if (format === "ndjson") text = records.map((r) => `${JSON.stringify(r)}\n`).join("");
  else if (format === "markdown") {
    const cell = (v: unknown) => cellText(v).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r\n|\r|\n/g, "<br>");
    const line = (cells: string[]) => `| ${cells.join(" | ")} |\n`;
    text = line(columns.map(cell)) + line(columns.map(() => "---")) + records.map((r) => line(columns.map((c) => cell(has(r, c) ? r[c] : "")))).join("");
  } else {
    const delimiter = format === "tsv" ? "\t" : ",";
    const needsQuotes = format === "tsv" ? /["\t\r\n]/ : /[",\r\n]/;
    let guarded = 0;
    const cell = (v: unknown) => {
      let t = cellText(v);
      // A cell starting =, @ or a bare +/- can run as a formula when a spreadsheet opens it. A leading ' makes it text.
      if (!options.keepFormulas && typeof v !== "number" && looksLikeFormula(t)) {
        t = `'${t}`;
        guarded += 1;
      }
      if (t === "" && columns.length === 1) return '""'; // otherwise the line would be blank, and blank lines are skipped
      return needsQuotes.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const body = [columns.map(cell), ...records.map((r) => columns.map((c) => cell(has(r, c) ? r[c] : "")))].map((l) => l.join(delimiter)).join("\r\n");
    text = `﻿${body}\r\n`; // The mark makes Excel read accents properly.
    if (guarded) notes.push(`${guarded} ${guarded === 1 ? "cell" : "cells"} that a spreadsheet would run as a formula ${guarded === 1 ? "starts" : "start"} with ' so ${guarded === 1 ? "it stays" : "they stay"} text.`);
  }
  return { filename: fileName(name, format), mime: FILE_TYPES[format].mime, text, count: records.length, columns, notes };
}
