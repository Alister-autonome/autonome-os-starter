/**
 * Schedules and webhook triggers for saved workflows, with guardrails from autonome_os:
 *   - minimum 15-minute schedule cadence;
 *   - up to 100 active schedules per workspace;
 *   - skip a due slot when an earlier real run of the same workflow is still running;
 *   - auto-pause a schedule after 3 consecutive failed runs;
 *   - webhook secrets stored only as SHA-256 hashes and compared in constant time.
 */
import type { StoreFetcher } from "../types.js";
import { docOp } from "./host.js";
import { checkDefinition } from "./rules.js";
import { FlowError, checkInputs, startRun, type Flow, type Run, type RunDeps, type RunStatus } from "./runs.js";
import { minuteIso, nextRunAfter, parseCron, shortestGapMinutes, zoneIsKnown } from "./schedule-time.js";

export const MIN_SCHEDULE_INTERVAL_MINUTES = 15;
export const MAX_ACTIVE_SCHEDULES = 100;
export const AUTO_PAUSE_AFTER_FAILURES = 3;

export interface FlowSchedule {
  flowId: string;
  enabled: boolean;
  cron: string;
  timezone: string;
  inputs: Record<string, unknown>;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunId: string | null;
  lastSkippedAt: string | null;
  consecutiveFailures: number;
  autoPausedReason: string | null;
  updatedAt: string;
}

export interface FlowWebhook {
  flowId: string;
  enabled: boolean;
  secretHash: string;
  secretPreview: string;
  rotatedAt: string;
  lastTriggeredAt: string | null;
  triggerCount: number;
}

export type PublicWebhook = Omit<FlowWebhook, "secretHash">;

async function sha256Hex(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(a)).then((buf) => new Uint8Array(buf)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(b)).then((buf) => new Uint8Array(buf)),
  ]);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export async function getSchedule(store: StoreFetcher, flowId: string): Promise<FlowSchedule | null> {
  return docOp<FlowSchedule | null>(store, { op: "get", kind: "schedule", id: flowId });
}

export async function listSchedules(store: StoreFetcher): Promise<FlowSchedule[]> {
  return (await docOp<FlowSchedule[]>(store, { op: "list", kind: "schedule" })).filter(Boolean);
}

export async function saveSchedule(
  store: StoreFetcher,
  flow: Flow,
  input: { enabled: boolean; cron: string; timezone?: string; inputs?: unknown },
  nowMs = Date.now(),
): Promise<FlowSchedule> {
  const cron = String(input.cron ?? "").trim();
  const spec = parseCron(cron);
  if (!spec) {
    throw new FlowError("Write a standard 5-field cron schedule, like \"0 9 * * 1-5\" (weekdays at 9:00).", 400);
  }
  const timezone = typeof input.timezone === "string" && input.timezone.trim() ? input.timezone.trim() : "UTC";
  if (!zoneIsKnown(timezone)) {
    throw new FlowError(`Unknown time zone "${timezone}". Use an IANA name like "Australia/Sydney" or "UTC".`, 400);
  }
  const gap = shortestGapMinutes(spec);
  if (gap !== null && gap < MIN_SCHEDULE_INTERVAL_MINUTES) {
    throw new FlowError(
      `A schedule can run at most every ${MIN_SCHEDULE_INTERVAL_MINUTES} minutes. Pick a longer gap, then save.`,
      400,
    );
  }

  const enabled = Boolean(input.enabled);
  const inputs = enabled
    ? checkInputs(flow.definition, input.inputs ?? flow.sample)
    : input.inputs && typeof input.inputs === "object" && !Array.isArray(input.inputs)
      ? (input.inputs as Record<string, unknown>)
      : flow.sample;

  const existing = await getSchedule(store, flow.id);
  if (enabled && !existing?.enabled) {
    const active = (await listSchedules(store)).filter((s) => s.enabled && s.flowId !== flow.id).length;
    if (active >= MAX_ACTIVE_SCHEDULES) {
      throw new FlowError(
        `This workspace already has ${MAX_ACTIVE_SCHEDULES} active schedules. Turn off an unused one first.`,
        409,
      );
    }
  }

  const nextMs = enabled ? nextRunAfter(cron, timezone, nowMs) : null;
  if (enabled && nextMs === null) {
    throw new FlowError("That schedule never fires (check the day and month).", 400);
  }

  const schedule: FlowSchedule = {
    flowId: flow.id,
    enabled,
    cron,
    timezone,
    inputs,
    nextRunAt: nextMs !== null ? minuteIso(nextMs) : null,
    lastRunAt: existing?.lastRunAt ?? null,
    lastRunId: existing?.lastRunId ?? null,
    lastSkippedAt: existing?.lastSkippedAt ?? null,
    consecutiveFailures: enabled ? 0 : (existing?.consecutiveFailures ?? 0),
    autoPausedReason: enabled ? null : (existing?.autoPausedReason ?? null),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await docOp(store, { op: "put", kind: "schedule", id: flow.id, doc: schedule });
  return schedule;
}

/** Updates a schedule's failure counter after one of its runs finishes. */
export async function recordScheduleOutcome(store: StoreFetcher, flowId: string, status: RunStatus): Promise<void> {
  if (status !== "succeeded" && status !== "failed") return;
  const schedule = await getSchedule(store, flowId);
  if (!schedule) return;
  const now = new Date().toISOString();
  if (status === "succeeded") {
    if (schedule.consecutiveFailures === 0) return;
    await docOp(store, {
      op: "put",
      kind: "schedule",
      id: flowId,
      doc: { ...schedule, consecutiveFailures: 0, autoPausedReason: null, updatedAt: now },
    });
    return;
  }
  const failures = schedule.consecutiveFailures + 1;
  const pause = failures >= AUTO_PAUSE_AFTER_FAILURES;
  await docOp(store, {
    op: "put",
    kind: "schedule",
    id: flowId,
    doc: {
      ...schedule,
      consecutiveFailures: failures,
      ...(pause
        ? {
            enabled: false,
            nextRunAt: null,
            autoPausedReason: `Paused automatically after ${AUTO_PAUSE_AFTER_FAILURES} consecutive failed runs.`,
          }
        : {}),
      updatedAt: now,
    },
  });
}

/** Checks every enabled schedule and starts any due workflow whose earlier run isn't still in flight. */
export async function tickSchedules(
  deps: RunDeps,
  nowMs = Date.now(),
): Promise<{ checked: number; started: number; skipped: number }> {
  const schedules = await listSchedules(deps.store);
  const runs = await docOp<Run[]>(deps.store, { op: "list", kind: "run" });
  let checked = 0;
  let started = 0;
  let skipped = 0;

  for (const schedule of schedules) {
    if (!schedule.enabled || !schedule.nextRunAt) continue;
    checked += 1;
    if (Date.parse(schedule.nextRunAt) > nowMs) continue;

    const flow = await docOp<Flow | null>(deps.store, { op: "get", kind: "flow", id: schedule.flowId });
    if (!flow) {
      await docOp(deps.store, { op: "remove", kind: "schedule", id: schedule.flowId });
      continue;
    }

    const nextMs = nextRunAfter(schedule.cron, schedule.timezone, nowMs);
    const nextRunAt = nextMs !== null ? minuteIso(nextMs) : null;
    const nowIso = new Date(nowMs).toISOString();
    const inFlight = runs.some((r) => r.flowId === schedule.flowId && r.status === "running");

    if (inFlight) {
      await docOp(deps.store, {
        op: "put",
        kind: "schedule",
        id: schedule.flowId,
        doc: { ...schedule, nextRunAt, lastSkippedAt: nowIso, updatedAt: nowIso },
      });
      skipped += 1;
      continue;
    }

    // Advance nextRunAt BEFORE starting the run so two overlapping ticks can't fire it twice.
    await docOp(deps.store, {
      op: "put",
      kind: "schedule",
      id: schedule.flowId,
      doc: { ...schedule, nextRunAt, lastRunAt: nowIso, updatedAt: nowIso },
    });

    const checkedDef = checkDefinition(flow.definition);
    if (!checkedDef.ok) {
      await recordScheduleOutcome(deps.store, flow.id, "failed");
      skipped += 1;
      continue;
    }
    const run = await startRun(
      deps,
      { ...flow, definition: checkedDef.definition },
      schedule.inputs,
      "schedule",
      schedule.timezone,
      { triggeredBy: "schedule" },
    );
    const latest = await getSchedule(deps.store, schedule.flowId);
    if (latest) {
      await docOp(deps.store, {
        op: "put",
        kind: "schedule",
        id: schedule.flowId,
        doc: { ...latest, lastRunId: run.id, updatedAt: new Date().toISOString() },
      });
    }
    started += 1;
  }

  return { checked, started, skipped };
}

export function toPublicWebhook(w: FlowWebhook | null): PublicWebhook | null {
  if (!w) return null;
  const { secretHash: _secret, ...rest } = w;
  return rest;
}

export async function getWebhook(store: StoreFetcher, flowId: string): Promise<PublicWebhook | null> {
  return toPublicWebhook(await docOp<FlowWebhook | null>(store, { op: "get", kind: "webhook", id: flowId }));
}

export async function listWebhooks(store: StoreFetcher): Promise<PublicWebhook[]> {
  return (await docOp<FlowWebhook[]>(store, { op: "list", kind: "webhook" }))
    .filter(Boolean)
    .map((w) => toPublicWebhook(w)!);
}

export async function rotateWebhook(
  store: StoreFetcher,
  flowId: string,
): Promise<{ webhook: PublicWebhook; secret: string }> {
  const existing = await docOp<FlowWebhook | null>(store, { op: "get", kind: "webhook", id: flowId });
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const secret = `whsec_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const webhook: FlowWebhook = {
    flowId,
    enabled: true,
    secretHash: await sha256Hex(secret),
    secretPreview: `${secret.slice(0, 10)}…`,
    rotatedAt: new Date().toISOString(),
    lastTriggeredAt: existing?.lastTriggeredAt ?? null,
    triggerCount: existing?.triggerCount ?? 0,
  };
  await docOp(store, { op: "put", kind: "webhook", id: flowId, doc: webhook });
  return { webhook: toPublicWebhook(webhook)!, secret };
}

export async function disableWebhook(store: StoreFetcher, flowId: string): Promise<PublicWebhook | null> {
  const existing = await docOp<FlowWebhook | null>(store, { op: "get", kind: "webhook", id: flowId });
  if (!existing) return null;
  const next: FlowWebhook = { ...existing, enabled: false };
  await docOp(store, { op: "put", kind: "webhook", id: flowId, doc: next });
  return toPublicWebhook(next);
}

export async function verifyWebhookSecret(
  store: StoreFetcher,
  flowId: string,
  providedSecret: string,
): Promise<boolean> {
  const trimmed = providedSecret.trim();
  if (!trimmed) return false;
  const stored = await docOp<FlowWebhook | null>(store, { op: "get", kind: "webhook", id: flowId });
  if (!stored || !stored.enabled || !stored.secretHash) return false;
  const candidate = await sha256Hex(trimmed);
  return constantTimeEqual(candidate, stored.secretHash);
}

export async function recordWebhookTrigger(store: StoreFetcher, flowId: string): Promise<void> {
  const stored = await docOp<FlowWebhook | null>(store, { op: "get", kind: "webhook", id: flowId });
  if (!stored) return;
  await docOp(store, {
    op: "put",
    kind: "webhook",
    id: flowId,
    doc: { ...stored, lastTriggeredAt: new Date().toISOString(), triggerCount: stored.triggerCount + 1 },
  });
}
