/**
 * Rule-based suggestions on a workflow — zero AI calls.
 * Ported from autonome_os flow-suggestions.ts, adapted for starter's Gatekeepers and `app_call` model.
 */
import { stepPlaces } from "../lib/step-ids.js";
import { findMethod } from "./gatekeepers.js";
import { stepFamily } from "./rules.js";

export type FlowSuggestionKind =
  | "dont_repeat_records"
  | "pace_write_loop"
  | "retry_flaky_reads"
  | "rule_never_fires"
  | "name_unnamed_steps";

export interface FlowSuggestion {
  id: string;
  kind: FlowSuggestionKind;
  stepId: string | null;
  title: string;
  why: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const nameOf = (s: Obj): string => {
  if (typeof s.name === "string" && s.name.trim()) return s.name.trim();
  const c = obj(s.config);
  return findMethod(c.binding, c.method)?.label ?? String(s.id ?? "a step");
};

function isExternalRead(step: Obj): boolean {
  if (step.type === "http_request") return /^(get|head)$/i.test(String(obj(step.config).method ?? "GET").trim());
  if (step.type === "app_call") {
    const method = findMethod(obj(step.config).binding, obj(step.config).method);
    return method?.kind === "read";
  }
  return false;
}

function isWrite(step: Obj): boolean {
  return stepFamily(step) === "tell";
}

export function flowSuggestionsFor(definition: unknown): FlowSuggestion[] {
  const out: FlowSuggestion[] = [];
  const rootSteps = obj(definition).steps;
  const unnamed: string[] = [];

  for (const { id, step: raw } of stepPlaces(rootSteps)) {
    const step = obj(raw);
    const c = obj(step.config);
    if (!(typeof step.name === "string" && step.name.trim())) {
      unnamed.push(id);
    }

    if (step.type === "for_each") {
      const carried = obj(c.step);
      const hasDedupe = typeof c.dedupe_key === "string" && c.dedupe_key.trim().length > 0;
      const hasPace = typeof c.max_per_second === "number" && c.max_per_second > 0;

      if (!hasDedupe && (isExternalRead(carried) || isWrite(carried))) {
        out.push({
          id: `dont_repeat_records:${id}`,
          kind: "dont_repeat_records",
          stepId: id,
          title: `Don't repeat records in "${nameOf(step)}"`,
          why: "Set a \"Never repeat for the same\" key (dedupe_key) so scheduled or re-run workflows skip records already processed.",
        });
      }
      if (isWrite(carried) && !hasPace) {
        out.push({
          id: `pace_write_loop:${id}`,
          kind: "pace_write_loop",
          stepId: id,
          title: `Slow down writes in "${nameOf(step)}"`,
          why: "Add a max_per_second limit on this write loop so external APIs don't reject the batch with rate limits.",
        });
      }
      if (isExternalRead(carried) && !carried.retry_policy) {
        out.push({
          id: `retry_flaky_reads:${String(carried.id ?? id)}`,
          kind: "retry_flaky_reads",
          stepId: String(carried.id ?? id),
          title: `Consider retry_policy on "${nameOf(carried)}"`,
          why: "A temporary timeout or 5xx inside a loop will stop the run unless retry_policy is set on the read step.",
        });
      }
    }

    if (step.type === "route") {
      const rules = list(c.rules).map(obj);
      let seenAlways = false;
      for (const rule of rules) {
        const when = obj(rule.when);
        if (seenAlways) {
          out.push({
            id: `rule_never_fires:${id}:${String(rule.label ?? "")}`,
            kind: "rule_never_fires",
            stepId: id,
            title: `Unreachable rule in "${nameOf(step)}"`,
            why: "A rule sits after an \"always\" catch-all rule, so it can never match a record.",
          });
          break;
        }
        if (when.operator === "always") seenAlways = true;
      }
    }
  }

  if (unnamed.length > 0) {
    out.push({
      id: "name_unnamed_steps",
      kind: "name_unnamed_steps",
      stepId: unnamed[0] ?? null,
      title: unnamed.length === 1 ? "Name 1 unnamed step" : `Name ${unnamed.length} unnamed steps`,
      why: "Clear step names make approval prompts, run diffs, and failure messages much easier to read.",
    });
  }

  return out;
}
