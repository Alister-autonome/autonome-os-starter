import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { stepApi } from "./engine/workflow.js";
import { executeRun, failRun, type RunDeps } from "./flows/runs.js";
import { tickSchedules } from "./flows/triggers.js";
import { createAutonomeHandler } from "./handler.js";
import type { AutonomeEnv } from "./types.js";

export { WorkspaceStore } from "./store.js";
export { createAutonomeHandler };

/** One leg of a workflow run. Each thing it does outside the plan is a recorded step, so a retry never repeats one. */
export class FlowRun extends WorkflowEntrypoint<AutonomeEnv, { runId: string; origin: string }> {
  async run(event: Readonly<WorkflowEvent<{ runId: string; origin: string }>>, step: WorkflowStep): Promise<void> {
    const { runId, origin } = event.payload;
    const store = this.env.WORKSPACE_STORE.get(this.env.WORKSPACE_STORE.idFromName("default"));
    const deps: RunDeps = { store, origin, ai: this.env.AI };
    try {
      await executeRun(deps, runId, stepApi(step));
    } catch (err) {
      // Anything the engine didn't turn into a failed run itself: without this the run would say "Running" for ever.
      await failRun(store, runId, err);
      throw err;
    }
  }
}

export default {
  fetch: createAutonomeHandler(),
  scheduled(_controller: ScheduledController, env: AutonomeEnv, ctx: ExecutionContext): void {
    const store = env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("default"));
    const origin = env.PUBLIC_URL?.replace(/\/+$/, "") || "https://localhost";
    const launch = env.FLOW_RUNS
      ? async (run: { id: string; leg: number }) => {
          await env.FLOW_RUNS!.create({ id: `${run.id}-${run.leg}`, params: { runId: run.id, origin } });
        }
      : undefined;
    ctx.waitUntil(tickSchedules({ store, origin, ai: env.AI, fetch: env.FLOW_FETCH, launch }).catch(() => {}));
  },
};
