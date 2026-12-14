// ni-wallet — JSON-RPC client for litecoind (Litecoin Core 0.21).
//
// Litecoin Core 0.21's testmempoolaccept takes one transaction per call, so a commit and the reveal that spends it
// can't be tested together: test the commit, broadcast it, then test the reveal.

import { base64 } from '@scure/base';

/** An RPC error from the node, with its numeric code. */
export class RpcError extends Error {
  constructor(method, { code, message }) {
    super(`${method}: ${message}`);
    this.name = 'RpcError';
    this.code = code;
  }
}

/**
 * @param {string} url e.g. 'http://127.0.0.1:9332' (append /wallet/<name> for wallet calls)
 * @param {{ user?: string, password?: string, fetch?: Function }} [opts]
 */
export function makeRpc(url, { user, password, fetch = globalThis.fetch } = {}) {
  if (typeof fetch !== 'function') throw new TypeError('makeRpc needs a fetch implementation');
  const headers = { 'Content-Type': 'application/json' };
  if (user != null) {
    headers.Authorization = `Basic ${base64.encode(new TextEncoder().encode(`${user}:${password ?? ''}`))}`;
  }
  let nextId = 0;

  async function call(method, ...params) {
    const res = await fetch(url, { method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '1.0', id: ++nextId, method, params }) });
    // Core answers RPC errors with HTTP 500 and a JSON body, so read the body before judging the status
    const text = await res.text();
    let reply;
    try {
      reply = JSON.parse(text);
    } catch {
      throw new Error(`${method}: HTTP ${res.status}${res.status === 401 ? ' (check rpcuser/rpcpassword)' : ''}`);
    }
    if (reply.error) throw new RpcError(method, reply.error);
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    return reply.result;
  }

  return Object.freeze({
    call,
    getBlockCount: () => call('getblockcount'),
    /** estimatesmartfee plus `litPerVb` (feerate is LTC/kvB; 0.00001 LTC/kvB = 1 litoshi/vB). */
    async estimateSmartFee(n) {
      const r = await call('estimatesmartfee', n);
      return r?.feerate == null ? r : { ...r, litPerVb: Math.round(r.feerate * 1e5 * 1000) / 1000 };
    },
    /** One transaction's verdict: { txid, allowed, vsize?, fees?, 'reject-reason'? }. */
    async testMempoolAccept(txHex) {
      const [r] = await call('testmempoolaccept', [txHex]);
      return r;
    },
    sendRawTransaction: (txHex) => call('sendrawtransaction', txHex),
    /** An unspent output (mempool spends count), with `coinbase` and `confirmations`; null when spent or unknown. */
    getTxOut: (txid, vout) => call('gettxout', txid, vout, true),
    generateToAddress: (n, address) => call('generatetoaddress', n, address),
  });
}
