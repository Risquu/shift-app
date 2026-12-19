/* The interface's shared parts: app state, helpers, the frame (tabs and month
 * header), sheets, undo and event handling.
 *
 * Each screen lives in its own file in js/ui/ and registers its views, sheets
 * and handlers on SA.app: VIEWS, SHEETS, CLICK (data-act), CHANGE (data-ch) and
 * FORMS (data-form). Rendering is plain HTML strings. */
(function (SA) {
  'use strict';
  const D = SA.dates, E = SA.engine, S = SA.store;

  const A = SA.app = { state: S.load(), VIEWS: {}, SHEETS: {}, CLICK: {}, CHANGE: {}, FORMS: {} };
  // "Today" moves on when the app comes back to the front on a new day (main.js).
  A.today = D.today();
  A.now = D.ymd(A.today);
  A.ui = { view: 'calendar', y: A.now.y, m: A.now.m, sheet: null, draft: null, imp: null, update: null, confirm: null, payslipView: {} };

  const $app = document.getElementById('app');
  const $sheet = document.getElementById('sheet-root');
  const $toast = document.getElementById('toast');
  const $undo = document.getElementById('undo');

  /* ---- Helpers ---------------------------------------------------------- */

  A.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  A.hrs = m => D.fmtHours(m);
  A.shortH = m => String(Math.round(m / 60 * 100) / 100);
  A.clone = o => JSON.parse(JSON.stringify(o));
  A.cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  A.money = x => '£' + Number(x).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  A.dayOf = el => Number(el.dataset.d);
  A.idx = el => Number(el.dataset.i);
  /* Pay and enhancements can be switched off, leaving a rota calendar and TOIL tracker. */
  A.payOn = () => A.state.settings.showPay !== false;
  /* Night, weekend and bank-holiday enhancements (off for contracts without them). */
  A.enhOn = () => A.payOn() && A.state.settings.enhancements !== false;

  A.save = function () {
    try { S.save(A.state); } catch (e) { A.toast('Could not save: ' + e.message); }
  };
  A.commit = function () { A.save(); A.render(); };

  A.toast = function (msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(A.toast.timer);
    A.toast.timer = setTimeout(() => $toast.classList.remove('show'), 3200);
  };

  /* ---- Undo --------------------------------------------------------------- */

  /* Make a change that can be undone: the whole state is kept from before it,
   * and a bar offers Undo for a few seconds. */
  A.undoable = function (label, fn) {
    const before = JSON.stringify(A.state);
    const result = fn();
    if (result === false) return; // nothing changed
    A.save();
    A.render();
    A.ui.undo = { label, before };
    $undo.innerHTML = '<span>' + A.esc(label) + '</span><button class="btn small" data-act="undo">Undo</button>';
    $undo.classList.add('show');
    clearTimeout(A.undoable.timer);
    A.undoable.timer = setTimeout(A.dropUndo, 12000);
  };
  A.dropUndo = function () {
    A.ui.undo = null;
    $undo.classList.remove('show');
    $undo.innerHTML = '';
  };
  A.CLICK.undo = () => {
    const u = A.ui.undo;
    if (!u) return;
    A.state = S.migrate(JSON.parse(u.before));
    A.dropUndo();
    A.commit();
    A.toast('Undone');
  };

  /* ---- Theme -------------------------------------------------------------- */

  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    const t = A.state.settings.theme;
    const dark = t === 'dark' || (t !== 'light' && darkQuery && darkQuery.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#14171c' : '#f4f3ef';
    if (window.ShiftBridge && window.ShiftBridge.setBars) window.ShiftBridge.setBars(dark ? '#14171c' : '#f4f3ef', dark);
  }
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);

  /* ---- Shifts as text and chips ------------------------------------------ */

  A.tplOf = sh => (sh.templateId ? E.templateById(A.state, sh.templateId) : null);

  A.chip = function (sh, st, extraClass) {
    const t = sh.templateId ? E.templateById(st || A.state, sh.templateId) : null;
    const len = sh.end - sh.start;
    let text;
    if (t) text = t.code;
    else if ((sh.kind === 'extra' || sh.kind === 'toil-earned') && len <= 240) text = '+' + A.shortH(len) + 'h';
    else text = D.fmtTime(sh.start);
    const colour = t ? t.colour : (sh.kind === 'extra' ? 'green' : sh.kind === 'toil-earned' ? 'violet' : 'slate');
    return '<span class="chip k-' + sh.kind + (extraClass ? ' ' + extraClass : '') + '" style="--c:var(--' + (colour || 'slate') + ')">' + A.esc(text) + '</span>';
  };

  /* "21:45–07:45 Fri"; a block starting after its day (time added after a
   * night) names its own day: "Fri 07:45–08:45". */
  A.timesText = function (sh) {
    const sd = D.dayOf(sh.start), ed = D.dayOf(sh.end - 1);
    const lead = sh.day != null && sd !== sh.day ? D.weekdayName(sd, true) + ' ' : '';
    return lead + D.fmtTime(sh.start) + '–' + D.fmtTime(sh.end) + (ed !== sd ? ' ' + D.weekdayName(D.dayOf(sh.end), true) : '');
  };

  A.describe = function (sh) {
    const t = A.tplOf(sh);
    return A.esc(sh.label || (t && t.name) || 'Shift') + ' ' + A.timesText(sh) + ' <span class="muted">(' + E.kind(sh.kind).short + ')</span>';
  };

  /* ---- Frame -------------------------------------------------------------- */

  const ICON = {
    calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    summary: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V11M12 20V5M19 20v-6M3 20h18"/></svg>',
    toil: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    rota: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    settings: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  };
  const TABS = [['calendar', 'Calendar'], ['summary', 'Summary'], ['toil', 'TOIL'], ['rota', 'Rota'], ['settings', 'Settings']];

  function nav() {
    const ui = A.ui;
    return '<nav class="tabs" aria-label="Sections">' + TABS.filter(([id]) => id !== 'summary' || A.payOn()).map(([id, label]) =>
      '<button class="tab' + (ui.view === id ? ' on' : '') + '" data-act="view" data-v="' + id + '" aria-label="' + label + '"' +
      (ui.view === id ? ' aria-current="page"' : '') + '>' + ICON[id] + '<span>' + label + '</span></button>').join('') + '</nav>';
  }

  /* The month header; extra buttons (HTML) go on its right. */
  A.monthNav = function (extra) {
    const ui = A.ui;
    const away = ui.y !== A.now.y || ui.m !== A.now.m;
    return '<header class="top"><div class="monthnav">' +
      '<button class="icon" data-act="month" data-n="-1" aria-label="Previous month">‹</button>' +
      '<h1>' + D.monthName(ui.m) + ' ' + ui.y + '</h1>' +
      '<button class="icon" data-act="month" data-n="1" aria-label="Next month">›</button>' +
      '<span class="navbtns">' + (away ? '<button class="btn small" data-act="today">This month</button>' : '') + (extra || '') + '</span></div></header>';
  };

  A.topbar = title => '<header class="top"><h1>' + title + '</h1></header>';

  /* Redrawing replaces the page, so the field that had focus (often the next
   * one, after Tab or the keyboard's Next) is found again and refocused. */
  const FOCUS_ATTRS = ['data-ch', 'data-k', 'data-act', 'data-month', 'data-d', 'data-i', 'data-v', 'data-key', 'data-iso', 'data-f', 'data-to', 'name', 'value'];
  function focusKey() {
    const a = document.activeElement;
    if (!a || a === document.body || !(a.closest('#app') || a.closest('#sheet-root'))) return null;
    if (a.classList.contains('sheet')) return null;
    const attrs = FOCUS_ATTRS.filter(n => a.hasAttribute(n) && !(n === 'value' && a.type !== 'radio' && a.type !== 'checkbox'))
      .map(n => '[' + n + '="' + CSS.escape(a.getAttribute(n)) + '"]').join('');
    return attrs ? a.tagName.toLowerCase() + attrs : null;
  }
  function refocus(key) {
    if (!key) return false;
    const el = document.querySelector(key);
    if (el && el !== document.activeElement) el.focus({ preventScroll: true });
    return !!el;
  }

  A.render = function () {
    const key = focusKey();
    applyTheme();
    if (A.ui.view === 'summary' && !A.payOn()) A.ui.view = 'calendar';
    $app.innerHTML = A.VIEWS[A.ui.view]() + nav();
    A.renderSheet(key);
  };

  /* ---- Sheets ------------------------------------------------------------- */

  /* A sheet's title and close button on one line; tags (extra) below. */
  A.sheetHead = function (title, extra) {
    return '<header><h2 id="sheet-title">' + title + '</h2>' +
      '<button class="icon x" data-act="close" aria-label="Close">×</button>' +
      (extra ? '<div class="tags">' + extra + '</div>' : '') + '</header>';
  };

  A.renderSheet = function (key) {
    if (key === undefined) key = focusKey();
    const s = A.ui.sheet;
    if (!s) { $sheet.innerHTML = ''; document.body.classList.remove('locked'); return; }
    const keep = $sheet.querySelector('.sheet');
    const top = keep && keep.dataset.type === s.type ? keep.scrollTop : 0;
    // Slide in only when a sheet first opens, not on every redraw.
    $sheet.innerHTML = '<div class="overlay"><div class="sheet' + (keep ? '' : ' enter') + '" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1" data-type="' +
      s.type + '">' + A.SHEETS[s.type](s) + '</div></div>';
    document.body.classList.add('locked');
    const el = $sheet.querySelector('.sheet');
    el.scrollTop = top;
    if (!refocus(key) && !keep) el.focus({ preventScroll: true });
  };

  /* Typing is saved when a field loses focus. Closing by Escape or the Android
   * back button removes the field without that, so let it go first. */
  A.commitTyping = function () {
    const a = document.activeElement;
    if (!a || a === document.body) return;
    if (a.matches && a.matches('input[data-ch], textarea[data-ch]') && a.type !== 'file') {
      a.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (typeof a.blur === 'function') a.blur();
  };

  A.closeSheet = function () { A.commitTyping(); A.ui.sheet = null; A.ui.confirm = null; A.renderSheet(); };
  A.openSheet = function (s) { A.ui.sheet = s; A.renderSheet(); };

  A.message = function (title, text) { A.openSheet({ type: 'message', title, text }); };
  A.SHEETS.message = s => A.sheetHead(A.esc(s.title)) + '<div class="body"><p>' + A.esc(s.text) + '</p>' +
    '<div class="actions"><button class="btn primary" data-act="close">OK</button></div></div>';

  A.confirmBox = function (title, text, yes, fn) { A.ui.confirm = fn; A.openSheet({ type: 'confirm', title, text, yes }); };
  A.SHEETS.confirm = s => A.sheetHead(A.esc(s.title)) + '<div class="body"><p>' + A.esc(s.text) + '</p><div class="actions">' +
    '<button class="btn primary" data-act="confirm-yes">' + A.esc(s.yes) + '</button><button class="btn ghost" data-act="close">Cancel</button></div></div>';

  /* ---- Handlers every screen uses ----------------------------------------- */

  Object.assign(A.CLICK, {
    'view': el => { A.ui.view = el.dataset.v; A.ui.sheet = null; A.render(); window.scrollTo(0, 0); },
    'month': el => { const t = D.addMonths(A.ui.y, A.ui.m, Number(el.dataset.n)); A.ui.y = t.y; A.ui.m = t.m; A.render(); },
    'today': () => { A.ui.y = A.now.y; A.ui.m = A.now.m; A.render(); },
    'close': () => A.closeSheet(),
    'confirm-yes': () => { const fn = A.ui.confirm; A.closeSheet(); if (fn) fn(); A.render(); },
  });

  document.addEventListener('click', e => {
    if (e.target.classList && e.target.classList.contains('overlay')) { A.closeSheet(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || !A.CLICK[el.dataset.act]) return;
    e.preventDefault();
    A.CLICK[el.dataset.act](el, e);
  });
  document.addEventListener('change', e => {
    const el = e.target.closest('[data-ch]');
    if (el && A.CHANGE[el.dataset.ch]) A.CHANGE[el.dataset.ch](el, e);
  });
  document.addEventListener('submit', e => {
    const form = e.target.closest('[data-form]');
    if (!form || !A.FORMS[form.dataset.form]) return;
    e.preventDefault();
    A.FORMS[form.dataset.form](new FormData(form), form);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && A.ui.sheet) A.closeSheet();
    // Rows that act like buttons (the Summary's shifts) open with Enter or Space.
    const el = e.target.closest && e.target.closest('tr[data-act]');
    if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); el.click(); }
  });

  /* The Android back button: close a sheet, then go back to the calendar. */
  A.back = function () {
    A.commitTyping();
    if (A.ui.sheet) { A.closeSheet(); return true; }
    if (A.ui.view !== 'calendar') { A.ui.view = 'calendar'; A.render(); return true; }
    return false;
  };
})(window.SA = window.SA || {});
