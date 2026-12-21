export interface SpectrumSwatch {
  token: string;
  label: string;
  lightHex: string;
  darkHex: string;
  role: string;
}

export const SPECTRUM_SWATCHES: SpectrumSwatch[] = [
  { token: "--s2-canvas", label: "Canvas Background", lightHex: "#f6f6f4", darkHex: "#111110", role: "App shell surface" },
  { token: "--s2-layer", label: "Layer Surface", lightHex: "#ffffff", darkHex: "#191917", role: "Cards, sidebar, dialogs" },
  { token: "--s2-subtle", label: "Subtle Surface", lightHex: "#f3f3f1", darkHex: "#21211f", role: "Wells, tables, segments" },
  { token: "--s2-primary", label: "Primary Action", lightHex: "#1c1c19", darkHex: "#ecece8", role: "Primary buttons & active chip" },
  { token: "--s2-brand", label: "Brand Amber", lightHex: "#f5a524", darkHex: "#f5a524", role: "Selected step, logo, focus ring" },
  { token: "--s2-accent", label: "Info / Read", lightHex: "#1d5fa8", darkHex: "#6ea8f2", role: "Read steps & links" },
  { token: "--s2-positive", label: "Positive", lightHex: "#0f7b4f", darkHex: "#46c28a", role: "Succeeded & live status" },
  { token: "--s2-notice", label: "Waiting / Notice", lightHex: "#94560a", darkHex: "#eaa845", role: "Approvals & warnings" },
  { token: "--s2-negative", label: "Negative", lightHex: "#c0362c", darkHex: "#f07a6e", role: "Destructive actions & errors" },
  { token: "--s2-ink", label: "Primary Ink", lightHex: "#191917", darkHex: "#ecece8", role: "Headings & body text" },
];

export const SPECTRUM_TOKENS_CSS = `
:root,
html[data-theme="light"] {
  --s2-canvas: #f6f6f4;
  --s2-layer: #ffffff;
  --s2-subtle: #f3f3f1;
  --s2-elevated: #ffffff;
  --s2-primary: #1c1c19;
  --s2-primary-hover: #333330;
  --s2-primary-ink: #ffffff;
  --s2-brand: #f5a524;
  --s2-brand-strong: #955c04;
  --s2-brand-soft: #fdf3e2;
  --s2-accent: #1d5fa8;
  --s2-accent-hover: #174d8a;
  --s2-accent-soft: #eaf1fb;
  --s2-positive: #0f7b4f;
  --s2-positive-soft: #e6f4ee;
  --s2-notice: #94560a;
  --s2-notice-soft: #fdf3e2;
  --s2-negative: #c0362c;
  --s2-negative-soft: #fceceb;
  --s2-ink: #191917;
  --s2-ink-muted: #6a6a62;
  --s2-ink-soft: #85857b;
  --s2-border: #e6e6e2;
  --s2-border-strong: #d5d5cf;
  --s2-term-bg: #161614;
  --s2-term-ink: #ecece8;
  --s2-term-border: #2c2c29;
  --s2-shadow-sm: 0 1px 2px rgba(24, 24, 20, 0.06), 0 1px 3px rgba(24, 24, 20, 0.04);
  --s2-shadow-md: 0 2px 4px rgba(24, 24, 20, 0.04), 0 6px 16px rgba(24, 24, 20, 0.07);
  --s2-focus-ring: 0 0 0 2px var(--s2-layer), 0 0 0 4px rgba(245, 165, 36, 0.5);
  --s2-radius-card: 14px;
  --s2-radius-well: 10px;
  --s2-radius-ctrl: 8px;
  --s2-radius-pill: 9999px;
  --s2-font: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --s2-mono: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, monospace;
}

html[data-theme="dark"] {
  --s2-canvas: #111110;
  --s2-layer: #191917;
  --s2-subtle: #21211f;
  --s2-elevated: #222220;
  --s2-primary: #ecece8;
  --s2-primary-hover: #d6d6d1;
  --s2-primary-ink: #111110;
  --s2-brand: #f5a524;
  --s2-brand-strong: #f6b44a;
  --s2-brand-soft: #2d2413;
  --s2-accent: #6ea8f2;
  --s2-accent-hover: #8bbaf5;
  --s2-accent-soft: #132238;
  --s2-positive: #46c28a;
  --s2-positive-soft: #10271d;
  --s2-notice: #eaa845;
  --s2-notice-soft: #2d2312;
  --s2-negative: #f07a6e;
  --s2-negative-soft: #321816;
  --s2-ink: #ecece8;
  --s2-ink-muted: #a3a399;
  --s2-ink-soft: #707068;
  --s2-border: #2c2c29;
  --s2-border-strong: #3b3b37;
  --s2-term-bg: #0c0c0b;
  --s2-term-ink: #ecece8;
  --s2-term-border: #252522;
  --s2-shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.45);
  --s2-shadow-md: 0 6px 16px rgba(0, 0, 0, 0.5);
}
`;

export const SPECTRUM_COMPONENTS_CSS = `
* { box-sizing: border-box; }
html, body {
  margin: 0;
  height: 100%;
  background: var(--s2-canvas);
  color: var(--s2-ink);
  font-family: var(--s2-font);
  -webkit-font-smoothing: antialiased;
}
a { color: inherit; text-decoration: none; }
button, input, textarea, select { font: inherit; color: inherit; }

.s2-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: var(--s2-radius-ctrl);
  border: 1px solid transparent;
  padding: 7px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background .14s ease, border-color .14s ease, transform .1s ease;
}
.s2-btn:focus-visible { outline: none; box-shadow: var(--s2-focus-ring); }
.s2-btn:active:not(:disabled) { transform: scale(0.985); }
.s2-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.s2-btn.sm { padding: 5px 10px; font-size: 12px; }
.s2-btn.lg { padding: 10px 18px; font-size: 14px; }
.s2-btn.primary { background: var(--s2-primary); color: var(--s2-primary-ink); }
.s2-btn.primary:hover:not(:disabled) { background: var(--s2-primary-hover); }
.s2-btn.ai { background: var(--s2-brand); color: #1a1206; }
.s2-btn.positive { background: var(--s2-positive); color: #ffffff; }
.s2-btn.secondary {
  background: var(--s2-layer);
  color: var(--s2-ink);
  border-color: var(--s2-border-strong);
}
.s2-btn.secondary:hover:not(:disabled) { background: var(--s2-subtle); }
.s2-btn.quiet { background: transparent; color: var(--s2-ink-muted); }
.s2-btn.quiet:hover:not(:disabled) { background: var(--s2-subtle); color: var(--s2-ink); }
.s2-btn.negative {
  background: var(--s2-negative-soft);
  color: var(--s2-negative);
  border-color: rgba(192, 54, 44, 0.25);
}

.s2-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: var(--s2-radius-pill);
  font-size: 11.5px;
  font-weight: 700;
  background: var(--s2-subtle);
  color: var(--s2-ink-muted);
  border: 1px solid var(--s2-border);
}
.s2-pill.blue { background: var(--s2-accent-soft); color: var(--s2-accent); border-color: transparent; }
.s2-pill.green { background: var(--s2-positive-soft); color: var(--s2-positive); border-color: transparent; }
.s2-pill.amber { background: var(--s2-notice-soft); color: var(--s2-notice); border-color: transparent; }
.s2-pill.red { background: var(--s2-negative-soft); color: var(--s2-negative); border-color: transparent; }

.s2-card {
  background: var(--s2-layer);
  border: 1px solid var(--s2-border);
  border-radius: var(--s2-radius-card);
  box-shadow: var(--s2-shadow-sm);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.s2-well {
  background: var(--s2-subtle);
  border: 1px solid var(--s2-border);
  border-radius: var(--s2-radius-well);
  padding: 12px 14px;
}

.s2-seg {
  display: inline-flex;
  padding: 3px;
  border-radius: var(--s2-radius-ctrl);
  background: var(--s2-subtle);
  border: 1px solid var(--s2-border);
  gap: 2px;
}
.s2-seg button {
  border: 0;
  background: transparent;
  padding: 5px 11px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--s2-ink-muted);
  cursor: pointer;
}
.s2-seg button.active {
  background: var(--s2-layer);
  color: var(--s2-ink);
  box-shadow: var(--s2-shadow-sm);
}

.s2-field { display: flex; flex-direction: column; gap: 5px; }
.s2-field label { font-size: 12.5px; font-weight: 600; color: var(--s2-ink); }
.s2-input, .s2-textarea, .s2-select {
  width: 100%;
  border-radius: var(--s2-radius-ctrl);
  border: 1px solid var(--s2-border-strong);
  background: var(--s2-layer);
  padding: 8px 11px;
  font-size: 13px;
  color: var(--s2-ink);
}
.s2-input:focus, .s2-textarea:focus, .s2-select:focus {
  outline: none;
  border-color: var(--s2-brand);
  box-shadow: 0 0 0 3px var(--s2-brand-soft);
}

.s2-code {
  margin: 0;
  padding: 12px;
  border-radius: 10px;
  background: var(--s2-term-bg);
  color: #dce3ee;
  font-family: var(--s2-mono);
  font-size: 11.5px;
  overflow-x: auto;
  line-height: 1.48;
  border: 1px solid var(--s2-term-border);
}

.s2-chip {
  border: 1px solid var(--s2-border-strong);
  background: var(--s2-layer);
  color: var(--s2-ink-muted);
  border-radius: var(--s2-radius-pill);
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.s2-chip:hover { border-color: var(--s2-accent); color: var(--s2-accent); }

.s2-table-wrap {
  background: var(--s2-layer);
  border: 1px solid var(--s2-border);
  border-radius: var(--s2-radius-card);
  overflow-x: auto;
}
.s2-table-wrap table { width: 100%; border-collapse: collapse; font-size: 13px; }
.s2-table-wrap th {
  text-align: left;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--s2-ink-soft);
  background: var(--s2-subtle);
  padding: 10px 14px;
  border-bottom: 1px solid var(--s2-border);
}
.s2-table-wrap td {
  padding: 11px 14px;
  border-bottom: 1px solid var(--s2-border);
  vertical-align: top;
}
.s2-table-wrap tr:last-child td { border-bottom: 0; }

.s2-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.56);
  backdrop-filter: blur(4px);
  display: grid;
  place-items: center;
  padding: 20px;
  z-index: 60;
}
.s2-dialog {
  width: min(560px, 95vw);
  max-height: 90vh;
  overflow-y: auto;
  background: var(--s2-layer);
  border: 1px solid var(--s2-border-strong);
  border-radius: var(--s2-radius-card);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: var(--s2-shadow-md);
}
.s2-dialog.wide { width: min(1160px, 96vw); height: 88vh; padding: 0; overflow: hidden; }
.s2-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 80;
  background: var(--s2-primary);
  color: var(--s2-primary-ink);
  padding: 10px 16px;
  border-radius: var(--s2-radius-ctrl);
  font-size: 13px;
  font-weight: 600;
  box-shadow: var(--s2-shadow-md);
}
.s2-toast.err { background: var(--s2-negative); color: #ffffff; }
`;
