// Writes the launch rings: node tools/build.mjs (from rings/, or anywhere)
//
//   <slug>/index.html     the ring's home page, its {{ring}} and {{kit:…}} tokens still in it (tools/fill.mjs)
//   <slug>/ring.json      the exact bytes that open the ring: a `ring` op, built and read back by ni-protocol
//   <slug>/manifest.json  everything this ring inscribes, in order, with sizes and the commands
//   neighborhoods.html    the directory page, whose children the rings are
//   manifest.json         all of it: files, sizes, content types, the order, totals and the fee formula
//
// Sizes of what is inscribed later (a commit naming the ring, a member list naming the home) are exact for ids of
// ID_LENGTH characters. Transaction sizes come from ni-wallet's planInscribe, which lays out commits and reveals as
// ni-core does, run here offline on made-up coins: nothing is signed with a real key, sent, or asked of a server.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { RINGS, KIT, KINDS, DIR, KIT_DIR, ID_LENGTH, template, tokens, filledSize, size, fill } from './lib.mjs';
import { directory } from './directory.mjs';

const P = await import(new URL('../../../protocol/src/index.js', import.meta.url));
const W = await import(new URL('../../../wallet/src/index.js', import.meta.url));
const ROUTER = readFileSync(new URL('../../../../crates/ni-core/assets/router.html', import.meta.url));

const HTML = 'text/html;charset=utf-8';
const JSON_TYPE = 'application/json';
const BUDGET = 8 * 1024;
const MESSAGE = 'Ring home';
const utf8 = (s) => new TextEncoder().encode(s);
const id = (n) => n.toString(16).padStart(64, '0') + 'i0';
const PLACE = id(0);

// ---------------------------------------------------------------- checks on a page

function check(name, html) {
  const bad = [
    [/\s(?:src|srcset|poster|data)\s*=\s*["']?\s*(?:https?:)?\/\//i, 'loads something from another host'],
    [/url\(\s*["']?\s*(?:https?:)?\/\//i, 'a stylesheet url() to another host'],
    [/@import/i, 'an @import'],
    [/<script[^>]+src=/i, 'a script file'],
    [/<iframe|<object|<embed/i, 'an embedded page'],
    [/<link(?![^>]*rel="icon"[^>]*href="data:,")/i, 'a <link> other than the empty icon'],
  ].filter(([re]) => re.test(html)).map(([, why]) => `${name}: ${why}`);
  for (const t of tokens(html)) {
    if (t !== 'ring' && !KIT.includes(t.slice(4))) bad.push(`${name}: unknown token {{${t}}}`);
  }
  if (bad.length) throw new Error(bad.join('\n'));
}

// ---------------------------------------------------------------- transaction sizes, offline

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = W.walletFromMnemonic(TEST_PHRASE, { network: 'mainnet' });
const address = wallet.receive(0).address;
const held = (n) => ({ id: id(n), txid: id(n).slice(0, 64), vout: 0, value: W.DEFAULT_POSTAGE, address });
/** One commit and reveal: their vsizes, and how many outputs keep postage. */
function plan({ parents = [], outputs }) {
  const p = W.planInscribe({
    network: 'mainnet', feeRate: 1, parents, recoveryPubkey: wallet.recoveryPubkey,
    funding: { utxos: [{ txid: 'f'.repeat(64), vout: 0, value: 10 ** 8, address }], changeAddress: wallet.change(0).address },
    outputs: outputs.map((inscriptions) => ({ address, inscriptions })),
  });
  return { commit: p.commit.vsize, reveal: p.reveal.vsize, vbytes: p.commit.vsize + p.reveal.vsize, outputs: outputs.length };
}
const sum = (plans) => plans.reduce((t, p) => ({ vbytes: t.vbytes + p.vbytes, outputs: t.outputs + p.outputs, txs: t.txs + 2 }),
  { vbytes: 0, outputs: 0, txs: 0 });
const op = (o) => { const e = P.encodeOp(o); return { contentType: e.contentType, metaprotocol: e.metaprotocol, body: e.body }; };

// ---------------------------------------------------------------- the files

const kit = KIT.map((file) => {
  const body = readFileSync(KIT_DIR + file);
  return { file, path: `../${file}`, contentType: 'image/svg+xml', bytes: body.length, body };
});
const dirHtml = directory(KINDS, RINGS);
check('neighborhoods.html', dirHtml);
if (dirHtml.includes('{{')) throw new Error('the directory carries a token');
writeFileSync(DIR + 'neighborhoods.html', dirHtml);
const dirParent = held(1);

const rings = RINGS.map((r) => {
  // what opens the ring: a ring op with no members yet, read back the way every indexer reads it
  const opened = op(P.ringOp({ title: r.title, members: [] }));
  const parsed = P.parseOp(opened.body, opened.contentType);
  if (parsed?.op !== 'ring' || parsed.title !== r.title || parsed.members.length) throw new Error(`${r.slug}: the ring op doesn't read back`);
  const text = new TextDecoder().decode(opened.body);

  const html = template(r);
  check(`${r.slug}/index.html`, html);
  if (!tokens(html).includes('ring')) throw new Error(`${r.slug}: the page never names its ring`);
  const filled = filledSize(html);
  const page = utf8(fill(html, { ring: PLACE, kit: Object.fromEntries(KIT.map((f) => [f, PLACE])) }));

  // the home site: its root (the router, with what it says of the site) and its first version, listing the ring
  const about = { description: r.line, title: `${r.title} webring`, type: 'site' };
  const metadata = W.aboutMetadata(about);
  const commit = op(P.commitOp({ tree: { 'index.html': 'i1' }, message: MESSAGE, rings: [PLACE] }));
  // the keeper's first update: the home is the ring's first member
  const member = op(P.ringOp({ title: r.title, members: [PLACE] }));

  mkdirSync(DIR + r.slug, { recursive: true });
  writeFileSync(DIR + r.slug + '/ring.json', opened.body);   // exactly the body: no newline after it
  writeFileSync(DIR + r.slug + '/index.html', html);

  const ringParent = held(2), rootParent = held(3);
  const plans = {
    open: plan({ parents: [dirParent], outputs: [[{ ...opened, parents: [dirParent.id] }]] }),
    root: plan({ outputs: [[{ contentType: HTML, body: ROUTER, metadata }]] }),
    version: plan({ parents: [rootParent], outputs: [[{ ...commit, parents: [rootParent.id] }, { contentType: HTML, body: page }]] }),
    member: plan({ parents: [ringParent], outputs: [[{ ...member, parents: [ringParent.id] }]] }),
  };
  const desc = r.line.replace(/"/g, '\\"');
  const manifest = {
    n: r.n, slug: r.slug, title: r.title, kind: r.kind, membership: r.open ? 'open' : 'closed', day1: r.day1,
    description: r.line, about: r.about, echo: r.echo, sources: r.src.map(([label, url]) => ({ label, url })), keywords: r.keywords,
    inscriptions: [
      { step: 'open', what: 'the ring: a ring op with no members, a child of the directory', file: `${r.slug}/ring.json`,
        contentType: opened.contentType, metaprotocol: opened.metaprotocol, parent: 'directory', bytes: opened.body.length, body: text,
        // `noshi ring create` with no --member inscribes these exact bytes (ni-core's ring_op, as ni-protocol builds it)
        command: `noshi ring create "${r.title}" --parent <directory> --dry-run` },
      { step: 'root', what: 'the home site\'s root: noshi\'s router page, with the site\'s Dublin Core metadata', file: 'crates/ni-core/assets/router.html',
        contentType: HTML, bytes: ROUTER.length, metadata: about, metadataBytes: metadata.length,
        command: `noshi site publish out/${r.slug} --ring <ring> -m "${MESSAGE}" --description "${desc}" --dry-run` },
      { step: 'commit', what: 'the home\'s first version: a commit op, child of the root, listing the ring', contentType: commit.contentType,
        metaprotocol: commit.metaprotocol, parent: 'root', bytes: commit.body.length,
        op: { p: 'ni', op: 'commit', tree: { 'index.html': 'i1' }, message: MESSAGE, rings: ['<ring>'] }, command: '(the same publish)' },
      { step: 'page', what: 'the home page, inscription 1 of the version\'s reveal', file: `${r.slug}/index.html`, filled: `out/${r.slug}/index.html`,
        contentType: HTML, bytes: filled, templateBytes: size(html), tokens: tokens(html), command: '(the same publish)' },
      { step: 'member', what: 'the keeper\'s first update: a ring op, child of the ring, naming the home as its first member',
        contentType: member.contentType, metaprotocol: member.metaprotocol, parent: 'ring', bytes: member.body.length,
        op: { p: 'ni', op: 'ring', title: r.title, members: ['<home root>'] },
        // the home lists the ring, so it is asking to join; keep adds it (and any other site asking by then)
        command: 'noshi ring keep <ring> --dry-run' },
    ],
    plans,
  };
  manifest.bytes = manifest.inscriptions.reduce((n, i) => n + i.bytes + (i.metadataBytes ?? 0), 0);
  writeFileSync(DIR + r.slug + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  if (filled > BUDGET) console.warn(`${r.slug}: ${filled} bytes filled, over the ${BUDGET}-byte budget`);
  return { manifest, plans, opened, member };
});

// ---------------------------------------------------------------- the order, totals and fee

const kitPlan = plan({ outputs: [kit.map((k) => ({ contentType: k.contentType, body: k.body }))] });
const dirPlan = plan({ outputs: [[{ contentType: HTML, body: utf8(dirHtml) }]] });
const batch = (list) => plan({ parents: [dirParent], outputs: list.map((x) => [{ ...x.opened, parents: [dirParent.id] }]) });
// `noshi ring keep` with many rings: every ring spent and back, each update a child of its own ring, all in one output
const keepBatch = (list) => {
  const parents = list.map((_, i) => held(100 + i));
  return plan({ parents, outputs: [list.map((x, i) => ({ ...x.member, parents: [parents[i].id] }))] });
};
const kitBytes = kit.reduce((n, k) => n + k.bytes, 0);

function totals(list, { withKit }) {
  const each = (step) => list.map((x) => x.plans[step]);
  const homes = sum([...each('root'), ...each('version')]);
  const members = sum(each('member'));
  const one = batch(list);
  const separate = sum(each('open'));
  const bytes = list.reduce((n, x) => n + x.manifest.bytes, 0) + size(dirHtml) + (withKit ? kitBytes : 0);
  const base = sum([dirPlan, ...(withKit ? [kitPlan] : [])]);
  const add = (...parts) => parts.reduce((t, p) => ({ vbytes: t.vbytes + p.vbytes, outputs: t.outputs + p.outputs, txs: t.txs + (p.txs ?? 2) }), { vbytes: 0, outputs: 0, txs: 0 });
  return {
    rings: list.length,
    inscriptions: list.length * 5 + 1 + (withKit ? kit.length : 0),
    bytes,
    routerBytes: list.length * ROUTER.length,
    ringsInOneBatch: add(base, one, homes, keepBatch(list)),
    ringsOneByOne: add(base, separate, homes, members),
  };
}

const steps = [
  { step: 0, what: 'The launch kit\'s pictures the homes show, by inscription id (skip any the kit has inscribed already, and write its id in ids.json)',
    files: kit.map(({ file, path, contentType, bytes }) => ({ file, path, contentType, bytes })),
    command: `noshi inscribe ${KIT.map((f) => '../' + f).join(' ')} --dry-run`, plan: kitPlan },
  { step: 1, what: 'The directory: the neighborhoods page, parent of every ring', files: [{ file: 'neighborhoods.html', contentType: HTML, bytes: size(dirHtml) }],
    command: 'noshi inscribe neighborhoods.html --dry-run', plan: dirPlan },
  { step: 2, what: 'The 30 rings, children of the directory: in one reveal (each ring in an output of its own), or one by one, a block apart (each spends the directory)',
    files: rings.map(({ manifest: m }) => ({ file: m.inscriptions[0].file, contentType: JSON_TYPE, metaprotocol: 'ni', bytes: m.inscriptions[0].bytes })),
    command: 'noshi ring create --from manifest.json --parent <directory> --dry-run',
    orOneByOne: 'noshi ring create "<title>" --parent <directory> --dry-run   (each ring, in order, waiting for a block between)',
    plan: batch(rings), planOneByOne: sum(rings.map((x) => x.plans.open)) },
  { step: 3, what: 'Fill each home with its ring\'s id and the kit\'s ids (offline)', command: 'node tools/fill.mjs ids.json' },
  { step: 4, what: 'The 30 homes: each a site (root and first version) listing its ring', command: 'noshi site publish out/<slug> --ring <ring> -m "Ring home" --description "<line>" --dry-run',
    plan: sum(rings.flatMap((x) => [x.plans.root, x.plans.version])) },
  { step: 5, what: 'Each ring\'s first member list: its home, which lists the ring and so is asking to join. Every ring in one reveal (each update a child of its own ring), or one by one',
    command: 'noshi ring keep <ring> <ring> … --dry-run   (all 30 ids)',
    orOneByOne: 'noshi ring keep <ring> --dry-run   (each ring)',
    plan: keepBatch(rings), planOneByOne: sum(rings.map((x) => x.plans.member)) },
  { step: 6, what: 'Pin the directory\'s id in the release so the app features the rings: the one line `pub const MAINNET_DIRECTORY: &str = "";` in crates/ni-core/src/browse.rs' },
];

const day1 = rings.filter((x) => x.manifest.day1);
const manifest = {
  what: 'noshi\'s 30 launch webrings: what each inscribes, in order, with sizes. Made by tools/build.mjs; nothing here is inscribed yet.',
  made: new Date().toISOString().slice(0, 10),
  protocol: 'NI protocol v0 (docs/PROTOCOL.md): ring ops, commits, the directory (docs/APP.md, Featured neighborhoods)',
  ids: { length: ID_LENGTH, note: 'Every {{ring}} and {{kit:…}} token, and every <ring>/<home root> in an op, becomes an inscription id: 64 hex digits, i, and its index in the reveal. Sizes assume an index under 10; add a byte per id for i10 and up.' },
  budget: { page: BUDGET, note: 'Each home is under 8 KB once filled; the router root is noshi\'s own and the same for every site.' },
  kit: steps[0].files,
  directory: steps[1].files[0],
  rings: rings.map(({ manifest: m }) => ({
    n: m.n, slug: m.slug, title: m.title, kind: m.kind, membership: m.membership, day1: m.day1, description: m.description,
    files: m.inscriptions.map(({ step, file, contentType, metaprotocol, parent, bytes, metadataBytes }) => ({ step, file, contentType, metaprotocol, parent, bytes, metadataBytes })),
    bytes: m.bytes, manifest: `${m.slug}/manifest.json`,
  })),
  order: steps,
  totals: { all: totals(rings, { withKit: true }), day1: { slugs: day1.map((x) => x.manifest.slug), ...totals(day1, { withKit: true }) } },
  fee: {
    formula: 'fee in litoshis = the sum, over every transaction, of ceil(vsize x rate); about vbytes x rate. Postage: outputs x postage, which stays with the inscriptions in the wallet. Cost = fee + postage.',
    rate: 'an input: litoshis per vbyte, as noshi --fee-rate takes it (nothing here assumes one)',
    postage: W.DEFAULT_POSTAGE,
    note: 'vbytes are from ni-wallet\'s planInscribe with one funding coin per commit, as a plan that chains its change has; noshi --dry-run gives the real figure for the coins it picks.',
  },
};
writeFileSync(DIR + 'manifest.json', JSON.stringify(manifest, null, 2) + '\n');

const t = manifest.totals.all;
console.log(`30 rings: ${t.inscriptions} inscriptions, ${t.bytes.toLocaleString('en-US')} bytes (${t.routerBytes.toLocaleString('en-US')} of them the 30 routers)`);
console.log(`  rings in one batch: ${t.ringsInOneBatch.vbytes.toLocaleString('en-US')} vB in ${t.ringsInOneBatch.txs} transactions, ${t.ringsInOneBatch.outputs} outputs with postage`);
console.log(`  rings one by one:   ${t.ringsOneByOne.vbytes.toLocaleString('en-US')} vB in ${t.ringsOneByOne.txs} transactions, ${t.ringsOneByOne.outputs} outputs with postage`);
const pages = rings.map((x) => x.manifest.inscriptions[3].bytes);
console.log(`  homes: ${Math.min(...pages)} to ${Math.max(...pages)} bytes filled; directory ${size(dirHtml)} bytes`);
