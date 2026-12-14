// ni-wallet — the wallet's addresses as it uses them, as ni-core does (crates/ni-core/src/addresses.rs): coins come
// in at receive(0), the address it gives out; inscriptions go to receive(1), apart from the coins, so a payment from
// another wallet never spends one by accident; each spend's change goes to a change address of its own, change(n),
// with n counting up. A wallet keeps n and the older change addresses still holding coins, per network, as $NI_HOME's
// addresses.json does:
//
//   { "<network>": { "change": 4, "live": [0, 2] } }
//
// The flows take these addresses from the caller (ctx.address, ctx.changeAddress, ctx.addresses); this only says
// which.

/** The receive index inscriptions go to. */
export const INSCRIPTIONS = 1;
/** The newest change addresses always looked at: a spend's change may still be on its way there. */
const RECENT = 3;
/** How many change addresses a wallet new to a home looks at once, as wallets restoring a phrase do. */
export const GAP = 20;

const state = (change) => ({ change: change?.change ?? 0, live: [...(change?.live ?? [])] });

/**
 * The change indices worth looking at: change(0), the live ones and the newest RECENT.
 * @param {{ change?: number, live?: number[] }} [change] a network's entry of addresses.json
 * @returns {number[]}
 */
export function watchedChange(change) {
  const { change: next, live } = state(change);
  const indices = new Set([0, ...live]);
  for (let i = Math.max(0, next - RECENT); i < next; i++) indices.add(i);
  return [...indices].sort((a, b) => a - b);
}

/**
 * Where a wallet's coins come in, where its inscriptions go, its next spend's change, and every address worth
 * looking at for coins.
 * @param {object} wallet from walletFromMnemonic
 * @param {{ change?: number, live?: number[] }} [change]
 * @returns {{ receive: string, inscriptions: string, change: string, watched: string[] }}
 */
export function walletAddresses(wallet, change) {
  const receive = wallet.receive(0).address;
  const inscriptions = wallet.receive(INSCRIPTIONS).address;
  const watched = [receive, inscriptions, ...watchedChange(change).map((i) => wallet.change(i).address)];
  return { receive, inscriptions, change: wallet.change(state(change).change).address, watched };
}

/**
 * A spend sent change to `index`: the next one goes past it.
 * @returns {{ change: number, live: number[] }}
 */
export function usedChange(change, index) {
  const s = state(change);
  return { change: Math.max(s.change, index + 1), live: [...new Set([...s.live, index])].sort((a, b) => a - b) };
}

/**
 * What a look at the watched addresses found: the indices holding something stay live, the rest are let go (the
 * newest RECENT are looked at anyway).
 * @param {Iterable<number>} holding
 * @returns {{ change: number, live: number[] }}
 */
export function seenChange(change, holding) {
  const s = state(change);
  const recent = Math.max(0, s.change - RECENT);
  return { change: s.change, live: [...new Set(holding)].filter((i) => i < recent).sort((a, b) => a - b) };
}

/**
 * The change index of one of the wallet's addresses, when it is a change address below `upTo`.
 * @returns {number|null}
 */
export function changeIndex(wallet, address, upTo) {
  for (let i = 0; i < upTo; i++) if (wallet.change(i).address === address) return i;
  return null;
}
