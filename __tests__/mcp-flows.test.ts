import { describe, expect, it } from "vitest";
import type { BuiltChart } from "../src/flows/charts.js";
import type { Flow, Run, TestResult } from "../src/flows/runs.js";
import type { AutonomeEnv, DataRecord } from "../src/types.js";
import { asOwner, call, makeApp } from "./helpers.js";

type Handler = (request: Request, env: AutonomeEnv) => Promise<Response>;

interface RpcResponse<T = unknown> {
  result?: T;
  error?: { code: number; message: string };
}

interface ToolPayload<T> {
  isError?: boolean;
  error?: string;
  rpcError?: { code: number; message: string };
  data?: T;
}

const KEY = "agent-mcp-secret";
const AUTH = { authorization: `Bearer ${KEY}` };

async function mcpRpc<T>(handler: Handler, env: AutonomeEnv, method: string, params: Record<string, unknown> = {}) {
  const res = await call(handler, env, "/mcp", { jsonrpc: "2.0", id: 1, method, params }, AUTH);
  return (await res.json()) as RpcResponse<T>;
}

async function mcpTool<T>(handler: Handler, env: AutonomeEnv, name: string, args: Record<string, unknown> = {}): Promise<ToolPayload<T>> {
  const body = await mcpRpc<{ isError?: boolean; content: Array<{ text: string }> }>(handler, env, "tools/call", { name, arguments: args });
  if (body.error) return { rpcError: body.error };
  const text = body.result!.content[0]!.text;
  const isError = Boolean(body.result?.isError);
  if (isError) return { isError, error: text };
  return { isError, data: JSON.parse(text) as T };
}

const SAMPLE_CSV = `Full Name,Email,Amount
Ann Lee,ann@acme.example,"$1,200.00"
Bob Chan,,$50.00
Cat Diaz,cat@cobalt.example,$300.00
`;

describe("collaborative MCP workflow toolset", () => {
  it("lets an agent discover, check, chart, test, save, and run a workflow while only the human owner can approve", async () => {
    const app = makeApp({ AUTH_REQUIRED: "true", MCP_API_KEY: KEY });
    const owner = await asOwner(app.handler, app.env);

    // Confirm no approval tool is exposed to agents.
    const listed = await mcpRpc<{ tools: Array<{ name: string }> }>(app.handler, app.env, "tools/list");
    const toolNames = listed.result!.tools.map((t) => t.name);
    expect(toolNames).toContain("save_flow");
    expect(toolNames).toContain("run_flow");
    expect(toolNames.some((n) => /approve|decide/i.test(n))).toBe(false);

    // 1. Discover gatekeepers (including CONVERT.makeChart).
    const gk = await mcpTool<{ gatekeepers: Array<{ binding: string; methods: Array<{ name: string }> }> }>(
      app.handler,
      app.env,
      "list_gatekeepers",
    );
    expect(gk.isError).toBe(false);
    const convert = gk.data!.gatekeepers.find((g) => g.binding === "CONVERT")!;
    expect(convert.methods.some((m) => m.name === "makeChart")).toBe(true);

    // 2. Check a draft without approval — gets needsApproval pointing at the write step.
    const draftSteps = [
      { id: "read", name: "Read CSV", type: "app_call", config: { binding: "CONVERT", method: "readTable", args: { text: "{{ inputs.data }}", format: "auto" } } },
      { id: "tidy", name: "Tidy", type: "app_call", config: { binding: "CONVERT", method: "mapColumns", args: { rows: "{{ steps.read.output.result.rows }}", columns: [{ from: "Full Name", to: "name", type: "text" }, { from: "Email", to: "email", type: "text" }, { from: "Amount", to: "amount", type: "number" }] } } },
      { id: "usable", name: "Has email", type: "filter", config: { input: "{{ steps.tidy.output.result.rows }}", condition: { field: "email", operator: "contains", value: "@" } } },
      { id: "chart", name: "Chart amounts", type: "app_call", config: { binding: "CONVERT", method: "makeChart", args: { rows: "{{ steps.usable.output.items }}", chart_type: "bar", label_column: "name", value_column: "amount", title: "Valid leads by amount" } } },
      { id: "save", name: "Save contacts", type: "app_call", config: { binding: "WORKSPACE", method: "saveRecords", args: { rows: "{{ steps.usable.output.items }}", collection: "contacts", title: "name", subtitle: "email" } } },
    ];
    const draftDef = { id: "draft", name: "Agent Lead Import", version: "1", inputs: { required: ["data"] }, steps: draftSteps };
    const badCheck = await mcpTool<{ ok: boolean; needsApproval: string | null }>(app.handler, app.env, "check_flow", { definition: draftDef });
    expect(badCheck.data).toMatchObject({ ok: false, needsApproval: "save" });

    // 3. Add await_approval before save, re-check, and dry-run test.
    const goodDef = {
      ...draftDef,
      steps: [
        ...draftSteps.slice(0, 4),
        { id: "ok", name: "Ask owner", type: "await_approval", config: { prompt: "Import {{ steps.usable.output.count }} contacts?" } },
        draftSteps[4],
      ],
    };
    const goodCheck = await mcpTool<{ ok: boolean }>(app.handler, app.env, "check_flow", { definition: goodDef });
    expect(goodCheck.data!.ok).toBe(true);

    const tested = await mcpTool<TestResult>(app.handler, app.env, "test_flow", { definition: goodDef, inputs: { data: SAMPLE_CSV } });
    expect(tested.data!.ok).toBe(true);
    const chartStep = tested.data!.steps.chart as { output: { result: BuiltChart } };
    expect(chartStep.output.result.chart.points).toEqual([
      { label: "Ann Lee", value: 1200 },
      { label: "Cat Diaz", value: 300 },
    ]);
    expect((tested.data!.steps.save as { output: { simulated: boolean } }).output.simulated).toBe(true);

    // 4. Save the workflow via MCP and verify list_flows / get_flow / resources.
    const saved = await mcpTool<{ flow: Flow; created: boolean }>(app.handler, app.env, "save_flow", {
      definition: goodDef,
      sample: { data: SAMPLE_CSV },
    });
    expect(saved.data!.created).toBe(true);
    const flowId = saved.data!.flow.id;

    const flows = await mcpTool<Flow[]>(app.handler, app.env, "list_flows");
    expect(flows.data!.some((f) => f.id === flowId)).toBe(true);
    const gotFlow = await mcpTool<Flow>(app.handler, app.env, "get_flow", { id: flowId });
    expect(gotFlow.data!.definition.name).toBe("Agent Lead Import");

    const resList = await mcpRpc<{ resources: Array<{ uri: string }> }>(app.handler, app.env, "resources/list");
    expect(resList.result!.resources.some((r) => r.uri === "autonome://flows")).toBe(true);
    expect(resList.result!.resources.some((r) => r.uri === `autonome://flows/${flowId}`)).toBe(true);
    const resFlow = await mcpRpc<{ contents: Array<{ text: string }> }>(app.handler, app.env, "resources/read", {
      uri: `autonome://flows/${flowId}`,
    });
    expect((JSON.parse(resFlow.result!.contents[0]!.text) as Flow).id).toBe(flowId);

    // 5. Run via MCP — pauses for human approval, writes nothing yet.
    const started = await mcpTool<{ run: Run; requiresHumanApproval: boolean }>(app.handler, app.env, "run_flow", { flowId });
    expect(started.data!.requiresHumanApproval).toBe(true);
    const runId = started.data!.run.id;
    expect(started.data!.run.status).toBe("waiting");
    expect(started.data!.run.startedBy).toBe("mcp-agent");

    const beforeRecords = (await (await call(owner, app.env, "/api/records?collection=contacts")).json()) as {
      records: DataRecord[];
    };
    expect(beforeRecords.records.filter((r) => r.badge === "Imported")).toHaveLength(0);

    // Cannot delete while run is waiting.
    const blockedDel = await mcpTool<{ deleted: boolean }>(app.handler, app.env, "delete_flow", { id: flowId });
    expect(blockedDel.isError).toBe(true);
    expect(blockedDel.error).toMatch(/waiting/i);

    // 6. Owner approves in the Studio API.
    expect((await call(owner, app.env, `/api/flow-runs/${runId}/decide`, { approve: true })).status).toBe(200);

    // 7. Agent inspects the completed run via tool and resource.
    const runs = await mcpTool<Run[]>(app.handler, app.env, "list_flow_runs", { flowId, status: "succeeded" });
    expect(runs.data!.some((r) => r.id === runId)).toBe(true);
    const finished = await mcpTool<Run & { steps: Record<string, { output: { result: { saved: number } } }> }>(
      app.handler,
      app.env,
      "get_flow_run",
      { id: runId },
    );
    expect(finished.data!.status).toBe("succeeded");
    expect(finished.data!.steps.save!.output.result.saved).toBe(2);
    const resRun = await mcpRpc<{ contents: Array<{ text: string }> }>(app.handler, app.env, "resources/read", {
      uri: `autonome://runs/${runId}`,
    });
    expect((JSON.parse(resRun.result!.contents[0]!.text) as Run).status).toBe("succeeded");

    const afterRecords = (await (await call(owner, app.env, "/api/records?collection=contacts")).json()) as {
      records: DataRecord[];
    };
    expect(afterRecords.records.filter((r) => r.badge === "Imported")).toHaveLength(2);

    // 8. Delete succeeds once run has finished.
    const deleted = await mcpTool<{ deleted: boolean }>(app.handler, app.env, "delete_flow", { id: flowId });
    expect(deleted.data).toEqual({ deleted: true });
  });
});
