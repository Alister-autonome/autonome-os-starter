/**
 * This starter's EngineHost: everything the workflow engine can do outside the plan, and nothing else. Writes are
 * refused here unless a person has approved this run, whatever the plan says, so the rule holds even if a check
 * somewhere else is wrong.
 */
import { HTTPError, httpErrorMessage } from "../engine/errors.js";
import type { AppCallRequest, CallSite, DedupeRequest, EngineHost, HttpFetchRequest, HttpResult, PauseRequest, SpillRef } from "../engine/host.js";
import { ValueError } from "../engine/py.js";
import type { McpServerRecord, StoreFetcher, WorkersAiBinding } from "../types.js";
import { findMethod, isReadOnlyMcpTool, reachesOutside } from "./gatekeepers.js";
import type { DocOp } from "./store.js";

export const FLOW_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface HostOptions {
  store: StoreFetcher;
  origin: string;
  ai?: WorkersAiBinding;
  fetch?: typeof fetch;
  runId: string;
  flowId: string;
  definition: unknown;
  /** A person has approved this run. */
  approved: boolean;
  /** A visitor trying a workflow without signing in: no web address and no connected server is reached for them. */
  visitor?: boolean;
}

export async function docOp<T>(store: StoreFetcher, op: DocOp): Promise<T> {
  const res = await store.fetch("https://store/internal/flows/op", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(op),
  });
  if (!res.ok) throw new Error(`The workflow store answered ${res.status}.`);
  return ((await res.json()) as { result: T }).result;
}

function hash(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new ValueError("The answer was too large to read (over 5 MB).");
    }
    text += decoder.decode(value, { stream: true });
  }
}

const SIGN_IN = "Sign in to test a step that reaches outside this workspace.";
const unavailable = (what: string) => async (): Promise<never> => {
  throw new ValueError(`${what} isn't set up in this starter. Add it to src/flows/host.ts.`);
};

export class StarterHost implements EngineHost {
  private lastProgressMs = 0;

  constructor(private readonly o: HostOptions) {}

  now = () => Date.now();
  monotonic = () => Date.now() / 1000;
  sleep = (seconds: number) => new Promise<void>((done) => setTimeout(done, seconds * 1000));
  log(): void {
    // Engine lines can quote a person's data, so they aren't logged.
  }
  jobId = () => this.o.runId;
  platformHosts = () => [new URL(this.o.origin).hostname];

  async loadWorkflow(): Promise<unknown> {
    return { definition: this.o.definition, connection_metadata: {}, provider_headers: {} };
  }

  private needApproval(what: string): void {
    if (!this.o.approved) throw new ValueError(`${what} changes something, and nobody has approved this run. Put a “Wait for approval” step before it.`);
  }

  async appCall(req: AppCallRequest, site: CallSite): Promise<unknown> {
    const method = findMethod(req.binding, req.method);
    if (!method) throw new ValueError(`There's no action called "${req.method}" on ${req.binding}.`);
    const args = (req.args && typeof req.args === "object" && !Array.isArray(req.args) ? req.args : {}) as Record<string, unknown>;
    if (this.o.visitor && reachesOutside(req.binding)) throw new ValueError(SIGN_IN);
    let kind = method.kind;
    if (reachesOutside(req.binding)) {
      const serverId = req.binding.slice(4);
      const res = await this.o.store.fetch(`https://store/internal/mcp-servers?origin=${encodeURIComponent(this.o.origin)}`);
      if (res.ok) {
        const body = (await res.json()) as { mcpServers?: McpServerRecord[] };
        const srv = (body.mcpServers ?? []).find(
          (s) => s.id === serverId || s.name.toLowerCase() === serverId.toLowerCase(),
        );
        if (srv) {
          if (!srv.enabled) throw new ValueError(`Connected MCP server "${srv.name}" is disabled.`);
          const toolSpec = srv.tools.find((t) => t.name === req.method);
          if (!isReadOnlyMcpTool(req.method, toolSpec?.annotations)) kind = "write";
        }
      }
    }
    if (kind === "write") {
      if (req.dryRun) return { simulated: true, dry_run: true, binding: req.binding, method: req.method, would_send: args };
      this.needApproval(method.label);
    }
    try {
      return { result: await method.run(args, { store: this.o.store, origin: this.o.origin, callId: `${this.o.runId}-${hash(site)}` }) };
    } catch (err) {
      // A refusal in words is the same every time it is tried, so the engine shouldn't retry it.
      throw new ValueError((err as Error).message);
    }
  }

  async httpFetch(req: HttpFetchRequest): Promise<HttpResult> {
    const method = req.method.toUpperCase();
    const reads = method === "GET" || method === "HEAD";
    if (!reads) this.needApproval("Sending to a web address");
    if (this.o.visitor) throw new ValueError(SIGN_IN);
    const headers = new Headers({ "user-agent": "autonome-os-starter" });
    for (const [k, v] of Object.entries((req.headers ?? {}) as Record<string, unknown>)) if (v !== null && v !== undefined) headers.set(k, String(v));
    let body: string | undefined;
    if (!reads && req.body !== null && req.body !== undefined) {
      body = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
      if (typeof req.body !== "string" && !headers.has("content-type")) headers.set("content-type", "application/json");
    }
    // Redirects aren't followed: the address was checked, and a redirect could point somewhere that wasn't.
    const res = await (this.o.fetch ?? fetch)(req.url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(req.timeoutS * 1000) });
    const url = new URL(req.url);
    const pathAndQuery = `${url.pathname}${url.search}`;
    if (res.status >= 300 && res.status < 400) throw new HTTPError(res.status, httpErrorMessage(res.status, method, pathAndQuery, `It moved to ${res.headers.get("location") ?? "another address"}. Use that address in the step.`));
    return { status: res.status, headers: Object.fromEntries(res.headers), text: await readCapped(res), method, pathAndQuery };
  }

  async llm(req: Parameters<EngineHost["llm"]>[0]): Promise<unknown> {
    if (!this.o.ai) throw new ValueError("This workspace has no AI binding, so an AI step can't run.");
    const system = req.json ? `${req.system_prompt ?? ""}\nAnswer with one JSON object and nothing else.`.trim() : req.system_prompt;
    const answer = (await this.o.ai.run(FLOW_MODEL, {
      messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: req.prompt }],
      max_tokens: Math.min(req.max_tokens ?? 4000, 8000),
      temperature: 0.1,
    })) as { response?: unknown };
    const response = answer?.response;
    return { text: typeof response === "string" ? response : JSON.stringify(response ?? ""), model: FLOW_MODEL };
  }

  // -- duplicate keys ("don't do the same record twice") ----------------------

  private key = (stepId: string, key: string) => `${this.o.flowId}|${stepId}|${key}`;

  async dedupe(req: DedupeRequest): Promise<unknown> {
    const id = this.key(req.stepId, req.key);
    if (!req.record) return { seen: (await docOp(this.o.store, { op: "get", kind: "dedupe", id })) !== null };
    return docOp(this.o.store, { op: "claim", kind: "dedupe", id, doc: { run: this.o.runId, at: new Date().toISOString() } });
  }

  async releaseDedupe(req: Omit<DedupeRequest, "record">): Promise<void> {
    const id = this.key(req.stepId, req.key);
    if (req.claimedBefore) {
      const claim = await docOp<{ at: string } | null>(this.o.store, { op: "get", kind: "dedupe", id });
      if (!claim || Date.parse(claim.at) >= Date.parse(req.claimedBefore)) return;
    }
    await docOp(this.o.store, { op: "remove", kind: "dedupe", id });
  }

  async releaseRunKeys(req: { stepIds: string[] }): Promise<void> {
    for (const stepId of req.stepIds) await docOp(this.o.store, { op: "remove", kind: "dedupe", prefix: this.key(stepId, ""), run: this.o.runId });
  }

  // -- runs: src/flows/runs.ts keeps the record, from what the engine returns --

  async pause(_req: PauseRequest): Promise<unknown> {
    return { approval_id: this.o.runId };
  }
  async reportRun(): Promise<void> {}

  async progress(p: { workflowId: string; stepId: string; stepName: string; done: number | null; of: number | null }): Promise<void> {
    if (this.o.runId === "test") return;
    const now = Date.now();
    if (now - this.lastProgressMs < 1500 && !(p.of !== null && p.done === p.of)) return;
    this.lastProgressMs = now;
    try {
      await docOp(this.o.store, {
        op: "update",
        kind: "run",
        id: this.o.runId,
        when: ["running"],
        patch: {
          progress: {
            stepId: p.stepId,
            stepName: p.stepName,
            done: p.done,
            of: p.of,
            updatedAt: new Date(now).toISOString(),
          },
        },
      });
    } catch {
      // Progress is best-effort and never interrupts a run.
    }
  }

  async spill(key: string, value: unknown): Promise<SpillRef> {
    await docOp(this.o.store, { op: "put", kind: "spill", id: key, doc: value });
    return { $spilled: key, bytes: JSON.stringify(value ?? null).length };
  }
  async unspill(ref: SpillRef): Promise<unknown> {
    return docOp(this.o.store, { op: "get", kind: "spill", id: ref.$spilled });
  }

  // -- engine abilities this starter has no service for. Each is one method to write. --
  nangoProxy = unavailable("Connecting through Nango");
  browser = unavailable("Reading a website with a browser");
  webFind = unavailable("Searching the web");
  createDocument = unavailable("Making a Google or Microsoft document");
  readFile = unavailable("Reading a file from a drive");
  message = unavailable("Sending a chat message");
  assistant = unavailable("Asking an assistant");
  customStep = unavailable("Custom code");
}
