import { afterEach, expect, it, vi } from 'vitest';
import { createWebLiveBackend } from './weblive';

const root = 'a'.repeat(64) + 'i0';
const ring = 'b'.repeat(64) + 'i0';
const commit = 'c'.repeat(64) + 'i0';
const page = 'c'.repeat(64) + 'i1';

function browser(routes: Record<string, unknown>) {
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async (path: string, opts: RequestInit) => {
    await Promise.resolve();
    opts.signal?.throwIfAborted();
    return Object.hasOwn(routes, path) ? Response.json(routes[path]) : new Response(null, { status: 404 });
  });
  return createWebLiveBackend({ mirrorUrl: '', btcUrl: '', coinsUrl: '', marketUrl: '' });
}
afterEach(() => vi.unstubAllGlobals());

it('turns the mixed mainnet feed into navigable sites, including roots without names', async () => {
  const entry = { kind: 'site', id: commit, site: root, height: 10, time: 1700000000 };
  const app = browser({ '/ni/api/new?limit=30': { items: [
    { kind: 'ring', id: ring, members: 0 },
    { ...entry, names: [] },
    { ...entry, kind: 'version', names: ['demo.ltc'], message: 'update' },
    { kind: 'site', names: [' '] },
  ] } });
  const feed = await app.feed({ limit: 30 });
  expect(feed.map((x) => x.name)).toEqual([root, 'demo.ltc']);
  expect(feed[1]?.note).toBe('update');
});

it('resolves a whole site by root or name concurrently and includes only confirmed ring memberships', async () => {
  const tree = { 'index.html': page, 'about.html': page, 'scene.glsl': commit };
  const app = browser({
    '/ni/api/name/demo.ltc': { registration: { id: page }, set: { site: root } },
    ['/ni/api/site/' + root]: { versions: [{ id: commit }], version: { id: commit, number: 1, tree, rings: [ring, page] } },
    ['/ni/api/site/' + root + '/rings']: { rings: [{ id: ring, member: true }, { id: page, member: false }] },
  });
  const sites = await Promise.all([root, root + '/about.html', 'demo.ltc'].map((input) => app.resolve({ input })));
  for (const site of sites) expect(site).toMatchObject({ kind: 'site', tree, rings: [ring], ids: { root, file: page } });
  expect(sites[1]?.path).toBe('about.html');
});

it('expands member counts to lists and keeps pending requests separate', async () => {
  const app = browser({
    '/ni/api/rings': { rings: [{ id: ring, members: 1, title: 'Demoscene' }] },
    ['/ni/api/ring/' + ring]: { id: ring, members: [{ name: null, site: root }], asking: [{ name: 'demo.ltc', site: page }] },
  });
  const [demos] = await app.webrings();
  expect(demos?.members.map((s) => s.name)).toEqual([root]);
  expect(demos?.requests.map((s) => s.name)).toEqual(['demo.ltc']);
  expect(await app.resolve({ input: ring })).toMatchObject({ kind: 'ring', ids: { ring } });
});

it('resolves a ring on a cold visit and features only directory children', async () => {
  const app = browser({
    '/ni/api/rings': { rings: [{ id: ring, title: 'Arcade' }, { id: page, title: 'Arcade' }] },
    '/r/children/f2189850d768b5f7bd81974652013980274fd739ac36bf493d5d62666cf3b150i0': { ids: [ring] },
    ['/ni/api/ring/' + ring]: { id: ring, title: 'Arcade', members: [], asking: [{ site: root }] },
  });
  expect(await app.resolve({ input: ring })).toMatchObject({ kind: 'ring', ids: { ring } });
  const rings = await app.webrings();
  expect(rings[0]).toMatchObject({ neighborhood: true, members: [{ site: root }], requests: [] });
  expect(rings[1]).toMatchObject({ neighborhood: false, unavailable: true });
});

it('does not offer a taken name or treat an index failure as availability', async () => {
  const app = browser({ '/ni/api/name/demo.ltc': { registration: { id: page }, set: { site: root } } });
  expect(await app.lookupName({ name: 'DEMO.ltc' })).toMatchObject({ state: 'taken', site: root });
  expect(await app.lookupName({ name: 'new.ltc' })).toMatchObject({ state: 'available' });
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
  await expect(app.lookupName({ name: 'demo.ltc' })).rejects.toThrow();
});

it('refreshes once per observed block, with no event loop on same-height polls', async () => {
  const routes = { '/ni/api/status': { height: 100 } };
  const app = browser(routes);
  const onBlock = vi.fn();
  app.subscribe(onBlock);
  await app.status();
  routes['/ni/api/status'].height++;
  await app.status();
  await app.status();
  expect(onBlock).toHaveBeenCalledTimes(1);
  expect(onBlock).toHaveBeenCalledWith(expect.objectContaining({ type: 'block', height: 101 }));
});

it('keeps exact folder contents and rings through edits and failed saves', async () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  const app = browser({});
  const files = [{ path: 'index.html', base64: btoa('ok') }, { path: 'img/a.png', base64: '/w==' }];
  const site = await app.createSite({ title: 'Test', rings: [ring], from: { kind: 'folder', files } });
  const { id } = site;
  expect(site).toMatchObject({ rings: [ring], bytes: 3, files: 2, root: null, source: { kind: 'folder' } });
  expect(await app.readFile({ id, path: 'img/a.png' })).toMatchObject({ text: null, bytes: 1, base64: '/w==' });
  await expect(app.renameFile({ id, from: 'img/a.png', to: 'index.html' })).rejects.toThrow();
  await expect(app.writeFile({ id, path: '../oops', text: 'oops' })).rejects.toThrow();
  await app.writeFile({ id, path: 'index.html', text: 'three' });
  expect(await app.site({ id })).toMatchObject({ bytes: 6, files: 2 });
  await app.renameFile({ id, from: 'img/a.png', to: 'image.png' });
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('quota'); });
  await expect(app.deleteFile({ id, path: 'image.png' })).rejects.toThrow(/storage/);
  expect(await app.readFile({ id, path: 'image.png' })).toMatchObject({ bytes: 1 });
  await expect(app.planPublish({ id })).rejects.toThrow(/desktop/);
});

it('joins directory children by confirmed root, deduplicates and keeps the dock and Surf in sync', async () => {
  const app = browser({
    '/ni/api/rings': { rings: [{ id: ring, title: 'Business' }] },
    '/r/children/f2189850d768b5f7bd81974652013980274fd739ac36bf493d5d62666cf3b150i0': { ids: [ring] },
    ['/ni/api/ring/' + ring]: { id: ring, members: [{ site: page, name: 'demo.ltc' }], asking: [{ site: root }, { site: page }] },
    ['/ni/api/site/' + root]: { versions: [{ id: commit }], version: { id: commit, number: 1, tree: { 'index.html': page }, rings: [ring] } },
    ['/ni/api/site/' + root + '/rings']: { rings: [{ id: ring, member: false }] },
  });
  const [hood] = await app.webrings();
  expect(hood?.members.map((m) => m.site)).toEqual([page, root]);
  expect(hood?.requests).toEqual([]);
  expect(await app.resolve({ input: root })).toMatchObject({ rings: [ring] });
  expect(await app.resolve({ input: 'ring/' + ring + '/next?from=demo.ltc' })).toMatchObject({ kind: 'site', ids: { root } });
  expect(await app.resolve({ input: 'ring/' + ring + '/prev' })).toMatchObject({ kind: 'site', ids: { root } });
  expect(await app.random({ ring, not: ['demo.ltc'] })).toBe(root);
  expect(await app.random({ ring, not: [root, page] })).toBeNull();
});
