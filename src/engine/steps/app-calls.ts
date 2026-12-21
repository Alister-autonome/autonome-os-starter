/**
 * The steps the app answers: llm_generate, browser_render, send_message,
 * ask_assistant, custom_script. In Python each was a POST to
 * /api/engine/workflows/<id>/<thing> with the one service token every tenant
 * shares; here each is a host method (host.ts) that becomes a direct call.
 * The engine holds no model credential, no Cloudflare credential, no bot
 * credential -- the app does, and CLAUDE.md rules 3 and 7 keep it there.
 */
import { StepError, isHTTPError } from "../errors";
import { ValueError, collapseWhitespace, isDict, pyFloat, pyGet, pyInt, pyLen, pySlice, pyRepr, pyStr, pyStrip, pyTruthy } from "../py";
import { CUSTOM_SCRIPT_WORKER_RE } from "../safety";
import { NOT_READ_IN_TEST_NOTE, containsPlaceholder, redactUrls } from "../templates";
import { get, type DriverContext } from "./common";

/** llm_generate -- config: {prompt, system_prompt?, max_tokens?}. The platform picks the model; a "model" in the config is ignored. No side effects, so it runs in a test too. */
export async function runLlmGenerate(config: unknown, ctx: DriverContext): Promise<unknown> {
  const prompt = get(config, "prompt");
  if (typeof prompt !== "string" || !pyStrip(prompt)) throw new ValueError("llm_generate needs a prompt");
  const mode = get(config, "output", "text");
  if (mode !== "text" && mode !== "json") {
    throw new ValueError(`llm_generate's "output" must be "text" or "json", got ${pyRepr(mode)}`);
  }
  const payload: { workflowId: string; prompt: string; system_prompt?: string; max_tokens?: number; json?: boolean } = { workflowId: ctx.workflowId, prompt };
  if (pyTruthy(get(config, "system_prompt"))) payload.system_prompt = pyStr(get(config, "system_prompt"));
  if (pyTruthy(get(config, "max_tokens"))) payload.max_tokens = pyInt(get(config, "max_tokens"));
  if (mode === "json") payload.json = true;
  const body = await ctx.host.llm(payload, ctx.site);
  const text = pyGet(body, "text", "");
  const out: Record<string, unknown> = { text, model: pyGet(body, "model") };
  if (mode === "json") out.data = parseStructuredAnswer(text);
  return out;
}

export const STRUCTURED_ANSWER_SENTENCE =
  "The AI step was asked for structured data and didn't send any back. Try again, or make the instructions clearer.";
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** A model's JSON answer: one surrounding ``` fence allowed, a plain object required, nothing in it that reaches a prototype. Its words never reach the error. */
export function parseStructuredAnswer(text: unknown): Record<string, unknown> {
  let t = typeof text === "string" ? text.trim() : "";
  const fenced = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(t);
  if (fenced) t = fenced[1].trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(t, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) throw new Error("forbidden key");
      return value;
    });
  } catch {
    throw new ValueError(STRUCTURED_ANSWER_SENTENCE);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new ValueError(STRUCTURED_ANSWER_SENTENCE);
  return parsed as Record<string, unknown>;
}

export const BROWSER_ACTIONS = ["read", "scrape", "links", "screenshot"] as const;
/** What a step may ask to be pulled out of a page: the instruction, not a prompt with a document pasted into it. */
export const MAX_BROWSER_EXTRACT_CHARS = 1000;
export const MAX_BROWSER_SELECTORS = 10;

/**
 * browser_render -- reads a public website; nothing here clicks, types or
 * logs in. "read" (markdown or html, optional "extract"), "scrape" (up to
 * ten CSS selectors), "links", "screenshot". Answered by the app through its
 * Browser Run binding. No side effects on the site, so it runs in a test.
 */
export async function runBrowserRender(config: unknown, ctx: DriverContext): Promise<unknown> {
  const url = get(config, "url");
  const action = get(config, "action", "read");
  // A test, and the page's address needs a value from a step the test held back: not read, and its output is a stand-in.
  if (ctx.dryRun && containsPlaceholder(url)) return { url, action, simulated: true, dry_run: true, note: NOT_READ_IN_TEST_NOTE };
  if (!(BROWSER_ACTIONS as readonly unknown[]).includes(action)) {
    throw new ValueError(`browser_render's "action" must be one of ${BROWSER_ACTIONS.join(", ")}, got ${pyRepr(action)}`);
  }
  if (typeof url !== "string" || !pyStrip(url)) throw new ValueError("browser_render needs a url");
  const payload: Record<string, unknown> = { url: pyStrip(url), action };
  if (action === "read") {
    const fmt = get(config, "format", "markdown");
    if (fmt !== "markdown" && fmt !== "html") throw new ValueError(`browser_render's "format" must be "markdown" or "html", got ${pyRepr(fmt)}`);
    payload.format = fmt;
    const extract = get(config, "extract");
    if (extract !== null && (typeof extract !== "string" || pyLen(extract) > MAX_BROWSER_EXTRACT_CHARS)) {
      throw new ValueError(`browser_render's "extract" must be text of at most ${MAX_BROWSER_EXTRACT_CHARS} characters`);
    }
    if (typeof extract === "string" && pyStrip(extract)) payload.extract = pyStrip(extract);
  } else if (action === "scrape") {
    const selectors = get(config, "selectors");
    if (
      !Array.isArray(selectors) ||
      !selectors.length ||
      selectors.length > MAX_BROWSER_SELECTORS ||
      !selectors.every((x) => typeof x === "string" && pyStrip(x))
    ) {
      throw new ValueError(`browser_render's "scrape" needs "selectors": a list of 1 to ${MAX_BROWSER_SELECTORS} CSS selectors`);
    }
    payload.selectors = selectors.map((x) => pyStrip(x as string));
  } else if (action === "links") {
    payload.internal_only = pyTruthy(get(config, "internal_only"));
  }
  let body: unknown;
  try {
    body = await ctx.host.browser({ workflowId: ctx.workflowId, ...payload }, ctx.site);
  } catch (err) {
    // 422 is the app saying the page was reached but can't be used: the
    // site turned the browser away, or the page doesn't have what "extract"
    // asks for. Its sentence is written for the person running the plan,
    // so it is the step's whole error.
    if (isHTTPError(err) && err.status === 422) {
      let reason: unknown = null;
      try {
        const parsed = JSON.parse(err.bodyText || "null");
        reason = isDict(parsed) ? parsed.error : null;
      } catch {
        reason = null;
      }
      if (typeof reason === "string" && pyStrip(reason)) throw new ValueError(pyStrip(reason));
    }
    throw err;
  }
  if (action === "read") {
    const out: Record<string, unknown> = { url: pyGet(body, "url", url), format: payload.format, text: pyGet(body, "text", ""), truncated: pyTruthy(pyGet(body, "truncated")) };
    if ("extract" in payload) out.extracted = pyGet(body, "extracted", "");
    return out;
  }
  if (action === "screenshot") return { url: pyGet(body, "url", url), image_url: pyGet(body, "image_url", "") };
  return { url: pyGet(body, "url", url), items: pyGet(body, "items", []), count: pyGet(body, "count", 0), truncated: pyTruthy(pyGet(body, "truncated")) };
}

/** The web index's topics and a find's limits -- the Python's WEB_FIND_TOPICS and friends; check:web-index holds them equal to the app's. */
export const WEB_FIND_TOPICS = ["developer", "programming", "open_source", "web", "ai", "research", "infrastructure", "startups", "tech_news", "knowledge"] as const;
export const WEB_FIND_MAX_TEXT_CHARS = 200;
export const WEB_FIND_MAX_TOPICS = 4;
export const WEB_FIND_MAX_DAYS = 30;
export const WEB_FIND_MAX_LIMIT = 25;

const wholeNumberIn = (value: unknown, low: number, high: number): boolean => typeof value === "number" && Number.isInteger(value) && value >= low && value <= high;

/**
 * web_find -- config: {text?, topics?, since_days?, limit?}. Recent items
 * from Autonome's own index of public sources, answered by the app (one
 * full-text query, no model, no credit). Read-only and public, so a test
 * run finds for real. Each item names its source; its text is data.
 */
export async function runWebFind(config: unknown, ctx: DriverContext): Promise<unknown> {
  let text = get(config, "text");
  if (text === null) text = "";
  if (typeof text !== "string") throw new ValueError('web_find\'s "text" must be text -- a few words to find');
  let topics = get(config, "topics");
  if (topics === null) topics = [];
  if (!Array.isArray(topics) || topics.length > WEB_FIND_MAX_TOPICS || !topics.every((t) => typeof t === "string" && (WEB_FIND_TOPICS as readonly string[]).includes(t))) {
    throw new ValueError(`web_find's "topics" lists up to ${WEB_FIND_MAX_TOPICS} of: ${WEB_FIND_TOPICS.join(", ")}`);
  }
  const sinceDays = get(config, "since_days", 7);
  if (!wholeNumberIn(sinceDays, 1, WEB_FIND_MAX_DAYS)) throw new ValueError(`web_find's "since_days" must be a whole number from 1 to ${WEB_FIND_MAX_DAYS}`);
  const limit = get(config, "limit", 10);
  if (!wholeNumberIn(limit, 1, WEB_FIND_MAX_LIMIT)) throw new ValueError(`web_find's "limit" must be a whole number from 1 to ${WEB_FIND_MAX_LIMIT}`);
  const payload = { text: pySlice(pyStrip(text), 0, WEB_FIND_MAX_TEXT_CHARS), topics: topics as string[], since_days: sinceDays as number, limit: limit as number };
  let body: unknown;
  try {
    body = await ctx.host.webFind({ workflowId: ctx.workflowId, ...payload }, ctx.site);
  } catch (err) {
    // 422 is the app saying the index couldn't be asked just now, 429 that
    // this company has asked too often this minute; either sentence is the
    // step's whole error.
    if (isHTTPError(err) && (err.status === 422 || err.status === 429)) {
      let reason: unknown = null;
      try {
        const parsed = JSON.parse(err.bodyText || "null");
        reason = isDict(parsed) ? parsed.error : null;
      } catch {
        reason = null;
      }
      if (typeof reason === "string" && pyStrip(reason)) throw new ValueError(pyStrip(reason));
    }
    throw err;
  }
  const items = pyGet(body, "items");
  const list = Array.isArray(items) ? items : [];
  return { items: list, count: list.length, query: pyGet(body, "query") };
}

/**
 * send_message -- config: {text, title?}. Posted by the app through the bot
 * that posts approvals, as PLAIN TEXT to the company's paired chats (never a
 * card with buttons). A dry run reports what it would say and sends nothing.
 */
export async function runSendMessage(config: unknown, ctx: DriverContext): Promise<unknown> {
  const text = get(config, "text");
  if (typeof text !== "string" || !pyStrip(text)) throw new ValueError("send_message needs text to send");
  const length = pyLen(text);
  if (length > 4000) throw new ValueError(`send_message: the text is ${length} characters; a chat message may be at most 4000`);
  const title = get(config, "title");
  const payload: { text: string; title?: string } = { text };
  if (typeof title === "string" && pyStrip(title)) payload.title = pySlice(pyStrip(title), 0, 200);
  if (ctx.dryRun) return { sent: false, delivered: 0, dry_run: true, would_send: payload };
  const body = await ctx.host.message({ workflowId: ctx.workflowId, ...payload }, ctx.site);
  return { sent: true, delivered: pyInt(pyGet(body, "delivered", 0)), dry_run: false };
}

/**
 * ask_assistant -- config: {agent_id, instruction, fields?, act?}. The app
 * runs the assistant's ordinary turn (its brief, its live reads, its limits,
 * the company's credit) and returns the reply, the fields filled, whatever
 * it proposed and -- only with "act" on a plan it was granted -- the plan it
 * started. A dry run still asks; the app starts nothing.
 */
export async function runAskAssistant(config: unknown, ctx: DriverContext): Promise<unknown> {
  const agentId = get(config, "agent_id");
  if (typeof agentId !== "string" || !pyStrip(agentId)) throw new ValueError("ask_assistant needs an agent_id -- which assistant to ask");
  const instruction = get(config, "instruction");
  if (typeof instruction !== "string" || !pyStrip(instruction)) throw new ValueError("ask_assistant needs an instruction -- what the assistant is being asked to do");
  const length = pyLen(instruction);
  if (length > 4000) throw new ValueError(`ask_assistant: the instruction is ${length} characters; the most is 4000`);
  const fields: { name: string; description: string }[] = [];
  const rawFields = pyTruthy(get(config, "fields")) ? get(config, "fields") : [];
  if (!Array.isArray(rawFields) || rawFields.length > 20) throw new ValueError("ask_assistant: fields must be a list of at most 20 {name, description}");
  for (const item of rawFields) {
    if (!isDict(item) || typeof item.name !== "string" || !pyStrip(item.name)) throw new ValueError("ask_assistant: every field needs a name");
    fields.push({ name: pyStrip(item.name), description: pySlice(pyStr(pyTruthy(item.description) ? item.description : ""), 0, 200) });
  }
  const body = await ctx.host.assistant(
    { workflowId: ctx.workflowId, agent_id: pyStrip(agentId), instruction, fields, act: pyTruthy(get(config, "act")), dry_run: ctx.dryRun },
    ctx.site,
  );
  const rawData = pyGet(body, "data");
  const data: Record<string, unknown> = isDict(rawData) ? rawData : {};
  // Every named field is present, so a later template never fails on a
  // missing key: null is the honest "it could not find one".
  for (const field of fields) if (!(field.name in data)) data[field.name] = null;
  return {
    reply: pyStr(pyTruthy(pyGet(body, "reply")) ? pyGet(body, "reply") : ""),
    data,
    proposal: pyGet(body, "proposal"),
    started_run: pyGet(body, "started_run"),
    would_run: pyGet(body, "would_run"),
    dry_run: ctx.dryRun,
  };
}

/**
 * How a failure from a custom step's own {error} result starts. Its words are
 * the code's -- they can carry what a step read from somebody's own account --
 * so the app shows them only to whoever may see that step's output
 * (src/lib/reference-errors.ts hideCustomStepWords; held equal by
 * check:custom-code).
 */
export const CUSTOM_STEP_SAID_PREFIX = "The custom step couldn't do its job: ";

/** A test's stand-in for custom code that reaches the internet: a test runs code only with no network at all. */
export const CUSTOM_CODE_NEEDS_NETWORK_NOTE = "This code reaches the internet, so a test can't run it; it runs for real when the plan does.";

/**
 * custom_script -- config: {worker, args?}. AI-written code this app stored
 * for the company; the app runs it in an isolate with no bindings, no
 * environment and no credential, and `args` arrives as main()'s `inputs`.
 *
 * In a TEST it runs too (2026.10.05.7), but with NO network at all, so a
 * test can send nothing anywhere: later steps then work on its real result.
 * Code that reaches for the internet isn't run in a test; it is a stand-in
 * (`dry_run`, `would_run`, CUSTOM_CODE_NEEDS_NETWORK_NOTE, no `result`, so
 * a reference into it reads as the test placeholder), as before.
 *
 * A result whose only field is a text "error" ({error: "..."}, how earlier
 * code reported a job it couldn't do) fails the step with that sentence:
 * returned as a success, it hid the reason until a later step failed.
 */
export async function runCustomScript(config: unknown, ctx: DriverContext): Promise<unknown> {
  const worker = get(config, "worker");
  const args = get(config, "args", {});
  if (typeof worker !== "string" || !CUSTOM_SCRIPT_WORKER_RE.test(worker)) {
    throw new ValueError(`custom_script must name a worker this app deployed (cs_ followed by 14 characters) -- this one names ${pyRepr(worker)}`);
  }
  if (get(config, "path") !== null) throw new ValueError("custom_script no longer runs a Windmill script by path -- regenerate the step so it names a worker");
  // A test whose args need a value from a step the test held back: nothing real to run it on.
  if (ctx.dryRun && containsPlaceholder(args)) return { dry_run: true, would_run: { worker, args }, note: NOT_READ_IN_TEST_NOTE };
  const timeout = get(config, "timeout_s", 60);
  const timeoutS = Math.min(pyFloat(pyTruthy(timeout) ? timeout : 60), 120);
  const answer = await ctx.host.customStep({ workflowId: ctx.workflowId, worker, args, timeoutS, dryRun: ctx.dryRun }, ctx.site);
  const body: Record<string, unknown> = isDict(answer.body) ? answer.body : {};
  if (ctx.dryRun && answer.status < 400 && body.needs_network === true) return { dry_run: true, would_run: { worker, args }, note: CUSTOM_CODE_NEEDS_NETWORK_NOTE };
  if (answer.status >= 400 || !pyTruthy(body.ok)) {
    const why = pyTruthy(body.error) ? pyStr(body.error) : `the app answered ${answer.status}`;
    throw new StepError(pyStr(get(config, "id", "custom_script")), `Custom step ${worker} failed: ${why}`);
  }
  const result = pyGet(body, "result");
  if (isDict(result) && Object.keys(result).length === 1 && typeof result.error === "string" && pyStrip(result.error)) {
    throw new ValueError(`${CUSTOM_STEP_SAID_PREFIX}${redactUrls(pySlice(collapseWhitespace(pyStrip(result.error)), 0, 300))}`);
  }
  return ctx.dryRun ? { result, ran_in_test: true } : { result };
}
