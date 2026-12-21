import { describe, expect, it } from "vitest";
import { TEMPLATE_CATALOG, defaultSiteConfigFor, DEFAULT_COLLECTION_SEED, DEFAULT_RECORD_SEED } from "../src/seed.js";
import {
  contrastTextFor,
  normalizeCustomCss,
  renderSiteHtml,
  sanitizeCustomHtml,
} from "../src/templates.js";
import { renderSiteThumbSvg } from "../src/thumbs.js";

describe("templates & visual system", () => {
  it("renders all 6 starter templates cleanly with live records", () => {
    for (const meta of TEMPLATE_CATALOG) {
      const html = renderSiteHtml({
        site: {
          slug: `demo-${meta.id}`,
          templateId: meta.id,
          config: defaultSiteConfigFor(meta.id),
          customCss: null,
          customHtml: null,
          publishedAt: "2026-12-06T00:00:00Z",
          updatedAt: "2026-12-06T00:00:00Z",
          liveUrl: `https://example.workers.dev/sites/demo-${meta.id}`,
        },
        records: DEFAULT_RECORD_SEED,
        collections: DEFAULT_COLLECTION_SEED,
        basePath: `/sites/demo-${meta.id}`,
        submitEndpoint: `/sites/demo-${meta.id}/api/submit`,
      });
      expect(html).toContain(`data-template="${meta.id}"`);
      expect(html).toContain("Autonomous Research Pipeline");
    }
  });

  it("computes accessible contrast colors and normalizes button CSS + strips XSS scripts", () => {
    expect(contrastTextFor("#2563eb")).toBe("#ffffff");
    expect(contrastTextFor("#d4af37")).toBe("#111827");
    expect(normalizeCustomCss("button { background: #2563eb; }")).toContain(
      ".ao-btn, .ao-btn-primary, button",
    );
    const cleaned = sanitizeCustomHtml(
      `<div onclick="evil()">VIP Release</div><script>alert(1)</script>`,
    );
    expect(cleaned).toContain("VIP Release");
    expect(cleaned).not.toContain("<script>");
    expect(cleaned).not.toContain("onclick=");
  });

  it("renders SVG thumbnails with agency/brand names", () => {
    const svg = renderSiteThumbSvg("saas-prism", defaultSiteConfigFor("saas-prism"), 8);
    expect(svg).toContain("<svg");
    expect(svg).toContain("Pulse Launch");
    expect(svg).toContain("8 synced records");
  });
});
