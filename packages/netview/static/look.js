// ni-netview — the look before the first paint, as in the app: ?theme=platinum|classic, else Platinum on a Mac and
// Classic elsewhere. A file, not an inline script, so the CSP needs no exception.
(function () {
  var look = null;
  try {
    look = new URLSearchParams(location.search).get('theme');
  } catch (e) {}
  if (look !== 'platinum' && look !== 'classic') {
    look = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'platinum' : 'classic';
  }
  document.documentElement.setAttribute('data-look', look);
})();
