/* Engine tests. Open tests/index.html in a browser, or run headless:
 *   msedge --headless=new --dump-dom file:///.../web/tests/index.html
 * Each case states its expected hours as worked out by hand (see the
 * project notes), so a failure shows which rule broke. */
(function () {
  'use strict';
  const D = SA.dates, E = SA.engine, H = SA.holidays, I = SA.ical;
  const results = [];

  function test(name, fn) {
    try { fn(); results.push({ ok: true, name }); }
    catch (e) { results.push({ ok: false, name, msg: e && e.message ? e.message : String(e) }); }
  }
  function eq(actual, expected, what) {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) throw new Error((what ? what + ': ' : '') + 'expected ' + b + ', got ' + a);
  }
  function near(actual, expected, what) {
    if (Math.abs(actual - expected) > 1e-9) throw new Error((what ? what + ': ' : '') + 'expected ' + expected + ', got ' + actual);
  }
  const h = n => Math.round(n * 60); // hours -> minutes

  function blank() {
    const s = SA.store.defaults();
    s.rota.start = null;
    s.settings.contractHours = 35;
    return s;
  }
  /* 3 on, 3 off nights, week 1 starting Monday 4 January 2027. */
  function nights(offset, contract) {
    const s = SA.store.defaults();
    s.rota.start = '2027-01-04';
    s.rota.cells = Array.from({ length: 42 }, (_, i) => ((i + (offset || 0)) % 6) < 3 ? { t: 'night' } : null);
    s.settings.contractHours = contract || 35;
    return s;
  }
  function setDay(s, iso, shifts) {
    s.days[iso] = Object.assign({}, s.days[iso], { shifts });
  }
  function shift(start, end, kind, extra) { return Object.assign({ start, end, kind: kind || 'rota' }, extra || {}); }
  function only(s, iso) { return E.shiftsForDay(s, D.parseDate(iso))[0]; }

  /* ---- Dates ---------------------------------------------------------- */

  test('weekday of 10 Dec 2026 is Thursday', () => eq(D.weekday(D.dayFromYMD(2026, 12, 10)), 3));
  test('date round trip', () => eq(D.isoDate(D.parseDate('2028-02-29')), '2028-02-29'));
  test('date-time round trip', () => eq(D.isoDateTime(D.parseDateTime('2027-01-31T21:45')), '2027-01-31T21:45'));

  /* ---- Bank holidays (England and Wales) ------------------------------ */

  const isoList = (y, settings) => H.paidDays(y, settings).map(x => D.isoDate(x.day));

  test('Easter Sundays 2024-2028', () => eq(
    [2024, 2025, 2026, 2027, 2028].map(y => D.isoDate(H.easter(y))),
    ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16']));

  test('2026 bank holidays, substitute days only', () => eq(isoList(2026, { bhActualWeekendDay: false }),
    ['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-28']));

  test('2026 adds Boxing Day itself (Saturday) when paying both', () => eq(isoList(2026, {}),
    ['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-26', '2026-12-28']));

  test('2027: Christmas on Saturday, substitutes Mon 27 and Tue 28', () => eq(isoList(2027, {}),
    ['2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30',
      '2027-12-25', '2027-12-26', '2027-12-27', '2027-12-28']));

  test('2022: Christmas on Sunday gives Tue 27 as its substitute', () => {
    const l = isoList(2022, { bhActualWeekendDay: false });
    eq(l.filter(x => x >= '2022-12-01'), ['2022-12-26', '2022-12-27']);
  });

  test('2028: New Year on Saturday, substitute Mon 3 Jan', () =>
    eq(isoList(2028, {}).slice(0, 2), ['2028-01-01', '2028-01-03']));

  test('added and removed bank holidays', () => {
    const l = isoList(2026, { extraBankHolidays: ['2026-06-08'], removedBankHolidays: ['2026-12-26'] });
    eq(l.includes('2026-06-08'), true, 'added');
    eq(l.includes('2026-12-26'), false, 'removed');
  });

  /* ---- Single shifts --------------------------------------------------- */

  test('worked example: Sunday night into bank-holiday Monday', () => {
    const s = blank();
    setDay(s, '2026-08-30', [shift('2026-08-30T21:45', '2026-08-31T07:45')]);
    const r = E.describeShift(s, only(s, '2026-08-30'));
    eq([r.paid, r.weekend, r.night, r.bh], [h(10), h(2.25), h(8.25), h(7.75)], 'paid, weekend, night, bank holiday');
    const m = E.monthSummary(s, 2026, 8);
    near(m.value, 2.25 * 0.83 + 6 * 1.33 + 1.75 * 1, 'value in base hours');
    near(m.value, 11.5975, 'value in base hours');
  });

  test('a night crossing a month end is split at midnight', () => {
    const s = blank();
    setDay(s, '2027-01-31', [shift('2027-01-31T21:45', '2027-02-01T07:45')]);
    const jan = E.monthSummary(s, 2027, 1).totals, feb = E.monthSummary(s, 2027, 2).totals;
    eq([jan.paid, jan.night, jan.weekend], [h(2.25), h(2.25), h(2.25)], 'January (a Sunday)');
    eq([feb.paid, feb.night, feb.weekend, feb.bh], [h(7.75), h(6), 0, 0], 'February');
    eq(E.monthSummary(s, 2027, 1).crossing.length, 1, 'listed as crossing');
  });

  test('Friday night: 2.25 h weekday, 7.75 h weekend', () => {
    const s = blank();
    setDay(s, '2026-12-04', [shift('2026-12-04T21:45', '2026-12-05T07:45')]);
    const r = E.describeShift(s, only(s, '2026-12-04'));
    eq([r.paid, r.weekend, r.night], [h(10), h(7.75), h(8.25)]);
  });

  test('evening 14:00-22:00 has 2 h of night', () => {
    const s = blank();
    setDay(s, '2027-01-05', [shift('2027-01-05T14:00', '2027-01-05T22:00')]);
    const r = E.describeShift(s, only(s, '2027-01-05'));
    eq([r.paid, r.night], [h(8), h(2)]);
  });

  test('sleep-in shift: 16.5 h paid, 8 h sleep, 3 h night', () => {
    const s = blank();
    s.rota.start = '2027-01-04';
    s.rota.cells = new Array(42).fill(null);
    s.rota.cells[2] = { t: 'sleepin' }; // Wednesday 6 January
    const sh = only(s, '2027-01-06');
    const r = E.describeShift(s, sh);
    eq([r.paid, r.sleep, r.night], [h(16.5), h(8), h(3)]);
    eq(E.monthSummary(s, 2027, 1).totals.sleepIns, 1, 'one sleep-in in January');
  });

  test('by default a weekend Boxing Day pays the weekend rate; the substitute Monday pays the bank-holiday rate', () => {
    const s = blank();
    eq(s.settings.bhActualWeekendDay, false, 'default');
    // Boxing Day 2026 is a Saturday; Monday 28 December is the substitute.
    setDay(s, '2026-12-25', [shift('2026-12-25T21:45', '2026-12-26T07:45')]);
    setDay(s, '2026-12-27', [shift('2026-12-27T21:45', '2026-12-28T07:45')]);
    const fri = E.describeShift(s, only(s, '2026-12-25')), sun = E.describeShift(s, only(s, '2026-12-27'));
    eq([fri.bh, fri.weekend], [h(2.25), h(7.75)], 'Christmas night: 2.25 h on Christmas Day, Saturday hours weekend only');
    eq([sun.bh, sun.weekend], [h(7.75), h(2.25)], 'Sunday night into the substitute Monday');
  });

  test('older data moves to paying the substitute day only (once)', () => {
    const old = SA.store.defaults();
    old.schema = 1; old.settings.bhActualWeekendDay = true;
    eq(SA.store.migrate(old).settings.bhActualWeekendDay, false, 'schema 1');
    const now = SA.store.defaults();
    now.settings.bhActualWeekendDay = true;
    eq(SA.store.migrate(now).settings.bhActualWeekendDay, true, 'a choice made in 0.4.0 stays');
  });

  test('older data: shift types over 24 hours show on both days; day and admin presets added (once)', () => {
    const old = SA.store.defaults();
    old.schema = 2;
    old.templates = old.templates.filter(t => t.id !== 'day' && t.id !== 'admin').map(t => { const c = Object.assign({}, t); delete c.bothDays; return c; });
    old.templates.push({ id: 'mine', name: 'Office', code: 'O', start: '09:00', end: '16:00', colour: 'sky' });
    const m = SA.store.migrate(old);
    const by = id => m.templates.find(t => t.id === id);
    eq([!!by('sleepin').bothDays, !!by('night').bothDays], [true, false], 'sleep-in on both days, night not');
    eq(by('day') && [by('day').start, by('day').end], ['10:00', '18:00'], '10:00-18:00 added');
    eq(!!by('admin'), false, 'no admin added beside an existing 09:00-16:00 type');
    eq(m.templates.indexOf(by('day')) + 1, m.templates.indexOf(by('sleepin')), 'added before the sleep-in');
    const again = SA.store.migrate(JSON.parse(JSON.stringify(m)));
    by('sleepin').bothDays = false; // a later choice to turn it off stays
    eq(SA.store.migrate(JSON.parse(JSON.stringify(m))).templates.find(t => t.id === 'sleepin').bothDays, false, 'choice kept');
    eq(again.templates.length, m.templates.length, 'nothing added twice');
  });

  test('bank holiday on a Saturday: paid on the day and the substitute, when set to', () => {
    const s = blank();
    s.settings.bhActualWeekendDay = true;
    setDay(s, '2027-12-24', [shift('2027-12-24T21:45', '2027-12-25T07:45')]);
    setDay(s, '2027-12-26', [shift('2027-12-26T21:45', '2027-12-27T07:45')]);
    eq(E.describeShift(s, only(s, '2027-12-24')).bh, h(7.75), 'Christmas Day, Saturday');
    eq(E.describeShift(s, only(s, '2027-12-26')).bh, h(10), 'Boxing Day (Sun) into substitute Monday');
    s.settings.bhActualWeekendDay = false;
    eq(E.describeShift(s, only(s, '2027-12-24')).bh, 0, 'not paid on the Saturday when switched off');
    eq(E.describeShift(s, only(s, '2027-12-26')).bh, h(7.75), 'substitute Monday only');
  });

  /* ---- The 3-on, 3-off rota over six weeks ---------------------------- */

  for (let o = 0; o < 6; o++) {
    test('six weeks of 3 on, 3 off (offset ' + o + '): 210 h, night 173.25, weekend 60, both 49.5', () => {
      const s = nights(o);
      const start = D.parseDate('2027-01-04');
      const isBH = H.checker(s.settings);
      let paid = 0, night = 0, weekend = 0, both = 0, count = 0;
      for (const sh of E.shiftsInRange(s, start, start + 41)) {
        count++;
        for (const p of E.pieces(sh, s.settings, isBH)) {
          paid += p.minutes;
          if (p.night) night += p.minutes;
          if (p.weekend) weekend += p.minutes;
          if (p.night && p.weekend) both += p.minutes;
        }
      }
      eq([count, paid, night, weekend, both], [21, h(210), h(173.25), h(60), h(49.5)]);
      eq(E.rotaAverage(s), h(35), 'average week');
    });
  }

  /* ---- Extra hours: additional, then overtime ------------------------- */

  test('35 h contract: first 12 h extra per 6 weeks are additional, the rest overtime', () => {
    const s = nights(0);
    // Off days: 7 Jan and 1 Feb 2027 are both in the period from 4 Jan.
    setDay(s, '2027-01-07', [shift('2027-01-07T21:45', '2027-01-08T07:45', 'extra')]);
    setDay(s, '2027-02-01', [shift('2027-02-01T21:45', '2027-02-02T07:45', 'extra')]);
    const jan = E.monthSummary(s, 2027, 1).totals, feb = E.monthSummary(s, 2027, 2).totals;
    eq([jan.additional, jan.overtime], [h(10), 0], 'January');
    eq([feb.additional, feb.overtime], [h(2), h(8)], 'February');
    const p = E.periodSummary(s, 0);
    eq([p.headroom, p.additional, p.overtime], [h(12), h(12), h(8)], 'period');
    eq(E.describeShift(s, only(s, '2027-02-01')).overtime, h(8), 'per shift');
  });

  test('37 h contract: every extra hour is overtime', () => {
    const s = nights(0, 37);
    setDay(s, '2027-01-07', [shift('2027-01-07T21:45', '2027-01-08T07:45', 'extra')]);
    const jan = E.monthSummary(s, 2027, 1).totals;
    eq([jan.additional, jan.overtime], [0, h(10)]);
  });

  test('extra hours still earn night and weekend', () => {
    const s = nights(0);
    setDay(s, '2027-01-08', [shift('2027-01-08T21:45', '2027-01-09T07:45', 'extra')]); // Friday
    const r = E.describeShift(s, only(s, '2027-01-08'));
    eq([r.paid, r.night, r.weekend, r.additional], [h(10), h(8.25), h(7.75), h(10)]);
  });

  test('a new rota period starts a new allowance', () => {
    const s = nights(0);
    // 14 Feb is the last day of period 0; 15 Feb starts period 1. Both are off days.
    setDay(s, '2027-01-07', [shift('2027-01-07T21:45', '2027-01-08T07:45', 'extra')]);
    setDay(s, '2027-01-08', [shift('2027-01-08T21:45', '2027-01-09T07:45', 'extra')]);
    setDay(s, '2027-02-15', [shift('2027-02-15T21:45', '2027-02-16T07:45', 'extra')]);
    eq([E.periodSummary(s, 0).additional, E.periodSummary(s, 0).overtime], [h(12), h(8)], 'period 0');
    eq([E.periodSummary(s, 1).additional, E.periodSummary(s, 1).overtime], [h(10), 0], 'period 1');
  });

  test('a swap moves a shift without creating extra hours', () => {
    const s = nights(0);
    const before = E.monthSummary(s, 2027, 1).totals;
    setDay(s, '2027-01-11', []); // rostered night given away
    setDay(s, '2027-01-14', [shift('2027-01-14T21:45', '2027-01-15T07:45', 'swap')]);
    const after = E.monthSummary(s, 2027, 1).totals;
    eq([after.rostered, after.additional, after.overtime], [before.rostered, 0, 0]);
  });

  /* ---- TOIL -------------------------------------------------------------- */

  test('TOIL: ten late hours bank 10 h; a night taken as TOIL spends it and keeps its enhancements', () => {
    const s = nights(0);
    // Stay an hour late (07:45-08:45) after ten rostered nights.
    const on = [];
    for (let d = D.parseDate('2027-01-04'); on.length < 10; d++) if (E.rotaShifts(s, d).length) on.push(d);
    for (const d of on) {
      const sh = E.rotaShifts(s, d)[0];
      setDay(s, D.isoDate(d), [E.shiftToStored(sh), shift(D.isoDateTime(sh.end), D.isoDateTime(sh.end + 60), 'toil-earned')]);
    }
    eq(E.toilBalance(s), h(10), 'banked');
    const late = E.describeShift(s, E.shiftsForDay(s, on[0])[1]);
    eq([late.paid, late.toil], [0, 60], 'late hour is unpaid and banked');
    // Take Friday 29 Jan's night off as TOIL (not one of the ten late nights).
    setDay(s, '2027-01-29', [shift('2027-01-29T21:45', '2027-01-30T07:45', 'toil-taken')]);
    eq(E.toilBalance(s), 0, 'spent');
    const r = E.describeShift(s, only(s, '2027-01-29'));
    eq([r.paid, r.night, r.weekend], [h(10), h(8.25), h(7.75)], 'paid as worked');
    s.toil.push({ date: '2027-01-25', minutes: 90, type: 'earned', note: 'NVQ study' });
    eq(E.toilBalance(s), 90, 'manual entry');
    eq(E.monthSummary(s, 2027, 1).totals.toilEarned, h(10) + 90, 'month earned');
  });

  test('changing the rota "from today" leaves past days as they were', () => {
    const s = nights(0);
    const before = E.monthSummary(s, 2027, 1).totals;
    // From 30 Dec: the night starting 31 Dec puts 7.75 h into January.
    E.freezeDays(s, D.parseDate('2026-12-30'), D.parseDate('2027-01-31'));
    s.rota.cells = s.rota.cells.map(c => (c ? null : { t: 'night' })); // the opposite pattern
    eq(E.monthSummary(s, 2027, 1).totals, before, 'January unchanged');
    eq(E.isChanged(s, D.parseDate('2027-01-04')), false, 'frozen days are not marked as changed');
    eq(E.shiftsForDay(s, D.parseDate('2027-02-04')).length, 0, 'February follows the new rota');
  });

  /* ---- Custom shifts --------------------------------------------------- */

  test('a custom rota cell (admin 09:00-13:00)', () => {
    const s = blank();
    s.rota.start = '2027-01-04';
    s.rota.cells = new Array(42).fill(null);
    s.rota.cells[0] = { custom: { name: 'Admin', start: '09:00', end: '13:00' } };
    eq(E.paidLength(only(s, '2027-01-04')), h(4));
    eq(E.rotaAverage(s), h(4) / 6);
  });

  /* ---- Calendar import (Quinyx-style feed) ---------------------------- */

  function feed(nightDays, opts) {
    opts = opts || {};
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:Quinyx WFM', 'X-WR-TIMEZONE:Europe/London',
      'BEGIN:VTIMEZONE', 'TZID:Europe/London', 'BEGIN:STANDARD', 'DTSTART:20261110T130818',
      'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0000', 'TZNAME:GMT', 'END:STANDARD', 'END:VTIMEZONE'];
    const stamp = iso => iso.replace(/[-:]/g, '') + '00';
    let n = 0;
    const ev = (start, end, summary) => {
      L.push('BEGIN:VEVENT', 'DTSTART;TZID=Europe/London:' + stamp(start), 'DTEND;TZID=Europe/London:' + stamp(end),
        'UID:test-' + (n++), 'DESCRIPTION:' + summary + ' details', 'Synced with Quinyx: 2027-02-01 13:08',
        'LOCATION:Somewhere', 'STATUS:CONFIRMED', 'SUMMARY: q: ' + summary, 'END:VEVENT');
    };
    for (const iso of nightDays) {
      const next = D.isoDate(D.parseDate(iso) + 1);
      ev(iso + 'T21:45', next + 'T06:00', 'Night Shift');
      ev(next + 'T06:00', next + 'T07:45', 'WAKING NIGHT');
    }
    for (const iso of opts.rest || []) ev(iso + 'T00:00', D.isoDate(D.parseDate(iso) + 1) + 'T00:00', 'REST DAY');
    for (const iso of opts.leave || []) ev(iso + 'T00:00', D.isoDate(D.parseDate(iso) + 1) + 'T00:00', 'Annual Leave');
    L.push('END:VCALENDAR');
    return L.join('\r\n');
  }
  const rotaNights = (s, from, to) => {
    const out = [];
    for (let d = D.parseDate(from); d <= D.parseDate(to); d++) if (E.rotaShifts(s, d).length) out.push(D.isoDate(d));
    return out;
  };

  test('feed: parses Quinyx quirks (bare line breaks, "q:" titles, local times)', () => {
    const ev = I.parse(feed(['2027-01-04']));
    eq(ev.length, 2, 'two events');
    eq(ev.map(e => e.summary), ['Night Shift', 'WAKING NIGHT']);
    eq([D.isoDateTime(ev[0].start), D.isoDateTime(ev[1].end)], ['2027-01-04T21:45', '2027-01-05T07:45']);
  });

  test('feed: the two halves of a night are joined into one shift', () => {
    const sh = I.toShifts(I.parse(feed(['2027-01-04', '2027-01-05'])));
    eq(sh.map(x => [D.isoDateTime(x.start), D.isoDateTime(x.end)]),
      [['2027-01-04T21:45', '2027-01-05T07:45'], ['2027-01-05T21:45', '2027-01-06T07:45']]);
  });

  test('feed: UTC times become UK local times', () => {
    eq(D.isoDateTime(I.parseICalDate('20260701T203000Z').min), '2026-07-01T21:30', 'summer');
    eq(D.isoDateTime(I.parseICalDate('20260115T203000Z').min), '2026-01-15T20:30', 'winter');
  });

  test('feed matching the rota gives no differences', () => {
    const s = nights(0);
    const r = I.reconcile(s, I.parse(feed(rotaNights(s, '2027-01-04', '2027-01-30'), { rest: ['2027-01-08', '2027-01-09'] })));
    eq(r.diffs.length, 0);
    eq([D.isoDate(r.from), D.isoDate(r.to)], ['2027-01-04', '2027-01-31'], 'the whole window, edge days included');
    eq(r.edge, 0, 'whole nights at the edges are compared');
  });

  test('feed: a missing night and an added night are found, and resolving them sticks', () => {
    const s = nights(0);
    const before = E.monthSummary(s, 2027, 1).totals;
    const days = rotaNights(s, '2027-01-04', '2027-01-30').filter(x => x !== '2027-01-11').concat(['2027-01-14']).sort();
    const events = I.parse(feed(days));
    const r = I.reconcile(s, events);
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type]), [['2027-01-11', 'missing'], ['2027-01-14', 'added']]);
    I.applyDecision(s, r.diffs[0], 'remove');
    I.applyDecision(s, r.diffs[1], 'add-swap');
    eq(I.reconcile(s, events).diffs.length, 0, 'nothing left after resolving');
    const after = E.monthSummary(s, 2027, 1).totals;
    eq([after.rostered, after.overtime, after.additional], [before.rostered, 0, 0], 'a swap changes no totals');
    eq(only(s, '2027-01-14').templateId, 'night', 'matched to the Night template');
  });

  test('feed: leave on a rostered day keeps the shift', () => {
    const s = nights(0);
    const days = rotaNights(s, '2027-01-04', '2027-01-30').filter(x => x !== '2027-01-11');
    const r = I.reconcile(s, I.parse(feed(days, { leave: ['2027-01-11'] })));
    eq(r.diffs.length, 0);
  });

  test('feed: "keep" is remembered until the feed changes', () => {
    const s = nights(0);
    const days = rotaNights(s, '2027-01-04', '2027-01-30').filter(x => x !== '2027-01-11');
    const events = I.parse(feed(days));
    const r = I.reconcile(s, events);
    I.applyDecision(s, r.diffs[0], 'keep');
    eq(I.reconcile(s, events).diffs.length, 0, 'not asked again');
    eq(E.isChanged(s, D.parseDate('2027-01-11')), false, 'rota still applies');
  });

  test('feed: a day changed here but rostered in the feed offers "back to the rota"', () => {
    const s = nights(0);
    setDay(s, '2027-01-11', []); // removed here
    const events = I.parse(feed(rotaNights(s, '2027-01-04', '2027-01-30').concat(['2027-01-11']).sort()));
    const r = I.reconcile(s, events);
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type, d.rotaMatches]), [['2027-01-11', 'added', true]]);
    eq(I.choicesFor(r.diffs[0])[0][0], 'reset');
    I.applyDecision(s, r.diffs[0], 'reset');
    eq([E.isChanged(s, D.parseDate('2027-01-11')), E.shiftsForDay(s, D.parseDate('2027-01-11')).length], [false, 1]);
    eq(I.reconcile(s, events).diffs.length, 0, 'settled');
  });

  test('feed with no rota: shifts come in as rostered', () => {
    const s = blank();
    const events = I.parse(feed(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-10']));
    const r = I.reconcile(s, events);
    // The first and last nights are whole Night shifts, so they count too.
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type]), [['2027-01-04', 'added'], ['2027-01-05', 'added'], ['2027-01-06', 'added'], ['2027-01-10', 'added']]);
    r.diffs.forEach(d => I.applyDecision(s, d, 'add-rota'));
    eq(E.monthSummary(s, 2027, 1).totals.rostered, h(40));
    eq(I.reconcile(s, events).diffs.length, 0);
  });

  /* Quinyx-style feed text from a list of [start, end, title]. */
  function rawFeed(list) {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-TIMEZONE:Europe/London'];
    const stamp = iso => iso.replace(/[-:]/g, '') + '00';
    for (const [a, b, s] of list) L.push('BEGIN:VEVENT', 'DTSTART;TZID=Europe/London:' + stamp(a), 'DTEND;TZID=Europe/London:' + stamp(b), 'SUMMARY: q: ' + s, 'END:VEVENT');
    L.push('END:VCALENDAR');
    return L.join('\r\n');
  }
  /* The rota's nights from..to as Quinyx sends them, with one night's end moved. */
  function nightFeed(s, from, to, changes) {
    const list = [];
    for (const iso of rotaNights(s, from, to)) {
      const next = D.isoDate(D.parseDate(iso) + 1);
      const c = (changes || {})[iso] || {};
      list.push([iso + 'T' + (c.start || '21:45'), next + 'T06:00', 'Night Shift'], [next + 'T06:00', next + 'T' + (c.end || '07:45'), 'WAKING NIGHT']);
    }
    return list;
  }

  test('feed: a night an hour longer in Quinyx is an hour\'s difference; paid extra time settles it', () => {
    const s = nights(0);
    const events = I.parse(rawFeed(nightFeed(s, '2027-01-04', '2027-01-30', { '2027-01-11': { end: '08:45' } })));
    const r = I.reconcile(s, events);
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type, d.delta.direction, d.delta.moreMin]), [['2027-01-11', 'times', 'longer', 60]]);
    eq(I.choicesFor(r.diffs[0]).map(c => c[0]), ['extend-extra', 'extend-toil', 'replace', 'keep']);
    I.applyDecision(s, r.diffs[0], 'extend-extra');
    eq(E.shiftsForDay(s, D.parseDate('2027-01-11')).map(x => [x.kind, x.label]), [['rota', 'Night'], ['extra', 'Stayed late']]);
    eq(I.reconcile(s, events).diffs.length, 0, 'settled');
    eq(E.monthSummary(s, 2027, 1).totals.extra, 60, 'an hour extra');
  });

  test('feed: a night an hour shorter, using Quinyx\'s times, leaves an hour owed', () => {
    const s = nights(0);
    const events = I.parse(rawFeed(nightFeed(s, '2027-01-04', '2027-01-30', { '2027-01-11': { end: '06:45' } })));
    const r = I.reconcile(s, events);
    eq(r.diffs.map(d => [d.type, d.delta.direction, d.delta.lessMin]), [['times', 'shorter', 60]]);
    I.applyDecision(s, r.diffs[0], 'replace');
    eq(E.shiftsForDay(s, D.parseDate('2027-01-11')).map(x => [x.kind, D.isoDateTime(x.end)]), [['rota', '2027-01-12T06:45']]);
    eq(E.periodSummary(s, 0).owed, 60, 'owed');
    eq(I.reconcile(s, events).diffs.length, 0, 'settled');
  });

  test('feed: staying late that Quinyx doesn\'t show is flagged; keeping it lists it for the manager', () => {
    const s = nights(0);
    const sh = E.rotaShifts(s, D.parseDate('2027-01-11'))[0];
    setDay(s, '2027-01-11', [E.shiftToStored(sh), shift('2027-01-12T07:45', '2027-01-12T08:45', 'extra', { label: 'Stayed late' })]);
    const events = I.parse(rawFeed(nightFeed(s, '2027-01-04', '2027-01-30')));
    const r = I.reconcile(s, events);
    eq(r.diffs.map(d => [D.isoDate(d.day), d.delta.direction, d.delta.lessMin]), [['2027-01-11', 'shorter', 60]]);
    I.applyDecision(s, r.diffs[0], 'keep');
    const again = I.reconcile(s, events);
    eq([again.diffs.length, again.kept.length], [0, 1], 'not asked again, but listed');
    eq(I.describeDiff(again.kept[0]), 'Mon 11 Jan: I have 21:45–08:45; Quinyx shows 21:45–07:45 (1.00 h more in my calendar).');
  });

  test('feed: an extra shift on a day off that Quinyx lacks is "not in Quinyx"', () => {
    const s = nights(0);
    setDay(s, '2027-01-14', [shift('2027-01-14T09:00', '2027-01-14T15:00', 'extra')]);
    const r = I.reconcile(s, I.parse(rawFeed(nightFeed(s, '2027-01-04', '2027-01-30'))));
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type]), [['2027-01-14', 'unrecorded']]);
  });

  test('feed starting part-way through a night: only the end is compared', () => {
    const s = nights(3); // nights on 3, 4, 5 Jan... the night of 3 Jan ends on the feed's first morning
    const list = [['2027-01-04T06:00', '2027-01-04T07:45', 'WAKING NIGHT']].concat(nightFeed(s, '2027-01-04', '2027-01-30'));
    let r = I.reconcile(s, I.parse(rawFeed(list)));
    eq([r.diffs.length, r.edge], [0, 0], 'the tail matches');
    list[0][1] = '2027-01-04T08:45';
    r = I.reconcile(s, I.parse(rawFeed(list)));
    eq(r.diffs.map(d => [D.isoDate(d.day), d.delta.moreMin, d.cutL]), [['2027-01-03', 60, true]], 'an hour later at the end is found');
    I.applyDecision(s, r.diffs[0], 'replace');
    eq(E.shiftsForDay(s, D.parseDate('2027-01-03')).map(x => [D.isoDateTime(x.start), D.isoDateTime(x.end)]), [['2027-01-03T21:45', '2027-01-04T08:45']], 'start kept');
  });

  test('feed ending part-way through a night: the half night is not a difference', () => {
    const s = nights(0);
    const list = nightFeed(s, '2027-01-04', '2027-01-24');
    const last = rotaNights(s, '2027-01-25', '2027-01-30')[0];
    list.push([last + 'T21:45', D.isoDate(D.parseDate(last) + 1) + 'T06:00', 'Night Shift']); // its second half isn't sent
    eq(I.reconcile(s, I.parse(rawFeed(list))).diffs.length, 0);
  });

  test('feed: a rostered shift missing at the end of the window, cut off, is left out rather than flagged', () => {
    const s = nights(0);
    const list = nightFeed(s, '2027-01-04', '2027-01-20').concat([['2027-01-21T00:00', '2027-01-22T00:00', 'REST DAY']]);
    const r = I.reconcile(s, I.parse(rawFeed(list)));
    // The night of 21 Jan starts inside the window and isn't in the feed: a real difference.
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type]), rotaNights(s, '2027-01-21', '2027-01-21').map(x => [x, 'missing']));
  });

  test('feed: two differences on one day are decided separately (blind review, 11 Dec)', () => {
    const s = nights(0);
    const night = rotaNights(s, '2027-01-04', '2027-01-30')[3];
    const next = D.isoDate(D.parseDate(night) + 1);
    // That night ends at 06:45 in Quinyx, and Quinyx has a separate 08:00-12:00 shift the same day.
    const list = nightFeed(s, '2027-01-04', '2027-01-30', { [night]: { end: '06:45' } }).concat([[night + 'T08:00', night + 'T12:00', 'Day Shift']]);
    const events = I.parse(rawFeed(list));
    const r = I.reconcile(s, events);
    eq(r.diffs.map(d => [D.isoDate(d.day), d.type]).sort(), [[night, 'added'], [night, 'times']]);
    I.applyDecision(s, r.diffs.find(d => d.type === 'added'), 'add-extra', { settle: false });
    I.applyDecision(s, r.diffs.find(d => d.type === 'times'), 'keep', { settle: true });
    eq(E.shiftsForDay(s, D.parseDate(night)).map(x => [x.kind, D.isoDateTime(x.start), D.isoDateTime(x.end)]),
      [['extra', night + 'T08:00', night + 'T12:00'], ['rota', night + 'T21:45', next + 'T07:45']], 'the day shift added; the night left alone');
    eq(I.reconcile(s, events).diffs.length, 0, 'settled');
  });

  test('feed: all-day entries that aren\'t rest days or leave are not 24-hour shifts', () => {
    const s = nights(0);
    const list = nightFeed(s, '2027-01-04', '2027-01-30').concat([['2027-01-14T00:00', '2027-01-15T00:00', 'Training']]);
    eq(I.reconcile(s, I.parse(rawFeed(list))).diffs.length, 0);
    const r = I.reconcile(s, I.parse(rawFeed(list)), { Training: 'work' });
    eq(r.diffs.map(d => d.type), ['added'], 'unless chosen as a shift');
  });

  test('feed: a byte-order mark at the start is ignored', () =>
    eq(I.parse('﻿' + rawFeed([['2027-01-04T09:00', '2027-01-04T17:00', 'Day']])).length, 1));

  test('feed: webcal links become https', () =>
    eq(I.feedUrl('webcal://app.example.com/webcal/?id=abc'), 'https://app.example.com/webcal/?id=abc'));

  /* ---- Hours owed --------------------------------------------------------- */

  test('removing a rostered night owes 10 h for the period; a swap pays it back', () => {
    const s = nights(0);
    eq(E.periodSummary(s, 0).owed, 0, 'as rostered');
    setDay(s, '2027-01-11', []);
    eq(E.periodSummary(s, 0).owed, h(10), 'owed');
    eq(E.dayBalance(s, D.parseDate('2027-01-11')).diff, -h(10), 'the day is 10 h short');
    setDay(s, '2027-01-14', [shift('2027-01-14T21:45', '2027-01-15T07:45', 'swap')]);
    eq(E.periodSummary(s, 0).owed, 0, 'made up by the swap');
  });

  test('time taken as TOIL is not owed', () => {
    const s = nights(0);
    setDay(s, '2027-01-11', [shift('2027-01-11T21:45', '2027-01-12T06:45'), shift('2027-01-12T06:45', '2027-01-12T07:45', 'toil-taken')]);
    eq(E.periodSummary(s, 0).owed, 0);
  });

  test('a day frozen by a rota change, then changed, is still judged against the old rota', () => {
    const s = nights(0);
    E.freezeDays(s, D.parseDate('2027-01-04'), D.parseDate('2027-01-31'));
    s.rota.cells = s.rota.cells.map(() => null); // the new rota has no shifts at all
    eq(E.periodSummary(s, 0).owed, 0, 'frozen: nothing owed');
    E.setDayShifts(s, D.parseDate('2027-01-11'), []);
    eq(E.periodSummary(s, 0).owed, h(10), 'removing a frozen night owes it');
    E.resetDay(s, D.parseDate('2027-01-11'));
    eq([E.shiftsForDay(s, D.parseDate('2027-01-11')).length, E.periodSummary(s, 0).owed], [1, 0], 'back to the old rota, not the new');
  });

  test('days changed by hand before a rota change are still judged against the old rota (blind review, 11 Dec)', () => {
    const s = nights(0);
    const removed = rotaNights(s, '2027-01-04', '2027-01-30')[2];
    setDay(s, removed, []);
    setDay(s, '2027-01-07', [shift('2027-01-07T21:45', '2027-01-08T07:45', 'extra')]); // an off day
    const owedBefore = E.periodSummary(s, 0).owed;
    E.unfreezeFrom(s, D.parseDate('2027-03-01'));
    E.freezeDays(s, D.parseDate('2027-03-01') - 400, D.parseDate('2027-02-28'));
    s.rota.cells = s.rota.cells.map(c => (c ? null : { t: 'night' })); // the opposite pattern
    eq([owedBefore, E.periodSummary(s, 0).owed], [h(10), h(10)], 'still 10 h owed');
    eq(E.dayBalance(s, D.parseDate('2027-01-07')).diff, 0, 'the extra night is not short of the new rota');
    E.resetDay(s, D.parseDate(removed));
    eq(E.shiftsForDay(s, D.parseDate(removed)).length, 1, 'back to the old rota\'s night');
    eq(E.shiftsForDay(s, D.parseDate('2027-01-07')).length, 1, 'the extra night stays');
  });

  test('a rota change from a future date: days before it keep the old rota', () => {
    const s = nights(0);
    const today = D.parseDate('2027-01-10'), from = D.parseDate('2027-02-01');
    E.unfreezeFrom(s, from);
    E.freezeDays(s, Math.min(from, today) - 400, from - 1);
    const counts = (a, b) => { const o = []; for (let d = D.parseDate(a); d <= D.parseDate(b); d++) o.push(E.shiftsForDay(s, d).length); return o; };
    const oldJan = counts('2027-01-01', '2027-01-31');
    const old = s.rota.cells;
    s.rota.cells = old.map(c => (c ? null : { t: 'night' })); // the opposite pattern
    const newFeb = [];
    for (let d = D.parseDate('2027-02-01'); d <= D.parseDate('2027-02-07'); d++) newFeb.push(E.rotaShifts(s, d).length);
    eq(counts('2027-01-01', '2027-01-31'), oldJan, 'January as before');
    eq(counts('2027-02-01', '2027-02-07'), newFeb, 'February on the new rota');
    // A second change, from 20 January back to the first rota, takes over the days the first change froze.
    E.unfreezeFrom(s, D.parseDate('2027-01-20'));
    E.freezeDays(s, D.parseDate('2027-01-20') - 400, D.parseDate('2027-01-19'));
    s.rota.cells = old;
    eq(counts('2027-01-01', '2027-01-31'), oldJan, 'January still the first rota');
    const firstFeb = [];
    for (let d = D.parseDate('2027-02-01'); d <= D.parseDate('2027-02-07'); d++) firstFeb.push(E.rotaShifts(s, d).length);
    eq(counts('2027-02-01', '2027-02-07'), firstFeb, 'February back on the first rota');
    if (JSON.stringify(firstFeb) === JSON.stringify(newFeb)) throw new Error('the two rotas should differ in February');
  });

  test('the day the current rota took effect, read from the days kept', () => {
    const s = nights(0), from = D.parseDate('2027-02-01');
    eq(E.rotaSince(s), null, 'no change yet');
    setDay(s, '2027-03-01', []);
    eq(E.rotaSince(s), null, 'a day changed by hand is not a rota change');
    E.freezeDays(s, from - 400, from - 1);
    eq(D.isoDate(E.rotaSince(s)), '2027-02-01');
    E.setDayShifts(s, from - 1, []); // the last kept day, changed by hand
    eq(D.isoDate(E.rotaSince(s)), '2027-02-01', 'still known');
    E.unfreezeFrom(s, -Infinity);
    eq(E.rotaSince(s), null, 'nothing kept');
  });

  /* ---- Pay forecast ------------------------------------------------------ */

  test('pay from pro-rata salary: 25,000 / 52.14 weeks / 35 h', () => {
    const s = blank();
    s.settings.payBasis = 'prorata'; s.settings.payAmount = 25000;
    const f = E.payFigures(s);
    near(f.hourly, 25000 / 1825, 'hourly'); // 365/7 x 35 = 1825 hours a year
    eq(f.monthly, 2083.33, 'monthly');
  });

  test('pay from an hourly rate includes the salary (fixes 0.1.x)', () => {
    const s = blank();
    s.settings.payBasis = 'hourly'; s.settings.payAmount = 13.70;
    eq(E.payFigures(s).monthly, 2083.54, '13.70 x 1825 h / 12');
    const f = E.payForecast(s, 2026, 8);
    eq(f.lines[0].key, 'salary');
  });

  test('pay from a full-time salary is scaled to contracted hours', () => {
    const s = blank();
    s.settings.payBasis = 'fulltime'; s.settings.payAmount = 26450; // 37 h full time, 35 h contract
    const f = E.payFigures(s);
    eq(f.monthly, 2085.02, '26,450 x 35/37 / 12');
    near(f.hourly, 26450 / (365 / 7 * 37), 'hourly from full-time hours');
  });

  test('old pay settings move to the new ones', () => {
    const s = SA.store.migrate({ settings: { annualPay: 24000 }, rota: { weeks: 6 } });
    eq([s.settings.payBasis, s.settings.payAmount, 'annualPay' in s.settings], ['prorata', 24000, false]);
    const h = SA.store.migrate({ settings: { hourlyRate: 13.5 }, rota: { weeks: 6 } });
    eq([h.settings.payBasis, h.settings.payAmount], ['hourly', 13.5]);
  });

  test('pay forecast: September salary plus August enhancements', () => {
    const s = blank();
    s.settings.payBasis = 'prorata'; s.settings.payAmount = 25000;
    setDay(s, '2026-08-30', [shift('2026-08-30T21:45', '2026-08-31T07:45')]);
    const f = E.payForecast(s, 2026, 8);
    // £13.69863 an hour; each rate is rounded to the penny before the hours:
    // night 8.25 h x £4.52, weekend 2.25 h x £6.85, bank holiday 7.75 h x £13.70.
    eq(f.lines.map(l => [l.key, l.unit, l.amount]),
      [['salary', undefined, 2083.33], ['night', 4.52, 37.29], ['weekend', 6.85, 15.41], ['bh', 13.7, 106.18]]);
    eq(f.total, 2242.21, 'total before tax');
    eq(D.isoDate(f.payday), '2026-09-25', 'a Friday');
  });

  test('a payslip from 11 Dec 2026: 132 h of nights on £29,345.13 for 35 h pay £700.92', () => {
    const hourly = 29345.13 / (365 / 7) / 35; // £16.0795
    eq(E.unitRate(hourly, 0.33), 5.31, 'night rate to the penny');
    eq(Math.round(132 * E.unitRate(hourly, 0.33) * 100) / 100, 700.92);
    eq([E.unitRate(hourly, 0.5), E.unitRate(hourly, 1), E.unitRate(hourly, 1.5)], [8.04, 16.08, 24.12]);
  });

  test('a contract without enhancements: no night, weekend or bank-holiday hours, extra hours still count', () => {
    const s = nights(0);
    s.settings.enhancements = false;
    setDay(s, '2027-01-07', [shift('2027-01-07T21:45', '2027-01-08T07:45', 'extra')]);
    const t = E.monthSummary(s, 2027, 1).totals;
    eq([t.night, t.weekend, t.bh, t.additional], [0, 0, 0, h(10)]);
  });

  test('LGPS band from yearly pay: one busy month doesn\'t move it', () => {
    const s = nights(0);
    Object.assign(s.settings, { payBasis: 'prorata', payAmount: 29345.13, pension: { type: 'lgps' } });
    const before = E.payForecast(s, 2027, 2).deductions.lines.find(l => l.key === 'pension').note;
    // Three extra nights in February.
    for (const d of ['2027-02-04', '2027-02-05', '2027-02-06']) if (!E.rotaShifts(s, D.parseDate(d)).length) setDay(s, d, [shift(d + 'T21:45', D.isoDate(D.parseDate(d) + 1) + 'T07:45', 'extra')]);
    const after = E.payForecast(s, 2027, 2);
    const yearly = E.yearlyPay(s, 2027, 2, E.payFigures(s));
    eq(after.deductions.lines.find(l => l.key === 'pension').note.split(',')[0], before.split(',')[0], 'same band');
    if (!(yearly > 29345.13)) throw new Error('extras count towards the band');
    const band = SA.deductions.lgpsBand(yearly, SA.deductions.YEARS[0]);
    if (!after.deductions.lines.find(l => l.key === 'pension').note.startsWith(Math.round(band * 1000) / 10 + '%, band from about')) throw new Error('band from the yearly figure');
  });

  /* ---- Deductions (2026/27, worked by hand) ------------------------------ */

  const X = SA.deductions;
  const sept = D.parseDate('2026-09-25');
  const ded = (settings, gross) => X.compute(Object.assign({ taxCode: '1257L', pension: { type: 'none' }, deductions: [] }, settings), gross, sept);
  const amounts = r => r.lines.map(l => [l.key, l.amount]);

  test('take-home on 1257L: tax 20% above 1,048.25, NI 8% above 1,048', () => {
    const r = ded({}, 2242.19);
    eq(amounts(r), [['tax', -238.60], ['ni', -95.54]]); // floor(1193.94) x 20%; 1194.19 x 8%
    eq(r.net, 1908.05);
  });

  test('LGPS: band worked out from pay (26,906 a year: 5.8%), taken before tax', () => {
    const r = ded({ pension: { type: 'lgps' } }, 2242.19);
    eq(amounts(r), [['pension', -130.05], ['tax', -212.60], ['ni', -95.54]]);
    eq(r.net, 1804.00);
    eq([X.lgpsBand(18400, X.YEARS[0]), X.lgpsBand(29000, X.YEARS[0]), X.lgpsBand(29000.01, X.YEARS[0])], [0.055, 0.058, 0.065]);
    eq(ded({ pension: { type: 'lgps', rate: 6.5, fiftyFifty: true } }, 2000).lines[0].amount, -65.00, 'set rate, halved');
  });

  test('student loans: Plan 2 9% over 2,448.75 and postgraduate 6% over 1,750, whole pounds', () => {
    const r = ded({ studentLoan: 'plan2', postgradLoan: true }, 3000);
    eq(amounts(r), [['tax', -390.20], ['ni', -156.16], ['loan', -49], ['pgl', -75]]);
    eq(r.net, 2329.64);
  });

  test('higher rate and the NI upper limit', () => {
    eq(amounts(ded({}, 6000)), [['tax', -1352.00], ['ni', -287.50]]); // 3,142 at 20% + 1,809 at 40%; 3,141 at 8% + 1,811 at 2%
  });

  test('tax codes: BR, NT, 0T, K, Scottish and Welsh', () => {
    const y = X.YEARS[0];
    eq([X.incomeTax(2000, 'BR', y), X.incomeTax(2000, 'NT', y), X.incomeTax(2000, '0T', y), X.incomeTax(2000, 'K100', y)],
      [400, 0, 400, 416.80]);
    eq(X.incomeTax(2500, 'S1257L', y), 287.27, 'Scottish: 331 at 19%, 1,082 at 20%, 38 at 21%');
    eq(X.incomeTax(2000, 'SBR', y), 400, 'Scottish basic rate');
    eq(X.incomeTax(2500, 'C1257L', y), X.incomeTax(2500, '1257L', y), 'Welsh rates match');
    eq(X.incomeTax(2500, '1257L M1', y), X.incomeTax(2500, '1257L', y), 'M1 ignored');
  });

  test('other pension: 5% of qualifying earnings, relief at source', () => {
    const r = ded({ pension: { type: 'other', rate: 5, qualifying: true, reliefAtSource: true } }, 2242.19);
    eq(amounts(r), [['pension', -68.89], ['tax', -238.60], ['ni', -95.54]]); // (2,242.19 - 520) x 5% x 80%
    eq(r.net, 1839.16);
  });

  test('own deductions: salary sacrifice before tax and NI, union after', () => {
    const r = ded({ deductions: [{ name: 'Cycle scheme', amount: 50, sacrifice: true }, { name: 'Union', amount: 15 }] }, 2242.19);
    eq(amounts(r), [['custom', -50], ['tax', -228.60], ['ni', -91.54], ['custom', -15]]);
    eq(r.net, 1857.05);
  });

  test('forecast carries take-home; rates past April 2027 are flagged as out of date', () => {
    const s = blank();
    s.settings.payBasis = 'prorata'; s.settings.payAmount = 25000;
    setDay(s, '2026-08-30', [shift('2026-08-30T21:45', '2026-08-31T07:45')]);
    eq(E.payForecast(s, 2026, 8).deductions.net, 1908.07);
    eq(X.yearFor(D.parseDate('2027-04-26')).stale, true);
    eq(X.yearFor(D.parseDate('2027-03-26')).stale, false);
  });

  test('pay days in 2026 match the real ones (26th, or the working day before)', () => {
    const s = blank();
    eq([6, 7, 8, 9, 10, 11].map(m => D.isoDate(E.payday(s, 2026, m))),
      ['2026-06-26', '2026-07-24', '2026-08-26', '2026-09-25', '2026-10-26', '2026-11-26']);
  });

  test('new users default to a 37 h contract', () => eq(SA.store.defaults().settings.contractHours, 37));

  test('pay day moves back from a weekend or bank holiday', () => {
    const s = blank();
    eq(D.isoDate(E.payday(s, 2026, 12)), '2026-12-24', 'Christmas Day');
    eq(D.isoDate(E.payday(s, 2027, 9)), '2027-09-24', '25 Sep 2027 is a Saturday');
    eq(E.nextPayMonth(s, D.parseDate('2026-12-10')), { y: 2026, m: 11 }, 'before pay day: last month');
    eq(E.nextPayMonth(s, D.parseDate('2026-12-28')), { y: 2026, m: 12 }, 'after pay day: this month');
  });

  /* ---- Storage and versions -------------------------------------------- */

  test('sleep-ins paid by the hour asleep', () => {
    const s = blank();
    s.rota.start = '2027-01-04';
    s.rota.cells = new Array(42).fill(null);
    s.rota.cells[2] = { t: 'sleepin' }; // 8 h asleep each
    Object.assign(s.settings, { payBasis: 'hourly', payAmount: 13.7, sleepInPay: 5, sleepInBasis: 'hour' });
    const line = E.payForecast(s, 2027, 1).lines.find(l => l.key === 'sleep');
    eq([line.sleepHours, line.amount], [8, 40], 'one sleep-in: 8 h x 5.00');
    s.settings.sleepInBasis = 'night';
    eq(E.payForecast(s, 2027, 1).lines.find(l => l.key === 'sleep').amount, 5, 'a night: 5.00');
  });

  test('backups leave the calendar link out unless asked; restoring keeps the phone\'s link', () => {
    const s = SA.store.defaults();
    s.settings.feedUrl = 'https://example.invalid/secret';
    eq(JSON.parse(SA.store.exportText(s)).state.settings.feedUrl, '', 'left out');
    eq(JSON.parse(SA.store.exportText(s, { includeLink: true })).state.settings.feedUrl, 'https://example.invalid/secret', 'included');
    eq(s.settings.feedUrl, 'https://example.invalid/secret', 'the app\'s own copy is untouched');
    const restored = SA.store.importText(SA.store.exportText(s), { settings: { feedUrl: 'https://example.invalid/mine' } });
    eq(restored.settings.feedUrl, 'https://example.invalid/mine');
  });

  /* ---- Exports -------------------------------------------------------------- */

  test('zip: what goes in comes out, with good checksums', () => {
    const files = SA.exporter.unzip(SA.exporter.zip([{ name: 'a.txt', text: 'Hello' }, { name: 'b/c.xml', text: '<x>£ – ✓</x>' }]));
    eq(files.map(f => [f.name, f.text, f.crcOk]), [['a.txt', 'Hello', true], ['b/c.xml', '<x>£ – ✓</x>', true]]);
    eq(SA.exporter.crc32(new TextEncoder().encode('123456789')), 0xCBF43926, 'standard check value');
  });

  test('timesheet: Excel and Word files hold the month\'s shifts and totals, and no pay', () => {
    const s = nights(0);
    s.settings.name = 'A. Tester';
    s.settings.payBasis = 'hourly'; s.settings.payAmount = 13.7;
    s.days['2027-01-11'] = { note: 'Swapped with B & C <test>' };
    const X = SA.exporter, ts = X.timesheet(s, 2027, 1);
    const all = Object.assign(X.defaultParts(), { notes: true });
    const sheet = X.unzip(X.xlsx(ts, all)).find(f => f.name === 'xl/worksheets/sheet1.xml').text;
    if (!sheet.includes('Timesheet: January 2027, A. Tester')) throw new Error('title');
    if (!sheet.includes('Swapped with B &amp; C &lt;test&gt;')) throw new Error('note escaped');
    if (/£/.test(sheet)) throw new Error('pay in the sheet');
    const doc = X.unzip(X.docx(ts, all)).find(f => f.name === 'word/document.xml').text;
    if (!doc.includes('Mon 11 Jan')) throw new Error('a shift in the document');
    const plain = X.text(ts, X.defaultParts());
    if (plain.includes('Swapped')) throw new Error('notes are off by default');
    if (/£/.test(plain)) throw new Error('pay in the text');
    eq(ts.rowTotals.paid, ts.rows.reduce((a, r) => a + r.paid, 0), 'totals add up');
  });

  test('PDF: a valid file (offsets, page count) with the month in it, and no pay', () => {
    const X = SA.exporter;
    eq([X.HELV.length, X.HELVB.length], [95, 95], 'a width for every character 32-126');
    const s = nights(0);
    s.settings.name = 'Zoë O’Brien'; // characters outside plain ASCII
    s.days['2027-01-11'] = { note: 'A long note '.repeat(30) };
    const bytes = X.pdf(X.timesheet(s, 2027, 1), Object.assign(X.defaultParts(), { notes: true, periods: true }));
    const raw = Array.from(bytes, b => String.fromCharCode(b)).join('');
    eq(raw.slice(0, 8), '%PDF-1.4');
    const xref = Number(/startxref\n(\d+)/.exec(raw)[1]);
    eq(raw.slice(xref, xref + 4), 'xref', 'startxref points at the table');
    const offsets = raw.slice(xref).split('\n').filter(l => / 00000 n $/.test(l)).map(l => Number(l.slice(0, 10)));
    offsets.forEach((o, i) => { if (raw.slice(o, o + String(i + 1).length + 6) !== (i + 1) + ' 0 obj') throw new Error('object ' + (i + 1) + ' offset'); });
    if (!raw.includes('(Timesheet: January 2027, Zo\u00EB O\u0092Brien)')) throw new Error('title in Windows-1252');
    if (/£/.test(raw)) throw new Error('pay');
    const pages = Number(/\/Count (\d+)/.exec(raw)[1]);
    if (!(pages >= 1)) throw new Error('pages');
    eq((raw.match(/\/Type \/Page /g) || []).length, pages, 'every page listed');
  });

  test('calendar file: shifts read back with the same times; TOIL taken left out', () => {
    const s = nights(0);
    setDay(s, '2027-01-11', [shift('2027-01-11T21:45', '2027-01-12T07:45', 'toil-taken')]);
    s.days['2027-01-05'] = { note: 'Note; with, commas' };
    const f = SA.exporter.ics(s, D.parseDate('2027-01-04'), D.parseDate('2027-01-17'), { notes: true });
    const back = I.parse(f.text);
    const want = E.shiftsInRange(s, D.parseDate('2027-01-04'), D.parseDate('2027-01-17')).filter(x => x.kind !== 'toil-taken');
    eq(back.map(e => [e.start, e.end]), want.map(x => [x.start, x.end]));
    eq(f.count, want.length);
    if (!SA.exporter.ics(Object.assign(s, { days: Object.assign(s.days, { '2027-01-06': { note: 'a\\b' } }) }), D.parseDate('2027-01-06'), D.parseDate('2027-01-06'), { notes: true }).text.includes('a\\\\b')) throw new Error('backslash escaped');
    if (!/UID:shift-2027-01-04-1@/.test(f.text)) throw new Error('one ID per day and slot');
    const desc = f.text.split('\r\n').filter(l => l.startsWith('DESCRIPTION:'))[1];
    eq(desc, 'DESCRIPTION:Rostered\\nNote\\; with\\, commas', 'note escaped');
    if (f.text.split('\r\n').some(l => new TextEncoder().encode(l).length > 75)) throw new Error('a line over 75 octets');
  });

  test('backup round trip', () => {
    const s = nights(0);
    setDay(s, '2027-01-07', [shift('2027-01-07T21:45', '2027-01-08T07:45', 'extra')]);
    s.toil.push({ date: '2027-01-25', minutes: 90, type: 'earned', note: 'NVQ' });
    const back = SA.store.importText(SA.store.exportText(s));
    eq(back, SA.store.migrate(JSON.parse(JSON.stringify(s))));
  });

  test('version comparison', () => {
    eq(SA.platform.cmpVersions('v0.2.0', '0.1.0'), 1);
    eq(SA.platform.cmpVersions('1.9.9', '1.10.0'), -1);
    eq(SA.platform.cmpVersions('1.0', '1.0.0'), 0);
  });

  /* ---- Report ----------------------------------------------------------- */

  const failed = results.filter(r => !r.ok);
  const out = document.getElementById('out');
  out.textContent = results.map(r => (r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.ok ? '' : '\n     ' + r.msg)).join('\n') +
    '\n\nRESULT: ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed';
  document.title = failed.length ? 'FAILED' : 'PASSED';
})();
