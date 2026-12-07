# Autonome OS Starter

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter)

**An open-source Cloudflare Workers agentic studio with Bring-Your-Own MCP, Shell Bridge, SQLite Durable Object collections, and an AI Website Studio.**

Built as a clean, forkable starter repository and companion base for the **Autonome YouTube Tutorial** — deploy once to your own Cloudflare account in under 3 minutes (no terminal required), connect your own MCP servers and Shell, and customize websites or workflows with Cloudflare Workers AI or your own OpenAI / Anthropic key.

---

## Architecture

```mermaid
flowchart LR
  User["Browser Studio UI (Light/Dark + Shell + ⌘K)"] --> Worker["Cloudflare Worker (src/index.ts -> src/handler.ts)"]
  ExternalMCP["Claude Desktop / Cursor / VS Code / Antigravity"] -->|"POST /mcp (JSON-RPC 2.0)"| Worker
  Worker --> DO["SQLite Durable Object (WorkspaceStore)"]
  Worker -->|"Workers AI or BYO LLM"| Agent["AI Agent & Workflows (src/agent.ts)"]
  Worker -->|"Streamable HTTP / SSE"| RemoteMCP["BYO Remote MCP & Cloudflare MCP Servers"]
  Worker -->|"Bearer HTTP + cloudflared"| Bridge["BYO Local Shell Bridge (examples/local-shell-bridge)"]
  Worker --> LiveSites["Published Sites (/sites/:slug)"]
```

### What's Included

- **Zero External Databases:** One SQLite-backed Durable Object (`WorkspaceStore`) stores Collections, Records, Published Sites, persisted AI Chat Threads, Site Workflows, Registered MCP Servers, Shell Bridges, and Terminal History.
- **Built-in MCP Server (`/mcp`):** Expose 10 workspace tools to Claude Desktop, Cursor, VS Code, or any MCP client. Optionally lock down with a Cloudflare Secret (`MCP_API_KEY`).
- **Bring Your Own MCP Servers (`src/mcp.ts`):** Register any Streamable HTTP or SSE MCP server (including Cloudflare MCP servers or your own custom MCP Workers), auto-discover `tools/list`, test tools in the UI or Shell, and let your AI Studio Agent call them directly.
- **Bring Your Own Shell (`src/shell.ts` + `examples/local-shell-bridge/server.mjs`):** Toggle the built-in `>_ Shell` drawer (`Ctrl+\``) anywhere in the UI, or execute local OS commands via the included Node bridge + `cloudflared tunnel`.
- **6 Starter Site Templates (`src/templates.ts`):** `atelier-studio`, `saas-prism`, `obsidian-noir`, `directory-hub`, `founder-folio`, and `kinetic-launch` — synced live to SQLite Data Collections and editable with Workers AI or your own OpenAI / Anthropic key.

---

## Tutorial: Deploy on Cloudflare (No Coding Required)

This starter uses **Cloudflare Directly** (**Deploy to Cloudflare** + Cloudflare's built-in **Workers Builds**) instead of GitHub Actions so non-technical users don't have to create Cloudflare API tokens, copy Account IDs, or maintain workflow YAML files. Everything runs on the **Cloudflare Workers Free plan**.

### What You Need (Both Free)
1. A free **GitHub** account — [github.com](https://github.com)
2. A free **Cloudflare** account — [dash.cloudflare.com](https://dash.cloudflare.com)

### Step 1: Click "Deploy to Cloudflare"

Click the **Deploy to Cloudflare** badge at the top of this page (or open [`https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter`](https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter)).

1. Sign in to your **Cloudflare** account if prompted.
2. Click **Connect GitHub** and authorize Cloudflare so it can create a copy of the starter repository on your GitHub and enable automatic deploys whenever you push changes.
3. On the setup screen:
   - **Repository name:** Leave as `autonome-os-starter` (or choose your own name, e.g. `my-agent-os`).
   - **Worker name:** Leave as `autonome-os-starter` (or customize it — this becomes part of your `*.workers.dev` URL).
   - **Build / Deploy commands:** Leave defaults (`npx wrangler deploy`). Cloudflare automatically provisions your SQLite Durable Object (`WorkspaceStore`) and Workers AI binding (`AI`) from `wrangler.jsonc`.
4. Click **Create and deploy** and wait ~60–90 seconds for the first build to complete.

> **Alternative (Manual Dashboard Import):** If you already forked this repo manually on GitHub, open **Cloudflare Dashboard → Compute (Workers) → Workers & Pages → Create → Import a repository**, select your fork of `autonome-os-starter`, keep `npx wrangler deploy` as the deploy command, and click **Deploy**.

### Step 2: Open Your Live Studio

Click the live URL displayed after deployment (for example, `https://autonome-os-starter.<your-subdomain>.workers.dev`). There is no login wall — you land straight inside your studio:

- **Overview:** View live stats and open your two starter websites (`/sites/autonome-lab` and `/sites/pulse-launch`).
- **Templates:** Preview all 6 starter templates and click **Publish Site →** to launch new sites in seconds.
- **AI Studio:** Select any site under **Published Sites** in the left sidebar and type changes in plain English (e.g., *"Switch to obsidian-noir, change buttons to royal blue, and publish"*).
- **Data Collections:** Browse and edit your SQLite records (`projects`, `services`, `contacts`). Form submissions from your live websites automatically save into `contacts`.

### Step 3: Lock Down Your `/mcp` Endpoint (Recommended)

Your Worker automatically exposes a remote MCP server at `https://<your-worker>.workers.dev/mcp`. Before connecting tools or sharing your link, add a secret Bearer key:

1. In **Cloudflare Dashboard**, open your `autonome-os-starter` Worker.
2. Go to **Settings → Variables and Secrets → + Add**.
3. Choose **Secret**:
   - **Variable name:** `MCP_API_KEY`
   - **Value:** Any long random password or secret string you create.
4. Click **Deploy / Save**.

Once `MCP_API_KEY` is set, any external client calling `/mcp` must supply `Authorization: Bearer <YOUR_MCP_API_KEY>`.

### Step 4: Optional Custom Domain & Your Own AI Key

- **Custom Domain:** In **Cloudflare Dashboard → your Worker → Settings → Domains & Routes → + Add → Custom Domain**, type any domain managed in Cloudflare (SSL certificates are provisioned automatically).
- **Bring Your Own AI Key (OpenAI / Anthropic / OpenRouter):** Inside **AI Studio → Agent tab**, check **Enable BYO Agent Key**, choose your provider, paste your API key (saved strictly in your browser `localStorage`), and click **Save Agent Settings**.

---

## Two-Way MCP Guide (Point Your Own MCP & Cloudflare)

Autonome OS works as **both** a remote MCP Server you control from AI apps **and** an MCP Client that connects out to your own MCP servers or Cloudflare MCPs.

### Option A: Point Your MCP Client *AT* Autonome OS (`/mcp`)

Use this when you want **Claude Desktop**, **Cursor**, **VS Code**, or **Antigravity** to edit your sites, manage SQLite records, or run workflows remotely via JSON-RPC 2.0.

Your MCP URL:
```text
https://<your-worker>.workers.dev/mcp
```

#### Cursor (`.cursor/mcp.json`) / VS Code / Antigravity

```json
{
  "mcpServers": {
    "autonome-os": {
      "url": "https://<your-worker>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_API_KEY"
      }
    }
  }
}
```
*(Omit the `headers` block if you have not configured `MCP_API_KEY`.)*

#### Claude Desktop

- **Via Claude Settings → Connectors (Recommended for non-technical users):** Click **Add custom connector**, paste `https://<your-worker>.workers.dev/mcp`, and save.
- **Via `claude_desktop_config.json` (if using local `mcp-remote` bridge):**

```json
{
  "mcpServers": {
    "autonome-os": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<your-worker>.workers.dev/mcp",
        "--header",
        "Authorization: Bearer YOUR_MCP_API_KEY"
      ]
    }
  }
}
```

#### Tools Exposed by `/mcp`
`list_sites` · `switch_template` · `update_site_config` · `update_custom_code` · `publish_site` · `list_records` · `upsert_record` · `delete_record` · `list_workflows` · `ping_workspace`

---

### Option B: Bring Your Own MCP Server (or Cloudflare MCP) *INTO* Autonome OS

Use this when you already built an MCP server (for example on Cloudflare Workers using the Agents SDK, or a public/internal Streamable HTTP MCP server) and want Autonome OS's **UI**, **Workspace Shell**, and **AI Studio Agent** to use its tools.

1. Open your Studio URL and click **MCP & Shell** in the left rail.
2. Click **+ Connect MCP Server** and fill in:
   - **Server Name:** A short identifier, e.g. `cloudflare-docs` or `my-custom-mcp`.
   - **Streamable HTTP URL:** Any Streamable HTTP or SSE MCP endpoint:
     - **Cloudflare Docs MCP (public, no auth required):** `https://docs.mcp.cloudflare.com/mcp`
     - **Your own Cloudflare Worker MCP server:** `https://<your-mcp-worker>.<subdomain>.workers.dev/mcp`
     - **Self-test loop (connect Autonome OS to itself):** `https://<your-worker>.workers.dev/mcp`
   - **Auth Header & Bearer Token:** Leave blank for open MCPs, or set `Authorization` + your Bearer token / API key.
3. Click **Connect & Discover**. Autonome OS runs `initialize` + `tools/list` (supporting both JSON and `text/event-stream` responses) and lists every discovered tool as a clickable pill.

**Using your connected MCP tools:**
- **In UI:** Click any `▶ tool_name` pill to test it interactively with JSON arguments.
- **In Workspace Shell (`Ctrl+\``):** Run `mcp list`, `mcp discover <name>`, or `mcp call <name> <toolName> {"arg":"value"}`.
- **In AI Studio Chat:** Ask normally (e.g., *"Use the cloudflare-docs MCP tool to look up Durable Objects pricing and add a summary record to Projects"*). All discovered MCP servers and tool descriptions are injected automatically into the agent prompt.

---

## Connecting Your Own Local Shell Bridge (Power Users & Tutorials)

Run OS commands on your laptop, devcontainer, or VPS straight from the Studio browser terminal or AI Studio:

1. In Terminal 1, start the included zero-dependency companion server:
   ```bash
   node examples/local-shell-bridge/server.mjs
   ```
   It prints a one-time **Bearer Token** (optionally set `BRIDGE_TOKEN=my-secret` and `BRIDGE_ALLOWLIST=git,ls,npm,pnpm,node`).

2. In Terminal 2, expose your local port securely with a Cloudflare Quick Tunnel:
   ```bash
   cloudflared tunnel --url http://localhost:8788
   ```

3. In your Studio UI, open **MCP & Shell → BYO Shell Bridges → + Connect Shell Bridge**, enter the `trycloudflare.com` URL and Bearer Token, and click **Save & Test**.

4. Press **`Ctrl+\``** (or click **`>_ Shell`**) and run commands such as `shell ls -la` or `shell git status`.

---

## Local Development (Optional CLI Path)

> **Prerequisites:** Node.js `>=22` and `pnpm` (`>=10`).

```bash
git clone https://github.com/Alister-autonome/autonome-os-starter.git
cd autonome-os-starter
pnpm install
pnpm run typecheck
pnpm run test
pnpm run dev
```

Open **`http://localhost:8787`** — everything works locally with zero extra config.

To deploy from your own CLI instead of the browser button:

```bash
pnpm wrangler login
pnpm run deploy
```

---

## Project Structure

| File | Purpose |
| :--- | :--- |
| `src/index.ts` | Worker entrypoint exporting `WorkspaceStore` Durable Object and `default.fetch` |
| `src/handler.ts` | HTTP router (`/`, `/mcp`, `/sites/:slug`, `/api/*`) |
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
