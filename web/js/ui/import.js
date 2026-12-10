/* Importing: the calendar feed (fetch, compare, apply), calendar and backup
 * files, and restoring a backup. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, I = SA.ical, P = SA.platform, S = SA.store;
  const esc = A.esc;

  A.QUINYX_HELP = 'In the Quinyx app: menu → MyPage → Web Calendar. Turn on "Enabled" and "Scheduled shifts", tap Generate, then Copy link.';

  A.SHEETS.importstart = function () {
    const url = A.state.settings.feedUrl || '';
    return A.sheetHead('Import a calendar') + '<div class="body">' +
      '<p>Bring in your shifts from Quinyx (or any web calendar link) and check them against your calendar.</p>' +
      '<label class="field"><span>Web calendar link</span><input type="text" inputmode="url" autocomplete="off" spellcheck="false" ' +
      'data-ch="set" data-k="feedUrl" value="' + esc(url) + '" placeholder="webcal://app.quinyx.com/webcal/?id=…"></label>' +
      '<p class="small muted">' + A.QUINYX_HELP + ' The link stays on this phone. Anyone with it can see your rota, so keep it private.</p>' +
      '<div class="actions"><button class="btn primary" data-act="sync">Fetch my shifts</button>' +
      '<button class="btn ghost" data-act="open-ics">Open a calendar or backup file</button></div></div>';
  };

  function startImport(text) {
    let events;
    try { events = I.parse(text); } catch (e) { A.message('That file could not be read', e.message); return; }
    if (!events.length) { A.message('Nothing to compare', 'The calendar has no events in it.'); return; }
    A.ui.imp = { events, choices: {} };
    A.ui.sheet = { type: 'import' };
    A.render();
  }
  A.startImport = startImport;

  A.SHEETS.import = function () {
    const imp = A.ui.imp, state = A.state;
    const res = I.reconcile(state, imp.events, state.settings.feedClasses);
    imp.res = res;
    // With no repeating rota, imported shifts are the rota: preselect that.
    if (!state.rota.start) for (const df of res.diffs) if (df.type === 'added' && !imp.choices[D.isoDate(df.day)]) imp.choices[D.isoDate(df.day)] = 'add-rota';
    const added = res.diffs.filter(df => df.type === 'added').length;
    const range = res.from != null && res.to >= res.from ? D.fmtDate(res.from) + ' to ' + D.fmtDate(res.to) : 'no complete days';
    const names = res.names.map(n => '<label class="field inline"><span>' + esc(n.summary || '(no title)') + ' <small>×' + n.count + '</small></span>' +
      '<select data-ch="feed-class" data-name="' + esc(n.summary) + '">' + Object.keys(I.CLASSES).map(k =>
        '<option value="' + k + '"' + (k === n.cls ? ' selected' : '') + '>' + esc(I.CLASSES[k]) + '</option>').join('') + '</select></label>').join('');
    const cards = res.diffs.map(df => {
      const iso = D.isoDate(df.day);
      const mine = df.mine.length ? df.mine.map(A.describe).join('<br>') : 'Nothing';
      const feed = df.imported.length ? df.imported.map(s => A.timesText(s) + ' <span class="muted">' + esc(s.names.join(' + ')) + '</span>').join('<br>')
        : (df.leave ? 'Leave' : 'Nothing');
      const choices = I.choicesFor(df).map(([v, l]) => '<label class="radio"><input type="radio" name="imp-' + iso + '" value="' + v +
        '" data-ch="import-choice" data-iso="' + iso + '"' + (imp.choices[iso] === v ? ' checked' : '') + '><span>' + esc(l) + '</span></label>').join('');
      return '<article class="diff"><h3>' + D.fmtDate(df.day, true) + '</h3><div class="cmp"><div><small>Your calendar</small><div>' + mine +
        '</div></div><div><small>The feed</small><div>' + feed + '</div></div></div><fieldset class="kinds">' + choices + '</fieldset></article>';
    }).join('');
    return A.sheetHead('Calendar feed') + '<div class="body"><p>Compared ' + range + '. ' +
      (res.diffs.length ? '<b>' + res.diffs.length + (res.diffs.length > 1 ? ' days differ' : ' day differs') + '</b> from your calendar.'
        : 'Everything matches your calendar.') + '</p>' +
      (added > 1 ? '<div class="actions"><button class="btn small" data-act="import-all-rota">Mark all ' + added + ' new shifts as rostered</button></div>' : '') + cards +
      '<details><summary>What the feed\'s entries mean</summary>' + names + '</details>' +
      '<p class="small muted">The first and last days of the feed are left out, because they can hold half a shift. Days you skip are asked about again next time.</p>' +
      '<div class="actions">' + (res.diffs.length ? '<button class="btn primary" data-act="import-apply">Apply my choices</button>' : '') +
      '<button class="btn ghost" data-act="close">Close</button></div></div>';
  };

  async function syncFeed() {
    const url = I.feedUrl(A.state.settings.feedUrl);
    if (!url) { A.toast('Paste your web calendar link first.'); return; }
    A.toast('Fetching the calendar…');
    let text;
    try {
      text = await P.fetchText(url);
    } catch (e) {
      if (!P.isApp() && e instanceof TypeError) {
        A.message('The browser blocked it', 'The calendar server does not let web pages read it. This works in the Android app. Here, save the calendar as a file and use "Open a calendar or backup file".');
      } else A.message('Could not fetch the calendar', e.message);
      return;
    }
    A.state.settings.lastSync = new Date().toISOString();
    A.save();
    startImport(text);
  }

  function readFile(input, fn) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const r = new FileReader();
    r.onload = () => fn(String(r.result));
    r.onerror = () => A.message('Could not read the file', String(r.error));
    r.readAsText(file);
  }

  function restoreBackup(text) {
    let next;
    try { next = S.importText(text); } catch (e) { A.message('That is not a backup', e.message); return; }
    A.confirmBox('Restore this backup?', 'Everything on this device will be replaced by the backup.', 'Restore', () => {
      A.undoable('Backup restored', () => { A.state = next; });
    });
  }
  A.restoreBackup = restoreBackup;

  Object.assign(A.CLICK, {
    'import-open': () => A.openSheet({ type: 'importstart' }),
    'sync': () => {
      // Use the link as typed, even if the field hasn't been left yet.
      const input = document.querySelector('input[data-k="feedUrl"]');
      if (input && input.value.trim() !== (A.state.settings.feedUrl || '')) { A.state.settings.feedUrl = input.value.trim(); A.save(); }
      syncFeed();
    },
    'open-ics': () => document.getElementById('ics-file').click(),
    'import-all-rota': () => {
      for (const df of A.ui.imp.res.diffs) if (df.type === 'added') A.ui.imp.choices[D.isoDate(df.day)] = 'add-rota';
      A.renderSheet();
    },
    'import-apply': () => {
      const imp = A.ui.imp;
      const chosen = imp.res.diffs.filter(df => imp.choices[D.isoDate(df.day)]);
      if (!chosen.length) { A.toast('Choose what to do for each day first.'); return; }
      A.undoable('Applied ' + chosen.length + (chosen.length > 1 ? ' changes' : ' change') + ' from the feed', () => {
        for (const df of chosen) I.applyDecision(A.state, df, imp.choices[D.isoDate(df.day)]);
        imp.choices = {};
      });
    },
  });

  Object.assign(A.CHANGE, {
    'feed-class': el => {
      A.state.settings.feedClasses = Object.assign({}, A.state.settings.feedClasses, { [el.dataset.name]: el.value });
      A.save();
      A.renderSheet();
    },
    'import-choice': el => { A.ui.imp.choices[el.dataset.iso] = el.value; },
    // One picker for both: a backup is JSON, a calendar is iCalendar text.
    'ics-file': el => readFile(el, text => (/^\s*\{/.test(text) ? restoreBackup(text) : startImport(text))),
    'backup-file': el => readFile(el, restoreBackup),
  });
})(window.SA = window.SA || {});
