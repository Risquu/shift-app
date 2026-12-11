/* Bank holidays in England and Wales, worked out from the rules rather than a
 * list, so the app keeps working in future years. One-off holidays (a
 * coronation, a jubilee) are added by hand in Settings.
 *
 * When Christmas Day, Boxing Day or New Year's Day falls at a weekend, the next
 * free weekday becomes a substitute bank holiday. By default only the
 * substitute pays the bank-holiday rate (the weekend day itself pays the
 * weekend rate, as the rota shows for Boxing Day 2026); a setting pays both.
 */
(function (SA) {
  'use strict';
  const D = SA.dates;

  /* Easter Sunday (anonymous Gregorian algorithm). */
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return D.dayFromYMD(y, month, day);
  }

  function firstMonday(y, m) {
    let day = D.dayFromYMD(y, m, 1);
    while (D.weekday(day) !== 0) day++;
    return day;
  }

  function lastMonday(y, m) {
    let day = D.dayFromYMD(y, m, D.daysInMonth(y, m));
    while (D.weekday(day) !== 0) day--;
    return day;
  }

  /* Every bank holiday of a year. kind: 'holiday' (a weekday holiday),
   * 'actual' (the real date, falling at a weekend) or 'substitute'. */
  function forYear(y) {
    const list = [];
    const e = easter(y);
    list.push({ day: e - 2, name: 'Good Friday', kind: 'holiday' });
    list.push({ day: e + 1, name: 'Easter Monday', kind: 'holiday' });
    list.push({ day: firstMonday(y, 5), name: 'Early May bank holiday', kind: 'holiday' });
    list.push({ day: lastMonday(y, 5), name: 'Spring bank holiday', kind: 'holiday' });
    list.push({ day: lastMonday(y, 8), name: 'Summer bank holiday', kind: 'holiday' });

    const fixed = [
      [D.dayFromYMD(y, 1, 1), "New Year's Day"],
      [D.dayFromYMD(y, 12, 25), 'Christmas Day'],
      [D.dayFromYMD(y, 12, 26), 'Boxing Day'],
    ];
    const taken = new Set(list.map(h => h.day));
    for (const [day] of fixed) if (D.weekday(day) < 5) taken.add(day);
    for (const [day, name] of fixed) {
      if (D.weekday(day) < 5) { list.push({ day, name, kind: 'holiday' }); continue; }
      list.push({ day, name, kind: 'actual' });
      let s = day + 1;
      while (D.weekday(s) >= 5 || taken.has(s)) s++;
      taken.add(s);
      list.push({ day: s, name: name + ' (substitute day)', kind: 'substitute' });
    }
    return list.sort((a, b) => a.day - b.day);
  }

  /* The days that pay the bank-holiday rate, given the user's settings. */
  function paidDays(y, settings) {
    const out = [];
    for (const h of forYear(y)) {
      if (h.kind === 'actual' && settings.bhActualWeekendDay === false) continue;
      out.push(h);
    }
    const removed = new Set(settings.removedBankHolidays || []);
    const kept = out.filter(h => !removed.has(D.isoDate(h.day)));
    for (const iso of settings.extraBankHolidays || []) {
      const day = D.parseDate(iso);
      if (D.ymd(day).y === y && !kept.some(h => h.day === day)) {
        kept.push({ day, name: 'Added by you', kind: 'extra' });
      }
    }
    return kept.sort((a, b) => a.day - b.day);
  }

  /* A fast day -> bank holiday lookup for one set of settings. */
  function checker(settings) {
    const years = new Map();
    function set(y) {
      if (!years.has(y)) years.set(y, new Map(paidDays(y, settings).map(h => [h.day, h])));
      return years.get(y);
    }
    const fn = day => set(D.ymd(day).y).has(day);
    fn.info = day => set(D.ymd(day).y).get(day) || null;
    return fn;
  }

  SA.holidays = { easter, forYear, paidDays, checker };
})(window.SA = window.SA || {});
