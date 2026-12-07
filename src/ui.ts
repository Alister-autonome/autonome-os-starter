import {
  SPECTRUM_COMPONENTS_CSS,
  SPECTRUM_SWATCHES,
  SPECTRUM_TOKENS_CSS,
} from "./design-system/spectrum.js";
import { TEMPLATE_CATALOG } from "./seed.js";

function escHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderStudioHtml(opts: {
  workspaceName: string;
  workspaceTagline: string;
  origin: string;
}): string {
  const name = escHtml(opts.workspaceName || "Autonome OS");
  const tagline = escHtml(opts.workspaceTagline || "Bring Your Own MCP, Shell & AI Agent");
  const catalogJson = JSON.stringify(TEMPLATE_CATALOG);
  const swatchesJson = JSON.stringify(SPECTRUM_SWATCHES);

  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${name} — Adobe Spectrum 2 · BetterAuth · MCP &amp; Shell</title>
  <style>
    ${SPECTRUM_TOKENS_CSS}
    ${SPECTRUM_COMPONENTS_CSS}

    .app { display: grid; grid-template-rows: 58px 1fr; height: 100vh; overflow: hidden; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 0 18px; background: var(--s2-layer); border-bottom: 1px solid var(--s2-border); z-index: 20;
    }
    .brand { display: flex; align-items: center; gap: 10px; border: 0; background: transparent; cursor: pointer; padding: 0; }
    .brand-mark {
      width: 30px; height: 30px; border-radius: 9px;
      background: linear-gradient(135deg, var(--s2-accent), #7c3aed);
      display: grid; place-items: center; color: #fff; font-weight: 800; font-size: 13px;
    }
    .brand-name { font-weight: 800; font-size: 15px; letter-spacing: -0.02em; }
    .crumb { font-size: 12.5px; color: var(--s2-ink-soft); font-weight: 600; padding-left: 10px; border-left: 1px solid var(--s2-border); }
    .topbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

    .body { display: grid; grid-template-columns: 254px 1fr; min-height: 0; overflow: hidden; }
    @media (max-width: 960px) {
      .body { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
      .rail { flex-direction: row !important; overflow-x: auto; border-right: 0 !important; border-bottom: 1px solid var(--s2-border); padding: 8px 12px !important; }
      .rail-foot { display: none !important; }
      .crumb { display: none; }
    }

    .rail {
      background: var(--s2-layer); border-right: 1px solid var(--s2-border);
      display: flex; flex-direction: column; justify-content: space-between;
      padding: 14px 10px; gap: 10px; min-height: 0;
    }
    .rail-top { display: flex; flex-direction: column; gap: 14px; overflow-y: auto; min-height: 0; }
    .rail-label {
      font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
      color: var(--s2-ink-soft); padding: 0 10px 4px;
    }
    .rail-section-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 10px 4px; }
    .rail-section-head .rail-label { padding: 0; }
    .rail-nav { display: flex; flex-direction: column; gap: 3px; }
    .rail-item, .rail-site {
      display: flex; align-items: center; gap: 9px; width: 100%; padding: 8px 10px;
      border-radius: var(--s2-radius-ctrl); border: 0; background: transparent;
      color: var(--s2-ink-muted); font-size: 13px; font-weight: 600; cursor: pointer; text-align: left;
      transition: background .12s, color .12s;
    }
    .rail-item:hover, .rail-site:hover { background: var(--s2-subtle); color: var(--s2-ink); }
    .rail-item.active, .rail-site.active { background: var(--s2-accent-soft); color: var(--s2-accent); }
    .rail-badge {
      margin-left: auto; font-size: 11px; font-weight: 700; padding: 1px 7px;
      border-radius: var(--s2-radius-pill); background: var(--s2-subtle); color: var(--s2-ink-muted);
    }
    .rail-item.active .rail-badge { background: color-mix(in srgb, var(--s2-accent) 22%, transparent); color: var(--s2-accent); }
    .site-dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 auto; border: 1px solid rgba(128,128,128,.25); }
    .site-meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
    .site-title { font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .site-sub { font-size: 11px; color: var(--s2-ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .rail-foot {
      padding: 10px 12px; border-radius: 12px; background: var(--s2-subtle); border: 1px solid var(--s2-border);
      display: flex; flex-direction: column; gap: 7px; font-size: 12px;
    }

    .main-shell { display: flex; flex-direction: column; min-height: 0; overflow: hidden; position: relative; }
    .main { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
    .scroll { flex: 1; overflow-y: auto; padding: 24px 28px 44px; }
    .wrap { max-width: 1260px; margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }

    .drawer {
      border-top: 1px solid var(--s2-border-strong); background: var(--s2-term-bg); color: var(--s2-term-ink);
      display: flex; flex-direction: column; height: 270px; flex-shrink: 0;
    }
    .drawer.hidden { display: none; }
    .drawer-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 8px 14px; border-bottom: 1px solid var(--s2-term-border); font-size: 12px;
    }
    .drawer-log {
      flex: 1; overflow-y: auto; padding: 10px 14px; font-family: var(--s2-mono);
      font-size: 12px; line-height: 1.5; display: flex; flex-direction: column; gap: 8px;
    }
    .drawer-input-row {
      display: flex; gap: 8px; padding: 8px 12px; border-top: 1px solid var(--s2-term-border); align-items: center;
    }
    .term-input {
      flex: 1; background: transparent; border: 0; color: #f8fafc; font-family: var(--s2-mono);
      font-size: 12.5px; outline: none;
    }

    .hero {
      background: var(--s2-layer); border: 1px solid var(--s2-border); border-radius: 18px;
      padding: 26px 28px; display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 24px; align-items: center;
      box-shadow: var(--s2-shadow-sm);
    }
    @media (max-width: 900px) { .hero { grid-template-columns: 1fr; } }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
    .kpi { background: var(--s2-layer); border: 1px solid var(--s2-border); border-radius: 12px; padding: 14px 16px; }
    .kpi-val { font-size: 26px; font-weight: 800; letter-spacing: -0.02em; }
    .kpi-lbl { font-size: 12px; color: var(--s2-ink-muted); font-weight: 600; margin-top: 2px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 16px; }
    .thumb { aspect-ratio: 16 / 10; background: var(--s2-subtle); border-bottom: 1px solid var(--s2-border); position: relative; overflow: hidden; }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }

    .swatch-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 12px; }
    .swatch-card {
      background: var(--s2-layer); border: 1px solid var(--s2-border); border-radius: 12px;
      padding: 12px; display: flex; align-items: center; gap: 12px;
    }
    .swatch-chip {
      width: 38px; height: 38px; border-radius: 10px; border: 1px solid rgba(128,128,128,.25); flex: 0 0 auto;
    }

    .studio { display: grid; grid-template-columns: 390px 1fr; flex: 1; min-height: 0; overflow: hidden; }
    @media (max-width: 1020px) { .studio { grid-template-columns: 1fr; grid-template-rows: 420px 1fr; } }
    .inspector { background: var(--s2-layer); border-right: 1px solid var(--s2-border); display: flex; flex-direction: column; min-height: 0; }
    .inspector-head { padding: 10px 12px; border-bottom: 1px solid var(--s2-border); display: flex; justify-content: space-between; align-items: center; }
    .inspector-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px; }
    .chat-box { display: flex; flex-direction: column; height: 100%; gap: 10px; }
    .chat-log { flex: 1; min-height: 180px; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; padding-right: 4px; }
    .msg { padding: 9px 12px; border-radius: 11px; font-size: 12.5px; line-height: 1.45; max-width: 94%; }
    .msg.user { align-self: flex-end; background: var(--s2-accent); color: #ffffff; }
    .msg.assistant { align-self: flex-start; background: var(--s2-subtle); border: 1px solid var(--s2-border); color: var(--s2-ink); }
    .tool-tag { display: inline-block; margin: 4px 4px 0 0; padding: 2px 8px; border-radius: 9999px; font-size: 11px; font-weight: 700; background: var(--s2-positive-soft); color: var(--s2-positive); }
    .tool-tag.err { background: var(--s2-negative-soft); color: var(--s2-negative); }

    .stage { display: flex; flex-direction: column; min-height: 0; background: var(--s2-subtle); }
    .stage-bar {
      padding: 8px 14px; background: var(--s2-layer); border-bottom: 1px solid var(--s2-border);
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
    }
    .browser-wrap { flex: 1; padding: 14px; display: flex; justify-content: center; min-height: 0; overflow: auto; }
    .browser {
      background: #ffffff; border: 1px solid var(--s2-border-strong); border-radius: 14px;
      display: flex; flex-direction: column; overflow: hidden; box-shadow: var(--s2-shadow-sm);
      width: 100%; height: 100%; transition: width .2s ease;
    }
    .browser.tablet { width: 780px; max-width: 100%; }
    .browser.mobile { width: 390px; max-width: 100%; }
    .browser-chrome {
      height: 36px; background: var(--s2-subtle); border-bottom: 1px solid var(--s2-border);
      display: flex; align-items: center; justify-content: space-between; padding: 0 12px; gap: 10px;
    }
    .dots { display: flex; gap: 5px; }
    .dots span { width: 9px; height: 9px; border-radius: 50%; background: var(--s2-border-strong); }
    .urlbar {
      flex: 1; background: var(--s2-layer); border: 1px solid var(--s2-border); border-radius: 9999px;
      padding: 3px 12px; font-size: 11.5px; color: var(--s2-ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .browser iframe { width: 100%; flex: 1; border: 0; background: #fff; }
  </style>
</head>
<body>
  <div class="app">
    <header class="topbar">
      <div style="display:flex;align-items:center;gap:12px">
        <button class="brand" id="logo-home-btn" type="button">
          <span class="brand-mark">A</span>
          <span class="brand-name">${name}</span>
        </button>
        <span class="crumb" id="header-crumb">Loading...</span>
      </div>
      <div class="topbar-actions">
        <button class="s2-btn secondary sm" id="cmd-palette-btn" type="button" title="Command Palette (Ctrl+K)">⌘K Search</button>
        <button class="s2-btn secondary sm" id="toggle-shell-btn" type="button" title="Toggle Shell Drawer">&gt;_ Shell</button>
        <button class="s2-btn secondary sm" id="theme-toggle-btn" type="button">Theme</button>
        <button class="s2-btn secondary sm" id="auth-header-btn" type="button">Sign In</button>
        <a class="s2-btn secondary sm" id="header-live-link" href="/sites/autonome-lab" target="_blank" rel="noopener">Live Site ↗</a>
        <button class="s2-btn primary sm" id="header-publish-btn" type="button">+ New Site</button>
      </div>
    </header>

    <div class="body">
      <aside class="rail">
        <div class="rail-top">
          <div>
            <div class="rail-label">Workspace</div>
            <nav class="rail-nav" id="rail-nav">
              <button class="rail-item active" data-view="overview" type="button">Overview</button>
              <button class="rail-item" data-view="integrations" type="button">
                <span>MCP &amp; Shell</span>
                <span class="rail-badge" id="rail-mcp-count">0</span>
              </button>
              <button class="rail-item" data-view="workflows" type="button">
                <span>Workflows &amp; Chats</span>
                <span class="rail-badge" id="rail-wf-count">0</span>
              </button>
              <button class="rail-item" data-view="templates" type="button">
                <span>Templates</span>
                <span class="rail-badge">6</span>
              </button>
              <button class="rail-item" data-view="studio" type="button">AI Studio</button>
              <button class="rail-item" data-view="collections" type="button">
                <span>Data Collections</span>
                <span class="rail-badge" id="rail-rec-count">0</span>
              </button>
              <button class="rail-item" data-view="essentials" type="button">
                <span>Essentials &amp; Theme</span>
                <span class="rail-badge">S2</span>
              </button>
            </nav>
          </div>
          <div>
            <div class="rail-section-head">
              <div class="rail-label">Published Sites</div>
              <button class="s2-btn quiet sm" id="rail-add-site-btn" style="padding:2px 7px;color:var(--s2-accent)" type="button">+ New</button>
            </div>
            <nav class="rail-nav" id="rail-sites-list"></nav>
          </div>
        </div>
        <div class="rail-foot">
          <div style="font-weight:700;display:flex;align-items:center;gap:6px">
            <span style="width:8px;height:8px;border-radius:50%;background:var(--s2-positive)"></span>
            <span id="rail-agent-status">Workers AI Ready</span>
          </div>
          <span style="color:var(--s2-ink-muted);line-height:1.35">${tagline}</span>
          <button class="s2-btn secondary sm" id="rail-byo-btn" type="button">Configure AI Key</button>
        </div>
      </aside>

      <div class="main-shell">
        <main class="main" id="main-view">
          <div class="scroll"><div class="wrap">Loading Autonome OS Starter...</div></div>
        </main>

        <section class="drawer hidden" id="shell-drawer">
          <div class="drawer-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong>&gt;_ Workspace Shell</strong>
              <span style="color:#94a3b8" id="drawer-bridge-label">Built-in CLI Ready</span>
              <button class="s2-chip" data-shell-cmd="help" type="button">help</button>
              <button class="s2-chip" data-shell-cmd="status" type="button">status</button>
              <button class="s2-chip" data-shell-cmd="sites" type="button">sites</button>
              <button class="s2-chip" data-shell-cmd="mcp list" type="button">mcp list</button>
              <button class="s2-chip" data-shell-cmd="records projects" type="button">records projects</button>
            </div>
            <button class="s2-btn quiet sm" id="drawer-close-btn" style="color:#cbd5e1" type="button">Hide</button>
          </div>
          <div class="drawer-log" id="drawer-log"></div>
          <form class="drawer-input-row" id="drawer-form">
            <span style="color:#60a5fa;font-family:var(--s2-mono);font-size:12.5px">autonome$</span>
            <input class="term-input" id="drawer-input" placeholder='Type "help", "mcp list", or "shell ls -la"...' />
            <button class="s2-btn primary sm" type="submit">Run</button>
          </form>
        </section>
      </div>
    </div>
  </div>

  <div id="modal-root"></div>
  <div id="toast-root"></div>

  <script>
  (() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((r) => r.forEach((x) => x.unregister())).catch(() => {});
    }

    const TEMPLATES = ${catalogJson};
    const SWATCHES = ${swatchesJson};
    const THEME_KEY = 'autonome_theme_v1';
    const BYO_KEY = 'autonome_byo_agent_v1';

    const state = {
      view: 'overview',
      intTab: 'mcp',
      wfTab: 'workflows',
      wfFilter: 'all',
      studioTab: 'agent',
      colSlug: 'all',
      colSearch: '',
      tplFilter: 'all',
      viewport: 'desktop',
      drawerOpen: false,
      overview: null,
      authStatus: null,
      health: null,
      activeSlug: 'autonome-lab',
      activeThreadId: null,
      threadMessages: [],
      previewHtml: '',
      busy: false,
      runningWorkflowId: null,
      undoSnapshot: null,
      modal: null,
      authMode: 'signin',
      toast: null,
      toastTimer: null,
      mcpCallOutput: null,
      byoAgent: loadJson(BYO_KEY, { enabled: false, provider: 'openai_compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' }),
    };

    try {
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (savedTheme === 'dark' || savedTheme === 'light') {
        document.documentElement.setAttribute('data-theme', savedTheme);
      }
    } catch {}

    function loadJson(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch { return fallback; }
    }

    function esc(s) {
      return String(s ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    }

    async function api(path, method = 'GET', body) {
      const res = await fetch(path, {
        method,
        headers: body !== undefined ? { 'content-type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.message || ('Request failed: ' + res.status));
      return data;
    }

    function showToast(msg, isErr) {
      state.toast = { msg, isErr: Boolean(isErr) };
      clearTimeout(state.toastTimer);
      state.toastTimer = setTimeout(() => { state.toast = null; renderToast(); }, 3400);
      renderToast();
    }

    function renderToast() {
      const root = document.getElementById('toast-root');
      if (!root) return;
      root.innerHTML = state.toast ? '<div class="s2-toast ' + (state.toast.isErr ? 'err' : '') + '">' + esc(state.toast.msg) + '</div>' : '';
    }

    function activeSite() {
      const sites = state.overview?.sites || [];
      return sites.find((s) => s.slug === state.activeSlug) || sites[0] || null;
    }

    async function refreshPreview() {
      const site = activeSite();
      if (!site) return;
      const res = await api('/api/sites/preview', 'POST', {
        slug: site.slug,
        templateId: site.templateId,
        config: site.config,
        customCss: site.customCss ?? null,
        customHtml: site.customHtml ?? null,
      });
      state.previewHtml = res.html;
    }

    async function loadActiveThread(preferredId) {
      const threads = (state.overview?.threads || []).filter((t) => t.siteSlug === state.activeSlug);
      const chosen = (preferredId && threads.find((t) => t.id === preferredId))
        || threads.find((t) => t.id === state.activeThreadId)
        || threads[0];
      if (!chosen) {
        state.activeThreadId = null;
        state.threadMessages = [];
        return;
      }
      state.activeThreadId = chosen.id;
      try {
        const res = await api('/api/threads/' + encodeURIComponent(chosen.id) + '/messages');
        state.threadMessages = res.messages || [];
      } catch {
        state.threadMessages = [];
      }
    }

    async function openSiteWorkspace(slug, tab = 'agent', threadId = null) {
      state.activeSlug = slug;
      state.view = 'studio';
      state.studioTab = tab;
      await Promise.all([refreshPreview(), loadActiveThread(threadId)]);
      render();
    }

    async function runShell(cmd, bridgeId) {
      if (!cmd.trim()) return;
      try {
        const res = await api('/api/shell/exec', 'POST', { command: cmd, bridgeId });
        state.overview = await api('/api/overview');
        if (cmd.trim().toLowerCase().startsWith('publish')) await refreshPreview();
        renderShellDrawer();
        if (state.view === 'integrations') render();
        if (res.exitCode !== 0) showToast('Shell exited with code ' + res.exitCode, true);
      } catch (err) {
        showToast(err.message, true);
      }
    }

    async function runWorkflowNow(workflowId) {
      if (state.busy) return;
      state.busy = true;
      state.runningWorkflowId = workflowId;
      render();
      try {
        const wf = (state.overview?.workflows || []).find((w) => w.id === workflowId);
        const siteThread = wf ? (state.overview?.threads || []).find((t) => t.siteSlug === wf.siteSlug)?.id : undefined;
        const res = await api('/api/workflows/' + encodeURIComponent(workflowId) + '/run', 'POST', {
          threadId: siteThread,
          byoAgent: state.byoAgent.enabled && state.byoAgent.apiKey ? state.byoAgent : null,
        });
        state.overview = res.overview;
        state.activeSlug = res.activeSite.slug;
        state.previewHtml = res.previewHtml;
        if (res.threadId) state.activeThreadId = res.threadId;
        if (Array.isArray(res.messages)) state.threadMessages = res.messages;
        showToast('Workflow "' + res.workflow.name + '" completed.');
      } catch (err) {
        showToast(err.message, true);
      }
      state.busy = false;
      state.runningWorkflowId = null;
      render();
    }

    async function bootstrapWorkspaceData() {
      const [authStatus, health] = await Promise.all([
        api('/api/auth-status'),
        api('/api/health').catch(() => null),
      ]);
      state.authStatus = authStatus;
      state.health = health;
      if (authStatus.authRequired && !authStatus.user) {
        state.overview = null;
        return;
      }
      state.overview = await api('/api/overview');
      if (!activeSite() && state.overview.sites.length) state.activeSlug = state.overview.sites[0].slug;
      await Promise.all([refreshPreview(), loadActiveThread()]);
    }

    function renderChrome() {
      document.querySelectorAll('#rail-nav .rail-item').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === state.view);
        b.onclick = () => { state.view = b.dataset.view; render(); };
      });

      const site = activeSite();
      const crumbs = {
        overview: 'Overview',
        integrations: 'BYO MCP Servers & Shell Bridges',
        workflows: 'Workflows & AI Chats',
        templates: 'Starter Templates (6)',
        studio: 'AI Studio · /sites/' + (site?.slug || 'autonome-lab'),
        collections: 'SQLite Data Collections',
        essentials: 'Essentials · BetterAuth & Adobe Spectrum 2',
      };
      const crumbEl = document.getElementById('header-crumb');
      if (crumbEl) crumbEl.textContent = crumbs[state.view] || 'Autonome OS';

      const authBtn = document.getElementById('auth-header-btn');
      if (authBtn) {
        const u = state.authStatus?.user;
        authBtn.textContent = u ? ('● ' + (u.name || u.email)) : 'Sign In (BetterAuth)';
        authBtn.onclick = () => { state.modal = { type: 'auth' }; renderModal(); };
      }

      const ov = state.overview;
      if (ov) {
        const mcpCnt = document.getElementById('rail-mcp-count');
        const wfCnt = document.getElementById('rail-wf-count');
        const recCnt = document.getElementById('rail-rec-count');
        if (mcpCnt) mcpCnt.textContent = String(ov.stats.connectedMcpCount + ov.stats.shellBridgesCount);
        if (wfCnt) wfCnt.textContent = String(ov.workflows.length + ov.threads.length);
        if (recCnt) recCnt.textContent = String(ov.stats.totalRecords);

        const sitesList = document.getElementById('rail-sites-list');
        if (sitesList) {
          sitesList.innerHTML = ov.sites.map((s) => {
            const tCnt = ov.threads.filter((t) => t.siteSlug === s.slug).length;
            const wCnt = ov.workflows.filter((w) => w.siteSlug === s.slug).length;
            const isAct = state.view === 'studio' && state.activeSlug === s.slug;
            return '<button class="rail-site ' + (isAct ? 'active' : '') + '" data-site-slug="' + esc(s.slug) + '" type="button">'
              + '<span class="site-dot" style="background:' + esc(s.config.accentColor) + '"></span>'
              + '<span class="site-meta"><span class="site-title">' + esc(s.config.brandName) + '</span>'
              + '<span class="site-sub">/sites/' + esc(s.slug) + ' · ' + tCnt + 'c · ' + wCnt + 'w</span></span></button>';
          }).join('');
          sitesList.querySelectorAll('[data-site-slug]').forEach((btn) => {
            btn.onclick = () => void openSiteWorkspace(btn.dataset.siteSlug, 'agent');
          });
        }
      }

      const liveLink = document.getElementById('header-live-link');
      if (liveLink && site) {
        liveLink.href = site.liveUrl;
        liveLink.textContent = 'Live: /sites/' + site.slug + ' ↗';
      }

      const agentStatus = document.getElementById('rail-agent-status');
      if (agentStatus) {
        agentStatus.textContent = state.byoAgent.enabled && state.byoAgent.apiKey ? 'BYO Agent Active' : 'Workers AI Ready';
      }

      const themeBtn = document.getElementById('theme-toggle-btn');
      if (themeBtn) {
        const cur = document.documentElement.getAttribute('data-theme') || 'light';
        themeBtn.textContent = cur === 'dark' ? '☀ Spectrum Light' : '☾ Spectrum Dark';
        themeBtn.onclick = () => {
          const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
          document.documentElement.setAttribute('data-theme', next);
          try { localStorage.setItem(THEME_KEY, next); } catch {}
          render();
        };
      }

      document.getElementById('logo-home-btn').onclick = () => { state.view = 'overview'; render(); };
      document.getElementById('header-publish-btn').onclick = () => { state.view = 'templates'; render(); };
      document.getElementById('rail-add-site-btn').onclick = () => { state.view = 'templates'; render(); };
      document.getElementById('rail-byo-btn').onclick = () => { state.view = 'studio'; state.studioTab = 'byo'; render(); };
      document.getElementById('cmd-palette-btn').onclick = () => { state.modal = { type: 'palette' }; renderModal(); };
      document.getElementById('toggle-shell-btn').onclick = () => { state.drawerOpen = !state.drawerOpen; renderShellDrawer(); };
    }

    function renderShellDrawer() {
      const drawer = document.getElementById('shell-drawer');
      if (!drawer) return;
      drawer.classList.toggle('hidden', !state.drawerOpen);
      const ov = state.overview;
      const lbl = document.getElementById('drawer-bridge-label');
      if (lbl && ov) {
        lbl.textContent = ov.shellBridges.length
          ? 'Bridge: ' + ov.shellBridges[0].name + ' (' + (ov.shellBridges[0].lastStatus || 'connected') + ')'
          : 'Built-in CLI (attach Local Shell Bridge for OS commands)';
      }
      const log = document.getElementById('drawer-log');
      if (log && ov) {
        const entries = (ov.shellHistory || []).slice(0, 12).reverse();
        log.innerHTML = entries.length
          ? entries.map((e) =>
              '<div><div style="color:#60a5fa">$ ' + esc(e.command) + ' <span style="color:#64748b">[' + esc(e.mode) + (e.targetName ? ':' + esc(e.targetName) : '') + ' · ' + e.durationMs + 'ms]</span></div>'
              + '<pre style="margin:2px 0 0;white-space:pre-wrap;color:' + (e.exitCode === 0 ? '#e2e8f0' : '#fca5a5') + '">' + esc(e.output) + '</pre></div>'
            ).join('')
          : '<div style="color:#94a3b8">Workspace Shell ready. Click "help" above or type a command below.</div>';
        log.scrollTop = log.scrollHeight;
      }

      document.getElementById('drawer-close-btn').onclick = () => { state.drawerOpen = false; renderShellDrawer(); };
      document.querySelectorAll('[data-shell-cmd]').forEach((b) => {
        b.onclick = () => void runShell(b.dataset.shellCmd);
      });
      const form = document.getElementById('drawer-form');
      if (form) {
        form.onsubmit = (e) => {
          e.preventDefault();
          const inp = document.getElementById('drawer-input');
          const cmd = inp.value;
          inp.value = '';
          void runShell(cmd);
        };
      }
    }

    function renderOverview() {
      const ov = state.overview;
      const first = activeSite();
      const user = state.authStatus?.user;
      return '<div class="scroll"><div class="wrap">'
        + '<section class="hero">'
        + '<div>'
        + '<span class="s2-pill blue">Adobe Spectrum 2 · BetterAuth · Cloudflare Workers</span>'
        + '<h1 style="margin:12px 0 10px;font-size:clamp(1.7rem,3vw,2.45rem);letter-spacing:-0.03em;line-height:1.1">Your Extendable Agentic OS Starter</h1>'
        + '<p style="margin:0 0 18px;color:var(--s2-ink-muted);font-size:14.5px;line-height:1.55">Fork on GitHub, click Deploy to Cloudflare, and customize every layer: <strong>BetterAuth</strong> inside SQLite Durable Objects, <strong>Adobe Spectrum 2</strong> design tokens, built-in + remote <strong>MCP</strong>, attachable <strong>Shell</strong>, and AI-editable websites.</p>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap">'
        + '<button class="s2-btn primary lg" id="ov-mcp-btn" type="button">Connect MCP &amp; Shell →</button>'
        + '<button class="s2-btn secondary lg" id="ov-ess-btn" type="button">Auth &amp; Spectrum 2</button>'
        + '<button class="s2-btn secondary lg" id="ov-tpl-btn" type="button">Publish a Site</button>'
        + '</div>'
        + '</div>'
        + '<div class="s2-card" style="box-shadow:none">'
        + '<div class="thumb"><img src="/api/sites/' + esc(first?.slug || 'autonome-lab') + '/thumb.svg" alt="Showcase Preview" /></div>'
        + '<div style="padding:12px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px">'
        + '<div><div style="font-size:11px;font-weight:700;color:var(--s2-positive)">LIVE ON WORKER EDGE</div><div style="font-weight:700">' + esc(first?.config.brandName || 'Autonome Lab') + '</div></div>'
        + '<button class="s2-btn ai sm ov-open-site" data-slug="' + esc(first?.slug || 'autonome-lab') + '" type="button">Open Studio</button>'
        + '</div></div>'
        + '</section>'
        + '<section class="kpis">'
        + '<div class="kpi"><div class="kpi-val">' + ov.stats.publishedSitesCount + '</div><div class="kpi-lbl">Published Sites</div></div>'
        + '<div class="kpi"><div class="kpi-val">' + ov.stats.connectedMcpCount + ' <span style="font-size:14px;color:var(--s2-ink-soft)">(' + ov.stats.discoveredMcpToolsCount + ' tools)</span></div><div class="kpi-lbl">BYO MCP Servers</div></div>'
        + '<div class="kpi"><div class="kpi-val">' + ov.stats.shellBridgesCount + '</div><div class="kpi-lbl">BYO Shell Bridges</div></div>'
        + '<div class="kpi"><div class="kpi-val">' + (user ? 'Signed In' : (state.authStatus?.authRequired ? 'Locked' : 'Open Demo')) + '</div><div class="kpi-lbl">BetterAuth Status</div></div>'
        + '</section>'
        + '<section>'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">'
        + '<div><h2 style="margin:0;font-size:19px">Your Published Sites</h2><p style="margin:2px 0 0;font-size:13px;color:var(--s2-ink-muted)">Each site has persisted AI chats, runnable workflows, and live SQLite collection feeds.</p></div>'
        + '<button class="s2-btn secondary sm" id="ov-new-site-btn" type="button">+ New Site from Template</button>'
        + '</div>'
        + '<div class="grid">'
        + ov.sites.map((s) => {
            const c = ov.threads.filter((t) => t.siteSlug === s.slug).length;
            const w = ov.workflows.filter((x) => x.siteSlug === s.slug).length;
            return '<article class="s2-card">'
              + '<div class="thumb"><img src="/api/sites/' + esc(s.slug) + '/thumb.svg?v=' + encodeURIComponent(s.updatedAt) + '" alt="' + esc(s.config.brandName) + '" /></div>'
              + '<div style="padding:14px 16px;display:flex;flex-direction:column;gap:8px">'
              + '<div style="display:flex;justify-content:space-between;gap:6px"><span class="s2-pill green">/sites/' + esc(s.slug) + '</span><span class="s2-pill">' + esc(s.templateId) + '</span></div>'
              + '<h3 style="margin:0;font-size:16px">' + esc(s.config.brandName) + '</h3>'
              + '<p style="margin:0;font-size:12.5px;color:var(--s2-ink-muted)">' + c + ' AI Chats · ' + w + ' Workflows</p>'
              + '<div style="display:flex;gap:8px;margin-top:4px">'
              + '<button class="s2-btn primary sm ov-open-site" data-slug="' + esc(s.slug) + '" data-tab="agent" style="flex:1" type="button">AI Studio</button>'
              + '<button class="s2-btn secondary sm ov-open-site" data-slug="' + esc(s.slug) + '" data-tab="workflows" type="button">Workflows</button>'
              + '<a class="s2-btn secondary sm" href="' + esc(s.liveUrl) + '" target="_blank" rel="noopener">Visit ↗</a>'
              + '</div></div></article>';
          }).join('')
        + '</div></section>'
        + '</div></div>';
    }

    function renderEssentials() {
      const a = state.authStatus;
      const h = state.health;
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      const user = a?.user;
      const agentPrompt = 'Read AGENTS.md and customize this Autonome OS fork into a [YOUR NICHE] portal with a new SQLite collection in src/store.ts, an Adobe Spectrum 2 view in src/ui.ts, and passing tests.';

      return '<div class="scroll"><div class="wrap">'
        + '<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px">'
        + '<div><span class="s2-pill blue">Starter Foundations</span><h1 style="margin:8px 0 4px;font-size:24px">Essentials &amp; Adobe Spectrum 2</h1><p style="margin:0;color:var(--s2-ink-muted);font-size:14px">Pre-wired authentication (BetterAuth), design tokens (Adobe Spectrum 2), security headers, rate limiting, and agent-ready repository playbooks.</p></div>'
        + '<button class="s2-btn secondary sm" id="ess-theme-btn" type="button">' + (isDark ? 'Switch to Spectrum Light' : 'Switch to Spectrum Dark') + '</button>'
        + '</div>'
        + '<div class="grid">'
        + '<article class="s2-card" style="padding:18px;gap:12px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0;font-size:17px">BetterAuth (SQLite DO)</h2><span class="s2-pill ' + (a?.authRequired ? 'green' : 'amber') + '">' + (a?.authRequired ? 'Auth Required ON' : 'Open Demo Mode') + '</span></div>'
        + '<p style="margin:0;font-size:13px;color:var(--s2-ink-muted);line-height:1.5">Backed directly by the <code>auth_records</code> SQLite table inside your Durable Object — zero external database provisioning required.</p>'
        + '<div class="s2-well" style="font-size:12.5px;display:grid;gap:6px">'
        + '<div><strong>Session:</strong> ' + (user ? esc(user.name + ' (' + user.email + ')') : 'Not signed in') + '</div>'
        + '<div><strong>Custom Secret:</strong> ' + (a?.hasCustomSecret ? 'Configured (BETTER_AUTH_SECRET)' : 'Using demo fallback (set BETTER_AUTH_SECRET before production lock)') + '</div>'
        + '<div><strong>Providers:</strong> Email/Password' + (a?.providers?.github ? ' · GitHub' : '') + (a?.providers?.google ? ' · Google' : '') + '</div>'
        + '</div>'
        + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto">'
        + (user
            ? '<button class="s2-btn negative sm" id="ess-signout-btn" type="button">Sign Out</button>'
            : '<button class="s2-btn primary sm" id="ess-signin-btn" type="button">Sign In / Create Account</button>')
        + '</div>'
        + '</article>'
        + '<article class="s2-card" style="padding:18px;gap:12px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0;font-size:17px">Modify OS with GitHub Agents</h2><span class="s2-pill blue">AGENTS.md Included</span></div>'
        + '<p style="margin:0;font-size:13px;color:var(--s2-ink-muted);line-height:1.5">Point Copilot Coding Agent, Claude Code, Cursor, or Antigravity at your forked repository using the prompt below. Merging to <code>main</code> auto-deploys via Cloudflare Workers Builds.</p>'
        + '<pre class="s2-code">' + esc(agentPrompt) + '</pre>'
        + '<button class="s2-btn secondary sm" id="copy-agent-prompt-btn" style="align-self:flex-start" type="button">Copy Starter Agent Prompt</button>'
        + '</article>'
        + '<article class="s2-card" style="padding:18px;gap:12px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0;font-size:17px">Runtime Essentials &amp; Health</h2><span class="s2-pill green">HTTP 200 OK</span></div>'
        + '<div class="s2-well" style="font-size:12.5px;display:grid;gap:6px">'
        + '<div><strong>Security Headers:</strong> X-Request-Id, X-Content-Type-Options, Referrer-Policy</div>'
        + '<div><strong>Rate Limiter:</strong> /api/submit (20/min) &amp; /api/agent/chat (30/min)</div>'
        + '<div><strong>Workers AI Binding:</strong> ' + (h?.workersAiBound ? 'Bound (AI)' : 'Check wrangler.jsonc') + '</div>'
        + '<div><strong>MCP Endpoint Auth:</strong> ' + (h?.mcpAuthRequired ? 'Protected (MCP_API_KEY)' : 'Open (set MCP_API_KEY secret to lock)') + '</div>'
        + '</div>'
        + '</article>'
        + '</div>'
        + '<section>'
        + '<h2 style="margin:0 0 10px;font-size:18px">Adobe Spectrum 2 Design Tokens</h2>'
        + '<div class="swatch-grid">'
        + SWATCHES.map((sw) => {
            const hex = isDark ? sw.darkHex : sw.lightHex;
            return '<div class="swatch-card">'
              + '<div class="swatch-chip" style="background:' + esc(hex) + '"></div>'
              + '<div style="min-width:0">'
              + '<div style="font-weight:700;font-size:13px">' + esc(sw.label) + '</div>'
              + '<div style="font-family:var(--s2-mono);font-size:11px;color:var(--s2-accent)">' + esc(sw.token) + ' · ' + esc(hex) + '</div>'
              + '<div style="font-size:11.5px;color:var(--s2-ink-muted)">' + esc(sw.role) + '</div>'
              + '</div></div>';
          }).join('')
        + '</div>'
        + '</section>'
        + '</div></div>';
    }

    function renderIntegrations() {
      const ov = state.overview;
      const mcpEndpoint = location.origin + '/mcp';
      const seg = [
        ['mcp', 'BYO MCP Servers (' + ov.mcpServers.length + ')'],
        ['shell', 'BYO Shell Bridges (' + ov.shellBridges.length + ')'],
        ['expose', 'Expose /mcp Endpoint'],
      ].map(([id, lbl]) => '<button class="' + (state.intTab === id ? 'active' : '') + '" data-int-tab="' + id + '" type="button">' + lbl + '</button>').join('');

      let body = '';
      if (state.intTab === 'mcp') {
        body = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">'
          + '<div><h2 style="margin:0;font-size:18px">Bring Your Own Remote MCP Servers</h2><p style="margin:2px 0 0;font-size:13px;color:var(--s2-ink-muted)">Connect any Streamable HTTP MCP endpoint (e.g. Cloudflare Docs <code>https://docs.mcp.cloudflare.com/mcp</code> or your own Worker MCP).</p></div>'
          + '<button class="s2-btn primary sm" id="int-add-mcp-btn" type="button">+ Connect MCP Server</button>'
          + '</div>'
          + (ov.mcpServers.length
              ? '<div class="grid">' + ov.mcpServers.map((s) =>
                  '<article class="s2-card" style="padding:16px;gap:10px">'
                  + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">'
                  + '<strong>' + esc(s.name) + '</strong>'
                  + '<span class="s2-pill ' + (s.lastError ? 'amber' : 'green') + '">' + s.tools.length + ' tools</span>'
                  + '</div>'
                  + '<div style="font-size:12px;color:var(--s2-ink-muted);word-break:break-all">' + esc(s.endpointUrl) + '</div>'
                  + (s.lastError ? '<div style="font-size:12px;color:var(--s2-negative)">' + esc(s.lastError) + '</div>' : '')
                  + '<div style="display:flex;flex-wrap:wrap;gap:6px">'
                  + (s.tools.length ? s.tools.map((t) => '<button class="s2-chip mcp-call-chip" data-mcp-id="' + esc(s.id) + '" data-tool="' + esc(t.name) + '" type="button">▶ ' + esc(t.name) + '</button>').join('') : '<span style="font-size:12px;color:var(--s2-ink-soft)">Click Discover Tools to load schemas</span>')
                  + '</div>'
                  + '<div style="display:flex;gap:8px;margin-top:auto;padding-top:6px">'
                  + '<button class="s2-btn secondary sm discover-mcp-btn" data-mcp-id="' + esc(s.id) + '" type="button">Discover Tools</button>'
                  + '<button class="s2-btn quiet sm del-mcp-btn" data-mcp-id="' + esc(s.id) + '" style="color:var(--s2-negative);margin-left:auto" type="button">Remove</button>'
                  + '</div></article>'
                ).join('') + '</div>'
              : '<div class="s2-card" style="padding:26px;text-align:center;color:var(--s2-ink-muted)">No remote MCP servers connected yet. Click <strong>+ Connect MCP Server</strong> to point Autonome OS at any Streamable HTTP MCP URL.</div>')
          + (state.mcpCallOutput
              ? '<div class="s2-card" style="padding:14px;gap:8px"><strong>Last MCP Tool Output</strong><pre class="s2-code">' + esc(state.mcpCallOutput) + '</pre></div>'
              : '');
      } else if (state.intTab === 'shell') {
        const localCmd = 'node examples/local-shell-bridge/server.mjs\\ncloudflared tunnel --url http://localhost:8788';
        body = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">'
          + '<div><h2 style="margin:0;font-size:18px">Bring Your Own Shell Bridge</h2><p style="margin:2px 0 0;font-size:13px;color:var(--s2-ink-muted)">Run commands on your laptop, devcontainer, or VPS from the browser terminal and AI Studio via Bearer-authenticated HTTP.</p></div>'
          + '<button class="s2-btn primary sm" id="int-add-bridge-btn" type="button">+ Connect Shell Bridge</button>'
          + '</div>'
          + '<div class="s2-card" style="padding:16px;gap:10px">'
          + '<div style="display:flex;justify-content:space-between;align-items:center"><strong>1. Start Companion Bridge Locally</strong><button class="s2-btn secondary sm" id="copy-bridge-cmd" type="button">Copy Commands</button></div>'
          + '<pre class="s2-code">' + esc(localCmd) + '</pre>'
          + '</div>'
          + (ov.shellBridges.length
              ? '<div class="grid">' + ov.shellBridges.map((b) =>
                  '<article class="s2-card" style="padding:16px;gap:10px">'
                  + '<div style="display:flex;justify-content:space-between;align-items:center"><strong>' + esc(b.name) + '</strong><span class="s2-pill blue">' + esc(b.lastStatus || 'untested') + '</span></div>'
                  + '<div style="font-size:12px;color:var(--s2-ink-muted);word-break:break-all">' + esc(b.endpointUrl) + '</div>'
                  + '<div style="display:flex;gap:8px;margin-top:auto">'
                  + '<button class="s2-btn secondary sm test-bridge-btn" data-br-id="' + esc(b.id) + '" type="button">Ping /health</button>'
                  + '<button class="s2-btn primary sm open-drawer-btn" type="button">Run Command</button>'
                  + '<button class="s2-btn quiet sm del-bridge-btn" data-br-id="' + esc(b.id) + '" style="color:var(--s2-negative);margin-left:auto" type="button">Remove</button>'
                  + '</div></article>'
                ).join('') + '</div>'
              : '<div class="s2-card" style="padding:24px;text-align:center;color:var(--s2-ink-muted)">No Shell Bridges registered yet. Meanwhile you can click <strong>&gt;_ Shell</strong> above to run built-in workspace commands.</div>');
      } else {
        const snippet = JSON.stringify({ mcpServers: { 'autonome-os': { url: mcpEndpoint, headers: { Authorization: 'Bearer OPTIONAL_MCP_API_KEY' } } } }, null, 2);
        body = '<div class="s2-card" style="padding:18px;gap:12px">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">'
          + '<div><h2 style="margin:0;font-size:18px">Built-in Streamable HTTP MCP Endpoint</h2><p style="margin:3px 0 0;font-size:13px;color:var(--s2-ink-muted)">Connect Claude Desktop, Cursor, Antigravity, or VS Code to control your Worker over MCP.</p></div>'
          + '<button class="s2-btn secondary sm" id="copy-mcp-cfg" type="button">Copy Client JSON</button>'
          + '</div>'
          + '<pre class="s2-code">' + esc(snippet) + '</pre>'
          + '<div style="font-size:12.5px;color:var(--s2-ink-muted)">Optional security: add secret <code>MCP_API_KEY</code> in Cloudflare Dashboard → Settings → Variables and Secrets.</div>'
          + '</div>';
      }

      return '<div class="scroll"><div class="wrap">'
        + '<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px">'
        + '<div><span class="s2-pill blue">Extensibility Hub</span><h1 style="margin:8px 0 4px;font-size:24px">MCP Servers &amp; Shell Bridges</h1></div>'
        + '<div class="s2-seg">' + seg + '</div>'
        + '</div>'
        + body
        + '</div></div>';
    }

    function renderWorkflows() {
      const ov = state.overview;
      const f = state.wfFilter;
      const workflows = f === 'all' ? ov.workflows : ov.workflows.filter((w) => w.siteSlug === f);
      const threads = f === 'all' ? ov.threads : ov.threads.filter((t) => t.siteSlug === f);
      const siteOpts = '<option value="all">All Published Sites</option>'
        + ov.sites.map((s) => '<option value="' + esc(s.slug) + '" ' + (f === s.slug ? 'selected' : '') + '>/sites/' + esc(s.slug) + ' — ' + esc(s.config.brandName) + '</option>').join('');

      const listHtml = state.wfTab === 'workflows'
        ? '<div class="grid">' + workflows.map((wf) =>
            '<article class="s2-card" style="padding:15px;gap:10px">'
            + '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><span class="s2-pill blue">/sites/' + esc(wf.siteSlug) + '</span><span class="s2-pill">' + esc(wf.triggerType) + ' · ' + wf.runCount + ' runs</span></div>'
            + '<h3 style="margin:0;font-size:15.5px">' + esc(wf.name) + '</h3>'
            + '<p style="margin:0;font-size:12.5px;color:var(--s2-ink-muted)">' + esc(wf.description || wf.prompt) + '</p>'
            + (wf.lastRunSummary ? '<div style="font-size:11.5px;color:var(--s2-positive);font-weight:600">Last: ' + esc(wf.lastRunSummary) + '</div>' : '')
            + '<div style="display:flex;gap:8px;margin-top:auto">'
            + '<button class="s2-btn primary sm run-wf-btn" data-wf-id="' + esc(wf.id) + '" ' + (state.busy ? 'disabled' : '') + ' type="button">' + (state.runningWorkflowId === wf.id ? 'Running...' : 'Run Now') + '</button>'
            + '<button class="s2-btn secondary sm ov-open-site" data-slug="' + esc(wf.siteSlug) + '" data-tab="workflows" type="button">Studio</button>'
            + '<button class="s2-btn quiet sm del-wf-btn" data-wf-id="' + esc(wf.id) + '" style="color:var(--s2-negative);margin-left:auto" type="button">Delete</button>'
            + '</div></article>'
          ).join('') + '</div>'
        : '<div class="grid">' + threads.map((t) =>
            '<article class="s2-card" style="padding:15px;gap:10px">'
            + '<div style="display:flex;justify-content:space-between;gap:6px"><span class="s2-pill green">/sites/' + esc(t.siteSlug) + '</span><span class="s2-pill">' + t.messageCount + ' msgs</span></div>'
            + '<h3 style="margin:0;font-size:15.5px">' + esc(t.title) + '</h3>'
            + '<p style="margin:0;font-size:12.5px;color:var(--s2-ink-muted)">' + esc(t.lastMessagePreview || 'Ready') + '</p>'
            + '<div style="display:flex;gap:8px;margin-top:auto">'
            + '<button class="s2-btn primary sm open-thread-btn" data-slug="' + esc(t.siteSlug) + '" data-thread-id="' + esc(t.id) + '" style="flex:1" type="button">Open Chat</button>'
            + '<button class="s2-btn quiet sm del-thread-btn" data-thread-id="' + esc(t.id) + '" style="color:var(--s2-negative)" type="button">Delete</button>'
            + '</div></article>'
          ).join('') + '</div>';

      return '<div class="scroll"><div class="wrap">'
        + '<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px">'
        + '<div><span class="s2-pill blue">Automation &amp; History</span><h1 style="margin:8px 0 4px;font-size:24px">Workflows &amp; AI Chats</h1></div>'
        + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
        + '<select class="s2-select" id="wf-filter" style="width:auto">' + siteOpts + '</select>'
        + '<button class="s2-btn secondary sm" id="wf-new-chat-btn" type="button">+ New Chat</button>'
        + '<button class="s2-btn primary sm" id="wf-new-wf-btn" type="button">+ New Workflow</button>'
        + '</div></div>'
        + '<div class="s2-seg" style="width:max-content">'
        + '<button class="' + (state.wfTab === 'workflows' ? 'active' : '') + '" data-wf-tab="workflows" type="button">Workflows (' + workflows.length + ')</button>'
        + '<button class="' + (state.wfTab === 'chats' ? 'active' : '') + '" data-wf-tab="chats" type="button">AI Chats (' + threads.length + ')</button>'
        + '</div>'
        + listHtml
        + '</div></div>';
    }

    function renderTemplates() {
      const list = state.tplFilter === 'all' ? TEMPLATES : TEMPLATES.filter((t) => t.id === state.tplFilter || t.tags.includes(state.tplFilter));
      return '<div class="scroll"><div class="wrap">'
        + '<div><span class="s2-pill blue">6 Generic Starter Layouts</span><h1 style="margin:8px 0 4px;font-size:24px">Pick a Template &amp; Launch</h1><p style="margin:0;color:var(--s2-ink-muted);font-size:14px">Every template binds directly to SQLite Data Collections and can be reshaped by AI Studio, MCP tools, or Workflows.</p></div>'
        + '<div class="grid">'
        + list.map((t) =>
            '<article class="s2-card">'
            + '<div class="thumb"><img src="/api/templates/' + esc(t.id) + '/thumb.svg" alt="' + esc(t.name) + '" /></div>'
            + '<div style="padding:14px 16px;display:flex;flex-direction:column;gap:8px;flex:1">'
            + '<div style="display:flex;justify-content:space-between;gap:6px"><span class="s2-pill blue">' + esc(t.badge) + '</span><span class="s2-pill">' + esc(t.category) + '</span></div>'
            + '<h3 style="margin:0;font-size:16px">' + esc(t.name) + '</h3>'
            + '<p style="margin:0;font-size:12.5px;color:var(--s2-ink-muted);flex:1">' + esc(t.description) + '</p>'
            + '<div style="display:flex;gap:8px;margin-top:4px">'
            + '<button class="s2-btn secondary sm tpl-preview-btn" data-tpl="' + esc(t.id) + '" type="button">Preview</button>'
            + '<button class="s2-btn primary sm tpl-launch-btn" data-tpl="' + esc(t.id) + '" style="flex:1" type="button">Publish Site →</button>'
            + '</div></div></article>'
          ).join('')
        + '</div></div></div>';
    }

    function renderStudio() {
      const ov = state.overview;
      const site = activeSite();
      if (!site) return '<div class="scroll"><div class="wrap">No sites found. Publish one from Templates.</div></div>';

      const segTabs = [
        ['agent', 'Chats'],
        ['workflows', 'Workflows'],
        ['design', 'Design'],
        ['code', 'Code'],
        ['byo', 'Agent'],
      ].map(([id, lbl]) => '<button class="' + (state.studioTab === id ? 'active' : '') + '" data-st-tab="' + id + '" type="button">' + lbl + '</button>').join('');

      const siteThreads = ov.threads.filter((t) => t.siteSlug === site.slug);
      const siteWorkflows = ov.workflows.filter((w) => w.siteSlug === site.slug);

      let insp = '';
      if (state.studioTab === 'agent') {
        const thrOpts = siteThreads.map((t) =>
          '<option value="' + esc(t.id) + '" ' + (t.id === state.activeThreadId ? 'selected' : '') + '>' + esc(t.title) + ' (' + t.messageCount + ')</option>',
        ).join('');
        const msgs = state.threadMessages.length
          ? state.threadMessages
          : [{ role: 'assistant', content: 'Ready to edit /sites/' + site.slug + '. Ask to change layout, copy, accent colors, add records, or call connected MCP tools.', actions: [] }];

        insp = '<div class="chat-box">'
          + '<div class="s2-well" style="display:flex;flex-direction:column;gap:6px;font-size:12px">'
          + '<div style="display:flex;justify-content:space-between;align-items:center"><span><strong>Agent:</strong> ' + (state.byoAgent.enabled && state.byoAgent.apiKey ? esc(state.byoAgent.model || state.byoAgent.provider) : 'Workers AI') + '</span><button class="s2-btn quiet sm" id="st-cfg-agent-btn" type="button">Configure</button></div>'
          + '<div style="display:flex;gap:6px"><select class="s2-select" id="st-thread-sel" style="flex:1;padding:5px 8px;font-size:12px">' + (thrOpts || '<option>Default Chat</option>') + '</select><button class="s2-btn secondary sm" id="st-new-chat-btn" type="button">+ Chat</button></div>'
          + '</div>'
          + '<div class="chat-log" id="chat-log">'
          + msgs.map((m) =>
              '<div class="msg ' + m.role + '"><div>' + esc(m.content || '') + '</div>'
              + (m.actions?.length ? '<div>' + m.actions.map((a) => '<span class="tool-tag ' + (String(a).startsWith('!') ? 'err' : '') + '">' + esc(a) + '</span>').join('') + '</div>' : '')
              + '</div>'
            ).join('')
          + '</div>'
          + '<div style="display:flex;flex-wrap:wrap;gap:5px">'
          + '<button class="s2-chip" data-prompt="Switch to obsidian-noir template, set accentColor to #d4af37, and publish." type="button">Obsidian Gold</button>'
          + '<button class="s2-chip" data-prompt="Change buttons and accent color to #2563eb and publish." type="button">Blue Accent</button>'
          + '<button class="s2-chip" data-prompt="Add a featured Launchpad Guide project record and publish." type="button">+ Add Record</button>'
          + '</div>'
          + '<form id="agent-form" style="display:flex;gap:8px;align-items:flex-end">'
          + '<textarea class="s2-textarea" id="agent-input" rows="2" placeholder="Ask AI to redesign, edit copy, add data, or call MCP..." ' + (state.busy ? 'disabled' : '') + '></textarea>'
          + '<button class="s2-btn ai" type="submit" ' + (state.busy ? 'disabled' : '') + '>' + (state.busy ? '...' : 'Run AI') + '</button>'
          + '</form></div>';
      } else if (state.studioTab === 'workflows') {
        insp = '<div style="display:flex;justify-content:space-between;align-items:center"><strong>Site Workflows (' + siteWorkflows.length + ')</strong><button class="s2-btn primary sm" id="st-new-wf-btn" type="button">+ Workflow</button></div>'
          + siteWorkflows.map((wf) =>
              '<div class="s2-card" style="padding:12px;gap:6px;box-shadow:none">'
              + '<div style="display:flex;justify-content:space-between;gap:6px"><strong style="font-size:13px">' + esc(wf.name) + '</strong><span class="s2-pill">' + wf.runCount + ' runs</span></div>'
              + '<div style="font-size:12px;color:var(--s2-ink-muted)">' + esc(wf.description || wf.prompt) + '</div>'
              + '<div style="display:flex;gap:8px"><button class="s2-btn primary sm run-wf-btn" data-wf-id="' + esc(wf.id) + '" ' + (state.busy ? 'disabled' : '') + ' type="button">' + (state.runningWorkflowId === wf.id ? 'Running...' : 'Run Now') + '</button>'
              + '<button class="s2-btn quiet sm del-wf-btn" data-wf-id="' + esc(wf.id) + '" style="color:var(--s2-negative);margin-left:auto" type="button">Delete</button></div>'
              + '</div>'
            ).join('');
      } else if (state.studioTab === 'design') {
        const c = site.config;
        insp = '<div class="s2-field"><label>Brand Name</label><input class="s2-input" id="ed-brandName" value="' + esc(c.brandName) + '" /></div>'
          + '<div class="s2-field"><label>Tagline</label><input class="s2-input" id="ed-tagline" value="' + esc(c.tagline) + '" /></div>'
          + '<div class="s2-field"><label>Hero Headline</label><input class="s2-input" id="ed-heroHeadline" value="' + esc(c.heroHeadline) + '" /></div>'
          + '<div class="s2-field"><label>Hero Subheadline</label><textarea class="s2-textarea" id="ed-heroSubheadline" rows="2">' + esc(c.heroSubheadline) + '</textarea></div>'
          + '<div style="display:grid;grid-template-columns:1fr auto;gap:8px">'
          + '<div class="s2-field"><label>CTA Label</label><input class="s2-input" id="ed-ctaLabel" value="' + esc(c.ctaLabel) + '" /></div>'
          + '<div class="s2-field"><label>Accent</label><input class="s2-input" id="ed-accentColor" type="color" value="' + esc(c.accentColor) + '" style="width:52px;height:36px;padding:2px" /></div>'
          + '</div>'
          + '<div style="display:flex;gap:8px"><button class="s2-btn secondary" id="save-design-btn" style="flex:1" type="button">Preview</button><button class="s2-btn primary" id="pub-design-btn" style="flex:1" type="button">Publish</button></div>';
      } else if (state.studioTab === 'code') {
        insp = '<div class="s2-field"><label>Custom CSS</label><textarea class="s2-textarea" id="ed-customCss" rows="8">' + esc(site.customCss || '') + '</textarea></div>'
          + '<div class="s2-field"><label>Custom Section HTML</label><textarea class="s2-textarea" id="ed-customHtml" rows="6">' + esc(site.customHtml || '') + '</textarea></div>'
          + '<div style="display:flex;gap:8px"><button class="s2-btn secondary" id="save-code-btn" style="flex:1" type="button">Preview</button><button class="s2-btn primary" id="pub-code-btn" style="flex:1" type="button">Publish</button></div>';
      } else {
        const b = state.byoAgent;
        insp = '<p style="margin:0;font-size:12.5px;color:var(--s2-ink-muted)">Optional: route Studio AI prompts through your own OpenAI, Anthropic, OpenRouter, or Ollama-compatible endpoint (saved locally in your browser).</p>'
          + '<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input id="byo-enabled" type="checkbox" ' + (b.enabled ? 'checked' : '') + ' /> Enable BYO Agent Key</label>'
          + '<div class="s2-field"><label>Provider</label><select class="s2-select" id="byo-provider"><option value="openai_compatible" ' + (b.provider === 'openai_compatible' ? 'selected' : '') + '>OpenAI Compatible</option><option value="anthropic" ' + (b.provider === 'anthropic' ? 'selected' : '') + '>Anthropic Claude</option></select></div>'
          + '<div class="s2-field"><label>Base URL</label><input class="s2-input" id="byo-baseUrl" value="' + esc(b.baseUrl || '') + '" /></div>'
          + '<div class="s2-field"><label>Model</label><input class="s2-input" id="byo-model" value="' + esc(b.model || '') + '" /></div>'
          + '<div class="s2-field"><label>API Key</label><input class="s2-input" id="byo-apiKey" type="password" value="' + esc(b.apiKey || '') + '" /></div>'
          + '<button class="s2-btn primary" id="save-byo-btn" type="button">Save Agent Settings</button>';
      }

      const siteOpts = ov.sites.map((s) => '<option value="' + esc(s.slug) + '" ' + (s.slug === site.slug ? 'selected' : '') + '>/sites/' + esc(s.slug) + '</option>').join('');
      const tplOpts = TEMPLATES.map((t) => '<option value="' + esc(t.id) + '" ' + (t.id === site.templateId ? 'selected' : '') + '>' + esc(t.name) + '</option>').join('');

      return '<div class="studio">'
        + '<aside class="inspector"><div class="inspector-head"><div class="s2-seg">' + segTabs + '</div></div><div class="inspector-body">' + insp + '</div></aside>'
        + '<section class="stage">'
        + '<div class="stage-bar">'
        + '<div style="display:flex;gap:6px;align-items:center"><select class="s2-select" id="st-site-sel" style="width:auto">' + siteOpts + '</select><select class="s2-select" id="st-tpl-sel" style="width:auto">' + tplOpts + '</select></div>'
        + '<div class="s2-seg"><button class="' + (state.viewport === 'desktop' ? 'active' : '') + '" data-vp="desktop" type="button">Desktop</button><button class="' + (state.viewport === 'tablet' ? 'active' : '') + '" data-vp="tablet" type="button">Tablet</button><button class="' + (state.viewport === 'mobile' ? 'active' : '') + '" data-vp="mobile" type="button">Mobile</button></div>'
        + '<div style="display:flex;gap:6px;align-items:center">'
        + '<button class="s2-btn secondary sm" id="st-undo-btn" ' + (state.undoSnapshot ? '' : 'disabled') + ' type="button">Undo</button>'
        + (ov.sites.length > 1 ? '<button class="s2-btn negative sm" id="st-del-site-btn" type="button">Delete</button>' : '')
        + '<button class="s2-btn positive sm" id="st-pub-btn" type="button">Publish</button>'
        + '<a class="s2-btn primary sm" href="' + esc(site.liveUrl) + '" target="_blank" rel="noopener">Open ↗</a>'
        + '</div></div>'
        + '<div class="browser-wrap"><div class="browser ' + state.viewport + '">'
        + '<div class="browser-chrome"><div class="dots"><span></span><span></span><span></span></div><div class="urlbar">' + esc(site.liveUrl) + '</div><span class="s2-pill green" style="font-size:10.5px;padding:1px 8px">Live Feed</span></div>'
        + '<iframe id="studio-iframe" sandbox="allow-scripts allow-forms" title="Site Preview"></iframe>'
        + '</div></div></section></div>';
    }

    function renderCollections() {
      const ov = state.overview;
      const q = state.colSearch.toLowerCase();
      const rows = ov.records.filter((r) =>
        (state.colSlug === 'all' || r.collectionSlug === state.colSlug)
        && (!q || (r.title + ' ' + r.subtitle + ' ' + r.summary).toLowerCase().includes(q)),
      );
      const colTabs = [['all', 'All (' + ov.records.length + ')'], ...ov.collections.map((c) => [c.slug, c.name])]
        .map(([id, lbl]) => '<button class="' + (state.colSlug === id ? 'active' : '') + '" data-col-tab="' + esc(id) + '" type="button">' + esc(lbl) + '</button>').join('');

      return '<div class="scroll"><div class="wrap">'
        + '<div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px">'
        + '<div><span class="s2-pill blue">Durable Object SQLite Database</span><h1 style="margin:8px 0 4px;font-size:24px">Data Collections</h1></div>'
        + '<div style="display:flex;gap:8px;align-items:center">'
        + '<input class="s2-input" id="col-search" value="' + esc(state.colSearch) + '" placeholder="Filter records..." style="width:210px" />'
        + '<button class="s2-btn primary sm" id="col-add-rec-btn" type="button">+ Add Record</button>'
        + '</div></div>'
        + '<div class="s2-seg" style="width:max-content">' + colTabs + '</div>'
        + '<div class="s2-table-wrap"><table><thead><tr><th>Collection</th><th>Title</th><th>Summary</th><th>Metric</th><th>Status</th><th></th></tr></thead><tbody>'
        + rows.map((r) =>
            '<tr><td><span class="s2-pill blue">' + esc(r.collectionSlug) + '</span></td>'
            + '<td><strong>' + esc(r.title) + '</strong><div style="font-size:12px;color:var(--s2-ink-muted)">' + esc(r.subtitle) + '</div></td>'
            + '<td style="max-width:340px;font-size:12.5px;color:var(--s2-ink-muted)">' + esc(r.summary) + '</td>'
            + '<td><span class="s2-pill">' + esc(r.metric || r.badge) + '</span></td>'
            + '<td><span class="s2-pill green">' + esc(r.status) + '</span></td>'
            + '<td><button class="s2-btn quiet sm del-rec-btn" data-id="' + esc(r.id) + '" style="color:var(--s2-negative)" type="button">Delete</button></td></tr>'
          ).join('')
        + '</tbody></table></div></div></div>';
    }

    function renderAuthGate() {
      const p = state.authStatus?.providers || { email: true, github: false, google: false };
      const isSignup = state.authMode === 'signup';
      return '<div class="scroll" style="display:grid;place-items:center;min-height:100%">'
        + '<form class="s2-dialog" id="gate-auth-form" style="max-width:440px">'
        + '<span class="s2-pill blue">BetterAuth Protected Workspace</span>'
        + '<h1 style="margin:0;font-size:22px">' + (isSignup ? 'Create Your Account' : 'Sign In to Autonome OS') + '</h1>'
        + '<p style="margin:0;font-size:13px;color:var(--s2-ink-muted)">This instance has <code>AUTH_REQUIRED=true</code>. Sign in with your BetterAuth credentials stored in SQLite.</p>'
        + (isSignup ? '<div class="s2-field"><label>Name</label><input class="s2-input" id="ga-name" required placeholder="Alex Builder" /></div>' : '')
        + '<div class="s2-field"><label>Email</label><input class="s2-input" id="ga-email" type="email" required placeholder="you@example.com" /></div>'
        + '<div class="s2-field"><label>Password (8+ chars)</label><input class="s2-input" id="ga-pass" type="password" required minlength="8" /></div>'
        + '<button class="s2-btn primary lg" type="submit">' + (isSignup ? 'Create Account &amp; Enter' : 'Sign In') + '</button>'
        + '<button class="s2-btn quiet sm" id="ga-toggle-mode" type="button">' + (isSignup ? 'Already have an account? Sign In' : 'Need an account? Sign Up') + '</button>'
        + ((p.github || p.google)
            ? '<div style="display:flex;gap:8px;padding-top:6px;border-top:1px solid var(--s2-border)">'
              + (p.github ? '<button class="s2-btn secondary sm social-auth-btn" data-prov="github" style="flex:1" type="button">Continue with GitHub</button>' : '')
              + (p.google ? '<button class="s2-btn secondary sm social-auth-btn" data-prov="google" style="flex:1" type="button">Continue with Google</button>' : '')
              + '</div>'
            : '')
        + '</form></div>';
    }

    function wireAuthForm(formId, onDone) {
      const form = document.getElementById(formId);
      if (!form) return;
      const toggle = form.querySelector('#ga-toggle-mode, #ma-toggle-mode');
      if (toggle) toggle.onclick = () => { state.authMode = state.authMode === 'signup' ? 'signin' : 'signup'; onDone(false); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const email = form.querySelector('input[type="email"]').value.trim();
          const password = form.querySelector('input[type="password"]').value;
          const nameInp = form.querySelector('#ga-name, #ma-name');
          if (state.authMode === 'signup') {
            await api('/api/auth/sign-up/email', 'POST', { name: nameInp?.value.trim() || email.split('@')[0], email, password });
          } else {
            await api('/api/auth/sign-in/email', 'POST', { email, password });
          }
          await bootstrapWorkspaceData();
          showToast('Signed in via BetterAuth!');
          onDone(true);
        } catch (err) {
          showToast(err.message, true);
        }
      };
      form.querySelectorAll('.social-auth-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            const res = await api('/api/auth/sign-in/social', 'POST', { provider: b.dataset.prov, callbackURL: location.origin + '/' });
            if (res.url) location.href = res.url;
          } catch (err) { showToast(err.message, true); }
        };
      });
    }

    function renderModal() {
      const root = document.getElementById('modal-root');
      if (!root) return;
      if (!state.modal) { root.innerHTML = ''; return; }
      const m = state.modal;

      if (m.type === 'auth') {
        const u = state.authStatus?.user;
        const p = state.authStatus?.providers || { email: true, github: false, google: false };
        const isSignup = state.authMode === 'signup';
        if (u) {
          root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><div class="s2-dialog">'
            + '<span class="s2-pill green">Signed In via BetterAuth</span>'
            + '<h2 style="margin:0;font-size:20px">' + esc(u.name || 'Workspace Member') + '</h2>'
            + '<div class="s2-well" style="font-size:13px"><strong>Email:</strong> ' + esc(u.email) + '<br><strong>User ID:</strong> ' + esc(u.id) + '</div>'
            + '<div style="display:flex;gap:8px;justify-content:flex-end">'
            + '<button class="s2-btn secondary" id="modal-close" type="button">Close</button>'
            + '<button class="s2-btn negative" id="modal-signout" type="button">Sign Out</button>'
            + '</div></div></div>';
          document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
          document.getElementById('modal-signout').onclick = async () => {
            await api('/api/auth/sign-out', 'POST', {});
            await bootstrapWorkspaceData();
            state.modal = null;
            showToast('Signed out.');
            render();
          };
          return;
        }
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="modal-auth-form">'
          + '<span class="s2-pill blue">BetterAuth · SQLite Durable Object</span>'
          + '<h2 style="margin:0;font-size:20px">' + (isSignup ? 'Create Account' : 'Sign In') + '</h2>'
          + (isSignup ? '<div class="s2-field"><label>Name</label><input class="s2-input" id="ma-name" required placeholder="Alex Builder" /></div>' : '')
          + '<div class="s2-field"><label>Email</label><input class="s2-input" type="email" required placeholder="you@example.com" /></div>'
          + '<div class="s2-field"><label>Password (8+ chars)</label><input class="s2-input" type="password" required minlength="8" /></div>'
          + ((p.github || p.google)
              ? '<div style="display:flex;gap:8px">'
                + (p.github ? '<button class="s2-btn secondary sm social-auth-btn" data-prov="github" style="flex:1" type="button">GitHub</button>' : '')
                + (p.google ? '<button class="s2-btn secondary sm social-auth-btn" data-prov="google" style="flex:1" type="button">Google</button>' : '')
                + '</div>'
              : '')
          + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">'
          + '<button class="s2-btn quiet sm" id="ma-toggle-mode" type="button">' + (isSignup ? 'Have an account? Sign In' : 'Create Account') + '</button>'
          + '<div style="display:flex;gap:8px"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">' + (isSignup ? 'Sign Up' : 'Sign In') + '</button></div>'
          + '</div></form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        wireAuthForm('modal-auth-form', (closeModal) => {
          if (closeModal) state.modal = null;
          render();
        });
        return;
      }

      if (m.type === 'palette') {
        const sites = state.overview?.sites || [];
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><div class="s2-dialog">'
          + '<h3 style="margin:0">Command Palette</h3>'
          + '<div style="display:flex;flex-direction:column;gap:6px">'
          + '<button class="s2-btn secondary pal-go" data-go="integrations" type="button">Connect BYO MCP Server or Shell Bridge</button>'
          + '<button class="s2-btn secondary pal-go" data-go="essentials" type="button">Essentials · BetterAuth &amp; Adobe Spectrum 2</button>'
          + '<button class="s2-btn secondary pal-go" data-go="workflows" type="button">Open Workflows &amp; AI Chats</button>'
          + '<button class="s2-btn secondary pal-go" data-go="collections" type="button">Browse SQLite Data Collections</button>'
          + '<button class="s2-btn secondary" id="pal-shell-btn" type="button">Toggle Workspace Shell (&gt;_)</button>'
          + sites.map((s) => '<button class="s2-btn secondary pal-site" data-slug="' + esc(s.slug) + '" type="button">Edit Site: ' + esc(s.config.brandName) + ' (/sites/' + esc(s.slug) + ')</button>').join('')
          + '</div><button class="s2-btn quiet" id="modal-close" type="button">Close (Esc)</button></div></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('modal-bg').onclick = (e) => { if (e.target.id === 'modal-bg') { state.modal = null; renderModal(); } };
        document.querySelectorAll('.pal-go').forEach((b) => { b.onclick = () => { state.modal = null; state.view = b.dataset.go; render(); }; });
        document.querySelectorAll('.pal-site').forEach((b) => { b.onclick = () => { state.modal = null; void openSiteWorkspace(b.dataset.slug, 'agent'); }; });
        document.getElementById('pal-shell-btn').onclick = () => { state.modal = null; state.drawerOpen = true; renderModal(); renderShellDrawer(); };
        return;
      }

      if (m.type === 'preview_tpl') {
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><div class="s2-dialog wide">'
          + '<div style="padding:10px 16px;border-bottom:1px solid var(--s2-border);display:flex;justify-content:space-between;align-items:center">'
          + '<strong>Template Preview: ' + esc(m.templateId) + '</strong>'
          + '<div style="display:flex;gap:8px"><button class="s2-btn primary sm" id="pal-use-tpl" type="button">Publish This Template →</button><button class="s2-btn secondary sm" id="modal-close" type="button">Close</button></div></div>'
          + '<iframe src="/api/templates/' + esc(m.templateId) + '/preview" style="width:100%;height:100%;border:0"></iframe></div></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('pal-use-tpl').onclick = () => { state.modal = { type: 'launch', templateId: m.templateId }; renderModal(); };
        return;
      }

      if (m.type === 'launch') {
        const meta = TEMPLATES.find((t) => t.id === m.templateId) || TEMPLATES[0];
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="launch-form">'
          + '<h2 style="margin:0;font-size:19px">Publish Site · ' + esc(meta.name) + '</h2>'
          + '<div class="s2-field"><label>Brand Name</label><input class="s2-input" id="ln-brand" value="' + esc(meta.name) + ' Studio" required /></div>'
          + '<div class="s2-field"><label>URL Slug (/sites/...)</label><input class="s2-input" id="ln-slug" value="' + esc(meta.id) + '-demo" required /></div>'
          + '<div class="s2-field"><label>Accent Color</label><input class="s2-input" id="ln-accent" type="color" value="' + esc(meta.palette.accent) + '" style="width:64px;height:36px;padding:2px" /></div>'
          + '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Publish Live →</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('launch-form').onsubmit = async (e) => {
          e.preventDefault();
          const pub = await api('/api/sites/publish', 'POST', {
            slug: document.getElementById('ln-slug').value.trim(),
            templateId: meta.id,
            config: { brandName: document.getElementById('ln-brand').value.trim(), accentColor: document.getElementById('ln-accent').value },
          });
          state.overview = await api('/api/overview');
          state.modal = null;
          await openSiteWorkspace(pub.slug, 'agent');
          showToast('Published /sites/' + pub.slug);
        };
        return;
      }

      if (m.type === 'add_mcp') {
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="mcp-form">'
          + '<h2 style="margin:0;font-size:19px">Connect Remote MCP Server</h2>'
          + '<div class="s2-field"><label>Server Name</label><input class="s2-input" id="mc-name" required placeholder="cloudflare-docs" /></div>'
          + '<div class="s2-field"><label>Streamable HTTP URL</label><input class="s2-input" id="mc-url" required placeholder="https://docs.mcp.cloudflare.com/mcp" /></div>'
          + '<div class="s2-field"><label>Auth Header</label><input class="s2-input" id="mc-hdr" value="Authorization" /></div>'
          + '<div class="s2-field"><label>Bearer Token / API Key (optional)</label><input class="s2-input" id="mc-tok" type="password" placeholder="Leave blank if open" /></div>'
          + '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Connect &amp; Discover</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('mcp-form').onsubmit = async (e) => {
          e.preventDefault();
          try {
            const created = await api('/api/mcp-servers', 'POST', {
              name: document.getElementById('mc-name').value.trim(),
              endpointUrl: document.getElementById('mc-url').value.trim(),
              authHeader: document.getElementById('mc-hdr').value.trim(),
              authToken: document.getElementById('mc-tok').value,
            });
            try { await api('/api/mcp-servers/' + encodeURIComponent(created.id) + '/discover', 'POST', {}); } catch {}
            state.overview = await api('/api/overview');
            state.modal = null;
            showToast('Connected MCP Server "' + created.name + '".');
            render();
          } catch (err) { showToast(err.message, true); }
        };
        return;
      }

      if (m.type === 'add_bridge') {
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="br-form">'
          + '<h2 style="margin:0;font-size:19px">Connect BYO Shell Bridge</h2>'
          + '<div class="s2-field"><label>Bridge Name</label><input class="s2-input" id="br-name" required placeholder="My Laptop Tunnel" /></div>'
          + '<div class="s2-field"><label>Bridge URL (local or cloudflared)</label><input class="s2-input" id="br-url" required placeholder="https://example.trycloudflare.com" /></div>'
          + '<div class="s2-field"><label>Default Working Directory (optional)</label><input class="s2-input" id="br-cwd" placeholder="/workspace" /></div>'
          + '<div class="s2-field"><label>Bearer Token (from server.mjs console)</label><input class="s2-input" id="br-tok" type="password" required /></div>'
          + '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Save &amp; Test</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('br-form').onsubmit = async (e) => {
          e.preventDefault();
          const br = await api('/api/shell-bridges', 'POST', {
            name: document.getElementById('br-name').value.trim(),
            endpointUrl: document.getElementById('br-url').value.trim(),
            defaultCwd: document.getElementById('br-cwd').value.trim(),
            authToken: document.getElementById('br-tok').value,
          });
          try { await api('/api/shell-bridges/' + encodeURIComponent(br.id) + '/test', 'POST', {}); } catch {}
          state.overview = await api('/api/overview');
          state.modal = null;
          showToast('Saved Shell Bridge "' + br.name + '".');
          render();
        };
        return;
      }

      if (m.type === 'add_record') {
        const cols = (state.overview?.collections || []).map((c) => '<option value="' + esc(c.slug) + '">' + esc(c.name) + '</option>').join('');
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="rec-form">'
          + '<h2 style="margin:0;font-size:19px">Add SQLite Collection Record</h2>'
          + '<div class="s2-field"><label>Collection</label><select class="s2-select" id="rc-col">' + cols + '</select></div>'
          + '<div class="s2-field"><label>Title</label><input class="s2-input" id="rc-title" required placeholder="New Starter Module" /></div>'
          + '<div class="s2-field"><label>Subtitle</label><input class="s2-input" id="rc-sub" placeholder="Cloudflare Worker + MCP" /></div>'
          + '<div class="s2-field"><label>Summary</label><textarea class="s2-textarea" id="rc-sum" rows="2" required></textarea></div>'
          + '<div class="s2-field"><label>Metric / Tag</label><input class="s2-input" id="rc-metric" placeholder="v1.0 Ready" /></div>'
          + '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Save Record</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('rec-form').onsubmit = async (e) => {
          e.preventDefault();
          await api('/api/records', 'POST', {
            collectionSlug: document.getElementById('rc-col').value,
            title: document.getElementById('rc-title').value.trim(),
            subtitle: document.getElementById('rc-sub').value.trim(),
            summary: document.getElementById('rc-sum').value.trim(),
            metric: document.getElementById('rc-metric').value.trim(),
            featured: true,
          });
          state.overview = await api('/api/overview');
          await refreshPreview();
          state.modal = null;
          showToast('Saved record to SQLite.');
          render();
        };
        return;
      }

      if (m.type === 'new_chat') {
        const siteOpts = (state.overview?.sites || []).map((s) => '<option value="' + esc(s.slug) + '" ' + (s.slug === (m.slug || state.activeSlug) ? 'selected' : '') + '>/sites/' + esc(s.slug) + '</option>').join('');
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="nc-form">'
          + '<h2 style="margin:0;font-size:19px">Start New AI Chat</h2>'
          + '<div class="s2-field"><label>Site</label><select class="s2-select" id="nc-slug">' + siteOpts + '</select></div>'
          + '<div class="s2-field"><label>Title</label><input class="s2-input" id="nc-title" placeholder="Dark Mode & MCP Integration" /></div>'
          + '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Create Chat</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('nc-form').onsubmit = async (e) => {
          e.preventDefault();
          const slug = document.getElementById('nc-slug').value;
          const thr = await api('/api/sites/' + encodeURIComponent(slug) + '/threads', 'POST', { title: document.getElementById('nc-title').value.trim() });
          state.overview = await api('/api/overview');
          state.modal = null;
          await openSiteWorkspace(slug, 'agent', thr.id);
        };
        return;
      }

      if (m.type === 'new_workflow') {
        const siteOpts = (state.overview?.sites || []).map((s) => '<option value="' + esc(s.slug) + '" ' + (s.slug === (m.slug || state.activeSlug) ? 'selected' : '') + '>/sites/' + esc(s.slug) + '</option>').join('');
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="nw-form">'
          + '<h2 style="margin:0;font-size:19px">Create Site Workflow</h2>'
          + '<div class="s2-field"><label>Site</label><select class="s2-select" id="nw-slug">' + siteOpts + '</select></div>'
          + '<div class="s2-field"><label>Name</label><input class="s2-input" id="nw-name" required placeholder="Release Spotlight Banner" /></div>'
          + '<div class="s2-field"><label>Trigger</label><select class="s2-select" id="nw-trig"><option value="manual">Manual</option><option value="on_record_change">On Record Change</option><option value="weekly">Weekly</option></select></div>'
          + '<div class="s2-field"><label>AI Prompt</label><textarea class="s2-textarea" id="nw-prompt" rows="3" required></textarea></div>'
          + '<div style="display:flex;gap:8px;justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Save Workflow</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        document.getElementById('nw-form').onsubmit = async (e) => {
          e.preventDefault();
          const slug = document.getElementById('nw-slug').value;
          await api('/api/sites/' + encodeURIComponent(slug) + '/workflows', 'POST', {
            name: document.getElementById('nw-name').value.trim(),
            triggerType: document.getElementById('nw-trig').value,
            prompt: document.getElementById('nw-prompt').value.trim(),
          });
          state.overview = await api('/api/overview');
          state.modal = null;
          showToast('Saved workflow.');
          render();
        };
      }
    }

    function wireHandlers() {
      const iframe = document.getElementById('studio-iframe');
      if (iframe && state.previewHtml) iframe.srcdoc = state.previewHtml;

      wireAuthForm('gate-auth-form', () => render());

      document.getElementById('ov-mcp-btn')?.addEventListener('click', () => { state.view = 'integrations'; render(); });
      document.getElementById('ov-ess-btn')?.addEventListener('click', () => { state.view = 'essentials'; render(); });
      document.getElementById('ov-tpl-btn')?.addEventListener('click', () => { state.view = 'templates'; render(); });
      document.getElementById('ov-new-site-btn')?.addEventListener('click', () => { state.view = 'templates'; render(); });
      document.querySelectorAll('.ov-open-site').forEach((b) => {
        b.onclick = () => void openSiteWorkspace(b.dataset.slug, b.dataset.tab || 'agent');
      });

      document.getElementById('ess-theme-btn')?.addEventListener('click', () => {
        const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem(THEME_KEY, next); } catch {}
        render();
      });
      document.getElementById('ess-signin-btn')?.addEventListener('click', () => { state.modal = { type: 'auth' }; renderModal(); });
      document.getElementById('ess-signout-btn')?.addEventListener('click', async () => {
        await api('/api/auth/sign-out', 'POST', {});
        await bootstrapWorkspaceData();
        showToast('Signed out.');
        render();
      });
      document.getElementById('copy-agent-prompt-btn')?.addEventListener('click', async () => {
        const txt = 'Read AGENTS.md and customize this Autonome OS fork into a [YOUR NICHE] portal with a new SQLite collection in src/store.ts, an Adobe Spectrum 2 view in src/ui.ts, and passing tests.';
        try { await navigator.clipboard.writeText(txt); } catch {}
        showToast('Copied GitHub Agent starter prompt.');
      });

      document.querySelectorAll('[data-int-tab]').forEach((b) => { b.onclick = () => { state.intTab = b.dataset.intTab; render(); }; });
      document.getElementById('int-add-mcp-btn')?.addEventListener('click', () => { state.modal = { type: 'add_mcp' }; renderModal(); });
      document.getElementById('int-add-bridge-btn')?.addEventListener('click', () => { state.modal = { type: 'add_bridge' }; renderModal(); });
      document.querySelectorAll('.open-drawer-btn').forEach((b) => { b.onclick = () => { state.drawerOpen = true; renderShellDrawer(); }; });
      document.getElementById('copy-bridge-cmd')?.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText('node examples/local-shell-bridge/server.mjs'); } catch {}
        showToast('Copied bridge command.');
      });
      document.getElementById('copy-mcp-cfg')?.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(location.origin + '/mcp'); } catch {}
        showToast('Copied ' + location.origin + '/mcp');
      });

      document.querySelectorAll('.discover-mcp-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            const updated = await api('/api/mcp-servers/' + encodeURIComponent(b.dataset.mcpId) + '/discover', 'POST', {});
            state.overview = await api('/api/overview');
            showToast('Discovered ' + updated.tools.length + ' tools.');
            render();
          } catch (err) { state.overview = await api('/api/overview'); showToast(err.message, true); render(); }
        };
      });
      document.querySelectorAll('.del-mcp-btn').forEach((b) => {
        b.onclick = async () => {
          await api('/api/mcp-servers/' + encodeURIComponent(b.dataset.mcpId), 'DELETE');
          state.overview = await api('/api/overview');
          render();
        };
      });
      document.querySelectorAll('.mcp-call-chip').forEach((b) => {
        b.onclick = async () => {
          const rawArgs = window.prompt('JSON arguments for ' + b.dataset.tool, '{}');
          if (rawArgs === null) return;
          try {
            const res = await api('/api/mcp-servers/' + encodeURIComponent(b.dataset.mcpId) + '/call', 'POST', {
              toolName: b.dataset.tool,
              arguments: rawArgs.trim() ? JSON.parse(rawArgs) : {},
            });
            state.mcpCallOutput = JSON.stringify(res, null, 2);
            showToast('Called ' + b.dataset.tool);
            render();
          } catch (err) { showToast(err.message, true); }
        };
      });

      document.querySelectorAll('.test-bridge-btn').forEach((b) => {
        b.onclick = async () => {
          const br = await api('/api/shell-bridges/' + encodeURIComponent(b.dataset.brId) + '/test', 'POST', {});
          state.overview = await api('/api/overview');
          showToast('Bridge status: ' + br.lastStatus);
          render();
        };
      });
      document.querySelectorAll('.del-bridge-btn').forEach((b) => {
        b.onclick = async () => {
          await api('/api/shell-bridges/' + encodeURIComponent(b.dataset.brId), 'DELETE');
          state.overview = await api('/api/overview');
          render();
        };
      });

      document.getElementById('wf-filter')?.addEventListener('change', (e) => { state.wfFilter = e.target.value; render(); });
      document.querySelectorAll('[data-wf-tab]').forEach((b) => { b.onclick = () => { state.wfTab = b.dataset.wfTab; render(); }; });
      document.getElementById('wf-new-chat-btn')?.addEventListener('click', () => { state.modal = { type: 'new_chat' }; renderModal(); });
      document.getElementById('wf-new-wf-btn')?.addEventListener('click', () => { state.modal = { type: 'new_workflow' }; renderModal(); });
      document.querySelectorAll('.run-wf-btn').forEach((b) => { b.onclick = () => void runWorkflowNow(b.dataset.wfId); });
      document.querySelectorAll('.del-wf-btn').forEach((b) => {
        b.onclick = async () => {
          await api('/api/workflows/' + encodeURIComponent(b.dataset.wfId), 'DELETE');
          state.overview = await api('/api/overview');
          render();
        };
      });
      document.querySelectorAll('.open-thread-btn').forEach((b) => {
        b.onclick = () => void openSiteWorkspace(b.dataset.slug, 'agent', b.dataset.threadId);
      });
      document.querySelectorAll('.del-thread-btn').forEach((b) => {
        b.onclick = async () => {
          await api('/api/threads/' + encodeURIComponent(b.dataset.threadId), 'DELETE');
          state.overview = await api('/api/overview');
          render();
        };
      });

      document.querySelectorAll('.tpl-preview-btn').forEach((b) => { b.onclick = () => { state.modal = { type: 'preview_tpl', templateId: b.dataset.tpl }; renderModal(); }; });
      document.querySelectorAll('.tpl-launch-btn').forEach((b) => { b.onclick = () => { state.modal = { type: 'launch', templateId: b.dataset.tpl }; renderModal(); }; });

      document.querySelectorAll('[data-st-tab]').forEach((b) => { b.onclick = () => { state.studioTab = b.dataset.stTab; render(); }; });
      document.getElementById('st-cfg-agent-btn')?.addEventListener('click', () => { state.studioTab = 'byo'; render(); });
      document.getElementById('st-new-chat-btn')?.addEventListener('click', () => { state.modal = { type: 'new_chat', slug: state.activeSlug }; renderModal(); });
      document.getElementById('st-new-wf-btn')?.addEventListener('click', () => { state.modal = { type: 'new_workflow', slug: state.activeSlug }; renderModal(); });
      document.getElementById('st-thread-sel')?.addEventListener('change', async (e) => { await loadActiveThread(e.target.value); render(); });
      document.getElementById('st-site-sel')?.addEventListener('change', (e) => void openSiteWorkspace(e.target.value, state.studioTab));
      document.getElementById('st-tpl-sel')?.addEventListener('change', async (e) => {
        const site = activeSite();
        state.undoSnapshot = JSON.parse(JSON.stringify(site));
        await api('/api/sites/draft', 'POST', { slug: site.slug, templateId: e.target.value });
        state.overview = await api('/api/overview');
        await refreshPreview();
        render();
      });
      document.querySelectorAll('[data-vp]').forEach((b) => { b.onclick = () => { state.viewport = b.dataset.vp; render(); }; });
      document.getElementById('st-pub-btn')?.addEventListener('click', async () => {
        const site = activeSite();
        await api('/api/sites/publish', 'POST', { slug: site.slug, templateId: site.templateId, config: site.config, customCss: site.customCss, customHtml: site.customHtml });
        state.overview = await api('/api/overview');
        await refreshPreview();
        showToast('Published /sites/' + site.slug);
        render();
      });
      document.getElementById('st-undo-btn')?.addEventListener('click', async () => {
        if (!state.undoSnapshot) return;
        const p = state.undoSnapshot;
        state.undoSnapshot = null;
        await api('/api/sites/draft', 'POST', p);
        state.overview = await api('/api/overview');
        await refreshPreview();
        render();
      });
      document.getElementById('st-del-site-btn')?.addEventListener('click', async () => {
        const site = activeSite();
        await api('/api/sites/' + encodeURIComponent(site.slug), 'DELETE');
        state.overview = await api('/api/overview');
        state.activeSlug = state.overview.sites[0].slug;
        await Promise.all([refreshPreview(), loadActiveThread()]);
        render();
      });

      const runChat = async (text) => {
        const site = activeSite();
        if (!text.trim() || state.busy) return;
        state.undoSnapshot = site ? JSON.parse(JSON.stringify(site)) : null;
        state.threadMessages = [...state.threadMessages, { role: 'user', content: text, actions: [] }];
        state.busy = true;
        render();
        try {
          const res = await api('/api/agent/chat', 'POST', {
            message: text,
            slug: site.slug,
            threadId: state.activeThreadId || undefined,
            byoAgent: state.byoAgent.enabled && state.byoAgent.apiKey ? state.byoAgent : null,
          });
          state.overview = res.overview;
          state.activeSlug = res.activeSite.slug;
          state.previewHtml = res.previewHtml;
          if (res.threadId) state.activeThreadId = res.threadId;
          if (Array.isArray(res.messages) && res.messages.length) state.threadMessages = res.messages;
          showToast('Applied ' + (res.executedActions?.length || 0) + ' action(s).');
        } catch (err) {
          state.threadMessages = [...state.threadMessages, { role: 'assistant', content: 'Error: ' + err.message, actions: [] }];
          showToast(err.message, true);
        }
        state.busy = false;
        render();
      };

      const agentForm = document.getElementById('agent-form');
      if (agentForm) {
        const inp = document.getElementById('agent-input');
        agentForm.onsubmit = (e) => { e.preventDefault(); void runChat(inp.value); };
        if (inp) inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void runChat(inp.value); } };
      }
      document.querySelectorAll('[data-prompt]').forEach((b) => { b.onclick = () => void runChat(b.dataset.prompt || ''); });

      const saveDesign = async (publish) => {
        const site = activeSite();
        const cfg = {
          ...site.config,
          brandName: document.getElementById('ed-brandName').value,
          tagline: document.getElementById('ed-tagline').value,
          heroHeadline: document.getElementById('ed-heroHeadline').value,
          heroSubheadline: document.getElementById('ed-heroSubheadline').value,
          ctaLabel: document.getElementById('ed-ctaLabel').value,
          accentColor: document.getElementById('ed-accentColor').value,
        };
        await api(publish ? '/api/sites/publish' : '/api/sites/draft', 'POST', { slug: site.slug, templateId: site.templateId, config: cfg });
        state.overview = await api('/api/overview');
        await refreshPreview();
        showToast(publish ? 'Published!' : 'Preview updated.');
        render();
      };
      document.getElementById('save-design-btn')?.addEventListener('click', () => void saveDesign(false));
      document.getElementById('pub-design-btn')?.addEventListener('click', () => void saveDesign(true));

      const saveCode = async (publish) => {
        const site = activeSite();
        await api(publish ? '/api/sites/publish' : '/api/sites/draft', 'POST', {
          slug: site.slug,
          templateId: site.templateId,
          customCss: document.getElementById('ed-customCss').value || null,
          customHtml: document.getElementById('ed-customHtml').value || null,
        });
        state.overview = await api('/api/overview');
        await refreshPreview();
        showToast(publish ? 'Published code!' : 'Preview code applied.');
        render();
      };
      document.getElementById('save-code-btn')?.addEventListener('click', () => void saveCode(false));
      document.getElementById('pub-code-btn')?.addEventListener('click', () => void saveCode(true));

      document.getElementById('save-byo-btn')?.addEventListener('click', () => {
        state.byoAgent = {
          enabled: document.getElementById('byo-enabled').checked,
          provider: document.getElementById('byo-provider').value,
          baseUrl: document.getElementById('byo-baseUrl').value,
          model: document.getElementById('byo-model').value,
          apiKey: document.getElementById('byo-apiKey').value,
        };
        try { localStorage.setItem(BYO_KEY, JSON.stringify(state.byoAgent)); } catch {}
        state.studioTab = 'agent';
        showToast('Saved AI agent settings.');
        render();
      });

      document.querySelectorAll('[data-col-tab]').forEach((b) => { b.onclick = () => { state.colSlug = b.dataset.colTab; render(); }; });
      document.getElementById('col-search')?.addEventListener('input', (e) => { state.colSearch = e.target.value; render(); });
      document.getElementById('col-add-rec-btn')?.addEventListener('click', () => { state.modal = { type: 'add_record' }; renderModal(); });
      document.querySelectorAll('.del-rec-btn').forEach((b) => {
        b.onclick = async () => {
          await api('/api/records/' + encodeURIComponent(b.dataset.id), 'DELETE');
          state.overview = await api('/api/overview');
          await refreshPreview();
          render();
        };
      });
    }

    function render() {
      renderChrome();
      renderShellDrawer();
      const el = document.getElementById('main-view');
      if (!el) return;
      if (state.authStatus?.authRequired && !state.authStatus?.user) {
        el.innerHTML = renderAuthGate();
        wireHandlers();
        renderModal();
        renderToast();
        return;
      }
      if (!state.overview) return;
      if (state.view === 'overview') el.innerHTML = renderOverview();
      else if (state.view === 'integrations') el.innerHTML = renderIntegrations();
      else if (state.view === 'workflows') el.innerHTML = renderWorkflows();
      else if (state.view === 'templates') el.innerHTML = renderTemplates();
      else if (state.view === 'studio') el.innerHTML = renderStudio();
      else if (state.view === 'essentials') el.innerHTML = renderEssentials();
      else el.innerHTML = renderCollections();
      wireHandlers();
      renderModal();
      renderToast();
    }

    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        state.modal = state.modal?.type === 'palette' ? null : { type: 'palette' };
        renderModal();
      } else if ((e.metaKey || e.ctrlKey) && e.key === String.fromCharCode(96)) {
        e.preventDefault();
        state.drawerOpen = !state.drawerOpen;
        renderShellDrawer();
      } else if (e.key === 'Escape' && state.modal) {
        state.modal = null;
        renderModal();
      }
    });

    (async () => {
      await bootstrapWorkspaceData();
      render();
    })().catch((err) => {
      const el = document.getElementById('main-view');
      if (el) el.innerHTML = '<div class="scroll"><div class="wrap"><div class="s2-card" style="padding:20px;color:var(--s2-negative)">' + esc(err.message) + '</div></div></div>';
    });
  })();
  </script>
</body>
</html>`;
}
