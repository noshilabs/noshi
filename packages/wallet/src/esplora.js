// ni-wallet — a small client for a mempool-style (esplora) API, for sending without a node: litecoinspace.org/api
// on mainnet, or the playground's /api on our regtest chain. It stands in for makeRpc where the flows send
// (broadcast, broadcastRegistration). It has no testmempoolaccept: its node checks a transaction when it is sent.

/**
 * @param {string} base e.g. 'https://litecoinspace.org/api'
 * @param {{ fetch?: Function }} [opts] inject fetch for tests or other runtimes
 */
export function makeEsplora(base, { fetch = globalThis.fetch } = {}) {
  const root = String(base).replace(/\/+$/, '');
  if (typeof fetch !== 'function') throw new TypeError('makeEsplora needs a fetch implementation');

  async function get(path) {
    const res = await fetch(`${root}${path}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${root}${path}: HTTP ${res.status}`);
    return res;
  }

  return Object.freeze({
    base: root,
    testMempoolAccept: async () => ({ allowed: true }),
    /** Sends a signed transaction; its txid. */
    async sendRawTransaction(txHex) {
      const res = await fetch(`${root}/tx`, { method: 'POST', body: txHex });
      const text = (await res.text()).trim();
      if (!res.ok) throw new Error(`${root} refused the transaction: ${text.slice(0, 200)}`);
      return text;
    },
    /**
     * The fee estimate in litoshis/vB, or null: a mempool API's half-hour fee (litecoinspace.org's), else a bare
     * esplora's estimate for 6 blocks (electrs's /fee-estimates, from its node), as ni-core's Esplora::fee_rate.
     */
    async feeRate() {
      const res = await get('/v1/fees/recommended');
      if (res) return (await res.json()).halfHourFee ?? null;
      const estimates = await get('/fee-estimates');
      return estimates ? (await estimates.json())['6'] ?? null : null;
    },
    /** { confirmed, block_height?, block_hash?, block_time? }; null for a transaction it doesn't know. */
    async txStatus(txid) {
      const res = await get(`/tx/${encodeURIComponent(txid)}/status`);
      return res ? res.json() : null;
    },
    /** The tip's height. */
    async tipHeight() {
      const res = await get('/blocks/tip/height');
      if (!res) throw new Error(`${root}/blocks/tip/height: not found`);
      return Number(await res.text());
    },
  });
}
