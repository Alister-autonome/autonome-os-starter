/**
 * Where a file-choosing field gets its value from (rule 5), judged on the
 * plan AS WRITTEN. Shared by the validator (workflow-schema.ts) and the
 * engine (src/engine/run.ts, before anything is filled in), for every field
 * that picks a file in somebody's Drive: read_file's "file" and "drive_id",
 * create_document's "template", "target" (the CSV an append writes into)
 * and "drive_id". No imports, so the engine
 * can load it.
 *
 * documentSourceProblem / readFileSourceProblem already refuse a field that
 * names `{{ inputs.* }}` itself. That alone can be walked round: a for_each
 * over `{{ inputs.files }}` with `"file": "{{ loop.item.id }}"`, or a map
 * of the inputs, hands a webhook's or a form's value to the field all the
 * same. So a reference is followed back to where its data came from:
 *
 *   - a typed value (no `{{ }}`) is the plan's author's own choice: fine;
 *   - `{{ steps.<id>... }}` -> that step: a connected-app READ (an app_call
 *     whose method only reads, a nango_proxy GET or HEAD, or a read_file) is fine; a filter, sort or map is
 *     followed through its "input"; a lookup through its "input" AND its
 *     "from" (a matched record comes from the second); anything else -- an
 *     AI step, a derive, a web call, a write's answer -- can't be traced to
 *     a file the connected app listed, so it is refused;
 *   - `{{ loop.item... }}` -> the "input" of the for_each (or the route)
 *     that carries the step, followed the same way;
 *   - `{{ inputs... }}`, `{{ loop.index }}` or anything else: refused.
 *
 * A source that is itself STEERED by the inputs doesn't count as the
 * connected app's choice either: a GET whose own path, query or body
 * carries a reference that doesn't trace (`/drive/v3/files/{{ inputs.fid }}`
 * reads whichever file a form names), or a filter, sort, map or lookup
 * whose condition or settings do (`"value": "{{ inputs.name }}"` picks
 * which listed file is kept). Every reference in those parts is held to the
 * same rule, except the clock's own tokens (`{{ today_start_date }}`).
 */

export interface FileSourceProblem {
  stepId: string;
  stepType: string;
  field: string;
  /** Where the field sits in the blueprint, for the validator's sentence ("steps[1].config.step.config.file"). */
  path: string;
  /** The words after the field's name. */
  problem: string;
}

/** The fields that choose a file, per step type. */
export const FILE_CHOOSING_FIELDS: Record<string, readonly string[]> = {
  read_file: ["file", "drive_id"],
  create_document: ["template", "target", "drive_id"],
};

interface Placed {
  step: Record<string, unknown>;
  /** The "input" of every loop or route around the step, innermost last. */
  loops: unknown[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const WHOLE_RE = /^\s*\{\{\s*([A-Za-z0-9_.+-]+)\s*\}\}\s*$/;

/** gadget-protocol.ts READ_METHOD, kept equal by scripts/plan-drafter.test.mts (this file has no imports). */
export const APP_READ_METHOD = /^(get|list|search|read|find|lookup|verify|browse|scrape|extract|screenshot|check)/i;

/** Every step with the loops around it and its place in the blueprint. */
function placeSteps(definition: unknown): { placed: Map<string, Placed>; all: { placed: Placed; path: string }[] } {
  const placed = new Map<string, Placed>();
  const all: { placed: Placed; path: string }[] = [];
  const walk = (steps: unknown, loops: unknown[], path: string): void => {
    if (!Array.isArray(steps)) return;
    steps.forEach((raw, i) => {
      if (!isRecord(raw)) return;
      const here = `${path}[${i}]`;
      const entry: Placed = { step: raw, loops };
      if (typeof raw.id === "string" && !placed.has(raw.id)) placed.set(raw.id, entry);
      all.push({ placed: entry, path: here });
      const config = isRecord(raw.config) ? raw.config : null;
      if (!config) return;
      if (raw.type === "for_each" && isRecord(config.step)) walkOne(config.step, [...loops, config.input], `${here}.config.step`);
      if (raw.type === "route" && Array.isArray(config.rules)) {
        config.rules.forEach((rule, r) => {
          if (isRecord(rule) && isRecord(rule.step)) walkOne(rule.step, [...loops, config.input], `${here}.config.rules[${r}].step`);
        });
      }
      if (raw.type === "branch" && Array.isArray(config.branches)) {
        config.branches.forEach((b, j) => {
          if (isRecord(b)) walk(b.steps, loops, `${here}.config.branches[${j}].steps`);
        });
      }
      walk(config.default_steps, loops, `${here}.config.default_steps`);
    });
  };
  const walkOne = (step: Record<string, unknown>, loops: unknown[], path: string): void => {
    const entry: Placed = { step, loops };
    if (typeof step.id === "string" && !placed.has(step.id)) placed.set(step.id, entry);
    all.push({ placed: entry, path });
  };
  walk(isRecord(definition) ? definition.steps : undefined, [], "steps");
  return { placed, all };
}

const EMBEDDED_RE = /\{\{\s*([A-Za-z0-9_.+-]{1,300})\s*\}\}/g;

/** Every `{{ path }}` inside a value (strings at any depth), at most 200, in order. */
function embeddedReferences(value: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length >= 200 || depth > 20) return out;
  if (typeof value === "string") {
    if (!value.includes("{{")) return out;
    for (const m of value.matchAll(EMBEDDED_RE)) {
      out.push(m[1]);
      if (out.length >= 200) break;
    }
  } else if (Array.isArray(value)) value.forEach((v) => embeddedReferences(v, out, depth + 1));
  else if (isRecord(value)) Object.values(value).forEach((v) => embeddedReferences(v, out, depth + 1));
  return out;
}

/**
 * Null when nothing in `value` (a source step's path, query, body or
 * condition) is steered by something that doesn't trace -- the run's
 * inputs, or a step or loop record that doesn't trace back to a connected
 * app's read; else why not. References to anything else (the clock's
 * tokens, a loop's index) choose no file and pass.
 */
function steeredBy(value: unknown, loops: unknown[], placed: Map<string, Placed>, depth: number): string | null {
  for (const path of embeddedReferences(value)) {
    const head = path.split(".")[0];
    if (head === "inputs") return "the run's inputs";
    if (head === "steps" || path === "loop.item" || path.startsWith("loop.item.")) {
      const why = untraced(`{{ ${path} }}`, loops, placed, depth + 1);
      if (why) return why;
    }
  }
  return null;
}

/** Null when a value traces back to something the plan's author or a connected app chose; else why not, in words. */
function untraced(value: unknown, loops: unknown[], placed: Map<string, Placed>, depth: number): string | null {
  if (depth > 20) return "a chain of steps too long to follow";
  if (typeof value !== "string") return null; // a list or value typed into the plan
  if (!value.includes("{{")) return null;
  const m = WHOLE_RE.exec(value);
  if (!m) return "text mixed with a reference";
  const parts = m[1].split(".");
  if (parts[0] === "inputs") return "the run's inputs";
  if (parts[0] === "loop" && parts[1] === "item") {
    if (loops.length === 0) return "a loop's record, outside any loop";
    return untraced(loops[loops.length - 1], loops.slice(0, -1), placed, depth + 1);
  }
  if (parts[0] === "steps" && parts[1]) {
    const source = placed.get(parts[1]);
    if (!source) return `a step this plan doesn't have ("${parts[1]}")`;
    const type = source.step.type;
    const config = isRecord(source.step.config) ? source.step.config : {};
    if (type === "read_file") return steeredBy(config.file, source.loops, placed, depth + 1) ?? steeredBy(config.drive_id, source.loops, placed, depth + 1);
    if (type === "app_call") {
      // Autonome OS: a Gadget's app step that only READS (a Drive search, a folder's files) is a connected app's read,
      // judged on its method's first word the way the durable layer and the host judge it (gadget-protocol READ_METHOD,
      // copied here so the engine can load this file). A write's answer is not, and neither is a read whose own
      // arguments a run's inputs choose.
      const method = typeof config.method === "string" ? config.method.trim() : "";
      if (!APP_READ_METHOD.test(method)) return "a connected app's answer to a write";
      const steered = steeredBy(config.args, source.loops, placed, depth + 1);
      return steered ? `a connected app's read that is itself chosen by ${steered}` : null;
    }
    if (type === "nango_proxy") {
      const method = (typeof config.method === "string" && config.method.trim() ? config.method : "GET").trim().toUpperCase();
      if (method !== "GET" && method !== "HEAD") return "a connected app's answer to a write";
      const steered = steeredBy([config.path, config.query, config.body], source.loops, placed, depth + 1);
      return steered ? `a connected app's read that is itself chosen by ${steered}` : null;
    }
    // A list step's own settings (a condition's value, a field) may not pick the record either.
    const settings = (except: string[]) => Object.fromEntries(Object.entries(config).filter(([k]) => !except.includes(k)));
    if (type === "filter" || type === "sort" || type === "map") {
      const steered = steeredBy(settings(["input"]), source.loops, placed, depth + 1);
      if (steered) return `a "${type}" step whose settings are chosen by ${steered}`;
      return untraced(config.input, source.loops, placed, depth + 1);
    }
    if (type === "lookup") {
      const steered = steeredBy(settings(["input", "from"]), source.loops, placed, depth + 1);
      if (steered) return `a "lookup" step whose settings are chosen by ${steered}`;
      return untraced(config.input, source.loops, placed, depth + 1) ?? untraced(config.from, source.loops, placed, depth + 1);
    }
    return `a "${String(type)}" step, which isn't a list a connected app read`;
  }
  return `"${m[1]}"`;
}

/** Every file-choosing field in a plan whose value doesn't trace back to the author or a connected app's read. */
export function fileSourceProblems(definition: unknown): FileSourceProblem[] {
  const { placed, all } = placeSteps(definition);
  const out: FileSourceProblem[] = [];
  for (const { placed: entry, path } of all) {
    const type = typeof entry.step.type === "string" ? entry.step.type : "";
    const fields = FILE_CHOOSING_FIELDS[type];
    if (!fields) continue;
    const config = isRecord(entry.step.config) ? entry.step.config : {};
    for (const field of fields) {
      const why = untraced(config[field], entry.loops, placed, 0);
      if (!why) continue;
      const what = type === "read_file" ? (field === "file" ? "which file in somebody's Drive is read" : "which library is read from") : field === "template" ? "which file in somebody's Drive is copied" : field === "target" ? "which file in somebody's Drive or OneDrive is written to" : "which library is written to";
      out.push({
        stepId: typeof entry.step.id === "string" ? entry.step.id : type,
        stepType: type,
        field,
        path: `${path}.config.${field}`,
        problem: `comes from ${why}, so what a run is sent could choose ${what}. Take it from a step that lists or reads files in the connected app (a Drive search, a folder's files) -- directly, through a filter, sort, map or lookup of that list, or as the record a loop over it is on -- or pick it here.`,
      });
      break;
    }
  }
  return out;
}
