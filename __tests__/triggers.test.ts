import { describe, expect, it } from "vitest";
import { GALLERY } from "../src/flows/gallery.js";
import { docOp } from "../src/flows/host.js";
import { condense, summariseRunForAi } from "../src/flows/run-summary.js";
import { nextRunAfter, parseCron, shortestGapMinutes } from "../src/flows/schedule-time.js";
import { clearDedupe, listDedupeCounts, type Flow, type Run } from "../src/flows/runs.js";
import { flowSuggestionsFor } from "../src/flows/suggestions.js";
import { AUTO_PAUSE_AFTER_FAILURES, getSchedule, recordScheduleOutcome, saveSchedule, tickSchedules } from "../src/flows/triggers.js";
import { canonicalJson, planChangeSummary } from "../src/flows/versions.js";
import { createTestStore } from "../src/node/test-store.js";
import type { AutonomeEnv, DataRecord } from "../src/types.js";
import { asOwner, call, makeApp, ORIGIN } from "./helpers.js";

const KEY = "mcp-triggers-key";
const AUTH = { authorization: `Bearer ${KEY}` };

async function mcpTool<T>(handler: (r: Request, e: AutonomeEnv) => Promise<Response>, env: AutonomeEnv, name: string, args: Record<string, unknown> = {}) {
  const res = await call(handler, env, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, AUTH);
  const body = (await res.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
  expect(Boolean(body.result.isError), body.result.content[0]?.text).toBe(false);
  return JSON.parse(body.result.content[0]!.text) as T;
}

describe("schedule time (DST-safe Intl cron)", () => {
  it("parses valid 5-field crons, rejects invalid ones, and measures shortest gap", () => {
    expect(parseCron("0 9 * * 1-5")).not.toBeNull();
    expect(parseCron("*/15 * * * *")).not.toBeNull();
    expect(parseCron("* * * * *")).not.toBeNull();
    expect(parseCron("0 0 9 * * 1")).not.toBeNull(); // leading 0 seconds accepted
    expect(parseCron("5 0 9 * * 1")).toBeNull();
    expect(parseCron("0 9 * * * 2026")).toBeNull();
    expect(parseCron("not a cron")).toBeNull();

    expect(shortestGapMinutes(parseCron("*/15 * * * *")!)).toBe(15);
    expect(shortestGapMinutes(parseCron("*/5 * * * *")!)).toBe(5);
    expect(shortestGapMinutes(parseCron("0 9 * * *")!)).toBe(1440);
  });

  it("handles DST transitions cleanly in Australia/Sydney", () => {
    // 2026-10-04 clocks spring forward from 02:00 AEST (+10) to 03:00 AEDT (+11) in Australia/Sydney.
    // A fixed-time 02:30 daily schedule still fires that day (shifted to 03:30 AEDT = 16:30 UTC on Oct 3).
    const before = Date.UTC(2026, 9, 3, 10, 0, 0);
    const next = nextRunAfter("30 2 * * *", "Australia/Sydney", before);
    expect(next).toBe(Date.UTC(2026, 9, 3, 16, 30, 0));
  });
});

describe("schedules, guardrails, and auto-pause", () => {
  it("enforces 15-min minimum, fires due schedules, skips while running, and auto-pauses after 3 failures", async () => {
    const store = createTestStore();
    const g = structuredClone(GALLERY.find((x) => x.definition.id === "spreadsheet-to-json")!);
    const flow: Flow = {
      id: "flow_sched1",
      definition: { ...g.definition, id: "flow_sched1" },
      sample: g.sample,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await docOp(store, { op: "put", kind: "flow", id: flow.id, doc: flow });

    await expect(saveSchedule(store, flow, { enabled: true, cron: "*/5 * * * *", timezone: "UTC" })).rejects.toThrow(/15 minutes/);
    await expect(saveSchedule(store, flow, { enabled: true, cron: "0 9 * * *", timezone: "Mars/Olympus" })).rejects.toThrow(/Unknown time zone/);

    const baseMs = Date.UTC(2026, 5, 1, 8, 50, 0);
    const saved = await saveSchedule(store, flow, { enabled: true, cron: "0 9 * * *", timezone: "UTC", inputs: g.sample }, baseMs);
    expect(saved.nextRunAt).toBe("2026-06-01T09:00:00.000Z");

    // Before due time -> nothing starts.
    expect(await tickSchedules({ store, origin: ORIGIN }, baseMs)).toEqual({ checked: 1, started: 0, skipped: 0 });

    // At due time -> starts once and advances nextRunAt.
    const dueMs = Date.UTC(2026, 5, 1, 9, 0, 30);
    const fired = await tickSchedules({ store, origin: ORIGIN }, dueMs);
    expect(fired).toEqual({ checked: 1, started: 1, skipped: 0 });
    const afterFire = await getSchedule(store, flow.id);
    expect(afterFire?.nextRunAt).toBe("2026-06-02T09:00:00.000Z");
    expect(afterFire?.lastRunId).toBeTruthy();

    // Still running -> skipped and nextRunAt pushed forward.
    await docOp(store, {
      op: "put",
      kind: "run",
      id: "run_inflight",
      doc: {
        id: "run_inflight",
        flowId: flow.id,
        flowName: flow.definition.name,
        status: "running",
        startedBy: "schedule",
        triggeredBy: "schedule",
        startedAt: new Date(dueMs).toISOString(),
        finishedAt: null,
        error: null,
        failedStep: null,
        approval: null,
        decision: null,
        leg: 1,
      } satisfies Run,
    });
    const skipped = await tickSchedules({ store, origin: ORIGIN }, Date.UTC(2026, 5, 2, 9, 0, 10));
    expect(skipped).toEqual({ checked: 1, started: 0, skipped: 1 });
    expect((await getSchedule(store, flow.id))?.lastSkippedAt).toBeTruthy();

    // Failure auto-pause after 3 consecutive failures (waiting/declined don't count; succeeded resets).
    await recordScheduleOutcome(store, flow.id, "failed");
    await recordScheduleOutcome(store, flow.id, "waiting");
    await recordScheduleOutcome(store, flow.id, "declined");
    await recordScheduleOutcome(store, flow.id, "failed");
    expect((await getSchedule(store, flow.id))?.consecutiveFailures).toBe(2);
    expect((await getSchedule(store, flow.id))?.enabled).toBe(true);

    await recordScheduleOutcome(store, flow.id, "succeeded");
    expect((await getSchedule(store, flow.id))?.consecutiveFailures).toBe(0);

    for (let i = 0; i < AUTO_PAUSE_AFTER_FAILURES; i += 1) {
      await recordScheduleOutcome(store, flow.id, "failed");
    }
    const paused = await getSchedule(store, flow.id);
    expect(paused?.enabled).toBe(false);
    expect(paused?.autoPausedReason).toMatch(/3 consecutive failed/);
  });
});

describe("webhook triggers", () => {
  it("verifies hashed secrets, rotates cleanly, caps payloads, and still waits for approval on writes", async () => {
    const app = makeApp({ AUTH_REQUIRED: "true" });
    const owner = await asOwner(app.handler, app.env);
    const g = structuredClone(GALLERY.find((x) => x.definition.id === "import-contacts")!);
    const flow = (await (await call(owner, app.env, "/api/flows", { definition: g.definition, sample: g.sample })).json()) as Flow;

    const minted = (await (await call(owner, app.env, `/api/flows/${flow.id}/webhook`, {})).json()) as {
      secret: string;
      webhook: { enabled: boolean; secretPreview: string; secretHash?: string };
    };
    expect(minted.secret).toMatch(/^whsec_/);
    expect(minted.webhook.secretHash).toBeUndefined();

    // Wrong or missing secret -> 401.
    expect((await call(app.handler, app.env, `/webhooks/flows/${flow.id}`, g.sample)).status).toBe(401);
    expect(
      (await call(app.handler, app.env, `/webhooks/flows/${flow.id}`, g.sample, { authorization: "Bearer whsec_wrong" })).status,
    ).toBe(401);

    // Oversized body -> 413.
    const huge = await app.handler(
      new Request(`${ORIGIN}/webhooks/flows/${flow.id}`, {
        method: "POST",
        headers: { "x-webhook-secret": minted.secret, "content-type": "application/json" },
        body: JSON.stringify({ data: "a".repeat(1_050_000) }),
      }),
      app.env,
    );
    expect(huge.status).toBe(413);

    // Valid Bearer secret triggers run; write workflow pauses at waiting.
    const triggered = await call(app.handler, app.env, `/webhooks/flows/${flow.id}`, g.sample, {
      authorization: `Bearer ${minted.secret}`,
    });
    expect(triggered.status).toBe(202);
    const payload = (await triggered.json()) as { runId: string; status: string; requiresApproval: boolean };
    expect(payload).toMatchObject({ status: "waiting", requiresApproval: true });

    const records = (await (await call(owner, app.env, "/api/records?collection=contacts")).json()) as { records: DataRecord[] };
    expect(records.records.filter((r) => r.badge === "Imported")).toHaveLength(0);

    // Rotate invalidates old secret.
    const rotated = (await (await call(owner, app.env, `/api/flows/${flow.id}/webhook`, {})).json()) as { secret: string };
    expect(rotated.secret).not.toBe(minted.secret);
    expect(
      (await call(app.handler, app.env, `/webhooks/flows/${flow.id}`, g.sample, { "x-webhook-secret": minted.secret })).status,
    ).toBe(401);
    expect(
      (await call(app.handler, app.env, `/webhooks/flows/${flow.id}`, g.sample, { "x-webhook-secret": rotated.secret })).status,
    ).toBe(202);

    // Disable closes ingress.
    expect((await call(owner, app.env, `/api/flows/${flow.id}/webhook`, undefined, {}, "DELETE")).status).toBe(200);
    expect(
      (await call(app.handler, app.env, `/webhooks/flows/${flow.id}`, g.sample, { "x-webhook-secret": rotated.secret })).status,
    ).toBe(401);
  });
});

describe("versions, run summaries, suggestions, dedupe, and MCP helpers", () => {
  it("condenses large lists for AI and produces deterministic suggestions and diffs", () => {
    const big = {
      steps: {
        read: {
          status: "success",
          output: { rows: Array.from({ length: 50 }, (_, i) => ({ id: i, note: "x".repeat(220) })) },
        },
        bad: { status: "error", error: "Boom" },
      },
    };
    const condensed = condense(big) as { steps: { read: { output: { rows: unknown[] } } } };
    expect(condensed.steps.read.output.rows).toHaveLength(2);
    expect(String(condensed.steps.read.output.rows[1])).toContain("50 in total");
    const summary = summariseRunForAi(big);
    expect(summary).toContain('Step "bad" FAILED: Boom');
    expect(summary).toContain("50 in total");

    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
    expect(
      planChangeSummary(
        { steps: [{ id: "a", name: "Read", type: "filter", config: {} }] },
        { steps: [{ id: "a", name: "Read", type: "filter", config: { x: 1 } }, { id: "b", name: "Chart", type: "count", config: {} }] },
      ),
    ).toBe('changed "Read"; added "Chart"');

    const suggestions = flowSuggestionsFor({
      steps: [
        {
          id: "loop",
          type: "for_each",
          config: {
            input: "{{ inputs.data }}",
            step: { id: "send", type: "http_request", config: { method: "POST", url: "https://api.example/x" } },
          },
        },
        {
          id: "r",
          name: "Route",
          type: "route",
          config: {
            input: "{{ inputs.data }}",
            rules: [
              { label: "all", when: { operator: "always" }, step: null },
              { label: "late", when: { field: "a", operator: "eq", value: 1 }, step: null },
            ],
          },
        },
      ],
    });
    const kinds = suggestions.map((s) => s.kind);
    expect(kinds).toContain("dont_repeat_records");
    expect(kinds).toContain("pace_write_loop");
    expect(kinds).toContain("rule_never_fires");
    expect(kinds).toContain("name_unnamed_steps");
  });

  it("supports version history, per-step dedupe clearing, and new MCP tools", async () => {
    const app = makeApp({ AUTH_REQUIRED: "true", MCP_API_KEY: KEY });
    const g = structuredClone(GALLERY.find((x) => x.definition.id === "spreadsheet-to-json")!);

    // Save twice identically -> 1 version; save edited -> 2 versions.
    const saved1 = await mcpTool<{ flow: Flow }>(app.handler, app.env, "save_flow", { definition: g.definition, sample: g.sample });
    const flowId = saved1.flow.id;
    await mcpTool(app.handler, app.env, "save_flow", { id: flowId, definition: g.definition, sample: g.sample });
    const edited = structuredClone(g.definition);
    edited.name = "Renamed Orders Export";
    await mcpTool(app.handler, app.env, "save_flow", { id: flowId, definition: edited, sample: g.sample });

    const versions = await mcpTool<Array<{ id: string; summary: string }>>(app.handler, app.env, "list_flow_versions", { flowId });
    expect(versions).toHaveLength(2);
    expect(versions[0]!.summary).toMatch(/name, inputs or outputs/);
    expect(versions[1]!.summary).toBe("initial version");

    // Restore original version via MCP.
    const restored = await mcpTool<{ flow: Flow }>(app.handler, app.env, "restore_flow_version", { flowId, versionId: versions[1]!.id });
    expect(restored.flow.definition.name).toBe("Spreadsheet to clean JSON");

    // test_flow compact mode returns summary + condensed lists.
    const tested = await mcpTool<{ ok: boolean; summary: string; steps: { read: { output: { result: { rows: unknown[] } } } } }>(
      app.handler,
      app.env,
      "test_flow",
      { flowId, compact: true },
    );
    expect(tested.ok).toBe(true);
    expect(tested.summary).toContain('Step "read" produced:');
    expect(tested.steps.read.output.result.rows).toHaveLength(2);

    // Schedule via MCP.
    const sched = await mcpTool<{ schedule: { enabled: boolean; cron: string } }>(app.handler, app.env, "set_flow_schedule", {
      flowId,
      enabled: true,
      cron: "0 9 * * 1-5",
      timezone: "Australia/Sydney",
    });
    expect(sched.schedule.enabled).toBe(true);

    // Dedupe counts & per-step clear.
    const store = app.env.WORKSPACE_STORE;
    void store;
    const owner = await asOwner(app.handler, app.env);
    // Insert via an owner app with direct store access is tested via unit helper:
    const rawStore = createTestStore();
    await docOp(rawStore, { op: "claim", kind: "dedupe", id: "flow_d|loop1|a", doc: { run: "r1" } });
    await docOp(rawStore, { op: "claim", kind: "dedupe", id: "flow_d|loop1|b", doc: { run: "r1" } });
    await docOp(rawStore, { op: "claim", kind: "dedupe", id: "flow_d|loop2|c", doc: { run: "r1" } });
    expect(await listDedupeCounts(rawStore, "flow_d")).toEqual({ total: 3, byStep: { loop1: 2, loop2: 1 } });
    expect(await clearDedupe(rawStore, "flow_d", "loop1")).toEqual({ removed: 2 });
    expect(await listDedupeCounts(rawStore, "flow_d")).toEqual({ total: 1, byStep: { loop2: 1 } });
    expect((await call(owner, app.env, `/api/flows/${flowId}/dedupe`)).status).toBe(200);
  });
});
