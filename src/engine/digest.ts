/**
 * The one repeating part of an email: a digest table. workflow_interpreter.py:
 * format_cell, humanise_field_name, cell_text, columns_from_rows,
 * render_digest_rows, apply_digest, visible_text, email_has_content.
 *
 * The template language deliberately can't loop. A digest ("here are the 14
 * invoices that went overdue today") is the one shape that genuinely needs
 * repetition, and it always needs the SAME repetition, so the loop lives
 * here, in reviewed code, with a fixed layout.
 */
import { coerceNumber, compareValue, hasPath, itemValue } from "./conditions";
import { AttributeError, ValueError, compareCodePoints, hasKey, htmlEscape, isDict, pyFixed2Thousands, pyGet, pyStr, pyStrip, pyThousands, pyTruthy, pyTypeName, isPy } from "./py";
import { resolvePath } from "./templates";
import { formatDayMonthYear, parseDateLoose, type RunZone } from "./time";

export const DIGEST_MARKER = "<!--autonome:digest-->";
/**
 * What a person writes for "the table goes here". The app turns it into
 * DIGEST_MARKER when it renders a saved template; an email step's OWN html
 * never passes through that, so the engine swaps it itself -- BEFORE
 * interpolation (see run.ts executeStep), so a value can't move or repeat it.
 */
export const DIGEST_PLACEHOLDER = "[[digest]]";

/**
 * One cell, per its column's "format" -- a NAMED format ("currency"), not a
 * format string, so a person in finance can read and approve it. Render-time
 * only: formatting earlier would turn numbers into text and every comparison
 * downstream would compare text (the bug that sent "No overdue invoices" over
 * $1.4M). Anything that can't be formatted falls back to the plain value.
 */
export function formatCell(value: unknown, fmt: unknown, symbol: unknown, zone: RunZone): string {
  if (value === null || value === undefined) return "";
  if (!pyTruthy(fmt) || fmt === "text") return pyStr(value);
  if (fmt === "currency" || fmt === "number" || fmt === "percent") {
    const number = coerceNumber(value);
    if (number === null) return pyStr(value);
    if (fmt === "currency") {
      // The minus goes outside the symbol -- "-$1,234.00", the way a statement writes it.
      return `${number < 0 ? "-" : ""}${pyStr(symbol)}${pyFixed2Thousands(Math.abs(number))}`;
    }
    // A percent is the number AS WRITTEN with a sign on it: 15 -> "15%", never 0.15 -> "15%".
    return fmt === "percent" ? `${pyThousands(number)}%` : pyThousands(number);
  }
  if (fmt === "date" || fmt === "datetime") {
    const parsed = parseDateLoose(value, zone);
    if (parsed === null) return pyStr(value);
    if (fmt === "date") return formatDayMonthYear(parsed);
    // Only the calendar day was kept, so a time comes from the original
    // text; anything not ISO-ish gets the date alone rather than an invented midnight.
    const text = typeof value === "string" ? value : "";
    const clock = text.length >= 16 && (text[10] === "T" || text[10] === " ") ? text.slice(11, 16) : "";
    return `${formatDayMonthYear(parsed)}${clock ? `, ${clock}` : ""}`;
  }
  return pyStr(value);
}

/** The most columns a digest invents for itself when none were named. */
export const MAX_INFERRED_DIGEST_COLUMNS = 8;

const CAMEL_BOUNDARY = new RegExp("(?<=[a-z0-9])(?=[A-Z])", "g");

/** "days_overdue" -> "Days overdue", "BalanceDueAmount" -> "Balance due amount". */
export function humaniseFieldName(name: unknown): string {
  const text = pyStr(name);
  let spaced = text.replace(CAMEL_BOUNDARY, " ").replace(/_/g, " ").replace(/-/g, " ");
  spaced = pyStrip(spaced.replace(/[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g, " "));
  return spaced ? spaced.slice(0, 1).toUpperCase() + spaced.slice(1).toLowerCase() : text;
}

/** One value as text a person can read -- never a repr with quotes and braces. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (isDict(value)) return Object.entries(value).map(([k, v]) => `${k}: ${cellText(v)}`).join(", ");
  if (Array.isArray(value)) return value.map(cellText).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return pyStr(value);
}

interface Column {
  label?: unknown;
  path?: unknown;
  format?: unknown;
  currency_symbol?: unknown;
  [k: string]: unknown;
}

/** The columns a digest with none named draws, from the rows' own top-level fields in first-seen order. */
export function columnsFromRows(items: unknown[]): Column[] {
  if (!items.length || !items.every(isDict)) return [];
  const names: string[] = [];
  for (const item of items.slice(0, 100) as Record<string, unknown>[]) {
    for (const key of Object.keys(item)) {
      // A key with a dot in it would read as two hops into the record.
      if (!names.includes(key) && !key.includes(".")) names.push(key);
    }
  }
  return names.slice(0, MAX_INFERRED_DIGEST_COLUMNS).map((n) => ({ label: humaniseFieldName(n), path: n }));
}

function availableFields(items: unknown[]): string[] {
  const names = new Set<string>();
  for (const item of items.slice(0, 100)) if (isDict(item)) for (const k of Object.keys(item)) names.add(k);
  return [...names].sort(compareCodePoints);
}

function keepWhere(row: unknown, cond: unknown): boolean {
  if (hasKey(cond, "and") && Array.isArray((cond as Record<string, unknown>).and)) {
    return ((cond as Record<string, unknown>).and as unknown[]).every((sub) => keepWhere(row, sub));
  }
  const op = pyGet(cond, "operator", "always");
  if (op === "always") return true;
  const actual = itemValue(row, pyGet(cond, "field"));
  if (actual === null && op !== "ne") return false;
  return compareValue(actual, op, pyGet(cond, "value"));
}

/**
 * One row per item, a fixed set of columns. "input" is the list (the same
 * key every list step uses; "items" is still read for plans saved before);
 * each column's "path" is a dotted path INTO ONE ITEM. "where" narrows the
 * rows without narrowing the list. A missing field on one item renders
 * empty; a column NO item has is a wrong name and fails loudly.
 *
 * Writes "_considered" and "_matched" into `digest` so send_email can report
 * them, as the Python does.
 */
export function renderDigestRows(digest: Record<string, unknown>, zone: RunZone): string {
  let raw: unknown;
  if (hasKey(digest, "input")) raw = digest.input;
  else if (hasKey(digest, "items")) raw = digest.items;
  else {
    // A digest that names no list at all is never what anyone meant; an
    // empty table is how that went unnoticed for so long.
    throw new ValueError(
      'This email has a summary table but no "input" -- nothing tells it which list of records to show. Set digest.input to the list, e.g. "{{ steps.<id>.output.items }}".',
    );
  }
  let items: unknown[] = pyTruthy(raw) ? (Array.isArray(raw) ? raw : [raw]) : [];
  const beforeWhere = items.length;
  digest._considered = beforeWhere;

  const where = digest.where;
  if (isDict(where)) {
    const operator = pyGet(where, "operator", "always");
    if (operator !== "always" || hasKey(where, "and")) {
      items = items.filter((row) => keepWhere(row, where));
      // A "where" that removed EVERY row, on rows that don't even carry the
      // field it filters on, is the wrong field name -- caught live: 283
      // invoices vanished and the email said "No overdue invoices".
      const whereField = where.field;
      if (beforeWhere > 0 && !items.length && pyTruthy(whereField)) {
        const sourceRaw = pyTruthy(digest.input) ? digest.input : pyTruthy(digest.items) ? digest.items : [];
        const sourceRows: unknown[] = Array.isArray(sourceRaw) ? sourceRaw : isDict(sourceRaw) ? Object.keys(sourceRaw) : typeof sourceRaw === "string" ? Array.from(sourceRaw) : [];
        const existsAnywhere = sourceRows.some((row) => itemValue(row, whereField) !== null);
        if (!existsAnywhere) {
          throw new ValueError(
            `This email's summary filters on "${pyStr(whereField)}", but not one of the ${beforeWhere} records it was given has a field called that -- so every record was dropped and the email would have gone out saying there was nothing to report. Check that name against what the previous step actually produces.`,
          );
        }
      }
    }
  }
  digest._matched = items.length;

  let fields = (pyTruthy(digest.fields) ? digest.fields : []) as Column[];
  if (!items.length) {
    const empty = pyTruthy(digest.empty_text) ? digest.empty_text : "Nothing to report.";
    return `<p style="margin:0 0 16px;color:#6a6a62">${htmlEscape(pyStr(empty))}</p>`;
  }
  if (!fields.length) {
    fields = columnsFromRows(items);
    if (!fields.length) {
      const lines = items.map((item) => `<li style="margin:0 0 6px">${htmlEscape(cellText(item))}</li>`).join("");
      return `<ul style="margin:0 0 16px;padding-left:20px">${lines}</ul>`;
    }
  }

  const alignOf = (f: Column): string => (pyGet(f, "format") === "currency" || pyGet(f, "format") === "number" ? "right" : "left");
  const head = fields
    .map(
      (f) =>
        `<th style="text-align:${alignOf(f)};padding:6px 10px 6px 0;border-bottom:1px solid #e6e6e2;font-size:13px;color:#6a6a62;font-weight:600">${htmlEscape(
          pyStr(pyTruthy(pyGet(f, "label")) ? f.label : pyTruthy(f.path) ? f.path : ""),
        )}</th>`,
    )
    .join("");

  // "Absent from every row" is a typo; "empty on every row" is a quiet day.
  const missing: string[] = [];
  for (const f of fields) {
    const path = pyGet(f, "path");
    if (!pyTruthy(path)) continue;
    if (!items.some((item) => hasPath(item, path as string))) {
      missing.push(`"${pyStr(pyTruthy(f.label) ? f.label : path)}" (reads "${pyStr(path)}")`);
    }
  }
  if (missing.length) {
    const one = missing.length === 1;
    throw new ValueError(
      `This email's summary has ${one ? "a column" : "columns"} nothing it was given has: ${missing.join(", ")}. Every row would have come out blank under ${
        one ? "that heading" : "those headings"
      }. The records it is summarising have: ${availableFields(items).join(", ") || "(no named fields at all)"}.`,
    );
  }

  const bodyRows = items.map((item) => {
    const cells = fields.map((f) => {
      const path = pyGet(f, "path");
      let value: unknown;
      try {
        value = pyTruthy(path) ? resolvePath({ item }, `item.${pyStr(path)}`) : item;
      } catch (err) {
        if (isPy(err, "KeyError", "IndexError", "ValueError")) value = null;
        else throw err;
      }
      const rendered =
        typeof value === "object" && value !== null
          ? cellText(value)
          : formatCell(value, pyGet(f, "format"), pyTruthy(pyGet(f, "currency_symbol")) ? f.currency_symbol : "$", zone);
      // Money right-aligns: a column of amounts that doesn't line up on the decimal point is a column nobody can scan.
      return `<td style="padding:8px 10px 8px 0;border-bottom:1px solid #f0f0ee;vertical-align:top;text-align:${alignOf(f)};font-variant-numeric:tabular-nums">${htmlEscape(rendered)}</td>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });
  return `<table style="width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px"><thead><tr>${head}</tr></thead><tbody>${bodyRows.join("")}</tbody></table>`;
}

/**
 * Swaps the digest marker a template leaves behind for real rows. A marker
 * with no digest config is dropped; digest config with no marker appends the
 * rows rather than silently dropping the data.
 */
export function applyDigest(html: unknown, config: Record<string, unknown>, zone: RunZone): string {
  if (typeof html !== "string") throw new AttributeError(`'${pyTypeName(html)}' object has no attribute 'replace'`);
  const text = html;
  const digest = config.digest;
  if (!isDict(digest)) return text.split(DIGEST_MARKER).join("");
  const rows = renderDigestRows(digest, zone);
  if (text.includes(DIGEST_MARKER)) return text.split(DIGEST_MARKER).join(rows);
  return text + rows;
}

const COMMENT_RE = new RegExp("<!--[\\s\\S]*?-->", "g");
const BLOCK_RE = new RegExp("<(style|script|head)\\b[\\s\\S]*?</\\1[\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]*>", "gi");
const ENTITY_SPACE_RE = /&(nbsp|#160|#xa0|zwnj|zwj|#8203);/gi;
const PY_WS_RUN = /[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

/** What a reader would actually see: the text left once comments, style/script/head, tags and blank entities are gone. Only for "is there anything in it at all". */
export function visibleText(html: string): string {
  let text = (html || "").replace(COMMENT_RE, " ");
  text = text.replace(BLOCK_RE, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(ENTITY_SPACE_RE, " ");
  return pyStrip(text.replace(PY_WS_RUN, " "));
}

/** An email says something when it has visible text, or at least a picture (a screenshot is the whole point of some emails). */
export function emailHasContent(html: string): boolean {
  return Boolean(visibleText(html)) || /<img\b[^>]*\bsrc[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*=/i.test(html || "");
}
