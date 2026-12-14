// ni-builder — everything the builder asks of the chain, through its own origin only: ord's JSON and inscription
// bytes (the playground's /api/content, via contentFetch), the NI index (/ni/api/), and a mempool-style API to send
// with (/api). The flows plan and sign with ni-wallet; nothing is sent until send().
//
// Every plan is made twice when the wallet is short: once with its real coins, which fails, and once with a
// stand-in coin, which gives the whole cost. The stand-in plan is only ever shown, never signed for sending.

import {
  makeOrd, makeEsplora, utxos, createSite, publishVersion, registerName, setName, createRing, broadcast,
  broadcastRegistration, revealWhenReady, planInscribe, signPlan, planSend, signSend, planTransfer, planRecovery,
  signRecovery, InsufficientFundsError, isAddress, DEFAULT_POSTAGE,
} from 'ni-wallet';
import { isInscriptionId, sha256Hex, contentTypeFor } from 'ni-protocol';
import { contentFetch } from 'ni-playground/client';

const STAND_IN = 1_000_000_000; // 10 LTC: more than any plan here costs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} config from loadConfig: { network, origin, feeRate?, blockSeconds, router }
 * @param {{ fetch?: Function }} [opts]
 */
export function makeChain(config, { fetch = globalThis.fetch.bind(globalThis) } = {}) {
  const origin = config.origin;
  const ord = makeOrd(origin, { fetch: contentFetch(fetch) });
  const esplora = makeEsplora(`${origin}/api`, { fetch });

  async function api(path) {
    const res = await fetch(origin + path, { headers: { Accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `${path}: HTTP ${res.status}`);
    }
    return res.json();
  }

  const chain = {
    config,
    ord,
    esplora,
    api,
    tip: () => esplora.tipHeight(),
    async feeRate() {
      return config.feeRate ?? Math.max(1, Math.ceil((await esplora.feeRate().catch(() => null)) ?? 1));
    },
    async ctx(wallet) {
      return { wallet, ord, rpc: esplora, network: config.network, feeRate: await chain.feeRate() };
    },
    /** Spendable litoshis, and the coins (ord's cardinal outputs at receive(0) and change(0)). */
    async balance(wallet) {
      const coins = await utxos({ wallet, ord, network: config.network });
      return { value: coins.reduce((n, u) => n + u.value, 0), coins };
    },
    name: (name) => api(`/ni/api/name/${encodeURIComponent(name)}`),
    owner: (address) => api(`/ni/api/owner/${encodeURIComponent(address)}`),
    site: (root, v) => api(`/ni/api/site/${root}${v ? `?v=${v}` : ''}`),
    /** How much the index holds: names, sites, rings. */
    status: () => api('/ni/api/status'),
    /** Names newest first, a page at a time: { names: [{ name, id, number, height, time }], more }; null when the
     *  index has no list of names (an older ord), and then search() is the way in. */
    names: ({ before, limit = 60 } = {}) => api(`/ni/api/names?limit=${limit}${before ? `&before=${before}` : ''}`),
    /** Names and sites whose words match: { names: [{ name, site }], … }. */
    search: (q, limit = 100) => api(`/ni/api/search?q=${encodeURIComponent(q)}&limit=${limit}`),
    /** An inscription's bytes and type. */
    async file(id) {
      const c = await ord.content(id);
      if (!c) throw new Error(`${id} has no content`);
      return c;
    },
    /** A version's files, read back from the chain: { files, known } for publishVersion (known: id by sha256). */
    async versionFiles(tree) {
      const files = {};
      const known = {};
      await Promise.all(Object.entries(tree).map(async ([path, id]) => {
        const { bytes, contentType } = await chain.file(id);
        files[path] = { body: bytes, contentType: contentType || contentTypeFor(path) };
        known[await sha256Hex(bytes)] = id;
      }));
      return { files: Object.fromEntries(Object.keys(tree).sort().map((p) => [p, files[p]])), known };
    },
    async faucet(address) {
      const res = await fetch(`${origin}/api/faucet`, { method: 'POST', body: JSON.stringify({ address }),
        headers: { 'Content-Type': 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `The faucet answered HTTP ${res.status}`);
      return body;
    },
    /** Waits for a transaction's block, and for ord to have read it. → its height */
    async mined(txid, { signal, poll = 2000 } = {}) {
      for (;;) {
        signal?.throwIfAborted();
        const s = await esplora.txStatus(txid).catch(() => null);
        if (s?.confirmed && (await ord.blockheight()) >= s.block_height) return s.block_height;
        await sleep(poll);
      }
    },
    /** Waits until fn() is truthy (the index catching up). */
    async until(fn, { signal, poll = 2000 } = {}) {
      for (;;) {
        signal?.throwIfAborted();
        const v = await fn().catch(() => null);
        if (v) return v;
        await sleep(poll);
      }
    },
  };
  return chain;
}

// --- planning: real coins, or a stand-in to price a plan the wallet can't pay for yet ---

const standIn = (wallet) => [{ txid: 'f'.repeat(64), vout: 0, value: STAND_IN, address: wallet.change(0).address }];

// What a plan doesn't spend, plus its change: funding for the next plan in the same block
function after(coins, plan) {
  const spent = new Set(plan.commit.inputs.map((u) => `${u.txid}:${u.vout}`));
  const rest = coins.filter((u) => !spent.has(`${u.txid}:${u.vout}`));
  return plan.commit.change ? [...rest, plan.commit.change] : rest;
}

/**
 * Runs `steps` (each takes the funding left and returns a flow with a plan) with the wallet's coins; when they
 * fall short, again with a stand-in coin for the price.
 * @returns {Promise<{ flows: object[], cost: object, short: number, balance: number }>} short > 0: litoshis
 *   still needed, and the flows are for showing only
 */
export async function plan(chain, wallet, steps) {
  const { value, coins } = await chain.balance(wallet);
  const run = async (funding) => {
    const flows = [];
    let left = funding;
    for (const step of steps) {
      const flow = await step(left, flows);
      flows.push(flow);
      left = after(left, flow.plan);
    }
    return flows;
  };
  try {
    const flows = await run(coins);
    return { flows, cost: costOf(flows), short: 0, balance: value };
  } catch (err) {
    if (!(err instanceof InsufficientFundsError)) throw err;
    const flows = await run(standIn(wallet));
    const cost = costOf(flows);
    // A little over, for the extra input a real coin may need
    return { flows, cost, short: Math.max(1000, cost.total - value + 500), balance: value };
  }
}

/** Fees, postage and the total of a list of flows. Inscribing is free: nothing else is charged. */
export function costOf(flows) {
  const sum = (fn) => flows.reduce((n, f) => n + fn(f.plan), 0);
  return {
    fees: sum((p) => p.fees),
    postage: sum((p) => p.postage),
    total: sum((p) => p.total),
    vsize: sum((p) => p.commit.vsize + p.reveal.vsize),
    inscriptions: sum((p) => p.inscriptions.length),
  };
}

// --- the flows ---

/** Claim a name: the registration (the name alone, in plain text), sent by sendClaim. */
export async function planClaim(chain, wallet, name) {
  const ctx = await chain.ctx(wallet);
  return plan(chain, wallet, [(funding) => registerName(ctx, { name, funding })]);
}

/**
 * Sends a claim: the commit, then its reveal at once (broadcastRegistration).
 * @param {object} chain
 * @param {object} wallet
 * @param {object} flow planClaim's flow
 * @param {{ onCommit?: Function }} [opts] onCommit gets the record to keep, so a reload can finish the claim
 *   (resumeClaim)
 */
export async function sendClaim(chain, wallet, flow, { onCommit } = {}) {
  const ctx = await chain.ctx(wallet);
  return broadcastRegistration(ctx, flow.hex, {
    onCommit: ({ commitTxid }) => onCommit?.(claimRecord(flow, commitTxid)) });
}

/** What the builder keeps about a claim in progress: public data and the signed reveal, never a key. */
export function claimRecord(flow, commitTxid) {
  return { name: flow.name, registrationId: flow.registrationId, location: flow.location, commitTxid,
    revealHex: flow.hex.revealHex, revealTxid: flow.plan.reveal.txid, commit: publicCommit(flow.plan.commit) };
}

// plan.commit without its transaction object: enough for planRecovery
const publicCommit = ({ txid, vout, value, address, tree }) => ({ txid, vout, value, address, tree });

/** A claim stopped after its commit (a reload): its reveal, sent now. */
export async function resumeClaim(chain, wallet, record) {
  const ctx = await chain.ctx(wallet);
  return revealWhenReady(ctx, { commitTxid: record.commitTxid, revealHex: record.revealHex });
}

/** A claim whose reveal can't go out (its commit is gone): its commit's coins back to the wallet. → txid */
export async function recoverClaim(chain, wallet, record) {
  const ctx = await chain.ctx(wallet);
  const p = planRecovery({ network: ctx.network, feeRate: ctx.feeRate, commits: [record.commit],
    to: wallet.change(0).address });
  const { hex, txid } = signRecovery(p, wallet);
  await chain.esplora.sendRawTransaction(hex);
  return txid;
}

/**
 * Publish: the first time a site root (the router page) and version 1, later the next version; and the name
 * pointed at the site when asked.
 * @param {object} chain
 * @param {object} wallet
 * @param {object} args
 * @param {string|null} args.rootId null for a new site
 * @param {object} args.files the draft
 * @param {string} [args.message]
 * @param {string[]} [args.rings]
 * @param {object} [args.known] ids of files already on-chain, by sha256 (restore)
 * @param {{ registrationId: string, location?: object, records?: object }} [args.pointName] set the name to the site
 * @param {{ title?: string, description?: string, type?: string }} [args.about] what a new site's root says of it
 * @returns {Promise<object>} plan()'s answer, plus rootId and version (planVersion's: added, changed, reused…)
 */
export async function planPublish(chain, wallet, { rootId, files, message, rings, known, pointName, about }) {
  const ctx = await chain.ctx(wallet);
  const steps = [];
  if (!rootId) {
    steps.push((funding) => createSite(ctx, { html: chain.config.router, about, funding }));
    steps.push((funding, [site]) => publishVersion(ctx, { rootId: site.rootId, root: site.location, head: null,
      files, message, rings, known, funding }));
  } else {
    steps.push((funding) => publishVersion(ctx, { rootId, files, message, rings, known, funding }));
  }
  if (pointName) {
    steps.push((funding, flows) => setName(ctx, { registrationId: pointName.registrationId,
      registration: pointName.location, site: rootId ?? flows[0].rootId, records: pointName.records, funding }));
  }
  const out = await plan(chain, wallet, steps);
  const version = out.flows.find((f) => f.commitId);
  return { ...out, rootId: rootId ?? out.flows[0].rootId, commitId: version.commitId, version: version.version };
}

/** Sends flows in order (commit, then reveal, each). → the last reveal's txid */
export async function send(chain, wallet, flows) {
  const ctx = await chain.ctx(wallet);
  let last = null;
  for (const flow of flows) last = (await broadcast(ctx, flow.hex)).revealTxid;
  return last;
}

/** Point a name at a site, with its records (the newest set replaces all earlier records). */
export async function planSetName(chain, wallet, { registrationId, site, records }) {
  const ctx = await chain.ctx(wallet);
  return plan(chain, wallet, [(funding) => setName(ctx, { registrationId, site, records, funding })]);
}

/** A new webring, with its first members. */
export async function planRing(chain, wallet, { title, members }) {
  const ctx = await chain.ctx(wallet);
  return plan(chain, wallet, [(funding) => createRing(ctx, { title, members, funding })]);
}

/**
 * One file, inscribed on its own, or as a child of an inscription this wallet holds (collections).
 * @param {{ body: Uint8Array, contentType: string, parentId?: string }} args
 */
export async function planFile(chain, wallet, { body, contentType, parentId }) {
  const ctx = await chain.ctx(wallet);
  let parent = null;
  if (parentId) {
    if (!isInscriptionId(parentId)) throw new Error('The parent must be an inscription id (…i0)');
    const info = await chain.ord.inscription(parentId);
    if (!info) throw new Error(`${parentId} isn't on-chain (or not in a block yet)`);
    if (!wallet.signerFor(info.address)) throw new Error("This wallet doesn't hold that inscription");
    const [txid, vout, offset] = String(info.satpoint).split(':');
    parent = { id: parentId, txid, vout: Number(vout), value: info.value, address: info.address,
      offset: Number(offset) };
  }
  return plan(chain, wallet, [(funding) => {
    const p = planInscribe({ network: ctx.network, feeRate: ctx.feeRate,
      funding: { utxos: funding, changeAddress: wallet.change(0).address }, parents: parent ? [parent] : [],
      outputs: [{ address: wallet.receive(0).address, value: DEFAULT_POSTAGE,
        inscriptions: [{ contentType, body, ...(parent ? { parents: [parentId] } : {}) }] }],
      recoveryPubkey: wallet.recoveryPubkey });
    return { id: p.ids[0], plan: p, hex: signPlan(p, wallet) };
  }]);
}

/**
 * A payment from spendable coins (never from outputs that hold inscriptions).
 * @param {{ to: string, amount: number|'all' }} args litoshis
 * @returns {Promise<{ plan: object, hex: string, txid: string }>}
 */
export async function planPayment(chain, wallet, { to, amount }) {
  const ctx = await chain.ctx(wallet);
  if (!isAddress(to, ctx.network)) throw new Error(`That is not a ${ctx.network} address`);
  const { coins } = await chain.balance(wallet);
  const p = planSend({ network: ctx.network, feeRate: ctx.feeRate, to, amount,
    funding: { utxos: coins, changeAddress: wallet.change(0).address } });
  return { plan: p, ...signSend(p, wallet) };
}

/**
 * Moves an inscription (a name's registration, or a site root) to another address: its whole output, with the
 * fee from spendable coins. Whoever holds it then owns the name or the site.
 * @param {{ id: string, to: string }} args
 */
export async function planMove(chain, wallet, { id, to }) {
  const ctx = await chain.ctx(wallet);
  if (!isAddress(to, ctx.network)) throw new Error(`That is not a ${ctx.network} address`);
  const info = await chain.ord.inscription(id);
  if (!info) throw new Error(`${id} isn't on-chain yet`);
  if (!wallet.signerFor(info.address)) throw new Error("This wallet doesn't hold it");
  const outpoint = String(info.satpoint).split(':').slice(0, 2).join(':');
  const output = await chain.ord.output(outpoint);
  const [txid, vout] = outpoint.split(':');
  const { coins } = await chain.balance(wallet);
  const p = planTransfer({ network: ctx.network, feeRate: ctx.feeRate, to,
    inscription: { txid, vout: Number(vout), value: output?.value ?? info.value, address: info.address },
    funding: { utxos: coins, changeAddress: wallet.change(0).address } });
  return { plan: p, ...signSend(p, wallet), alsoMoves: (output?.inscriptions ?? []).filter((x) => x !== id) };
}
