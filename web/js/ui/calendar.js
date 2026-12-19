/* The calendar, its month cards, and the day sheet with its shift editors. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine, H = SA.holidays;
  const esc = A.esc, hrs = A.hrs, money = A.money;

  const KIND_ORDER = ['rota', 'swap', 'extra', 'toil-earned', 'toil-taken'];
  const KIND_HELP = {
    'rota': 'Part of your rota.',
    'swap': 'In place of a shift you gave away.',
    'extra': 'Paid as additional hours or overtime.',
    'toil-earned': 'Banked, not paid.',
    'toil-taken': 'Paid as if worked.',
  };

  /* ---- The month -------------------------------------------------------- */

  /* Shifts from the day before that run into this day, of shift types set to
   * show on both days (sleep-ins). Shown only; the hours stay with the day the
   * shift starts. */
  function carriedOver(state, d) {
    return E.shiftsForDay(state, d - 1).filter(sh => {
      const t = sh.templateId ? E.templateById(state, sh.templateId) : null;
      return t && t.bothDays && D.dayOf(sh.end - 1) >= d;
    });
  }
  const carriedText = sh => { const t = A.tplOf(sh); return (sh.label || (t && t.name) || 'shift') + ' continues until ' + D.fmtTime(sh.end); };

  A.VIEWS.calendar = function () {
    const ui = A.ui, state = A.state;
    const { first, last } = D.monthRange(ui.y, ui.m);
    const gridStart = first - D.weekday(first), gridEnd = last + 6 - D.weekday(last);
    const isBH = H.checker(state.settings);
    let cells = '';
    for (let d = gridStart; d <= gridEnd; d++) {
      const shifts = E.shiftsForDay(state, d);
      const carried = carriedOver(state, d);
      const bh = isBH.info(d);
      const changed = E.isChanged(state, d);
      const rec = E.dayRecord(state, d);
      const note = !!(rec && rec.note);
      const cls = ['day', (d < first || d > last) && 'other', D.weekday(d) >= 5 && 'wkend', bh && 'bh',
        d === A.today && 'today', changed && 'changed'].filter(Boolean).join(' ');
      const label = D.fmtDate(d, true) + carried.map(sh => ', ' + carriedText(sh)).join('') + (shifts.length ? ', ' + shifts.map(sh => { const t = A.tplOf(sh); return (sh.label || (t && t.name) || 'shift') + ' ' + A.timesText(sh); }).join(', ') : '') +
        (bh ? ', ' + bh.name : '') + (changed ? ', changed' : '') + (note ? ', has a note' : '');
      cells += '<button class="' + cls + '" data-act="day" data-d="' + d + '" aria-label="' + esc(label) + '">' +
        '<span class="num">' + D.ymd(d).d + (note ? '<i class="notemark" aria-hidden="true"></i>' : '') + '</span>' + carried.map(sh => A.chip(sh, null, 'cont')).join('') + shifts.map(sh => A.chip(sh)).join('') + '</button>';
    }
    const sum = E.monthSummary(state, ui.y, ui.m);
    return A.monthNav('<button class="btn small" data-act="import-open">Import</button>') + '<main>' + updateBanner() + setupCard() +
      '<div class="cal"><div class="wk">' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => '<span>' + x + '</span>').join('') +
      '</div><div class="grid">' + cells + '</div></div>' +
      '<div class="legend"><span><i class="lb"></i>Bank holiday</span><span><i class="lc"></i>Changed from the rota</span><span><i class="ln"></i>Note</span>' +
      '<span>Tap a day to change it</span></div>' + (A.payOn() ? monthCard(sum) + nextPayCard() : hoursCard(sum)) + '</main>';
  };

  function updateBanner() {
    const u = A.ui.update;
    if (!u || !u.newer) return '';
    return '<div class="banner"><span>Version ' + esc(u.latest) + ' is available.</span>' +
      '<button class="btn small" data-act="download-update">Download and install</button></div>';
  }

  function setupCard() {
    if (A.state.rota.start) return '';
    return '<section class="card"><h2>Set up your rota</h2>' +
      '<p>Enter your repeating rota and the calendar fills itself. No fixed rota? Import from Quinyx each month.</p>' +
      '<div class="actions"><button class="btn primary" data-act="view" data-v="rota">Build my own rota</button>' +
      '<button class="btn" data-act="quick-setup">3 on, 3 off</button>' +
      '<button class="btn" data-act="import-open">Import a calendar</button></div></section>';
  }

  function monthCard(sum) {
    const t = sum.totals;
    const tiles = A.enhOn() ? [['Night', t.night], ['Weekend', t.weekend], ['Bank holiday', t.bh], ['Additional', t.additional], ['Overtime', t.overtime]]
      : [['Hours worked', t.paid], ['Additional', t.additional], ['Overtime', t.overtime]];
    return '<section class="card"><h2>' + D.monthName(sum.m) + ' in hours<small>on the ' + D.monthName(D.ymd(sum.payday).m) + ' payslip</small></h2>' +
      '<div class="tiles">' + tiles.map(([l, v]) => '<div class="tile"><span class="v">' + hrs(v) + '</span><span class="l">' + l + '</span></div>').join('') +
      '<div class="tile"><span class="v">' + hrs(sum.toilBalance) + '</span><span class="l">TOIL balance</span></div></div>' +
      '<button class="link" data-act="view" data-v="summary">Full summary</button></section>';
  }

  /* With pay switched off: just hours worked and TOIL. */
  function hoursCard(sum) {
    return '<section class="card"><h2>' + D.monthName(sum.m) + '</h2><div class="tiles">' +
      '<div class="tile"><span class="v">' + hrs(sum.totals.paid) + '</span><span class="l">Hours worked</span></div>' +
      '<div class="tile"><span class="v">' + hrs(sum.toilBalance) + '</span><span class="l">TOIL balance</span></div></div></section>';
  }

  function nextPayCard() {
    const pm = E.nextPayMonth(A.state, A.today);
    const f = E.payForecast(A.state, pm.y, pm.m);
    if (!f) return '';
    const net = f.deductions ? f.deductions.net : f.total;
    return '<section class="card"><h2>Next pay<small>' + D.fmtDate(f.payday, true) + '</small></h2>' +
      '<p><span class="big">' + money(net) + '</span> take-home</p>' +
      '<p class="small muted">' + money(f.total) + ' before deductions. An estimate. ' +
      '<button class="link" data-act="pay-detail" data-y="' + pm.y + '" data-m="' + pm.m + '">Details</button></p></section>';
  }

  /* ---- A day ------------------------------------------------------------- */

  A.SHEETS.day = function (s) {
    const d = s.d, state = A.state;
    const isBH = H.checker(state.settings);
    const bh = isBH.info(d);
    const shifts = E.shiftsForDay(state, d);
    const rec = E.dayRecord(state, d);
    const changed = E.isChanged(state, d);
    const cards = shifts.map((sh, i) => shiftCard(sh, i, d, isBH)).join('') ||
      '<p class="muted">No shift' + (E.rotaShifts(state, d).length ? ' (removed from the rota)' : '') + '.</p>';
    const tags = (bh ? '<span class="tag bh">' + esc(bh.name) + '</span>' : '') + (changed ? '<span class="tag">Changed from the rota</span>' : '');
    const canAdjust = shifts.some(sh => sh.kind === 'rota' || sh.kind === 'swap' || sh.kind === 'extra');
    const canShorten = shifts.some(sh => sh.kind === 'rota' || sh.kind === 'swap');
    const carried = carriedOver(state, d).map(sh => '<p class="small muted">' + esc(carriedText(sh)) + ', from the day before. Its hours count on that day.</p>').join('');
    return A.sheetHead(D.fmtDate(d, true), tags) + '<div class="body">' + carried + cards + owedNote(d) +
      '<div class="actions grid2">' +
      (canAdjust ? '<button class="btn" data-act="early-late" data-d="' + d + '">Came in early or stayed late</button>' : '') +
      (canShorten ? '<button class="btn" data-act="short" data-d="' + d + '">Left early or started late</button>' : '') +
      '<button class="btn" data-act="add-shift" data-d="' + d + '">Add a shift</button>' +
      (changed ? '<button class="btn ghost" data-act="reset-day" data-d="' + d + '">Back to the rota</button>' : '') + '</div>' +
      '<label class="field"><span>Notes</span><textarea data-ch="day-note" data-d="' + d + '" rows="2" placeholder="e.g. swapped with a colleague">' +
      esc(rec && rec.note || '') + '</textarea></label></div>';
  };

  /* Hours short of the rota on this day, and what's owed over the rota period. */
  function owedNote(d) {
    const b = E.dayBalance(A.state, d);
    if (b.diff >= 0) return '';
    const st = A.state;
    let period = '';
    if (st.rota.start) {
      const p = E.periodSummary(st, E.periodIndex(st, d));
      period = p.owed ? ' Owed this rota period: <b>' + hrs(p.owed) + ' h</b>.' : ' Made up elsewhere this rota period.';
    }
    return '<p class="callout">' + hrs(-b.diff) + ' h short of your rota.' + period + '</p>';
  }

  function shiftCard(sh, i, d, isBH) {
    const k = E.kind(sh.kind);
    const r = E.describeShift(A.state, sh, isBH);
    const t = A.tplOf(sh);
    const bits = (A.payOn() ? [['Night', r.night], ['Weekend', r.weekend], ['Bank holiday', r.bh], ['Sleep-in', r.sleep],
      ['Additional', r.additional], ['Overtime', r.overtime]] : [['Sleep-in', r.sleep]]).filter(b => b[1]); // zero when enhancements are off
    const toil = r.toil ? '<span class="tag toil">TOIL ' + (r.toil > 0 ? '+' : '−') + hrs(Math.abs(r.toil)) + '</span>' : '';
    const act = (a, label, cls) => '<button class="btn small' + (cls ? ' ' + cls : '') + '" data-act="' + a + '" data-d="' + d + '" data-i="' + i + '">' + label + '</button>';
    return '<article class="shift">' + A.chip(sh) + '<div class="grow">' +
      '<div class="title">' + esc(sh.label || (t && t.name) || 'Shift') + '<span class="kind">' + k.label + '</span></div>' +
      '<div class="times">' + A.timesText(sh) + ' · ' + hrs(k.paid ? r.paid : r.worked) + ' h' + (k.paid ? '' : ' unpaid') + '</div>' +
      '<div class="bits">' + bits.map(([l, v]) => '<span>' + l + ' ' + hrs(v) + '</span>').join('') + toil + '</div>' +
      '<div class="row-actions">' + act('edit-shift', 'Edit') +
      (sh.kind === 'rota' || sh.kind === 'swap' ? act('toil-shift', 'Take as TOIL') : '') +
      (sh.kind === 'toil-taken' ? act('untoil-shift', 'Worked it after all') : '') +
      act('remove-shift', 'Remove', 'ghost') + '</div></div></article>';
  }

  /* Would any of the new shifts overlap one already on the day (skipping index skip, being replaced)? */
  function overlaps(list, added, skip) {
    return added.some(a => list.some((b, j) => j !== skip && a.start < b.end && b.start < a.end));
  }

  /* Write a day's shifts (without saving: callers go through A.undoable). */
  function writeDay(d, shifts) { E.setDayShifts(A.state, d, shifts); }

  function editDay(el, label, fn) {
    const d = A.dayOf(el);
    A.undoable(label, () => {
      const list = E.shiftsForDay(A.state, d);
      fn(list, A.idx(el));
      writeDay(d, list);
    });
  }

  function kindRadios(selected) {
    return '<fieldset class="kinds"><legend>Counts as</legend>' + KIND_ORDER.map(k =>
      '<label class="radio"><input type="radio" name="kind" value="' + k + '" required' + (k === selected ? ' checked' : '') + '>' +
      '<span>' + E.KINDS[k].label + '<small>' + KIND_HELP[k] + '</small></span></label>').join('') + '</fieldset>';
  }

  A.SHEETS.shift = function (s) {
    const d = s.d;
    const sh = s.i == null ? null : E.shiftsForDay(A.state, d)[s.i];
    const tpls = A.state.templates;
    let v;
    if (sh) {
      const sd = D.dayOf(sh.start);
      v = {
        tpl: sh.templateId || '', start: D.fmtTime(sh.start), end: D.fmtTime(sh.end),
        startNext: sd > d, endNext: sh.end - sh.start > D.DAY, kind: sh.kind, label: sh.label || '',
        sleep: sh.sleep[0] ? { start: D.fmtTime(sh.sleep[0].start), end: D.fmtTime(sh.sleep[0].end) } : null,
      };
    } else {
      const t = tpls[0];
      v = {
        tpl: t ? t.id : '', start: t ? t.start : '09:00', end: t ? t.end : '17:00', startNext: false,
        endNext: t ? (!!t.nextDay && D.parseTime(t.end) > D.parseTime(t.start)) : false,
        kind: null, label: '', sleep: t && t.sleep ? t.sleep : null,
      };
    }
    return A.sheetHead(sh ? 'Edit shift' : 'Add a shift', '<span class="tag">' + D.fmtDate(d) + '</span>') +
      '<form class="body" data-form="shift" data-d="' + d + '" data-i="' + (s.i == null ? '' : s.i) + '">' +
      '<label class="field"><span>Shift</span><select name="tpl" data-ch="pick-tpl"><option value="">Custom times</option>' +
      tpls.map(t => '<option value="' + esc(t.id) + '"' + (t.id === v.tpl ? ' selected' : '') + '>' + esc(t.name) + ' (' + t.start + '–' + t.end + ')</option>').join('') +
      '</select></label>' +
      '<div class="two"><label class="field"><span>Starts</span><input type="time" name="start" required value="' + v.start + '"></label>' +
      '<label class="field"><span>Ends</span><input type="time" name="end" required value="' + v.end + '"></label></div>' +
      '<label class="check"><input type="checkbox" name="endNext"' + (v.endNext ? ' checked' : '') + '><span>Over 24 hours' +
      '<small>Overnight shifts need no tick.</small></span></label>' +
      '<label class="check"><input type="checkbox" name="startNext"' + (v.startNext ? ' checked' : '') + '><span>Starts after midnight, on ' +
      D.weekdayName(d + 1) + '</span></label>' +
      '<label class="check"><input type="checkbox" name="hasSleep"' + (v.sleep ? ' checked' : '') + '><span>Includes a sleep-in</span></label>' +
      '<div class="two sleepfields"><label class="field"><span>Sleep-in from</span><input type="time" name="sleepStart" value="' + (v.sleep ? v.sleep.start : '23:00') + '"></label>' +
      '<label class="field"><span>to</span><input type="time" name="sleepEnd" value="' + (v.sleep ? v.sleep.end : '07:00') + '"></label></div>' +
      kindRadios(v.kind) +
      '<label class="field"><span>Label (optional)</span><input name="label" value="' + esc(v.label) + '" placeholder="e.g. covering a colleague"></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Save</button>' +
      '<button class="btn ghost" type="button" data-act="day" data-d="' + d + '">Back</button></div></form>';
  };

  A.SHEETS.earlylate = s => A.sheetHead('Came in early or stayed late', '<span class="tag">' + D.fmtDate(s.d) + '</span>') +
    '<form class="body" data-form="earlylate" data-d="' + s.d + '">' +
    '<div class="two"><label class="field"><span>Came in early by (minutes)</span><input type="number" name="early" min="0" step="5" value="0" inputmode="numeric"></label>' +
    '<label class="field"><span>Stayed late by (minutes)</span><input type="number" name="late" min="0" step="5" value="60" inputmode="numeric"></label></div>' +
    '<fieldset class="kinds"><legend>Counts as</legend>' +
    '<label class="radio"><input type="radio" name="as" value="extra" required><span>Paid extra time<small>' + KIND_HELP.extra + '</small></span></label>' +
    '<label class="radio"><input type="radio" name="as" value="toil-earned" required><span>TOIL<small>' + KIND_HELP['toil-earned'] + '</small></span></label></fieldset>' +
    '<div class="actions"><button class="btn primary" type="submit">Add</button>' +
    '<button class="btn ghost" type="button" data-act="day" data-d="' + s.d + '">Back</button></div></form>';

  A.SHEETS.short = s => A.sheetHead('Left early or started late', '<span class="tag">' + D.fmtDate(s.d) + '</span>') +
    '<form class="body" data-form="short" data-d="' + s.d + '">' +
    '<div class="two"><label class="field"><span>Started late by (minutes)</span><input type="number" name="late" min="0" step="5" value="0" inputmode="numeric"></label>' +
    '<label class="field"><span>Left early by (minutes)</span><input type="number" name="early" min="0" step="5" value="60" inputmode="numeric"></label></div>' +
    '<fieldset class="kinds"><legend>The time off</legend>' +
    '<label class="radio"><input type="radio" name="as" value="owed" required><span>Owed<small>To make up later.</small></span></label>' +
    '<label class="radio"><input type="radio" name="as" value="toil" required><span>Taken as TOIL<small>' + KIND_HELP['toil-taken'] + '</small></span></label></fieldset>' +
    '<div class="actions"><button class="btn primary" type="submit">Save</button>' +
    '<button class="btn ghost" type="button" data-act="day" data-d="' + s.d + '">Back</button></div></form>';

  /* ---- Handlers ---------------------------------------------------------- */

  Object.assign(A.CLICK, {
    'day': el => A.openSheet({ type: 'day', d: A.dayOf(el) }),
    'add-shift': el => A.openSheet({ type: 'shift', d: A.dayOf(el), i: null }),
    'edit-shift': el => A.openSheet({ type: 'shift', d: A.dayOf(el), i: A.idx(el) }),
    'early-late': el => A.openSheet({ type: 'earlylate', d: A.dayOf(el) }),
    'short': el => A.openSheet({ type: 'short', d: A.dayOf(el) }),
    // Remember what the shift was, so "worked it after all" puts a swap back as a swap.
    'toil-shift': el => editDay(el, 'Shift taken as TOIL', (list, i) => { list[i] = Object.assign({}, list[i], { kind: 'toil-taken', was: list[i].kind }); }),
    'untoil-shift': el => editDay(el, 'Shift back as worked', (list, i) => { list[i] = Object.assign({}, list[i], { kind: list[i].was || 'rota', was: null }); }),
    'remove-shift': el => editDay(el, 'Shift removed', (list, i) => { list.splice(i, 1); }),
    'reset-day': el => {
      const d = A.dayOf(el);
      A.undoable('Day back to the rota', () => { E.resetDay(A.state, d); });
    },
    'pay-detail': el => { A.ui.y = Number(el.dataset.y); A.ui.m = Number(el.dataset.m); A.ui.view = 'summary'; A.render(); window.scrollTo(0, 0); },
  });

  /* Set or clear a day's note (without saving). */
  A.setNote = function (iso, text) {
    const rec = Object.assign({}, A.state.days[iso]);
    const note = String(text || '').trim();
    if (note) rec.note = note; else delete rec.note;
    if (Object.keys(rec).length) A.state.days[iso] = rec; else delete A.state.days[iso];
  };

  Object.assign(A.CHANGE, {
    'day-note': el => {
      A.setNote(D.isoDate(A.dayOf(el)), el.value);
      A.save();
    },
    'pick-tpl': el => {
      const f = el.form, t = E.templateById(A.state, el.value);
      if (!t) return;
      f.start.value = t.start; f.end.value = t.end;
      f.endNext.checked = !!t.nextDay && D.parseTime(t.end) > D.parseTime(t.start);
      f.hasSleep.checked = !!t.sleep;
      if (t.sleep) { f.sleepStart.value = t.sleep.start; f.sleepEnd.value = t.sleep.end; }
    },
  });

  // Day notes save as they are typed.
  document.addEventListener('input', e => {
    const el = e.target.closest && e.target.closest('textarea[data-ch="day-note"]');
    if (el) A.CHANGE['day-note'](el);
  });

  Object.assign(A.FORMS, {
    'shift': (f, form) => {
      const d = Number(form.dataset.d), i = form.dataset.i === '' ? null : Number(form.dataset.i);
      const tplId = f.get('tpl') || null, t = tplId ? E.templateById(A.state, tplId) : null;
      const spec = { start: f.get('start'), end: f.get('end'), nextDay: !!f.get('endNext') };
      if (f.get('hasSleep')) spec.sleep = { start: f.get('sleepStart'), end: f.get('sleepEnd') };
      const same = t && t.start === spec.start && t.end === spec.end;
      const sh = E.specToShift(spec, d + (f.get('startNext') ? 1 : 0), f.get('kind'), {
        templateId: same ? t.id : null, label: (f.get('label') || '').trim() || (same ? '' : (t ? t.name + ' (changed times)' : '')),
      });
      sh.day = d;
      const list = E.shiftsForDay(A.state, d);
      if (i != null && list[i] && list[i].kind === 'toil-taken' && sh.kind === 'toil-taken') sh.was = list[i].was; // still a swap, say, when worked after all
      if (sh.end - sh.start > 25 * 60) { A.toast('That\'s over 25 hours: check the times and the "Over 24 hours" tick.'); return; }
      if (overlaps(list, [sh], i)) { A.toast('That overlaps another shift on this day.'); return; }
      A.ui.sheet = { type: 'day', d };
      A.undoable(i == null ? 'Shift added' : 'Shift changed', () => {
        if (i == null) list.push(sh); else list[i] = sh;
        writeDay(d, list);
      });
    },
    'earlylate': (f, form) => {
      const d = Number(form.dataset.d);
      const early = Math.max(0, Math.round(Number(f.get('early')) || 0)), late = Math.max(0, Math.round(Number(f.get('late')) || 0));
      const kind = f.get('as');
      const list = E.shiftsForDay(A.state, d);
      const main = list.find(s => s.kind === 'rota' || s.kind === 'swap' || s.kind === 'extra');
      if (!main || (!early && !late)) { A.toast('Nothing to add.'); return; }
      const add = [];
      if (early) add.push({ day: d, start: main.start - early, end: main.start, sleep: [], kind, label: 'Came in early', templateId: null });
      if (late) add.push({ day: d, start: main.end, end: main.end + late, sleep: [], kind, label: 'Stayed late', templateId: null });
      if (overlaps(list, add)) { A.toast('Some of that time is already recorded on this day.'); return; }
      A.ui.sheet = { type: 'day', d };
      A.undoable('Extra time added', () => { writeDay(d, list.concat(add)); });
    },
    'short': (f, form) => {
      const d = Number(form.dataset.d);
      const late = Math.max(0, Math.round(Number(f.get('late')) || 0)), early = Math.max(0, Math.round(Number(f.get('early')) || 0));
      const asToil = f.get('as') === 'toil';
      const list = E.shiftsForDay(A.state, d);
      const i = list.findIndex(s => s.kind === 'rota' || s.kind === 'swap');
      if (i < 0 || (!late && !early)) { A.toast('Nothing to change.'); return; }
      const main = list[i];
      if (late + early >= main.end - main.start) { A.toast('That\'s the whole shift: remove it or take it as TOIL.'); return; }
      const t = A.tplOf(main);
      const name = main.label || (t && t.name) || 'Shift';
      const start = main.start + late, end = main.end - early;
      const clipSleep = sl => sl.map(w => ({ start: Math.max(w.start, start), end: Math.min(w.end, end) })).filter(w => w.end > w.start);
      A.ui.sheet = { type: 'day', d };
      A.undoable(asToil ? 'Time off taken as TOIL' : 'Shift shortened', () => {
        const out = list.slice();
        out[i] = Object.assign({}, main, { start, end, sleep: clipSleep(main.sleep || []), templateId: null,
          label: name + (early && late ? ' (shortened)' : early ? ' (left early)' : ' (started late)') });
        const piece = (a, b, label) => ({ day: d, start: a, end: b, sleep: [], kind: 'toil-taken', was: main.kind, label, templateId: null });
        if (asToil && late) out.push(piece(main.start, start, 'Started late (TOIL)'));
        if (asToil && early) out.push(piece(end, main.end, 'Left early (TOIL)'));
        writeDay(d, out);
      });
    },
  });
})(window.SA = window.SA || {});
