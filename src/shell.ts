import { discoverRemoteMcpServer, invokeRemoteMcpTool } from "./mcp.js";
import { sanitizeSlug } from "./store-utils.js";
import type {
  ShellBridgeRecord,
  ShellBridgeWithSecret,
  ShellHistoryEntry,
  StoreFetcher,
  WorkspaceOverview,
} from "./types.js";

async function storeJson<T>(
  store: StoreFetcher,
  origin: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await store.fetch(`https://store${path}${sep}origin=${encodeURIComponent(origin)}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Store error (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export async function testShellBridgeConnection(
  store: StoreFetcher,
  origin: string,
  bridgeId: string,
): Promise<ShellBridgeRecord> {
  const bridge = await storeJson<ShellBridgeWithSecret>(
    store,
    origin,
    `/internal/shell-bridges/${encodeURIComponent(bridgeId)}/secret`,
  );

  let statusText = "unreachable";
  try {
    const res = await fetch(`${bridge.endpointUrl.replace(/\/+$/, "")}/health`, {
      headers: bridge.authToken ? { Authorization: `Bearer ${bridge.authToken}` } : {},
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { hostname?: string; platform?: string };
      statusText = `online (${body.platform || "node"}${body.hostname ? ` · ${body.hostname}` : ""})`;
    } else {
      statusText = `error HTTP ${res.status}`;
    }
  } catch (err) {
    statusText = `error: ${(err as Error).message}`;
  }

  return await storeJson<ShellBridgeRecord>(
    store,
    origin,
    `/internal/shell-bridges/${encodeURIComponent(bridge.id)}/status`,
    {
      method: "POST",
      body: JSON.stringify({ status: statusText }),
    },
  );
}

async function runOnBridge(
  store: StoreFetcher,
  origin: string,
  bridgeSummary: ShellBridgeRecord,
  rawCmd: string,
): Promise<{ output: string; exitCode: number; targetName: string }> {
  const bridge = await storeJson<ShellBridgeWithSecret>(
    store,
    origin,
    `/internal/shell-bridges/${encodeURIComponent(bridgeSummary.id)}/secret`,
  );
  const res = await fetch(`${bridge.endpointUrl.replace(/\/+$/, "")}/exec`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(bridge.authToken ? { Authorization: `Bearer ${bridge.authToken}` } : {}),
    },
    body: JSON.stringify({
      command: rawCmd,
      cwd: bridge.defaultCwd || undefined,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    return {
      output: `Bridge HTTP ${res.status}: ${text}`,
      exitCode: res.status || 1,
      targetName: bridge.name,
    };
  }
  const data = JSON.parse(text) as {
    stdout?: string;
    stderr?: string;
    exitCode?: number;
  };
  const combined = [data.stdout?.trimEnd(), data.stderr?.trimEnd() ? `[stderr]\n${data.stderr.trimEnd()}` : ""]
    .filter(Boolean)
    .join("\n");
  return {
    output: combined || `(completed with exit code ${data.exitCode ?? 0})`,
    exitCode: Number(data.exitCode ?? 0),
    targetName: bridge.name,
  };
}

function helpText(): string {
  return [
    "Autonome OS Workspace Shell — Built-in & BYO Bridge Commands",
    "  help                              Show this command reference",
    "  status                            Show workspace KPIs, MCP & Shell bridge health",
    "  sites                             List published sites and live URLs",
    "  publish <slug>                    Publish a site live",
    "  collections                       List SQLite Data Collections",
    "  records [collectionSlug]          List records in Data Collections",
    "  workflows                         List saved site automation workflows",
    "  mcp list                          List connected remote MCP servers & tools",
    "  mcp discover <id|name>            Refresh tools/list from a remote MCP server",
    "  mcp call <id|name> <tool> [json]  Call any discovered remote MCP tool",
    "  bridges                           List connected BYO Shell Bridges",
    "  shell <cmd>   (or $<cmd>)         Execute command on your active BYO Shell Bridge",
    "  clear                             Clear terminal execution history",
  ].join("\n");
}

export async function executeShellCommand(
  store: StoreFetcher,
  origin: string,
  input: { command: string; bridgeId?: string },
): Promise<ShellHistoryEntry> {
  const started = Date.now();
  const command = String(input.command ?? "").trim();
  if (!command) {
    throw new Error("Command cannot be empty.");
  }

  let mode: ShellHistoryEntry["mode"] = "builtin";
  let targetName: string | null = "workspace";
  let output = "";
  let exitCode = 0;

  try {
    const overview = await storeJson<WorkspaceOverview>(store, origin, "/internal/overview");
    const tokens = command.split(/\s+/);
    const head = tokens[0]!.toLowerCase();

    if (head === "clear") {
      await storeJson(store, origin, "/internal/shell/history", { method: "DELETE" });
      return {
        id: "cleared",
        command,
        mode: "builtin",
        targetName: "workspace",
        output: "Shell history cleared.",
        exitCode: 0,
        durationMs: Date.now() - started,
        createdAt: new Date().toISOString(),
      };
    }

    if (head === "help" || head === "?") {
      output = helpText();
    } else if (head === "status") {
      output = [
        `${overview.workspace.name} — Edge Runtime Active`,
        `Sites: ${overview.stats.publishedSitesCount} | Collections: ${overview.stats.totalCollections} | Records: ${overview.stats.totalRecords}`,
        `Remote MCP Servers: ${overview.stats.connectedMcpCount} (${overview.stats.discoveredMcpToolsCount} tools discovered)`,
        `Shell Bridges: ${overview.stats.shellBridgesCount} | Workflows: ${overview.stats.totalWorkflowsCount}`,
      ].join("\n");
    } else if (head === "sites") {
      output = overview.sites
        .map(
          (s) =>
            `/${s.slug.padEnd(18)} template=${s.templateId.padEnd(16)} brand="${s.config.brandName}" (${s.liveUrl})`,
        )
        .join("\n");
    } else if (head === "publish" && tokens[1]) {
      const slug = sanitizeSlug(tokens[1]);
      const published = await storeJson<{ slug: string; liveUrl: string }>(
        store,
        origin,
        "/internal/sites/publish",
        {
          method: "POST",
          body: JSON.stringify({ slug }),
        },
      );
      output = `Published /${published.slug} live at ${published.liveUrl}`;
    } else if (head === "collections") {
      output = overview.collections
        .map((c) => `${c.slug.padEnd(14)} ${c.name} — ${c.description}`)
        .join("\n");
    } else if (head === "records") {
      const filter = tokens[1]?.toLowerCase();
      const rows = overview.records.filter((r) => !filter || r.collectionSlug === filter);
      output =
        rows.length > 0
          ? rows
              .map(
                (r) =>
                  `${r.id.padEnd(12)} [${r.collectionSlug}] ${r.title} (${r.metric || r.status})`,
              )
              .join("\n")
          : "No matching records found.";
    } else if (head === "workflows") {
      output = overview.workflows
        .map(
          (w) =>
            `${w.id} [${w.siteSlug}] "${w.name}" (${w.triggerType}, runs=${w.runCount})`,
        )
        .join("\n");
    } else if (head === "bridges") {
      output =
        overview.shellBridges.length > 0
          ? overview.shellBridges
              .map(
                (b) =>
                  `${b.id} ${b.name} -> ${b.endpointUrl} (${b.lastStatus || "untested"})`,
              )
              .join("\n")
          : "No BYO Shell Bridges connected yet. Run `node examples/local-shell-bridge/server.mjs` and add its URL in MCP & Shell.";
    } else if (head === "mcp") {
      mode = "mcp";
      const sub = (tokens[1] || "list").toLowerCase();
      if (sub === "list") {
        targetName = "mcp-registry";
        output =
          overview.mcpServers.length > 0
            ? overview.mcpServers
                .map(
                  (s) =>
                    `${s.id} "${s.name}" (${s.endpointUrl}) — ${s.tools.length} tool(s): ${s.tools.map((t) => t.name).join(", ") || "none discovered yet"}`,
                )
                .join("\n")
            : `No external MCP servers connected yet. Built-in server is live at ${origin}/mcp`;
      } else if (sub === "discover" && tokens[2]) {
        const srv = overview.mcpServers.find(
          (s) => s.id === tokens[2] || s.name.toLowerCase() === tokens[2]!.toLowerCase(),
        );
        if (!srv) throw new Error(`MCP server "${tokens[2]}" not found.`);
        targetName = srv.name;
        const updated = await discoverRemoteMcpServer(store, origin, srv.id);
        output = `Discovered ${updated.tools.length} tool(s) from ${updated.name}: ${updated.tools.map((t) => t.name).join(", ") || "none"}`;
      } else if (sub === "call" && tokens[2] && tokens[3]) {
        const rawJson = tokens.slice(4).join(" ").trim();
        const parsedArgs = rawJson ? (JSON.parse(rawJson) as Record<string, unknown>) : {};
        targetName = `${tokens[2]}:${tokens[3]}`;
        const res = await invokeRemoteMcpTool(store, origin, tokens[2], tokens[3], parsedArgs);
        output = JSON.stringify(res.result, null, 2);
      } else {
        exitCode = 1;
        output = "Usage: mcp list | mcp discover <id|name> | mcp call <id|name> <tool> [jsonArgs]";
      }
    } else if (head === "shell" || command.startsWith("$") || input.bridgeId) {
      mode = "bridge";
      const rawCmd =
        head === "shell"
          ? command.slice(5).trim()
          : command.startsWith("$")
            ? command.slice(1).trim()
            : command;
      if (!rawCmd) {
        exitCode = 1;
        output = "Provide a command after `shell `, e.g. `shell git status`.";
      } else {
        const bridge = input.bridgeId
          ? overview.shellBridges.find((b) => b.id === input.bridgeId)
          : overview.shellBridges.find((b) => b.enabled);
        if (!bridge) {
          exitCode = 1;
          targetName = "no-bridge";
          output =
            "No BYO Shell Bridge is connected.\nStart locally: node examples/local-shell-bridge/server.mjs\nExpose via tunnel: cloudflared tunnel --url http://localhost:8788\nThen register it under MCP & Shell -> Connect Shell Bridge.";
        } else {
          const bridgeRes = await runOnBridge(store, origin, bridge, rawCmd);
          output = bridgeRes.output;
          exitCode = bridgeRes.exitCode;
          targetName = bridgeRes.targetName;
        }
      }
    } else {
      exitCode = 1;
      output = `Unknown built-in command "${head}". Type "help" for built-in commands or prefix with "shell ${command}" to run via a connected BYO Shell Bridge.`;
    }
  } catch (err) {
    exitCode = 1;
    output = (err as Error).message;
  }

  return await storeJson<ShellHistoryEntry>(store, origin, "/internal/shell/history", {
    method: "POST",
    body: JSON.stringify({
      command,
      mode,
      targetName,
      output,
      exitCode,
      durationMs: Date.now() - started,
    }),
  });
}
