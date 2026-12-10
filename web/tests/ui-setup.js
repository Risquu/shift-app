/* Runs before the app: start with no saved data, and collect script errors. */
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
for (const k of Object.keys(localStorage)) if (k.startsWith('shift-hours')) localStorage.removeItem(k);
