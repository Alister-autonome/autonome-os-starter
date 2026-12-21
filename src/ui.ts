import {
  SPECTRUM_COMPONENTS_CSS,
  SPECTRUM_TOKENS_CSS,
} from "./design-system/spectrum.js";
import { FLOW_CSS } from "./flows/builder-ui.js";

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

  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${name}</title>
  <style>
    ${SPECTRUM_TOKENS_CSS}
    ${SPECTRUM_COMPONENTS_CSS}

    .app { display: flex; height: 100dvh; overflow: hidden; background: var(--s2-canvas); }
    .sidebar {
      width: 240px; flex-shrink: 0; background: var(--s2-layer);
      border-right: 1px solid var(--s2-border);
      display: flex; flex-direction: column; min-height: 0;
    }
    .side-brand {
      height: 56px; flex: none; display: flex; align-items: center; gap: 9px;
      padding: 0 16px; border-bottom: 1px solid var(--s2-border);
    }
    .side-brand svg { width: 20px; height: 20px; color: var(--s2-brand); flex: none; }
    .side-brand-name { font-size: 14px; font-weight: 700; letter-spacing: -0.015em; color: var(--s2-ink); }
    .side-nav { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 10px 12px; display: flex; flex-direction: column; gap: 2px; }
    .nav-group-label {
      font-size: 11px; font-weight: 600; color: var(--s2-ink-soft);
      padding: 12px 10px 4px; letter-spacing: 0.01em;
    }
    .nav-group-label:first-child { padding-top: 4px; }
    .nav-item {
      display: flex; align-items: center; gap: 9px; width: 100%;
      padding: 8px 10px; border: 0; border-radius: var(--s2-radius-ctrl);
      background: transparent; color: var(--s2-ink-muted);
      font-size: 13.5px; font-weight: 500; cursor: pointer; text-align: left;
      transition: background .12s ease, color .12s ease;
    }
    .nav-item:hover { background: var(--s2-subtle); color: var(--s2-ink); }
    .nav-item.active { background: var(--s2-subtle); color: var(--s2-ink); font-weight: 600; }
    .nav-item:focus-visible { outline: none; box-shadow: var(--s2-focus-ring); }
    .nav-item svg { width: 16px; height: 16px; flex: none; color: var(--s2-ink-soft); }
    .nav-item.active svg { color: var(--s2-brand-strong); }
    html[data-theme="dark"] .nav-item.active svg { color: var(--s2-brand); }
    .nav-badge {
      margin-left: auto; font-size: 11px; font-weight: 600; padding: 1px 7px;
      border-radius: var(--s2-radius-pill); background: var(--s2-subtle); color: var(--s2-ink-muted);
      font-variant-numeric: tabular-nums;
    }
    .nav-badge.wait { background: var(--s2-notice-soft); color: var(--s2-notice); }

    .side-foot {
      flex: none; border-top: 1px solid var(--s2-border);
      padding: 10px; display: flex; flex-direction: column; gap: 8px;
    }
    .user-chip {
      display: flex; align-items: center; gap: 9px; width: 100%;
      padding: 7px 8px; border: 0; border-radius: var(--s2-radius-ctrl);
      background: transparent; cursor: pointer; text-align: left;
    }
    .user-chip:hover { background: var(--s2-subtle); }
    .user-chip:focus-visible { outline: none; box-shadow: var(--s2-focus-ring); }
    .user-avatar {
      width: 28px; height: 28px; border-radius: 50%; flex: none;
      background: var(--s2-primary); color: var(--s2-primary-ink);
      display: grid; place-items: center; font-size: 12px; font-weight: 700;
    }
    .user-meta { min-width: 0; flex: 1; }
    .user-name { font-size: 13px; font-weight: 600; color: var(--s2-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .user-sub { font-size: 11.5px; color: var(--s2-ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .foot-tools { display: flex; gap: 6px; }
    .foot-tools .s2-btn { flex: 1; font-size: 12px; padding: 5px 8px; }

    .mobile-bar { display: none; }
    @media (max-width: 900px) {
      .app { flex-direction: column; }
      .sidebar { display: none; }
      .mobile-bar {
        display: flex; flex-direction: column; gap: 8px;
        background: var(--s2-layer); border-bottom: 1px solid var(--s2-border);
        padding: 10px 14px; flex: none;
      }
      .mobile-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .mobile-brand { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 700; }
      .mobile-brand svg { width: 18px; height: 18px; color: var(--s2-brand); }
      .mobile-nav { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
      .mobile-nav .nav-item { width: auto; white-space: nowrap; padding: 6px 10px; font-size: 12.5px; }
    }

    .main-shell { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
    .main { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
    .scroll { flex: 1; overflow-y: auto; padding: 28px 32px 48px; }
    @media (max-width: 720px) { .scroll { padding: 18px 16px 36px; } }
    .wrap { max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }

    .page-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
    .page-title { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; color: var(--s2-ink); }
    .page-desc { margin: 4px 0 0; font-size: 13.5px; color: var(--s2-ink-muted); line-height: 1.45; }

    .card-pad { padding: 18px 20px; gap: 12px; }
    .card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .row-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .mono { font-family: var(--s2-mono); }
    .muted { color: var(--s2-ink-muted); }
    .soft { color: var(--s2-ink-soft); }

    .empty-box {
      padding: 40px 24px; text-align: center; display: flex; flex-direction: column;
      align-items: center; gap: 8px; color: var(--s2-ink-muted); font-size: 13.5px;
    }
    .empty-box strong { color: var(--s2-ink); font-size: 15px; }

    .chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .tool-chip {
      display: inline-flex; align-items: center; gap: 6px;
      border: 1px solid var(--s2-border-strong); background: var(--s2-layer);
      color: var(--s2-ink); border-radius: var(--s2-radius-ctrl);
      padding: 4px 9px; font-size: 12px; font-weight: 500; cursor: pointer;
    }
    .tool-chip:hover { border-color: var(--s2-brand); }
    .tool-chip.active { border-color: var(--s2-brand); background: var(--s2-brand-soft); }
    .tool-kind { font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: var(--s2-radius-pill); }
    .tool-kind.read { background: var(--s2-accent-soft); color: var(--s2-accent); }
    .tool-kind.write { background: var(--s2-notice-soft); color: var(--s2-notice); }

    .approval-card { padding: 20px; gap: 14px; border-left: 3px solid var(--s2-notice); }
    .approval-summary {
      background: var(--s2-subtle); border: 1px solid var(--s2-border);
      border-radius: var(--s2-radius-well); padding: 12px 14px;
      font-size: 12.5px; line-height: 1.5; color: var(--s2-ink);
      white-space: pre-wrap; max-height: 200px; overflow-y: auto;
    }

    .drawer {
      border-top: 1px solid var(--s2-border-strong); background: var(--s2-term-bg); color: var(--s2-term-ink);
      display: flex; flex-direction: column; height: 250px; flex-shrink: 0;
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
    .drawer .s2-chip { background: #232320; border-color: #3a3a35; color: #d6d6d0; }
    .drawer .s2-chip:hover { border-color: var(--s2-brand); color: #ffffff; }

    .kv-list { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }
    .filter-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .filter-chip {
      border: 1px solid var(--s2-border-strong); background: var(--s2-layer);
      color: var(--s2-ink-muted); border-radius: var(--s2-radius-pill);
      padding: 4px 12px; font-size: 12.5px; font-weight: 500; cursor: pointer;
    }
    .filter-chip.active { background: var(--s2-primary); color: var(--s2-primary-ink); border-color: var(--s2-primary); }

    ${FLOW_CSS}
  </style>
</head>
<body>
  <div class="app">
    <aside class="sidebar">
      <div class="side-brand">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3L21 19H3L12 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          <circle cx="12" cy="3" r="1.9" fill="currentColor" />
          <circle cx="3" cy="19" r="1.9" fill="currentColor" />
          <circle cx="21" cy="19" r="1.9" fill="currentColor" />
        </svg>
        <span class="side-brand-name">${name}</span>
      </div>
      <nav class="side-nav" aria-label="Main">
        <div class="nav-group-label">Work</div>
        <button class="nav-item active" data-view="builder" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v6a3 3 0 0 0 3 3h6"/></svg>
          <span>Workflows</span>
        </button>
        <button class="nav-item" data-view="approvals" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>
          <span>Waiting for you</span>
          <span class="nav-badge" id="nav-wait-count" hidden>0</span>
        </button>
        <div class="nav-group-label">Setup</div>
        <button class="nav-item" data-view="integrations" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>
          <span>MCP &amp; Connections</span>
          <span class="nav-badge" id="nav-conn-count">0</span>
        </button>
        <button class="nav-item" data-view="data" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/></svg>
          <span>Data</span>
          <span class="nav-badge" id="nav-data-count">0</span>
        </button>
      </nav>
      <div class="side-foot">
        <button class="user-chip" id="user-chip-btn" type="button">
          <span class="user-avatar" id="user-avatar">?</span>
          <span class="user-meta">
            <span class="user-name" id="user-name">Sign in</span>
            <span class="user-sub" id="user-sub">Open demo mode</span>
          </span>
        </button>
        <div class="foot-tools">
          <button class="s2-btn secondary sm" id="theme-toggle-btn" type="button">Dark</button>
          <button class="s2-btn secondary sm" id="toggle-shell-btn" type="button">&gt;_ Shell</button>
        </div>
      </div>
    </aside>

    <div class="mobile-bar">
      <div class="mobile-top">
        <span class="mobile-brand">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3L21 19H3L12 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <circle cx="12" cy="3" r="1.9" fill="currentColor" />
            <circle cx="3" cy="19" r="1.9" fill="currentColor" />
            <circle cx="21" cy="19" r="1.9" fill="currentColor" />
          </svg>
          <span>${name}</span>
        </span>
        <div class="row-actions">
          <button class="s2-btn secondary sm" id="m-theme-btn" type="button">Dark</button>
          <button class="s2-btn secondary sm" id="m-auth-btn" type="button">Sign in</button>
        </div>
      </div>
      <nav class="mobile-nav" aria-label="Main">
        <button class="nav-item active" data-view="builder" type="button">Workflows</button>
        <button class="nav-item" data-view="approvals" type="button">Waiting for you</button>
        <button class="nav-item" data-view="integrations" type="button">MCP &amp; Connections</button>
        <button class="nav-item" data-view="data" type="button">Data</button>
      </nav>
    </div>

    <div class="main-shell">
      <main class="main" id="main-view">
        <div class="scroll"><div class="wrap">Loading ${name}...</div></div>
      </main>

      <section class="drawer hidden" id="shell-drawer">
        <div class="drawer-head">
          <div class="row-actions">
            <strong>&gt;_ Workspace Shell</strong>
            <span class="soft" id="drawer-bridge-label">Built-in CLI</span>
            <button class="s2-chip" data-shell-cmd="help" type="button">help</button>
            <button class="s2-chip" data-shell-cmd="status" type="button">status</button>
            <button class="s2-chip" data-shell-cmd="mcp list" type="button">mcp list</button>
            <button class="s2-chip" data-shell-cmd="bridges" type="button">bridges</button>
          </div>
          <button class="s2-btn quiet sm" id="drawer-close-btn" style="color:#d6d6d0" type="button">Hide</button>
        </div>
        <div class="drawer-log" id="drawer-log"></div>
        <form class="drawer-input-row" id="drawer-form">
          <span style="color:#f5a524;font-family:var(--s2-mono);font-size:12.5px">autonome$</span>
          <input class="term-input" id="drawer-input" placeholder='Type "help", "mcp list", or "shell ls -la"...' />
          <button class="s2-btn ai sm" type="submit">Run</button>
        </form>
      </section>
    </div>
  </div>

  <div id="modal-root"></div>
  <div id="toast-root"></div>

  <script src="/flow-builder.js"></script>
  <script>
  (() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((r) => r.forEach((x) => x.unregister())).catch(() => {});
    }

    const THEME_KEY = 'autonome_theme_v1';
    const READ_TOOL = /^(get|list|search|read|find|lookup|fetch|query|describe|count|check|show|view)(?=$|[_\\-.\\dA-Z])(?!(?:Or|_or_|-or-)(?:Create|Update|create|update))/;

    const state = {
      view: 'builder',
      pendingTarget: null,
      approvalsTab: 'waiting',
      intTab: 'mcp',
      dataTab: 'triggers',
      colSlug: 'all',
      colSearch: '',
      drawerOpen: false,
      authStatus: null,
      health: null,
      overview: null,
      flowsData: null,
      runDetails: {},
      busyRunId: null,
      selectedTool: null,
      toolArgsText: '{}',
      toolOutput: null,
      toolRunning: false,
      modal: null,
      authMode: 'signin',
      toast: null,
      toastTimer: null,
    };

    try {
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (savedTheme === 'dark' || savedTheme === 'light') {
        document.documentElement.setAttribute('data-theme', savedTheme);
      }
    } catch {}

    function esc(s) {
      return String(s ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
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

    function isReadTool(tool) {
      const ann = tool?.annotations;
      if (ann && (ann.destructiveHint === true || ann.readOnlyHint === false)) return false;
      return READ_TOOL.test(String(tool?.name || ''));
    }

    function fmtTime(iso) {
      if (!iso) return 'Never';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    function statusPill(status) {
      const map = {
        waiting: ['amber', 'Waiting'],
        running: ['blue', 'Running'],
        succeeded: ['green', 'Done'],
        failed: ['red', 'Failed'],
        declined: ['', 'Declined'],
      };
      const pair = map[status] || ['', status || 'unknown'];
      return '<span class="s2-pill ' + pair[0] + '">' + esc(pair[1]) + '</span>';
    }

    function triggerLabel(by) {
      if (by === 'schedule') return 'Schedule';
      if (by === 'webhook') return 'Webhook';
      if (by === 'mcp-agent') return 'MCP agent';
      return 'Manual';
    }

    async function copyText(text, label) {
      try {
        await navigator.clipboard.writeText(text);
        showToast(label || 'Copied');
      } catch {
        showToast('Could not copy to clipboard', true);
      }
    }

    async function loadFlowsData() {
      const fd = await api('/api/flows');
      state.flowsData = fd;
      const waiting = (fd.runs || []).filter((r) => r.status === 'waiting');
      if (fd.signedIn && waiting.length) {
        await Promise.all(waiting.map(async (r) => {
          if (state.runDetails[r.id]) return;
          try {
            state.runDetails[r.id] = await api('/api/flow-runs/' + encodeURIComponent(r.id));
          } catch {}
        }));
      }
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
        state.flowsData = null;
        return;
      }
      const [overview] = await Promise.all([
        api('/api/overview'),
        loadFlowsData().catch(() => null),
      ]);
      state.overview = overview;
    }

    function openInBuilder(target) {
      state.pendingTarget = target || null;
      state.view = 'builder';
      render();
    }

    async function switchView(view) {
      state.view = view;
      if (view === 'approvals' || view === 'data') {
        await loadFlowsData().catch(() => null);
      }
      if (view === 'integrations' || view === 'data') {
        state.overview = await api('/api/overview').catch(() => state.overview);
      }
      render();
    }

    function renderChrome() {
      document.querySelectorAll('[data-view]').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === state.view);
        b.onclick = () => void switchView(b.dataset.view);
      });

      const waitingCount = (state.flowsData?.runs || []).filter((r) => r.status === 'waiting').length;
      const waitBadge = document.getElementById('nav-wait-count');
      if (waitBadge) {
        waitBadge.textContent = String(waitingCount);
        waitBadge.hidden = waitingCount === 0;
        waitBadge.classList.toggle('wait', waitingCount > 0);
      }

      const ov = state.overview;
      const connBadge = document.getElementById('nav-conn-count');
      if (connBadge && ov) {
        connBadge.textContent = String(ov.stats.connectedMcpCount + ov.stats.shellBridgesCount);
      }
      const dataBadge = document.getElementById('nav-data-count');
      if (dataBadge) {
        const trigCount = Object.keys(state.flowsData?.schedules || {}).length + Object.keys(state.flowsData?.webhooks || {}).length;
        const colCount = (ov?.collections || []).length;
        dataBadge.textContent = String(trigCount + colCount);
      }

      const u = state.authStatus?.user;
      const initial = ((u?.name || u?.email || '?').trim().charAt(0) || '?').toUpperCase();
      const av = document.getElementById('user-avatar');
      const un = document.getElementById('user-name');
      const us = document.getElementById('user-sub');
      if (av) av.textContent = initial;
      if (un) un.textContent = u ? (u.name || 'Owner') : 'Sign in';
      if (us) us.textContent = u ? u.email : (state.authStatus?.authRequired ? 'Required' : 'Open demo mode');

      const mAuth = document.getElementById('m-auth-btn');
      if (mAuth) {
        mAuth.textContent = u ? (u.name || 'Account') : 'Sign in';
        mAuth.onclick = () => { state.modal = { type: 'auth' }; renderModal(); };
      }
      const chip = document.getElementById('user-chip-btn');
      if (chip) chip.onclick = () => { state.modal = { type: 'auth' }; renderModal(); };

      const toggleTheme = () => {
        const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem(THEME_KEY, next); } catch {}
        render();
      };
      const curTheme = document.documentElement.getAttribute('data-theme') || 'light';
      const themeBtn = document.getElementById('theme-toggle-btn');
      if (themeBtn) {
        themeBtn.textContent = curTheme === 'dark' ? 'Light' : 'Dark';
        themeBtn.onclick = toggleTheme;
      }
      const mThemeBtn = document.getElementById('m-theme-btn');
      if (mThemeBtn) {
        mThemeBtn.textContent = curTheme === 'dark' ? 'Light' : 'Dark';
        mThemeBtn.onclick = toggleTheme;
      }

      const shellBtn = document.getElementById('toggle-shell-btn');
      if (shellBtn) shellBtn.onclick = () => { state.drawerOpen = !state.drawerOpen; renderShellDrawer(); };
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
          : 'Built-in CLI';
      }
      const log = document.getElementById('drawer-log');
      if (log && ov) {
        const entries = (ov.shellHistory || []).slice(0, 12).reverse();
        log.innerHTML = entries.length
          ? entries.map((e) =>
              '<div><div style="color:#f5a524">$ ' + esc(e.command) + ' <span style="color:#85857b">[' + esc(e.mode) + (e.targetName ? ':' + esc(e.targetName) : '') + ' · ' + e.durationMs + 'ms]</span></div>'
              + '<pre style="margin:2px 0 0;white-space:pre-wrap;color:' + (e.exitCode === 0 ? '#ecece8' : '#f07a6e') + '">' + esc(e.output) + '</pre></div>'
            ).join('')
          : '<div style="color:#a3a399">Workspace Shell ready. Run help or mcp list below.</div>';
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

    async function runShell(cmd) {
      if (!cmd.trim()) return;
      try {
        const res = await api('/api/shell/exec', 'POST', { command: cmd });
        state.overview = await api('/api/overview');
        renderShellDrawer();
        if (state.view === 'integrations') render();
        if (res.exitCode !== 0) showToast('Shell exited with code ' + res.exitCode, true);
      } catch (err) {
        showToast(err.message, true);
      }
    }

    function summarizeRunDetail(detail) {
      if (!detail || typeof detail !== 'object') return 'Loading run details...';
      const lines = [];
      const steps = detail.steps && typeof detail.steps === 'object' ? Object.entries(detail.steps) : [];
      if (steps.length) {
        lines.push('Steps completed: ' + steps.filter(([, s]) => s?.status === 'ok' || s?.status === 'succeeded' || s?.status === 'completed').length + ' of ' + steps.length);
        for (const [id, s] of steps.slice(0, 6)) {
          const st = s?.status || 'done';
          const extra = s?.error ? (' - ' + String(s.error).slice(0, 120)) : '';
          lines.push('  • ' + id + ' [' + st + ']' + extra);
        }
        if (steps.length > 6) lines.push('  … and ' + (steps.length - 6) + ' more step(s)');
      }
      if (detail.outputs && typeof detail.outputs === 'object') {
        const keys = Object.keys(detail.outputs);
        if (keys.length) lines.push('Outputs ready: ' + keys.join(', '));
      }
      return lines.join('\\n') || 'Open this run in the Workflow Builder to inspect every step before deciding.';
    }

    function renderApprovals() {
      const fd = state.flowsData;
      const signedIn = Boolean(fd?.signedIn || state.authStatus?.user);
      const runs = fd?.runs || [];
      const waiting = runs.filter((r) => r.status === 'waiting');

      const header = '<div class="page-head">'
        + '<div><h1 class="page-title">Waiting for you</h1>'
        + '<p class="page-desc">Review what a run found before anything writes or sends. Approvals stay strictly human-only.</p></div>'
        + '<button class="s2-btn secondary sm" id="app-refresh-btn" type="button">Refresh</button>'
        + '</div>';

      if (!signedIn) {
        return '<div class="scroll"><div class="wrap">' + header
          + '<div class="s2-card"><div class="empty-box">'
          + '<strong>Sign in to review approvals</strong>'
          + '<span>Real workflow runs and approvals are only visible to the workspace owner.</span>'
          + '<button class="s2-btn primary" id="app-signin-btn" type="button" style="margin-top:8px">Sign in</button>'
          + '</div></div></div></div>';
      }

      const seg = '<div class="s2-seg" style="width:max-content">'
        + '<button class="' + (state.approvalsTab === 'waiting' ? 'active' : '') + '" data-app-tab="waiting" type="button">Waiting (' + waiting.length + ')</button>'
        + '<button class="' + (state.approvalsTab === 'recent' ? 'active' : '') + '" data-app-tab="recent" type="button">Recent runs (' + runs.length + ')</button>'
        + '</div>';

      let body = '';
      if (state.approvalsTab === 'waiting') {
        body = waiting.length
          ? waiting.map((r) => {
              const detail = state.runDetails[r.id];
              const prompt = detail?.approval?.prompt || r.approval?.prompt || 'This workflow paused at a Wait for approval step before making changes.';
              const busy = state.busyRunId === r.id;
              return '<article class="s2-card approval-card">'
                + '<div class="row-between">'
                + '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><strong style="font-size:15px">' + esc(r.flowName || r.flowId) + '</strong>' + statusPill(r.status) + '<span class="s2-pill">' + esc(triggerLabel(r.triggeredBy || r.startedBy)) + '</span></div>'
                + '<span class="soft" style="font-size:12px">Started ' + esc(fmtTime(r.startedAt)) + '</span>'
                + '</div>'
                + '<div style="font-size:13.5px;line-height:1.45">' + esc(prompt) + '</div>'
                + '<div class="approval-summary">' + esc(summarizeRunDetail(detail)) + '</div>'
                + '<div class="s2-field"><label for="note-' + esc(r.id) + '">Optional note</label><input class="s2-input" id="note-' + esc(r.id) + '" placeholder="Reason for approving or declining" /></div>'
                + '<div class="row-actions">'
                + '<button class="s2-btn primary approve-run-btn" data-run-id="' + esc(r.id) + '" ' + (busy ? 'disabled' : '') + ' type="button">' + (busy ? 'Working...' : 'Approve &amp; continue') + '</button>'
                + '<button class="s2-btn negative decline-run-btn" data-run-id="' + esc(r.id) + '" ' + (busy ? 'disabled' : '') + ' type="button">Decline</button>'
                + '<button class="s2-btn secondary inspect-run-btn" data-run-id="' + esc(r.id) + '" style="margin-left:auto" type="button">Inspect in Builder</button>'
                + '</div></article>';
            }).join('')
          : '<div class="s2-card"><div class="empty-box">'
            + '<strong>Nothing waiting for you</strong>'
            + '<span>When a workflow reaches a Wait for approval step, it lands here with everything it found so you can decide.</span>'
            + '</div></div>';
      } else {
        body = runs.length
          ? '<div class="s2-table-wrap"><table><thead><tr><th>Workflow</th><th>Trigger</th><th>Started</th><th>Status</th><th></th></tr></thead><tbody>'
            + runs.map((r) =>
                '<tr><td><strong>' + esc(r.flowName || r.flowId) + '</strong></td>'
                + '<td><span class="s2-pill">' + esc(triggerLabel(r.triggeredBy || r.startedBy)) + '</span></td>'
                + '<td class="muted">' + esc(fmtTime(r.startedAt)) + '</td>'
                + '<td>' + statusPill(r.status) + '</td>'
                + '<td style="text-align:right"><button class="s2-btn secondary sm inspect-run-btn" data-run-id="' + esc(r.id) + '" type="button">Open</button></td></tr>'
              ).join('')
            + '</tbody></table></div>'
          : '<div class="s2-card"><div class="empty-box"><strong>No runs yet</strong><span>Test or run a workflow in the Builder to see its history here.</span></div></div>';
      }

      return '<div class="scroll"><div class="wrap">' + header + seg + body + '</div></div>';
    }

    function renderIntegrations() {
      const ov = state.overview || { mcpServers: [], shellBridges: [] };
      const mcpEndpoint = location.origin + '/mcp';
      const seg = '<div class="s2-seg" style="width:max-content">'
        + '<button class="' + (state.intTab === 'mcp' ? 'active' : '') + '" data-int-tab="mcp" type="button">Connected MCP Servers (' + ov.mcpServers.length + ')</button>'
        + '<button class="' + (state.intTab === 'expose' ? 'active' : '') + '" data-int-tab="expose" type="button">Your /mcp Endpoint</button>'
        + '<button class="' + (state.intTab === 'shell' ? 'active' : '') + '" data-int-tab="shell" type="button">Shell Bridges (' + ov.shellBridges.length + ')</button>'
        + '</div>';

      let body = '';
      if (state.intTab === 'mcp') {
        const runner = state.selectedTool
          ? '<div class="s2-card card-pad">'
            + '<div class="row-between"><div><strong style="font-size:14.5px">Run tool: <span class="mono">' + esc(state.selectedTool.toolName) + '</span></strong><div class="muted" style="font-size:12px">' + esc(state.selectedTool.serverName) + (state.selectedTool.read ? ' · Read-only' : ' · Changes data (requires approval in workflows)') + '</div></div>'
            + '<button class="s2-btn quiet sm" id="close-tool-runner" type="button">Close</button></div>'
            + '<div class="s2-field"><label for="tool-args-input">Arguments (JSON)</label><textarea class="s2-textarea mono" id="tool-args-input" rows="4">' + esc(state.toolArgsText) + '</textarea></div>'
            + '<div class="row-actions"><button class="s2-btn primary sm" id="run-tool-btn" ' + (state.toolRunning ? 'disabled' : '') + ' type="button">' + (state.toolRunning ? 'Running...' : 'Run tool') + '</button></div>'
            + (state.toolOutput ? '<pre class="s2-code">' + esc(state.toolOutput) + '</pre>' : '')
            + '</div>'
          : '';

        body = '<div class="row-between"><p class="muted" style="margin:0;font-size:13px">Each connected MCP server becomes a Gatekeeper inside the Workflow Builder. Tools are classified fail-closed: only read-named tools without destructive hints run without approval.</p>'
          + '<button class="s2-btn primary sm" id="int-add-mcp-btn" type="button">+ Connect MCP server</button></div>'
          + (ov.mcpServers.length
              ? '<div class="card-grid">' + ov.mcpServers.map((s) =>
                  '<article class="s2-card card-pad">'
                  + '<div class="row-between"><div style="display:flex;align-items:center;gap:8px;min-width:0"><strong style="font-size:15px">' + esc(s.name) + '</strong>'
                  + '<span class="s2-pill ' + (s.enabled ? 'green' : '') + '">' + (s.enabled ? 'Enabled' : 'Disabled') + '</span></div>'
                  + '<span class="s2-pill">' + s.tools.length + ' tools</span></div>'
                  + '<div class="muted mono" style="font-size:11.5px;word-break:break-all">' + esc(s.endpointUrl) + '</div>'
                  + '<div class="row-actions" style="font-size:12px">'
                  + '<span class="s2-pill ' + (s.hasAuthToken ? 'blue' : '') + '">' + (s.hasAuthToken ? ('Token saved · ' + esc(s.authHeader || 'Authorization')) : 'No auth token') + '</span>'
                  + (s.lastSyncedAt ? '<span class="soft">Synced ' + esc(fmtTime(s.lastSyncedAt)) + '</span>' : '')
                  + '</div>'
                  + (s.lastError ? '<div style="font-size:12px;color:var(--s2-negative)">' + esc(s.lastError) + '</div>' : '')
                  + '<div class="chip-row">'
                  + (s.tools.length
                      ? s.tools.map((t) => {
                          const read = isReadTool(t);
                          const isSel = state.selectedTool && state.selectedTool.serverId === s.id && state.selectedTool.toolName === t.name;
                          return '<button class="tool-chip' + (isSel ? ' active' : '') + '" data-mcp-id="' + esc(s.id) + '" data-mcp-name="' + esc(s.name) + '" data-tool="' + esc(t.name) + '" data-read="' + (read ? '1' : '0') + '" type="button">'
                            + '<span class="mono">' + esc(t.name) + '</span>'
                            + '<span class="tool-kind ' + (read ? 'read' : 'write') + '">' + (read ? 'Read' : 'Write · approval') + '</span>'
                            + '</button>';
                        }).join('')
                      : '<span class="soft" style="font-size:12px">Click Discover tools to load schemas.</span>')
                  + '</div>'
                  + '<div class="row-actions" style="margin-top:auto;padding-top:6px;border-top:1px solid var(--s2-border)">'
                  + '<button class="s2-btn secondary sm discover-mcp-btn" data-mcp-id="' + esc(s.id) + '" ' + (!s.enabled ? 'disabled' : '') + ' type="button">Discover tools</button>'
                  + '<button class="s2-btn secondary sm toggle-mcp-btn" data-mcp-id="' + esc(s.id) + '" type="button">' + (s.enabled ? 'Disable' : 'Enable') + '</button>'
                  + '<button class="s2-btn secondary sm edit-mcp-btn" data-mcp-id="' + esc(s.id) + '" type="button">Edit</button>'
                  + '<button class="s2-btn quiet sm del-mcp-btn" data-mcp-id="' + esc(s.id) + '" style="color:var(--s2-negative);margin-left:auto" type="button">Remove</button>'
                  + '</div></article>'
                ).join('') + '</div>'
              : '<div class="s2-card"><div class="empty-box"><strong>No MCP servers connected yet</strong><span>Connect any Streamable HTTP MCP endpoint to use its tools inside Workflows and the inline runner.</span><button class="s2-btn primary" id="empty-add-mcp-btn" type="button" style="margin-top:8px">+ Connect MCP server</button></div></div>')
          + runner;
      } else if (state.intTab === 'expose') {
        const mcpAuth = state.health?.mcpAuthRequired
          ? ['green', 'Protected by MCP_API_KEY']
          : (state.authStatus?.authRequired ? ['amber', 'Locked (set MCP_API_KEY)'] : ['blue', 'Open demo · read-only']);
        const cliCmd = 'claude mcp add --transport http autonome ' + mcpEndpoint + ' --header "Authorization: Bearer YOUR_MCP_API_KEY"';
        const snippet = JSON.stringify({ mcpServers: { 'autonome-os': { url: mcpEndpoint, headers: { Authorization: 'Bearer YOUR_MCP_API_KEY' } } } }, null, 2);
        body = '<div class="s2-card card-pad">'
          + '<div class="row-between"><div><strong style="font-size:15px">Built-in Streamable HTTP /mcp Server</strong><div class="muted" style="font-size:12.5px">Agents can inspect Gatekeepers, check and test workflows, save versions, manage schedules, and start runs. Approvals always stay human-only in Waiting for you.</div></div>'
          + '<span class="s2-pill ' + mcpAuth[0] + '">' + esc(mcpAuth[1]) + '</span></div>'
          + '<div class="s2-well kv-list"><div><strong>Endpoint:</strong> <span class="mono">' + esc(mcpEndpoint) + '</span></div></div>'
          + '<div class="row-between"><strong style="font-size:13px">Claude Code CLI</strong><button class="s2-btn secondary sm" id="copy-cli-btn" type="button">Copy command</button></div>'
          + '<pre class="s2-code">' + esc(cliCmd) + '</pre>'
          + '<div class="row-between"><strong style="font-size:13px">Cursor / Claude Desktop / VS Code JSON</strong><button class="s2-btn secondary sm" id="copy-mcp-cfg" type="button">Copy JSON</button></div>'
          + '<pre class="s2-code">' + esc(snippet) + '</pre>'
          + '</div>';
      } else {
        const localCmd = 'node examples/local-shell-bridge/server.mjs\\ncloudflared tunnel --url http://localhost:8788';
        body = '<div class="row-between"><p class="muted" style="margin:0;font-size:13px">Optionally connect a local Shell Bridge to run commands from the &gt;_ Shell drawer.</p>'
          + '<button class="s2-btn primary sm" id="int-add-bridge-btn" type="button">+ Connect Shell Bridge</button></div>'
          + '<div class="s2-card card-pad">'
          + '<div class="row-between"><strong>Start companion bridge locally</strong><button class="s2-btn secondary sm" id="copy-bridge-cmd" type="button">Copy commands</button></div>'
          + '<pre class="s2-code">' + esc(localCmd) + '</pre>'
          + '</div>'
          + (ov.shellBridges.length
              ? '<div class="card-grid">' + ov.shellBridges.map((b) =>
                  '<article class="s2-card card-pad">'
                  + '<div class="row-between"><strong>' + esc(b.name) + '</strong><span class="s2-pill blue">' + esc(b.lastStatus || 'untested') + '</span></div>'
                  + '<div class="muted mono" style="font-size:11.5px;word-break:break-all">' + esc(b.endpointUrl) + '</div>'
                  + '<div class="row-actions" style="margin-top:auto">'
                  + '<button class="s2-btn secondary sm test-bridge-btn" data-br-id="' + esc(b.id) + '" type="button">Ping</button>'
                  + '<button class="s2-btn secondary sm open-drawer-btn" type="button">Open Shell</button>'
                  + '<button class="s2-btn quiet sm del-bridge-btn" data-br-id="' + esc(b.id) + '" style="color:var(--s2-negative);margin-left:auto" type="button">Remove</button>'
                  + '</div></article>'
                ).join('') + '</div>'
              : '<div class="s2-card"><div class="empty-box"><strong>No Shell Bridges connected</strong><span>Use the &gt;_ Shell drawer below for built-in CLI commands anytime.</span></div></div>');
      }

      return '<div class="scroll"><div class="wrap">'
        + '<div class="page-head"><div><h1 class="page-title">MCP &amp; Connections</h1>'
        + '<p class="page-desc">Connect external MCP servers as workflow Gatekeepers, expose your /mcp endpoint to agents, and manage Shell Bridges.</p></div></div>'
        + seg + body + '</div></div>';
    }

    function renderData() {
      const ov = state.overview || { collections: [], records: [] };
      const fd = state.flowsData || { signedIn: false, flows: [], schedules: {}, webhooks: {} };
      const flows = fd.flows || [];
      const schedules = fd.schedules || {};
      const webhooks = fd.webhooks || {};
      const trigFlows = flows.filter((f) => schedules[f.id] || webhooks[f.id]);

      const seg = '<div class="s2-seg" style="width:max-content">'
        + '<button class="' + (state.dataTab === 'triggers' ? 'active' : '') + '" data-data-tab="triggers" type="button">Triggers &amp; Sources (' + trigFlows.length + ')</button>'
        + '<button class="' + (state.dataTab === 'tables' ? 'active' : '') + '" data-data-tab="tables" type="button">Tables (' + (ov.collections || []).length + ')</button>'
        + '</div>';

      let body = '';
      if (state.dataTab === 'triggers') {
        if (!fd.signedIn && !state.authStatus?.user) {
          body = '<div class="s2-card"><div class="empty-box"><strong>Sign in to manage schedules and webhooks</strong><span>Scheduled runs and incoming webhook links belong to the workspace owner.</span><button class="s2-btn primary" id="data-signin-btn" type="button" style="margin-top:8px">Sign in</button></div></div>';
        } else if (!trigFlows.length) {
          body = '<div class="s2-card"><div class="empty-box"><strong>No schedules or webhooks yet</strong><span>Open any saved workflow in the Builder to add a cron schedule or generate a webhook URL.</span><button class="s2-btn primary" id="data-open-builder-btn" type="button" style="margin-top:8px">Open Workflows</button></div></div>';
        } else {
          body = '<div class="card-grid">' + trigFlows.map((f) => {
            const sched = schedules[f.id];
            const hook = webhooks[f.id];
            const hookUrl = location.origin + '/webhooks/flows/' + f.id;
            return '<article class="s2-card card-pad">'
              + '<div class="row-between"><strong style="font-size:15px">' + esc(f.definition?.name || f.id) + '</strong>'
              + '<button class="s2-btn secondary sm open-flow-btn" data-flow-id="' + esc(f.id) + '" type="button">Open in Builder</button></div>'
              + (sched
                  ? '<div class="s2-well kv-list">'
                    + '<div class="row-between"><strong>Schedule</strong><span class="s2-pill ' + (sched.autoPausedReason ? 'red' : (sched.enabled ? 'green' : '')) + '">' + (sched.autoPausedReason ? 'Auto-paused' : (sched.enabled ? 'Active' : 'Paused')) + '</span></div>'
                    + '<div><span class="mono">' + esc(sched.cron) + '</span> · ' + esc(sched.timezone || 'UTC') + '</div>'
                    + (sched.nextRunAt && sched.enabled ? '<div class="muted">Next run: ' + esc(fmtTime(sched.nextRunAt)) + '</div>' : '')
                    + (sched.autoPausedReason ? '<div style="color:var(--s2-negative)">' + esc(sched.autoPausedReason) + '</div>' : '')
                    + '<div class="row-actions" style="margin-top:4px"><button class="s2-btn secondary sm toggle-sched-btn" data-flow-id="' + esc(f.id) + '" type="button">' + (sched.enabled ? 'Pause schedule' : 'Resume schedule') + '</button></div>'
                    + '</div>'
                  : '')
              + (hook
                  ? '<div class="s2-well kv-list">'
                    + '<div class="row-between"><strong>Webhook trigger</strong><span class="s2-pill ' + (hook.enabled ? 'green' : '') + '">' + (hook.enabled ? 'Enabled' : 'Disabled') + '</span></div>'
                    + '<div class="mono" style="font-size:11.5px;word-break:break-all">' + esc(hookUrl) + '</div>'
                    + '<div class="muted">' + (hook.triggerCount || 0) + ' trigger(s) · Last: ' + esc(fmtTime(hook.lastTriggeredAt)) + '</div>'
                    + '<div class="row-actions" style="margin-top:4px"><button class="s2-btn secondary sm copy-hook-btn" data-url="' + esc(hookUrl) + '" type="button">Copy URL</button></div>'
                    + '</div>'
                  : '')
              + '</article>';
          }).join('') + '</div>';
        }
      } else {
        const q = state.colSearch.toLowerCase();
        const rows = (ov.records || []).filter((r) =>
          (state.colSlug === 'all' || r.collectionSlug === state.colSlug)
          && (!q || (String(r.title || '') + ' ' + String(r.subtitle || '') + ' ' + String(r.summary || '')).toLowerCase().includes(q)),
        );
        const chips = [['all', 'All (' + (ov.records || []).length + ')'], ...(ov.collections || []).map((c) => [c.slug, c.name])]
          .map(([id, lbl]) => '<button class="filter-chip' + (state.colSlug === id ? ' active' : '') + '" data-col-tab="' + esc(id) + '" type="button">' + esc(lbl) + '</button>').join('');
        body = '<p class="muted" style="margin:0;font-size:13px">SQLite tables that workflows read and write via <span class="mono">WORKSPACE.listRecords</span> and <span class="mono">WORKSPACE.saveRecords</span>.</p>'
          + '<div class="row-between">'
          + '<div class="filter-chips">' + chips + '</div>'
          + '<div class="row-actions">'
          + '<input class="s2-input" id="col-search" value="' + esc(state.colSearch) + '" placeholder="Filter rows..." style="width:190px;padding:6px 10px" />'
          + '<button class="s2-btn secondary sm" id="export-csv-btn" type="button">Export CSV</button>'
          + '<button class="s2-btn secondary sm" id="new-col-btn" type="button">+ New table</button>'
          + '<button class="s2-btn primary sm" id="col-add-rec-btn" type="button">+ Add row</button>'
          + '</div></div>'
          + (rows.length
              ? '<div class="s2-table-wrap"><table><thead><tr><th>Table</th><th>Title</th><th>Summary</th><th>Metric</th><th>Status</th><th></th></tr></thead><tbody>'
                + rows.map((r) =>
                    '<tr><td><span class="s2-pill blue">' + esc(r.collectionSlug) + '</span></td>'
                    + '<td><strong>' + esc(r.title) + '</strong><div class="muted" style="font-size:12px">' + esc(r.subtitle) + '</div></td>'
                    + '<td class="muted" style="max-width:340px;font-size:12.5px">' + esc(r.summary) + '</td>'
                    + '<td><span class="s2-pill">' + esc(r.metric || r.badge) + '</span></td>'
                    + '<td><span class="s2-pill green">' + esc(r.status) + '</span></td>'
                    + '<td style="text-align:right"><button class="s2-btn quiet sm del-rec-btn" data-id="' + esc(r.id) + '" style="color:var(--s2-negative)" type="button">Delete</button></td></tr>'
                  ).join('')
                + '</tbody></table></div>'
              : '<div class="s2-card"><div class="empty-box"><strong>No matching rows</strong><span>Add a row manually or save rows from a workflow step.</span></div></div>');
      }

      return '<div class="scroll"><div class="wrap">'
        + '<div class="page-head"><div><h1 class="page-title">Data</h1>'
        + '<p class="page-desc">Schedules and webhook links feeding your workflows, plus SQLite tables they read and write.</p></div></div>'
        + seg + body + '</div></div>';
    }

    function renderAuthGate() {
      const p = state.authStatus?.providers || { email: true, github: false, google: false };
      const isSignup = state.authMode === 'signup';
      return '<div class="scroll" style="display:grid;place-items:center;min-height:100%">'
        + '<form class="s2-dialog" id="gate-auth-form" style="max-width:420px">'
        + '<span class="s2-pill" style="width:max-content">Protected workspace</span>'
        + '<h1 style="margin:0;font-size:21px">' + (isSignup ? 'Create your account' : 'Sign in to Autonome OS') + '</h1>'
        + '<p class="muted" style="margin:0;font-size:13px">Sign in with your BetterAuth account stored in SQLite. The first account becomes the owner.</p>'
        + (isSignup ? '<div class="s2-field"><label>Name</label><input class="s2-input" id="ga-name" required placeholder="Alex Builder" /></div>' : '')
        + '<div class="s2-field"><label>Email</label><input class="s2-input" id="ga-email" type="email" required placeholder="you@example.com" /></div>'
        + '<div class="s2-field"><label>Password (8+ chars)</label><input class="s2-input" id="ga-pass" type="password" required minlength="8" /></div>'
        + '<button class="s2-btn primary lg" type="submit">' + (isSignup ? 'Create account' : 'Sign in') + '</button>'
        + '<button class="s2-btn quiet sm" id="ga-toggle-mode" type="button">' + (isSignup ? 'Already have an account? Sign in' : 'Need an account? Create one') + '</button>'
        + ((p.github || p.google)
            ? '<div class="row-actions" style="padding-top:6px;border-top:1px solid var(--s2-border)">'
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
          showToast('Signed in');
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
      const closeBg = () => {
        const bg = document.getElementById('modal-bg');
        if (bg) bg.onclick = (e) => { if (e.target.id === 'modal-bg') { state.modal = null; renderModal(); } };
      };

      if (m.type === 'auth') {
        const u = state.authStatus?.user;
        const p = state.authStatus?.providers || { email: true, github: false, google: false };
        const isSignup = state.authMode === 'signup';
        if (u) {
          root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><div class="s2-dialog">'
            + '<span class="s2-pill green" style="width:max-content">Signed in</span>'
            + '<h2 style="margin:0;font-size:19px">' + esc(u.name || 'Workspace owner') + '</h2>'
            + '<div class="s2-well" style="font-size:13px"><strong>Email:</strong> ' + esc(u.email) + '</div>'
            + '<div class="row-actions" style="justify-content:flex-end">'
            + '<button class="s2-btn secondary" id="modal-close" type="button">Close</button>'
            + '<button class="s2-btn negative" id="modal-signout" type="button">Sign out</button>'
            + '</div></div></div>';
          document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
          document.getElementById('modal-signout').onclick = async () => {
            await api('/api/auth/sign-out', 'POST', {});
            await bootstrapWorkspaceData();
            state.modal = null;
            showToast('Signed out');
            render();
          };
          closeBg();
          return;
        }
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="modal-auth-form">'
          + '<h2 style="margin:0;font-size:19px">' + (isSignup ? 'Create account' : 'Sign in') + '</h2>'
          + (isSignup ? '<div class="s2-field"><label>Name</label><input class="s2-input" id="ma-name" required placeholder="Alex Builder" /></div>' : '')
          + '<div class="s2-field"><label>Email</label><input class="s2-input" type="email" required placeholder="you@example.com" /></div>'
          + '<div class="s2-field"><label>Password (8+ chars)</label><input class="s2-input" type="password" required minlength="8" /></div>'
          + ((p.github || p.google)
              ? '<div class="row-actions">'
                + (p.github ? '<button class="s2-btn secondary sm social-auth-btn" data-prov="github" style="flex:1" type="button">GitHub</button>' : '')
                + (p.google ? '<button class="s2-btn secondary sm social-auth-btn" data-prov="google" style="flex:1" type="button">Google</button>' : '')
                + '</div>'
              : '')
          + '<div class="row-between">'
          + '<button class="s2-btn quiet sm" id="ma-toggle-mode" type="button">' + (isSignup ? 'Have an account? Sign in' : 'Create account') + '</button>'
          + '<div class="row-actions"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">' + (isSignup ? 'Sign up' : 'Sign in') + '</button></div>'
          + '</div></form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        closeBg();
        wireAuthForm('modal-auth-form', (close) => {
          if (close) state.modal = null;
          render();
        });
        return;
      }

      if (m.type === 'add_mcp' || m.type === 'edit_mcp') {
        const s = m.server || null;
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="mcp-form">'
          + '<h2 style="margin:0;font-size:19px">' + (s ? 'Edit MCP server' : 'Connect MCP server') + '</h2>'
          + '<div class="s2-field"><label>Name</label><input class="s2-input" id="mc-name" required value="' + esc(s?.name || '') + '" placeholder="cloudflare-docs" /></div>'
          + '<div class="s2-field"><label>Streamable HTTP URL</label><input class="s2-input" id="mc-url" required value="' + esc(s?.endpointUrl || '') + '" placeholder="https://docs.mcp.cloudflare.com/mcp" /></div>'
          + '<div class="s2-field"><label>Auth header</label><input class="s2-input" id="mc-hdr" value="' + esc(s?.authHeader || 'Authorization') + '" /></div>'
          + '<div class="s2-field"><label>Auth token ' + (s?.hasAuthToken ? '(leave blank to keep existing on same origin)' : '(optional)') + '</label><input class="s2-input" id="mc-tok" type="password" placeholder="' + (s?.hasAuthToken ? 'Saved — enter new token to replace' : 'Leave blank if open') + '" /></div>'
          + '<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input id="mc-enabled" type="checkbox" ' + (s?.enabled === false ? '' : 'checked') + ' /> Enabled</label>'
          + '<div class="row-actions" style="justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">' + (s ? 'Save changes' : 'Connect &amp; discover') + '</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        closeBg();
        document.getElementById('mcp-form').onsubmit = async (e) => {
          e.preventDefault();
          try {
            const tok = document.getElementById('mc-tok').value;
            const payload = {
              ...(s ? { id: s.id } : {}),
              name: document.getElementById('mc-name').value.trim(),
              endpointUrl: document.getElementById('mc-url').value.trim(),
              authHeader: document.getElementById('mc-hdr').value.trim() || 'Authorization',
              enabled: document.getElementById('mc-enabled').checked,
              ...(!s || tok ? { authToken: tok } : {}),
            };
            const saved = await api('/api/mcp-servers', 'POST', payload);
            if (!s && saved.enabled) {
              try { await api('/api/mcp-servers/' + encodeURIComponent(saved.id) + '/discover', 'POST', {}); } catch {}
            }
            state.overview = await api('/api/overview');
            state.modal = null;
            showToast(s ? 'Saved MCP server' : 'Connected ' + saved.name);
            render();
          } catch (err) { showToast(err.message, true); }
        };
        return;
      }

      if (m.type === 'add_bridge') {
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="br-form">'
          + '<h2 style="margin:0;font-size:19px">Connect Shell Bridge</h2>'
          + '<div class="s2-field"><label>Name</label><input class="s2-input" id="br-name" required placeholder="My laptop tunnel" /></div>'
          + '<div class="s2-field"><label>Bridge URL</label><input class="s2-input" id="br-url" required placeholder="https://example.trycloudflare.com" /></div>'
          + '<div class="s2-field"><label>Default directory (optional)</label><input class="s2-input" id="br-cwd" placeholder="/workspace" /></div>'
          + '<div class="s2-field"><label>Bearer token</label><input class="s2-input" id="br-tok" type="password" required /></div>'
          + '<div class="row-actions" style="justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Save &amp; ping</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        closeBg();
        document.getElementById('br-form').onsubmit = async (e) => {
          e.preventDefault();
          try {
            const br = await api('/api/shell-bridges', 'POST', {
              name: document.getElementById('br-name').value.trim(),
              endpointUrl: document.getElementById('br-url').value.trim(),
              defaultCwd: document.getElementById('br-cwd').value.trim(),
              authToken: document.getElementById('br-tok').value,
            });
            try { await api('/api/shell-bridges/' + encodeURIComponent(br.id) + '/test', 'POST', {}); } catch {}
            state.overview = await api('/api/overview');
            state.modal = null;
            showToast('Saved Shell Bridge');
            render();
          } catch (err) { showToast(err.message, true); }
        };
        return;
      }

      if (m.type === 'add_collection') {
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="col-form">'
          + '<h2 style="margin:0;font-size:19px">New table</h2>'
          + '<div class="s2-field"><label>Name</label><input class="s2-input" id="cl-name" required placeholder="Supplier bills" /></div>'
          + '<div class="s2-field"><label>Slug</label><input class="s2-input" id="cl-slug" required placeholder="supplier-bills" /></div>'
          + '<div class="s2-field"><label>Description (optional)</label><input class="s2-input" id="cl-desc" placeholder="Bills imported by workflows" /></div>'
          + '<div class="row-actions" style="justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Create table</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        closeBg();
        document.getElementById('col-form').onsubmit = async (e) => {
          e.preventDefault();
          try {
            await api('/api/collections', 'POST', {
              name: document.getElementById('cl-name').value.trim(),
              slug: document.getElementById('cl-slug').value.trim(),
              description: document.getElementById('cl-desc').value.trim(),
            });
            state.overview = await api('/api/overview');
            state.modal = null;
            showToast('Table created');
            render();
          } catch (err) { showToast(err.message, true); }
        };
        return;
      }

      if (m.type === 'add_record') {
        const cols = (state.overview?.collections || []).map((c) => '<option value="' + esc(c.slug) + '">' + esc(c.name) + '</option>').join('');
        root.innerHTML = '<div class="s2-backdrop" id="modal-bg"><form class="s2-dialog" id="rec-form">'
          + '<h2 style="margin:0;font-size:19px">Add row</h2>'
          + '<div class="s2-field"><label>Table</label><select class="s2-select" id="rc-col">' + cols + '</select></div>'
          + '<div class="s2-field"><label>Title</label><input class="s2-input" id="rc-title" required placeholder="Northside Plant Hire" /></div>'
          + '<div class="s2-field"><label>Subtitle</label><input class="s2-input" id="rc-sub" placeholder="INV-1042" /></div>'
          + '<div class="s2-field"><label>Summary</label><textarea class="s2-textarea" id="rc-sum" rows="2" required></textarea></div>'
          + '<div class="s2-field"><label>Metric</label><input class="s2-input" id="rc-metric" placeholder="$1,240.00" /></div>'
          + '<div class="row-actions" style="justify-content:flex-end"><button class="s2-btn secondary" id="modal-close" type="button">Cancel</button><button class="s2-btn primary" type="submit">Save row</button></div>'
          + '</form></div>';
        document.getElementById('modal-close').onclick = () => { state.modal = null; renderModal(); };
        closeBg();
        document.getElementById('rec-form').onsubmit = async (e) => {
          e.preventDefault();
          try {
            await api('/api/records', 'POST', {
              collectionSlug: document.getElementById('rc-col').value,
              title: document.getElementById('rc-title').value.trim(),
              subtitle: document.getElementById('rc-sub').value.trim(),
              summary: document.getElementById('rc-sum').value.trim(),
              metric: document.getElementById('rc-metric').value.trim(),
              featured: false,
            });
            state.overview = await api('/api/overview');
            state.modal = null;
            showToast('Row saved');
            render();
          } catch (err) { showToast(err.message, true); }
        };
      }
    }

    function exportCurrentRowsCsv() {
      const ov = state.overview || { records: [] };
      const q = state.colSearch.toLowerCase();
      const rows = (ov.records || []).filter((r) =>
        (state.colSlug === 'all' || r.collectionSlug === state.colSlug)
        && (!q || (String(r.title || '') + ' ' + String(r.subtitle || '') + ' ' + String(r.summary || '')).toLowerCase().includes(q)),
      );
      const cell = (v) => {
        const s = String(v ?? '');
        const safe = /^[=+\\-@]/.test(s) ? ("'" + s) : s;
        return '"' + safe.replaceAll('"', '""') + '"';
      };
      const lines = [['table', 'title', 'subtitle', 'summary', 'metric', 'status'].map(cell).join(',')];
      for (const r of rows) lines.push([r.collectionSlug, r.title, r.subtitle, r.summary, r.metric || r.badge, r.status].map(cell).join(','));
      const blob = new Blob([lines.join('\\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (state.colSlug === 'all' ? 'autonome-tables' : state.colSlug) + '.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    function wireHandlers() {
      wireAuthForm('gate-auth-form', () => render());

      document.getElementById('app-refresh-btn')?.addEventListener('click', async () => {
        state.runDetails = {};
        await loadFlowsData().catch((err) => showToast(err.message, true));
        render();
      });
      document.getElementById('app-signin-btn')?.addEventListener('click', () => { state.modal = { type: 'auth' }; renderModal(); });
      document.querySelectorAll('[data-app-tab]').forEach((b) => { b.onclick = () => { state.approvalsTab = b.dataset.appTab; render(); }; });
      document.querySelectorAll('.inspect-run-btn').forEach((b) => {
        b.onclick = () => openInBuilder({ runId: b.dataset.runId });
      });
      document.querySelectorAll('.approve-run-btn, .decline-run-btn').forEach((b) => {
        b.onclick = async () => {
          const id = b.dataset.runId;
          const approve = b.classList.contains('approve-run-btn');
          const note = document.getElementById('note-' + id)?.value || '';
          state.busyRunId = id;
          render();
          try {
            await api('/api/flow-runs/' + encodeURIComponent(id) + '/decide', 'POST', { approve, note });
            delete state.runDetails[id];
            await loadFlowsData();
            showToast(approve ? 'Approved and continued' : 'Declined');
          } catch (err) {
            showToast(err.message, true);
          }
          state.busyRunId = null;
          render();
        };
      });

      document.querySelectorAll('[data-int-tab]').forEach((b) => { b.onclick = () => { state.intTab = b.dataset.intTab; render(); }; });
      document.getElementById('int-add-mcp-btn')?.addEventListener('click', () => { state.modal = { type: 'add_mcp' }; renderModal(); });
      document.getElementById('empty-add-mcp-btn')?.addEventListener('click', () => { state.modal = { type: 'add_mcp' }; renderModal(); });
      document.getElementById('int-add-bridge-btn')?.addEventListener('click', () => { state.modal = { type: 'add_bridge' }; renderModal(); });
      document.querySelectorAll('.open-drawer-btn').forEach((b) => { b.onclick = () => { state.drawerOpen = true; renderShellDrawer(); }; });
      document.getElementById('copy-bridge-cmd')?.addEventListener('click', () => void copyText('node examples/local-shell-bridge/server.mjs\\ncloudflared tunnel --url http://localhost:8788', 'Copied bridge commands'));
      document.getElementById('copy-cli-btn')?.addEventListener('click', () => void copyText('claude mcp add --transport http autonome ' + location.origin + '/mcp --header "Authorization: Bearer YOUR_MCP_API_KEY"', 'Copied Claude Code command'));
      document.getElementById('copy-mcp-cfg')?.addEventListener('click', () => void copyText(JSON.stringify({ mcpServers: { 'autonome-os': { url: location.origin + '/mcp', headers: { Authorization: 'Bearer YOUR_MCP_API_KEY' } } } }, null, 2), 'Copied MCP JSON config'));

      document.querySelectorAll('.discover-mcp-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            const updated = await api('/api/mcp-servers/' + encodeURIComponent(b.dataset.mcpId) + '/discover', 'POST', {});
            state.overview = await api('/api/overview');
            showToast('Discovered ' + updated.tools.length + ' tools');
            render();
          } catch (err) {
            state.overview = await api('/api/overview').catch(() => state.overview);
            showToast(err.message, true);
            render();
          }
        };
      });
      document.querySelectorAll('.toggle-mcp-btn').forEach((b) => {
        b.onclick = async () => {
          const s = (state.overview?.mcpServers || []).find((x) => x.id === b.dataset.mcpId);
          if (!s) return;
          try {
            await api('/api/mcp-servers', 'POST', { id: s.id, name: s.name, endpointUrl: s.endpointUrl, authHeader: s.authHeader, enabled: !s.enabled });
            state.overview = await api('/api/overview');
            showToast(s.enabled ? 'Disabled ' + s.name : 'Enabled ' + s.name);
            render();
          } catch (err) { showToast(err.message, true); }
        };
      });
      document.querySelectorAll('.edit-mcp-btn').forEach((b) => {
        b.onclick = () => {
          const s = (state.overview?.mcpServers || []).find((x) => x.id === b.dataset.mcpId);
          if (s) { state.modal = { type: 'edit_mcp', server: s }; renderModal(); }
        };
      });
      document.querySelectorAll('.del-mcp-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            await api('/api/mcp-servers/' + encodeURIComponent(b.dataset.mcpId), 'DELETE');
            if (state.selectedTool?.serverId === b.dataset.mcpId) state.selectedTool = null;
            state.overview = await api('/api/overview');
            showToast('Removed MCP server');
            render();
          } catch (err) { showToast(err.message, true); }
        };
      });
      document.querySelectorAll('.tool-chip').forEach((b) => {
        b.onclick = () => {
          state.selectedTool = {
            serverId: b.dataset.mcpId,
            serverName: b.dataset.mcpName,
            toolName: b.dataset.tool,
            read: b.dataset.read === '1',
          };
          state.toolArgsText = '{}';
          state.toolOutput = null;
          render();
        };
      });
      document.getElementById('close-tool-runner')?.addEventListener('click', () => { state.selectedTool = null; state.toolOutput = null; render(); });
      document.getElementById('tool-args-input')?.addEventListener('input', (e) => { state.toolArgsText = e.target.value; });
      document.getElementById('run-tool-btn')?.addEventListener('click', async () => {
        if (!state.selectedTool) return;
        let parsed = {};
        try { parsed = state.toolArgsText.trim() ? JSON.parse(state.toolArgsText) : {}; }
        catch { showToast('Arguments must be valid JSON', true); return; }
        state.toolRunning = true;
        render();
        try {
          const res = await api('/api/mcp-servers/' + encodeURIComponent(state.selectedTool.serverId) + '/call', 'POST', {
            toolName: state.selectedTool.toolName,
            arguments: parsed,
          });
          state.toolOutput = JSON.stringify(res, null, 2);
          showToast('Called ' + state.selectedTool.toolName);
        } catch (err) {
          state.toolOutput = 'Error: ' + err.message;
          showToast(err.message, true);
        }
        state.toolRunning = false;
        render();
      });

      document.querySelectorAll('.test-bridge-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            const br = await api('/api/shell-bridges/' + encodeURIComponent(b.dataset.brId) + '/test', 'POST', {});
            state.overview = await api('/api/overview');
            showToast('Bridge: ' + br.lastStatus);
            render();
          } catch (err) { showToast(err.message, true); }
        };
      });
      document.querySelectorAll('.del-bridge-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            await api('/api/shell-bridges/' + encodeURIComponent(b.dataset.brId), 'DELETE');
            state.overview = await api('/api/overview');
            render();
          } catch (err) { showToast(err.message, true); }
        };
      });

      document.querySelectorAll('[data-data-tab]').forEach((b) => { b.onclick = () => { state.dataTab = b.dataset.dataTab; render(); }; });
      document.getElementById('data-signin-btn')?.addEventListener('click', () => { state.modal = { type: 'auth' }; renderModal(); });
      document.getElementById('data-open-builder-btn')?.addEventListener('click', () => openInBuilder());
      document.querySelectorAll('.open-flow-btn').forEach((b) => { b.onclick = () => openInBuilder({ flowId: b.dataset.flowId }); });
      document.querySelectorAll('.copy-hook-btn').forEach((b) => { b.onclick = () => void copyText(b.dataset.url, 'Copied webhook URL'); });
      document.querySelectorAll('.toggle-sched-btn').forEach((b) => {
        b.onclick = async () => {
          const id = b.dataset.flowId;
          const sched = (state.flowsData?.schedules || {})[id];
          if (!sched) return;
          try {
            await api('/api/flows/' + encodeURIComponent(id) + '/schedule', 'PUT', {
              enabled: !sched.enabled,
              cron: sched.cron,
              timezone: sched.timezone || 'UTC',
              inputs: sched.inputs || {},
            });
            await loadFlowsData();
            showToast(sched.enabled ? 'Schedule paused' : 'Schedule resumed');
            render();
          } catch (err) { showToast(err.message, true); }
        };
      });
      document.querySelectorAll('[data-col-tab]').forEach((b) => { b.onclick = () => { state.colSlug = b.dataset.colTab; render(); }; });
      document.getElementById('col-search')?.addEventListener('input', (e) => { state.colSearch = e.target.value; render(); });
      document.getElementById('export-csv-btn')?.addEventListener('click', () => exportCurrentRowsCsv());
      document.getElementById('new-col-btn')?.addEventListener('click', () => { state.modal = { type: 'add_collection' }; renderModal(); });
      document.getElementById('col-add-rec-btn')?.addEventListener('click', () => { state.modal = { type: 'add_record' }; renderModal(); });
      document.querySelectorAll('.del-rec-btn').forEach((b) => {
        b.onclick = async () => {
          try {
            await api('/api/records/' + encodeURIComponent(b.dataset.id), 'DELETE');
            state.overview = await api('/api/overview');
            showToast('Row deleted');
            render();
          } catch (err) { showToast(err.message, true); }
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
      if (state.view === 'builder') {
        const target = state.pendingTarget;
        state.pendingTarget = null;
        renderModal();
        renderToast();
        void window.FlowBuilder.mount(el, {
          api,
          toast: showToast,
          signIn: () => { state.authMode = 'signup'; state.modal = { type: 'auth' }; renderModal(); },
        }, target || undefined);
        return;
      }
      if (state.view === 'approvals') el.innerHTML = renderApprovals();
      else if (state.view === 'integrations') el.innerHTML = renderIntegrations();
      else el.innerHTML = renderData();
      wireHandlers();
      renderModal();
      renderToast();
    }

    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === String.fromCharCode(96)) {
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
      if (el) el.innerHTML = '<div class="scroll"><div class="wrap"><div class="s2-card card-pad" style="color:var(--s2-negative)">' + esc(err.message) + '</div></div></div>';
    });
  })();
  </script>
</body>
</html>`;
}
