# Security Policy

## Reporting a vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities.

Report issues privately through **GitHub Private Vulnerability Reporting** (on the repository's **Security** tab → **Report a vulnerability**), or email `alister@autonome.com.au`. Include steps to reproduce and the potential impact so the issue can be investigated and patched quickly.

## Core security invariants

Autonome OS Starter is designed around a few strict boundaries:

- **Owner-locked auth:** Workspaces use BetterAuth backed by SQLite inside `WorkspaceStore`. A new workspace locks to the first account created (or from the start when `AUTH_REQUIRED=true`).
- **Visitor isolation (`publicView`):** Signed-out visitors only see the filtered store in `src/public-view.ts`, keeping credentials, form submissions, saved connections, and private run data inaccessible.
- **Approval before writes:** Any workflow action that changes state (Gatekeeper methods marked `kind: "write"`, non-GET/HEAD `http_request` calls, or non-read MCP tools) requires an unconditional `await_approval` step checked on save, at run start, and at execution time. `/mcp` never exposes an approve or decide tool.
- **Secret and key handling:** MCP API keys and webhook secrets are compared in constant time; webhook secrets are stored only as SHA-256 hashes.
- **Private-network guard (self-hosted Node):** Workflow HTTP requests on the Node server verify resolved DNS addresses at connect time to block loopback, private IP ranges, and cloud metadata endpoints, and never follow redirects.
