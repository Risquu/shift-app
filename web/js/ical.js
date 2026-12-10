/* Importing shifts from a calendar feed (iCalendar / .ics), such as the link
 * Quinyx gives under "web calendar".
 *
 * Quinyx specifics, from a real feed (10 Dec 2026):
 * - a night shift comes as two events, 21:45-06:00 and 06:00-07:45, so events
 *   that touch are joined back into one shift;
 * - rest days are events of their own ("REST DAY"), 00:00 to 00:00;
 * - titles start with "q: ";
 * - descriptions contain bare line breaks, which the standard doesn't allow,
 *   so a line that doesn't start with a property name continues the last one;
 * - times are local (TZID=Europe/London); UTC times are converted.
 * The feed covered only about the last 30 days and the published schedule, and
 * its first and last days can hold half a shift, so those two days are left
 * out of the comparison.
 * Locations and descriptions are not kept.
 */
(function (SA) {
  'use strict';
  const D = SA.dates;

  function unfold(text) {
    const raw = String(text).replace(/\r\n?/g, '\n').split('\n');
    const lines = [];
    for (const line of raw) {
      if (/^[ \t]/.test(line) && lines.length) { lines[lines.length - 1] += line.slice(1); continue; }
      if (line === '') continue;
      if (!/^[A-Za-z0-9-]+[;:]/.test(line) && lines.length) { lines[lines.length - 1] += '\n' + line; continue; }
      lines.push(line);
    }
    return lines;
  }

  function parseLine(line) {
    let i = 0, quoted = false;
    for (; i < line.length; i++) {
      const c = line[i];
      if (c === '"') quoted = !quoted;
      else if (c === ':' && !quoted) break;
    }
    const parts = line.slice(0, i).split(';');
    const params = {};
    for (const p of parts.slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
    }
    return { name: parts[0].toUpperCase(), params, value: line.slice(i + 1) };
  }

  function unescapeText(v) {
    return v.replace(/\\([\\;,nN])/g, (m, c) => (c === 'n' || c === 'N') ? '\n' : c);
  }

  function utcToLocal(ms, tz) {
    const f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const p = {};
    for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
    return D.dayFromYMD(+p.year, +p.month, +p.day) * D.DAY + (+p.hour % 24) * 60 + (+p.minute);
  }

  function parseICalDate(value, tz) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim());
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (m[4] === undefined) return { min: D.dayFromYMD(y, mo, d) * D.DAY, allDay: true };
    if (m[7]) return { min: utcToLocal(Date.UTC(y, mo - 1, d, +m[4], +m[5]), tz || 'Europe/London'), allDay: false };
    return { min: D.dayFromYMD(y, mo, d) * D.DAY + (+m[4]) * 60 + (+m[5]), allDay: false };
  }

  function parseDuration(v) {
    const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
    if (!m) return 0;
    const sign = m[1] === '-' ? -1 : 1;
    return sign * ((+m[2] || 0) * 7 * D.DAY + (+m[3] || 0) * D.DAY + (+m[4] || 0) * 60 + (+m[5] || 0));
  }

  function cleanSummary(s) { return String(s || '').trim().replace(/^q:\s*/i, '').trim(); }

  /* Events, sorted, with start and end as naive local minutes. */
  function parse(text) {
    const lines = unfold(text);
    if (!lines.length || !/^BEGIN:VCALENDAR/i.test(lines[0])) throw new Error('This is not a calendar file (no BEGIN:VCALENDAR).');
    const events = [];
    const stack = [];
    let cur = null, calTz = null;
    for (const line of lines) {
      const p = parseLine(line);
      if (p.name === 'BEGIN') {
        stack.push(p.value.toUpperCase());
        if (p.value.toUpperCase() === 'VEVENT') cur = {};
        continue;
      }
      if (p.name === 'END') {
        if (stack.pop() === 'VEVENT' && cur) { events.push(cur); cur = null; }
        continue;
      }
      if (p.name === 'X-WR-TIMEZONE') calTz = p.value.trim();
      if (!cur || stack[stack.length - 1] !== 'VEVENT') continue;
      if (p.name === 'UID') cur.uid = p.value.trim();
      else if (p.name === 'SUMMARY') cur.summary = cleanSummary(unescapeText(p.value));
      else if (p.name === 'STATUS') cur.status = p.value.trim().toUpperCase();
      else if (p.name === 'DTSTART') cur.dtstart = p.value;
      else if (p.name === 'DTEND') cur.dtend = p.value;
      else if (p.name === 'DURATION') cur.duration = p.value;
    }
    const out = [];
    for (const e of events) {
      if (!e.dtstart || e.status === 'CANCELLED') continue;
      const s = parseICalDate(e.dtstart, calTz);
      if (!s) continue;
      let end;
      if (e.dtend) { const en = parseICalDate(e.dtend, calTz); end = en ? en.min : s.min; }
      else if (e.duration) end = s.min + parseDuration(e.duration);
      else end = s.min + (s.allDay ? D.DAY : 0);
      out.push({ uid: e.uid || '', summary: e.summary || '', start: s.min, end, allDay: s.allDay });
    }
    return out.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  /* What a kind of event means: a shift, a sleep-in, a rest day or paid leave. */
  const CLASSES = {
    work: 'Shift',
    sleep: 'Sleep-in',
    rest: 'Rest day (ignored)',
    leave: 'Leave or sickness (rostered shift stands)',
  };

  function defaultClass(summary) {
    const s = summary.toLowerCase();
    if (/rest day|day off|\brest\b|unavailable|\boff\b/.test(s)) return 'rest';
    if (/sleep/.test(s)) return 'sleep';
    if (!/bank holiday/.test(s) && /\b(annual leave|leave|holiday|sick|sickness|absence|absent|bereavement)\b/.test(s)) return 'leave';
    return 'work';
  }

  function classOf(summary, classes) { return (classes && classes[summary]) || defaultClass(summary); }

  /* Join touching shift and sleep-in events into whole shifts. */
  function toShifts(events, classes) {
    const shifts = [];
    let cur = null;
    for (const e of events) {
      const c = classOf(e.summary, classes);
      if ((c !== 'work' && c !== 'sleep') || e.end <= e.start) continue;
      if (cur && e.start <= cur.end) {
        cur.end = Math.max(cur.end, e.end);
        cur.names.push(e.summary);
        if (c === 'sleep') cur.sleep.push({ start: e.start, end: e.end });
        continue;
      }
      cur = { start: e.start, end: e.end, sleep: c === 'sleep' ? [{ start: e.start, end: e.end }] : [], names: [e.summary] };
      shifts.push(cur);
    }
    for (const s of shifts) {
      s.day = D.dayOf(s.start);
      s.names = [...new Set(s.names)];
    }
    return shifts;
  }

  function signature(imp, leave) {
    return (leave ? 'L|' : '') + imp.map(s => s.start + '-' + s.end +
      (s.sleep.length ? '/' + s.sleep.map(w => w.start + '-' + w.end).join(',') : '')).join('|');
  }

  function nameSummary(events, classes) {
    const m = new Map();
    for (const e of events) m.set(e.summary, (m.get(e.summary) || 0) + 1);
    return [...m.entries()].map(([summary, count]) => ({ summary, count, cls: classOf(summary, classes) }));
  }

  /* Compare the feed with the calendar, day by day. */
  function reconcile(state, events, classes) {
    const E = SA.engine;
    const names = nameSummary(events, classes);
    const shifts = toShifts(events, classes);
    if (!events.length) return { from: null, to: null, diffs: [], names, shifts };
    let from = Infinity, to = -Infinity;
    for (const e of events) {
      const d = D.dayOf(e.start);
      if (d < from) from = d;
      if (d > to) to = d;
    }
    from += 1; to -= 1;
    const byDay = new Map();
    for (const s of shifts) {
      if (!byDay.has(s.day)) byDay.set(s.day, []);
      byDay.get(s.day).push(s);
    }
    const leaveDays = new Set(events.filter(e => classOf(e.summary, classes) === 'leave').map(e => D.dayOf(e.start)));
    const diffs = [];
    for (let d = from; d <= to; d++) {
      const imp = byDay.get(d) || [];
      const leave = leaveDays.has(d);
      const sig = signature(imp, leave);
      const rec = state.days[D.isoDate(d)];
      if (rec && rec.importSig === sig) continue;
      const mine = E.shiftsForDay(state, d);
      const unmatchedImp = imp.filter(i => !mine.some(m => m.kind !== 'toil-earned' && m.start === i.start && m.end === i.end));
      const unmatchedMine = leave ? [] : mine.filter(m => (m.kind === 'rota' || m.kind === 'swap') &&
        !imp.some(i => i.start === m.start && i.end === m.end));
      if (!unmatchedImp.length && !unmatchedMine.length) continue;
      const type = unmatchedImp.length && unmatchedMine.length ? 'changed' : (unmatchedImp.length ? 'added' : 'missing');
      // The day was changed here, but the feed shows exactly what the rota says.
      const rota = E.rotaShifts(state, d);
      const rotaMatches = E.isChanged(state, d) && rota.length === imp.length &&
        rota.every(r => imp.some(i => i.start === r.start && i.end === r.end));
      diffs.push({ day: d, type, imported: imp, mine, unmatchedImp, unmatchedMine, sig, leave, rotaMatches });
    }
    return { from, to, diffs, names, shifts };
  }

  const CHOICES = {
    added: [
      ['add-rota', 'Rostered: part of my normal hours'],
      ['add-swap', 'Swap: worked instead of a rostered shift'],
      ['add-extra', 'Extra shift, paid'],
      ['add-toil', 'Extra shift, taken as TOIL'],
      ['keep', 'Ignore it'],
    ],
    missing: [
      ['remove', 'Not worked: swapped away'],
      ['toil-taken', 'Taken as TOIL'],
      ['keep', 'Keep it (leave, sickness, or the feed is wrong)'],
    ],
    changed: [
      ['replace', "Use the feed's times"],
      ['keep', 'Keep mine'],
    ],
  };

  function choicesFor(diff) {
    const list = CHOICES[diff.type].slice();
    if (diff.rotaMatches) list.unshift(['reset', 'Back to the rota: the feed shows the rostered shift']);
    return list;
  }

  function matchTemplate(state, day, imp) {
    for (const t of state.templates || []) {
      const s = SA.engine.specToShift(t, day, 'rota');
      if (s.start === imp.start && s.end === imp.end) return t;
    }
    return null;
  }

  function applyDecision(state, diff, choice) {
    const E = SA.engine;
    const iso = D.isoDate(diff.day);
    const rec = Object.assign({}, state.days[iso] || {});
    if (choice === 'keep' || choice === 'reset') {
      if (choice === 'reset') { delete rec.shifts; delete rec.frozen; }
      rec.importSig = diff.sig;
      state.days[iso] = rec;
      return;
    }
    const same = (a, b) => a.start === b.start && a.end === b.end && a.kind === b.kind;
    const isUnmatchedMine = s => diff.unmatchedMine.some(m => same(m, s));
    const fromFeed = (i, kindName) => {
      const t = matchTemplate(state, diff.day, i);
      return {
        day: diff.day, start: i.start, end: i.end, sleep: i.sleep.slice(), kind: kindName,
        templateId: t ? t.id : null, label: t ? t.name : i.names.join(' + '),
      };
    };
    let shifts = E.shiftsForDay(state, diff.day);
    if (choice === 'add-rota') shifts = shifts.concat(diff.unmatchedImp.map(i => fromFeed(i, 'rota')));
    else if (choice === 'add-swap') shifts = shifts.concat(diff.unmatchedImp.map(i => fromFeed(i, 'swap')));
    else if (choice === 'add-extra') shifts = shifts.concat(diff.unmatchedImp.map(i => fromFeed(i, 'extra')));
    else if (choice === 'add-toil') shifts = shifts.concat(diff.unmatchedImp.map(i => fromFeed(i, 'toil-earned')));
    else if (choice === 'remove') shifts = shifts.filter(s => !isUnmatchedMine(s));
    else if (choice === 'toil-taken') shifts = shifts.map(s => isUnmatchedMine(s) ? Object.assign({}, s, { kind: 'toil-taken' }) : s);
    else if (choice === 'replace') {
      const k = (diff.unmatchedMine[0] && diff.unmatchedMine[0].kind) || 'rota';
      shifts = shifts.filter(s => !isUnmatchedMine(s)).concat(diff.unmatchedImp.map(i => fromFeed(i, k)));
    } else throw new Error('Unknown choice ' + choice);
    rec.shifts = shifts.sort((a, b) => a.start - b.start).map(E.shiftToStored);
    delete rec.frozen;
    rec.importSig = diff.sig;
    state.days[iso] = rec;
  }

  function feedUrl(url) { return String(url || '').trim().replace(/^webcals?:\/\//i, 'https://'); }

  SA.ical = {
    unfold, parse, parseICalDate, parseDuration, CLASSES, defaultClass, classOf, toShifts,
    reconcile, CHOICES, choicesFor, applyDecision, feedUrl,
  };
})(window.SA = window.SA || {});
