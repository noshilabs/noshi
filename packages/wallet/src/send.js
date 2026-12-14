// ni-wallet — payments and recovery sweeps, without inscriptions.
//
//   planSend      inputs: funding UTXOs (largest first)          outputs: 0 the payment, 1 change (unless dust)
//   planTransfer  inputs: 0 an inscription's output, then        outputs: 0 that output's value to the recipient,
//                         funding UTXOs for the fee                       1 change (unless dust)
//   planRecovery  inputs: commit outputs whose reveal never     outputs: 0 all of it, minus the fee
//                         confirmed, spent through the recovery leaf
//
// As in planInscribe, every input is taproot and every signature 64 bytes (SIGHASH_DEFAULT), so sizes and fees are
// exact and the txid is known before signing.

import * as btc from '@scure/btc-signer';
import { hex } from '@scure/base';
import { network as networkOf } from './networks.js';
import {
  MIN_FEE_RATE, MAX_FEE_RATE, SEQUENCE, LEAF_VERSION, KEY_PATH_WITNESS, CONTROL_BLOCK, InsufficientFundsError,
  dustLimit, varIntLen, sizeOf, decodeAddress, taprootScript, assertSats, assertOutpoint, byValueDesc,
} from './inscribe.js';

function feeRateOf(feeRate) {
  if (!Number.isFinite(feeRate) || feeRate < MIN_FEE_RATE || feeRate > MAX_FEE_RATE) {
    throw new Error(`Invalid fee rate ${feeRate} (${MIN_FEE_RATE} to ${MAX_FEE_RATE} litoshis/vB)`);
  }
  return (vsize) => Math.ceil(vsize * feeRate);
}

function coinsOf(utxos, net, what) {
  if (!Array.isArray(utxos)) throw new Error(`${what} must be an array`);
  const seen = new Set();
  return utxos.map((u, i) => {
    const at = `${what} ${i}`;
    assertOutpoint(u, at);
    assertSats(u.value, `${at} value`);
    const outpoint = `${u.txid}:${u.vout}`;
    if (seen.has(outpoint)) throw new Error(`${at}: ${outpoint} is listed twice`);
    seen.add(outpoint);
    const script = taprootScript(u.address, net, at);
    return { txid: u.txid, vout: u.vout, value: u.value, address: u.address, script };
  }).sort(byValueDesc);
}

/**
 * Plans a payment. `amount: 'all'` sends every funding UTXO, minus the fee, with no change.
 * @param {object} p
 * @param {string} p.network 'mainnet' | 'testnet' | 'regtest'
 * @param {number} p.feeRate litoshis per vbyte
 * @param {{ utxos: { txid, vout, value, address }[], changeAddress: string }} p.funding UTXOs the caller has checked
 *   carry no inscriptions or runes (utxos() in ni.js)
 * @param {string} p.to any standard address on the network
 * @param {number|'all'} p.amount litoshis
 * @returns {{ network, feeRate, tx, txid, vsize, fee, inputs, to, amount, change, total }} change is
 *   { txid, vout, value, address } or null; total is what leaves the wallet (amount + fee)
 */
export function planSend({ network, feeRate, funding, to, amount } = {}) {
  const net = networkOf(network);
  const feeFor = feeRateOf(feeRate);
  const toScript = decodeAddress(to, net, 'Recipient').script;
  const changeScript = decodeAddress(funding?.changeAddress, net, 'Change address').script;
  const coins = coinsOf(funding?.utxos, net, 'Funding UTXO');
  const size = (n, withChange) => sizeOf(n, [toScript, ...(withChange ? [changeScript] : [])], n * KEY_PATH_WITNESS);
  const available = coins.reduce((n, c) => n + c.value, 0);

  let picked;
  let selection;
  if (amount === 'all') {
    picked = coins;
    const bare = size(picked.length, false);
    const value = available - feeFor(bare.vsize);
    if (!picked.length || value < dustLimit(toScript)) {
      throw new InsufficientFundsError(dustLimit(toScript) + feeFor(bare.vsize), available);
    }
    selection = { size: bare, fee: feeFor(bare.vsize), amount: value, change: 0 };
  } else {
    assertSats(amount, 'Amount', dustLimit(toScript));
    picked = [];
    let sum = 0;
    for (const c of coins) {
      picked.push(c);
      sum += c.value;
      const bare = size(picked.length, false);
      if (sum < amount + feeFor(bare.vsize)) continue;
      const withChange = size(picked.length, true);
      const change = sum - amount - feeFor(withChange.vsize);
      // Change below dust would not relay; it goes to the miner instead
      selection = change >= dustLimit(changeScript)
        ? { size: withChange, fee: feeFor(withChange.vsize), amount, change }
        : { size: bare, fee: sum - amount, amount, change: 0 };
      break;
    }
    if (!selection) {
      throw new InsufficientFundsError(amount + feeFor(size(Math.max(1, coins.length), false).vsize), sum);
    }
  }

  const tx = new btc.Transaction({ version: 2, lockTime: 0 });
  for (const c of picked) {
    tx.addInput({ txid: c.txid, index: c.vout, sequence: SEQUENCE,
      witnessUtxo: { script: c.script, amount: BigInt(c.value) } });
  }
  tx.addOutput({ script: toScript, amount: BigInt(selection.amount) });
  if (selection.change) tx.addOutput({ script: changeScript, amount: BigInt(selection.change) });
  const txid = tx.id;
  return {
    network,
    feeRate,
    tx,
    txid,
    vsize: selection.size.vsize,
    fee: selection.fee,
    inputs: picked.map(({ txid: t, vout, value, address }) => ({ txid: t, vout, value, address })),
    to,
    amount: selection.amount,
    change: selection.change
      ? { txid, vout: 1, value: selection.change, address: funding.changeAddress }
      : null,
    total: selection.amount + selection.fee,
  };
}

/**
 * Plans moving an inscription: its whole output (an inscription alone in its output, such as a name's registration
 * or a site root) to another address, the fee paid from funding UTXOs. The output is input 0 and the recipient
 * output 0 with the same value, so every sat of it, and every inscription on them, lands there. Sign with signSend.
 * @param {object} p
 * @param {string} p.network
 * @param {number} p.feeRate litoshis per vbyte
 * @param {{ txid, vout, value, address }} p.inscription the output that holds it (the wallet's own taproot address)
 * @param {{ utxos: object[], changeAddress: string }} p.funding cardinal UTXOs, as for planSend
 * @param {string} p.to any standard address on the network
 * @returns {{ network, feeRate, tx, txid, vsize, fee, inputs, to, amount, change, total }} amount is the moved
 *   output's value; total is what leaves the wallet as money (the fee)
 */
export function planTransfer({ network, feeRate, inscription, funding, to } = {}) {
  const net = networkOf(network);
  const feeFor = feeRateOf(feeRate);
  const toScript = decodeAddress(to, net, 'Recipient').script;
  const changeScript = decodeAddress(funding?.changeAddress, net, 'Change address').script;
  const [held] = coinsOf([inscription], net, 'Inscription output');
  if (held.value < dustLimit(toScript)) throw new Error(`The inscription's output (${held.value}) is dust at ${to}`);
  const coins = coinsOf(funding?.utxos ?? [], net, 'Funding UTXO')
    .filter((c) => c.txid !== held.txid || c.vout !== held.vout);
  const size = (n, withChange) => sizeOf(1 + n, [toScript, ...(withChange ? [changeScript] : [])],
    (1 + n) * KEY_PATH_WITNESS);
  const picked = [];
  let sum = 0;
  let selection;
  for (const c of coins) {
    picked.push(c);
    sum += c.value;
    const bare = size(picked.length, false);
    if (sum < feeFor(bare.vsize)) continue;
    const withChange = size(picked.length, true);
    const change = sum - feeFor(withChange.vsize);
    selection = change >= dustLimit(changeScript)
      ? { size: withChange, fee: feeFor(withChange.vsize), change }
      : { size: bare, fee: sum, change: 0 };
    break;
  }
  if (!selection) throw new InsufficientFundsError(feeFor(size(Math.max(1, coins.length), false).vsize), sum);

  const tx = new btc.Transaction({ version: 2, lockTime: 0 });
  for (const c of [held, ...picked]) {
    tx.addInput({ txid: c.txid, index: c.vout, sequence: SEQUENCE,
      witnessUtxo: { script: c.script, amount: BigInt(c.value) } });
  }
  tx.addOutput({ script: toScript, amount: BigInt(held.value) });
  if (selection.change) tx.addOutput({ script: changeScript, amount: BigInt(selection.change) });
  const txid = tx.id;
  return {
    network,
    feeRate,
    tx,
    txid,
    vsize: selection.size.vsize,
    fee: selection.fee,
    inputs: [held, ...picked].map(({ txid: t, vout, value, address }) => ({ txid: t, vout, value, address })),
    to,
    amount: held.value,
    change: selection.change
      ? { txid, vout: 1, value: selection.change, address: funding.changeAddress }
      : null,
    total: selection.fee,
  };
}

// Signs, finalizes and checks a planned transaction against its plan
function finish(tx, plan, what) {
  tx.finalize();
  if (tx.id !== plan.txid) throw new Error(`The signed ${what} has a different txid than planned`);
  if (tx.vsize !== plan.vsize) throw new Error(`The ${what} is ${tx.vsize} vB, planned ${plan.vsize}`);
  if (Number(tx.fee) !== plan.fee) throw new Error(`The signed ${what} pays a different fee than planned`);
  return { hex: hex.encode(tx.extract()), txid: tx.id };
}

/**
 * Signs a planSend plan with the wallet's keys (key path).
 * @param {object} plan from planSend
 * @param {object} wallet from walletFromMnemonic
 * @returns {{ hex: string, txid: string }}
 */
export function signSend(plan, wallet) {
  const tx = plan.tx.clone();
  plan.inputs.forEach((u, i) => {
    const signer = wallet.signerFor(u.address);
    if (!signer) throw new Error(`Input ${i}: ${u.address} is not an address of this wallet`);
    signer.sign(tx, i);
  });
  return finish(tx, plan, 'payment');
}

/**
 * Plans a sweep of commit outputs through their recovery leaf: for reveals that never confirmed (refused, replaced
 * or lost). Only the wallet whose recoveryPubkey planned the commit can sign it.
 * @param {object} p
 * @param {string} p.network
 * @param {number} p.feeRate litoshis per vbyte
 * @param {{ txid, vout, value, address, tree }[]} p.commits plan.commit of each stuck inscription (address and tree
 *   as planInscribe returns them)
 * @param {string} p.to where everything goes (any standard address)
 * @returns {{ network, feeRate, tx, txid, vsize, fee, inputs, to, amount }}
 */
export function planRecovery({ network, feeRate, commits, to } = {}) {
  const net = networkOf(network);
  const feeFor = feeRateOf(feeRate);
  const toScript = decodeAddress(to, net, 'Recipient').script;
  if (!Array.isArray(commits) || !commits.length) throw new Error('commits must list at least one commit output');

  const tx = new btc.Transaction({ version: 2, lockTime: 0 });
  let witness = 0;
  let available = 0;
  const inputs = commits.map((c, i) => {
    const what = `Commit ${i}`;
    assertOutpoint(c, what);
    assertSats(c.value, `${what} value`);
    const leaf = c.tree?.recovery;
    if (!leaf?.script || !leaf?.controlBlock || !c.tree.internalKey || !c.tree.merkleRoot) {
      throw new Error(`${what}: no recovery leaf (pass plan.commit as planInscribe returned it)`);
    }
    const script = hex.decode(leaf.script);
    const controlBlock = hex.decode(leaf.controlBlock);
    if (controlBlock.length !== CONTROL_BLOCK) throw new Error(`${what}: unexpected control block`);
    tx.addInput({
      txid: c.txid,
      index: c.vout,
      sequence: SEQUENCE,
      witnessUtxo: { script: taprootScript(c.address, net, what), amount: BigInt(c.value) },
      tapInternalKey: hex.decode(c.tree.internalKey),
      tapMerkleRoot: hex.decode(c.tree.merkleRoot),
      // Only the recovery leaf: the reveal leaf needs the single-use key, which is gone
      tapLeafScript: [[btc.TaprootControlBlock.decode(controlBlock),
        btc.utils.concatBytes(script, Uint8Array.of(LEAF_VERSION))]],
    });
    // item count, signature, leaf script, control block
    witness += 1 + (1 + 64) + varIntLen(script.length) + script.length + (1 + CONTROL_BLOCK);
    available += c.value;
    return { txid: c.txid, vout: c.vout, value: c.value, address: c.address };
  });
  const size = sizeOf(inputs.length, [toScript], witness);
  const fee = feeFor(size.vsize);
  const amount = available - fee;
  if (amount < dustLimit(toScript)) throw new InsufficientFundsError(dustLimit(toScript) + fee, available);
  tx.addOutput({ script: toScript, amount: BigInt(amount) });
  return { network, feeRate, tx, txid: tx.id, vsize: size.vsize, fee, inputs, to, amount };
}

/**
 * Signs a planRecovery plan with the wallet's recovery key (script path).
 * @param {object} plan from planRecovery
 * @param {object} wallet from walletFromMnemonic
 * @returns {{ hex: string, txid: string }}
 */
export function signRecovery(plan, wallet) {
  const tx = plan.tx.clone();
  // The recovery leaf names receive(0)'s untweaked key (wallet.recoveryPubkey)
  const signer = wallet.signerFor(wallet.receive(0).address);
  plan.inputs.forEach((_, i) => {
    let signed = false;
    try {
      signed = signer.sign(tx, i);
    } catch {
      // btc-signer throws when no leaf names our key
    }
    if (!signed) throw new Error(`Commit ${i}: this wallet's recovery key can't sign it`);
  });
  return finish(tx, plan, 'recovery');
}
