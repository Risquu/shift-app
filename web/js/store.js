/* Saving and loading. Everything lives on the device (localStorage); nothing
 * is sent anywhere. A backup file can be exported and imported, and an app
 * update installed over the top keeps the data, because Android keeps an
 * app's storage when it is updated with the same signing key. */
(function (SA) {
  'use strict';

  const KEY = 'shift-hours:state';
  const SCHEMA = 3;

  function defaults() {
    return {
      schema: SCHEMA,
      settings: {
        contractHours: 37,
        fullTimeHours: 37,
        rates: { night: 0.33, weekend: 0.5, bankHoliday: 1, additional: 1, overtime: 1.5 },
        nightStart: '20:00',
        nightEnd: '06:00',
        // Only the substitute weekday pays the bank-holiday rate when Christmas,
        // Boxing Day or New Year falls at a weekend (Boxing Day 2026, checked on
        // the rota, 11 Dec 2026); the weekend day itself pays the weekend rate.
        bhActualWeekendDay: false,
        extraBankHolidays: [],
        removedBankHolidays: [],
        payBasis: 'prorata', // 'hourly', 'prorata' (salary for your hours) or 'fulltime'
        payAmount: null,
        taxCode: '1257L',
        pension: { type: 'none', rate: null, fiftyFifty: false, reliefAtSource: false, qualifying: false },
        studentLoan: '',
        postgradLoan: false,
        deductions: [], // { name, amount (£ a month), sacrifice (taken before tax and NI) }
        lastBackup: null,
        sleepInPay: null,
        sleepInBasis: 'night', // 'night': sleepInPay for each sleep-in; 'hour': sleepInPay for each hour asleep
        payDay: 26,
        showPay: true, // enhancements (and the Summary tab); off: a rota calendar and TOIL tracker
        enhancements: true, // night, weekend and bank-holiday rates; off for contracts without them
        share: { style: 'full', format: 'pdf', parts: null }, // the share sheet's last choices
        theme: 'system',
        feedUrl: '',
        feedClasses: {},
        lastSync: null,
        lastUpdateCheck: 0,
        autoUpdateCheck: true, // ask GitHub once a day whether there is a new version
        name: '', // shown on timesheets the user exports; stays on the device
      },
      templates: [
        { id: 'night', name: 'Night', code: 'N', start: '21:45', end: '07:45', nextDay: true, colour: 'indigo' },
        { id: 'early1', name: 'Early', code: 'E', start: '07:30', end: '14:30', colour: 'amber' },
        { id: 'early2', name: 'Early (8:00)', code: 'E8', start: '08:00', end: '15:30', colour: 'amber' },
        { id: 'late1', name: 'Late', code: 'L', start: '14:00', end: '21:00', colour: 'teal' },
        { id: 'late2', name: 'Late (to 22:00)', code: 'L10', start: '14:00', end: '22:00', colour: 'teal' },
        { id: 'day', name: 'Day (10:00)', code: 'D', start: '10:00', end: '18:00', colour: 'sky' },
        { id: 'admin', name: 'Admin', code: 'A', start: '09:00', end: '16:00', colour: 'slate' },
        // bothDays: the calendar shows the shift on the day it ends as well.
        { id: 'sleepin', name: 'Late, sleep-in, early', code: 'SI', start: '14:00', end: '14:30', nextDay: true,
          sleep: { start: '23:00', end: '07:00' }, colour: 'violet', bothDays: true },
      ],
      rota: { start: null, weeks: 6, cells: new Array(42).fill(null) },
      days: {},
      toil: [],
      payslips: {},
    };
  }

  function migrate(s) {
    const d = defaults();
    const out = Object.assign({}, d, s);
    out.settings = Object.assign({}, d.settings, s.settings || {});
    out.settings.rates = Object.assign({}, d.settings.rates, (s.settings && s.settings.rates) || {});
    out.settings.pension = Object.assign({}, d.settings.pension, (s.settings && s.settings.pension) || {});
    // Up to 0.1.3, pay was an annual amount and an optional hourly rate.
    const old = out.settings;
    if (old.payAmount == null && (Number(old.annualPay) > 0 || Number(old.hourlyRate) > 0)) {
      if (Number(old.annualPay) > 0) { old.payBasis = 'prorata'; old.payAmount = Number(old.annualPay); }
      else { old.payBasis = 'hourly'; old.payAmount = Number(old.hourlyRate); }
    }
    delete old.annualPay;
    delete old.hourlyRate;
    out.templates = Array.isArray(s.templates) ? s.templates : d.templates;
    out.rota = Object.assign({}, d.rota, s.rota || {});
    const len = out.rota.weeks * 7;
    const cells = Array.isArray(out.rota.cells) ? out.rota.cells.slice(0, len) : [];
    while (cells.length < len) cells.push(null);
    out.rota.cells = cells;
    out.days = s.days || {};
    out.toil = s.toil || [];
    out.payslips = s.payslips || {}; // 'YYYY-MM' -> hours (and sleep-in count) as printed on that month's payslip
    // Schema 1 (up to 0.3.4) defaulted to paying the bank-holiday rate on a
    // weekend Christmas, Boxing Day or New Year as well as the substitute day.
    // The rota shows only the substitute, so 0.4.0 moves everyone to that.
    if (!(s.schema >= 2)) out.settings.bhActualWeekendDay = false;
    // Schema 3 (0.4.7): shift types over 24 hours show on both days, and the
    // 10:00-18:00 day and 09:00-16:00 admin shifts join the presets for anyone
    // who lacks them.
    if (!(s.schema >= 3) && Array.isArray(s.templates)) {
      out.templates = out.templates.map(t => (t.bothDays === undefined && t.nextDay && t.end > t.start
        ? Object.assign({}, t, { bothDays: true }) : t));
      for (const id of ['day', 'admin']) {
        const add = d.templates.find(t => t.id === id);
        if (out.templates.some(t => t.id === id || (t.start === add.start && t.end === add.end && !t.nextDay))) continue;
        const at = out.templates.findIndex(t => t.id === 'sleepin');
        if (at >= 0) out.templates.splice(at, 0, add); else out.templates.push(add);
      }
    }
    delete out.settings.showForecast; // a 0.4.0-0.4.2 test setting, replaced by enhancements
    out.schema = SCHEMA;
    return out;
  }

  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
      if (!raw) return defaults();
      return migrate(JSON.parse(raw));
    } catch (e) {
      // Never throw away data we can't read: park it under another key.
      if (raw) { try { localStorage.setItem(KEY + ':unreadable:' + Date.now(), raw); } catch (_) { /* full */ } }
      console.error('Could not read saved data', e);
      return defaults();
    }
  }

  function save(state) { localStorage.setItem(KEY, JSON.stringify(state)); }

  /* A backup file. The calendar link is left out unless asked for: it gives
   * whoever has it a view of the rota, and backups get sent to people. */
  function exportText(state, opts) {
    const copy = JSON.parse(JSON.stringify(state));
    if (!(opts && opts.includeLink)) copy.settings.feedUrl = '';
    return JSON.stringify({ app: 'shift-hours', version: SA.VERSION, exported: new Date().toISOString(), state: copy }, null, 1);
  }

  /* Read a backup. A backup without a calendar link keeps the one already on
   * this device (pass the current state as keep). */
  function importText(text, keep) {
    const o = JSON.parse(text);
    const st = o && o.state ? o.state : o;
    if (!st || !st.settings || !st.rota) throw new Error('That file is not a backup from this app.');
    const out = migrate(st);
    if (!out.settings.feedUrl && keep && keep.settings && keep.settings.feedUrl) out.settings.feedUrl = keep.settings.feedUrl;
    return out;
  }

  SA.store = { KEY, defaults, migrate, load, save, exportText, importText };
})(window.SA = window.SA || {});
