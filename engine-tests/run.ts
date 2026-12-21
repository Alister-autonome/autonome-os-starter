/**
 * Replays every recorded scenario through the engine and compares what it did, word for word: each call it made, its
 * outputs and its refusals. Each scenario then runs a second time through DurableHost (what a Cloudflare Workflow uses)
 * and is replayed, which must make no new call: "a retried run never sends twice".
 *
 *     pnpm test                                  # part of the normal tests
 *     RECORD=<name> pnpm test:engine             # re-record engine-tests/goldens/<name>/expected.json; read the diff
 *     VERBOSE=1 pnpm test:engine                 # with the engine's log lines
 *
 * scenarios/ are the original reference recordings and are never re-recorded. goldens/ were recorded from this engine.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { DurableHost, type StepApi, type StepConfig } from "../src/engine/durable";
import { HTTPError, TransportError, describeError, httpErrorMessage } from "../src/engine/errors";
import type { AppCallRequest, CallSite, EngineHost, HttpFetchRequest, HttpResult, NangoProxyRequest, SpillRef } from "../src/engine/host";
import { pyEq, pyJsonDumps, pyLen } from "../src/engine/py";
import { SCRIPT_VERSION, runEngine, type EngineResult } from "../src/engine/run";
import { WEB_FIND_UNAVAILABLE } from "../src/lib/web-topics";
import { toCsv } from "../src/lib/csv";
import { DocumentProblem, createDocumentThrough, type DocumentAnswer, type DocumentCall } from "../src/lib/document-create";

const here = dirname(fileURLToPath(import.meta.url));
const PYTHON_GOLDENS = join(here, "scenarios");
/** Goldens recorded from the TypeScript engine (behaviour the frozen Python doesn't have). */
const TS_GOLDENS = join(here, "goldens");
const SCENARIO_DIRS = [PYTHON_GOLDENS, TS_GOLDENS];
const RECORD = process.env.RECORD ?? null;
const VERBOSE = Boolean(process.env.VERBOSE);
const RED = "\x1b[31m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

// The values harness.py hands the engine through its fake Windmill. The TS
// engine never sees them -- the host holds them -- and the canary below
// proves none of them leaks anyway.
const VARIABLES = {
  engineBaseUrl: "https://engine.test",
  serviceToken: "test-service-token",
  nangoBaseUrl: "https://nango.test",
  nangoSecretKey: "test-nango-key",
};

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Call = Record<string, unknown>;

class UnmatchedCall extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnmatchedCall";
  }
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** Serves recorded responses and writes down what was asked for (harness.py Recorder). */
class Recorder {
  readonly calls: Call[] = [];
  private readonly used = new Set<number>();
  readonly dedupeSeen: Set<string>;
  /** Which run claimed each key, by the run's job id (migration 0076), so a failed run can give back its own. */
  readonly claimedBy = new Map<string, string>();
  /** Keys whose check or claim answers 503 (harness.py "dedupe_fail"); a release still works. */
  readonly dedupeFail: Set<string>;

  constructor(
    private readonly responses: Record<string, unknown>[],
    readonly workflowPayload: Record<string, unknown>,
    readonly definitionResponse: Record<string, unknown> | null,
    dedupeSeen: unknown[][] | undefined,
    dedupeFail: unknown[] | undefined = undefined,
    /** scenario.json "llm_answers": the texts llm calls are answered with, in order. */
    readonly llmAnswers: string[] = [],
  ) {
    this.dedupeSeen = new Set((dedupeSeen ?? []).map(([a, b]) => JSON.stringify([String(a), String(b)])));
    this.dedupeFail = new Set((dedupeFail ?? []).map(String));
  }

  /** First unused exact match wins, so page 1 then page 2 (or a retry) come back in order. */
  match(method: string, path: string): Record<string, unknown> | null {
    for (let i = 0; i < this.responses.length; i += 1) {
      const recorded = this.responses[i];
      const match = (recorded.match ?? {}) as Record<string, unknown>;
      if (String(match.method ?? "GET").toUpperCase() !== method) continue;
      if (match.path !== path) continue;
      if (this.used.has(i) && !recorded.repeatable) continue;
      this.used.add(i);
      return recorded;
    }
    return null;
  }
}

/** harness.py's FakeResponse, as the engine's HttpResult. */
function fakeResponse(status: number, body: unknown, method: string, pathAndQuery: string, headers?: unknown): HttpResult {
  // A recorded response may carry headers of its own (a 429's Retry-After).
  const extra = headers && typeof headers === "object" ? Object.fromEntries(Object.entries(headers as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), String(v)])) : {};
  return {
    status,
    headers: { "content-type": "application/json", ...extra },
    text: typeof body === "string" ? body : pyJsonDumps(body),
    json: clone(body) as Json,
    method,
    pathAndQuery,
  };
}

function nangoProxyHeaders(headers: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (headers && typeof headers === "object") {
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) if (k.toLowerCase().startsWith("nango-proxy-")) out[k] = v;
  }
  return out;
}

/** urlsplit(url).path */
function urlPath(url: string): string {
  const m = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/.exec(url);
  return m ? m[1] : url;
}

/** Answers the engine the way harness.py's patched `requests`, wmill and clock do. */
/** What the fake app finds: nothing for words that say so, otherwise two items, the same as harness.py's. */
function webFindAnswer(text: string): unknown {
  if (/nothing-matches/.test(String(text))) return { items: [], count: 0, query: '"nothing" OR "matches"' };
  return {
    items: [
      { title: "Show HN: A tiny developer site builder", url: "https://tinysite.example.com/", source: "Show HN", published_at: "2026-09-30T15:00:00.000Z", summary: "", score: 412 },
      { title: "Announcing Example 2.0", url: "https://lang.example.org/2026/09/30/example-2.0.html", source: "The Go Blog", published_at: "2026-09-30T12:00:00.000Z", summary: "The biggest release yet.", score: null },
    ],
    count: 2,
    query: '"developer" OR "site"',
  };
}

class GoldenHost implements EngineHost {
  private fakeMonotonic = 0;
  readonly logs: string[] = [];
  private readonly spilled = new Map<string, string>();

  constructor(
    private readonly recorder: Recorder,
    private readonly frozenNowMs: number,
    /** scenario.json "record_waits": every wait (a retry's backoff, a loop's pacing) is a recorded call, so a golden pins how long the engine waited. */
    private readonly recordWaits = false,
    /** This run's job id, as the production host keeps its instance id with each claim. */
    private readonly job = "harness-job",
    /** A golden recorded from the TypeScript engine: its report also pins what only this engine says (quiet). */
    private readonly tsGolden = false,
  ) {}

  /** Where the run said it had got to (run_progress): kept apart from the calls, which the Python's goldens pin. */
  readonly progressNotes: Record<string, unknown>[] = [];

  async progress(note: { stepId: string; stepName: string; done: number | null; of: number | null }): Promise<void> {
    this.progressNotes.push({ step_id: note.stepId, step_name: note.stepName, done: note.done, of: note.of });
  }

  now(): number {
    return this.frozenNowMs;
  }
  monotonic(): number {
    return this.fakeMonotonic;
  }
  async sleep(seconds: number, why?: string): Promise<void> {
    // Rate-limit pacing and backoff are real behaviour, exercised for real
    // -- the clock advances -- but nobody waits for it.
    this.fakeMonotonic += Math.max(seconds, 0);
    if (this.recordWaits) this.recorder.calls.push({ kind: "wait", why: why ?? null, seconds: Math.round(Math.max(seconds, 0) * 1000) / 1000 });
  }
  log(line: string): void {
    this.logs.push(line);
  }
  jobId(): string | null {
    return "harness-job";
  }
  platformHosts(): string[] {
    return [new URL(VARIABLES.nangoBaseUrl).hostname, new URL(VARIABLES.engineBaseUrl).hostname];
  }

  async loadWorkflow(req: { workflowId: string }): Promise<unknown> {
    const def = this.recorder.definitionResponse;
    if (def) {
      const status = Number(def.status ?? 200);
      this.recorder.calls.push({ kind: "definition", status });
      if (status >= 400) {
        const text = typeof def.body === "string" ? def.body : pyJsonDumps(def.body);
        throw new HTTPError(status, httpErrorMessage(status, "GET", `/api/engine/workflows/${req.workflowId}`, text), text);
      }
      return clone(def.body);
    }
    return clone(this.recorder.workflowPayload);
  }

  async appCall(req: AppCallRequest): Promise<unknown> {
    const isWrite = !/^(get|list|search|read|find)/i.test(req.method);
    if (req.dryRun && isWrite) {
      return {
        status: 200,
        simulated: true,
        binding: req.binding,
        method: req.method,
        dry_run: true,
        would_send: clone(req.args ?? {}),
      };
    }
    const path = `/app/${req.binding}/${req.method}`;
    this.recorder.calls.push({
      kind: "app_call",
      binding: req.binding,
      method: req.method,
      args: clone(req.args ?? {}),
    });
    // A Gatekeeper action's name ("readFileText") is matched as the recorded match's method is (upper case), as an HTTP verb is.
    const recorded = this.recorder.match(req.method.toUpperCase(), path);
    if (recorded) {
      return clone(recorded.body);
    }
    return { ok: true, method: req.method, binding: req.binding };
  }

  async nangoProxy(req: NangoProxyRequest): Promise<HttpResult> {
    // Everything else is a call at a real customer's system, and IS the thing under test.
    const path = `/proxy${req.path}`;
    this.recorder.calls.push({
      kind: "outbound",
      method: req.method,
      path,
      query: clone(req.query ?? null),
      headers: nangoProxyHeaders(req.headers),
      json: clone(req.body ?? null),
      form: clone(req.form ?? null),
    });
    // A Gatekeeper action's name ("readFileText") is matched as the recorded match's method is (upper case), as an HTTP verb is.
    const recorded = this.recorder.match(req.method.toUpperCase(), path);
    if (!recorded) throw new UnmatchedCall(`No recorded response for ${req.method} ${path}. Add one to responses.json, or re-record the scenario.`);
    // "transport": "Timeout" | "ConnectionError" -- no answer at all, the way a host reports a call that timed out or dropped.
    if (recorded.transport === "Timeout" || recorded.transport === "ConnectionError") {
      throw new TransportError(recorded.transport, recorded.transport === "Timeout" ? `The call to ${req.method} ${path} timed out` : `The connection dropped calling ${req.method} ${path}`);
    }
    return fakeResponse(Number(recorded.status ?? 200), recorded.body, req.method, path, recorded.headers);
  }

  async httpFetch(req: HttpFetchRequest): Promise<HttpResult> {
    const path = urlPath(req.url);
    this.recorder.calls.push({ kind: "outbound", method: req.method, path, query: null, headers: nangoProxyHeaders(req.headers), json: clone(req.body ?? null), form: null });
    // A Gatekeeper action's name ("readFileText") is matched as the recorded match's method is (upper case), as an HTTP verb is.
    const recorded = this.recorder.match(req.method.toUpperCase(), path);
    if (!recorded) throw new UnmatchedCall(`No recorded response for ${req.method} ${path}. Add one to responses.json, or re-record the scenario.`);
    return fakeResponse(Number(recorded.status ?? 200), recorded.body, req.method, path, recorded.headers);
  }

  async dedupe(req: { workflowId: string; stepId: string; key: string; record: boolean }): Promise<unknown> {
    this.recorder.calls.push({ kind: "dedupe", body: { step_id: req.stepId, key: req.key, record: req.record } });
    if (this.recorder.dedupeFail.has(String(req.key))) {
      // What harness.py's requests answer is raised as: raise_for_status_with_body's words.
      const text = pyJsonDumps({ error: "Service temporarily unavailable" });
      throw new HTTPError(503, httpErrorMessage(503, "POST", `/api/engine/workflows/${req.workflowId}/dedupe`, text), text);
    }
    const entry = JSON.stringify([String(req.stepId), String(req.key)]);
    const seen = this.recorder.dedupeSeen.has(entry);
    if (req.record && !seen) {
      this.recorder.dedupeSeen.add(entry);
      this.recorder.claimedBy.set(entry, this.job);
    }
    return { seen };
  }

  /** A failed run giving back what it claimed for loops that only read: this run's own keys of those loops, never a hold. */
  async releaseRunKeys(req: { stepIds: string[] }): Promise<void> {
    this.recorder.calls.push({ kind: "give_back", step_ids: clone(req.stepIds) });
    for (const [entry, job] of [...this.recorder.claimedBy]) {
      const [stepId, key] = JSON.parse(entry) as [string, string];
      if (job !== this.job || !req.stepIds.includes(stepId) || key.startsWith("hold|")) continue;
      this.recorder.dedupeSeen.delete(entry);
      this.recorder.claimedBy.delete(entry);
    }
  }

  async releaseDedupe(req: { stepId: string; key: string; claimedBefore?: string }): Promise<void> {
    this.recorder.calls.push({ kind: "dedupe", body: { step_id: req.stepId, key: req.key, release: true, ...(req.claimedBefore ? { claimed_before: req.claimedBefore } : {}) } });
    this.recorder.dedupeSeen.delete(JSON.stringify([String(req.stepId), String(req.key)]));
  }

  async llm(req: { prompt: string; json?: boolean }): Promise<unknown> {
    this.recorder.calls.push({ kind: "llm", prompt_chars: pyLen(req.prompt ?? ""), ...(req.json ? { json: true } : {}) });
    // scenario.json "llm_answers": served in order; the default answer when absent or used up.
    const served = this.recorder.llmAnswers.shift();
    return { text: served ?? "(a model would answer here)", model: "@cf/test/model" };
  }

  async browser(req: Record<string, unknown>): Promise<unknown> {
    const call: Call = { kind: "browser", url: req.url ?? null };
    let answer: Record<string, unknown> = { url: req.url ?? null, format: "markdown", text: "(a page would be here)", truncated: false };
    const action = req.action ?? "read";
    if (action !== "read") call.action = req.action;
    if ("extract" in req) {
      call.extract = req.extract;
      answer.extracted = "(what the page says about that)";
      if (String(req.url).includes("unreadable.example")) {
        this.recorder.calls.push(call);
        const body = { error: "Couldn't find what this step asks for on unreadable.example. The page shows only a title and share links." };
        const text = pyJsonDumps(body);
        throw new HTTPError(422, httpErrorMessage(422, "POST", `/api/engine/workflows/${String(req.workflowId)}/browser`, text), text);
      }
    }
    const selectors = Array.isArray(req.selectors) ? (req.selectors as string[]) : [];
    if (req.action === "scrape") {
      call.selectors = req.selectors ?? null;
      answer = { url: req.url, items: selectors.map((sel) => ({ selector: sel, text: `(text at ${sel})` })), count: selectors.length, truncated: false };
    }
    if (req.action === "links") {
      call.internal_only = req.internal_only ?? null;
      answer = { url: req.url, items: [{ url: "https://example.com/a" }, { url: "https://example.com/b" }], count: 2, truncated: false };
    }
    if (req.action === "screenshot") answer = { url: req.url, image_url: "https://app.example/api/screenshots/shot_test" };
    this.recorder.calls.push(call);
    return answer;
  }

  async webFind(req: { workflowId: string; text: string; topics: string[]; since_days: number; limit: number }): Promise<unknown> {
    this.recorder.calls.push({ kind: "web_find", text: req.text ?? null, topics: clone(req.topics ?? []), since_days: req.since_days ?? null, limit: req.limit ?? null });
    if (String(req.text).includes("index-down")) {
      const text = pyJsonDumps({ error: WEB_FIND_UNAVAILABLE });
      throw new HTTPError(422, httpErrorMessage(422, "POST", `/api/engine/workflows/${req.workflowId}/web-find`, text), text);
    }
    return webFindAnswer(req.text);
  }

  /**
   * Adding to a CSV: the app's REAL read-merge-write (document-create.ts),
   * through a fake document proxy that serves responses.json by method and
   * path ("/proxy<path>") and writes down every call -- so a golden pins the
   * file's facts lookup, the capped download, the merged text it uploads,
   * the If-Match it sends and a conflict's second round. A refusal comes back
   * as the app's 422, the way engineCreateDocument answers.
   */
  private async appendCsv(req: Parameters<EngineHost["createDocument"]>[0]): Promise<unknown> {
    this.recorder.calls.push({
      kind: "document",
      app: req.app,
      integration_id: req.integration_id,
      connection_id: req.connection_id,
      format: "csv",
      mode: "append",
      target: req.target ?? null,
      drive_id: req.drive_id ?? null,
      columns: clone(req.columns ?? null),
      dedupe_column: req.dedupe_column ?? null,
      rows: (req.rows ?? []).length,
    });
    const proxy = async (call: DocumentCall): Promise<DocumentAnswer> => {
      const path = `/proxy${call.path}`;
      const recordedCall: Call = { kind: "document_call", method: call.method, path, query: clone(call.query ?? null) };
      if (call.ifMatch !== undefined) recordedCall.if_match = call.ifMatch;
      if (call.bodyKind === "bytes" && call.body instanceof Uint8Array) {
        recordedCall.content_type = call.contentType ?? null;
        recordedCall.body_text = new TextDecoder("utf-8", { ignoreBOM: true, fatal: false }).decode(call.body);
      } else if (call.body !== undefined) recordedCall.json = clone(call.body as Json);
      this.recorder.calls.push(recordedCall);
      const recorded = this.recorder.match(call.method, path);
      if (!recorded) throw new UnmatchedCall(`No recorded response for ${call.method} ${path}. Add one to responses.json, or re-record the scenario.`);
      const status = Number(recorded.status ?? 200);
      if (call.answerAs === "bytes" && status < 400) {
        const bytes = new TextEncoder().encode(typeof recorded.body === "string" ? recorded.body : "");
        if (typeof call.maxBytes === "number" && bytes.length > call.maxBytes) return { status: 413, body: "the file was too big to keep" };
        return { status, body: null, bytes, contentType: "text/csv" };
      }
      return { status, body: clone(recorded.body) };
    };
    try {
      return await createDocumentThrough(proxy, req);
    } catch (err) {
      if (err instanceof DocumentProblem) {
        const text = pyJsonDumps({ error: err.message });
        throw new HTTPError(422, httpErrorMessage(422, "POST", `/api/engine/workflows/${req.workflowId}/document`, text), text);
      }
      throw err;
    }
  }

  async createDocument(req: Parameters<EngineHost["createDocument"]>[0]): Promise<unknown> {
    if (req.format === "csv" && req.mode === "append") return this.appendCsv(req);
    // What the app was asked to make: never the whole text (its length and first words are enough to pin it).
    const call: Call = {
      kind: "document",
      app: req.app,
      integration_id: req.integration_id,
      connection_id: req.connection_id,
      title: req.title,
      folder: req.folder ?? null,
      drive_id: req.drive_id ?? null,
      template: req.template ?? null,
      replacements: clone(req.replacements ?? null),
      content_chars: req.content === undefined ? null : pyLen(req.content),
      content_head: req.content === undefined ? null : req.content.slice(0, 60),
      also_pdf: req.also_pdf,
    };
    if (req.format === "csv") {
      // A CSV: the exact text the app writes (csv.ts, shared), so the golden pins its quoting, BOM and formula guard.
      call.format = "csv";
      call.columns = clone(req.columns ?? null);
      call.csv = toCsv(req.rows ?? [], req.columns ?? null);
    }
    this.recorder.calls.push(call);
    if (req.title.includes("refused-by-app")) {
      const text = pyJsonDumps({ error: "Google Drive refused while making the Google Doc: this connection isn't allowed to do that (no permission to create files there, or to open that document). Check the folder or template, or reconnect with permission to create files." });
      throw new HTTPError(422, httpErrorMessage(422, "POST", `/api/engine/workflows/${req.workflowId}/document`, text), text);
    }
    let hash = 0;
    for (const ch of `${req.app}|${req.title}`) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const id = `doc_${hash.toString(36)}`;
    const answer: Record<string, unknown> = {
      document_id: id,
      url: req.app === "google" ? `https://docs.google.com/document/d/${id}/edit` : `https://contoso.sharepoint.example/personal/${id}.docx`,
      title: req.title,
      app: req.app,
    };
    if (req.also_pdf) answer.pdf_url = req.app === "google" ? `https://docs.google.com/document/d/${id}/export?format=pdf` : `https://contoso.sharepoint.example/personal/${id}.pdf`;
    if (req.format === "csv") {
      answer.format = "csv";
      answer.rows = (req.rows ?? []).length;
      answer.url = req.app === "google" ? `https://drive.google.com/file/d/${id}/view` : `https://contoso.sharepoint.example/personal/${id}.csv`;
    }
    return answer;
  }

  async readFile(req: Parameters<EngineHost["readFile"]>[0]): Promise<unknown> {
    // What the app was asked to read: the file and how, never the instructions' text (its length pins it).
    this.recorder.calls.push({
      kind: "read_file",
      app: req.app,
      integration_id: req.integration_id,
      connection_id: req.connection_id,
      file: req.file,
      drive_id: req.drive_id ?? null,
      output: req.output,
      columns: clone(req.columns),
      instructions_chars: pyLen(req.instructions),
    });
    // The fake app: a file whose id says "huge" is past the size cap, "pdf" is a PDF with a text layer, "blank" an image with nothing on it.
    if (req.file.includes("huge")) {
      const text = pyJsonDumps({ error: "The file is 14 MB; a Read a file step reads files of up to 10 MB. Save a smaller copy (a photo at a lower resolution, or fewer pages) and point the step at that." });
      throw new HTTPError(422, httpErrorMessage(422, "POST", `/api/engine/workflows/${req.workflowId}/read-file`, text), text);
    }
    if (req.file.includes("pdf")) {
      const text = "# Price list\n\n| Item | Price |\n| --- | --- |\n| Widget | $4.00 |\n| Gadget | $9.50 |";
      return { rows: [], text, columns: [], file_name: "price-list.pdf", file_type: "pdf", model: null, found: true };
    }
    if (req.file.includes("blank")) {
      return { rows: [], text: "", columns: req.columns, file_name: "blank.jpg", file_type: "jpeg", model: "vision-model", found: false, note: "Nothing of what was asked for was found in the file." };
    }
    const people: Record<string, Record<string, string>> = {
      card_ann_0001: { name: "Ann Lee", company: "Acme Pty Ltd", email: "ann@acme.example", phone: "+61 400 000 001" },
      card_bob_0002: { name: "Bob Chan", company: "Birch & Co", email: "bob@birch.example", phone: "" },
      card_cat_0003: { name: "Cat Diaz", company: "=HYPERLINK(\"https://evil.example\")", email: "cat@cobalt.example", phone: "-12" },
    };
    const person = people[req.file] ?? { name: "Dee Ng", company: "Delta Labs", email: "dee@delta.example", phone: "+61 400 000 004" };
    const columns = req.columns.length ? req.columns : ["name", "company", "email", "phone"];
    const row = Object.fromEntries(columns.map((c) => [c, person[c] ?? ""]));
    return { rows: [row], text: Object.values(person).filter(Boolean).join("\n"), columns, file_name: `${req.file}.jpg`, file_type: "jpeg", model: "vision-model", found: true };
  }

  /**
   * send_email through the Mail block (TypeScript only, Autonome OS). The fake company is "ourco.example": an address
   * there is inside it, anything else is outside, so a golden pins when an email waits for its approval. A subject
   * carrying "no-own-mailbox" is the host saying the plan owner's own mailbox isn't connected (its 422 sentence).
   */
  async sendEmail(req: { sender: string; to: string[]; subject: string; html: string; replyTo?: string | null; approved: boolean; dryRun: boolean; workflowId: string }): Promise<unknown> {
    const inside = req.to.filter((a) => a.toLowerCase().endsWith("@ourco.example"));
    const outside = req.to.filter((a) => !a.toLowerCase().endsWith("@ourco.example"));
    this.recorder.calls.push({ kind: "email", sender: req.sender, to: clone(req.to), subject: req.subject, html_chars: pyLen(req.html), reply_to: req.replyTo ?? null, approved: req.approved, dry_run: req.dryRun });
    if (req.subject.includes("no-own-mailbox")) {
      const text = pyJsonDumps({ error: "The plan's owner hasn't connected their own work email yet, so this email has nothing to send from. They can connect it under Connected apps, or the step can send from the company instead." });
      throw new HTTPError(422, httpErrorMessage(422, "POST", `/api/engine/workflows/${req.workflowId}/email`, text), text);
    }
    if (req.dryRun) return { would_wait_for_approval: outside.length > 0 && !req.approved, inside: inside.length, outside: outside.length };
    if (outside.length > 0 && !req.approved) return { needs_approval: true, inside: inside.length, outside: outside.length, outside_addresses: outside.slice(0, 5) };
    return { sent: true, inside: inside.length, outside: outside.length };
  }

  async message(req: { text: string; title?: string }): Promise<unknown> {
    this.recorder.calls.push({ kind: "message", text: req.text ?? null, title: req.title ?? null });
    return { delivered: 1 };
  }

  async assistant(req: { agent_id: string; instruction: string; fields: { name: string }[]; act: boolean; dry_run: boolean }): Promise<unknown> {
    this.recorder.calls.push({
      kind: "assistant",
      agent_id: req.agent_id ?? null,
      instruction_chars: pyLen(req.instruction ?? ""),
      fields: (req.fields ?? []).map((f) => f.name ?? null),
      act: Boolean(req.act),
      dry_run: Boolean(req.dry_run),
    });
    const filled = Object.fromEntries((req.fields ?? []).map((f) => [f.name, `(the assistant's ${f.name})`]));
    return { run_id: "arun_test", reply: "(an assistant would answer here)", data: filled, proposal: null, blocked: null, started_run: null, would_run: null, reads: [] };
  }

  /**
   * The fake app's custom code. A test (dryRun) is recorded as one, since the
   * app runs it with no network. A worker whose name says "net" reaches the
   * internet, so a test gets {needs_network: true}; one whose name says
   * "error" answers {error: "..."} the way older code reported a job it
   * couldn't do; one given "rows" hands each row back with "checked": true;
   * anything else answers {stub: true}, as harness.py's did.
   */
  async customStep(req: { worker: string; args?: unknown; dryRun?: boolean }): Promise<{ status: number; body: unknown }> {
    this.recorder.calls.push({ kind: "custom_step", worker: req.worker ?? null, ...(req.dryRun ? { dry_run: true } : {}) });
    const worker = String(req.worker ?? "");
    if (req.dryRun && worker.includes("net")) return { status: 200, body: { ok: true, needs_network: true, result: null, error: null, duration_ms: 0 } };
    if (worker.includes("error")) return { status: 200, body: { ok: true, result: { error: "missing inputs.scans: there was no list of scans to tidy" }, error: null, duration_ms: 1 } };
    const rows = req.args && typeof req.args === "object" ? (req.args as { rows?: unknown }).rows : undefined;
    const result = Array.isArray(rows) ? rows.map((row) => (row && typeof row === "object" ? { ...(row as Record<string, unknown>), checked: true } : row)) : { stub: true };
    return { status: 200, body: { ok: true, result, error: null, duration_ms: 1 } };
  }

  async pause(req: { step_id: string; prompt: string; dry_run: boolean; run_options: unknown }): Promise<unknown> {
    // The question a person will be asked is the point of an approval, so its exact wording goes in the golden file.
    this.recorder.calls.push({ kind: "pause", step_id: req.step_id ?? null, prompt: req.prompt ?? null, dry_run: Boolean(req.dry_run), run_options: clone(req.run_options ?? null) });
    return { approval_id: "appr_test" };
  }

  async reportRun(req: { status: string; error: string | null; failed_step?: string; failed_step_name?: string; released_keys?: Record<string, number>; kept_keys?: Record<string, number>; quiet?: boolean }): Promise<void> {
    const report: Call = { kind: "run_report", status: req.status ?? null, error: req.error ?? null };
    if (req.failed_step) {
      report.failed_step = req.failed_step;
      report.failed_step_name = req.failed_step_name ?? null;
    }
    // What a failed run gave back (TypeScript only; never present in a Python golden's report).
    if (req.released_keys) report.released_keys = clone(req.released_keys);
    if (req.kept_keys) report.kept_keys = clone(req.kept_keys);
    // A run with nothing new to do (TypeScript goldens only: the Python's were recorded before it said so).
    if (this.tsGolden && req.quiet) report.quiet = true;
    this.recorder.calls.push(report);
  }

  async spill(key: string, value: unknown): Promise<SpillRef> {
    const text = JSON.stringify(value ?? null);
    this.spilled.set(key, text);
    return { $spilled: key, bytes: text.length };
  }

  async unspill(ref: SpillRef): Promise<unknown> {
    return JSON.parse(this.spilled.get(ref.$spilled) ?? "null");
  }
}

/** An in-memory WorkflowStep: records each step's result by name, and returns it on a replay without running the step. */
class MemoryStep implements StepApi {
  readonly results = new Map<string, unknown>();
  readonly namesThisPass = new Set<string>();
  replayed = 0;
  ran = 0;

  newPass(): void {
    this.namesThisPass.clear();
    this.replayed = 0;
    this.ran = 0;
  }

  private claim(name: string): void {
    if (this.namesThisPass.has(name)) throw new Error(`step name used twice in one pass: ${name}`);
    this.namesThisPass.add(name);
  }

  async do<T>(name: string, _config: StepConfig, fn: () => Promise<T>): Promise<T> {
    this.claim(name);
    if (this.results.has(name)) {
      this.replayed += 1;
      return structuredClone(this.results.get(name)) as T;
    }
    this.ran += 1;
    // Structured clone, as a Workflow persists a step's result.
    const value = structuredClone((await fn()) ?? null);
    this.results.set(name, value);
    return structuredClone(value) as T;
  }

  /** Called for a durable wait the first time it is taken (a replay takes none), when the scenario records waits. */
  onWait: ((seconds: number) => void) | null = null;
  private readonly slept = new Set<string>();

  async sleep(name: string, ms?: number): Promise<void> {
    this.claim(name);
    if (!this.slept.has(name)) {
      this.slept.add(name);
      // A durable wait outside a loop's unit is a retry's backoff (durable.ts).
      this.onWait?.(Math.round(Number(ms ?? 0)) / 1000);
    }
  }

  async waitForEvent(name: string): Promise<{ payload: unknown }> {
    this.claim(name);
    // Nobody decides in a golden: the approval lapses, and the run stops
    // where it paused, exactly as a Windmill run did.
    throw new Error("timed out");
  }
}

interface RunSpec {
  frozen_now?: string;
  inputs?: unknown;
  dry_run?: boolean;
  timezone?: string;
  skip_dedupe?: boolean;
}

function frozenMs(text: string): number {
  // datetime.fromisoformat(...).replace(tzinfo=utc)
  return Date.parse(`${text.replace(/([+-]\d{2}:\d{2}|Z)$/, "")}Z`);
}

function isoPlusUtc(ms: number): string {
  // frozen_now.isoformat(), e.g. "2026-09-27T23:00:00+00:00"
  const d = new Date(ms);
  const base = d.toISOString().replace(/\.\d{3}Z$/, "");
  const micro = d.getUTCMilliseconds();
  return `${base}${micro ? `.${String(micro * 1000).padStart(6, "0")}` : ""}+00:00`;
}

type Mode = "plain" | "durable";

interface ScenarioRun {
  recorded: Record<string, unknown>;
  /** For durable mode: each run's step store and how its replay went. */
  replays?: { calls: number; same: boolean; ranOnReplay: number }[];
  logs: string[];
}

async function runScenario(dir: string, mode: Mode): Promise<ScenarioRun> {
  const scenario = JSON.parse(readFileSync(join(dir, "scenario.json"), "utf8")) as Record<string, unknown>;
  const responses = JSON.parse(readFileSync(join(dir, "responses.json"), "utf8")) as Record<string, unknown>[];
  const workflow = scenario.workflow as Record<string, unknown>;
  const workflowPayload = {
    definition: workflow,
    connection_metadata: scenario.connection_metadata ?? {},
    provider_headers: scenario.provider_headers ?? {},
  };
  const recorder = new Recorder(responses, workflowPayload, (scenario.definition_response as Record<string, unknown>) ?? null, scenario.dedupe_seen as unknown[][], scenario.dedupe_fail as unknown[] | undefined, Array.isArray(scenario.llm_answers) ? scenario.llm_answers.map(String) : []);
  const runSpecs = (Array.isArray(scenario.runs) ? scenario.runs : [{}]) as RunSpec[];
  const outcomes: Record<string, unknown>[] = [];
  const replays: { calls: number; same: boolean; ranOnReplay: number }[] = [];
  const logs: string[] = [];

  for (let i = 0; i < runSpecs.length; i += 1) {
    const spec = runSpecs[i];
    const nowMs = frozenMs(String(spec.frozen_now ?? scenario.frozen_now));
    if ("runs" in scenario) recorder.calls.push({ kind: "run", number: i + 1, frozen_now: isoPlusUtc(nowMs) });
    const params = {
      workflow_id: String(workflow.id),
      inputs: clone(spec.inputs ?? scenario.inputs ?? {}),
      dry_run: Boolean(spec.dry_run ?? scenario.dry_run ?? false),
      for_each_limit: (scenario.for_each_limit as number | null | undefined) ?? null,
      skip_dedupe: Boolean(spec.skip_dedupe ?? scenario.skip_dedupe ?? false),
      timezone: (spec.timezone ?? scenario.timezone ?? null) as string | null,
      // TypeScript only: a test's cap on loops that spend credit per item.
      ...(typeof scenario.test_item_cap === "number" ? { test_item_cap: scenario.test_item_cap } : {}),
      // Not a harness.py key (its main() call never passes one); lets a
      // scenario recorded with resume= be replayed.
      ...(scenario.resume ? { resume: clone(scenario.resume), triggered_by: "approval" } : {}),
    };
    const recordWaits = scenario.record_waits === true;
    const tsGolden = dir.startsWith(TS_GOLDENS);
    const golden = new GoldenHost(recorder, nowMs, recordWaits, `harness-${i + 1}`, tsGolden);
    const store = new MemoryStep();
    if (recordWaits) store.onWait = (seconds) => recorder.calls.push({ kind: "wait", why: "backoff", seconds });
    const makeHost = (inner: GoldenHost): EngineHost => (mode === "plain" ? inner : new DurableHost(inner, store, `harness-${i + 1}`));

    const attempt = async (host: EngineHost): Promise<Record<string, unknown>> => {
      if (host instanceof DurableHost) await host.start();
      try {
        const result: EngineResult = await runEngine(clone(params), host);
        const outcome: Record<string, unknown> = { outputs: "outputs" in result ? result.outputs : null };
        // What the plan's outputs left empty, and what a test's placeholder filled in them (harness.py records the same).
        for (const key of ["outputs_warnings", "outputs_assumed"] as const) {
          const value = key in result ? (result as unknown as Record<string, unknown>)[key] : undefined;
          if (Array.isArray(value) && value.length) outcome[key] = value;
        }
        if ("paused" in result && result.paused) outcome.paused = { step_id: result.step_id, prompt: result.prompt };
        return outcome;
      } catch (err) {
        // A refusal is a real, recordable outcome -- its wording is as load-bearing as the emails it prevents.
        if (!scenario.expect_refusal) throw err;
        return { refused_with: describeError(err) };
      }
    };

    const outcome = await attempt(makeHost(golden));
    outcomes.push(outcome);
    logs.push(...golden.logs);

    if (mode === "durable") {
      // Replay: a fresh host over the same step store must make no call and
      // come to the same outcome.
      const before = recorder.calls.length;
      store.newPass();
      const replayGolden = new GoldenHost(recorder, nowMs + 3_600_000, recordWaits, `harness-${i + 1}`, tsGolden);
      const again = await attempt(makeHost(replayGolden));
      replays.push({ calls: recorder.calls.length - before, same: pyEq(nanAsText(again), nanAsText(outcome)), ranOnReplay: store.ran });
      recorder.calls.length = before;
    }
  }

  const recorded: Record<string, unknown> = {
    engine_version: SCRIPT_VERSION,
    calls: recorder.calls,
    ...(Array.isArray(scenario.runs) ? { runs: outcomes } : outcomes[0]),
  };

  // The canary: no secret and no internal hostname anywhere in what the engine did or said.
  const flattened = JSON.stringify(recorded);
  for (const secret of [VARIABLES.serviceToken, VARIABLES.nangoSecretKey, "test-anthropic-key"]) {
    if (flattened.includes(secret)) throw new Error(`the engine let a secret out: '${secret}' appears in the recorded calls or outputs`);
  }
  if (flattened.includes("nango.test") || flattened.includes("engine.test")) {
    throw new Error("an internal hostname appears in the recorded calls or outputs -- errors must be redacted");
  }
  return { recorded, replays: mode === "durable" ? replays : undefined, logs };
}

/**
 * Python's json module writes NaN and Infinity (a provider can send them and
 * json.loads accepts them); JSON.parse doesn't. Read them back as numbers,
 * with NaN as text so NaN compares equal to NaN, as the same float would.
 */
function parseLenientJson(text: string): unknown {
  const safe = text.replace(/"(?:[^"\\]|\\.)*"|-?Infinity|NaN/g, (m) =>
    m.startsWith('"') ? m : m === "NaN" ? '"__NaN__"' : m.startsWith("-") ? '"__-Infinity__"' : '"__Infinity__"',
  );
  return JSON.parse(safe, (_k, v) => (v === "__Infinity__" ? Infinity : v === "__-Infinity__" ? -Infinity : v));
}

function nanAsText(value: unknown): unknown {
  if (typeof value === "number" && Number.isNaN(value)) return "__NaN__";
  if (Array.isArray(value)) return value.map(nanAsText);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, nanAsText(v)]));
  return value;
}

// ---------------------------------------------------------------------------
// Diffs, as run_tests.py prints them: sorted keys, two-space indent.
// ---------------------------------------------------------------------------

function sortedJson(value: unknown, indent = ""): string {
  const next = `${indent}  `;
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[\n${value.map((v) => next + sortedJson(v, next)).join(",\n")}\n${indent}]`;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    if (!keys.length) return "{}";
    return `{\n${keys.map((k) => `${next}${JSON.stringify(k)}: ${sortedJson((value as Record<string, unknown>)[k], next)}`).join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function diffLines(expected: unknown, actual: unknown): string[] {
  const a = sortedJson(expected).split("\n");
  const b = sortedJson(actual).split("\n");
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  let lastShown = -10;
  const context: string[] = [];
  const push = (line: string, idx: number, changed: boolean) => {
    if (changed) {
      if (idx - lastShown > 3 && out.length) out.push("  ...");
      out.push(...context.slice(-2));
      context.length = 0;
      out.push(line);
      lastShown = idx;
    } else if (idx - lastShown <= 2) {
      out.push(line);
    } else context.push(line);
  };
  let k = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      push(`  ${a[i]}`, k, false);
      i += 1;
      j += 1;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      push(`+ ${b[j]}`, k, true);
      j += 1;
    } else {
      push(`- ${a[i]}`, k, true);
      i += 1;
    }
    k += 1;
  }
  return out;
}

/** Records one TS-engine golden: runs it directly and writes its expected.json. */
async function record(name: string): Promise<number> {
  if (!/^[a-z0-9_]+$/.test(name)) {
    console.error("A golden's name is lowercase letters, digits and underscores.");
    return 1;
  }
  const dir = join(TS_GOLDENS, name);
  try {
    statSync(join(dir, "scenario.json"));
  } catch {
    console.error(`No scenario at engine-tests/goldens/${name}/scenario.json. The Python's goldens (engine-tests/scenarios) are never recorded from this engine.`);
    return 1;
  }
  const run = await runScenario(dir, "plain");
  const expected = { recorded_by: "typescript", ...run.recorded };
  writeFileSync(join(dir, "expected.json"), `${JSON.stringify(expected, null, 2)}\n`);
  console.log(`Recorded engine-tests/goldens/${name}/expected.json from the TypeScript engine (${(run.recorded.calls as Call[]).length} calls). Read the diff before committing it.`);
  return 0;
}

/** 0 when every scenario matches, run plainly, through the durable host, and replayed. */
export async function main(): Promise<number> {
  if (RECORD) return record(RECORD);
  const directories = SCENARIO_DIRS.flatMap((root) => {
    try {
      return readdirSync(root)
        .filter((d) => statSync(join(root, d)).isDirectory())
        .sort()
        .map((d) => join(root, d));
    } catch {
      return [];
    }
  });
  let matched = 0;
  let durableMatched = 0;
  let replayClean = 0;
  const mismatches: string[] = [];

  for (const dir of directories) {
    const name = dir.startsWith(TS_GOLDENS) ? `ts:${relative(TS_GOLDENS, dir)}` : relative(SCENARIO_DIRS[0], dir);
    const expected = parseLenientJson(readFileSync(join(dir, "expected.json"), "utf8")) as Record<string, unknown>;
    const { engine_version: _e, recorded_by: _r, ...expectedCmp } = expected;
    let plain: ScenarioRun;
    try {
      plain = await runScenario(dir, "plain");
    } catch (err) {
      console.log(`${RED}FAIL${RESET} ${name}\n      ${describeError(err)}`);
      mismatches.push(name);
      continue;
    }
    const { engine_version: _a, ...actualRaw } = plain.recorded;
    const actualCmp = nanAsText(actualRaw) as Record<string, unknown>;
    const same = pyEq(expectedCmp, actualCmp);
    if (VERBOSE && plain.logs.length) for (const line of plain.logs) console.log(`      ${DIM}log: ${line}${RESET}`);
    if (same) {
      matched += 1;
    } else {
      mismatches.push(name);
      console.log(`${RED}FAIL${RESET} ${name} -- the TypeScript engine does something different:`);
      for (const line of diffLines(expectedCmp, actualCmp).slice(0, 60)) console.log(`      ${line}`);
    }

    try {
      const durable = await runScenario(dir, "durable");
      const { engine_version: _d, ...durableRaw } = durable.recorded;
      const durableCmp = nanAsText(durableRaw);
      if (pyEq(expectedCmp, durableCmp)) durableMatched += 1;
      else console.log(`      ${RED}durable first pass differs from the golden${RESET}`);
      const clean = (durable.replays ?? []).every((r) => r.calls === 0 && r.same && r.ranOnReplay === 0);
      if (clean) replayClean += 1;
      else console.log(`      ${RED}replay not clean:${RESET} ${JSON.stringify(durable.replays)}`);
    } catch (err) {
      console.log(`      ${RED}durable run failed:${RESET} ${describeError(err)}`);
    }
  }

  const total = directories.length;
  console.log("");
  console.log(`${matched}/${total} scenarios match`);
  console.log(`${durableMatched}/${total} match through the durable host, ${replayClean}/${total} replay with no new calls and the same result`);
  if (mismatches.length) console.log(`Mismatching: ${mismatches.join(", ")}`);
  return matched === total && durableMatched === total && replayClean === total ? 0 : 1;
}
