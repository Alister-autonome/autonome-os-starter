/**
 * What every step driver receives, and the helpers they share. Each driver
 * takes the already-interpolated `config` and returns the value stored at
 * `steps.<id>.output` -- workflow_interpreter.py's STEP_DRIVERS contract.
 */
import { HTTPError, httpErrorMessage } from "../errors";
import type { CallSite, EngineHost, HttpResult } from "../host";
import { AttributeError, ValueError, pyGet, pyTypeName } from "../py";
import type { Clock } from "../templates";

export interface DriverContext {
  host: EngineHost;
  workflowId: string;
  dryRun: boolean;
  clock: Clock;
  /** Headers a person typed onto a connection, keyed by integration_id (the definition's provider_headers). */
  providerHeaders: Record<string, unknown>;
  /** This attempt's call site, for the host. */
  site: CallSite;
  /** send_email through the Mail block: this step's own approval was given in this run (run.ts approvedSends). */
  approvedSend?: boolean;
}

export type Driver = (config: unknown, ctx: DriverContext) => Promise<unknown>;

/**
 * raise_for_status_with_body: the response body is usually the ONLY thing
 * that explains what went wrong (a provider's real error code), so it goes
 * into the message -- and the full URL never does, only the path and query.
 */
export function raiseForStatus(res: HttpResult): void {
  if (res.status < 400) return;
  throw new HTTPError(res.status, httpErrorMessage(res.status, res.method, res.pathAndQuery, res.text), res.text, res.headers);
}

export function headerOf(res: HttpResult, name: string): string | null {
  const wanted = name.toLowerCase();
  for (const [k, v] of Object.entries(res.headers)) if (k.toLowerCase() === wanted) return v;
  return null;
}

/** `res.json() if "application/json" in content_type else res.text`. */
export function responseBody(res: HttpResult): unknown {
  const contentType = headerOf(res, "content-type") ?? "";
  if (!contentType.includes("application/json")) return res.text;
  if (res.json !== undefined) return res.json;
  try {
    return JSON.parse(res.text);
  } catch (err) {
    // requests' JSONDecodeError is a ValueError: never retried.
    throw new ValueError(`Expecting value: the answer said it was JSON and wasn't (${err instanceof Error ? err.message : "unreadable"})`);
  }
}

/** `str.upper()` on a value that must be a string (Python raises AttributeError otherwise). */
export function upper(value: unknown): string {
  if (typeof value !== "string") throw new AttributeError(`'${pyTypeName(value)}' object has no attribute 'upper'`);
  return value.toUpperCase();
}

/** `(config.get(key) or "")` style reads. */
export function get(config: unknown, key: string, fallback: unknown = null): unknown {
  return pyGet(config, key, fallback);
}
