/* The month's summary: hours to check against the payslip (with an optional
 * payslip column), the pay forecast, TOIL, rota periods and every shift; and
 * sharing it as text. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine, P = SA.platform, X = SA.exporter;
  const esc = A.esc, hrs = A.hrs, money = A.money;

  /* Payslip lines the app can check: hours, except sleep-ins (a count). */
  const LINES = [['night', 'Night'], ['weekend', 'Weekend'], ['bh', 'Bank holiday'],
    ['additional', 'Additional hours'], ['overtime', 'Overtime'], ['sleepIns', 'Sleep-ins']];
  const monthKey = (y, m) => y + '-' + D.pad(m);
  const two = x => Math.round(x * 100) / 100;
  const appValue = (t, k) => (k === 'sleepIns' ? t.sleepIns : two(t[k] / 60));
  const shown = (k, v) => (k === 'sleepIns' ? String(v) : Number(v).toFixed(2));

  /* Lines entered from the payslip, with the difference (payslip minus app). */
  function compare(t, slip) {
    if (!slip) return [];
    return LINES.filter(([k]) => slip[k] != null).map(([k, label]) => {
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
        line('Night', t.night, '+' + r.night, s.nightStart + ' to ' + s.nightEnd) +
        line('Weekend', t.weekend, '+' + r.weekend, 'Saturday and Sunday') +
        line('Bank holiday', t.bh, '+' + r.bankHoliday) +
        line('Additional hours', t.additional, '×' + r.additional, 'extra hours up to ' + s.fullTimeHours + ' a week, averaged over ' + weeks + ' weeks') +
        line('Overtime', t.overtime, '×' + r.overtime, 'over ' + s.fullTimeHours + ' a week, averaged over ' + weeks + ' weeks') +
        '<tr><th scope="row">Sleep-ins<small>' + hrs(t.sleep) + ' h asleep</small></th><td>' + t.sleepIns + '</td><td class="muted">each</td></tr>' +
        '</tbody></table>' +
        '<div class="actions"><button class="link" data-act="payslip-open">Check against my payslip</button></div>';
    } else {
      const results = compare(t, slip);
      const rows = LINES.map(([k, label]) => {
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
      l.hours != null ? A.shortH(l.hours * 60) + ' h × ' + money(f.rate) + ' × ' + l.mult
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

  function shareParts() {
    return A.ui.shareParts || (A.ui.shareParts = X.defaultParts());
  }
  function sheetData(y, m) {
    const sum = E.monthSummary(A.state, y, m);
    return X.timesheet(A.state, y, m, { payslipDiffs: compare(sum.totals, (A.state.payslips || {})[monthKey(y, m)]) });
  }

  /* The month as short text, with the parts chosen. No pay. */
  A.monthText = function (y, m, parts) { return X.text(sheetData(y, m), parts || shareParts()); };

  A.SHEETS.share = function () {
    const y = A.ui.y, m = A.ui.m, parts = shareParts(), s = A.state.settings;
    const boxes = X.PARTS.map(([k, label]) => '<label class="check"><input type="checkbox" data-ch="share-part" data-k="' + k + '"' +
      (parts[k] ? ' checked' : '') + '><span>' + label + (k === 'notes' ? '<small>Your day notes, which may name colleagues.</small>' : '') + '</span></label>').join('');
    return A.sheetHead('Share ' + D.monthName(m) + ' ' + y) + '<div class="body">' +
      '<p class="small muted">Hours only: pay, tax and deductions are never included.</p>' +
      '<fieldset class="kinds"><legend>Include</legend>' + boxes + '</fieldset>' +
      '<label class="field"><span>Your name, for the heading (optional)</span><input name="name" data-ch="set" data-k="name" value="' + esc(s.name || '') +
      '" autocomplete="name" placeholder="For example: A. Smith"><small>Kept on this phone.</small></label>' +
      '<h3>As a message</h3><pre class="preview">' + esc(A.monthText(y, m)) + '</pre>' +
      '<div class="actions"><button class="btn primary" data-act="share-text">Share or copy</button></div>' +
      '<h3>As a timesheet</h3>' +
      '<div class="actions"><button class="btn" data-act="export" data-f="xlsx">Excel</button>' +
      '<button class="btn" data-act="export" data-f="docx">Word</button>' +
      '<button class="btn" data-act="export" data-f="pdf">PDF or print</button></div>' +
      '<p class="small muted">Excel files open in Google Sheets too: save to Google Drive, or open the file with Sheets. ' +
      'PDF opens the phone\'s print screen: choose Save as PDF as the printer.</p></div>';
  };

  /* ---- Handlers ------------------------------------------------------------ */

  Object.assign(A.CLICK, {
    'payslip-open': () => { setView(true); A.render(); },
    'payslip-close': () => { setView(false); A.render(); }, // figures stay saved
    'payslip-clear': el => A.undoable('Payslip figures cleared', () => { delete A.state.payslips[el.dataset.month]; setView(false); }),
    'share-month': () => A.openSheet({ type: 'share' }),
    'share-text': () => {
      A.commitTyping();
      const title = D.monthName(A.ui.m) + ' ' + A.ui.y + ' hours';
      P.shareText(title, A.monthText(A.ui.y, A.ui.m)).then(how => { if (how === 'copied') A.toast('Copied: paste it into a message.'); })
        .catch(() => A.toast('Could not share.'));
    },
    'export': el => {
      A.commitTyping();
      const ts = sheetData(A.ui.y, A.ui.m), parts = shareParts(), f = el.dataset.f;
      const old = 'This needs the latest app: update from Settings, About.';
      if (f === 'pdf') {
        const how = P.printHtml('Timesheet ' + ts.month, X.printPage(ts, parts));
        if (!how) A.toast(old);
        else if (how === 'opened') A.toast('Opened in a new tab: print it from there, or save it as a PDF.');
        return;
      }
      const ok = f === 'xlsx'
        ? P.saveBytes(X.fileName(ts, 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', X.xlsx(ts, parts))
        : P.saveBytes(X.fileName(ts, 'docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', X.docx(ts, parts));
      if (!ok) A.toast(old);
    },
  });

  A.CHANGE['share-part'] = el => { shareParts()[el.dataset.k] = el.checked; A.renderSheet(); };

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
