# Contributing to Autonome OS Starter

Thanks for contributing. Direct pushes to `main` are blocked; every change goes through a Pull Request from a fork or branch and requires passing CI plus approval from `@Alister-autonome`.

## Local setup and checks

You need Node 22.13+ for development (Node 24+ for the self-hosted server) and `pnpm`.

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm run bundle:check
pnpm run build:node
node --check examples/local-shell-bridge/server.mjs
```

Run all five checks before opening or updating a Pull Request.

## Guidelines

Please follow [AGENTS.md](AGENTS.md) on every change:

1. **One app, two homes:** Keep Cloudflare-only APIs inside `src/index.ts` and `src/store.ts`. Anything else must work on both Cloudflare Workers and the self-hosted Node server (`src/node/`).
2. **Adobe Spectrum 2 design system:** Reuse `--s2-*` tokens and `.s2-*` classes from `src/design-system/spectrum.ts`, and check both light and dark themes.
3. **Visitor isolation:** Signed-out visitors only receive the store wrapped in `publicView` (`src/public-view.ts`). Withhold anything private there (or behind a sign-in check) and add a test in `__tests__/security.test.ts`.
4. **Gatekeepers and approval:** Every outside effect goes through a Gatekeeper (`src/flows/gatekeepers.ts`). Mark any method that changes state with `kind: "write"` so it waits for human approval and is held back in tests. Never add an approve/decide tool to `/mcp`.
5. **Engine parity:** Keep `src/engine/` and `src/lib/` clean and minimal; run `pnpm run test:engine` if you touch `src/engine/`.
6. **UI script safety:** Do not put unescaped newlines inside single-quoted JS strings in `src/ui.ts` template literals.
7. **No secrets:** Never commit API keys, tokens, credentials, or a personal Cloudflare `account_id`.

## Licence

By submitting a Pull Request, you agree that your contribution will be licensed under the repository's [MIT License](LICENSE).
