/**
 * The Visual Workflow Builder: the numbered spine of cards, lanes for branches and rules, the "+" between steps, the
 * settings panel, and the last test laid over the cards. Served as /flow-builder.js and drawn inside the Studio
 * (src/ui.ts), using its Spectrum tokens.
 *
 * Client logic lives in typed TypeScript at src/flows/builder-client.ts and is bundled into
 * src/flows/builder-ui.generated.ts by `pnpm run build:builder`.
 */

export const FLOW_CSS = `
.fb { flex: 1; min-height: 0; display: flex; flex-direction: column; --fb-violet: #6941c6; }
html[data-theme="dark"] .fb { --fb-violet: #a78bfa; }
.fb-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 16px; background: var(--s2-layer); border-bottom: 1px solid var(--s2-border); }
.fb-name { flex: 1; min-width: 160px; border: 1px solid transparent; background: transparent; border-radius: 8px; padding: 6px 8px; font-size: 16px; font-weight: 800; color: var(--s2-ink); }
.fb-name:hover, .fb-name:focus { border-color: var(--s2-border-strong); outline: none; }
.fb-note { font-size: 12.5px; color: var(--s2-ink-muted); }
.fb-banner { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 9px 16px; font-size: 13px; background: var(--s2-notice-soft); border-bottom: 1px solid var(--s2-border); }
.fb-banner.bad { background: var(--s2-negative-soft); }
.fb-banner.good { background: var(--s2-positive-soft); }
.fb-banner > span { flex: 1; min-width: 200px; }
.fb-work { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 400px; }
.fb-canvas { overflow: auto; padding: 26px 20px 80px; background: radial-gradient(var(--s2-border) 1px, transparent 1px) 0 0 / 18px 18px; }
.fb-spine { display: flex; flex-direction: column; align-items: center; }
.fb-panel { background: var(--s2-layer); border-left: 1px solid var(--s2-border); overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.fb-panel h3 { margin: 0; font-size: 15px; }
@media (max-width: 1000px) {
  .fb-work { grid-template-columns: 1fr; overflow-y: auto; }
  .fb-canvas { overflow: visible; }
  .fb-panel { border-left: 0; border-top: 1px solid var(--s2-border); overflow: visible; }
}

.fb-card { position: relative; width: 100%; max-width: 600px; display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; background: var(--s2-layer); border: 1px solid var(--s2-border); border-radius: 14px; box-shadow: var(--s2-shadow-sm); transition: border-color .15s, box-shadow .15s; }
.fb-card:hover { border-color: var(--s2-border-strong); box-shadow: var(--s2-shadow-md); }
.fb-card.sm { padding: 9px 11px; gap: 9px; border-radius: 11px; }
.fb-card.wait { border-left: 3px solid var(--s2-notice); }
.fb-card.sel { border-color: var(--s2-brand); box-shadow: 0 0 0 3px var(--s2-brand-soft); }
.fb-card.failed { border-color: var(--s2-negative); background: var(--s2-negative-soft); }
.fb-card.waiting { border-color: var(--s2-notice); background: var(--s2-notice-soft); }
.fb-card.skipped, .fb-card.unreached { border-style: dashed; border-color: var(--s2-border-strong); }
.fb-card.unreached { opacity: .6; }
.fb-open { position: absolute; inset: 0; border: 0; background: transparent; border-radius: inherit; cursor: pointer; }
.fb-open:focus-visible { outline: none; box-shadow: var(--s2-focus-ring); }
.fb-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.fb-verb { font-size: 12px; font-weight: 600; }
.fb-num { color: var(--s2-ink-soft); font-variant-numeric: tabular-nums; }
.fb-title { font-size: 14px; font-weight: 700; margin-top: 1px; }
.fb-card.sm .fb-title { font-size: 13px; }
.fb-sentence { font-size: 12.5px; color: var(--s2-ink-muted); margin-top: 2px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.fb-side { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: none; max-width: 150px; }
.fb-mark { font-size: 12px; font-weight: 700; text-align: right; color: var(--s2-positive); }
.fb-mark.failed { color: var(--s2-negative); } .fb-mark.held { color: var(--s2-accent); } .fb-mark.waiting { color: var(--s2-notice); } .fb-mark.skipped { color: var(--s2-ink-soft); }
.fb-tools { display: flex; gap: 2px; opacity: 0; transition: opacity .12s; }
.fb-card:hover .fb-tools, .fb-card:focus-within .fb-tools { opacity: 1; }
@media (pointer: coarse) { .fb-tools { opacity: 1; } }
.fb-tools button { border: 0; background: transparent; color: var(--s2-ink-muted); width: 24px; height: 24px; border-radius: 6px; cursor: pointer; font-size: 13px; }
.fb-tools button:hover:not(:disabled) { background: var(--s2-subtle); color: var(--s2-ink); }
.fb-tools button:disabled { opacity: .3; cursor: default; }

.fb-glyph { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; flex: none; }
.fb-card.sm .fb-glyph, .fb-pal .fb-glyph { width: 27px; height: 27px; border-radius: 7px; }
.fb-glyph svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.f-read { color: var(--s2-accent); } .fb-glyph.f-read { background: var(--s2-accent-soft); }
.f-change { color: var(--s2-ink-muted); } .fb-glyph.f-change { background: var(--s2-subtle); }
.f-decide { color: var(--fb-violet); } .fb-glyph.f-decide { background: color-mix(in srgb, var(--fb-violet) 14%, transparent); }
.f-wait { color: var(--s2-notice); } .fb-glyph.f-wait { background: var(--s2-notice-soft); }
.f-tell { color: var(--s2-ink); } .fb-glyph.f-tell { background: var(--s2-ink); color: var(--s2-layer); }

.fb-link { position: relative; width: 40px; height: 30px; display: flex; justify-content: center; }
.fb-link::before { content: ""; width: 2px; height: 100%; background: var(--s2-border-strong); border-radius: 2px; }
.fb-plus { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--s2-border-strong); background: var(--s2-layer); color: var(--s2-ink-muted); cursor: pointer; font-size: 15px; line-height: 1; opacity: .35; transition: opacity .12s; }
.fb-link:hover .fb-plus, .fb-plus:focus-visible { opacity: 1; border-color: var(--s2-brand); color: var(--s2-brand-strong); outline: none; }
@media (pointer: coarse) { .fb-plus { opacity: 1; } }
.fb-declined { width: 100%; max-width: 600px; padding-left: calc(50% + 16px); margin: 4px 0 -4px; font-size: 12px; color: var(--s2-ink-muted); }
.fb-lanes { width: 100%; max-width: 880px; padding: 14px; border: 1px solid var(--s2-border); border-radius: 16px; background: var(--s2-subtle); display: grid; grid-auto-flow: column; grid-auto-columns: minmax(235px, 1fr); gap: 12px; overflow-x: auto; }
.fb-lanes.loop { max-width: 560px; display: block; }
.fb-lanes.route { border-style: dashed; }
@media (max-width: 640px) { .fb-lanes { grid-auto-flow: row; grid-auto-columns: auto; } }
.fb-pill { display: inline-block; max-width: 100%; margin-bottom: 8px; padding: 2px 9px; border-radius: 99px; font-size: 12px; font-weight: 600; color: var(--fb-violet); background: color-mix(in srgb, var(--fb-violet) 14%, transparent); overflow-wrap: anywhere; }
.fb-pill.other { color: var(--s2-ink-muted); background: var(--s2-border); }
.fb-lane { min-width: 0; display: flex; flex-direction: column; }
.fb-lane .fb-link { align-self: center; height: 24px; }
.fb-then { font-size: 12px; color: var(--s2-ink-muted); margin-top: 6px; }

.fb-pal { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
@media (max-width: 560px) { .fb-pal { grid-template-columns: 1fr; } }
.fb-pal button { display: flex; gap: 10px; text-align: left; border: 0; background: transparent; padding: 8px; border-radius: 10px; cursor: pointer; }
.fb-pal button:hover, .fb-pal button:focus-visible { background: var(--s2-subtle); outline: none; }
.fb-pal b { display: block; font-size: 13px; } .fb-pal small { display: block; font-size: 12px; color: var(--s2-ink-muted); line-height: 1.35; }
.fb-group { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--s2-ink-soft); margin: 6px 8px 0; }

.fb-hint { font-size: 12px; color: var(--s2-ink-muted); line-height: 1.4; }
.fb-check { display: flex; gap: 8px; align-items: center; font-size: 13px; }
.fb-row { display: flex; gap: 6px; align-items: center; }
.fb-row .s2-input, .fb-row .s2-select { padding: 6px 8px; font-size: 12.5px; min-width: 0; }
.fb-x { border: 0; background: transparent; color: var(--s2-ink-soft); cursor: pointer; font-size: 16px; padding: 2px 6px; border-radius: 6px; }
.fb-x:hover { color: var(--s2-negative); background: var(--s2-negative-soft); }
.fb-panel textarea { resize: vertical; min-height: 84px; font-family: var(--s2-mono); font-size: 12px; }
.fb-result { border-top: 1px solid var(--s2-border); padding-top: 14px; display: flex; flex-direction: column; gap: 10px; }
.fb-result td, .fb-result th { padding: 6px 9px !important; font-size: 12px; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fb-result th { text-transform: none !important; letter-spacing: 0 !important; }
.fb-result pre { max-height: 260px; white-space: pre-wrap; overflow-wrap: anywhere; }
.fb .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.fb-go { width: 100%; text-align: left; cursor: pointer; padding: 16px 18px; gap: 6px; font: inherit; color: inherit; align-items: flex-start; transition: border-color .15s, box-shadow .15s; }
.fb-go:hover { border-color: var(--s2-brand); box-shadow: var(--s2-shadow-md); }
.fb-chart { border: 1px solid var(--s2-border); border-radius: 12px; padding: 12px; background: var(--s2-layer); display: flex; flex-direction: column; gap: 8px; }
.fb-chart-title { font-size: 13px; font-weight: 700; color: var(--s2-ink); }
.fb-chart svg { width: 100%; height: auto; display: block; }
.fb-chart-legend { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--s2-ink-muted); }
.fb-chart-legend-row { display: flex; align-items: center; gap: 8px; }
.fb-chart-swatch { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.fb-chart-legend-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--s2-ink); }
.fb-chart-total { font-size: 12px; color: var(--s2-ink-muted); font-variant-numeric: tabular-nums; }
.fb-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
`;

export { FLOW_JS } from "./builder-ui.generated.js";
