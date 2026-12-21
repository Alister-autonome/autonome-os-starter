/**
 * Extra headers a specific connection should send, set by hand.
 *
 * Some APIs want the app's own key as well as the end user's login -- MYOB
 * wants "x-myobapi-key" alongside the token. Nango handles that: its
 * providers.yaml says which header the provider expects and fills in the
 * value from the integration.
 *
 * The engine used to do it too, reading the client id out of Nango's API and
 * sending the header itself, as cover for a substitution we believed was
 * broken. It was not broken. Both mechanisms worked, which is precisely why
 * it took a week to see: a request that arrives correct proves ONE of them
 * did its job and says nothing about which. Every wrong turn in that week
 * came from two things filling in the same header and no way to tell them
 * apart.
 *
 * So there is one now, and it is Nango's -- a provider quirk belongs in
 * provider config, where it can be edited and restarted, rather than in an
 * app that has to be redeployed to learn about a new API.
 *
 * What remains here is the escape hatch: a header typed onto a connection by
 * hand. It is unambiguous (somebody meant it), it needs no lookup and no API
 * call, and it covers the case where a provider is not described properly in
 * providers.yaml yet. Nothing computes a value; nothing guesses.
 */

/**
 * The headers the engine refuses on a proxied call (workflow_interpreter.py
 * `forward_headers`, `RESERVED_PROXY_HEADERS`): the three Nango reads for
 * itself, and any name already carrying Nango's forwarding prefix -- Nango
 * strips "Nango-Proxy-" and hands the rest to the provider, so
 * "Nango-Proxy-Authorization" would arrive as Authorization and replace the
 * credential Nango attached. The prefix is the engine's to add. A sentence
 * for a person, or null when the name is fine. One copy: the validator
 * (a step's `headers`) and the connection settings save both call it.
 */
export const RESERVED_PROXY_HEADERS = ["authorization", "provider-config-key", "connection-id"] as const;

/**
 * Nango's own instruction to send a call to a DIFFERENT host than the
 * provider's API (its proxy reads "base-url-override" for itself). Set by a
 * plan, it would carry the connection's credential to any address, so no
 * plan, step or connection may name it, in any case or with underscores for
 * hyphens. Only the app sets it, to ONE fixed address in code
 * (document-create.ts DOCUMENT_API_BASES, added by the Workers host).
 */
export const BASE_URL_OVERRIDE_HEADER = "base-url-override";

export function isBaseUrlOverrideHeader(name: string): boolean {
  return name.trim().toLowerCase().replace(/_/g, "-") === BASE_URL_OVERRIDE_HEADER;
}

export function proxyHeaderNameProblem(name: string): string | null {
  const clean = name.trim();
  const lower = clean.toLowerCase();
  if (isBaseUrlOverrideHeader(clean)) {
    return `The "${clean}" header would tell the platform to send this call, with the connection's login, to a different address. Only the app sets it. Remove it.`;
  }
  if (lower.startsWith("nango-proxy-")) {
    const own = clean.slice("nango-proxy-".length);
    if ((RESERVED_PROXY_HEADERS as readonly string[]).includes(own.trim().toLowerCase())) {
      return `The header "${clean}" would reach the app as "${own}", which belongs to the connection. Nango attaches it. Remove it.`;
    }
    return `Write the header's own name ("${own}") rather than "${clean}". The platform adds that prefix itself.`;
  }
  if ((RESERVED_PROXY_HEADERS as readonly string[]).includes(lower)) {
    return `The "${clean}" header belongs to the connection. Nango attaches it, and setting it here would change how the request is authenticated. Remove it.`;
  }
  return null;
}

export interface ConnectionForHeaders {
  integration_id: string;
  provider: string;
  metadata?: Record<string, unknown>;
}

/**
 * Headers set by hand on the connection.
 *
 * Forgiving about shape on purpose -- this is the escape hatch someone
 * reaches for when nothing else worked, and "you nested it one level too
 * deep" is a cruel thing to discover an hour later. Both of these work:
 *
 *   { "headers": { "x-myobapi-key": "..." } }
 *   { "x-myobapi-key": "..." }
 *
 * A bare top-level key counts as a header when it contains a hyphen, which
 * every real header name does and no sensible "{{ connection.x.y }}"
 * reference would (a dotted path can't reach one anyway).
 */
export function headersFromMetadata(metadata: Record<string, unknown> | undefined): Record<string, string> {
  if (!metadata) return {};
  const out: Record<string, string> = {};

  for (const [key, value] of Object.entries(metadata)) {
    if (key.includes("-") && typeof value === "string" && value.trim()) {
      out[key.toLowerCase()] = value;
    }
  }

  const nested = metadata.headers;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    for (const [key, value] of Object.entries(nested as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) out[key.toLowerCase()] = value;
    }
  }

  return out;
}

/**
 * What the engine should send for each connection, on top of whatever Nango
 * adds itself. Only hand-set headers -- nothing here can fail, so nothing can
 * stop them being sent.
 */
/** What a masked header value looks like on the way to a browser: bullets plus the last two characters, enough to recognise, not enough to use. */
const MASK = "••••";

export function isMaskedHeaderValue(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(MASK);
}

function maskOne(value: string): string {
  return `${MASK}${value.length > 6 ? value.slice(-2) : ""}`;
}

/**
 * The metadata a browser may see. Header values are credentials -- the
 * README calls them "a real credential value" -- so they never leave the
 * server in full. Everything else (reminder_days, copy_to) is a setting and
 * goes out as it is.
 */
export function maskHeaderValues(metadata: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (key === "headers" && value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" && v.trim() ? maskOne(v) : v]),
      );
    } else if (key.includes("-") && typeof value === "string" && value.trim()) {
      out[key] = maskOne(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** The reverse: a masked value coming back from a browser means "keep what is stored", never "store the bullets". */
export function unmaskHeaderValues(incoming: Record<string, unknown>, existing: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...incoming };
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "headers" && value && typeof value === "object" && !Array.isArray(value)) {
      const storedHeaders = (existing.headers && typeof existing.headers === "object" ? existing.headers : {}) as Record<string, unknown>;
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, isMaskedHeaderValue(v) && typeof storedHeaders[k] === "string" ? storedHeaders[k] : v]),
      );
    } else if (isMaskedHeaderValue(value) && typeof existing[key] === "string") {
      out[key] = existing[key];
    }
  }
  return out;
}

/**
 * The metadata a running workflow may read through `{{ connection.<app>.x }}`.
 *
 * Header values are stripped. They travel to the engine separately as
 * `provider_headers`, which only run_nango_proxy reads and only ever puts
 * on a request to Nango. Left in here, `{{ connection.myob.x-myobapi-key }}`
 * would resolve inside an email body or an http_request URL, which is a
 * credential leaving through the plan -- the one thing the plan must never
 * be able to do.
 */
export function withoutHeaderValues(metadata: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (key === "headers") continue;
    if (key.includes("-") && typeof value === "string") continue;
    out[key] = value;
  }
  return out;
}

/**
 * The typed headers keyed by CONNECTION id, which is how the engine inside
 * the app attaches them (engine-host.ts `nangoProxy`): a call gets the
 * headers of the connection it actually goes through, never another
 * connection's of the same app -- a colleague's own MYOB key must not ride
 * on the Team MYOB file's call.
 */
export function resolveProviderHeadersByConnection(connections: (ConnectionForHeaders & { id: string })[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const connection of connections) {
    const manual = headersFromMetadata(connection.metadata);
    if (Object.keys(manual).length > 0) out[connection.id] = manual;
  }
  return out;
}

/**
 * Keyed by integration_id: the shape the frozen Windmill script reads
 * (`provider_headers`, run_nango_proxy). Its callers hand it only the
 * connections the plan may use (engine-calls.ts `providerHeadersFor`).
 */
export function resolveProviderHeaders(connections: ConnectionForHeaders[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const connection of connections) {
    const manual = headersFromMetadata(connection.metadata);
    if (Object.keys(manual).length > 0) {
      out[connection.integration_id] = manual;
    }
  }
  return out;
}

export interface HeaderDiagnostic {
  header: string;
  source: "your settings";
}

/** What this app would add for one connection, and where it came from. */
export function diagnoseProviderHeaders(connection: ConnectionForHeaders): HeaderDiagnostic[] {
  return Object.keys(headersFromMetadata(connection.metadata)).map((header) => ({ header, source: "your settings" }));
}
