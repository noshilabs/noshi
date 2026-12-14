import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { routerHtml, bundle } from '../src/index.js';

const ENTRY = fileURLToPath(new URL('../router/router.js', import.meta.url));
const script = (html) => /<script type="module">\n([\s\S]*?)\n<\/script>/.exec(html)[1];

test('the bundle is deterministic, small, and has no absolute paths', () => {
  const html = routerHtml();
  assert.equal(routerHtml(), html);
  assert.equal(bundle(ENTRY, 'start'), bundle(ENTRY, 'start'));
  assert.equal(script(html), bundle(ENTRY, 'start').trimEnd());
  // A budget, not a hard rule: at 1 litoshi/vB every KiB of the root costs about 256 litoshis. 30 KiB since
  // ni-protocol's content-type table grew for files by type (2026-12-09).
  assert.ok(Buffer.byteLength(html) < 30 * 1024, `${Buffer.byteLength(html)} bytes`);
  assert.ok(!html.includes('/Users/') && !html.includes(process.cwd()));
  assert.ok(html.includes('data-ni-router'));
  assert.doesNotMatch(script(html), /^\s*(import|export)\b/m);
});

test('the inline module script compiles as a module', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: script(routerHtml()) });
  assert.equal(r.status, 0, String(r.stderr));
});

// Runs the bundle in a bare context with a fake page; returns what it wrote or where it went
async function run(pathname, search, routes) {
  const out = { html: '', replaced: null };
  const fetch = async (url) => {
    const key = url.replace(/\?cb=\d+$/, '');
    if (!(key in routes)) return { ok: false, status: 404 };
    const body = routes[key];
    const bytes = new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
    return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]),
      json: async () => body, text: async () => body, arrayBuffer: async () => bytes.buffer };
  };
  const document = { getElementById: () => null, open() {}, write(h) { out.html += h; }, close() {} };
  const location = { pathname, search, hash: '', replace: (u) => { out.replaced = u; } };
  const ctx = { document, location, fetch, TextEncoder, TextDecoder, URLSearchParams, console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(script(routerHtml()), vm.createContext(ctx));
  await new Promise((r) => setTimeout(r, 50));
  return out;
}

test('the bundle runs: no id, no versions, a pinned version missing, and a file that is not a page', async () => {
  assert.match((await run('/', '', {})).html, /No site here/);
  const root = `${'b'.repeat(64)}i0`;
  const children = `/r/children/${root}/inscriptions`;
  assert.match((await run(`/content/${root}`, '', { [children]: { children: [], more: false } })).html,
    /no versions yet[\s\S]*noshi site publish/);
  const commit = `${'c'.repeat(64)}i0`;
  const routes = {
    [children]: { children: [{ id: commit, height: 7 }], more: false },
    [`/content/${commit}`]: JSON.stringify({ p: 'ni', op: 'commit', tree: { 'index.html': 'i1', 'img/a.gif': 'i2' } }),
  };
  assert.match((await run(`/preview/${root}`, '?v=2', routes)).html, /No such version/);
  assert.match((await run(`/content/${root}`, '?v=0', routes)).html, /Bad version/);
  assert.equal((await run(`/content/${root}`, '?p=img/a.gif', routes)).replaced, `/content/${'c'.repeat(64)}i2`);
  assert.match((await run(`/content/${root}`, '?h=6&p=img/a.gif', routes)).html, /No such version/);
  const missing = (await run(`/content/${root}`, '?p=nope.html', routes)).html;
  assert.match(missing, /404 Not Found[\s\S]*href="\?p=index.html"/);
  const op = JSON.stringify({ p: 'ni', op: 'commit', tree: { 'a.txt': 'i1' } });
  const noIndex = { ...routes, [`/content/${commit}`]: op };
  assert.match((await run(`/content/${root}`, '', noIndex)).html, /Index of \/[\s\S]*a\.txt/);
  assert.match((await run(`/content/${root}`, '', {})).html, /Could not load this site/);
});
