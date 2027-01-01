/* ==========================================================================
   SIGNAL ATLAS · interactive prototype
   Single source of truth: signals.json
   Views: map / graph / brief · shared selection · search / notify / export / detail
   ========================================================================== */
(() => {
  'use strict';

  const DOMAIN_KEYS = ['politics', 'economy', 'tech', 'culture'];
  const MAP = { W: 1140, H: 520, LON0: -170, LON1: 180, LAT0: 78, LAT1: -58, OX: 4, OY: 10, COLS: 64, ROWS: 33, HEX_W: 17.68, ROW_H: 15.3 };
  // Hover ripple on the hex map. Distances are in SVG user units (viewBox 1140×520).
  const RIPPLE = {
    RADIUS: 138,          // how far the wave travels from the hovered hex
    WAVELENGTH: 82,       // crest-to-crest distance
    PERIOD: 1.45,         // seconds per wave cycle
    DECAY: 1.9,           // amplitude e-fold while the pointer stays on the same hex
    RELEASE_DECAY: 0.2,   // quick damp when the pointer leaves the map
    SCALE: 0.16,          // max scale gain at a crest
    PUSH: 3.8,            // max outward displacement at a crest
    GLOW: 0.46,           // max highlight opacity at a crest
    MIN_AMP: 0.012,       // stop the loop once the wave has faded below this
    HIT: 13               // pointer-to-hex-centre hit radius
  };
  const GRAPH = { W: 1000, H: 980, GAP: 12, R_MIN: 44, R_MAX: 84, INNER_RX: 250, INNER_RY: 290, OUTER_RX: 440, OUTER_RY: 420 };
  const LS = { selected: 'signal-atlas-selected', briefTheme: 'signal-atlas-brief-theme', notify: 'signal-atlas-notify-read' };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const ICONS = {
    arrowRight: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrowUpRight: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M6 14L14 6M7 6h7v7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrowUp: '<svg class="icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 10V2M2.6 5.2L6 1.8l3.4 3.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    arrowDown: '<svg class="icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2v8M2.6 6.8L6 10.2l3.4-3.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg class="icon icon-md" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    search: '<svg class="icon icon-md" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor" stroke-width="1.6"/><path d="M13.2 13.2L17 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    download: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v9M6.4 8.6L10 12.2l3.6-3.6M4 16.5h12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    sun: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="3.4" stroke="currentColor" stroke-width="1.6"/><path d="M10 2.2v2M10 15.8v2M2.2 10h2M15.8 10h2M4.5 4.5l1.4 1.4M14.1 14.1l1.4 1.4M15.5 4.5l-1.4 1.4M5.9 14.1l-1.4 1.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    moon: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M15.8 12.6A6.4 6.4 0 017.4 4.2 6.5 6.5 0 1015.8 12.6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    alert: '<svg class="icon" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 4l9 16H3L12 4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4M12 17h.01" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    empty: '<svg class="icon" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="3" stroke="currentColor" stroke-width="1.6"/><path d="M4 10h16M9 14h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    retry: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M16 10a6 6 0 10-1.8 4.3M16 4.5V10h-5.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    external: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M11 4h5v5M16 4l-7 7M8 5H5a1 1 0 00-1 1v9a1 1 0 001 1h9a1 1 0 001-1v-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    info: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v4M10 6.3h.01" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    chevronLeft: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 5L7.5 10l5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevronRight: '<svg class="icon icon-sm" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 5l5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const state = {
    status: 'loading',
    error: null,
    data: null,
    signals: [],
    byId: new Map(),
    edges: [],
    degree: new Map(),
    view: 'map',
    selectedId: null,
    hoveredMapId: null,
    pinnedMapCardId: null,
    graphFilter: 'all',
    briefFilter: 'all',
    briefTheme: 'dark',
    notificationsRead: false,
    notifyOpen: false,
    modal: null,
    drawerId: null,
    preview: null,
    popoverTimer: null,
    toastTimer: null,
    lastFocus: null,
    searchQuery: '',
    history: { meta: {}, days: [] },
    historyById: new Map(),
    historyDate: null,
    historyMonth: null,
    threads: [],
    threadsMeta: {},
    threadBySignal: new Map(),
    threadSelId: null,
    threadWindow: 7,
    threadShowSingles: false
  };

  /* ------------------------------------------------------------------------
     Formatting & derived data
     ------------------------------------------------------------------------ */

  function formatUTC8(iso, withDate = true) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '待补充';
    const t = new Date(d.getTime() + 8 * 3600 * 1000);
    const hhmm = `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`;
    if (!withDate) return hhmm;
    return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())} ${hhmm}`;
  }

  function deltaOf(signal) { return signal.weight - signal.previousWeight; }
  function scoring() { return state.data?.meta?.scoring || null; }
  function scoringDims() { return scoring()?.dimensions || []; }
  function scoringDim(key) { return scoringDims().find((d) => d.key === key) || null; }
  function factorScore(signal, key) {
    const dim = scoringDim(key);
    const f = (signal.weightBreakdown || []).find((x) => x.key === key || (dim && x.label === dim.label));
    return f ? Number(f.score) || 0 : 0;
  }
  function computeSourceScore(signal) {
    const dim = scoringDim('source');
    const ev = signal.source?.evidence;
    if (!dim || !ev || !Array.isArray(dim.subitems)) return null;
    let total = 0;
    const parts = [];
    dim.subitems.forEach((sub) => {
      const anchor = (sub.anchors || []).find((a) => a.key === ev[sub.key]);
      if (!anchor) return;
      total += anchor.points;
      parts.push({ key: sub.key, label: sub.label, anchorLabel: anchor.label, points: anchor.points, max: sub.max, hint: sub.hint || '', desc: anchor.desc || '' });
    });
    return parts.length === dim.subitems.length ? { total, parts } : null;
  }
  function applyScoring(data) {
    const dim = scoringDim('source');
    if (!dim) return;
    (data.signals || []).forEach((s) => {
      const res = computeSourceScore(s);
      if (!res) return;
      const factor = (s.weightBreakdown || []).find((f) => f.key === 'source' || f.label === dim.label);
      if (factor) { factor.score = res.total; factor.max = dim.max; }
      s._sourceParts = res.parts;
      s.weight = (s.weightBreakdown || []).reduce((n, f) => n + (Number(f.score) || 0), 0);
    });
  }
  function dateKeyUTC8(input) {
    const d = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(d.getTime())) return '';
    const t = new Date(d.getTime() + 8 * 3600 * 1000);
    return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
  }
  // 调度说明：兼容早期快照里「（09:17 / 10:32 补跑）」的旧文案，统一改成全天兜底补跑的说法
  function scheduleNoteText(meta) {
    const fallback = '每日 08:17 (UTC+8) 自动抓取，此后约每 2 小时兜底补跑（当天已有快照则自动跳过）';
    const raw = meta?.scheduleNote || fallback;
    return raw.replace('每日 08:17 (UTC+8) 自动抓取（09:17 / 10:32 补跑）', '每日 08:17 (UTC+8) 自动抓取，此后约每 2 小时兜底补跑（当天已有快照则自动跳过）');
  }

  function dataNote() { return state.data?.meta?.dataNote || state.data?.meta?.sampleNotice || ''; }
  function allVerified() { return state.signals.length > 0 && state.signals.every((s) => s.source?.verified); }
  function sourceLabel(signal) { return signal.source?.name || '待补充'; }
  function verifyLabel(signal) { return signal.source?.verified ? (state.data?.meta?.autoCollected ? '已收录' : '已核验') : '待核实'; }
  function selectedSignal() { return state.byId.get(state.selectedId) || state.signals[0] || null; }
  function domainOf(signal) { return state.data.domains[signal.domain]; }
  function degreeOf(id) { return state.degree.get(id) || 0; }
  function relatedOf(id) {
    const s = state.byId.get(id);
    if (!s) return [];
    return s.related.map((r) => ({ ...r, signal: state.byId.get(r.id) })).filter((r) => r.signal).sort((a, b) => b.strength - a.strength || b.signal.weight - a.signal.weight);
  }
  function isNeighbor(a, b) { return state.byId.get(a)?.related.some((r) => r.id === b) || false; }

  function domainCounts() {
    const counts = Object.fromEntries(DOMAIN_KEYS.map((k) => [k, 0]));
    state.signals.forEach((s) => { counts[s.domain] = (counts[s.domain] || 0) + 1; });
    return counts;
  }

  function domainDeltas() {
    const totals = Object.fromEntries(DOMAIN_KEYS.map((k) => [k, 0]));
    state.signals.forEach((s) => { totals[s.domain] += deltaOf(s); });
    return totals;
  }

  function snapshotStats() {
    return {
      signals: state.signals.length,
      domains: new Set(state.signals.map((s) => s.domain)).size,
      edges: state.edges.length,
      cadence: state.data?.meta?.cadenceHours || 12
    };
  }

  /* ------------------------------------------------------------------------
     Persistence & boot state
     ------------------------------------------------------------------------ */

  function readStored() {
    try {
      const sel = localStorage.getItem(LS.selected);
      if (sel) state.selectedId = sel;
      const theme = localStorage.getItem(LS.briefTheme);
      if (theme === 'light' || theme === 'dark') state.briefTheme = theme;
      state.notificationsRead = localStorage.getItem(LS.notify) === '1';
    } catch { /* storage may be blocked; in-memory state still works */ }
  }

  function persistSelected() {
    try { localStorage.setItem(LS.selected, state.selectedId || ''); } catch { /* noop */ }
  }

  function syncBodyTheme() {
    const light = state.view === 'brief' && state.briefTheme === 'light';
    document.body.classList.toggle('brief-light', light);
    document.body.dataset.view = state.view;
  }

  /* ------------------------------------------------------------------------
     Data loading & hydration
     ------------------------------------------------------------------------ */

  function hydrate(data, history = null) {
    if (!data || !Array.isArray(data.signals) || !data.domains) throw new Error('signals.json 结构不正确');
    state.data = data;
    applyScoring(data);
    state.signals = [...data.signals].sort((a, b) => b.weight - a.weight
      || factorScore(b, 'policy') - factorScore(a, 'policy')
      || factorScore(b, 'source') - factorScore(a, 'source')
      || factorScore(b, 'market') - factorScore(a, 'market'));
    state.byId = new Map(state.signals.map((s) => [s.id, s]));
    state.degree = new Map(state.signals.map((s) => [s.id, 0]));
    const seen = new Set();
    const edges = [];
    state.signals.forEach((s) => {
      (s.related || []).forEach((r) => {
        if (!state.byId.has(r.id)) return;
        const key = [s.id, r.id].sort().join('|');
        if (seen.has(key)) return;
        seen.add(key);
        edges.push({ a: s.id, b: r.id, strength: r.strength, label: r.label || '关联' });
      });
    });
    state.edges = edges;
    edges.forEach((e) => {
      state.degree.set(e.a, (state.degree.get(e.a) || 0) + 1);
      state.degree.set(e.b, (state.degree.get(e.b) || 0) + 1);
    });
    if (!state.selectedId || !state.byId.has(state.selectedId)) {
      state.selectedId = state.signals[0]?.id || null;
    }
    state.status = state.signals.length ? 'ready' : 'empty';
    state.error = null;
    if (state.pinnedMapCardId && !state.byId.has(state.pinnedMapCardId)) state.pinnedMapCardId = null;
    if (state.drawerId && !state.byId.has(state.drawerId)) state.drawerId = null;
    const rawDays = Array.isArray(history?.days) ? history.days : [];
    state.history = {
      meta: history?.meta || {},
      days: rawDays
        .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && Array.isArray(d.signals))
        .map((d) => ({ ...d, signals: [...d.signals].sort((a, b) => (b.weight || 0) - (a.weight || 0)) }))
        .sort((a, b) => b.date.localeCompare(a.date))
    };
    state.historyById = new Map();
    state.history.days.forEach((d) => (d.signals || []).forEach((sig) => { if (sig?.id) state.historyById.set(sig.id, sig); }));
    if (state.historyDate && !historyDays().some((d) => d.date === state.historyDate)) state.historyDate = null;
  }

  // 事件线（threads.json）：跨日「同一事件」的归并结果，由 scripts/crawl.mjs 生成
  function hydrateThreads(doc) {
    const list = Array.isArray(doc?.threads)
      ? doc.threads.filter((t) => t && t.id && Array.isArray(t.items) && t.items.length)
      : [];
    state.threads = list;
    state.threadsMeta = doc?.meta || {};
    state.threadBySignal = new Map();
    list.forEach((t) => t.items.forEach((it) => { if (it?.signalId) state.threadBySignal.set(it.signalId, t); }));
    if (state.threadSelId && !state.threadBySignal.has(state.threadSelId)) state.threadSelId = null;
  }

  function threadOfSignal(id) { return state.threadBySignal.get(id) || null; }

  function threadSignal(id) { return state.byId.get(id) || state.historyById.get(id) || null; }

  function dateKeyShift(dateKey, deltaDays) {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  // 时间梯度：7 / 14 / 30 天（含今天）
  const THREAD_WINDOWS = [7, 14, 30];

  function baseDateKey() {
    const snap = state.data?.meta?.snapshot;
    return snap ? dateKeyUTC8(snap) : todayKeyUTC8();
  }

  // 近 N 天（含今天）内仍有更新的事件线
  function threadsInWindow(days) {
    const cutoff = dateKeyShift(baseDateKey(), -(days - 1));
    return state.threads.filter((t) => t.lastSeen >= cutoff);
  }

  // 持续强度排序：覆盖天数（有证据的不同日期数）→ 证据条数 → 最近更新 → 首条权重
  function sortByStrength(list) {
    return [...list].sort((a, b) => (b.coverageDays || 0) - (a.coverageDays || 0)
      || (b.evidenceCount || 0) - (a.evidenceCount || 0)
      || String(b.lastSeen).localeCompare(String(a.lastSeen))
      || ((b.items?.[0]?.weight) || 0) - ((a.items?.[0]?.weight) || 0));
  }

  function strengthText(th) {
    return `持续 ${th.coverageDays || 1} 天 · 证据 ${th.evidenceCount || 1} 条 · 最近 ${String(th.lastSeen || '').slice(5)}`;
  }

  function stageClass(stage) { return `stage-${stage || 'ongoing'}`; }

  // 事件线后续进展标记：不占每日 16 条主名额，只挂在跨日事件线上
  function followUpBadge(s) {
    return s?.followUp ? `<span class="tag tag-followup" title="事件线后续进展：不占每日 16 条主名额">事件线进展</span>` : '';
  }

  // 事件线的事实摘要：只有一条时直接说明「待追踪」，不硬写覆盖 1 天 / 证据 1 条
  function threadFactsText(th) {
    if ((th.evidenceCount || 1) <= 1) return `仅 ${String(th.lastSeen || '').slice(5)} 一条 · 待追踪`;
    return `首次 ${String(th.firstSeen || '').slice(5)} · 最近 ${String(th.lastSeen || '').slice(5)} · 覆盖 ${th.coverageDays} 天 · 证据 ${th.evidenceCount} 条`;
  }

  // 02 今日详情 / 抽屉里的「事件线」时间表：当前节点高亮，过去的节点可跳到当天归档
  function renderThreadSection(th, currentId, opts = {}) {
    const steps = th.items.map((it) => {
      const body = `<span class="tl-date">${esc(String(it.date || '').slice(5))}</span><span class="tl-title">${esc(it.shortTitle || '')}</span><span class="tl-stage ${stageClass(it.stage)}">${esc(it.stageLabel || '')}</span>`;
      if (it.signalId === currentId) return `<li class="thread-step is-current" aria-current="true">${body}</li>`;
      return `<li class="thread-step"><button type="button" class="thread-step-btn" data-action="open-history-day" data-id="${esc(it.date)}" title="查看 ${esc(it.date)} 当天快讯">${body}</button></li>`;
    }).join('');
    return `<div class="detail-section thread-section">
      <div class="detail-section-head"><h3>事件线</h3><span>${esc(th.title)} · ${esc(th.stageLabel || '')}</span></div>
      <div class="thread-facts">
        <span><i>首次</i>${esc(String(th.firstSeen || '').slice(5))}</span>
        <span><i>最近</i>${esc(String(th.lastSeen || '').slice(5))}</span>
        <span><i>覆盖</i>${th.coverageDays} 天</span>
        <span><i>证据</i>${th.evidenceCount} 条</span>
      </div>
      <ol class="thread-timeline">${steps}</ol>
      ${opts.link ? `<button type="button" class="thread-link-btn" data-action="open-thread" data-id="${esc(th.id)}">在事件线视图中查看整条链 ${ICONS.arrowRight}</button>` : ''}
      <p class="thread-note">按「同一主体 / 同一具名政策 + 同一具体议题」在 30 天内自动归并；阶段标签仅在原文出现明确字眼时标注，不代表已证实的影响。</p>
    </div>`;
  }

  async function loadData() {
    state.status = 'loading';
    state.error = null;
    closeDrawer(false);
    closeModal();
    closeNotify();
    render();
    const preview = state.preview;
    if (preview === 'loading') return;
    if (preview === 'error') {
      state.status = 'error';
      state.error = '无法读取 signals.json（演示：preview=error）';
      render();
      return;
    }
    try {
      await new Promise((resolve) => setTimeout(resolve, 280));
      const [res, histRes, threadRes] = await Promise.all([
        fetch('signals.json', { cache: 'no-store' }),
        fetch('history.json', { cache: 'no-store' }).catch(() => null),
        fetch('threads.json', { cache: 'no-store' }).catch(() => null)
      ]);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
      const data = await res.json();
      let history = null;
      if (histRes && histRes.ok) {
        try { history = await histRes.json(); } catch { history = null; }
      }
      let threadsDoc = null;
      if (threadRes && threadRes.ok) {
        try { threadsDoc = await threadRes.json(); } catch { threadsDoc = null; }
      }
      if (preview === 'empty') data.signals = [];
      hydrate(data, history);
      hydrateThreads(threadsDoc);
    } catch (err) {
      state.status = 'error';
      state.error = err && err.message ? err.message : '网络或文件读取错误';
    }
    render();
  }

  function retryLoad() {
    state.preview = null;
    loadData();
  }

  /* ------------------------------------------------------------------------
     Top bar & view switching
     ------------------------------------------------------------------------ */

  function syncTopbar() {
    $$('.nav-tab').forEach((btn) => {
      const active = btn.dataset.nav === state.view;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    const status = $('#status-text');
    if (status) status.textContent = state.data?.meta?.snapshotLabel || '快照 12:00 (UTC+8)';
    const sample = $('#topbar-sample');
    if (sample) sample.hidden = !(state.data?.meta?.isSampleData ?? true);
    const notifyBtn = $('#notify-btn');
    if (notifyBtn) {
      notifyBtn.classList.toggle('is-read', state.notificationsRead);
      notifyBtn.setAttribute('aria-expanded', state.notifyOpen ? 'true' : 'false');
    }
  }

  function setView(view, opts = {}) {
    if (!['map', 'graph', 'brief', 'history', 'threads'].includes(view)) return;
    if (state.view !== view) {
      state.hoveredMapId = null;
      state.pinnedMapCardId = null;
      state.notifyOpen = false;
      renderNotifyPopover();
    }
    state.view = view;
    if (opts.hash !== false) {
      try { history.replaceState(null, '', `${location.pathname}${location.search}#${view}`); } catch { location.hash = view; }
    }
    syncBodyTheme();
    render();
    if (opts.scroll !== false) window.scrollTo({ top: 0, behavior: 'auto' });
    announce(`已切换到${viewLabel(view)}`);
  }

  function viewLabel(view) {
    return { map: '态势地图', graph: '关系图谱', brief: '情报简报', history: '历史讯息', threads: '事件线' }[view] || view;
  }

  function selectSignal(id, opts = {}) {
    if (!state.byId.has(id)) return;
    state.selectedId = id;
    persistSelected();
    if (opts.pinnedMap) state.pinnedMapCardId = id;
    if (opts.clearPinned) state.pinnedMapCardId = null;
    state.hoveredMapId = null;
    if (state.view === 'map') renderMap(true);
    else if (state.view === 'graph') renderGraph();
    else renderBrief();
    if (state.drawerId) { state.drawerId = id; renderDrawer(); }
    if (state.notifyOpen) renderNotifyPopover();
    announce(`已选中 ${state.byId.get(id).shortTitle}`);
    if (opts.focusSelector) requestAnimationFrame(() => { const el = $(opts.focusSelector); if (el) el.focus(); });
  }

  /* ------------------------------------------------------------------------
     Shared UI builders
     ------------------------------------------------------------------------ */

  function pageHead({ eyebrow, title, subtitle, right = '', sample = true }) {
    return `
      <header class="page-head">
        <div class="page-head-main">
          ${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}
          <div class="title-row">
            <h1>${esc(title)}</h1>
            ${sample && state.data?.meta?.isSampleData ? '<span class="sample-badge" title="示例数据，上线前须逐条核实">示例数据</span>' : ''}
          ${sample && !state.data?.meta?.isSampleData && state.data?.meta?.verified ? `<span class="sample-badge is-verified" title="${state.data.meta.autoCollected ? '每日 08:17 (UTC+8) 自动抓取自官方 RSS（此后约每 2 小时兜底补跑一次）' : '新闻事实、摘要与来源链接已核验'}">${state.data.meta.autoCollected ? '定时抓取' : '来源已核验'}</span>` : ''}
          </div>
          ${subtitle ? `<p class="subtitle">${esc(subtitle)}</p>` : ''}
        </div>
        ${right}
      </header>`;
  }

  function statsBlock(items) {
    return `<div class="stats">${items.map((it, i) => `${i ? '' : ''}<div class="stat"><span class="stat-value${it.accent ? ' is-accent' : ''}">${esc(it.value)}</span><span class="stat-label">${esc(it.label)}</span></div>`).join('')}</div>`;
  }

  function tagHtml(signal, extra = '') {
    const d = domainOf(signal);
    return `<span class="tag ${extra}">${esc(d.label)} · ${esc(d.en)}</span>`;
  }

  function weightInline(weight) {
    return `<span class="weight-inline"><span class="weight-inline-label">权重</span><span class="weight-inline-value">${weight}</span></span>`;
  }

  function factorTip(dim) {
    if (!dim) return '';
    if (dim.subitems) {
      return dim.subitems.map((sub) => `${sub.label}（满分 ${sub.max}）：${sub.anchors.map((a) => `${a.label} ${a.points}`).join(' / ')}`).join('；');
    }
    return (dim.anchors || []).map((a) => `${a.range} ${a.label}`).join('；');
  }

  function factorList(signal) {
    const dims = scoringDims();
    const rows = (signal.weightBreakdown || []).map((f) => {
      const pct = clamp((f.score / f.max) * 100, 0, 100);
      const dim = dims.find((d) => d.key === f.key || d.label === f.label);
      const tipId = `tip-${signal.id}-${f.key || f.label}`;
      const info = dim ? `<span class="factor-info-wrap">
          <button type="button" class="factor-info" aria-describedby="${esc(tipId)}" aria-label="查看${esc(dim.label)}评分标准">i</button>
          <span class="factor-tip" role="tooltip" id="${esc(tipId)}"><strong>${esc(dim.label)} · 满分 ${dim.max}</strong><span>${esc(dim.summary)}</span><em>${esc(factorTip(dim))}</em></span>
        </span>` : '';
      const detail = f.key === 'source' && signal._sourceParts
        ? `<div class="factor-parts">${signal._sourceParts.map((x) => `<span class="factor-part"><em>${esc(x.label)}</em>${esc(x.anchorLabel)} <b>+${x.points}</b></span>`).join('')}</div>`
        : '';
      return `<div class="factor-row${detail ? ' has-parts' : ''}">
        <span class="factor-label">${esc(f.label)}${info}</span>
        <span class="factor-track" role="img" aria-label="${esc(f.label)} ${f.score} / ${f.max}"><span class="factor-fill" style="width:${pct}%"></span></span>
        <span class="factor-value">${f.score} <span>/ ${f.max}</span></span>
      </div>${detail}`;
    }).join('');
    return `<div class="factor-list">${rows}</div>`;
  }

  function rubricDetails() {
    const sc = scoring();
    if (!sc) return '';
    const body = scoringDims().map((dim) => {
      const groups = dim.subitems
        ? dim.subitems.map((sub) => `<div class="rubric-group">
            <div class="rubric-subhead"><strong>${esc(sub.label)}</strong><span>满分 ${sub.max}</span></div>
            ${(sub.anchors || []).map((a) => `<div class="rubric-row"><span class="rubric-key">${esc(a.label)}</span><span class="rubric-points">${a.points} 分</span><span class="rubric-desc">${esc(a.desc)}</span></div>`).join('')}
          </div>`).join('')
        : (dim.anchors || []).map((a) => `<div class="rubric-row"><span class="rubric-key">${esc(a.label)}</span><span class="rubric-points">${esc(a.range)}</span><span class="rubric-desc">${esc(a.desc)}</span></div>`).join('');
      return `<div class="rubric-dim">
          <h4><span>${esc(dim.label)}</span><em>满分 ${dim.max}</em></h4>
          <p>${esc(dim.summary)}</p>
          ${groups}
        </div>`;
    }).join('');
    return `<details class="rubric">
      <summary>评分标准与锚点</summary>
      <div class="rubric-body">
        <p class="rubric-formula">${esc(sc.formula || '')}</p>
        ${body}
        <p class="rubric-note">${esc(sc.tieBreaker || '')}<br>${esc(sc.note || '')}</p>
      </div>
    </details>`;
  }

  function evidenceSummary(signal) {
    if (!signal._sourceParts) return '';
    return `${signal._sourceParts.map((p) => `${p.label}：${p.anchorLabel} +${p.points}`).join('　·　')}。${signal.source?.evidence?.basis || ''}`;
  }

  function relatedRows(signal, mode = 'buttons') {
    const rows = relatedOf(signal.id);
    if (!rows.length) return `<p class="state-text">当前没有已登记的关联路径。</p>`;
    return `<div class="related-list">${rows.map((r) => {
      const d = domainOf(r.signal);
      const bars = `<span class="strength-bars" aria-hidden="true">${[1, 2, 3].map((n) => `<i class="${n <= r.strength ? 'on' : ''}"></i>`).join('')}</span>`;
      if (mode === 'buttons') {
        return `<button type="button" class="related-row domain-${r.signal.domain}" data-select-id="${esc(r.signal.id)}" aria-label="选中关联信号 ${esc(r.signal.title)}，强度 ${r.strength}">
          <span class="related-dot"></span>
          <span class="related-name">${esc(r.signal.shortTitle)}</span>
          <span class="related-strength">${bars}<span>${esc(r.label)}</span></span>
          <span class="related-weight">${r.signal.weight}</span>
        </button>`;
      }
      return `<div class="related-row domain-${r.signal.domain}" style="cursor:default">
        <span class="related-dot"></span>
        <span class="related-name">${esc(r.signal.shortTitle)}</span>
        <span class="related-strength">${bars}<span>${esc(r.label)}</span></span>
        <span class="related-weight">${r.signal.weight}</span>
      </div>`;
    }).join('')}</div>`;
  }

  function sourceMetaRows(signal) {
    const verified = signal.source?.verified;
    const sourceName = signal.source?.name || '待补充';
    const url = signal.source?.url || '待补充';
    const linkHtml = /^https?:\/\//i.test(url)
      ? `<a class="meta-val is-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)}">打开原文 ${ICONS.external}</a>`
      : `<span class="meta-val is-warn">${esc(url)}</span>`;
    return `
      <div class="meta-row"><span class="meta-key">发布时间</span><span class="meta-val">${esc(formatUTC8(signal.publishedAt))} (UTC+8)</span></div>
      <div class="meta-row"><span class="meta-key">来源</span><span class="meta-val ${verified ? '' : 'is-warn'}">${esc(sourceName)} · ${verifyLabel(signal)}</span></div>
      <div class="meta-row"><span class="meta-key">原文链接</span>${linkHtml}</div>`;
  }

  /* ------------------------------------------------------------------------
     Loading / error / empty states
     ------------------------------------------------------------------------ */

  function renderLoading(view) {
    const labels = { map: ['GLOBAL SIGNAL MAP', '全球战略态势'], graph: ['RELATION GRAPH', '信号关系图谱'], brief: ['DAILY INTELLIGENCE BRIEF', '今日情报简报'], history: ['ARCHIVE / 历史讯息', '历史讯息'], threads: ['EVENT THREADS', '事件线'] }[view];
    const body = view === 'brief'
      ? `<div class="skeleton skeleton-panel" style="height:220px"></div><div class="skeleton-grid">${Array.from({ length: 4 }).map(() => '<div class="skeleton skeleton-card"></div>').join('')}</div>`
      : view === 'history'
        ? `<div class="skeleton skeleton-panel" style="height:430px"></div><div class="skeleton-grid">${Array.from({ length: 4 }).map(() => '<div class="skeleton skeleton-card"></div>').join('')}</div>`
        : `<div class="loading-layout"><div class="skeleton skeleton-panel"></div><div class="skeleton" style="height:420px;border-radius:22px"></div></div>`;
    return `<div class="loading-wrap">
      <header class="page-head"><div class="page-head-main"><div class="eyebrow">${labels[0]}</div><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-sub" style="margin-top:12px"></div></div></header>
      <div class="loading-note"><span class="spinner" aria-hidden="true"></span><span>正在读取 signals.json 与 history.json，构建四个页面…</span></div>
      ${body}
    </div>`;
  }

  function statePage(kind) {
    if (kind === 'error') {
      return `<section class="panel state-panel" role="alert">
        <span class="state-icon is-error">${ICONS.alert}</span>
        <h1 class="state-title">数据加载失败</h1>
        <p class="state-text">无法读取 <code>signals.json</code>。请确认文件与页面在同一目录，并通过本地 HTTP 服务打开（直接双击 <code>file://</code> 时浏览器可能拦截 fetch）。${state.error ? `<br><span>错误信息：${esc(state.error)}</span>` : ''}</p>
        <div class="state-actions">
          <button class="btn btn-primary" type="button" data-state-action="retry">${ICONS.retry}重新加载</button>
          <a class="btn btn-secondary" href="signals.json" target="_blank" rel="noopener">查看数据文件 ${ICONS.external}</a>
        </div>
      </section>`;
    }
    return `<section class="panel state-panel">
      <span class="state-icon">${ICONS.empty}</span>
      <h1 class="state-title">暂无信号数据</h1>
      <p class="state-text"><code>signals.json</code> 中的 <code>signals</code> 目前为空。添加信号后重新加载，四个页面会自动同步。</p>
      <div class="state-actions">
        <button class="btn btn-primary" type="button" data-state-action="retry">${ICONS.retry}重新加载</button>
        <a class="btn btn-secondary" href="signals.json" target="_blank" rel="noopener">查看数据文件 ${ICONS.external}</a>
      </div>
    </section>`;
  }

  /* ------------------------------------------------------------------------
     MAP VIEW
     ------------------------------------------------------------------------ */

  function project(lat, lon) {
    const x = MAP.OX + ((lon - MAP.LON0) / (MAP.LON1 - MAP.LON0)) * (MAP.COLS * MAP.HEX_W);
    const y = MAP.OY + ((MAP.LAT0 - lat) / (MAP.LAT0 - MAP.LAT1)) * ((MAP.ROWS - 1) * MAP.ROW_H);
    return { xPct: (x / MAP.W) * 100, yPct: (y / MAP.H) * 100, x, y };
  }

  function markerSize(weight) {
    const minW = Math.min(...state.signals.map((s) => s.weight));
    const maxW = Math.max(...state.signals.map((s) => s.weight));
    if (maxW === minW) return 16;
    return 8 + ((weight - minW) / (maxW - minW)) * 10;
  }

  function markerLabelSide(signal) {
    return signal.location?.labelSide || 'bottom';
  }

  function renderMap(keepScroll = false) {
    const root = $('#view-map');
    const prevScroll = keepScroll ? ($('.map-scroll', root)?.scrollLeft || 0) : 0;
    const s = selectedSignal();
    if (!s) { root.innerHTML = statePage(state.status === 'empty' ? 'empty' : 'error'); bindStateActions(root); return; }
    const meta = state.data.meta;
    const stats = snapshotStats();
    const markers = state.signals.map((sig) => {
      const p = project(sig.location.lat, sig.location.lon);
      const selected = sig.id === state.selectedId;
      const d = domainOf(sig);
      const side = markerLabelSide(sig);
      return `<button type="button" class="map-marker domain-${sig.domain}${selected ? ' is-selected' : ''}" style="left:${p.xPct.toFixed(3)}%;top:${p.yPct.toFixed(3)}%;--dot:${markerSize(sig.weight).toFixed(1)}px;--wz:${Math.round(sig.weight / 10)}" data-map-marker="${esc(sig.id)}" data-weight="${sig.weight}" data-px="${p.xPct.toFixed(3)}" data-py="${p.yPct.toFixed(3)}" aria-pressed="${selected}" aria-label="${esc(sig.title)}，${esc(d.label)}，权重 ${sig.weight}，${esc(sig.location.name)}。点击查看卡片并选中">
        <span class="marker-dot" aria-hidden="true"></span>
        <span class="marker-label side-${esc(side)}">${esc(sig.shortTitle)}</span>
      </button>`;
    }).join('');

    const legend = DOMAIN_KEYS.map((k) => {
      const d = state.data.domains[k];
      return `<span class="legend-item domain-${k}"><span class="legend-dot"></span>${esc(d.label)}</span>`;
    }).join('');

    root.innerHTML = `
      ${pageHead({
        eyebrow: `GLOBAL SIGNAL MAP / ${meta.snapshotLabel} / ${meta.isSampleData ? 'SAMPLE DATA' : 'VERIFIED SOURCES'}`,
        title: '全球战略态势',
        subtitle: `按经纬度投影的 ${state.signals.length} 个信号点位；移动鼠标可触发六边形水波，悬停或点击点位展开卡片，右栏同步显示详情。`,
        right: statsBlock([
          { value: pad2(stats.signals), label: '本轮信号', accent: true },
          { value: pad2(stats.domains), label: '覆盖领域' },
          { value: `${stats.cadence}h`, label: '更新周期' }
        ])
      })}
      <div class="map-layout">
        <div class="map-left">
        <section class="panel map-panel" aria-label="全球信号分布地图">
          <div class="panel-head">
            <div class="panel-head-left">
              <h2>全球信号分布</h2>
              <span class="snapshot-chip">${esc(meta.snapshotLabel)}</span>
            </div>
            <span class="panel-hint">移动鼠标触发六边形水波 · 点位大小随权重变化</span>
          </div>
          <div class="map-scroll" id="map-scroll">
            <div class="map-scroll-inner">
              <div class="map-stage" id="map-stage">
                <div class="hex-map" id="hex-map" aria-hidden="true"></div>
                <div class="map-markers" id="map-markers">${markers}</div>
                <div class="map-popover" id="map-popover" hidden></div>
              </div>
            </div>
          </div>
          <div class="map-foot">
            <div class="legend">${legend}<span class="legend-item" style="color:var(--text-3)">等距圆柱投影 · 经度 -170° 至 180°</span></div>
            <div class="map-foot-right">
              <span>聚合 ${state.signals.length} 条${meta.isSampleData ? '示例' : meta.autoCollected ? '定时抓取' : '已核验'}信号</span>
              <span class="map-foot-sep"></span>
              <span class="foot-optional">${allVerified() ? (meta.autoCollected ? '来源为官方 RSS' : '来源均已核验') : '来源待核验'}</span>
            </div>
          </div>
        </section>

        <div class="mobile-list-wrap panel section-card" id="mobile-list-wrap">
          <div class="section-card-head"><h3>信号列表</h3><span>按权重排序 · 点击切换选中</span></div>
          ${renderMobileList()}
        </div>

        ${renderSourceDirectory()}
        </div>

        <aside class="map-rail" aria-label="当前选中信号与领域热度">
          <div class="rail-head"><span>当前选中 / SELECTED</span><span>跨页共享</span></div>
          ${renderMapSelectedCard(s)}
          ${renderDomainDeltaCard()}
          ${renderUpdateCard()}
        </aside>
      </div>`;

    bindMap(root);
    mountHexMap(root);
    if (keepScroll) {
      const scrollEl = $('#map-scroll', root);
      if (scrollEl) scrollEl.scrollLeft = prevScroll;
    }
    if (state.pinnedMapCardId || state.hoveredMapId) updateMapPopover();
    requestAnimationFrame(() => { relaxMapMarkers(); layoutMapLabels(); layoutMapClusters(); });
  }

  /* ------------------------------------------------------------------------
     HEX MAP RIPPLE
     Each hexagon is its own <g class="hex-cell"> in assets/hex-world.svg, so it can be
     scaled / nudged independently. Hovering a hex starts a radial wave: sin(ωt − kd)
     travels outward from the pointer, the envelope fades with distance, and the
     amplitude decays exponentially the longer the pointer rests on the same hex.
     ------------------------------------------------------------------------ */

  let hexSvgCache = '';
  let hexSvgRequest = null;
  let mapMountToken = 0;
  const ripple = {
    cells: [], active: new Set(), raf: 0,
    cx: 0, cy: 0, t0: 0, amp0: 0, decay: RIPPLE.DECAY,
    hoverEl: null, stage: null
  };

  function loadHexSvg() {
    if (hexSvgCache) return Promise.resolve(hexSvgCache);
    if (!hexSvgRequest) {
      hexSvgRequest = fetch('assets/hex-world.svg')
        .then((r) => (r.ok ? r.text() : ''))
        .then((t) => { hexSvgCache = t; return t; })
        .catch(() => '');
    }
    return hexSvgRequest;
  }

  function mountHexMap(root) {
    stopHexRipple();
    const host = $('#hex-map', root);
    if (!host) return;
    const token = ++mapMountToken;
    loadHexSvg().then((svg) => {
      if (!svg || token !== mapMountToken) return;
      const target = $('#hex-map', root);
      if (!target || !target.isConnected) return;
      target.innerHTML = svg;
      initHexRipple(target);
    });
  }

  function resetHexCell(cell) {
    cell.el.removeAttribute('transform');
    if (cell.glow) cell.glow.style.opacity = '';
  }

  function stopHexRipple() {
    if (ripple.raf) cancelAnimationFrame(ripple.raf);
    ripple.raf = 0;
    ripple.active.forEach(resetHexCell);
    ripple.active = new Set();
    ripple.cells = [];
    ripple.hoverEl = null;
    ripple.amp0 = 0;
    ripple.stage = null;
  }

  function initHexRipple(host) {
    const stage = host.closest('.map-stage') || $('#map-stage');
    const svg = $('svg', host);
    if (!stage || !svg) return;
    ripple.cells = $$('.hex-cell', svg).map((el) => ({
      el,
      glow: $('.hex-glow', el),
      x: Number(el.dataset.x) || 0,
      y: Number(el.dataset.y) || 0
    }));
    ripple.stage = stage;
    if (!ripple.cells.length) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const pointFromEvent = (e) => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      return {
        x: ((e.clientX - rect.left) / rect.width) * MAP.W,
        y: ((e.clientY - rect.top) / rect.height) * MAP.H
      };
    };
    const nearestCell = (x, y) => {
      let best = null, bestD = RIPPLE.HIT;
      for (const cell of ripple.cells) {
        const d = Math.hypot(cell.x - x, cell.y - y);
        if (d < bestD) { bestD = d; best = cell; }
      }
      return best;
    };
    const onPointer = (e) => {
      if (e.target.closest && e.target.closest('#map-popover')) { releaseHexRipple(performance.now()); return; }
      const p = pointFromEvent(e);
      if (!p) return;
      const cell = nearestCell(p.x, p.y);
      if (!cell) { releaseHexRipple(performance.now()); return; }
      if (ripple.hoverEl !== cell.el) startHexRipple(cell, performance.now());
    };
    const onLeave = () => releaseHexRipple(performance.now());
    stage.addEventListener('pointermove', onPointer);
    stage.addEventListener('pointerdown', onPointer);
    stage.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') onLeave(); });
    stage.addEventListener('pointercancel', onLeave);
    stage.addEventListener('pointerleave', onLeave);
  }

  function startHexRipple(cell, now) {
    ripple.hoverEl = cell.el;
    ripple.cx = cell.x;
    ripple.cy = cell.y;
    ripple.t0 = now;
    ripple.amp0 = 1;
    ripple.decay = RIPPLE.DECAY;
    if (!ripple.raf) ripple.raf = requestAnimationFrame(rippleFrame);
  }

  function releaseHexRipple(now) {
    if (!ripple.hoverEl) return;
    const t = Math.max(0, (now - ripple.t0) / 1000);
    ripple.amp0 *= Math.exp(-t / ripple.decay);
    ripple.t0 = now;
    ripple.decay = RIPPLE.RELEASE_DECAY;
    ripple.hoverEl = null;
  }

  function rippleFrame(now) {
    ripple.raf = 0;
    if (!ripple.cells.length) return;
    const t = Math.max(0, (now - ripple.t0) / 1000);
    const amp = ripple.amp0 * Math.exp(-t / ripple.decay);
    if (amp < RIPPLE.MIN_AMP) {
      ripple.active.forEach(resetHexCell);
      ripple.active = new Set();
      ripple.amp0 = 0;
      return;
    }
    const omega = (Math.PI * 2) / RIPPLE.PERIOD;
    const k = (Math.PI * 2) / RIPPLE.WAVELENGTH;
    const next = new Set();
    for (const cell of ripple.cells) {
      const dx = cell.x - ripple.cx, dy = cell.y - ripple.cy;
      const d = Math.hypot(dx, dy);
      if (d > RIPPLE.RADIUS) continue;
      const env = 0.5 * (1 + Math.cos((Math.PI * d) / RIPPLE.RADIUS));
      const w = Math.sin(omega * t - k * d) * env * amp;
      if (Math.abs(w) < 0.0012) continue;
      const scale = 1 + RIPPLE.SCALE * w;
      const push = d > 0.001 ? (RIPPLE.PUSH * w) / d : 0;
      const tx = dx * push, ty = dy * push;
      cell.el.setAttribute('transform',
        `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) translate(${cell.x} ${cell.y}) scale(${scale.toFixed(4)}) translate(${-cell.x} ${-cell.y})`);
      if (cell.glow) cell.glow.style.opacity = w > 0 ? (w * RIPPLE.GLOW).toFixed(3) : '';
      next.add(cell);
    }
    for (const cell of ripple.active) if (!next.has(cell)) resetHexCell(cell);
    ripple.active = next;
    ripple.raf = requestAnimationFrame(rippleFrame);
  }

  // Nudge dots apart when two cities project very close (e.g. Brussels / Paris) so both stay legible.
  function relaxMapMarkers() {
    const stage = $('#map-stage');
    if (!stage) return;
    const markers = $$('.map-marker', stage);
    markers.forEach((m) => {
      m.style.left = `${m.dataset.px}%`;
      m.style.top = `${m.dataset.py}%`;
    });
    if (window.innerWidth <= 760) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width) return;
    const W = rect.width, H = rect.height;
    const items = markers.map((m) => {
      const dot = parseFloat(getComputedStyle(m).getPropertyValue('--dot')) || 12;
      const bx = (Number(m.dataset.px) / 100) * W;
      const by = (Number(m.dataset.py) / 100) * H;
      return { m, bx, by, x: bx, y: by, r: dot / 2 };
    });
    for (let iter = 0; iter < 80; iter += 1) {
      for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i], b = items[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          const minD = a.r + b.r + 4;
          if (d >= minD) continue;
          if (!d) { dx = 0.01; dy = 0.01; d = 0.014; }
          const ux = dx / d, uy = dy / d, push = (minD - d) / 2;
          a.x -= ux * push; a.y -= uy * push;
          b.x += ux * push; b.y += uy * push;
        }
      }
      items.forEach((it) => {
        it.x += (it.bx - it.x) * 0.04;
        it.y += (it.by - it.y) * 0.04;
        it.x = clamp(it.x, it.r + 6, W - it.r - 6);
        it.y = clamp(it.y, it.r + 6, H - it.r - 6);
      });
    }
    items.forEach((it) => {
      it.m.style.left = `${((it.x / W) * 100).toFixed(3)}%`;
      it.m.style.top = `${((it.y / H) * 100).toFixed(3)}%`;
    });
  }

  // Keep only non-overlapping short labels on desktop (selected + higher weights win);
  // the full headline always stays available in the card, tooltip and aria-label.
  function layoutMapLabels() {
    const stage = $('#map-stage');
    if (!stage) return;
    const items = $$('.map-marker', stage).map((marker) => ({
      marker,
      label: $('.marker-label', marker),
      selected: marker.classList.contains('is-selected'),
      weight: Number(marker.dataset.weight) || 0
    })).filter((x) => x.label);
    if (!items.length) return;
    items.forEach((x) => x.label.classList.remove('is-label-hidden'));
    if (window.innerWidth <= 760) return;
    const stageRect = stage.getBoundingClientRect();
    const ordered = [...items].sort((a, b) => Number(b.selected) - Number(a.selected) || b.weight - a.weight);
    const kept = [];
    ordered.forEach((item) => {
      const r = item.label.getBoundingClientRect();
      if (!r.width) return;
      const box = { l: r.left - 4, t: r.top - 4, r: r.right + 4, b: r.bottom + 4 };
      const collide = kept.some((k) => box.l < k.r && box.r > k.l && box.t < k.b && box.b > k.t);
      const outside = box.l < stageRect.left || box.r > stageRect.right || box.t < stageRect.top || box.b > stageRect.bottom;
      if (!item.selected && (collide || outside)) item.label.classList.add('is-label-hidden');
      else kept.push(box);
    });
  }

  // On narrow screens, markers that would sit on top of each other collapse into the
  // heaviest one with a "+N" badge; every signal stays selectable from the list below.
  function layoutMapClusters() {
    const stage = $('#map-stage');
    if (!stage) return;
    const markers = $$('.map-marker', stage);
    markers.forEach((m) => {
      m.classList.remove('is-clustered');
      const old = $('.marker-cluster', m);
      if (old) old.remove();
    });
    if (window.innerWidth > 760) return;
    const items = markers.map((m) => {
      const rect = m.getBoundingClientRect();
      return {
        m, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, r: rect.width / 2,
        selected: m.classList.contains('is-selected'), weight: Number(m.dataset.weight) || 0, count: 0
      };
    }).sort((a, b) => Number(b.selected) - Number(a.selected) || b.weight - a.weight);
    const kept = [];
    items.forEach((item) => {
      const hit = kept.find((k) => Math.hypot(k.x - item.x, k.y - item.y) < k.r + item.r + 1);
      if (hit) { hit.count += 1; item.m.classList.add('is-clustered'); }
      else kept.push(item);
    });
    kept.forEach((k) => {
      if (!k.count) return;
      const badge = document.createElement('span');
      badge.className = 'marker-cluster';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = `+${k.count}`;
      k.m.appendChild(badge);
    });
  }

  function renderSourceDirectory() {
    const meta = state.data.meta;
    return `<section class="panel source-dir" aria-label="本轮来源网站">
      <div class="section-card-head">
        <h3>本轮来源网站</h3>
        <span>${allVerified() ? `${new Set(state.signals.map((s) => sourceLabel(s))).size} 家媒体 · ${state.signals.length} 条${meta.autoCollected ? '来自 RSS' : '已核验'} · 点击打开原文` : '部分来源待补充'}</span>
      </div>
      <div class="source-grid">
        ${state.signals.map((s) => {
          const d = domainOf(s);
          const url = s.source?.url || '';
          const inner = `<span class="source-dot"></span>
            <span class="source-link-main">
              <strong>${esc(sourceLabel(s))}</strong>
              <span>${esc(d.label)} · ${esc(s.shortTitle)} · ${s.source?.region ? `${esc(s.source.region)} · ` : ''}${esc(s.time)}</span>
            </span>
            ${/^https?:\/\//i.test(url) ? ICONS.external : ''}`;
          return /^https?:\/\//i.test(url)
            ? `<a class="source-link domain-${s.domain}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="打开原文：${esc(s.source?.articleTitle || s.title)}">${inner}</a>`
            : `<span class="source-link domain-${s.domain}">${inner}</span>`;
        }).join('')}
      </div>
      <p class="source-dir-note">${esc(meta.verifiedAt ? `${meta.autoCollected ? '最近抓取' : '来源核验'}时间：${formatUTC8(meta.verifiedAt)} (UTC+8)。原文标题、发布时间与完整链接可在「查看详情」中复核。` : '来源与链接核验中。')}</p>
    </section>`;
  }

  function renderMapSelectedCard(s) {
    const d = domainOf(s);
    return `<article class="panel selected-card domain-${s.domain}" id="map-selected-card">
      <div class="selected-top">
        <span class="tag-row"><span class="tag">${esc(d.label)} · ${esc(d.en)}</span>${followUpBadge(s)}</span>
        ${weightInline(s.weight)}
      </div>
      <h2 class="selected-title">${esc(s.title)}</h2>
      <p class="selected-summary">${esc(s.summary)}</p>
      <div class="meta-list">${sourceMetaRows(s)}</div>
      <div class="related-inline">
        <span>关联路径 <strong>${degreeOf(s.id)}</strong> 条</span>
      </div>
      <div class="selected-actions">
        <button type="button" class="btn btn-primary" data-action="open-brief" data-id="${esc(s.id)}">查看完整简报 ${ICONS.arrowRight}</button>
        <button type="button" class="btn btn-secondary" data-action="open-detail" data-id="${esc(s.id)}">查看详情</button>
      </div>
    </article>`;
  }

  function renderDomainDeltaCard() {
    const deltas = domainDeltas();
    const maxAbs = Math.max(1, ...DOMAIN_KEYS.map((k) => Math.abs(deltas[k])));
    const rows = DOMAIN_KEYS.map((k) => {
      const d = state.data.domains[k];
      const val = deltas[k];
      const cls = val > 0 ? 'is-up' : val < 0 ? 'is-down' : 'is-flat';
      const width = val === 0 ? 0 : Math.max(4, (Math.abs(val) / maxAbs) * 50);
      const pos = val > 0 ? `left:50%;width:${width}%` : val < 0 ? `right:50%;width:${width}%` : 'display:none';
      return `<div class="delta-row domain-${k}">
        <span class="delta-domain"><span class="legend-dot"></span>${esc(d.label)}</span>
        <span class="delta-track" role="img" aria-label="${esc(d.label)}较上一快照 ${val > 0 ? '上升' : val < 0 ? '下降' : '持平'} ${Math.abs(val)} 分"><span class="delta-bar ${cls}" style="${pos}"></span></span>
        <span class="delta-value ${cls}">${val > 0 ? ICONS.arrowUp : val < 0 ? ICONS.arrowDown : ''}${val > 0 ? '+' : ''}${val}</span>
      </div>`;
    }).join('');
    return `<section class="panel section-card" aria-label="领域热度较上一快照的升降">
      <div class="section-card-head"><h3>领域热度</h3><span>较 ${esc((state.data.meta.previousSnapshotLabel || '上一快照 00:00 (UTC+8)').replace('上一快照 ', ''))}</span></div>
      <div class="delta-rows">${rows}</div>
    </section>`;
  }

  function countdownInfo() {
    const meta = state.data.meta;
    const now = Date.now();
    const start = new Date(meta.snapshot).getTime();
    const end = new Date(meta.nextUpdate).getTime();
    const remaining = Math.max(0, end - now);
    const total = Math.max(1, end - start);
    const progress = clamp((now - start) / total, 0, 1);
    return { remaining, progress, done: remaining <= 0 };
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }

  function elapsedLabel() {
    const meta = state.data.meta;
    const start = new Date(meta.snapshot).getTime();
    const end = new Date(meta.nextUpdate).getTime();
    const mins = Math.max(0, Math.floor((Math.min(Date.now(), end) - start) / 60000));
    return `${Math.floor(mins / 60)}h ${pad2(mins % 60)}m`;
  }

  function renderUpdateCard() {
    const info = countdownInfo();
    const nextLabel = state.data.meta.nextUpdate ? formatUTC8(state.data.meta.nextUpdate, false) : '00:00';
    return `<section class="panel section-card" aria-label="下一轮更新倒计时">
      <div class="section-card-head"><h3>下一轮更新</h3><span>${esc(state.data.meta.updateWindowLabel || `每 ${state.data.meta.cadenceHours || 12} 小时`)}</span></div>
      <div class="update-body">
        <div class="countdown-row">
          <span class="countdown" data-countdown>${info.done ? '00:00:00' : formatCountdown(info.remaining)}</span>
          <span class="countdown-suffix">${info.done ? '等待下一轮快照' : `后更新 · 目标 ${nextLabel} (UTC+8)`}</span>
        </div>
        <div class="cycle-track" role="progressbar" aria-label="本轮更新周期进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(info.progress * 100)}"><div class="cycle-fill" data-cycle-fill style="width:${Math.round(info.progress * 100)}%"></div></div>
        <div class="cycle-meta"><span data-cycle-elapsed>本轮已进行 ${elapsedLabel()}</span><span data-cycle-percent>${Math.round(info.progress * 100)}%</span></div>
      </div>
    </section>`;
  }

  function renderMobileList() {
    return `<div class="related-list">${state.signals.map((s, i) => {
      const selected = s.id === state.selectedId;
      return `<button type="button" class="related-row domain-${s.domain}" data-map-list="${esc(s.id)}" aria-pressed="${selected}" style="${selected ? `border-color:color-mix(in srgb, var(--dom) 55%, var(--line));background:color-mix(in srgb, var(--dom) 8%, var(--panel-2))` : ''}">
        <span class="card-rank" style="width:22px">${pad2(i + 1)}</span>
        <span class="related-dot"></span>
        <span class="related-name" style="white-space:normal">${esc(s.title)}</span>
        <span class="related-weight">${s.weight}</span>
      </button>`;
    }).join('')}</div>`;
  }

  function renderMapPopover(id) {
    const s = state.byId.get(id);
    if (!s) return '';
    const d = domainOf(s);
    return `<div class="popover-top">
        <span class="tag">${esc(d.label)} · ${esc(d.en)}</span>
        <span class="popover-weight">权重 ${s.weight} · 关联 ${degreeOf(s.id)} 条</span>
      </div>
      <div class="popover-title">${esc(s.title)}</div>
      <p class="popover-summary">${esc(s.summary)}</p>
      <div class="popover-meta"><span>${esc(s.location.name)} · ${esc(s.location.region)}</span><span>${esc(formatUTC8(s.publishedAt, false))} · 来源 ${esc(sourceLabel(s))}</span></div>
      <div class="popover-actions">
        <button type="button" class="btn btn-secondary" data-action="open-detail" data-id="${esc(s.id)}">查看详情</button>
        <button type="button" class="btn btn-primary" data-action="open-brief" data-id="${esc(s.id)}">完整简报 ${ICONS.arrowRight}</button>
      </div>`;
  }

  function updateMapPopover() {
    const stage = $('#map-stage');
    const pop = $('#map-popover');
    if (!stage || !pop) return;
    if (window.innerWidth <= 760) { pop.hidden = true; return; }
    const id = state.hoveredMapId || state.pinnedMapCardId;
    if (!id || !state.byId.has(id)) { pop.hidden = true; return; }
    const s = state.byId.get(id);
    pop.innerHTML = renderMapPopover(id);
    pop.hidden = false;
    pop.dataset.id = id;
    const p = project(s.location.lat, s.location.lon);
    const stageRect = stage.getBoundingClientRect();
    const sw = stageRect.width, sh = stageRect.height;
    const mx = (p.xPct / 100) * sw, my = (p.yPct / 100) * sh;
    const pw = pop.offsetWidth || 292, ph = pop.offsetHeight || 190;
    let x = mx + 22;
    if (x + pw > sw - 10) x = mx - pw - 22;
    x = clamp(x, 10, Math.max(10, sw - pw - 10));
    let y = my - ph / 2;
    y = clamp(y, 10, Math.max(10, sh - ph - 10));
    pop.style.left = `${Math.round(x)}px`;
    pop.style.top = `${Math.round(y)}px`;
  }

  function clearHoverPopoverSoon() {
    clearTimeout(state.popoverTimer);
    state.popoverTimer = setTimeout(() => {
      state.hoveredMapId = null;
      updateMapPopover();
    }, 160);
  }

  function bindMap(root) {
    $$('[data-map-marker]', root).forEach((btn) => {
      const id = btn.dataset.mapMarker;
      btn.addEventListener('click', (e) => {
        const keyboard = e.detail === 0;
        selectSignal(id, { pinnedMap: window.innerWidth > 760, focusSelector: keyboard ? `[data-map-marker="${CSS.escape(id)}"]` : null });
        announce(`已选中 ${state.byId.get(id).shortTitle}`);
      });
      btn.addEventListener('mouseenter', () => {
        if (window.innerWidth <= 760) return;
        clearTimeout(state.popoverTimer);
        state.hoveredMapId = id;
        updateMapPopover();
      });
      btn.addEventListener('mouseleave', () => { if (!state.pinnedMapCardId) clearHoverPopoverSoon(); else { state.hoveredMapId = null; updateMapPopover(); } });
      btn.addEventListener('focus', () => {
        if (window.innerWidth <= 760) return;
        if (!state.pinnedMapCardId) { state.hoveredMapId = id; updateMapPopover(); }
      });
      btn.addEventListener('blur', () => { if (!state.pinnedMapCardId) clearHoverPopoverSoon(); });
    });

    const stage = $('#map-stage', root);
    if (stage) {
      stage.addEventListener('click', (e) => {
        if (e.target.closest('[data-map-marker]') || e.target.closest('#map-popover')) return;
        state.pinnedMapCardId = null;
        state.hoveredMapId = null;
        updateMapPopover();
      });
    }
    const pop = $('#map-popover', root);
    if (pop) {
      pop.addEventListener('mouseenter', () => clearTimeout(state.popoverTimer));
      pop.addEventListener('mouseleave', () => { if (!state.pinnedMapCardId) clearHoverPopoverSoon(); });
      pop.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        handleAction(btn.dataset.action, btn.dataset.id);
      });
    }
    $$('[data-map-list]', root).forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const id = btn.dataset.mapList;
        const keyboard = e.detail === 0;
        selectSignal(id, { clearPinned: true, focusSelector: keyboard ? `[data-map-list="${CSS.escape(id)}"]` : null });
      });
    });
    $$('#map-selected-card [data-action], .map-rail [data-action]', root).forEach((btn) => {
      if (btn.closest('#map-popover')) return;
      btn.addEventListener('click', () => handleAction(btn.dataset.action, btn.dataset.id));
    });
  }

  /* ------------------------------------------------------------------------
     GRAPH VIEW
     ------------------------------------------------------------------------ */

  function graphRadius(weight) {
    const ws = state.signals.map((s) => s.weight);
    const minW = Math.min(...ws);
    const maxW = Math.max(...ws);
    if (maxW === minW) return (GRAPH.R_MIN + GRAPH.R_MAX) / 2;
    return GRAPH.R_MIN + ((weight - minW) / (maxW - minW)) * (GRAPH.R_MAX - GRAPH.R_MIN);
  }

  function tierFor(r) {
    if (r >= 80) return 'xl';
    if (r >= 60) return 'l';
    if (r >= 50) return 'm';
    return 's';
  }

  // Deterministic ring layout in base coordinates (1000×620), independent of signal ids:
  // rank 1 at the centre, next 5 on the inner ring, the rest on the outer ring,
  // then a short collision-relaxation pass keeps a clear gap between every pair of circles.
  function graphLayoutBase() {
    const nodes = state.signals.map((sg) => ({ id: sg.id, r: graphRadius(sg.weight) }));
    const n = nodes.length;
    const W = GRAPH.W, H = GRAPH.H, cx = W / 2, cy = H / 2, GAP = GRAPH.GAP;
    const pos = new Map();
    if (!n) return pos;
    const targets = new Map();
    const innerCount = Math.min(5, n - 1);
    const outerCount = Math.max(0, n - 1 - innerCount);
    nodes.forEach((node, i) => {
      if (i === 0) { targets.set(node.id, { x: cx, y: cy }); return; }
      if (i <= innerCount) {
        const a = -Math.PI / 2 + ((i - 1) * 2 * Math.PI) / innerCount;
        targets.set(node.id, { x: cx + Math.cos(a) * GRAPH.INNER_RX, y: cy + Math.sin(a) * GRAPH.INNER_RY });
      } else {
        const k = i - 1 - innerCount;
        const a = -Math.PI / 2 + ((k + 0.5) * 2 * Math.PI) / outerCount;
        targets.set(node.id, { x: cx + Math.cos(a) * GRAPH.OUTER_RX, y: cy + Math.sin(a) * GRAPH.OUTER_RY });
      }
    });
    nodes.forEach((node) => {
      const t = targets.get(node.id);
      pos.set(node.id, {
        x: clamp(t.x, node.r + 10, W - node.r - 10),
        y: clamp(t.y, node.r + 10, H - node.r - 10),
        r: node.r,
        tier: tierFor(node.r)
      });
    });
    for (let iter = 0; iter < 320; iter += 1) {
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          const A = nodes[i], B = nodes[j];
          const a = pos.get(A.id), b = pos.get(B.id);
          let dx = b.x - a.x, dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          const minD = A.r + B.r + GAP;
          if (d >= minD) continue;
          if (!d) { dx = 0.01; dy = 0.01; d = 0.014; }
          const ux = dx / d, uy = dy / d, push = minD - d;
          if (i === 0) { b.x += ux * push; b.y += uy * push; }
          else {
            a.x -= (ux * push) / 2; a.y -= (uy * push) / 2;
            b.x += (ux * push) / 2; b.y += (uy * push) / 2;
          }
        }
      }
      nodes.forEach((node, i) => {
        if (i === 0) return;
        const p = pos.get(node.id), t = targets.get(node.id);
        p.x += (t.x - p.x) * 0.025;
        p.y += (t.y - p.y) * 0.025;
        p.x = clamp(p.x, node.r + 10, W - node.r - 10);
        p.y = clamp(p.y, node.r + 10, H - node.r - 10);
      });
    }
    return pos;
  }

  function renderGraph() {
    stopGraphFloat();
    const root = $('#view-graph');
    const s = selectedSignal();
    if (!s) { root.innerHTML = statePage(state.status === 'empty' ? 'empty' : 'error'); bindStateActions(root); return; }
    const meta = state.data.meta;
    const stats = snapshotStats();
    const counts = domainCounts();
    const filterBtns = [`<button type="button" class="chip-btn" data-graph-filter="all" aria-pressed="${state.graphFilter === 'all'}">全部 <span class="chip-count">${state.signals.length}</span></button>`]
      .concat(DOMAIN_KEYS.map((k) => {
        const d = state.data.domains[k];
        return `<button type="button" class="chip-btn domain-${k}" data-graph-filter="${k}" aria-pressed="${state.graphFilter === k}"><span class="chip-dot"></span>${esc(d.label)} <span class="chip-count">${counts[k]}</span></button>`;
      })).join('');

    root.innerHTML = `
      ${pageHead({
        title: '信号关系图谱',
        right: statsBlock([
          { value: pad2(stats.signals), label: '信号节点' },
          { value: pad2(stats.edges), label: '关联路径' },
          { value: pad2(degreeOf(s.id)), label: '当前选中关联', accent: true }
        ])
      })}
      <div class="graph-layout">
        <section class="panel graph-panel" id="graph-panel" aria-label="信号关系网络">
          <div class="graph-toolbar">
            <div class="graph-toolbar-title">
              <h2>关联网络</h2>
              <span class="snapshot-chip">${esc(meta.snapshotLabel)}</span>
            </div>
            <div class="graph-filter" role="group" aria-label="按领域筛选图谱">${filterBtns}</div>
          </div>
          <div class="graph-stage domain-${s.domain}" id="graph-stage" aria-label="关系图谱画布">
            <svg class="graph-links" id="graph-links" aria-hidden="true"></svg>
            <div class="graph-labels" id="graph-labels" aria-hidden="true"></div>
            <div class="graph-nodes" id="graph-nodes"></div>
          </div>
          <div class="graph-mobile-picker" id="graph-mobile-picker" role="group" aria-label="选择要聚焦的信号"></div>
          <div class="graph-foot">
            <div class="graph-legend">
              <span>节点越大，权重越高</span>
              <span class="line-legend" aria-label="连线宽度分 3 档：细为强度 1，中为强度 2，粗为强度 3">关联强度 <span class="line-sample s1"></span>1 <span class="line-sample s2"></span>2 <span class="line-sample s3"></span>3</span>
              <span class="graph-legend-note">连线标签是规则推断的关联机制：3 = 直接传导/攻防，2 = 政策或产业传导、产业链上下游/供货/竞争、取向对照，1 = 同题延伸；没有可说明的机制就不连边</span>
            </div>
          </div>
        </section>
        <aside class="panel graph-detail" id="graph-detail" aria-label="当前选中信号详情">
          ${renderGraphDetail(s)}
        </aside>
      </div>`;

    bindGraph(root);
    layoutGraph();
  }

  /* ------------------------------------------------------------------------
     EVENT THREADS VIEW (05 · 事件线)
     独立视图：时间梯度（7 / 14 / 30 天）内成链的事件按持续强度排序，
     只有一条证据的未成链线索默认折叠。
     ------------------------------------------------------------------------ */

  function renderThreads() {
    stopGraphFloat();
    const root = $('#view-threads');
    if (!state.signals.length) { root.innerHTML = statePage(state.status === 'empty' ? 'empty' : 'error'); bindStateActions(root); return; }
    const meta = state.data.meta;
    const win = THREAD_WINDOWS.includes(state.threadWindow) ? state.threadWindow : 7;
    const inWindow = threadsInWindow(win);
    const chains = sortByStrength(inWindow.filter((t) => (t.evidenceCount || 1) > 1));
    const singles = inWindow.filter((t) => (t.evidenceCount || 1) <= 1)
      .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)) || ((b.items?.[0]?.weight) || 0) - ((a.items?.[0]?.weight) || 0));
    const visible = state.threadShowSingles ? [...chains, ...singles] : chains;
    let selected = null;
    if (state.threadSelId) selected = visible.find((t) => t.items.some((it) => it.signalId === state.threadSelId)) || null;
    if (!selected && visible.length) selected = visible[0];
    state.threadSelId = selected ? selected.items[selected.items.length - 1].signalId : null;

    const totalEvidence = chains.reduce((n, t) => n + (t.evidenceCount || 0), 0);
    const winBtns = THREAD_WINDOWS.map((d) => {
      const n = threadsInWindow(d).filter((t) => (t.evidenceCount || 1) > 1).length;
      return `<button type="button" class="chip-btn" data-thread-window="${d}" aria-pressed="${win === d}">近 ${d} 天 <span class="chip-count">${n}</span></button>`;
    }).join('');
    const stageLegend = `<span class="tl-legend">阶段 <span class="tl-stage stage-proposed">提出/酝酿</span><span class="tl-stage stage-adopted">通过/签署</span><span class="tl-stage stage-effective">生效/实施</span><span class="tl-stage stage-ended">中止/废止</span><span class="tl-stage stage-followup">后续进展</span></span>`;

    let boardHtml;
    if (chains.length) {
      boardHtml = threadBoardHtml(chains);
    } else if (singles.length) {
      boardHtml = `<div class="thread-empty is-compact">
        <h3 class="thread-empty-title">近 ${win} 天内还没有成链事件</h3>
        <p class="thread-empty-text">窗口内有 ${singles.length} 条单日线索（每条只有 1 条证据），已折叠在下方；也可以把时间梯度放宽到近 14 / 30 天看看。</p>
      </div>`;
    } else {
      boardHtml = `<div class="thread-empty">
        <span class="state-icon">${ICONS.empty}</span>
        <h3 class="thread-empty-title">近 ${win} 天内还没有可追踪的事件线</h3>
        <p class="thread-empty-text">事件线只在「同一机构 / 公司 / 具名政策 + 同一具体议题」被多天报道时生成；把时间梯度放宽到近 14 / 30 天，或等归档积累几天再看。</p>
      </div>`;
    }

    const singlesHtml = `
      <div class="thread-singles">
        <button type="button" class="singles-toggle" data-thread-toggle-singles aria-expanded="${state.threadShowSingles}" aria-controls="singles-list">
          <span class="singles-toggle-label">未成链线索 <span class="chip-count">${singles.length}</span></span>
          <span class="singles-toggle-hint">${singles.length ? (state.threadShowSingles ? '点击收起' : '窗口内只有一条证据 · 默认折叠，点击展开') : '窗口内没有单日线索'}</span>
          <span class="singles-toggle-icon${state.threadShowSingles ? ' is-open' : ''}" aria-hidden="true">${ICONS.chevronRight}</span>
        </button>
        ${state.threadShowSingles && singles.length ? `<div class="singles-list" id="singles-list">${singles.map(singleItemHtml).join('')}</div>` : ''}
      </div>`;

    root.innerHTML = `
      ${pageHead({
        eyebrow: `EVENT THREADS / 事件线 / 时间梯度 ${win} 天`,
        title: '事件线',
        subtitle: '把同一主体或同一具名政策的多天报道串成证据链：窗口内成链的事件按「持续天数 → 证据条数 → 最近更新」排序；只有一条证据的未成链线索默认折叠。',
        right: statsBlock([
          { value: pad2(chains.length), label: '成链事件', accent: true },
          { value: pad2(totalEvidence), label: '链上证据' },
          { value: pad2(singles.length), label: '折叠线索' }
        ])
      })}
      <div class="threads-layout">
        <div class="threads-main">
          <section class="panel threads-board-panel" aria-label="事件链">
            <div class="graph-toolbar">
              <div class="graph-toolbar-title">
                <h2>事件链</h2>
                <span class="snapshot-chip">${esc(meta.snapshotLabel)}</span>
              </div>
              <div class="thread-window" role="group" aria-label="时间梯度">${winBtns}</div>
            </div>
            <p class="threads-hint">排序：持续天数（有证据的不同日期数）→ 证据条数 → 最近更新；每条泳道从左到右按日期串起证据，点击标题可聚焦。</p>
            ${boardHtml}
            ${singlesHtml}
          </section>
          <div class="graph-foot threads-foot">
            <div class="graph-legend">
              <span>每条泳道是一条事件线：同一主体 / 同一具名政策在同一具体议题上的多天报道，按日期串起来</span>
              ${stageLegend}
              <span class="graph-legend-note">只记录可核实的事实：首次 / 最近出现、覆盖天数、证据条数，以及原文出现明确字眼时的阶段标签；「持续强度」= 覆盖天数 → 证据条数 → 最近更新，不做因果推断，也不是「影响力指数」。</span>
            </div>
          </div>
        </div>
        <aside class="panel thread-detail" id="thread-detail" aria-label="选中事件线详情">
          ${selected ? renderThreadDetailPanel(selected) : renderThreadDetailEmpty(win)}
        </aside>
      </div>`;

    bindThreads(root);
  }

  function renderThreadDetailEmpty(win) {
    return `<div class="detail-head"><span>EVENT THREAD / 事件线</span><span>0 条</span></div>
      <p class="detail-summary">近 ${win} 天内还没有可查看的事件线。把时间梯度放宽到近 14 / 30 天，或展开下方的未成链线索。</p>`;
  }

  function threadBoardHtml(list) {
    const selId = state.threadSelId;
    const lanes = list.map((th, i) => {
      const active = th.items.some((it) => it.signalId === selId);
      const steps = th.items.map((it, idx) => {
        const sel = it.signalId === selId;
        const last = idx === th.items.length - 1;
        return `<li class="chain-step">
          <button type="button" class="chain-node domain-${esc(it.domain)}${sel ? ' is-selected' : ''}${last ? ' is-latest' : ''}" data-thread-node="${esc(it.signalId)}" aria-pressed="${sel}" aria-label="${esc(it.title)}，${esc(it.date)}，${esc(it.stageLabel || '')}，权重 ${it.weight}">
            <span class="chain-date">${esc(String(it.date || '').slice(5))}</span>
            <span class="chain-title">${esc(it.shortTitle || '')}</span>
            <span class="chain-meta"><span class="chain-weight">${it.weight}</span><span class="tl-stage ${stageClass(it.stage)}">${esc(it.stageLabel || '')}</span></span>
          </button>
        </li>`;
      }).join('');
      return `<article class="thread-lane${active ? ' is-active' : ''}" data-thread-id="${esc(th.id)}" role="listitem">
        <header class="thread-lane-head">
          <span class="lane-rank" title="持续强度排名">${pad2(i + 1)}</span>
          <button type="button" class="lane-title-btn" data-thread-focus="${esc(th.id)}" aria-label="聚焦事件线：${esc(th.title)}">${esc(th.title)}</button>
          <span class="thread-stage ${stageClass(th.stage)}">${esc(th.stageLabel || '')}</span>
          <span class="thread-lane-meta">${esc(strengthText(th))}</span>
        </header>
        <ol class="thread-chain">${steps}</ol>
      </article>`;
    }).join('');
    return `<div class="thread-board" id="thread-board" role="list" aria-label="按持续强度排序的事件链">${lanes}</div>`;
  }

  function singleItemHtml(th) {
    const it = th.items[0];
    const sel = it.signalId === state.threadSelId;
    return `<button type="button" class="single-item domain-${esc(it.domain)}${sel ? ' is-selected' : ''}" data-thread-node="${esc(it.signalId)}" aria-pressed="${sel}" aria-label="${esc(th.title)}，${esc(it.date)}，${esc(th.stageLabel || '')}，未成链">
      <span class="single-date">${esc(String(it.date || '').slice(5))}</span>
      <span class="single-title">${esc(th.title)}</span>
      <span class="tl-stage ${stageClass(th.stage)}">${esc(th.stageLabel || '')}</span>
      <span class="single-weight">${it.weight}</span>
    </button>`;
  }

  function renderThreadDetailPanel(th) {
    const isChain = (th.evidenceCount || 1) > 1;
    const cards = th.items.map((it) => {
      const sig = threadSignal(it.signalId);
      const url = sig?.source?.url || '';
      const isCur = it.signalId === state.threadSelId;
      return `<li class="te-card domain-${esc(it.domain)}${isCur ? ' is-current' : ''}">
        <div class="te-top">
          <span class="te-date">${esc(it.date)}</span>
          <span class="tl-stage ${stageClass(it.stage)}">${esc(it.stageLabel || '')}</span>
          <span class="te-weight">权重 ${it.weight}</span>
        </div>
        <h3 class="te-title">${esc(it.title)}</h3>
        ${sig?.summary ? `<p class="te-summary">${esc(sig.summary)}</p>` : ''}
        <div class="te-foot">
          <span class="te-source">${esc(sig?.source?.name || '来源待补充')}${sig?.source?.region ? ` · ${esc(sig.source.region)}` : ''}</span>
          ${/^https?:\/\//i.test(url) ? `<a class="te-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开原文 ${ICONS.external}</a>` : ''}
          <button type="button" class="te-archive" data-action="open-history-day" data-id="${esc(it.date)}">查看当天归档</button>
        </div>
      </li>`;
    }).join('');
    return `
      <div class="detail-head"><span>EVENT THREAD / 事件线</span><span>${isChain ? `证据 ${th.evidenceCount} 条 · 覆盖 ${th.coverageDays} 天` : '单日线索 · 未成链'}</span></div>
      <div class="thread-detail-head">
        <h2 class="thread-detail-title">${esc(th.title)}</h2>
        <span class="thread-stage ${stageClass(th.stage)}">${esc(th.stageLabel || '')}</span>
      </div>
      <div class="thread-facts">
        <span><i>首次</i>${esc(String(th.firstSeen || '').slice(5))}</span>
        <span><i>最近</i>${esc(String(th.lastSeen || '').slice(5))}</span>
        <span><i>覆盖</i>${th.coverageDays || 1} 天</span>
        <span><i>证据</i>${th.evidenceCount || 1} 条</span>
      </div>
      ${isChain ? `<div class="thread-strength"><span>持续强度</span><b>${th.coverageDays || 1} 天 / ${th.evidenceCount || 1} 条</b><span class="thread-strength-note">排序：覆盖天数 → 证据条数 → 最近更新</span></div>` : ''}
      <ol class="te-list">${cards}</ol>
      <p class="thread-note">按「同一主体 / 同一具名政策 + 同一具体议题」在 30 天内自动归并；阶段标签仅在原文出现明确字眼时标注，不代表已证实的影响。</p>`;
  }

  function bindThreads(root) {
    const wrap = $('.threads-layout', root);
    if (!wrap) return;
    wrap.addEventListener('click', (e) => {
      const winBtn = e.target.closest('[data-thread-window]');
      if (winBtn) {
        const d = Number(winBtn.dataset.threadWindow);
        if (!THREAD_WINDOWS.includes(d)) return;
        state.threadWindow = d;
        renderThreads();
        announce(`时间梯度切换为近 ${d} 天`);
        return;
      }
      const toggle = e.target.closest('[data-thread-toggle-singles]');
      if (toggle) {
        state.threadShowSingles = !state.threadShowSingles;
        renderThreads();
        requestAnimationFrame(() => {
          const again = $('[data-thread-toggle-singles]', root);
          if (again) again.focus({ preventScroll: true });
        });
        return;
      }
      const focusBtn = e.target.closest('[data-thread-focus]');
      if (focusBtn) {
        const th = state.threads.find((t) => t.id === focusBtn.dataset.threadFocus);
        if (th) {
          state.threadSelId = th.items[th.items.length - 1].signalId;
          renderThreads();
        }
        return;
      }
      const node = e.target.closest('[data-thread-node]');
      if (node) {
        state.threadSelId = node.dataset.threadNode;
        renderThreads();
        requestAnimationFrame(() => {
          const again = root.querySelector(`[data-thread-node="${CSS.escape(state.threadSelId)}"]`);
          if (again) again.focus({ preventScroll: true });
        });
        return;
      }
      const act = e.target.closest('[data-action]');
      if (act) handleAction(act.dataset.action, act.dataset.id);
    });
  }

  function renderGraphDetail(s) {
    const d = domainOf(s);
    const verified = s.source?.verified;
    const url = s.source?.url || '待补充';
    const linkHtml = /^https?:\/\//i.test(url)
      ? `<a class="meta-val is-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)}">打开原文 ${ICONS.external}</a>`
      : `<span class="meta-val is-warn">${esc(url)}</span>`;
    return `
      <div class="detail-head"><span>SELECTED SIGNAL / 已选节点</span><span>${degreeOf(s.id)} 条路径</span></div>
      <div class="selected-top">
        <span class="tag-row"><span class="tag">${esc(d.label)} · ${esc(d.en)}</span>${followUpBadge(s)}</span>
        ${weightInline(s.weight)}
      </div>
      <h2 class="detail-title">${esc(s.title)}</h2>
      <p class="detail-summary">${esc(s.summary)}</p>
      <div class="meta-list" style="padding:0;border-top:0;border-bottom:0">
        <div class="meta-row"><span class="meta-key">地点</span><span class="meta-val">${esc(s.location.name)} · ${esc(s.location.region)}（${s.location.lat.toFixed(2)}°, ${s.location.lon.toFixed(2)}°）</span></div>
        <div class="meta-row"><span class="meta-key">发布时间</span><span class="meta-val">${esc(formatUTC8(s.publishedAt))} (UTC+8)</span></div>
        <div class="meta-row"><span class="meta-key">来源</span><span class="meta-val ${verified ? '' : 'is-warn'}">${esc(sourceLabel(s))} · ${verifyLabel(s)}</span></div>
        <div class="meta-row"><span class="meta-key">原文链接</span>${linkHtml}</div>
      </div>
      ${threadOfSignal(s.id) && threadOfSignal(s.id).evidenceCount > 1 ? renderThreadSection(threadOfSignal(s.id), s.id, { link: true }) : ''}
      <div class="detail-section">
        <div class="detail-section-head"><h3>直接关联</h3><span>${degreeOf(s.id)} 条 · 规则推断的机制（3 强 / 2 中 / 1 弱）</span></div>
        ${relatedRows(s, 'buttons')}
      </div>
      <div class="detail-section">
        <div class="detail-section-head"><h3>权重构成</h3><span>综合 ${s.weight} / 100</span></div>
        ${factorList(s)}
        ${rubricDetails()}
      </div>
      <div class="detail-actions">
        <button type="button" class="btn btn-primary" data-action="open-brief" data-id="${esc(s.id)}">查看完整简报 ${ICONS.arrowRight}</button>
        <button type="button" class="btn btn-secondary" data-action="open-detail" data-id="${esc(s.id)}">查看详情</button>
      </div>`;
  }

  function bindGraph(root) {
    const panel = $('#graph-panel', root);
    if (panel) {
      panel.addEventListener('click', (e) => {
        const node = e.target.closest('[data-node-id]');
        if (node) {
          const id = node.dataset.nodeId;
          const keyboard = e.detail === 0;
          selectSignal(id, { focusSelector: keyboard ? `[data-node-id="${CSS.escape(id)}"]` : null });
          return;
        }
        const picker = e.target.closest('[data-picker-id]');
        if (picker) {
          const id = picker.dataset.pickerId;
          const keyboard = e.detail === 0;
          selectSignal(id, { focusSelector: keyboard ? `[data-picker-id="${CSS.escape(id)}"]` : null });
          return;
        }
        const filter = e.target.closest('[data-graph-filter]');
        if (filter) setGraphFilter(filter.dataset.graphFilter);
      });
    }
    const detail = $('#graph-detail', root);
    if (detail) {
      detail.addEventListener('click', (e) => {
        const rel = e.target.closest('[data-select-id]');
        if (rel) { selectSignal(rel.dataset.selectId); return; }
        const act = e.target.closest('[data-action]');
        if (act) handleAction(act.dataset.action, act.dataset.id);
      });
    }
  }

  function setGraphFilter(key) {
    if (key !== 'all' && !DOMAIN_KEYS.includes(key)) return;
    state.graphFilter = key;
    const sel = selectedSignal();
    if (key !== 'all' && sel && sel.domain !== key) {
      const next = state.signals.find((x) => x.domain === key);
      if (next) { state.selectedId = next.id; persistSelected(); }
    }
    renderGraph();
  }

  /* ------------------------------------------------------------------------
     GRAPH FLOAT & BREATHING
     The selected node and its highlighted direct neighbours drift slowly around
     their own base positions and breathe (scale + halo pulse); dimmed / filtered
     nodes stay still. Edges and edge labels follow the moving endpoints, and a
     soft separation pass keeps every node clear of the others.
     ------------------------------------------------------------------------ */

  const GRAPH_FLOAT = {
    DRIFT: 0.075,          // drift radius as a share of the node radius
    DRIFT_MIN: 3.2,
    DRIFT_MAX: 7.6,
    SELECTED_BOOST: 1.18,
    BREATH_SELECTED: 0.034,
    BREATH_NEIGHBOR: 0.022,
    BREATH_PERIOD: 4.8,    // seconds, matches the CSS halo keyframes
    GAP: 6                 // minimum clearance (px) kept between moving nodes
  };

  const graphFloat = {
    raf: 0, nodes: [], edges: [], labels: [], statics: [], clock: 0, last: 0, W: 0, H: 0
  };

  function hashUnit(text, salt = 0) {
    let h = 2166136261 ^ salt;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 13;
    h = Math.imul(h, 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function stopGraphFloat() {
    if (graphFloat.raf) cancelAnimationFrame(graphFloat.raf);
    graphFloat.raf = 0;
    graphFloat.nodes.forEach((n) => {
      n.el.style.removeProperty('--fx');
      n.el.style.removeProperty('--fy');
      n.el.style.removeProperty('--fs');
      n.el.style.removeProperty('--bdelay');
    });
    graphFloat.nodes = [];
    graphFloat.edges = [];
    graphFloat.labels = [];
    graphFloat.statics = [];
    graphFloat.clock = 0;
    graphFloat.last = 0;
  }

  function startGraphFloat(stage, positions) {
    stopGraphFloat();
    if (!stage || !positions || !positions.size) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H) return;
    const nodeEls = $$('.graph-node', stage);
    const activeEls = nodeEls.filter((el) => el.classList.contains('is-selected')
      || (el.classList.contains('is-neighbor') && !el.classList.contains('is-filtered')));
    if (!activeEls.length) return;
    const activeIds = new Set(activeEls.map((el) => el.dataset.nodeId));
    const statics = [];
    nodeEls.forEach((el) => {
      const id = el.dataset.nodeId;
      const p = positions.get(id);
      if (p && !activeIds.has(id)) statics.push({ x: p.x, y: p.y, r: p.r });
    });
    const clockRate = (Math.PI * 2) / GRAPH_FLOAT.BREATH_PERIOD;
    const TWO_PI = Math.PI * 2;
    const nodes = activeEls.map((el) => {
      const id = el.dataset.nodeId;
      const p = positions.get(id);
      const selected = el.classList.contains('is-selected');
      const u = (salt) => hashUnit(id, salt);
      const amp = clamp(p.r * GRAPH_FLOAT.DRIFT, GRAPH_FLOAT.DRIFT_MIN, GRAPH_FLOAT.DRIFT_MAX)
        * (selected ? GRAPH_FLOAT.SELECTED_BOOST : 0.92);
      const bPhase = u(11) * TWO_PI;
      el.style.setProperty('--bdelay', `${(-(bPhase / clockRate)).toFixed(2)}s`);
      return {
        el, id, cx: p.x, cy: p.y, x: p.x, y: p.y, r: p.r, selected, amp, bPhase,
        // slow counter-phased orbits: ~19–30s primary cycle, ~10–15s secondary
        wx1: 0.21 + u(1) * 0.09, wy1: 0.25 + u(2) * 0.1,
        wx2: 0.42 + u(3) * 0.13, wy2: 0.4 + u(4) * 0.13,
        px1: u(5) * TWO_PI, py1: u(6) * TWO_PI,
        px2: u(7) * TWO_PI, py2: u(8) * TWO_PI,
        bAmp: selected ? GRAPH_FLOAT.BREATH_SELECTED : GRAPH_FLOAT.BREATH_NEIGHBOR * (0.85 + u(9) * 0.3)
      };
    });
    const edges = $$('#graph-links line.is-active', stage).map((line) => ({
      line, a: line.dataset.a, b: line.dataset.b
    }));
    const labels = $$('#graph-labels .edge-label', stage).map((el) => ({
      el, a: el.dataset.a, b: el.dataset.b
    }));
    graphFloat.nodes = nodes;
    graphFloat.edges = edges;
    graphFloat.labels = labels;
    graphFloat.statics = statics;
    graphFloat.W = W;
    graphFloat.H = H;
    graphFloat.clock = 0;
    graphFloat.last = 0;
    const byId = new Map(nodes.map((n) => [n.id, n]));

    const step = (now) => {
      graphFloat.raf = 0;
      if (!nodes.length) return;
      // Integrate a clamped clock so a background tab or long GC never causes a jump.
      const dt = graphFloat.last ? clamp((now - graphFloat.last) / 1000, 0, 0.05) : 0;
      graphFloat.last = now;
      graphFloat.clock += dt;
      const t = graphFloat.clock;
      nodes.forEach((n) => {
        const nx = 0.64 * Math.sin(n.wx1 * t + n.px1) + 0.36 * Math.sin(n.wx2 * t + n.px2);
        const ny = 0.64 * Math.cos(n.wy1 * t + n.py1) + 0.36 * Math.sin(n.wy2 * t + n.py2);
        n.x = n.cx + nx * n.amp;
        n.y = n.cy + ny * n.amp;
      });
      // Soft separation: moving nodes keep clear of each other and of static nodes.
      for (let iter = 0; iter < 2; iter += 1) {
        for (let i = 0; i < nodes.length; i += 1) {
          const a = nodes[i];
          for (let k = i + 1; k < nodes.length; k += 1) {
            const b = nodes[k];
            let dx = b.x - a.x, dy = b.y - a.y;
            let d = Math.hypot(dx, dy);
            const minD = a.r + b.r + GRAPH_FLOAT.GAP;
            if (d >= minD) continue;
            if (!d) { dx = 0.01; dy = 0.01; d = 0.014; }
            const push = (minD - d) / 2;
            a.x -= (dx / d) * push; a.y -= (dy / d) * push;
            b.x += (dx / d) * push; b.y += (dy / d) * push;
          }
          for (const st of statics) {
            let dx = a.x - st.x, dy = a.y - st.y;
            let d = Math.hypot(dx, dy);
            const minD = a.r + st.r + GRAPH_FLOAT.GAP;
            if (d >= minD) continue;
            if (!d) { dx = 0.01; dy = 0.01; d = 0.014; }
            const push = minD - d;
            a.x += (dx / d) * push; a.y += (dy / d) * push;
          }
          a.x = clamp(a.x, a.r + 3, graphFloat.W - a.r - 3);
          a.y = clamp(a.y, a.r + 3, graphFloat.H - a.r - 3);
        }
      }
      nodes.forEach((n) => {
        n.el.style.setProperty('--fx', `${(n.x - n.cx).toFixed(2)}px`);
        n.el.style.setProperty('--fy', `${(n.y - n.cy).toFixed(2)}px`);
        n.el.style.setProperty('--fs', (1 + n.bAmp * Math.sin(clockRate * t + n.bPhase)).toFixed(4));
      });
      edges.forEach((e) => {
        const a = byId.get(e.a), b = byId.get(e.b);
        if (!a || !b) return;
        e.line.setAttribute('x1', a.x.toFixed(1));
        e.line.setAttribute('y1', a.y.toFixed(1));
        e.line.setAttribute('x2', b.x.toFixed(1));
        e.line.setAttribute('y2', b.y.toFixed(1));
      });
      labels.forEach((l) => {
        const a = byId.get(l.a), b = byId.get(l.b);
        if (!a || !b) return;
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const lx = (a.x + b.x) / 2 + (-dy / len) * 9;
        const ly = (a.y + b.y) / 2 + (dx / len) * 9;
        l.el.style.left = `${lx.toFixed(1)}px`;
        l.el.style.top = `${ly.toFixed(1)}px`;
      });
      graphFloat.raf = requestAnimationFrame(step);
    };
    graphFloat.raf = requestAnimationFrame(step);
  }

  function layoutGraph() {
    if (state.view !== 'graph' || state.status !== 'ready') return;
    stopGraphFloat();
    const stage = $('#graph-stage');
    const svg = $('#graph-links');
    const nodesWrap = $('#graph-nodes');
    const labelsWrap = $('#graph-labels');
    const pickerWrap = $('#graph-mobile-picker');
    if (!stage || !svg || !nodesWrap || !labelsWrap) return;
    const W = stage.clientWidth;
    if (!W) return;
    const s = selectedSignal();
    if (!s) return;
    const mobile = window.innerWidth <= 760;
    const selId = s.id;
    const positions = new Map();
    let H = 440;

    if (!mobile) {
      H = Math.round(W * (GRAPH.H / GRAPH.W));
      stage.style.height = `${H}px`;
      const scale = W / GRAPH.W;
      const base = graphLayoutBase();
      state.signals.forEach((sig) => {
        const p = base.get(sig.id);
        if (!p) return;
        positions.set(sig.id, { x: p.x * scale, y: p.y * scale, r: p.r * scale, tier: p.tier });
      });
    } else {
      H = 440;
      stage.style.height = `${H}px`;
      const centerR = W < 330 ? 60 : 68;
      const neighborR = W < 330 ? 36 : 40;
      const rx = Math.max(W * 0.34, centerR + neighborR + 6);
      const ry = 142;
      positions.set(selId, { x: W / 2, y: H / 2, r: centerR, tier: 'l' });
      const neighbors = relatedOf(selId).map((r) => r.signal.id);
      const n = neighbors.length;
      neighbors.forEach((id, i) => {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, n);
        let x = W / 2 + Math.cos(angle) * rx;
        let y = H / 2 + Math.sin(angle) * ry;
        x = clamp(x, neighborR + 5, W - neighborR - 5);
        y = clamp(y, neighborR + 5, H - neighborR - 5);
        positions.set(id, { x, y, r: neighborR, tier: 's' });
      });
    }

    stage.style.setProperty('--edge-accent', 'var(--dom)');
    stage.classList.remove(...DOMAIN_KEYS.map((k) => `domain-${k}`));
    stage.classList.add(`domain-${s.domain}`);

    const visible = new Set(positions.keys());
    const filter = state.graphFilter;
    const edgeOpacity = { 1: 0.62, 2: 0.78, 3: 0.92 };

    // Edges
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    let edgeHtml = '';
    let labelHtml = '';
    state.edges.forEach((e) => {
      if (!visible.has(e.a) || !visible.has(e.b)) return;
      const A = positions.get(e.a), B = positions.get(e.b);
      const incident = e.a === selId || e.b === selId;
      const filtered = filter !== 'all' && (state.byId.get(e.a).domain !== filter || state.byId.get(e.b).domain !== filter);
      let cls = `edge s${e.strength}`;
      if (filtered) cls += ' is-filtered';
      else if (incident) cls += ' is-active';
      else cls += ' is-dim';
      const style = incident ? `style="--edge-opacity:${edgeOpacity[e.strength] || 0.62}"` : '';
      edgeHtml += `<line class="${cls}" data-a="${esc(e.a)}" data-b="${esc(e.b)}" x1="${A.x.toFixed(1)}" y1="${A.y.toFixed(1)}" x2="${B.x.toFixed(1)}" y2="${B.y.toFixed(1)}" ${style}></line>`;
      if (incident && !filtered && !mobile) {
        // Labels on desktop only: at the midpoint, nudged slightly off the line.
        const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
        const dx = B.x - A.x, dy = B.y - A.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const lx = mx + nx * 9, ly = my + ny * 9;
        labelHtml += `<span class="edge-label" data-a="${esc(e.a)}" data-b="${esc(e.b)}" style="left:${lx.toFixed(1)}px;top:${ly.toFixed(1)}px">${esc(e.label)}</span>`;
      }
    });
    svg.innerHTML = edgeHtml;
    labelsWrap.innerHTML = labelHtml;

    // Nodes
    let nodeHtml = '';
    state.signals.forEach((sig) => {
      const p = positions.get(sig.id);
      if (!p) return;
      const isSel = sig.id === selId;
      const neighbor = !isSel && isNeighbor(selId, sig.id);
      const filtered = filter !== 'all' && sig.domain !== filter;
      let cls = `graph-node domain-${sig.domain} tier-${p.tier}`;
      if (isSel) cls += ' is-selected';
      else if (filtered) cls += ' is-filtered';
      else if (!neighbor && !mobile) cls += ' is-dim';
      if (neighbor) cls += ' is-neighbor';
      const size = Math.round(p.r * 2);
      nodeHtml += `<button type="button" class="${cls}" data-node-id="${esc(sig.id)}" aria-pressed="${isSel}" aria-label="${esc(sig.title)}，${esc(domainOf(sig).label)}，权重 ${sig.weight}${isSel ? '，已选中' : '，点击聚焦直接关联'}" style="left:${p.x.toFixed(1)}px;top:${p.y.toFixed(1)}px;width:${size}px;height:${size}px"><span class="graph-node-visual"><span class="node-weight">${sig.weight}</span><span class="node-title">${esc(sig.shortTitle)}</span></span></button>`;
    });
    nodesWrap.innerHTML = nodeHtml;

    // Mobile picker (all signals)
    if (pickerWrap) {
      pickerWrap.innerHTML = state.signals.map((sig) => {
        const isSel = sig.id === selId;
        return `<button type="button" class="picker-chip domain-${sig.domain}" data-picker-id="${esc(sig.id)}" aria-pressed="${isSel}"><span class="chip-dot"></span>${esc(sig.shortTitle)} <span class="picker-weight">${sig.weight}</span></button>`;
      }).join('');
    }

    startGraphFloat(stage, positions);
  }

  /* ------------------------------------------------------------------------
     HISTORY VIEW (04 · 历史讯息)
     ------------------------------------------------------------------------ */

  function todayKeyUTC8() { return dateKeyUTC8(new Date()); }

  function weekdayCN(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][wd];
  }

  // Archived days from history.json + the live snapshot (marked as current) merged by date.
  function historyDays() {
    const map = new Map();
    (state.history?.days || []).forEach((day) => {
      if (!day || !day.date) return;
      map.set(day.date, { ...day, signals: [...(day.signals || [])].sort((a, b) => (b.weight || 0) - (a.weight || 0)) });
    });
    const meta = state.data?.meta;
    if (meta?.snapshot && state.signals.length) {
      const date = dateKeyUTC8(meta.snapshot);
      if (date) map.set(date, { date, snapshot: meta.snapshot, snapshotLabel: meta.snapshotLabel, current: true, signals: state.signals });
    }
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }

  function renderHistoryCard(sig, index) {
    const d = state.data.domains[sig.domain] || { label: sig.domain, en: '' };
    const url = sig.source?.url || '';
    const link = /^https?:\/\//i.test(url)
      ? `<a class="hc-source" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="打开原文：${esc(sig.source?.articleTitle || sig.title)}">${esc(sourceLabel(sig))} ${ICONS.external}</a>`
      : `<span class="hc-source">${esc(sourceLabel(sig))}</span>`;
    const loc = sig.location ? `${sig.location.name} · ${sig.location.region}` : '';
    const related = Array.isArray(sig.related) ? sig.related.length : 0;
    return `<article class="history-card domain-${esc(sig.domain)}" aria-label="${esc(sig.title)}">
      <div class="hc-top">
        <span class="tag">${esc(d.label)} · ${esc(d.en || '')}</span>${followUpBadge(sig)}
        <span class="hc-index">${pad2(index + 1)}</span>
        <span class="hc-weight">权重 <strong>${sig.weight}</strong></span>
      </div>
      <h3 class="hc-title">${esc(sig.title)}</h3>
      <p class="hc-summary">${esc(sig.summary)}</p>
      <div class="hc-foot">
        <span class="hc-meta">${esc(sig.time || '')} · ${esc(loc)} · 关联 ${related} 条</span>
        ${link}
      </div>
    </article>`;
  }

  function renderHistory() {
    stopGraphFloat();
    const root = $('#view-history');
    const s = selectedSignal();
    if (!s) { root.innerHTML = statePage(state.status === 'empty' ? 'empty' : 'error'); bindStateActions(root); return; }
    const meta = state.data.meta;
    const days = historyDays();
    const dayMap = new Map(days.map((d) => [d.date, d]));
    const latest = days[0] || null;
    if (!state.historyDate || !/^\d{4}-\d{2}-\d{2}$/.test(state.historyDate)) state.historyDate = latest ? latest.date : null;
    const today = todayKeyUTC8();
    const latestMonth = latest ? latest.date.slice(0, 7) : today.slice(0, 7);
    const defaultMonth = latestMonth;
    if (!state.historyMonth || !/^\d{4}-\d{2}$/.test(state.historyMonth)) state.historyMonth = defaultMonth;
    const [cy, cm] = state.historyMonth.split('-').map(Number);
    const maxMonth = today.slice(0, 7);
    const selectedDay = state.historyDate ? dayMap.get(state.historyDate) : null;
    const totalSignals = days.reduce((n, d) => n + d.signals.length, 0);

    // Calendar grid (Monday first)
    const firstDow = (new Date(Date.UTC(cy, cm - 1, 1)).getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < firstDow; i += 1) cells.push('<span class="cal-day is-blank" aria-hidden="true"></span>');
    for (let d = 1; d <= daysInMonth; d += 1) {
      const date = `${cy}-${pad2(cm)}-${pad2(d)}`;
      const info = dayMap.get(date);
      const future = date > today;
      const isToday = date === today;
      const selected = date === state.historyDate;
      const doms = info ? [...new Set(info.signals.map((x) => x.domain))] : [];
      const aria = `${cy}年${cm}月${d}日，${info ? `${info.signals.length} 条历史快讯` : '暂无快讯'}${isToday ? '，今天' : ''}`;
      cells.push(`<button type="button" class="cal-day${info ? ' has-data' : ''}${selected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}${future ? ' is-future' : ''}" data-history-date="${date}" ${future ? 'disabled' : ''} aria-pressed="${selected}" aria-label="${esc(aria)}" title="${esc(aria)}">
        <span class="cal-day-num">${d}</span>
        ${info ? `<span class="cal-day-count">${info.signals.length}</span><span class="cal-day-dots">${doms.map((k) => `<i class="domain-${esc(k)}"></i>`).join('')}</span>` : ''}
      </button>`);
    }
    while (cells.length % 7) cells.push('<span class="cal-day is-blank" aria-hidden="true"></span>');

    let dayHtml = '';
    if (selectedDay) {
      const totalWeight = selectedDay.signals.reduce((n, x) => n + (x.weight || 0), 0);
      const edgeSet = new Set();
      selectedDay.signals.forEach((x) => (x.related || []).forEach((r) => edgeSet.add([x.id, r.id].sort().join('|'))));
      dayHtml = `
        <div class="history-day-head">
          <div class="history-day-title">
            <h2>${esc(selectedDay.date)} <span>${weekdayCN(selectedDay.date)}</span></h2>
            <div class="history-day-tags">
              ${selectedDay.current ? '<span class="history-badge is-current">当前快照</span>' : '<span class="history-badge">历史归档</span>'}
              <span class="history-day-meta">${selectedDay.signals.length} 条快讯 · 权重合计 ${totalWeight} · 关联 ${edgeSet.size} 条</span>
            </div>
          </div>
          <span class="history-day-snapshot">${esc(selectedDay.snapshotLabel || '')}</span>
        </div>
        <div class="history-grid">${selectedDay.signals.map((sig, i) => renderHistoryCard(sig, i)).join('')}</div>`;
    } else {
      dayHtml = `<section class="panel state-panel history-empty">
        <span class="state-icon">${ICONS.empty}</span>
        <h2 class="state-title">${state.historyDate ? `${esc(state.historyDate)} 暂无历史快讯` : '暂无历史讯息'}</h2>
        <p class="state-text">选择日历中带圆点的日期查看当天的历史资讯卡片；历史快讯每日 08:17 (UTC+8) 自动归档（此后约每 2 小时兜底补跑一次）。</p>
        ${latest ? `<div class="state-actions"><button type="button" class="btn btn-primary" data-history-latest>查看最近一天（${esc(latest.date)}）</button></div>` : ''}
      </section>`;
    }

    root.innerHTML = `
      ${pageHead({
        eyebrow: `ARCHIVE / 历史讯息 / ${meta.updateWindowLabel || '每日 08:17 (UTC+8)'}`,
        title: '历史讯息',
        subtitle: '每日 08:17 (UTC+8) 定时抓取新快照（此后约每 2 小时兜底补跑一次，当天已有快照则自动跳过），上一份快照自动归档；点击日历中的任意日期，下方即显示当天的历史资讯卡片。',
        right: statsBlock([
          { value: pad2(days.length), label: '归档天数', accent: true },
          { value: pad2(totalSignals), label: '累计快讯' },
          { value: '24h', label: '抓取周期' }
        ])
      })}
      <div class="history-layout">
        <section class="panel history-cal" aria-label="历史快讯日历">
          <div class="cal-head">
            <div class="cal-title">
              <h2>${cy} 年 ${pad2(cm)} 月</h2>
              <span class="snapshot-chip">${esc(meta.snapshotLabel || '')}</span>
            </div>
            <div class="cal-nav">
              ${state.historyMonth !== defaultMonth ? `<button type="button" class="btn btn-ghost btn-sm" data-history-latest>回到最近</button>` : ''}
              <button type="button" class="cal-arrow" data-history-month="prev" aria-label="上一个月">${ICONS.chevronLeft}</button>
              <button type="button" class="cal-arrow" data-history-month="next" aria-label="下一个月" ${state.historyMonth >= maxMonth ? 'disabled' : ''}>${ICONS.chevronRight}</button>
            </div>
          </div>
          <div class="cal-weekdays" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
          <div class="cal-grid">${cells.join('')}</div>
          <div class="cal-legend">
            ${DOMAIN_KEYS.map((k) => `<span class="cal-legend-item"><i class="domain-${k}"></i>${esc(state.data.domains[k].label)}</span>`).join('')}
            <span class="cal-legend-sep"></span>
            <span class="cal-legend-note">带圆点的日期有归档 · 每日 08:17 自动抓取</span>
          </div>
        </section>
        <section class="history-day" aria-live="polite">${dayHtml}</section>
      </div>
      ${renderHistoryThreads()}
      <footer class="history-foot">
        <span>历史快讯来自每日定时抓取，标题与摘要取自来源 RSS；来源链接均指向原始报道。</span>
        <span>已归档 ${days.length} 天 · 共 ${totalSignals} 条</span>
      </footer>`;

    bindHistory(root);
  }

  // 进行中的事件线：跨日「同一事件」的线索列表，点击跳到关系图谱的「近 14 天事件线」
  function renderHistoryThreads() {
    const all = threadsInWindow(14);
    const list = sortByStrength(all.filter((t) => (t.evidenceCount || 1) > 1));
    const singles = all.length - list.length;
    const items = list.map((th) => {
      const last = th.items[th.items.length - 1];
      return `<button type="button" class="thread-item" data-thread-jump="${esc(th.id)}" title="在事件线视图中查看这条事件线">
        <span class="thread-item-top"><strong>${esc(th.title)}</strong><span class="tl-stage ${stageClass(th.stage)}">${esc(th.stageLabel || '')}</span></span>
        <span class="thread-item-meta">${esc(threadFactsText(th))}</span>
        <span class="thread-item-latest">最新：${esc(last.shortTitle || '')}</span>
      </button>`;
    }).join('');
    const extra = singles ? `另有 ${singles} 条单日线索（尚未跨日）可在「05 事件线」展开查看。` : '';
    return `<section class="panel history-threads" aria-label="进行中的事件线">
      <div class="section-card-head">
        <h3>进行中的事件线</h3>
        <span>近 14 天 · 同一主体 + 同一具体议题 · 跨日 ${list.length} 条${singles ? ` · 单日 ${singles} 条` : ''}</span>
      </div>
      ${list.length ? `<div class="thread-list">${items}</div>` : `<p class="thread-empty-text">还没有跨日事件线：同一机构 / 公司在同一具体议题上被多天报道时才会生成。${extra}</p>`}
      <p class="thread-note">事件线只记录可核实的事实（首次 / 最近出现、覆盖天数、证据条数、原文明确出现的阶段字眼），不做因果推断；点击可跳到「05 事件线」查看整条链。${list.length && extra ? extra : ''}</p>
    </section>`;
  }

  function bindHistory(root) {
    const layout = $('.history-layout', root);
    if (!layout) return;
    layout.addEventListener('click', (e) => {
      const dayBtn = e.target.closest('[data-history-date]');
      if (dayBtn && !dayBtn.disabled) {
        state.historyDate = dayBtn.dataset.historyDate;
        state.historyMonth = state.historyDate.slice(0, 7);
        renderHistory();
        announce(`已切换到 ${state.historyDate} 的历史快讯`);
        requestAnimationFrame(() => {
          const again = root.querySelector(`[data-history-date="${CSS.escape(state.historyDate)}"]`);
          if (again) again.focus({ preventScroll: true });
        });
        return;
      }
      const nav = e.target.closest('[data-history-month]');
      if (nav) {
        const [y, m] = state.historyMonth.split('-').map(Number);
        const step = nav.dataset.historyMonth === 'next' ? 1 : -1;
        const target = new Date(Date.UTC(y, m - 1 + step, 1));
        state.historyMonth = `${target.getUTCFullYear()}-${pad2(target.getUTCMonth() + 1)}`;
        renderHistory();
        return;
      }
      if (e.target.closest('[data-history-latest]')) {
        const latest = historyDays()[0];
        if (latest) {
          state.historyDate = latest.date;
          state.historyMonth = latest.date.slice(0, 7);
          renderHistory();
        }
      }
    });
    const thPanel = $('.history-threads', root);
    if (thPanel) {
      thPanel.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-thread-jump]');
        if (!btn) return;
        handleAction('open-thread', btn.dataset.threadJump);
      });
    }
  }

  /* ------------------------------------------------------------------------
     BRIEF VIEW
     ------------------------------------------------------------------------ */

  function renderBrief() {
    const root = $('#view-brief');
    const s = selectedSignal();
    if (!s) { root.innerHTML = statePage(state.status === 'empty' ? 'empty' : 'error'); bindStateActions(root); return; }
    const meta = state.data.meta;
    const stats = snapshotStats();
    const counts = domainCounts();
    const filter = state.briefFilter;
    const isLight = state.briefTheme === 'light';
    const focus = state.signals[0];
    const list = state.signals.filter((x) => filter === 'all' || x.domain === filter);
    const showHero = filter === 'all' && focus;
    const cards = showHero ? list.filter((x) => x.id !== focus.id) : list;

    const filterBtns = [`<button type="button" class="chip-btn" data-brief-filter="all" aria-pressed="${filter === 'all'}">全部 <span class="chip-count">${state.signals.length}</span></button>`]
      .concat(DOMAIN_KEYS.map((k) => {
        const d = state.data.domains[k];
        return `<button type="button" class="chip-btn domain-${k}" data-brief-filter="${k}" aria-pressed="${filter === k}"><span class="chip-dot"></span>${esc(d.label)} <span class="chip-count">${counts[k]}</span></button>`;
      })).join('');

    let content = '';
    if (showHero) {
      content += renderBriefHero(focus);
      if (cards.length) content += `<div class="brief-grid">${cards.map((x) => renderBriefCard(x)).join('')}</div>`;
    } else if (cards.length) {
      content = `<div class="brief-grid">${cards.map((x) => renderBriefCard(x)).join('')}</div>`;
    } else {
      content = `<section class="panel state-panel">
        <span class="state-icon">${ICONS.empty}</span>
        <h2 class="state-title">该领域暂无信号</h2>
        <p class="state-text">当前筛选条件下没有可展示的简报卡片。切换分类或查看全部信号。</p>
        <div class="state-actions"><button type="button" class="btn btn-primary" data-brief-filter="all">查看全部 ${state.signals.length} 条</button></div>
      </section>`;
    }

    root.innerHTML = `
      ${pageHead({
        eyebrow: `DAILY INTELLIGENCE BRIEF / ISSUE 294 / ${meta.snapshotLabel}`,
        title: '今日情报简报',
        subtitle: '同一份 signals.json 驱动，按综合权重由高到低排列；焦点信号通栏展示，其余两列。领域色只用于色条与标签。',
        sample: false,
        right: `<div class="brief-actions">
          <button type="button" class="btn btn-secondary" data-action="toggle-theme" aria-pressed="${isLight}">${isLight ? ICONS.moon : ICONS.sun}${isLight ? '深色阅读' : '浅色阅读'}</button>
          <button type="button" class="btn btn-primary" data-action="export-brief">${ICONS.download}导出简报</button>
        </div>`
      })}
      <div class="brief-toolbar">
        <div class="brief-filters" role="group" aria-label="按领域筛选简报">${filterBtns}</div>
        <div class="brief-summary">
          <span>本轮 ${stats.signals} 条</span><span class="brief-summary-sep"></span>
          <span>${stats.edges} 条关联</span><span class="brief-summary-sep"></span>
          <span>${isLight ? '浅色阅读模式' : '深色阅读模式'}</span>
        </div>
      </div>
      ${content}
      <footer class="brief-foot">
        <span class="brief-foot-note">${esc(dataNote())}</span>
        <span>${esc(scheduleNoteText(meta))} · ${allVerified() ? (meta.autoCollected ? '来源来自官方 RSS' : '来源已核验') : '来源待核验'}</span>
      </footer>`;

    bindBrief(root);
  }

  function rankOf(id) {
    return state.signals.findIndex((x) => x.id === id) + 1;
  }

  function renderBriefHero(s) {
    const d = domainOf(s);
    const selected = s.id === state.selectedId;
    return `<article class="brief-hero domain-${s.domain}${selected ? ' is-selected' : ''}" data-brief-id="${esc(s.id)}" tabindex="0" role="button" aria-label="${esc(s.title)}，权重 ${s.weight}，点击查看详情">
      <div class="hero-main">
        <div class="hero-meta">
          <span class="tag">${esc(d.label)} · ${esc(d.en)}</span>${followUpBadge(s)}
          <span class="hero-rank">${pad2(rankOf(s.id))}</span>
          <span class="hero-time">${esc(s.time)} 发布 · 权重 ${s.weight}</span>
        </div>
        <h2 class="hero-title">${esc(s.title)}</h2>
        <p class="hero-summary">${esc(s.summary)}</p>
        <div class="hero-foot">
          <span class="hero-meta-item">地点 <strong>${esc(s.location.name)} · ${esc(s.location.region)}</strong></span>
          <span class="hero-meta-item">关联路径 <strong>${degreeOf(s.id)} 条</strong></span>
          <span class="hero-meta-item">来源 <strong style="${s.source?.verified ? '' : 'color:var(--warn)'}">${esc(sourceLabel(s))}</strong></span>
        </div>
      </div>
      <div class="hero-side">
        <div>
          <div class="hero-weight-label">综合权重</div>
          <div class="hero-weight-row"><span class="hero-weight">${s.weight}</span></div>
        </div>
        <div class="hero-side-stats">
          <span>关联路径 <strong>${degreeOf(s.id)} 条</strong></span>
          <span>发布时间 <strong>${esc(formatUTC8(s.publishedAt))} (UTC+8)</strong></span>
          <span>来源核验 <strong style="${s.source?.verified ? '' : 'color:var(--warn)'}">${verifyLabel(s)}</strong></span>
        </div>
        <span class="hero-cta">查看详情 ${ICONS.arrowRight}</span>
      </div>
    </article>`;
  }

  function renderBriefCard(s) {
    const d = domainOf(s);
    const selected = s.id === state.selectedId;
    return `<button type="button" class="brief-card domain-${s.domain}${selected ? ' is-selected' : ''}" data-brief-id="${esc(s.id)}" aria-label="${esc(s.title)}，权重 ${s.weight}，点击查看详情">
      <span class="card-top">
        <span class="tag">${esc(d.label)} · ${esc(d.en)}</span>${followUpBadge(s)}
        <span class="card-rank">${pad2(rankOf(s.id))}</span>
        <span class="card-time">${esc(s.time)} 发布</span>
      </span>
      <span class="card-title">${esc(s.title)}</span>
      <span class="card-summary">${esc(s.summary)}</span>
      <span class="card-foot">
        <span class="card-meta">
          <span>${esc(s.location.name)} · ${esc(s.location.region)}</span>
          <span>权重 <strong>${s.weight}</strong></span>
          <span>关联 <strong>${degreeOf(s.id)}</strong> 条</span>
          <span>来源 <strong style="${s.source?.verified ? '' : 'color:var(--warn)'}">${esc(sourceLabel(s))}</strong></span>
        </span>
        <span class="card-detail-link">查看详情 ${ICONS.arrowRight}</span>
      </span>
    </button>`;
  }

  function bindBrief(root) {
    if (root.dataset.bound === '1') return;
    root.dataset.bound = '1';
    root.addEventListener('click', (e) => {
      const act = e.target.closest('[data-action]');
      if (act) {
        handleAction(act.dataset.action, act.dataset.id);
        return;
      }
      const filter = e.target.closest('[data-brief-filter]');
      if (filter) {
        state.briefFilter = filter.dataset.briefFilter;
        renderBrief();
        return;
      }
      const item = e.target.closest('[data-brief-id]');
      if (item) openBriefItem(item.dataset.briefId);
    });
    root.addEventListener('keydown', (e) => {
      const hero = e.target.closest('.brief-hero');
      if (hero && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        openBriefItem(hero.dataset.briefId);
      }
    });
  }

  function openBriefItem(id) {
    if (!state.byId.has(id)) return;
    state.selectedId = id;
    persistSelected();
    renderBrief();
    openDrawer(id);
  }

  function toggleBriefTheme() {
    state.briefTheme = state.briefTheme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(LS.briefTheme, state.briefTheme); } catch { /* noop */ }
    syncBodyTheme();
    renderBrief();
    showToast(state.briefTheme === 'light' ? '已切换到浅色阅读模式' : '已切换到深色阅读模式');
  }

  /* ------------------------------------------------------------------------
     Actions: detail / brief / theme / export
     ------------------------------------------------------------------------ */

  function handleAction(action, id) {
    if (action === 'open-detail') {
      if (id && state.byId.has(id)) { if (state.selectedId !== id) selectSignal(id); openDrawer(id); }
      return;
    }
    if (action === 'open-brief') {
      const targetId = id || state.selectedId;
      if (targetId && state.byId.has(targetId)) { state.selectedId = targetId; persistSelected(); }
      closeDrawer(false);
      closeModal();
      closeNotify();
      setView('brief');
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-brief-id="${CSS.escape(targetId)}"]`);
        if (el) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          if (el.focus) el.focus({ preventScroll: true });
        }
      });
      return;
    }
    if (action === 'toggle-theme') { toggleBriefTheme(); return; }
    if (action === 'export-brief') { exportBrief(); return; }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'close-drawer') { closeDrawer(); return; }
    if (action === 'mark-read') { markNotificationsRead(); return; }
    if (action === 'open-history-day') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(id || '')) return;
      state.historyDate = id;
      state.historyMonth = id.slice(0, 7);
      closeDrawer(false);
      setView('history');
      return;
    }
    if (action === 'open-thread') {
      const th = state.threads.find((t) => t.id === id);
      if (!th) return;
      const last = th.items[th.items.length - 1];
      state.threadSelId = last.signalId;
      // 让时间梯度覆盖到这条线，避免跳过去却看不到
      const gap = (Date.parse(baseDateKey()) - Date.parse(th.lastSeen)) / 86400000;
      if (!(gap <= state.threadWindow - 1)) state.threadWindow = THREAD_WINDOWS.find((d) => gap <= d - 1) || 30;
      if ((th.evidenceCount || 1) <= 1) state.threadShowSingles = true;
      closeDrawer(false);
      setView('threads');
      return;
    }
  }

  function exportBrief() {
    const meta = state.data.meta;
    const date = formatUTC8(meta.snapshot).slice(0, 10);
    const lines = [];
    lines.push(`# SIGNAL ATLAS · 今日情报简报`);
    lines.push('');
    lines.push(`- 快照：${meta.snapshotLabel}`);
    lines.push(`- 下次更新：${formatUTC8(meta.nextUpdate)} (UTC+8)`);
    lines.push(`- 数据状态：${meta.isSampleData ? '示例数据，上线前须逐条核实' : meta.autoCollected ? `自动抓取自官方 RSS（${date}）` : '新闻事实与来源已核验（2026-12-29）'}`);
    lines.push(`- 信号：${state.signals.length} 条 · 关联路径：${state.edges.length} 条`);
    lines.push('');
    state.signals.forEach((s, i) => {
      const d = domainOf(s);
      const rel = relatedOf(s.id).map((r) => `${r.signal.shortTitle}（${r.label}，强度 ${r.strength}）`).join('；') || '无';
      lines.push(`## ${pad2(i + 1)} · ${s.title}`);
      lines.push('');
      lines.push(`- 领域：${d.label} / ${d.en}${s.followUp ? ' · 事件线后续进展（不占每日 16 条主名额）' : ''}`);
      lines.push(`- 权重：${s.weight} / 100`);
      lines.push(`- 权重构成：${(s.weightBreakdown || []).map((f) => `${f.label} ${f.score}/${f.max}`).join(' · ')}`);
      if (s._sourceParts) lines.push(`- 信源评估：${s._sourceParts.map((x) => `${x.label}·${x.anchorLabel} +${x.points}`).join('；')}`);
      lines.push(`- 发布时间：${formatUTC8(s.publishedAt)} (UTC+8)`);
      lines.push(`- 地点：${s.location.name} · ${s.location.region}（${s.location.lat}, ${s.location.lon}）`);
      lines.push(`- 来源：${sourceLabel(s)}${s.source?.region ? `（${s.source.region}）` : ''}${s.source?.verified ? (meta.autoCollected ? '（已收录）' : '（已核验）') : '（待核实）'}`);
      if (s.source?.articleTitle) lines.push(`- 原文标题：${s.source.articleTitle}`);
      if (s.source?.lang === 'en') lines.push(`- 原文语言：英文${s.source.translated ? '（标题与摘要为机器翻译，以原文为准）' : '（未取得机器翻译）'}`);
      lines.push(`- 原文链接：${s.source?.url || '待补充'}`);
      lines.push(`- 关联路径：${degreeOf(s.id)} 条 → ${rel}`);
      lines.push('');
      lines.push(s.summary);
      lines.push('');
    });
    const chainThreads = sortByStrength(threadsInWindow(30).filter((t) => t.evidenceCount > 1));
    if (chainThreads.length) {
      lines.push('## 事件线（跨日同一事件）');
      lines.push('');
      chainThreads.forEach((th) => {
        lines.push(`### ${th.title} · ${th.stageLabel}`);
        lines.push('');
        lines.push(`- 首次 ${th.firstSeen} · 最近 ${th.lastSeen} · 覆盖 ${th.coverageDays} 天 · 证据 ${th.evidenceCount} 条`);
        th.items.forEach((it) => lines.push(`  - ${it.date} · ${it.stageLabel} · ${it.shortTitle}（${it.title}）`));
        lines.push('');
      });
      lines.push('> 事件线按「同一主体 + 同一具体议题」在 30 天内自动归并；阶段标签仅在原文出现明确字眼时标注，不做因果推断。');
      lines.push('');
    }
    lines.push(`> ${dataNote()}`);
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `signal-atlas-brief-${date}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(`已导出 ${state.signals.length} 条信号为 Markdown 简报`);
  }

  /* ------------------------------------------------------------------------
     Detail drawer
     ------------------------------------------------------------------------ */

  function openDrawer(id) {
    if (!state.byId.has(id)) return;
    if (!state.drawerId) state.lastFocus = document.activeElement;
    state.drawerId = id;
    state.selectedId = id;
    persistSelected();
    renderDrawer();
    document.body.classList.add('no-scroll');
    requestAnimationFrame(() => { const btn = $('#drawer-close'); if (btn) btn.focus(); });
  }

  function closeDrawer(restoreFocus = true) {
    if (!state.drawerId) return;
    state.drawerId = null;
    $('#drawer-root').innerHTML = '';
    if (!state.modal) document.body.classList.remove('no-scroll');
    if (restoreFocus && state.lastFocus && document.contains(state.lastFocus)) {
      try { state.lastFocus.focus({ preventScroll: true }); } catch { /* noop */ }
    }
  }

  function renderDrawer() {
    const s = state.byId.get(state.drawerId);
    if (!s) { $('#drawer-root').innerHTML = ''; return; }
    const d = domainOf(s);
    const verified = s.source?.verified;
    const url = s.source?.url || '待补充';
    const linkHtml = /^https?:\/\//i.test(url)
      ? `<a class="meta-val is-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)} ${ICONS.external}</a>`
      : `<span class="meta-val is-warn">${esc(url)}</span>`;
    $('#drawer-root').innerHTML = `<div class="drawer-overlay" id="drawer-overlay">
      <aside class="drawer domain-${s.domain}" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div class="drawer-head">
          <span class="drawer-eyebrow">SIGNAL DETAIL / 信号详情</span>
          <button type="button" class="modal-close" id="drawer-close" aria-label="关闭详情">${ICONS.close}</button>
        </div>
        <div class="selected-top">
          <span class="tag-row"><span class="tag">${esc(d.label)} · ${esc(d.en)}</span>${followUpBadge(s)}</span>
          ${weightInline(s.weight)}
        </div>
        <h2 class="drawer-title" id="drawer-title">${esc(s.title)}</h2>
        <p class="drawer-summary">${esc(s.summary)}</p>
        <div class="drawer-grid">
          <div class="drawer-cell"><span>地点</span><strong>${esc(s.location.name)} · ${esc(s.location.region)}</strong></div>
          <div class="drawer-cell"><span>经纬度</span><strong>${s.location.lat.toFixed(2)}°, ${s.location.lon.toFixed(2)}°</strong></div>
          <div class="drawer-cell"><span>发布时间 (UTC+8)</span><strong>${esc(formatUTC8(s.publishedAt))}</strong></div>
          <div class="drawer-cell"><span>综合权重</span><strong>${s.weight} / 100</strong></div>
          <div class="drawer-cell"><span>关联路径</span><strong>${degreeOf(s.id)} 条</strong></div>
          <div class="drawer-cell"><span>来源 / 状态</span><strong style="${verified ? '' : 'color:var(--warn)'}">${esc(sourceLabel(s))} / ${verifyLabel(s)}</strong></div>
        </div>
        ${threadOfSignal(s.id) && threadOfSignal(s.id).evidenceCount > 1 ? renderThreadSection(threadOfSignal(s.id), s.id, { link: true }) : ''}
        <div class="drawer-section">
          <h3>来源与链接</h3>
          <div class="source-box${verified ? ' is-verified' : ''}">
            <p><strong>${verified ? `${state.data?.meta?.autoCollected ? '来源已收录' : '来源已核验'} · ${esc(sourceLabel(s))}` : '来源待补充、链接待补充，当前内容为示例数据。'}</strong></p>
            ${s.source?.articleTitle ? `<p>原文标题：《${esc(s.source.articleTitle)}》</p>` : ''}
            ${s.source?.originalSummary ? `<p>原文摘要：${esc(s.source.originalSummary)}</p>` : ''}
            ${s.source?.region ? `<p>来源地区：${esc(s.source.region)}　·　原文语言：${s.source.lang === 'en' ? `英文${s.source.translated ? '（标题与摘要为机器翻译，以原文为准）' : '（未取得机器翻译，保留英文）'}` : '中文'}</p>` : ''}
            <p>发布时间：${esc(formatUTC8(s.publishedAt))} (UTC+8)　·　原文链接：${/^https?:\/\//i.test(url) ? `<a class="meta-val is-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开原文 ${ICONS.external}</a>` : esc(url)}</p>
            ${s._sourceParts ? `<p>来源评估：${esc(evidenceSummary(s))}</p>` : ''}
            <p>${verified ? (state.data?.meta?.autoCollected ? `由每日定时任务于 ${esc(formatUTC8(state.data?.meta?.verifiedAt || state.data?.meta?.snapshot))} (UTC+8) 抓取自来源 RSS；信源充分度按来源属性算分，政策影响、市场敏感度由规则按锚点自动估算，关联关系与领域热度升降为规则自动推断。` : `已于 ${esc(formatUTC8(state.data?.meta?.verifiedAt || state.data?.meta?.snapshot))} 核验；信源充分度按来源属性算分，政策影响、市场敏感度按锚点由编辑部评分，关联关系与领域热度升降为编辑部判断。`) : '上线前请逐条核实标题、数字、来源与链接，再关闭示例数据标记。'}</p>
          </div>
        </div>
        <div class="drawer-section">
          <h3>权重构成（综合 ${s.weight} / 100）</h3>
          ${factorList(s)}
          ${rubricDetails()}
        </div>
        <div class="drawer-section">
          <h3>直接关联（${degreeOf(s.id)} 条）</h3>
          ${relatedRows(s, 'buttons')}
        </div>
        <div class="drawer-actions">
          <button type="button" class="btn btn-primary" data-drawer-action="brief" data-id="${esc(s.id)}">在简报中查看 ${ICONS.arrowRight}</button>
          <button type="button" class="btn btn-secondary" data-drawer-action="graph" data-id="${esc(s.id)}">在关系图谱中查看</button>
          <button type="button" class="btn btn-secondary" data-drawer-action="map" data-id="${esc(s.id)}">在地图中定位</button>
        </div>
      </aside>
    </div>`;

    const overlay = $('#drawer-overlay');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { closeDrawer(); return; }
      const close = e.target.closest('#drawer-close');
      if (close) { closeDrawer(); return; }
      const rel = e.target.closest('[data-select-id]');
      if (rel) { selectSignal(rel.dataset.selectId); return; }
      const dayAct = e.target.closest('[data-action]');
      if (dayAct) { handleAction(dayAct.dataset.action, dayAct.dataset.id); return; }
      const act = e.target.closest('[data-drawer-action]');
      if (act) {
        const id = act.dataset.id;
        const kind = act.dataset.drawerAction;
        if (kind === 'brief') { handleAction('open-brief', id); return; }
        if (kind === 'graph') { closeDrawer(false); setView('graph'); return; }
        if (kind === 'map') {
          closeDrawer(false);
          setView('map');
          if (window.innerWidth > 760) { state.pinnedMapCardId = id; updateMapPopover(); }
          return;
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     Search modal
     ------------------------------------------------------------------------ */

  function openSearch() {
    state.lastFocus = document.activeElement;
    state.modal = 'search';
    state.searchQuery = '';
    closeNotify();
    renderModal();
    document.body.classList.add('no-scroll');
    requestAnimationFrame(() => { const input = $('#search-input'); if (input) input.focus(); });
  }

  function closeModal() {
    if (!state.modal) return;
    state.modal = null;
    $('#modal-root').innerHTML = '';
    if (!state.drawerId) document.body.classList.remove('no-scroll');
    if (state.lastFocus && document.contains(state.lastFocus)) {
      try { state.lastFocus.focus({ preventScroll: true }); } catch { /* noop */ }
    }
  }

  function searchMatches(query) {
    const q = query.trim().toLowerCase();
    if (!q) return state.signals;
    return state.signals.filter((s) => {
      const hay = [s.title, s.shortTitle, s.summary, s.location.name, s.location.region, domainOf(s).label, domainOf(s).en, s.source?.name].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function searchResultsHtml(query) {
    const results = searchMatches(query);
    if (!results.length) {
      return `<div class="search-empty"><strong>没有找到匹配的信号</strong><span>试试“芯片”“欧盟”“红海”“文化”或地点名称。</span></div>`;
    }
    return `<div class="search-hint">${query.trim() ? `找到 ${results.length} 条匹配信号` : `共 ${results.length} 条信号 · 点击定位到态势地图并选中`}</div>` + results.map((s) => {
      const d = domainOf(s);
      return `<button type="button" class="search-result domain-${s.domain}" data-search-id="${esc(s.id)}">
        <span class="search-result-dot"></span>
        <span class="search-result-main">
          <span class="search-result-title">${esc(s.title)}</span>
          <span class="search-result-meta">${esc(d.label)} · ${esc(s.location.name)} · ${esc(s.time)} · 关联 ${degreeOf(s.id)} 条</span>
        </span>
        <span class="search-result-weight">${s.weight}</span>
      </button>`;
    }).join('');
  }

  function renderModal() {
    if (state.modal !== 'search') { $('#modal-root').innerHTML = ''; return; }
    $('#modal-root').innerHTML = `<div class="overlay" id="search-overlay">
      <section class="modal" role="dialog" aria-modal="true" aria-label="搜索信号">
        <div class="modal-head">
          <div class="search-input-wrap">
            ${ICONS.search}
            <input class="search-input" id="search-input" type="search" placeholder="搜索标题、摘要、地点或领域…" autocomplete="off" aria-label="搜索信号" value="${esc(state.searchQuery)}">
          </div>
          <button type="button" class="modal-close" id="search-close" aria-label="关闭搜索">${ICONS.close}</button>
        </div>
        <div class="search-results" id="search-results">${searchResultsHtml(state.searchQuery)}</div>
      </section>
    </div>`;
    const overlay = $('#search-overlay');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { closeModal(); return; }
      if (e.target.closest('#search-close')) { closeModal(); return; }
      const result = e.target.closest('[data-search-id]');
      if (result) {
        const id = result.dataset.searchId;
        state.selectedId = id;
        persistSelected();
        closeModal();
        setView('map');
        if (window.innerWidth > 760) {
          state.pinnedMapCardId = id;
          updateMapPopover();
        } else {
          showToast(`已选中 ${state.byId.get(id).shortTitle}，详情见下方`);
        }
      }
    });
    const input = $('#search-input');
    input.addEventListener('input', () => {
      state.searchQuery = input.value;
      $('#search-results').innerHTML = searchResultsHtml(state.searchQuery);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const first = $('[data-search-id]', $('#search-results'));
        if (first) first.click();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Notifications popover
     ------------------------------------------------------------------------ */

  function markNotificationsRead() {
    state.notificationsRead = true;
    try { localStorage.setItem(LS.notify, '1'); } catch { /* noop */ }
    syncTopbar();
    renderNotifyPopover();
    showToast('已全部标为已读');
  }

  function toggleNotify(e) {
    if (e) e.stopPropagation();
    state.notifyOpen = !state.notifyOpen;
    syncTopbar();
    renderNotifyPopover();
  }

  function closeNotify() {
    if (!state.notifyOpen) return;
    state.notifyOpen = false;
    syncTopbar();
    renderNotifyPopover();
  }

  function renderNotifyPopover() {
    const root = $('#popover-root');
    if (!root) return;
    if (!state.notifyOpen || state.status !== 'ready') { root.innerHTML = ''; return; }
    const meta = state.data.meta;
    const info = countdownInfo();
    const stats = snapshotStats();
    root.innerHTML = `<div class="notify-popover" id="notify-popover" role="dialog" aria-label="通知">
      <div class="notify-head"><h3>通知</h3><button type="button" class="btn btn-ghost btn-sm" data-notify-action="read">全部标为已读</button></div>
      <div class="notify-list">
        <button type="button" class="notify-item" data-notify-action="open-brief">
          <span class="notify-dot"></span>
          <span class="notify-body"><span class="notify-title">${esc(meta.snapshotLabel)} 快照已生成</span><span class="notify-desc">本轮 ${stats.signals} 条信号 · ${stats.edges} 条关联 · ${meta.isSampleData ? '示例数据' : meta.autoCollected ? '定时抓取' : '已核验'}</span></span>
        </button>
        <button type="button" class="notify-item" data-notify-action="open-map">
          <span class="notify-dot"></span>
          <span class="notify-body"><span class="notify-title">下一轮更新 ${formatUTC8(meta.nextUpdate, false)} (UTC+8)</span><span class="notify-desc" data-notify-countdown>${info.done ? '等待下一轮快照' : `距下次更新 ${formatCountdown(info.remaining)}`}</span></span>
        </button>
        <button type="button" class="notify-item" data-notify-action="open-source">
          <span class="notify-dot${allVerified() ? '' : ' is-warn'}"></span>
          <span class="notify-body"><span class="notify-title">${allVerified() ? (meta.autoCollected ? '来源与原文链接已收录' : '来源与原文链接已核验') : '来源与链接待补充'}</span><span class="notify-desc">${allVerified() ? (meta.autoCollected ? `${state.signals.length} 条信号由每日定时抓取收录，均附来源网站、原文标题与链接。` : `${state.signals.length} 条信号均已附来源网站、原文标题与链接，点击可查看原文。`) : `${state.signals.length} 条信号的来源字段均为“待补充”，上线前须逐条核实。`}</span></span>
        </button>
      </div>
      <div class="notify-foot">${esc(dataNote())}</div>
    </div>`;
    root.querySelector('.notify-popover').addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.target.closest('[data-notify-action]');
      if (!btn) return;
      const act = btn.dataset.notifyAction;
      if (act === 'read') { markNotificationsRead(); return; }
      if (act === 'open-brief') { closeNotify(); handleAction('open-brief', state.selectedId); return; }
      if (act === 'open-map') { closeNotify(); setView('map'); return; }
      if (act === 'open-source') {
        markNotificationsRead();
        const first = state.signals[0];
        closeNotify();
        if (first) openDrawer(first.id);
      }
    });
  }

  /* ------------------------------------------------------------------------
     Toast / announce / countdown tick
     ------------------------------------------------------------------------ */

  function announce(msg) {
    const el = $('#sr-live');
    if (!el) return;
    el.textContent = '';
    setTimeout(() => { el.textContent = msg; }, 20);
  }

  function showToast(msg) {
    const root = $('#toast-root');
    if (!root) return;
    clearTimeout(state.toastTimer);
    root.innerHTML = `<div class="toast">${esc(msg)}</div>`;
    state.toastTimer = setTimeout(() => {
      const t = root.querySelector('.toast');
      if (t) t.classList.add('is-out');
      setTimeout(() => { if (root.querySelector('.toast.is-out')) root.innerHTML = ''; }, 220);
    }, 2600);
  }

  function tickClock() {
    if (state.status !== 'ready' || !state.data) return;
    const info = countdownInfo();
    const cd = $('[data-countdown]');
    if (cd) cd.textContent = info.done ? '00:00:00' : formatCountdown(info.remaining);
    const fill = $('[data-cycle-fill]');
    if (fill) fill.style.width = `${Math.round(info.progress * 100)}%`;
    const pct = $('[data-cycle-percent]');
    if (pct) pct.textContent = `${Math.round(info.progress * 100)}%`;
    const elapsed = $('[data-cycle-elapsed]');
    if (elapsed) elapsed.textContent = `本轮已进行 ${elapsedLabel()}`;
    const noteCd = $('#notify-popover [data-notify-countdown]');
    if (noteCd) noteCd.textContent = info.done ? '等待下一轮快照' : `距下次更新 ${formatCountdown(info.remaining)}`;
  }

  /* ------------------------------------------------------------------------
     Global render & events
     ------------------------------------------------------------------------ */

  function render() {
    if (state.view !== 'graph' || state.status !== 'ready') stopGraphFloat();
    syncTopbar();
    $$('.view').forEach((panel) => {
      const active = panel.dataset.viewPanel === state.view;
      panel.hidden = !active;
    });
    const root = $(`[data-view-panel="${state.view}"]`);
    if (!root) return;
    if (state.status === 'loading') { root.innerHTML = renderLoading(state.view); return; }
    if (state.status === 'error') { root.innerHTML = statePage('error'); bindStateActions(root); return; }
    if (state.status === 'empty') { root.innerHTML = statePage('empty'); bindStateActions(root); return; }
    if (state.view === 'map') renderMap();
    else if (state.view === 'graph') renderGraph();
    else if (state.view === 'brief') renderBrief();
    else if (state.view === 'history') renderHistory();
    else if (state.view === 'threads') renderThreads();
  }

  function bindStateActions(root) {
    $$('[data-state-action="retry"]', root).forEach((btn) => btn.addEventListener('click', retryLoad));
  }

  function bindFactorTips() {
    const hideAll = (except) => $$('.factor-info-wrap.is-open').forEach((w) => { if (w !== except) w.classList.remove('is-open'); });
    const show = (wrap) => {
      hideAll(wrap);
      wrap.classList.add('is-open');
      const tip = wrap.querySelector('.factor-tip');
      const btn = wrap.querySelector('.factor-info');
      if (!tip || !btn) return;
      const r = btn.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const margin = 10;
      const left = Math.min(Math.max(r.left - 12, margin), Math.max(margin, window.innerWidth - tw - margin));
      let top = r.bottom + 8;
      if (top + th > window.innerHeight - margin && r.top - th - 8 > margin) top = r.top - th - 8;
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    };
    document.addEventListener('mouseover', (e) => {
      const wrap = e.target.closest?.('.factor-info-wrap');
      if (wrap) show(wrap);
    });
    document.addEventListener('mouseout', (e) => {
      const wrap = e.target.closest?.('.factor-info-wrap');
      if (wrap && !wrap.contains(e.relatedTarget) && !wrap.matches(':focus-within')) wrap.classList.remove('is-open');
    });
    document.addEventListener('focusin', (e) => {
      const wrap = e.target.closest?.('.factor-info-wrap');
      if (wrap) show(wrap);
    });
    document.addEventListener('focusout', (e) => {
      const wrap = e.target.closest?.('.factor-info-wrap');
      if (!wrap) return;
      setTimeout(() => { if (!wrap.matches(':hover') && !wrap.matches(':focus-within')) wrap.classList.remove('is-open'); }, 0);
    });
    document.addEventListener('scroll', () => hideAll(null), true);
  }

  function bindGlobalEvents() {
    $$('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.dataset.nav));
    });
    $('#brand-link').addEventListener('click', (e) => { e.preventDefault(); setView('map'); });
    $('#search-btn').addEventListener('click', openSearch);
    $('#notify-btn').addEventListener('click', toggleNotify);
    document.addEventListener('click', (e) => {
      if (state.notifyOpen && !e.target.closest('#notify-popover') && !e.target.closest('#notify-btn')) closeNotify();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.drawerId) { closeDrawer(); return; }
        if (state.modal) { closeModal(); return; }
        if (state.notifyOpen) { closeNotify(); return; }
        if (state.pinnedMapCardId || state.hoveredMapId) {
          state.pinnedMapCardId = null;
          state.hoveredMapId = null;
          updateMapPopover();
        }
      }
    });
    window.addEventListener('hashchange', () => {
      const v = location.hash.replace('#', '');
      if (['map', 'graph', 'brief', 'history', 'threads'].includes(v) && v !== state.view) setView(v, { hash: false });
    });
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.view === 'graph' && state.status === 'ready') layoutGraph();
        if (state.view === 'map') { updateMapPopover(); relaxMapMarkers(); layoutMapLabels(); layoutMapClusters(); }
      }, 120);
    });
    bindFactorTips();
    setInterval(tickClock, 1000);
  }

  function init() {
    readStored();
    const params = new URLSearchParams(location.search);
    state.preview = params.get('preview');
    if (params.get('theme') === 'light') state.briefTheme = 'light';
    const hashView = location.hash.replace('#', '');
    if (['map', 'graph', 'brief', 'history', 'threads'].includes(hashView)) state.view = hashView;
    syncBodyTheme();
    bindGlobalEvents();
    loadData();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
