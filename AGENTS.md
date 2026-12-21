# Autonome OS Starter — Agent Instructions

You are working inside a forked or local copy of **Autonome OS Starter**, a Cloudflare Workers agentic OS with BetterAuth, SQLite Durable Objects, MCP (Server & Client), Shell Bridge, AI Studio, and the **Adobe Spectrum 2** design system.

## Architecture Rules

1. **One app, two homes:** The same code runs as a Cloudflare Worker + `WorkspaceStore` SQLite Durable Object ([wrangler.jsonc](wrangler.jsonc)) and as a Node server ([src/node/](src/node), [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)). Don't use a Cloudflare-only API outside `src/index.ts` and `src/store.ts`; if you need one, give `src/node/` its stand-in. **Never** commit personal `account_id`, API keys, or secrets.
2. **Adobe Spectrum 2 Design System ([src/design-system/spectrum.ts](src/design-system/spectrum.ts)):**
   - Reuse `--s2-*` CSS tokens (`--s2-canvas`, `--s2-layer`, `--s2-accent`, `--s2-positive`, `--s2-negative`) and `.s2-*` classes (`.s2-btn`, `.s2-pill`, `.s2-card`, `.s2-well`, `.s2-field`, `.s2-input`, `.s2-dialog`).
   - Support both `light` and `dark` themes (`html[data-theme="dark"]`). See [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).
3. **One store ([src/store.ts](src/store.ts)):**
   - Tests run the real `WorkspaceStore` on in-memory SQLite (`createTestStore`), so a new `/internal/*` route or table is tested as it ships. Wrap a write of several rows in `this.ctx.storage.transactionSync`.
4. **Authentication ([src/auth.ts](src/auth.ts)):**
   - Auth uses **BetterAuth** backed by the `auth_records` table inside `WorkspaceStore`.
   - A new workspace is open until its first account is made, then locked to its owner (`isLocked` in [src/auth.ts](src/auth.ts)); `AUTH_REQUIRED=true` locks it from the start. Protected `/api/*` routes go through that check in [src/handler.ts](src/handler.ts).
   - A signed-out visitor only ever gets the store wrapped in `publicView` ([src/public-view.ts](src/public-view.ts)). Anything private you add (submissions, run results, tokens) must be withheld there or behind a sign-in check, with a case in `__tests__/security.test.ts`.
   - Workflows reach the outside only through a Gatekeeper ([src/flows/gatekeepers.ts](src/flows/gatekeepers.ts)). Give a method that changes anything `kind: "write"`: that alone makes it wait for approval and hold back in a test. Read [docs/WORKFLOWS.md](docs/WORKFLOWS.md) before changing `src/flows`, and run `pnpm test:engine` after changing `src/engine`.
5. **UI `<script>` Safety ([src/ui.ts](src/ui.ts)):**
   - Never put unescaped newlines inside single-quoted JavaScript strings inside template literals. A unit test parses the extracted `<script>` with `new Function(...)` to catch syntax errors immediately.

## Verification Before Opening a PR

Run all checks cleanly after your final edit:

```bash
pnpm run typecheck
pnpm run test
pnpm run bundle:check
pnpm run build:node
node --check examples/local-shell-bridge/server.mjs
```
