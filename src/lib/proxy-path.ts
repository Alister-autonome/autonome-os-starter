/**
 * The one rule for a provider path that goes through Nango's proxy.
 *
 * Three places send such a path -- an agent's live read (data-sources.ts),
 * a saved blueprint (workflow-schema.ts) and a custom step's connected-app
 * call (workers/tools-outbound) -- and the Python engine applies the same
 * rule at run time (workflow_interpreter.py safe_proxy_path). One copy here
 * so a fourth caller cannot get it slightly differently.
 *
 * The proxy URL is built by concatenation, and "/../connection/<id>"
 * concatenated onto ".../proxy" is Nango's OWN admin API, called with the
 * instance secret key. So: one leading slash, no traversal (encoded or
 * not), no scheme, no query -- a query belongs in its own field where a
 * fixed value can still win.
 */
export function safeProxyPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!path.startsWith("/")) return null;
  // "//host" and "/\host" are both read as protocol-relative URLs.
  if (path.startsWith("//") || path.startsWith("/\\")) return null;
  if (/[\s\\]/.test(path) || /[\x00-\x1f\x7f]/.test(path)) return null;
  if (path.includes("?") || path.includes("#")) return null;
  if (path.includes("..")) return null;
  if (/%(?:2e|2f|5c)/i.test(path)) return null;
  return path.length > 500 ? null : path;
}

export function isSafeProxyPath(value: unknown): boolean {
  return safeProxyPath(value) !== null;
}
