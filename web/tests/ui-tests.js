/* Interface tests: drive the real app the way a person would (taps, typing,
 * forms) and check what it shows and stores. Synchronous, so a headless
 * browser's DOM dump sees the results. "Today" is fixed at 10 Dec 2026. */
(function () {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine, I = SA.ical;
  const results = [];

  function test(name, fn) {
    try { fn(); results.push({ ok: true, name }); }
    catch (e) { results.push({ ok: false, name, msg: e && e.message ? e.message : String(e) }); }
  }
  function eq(actual, expected, what) {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) throw new Error((what ? what + ': ' : '') + 'expected ' + b + ', got ' + a);
  }
  function ok(cond, what) { if (!cond) throw new Error(what); }

  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  function el(sel) { const e = $(sel); if (!e) throw new Error('Not on screen: ' + sel); return e; }
  const click = sel => el(sel).click();
  function change(sel, value) {
    const e = el(sel);
    if (e.type === 'checkbox' || e.type === 'radio') e.checked = value; else e.value = value;
    e.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const view = v => click('[data-act="view"][data-v="' + v + '"]');
  const day = iso => D.parseDate(iso);
  const openDay = iso => click('[data-act="day"][data-d="' + day(iso) + '"]');
  const shiftsOn = iso => E.shiftsForDay(A.state, day(iso));
  const tile = label => {
    const t = $$('.tile').find(x => x.querySelector('.l').textContent === label);
    if (!t) throw new Error('No tile ' + label);
    return t.querySelector('.v').textContent;
  };

  // Fix "today" so the tests don't depend on when they run.
  A.today = day('2026-12-10');
  A.now = D.ymd(A.today);
  A.ui.y = 2026; A.ui.m = 12;
  A.render();

  test('starts on the calendar, offering to set up a rota', () => {
    ok($('.card h2').textContent.includes('Set up your rota'), 'setup card');
    eq($$('.card .actions .btn').map(b => b.textContent), ['Build my own rota', '3 on, 3 off', 'Import a calendar']);
  });

  test('3 on, 3 off fills the calendar', () => {
    click('[data-act="quick-setup"]');
    change('form[data-form="quick"] input[name="first"]', '2026-11-10');
    change('form[data-form="quick"] input[name="week1"]', '2026-11-09');
    el('form[data-form="quick"]').requestSubmit();
    eq(A.state.rota.start, '2026-11-09');
    eq($$('.grid .chip').length, 17, 'nights shown from 30 Nov to 3 Jan');
  });

  test('December totals: night 129.75, weekend 45.50, bank holiday 10.00', () => {
    eq([tile('Night'), tile('Weekend'), tile('Bank holiday')], ['129.75', '45.50', '10.00']);
  });

  test('remove a shift, then undo', () => {
    openDay('2026-12-10');
    click('.sheet [data-act="remove-shift"]');
    eq(shiftsOn('2026-12-10').length, 0, 'removed');
    ok($('#undo').classList.contains('show'), 'undo offered');
    click('#undo [data-act="undo"]');
    eq(shiftsOn('2026-12-10').length, 1, 'back');
    A.closeSheet();
  });

  test('a swap taken as TOIL comes back as a swap', () => {
    openDay('2026-12-14');
    click('.sheet [data-act="add-shift"]');
    el('.sheet input[name="kind"][value="swap"]').checked = true;
    el('form[data-form="shift"]').requestSubmit();
    eq(shiftsOn('2026-12-14').map(s => s.kind), ['swap'], 'added as a swap');
    click('.sheet [data-act="toil-shift"]');
    eq(shiftsOn('2026-12-14').map(s => s.kind), ['toil-taken']);
    click('.sheet [data-act="untoil-shift"]');
    eq(shiftsOn('2026-12-14').map(s => s.kind), ['swap'], 'not turned into a rostered shift');
    A.closeSheet();
  });

  test('staying an hour late as TOIL adds to the balance', () => {
    openDay('2026-12-11');
    click('.sheet [data-act="early-late"]');
    el('.sheet input[name="as"][value="toil-earned"]').checked = true;
    el('form[data-form="earlylate"]').requestSubmit();
    eq(E.toilBalance(A.state), 60);
    A.closeSheet();
  });

  test('payslip check: a match gets a tick, a difference is flagged', () => {
    view('summary');
    ok($$('.callout')[0].textContent.includes('January payslip'), 'says which payslip December\'s hours are on');
    ok($$('h2').some(h => h.textContent === 'January pay forecast'), 'forecast names the pay month');
    click('[data-act="payslip-open"]');
    const night = Math.round(E.monthSummary(A.state, 2026, 12).totals.night / 60 * 100) / 100;
    change('input.ps[data-k="night"]', String(night));
    ok(el('input.ps[data-k="night"]').closest('tr').querySelector('.ps-ok'), 'tick for a match');
    change('input.ps[data-k="weekend"]', '47.5');
    eq(el('input.ps[data-k="weekend"]').closest('tr').querySelector('.ps-diff').textContent, '+2.00');
    ok($('main').textContent.includes('1 line differs'), 'verdict');
    click('[data-act="payslip-close"]');
    eq($$('input.ps').length, 0, 'hidden on request');
    eq(A.state.payslips['2026-12'].weekend, 47.5, 'figures kept');
  });

  test('shared text has the month, hours, payslip differences and shifts', () => {
    const text = A.monthText(2026, 12);
    ok(text.startsWith('Shift Hours: December 2026'), 'title');
    ok(text.includes('Night (20:00 to 06:00): '), 'night line');
    ok(text.includes('Differences from the payslip:\n- Weekend: 47.50 on the payslip, 45.50 worked out from my shifts (+2.00)'), 'difference');
    ok(text.includes('- Thu 24 Dec 21:45–07:45 Fri, Rostered: 10.00 h (8.25 night, 7.75 bank holiday)'), 'a shift');
    ok(!/£/.test(text), 'no pay in it');
  });

  test('pay from an hourly rate, with LGPS: the calendar shows take-home', () => {
    view('settings');
    change('input[data-k="contractHours"]', '35'); // new users start on 37
    change('select[data-k="payBasis"]', 'hourly');
    change('input[data-k="payAmount"]', '13.70');
    change('select[data-k="pension.type"]', 'lgps');
    ok($('main').textContent.includes('£2,083.54 a month'), 'salary from the hourly rate');
    view('calendar');
    ok($('main').textContent.includes('take-home'), 'next pay card');
  });

  test('a bad tax code is refused', () => {
    view('settings');
    change('input[data-k="taxCode"]', 'XYZ');
    eq(A.state.settings.taxCode, '1257L');
  });

  test('rota change "from today" keeps the past; undo puts it back', () => {
    view('rota');
    click('.rcell[data-i="0"]');
    click('.sheet [data-act="pick-cell"][data-v="night"]');
    click('[data-act="draft-save"]');
    click('.sheet [data-act="scope"][data-v="future"]');
    eq([shiftsOn('2026-11-09').length, shiftsOn('2026-12-21').length], [0, 1], 'week-1 Mondays before and after today');
    click('#undo [data-act="undo"]');
    eq(shiftsOn('2026-12-21').length, 0, 'undone');
  });

  test('TOIL: add an entry, delete it, undo', () => {
    view('toil');
    change('form[data-form="toil-add"] input[name="hours"]', '1.5');
    el('form[data-form="toil-add"]').requestSubmit();
    eq(E.toilBalance(A.state), 150);
    click('[data-act="toil-del"]');
    eq(E.toilBalance(A.state), 60);
    click('#undo [data-act="undo"]');
    eq(E.toilBalance(A.state), 150);
  });

  test('import: an extra night in the feed is found and applied', () => {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-TIMEZONE:Europe/London'];
    const ev = (a, b, s) => L.push('BEGIN:VEVENT', 'DTSTART;TZID=Europe/London:' + a, 'DTEND;TZID=Europe/London:' + b, 'SUMMARY: q: ' + s, 'END:VEVENT');
    for (const d of ['10', '11', '12', '16', '17', '18', '20', '22', '23', '24']) {
      const next = String(Number(d) + 1).padStart(2, '0');
      ev('202611' + d + 'T214500', '202611' + next + 'T060000', 'Night Shift');
      ev('202611' + next + 'T060000', '202611' + next + 'T074500', 'WAKING NIGHT');
    }
    L.push('END:VCALENDAR');
    SA.ui.importText(L.join('\r\n'));
    eq($$('.sheet .diff h3').map(h => h.textContent), ['Friday 20 November 2026']);
    change('.sheet input[value="add-extra"]', true);
    click('.sheet [data-act="import-apply"]');
    eq(shiftsOn('2026-11-20').map(s => s.kind), ['extra']);
    ok($('.sheet').textContent.includes('Everything matches'), 'nothing left to decide');
    A.closeSheet();
  });

  test('switching pay off hides the Summary tab', () => {
    view('settings');
    change('input[data-k="showPay"]', false);
    ok(!$('[data-act="view"][data-v="summary"]'), 'no Summary tab');
    ok(!$('.settings').textContent.includes('Deductions'), 'no pay settings');
    change('input[data-k="showPay"]', true);
    ok($('[data-act="view"][data-v="summary"]'), 'back');
  });

  test('restoring a backup asks first, and can be undone', () => {
    const backup = SA.store.defaults();
    backup.settings.contractHours = 33;
    A.restoreBackup(SA.store.exportText(backup));
    eq($('.sheet h2').textContent, 'Restore this backup?');
    click('.sheet [data-act="confirm-yes"]');
    eq(A.state.settings.contractHours, 33, 'restored');
    click('#undo [data-act="undo"]');
    eq(A.state.rota.start, '2026-11-09', 'previous data back');
  });

  test('Back closes a sheet, then returns to the calendar', () => {
    view('toil');
    A.openSheet({ type: 'day', d: day('2026-12-10') });
    eq(SA.ui.back(), true);
    ok(!$('.sheet'), 'sheet closed');
    eq(SA.ui.back(), true);
    eq(A.ui.view, 'calendar');
    eq(SA.ui.back(), false, 'nothing left: the app may close');
  });

  test('a newer version found in Settings offers its download', () => {
    A.ui.update = { newer: true, latest: '9.9.9', url: 'https://example.invalid/shift-hours-9.9.9.apk' };
    view('settings');
    ok($('[data-act="download-update"]').textContent.includes('9.9.9'), 'download button in Settings');
    view('calendar');
    ok($('.banner [data-act="download-update"]'), 'and on the calendar');
    A.ui.update = null;
  });

  test('no script errors', () => eq(window.__errors, []));

  const failed = results.filter(r => !r.ok);
  document.getElementById('out').textContent = results.map(r => (r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.ok ? '' : '\n     ' + r.msg)).join('\n') +
    '\n\nRESULT: ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed';
  document.title = failed.length ? 'FAILED' : 'PASSED';
})();
