// ni-playground — the faucet and the miner. The miner makes a block every few seconds and pays it to the faucet;
// the faucet hands out play coins from what it has mined. Litecoin's regtest subsidy halves every 150 blocks, so it
// runs out a few thousand blocks in: the faucet then lives on what it has (a few hundred LTC), and drips stay small.

import { planSend, signSend, isAddress, InsufficientFundsError } from 'ni-wallet';

const COINBASE_MATURITY = 100;
const FEE_RATE = 1;
const SPENT_FOR = 3_600_000; // how long a coin we spent stays out of the funding, at most (ord sees it spent first)

/** A refused drip, with the HTTP status the server answers with (and seconds to wait, for 429). */
export class FaucetError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.name = 'FaucetError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/**
 * Who a drip is counted against: an IPv4 address (also when IPv6-mapped), or an IPv6 address's /64, the block one
 * home or server usually gets, so that a visitor can't take a drip for each address in it.
 * @param {string} ip
 * @returns {string}
 */
export function visitorKey(ip) {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4 || !ip.includes(':')) return v4 ? v4[1] : ip;
  const groups = (part) => (part ? part.split(':').flatMap((g) => (g.includes('.') ? ['0', '0'] : [g])) : []);
  const [head, tail] = ip.split('%')[0].split('::').map(groups);
  const all = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${all.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':')}::/64`;
}

/**
 * @param {object} deps
 * @param {object} deps.wallet the faucet's wallet (walletFromMnemonic on regtest); mined coins go to receive(0)
 * @param {object} deps.ord makeOrd: the faucet's coins are ord's cardinal outputs at its two addresses
 * @param {object} deps.rpc makeRpc: checks inputs, sends
 * @param {number} [deps.amount] litoshis per drip
 * @param {number} [deps.cooldown] seconds before the same address, or the same IP, gets another drip
 * @param {() => number} [deps.now]
 * @param {(line: string) => void} [deps.log]
 */
export function makeFaucet({ wallet, ord, rpc, amount = 5_000_000, cooldown = 3600, now = Date.now,
  log = () => {} }) {
  if (wallet.network !== 'regtest') throw new Error('The faucet only runs on regtest');
  const address = wallet.receive(0).address;
  const change = wallet.change(0).address;
  const spent = new Map(); // outpoint → when we spent it
  const last = new Map(); // 'a <address>' or 'i <ip>' → when it got a drip
  let queue = Promise.resolve();

  // Mature, unspent, plain coins. The mining address holds coinbases, so its coins wait 100 blocks
  async function coins() {
    const t = now();
    for (const [outpoint, at] of spent) if (t - at > SPENT_FOR) spent.delete(outpoint);
    const out = [];
    for (const a of [address, change]) {
      for (const o of (await ord.outputs(a, 'cardinal')) ?? []) {
        if (!o.indexed || o.spent || o.inscriptions?.length || Object.keys(o.runes ?? {}).length) continue;
        if (o.address !== a || spent.has(o.outpoint)) continue;
        if (a === address && (o.confirmations ?? 0) < COINBASE_MATURITY) continue;
        const [txid, vout] = o.outpoint.split(':');
        out.push({ txid, vout: Number(vout), value: o.value, address: a });
      }
    }
    return out;
  }

  async function send(to) {
    // ord learns of spends a block late: the node checks each picked coin, and a stale one is set aside
    for (let tries = 0; tries < 5; tries++) {
      let plan;
      try {
        plan = planSend({ network: 'regtest', feeRate: FEE_RATE, to, amount,
          funding: { utxos: await coins(), changeAddress: change } });
      } catch (err) {
        if (err instanceof InsufficientFundsError) throw new FaucetError(503, 'The faucet is dry for now; try later');
        throw err;
      }
      const stale = [];
      for (const u of plan.inputs) if (!(await rpc.getTxOut(u.txid, u.vout))) stale.push(u);
      for (const u of stale) spent.set(`${u.txid}:${u.vout}`, now());
      if (stale.length) continue;
      const txid = await rpc.sendRawTransaction(signSend(plan, wallet).hex);
      for (const u of plan.inputs) spent.set(`${u.txid}:${u.vout}`, now());
      log(`faucet: ${amount} litoshis to ${to} (${txid})`);
      return { txid, address: to, amount };
    }
    throw new FaucetError(503, 'The faucet is busy; try again in a minute');
  }

  /**
   * Sends play coins to a regtest address, one drip per address and per visitor (visitorKey) every `cooldown`
   * seconds.
   * @param {string} to
   * @param {string} [ip]
   * @returns {Promise<{ txid: string, address: string, amount: number }>}
   * @throws {FaucetError}
   */
  async function drip(to, ip) {
    if (typeof to !== 'string' || !isAddress(to, 'regtest')) {
      throw new FaucetError(400, 'Send a regtest address (rltc1…): play coins only work on the playground chain');
    }
    const t = now();
    for (const [key, at] of last) if (t - at >= cooldown * 1000) last.delete(key);
    const keys = [`a ${to}`, ...(ip ? [`i ${visitorKey(ip)}`] : [])];
    const wait = Math.max(0, ...keys.map((k) => (last.has(k) ? last.get(k) + cooldown * 1000 - t : 0)));
    if (wait > 0) {
      const retryAfter = Math.ceil(wait / 1000);
      throw new FaucetError(429, `One drip per address and per visitor every ${cooldown} s; try again in ` +
        `${retryAfter} s`, retryAfter);
    }
    // Taken before sending, so two requests at once can't both pass; given back if the drip fails
    for (const k of keys) last.set(k, t);
    const run = queue.then(() => send(to));
    queue = run.catch(() => {});
    try {
      return await run;
    } catch (err) {
      for (const k of keys) last.delete(k);
      throw err;
    }
  }

  return { address, change, amount, cooldown, drip, coins };
}

/**
 * Mines one block every `interval` seconds to `address`, on the node's own clock (generatetoaddress).
 * @param {{ rpc: object, address: string, interval: number, log?: Function }} opts interval 0 mines nothing
 * @returns {{ stop: () => void }}
 */
export function startMiner({ rpc, address, interval, log = () => {} }) {
  if (!interval) return { stop() {} };
  let busy = false;
  let failing = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await rpc.generateToAddress(1, address);
      if (failing) log('miner: mining again');
      failing = false;
    } catch (err) {
      // once per outage, not every block
      if (!failing) log(`miner: ${err.message}`);
      failing = true;
    } finally {
      busy = false;
    }
  }, interval * 1000);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}
