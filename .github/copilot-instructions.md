# Copilot Instructions for Autonome OS Starter

Follow [AGENTS.md](../AGENTS.md) on every change.

- **UI Changes:** Style new controls and views using the Adobe Spectrum 2 classes (`.s2-btn`, `.s2-pill`, `.s2-card`, `.s2-field`, `.s2-input`, `.s2-seg`) and `--s2-*` CSS variables defined in `src/design-system/spectrum.ts`. Ensure both Light and Dark themes look clean.
- **Database & Routes:** Mirror new Durable Object endpoints from `src/store.ts` into `src/memory-store.ts`, register HTTP routes in `src/handler.ts`, and wrap responses with `withSecurityHeaders` from `src/essentials.ts`.
- **Auth & Security:** Use `createAuth`, `getSessionFromRequest`, and `isAuthRequired` from `src/auth.ts`. Never log secrets or remove XSS sanitization (`sanitizeCustomHtml`).
- **Tests:** Add or update tests in `__tests__/platform.test.ts` and ensure `pnpm run typecheck`, `pnpm run test`, and `pnpm run bundle:check` pass before completing work.
