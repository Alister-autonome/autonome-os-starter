# Autonome OS Starter

**An open-source Cloudflare Workers agentic studio with Bring-Your-Own MCP, Shell Bridge, SQLite Durable Object collections, and an AI Website Studio.**

Built as a clean, forkable starter repository and companion base for the **Autonome YouTube Tutorial** — deploy once to your own Cloudflare account, connect your own remote MCP servers and local terminal shell, and customize websites or workflows with Cloudflare Workers AI or your own OpenAI / Anthropic agent key.

---

## Architecture

```mermaid
flowchart LR
  User["Browser Studio UI (Light/Dark + Shell + ⌘K)"] --> Worker["Cloudflare Worker (src/index.ts)"]
  ExternalMCP["Claude Desktop / Cursor / Antigravity"] -->|"POST /mcp (JSON-RPC 2.0)"| Worker
  Worker --> DO["SQLite Durable Object (WorkspaceStore)"]
  Worker -->|"Workers AI or BYO LLM"| Agent["AI Agent & Workflows (src/agent.ts)"]
  Worker -->|"Streamable HTTP / SSE"| RemoteMCP["BYO Remote MCP Servers"]
  Worker -->|"Bearer HTTP + cloudflared"| Bridge["BYO Local Shell Bridge (examples/local-shell-bridge)"]
  Worker --> LiveSites["Published Sites (/sites/:slug)"]
```

### What's Inside

- **Zero External Databases:** One SQLite-backed Durable Object (`WorkspaceStore`) stores Collections, Records, Published Sites, persisted AI Chat Threads, Site Workflows, Registered MCP Servers, Shell Bridges, and Terminal History.
- **Built-in MCP Server (`/mcp`):** Expose workspace tools (`switch_template`, `update_site_config`, `upsert_record`, `publish_site`, etc.) to Claude Desktop, Cursor, or any MCP client. Optionally lock down with `wrangler secret put MCP_API_KEY`.
- **Bring Your Own MCP Servers (`src/mcp.ts`):** Register any Streamable HTTP / JSON-RPC MCP endpoint, run live `tools/list` discovery (JSON + SSE), invoke tools directly in the UI or Shell (`mcp call ...`), and make those tools available to your AI Studio Agent.
- **Bring Your Own Shell (`src/shell.ts` + `examples/local-shell-bridge/server.mjs`):** Toggle the built-in `>_ Shell` terminal drawer (`Ctrl+\``) anywhere in the UI, or run commands on your laptop/VPS via the zero-dependency Node bridge script + `cloudflared tunnel`.
- **6 Starter Site Templates (`src/templates.ts`):** `atelier-studio`, `saas-prism`, `obsidian-noir`, `directory-hub`, `founder-folio`, and `kinetic-launch` — synced live to SQLite Data Collections and editable with Workers AI or your own OpenAI/Anthropic key.

---

## Quickstart (Local Dev & Tests)

> **Prerequisites:** Node.js `>=22`, `pnpm` (`>=10`), and a free Cloudflare account if you choose to deploy.

```bash
git clone https://github.com/Alister-autonome/autonome-os-starter.git
cd autonome-os-starter
pnpm install
pnpm run test
pnpm run dev
```

Open **`http://localhost:8787`** — no login gate, everything works immediately out of the box.

---

## Deploy to Cloudflare Workers

`wrangler.jsonc` intentionally omits `account_id`, so deploying targets **your** authenticated Cloudflare account:

```bash
pnpm wrangler login
pnpm run deploy
```

### Optional Secrets

Lock down the built-in `/mcp` endpoint with a Bearer API key:

```bash
pnpm wrangler secret put MCP_API_KEY
```

---

## Connecting External Clients to Your Worker's `/mcp` Endpoint

Add this to **Claude Desktop**, **Cursor**, or any MCP client config (replace URL with your `workers.dev` URL):

```json
{
  "mcpServers": {
    "autonome-os": {
      "url": "https://your-worker.your-subdomain.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_OPTIONAL_MCP_API_KEY"
      }
    }
  }
}
```

---

## Connecting Your Own Local Shell Bridge (Tutorial Walkthrough)

In terminal 1, start the included zero-dependency Node bridge:

```bash
node examples/local-shell-bridge/server.mjs
```

It prints a one-time **Bearer Token** (or set `BRIDGE_TOKEN=my-secret` and `BRIDGE_ALLOWLIST=git,ls,npm,pnpm,node`).

In terminal 2, expose it with Cloudflare Quick Tunnel:

```bash
cloudflared tunnel --url http://localhost:8788
```

In the Studio UI:
1. Open **MCP & Shell → BYO Shell Bridges → + Connect Shell Bridge**.
2. Paste your `trycloudflare.com` URL and Bearer Token.
3. Toggle **`>_ Shell`** (`` Ctrl+` ``) and run `shell ls -la` or ask the AI Agent to run a diagnostic command!

---

## Project Structure

| File | Purpose |
| :--- | :--- |
| `src/index.ts` | Cloudflare Worker HTTP router (`/`, `/mcp`, `/sites/:slug`, `/api/*`) |
| `src/store.ts` | `WorkspaceStore` SQLite Durable Object & `/internal/*` API |
| `src/memory-store.ts` | Fast in-memory store mirror used by Vitest end-to-end tests |
| `src/mcp.ts` | Built-in Streamable HTTP `/mcp` server + BYO Remote MCP client |
| `src/shell.ts` | Built-in Workspace CLI + BYO Shell Bridge HTTP forwarder |
| `src/agent.ts` | Workers AI + BYO OpenAI/Anthropic agent & workflow runner |
| `src/templates.ts` | 6 starter HTML templates, WCAG contrast & XSS sanitization |
| `src/ui.ts` | Single-file Light/Dark Studio UI, Shell drawer & `⌘K` palette |
| `examples/local-shell-bridge/server.mjs` | Zero-dependency Node.js companion shell bridge |

---

## License

MIT — see [LICENSE](./LICENSE).
