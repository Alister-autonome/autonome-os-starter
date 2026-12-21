# Autonome OS Starter

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Alister-autonome/autonome-os-starter)

An MIT-licensed collaborative workflow and data-conversion tool for people and AI agents. It runs on Cloudflare Workers with SQLite Durable Objects or self-hosted with Docker, and every change it makes to your data waits for a person's approval.

## How it works

- **Workflow engine and visual builder (`src/flows/`, `src/engine/`):** Read, clean, reshape, total, chart, and convert CSV, TSV, JSON, NDJSON, and Markdown data. Test against sample data without changing anything; anything that writes waits for an unconditional approval step. Includes DST-safe 5-field cron **schedules**, SHA-256-hashed **webhook triggers** (`POST /webhooks/flows/:flowId`), **version history** with plain-English diffs, zero-AI **suggestions**, live run progress, and per-step dedupe clearing. See [docs/WORKFLOWS.md](docs/WORKFLOWS.md).
- **Gatekeepers (`src/flows/gatekeepers.ts`):** Every outside effect goes through a declared Gatekeeper (`CONVERT`, `WORKSPACE`, or a connected MCP server). Methods marked `write` are held back in tests and blocked at runtime until approved.
- **Charts as data (`src/flows/charts.ts`):** `CONVERT.makeChart` produces plain JSON `bar`, `line`, and `pie` specs rendered inline as SVG in the builder.
- **Two-way MCP (`src/mcp.ts`):** Agents connect to `/mcp` to discover Gatekeepers, check definitions, dry-run tests (with optional `compact: true` summaries), save workflows, start runs, inspect results, manage schedules (`get_flow_schedule`, `set_flow_schedule`), browse/restore versions (`list_flow_versions`, `restore_flow_version`), and clear dedupe keys (`clear_flow_dedupe`). There is no approve tool on `/mcp` — a signed-in owner approves changes in the Studio UI. You can also connect remote Streamable HTTP / SSE MCP servers into the workspace.
- **Auth and visitor isolation (`src/auth.ts`, `src/public-view.ts`):** BetterAuth backed by SQLite inside `WorkspaceStore`. A fresh workspace is open until its first account is created (or locked from the start with `AUTH_REQUIRED=true`). Signed-out visitors only ever see `publicView(store)`: no form submissions, no saved credentials, and no external workflow calls.
- **One codebase, two hosts (`src/index.ts`, `src/node/`):** Runs as a Cloudflare Worker + `FlowRun` Workflow, or as a standalone Node 24 server with `node:sqlite` and durable step replay. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).
- **Design system (`src/design-system/spectrum.ts`):** Adobe Spectrum 2 tokens and `.s2-*` classes for both light and dark themes. See [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).

## Architecture

```mermaid
flowchart LR
  User["Studio & Visual Workflow Builder"] --> Router["Router (src/handler.ts)"]
  Agent["MCP Clients (Claude, Cursor, VS Code)"] -->|"POST /mcp"| Router
  Visitor["Public Site Visitors"] -->|"GET /sites/:slug"| Router
  Router -->|"signed out"| Public["publicView (src/public-view.ts)"]
  Router -->|"owner / MCP_API_KEY"| Store["WorkspaceStore (SQLite DO or node:sqlite)"]
  Router --> Engine["Workflow Engine (src/engine/ + src/flows/)"]
  Engine -->|"FlowRun Workflow / NodeRunner"| Gate["Gatekeepers (Convert, Workspace, MCP)"]
  Router -->|"Workers AI or OpenAI-compatible"| AI["AI Steps & Chat"]
  Router --> Bridge["Shell Bridge (examples/local-shell-bridge)"]
```

## Run with Docker

```bash
cp .env.example .env      # optional: set MCP_API_KEY to use /mcp
docker compose up -d
```

Open <http://localhost:8787> and create your account. The first account becomes the owner. Data lives in `/data/autonome.sqlite` inside the `autonome-data` volume. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) for settings and network deployment.

## Connect an agent over MCP

```bash
claude mcp add --transport http autonome http://localhost:8787/mcp \
  --header "Authorization: Bearer YOUR_MCP_API_KEY"
```

Any Streamable HTTP MCP client works the same way (Cursor, VS Code, Claude Desktop via `npx -y mcp-remote`). Read-only workflow tools (`list_gatekeepers`, `check_flow`, `test_flow`) work in open demo mode; saving and running workflows require `MCP_API_KEY`.

To bring an external MCP server *into* Autonome OS, open **MCP & Shell → Connect MCP Server** and paste its URL (for example `https://docs.mcp.cloudflare.com/mcp`).

## Deploy on Cloudflare

Use the **Deploy to Cloudflare** button above, or:

```bash
pnpm install
pnpm run deploy
```

> Create your account straight after deploying, before sharing the URL. A new workspace locks to the first account created. For locked-from-start setups, set `AUTH_REQUIRED=true`, `MCP_API_KEY`, and optionally `ALLOWED_EMAILS` under the Worker's **Settings → Variables and Secrets**.

Optional OAuth providers (`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) use `/api/auth/callback/github` and `/api/auth/callback/google`. `BETTER_AUTH_SECRET` is optional; if unset, each workspace generates and stores its own.

## Local shell bridge

```bash
node examples/local-shell-bridge/server.mjs
cloudflared tunnel --url http://localhost:8788
```

Register the tunnel URL and printed Bearer token under **MCP & Shell → Shell Bridges**, then run `shell git status` in the terminal drawer (`Ctrl+\``).

## Local development

```bash
pnpm install
pnpm run dev            # Cloudflare local runtime
pnpm run build:builder  # rebuild src/flows/builder-ui.generated.ts from builder-client.ts
pnpm run build:node     # bundle standalone Node 24 server to dist/server.mjs
pnpm run typecheck
pnpm run test
pnpm run test:engine    # 143 recorded engine scenarios
pnpm run bundle:check
```

Node 22.13+ is needed for development, and Node 24+ for the self-hosted server.

## Project structure

| Path | Purpose |
| :--- | :--- |
| `src/index.ts` | Cloudflare Worker entrypoint and `FlowRun` Workflow |
| `src/handler.ts` | Shared HTTP router (`/`, `/api/*`, `/mcp`, `/sites/:slug`, `/flow-builder.js`) |
| `src/store.ts` | `WorkspaceStore` (SQLite Durable Object / `node:sqlite`) |
| `src/auth.ts`, `src/auth-store-ops.ts` | BetterAuth configuration and SQLite adapter |
| `src/public-view.ts` | Filtered store wrapper for signed-out visitors |
| `src/mcp.ts` | Built-in `/mcp` server (workspace + workflow tools) and remote MCP client |
| `src/flows/` | Workflow builder backend: `gatekeepers.ts`, `tables.ts`, `charts.ts`, `rules.ts`, `host.ts`, `runs.ts`, `triggers.ts`, `schedule-time.ts`, `versions.ts`, `suggestions.ts`, `run-summary.ts`, `routes.ts`, `gallery.ts`, `store.ts` |
| `src/flows/builder-client.ts` | Typed Visual Workflow Builder client (bundled into `builder-ui.generated.ts` via `scripts/build-builder.mjs`) |
| `src/engine/`, `src/lib/`, `engine-tests/` | Workflow interpreter, validator, and 143 recorded scenarios |
| `src/node/` | Self-hosted Node server: SQLite storage, durable runner, AI adapter, private-network guard |
| `src/design-system/spectrum.ts` | Adobe Spectrum 2 light/dark tokens and `.s2-*` classes |
| `src/ui.ts`, `src/agent.ts`, `src/shell.ts`, `src/templates.ts` | Studio UI, site agent, workspace shell, and published site templates |
| `docs/` | `ARCHITECTURE.md`, `DESIGN_SYSTEM.md`, `WORKFLOWS.md`, `SELF_HOSTING.md` |

## License

MIT — see [LICENSE](./LICENSE).
