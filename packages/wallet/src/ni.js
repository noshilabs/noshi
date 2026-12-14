// ni-wallet — The New Internet's flows on top of planInscribe: site roots and versions, names, galleries
// (docs/PROTOCOL.md, "Publishing"). The protocol rules come from ni-protocol; this module only finds the UTXOs,
// lays out the transactions and signs them.
//
//   createSite      one HTML root, alone in its output (so it can move or be sold on its own)
//   publishVersion  reveal inputs: the root, the commit output   outputs: 0 the root back (same address and value),
//                   1 one shared output: the commit (i0, child of the root), then the new files (i1, i2, …)
//   registerName    a `name` op, alone in its output (the registration is what gets sold); sent in two steps by
//                   broadcastRegistration, so the name stays hidden until its claim is in a block
//   setName         a `set` op, a child of the registration, in publishVersion's layout
//   createRing      a `ring` op (a webring), alone in its output
//   updateRing      a `ring` child of the ring: its new title and member list, in publishVersion's layout
//   signGuestbook   a `sign` op (a guestbook entry) alone in its output, which the signer keeps; signed as a name,
//                   a child of the name's registration, in setName's layout
//   gallery         an HTML page with a tag-17 list of inscriptions and their titles
//
// Every flow returns its plan and the signed transactions; nothing is sent until broadcast() (or
// broadcastRegistration() for a name). Plans chain: each flow takes explicit `funding` UTXOs and the parent's
// location (`root`, `registration`), so a site can be created and its first version published before a block is
// mined. `ctx.tip` adds a tip, a gift the person chose, to a flow's commit (planInscribe): give it to one flow of an
// operation, never to each.

import { isInscriptionId, parseOp, fetchVersion, planVersion, resolveRef, sha256Hex, nameOp, setOp, ringOp, signOp,
  encodeOp } from 'ni-protocol';
import { DEFAULT_POSTAGE, planInscribe, signPlan } from './inscribe.js';
import { encode as encodeCbor } from './cbor.js';

const HTML = 'text/html;charset=utf-8';
const COINBASE_MATURITY = 100;
const HASH_CONCURRENCY = 8;
const utf8 = new TextEncoder();

const toBytes = (body, what) => {
  if (typeof body === 'string') return utf8.encode(body);
  if (body instanceof Uint8Array) return body;
  throw new TypeError(`${what} must be a string or a Uint8Array`);
};

function context(ctx) {
  const { wallet, ord, network, feeRate } = ctx ?? {};
  if (!wallet?.signerFor) throw new TypeError('ctx.wallet must be a wallet from walletFromMnemonic');
  if (!ord?.inscription) throw new TypeError('ctx.ord must be a client from makeOrd');
  if (network !== wallet.network) throw new Error(`ctx.network ${network} is not the wallet's (${wallet.network})`);
  return {
    ...ctx,
    feeRate,
    address: ctx.address ?? wallet.receive(0).address,
    changeAddress: ctx.changeAddress ?? wallet.change(0).address,
    postage: ctx.postage ?? DEFAULT_POSTAGE,
  };
}

/**
 * Spendable money: the outputs ord lists as cardinal (no inscriptions, no runes) at the wallet's addresses, indexed
 * and unspent. With ctx.rpc a node (makeRpc), each is also checked with it: spent in the mempool, or an immature
 * coinbase, is left out (ord can't tell either). An esplora client can't check outputs, so it is not asked.
 * @param {object} ctx { wallet, ord, rpc?, network, address?, changeAddress?, addresses? }
 * @returns {Promise<{ txid: string, vout: number, value: number, address: string }[]>}
 */
export async function utxos(ctx) {
  const c = context(ctx);
  const addresses = [...new Set(c.addresses ?? [c.address, c.changeAddress])];
  const out = [];
  for (const address of addresses) {
    if (!c.wallet.signerFor(address)) throw new Error(`${address} is not an address of this wallet`);
    // ord answers 400 for type=cardinal without a rune index; failing beats funding with someone's runes
    const listed = await c.ord.outputs(address, 'cardinal');
    if (!Array.isArray(listed)) throw new Error(`ord lists no outputs for ${address} (is --index-addresses on?)`);
    for (const o of listed) {
      // Belt and braces: the cardinal filter is ord's, the checks here are ours
      if (!o.indexed || o.spent || o.inscriptions?.length || Object.keys(o.runes ?? {}).length) continue;
      if (o.address !== address) continue;
      const [txid, vout] = o.outpoint.split(':');
      const utxo = { txid, vout: Number(vout), value: o.value, address };
      if (c.rpc?.getTxOut) {
        const live = await c.rpc.getTxOut(utxo.txid, utxo.vout);
        if (!live || (live.coinbase && live.confirmations < COINBASE_MATURITY)) continue;
      }
      out.push(utxo);
    }
  }
  return out;
}

// Where an inscription sits now, as a planInscribe parent; refuses one this wallet can't spend
async function locate(c, id, what) {
  if (!isInscriptionId(id)) throw new TypeError(`${what} must be an inscription id`);
  const info = await c.ord.inscription(id);
  if (!info) throw new Error(`${what} ${id} is not in ord (not mined yet? pass its location)`);
  const [txid, vout, offset] = String(info.satpoint).split(':');
  if (!info.address || info.value == null) throw new Error(`${what} ${id} is not in a spendable output`);
  return { id, txid, vout: Number(vout), value: info.value, address: info.address, offset: Number(offset) };
}

function asParent(c, id, location, what) {
  const p ={ id, txid: location.txid, vout: location.vout, value: location.value, address: location.address,
    offset: location.offset ?? 0 };
  if (!c.wallet.signerFor(p.address)) {
    throw new Error(`${what} ${id} is at ${p.address}, which this wallet can't sign for`);
  }
  return p;
}

async function inscribe(c, { parents = [], inscriptions, funding }) {
  const plan = planInscribe({
    network: c.network,
    feeRate: c.feeRate,
    funding: { utxos: funding ?? await utxos(c), changeAddress: c.changeAddress },
    parents,
    outputs: [{ address: c.address, value: c.postage, inscriptions }],
    recoveryPubkey: c.wallet.recoveryPubkey,
    tip: c.tip,
  });
  return { plan, hex: signPlan(plan, c.wallet) };
}

/**
 * What a site's root says of the site in its metadata (tag 5, CBOR; PROTOCOL.md, Dublin Core): a map of the fields
 * given, in this order, so both wallets write the same bytes. Undefined when nothing is given.
 * @param {{ title?: string, description?: string, type?: 'site'|'app' }} [about]
 * @returns {Uint8Array|undefined}
 */
export function aboutMetadata(about = {}) {
  if (about.type != null && about.type !== 'site' && about.type !== 'app') {
    throw new Error(`A site's type is site or app, not ${about.type}`);
  }
  const map = {};
  for (const key of ['description', 'title', 'type']) {
    const text = typeof about[key] === 'string' ? about[key].trim() : '';
    if (text) map[key] = text;
  }
  return Object.keys(map).length ? encodeCbor(map) : undefined;
}

/**
 * A new site root: an HTML page (HTML, unlike JSON, shows up in ord's /collections), alone in its own output, with
 * what it says of the site as its metadata (aboutMetadata). A root never changes, so neither does that.
 * @param {object} ctx
 * @param {{ html: string|Uint8Array, about?: object, funding?: object[] }} args funding defaults to utxos(ctx)
 * @returns {Promise<{ rootId: string, location: object, plan: object, hex: object }>} location is where the root
 *   will be, for a publishVersion before the next block
 */
export async function createSite(ctx, { html, about, funding } = {}) {
  const c = context(ctx);
  const metadata = aboutMetadata(about);
  const { plan, hex } = await inscribe(c, { funding,
    inscriptions: [{ contentType: HTML, body: toBytes(html, 'html'), ...(metadata ? { metadata } : {}) }] });
  const rootId = plan.ids[0];
  return { rootId, location: plan.locations[rootId], plan, hex };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// sha256 of HEAD's files that the new tree still has: planVersion reuses a path's inscription only on a match
async function hashHead(c, head, paths) {
  const hashes = {};
  const wanted = paths.filter((p) => Object.hasOwn(head.op.tree, p));
  await mapLimit(wanted, HASH_CONCURRENCY, async (path) => {
    const id = resolveRef(head.op.tree[path], head.id);
    const content = await c.ord.content(id);
    if (!content) throw new Error(`HEAD's ${path} (${id}) has no content on ord`);
    hashes[path] = await sha256Hex(content.bytes);
  });
  return hashes;
}

/**
 * The next version of a site, in one reveal: the commit and every new file, in one shared output.
 * @param {object} ctx
 * @param {object} args
 * @param {string} args.rootId the site root (this wallet must hold it)
 * @param {Object<string,{ body: string|Uint8Array, contentType?: string }>} args.files the whole site, by path
 * @param {string} [args.message]
 * @param {string[]} [args.rings]
 * @param {{ txid, vout, value, address, offset? }} [args.root] where the root is, when ord doesn't know yet
 *   (createSite's `location`, or an earlier publish's plan.parentLocations[rootId])
 * @param {{ id: string, op: object }|null} [args.head] HEAD when ord doesn't know it yet; null for the first
 *   version. Left out, HEAD is read from ord (and is null when ord doesn't know the root and `root` is given).
 * @param {object[]} [args.funding] defaults to utxos(ctx)
 * @param {Object<string,string>} [args.known] inscription ids of files already on-chain, by sha256 (planVersion)
 * @returns {Promise<{ commitId: string, ids: Object<string,string>, plan: object, hex: object, version: object }>}
 *   ids maps every path to its absolute inscription id; version is planVersion's result plus `head`
 */
export async function publishVersion(ctx, { rootId, files, message, rings, root, head, funding, known } = {}) {
  const c = context(ctx);
  if (!isInscriptionId(rootId)) throw new TypeError('rootId must be an inscription id');

  // A root ord doesn't know yet (given by location) can't have children ord knows either
  const inOrd = root ? (head === undefined && Boolean(await c.ord.inscription(rootId))) : true;
  const parent = asParent(c, rootId, root ?? await locate(c, rootId, 'Root'), 'Root');
  const gateway = { base: c.ord.base, fetch: c.ord.fetch };
  if (head === undefined) head = inOrd ? await fetchVersion(rootId, {}, gateway) : null;
  if (head !== null && (!isInscriptionId(head?.id) || head.op?.op !== 'commit')) {
    throw new TypeError('head must be { id, op } with a commit op, or null');
  }

  const headHashes = head ? await hashHead(c, head, Object.keys(files ?? {})) : {};
  const version = await planVersion({ files, head: head?.op ?? null, headId: head?.id ?? null, headHashes, known,
    message, rings });
  const inscriptions = version.inscriptions.map((ins) => ({ contentType: ins.contentType, body: ins.body,
    ...(ins.role === 'commit' ? { metaprotocol: ins.metaprotocol, parents: [rootId] } : {}) }));
  const { plan, hex } = await inscribe(c, { parents: [parent], inscriptions, funding });

  const commitId = plan.ids[0];
  const ids = Object.fromEntries(Object.entries(version.op.tree).map(([p, ref]) => [p, resolveRef(ref, commitId)]));
  return { commitId, ids, plan, hex, version: { ...version, head: head?.id ?? null } };
}

/**
 * A `name` registration (the name alone, in plain text), alone in its own output so it can be sold. ord can't say
 * whether the name is taken; the NI indexer decides (a name's first inscription holds it).
 * @param {object} ctx
 * @param {{ name: string, funding?: object[] }} args
 * @returns {Promise<{ registrationId: string, name: string, location: object, plan: object, hex: object }>}
 */
export async function registerName(ctx, { name, funding } = {}) {
  const c = context(ctx);
  const op = nameOp(name);
  const { contentType, body, metaprotocol } = encodeOp(op);
  const { plan, hex } = await inscribe(c, { funding, inscriptions: [{ contentType, body, metaprotocol }] });
  const registrationId = plan.ids[0];
  return { registrationId, name: op.name, location: plan.locations[registrationId], plan, hex };
}

// An op inscribed as the only child of `parentId`, which goes back to its holder in output 0. Without a location,
// the parent is looked up in ord and must hold a `kind` op: a child of anything else is ignored by every indexer, so
// check before paying for it.
async function childOp(c, { parentId, location, kind, what, op, funding }) {
  if (!location) {
    location = await locate(c, parentId, what);
    const content = await c.ord.content(parentId);
    if (parseOp(content?.bytes ?? new Uint8Array(), content?.contentType)?.op !== kind) {
      throw new Error(`${parentId} is not a ${what.toLowerCase()}`);
    }
  }
  const parent = asParent(c, parentId, location, what);
  const { contentType, body, metaprotocol } = encodeOp(op);
  return inscribe(c, { parents: [parent], funding, inscriptions: [{ contentType, body, metaprotocol, parents: [parentId] }] });
}

/**
 * A `set` op: a child of the registration, which goes back to its holder in output 0 (publishVersion's layout).
 * @param {object} ctx
 * @param {{ registrationId: string, site: string, records?: object, registration?: object, funding?: object[] }} args
 *   registration is its location when ord doesn't know it yet
 * @returns {Promise<{ setId: string, op: object, plan: object, hex: object }>}
 */
export async function setName(ctx, { registrationId, site, records, registration, funding } = {}) {
  const c = context(ctx);
  const op = setOp({ site, records });
  const { plan, hex } = await childOp(c, { parentId: registrationId, location: registration, kind: 'name',
    what: 'Name registration', op, funding });
  return { setId: plan.ids[0], op, plan, hex };
}

/**
 * A webring: a `ring` op, alone in its own output. The ring is this inscription; its holder edits it with updateRing.
 * @param {object} ctx
 * @param {{ title: string, members: string[], funding?: object[] }} args members are names or site root ids
 * @returns {Promise<{ ringId: string, op: object, location: object, plan: object, hex: object }>}
 */
export async function createRing(ctx, { title, members, funding } = {}) {
  const c = context(ctx);
  const op = ringOp({ title, members });
  const { contentType, body, metaprotocol } = encodeOp(op);
  const { plan, hex } = await inscribe(c, { funding, inscriptions: [{ contentType, body, metaprotocol }] });
  const ringId = plan.ids[0];
  return { ringId, op, location: plan.locations[ringId], plan, hex };
}

/**
 * A ring's new title and members: a `ring` child of the ring (the newest one wins; the full list every time).
 * @param {object} ctx
 * @param {{ ringId: string, title: string, members: string[], ring?: object, funding?: object[] }} args ring is its
 *   location when ord doesn't know it yet
 * @returns {Promise<{ updateId: string, op: object, plan: object, hex: object }>}
 */
export async function updateRing(ctx, { ringId, title, members, ring, funding } = {}) {
  const c = context(ctx);
  const op = ringOp({ title, members });
  const { plan, hex } = await childOp(c, { parentId: ringId, location: ring, kind: 'ring', what: 'Ring', op,
    funding });
  return { updateId: plan.ids[0], op, plan, hex };
}

/**
 * A guestbook entry: a `sign` op for a site, alone in its own output, which the signer keeps. With `name` it is signed
 * as that name: a child of the name's registration, which goes back to its holder in output 0 (setName's layout).
 * Only the holder can make that child, so it is the proof; without a name the entry is anonymous. A child of anything
 * but the name's winning registration proves nothing, and the signer would pay for an anonymous entry: so the
 * registration must be in ord with the name's op, and, with ctx.indexer (a mirror's /ni/api: `name(name)` → its
 * JSON, or null), the one the mirror says won.
 * @param {object} ctx
 * @param {{ site: string, message: string, name?: string, registrationId?: string, registration?: object,
 *   funding?: object[] }} args site is the site's root id; registrationId is the name's (its location as
 *   `registration`, when it moved since ord last saw it)
 * @returns {Promise<{ signId: string, op: object, plan: object, hex: object }>}
 */
export async function signGuestbook(ctx, { site, message, name, registrationId, registration, funding } = {}) {
  const c = context(ctx);
  const op = signOp({ site, name, message });
  if (op.name === undefined) {
    if (registrationId !== undefined) throw new TypeError('registrationId signs as a name: give the name too');
    const { contentType, body, metaprotocol } = encodeOp(op);
    const { plan, hex } = await inscribe(c, { funding, inscriptions: [{ contentType, body, metaprotocol }] });
    return { signId: plan.ids[0], op, plan, hex };
  }
  if (!isInscriptionId(registrationId)) throw new TypeError(`registrationId must be ${op.name}'s registration`);
  const content = await c.ord.content(registrationId);
  if (!content) throw new Error(`${registrationId} is not in ord yet: a registration proves a name once it is`);
  const held = parseOp(content.bytes, content.contentType);
  if (held?.op !== 'name' || held.name !== op.name) {
    throw new Error(`${registrationId} is not ${op.name}'s registration`);
  }
  if (c.indexer?.name) {
    const won = (await c.indexer.name(op.name))?.registration?.id;
    if (won !== registrationId) {
      throw new Error(`${op.name} is ${won ?? 'nobody'}'s by the indexer, not ${registrationId}'s: sign as a name ` +
        'this wallet holds');
    }
  }
  const { plan, hex } = await childOp(c, { parentId: registrationId, location: registration, kind: 'name',
    what: 'Name registration', op, funding });
  return { signId: plan.ids[0], op, plan, hex };
}

/**
 * A gallery: an HTML page whose tag-17 properties list inscriptions with titles (ord's /gallery and /galleries).
 * @param {object} ctx
 * @param {{ html: string|Uint8Array, title?: string, items: { id: string, title?: string }[],
 *   funding?: object[] }} args
 * @returns {Promise<{ galleryId: string, plan: object, hex: object }>}
 */
export async function gallery(ctx, { html, title, items, funding } = {}) {
  const c = context(ctx);
  if (!Array.isArray(items) || !items.length) throw new TypeError('items must list at least one inscription');
  const properties = { title, gallery: items.map(({ id, title: t }) => ({ id, title: t })) };
  const { plan, hex } = await inscribe(c, { funding,
    inscriptions: [{ contentType: HTML, body: toBytes(html, 'html'), properties }] });
  return { galleryId: plan.ids[0], plan, hex };
}

/**
 * Sends a signed plan: testmempoolaccept, then sendrawtransaction, the commit first, then the reveal (Core 0.21
 * tests one transaction per call, so the reveal can only be tested once its commit is in the mempool).
 * @param {object} ctx needs ctx.rpc
 * @param {{ commitHex: string, revealHex: string }} signed a flow's `hex`
 * @returns {Promise<{ commitTxid: string, revealTxid: string, accepted: object[] }>} accepted holds both
 *   testmempoolaccept verdicts (vsize, fees)
 */
export async function broadcast(ctx, signed) {
  const rpc = ctx?.rpc;
  if (!rpc) throw new TypeError('broadcast needs ctx.rpc');
  const commit = await send(rpc, 'commit', signed?.commitHex);
  const reveal = await send(rpc, 'reveal', signed?.revealHex);
  return { commitTxid: commit.txid, revealTxid: reveal.txid, accepted: [commit.verdict, reveal.verdict] };
}

async function send(rpc, what, txHex) {
  const verdict = await rpc.testMempoolAccept(txHex);
  if (!verdict?.allowed) throw new Error(`The node refuses the ${what}: ${verdict?.['reject-reason'] ?? 'unknown'}`);
  return { verdict, txid: await rpc.sendRawTransaction(txHex) };
}

// --- names: the commit, then its reveal ---

/**
 * Where a commit output stands: the block it is in (null while in the mempool) and the tip, read at one moment.
 * @param {object} rpc makeRpc (gettxout) or makeEsplora (the transaction's status)
 * @param {{ txid: string, vout?: number }} commit
 * @returns {Promise<{ height: number|null, tip: number }|null>} null when the node has no such unspent output (never
 *   sent, dropped, or already spent); an esplora API only knows the transaction, not the output
 */
export async function commitStatus(rpc, { txid, vout = 0 }) {
  if (rpc?.getTxOut) {
    for (;;) {
      const tip = await rpc.getBlockCount();
      const out = await rpc.getTxOut(txid, vout);
      if (!out) return null;
      // confirmations count from the tip of that moment: read again if a block came in between
      if ((await rpc.getBlockCount()) === tip) {
        return { height: out.confirmations > 0 ? tip - out.confirmations + 1 : null, tip };
      }
    }
  }
  if (rpc?.txStatus) {
    const status = await rpc.txStatus(txid);
    if (!status) return null;
    return { height: status.confirmed ? status.block_height : null, tip: await rpc.tipHeight() };
  }
  throw new TypeError('commitStatus needs makeRpc or makeEsplora');
}

/**
 * Sends a name's reveal: how a registration stopped after its commit resumes (the commit is already out).
 * @param {object} ctx needs ctx.rpc (makeRpc or makeEsplora)
 * @param {{ commitTxid: string, revealHex: string }} pending
 * @returns {Promise<{ revealTxid: string, accepted: object }>}
 */
export async function revealWhenReady(ctx, { commitTxid, revealHex }) {
  const rpc = ctx?.rpc;
  if (!rpc) throw new TypeError('revealWhenReady needs ctx.rpc');
  if (!(await commitStatus(rpc, { txid: commitTxid, vout: 0 }))) {
    throw new Error(`The commit ${commitTxid} is gone from the node (dropped, or already spent)`);
  }
  const { verdict, txid } = await send(rpc, 'reveal', revealHex);
  return { revealTxid: txid, accepted: verdict };
}

/**
 * Sends a name registration: the commit, then its reveal at once. The name is its holder's once the reveal is in a
 * block, unless the name was inscribed before.
 * @param {object} ctx needs ctx.rpc
 * @param {{ commitHex: string, revealHex: string }} signed registerName's `hex`
 * @param {{ onCommit?: Function }} [opts] onCommit({ commitTxid }), awaited before the reveal goes (to record that
 *   the commit is out)
 * @returns {Promise<{ commitTxid, revealTxid, accepted: object[] }>}
 */
export async function broadcastRegistration(ctx, signed, { onCommit } = {}) {
  const rpc = ctx?.rpc;
  if (!rpc) throw new TypeError('broadcastRegistration needs ctx.rpc');
  const commit = await send(rpc, 'commit', signed?.commitHex);
  await onCommit?.({ commitTxid: commit.txid });
  const reveal = await revealWhenReady(ctx, { commitTxid: commit.txid, revealHex: signed?.revealHex });
  return { commitTxid: commit.txid, revealTxid: reveal.revealTxid, accepted: [commit.verdict, reveal.accepted] };
}
