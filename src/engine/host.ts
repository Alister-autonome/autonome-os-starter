/**
 * Every effect the engine has on the world goes through ONE interface.
 *
 * In workflow_interpreter.py those effects were spread across `requests`
 * calls to four places -- Nango's proxy, an arbitrary public URL, the app's
 * own `/api/engine/workflows/<id>/...` routes (with the one static service
 * token every tenant shares) and Windmill's variables -- plus the clock and
 * `time.sleep`. Here each is a typed method. In production (workflow.ts) the
 * app calls become direct function calls inside the same Worker, with no URL
 * and no token; in the golden runner (scripts/engine-goldens.mts) they serve
 * recorded answers.
 *
 * Every method names, in its comment, the src/lib function its production
 * version calls -- the same function the service-token route calls today --
 * so wiring is a mechanical swap. Where a route does its work inline rather
 * than through one function, the comment says so and names the pieces; the
 * wiring step extracts them into one src/lib function both callers share.
 *
 * Rules that bind every implementation (CLAUDE.md rule 3):
 *  - The Nango secret key, and any other credential, lives INSIDE the host.
 *    The engine never sees it, so it cannot put it in a step's output, an
 *    error, a log line or a prompt.
 *  - A failure with an answer is thrown as `HTTPError` (errors.ts) carrying
 *    the status, because the engine's retry rules read it (a 4xx other than
 *    408/429 is never retried). A failure with no answer is `TransportError`.
 *    Anything else is a bug and is not retried by default.
 */
import type { DocumentRequest } from "../lib/document-step";
import type { ReadFileRequest } from "../lib/read-file-step";
import type { Json } from "./py";

/** A label for one outside effect, unique within a run and the same every time the run is replayed. */
export type CallSite = string;

/** An HTTP answer, as plain data (so a durable host can persist it). */
export interface HttpResult {
  status: number;
  /** Response headers. Looked up case-insensitively. */
  headers: Record<string, string>;
  /** The body as text. */
  text: string;
  /** The body already parsed, when the host has it that way; otherwise the engine parses `text` itself. */
  json?: Json;
  /** What an error sentence names: the method, and the path and query -- never the host (see raise_for_status_with_body). */
  method: string;
  pathAndQuery: string;
}

export interface NangoProxyRequest {
  integrationId: string;
  connectionId: string;
  method: string;
  /** Already checked by safe_proxy_path; the host appends it to `${NANGO_BASE_URL}/proxy`. */
  path: string;
  query: unknown;
  /** JSON body, with any {"$mime": ...} already encoded. */
  body: unknown;
  /** application/x-www-form-urlencoded body (mutually exclusive with `body`). */
  form: unknown;
  /**
   * Headers meant for the provider, already renamed "Nango-Proxy-..." by
   * forward_headers. The host adds Nango's own Authorization,
   * Provider-Config-Key and Connection-Id itself; the engine never sets them.
   */
  headers: Record<string, unknown>;
  timeoutS: unknown;
}

export interface AppCallRequest {
  binding: string;
  method: string;
  args?: unknown;
  dryRun?: boolean;
  /** Narrow the approval lookup further when the caller knows them; the company always comes from the run itself. */
  workspaceId?: string | null;
  gadgetId?: string | null;
  accountId?: string | null;
  /**
   * System Blocks v2 (the Engine block): a pipeline's write step. Instead of calling the app, the host stages the write for
   * an owner's or admin's approval (lib/gadget-staged-writes.ts). Ignored on a read, and in a test (a test simulates writes).
   */
  stage?: boolean;
}

/** A send_email step that sends through the Mail block (EngineHost.sendEmail). Everything is already resolved and checked. */
export interface SendEmailRequest {
  workflowId: string;
  /** "company": the company's sending address. "owner": the plan owner's own work mailbox (never anyone else's). */
  sender: "company" | "owner";
  /** 1..20 well-formed addresses (normaliseRecipients). */
  to: string[];
  subject: string;
  html: string;
  replyTo?: string | null;
  /** This step's own approval was given in this run: send even to people outside the company. */
  approved: boolean;
  /** A test: send nothing, only say who would be outside the company. */
  dryRun: boolean;
}

export interface HttpFetchRequest {
  method: string;
  /** Already checked by assert_public_url. The host MUST fetch with redirect: "manual". */
  url: string;
  headers: unknown;
  body: unknown;
  timeoutS: number;
}

export interface LoadWorkflowRequest {
  workflowId: string;
  /** "schedule" (the strict default), "test", "approval", ... -- a switched-off plan is refused (409) unless "test" or "approval". */
  triggeredBy: string;
  scriptVersion: string;
}

export interface DedupeRequest {
  workflowId: string;
  stepId: string;
  key: string;
  record: boolean;
  /**
   * A release only: delete the key only if it was recorded before this
   * instant (the run's start). Sent when a "repeat" hold is CLEARED, never
   * for a failure's release of this run's own claim.
   */
  claimedBefore?: string;
}

/** A failed run giving back the keys it claimed for loops that only read (src/lib/loop-keys.ts). */
export interface ReleaseRunKeysRequest {
  workflowId: string;
  /** The loops whose keys go back: each claimed at least one this run. */
  stepIds: string[];
}

/**
 * Where a run has got to, for the pages that watch it (run_progress,
 * migration 0077): the step it is on, by id and canvas name, and for a loop
 * how many items of how many are done. Names and counts only, never data.
 */
export interface ProgressNote {
  workflowId: string;
  stepId: string;
  stepName: string;
  done: number | null;
  of: number | null;
}

export interface PauseRequest {
  workflowId: string;
  step_id: string;
  prompt: string;
  dry_run: boolean;
  run_options: { for_each_limit: number | null; skip_dedupe: boolean; timezone: string; test_item_cap?: number };
  job_id: string | null;
  context: { inputs: unknown; steps: unknown };
  /** Which engine paused, so a resume goes back to it (Workers: instance.sendEvent; Windmill: a new job). */
  engine: string;
  script_version: string;
}

export interface RunReport {
  workflowId: string;
  job_id: string | null;
  status: "succeeded" | "failed" | "paused";
  dry_run: boolean;
  started_at: string;
  step_count: number;
  error: string | null;
  failed_step?: string;
  failed_step_name?: string;
  script_version: string;
  /** Which engine ran it, for workflow_run (seen by the platform owner only). */
  engine: string;
  /** A failed run only: how many keys it gave back, by loop step id, for the run's detail to say. */
  released_keys?: Record<string, number>;
  /** A failed run only: the read loops whose records it KEPT, by step id, because a later step had already used them. */
  kept_keys?: Record<string, number>;
  /** A run that succeeded with nothing new to do: it had loops, none went through a record, and nothing that sends or changes anything ran. */
  quiet?: boolean;
}

export interface ApprovalWait {
  approvalId: string | null;
  stepId: string;
  /** When the approval lapses (ISO), if the app said; the wait times out then. */
  expiresAt: string | null;
}

export interface ApprovalDecision {
  outcome: "approved" | "rejected" | "expired";
  decided_by?: string | null;
  decided_at?: string | null;
  note?: string | null;
}

export interface SpillRef {
  $spilled: string;
  bytes: number;
}

export interface EngineHost {
  /** The current time, ms since the epoch. A durable host returns the same value on every replay of the same stretch of the run. */
  now(): number;
  /** A clock for pacing only (seconds). */
  monotonic(): number;
  /** Waits. "backoff" is between retries of a failed call; "pace" is max_per_second's gap between loop items. */
  sleep(seconds: number, why: "backoff" | "pace", site: CallSite): Promise<void>;
  /** A line for the operator's log. Never carries a credential (nothing the engine holds is one). */
  log(line: string): void;
  /** The run's own id: Windmill's job id before, the Workflow instance id now. */
  jobId(): string | null;
  /**
   * Hostnames an http_request may never call: the Nango host and the app's
   * own host (in Python, read from f/Nango/base_url and
   * f/Webhooks/engine_base_url). Production: new URL(env.NANGO_BASE_URL).hostname
   * and new URL(env.BETTER_AUTH_URL).hostname, lower-cased.
   */
  platformHosts(): string[];
  /**
   * Optional: the addresses a hostname resolves to, so assert_public_url can
   * refuse one that points inside a network. A Worker cannot resolve a name
   * itself before fetching (see workers-plan.md, "DNS"); without this hook
   * the engine applies every rule except that one, and Workers' own fetch
   * cannot reach a private network in any case.
   */
  resolveHost?(hostname: string): Promise<string[]>;

  // -- the app, called directly (no URL, no token) ----------------------------

  /**
   * The plan to run, as the service branch of GET /api/engine/workflows/[id]
   * builds it today: getWorkflowSystem (db.ts); the switched-off rule (throw
   * HTTPError 409 unless triggeredBy is "test" or "approval");
   * expandEmailTemplates + expandEmailSenders (expand-templates.ts);
   * resolveConnectionsForEngine (connection-scope.ts, shine batch);
   * connectionMetadataForEnvironment (connection-config.ts);
   * providerHeadersFor -> resolveProviderHeaders (provider-headers.ts);
   * noteEngineVersion (run-history.ts). Returns the same JSON object the
   * route answers with ({definition, connection_metadata, provider_headers, ...}).
   * Wiring extracts that branch into one src/lib function both call.
   */
  loadWorkflow(req: LoadWorkflowRequest, site: CallSite): Promise<unknown>;

  /**
   * app_call: Call an external gatekeeper binding method directly.
   */
  appCall(req: AppCallRequest, site: CallSite): Promise<unknown>;

  /**
   * A connected app's API through Nango's proxy -- NangoClient.proxy
   * (nango.ts), with the Worker's own NANGO_SECRET_KEY. The key stays in the
   * host: the engine passes the integration, the connection and the path.
   */
  nangoProxy(req: NangoProxyRequest, site: CallSite): Promise<HttpResult>;

  /** An http_request step's call: the global fetch, redirect: "manual". */
  httpFetch(req: HttpFetchRequest, site: CallSite): Promise<HttpResult>;

  /**
   * Claims (record: true) or checks a duplicate key -- checkAndRecordDedupeKey
   * (db.ts), as workflows/[id]/dedupe calls it. Returns the route's answer ({seen}).
   */
  dedupe(req: DedupeRequest, site: CallSite): Promise<unknown>;
  /** Gives a claimed key back after the item failed -- checkAndRecordDedupeKey(db, {..., release: true}) (db.ts). */
  releaseDedupe(req: Omit<DedupeRequest, "record">, site: CallSite): Promise<void>;
  /**
   * A FAILED run gives back every key THIS run (the host's own job id)
   * claimed for these loops -- engineReleaseRunKeys (engine-calls.ts), which
   * has no route. Idempotent. Optional: a host without it gives nothing back.
   */
  releaseRunKeys?(req: ReleaseRunKeysRequest, site: CallSite): Promise<void>;
  /**
   * Where the run has got to (best-effort, never a durable step: a replay
   * may write it again, which is harmless). Optional: a host without it
   * shows no progress.
   */
  progress?(note: ProgressNote): Promise<void>;

  /**
   * llm_generate -- workflows/[id]/llm: getWorkflowSystem (db.ts), then
   * runChat(env, "step", ...) (models.ts) and readAiUsage (usage.ts).
   * Answers {text, model}. The engine never names a model (rule 9).
   */
  llm(req: { workflowId: string; prompt: string; system_prompt?: string; max_tokens?: number; json?: boolean }, site: CallSite): Promise<unknown>;

  /**
   * browser_render -- workflows/[id]/browser: renderPage / readAndExtract /
   * scrapePage / pageLinks / screenshotPage (browser-render.ts). A page that
   * can't be used is HTTPError 422 whose body is {"error": "<sentence>"}
   * (PageUnreadable).
   */
  browser(req: { workflowId: string } & Record<string, unknown>, site: CallSite): Promise<unknown>;

  /**
   * web_find -- workflows/[id]/web-find: engineWebFind (engine-calls.ts),
   * findOnWeb (web-index.ts) in the index's own runner. Answers {items,
   * count, query}; an index that can't be asked is HTTPError 422 whose body
   * is {"error": "<sentence>"}.
   */
  webFind(req: { workflowId: string; text: string; topics: string[]; since_days: number; limit: number }, site: CallSite): Promise<unknown>;

  /**
   * create_document -- engineCreateDocument (engine-calls.ts) in-process,
   * with a proxy the host builds over its own Nango credential (rule 3:
   * the key is added in the host, at the moment of each call). There is no
   * service-token route for it: the frozen Python engine has no
   * create_document, so nothing outside the Worker needs one. The request
   * is the step's resolved, checked config (document-step.ts
   * documentRequestFrom) with its connection. Answers {document_id, url,
   * title, app, pdf_url?, pdf_note?}; a
   * refusal a person can act on is HTTPError 422 whose body is
   * {"error": "<sentence>"}.
   */
  createDocument(
    req: { workflowId: string; integration_id: string; connection_id: string } & DocumentRequest,
    site: CallSite,
  ): Promise<unknown>;

  /**
   * read_file -- engineReadFile (engine-calls.ts) in-process, with the same
   * proxy over the host's own Nango credential as createDocument (rule 3).
   * No service-token route: only this engine runs the step. The request is
   * the step's resolved, checked config (read-file-step.ts
   * readFileRequestFrom) with its connection. Answers {rows, text, columns,
   * file_name, file_type, model, found, note?, cut?}; a refusal a person can
   * act on (too big, a type it can't read, a scan with no text, nothing
   * there) is HTTPError 422 whose body is {"error": "<sentence>"}.
   */
  readFile(req: { workflowId: string; integration_id: string; connection_id: string } & ReadFileRequest, site: CallSite): Promise<unknown>;

  /**
   * send_email with "sender" ("company" or "owner"): the Mail block (src/lib/plan-email.ts). The host decides who is
   * inside the company and who isn't, and sends at once only when nobody is outside it, or when `approved` (this step's
   * own approval was given in this run), or when an owner or admin stored "don't ask" for it. Otherwise it sends nothing
   * and answers {needs_approval: true, outside}. With `dryRun` it never sends: it only says who is outside
   * ({would_wait_for_approval, inside, outside}). Optional: a host without it can't send from a plan
   * (a sentence, never a silent skip). A refusal a person can act on is HTTPError 422 whose body is {"error": "<sentence>"}.
   */
  sendEmail?(req: SendEmailRequest, site: CallSite): Promise<unknown>;

  /**
   * send_message -- workflows/[id]/message: listActiveTeamsBindings
   * (teams-bindings.ts), botCredentialsFrom (teams-notify.ts),
   * sendProactiveMessage (teams-bot.ts). Plain text only. Answers {delivered}.
   */
  message(req: { workflowId: string; text: string; title?: string }, site: CallSite): Promise<unknown>;

  /**
   * ask_assistant -- workflows/[id]/assistant: getAgentSystem (agents-db.ts),
   * workflowsForAgent (agent-triggers.ts), runAgentTurn (agent-runtime.ts)
   * and, for an "act" proposal, triggerWorkflow (workflow-trigger.ts).
   */
  assistant(
    req: { workflowId: string; agent_id: string; instruction: string; fields: { name: string; description: string }[]; act: boolean; dry_run: boolean },
    site: CallSite,
  ): Promise<unknown>;

  /**
   * custom_script -- workflows/[id]/custom-step: getCustomScriptForEnvironment
   * (custom-script.ts), then runCustomStep (custom-step-runtime.ts) straight
   * into the LOADER isolate. Answers the route's status and body, ok or not
   * ({ok, result, error, duration_ms}). In a test (`dryRun`) the code runs
   * with NO network at all, and code that reaches for the internet answers
   * {ok: true, needs_network: true} instead of running.
   */
  customStep(req: { workflowId: string; worker: string; args: unknown; timeoutS: number; dryRun: boolean }, site: CallSite): Promise<{ status: number; body: unknown }>;

  /**
   * An approval -- workflows/[id]/pause: createApproval (approvals.ts), then
   * notifyApprovalByEmail (approval-email.ts) and notifyApprovalToTeams
   * (teams-notify.ts), neither for a test. Answers {approval_id, expires_at?}.
   */
  pause(req: PauseRequest, site: CallSite): Promise<unknown>;

  /**
   * How the run went -- workflows/[id]/runs POST: recordWorkflowRun and
   * noteEngineVersion (run-history.ts), notifyRunFailure (error-reports.ts),
   * reportScopeGap (scope-gaps.ts). Best-effort: the engine swallows a failure here.
   */
  reportRun(req: RunReport, site: CallSite): Promise<void>;

  // -- durability (optional: the golden host has none) -----------------------

  /**
   * Runs one loop item's (or one chunk of items') effects as one durable
   * unit, and returns what `fn` returned. `fn` returns plain JSON. Inside a
   * unit the host runs the other methods directly, not as their own steps.
   */
  unit?<T>(site: CallSite, fn: () => Promise<T>): Promise<T>;

  /**
   * Waits, durably, for a person's decision on an approval. Absent: the run
   * stops at the approval and returns (the Windmill shape: a resume is a new
   * run with `resume` args).
   */
  waitForDecision?(wait: ApprovalWait, site: CallSite): Promise<ApprovalDecision>;

  /** Parks a value too big for a Workflow step's state (1 MiB) and returns a reference. */
  spill(key: string, value: unknown): Promise<SpillRef>;
  /** Reads a parked value back. */
  unspill(ref: SpillRef): Promise<unknown>;
}
