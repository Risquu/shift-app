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
 * The feed covered only about the last 30 days and the published schedule, so
 * it can begin or end part-way through a shift: see reconcile below.
 * Locations and descriptions are not kept.
 */
(function (SA) {
  'use strict';
  const D = SA.dates;

  function unfold(text) {
    const raw = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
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
      // An all-day entry (training, a bank holiday) isn't a 24-hour shift unless chosen as one.
      const allDay = e.allDay || (e.start % D.DAY === 0 && e.end - e.start >= D.DAY);
      if (allDay && !(classes && classes[e.summary])) continue;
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

  /* ---- Comparing time, not just whole shifts ------------------------------
   * Both sides become blocks of time: the feed's shifts (touching events
   * already joined) and the calendar's shifts, with time added before or after
   * a shift joined to it. Blocks that overlap are compared as one group, so a
   * night that ends an hour later in Quinyx shows as an hour's difference
   * rather than a different shift.
   *
   * The feed covers a window of time (from its first event to its last), and
   * may begin or end part-way through a shift. A group that crosses either
   * edge (or begins or ends exactly on it with something that isn't one of
   * the user's shift types) is compared only on the side inside the window;
   * one with nothing on the other side is left out, as it may simply lie
   * outside the window. */

  function merge(list) {
    const out = [];
    for (const iv of list.slice().sort((a, b) => a.start - b.start)) {
      const last = out[out.length - 1];
      if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
      else out.push({ start: iv.start, end: iv.end });
    }
    return out;
  }

  /* Intervals in a but not in b (both merged and sorted). */
  function subtract(a, b) {
    const out = [];
    for (const iv of a) {
      let s = iv.start;
      for (const x of b) {
        if (x.end <= s || x.start >= iv.end) continue;
        if (x.start > s) out.push({ start: s, end: x.start });
        s = Math.max(s, x.end);
      }
      if (s < iv.end) out.push({ start: s, end: iv.end });
    }
    return out;
  }

  function clip(list, lo, hi) {
    return list.map(iv => ({ start: Math.max(iv.start, lo), end: Math.min(iv.end, hi) })).filter(iv => iv.end > iv.start);
  }
  const sameIntervals = (a, b) => a.length === b.length && a.every((iv, i) => iv.start === b[i].start && iv.end === b[i].end);
  const overlaps = (a, b) => a.start < b.end && b.start < a.end;
  const minutes = list => list.reduce((s, iv) => s + iv.end - iv.start, 0);

  /* Compare the feed with the calendar. Returns the differences to decide
   * (diffs), differences already decided and kept (kept), and how many groups
   * at the window's edges were left out. */
  function reconcile(state, events, classes) {
    const E = SA.engine;
    const names = nameSummary(events, classes);
    const feedShifts = toShifts(events, classes);
    if (!events.length) return { from: null, to: null, diffs: [], kept: [], edge: 0, names, shifts: feedShifts };
    let w0 = Infinity, w1 = -Infinity;
    for (const e of events) { w0 = Math.min(w0, e.start); w1 = Math.max(w1, e.end); }
    const from = D.dayOf(w0), to = D.dayOf(w1 - 1);

    const leaveDays = new Set();
    for (const e of events) {
      if (classOf(e.summary, classes) !== 'leave') continue;
      for (let d = D.dayOf(e.start); d <= D.dayOf(Math.max(e.start, e.end - 1)); d++) leaveDays.add(d);
    }

    // The calendar's shifts that reach into the window, joined into blocks.
    const mine = E.shiftsInRange(state, from - 1, to).filter(s => s.end > w0 && s.start < w1);
    const blocks = [];
    for (const s of mine.slice().sort((a, b) => a.start - b.start)) {
      const last = blocks[blocks.length - 1];
      if (last && s.start <= last.end) { last.end = Math.max(last.end, s.end); last.shifts.push(s); }
      else blocks.push({ start: s.start, end: s.end, shifts: [s] });
    }

    // Group overlapping blocks from both sides.
    const groups = blocks.map(b => ({ mine: b.shifts, feed: [] }));
    for (const f of feedShifts) {
      const hit = groups.filter(g => g.mine.some(m => overlaps(m, f)) || g.feed.some(x => overlaps(x, f)));
      if (!hit.length) { groups.push({ mine: [], feed: [f] }); continue; }
      const g = hit[0];
      g.feed.push(f);
      for (const other of hit.slice(1)) {
        g.mine.push(...other.mine); g.feed.push(...other.feed);
        groups.splice(groups.indexOf(other), 1);
      }
    }

    const feedByDay = new Map();
    for (const s of feedShifts) {
      if (!feedByDay.has(s.day)) feedByDay.set(s.day, []);
      feedByDay.get(s.day).push(s);
    }

    const diffs = [], kept = [];
    let edge = 0;
    for (const g of groups) {
      g.mine.sort((a, b) => a.start - b.start);
      g.feed.sort((a, b) => a.start - b.start);
      // A feed shift at an edge that is exactly one of the user's shift types
      // is whole; anything else there may be part of a shift.
      const whole = f => !!matchTemplate(state, f.day, f);
      const cutL = g.mine.some(x => x.start < w0) || g.feed.some(x => x.start <= w0 && !whole(x));
      const cutR = g.mine.some(x => x.end > w1) || g.feed.some(x => x.end >= w1 && !whole(x));
      const day = g.mine.length ? Math.min(...g.mine.map(m => m.day)) : g.feed[0].day;
      const worked = g.mine.filter(m => m.kind !== 'toil-taken');
      let type = null, delta = null;
      if (!g.feed.length) {
        if (cutL || cutR) { edge++; continue; }
        if (!worked.length) continue; // taken as TOIL: Quinyx may or may not show it
        const rostered = worked.some(m => m.kind === 'rota' || m.kind === 'swap');
        if (rostered && leaveDays.has(day)) continue; // leave: the rostered shift stands
        type = rostered ? 'missing' : 'unrecorded';
      } else if (!g.mine.length) {
        if (cutL || cutR) { edge++; continue; }
        type = 'added';
      } else {
        const mi = merge(g.mine), fi = merge(g.feed);
        const lo = cutL ? Math.max(mi[0].start, fi[0].start) : -Infinity;
        const hi = cutR ? Math.min(mi[mi.length - 1].end, fi[fi.length - 1].end) : Infinity;
        const mc = clip(mi, lo, hi), fc = clip(fi, lo, hi);
        if (sameIntervals(mc, fc)) continue;
        const more = subtract(fc, mc), less = subtract(mc, fc); // time only the feed has; only the calendar has
        type = 'times';
        delta = {
          more, less, moreMin: minutes(more), lessMin: minutes(less),
          direction: more.length && !less.length ? 'longer' : (less.length && !more.length ? 'shorter' : 'moved'),
          cutL, cutR,
        };
      }
      const leave = leaveDays.has(day);
      const imp = feedByDay.get(day) || [];
      const sig = signature(imp, leave);
      const rota = E.baseShifts(state, day);
      const rotaMatches = E.isChanged(state, day) && rota.length === imp.length &&
        rota.every(r => imp.some(i => i.start === r.start && i.end === r.end));
      const diff = { day, type, imported: g.feed, mine: g.mine, delta, sig, leave, rotaMatches, cutL, cutR };
      const rec = state.days[D.isoDate(day)];
      if (rec && rec.importSig === sig) kept.push(diff); else diffs.push(diff);
    }
    diffs.sort((a, b) => a.day - b.day);
    kept.sort((a, b) => a.day - b.day);
    return { from, to, windowStart: w0, windowEnd: w1, diffs, kept, edge, names, shifts: feedShifts };
  }

  const CHOICES = {
    added: [
      ['add-rota', 'Rostered'],
      ['add-swap', 'Swap (for a shift I gave away)'],
      ['add-extra', 'Extra, paid'],
      ['add-toil', 'Extra, as TOIL'],
      ['keep', 'Ignore'],
    ],
    missing: [
      ['remove', 'Not worked (hours owed)'],
      ['toil-taken', 'Taken as TOIL'],
      ['keep', 'Keep (leave, sickness, or Quinyx is wrong)'],
    ],
    unrecorded: [
      ['keep', 'Keep: I worked it'],
      ['remove', 'Remove: I didn\'t'],
    ],
    longer: [
      ['extend-extra', 'Extra time, paid'],
      ['extend-toil', 'Extra time, as TOIL'],
      ['replace', 'Times changed: use Quinyx\'s'],
      ['keep', 'Keep mine'],
    ],
    shorter: [
      ['replace', 'Use Quinyx\'s times (hours owed)'],
      ['keep', 'Keep mine: Quinyx is missing time'],
    ],
    moved: [
      ['replace', 'Use Quinyx\'s times'],
      ['keep', 'Keep mine'],
    ],
  };

  function choicesFor(diff) {
    const list = CHOICES[diff.type === 'times' ? diff.delta.direction : diff.type].slice();
    if (diff.rotaMatches) list.unshift(['reset', 'Back to the rota (as Quinyx shows)']);
    return list;
  }

  function matchTemplate(state, day, imp) {
    for (const t of state.templates || []) {
      const s = SA.engine.specToShift(t, day, 'rota');
      if (s.start === imp.start && s.end === imp.end) return t;
    }
    return null;
  }

  /* Apply one decision. opts.settle false leaves the day unsettled (another
   * difference on it is still undecided), so it comes up again. */
  function applyDecision(state, diff, choice, opts) {
    const E = SA.engine;
    const iso = D.isoDate(diff.day);
    const settle = !(opts && opts.settle === false);
    const mark = () => {
      if (!settle) return;
      const rec = Object.assign({}, state.days[iso]);
      rec.importSig = diff.sig;
      state.days[iso] = rec;
    };
    if (choice === 'keep') { mark(); return; }
    if (choice === 'reset') { E.resetDay(state, diff.day); mark(); return; }

    const fromFeed = (i, kindName) => {
      const t = matchTemplate(state, i.day, i);
      return {
        day: i.day, start: i.start, end: i.end, sleep: i.sleep.slice(), kind: kindName,
        templateId: t ? t.id : null, label: t ? t.name : i.names.join(' + '),
      };
    };
    const same = (a, b) => a.day === b.day && a.start === b.start && a.end === b.end && a.kind === b.kind;
    const inGroup = s => diff.mine.some(m => same(m, s));
    // The days whose shifts change, with each day's list as it stands.
    const lists = new Map();
    const list = d => { if (!lists.has(d)) lists.set(d, E.shiftsForDay(state, d)); return lists.get(d); };
    for (const m of diff.mine) list(m.day);
    list(diff.day);
    const main = diff.mine.find(m => m.kind === 'rota' || m.kind === 'swap') || diff.mine.find(m => m.kind !== 'toil-taken') || diff.mine[0];

    if (/^add-/.test(choice)) {
      const k = { 'add-rota': 'rota', 'add-swap': 'swap', 'add-extra': 'extra', 'add-toil': 'toil-earned' }[choice];
      if (!k) throw new Error('Unknown choice ' + choice);
      for (const i of diff.imported) list(i.day).push(fromFeed(i, k));
    } else if (choice === 'remove') {
      for (const [d, l] of lists) lists.set(d, l.filter(s => !(inGroup(s) && s.kind !== 'toil-taken')));
    } else if (choice === 'toil-taken') {
      for (const [d, l] of lists) lists.set(d, l.map(s => (inGroup(s) && (s.kind === 'rota' || s.kind === 'swap')) ? Object.assign({}, s, { kind: 'toil-taken', was: s.kind }) : s));
    } else if (choice === 'extend-extra' || choice === 'extend-toil') {
      const k = choice === 'extend-extra' ? 'extra' : 'toil-earned';
      const first = Math.min(...diff.mine.map(m => m.start)), last = Math.max(...diff.mine.map(m => m.end));
      for (const iv of diff.delta.more) {
        const label = iv.end <= first ? 'Came in early' : (iv.start >= last ? 'Stayed late' : 'Extra time');
        list(main.day).push({ day: main.day, start: iv.start, end: iv.end, sleep: [], kind: k, label, templateId: null });
      }
    } else if (choice === 'replace') {
      // Quinyx's times, keeping the calendar's own times beyond the window's edges.
      const k = main && main.kind !== 'toil-taken' ? main.kind : 'rota';
      const feed = diff.imported.map(i => Object.assign({}, i));
      if (diff.cutL) feed[0].start = Math.min(feed[0].start, Math.min(...diff.mine.map(m => m.start)));
      if (diff.cutR) feed[feed.length - 1].end = Math.max(feed[feed.length - 1].end, Math.max(...diff.mine.map(m => m.end)));
      for (const [d, l] of lists) lists.set(d, l.filter(s => !(inGroup(s) && s.kind !== 'toil-taken')));
      for (const i of feed) {
        const d = diff.mine.some(m => m.day === i.day) || !diff.mine.length ? i.day : main.day;
        list(d).push(Object.assign(fromFeed(i, k), { day: d }));
      }
    } else throw new Error('Unknown choice ' + choice);

    for (const [d, l] of lists) {
      const before = JSON.stringify(E.shiftsForDay(state, d).map(E.shiftToStored));
      if (JSON.stringify(l.slice().sort((a, b) => a.start - b.start).map(E.shiftToStored)) !== before) E.setDayShifts(state, d, l);
    }
    mark();
  }

  /* A day's difference in words, for the list of kept differences. */
  function describeDiff(diff) {
    const t = sh => D.fmtTime(sh.start) + '–' + D.fmtTime(sh.end);
    const mine = diff.mine.filter(m => m.kind !== 'toil-taken');
    const span = list => {
      const iv = merge(list);
      return iv.map(x => D.fmtTime(x.start) + '–' + D.fmtTime(x.end)).join(', ');
    };
    const head = D.fmtDate(diff.day) + ': ';
    if (diff.type === 'added') return head + 'Quinyx shows ' + diff.imported.map(t).join(', ') + '; my calendar has nothing.';
    if (diff.type === 'missing' || diff.type === 'unrecorded') return head + 'I have ' + span(mine) + '; Quinyx shows nothing.';
    const h = m => D.fmtHours(m);
    const bits = [];
    if (diff.delta.lessMin) bits.push(h(diff.delta.lessMin) + ' h more in my calendar');
    if (diff.delta.moreMin) bits.push(h(diff.delta.moreMin) + ' h more in Quinyx');
    return head + 'I have ' + span(mine) + '; Quinyx shows ' + span(diff.imported) + ' (' + bits.join(', ') + ').';
  }

  function feedUrl(url) { return String(url || '').trim().replace(/^webcals?:\/\//i, 'https://'); }

  SA.ical = {
    unfold, parse, parseICalDate, parseDuration, CLASSES, defaultClass, classOf, toShifts,
    reconcile, CHOICES, choicesFor, applyDecision, describeDiff, merge, subtract, feedUrl,
  };
})(window.SA = window.SA || {});
