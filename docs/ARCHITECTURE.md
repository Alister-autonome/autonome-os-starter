# Architecture Guide — Autonome OS Starter

This starter keeps the entire stack inside **one Cloudflare Worker + one SQLite Durable Object** so tutorial builders can read, modify, and deploy the full system without managing separate microservices.

## 1. Storage Layer (`src/store.ts`)

`WorkspaceStore` extends Cloudflare's SQLite-backed `DurableObject`. On first request, `#ensureSchemaAndSeed()` initializes 9 tables:

- `collections` & `records` — Generic relational collections (`projects`, `services`, `contacts`) powering published site cards and form capture.
- `published_sites` — Live site slugs (`/sites/:slug`), active `templateId`, brand JSON config, `customCss`, and sanitized `customHtml`.
- `site_threads` & `site_messages` — Per-site persisted AI chat threads and executed tool pills.
- `site_workflows` — Saved prompt automations triggered manually or programmatically (`POST /api/workflows/:id/run`).
- `mcp_servers` — Registered remote MCP endpoints, auth headers/tokens, and cached JSON-RPC `tools/list` schemas.
- `shell_bridges` & `shell_history` — Registered shell bridge URLs, health status, and terminal audit logs.

Note: Secrets (`authToken` on MCP servers and Shell bridges) are returned only via `/internal/*/secret` inside the Worker and masked as `hasAuthToken: boolean` in `/api/overview`.

Saved workflows, their runs and run data, and the engine's duplicate keys are JSON documents in a `flow_docs` table (`src/flows/store.ts`, shared with the test store). Runs execute in a Cloudflare Workflow (`FlowRun` in `src/index.ts`), or in the self-hosted build in `src/node/runner.ts`, which records each step in SQLite the same way. See [WORKFLOWS.md](WORKFLOWS.md).

## 2. Dual MCP Role (`src/mcp.ts`)

1. **MCP Server (`POST /mcp`):** Handles JSON-RPC 2.0 `initialize`, `tools/list`, `tools/call`, `resources/list`, and `resources/read` so desktop IDEs and external agents can inspect and modify the Worker workspace.
2. **MCP Client (`discoverRemoteMcpServer`, `invokeRemoteMcpTool`):** Connects outbound to user-registered remote MCP servers, supporting both `application/json` and SSE `text/event-stream` responses.

## 3. Security Model

- `MCP_API_KEY`: Worker secret for `/mcp` (`Authorization: Bearer <MCP_API_KEY>`). Without it `/mcp` is read-only, or closed when `AUTH_REQUIRED=true`.
- **Signed-out visitors** are turned away once the workspace has an account (or with `AUTH_REQUIRED=true`). Before that, they get the store through `publicView` (`src/public-view.ts`): no form submissions, and no saved connection added, changed or used.
- **Accounts:** only the first account, or the addresses in `ALLOWED_EMAILS`, checked on every request.
- **Local Shell Bridge (`examples/local-shell-bridge/server.mjs`):** Always enforces a Bearer token (`BRIDGE_TOKEN`) and supports `BRIDGE_ALLOWLIST` command prefix restrictions for safer demos.
- **Public HTML Sanitization (`src/templates.ts`):** `sanitizeCustomHtml` strips `<script>`, `<iframe>`, `on*=`, and `javascript:` URIs before rendering any user- or AI-supplied `customHtml`.
