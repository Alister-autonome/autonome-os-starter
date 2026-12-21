/**
 * `{"$mime": {...}}` anywhere in a nango_proxy body is an email the engine
 * encodes: RFC 2822 text, base64url -- the shape Gmail's drafts and send
 * endpoints want under "raw". workflow_interpreter.py: build_raw_email,
 * encode_mime_values, and email.header.Header(subject, "utf-8").encode()
 * for a subject that isn't ASCII.
 *
 * Header injection is the one thing this has to refuse: a subject or an
 * address that resolved to text with a line break in it would otherwise
 * become a second header (Bcc: everyone). Line breaks in a header are a hard
 * stop, never quietly stripped.
 */
import { MIME_KEYS as VALIDATOR_MIME_KEYS } from "../lib/workflow-schema";
import { ValueError, bytesToBase64, compareCodePoints, isAscii, isDict, pyLen, pyStrip, utf8, isPy } from "./py";
import { normaliseRecipients } from "./safety";

export const MIME_KEYS = new Set(["to", "cc", "bcc", "reply_to", "subject", "text", "html"]);
if ([...MIME_KEYS].sort().join() !== [...VALIDATOR_MIME_KEYS].sort().join()) throw new Error("engine and validator disagree on MIME_KEYS");
export const MAX_MIME_BODY_CHARS = 100_000;

// email.quoprimime's header map: letters, digits and -!*+/ as themselves, a
// space as "_", every other byte as =XX.
const QP_SAFE = new Set(Array.from("-!*+/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789").map((c) => c.charCodeAt(0)));

function qpHeaderLength(bytes: Uint8Array): number {
  let n = 0;
  for (const b of bytes) n += QP_SAFE.has(b) || b === 0x20 ? 1 : 3;
  return n;
}

function qpHeaderEncode(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    if (QP_SAFE.has(b)) out += String.fromCharCode(b);
    else if (b === 0x20) out += "_";
    else out += `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return `=?utf-8?q?${out}?=`;
}

function b64HeaderLength(bytes: Uint8Array): number {
  return Math.ceil(bytes.length / 3) * 4;
}

function b64HeaderEncode(bytes: Uint8Array): string {
  return `=?utf-8?b?${bytesToBase64(bytes)}?=`;
}

const RFC2047_CHROME = "utf-8".length + 7;
/** email.header.MAXLINELEN: Header's default fold width. */
const MAXLINELEN = 78;
const PY_WS_LEFT = /^[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

/** str.splitlines(): every line boundary Python knows, a trailing one dropped. */
function splitlines(value: string): string[] {
  if (!value) return [];
  const parts = value.split(/\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/**
 * Charset.header_encode_lines: one encoding for the whole string -- base64 or
 * quoted-printable, whichever is SHORTER over all of it -- then split, by
 * character, into encoded words that fit each line's width.
 */
function headerEncodeLines(value: string, maxlengths: () => number): (string | null)[] {
  const all = utf8(value);
  const useB64 = b64HeaderLength(all) < qpHeaderLength(all);
  const length = useB64 ? b64HeaderLength : qpHeaderLength;
  const encode = (text: string): string => (text ? (useB64 ? b64HeaderEncode : qpHeaderEncode)(utf8(text)) : "");
  const lines: (string | null)[] = [];
  let current: string[] = [];
  let maxlen = maxlengths() - RFC2047_CHROME;
  for (const ch of value) {
    current.push(ch);
    if (length(utf8(current.join(""))) > maxlen) {
      current.pop();
      if (!lines.length && !current.length) lines.push(null);
      else lines.push(encode(current.join("")));
      current = [ch];
      maxlen = maxlengths() - RFC2047_CHROME;
    }
  }
  lines.push(encode(current.join("")));
  return lines;
}

/**
 * Header(subject, "utf-8").encode(), with email.header's _ValueFormatter:
 * encoded words joined by "\n " exactly as Python writes them, and a subject
 * with another kind of line break in it (U+2028, \v, ...) folded into a
 * continuation line the way Python folds it -- never a new header.
 */
function encodeHeaderUtf8(value: string): string {
  const out: string[] = [];
  let current: [string, string][] = [];
  const currentLength = (): number => current.reduce((n, [fws, part]) => n + fws.length + part.length, 0);
  const newline = (): void => {
    const end = current.length ? (current.pop() as [string, string]) : (["", ""] as [string, string]);
    if (!(end[0] === " " && end[1] === "")) current.push(end);
    if (currentLength() > 0) {
      const text = current.map(([fws, part]) => fws + part).join("");
      if (/^[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/.test(text) && out.length) out[out.length - 1] += text;
      else out.push(text);
    }
    current = [];
  };
  const feed = (fws: string, text: string): void => {
    let first = true;
    const lines = headerEncodeLines(text, () => {
      if (first) {
        first = false;
        return MAXLINELEN - currentLength();
      }
      return MAXLINELEN - 1;
    });
    const firstLine = lines.shift();
    if (firstLine === undefined) return;
    if (firstLine !== null) current.push([fws, firstLine]);
    if (!lines.length) return;
    const last = lines.pop() as string;
    newline();
    current.push([" ", last]);
    for (const line of lines) out.push(` ${line}`);
  };
  const lines = splitlines(value);
  feed("", lines.length ? lines[0] : "");
  for (const line of lines.slice(1)) {
    newline();
    feed(" ", ` ${line.replace(PY_WS_LEFT, "")}`);
  }
  if (lines.length > 1) newline();
  current.push([" ", ""]);
  newline();
  return out.join("\n");
}

/**
 * An email message the way Gmail's API wants one, written by hand so the
 * bytes are the same on every runtime -- the golden files compare them.
 * `spec` is the resolved {"$mime": {...}} value: to?/cc?/bcc?/reply_to?
 * (each follows send_email's "to" rule), subject (one line), and text or
 * html. "to" is optional because a DRAFT may have no recipient yet.
 */
export function buildRawEmail(spec: unknown): string {
  if (!isDict(spec)) throw new ValueError('"$mime" must be an object with "subject" and "text" (or "html")');
  const unknown = Object.keys(spec)
    .filter((k) => !MIME_KEYS.has(k))
    .sort(compareCodePoints);
  if (unknown.length) {
    throw new ValueError(`"$mime" has fields the engine doesn't know: ${unknown.join(", ")}. Use: ${[...MIME_KEYS].sort().join(", ")}`);
  }
  const lines: string[] = [];
  for (const [header, key] of [
    ["To", "to"],
    ["Cc", "cc"],
    ["Bcc", "bcc"],
    ["Reply-To", "reply_to"],
  ] as const) {
    const value = spec[key];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    try {
      lines.push(`${header}: ${normaliseRecipients(value)}`);
    } catch (err) {
      if (isPy(err, "ValueError")) throw new ValueError(err.message.split("send_email").join(`"$mime".${key}`));
      throw err;
    }
  }
  const subject = spec.subject;
  if (typeof subject !== "string" || !pyStrip(subject)) throw new ValueError('"$mime" needs a "subject"');
  if (subject.includes("\r") || subject.includes("\n")) throw new ValueError('"$mime".subject has a line break in it');
  lines.push(`Subject: ${isAscii(subject) ? subject : encodeHeaderUtf8(subject)}`);
  const { text, html } = spec;
  let body: string;
  let contentType: string;
  if (typeof html === "string" && pyStrip(html)) {
    body = html;
    contentType = "text/html";
  } else if (typeof text === "string") {
    body = text;
    contentType = "text/plain";
  } else {
    throw new ValueError('"$mime" needs a "text" (or "html") body');
  }
  const length = pyLen(body);
  if (length > MAX_MIME_BODY_CHARS) throw new ValueError(`"$mime" body is ${length} characters; the most is ${MAX_MIME_BODY_CHARS}`);
  lines.push("MIME-Version: 1.0");
  lines.push(`Content-Type: ${contentType}; charset="utf-8"`);
  lines.push("Content-Transfer-Encoding: base64");
  const encodedBody = bytesToBase64(utf8(body));
  const wrapped: string[] = [];
  for (let i = 0; i < encodedBody.length; i += 76) wrapped.push(encodedBody.slice(i, i + 76));
  const raw = `${lines.join("\r\n")}\r\n\r\n${wrapped.join("\r\n")}\r\n`;
  return bytesToBase64(utf8(raw)).replace(/\+/g, "-").replace(/\//g, "_");
}

/**
 * Replaces every {"$mime": {...}} inside a request body with the encoded
 * message. The marker is an object with exactly that one key, so nothing a
 * provider legitimately expects can collide with it.
 */
export function encodeMimeValues(value: unknown): unknown {
  if (isDict(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$mime") return buildRawEmail(value.$mime);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = encodeMimeValues(v);
    return out;
  }
  if (Array.isArray(value)) return value.map(encodeMimeValues);
  return value;
}
