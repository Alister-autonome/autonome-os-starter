import { artworkDataUri } from "./artwork.js";
import { TEMPLATE_CATALOG } from "./seed.js";
import type { DataCollection, DataRecord, PublishedSite, TemplateId } from "./types.js";

function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function contrastTextFor(hexColor: string): "#ffffff" | "#111827" {
  const clean = String(hexColor || "").trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return "#ffffff";
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  return lum > 0.42 ? "#111827" : "#ffffff";
}

export function sanitizeCustomHtml(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

export function normalizeCustomCss(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return "";
  return raw
    .replace(/<style[\s\S]*?>|<\/style>/gi, "")
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(
      /(^|[},\s])(?:button|\.btn|\.btn-primary)(?=[\s,{:.])/g,
      (_m, prefix: string) => `${prefix}.ao-btn, .ao-btn-primary, button`,
    );
}

function selectVisibleRecords(records: DataRecord[], filter: PublishedSite["config"]["collectionFilter"]): DataRecord[] {
  const nonContacts = records.filter((r) => r.collectionSlug !== "contacts");
  if (filter === "featured") return nonContacts.filter((r) => r.featured);
  if (filter === "projects") return nonContacts.filter((r) => r.collectionSlug === "projects");
  if (filter === "services") return nonContacts.filter((r) => r.collectionSlug === "services");
  return nonContacts;
}

function templateThemeCss(templateId: TemplateId, accentColor: string): string {
  const meta = TEMPLATE_CATALOG.find((t) => t.id === templateId) ?? TEMPLATE_CATALOG[0]!;
  const isDark = templateId === "obsidian-noir";
  const accentText = contrastTextFor(accentColor);
  const border = isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.1)";
  const muted = isDark ? "#94a3b8" : "#52525b";
  const heroBg =
    templateId === "kinetic-launch"
      ? "linear-gradient(135deg,#fff7ed 0%,#ffedd5 100%)"
      : templateId === "saas-prism"
        ? "linear-gradient(180deg,#ffffff 0%,#eef2ff 100%)"
        : templateId === "obsidian-noir"
          ? "radial-gradient(circle at top right, rgba(212,175,55,0.18), #0b0d12 58%)"
          : meta.palette.bg;

  return `
    :root {
      --bg: ${meta.palette.bg};
      --surface: ${meta.palette.surface};
      --text: ${meta.palette.text};
      --muted: ${muted};
      --border: ${border};
      --accent: ${accentColor};
      --accent-text: ${accentText};
      --hero-bg: ${heroBg};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ${templateId === "atelier-studio" || templateId === "founder-folio" ? "'Georgia', 'Times New Roman', serif" : "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"};
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    .ao-sans { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    a { color: inherit; text-decoration: none; }
    .ao-wrap { width: min(1160px, 92vw); margin: 0 auto; }
    .ao-nav {
      position: sticky; top: 0; z-index: 20;
      backdrop-filter: blur(12px);
      background: ${isDark ? "rgba(11,13,18,0.86)" : "rgba(255,255,255,0.88)"};
      border-bottom: 1px solid var(--border);
    }
    .ao-nav-inner { display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 68px; }
    .ao-brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 17px; letter-spacing: -0.02em; }
    .ao-brand-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); }
    .ao-nav-links { display: flex; align-items: center; gap: 20px; font-size: 14px; font-weight: 600; color: var(--muted); }
    .ao-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      border-radius: ${templateId === "kinetic-launch" ? "10px" : "9999px"};
      padding: 11px 20px; font-size: 14px; font-weight: 700; cursor: pointer;
      border: 1px solid var(--border); background: var(--surface); color: var(--text);
      transition: transform .15s ease, opacity .15s ease;
    }
    .ao-btn:hover { transform: translateY(-1px); }
    .ao-btn-primary {
      background: var(--accent); border-color: var(--accent); color: var(--accent-text);
    }
    #custom-section { width: 100%; }
    .ao-hero {
      background: var(--hero-bg);
      padding: ${templateId === "founder-folio" ? "72px 0 48px" : "80px 0 64px"};
      border-bottom: 1px solid var(--border);
    }
    .ao-hero-grid {
      display: grid;
      grid-template-columns: ${templateId === "founder-folio" ? "1fr" : "1.15fr 0.85fr"};
      gap: 36px; align-items: center;
    }
    @media (max-width: 860px) { .ao-hero-grid { grid-template-columns: 1fr; } .ao-nav-links { display: none; } }
    .ao-eyebrow {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 9999px;
      font-size: 12px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
      background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent);
    }
    .ao-h1 {
      margin: 14px 0 14px;
      font-size: clamp(2.1rem, 4.2vw, 3.4rem);
      line-height: 1.08;
      letter-spacing: -0.03em;
    }
    .ao-sub { margin: 0 0 24px; font-size: 17px; color: var(--muted); max-width: 60ch; }
    .ao-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; padding-top: 24px; border-top: 1px solid var(--border); }
    .ao-stat-val { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .ao-stat-lbl { font-size: 12px; color: var(--muted); font-weight: 600; }
    .ao-hero-visual {
      border-radius: 20px; overflow: hidden; border: 1px solid var(--border); background: var(--surface);
      box-shadow: 0 20px 50px rgba(15,23,42,0.08);
    }
    .ao-hero-visual img { display: block; width: 100%; height: auto; }
    .ao-section { padding: 56px 0; }
    .ao-sec-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 24px; }
    .ao-chips { display: flex; gap: 8px; flex-wrap: wrap; }
    .ao-chip {
      border: 1px solid var(--border); background: var(--surface); color: var(--muted);
      padding: 7px 14px; border-radius: 9999px; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .ao-chip.active { background: var(--accent); border-color: var(--accent); color: var(--accent-text); }
    .ao-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; }
    .ao-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
      overflow: hidden; display: flex; flex-direction: column; transition: transform .18s ease, box-shadow .18s ease;
    }
    .ao-card:hover { transform: translateY(-2px); box-shadow: 0 12px 28px rgba(15,23,42,0.08); }
    .ao-card-img { width: 100%; height: 176px; object-fit: cover; display: block; border-bottom: 1px solid var(--border); }
    .ao-card-body { padding: 18px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
    .ao-pill {
      display: inline-block; padding: 3px 10px; border-radius: 9999px; font-size: 11px; font-weight: 700;
      background: color-mix(in srgb, var(--accent) 13%, transparent); color: var(--accent);
    }
    .ao-card-title { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: -0.02em; }
    .ao-card-sub { margin: 0; font-size: 13px; color: var(--accent); font-weight: 600; }
    .ao-card-desc { margin: 0; font-size: 14px; color: var(--muted); flex: 1; }
    .ao-tags { display: flex; gap: 6px; flex-wrap: wrap; }
    .ao-tag { font-size: 11px; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border); color: var(--muted); }
    .ao-contact {
      background: var(--surface); border: 1px solid var(--border); border-radius: 20px;
      padding: 32px; display: grid; grid-template-columns: 1fr 1fr; gap: 28px;
    }
    @media (max-width: 780px) { .ao-contact { grid-template-columns: 1fr; } }
    .ao-input {
      width: 100%; padding: 11px 13px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--bg); color: var(--text); font: inherit; font-size: 14px;
    }
    .ao-footer { border-top: 1px solid var(--border); padding: 28px 0; font-size: 13px; color: var(--muted); }
  `;
}

export interface RenderSiteParams {
  site: PublishedSite;
  records: DataRecord[];
  collections: DataCollection[];
  basePath: string;
  submitEndpoint: string | null;
}

export function renderSiteHtml(params: RenderSiteParams): string {
  const { site, records, basePath, submitEndpoint } = params;
  const { config } = site;
  const visible = selectVisibleRecords(records, config.collectionFilter);
  const leadArtwork = visible[0]?.artworkKey ?? "prism-mesh";
  const customHtml = sanitizeCustomHtml(site.customHtml);
  const customCss = normalizeCustomCss(site.customCss);
  const homeHref = basePath || "#top";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(config.brandName)} — ${esc(config.tagline)}</title>
  <style>${templateThemeCss(site.templateId, config.accentColor)}\n${customCss}</style>
</head>
<body data-template="${esc(site.templateId)}">
  <header class="ao-nav ao-sans">
    <div class="ao-wrap ao-nav-inner">
      <a class="ao-brand" href="${esc(homeHref)}">
        <span class="ao-brand-dot"></span>
        <span>${esc(config.brandName)}</span>
      </a>
      <nav class="ao-nav-links">
        <a href="#work">Featured</a>
        <a href="#contact">Contact</a>
      </nav>
      <a class="ao-btn ao-btn-primary" href="#contact">${esc(config.ctaLabel)}</a>
    </div>
  </header>

  ${customHtml ? `<section id="custom-section" class="ao-sans">${customHtml}</section>` : `<section id="custom-section"></section>`}

  <section class="ao-hero" id="top">
    <div class="ao-wrap ao-hero-grid">
      <div>
        <span class="ao-eyebrow ao-sans">${esc(config.heroEyebrow)}</span>
        <h1 class="ao-h1">${esc(config.heroHeadline)}</h1>
        <p class="ao-sub ao-sans">${esc(config.heroSubheadline)}</p>
        <div class="ao-sans" style="display:flex;gap:12px;flex-wrap:wrap">
          <a class="ao-btn ao-btn-primary" href="#contact">${esc(config.ctaLabel)}</a>
          <a class="ao-btn" href="#work">Explore Records (${visible.length})</a>
        </div>
        <div class="ao-stats ao-sans">
          ${config.stats
            .map(
              (s) =>
                `<div><div class="ao-stat-val">${esc(s.value)}</div><div class="ao-stat-lbl">${esc(s.label)}</div></div>`,
            )
            .join("")}
        </div>
      </div>
      ${
        site.templateId === "founder-folio"
          ? ""
          : `<div class="ao-hero-visual"><img src="${esc(artworkDataUri(leadArtwork))}" alt="${esc(config.brandName)}" /></div>`
      }
    </div>
  </section>

  <section class="ao-section" id="work">
    <div class="ao-wrap">
      <div class="ao-sec-head">
        <div>
          <h2 style="margin:0;font-size:28px;letter-spacing:-0.02em">Live Collection Feed</h2>
          <p class="ao-sans" style="margin:6px 0 0;color:var(--muted);font-size:14px">Synced directly from your Cloudflare Durable Object SQLite database.</p>
        </div>
        <div class="ao-chips ao-sans" id="filter-chips">
          <button class="ao-chip active" data-col="all" type="button">All (${visible.length})</button>
          <button class="ao-chip" data-col="projects" type="button">Projects</button>
          <button class="ao-chip" data-col="services" type="button">Capabilities</button>
        </div>
      </div>
      <div class="ao-grid" id="records-grid">
        ${visible
          .map((item) => {
            const href = basePath ? `${basePath}/item/${encodeURIComponent(item.id)}` : `#record-${encodeURIComponent(item.id)}`;
            return `<article class="ao-card" id="record-${esc(item.id)}" data-collection="${esc(item.collectionSlug)}">
              <a href="${esc(href)}"><img class="ao-card-img" src="${esc(artworkDataUri(item.artworkKey))}" alt="${esc(item.title)}" /></a>
              <div class="ao-card-body ao-sans">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <span class="ao-pill">${esc(item.badge || item.collectionSlug)}</span>
                  <span style="font-size:12px;font-weight:700;color:var(--muted)">${esc(item.metric)}</span>
                </div>
                <h3 class="ao-card-title"><a href="${esc(href)}">${esc(item.title)}</a></h3>
                <p class="ao-card-sub">${esc(item.subtitle)}</p>
                <p class="ao-card-desc">${esc(item.summary)}</p>
                <div class="ao-tags">${item.tags.map((t) => `<span class="ao-tag">${esc(t)}</span>`).join("")}</div>
              </div>
            </article>`;
          })
          .join("")}
      </div>
    </div>
  </section>

  ${
    config.showSubmissionForm
      ? `<section class="ao-section" id="contact">
    <div class="ao-wrap">
      <div class="ao-contact ao-sans">
        <div>
          <span class="ao-eyebrow">Live Intake → CRM Collection</span>
          <h2 style="margin:12px 0 8px;font-size:28px;letter-spacing:-0.02em">Connect with ${esc(config.brandName)}</h2>
          <p style="margin:0 0 18px;color:var(--muted);font-size:15px">Submissions write straight into the <code>contacts</code> SQLite collection inside your Workspace Store.</p>
          <div style="font-size:14px;display:grid;gap:6px">
            <div><strong>Email:</strong> ${esc(config.email)}</div>
            <div><strong>Region:</strong> ${esc(config.location)}</div>
          </div>
        </div>
        <form id="ao-enquiry-form" style="display:grid;gap:12px">
          <input class="ao-input" name="name" required placeholder="Your Name" />
          <input class="ao-input" name="email" type="email" required placeholder="you@company.com" />
          <textarea class="ao-input" name="message" rows="3" required placeholder="Tell us what you are building..."></textarea>
          <button class="ao-btn ao-btn-primary" type="submit">${esc(config.ctaLabel)}</button>
          <div id="ao-form-status" style="font-size:13px;font-weight:600"></div>
        </form>
      </div>
    </div>
  </section>`
      : ""
  }

  <footer class="ao-footer ao-sans">
    <div class="ao-wrap" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px">
      <span>© ${new Date().getFullYear()} ${esc(config.brandName)} · Powered by Autonome OS Starter</span>
      <span>Template: ${esc(site.templateId)}</span>
    </div>
  </footer>

  <script>
    (() => {
      document.querySelectorAll('#filter-chips .ao-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#filter-chips .ao-chip').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          const col = btn.getAttribute('data-col');
          document.querySelectorAll('#records-grid .ao-card').forEach((card) => {
            card.style.display = col === 'all' || card.getAttribute('data-collection') === col ? '' : 'none';
          });
        });
      });
      const form = document.getElementById('ao-enquiry-form');
      const status = document.getElementById('ao-form-status');
      const endpoint = ${JSON.stringify(submitEndpoint)};
      if (form && status) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (!endpoint) {
            status.textContent = 'Preview mode — publish live to submit directly to Contacts.';
            return;
          }
          const fd = new FormData(form);
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              name: fd.get('name'),
              email: fd.get('email'),
              message: fd.get('message'),
            }),
          });
          if (res.ok) {
            status.textContent = 'Saved to Workspace Contacts collection!';
            form.reset();
          } else {
            status.textContent = 'Unable to send submission.';
          }
        });
      }
    })();
  </script>
</body>
</html>`;
}

export function renderItemDetailHtml(params: RenderSiteParams, record: DataRecord): string {
  const { site, basePath, submitEndpoint } = params;
  const { config } = site;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(record.title)} — ${esc(config.brandName)}</title>
  <style>${templateThemeCss(site.templateId, config.accentColor)}\n${normalizeCustomCss(site.customCss)}</style>
</head>
<body class="ao-sans">
  <header class="ao-nav">
    <div class="ao-wrap ao-nav-inner">
      <a class="ao-brand" href="${esc(basePath || "/")}">← Back to ${esc(config.brandName)}</a>
      <span class="ao-pill">${esc(record.badge || record.collectionSlug)}</span>
    </div>
  </header>
  <main class="ao-wrap" style="padding:48px 0;display:grid;gap:24px">
    <div class="ao-card" style="padding:28px;gap:18px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <span class="ao-pill">${esc(record.collectionSlug)}</span>
          <h1 style="margin:10px 0 4px;font-size:32px;letter-spacing:-0.02em">${esc(record.title)}</h1>
          <div style="color:var(--accent);font-weight:700">${esc(record.subtitle)}</div>
        </div>
        <div style="font-size:18px;font-weight:800">${esc(record.metric)}</div>
      </div>
      <img src="${esc(artworkDataUri(record.artworkKey))}" alt="${esc(record.title)}" style="width:100%;max-height:360px;object-fit:cover;border-radius:14px;border:1px solid var(--border)" />
      <p style="font-size:16px;color:var(--muted);margin:0">${esc(record.summary)}</p>
      <div class="ao-tags">${record.tags.map((t) => `<span class="ao-tag">${esc(t)}</span>`).join("")}</div>
    </div>
    ${
      submitEndpoint
        ? `<div class="ao-contact">
            <div>
              <h2 style="margin:0 0 8px">Inquire About ${esc(record.title)}</h2>
              <p style="margin:0;color:var(--muted)">Recorded inside ${esc(config.brandName)} Contacts collection.</p>
            </div>
            <form id="ao-item-form" style="display:grid;gap:10px">
              <input class="ao-input" name="name" required placeholder="Your Name" />
              <input class="ao-input" name="email" type="email" required placeholder="Email" />
              <textarea class="ao-input" name="message" rows="3" required>Interested in ${esc(record.title)}</textarea>
              <button class="ao-btn ao-btn-primary" type="submit">Send Inquiry</button>
              <div id="ao-item-status" style="font-size:13px;font-weight:600"></div>
            </form>
          </div>
          <script>
            document.getElementById('ao-item-form')?.addEventListener('submit', async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              const res = await fetch(${JSON.stringify(submitEndpoint)}, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), message: fd.get('message'), itemTitle: ${JSON.stringify(record.title)} })
              });
              document.getElementById('ao-item-status').textContent = res.ok ? 'Saved to Contacts collection!' : 'Submission failed.';
            });
          </script>`
        : ""
    }
  </main>
</body>
</html>`;
}
