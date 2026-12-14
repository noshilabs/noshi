// Draws explainer.html frame by frame (render(t), 30 a second) into JPEGs, for make-video.sh to join.
//   node explainer.mjs <explainer.html> <out folder>
const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
const [html, out] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + html); await p.evaluate(() => document.fonts.ready);
const frames = Math.round(await p.evaluate(() => window.DURATION) * 30);
for (let i = 0; i < frames; i++) {
  await p.evaluate((t) => render(t), i / 30);
  await p.screenshot({ path: `${out}/e${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
}
console.log(`explainer: ${frames} frames`);
await b.close();
