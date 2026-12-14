// ni-wallet — commit/reveal inscribing with parents and batches, in ord 0.29.1's own wallet layout.
//
//   commit   inputs: funding UTXOs (largest first)       outputs: 0 the commit output, 1 change (unless dust),
//                                                                 then the tip (only with tip)
//   reveal   inputs: each parent's UTXO…, the commit     outputs: each parent back to its address with its value…,
//                    output last                                  then one output per entry of `outputs`
//
// The commit output is taproot with the unspendable NUMS internal key and two leaves:
//   [reveal leaf: <single-use reveal key> OP_CHECKSIG + envelopes,  recovery leaf: <user key> OP_CHECKSIG]
// so if the reveal key is lost or the commit is replaced, the user's own key can still sweep it.
//
// All envelopes live in the commit input, so the new ids are <reveal txid>i0, i1, … in envelope order. An
// inscription lands on the commit input's first sat (the parents' total value, because parents come first) unless
// a pointer moves it; the planner puts inscription j of an output j sats into that output. A parent only counts
// when it is spent in the reveal, which is why parents are inputs and come straight back as outputs.
//
// Every input is taproot (key path, or the reveal's script path), so both txids are fixed before anything is
// signed: a plan can name its ids, and the next plan can spend its outputs (a new root, the change) before either
// is broadcast. Fees are exact, because every signature is 64 bytes (SIGHASH_DEFAULT).
//
// The protocol charges nothing, and neither does this wallet: an inscription costs its network fees and the postage
// that stays with it. `tip` adds one commit output, a gift the person chose, whatever the plan inscribes.

import * as btc from '@scure/btc-signer';
import * as ordinals from 'micro-ordinals';
import { hex } from '@scure/base';
import { network as networkOf } from './networks.js';
import { revealScript, parseRevealTx, propertiesBytes } from './envelope.js';
import { isInscriptionId, isTxid } from './ids.js';

export const DEFAULT_POSTAGE = 10_000; // ord's TARGET_POSTAGE
export const MIN_FEE_RATE = 1; // litoshis/vB: Litecoin Core's relay minimum (0.00001 LTC/kvB)
export const MAX_FEE_RATE = 1000; // anything above is a typo, not a fee market
// Litecoin Core's -dustrelayfee default is 0.0003 LTC/kvB, ten times Bitcoin's: 30 litoshis per byte. Measured on
// regtest with mainnet policy (test/regtest.e2e.js): P2TR 3,300, P2WPKH 2,940, P2PKH 5,460 litoshis. Bitcoin's 330
// and 546 are dust here, and a transaction with a dust output doesn't relay.
export const DUST_RELAY_FEE = 30;
export const TAPROOT_DUST = 3300;
export const DUST = 5460; // the largest standard output's limit (P2PKH): enough for any address

// Shared with send.js (not part of the package's API): SEQUENCE … CONTROL_BLOCK, sizeOf, decodeAddress, taprootScript,
// assertSats, assertOutpoint, byValueDesc
export const SEQUENCE = 0xfffffffd; // ord's ENABLE_RBF_NO_LOCKTIME
export const LEAF_VERSION = 0xc0;
const MAX_STANDARD_WEIGHT = 400_000;
export const INPUT_BYTES = 32 + 4 + 1 + 4; // outpoint, empty scriptSig, sequence
export const KEY_PATH_WITNESS = 1 + 1 + 64; // item count, push, 64-byte signature
export const CONTROL_BLOCK = 33 + 32; // two leaves: one sibling hash
const INSCRIPTION_KEYS = new Set(['contentType', 'body', 'parents', 'metadata', 'metaprotocol', 'contentEncoding',
  'delegate', 'properties', 'propertyEncoding']);

/** Thrown when the funding UTXOs can't pay for the plan; `needed` and `available` are in litoshis. */
export class InsufficientFundsError extends Error {
  constructor(needed, available) {
    super(`Not enough funds: need ${needed} litoshis, have ${available}`);
    this.name = 'InsufficientFundsError';
    this.needed = needed;
    this.available = available;
  }
}

export const varIntLen = (n) => (n < 0xfd ? 1 : n <= 0xffff ? 3 : n <= 0xffffffff ? 5 : 9);

const isWitnessProgram = (s) => s.length >= 4 && s.length <= 42 && (s[0] === 0 || (s[0] >= 0x51 && s[0] <= 0x60)) &&
  s[1] === s.length - 2;

/**
 * The smallest value Litecoin nodes relay for an output with this script (Core's GetDustThreshold): what the output
 * and the input that later spends it weigh, at DUST_RELAY_FEE. 0 for OP_RETURN.
 * @param {Uint8Array} script
 * @returns {number} litoshis
 */
export function dustLimit(script) {
  if (script[0] === 0x6a) return 0;
  const output = 8 + varIntLen(script.length) + script.length;
  // a spending input: outpoint, sequence and scriptSig length, plus a 107-byte P2PKH-style signature (a quarter of
  // it for witness programs)
  const input = 32 + 4 + 1 + 4 + (isWitnessProgram(script) ? Math.floor(107 / 4) : 107);
  return (output + input) * DUST_RELAY_FEE;
}

// Segwit transaction size: every input has a witness, so marker and flag (2 weight units) are always there
export function sizeOf(nInputs, outputScripts, witnessBytes) {
  const outputs = outputScripts.reduce((n, s) => n + 8 + varIntLen(s.length) + s.length, 0);
  const base = 4 + varIntLen(nInputs) + nInputs * INPUT_BYTES + varIntLen(outputScripts.length) + outputs + 4;
  const weight = base * 4 + 2 + witnessBytes;
  return { weight, vsize: Math.ceil(weight / 4) };
}

export function decodeAddress(address, net, what) {
  try {
    const decoded = btc.Address(net).decode(String(address));
    return { type: decoded.type, script: btc.OutScript.encode(decoded) };
  } catch {
    throw new Error(`${what}: "${address}" is not a valid address on this network`);
  }
}

export function taprootScript(address, net, what) {
  const { type, script } = decodeAddress(address, net, what);
  // Fees are sized for key-path spends, and only taproot keys can sign them here
  if (type !== 'tr') throw new Error(`${what}: ${address} is not a taproot address`);
  return script;
}

export function assertSats(value, what, min = 1) {
  if (!Number.isSafeInteger(value) || value < min) throw new Error(`${what}: ${value} is not an integer ≥ ${min}`);
}

export function assertOutpoint(u, what) {
  if (!isTxid(u?.txid)) throw new Error(`${what}: invalid txid`);
  if (!Number.isSafeInteger(u.vout) || u.vout < 0) throw new Error(`${what}: invalid vout ${u.vout}`);
}

function toXOnly(pubkey) {
  const h = String(pubkey ?? '').toLowerCase();
  if (/^0[23][0-9a-f]{64}$/.test(h)) return h.slice(2);
  if (/^[0-9a-f]{64}$/.test(h)) return h;
  throw new Error('recoveryPubkey must be a 32-byte x-only (or 33-byte compressed) public key in hex');
}

function normalizeInscription(ins, parentIds, where) {
  if (!ins || typeof ins !== 'object') throw new Error(`${where}: an inscription must be an object`);
  // Unknown keys are almost always typos ("parent" for "parents"), and a typo here costs an inscription
  for (const k of Object.keys(ins)) if (!INSCRIPTION_KEYS.has(k)) throw new Error(`${where}: unknown field "${k}"`);
  const parents = ins.parents ?? [];
  if (!Array.isArray(parents)) throw new Error(`${where}: parents must be an array`);
  for (const p of parents) {
    if (!parentIds.has(p)) throw new Error(`${where}: parent ${p} is not one of the plan's parents (it must be spent)`);
  }
  if (ins.body != null && !(ins.body instanceof Uint8Array)) throw new Error(`${where}: body must be a Uint8Array`);
  if (ins.metadata != null && !(ins.metadata instanceof Uint8Array)) {
    throw new Error(`${where}: metadata must be CBOR bytes (Uint8Array)`);
  }
  if (ins.delegate != null && !isInscriptionId(ins.delegate)) throw new Error(`${where}: invalid delegate id`);
  return {
    contentType: ins.contentType ?? null,
    contentEncoding: ins.contentEncoding ?? null,
    metaprotocol: ins.metaprotocol ?? null,
    parents: [...parents],
    delegate: ins.delegate ?? null,
    metadata: ins.metadata ?? null,
    properties: propertiesBytes(ins.properties),
    propertyEncoding: ins.propertyEncoding ?? null,
    body: ins.body ?? new Uint8Array(),
  };
}

export const byValueDesc = (a, b) => b.value - a.value || (a.txid < b.txid ? -1 : a.txid > b.txid ? 1 : a.vout - b.vout);

/**
 * Plans a commit and a reveal that inscribe `outputs`' inscriptions, as children of `parents` where asked.
 * @param {object} p
 * @param {string} p.network 'mainnet' | 'testnet' | 'regtest'
 * @param {number} p.feeRate litoshis per vbyte, MIN_FEE_RATE to MAX_FEE_RATE
 * @param {{ utxos: { txid, vout, value, address }[], changeAddress: string }} p.funding UTXOs the caller has checked
 *   carry no inscriptions or runes (unconfirmed outputs of an earlier plan are fine)
 * @param {{ id, txid, vout, value, address, offset? }[]} [p.parents] the UTXO holding each parent; `offset` is the
 *   parent's sat within it (default 0)
 * @param {{ address, value?, inscriptions: object[] }[]} p.outputs inscription j of an output sits j sats into it
 * @param {string} p.recoveryPubkey x-only key of the recovery leaf (wallet.recoveryPubkey)
 * @param {{ address: string, amount: number }|null} [p.tip] a tip in litoshis, a gift the person chose: one more
 *   commit output for the whole plan, at least the address's dust limit. Left out, there is none.
 * @returns {object} { commit, reveal, ids, locations, parentLocations, inscriptions, revealKey, fees, postage,
 *   tip, total }: tip is { address, value, vout } or null; total is what the plan costs (fees, postage and the
 *   tip)
 */
export function planInscribe({ network, feeRate, funding, parents = [], outputs, recoveryPubkey, tip } = {}) {
  const net = networkOf(network);
  if (!Number.isFinite(feeRate) || feeRate < MIN_FEE_RATE || feeRate > MAX_FEE_RATE) {
    throw new Error(`Invalid fee rate ${feeRate} (${MIN_FEE_RATE} to ${MAX_FEE_RATE} litoshis/vB)`);
  }
  const feeFor = (vsize) => Math.ceil(vsize * feeRate);

  // Parents
  if (!Array.isArray(parents)) throw new Error('parents must be an array');
  const parentIds = new Set();
  const parentOutpoints = new Map(); // outpoint → id
  const parentList = parents.map((p, i) => {
    const what = `Parent ${i}`;
    if (!isInscriptionId(p?.id)) throw new Error(`${what}: invalid inscription id`);
    if (parentIds.has(p.id)) throw new Error(`${what}: ${p.id} is listed twice`);
    assertOutpoint(p, what);
    assertSats(p.value, `${what} value`);
    const script = taprootScript(p.address, net, what);
    // The parent goes back with the same value, so a dust parent would make the reveal unrelayable
    assertSats(p.value, `${what} value`, dustLimit(script));
    const offset = p.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= p.value) throw new Error(`${what}: invalid offset`);
    const outpoint = `${p.txid}:${p.vout}`;
    // Two parents in one UTXO would need one input, not two; keep the layout simple and say so
    if (parentOutpoints.has(outpoint)) {
      throw new Error(`${what}: ${outpoint} already holds ${parentOutpoints.get(outpoint)}`);
    }
    parentIds.add(p.id);
    parentOutpoints.set(outpoint, p.id);
    return { id: p.id, txid: p.txid, vout: p.vout, value: p.value, address: p.address, offset, script };
  });
  const parentSum = parentList.reduce((n, p) => n + p.value, 0);

  // Outputs and envelopes
  if (!Array.isArray(outputs) || !outputs.length) throw new Error('outputs must list at least one output');
  const inscriptions = [];
  let before = parentSum; // absolute offset of the current output's first sat in the reveal's outputs
  const outputList = outputs.map((o, k) => {
    const what = `Output ${k}`;
    const value = o?.value ?? DEFAULT_POSTAGE;
    const { script } = decodeAddress(o?.address, net, what);
    assertSats(value, `${what} value`, dustLimit(script));
    if (!Array.isArray(o.inscriptions) || !o.inscriptions.length) throw new Error(`${what}: no inscriptions`);
    if (o.inscriptions.length > value) {
      throw new Error(`${what}: ${value} litoshis can't hold ${o.inscriptions.length} inscriptions`);
    }
    o.inscriptions.forEach((ins, j) => {
      const offset = before + j;
      // The default offset is the commit input's first sat; ord would put an unpointed inscription there anyway
      inscriptions.push({ ...normalizeInscription(ins, parentIds, `${what} inscription ${j}`),
        pointer: offset === parentSum ? null : offset, output: k, offset: j });
    });
    before += value;
    return { address: o.address, value, script };
  });
  const postage = before - parentSum;

  // The tip: one output for the whole plan
  let gift = null;
  if (tip != null) {
    const { script: tipScript } = decodeAddress(tip.address, net, 'Tip address');
    const dust = dustLimit(tipScript);
    if (!Number.isSafeInteger(tip.amount) || tip.amount < dust) {
      throw new Error(`A tip is at least ${dust} litoshis (the smallest output the network relays), not ${tip.amount}`);
    }
    gift = { address: tip.address, value: tip.amount, script: tipScript };
  }
  const tipValue = gift?.value ?? 0;

  // Commit output: NUMS internal key, reveal leaf + recovery leaf
  const recoveryPub = hex.decode(toXOnly(recoveryPubkey));
  const revealPriv = btc.utils.randomPrivateKeyBytes();
  const revealPub = btc.utils.pubSchnorr(revealPriv);
  const script = revealScript(revealPub, inscriptions);
  const recoveryScript = btc.Script.encode([recoveryPub, 'CHECKSIG']);
  // allowUnknownOutputs: a leaf micro-ordinals can't re-parse (e.g. CBOR tags in metadata) is still a valid leaf
  const leaves = [{ script }, { script: recoveryScript }];
  const commitOut = btc.p2tr(undefined, leaves, net, true, [ordinals.OutOrdinalReveal]);
  const leafOf = (s) => commitOut.leaves.find((l) => hex.encode(l.script) === hex.encode(s));
  const revealLeaf = leafOf(script);
  const recoveryLeaf = leafOf(recoveryScript);
  if (!revealLeaf || !recoveryLeaf || revealLeaf.controlBlock.length !== CONTROL_BLOCK) {
    throw new Error('Taproot tree construction failed');
  }

  // Reveal size and fee, from its final shape
  const revealOutputScripts = [...parentList.map((p) => p.script), ...outputList.map((o) => o.script)];
  const revealWitness = parentList.length * KEY_PATH_WITNESS +
    1 + (1 + 64) + varIntLen(script.length) + script.length + (1 + CONTROL_BLOCK);
  const revealSize = sizeOf(parentList.length + 1, revealOutputScripts, revealWitness);
  if (revealSize.weight > MAX_STANDARD_WEIGHT) {
    throw new Error(`The reveal would weigh ${revealSize.weight} WU, over the standard ${MAX_STANDARD_WEIGHT} WU`);
  }
  const revealFee = feeFor(revealSize.vsize);
  const commitValue = postage + revealFee;

  // Funding: largest first, until the commit output and the commit fee are covered
  const changeScript = decodeAddress(funding?.changeAddress, net, 'Change address').script;
  if (!Array.isArray(funding?.utxos)) throw new Error('funding.utxos must be an array');
  const seen = new Set();
  const coins = funding.utxos.map((u, i) => {
    const what = `Funding UTXO ${i}`;
    assertOutpoint(u, what);
    assertSats(u.value, `${what} value`);
    const outpoint = `${u.txid}:${u.vout}`;
    if (parentOutpoints.has(outpoint)) {
      throw new Error(`${what}: ${outpoint} holds parent ${parentOutpoints.get(outpoint)}; it can't pay fees`);
    }
    if (seen.has(outpoint)) throw new Error(`${what}: ${outpoint} is listed twice`);
    seen.add(outpoint);
    const spk = taprootScript(u.address, net, what);
    return { txid: u.txid, vout: u.vout, value: u.value, address: u.address, script: spk };
  }).sort(byValueDesc);
  const commitSize = (n, withChange) => sizeOf(n, [commitOut.script, ...(withChange ? [changeScript] : []),
    ...(gift ? [gift.script] : [])], n * KEY_PATH_WITNESS);
  const picked = [];
  let sum = 0;
  let selection = null;
  for (const c of coins) {
    picked.push(c);
    sum += c.value;
    const bare = commitSize(picked.length, false);
    if (sum < commitValue + tipValue + feeFor(bare.vsize)) continue;
    const withChange = commitSize(picked.length, true);
    const change = sum - commitValue - tipValue - feeFor(withChange.vsize);
    // Change below dust would not relay; it goes to the miner instead
    selection = change >= dustLimit(changeScript)
      ? { size: withChange, fee: feeFor(withChange.vsize), change }
      : { size: bare, fee: sum - commitValue - tipValue, change: 0 };
    break;
  }
  if (!selection) {
    const n = Math.max(1, coins.length);
    throw new InsufficientFundsError(commitValue + tipValue + feeFor(commitSize(n, false).vsize), sum);
  }

  // Unsigned transactions
  const commitTx = new btc.Transaction({ version: 2, lockTime: 0 });
  for (const c of picked) {
    commitTx.addInput({ txid: c.txid, index: c.vout, sequence: SEQUENCE,
      witnessUtxo: { script: c.script, amount: BigInt(c.value) } });
  }
  commitTx.addOutput({ script: commitOut.script, amount: BigInt(commitValue) });
  if (selection.change) commitTx.addOutput({ script: changeScript, amount: BigInt(selection.change) });
  if (gift) commitTx.addOutput({ script: gift.script, amount: BigInt(gift.value) });
  const commitTxid = commitTx.id;

  const revealTx = new btc.Transaction({ version: 2, lockTime: 0, customScripts: [ordinals.OutOrdinalReveal] });
  for (const p of parentList) {
    revealTx.addInput({ txid: p.txid, index: p.vout, sequence: SEQUENCE,
      witnessUtxo: { script: p.script, amount: BigInt(p.value) } });
  }
  revealTx.addInput({
    txid: commitTxid,
    index: 0,
    sequence: SEQUENCE,
    witnessUtxo: { script: commitOut.script, amount: BigInt(commitValue) },
    tapInternalKey: commitOut.tapInternalKey,
    tapMerkleRoot: commitOut.tapMerkleRoot,
    // Only the reveal leaf: the finalizer must never pick the recovery leaf for a reveal
    tapLeafScript: [[btc.TaprootControlBlock.decode(revealLeaf.controlBlock),
      btc.utils.concatBytes(script, Uint8Array.of(LEAF_VERSION))]],
  });
  for (const p of parentList) revealTx.addOutput({ script: p.script, amount: BigInt(p.value) });
  for (const o of outputList) revealTx.addOutput({ script: o.script, amount: BigInt(o.value) });
  const revealTxid = revealTx.id;

  const k = parentList.length;
  const ids = inscriptions.map((_, n) => `${revealTxid}i${n}`);
  const locations = {};
  inscriptions.forEach((ins, n) => {
    const o = outputList[ins.output];
    const vout = k + ins.output;
    locations[ids[n]] = { txid: revealTxid, vout, offset: ins.offset, value: o.value, address: o.address };
  });
  const parentLocations = {};
  parentList.forEach((p, i) => {
    parentLocations[p.id] = { txid: revealTxid, vout: i, offset: p.offset, value: p.value, address: p.address };
  });
  const fees = selection.fee + revealFee;
  return {
    network,
    feeRate,
    commit: {
      tx: commitTx,
      txid: commitTxid,
      fee: selection.fee,
      vsize: selection.size.vsize,
      address: commitOut.address,
      vout: 0,
      value: commitValue,
      inputs: picked.map(({ txid, vout, value, address }) => ({ txid, vout, value, address })),
      change: selection.change
        ? { txid: commitTxid, vout: 1, value: selection.change, address: funding.changeAddress }
        : null,
      // Everything a later sweep through the recovery leaf needs
      tree: {
        internalKey: hex.encode(commitOut.tapInternalKey),
        merkleRoot: hex.encode(commitOut.tapMerkleRoot),
        reveal: { script: hex.encode(script), controlBlock: hex.encode(revealLeaf.controlBlock) },
        recovery: { script: hex.encode(recoveryScript), controlBlock: hex.encode(recoveryLeaf.controlBlock) },
      },
    },
    reveal: { tx: revealTx, txid: revealTxid, fee: revealFee, vsize: revealSize.vsize },
    ids,
    locations,
    parentLocations,
    inscriptions: inscriptions.map((ins, n) => ({ id: ids[n], ...ins })),
    revealKey: hex.encode(revealPriv),
    fees,
    postage,
    tip: gift && { address: gift.address, value: gift.value, vout: selection.change ? 2 : 1 },
    total: fees + postage + tipValue,
  };
}

function signInputs(tx, wallet, addresses, what) {
  addresses.forEach((address, i) => {
    const signer = wallet.signerFor(address);
    if (!signer) throw new Error(`${what} ${i}: ${address} is not an address of this wallet`);
    signer.sign(tx, i);
  });
}

const sameBytes = (a, b) => (a == null && b == null) || (a != null && b != null && a.length === b.length &&
  a.every((x, i) => x === b[i]));

// What ord will read from the signed reveal, compared field by field with what the plan meant to write
function checkReveal(plan, revealHex) {
  const problems = [];
  const found = parseRevealTx(revealHex);
  const k = Object.keys(plan.parentLocations).length;
  if (found.length !== plan.inscriptions.length) {
    problems.push(`found ${found.length} envelopes, planned ${plan.inscriptions.length}`);
  }
  plan.inscriptions.forEach((want, n) => {
    const got = found[n];
    if (!got) return;
    const at = `inscription ${n}`;
    if (got.id !== want.id) problems.push(`${at}: id ${got.id} ≠ ${want.id}`);
    if (got.input !== k) problems.push(`${at}: in input ${got.input}, not the commit input ${k}`);
    for (const f of ['contentType', 'contentEncoding', 'metaprotocol', 'delegate', 'propertyEncoding']) {
      if (got[f] !== want[f]) problems.push(`${at}: ${f} ${got[f]} ≠ ${want[f]}`);
    }
    if ((got.pointer ?? null) !== want.pointer) problems.push(`${at}: pointer ${got.pointer} ≠ ${want.pointer}`);
    if (got.parents.join() !== want.parents.join()) problems.push(`${at}: parents differ`);
    for (const f of ['body', 'metadata', 'properties']) {
      if (!sameBytes(got[f], want[f])) problems.push(`${at}: ${f} differs`);
    }
    for (const f of ['pushnum', 'stutter', 'incompleteField', 'unrecognizedEvenField']) {
      if (got[f]) problems.push(`${at}: ${f}`);
    }
  });
  if (problems.length) throw new Error(`The signed reveal doesn't match the plan: ${problems.join('; ')}`);
}

/**
 * Signs both transactions of a plan: funding and parent inputs with the wallet's keys (key path), the reveal's
 * commit input by script path with the plan's reveal key. Then re-parses the reveal and checks every envelope
 * against the plan, and both transactions' sizes and fees; throws on any difference.
 * @param {object} plan from planInscribe
 * @param {object} wallet from walletFromMnemonic
 * @returns {{ commitHex: string, commitTxid: string, revealHex: string, revealTxid: string }}
 */
export function signPlan(plan, wallet) {
  const commit = plan.commit.tx.clone();
  signInputs(commit, wallet, plan.commit.inputs.map((u) => u.address), 'Funding input');
  commit.finalize();
  if (commit.id !== plan.commit.txid) throw new Error('The signed commit has a different txid than planned');
  if (commit.vsize !== plan.commit.vsize) throw new Error(`Commit is ${commit.vsize} vB, planned ${plan.commit.vsize}`);

  const reveal = plan.reveal.tx.clone();
  const parents = Object.values(plan.parentLocations);
  signInputs(reveal, wallet, parents.map((p) => p.address), 'Parent input');
  const k = parents.length;
  const revealPriv = hex.decode(plan.revealKey);
  if (!reveal.signIdx(revealPriv, k)) throw new Error('The reveal key did not sign the commit input');
  for (let i = 0; i < k; i++) reveal.finalizeIdx(i);
  try {
    reveal.finalizeIdx(k);
  } catch {
    // micro-ordinals can't re-parse every valid envelope (CBOR tags in metadata, for one); the witness is the same
    // either way: [signature, reveal script, control block]
    const input = reveal.getInput(k);
    const [cb, leaf] = input.tapLeafScript[0];
    reveal.updateInput(k, { finalScriptWitness: [input.tapScriptSig[0][1], leaf.subarray(0, -1),
      btc.TaprootControlBlock.encode(cb)] }, true);
  }
  if (reveal.id !== plan.reveal.txid) throw new Error('The signed reveal has a different txid than planned');
  if (reveal.vsize !== plan.reveal.vsize) throw new Error(`Reveal is ${reveal.vsize} vB, planned ${plan.reveal.vsize}`);
  if (Number(reveal.fee) !== plan.reveal.fee || Number(commit.fee) !== plan.commit.fee) {
    throw new Error('A signed transaction pays a different fee than planned');
  }
  const commitHex = hex.encode(commit.extract());
  const revealHex = hex.encode(reveal.extract());
  checkReveal(plan, revealHex);
  return { commitHex, commitTxid: commit.id, revealHex, revealTxid: reveal.id };
}
