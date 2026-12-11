/* Exporting a month: a timesheet as an Excel workbook (.xlsx, which Google
 * Sheets also opens), a Word document (.docx) or a page to print or save as
 * PDF, and a short summary as text. No pay figures, ever: these are made to
 * be sent to other people.
 *
 * .xlsx and .docx files are zip archives of XML. They are written here
 * directly (stored, not compressed), so the app needs no library. */
(function (SA) {
  'use strict';
  const D = SA.dates, E = SA.engine;

  /* ---- Zip (stored entries) ----------------------------------------------- */

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* files: [{name, text}] -> Uint8Array of a zip archive. */
  function zip(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    // A fixed time stamp (1 Jan 2026, 00:00) keeps the output the same for the same input.
    const dosTime = 0, dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, data);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true); cen.setUint16(12, dosTime, true); cen.setUint16(14, dosDate, true);
      cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
      cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cenSize = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
    const all = parts.concat(central, [new Uint8Array(end.buffer)]);
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of all) { out.set(p, at); at += p.length; }
    return out;
  }

  /* Read back the names and texts of a stored zip (for the tests). */
  function unzip(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dec = new TextDecoder();
    const out = [];
    let at = 0;
    while (at + 30 <= bytes.length && dv.getUint32(at, true) === 0x04034b50) {
      const size = dv.getUint32(at + 18, true), nlen = dv.getUint16(at + 26, true), xlen = dv.getUint16(at + 28, true);
      const name = dec.decode(bytes.subarray(at + 30, at + 30 + nlen));
      const data = bytes.subarray(at + 30 + nlen + xlen, at + 30 + nlen + xlen + size);
      out.push({ name, text: dec.decode(data), crcOk: crc32(data) === dv.getUint32(at + 14, true) });
      at += 30 + nlen + xlen + size;
    }
    return out;
  }

  const xml = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  /* ---- The timesheet ------------------------------------------------------ */

  const PARTS = [
    ['totals', 'Hours by payslip line', true],
    ['payslip', 'Differences from my payslip', true],
    ['toil', 'TOIL', true],
    ['periods', 'Rota periods and hours owed', false],
    ['shifts', 'Each shift', true],
    ['notes', 'Notes', false],
  ];
  const defaultParts = () => Object.fromEntries(PARTS.map(([k, , on]) => [k, on]));

  /* Everything a timesheet shows, in hours (numbers) and words. */
  function timesheet(state, y, m, opts) {
    opts = opts || {};
    const sum = E.monthSummary(state, y, m), t = sum.totals, s = state.settings;
    const h = min => Math.round(min / 60 * 100) / 100;
    const payMonth = D.ymd(sum.payday);
    const rows = sum.rows.slice().sort((a, b) => a.shift.start - b.shift.start).map(rw => {
      const sh = rw.shift, tpl = sh.templateId ? E.templateById(state, sh.templateId) : null;
      const rec = state.days[D.isoDate(sh.day)];
      return {
        // Dated by when it starts: time added after a night falls on the next morning.
        day: sh.day, sday: D.dayOf(sh.start), date: D.fmtDate(D.dayOf(sh.start)), shift: sh.label || (tpl && tpl.name) || 'Shift',
        kind: sh.kind,
        start: D.fmtTime(sh.start), end: D.fmtTime(sh.end), part: !!rw.outside,
        type: E.kind(sh.kind).short, paid: h(rw.paid), night: h(rw.night), weekend: h(rw.weekend), bh: h(rw.bh),
        additional: h(rw.additional), overtime: h(rw.overtime), sleepIns: rw.sleepIns, sleep: h(rw.sleep),
        toil: h(rw.toil), note: (rec && rec.note) || '',
      };
    });
    // A day's note goes on its first row only.
    const seen = new Set();
    for (const r of rows) { if (seen.has(r.day)) r.note = ''; seen.add(r.day); }
    const total = k => Math.round(rows.reduce((a, r) => a + r[k], 0) * 100) / 100;
    return {
      name: (s.name || '').trim(), y, m, month: D.monthName(m) + ' ' + y, enh: s.enhancements !== false,
      payslip: D.monthName(payMonth.m) + ' ' + payMonth.y, payday: D.fmtDate(sum.payday, true),
      nightHours: s.nightStart + ' to ' + s.nightEnd,
      totals: {
        paid: h(t.paid), extra: h(t.extra), night: h(t.night), weekend: h(t.weekend), bh: h(t.bh),
        additional: h(t.additional), overtime: h(t.overtime), sleepIns: t.sleepIns, sleep: h(t.sleep),
        toilEarned: h(t.toilEarned), toilTaken: h(t.toilTaken), toilBalance: h(sum.toilBalance),
      },
      rowTotals: { paid: total('paid'), night: total('night'), weekend: total('weekend'), bh: total('bh'),
        additional: total('additional'), overtime: total('overtime'), sleepIns: total('sleepIns'), toil: total('toil') },
      rows,
      periods: sum.periods.map(p => ({ from: D.fmtDate(p.first), to: D.fmtDate(p.last), contracted: h(p.contracted), planned: h(p.planned),
        rostered: h(p.rostered), owed: h(p.owed), additional: h(p.additional), overtime: h(p.overtime) })),
      payslipDiffs: opts.payslipDiffs || [],
      made: D.fmtDate(D.today(), true),
    };
  }

  const ENH_KEYS = ['night', 'weekend', 'bh'];
  const LINE_LABELS = [['night', 'Night'], ['weekend', 'Weekend'], ['bh', 'Bank holiday'], ['additional', 'Additional hours'], ['overtime', 'Overtime']];
  const COLS = [
    ['date', 'Date'], ['shift', 'Shift'], ['start', 'Start'], ['end', 'End'], ['type', 'Type'], ['paid', 'Hours'],
    ['night', 'Night'], ['weekend', 'Weekend'], ['bh', 'Bank hol.'], ['additional', 'Additional'], ['overtime', 'Overtime'],
    ['sleepIns', 'Sleep-ins'], ['toil', 'TOIL'],
  ];
  const n2 = x => { const s = Number(x).toFixed(2); return s.charAt(0) === '-' ? '\u2212' + s.slice(1) : s; };
  /* Cells are text, hours (numbers, shown to 2 places) or counts ({ count }). */
  const count = v => ({ count: v });
  const isNum = v => typeof v === 'number' || !!(v && typeof v === 'object' && 'count' in v);
  const numText = v => (typeof v === 'number' ? n2(v) : String(v.count));
  const numVal = v => (typeof v === 'number' ? v : v.count);
  const cellText = v => (isNum(v) ? numText(v) : (v == null ? '' : String(v)));

  /* The parts of a timesheet as plain rows: [[cell, ...], ...] with a kind
   * for each row (title, head, row, total, gap, text). Used by every format. */
  function rowsFor(ts, parts) {
    const out = [];
    const add = (kind, cells) => out.push({ kind, cells });
    add('title', ['Timesheet: ' + ts.month + (ts.name ? ', ' + ts.name : '')]);
    add('text', ['On the ' + ts.payslip + ' payslip (paid ' + ts.payday + ').' + (ts.enh ? ' Night hours ' + ts.nightHours + '.' : '')]);
    if (parts.totals) {
      add('gap', []);
      add('head', ['Payslip line', 'Hours']);
      add('row', ['Hours worked (paid)', ts.totals.paid]);
      for (const [k, l] of LINE_LABELS) if (ts.enh || !ENH_KEYS.includes(k)) add('row', [l, ts.totals[k]]);
      add('row', ['Sleep-ins (count)', count(ts.totals.sleepIns)]);
    }
    if (parts.payslip && ts.payslipDiffs.length) {
      add('gap', []);
      add('head', ['Payslip line', 'On the payslip', 'From my shifts', 'Difference']);
      for (const c of ts.payslipDiffs) add('row', c.key === 'sleepIns' ? [c.label, count(c.paid), count(c.app), count(c.diff)] : [c.label, c.paid, c.app, c.diff]);
    }
    if (parts.toil) {
      add('gap', []);
      add('head', ['TOIL', 'Hours']);
      add('row', ['Earned this month', ts.totals.toilEarned]);
      add('row', ['Taken this month', ts.totals.toilTaken]);
      add('row', ['Balance at the month end', ts.totals.toilBalance]);
    }
    if (parts.periods && ts.periods.length) {
      add('gap', []);
      add('head', ['Rota period', 'Contract', 'Rota', 'Rostered', 'Owed', 'Additional', 'Overtime']);
      for (const p of ts.periods) add('row', [p.from + ' to ' + p.to, p.contracted, p.planned, p.rostered, p.owed, p.additional, p.overtime]);
    }
    if (parts.shifts && ts.rows.length) {
      add('gap', []);
      const cols = COLS.filter(([k]) => ts.enh || !ENH_KEYS.includes(k)).concat(parts.notes ? [['note', 'Note']] : []);
      add('head', cols.map(c => c[1]));
      for (const r of ts.rows) add('row', cols.map(([k]) => (k === 'date' && r.part ? r.date + ' (part)' : k === 'sleepIns' ? count(r[k]) : r[k])));
      add('total', cols.map(([k], i) => (i === 0 ? 'Total' : k === 'sleepIns' ? count(ts.rowTotals[k]) : k in ts.rowTotals ? ts.rowTotals[k] : '')));
      if (ts.rows.some(r => r.part)) add('text', ['(part): a shift across the month end; only this month\'s hours are counted.']);
    }
    add('gap', []);
    add('text', ['Worked out by the Shift Hours app from the shifts entered, ' + ts.made + '. Hours are decimal (7.75 = 7 h 45 min).']);
    return out;
  }

  /* ---- Excel (.xlsx) ------------------------------------------------------ */

  function colName(i) { let s = ''; i++; while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; }

  function xlsx(ts, parts) {
    const rows = rowsFor(ts, parts);
    // Styles: 0 normal, 1 bold, 2 number 0.00, 3 bold number 0.00, 4 bold title, 5 small grey text.
    const styleFor = (kind, v) => {
      if (isNum(v) && typeof v !== 'number') return kind === 'row' ? 0 : 1; // a count: no decimals
      const num = typeof v === 'number';
      if (kind === 'title') return 4;
      if (kind === 'head') return 1;
      if (kind === 'total') return num ? 3 : 1;
      if (kind === 'text') return 5;
      return num ? 2 : 0;
    };
    let sheet = '';
    rows.forEach((r, ri) => {
      const cells = r.cells.map((v, ci) => {
        const ref = colName(ci) + (ri + 1), st = styleFor(r.kind, v);
        if (v === '' || v == null) return '';
        if (isNum(v)) return '<c r="' + ref + '" s="' + st + '"><v>' + numVal(v) + '</v></c>';
        return '<c r="' + ref + '" s="' + st + '" t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
      }).join('');
      sheet += '<row r="' + (ri + 1) + '">' + cells + '</row>';
    });
    const widths = [16, 22, 8, 8, 12, 9, 9, 9, 9, 11, 10, 10, 8, 40];
    const files = [
      { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>' },
      { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>' },
      { name: 'xl/workbook.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="' + xml(D.monthName(ts.m).slice(0, 3) + ' ' + ts.y) + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>' },
      { name: 'xl/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="14"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '<xf numFmtId="2" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
        '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
      { name: 'xl/worksheets/sheet1.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' +
        '<sheetData>' + sheet + '</sheetData>' +
        '<pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>' },
    ];
    return zip(files);
  }

  /* ---- Word (.docx) ------------------------------------------------------- */

  function docx(ts, parts) {
    const rows = rowsFor(ts, parts);
    const run = (text, o) => '<w:r>' + (o ? '<w:rPr>' + (o.b ? '<w:b/>' : '') + (o.sz ? '<w:sz w:val="' + o.sz + '"/>' : '') +
      (o.grey ? '<w:color w:val="666666"/>' : '') + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xml(text) + '</w:t></w:r>';
    const para = (text, o) => '<w:p><w:pPr><w:spacing w:after="60"/></w:pPr>' + run(text, o) + '</w:p>';
    let body = '', table = null;
    const flush = () => {
      if (!table) return;
      const ncols = Math.max(...table.map(r => r.cells.length));
      // Column widths in twentieths of a point, across the landscape page (15,398 wide).
      const want = ncols >= 13 ? [1500, 1900, 650, 650, 1000, 800, 800, 850, 850, 950, 900, 850, 700, 2900].slice(0, ncols) : Array(ncols).fill(1600);
      const scale = Math.min(1, 15300 / want.reduce((a, b) => a + b, 0));
      const grid = want.map(w => Math.floor(w * scale));
      body += '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>' +
        '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="999999"/><w:bottom w:val="single" w:sz="4" w:color="999999"/>' +
        '<w:insideH w:val="single" w:sz="2" w:color="CCCCCC"/></w:tblBorders>' +
        '<w:tblCellMar><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
        '<w:tblGrid>' + grid.map(w => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>' +
        table.map(r => '<w:tr>' + Array.from({ length: ncols }, (_, i) => {
          const v = r.cells[i];
          const num = isNum(v);
          return '<w:tc><w:tcPr><w:tcW w:w="' + grid[i] + '" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/>' + (num ? '<w:jc w:val="right"/>' : '') + '</w:pPr>' +
            run(cellText(v), { b: r.kind !== 'row', sz: 16 }) + '</w:p></w:tc>';
        }).join('') + '</w:tr>').join('') + '</w:tbl>';
      table = null;
    };
    for (const r of rows) {
      if (r.kind === 'head' || r.kind === 'row' || r.kind === 'total') { (table || (table = [])).push(r); continue; }
      flush();
      if (r.kind === 'title') body += para(r.cells[0], { b: true, sz: 28 });
      else if (r.kind === 'text') body += para(r.cells[0], { sz: 18, grey: true });
      else body += '<w:p/>';
    }
    flush();
    const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' +
      '<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>';
    return zip([
      { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>' },
      { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>' },
      { name: 'word/document.xml', text: doc },
    ]);
  }

  /* ---- A page to print or save as PDF ------------------------------------- */

  function printPage(ts, parts) {
    const rows = rowsFor(ts, parts);
    const esc = s => xml(s);
    const cell = (v, tag) => '<' + tag + (isNum(v) ? ' class="n"' : '') + '>' + esc(cellText(v)) + '</' + tag + '>';
    let body = '', table = null;
    const flush = () => {
      if (!table) return;
      body += '<table>' + table.map(r => '<tr class="' + r.kind + '">' + r.cells.map(v => cell(v, r.kind === 'head' ? 'th' : 'td')).join('') + '</tr>').join('') + '</table>';
      table = null;
    };
    for (const r of rows) {
      if (r.kind === 'head' || r.kind === 'row' || r.kind === 'total') { (table || (table = [])).push(r); continue; }
      flush();
      if (r.kind === 'title') body += '<h1>' + esc(r.cells[0]) + '</h1>';
      else if (r.kind === 'text') body += '<p>' + esc(r.cells[0]) + '</p>';
    }
    flush();
    return '<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>' + esc('Timesheet ' + ts.month) + '</title><style>' +
      '@page { size: A4 landscape; margin: 12mm; }' +
      'body { font: 10pt/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; }' +
      'h1 { font-size: 15pt; margin: 0 0 4pt; } p { margin: 4pt 0; color: #555; font-size: 8.5pt; }' +
      'table { border-collapse: collapse; margin: 8pt 0; } th, td { padding: 2.5pt 6pt; border-bottom: 0.5pt solid #ccc; text-align: left; vertical-align: top; }' +
      'th { border-bottom: 1pt solid #333; font-size: 8.5pt; } td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }' +
      'tr.total td { font-weight: bold; border-top: 1pt solid #333; } tr { page-break-inside: avoid; }' +
      '</style></head><body>' + body + '</body></html>';
  }

  /* ---- Text ---------------------------------------------------------------- */

  /* style 'full': labelled, with which payslip it's on; 'short': dates as 4/12,
   * rostered shifts unmarked, letters for the enhancements. */
  function text(ts, parts, style) {
    const short = style === 'short';
    const L = [];
    const t = ts.totals;
    if (short) {
      L.push(ts.month + ' hours' + (ts.name ? ', ' + ts.name : ''));
      if (parts.totals) {
        L.push('Worked ' + n2(t.paid) + (t.extra ? ' (' + n2(t.extra) + ' extra)' : '') +
          (ts.enh ? ' · N ' + n2(t.night) + ' · W ' + n2(t.weekend) + ' · BH ' + n2(t.bh) : '') +
          ' · Add ' + n2(t.additional) + ' · OT ' + n2(t.overtime) + (t.sleepIns ? ' · Sleep-ins ' + t.sleepIns : ''));
      }
    } else {
      L.push(ts.month + ' hours' + (ts.name ? ', ' + ts.name : '') + ' (on the ' + ts.payslip + ' payslip)');
      if (parts.totals) {
        L.push('Worked ' + n2(t.paid) + (t.extra ? ' (' + n2(t.extra) + ' extra)' : '') +
          (ts.enh ? ' · Night ' + n2(t.night) + ' · Weekend ' + n2(t.weekend) + ' · Bank hol. ' + n2(t.bh) : '') +
          ' · Additional ' + n2(t.additional) + ' · Overtime ' + n2(t.overtime) + (t.sleepIns ? ' · Sleep-ins ' + t.sleepIns : ''));
      }
    }
    if (parts.payslip && ts.payslipDiffs.length) {
      const wrong = ts.payslipDiffs.filter(c => Math.abs(c.diff) >= 0.005);
      if (!wrong.length) L.push(short ? 'Payslip: all lines match.' : 'Payslip: all ' + ts.payslipDiffs.length + ' lines checked match.');
      else L.push('Payslip differs: ' + wrong.map(c => c.label + ' ' + c.paid + ' paid, ' + c.app + ' worked (' + (c.diff > 0 ? '+' : '−') + Math.abs(c.diff).toFixed(c.key === 'sleepIns' ? 0 : 2) + ')').join('; '));
    }
    if (parts.toil) {
      L.push(short ? 'TOIL +' + n2(t.toilEarned) + ' −' + n2(t.toilTaken) + ', balance ' + n2(t.toilBalance)
        : 'TOIL: +' + n2(t.toilEarned) + ', −' + n2(t.toilTaken) + ', balance ' + n2(t.toilBalance));
    }
    if (parts.periods) {
      for (const p of ts.periods) {
        L.push((short ? 'Period ' : 'Rota period ') + p.from + ' to ' + p.to + ': rota ' + n2(p.planned) + ', rostered ' + n2(p.rostered) +
          (p.owed ? ', owed ' + n2(p.owed) : '') + ', additional ' + n2(p.additional) + ', overtime ' + n2(p.overtime));
      }
    }
    if (parts.shifts && ts.rows.length) {
      L.push('');
      const codes = [['N', 'night'], ['W', 'weekend'], ['BH', 'bh'], ['Add', 'additional'], ['OT', 'overtime']];
      for (const r of ts.rows) {
        const bits = codes.filter(([, k]) => r[k]).map(([c, k]) => c + ' ' + n2(r[k]));
        const hours = r.paid || !r.toil ? n2(r.paid) : (r.toil > 0 ? '+' : '−') + n2(Math.abs(r.toil)) + ' TOIL';
        const note = parts.notes && r.note ? ' – ' + r.note.replace(/\s+/g, ' ') : '';
        if (short) {
          const d = D.ymd(r.sday);
          L.push(d.d + '/' + d.m + ' ' + r.start + '–' + r.end + (r.kind === 'rota' ? '' : ' ' + r.type) + ' ' + hours + (r.part ? ' part' : '') +
            (bits.length ? ' · ' + bits.join(' ') : '') + note);
        } else {
          L.push(r.date + ' ' + r.start + '–' + r.end + (r.part ? ' (part)' : '') + ' ' + r.type + ' ' + hours +
            (bits.length ? ' (' + bits.join(', ') + ')' : '') + note);
        }
      }
      const key = (ts.enh ? 'N night, W weekend, BH bank holiday, ' : '') + 'Add additional, OT overtime';
      if (short) L.push(key + (ts.rows.some(r => r.part) ? '; part: across the month end' : ''));
      else {
        if (ts.rows.some(r => r.part)) L.push('(part): across the month end; this month\'s hours only.');
        L.push('Key: ' + key + '. Hours are decimal.');
      }
    }
    return L.join('\n');
  }

  /* ---- PDF ------------------------------------------------------------------
   * Written directly, with the standard Helvetica fonts (every PDF reader has
   * them), so no fonts are embedded. Widths are Helvetica's, per 1000 units,
   * for characters 32 to 126; they set column widths and right-align numbers. */

  const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
    667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
    333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const HELVB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722,
    667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611,
    389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  // Windows-1252 places for characters outside Latin-1, as standard PDF fonts encode them.
  const WIN = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A, '‹': 0x8B,
    'Œ': 0x8C, 'Ž': 0x8E, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9A,
    '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F, '−': 0x2D };
  const WIDE = { 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0xA3: 556, 0xB7: 278 };

  function winAnsi(s) {
    let out = '';
    for (const ch of String(s)) {
      const c = ch.codePointAt(0);
      if (c >= 32 && c <= 126) out += ch;
      else if (WIN[ch] != null) out += String.fromCharCode(WIN[ch]);
      else if (c >= 0xA0 && c <= 0xFF) out += ch;
      else if (ch === '\n' || ch === '\t') out += ' ';
      else out += '?';
    }
    return out;
  }
  function widthOf(s, bold, size) {
    const tab = bold ? HELVB : HELV;
    let w = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      w += c >= 32 && c <= 126 ? tab[c - 32] : (WIDE[c] || (c >= 0xC0 && c <= 0xDE ? 722 : 556));
    }
    return w * size / 1000;
  }
  const pdfStr = s => '(' + s.replace(/[\\()]/g, m => '\\' + m) + ')';

  function pdf(ts, parts) {
    const rows = rowsFor(ts, parts);
    const W = 842, H = 595, M = 36, SIZE = 8.5, ROW = 13, PAD = 4;
    const pages = [];
    let ops = null, y = 0;
    const newPage = () => { ops = []; pages.push(ops); y = H - M; };
    const textAt = (s, x, yy, bold, size, grey) => {
      ops.push((grey ? '0.35 g ' : '0 g ') + 'BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x.toFixed(2) + ' ' + yy.toFixed(2) + ' Td ' + pdfStr(s) + ' Tj ET');
    };
    const line = (x1, x2, yy, width, grey) => ops.push(grey + ' G ' + width + ' w ' + x1.toFixed(2) + ' ' + yy.toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + yy.toFixed(2) + ' l S');
    const fit = (s, bold, size, max) => {
      if (widthOf(s, bold, size) <= max + 0.01) return s; // allow for rounding
      while (s.length && widthOf(s + '\u0085', bold, size) > max) s = s.slice(0, -1);
      return s + '\u0085';
    };
    newPage();

    const drawTable = table => {
      const cell = v => winAnsi(cellText(v));
      const n = Math.max(...table.map(r => r.cells.length));
      const widths = Array.from({ length: n }, (_, i) => Math.max(18, ...table.map(r => widthOf(cell(r.cells[i]), r.kind !== 'row', SIZE))) + 2 * PAD);
      const avail = W - 2 * M;
      let total = widths.reduce((a, b) => a + b, 0);
      if (total > avail) {
        // Squeeze the widest text column (a note, say) first, then everything evenly.
        const textCols = widths.map((w, i) => i).filter(i => table.some(r => typeof r.cells[i] === 'string' && r.cells[i] && r.kind === 'row'));
        const widest = textCols.sort((a, b) => widths[b] - widths[a])[0];
        if (widest != null) widths[widest] = Math.max(60, widths[widest] - (total - avail));
        total = widths.reduce((a, b) => a + b, 0);
        if (total > avail) for (let i = 0; i < n; i++) widths[i] *= avail / total;
      }
      const head = table.find(r => r.kind === 'head');
      const numCol = Array.from({ length: n }, (_, i) => table.some(r => r.kind === 'row' && isNum(r.cells[i])));
      const drawRow = r => {
        if (y - ROW < M + 14) { newPage(); if (head && r !== head) drawRow(head); }
        const bold = r.kind !== 'row';
        if (r.kind === 'total') line(M, M + widths.reduce((a, b) => a + b, 0), y, 0.8, '0.2');
        let x = M;
        for (let i = 0; i < n; i++) {
          const v = r.cells[i], s = fit(cell(v), bold, SIZE, widths[i] - 2 * PAD);
          const right = isNum(v) || (r.kind === 'head' && numCol[i]);
          const tx = right ? x + widths[i] - PAD - widthOf(s, bold, SIZE) : x + PAD;
          if (s) textAt(s, tx, y - ROW + 4, bold, SIZE, false);
          x += widths[i];
        }
        y -= ROW;
        const right = M + widths.reduce((a, b) => a + b, 0);
        if (r.kind === 'head') line(M, right, y, 0.8, '0.2');
        else if (r.kind === 'row') line(M, right, y, 0.3, '0.8');
      };
      for (const r of table) drawRow(r);
      y -= 6;
    };

    let table = null;
    const flush = () => { if (table) drawTable(table); table = null; };
    for (const r of rows) {
      if (r.kind === 'head' || r.kind === 'row' || r.kind === 'total') { (table || (table = [])).push(r); continue; }
      flush();
      if (y < M + 30) newPage();
      if (r.kind === 'title') { textAt(fit(winAnsi(r.cells[0]), true, 15, W - 2 * M), M, y - 15, true, 15, false); y -= 22; }
      else if (r.kind === 'text') { textAt(fit(winAnsi(r.cells[0]), false, SIZE, W - 2 * M), M, y - SIZE - 2, false, SIZE, true); y -= SIZE + 6; }
      else y -= 6;
    }
    flush();
    // Page numbers, now the count is known.
    pages.forEach((p, i) => {
      const s = winAnsi(ts.month + (ts.name ? ' – ' + ts.name : '') + ' · page ' + (i + 1) + ' of ' + pages.length);
      ops = p;
      textAt(s, W - M - widthOf(s, false, 7.5), M - 14, false, 7.5, true);
    });

    // Assemble: catalogue, page tree, two fonts, information, then each page and its content.
    const objs = [];
    const kids = pages.map((_, i) => (6 + 2 * i) + ' 0 R').join(' ');
    objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[2] = '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>';
    objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    objs[5] = '<< /Title ' + pdfStr(winAnsi('Timesheet ' + ts.month + (ts.name ? ', ' + ts.name : ''))) + ' /Producer (Shift Hours) >>';
    pages.forEach((p, i) => {
      const content = p.join('\n');
      objs[6 + 2 * i] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (7 + 2 * i) + ' 0 R >>';
      objs[7 + 2 * i] = '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream';
    });
    let out = '%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n';
    const offsets = [];
    for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += i + ' 0 obj\n' + objs[i] + '\nendobj\n'; }
    const xref = out.length;
    out += 'xref\n0 ' + objs.length + '\n0000000000 65535 f \n';
    for (let i = 1; i < objs.length; i++) out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    out += 'trailer\n<< /Size ' + objs.length + ' /Root 1 0 R /Info 5 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xFF;
    return bytes;
  }

  /* ---- Calendar file (.ics) -------------------------------------------------
   * Shifts from first to last day (inclusive) for another calendar app. Each
   * shift has a stable UID, so importing again updates rather than duplicates
   * in apps that honour UIDs. Shifts taken as TOIL are left out (not worked). */

  const VTIMEZONE = ['BEGIN:VTIMEZONE', 'TZID:Europe/London',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0100', 'TZNAME:BST', 'DTSTART:19700329T010000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0000', 'TZNAME:GMT', 'DTSTART:19701025T020000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
    'END:VTIMEZONE'];

  function icsText(s) { return String(s).replace(/[\\;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n'); }
  /* Lines longer than 75 octets are folded, as the standard asks. */
  function fold(line) {
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const out = [];
    let cur = '', len = 0;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
      cur += ch; len += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  }

  function ics(state, first, last, opts) {
    opts = opts || {};
    const stamp = min => { const d = D.ymd(D.dayOf(min)), t = min - D.dayOf(min) * D.DAY; return d.y + D.pad(d.m) + D.pad(d.d) + 'T' + D.pad(Math.floor(t / 60)) + D.pad(t % 60) + '00'; };
    const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shift Hours//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:' + icsText(opts.calName || 'Shifts'), 'X-WR-TIMEZONE:Europe/London'].concat(VTIMEZONE);
    let count = 0;
    const slot = {};
    for (const sh of E.shiftsInRange(state, first, last)) {
      if (sh.kind === 'toil-taken') continue;
      const n = slot[sh.day] = (slot[sh.day] || 0) + 1;
      const tpl = sh.templateId ? E.templateById(state, sh.templateId) : null;
      const name = sh.label || (tpl && tpl.name) || 'Shift';
      const kindText = { swap: 'swap', extra: 'extra', 'toil-earned': 'as TOIL' }[sh.kind];
      const rec = state.days[D.isoDate(sh.day)];
      const desc = [E.kind(sh.kind).label].concat(sh.sleep && sh.sleep.length ? ['Sleep-in ' + sh.sleep.map(w => D.fmtTime(w.start) + '–' + D.fmtTime(w.end)).join(', ')] : [])
        .concat(opts.notes && rec && rec.note ? [rec.note] : []);
      L.push('BEGIN:VEVENT',
        'UID:shift-' + D.isoDate(sh.day) + '-' + n + '@shift-hours.app',
        'DTSTAMP:' + now,
        'DTSTART;TZID=Europe/London:' + stamp(sh.start),
        'DTEND;TZID=Europe/London:' + stamp(sh.end),
        fold('SUMMARY:' + icsText(name + (kindText ? ' (' + kindText + ')' : ''))),
        fold('DESCRIPTION:' + icsText(desc.join('\n'))),
        'TRANSP:OPAQUE',
        'END:VEVENT');
      count++;
    }
    L.push('END:VCALENDAR');
    return { text: L.join('\r\n') + '\r\n', count };
  }

  function fileName(ts, ext) {
    return 'timesheet-' + ts.y + '-' + D.pad(ts.m) + (ts.name ? '-' + ts.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '') + '.' + ext;
  }

  const MIME = {
    pdf: 'application/pdf',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ics: 'text/calendar',
  };

  SA.exporter = { crc32, zip, unzip, PARTS, defaultParts, timesheet, rowsFor, xlsx, docx, pdf, printPage, text, ics, fileName, MIME, winAnsi, widthOf, HELV, HELVB };
})(window.SA = window.SA || {});
