/**
 * Lightweight structural validation for the workflow JSON blueprint (see
 * windmill/workflow_interpreter.py for the schema this mirrors). Not a full
 * JSON-Schema validator -- just enough to catch obviously malformed
 * definitions before they're saved and Windmill later chokes on them.
 */
import { MAX_LOOP_PARALLEL } from "./loop-keys";
import { mapKeepProblem } from "./map-keep";
import { mapRowsProblem } from "./map-rows";
import { repairDigests, type DigestRepair } from "./digest-repair";
import { isEmailAddress, looksLikePlaceholderDomain } from "./email-senders";
import { safeProxyPath as safeProxyPathShared } from "./proxy-path";
import { WEB_FIND_MAX_DAYS, WEB_FIND_MAX_LIMIT, WEB_FIND_MAX_TEXT_CHARS, WEB_FIND_MAX_TOPICS, WEB_TOPICS } from "./web-topics";
import { proxyHeaderNameProblem } from "./provider-headers";
import { documentConfigProblem, documentSourceProblem } from "./document-step";
import { readFileConfigProblem, readFileSourceProblem } from "./read-file-step";
import { fileSourceProblems } from "./file-provenance";

import { duplicateStepIdProblem, repairCarriedStepIds, stepPlaces } from "./step-ids";
import { findForwardReference } from "./step-order";

/**
 * How a definition is being checked. `drafting` is for the drafting
 * pipeline only (contract C6): a custom_script step that has a description
 * and no worker yet is the drafter's way of asking for code, which is
 * written and stored AFTER this check and before the strict one. Every
 * save path validates strictly.
 */
export interface ValidateOptions {
  drafting?: boolean;
  /**
   * Installing a shared plan (a share link or a recipe): the author's email
   * templates and assistants don't travel (sanitizeForSharing), so an email
   * that used a template arrives with nothing to say yet and an
   * ask_assistant step with no assistant. Both are accepted here and named
   * to the installer to choose (installSharedWorkflow's needsChoice); the
   * plan is saved switched off, and its next save is checked strictly.
   */
  installing?: boolean;
  /**
   * The draft templates a drafting answer carries (document_templates): a
   * create_document step's "draft-template:<key>" is accepted for these keys
   * only. In drafting mode with none given, any key is accepted; every save
   * path passes neither, so a plan still pointing at a template that hasn't
   * been created is refused (DRAFT_TEMPLATE_SENTENCE).
   */
  draftTemplateKeys?: ReadonlySet<string>;
}

export type ConditionOperator = "eq" | "ne" | "contains" | "starts_with" | "gt" | "lt" | "exists" | "always";
// "starts_with": the text, after any leading whitespace, begins with the
// value -- case-sensitive, text against text (compare_value). The verdict a
// model leads with: "contains ALERT" also matches "CLEAR -- no ALERT needed".
const CONDITION_OPERATORS: ConditionOperator[] = ["eq", "ne", "contains", "starts_with", "gt", "lt", "exists", "always"];

export interface StepCondition {
  // Dotted path into the running context, e.g. "inputs.status" or
  // "steps.fetch_invoice.output.overdue". Not needed for "always".
  field?: string;
  operator?: ConditionOperator;
  // Not needed for "exists"/"always".
  value?: unknown;
  // Compound AND rules: each condition must evaluate true
  and?: StepCondition[];
}

export interface WorkflowStep {
  id: string;
  type: string;
  name?: string;
  config?: Record<string, unknown>;
  // Step is skipped (recorded as "skipped", doesn't count as a failure) if
  // this evaluates false against the running context at execution time.
  condition?: StepCondition;
  retry_policy?: { max_attempts?: number; backoff_ms?: number; only_when_busy?: boolean };
  on_failure?: "halt" | "continue" | "fallback";
  // "Send again?" -- see REPEAT_CHOICES. Absent means "every_time".
  repeat?: StepRepeat;
}

/**
 * A step's "repeat", which makes its condition edge-triggered (the engine's
 * claim_hold, workflow_interpreter.py, and run.ts):
 *   "every_time"  -- the default and what an absent field means: runs on every run its condition holds;
 *   "until_clear" -- runs once when the condition starts holding, then waits until a run finds it false;
 *   "once_a_day"  -- at most once per calendar day in the run's time zone while the condition holds.
 * Only on a step with a real condition, at the top level or on a branch's
 * path; never on an approval, a loop, a set of rules, a choice of paths, the
 * step a loop or a rule carries, or a fallback step.
 */
export const REPEAT_CHOICES = ["every_time", "until_clear", "once_a_day"] as const;
export type StepRepeat = (typeof REPEAT_CHOICES)[number];

/** Whether a condition can ever be false: not missing, not empty, not "always", and an "and" only when one of its parts is a test (the engine's condition_has_test). */
export function conditionHasTest(condition: unknown): boolean {
  if (!condition || typeof condition !== "object" || Array.isArray(condition)) return false;
  const c = condition as Record<string, unknown>;
  if (Object.keys(c).length === 0) return false;
  if (Array.isArray(c.and)) return c.and.some(conditionHasTest);
  return typeof c.operator === "string" && c.operator !== "" && c.operator !== "always";
}

/**
 * The step a "<owner>_fallback" step falls back for, when its owner sits in
 * the SAME list (the engine's rule: run_steps looks for "<id>_fallback"
 * beside <id>), or null. One rule for the validator and the drawer.
 */
export function fallbackOwnerIn(stepId: string, listIds: Iterable<string>): string | null {
  if (!stepId.endsWith("_fallback")) return null;
  const owner = stepId.slice(0, -"_fallback".length);
  for (const id of listIds) if (id === owner) return owner;
  return null;
}

/** The step types "repeat" may go on: everything but an approval (skipping one would let the rest run unapproved) and the containers. */
export function mayRepeat(stepType: unknown): boolean {
  return typeof stepType === "string" && !["await_approval", "for_each", "route", "branch"].includes(stepType);
}

/**
 * Why a step's "repeat" can't be honoured, or null -- the engine's
 * repeat_problem, word for word, plus the two places the validator can see
 * and the engine meets later: a step a loop or a rule carries, and a
 * fallback step (which runs only when its owner fails).
 */
export function repeatProblem(step: Record<string, unknown>, where: { carried?: boolean; fallbackFor?: string | null } = {}): string | null {
  const repeat = step.repeat;
  if (repeat === undefined || repeat === null || repeat === "every_time") return null;
  if (typeof repeat !== "string" || !(REPEAT_CHOICES as readonly string[]).includes(repeat)) return '"repeat" must be "every_time", "until_clear" or "once_a_day".';
  if (where.carried) return "A step a loop or a rule carries can't use \"repeat\": the loop's own \"dedupe_key\" (Don't repeat for the same record) does that job, one record at a time.";
  if (where.fallbackFor) return `A fallback step runs only when "${where.fallbackFor}" fails, so "repeat" can't apply to it. Put it on "${where.fallbackFor}" instead.`;
  if (step.type === "await_approval") return "An approval can't be set to ask only once: skipping it would let the steps after it run without anyone approving them. Put \"repeat\" on the step that sends instead.";
  if (!mayRepeat(step.type)) return '"repeat" goes on the step that acts, not on a loop, a set of rules or a choice of paths. Put it on the step inside that sends.';
  if (!conditionHasTest(step.condition)) {
    return '"repeat" needs a condition to watch: "until_clear" sends again only after its condition stops holding, and "once_a_day" counts the days it holds. Give this step a condition, or set "repeat" to "every_time".';
  }
  return null;
}

/** The engine's REPEAT_SHARED_ID: "repeat" on a step whose id another step in the plan also uses (they would share one hold). */
export const REPEAT_SHARED_ID_SENTENCE =
  '"repeat" needs a step id of its own: another step in this Flow has the same id, and the two would share one memory of what was sent. Rename one of them.';

/**
 * A step set to "repeat" whose id appears anywhere else in the plan -- even
 * on another path of the same choice, which may otherwise share an id. The
 * hold is keyed by the id, so the two would share it. Checked after every
 * other "repeat" rule, the engine's order.
 */
function sharedRepeatIdProblem(steps: unknown): string | null {
  const places = stepPlaces(steps);
  const counts = new Map<string, number>();
  for (const place of places) counts.set(place.id, (counts.get(place.id) ?? 0) + 1);
  for (const place of places) {
    const repeat = (place.step as Record<string, unknown>).repeat;
    if (repeat !== undefined && repeat !== null && repeat !== "every_time" && (counts.get(place.id) ?? 0) > 1) {
      return `${place.where}: ${REPEAT_SHARED_ID_SENTENCE}`;
    }
  }
  return null;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  version: string;
  inputs?: Record<string, unknown>;
  steps: WorkflowStep[];
  outputs?: Record<string, unknown>;
}

// workflow_interpreter.py's templating engine only resolves plain dotted
// paths (its TEMPLATE_RE is `\{\{\s*([\w.]+)\s*\}\}`) -- no function calls,
// no expressions. An AI draft reaching for "the current date" without
// knowing that will sometimes invent something like
// "{{ date.now().toISOString() }}", which the real engine's regex simply
// doesn't match: the template passes through as a literal, uninterpolated
// string, and whatever step used it fails against garbage input with no
// hint the template itself was the problem (this exact failure mode is
// what motivated this check -- it silently produced a broken date-range
// query that only reproduced as a confusing downstream 404). Catching it
// here, structurally, feeds a specific and correctable error into the
// existing "retry once with the validation error" loop in
// workflows/generate/route.ts -- the fix is usually one retry away,
// pointing the model at "now"/"today_start"/"today_end" instead. The one
// deliberate widening beyond "plain dotted path": "now"/"today_start"/
// "today_end" may carry a trailing signed day offset ("today_start-1" for
// yesterday, "today_end+2" for two days out) -- workflow_interpreter.py's
// TIME_TOKEN_RE accepts exactly this same shape, kept in sync here.
const TEMPLATE_ATTEMPT_RE = /\{\{(.*?)\}\}/g;
const VALID_TEMPLATE_RE = /^([\w.]+|(now|today_start|today_end)(_date|_naive)?[+-]\d+)$/;

// The generic "templates are dotted paths" message was followed by advice
// about dates, whatever the actual mistake was. That is fine for a model
// reaching for date arithmetic and useless for one reaching for a filter --
// and the retry only gets this message, so irrelevant advice costs an entire
// attempt. Confirmed live: a draft that tried
// "{{ steps.x.output.items | filter(item => item.days_overdue > 30) }}" was
// told to use "today_start", produced the same expression again, and failed.
function adviceFor(inner: string): string {
  if (/\|/.test(inner) || /=>/.test(inner) || /\b(filter|map|where|select|slice|sort)\s*\(/i.test(inner)) {
    return `It looks like you are trying to narrow a list inside a template. You cannot. To send only some rows in a digest, put the condition in the send_email step's "digest" as "where": { "field": "days_overdue", "operator": "gt", "value": 30 }. That filters the rows the digest renders. To narrow a list for a whole branch of the Flow, add a separate "filter" step and reference ITS output. And inside a "route" rule, "{{ loop.item }}" is already just the one record that matched, so if you routed over aggregate groups, "{{ loop.item.items }}" is exactly that group's rows and needs no filtering at all.`;
  }
  if (/\b(date|now|time|today|day)\b/i.test(inner) || /[+\-*/]/.test(inner)) {
    return `For the current date/time, use "now", "today_start", or "today_end". These are provided by the engine at run time, and take an optional day offset like "today_start-1". For arithmetic on a record's own fields (an age in days, a total, a difference), use a "derive" step: templates have no maths.`;
  }
  return `Reference a value with a plain path, and do the work in a step: "derive" for arithmetic, "filter" to narrow a list, "aggregate" to total one.`;
}

function findInvalidTemplate(value: unknown, path: string): string | null {
  if (typeof value === "string") {
    for (const match of value.matchAll(TEMPLATE_ATTEMPT_RE)) {
      const inner = match[1].trim();
      if (!VALID_TEMPLATE_RE.test(inner)) {
        return `${path} contains an invalid template "{{ ${inner} }}" -- templates only support a plain dotted path (e.g. "inputs.foo", "steps.bar.output.baz"), never function calls or expressions. ${adviceFor(inner)}`;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = findInvalidTemplate(item, `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const found = findInvalidTemplate(item, `${path}.${key}`);
      if (found) return found;
    }
  }
  return null;
}

// A plain generic walk over `config` is too strict for three step types:
// - custom_script's "description" is plain-English spec text fed to a
//   separate code-generation step (custom-script.ts) -- it is NEVER
//   resolved by the interpreter's runtime templating, so "{{ }}" inside it
//   (e.g. explaining "use loop.index for the row number") is inert prose,
//   not a bug. Every other field in its config (args, any future field) is
//   still checked normally.
// - for_each's "step" holds a nested step object, not a templated value --
//   it needs the SAME step-aware treatment recursively (its own config may
//   itself be a custom_script needing the same "description" exemption),
//   not a blind generic walk that would happen to flag its "description"
//   correctly here by accident but for the wrong reason (treating it as
//   just another object key).
// - branch's "branches"/"default_steps" hold nested step LISTS (and each
//   branch entry's own "condition", not a templated value either) -- same
//   recursive treatment, one level per branch's steps.
function findInvalidTemplateInStepConfig(step: Record<string, unknown>, path: string): string | null {
  const config = step.config;
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  const c = config as Record<string, unknown>;

  if (step.type === "custom_script") {
    for (const [key, item] of Object.entries(c)) {
      if (key === "description") continue;
      const found = findInvalidTemplate(item, `${path}.${key}`);
      if (found) return found;
    }
    return null;
  }

  if (step.type === "for_each") {
    for (const [key, item] of Object.entries(c)) {
      if (key === "step") continue;
      const found = findInvalidTemplate(item, `${path}.${key}`);
      if (found) return found;
    }
    const subStep = c.step;
    if (subStep && typeof subStep === "object" && !Array.isArray(subStep)) {
      return findInvalidTemplateInStepConfig(subStep as Record<string, unknown>, `${path}.step`);
    }
    return null;
  }

  if (step.type === "route") {
    for (const [key, item] of Object.entries(c)) {
      if (key === "rules") continue;
      const found = findInvalidTemplate(item, `${path}.${key}`);
      if (found) return found;
    }
    const rules = Array.isArray(c.rules) ? c.rules : [];
    for (const [index, rule] of rules.entries()) {
      const r = (rule && typeof rule === "object" ? rule : {}) as Record<string, unknown>;
      if (r.step && typeof r.step === "object" && !Array.isArray(r.step)) {
        const found = findInvalidTemplateInStepConfig(r.step as Record<string, unknown>, `${path}.rules[${index}].step.config`);
        if (found) return found;
      }
    }
    return null;
  }

  if (step.type === "branch") {
    for (const [key, item] of Object.entries(c)) {
      if (key === "branches" || key === "default_steps") continue;
      const found = findInvalidTemplate(item, `${path}.${key}`);
      if (found) return found;
    }
    const branches = Array.isArray(c.branches) ? c.branches : [];
    for (const [index, branch] of branches.entries()) {
      if (!branch || typeof branch !== "object") continue;
      const b = branch as Record<string, unknown>;
      const nestedSteps = Array.isArray(b.steps) ? b.steps : [];
      for (const [stepIndex, nestedStep] of nestedSteps.entries()) {
        if (!nestedStep || typeof nestedStep !== "object") continue;
        const found = findInvalidTemplateInStepConfig(
          nestedStep as Record<string, unknown>,
          `${path}.branches[${index}].steps[${stepIndex}].config`,
        );
        if (found) return found;
      }
    }
    const defaultSteps = Array.isArray(c.default_steps) ? c.default_steps : [];
    for (const [stepIndex, nestedStep] of defaultSteps.entries()) {
      if (!nestedStep || typeof nestedStep !== "object") continue;
      const found = findInvalidTemplateInStepConfig(nestedStep as Record<string, unknown>, `${path}.default_steps[${stepIndex}].config`);
      if (found) return found;
    }
    return null;
  }

  return findInvalidTemplate(config, path);
}

// Each step type's driver in workflow_interpreter.py returns a fixed set of
// top-level keys under `output` (see STEP_DRIVERS/run_* there) --
// critically, nango_proxy/http_request always wrap the real API response
// under "body" (status/body, never the response's own fields bare at the
// top level). An AI draft chaining a later step off "the list of events"
// etc. will sometimes forget that wrapper, writing
// "steps.x.output.value" instead of the correct "steps.x.output.body.value"
// -- which the interpreter only catches at Test-run time, as a bare
// "'steps.x.output.value'" KeyError with no hint of what's wrong. Same
// principle as the invalid-{{ }}-template check above: catch this
// structurally, with a specific fix in the message, and feed it into the
// existing "retry once with the validation error" loop instead of a human
// ever seeing the raw exception.
/** What a "Read a website" step may do -- the data side of Browser Run. Mirrors BROWSER_ACTIONS in the engine. */
export const BROWSER_ACTIONS = ["read", "scrape", "links", "screenshot"] as const;
export const MAX_BROWSER_EXTRACT_CHARS = 1000;
export const MAX_BROWSER_SELECTORS = 10;

export const STEP_OUTPUT_KEYS: Record<string, string[]> = {
  // staged/staged_id/approval_id/state: a pipeline's write staged for approval (System Blocks v2, the Engine block).
  app_call: ["status", "body", "dry_run", "would_send", "simulated", "binding", "method", "result", "truncated", "staged", "staged_id", "approval_id", "state"],
  // for_each also has "limited" (a test-time cut), "batched" (a loop of writes sent as one call) and "would_batch" (a test's word on it).
  // simulated/method/path: a test's held-back write (C2).
  nango_proxy: ["status", "body", "dry_run", "would_send", "simulated", "method", "path"],
  http_request: ["status", "body", "dry_run", "would_send", "simulated", "method", "url"],
  browser_render: ["url", "format", "text", "truncated", "extracted", "items", "count", "image_url"],
  // items: [{title, url, source, published_at, summary, score}]; query: what the index was asked (null with no words).
  web_find: ["items", "count", "query"],
  // skipped/reason: send_when_empty: false on a quiet day; summary: the digest's counts; reply_to_skipped: a bad Reply-To dropped (C7).
  send_email: ["sent", "mailgun_id", "dry_run", "would_send", "skipped", "reason", "summary", "reply_to_skipped", "from", "recipients", "outside_recipients", "would_wait_for_approval", "approved", "note"],
  // data: the parsed object, only from a step with output: "json" (LLM_JSON_TYPE).
  llm_generate: ["text", "model", "data"],
  // note: a test's stand-in says why (code that reaches the internet); ran_in_test: a test ran the code with no internet.
  custom_script: ["result", "dry_run", "would_run", "note", "ran_in_test"],
  filter: ["items", "count"],
  // "count" too, only with "flatten" or "as_rows" (MAP_FLATTEN_OUTPUT_KEYS): the engine's plain map returns items alone.
  map: ["items"],
  group_by: ["groups"],
  count: ["count", "counts"],
  // failed/succeeded: on_item_failure "skip" (C3).
  for_each: ["items", "count", "failed", "succeeded", "limited", "batched", "would_batch"],
  branch: ["branch_taken", "ran"],
  derive: ["items", "count"],
  aggregate: ["groups", "count"],
  route: ["items", "count", "matched", "unmatched"],
  // Only ever present on the RESUMED half of a run -- the half that paused
  // stopped at this step and never produced an output at all. A later step
  // referencing it is reading the decision, which is exactly what it is for.
  await_approval: ["approved", "decided_by", "decided_at", "note"],
  sort: ["items", "count"],
  lookup: ["items", "count", "matched", "unmatched"],
  send_message: ["sent", "delivered", "dry_run", "would_send"],
  ask_assistant: ["reply", "data", "proposal", "started_run", "would_run", "dry_run"],
  // pdf_note: why there is no PDF; would_create: a test's stand-in.
  create_document: ["document_id", "url", "title", "app", "pdf_url", "pdf_note", "format", "rows", "dry_run", "would_create", "mode", "appended", "skipped_duplicates", "rows_total", "written", "columns_added", "note", "would_append"],
  // rows: [{<column>: "<text>"}]; text: what was read; found: false when the file had nothing asked for (note says why).
  read_file: ["rows", "text", "columns", "file_name", "file_type", "model", "found", "note", "cut", "dry_run", "simulated"],
};

/** A map step with "flatten": true or "as_rows" also returns how many items (rows) its list holds. */
export const MAP_FLATTEN_OUTPUT_KEYS = ["items", "count"];
/** The key collectStepTypes files a flattening map under, so its "count" is a known output and a plain map's isn't. */
const MAP_FLATTEN_TYPE = "map+flatten";
/** An llm_generate with output: "json" is filed under this, so "data" is a known output of it and of no plain one. */
const LLM_JSON_TYPE = "llm_generate+json";
export const LLM_OUTPUT_MODES = ["text", "json"] as const;

const STEP_OUTPUT_REF_RE = /\bsteps\.([A-Za-z0-9_]+)\.output(?:\.([A-Za-z0-9_]+))?\b/g;

// Same nesting rules as collectStepTypes, but keeping the whole step -- a
// digest check needs the SOURCE step's own config (an aggregate's measure
// names), not just its type.
function collectStepsById(steps: unknown, into: Map<string, Record<string, unknown>>): void {
  if (!Array.isArray(steps)) return;
  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const s = step as Record<string, unknown>;
    if (typeof s.id === "string") into.set(s.id, s);
    const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
    if (s.type === "for_each") collectStepsById([config.step], into);
    if (s.type === "route") {
      const rules = Array.isArray(config.rules) ? config.rules : [];
      collectStepsById(rules.map((rule) => (rule as { step?: unknown })?.step), into);
    }
    if (s.type === "branch") {
      const branches = Array.isArray(config.branches) ? config.branches : [];
      for (const branch of branches) {
        if (branch && typeof branch === "object") collectStepsById((branch as Record<string, unknown>).steps, into);
      }
      collectStepsById(config.default_steps, into);
    }
  }
}

function collectStepTypes(steps: unknown, into: Map<string, string>): void {
  if (!Array.isArray(steps)) return;
  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const s = step as Record<string, unknown>;
    const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : null;
    if (typeof s.id === "string" && typeof s.type === "string") {
      into.set(s.id, s.type === "map" && (config?.flatten === true || Array.isArray(config?.as_rows)) ? MAP_FLATTEN_TYPE : s.type === "llm_generate" && config?.output === "json" ? LLM_JSON_TYPE : s.type);
    }
    if (s.type === "for_each" && config) {
      collectStepTypes([config.step], into);
    }
    if (s.type === "route" && config) {
      const rules = Array.isArray(config.rules) ? config.rules : [];
      collectStepTypes(rules.map((rule) => (rule as { step?: unknown })?.step), into);
    }
    if (s.type === "branch" && config) {
      const branches = Array.isArray(config.branches) ? config.branches : [];
      for (const branch of branches) {
        if (branch && typeof branch === "object") {
          collectStepTypes((branch as Record<string, unknown>).steps, into);
        }
      }
      collectStepTypes(config.default_steps, into);
    }
  }
}

function findInvalidStepOutputRef(value: unknown, stepTypes: Map<string, string>): string | null {
  if (typeof value === "string") {
    for (const match of value.matchAll(STEP_OUTPUT_REF_RE)) {
      const [, stepId, key] = match;
      const stepType = stepTypes.get(stepId);
      if (!stepType) {
        return `references step "${stepId}" (as "steps.${stepId}.output..."), but no step with that id exists.`;
      }
      const knownKeys =
        stepType === MAP_FLATTEN_TYPE
          ? MAP_FLATTEN_OUTPUT_KEYS
          : stepType === LLM_JSON_TYPE
          ? STEP_OUTPUT_KEYS.llm_generate
          : stepType === "llm_generate"
          ? STEP_OUTPUT_KEYS.llm_generate.filter((k) => k !== "data")
          : STEP_OUTPUT_KEYS[stepType];
      if (knownKeys && key && !knownKeys.includes(key)) {
        const bodyHint =
          stepType === "nango_proxy" || stepType === "http_request"
            ? ` The actual API response is under "body". You likely want "steps.${stepId}.output.body.${key}".`
            : "";
        return `references "steps.${stepId}.output.${key}", but a "${stepType === MAP_FLATTEN_TYPE ? "map" : stepType === LLM_JSON_TYPE ? "llm_generate" : stepType}" step's output only ever has these top-level fields: ${knownKeys.map((k) => `"${k}"`).join(", ")}.${bodyHint}`;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findInvalidStepOutputRef(item, stepTypes);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) {
      const found = findInvalidStepOutputRef(item, stepTypes);
      if (found) return found;
    }
  }
  return null;
}

const INPUT_REF_RE = /\binputs\.([A-Za-z0-9_]+)/g;

// Catches the bug class behind "AI made a step reference
// '{{ inputs.start_date }}' but never added start_date to inputs.required".
// A reference that doesn't resolve fails the step that uses it at run time
// (resolve_path raises; the step's on_failure decides what happens next),
// so without this the mistake is found at 6am rather than when the plan is
// saved. Before that was true, it silently resolved to nothing: a "daily
// calendar" workflow that never declared start_date/end_date tested clean
// and returned NO DATA every run. Walks every string in the definition --
// step config values AND condition.field both matter, since
// "inputs.some_name" appears as a literal string in condition.field with no
// surrounding "{{ }}" -- looking for "inputs.<name>" and flags any name not
// declared in inputs.required.
function findUndeclaredInputRef(value: unknown, requiredInputs: Set<string>): string | null {
  if (typeof value === "string") {
    for (const match of value.matchAll(INPUT_REF_RE)) {
      const name = match[1];
      if (!requiredInputs.has(name)) {
        return `references "inputs.${name}", but "${name}" isn't listed in "inputs.required" -- it would silently resolve to nothing at runtime. Either add it to "inputs.required", or (for a date that should be automatic on every run) use "today_start"/"today_end" instead.`;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findUndeclaredInputRef(item, requiredInputs);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) {
      const found = findUndeclaredInputRef(item, requiredInputs);
      if (found) return found;
    }
  }
  return null;
}

// Shared by a step's own top-level "condition" and a branch entry's
// "condition" -- same shape, same rules ({field, operator, value}, field
// required unless operator is "always"), just anchored at a different path
// for the error message. undefined is valid in both places (an omitted
// condition means "always run"/"always matches", per evaluate_condition's
// own "if not condition: return True").
function validateCondition(condition: unknown, path: string): string | null {
  if (condition === undefined) return null;
  if (typeof condition !== "object" || condition === null) {
    return `${path} must be an object`;
  }
  const c = condition as Record<string, unknown>;
  if (Array.isArray(c.and)) {
    if (c.and.length === 0) return `${path}.and must not be empty`;
    for (let i = 0; i < c.and.length; i++) {
      const err = validateCondition(c.and[i], `${path}.and[${i}]`);
      if (err) return err;
    }
    return null;
  }
  if (!CONDITION_OPERATORS.includes(c.operator as ConditionOperator)) {
    return `${path}.operator must be one of ${CONDITION_OPERATORS.join(", ")}`;
  }
  if (c.operator !== "always" && typeof c.field !== "string") {
    return `${path}.field is required unless operator is "always"`;
  }
  return null;
}

// Recursive because "branch" steps hold nested step lists of their own
// (each branches[] entry's "steps", plus "default_steps") -- run through
// the SAME checks (id/type/on_failure/condition/templates) a top-level
// step gets, since workflow_interpreter.py's run_steps executes a
// branch's chosen path exactly like the top-level list (see run_steps'
// own docstring). Duplicate-id checking is scoped per list (a branch's
// steps and the top-level list are validated independently) -- the
// interpreter scopes "<id>_fallback" lookups the same way (see run_steps).
// The operations a "derive" field is allowed to name. Kept in step with
// run_derive in windmill/workflow_interpreter.py -- if you add one there,
// add it here.
const DERIVE_OPERATIONS = ["copy", "days_since", "days_until", "sum_of", "subtract"] as const;

/**
 * Catches a derive field that names no operation the engine knows.
 *
 * This is not pedantry about spelling. The engine is deliberately forgiving
 * at run time -- a field it cannot compute lands as null rather than failing
 * the step, so one malformed record cannot stop two hundred good ones. That
 * is right for bad DATA and wrong for a bad BLUEPRINT: an operation the
 * engine has never heard of produces null for EVERY record, and null loses
 * every comparison it is put in.
 *
 * Found exactly that way. A field written as "days_between" instead of
 * "days_since" made every invoice's age null, which made every customer's
 * worst-days-overdue null, which failed both "over 60 days" and "over 30
 * days" -- so a customer eighty days late got the gentle reminder and
 * nobody was escalated to. Nothing errored. The run went green.
 *
 * A blueprint is a thing a person reads and approves. It has to be checked
 * when it is written, not silently tolerated when it runs.
 */
function validateDeriveFields(step: Record<string, unknown>, path: string): string | null {
  if (step.type !== "derive") return null;
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
  const fields = config.fields;
  if (!Array.isArray(fields) || fields.length === 0) {
    return `${path}.fields must be a non-empty array -- a derive step with no fields computes nothing.`;
  }
  for (const [index, field] of fields.entries()) {
    const fPath = `${path}.fields[${index}]`;
    if (!field || typeof field !== "object" || Array.isArray(field)) {
      return `${fPath} must be an object`;
    }
    const f = field as Record<string, unknown>;
    if (typeof f.name !== "string" || !f.name.trim()) {
      return `${fPath}.name is required -- it is what later steps reference.`;
    }
    const used = DERIVE_OPERATIONS.filter((op) => op in f);
    if (used.length === 0) {
      return `${fPath} ("${f.name}") names no operation the engine knows. Use exactly one of: ${DERIVE_OPERATIONS.join(", ")}. Anything else computes null for every record, which then quietly loses every comparison it is used in.`;
    }
    if (used.length > 1) {
      return `${fPath} ("${f.name}") names more than one operation (${used.join(", ")}). Use exactly one per field.`;
    }
  }
  return null;
}

/**
 * Which field names a digest can filter or column on, when we can know them.
 *
 * A digest over an aggregate's groups sees group rows -- "key", "count",
 * "items", and whatever the aggregate's own measures were named. It does NOT
 * see the fields of the individual records, which live one level down inside
 * "items". Those two get confused constantly, because they describe the same
 * data at different heights.
 *
 * Confused live, and expensively: a digest over 12 customer groups filtered
 * on "days_overdue" -- a field that only exists on the invoices inside each
 * group. Every group was dropped, and an email went out saying "No overdue
 * invoices" over 283 real overdue invoices. Nothing failed. Nothing warned.
 *
 * Returns null when the source is something whose row shape we cannot know
 * (an API response, a custom script), because guessing there would produce
 * false accusations about correct workflows.
 */
function digestRowFields(itemsRef: string, stepsById: Map<string, Record<string, unknown>>): string[] | null {
  const match = /^\s*\{\{\s*steps\.([A-Za-z0-9_]+)\.output\.([A-Za-z0-9_]+)\s*\}\}\s*$/.exec(itemsRef);
  if (!match) return null;
  const step = stepsById.get(match[1]);
  if (!step) return null;
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};

  if (step.type === "aggregate" && match[2] === "groups") {
    const measures = Array.isArray(config.measures) ? config.measures : [];
    const names = measures
      .map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>).name : null))
      .filter((n): n is string => typeof n === "string" && n.trim().length > 0);
    // The grouped-by field's own name is on every group row too, next to the
    // generic "key" -- see run_aggregate. Nobody calls the customer "key".
    // A dotted group_by would land as a literal key with a dot in it, which
    // the engine then reads as two hops and misses -- so it keeps only "key".
    const groupBy = typeof config.group_by === "string" ? config.group_by.trim() : "";
    const groupedBy = groupBy && !groupBy.includes(".") ? [groupBy] : [];
    return ["key", "count", "items", ...groupedBy, ...names];
  }
  if (step.type === "derive" && match[2] === "items") {
    // A derive keeps everything the record already had and adds to it, so we
    // know the additions but not the originals -- which means we cannot say
    // a name is wrong. Only useful as "definitely present".
    return null;
  }
  return null;
}

/**
 * Catches a digest that filters or reports on a field its rows do not have.
 *
 * Only where the row shape is genuinely knowable -- see digestRowFields. A
 * check that cries wolf about correct workflows is worse than no check.
 */
function validateDigest(step: Record<string, unknown>, path: string, stepsById: Map<string, Record<string, unknown>>): string | null {
  if (step.type !== "send_email") return null;
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
  const digest = config.digest;
  if (!digest || typeof digest !== "object" || Array.isArray(digest)) return null;

  const d = digest as Record<string, unknown>;
  // "input" is the real key -- the same one filter/map/group_by/aggregate/
  // route use, and the one the drafting prompt asks for. "items" is accepted
  // because drafts written while this file and the interpreter disagreed
  // about the name are still saved in the database.
  const listRef = d.input ?? d.items;
  if (listRef === undefined) {
    return `${path}.digest has no "input", so nothing tells this email which list of records to put in its summary -- it would send a table with no rows in it. Set it to the list, e.g. "{{ steps.<id>.output.items }}".`;
  }

  const itemsRef = typeof listRef === "string" ? listRef : "";
  const available = digestRowFields(itemsRef, stepsById);
  if (!available) return null;

  const describe = `The summary in "${step.id}" is built from ${itemsRef.trim()}, where each row has: ${available.join(", ")}.`;

  const where = d.where;
  if (where && typeof where === "object" && !Array.isArray(where)) {
    const field = (where as Record<string, unknown>).field;
    const operator = (where as Record<string, unknown>).operator;
    if (typeof field === "string" && field && operator !== "always" && !available.includes(field.split(".")[0])) {
      return `${path}.digest.where.field is "${field}", which those rows don't have -- so every row would be dropped and the email would say there was nothing to report. ${describe}`;
    }
  }

  const fields = Array.isArray(d.fields) ? d.fields : [];
  for (const [index, entry] of fields.entries()) {
    if (!entry || typeof entry !== "object") continue;
    const fieldPath = (entry as Record<string, unknown>).path;
    if (typeof fieldPath === "string" && fieldPath && !available.includes(fieldPath.split(".")[0])) {
      return `${path}.digest.fields[${index}].path is "${fieldPath}", which those rows don't have, so that column would be blank in every row. ${describe}`;
    }
  }

  return null;
}

/**
 * How a digest column may be rendered. Mirrors CELL_FORMATS in the engine.
 *
 * A NAMED format, never a format string: "currency", not "$#,##0.00". The
 * blueprint has no expression language anywhere else and should not grow one
 * here -- a fixed vocabulary is what keeps this a thing a person in finance
 * can read and approve.
 */
export const DIGEST_FORMATS = ["currency", "number", "percent", "date", "datetime", "text"] as const;

/**
 * Catches a column asking to be rendered a way the engine has no name for.
 *
 * Without this it fails the way everything in this file exists to prevent: the
 * key is written, nothing reads it, the number renders raw, and the email
 * looks almost right. "1403899.05" where "$1,403,899.05" was asked for is
 * exactly the kind of nearly-correct that ships.
 */
function validateDigestFormats(step: Record<string, unknown>, path: string): string | null {
  if (step.type !== "send_email") return null;
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
  const digest = config.digest;
  if (!digest || typeof digest !== "object" || Array.isArray(digest)) return null;

  const fields = Array.isArray((digest as Record<string, unknown>).fields) ? ((digest as Record<string, unknown>).fields as unknown[]) : [];
  for (const [index, entry] of fields.entries()) {
    if (!entry || typeof entry !== "object") continue;
    const format = (entry as Record<string, unknown>).format;
    if (format === undefined || format === null) continue;
    if (typeof format !== "string" || !(DIGEST_FORMATS as readonly string[]).includes(format)) {
      return `${path}.digest.fields[${index}].format is ${JSON.stringify(format)}, which the engine has no name for -- the column would render raw. Use one of: ${DIGEST_FORMATS.join(", ")}.`;
    }
  }
  return null;
}

// Domains that mean "I had to put something here". A workflow drafted with
// one of these looks complete and fails the moment it is tested, with a
// provider error that says nothing about the real problem -- seen live as
// "401 Forbidden" from a POST to mail.example.com, which took a person
// several minutes to recognise as a placeholder rather than a broken login.
/**
 * Checks the parts of an email step that decide whether a real message can
 * physically be sent, before anyone finds out from a provider.
 *
 * A step now has two honest shapes. It either names a "sender_id" -- a
 * sending identity configured once, whose domain and from-address are filled
 * in on the way to the engine -- or it carries an explicit domain, which is
 * what workflows written before senders existed do. Saying nothing at all is
 * also fine: it falls back to the template's sender, then the account
 * default, and only fails if there is genuinely nothing to send as.
 *
 * What is NOT fine is a domain somebody made up, which is the specific thing
 * that put "your-verified-mailgun-domain.com" in front of a provider and got
 * back "401 Forbidden" -- a wording that reads like a broken credential and
 * sends people to look at the wrong thing entirely.
 */
function validateSendEmail(step: Record<string, unknown>, path: string): string | null {
  if (step.type !== "send_email") return null;
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};

  const domain = typeof config.domain === "string" ? config.domain.trim() : "";
  if (domain && looksLikePlaceholderDomain(domain)) {
    return `${path}.domain is "${domain}", which is a placeholder rather than a real sending domain. Don't put a domain here at all -- set up a sender under Templates once, and every email uses it.`;
  }

  // "from" is optional -- a sender supplies it -- but a "from" on a DIFFERENT
  // domain to the one sending is rejected by every provider worth using, and
  // that rejection reads like an auth failure.
  const from = typeof config.from === "string" ? config.from.trim() : "";
  if (from) {
    const address = from.includes("<") ? from.slice(from.lastIndexOf("<") + 1).replace(">", "").trim() : from;
    if (!isEmailAddress(address)) {
      return `${path}.from is "${from}", which isn't an email address.`;
    }
    if (domain) {
      const fromDomain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
      if (fromDomain !== domain.toLowerCase() && !fromDomain.endsWith(`.${domain.toLowerCase()}`)) {
        return `${path}.from is "${from}" but this step sends through "${domain}". A provider will refuse a from-address on a domain it doesn't send for, and the refusal looks like a login problem rather than a mismatch. Use an address at "${domain}", or send through the domain the address belongs to.`;
      }
    }
  }

  return null;
}

/** Every step type the engine will run. Kept as a Set for the membership test; the message above lists it. */
export const ALLOWED_STEP_TYPES: ReadonlySet<string> = new Set([
  "app_call",
  "nango_proxy",
  "llm_generate",
  "http_request",
  "browser_render",
  "web_find",
  "send_email",
  "custom_script",
  "filter",
  "map",
  "group_by",
  "count",
  "derive",
  "aggregate",
  "for_each",
  "route",
  "branch",
  "await_approval",
  "sort",
  "lookup",
  "send_message",
  "ask_assistant",
  "create_document",
  "read_file",
]);

/**
 * What the step a for_each or a route rule carries can't be. The engine runs
 * that step once per item through execute_step, whose drivers have no
 * for_each, route or branch (those run only from a list of steps), and whose
 * await_approval refuses: a loop's progress isn't recorded per item, so a
 * resume would repeat work. The drawer offers the rest (step-config-forms.tsx).
 */
export const STEPS_A_LOOP_CANNOT_CARRY: ReadonlySet<string> = new Set(["for_each", "route", "branch", "await_approval"]);

/** The sentence for a loop or a rule carrying one of the step types above (an approval has its own, in validateStepPaths). */
function carriedStepProblem(carried: Record<string, unknown>, path: string): string | null {
  const type = typeof carried.type === "string" ? carried.type : "";
  if (type === "await_approval" || !STEPS_A_LOOP_CANNOT_CARRY.has(type)) return null;
  const what = type === "for_each" ? "another loop" : type === "route" ? "a set of rules" : "a choice of paths";
  return `${path}: a "for each" loop or a rule runs one step per record, and that step can't be ${what}. Put it at the top level or in a branch's path instead.`;
}

/** Where AI-written scripts live in Windmill. The engine refuses any other path; so does this. */
/**
 * What a custom step's worker is called: "cs_" plus a random id, minted by
 * this app when it deploys the generated code (custom-script.ts). The engine
 * refuses any other shape, and the app refuses a worker it did not deploy
 * for this company.
 */
export const CUSTOM_SCRIPT_WORKER_RE = /^cs_[0-9a-z]{14}$/;

/**
 * A provider path the Nango proxy will keep inside the provider's API.
 *
 * Mirrors safe_proxy_path in workflow_interpreter.py, and safeProxyPath in
 * data-sources.ts. "/../connection/<id>" concatenated onto ".../proxy" is
 * Nango's own admin API, called with the instance secret key -- the raw
 * credential for every tenant. So: one leading slash, no traversal, no
 * encoded traversal, no scheme, no query (it belongs in "query"). A path
 * that is entirely a template is allowed -- the engine checks the resolved
 * value with the same rules.
 */
export function isSafeProxyPath(value: unknown): boolean {
  if (typeof value !== "string") return false;
  // A path that is entirely a template is allowed -- the engine checks the
  // resolved value with the same rule.
  if (/^\{\{\s*[\w.]+\s*\}\}$/.test(value.trim())) return true;
  return safeProxyPathShared(value) !== null;
}

/** The keys a {"$mime": {...}} email may carry; mirrors the engine's MIME_KEYS. */
export const MIME_KEYS: ReadonlySet<string> = new Set(["to", "cc", "bcc", "reply_to", "subject", "text", "html"]);

/**
 * "to" on an email step, or any address list inside a "$mime" message: one
 * to MAX_EMAIL_RECIPIENTS well-formed addresses, no line breaks. A "{{ }}"
 * reference is left to the engine, which checks the resolved value.
 */
function validateAddressList(value: unknown, path: string): string | null {
  const recipients = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
  if (!recipients || recipients.length === 0 || recipients.length > MAX_EMAIL_RECIPIENTS) {
    return `${path} must be an address, a comma-separated list of up to ${MAX_EMAIL_RECIPIENTS}, or a "{{ }}" reference to one.`;
  }
  for (const entry of recipients) {
    const raw = typeof entry === "string" ? entry.trim() : "";
    if (!raw) return `${path} has an empty address in it.`;
    if (/[\r\n]/.test(raw)) return `${path} has a line break in it.`;
    if (raw.includes("{{")) continue; // resolved and checked by the engine
    const address = raw.includes("<") ? raw.slice(raw.lastIndexOf("<") + 1).replace(">", "").trim() : raw;
    if (!isEmailAddress(address)) return `${path} contains "${raw}", which isn't an email address.`;
  }
  return null;
}

/**
 * An email written into a connected-app call's body as {"$mime": {...}} --
 * the shape Gmail's drafts and send endpoints want, encoded by the engine
 * (workflow_interpreter.py build_raw_email). Checked here with the same
 * rules the engine applies to the resolved values, so a plan that would be
 * refused at run time is refused when it is saved instead.
 */
function validateMimeValues(value: unknown, path: string): string | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const found = validateMimeValues(item, `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if ("$mime" in record) {
    if (Object.keys(record).length !== 1) return `${path}: "$mime" has to be the only key in its object -- the whole object becomes the encoded message.`;
    const spec = record.$mime;
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) return `${path}.$mime must be an object with "subject" and "text" (or "html").`;
    const m = spec as Record<string, unknown>;
    const unknown = Object.keys(m).filter((k) => !MIME_KEYS.has(k));
    if (unknown.length) return `${path}.$mime has fields the engine doesn't know: ${unknown.join(", ")}. Use: ${[...MIME_KEYS].join(", ")}.`;
    for (const key of ["to", "cc", "bcc", "reply_to"] as const) {
      if (m[key] === undefined || m[key] === null || m[key] === "") continue;
      const problem = validateAddressList(m[key], `${path}.$mime.${key}`);
      if (problem) return problem;
    }
    if (typeof m.subject !== "string" || !m.subject.trim()) return `${path}.$mime.subject is required -- the email's subject line.`;
    if (/[\r\n]/.test(m.subject)) return `${path}.$mime.subject has a line break in it.`;
    if (m.subject.length > 200) return `${path}.$mime.subject is ${m.subject.length} characters; a subject line is at most 200.`;
    const hasText = typeof m.text === "string" && m.text.trim().length > 0;
    const hasHtml = typeof m.html === "string" && m.html.trim().length > 0;
    if (!hasText && !hasHtml) return `${path}.$mime needs a "text" body (or "html") -- usually a "{{ steps.<id>.output.text }}" reference to what an llm_generate step wrote.`;
    return null;
  }
  for (const [key, item] of Object.entries(record)) {
    const found = validateMimeValues(item, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

/** The host suffixes the engine treats as local or internal (workflow_interpreter.py PRIVATE_HOST_SUFFIXES). */
const PRIVATE_HOST_SUFFIXES = [".internal", ".local", ".localhost", ".lan", ".home.arpa", ".corp", ".intranet"];

/** Whether a literal IP address (as a URL host writes it) is private, local or reserved -- the engine's address_is_public, for what can be judged without a lookup. */
function isPrivateLiteralAddress(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (!h.includes(":")) return false;
  // IPv6: loopback, unspecified, link-local, unique-local, site-local,
  // NAT64, and an IPv4 address carried inside one (::ffff:, 6to4).
  return h === "::1" || h === "::" || /^fe[89ab]/.test(h) || /^f[cd]/.test(h) || /^fe[c-f]/.test(h) || h.startsWith("64:ff9b:") || h.startsWith("::ffff:") || h.startsWith("2002:") || h.startsWith("ff");
}

/**
 * Why a literal http_request URL would be refused by the engine, as the end
 * of a sentence -- or null. Only what can be judged from the text: http(s),
 * no backslash, whitespace or control character (two URL parsers read those
 * differently, and the one that sends is not the one that checked), and not
 * a local, internal or literal private address. The engine still resolves
 * the name and refuses one that lands on a private address.
 */
export function literalUrlProblem(url: string): string | null {
  if (url.includes("{{")) return null;
  const text = url.trim();
  if (/[\s\\]/.test(text) || /[\x00-\x1f\x7f]/.test(text)) {
    return "has a backslash, a space or a control character in it. Write the address plainly, like https://example.com/path.";
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return "isn't a web address. Write it in full, like https://example.com/path.";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `has to start with https:// (or http://) -- "${parsed.protocol.replace(/:$/, "")}" addresses aren't called.`;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix)) || isPrivateLiteralAddress(host)) {
    return "points at a local, internal or private address, which a plan may never call. Use the public address of the service -- or a connected app, for one Autonome connects to.";
  }
  return null;
}

function validateStepPaths(step: Record<string, unknown>, path: string, options: ValidateOptions = {}): string | null {
  const config = step.config && typeof step.config === "object" ? (step.config as Record<string, unknown>) : {};
  // A connection is named by its id, a piece of text. Anything else (an
  // object, a list, a number) is nobody's connection and is refused rather
  // than handed on for something downstream to interpret.
  if (config.connection_id !== undefined && config.connection_id !== null && typeof config.connection_id !== "string") {
    return `${path}.connection_id has to be one connection, picked in the step's settings -- not ${Array.isArray(config.connection_id) ? "a list" : typeof config.connection_id === "object" ? "a set of values" : "a number"}. Open the step and pick the connected app again.`;
  }
  if (step.type === "app_call") {
    if (typeof config.binding !== "string" || !config.binding.trim()) {
      return `${path}.binding must name a connected app or gatekeeper binding (like "GMAIL" or "OUTLOOK").`;
    }
    if (typeof config.method !== "string" || !config.method.trim()) {
      return `${path}.method must name a gatekeeper method to call (like "searchMessages" or "send").`;
    }
    if (config.args !== undefined && config.args !== null && typeof config.args !== "object") {
      return `${path}.args must be a set of named values or a list of arguments.`;
    }
    // System Blocks v2 (the Engine block): a pipeline's write is staged for approval (host.ts appCall mirrors this).
    if (config.stage !== undefined && typeof config.stage !== "boolean") {
      return `${path}.stage must be true (the change waits for an owner's or admin's approval) or left out.`;
    }
  }
  if (step.type === "llm_generate" && config.output !== undefined && !(LLM_OUTPUT_MODES as readonly unknown[]).includes(config.output)) {
    return `${path}.output must be "text" (the default) or "json" (the AI sends back structured data your later steps can use).`;
  }
  if (step.type === "nango_proxy") {
    // A template in a path ("/v4/spreadsheets/{{ steps.find.output.body.files.0.id }}/values/A1:Z")
    // is checked by the engine on the RESOLVED value (rule 4); here the shape
    // around it is checked with each template stood in for by one safe segment.
    if (config.path !== undefined && !isSafeProxyPath(typeof config.path === "string" ? config.path.replace(/\{\{[^}]*\}\}/g, "x") : config.path)) {
      return `${path}.path has to be a plain provider path starting with "/" -- no "..", no "//", no "?" (put the query in "query"). It is sent to the connected app through the platform, and anything that climbs out of the app's own API is refused.`;
    }
    const mimeProblem = validateMimeValues(config.body, `${path}.body`);
    if (mimeProblem) return mimeProblem;
    // The engine's forward_headers refuses the same names at run time.
    if (config.headers && typeof config.headers === "object" && !Array.isArray(config.headers)) {
      for (const name of Object.keys(config.headers as Record<string, unknown>)) {
        const problem = proxyHeaderNameProblem(name);
        if (problem) return `${path}.headers: ${problem}`;
      }
    }
  }
  if (step.type === "http_request") {
    // A literal URL is held at save to the rules the engine's
    // assert_public_url applies at run time; a templated one is checked by
    // the engine on the resolved value, as every template is.
    const problem = typeof config.url === "string" ? literalUrlProblem(config.url) : null;
    if (problem) return `${path}.url ${problem}`;
  }
  if (step.type === "custom_script") {
    if (config.path !== undefined) {
      return `${path}.path isn't used any more -- custom code is named in "worker", and this app writes it from the step's description.`;
    }
    const describedOnly = config.worker === undefined && typeof config.description === "string" && config.description.trim().length > 0;
    if (options.drafting && describedOnly) {
      // The drafter's request for code, written and stored before the strict check.
    } else if (typeof config.worker !== "string" || !CUSTOM_SCRIPT_WORKER_RE.test(config.worker)) {
      return `${path}.worker must name a worker this app deployed for the step (it looks like "cs_" followed by 14 characters). Leave it out and describe the step; the code is written and deployed when the workflow is generated.`;
    }
  }
  if (step.type === "browser_render") {
    // The engine's run_browser_render refuses the same shapes (rule 4's "validator mirrors engine").
    if (typeof config.url !== "string" || !config.url.trim()) {
      return `${path}.url is required -- the address of the public page to read.`;
    }
    const action = config.action ?? "read";
    if (!(BROWSER_ACTIONS as readonly unknown[]).includes(action)) {
      return `${path}.action must be one of ${BROWSER_ACTIONS.join(", ")}: the page's text, parts of it by CSS selector, its links, or a picture of it.`;
    }
    if (action === "read") {
      if (config.format !== undefined && config.format !== "markdown" && config.format !== "html") {
        return `${path}.format must be "markdown" (text) or "html".`;
      }
      if (config.extract !== undefined && (typeof config.extract !== "string" || config.extract.length > MAX_BROWSER_EXTRACT_CHARS)) {
        return `${path}.extract says what to pull out of the page in a sentence or two -- at most ${MAX_BROWSER_EXTRACT_CHARS} characters.`;
      }
    }
    if (action === "scrape") {
      const selectors = config.selectors;
      if (!Array.isArray(selectors) || selectors.length === 0 || selectors.length > MAX_BROWSER_SELECTORS || !selectors.every((x) => typeof x === "string" && x.trim())) {
        return `${path}.selectors must list 1 to ${MAX_BROWSER_SELECTORS} CSS selectors, e.g. [".price", "table#results tr"].`;
      }
    }
  }
  if (step.type === "web_find") {
    // The engine's run_web_find refuses the same shapes (rule 4's "validator
    // mirrors engine"); a templated "text" is cut to the limit when resolved.
    if (config.text !== undefined && config.text !== null && typeof config.text !== "string") {
      return `${path}.text is the few words to find, as text -- or leave it out for the newest and most popular.`;
    }
    if (typeof config.text === "string" && !config.text.includes("{{") && config.text.length > WEB_FIND_MAX_TEXT_CHARS) {
      return `${path}.text is ${config.text.length} characters; a find is a few words, at most ${WEB_FIND_MAX_TEXT_CHARS}.`;
    }
    if (config.topics !== undefined) {
      const topics = config.topics;
      if (!Array.isArray(topics) || topics.length > WEB_FIND_MAX_TOPICS || !topics.every((t) => typeof t === "string" && (WEB_TOPICS as readonly string[]).includes(t)) || new Set(topics).size !== topics.length) {
        return `${path}.topics lists up to ${WEB_FIND_MAX_TOPICS} topics from: ${WEB_TOPICS.join(", ")}.`;
      }
    }
    if (config.since_days !== undefined && (typeof config.since_days !== "number" || !Number.isInteger(config.since_days) || config.since_days < 1 || config.since_days > WEB_FIND_MAX_DAYS)) {
      return `${path}.since_days is a whole number of days from 1 to ${WEB_FIND_MAX_DAYS} -- how far back to look.`;
    }
    if (config.limit !== undefined && (typeof config.limit !== "number" || !Number.isInteger(config.limit) || config.limit < 1 || config.limit > WEB_FIND_MAX_LIMIT)) {
      return `${path}.limit is a whole number from 1 to ${WEB_FIND_MAX_LIMIT} -- how many items to bring back.`;
    }
  }
  if (step.type === "create_document") {
    // The engine's runCreateDocument applies the same rules (document-step.ts,
    // one helper) to the resolved values; here a templated value is held to
    // whatever doesn't depend on what it resolves to.
    const problem = documentSourceProblem(config) ?? documentConfigProblem(config, options.installing ? "installing" : "saved", options.draftTemplateKeys ?? (options.drafting ? "any" : undefined));
    if (problem) return `${path}.${problem.field} ${problem.problem}`;
    if (typeof config.integration_id !== "string" || !config.integration_id.trim()) {
      const which = config.app === "microsoft" ? "OneDrive or SharePoint" : "Google Drive";
      return `${path}.integration_id is required -- which connected ${which} the document is made in. Pick it in the step's settings.`;
    }
  }
  if (step.type === "map" && config.flatten !== undefined && config.flatten !== null && typeof config.flatten !== "boolean") {
    // The engine's runMap reads only true: anything else is a mistake to say now.
    return `${path}.flatten is true or false -- true makes a list of lists (every loop item's rows) into one list.`;
  }
  if (step.type === "map") {
    // The engine's runMap applies the same rules (map-keep.ts, one helper).
    const keepProblem = mapKeepProblem(config);
    if (keepProblem) return `${path}.keep ${keepProblem}`;
    // ...and "as_rows" (map-rows.ts, one helper with the engine and the drawer).
    const rowsProblem = mapRowsProblem(config);
    if (rowsProblem) return `${path}.as_rows ${rowsProblem}`;
  }
  if (step.type === "read_file") {
    // The engine's runReadFile applies the same rules (read-file-step.ts, one
    // helper) to the resolved values; here a templated value is held to
    // whatever doesn't depend on what it resolves to.
    const problem = readFileSourceProblem(config) ?? readFileConfigProblem(config, options.installing ? "installing" : "saved");
    if (problem) return `${path}.${problem.field} ${problem.problem}`;
    if (typeof config.integration_id !== "string" || !config.integration_id.trim()) {
      const which = config.app === "microsoft" ? "OneDrive or SharePoint" : "Google Drive";
      return `${path}.integration_id is required -- which connected ${which} the file is read from. Pick it in the step's settings.`;
    }
  }
  if (step.type === "sort") {
    if (typeof config.by !== "string" || !config.by.trim()) {
      return `${path}.by must name the field to sort by (a path into each item, e.g. "days_overdue").`;
    }
    if (config.order !== undefined && config.order !== "asc" && config.order !== "desc") {
      return `${path}.order must be "asc" or "desc".`;
    }
    if (config.limit !== undefined && (typeof config.limit !== "number" || !Number.isInteger(config.limit) || config.limit < 1)) {
      return `${path}.limit must be a whole number of 1 or more -- how many to keep from the top.`;
    }
  }
  if (step.type === "lookup") {
    for (const key of ["on", "as"] as const) {
      if (typeof config[key] !== "string" || !(config[key] as string).trim()) {
        return `${path}.${key} is required -- "on" is the field on each item to match by, "as" the name the matching record is stored under.`;
      }
    }
    if ((config.as as string).includes(".")) {
      return `${path}.as must be a plain field name, not a path.`;
    }
    if (typeof config.from !== "string" || !/^\s*\{\{[^}]+\}\}\s*$/.test(config.from)) {
      return `${path}.from must be a "{{ }}" reference to the list to look up in (an earlier step's output).`;
    }
  }
  if (step.type === "send_message") {
    if (typeof config.text !== "string" || !config.text.trim()) {
      return `${path}.text is required -- what the message says.`;
    }
    if (config.text.length > 4000) {
      return `${path}.text is ${config.text.length} characters; a chat message may be at most 4000.`;
    }
  }
  if (step.type === "ask_assistant") {
    if (!(options.installing && config.agent_id === undefined) && (typeof config.agent_id !== "string" || !/^[a-z0-9_-]{1,60}$/i.test(config.agent_id.trim()))) {
      return `${path}.agent_id is required -- which of this company's assistants to ask. Pick one in the step's settings.`;
    }
    if (typeof config.instruction !== "string" || !config.instruction.trim()) {
      return `${path}.instruction is required -- what the assistant is being asked to do, in plain words.`;
    }
    if (config.instruction.length > 4000) {
      return `${path}.instruction is ${config.instruction.length} characters; the most an assistant can be asked in one step is 4000.`;
    }
    if (config.fields !== undefined) {
      if (!Array.isArray(config.fields) || config.fields.length > 20) {
        return `${path}.fields must be a list of at most 20 fields, each { "name", "description" }.`;
      }
      const seen = new Set<string>();
      for (const [i, f] of config.fields.entries()) {
        const field = f && typeof f === "object" ? (f as Record<string, unknown>) : {};
        if (typeof field.name !== "string" || !/^[a-z][a-z0-9_]{0,40}$/.test(field.name)) {
          return `${path}.fields[${i}].name must be a short lowercase name like "company_id" -- it becomes steps.<id>.output.data.<name>.`;
        }
        if (seen.has(field.name)) return `${path}.fields[${i}].name "${field.name}" is listed twice.`;
        seen.add(field.name);
        if (field.description !== undefined && typeof field.description !== "string") {
          return `${path}.fields[${i}].description must be a sentence saying what the value is.`;
        }
      }
    }
    if (config.act !== undefined && typeof config.act !== "boolean") {
      return `${path}.act must be true or false -- whether a plan the assistant proposes may actually run.`;
    }
  }
  if (step.type === "await_approval") {
    if (config.prompt !== undefined && typeof config.prompt !== "string") {
      return `${path}.prompt must be a sentence -- what the person deciding is looking at.`;
    }
    if (/\.config\.step\[\d+\]$|\.rules\[\d+\]\.step\[\d+\]$/.test(path.replace(/\.config$/, ""))) {
      return `${path.replace(/\.config$/, "")}: an approval can't sit inside a "for each" loop or a rule -- a loop's progress isn't recorded per item, so the run couldn't carry on from where it stopped. Put the approval before or after the loop.`;
    }
  }
  if (step.type === "send_email" && config.sender !== undefined) {
    // Autonome OS: an email through the Mail block (engine runSendEmailViaMail, lib/plan-email.ts). The host picks the
    // mailbox, so the step names no domain and no connection: either would be a mailbox the plan chose for itself.
    if (config.sender !== "company" && config.sender !== "owner") {
      return `${path}.sender is "company" (the company's email address) or "owner" (the plan owner's own mailbox).`;
    }
    for (const key of ["domain", "integration_id", "connection_id", "from", "sender_id"] as const) {
      if (config[key] !== undefined && config[key] !== null && config[key] !== "") {
        return `${path}.${key} can't be set on an email with a "sender": the sender decides which mailbox it goes out from. Take ${key} out.`;
      }
    }
    if (config.to === undefined || config.to === null || config.to === "") {
      return `${path}.to is required: who the email goes to (one address, or up to 20).`;
    }
  }
  if (step.type === "send_email" && config.to !== undefined) {
    const problem = validateAddressList(config.to, `${path}.to`);
    if (problem) return problem;
  }
  if (step.type === "send_email") {
    // Mirrors the engine (contract C7): Reply-To is sent only for one
    // well-formed, single-line address, so anything else is refused here
    // rather than quietly dropped from the email.
    if (config.reply_to !== undefined && config.reply_to !== null && config.reply_to !== "") {
      const replyTo = typeof config.reply_to === "string" ? config.reply_to.trim() : "";
      const address = replyTo.includes("<") ? replyTo.slice(replyTo.lastIndexOf("<") + 1).replace(">", "").trim() : replyTo;
      if (!replyTo || /[\r\n,;]/.test(replyTo) || (!replyTo.includes("{{") && !isEmailAddress(address))) {
        return `${path}.reply_to has to be one email address, like "accounts@yourcompany.com" -- where a customer's reply should go. Leave it empty to use the sender's own address.`;
      }
    }
    if (config.send_when_empty !== undefined && typeof config.send_when_empty !== "boolean") {
      return `${path}.send_when_empty must be true or false -- whether this email still goes out when there's nothing to report.`;
    }
    // Mirrors the engine (C7): an email with a blank subject, or a body with
    // nothing a reader would see, is refused when it runs. Refused here when
    // it is blank as WRITTEN -- a template fills both in, a summary table
    // fills the body, and a {{ }} value is only known at run time, so those
    // are left for the engine.
    const usesTemplate = typeof config.template_id === "string" && config.template_id.trim() !== "";
    if (!usesTemplate && !options.installing) {
      if (typeof config.subject === "string" && !config.subject.trim()) {
        return `${path}.subject is empty -- an email with no subject is refused when it runs. Write a subject, or pick a template.`;
      }
      const html = typeof config.html === "string" ? config.html : "";
      const hasDigest = Boolean(config.digest && typeof config.digest === "object");
      if (!hasDigest && !html.includes("{{") && !html.includes("[[digest]]") && !emailHtmlSaysSomething(html)) {
        return `${path}.html has nothing in it a reader would see -- an email with a blank body is refused when it runs. Write what the email should say, or pick a template.`;
      }
    }
  }
  if (step.type === "for_each" || step.type === "route") {
    const what = step.type === "for_each" ? "loop" : "set of rules";
    if (config.dedupe_window !== undefined && !(DEDUPE_WINDOWS as readonly unknown[]).includes(config.dedupe_window)) {
      return `${path}.dedupe_window must be "ever" (only ever once per record), "day" (once a day) or "week" (once a week) -- how long this ${what} remembers a record it has already handled.`;
    }
    // What a failed run does with the records this loop went through (loop-keys.ts): true keeps them as done, false
    // has the next run do them again; left out, a loop that only reads gives them back and one that writes keeps them.
    if (config.dedupe_keep_on_failure !== undefined && typeof config.dedupe_keep_on_failure !== "boolean") {
      return `${path}.dedupe_keep_on_failure must be true (keep the records this ${what} went through as done when the run fails later) or false (go through them again on the next run). Leave it out to let Autonome decide: records are gone through again when the ${what} only reads, and kept as done when it sends or changes something.`;
    }
  }
  // "Work on up to N at once" (loop-keys.ts loopParallel): a whole number 1..5, and never above 1 for custom code (a
  // request may have only four Dynamic Workers in flight).
  if (step.type === "for_each" && config.parallel !== undefined) {
    if (typeof config.parallel !== "number" || !Number.isInteger(config.parallel) || config.parallel < 1 || config.parallel > MAX_LOOP_PARALLEL) {
      return `${path}.parallel must be a whole number from 1 to ${MAX_LOOP_PARALLEL} -- how many records this loop works on at once.`;
    }
    const carried = config.step && typeof config.step === "object" ? (config.step as Record<string, unknown>).type : null;
    if (config.parallel > 1 && carried === "custom_script") {
      return `${path}.parallel must be 1 for a loop that runs custom code: only a few of those can run at once. Leave it at 1.`;
    }
  }
  if (step.type === "for_each" && config.on_item_failure !== undefined && !(ITEM_FAILURE_CHOICES as readonly unknown[]).includes(config.on_item_failure)) {
    return `${path}.on_item_failure must be "stop" (stop the whole loop at the record that failed) or "skip" (note that record and carry on with the rest).`;
  }
  if (step.type === "route" && config.dedupe_scope !== undefined && !(DEDUPE_SCOPES as readonly unknown[]).includes(config.dedupe_scope)) {
    return `${path}.dedupe_scope must be "step" (a record is handled once, whichever rule caught it) or "rule" (each rule counts separately, so a record can move up to the next rule and be handled again).`;
  }
  return null;
}

/**
 * Whether an email body has anything a reader would see: text once
 * comments, style/script blocks, tags and blank entities are gone, or a
 * picture. The engine's `email_has_content` (workflow_interpreter.py), line
 * for line.
 */
export function emailHtmlSaysSomething(html: string): boolean {
  let text = html.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/&(nbsp|#160|#xa0|zwnj|zwj|#8203);/gi, " ");
  return text.replace(/\s+/g, " ").trim() !== "" || /<img\b[^>]*\bsrc\s*=/i.test(html);
}

/** How long a loop or a set of rules remembers a record it has handled (contract C4). "ever" is what a plan without the key does. */
export const DEDUPE_WINDOWS = ["ever", "day", "week"] as const;
/** Whether a set of rules remembers a record once for the step, or once per rule (contract C4). "step" is what a plan without the key does. */
export const DEDUPE_SCOPES = ["step", "rule"] as const;
/** What a loop does when one record fails (contract C3). "stop" is what a plan without the key does. */
export const ITEM_FAILURE_CHOICES = ["stop", "skip"] as const;

/** The line on a step's card. Long enough for "Read the subject, sender and preview of each email from Gmail", short enough to stay one line. */
export const MAX_STEP_NAME_CHARS = 120;
/** The most tries and the longest wait between them a retry_policy may ask for (the engine holds old plans to the same). */
export const MAX_RETRY_ATTEMPTS = 6;
export const MAX_RETRY_BACKOFF_MS = 120_000;

/** A single email step may address this many people. A digest to a team is a handful; a hundred is a mailing list, and that is a different product. */
export const MAX_EMAIL_RECIPIENTS = 20;

function validateStepList(steps: unknown, pathPrefix: string, options: ValidateOptions = {}, carried = false): string | null {
  if (!Array.isArray(steps) || steps.length === 0) {
    return `${pathPrefix} must be a non-empty array`;
  }
  const seenIds = new Set<string>();
  const listIds = new Set(steps.map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>).id : undefined)).filter((id): id is string => typeof id === "string"));
  for (const [index, step] of steps.entries()) {
    const path = `${pathPrefix}[${index}]`;
    if (typeof step !== "object" || step === null) {
      return `${path} must be an object`;
    }
    const s = step as Record<string, unknown>;
    if (typeof s.id !== "string" || !s.id.trim()) {
      return `${path}.id is required`;
    }
    if (seenIds.has(s.id)) {
      return `${path}.id "${s.id}" is duplicated`;
    }
    seenIds.add(s.id);
    if (typeof s.type !== "string" || !s.type.trim()) {
      return `${path}.type is required`;
    }
    // The line on the step's card. Optional, because plans saved before it
    // was asked for have none; when present it is a short sentence, not a
    // paragraph and not an object the canvas would render as "[object]".
    if (s.name !== undefined && (typeof s.name !== "string" || s.name.length > MAX_STEP_NAME_CHARS)) {
      return `${path}.name must be one short line (up to ${MAX_STEP_NAME_CHARS} characters) saying the specific thing this step does.`;
    }
    // A closed list, mirroring the engine's STEP_DRIVERS plus the three the
    // engine handles itself. Anything else -- nango_sync (raw credentials),
    // windmill_flow (any flow in the workspace), a typo -- is refused here
    // rather than discovered at 6am.
    if (!ALLOWED_STEP_TYPES.has(s.type)) {
      return `${path}.type "${s.type}" isn't a step the engine runs. Use one of: ${[...ALLOWED_STEP_TYPES].join(", ")}.`;
    }
    const pathError = validateStepPaths(s, `${path}.config`, options);
    if (pathError) return pathError;
    if (s.on_failure !== undefined && !["halt", "continue", "fallback"].includes(s.on_failure as string)) {
      return `${path}.on_failure must be one of halt, continue, fallback`;
    }
    // A fallback is the step "<id>_fallback" in the SAME list (the engine
    // looks for it there). Without one, "run the fallback step" stops the
    // run exactly as "stop the run" would, so a plan asking for one it
    // doesn't have is refused while someone can still add it. A step a
    // loop or a rule carries has no list of its own to look in.
    if (s.on_failure === "fallback" && !carried && !listIds.has(`${s.id}_fallback`)) {
      return `${path}: "${s.id}" is set to run a fallback step if it fails, but there is no step called "${s.id}_fallback" beside it, so a failure would just stop the run. Add the fallback step (the step's "If this step fails" settings can add it), or choose "Stop the run" or "Carry on without it".`;
    }
    // The engine holds a retry to these too (src/engine/run.ts): a step a
    // loop carries waits inside the loop's durable unit, which has a time limit.
    if (s.retry_policy !== undefined && s.retry_policy !== null) {
      if (typeof s.retry_policy !== "object" || Array.isArray(s.retry_policy)) return `${path}.retry_policy is how often to try the step and how long to wait between tries, like { "max_attempts": 3, "backoff_ms": 2000 }.`;
      const rp = s.retry_policy as Record<string, unknown>;
      if (rp.max_attempts !== undefined && (typeof rp.max_attempts !== "number" || !Number.isInteger(rp.max_attempts) || rp.max_attempts < 1 || rp.max_attempts > MAX_RETRY_ATTEMPTS)) {
        return `${path}.retry_policy.max_attempts is a whole number of tries from 1 to ${MAX_RETRY_ATTEMPTS}.`;
      }
      if (rp.backoff_ms !== undefined && (typeof rp.backoff_ms !== "number" || !Number.isFinite(rp.backoff_ms) || rp.backoff_ms < 0 || rp.backoff_ms > MAX_RETRY_BACKOFF_MS)) {
        return `${path}.retry_policy.backoff_ms is the wait between tries in milliseconds, from 0 to ${MAX_RETRY_BACKOFF_MS} (two minutes).`;
      }
    }
    // "Only retry when the app says it's busy": the engine reads only true.
    if (s.retry_policy && typeof s.retry_policy === "object" && "only_when_busy" in (s.retry_policy as Record<string, unknown>)) {
      const busy = (s.retry_policy as Record<string, unknown>).only_when_busy;
      if (busy !== undefined && busy !== null && typeof busy !== "boolean") {
        return `${path}.retry_policy.only_when_busy is true or false -- true tries again only when the app says it's busy (too many requests), never after a timeout or an error, so a write is never sent twice.`;
      }
    }
    const conditionError = validateCondition(s.condition, `${path}.condition`);
    if (conditionError) return conditionError;
    // "Send again?": the engine refuses the same (repeat_problem); a step
    // named "<sibling>_fallback" only ever runs as that sibling's fallback.
    const fallbackFor = fallbackOwnerIn(s.id, listIds);
    const repeatError = repeatProblem(s, { carried, fallbackFor });
    if (repeatError) return `${path}.repeat: ${repeatError}`;

    const invalidTemplate = findInvalidTemplateInStepConfig(s, `${path}.config`);
    if (invalidTemplate) return invalidTemplate;

    const deriveError = validateDeriveFields(s, `${path}.config`);
    if (deriveError) return deriveError;

    if (s.type === "for_each") {
      const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
      if (typeof config.step !== "object" || config.step === null || Array.isArray(config.step)) {
        return `${path}.config.step is required -- the one step to run for each item`;
      }
      // The same rules as a top-level step: a real type, an id, a sane
      // on_failure -- and never an approval, a loop, rules or paths, which
      // the engine can't run once per item either.
      const carriedError = carriedStepProblem(config.step as Record<string, unknown>, `${path}.config.step`);
      if (carriedError) return carriedError;
      const nestedError = validateStepList([config.step], `${path}.config.step`, options, true);
      if (nestedError) return nestedError;
    }

    if (s.type === "route") {
      const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
      const rules = Array.isArray(config.rules) ? config.rules : [];
      if (rules.length === 0) {
        return `${path}.config.rules must have at least one rule`;
      }
      for (const [rIndex, rule] of rules.entries()) {
        const rPath = `${path}.config.rules[${rIndex}]`;
        if (typeof rule !== "object" || rule === null) {
          return `${rPath} must be an object`;
        }
        const r = rule as Record<string, unknown>;
        const whenError = validateCondition(r.when, `${rPath}.when`);
        if (whenError) return whenError;
        if (typeof r.step !== "object" || r.step === null || Array.isArray(r.step)) {
          return `${rPath}.step is required -- every rule has to say what actually happens when it matches`;
        }
        const carriedError = carriedStepProblem(r.step as Record<string, unknown>, `${rPath}.step`);
        if (carriedError) return carriedError;
        const nestedError = validateStepList([r.step], `${rPath}.step`, options, true);
        if (nestedError) return nestedError;
      }
    }

    if (s.type === "branch") {
      const config = s.config && typeof s.config === "object" ? (s.config as Record<string, unknown>) : {};
      const branches = Array.isArray(config.branches) ? config.branches : [];
      if (branches.length === 0 && config.default_steps === undefined) {
        return `${path}.config must have at least one entry in "branches" or a "default_steps"`;
      }
      for (const [bIndex, branch] of branches.entries()) {
        const bPath = `${path}.config.branches[${bIndex}]`;
        if (typeof branch !== "object" || branch === null) {
          return `${bPath} must be an object`;
        }
        const b = branch as Record<string, unknown>;
        const branchConditionError = validateCondition(b.condition, `${bPath}.condition`);
        if (branchConditionError) return branchConditionError;
        const nestedError = validateStepList(b.steps, `${bPath}.steps`, options);
        if (nestedError) return nestedError;
      }
      if (config.default_steps !== undefined) {
        const defaultError = validateStepList(config.default_steps, `${path}.config.default_steps`, options);
        if (defaultError) return defaultError;
      }
    }
  }
  return null;
}

/**
 * Repair what the blueprint itself settles, then check what is left.
 *
 * This is what every path that WRITES a definition should call. A digest
 * column pointed at "amount" over customer groups is not a question for a
 * person or a model: the aggregate step one line up says "total_owed" is the
 * sum of "amount", so the answer is written down already and only needed
 * reading. Rejecting that, and asking somebody to go and read it themselves,
 * is work the product should have done.
 *
 * Repairs first, validates second, and returns what it changed so the change
 * can be shown rather than slipped in. What it cannot prove, it does not
 * touch -- the validator then rejects it with a specific error, which is the
 * right outcome for anything genuinely ambiguous.
 *
 * validateWorkflowDefinition stays pure and is still the right call for
 * anything only inspecting a definition.
 */
export function repairAndValidateWorkflowDefinition(
  value: unknown,
  options: ValidateOptions = {},
): ({ ok: true; definition: WorkflowDefinition } | { ok: false; error: string }) & { repairs: DigestRepair[] } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...validateWorkflowDefinition(value, options), repairs: [] };
  }
  // Repairs edit in place, and callers hand us a definition they are about to
  // save -- so the edits should stick. Nothing here removes or adds a step.
  const repairs: DigestRepair[] = [...repairDigests(value), ...repairCarriedStepIds((value as { steps?: unknown }).steps)];
  return { ...validateWorkflowDefinition(value, options), repairs };
}

// The optional top-level `ui`: the form a person fills in before a gadget's plan runs (WO-13). The engine ignores it;
// the app reads it. Its keys must be the plan's own required inputs, so the form can never ask for a value no step reads.
export const UI_FIELD_TYPES = ["text", "textarea", "url", "number", "toggle", "select"] as const;
const UI_TOP_KEYS = new Set(["fields", "dryRunFirst"]);
const UI_FIELD_KEYS = new Set(["key", "label", "type", "required", "help", "options"]);
const UI_OPTION_KEYS = new Set(["value", "label"]);
export const MAX_UI_FIELDS = 20;

function uiRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function uiProblem(def: Record<string, unknown>): string | null {
  if (def.ui === undefined) return null;
  const ui = def.ui;
  if (!uiRecord(ui)) return 'ui must be an object with a "fields" list (and optionally "dryRunFirst").';
  const unknownTop = Object.keys(ui).filter((k) => !UI_TOP_KEYS.has(k));
  if (unknownTop.length) return `ui has settings the form doesn't know: ${unknownTop.join(", ")}. Use "fields" and "dryRunFirst".`;
  if (JSON.stringify(ui).includes("{{")) return "ui can't carry a {{ }} template: the form is shown exactly as written.";
  if (ui.dryRunFirst !== undefined && typeof ui.dryRunFirst !== "boolean") return "ui.dryRunFirst is true or false.";
  if (!Array.isArray(ui.fields)) return 'ui.fields is a list of the form\'s fields, even an empty one: "fields": [].';
  if (ui.fields.length > MAX_UI_FIELDS) return `ui has ${ui.fields.length} fields; a form can have at most ${MAX_UI_FIELDS}.`;

  const inputs = def.inputs && typeof def.inputs === "object" ? (def.inputs as Record<string, unknown>) : {};
  const declared = new Set<string>();
  for (const list of [inputs.required, inputs.optional]) {
    if (Array.isArray(list)) for (const name of list) if (typeof name === "string") declared.add(name);
  }
  const seen = new Set<string>();
  for (let i = 0; i < ui.fields.length; i += 1) {
    const at = `ui.fields[${i}]`;
    const field = ui.fields[i];
    if (!uiRecord(field)) return `${at} must be an object with key, label and type.`;
    const unknown = Object.keys(field).filter((k) => !UI_FIELD_KEYS.has(k));
    if (unknown.length) return `${at} has settings the form doesn't know: ${unknown.join(", ")}.`;
    if (typeof field.key !== "string" || !field.key) return `${at}.key is the input's name, as the plan's inputs name it.`;
    if (!declared.has(field.key)) return `${at}.key is "${field.key.slice(0, 60)}", which isn't one of the plan's inputs. Add it to "inputs.required" or remove the field.`;
    if (seen.has(field.key)) return `${at}.key "${field.key}" is on the form twice.`;
    seen.add(field.key);
    if (typeof field.label !== "string" || field.label.trim().length < 1 || field.label.length > 80) return `${at}.label is the words shown above the field, 1 to 80 characters.`;
    if (!(UI_FIELD_TYPES as readonly unknown[]).includes(field.type)) return `${at}.type must be one of: ${UI_FIELD_TYPES.join(", ")}.`;
    if (field.required !== undefined && typeof field.required !== "boolean") return `${at}.required is true or false.`;
    if (field.help !== undefined && (typeof field.help !== "string" || field.help.length > 200)) return `${at}.help is a sentence of at most 200 characters.`;
    if (field.type === "select") {
      const options = field.options;
      if (!Array.isArray(options) || options.length < 1 || options.length > 50) return `${at}.options must list between 1 and 50 choices for a select field.`;
      for (let j = 0; j < options.length; j += 1) {
        const option = options[j];
        if (!uiRecord(option)) return `${at}.options[${j}] must be an object with value and label.`;
        const badKey = Object.keys(option).filter((k) => !UI_OPTION_KEYS.has(k));
        if (badKey.length) return `${at}.options[${j}] has settings the form doesn't know: ${badKey.join(", ")}.`;
        for (const part of ["value", "label"] as const) {
          const text = option[part];
          if (typeof text !== "string" || text.length < 1 || text.length > 80) return `${at}.options[${j}].${part} is 1 to 80 characters.`;
        }
      }
    } else if (field.options !== undefined) {
      return `${at}.options is only for a select field.`;
    }
  }
  return null;
}

export function validateWorkflowDefinition(value: unknown, options: ValidateOptions = {}): { ok: true; definition: WorkflowDefinition } | { ok: false; error: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "definition must be a JSON object" };
  }
  const def = value as Record<string, unknown>;

  if (typeof def.id !== "string" || !def.id.trim()) {
    return { ok: false, error: "definition.id is required" };
  }
  if (typeof def.name !== "string" || !def.name.trim()) {
    return { ok: false, error: "definition.name is required" };
  }
  if (typeof def.version !== "string" || !def.version.trim()) {
    return { ok: false, error: "definition.version is required" };
  }

  // One id per step across the whole plan, nested lists included (C5):
  // checked before anything else so the sentence names both places.
  const duplicateId = duplicateStepIdProblem(def.steps);
  if (duplicateId) {
    return { ok: false, error: duplicateId };
  }

  const stepListError = validateStepList(def.steps, "steps", options);
  if (stepListError) {
    return { ok: false, error: stepListError };
  }
  const sharedRepeatId = sharedRepeatIdProblem(def.steps);
  if (sharedRepeatId) {
    return { ok: false, error: sharedRepeatId };
  }

  if (def.outputs !== undefined) {
    const invalidOutputTemplate = findInvalidTemplate(def.outputs, "outputs");
    if (invalidOutputTemplate) {
      return { ok: false, error: invalidOutputTemplate };
    }
  }

  const stepTypes = new Map<string, string>();
  // A step can only read the trigger's data and the results of steps before
  // it. The engine has always worked that way; until now the validator only
  // checked a referenced step EXISTED, so a blueprint could point down the
  // page, save cleanly, and resolve to a blank in a real email.
  const forwardReference = findForwardReference(def.steps);
  if (forwardReference) {
    return { ok: false, error: forwardReference };
  }

  collectStepTypes(def.steps, stepTypes);

  // Needs every step, including the ones nested inside a route rule or a
  // branch, because that is exactly where a digest tends to live.
  const stepsById = new Map<string, Record<string, unknown>>();
  collectStepsById(def.steps, stepsById);
  for (const [id, step] of stepsById) {
    const digestError = validateDigest(step, `step "${id}".config`, stepsById);
    if (digestError) {
      return { ok: false, error: digestError };
    }
    const formatError = validateDigestFormats(step, `step "${id}".config`);
    if (formatError) {
      return { ok: false, error: formatError };
    }
    const emailError = validateSendEmail(step, `step "${id}".config`);
    if (emailError) {
      return { ok: false, error: emailError };
    }
  }
  const invalidOutputRef = findInvalidStepOutputRef({ steps: def.steps, outputs: def.outputs }, stepTypes);
  if (invalidOutputRef) {
    return { ok: false, error: `Workflow ${invalidOutputRef}` };
  }
  // Rule 5: a field that picks a file in somebody's Drive must trace back to
  // the plan's author or a connected app's read -- never to the run's inputs
  // through a loop or a list step (file-provenance.ts; the engine checks the same).
  const untraced = fileSourceProblems(def)[0];
  if (untraced) {
    return { ok: false, error: `${untraced.path} ${untraced.problem}` };
  }

  const requiredInputs = new Set<string>();
  if (def.inputs && typeof def.inputs === "object") {
    const required = (def.inputs as Record<string, unknown>).required;
    if (Array.isArray(required)) {
      for (const name of required) {
        if (typeof name === "string") requiredInputs.add(name);
      }
    }
  }
  const undeclaredInputRef = findUndeclaredInputRef({ steps: def.steps, outputs: def.outputs }, requiredInputs);
  if (undeclaredInputRef) {
    return { ok: false, error: `Workflow ${undeclaredInputRef}` };
  }

  const uiError = uiProblem(def);
  if (uiError) {
    return { ok: false, error: `Workflow ${uiError}` };
  }

  return { ok: true, definition: def as unknown as WorkflowDefinition };
}
