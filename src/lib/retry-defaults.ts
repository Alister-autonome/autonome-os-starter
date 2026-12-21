// FLOW: ported from the Beta (src/lib/retry-defaults.ts) unchanged.
/**
 * What the engine does about a failing step when the plan says nothing
 * (workflow_interpreter.py `is_retryable_read`, DEFAULT_READ_ATTEMPTS,
 * DEFAULT_READ_BACKOFF_MS; contract C9), in one place for the drawer and the
 * suggestions card. check:engine-doc pins these numbers to the engine's.
 *
 * - With no retry_policy, a READ -- a connected-app GET or HEAD, or a web
 *   GET -- tries up to 3 times, waiting 1 second then 2, and only when the
 *   failure is a hiccup: a 429, a 408, a 5xx, a timeout or a dropped
 *   connection. Anything else fails at once.
 * - With no retry_policy, anything else (a write, an email, an AI step) is
 *   tried once: a request that timed out may still have gone through.
 * - With a retry_policy, the step is tried up to max_attempts times, after
 *   any failure except the app turning the request down (a 4xx other than
 *   408 and 429) or a problem with the step's own settings. max_attempts 1
 *   is how a read's default retries are turned off.
 * - A 429 ("too many requests") waits longer either way: 10 seconds, then
 *   20, then 30 (an app's own Retry-After honoured up to 30; a step's own
 *   longer backoff_ms still wins), because
 *   most apps count per minute (engine 2026.10.06.1, RATE_LIMIT_BACKOFF_S
 *   in src/engine/run.ts; the write_loop_429_backs_off golden).
 *
 * No imports: the drawer runs this in the browser.
 */
export const DEFAULT_READ_ATTEMPTS = 3;
export const DEFAULT_READ_BACKOFF_MS = 1000;

/** Whether the engine retries this step on a hiccup when it has no retry_policy of its own. */
export function retriedByDefault(step: { type?: unknown; config?: unknown }): boolean {
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
  const method = String(config.method ?? "GET").toUpperCase();
  if (step.type === "nango_proxy") return method === "GET" || method === "HEAD";
  if (step.type === "http_request") return method === "GET";
  return false;
}

/**
 * A retry_policy with "only_when_busy": true (TypeScript engine,
 * 2026.10.06.2) is tried again ONLY when the app said it was busy: a 429,
 * or a 503 that carries a Retry-After in whole seconds -- an answer that
 * means nothing was done. A timeout, a dropped connection, a 500 or a 503
 * with no Retry-After fails at once, because a write may have landed and
 * sending it again makes a duplicate. The drafter, the single-step editor,
 * the catalog's notes and the plan suggestions give every retried write
 * this (RATE_LIMITED_WRITE_RETRY, rate-limit-words.ts). Pinned by the
 * write_retry_only_when_busy golden.
 */
export function retriesOnlyWhenBusy(step: { retry_policy?: unknown }): boolean {
  const policy = step.retry_policy;
  return Boolean(policy && typeof policy === "object" && (policy as Record<string, unknown>).only_when_busy === true);
}
