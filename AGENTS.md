# Autonome OS Starter — Agent Instructions

You are working inside a forked or local copy of **Autonome OS Starter**, a Cloudflare Workers agentic OS with BetterAuth, SQLite Durable Objects, MCP (Server & Client), Shell Bridge, AI Studio, and the **Adobe Spectrum 2** design system.

## Architecture Rules

1. **Single-Worker Simplicity:** Keep the entire app inside this single Worker + `WorkspaceStore` SQLite Durable Object ([wrangler.jsonc](wrangler.jsonc)). **Never** commit personal `account_id`, API keys, or secrets to `wrangler.jsonc`.
2. **Adobe Spectrum 2 Design System ([src/design-system/spectrum.ts](src/design-system/spectrum.ts)):**
   - Reuse `--s2-*` CSS tokens (`--s2-canvas`, `--s2-layer`, `--s2-accent`, `--s2-positive`, `--s2-negative`) and `.s2-*` classes (`.s2-btn`, `.s2-pill`, `.s2-card`, `.s2-well`, `.s2-field`, `.s2-input`, `.s2-dialog`).
   - Support both `light` and `dark` themes (`html[data-theme="dark"]`). See [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md).
3. **Store Parity (`src/store.ts` & `src/memory-store.ts`):**
   - Any new `/internal/*` route or SQLite table added to `WorkspaceStore` in [src/store.ts](src/store.ts) **must** also be mirrored in [src/memory-store.ts](src/memory-store.ts) so end-to-end Vitest tests stay green.
4. **Authentication ([src/auth.ts](src/auth.ts)):**
   - Auth uses **BetterAuth** backed by the `auth_records` table inside `WorkspaceStore`.
   - Keep `AUTH_REQUIRED` opt-in (`"true"`) so first-time deployments open smoothly in demo mode, and ensure protected `/api/*` routes respect `isAuthRequired(env)` in [src/handler.ts](src/handler.ts).
5. **UI `<script>` Safety ([src/ui.ts](src/ui.ts)):**
   - Never put unescaped newlines inside single-quoted JavaScript strings inside template literals. A unit test parses the extracted `<script>` with `new Function(...)` to catch syntax errors immediately.

## Verification Before Opening a PR

Run all checks cleanly after your final edit:

```bash
pnpm run typecheck
pnpm run test
pnpm run bundle:check
node --check examples/local-shell-bridge/server.mjs
```
