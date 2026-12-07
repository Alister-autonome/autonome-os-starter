import { TEMPLATE_CATALOG } from "./seed.js";
import type { SiteConfig, TemplateId } from "./types.js";

function esc(s: unknown): string {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function splitTwoLines(text: string, maxChars = 24): [string, string] {
  const words = text.trim().split(/\s+/);
  let line1 = "";
  let line2 = "";
  for (const w of words) {
    if ((line1 + " " + w).trim().length <= maxChars && !line2) {
      line1 = (line1 + " " + w).trim();
    } else if ((line2 + " " + w).trim().length <= maxChars) {
      line2 = (line2 + " " + w).trim();
    }
  }
  return [line1 || text.slice(0, maxChars), line2];
}

export function renderSiteThumbSvg(
  templateId: TemplateId,
  config: SiteConfig,
  recordCount: number,
): string {
  const meta = TEMPLATE_CATALOG.find((t) => t.id === templateId) ?? TEMPLATE_CATALOG[0]!;
  const isDark = templateId === "obsidian-noir";
  const bg = meta.palette.bg;
  const surface = meta.palette.surface;
  const text = meta.palette.text;
  const muted = isDark ? "#94a3b8" : "#64748b";
  const border = isDark ? "#262c3a" : "#e2e8f0";
  const accent = config.accentColor || meta.palette.accent;
  const [h1, h2] = splitTwoLines(config.heroHeadline || meta.name, 26);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" width="640" height="400">
  <rect width="640" height="400" fill="${esc(bg)}"/>
  <rect x="24" y="20" width="592" height="44" rx="10" fill="${esc(surface)}" stroke="${esc(border)}"/>
  <circle cx="44" cy="42" r="7" fill="${esc(accent)}"/>
  <text x="60" y="47" font-family="Inter,system-ui,sans-serif" font-size="13" font-weight="700" fill="${esc(text)}">${esc(config.brandName)}</text>
  <rect x="498" y="30" width="102" height="24" rx="12" fill="${esc(accent)}"/>
  <text x="549" y="46" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#ffffff">${esc(meta.badge)}</text>

  <rect x="24" y="80" width="592" height="148" rx="14" fill="${esc(surface)}" stroke="${esc(border)}"/>
  <rect x="46" y="102" width="110" height="18" rx="9" fill="${esc(accent)}" fill-opacity="0.16"/>
  <text x="101" y="114" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="9.5" font-weight="700" fill="${esc(accent)}">${esc(config.heroEyebrow.slice(0, 18))}</text>
  <text x="46" y="148" font-family="Inter,system-ui,sans-serif" font-size="22" font-weight="800" fill="${esc(text)}">${esc(h1)}</text>
  ${h2 ? `<text x="46" y="176" font-family="Inter,system-ui,sans-serif" font-size="22" font-weight="800" fill="${esc(text)}">${esc(h2)}</text>` : ""}
  <rect x="46" y="194" width="132" height="22" rx="11" fill="${esc(accent)}"/>
  <text x="112" y="209" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="10" font-weight="700" fill="#ffffff">${esc(config.ctaLabel.slice(0, 18))}</text>

  <rect x="24" y="244" width="186" height="132" rx="12" fill="${esc(surface)}" stroke="${esc(border)}"/>
  <rect x="227" y="244" width="186" height="132" rx="12" fill="${esc(surface)}" stroke="${esc(border)}"/>
  <rect x="430" y="244" width="186" height="132" rx="12" fill="${esc(surface)}" stroke="${esc(border)}"/>

  <rect x="40" y="260" width="154" height="58" rx="8" fill="${esc(accent)}" fill-opacity="0.14"/>
  <rect x="243" y="260" width="154" height="58" rx="8" fill="${esc(accent)}" fill-opacity="0.22"/>
  <rect x="446" y="260" width="154" height="58" rx="8" fill="${esc(accent)}" fill-opacity="0.12"/>

  <text x="40" y="338" font-family="Inter,system-ui,sans-serif" font-size="11.5" font-weight="700" fill="${esc(text)}">Live Collection</text>
  <text x="40" y="356" font-family="Inter,system-ui,sans-serif" font-size="10" fill="${esc(muted)}">${recordCount} synced records</text>
  <text x="243" y="338" font-family="Inter,system-ui,sans-serif" font-size="11.5" font-weight="700" fill="${esc(text)}">MCP + Shell Ready</text>
  <text x="243" y="356" font-family="Inter,system-ui,sans-serif" font-size="10" fill="${esc(muted)}">Cloudflare Workers</text>
  <text x="446" y="338" font-family="Inter,system-ui,sans-serif" font-size="11.5" font-weight="700" fill="${esc(text)}">${esc(meta.category)}</text>
  <text x="446" y="356" font-family="Inter,system-ui,sans-serif" font-size="10" fill="${esc(muted)}">Edit via AI Studio</text>
</svg>`;
}
