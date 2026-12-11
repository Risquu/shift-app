/* Naive calendar arithmetic.
 *
 * Everything here is wall-clock time with no time zone: a shift from 21:45 to
 * 07:45 is always ten hours. Days are whole numbers counted from 1 January 1970
 * and moments are minutes counted from its midnight, so all sums are integers.
 */
(function (SA) {
  'use strict';

  const DAY = 1440;

  function pad(n) { return String(n).padStart(2, '0'); }
  function mod(a, n) { return ((a % n) + n) % n; }

  function dayFromYMD(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / 86400000); }

  function ymd(day) {
    const t = new Date(day * 86400000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }

  function parseDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return dayFromYMD(y, m, d);
  }

  function isoDate(day) {
    const t = ymd(day);
    return t.y + '-' + pad(t.m) + '-' + pad(t.d);
  }

  /* 0 = Monday ... 6 = Sunday (1 January 1970 was a Thursday). */
  function weekday(day) { return mod(day + 3, 7); }

  function parseTime(hhmm) {
    const [h, m] = String(hhmm).split(':').map(Number);
    return h * 60 + (m || 0);
  }

  function fmtTime(min) {
    const t = mod(min, DAY);
    return pad(Math.floor(t / 60)) + ':' + pad(t % 60);
  }

  function dayOf(moment) { return Math.floor(moment / DAY); }

  function parseDateTime(s) {
    const [d, t] = s.split('T');
    return parseDate(d) * DAY + parseTime(t);
  }

  function isoDateTime(moment) {
    const day = dayOf(moment);
    return isoDate(day) + 'T' + fmtTime(moment - day * DAY);
  }

  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  function monthRange(y, m) {
    const first = dayFromYMD(y, m, 1);
    return { first, last: first + daysInMonth(y, m) - 1 };
  }

  function addMonths(y, m, n) {
    const i = y * 12 + (m - 1) + n;
    return { y: Math.floor(i / 12), m: mod(i, 12) + 1 };
  }

  function today() {
    const t = new Date();
    return dayFromYMD(t.getFullYear(), t.getMonth() + 1, t.getDate());
  }

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  function monthName(m) { return MONTHS[m - 1]; }
  function weekdayName(day, short) {
    const n = WEEKDAYS[weekday(day)];
    return short ? n.slice(0, 3) : n;
  }

  /* "Thu 10 Dec" or "Thursday 10 December 2026". */
  function fmtDate(day, long) {
    const t = ymd(day);
    if (long) return weekdayName(day) + ' ' + t.d + ' ' + monthName(t.m) + ' ' + t.y;
    return weekdayName(day, true) + ' ' + t.d + ' ' + monthName(t.m).slice(0, 3);
  }

  /* Minutes as hours to two decimal places, as payslips show them, with a
   * true minus sign for negatives (a TOIL balance in the red). */
  function fmtHours(min) {
    const s = (Math.round(min / 60 * 100) / 100).toFixed(2);
    return s.charAt(0) === '-' ? '\u2212' + s.slice(1) : s;
  }

  SA.dates = {
    DAY, pad, mod, dayFromYMD, ymd, parseDate, isoDate, weekday, parseTime, fmtTime,
    dayOf, parseDateTime, isoDateTime, daysInMonth, monthRange, addMonths, today,
    monthName, weekdayName, fmtDate, fmtHours,
  };
})(window.SA = window.SA || {});
