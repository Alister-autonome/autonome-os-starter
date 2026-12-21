/**
 * What a step is allowed to know about.
 *
 * A workflow runs top to bottom, so a step can only refer to things that
 * already exist by the time it runs: the trigger's own data (inputs), and the
 * output of steps BEFORE it. Step one can only see the trigger. Step two can
 * see the trigger and step one. Nothing can see the future.
 *
 * That was true of the engine and untrue of the validator, which only checked
 * that a referenced step EXISTED -- so a blueprint could point at a step
 * further down, save cleanly, and resolve to nothing at run time. A blank
 * where a customer's name should be.
 *
 * Stating the rule properly also makes it safe to edit ONE step of a
 * blueprint rather than regenerating the whole thing: if references only ever
 * point backwards, the blast radius of changing step three is exactly the
 * steps after it, and that is a set we can compute and check.
 */

export interface StepPosition {
  id: string;
  /** Depth-first order of appearance -- what "before" actually means. */
  index: number;
  /** Enclosing step ids, outermost first. A step cannot use its own parent's output. */
  ancestors: string[];
}

const STEP_OUTPUT_REF_RE = /\bsteps\.([A-Za-z0-9_]+)\.output\b/g;

/**
 * Every step in the order it will run, including the ones nested inside a
 * for_each, a route rule or a branch.
 *
 * Depth-first appearance order is the right measure: a step inside the first
 * route rule genuinely does run before one inside the second, and a nested
 * step runs after everything above its parent.
 */
export function collectStepPositions(steps: unknown, ancestors: string[] = [], into: StepPosition[] = []): StepPosition[] {
  if (!Array.isArray(steps)) return into;
  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const s = step as Record<string, unknown>;
    const id = typeof s.id === "string" ? s.id : "";
    if (id) into.push({ id, index: into.length, ancestors: [...ancestors] });

    const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
    const inner = id ? [...ancestors, id] : ancestors;

    if (s.type === "for_each") {
      collectStepPositions([config.step], inner, into);
    } else if (s.type === "route") {
      const rules = Array.isArray(config.rules) ? config.rules : [];
      collectStepPositions(
        rules.map((rule) => (rule && typeof rule === "object" ? (rule as Record<string, unknown>).step : null)),
        inner,
        into,
      );
    } else if (s.type === "branch") {
      const branches = Array.isArray(config.branches) ? config.branches : [];
      for (const branch of branches) {
        if (branch && typeof branch === "object") {
          collectStepPositions((branch as Record<string, unknown>).steps, inner, into);
        }
      }
      collectStepPositions(config.default_steps, inner, into);
    }
  }
  return into;
}

/** Every "steps.<id>.output" mentioned anywhere inside a value. */
export function referencedStepIds(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    for (const match of value.matchAll(STEP_OUTPUT_REF_RE)) into.add(match[1]);
    return into;
  }
  if (Array.isArray(value)) {
    for (const item of value) referencedStepIds(item, into);
    return into;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) referencedStepIds(item, into);
  }
  return into;
}

/**
 * A step's own config, without the steps nested inside it -- so checking
 * step 4's references doesn't drag in what its sub-steps refer to. Those get
 * checked in their own right, at their own position.
 */
function ownConfig(step: Record<string, unknown>): unknown {
  const config = step.config && typeof step.config === "object" ? { ...(step.config as Record<string, unknown>) } : {};
  delete (config as Record<string, unknown>).step;
  delete (config as Record<string, unknown>).rules;
  delete (config as Record<string, unknown>).branches;
  delete (config as Record<string, unknown>).default_steps;
  return { config, condition: step.condition };
}

function findStep(steps: unknown, id: string): Record<string, unknown> | null {
  if (!Array.isArray(steps)) return null;
  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const s = step as Record<string, unknown>;
    if (s.id === id) return s;
    const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
    const nested: unknown[] = [config.step, config.default_steps];
    const rules = Array.isArray(config.rules) ? config.rules : [];
    for (const rule of rules) nested.push(rule && typeof rule === "object" ? (rule as Record<string, unknown>).step : null);
    const branches = Array.isArray(config.branches) ? config.branches : [];
    for (const branch of branches) nested.push(branch && typeof branch === "object" ? (branch as Record<string, unknown>).steps : null);
    for (const child of nested) {
      const found = findStep(Array.isArray(child) ? child : [child], id);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Rejects a step that reads from the future.
 *
 * Two shapes of the same mistake: pointing at a step further down, and
 * pointing at the loop or branch you are currently inside (whose output does
 * not exist until it has finished -- which includes you).
 */
export function findForwardReference(steps: unknown): string | null {
  const positions = collectStepPositions(steps);
  const byId = new Map(positions.map((p) => [p.id, p]));

  for (const position of positions) {
    const step = findStep(steps, position.id);
    if (!step) continue;

    for (const referenced of referencedStepIds(ownConfig(step))) {
      const target = byId.get(referenced);
      if (!target) continue; // "no such step" is a different error, reported elsewhere

      if (position.ancestors.includes(referenced)) {
        return `Step "${position.id}" reads "steps.${referenced}.output", but it runs INSIDE "${referenced}". That result doesn't exist until the whole thing has finished, so it would be empty every time. Use "{{ loop.item }}" for the record being handled right now.`;
      }
      if (referenced === position.id) {
        return `Step "${position.id}" reads its own output, which doesn't exist yet while it is running.`;
      }
      if (target.index > position.index) {
        return `Step "${position.id}" reads "steps.${referenced}.output", but "${referenced}" runs AFTER it. So that would be empty every time. A step can only use the trigger's data and the results of steps before it.`;
      }
    }
  }
  return null;
}

/**
 * Which steps would be affected by changing this one -- everything after it
 * that reads its output, directly or through something that does.
 *
 * This is what makes editing a single step safe to offer: the answer to
 * "what else might this break" stops being "who knows, it's a rewrite" and
 * becomes a list.
 */
export function dependentsOf(steps: unknown, stepId: string): string[] {
  const positions = collectStepPositions(steps);
  const start = positions.find((p) => p.id === stepId);
  if (!start) return [];

  const affected = new Set<string>([stepId]);
  // One pass in run order is enough: a dependency can only point backwards,
  // so anything downstream is reached before it is needed.
  for (const position of positions) {
    if (position.index <= start.index) continue;
    const step = findStep(steps, position.id);
    if (!step) continue;
    for (const referenced of referencedStepIds(ownConfig(step))) {
      if (affected.has(referenced)) {
        affected.add(position.id);
        break;
      }
    }
  }
  affected.delete(stepId);
  return [...affected];
}
