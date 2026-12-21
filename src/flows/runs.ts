/**
 * The life of a run: started, run by the engine, parked at an approval, carried on or stopped, and kept so a person can
 * see what happened. The plan is copied into the run when it starts, so what was approved is exactly what runs.
 */
import { DurableHost, type StepApi } from "../engine/durable.js";
import { errorText, isStepError } from "../engine/errors.js";
import { runEngine, type EngineParams, type EngineResult } from "../engine/run.js";
import type { WorkflowDefinition } from "../lib/workflow-schema.js";
import type { StoreFetcher, WorkersAiBinding } from "../types.js";
import { StarterHost, docOp } from "./host.js";
import { recordScheduleOutcome } from "./triggers.js";

export const MAX_INPUT_CHARS = 1_000_000;
const KEEP_RUNS = 50;

export interface Flow {
  id: string;
  definition: WorkflowDefinition;
  /** What the Test button starts with, by input name. */
  sample: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = "running" | "waiting" | "succeeded" | "failed" | "declined";

export interface RunProgress {
  stepId: string;
  stepName: string;
  done: number | null;
  of: number | null;
  updatedAt: string;
}

/** Human-readable progress summary for a running workflow. */
export function progressWords(progress: RunProgress | null | undefined): string {
  if (!progress || !progress.stepName) return "Starting";
  if (typeof progress.done === "number" && typeof progress.of === "number" && progress.of > 0) {
    return `“${progress.stepName}”: ${progress.done} of ${progress.of}`;
  }
  return `On “${progress.stepName}”`;
}

/** What a list of runs shows. The data itself is in RunData, which can be large. */
export interface Run {
  id: string;
  flowId: string;
  flowName: string;
  status: RunStatus;
  startedBy: string;
  triggeredBy?: "manual" | "schedule" | "webhook";
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  failedStep: string | null;
  approval: { stepId: string; prompt: string } | null;
  decision: { approved: boolean; by: string; at: string; note: string } | null;
  progress?: RunProgress | null;
  /** 1, then one more after each approval. Names the Cloudflare Workflow instance. */
  leg: number;
}

export interface RunData {
  definition: WorkflowDefinition;
  inputs: Record<string, unknown>;
  timezone: string;
  steps: Record<string, unknown>;
  outputs: unknown;
}

export interface RunDeps {
  store: StoreFetcher;
  origin: string;
  ai?: WorkersAiBinding;
  /** fetch() for the workflow's web calls; the global one when not given. */
  fetch?: typeof fetch;
  /** Hands a run to a Cloudflare Workflow. Without one it runs inside the request (tests, or no binding). */
  launch?: (run: Run) => Promise<void>;
}

/** A problem to show the person as it is, with the HTTP status it should answer with. */
export class FlowError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function checkInputs(definition: WorkflowDefinition, value: unknown): Record<string, unknown> {
  const inputs = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  if (JSON.stringify(inputs).length > MAX_INPUT_CHARS) {
    throw new FlowError("That's more data than one run takes (about 1 MB). Split the file and run it in parts.", 413);
  }
  const required = Array.isArray(definition.inputs?.required) ? (definition.inputs.required as string[]) : [];
  const missing = required.filter((name) => inputs[name] === undefined || inputs[name] === "");
  if (missing.length) throw new FlowError(`Fill in ${missing.map((m) => m.replace(/_/g, " ")).join(", ")} first.`);
  return inputs;
}

/** "manual" keeps the engine from treating it as a schedule; it changes nothing else here. */
const params = (flowId: string, inputs: unknown, timezone: string): EngineParams => ({
  workflow_id: flowId,
  inputs,
  timezone,
  triggered_by: "manual",
});

/** Where a failed run stopped, for the canvas. */
const failure = (err: unknown) => ({
  error: errorText(err).slice(0, 1000),
  failedStep: isStepError(err) ? err.stepId : null,
});

export interface TestResult {
  ok: boolean;
  error: string | null;
  failedStep: string | null;
  steps: Record<string, unknown>;
  outputs: unknown;
}

/** Runs a plan without saving or changing anything. An approval is passed as if somebody had said yes. */
export async function testFlow(
  deps: RunDeps,
  definition: WorkflowDefinition,
  inputs: Record<string, unknown>,
  options: { visitor: boolean; timezone: string; forEachLimit?: number },
): Promise<TestResult> {
  const host = new StarterHost({
    ...deps,
    runId: "test",
    flowId: definition.id,
    definition,
    approved: false,
    visitor: options.visitor,
  });
  const limit =
    typeof options.forEachLimit === "number" && Number.isFinite(options.forEachLimit) && options.forEachLimit >= 1
      ? Math.floor(options.forEachLimit)
      : undefined;
  // A loop that asks AI once per record stops after a few in a test: a visitor's test spends the owner's AI credit.
  const base = {
    ...params(definition.id, inputs, options.timezone),
    dry_run: true,
    test_item_cap: options.visitor ? 3 : 20,
    ...(limit ? { for_each_limit: limit } : {}),
  };
  let steps: Record<string, unknown> = {};
  try {
    let result: EngineResult = await runEngine(base, host);
    while ("paused" in result) {
      steps = result.steps as Record<string, unknown>;
      const decision = { decided_by: "this test", decided_at: new Date().toISOString(), note: null };
      result = await runEngine({ ...base, resume: { step_id: result.step_id, context: { inputs, steps }, decision } }, host);
    }
    return { ok: true, error: null, failedStep: null, steps: result.steps as Record<string, unknown>, outputs: result.outputs };
  } catch (err) {
    return { ok: false, ...failure(err), steps, outputs: null };
  }
}

export async function startRun(
  deps: RunDeps,
  flow: Flow,
  inputs: Record<string, unknown>,
  startedBy: string,
  timezone: string,
  options: { triggeredBy?: "manual" | "schedule" | "webhook" } = {},
): Promise<Run> {
  const run: Run = {
    id: `run_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
    flowId: flow.id,
    flowName: flow.definition.name,
    status: "running",
    startedBy,
    triggeredBy: options.triggeredBy ?? "manual",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    failedStep: null,
    approval: null,
    decision: null,
    progress: null,
    leg: 1,
  };
  const data: RunData = { definition: flow.definition, inputs, timezone, steps: {}, outputs: null };
  await docOp(deps.store, { op: "put", kind: "run-data", id: run.id, doc: data });
  await docOp(deps.store, { op: "put", kind: "run", id: run.id, doc: run });
  const started = await carryOn(deps, run);
  // Tidying is a courtesy: it never fails a run that has started.
  await forgetOldRuns(deps.store).catch(() => {});
  return started;
}

async function carryOn(deps: RunDeps, run: Run): Promise<Run> {
  if (!deps.launch) return executeRun(deps, run.id);
  try {
    await deps.launch(run);
    return run;
  } catch (err) {
    return finish(deps.store, run.id, {
      status: "failed",
      error: `The run couldn't be started: ${(err as Error).message}`.slice(0, 1000),
    });
  }
}

/** Only a run still running can be finished, so a late or repeated attempt can't overwrite a decision made since. */
async function finish(store: StoreFetcher, id: string, patch: Partial<Run>): Promise<Run> {
  const finishedAt = patch.status === "waiting" ? null : new Date().toISOString();
  const updated = await docOp<Run | null>(store, {
    op: "update",
    kind: "run",
    id,
    when: ["running"],
    patch: { finishedAt, progress: null, ...patch },
  });
  if (updated && updated.triggeredBy === "schedule") {
    await recordScheduleOutcome(store, updated.flowId, updated.status).catch(() => {});
  }
  return updated ?? (await docOp<Run>(store, { op: "get", kind: "run", id }));
}

export const failRun = (store: StoreFetcher, id: string, err: unknown) => finish(store, id, { status: "failed", ...failure(err) });

/**
 * Runs one leg: to the end, to a failure, or to the next approval. With `step` (a Cloudflare Workflow) every outside
 * effect happens once only, however often the leg is retried.
 */
export async function executeRun(deps: RunDeps, runId: string, step?: StepApi): Promise<Run> {
  const run = await docOp<Run | null>(deps.store, { op: "get", kind: "run", id: runId });
  const data = await docOp<RunData | null>(deps.store, { op: "get", kind: "run-data", id: runId });
  if (!run || !data) throw new FlowError("That run isn't here any more.", 404);
  // A retried instance whose work is already recorded has nothing left to do.
  if (run.status !== "running") return run;

  const inner = new StarterHost({
    ...deps,
    runId,
    flowId: run.flowId,
    definition: data.definition,
    approved: run.decision?.approved === true,
  });
  let host: StarterHost | DurableHost = inner;
  if (step) {
    host = new DurableHost(inner, step, `${runId}-${run.leg}`);
    // An approval always ends this leg (and this Workflow instance); saying yes starts the next one.
    Object.defineProperty(host, "waitForDecision", { value: undefined });
    await host.start();
  }

  const resume =
    run.decision && run.approval
      ? {
          step_id: run.approval.stepId,
          context: { inputs: data.inputs, steps: data.steps },
          decision: { decided_by: run.decision.by, decided_at: run.decision.at, note: run.decision.note },
        }
      : undefined;

  let result: EngineResult;
  try {
    result = await runEngine({ ...params(run.flowId, data.inputs, data.timezone), ...(resume ? { resume } : {}) }, host);
  } catch (err) {
    return finish(deps.store, runId, { status: "failed", ...failure(err) });
  }
  const paused = "paused" in result ? result : null;
  await docOp(deps.store, {
    op: "put",
    kind: "run-data",
    id: runId,
    doc: { ...data, steps: result.steps, outputs: "outputs" in result ? result.outputs : null },
  });
  return finish(
    deps.store,
    runId,
    paused ? { status: "waiting", approval: { stepId: paused.step_id, prompt: paused.prompt } } : { status: "succeeded" },
  );
}

export async function decideRun(deps: RunDeps, id: string, approved: boolean, by: string, note: string): Promise<Run> {
  const current = await docOp<Run | null>(deps.store, { op: "get", kind: "run", id });
  if (!current) throw new FlowError("That run isn't here any more.", 404);
  const at = new Date().toISOString();
  // One conditional write, so two people (or two clicks) can't both carry the same run on.
  const run = await docOp<Run | null>(deps.store, {
    op: "update",
    kind: "run",
    id,
    when: ["waiting"],
    patch: {
      decision: { approved, by, at, note: note.slice(0, 500) },
      status: approved ? "running" : "declined",
      finishedAt: approved ? null : at,
      leg: current.leg + 1,
    },
  });
  if (!run) throw new FlowError("This run isn't waiting for an answer any more.", 409);
  if (approved) return carryOn(deps, run);
  // Declined before anything was approved, nothing was written: the records its loops claimed as done go back, so the
  // next run does them. Declined later, a write may have used them, so they stay done.
  if (current.leg === 1) await docOp(deps.store, { op: "remove", kind: "dedupe", prefix: `${current.flowId}|`, run: id });
  return run;
}

export async function forgetRun(store: StoreFetcher, id: string): Promise<void> {
  await docOp(store, { op: "remove", kind: "spill", prefix: `engine-spill/${id}-` });
  await docOp(store, { op: "remove", kind: "run-data", id });
  await docOp(store, { op: "remove", kind: "run", id });
}

/** Counts remembered dedupe keys per loop step id for a workflow. */
export async function listDedupeCounts(store: StoreFetcher, flowId: string): Promise<{ total: number; byStep: Record<string, number> }> {
  const prefix = `${flowId}|`;
  const ids = await docOp<string[]>(store, { op: "ids", kind: "dedupe", prefix });
  const byStep: Record<string, number> = {};
  for (const id of ids) {
    const rest = id.slice(prefix.length);
    const sep = rest.indexOf("|");
    const stepId = sep >= 0 ? rest.slice(0, sep) : rest;
    if (stepId) byStep[stepId] = (byStep[stepId] ?? 0) + 1;
  }
  return { total: ids.length, byStep };
}

/** Clears remembered dedupe keys for a whole workflow or a single loop step. */
export async function clearDedupe(store: StoreFetcher, flowId: string, stepId?: string): Promise<{ removed: number }> {
  const prefix = stepId ? `${flowId}|${stepId}|` : `${flowId}|`;
  return docOp<{ removed: number }>(store, { op: "remove", kind: "dedupe", prefix });
}

/** Run data is a copy of somebody's records, so only the latest runs are kept. One waiting for an answer never goes. */
async function forgetOldRuns(store: StoreFetcher): Promise<void> {
  const runs = await docOp<Run[]>(store, { op: "list", kind: "run" });
  const done = runs.filter((r) => r.status !== "running" && r.status !== "waiting");
  for (const run of done.slice(KEEP_RUNS)) await forgetRun(store, run.id);
}
