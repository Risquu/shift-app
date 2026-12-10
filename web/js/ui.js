/* The interface: one page, five tabs, and sheets for editing.
 * Rendering is plain HTML strings; clicks, changes and form submits are
 * handled by delegation through data-act, data-ch and data-form attributes. */
(function (SA) {
  'use strict';
  const D = SA.dates, E = SA.engine, H = SA.holidays, I = SA.ical, P = SA.platform, S = SA.store;

  let state = S.load();
  // Updated when the app comes back to the front on a new day (Android keeps it open for days).
  let TODAY = D.today();
  let NOW = D.ymd(TODAY);
  const ui = { view: 'calendar', y: NOW.y, m: NOW.m, sheet: null, draft: null, imp: null, update: null, confirm: null };

  const $app = document.getElementById('app');
  const $sheet = document.getElementById('sheet-root');
  const $toast = document.getElementById('toast');

  const COLOURS = ['indigo', 'teal', 'amber', 'rose', 'green', 'violet', 'sky', 'slate'];
  const KIND_ORDER = ['rota', 'swap', 'extra', 'toil-earned', 'toil-taken'];
  const KIND_HELP = {
    'rota': 'Part of your rota, covered by your salary.',
    'swap': 'Worked in place of a rostered shift you gave away.',
    'extra': 'Picked up, or extra time: paid as additional hours or overtime.',
    'toil-earned': 'Extra time banked as TOIL, not paid now.',
    'toil-taken': 'A rostered shift you took off with TOIL: paid as if worked.',
  };

  /* ---- Helpers -------------------------------------------------------- */

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hrs = m => D.fmtHours(m);
  const shortH = m => String(Math.round(m / 60 * 100) / 100);
  const clone = o => JSON.parse(JSON.stringify(o));
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const money = x => '£' + Number(x).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function save() {
    try { S.save(state); } catch (e) { toast('Could not save: ' + e.message); }
  }
  function commit() { save(); render(); }

  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => $toast.classList.remove('show'), 3200);
  }

  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    const t = state.settings.theme;
    const dark = t === 'dark' || (t !== 'light' && darkQuery && darkQuery.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#14171c' : '#f4f3ef';
    if (window.ShiftBridge && window.ShiftBridge.setBars) window.ShiftBridge.setBars(dark ? '#14171c' : '#f4f3ef', dark);
  }
  if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);

  function tplOf(sh) { return sh.templateId ? E.templateById(state, sh.templateId) : null; }

  function chip(sh, st) {
    const t = sh.templateId ? E.templateById(st || state, sh.templateId) : null;
    const len = sh.end - sh.start;
    let text;
    if (t) text = t.code;
    else if ((sh.kind === 'extra' || sh.kind === 'toil-earned') && len <= 240) text = '+' + shortH(len) + 'h';
    else text = D.fmtTime(sh.start);
    const colour = t ? t.colour : (sh.kind === 'extra' ? 'green' : sh.kind === 'toil-earned' ? 'violet' : 'slate');
    return '<span class="chip k-' + sh.kind + '" style="--c:var(--' + (colour || 'slate') + ')">' + esc(text) + '</span>';
  }

  /* "21:45–07:45 Fri"; a block starting after its day (time added after a
   * night) names its own day: "Fri 07:45–08:45". */
  function timesText(sh) {
    const sd = D.dayOf(sh.start), ed = D.dayOf(sh.end - 1);
    const lead = sh.day != null && sd !== sh.day ? D.weekdayName(sd, true) + ' ' : '';
    return lead + D.fmtTime(sh.start) + '–' + D.fmtTime(sh.end) + (ed !== sd ? ' ' + D.weekdayName(D.dayOf(sh.end), true) : '');
  }

  function describe(sh) {
    const t = tplOf(sh);
    return esc(sh.label || (t && t.name) || 'Shift') + ' ' + timesText(sh) + ' <span class="muted">(' + E.kind(sh.kind).short + ')</span>';
  }

  /* ---- Frame ---------------------------------------------------------- */

  const ICON = {
    calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    summary: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V11M12 20V5M19 20v-6M3 20h18"/></svg>',
    toil: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    rota: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    settings: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  };
  const TABS = [['calendar', 'Calendar'], ['summary', 'Summary'], ['toil', 'TOIL'], ['rota', 'Rota'], ['settings', 'Settings']];

  /* Pay and enhancements can be switched off, leaving a rota calendar and TOIL tracker. */
  const payOn = () => state.settings.showPay !== false;

  function nav() {
    return '<nav class="tabs" aria-label="Sections">' + TABS.filter(([id]) => id !== 'summary' || payOn()).map(([id, label]) =>
      '<button class="tab' + (ui.view === id ? ' on' : '') + '" data-act="view" data-v="' + id + '" aria-label="' + label + '"' +
      (ui.view === id ? ' aria-current="page"' : '') + '>' + ICON[id] + '<span>' + label + '</span></button>').join('') + '</nav>';
  }

  function monthNav(withImport) {
    const away = ui.y !== NOW.y || ui.m !== NOW.m;
    return '<header class="top"><div class="monthnav">' +
      '<button class="icon" data-act="month" data-n="-1" aria-label="Previous month">‹</button>' +
      '<h1>' + D.monthName(ui.m) + ' ' + ui.y + '</h1>' +
      '<button class="icon" data-act="month" data-n="1" aria-label="Next month">›</button>' +
      '<span class="navbtns">' + (away ? '<button class="btn small" data-act="today">This month</button>' : '') +
      (withImport ? '<button class="btn small" data-act="import-open">Import</button>' : '') + '</span></div></header>';
  }

  function topbar(title) { return '<header class="top"><h1>' + title + '</h1></header>'; }

  function render() {
    applyTheme();
    const views = { calendar: viewCalendar, summary: viewSummary, toil: viewToil, rota: viewRota, settings: viewSettings };
    if (ui.view === 'summary' && !payOn()) ui.view = 'calendar';
    $app.innerHTML = views[ui.view]() + nav();
    renderSheet();
  }

  /* ---- Calendar ------------------------------------------------------- */

  function viewCalendar() {
    const { first, last } = D.monthRange(ui.y, ui.m);
    const gridStart = first - D.weekday(first), gridEnd = last + 6 - D.weekday(last);
    const isBH = H.checker(state.settings);
    let cells = '';
    for (let d = gridStart; d <= gridEnd; d++) {
      const shifts = E.shiftsForDay(state, d);
      const bh = isBH.info(d);
      const cls = ['day', (d < first || d > last) && 'other', D.weekday(d) >= 5 && 'wkend', bh && 'bh',
        d === TODAY && 'today', E.isChanged(state, d) && 'changed'].filter(Boolean).join(' ');
      const label = D.fmtDate(d, true) + (shifts.length ? ', ' + shifts.length + (shifts.length > 1 ? ' shifts' : ' shift') : '') +
        (bh ? ', ' + bh.name : '') + (E.isChanged(state, d) ? ', changed' : '');
      cells += '<button class="' + cls + '" data-act="day" data-d="' + d + '" aria-label="' + esc(label) + '">' +
        '<span class="num">' + D.ymd(d).d + '</span>' + shifts.map(sh => chip(sh)).join('') + '</button>';
    }
    const sum = E.monthSummary(state, ui.y, ui.m);
    return monthNav(true) + '<main>' + updateBanner() + setupCard() +
      '<div class="cal"><div class="wk">' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => '<span>' + x + '</span>').join('') +
      '</div><div class="grid">' + cells + '</div></div>' +
      '<div class="legend"><span><i class="lb"></i>Bank holiday</span><span><i class="lc"></i>Changed from the rota</span>' +
      '<span>Tap a day to change it</span></div>' + (payOn() ? monthCard(sum) + nextPayCard() : hoursCard(sum)) + '</main>';
  }

  function updateBanner() {
    const u = ui.update;
    if (!u || !u.newer) return '';
    return '<div class="banner"><span>Version ' + esc(u.latest) + ' is available.</span>' +
      '<button class="btn small" data-act="download-update">Download</button></div>';
  }

  function setupCard() {
    if (state.rota.start) return '';
    return '<section class="card"><h2>Set up your rota</h2>' +
      '<p>Enter your repeating rota and the calendar fills itself; then change single days as they happen. ' +
      'No repeating rota? Import your shifts from Quinyx each month instead.</p>' +
      '<div class="actions"><button class="btn primary" data-act="view" data-v="rota">Build my own rota</button>' +
      '<button class="btn" data-act="quick-setup">3 on, 3 off</button>' +
      '<button class="btn" data-act="import-open">Import a calendar</button></div></section>';
  }

  function monthCard(sum) {
    const t = sum.totals;
    const tiles = [['Night', t.night], ['Weekend', t.weekend], ['Bank holiday', t.bh],
      ['Additional', t.additional], ['Overtime', t.overtime]];
    return '<section class="card"><h2>' + D.monthName(sum.m) + ' in hours<small>paid ' + D.fmtDate(sum.payday) + '</small></h2>' +
      '<div class="tiles">' + tiles.map(([l, v]) => '<div class="tile"><span class="v">' + hrs(v) + '</span><span class="l">' + l + '</span></div>').join('') +
      '<div class="tile"><span class="v">' + hrs(sum.toilBalance) + '</span><span class="l">TOIL balance</span></div></div>' +
      '<button class="link" data-act="view" data-v="summary">Full summary, shift by shift</button></section>';
  }

  /* With pay switched off: just hours worked and TOIL. */
  function hoursCard(sum) {
    const t = sum.totals;
    return '<section class="card"><h2>' + D.monthName(sum.m) + '</h2><div class="tiles">' +
      '<div class="tile"><span class="v">' + hrs(t.paid) + '</span><span class="l">Hours worked</span></div>' +
      '<div class="tile"><span class="v">' + hrs(sum.toilBalance) + '</span><span class="l">TOIL balance</span></div></div></section>';
  }

  function nextPayCard() {
    const pm = E.nextPayMonth(state, TODAY);
    const f = E.payForecast(state, pm.y, pm.m);
    if (!f) return '';
    const net = f.deductions ? f.deductions.net : f.total;
    return '<section class="card"><h2>Next pay<small>' + D.fmtDate(f.payday, true) + '</small></h2>' +
      '<p><span class="big">' + money(net) + '</span> take-home</p>' +
      '<p class="small muted">' + money(f.total) + ' before deductions: salary for ' + D.monthName(D.addMonths(pm.y, pm.m, 1).m) + ' plus ' +
      D.monthName(pm.m) + '\'s enhancements and extra hours. An estimate. ' +
      '<button class="link" data-act="pay-detail" data-y="' + pm.y + '" data-m="' + pm.m + '">Details</button></p></section>';
  }

  /* ---- Day sheet ------------------------------------------------------ */

  function sheetHead(title, extra) {
    return '<header><h2 id="sheet-title">' + title + '</h2>' + (extra || '') +
      '<button class="icon x" data-act="close" aria-label="Close">×</button></header>';
  }

  function sheetDay(s) {
    const d = s.d;
    const isBH = H.checker(state.settings);
    const bh = isBH.info(d);
    const shifts = E.shiftsForDay(state, d);
    const rec = E.dayRecord(state, d);
    const changed = E.isChanged(state, d);
    const cards = shifts.map((sh, i) => shiftCard(sh, i, d, isBH)).join('') ||
      '<p class="muted">No shift' + (E.rotaShifts(state, d).length ? ' (your rota has one here, removed for this day)' : '') + '.</p>';
    const tags = (bh ? '<span class="tag bh">' + esc(bh.name) + '</span>' : '') + (changed ? '<span class="tag">Changed from the rota</span>' : '');
    const canAdjust = shifts.some(sh => sh.kind === 'rota' || sh.kind === 'swap' || sh.kind === 'extra');
    return sheetHead(D.fmtDate(d, true), tags) + '<div class="body">' + cards +
      '<div class="actions"><button class="btn" data-act="add-shift" data-d="' + d + '">Add a shift</button>' +
      (canAdjust ? '<button class="btn" data-act="early-late" data-d="' + d + '">Came in early or stayed late</button>' : '') +
      (changed ? '<button class="btn ghost" data-act="reset-day" data-d="' + d + '">Back to the rota</button>' : '') + '</div>' +
      '<label class="field"><span>Note</span><textarea data-ch="day-note" data-d="' + d + '" rows="2" placeholder="For example: swapped with a colleague">' +
      esc(rec && rec.note || '') + '</textarea></label></div>';
  }

  function shiftCard(sh, i, d, isBH) {
    const k = E.kind(sh.kind);
    const r = E.describeShift(state, sh, isBH);
    const t = tplOf(sh);
    const bits = (payOn() ? [['Night', r.night], ['Weekend', r.weekend], ['Bank holiday', r.bh], ['Sleep-in', r.sleep],
      ['Additional', r.additional], ['Overtime', r.overtime]] : [['Sleep-in', r.sleep]]).filter(b => b[1]);
    const toil = r.toil ? '<span class="tag toil">TOIL ' + (r.toil > 0 ? '+' : '−') + hrs(Math.abs(r.toil)) + '</span>' : '';
    const act = (a, label, cls) => '<button class="btn small' + (cls ? ' ' + cls : '') + '" data-act="' + a + '" data-d="' + d + '" data-i="' + i + '">' + label + '</button>';
    return '<article class="shift">' + chip(sh) + '<div class="grow">' +
      '<div class="title">' + esc(sh.label || (t && t.name) || 'Shift') + '<span class="kind">' + k.label + '</span></div>' +
      '<div class="times">' + timesText(sh) + ' · ' + hrs(k.paid ? r.paid : r.worked) + ' h' + (k.paid ? '' : ' unpaid') + '</div>' +
      '<div class="bits">' + bits.map(([l, v]) => '<span>' + l + ' ' + hrs(v) + '</span>').join('') + toil + '</div>' +
      '<div class="row-actions">' + act('edit-shift', 'Edit') +
      (sh.kind === 'rota' || sh.kind === 'swap' ? act('toil-shift', 'Take as TOIL') : '') +
      (sh.kind === 'toil-taken' ? act('untoil-shift', 'Worked it after all') : '') +
      act('remove-shift', 'Remove', 'ghost') + '</div></div></article>';
  }

  function setDayShifts(d, shifts) {
    const iso = D.isoDate(d);
    const rec = Object.assign({}, state.days[iso]);
    rec.shifts = shifts.slice().sort((a, b) => a.start - b.start).map(E.shiftToStored);
    delete rec.frozen;
    state.days[iso] = rec;
    commit();
  }

  function resetDay(d) {
    const iso = D.isoDate(d);
    const rec = Object.assign({}, state.days[iso]);
    delete rec.shifts; delete rec.frozen; delete rec.importSig;
    if (rec.note) state.days[iso] = rec; else delete state.days[iso];
    commit();
  }

  function kindRadios(selected) {
    return '<fieldset class="kinds"><legend>Counts as</legend>' + KIND_ORDER.map(k =>
      '<label class="radio"><input type="radio" name="kind" value="' + k + '" required' + (k === selected ? ' checked' : '') + '>' +
      '<span>' + E.KINDS[k].label + '<small>' + KIND_HELP[k] + '</small></span></label>').join('') + '</fieldset>';
  }

  function sheetShift(s) {
    const d = s.d;
    const sh = s.i == null ? null : E.shiftsForDay(state, d)[s.i];
    const tpls = state.templates;
    let v;
    if (sh) {
      const sd = D.dayOf(sh.start);
      v = {
        tpl: sh.templateId || '', start: D.fmtTime(sh.start), end: D.fmtTime(sh.end),
        startNext: sd > d, endNext: D.dayOf(sh.end) > sd, kind: sh.kind, label: sh.label || '',
        sleep: sh.sleep[0] ? { start: D.fmtTime(sh.sleep[0].start), end: D.fmtTime(sh.sleep[0].end) } : null,
      };
    } else {
      const t = tpls[0];
      v = {
        tpl: t ? t.id : '', start: t ? t.start : '09:00', end: t ? t.end : '17:00', startNext: false,
        endNext: t ? (!!t.nextDay || D.parseTime(t.end) <= D.parseTime(t.start)) : false,
        kind: null, label: '', sleep: t && t.sleep ? t.sleep : null,
      };
    }
    return sheetHead(sh ? 'Edit shift' : 'Add a shift', '<span class="tag">' + D.fmtDate(d) + '</span>') +
      '<form class="body" data-form="shift" data-d="' + d + '" data-i="' + (s.i == null ? '' : s.i) + '">' +
      '<label class="field"><span>Shift</span><select name="tpl" data-ch="pick-tpl"><option value="">Custom times</option>' +
      tpls.map(t => '<option value="' + esc(t.id) + '"' + (t.id === v.tpl ? ' selected' : '') + '>' + esc(t.name) + ' (' + t.start + '–' + t.end + ')</option>').join('') +
      '</select></label>' +
      '<div class="two"><label class="field"><span>Starts</span><input type="time" name="start" required value="' + v.start + '"></label>' +
      '<label class="field"><span>Ends</span><input type="time" name="end" required value="' + v.end + '"></label></div>' +
      '<label class="check"><input type="checkbox" name="endNext"' + (v.endNext ? ' checked' : '') + '><span>Ends the next day' +
      '<small>Set automatically when it ends earlier than it starts; tick it for shifts over 24 hours.</small></span></label>' +
      '<label class="check"><input type="checkbox" name="startNext"' + (v.startNext ? ' checked' : '') + '><span>Starts the day after ' +
      D.weekdayName(d) + '<small>For time added after a night shift, for example.</small></span></label>' +
      '<label class="check"><input type="checkbox" name="hasSleep"' + (v.sleep ? ' checked' : '') + '><span>Includes a sleep-in</span></label>' +
      '<div class="two"><label class="field"><span>Sleep-in from</span><input type="time" name="sleepStart" value="' + (v.sleep ? v.sleep.start : '23:00') + '"></label>' +
      '<label class="field"><span>to</span><input type="time" name="sleepEnd" value="' + (v.sleep ? v.sleep.end : '07:00') + '"></label></div>' +
      kindRadios(v.kind) +
      '<label class="field"><span>Label (optional)</span><input name="label" value="' + esc(v.label) + '" placeholder="For example: covering a colleague"></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Save</button>' +
      '<button class="btn ghost" type="button" data-act="day" data-d="' + d + '">Back</button></div></form>';
  }

  function sheetEarlyLate(s) {
    return sheetHead('Came in early or stayed late', '<span class="tag">' + D.fmtDate(s.d) + '</span>') +
      '<form class="body" data-form="earlylate" data-d="' + s.d + '">' +
      '<div class="two"><label class="field"><span>Came in early by (minutes)</span><input type="number" name="early" min="0" step="5" value="0" inputmode="numeric"></label>' +
      '<label class="field"><span>Stayed late by (minutes)</span><input type="number" name="late" min="0" step="5" value="60" inputmode="numeric"></label></div>' +
      '<fieldset class="kinds"><legend>Counts as</legend>' +
      '<label class="radio"><input type="radio" name="as" value="extra" required><span>Paid extra time<small>' + KIND_HELP.extra + '</small></span></label>' +
      '<label class="radio"><input type="radio" name="as" value="toil-earned" required><span>TOIL<small>' + KIND_HELP['toil-earned'] + '</small></span></label></fieldset>' +
      '<div class="actions"><button class="btn primary" type="submit">Add</button>' +
      '<button class="btn ghost" type="button" data-act="day" data-d="' + s.d + '">Back</button></div></form>';
  }

  /* ---- Summary -------------------------------------------------------- */

  function viewSummary() {
    const sum = E.monthSummary(state, ui.y, ui.m);
    const t = sum.totals, s = state.settings, r = s.rates;
    const line = (label, min, rate, note) => '<tr><th scope="row">' + label + (note ? '<small>' + note + '</small>' : '') +
      '</th><td>' + hrs(min) + '</td><td class="muted">' + rate + '</td></tr>';
    const weeks = state.rota.weeks || 6;
    const table = '<table class="totals"><thead><tr><th></th><th>Hours</th><th>Rate</th></tr></thead><tbody>' +
      line('Hours paid', t.paid, '', t.extra ? 'including ' + hrs(t.extra) + ' extra' : '') +
      line('Night', t.night, '+' + r.night, s.nightStart + ' to ' + s.nightEnd) +
      line('Weekend', t.weekend, '+' + r.weekend, 'Saturday and Sunday') +
      line('Bank holiday', t.bh, '+' + r.bankHoliday) +
      line('Additional hours', t.additional, '×' + r.additional, 'extra hours up to ' + s.fullTimeHours + ' a week, averaged over ' + weeks + ' weeks') +
      line('Overtime', t.overtime, '×' + r.overtime, 'over ' + s.fullTimeHours + ' a week, averaged over ' + weeks + ' weeks') +
      '<tr><th scope="row">Sleep-ins<small>' + hrs(t.sleep) + ' h asleep</small></th><td>' + t.sleepIns + '</td><td class="muted">each</td></tr>' +
      '</tbody></table>';

    const f = E.payForecast(state, ui.y, ui.m, sum);
    const pay = f ? payCard(f) : '<section class="card"><h2>Pay forecast</h2><p class="muted">Add your pay in Settings to see what the pay day should bring.</p>' +
      '<button class="btn small" data-act="view" data-v="settings">Settings</button></section>';

    const other = row => {
      const o = row.shift.start < sum.first * D.DAY ? D.addMonths(ui.y, ui.m, -1) : D.addMonths(ui.y, ui.m, 1);
      return D.monthName(o.m);
    };
    const crossing = sum.crossing.length ? '<section class="card"><h2>Shifts across the month end</h2><ul class="plain">' +
      sum.crossing.map(row => '<li>' + D.fmtDate(row.shift.day) + ', ' + timesText(row.shift) + ': <b>' + hrs(row.inside) + ' h</b> in ' +
        D.monthName(ui.m) + ', ' + hrs(row.outside) + ' h in ' + other(row) + '</li>').join('') + '</ul></section>' : '';

    const periods = sum.periods.length ? '<section class="card"><h2>Rota periods</h2><ul class="plain">' +
      sum.periods.map(p => '<li><b>' + D.fmtDate(p.first) + ' to ' + D.fmtDate(p.last) + '</b>: contract ' + hrs(p.contracted) +
        ' h; rota ' + hrs(p.planned) + ' h' + (Math.abs(p.planned - p.contracted) > 0 ? ' <span class="warn">(not the same as the contract)</span>' : '') +
        '; rostered as it stands ' + hrs(p.rostered) + ' h. Extra: additional ' + hrs(p.additional) + ' of ' + hrs(p.headroom) +
        ' h allowed, overtime ' + hrs(p.overtime) + ' h.</li>').join('') + '</ul></section>' : '';

    const rows = sum.rows.slice().sort((a, b) => a.shift.start - b.shift.start);
    const sumOf = key => rows.reduce((a, rw) => a + rw[key], 0);
    const shiftTable = rows.length ? '<section class="card"><h2>Shift by shift<small>hours in ' + D.monthName(ui.m) + '</small></h2>' +
      '<div class="scroll"><table class="shifts"><thead><tr><th>Date</th><th>Times</th><th>Type</th><th>Paid</th><th>Night</th>' +
      '<th>Wkend</th><th>BH</th><th>Extra</th></tr></thead><tbody>' +
      rows.map(rw => '<tr data-act="day" data-d="' + rw.shift.day + '"><td>' + D.fmtDate(rw.shift.day) + '</td><td>' + timesText(rw.shift) +
        (rw.outside ? ' <small>(part)</small>' : '') + '</td><td>' + E.kind(rw.shift.kind).short + '</td><td>' + hrs(rw.paid) +
        '</td><td>' + hrs(rw.night) + '</td><td>' + hrs(rw.weekend) + '</td><td>' + hrs(rw.bh) + '</td><td>' +
        hrs(rw.additional + rw.overtime) + '</td></tr>').join('') +
      '</tbody><tfoot><tr><td colspan="3">Total</td><td>' + hrs(sumOf('paid')) + '</td><td>' + hrs(sumOf('night')) + '</td><td>' +
      hrs(sumOf('weekend')) + '</td><td>' + hrs(sumOf('bh')) + '</td><td>' + hrs(sumOf('additional') + sumOf('overtime')) +
      '</td></tr></tfoot></table></div></section>' : '';

    return monthNav() + '<main>' +
      '<section class="card"><h2>Hours to check against the payslip<small>paid ' + D.fmtDate(sum.payday, true) + '</small></h2>' + table +
      (f ? '' : '<p class="small muted">Enhancements and extra hours worth ' + sum.value.toFixed(2) + ' hours at base rate.</p>') + '</section>' +
      pay +
      '<section class="card"><h2>TOIL</h2><p>Earned ' + hrs(t.toilEarned) + ' h, taken ' + hrs(t.toilTaken) +
      ' h. Balance at the end of ' + D.monthName(ui.m) + ': <b>' + hrs(sum.toilBalance) + ' h</b>.</p></section>' +
      crossing + periods + shiftTable + '</main>';
  }

  const BASIS_TEXT = {
    hourly: 'hourly rate',
    prorata: 'salary for your hours',
    fulltime: 'full-time salary',
  };

  /* Gross pay, then deductions, then take-home. */
  function payCard(f) {
    const s = state.settings;
    const row = (label, note, amount, cls) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th scope="row">' + label +
      (note ? '<small>' + note + '</small>' : '') + '</th><td>' + (amount < 0 ? '−' + money(-amount) : money(amount)) + '</td></tr>';
    const gross = f.lines.map(l => row(l.label,
      l.hours != null ? shortH(l.hours * 60) + ' h × ' + money(f.rate) + ' × ' + l.mult : (l.count != null ? l.count + ' × ' + money(s.sleepInPay) : ''),
      l.amount)).join('');
    const d = f.deductions;
    const ded = d ? d.lines.map(l => row(l.label, l.note || '', l.amount)).join('') : '';
    const notes = [];
    if (f.sleepInsMissing) notes.push('<span class="warn">Sleep-ins are not included: add the sleep-in payment in Settings.</span>');
    if (d && d.stale) notes.push('<span class="warn">Tax and NI use ' + esc(d.year) + ' rates; an app update will bring the new tax year\'s.</span>');
    notes.push('Hourly rate ' + money(f.rate) + ', from your ' + BASIS_TEXT[s.payBasis || 'prorata'] + '. ' +
      'Deductions are worked out month by month, so the payslip (which uses the tax year to date) can differ slightly.');
    return '<section class="card"><h2>Pay forecast<small>' + D.fmtDate(f.payday, true) + '</small></h2>' +
      '<table class="totals pay"><tbody>' + gross + row('<b>Gross pay</b>', '', f.total, 'sum') + ded +
      (d ? row('<b>Take-home</b>', '', d.net, 'sum') : '') + '</tbody></table>' +
      '<p class="small muted">' + notes.join(' ') + '</p></section>';
  }

  /* ---- TOIL ----------------------------------------------------------- */

  function viewToil() {
    const entries = E.toilEntries(state);
    const balance = entries.reduce((a, e) => a + e.minutes, 0);
    const list = entries.slice().reverse().map(e => '<div class="toilrow"><span class="amt ' + (e.minutes >= 0 ? 'plus' : 'minus') + '">' +
      (e.minutes >= 0 ? '+' : '−') + hrs(Math.abs(e.minutes)) + '</span><div class="grow"><div>' + D.fmtDate(e.day, true) + '</div>' +
      '<small>' + esc(e.label || (e.source === 'shift' ? E.kind(e.kind).label : (e.minutes >= 0 ? 'Earned' : 'Taken'))) +
      (e.source === 'shift' ? ' · from the calendar' : '') + '</small></div>' +
      (e.source === 'manual' ? '<button class="btn small ghost" data-act="toil-del" data-i="' + e.index + '" aria-label="Delete">Delete</button>'
        : '<button class="btn small ghost" data-act="day" data-d="' + e.day + '">Open</button>') + '</div>').join('');
    return topbar('TOIL') + '<main><section class="card"><h2>Balance</h2><p><span class="big">' + hrs(balance) + '</span> hours</p>' +
      '<p class="small muted">Time banked from the calendar (extra time marked as TOIL, shifts taken as TOIL) and entries added here, such as study at home.</p></section>' +
      '<section class="card"><h2>Add an entry</h2><form data-form="toil-add">' +
      '<div class="two"><label class="field"><span>Date</span><input type="date" name="date" required value="' + D.isoDate(TODAY) + '"></label>' +
      '<label class="field"><span>Hours</span><input type="number" name="hours" required min="0.25" step="0.25" inputmode="decimal" placeholder="1.5"></label></div>' +
      '<fieldset><legend>Type</legend><label class="radio"><input type="radio" name="type" value="earned" checked><span>Earned</span></label>' +
      '<label class="radio"><input type="radio" name="type" value="taken"><span>Taken</span></label></fieldset>' +
      '<label class="field"><span>Note</span><input name="note" placeholder="For example: stayed late"></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Add</button></div></form></section>' +
      '<section class="card"><h2>History</h2>' + (list || '<p class="muted">Nothing yet.</p>') + '</section></main>';
  }

  /* ---- Rota ----------------------------------------------------------- */

  function draft() {
    if (!ui.draft) ui.draft = { rota: clone(state.rota), templates: clone(state.templates) };
    return ui.draft;
  }
  function rotaState() {
    const dr = ui.draft || { rota: state.rota, templates: state.templates };
    return Object.assign({}, state, { rota: dr.rota, templates: dr.templates });
  }

  function cellChip(st, cell) {
    const spec = E.cellSpec(st, cell);
    if (!spec) return '·';
    const sh = E.specToShift(spec, 0, 'rota', { templateId: cell.t || null });
    return chip(sh, st);
  }

  function viewRota() {
    const st = rotaState(), r = st.rota;
    const startDay = r.start ? D.parseDate(r.start) : null;
    const heads = Array.from({ length: 7 }, (_, i) => startDay != null ? D.weekdayName(startDay + i, true) : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]);
    let rows = '';
    for (let w = 0; w < r.weeks; w++) {
      let cells = '', wk = 0;
      for (let i = 0; i < 7; i++) {
        const idx = w * 7 + i, cell = r.cells[idx], spec = E.cellSpec(st, cell);
        if (spec) wk += E.paidLength(E.specToShift(spec, 0, 'rota'));
        cells += '<button class="rcell' + (spec ? '' : ' off') + '" data-act="cell" data-i="' + idx + '" aria-label="Week ' + (w + 1) + ', ' +
          heads[i] + ': ' + esc(spec ? (spec.name || 'custom') : 'off') + '">' + cellChip(st, cell) + '</button>';
      }
      rows += '<div class="rrow"><span class="rw">W' + (w + 1) + '</span>' + cells + '<span class="rh">' + shortH(wk) + '</span></div>';
    }
    const avg = E.rotaAverage(st);
    const contract = Number(state.settings.contractHours) * 60;
    const check = r.start ? '<p>' + (Math.abs(avg - contract) < 1 ? '✓ ' : '<span class="warn">') + 'Your rota averages <b>' + hrs(avg) +
      ' h</b> a week; your contract is ' + state.settings.contractHours + ' h.' + (Math.abs(avg - contract) < 1 ? '' : '</span>') + '</p>' : '';
    const tpls = st.templates.map(t => {
      const sh = E.specToShift(t, 0, 'rota', { templateId: t.id });
      return '<div class="tpl">' + chip(sh, st) + '<div class="grow"><b>' + esc(t.name) + '</b><span class="muted">' + t.start + '–' + t.end +
        (D.dayOf(sh.end - 1) > 0 ? ' next day' : '') + (t.sleep ? ', sleep-in ' + t.sleep.start + '–' + t.sleep.end : '') +
        ' · ' + shortH(E.paidLength(sh)) + ' h paid</span></div><button class="btn small" data-act="tpl-edit" data-id="' + esc(t.id) + '">Edit</button></div>';
    }).join('');
    const bar = ui.draft ? '<div class="draftbar"><span>Unsaved changes</span><button class="btn ghost small" data-act="draft-discard">Discard</button>' +
      '<button class="btn primary small" data-act="draft-save">Save rota</button></div>' : '';
    return topbar('Rota') + '<main><section class="card"><h2>Your repeating rota</h2>' +
      '<div class="two"><label class="field"><span>Week 1 starts on</span><input type="date" data-ch="rota-start" value="' + (r.start || '') + '"></label>' +
      '<label class="field"><span>Weeks in the cycle</span><input type="number" min="1" max="12" data-ch="rota-weeks" value="' + r.weeks + '"></label>' +
      '<label class="field"><span>Contracted hours a week</span><input type="number" min="1" max="60" step="0.5" inputmode="decimal" data-ch="set" data-k="contractHours" value="' + state.settings.contractHours + '"></label></div>' +
      '<p class="small muted">Use the rota book\'s week 1 if you know it: extra hours are averaged over this cycle.</p>' +
      '<div class="rota"><div class="rrow head"><span class="rw"></span>' + heads.map(x => '<span>' + x + '</span>').join('') + '<span class="rh">h</span></div>' + rows + '</div>' +
      check + '<div class="actions"><button class="btn" data-act="quick-setup">Fill with 3 on, 3 off</button>' +
      '<button class="btn ghost" data-act="rota-clear">Clear</button></div></section>' +
      '<section class="card"><h2>Shift types</h2>' + tpls +
      '<div class="actions"><button class="btn" data-act="tpl-edit" data-id="">Add a shift type</button></div></section>' + bar + '</main>';
  }

  function sheetCell(s) {
    const dr = draft(), i = s.i;
    const st = rotaState();
    const startDay = dr.rota.start ? D.parseDate(dr.rota.start) : null;
    const dayName = startDay != null ? D.weekdayName(startDay + i % 7) : 'day ' + (i % 7 + 1);
    const cur = dr.rota.cells[i];
    const custom = cur && cur.custom ? cur.custom : { name: '', start: '09:00', end: '17:00' };
    return sheetHead('Week ' + (Math.floor(i / 7) + 1) + ', ' + dayName) + '<div class="body"><div class="pick">' +
      dr.templates.map(t => '<button class="pickrow" data-act="pick-cell" data-i="' + i + '" data-v="' + esc(t.id) + '">' +
        chip(E.specToShift(t, 0, 'rota', { templateId: t.id }), st) + ' ' + esc(t.name) + '<span class="muted">' + t.start + '–' + t.end + '</span></button>').join('') +
      '<button class="pickrow" data-act="pick-cell" data-i="' + i + '" data-v=""><span class="chip off">·</span> Off</button></div>' +
      '<h3>Or custom times</h3><form data-form="custom-cell" data-i="' + i + '">' +
      '<label class="field"><span>Name</span><input name="name" value="' + esc(custom.name || '') + '" placeholder="For example: Admin"></label>' +
      '<div class="two"><label class="field"><span>Starts</span><input type="time" name="start" required value="' + custom.start + '"></label>' +
      '<label class="field"><span>Ends</span><input type="time" name="end" required value="' + custom.end + '"></label></div>' +
      '<div class="actions"><button class="btn" type="submit">Use these times</button></div></form></div>';
  }

  function sheetTpl(s) {
    const dr = draft();
    const t = s.id ? dr.templates.find(x => x.id === s.id) : { name: '', code: '', start: '09:00', end: '17:00', colour: 'sky' };
    return sheetHead(s.id ? 'Edit shift type' : 'New shift type') + '<form class="body" data-form="tpl" data-id="' + esc(s.id || '') + '">' +
      '<label class="field"><span>Name</span><input name="name" required value="' + esc(t.name) + '" placeholder="For example: Early"></label>' +
      '<label class="field"><span>Short code for the calendar (up to 3 letters)</span><input name="code" required maxlength="3" value="' + esc(t.code) + '" placeholder="E"></label>' +
      '<div class="two"><label class="field"><span>Starts</span><input type="time" name="start" required value="' + t.start + '"></label>' +
      '<label class="field"><span>Ends</span><input type="time" name="end" required value="' + t.end + '"></label></div>' +
      '<label class="check"><input type="checkbox" name="nextDay"' + (t.nextDay ? ' checked' : '') + '><span>Ends the next day' +
      '<small>Automatic when it ends earlier than it starts; tick it for shifts over 24 hours.</small></span></label>' +
      '<label class="check"><input type="checkbox" name="hasSleep"' + (t.sleep ? ' checked' : '') + '><span>Includes a sleep-in</span></label>' +
      '<div class="two"><label class="field"><span>Sleep-in from</span><input type="time" name="sleepStart" value="' + (t.sleep ? t.sleep.start : '23:00') + '"></label>' +
      '<label class="field"><span>to</span><input type="time" name="sleepEnd" value="' + (t.sleep ? t.sleep.end : '07:00') + '"></label></div>' +
      '<label class="field"><span>Colour</span><select name="colour">' + COLOURS.map(c => '<option value="' + c + '"' + (c === t.colour ? ' selected' : '') + '>' + cap(c) + '</option>').join('') + '</select></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Done</button>' +
      (s.id ? '<button class="btn danger" type="button" data-act="tpl-delete" data-id="' + esc(s.id) + '">Delete</button>' : '') + '</div>' +
      '<p class="small muted">Changes to shift types are saved with the rota.</p></form>';
  }

  function sheetQuick() {
    const st = rotaState();
    const night = st.templates.find(t => t.id === 'night') || st.templates[0];
    const monday = TODAY - D.weekday(TODAY);
    return sheetHead('3 on, 3 off') + '<form class="body" data-form="quick">' +
      '<p class="muted">Fills a 6-week rota with blocks of three shifts and three days off.</p>' +
      '<label class="field"><span>Shift</span><select name="tpl">' + st.templates.map(t => '<option value="' + esc(t.id) + '"' +
        (night && t.id === night.id ? ' selected' : '') + '>' + esc(t.name) + ' (' + t.start + '–' + t.end + ')</option>').join('') + '</select></label>' +
      '<label class="field"><span>The first shift of any block of three</span><input type="date" name="first" required value="' + D.isoDate(TODAY) + '"></label>' +
      '<label class="field"><span>Week 1 of the rota starts on</span><input type="date" name="week1" required value="' + (st.rota.start || D.isoDate(monday)) + '">' +
      '<small>The start of the 6-week cycle in the rota book, if you know it.</small></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Fill the rota</button></div></form>';
  }

  function sheetScope() {
    return sheetHead('Change the rota from when?') + '<div class="body">' +
      '<p>Your rota is already in use. Should this change reach back into past dates?</p>' +
      '<button class="btn primary block" data-act="scope" data-v="future">From today on<small>Days before today stay as they were. Use this for a new rota.</small></button>' +
      '<button class="btn block" data-act="scope" data-v="all">Everywhere, past dates too<small>Use this to fix a mistake in the rota.</small></button></div>';
  }

  function saveDraft(scope) {
    // The rota also runs backwards from week 1, so freeze the whole past year
    // or so (days already frozen or changed are left alone).
    if (scope === 'future' && state.rota.start) E.freezeDays(state, TODAY - 400, TODAY - 1);
    state.rota = ui.draft.rota;
    state.templates = ui.draft.templates;
    ui.draft = null;
    ui.sheet = null;
    commit();
    toast('Rota saved');
  }

  /* ---- Settings ------------------------------------------------------- */

  function num(k, label, attrs, hint) {
    const v = k.split('.').reduce((o, p) => o[p], state.settings);
    return '<label class="field"><span>' + label + '</span><input type="number" data-ch="set" data-k="' + k + '" value="' +
      (v == null ? '' : v) + '" ' + (attrs || '') + ' inputmode="decimal">' + (hint ? '<small>' + hint + '</small>' : '') + '</label>';
  }

  function settingValue(k) { return k.split('.').reduce((o, p) => (o == null ? o : o[p]), state.settings); }

  function select(k, label, options) {
    const v = settingValue(k);
    return '<label class="field"><span>' + label + '</span><select data-ch="set" data-k="' + k + '">' +
      options.map(([val, text]) => '<option value="' + val + '"' + (String(v == null ? '' : v) === val ? ' selected' : '') + '>' + esc(text) + '</option>').join('') +
      '</select></label>';
  }

  function check(k, label, hint) {
    return '<label class="check"><input type="checkbox" data-ch="set" data-k="' + k + '"' + (settingValue(k) ? ' checked' : '') + '><span>' + label +
      (hint ? '<small>' + hint + '</small>' : '') + '</span></label>';
  }

  function viewSettings() {
    const s = state.settings;
    const figures = E.payFigures(state);
    const upcoming = [];
    for (const y of [NOW.y, NOW.y + 1]) for (const h of H.paidDays(y, s)) if (h.day >= TODAY && h.day < TODAY + 400) upcoming.push(h);
    const bhList = upcoming.map(h => '<div class="tpl"><div class="grow"><b>' + D.fmtDate(h.day, true) + '</b><span class="muted">' + esc(h.name) +
      '</span></div><button class="btn small ghost" data-act="bh-remove" data-iso="' + D.isoDate(h.day) + '">Remove</button></div>').join('');
    const removed = (s.removedBankHolidays || []).map(iso => '<span class="tag">' + D.fmtDate(D.parseDate(iso)) +
      ' <button class="link" data-act="bh-restore" data-iso="' + iso + '">restore</button></span>').join(' ');
    const sync = s.lastSync ? 'Last checked ' + new Date(s.lastSync).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) + '.' : '';
    const pay = payOn();
    return topbar('Settings') + '<main class="settings">' +
      '<section><h2>Pay and enhancements</h2><label class="check"><input type="checkbox" data-ch="set" data-k="showPay"' + (pay ? ' checked' : '') +
      '><span>Work out enhancements and pay<small>Turn off to use the app just as a rota calendar and TOIL tracker.</small></span></label></section>' +

      '<section><h2>Contract</h2><div class="two">' +
      num('contractHours', 'Contracted hours a week', 'min="1" max="60" step="0.5"') +
      (pay ? num('fullTimeHours', 'Overtime starts above (hours a week)', 'min="1" max="60" step="0.5"') : '') + '</div>' +
      (pay ? '<p class="small muted">Extra hours up to the overtime line count as additional hours; both are averaged over the rota cycle.</p>' : '') + '</section>' +

      (!pay ? '' : '<section><h2>Pay</h2><div class="two">' +
      select('payBasis', 'I know my', [['hourly', 'Hourly rate'], ['prorata', 'Salary for my hours (pro rata)'], ['fulltime', 'Full-time salary']]) +
      num('payAmount', 'Amount (£)', 'min="0" step="0.01" placeholder="' + ({ hourly: 'For example 13.70', fulltime: 'For example 26450' }[s.payBasis] || 'For example 25000') + '"') + '</div>' +
      (figures ? '<p class="small">= <b>' + money(figures.hourly) + '</b> an hour, <b>' + money(figures.annual) + '</b> a year for ' + s.contractHours + ' h a week, <b>' +
        money(figures.monthly) + '</b> a month.' + (s.payBasis === 'fulltime' ? ' Full time is ' + s.fullTimeHours + ' h (see Contract).' : '') + '</p>' : '') +
      '<div class="two">' + num('sleepInPay', 'Sleep-in payment, each (£)', 'min="0" step="0.01" placeholder="Optional"') +
      num('payDay', 'Pay day (day of the month)', 'min="1" max="31" step="1"', 'Moves back to the working day before when it falls at a weekend or on a bank holiday.') + '</div>' +
      '<p class="small muted">Used only for the pay forecast. Stays on this device.</p></section>' +

      '<section><h2>Deductions</h2>' +
      '<div class="two"><label class="field"><span>Tax code</span><input type="text" autocapitalize="characters" spellcheck="false" data-ch="set" data-k="taxCode" value="' +
      esc(s.taxCode || '1257L') + '"><small>From your payslip. 1257L is the usual one.</small></label>' +
      select('studentLoan', 'Student loan', [['', 'None'], ['plan1', 'Plan 1'], ['plan2', 'Plan 2'], ['plan4', 'Plan 4 (Scotland)'], ['plan5', 'Plan 5']]) + '</div>' +
      '<label class="check"><input type="checkbox" data-ch="set" data-k="postgradLoan"' + (s.postgradLoan ? ' checked' : '') + '><span>Postgraduate loan</span></label>' +
      '<div class="two">' + select('pension.type', 'Pension', [['none', 'None'], ['lgps', 'LGPS (council pension)'], ['other', 'Other workplace pension']]) +
      (s.pension.type === 'none' ? '' : num('pension.rate', s.pension.type === 'lgps' ? 'Your rate (%)' : 'Your contribution (%)', 'min="0" max="100" step="0.1" placeholder="' + (s.pension.type === 'lgps' ? 'Worked out' : 'For example 5') + '"',
        s.pension.type === 'lgps' ? 'Leave blank to work out your band from your pay, or enter the rate on your payslip.' : '')) + '</div>' +
      (s.pension.type === 'lgps' ? check('pension.fiftyFifty', '50/50 section', 'Half the contribution for half the pension.') : '') +
      (s.pension.type === 'other' ? check('pension.qualifying', 'Only on pay above £520 a month', 'Qualifying earnings, as many auto-enrolment pensions use.') +
        check('pension.reliefAtSource', 'Taken after tax (relief at source)', 'The pension firm adds the tax relief, so 80% of your contribution comes off your pay. Leave unticked if it comes off before tax.') : '') +
      '<h3>Your own deductions</h3>' +
      ((s.deductions || []).map((x, i) => '<div class="tpl"><div class="grow"><b>' + esc(x.name || 'Deduction') + '</b><span class="muted">' + money(x.amount) +
        ' a month' + (x.sacrifice ? ', before tax and NI' : '') + '</span></div><button class="btn small ghost" data-act="ded-del" data-i="' + i + '">Remove</button></div>').join('') ||
        '<p class="small muted">For example union subscriptions, or a salary sacrifice scheme.</p>') +
      '<form data-form="ded-add"><div class="two"><label class="field"><span>Name</span><input name="name" required placeholder="For example: union"></label>' +
      '<label class="field"><span>£ a month</span><input type="number" name="amount" required min="0.01" step="0.01" inputmode="decimal"></label></div>' +
      '<label class="check"><input type="checkbox" name="sacrifice"><span>Salary sacrifice<small>Comes off before tax and National Insurance.</small></span></label>' +
      '<div class="actions"><button class="btn" type="submit">Add</button></div></form>' +
      '<p class="small muted">Tax, National Insurance and student loans use ' + esc(SA.deductions.YEARS[SA.deductions.YEARS.length - 1].name) +
      ' rates for England, Wales and Northern Ireland (Scottish codes starting S use Scottish rates).</p></section>' +

      '<section><h2>Rates</h2><div class="rates">' +
      num('rates.night', 'Night (+)', 'min="0" step="0.01"') + num('rates.weekend', 'Weekend (+)', 'min="0" step="0.01"') +
      num('rates.bankHoliday', 'Bank holiday (+)', 'min="0" step="0.01"') + num('rates.additional', 'Additional hours (×)', 'min="0" step="0.01"') +
      num('rates.overtime', 'Overtime (×)', 'min="0" step="0.01"') + '</div>' +
      '<div class="two"><label class="field"><span>Night hours from</span><input type="time" data-ch="set" data-k="nightStart" value="' + s.nightStart + '"></label>' +
      '<label class="field"><span>to</span><input type="time" data-ch="set" data-k="nightEnd" value="' + s.nightEnd + '"></label></div>' +
      '<p class="small muted">Weekends run from Saturday 00:00 to Monday 00:00. Bonuses add up: a Saturday night hour earns night and weekend.</p></section>') +

      '<section><h2>Bank holidays</h2><p class="small muted">England and Wales, worked out by the app. Add one-offs such as a coronation by hand.</p>' +
      '<label class="check"><input type="checkbox" data-ch="set" data-k="bhActualWeekendDay"' + (s.bhActualWeekendDay !== false ? ' checked' : '') +
      '><span>When Christmas, Boxing Day or New Year falls at a weekend, pay the rate on that day as well as the substitute weekday</span></label>' +
      '<h3>The next 12 months</h3>' + (bhList || '<p class="muted">None.</p>') +
      (removed ? '<p class="small">Removed: ' + removed + '</p>' : '') +
      '<form data-form="bh-add" class="two"><label class="field"><span>Add a bank holiday</span><input type="date" name="date" required></label>' +
      '<div class="field"><span>&nbsp;</span><button class="btn" type="submit">Add</button></div></form></section>' +

      '<section><h2>Calendar feed</h2>' +
      '<label class="field"><span>Web calendar link (Quinyx, or any iCal link)</span><input type="text" inputmode="url" autocomplete="off" spellcheck="false" ' +
      'data-ch="set" data-k="feedUrl" value="' + esc(s.feedUrl || '') + '" placeholder="webcal://…"></label>' +
      '<p class="small muted">' + QUINYX_HELP + ' Kept only on this device. Anyone with the link can see your rota, so treat it like a password.</p>' +
      '<div class="actions"><button class="btn" data-act="sync">Compare the feed with my calendar</button>' +
      '<button class="btn ghost" data-act="open-ics">Open a calendar or backup file</button></div><p class="small muted">' + sync + '</p></section>' +

      '<section><h2>Backup</h2><p class="small muted">Everything is stored on this device only. Save a backup before changing phones or reinstalling. ' +
      'The file includes your calendar link, so keep it private.</p>' +
      '<p class="small">' + (s.lastBackup ? 'Last backup saved ' + new Date(s.lastBackup).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + '.'
        : '<span class="warn">No backup saved yet.</span>') + '</p>' +
      '<div class="actions"><button class="btn" data-act="backup-save">Save a backup file</button>' +
      '<button class="btn ghost" data-act="backup-open">Restore from a backup</button></div></section>' +

      '<section><h2>Appearance</h2><label class="field"><span>Theme</span><select data-ch="set" data-k="theme">' +
      [['system', 'Same as the device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => '<option value="' + v + '"' + (s.theme === v ? ' selected' : '') + '>' + l + '</option>').join('') +
      '</select></label></section>' +

      '<section><h2>About</h2><p>Shift Hours ' + esc(P.appVersion()) + (P.isApp() ? '' : ' (web)') + '.</p>' +
      '<div class="actions"><button class="btn" data-act="check-update">Check for updates</button></div>' +
      '<p class="small muted" id="update-status">' + (ui.update ? updateText(ui.update) : '') + '</p>' +
      '<p class="small muted">Nothing you enter leaves this device, except the calendar feed, which is fetched from its own server when you ask.</p></section>' +
      '</main>';
  }

  function updateText(u) {
    if (u.error) return esc(u.error);
    return u.newer ? 'Version ' + esc(u.latest) + ' is available.' : 'This is the latest version.';
  }

  /* ---- Import --------------------------------------------------------- */

  const QUINYX_HELP = 'In the Quinyx app: menu → MyPage → Web Calendar. Turn on "Enabled" and "Scheduled shifts", tap Generate, then Copy link.';

  function sheetImportStart() {
    const url = state.settings.feedUrl || '';
    return sheetHead('Import a calendar') + '<div class="body">' +
      '<p>Bring in your shifts from Quinyx (or any web calendar link) and check them against your calendar.</p>' +
      '<label class="field"><span>Web calendar link</span><input type="text" inputmode="url" autocomplete="off" spellcheck="false" ' +
      'data-ch="set" data-k="feedUrl" value="' + esc(url) + '" placeholder="webcal://app.quinyx.com/webcal/?id=…"></label>' +
      '<p class="small muted">' + QUINYX_HELP + ' The link stays on this phone. Anyone with it can see your rota, so keep it private.</p>' +
      '<div class="actions"><button class="btn primary" data-act="sync">Fetch my shifts</button>' +
      '<button class="btn ghost" data-act="open-ics">Open a calendar or backup file</button></div></div>';
  }

  function startImport(text) {
    let events;
    try { events = I.parse(text); } catch (e) { message('That file could not be read', e.message); return; }
    if (!events.length) { message('Nothing to compare', 'The calendar has no events in it.'); return; }
    ui.imp = { events, choices: {} };
    ui.sheet = { type: 'import' };
    render();
  }

  function sheetImport() {
    const imp = ui.imp;
    const res = I.reconcile(state, imp.events, state.settings.feedClasses);
    imp.res = res;
    // With no repeating rota, imported shifts are the rota: preselect that.
    if (!state.rota.start) for (const df of res.diffs) if (df.type === 'added' && !imp.choices[D.isoDate(df.day)]) imp.choices[D.isoDate(df.day)] = 'add-rota';
    const added = res.diffs.filter(df => df.type === 'added').length;
    const range = res.from != null && res.to >= res.from ? D.fmtDate(res.from) + ' to ' + D.fmtDate(res.to) : 'no complete days';
    const names = res.names.map(n => '<label class="field inline"><span>' + esc(n.summary || '(no title)') + ' <small>×' + n.count + '</small></span>' +
      '<select data-ch="feed-class" data-name="' + esc(n.summary) + '">' + Object.keys(I.CLASSES).map(k =>
        '<option value="' + k + '"' + (k === n.cls ? ' selected' : '') + '>' + esc(I.CLASSES[k]) + '</option>').join('') + '</select></label>').join('');
    const cards = res.diffs.map(df => {
      const iso = D.isoDate(df.day);
      const mine = df.mine.length ? df.mine.map(describe).join('<br>') : 'Nothing';
      const feed = df.imported.length ? df.imported.map(s => timesText(s) + ' <span class="muted">' + esc(s.names.join(' + ')) + '</span>').join('<br>')
        : (df.leave ? 'Leave' : 'Nothing');
      const choices = I.choicesFor(df).map(([v, l]) => '<label class="radio"><input type="radio" name="imp-' + iso + '" value="' + v +
        '" data-ch="import-choice" data-iso="' + iso + '"' + (imp.choices[iso] === v ? ' checked' : '') + '><span>' + esc(l) + '</span></label>').join('');
      return '<article class="diff"><h3>' + D.fmtDate(df.day, true) + '</h3><div class="cmp"><div><small>Your calendar</small><div>' + mine +
        '</div></div><div><small>The feed</small><div>' + feed + '</div></div></div><fieldset class="kinds">' + choices + '</fieldset></article>';
    }).join('');
    return sheetHead('Calendar feed') + '<div class="body"><p>Compared ' + range + '. ' +
      (res.diffs.length ? '<b>' + res.diffs.length + (res.diffs.length > 1 ? ' days differ' : ' day differs') + '</b> from your calendar.'
        : 'Everything matches your calendar.') + '</p>' +
      (added > 1 ? '<div class="actions"><button class="btn small" data-act="import-all-rota">Mark all ' + added + ' new shifts as rostered</button></div>' : '') + cards +
      '<details><summary>What the feed\'s entries mean</summary>' + names + '</details>' +
      '<p class="small muted">The first and last days of the feed are left out, because they can hold half a shift. Days you skip are asked about again next time.</p>' +
      '<div class="actions">' + (res.diffs.length ? '<button class="btn primary" data-act="import-apply">Apply my choices</button>' : '') +
      '<button class="btn ghost" data-act="close">Close</button></div></div>';
  }

  async function syncFeed() {
    const url = I.feedUrl(state.settings.feedUrl);
    if (!url) { toast('Paste your web calendar link first.'); return; }
    toast('Fetching the calendar…');
    let text;
    try {
      text = await P.fetchText(url);
    } catch (e) {
      if (!P.isApp() && e instanceof TypeError) {
        message('The browser blocked it', 'The calendar server does not let web pages read it. This works in the Android app. Here, save the calendar as a file and use "Open a calendar or backup file".');
      } else message('Could not fetch the calendar', e.message);
      return;
    }
    state.settings.lastSync = new Date().toISOString();
    save();
    startImport(text);
  }

  /* ---- Small sheets ---------------------------------------------------- */

  function message(title, text) { ui.sheet = { type: 'message', title, text }; renderSheet(); }
  function sheetMessage(s) {
    return sheetHead(esc(s.title)) + '<div class="body"><p>' + esc(s.text) + '</p><div class="actions"><button class="btn primary" data-act="close">OK</button></div></div>';
  }

  function confirmBox(title, text, yes, fn) { ui.confirm = fn; ui.sheet = { type: 'confirm', title, text, yes }; renderSheet(); }
  function sheetConfirm(s) {
    return sheetHead(esc(s.title)) + '<div class="body"><p>' + esc(s.text) + '</p><div class="actions">' +
      '<button class="btn primary" data-act="confirm-yes">' + esc(s.yes) + '</button><button class="btn ghost" data-act="close">Cancel</button></div></div>';
  }

  const SHEETS = {
    day: sheetDay, shift: sheetShift, earlylate: sheetEarlyLate, cell: sheetCell, tpl: sheetTpl, quick: sheetQuick,
    scope: sheetScope, import: sheetImport, importstart: sheetImportStart, message: sheetMessage, confirm: sheetConfirm,
  };

  function renderSheet() {
    const s = ui.sheet;
    if (!s) { $sheet.innerHTML = ''; document.body.classList.remove('locked'); return; }
    const keep = $sheet.querySelector('.sheet');
    const top = keep && keep.dataset.type === s.type ? keep.scrollTop : 0;
    $sheet.innerHTML = '<div class="overlay"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1" data-type="' +
      s.type + '">' + SHEETS[s.type](s) + '</div></div>';
    document.body.classList.add('locked');
    const el = $sheet.querySelector('.sheet');
    el.scrollTop = top;
    if (!top) el.focus({ preventScroll: true });
  }

  /* Typing is saved when a field loses focus. Closing by Escape or the Android
   * back button removes the field without that, so let it go first. */
  function commitTyping() {
    const a = document.activeElement;
    if (!a || a === document.body) return;
    if (a.matches && a.matches('input[data-ch], textarea[data-ch]') && a.type !== 'file') {
      a.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (typeof a.blur === 'function') a.blur();
  }

  function closeSheet() { commitTyping(); ui.sheet = null; ui.confirm = null; renderSheet(); }
  function openSheet(s) { ui.sheet = s; renderSheet(); }

  /* ---- Events ----------------------------------------------------------- */

  const num_ = el => Number(el.dataset.d);
  const idx = el => Number(el.dataset.i);
  function editDay(el, fn) {
    const d = num_(el);
    const list = E.shiftsForDay(state, d);
    fn(list, idx(el));
    setDayShifts(d, list);
  }

  const CLICK = {
    'view': el => { ui.view = el.dataset.v; ui.sheet = null; render(); window.scrollTo(0, 0); },
    'month': el => { const t = D.addMonths(ui.y, ui.m, Number(el.dataset.n)); ui.y = t.y; ui.m = t.m; render(); },
    'today': () => { ui.y = NOW.y; ui.m = NOW.m; render(); },
    'close': () => closeSheet(),
    'day': el => openSheet({ type: 'day', d: num_(el) }),
    'add-shift': el => openSheet({ type: 'shift', d: num_(el), i: null }),
    'edit-shift': el => openSheet({ type: 'shift', d: num_(el), i: idx(el) }),
    'early-late': el => openSheet({ type: 'earlylate', d: num_(el) }),
    'toil-shift': el => editDay(el, (list, i) => { list[i] = Object.assign({}, list[i], { kind: 'toil-taken' }); }),
    'untoil-shift': el => editDay(el, (list, i) => { list[i] = Object.assign({}, list[i], { kind: 'rota' }); }),
    'remove-shift': el => editDay(el, (list, i) => { list.splice(i, 1); }),
    'reset-day': el => resetDay(num_(el)),
    'quick-setup': () => openSheet({ type: 'quick' }),
    'cell': el => openSheet({ type: 'cell', i: idx(el) }),
    'pick-cell': el => { draft().rota.cells[idx(el)] = el.dataset.v ? { t: el.dataset.v } : null; closeSheet(); render(); },
    'rota-clear': () => { const dr = draft(); dr.rota.cells = dr.rota.cells.map(() => null); render(); },
    'tpl-edit': el => openSheet({ type: 'tpl', id: el.dataset.id || null }),
    'tpl-delete': el => {
      const dr = draft(), id = el.dataset.id;
      const used = dr.rota.cells.filter(c => c && c.t === id).length;
      confirmBox('Delete this shift type?', used ? 'It is used ' + used + (used > 1 ? ' times' : ' time') + ' in the rota; those days will become days off.' : 'It is not used in the rota.', 'Delete', () => {
        dr.templates = dr.templates.filter(t => t.id !== id);
        dr.rota.cells = dr.rota.cells.map(c => (c && c.t === id ? null : c));
      });
    },
    'draft-discard': () => { ui.draft = null; render(); },
    'draft-save': () => {
      const dr = ui.draft;
      if (!dr) return;
      if (!dr.rota.start) { toast('Set the date week 1 starts first.'); return; }
      if (state.rota.start && D.parseDate(state.rota.start) < TODAY) openSheet({ type: 'scope' });
      else saveDraft('all');
    },
    'scope': el => saveDraft(el.dataset.v),
    'toil-del': el => confirmBox('Delete this entry?', 'It will come off your TOIL balance.', 'Delete', () => { state.toil.splice(idx(el), 1); save(); }),
    'bh-remove': el => {
      const s = state.settings, iso = el.dataset.iso;
      s.extraBankHolidays = (s.extraBankHolidays || []).filter(x => x !== iso);
      if (H.paidDays(D.ymd(D.parseDate(iso)).y, s).some(h => D.isoDate(h.day) === iso)) s.removedBankHolidays = (s.removedBankHolidays || []).concat([iso]);
      commit();
    },
    'bh-restore': el => { const s = state.settings; s.removedBankHolidays = (s.removedBankHolidays || []).filter(x => x !== el.dataset.iso); commit(); },
    'sync': () => {
      // Use the link as typed, even if the field hasn't been left yet.
      const input = document.querySelector('input[data-k="feedUrl"]');
      if (input && input.value.trim() !== (state.settings.feedUrl || '')) { state.settings.feedUrl = input.value.trim(); save(); }
      syncFeed();
    },
    'import-open': () => openSheet({ type: 'importstart' }),
    'ded-del': el => { state.settings.deductions.splice(idx(el), 1); commit(); },
    'pay-detail': el => { ui.y = Number(el.dataset.y); ui.m = Number(el.dataset.m); ui.view = 'summary'; render(); window.scrollTo(0, 0); },
    'import-all-rota': () => {
      for (const df of ui.imp.res.diffs) if (df.type === 'added') ui.imp.choices[D.isoDate(df.day)] = 'add-rota';
      renderSheet();
    },
    'open-ics': () => document.getElementById('ics-file').click(),
    'import-apply': () => {
      const imp = ui.imp;
      let n = 0;
      for (const df of imp.res.diffs) {
        const c = imp.choices[D.isoDate(df.day)];
        if (!c) continue;
        I.applyDecision(state, df, c);
        n++;
      }
      imp.choices = {};
      commit();
      toast(n ? 'Applied ' + n + (n > 1 ? ' changes' : ' change') : 'Choose what to do for each day first.');
    },
    'backup-save': () => {
      state.settings.lastBackup = new Date().toISOString();
      save();
      P.saveFile('shift-hours-backup-' + D.isoDate(TODAY) + '.json', 'application/json', S.exportText(state));
      render();
    },
    'backup-open': () => document.getElementById('backup-file').click(),
    'check-update': () => {
      const el = document.getElementById('update-status');
      if (el) el.textContent = 'Checking…';
      P.checkForUpdate().then(u => { ui.update = u; render(); }).catch(e => { ui.update = { error: e.message }; render(); });
    },
    'download-update': () => { if (ui.update && ui.update.url) P.openUrl(ui.update.url); },
    'confirm-yes': () => { const fn = ui.confirm; closeSheet(); if (fn) fn(); render(); },
  };

  function readFile(input, fn) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const r = new FileReader();
    r.onload = () => fn(String(r.result));
    r.onerror = () => message('Could not read the file', String(r.error));
    r.readAsText(file);
  }

  const CHANGE = {
    'set': el => {
      const path = el.dataset.k.split('.');
      let v;
      if (el.type === 'checkbox') v = el.checked;
      else if (el.type === 'number') {
        if (el.value === '') {
          if (!['payAmount', 'sleepInPay', 'pension.rate'].includes(el.dataset.k)) { render(); return; } // required: put it back
          v = null;
        } else { v = Number(el.value); if (!isFinite(v) || v < 0) { render(); return; } }
      } else v = el.value.trim();
      if (el.dataset.k === 'taxCode') {
        v = v.toUpperCase();
        if (!SA.deductions.parseCode(v)) { toast('Tax code not recognised: check your payslip, for example 1257L.'); render(); return; }
      }
      let o = state.settings;
      for (let j = 0; j < path.length - 1; j++) o = o[path[j]];
      o[path[path.length - 1]] = v;
      commit();
    },
    'day-note': el => {
      const iso = D.isoDate(num_(el));
      const rec = Object.assign({}, state.days[iso]);
      const note = el.value.trim();
      if (note) rec.note = note; else delete rec.note;
      if (Object.keys(rec).length) state.days[iso] = rec; else delete state.days[iso];
      save();
    },
    'rota-start': el => { draft().rota.start = el.value || null; render(); },
    'rota-weeks': el => {
      const dr = draft();
      const w = Math.max(1, Math.min(12, Math.round(Number(el.value) || 6)));
      const cells = dr.rota.cells.slice(0, w * 7);
      while (cells.length < w * 7) cells.push(null);
      dr.rota.weeks = w; dr.rota.cells = cells;
      render();
    },
    'pick-tpl': el => {
      const f = el.form, t = E.templateById(state, el.value);
      if (!t) return;
      f.start.value = t.start; f.end.value = t.end;
      f.endNext.checked = !!t.nextDay || D.parseTime(t.end) <= D.parseTime(t.start);
      f.hasSleep.checked = !!t.sleep;
      if (t.sleep) { f.sleepStart.value = t.sleep.start; f.sleepEnd.value = t.sleep.end; }
    },
    'feed-class': el => {
      state.settings.feedClasses = Object.assign({}, state.settings.feedClasses, { [el.dataset.name]: el.value });
      save(); renderSheet();
    },
    'import-choice': el => { ui.imp.choices[el.dataset.iso] = el.value; },
    // One picker for both: a backup is JSON, a calendar is iCalendar text.
    'ics-file': el => readFile(el, text => (/^\s*\{/.test(text) ? restoreBackup(text) : startImport(text))),
    'backup-file': el => readFile(el, restoreBackup),
  };

  function restoreBackup(text) {
    let next;
    try { next = S.importText(text); } catch (e) { message('That is not a backup', e.message); return; }
    confirmBox('Restore this backup?', 'Everything on this device will be replaced by the backup.', 'Restore', () => {
      state = next; save(); toast('Backup restored');
    });
  }

  const FORMS = {
    'shift': (f, form) => {
      const d = Number(form.dataset.d), i = form.dataset.i === '' ? null : Number(form.dataset.i);
      const tplId = f.get('tpl') || null, t = tplId ? E.templateById(state, tplId) : null;
      const spec = { start: f.get('start'), end: f.get('end'), nextDay: !!f.get('endNext') };
      if (f.get('hasSleep')) spec.sleep = { start: f.get('sleepStart'), end: f.get('sleepEnd') };
      const same = t && t.start === spec.start && t.end === spec.end;
      const sh = E.specToShift(spec, d + (f.get('startNext') ? 1 : 0), f.get('kind'), {
        templateId: same ? t.id : null, label: (f.get('label') || '').trim() || (same ? '' : (t ? t.name + ' (changed times)' : '')),
      });
      sh.day = d;
      const list = E.shiftsForDay(state, d);
      if (i == null) list.push(sh); else list[i] = sh;
      ui.sheet = { type: 'day', d };
      setDayShifts(d, list);
    },
    'earlylate': (f, form) => {
      const d = Number(form.dataset.d);
      const early = Math.max(0, Math.round(Number(f.get('early')) || 0)), late = Math.max(0, Math.round(Number(f.get('late')) || 0));
      const kind = f.get('as');
      const list = E.shiftsForDay(state, d);
      const main = list.find(s => s.kind === 'rota' || s.kind === 'swap' || s.kind === 'extra');
      if (!main || (!early && !late)) { toast('Nothing to add.'); return; }
      if (early) list.push({ day: d, start: main.start - early, end: main.start, sleep: [], kind, label: 'Came in early', templateId: null });
      if (late) list.push({ day: d, start: main.end, end: main.end + late, sleep: [], kind, label: 'Stayed late', templateId: null });
      ui.sheet = { type: 'day', d };
      setDayShifts(d, list);
    },
    'quick': f => {
      const dr = draft();
      const tpl = f.get('tpl'), first = D.parseDate(f.get('first')), week1 = D.parseDate(f.get('week1'));
      dr.rota.start = D.isoDate(week1);
      dr.rota.weeks = 6;
      dr.rota.cells = Array.from({ length: 42 }, (_, i) => (D.mod(week1 + i - first, 6) < 3 ? { t: tpl } : null));
      ui.sheet = null;
      if (!state.rota.start) saveDraft('all');
      else { ui.view = 'rota'; render(); }
    },
    'custom-cell': (f, form) => {
      draft().rota.cells[Number(form.dataset.i)] = { custom: { name: (f.get('name') || '').trim() || 'Custom', start: f.get('start'), end: f.get('end') } };
      closeSheet(); render();
    },
    'tpl': (f, form) => {
      const dr = draft(), id = form.dataset.id;
      const t = {
        id: id || 'tpl' + Date.now().toString(36), name: f.get('name').trim(), code: f.get('code').trim().slice(0, 3),
        start: f.get('start'), end: f.get('end'), colour: f.get('colour'),
      };
      if (f.get('nextDay')) t.nextDay = true;
      if (f.get('hasSleep')) t.sleep = { start: f.get('sleepStart'), end: f.get('sleepEnd') };
      const at = dr.templates.findIndex(x => x.id === t.id);
      if (at >= 0) dr.templates[at] = t; else dr.templates.push(t);
      closeSheet(); render();
    },
    'toil-add': (f, form) => {
      const minutes = Math.round(Number(f.get('hours')) * 60);
      if (!(minutes > 0)) { toast('Enter the hours.'); return; }
      state.toil.push({ date: f.get('date'), minutes, type: f.get('type'), note: (f.get('note') || '').trim() });
      form.reset();
      commit();
      toast('Added');
    },
    'ded-add': (f, form) => {
      const amount = Math.round(Number(f.get('amount')) * 100) / 100;
      if (!(amount > 0)) { toast('Enter the amount.'); return; }
      state.settings.deductions = (state.settings.deductions || []).concat([{ name: (f.get('name') || '').trim(), amount, sacrifice: !!f.get('sacrifice') }]);
      form.reset();
      commit();
    },
    'bh-add': f => {
      const s = state.settings, iso = f.get('date');
      if (!iso) return;
      s.removedBankHolidays = (s.removedBankHolidays || []).filter(x => x !== iso);
      if (!(s.extraBankHolidays || []).includes(iso)) s.extraBankHolidays = (s.extraBankHolidays || []).concat([iso]).sort();
      commit();
    },
  };

  document.addEventListener('click', e => {
    if (e.target.classList && e.target.classList.contains('overlay')) { closeSheet(); return; }
    const el = e.target.closest('[data-act]');
    if (!el || !CLICK[el.dataset.act]) return;
    e.preventDefault();
    CLICK[el.dataset.act](el, e);
  });
  document.addEventListener('change', e => {
    const el = e.target.closest('[data-ch]');
    if (el && CHANGE[el.dataset.ch]) CHANGE[el.dataset.ch](el, e);
  });
  document.addEventListener('submit', e => {
    const form = e.target.closest('[data-form]');
    if (!form || !FORMS[form.dataset.form]) return;
    e.preventDefault();
    FORMS[form.dataset.form](new FormData(form), form);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.sheet) closeSheet(); });
  // Day notes save as they are typed.
  document.addEventListener('input', e => {
    const el = e.target.closest && e.target.closest('textarea[data-ch="day-note"]');
    if (el) CHANGE['day-note'](el);
  });

  /* The Android back button: close a sheet, then go back to the calendar. */
  function back() {
    commitTyping();
    if (ui.sheet) { closeSheet(); return true; }
    if (ui.view !== 'calendar') { ui.view = 'calendar'; render(); return true; }
    return false;
  }

  // Back in front on a new day: move "today" (and the calendar, if it was on this month).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || D.today() === TODAY) return;
    const onThisMonth = ui.y === NOW.y && ui.m === NOW.m;
    TODAY = D.today();
    NOW = D.ymd(TODAY);
    if (onThisMonth) { ui.y = NOW.y; ui.m = NOW.m; }
    render();
  });

  render();

  if (P.isApp() && Date.now() - (state.settings.lastUpdateCheck || 0) > 864e5) {
    P.checkForUpdate().then(u => {
      state.settings.lastUpdateCheck = Date.now();
      save();
      if (u.newer) { ui.update = u; render(); }
    }).catch(() => { /* offline, or no release yet */ });
  }

  SA.ui = { back, importText: startImport, state: () => state, reload: () => { state = S.load(); render(); } };
})(window.SA = window.SA || {});
