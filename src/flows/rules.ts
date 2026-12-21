/**
 * What this starter lets a workflow do, on top of the engine's own validator: the step types it has a host for, and the
 * one Gatekeeper rule that matters most, that nothing is changed outside the plan before a person has approved it.
 */
import { stepPlaces } from "../lib/step-ids.js";
import { repairAndValidateWorkflowDefinition, type WorkflowDefinition } from "../lib/workflow-schema.js";
import { describeStep, withStepNames } from "../lib/describe-step.js";
import { findMethod } from "./gatekeepers.js";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const STEP_TYPES: ReadonlySet<string> = new Set([
  "app_call", "http_request", "llm_generate", "filter", "map", "derive", "aggregate", "sort", "lookup", "group_by", "count",
  "for_each", "route", "branch", "await_approval",
]);

export const MAX_DEFINITION_CHARS = 200_000;

export type StepFamily = "read" | "change" | "decide" | "wait" | "tell";

/** What a step does to the world, which is also its colour in the builder. "tell" is the only kind that changes anything. */
export function stepFamily(step: unknown): StepFamily {
  const { type } = obj(step);
  const config = obj(obj(step).config);
  if (type === "app_call") {
    if (String(config.binding ?? "").includes("{{") || String(config.method ?? "").includes("{{")) return "tell";
    const method = findMethod(config.binding, config.method);
    // A door nobody knows is treated as the dangerous kind.
    if (!method) return config.method ? "tell" : "change";
    return method.kind === "write" ? "tell" : method.kind === "read" || config.method === "readTable" ? "read" : "change";
  }
  if (type === "http_request") return /^(get|head)$/i.test(String(config.method ?? "GET").trim()) ? "read" : "tell";
  if (type === "await_approval") return "wait";
  return type === "for_each" || type === "route" || type === "branch" ? "decide" : "change";
}

/** The first step that would change something with no approval before it on its way there, or null. */
export function unapprovedWrite(steps: unknown, approved = false): Obj | null {
  const items = list(steps);
  const byId = new Map<string, Obj>();
  const fallbackIds = new Set<string>();
  for (const raw of items) {
    const s = obj(raw);
    if (typeof s.id === "string" && s.id) {
      byId.set(s.id, s);
      fallbackIds.add(`${s.id}_fallback`);
    }
  }
  for (const raw of items) {
    const step = obj(raw);
    const stepId = typeof step.id === "string" ? step.id : "";
    // "<id>_fallback" only runs when "<id>" fails, never in the main pass (src/engine/run.ts).
    if (stepId && fallbackIds.has(stepId)) continue;
    const config = obj(step.config);
    // An approval with a condition can be skipped, so it doesn't count as one.
    if (step.type === "await_approval" && !step.condition) approved = true;
    if (!approved && stepFamily(step) === "tell") return step;
    if (step.on_failure === "fallback" && stepId) {
      const fb = byId.get(`${stepId}_fallback`);
      if (fb) {
        const found = unapprovedWrite([fb], approved);
        if (found) return found;
      }
    }
    const inner = [
      ...(config.step ? [[config.step]] : []),
      ...list(config.rules).map((r) => [obj(r).step].filter(Boolean)),
      ...list(config.branches).map((b) => list(obj(b).steps)),
      list(config.default_steps),
    ];
    for (const path of inner) {
      const found = unapprovedWrite(path, approved);
      if (found) return found;
    }
  }
  return null;
}

const nameOf = (step: Obj) => {
  if (typeof step.name === "string" && step.name.trim()) return step.name.trim();
  const config = obj(step.config);
  return findMethod(config.binding, config.method)?.label ?? String(step.id ?? "a step");
};

export type Checked =
  | { ok: true; definition: WorkflowDefinition }
  | { ok: false; error: string; /** The step that needs an approval before it, when that is all that is wrong. */ needsApproval?: string };

export function checkDefinition(value: unknown): Checked {
  const size = JSON.stringify(value ?? null).length;
  if (size > MAX_DEFINITION_CHARS) return { ok: false, error: "This workflow is too big to save. Put large data in when it runs, not in its steps." };
  const definition = structuredClone(value);
  if (!list(obj(definition).steps).length) return { ok: false, error: "Add the first step." };
  for (const { step: raw } of stepPlaces(obj(definition).steps)) {
    const step = obj(raw);
    const config = obj(step.config);
    if (!STEP_TYPES.has(String(step.type))) return { ok: false, error: `“${nameOf(step)}” uses a step this workspace can't run (${String(step.type)}).` };
    if (step.type === "app_call") {
      if ((typeof config.binding === "string" && config.binding.includes("{{")) || (typeof config.method === "string" && config.method.includes("{{"))) {
        return { ok: false, error: `“${nameOf(step)}” must name its app and action directly, not from a template.` };
      }
      const method = findMethod(config.binding, config.method);
      if (!method) return { ok: false, error: `“${nameOf(step)}” doesn't say which app and action to use. Open it and choose them.` };
      const args = obj(config.args);
      const empty = method.fields.find((f) => f.required && (args[f.key] === undefined || args[f.key] === "" || (Array.isArray(args[f.key]) && !(args[f.key] as unknown[]).length)));
      if (empty) return { ok: false, error: `“${nameOf(step)}” needs “${empty.label}” filled in.` };
    }
  }
  const checked = repairAndValidateWorkflowDefinition(definition);
  if (!checked.ok) return { ok: false, error: checked.error };
  const write = unapprovedWrite(checked.definition.steps);
  if (write) return { ok: false, error: `“${nameOf(write)}” changes something, so a “Wait for approval” step has to come before it.`, needsApproval: String(write.id) };
  return { ok: true, definition: checked.definition };
}

/** Each step's sentence and family, for its card on the canvas. */
export function describeSteps(steps: unknown): Record<string, { sentence: string; family: StepFamily }> {
  const places = stepPlaces(steps);
  const names = new Map(places.map((p) => [p.id, nameOf(obj(p.step))]));
  return withStepNames(names, () =>
    Object.fromEntries(
      places.map(({ id, step: raw }) => {
        const step = obj(raw);
        const config = obj(step.config);
        let sentence = "";
        try {
          const method = step.type === "app_call" ? findMethod(config.binding, config.method) : null;
          sentence = method ? method.sentence(obj(config.args)) : step.type === "app_call" ? "Choose what this step does" : describeStep(step, (name) => name, {}, {});
        } catch {
          sentence = ""; // A half-filled step has nothing to say yet.
        }
        return [id, { sentence, family: stepFamily(step) }];
      }),
    ),
  );
}
