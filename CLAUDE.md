# CLAUDE.md

Read [AGENTS.md](AGENTS.md) before modifying code in this repository.

## Quick Commands

| Task | Command |
| :--- | :--- |
| TypeScript check | `pnpm run typecheck` |
| Run unit + E2E tests | `pnpm run test` |
| Dry-run Worker bundle | `pnpm run bundle:check` |
| Local dev server | `pnpm run dev` |
| Self-hosted build | `pnpm run build:node`, then `pnpm run start:node` |
| Workflow engine scenarios | `pnpm run test:engine` |
| Local Shell Bridge | `pnpm run shell-bridge` |

Always maintain Light & Dark Adobe Spectrum 2 styling ([src/design-system/spectrum.ts](src/design-system/spectrum.ts)).
