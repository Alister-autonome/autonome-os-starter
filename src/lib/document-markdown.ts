/**
 * The Markdown a "Make a document" step carries (usually what an Ask AI step
 * wrote), read into a small tree and written out as the two things the
 * customer's apps take: clean HTML for a Google Doc (Drive converts it), and
 * the paragraphs and runs of a Word document (docx.ts).
 *
 * Everything in the Markdown is DATA. It is never passed through as markup:
 * every piece of text is escaped where it is written out, raw HTML in the
 * Markdown stays visible text, images become their alt text (nothing is
 * fetched), and a link is kept only to an http(s) or mailto address --
 * `javascript:`, `data:` and anything else become plain text. No
 * dependencies, no regular expression that can backtrack over the whole
 * body: the block reader walks lines, the inline reader walks characters,
 * and every search for a closing mark looks at most a bounded window ahead,
 * so a 200,000-character body of unmatched `**` stays linear.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "br" };

export interface ListItem {
  c: Inline[];
  /** Lists nested under this item. */
  children: Block[];
}

export type Block =
  | { t: "heading"; level: number; c: Inline[] }
  | { t: "para"; c: Inline[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] }
  | { t: "code"; v: string }
  | { t: "quote"; c: Block[] }
  | { t: "hr" };

/** How far ahead a closing mark is looked for (emphasis, a link's parts, a code span). */
const LOOKAHEAD = 2000;
/** Nesting deeper than this (quotes in quotes, lists in lists) is read as plain text. */
const MAX_DEPTH = 8;
/**
 * How many characters all the look-aheads of one document may read between
 * them. Past it, marks that haven't closed yet stay as text: a body built to
 * make every "[" or "*" scan its whole window costs this much and no more.
 */
const SCAN_BUDGET = 4_000_000;
let scanLeft = SCAN_BUDGET;

/** A link this module keeps: http(s) or mailto, one token, no quote or angle bracket. Anything else is shown as text. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href || href.length > 2000) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\s"'<>`\\\x00-\x1f\x7f]/.test(href)) return null;
  if (/^https?:\/\/[^/?#]+/i.test(href)) return href;
  if (/^mailto:[^@]+@[^@]+$/i.test(href)) return href;
  return null;
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

const ESCAPABLE = "\\`*_{}[]()#+-.!|>~<";

function pushText(out: Inline[], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.t === "text") last.v += text;
  else out.push({ t: "text", v: text });
}

/** The index of `mark` at or after `from`, not escaped, within the lookahead, or -1. */
function findClosing(s: string, mark: string, from: number): number {
  if (scanLeft <= 0) return -1;
  const limit = Math.min(s.length, from + LOOKAHEAD);
  for (let j = from; j <= limit - mark.length; j += 1) {
    scanLeft -= 1;
    if (s[j] === "\\") {
      j += 1;
      continue;
    }
    if (s.startsWith(mark, j)) return j;
  }
  return -1;
}

/** The matching `]` for a `[` at `open`, nesting counted, within the lookahead, or -1. */
function findBracket(s: string, open: number): number {
  if (scanLeft <= 0) return -1;
  let depth = 0;
  const limit = Math.min(s.length, open + LOOKAHEAD);
  for (let j = open; j < limit; j += 1) {
    scanLeft -= 1;
    const ch = s[j];
    if (ch === "\\") {
      j += 1;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/** `(url "title")` starting at `open`: [url, index after ")"], or null. */
function readLinkTarget(s: string, open: number): [string, number] | null {
  if (s[open] !== "(" || scanLeft <= 0) return null;
  const limit = Math.min(s.length, open + LOOKAHEAD);
  let depth = 0;
  for (let j = open; j < limit; j += 1) {
    scanLeft -= 1;
    const ch = s[j];
    if (ch === "\\") {
      j += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        let inner = s.slice(open + 1, j).trim();
        // A title after the address ("url "title"") is dropped.
        const space = inner.search(/\s/);
        if (space !== -1) inner = inner.slice(0, space);
        if (inner.startsWith("<") && inner.endsWith(">")) inner = inner.slice(1, -1);
        return [inner, j + 1];
      }
    }
  }
  return null;
}

/** An email address for an autolink: one @, no space or angle bracket, a dot inside the domain. A scan, not a regex with two quantifiers over the same characters. */
function looksLikeAddress(text: string): boolean {
  if (text.length > 254 || /[\s<>]/.test(text)) return false;
  const at = text.indexOf("@");
  if (at <= 0 || at !== text.lastIndexOf("@")) return false;
  const domain = text.slice(at + 1);
  const dot = domain.indexOf(".");
  return dot > 0 && dot < domain.length - 1 && !domain.endsWith(".");
}

const isWordChar = (ch: string | undefined): boolean => Boolean(ch) && /[\p{L}\p{N}]/u.test(ch as string);

export function parseInlines(s: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  if (depth > MAX_DEPTH) {
    pushText(out, s);
    return out;
  }
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // Escapes, and a hard line break written as a backslash before a newline.
    if (ch === "\\" && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === "\n") {
        out.push({ t: "br" });
        i += 2;
        continue;
      }
      if (ESCAPABLE.includes(next)) {
        pushText(out, next);
        i += 2;
        continue;
      }
    }
    if (ch === "\n") {
      // Two spaces before a line end are a hard break; otherwise a soft one (a space).
      const prev = out[out.length - 1];
      if (prev && prev.t === "text" && prev.v.endsWith("  ")) {
        prev.v = trimEndOf(prev.v, " ");
        out.push({ t: "br" });
      } else pushText(out, " ");
      i += 1;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (s[i + run] === "`") run += 1;
      const fence = "`".repeat(run);
      const close = findClosing(s, fence, i + run);
      if (close !== -1) {
        out.push({ t: "code", v: s.slice(i + run, close).replace(/\n/g, " ").trim() });
        i = close + run;
        continue;
      }
      pushText(out, fence);
      i += run;
      continue;
    }
    // An image is its alt text: nothing is fetched into a document.
    if (ch === "!" && s[i + 1] === "[") {
      const close = findBracket(s, i + 1);
      const target = close !== -1 ? readLinkTarget(s, close + 1) : null;
      if (close !== -1 && target) {
        pushText(out, s.slice(i + 2, close));
        i = target[1];
        continue;
      }
    }
    if (ch === "[") {
      const close = findBracket(s, i);
      const target = close !== -1 ? readLinkTarget(s, close + 1) : null;
      if (close !== -1 && target) {
        const label = parseInlines(s.slice(i + 1, close), depth + 1);
        const href = safeHref(target[0]);
        if (href) out.push({ t: "link", href, c: label.length ? label : [{ t: "text", v: href }] });
        else for (const part of label) out.push(part);
        i = target[1];
        continue;
      }
    }
    // <https://...> and <someone@example.com>
    if (ch === "<") {
      const close = findClosing(s, ">", i + 1);
      if (close !== -1) {
        const inner = s.slice(i + 1, close);
        const href = safeHref(inner) ?? (looksLikeAddress(inner) ? safeHref(`mailto:${inner}`) : null);
        if (href) {
          out.push({ t: "link", href, c: [{ t: "text", v: inner }] });
          i = close + 1;
          continue;
        }
      }
    }
    // A bare web address, at a word boundary.
    if ((ch === "h" || ch === "H") && !isWordChar(s[i - 1]) && /^https?:\/\//i.test(s.slice(i, i + 8))) {
      let end = i;
      const limit = Math.min(s.length, i + 2000);
      while (end < limit && !/[\s<>"`]/.test(s[end])) end += 1;
      // Trailing punctuation belongs to the sentence, not the address.
      while (end > i && /[.,;:!?)\]'*_]/.test(s[end - 1])) end -= 1;
      const href = safeHref(s.slice(i, end));
      if (href) {
        out.push({ t: "link", href, c: [{ t: "text", v: href }] });
        i = end;
        continue;
      }
    }
    if (ch === "*" || ch === "_") {
      const double = s[i + 1] === ch;
      const mark = double ? ch + ch : ch;
      // "_" inside a word (snake_case) is text.
      const opensOk = ch === "*" || !isWordChar(s[i - 1]);
      const after = s[i + mark.length];
      if (opensOk && after !== undefined && after !== " " && after !== "\n") {
        let close = findClosing(s, mark, i + mark.length);
        // A single mark must not close on half of a double one.
        while (close !== -1 && !double && s[close + 1] === ch) close = findClosing(s, mark, close + 2);
        if (close !== -1 && close > i + mark.length && s[close - 1] !== " " && (ch === "*" || !isWordChar(s[close + mark.length]))) {
          const inner = parseInlines(s.slice(i + mark.length, close), depth + 1);
          out.push(double ? { t: "strong", c: inner } : { t: "em", c: inner });
          i = close + mark.length;
          continue;
        }
      }
      pushText(out, mark);
      i += mark.length;
      continue;
    }
    // Strikethrough reads as its text.
    if (ch === "~" && s[i + 1] === "~") {
      i += 2;
      continue;
    }
    pushText(out, ch);
    i += 1;
  }
  return out;
}

/** The plain text of some inlines (for a table's widths, a title, a check). */
export function inlineText(inlines: readonly Inline[]): string {
  return inlines.map((x) => (x.t === "text" || x.t === "code" ? x.v : x.t === "br" ? "\n" : inlineText(x.c))).join("");
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

// Every line test below is either a fixed-shape anchored pattern that can't
// backtrack over a run of spaces (FENCE_RE, LIST_RE's single "( *)" before a
// fixed marker, the setext underline), or a hand-written scan: a regex with
// two quantifiers over the same characters ("[ \t]+(.*?)[ \t]*$") is
// quadratic on a long run of spaces, and these bodies come from a model.
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_RE = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;

/** `text` without the run of `chars` at its end: a scan, never a backtracking regex. */
export function trimEndOf(text: string, chars = " \t"): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

function trimStartOf(text: string, chars = " \t"): string {
  let start = 0;
  while (start < text.length && chars.includes(text[start])) start += 1;
  return text.slice(start);
}

/** An ATX heading ("## Title ##"): its level and text, or null. ^ {0,3}#{1,6}(?:[ \t]|$), the rest trimmed by hand. */
function parseHeading(line: string): { level: number; text: string } | null {
  let i = 0;
  while (i < 3 && line[i] === " ") i += 1;
  let level = 0;
  while (line[i + level] === "#") {
    level += 1;
    if (level > 6) return null;
  }
  if (level === 0) return null;
  const after = line[i + level];
  if (after !== undefined && after !== " " && after !== "\t") return null;
  let text = trimEndOf(trimStartOf(line.slice(i + level)));
  // A closing run of #s, when it stands apart (or is all there is), isn't text.
  let j = text.length;
  while (j > 0 && text[j - 1] === "#") j -= 1;
  if (j === 0) text = "";
  else if (j < text.length && (text[j - 1] === " " || text[j - 1] === "\t")) text = trimEndOf(text.slice(0, j));
  return { level, text };
}

/** A thematic break: up to three spaces, then three or more of one of - * _, with only spaces or tabs between. */
function isRule(line: string): boolean {
  let i = 0;
  while (i < 3 && line[i] === " ") i += 1;
  const mark = line[i];
  if (mark !== "-" && mark !== "*" && mark !== "_") return false;
  let count = 0;
  for (; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === mark) count += 1;
    else if (ch !== " " && ch !== "\t") return false;
  }
  return count >= 3;
}

/** A table's separator row ("| --- | :-: |"): every cell dashes with optional colons. */
function isTableSeparator(line: string): boolean {
  let text = line.trim();
  if (!text.includes("-")) return false;
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  const cells = text.split("|");
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function indentOf(line: string): number {
  let n = 0;
  while (n < line.length && line[n] === " ") n += 1;
  return n;
}

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (text[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else current += text[i];
  }
  cells.push(current.trim());
  return cells;
}

function startsBlock(line: string, next: string | undefined): boolean {
  return parseHeading(line) !== null || isRule(line) || FENCE_RE.test(line) || LIST_RE.test(line) || /^ {0,3}>/.test(line) || (line.includes("|") && next !== undefined && isTableSeparator(next));
}

function parseList(lines: string[], start: number, depth: number): { block: Block; next: number } {
  const first = LIST_RE.exec(lines[start]) as RegExpExecArray;
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    const m = LIST_RE.exec(line);
    if (m && m[1].length === baseIndent && /\d/.test(m[2]) === ordered) {
      const text: string[] = [m[3]];
      const item: ListItem = { c: [], children: [] };
      i += 1;
      // Continuation lines and nested lists belong to this item.
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          // A blank line ends the list unless the next line is indented under it.
          if (i + 1 < lines.length && indentOf(lines[i + 1]) > baseIndent && lines[i + 1].trim()) {
            i += 1;
            continue;
          }
          break;
        }
        const nested = LIST_RE.exec(l);
        if (nested && nested[1].length > baseIndent) {
          if (depth < MAX_DEPTH) {
            const sub = parseList(lines, i, depth + 1);
            item.children.push(sub.block);
            i = sub.next;
          } else {
            text.push(nested[3]);
            i += 1;
          }
          continue;
        }
        if (nested || (indentOf(l) <= baseIndent && startsBlock(l, lines[i + 1]))) break;
        text.push(l.trim());
        i += 1;
      }
      item.c = parseInlines(text.join("\n"), 0);
      items.push(item);
      continue;
    }
    break;
  }
  return { block: { t: "list", ordered, start: ordered ? Math.min(Number(first[2].replace(/\D/g, "")) || 1, 1_000_000) : 1, items }, next: i };
}

function parseLines(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith(marker)) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1; // the closing fence (or the end)
      blocks.push({ t: "code", v: body.join("\n") });
      continue;
    }
    const heading = parseHeading(line);
    if (heading) {
      blocks.push({ t: "heading", level: heading.level, c: parseInlines(heading.text, 0) });
      i += 1;
      continue;
    }
    if (isRule(line)) {
      blocks.push({ t: "hr" });
      i += 1;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && lines[i].trim() && /^ {0,3}>/.test(lines[i])) {
        inner.push(lines[i].replace(/^ {0,3}> ?/, ""));
        i += 1;
      }
      blocks.push(depth < MAX_DEPTH ? { t: "quote", c: parseLines(inner, depth + 1) } : { t: "para", c: parseInlines(inner.join("\n"), 0) });
      continue;
    }
    if (LIST_RE.test(line)) {
      const { block, next } = parseList(lines, i, depth);
      blocks.push(block);
      i = next;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const head = splitRow(line).map((cell) => parseInlines(cell, 0));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitRow(lines[i]).map((cell) => parseInlines(cell, 0));
        // Every row as wide as the header: short rows are padded, long ones cut.
        while (cells.length < head.length) cells.push([]);
        rows.push(cells.slice(0, head.length));
        i += 1;
      }
      blocks.push({ t: "table", head, rows });
      continue;
    }
    // A paragraph: lines until a blank one or another block.
    const para: string[] = [line.trimStart()];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) {
      // "Title\n=====" (or ---) underlines a heading.
      if (/^ {0,3}=+[ \t]*$/.test(lines[i]) || /^ {0,3}-+[ \t]*$/.test(lines[i])) break;
      para.push(lines[i]);
      i += 1;
    }
    if (i < lines.length && /^ {0,3}(=+|-+)[ \t]*$/.test(lines[i]) && lines[i].trim()) {
      blocks.push({ t: "heading", level: lines[i].trim().startsWith("=") ? 1 : 2, c: parseInlines(para.join("\n"), 0) });
      i += 1;
      continue;
    }
    blocks.push({ t: "para", c: parseInlines(trimEndOf(para.join("\n")), 0) });
  }
  return blocks;
}

/** Markdown to blocks. Tabs count as four spaces; any line ending is a newline. */
export function parseMarkdown(markdown: string): Block[] {
  scanLeft = SCAN_BUDGET;
  const text = markdown.replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
  return parseLines(text.split("\n"), 0);
}

// ---------------------------------------------------------------------------
// HTML (for a Google Doc: Drive converts an uploaded HTML file)
// ---------------------------------------------------------------------------

/** Text as HTML text or an attribute value: every character that means something in HTML is escaped. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function inlinesHtml(inlines: readonly Inline[]): string {
  return inlines
    .map((x) => {
      switch (x.t) {
        case "text":
          return escapeHtml(x.v);
        case "strong":
          return `<strong>${inlinesHtml(x.c)}</strong>`;
        case "em":
          return `<em>${inlinesHtml(x.c)}</em>`;
        case "code":
          return `<code style="font-family:'Courier New',monospace">${escapeHtml(x.v)}</code>`;
        case "link":
          // safeHref already allowed only http(s) and mailto; the address is escaped as an attribute anyway.
          return `<a href="${escapeHtml(x.href)}">${inlinesHtml(x.c)}</a>`;
        case "br":
          return "<br>";
        default:
          return "";
      }
    })
    .join("");
}

function blocksHtml(blocks: readonly Block[]): string {
  return blocks
    .map((b) => {
      switch (b.t) {
        case "heading":
          return `<h${b.level}>${inlinesHtml(b.c)}</h${b.level}>`;
        case "para":
          return `<p>${inlinesHtml(b.c)}</p>`;
        case "list": {
          const tag = b.ordered ? "ol" : "ul";
          const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : "";
          return `<${tag}${start}>${b.items.map((item) => `<li>${inlinesHtml(item.c)}${blocksHtml(item.children)}</li>`).join("")}</${tag}>`;
        }
        case "table": {
          const cell = (tag: "th" | "td", c: Inline[]) => `<${tag} style="border:1px solid #999;padding:4px 8px;text-align:left;vertical-align:top">${inlinesHtml(c)}</${tag}>`;
          const head = `<tr>${b.head.map((c) => cell("th", c)).join("")}</tr>`;
          const rows = b.rows.map((r) => `<tr>${r.map((c) => cell("td", c)).join("")}</tr>`).join("");
          return `<table style="border-collapse:collapse">${head}${rows}</table>`;
        }
        case "code":
          return `<pre style="font-family:'Courier New',monospace">${escapeHtml(b.v)}</pre>`;
        case "quote":
          return `<blockquote style="margin-left:24px;color:#555">${blocksHtml(b.c)}</blockquote>`;
        case "hr":
          return "<hr>";
        default:
          return "";
      }
    })
    .join("\n");
}

/** A whole HTML document for Drive to convert into a Google Doc. The title is escaped like everything else. */
export function markdownToHtml(markdown: string, title: string): string {
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>\n${blocksHtml(parseMarkdown(markdown))}\n</body></html>\n`;
}
