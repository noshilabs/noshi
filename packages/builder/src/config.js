// ni-builder — settings, read at start from the builder's own origin:
//   config.json    { network, mirror, playground, feeRate, blockSeconds } (see the README)
//   parts.json     the router page every site root inscribes, and the starter templates (written by the build)
//   /api/playground on the playground: its network, faucet and block interval

const NETWORKS = ['mainnet', 'testnet', 'regtest'];
const BLOCK_SECONDS = 150; // Litecoin's target: 2.5 minutes

/**
 * The builder's settings, with the playground's where it runs on one.
 * @param {{ fetch?: Function, origin?: string }} [opts]
 * @returns {Promise<{ network: string, origin: string, mirror: string, playground: object|null,
 *   feeRate: number|null, blockSeconds: number,
 *   router: string, templates: object }>}
 */
export async function loadConfig({ fetch = globalThis.fetch.bind(globalThis), origin = location.origin } = {}) {
  const json = async (path) => {
    const res = await fetch(new URL(path, `${origin}/`), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  };
  const [file, parts] = await Promise.all([json('config.json'), json('parts.json')]);
  return mergeConfig(file, parts, file.playground ? await json('/api/playground') : null, origin);
}

/** config.json, parts.json and the playground's settings, as one object (loadConfig without the fetching). */
export function mergeConfig(file, parts, playground, origin) {
  const network = playground?.network ?? file.network;
  if (!NETWORKS.includes(network)) throw new Error(`config.json: unknown network "${network}"`);
  return {
    network,
    origin,
    mirror: String(file.mirror ?? origin).replace(/\/+$/, ''),
    playground: playground ? { faucet: playground.faucet, blockInterval: playground.blockInterval } : null,
    feeRate: file.feeRate ?? null,
    blockSeconds: file.blockSeconds ?? (playground?.blockInterval || BLOCK_SECONDS),
    router: parts.router,
    templates: parts.templates,
  };
}
