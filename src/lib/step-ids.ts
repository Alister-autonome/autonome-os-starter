/**
 * Step ids across a whole plan (contract C5).
 *
 * The engine keeps one record per step id for the whole run: a step's
 * output, whether it ran, and what a later step reads as
 * "steps.<id>.output". A step inside a loop, a rule or a branch's path is
 * recorded in that same place. So two steps with one id -- one at the top
 * level, one inside a path -- overwrite each other, and the second is
 * skipped as already done. An id is unique across the WHOLE plan, nested
 * lists included; the validator refuses a repeat (workflow-schema.ts) and
 * the canvas and the drawer never make one (newStepId).
 *
 * No imports: the drawer, the canvas and the validator all use this, and
 * the drawer runs in the browser.
 */

type Obj = Record<string, unknown>;

function asObj(value: unknown): Obj {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};
}

/**
 * One fork a step sits under where only ONE side ever runs: a path of a
 * choice (`branch`: the first path whose condition passes, else the
 * "otherwise" steps) or a rule of a list of rules (`route`: the first rule
 * a record matches). `alt` is which side (-1 for "otherwise").
 */
interface Fork {
  node: Obj;
  alt: number;
}

/** One step and where it sits, in the words the canvas uses (the canvas numbers the trigger 1, so the first step is step 2). */
export interface StepPlace {
  id: string;
  step: Obj;
  /** "step 3 ("Email the customer")", "the step inside the loop at step 5", "step 2 of path 1 in step 6". */
  where: string;
  /** The forks above this step, outermost first. Two steps whose forks part at the same fork on different sides never both run. */
  forks: Fork[];
  /** "loop" or "rule" for the one step a loop or a rule carries; its results are the loop's or the rules', never read as steps.<id>. */
  carrier: "loop" | "rule" | null;
  /** For a rule's step: the list of rules it belongs to. */
  route: Obj | null;
}

function named(step: Obj): string {
  return typeof step.name === "string" && step.name.trim() ? ` ("${step.name.trim().slice(0, 60)}")` : "";
}

function visit(
  steps: unknown,
  describe: (index: number) => string,
  forks: Fork[],
  carrier: { kind: "loop" | "rule"; route: Obj | null } | null,
  into: StepPlace[],
): void {
  if (!Array.isArray(steps)) return;
  steps.forEach((raw, index) => {
    const step = asObj(raw);
    if (!raw || typeof raw !== "object") return;
    const owner = describe(index);
    const where = `${owner}${named(step)}`;
    if (typeof step.id === "string" && step.id.trim()) {
      into.push({ id: step.id, step, where, forks, carrier: carrier?.kind ?? null, route: carrier?.route ?? null });
    }
    const config = asObj(step.config);
    if (step.type === "for_each" && config.step && typeof config.step === "object") {
      visit([config.step], () => `the step inside the loop at ${owner}`, forks, { kind: "loop", route: null }, into);
    }
    if (step.type === "route" && Array.isArray(config.rules)) {
      config.rules.forEach((rule, r) => {
        const carried = asObj(rule).step;
        if (carried && typeof carried === "object") {
          visit([carried], () => `rule ${r + 1}'s step in ${owner}`, [...forks, { node: step, alt: r }], { kind: "rule", route: step }, into);
        }
      });
    }
    if (step.type === "branch") {
      if (Array.isArray(config.branches)) {
        config.branches.forEach((branch, b) => {
          visit(asObj(branch).steps, (j) => `step ${j + 1} of path ${b + 1} in ${owner}`, [...forks, { node: step, alt: b }], null, into);
        });
      }
      visit(config.default_steps, (j) => `step ${j + 1} of the "otherwise" path in ${owner}`, [...forks, { node: step, alt: -1 }], null, into);
    }
  });
}

/** Every step in the plan with an id, nested ones included, each with where it sits. */
export function stepPlaces(steps: unknown): StepPlace[] {
  const into: StepPlace[] = [];
  visit(steps, (index) => `step ${index + 2}`, [], null, into);
  return into;
}

/** Every id the plan uses, nested ones included. */
export function allStepIds(steps: unknown): Set<string> {
  return new Set(stepPlaces(steps).map((p) => p.id));
}

/**
 * True when `a` and `b` can never both run in one pass: somewhere above
 * them they sit on different sides of the same fork (two paths of one
 * choice, two rules of one list). Only then may they share an id.
 */
export function neverRunTogether(a: StepPlace, b: StepPlace): boolean {
  for (let k = 0; k < a.forks.length && k < b.forks.length; k += 1) {
    if (a.forks[k].node !== b.forks[k].node) return false;
    if (a.forks[k].alt !== b.forks[k].alt) return true;
  }
  return false;
}

/** The first pair of steps that share an id and could both run, in plan order. */
function firstClash(places: StepPlace[], skip: (a: StepPlace, b: StepPlace) => boolean = () => false): [StepPlace, StepPlace] | null {
  for (let j = 0; j < places.length; j += 1) {
    for (let i = 0; i < j; i += 1) {
      if (places[i].id === places[j].id && !neverRunTogether(places[i], places[j]) && !skip(places[i], places[j])) return [places[i], places[j]];
    }
  }
  return null;
}

/**
 * A list of rules that counts each rule separately (dedupe_scope "rule")
 * files its duplicate keys under each rule step's id (rule:<id>|...), so
 * two of its rules sharing an id would share one record: a customer sent
 * the first rule's email would be skipped by the second. The sentence for
 * the first such list; null when there is none.
 */
function ruleScopeClash(places: StepPlace[]): string | null {
  const byRoute = new Map<Obj, StepPlace[]>();
  for (const place of places) {
    if (place.carrier !== "rule" || !place.route) continue;
    if (asObj(place.route.config).dedupe_scope !== "rule") continue;
    byRoute.set(place.route, [...(byRoute.get(place.route) ?? []), place]);
  }
  for (const rules of byRoute.values()) {
    const seen = new Map<string, StepPlace>();
    for (const place of rules) {
      const earlier = seen.get(place.id);
      if (earlier) {
        // "rule 2's step in step 5 ("Send reminder")" -> "step 5"
        const owner = place.where.replace(/^rule \d+'s step in /, "").replace(/ \(".*"\)$/, "");
        return `${owner.charAt(0).toUpperCase()}${owner.slice(1)} counts each rule separately, and keeps that count under each rule's step id -- but ${earlier.where} and ${place.where} both use "${place.id}", so they would share one count and the second rule would skip everyone the first one handled. Give one of them an id of its own.`;
      }
      seen.set(place.id, place);
    }
  }
  return null;
}

/**
 * The sentence for the first id two steps share when both could run,
 * naming both places; null when every id is its own. Steps on different
 * paths of one choice, or in different rules of one list, may share an id
 * -- only one of them ever runs -- unless the list counts each rule
 * separately (dedupe_scope "rule"), which files its record under each
 * rule's step id.
 */
export function duplicateStepIdProblem(steps: unknown): string | null {
  const places = stepPlaces(steps);
  const clash = firstClash(places);
  if (clash) {
    const [earlier, later] = clash;
    return `Two steps share the id "${later.id}": ${earlier.where} and ${later.where}. The run keeps one record per id, so one would be taken for the other. (Steps on different paths of one choice, or in different rules of one list, may share an id, because only one of them runs.) Give one of them an id of its own.`;
  }
  return ruleScopeClash(places);
}

/**
 * A new step id nobody in the plan has. The canvas's own shape
 * ("step_" and letters), so a step without a name still reads as its type
 * on the card (nameFromId). Random as well as time-based, so two made in
 * the same moment -- a loop and the step it carries -- never collide even
 * when the caller doesn't know every id in the plan.
 */
export function newStepId(taken: Iterable<string> = []): string {
  const used = taken instanceof Set ? (taken as Set<string>) : new Set(taken);
  for (;;) {
    const random = Math.floor(Math.random() * 36 ** 3)
      .toString(36)
      .padStart(3, "0");
    const id = `step_${Date.now().toString(36)}${random}`;
    if (!used.has(id)) return id;
  }
}

/**
 * The settings a new step of `type` starts with. A loop, a rule list or a
 * choice of paths starts with the step it carries already in place (the
 * validator requires one), under an id nothing else in the plan has;
 * everything else starts empty and its form fills it in.
 */
export function starterStepConfig(type: string, taken: Iterable<string> = []): Obj {
  const used = new Set(taken);
  const fresh = () => {
    const id = newStepId(used);
    used.add(id);
    return id;
  };
  if (type === "for_each") return { input: "", step: { id: fresh(), type: "send_email", config: {} } };
  if (type === "route") return { input: "", rules: [{ label: "", when: { operator: "always" }, step: { id: fresh(), type: "send_email", config: {} } }] };
  if (type === "branch") return { branches: [{ label: "", condition: { operator: "always" }, steps: [{ id: fresh(), type: "send_email", config: {} }] }] };
  // The drawer shows "a Google Doc" first; the config says so too, so what is saved is what was shown.
  if (type === "create_document") return { app: "google" };
  if (type === "read_file") return { app: "google", output: "rows" };
  return {};
}

/** A renamed id, in the shape the other repairs are shown in (digest-repair.ts DigestRepair). */
export interface StepIdRepair {
  stepId: string;
  what: string;
  from: string;
  to: string;
  why: string;
}

/**
 * Gives a repeated id its own name when one of the two is a step a loop or
 * a rule carries. Those steps are never read as "steps.<id>" -- their
 * results are the loop's or the rules' -- and a duplicate key is filed
 * under the loop's own id, so renaming one changes nothing a run does.
 * Whichever of the pair comes first on the page, the carried one is
 * renamed. Plans drafted before ids had to be unique often gave a rule's
 * step the same id as a step elsewhere; this keeps them saveable.
 *
 * Left alone, for the validator to refuse with both places named: a clash
 * between two steps nothing carries (a path's step, which later steps may
 * read), and a rule's step in a list that counts each rule separately
 * (renaming it would move its duplicate record and send again).
 */
export function repairCarriedStepIds(steps: unknown): StepIdRepair[] {
  const repairs: StepIdRepair[] = [];
  const renameable = (place: StepPlace) =>
    place.carrier === "loop" || (place.carrier === "rule" && asObj(place.route?.config).dedupe_scope !== "rule");
  const stuck = new Set<string>();
  const key = (a: StepPlace, b: StepPlace) => `${a.where}\u0000${b.where}`;
  // Each pass renames one step; a plan can't need more renames than it has steps.
  for (let pass = 0; pass < 500; pass += 1) {
    const places = stepPlaces(steps);
    const clash = firstClash(places, (a, b) => stuck.has(key(a, b)));
    if (!clash) break;
    const [earlier, later] = clash;
    const target = renameable(later) ? later : renameable(earlier) ? earlier : null;
    if (!target) {
      stuck.add(key(earlier, later));
      continue;
    }
    const taken = new Set(places.map((p) => p.id));
    let n = 2;
    while (taken.has(`${target.id}_${n}`)) n += 1;
    const renamed = `${target.id}_${n}`;
    target.step.id = renamed;
    repairs.push({
      stepId: target.id,
      what: `the id of ${target.where.replace(/ \(".*"\)$/, "")}`,
      from: target.id,
      to: renamed,
      why: "each step needs an id of its own, and nothing else in the Flow reads this one",
    });
  }
  return repairs;
}

/** The step a fallback starts as: "<id>_fallback", right after the step it stands in for (the engine looks for it in the same list). */
export function fallbackStepFor(step: { id?: unknown; name?: unknown }): Obj {
  const id = typeof step.id === "string" ? step.id : "";
  const name = typeof step.name === "string" && step.name.trim() ? step.name.trim() : "the step before";
  return { id: `${id}_fallback`, type: "send_email", name: `If "${name}" fails`.slice(0, 120), config: {} };
}

/**
 * A list of steps with "Run the fallback step" set up on the step at
 * `index`: that step (as given -- the drawer's, unsaved edits included)
 * set to on_failure "fallback", and "<id>_fallback" right after it unless
 * one is already there. Pure, so the page and the check agree.
 */
export function withFallbackAfter<T extends { id?: unknown; name?: unknown }>(steps: readonly T[], index: number, step: T): T[] {
  if (index < 0 || index >= steps.length || typeof step.id !== "string" || !step.id) return [...steps];
  const next = [...steps];
  next[index] = { ...step, on_failure: "fallback" } as T;
  const fallbackId = `${step.id}_fallback`;
  if (!next.some((s) => s.id === fallbackId)) next.splice(index + 1, 0, fallbackStepFor(step) as unknown as T);
  return next;
}
