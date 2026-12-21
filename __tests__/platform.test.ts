import { afterEach, describe, expect, it, vi } from "vitest";
import { createAutonomeHandler } from "../src/handler.js";
import { createTestStore } from "../src/node/test-store.js";
import { asOwner } from "./helpers.js";
import type { AutonomeEnv, WorkersAiBinding } from "../src/types.js";

function makeTestEnv(options?: {
  aiResponse?: string;
  mcpApiKey?: string;
  authRequired?: boolean;
  betterAuthSecret?: string;
}) {
  const store = createTestStore();
  const ai: WorkersAiBinding = {
    async run() {
      return { response: options?.aiResponse || '{"reply":"Done","actions":[]}' };
    },
  };
  const env: AutonomeEnv = {
    WORKSPACE_STORE: {} as DurableObjectNamespace,
    AI: ai,
    WORKSPACE_NAME: "Autonome OS",
    WORKSPACE_TAGLINE: "Bring Your Own MCP & Shell",
    ...(options?.mcpApiKey ? { MCP_API_KEY: options.mcpApiKey } : {}),
    ...(options?.authRequired ? { AUTH_REQUIRED: "true" } : {}),
    ...(options?.betterAuthSecret ? { BETTER_AUTH_SECRET: options.betterAuthSecret } : {}),
  };
  const handler = createAutonomeHandler(() => store);
  return { handler, env };
}

function extractCookies(res: Response): string {
  const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
  const raw =
    typeof anyHeaders.getSetCookie === "function"
      ? anyHeaders.getSetCookie()
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie")!]
        : [];
  return raw
    .map((c) => c.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Autonome OS Starter end-to-end Worker", () => {
  it("serves Studio HTML cleanly with valid parseable inline client JavaScript", async () => {
    const { handler, env } = makeTestEnv();
    const res = await handler(new Request("https://starter.example/"), env);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Autonome OS");
    expect(html).toContain("--s2-brand: #f5a524");
    expect(html).toContain("Waiting for you");
    expect(html).toContain("MCP &amp; Connections");
    expect(html).toContain("Workflows");
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();
  });

  it("serves published sites, item detail pages, and captures submissions into contacts collection", async () => {
    const { handler, env } = makeTestEnv();

    const siteRes = await handler(new Request("https://starter.example/sites/autonome-lab"), env);
    expect(siteRes.status).toBe(200);
    expect(await siteRes.text()).toContain("Autonome Lab");

    const itemRes = await handler(
      new Request("https://starter.example/sites/autonome-lab/item/rec-proj-1"),
      env,
    );
    expect(itemRes.status).toBe(200);
    expect(await itemRes.text()).toContain("Autonomous Research Pipeline");

    const submitRes = await handler(
      new Request("https://starter.example/sites/autonome-lab/api/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Alex Rivera",
          email: "alex@builder.dev",
          message: "Excited to try the starter repo!",
        }),
      }),
      env,
    );
    expect(submitRes.status).toBe(201);

    const owner = await asOwner(handler, env);
    const ovRes = await owner(new Request("https://starter.example/api/overview"), env);
    const ov = (await ovRes.json()) as {
      records: Array<{ collectionSlug: string; title: string }>;
    };
    expect(ov.records.some((r) => r.collectionSlug === "contacts" && r.title === "Alex Rivera")).toBe(true);
  });

  it("exposes the built-in Streamable HTTP /mcp server and enforces optional MCP_API_KEY", async () => {
    const { handler, env } = makeTestEnv({ mcpApiKey: "secret-mcp-key" });

    const unauth = await handler(
      new Request("https://starter.example/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env,
    );
    expect(unauth.status).toBe(401);

    const authHeaders = {
      "content-type": "application/json",
      Authorization: "Bearer secret-mcp-key",
    };

    const listRes = await handler(
      new Request("https://starter.example/mcp", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      }),
      env,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listBody.result.tools.some((t) => t.name === "update_site_config")).toBe(true);

    const callRes = await handler(
      new Request("https://starter.example/mcp", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "update_site_config",
            arguments: { slug: "autonome-lab", brandName: "MCP Renamed Studio", publish: true },
          },
        }),
      }),
      env,
    );
    expect(callRes.status).toBe(200);

    const live = await handler(new Request("https://starter.example/sites/autonome-lab"), env);
    expect(await live.text()).toContain("MCP Renamed Studio");
  });

  it("discovers tools from a BYO remote MCP server (including SSE responses) and invokes them", async () => {
    const app = makeTestEnv();
    const { env } = app;
    const handler = await asOwner(app.handler, env);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const rpc = JSON.parse(String(init?.body || "{}")) as { id: string; method: string; params?: { name?: string } };
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { capabilities: {} } }), {
          headers: { "content-type": "application/json" },
        });
      }
      if (rpc.method === "tools/list") {
        const sse = `event: message\ndata: ${JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            tools: [{ name: "deploy_status", description: "Check cluster status" }],
          },
        })}\n\n`;
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: { content: [{ type: "text", text: "Cluster healthy (green)" }] },
        }),
        { headers: { "content-type": "application/json" } },
      );
    });

    const addRes = await handler(
      new Request("https://starter.example/api/mcp-servers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "remote-ops",
          endpointUrl: "https://remote-mcp.example/mcp",
          authToken: "tok-123",
        }),
      }),
      env,
    );
    expect(addRes.status).toBe(201);
    const server = (await addRes.json()) as { id: string; hasAuthToken: boolean };
    expect(server.hasAuthToken).toBe(true);

    const discRes = await handler(
      new Request(`https://starter.example/api/mcp-servers/${server.id}/discover`, { method: "POST" }),
      env,
    );
    expect(discRes.status).toBe(200);
    const discovered = (await discRes.json()) as { tools: Array<{ name: string }> };
    expect(discovered.tools[0]?.name).toBe("deploy_status");

    const callRes = await handler(
      new Request(`https://starter.example/api/mcp-servers/${server.id}/call`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ toolName: "deploy_status", arguments: {} }),
      }),
      env,
    );
    expect(callRes.status).toBe(200);
    const callData = (await callRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(callData.result.content[0]?.text).toContain("Cluster healthy");
  });

  it("executes built-in Workspace Shell commands and forwards shell <cmd> to a connected Shell Bridge", async () => {
    const app = makeTestEnv();
    const { env } = app;
    const handler = await asOwner(app.handler, env);

    const builtinRes = await handler(
      new Request("https://starter.example/api/shell/exec", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: "sites" }),
      }),
      env,
    );
    expect(builtinRes.status).toBe(200);
    const builtinData = (await builtinRes.json()) as { output: string; exitCode: number };
    expect(builtinData.exitCode).toBe(0);
    expect(builtinData.output).toContain("autonome-lab");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const target = String(url);
      expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer bridge-secret");
      if (target.endsWith("/exec")) {
        return new Response(
          JSON.stringify({ stdout: "README.md\npackage.json\n", stderr: "", exitCode: 0 }),
          { headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true, platform: "linux", hostname: "devbox" }), {
        headers: { "content-type": "application/json" },
      });
    });

    await handler(
      new Request("https://starter.example/api/shell-bridges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "devbox",
          endpointUrl: "https://bridge.example",
          authToken: "bridge-secret",
        }),
      }),
      env,
    );

    const execRes = await handler(
      new Request("https://starter.example/api/shell/exec", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: "shell ls -1" }),
      }),
      env,
    );
    expect(execRes.status).toBe(200);
    const execData = (await execRes.json()) as { mode: string; output: string; exitCode: number };
    expect(execData.mode).toBe("bridge");
    expect(execData.exitCode).toBe(0);
    expect(execData.output).toContain("README.md");
  });

  it("persists site AI chat threads and runs site workflows via /api/workflows/:id/run", async () => {
    const aiPayload = JSON.stringify({
      reply: "Updated pulse-launch to obsidian-noir gold.",
      actions: [
        { tool: "switch_template", args: { templateId: "obsidian-noir" } },
        { tool: "update_site_config", args: { accentColor: "#d4af37" } },
        { tool: "publish_site", args: {} },
      ],
    });
    const { handler, env } = makeTestEnv({ aiResponse: aiPayload });

    const thrRes = await handler(
      new Request("https://starter.example/api/sites/pulse-launch/threads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Noir Redesign" }),
      }),
      env,
    );
    expect(thrRes.status).toBe(201);
    const thr = (await thrRes.json()) as { id: string };

    const wfRes = await handler(
      new Request("https://starter.example/api/sites/pulse-launch/workflows", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Dark Flagship Workflow",
          prompt: "Switch to obsidian-noir and publish",
        }),
      }),
      env,
    );
    expect(wfRes.status).toBe(201);
    const wf = (await wfRes.json()) as { id: string };

    const runRes = await handler(
      new Request(`https://starter.example/api/workflows/${wf.id}/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: thr.id }),
      }),
      env,
    );
    expect(runRes.status).toBe(200);
    const runData = (await runRes.json()) as {
      workflow: { runCount: number };
      activeSite: { templateId: string };
      messages: Array<{ role: string; content: string }>;
    };
    expect(runData.workflow.runCount).toBe(1);
    expect(runData.activeSite.templateId).toBe("obsidian-noir");
    expect(runData.messages.some((m) => m.role === "assistant" && m.content.includes("obsidian-noir gold"))).toBe(true);
  });

  it("lets the AI agent invoke connected BYO remote MCP tools during chat", async () => {
    const aiPayload = JSON.stringify({
      reply: "Checked remote CRM via MCP tool.",
      actions: [
        {
          tool: "call_mcp_tool",
          args: { serverName: "remote-crm", toolName: "sync_leads", arguments: { limit: 5 } },
        },
      ],
    });
    const app = makeTestEnv({ aiResponse: aiPayload });
    const { env } = app;
    const handler = await asOwner(app.handler, env);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const rpc = JSON.parse(String(init?.body || "{}")) as { id: string; method: string };
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: { synced: 5 },
        }),
        { headers: { "content-type": "application/json" } },
      );
    });

    await handler(
      new Request("https://starter.example/api/mcp-servers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "remote-crm",
          endpointUrl: "https://crm-mcp.example/mcp",
        }),
      }),
      env,
    );

    const chatRes = await handler(
      new Request("https://starter.example/api/agent/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Sync 5 leads via remote-crm MCP" }),
      }),
      env,
    );
    expect(chatRes.status).toBe(200);
    const chatData = (await chatRes.json()) as {
      executedActions: Array<{ tool: string; ok: boolean; summary: string }>;
    };
    expect(chatData.executedActions[0]?.tool).toBe("call_mcp_tool");
    expect(chatData.executedActions[0]?.ok).toBe(true);
    expect(chatData.executedActions[0]?.summary).toContain("remote-crm.sync_leads");
  });

  it("exposes /api/health diagnostics and enforces BetterAuth signup, session & AUTH_REQUIRED protection", async () => {
    const { handler, env } = makeTestEnv({
      authRequired: true,
      betterAuthSecret: "super-long-test-secret-for-better-auth-12345",
    });

    const healthRes = await handler(new Request("https://starter.example/api/health"), env);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      designSystem: string;
      auth: { provider: string; authRequired: boolean; customSecretConfigured: boolean };
    };
    expect(health.ok).toBe(true);
    expect(health.designSystem).toBe("Adobe Spectrum 2");
    expect(health.auth.provider).toBe("better-auth");
    expect(health.auth.authRequired).toBe(true);
    expect(health.auth.customSecretConfigured).toBe(true);

    // Unauthenticated /api/overview is blocked when AUTH_REQUIRED=true
    const unauthOv = await handler(new Request("https://starter.example/api/overview"), env);
    expect(unauthOv.status).toBe(401);

    // Sign up a real BetterAuth user backed by WorkspaceStore
    const signupRes = await handler(
      new Request("https://starter.example/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", Origin: "https://starter.example" },
        body: JSON.stringify({
          name: "Alex Tutorial",
          email: "alex@autonome.dev",
          password: "password12345",
        }),
      }),
      env,
    );
    expect(signupRes.status).toBe(200);
    const cookieHeader = extractCookies(signupRes);
    expect(cookieHeader).toContain("better-auth.session_token");

    // Authenticated request with session cookie succeeds
    const authOv = await handler(
      new Request("https://starter.example/api/overview", {
        headers: { cookie: cookieHeader },
      }),
      env,
    );
    expect(authOv.status).toBe(200);

    // Sign out clears session, then sign-in works again
    const signoutRes = await handler(
      new Request("https://starter.example/api/auth/sign-out", {
        method: "POST",
        headers: { cookie: cookieHeader, Origin: "https://starter.example" },
      }),
      env,
    );
    expect(signoutRes.status).toBe(200);

    const signinRes = await handler(
      new Request("https://starter.example/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", Origin: "https://starter.example" },
        body: JSON.stringify({
          email: "alex@autonome.dev",
          password: "password12345",
        }),
      }),
      env,
    );
    expect(signinRes.status).toBe(200);
    expect(extractCookies(signinRes)).toContain("better-auth.session_token");
  });
});
