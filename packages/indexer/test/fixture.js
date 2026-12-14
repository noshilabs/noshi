// One small chain that exercises every rule; the sync, rule and HTTP tests all index it from START.

import zlib from 'node:zlib';
import { ins, txid } from './fake-ord.js';

export const START = 2;
export const ALICE = 'rltc1qalice';
const name = (n, extra = {}) => ins({ op: { p: 'ni', op: 'name', name: n }, ...extra });

export function buildChain() {
  const early = name('early.ltc'); // block 1, below START
  const regA = name('alice.ltc', { address: ALICE });
  const regLoser = name(' ALICE.ltc ');
  const root = ins({ body: '<!doctype html><title>router</title>', address: ALICE });
  const unbound = name('unbound.ltc', { charms: ['unbound'] });
  const wrongType = ins({ body: JSON.stringify({ p: 'ni', op: 'name', name: 'wrong.ltc' }), contentType: 'text/html' });
  // a delegate of another type (ord says so in effective_content_type) and one of the same type (only /r/inscription)
  const htmlOp = ins({ body: JSON.stringify({ p: 'ni', op: 'name', name: 'deleg.ltc' }), contentType: 'text/html' });
  const delegated = ins({ contentType: 'application/json', delegate: htmlOp.id });
  const jsonOp = name('deleg2.ltc', { charms: ['unbound'] });
  const delegated2 = ins({ body: '{}', contentType: 'application/json', delegate: jsonOp.id });
  const zipped = ins({ body: zlib.brotliCompressSync(JSON.stringify({ p: 'ni', op: 'name', name: 'zip.ltc' })),
    contentType: 'text/plain;charset=utf-8', encoding: 'br', address: ALICE });

  const t1 = txid();
  const commit1 = ins({ tx: t1, index: 0, parents: [root.id], op: { p: 'ni', op: 'commit', message: 'first',
    tree: { 'index.html': 'i1', 'about.html': 'i2' } } });
  const v1Index = ins({ tx: t1, index: 1, body: '<a href="about.html">about</a>' });
  const v1About = ins({ tx: t1, index: 2, body: '<p>version one</p>' });
  const setA1 = ins({ parents: [regA.id], op: { p: 'ni', op: 'set', site: root.id } });
  const ring = ins({ op: { p: 'ni', op: 'ring', title: 'Ring', members: ['alice.ltc'] }, address: ALICE });

  const kid = name('kid.ltc', { parents: [root.id] }); // a root's child that is an op but not a commit

  const t2 = txid();
  const zipFile = zlib.brotliCompressSync('compressed text '.repeat(20));
  const commit2 = ins({ tx: t2, index: 0, parents: [root.id], op: { p: 'ni', op: 'commit', message: 'second',
    parent: commit1.id, rings: [ring.id], tree: { 'index.html': v1Index.id, 'about.html': 'i1', 'z.txt': 'i2' } } });
  const v2About = ins({ tx: t2, index: 1, body: '<p>version two</p>' });
  const v2Zip = ins({ tx: t2, index: 2, body: zipFile, contentType: 'text/plain', encoding: 'br' });
  const setA2 = ins({ parents: [regA.id], op: { p: 'ni', op: 'set', site: root.id, records: { ltc: ALICE } } });
  const setLoser = ins({ parents: [regLoser.id], op: { p: 'ni', op: 'set', site: htmlOp.id } });
  const setOrphan = ins({ op: { p: 'ni', op: 'set', site: htmlOp.id } });
  const ringUpdate = ins({ parents: [ring.id], op: { p: 'ni', op: 'ring', title: 'Ring 2',
    members: ['ALICE.ltc', 'nobody.ltc'] } });

  const blocks = [
    [],
    [early],
    [regA, regLoser, root, unbound, wrongType, htmlOp, delegated, jsonOp, delegated2, zipped],
    [commit1, v1Index, v1About, setA1, ring],
    [kid],
    [commit2, v2About, v2Zip, setA2, setLoser, setOrphan, ringUpdate],
  ];
  return { blocks, early, regA, regLoser, root, zipped, commit1, v1Index, v1About, setA1, ring, kid, commit2, v2About,
    v2Zip, zipFile, setA2, ringUpdate };
}
