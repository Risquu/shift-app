/* Settings: pay and enhancements, contract, pay, deductions, rates, bank
 * holidays, the calendar feed, backups, appearance and updates. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine, H = SA.holidays, P = SA.platform, S = SA.store;
  const esc = A.esc, money = A.money;

  const settingValue = k => k.split('.').reduce((o, p) => (o == null ? o : o[p]), A.state.settings);

  function num(k, label, attrs, hint) {
    const v = settingValue(k);
    return '<label class="field"><span>' + label + '</span><input type="number" data-ch="set" data-k="' + k + '" value="' +
      (v == null ? '' : v) + '" ' + (attrs || '') + ' inputmode="decimal">' + (hint ? '<small>' + hint + '</small>' : '') + '</label>';
  }

  function select(k, label, options) {
    const v = settingValue(k);
    return '<label class="field"><span>' + label + '</span><select data-ch="set" data-k="' + k + '">' +
      options.map(([val, text]) => '<option value="' + val + '"' + (String(v == null ? '' : v) === val ? ' selected' : '') + '>' + esc(text) + '</option>').join('') +
      '</select></label>';
  }

  function check(k, label, hint) {
    return '<label class="check"><input type="checkbox" data-ch="set" data-k="' + k + '"' + (settingValue(k) ? ' checked' : '') + '><span>' + label +
      (hint ? '<small>' + hint + '</small>' : '') + '</span></label>';
  }

  /* Pay and deductions: only when the pay forecast is on. */
  function payAndDeductions(s) {
    const figures = E.payFigures(A.state);
    const pension = s.pension || {};
    return '<section><h2>Pay</h2><div class="two">' +
      select('payBasis', 'I know my', [['hourly', 'Hourly rate'], ['prorata', 'Salary for my hours (pro rata)'], ['fulltime', 'Full-time salary']]) +
      num('payAmount', 'Amount (£)', 'min="0" step="0.01" placeholder="' + ({ hourly: 'For example 13.70', fulltime: 'For example 26450' }[s.payBasis] || 'For example 25000') + '"') + '</div>' +
      (figures ? '<p class="small">= <b>' + money(figures.hourly) + '</b> an hour, <b>' + money(figures.annual) + '</b> a year for ' + s.contractHours + ' h a week, <b>' +
        money(figures.monthly) + '</b> a month.' + (s.payBasis === 'fulltime' ? ' Full time is ' + s.fullTimeHours + ' h (see Contract).' : '') + '</p>' : '') +
      '<div class="two">' + select('sleepInBasis', 'Sleep-ins are paid', [['night', 'A set amount for each night'], ['hour', 'By the hour asleep']]) +
      num('sleepInPay', s.sleepInBasis === 'hour' ? 'Sleep-in rate, an hour (£)' : 'Sleep-in payment, a night (£)', 'min="0" step="0.01" placeholder="Optional"') + '</div>' +
      '<p class="small muted">Used only for the pay forecast. Stays on this device.</p></section>' +

      '<section><h2>Deductions</h2>' +
      '<div class="two"><label class="field"><span>Tax code</span><input type="text" autocapitalize="characters" spellcheck="false" data-ch="set" data-k="taxCode" value="' +
      esc(s.taxCode || '1257L') + '"><small>From your payslip. 1257L is the usual one.</small></label>' +
      select('studentLoan', 'Student loan', [['', 'None'], ['plan1', 'Plan 1'], ['plan2', 'Plan 2'], ['plan4', 'Plan 4 (Scotland)'], ['plan5', 'Plan 5']]) + '</div>' +
      check('postgradLoan', 'Postgraduate loan') +
      '<div class="two">' + select('pension.type', 'Pension', [['none', 'None'], ['lgps', 'LGPS (council pension)'], ['other', 'Other workplace pension']]) +
      (pension.type === 'none' ? '' : num('pension.rate', pension.type === 'lgps' ? 'Your rate (%)' : 'Your contribution (%)',
        'min="0" max="100" step="0.1" placeholder="' + (pension.type === 'lgps' ? 'Worked out' : 'For example 5') + '"',
        pension.type === 'lgps' ? 'Leave blank to work out your band from your pay, or enter the rate on your payslip.' : '')) + '</div>' +
      (pension.type === 'lgps' ? check('pension.fiftyFifty', '50/50 section', 'Half the contribution for half the pension.') : '') +
      (pension.type === 'other' ? check('pension.qualifying', 'Only on pay above £520 a month', 'Qualifying earnings, as many auto-enrolment pensions use.') +
        check('pension.reliefAtSource', 'Taken after tax (relief at source)', 'The pension firm adds the tax relief, so 80% of your contribution comes off your pay. Leave unticked if it comes off before tax.') : '') +
      '<h3>Your own deductions</h3>' +
      ((s.deductions || []).map((x, i) => '<div class="tpl"><div class="grow"><b>' + esc(x.name || 'Deduction') + '</b><span class="muted">' + money(x.amount) +
        ' a month' + (x.sacrifice ? ', before tax and NI' : '') + '</span></div><button class="btn small ghost" data-act="ded-del" data-i="' + i + '">Remove</button></div>').join('') ||
        '<p class="small muted">For example a salary sacrifice scheme, such as cycle to work.</p>') +
      '<form data-form="ded-add"><div class="two"><label class="field"><span>Name</span><input name="name" required placeholder="For example: cycle to work"></label>' +
      '<label class="field"><span>£ a month</span><input type="number" name="amount" required min="0.01" step="0.01" inputmode="decimal"></label></div>' +
      '<label class="check"><input type="checkbox" name="sacrifice"><span>Salary sacrifice<small>Comes off before tax and National Insurance.</small></span></label>' +
      '<div class="actions"><button class="btn" type="submit">Add</button></div></form>' +
      '<p class="small muted">Tax, National Insurance and student loans use ' + esc(SA.deductions.YEARS[SA.deductions.YEARS.length - 1].name) +
      ' rates for England, Wales and Northern Ireland (Scottish codes starting S use Scottish rates).</p></section>';
  }

  /* Enhancement rates and night hours: whenever enhancements are worked out. */
  function rates(s, enh) {
    const extra = num('rates.additional', 'Additional hours (×)', 'min="0" step="0.01"') + num('rates.overtime', 'Overtime (×)', 'min="0" step="0.01"');
    if (!enh) return '<section><h2>Rates</h2><div class="rates">' + extra + '</div></section>';
    return '<section><h2>Rates</h2><div class="rates">' +
      num('rates.night', 'Night (+)', 'min="0" step="0.01"') + num('rates.weekend', 'Weekend (+)', 'min="0" step="0.01"') +
      num('rates.bankHoliday', 'Bank holiday (+)', 'min="0" step="0.01"') + extra + '</div>' +
      '<div class="two"><label class="field"><span>Night hours from</span><input type="time" data-ch="set" data-k="nightStart" value="' + s.nightStart + '"></label>' +
      '<label class="field"><span>to</span><input type="time" data-ch="set" data-k="nightEnd" value="' + s.nightEnd + '"></label></div>' +
      '<p class="small muted">Weekends run from Saturday 00:00 to Monday 00:00. Bonuses add up: a Saturday night hour earns night and weekend. ' +
      'Each rate is rounded to the penny an hour, as payslips do.</p></section>';
  }

  A.VIEWS.settings = function () {
    const s = A.state.settings;
    const upcoming = [];
    for (const y of [A.now.y, A.now.y + 1]) for (const h of H.paidDays(y, s)) if (h.day >= A.today && h.day < A.today + 400) upcoming.push(h);
    const bhList = upcoming.map(h => '<div class="tpl"><div class="grow"><b>' + D.fmtDate(h.day, true) + '</b><span class="muted">' + esc(h.name) +
      '</span></div><button class="btn small ghost" data-act="bh-remove" data-iso="' + D.isoDate(h.day) + '">Remove</button></div>').join('');
    const removed = (s.removedBankHolidays || []).map(iso => '<span class="tag">' + D.fmtDate(D.parseDate(iso)) +
      ' <button class="link" data-act="bh-restore" data-iso="' + iso + '">restore</button></span>').join(' ');
    const sync = s.lastSync ? 'Last checked ' + new Date(s.lastSync).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) + '.' : '';
    const pay = A.payOn(), enh = A.enhOn();
    const mode = !pay ? 'off' : (enh ? 'full' : 'basic');
    const MODES = [['full', 'Enhancements and pay'], ['basic', 'Pay without enhancements'], ['off', 'Nothing: a rota calendar and TOIL tracker']];
    return A.topbar('Settings') + '<main class="settings">' +
      '<section><h2>Pay and enhancements</h2><label class="field"><span>Work out</span><select data-ch="pay-mode">' +
      MODES.map(([v, l]) => '<option value="' + v + '"' + (v === mode ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
      '<small>' + { full: 'Night, weekend and bank-holiday hours, extra hours, and (once you add your pay) what the pay day should bring. Leave the pay out if you only want the hours.',
        basic: 'For contracts without night, weekend or bank-holiday rates: extra hours, and (once you add your pay) what the pay day should bring.',
        off: 'No hours or pay: shifts and TOIL only.' }[mode] + '</small></label></section>' +

      '<section><h2>Contract</h2><div class="two">' +
      num('contractHours', 'Contracted hours a week', 'min="1" max="60" step="0.5"') +
      (pay ? num('fullTimeHours', 'Overtime starts above (hours a week)', 'min="1" max="60" step="0.5"') : '') + '</div>' +
      (pay ? '<p class="small muted">Extra hours up to the overtime line count as additional hours; both are averaged over the rota cycle.</p>' +
        num('payDay', 'Pay day (day of the month)', 'min="1" max="31" step="1" class="short"', 'Moves back to the working day before when it falls at a weekend or on a bank holiday. Says which payslip a month\'s hours are on.') : '') + '</section>' +

      (pay ? payAndDeductions(s) + rates(s, enh) : '') +

      '<section><h2>Bank holidays</h2><p class="small muted">England and Wales, worked out by the app. Add one-offs such as a coronation by hand.</p>' +
      (enh ? check('bhActualWeekendDay', 'When Christmas, Boxing Day or New Year falls at a weekend, pay the rate on that day as well as the substitute weekday',
        'Off unless your employer pays both. Off, the weekend day pays the weekend rate and the weekday after it the bank-holiday rate.') : '') +
      '<h3>The next 12 months</h3>' + (bhList || '<p class="muted">None.</p>') +
      (removed ? '<p class="small">Removed: ' + removed + '</p>' : '') +
      '<form data-form="bh-add" class="two"><label class="field"><span>Add a bank holiday</span><input type="date" name="date" required></label>' +
      '<div class="field"><span>&nbsp;</span><button class="btn" type="submit">Add</button></div></form></section>' +

      '<section><h2>Calendar feed</h2>' +
      '<label class="field"><span>Web calendar link (Quinyx, or any iCal link)</span><input type="text" inputmode="url" autocomplete="off" spellcheck="false" ' +
      'data-ch="set" data-k="feedUrl" value="' + esc(s.feedUrl || '') + '" placeholder="webcal://…"></label>' +
      '<p class="small muted">' + A.QUINYX_HELP + ' Kept only on this device. Anyone with the link can see your rota, so treat it like a password.</p>' +
      '<div class="actions"><button class="btn" data-act="sync">Compare the feed with my calendar</button>' +
      '<button class="btn ghost" data-act="open-ics">Open a calendar or backup file</button></div><p class="small muted">' + sync + '</p>' +
      '<div class="actions"><button class="btn" data-act="cal-open">Add my shifts to a calendar app</button></div></section>' +

      '<section><h2>Backup</h2><p class="small muted">Save a backup before changing phones or reinstalling.</p>' +
      '<p class="small"><b>A backup holds everything you have entered</b>' + (pay || s.payAmount != null ? ', including your pay, tax code and deductions' : '') +
      '. Keep it to yourself: save it somewhere only you can open, and don\'t send it to anyone.</p>' +
      '<label class="check"><input type="checkbox" data-ch="backup-link"' + (A.ui.backupLink ? ' checked' : '') + '><span>Include my calendar link' +
      '<small>Left out unless you tick this. Restoring a backup without it keeps the link already on the phone.</small></span></label>' +
      '<p class="small">' + (s.lastBackup ? 'Last backup saved ' + new Date(s.lastBackup).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) + '.'
        : '<span class="warn">No backup saved yet.</span>') + '</p>' +
      '<div class="actions"><button class="btn" data-act="backup-save">Save a backup file</button>' +
      '<button class="btn ghost" data-act="backup-open">Restore from a backup</button></div></section>' +

      '<section><h2>Your data</h2><p class="small">Everything you enter is stored in the app on this phone. None of it is sent to the app\'s maker. ' +
      'Only these reach anyone else:</p><ul class="small plain dots">' +
      '<li><b>Your Quinyx calendar</b> is fetched from Quinyx when you ask, as the Quinyx app would.</li>' +
      '<li><b>The update check</b> asks GitHub, where the app is published, for the latest version' + (s.autoUpdateCheck !== false ? ', once a day' : ', only when you tap Check for updates') +
      '. GitHub sees your phone\'s internet address, as any website does.</li>' +
      '<li><b>Android\'s own backup</b>, if it is on for your phone, copies the app\'s data to your Google account, so it comes back on a new phone.</li>' +
      '<li><b>What you share or save yourself</b>: summaries, timesheets and backup files go wherever you send them. Summaries and timesheets never include pay.</li></ul></section>' +

      '<section><h2>Appearance</h2>' + select('theme', 'Theme', [['system', 'Same as the device'], ['light', 'Light'], ['dark', 'Dark']]) + '</section>' +

      '<section><h2>About</h2><p>Shift Hours ' + esc(P.appVersion()) + (P.isApp() ? '' : ' (web)') + '. Free and open source (MIT licence).</p>' +
      check('autoUpdateCheck', 'Check for updates automatically', 'Once a day, with GitHub. Off, the app checks only when you tap the button.') +
      '<div class="actions"><button class="btn" data-act="check-update">Check for updates</button></div>' +
      '<p class="small muted" id="update-status">' + (A.ui.update ? updateText(A.ui.update) : '') + '</p>' +
      (A.ui.update && A.ui.update.newer ? '<div class="actions"><button class="btn primary" data-act="download-update">' +
        (P.isApp() ? 'Download and install ' : 'Download ') + esc(A.ui.update.latest) + '</button></div>' : '') +
      '</section>' +
      '</main>';
  };

  function updateText(u) {
    if (u.error) return esc(u.error);
    return u.newer ? 'Version ' + esc(u.latest) + ' is available.' : 'This is the latest version.';
  }

  /* ---- Handlers ------------------------------------------------------------ */

  const OPTIONAL = ['payAmount', 'sleepInPay', 'pension.rate'];

  A.CHANGE['backup-link'] = el => { A.ui.backupLink = el.checked; };
  A.CHANGE['pay-mode'] = el => {
    const s = A.state.settings;
    s.showPay = el.value !== 'off';
    s.enhancements = el.value !== 'basic';
    A.commit();
  };

  A.CHANGE.set = el => {
    const k = el.dataset.k, path = k.split('.');
    let v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.type === 'number') {
      if (el.value === '') {
        if (!OPTIONAL.includes(k)) { A.render(); return; } // required: put it back
        v = null;
      } else { v = Number(el.value); if (!isFinite(v) || v < 0) { A.render(); return; } }
    } else v = el.value.trim();
    if (k === 'taxCode') {
      v = v.toUpperCase();
      if (!SA.deductions.parseCode(v)) { A.toast('Tax code not recognised: check your payslip, for example 1257L.'); A.render(); return; }
    }
    let o = A.state.settings;
    for (let j = 0; j < path.length - 1; j++) o = o[path[j]] || (o[path[j]] = {});
    if (o[path[path.length - 1]] === v) return;
    o[path[path.length - 1]] = v;
    A.commit();
  };

  Object.assign(A.CLICK, {
    'bh-remove': el => A.undoable('Bank holiday removed', () => {
      const s = A.state.settings, iso = el.dataset.iso;
      s.extraBankHolidays = (s.extraBankHolidays || []).filter(x => x !== iso);
      if (H.paidDays(D.ymd(D.parseDate(iso)).y, s).some(h => D.isoDate(h.day) === iso)) s.removedBankHolidays = (s.removedBankHolidays || []).concat([iso]);
    }),
    'bh-restore': el => { const s = A.state.settings; s.removedBankHolidays = (s.removedBankHolidays || []).filter(x => x !== el.dataset.iso); A.commit(); },
    'ded-del': el => A.undoable('Deduction removed', () => { A.state.settings.deductions.splice(A.idx(el), 1); }),
    'backup-save': () => {
      A.state.settings.lastBackup = new Date().toISOString();
      A.save();
      P.saveFile('shift-hours-backup-' + D.isoDate(A.today) + '.json', 'application/json', S.exportText(A.state, { includeLink: !!A.ui.backupLink }));
      A.render();
    },
    'backup-open': () => document.getElementById('backup-file').click(),
    'check-update': () => {
      const el = document.getElementById('update-status');
      if (el) el.textContent = 'Checking…';
      P.checkForUpdate().then(u => { A.ui.update = u; A.render(); }).catch(e => { A.ui.update = { error: e.message }; A.render(); });
    },
    'download-update': () => {
      const u = A.ui.update;
      if (!u || !u.url) return;
      if (P.downloadUpdate(u.url, u.latest)) A.toast('Downloading ' + u.latest + '… Android will ask to install it. Your data stays.');
    },
  });

  Object.assign(A.FORMS, {
    'ded-add': (f, form) => {
      const amount = Math.round(Number(f.get('amount')) * 100) / 100;
      if (!(amount > 0)) { A.toast('Enter the amount.'); return; }
      const entry = { name: (f.get('name') || '').trim(), amount, sacrifice: !!f.get('sacrifice') };
      form.reset();
      A.undoable('Deduction added', () => { A.state.settings.deductions = (A.state.settings.deductions || []).concat([entry]); });
    },
    'bh-add': f => {
      const s = A.state.settings, iso = f.get('date');
      if (!iso) return;
      s.removedBankHolidays = (s.removedBankHolidays || []).filter(x => x !== iso);
      if (!(s.extraBankHolidays || []).includes(iso)) s.extraBankHolidays = (s.extraBankHolidays || []).concat([iso]).sort();
      A.commit();
    },
  });
})(window.SA = window.SA || {});
