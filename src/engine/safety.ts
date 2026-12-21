/**
 * CLAUDE.md rule 4, "the engine trusts nothing in a blueprint", on the
 * RESOLVED value -- the string that actually goes out, after every template
 * in it has been filled in. workflow_interpreter.py: safe_proxy_path,
 * assert_public_url, forward_headers, normalise_recipients, single_line,
 * reply_to_address, CUSTOM_SCRIPT_WORKER_RE, ALLOWED_STEP_TYPES.
 *
 * One helper, not a copy: where src/lib already holds the same rule, it is
 * imported and applied, and the engine's own sentence says why it refused.
 * Where the src/lib helper is looser than the Python on some input, the
 * stricter rule is applied as well (both must pass), and the difference is
 * written down in workers-plan.md.
 */
import { safeProxyPath as sharedSafeProxyPath } from "../lib/proxy-path";
import { isBaseUrlOverrideHeader, proxyHeaderNameProblem, RESERVED_PROXY_HEADERS as SHARED_RESERVED_PROXY_HEADERS } from "../lib/provider-headers";
import { ALLOWED_STEP_TYPES as VALIDATOR_STEP_TYPES, CUSTOM_SCRIPT_WORKER_RE as VALIDATOR_WORKER_RE, literalUrlProblem, MAX_EMAIL_RECIPIENTS as VALIDATOR_MAX_RECIPIENTS } from "../lib/workflow-schema";
import { PY_WS, ValueError, isDict, pyRepr, pyStr, pyStrip, pyTruthy } from "./py";

// ---------------------------------------------------------------------------
// nango_proxy.path
// ---------------------------------------------------------------------------

const WS_OR_BACKSLASH = new RegExp(`[${PY_WS}\\\\]`);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

/** posixpath.normpath, for an absolute path. */
function normpath(path: string): string {
  const leadingDouble = path.startsWith("//") && !path.startsWith("///");
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
      continue;
    }
    out.push(part);
  }
  return (leadingDouble ? "//" : "/") + out.join("/");
}

/**
 * The provider path a nango_proxy step may send.
 *
 * The proxy URL is built by concatenation -- `{nango}/proxy{path}` -- so a
 * path of "/../connection/<id>" would arrive at Nango as GET
 * /connection/<id>: Nango's OWN admin API, called with the instance-wide
 * secret key, returning a raw OAuth token. The same rule the app applies to
 * an agent's live reads and to a saved blueprint (src/lib/proxy-path.ts) is
 * applied here, at the moment the request is built, against the RESOLVED
 * value -- a template can put anything into a path.
 *
 * The Python adds the leading "/" when a path has none; so does this. The
 * shared helper then has the last word: a path passes only when it passes
 * both the Python's checks (whose sentences say why) and safeProxyPath.
 */
export function safeProxyPath(value: unknown): string {
  if (typeof value !== "string" || !pyStrip(value)) throw new ValueError("nango_proxy needs a path like /Sale/Invoice");
  let path = pyStrip(value);
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.startsWith("//") || path.startsWith("/\\")) throw new ValueError("nango_proxy path can't start with // -- that reads as a different host");
  if (WS_OR_BACKSLASH.test(path) || CONTROL.test(path)) throw new ValueError("nango_proxy path has whitespace or control characters in it");
  if (path.includes("..") || /%(?:2e|2f|5c)/i.test(path)) throw new ValueError("nango_proxy path can't climb out of the provider's API ('..' or an encoded separator)");
  if (path.includes("?") || path.includes("#")) throw new ValueError('nango_proxy path can\'t carry a query string -- put it in "query"');
  const normalised = normpath(path);
  if (!normalised.startsWith("/") || normalised.startsWith("/..")) throw new ValueError("nango_proxy path didn't normalise to a path inside the provider's API");
  if (path.length > 500) throw new ValueError("nango_proxy path is too long");
  // The shared rule, which every other caller applies. JS's \s and Python's
  // differ at the edges (U+0085 is whitespace to Python, U+FEFF to JS), so
  // requiring both refuses the union.
  if (sharedSafeProxyPath(path) === null) throw new ValueError("nango_proxy path has whitespace or control characters in it");
  return path;
}

// ---------------------------------------------------------------------------
// http_request.url
// ---------------------------------------------------------------------------

const PRIVATE_HOST_SUFFIXES = [".internal", ".local", ".localhost", ".lan", ".home.arpa", ".corp", ".intranet"];

/**
 * urllib.parse.urlsplit's scheme, hostname and port -- the parser the Python
 * checks with. `port` throws where urlsplit's .port raises (not digits, out
 * of range).
 */
function pythonUrlParts(url: string): { scheme: string; hostname: string; port: () => number | null } {
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : "";
  let rest = schemeMatch ? url.slice(schemeMatch[0].length) : url;
  const none = { scheme, hostname: "", port: () => null };
  if (!rest.startsWith("//")) return none;
  rest = rest.slice(2);
  const end = rest.search(/[/?#]/);
  const netloc = end === -1 ? rest : rest.slice(0, end);
  const hostinfo = netloc.slice(netloc.lastIndexOf("@") + 1);
  let hostname: string;
  let portText: string;
  if (hostinfo.includes("[")) {
    const bracketed = hostinfo.slice(hostinfo.indexOf("[") + 1);
    const close = bracketed.indexOf("]");
    hostname = close === -1 ? bracketed : bracketed.slice(0, close);
    const after = close === -1 ? "" : bracketed.slice(close + 1);
    portText = after.includes(":") ? after.slice(after.indexOf(":") + 1) : "";
  } else {
    const colon = hostinfo.indexOf(":");
    hostname = colon === -1 ? hostinfo : hostinfo.slice(0, colon);
    portText = colon === -1 ? "" : hostinfo.slice(colon + 1);
  }
  return {
    scheme,
    hostname: hostname.toLowerCase(),
    port: () => {
      if (!portText) return null;
      if (!/^[0-9]+$/.test(portText)) throw new ValueError(`Port could not be cast to integer value as ${pyRepr(portText)}`);
      const port = Number(portText);
      if (port > 65535) throw new ValueError("Port out of range 0-65535");
      return port;
    },
  };
}

function parseIPv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o <= 255) ? octets : null;
}

function parseIPv6(host: string): number[] | null {
  let text = host.replace(/^\[|\]$/g, "");
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  if (!/^[0-9a-f:.]+$/i.test(text) || !text.includes(":")) return null;
  const lastColon = text.lastIndexOf(":");
  const maybeV4 = text.slice(lastColon + 1);
  if (maybeV4.includes(".")) {
    // "::ffff:127.0.0.1": the dotted tail is the last two groups.
    const v4 = parseIPv4(maybeV4);
    if (!v4) return null;
    text = `${text.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string): number[] | null => {
    if (!s) return [];
    const groups = s.split(":");
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0]);
  const back = halves.length === 2 ? parse(halves[1]) : [];
  if (!head || !back) return null;
  const total = head.length + back.length;
  if (halves.length === 1 && total !== 8) return null;
  if (total > 8 || (halves.length === 2 && total > 7)) return null;
  return [...head, ...new Array<number>(8 - total).fill(0), ...back];
}

function inV4(o: number[], net: string, bits: number): boolean {
  const n = net.split(".").map(Number);
  const a = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
  const b = ((n[0] << 24) | (n[1] << 16) | (n[2] << 8) | n[3]) >>> 0;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

/** ipaddress.IPv4Address: not is_global, or multicast (Python 3.11.10+/3.12.4+ tables). */
function refusedV4(o: number[]): boolean {
  if (inV4(o, "192.0.0.9", 32) || inV4(o, "192.0.0.10", 32)) return false;
  const nets: [string, number][] = [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
    ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4], ["255.255.255.255", 32],
  ];
  return nets.some(([net, bits]) => inV4(o, net, bits));
}

function inV6(g: number[], prefix: number[], bits: number): boolean {
  for (let i = 0; i < 8 && bits > 0; i += 1) {
    const take = Math.min(16, bits);
    const mask = take === 16 ? 0xffff : (0xffff << (16 - take)) & 0xffff;
    if ((g[i] & mask) !== ((prefix[i] ?? 0) & mask)) return false;
    bits -= take;
  }
  return true;
}

/**
 * address_is_public for an IPv6 address: site-local fec0::/10 and NAT64
 * 64:ff9b::/96 are refused outright (64:ff9b::a9fe:a9fe is the metadata
 * address by another name); a mapped (::ffff:a.b.c.d) or 6to4 (2002:...)
 * address is judged by the IPv4 address inside it; anything else by
 * Python's is_global tables, and never multicast.
 */
function refusedV6(g: number[]): boolean {
  if (inV6(g, [0xfec0], 10) || inV6(g, [0x64, 0xff9b], 96)) return true;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return refusedV4([g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255]);
  if (g[0] === 0x2002) return refusedV4([g[1] >> 8, g[1] & 255, g[2] >> 8, g[2] & 255]);
  const allowed: [number[], number][] = [[[0x2001, 1, 0, 0, 0, 0, 0, 1], 128], [[0x2001, 1, 0, 0, 0, 0, 0, 2], 128], [[0x2001, 3], 32], [[0x2001, 4, 0x112], 48], [[0x2001, 0x20], 28], [[0x2001, 0x30], 28]];
  if (allowed.some(([p, b]) => inV6(g, p, b))) return false;
  const refused: [number[], number][] = [
    [[0, 0, 0, 0, 0, 0, 0, 1], 128], [[0, 0, 0, 0, 0, 0, 0, 0], 128], [[0x64, 0xff9b, 1], 48], [[0x100], 64], [[0x2001], 23],
    [[0x2001, 0xdb8], 32], [[0x3fff], 20], [[0xfc00], 7], [[0xfe80], 10], [[0xff00], 8],
  ];
  return refused.some(([p, b]) => inV6(g, p, b));
}

/** An address a public-URL step may never reach: private, loopback, link-local, reserved or multicast. */
export function isRefusedAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4) return refusedV4(v4);
  const v6 = parseIPv6(address);
  if (v6) return refusedV6(v6);
  return true; // not an address at all: refuse rather than guess
}

const PLAIN_ADDRESS = "write the address plainly: the scheme, the host and the path, nothing else";

function defaultPort(scheme: string): number {
  return scheme === "https" ? 443 : 80;
}

/**
 * A URL an http_request step may call: http(s), a public hostname that
 * resolves only to public addresses. Without this, a plan could ask for the
 * cloud metadata endpoint, a service on localhost, or Nango's admin API on
 * its internal address, and hand the body back into the run. Redirects are
 * not followed for the same reason (the host fetches with redirect:
 * "manual") -- a public URL that 302s to 169.254.169.254 is the oldest trick
 * in the book.
 *
 * The host that is checked has to be the host that is CALLED. Python's
 * urlsplit and the parser that sends the request can read a URL differently
 * ("http://nango.test\\@evil.example/" is evil.example to one and
 * nango.test to the other). So a backslash, whitespace or a control
 * character anywhere is refused, both parsers read the URL -- urlsplit, and
 * here the WHATWG parser a Worker's fetch uses, where the Python uses
 * urllib3 -- and they must agree on the scheme, the host and the port
 * before any host rule runs. The URL handed to fetch is the WHATWG one.
 *
 * A Worker cannot resolve DNS before fetching, so the "resolves only to
 * public addresses" half runs only when the host offers `resolve`; an
 * address written as the host is always judged as written.
 */
export async function assertPublicUrl(value: unknown, platformHosts: string[], resolve?: (host: string) => Promise<string[]>): Promise<string> {
  if (typeof value !== "string" || !pyStrip(value)) throw new ValueError("http_request needs a url");
  const url = pyStrip(value);
  if (WS_OR_BACKSLASH.test(url) || CONTROL.test(url)) {
    throw new ValueError(`http_request won't call a URL with a backslash, a space or a control character in it -- ${PLAIN_ADDRESS}`);
  }
  const parts = pythonUrlParts(url);
  if (parts.scheme !== "http" && parts.scheme !== "https") throw new ValueError(`http_request only calls http(s) URLs, not '${parts.scheme || "a bare path"}'`);
  let port: number | null;
  let other: URL;
  try {
    port = parts.port();
    other = new URL(url);
  } catch {
    throw new ValueError(`http_request couldn't read that URL -- ${PLAIN_ADDRESS}`);
  }
  const host = parts.hostname.replace(/\.+$/, "");
  const otherScheme = other.protocol.replace(/:$/, "").toLowerCase();
  const otherHost = other.hostname.toLowerCase().replace(/^\[+|\]+$/g, "").replace(/\.+$/, "");
  // WHATWG leaves out a port that is the scheme's default; urlsplit keeps it.
  const effective = (p: number | null): number | null => (p ? p : defaultPort(parts.scheme));
  const otherPort = other.port ? Number(other.port) : null;
  if (otherScheme !== parts.scheme || otherHost !== host || effective(otherPort) !== effective(port)) {
    throw new ValueError(`http_request won't call a URL that can be read as two different addresses -- ${PLAIN_ADDRESS}`);
  }
  if (!host || host === "localhost" || PRIVATE_HOST_SUFFIXES.some((s) => host.endsWith(s))) throw new ValueError("http_request won't call a local or internal hostname");
  if (platformHosts.some((p) => p && p.replace(/\.+$/, "") === host)) {
    throw new ValueError("http_request won't call the platform's own services -- use a nango_proxy step for a connected app");
  }
  // An address written as the host is judged as written, before any lookup.
  if ((parseIPv4(host) || parseIPv6(host)) && isRefusedAddress(host)) throw new ValueError(`http_request won't call ${host}: it is a private or reserved address`);
  // After the Python's own rules (so its words win when both refuse), the
  // validator's rule for a literal URL (workflow-schema.ts), applied to
  // the resolved one too: both must pass, so neither can be the looser.
  const saved = literalUrlProblem(url);
  if (saved) throw new ValueError(`http_request won't call that URL: it ${saved}`);
  if (resolve && !parseIPv4(host) && !parseIPv6(host)) {
    let addresses: string[];
    try {
      addresses = await resolve(host);
    } catch {
      throw new ValueError(`http_request couldn't resolve ${host}`);
    }
    if (!addresses.length) throw new ValueError(`http_request couldn't resolve ${host}`);
    for (const address of addresses) {
      if (isRefusedAddress(address)) throw new ValueError(`http_request won't call ${host}: it resolves to a private or reserved address`);
    }
  }
  return other.href;
}

// ---------------------------------------------------------------------------
// Headers on a proxied call.
// ---------------------------------------------------------------------------

/**
 * Headers a blueprint is never allowed to send to a provider. "Authorization"
 * is the one that matters: Nango's whole job is to attach the right
 * credential, and a forwarded Authorization header could arrive alongside --
 * or instead of -- the one Nango injected. The other two are Nango's own
 * routing headers.
 */
export const RESERVED_PROXY_HEADERS: ReadonlySet<string> = new Set(SHARED_RESERVED_PROXY_HEADERS);

/**
 * Renames headers so Nango's proxy actually passes them on: it forwards only
 * headers prefixed "Nango-Proxy-", stripping the prefix, and drops the rest
 * in silence (which cost a day on MYOB's "API key is inactive").
 *
 * It never invents a header, and it refuses the reserved ones outright --
 * and any header already prefixed by hand, which Nango would forward with
 * the prefix stripped ("Nango-Proxy-Authorization" arrives as Authorization
 * and replaces the credential Nango attached). The prefix is added here,
 * never written in a plan.
 */
export function forwardHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!pyTruthy(value)) continue;
    const clean = pyStrip(name);
    if (clean.toLowerCase().startsWith("nango-proxy-")) {
      const ownName = clean.slice("nango-proxy-".length);
      if (RESERVED_PROXY_HEADERS.has(pyStrip(ownName).toLowerCase())) {
        throw new ValueError(
          `A step tried to set the '${clean}' header on a proxied call. That reaches the app as '${ownName}', which belongs to the connection -- Nango attaches it. Remove it from the step's 'headers'.`,
        );
      }
      throw new ValueError(`A step set the header '${clean}' by hand. Write the header's own name ('${ownName}') in the step's 'headers' -- the platform adds the prefix itself.`);
    }
    // Nango's instruction to call another host with this connection's login:
    // never a plan's. (The frozen Python prefixes it, so Nango passes it to
    // the provider as an ordinary header; this engine and the validator refuse it.)
    if (isBaseUrlOverrideHeader(clean)) {
      throw new ValueError(`A step tried to set the '${clean}' header on a proxied call. That would send the call, with the connection's login, to a different address. Remove it from the step's 'headers'.`);
    }
    if (RESERVED_PROXY_HEADERS.has(clean.toLowerCase())) {
      throw new ValueError(
        `A step tried to set the '${clean}' header on a proxied call. That header belongs to the connection -- Nango attaches it -- and setting it here would change how the request is authenticated. Remove it from the step's 'headers'.`,
      );
    }
    // The validator's and a connection save's own rule (provider-headers.ts),
    // applied too: one rule, so the three places can't drift apart.
    const shared = proxyHeaderNameProblem(clean);
    if (shared) throw new ValueError(shared);
    out[`Nango-Proxy-${clean}`] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Email addresses and header lines.
// ---------------------------------------------------------------------------

/**
 * One well-formed address. Deliberately the Python's rule, not
 * email-senders.ts isEmailAddress: that one is structural only ("a@b"
 * passes) and is looser than what the engine has always refused.
 */
export const EMAIL_ADDRESS_RE = new RegExp(`^[^${PY_WS}@,;<>]+@[^${PY_WS}@,;<>]+\\.[^${PY_WS}@,;<>]+$`);
export const MAX_EMAIL_RECIPIENTS = 20;
if (VALIDATOR_MAX_RECIPIENTS !== MAX_EMAIL_RECIPIENTS) throw new Error("engine and validator disagree on MAX_EMAIL_RECIPIENTS");

function addressOf(candidate: string): string {
  if (!candidate.includes("<")) return candidate;
  return pyStrip(candidate.slice(candidate.lastIndexOf("<") + 1).replace(/>+$/, ""));
}

/** A header field is one line. A newline in a subject or from-address is a mistake or an attempt to add headers; either way it is a space. */
export function singleLine(value: unknown): string {
  return pyStrip(pyStr(value === null || value === undefined ? "" : value).replace(/[\r\n]+/g, " "));
}

/**
 * Who an email may go to: one to MAX_EMAIL_RECIPIENTS well-formed addresses,
 * as a comma-separated string. `to` is often a resolved template -- a
 * customer record's email field -- so it is checked here, on the value that
 * would actually be sent: a thousand addresses out of a provider response is
 * a mailing list, not a notification.
 */
export function normaliseRecipients(value: unknown): string {
  let candidates: string[];
  if (typeof value === "string") candidates = value.split(",").map((part) => pyStrip(part));
  else if (Array.isArray(value)) candidates = value.map((part) => pyStrip(pyStr(part)));
  else throw new ValueError('send_email needs "to": an address, or a list of them');
  candidates = candidates.filter((c) => c);
  if (!candidates.length) throw new ValueError('send_email has nobody to send to -- "to" resolved to nothing');
  if (candidates.length > MAX_EMAIL_RECIPIENTS) {
    throw new ValueError(`send_email would go to ${candidates.length} addresses; the most one step may send to is ${MAX_EMAIL_RECIPIENTS}`);
  }
  for (const candidate of candidates) {
    if (candidate.includes("\n") || candidate.includes("\r") || !EMAIL_ADDRESS_RE.test(addressOf(candidate))) {
      throw new ValueError(`send_email "to" contains ${pyRepr(candidate)}, which isn't an email address`);
    }
  }
  return candidates.join(", ");
}

/**
 * [address, null] for exactly one well-formed address on one line;
 * [null, reason] for something else; [null, null] for no reply-to at all. A
 * bad one is dropped with a reason rather than failing the email it rides on.
 */
export function replyToAddress(value: unknown): [string | null, string | null] {
  if (value === null || value === undefined || (typeof value === "string" && !pyStrip(value))) return [null, null];
  if (typeof value !== "string") return [null, "reply_to must be one email address"];
  const candidate = pyStrip(value);
  if (/[\n\r,;]/.test(candidate)) return [null, "reply_to must be one email address on one line"];
  if (!EMAIL_ADDRESS_RE.test(addressOf(candidate))) return [null, `reply_to ${pyRepr(candidate)} isn't an email address`];
  return [candidate, null];
}

// ---------------------------------------------------------------------------
// Custom steps and step types.
// ---------------------------------------------------------------------------

/**
 * A custom step is code this app stored for the company, named "cs_" plus 14
 * characters. The engine never runs it directly: it asks the app to, and the
 * app checks the worker belongs to this workflow's company. The validator's
 * own constant, imported.
 */
export const CUSTOM_SCRIPT_WORKER_RE = VALIDATOR_WORKER_RE;

/** The three step types run_steps handles itself, which have no driver. */
export const LIST_ONLY_STEP_TYPES = new Set(["for_each", "route", "branch"]);

/**
 * The closed list: every type the engine runs. check:route-guards asserts
 * the validator's list equals the Python engine's drivers; this asserts the
 * TypeScript engine's drivers equal the validator's list, at load time.
 */
export function assertStepTypesMatchValidator(driverTypes: Iterable<string>): void {
  const engine = new Set([...driverTypes, ...LIST_ONLY_STEP_TYPES]);
  const validator = new Set(VALIDATOR_STEP_TYPES);
  const missing = [...validator].filter((t) => !engine.has(t));
  const extra = [...engine].filter((t) => !validator.has(t));
  if (missing.length || extra.length) {
    throw new Error(`engine step types differ from ALLOWED_STEP_TYPES (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"})`);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return isDict(value);
}
