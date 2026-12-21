/* The rota editor: the repeating grid, shift types, and saving changes (with
 * the choice of rewriting past dates or not). Edits go into a draft first. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine;
  const esc = A.esc, hrs = A.hrs;
  const COLOURS = ['indigo', 'teal', 'amber', 'rose', 'green', 'violet', 'sky', 'slate'];

  function draft() {
    if (!A.ui.draft) A.ui.draft = { rota: A.clone(A.state.rota), templates: A.clone(A.state.templates) };
    return A.ui.draft;
  }
  function rotaState() {
    const dr = A.ui.draft || { rota: A.state.rota, templates: A.state.templates };
    return Object.assign({}, A.state, { rota: dr.rota, templates: dr.templates });
  }

  function cellChip(st, cell) {
    const spec = E.cellSpec(st, cell);
    if (!spec) return '·';
    return A.chip(E.specToShift(spec, 0, 'rota', { templateId: cell.t || null }), st);
  }

  A.VIEWS.rota = function () {
    const st = rotaState(), r = st.rota, s = A.state.settings;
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
      rows += '<div class="rrow"><span class="rw">W' + (w + 1) + '</span>' + cells + '<span class="rh">' + A.shortH(wk) + '</span></div>';
    }
    const avg = E.rotaAverage(st);
    const ok = Math.abs(avg - Number(s.contractHours) * 60) < 1;
    const check = r.start ? '<p>' + (ok ? '✓ ' : '<span class="warn">') + 'Your rota averages <b>' + hrs(avg) +
      ' h</b> a week; your contract is ' + s.contractHours + ' h.' + (ok ? '' : '</span>') + '</p>' : '';
    const tpls = st.templates.map(t => {
      const sh = E.specToShift(t, 0, 'rota', { templateId: t.id });
      return '<div class="tpl">' + A.chip(sh, st) + '<div class="grow"><b>' + esc(t.name) + '</b><span class="muted">' + t.start + '–' + t.end +
        (D.dayOf(sh.end - 1) > 0 ? ' next day' : '') + (t.sleep ? ', sleep-in ' + t.sleep.start + '–' + t.sleep.end : '') +
        ' · ' + A.shortH(E.paidLength(sh)) + ' h paid</span></div><button class="btn small" data-act="tpl-edit" data-id="' + esc(t.id) + '">Edit</button></div>';
    }).join('');
    const bar = A.ui.draft ? '<div class="draftbar"><span>Unsaved changes</span><button class="btn ghost small" data-act="draft-discard">Discard</button>' +
      '<button class="btn primary small" data-act="draft-save">Save rota</button></div>' : '';
    return A.topbar('Rota') + '<main><section class="card"><h2>Your repeating rota</h2>' +
      '<div class="two"><label class="field"><span>Week 1 starts on</span><input type="date" data-ch="rota-start" value="' + (r.start || '') + '"></label>' +
      '<label class="field"><span>Weeks in the cycle</span><input type="number" min="1" max="12" data-ch="rota-weeks" value="' + r.weeks + '"></label>' +
      '<label class="field"><span>Contracted hours a week</span><input type="number" min="1" max="60" step="0.5" inputmode="decimal" data-ch="set" data-k="contractHours" value="' + s.contractHours + '"></label></div>' +
      '<p class="small muted">Week 1 as in the rota book, if you know it.</p>' +
      '<div class="rota"><div class="rrow head"><span class="rw"></span>' + heads.map(x => '<span>' + x + '</span>').join('') + '<span class="rh">h</span></div>' + rows + '</div>' +
      check + '<div class="actions"><button class="btn" data-act="quick-setup">Fill with 3 on, 3 off</button>' +
      '<button class="btn ghost" data-act="rota-clear">Clear</button></div></section>' +
      '<section class="card"><h2>Shift types</h2>' + tpls +
      '<div class="actions"><button class="btn" data-act="tpl-edit" data-id="">Add a shift type</button></div></section>' + bar + '</main>';
  };

  A.SHEETS.cell = function (s) {
    const dr = draft(), i = s.i, st = rotaState();
    const startDay = dr.rota.start ? D.parseDate(dr.rota.start) : null;
    const dayName = startDay != null ? D.weekdayName(startDay + (i % 7)) : 'day ' + (i % 7 + 1);
    const cur = dr.rota.cells[i];
    const custom = cur && cur.custom ? cur.custom : { name: '', start: '09:00', end: '17:00' };
    return A.sheetHead('Week ' + (Math.floor(i / 7) + 1) + ', ' + dayName) + '<div class="body"><div class="pick">' +
      dr.templates.map(t => '<button class="pickrow" data-act="pick-cell" data-i="' + i + '" data-v="' + esc(t.id) + '">' +
        A.chip(E.specToShift(t, 0, 'rota', { templateId: t.id }), st) + ' ' + esc(t.name) + '<span class="muted">' + t.start + '–' + t.end + '</span></button>').join('') +
      '<button class="pickrow" data-act="pick-cell" data-i="' + i + '" data-v=""><span class="chip off">·</span> Off</button></div>' +
      '<h3>Or custom times</h3><form data-form="custom-cell" data-i="' + i + '">' +
      '<label class="field"><span>Name</span><input name="name" value="' + esc(custom.name || '') + '" placeholder="e.g. Admin"></label>' +
      '<div class="two"><label class="field"><span>Starts</span><input type="time" name="start" required value="' + custom.start + '"></label>' +
      '<label class="field"><span>Ends</span><input type="time" name="end" required value="' + custom.end + '"></label></div>' +
      '<div class="actions"><button class="btn" type="submit">Use these times</button></div></form></div>';
  };

  A.SHEETS.tpl = function (s) {
    const dr = draft();
    const t = s.id ? dr.templates.find(x => x.id === s.id) : { name: '', code: '', start: '09:00', end: '17:00', colour: 'sky' };
    return A.sheetHead(s.id ? 'Edit shift type' : 'New shift type') + '<form class="body" data-form="tpl" data-id="' + esc(s.id || '') + '">' +
      '<label class="field"><span>Name</span><input name="name" required value="' + esc(t.name) + '" placeholder="e.g. Early"></label>' +
      '<label class="field"><span>Calendar code (up to 3 letters)</span><input name="code" required maxlength="3" value="' + esc(t.code) + '" placeholder="E"></label>' +
      '<div class="two"><label class="field"><span>Starts</span><input type="time" name="start" required value="' + t.start + '"></label>' +
      '<label class="field"><span>Ends</span><input type="time" name="end" required value="' + t.end + '"></label></div>' +
      '<label class="check"><input type="checkbox" name="nextDay"' + (t.nextDay && D.parseTime(t.end) > D.parseTime(t.start) ? ' checked' : '') + '><span>Over 24 hours' +
      '<small>Overnight shifts need no tick.</small></span></label>' +
      '<label class="check"><input type="checkbox" name="hasSleep"' + (t.sleep ? ' checked' : '') + '><span>Includes a sleep-in</span></label>' +
      '<label class="check"><input type="checkbox" name="bothDays"' + (t.bothDays ? ' checked' : '') + '><span>Show on both days' +
      '<small>For shifts past midnight: the calendar shows it on the day it ends too. Best off for nights.</small></span></label>' +
      '<div class="two sleepfields"><label class="field"><span>Sleep-in from</span><input type="time" name="sleepStart" value="' + (t.sleep ? t.sleep.start : '23:00') + '"></label>' +
      '<label class="field"><span>to</span><input type="time" name="sleepEnd" value="' + (t.sleep ? t.sleep.end : '07:00') + '"></label></div>' +
      '<label class="field"><span>Colour</span><select name="colour">' + COLOURS.map(c => '<option value="' + c + '"' + (c === t.colour ? ' selected' : '') + '>' + A.cap(c) + '</option>').join('') + '</select></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Done</button>' +
      (s.id ? '<button class="btn danger" type="button" data-act="tpl-delete" data-id="' + esc(s.id) + '">Delete</button>' : '') + '</div>' +
      '<p class="small muted">Saved with the rota.</p></form>';
  };

  A.SHEETS.quick = function () {
    const st = rotaState();
    const night = st.templates.find(t => t.id === 'night') || st.templates[0];
    const monday = A.today - D.weekday(A.today);
    return A.sheetHead('3 on, 3 off') + '<form class="body" data-form="quick">' +
      '<label class="field"><span>Shift</span><select name="tpl">' + st.templates.map(t => '<option value="' + esc(t.id) + '"' +
        (night && t.id === night.id ? ' selected' : '') + '>' + esc(t.name) + ' (' + t.start + '–' + t.end + ')</option>').join('') + '</select></label>' +
      '<label class="field"><span>The first shift of any block of three</span><input type="date" name="first" required value="' + D.isoDate(A.today) + '"></label>' +
      '<label class="field"><span>Week 1 of the rota starts on</span><input type="date" name="week1" required value="' + (st.rota.start || D.isoDate(monday)) + '">' +
      '<small>From the rota book, if you know it.</small></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Fill the rota</button></div></form>';
  };

  /* The day "from now on" means: today or, while a new rota is waiting to
   * start, the day it starts, so the old rota still covers the days until then. */
  function fromNowOn() {
    const since = E.rotaSince(A.state);
    return since != null && since > A.today ? since : A.today;
  }

  A.SHEETS.scope = () => {
    const since = E.rotaSince(A.state), from = fromNowOn(), waiting = from > A.today;
    return A.sheetHead('Change the rota from when?') + '<div class="body">' +
      '<button class="btn primary block" data-act="scope" data-v="future">' + (waiting ? 'From ' + D.fmtDate(from, true) : 'From today on') +
      '<small>' + (waiting ? 'When your new rota starts. ' : '') + 'Earlier days stay as they were.</small></button>' +
      '<form data-form="scope-date" class="scopedate"><label class="field"><span>From a date of my choice</span>' +
      '<input type="date" name="from" required value="' + D.isoDate(from) + '"><small>Days before it stay as they were.' +
      (since != null && !waiting ? ' The rota you have now began on ' + D.fmtDate(since, true) + '.' : '') + '</small></label>' +
      '<div class="actions"><button class="btn" type="submit">From this date</button></div></form>' +
      '<button class="btn block" data-act="scope" data-v="all">Everywhere, past dates too<small>To fix a mistake.' +
      (since != null ? ' Replaces the days kept from your old rota.' : '') + '</small></button></div>';
  };

  /* Save the rota. With a start day, days before it keep the old rota: the
   * year or so before (the rota also runs backwards from week 1) and any days
   * between today and a future start are frozen as they were. Days changed by
   * hand are left alone; days frozen by an earlier change from the start day
   * on get the new rota. */
  /* The times the rota puts shifts at, to tell a real rota change from a cosmetic one. */
  function plan(rota, templates) {
    const st = Object.assign({}, A.state, { rota, templates });
    return JSON.stringify([rota.start, rota.weeks, rota.cells.map(c => {
      const s = E.cellSpec(st, c);
      if (!s) return null;
      const sh = E.specToShift(s, 0, 'rota'); // the actual span, however "next day" is stored
      return [sh.start, sh.end, sh.sleep];
    })]);
  }

  function saveDraft(scope, fromDay) {
    const dr = A.ui.draft;
    if (scope === 'future' && fromDay == null) fromDay = fromNowOn();
    A.ui.draft = null;
    A.ui.sheet = null;
    A.undoable(fromDay != null && fromDay !== A.today ? 'Rota saved, from ' + D.fmtDate(fromDay) : 'Rota saved', () => {
      if (scope === 'future' && A.state.rota.start) {
        E.unfreezeFrom(A.state, fromDay);
        E.freezeDays(A.state, Math.min(fromDay, A.today) - 400, fromDay - 1);
      }
      // Everywhere: earlier rota changes stop holding past days to the old rota.
      if (scope === 'all') E.unfreezeFrom(A.state, -Infinity);
      A.state.rota = dr.rota;
      A.state.templates = dr.templates;
    });
  }

  Object.assign(A.CLICK, {
    'quick-setup': () => A.openSheet({ type: 'quick' }),
    'cell': el => A.openSheet({ type: 'cell', i: A.idx(el) }),
    'pick-cell': el => { draft().rota.cells[A.idx(el)] = el.dataset.v ? { t: el.dataset.v } : null; A.closeSheet(); A.render(); },
    'rota-clear': () => { const dr = draft(); dr.rota.cells = dr.rota.cells.map(() => null); A.render(); },
    'tpl-edit': el => A.openSheet({ type: 'tpl', id: el.dataset.id || null }),
    'tpl-delete': el => {
      const dr = draft(), id = el.dataset.id;
      const used = dr.rota.cells.filter(c => c && c.t === id).length;
      A.confirmBox('Delete this shift type?', used ? 'It is used ' + used + (used > 1 ? ' times' : ' time') + ' in the rota; those days will become days off.' : 'It is not used in the rota.', 'Delete', () => {
        dr.templates = dr.templates.filter(t => t.id !== id);
        dr.rota.cells = dr.rota.cells.map(c => (c && c.t === id ? null : c));
      });
    },
    'draft-discard': () => { A.ui.draft = null; A.render(); },
    'draft-save': () => {
      const dr = A.ui.draft;
      if (!dr) return;
      if (!dr.rota.start) { A.toast('Set the date week 1 starts first.'); return; }
      // Only a change to when shifts fall needs "from when?"; a new name or colour doesn't.
      // Nor does it when nothing can be lost: the saved rota starts today or later and no
      // days are kept from an older one.
      const planChanged = plan(dr.rota, dr.templates) !== plan(A.state.rota, A.state.templates);
      const started = A.state.rota.start && D.parseDate(A.state.rota.start) < A.today;
      if (planChanged && (started || E.rotaSince(A.state) != null)) A.openSheet({ type: 'scope' });
      else saveDraft(planChanged ? 'all' : 'same');
    },
    'scope': el => saveDraft(el.dataset.v),
  });

  Object.assign(A.CHANGE, {
    'rota-start': el => { draft().rota.start = el.value || null; A.render(); },
    'rota-weeks': el => {
      const dr = draft();
      const w = Math.max(1, Math.min(12, Math.round(Number(el.value) || 6)));
      const cells = dr.rota.cells.slice(0, w * 7);
      while (cells.length < w * 7) cells.push(null);
      dr.rota.weeks = w; dr.rota.cells = cells;
      A.render();
    },
  });

  Object.assign(A.FORMS, {
    'scope-date': f => {
      const iso = f.get('from');
      if (!iso) { A.toast('Choose the date the new rota starts.'); return; }
      saveDraft('future', D.parseDate(iso));
    },
    'quick': f => {
      const dr = draft();
      const tpl = f.get('tpl'), first = D.parseDate(f.get('first')), week1 = D.parseDate(f.get('week1'));
      dr.rota.start = D.isoDate(week1);
      dr.rota.weeks = 6;
      dr.rota.cells = Array.from({ length: 42 }, (_, i) => (D.mod(week1 + i - first, 6) < 3 ? { t: tpl } : null));
      A.ui.sheet = null;
      if (!A.state.rota.start) saveDraft('all');
      else { A.ui.view = 'rota'; A.render(); }
    },
    'custom-cell': (f, form) => {
      draft().rota.cells[Number(form.dataset.i)] = { custom: { name: (f.get('name') || '').trim() || 'Custom', start: f.get('start'), end: f.get('end') } };
      A.closeSheet(); A.render();
    },
    'tpl': (f, form) => {
      const dr = draft(), id = form.dataset.id;
      const t = {
        id: id || 'tpl' + Date.now().toString(36), name: f.get('name').trim(), code: f.get('code').trim().slice(0, 3),
        start: f.get('start'), end: f.get('end'), colour: f.get('colour'),
      };
      if (f.get('nextDay')) t.nextDay = true;
      if (f.get('hasSleep')) t.sleep = { start: f.get('sleepStart'), end: f.get('sleepEnd') };
      if (f.get('bothDays')) t.bothDays = true;
      const at = dr.templates.findIndex(x => x.id === t.id);
      if (at >= 0) dr.templates[at] = t; else dr.templates.push(t);
      A.closeSheet(); A.render();
    },
  });
})(window.SA = window.SA || {});
