/* The calculation engine.
 *
 * Shifts come from the repeating rota unless a day has been changed by hand
 * (or by a calendar import), in which case that day's own list replaces the
 * rota for it. Each shift is cut into pieces at every point where a rate can
 * change (midnight, the start and end of the night window, the edges of a
 * sleep-in), so every piece is uniformly night or not, weekend or not, bank
 * holiday or not, and lies in a single month.
 *
 * Pay rules (see the project README):
 * - every paid hour is paid at base rate; rostered hours are covered by salary;
 * - night, weekend and bank-holiday bonuses stack additively, per hour;
 * - extra hours are judged over the rota period: the first
 *   (full-time - contract) x weeks hours are "additional" (1x), the rest
 *   overtime (1.5x), filled in date order;
 * - TOIL earned is unpaid when worked; a shift taken as TOIL is paid as if
 *   worked, enhancements included.
 */
(function (SA) {
  'use strict';
  const D = SA.dates;
  const DAY = D.DAY;

  const KINDS = {
    'rota':        { label: 'Rostered',       short: 'Rostered',   paid: true,  rostered: true,  extra: false, toil: 0 },
    'swap':        { label: 'Swap',           short: 'Swap',       paid: true,  rostered: true,  extra: false, toil: 0 },
    'extra':       { label: 'Extra, paid',    short: 'Extra',      paid: true,  rostered: false, extra: true,  toil: 0 },
    'toil-earned': { label: 'Extra, as TOIL', short: 'TOIL earned', paid: false, rostered: false, extra: false, toil: 1 },
    'toil-taken':  { label: 'Taken as TOIL',  short: 'TOIL taken', paid: true,  rostered: true,  extra: false, toil: -1 },
  };
  function kind(k) { return KINDS[k] || KINDS.rota; }

  function templateById(state, id) {
    return (state.templates || []).find(t => t.id === id) || null;
  }

  /* A shift from a template-like spec {start, end, nextDay, sleep:{start,end}}
   * starting on the given day. */
  function specToShift(spec, day, kindName, extra) {
    const s = D.parseTime(spec.start);
    let e = D.parseTime(spec.end);
    if (spec.nextDay || e <= s) e += DAY;
    const start = day * DAY + s, end = day * DAY + e;
    const sleep = [];
    if (spec.sleep && spec.sleep.start && spec.sleep.end) {
      let ss = day * DAY + D.parseTime(spec.sleep.start);
      while (ss < start) ss += DAY;
      let se = day * DAY + D.parseTime(spec.sleep.end);
      while (se <= ss) se += DAY;
      if (ss < end) sleep.push({ start: ss, end: Math.min(se, end) });
    }
    return Object.assign({ day, start, end, kind: kindName || 'rota', sleep, templateId: null, label: '' }, extra || {});
  }

  /* ---- The rota ---------------------------------------------------------- */

  const FALLBACK_ANCHOR = D.dayFromYMD(2024, 1, 1); // a Monday

  function rotaAnchor(state) {
    return state.rota && state.rota.start ? D.parseDate(state.rota.start) : FALLBACK_ANCHOR;
  }
  function periodLength(state) { return Math.max(1, (state.rota && state.rota.weeks) || 6) * 7; }
  function periodIndex(state, day) { return Math.floor((day - rotaAnchor(state)) / periodLength(state)); }
  function periodRange(state, k) {
    const first = rotaAnchor(state) + k * periodLength(state);
    return { first, last: first + periodLength(state) - 1 };
  }

  function rotaCell(state, day) {
    const r = state.rota;
    if (!r || !r.start || !r.cells) return null;
    return r.cells[D.mod(day - rotaAnchor(state), periodLength(state))] || null;
  }

  function cellSpec(state, cell) {
    if (!cell) return null;
    if (cell.t) return templateById(state, cell.t);
    return cell.custom || null;
  }

  function rotaShifts(state, day) {
    const cell = rotaCell(state, day);
    const spec = cellSpec(state, cell);
    if (!spec) return [];
    return [specToShift(spec, day, 'rota', {
      templateId: cell.t || null, label: spec.name || 'Custom', source: 'rota',
    })];
  }

  /* ---- Days changed by hand ---------------------------------------------- */

  function storedToShift(s, day) {
    return {
      day,
      start: D.parseDateTime(s.start),
      end: D.parseDateTime(s.end),
      kind: s.kind || 'rota',
      sleep: (s.sleep || []).map(w => ({ start: D.parseDateTime(w.start), end: D.parseDateTime(w.end) })),
      templateId: s.templateId || null,
      label: s.label || '',
      was: s.was || null, // the kind before it was taken as TOIL
      source: 'day',
    };
  }

  function shiftToStored(sh) {
    const out = {
      start: D.isoDateTime(sh.start),
      end: D.isoDateTime(sh.end),
      kind: sh.kind || 'rota',
    };
    if (sh.sleep && sh.sleep.length) {
      out.sleep = sh.sleep.map(w => ({ start: D.isoDateTime(w.start), end: D.isoDateTime(w.end) }));
    }
    if (sh.templateId) out.templateId = sh.templateId;
    if (sh.label) out.label = sh.label;
    if (sh.was) out.was = sh.was;
    return out;
  }

  function dayRecord(state, day) { return state.days[D.isoDate(day)] || null; }
  /* Changed by the user or an import (days frozen when the rota changed don't count). */
  function isChanged(state, day) { const r = dayRecord(state, day); return !!(r && r.shifts && !r.frozen); }

  /* Before the rota changes "from today", write the old rota's shifts into the
   * past days so the change doesn't rewrite months already paid. */
  function freezeDays(state, first, last) {
    for (let d = first; d <= last; d++) {
      const iso = D.isoDate(d);
      const rec = state.days[iso];
      if (rec && rec.shifts) {
        // Changed by hand: remember what the old rota planned, for hours owed and "Back to the rota".
        if (!rec.frozen && !rec.base) state.days[iso] = Object.assign({}, rec, { base: rotaShifts(state, d).map(shiftToStored) });
        continue;
      }
      state.days[iso] = Object.assign({}, rec, { shifts: rotaShifts(state, d).map(shiftToStored), frozen: true });
    }
  }

  /* Before a new rota takes effect from a day, drop what older rota changes
   * froze on and after it, so the new rota applies there (notes stay). */
  function unfreezeFrom(state, first) {
    for (const iso of Object.keys(state.days)) {
      const rec = state.days[iso];
      if (!(rec.frozen || rec.base) || D.parseDate(iso) < first) continue;
      const r = Object.assign({}, rec);
      if (r.frozen) { delete r.shifts; delete r.frozen; }
      delete r.base; // a changed day is now judged against the new rota
      if (Object.keys(r).length) state.days[iso] = r; else delete state.days[iso];
    }
  }

  /* The day the current rota took effect: the day after the last one kept from
   * an older rota (frozen, or changed by hand and judged against it). In the
   * future while a planned change is waiting. Null if no days are kept. */
  function rotaSince(state) {
    let last = null;
    for (const iso of Object.keys(state.days)) {
      const rec = state.days[iso];
      if (!(rec.frozen || rec.base)) continue;
      const d = D.parseDate(iso);
      if (last == null || d > last) last = d;
    }
    return last == null ? null : last + 1;
  }

  /* What the rota planned for a day: the frozen shifts of an older rota, the
   * planned shifts saved when such a day was later changed, or the rota. */
  function baseShifts(state, day) {
    const rec = dayRecord(state, day);
    if (rec && rec.frozen && rec.shifts) return rec.shifts.map(s => storedToShift(s, day));
    if (rec && rec.base) return rec.base.map(s => storedToShift(s, day));
    return rotaShifts(state, day);
  }

  /* Write a day's shifts. A day frozen from an older rota keeps what that rota
   * planned (as base), so hours owed are still judged against it. */
  function setDayShifts(state, day, shifts) {
    const iso = D.isoDate(day);
    const rec = Object.assign({}, state.days[iso]);
    if (rec.frozen && rec.shifts && !rec.base) rec.base = rec.shifts;
    rec.shifts = shifts.slice().sort((a, b) => a.start - b.start).map(shiftToStored);
    delete rec.frozen;
    state.days[iso] = rec;
    return rec;
  }

  /* Back to what the rota planned (an older rota's shifts for a frozen day).
   * Keeps the day's note. */
  function resetDay(state, day) {
    const iso = D.isoDate(day);
    const rec = Object.assign({}, state.days[iso]);
    if (rec.base) { rec.shifts = rec.base; rec.frozen = true; } else { delete rec.shifts; delete rec.frozen; }
    delete rec.base; delete rec.importSig;
    if (Object.keys(rec).length) state.days[iso] = rec; else delete state.days[iso];
  }

  function shiftsForDay(state, day) {
    const rec = dayRecord(state, day);
    if (rec && rec.shifts) return rec.shifts.map(s => storedToShift(s, day)).sort((a, b) => a.start - b.start);
    return rotaShifts(state, day);
  }

  function shiftsInRange(state, firstDay, lastDay) {
    const out = [];
    for (let d = firstDay; d <= lastDay; d++) for (const s of shiftsForDay(state, d)) out.push(s);
    return out;
  }

  /* ---- Cutting shifts into pieces --------------------------------------- */

  function nightTest(settings) {
    const ns = D.parseTime(settings.nightStart), ne = D.parseTime(settings.nightEnd);
    if (ns === ne) return () => false;
    return ns > ne ? (t => t >= ns || t < ne) : (t => t >= ns && t < ne);
  }

  /* Cut a shift into pieces. On a contract without enhancements
   * (settings.enhancements false) no piece is night, weekend or bank holiday. */
  function pieces(shift, settings, isBH) {
    const enh = settings.enhancements !== false;
    const ns = D.parseTime(settings.nightStart), ne = D.parseTime(settings.nightEnd);
    const night = nightTest(settings);
    const cuts = new Set([shift.start, shift.end]);
    const inside = c => c > shift.start && c < shift.end;
    for (let d = D.dayOf(shift.start); d <= D.dayOf(shift.end); d++) {
      for (const t of [0, ns, ne]) if (inside(d * DAY + t)) cuts.add(d * DAY + t);
    }
    for (const w of shift.sleep || []) {
      if (inside(w.start)) cuts.add(w.start);
      if (inside(w.end)) cuts.add(w.end);
    }
    const pts = [...cuts].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (b <= a) continue;
      const day = D.dayOf(a);
      out.push({
        start: a, end: b, minutes: b - a, day,
        night: enh && night(a - day * DAY),
        weekend: enh && D.weekday(day) >= 5,
        bh: enh && isBH(day),
        sleep: (shift.sleep || []).some(w => a >= w.start && b <= w.end),
      });
    }
    return out;
  }

  function sleepMinutes(sh) {
    return (sh.sleep || []).reduce((s, w) => s + Math.max(0, Math.min(w.end, sh.end) - Math.max(w.start, sh.start)), 0);
  }
  function paidLength(sh) { return (sh.end - sh.start) - sleepMinutes(sh); }

  /* Rostered time on a day (rota, swaps, shifts taken as TOIL) against what
   * the rota planned. Negative: hours short, which are owed unless a swap or
   * extra rostered time elsewhere in the rota period makes them up. */
  function dayBalance(state, day) {
    const planned = baseShifts(state, day).reduce((a, sh) => a + paidLength(sh), 0);
    const rostered = shiftsForDay(state, day).filter(sh => kind(sh.kind).rostered).reduce((a, sh) => a + paidLength(sh), 0);
    return { planned, rostered, diff: rostered - planned };
  }

  /* ---- Extra hours: additional or overtime ------------------------------ */

  function headroom(state) {
    const s = state.settings;
    return Math.max(0, Math.round((Number(s.fullTimeHours) - Number(s.contractHours)) * (state.rota.weeks || 6) * 60));
  }

  /* Fill the period's additional-hours allowance with its extra hours in date
   * order; whatever doesn't fit is overtime. */
  function extraAllocation(state, k, isBH) {
    const { first, last } = periodRange(state, k);
    const pStart = first * DAY, pEnd = (last + 1) * DAY;
    const room = headroom(state);
    const ps = [];
    for (const sh of shiftsInRange(state, first - 2, last)) {
      if (!kind(sh.kind).extra) continue;
      for (const p of pieces(sh, state.settings, isBH)) {
        if (!p.sleep && p.start >= pStart && p.end <= pEnd) ps.push(p);
      }
    }
    ps.sort((a, b) => a.start - b.start);
    let left = room;
    const out = [];
    for (const p of ps) {
      const add = Math.min(left, p.minutes);
      left -= add;
      if (add > 0) out.push({ start: p.start, end: p.start + add, cls: 'additional' });
      if (p.minutes > add) out.push({ start: p.start + add, end: p.end, cls: 'overtime' });
    }
    return { k, first, last, headroom: room, used: room - left, out };
  }

  function allocationsBetween(state, firstDay, lastDay, isBH) {
    const out = [];
    for (let k = periodIndex(state, firstDay); k <= periodIndex(state, lastDay); k++) {
      for (const a of extraAllocation(state, k, isBH).out) out.push(a);
    }
    return out;
  }

  /* ---- Per shift ---------------------------------------------------------- */

  /* The whole of one shift, wherever its hours fall. */
  function describeShift(state, sh, isBH) {
    isBH = isBH || SA.holidays.checker(state.settings);
    const k = kind(sh.kind);
    const r = { paid: 0, worked: 0, night: 0, weekend: 0, bh: 0, sleep: 0, additional: 0, overtime: 0, toil: 0 };
    for (const p of pieces(sh, state.settings, isBH)) {
      if (p.sleep) { r.sleep += p.minutes; continue; }
      r.worked += p.minutes;
      if (!k.paid) continue;
      r.paid += p.minutes;
      if (p.night) r.night += p.minutes;
      if (p.weekend) r.weekend += p.minutes;
      if (p.bh) r.bh += p.minutes;
    }
    if (k.extra) {
      for (const a of allocationsBetween(state, D.dayOf(sh.start), D.dayOf(sh.end - 1), isBH)) {
        if (a.start >= sh.start && a.end <= sh.end) r[a.cls] += a.end - a.start;
      }
    }
    if (k.toil) r.toil = k.toil * paidLength(sh);
    return r;
  }

  /* ---- TOIL --------------------------------------------------------------- */

  function toilEntries(state) {
    const out = [];
    for (const iso of Object.keys(state.days)) {
      const rec = state.days[iso];
      if (!rec.shifts) continue;
      const day = D.parseDate(iso);
      for (const s of rec.shifts) {
        const k = kind(s.kind);
        if (!k.toil) continue;
        const sh = storedToShift(s, day);
        out.push({ day, minutes: k.toil * paidLength(sh), source: 'shift', kind: s.kind, label: s.label || '', shift: sh });
      }
    }
    (state.toil || []).forEach((t, i) => {
      out.push({
        day: D.parseDate(t.date), minutes: (t.type === 'taken' ? -1 : 1) * Number(t.minutes || 0),
        source: 'manual', kind: t.type === 'taken' ? 'toil-taken' : 'toil-earned', label: t.note || '', index: i,
      });
    });
    return out.sort((a, b) => a.day - b.day || b.minutes - a.minutes);
  }

  function toilBalance(state, uptoDay) {
    return toilEntries(state).filter(e => uptoDay == null || e.day <= uptoDay).reduce((s, e) => s + e.minutes, 0);
  }

  /* ---- Months ------------------------------------------------------------- */

  function monthSummary(state, y, m) {
    const isBH = SA.holidays.checker(state.settings);
    const { first, last } = D.monthRange(y, m);
    const mStart = first * DAY, mEnd = (last + 1) * DAY;
    const t = {
      paid: 0, rostered: 0, extra: 0, night: 0, weekend: 0, bh: 0, additional: 0, overtime: 0,
      sleepIns: 0, sleep: 0, toilEarned: 0, toilTaken: 0,
    };
    const rows = [], crossing = [];
    const allocs = allocationsBetween(state, first, last, isBH);

    for (const sh of shiftsInRange(state, first - 2, last)) {
      const k = kind(sh.kind);
      const row = {
        shift: sh, paid: 0, night: 0, weekend: 0, bh: 0, additional: 0, overtime: 0,
        sleep: 0, sleepIns: 0, toil: 0, inside: 0, outside: 0,
      };
      for (const p of pieces(sh, state.settings, isBH)) {
        const inMonth = p.start >= mStart && p.end <= mEnd;
        if (p.sleep) { if (inMonth) row.sleep += p.minutes; continue; }
        if (inMonth) row.inside += p.minutes; else row.outside += p.minutes;
        if (!inMonth || !k.paid) continue;
        row.paid += p.minutes;
        if (p.night) row.night += p.minutes;
        if (p.weekend) row.weekend += p.minutes;
        if (p.bh) row.bh += p.minutes;
      }
      for (const w of sh.sleep || []) if (w.start >= mStart && w.start < mEnd) row.sleepIns++;
      if (k.extra) {
        for (const a of allocs) {
          if (a.start >= sh.start && a.end <= sh.end && a.start >= mStart && a.end <= mEnd) row[a.cls] += a.end - a.start;
        }
      }
      if (k.toil && sh.day >= first && sh.day <= last) row.toil = k.toil * paidLength(sh);
      if (!row.inside && !row.sleep && !row.sleepIns && !row.toil) continue;

      rows.push(row);
      t.paid += row.paid;
      if (k.rostered) t.rostered += row.paid;
      if (k.extra) t.extra += row.paid;
      t.night += row.night; t.weekend += row.weekend; t.bh += row.bh;
      t.additional += row.additional; t.overtime += row.overtime;
      t.sleep += row.sleep; t.sleepIns += row.sleepIns;
      if (row.toil > 0) t.toilEarned += row.toil;
      if (row.toil < 0) t.toilTaken -= row.toil;
      if (row.inside && row.outside) crossing.push(row);
    }

    for (const e of toilEntries(state)) {
      if (e.source !== 'manual' || e.day < first || e.day > last) continue;
      if (e.minutes > 0) t.toilEarned += e.minutes; else t.toilTaken -= e.minutes;
    }

    const r = state.settings.rates;
    const value = (t.night * r.night + t.weekend * r.weekend + t.bh * r.bankHoliday +
      t.additional * r.additional + t.overtime * r.overtime) / 60;
    const next = D.addMonths(y, m, 1);
    return {
      y, m, first, last, totals: t, rows, crossing, value,
      toilBalance: toilBalance(state, last),
      payday: payday(state, next.y, next.m),
      periods: periodsBetween(state, first, last),
    };
  }

  /* ---- Pay ------------------------------------------------------------------ */

  /* Pay from whichever figure the user knows: an hourly rate, the salary for
   * their hours (pro rata), or the full-time salary. A year is 52.14 weeks
   * (365 / 7), as council pay scales use. */
  function payFigures(state) {
    const s = state.settings;
    const amount = Number(s.payAmount), contract = Number(s.contractHours), full = Number(s.fullTimeHours) || 37;
    if (!(amount > 0) || !(contract > 0)) return null;
    const weeks = 365 / 7;
    let hourly, annual;
    if (s.payBasis === 'hourly') { hourly = amount; annual = amount * weeks * contract; }
    else if (s.payBasis === 'fulltime') { hourly = amount / weeks / full; annual = amount * contract / full; }
    else { annual = amount; hourly = amount / weeks / contract; }
    return { hourly, annual, monthly: Math.round(annual / 12 * 100) / 100 };
  }

  /* An enhancement or extra-hours rate per hour, in pounds to the penny, as
   * payslips use it (half a penny rounds up). */
  function unitRate(hourly, mult) {
    return Math.round(hourly * mult * 100 + 1e-7) / 100;
  }

  function hourlyRate(state) {
    const f = payFigures(state);
    return f ? f.hourly : null;
  }

  /* Pay day: the 26th (a setting), or the last working day before it. */
  function payday(state, y, m) {
    const isBH = SA.holidays.checker(state.settings);
    const dom = Math.min(Math.max(1, Math.round(Number(state.settings.payDay) || 26)), D.daysInMonth(y, m));
    let d = D.dayFromYMD(y, m, dom);
    while (D.weekday(d) >= 5 || isBH(d)) d--;
    return d;
  }

  /* Gross pay on the pay day after month (y, m): that month's enhancements and
   * extra hours (paid a month in arrears) plus the pay day month's salary. */
  function payForecast(state, y, m, summary) {
    const pay = payFigures(state);
    if (!pay) return null;
    const rate = pay.hourly;
    const s = state.settings, r = s.rates;
    const t = (summary || monthSummary(state, y, m)).totals;
    const next = D.addMonths(y, m, 1);
    const money = x => Math.round(x * 100) / 100;
    const lines = [];
    const salary = pay.monthly;
    lines.push({ key: 'salary', label: 'Salary for ' + D.monthName(next.m), amount: salary });
    // Payroll pays hours at a rate rounded to the penny first: 0.33 of £16.0795
    // is paid at £5.31 an hour, so 132 h come to £700.92, not £700.42.
    const add = (key, label, minutes, mult) => {
      if (!minutes) return;
      const unit = unitRate(rate, mult);
      lines.push({ key, label, hours: minutes / 60, mult, unit, amount: money(minutes / 60 * unit) });
    };
    add('night', 'Night', t.night, r.night);
    add('weekend', 'Weekend', t.weekend, r.weekend);
    add('bh', 'Bank holiday', t.bh, r.bankHoliday);
    add('additional', 'Additional hours', t.additional, r.additional);
    add('overtime', 'Overtime', t.overtime, r.overtime);
    if (t.sleepIns && Number(s.sleepInPay) > 0) {
      // A flat payment for each sleep-in, or a rate for each hour asleep.
      if (s.sleepInBasis === 'hour') {
        lines.push({ key: 'sleep', label: 'Sleep-ins', sleepHours: t.sleep / 60, each: Number(s.sleepInPay), amount: money(t.sleep / 60 * Number(s.sleepInPay)) });
      } else {
        lines.push({ key: 'sleep', label: 'Sleep-ins', count: t.sleepIns, each: Number(s.sleepInPay), amount: money(t.sleepIns * Number(s.sleepInPay)) });
      }
    }
    const total = money(lines.reduce((a, l) => a + l.amount, 0));
    const day = payday(state, next.y, next.m);
    return {
      y, m, rate, pay, payday: day, lines, salary, total,
      deductions: SA.deductions ? SA.deductions.compute(s, total, day, { lgpsAnnual: yearlyPay(state, y, m, pay) }) : null,
      sleepInsMissing: !!(t.sleepIns && !(Number(s.sleepInPay) > 0)),
    };
  }

  /* Yearly pay for the LGPS band: the salary plus the last 12 months' extras
   * (enhancements, extra hours, sleep-ins) up to month (y, m). */
  function yearlyPay(state, y, m, pay) {
    const s = state.settings, r = s.rates, rate = pay.hourly;
    let extras = 0;
    for (let i = 0; i < 12; i++) {
      const mm = D.addMonths(y, m, -i);
      const t = monthSummary(state, mm.y, mm.m).totals;
      for (const [min, mult] of [[t.night, r.night], [t.weekend, r.weekend], [t.bh, r.bankHoliday], [t.additional, r.additional], [t.overtime, r.overtime]]) {
        extras += min / 60 * unitRate(rate, mult);
      }
      if (Number(s.sleepInPay) > 0) extras += s.sleepInBasis === 'hour' ? t.sleep / 60 * Number(s.sleepInPay) : t.sleepIns * Number(s.sleepInPay);
    }
    return pay.annual + extras;
  }

  /* The month whose hours the next pay day pays for. */
  function nextPayMonth(state, day) {
    const t = D.ymd(day);
    if (day <= payday(state, t.y, t.m)) return D.addMonths(t.y, t.m, -1);
    return { y: t.y, m: t.m };
  }

  /* ---- Rota periods ------------------------------------------------------- */

  function periodSummary(state, k, isBH) {
    isBH = isBH || SA.holidays.checker(state.settings);
    const { first, last } = periodRange(state, k);
    let planned = 0, rostered = 0, toilEarned = 0, toilTaken = 0;
    for (let d = first; d <= last; d++) {
      for (const sh of baseShifts(state, d)) planned += paidLength(sh);
      for (const sh of shiftsForDay(state, d)) {
        const kk = kind(sh.kind);
        if (kk.rostered) rostered += paidLength(sh);
        if (kk.toil > 0) toilEarned += paidLength(sh);
        if (kk.toil < 0) toilTaken += paidLength(sh);
      }
    }
    const alloc = extraAllocation(state, k, isBH);
    const sum = cls => alloc.out.filter(a => a.cls === cls).reduce((s, a) => s + a.end - a.start, 0);
    return {
      k, first, last, weeks: state.rota.weeks,
      contracted: Math.round(Number(state.settings.contractHours) * state.rota.weeks * 60),
      planned, rostered, toilEarned, toilTaken,
      // Rostered hours removed or cut short and not made up in the period.
      owed: Math.max(0, planned - rostered),
      headroom: alloc.headroom, additional: sum('additional'), overtime: sum('overtime'),
    };
  }

  function periodsBetween(state, firstDay, lastDay) {
    if (!state.rota || !state.rota.start) return [];
    const isBH = SA.holidays.checker(state.settings);
    const out = [];
    for (let k = periodIndex(state, firstDay); k <= periodIndex(state, lastDay); k++) out.push(periodSummary(state, k, isBH));
    return out;
  }

  /* Average weekly hours of the rota as set up (ignoring changes to days). */
  function rotaAverage(state) {
    if (!state.rota || !state.rota.start) return 0;
    const a = rotaAnchor(state);
    let total = 0;
    for (let d = a; d < a + periodLength(state); d++) for (const sh of rotaShifts(state, d)) total += paidLength(sh);
    return total / state.rota.weeks;
  }

  SA.engine = {
    KINDS, kind, templateById, specToShift, rotaAnchor, periodLength, periodIndex, periodRange,
    rotaCell, cellSpec, rotaShifts, storedToShift, shiftToStored, dayRecord, isChanged, freezeDays,
    baseShifts, setDayShifts, resetDay, dayBalance, unfreezeFrom, rotaSince,
    shiftsForDay, shiftsInRange, pieces, sleepMinutes, paidLength, headroom, extraAllocation,
    describeShift, toilEntries, toilBalance, monthSummary, periodSummary, periodsBetween, rotaAverage,
    payFigures, hourlyRate, unitRate, yearlyPay, payday, payForecast, nextPayMonth,
  };
})(window.SA = window.SA || {});
