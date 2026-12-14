// Renders the desktop for the shareable cut: the wallpaper, the window and the dock (bg.png), one caption per webring
// (cap-*.png) and the end card (end.png), from stage.html. See make-video.sh.
const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
const [html, out] = process.argv.slice(2);
const CAPS = {
  home: ['noshi', 'The browser for The New Internet'],
  demoscene: ['The Demoscene webring', 'Real-time shader demos, each one a site'],
  occult: ['The Occult webring', 'A seal cast from every block, a black mirror, a game'],
  games: ['Games', 'The Studios, Vectors and Arcade webrings, playing in the browser'],
};
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + html); await p.waitForTimeout(500);
await p.screenshot({ path: `${out}/bg.png` });
await p.evaluate(() => { document.getElementById('bg').hidden = true; document.getElementById('cap').hidden = false; });
for (const [k, [a, s]] of Object.entries(CAPS)) {
  await p.evaluate(([a, s]) => { document.getElementById('capText').innerHTML = ''; const t = document.getElementById('capText'); t.append(a); const sm = document.createElement('small'); sm.textContent = s; t.append(sm); }, [a, s]);
  await p.screenshot({ path: `${out}/cap-${k}.png`, omitBackground: true });
}
await p.evaluate(() => { document.getElementById('cap').hidden = true; document.getElementById('end').hidden = false; });
await p.screenshot({ path: `${out}/end.png`, omitBackground: true });
await b.close();
