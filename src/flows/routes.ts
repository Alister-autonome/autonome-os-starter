/** /api/flows and /api/flow-runs. Saved workflows, runs and approvals are the owner's; anyone may try one in a test. */
import type { StoreFetcher, WorkersAiBinding, WorkspaceOverview } from "../types.js";
import { GALLERY } from "./gallery.js";
import { catalog } from "./gatekeepers.js";
import { docOp } from "./host.js";
import { checkDefinition, describeSteps } from "./rules.js";
import {
  FlowError,
  checkInputs,
  clearDedupe,
  decideRun,
  forgetRun,
  listDedupeCounts,
  startRun,
  testFlow,
  type Flow,
  type Run,
  type RunData,
  type RunDeps,
} from "./runs.js";
import { flowSuggestionsFor } from "./suggestions.js";
import {
  disableWebhook,
  getSchedule,
  getWebhook,
  listSchedules,
  listWebhooks,
  rotateWebhook,
  saveSchedule,
} from "./triggers.js";
import { getFlowVersion, listFlowVersions, recordFlowVersion } from "./versions.js";

export interface FlowRequest {
  request: Request;
  pathname: string;
  origin: string;
  store: StoreFetcher;
  ai?: WorkersAiBinding;
  fetch?: typeof fetch;
  /** The signed-in owner, or null for a visitor in open demo mode. */
  user: { email: string } | null;
  launch?: RunDeps["launch"];
}

const MAX_BODY_CHARS = 1_500_000;
const GONE = "That workflow isn't here any more.";

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) {
    throw new FlowError("That's more data than one run takes (about 1 MB). Split the file and run it in parts.", 413);
  }
  try {
    const body = JSON.parse(text || "{}") as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // Answered below.
  }
  throw new FlowError("Send a JSON object.");
}

/** The person's own zone, for "today" and days overdue. Anything the runtime doesn't know is UTC. */
export function timezoneOf(value: unknown): string {
  try {
    return typeof value === "string" && value
      ? new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone
      : "UTC";
  } catch {
    return "UTC";
  }
}

export function definitionFrom(value: unknown) {
  const checked = checkDefinition(value);
  if (!checked.ok) throw new FlowError(checked.error, 422);
  return checked.definition;
}

/** Validates and stores a workflow (creating a new id or updating an existing one). Shared by HTTP and MCP. */
export async function saveFlow(
  store: StoreFetcher,
  input: { id?: string; definition: unknown; sample?: unknown; savedBy?: string },
): Promise<{ flow: Flow; created: boolean }> {
  const definition = definitionFrom(input.definition);
  const existing =
    typeof input.id === "string" && input.id.trim()
      ? await docOp<Flow | null>(store, { op: "get", kind: "flow", id: input.id.trim() })
      : null;
  if (input.id && !existing) throw new FlowError(GONE, 404);
  const now = new Date().toISOString();
  const id = existing?.id ?? `flow_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const sample =
    input.sample && typeof input.sample === "object" && !Array.isArray(input.sample)
      ? (input.sample as Record<string, unknown>)
      : existing?.sample ?? {};
  if (JSON.stringify(sample).length > 100_000) {
    throw new FlowError("The test data is too big to save with the workflow. Use a smaller sample.");
  }
  const flow: Flow = {
    id,
    definition: { ...definition, id },
    sample,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await docOp(store, { op: "put", kind: "flow", id, doc: flow });
  await recordFlowVersion(store, id, flow.definition, sample, input.savedBy ?? "owner");
  return { flow, created: !existing };
}

/** Removes a workflow, its finished runs, triggers, versions and dedupe keys. Refuses if a run is still running or waiting. */
export async function deleteFlow(store: StoreFetcher, id: string): Promise<void> {
  const existing = await docOp<Flow | null>(store, { op: "get", kind: "flow", id });
  if (!existing) throw new FlowError(GONE, 404);
  const runs = (await docOp<Run[]>(store, { op: "list", kind: "run" })).filter((r) => r.flowId === id);
  if (runs.some((r) => r.status === "running" || r.status === "waiting")) {
    throw new FlowError("This workflow has a run going or waiting for you. Let it finish, or decline it, then delete.", 409);
  }
  for (const run of runs) await forgetRun(store, run.id);
  await docOp(store, { op: "remove", kind: "dedupe", prefix: `${id}|` });
  await docOp(store, { op: "remove", kind: "schedule", id });
  await docOp(store, { op: "remove", kind: "webhook", id });
  await docOp(store, { op: "remove", kind: "flow-versions", id });
  await docOp(store, { op: "remove", kind: "flow", id });
}

export async function handleFlowRequest(ctx: FlowRequest): Promise<Response | null> {
  try {
    return await route(ctx);
  } catch (err) {
    if (err instanceof FlowError) return Response.json({ error: err.message }, { status: err.status });
    if (err instanceof RangeError) return Response.json({ error: "That workflow is nested too deeply to read." }, { status: 422 });
    throw err;
  }
}

async function route({ request, pathname, origin, store, ai, fetch, user, launch }: FlowRequest): Promise<Response | null> {
  const { method } = request;
  const deps: RunDeps = { store, origin, ai, fetch, launch };
  const owner = () => {
    if (!user) throw new FlowError("Sign in to save a workflow or run it for real.", 401);
    return user.email;
  };

  if (pathname === "/api/flows" && method === "GET") {
    const res = await store.fetch(`https://store/internal/overview?origin=${encodeURIComponent(origin)}`);
    const { mcpServers, collections } = (await res.json()) as WorkspaceOverview;
    const schedules = user ? Object.fromEntries((await listSchedules(store)).map((s) => [s.flowId, s])) : {};
    const webhooks = user ? Object.fromEntries((await listWebhooks(store)).map((w) => [w.flowId, w])) : {};
    return Response.json({
      signedIn: Boolean(user),
      flows: user ? await docOp<Flow[]>(store, { op: "list", kind: "flow" }) : [],
      runs: user ? await docOp<Run[]>(store, { op: "list", kind: "run" }) : [],
      schedules,
      webhooks,
      gatekeepers: catalog(mcpServers),
      collections: collections.map(({ slug, name }) => ({ slug, name })),
      gallery: GALLERY,
    });
  }

  if (pathname === "/api/flows/check" && method === "POST") {
    const { definition } = await readBody(request);
    const checked = checkDefinition(definition);
    return Response.json({
      problem: checked.ok ? null : checked.error,
      needsApproval: checked.ok ? null : (checked.needsApproval ?? null),
      steps: describeSteps((definition as { steps?: unknown } | null)?.steps),
      suggestions: flowSuggestionsFor(definition),
    });
  }

  if (pathname === "/api/flows/test" && method === "POST") {
    const body = await readBody(request);
    const definition = definitionFrom(body.definition);
    const inputs = checkInputs(definition, body.inputs);
    const forEachLimit = typeof body.forEachLimit === "number" ? body.forEachLimit : undefined;
    return Response.json(
      await testFlow(deps, definition, inputs, { visitor: !user, timezone: timezoneOf(body.timezone), forEachLimit }),
    );
  }

  if (pathname === "/api/flows" && method === "POST") {
    const by = owner();
    const body = await readBody(request);
    const { flow, created } = await saveFlow(store, {
      id: typeof body.id === "string" ? body.id : undefined,
      definition: body.definition,
      sample: body.sample,
      savedBy: by,
    });
    return Response.json(flow, { status: created ? 201 : 200 });
  }

  const subMatch = pathname.match(/^\/api\/flows\/(flow_[a-z0-9]+)\/(schedule|webhook|versions|dedupe)(?:\/(ver_[a-z0-9]+)\/restore)?$/);
  if (subMatch) {
    const by = owner();
    const id = subMatch[1]!;
    const sub = subMatch[2]!;
    const versionId = subMatch[3];
    const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id });
    if (!flow) throw new FlowError(GONE, 404);

    if (sub === "schedule") {
      if (method === "GET") return Response.json({ schedule: await getSchedule(store, id) });
      if (method === "PUT") {
        const body = await readBody(request);
        const schedule = await saveSchedule(store, flow, {
          enabled: Boolean(body.enabled),
          cron: typeof body.cron === "string" ? body.cron : "",
          timezone: typeof body.timezone === "string" ? body.timezone : "UTC",
          inputs: body.inputs,
        });
        return Response.json({ schedule });
      }
    }

    if (sub === "webhook") {
      const endpointUrl = `${origin}/webhooks/flows/${id}`;
      if (method === "GET") return Response.json({ webhook: await getWebhook(store, id), endpointUrl });
      if (method === "POST") return Response.json({ ...(await rotateWebhook(store, id)), endpointUrl }, { status: 201 });
      if (method === "DELETE") return Response.json({ webhook: await disableWebhook(store, id), endpointUrl });
    }

    if (sub === "versions") {
      if (!versionId && method === "GET") return Response.json({ versions: await listFlowVersions(store, id) });
      if (versionId && method === "POST") {
        const target = await getFlowVersion(store, id, versionId);
        if (!target) throw new FlowError("That version isn't here any more.", 404);
        const { flow: restored } = await saveFlow(store, {
          id,
          definition: target.definition,
          sample: target.sample,
          savedBy: by,
        });
        return Response.json({ flow: restored });
      }
    }

    if (sub === "dedupe") {
      if (method === "GET") return Response.json(await listDedupeCounts(store, id));
      if (method === "DELETE") {
        const stepId = new URL(request.url).searchParams.get("stepId") || undefined;
        return Response.json(await clearDedupe(store, id, stepId));
      }
    }
  }

  const flowMatch = pathname.match(/^\/api\/flows\/(flow_[a-z0-9]+)(\/run)?$/);
  if (flowMatch) {
    const id = flowMatch[1]!;
    if (!flowMatch[2] && method === "DELETE") {
      owner();
      await deleteFlow(store, id);
      return Response.json({ deleted: true });
    }
    if (flowMatch[2] && method === "POST") {
      const by = owner();
      const flow = await docOp<Flow | null>(store, { op: "get", kind: "flow", id });
      if (!flow) throw new FlowError(GONE, 404);
      const body = await readBody(request);
      // Checked again: the rules may have changed since it was saved.
      const definition = definitionFrom(flow.definition);
      const inputs = checkInputs(definition, body.inputs);
      return Response.json(await startRun(deps, { ...flow, definition }, inputs, by, timezoneOf(body.timezone)), {
        status: 201,
      });
    }
  }

  const runMatch = pathname.match(/^\/api\/flow-runs\/(run_[a-z0-9]+)(\/decide)?$/);
  if (runMatch) {
    const by = owner();
    const id = runMatch[1]!;
    if (!runMatch[2] && method === "GET") {
      const run = await docOp<Run | null>(store, { op: "get", kind: "run", id });
      const data = await docOp<RunData | null>(store, { op: "get", kind: "run-data", id });
      if (!run || !data) throw new FlowError("That run isn't here any more.", 404);
      return Response.json({ ...run, definition: data.definition, steps: data.steps, outputs: data.outputs });
    }
    if (runMatch[2] && method === "POST") {
      const body = await readBody(request);
      if (typeof body.approve !== "boolean") throw new FlowError('Say "approve": true or false.');
      return Response.json(await decideRun(deps, id, body.approve, by, typeof body.note === "string" ? body.note : ""));
    }
  }
  return null;
}
