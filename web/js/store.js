/* Saving and loading. Everything lives on the device (localStorage); nothing
 * is sent anywhere. A backup file can be exported and imported, and an app
 * update installed over the top keeps the data, because Android keeps an
 * app's storage when it is updated with the same signing key. */
(function (SA) {
  'use strict';

  const KEY = 'shift-hours:state';
  const SCHEMA = 1;

  function defaults() {
    return {
      schema: SCHEMA,
      settings: {
        contractHours: 37,
        fullTimeHours: 37,
        rates: { night: 0.33, weekend: 0.5, bankHoliday: 1, additional: 1, overtime: 1.5 },
        nightStart: '20:00',
        nightEnd: '06:00',
        bhActualWeekendDay: true,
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
        payDay: 26,
        showPay: true,
        theme: 'system',
        feedUrl: '',
        feedClasses: {},
        lastSync: null,
        lastUpdateCheck: 0,
      },
      templates: [
        { id: 'night', name: 'Night', code: 'N', start: '21:45', end: '07:45', nextDay: true, colour: 'indigo' },
        { id: 'early1', name: 'Early', code: 'E', start: '07:30', end: '14:30', colour: 'amber' },
        { id: 'early2', name: 'Early (8:00)', code: 'E8', start: '08:00', end: '15:30', colour: 'amber' },
        { id: 'late1', name: 'Late', code: 'L', start: '14:00', end: '21:00', colour: 'teal' },
        { id: 'late2', name: 'Late (to 22:00)', code: 'L10', start: '14:00', end: '22:00', colour: 'teal' },
        { id: 'sleepin', name: 'Late, sleep-in, early', code: 'SI', start: '14:00', end: '14:30', nextDay: true,
          sleep: { start: '23:00', end: '07:00' }, colour: 'violet' },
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

  function exportText(state) {
    return JSON.stringify({ app: 'shift-hours', version: SA.VERSION, exported: new Date().toISOString(), state }, null, 1);
  }

  function importText(text) {
    const o = JSON.parse(text);
    const st = o && o.state ? o.state : o;
    if (!st || !st.settings || !st.rota) throw new Error('That file is not a backup from this app.');
    return migrate(st);
  }

  SA.store = { KEY, defaults, migrate, load, save, exportText, importText };
})(window.SA = window.SA || {});
