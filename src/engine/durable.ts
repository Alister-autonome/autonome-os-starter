/**
 * The durable half of the Workers engine: an EngineHost that wraps another
 * one (the production host, which calls the app directly) and puts every
 * outside effect inside a Cloudflare Workflow step.
 *
 * A Workflow re-runs `run()` from the top after every sleep, wait or
 * eviction, and a `step.do` whose name it has seen returns the recorded
 * result instead of running again. So:
 *
 *  - every effect is one step with a name the engine derives from where it
 *    is in the plan ("step/send_reminder#1", "loop/each/12"), unique within
 *    the run and the same on every replay -- a replayed run returns the
 *    recorded email instead of sending it twice;
 *  - the clock is read inside a step, once per stretch of the run, so a
 *    replay resolves "today_start" to the same instant;
 *  - a failure is recorded as data (errors.ts serializeError) and re-thrown
 *    as the same class, so "a 404 is never retried" still holds on replay;
 *  - a write is never retried by the platform (retries.limit 0): the engine
 *    has its own rules for what may be retried (execute_step), and a POST
 *    that timed out may still have landed;
 *  - a value too big for a step's state (1 MiB) is parked in R2 under
 *    engine-spill/<instanceId>/ and only a reference is recorded.
 *
 * This file does not import "cloudflare:workers": it talks to a StepApi, so
 * the golden runner can drive it with an in-memory step and prove a replay
 * makes no new calls. workflow.ts adapts the real WorkflowStep.
 */
import { deserializeError, serializeError, type SerializedError } from "./errors";
import type {
  ApprovalDecision,
  ApprovalWait,
  CallSite,
  DedupeRequest,
  ProgressNote,
  ReleaseRunKeysRequest,
  EngineHost,
  HttpFetchRequest,
  HttpResult,
  LoadWorkflowRequest,
  NangoProxyRequest,
  AppCallRequest,
  PauseRequest,
  RunReport,
  SpillRef,
} from "./host";
import { isDict } from "./py";

export interface StepConfig {
  retries?: { limit: number; delay: number | string; backoff?: "constant" | "linear" | "exponential" };
  timeout?: number | string;
  sensitive?: "output";
}

/** The three WorkflowStep methods the engine uses. */
export interface StepApi {
  do<T>(name: string, config: StepConfig, fn: () => Promise<T>): Promise<T>;
  sleep(name: string, ms: number): Promise<void>;
  waitForEvent(name: string, options: { type: string; timeout: number }): Promise<{ payload: unknown }>;
}

/**
 * A read may be retried by the platform (only an infrastructure failure
 * reaches it: every error the call itself throws is recorded as data). A
 * write never is. Every step's output is marked sensitive: it holds a
 * customer's records.
 */
const READ: StepConfig = { retries: { limit: 2, delay: "5 seconds", backoff: "exponential" }, timeout: "10 minutes", sensitive: "output" };
const WRITE: StepConfig = { retries: { limit: 0, delay: 0 }, timeout: "10 minutes", sensitive: "output" };
const UNIT: StepConfig = { retries: { limit: 0, delay: 0 }, timeout: "15 minutes", sensitive: "output" };

/** Past this, a step's result is parked in R2 (a step's state holds at most 1 MiB). */
export const SPILL_OVER_BYTES = 800_000;
const APPROVAL_DEFAULT_WAIT_MS = 30 * 24 * 60 * 60 * 1000; // approvals.ts APPROVAL_TTL_DAYS
const MAX_WAIT_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_NAME = 200;

type Envelope = { ok: true; value: unknown } | { ok: true; spilled: SpillRef } | { ok: false; error: SerializedError };

/** FNV-1a, for short stable suffixes. Not a security boundary. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** A Workflow event type: letters, digits, "-" and "_". */
export function approvalEventType(approvalId: string | null, fallback: string): string {
  return `approval-${(approvalId ?? fallback).replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 100);
}

function isWriteMethod(method: string): boolean {
  const m = method.toUpperCase();
  return m !== "GET" && m !== "HEAD";
}

export class DurableHost implements EngineHost {
  private clockMs = 0;
  private readonly used = new Map<string, number>();
  private depth = 0;
  /** True once a step's body has actually run in this invocation (so we are past the replayed part). */
  private live = false;

  constructor(
    private readonly inner: EngineHost,
    private readonly step: StepApi,
    private readonly instanceId: string,
  ) {
    // send_email through the Mail block: present only when the inner host has it (a host without it says so in the
    // driver). A real send is a write (recorded once, never retried by the platform: an email sent twice is a duplicate);
    // a test's "who is outside the company" is a read.
    const send = inner.sendEmail?.bind(inner);
    if (send) this.sendEmail = (req, site) => this.call(site, req.dryRun ? READ : WRITE, () => send(req, site));
  }

  sendEmail?: EngineHost["sendEmail"];

  /** Reads the clock for the first stretch of the run. Call once before runEngine. */
  async start(): Promise<void> {
    this.clockMs = await this.step.do("run/clock", READ, async () => this.inner.now());
  }

  /** A step name: the call site, capped, made unique if the same site comes round twice. */
  private name(site: CallSite): string {
    let base = site.length > MAX_NAME ? `${site.slice(0, MAX_NAME - 10)}~${fnv(site)}` : site;
    const seen = this.used.get(base) ?? 0;
    this.used.set(base, seen + 1);
    if (seen) base = `${base}~${seen + 1}`;
    return base;
  }

  private async pack(value: unknown, name: string): Promise<Envelope> {
    const text = JSON.stringify(value ?? null);
    if (text.length <= SPILL_OVER_BYTES) return { ok: true, value: value ?? null };
    const ref = await this.inner.spill(`engine-spill/${this.instanceId}/${fnv(name)}-${name.replace(/[^A-Za-z0-9_.-]+/g, "_").slice(0, 80)}`, value);
    return { ok: true, spilled: ref };
  }

  private async open(envelope: Envelope): Promise<unknown> {
    if (!envelope.ok) throw deserializeError(envelope.error);
    if ("spilled" in envelope) return this.inner.unspill(envelope.spilled);
    return envelope.value;
  }

  /** One effect as one step (or directly, inside a unit). */
  private async call<T>(site: CallSite, config: StepConfig, fn: () => Promise<T>): Promise<T> {
    if (this.depth > 0) return fn();
    const name = this.name(site);
    const envelope = await this.step.do(name, config, async (): Promise<Envelope> => {
      this.live = true;
      try {
        return await this.pack(await fn(), name);
      } catch (err) {
        return { ok: false, error: serializeError(err) };
      }
    });
    return (await this.open(envelope)) as T;
  }

  now(): number {
    return this.clockMs;
  }

  monotonic(): number {
    return this.inner.monotonic();
  }

  async sleep(seconds: number, why: "backoff" | "pace", site: CallSite): Promise<void> {
    // Pacing is a gap between live calls; a replayed stretch makes none, so
    // it doesn't wait. Inside a unit, a wait is part of that unit.
    if (why === "pace" || this.depth > 0) {
      if (this.live || this.depth > 0) await this.inner.sleep(seconds, why, site);
      return;
    }
    await this.step.sleep(this.name(site), Math.max(1, Math.round(seconds * 1000)));
  }

  log(line: string): void {
    this.inner.log(line);
  }

  jobId(): string | null {
    return this.instanceId;
  }

  platformHosts(): string[] {
    return this.inner.platformHosts();
  }

  get resolveHost(): ((hostname: string) => Promise<string[]>) | undefined {
    const resolve = this.inner.resolveHost?.bind(this.inner);
    if (!resolve) return undefined;
    return (hostname: string) => this.call(`dns/${hostname}`, READ, () => resolve(hostname));
  }

  loadWorkflow(req: LoadWorkflowRequest, site: CallSite): Promise<unknown> {
    return this.call(site, READ, () => this.inner.loadWorkflow(req, site));
  }

  appCall(req: AppCallRequest, site: CallSite): Promise<unknown> {
    const isWrite = !/^(get|list|search|read|find|lookup|verify)/i.test(req.method);
    return this.call(site, isWrite ? WRITE : READ, () => this.inner.appCall(req, site));
  }

  nangoProxy(req: NangoProxyRequest, site: CallSite): Promise<HttpResult> {
    return this.call(site, isWriteMethod(req.method) ? WRITE : READ, () => this.inner.nangoProxy(req, site));
  }

  httpFetch(req: HttpFetchRequest, site: CallSite): Promise<HttpResult> {
    return this.call(site, isWriteMethod(req.method) ? WRITE : READ, () => this.inner.httpFetch(req, site));
  }

  dedupe(req: DedupeRequest, site: CallSite): Promise<unknown> {
    return this.call(site, req.record ? WRITE : READ, () => this.inner.dedupe(req, site));
  }

  releaseDedupe(req: Omit<DedupeRequest, "record">, site: CallSite): Promise<void> {
    return this.call(site, WRITE, () => this.inner.releaseDedupe(req, site));
  }

  /** Progress is not a step: written straight through, best-effort, and only once the run is past what it replays. */
  get progress(): ((note: ProgressNote) => Promise<void>) | undefined {
    const note = this.inner.progress?.bind(this.inner);
    if (!note) return undefined;
    return async (n: ProgressNote) => {
      // A replayed stretch rewrites nothing: the page would show the run going backwards for a moment.
      if (!this.live) return;
      try {
        await note(n);
      } catch {
        // Progress is a courtesy: a failed write never touches the run.
      }
    };
  }

  /** Recorded once like any write; the delete it makes is idempotent, so a step run twice deletes nothing more. */
  get releaseRunKeys(): ((req: ReleaseRunKeysRequest, site: CallSite) => Promise<void>) | undefined {
    const release = this.inner.releaseRunKeys?.bind(this.inner);
    if (!release) return undefined;
    return (req: ReleaseRunKeysRequest, site: CallSite) => this.call(site, WRITE, () => release(req, site));
  }

  llm(req: Parameters<EngineHost["llm"]>[0], site: CallSite): Promise<unknown> {
    return this.call(site, READ, () => this.inner.llm(req, site));
  }

  browser(req: Parameters<EngineHost["browser"]>[0], site: CallSite): Promise<unknown> {
    return this.call(site, READ, () => this.inner.browser(req, site));
  }

  webFind(req: Parameters<EngineHost["webFind"]>[0], site: CallSite): Promise<unknown> {
    return this.call(site, READ, () => this.inner.webFind(req, site));
  }

  createDocument(req: Parameters<EngineHost["createDocument"]>[0], site: CallSite): Promise<unknown> {
    // A write: recorded once, never retried by the platform (a document made twice is a duplicate, not a recovery).
    return this.call(site, WRITE, () => this.inner.createDocument(req, site));
  }

  readFile(req: Parameters<EngineHost["readFile"]>[0], site: CallSite): Promise<unknown> {
    // A read (it changes nothing), so retried like llm: its model call is metered each time.
    return this.call(site, READ, () => this.inner.readFile(req, site));
  }

  message(req: Parameters<EngineHost["message"]>[0], site: CallSite): Promise<unknown> {
    return this.call(site, WRITE, () => this.inner.message(req, site));
  }

  assistant(req: Parameters<EngineHost["assistant"]>[0], site: CallSite): Promise<unknown> {
    return this.call(site, WRITE, () => this.inner.assistant(req, site));
  }

  customStep(req: Parameters<EngineHost["customStep"]>[0], site: CallSite): Promise<{ status: number; body: unknown }> {
    return this.call(site, WRITE, () => this.inner.customStep(req, site));
  }

  pause(req: PauseRequest, site: CallSite): Promise<unknown> {
    return this.call(site, WRITE, () => this.inner.pause(req, site));
  }

  reportRun(req: RunReport, site: CallSite): Promise<void> {
    return this.call(site, WRITE, () => this.inner.reportRun(req, site));
  }

  /** One loop item (or chunk of items) as one step; the calls inside run directly. */
  async unit<T>(site: CallSite, fn: () => Promise<T>): Promise<T> {
    if (this.depth > 0) return fn();
    const name = this.name(site);
    const envelope = await this.step.do(name, UNIT, async (): Promise<Envelope> => {
      this.live = true;
      this.depth += 1;
      try {
        return await this.pack(await fn(), name);
      } catch (err) {
        return { ok: false, error: serializeError(err) };
      } finally {
        this.depth -= 1;
      }
    });
    return (await this.open(envelope)) as T;
  }

  /**
   * Waits for the decide route's instance.sendEvent({type:
   * approvalEventType(approvalId), payload: {outcome, decided_by, decided_at,
   * note}}), until the approval lapses. What comes back is a new stretch of
   * the run, so the clock is read again -- as a resumed Windmill run read it.
   */
  async waitForDecision(wait: ApprovalWait, site: CallSite): Promise<ApprovalDecision> {
    const expires = wait.expiresAt ? Date.parse(wait.expiresAt) : Number.NaN;
    const timeout = Number.isFinite(expires) ? Math.min(MAX_WAIT_MS, Math.max(60_000, expires - this.clockMs)) : APPROVAL_DEFAULT_WAIT_MS;
    let decision: ApprovalDecision;
    try {
      const event = await this.step.waitForEvent(this.name(site), { type: approvalEventType(wait.approvalId, wait.stepId), timeout });
      const payload = isDict(event.payload) ? event.payload : {};
      const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
      decision = {
        outcome: payload.outcome === "approved" || payload.approved === true ? "approved" : "rejected",
        decided_by: text(payload.decided_by),
        decided_at: text(payload.decided_at),
        note: text(payload.note),
      };
    } catch (err) {
      this.inner.log(`[approval] no decision on ${wait.stepId} before it lapsed (${err instanceof Error ? err.name : "timeout"})`);
      decision = { outcome: "expired" };
    }
    this.clockMs = await this.step.do(this.name(`${site}/clock`), READ, async () => this.inner.now());
    return decision;
  }

  spill(key: string, value: unknown): Promise<SpillRef> {
    return this.inner.spill(key, value);
  }

  unspill(ref: SpillRef): Promise<unknown> {
    return this.inner.unspill(ref);
  }

  /** The instance's own output: the result itself, or a reference when it is too big to keep. */
  async finish(result: unknown): Promise<unknown> {
    if (JSON.stringify(result ?? null).length <= SPILL_OVER_BYTES) return result;
    const ref = await this.step.do("run/result", WRITE, async () => this.inner.spill(`engine-spill/${this.instanceId}/result`, result));
    return { $spilled: ref.$spilled, bytes: ref.bytes };
  }
}
