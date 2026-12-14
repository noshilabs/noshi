// ni — the journal: every signed transaction goes to $NI_HOME/journal/<txid>.json before it is sent, so a send that
// fails halfway can be retried, and a commit whose reveal never confirms can be swept back (`ni wallet recover`).
// Signed transactions are public once sent. The reveal's single-use key is never written: with it, anyone holding
// the journal could spend the commit output.

import { readdir, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson, writeJson } from './config.js';

const TXID = /^[0-9a-f]{64}$/;

/**
 * Records an inscription flow (commit + reveal) or a single transaction, keyed by its first txid.
 * @param {string} dir $NI_HOME/journal
 * @param {object} entry { kind, network, commit?: { txid, vout, value, address, tree }, reveal?: { txid }, ids?,
 *   txid?, hex: { commit?, reveal?, tx? } }
 * @returns {Promise<object>} the stored entry, with id, created and state 'signed'
 */
export async function record(dir, entry) {
  const id = entry.commit?.txid ?? entry.txid;
  if (!TXID.test(id ?? '')) throw new Error('A journal entry needs a commit or transaction txid');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stored = { id, created: new Date().toISOString(), state: 'signed', ...entry };
  await writeJson(join(dir, `${id}.json`), stored);
  return stored;
}

/**
 * Changes an entry's fields (state: 'sent', 'recovered', …).
 * @param {string} dir
 * @param {string} id
 * @param {object} patch
 */
export async function update(dir, id, patch) {
  if (!TXID.test(id)) throw new Error(`Bad journal id ${id}`);
  const file = join(dir, `${id}.json`);
  const entry = await readJson(file, null);
  if (!entry) throw new Error(`No journal entry ${id}`);
  await writeJson(file, { ...entry, ...patch, updated: new Date().toISOString() });
}

/**
 * Every entry, oldest first.
 * @param {string} dir
 * @returns {Promise<object[]>}
 */
export async function entries(dir) {
  let names;
  try {
    names = await readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const all = [];
  for (const name of names) {
    if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    all.push(await readJson(join(dir, name), null));
  }
  return all.filter(Boolean).sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
}
