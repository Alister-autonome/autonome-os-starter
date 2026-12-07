# Design System — Adobe Spectrum 2 Foundation

Autonome OS Starter uses a modular **Adobe Spectrum 2** styling system (`src/design-system/spectrum.ts`) with full Light and Dark theme scales, WCAG focus rings, pill action buttons, and semantic tokens.

## Token Reference

All UI surfaces and controls read from CSS custom properties defined in `SPECTRUM_TOKENS_CSS`:

- **Surfaces:** `--s2-canvas` (`#f8f8f8` / `#111111`), `--s2-layer` (`#ffffff` / `#1b1b1b`), `--s2-subtle` (`#f3f3f3` / `#242424`)
- **Accent & Interactive:** `--s2-accent` (`#3b63fb` / `#5c82ff`), `--s2-accent-soft`
- **Semantic Status:** `--s2-positive` (`#057a55` / `#33d19e`), `--s2-notice` (`#d97706`), `--s2-negative` (`#d73220`)
- **Typography & Borders:** `--s2-ink`, `--s2-ink-muted`, `--s2-ink-soft`, `--s2-border`, `--s2-border-strong`

## Component Classes (`s2-*`)

When extending the UI manually or via an AI coding agent, reuse these classes rather than writing custom styles:

- **Buttons:** `.s2-btn` + `.primary | .secondary | .quiet | .positive | .negative | .ai` + optional `.sm | .lg`
- **Status Pills:** `.s2-pill` + `.blue | .green | .amber | .red`
- **Containers:** `.s2-card`, `.s2-well`, `.s2-table-wrap`, `.s2-dialog`
- **Forms:** `.s2-field`, `.s2-input`, `.s2-select`, `.s2-textarea`, `.s2-seg`

You can inspect every token live inside the app under **Essentials & Theme**.
