// crash-ui — what an app in noshi's frame may ask of the wallet (docs/APPS.md, part 4), read from its messages. Every
// message is `{ noshiMarket: 1, type, ask, ... }` from that frame and that exact origin (appframe.tsx checks both); `ask`
// is the app's number for the request, and noshi answers it once:
//
//   { noshiMarket: 1, type: 'answer', ask, ok: true, value }    or    { ..., ok: false, error: { code, message } }
//
// The field was crashMarket while the app was called Crash. A message with either is heard, and every message noshi
// sends carries both, so a page made either way keeps working.
//
//   connect                 the address things are at, the balance, what it holds (Connect, once per app)
//   coins     { amount }    coins to buy with (AppPurse)
//   seller    { thing? }    the key a thing is sold under, and where the price goes
//   sign      { psbts, intent }    noshi's own sheet: the transactions back, signed, or why not (a purchase, a sale,
//                                  an LTC-20 listing or its cancel)
//   withdraw  { terms, listing }   the request that stops a sale (hex): the terms' txid and the listing's id
//   inscribe-transfer { tick, amount, address, contentType, body }
//                                  the Market's: an LTC-20 transfer to list, on the wallet's own review sheet; once it
//                                  is sent, { inscription, outpoint } (the reveal's i0 and :0)
//   claim     { name }      noshi's own claim flow opens
//   go        { name }      noshi opens the name
//
// Two go by the names ordinals wallets use (sats-connect), and are answered in its shapes. A page written for those
// wallets still doesn't work unchanged: the envelope is noshi's own, `intent` is required, and `signInputs`, which
// they send, is refused. Each is one of the above underneath, with every check it has:
//
//   getAccounts  { purposes? }           connect: the wallet's two accounts, [{ address, publicKey, purpose,
//                                        addressType }], `payment` and `ordinals`
//   signPsbt     { psbt, intent }        sign, of one transaction: { psbt, txid } back (txid: a purchase's, though
//                                        noshi sends nothing; sats-connect gives one only once sent). `intent` is
//                                        still asked for: the wallet signs nothing it hasn't been told the purpose
//                                        of. `signInputs` is refused (the wallet works out its own inputs itself,
//                                        and doesn't check a list yet), and so is `broadcast: true` (the app sends
//                                        what it is handed back)
//
// There is no signMessage: the one thing noshi signs that isn't a transaction is a stop to a sale it put up
// (withdraw), never words an app chooses.
//
// And two the app says of a purchase it was handed signed, which need no answer: `sent { txid }`, and
// `failed { txid, why }` (the wallet's coins are its own again).
//
// Anything else, or anything not in this shape, is no request: it is answered as such when it has a number.

import type { AppLook, Plan } from '@ni/backend/types';
import { type Ask, reason } from './approve';

export type Asked =
  | { type: 'connect'; standard: boolean }
  | { type: 'coins'; amount: number }
  | { type: 'seller'; thing: string | null }
  | { type: 'sign'; psbts: string[]; intent: unknown; standard: boolean }
  | { type: 'withdraw'; terms: string; listing: string }
  | { type: 'inscribe-transfer'; tick: string; amount: string; address: string; contentType: string; body: string }
  | { type: 'claim'; name: string }
  | { type: 'go'; name: string };

export type Told = { type: 'sent'; txid: string } | { type: 'failed'; txid: string; why: string };

/** The message types that are the wallet's: what the frame passes here, and nothing else. */
/** The fields every message noshi sends carries: the name now, and the one before it. */
export const ENVELOPE = { noshiMarket: 1, crashMarket: 1 } as const;

/** A message in the app's envelope, by either name. */
export const inEnvelope = (m: { noshiMarket?: unknown; crashMarket?: unknown }): boolean => m.noshiMarket === 1 || m.crashMarket === 1;

export const WALLET_TYPES = new Set(['connect', 'getAccounts', 'coins', 'seller', 'sign', 'signPsbt', 'withdraw', 'inscribe-transfer', 'claim', 'go', 'sent', 'failed']);

/** At most this many transactions in one request, and this long each (base64): a purchase of a few dozen lots. */
const MOST_PSBTS = 64;
const MOST_PSBT = 400_000;

const TXID = /^[0-9a-f]{64}$/;
/** An amount as decimal text, as an LTC-20 message writes it ("120", "0.5"). */
const AMOUNT = /^\d{1,40}(\.\d{1,18})?$/;
/** A transfer's body is one short JSON object: at most this long. */
const MOST_BODY = 1_000;
const SHORT = (text: unknown, most: number): text is string => typeof text === 'string' && text.length > 0 && text.length <= most;

export type Read =
  | { ask: number; asked: Asked }
  | { told: Told }
  | { ask: number; wrong: string }
  | null;

/** A wallet message as noshi takes it: a request with its number, something told, a request it won't take, or nothing
 *  at all (no number to answer). */
export function readMessage(m: Record<string, unknown>): Read {
  const { type } = m;
  if (type === 'sent' || type === 'failed') {
    if (typeof m.txid !== 'string' || !TXID.test(m.txid)) return null;
    if (type === 'sent') return { told: { type, txid: m.txid } };
    return { told: { type, txid: m.txid, why: SHORT(m.why, 300) ? m.why : 'It didn’t go through.' } };
  }
  const ask = m.ask;
  if (typeof ask !== 'number' || !Number.isSafeInteger(ask)) return null;
  const wrong = (why: string): Read => ({ ask, wrong: why });
  switch (type) {
    case 'connect':
      return { ask, asked: { type, standard: false } };
    case 'getAccounts': {
      const { purposes } = m;
      if (purposes != null && (!Array.isArray(purposes) || !purposes.every((p) => p === 'payment' || p === 'ordinals'))) {
        return wrong('getAccounts gives the payment and ordinals accounts');
      }
      return { ask, asked: { type: 'connect', standard: true } };
    }
    case 'signPsbt':
      if (!SHORT(m.psbt, MOST_PSBT)) return wrong('signPsbt needs the transaction, as a base64 PSBT');
      if (m.signInputs != null) return wrong('noshi works out which inputs are its own: leave signInputs out');
      if (m.broadcast != null && m.broadcast !== false) return wrong('noshi hands the transaction back signed: the app sends it');
      if (typeof m.intent !== 'object' || m.intent === null) return wrong('signPsbt needs what it is for (intent)');
      return { ask, asked: { type: 'sign', psbts: [m.psbt], intent: m.intent, standard: true } };
    case 'coins':
      if (typeof m.amount !== 'number' || !Number.isSafeInteger(m.amount) || m.amount < 0) return wrong('coins needs an amount in litoshis');
      return { ask, asked: { type, amount: m.amount } };
    case 'seller':
      if (m.thing != null && !SHORT(m.thing, 80)) return wrong('seller takes an inscription id');
      return { ask, asked: { type, thing: typeof m.thing === 'string' ? m.thing : null } };
    case 'sign': {
      const { psbts } = m;
      if (!Array.isArray(psbts) || psbts.length === 0 || psbts.length > MOST_PSBTS || !psbts.every((p) => SHORT(p, MOST_PSBT))) {
        return wrong('sign needs the transactions, as base64 PSBTs');
      }
      if (typeof m.intent !== 'object' || m.intent === null) return wrong('sign needs what they are for');
      return { ask, asked: { type, psbts: psbts as string[], intent: m.intent, standard: false } };
    }
    case 'withdraw':
      if (typeof m.terms !== 'string' || !TXID.test(m.terms)) return wrong('withdraw needs the txid of the terms');
      // the listing's id the Market gave the sale, which the request names beside the terms: 32 bytes, as hex
      if (typeof m.listing !== 'string' || !TXID.test(m.listing)) return wrong('withdraw needs the listing\'s id');
      return { ask, asked: { type, terms: m.terms, listing: m.listing } };
    case 'inscribe-transfer': {
      const { tick, amount, address, contentType, body } = m;
      // the wallet reads the body itself, the index's way, and writes its own (ni-core's app_inscribe_transfer)
      if (!SHORT(tick, 16) || /\s/.test(tick)) return wrong('inscribe-transfer needs the token\'s tick');
      if (typeof amount !== 'string' || !AMOUNT.test(amount)) return wrong('inscribe-transfer needs the amount, as decimal text');
      if (!SHORT(address, 100) || !/^[0-9a-z]+$/i.test(address)) return wrong('inscribe-transfer needs the address that holds the balance');
      if (!SHORT(contentType, 100)) return wrong('inscribe-transfer needs the content type of its body');
      if (!SHORT(body, MOST_BODY)) return wrong('inscribe-transfer needs the transfer\'s body');
      return { ask, asked: { type, tick, amount, address, contentType, body } };
    }
    case 'claim':
    case 'go':
      // a name, never a place of noshi's own (about:…) or a path
      if (!SHORT(m.name, 255) || /[\s:/\\]/.test(m.name)) return wrong(`${type} needs a name`);
      return { ask, asked: { type, name: m.name } };
    default:
      return wrong('noshi doesn’t know that request');
  }
}

/** What the sheets know how to draw: anything else the wallet says it does is drawn as a refusal, never as another. */
const DOES: readonly Ask['does'][] = ['buy', 'sell', 'list', 'cancel'];

/** The wallet's view as the sheet draws it, with the app's name as noshi knows it. */
export function askOf(look: AppLook, app: string): Ask {
  const { view } = look;
  const known = DOES.find((does) => does === view.does) ?? null;
  return {
    app,
    does: known ?? 'buy',
    things: view.things,
    amount: view.amount,
    fee: view.fee,
    each: view.each ?? null,
    payments: view.payments,
    ltc20: view.ltc20 ?? null,
    refused: known === null ? (view.refused ?? 'Not signed: it isn’t something this wallet knows how to sign') : view.refused,
  };
}

/**
 * The transfer a confirmed inscribe-transfer made, as the app is answered: its reveal's inscription i0 and output 0.
 * ni-core puts it there alone, at the address the app asked for; a plan that says otherwise is answered nothing.
 */
export function transferMade(plan: Plan, address: string): { inscription: string; outpoint: string } | null {
  const reveal = plan.txs.find((tx) => tx.role === 'reveal');
  if (!reveal?.txid || !TXID.test(reveal.txid) || reveal.outputs[0]?.address !== address) return null;
  return { inscription: `${reveal.txid}i0`, outpoint: `${reveal.txid}:0` };
}

/** How many times an app may be turned down in a visit before noshi stops asking the person. */
export const NOES = 3;

/** What a visit to the app has come to: the request still unanswered, how many noes, whether it connected, and
 *  every request answered already (each is answered once). */
export interface Visit {
  open: number | null;
  noes: number;
  connected: boolean;
  answered: Set<number>;
}

export const newVisit = (): Visit => ({ open: null, noes: 0, connected: false, answered: new Set() });

/** Whether a request is taken now: one at a time (`sheet`: the person is still on one), never again once turned down
 *  NOES times (for what would ask the person), and claim and go only once the app is connected. */
export function admit(visit: Visit, asked: Asked, sheet: boolean): 'ok' | 'busy' | 'muted' | 'denied' {
  if (visit.open !== null || sheet) return 'busy';
  // what may open a sheet: coins too, which offers to get the wallet ready to buy, and a transfer to inscribe
  const opens = asked.type === 'sign' || asked.type === 'connect' || asked.type === 'claim' || asked.type === 'coins' || asked.type === 'inscribe-transfer';
  if (opens && visit.noes >= NOES) return 'muted';
  if ((asked.type === 'claim' || asked.type === 'go') && !visit.connected) return 'denied';
  return 'ok';
}

/** Whether request `ask` may be answered now: true once, then never. */
export function answerOnce(visit: Visit, ask: number): boolean {
  if (visit.answered.has(ask)) return false;
  visit.answered.add(ask);
  if (visit.open === ask) visit.open = null;
  return true;
}

/** Why it wasn't signed, on the sheet, as a wallet says it: what happened and what to do, never the wallet's inner
 *  words (a plan, a passphrase, litoshis). The app is still told the wallet's own message and code. */
export const plainly = (f: { code: string; message: string }): string => {
  if (f.code === 'expired') return 'It changed, or waited too long, since you looked at it. Nothing was signed: start again on the page.';
  if (f.code === 'network') return 'noshi couldn’t reach the network to check it. Nothing was signed: try again in a moment.';
  if (f.code === 'locked') return 'The wallet is locked. Unlock it, then start again on the page.';
  if (f.code === 'denied' && f.message.startsWith('Not signed: ')) return reason(f.message);
  return f.message.replace(/passphrase/g, 'password');
};
