/* The month's summary: hours to check against the payslip (with an optional
 * payslip column), the pay forecast, TOIL, rota periods and every shift; and
 * sharing it as text. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine, P = SA.platform, X = SA.exporter;
  const esc = A.esc, hrs = A.hrs, money = A.money;

  /* Payslip lines the app can check: hours, except sleep-ins (a count).
   * Without enhancements, only the extra hours and sleep-ins. */
  const ALL_LINES = [['night', 'Night'], ['weekend', 'Weekend'], ['bh', 'Bank holiday'],
    ['additional', 'Additional hours'], ['overtime', 'Overtime'], ['sleepIns', 'Sleep-ins']];
  const ENH = ['night', 'weekend', 'bh'];
  const lines = () => ALL_LINES.filter(([k]) => A.enhOn() || !ENH.includes(k));
  const monthKey = (y, m) => y + '-' + D.pad(m);
  const two = x => Math.round(x * 100) / 100;
  const appValue = (t, k) => (k === 'sleepIns' ? t.sleepIns : two(t[k] / 60));
  const shown = (k, v) => (k === 'sleepIns' ? String(v) : Number(v).toFixed(2));

  /* Lines entered from the payslip, with the difference (payslip minus app). */
  function compare(t, slip) {
    if (!slip) return [];
    return lines().filter(([k]) => slip[k] != null).map(([k, label]) => {
      const app = appValue(t, k), paid = Number(slip[k]);
      return { key: k, label, app, paid, diff: two(paid - app) };
    });
  }
  const differs = c => Math.abs(c.diff) >= 0.005;

  A.VIEWS.summary = function () {
    const ui = A.ui, state = A.state;
    const sum = E.monthSummary(state, ui.y, ui.m);
    const t = sum.totals, s = state.settings, r = s.rates;
    const key = monthKey(ui.y, ui.m);
    const slip = (state.payslips || {})[key] || null;
    // Shown when asked for, or by default once a payslip figure has been typed for the month.
    const view = ui.payslipView || (ui.payslipView = {});
    const checking = key in view ? view[key] : !!(slip && Object.keys(slip).length);
    const weeks = state.rota.weeks || 6;

    let table;
    if (!checking) {
      const line = (label, min, rate, note) => '<tr><th scope="row">' + label + (note ? '<small>' + note + '</small>' : '') +
        '</th><td>' + hrs(min) + '</td><td class="muted">' + rate + '</td></tr>';
      table = '<table class="totals"><thead><tr><th></th><th>Hours</th><th>Rate</th></tr></thead><tbody>' +
        line('Hours paid', t.paid, '', t.extra ? 'including ' + hrs(t.extra) + ' extra' : '') +
        (A.enhOn() ? line('Night', t.night, '+' + r.night, s.nightStart + ' to ' + s.nightEnd) +
          line('Weekend', t.weekend, '+' + r.weekend, 'Saturday and Sunday') +
          line('Bank holiday', t.bh, '+' + r.bankHoliday) : '') +
        line('Additional hours', t.additional, '×' + r.additional, 'extra hours up to ' + s.fullTimeHours + ' a week, averaged over ' + weeks + ' weeks') +
        line('Overtime', t.overtime, '×' + r.overtime, 'over ' + s.fullTimeHours + ' a week, averaged over ' + weeks + ' weeks') +
        (t.sleepIns ? '<tr><th scope="row">Sleep-ins<small>' + hrs(t.sleep) + ' h asleep</small></th><td>' + t.sleepIns + '</td><td class="muted">each</td></tr>' : '') +
        '</tbody></table>' +
        '<div class="actions"><button class="link" data-act="payslip-open">Check against my payslip</button></div>';
    } else {
      const results = compare(t, slip);
      const rows = lines().map(([k, label]) => {
        const app = appValue(t, k);
        const c = results.find(x => x.key === k);
        const status = !c ? '' : (differs(c) ? '<span class="ps-diff">' + (c.diff > 0 ? '+' : '−') + shown(k, Math.abs(c.diff)) + '</span>'
          : '<span class="ps-ok" aria-label="matches">✓</span>');
        return '<tr><th scope="row">' + label + '</th><td>' + shown(k, app) + '</td><td><input class="ps" type="number" min="0" step="' +
          (k === 'sleepIns' ? '1' : '0.01') + '" inputmode="decimal" data-ch="payslip" data-k="' + k + '" data-month="' + key + '" value="' +
          (slip && slip[k] != null ? slip[k] : '') + '" aria-label="' + label + ' on the payslip"></td><td>' + status + '</td></tr>';
      }).join('');
      const wrong = results.filter(differs);
      const verdict = !results.length ? 'Type in the units from the payslip that pays for ' + D.monthName(ui.m) + '.'
        : (wrong.length ? '<span class="warn">' + wrong.length + (wrong.length > 1 ? ' lines differ' : ' line differs') + ' from the payslip.</span> Tap a shift below to check it.'
          : '<span class="ps-ok">All ' + results.length + (results.length > 1 ? ' lines' : ' line') + ' checked match.</span>');
      table = '<table class="totals slipcheck"><thead><tr><th></th><th>Here</th><th>Payslip</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p class="small">' + verdict + '</p>' +
        '<div class="actions"><button class="link" data-act="payslip-close">Hide the payslip column</button>' +
        (slip ? '<button class="link" data-act="payslip-clear" data-month="' + key + '">Clear what I typed</button>' : '') + '</div>';
    }

    const f = E.payForecast(state, ui.y, ui.m, sum);
    const pay = f ? payCard(f) : '<section class="card"><h2>' + D.monthName(D.ymd(sum.payday).m) + ' pay forecast</h2><p class="muted">Add your pay in Settings to see what the pay day should bring.</p>' +
      '<button class="btn small" data-act="view" data-v="settings">Settings</button></section>';

    const other = row => {
      const o = row.shift.start < sum.first * D.DAY ? D.addMonths(ui.y, ui.m, -1) : D.addMonths(ui.y, ui.m, 1);
      return D.monthName(o.m);
    };
    const crossing = sum.crossing.length ? '<section class="card"><h2>Shifts across the month end</h2><ul class="plain">' +
      sum.crossing.map(row => '<li>' + D.fmtDate(row.shift.day) + ', ' + A.timesText(row.shift) + ': <b>' + hrs(row.inside) + ' h</b> in ' +
        D.monthName(ui.m) + ', ' + hrs(row.outside) + ' h in ' + other(row) + '</li>').join('') + '</ul></section>' : '';

    const periods = sum.periods.length ? '<section class="card"><h2>Rota periods</h2><ul class="plain">' +
      sum.periods.map(p => '<li><b>' + D.fmtDate(p.first) + ' to ' + D.fmtDate(p.last) + '</b>: contract ' + hrs(p.contracted) +
        ' h; rota ' + hrs(p.planned) + ' h' + (Math.abs(p.planned - p.contracted) > 0 ? ' <span class="warn">(not the same as the contract)</span>' : '') +
        '; rostered as it stands ' + hrs(p.rostered) + ' h' + (p.owed ? ' (<span class="warn">' + hrs(p.owed) + ' h owed</span>: rostered hours removed or cut short and not made up)' : '') +
        '. Extra: additional ' + hrs(p.additional) + ' of ' + hrs(p.headroom) +
        ' h allowed, overtime ' + hrs(p.overtime) + ' h.</li>').join('') + '</ul></section>' : '';

    const rows = sum.rows.slice().sort((a, b) => a.shift.start - b.shift.start);
    const sumOf = k => rows.reduce((a, rw) => a + rw[k], 0);
    const shiftTable = rows.length ? '<section class="card"><h2>Shift by shift<small>hours in ' + D.monthName(ui.m) + '</small></h2>' +
      '<div class="scroll"><table class="shifts"><thead><tr><th>Date</th><th>Times</th><th>Type</th><th>Paid</th><th>Night</th>' +
      '<th>Wkend</th><th>BH</th><th>Extra</th></tr></thead><tbody>' +
      rows.map(rw => '<tr data-act="day" data-d="' + rw.shift.day + '"><td>' + D.fmtDate(rw.shift.day) + '</td><td>' + A.timesText(rw.shift) +
        (rw.outside ? ' <small>(part)</small>' : '') + '</td><td>' + E.kind(rw.shift.kind).short + '</td><td>' + hrs(rw.paid) +
        '</td><td>' + hrs(rw.night) + '</td><td>' + hrs(rw.weekend) + '</td><td>' + hrs(rw.bh) + '</td><td>' +
        hrs(rw.additional + rw.overtime) + '</td></tr>').join('') +
      '</tbody><tfoot><tr><td colspan="3">Total</td><td>' + hrs(sumOf('paid')) + '</td><td>' + hrs(sumOf('night')) + '</td><td>' +
      hrs(sumOf('weekend')) + '</td><td>' + hrs(sumOf('bh')) + '</td><td>' + hrs(sumOf('additional') + sumOf('overtime')) +
      '</td></tr></tfoot></table></div></section>' : '';

    // This month's hours are paid the month after: say so plainly, not in small print.
    const payMonth = D.monthName(D.ymd(sum.payday).m);
    return A.monthNav('<button class="btn small" data-act="share-month">Share</button>') + '<main>' +
      '<section class="card"><h2>' + D.monthName(ui.m) + '\'s hours</h2>' +
      '<p class="callout">On your <b>' + payMonth + ' payslip</b>, paid ' + D.fmtDate(sum.payday, true) + '.</p>' + table +
      (f || checking ? '' : '<p class="small muted">Enhancements and extra hours worth ' + sum.value.toFixed(2) + ' hours at base rate.</p>') + '</section>' +
      pay +
      '<section class="card"><h2>TOIL</h2><p>Earned ' + hrs(t.toilEarned) + ' h, taken ' + hrs(t.toilTaken) +
      ' h. Balance at the end of ' + D.monthName(ui.m) + ': <b>' + hrs(sum.toilBalance) + ' h</b>.</p></section>' +
      crossing + periods + shiftTable + '</main>';
  };

  const BASIS_TEXT = { hourly: 'hourly rate', prorata: 'salary for your hours', fulltime: 'full-time salary' };

  /* Gross pay, then deductions, then take-home. */
  function payCard(f) {
    const s = A.state.settings;
    const row = (label, note, amount, cls) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><th scope="row">' + label +
      (note ? '<small>' + note + '</small>' : '') + '</th><td>' + (amount < 0 ? '−' + money(-amount) : money(amount)) + '</td></tr>';
    const gross = f.lines.map(l => row(l.label,
      l.hours != null ? A.shortH(l.hours * 60) + ' h × ' + money(l.unit) + (l.mult !== 1 ? ' (' + l.mult + ' × ' + money(f.rate) + ')' : '')
        : l.count != null ? l.count + ' × ' + money(l.each)
          : l.sleepHours != null ? A.shortH(l.sleepHours * 60) + ' h asleep × ' + money(l.each) : '',
      l.amount)).join('');
    const d = f.deductions;
    const ded = d ? d.lines.map(l => row(l.label, l.note || '', l.amount)).join('') : '';
    const notes = [];
    if (f.sleepInsMissing) notes.push('<span class="warn">Sleep-ins are not included: add the sleep-in payment in Settings.</span>');
    if (d && d.stale) notes.push('<span class="warn">Tax and NI use ' + esc(d.year) + ' rates; an app update will bring the new tax year\'s.</span>');
    notes.push('Hourly rate ' + money(f.rate) + ', from your ' + BASIS_TEXT[s.payBasis || 'prorata'] + '. ' +
      'Deductions are worked out month by month, so the payslip (which uses the tax year to date) can differ slightly.');
    const payMonth = D.monthName(D.ymd(f.payday).m);
    return '<section class="card"><h2>' + payMonth + ' pay forecast</h2>' +
      '<p class="callout">Paid ' + D.fmtDate(f.payday, true) + ': ' + payMonth + '\'s salary, plus the ' + D.monthName(f.m) +
      ' enhancements and extra hours above.</p>' +
      '<table class="totals pay"><tbody>' + gross + row('<b>Gross pay</b>', '', f.total, 'sum') + ded +
      (d ? row('<b>Take-home</b>', '', d.net, 'sum') : '') + '</tbody></table>' +
      '<p class="small muted">' + notes.join(' ') + '</p></section>';
  }

  /* ---- Sharing and exporting ---------------------------------------------- */

  /* The share sheet's choices, kept between visits. */
  function prefs() {
    const s = A.state.settings;
    const p = s.share = Object.assign({ style: 'full', format: 'pdf', parts: null }, s.share);
    if (!p.parts) p.parts = X.defaultParts();
    return p;
  }
  function shareParts() { return prefs().parts; }
  function sheetData(y, m) {
    const sum = E.monthSummary(A.state, y, m);
    return X.timesheet(A.state, y, m, { payslipDiffs: compare(sum.totals, (A.state.payslips || {})[monthKey(y, m)]) });
  }

  /* The month as text, with the parts and style chosen. No pay. */
  A.monthText = function (y, m, parts, style) { return X.text(sheetData(y, m), parts || shareParts(), style || prefs().style); };

  const radios = (ch, value, list) => '<div class="seg" role="radiogroup">' + list.map(([v, l]) => '<label><input type="radio" name="' + ch + '" value="' + v +
    '" data-ch="' + ch + '"' + (v === value ? ' checked' : '') + '><span>' + l + '</span></label>').join('') + '</div>';
  /* "By app" opens Android's share sheet: Gmail, WhatsApp and the rest. */
  const sendButtons = (act, extra) => '<div class="actions">' +
    '<button class="btn primary" data-act="' + act + '" data-to="any">By app</button>' + (extra || '') + '</div>';

  A.SHEETS.share = function () {
    const y = A.ui.y, m = A.ui.m, p = prefs(), s = A.state.settings;
    const boxes = X.PARTS.map(([k, label]) => '<label class="check"><input type="checkbox" data-ch="share-part" data-k="' + k + '"' +
      (p.parts[k] ? ' checked' : '') + '><span>' + label + '</span></label>').join('');
    return A.sheetHead('Share ' + D.monthName(m) + ' ' + y) + '<div class="body">' +
      '<p class="small muted">Hours only: pay, tax and deductions are never included.</p>' +
      '<fieldset class="kinds"><legend>Include</legend>' + boxes + '</fieldset>' +
      '<label class="field"><span>Your name, for the heading (optional)</span><input name="name" data-ch="set" data-k="name" value="' + esc(s.name || '') +
      '" autocomplete="name" placeholder="For example: A. Smith"><small>Kept on this phone.</small></label>' +
      '<h3>As a message</h3>' + radios('share-style', p.style, [['full', 'Full'], ['short', 'Short']]) +
      '<pre class="preview">' + esc(A.monthText(y, m)) + '</pre>' +
      sendButtons('share-text', '<button class="btn" data-act="share-text" data-to="copy">Copy</button>') +
      '<h3>As a timesheet</h3>' + radios('share-format', p.format, [['pdf', 'PDF'], ['xlsx', 'Excel'], ['docx', 'Word']]) +
      sendButtons('export', '<button class="btn" data-act="export" data-to="save">Save</button><button class="btn ghost" data-act="export" data-to="print">Print</button>') +
      '<p class="small muted">Excel files open in Google Sheets too: save to Google Drive, or open the file with Sheets.</p>' +
      '<h3>Shifts to another calendar</h3><div class="actions"><button class="btn" data-act="cal-open">Add my shifts to a calendar app</button></div></div>';
  };

  /* ---- Shifts to another calendar app ------------------------------------ */

  function calOpts() {
    if (!A.ui.cal) {
      const { first } = D.monthRange(A.ui.y, A.ui.m);
      const end = D.addMonths(A.ui.y, A.ui.m, 2);
      A.ui.cal = { from: D.isoDate(first), to: D.isoDate(D.monthRange(end.y, end.m).last), notes: false };
    }
    return A.ui.cal;
  }
  function calFile() {
    const o = calOpts();
    const first = D.parseDate(o.from), last = D.parseDate(o.to);
    const name = (A.state.settings.name || '').trim();
    return X.ics(A.state, Math.min(first, last), Math.max(first, last), { notes: o.notes, calName: name ? 'Shifts, ' + name : 'Shifts' });
  }

  A.SHEETS.calexport = function () {
    const o = calOpts(), f = calFile();
    return A.sheetHead('Shifts to a calendar app') + '<div class="body">' +
      '<p>Makes a calendar file (.ics) of your shifts, which most calendar apps can import: Samsung Calendar, Outlook, Apple Calendar, and Google Calendar on its website.</p>' +
      '<div class="two"><label class="field"><span>From</span><input type="date" data-ch="cal-from" value="' + o.from + '"></label>' +
      '<label class="field"><span>To</span><input type="date" data-ch="cal-to" value="' + o.to + '"></label></div>' +
      '<label class="check"><input type="checkbox" data-ch="cal-notes"' + (o.notes ? ' checked' : '') + '><span>Include my notes</span></label>' +
      '<p class="small"><b>' + f.count + (f.count === 1 ? ' shift' : ' shifts') + '</b>. Shifts taken as TOIL are left out.</p>' +
      '<div class="actions"><button class="btn primary" data-act="cal-send" data-to="open">Open in a calendar app</button>' +
      '<button class="btn" data-act="cal-send" data-to="any">By app</button>' +
      '<button class="btn" data-act="cal-send" data-to="save">Save</button></div>' +
      '<p class="small muted"><b>Google Calendar</b>: its phone app can\'t import files. Save the file (or email it to yourself), then on a computer go to calendar.google.com, Settings, Import and export. ' +
      'Each shift carries an ID, so apps that recognise it update a shift when you import the same dates again; others may add it twice. ' +
      'A calendar file is a copy: it doesn\'t follow later changes, so export again after changing your rota.</p>' +
      '<div class="actions"><button class="btn ghost" data-act="share-month">Back</button></div></div>';
  };

  /* ---- Handlers ------------------------------------------------------------ */

  Object.assign(A.CLICK, {
    'payslip-open': () => { setView(true); A.render(); },
    'payslip-close': () => { setView(false); A.render(); }, // figures stay saved
    'payslip-clear': el => A.undoable('Payslip figures cleared', () => { delete A.state.payslips[el.dataset.month]; setView(false); }),
    'share-month': () => A.openSheet({ type: 'share' }),
    'share-text': el => {
      A.commitTyping();
      const title = D.monthName(A.ui.m) + ' ' + A.ui.y + ' hours';
      const text = A.monthText(A.ui.y, A.ui.m), to = el.dataset.to || 'any';
      const done = how => { if (how === 'copied') A.toast('Copied: paste it into a message.'); };
      (to === 'copy' ? P.copyText(text) : P.shareTextTo(title, text, to)).then(done).catch(() => A.toast('Could not share.'));
    },
    'export': el => {
      A.commitTyping();
      const ts = sheetData(A.ui.y, A.ui.m), parts = shareParts(), f = prefs().format, to = el.dataset.to || 'save';
      if (to === 'print') {
        if (P.printHtml('Timesheet ' + ts.month, X.printPage(ts, parts)) === 'opened') A.toast('Opened in a new tab: print it from there.');
        return;
      }
      const bytes = f === 'xlsx' ? X.xlsx(ts, parts) : f === 'docx' ? X.docx(ts, parts) : X.pdf(ts, parts);
      const name = X.fileName(ts, f), mime = X.MIME[f];
      if (to === 'save') { P.saveBytes(name, mime, bytes); return; }
      P.shareFile(name, mime, bytes, to, 'Timesheet, ' + ts.month).then(how => { if (how === 'saved') A.toast('Saved: attach it from your downloads.'); })
        .catch(() => A.toast('Could not share.'));
    },
    'cal-open': () => A.openSheet({ type: 'calexport' }),
    'cal-send': el => {
      A.commitTyping();
      const f = calFile(), to = el.dataset.to;
      if (!f.count) { A.toast('No shifts between those dates.'); return; }
      const bytes = new TextEncoder().encode(f.text), name = 'shifts-' + calOpts().from + '-to-' + calOpts().to + '.ics';
      if (to === 'save') { P.saveBytes(name, X.MIME.ics, bytes); return; }
      P.shareFile(name, X.MIME.ics, bytes, to, 'My shifts').then(how => { if (how === 'saved') A.toast('Saved: open it with your calendar app.'); })
        .catch(() => A.toast('Could not share.'));
    },
  });

  Object.assign(A.CHANGE, {
    'share-part': el => { shareParts()[el.dataset.k] = el.checked; A.save(); A.renderSheet(); },
    'share-style': el => { prefs().style = el.value; A.save(); A.renderSheet(); },
    'share-format': el => { prefs().format = el.value; A.save(); },
    'cal-from': el => { if (el.value) { calOpts().from = el.value; A.renderSheet(); } },
    'cal-to': el => { if (el.value) { calOpts().to = el.value; A.renderSheet(); } },
    'cal-notes': el => { calOpts().notes = el.checked; A.renderSheet(); },
  });

  A.CHANGE.payslip = el => {
    const key = el.dataset.month, k = el.dataset.k;
    const slips = A.state.payslips || (A.state.payslips = {});
    const rec = Object.assign({}, slips[key]);
    if (el.value === '') delete rec[k];
    else {
      const v = Number(el.value);
      if (!isFinite(v) || v < 0) { A.render(); return; }
      rec[k] = v;
    }
    if (Object.keys(rec).length) slips[key] = rec; else delete slips[key];
    setView(true);
    A.commit();
  };

  function setView(open) {
    (A.ui.payslipView || (A.ui.payslipView = {}))[monthKey(A.ui.y, A.ui.m)] = open;
  }
})(window.SA = window.SA || {});
