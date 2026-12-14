// CERN's 30 April 1993 public-domain statement, from the CERN Document Server. CDS sits behind a proof-of-work bot
// check, so this goes through a real browser. Usage: node cds.mjs <archive>/cern-1993-statement/files
// Playwright from wherever it is installed: PLAYWRIGHT, a path to playwright-core's index.mjs; Chrome from CHROME.
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
import { writeFileSync, mkdirSync } from 'node:fs';
const out = process.argv[2];
const exe = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const b = await chromium.launch({ executablePath: exe, headless: true });
const ctx = await b.newContext({ acceptDownloads: true });
const p = await ctx.newPage();
await p.goto('https://cds.cern.ch/record/1164399?ln=en', { waitUntil: 'domcontentloaded' });
const title = () => p.title().catch(() => 'bot');
for (let i = 0; i < 40 && (await title()).includes('bot'); i++) await p.waitForTimeout(1000);
await p.waitForLoadState('networkidle').catch(() => {});
console.log('title:', await p.title());
const files = [...new Set(await p.$$eval('a', (as) => as.map((a) => a.href).filter((h) => /\/record\/1164399\/files\//.test(h))))];
console.log(files.join('\n'));
const text = await p.$$eval('body', (b) => b[0].innerText.slice(0, 1500));
console.log('---\n' + text);
mkdirSync(out, { recursive: true });
for (const f of files.filter((f) => !/\?/.test(f) || /version/.test(f))) {
  const r = await ctx.request.get(f);
  const name = decodeURIComponent(new URL(f).pathname.split('/').pop());
  const body = await r.body();
  console.log('got', name, r.status(), body.length, r.headers()['content-type']);
  if (r.ok()) writeFileSync(`${out}/${name}`, body);
}
await b.close();
