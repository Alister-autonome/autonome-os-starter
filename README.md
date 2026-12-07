# Autonome OS Starter

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter)

**An open-source Cloudflare Workers agentic OS with BetterAuth, Adobe Spectrum 2 styling, Bring-Your-Own MCP, Shell Bridge, SQLite Durable Object collections, and an AI Website Studio.**

Built as a starter platform and companion base for the **Autonome YouTube Tutorial** — click **Deploy to Cloudflare** (no terminal required), sign up with **BetterAuth**, customize with **Workers AI** or your own **GitHub / MCP / Coding Agent**, and evolve the OS itself via Pull Requests.

---

## What's Pre-Wired ("Essentials Included")

- **Adobe Spectrum 2 Design System ([src/design-system/spectrum.ts](src/design-system/spectrum.ts)):** Complete Light & Dark token scale (`--s2-canvas`, `--s2-layer`, `--s2-accent`, semantic pills, pill CTA buttons, WCAG focus rings) inspectable live under **Essentials & Theme**. See [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).
- **BetterAuth Stored Inside Durable Objects ([src/auth.ts](src/auth.ts)):** Full Email/Password sign-up/sign-in + optional GitHub & Google OAuth backed directly by the `auth_records` SQLite table in `WorkspaceStore` (zero external database or separate D1 binding needed).
- **Production Runtime Essentials ([src/essentials.ts](src/essentials.ts)):** `GET /api/health` diagnostics, `X-Request-Id` tracing, security headers (`nosniff`, `Referrer-Policy`, `X-Frame-Options`), structured logs, and edge rate limiting.
- **Built-in MCP Server (`/mcp`) + BYO Remote MCP Client ([src/mcp.ts](src/mcp.ts)):** Expose workspace tools externally AND connect remote Streamable HTTP / SSE MCP servers internally.
- **Workspace Shell & BYO Shell Bridge ([src/shell.ts](src/shell.ts)):** Browser terminal drawer (`Ctrl+\``) + attachable zero-dependency Node bridge (`examples/local-shell-bridge/server.mjs`).
- **GitHub & Agent Self-Modification Playbook ([AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md), [.github/](.github/)):** Built-in instructions and Issue templates so GitHub Agents, Claude Code, Cursor, or Antigravity know your exact rules and tests before opening PRs.

---

## Architecture

```mermaid
flowchart LR
  User["Studio UI (Adobe Spectrum 2 + BetterAuth + Shell + ⌘K)"] --> Worker["Cloudflare Worker (src/index.ts -> src/handler.ts)"]
  ExternalMCP["Claude Desktop / Cursor / VS Code / Antigravity"] -->|"POST /mcp (JSON-RPC 2.0)"| Worker
  GitHubAgent["GitHub Agent / Claude Code / Cursor"] -->|"PR + Workers Builds Auto-Deploy"| Worker
  Worker --> DO["SQLite Durable Object (WorkspaceStore + BetterAuth)"]
  Worker -->|"Workers AI or BYO LLM"| Agent["AI Agent & Workflows (src/agent.ts)"]
  Worker -->|"Streamable HTTP / SSE"| RemoteMCP["BYO Remote MCP & Cloudflare MCP Servers"]
  Worker -->|"Bearer HTTP + cloudflared"| Bridge["BYO Local Shell Bridge (examples/local-shell-bridge)"]
  Worker --> LiveSites["Published Sites (/sites/:slug)"]
```

---

## Tutorial 1: Deploy on Cloudflare (No Coding Required)

This starter uses **Cloudflare Directly** (**Deploy to Cloudflare** + **Workers Builds**) instead of GitHub Actions deployments so non-technical users never need to generate Cloudflare API tokens or manage deploy secrets manually. Everything runs on the **Cloudflare Workers Free plan**.

### What You Need (Both Free)
1. A free **GitHub** account — [github.com](https://github.com)
2. A free **Cloudflare** account — [dash.cloudflare.com](https://dash.cloudflare.com)

### Step 1: Click "Deploy to Cloudflare"
Click the **Deploy to Cloudflare** badge above (or open [`https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter`](https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter)):
1. Sign in to **Cloudflare** and click **Connect GitHub** (Cloudflare creates your own GitHub copy of this repo and turns on auto-deploy on push).
2. Keep defaults (`npx wrangler deploy`) and click **Create and deploy**.
3. Open your live `https://<your-worker>.workers.dev` URL!

> **Manual Dashboard Import:** If you forked this repo on GitHub first, open **Cloudflare Dashboard → Compute (Workers) → Workers & Pages → Create → Import a repository**, select your fork, keep `npx wrangler deploy`, and click **Deploy**.

### Step 2: Enable BetterAuth Sign-In Protection (Optional)
Out of the box, the UI opens in **Open Demo Mode** so tutorials work immediately, while **BetterAuth** (`/api/auth/*`) is already active (test **Sign In** in the top bar anytime!). When you are ready to lock down your Studio API:

1. In **Cloudflare Dashboard**, open your Worker → **Settings → Variables and Secrets → + Add**:
   - **Secret** `BETTER_AUTH_SECRET`: any 32+ character random secret string.
   - **Text** (or Secret) `AUTH_REQUIRED`: `true`
   - **Secret** `MCP_API_KEY` *(recommended)*: Bearer password for `/mcp`.
2. *(Optional Social Sign-In)* Add `GITHUB_CLIENT_ID` + `GITHUB_CLIENT_SECRET` or `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` with callback URL:
   - GitHub: `https://<your-worker>.workers.dev/api/auth/callback/github`
   - Google: `https://<your-worker>.workers.dev/api/auth/callback/google`
3. Click **Deploy / Save**. Refreshing your URL now presents the **Adobe Spectrum 2 BetterAuth Sign-In** screen!

---

## Tutorial 2: Customize the OS Itself (Point Your GitHub Agent or MCP at Your Fork)

Because Cloudflare connected your deployment to your GitHub fork, **any Pull Request merged to `main` automatically rebuilds and redeploys your live Cloudflare Worker**. You can reshape this starter into a SaaS portal, internal ops dashboard, CRM, or creator platform using an AI agent:

### Path 1: GitHub Issues + Coding Agents (Zero Local Setup)
1. Open your forked repository on GitHub and go to **Issues → New issue → Customize Autonome OS (AI Agent Feature Request)**.
2. Describe the feature or vertical you want in plain English (e.g., *"Add a 'Clients' SQLite collection, a Billing summary tab styled in Adobe Spectrum 2, and keep all tests passing"*).
3. Assign your GitHub Coding Agent (or use **Claude Code / Cursor / Antigravity** connected to GitHub via the GitHub MCP server).
4. The agent automatically reads [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md), and [.github/copilot-instructions.md](.github/copilot-instructions.md), updates the code + tests, and opens a **Pull Request**.
5. GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs `typecheck`, `test`, and `bundle:check` automatically, and Cloudflare generates a live Preview URL on the PR.
6. Click **Merge pull request** → Cloudflare deploys your updated OS to production in ~60 seconds!

### Path 2: Local / IDE Agents (Antigravity, Claude Code, Cursor)
Clone your fork and give your agent a starter prompt:
```text
Read AGENTS.md and docs/DESIGN_SYSTEM.md. Turn this starter into a [YOUR NICHE] portal with a new SQLite collection in src/store.ts (and src/memory-store.ts), a dedicated Adobe Spectrum 2 view in src/ui.ts, and full Vitest test coverage.
```

---

## Tutorial 3: Two-Way MCP & Cloudflare Guide

### Option A: Point Your MCP Client *AT* Autonome OS (`/mcp`)
Connect **Claude Desktop**, **Cursor** (`.cursor/mcp.json`), **VS Code**, or **Antigravity**:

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
*(In **Claude Desktop → Settings → Connectors**, add `https://<your-worker>.workers.dev/mcp` directly, or use `npx -y mcp-remote` in `claude_desktop_config.json`.)*

### Option B: Bring Your Own MCP Server (or Cloudflare MCP) *INTO* Autonome OS
1. Open **MCP & Shell → BYO MCP Servers → + Connect MCP Server**.
2. Paste any Streamable HTTP / SSE MCP URL:
   - **Cloudflare Docs MCP (public):** `https://docs.mcp.cloudflare.com/mcp`
   - **Your own Cloudflare Worker MCP server:** `https://<your-mcp-worker>.workers.dev/mcp`
   - **Self-test loop:** `https://<your-worker>.workers.dev/mcp`
3. Click **Connect & Discover** — discovered tools appear in UI pills, Workspace Shell (`mcp call <name> <tool>`), and AI Studio chat.

---

## Connecting Your Own Local Shell Bridge

1. Start the companion bridge in Terminal 1: `node examples/local-shell-bridge/server.mjs`
2. Expose with Quick Tunnel in Terminal 2: `cloudflared tunnel --url http://localhost:8788`
3. Register the tunnel URL + printed Bearer Token under **MCP & Shell → BYO Shell Bridges**.
4. Open **`>_ Shell`** (`Ctrl+\``) and run `shell git status` or `shell ls -la`.

---

## Local CLI Development

```bash
git clone https://github.com/Alister-autonome/autonome-os-starter.git
cd autonome-os-starter
pnpm install
pnpm run typecheck
pnpm run test
pnpm run dev
```

---

## Project Structure

| File | Purpose |
| :--- | :--- |
| `src/index.ts` | Worker entrypoint exporting `WorkspaceStore` Durable Object and `default.fetch` |
| `src/handler.ts` | HTTP router (`/`, `/api/health`, `/api/auth/*`, `/mcp`, `/sites/:slug`, `/api/*`) |
| `src/auth.ts` & `src/auth-store-ops.ts` | **BetterAuth** configuration & SQLite `WorkspaceStore` adapter |
| `src/essentials.ts` | Security headers, `X-Request-Id`, structured logging & edge rate limiter |
| `src/design-system/spectrum.ts` | **Adobe Spectrum 2** Light/Dark CSS tokens & `.s2-*` component primitives |
| `src/store.ts` & `src/memory-store.ts` | SQLite Durable Object store & mirrored in-memory Vitest store |
| `src/mcp.ts` | Built-in Streamable HTTP `/mcp` server + BYO Remote MCP client |
| `src/shell.ts` | Built-in Workspace CLI + BYO Shell Bridge HTTP forwarder |
| `src/agent.ts` & `src/templates.ts` | Workers AI / BYO LLM agent, workflows & 6 starter HTML templates |
| `src/ui.ts` | Adobe Spectrum 2 Light/Dark Studio UI, BetterAuth dialogs, Shell & `⌘K` palette |
| `AGENTS.md` & `CLAUDE.md` | Rules & verification playbook for GitHub and IDE AI coding agents |
| `.github/` | Copilot instructions, Agent Feature Request Issue form & CI workflow |

---

## License

MIT — see [LICENSE](./LICENSE).
