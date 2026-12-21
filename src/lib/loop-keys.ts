/**
 * What a loop remembers ("Don't repeat for the same record", a for_each's or
 * a route's dedupe_key), and what happens to that memory when a run FAILS.
 *
 * A loop claims a record's key before it acts on it (migration 0005) and
 * keeps it once the item worked, so the next run skips that record. When the
 * run then fails LATER -- a plan that read every file and failed at the
 * append after them -- the records were read but nothing came of them, and
 * the next run skipped them as "already done": lost. So a failed run gives
 * back the keys it claimed for a loop whose carried step changes nothing
 * outside (reading again next time costs only credit), and keeps the keys of
 * a loop that writes (giving those back could send an email twice).
 * `dedupe_keep_on_failure` on the loop overrides the default either way.
 *
 * Pure and dependency-free: the engine (src/engine/run.ts), the validator,
 * the drawer and the "Run these again" dialog all read this one copy.
 */

/** A carried step of these types changes nothing outside: a read, a model's answer, or arithmetic on a list. */
export const READ_ONLY_STEP_TYPES: ReadonlySet<string> = new Set([
  "read_file",
  "browser_render",
  "web_find",
  "llm_generate",
  // The list steps (the engine's LIST_STEPS, pinned equal by check:engine-doc).
  "filter",
  "map",
  "group_by",
  "count",
  "derive",
  "aggregate",
  "sort",
  "lookup",
]);

/** The methods that read. Anything else -- or a method that isn't written out plainly -- may change something. */
const READ_METHODS = new Set(["GET", "HEAD"]);

/** The key prefix a step's "repeat" (Send again?) keeps in the same store: never given back or forgotten here. */
export const HOLD_KEY_PREFIX = "hold|";

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}

/**
 * Whether one step a loop carries changes nothing outside Autonome: a
 * read_file, a "Read a website", a "Find on the web", an AI step, a list
 * step, or a connected-app or web call that is a plain GET or HEAD. Anything
 * else -- an email, a chat message, a POST/PUT/PATCH/DELETE, a document, custom
 * code, an assistant -- may, and so may a method that is a {{ }} reference.
 */
export function stepChangesNothing(step: unknown): boolean {
  const s = obj(step);
  const type = typeof s.type === "string" ? s.type : "";
  if (READ_ONLY_STEP_TYPES.has(type)) return true;
  if (type === "app_call") {
    const raw = obj(s.config).method;
    const method = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return /^(get|list|search|read|find)/i.test(method);
  }
  if (type === "nango_proxy" || type === "http_request") {
    const raw = obj(s.config).method;
    const method = raw === undefined || raw === null ? "GET" : typeof raw === "string" ? raw.trim().toUpperCase() : "";
    return READ_METHODS.has(method);
  }
  return false;
}

/** The steps a loop carries: a for_each's one step, a route's rule steps. */
export function carriedSteps(loop: unknown): unknown[] {
  const s = obj(loop);
  const config = obj(s.config);
  if (s.type === "for_each") return config.step ? [config.step] : [];
  if (s.type === "route") return Array.isArray(config.rules) ? config.rules.map((r) => obj(r).step).filter(Boolean) : [];
  return [];
}

/** Whether every step a loop carries changes nothing outside (and it carries at least one). */
export function loopOnlyReads(loop: unknown): boolean {
  const carried = carriedSteps(loop);
  return carried.length > 0 && carried.every(stepChangesNothing);
}

/** Whether a loop remembers records at all: a for_each or route with a dedupe_key that isn't blank. */
export function loopRemembers(loop: unknown): boolean {
  const s = obj(loop);
  if (s.type !== "for_each" && s.type !== "route") return false;
  const key = obj(s.config).dedupe_key;
  return typeof key === "string" && key.trim() !== "";
}

/**
 * Whether a failed run gives this loop's keys back: `dedupe_keep_on_failure`
 * when the loop says (true keeps them, false gives them back), else "yes"
 * exactly when it only reads.
 */
export function loopGivesBackOnFailure(loop: unknown): boolean {
  const keep = obj(obj(loop).config).dedupe_keep_on_failure;
  if (keep === true) return false;
  if (keep === false) return true;
  return loopOnlyReads(loop);
}

export interface LoopFacts {
  stepId: string;
  /** The loop's canvas name, else its id. */
  name: string;
  type: "for_each" | "route";
  /** It carries a step that may change something outside: doing a record again could repeat it. */
  writes: boolean;
  /** A failed run gives its keys back (loopGivesBackOnFailure). */
  givesBackOnFailure: boolean;
  /** It remembers records (a dedupe_key). */
  remembers: boolean;
  /** The loop step itself, as the plan has it. */
  step: Obj;
}

/** Every loop in a plan -- at the top level and on a branch's paths (a loop can't carry a loop) -- in canvas order. */
export function loopsIn(definition: unknown): LoopFacts[] {
  const out: LoopFacts[] = [];
  const walk = (steps: unknown): void => {
    if (!Array.isArray(steps)) return;
    for (const raw of steps) {
      const step = obj(raw);
      const config = obj(step.config);
      if ((step.type === "for_each" || step.type === "route") && typeof step.id === "string" && step.id) {
        const name = typeof step.name === "string" && step.name.trim() ? step.name.trim() : step.id;
        out.push({ stepId: step.id, name, type: step.type, writes: !loopOnlyReads(step), givesBackOnFailure: loopGivesBackOnFailure(step), remembers: loopRemembers(step), step });
      }
      if (step.type === "branch") {
        if (Array.isArray(config.branches)) for (const b of config.branches) walk(obj(b).steps);
        walk(config.default_steps);
      }
    }
  };
  walk(obj(definition).steps);
  return out;
}

/** Every step at the top level and on a branch's paths, in canvas order (a path's steps where the branch sits), with a branch itself left out. */
function stepsInOrder(definition: unknown): Obj[] {
  const out: Obj[] = [];
  const walk = (steps: unknown): void => {
    if (!Array.isArray(steps)) return;
    for (const raw of steps) {
      const step = obj(raw);
      if (step.type === "branch") {
        const config = obj(step.config);
        if (Array.isArray(config.branches)) for (const b of config.branches) walk(obj(b).steps);
        walk(config.default_steps);
        continue;
      }
      out.push(step);
    }
  };
  walk(obj(definition).steps);
  return out;
}

/** Whether a step (at the top level or on a path) may send or change something: a write step, or a loop carrying one. */
export function stepMayWrite(step: unknown): boolean {
  const s = obj(step);
  if (s.type === "for_each" || s.type === "route") return !loopOnlyReads(s);
  if (s.type === "await_approval" || s.type === "branch") return false;
  return !stepChangesNothing(s);
}

/** The names of the steps after a loop, in canvas order, that may send or change something: what may already have used its records. */
export function writesAfter(definition: unknown, stepId: string): string[] {
  const steps = stepsInOrder(definition);
  const at = steps.findIndex((s) => s.id === stepId);
  if (at < 0) return [];
  return steps
    .slice(at + 1)
    .filter(stepMayWrite)
    .map((s) => (typeof s.name === "string" && s.name.trim() ? s.name.trim() : String(s.id ?? "")));
}

/**
 * For a run stopped partway (live-runs.ts): the read-only loops whose
 * records may go back -- only those with no step that may write between
 * the loop and the step the run was on (that step included, since it may
 * have written before it was stopped). With no idea where it was, none.
 */
export function loopsSafeToGiveBackAt(definition: unknown, currentStepId: string | null): string[] {
  if (!currentStepId) return [];
  const steps = stepsInOrder(definition);
  const cur = steps.findIndex((s) => s.id === currentStepId);
  if (cur < 0) return [];
  return loopsGivingBackOnFailure(definition).filter((id) => {
    const at = steps.findIndex((s) => s.id === id);
    if (at < 0) return false;
    return !steps.slice(at + 1, cur + 1).some(stepMayWrite);
  });
}

/** The loops whose keys a failed run gives back: they remember records, and loopGivesBackOnFailure says so. */
export function loopsGivingBackOnFailure(definition: unknown): string[] {
  return loopsIn(definition)
    .filter((l) => l.remembers && l.givesBackOnFailure)
    .map((l) => l.stepId);
}

/** A run's record of what it gave back ({step id: count}), read defensively: plain step ids, whole counts, at most 50. */
export function readReleasedKeys(value: unknown): Record<string, number> | null {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [id, count] of Object.entries(raw as Obj).slice(0, 50)) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 1_000_000) continue;
    out[id] = count;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The steps that spend AI credit for every record a loop carries them for:
 * reading a file (a vision model or a PDF's rows), an AI step, asking an
 * assistant, reading a website. A TEST of a loop carrying one goes through
 * only the first few records unless the person asks for all of them (rule 4,
 * `test_item_cap`), so a test of 25 photos isn't 25 model calls.
 */
export const SPENDS_CREDIT_PER_ITEM: ReadonlySet<string> = new Set(["read_file", "llm_generate", "ask_assistant", "browser_render"]);

/** How many records a test goes through in such a loop, unless the person ticks "every one". */
export const TEST_ITEM_CAP = 3;

/**
 * FLOW: a Gatekeeper action that has a model read for it spends credit per record too: a photo or a PDF read into words
 * (readFileText, readAttachmentText) or a page read and pulled apart by AI (the Browser Gatekeeper's extract).
 */
export const APP_ACTIONS_SPENDING_CREDIT: ReadonlySet<string> = new Set(["readFileText", "readAttachmentText", "extract"]);

/** Whether any step the loop carries spends credit per record. */
export function loopSpendsCreditPerItem(loop: unknown): boolean {
  return carriedSteps(loop).some((step) => {
    const s = obj(step);
    if (SPENDS_CREDIT_PER_ITEM.has(String(s.type ?? ""))) return true;
    return s.type === "app_call" && APP_ACTIONS_SPENDING_CREDIT.has(String(obj(s.config).method ?? ""));
  });
}

/** "Work on up to N at once" (for_each.parallel): 1 to this many. */
export const MAX_LOOP_PARALLEL = 5;

/**
 * How many items of a for_each run at once: its `parallel` held to 1..5, and
 * always 1 for custom code (a request may have only four Dynamic Workers in
 * flight) or anything that isn't a whole number.
 */
export function loopParallel(loop: unknown): number {
  const s = obj(loop);
  if (s.type !== "for_each") return 1;
  const raw = obj(s.config).parallel;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) return 1;
  if (carriedSteps(loop).some((step) => obj(step).type === "custom_script")) return 1;
  return Math.min(raw, MAX_LOOP_PARALLEL);
}

/** What doing a write again means, by the type of step a loop carries: [singular, plural, what happens again]. */
const REPEAT_NOUNS: Record<string, [string, string, string]> = {
  send_email: ["email", "emails", "sent"],
  send_message: ["chat message", "chat messages", "posted"],
  create_document: ["document", "documents", "made"],
  nango_proxy: ["change in a connected app", "changes in a connected app", "made"],
  http_request: ["call to a web address", "calls to a web address", "made"],
  custom_script: ["run of custom code", "runs of custom code", "made"],
  ask_assistant: ["question to an assistant", "questions to an assistant", "asked (and acted on)"],
};

/**
 * The plain warning for doing a loop's records again when it writes: "These
 * 12 emails may be sent again." Null when it only reads.
 */
export function repeatWarning(loop: unknown, count: number): string | null {
  const write = carriedSteps(loop).find((step) => !stepChangesNothing(step));
  if (!write || count < 1) return null;
  const type = String(obj(write).type ?? "");
  const [one, many, verb] = REPEAT_NOUNS[type] ?? ["record's action", "records' actions", "done"];
  return count === 1 ? `This ${one} may be ${verb} again.` : `These ${count} ${many} may be ${verb} again.`;
}

/** The run detail's line for what a failed run KEPT because a later step had already used it. */
export function keptKeysSentence(kept: Record<string, number>, nameOf: (stepId: string) => string): string[] {
  return Object.entries(kept).map(
    ([id, count]) => `“${nameOf(id)}”: ${recordsWords(count)} stay done, because a later step had already used ${count === 1 ? "it" : "them"} before the run failed. Use Run these again to read ${count === 1 ? "it" : "them"} again.`,
  );
}

/** "3 records" / "1 record". */
export function recordsWords(count: number): string {
  return `${count} ${count === 1 ? "record" : "records"}`;
}

/**
 * The run detail's line for what a failed run gave back: "“Read each card”:
 * 3 records will be picked up again next time, because the run failed after
 * this loop went through them."
 */
export function releasedKeysSentence(released: Record<string, number>, nameOf: (stepId: string) => string): string[] {
  return Object.entries(released).map(
    ([id, count]) => `“${nameOf(id)}”: ${recordsWords(count)} will be picked up again next time, because the run failed after this loop went through ${count === 1 ? "it" : "them"}.`,
  );
}
