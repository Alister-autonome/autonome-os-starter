/**
 * `{{ path.to.key }}` -- the whole template language. Plain dotted paths and
 * the time tokens, never expressions: the moment a blueprint can carry an
 * expression it stops being a thing a person can read and approve.
 * workflow_interpreter.py: TEMPLATE_RE, resolve_path, resolve_template_token,
 * escape_for_html, interpolate, interpolate_time_tokens_only, redact_urls.
 */
import {
  AttributeError,
  IndexError,
  KeyError,
  PY_WORD,
  PY_WS,
  htmlEscape,
  isDict,
  pyInt,
  pyJsonDumps,
  pyStr,
  pyStrip,
  pyTypeName,
} from "./py";
import { MissingReference } from "./errors";
import { resolveTimeToken, type RunZone } from "./time";

/** What a template resolves against besides the context: the run's clock and zone. */
export interface Clock {
  now(): number;
  zone: RunZone;
}

const TEMPLATE_BODY = `\\{\\{[${PY_WS}]*([${PY_WORD}.+-]+)[${PY_WS}]*\\}\\}`;
/** One template anywhere in a string. */
export const TEMPLATE_RE_SOURCE = TEMPLATE_BODY;
const TEMPLATE_WHOLE_RE = new RegExp(`^${TEMPLATE_BODY}$`, "u");
export function templateGlobal(): RegExp {
  return new RegExp(TEMPLATE_BODY, "gu");
}

/**
 * Resolves a dotted path like 'steps.fetch.output.body.items' against the
 * running context. Raises KeyError with the dotted path on any missing
 * segment, so callers get a clear error pointing at what's missing. A list
 * segment is an index (negative counts from the end, as in Python).
 */
export function resolvePath(context: unknown, path: unknown): unknown {
  if (typeof path !== "string") throw new AttributeError(`'${pyTypeName(path)}' object has no attribute 'split'`);
  let node: unknown = context;
  const parts = path.split(".");
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (isDict(node)) {
      if (!Object.prototype.hasOwnProperty.call(node, part)) throw new KeyError(parts.slice(0, i + 1).join("."));
      node = node[part];
    } else if (Array.isArray(node)) {
      const index = pyInt(part);
      if (index >= node.length || index < -node.length) throw new IndexError();
      node = node[index < 0 ? node.length + index : index];
    } else {
      throw new KeyError(parts.slice(0, i + 1).join("."));
    }
  }
  return node;
}

/**
 * What a reference into a write that a TEST held back reads as, wherever it
 * is used: a later step's settings, a condition, the plan's outputs. A test
 * sends nothing, so "the id of the draft it created" doesn't exist yet.
 * workflow_interpreter.py TEST_PLACEHOLDER; the app shows this exact text as
 * a placeholder (src/lib/reference-errors.ts, held equal by check:plan-page).
 */
export const TEST_PLACEHOLDER = "(filled in when this runs for real)";

/** A list step or a loop whose list is that placeholder: in a test it goes through nothing, and says so. */
export const LOOP_OVER_PLACEHOLDER_NOTE =
  "Nothing to go through in this test: the list comes from a step a test doesn't really send, so it has no records yet. When this runs for real, it goes through them.";

/** A READ whose path, query or address needs the placeholder isn't made in a test. */
export const NOT_READ_IN_TEST_NOTE = "Not read in this test: it needs a value from a step a test doesn't send. A real run reads it.";

/** What stands in for the placeholder while a held-back call's settings are checked. */
export const PLACEHOLDER_SEGMENT = "placeholder";
export const PLACEHOLDER_ADDRESS = "placeholder@example.com";

/** Step types whose output in a test is a stand-in ("dry_run": true). nango_proxy, http_request and browser_render say "simulated": true themselves. */
const SIMULATED_IN_A_TEST = ["send_email", "send_message", "custom_script", "create_document"];

/** The list steps that, in a test, go through nothing when their list is the placeholder. */
export const LIST_STEPS = ["filter", "map", "group_by", "count", "derive", "aggregate", "sort", "lookup"];

/** The name a person sees for a step (else its id), or null when the plan has no such step. */
export type StepLabel = (stepId: string) => string | null;

/**
 * What a reference resolves against besides the context: how to name a step,
 * whether this run is a TEST (a placeholder is read only then, whatever a
 * step record says), and where the references the placeholder filled are
 * written down (workflow_interpreter.py PLAN_STEPS, RUN_IS_DRY_RUN,
 * PLACEHOLDER_FILLS).
 */
export interface RefScope {
  stepLabel: StepLabel;
  dryRun: boolean;
  fills: string[];
}

/** A scope for code that has no run: names nothing, reads no placeholder. */
export function noRefScope(): RefScope {
  return { stepLabel: () => null, dryRun: false, fills: [] };
}

/** Whether TEST_PLACEHOLDER sits anywhere in a resolved value. */
export function containsPlaceholder(value: unknown): boolean {
  if (typeof value === "string") return value.includes(TEST_PLACEHOLDER);
  if (Array.isArray(value)) return value.some(containsPlaceholder);
  if (isDict(value)) return Object.values(value).some(containsPlaceholder);
  return false;
}

/** The value with every placeholder swapped for `token`, for checking a held-back call's settings by the real rules. */
export function standIn(value: unknown, token: string): unknown {
  if (typeof value === "string") return value.split(TEST_PLACEHOLDER).join(token);
  if (Array.isArray(value)) return value.map((v) => standIn(v, token));
  if (isDict(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = standIn(v, token);
    return out;
  }
  return value;
}

/** Whether one step's output is a test's stand-in for something it didn't do. */
export function outputWasSimulated(stepType: unknown, output: unknown): boolean {
  if (!isDict(output)) return false;
  if (output.note === LOOP_OVER_PLACEHOLDER_NOTE) return true;
  if (stepType === "app_call" || stepType === "nango_proxy" || stepType === "http_request" || stepType === "browser_render" || stepType === "read_file") return output.simulated === true;
  if (typeof stepType === "string" && SIMULATED_IN_A_TEST.includes(stepType)) return output.dry_run === true;
  return false;
}

/**
 * Whether a step that succeeded in a TEST stood in for something it didn't
 * do: a write it held back, a read it couldn't make, a list it had nothing
 * of, or a loop or a set of rules whose carried step did one of those.
 * Recorded on the step ("simulated": true) so a reference into it reads as
 * TEST_PLACEHOLDER rather than fail.
 */
export function stepWasSimulated(step: Record<string, unknown>, output: unknown): boolean {
  if (outputWasSimulated(step.type, output)) return true;
  const config = isDict(step.config) ? step.config : {};
  const items = isDict(output) && Array.isArray(output.items) ? output.items : [];
  if (step.type === "for_each") {
    const carried = isDict(config.step) ? config.step : {};
    return items.some((item) => outputWasSimulated(carried.type, item));
  }
  if (step.type === "route") {
    const rules = Array.isArray(config.rules) ? config.rules : [];
    const types = rules.filter((r) => isDict(r) && isDict(r.step)).map((r) => ((r as Record<string, unknown>).step as Record<string, unknown>).type);
    return items.some((item) => isDict(item) && types.some((t) => outputWasSimulated(t, item.output)));
  }
  return false;
}

/**
 * resolvePath's walk, answering instead of throwing: [found, value, the index
 * of the segment that wasn't there]. The same rules: a dict needs the key, a
 * list takes a whole number (negative counts from the end).
 */
export function walkReference(context: unknown, path: string): [boolean, unknown, number] {
  let node: unknown = context;
  const parts = path.split(".");
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (isDict(node)) {
      if (!Object.prototype.hasOwnProperty.call(node, part)) return [false, null, i];
      node = node[part];
    } else if (Array.isArray(node)) {
      let index: number;
      try {
        index = pyInt(part);
      } catch {
        return [false, null, i];
      }
      if (index >= node.length || index < -node.length) return [false, null, i];
      node = node[index < 0 ? node.length + index : index];
    } else {
      return [false, null, i];
    }
  }
  return [true, node, parts.length];
}

/**
 * A reference past what a test's stand-in output holds: steps.<id>.output.
 * <anything it doesn't have>, where <id> was simulated. Only in a test --
 * the run's own mode, not just the record, decides.
 */
export function readsSimulatedOutput(context: unknown, path: string, failedAt: number, dryRun: boolean): boolean {
  if (!dryRun) return false;
  const parts = path.split(".");
  if (parts.length < 4 || parts[0] !== "steps" || parts[2] !== "output" || failedAt < 3) return false;
  const steps = isDict(context) && isDict(context.steps) ? context.steps : {};
  const record = Object.prototype.hasOwnProperty.call(steps, parts[1]) ? steps[parts[1]] : null;
  return isDict(record) && record.simulated === true;
}

/**
 * [kind, sentence] for a reference that names something the run doesn't
 * have: which step, which part, and -- when the step was skipped, failed,
 * hasn't run or doesn't exist -- why. Never a resolved value.
 * workflow_interpreter.py missing_reference, word for word.
 */
export function missingReference(context: unknown, token: string, failedAt: number, stepLabel: StepLabel): [string, string] {
  const parts = token.split(".");
  const ref = `{{ ${token} }}`;
  const head = parts[0];
  const from = (start: number) => parts.slice(start, failedAt + 1).join(".");

  if (head === "steps" && parts.length >= 2 && failedAt >= 1) {
    const stepId = parts[1];
    const label = stepLabel(stepId);
    if (failedAt === 1) {
      if (label === null) return ["no_step", `There's no step "${stepId}" in this plan, so ${ref} couldn't be filled in. Check the step id in this reference.`];
      return ["not_run", `Step "${label}" hadn't run at this point, so ${ref} couldn't be filled in. A step can only use what ran before it: this one may come later in the plan, or sit on a path this run didn't take.`];
    }
    const steps = isDict(context) && isDict(context.steps) ? context.steps : {};
    const record = Object.prototype.hasOwnProperty.call(steps, stepId) ? steps[stepId] : null;
    const name = label ?? stepId;
    const status = isDict(record) ? record.status : null;
    if (status === "skipped") return ["skipped", `Step "${name}" was skipped in this run, so ${ref} couldn't be filled in. Give this step the same condition, or check the value exists before using it.`];
    if (status === "error") return ["failed", `Step "${name}" failed earlier in this run, so ${ref} couldn't be filled in.`];
    if (failedAt === 2 || parts[2] !== "output") return ["no_output_word", `Step "${name}" has no "${parts[2]}", so ${ref} couldn't be filled in. A step's result is read as steps.${stepId}.output.<field>.`];
    return ["missing_field", `Step "${name}" didn't return "${from(3)}", so ${ref} couldn't be filled in.`];
  }
  if (head === "inputs" && failedAt >= 1) {
    if (failedAt === 1) return ["input", `This run wasn't given an input called "${parts[1]}", so ${ref} couldn't be filled in.`];
    return ["input_field", `The input "${parts[1]}" has no "${from(2)}", so ${ref} couldn't be filled in.`];
  }
  if (head === "loop") {
    if (failedAt === 0) return ["loop", `${ref} only works on the step a loop carries, so it couldn't be filled in here.`];
    if (failedAt >= 2 && parts[1] === "item") return ["loop", `The record this loop is on has no "${from(2)}", so ${ref} couldn't be filled in.`];
    return ["loop", `The loop has no "${from(1)}", so ${ref} couldn't be filled in.`];
  }
  if (head === "connection" && failedAt >= 1) {
    if (failedAt === 1) return ["connection", `This company's connections have no settings for "${parts[1]}", so ${ref} couldn't be filled in.`];
    return ["connection", `The settings for "${parts[1]}" have no "${from(2)}", so ${ref} couldn't be filled in.`];
  }
  if (failedAt === 0) return ["unknown", `Nothing in this run is called "${head}", so ${ref} couldn't be filled in. A reference starts with steps., inputs. or loop.`];
  return ["unknown", `There's no "${from(0)}" in this run, so ${ref} couldn't be filled in.`];
}

/** missingReference's sentence alone. */
export function missingReferenceSentence(context: unknown, token: string, failedAt: number, stepLabel: StepLabel): string {
  return missingReference(context, token, failedAt, stepLabel)[1];
}

/**
 * A dotted path into the run, for a `{{ }}`. Found, its value; past what a
 * test's held-back write holds, TEST_PLACEHOLDER (noted in scope.fills);
 * otherwise MissingReference with a sentence.
 */
export function resolveReference(context: unknown, token: string, scope: RefScope = noRefScope()): unknown {
  const [found, value, failedAt] = walkReference(context, token);
  if (found) return value;
  if (readsSimulatedOutput(context, token, failedAt, scope.dryRun)) {
    scope.fills.push(token);
    return TEST_PLACEHOLDER;
  }
  const [kind, sentence] = missingReference(context, token, failedAt, scope.stepLabel);
  throw new MissingReference(token, sentence, kind);
}

/**
 * A template's one token can be a time token or a plain dotted path into
 * context -- checked in that order since time tokens are a fixed, non-dotted
 * shape that can't collide with a real context path.
 */
export function resolveTemplateToken(token: string, context: unknown, clock: Clock, scope: RefScope = noRefScope()): unknown {
  const time = resolveTimeToken(token, clock.now(), clock.zone);
  if (time !== null) return time;
  return resolveReference(context, token, scope);
}

/**
 * A resolved template value, safe to sit inside an email body. Scalars are
 * escaped; a dict or list is written as JSON first so it reads as data
 * rather than as Python's repr; line breaks survive as <br> because the
 * value most often here is prose an LLM step wrote.
 */
export function escapeForHtml(resolved: unknown): string {
  if (resolved === null || resolved === undefined) return "";
  const text = typeof resolved === "string" ? resolved : typeof resolved === "object" ? pyJsonDumps(resolved) : pyStr(resolved);
  return htmlEscape(text).replace(/\n/g, "<br>\n");
}

/** What a resolver answers for a reference the plan's outputs may leave empty: null when it is the whole value, nothing inside a sentence. */
const EMPTY: unique symbol = Symbol("empty");

/** interpolate's walk, with the resolver passed in (the plan's outputs use their own). */
export function interpolateWith(value: unknown, resolve: (token: string) => unknown, escapeHtml = false): unknown {
  if (typeof value === "string") {
    const whole = TEMPLATE_WHOLE_RE.exec(pyStrip(value));
    if (whole) {
      const resolved = resolve(whole[1]);
      if (resolved === EMPTY) return null;
      return escapeHtml ? escapeForHtml(resolved) : resolved;
    }
    return value.replace(templateGlobal(), (_m, token: string) => {
      const resolved = resolve(token);
      if (resolved === EMPTY) return "";
      return escapeHtml ? escapeForHtml(resolved) : pyStr(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((v) => interpolateWith(v, resolve, escapeHtml));
  if (isDict(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolateWith(v, resolve, escapeHtml);
    return out;
  }
  return value;
}

/**
 * Recursively resolves `{{ path.to.key }}` templates in strings anywhere
 * inside `value`. A string that is ENTIRELY one template keeps the resolved
 * value's own type (a step's numeric output substituted whole); a template
 * embedded in a larger string is stringified.
 *
 * `escapeHtml` is for the one config field that IS HTML -- send_email's
 * body. There, every resolved value is escaped on the way in: a customer
 * whose name is "<img src=x onerror=...>" is a customer, not markup.
 */
export function interpolate(value: unknown, context: unknown, clock: Clock, escapeHtml = false, scope: RefScope = noRefScope()): unknown {
  return interpolateWith(value, (token) => resolveTemplateToken(token, context, clock, scope), escapeHtml);
}

/** References in the plan's outputs that may be EMPTY there (with a warning) rather than fail the run. */
const OUTPUTS_MAY_BE_EMPTY = ["not_run", "skipped", "failed", "input"];
export const OUTPUTS_FAILED_PREFIX = "Everything ran; the plan's outputs couldn't be read back: ";

/** Why one reference in the plan's outputs is empty, in a sentence. */
function emptyOutputWarning(err: MissingReference, stepLabel: StepLabel): string {
  const parts = err.token.split(".");
  const ref = `{{ ${err.token} }}`;
  if (err.kind === "input") return redactUrls(`${ref} is empty in the outputs: this run wasn't given an input called "${parts[1]}".`);
  const name = stepLabel(parts[1]) ?? parts[1];
  const why = err.kind === "skipped" ? "was skipped in this run" : err.kind === "failed" ? "failed in this run" : "didn't run (it may sit on a path this run didn't take)";
  return redactUrls(`${ref} is empty in the outputs: step "${name}" ${why}.`);
}

/**
 * The plan's outputs, filled in, and a warning per reference left empty: one
 * to a step that was skipped, failed or never ran, or an input not given.
 * Throws MissingReference for any other reference that can't be filled in.
 * workflow_interpreter.py resolve_outputs.
 */
export function resolveOutputs(outputs: unknown, context: unknown, clock: Clock, scope: RefScope): [unknown, string[]] {
  const warnings: string[] = [];
  const value = interpolateWith(outputs, (token) => {
    try {
      return resolveTemplateToken(token, context, clock, scope);
    } catch (err) {
      if (!(err instanceof MissingReference) || !OUTPUTS_MAY_BE_EMPTY.includes(err.kind)) throw err;
      const warning = emptyOutputWarning(err, scope.stepLabel);
      if (!warnings.includes(warning)) warnings.push(warning);
      return EMPTY;
    }
  });
  return [value, warnings];
}

/** The references the placeholder filled since `fills` had `mark` entries, each once, in order. */
export function assumedSince(fills: string[], mark: number): string[] {
  const seen: string[] = [];
  for (const token of fills.slice(mark)) if (!seen.includes(token)) seen.push(token);
  return seen;
}

/**
 * For a run's INPUTS, which arrive from outside -- a webhook payload, a form
 * submission, a schedule. Only the time tokens are substituted; any other
 * `{{ }}` is left exactly as it came, because an input is data, not a
 * template, and a customer whose notes happen to contain two braces must not
 * crash the run (or reach into another step's output).
 */
export function interpolateTimeTokensOnly(value: unknown, clock: Clock): unknown {
  if (typeof value === "string") {
    const whole = TEMPLATE_WHOLE_RE.exec(pyStrip(value));
    if (whole) {
      const resolved = resolveTimeToken(whole[1], clock.now(), clock.zone);
      return resolved !== null ? resolved : value;
    }
    return value.replace(templateGlobal(), (match: string, token: string) => resolveTimeToken(token, clock.now(), clock.zone) ?? match);
  }
  if (Array.isArray(value)) return value.map((v) => interpolateTimeTokensOnly(v, clock));
  if (isDict(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolateTimeTokensOnly(v, clock);
    return out;
  }
  return value;
}

const URL_RE = new RegExp(`https?://[^${PY_WS}'"<>)]+`, "g");

/**
 * Error text a workflow operator will read. HTTP errors are already kept to
 * path+query; a connection error or a timeout can carry the full URL,
 * internal host included, so every error message passes through here on the
 * way out.
 */
export function redactUrls(text: string): string {
  return text.replace(URL_RE, "<url>");
}
