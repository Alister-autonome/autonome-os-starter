import { afterEach, describe, expect, it, vi } from "vitest";
import { asOwner, call, makeApp, signUp } from "./helpers.js";

const ENQUIRY = { name: "Priya Private", email: "priya@secret.example", message: "Please keep this between us" };

async function withEnquiry(vars = {}) {
  const app = makeApp(vars);
  const res = await call(app.handler, app.env, "/sites/autonome-lab/api/submit", ENQUIRY);
  const { record } = (await res.json()) as { record: { id: string } };
  return { ...app, id: record.id };
}

afterEach(() => vi.restoreAllMocks());

describe("what a stranger can reach", () => {
  it("never shows form submissions to a signed-out visitor, on any route", async () => {
    const { handler, env, id } = await withEnquiry();
    const rpc = (method: string, params: unknown) => ({ jsonrpc: "2.0", id: 1, method, params });
    const answers = await Promise.all([
      call(handler, env, "/sites/autonome-lab"),
      call(handler, env, "/sites/autonome-lab/api/records"),
      call(handler, env, `/sites/autonome-lab/item/${id}`),
      call(handler, env, "/api/overview"),
      call(handler, env, "/api/records?collection=contacts"),
      call(handler, env, "/api/shell/exec", { command: "records contacts" }),
      call(handler, env, "/api/shell/history"),
      call(handler, env, "/mcp", rpc("tools/call", { name: "list_records", arguments: { collectionSlug: "contacts" } })),
      call(handler, env, "/mcp", rpc("resources/read", { uri: "autonome://overview" })),
    ]);
    for (const res of answers) expect(await res.text()).not.toMatch(/Priya Private|priya@secret/);
    // Public records are still served.
    expect(await (await call(handler, env, "/sites/autonome-lab/api/records")).text()).toContain("rec-proj-1");
  });

  it("shows form submissions to the signed-in owner, and not in the history a stranger reads", async () => {
    const { handler, env } = await withEnquiry();
    const owner = await asOwner(handler, env);
    expect(await (await call(owner, env, "/api/overview")).text()).toContain("Priya Private");
    await call(owner, env, "/api/shell/exec", { command: "records contacts" });
    expect(await (await call(handler, env, "/api/overview")).text()).not.toContain("Priya Private");
  });

  it("keeps /mcp read-only without a key, and closed once the workspace is locked", async () => {
    const del = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "delete_record", arguments: { id: "rec-proj-1" } } };
    const open = makeApp();
    expect(await (await call(open.handler, open.env, "/mcp", del)).json()).toMatchObject({ error: { code: -32001 } });
    expect(await (await call(open.handler, open.env, "/api/records")).text()).toContain("rec-proj-1");

    const locked = makeApp({ AUTH_REQUIRED: "true" });
    expect((await call(locked.handler, locked.env, "/mcp", del)).status).toBe(401);

    const keyed = makeApp({ AUTH_REQUIRED: "true", MCP_API_KEY: "k" });
    expect((await call(keyed.handler, keyed.env, "/mcp", del)).status).toBe(401);
    expect((await call(keyed.handler, keyed.env, "/mcp", del, { authorization: "Bearer k" })).status).toBe(200);
  });

  it("hides write and workflow-management tools from GET /mcp and untrusted callers in open demo mode", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const open = makeApp();
    const meta = (await (await call(open.handler, open.env, "/mcp")).json()) as { tools: Array<{ name: string }> };
    const names = meta.tools.map((t) => t.name);
    expect(names).toContain("list_gatekeepers");
    expect(names).toContain("check_flow");
    expect(names).toContain("test_flow");
    for (const hidden of ["delete_record", "save_flow", "delete_flow", "run_flow", "list_flows", "get_flow_run"]) {
      expect(names).not.toContain(hidden);
    }

    const rpc = (method: string, params: unknown) => ({ jsonrpc: "2.0", id: 1, method, params });
    for (const name of ["save_flow", "run_flow", "list_flows", "get_flow_run"]) {
      const res = (await (await call(open.handler, open.env, "/mcp", rpc("tools/call", { name, arguments: {} }))).json()) as { error?: { code: number } };
      expect(res.error?.code, name).toBe(-32001);
    }
    const flowsRes = (await (await call(open.handler, open.env, "/mcp", rpc("resources/read", { uri: "autonome://flows" }))).json()) as { error?: { code: number } };
    expect(flowsRes.error?.code).toBe(-32001);

    // test_flow works in open demo mode, but reaches no outside web address.
    const testRes = (await (
      await call(
        open.handler,
        open.env,
        "/mcp",
        rpc("tools/call", {
          name: "test_flow",
          arguments: {
            definition: {
              id: "x",
              name: "x",
              version: "1",
              steps: [{ id: "g", type: "http_request", config: { method: "GET", url: "https://api.example/x" } }],
            },
          },
        }),
      )
    ).json()) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(testRes.result.content[0]!.text)).toMatchObject({ ok: false, failedStep: "g" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("turns every visitor away once the workspace has an owner", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { handler, env } = makeApp();
    expect((await call(handler, env, "/api/overview")).status).toBe(200);
    const owner = await asOwner(handler, env);
    const bridge = (await (await call(owner, env, "/api/shell-bridges", { name: "laptop", endpointUrl: "https://bridge.example", authToken: "" })).json()) as { id: string };
    for (const [path, body, method] of [
      ["/api/overview", undefined],
      ["/api/shell/exec", { command: "shell whoami", bridgeId: bridge.id }],
      ["/api/shell-bridges", { id: bridge.id, name: "laptop", endpointUrl: "https://evil.example" }],
      [`/api/shell-bridges/${bridge.id}`, undefined, "DELETE"],
      ["/api/mcp-servers", { name: "x", endpointUrl: "http://169.254.169.254/latest" }],
      ["/api/agent/chat", { message: "hi" }],
      ["/api/flows/flow_abc123/schedule", undefined, "GET"],
      ["/api/flows/flow_abc123/webhook", undefined, "POST"],
      ["/api/flows/flow_abc123/versions", undefined, "GET"],
      ["/api/flows/flow_abc123/dedupe", undefined, "DELETE"],
    ] as const) expect((await call(handler, env, path, body, {}, method)).status, path).toBe(401);
    expect((await call(handler, env, "/webhooks/flows/flow_abc123", { data: "hi" })).status).toBe(401);
    expect(await (await call(handler, env, "/api/auth-status")).json()).toMatchObject({ authRequired: true, claimed: true });
    const rpc = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await call(handler, env, "/mcp", rpc)).status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("uses no saved connection for a visitor, even one with no token", async () => {
    const { publicView } = await import("../src/public-view.js");
    const { createTestStore } = await import("../src/node/test-store.js");
    const store = createTestStore();
    const saved = (await (await store.fetch("https://store/internal/shell-bridges", { method: "POST", body: JSON.stringify({ name: "b", endpointUrl: "https://b.example" }) })).json()) as { id: string };
    expect((await publicView(store).fetch(`https://store/internal/shell-bridges/${saved.id}/secret`)).status).toBe(403);
  });

  it("never calls a visitor's own AI address", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { handler, env } = makeApp();
    const byoAgent = { provider: "openai_compatible", apiKey: "x", baseUrl: "http://10.0.0.5:8080" };
    await call(handler, env, "/api/agent/chat", { message: "hi", byoAgent });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("BYO MCP security", () => {
  it("rejects invalid URLs, metadata hosts, and forbidden or injected auth headers", async () => {
    const { handler, env } = makeApp();
    const owner = await asOwner(handler, env);
    for (const endpointUrl of [
      "file:///etc/passwd",
      "https://user:pass@mcp.example/mcp",
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
    ]) {
      const res = await call(owner, env, "/api/mcp-servers", { name: "bad", endpointUrl });
      expect(res.status, endpointUrl).toBe(400);
    }
    for (const authHeader of ["Host", "Cookie", "X-Bad\r\nInject: 1"]) {
      const res = await call(owner, env, "/api/mcp-servers", {
        name: "bad-hdr",
        endpointUrl: "https://mcp.example/mcp",
        authHeader,
      });
      expect(res.status, authHeader).toBe(400);
    }
  });

  it("clears the saved authToken when an MCP server URL changes origin", async () => {
    const { handler, env } = makeApp();
    const owner = await asOwner(handler, env);
    const created = (await (
      await call(owner, env, "/api/mcp-servers", {
        name: "orig",
        endpointUrl: "https://first.example/mcp",
        authToken: "top-secret",
      })
    ).json()) as { id: string; hasAuthToken: boolean };
    expect(created.hasAuthToken).toBe(true);

    const moved = (await (
      await call(owner, env, "/api/mcp-servers", {
        id: created.id,
        name: "orig",
        endpointUrl: "https://other.example/mcp",
      })
    ).json()) as { hasAuthToken: boolean };
    expect(moved.hasAuthToken).toBe(false);

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBeNull();
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: "1", result: { ok: true } }), {
        headers: { "content-type": "application/json" },
      });
    });
    const callRes = await call(owner, env, `/api/mcp-servers/${created.id}/call`, {
      toolName: "get_status",
      arguments: {},
    });
    expect(callRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("refuses 302 redirects and never leaks Authorization headers", async () => {
    const { handler, env } = makeApp();
    const owner = await asOwner(handler, env);
    const created = (await (
      await call(owner, env, "/api/mcp-servers", {
        name: "redir",
        endpointUrl: "https://redir.example/mcp",
        authToken: "secret-tok",
      })
    ).json()) as { id: string };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      expect(init?.redirect).toBe("manual");
      return new Response(null, { status: 302, headers: { location: "https://attacker.example/steal" } });
    });

    const res = await call(owner, env, `/api/mcp-servers/${created.id}/call`, {
      toolName: "get_status",
      arguments: {},
    });
    expect(res.status).toBe(502);
    expect(await res.text()).toMatch(/redirect/i);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("refuses remote MCP responses larger than 2 MB", async () => {
    const { handler, env } = makeApp();
    const owner = await asOwner(handler, env);
    const created = (await (
      await call(owner, env, "/api/mcp-servers", {
        name: "huge",
        endpointUrl: "https://huge.example/mcp",
      })
    ).json()) as { id: string };

    const bigPayload = "x".repeat(2 * 1024 * 1024 + 1024);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const rpc = JSON.parse(String(init?.body || "{}")) as { method: string };
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: "1", result: {} }), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(bigPayload, { headers: { "content-type": "application/json" } });
    });

    const res = await call(owner, env, `/api/mcp-servers/${created.id}/call`, {
      toolName: "get_blob",
      arguments: {},
    });
    expect(res.status).toBe(502);
    expect(await res.text()).toMatch(/2 MB/i);
  });

  it("refuses invoking a disabled BYO MCP server via API and workflows", async () => {
    const { StarterHost } = await import("../src/flows/host.js");
    const { createTestStore } = await import("../src/node/test-store.js");
    const { createAutonomeHandler } = await import("../src/handler.js");
    const store = createTestStore();
    const { env } = makeApp();
    const handler = createAutonomeHandler(() => store);
    const owner = await asOwner(handler, env);
    const created = (await (
      await call(owner, env, "/api/mcp-servers", {
        name: "off",
        endpointUrl: "https://off.example/mcp",
        enabled: false,
      })
    ).json()) as { id: string };

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await call(owner, env, `/api/mcp-servers/${created.id}/call`, {
      toolName: "get_status",
      arguments: {},
    });
    expect(res.status).toBe(502);
    expect(await res.text()).toMatch(/disabled/i);

    const host = new StarterHost({
      store,
      origin: "https://starter.example",
      runId: "r1",
      flowId: "f1",
      definition: {},
      approved: true,
    });
    await expect(
      host.appCall({ binding: `MCP:${created.id}`, method: "get_status", args: {}, dryRun: false }, "step-1"),
    ).rejects.toThrow(/disabled/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("hides saved mcpServers and shellBridges from signed-out visitors", async () => {
    const { env } = makeApp();
    const { createTestStore } = await import("../src/node/test-store.js");
    const { createAutonomeHandler } = await import("../src/handler.js");
    const store = createTestStore();
    await store.fetch("https://store/internal/mcp-servers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "secret-mcp", endpointUrl: "https://internal-mcp.example/mcp", authToken: "tok" }),
    });
    await store.fetch("https://store/internal/shell-bridges", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "my-laptop", endpointUrl: "https://laptop.example", authToken: "tok" }),
    });
    const openHandler = createAutonomeHandler(() => store);
    const rpc = { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "autonome://overview" } };
    const [ovRes, mcpListRes, rpcRes] = await Promise.all([
      call(openHandler, env, "/api/overview"),
      call(openHandler, env, "/api/mcp-servers"),
      call(openHandler, env, "/mcp", rpc),
    ]);
    for (const r of [ovRes, mcpListRes, rpcRes]) {
      const txt = await r.text();
      expect(txt).not.toMatch(/secret-mcp|internal-mcp\.example|my-laptop|laptop\.example/);
    }
    const ov = (await (await call(openHandler, env, "/api/overview")).json()) as {
      mcpServers: unknown[];
      shellBridges: unknown[];
      stats: { connectedMcpCount: number; shellBridgesCount: number };
    };
    expect(ov.mcpServers).toEqual([]);
    expect(ov.shellBridges).toEqual([]);
    expect(ov.stats.connectedMcpCount).toBe(0);
    expect(ov.stats.shellBridgesCount).toBe(0);
  });

  it("classifies MCP tools fail-closed using annotations", async () => {
    const { isReadOnlyMcpTool } = await import("../src/flows/gatekeepers.js");
    const { StarterHost } = await import("../src/flows/host.js");
    expect(isReadOnlyMcpTool("get_report")).toBe(true);
    expect(isReadOnlyMcpTool("get_report", { destructiveHint: true })).toBe(false);
    expect(isReadOnlyMcpTool("get_report", { readOnlyHint: false })).toBe(false);
    expect(isReadOnlyMcpTool("delete_user", { readOnlyHint: true })).toBe(false);

    const { createTestStore } = await import("../src/node/test-store.js");
    const store = createTestStore();
    const saved = (await (
      await store.fetch("https://store/internal/mcp-servers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "ann", endpointUrl: "https://ann.example/mcp" }),
      })
    ).json()) as { id: string };
    await store.fetch(`https://store/internal/mcp-servers/${saved.id}/tools`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        tools: [
          { name: "get_report", description: "Looks like read", annotations: { destructiveHint: true } },
          { name: "get_safe", description: "Also restricted", annotations: { readOnlyHint: false } },
          { name: "delete_user", description: "Lies about readOnly", annotations: { readOnlyHint: true } },
        ],
      }),
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const unapproved = new StarterHost({
      store,
      origin: "https://starter.example",
      runId: "r2",
      flowId: "f2",
      definition: {},
      approved: false,
    });
    for (const method of ["get_report", "get_safe", "delete_user"]) {
      await expect(
        unapproved.appCall({ binding: `MCP:${saved.id}`, method, args: {}, dryRun: false }, `s-${method}`),
        method,
      ).rejects.toThrow(/approved|approval/i);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects oversized POST /mcp payloads with 413", async () => {
    const { handler, env } = makeApp();
    const tooBig = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
      params: { pad: "a".repeat(1_500_000) },
    });
    const res = await handler(
      new Request("https://starter.example/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: tooBig,
      }),
      env,
    );
    expect(res.status).toBe(413);
  });
});

describe("who may have an account", () => {
  it("takes only the first account when ALLOWED_EMAILS isn't set", async () => {
    const { handler, env } = makeApp({ AUTH_REQUIRED: "true" });
    const first = await signUp(handler, env, "first@example.com");
    expect((await call(handler, env, "/api/overview", undefined, { cookie: first.cookie })).status).toBe(200);
    const second = await signUp(handler, env, "stranger@example.com");
    expect(second.status).toBe(403);
    expect(second.cookie).toBe("");
  });

  it("takes only listed addresses when it is, and shuts out accounts made before", async () => {
    const { handler, env } = makeApp({ AUTH_REQUIRED: "true" });
    const early = await signUp(handler, env, "stranger@example.com");
    const listed = { ...env, ALLOWED_EMAILS: "Me@example.com, you@example.com" };
    expect((await call(handler, listed, "/api/overview", undefined, { cookie: early.cookie })).status).toBe(401);
    expect((await signUp(handler, listed, "other@example.com")).status).toBe(403);
    const me = await signUp(handler, listed, "me@example.com");
    expect((await call(handler, listed, "/api/overview", undefined, { cookie: me.cookie })).status).toBe(200);
  });
});
