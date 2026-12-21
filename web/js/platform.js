/* What differs between the Android app and a web browser.
 *
 * In the Android app the page talks to the app through window.ShiftBridge:
 *   fetchText(url, id)          fetch a URL natively (no CORS), answer via SA.platform._done(id, ok, text)
 *   saveFile(name, mime, text, id)  open the system "save as" dialogue, then answer 'saved' or
 *                               'cancelled' via SA.platform._done(id, ok, text) (0.4.8 on)
 *   saveBytes(name, mime, b64)  the same for a binary file, given as base64 (0.4.0 on)
 *   printHtml(title, html)      open Android's print dialogue, which can save a PDF (0.4.0 on)
 *   shareTextTo(subject, text, target)            text to any app through the share sheet ('any') (0.4.1 on)
 *   shareFile(name, mime, b64, target, subject)   a file to any app ('any'), or 'open' in one (0.4.1 on)
 *   copyText(text)              put text on the clipboard (0.4.1 on)
 *   shareText(subject, text)    open the system share sheet
 *   downloadUpdate(url, ver)    download an update's APK and open Android's installer
 *   openUrl(url)                open a link in the browser
 *   appVersion()                the installed app's version name
 * In a browser the same calls fall back to fetch, a download link and window.open.
 */
(function (SA) {
  'use strict';

  SA.VERSION = '0.4.8';
  SA.UPDATE_REPO = 'Risquu/shift-app';

  const bridge = () => window.ShiftBridge || null;
  const pending = new Map();
  let nextId = 1;

  function isApp() { return !!bridge(); }

  function fetchText(url) {
    const b = bridge();
    if (b && b.fetchText) {
      return new Promise((resolve, reject) => {
        const id = String(nextId++);
        pending.set(id, { resolve, reject });
        b.fetchText(url, id);
      });
    }
    return fetch(url, { cache: 'no-store' }).then(r => {
      if (!r.ok) throw new Error('The server answered ' + r.status + '.');
      return r.text();
    });
  }

  function _done(id, ok, text) {
    const p = pending.get(String(id));
    if (!p) return;
    pending.delete(String(id));
    if (ok) p.resolve(text); else p.reject(new Error(text || 'The download failed.'));
  }

  /* Resolves to 'saved' or 'cancelled'. A browser doesn't say what became of a
   * download, so there it is always 'saved'. */
  function saveFile(name, mime, text) {
    const b = bridge();
    if (b && b.saveFile) {
      return new Promise((resolve, reject) => {
        const id = String(nextId++);
        pending.set(id, { resolve, reject });
        b.saveFile(name, mime, text, id);
      });
    }
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return Promise.resolve('saved');
  }

  function base64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /* A binary file (an .xlsx, .docx or .pdf) through the same "save as" dialogue. */
  function saveBytes(name, mime, bytes) {
    const b = bridge();
    if (b && b.saveBytes) {
      b.saveBytes(name, mime, base64(bytes));
      return true;
    }
    if (b) return false; // an older Android shell can't save binary files
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  }

  /* Print a page (or save it as a PDF). In the app, Android's print dialogue
   * ('printing'); in a browser, the page opens in a new tab to print from
   * there ('opened'); false from an older Android shell. */
  function printHtml(title, html) {
    const b = bridge();
    if (b && b.printHtml) { b.printHtml(title, html); return 'printing'; }
    if (b) return false;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return 'opened';
  }

  /* Text to any app through the share sheet ('any'); in a browser, the
   * browser's own sharing, or the clipboard. Resolves to 'shared' or 'copied'. */
  function shareTextTo(title, text, target) {
    const b = bridge();
    if (b && b.shareTextTo) { b.shareTextTo(title, text, target || 'any'); return Promise.resolve('shared'); }
    return shareText(title, text);
  }

  /* A file to any app through the share sheet, or opened in an app that reads it
   * ('open', for calendar files). In a browser, the browser's own sharing
   * where it can share files, otherwise the file is downloaded. Resolves to
   * 'shared' or 'saved'. */
  function shareFile(name, mime, bytes, target, title) {
    const b = bridge();
    if (b && b.shareFile) { b.shareFile(name, mime, base64(bytes), target, title || name); return Promise.resolve('shared'); }
    if (typeof File === 'function' && navigator.canShare) {
      const file = new File([bytes], name, { type: mime });
      if (navigator.canShare({ files: [file] })) return navigator.share({ files: [file], title: title || name }).then(() => 'shared');
    }
    saveBytes(name, mime, bytes);
    return Promise.resolve('saved');
  }

  function copyText(text) {
    const b = bridge();
    if (b && b.copyText) { b.copyText(text); return Promise.resolve('copied'); }
    if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => 'copied');
    return Promise.reject(new Error('Copying is not available here.'));
  }

  /* Share text: the Android share sheet in the app, the browser's own share
   * where it has one, otherwise the clipboard. Resolves to 'shared' or 'copied'. */
  function shareText(title, text) {
    const b = bridge();
    if (b && b.shareText) { b.shareText(title, text); return Promise.resolve('shared'); }
    if (navigator.share) return navigator.share({ title, text }).then(() => 'shared');
    if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => 'copied');
    return Promise.reject(new Error('Sharing is not available here.'));
  }

  /* In the app (0.3.1 on), download and install in place; otherwise open the
   * link so the browser downloads it. Returns true when the app is downloading. */
  function downloadUpdate(url, version) {
    const b = bridge();
    if (b && b.downloadUpdate) { b.downloadUpdate(url, String(version || '')); return true; }
    openUrl(url);
    return false;
  }

  function openUrl(url) {
    const b = bridge();
    if (b && b.openUrl) { b.openUrl(url); return; }
    window.open(url, '_blank', 'noopener');
  }

  function appVersion() {
    const b = bridge();
    try { if (b && b.appVersion) return b.appVersion(); } catch (_) { /* older shell */ }
    return SA.VERSION;
  }

  function cmpVersions(a, b) {
    const pa = String(a).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    return 0;
  }

  /* Ask GitHub for the latest release. Returns {latest, newer, url, page, notes}. */
  function checkForUpdate() {
    const api = 'https://api.github.com/repos/' + SA.UPDATE_REPO + '/releases/latest';
    return fetch(api, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' }).then(r => {
      if (r.status === 404) throw new Error('No release has been published yet.');
      if (!r.ok) throw new Error('GitHub answered ' + r.status + '.');
      return r.json();
    }).then(rel => {
      const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
      return {
        latest: String(rel.tag_name || '').replace(/^v/i, ''),
        newer: cmpVersions(rel.tag_name || '0', appVersion()) > 0,
        url: apk ? apk.browser_download_url : rel.html_url,
        page: rel.html_url,
        notes: rel.body || '',
      };
    });
  }

  SA.platform = { isApp, fetchText, _done, saveFile, saveBytes, printHtml, shareText, shareTextTo, shareFile, copyText, downloadUpdate, openUrl, appVersion, cmpVersions, checkForUpdate };
})(window.SA = window.SA || {});
