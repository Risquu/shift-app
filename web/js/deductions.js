/* From gross pay to take-home: income tax, National Insurance, pension,
 * student loans and the user's own deductions, for one monthly pay day.
 *
 * Worked out month by month (as tax code "M1" would be). A payslip on the
 * normal cumulative basis can differ by pennies, or more if pay or the tax
 * code changed earlier in the tax year.
 *
 * Figures, read 10 Dec 2026 from:
 * - GOV.UK, "Rates and thresholds for employers 2026 to 2027" (tax, NI, student loans);
 * - lgpsmember.org, "Contribution rates" (LGPS England and Wales bands from 1 April 2026);
 * - GOV.UK review of the automatic enrolment qualifying earnings band for 2026/27.
 * Each April needs a new entry in YEARS; until then the latest year is used and
 * the forecast says so.
 */
(function (SA) {
  'use strict';
  const D = SA.dates;

  const YEARS = [
    {
      name: '2026/27',
      from: '2026-04-06',
      // Taxable pay above the allowance: [upper limit, rate].
      tax: [[37700, 0.20], [125140, 0.40], [Infinity, 0.45]],
      taxScotland: [[3967, 0.19], [16956, 0.20], [31092, 0.21], [62430, 0.42], [125140, 0.45], [Infinity, 0.48]],
      ni: { pt: 1048, uel: 4189, main: 0.08, upper: 0.02 }, // monthly, category A
      loans: { plan1: 2241.66, plan2: 2448.75, plan4: 2816.25, plan5: 2083.33, pgl: 1750 }, // monthly thresholds
      loanRate: 0.09,
      pglRate: 0.06,
      // LGPS England and Wales, main section: [actual pensionable pay up to, rate].
      lgps: [[18400, 0.055], [29000, 0.058], [47300, 0.065], [59800, 0.068], [84000, 0.085],
        [119100, 0.099], [140400, 0.105], [210700, 0.114], [Infinity, 0.125]],
      qualifying: { lower: 520, upper: 4189 }, // automatic enrolment, monthly (6,240 and 50,270 a year)
    },
  ];

  const LOANS = { plan1: 'Plan 1', plan2: 'Plan 2', plan4: 'Plan 4 (Scotland)', plan5: 'Plan 5' };

  function yearFor(day) {
    let pick = null;
    for (const y of YEARS) if (day >= D.parseDate(y.from)) pick = y;
    const latest = YEARS[YEARS.length - 1];
    const out = pick || YEARS[0];
    const nextApril = D.parseDate(String(Number(latest.from.slice(0, 4)) + 1) + '-04-06');
    return { y: out, stale: day >= nextApril, early: !pick };
  }

  const pennies = x => Math.round(x * 100) / 100;
  /* NI rounding: to the nearest penny, an exact half penny rounding down. */
  const niRound = x => Math.ceil(Math.round(x * 1e6) / 1e4 - 0.5) / 100;

  /* Tax codes such as 1257L, S1257L, C1257L, K475, BR, D0, D1, NT, 0T, with or without W1/M1/X. */
  function parseCode(raw) {
    let c = String(raw || '').toUpperCase().replace(/\s+/g, '').replace(/(W1|M1|X)$/, '');
    let scot = false;
    if (/^[SC]/.test(c) && c.length > 1 && !/^(NT)$/.test(c)) { scot = c[0] === 'S'; c = c.slice(1); }
    let m;
    if (c === 'NT') return { kind: 'nt', scot, label: raw };
    if (c === 'BR') return { kind: 'flat', band: 0, scot, label: raw };
    if (c === 'D0') return { kind: 'flat', band: 1, scot, label: raw };
    if (c === 'D1') return { kind: 'flat', band: 2, scot, label: raw };
    if (c === 'D2') return { kind: 'flat', band: 3, scot, label: raw };
    if (c === 'D3') return { kind: 'flat', band: 4, scot, label: raw };
    if ((m = /^K(\d+)$/.exec(c))) return { kind: 'k', extra: (Number(m[1]) * 10 + 9) / 12, scot, label: raw };
    if ((m = /^(\d+)[LMNT]$/.exec(c))) {
      const n = Number(m[1]);
      return { kind: 'free', free: n === 0 ? 0 : (n * 10 + 9) / 12, scot, label: raw };
    }
    return null;
  }

  /* Monthly income tax on taxable pay for one tax code. */
  function incomeTax(pay, code, year) {
    const c = parseCode(code) || parseCode('1257L');
    const bands = c.scot ? year.taxScotland : year.tax;
    if (c.kind === 'nt' || pay <= 0) return 0;
    if (c.kind === 'flat') {
      // BR is the basic rate, D0 the next band up, and so on; Scotland has a starter band below basic.
      const rate = bands[Math.min(c.band + (c.scot ? 1 : 0), bands.length - 1)][1];
      return pennies(Math.floor(pay) * rate);
    }
    const taxable = c.kind === 'k' ? Math.floor(pay + c.extra) : Math.floor(Math.max(0, pay - c.free));
    let left = taxable, below = 0, tax = 0;
    for (const [limit, rate] of bands) {
      const top = limit === Infinity ? Infinity : Math.ceil(limit / 12);
      const slice = Math.min(left, top - below);
      if (slice <= 0) break;
      tax += slice * rate;
      left -= slice;
      below = top;
    }
    tax = pennies(tax);
    if (c.kind === 'k') tax = Math.min(tax, pennies(pay * 0.5)); // the K-code overriding limit
    return tax;
  }

  function nationalInsurance(pay, year) {
    const n = year.ni;
    if (pay <= n.pt) return 0;
    return niRound((Math.min(pay, n.uel) - n.pt) * n.main + Math.max(0, pay - n.uel) * n.upper);
  }

  function lgpsBand(annual, year) {
    for (const [upTo, rate] of year.lgps) if (annual <= upTo) return rate;
    return year.lgps[year.lgps.length - 1][1];
  }

  /* Everything from gross pay to take-home on one pay day. */
  /* opts.lgpsAnnual: the yearly pensionable pay to choose the LGPS band from.
   * Employers set the band from yearly pay (salary plus an estimate of regular
   * extras) and keep it for the year, so one busy month doesn't move it.
   * Without it, the month's pay times 12. */
  function compute(settings, gross, payday, opts) {
    const yr = yearFor(payday), year = yr.y;
    const lines = [];
    const custom = (settings.deductions || []).filter(x => Number(x.amount) > 0);
    const sacrifice = custom.filter(x => x.sacrifice).reduce((s, x) => s + Number(x.amount), 0);
    for (const x of custom.filter(x => x.sacrifice)) lines.push({ key: 'custom', label: x.name || 'Salary sacrifice', note: 'before tax and NI', amount: -pennies(Number(x.amount)) });
    const pay = pennies(gross - sacrifice);

    // Pension
    let pensionBefore = 0, pensionAfter = 0;
    const p = settings.pension || {};
    if (p.type === 'lgps') {
      const auto = !(Number(p.rate) > 0);
      const yearly = opts && opts.lgpsAnnual > 0;
      let rate = auto ? lgpsBand(yearly ? opts.lgpsAnnual : pay * 12, year) : Number(p.rate) / 100;
      if (p.fiftyFifty) rate /= 2;
      pensionBefore = pennies(pay * rate);
      lines.push({ key: 'pension', label: 'LGPS pension', note: (Math.round(rate * 1000) / 10) + '%' +
        (auto ? (yearly ? ', band from about £' + Math.round(opts.lgpsAnnual).toLocaleString('en-GB') + ' a year' : ', band from this pay') : '') +
        (p.fiftyFifty ? ', 50/50 section' : ''), amount: -pensionBefore });
    } else if (p.type === 'other' && Number(p.rate) > 0) {
      const base = p.qualifying ? Math.max(0, Math.min(pay, year.qualifying.upper) - year.qualifying.lower) : pay;
      const contribution = base * Number(p.rate) / 100;
      if (p.reliefAtSource) pensionAfter = pennies(contribution * 0.8); else pensionBefore = pennies(contribution);
      lines.push({ key: 'pension', label: 'Pension', note: p.rate + '%' + (p.qualifying ? ' of qualifying earnings' : '') + (p.reliefAtSource ? ', 80% taken (relief at source)' : ''), amount: -(pensionBefore || pensionAfter) });
    }

    const tax = incomeTax(pay - pensionBefore, settings.taxCode, year);
    const code = parseCode(settings.taxCode) ? String(settings.taxCode).toUpperCase() : '1257L';
    lines.push({ key: 'tax', label: 'Income tax', note: 'tax code ' + code, amount: -tax });
    const ni = nationalInsurance(pay, year);
    lines.push({ key: 'ni', label: 'National Insurance', amount: -ni });

    const loan = settings.studentLoan;
    if (loan && year.loans[loan]) {
      const amount = Math.max(0, Math.floor((pay - year.loans[loan]) * year.loanRate));
      lines.push({ key: 'loan', label: 'Student loan', note: LOANS[loan], amount: -amount });
    }
    if (settings.postgradLoan) {
      const amount = Math.max(0, Math.floor((pay - year.loans.pgl) * year.pglRate));
      lines.push({ key: 'pgl', label: 'Postgraduate loan', amount: -amount });
    }
    for (const x of custom.filter(x => !x.sacrifice)) lines.push({ key: 'custom', label: x.name || 'Deduction', amount: -pennies(Number(x.amount)) });

    const net = pennies(gross + lines.reduce((s, l) => s + l.amount, 0));
    return { lines, net, year: year.name, stale: yr.stale, early: yr.early };
  }

  SA.deductions = { YEARS, LOANS, yearFor, parseCode, incomeTax, nationalInsurance, lgpsBand, compute };
})(window.SA = window.SA || {});
