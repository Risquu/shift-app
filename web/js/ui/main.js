/* Start-up: draw the app, move "today" on when it comes back to the front on a
 * new day, check for updates once a day in the Android app (unless switched off), and expose the few
 * hooks the Android shell and the tests use. Loaded last. */
(function (SA) {
  'use strict';
  const A = SA.app, D = SA.dates, P = SA.platform, S = SA.store;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || D.today() === A.today) return;
    const onThisMonth = A.ui.y === A.now.y && A.ui.m === A.now.m;
    A.today = D.today();
    A.now = D.ymd(A.today);
    if (onThisMonth) { A.ui.y = A.now.y; A.ui.m = A.now.m; }
    A.render();
  });

  A.render();

  if (P.isApp() && A.state.settings.autoUpdateCheck !== false && Date.now() - (A.state.settings.lastUpdateCheck || 0) > 864e5) {
    P.checkForUpdate().then(u => {
      A.state.settings.lastUpdateCheck = Date.now();
      A.save();
      if (u.newer) { A.ui.update = u; A.render(); }
    }).catch(() => { /* offline, or no release yet */ });
  }

  SA.ui = {
    back: A.back,
    importText: A.startImport,
    state: () => A.state,
    reload: () => { A.state = S.load(); A.render(); },
  };
})(window.SA = window.SA || {});
