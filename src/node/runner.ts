/**
 * Durable workflow runs without Cloudflare Workflows. Each outside effect the engine makes is recorded in SQLite under
 * its step name before the run moves on (the same StepApi a Workflow gives DurableHost), so a run cut short by a crash
 * or a restart carries on where it was, and nothing it already did is done twice.
 */
import type { DatabaseSync } from "node:sqlite";
import type { StepApi } from "../engine/durable.js";
import { executeRun, failRun, type Run, type RunDeps } from "../flows/runs.js";
import { docOp } from "../flows/host.js";
import { tickSchedules } from "../flows/triggers.js";

class SqliteStep implements StepApi {
  constructor(
    private readonly db: DatabaseSync,
    private readonly instance: string,
  ) {}

  async do<T>(name: string, _config: unknown, fn: () => Promise<T>): Promise<T> {
    const row = this.db.prepare("SELECT value FROM engine_steps WHERE instance = ? AND name = ?").get(this.instance, name) as
      | { value: string }
      | undefined;
    if (row) return JSON.parse(row.value) as T;
    const value = (await fn()) ?? null;
    const text = JSON.stringify(value);
    this.db.prepare("INSERT OR REPLACE INTO engine_steps (instance, name, value) VALUES (?, ?, ?)").run(this.instance, name, text);
    return JSON.parse(text) as T;
  }

  async sleep(_name: string, ms: number): Promise<void> {
    await new Promise((done) => setTimeout(done, ms));
  }

  async waitForEvent(): Promise<{ payload: unknown }> {
    // Runs never wait in place here: an approval ends the leg, and saying yes starts the next one (src/flows/runs.ts).
    throw new Error("A run doesn't wait for events here.");
  }
}

export class NodeRunner {
  private readonly running = new Map<string, Promise<void>>();
  private stopping = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly deps: () => RunDeps,
  ) {
    db.exec("CREATE TABLE IF NOT EXISTS engine_steps (instance TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (instance, name))");
  }

  /** The shape of env.FLOW_RUNS, so the router hands runs here as it would to Cloudflare. */
  readonly binding = {
    create: async ({ id, params }: { id: string; params: { runId: string; origin: string } }) => {
      this.start(id, params.runId, params.origin);
      return { id };
    },
  };

  private start(instance: string, runId: string, origin: string): void {
    if (this.running.has(instance)) return;
    const deps = { ...this.deps(), origin };
    const work = (async () => {
      let finished = false;
      try {
        await executeRun(deps, runId, new SqliteStep(this.db, instance));
        finished = true;
      } catch (err) {
        await failRun(deps.store, runId, err)
          .then(() => {
            finished = true;
          })
          .catch(() => {});
      }
      // The log holds copies of the run's data. Any run that finished cleanly drops it; only a stop mid-run keeps it for resume.
      if (finished) this.db.prepare("DELETE FROM engine_steps WHERE instance = ?").run(instance);
    })().finally(() => this.running.delete(instance));
    this.running.set(instance, work);
  }

  /** Carries on every run a stop cut short. */
  async resume(origin: string): Promise<number> {
    const runs = await docOp<Run[]>(this.deps().store, { op: "list", kind: "run" });
    const cut = runs.filter((r) => r.status === "running");
    for (const run of cut) this.start(`${run.id}-${run.leg}`, run.id, origin);
    return cut.length;
  }

  /** Starts a minute timer that fires due workflow schedules without blocking process exit. */
  startScheduler(origin: string, intervalMs = 60_000): void {
    if (this.timer) return;
    const runTick = () => {
      if (this.stopping) return;
      void tickSchedules({ ...this.deps(), origin }).catch(() => {});
    };
    this.timer = setInterval(runTick, intervalMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  stopScheduler(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Waits for the runs in hand, up to `ms`. What doesn't finish carries on at the next start. */
  async settle(ms: number): Promise<void> {
    this.stopping = true;
    this.stopScheduler();
    await Promise.race([Promise.allSettled([...this.running.values()]), new Promise((done) => setTimeout(done, ms))]);
  }
}
