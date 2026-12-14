// The router in a real browser, on the shared Litecoin regtest chain with our ord fork: a site whose root is
// routerHtml() and whose v1 is templates/home, then a v2 with a changed about.html. Run from packages/sites:
//   ../wallet/tools/regtest.sh run node test/router.e2e.mjs
// regtest.sh sets NI_REGTEST_RPC, NI_REGTEST_ORD, NI_REGTEST_RPC_USER and NI_REGTEST_RPC_PASS; they are never
// printed. Without them (as under `npm test`) this exits at once. Others mine on the same chain at any time, so
// nothing here assumes a height: it waits for ord after every block, as the wallet's regtest.e2e.js does.

const { NI_REGTEST_RPC: RPC, NI_REGTEST_ORD: ORD, NI_REGTEST_RPC_USER: USER, NI_REGTEST_RPC_PASS: PASS } =
  process.env;
if (!RPC || !ORD) {
  console.log('router e2e skipped: run it through packages/wallet/tools/regtest.sh run');
  process.exit(0);
}

const { walletFromMnemonic, makeOrd, makeRpc, utxos, createSite, publishVersion, broadcast } =
  await import('../../wallet/src/index.js');
const { routerHtml, loadTemplate } = await import('../src/index.js');
const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');

// A regtest-only wallet (the BIP39 test mnemonic); account 11 is this test's
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const MIN_FUNDS = 50_000_000; // 0.5 LTC
const TIMEOUT = 30_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const wallet = walletFromMnemonic(MNEMONIC, { network: 'regtest', account: 11 });
const ord = makeOrd(ORD);
const rpc = makeRpc(RPC, { user: USER, password: PASS });
const ctx = { wallet, ord, rpc, network: 'regtest', feeRate: 1 };
const miner = wallet.receive(0).address;

async function mine(n = 1) {
  await rpc.generateToAddress(n, miner);
  const height = await rpc.getBlockCount();
  for (let i = 0; i < 240; i++) {
    if ((await ord.blockheight()) >= height) return height;
    await sleep(250);
  }
  throw new Error(`ord did not reach height ${height}`);
}

const results = [];
async function check(name, fn) {
  try {
    results.push([name, 'pass', String((await fn()) ?? '')]);
  } catch (err) {
    results.push([name, 'FAIL', String(err?.message ?? err).split('\n')[0].slice(0, 110)]);
  }
}
function assert(ok, what) {
  if (!ok) throw new Error(what);
}

let browser;
try {
  // --- chain: the root and v1 in one block, then v2
  const funds = (await utxos(ctx)).reduce((sum, u) => sum + u.value, 0);
  if (funds < MIN_FUNDS) await mine(101);

  const site = await createSite(ctx, { html: routerHtml() });
  const files1 = loadTemplate('home');
  const v1 = await publishVersion(ctx, { rootId: site.rootId, root: site.location, head: null,
    funding: [site.plan.commit.change], files: files1, message: 'home v1' });
  await broadcast(ctx, site.hex);
  await broadcast(ctx, v1.hex);
  await mine();
  const root = site.rootId;
  const v1Height = (await ord.inscription(v1.commitId)).height;
  console.log(JSON.stringify({ root, v1: v1.commitId, v1Height, routerBytes: Buffer.byteLength(routerHtml()) }));

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const base = `${ORD.replace(/\/+$/, '')}/content/${root}`;
  const h1 = async () => (await page.waitForSelector('h1', { timeout: TIMEOUT })).innerText();
  const v2Marker = () => page.locator('#v2').count();
  const body = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 80);

  await check('index renders at /content/<root>', async () => {
    await page.goto(base);
    const text = await h1().catch(async () => { throw new Error(`no h1: ${await body()}`); });
    assert(text.includes('Welcome'), `h1 is "${text}"`);
    return text;
  });

  await check('window.ni is injected', async () => {
    const ni = await page.evaluate(() => window.ni && { root: ni.root, commit: ni.commit, path: ni.path });
    assert(ni?.root === root && ni.commit === v1.commitId && ni.path === 'index.html', JSON.stringify(ni));
    return `commit ${ni.commit.slice(0, 8)}…`;
  });

  await check('tiled background /content/<gif> is 200', async () => {
    const gif = v1.ids['img/bg.gif'];
    const res = page.waitForResponse((r) => r.url().endsWith(`/content/${gif}`), { timeout: TIMEOUT });
    await page.goto(base);
    const status = (await res).status();
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundImage);
    assert(status === 200, `status ${status}`);
    assert(bg.includes(gif), `body background is ${bg}`);
    return `status ${status}`;
  });

  await check('about link opens ?p=about.html', async () => {
    await h1();
    await page.click('a:text("About Me")');
    await page.waitForURL(/[?&]p=about\.html/, { timeout: TIMEOUT });
    const text = await h1();
    assert(text === 'About Me', `h1 is "${text}"`);
    return new URL(page.url()).search;
  });

  // --- v2: about.html changes, the rest is reused
  const files2 = { ...files1, 'about.html': { body: new TextDecoder().decode(files1['about.html'].body)
    .replace('<h1>About Me</h1>', '<h1>About Me</h1>\n<p id="v2">Version two!</p>') } };
  const v2 = await publishVersion(ctx, { rootId: root, files: files2, message: 'home v2' });
  await broadcast(ctx, v2.hex);
  await mine();
  console.log(JSON.stringify({ v2: v2.commitId, changed: v2.version.changed }));

  await check('HEAD shows v2', async () => {
    await page.goto(`${base}?p=about.html`);
    await h1();
    assert((await v2Marker()) === 1, 'no #v2');
    const commit = await page.evaluate(() => window.ni.commit);
    assert(commit === v2.commitId, `ni.commit ${commit}`);
  });

  await check('?v=1&p=about.html shows v1', async () => {
    await page.goto(`${base}?v=1&p=about.html`);
    await h1();
    assert((await v2Marker()) === 0, '#v2 is there');
  });

  await check('?v=1 links keep the pin', async () => {
    await page.goto(`${base}?v=1`);
    await h1();
    assert((await page.locator('a[href="?v=1&p=about.html"]').count()) === 1, 'no pinned about link');
  });

  await check(`?h=<v1 height> shows v1`, async () => {
    await page.goto(`${base}?h=${v1Height}&p=about.html`);
    await h1();
    assert((await v2Marker()) === 0, '#v2 is there');
    assert((await page.evaluate(() => window.ni.commit)) === v1.commitId, 'not v1');
    return `h=${v1Height}`;
  });

  await check('/preview/<root> renders', async () => {
    await page.goto(`${ORD.replace(/\/+$/, '')}/preview/${root}`);
    const text = await h1();
    assert(text.includes('Welcome'), `h1 is "${text}"`);
  });

  await check('explorer /inscription/<root> iframe renders', async () => {
    await page.goto(`${ORD.replace(/\/+$/, '')}/inscription/${root}`);
    const frame = page.frameLocator(`iframe[src*="${root}"]`).first();
    const text = await frame.locator('h1').innerText({ timeout: TIMEOUT });
    assert(text.includes('Welcome'), `h1 is "${text}"`);
    const sandbox = await page.locator(`iframe[src*="${root}"]`).first().getAttribute('sandbox');
    return `sandbox="${sandbox}"`;
  });

  await check('missing path shows the 404 page', async () => {
    await page.goto(`${base}?p=missing.html`);
    await page.waitForSelector('.bar:text("404 Not Found")', { timeout: TIMEOUT });
    const text = await body();
    assert(text.includes('404 Not Found'), text);
    assert((await page.locator('a[href="?p=about.html"]').count()) === 1, 'no link to about.html');
  });
} catch (err) {
  results.push(['setup', 'FAIL', String(err?.message ?? err).split('\n')[0].slice(0, 110)]);
} finally {
  await browser?.close();
}

const width = Math.max(...results.map(([name]) => name.length));
console.log(`\n${'check'.padEnd(width)}  result  detail`);
for (const [name, result, detail] of results) console.log(`${name.padEnd(width)}  ${result.padEnd(6)}  ${detail}`);
const failed = results.filter(([, r]) => r !== 'pass').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
