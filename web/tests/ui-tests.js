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

  test('Share: a short message with the parts ticked; notes only when asked', () => {
    A.state.days['2026-12-24'] = Object.assign({}, A.state.days['2026-12-24'], { note: 'Covered for B' });
    click('[data-act="share-month"]');
    eq($('.sheet h2').textContent, 'Share December 2026');
    const text = () => $('.sheet pre.preview').textContent;
    ok(text().startsWith('December 2026 hours (on the January 2027 payslip)'), 'title: ' + text().split('\n')[0]);
    ok(/^Worked [0-9.]+ .*· Night [0-9.]+ · Weekend [0-9.]+ · Bank hol\. [0-9.]+ · Additional [0-9.]+ · Overtime [0-9.]+/m.test(text()), 'totals on one line: ' + text());
    ok(text().includes('Payslip differs: Weekend 47.5 paid, 45.5 worked (+2.00)'), 'difference');
    ok(text().includes('Thu 24 Dec 21:45–07:45 Rostered 10.00 (N 8.25, BH 7.75)'), 'a shift');
    ok(!text().includes('Covered for B'), 'no notes by default');
    change('.sheet input[data-ch="share-part"][data-k="notes"]', true);
    ok(text().includes('– Covered for B'), 'notes when ticked');
    change('.sheet input[data-ch="share-part"][data-k="shifts"]', false);
    ok(!text().includes('Thu 24 Dec'), 'shifts left out');
    change('.sheet input[data-k="name"]', 'A. Tester');
    ok(text().startsWith('December 2026 hours, A. Tester'), 'name in the heading');
    ok(!/£/.test(text()), 'no pay in it');
    change('.sheet input[data-ch="share-part"][data-k="shifts"]', true);
    change('.sheet input[data-ch="share-part"][data-k="notes"]', false);
  });

  test('Share: the short style drops the payslip line, uses 24/12 and marks only non-rostered shifts', () => {
    change('.sheet input[data-ch="share-style"][value="short"]', true);
    const text = $('.sheet pre.preview').textContent;
    eq(text.split('\n')[0], 'December 2026 hours, A. Tester');
    ok(text.includes('\n24/12 21:45–07:45 10.00 · N 8.25 BH 7.75'), 'a rostered night: ' + text);
    ok(/\n14\/12 21:45–07:45 Swap 10\.00/.test(text), 'a swap is marked');
    ok(!text.includes('Rostered'), 'rostered is assumed');
    eq(A.state.settings.share.style, 'short', 'remembered');
    change('.sheet input[data-ch="share-style"][value="full"]', true);
  });

  test('Share: a message by app, or copied', () => {
    const P = SA.platform, sent = [];
    const keep = { shareTextTo: P.shareTextTo, copyText: P.copyText };
    P.shareTextTo = (title, text, to) => { sent.push([to, title]); return Promise.resolve('shared'); };
    P.copyText = text => { sent.push(['copy', text.slice(0, 13)]); return Promise.resolve('copied'); };
    try {
      eq($$('.sheet [data-act="share-text"]').map(b => b.textContent), ['By app', 'Copy']);
      click('.sheet [data-act="share-text"][data-to="any"]');
      click('.sheet [data-act="share-text"][data-to="copy"]');
    } finally { Object.assign(P, keep); }
    eq(sent, [['any', 'December 2026 hours'], ['copy', 'December 2026']]);
  });

  test('Share: timesheets as PDF, Excel or Word, saved, emailed or printed', () => {
    const P = SA.platform, saved = [], shared = [], printed = [];
    const keep = { saveBytes: P.saveBytes, shareFile: P.shareFile, printHtml: P.printHtml };
    P.saveBytes = (name, mime, bytes) => { saved.push([name, mime, bytes]); return true; };
    P.shareFile = (name, mime, bytes, to) => { shared.push([name, to, bytes]); return Promise.resolve('shared'); };
    P.printHtml = (title, html) => { printed.push([title, html]); return 'printing'; };
    try {
      click('.sheet [data-act="export"][data-to="any"]'); // PDF is the default
      change('.sheet input[data-ch="share-format"][value="xlsx"]', true);
      click('.sheet [data-act="export"][data-to="save"]');
      change('.sheet input[data-ch="share-format"][value="docx"]', true);
      click('.sheet [data-act="export"][data-to="any"]');
      click('.sheet [data-act="export"][data-to="print"]');
    } finally { Object.assign(P, keep); }
    eq(shared.map(x => [x[0], x[1]]), [['timesheet-2026-12-a-tester.pdf', 'any'], ['timesheet-2026-12-a-tester.docx', 'any']]);
    eq(new TextDecoder().decode(shared[0][2].subarray(0, 8)), '%PDF-1.4', 'a PDF');
    eq(saved.map(x => x[0]), ['timesheet-2026-12-a-tester.xlsx']);
    const names = SA.exporter.unzip(saved[0][2]).map(f => f.name);
    eq(names, ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
    eq(printed[0][0], 'Timesheet December 2026');
    ok(printed[0][1].includes('<h1>Timesheet: December 2026, A. Tester</h1>'), 'print page heading');
    change('.sheet input[data-ch="share-format"][value="pdf"]', true);
  });

  // Shifts worked in December (earlier tests add some), as the calendar file should hold.
  const decWorked = () => E.shiftsInRange(A.state, day('2026-12-01'), day('2026-12-31')).filter(x => x.kind !== 'toil-taken').length;

  test('Shifts to a calendar app: a file of the shifts between two dates', () => {
    const P = SA.platform, files = [];
    const keep = { saveBytes: P.saveBytes, shareFile: P.shareFile };
    P.saveBytes = (name, mime, bytes) => { files.push(['save', name, mime, new TextDecoder().decode(bytes)]); return true; };
    P.shareFile = (name, mime, bytes, to) => { files.push([to, name, mime, new TextDecoder().decode(bytes)]); return Promise.resolve('shared'); };
    try {
      click('.sheet [data-act="cal-open"]');
      change('.sheet input[data-ch="cal-from"]', '2026-12-01');
      change('.sheet input[data-ch="cal-to"]', '2026-12-31');
      ok($('.sheet').textContent.includes(decWorked() + ' shifts'), 'count: ' + $('.sheet p.small b').textContent);
      click('.sheet [data-act="cal-send"][data-to="open"]');
      click('.sheet [data-act="cal-send"][data-to="save"]');
    } finally { Object.assign(P, keep); }
    eq(files.map(f => [f[0], f[1], f[2]]), [['open', 'shifts-2026-12-01-to-2026-12-31.ics', 'text/calendar'], ['save', 'shifts-2026-12-01-to-2026-12-31.ics', 'text/calendar']]);
    const events = SA.ical.parse(files[0][3]);
    eq(events.length, decWorked(), 'read back');
    ok(events.some(e => D.isoDateTime(e.start) === '2026-12-24T21:45' && D.isoDateTime(e.end) === '2026-12-25T07:45' && e.summary === 'Night'), 'Christmas Eve night');
    A.closeSheet();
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
    eq($$('.sheet .diff h3').map(h => h.firstChild.textContent), ['Friday 20 November 2026']);
    eq($('.sheet .diff h3 small').textContent, 'Only in Quinyx');
    change('.sheet input[value="add-extra"]', true);
    click('.sheet [data-act="import-apply"]');
    eq(shiftsOn('2026-11-20').map(s => s.kind), ['extra']);
    ok($('.sheet').textContent.includes('everything matches'), 'nothing left to decide');
    A.closeSheet();
  });

  test('import: a night that ran an hour over in Quinyx, with a note, becomes paid extra time', () => {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-TIMEZONE:Europe/London'];
    const ev = (a, b, s) => L.push('BEGIN:VEVENT', 'DTSTART;TZID=Europe/London:' + a, 'DTEND;TZID=Europe/London:' + b, 'SUMMARY: q: ' + s, 'END:VEVENT');
    for (const d of ['04', '05', '06']) {
      const next = String(Number(d) + 1).padStart(2, '0');
      ev('202612' + d + 'T214500', '202612' + next + 'T060000', 'Night Shift');
      ev('202612' + next + 'T060000', '202612' + next + (d === '05' ? 'T084500' : 'T074500'), 'WAKING NIGHT');
    }
    L.push('END:VCALENDAR');
    SA.ui.importText(L.join('\r\n'));
    eq($$('.sheet .diff h3 small').map(x => x.textContent), ['Times differ: 1.00 h more in Quinyx']);
    change('.sheet input[value="extend-extra"]', true);
    change('.sheet textarea[data-ch="import-note"]', 'Handover ran over');
    click('.sheet [data-act="import-apply"]');
    eq(shiftsOn('2026-12-05').map(s => s.kind), ['rota', 'extra']);
    eq(A.state.days['2026-12-05'].note, 'Handover ran over', 'note saved');
    ok($('.sheet').textContent.includes('everything matches'), 'settled');
    A.closeSheet();
    view('calendar');
    ok($('[data-act="day"][data-d="' + day('2026-12-05') + '"] .notemark'), 'note shown on the calendar');
  });

  test('left early, owed: the day and the summary show the hours owed', () => {
    view('calendar');
    // 22 Dec is in a rota period with no other changes.
    openDay('2026-12-22');
    click('.sheet [data-act="short"]');
    el('.sheet input[name="as"][value="owed"]').checked = true;
    el('form[data-form="short"]').requestSubmit();
    eq(shiftsOn('2026-12-22').map(s => [s.kind, D.fmtTime(s.end)]), [['rota', '06:45']]);
    ok($('.sheet .callout').textContent.includes('1.00 h short of your rota'), 'day says so');
    ok($('.sheet .callout').textContent.includes('Owed this rota period: 1.00 h'), 'period owed');
    A.closeSheet();
    view('summary');
    ok($('main').textContent.includes('1.00 h owed'), 'summary rota period');
    click('#undo [data-act="undo"]');
  });

  test('left early as TOIL: nothing owed, the TOIL balance goes down', () => {
    view('calendar');
    const before = E.toilBalance(A.state);
    openDay('2026-12-22');
    click('.sheet [data-act="short"]');
    el('.sheet input[name="as"][value="toil"]').checked = true;
    el('form[data-form="short"]').requestSubmit();
    eq(shiftsOn('2026-12-22').map(s => s.kind), ['rota', 'toil-taken']);
    eq(E.toilBalance(A.state), before - 60);
    ok(!$('.sheet .callout'), 'nothing owed');
    A.closeSheet();
    click('#undo [data-act="undo"]');
  });

  test('rota change from a chosen date keeps the old rota before it', () => {
    view('rota');
    click('.rcell[data-i="0"]');
    click('.sheet [data-act="pick-cell"][data-v="night"]');
    click('[data-act="draft-save"]');
    // Week 1's Monday falls on 21 Dec and 1 Feb, both off on the old rota.
    change('.sheet form[data-form="scope-date"] input[name="from"]', '2027-01-01');
    el('.sheet form[data-form="scope-date"]').requestSubmit();
    eq([shiftsOn('2026-12-21').length, shiftsOn('2027-02-01').length], [0, 1], 'Monday 21 Dec on the old rota, Monday 1 Feb on the new');
    eq(E.isChanged(A.state, day('2026-12-21')), false, 'not shown as changed');
    click('#undo [data-act="undo"]');
    eq(shiftsOn('2027-02-01').length, 0, 'undone');
  });

  // A promise that answers at once, since these tests don't wait.
  const now = value => ({ then: f => { f(value); return { catch: () => {} }; } });

  test('backup: "Last backup saved" only once the file is saved', () => {
    const P = SA.platform, keep = P.saveFile, was = A.state.settings.lastBackup;
    A.state.settings.lastBackup = null;
    try {
      view('settings');
      P.saveFile = () => now('cancelled');
      click('[data-act="backup-save"]');
      eq(A.state.settings.lastBackup, null, 'backed out');
      ok($('.settings').textContent.includes('No backup saved yet'), 'and says so');
      let file;
      P.saveFile = (name, mime, text) => { file = JSON.parse(text); return now('saved'); };
      click('[data-act="backup-save"]');
      ok(A.state.settings.lastBackup, 'saved');
      eq(file.state.settings.lastBackup, A.state.settings.lastBackup, 'the file holds its own date');
      ok($('.settings').textContent.includes('Last backup saved'), 'and says so');
    } finally { P.saveFile = keep; A.state.settings.lastBackup = was; }
  });

  test('backup: in the Android app, the save dialogue\'s answer comes back by id', () => {
    const calls = [];
    window.ShiftBridge = { saveFile: (name, mime, text, id) => calls.push([name, id]) };
    try {
      const p = SA.platform.saveFile('a.json', 'application/json', '{}');
      ok(p && typeof p.then === 'function', 'a promise');
      ok(calls.length === 1 && calls[0][0] === 'a.json' && calls[0][1], 'asked with an id');
      SA.platform._done(calls[0][1], true, 'cancelled');
    } finally { delete window.ShiftBridge; }
  });

  test('backup: the calendar link is left out unless ticked', () => {
    const P = SA.platform, files = [];
    const keep = P.saveFile;
    A.state.settings.feedUrl = 'https://example.invalid/feed';
    P.saveFile = (name, mime, text) => { files.push(JSON.parse(text)); return now('cancelled'); };
    try {
      view('settings');
      click('[data-act="backup-save"]');
      change('input[data-ch="backup-link"]', true);
      click('[data-act="backup-save"]');
    } finally { P.saveFile = keep; A.ui.backupLink = false; }
    eq(files.map(f => f.state.settings.feedUrl), ['', 'https://example.invalid/feed']);
    ok($('.settings').textContent.includes('none of it goes to the app\'s maker'), 'Your data section');
    A.state.settings.feedUrl = '';
  });

  test('add a shift: a day shift typed over the Night default is 7.5 h, not 31.5 h (blind review, 11 Dec)', () => {
    view('calendar');
    openDay('2026-12-15');
    click('.sheet [data-act="add-shift"]');
    ok(!el('form[data-form="shift"] input[name="endNext"]').checked, 'no "over 24 hours" tick from the Night type');
    change('form[data-form="shift"] input[name="start"]', '08:00');
    change('form[data-form="shift"] input[name="end"]', '15:30');
    el('.sheet input[name="kind"][value="extra"]').checked = true;
    el('form[data-form="shift"]').requestSubmit();
    eq(shiftsOn('2026-12-15').map(s => (s.end - s.start) / 60), [7.5]);
    click('.sheet [data-act="add-shift"]');
    change('form[data-form="shift"] input[name="start"]', '08:00');
    change('form[data-form="shift"] input[name="end"]', '15:30');
    change('form[data-form="shift"] input[name="endNext"]', true);
    el('.sheet input[name="kind"][value="extra"]').checked = true;
    el('form[data-form="shift"]').requestSubmit();
    eq(shiftsOn('2026-12-15').length, 1, 'a 31.5-hour shift is refused');
    A.closeSheet();
    click('#undo [data-act="undo"]');
  });

  test('staying late twice is refused, not counted twice', () => {
    view('calendar');
    openDay('2026-12-12');
    const before = shiftsOn('2026-12-12').length;
    for (let n = 0; n < 2; n++) {
      click('.sheet [data-act="early-late"]');
      el('.sheet input[name="as"][value="extra"]').checked = true;
      el('form[data-form="earlylate"]').requestSubmit();
    }
    eq(shiftsOn('2026-12-12').length, before + 1);
    A.closeSheet();
    click('#undo [data-act="undo"]');
  });

  test('"Everywhere, past dates too" changes past dates even after a dated change', () => {
    const snap = JSON.stringify(A.state);
    view('rota');
    const pastNight = '2026-11-10';
    click('.rcell[data-i="0"]');
    click('.sheet [data-act="pick-cell"][data-v="night"]');
    click('[data-act="draft-save"]');
    el('.sheet form[data-form="scope-date"]').requestSubmit(); // from today
    eq(shiftsOn(pastNight).length, 1, 'past night kept');
    const cell = E.rotaCell(A.state, day(pastNight));
    const i = A.state.rota.cells.indexOf(cell);
    click('.rcell[data-i="' + i + '"]');
    click('.sheet [data-act="pick-cell"][data-v=""]');
    click('[data-act="draft-save"]');
    click('.sheet [data-act="scope"][data-v="all"]');
    eq(shiftsOn(pastNight).length, 0, 'now gone in the past too');
    A.state = SA.store.migrate(JSON.parse(snap)); // undo only goes back one step
    A.dropUndo();
    A.commit();
  });

  /* A second save after a dated change (review finding A1, 21 Dec 2026): the days
   * kept from the old rota must survive it. Each starts from a rota that has run
   * since November, saves a new one (every day a night), then saves again. */
  const NEW_CELLS = () => new Array(42).fill(null).map(() => ({ t: 'night' }));
  const counts = (a, b) => { const o = []; for (let d = day(a); d <= day(b); d++) o.push(E.shiftsForDay(A.state, d).length); return o; };
  const kept = () => Object.values(A.state.days).filter(r => r.frozen || r.base).length;
  function withNewRota(today, week1, from, fn) {
    const snap = JSON.stringify(A.state), wasToday = A.today;
    try {
      A.today = day(today);
      const before = { past: counts('2026-11-09', D.isoDate(A.today - 1)), until: from > today ? counts(today, D.isoDate(day(from) - 1)) : [] };
      view('rota');
      change('input[data-ch="rota-start"]', week1);
      A.ui.draft.rota.cells = NEW_CELLS();
      A.render();
      click('[data-act="draft-save"]');
      change('.sheet form[data-form="scope-date"] input[name="from"]', from);
      el('.sheet form[data-form="scope-date"]').requestSubmit();
      eq(A.state.rota.start, week1, 'the new rota saved');
      ok(kept() >= 400, 'days kept from the old rota: ' + kept());
      ok(before.past.includes(0), 'the two rotas differ');
      const check = what => {
        eq(counts('2026-11-09', D.isoDate(A.today - 1)), before.past, what + ': past days');
        if (from > today) eq(counts(today, D.isoDate(day(from) - 1)), before.until, what + ': days until the new rota');
      };
      check('after the first save');
      fn(check, kept());
    } finally {
      A.today = wasToday;
      A.ui.draft = null; A.ui.sheet = null;
      A.state = SA.store.migrate(JSON.parse(snap));
      A.dropUndo();
      A.commit();
    }
  }
  const dropCell = i => { click('.rcell[data-i="' + i + '"]'); click('.sheet [data-act="pick-cell"][data-v=""]'); click('[data-act="draft-save"]'); };
  const mainButton = () => el('.sheet [data-act="scope"][data-v="future"]');

  test('a new rota saved again before it starts still asks, and keeps the old rota until then', () => {
    withNewRota('2027-01-20', '2027-02-01', '2027-02-01', (check, n) => {
      dropCell(0);
      ok($('.sheet [data-act="scope"]'), 'asks from when');
      ok(mainButton().textContent.startsWith('From Monday 1 February 2027'), 'the main button names the start: ' + mainButton().textContent);
      eq(el('.sheet input[name="from"]').value, '2027-02-01', 'and it is the date offered');
      mainButton().click();
      check('main button');
      eq(kept(), n, 'every kept day still there');
      eq(counts('2027-02-01', '2027-02-02'), [0, 1], 'the second change applies from the new start');
      dropCell(1);
      el('.sheet form[data-form="scope-date"]').requestSubmit(); // the date offered, untouched
      check('third save, by date');
      eq(counts('2027-02-01', '2027-02-03'), [0, 0, 1]);
    });
  });

  test('a new rota with week 1 today, saved again the same day, keeps the past', () => {
    withNewRota('2027-01-18', '2027-01-18', '2027-01-18', (check, n) => {
      dropCell(0);
      ok(mainButton().textContent.startsWith('From today on'), 'from today');
      mainButton().click();
      check('second save');
      eq(kept(), n);
      eq(counts('2027-01-18', '2027-01-19'), [0, 1], 'changed from today');
    });
  });

  test('changing a shift type\'s times before a new rota starts keeps the old times until then', () => {
    withNewRota('2027-01-20', '2027-02-01', '2027-02-01', (check, n) => {
      const ends = iso => shiftsOn(iso).map(s => D.fmtTime(s.end));
      const firstNight = D.isoDate(day('2027-01-20') + counts('2027-01-20', '2027-01-31').indexOf(1));
      click('[data-act="tpl-edit"][data-id="night"]');
      change('form[data-form="tpl"] input[name="end"]', '08:00');
      el('form[data-form="tpl"]').requestSubmit();
      click('[data-act="draft-save"]');
      mainButton().click();
      check('new times');
      eq(kept(), n);
      eq([ends(firstNight), ends('2027-02-01')], [['07:45'], ['08:00']]);
    });
  });

  test('a rota that starts later than the new one was going to: each rota covers its own days', () => {
    withNewRota('2027-01-20', '2027-02-01', '2027-02-01', check => {
      dropCell(0);
      change('.sheet form[data-form="scope-date"] input[name="from"]', '2027-03-15'); // week 1 comes round again
      el('.sheet form[data-form="scope-date"]').requestSubmit();
      check('later date');
      eq([shiftsOn('2027-02-01').length, shiftsOn('2027-03-15').length], [1, 0]);
      dropCell(1);
      ok(mainButton().textContent.startsWith('From Monday 15 March 2027'), 'now waiting for the latest one');
    });
  });

  test('once the new rota has begun, a change starts today and says when that rota began', () => {
    withNewRota('2027-01-20', '2027-02-01', '2027-02-01', check => {
      A.today = day('2027-02-10');
      A.render();
      dropCell(9); // Wednesday of week 2: 10 February
      ok(mainButton().textContent.startsWith('From today on'));
      eq(el('.sheet input[name="from"]').value, '2027-02-10');
      ok($('.sheet').textContent.includes('began on Monday 1 February 2027'), 'says when');
      mainButton().click();
      A.today = day('2027-01-20');
      check('after a change in February');
      eq(counts('2027-02-01', '2027-02-10'), [1, 1, 1, 1, 1, 1, 1, 1, 1, 0], 'February up to the change stays');
    });
  });

  test('a first rota that hasn\'t started is saved again without asking', () => {
    const snap = JSON.stringify(A.state);
    A.state.days = {};
    A.state.rota.start = '2026-12-14';
    view('rota');
    dropCell(1);
    ok(!$('.sheet'), 'nothing to lose, so no question');
    A.state = SA.store.migrate(JSON.parse(snap));
    A.dropUndo();
    A.commit();
  });

  test('changing only a shift type\'s colour doesn\'t ask "from when?"', () => {
    view('rota');
    click('[data-act="tpl-edit"][data-id="night"]');
    change('form[data-form="tpl"] select[name="colour"]', 'rose');
    el('form[data-form="tpl"]').requestSubmit();
    click('[data-act="draft-save"]');
    ok(!$('.sheet'), 'saved straight away');
    eq(E.templateById(A.state, 'night').colour, 'rose');
    click('#undo [data-act="undo"]');
  });

  test('a sleep-in shows on the day it ends too, with its hours on the first day', () => {
    const snap = JSON.stringify(A.state);
    A.state.days['2026-12-15'] = { shifts: [{ start: '2026-12-15T14:00', end: '2026-12-16T14:30', kind: 'rota', templateId: 'sleepin',
      sleep: [{ start: '2026-12-15T23:00', end: '2026-12-16T07:00' }] }] };
    A.state.days['2026-12-16'] = { shifts: [] };
    A.ui.y = 2026; A.ui.m = 12;
    view('calendar');
    const cell = d => el('.grid [data-act="day"][data-d="' + day(d) + '"]');
    eq(cell('2026-12-16').querySelectorAll('.chip.cont').length, 1, 'carried-over chip on the 16th');
    ok(/continues until 14:30/.test(cell('2026-12-16').getAttribute('aria-label')), 'read out');
    eq(cell('2026-12-15').querySelectorAll('.chip.cont').length, 0, 'not on the day it starts');
    el('.grid [data-act="day"][data-d="' + day('2026-12-16') + '"]').click();
    ok(/continues until 14:30/.test(el('.sheet').textContent), 'day sheet says so');
    A.closeSheet();
    A.state.templates.find(t => t.id === 'sleepin').bothDays = false;
    A.render();
    eq(cell('2026-12-16').querySelectorAll('.chip.cont').length, 0, 'off: shown on one day only');
    A.state = SA.store.migrate(JSON.parse(snap));
    A.render();
  });

  test('focus stays on the field after a change redraws the page', () => {
    view('summary');
    click('[data-act="share-month"]');
    const name = A.state.settings.name;
    el('.sheet input[data-k="name"]').focus();
    change('.sheet input[data-k="name"]', 'Someone');
    eq(document.activeElement && document.activeElement.dataset.k, 'name');
    change('.sheet input[data-k="name"]', name);
    A.closeSheet();
  });

  test('an emptied night-hours time is put back, not read as midnight', () => {
    view('settings');
    change('input[data-k="nightStart"]', '');
    eq(A.state.settings.nightStart, '20:00');
  });

  test('switching pay off hides the Summary tab', () => {
    view('settings');
    change('select[data-ch="pay-mode"]', 'off');
    ok(!$('[data-act="view"][data-v="summary"]'), 'no Summary tab');
    ok(!$('.settings').textContent.includes('Deductions'), 'no pay settings');
    change('select[data-ch="pay-mode"]', 'full');
    ok($('[data-act="view"][data-v="summary"]'), 'back');
  });

  test('pay without enhancements: a forecast, but no night, weekend or bank-holiday lines', () => {
    view('settings');
    change('select[data-ch="pay-mode"]', 'basic');
    const txt = $('.settings').textContent;
    ok(txt.includes('Tax code') && txt.includes('Overtime (×)'), 'pay, deductions and extra-hours rates');
    ok(!txt.includes('Night hours from') && !txt.includes('Night (+)'), 'no enhancement rates');
    view('calendar');
    eq($$('.tile .l').map(x => x.textContent), ['Hours worked', 'Additional', 'Overtime', 'TOIL balance']);
    ok($('main').textContent.includes('take-home'), 'next pay card stays');
    view('summary');
    ok($('main').textContent.includes('pay forecast'), 'forecast');
    ok(!$$('table.totals th').some(th => /^(Night|Weekend|Bank holiday)/.test(th.textContent)), 'no enhancement lines');
    ok(!A.monthText(2026, 12).includes('Night'), 'none in the shared text');
    view('settings');
    change('select[data-ch="pay-mode"]', 'full');
    eq([A.state.settings.showPay, A.state.settings.enhancements], [true, true]);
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
