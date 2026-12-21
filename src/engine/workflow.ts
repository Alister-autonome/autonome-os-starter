/**
 * The Workers engine as a Cloudflare Workflow: one instance per run. The
 * class itself is src/lib/engine-workflow.ts (it needs the app's production
 * host); this file is the durable wiring it runs, kept in src/engine so it
 * stays free of anything but the engine.
 *
 * Params are exactly main()'s arguments (EngineParams) and the output is
 * exactly main()'s result shape, so the Test view and run history read
 * either engine unchanged. A failure is thrown with Python's class name as
 * the Error's name ("StepError", "ValueError", "HTTPError"), which is how a
 * failed Windmill job's error reads too.
 *
 * What maps to what:
 *  - every outside effect -> one `step.do`, named by where it is in the plan
 *    (durable.ts), so a retried or replayed instance returns what was
 *    recorded instead of sending it again; writes are never retried by the
 *    platform;
 *  - for_each / route items -> one step per item (consecutive items share a
 *    step past LOOP_UNITS_PER_LOOP), because 10,000 steps per instance is the
 *    ceiling and a loop of 2,000 invoices with a claim and a send each would
 *    otherwise be 4,000+ steps on its own;
 *  - await_approval -> `step.waitForEvent`, until the approval lapses; the
 *    decide route and the Teams card call instance.sendEvent
 *    (src/lib/engine-runs.ts tellWaitingInstance);
 *  - a retry's backoff -> `step.sleep`; max_per_second pacing -> an
 *    in-memory wait that a replay skips;
 *  - a result over ~800 KB -> R2 under engine-spill/<instanceId>/.
 *
 * Retention is the platform's default for the account (no retention option
 * is passed when an instance is created).
 */
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { DurableHost, type StepApi, type StepConfig } from "./durable";
import { errorText } from "./errors";
import type { EngineHost } from "./host";
import { isPy } from "./py";
import { runEngine, type EngineParams } from "./run";

/** WorkflowStep, as the StepApi durable.ts talks to. */
export function stepApi(step: WorkflowStep): StepApi {
  return {
    do: <T>(name: string, config: StepConfig, fn: () => Promise<T>): Promise<T> =>
      // The engine's values are JSON; the cast is the one place that says so to Rpc.Serializable.
      step.do(name, config as never, fn as never) as Promise<T>,
    sleep: (name: string, ms: number) => step.sleep(name, ms),
    waitForEvent: async (name: string, options: { type: string; timeout: number }) => {
      // The decide route's payload is plain JSON ({outcome, decided_by, decided_at, note}).
      const event = await step.waitForEvent<{ [key: string]: string | boolean | null }>(name, options);
      return { payload: event.payload as unknown };
    },
  };
}

/** One run, durably: the engine over `inner` (the production host), every effect a step. */
export async function runEngineWorkflow(event: Readonly<WorkflowEvent<EngineParams>>, step: WorkflowStep, inner: EngineHost): Promise<unknown> {
  const host = new DurableHost(inner, stepApi(step), event.instanceId);
  await host.start();
  try {
    return await host.finish(await runEngine(event.payload as EngineParams, host));
  } catch (err) {
    // Python's class name as the Error's name, as a failed Windmill job reads.
    const failure = new Error(errorText(err));
    failure.name = isPy(err) ? err.pyName : err instanceof Error ? err.name : "Error";
    throw failure;
  }
}
