# CLAUDE.md

Read [AGENTS.md](AGENTS.md) before modifying code in this repository.

## Quick Commands

| Task | Command |
| :--- | :--- |
| TypeScript check | `pnpm run typecheck` |
| Run unit + E2E tests | `pnpm run test` |
| Dry-run Worker bundle | `pnpm run bundle:check` |
| Local dev server | `pnpm run dev` |
| Local Shell Bridge | `pnpm run shell-bridge` |

Always maintain Light & Dark Adobe Spectrum 2 styling ([src/design-system/spectrum.ts](src/design-system/spectrum.ts)) and keep `src/store.ts` + `src/memory-store.ts` in sync.
