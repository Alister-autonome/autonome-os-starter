## Summary

<!-- Describe what changed and why. -->

## Verification checklist

- [ ] Runs on both Cloudflare Workers and self-hosted Node (`pnpm run build:node`) with no Cloudflare-only APIs leaked outside `src/index.ts` and `src/store.ts`
- [ ] UI changes use Adobe Spectrum 2 `--s2-*` / `.s2-*` tokens and work in both light and dark themes
- [ ] Private data remains withheld from `publicView` (`src/public-view.ts`) with coverage in `__tests__/security.test.ts`
- [ ] Any state-changing workflow action goes through a Gatekeeper marked `kind: "write"` (never bypasses human approval)
- [ ] `pnpm run typecheck`, `pnpm run test`, `pnpm run bundle:check`, `pnpm run build:node`, and `node --check examples/local-shell-bridge/server.mjs` pass
- [ ] No secrets, API keys, or personal `account_id` committed
