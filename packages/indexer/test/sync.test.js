// Sync and rules against a fake ord: names, sets, versions and pins, rings, ignored inscriptions, reorgs, rebuilds.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOp } from 'ni-protocol';
import { fakeOrd, ins } from './fake-ord.js';
import { buildChain, START, ALICE } from './fixture.js';
import { makeOrd, openDb, makeSync, makeResolver, makeBrowser, decodeBody } from '../src/index.js';

const c = buildChain();
let fake;
let ord;

async function index(opts = {}) {
  const db = openDb(':memory:');
  const sync = makeSync({ ord, db, chain: 'regtest', start: START, ...opts });
  await sync.run({ once: true, poll: 5 });
  const r = makeResolver({ db, ord });
  return { db, sync, r, b: makeBrowser({ db, ord, resolver: r }) };
}

before(async () => {
  fake = await fakeOrd(c.blocks);
  ord = makeOrd(fake.url, { batch: 3 });
});
after(async () => {
  ord.close();
  await fake.close();
});

test('sync: every block from START, ops stored, counts', async () => {
  const { db, sync } = await index();
  assert.equal(db.tip().height, 5);
  assert.equal(db.hashAt(START - 1), null);
  assert.deepEqual(db.counts(), { ops: 12, names: 3, sites: 1, rings: 1, signs: 0 });
  assert.equal(sync.stats.blocks, 4);
  assert.equal(sync.stats.inscriptions, 23);
  assert.equal(sync.stats.errors, 0);
});

test('names: the first registration wins, case and whitespace included', async () => {
  const { r } = await index();
  for (const q of ['alice.ltc', ' Alice.LTC ']) {
    const n = await r.name(q);
    assert.equal(n.name, 'alice.ltc');
    assert.equal(n.registration.id, c.regA.id);
    assert.equal(n.registration.owner, ALICE);
    assert.equal(n.registration.height, 2);
  }
  assert.equal(await r.name('bob.ltc'), null);
  assert.equal(await r.name('not a name'), null);
});

test('ignored: before START, unbound, wrong type, delegates; a br-encoded op counts', async () => {
  const { r } = await index();
  for (const n of ['early.ltc', 'unbound.ltc', 'wrong.ltc', 'deleg.ltc', 'deleg2.ltc']) {
    assert.equal(await r.name(n), null, n);
  }
  assert.equal((await r.name('zip.ltc')).registration.id, c.zipped.id);
  assert.equal(decodeBody(Buffer.from('x'), 'deflate'), null);
  assert.equal(decodeBody(Buffer.from('not brotli'), 'br'), null);
});

test('content encodings: the cases in ni-protocol\'s vectors', () => {
  const { encodings } = JSON.parse(readFileSync(new URL('../../protocol/test/vectors.json', import.meta.url), 'utf8'));
  for (const c of encodings.cases) {
    const bytes = decodeBody(Buffer.from(c.bodyHex, 'hex'), c.encoding ?? undefined);
    assert.deepEqual(bytes && parseOp(new Uint8Array(bytes), 'application/json'), c.expected, c.description);
  }
});

test('set: the newest child of the winning registration; a loser\'s set and an orphan set are ignored', async () => {
  const { r, db } = await index({ stop: 3 });
  assert.equal((await r.name('alice.ltc')).set.id, c.setA1.id);
  db.close();
  const full = await index();
  const n = await full.r.name('alice.ltc');
  assert.deepEqual(n.set, { id: c.setA2.id, number: 20, height: 5, site: c.root.id, records: { ltc: ALICE } });
});

test('versions and pins: commits only, i<n> refs resolved', async () => {
  const { r } = await index();
  const s = await r.site(c.root.id);
  assert.deepEqual(s.versions, [
    { id: c.commit1.id, number: 1, height: 3, message: 'first' },
    { id: c.commit2.id, number: 2, height: 5, message: 'second' },
  ]);
  assert.equal(s.owner, ALICE);
  assert.deepEqual(s.version.tree, { 'about.html': c.v2About.id, 'index.html': c.v1Index.id, 'z.txt': c.v2Zip.id });
  assert.deepEqual(s.version.rings, [c.ring.id]);
  assert.equal(s.version.parent, c.commit1.id);
  const v1 = await r.site(c.root.id, { v: 1 });
  assert.deepEqual(v1.version.tree, { 'about.html': c.v1About.id, 'index.html': c.v1Index.id });
  assert.equal((await r.site(c.root.id, { h: 4 })).version.id, c.commit1.id);
  assert.equal((await r.site(c.root.id, { h: 5 })).version.id, c.commit2.id);
  assert.deepEqual(await r.site(c.root.id, { h: 2 }), { error: 'no such version' });
  assert.deepEqual(await r.site(c.root.id, { v: 3 }), { error: 'no such version' });
  assert.equal(await r.site(c.regA.id), null);

  const site = c.root.id;
  assert.deepEqual(r.file('alice.ltc', {}, ''), { id: c.v1Index.id, site, immutable: false });
  assert.deepEqual(r.file('alice.ltc', { v: 1 }, 'about.html'), { id: c.v1About.id, site, immutable: false });
  assert.deepEqual(r.file(c.root.id, { v: 1 }, 'about.html'), { id: c.v1About.id, site, immutable: true });
  assert.deepEqual(r.file(c.root.id, { h: 99 }, 'about.html'), { id: c.v2About.id, site, immutable: false });
  assert.equal(r.file('alice.ltc', {}, 'missing.html'), null);
  assert.equal(r.file('alice.ltc', {}, '../x'), null);
});

test('rings: the newest ring child replaces title and members; updates are not rings', async () => {
  const { b } = await index();
  const ring = await b.ring(c.ring.id);
  assert.equal(ring.title, 'Ring 2');
  assert.deepEqual(ring.members, [{ site: c.root.id, name: 'alice.ltc', title: null }]);
  assert.deepEqual(ring.asking, []);
  assert.equal(ring.update.id, c.ringUpdate.id);
  assert.equal(ring.owner, ALICE);
  assert.deepEqual(ring.sites, [
    { member: 'alice.ltc', site: c.root.id, listed: true },
    { member: 'nobody.ltc', site: null, listed: false },
  ]);
  assert.equal((await b.ring(String(ring.number))).id, c.ring.id);
  assert.equal(await b.ring(c.ringUpdate.id), null);
  assert.equal(await b.ring(c.regA.id), null);
});

test('owner: names, sites and rings held by an address', async () => {
  const { r } = await index();
  assert.deepEqual(await r.owner(ALICE), { address: ALICE, indexed: true, names: [
    { name: 'alice.ltc', id: c.regA.id }, { name: 'zip.ltc', id: c.zipped.id }], sites: [c.root.id],
  rings: [c.ring.id] });
});

test('rebuild from scratch gives the same stateHash', async () => {
  const a = await index();
  const b = await index();
  assert.equal(a.db.stateHash(), b.db.stateHash());
  assert.match(a.db.stateHash(), /^[0-9a-f]{64}$/);
  assert.notEqual(a.db.stateHash(4), a.db.stateHash());
});

test('a mismatched index refuses to continue', async () => {
  const { db } = await index();
  assert.throws(() => makeSync({ ord, db, chain: 'regtest', start: 0 }), /--rebuild/);
  assert.throws(() => makeSync({ ord, db, chain: 'testnet', start: START }), /--rebuild/);
});

test('reorg: block 4 and 5 replaced, the state follows the new chain', async () => {
  const f = await fakeOrd(c.blocks);
  const o = makeOrd(f.url);
  try {
    const db = openDb(':memory:');
    const sync = makeSync({ ord: o, db, chain: 'regtest', start: START });
    await sync.run({ once: true, poll: 5 });
    const r = makeResolver({ db, ord: o });
    const b = makeBrowser({ db, ord: o, resolver: r });
    assert.equal((await r.site(c.root.id)).version.id, c.commit2.id);

    // new block 4: bob registers; new block 5: alice's set moves elsewhere; then a 6th block on top
    const bob = ins({ op: { p: 'ni', op: 'name', name: 'bob.ltc' } });
    const setB = ins({ parents: [c.regA.id], op: { p: 'ni', op: 'set', site: bob.id } });
    f.reorg(4, [[bob], [setB], []]);
    await sync.run({ once: true, poll: 5 });
    assert.equal(sync.stats.reorgs, 1);
    assert.equal(db.tip().height, 6);
    assert.equal((await r.name('bob.ltc')).registration.id, bob.id);
    assert.equal((await r.name('alice.ltc')).set.id, setB.id);
    assert.equal((await r.site(c.root.id)).version.id, c.commit1.id);
    assert.equal(await b.ring(c.ring.id).then((x) => x.title), 'Ring');
    // what is kept beside the ops follows: HEAD is version 1 again, which lists no ring
    assert.deepEqual(db.head(c.root.id), { site: c.root.id, id: c.commit1.id, height: 3, pos: 0, versions: 1,
      file: c.v1Index.id });
    assert.deepEqual(db.ringSites(c.ring.id), []);

    // a same-height reorg of the tip only
    const carol = ins({ op: { p: 'ni', op: 'name', name: 'carol.ltc' } });
    f.reorg(6, [[carol]]);
    await sync.run({ once: true, poll: 5 });
    assert.equal(sync.stats.reorgs, 2);
    assert.equal((await r.name('carol.ltc')).registration.height, 6);

    const fresh = openDb(':memory:');
    await makeSync({ ord: o, db: fresh, chain: 'regtest', start: START }).run({ once: true });
    assert.equal(db.stateHash(), fresh.stateHash());
  } finally {
    o.close();
    await f.close();
  }
});
