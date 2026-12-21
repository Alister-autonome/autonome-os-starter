/**
 * The interpreter: workflow_interpreter.py's execute_step, run_steps,
 * run_for_each_step, run_route_step, run_branch_step, claim_dedupe_key,
 * approval_prompt, report_pause, report_run and main(), in that file's order
 * of ideas. Every outside effect goes through the EngineHost (host.ts).
 *
 * Every plan is a blueprint -- data, not code -- and this one interpreter
 * executes all of them. That is the product's safety story: nothing a plan
 * says can make the engine do something this file doesn't already do.
 */
import { documentSourceProblem } from "../lib/document-step";
import { readFileSourceProblem } from "../lib/read-file-step";
import { rateLimitSentence } from "../lib/rate-limit-words";
import { fileSourceProblems, type FileSourceProblem } from "../lib/file-provenance";
import { batchedConfig, chunkCount, planBatch, type BatchPlan } from "../lib/batch-writes";
import { MAX_SHEET_ROWS_CHARS } from "../lib/map-rows";
import { loopOnlyReads, loopParallel, loopSpendsCreditPerItem, loopsGivingBackOnFailure, loopsIn, stepChangesNothing, stepMayWrite } from "../lib/loop-keys";
import { compareValue, evaluateCondition, itemValue } from "./conditions";
import { isListFor, listFieldsOf, listInputSentence, stepNameFor } from "./list-input";
import { DIGEST_MARKER, DIGEST_PLACEHOLDER } from "./digest";
import { ApprovalRequired, EmailNeedsApproval, isEmailNeedsApproval, MissingReference, StepError, deserializeError, errorText, serializeError, type SerializedError, isHTTPError, isTransportError, isStepError, isApprovalRequired } from "./errors";
import type { ApprovalDecision, CallSite, EngineHost } from "./host";
import { KeyError, ValueError, collapseWhitespace, hasKey, isDict, pyFloat, pyGet, pyInt, pyItem, pyJsonDumps, pyLen, pySlice, pyStr, pyStrip, pyTruthy, isPy } from "./py";
import { STEP_DRIVERS } from "./steps";
import type { DriverContext } from "./steps/common";
import {
  LIST_STEPS,
  LOOP_OVER_PLACEHOLDER_NOTE,
  OUTPUTS_FAILED_PREFIX,
  TEST_PLACEHOLDER,
  assumedSince,
  interpolate,
  interpolateTimeTokensOnly,
  redactUrls,
  resolveOutputs,
  resolveTemplateToken,
  stepWasSimulated,
  templateGlobal,
  type Clock,
  type RefScope,
} from "./templates";
import { dedupePeriod, formatUtcZ, resolveRunTimezone, resolveTimeToken, type RunZone } from "./time";

/**
 * This engine's version. It matched the Python reference's SCRIPT_VERSION
 * until the Python was frozen at 2026.10.05.1 (CLAUDE.md rule 4); from then
 * on it is the TypeScript engine's own (2026.10.05.2: create_document;
 * 2026.10.05.3: read_file, create_document format "csv", map "flatten";
 * 2026.10.05.4: create_document's CSV "append" mode; 2026.10.05.5: a loop
 * the test-time limit cut records "limited"; 2026.10.05.6: a list that isn't
 * one is said in words, list-input.ts; 2026.10.05.7: a test runs custom
 * code with no network, and a custom step's {error} result fails it;
 * 2026.10.05.8: map "keep"; 2026.10.06.1: map "as_rows", a 429 waits 10s,
 * 20s, 30s and is said in words; 2026.10.06.2: retry_policy
 * "only_when_busy"; 2026.10.06.3: "Limit to one item" cuts an as_rows map,
 * a list row is read by index, retries held to 6 tries and 2 minutes, and a
 * carried step's waits to 90 seconds in all; 2026.10.06.4: a failed run gives
 * back the duplicate keys it claimed for loops that only read, and says how
 * many in its report, loop-keys.ts; 2026.10.06.5: progress notes, for_each
 * "parallel", a quiet run says so, a test's credit cap, and a loop of
 * single Sheets appends sent as one call, batch-writes.ts; 2026.10.06.6: a
 * failed run keeps a read loop's keys once a later write used them
 * (kept_keys), a batched loop claims each chunk's keys just before it is
 * sent, a parallel group's claims all count, the owner's off switch stops
 * batching).
 */
export const SCRIPT_VERSION = "2026.10.06.6";
/** Which engine ran a run, for workflow_run and for sending an approval back to the engine that paused it. */
export const ENGINE_NAME = "workers";

/** What main() takes -- the same names, so either engine can be started with the same arguments. */
export interface EngineParams {
  workflow_id: string;
  inputs?: unknown;
  dry_run?: boolean;
  /** TEST-TIME ONLY: caps every for_each/route to its first N items ("Run for real, once"). Never part of a saved plan. */
  for_each_limit?: number | null;
  /** TEST-TIME ONLY: a duplicate still runs (its key is still recorded). */
  skip_dedupe?: boolean;
  /** "schedule" (the strict default: a switched-off plan is refused), "test", "approval", "webhook", ... */
  triggered_by?: string;
  /** A run carried on after an approval: {step_id, context: {inputs, steps}, decision: {decided_by, decided_at, note}}. */
  resume?: unknown;
  /** The IANA zone "today" is counted in; anything else is UTC. */
  timezone?: string | null;
  /**
   * TEST-TIME ONLY (TypeScript): a loop carrying a step that spends credit
   * per record (loop-keys.ts SPENDS_CREDIT_PER_ITEM) goes through only its
   * first N items in a dry run. Ignored in a real run. Never sent to the
   * frozen Windmill script.
   */
  test_item_cap?: number | null;
  /**
   * TypeScript only. The gadget registration this run reaches its apps through (src/lib/gadget-callbacks.ts), set by
   * the code that starts the run from the gadget's own verified session. The engine never reads it: the host does.
   */
  gadget_registration?: string | null;
  /**
   * TypeScript only. The email of the person this run is for, set by the code that starts it from verified facts: the person
   * who set a gadget's schedule (scheduled-task-hook.ts). The engine never reads it; the per-person account routing does,
   * from `event.payload.started_by` in EngineWorkflow.run (src/workflow.ts).
   */
  started_by?: string | null;
  /**
   * TypeScript only. The OS Scheduler task (workflow_scheduled_task.schedule_id) that started this run, set by the code
   * that starts it from the verified task row (scheduled-task-hook.ts). The engine never reads it: the host stamps it on
   * every AI charge the run makes and counts the run's outcome against the schedule (schedule-guardrails.ts).
   */
  schedule_id?: string | null;
}

export interface EngineSucceeded {
  outputs: unknown;
  steps: Record<string, unknown>;
  verified_calls: unknown[];
  /** A reference in the outputs left empty: its step was skipped, failed or never ran, or an input wasn't given. */
  outputs_warnings?: string[];
  /** In a test, the references in the outputs the placeholder filled: assumed, not checked. */
  outputs_assumed?: string[];
}

export interface EnginePaused {
  paused: true;
  approval_id: unknown;
  step_id: string;
  prompt: string;
  steps: Record<string, unknown>;
  /** Only from a host that waited in place and was told no (or ran out of time). */
  decision?: "rejected" | "expired";
}

export type EngineResult = EngineSucceeded | EnginePaused;

/** Everything a run carries besides its context. */
interface Run {
  host: EngineHost;
  workflowId: string;
  dryRun: boolean;
  forEachLimit: number | null;
  /** A test's cap on loops that spend credit per item (test_item_cap); null in a real run. */
  testItemCap: number | null;
  skipDedupe: boolean;
  clock: Clock;
  providerHeaders: Record<string, unknown>;
  verifiedCalls: unknown[];
  /** Keeps call sites unique across the legs of a run that waited for an approval in place. */
  sitePrefix: string;
  /** When this leg started ("2026-10-01T06:00:00Z"): a "repeat" hold is cleared only if claimed before then. */
  startedAt: string;
  /** The calendar day this leg started on, in its zone: a once_a_day hold's day. */
  startDay: string;
  /** Step ids the plan uses more than once, which can't carry "repeat" (they would share a hold). */
  duplicateIds: Set<string>;
  /** File-choosing fields that don't trace back to the author or a connected app's read, by step id (rule 5, file-provenance.ts). */
  untracedFiles: Map<string, FileSourceProblem>;
  /** How a missing reference names a step, whether a placeholder may be read (a test), and the references it filled (workflow_interpreter.py PLAN_STEPS, RUN_IS_DRY_RUN, PLACEHOLDER_FILLS). */
  refs: RefScope;
  /**
   * How many duplicate keys THIS leg claimed and still holds, by loop step
   * id: counted from the loop items' outcomes (which a durable replay hands
   * back as recorded), so a failed run knows which loops to give back and
   * how many records, the same on every replay.
   */
  claimedKeys: Map<string, number>;
  /**
   * The order things happened in, for "did a write complete after this
   * loop?": a counter moved when a loop starts and when a step that sends
   * or changes something completes (noteWrite). A read loop's records go
   * back on failure only when no write completed after it started -- once a
   * later step used them (an append landed, a file moved), reading them
   * again would add them twice.
   */
  seq: number;
  /** The latest write each step made, by step id ("" for none): a loop's own writes never count against itself. */
  lastWriteBy: Map<string, number>;
  /** send_email steps whose own approval was given in this run (a resume after its pause): they may send outside the company. */
  approvedSends: Set<string>;
  /** Catalog rows the platform owner switched off: never batched (the app's definition answer, batch_off). */
  batchOff: Set<string>;
  loopStartedAt: Map<string, number>;
}

/** A step that sends or changes something completed (a write step, a loop item that wrote, a batched chunk). */
function noteWrite(run: Run, by: string): void {
  if (run.dryRun) return;
  run.seq += 1;
  run.lastWriteBy.set(by, run.seq);
}

/** A loop starts: what completes after this may have used its records. */
function markLoopStart(run: Run, stepId: string): void {
  run.seq += 1;
  run.loopStartedAt.set(stepId, run.seq);
}

type Context = Record<string, unknown> & { steps: Record<string, unknown> };

const DEFAULT_READ_ATTEMPTS = 3;
const DEFAULT_READ_BACKOFF_MS = 1000;
/** The first wait after a 429 with no Retry-After, doubling each try: 10s, 20s, then MAX_RATE_LIMIT_WAIT_S. */
const RATE_LIMIT_BACKOFF_S = 10;
/** The longest one wait after a 429, Retry-After included. */
const MAX_RATE_LIMIT_WAIT_S = 30;
/** The most tries and the longest base wait a retry_policy may ask for (the validator refuses more: workflow-schema.ts). */
const MAX_RETRY_ATTEMPTS = 6;
const MAX_RETRY_BACKOFF_MS = 120_000;
/** All the waits of one step a loop carries, together: a loop unit stays well inside its 15 minutes. */
const MAX_LOOP_ITEM_BACKOFF_S = 90;
/**
 * The most durable units one loop becomes. Up to this many items, each item
 * is its own unit; past it, consecutive items share one, so a loop over
 * 10,000 records still fits a Workflow instance's step limit (see
 * workers-plan.md, "Loops and the step limit").
 */
export const LOOP_UNITS_PER_LOOP = 2000;

function sid(value: unknown): string {
  return pyStr(value);
}

// ---------------------------------------------------------------------------
// One step.
// ---------------------------------------------------------------------------

/** A call that changes nothing, so asking again is safe: a nango_proxy GET/HEAD or an http_request GET. Decided on the resolved config. */
function isRetryableRead(stepType: string, config: unknown): boolean {
  if (!isDict(config)) return false;
  const method = pyStr(pyTruthy(config.method) ? config.method : "GET").toUpperCase();
  if (stepType === "nango_proxy") return method === "GET" || method === "HEAD";
  if (stepType === "http_request") return method === "GET";
  return false;
}

/** A 429, a 408, any 5xx, a timeout or a dropped connection: often gone a second later. */
/** The app said it was busy: a 429, or a 503 carrying a Retry-After of whole seconds. What "only_when_busy" retries. */
function isBusyAnswer(err: unknown): boolean {
  if (!isHTTPError(err)) return false;
  if (err.status === 429) return true;
  const retryAfter = err.header("Retry-After");
  return err.status === 503 && Boolean(retryAfter && /^\d+$/.test(retryAfter.trim()));
}

function isTransientFailure(err: unknown): boolean {
  if (isHTTPError(err)) return err.status === 408 || err.status === 429 || err.status >= 500;
  return isTransportError(err);
}

/** The words a step's failure carries when its settings couldn't be filled in: a MissingReference's own sentence, else what it always said. */
function referenceProblem(err: unknown): string {
  if (err instanceof MissingReference) return redactUrls(errorText(err));
  return `couldn't resolve a reference in this step's settings: ${redactUrls(errorText(err))}`;
}

async function executeStep(step: unknown, context: Record<string, unknown>, run: Run, siteBase: CallSite, inLoop = false, resolved?: Record<string, unknown>): Promise<unknown> {
  const stepId = pyItem(step, "id");
  const stepType = pyItem(step, "type");
  const s = step as Record<string, unknown>;
  const driver = typeof stepType === "string" && Object.prototype.hasOwnProperty.call(STEP_DRIVERS, stepType) ? STEP_DRIVERS[stepType] : null;
  if (!driver) throw new StepError(sid(stepId), `Unknown step type: ${pyStr(stepType)}`);
  const type = stepType as string;

  let rawConfig = pyGet(s, "config", {});
  if (type === "send_email" && isDict(rawConfig) && typeof rawConfig.html === "string") {
    // "[[digest]]" in the step's own html is where the table goes. Swapped
    // BEFORE interpolation, on the text the plan's author wrote, so a
    // resolved value that happens to contain "[[digest]]" stays text and
    // cannot move or repeat the table.
    rawConfig = { ...rawConfig, html: rawConfig.html.split(DIGEST_PLACEHOLDER).join(DIGEST_MARKER) };
  }
  // Which file a document step copies is never a run's input (rule 5),
  // judged on the config as written, before anything is filled in.
  if (type === "create_document") {
    const source = documentSourceProblem(rawConfig);
    if (source) throw new StepError(sid(stepId), `create_document's "${source.field}" ${source.problem}`);
  }
  // Which file a read_file step reads is never a run's input either (rule 5).
  if (type === "read_file") {
    const source = readFileSourceProblem(rawConfig);
    if (source) throw new StepError(sid(stepId), `read_file's "${source.field}" ${source.problem}`);
  }
  // ...not even through a loop over the inputs, or a list step made from them:
  // traced back on the plan as written, before anything is filled in.
  if (type === "read_file" || type === "create_document") {
    const untraced = typeof stepId === "string" ? run.untracedFiles.get(stepId) : undefined;
    if (untraced && untraced.stepType === type) throw new StepError(sid(stepId), `${type}'s "${untraced.field}" ${untraced.problem}`);
  }
  let config: unknown;
  try {
    if (resolved !== undefined) {
      // A batched loop's one call (runBatchedForEach): its settings were
      // filled in item by item already; filling them in again would read a
      // record's own text as a template.
      config = resolved;
    } else if (type === "send_email" && isDict(rawConfig)) {
      // The body is HTML; every other field is not.
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(rawConfig)) out[key] = interpolate(value, context, run.clock, key === "html", run.refs);
      config = out;
    } else {
      config = interpolate(rawConfig, context, run.clock, false, run.refs);
    }
  } catch (err) {
    // A reference to something that isn't there is this step's failure,
    // subject to its on_failure like any other -- not a bare KeyError that
    // escapes the run with no step name on it. A MissingReference is already
    // the whole sentence (which step, which part, and why).
    if (isPy(err, "KeyError", "IndexError", "ValueError", "TypeError")) throw new StepError(sid(stepId), referenceProblem(err));
    throw err;
  }
  if (type === "send_email" && isDict(config)) {
    // So the email driver's own refusals can name the step a person sees on the canvas.
    config = { ...config, _step_name: pyTruthy(s.name) ? s.name : stepId };
  }
  // A list step whose list is a held-back write's placeholder, in a test: it
  // goes through nothing and says why, rather than failing "must resolve to a
  // list" over a record a test never had.
  let listNote: string | null = null;
  if (run.dryRun && LIST_STEPS.includes(type) && isDict(config)) {
    const held = ["input", "from"].filter((key) => (config as Record<string, unknown>)[key] === TEST_PLACEHOLDER);
    if (held.length) {
      config = { ...config, ...Object.fromEntries(held.map((key) => [key, []])) };
      listNote = LOOP_OVER_PLACEHOLDER_NOTE;
    }
  }

  // A list step whose list isn't one: a sentence naming the step, the
  // setting and its reference, what it got instead and what to do next
  // (list-input.ts), before the driver's own terse refusal is reached.
  if (LIST_STEPS.includes(type) && isDict(config)) {
    for (const field of listFieldsOf(type)) {
      const value = (config as Record<string, unknown>)[field];
      if (!isListFor(value, type === "count")) {
        throw new StepError(sid(stepId), listInputSentence(stepNameFor(run.refs.stepLabel(sid(stepId)), stepId), field, pyGet(rawConfig, field), value, type === "count"));
      }
    }
  }

  const retryPolicy = pyTruthy(pyGet(s, "retry_policy")) ? s.retry_policy : {};
  // With no retry_policy of its own, a READ retries a transient failure
  // three times with backoff. A write is never retried unless the plan says
  // so: a POST that timed out may still have landed, and sending it again is
  // a duplicate invoice, not a recovery.
  const defaultReadRetry = !pyTruthy(retryPolicy) && isRetryableRead(type, config);
  // "only_when_busy" (TypeScript, 2026.10.06.2): retry ONLY when the app
  // said it was busy -- a 429, or a 503 that says when to come back
  // (Retry-After). A timeout, a dropped connection or any other 5xx fails at
  // once: the write may have landed, and sending it again is a duplicate row.
  const onlyWhenBusy = !defaultReadRetry && pyGet(retryPolicy, "only_when_busy") === true;
  // Held to the validator's limits (MAX_RETRY_ATTEMPTS, MAX_RETRY_BACKOFF_MS) for a plan saved before them.
  const maxAttempts = defaultReadRetry ? DEFAULT_READ_ATTEMPTS : Math.min(MAX_RETRY_ATTEMPTS, Math.max(1, pyInt(pyGet(retryPolicy, "max_attempts", 1))));
  const baseBackoffMs = defaultReadRetry ? DEFAULT_READ_BACKOFF_MS : Math.min(MAX_RETRY_BACKOFF_MS, Math.max(0, pyInt(pyGet(retryPolicy, "backoff_ms", 0))));
  // A step a loop carries waits inside the loop's durable unit, which has a
  // time limit of its own (15 minutes, shared by the items that share it):
  // its waits together stop at MAX_LOOP_ITEM_BACKOFF_S, then it fails.
  let waitedS = 0;

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const site = `${siteBase}#${attempt}`;
    const ctx: DriverContext = { host: run.host, workflowId: run.workflowId, dryRun: run.dryRun, clock: run.clock, providerHeaders: run.providerHeaders, site };
    if (type === "send_email" && typeof stepId === "string" && run.approvedSends.has(stepId)) ctx.approvedSend = true;
    try {
      const result = await driver(config, ctx);
      // "Limit to one item" cuts a map's spreadsheet rows too: they become
      // ONE write, and the box means "touch just one real thing".
      if (type === "map" && isDict(config) && config.as_rows !== undefined && isDict(result) && Array.isArray(result.items)) {
        const limited = limitedBy(run, result.items as unknown[]);
        if (limited) return { ...result, items: (result.items as unknown[]).slice(0, limited.used), count: limited.used, limited, ...(listNote ? { note: listNote } : {}) };
      }
      return listNote && isDict(result) ? { ...result, note: listNote } : result;
    } catch (err) {
      // An email that waits for an approval is no failure: run.ts pauses for it, or, where nothing can wait (a loop,
      // a rule), it is this step's failure in words.
      if (isEmailNeedsApproval(err)) {
        if (inLoop) throw new StepError(sid(stepId), EmailNeedsApproval.LOOP_SENTENCE);
        throw err;
      }
      lastError = err;
      // A non-transient client error (400, 401, 403, 404...) won't change on a second try.
      if (isHTTPError(err) && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        throw new StepError(sid(stepId), redactUrls(errorText(err)));
      }
      // A ValueError is the engine refusing something about the step itself
      // -- a bad path, a bad recipient, a missing sender.
      if (isPy(err, "ValueError")) throw new StepError(sid(stepId), redactUrls(errorText(err)));
      // The default read retry is for the network's bad moments only.
      if (defaultReadRetry && !isTransientFailure(err)) throw new StepError(sid(stepId), redactUrls(errorText(err)));
      if (onlyWhenBusy && !isBusyAnswer(err)) break;
      if (attempt < maxAttempts) {
        let waitS = baseBackoffMs > 0 ? (baseBackoffMs / 1000) * 2 ** (attempt - 1) : 0.5;
        if (isHTTPError(err) && err.status === 503) {
          // A 503 that says when to come back is honoured like a 429's, up to 30 seconds.
          const retryAfter = err.header("Retry-After");
          if (retryAfter && /^\d+$/.test(retryAfter)) waitS = Math.max(waitS, Math.min(Number(retryAfter), MAX_RATE_LIMIT_WAIT_S));
        }
        if (isHTTPError(err) && err.status === 429) {
          // "Too many requests": most apps count per minute (Google Sheets'
          // writes, Gmail sending, Graph), so half a second, or 1s then 2s,
          // just asks again inside the same window. With no Retry-After it
          // waits 10s, then 20s, then 30s (RATE_LIMIT_BACKOFF_S, at most
          // MAX_RATE_LIMIT_WAIT_S) -- three waits clear a minute -- and an
          // app's own Retry-After is honoured up to the same 30 seconds.
          waitS = Math.max(waitS, Math.min(RATE_LIMIT_BACKOFF_S * 2 ** (attempt - 1), MAX_RATE_LIMIT_WAIT_S));
          const retryAfter = err.header("Retry-After");
          if (retryAfter && /^\d+$/.test(retryAfter)) waitS = Math.max(waitS, Math.min(Number(retryAfter), MAX_RATE_LIMIT_WAIT_S));
        }
        if (inLoop) {
          const left = MAX_LOOP_ITEM_BACKOFF_S - waitedS;
          if (left <= 0) break;
          waitS = Math.min(waitS, left);
        }
        waitedS += waitS;
        await run.host.sleep(waitS, "backoff", `${site}/backoff`);
      }
    }
  }
  // A last try the app turned away as too many requests is said in words
  // first (rate-limit-words.ts), the app's own answer after it.
  if (isHTTPError(lastError) && lastError.status === 429 && (type === "nango_proxy" || type === "http_request")) {
    const said = redactUrls(errorText(lastError));
    const c = isDict(config) ? (config as Record<string, unknown>) : {};
    const words = rateLimitSentence({ stepType: type, method: c.method ?? "GET", path: type === "http_request" ? c.url : c.path, integrationId: c.integration_id, said, batched: resolved !== undefined });
    throw new StepError(sid(stepId), `${words} What it said: ${said}`);
  }
  throw new StepError(sid(stepId), redactUrls(errorText(lastError)));
}

// ---------------------------------------------------------------------------
// Loops: for_each and route.
// ---------------------------------------------------------------------------

/**
 * Resolves an item's duplicate key, builds the key actually recorded, and
 * claims it: [key, alreadySeen]. One copy for for_each and route. The key is
 * the resolved template, optionally prefixed with its route rule
 * ("rule:<id>|ACME") and suffixed with its period ("ACME|2026-09-28"); with
 * neither it is the template exactly, so every key recorded before either
 * option existed means what it always meant. A broken duplicate check must
 * never quietly let a duplicate through, so it fails the item.
 */
async function claimDedupeKey(
  stepId: string,
  template: unknown,
  iterationContext: Record<string, unknown>,
  number: number,
  run: Run,
  window: unknown,
  namespace: string | null,
  site: CallSite,
): Promise<[string, boolean]> {
  let base: unknown;
  try {
    base = interpolate(template, iterationContext, run.clock, false, run.refs);
  } catch (err) {
    if (isPy(err, "KeyError", "IndexError", "ValueError", "TypeError")) {
      if (err instanceof MissingReference) throw new StepError(stepId, `item ${number}: its duplicate key couldn't be worked out. ${redactUrls(errorText(err))}`);
      throw new StepError(stepId, `item ${number}: dedupe_key couldn't be resolved -- ${errorText(err)}`);
    }
    throw err;
  }
  if (typeof base !== "string" || !pyStrip(base)) throw new StepError(stepId, `item ${number}: dedupe_key resolved to an empty or non-text value -- check the template`);
  let key = base;
  if (namespace) key = `rule:${namespace}|${key}`;
  const period = dedupePeriod(window, run.clock.now(), run.clock.zone);
  if (period) key = `${key}|${period}`;
  let seen: boolean;
  try {
    const answer = await run.host.dedupe({ workflowId: run.workflowId, stepId, key, record: !run.dryRun }, site);
    seen = pyTruthy(pyGet(answer, "seen"));
  } catch (err) {
    throw new StepError(stepId, `item ${number}: couldn't check for a duplicate -- ${redactUrls(errorText(err))}`);
  }
  return [key, seen];
}

/** Gives a claimed key back after the item's step FAILED, so the next run gets to try again. */
async function releaseDedupeKey(run: Run, stepId: string, key: string, number: number, site: CallSite): Promise<void> {
  try {
    await run.host.releaseDedupe({ workflowId: run.workflowId, stepId, key }, site);
  } catch (err) {
    run.host.log(`[dedupe] couldn't release key for item ${number} after a failure: ${redactUrls(errorText(err))}`);
  }
}

/** What one item of a loop came to, as plain data (it may have crossed a durable step). */
type ItemOutcome = (
  | { t: "result"; result: unknown; ok?: boolean; unmatched?: boolean }
  | { t: "failed"; number: number; detail: string }
  | { t: "matched"; label: string; output: unknown }
  | { t: "raise"; error: SerializedError }
  /** A batched loop's first pass: this item will be written, in its chunk's one call. */
  | { t: "queued"; index: number; number: number; key: string | null }
) & {
  /** The references the placeholder filled for this item: carried in the outcome, so a replayed unit still records them. */
  fills?: string[];
  /** This run claimed the item's duplicate key and still holds it (a real run only): counted in run.claimedKeys. */
  claimed?: true;
};

/** Marks an item's outcome with the key this run claimed for it and still holds, if any (never in a test, which records nothing). */
function withClaim(run: Run, outcome: ItemOutcome, held: { key: boolean }): ItemOutcome {
  return held.key && !run.dryRun ? { ...outcome, claimed: true } : outcome;
}

/** A pacing clock for max_per_second: a floor on the gap between STARTS, so time a request took counts toward it. */
function pacer(run: Run, rawConfig: unknown): (site: CallSite) => Promise<void> {
  const maxPerSecond = pyGet(rawConfig, "max_per_second");
  const minInterval = pyTruthy(maxPerSecond) ? 1 / pyFloat(maxPerSecond) : 0;
  let nextAllowedStart = 0;
  return async (site: CallSite) => {
    if (!minInterval || run.dryRun) return;
    // The start is reserved before the wait, so items running at once
    // ("parallel") each take the next slot rather than all reading the same one.
    const now = run.host.monotonic();
    const start = Math.max(now, nextAllowedStart);
    nextAllowedStart = start + minInterval;
    const wait = start - now;
    if (wait > 0) await run.host.sleep(wait, "pace", site);
  };
}

/**
 * Runs `processItem` for every index, in durable units: one per item up to
 * LOOP_UNITS_PER_LOOP items, consecutive items sharing a unit past that. A
 * unit stops at the first outcome that ends the loop. `apply` is called for
 * each outcome, in order, outside the unit.
 */
async function runItems(
  run: Run,
  loopId: string,
  count: number,
  processItem: (index: number) => Promise<ItemOutcome>,
  endsLoop: (o: ItemOutcome) => boolean,
  apply: (o: ItemOutcome) => void,
  /** Units in flight at once (for_each "parallel"); 1 in a test, whose placeholder bookkeeping is one item at a time. */
  parallel = 1,
  /** The loop carries a step that sends or changes something: an item that worked is a write (noteWrite). */
  writes = false,
): Promise<void> {
  const size = Math.max(1, Math.ceil(count / LOOP_UNITS_PER_LOOP));
  const units: [number, number][] = [];
  for (let start = 0; start < count; start += size) units.push([start, Math.min(count, start + size)]);
  const itemsOf = async ([start, end]: [number, number]): Promise<ItemOutcome[]> => {
    const outcomes: ItemOutcome[] = [];
    for (let i = start; i < end; i += 1) {
      const outer = run.refs.fills;
      run.refs.fills = [];
      let outcome: ItemOutcome;
      try {
        outcome = await processItem(i);
      } finally {
        const fills = run.refs.fills;
        run.refs.fills = outer;
        if (fills.length) outcome = { ...outcome!, fills };
      }
      outcomes.push(outcome);
      if (endsLoop(outcome)) break;
    }
    return outcomes;
  };
  const width = run.dryRun ? 1 : Math.max(1, parallel);
  for (let u = 0; u < units.length; u += width) {
    const group = units.slice(u, u + width);
    const first = group[0][0];
    const last = group[group.length - 1][1];
    // One durable unit per group: several items at once ("parallel") run
    // INSIDE one recorded step, so a replay returns them together and never
    // runs any of them again. Applied in item order, so the loop's output
    // reads the same however many ran together.
    const site = `${run.sitePrefix}loop/${loopId}/${size === 1 && group.length === 1 ? first + 1 : `${first + 1}-${last}`}`;
    const body = async (): Promise<ItemOutcome[]> => (group.length === 1 ? itemsOf(group[0]) : (await Promise.all(group.map(itemsOf))).flat());
    const outcomes = run.host.unit ? await run.host.unit(site, body) : await body();
    // Every item of the group counts, even one after an item that ends the
    // loop (they ran together): its key is this run's, and what it wrote was written.
    for (const outcome of outcomes) {
      if (outcome.claimed) run.claimedKeys.set(loopId, (run.claimedKeys.get(loopId) ?? 0) + 1);
      if (writes && ((outcome.t === "result" && outcome.ok) || outcome.t === "matched")) noteWrite(run, loopId);
    }
    for (const outcome of outcomes) {
      if (outcome.fills) run.refs.fills.push(...outcome.fills);
      apply(outcome);
      if (endsLoop(outcome)) return;
    }
    await noteProgress(run, loopId, last, count);
  }
}

/** Tells the pages watching this run where it has got to: the step by id and canvas name, and a loop's items done of how many. Never data. */
async function noteProgress(run: Run, stepId: string, done: number | null, of: number | null): Promise<void> {
  if (!run.host.progress) return;
  try {
    await run.host.progress({ workflowId: run.workflowId, stepId, stepName: pySlice(stepNameFor(run.refs.stepLabel(stepId), stepId), 0, 120), done, of });
  } catch {
    // A courtesy: never the run's problem.
  }
}

/**
 * A for_each's or a route's list, resolved. Null when it is a test and the
 * list is TEST_PLACEHOLDER: a list read from a write the test held back,
 * which a test has no records of -- zero items and a note, not a failure. A
 * reference that can't be filled in is the loop step's own failure, subject
 * to its on_failure, not a bare KeyError escaping the run.
 */
function loopInput(step: Record<string, unknown>, context: Context, run: Run): unknown {
  const rawConfig = pyGet(step, "config", {});
  let items: unknown;
  try {
    items = interpolate(pyGet(rawConfig, "input"), context, run.clock, false, run.refs);
  } catch (err) {
    if (isPy(err, "KeyError", "IndexError", "ValueError", "TypeError")) throw new StepError(sid(step.id), referenceProblem(err));
    throw err;
  }
  if (run.dryRun && items === TEST_PLACEHOLDER) return null;
  return items;
}

/**
 * The test-time loop limit ("Limit to one item", for_each_limit) as it
 * applies to one loop's list: {used, of} when it cut the list, else null.
 * Recorded on the loop's output as "limited", so the test view and a run's
 * detail can say "only the first of 39 was used" instead of a run that
 * quietly did one of 39 and looked broken. It caps EVERY loop, writes
 * included: the box exists to touch just one real thing.
 */
function limitedBy(run: Run, list: unknown[], loop: unknown = null): { used: number; of: number; reason?: "test_cap" } | null {
  let cap = run.forEachLimit === null ? null : Math.max(0, run.forEachLimit);
  let reason: "test_cap" | null = null;
  // A TEST of a loop that spends credit per record goes through only its
  // first few (test_item_cap), unless the person asked for every one. Said
  // apart ("a test reads the first 3"), so it never reads as a broken run.
  if (loop !== null && run.dryRun && run.testItemCap !== null && loopSpendsCreditPerItem(loop) && (cap === null || run.testItemCap < cap)) {
    cap = Math.max(0, run.testItemCap);
    reason = "test_cap";
  }
  if (cap === null) return null;
  return list.length > cap ? { used: cap, of: list.length, ...(reason ? { reason } : {}) } : null;
}

/**
 * for_each: ONE sub-step once per item, its templates resolved per
 * iteration against `loop.item` / `loop.index` layered over the run's
 * context. "dedupe_key" skips an item already done (claimed only once the
 * sub-step's own condition has passed); "dedupe_window" lets a key come
 * round again each day or week; "on_item_failure": "skip" records a failure
 * and carries on; "max_per_second" paces a rate-limited provider.
 */
async function runForEach(step: Record<string, unknown>, context: Context, run: Run): Promise<unknown> {
  const stepId = sid(step.id);
  const rawConfig = pyGet(step, "config", {});
  let items = loopInput(step, context, run);
  if (items !== null && !Array.isArray(items)) throw new StepError(stepId, listInputSentence(stepNameFor(run.refs.stepLabel(stepId), stepId), "input", pyGet(rawConfig, "input"), items));
  const limited = items !== null ? limitedBy(run, items as unknown[], step) : null;
  if (limited) items = (items as unknown[]).slice(0, limited.used);
  const subStep = pyItem(rawConfig, "step");
  if (hasRepeat(subStep)) throw new StepError(stepId, REPEAT_IN_LOOP);
  if (items === null) {
    // A test, and the list is a held-back write's placeholder: nothing to go through.
    const skip = pyGet(rawConfig, "on_item_failure") === "skip" ? { failed: [], succeeded: 0 } : {};
    return { items: [], count: 0, ...skip, note: LOOP_OVER_PLACEHOLDER_NOTE };
  }
  const list = items as unknown[];
  const dedupeTemplate = pyGet(rawConfig, "dedupe_key");
  const dedupeWindow = pyGet(rawConfig, "dedupe_window");
  const skipFailures = pyGet(rawConfig, "on_item_failure") === "skip";
  const pace = pacer(run, rawConfig);

  // A loop of single connected-app writes the app can take as ONE call
  // (batch-writes.ts, the catalog row's "batch"): sent in chunks when every
  // item's call differs only in the part joined. A test still simulates each
  // item, and says what a real run would send.
  if (!run.dryRun) markLoopStart(run, stepId);
  const batchable = batchPlanFor(subStep, list, context, run);
  if (batchable && !run.dryRun) return runBatchedForEach(step, subStep, list, context, run, batchable, limited);
  const wouldBatch = batchable ? { would_batch: { rows: batchable.plan.parts.flat().length, requests: chunkCount(batchable.plan.parts, batchable.plan.rule, MAX_BATCH_CHARS), items: batchable.plan.parts.length } } : {};

  const results: unknown[] = [];
  const failed: { item: number; error: string }[] = [];
  let succeeded = 0;

  const processItem = async (index: number): Promise<ItemOutcome> => {
    const held = { key: false };
    return withClaim(run, await processOne(index, held), held);
  };
  const processOne = async (index: number, held: { key: boolean }): Promise<ItemOutcome> => {
    // What a person reads counts from 1: "item 1" is the first record.
    const number = index + 1;
    const base = `${run.sitePrefix}loop/${stepId}/${number}`;
    try {
      await pace(`${base}/pace`);
      const iterationContext = { ...context, loop: { item: list[index], index } };
      // The condition first, the duplicate check second: a key claimed for
      // an item the condition then skipped would mark it done without
      // anything having been done.
      if (!evaluateCondition(pyGet(subStep, "condition"), iterationContext, run.refs)) return { t: "result", result: { status: "skipped", reason: "condition_not_met" } };
      let key: string | null = null;
      try {
        if (pyTruthy(dedupeTemplate)) {
          const [claimed, alreadySeen] = await claimDedupeKey(stepId, dedupeTemplate, iterationContext, number, run, dedupeWindow, null, `${base}/claim`);
          key = claimed;
          if (alreadySeen && !run.skipDedupe) return { t: "result", result: { status: "skipped", reason: "duplicate", dedupe_key: key } };
          // skip_dedupe ran it anyway: the key is an earlier run's, and this item failing must not give it back.
          if (alreadySeen) key = null;
          else held.key = true;
        }
        const output = await executeStep(subStep, iterationContext, run, `${base}/${sid(pyGet(subStep, "id"))}`, true);
        return { t: "result", result: output, ok: true };
      } catch (err) {
        if (!(isStepError(err))) throw err;
        if (key !== null && !run.dryRun) {
          // Claimed so nothing else could act on this item meanwhile; the
          // action failed, so the claim is undone.
          await releaseDedupeKey(run, stepId, key, number, `${base}/release`);
          held.key = false;
        }
        const prefix = `item ${number}:`;
        const detail = err.message.startsWith(prefix) ? pyStrip(err.message.slice(prefix.length)) : err.message;
        return { t: "failed", number, detail };
      }
    } catch (err) {
      return { t: "raise", error: serializeError(err) };
    }
  };

  await runItems(
    run,
    stepId,
    list.length,
    processItem,
    (o) => o.t === "raise" || (o.t === "failed" && !skipFailures),
    (o) => {
      if (o.t === "raise") throw deserializeError(o.error);
      if (o.t === "failed") {
        if (!skipFailures) throw new StepError(stepId, `item ${o.number}: ${o.detail}`);
        failed.push({ item: o.number, error: o.detail });
        results.push({ status: "failed", item: o.number, error: o.detail });
        return;
      }
      if (o.t === "result") {
        results.push(o.result);
        if (o.ok) succeeded += 1;
      }
    },
    loopParallel(step),
    !loopOnlyReads(step),
  );

  const cut = { ...(limited ? { limited } : {}), ...wouldBatch };
  if (!skipFailures) return { items: results, count: results.length, ...cut };
  if (failed.length && succeeded === 0) {
    const first = failed[0];
    throw new StepError(
      stepId,
      `Every record this loop tried failed (${failed.length} of ${failed.length}), so it stopped here. The first one, item ${first.item}: ${first.error}`,
    );
  }
  return { items: results, count: results.length, failed, succeeded, ...cut };
}

interface BatchablePlan {
  plan: BatchPlan;
  /** The items that pass their condition, by index, in order; parallel to plan.parts. */
  indices: number[];
  /** Each such item's call, filled in. */
  configs: Record<string, unknown>[];
}

/**
 * Whether a for_each's items may be sent as one call per chunk: the carried
 * step is a connected-app write whose catalog row says it may be batched,
 * and every item that passes its condition fills in to the same call but
 * for the joined part (planBatch). Worked out without touching anything --
 * filling in settings and reading conditions only -- and a reference that
 * can't be filled in on any item means "not batched": each item then makes
 * its own call and fails in its own words, exactly as before.
 */
function batchPlanFor(subStep: unknown, list: unknown[], context: Context, run: Run): BatchablePlan | null {
  if (pyItem(subStep, "type") !== "nango_proxy" || list.length < 2) return null;
  const rawConfig = pyGet(subStep, "config", {});
  // The look ahead fills in nothing a test records as assumed.
  const quiet: RefScope = { ...run.refs, fills: [] };
  const indices: number[] = [];
  const configs: Record<string, unknown>[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const iterationContext = { ...context, loop: { item: list[index], index } };
    try {
      if (!evaluateCondition(pyGet(subStep, "condition"), iterationContext, quiet)) continue;
      const config = interpolate(rawConfig, iterationContext, run.clock, false, quiet);
      if (!isDict(config)) return null;
      indices.push(index);
      configs.push(config);
    } catch {
      return null;
    }
  }
  const plan = planBatch(configs, run.batchOff);
  return plan ? { plan, indices, configs } : null;
}

/** The most text one batched call carries (Sheets' own limit on one request, as a map's as_rows holds to): past it, the next chunk starts. */
const MAX_BATCH_CHARS = MAX_SHEET_ROWS_CHARS;

/** One chunk's unit: its claims, its one call, and -- when it can't be sent -- every claim it made given back, all inside the unit. */
interface ChunkOutcome {
  /** The next candidate to look at. */
  next: number;
  skipped: { index: number; key: string }[];
  /** Claims that failed with on_item_failure "skip": recorded, and the chunk carried on. */
  claimFailures: { index: number; number: number; detail: string }[];
  /** A claim that failed with "stop": the loop stops here, nothing of this chunk claimed. */
  claimStop?: { number: number; detail: string };
  queued: { index: number; number: number; key: string | null; held: boolean }[];
  call?: { ok: true; output: unknown } | { ok: false; detail: string };
  raise?: SerializedError;
}

/**
 * A batched for_each (a real run). Chunk by chunk, each its own durable
 * unit: the next items' duplicate keys are claimed -- exactly as one at a
 * time, a key only for an item that will be written -- up to the row's
 * max_items (and MAX_BATCH_CHARS of rows), then that chunk's ONE call is
 * sent. Keys are claimed only for the chunk about to be sent, so a chunk
 * that fails, or a loop that stops, never leaves a later chunk's records
 * marked done: a chunk that can't be sent gives back every key it claimed,
 * inside its own unit. Each item's output names its chunk's answer
 * ({batched, chunk, of, status, body}); "skip" carries on with the next chunk.
 */
async function runBatchedForEach(
  step: Record<string, unknown>,
  subStep: unknown,
  list: unknown[],
  context: Context,
  run: Run,
  batchable: BatchablePlan,
  limited: { used: number; of: number; reason?: "test_cap" } | null,
): Promise<unknown> {
  const stepId = sid(step.id);
  const rawConfig = pyGet(step, "config", {});
  const dedupeTemplate = pyGet(rawConfig, "dedupe_key");
  const dedupeWindow = pyGet(rawConfig, "dedupe_window");
  const skipFailures = pyGet(rawConfig, "on_item_failure") === "skip";
  const pace = pacer(run, rawConfig);
  const { rule, parts } = batchable.plan;
  const partOf = new Map(batchable.indices.map((index, i) => [index, i]));
  const candidates = batchable.indices;
  const slots: unknown[] = list.map((_, index) => (partOf.has(index) ? null : { status: "skipped", reason: "condition_not_met" }));
  const failed: { item: number; error: string }[] = [];
  const batchedSlots: Record<string, unknown>[] = [];
  const subId = sid(pyGet(subStep, "id"));
  let succeeded = 0;
  let rows = 0;
  let requests = 0;
  let written = 0;
  let cursor = 0;
  let chunk = 0;

  while (cursor < candidates.length) {
    chunk += 1;
    const start = cursor;
    const site = `${run.sitePrefix}loop/${stepId}/batch/${chunk}`;
    const body = async (): Promise<ChunkOutcome> => {
      const out: ChunkOutcome = { next: start, skipped: [], claimFailures: [], queued: [] };
      const giveBack = async (): Promise<void> => {
        for (const q of out.queued) if (q.key !== null && q.held) await releaseDedupeKey(run, stepId, q.key, q.number, `${site}/release/${q.number}`);
      };
      try {
        let chars = 0;
        let i = start;
        while (i < candidates.length && out.queued.length < rule.max_items) {
          const index = candidates[i];
          const number = index + 1;
          const size = JSON.stringify(parts[partOf.get(index) as number]).length;
          if (out.queued.length > 0 && chars + size > MAX_BATCH_CHARS) break;
          let key: string | null = null;
          let held = false;
          if (pyTruthy(dedupeTemplate)) {
            const iterationContext = { ...context, loop: { item: list[index], index } };
            let claimed: string;
            let alreadySeen: boolean;
            try {
              [claimed, alreadySeen] = await claimDedupeKey(stepId, dedupeTemplate, iterationContext, number, run, dedupeWindow, null, `${site}/claim/${number}`);
            } catch (err) {
              if (!isStepError(err)) throw err;
              const prefix = `item ${number}:`;
              const detail = err.message.startsWith(prefix) ? pyStrip(err.message.slice(prefix.length)) : err.message;
              i += 1;
              if (skipFailures) {
                out.claimFailures.push({ index, number, detail });
                continue;
              }
              // The loop stops at this record: nothing of this chunk was sent, so nothing of it stays claimed.
              await giveBack();
              out.queued = [];
              out.claimStop = { number, detail };
              out.next = i;
              return out;
            }
            if (alreadySeen && !run.skipDedupe) {
              out.skipped.push({ index, key: claimed });
              i += 1;
              continue;
            }
            if (!alreadySeen) {
              key = claimed;
              held = true;
            }
          }
          out.queued.push({ index, number, key, held });
          chars += size;
          i += 1;
        }
        out.next = i;
        if (!out.queued.length) return out;
        await pace(`${site}/pace`);
        const config = batchedConfig(rule, batchable.configs[partOf.get(out.queued[0].index) as number], out.queued.map((q) => parts[partOf.get(q.index) as number]));
        try {
          const output = await executeStep(subStep, { ...context, loop: { item: list[out.queued[0].index], index: out.queued[0].index } }, run, `${site}/${subId}`, true, config);
          out.call = { ok: true, output };
        } catch (err) {
          if (!isStepError(err)) throw err;
          // The chunk's one call failed: every item in it failed, and gives back the key it claimed.
          await giveBack();
          out.call = { ok: false, detail: err.message };
        }
        return out;
      } catch (err) {
        await giveBack().catch(() => undefined);
        return { ...out, queued: [], raise: serializeError(err) };
      }
    };
    const outcome = run.host.unit ? await run.host.unit(site, body) : await body();
    cursor = Math.max(outcome.next, start + 1);
    if (outcome.raise) throw deserializeError(outcome.raise);
    for (const s of outcome.skipped) slots[s.index] = { status: "skipped", reason: "duplicate", dedupe_key: s.key };
    for (const f of outcome.claimFailures) {
      failed.push({ item: f.number, error: f.detail });
      slots[f.index] = { status: "failed", item: f.number, error: f.detail };
    }
    if (outcome.claimStop) throw new StepError(stepId, `item ${outcome.claimStop.number}: ${outcome.claimStop.detail}`);
    const queued = outcome.queued;
    if (!queued.length || !outcome.call) continue;
    requests += 1;
    if (!outcome.call.ok) {
      const which = queued.length === 1 ? `item ${queued[0].number}` : `items ${queued[0].number} to ${queued[queued.length - 1].number} (sent together in one request)`;
      if (!skipFailures) throw new StepError(stepId, `${which}: ${outcome.call.detail}`);
      for (const q of queued) {
        failed.push({ item: q.number, error: outcome.call.detail });
        slots[q.index] = { status: "failed", item: q.number, error: outcome.call.detail };
      }
      continue;
    }
    const answer = isDict(outcome.call.output) ? outcome.call.output : {};
    for (const q of queued) {
      const slot: Record<string, unknown> = { batched: true, chunk, of: 0, status: answer.status ?? null, body: answer.body ?? null };
      slots[q.index] = slot;
      batchedSlots.push(slot);
      succeeded += 1;
    }
    const held = queued.filter((q) => q.held).length;
    if (held) run.claimedKeys.set(stepId, (run.claimedKeys.get(stepId) ?? 0) + held);
    noteWrite(run, stepId);
    written += queued.length;
    rows += queued.reduce((n, q) => n + parts[partOf.get(q.index) as number].length, 0);
    await noteProgress(run, stepId, Math.min(list.length, queued[queued.length - 1].index + 1), list.length);
  }
  // How many calls there were in all, now that it's known.
  for (const slot of batchedSlots) slot.of = requests;

  const cut = { ...(limited ? { limited } : {}), batched: { rows, requests, items: written } };
  if (!skipFailures) return { items: slots, count: slots.length, ...cut };
  if (failed.length && succeeded === 0) {
    const firstFailed = failed[0];
    throw new StepError(stepId, `Every record this loop tried failed (${failed.length} of ${failed.length}), so it stopped here. The first one, item ${firstFailed.item}: ${firstFailed.error}`);
  }
  return { items: slots, count: slots.length, failed, succeeded, ...cut };
}

function matchesCondition(condition: unknown, item: unknown): boolean {
  if (hasKey(condition, "and") && Array.isArray((condition as Record<string, unknown>).and)) {
    return ((condition as Record<string, unknown>).and as unknown[]).every((sub) => matchesCondition(sub, item));
  }
  const operator = pyGet(condition, "operator", "always");
  if (operator === "always") return true;
  const actual = itemValue(item, pyGet(condition, "field"));
  if (actual === null && operator !== "ne") return false;
  return compareValue(actual, operator, pyGet(condition, "value"));
}

/**
 * route: per-record rules -- for each item, the FIRST rule that matches it
 * runs its one step, and only that one. "when.field" is a path INTO THE
 * ITEM. An item matching nothing is left alone and counted, never dropped.
 * The rule's own step "condition" is honoured, before any key is claimed.
 * "dedupe_scope": "rule" keeps a separate record per rule, so a customer
 * sent the 30-day reminder is not skipped forever by the 60-day rule.
 */
async function runRoute(step: Record<string, unknown>, context: Context, run: Run): Promise<unknown> {
  const stepId = sid(step.id);
  const rawConfig = pyGet(step, "config", {});
  let items = loopInput(step, context, run);
  if (items !== null && !Array.isArray(items)) throw new StepError(stepId, listInputSentence(stepNameFor(run.refs.stepLabel(stepId), stepId), "input", pyGet(rawConfig, "input"), items));
  const limited = items !== null ? limitedBy(run, items as unknown[], step) : null;
  if (limited) items = (items as unknown[]).slice(0, limited.used);
  const rulesRaw = pyGet(rawConfig, "rules");
  const rules = (pyTruthy(rulesRaw) ? rulesRaw : []) as unknown[];
  if (!pyTruthy(rules)) throw new StepError(stepId, "route: config.rules must have at least one rule");
  for (const rule of rules) if (hasRepeat(isDict(rule) ? rule.step : null)) throw new StepError(stepId, REPEAT_IN_LOOP);
  // A test, and the list is a held-back write's placeholder: nothing to go through.
  if (items === null) return { items: [], count: 0, matched: {}, unmatched: 0, note: LOOP_OVER_PLACEHOLDER_NOTE };
  const list = items as unknown[];
  const dedupeTemplate = pyGet(rawConfig, "dedupe_key");
  const dedupeWindow = pyGet(rawConfig, "dedupe_window");
  const scopeByRule = pyGet(rawConfig, "dedupe_scope") === "rule";
  const pace = pacer(run, rawConfig);
  if (!run.dryRun) markLoopStart(run, stepId);

  const results: unknown[] = [];
  const tally = new Map<string, number>();
  let unmatched = 0;

  const processItem = async (index: number): Promise<ItemOutcome> => {
    const held = { key: false };
    return withClaim(run, await processOne(index, held), held);
  };
  const processOne = async (index: number, held: { key: boolean }): Promise<ItemOutcome> => {
    const number = index + 1;
    const item = list[index];
    const base = `${run.sitePrefix}loop/${stepId}/${number}`;
    try {
      const ruleIndex = rules.findIndex((r) => matchesCondition(pyTruthy(pyGet(r, "when")) ? (r as Record<string, unknown>).when : {}, item));
      if (ruleIndex === -1) return { t: "result", result: { status: "no_rule_matched", index, item: number }, unmatched: true };
      const rule = rules[ruleIndex] as Record<string, unknown>;
      const label = pyStr(pyTruthy(pyGet(rule, "label")) ? rule.label : `rule ${ruleIndex + 1}`);
      const iterationContext = { ...context, loop: { item, index, rule: label } };
      const ruleStep = pyTruthy(pyGet(rule, "step")) ? rule.step : {};
      if (!evaluateCondition(pyGet(ruleStep, "condition"), iterationContext, run.refs)) {
        return { t: "result", result: { status: "skipped", reason: "condition_not_met", rule: label } };
      }
      let key: string | null = null;
      if (pyTruthy(dedupeTemplate)) {
        const namespace = scopeByRule ? pyStr(pyTruthy(pyGet(ruleStep, "id")) ? (ruleStep as Record<string, unknown>).id : label) : null;
        const [claimed, alreadySeen] = await claimDedupeKey(stepId, dedupeTemplate, iterationContext, number, run, dedupeWindow, namespace, `${base}/claim`);
        key = claimed;
        if (alreadySeen && !run.skipDedupe) return { t: "result", result: { status: "skipped", reason: "duplicate", rule: label, dedupe_key: key } };
        // An earlier run's key (skip_dedupe ran it anyway): never released here.
        if (alreadySeen) key = null;
        else held.key = true;
      }
      await pace(`${base}/pace`);
      const carried = pyItem(rule, "step");
      let output: unknown;
      try {
        output = await executeStep(carried, iterationContext, run, `${base}/${sid(pyGet(carried, "id"))}`, true);
      } catch (err) {
        if (!(isStepError(err))) throw err;
        if (key !== null && !run.dryRun) {
          await releaseDedupeKey(run, stepId, key, number, `${base}/release`);
          held.key = false;
        }
        throw new StepError(stepId, `item ${number} (${label}): ${err.message}`);
      }
      return { t: "matched", label, output };
    } catch (err) {
      return { t: "raise", error: serializeError(err) };
    }
  };

  await runItems(
    run,
    stepId,
    list.length,
    processItem,
    (o) => o.t === "raise",
    (o) => {
      if (o.t === "raise") throw deserializeError(o.error);
      if (o.t === "matched") {
        tally.set(o.label, (tally.get(o.label) ?? 0) + 1);
        results.push({ rule: o.label, output: o.output });
        return;
      }
      if (o.t === "result") {
        if (o.unmatched) unmatched += 1;
        results.push(o.result);
      }
    },
    1,
    !loopOnlyReads(step),
  );
  // The per-rule tally: "12 matched Over 60 days, 0 unmatched" is the
  // difference between confidence and hoping.
  return { items: results, count: results.length, matched: Object.fromEntries(tally), unmatched, ...(limited ? { limited } : {}) };
}

// ---------------------------------------------------------------------------
// "Send again?": a step's "repeat", which makes its condition edge-triggered.
// workflow_interpreter.py: repeat_problem, claim_hold, release_hold,
// condition_read_settled, clear_holds_on_paths.
// ---------------------------------------------------------------------------

const REPEAT_CHOICES = ["every_time", "until_clear", "once_a_day"];
type Repeat = "until_clear" | "once_a_day";
/** The skip reason a held step is recorded with; the test view words it. */
const REPEAT_SKIP_REASONS: Record<Repeat, string> = { until_clear: "waiting_until_clear", once_a_day: "waiting_until_tomorrow" };

const REPEAT_UNKNOWN = '"repeat" must be "every_time", "until_clear" or "once_a_day".';
const REPEAT_NEEDS_CONDITION =
  '"repeat" needs a condition to watch: "until_clear" sends again only after its condition stops holding, and "once_a_day" counts the days it holds. Give this step a condition, or set "repeat" to "every_time".';
const REPEAT_ON_APPROVAL =
  "An approval can't be set to ask only once: skipping it would let the steps after it run without anyone approving them. Put \"repeat\" on the step that sends instead.";
const REPEAT_ON_CONTAINER = '"repeat" goes on the step that acts, not on a loop, a set of rules or a choice of paths. Put it on the step inside that sends.';
const REPEAT_SHARED_ID =
  '"repeat" needs a step id of its own: another step in this plan has the same id, and the two would share one memory of what was sent. Rename one of them.';
const REPEAT_IN_LOOP =
  "A step a loop or a rule carries can't use \"repeat\": the loop's own \"dedupe_key\" (Don't repeat for the same record) does that job, one record at a time.";

function repeatFallbackProblem(ownerId: string): string {
  return `A fallback step runs only when "${ownerId}" fails, so "repeat" can't apply to it. Put it on "${ownerId}" instead.`;
}

/** `step.get("repeat") not in (None, "every_time")`: anything but nothing or the default. */
function hasRepeat(step: unknown): boolean {
  if (!isDict(step)) return false;
  const repeat = step.repeat;
  return repeat !== undefined && repeat !== null && repeat !== "every_time";
}

/** Whether a condition can ever be false: not missing, not empty, not "always", and an "and" only when one of its parts is a test. */
function conditionHasTest(condition: unknown): boolean {
  if (!isDict(condition) || Object.keys(condition).length === 0) return false;
  if (Array.isArray(condition.and)) return condition.and.some(conditionHasTest);
  const operator = condition.operator;
  return pyTruthy(operator) && operator !== "always";
}

/** Why this step's "repeat" can't be honoured, or null (every_time and no "repeat" included). */
function repeatProblem(step: Record<string, unknown>, run: Run): string | null {
  if (!hasRepeat(step)) return null;
  const repeat = step.repeat;
  if (typeof repeat !== "string" || !REPEAT_CHOICES.includes(repeat)) return REPEAT_UNKNOWN;
  if (step.type === "await_approval") return REPEAT_ON_APPROVAL;
  if (step.type === "for_each" || step.type === "route" || step.type === "branch") return REPEAT_ON_CONTAINER;
  if (!conditionHasTest(step.condition)) return REPEAT_NEEDS_CONDITION;
  if (typeof step.id === "string" && run.duplicateIds.has(step.id)) return REPEAT_SHARED_ID;
  return null;
}

/** The step ids used more than once anywhere in the plan: top level, carried steps, every path. */
function duplicateStepIds(steps: unknown): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  const walk = (items: unknown): void => {
    if (!Array.isArray(items)) return;
    for (const step of items) {
      if (!isDict(step)) continue;
      if (typeof step.id === "string") (seen.has(step.id) ? repeated : seen).add(step.id);
      const config = isDict(step.config) ? step.config : {};
      const carried: unknown[] = [];
      if (isDict(config.step)) carried.push(config.step);
      for (const rule of (pyTruthy(config.rules) && Array.isArray(config.rules) ? config.rules : []) as unknown[]) if (isDict(rule) && isDict(rule.step)) carried.push(rule.step);
      walk(carried);
      for (const branch of (Array.isArray(config.branches) ? config.branches : []) as unknown[]) if (isDict(branch)) walk(branch.steps);
      walk(config.default_steps);
    }
  };
  walk(steps);
  return repeated;
}

function repeatOf(step: unknown): Repeat | null {
  const repeat = isDict(step) ? step.repeat : null;
  return repeat === "until_clear" || repeat === "once_a_day" ? repeat : null;
}

/** The reserved duplicate key a step's "repeat" is remembered by: "hold|<id>", "hold|<id>|2026-10-01". */
function holdKey(stepId: string, repeat: Repeat, run: Run): string {
  const key = `hold|${stepId}`;
  // The day the run STARTED, in its zone: both engines read the same clock for it.
  return repeat === "once_a_day" ? `${key}|${run.startDay}` : key;
}

/** Claims the step's hold before it runs: [key, alreadyHeld]. A test only checks. A hold that can't be checked fails the step. */
async function claimHold(run: Run, stepId: string, repeat: Repeat, site: CallSite): Promise<[string, boolean]> {
  const key = holdKey(stepId, repeat, run);
  try {
    const answer = await run.host.dedupe({ workflowId: run.workflowId, stepId, key, record: !run.dryRun }, site);
    return [key, pyTruthy(pyGet(answer, "seen"))];
  } catch (err) {
    // The claim may have landed with only its answer lost: given back, since a duplicate alert beats a missed one.
    if (!run.dryRun) await releaseHold(run, stepId, key, "after its claim couldn't be confirmed", `${site}/release`);
    throw new StepError(stepId, `couldn't check whether this step already ran -- ${redactUrls(errorText(err))}`);
  }
}

/** Gives a hold back. Best-effort: logged, and tried again by the next run that should release it. `claimedBefore`: clearing only. */
async function releaseHold(run: Run, stepId: string, key: string, why: string, site: CallSite, claimedBefore: string | null = null): Promise<boolean> {
  try {
    await run.host.releaseDedupe({ workflowId: run.workflowId, stepId, key, ...(claimedBefore ? { claimedBefore } : {}) }, site);
    return true;
  } catch (err) {
    run.host.log(`[repeat] couldn't release the hold on ${stepId} ${why}: ${redactUrls(errorText(err))}`);
    return false;
  }
}

/** Every "field" a condition reads, through "and". */
function conditionFields(condition: unknown): unknown[] {
  if (!isDict(condition)) return [];
  if (Array.isArray(condition.and)) return condition.and.flatMap(conditionFields);
  return hasKey(condition, "field") ? [condition.field] : [];
}

/**
 * A record that can be trusted as an answer: it succeeded, or its OWN
 * condition was read and came out false. A failure, a step waiting on its
 * "repeat", a skip whose condition read something unsettled ("settled":
 * false), or no record at all is not.
 */
function recordSettled(record: unknown): boolean {
  if (!isDict(record)) return false;
  if (record.status === "success") return true;
  return record.status === "skipped" && (record.reason === undefined || record.reason === null) && record.settled !== false;
}

/**
 * Whether every step this condition reads from gave a trustworthy answer in
 * this run. A condition false only because the step it reads failed has not
 * CLEARED, so a hold stays until a run reads it and finds it false.
 */
function conditionReadSettled(condition: unknown, context: Context): boolean {
  for (const field of conditionFields(condition)) {
    if (typeof field === "string" && field.startsWith("steps.")) {
      const parts = field.split(".");
      const record = parts.length > 1 && Object.prototype.hasOwnProperty.call(context.steps, parts[1]) ? context.steps[parts[1]] : null;
      if (!recordSettled(record)) return false;
    }
  }
  return true;
}

function branchPaths(step: Record<string, unknown>): { branches: unknown[]; defaultSteps: unknown } {
  const config = isDict(step.config) ? step.config : {};
  return { branches: Array.isArray(config.branches) ? config.branches : [], defaultSteps: config.default_steps };
}

/** The ids of every "until_clear" step in these lists, with every path of any branch among them, in plan order. */
function untilClearSteps(steps: unknown): string[] {
  const found: string[] = [];
  if (!Array.isArray(steps)) return found;
  for (const step of steps) {
    if (!isDict(step)) continue;
    if (step.repeat === "until_clear" && typeof step.id === "string") found.push(step.id);
    if (step.type === "branch") {
      const { branches, defaultSteps } = branchPaths(step);
      for (const branch of branches) if (isDict(branch)) found.push(...untilClearSteps(branch.steps));
      found.push(...untilClearSteps(defaultSteps));
    }
  }
  return found;
}

/** Every step id in these lists and the paths of any branch among them. */
function stepIdsIn(steps: unknown, into = new Set<string>()): Set<string> {
  if (!Array.isArray(steps)) return into;
  for (const step of steps) {
    if (!isDict(step)) continue;
    if (typeof step.id === "string") into.add(step.id);
    if (step.type === "branch") {
      const { branches, defaultSteps } = branchPaths(step);
      for (const branch of branches) if (isDict(branch)) stepIdsIn(branch.steps, into);
      stepIdsIn(defaultSteps, into);
    }
  }
  return into;
}

/**
 * A step on a path the run didn't take has cleared: the choice of path is
 * part of its condition. Re-arms every "until_clear" step there, except one
 * whose id ran (or sits on the path taken) in this run. A test releases nothing.
 */
async function clearHoldsOnPaths(paths: unknown[], keep: Set<string>, context: Context, run: Run): Promise<void> {
  if (run.dryRun) return;
  const done = new Set<string>();
  for (const path of paths) {
    for (const stepId of untilClearSteps(path)) {
      if (keep.has(stepId) || done.has(stepId) || Object.prototype.hasOwnProperty.call(context.steps, stepId)) continue;
      done.add(stepId);
      await releaseHold(run, stepId, holdKey(stepId, "until_clear", run), "on a path the run didn't take", `${run.sitePrefix}step/${stepId}/hold/clear`, run.startedAt);
    }
  }
}

// ---------------------------------------------------------------------------
// Approvals.
// ---------------------------------------------------------------------------

const APPROVAL_DEFAULT_PROMPT = "This run is waiting for someone to approve it.";
/** One filled-in value in an approval's question. A count or a name fits; a whole list referenced by mistake is cut. */
const MAX_APPROVAL_VALUE_CHARS = 200;

/**
 * One resolved value, made safe to sit in the question a person decides on.
 * The value is DATA -- a customer's name from MYOB, a webhook's field -- and
 * the question also reaches a Teams card, where text is Markdown: it is put
 * on one line, capped, and "](" is broken so "[Approve](url)" in a record
 * cannot become a link on a card that carries the bot's name.
 */
function approvalPromptValue(resolved: unknown): string {
  let text = typeof resolved === "object" && resolved !== null ? pyJsonDumps(resolved) : pyStr(resolved);
  text = pyStrip(collapseWhitespace(text)).split("](").join("] (");
  if (pyLen(text) > MAX_APPROVAL_VALUE_CHARS) text = `${pySlice(text, 0, MAX_APPROVAL_VALUE_CHARS - 1).replace(/[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/, "")}…`;
  return text;
}

/**
 * The question the approver reads, its "{{ }}" filled in from what the run
 * has done so far. If any reference doesn't resolve (or is null), the prompt
 * as written is used: an approval exists to stop a run safely, and its
 * wording must never be the reason the run fails instead of pausing.
 */
function approvalPrompt(config: unknown, context: Record<string, unknown>, clock: Clock, scope: RefScope): string {
  const rawValue = pyGet(config, "prompt");
  if (rawValue === null || (typeof rawValue === "string" && !pyStrip(rawValue))) return APPROVAL_DEFAULT_PROMPT;
  const raw = typeof rawValue === "string" ? rawValue : pyStr(rawValue);
  let text: string;
  try {
    text = raw.replace(templateGlobal(), (_m, token: string) => {
      const resolved = resolveTemplateToken(token, context, clock, scope);
      if (resolved === null || resolved === undefined) throw new KeyError(token);
      return approvalPromptValue(resolved);
    });
  } catch {
    return raw;
  }
  return pyStrip(text) ? text : raw;
}

// ---------------------------------------------------------------------------
// A list of steps, and a branch.
// ---------------------------------------------------------------------------

/**
 * Runs a list of steps in order against `context` -- the ONE engine behind
 * both the top-level list and a branch's chosen path, so a branch gets the
 * same condition / on_failure / verified-call handling rather than a second,
 * drifting copy. "<id>_fallback" is looked up in THIS list, and runs only
 * when <id> fails.
 */
async function runSteps(steps: unknown[], context: Context, run: Run): Promise<void> {
  const fallbackIds = new Set(steps.map((s) => `${sid(pyItem(s, "id"))}_fallback`));
  for (const step of steps) {
    const stepIdRaw = pyItem(step, "id");
    const stepId = sid(stepIdRaw);
    const s = step as Record<string, unknown>;
    // "<x>_fallback" is what runs when <x> fails, and only then.
    if (fallbackIds.has(stepId)) continue;
    // A resumed run arrives with the first half's outputs already here,
    // which is exactly the record of what not to do again. By presence, not
    // by index: a definition can be edited while a run is paused.
    if (Object.prototype.hasOwnProperty.call(context.steps, stepId)) continue;
    // "repeat": refused outright when it can't be honoured, whatever
    // on_failure says -- a plan the validator would have refused.
    const problem = repeatProblem(s, run);
    if (problem) {
      context.steps[stepId] = { status: "error", error: problem };
      throw new StepError(stepId, problem);
    }
    const repeat = repeatOf(s);
    // Where this step's own placeholder fills start (its condition, its
    // settings, every item of a loop it runs). A branch's are its inner steps'.
    const fillsMark = run.refs.fills.length;
    if (!evaluateCondition(pyGet(s, "condition"), context, run.refs)) {
      const record: Record<string, unknown> = { status: "skipped", output: null };
      if (assumedSince(run.refs.fills, fillsMark).length) record.assumed = assumedSince(run.refs.fills, fillsMark);
      const settled = conditionReadSettled(pyGet(s, "condition"), context);
      // Skipped only because what it reads failed: a step reading THIS one can't count its skip as an answer either.
      if (!settled) record.settled = false;
      if (repeat === "until_clear" && settled) {
        // Read and false: it has cleared, so the next time it holds the step runs again.
        if (run.dryRun) record.hold = "would_clear";
        else if (await releaseHold(run, stepId, holdKey(stepId, repeat, run), "now that its condition has cleared", `${run.sitePrefix}step/${stepId}/hold/clear`, run.startedAt)) record.hold = "cleared";
      }
      context.steps[stepId] = record;
      if (pyItem(s, "type") === "branch" && settled) {
        // None of its paths ran, so every path's waiting step has cleared.
        const { branches, defaultSteps } = branchPaths(s);
        const paths = [...branches.filter(isDict).map((b) => b.steps), defaultSteps];
        await clearHoldsOnPaths(paths, new Set(), context, run);
      }
      continue;
    }
    const onFailure = pyGet(s, "on_failure", "halt");
    // The key this run claimed (not one an earlier run set, which a failure
    // here must not give back), and whether the step is held.
    let claimedHold: string | null = null;
    let holding = false;
    try {
      if (repeat) {
        // Claimed before the step runs, so two overlapping runs can't both
        // send; released below if it fails. skip_dedupe runs it anyway.
        const [key, alreadyHeld] = await claimHold(run, stepId, repeat, `${run.sitePrefix}step/${stepId}/hold`);
        if (alreadyHeld && !run.skipDedupe) {
          context.steps[stepId] = { status: "skipped", reason: REPEAT_SKIP_REASONS[repeat], output: null };
          continue;
        }
        holding = true;
        claimedHold = alreadyHeld ? null : key;
      }
      const type = pyItem(s, "type");
      // The pages watching this run see which step it is on (a branch is its inner steps).
      if (type !== "branch") await noteProgress(run, stepId, null, null);
      let output: unknown;
      if (type === "for_each") output = await runForEach(s, context, run);
      else if (type === "route") output = await runRoute(s, context, run);
      else if (type === "branch") output = await runBranch(s, context, run);
      else if (type === "await_approval") {
        // Raised here rather than in the driver so the pause carries the
        // step's real id. Inside a branch this works out on its own: the
        // branch never completes, so a resumed run re-enters it and skips
        // the inner steps already recorded.
        throw new ApprovalRequired(stepId, approvalPrompt(pyTruthy(pyGet(s, "config")) ? s.config : {}, context, run.clock, run.refs));
      } else {
        try {
          output = await executeStep(s, context, run, `${run.sitePrefix}step/${stepId}`);
        } catch (err) {
          // An email to people outside the company, with no approval yet: the run pauses at THIS step, and once
          // approved runs it again with `approved` (run.approvedSends). A hold it claimed waits with it.
          if (!isEmailNeedsApproval(err)) throw err;
          if (claimedHold && !run.dryRun) await releaseHold(run, stepId, claimedHold, "while it waits for an approval", `${run.sitePrefix}step/${stepId}/hold/wait`);
          throw new ApprovalRequired(stepId, err.prompt);
        }
      }
      context.steps[stepId] = { status: "success", output };
      // A step that sends or changes something completed (a loop's own writes are noted item by item).
      if (type !== "for_each" && type !== "route" && type !== "branch" && stepMayWrite(s) && !(isDict(output) && output.skipped === true)) noteWrite(run, stepId);
      // A test's stand-in: a reference past what it holds reads as TEST_PLACEHOLDER instead of failing.
      if (run.dryRun && stepWasSimulated(s, output)) (context.steps[stepId] as Record<string, unknown>).simulated = true;
      if (type !== "branch" && assumedSince(run.refs.fills, fillsMark).length) (context.steps[stepId] as Record<string, unknown>).assumed = assumedSince(run.refs.fills, fillsMark);
      if (holding) (context.steps[stepId] as Record<string, unknown>).hold = run.dryRun ? "would_set" : "set";

      if (type === "nango_proxy") {
        // Evidence a provider/method/path/query shape works: a call that
        // really ran (GET/HEAD run for real even in a test).
        const stepConfig = pyGet(s, "config", {});
        const method = pyStr(pyGet(stepConfig, "method", "GET")).toUpperCase();
        const wasRealCall = !(run.dryRun && method !== "GET" && method !== "HEAD");
        if (wasRealCall && pyTruthy(pyGet(stepConfig, "integration_id")) && pyTruthy(pyGet(stepConfig, "path"))) {
          const query = pyTruthy(pyGet(stepConfig, "query")) ? (stepConfig as Record<string, unknown>).query : {};
          run.verifiedCalls.push({
            provider: (stepConfig as Record<string, unknown>).integration_id,
            method,
            path: (stepConfig as Record<string, unknown>).path,
            query_params: isDict(query) ? Object.keys(query).sort() : [],
          });
        }
      }
    } catch (err) {
      if (!(isStepError(err))) throw err;
      context.steps[stepId] = { status: "error", error: err.message };
      // The step failed and nothing told anyone: the hold this run claimed is given back and the next run tries again.
      const giveBackHold = async (): Promise<void> => {
        if (claimedHold && !run.dryRun && (await releaseHold(run, stepId, claimedHold, "after the step failed", `${run.sitePrefix}step/${stepId}/hold/release`))) {
          (context.steps[stepId] as Record<string, unknown>).hold = "released";
        }
      };
      const fallback = onFailure === "fallback" ? steps.find((x) => sid(pyItem(x, "id")) === `${stepId}_fallback`) : undefined;
      if (fallback === undefined) {
        await giveBackHold();
        if (onFailure === "halt" || onFailure === "fallback") throw err;
        continue; // on_failure "continue": already recorded above, keep going.
      }
      const fallbackId = sid(pyItem(fallback, "id"));
      let fallbackOutput: unknown;
      let fallbackMark = run.refs.fills.length;
      try {
        if (hasRepeat(fallback)) {
          const fallbackProblem = repeatFallbackProblem(stepId);
          context.steps[fallbackId] = { status: "error", error: fallbackProblem };
          throw new StepError(fallbackId, fallbackProblem);
        }
        fallbackMark = run.refs.fills.length;
        fallbackOutput = await executeStep(fallback, context, run, `${run.sitePrefix}step/${fallbackId}`);
      } catch (fallbackErr) {
        if (isStepError(fallbackErr)) await giveBackHold();
        throw fallbackErr;
      }
      context.steps[fallbackId] = { status: "success", output: fallbackOutput };
      if (stepMayWrite(fallback) && !(isDict(fallbackOutput) && fallbackOutput.skipped === true)) noteWrite(run, fallbackId);
      if (run.dryRun && isDict(fallback) && stepWasSimulated(fallback, fallbackOutput)) (context.steps[fallbackId] as Record<string, unknown>).simulated = true;
      if (assumedSince(run.refs.fills, fallbackMark).length) (context.steps[fallbackId] as Record<string, unknown>).assumed = assumedSince(run.refs.fills, fallbackMark);
      // The fallback told them instead, so the step stays held: a send that's down mustn't become a fallback every ten minutes.
      if (holding) (context.steps[stepId] as Record<string, unknown>).hold = run.dryRun ? "would_set" : "set";
    }
  }
}

/**
 * branch: picks the FIRST entry in config.branches whose condition passes
 * and runs THAT path's steps through runSteps; falls back to default_steps;
 * does nothing if neither. Only the path taken ever runs.
 */
async function runBranch(step: Record<string, unknown>, context: Context, run: Run): Promise<unknown> {
  const config = pyGet(step, "config", {});
  const branches = pyGet(config, "branches", []) as unknown[];
  const defaultSteps = pyGet(config, "default_steps", []);
  let chosenLabel: unknown = null;
  let chosenSteps: unknown = defaultSteps;
  let chosenIndex: number | null = null;
  for (const [index, branch] of branches.entries()) {
    if (evaluateCondition(pyGet(branch, "condition"), context, run.refs)) {
      chosenLabel = pyGet(branch, "label");
      chosenSteps = pyGet(branch, "steps", []);
      chosenIndex = index;
      break;
    }
  }
  const ran = pyTruthy(chosenSteps);
  if (ran) await runSteps(chosenSteps as unknown[], context, run);
  // The paths not taken: an "until_clear" step there has cleared -- unless the
  // choice itself rested on a step that failed or was skipped.
  if (branches.every((b) => !isDict(b) || conditionReadSettled(b.condition, context))) {
    const notTaken: unknown[] = [];
    branches.forEach((b, i) => {
      if (isDict(b) && i !== chosenIndex) notTaken.push(b.steps);
    });
    if (chosenIndex !== null) notTaken.push(defaultSteps);
    await clearHoldsOnPaths(notTaken, stepIdsIn(chosenSteps), context, run);
  }
  return { branch_taken: chosenLabel, ran };
}

// ---------------------------------------------------------------------------
// Which step a failed run stopped at.
// ---------------------------------------------------------------------------

/** The step with this id anywhere in the plan: top level, a carried step, a path, the "otherwise" steps. */
function findStep(steps: unknown, stepId: string): Record<string, unknown> | null {
  if (!Array.isArray(steps)) return null;
  for (const step of steps) {
    if (!isDict(step)) continue;
    if (step.id === stepId) return step;
    const config = isDict(step.config) ? step.config : {};
    const carried: unknown[] = [];
    if (isDict(config.step)) carried.push(config.step);
    for (const rule of (pyTruthy(config.rules) ? config.rules : []) as unknown[]) if (isDict(rule) && isDict(rule.step)) carried.push(rule.step);
    const inCarried = findStep(carried, stepId);
    if (inCarried) return inCarried;
    for (const branch of (pyTruthy(config.branches) ? config.branches : []) as unknown[]) {
      const found = findStep(isDict(branch) ? branch.steps : null, stepId);
      if (found) return found;
    }
    const inDefault = findStep(config.default_steps, stepId);
    if (inDefault) return inDefault;
  }
  return null;
}

/** The name a person sees for this step, else its id; null when the plan has no step with this id. workflow_interpreter.py step_label. */
function stepLabelIn(steps: unknown, stepId: string): string | null {
  const step = findStep(steps, stepId);
  if (!step) return null;
  const name = step.name;
  return pySlice(typeof name === "string" && pyStrip(name) ? pyStrip(name) : stepId, 0, 120);
}

/** {id, name} of the step a failed run stopped at: the StepError's own (innermost) step, else the last one recorded as an error. */
function failedStepOf(err: unknown, workflow: Record<string, unknown>, context: Context): { id: string; name: string } | null {
  let stepId: unknown = null;
  if (isStepError(err)) stepId = err.stepId;
  else {
    for (const [id, record] of Object.entries(context.steps).reverse()) {
      if (isDict(record) && record.status === "error") {
        stepId = id;
        break;
      }
    }
  }
  if (typeof stepId !== "string" || !stepId) return null;
  const step = findStep(workflow.steps, stepId) ?? {};
  const name = typeof step.name === "string" && pyStrip(step.name) ? step.name : stepId;
  return { id: pySlice(stepId, 0, 80), name: pySlice(pyStr(name), 0, 120) };
}

// ---------------------------------------------------------------------------
// Reporting to the app.
// ---------------------------------------------------------------------------

/**
 * Tells the app how a run went. Best-effort on purpose, and deliberately
 * last: the side effects have already happened, and failing to write the
 * history down must never turn a successful run into a failed one.
 */
async function reportRun(
  run: Run,
  startedAt: string,
  status: "succeeded" | "failed" | "paused",
  stepCount: number,
  error: string | null,
  failedStep: { id: string; name: string } | null = null,
  site = "",
  given: { released: Record<string, number> | null; kept: Record<string, number> | null } | null = null,
  quiet = false,
): Promise<void> {
  try {
    await run.host.reportRun(
      {
        workflowId: run.workflowId,
        job_id: run.host.jobId(),
        status,
        dry_run: run.dryRun,
        started_at: startedAt,
        step_count: stepCount,
        error,
        ...(failedStep ? { failed_step: failedStep.id, failed_step_name: failedStep.name } : {}),
        script_version: SCRIPT_VERSION,
        engine: ENGINE_NAME,
        ...(given?.released ? { released_keys: given.released } : {}),
        ...(given?.kept ? { kept_keys: given.kept } : {}),
        ...(quiet ? { quiet: true } : {}),
      },
      `${run.sitePrefix}run/report/${status}${site}`,
    );
  } catch (err) {
    run.host.log(`Could not report this run to the engine (the run itself was unaffected): ${redactUrls(errorText(err))}`);
  }
}

/**
 * Whether a run that succeeded had nothing new to do: the plan has at least
 * one loop, no loop went through a record (an empty list, or every record
 * skipped as already done, by its condition or by no rule matching), and no
 * step that sends or changes anything ran. Read from the run's own records
 * -- counts and statuses only. The Runs tab then says "Nothing new to do"
 * instead of "5 steps ran", so an hourly schedule's quiet runs don't look
 * like work.
 */
function runWasQuiet(workflow: Record<string, unknown>, context: Context): boolean {
  const loops = loopsIn(workflow);
  if (!loops.length) return false;
  const loopIds = new Set(loops.map((l) => l.stepId));
  for (const loop of loops) {
    const record = context.steps[loop.stepId];
    if (!isDict(record) || record.status !== "success") continue;
    const items = isDict(record.output) && Array.isArray(record.output.items) ? record.output.items : [];
    const quietItem = (item: unknown) => isDict(item) && (item.status === "skipped" || item.status === "no_rule_matched");
    if (!items.every(quietItem)) return false;
  }
  let acted = false;
  const walk = (steps: unknown): void => {
    if (!Array.isArray(steps) || acted) return;
    for (const raw of steps) {
      if (!isDict(raw) || typeof raw.id !== "string") continue;
      if (raw.type === "branch") {
        const config = isDict(raw.config) ? raw.config : {};
        if (Array.isArray(config.branches)) for (const b of config.branches) walk(isDict(b) ? b.steps : null);
        walk(config.default_steps);
        continue;
      }
      if (loopIds.has(raw.id) || raw.type === "await_approval") continue;
      const record = context.steps[raw.id];
      // An email that skipped itself on a day with nothing to report (send_when_empty: false) did nothing either.
      const skippedItself = isDict(record) && isDict(record.output) && record.output.skipped === true;
      if (isDict(record) && record.status === "success" && !skippedItself && !stepChangesNothing(raw)) acted = true;
    }
  };
  walk(workflow.steps);
  return !acted;
}

/**
 * A run that FAILED gives back the duplicate keys it claimed for the loops
 * that only read (loop-keys.ts `loopsGivingBackOnFailure`: a read, a model's
 * answer, a list step -- or whatever `dedupe_keep_on_failure` says), so the
 * next run reads those records again rather than skipping them as done when
 * nothing came of them. A loop that writes keeps its keys: doing a record
 * again could send it twice. A test claims nothing and gives nothing back,
 * and neither does a hold (`hold|`), which the app never touches here. The
 * host deletes by this run's own id, so a retried or replayed call deletes
 * nothing more; the counts come from the items' recorded outcomes, so they
 * read the same on every replay. Best-effort: the run has already failed.
 */
async function giveBackKeys(run: Run, workflow: Record<string, unknown>): Promise<{ released: Record<string, number> | null; kept: Record<string, number> | null }> {
  const none = { released: null, kept: null };
  if (run.dryRun || !run.claimedKeys.size) return none;
  const candidates = loopsGivingBackOnFailure(workflow).filter((id) => (run.claimedKeys.get(id) ?? 0) > 0);
  // Only while nothing that writes has completed since the loop started: once
  // a later step used these records (an append landed, a file moved), reading
  // them again would add them twice. Those stay done, and the run says so.
  const usedLater = (id: string) => {
    const started = run.loopStartedAt.get(id) ?? Number.POSITIVE_INFINITY;
    for (const [by, at] of run.lastWriteBy) if (by !== id && at > started) return true;
    return false;
  };
  const stepIds = candidates.filter((id) => !usedLater(id));
  const keptIds = candidates.filter(usedLater);
  const kept = keptIds.length ? Object.fromEntries(keptIds.map((id) => [id, run.claimedKeys.get(id) as number])) : null;
  if (!stepIds.length || !run.host.releaseRunKeys) return { released: null, kept };
  try {
    await run.host.releaseRunKeys({ workflowId: run.workflowId, stepIds }, `${run.sitePrefix}run/give-back`);
  } catch (err) {
    run.host.log(`[dedupe] couldn't give back what this failed run read, so those records stay done: ${redactUrls(errorText(err))}`);
    return { released: null, kept };
  }
  return { released: Object.fromEntries(stepIds.map((id) => [id, run.claimedKeys.get(id) as number])), kept };
}

// ---------------------------------------------------------------------------
// main()
// ---------------------------------------------------------------------------

interface LegPaused extends EnginePaused {
  /** The inputs the paused leg ran with, so the leg after an approval runs against the same question. */
  inputsUsed: unknown;
  runOptions: { for_each_limit: number | null; skip_dedupe: boolean; timezone: string; test_item_cap?: number };
  expiresAt: string | null;
}

/**
 * One run of the plan, exactly as workflow_interpreter.py's main(): load the
 * plan, resolve inputs, run the steps, report. A run carried on after an
 * approval is this again with `resume` (a Windmill-style resume, or a
 * durable host that waited in place -- see runEngine).
 */
async function runLeg(params: EngineParams, host: EngineHost, leg: number): Promise<EngineSucceeded | LegPaused> {
  const zone: RunZone = resolveRunTimezone(params.timezone, (line) => host.log(line));
  const clock: Clock = { now: () => host.now(), zone };
  const workflowId = params.workflow_id;
  const dryRun = Boolean(params.dry_run);
  const forEachLimit = params.for_each_limit === undefined || params.for_each_limit === null ? null : params.for_each_limit;
  const skipDedupe = Boolean(params.skip_dedupe);
  // A test's cap on loops that spend credit per record: a whole number, a test only.
  const testItemCap = dryRun && typeof params.test_item_cap === "number" && Number.isInteger(params.test_item_cap) && params.test_item_cap >= 1 ? params.test_item_cap : null;
  const triggeredBy = params.triggered_by ?? "schedule";
  // Taken before anything can fail, so a run that never reached its first
  // step still has a start time in its record.
  const startedAt = formatUtcZ(host.now());
  const startDay = dedupePeriod("day", host.now(), zone) ?? "";
  const run: Run = {
    host,
    workflowId,
    dryRun,
    forEachLimit,
    testItemCap,
    skipDedupe,
    clock,
    providerHeaders: {},
    verifiedCalls: [],
    sitePrefix: leg ? `leg${leg + 1}/` : "",
    startedAt,
    startDay,
    duplicateIds: new Set(),
    untracedFiles: new Map(),
    refs: { stepLabel: () => null, dryRun, fills: [] },
    claimedKeys: new Map(),
    seq: 0,
    lastWriteBy: new Map(),
    approvedSends: new Set(),
    batchOff: new Set(),
    loopStartedAt: new Map(),
  };

  // A fetch that fails is a run that didn't happen, and it is written down
  // as a failed run -- except the 409 for a switched-off plan, which is the
  // app refusing on purpose and not a failure of the plan.
  let engineResponse: unknown;
  try {
    engineResponse = await host.loadWorkflow({ workflowId, triggeredBy, scriptVersion: SCRIPT_VERSION }, `${run.sitePrefix}run/load`);
  } catch (err) {
    if (isHTTPError(err) && err.status === 409) throw err;
    await reportRun(run, startedAt, "failed", 0, pySlice(`Couldn't load this plan to run it: ${redactUrls(errorText(err))}`, 0, 1000));
    throw err;
  }
  let workflow: Record<string, unknown>;
  try {
    const definition = pyItem(engineResponse, "definition");
    if (!isDict(definition) || !Array.isArray(definition.steps)) throw new ValueError("the plan came back without any steps");
    workflow = definition;
    run.duplicateIds = duplicateStepIds(definition.steps);
    run.untracedFiles = new Map(fileSourceProblems(definition).map((p) => [p.stepId, p]));
    run.refs.stepLabel = (id) => stepLabelIn(definition.steps, id);
  } catch (err) {
    await reportRun(run, startedAt, "failed", 0, pySlice(`Couldn't load this plan to run it: ${redactUrls(errorText(err))}`, 0, 1000));
    throw err;
  }

  // Per-connection configuration, keyed by integration_id:
  // "{{ connection.myob-acmefleet.reminder_days }}". Header values typed onto
  // a connection are NOT here (the app strips them: withoutHeaderValues);
  // they arrive only as provider_headers, which no template can reach.
  const connectionMetadata = pyTruthy(pyGet(engineResponse, "connection_metadata")) ? (engineResponse as Record<string, unknown>).connection_metadata : {};
  const providerHeaders = pyTruthy(pyGet(engineResponse, "provider_headers")) ? (engineResponse as Record<string, unknown>).provider_headers : {};
  const batchOff = pyGet(engineResponse, "batch_off");
  run.batchOff = new Set(Array.isArray(batchOff) ? batchOff.filter((x): x is string => typeof x === "string") : []);
  run.providerHeaders = isDict(providerHeaders) ? providerHeaders : {};

  const timeValues: Record<string, unknown> = {};
  for (const name of ["now", "today_start", "today_end"]) timeValues[name] = resolveTimeToken(name, clock.now(), zone);

  // A schedule can store "{{ today_start }}" as an input's value; resolved
  // fresh on every firing. Anything else in an input is DATA and stays as it came.
  let inputs = interpolateTimeTokensOnly(params.inputs ?? {}, clock);

  const inputsSpec = pyTruthy(pyGet(workflow, "inputs")) ? workflow.inputs : {};
  const required = pyGet(inputsSpec, "required", []) as unknown[];
  const hasInput = (name: unknown): boolean =>
    isDict(inputs) ? typeof name === "string" && Object.prototype.hasOwnProperty.call(inputs, name) : Array.isArray(inputs) ? inputs.some((x) => x === name) : false;
  const missing = (Array.isArray(required) ? required : []).filter((name) => !hasInput(name));
  if (missing.length) {
    // "Missing required inputs" stays at the front -- the Test tab reads it.
    const one = missing.length === 1;
    const message = `Missing required inputs: ${missing.map(pyStr).join(", ")}. This plan needs ${one ? "that value" : "those values"} every time it runs -- add ${
      one ? "it" : "them"
    } to the schedule or the test form, then run it again.`;
    await reportRun(run, startedAt, "failed", 0, pySlice(message, 0, 1000));
    throw new ValueError(message);
  }

  // A resumed run starts from what the first half produced; runSteps skips
  // any step already present, so a workflow that had already sent an email
  // before it paused does not send it again. The approval step itself is
  // seeded with the decision, so later steps can read who approved it.
  const restoredSteps: Record<string, unknown> = {};
  if (pyTruthy(params.resume)) {
    const recorded = pyTruthy(pyGet(params.resume, "context")) ? (params.resume as Record<string, unknown>).context : {};
    if (isDict(pyGet(recorded, "steps"))) Object.assign(restoredSteps, (recorded as Record<string, unknown>).steps);
    if (!dryRun) {
      // A real run reads no placeholder, whatever a record restored from the first half says.
      for (const [id, record] of Object.entries(restoredSteps)) {
        if (isDict(record) && "simulated" in record) {
          const { simulated: _dropped, ...rest } = record;
          restoredSteps[id] = rest;
        }
      }
    }
    // The first half's inputs win: every restored output was computed from them.
    if (isDict(pyGet(recorded, "inputs"))) inputs = (recorded as Record<string, unknown>).inputs;
    const decision = pyTruthy(pyGet(params.resume, "decision")) ? (params.resume as Record<string, unknown>).decision : {};
    const approvalStepId = pyGet(params.resume, "step_id");
    const pausedStep = pyTruthy(approvalStepId) ? findStep(workflow.steps, pyStr(approvalStepId)) : null;
    if (pausedStep && pausedStep.type === "send_email") {
      // An email that waited for its own approval: approved, it runs now (it was never sent), allowed to go outside.
      run.approvedSends.add(pyStr(approvalStepId));
    } else if (pyTruthy(approvalStepId)) {
      restoredSteps[pyStr(approvalStepId)] = {
        status: "success",
        output: { approved: true, decided_by: pyGet(decision, "decided_by"), decided_at: pyGet(decision, "decided_at"), note: pyGet(decision, "note") },
      };
    }
  }

  const context: Context = { inputs, steps: restoredSteps, connection: connectionMetadata, ...timeValues };

  try {
    await runSteps(workflow.steps as unknown[], context, run);
  } catch (err) {
    if (isApprovalRequired(err)) {
      // Not a failure: a person decides this. Written down so they can.
      // Unlike a run report, losing this one would be a run that stopped and
      // that nobody will ever be told about, so a failure here is raised.
      const runOptions = { for_each_limit: forEachLimit, skip_dedupe: skipDedupe, timezone: zone.name, ...(testItemCap !== null ? { test_item_cap: testItemCap } : {}) };
      const answer = await host.pause(
        {
          workflowId,
          step_id: err.stepId,
          prompt: err.prompt,
          dry_run: dryRun,
          run_options: runOptions,
          job_id: host.jobId(),
          context: { inputs: pyGet(context, "inputs", {}), steps: pyGet(context, "steps", {}) },
          engine: ENGINE_NAME,
          script_version: SCRIPT_VERSION,
        },
        `${run.sitePrefix}approval/${err.stepId}/pause`,
      );
      const approvalId = pyGet(pyTruthy(answer) ? answer : {}, "approval_id");
      const expires = isDict(answer) ? answer.expires_at : null;
      await reportRun(run, startedAt, "paused", Object.keys(context.steps).length, null, null, `/${err.stepId}`);
      return {
        paused: true,
        approval_id: approvalId,
        step_id: err.stepId,
        prompt: err.prompt,
        steps: context.steps,
        inputsUsed: context.inputs,
        runOptions,
        expiresAt: typeof expires === "string" ? expires : null,
      };
    }
    const given = await giveBackKeys(run, workflow);
    await reportRun(run, startedAt, "failed", Object.keys(context.steps).length, pySlice(errorText(err), 0, 1000), failedStepOf(err, workflow, context), "", given);
    throw err;
  }

  // The plan's outputs, worked out BEFORE the run is reported. A reference to
  // a step that was skipped, failed or never ran -- or an input not given --
  // is empty there, with a warning, and the run still succeeded. One to a
  // step the plan doesn't have, or a field a step that ran didn't return, is
  // a mistake in the plan: a failed run, in words that say everything ran.
  // (In a test, a reference past a held-back write is TEST_PLACEHOLDER.)
  const outputsMark = run.refs.fills.length;
  let outputs: unknown;
  let outputsWarnings: string[];
  try {
    [outputs, outputsWarnings] = resolveOutputs(pyGet(workflow, "outputs", {}), context, clock, run.refs);
  } catch (err) {
    if (!isPy(err, "KeyError", "IndexError", "ValueError", "TypeError")) throw err;
    const detail = err instanceof MissingReference ? errorText(err) : `a reference couldn't be filled in -- ${errorText(err)}`;
    const message = redactUrls(`${OUTPUTS_FAILED_PREFIX}${detail}`);
    const given = await giveBackKeys(run, workflow);
    await reportRun(run, startedAt, "failed", Object.keys(context.steps).length, pySlice(message, 0, 1000), null, "", given);
    throw new ValueError(message);
  }
  const outputsAssumed = assumedSince(run.refs.fills, outputsMark);

  await reportRun(run, startedAt, "succeeded", Object.keys(context.steps).length, null, null, "", null, runWasQuiet(workflow, context));
  // The full per-step breakdown, not just "outputs": it is what lets the
  // Test view show what each step actually pulled and pushed.
  return {
    outputs,
    steps: context.steps,
    verified_calls: run.verifiedCalls,
    ...(outputsWarnings.length ? { outputs_warnings: outputsWarnings } : {}),
    ...(outputsAssumed.length ? { outputs_assumed: outputsAssumed } : {}),
  };
}

/**
 * Runs a plan. Returns main()'s result shape: {outputs, steps,
 * verified_calls} on success, {paused, approval_id, step_id, prompt, steps}
 * at an approval; a failure is thrown, as Python raises it.
 *
 * A host with `waitForDecision` (a Cloudflare Workflow) waits for the
 * decision in place. Approved, the run carries on exactly as Windmill's
 * resume did -- a new leg of main() with `resume`, which re-reads the plan
 * (so an edit made while it waited applies, as it did before) with a fresh
 * clock, the same inputs, the same zone and the same test-time options.
 * Rejected or expired, it returns the paused shape with `decision`.
 */
export async function runEngine(params: EngineParams, host: EngineHost): Promise<EngineResult> {
  let current = params;
  for (let leg = 0; ; leg += 1) {
    const outcome = await runLeg(current, host, leg);
    if (!("paused" in outcome)) return outcome;
    const { inputsUsed, runOptions, expiresAt, ...paused } = outcome;
    if (!host.waitForDecision) return paused;
    const decision: ApprovalDecision = await host.waitForDecision(
      { approvalId: typeof paused.approval_id === "string" ? paused.approval_id : null, stepId: paused.step_id, expiresAt },
      `${leg ? `leg${leg + 1}/` : ""}approval/${paused.step_id}/decision`,
    );
    if (decision.outcome !== "approved") return { ...paused, decision: decision.outcome };
    current = {
      workflow_id: params.workflow_id,
      inputs: inputsUsed,
      dry_run: params.dry_run,
      for_each_limit: runOptions.for_each_limit,
      skip_dedupe: runOptions.skip_dedupe,
      timezone: runOptions.timezone,
      ...(runOptions.test_item_cap !== undefined ? { test_item_cap: runOptions.test_item_cap } : {}),
      // "approval" lets a plan switched off while it waited still finish.
      triggered_by: "approval",
      resume: {
        step_id: paused.step_id,
        context: { inputs: inputsUsed, steps: paused.steps },
        decision: { decided_by: decision.decided_by ?? null, decided_at: decision.decided_at ?? null, note: decision.note ?? null },
      },
    };
  }
}
