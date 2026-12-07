export interface SpectrumSwatch {
  token: string;
  label: string;
  lightHex: string;
  darkHex: string;
  role: string;
}

export const SPECTRUM_SWATCHES: SpectrumSwatch[] = [
  { token: "--s2-canvas", label: "Canvas Background", lightHex: "#f8f8f8", darkHex: "#111111", role: "App shell surface" },
  { token: "--s2-layer", label: "Layer Surface", lightHex: "#ffffff", darkHex: "#1b1b1b", role: "Cards, rail, dialogs" },
  { token: "--s2-subtle", label: "Subtle Surface", lightHex: "#f3f3f3", darkHex: "#242424", role: "Wells, tables, segments" },
  { token: "--s2-accent", label: "Spectrum Accent", lightHex: "#3b63fb", darkHex: "#5c82ff", role: "Primary pill CTA & active nav" },
  { token: "--s2-positive", label: "Positive Semantic", lightHex: "#057a55", darkHex: "#33d19e", role: "Live status, publish actions" },
  { token: "--s2-notice", label: "Notice Semantic", lightHex: "#d97706", darkHex: "#fbbf24", role: "Warnings & setup cues" },
  { token: "--s2-negative", label: "Negative Semantic", lightHex: "#d73220", darkHex: "#ff6b6b", role: "Destructive actions & errors" },
  { token: "--s2-ink", label: "Primary Ink", lightHex: "#131313", darkHex: "#f3f3f3", role: "Headings & body text" },
];

export const SPECTRUM_TOKENS_CSS = `
:root,
html[data-theme="light"] {
  --s2-canvas: #f8f8f8;
  --s2-layer: #ffffff;
  --s2-subtle: #f3f3f3;
  --s2-elevated: #ffffff;
  --s2-accent: #3b63fb;
  --s2-accent-hover: #274dea;
  --s2-accent-soft: #eef2ff;
  --s2-positive: #057a55;
  --s2-positive-soft: #e7f6f0;
  --s2-notice: #d97706;
  --s2-notice-soft: #fef3c7;
  --s2-negative: #d73220;
  --s2-negative-soft: #fdecea;
  --s2-ink: #131313;
  --s2-ink-muted: #505050;
  --s2-ink-soft: #717171;
  --s2-border: #e1e1e1;
  --s2-border-strong: #c8c8c8;
  --s2-term-bg: #111318;
  --s2-term-ink: #eceff4;
  --s2-term-border: #262b36;
  --s2-shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.06);
  --s2-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.08);
  --s2-focus-ring: 0 0 0 2px var(--s2-layer), 0 0 0 4px var(--s2-accent);
  --s2-radius-card: 16px;
  --s2-radius-well: 12px;
  --s2-radius-ctrl: 10px;
  --s2-radius-pill: 9999px;
  --s2-font: 'Adobe Clean', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  --s2-mono: ui-monospace, 'Cascadia Code', 'Fira Code', Consolas, monospace;
}

html[data-theme="dark"] {
  --s2-canvas: #111111;
  --s2-layer: #1b1b1b;
  --s2-subtle: #242424;
  --s2-elevated: #222222;
  --s2-accent: #5c82ff;
  --s2-accent-hover: #7596ff;
  --s2-accent-soft: rgba(92, 130, 255, 0.16);
  --s2-positive: #33d19e;
  --s2-positive-soft: rgba(51, 209, 158, 0.15);
  --s2-notice: #fbbf24;
  --s2-notice-soft: rgba(251, 191, 36, 0.16);
  --s2-negative: #ff6b6b;
  --s2-negative-soft: rgba(255, 107, 107, 0.16);
  --s2-ink: #f3f3f3;
  --s2-ink-muted: #b6b6b6;
  --s2-ink-soft: #8e8e8e;
  --s2-border: #2c2c2c;
  --s2-border-strong: #404040;
  --s2-term-bg: #080a0e;
  --s2-term-ink: #eceff4;
  --s2-term-border: #242934;
  --s2-shadow-sm: 0 2px 6px rgba(0, 0, 0, 0.32);
  --s2-shadow-md: 0 12px 32px rgba(0, 0, 0, 0.5);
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
  border-radius: var(--s2-radius-pill);
  border: 1px solid transparent;
  padding: 8px 15px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: background .14s ease, border-color .14s ease, transform .1s ease;
}
.s2-btn:focus-visible { outline: none; box-shadow: var(--s2-focus-ring); }
.s2-btn:active:not(:disabled) { transform: scale(0.985); }
.s2-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.s2-btn.sm { padding: 5px 11px; font-size: 12px; }
.s2-btn.lg { padding: 10px 20px; font-size: 14px; }
.s2-btn.primary { background: var(--s2-accent); color: #ffffff; }
.s2-btn.primary:hover:not(:disabled) { background: var(--s2-accent-hover); }
.s2-btn.ai { background: linear-gradient(135deg, #3b63fb, #7c3aed); color: #ffffff; }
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
  border-color: rgba(215, 50, 32, 0.25);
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
  border-radius: var(--s2-radius-pill);
  background: var(--s2-subtle);
  border: 1px solid var(--s2-border);
  gap: 2px;
}
.s2-seg button {
  border: 0;
  background: transparent;
  padding: 5px 12px;
  border-radius: var(--s2-radius-pill);
  font-size: 12px;
  font-weight: 700;
  color: var(--s2-ink-muted);
  cursor: pointer;
}
.s2-seg button.active {
  background: var(--s2-layer);
  color: var(--s2-ink);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}

.s2-field { display: flex; flex-direction: column; gap: 5px; }
.s2-field label { font-size: 12px; font-weight: 700; color: var(--s2-ink-muted); }
.s2-input, .s2-textarea, .s2-select {
  width: 100%;
  border-radius: var(--s2-radius-ctrl);
  border: 1.5px solid var(--s2-border-strong);
  background: var(--s2-layer);
  padding: 8px 11px;
  font-size: 13px;
  color: var(--s2-ink);
}
.s2-input:focus, .s2-textarea:focus, .s2-select:focus {
  outline: none;
  border-color: var(--s2-accent);
  box-shadow: 0 0 0 3px var(--s2-accent-soft);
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
  background: var(--s2-ink);
  color: var(--s2-layer);
  padding: 10px 16px;
  border-radius: var(--s2-radius-pill);
  font-size: 13px;
  font-weight: 700;
  box-shadow: var(--s2-shadow-md);
}
.s2-toast.err { background: var(--s2-negative); color: #ffffff; }
`;
