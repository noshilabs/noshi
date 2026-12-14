// ni — where things live and which servers to talk to.
//
//   $NI_HOME (default ~/.ni)   config.json   the network, and per network: ord, rpc, indexer, esplora, feeRate
//                                            (the Rust ni's `faucet` too, which this one leaves alone)
//                              wallet.json   the keystore (keystore.js)
//                              journal/      every signed transaction, written before it is sent (journal.js)
//                              names.json    the names this wallet registered, for `ni name set`
//                              addresses.json  per network, the next spend's change address and the older ones
//                                            still holding coins (ni-wallet's addresses.js)
//
// config.json holds no secrets. The environment overrides it: NI_HOME, NI_NETWORK, NI_ORD, NI_RPC, NI_INDEXER,
// NI_ESPLORA, NI_FEE_RATE. Secrets come only from the environment or files: NI_PASSPHRASE (else a prompt),
// NI_RPC_USER and NI_RPC_PASS, or NI_RPC_COOKIE (the node's .cookie file).

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { NETWORKS } from 'ni-wallet';

// What a fresh config points at: regtest is the box's test chain through `packages/wallet/tools/regtest.sh tunnel`;
// the playground is the public one (a regtest chain of its own, play money), matching ni-core's network.rs
const PLAYGROUND_API = 'https://play.noshi.cc/api';
const PLAYGROUND_EXPLORER = 'https://play-explorer.noshi.cc';
const DEFAULTS = Object.freeze({
  mainnet: { ord: null, rpc: null, indexer: null, esplora: null, feeRate: null },
  testnet: { ord: null, rpc: null, indexer: null, esplora: null, feeRate: null },
  regtest: { ord: 'http://127.0.0.1:28081', rpc: 'http://127.0.0.1:29443', indexer: null, esplora: null, feeRate: 1 },
  playground: { ord: PLAYGROUND_EXPLORER, rpc: null, indexer: PLAYGROUND_EXPLORER, esplora: PLAYGROUND_API,
    feeRate: null },
});
/** The chain a network's keys, addresses and transactions are for: the playground is a regtest chain. */
export const chainOf = (network) => (network === 'playground' ? 'regtest' : network);
/** Keys `ni config set` accepts; each is stored for the current network (except `network`). */
export const KEYS = Object.freeze(['network', 'ord', 'rpc', 'indexer', 'esplora', 'feeRate']);
const ENV = Object.freeze({ ord: 'NI_ORD', rpc: 'NI_RPC', indexer: 'NI_INDEXER', esplora: 'NI_ESPLORA',
  feeRate: 'NI_FEE_RATE' });

function checkNetwork(network) {
  if (!Object.hasOwn(DEFAULTS, network) || !Object.hasOwn(NETWORKS, chainOf(network))) {
    throw new Error(`Unknown network "${network}" (mainnet, testnet, regtest or playground)`);
  }
  return network;
}

function checkValue(key, value) {
  if (value === null || value === '') return null;
  if (key === 'network') return checkNetwork(value);
  if (key === 'feeRate') {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1 || n > 1000) {
      throw new Error(`feeRate must be 1 to 1000 litoshis/vB, not ${value}`);
    }
    return n;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${key} must be a URL, not "${value}"`);
  }
  // Credentials in a URL would end up in config.json and in error messages
  if (url.username || url.password) throw new Error(`Put no credentials in ${key}; use NI_RPC_USER and NI_RPC_PASS`);
  return String(value).replace(/\/+$/, '');
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`${file}: ${err.message}`);
  }
}

/**
 * Writes JSON atomically (write, then rename), mode 600.
 * @param {string} file
 * @param {unknown} value
 */
export async function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(tmp, file);
}

/**
 * The effective config: config.json, then the environment.
 * @param {{ env?: object, home?: string, network?: string }} [opts] network overrides everything (--network)
 * @returns {Promise<object>} { home, network, chain, ord, rpc, indexer, esplora, feeRate, rpcAuth, files }: chain is the
 *   network's for keys, addresses and transactions (regtest for the playground)
 */
export async function loadConfig({ env = process.env, home, network } = {}) {
  home = home ?? env.NI_HOME ?? join(homedir(), '.ni');
  const files = {
    config: join(home, 'config.json'),
    keystore: join(home, 'wallet.json'),
    journal: join(home, 'journal'),
    names: join(home, 'names.json'),
    addresses: join(home, 'addresses.json'),
  };
  const saved = await readJson(files.config, {});
  const net = checkNetwork(network ?? env.NI_NETWORK ?? saved.network ?? 'mainnet');
  const cfg = { home, network: net, chain: chainOf(net), files, ...DEFAULTS[net], ...(saved.networks?.[net] ?? {}) };
  for (const [key, name] of Object.entries(ENV)) if (env[name]) cfg[key] = checkValue(key, env[name]);
  cfg.rpcAuth = env.NI_RPC_USER || env.NI_RPC_PASS
    ? { user: env.NI_RPC_USER ?? '', password: env.NI_RPC_PASS ?? '' }
    : env.NI_RPC_COOKIE ? { cookie: env.NI_RPC_COOKIE } : null;
  return cfg;
}

/**
 * Stores one key in config.json (for the current network, except `network` itself).
 * @param {object} cfg from loadConfig
 * @param {string} key one of KEYS
 * @param {string|null} value null or '' clears it
 */
export async function setConfig(cfg, key, value) {
  if (!KEYS.includes(key)) throw new Error(`Unknown key "${key}" (${KEYS.join(', ')})`);
  const checked = checkValue(key, value);
  const saved = await readJson(cfg.files.config, {});
  if (key === 'network') saved.network = checked;
  else saved.networks = { ...saved.networks, [cfg.network]: { ...saved.networks?.[cfg.network], [key]: checked } };
  await mkdir(cfg.home, { recursive: true, mode: 0o700 });
  await writeJson(cfg.files.config, saved);
}

/**
 * The node's RPC login: NI_RPC_USER/NI_RPC_PASS, or the cookie file's "user:password".
 * @param {object} cfg
 * @returns {Promise<{ user: string, password: string }|null>}
 */
export async function rpcLogin(cfg) {
  if (!cfg.rpcAuth) return null;
  if (!cfg.rpcAuth.cookie) return cfg.rpcAuth;
  const text = (await readFile(cfg.rpcAuth.cookie, 'utf8')).trim();
  const colon = text.indexOf(':');
  if (colon < 0) throw new Error(`${cfg.rpcAuth.cookie} is not a cookie file`);
  return { user: text.slice(0, colon), password: text.slice(colon + 1) };
}

export { readJson };
