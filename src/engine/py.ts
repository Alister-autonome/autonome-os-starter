/**
 * The handful of Python behaviours the engine's OUTPUT depends on, written
 * down once so the port can be read side by side with
 * windmill/workflow_interpreter.py and still produce the same bytes.
 *
 * Why this file exists at all: the engine's results are compared, byte for
 * byte, against golden files recorded from the Python engine, and several of
 * those bytes come from Python itself rather than from anything the engine
 * decided -- `str()` of a list pasted into a prompt, `json.dumps` of a value
 * put into an email, `repr()` of a value in an error sentence, the class name
 * of an exception in a refusal. Getting those wrong would be a behaviour
 * change a customer can see (a different prompt, a different email), so they
 * are ported rather than approximated.
 *
 * Known, accepted differences (see workers-plan.md): a JavaScript number has
 * no int/float distinction, so a whole-number float Python would print as
 * "120.0" prints as "120" here; and a JavaScript object orders keys that look
 * like array indexes ("42") before other keys, where a Python dict keeps
 * insertion order.
 */

/** Python's whitespace (`str.isspace()`, which is also what `\s` matches in a str pattern). */
export const PY_WS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** Python's `\w` in a str pattern: letters, numbers (every Unicode number category) and "_". */
export const PY_WORD = "\\p{L}\\p{N}_";

const STRIP_RE = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
const WS_RUN_RE = new RegExp(`[${PY_WS}]+`, "g");

/** `str.strip()` with no argument. */
export function pyStrip(value: string): string {
  return value.replace(STRIP_RE, "");
}

const LSTRIP_RE = new RegExp(`^[${PY_WS}]+`);

/** `str.lstrip()` with no argument. */
export function pyLstrip(value: string): string {
  return value.replace(LSTRIP_RE, "");
}

/** `re.sub(r"\s+", " ", value)`. */
export function collapseWhitespace(value: string): string {
  return value.replace(WS_RUN_RE, " ");
}

const HAS_SURROGATE = /[\ud800-\udfff]/;

/** `len(s)`: code points, not UTF-16 units. */
export function pyLen(value: string): number {
  if (!HAS_SURROGATE.test(value)) return value.length;
  let n = 0;
  for (const _ of value) n += 1;
  return n;
}

/** `s[start:end]` over code points (non-negative bounds only; that is all the engine uses). */
export function pySlice(value: string, start: number, end?: number): string {
  if (!HAS_SURROGATE.test(value)) return value.slice(start, end);
  return Array.from(value).slice(start, end).join("");
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function isDict(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Python's `type(x).__name__` for a JSON-shaped value. */
export function pyTypeName(value: unknown): string {
  if (value === null || value === undefined) return "NoneType";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "string") return "str";
  if (Array.isArray(value)) return "list";
  return "dict";
}

// ---------------------------------------------------------------------------
// Exceptions. Each carries Python's class name, because "StepError: ..." and
// "ValueError: ..." are part of what a refused run says, and because the
// engine's retry rules branch on the class (a ValueError is never retried).
// ---------------------------------------------------------------------------

export class PyError extends Error {
  constructor(
    readonly pyName: string,
    message: string,
  ) {
    super(message);
    this.name = pyName;
  }
}

export class ValueError extends PyError {
  constructor(message: string) {
    super("ValueError", message);
  }
}

/** `str(KeyError("x"))` is "'x'" -- the key's repr -- and that is what reaches an error sentence. */
export class KeyError extends PyError {
  constructor(readonly key: string) {
    super("KeyError", pyRepr(key));
  }
}

export class IndexError extends PyError {
  constructor(message = "list index out of range") {
    super("IndexError", message);
  }
}

export class PyTypeError extends PyError {
  constructor(message: string) {
    super("TypeError", message);
  }
}

export class AttributeError extends PyError {
  constructor(message: string) {
    super("AttributeError", message);
  }
}

/**
 * Is `err` one of the engine's Python-named errors -- decided by NAME, not by
 * class identity, because a test runner or a bundler can load a module twice
 * and `instanceof` then quietly says no (a 404 would be retried).
 */
export function isPy(err: unknown, ...names: string[]): err is PyError {
  const name = err instanceof Error ? (err as { pyName?: unknown }).pyName : undefined;
  return typeof name === "string" && (names.length === 0 || names.includes(name));
}

/** `obj.get(key, default)` -- including the AttributeError Python raises when `obj` isn't a dict. */
export function pyGet(obj: unknown, key: string, fallback: unknown = null): unknown {
  if (!isDict(obj)) throw new AttributeError(`'${pyTypeName(obj)}' object has no attribute 'get'`);
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : fallback;
}

/** `obj[key]` on a dict -- KeyError when absent. */
export function pyItem(obj: unknown, key: string): unknown {
  if (!isDict(obj)) {
    if (obj === null || obj === undefined) throw new PyTypeError("'NoneType' object is not subscriptable");
    throw new PyTypeError(`'${pyTypeName(obj)}' object is not subscriptable`);
  }
  if (!Object.prototype.hasOwnProperty.call(obj, key)) throw new KeyError(key);
  return obj[key];
}

export function hasKey(obj: unknown, key: string): boolean {
  return isDict(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/** Python truthiness. (NaN is truthy in Python and falsy in JS; the engine never sees one from JSON.) */
export function pyTruthy(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0 || Number.isNaN(value);
  if (typeof value === "string") return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

// ---------------------------------------------------------------------------
// Numbers.
// ---------------------------------------------------------------------------

const PY_INT_RE = /^[+-]?\d+(?:_\d+)*$/;

/** `int(x)`. */
export function pyInt(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") {
    if (Number.isNaN(value)) throw new ValueError("cannot convert float NaN to integer");
    if (!Number.isFinite(value)) throw new PyError("OverflowError", "cannot convert float infinity to integer");
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const text = pyStrip(value);
    if (PY_INT_RE.test(text)) return Number(text.replace(/_/g, ""));
    throw new ValueError(`invalid literal for int() with base 10: ${pyRepr(value)}`);
  }
  throw new PyTypeError(`int() argument must be a string, a bytes-like object or a real number, not '${pyTypeName(value)}'`);
}

const PY_FLOAT_RE = /^[+-]?(?:(?:\d+(?:_\d+)*)?\.?\d+(?:_\d+)*(?:[eE][+-]?\d+(?:_\d+)*)?|\d+(?:_\d+)*\.(?:[eE][+-]?\d+(?:_\d+)*)?)$/;
const PY_FLOAT_SPECIAL_RE = /^([+-]?)(inf|infinity|nan)$/i;

/** `float(s)` for a string: null where Python raises ValueError. Unlike Number(), "" and "0x10" are not numbers. */
export function parsePyFloat(text: string): number | null {
  const t = pyStrip(text);
  const special = PY_FLOAT_SPECIAL_RE.exec(t);
  if (special) {
    if (special[2].toLowerCase() === "nan") return Number.NaN;
    return special[1] === "-" ? -Infinity : Infinity;
  }
  if (!PY_FLOAT_RE.test(t)) return null;
  const n = Number(t.replace(/_/g, ""));
  return Number.isNaN(n) ? null : n;
}

/** `float(x)`, raising as Python does. */
export function pyFloat(value: unknown): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const n = parsePyFloat(value);
    if (n === null) throw new ValueError(`could not convert string to float: ${pyRepr(value)}`);
    return n;
  }
  throw new PyTypeError(`float() argument must be a string or a real number, not '${pyTypeName(value)}'`);
}

/** `repr(float)` digits: shortest round-trip, fixed between 1e-4 and 1e16, else "1e+16" style. */
function floatRepr(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (!Number.isFinite(n)) return n < 0 ? "-inf" : "inf";
  const sign = n < 0 ? "-" : "";
  const [mantissa, expText] = Math.abs(n).toExponential().split("e");
  const exp = Number(expText);
  const digits = mantissa.replace(".", "");
  if (exp >= -4 && exp < 16) {
    if (exp >= 0) {
      const whole = digits.slice(0, exp + 1).padEnd(exp + 1, "0");
      const frac = digits.slice(exp + 1) || "0";
      return `${sign}${whole}.${frac}`;
    }
    return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  }
  const mant = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return `${sign}${mant}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
}

/** `str()`/`repr()` of a number. A whole number reads as a Python int (see the note at the top). */
export function pyNumber(n: number): string {
  if (Number.isInteger(n)) return Math.abs(n) < 1e21 ? String(n === 0 ? 0 : n) : BigInt(n).toString();
  return floatRepr(n);
}

/** `f"{n:,}"`: the number as Python writes it, with thousands separators in its whole part. */
export function pyThousands(n: number): string {
  const text = pyNumber(n);
  if (/e/.test(text) || !/^-?\d/.test(text)) return text;
  const [whole, frac] = text.split(".");
  const negative = whole.startsWith("-");
  const digits = negative ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${frac !== undefined ? `.${frac}` : ""}`;
}

/**
 * Two decimals of |n|, as Python rounds: the exact binary value, and an exact
 * tie to even. JavaScript's toFixed is exact too but sends a tie up. A tie is
 * only possible for a value with at most three binary fractional digits
 * (j/8, e.g. 0.125), and for such a value n*100 is exact, so that is the one
 * case checked -- checking n*100 for every value would find false ties, since
 * 2.675*100 rounds to exactly 267.5.
 */
function fixed2(n: number): string {
  const a = Math.abs(n);
  if (Number.isInteger(a * 8) && a < 2 ** 49) {
    const scaled = a * 100;
    if (scaled - Math.floor(scaled) === 0.5) {
      const down = Math.floor(scaled);
      return ((down % 2 === 0 ? down : down + 1) / 100).toFixed(2);
    }
  }
  return a.toFixed(2);
}

/** Python's round(n, 2). */
export function pyRound2(n: number): number {
  if (!Number.isFinite(n)) return n;
  const r = Number(fixed2(n));
  return n < 0 ? -r : r;
}

/** `f"{n:,.2f}"`. */
export function pyFixed2Thousands(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (!Number.isFinite(n)) return n < 0 ? "-inf" : "inf";
  const [whole, frac] = fixed2(n).split(".");
  return `${n < 0 ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
}

// ---------------------------------------------------------------------------
// repr / str / json.dumps.
// ---------------------------------------------------------------------------

const NON_PRINTABLE = new RegExp("[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Cn}\\p{Zl}\\p{Zp}\\p{Zs}]", "u");

function hex(cp: number, width: number): string {
  return cp.toString(16).padStart(width, "0");
}

/** `repr(str)`: single quotes unless the text has one and no double quote; Python's escapes. */
export function pyStrRepr(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of value) {
    const cp = ch.codePointAt(0) as number;
    if (ch === quote || ch === "\\") out += `\\${ch}`;
    else if (ch === "\t") out += "\\t";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (cp < 0x20 || cp === 0x7f) out += `\\x${hex(cp, 2)}`;
    else if (cp < 0x7f) out += ch;
    else if (ch !== " " && NON_PRINTABLE.test(ch)) {
      out += cp <= 0xff ? `\\x${hex(cp, 2)}` : cp <= 0xffff ? `\\u${hex(cp, 4)}` : `\\U${hex(cp, 8)}`;
    } else out += ch;
  }
  return out + quote;
}

/** `repr(x)` for a JSON-shaped value. */
export function pyRepr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return pyNumber(value);
  if (typeof value === "string") return pyStrRepr(value);
  if (Array.isArray(value)) return `[${value.map(pyRepr).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${pyStrRepr(k)}: ${pyRepr(v)}`)
      .join(", ")}}`;
  }
  return String(value);
}

/** `str(x)`: a string is itself; everything else is its repr. */
export function pyStr(value: unknown): string {
  return typeof value === "string" ? value : pyRepr(value);
}

function jsonString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    // ensure_ascii: everything outside printable ASCII as \uXXXX, lowercase
    // hex, astral characters as their surrogate pair -- as UTF-16 already is.
    else if (code < 0x20 || code > 0x7e) out += `\\u${hex(code, 4)}`;
    else out += ch;
  }
  return out + '"';
}

/** `json.dumps(x, default=str)` with Python's defaults: ", " and ": " separators, ASCII only. */
export function pyJsonDumps(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value < 0 ? "-Infinity" : "Infinity";
    return pyNumber(value);
  }
  if (typeof value === "string") return jsonString(value);
  if (Array.isArray(value)) return `[${value.map(pyJsonDumps).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${jsonString(k)}: ${pyJsonDumps(v)}`)
      .join(", ")}}`;
  }
  return jsonString(String(value));
}

// ---------------------------------------------------------------------------
// Comparison. Python's `==` and `<` across JSON values, because a condition
// compares whatever a provider returned with whatever a person typed.
// ---------------------------------------------------------------------------

/** Python `a == b`. A bool is an int (True == 1), a dict or list compares by contents. */
export function pyEq(a: unknown, b: unknown): boolean {
  const an = a === undefined ? null : a;
  const bn = b === undefined ? null : b;
  if (an === null || bn === null) return an === bn;
  const aNum = typeof an === "number" || typeof an === "boolean";
  const bNum = typeof bn === "number" || typeof bn === "boolean";
  if (aNum && bNum) return Number(an) === Number(bn);
  if (aNum || bNum) return false;
  if (typeof an === "string" || typeof bn === "string") return an === bn;
  if (Array.isArray(an) || Array.isArray(bn)) {
    if (!Array.isArray(an) || !Array.isArray(bn) || an.length !== bn.length) return false;
    return an.every((item, i) => pyEq(item, bn[i]));
  }
  if (isDict(an) && isDict(bn)) {
    const ak = Object.keys(an);
    if (ak.length !== Object.keys(bn).length) return false;
    return ak.every((k) => Object.prototype.hasOwnProperty.call(bn, k) && pyEq(an[k], bn[k]));
  }
  return false;
}

/** Compare two strings by code point, as Python does (UTF-16 order differs above U+FFFF). */
export function compareCodePoints(a: string, b: string): number {
  if (!HAS_SURROGATE.test(a) && !HAS_SURROGATE.test(b)) return a < b ? -1 : a > b ? 1 : 0;
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const d = (x[i].codePointAt(0) as number) - (y[i].codePointAt(0) as number);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

/** Python's ordering (`a < b`), -1/0/1, or TypeError where Python refuses (None, a dict, str against a number). */
export function pyCompare(a: unknown, b: unknown): number {
  const aNum = typeof a === "number" || typeof a === "boolean";
  const bNum = typeof b === "number" || typeof b === "boolean";
  if (aNum && bNum) {
    const x = Number(a);
    const y = Number(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (typeof a === "string" && typeof b === "string") return compareCodePoints(a, b);
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
      if (!pyEq(a[i], b[i])) return pyCompare(a[i], b[i]);
    }
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
  }
  throw new PyTypeError(`'<' not supported between instances of '${pyTypeName(a)}' and '${pyTypeName(b)}'`);
}

/** `html.escape(text, quote=True)`. */
export function htmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

/** `str.isascii()`. */
export function isAscii(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7f]*$/.test(text);
}

/** UTF-8 bytes to standard base64, without Buffer. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
