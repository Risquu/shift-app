/* The TOIL log: balance, history and entries added by hand. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, E = SA.engine;
  const esc = A.esc, hrs = A.hrs;

  A.VIEWS.toil = function () {
    const entries = E.toilEntries(A.state);
    const balance = entries.reduce((a, e) => a + e.minutes, 0);
    const list = entries.slice().reverse().map(e => '<div class="toilrow"><span class="amt ' + (e.minutes >= 0 ? 'plus' : 'minus') + '">' +
      (e.minutes >= 0 ? '+' : '−') + hrs(Math.abs(e.minutes)) + '</span><div class="grow"><div>' + D.fmtDate(e.day, true) + '</div>' +
      '<small>' + esc(e.label || (e.source === 'shift' ? E.kind(e.kind).label : (e.minutes >= 0 ? 'Earned' : 'Taken'))) +
      (e.source === 'shift' ? ' · from the calendar' : '') + '</small></div>' +
      (e.source === 'manual' ? '<button class="btn small ghost" data-act="toil-del" data-i="' + e.index + '">Delete</button>'
        : '<button class="btn small ghost" data-act="day" data-d="' + e.day + '">Open</button>') + '</div>').join('');
    return A.topbar('TOIL') + '<main><section class="card"><h2>Balance</h2><p><span class="big">' + hrs(balance) + '</span> hours</p>' +
      '<p class="small muted">Time banked from the calendar (extra time marked as TOIL, shifts taken as TOIL) and entries added here, such as study at home.</p></section>' +
      '<section class="card"><h2>Add an entry</h2><form data-form="toil-add">' +
      '<div class="two"><label class="field"><span>Date</span><input type="date" name="date" required value="' + D.isoDate(A.today) + '"></label>' +
      '<label class="field"><span>Hours</span><input type="number" name="hours" required min="0.25" step="0.25" inputmode="decimal" placeholder="1.5"></label></div>' +
      '<fieldset><legend>Type</legend><label class="radio"><input type="radio" name="type" value="earned" checked><span>Earned</span></label>' +
      '<label class="radio"><input type="radio" name="type" value="taken"><span>Taken</span></label></fieldset>' +
      '<label class="field"><span>Note</span><input name="note" placeholder="For example: stayed late"></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Add</button></div></form></section>' +
      '<section class="card"><h2>History</h2>' + (list || '<p class="muted">Nothing yet.</p>') + '</section></main>';
  };

  A.CLICK['toil-del'] = el => A.undoable('TOIL entry deleted', () => { A.state.toil.splice(A.idx(el), 1); });

  A.FORMS['toil-add'] = (f, form) => {
    const minutes = Math.round(Number(f.get('hours')) * 60);
    if (!(minutes > 0)) { A.toast('Enter the hours.'); return; }
    const entry = { date: f.get('date'), minutes, type: f.get('type'), note: (f.get('note') || '').trim() };
    form.reset();
    A.undoable('TOIL entry added', () => { A.state.toil.push(entry); });
  };
})(window.SA = window.SA || {});
