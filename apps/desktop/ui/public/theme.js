// ni-desktop-ui — the look before the first paint: ?theme=platinum|graphite|graphite-dark|classic|auto (and remembered), else the saved choice
// (View → Appearance, Settings), else Graphite. A file, not an inline
// script, so the CSP needs no exception. The app keeps it in sync afterwards (src/app/theme.ts, resolveLook).
(function () {
  var choice = null;
  try {
    var asked = new URLSearchParams(location.search).get('theme');
    if (asked === 'platinum' || asked === 'graphite' || asked === 'graphite-dark' || asked === 'classic' || asked === 'auto') {
      choice = asked;
      try {
        localStorage.setItem('ni.look', asked);
      } catch (e) {}
    }
  } catch (e) {}
  if (!choice) {
    try {
      choice = localStorage.getItem('ni.look');
    } catch (e) {}
  }
  var look = choice === 'platinum' || choice === 'graphite' || choice === 'graphite-dark' || choice === 'classic' ? choice : 'graphite';
  // Graphite, light or dark, is Platinum with a finish (src/app/theme.ts)
  var graphite = look === 'graphite' || look === 'graphite-dark';
  if (graphite) document.documentElement.setAttribute('data-finish', 'graphite');
  if (look === 'graphite-dark') document.documentElement.setAttribute('data-scheme', 'dark');
  document.documentElement.setAttribute('data-look', graphite ? 'platinum' : look);
})();
