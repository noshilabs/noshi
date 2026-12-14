import { describe, expect, it } from 'vitest';
import type { Plan } from '@ni/backend/types';
import { admit, answerOnce, askOf, ENVELOPE, inEnvelope, NOES, newVisit, plainly, readMessage, transferMade, WALLET_TYPES } from './appasks';

const TXID = 'ab'.repeat(32);

describe('what an app may ask of the wallet', () => {
  it('hears the envelope by its name now and the one before, and answers in both', () => {
    expect(inEnvelope({ noshiMarket: 1 })).toBe(true);
    expect(inEnvelope({ crashMarket: 1 })).toBe(true);
    expect(inEnvelope({ noshiMarket: '1' })).toBe(false);
    expect(inEnvelope({})).toBe(false);
    expect(ENVELOPE).toEqual({ noshiMarket: 1, crashMarket: 1 });
  });

  it('reads each request with its number', () => {
    expect(readMessage({ type: 'connect', ask: 1 })).toEqual({ ask: 1, asked: { type: 'connect', standard: false } });
    expect(readMessage({ type: 'coins', ask: 2, amount: 50_000 })).toEqual({ ask: 2, asked: { type: 'coins', amount: 50_000 } });
    expect(readMessage({ type: 'seller', ask: 3 })).toEqual({ ask: 3, asked: { type: 'seller', thing: null } });
    expect(readMessage({ type: 'sign', ask: 4, psbts: ['cHNidP8='], intent: { buy: {} } }))
      .toEqual({ ask: 4, asked: { type: 'sign', psbts: ['cHNidP8='], intent: { buy: {} }, standard: false } });
    expect(readMessage({ type: 'withdraw', ask: 5, terms: TXID, listing: TXID })).toEqual({ ask: 5, asked: { type: 'withdraw', terms: TXID, listing: TXID } });
    expect(readMessage({ type: 'go', ask: 6, name: 'moon.ltc' })).toEqual({ ask: 6, asked: { type: 'go', name: 'moon.ltc' } });
  });

  it('takes the names ordinals wallets use as the same requests, with the same checks', () => {
    expect(readMessage({ type: 'getAccounts', ask: 1, purposes: ['payment', 'ordinals'] }))
      .toEqual({ ask: 1, asked: { type: 'connect', standard: true } });
    expect(readMessage({ type: 'getAccounts', ask: 1 })).toEqual({ ask: 1, asked: { type: 'connect', standard: true } });
    expect(readMessage({ type: 'getAccounts', ask: 1, purposes: ['stacks'] })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'signPsbt', ask: 2, psbt: 'cHNidP8=', intent: { buy: {} }, broadcast: false }))
      .toEqual({ ask: 2, asked: { type: 'sign', psbts: ['cHNidP8='], intent: { buy: {} }, standard: true } });
    // what is for is never left out, the inputs are the wallet's to find, and the app sends it
    expect(readMessage({ type: 'signPsbt', ask: 2, psbt: 'cHNidP8=' })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'signPsbt', ask: 2, psbt: 'cHNidP8=', intent: {}, signInputs: { a: [0] } })).toMatchObject({ wrong: /signInputs/ });
    expect(readMessage({ type: 'signPsbt', ask: 2, psbt: 'cHNidP8=', intent: {}, broadcast: true })).toMatchObject({ wrong: /app sends it/ });
    expect(readMessage({ type: 'signMessage', ask: 3, message: 'hello' })).toMatchObject({ wrong: expect.any(String) });
    // muted and busy the same as by its own name
    const visit = newVisit();
    visit.noes = NOES;
    const read = readMessage({ type: 'signPsbt', ask: 4, psbt: 'cHNidP8=', intent: {} });
    expect(read && 'asked' in read && admit(visit, read.asked, false)).toBe('muted');
  });

  it('answers a request it won’t take, and ignores what has no number to answer', () => {
    expect(readMessage({ type: 'coins', ask: 1, amount: -1 })).toMatchObject({ ask: 1, wrong: expect.any(String) });
    expect(readMessage({ type: 'coins', ask: 1, amount: 1.5 })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'sign', ask: 1, psbts: [], intent: {} })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'sign', ask: 1, psbts: [7], intent: {} })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'sign', ask: 1, psbts: ['x'] })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'withdraw', ask: 1, terms: 'not a txid' })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'withdraw', ask: 1, terms: TXID })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'claim', ask: 1, name: 'two words' })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'spend', ask: 1 })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'connect' })).toBeNull();
    expect(readMessage({ type: 'connect', ask: '1' })).toBeNull();
  });

  it('reads the Market\'s transfer to inscribe, and leaves its body for the wallet to read', () => {
    const asked = { tick: 'nosh', amount: '120', address: 'rltc1pthings', contentType: 'text/plain;charset=utf-8', body: '{"p":"ltc-20","op":"transfer","tick":"nosh","amt":"120"}' };
    expect(WALLET_TYPES.has('inscribe-transfer')).toBe(true);
    expect(readMessage({ type: 'inscribe-transfer', ask: 7, ...asked })).toEqual({ ask: 7, asked: { type: 'inscribe-transfer', ...asked } });
    expect(readMessage({ type: 'inscribe-transfer', ask: 7, ...asked, amount: 120 })).toMatchObject({ wrong: /decimal text/ });
    expect(readMessage({ type: 'inscribe-transfer', ask: 7, ...asked, amount: '-1' })).toMatchObject({ wrong: /decimal text/ });
    expect(readMessage({ type: 'inscribe-transfer', ask: 7, ...asked, tick: '' })).toMatchObject({ wrong: /tick/ });
    expect(readMessage({ type: 'inscribe-transfer', ask: 7, ...asked, address: 'not an address' })).toMatchObject({ wrong: /address/ });
    expect(readMessage({ type: 'inscribe-transfer', ask: 7, ...asked, body: 'x'.repeat(1_001) })).toMatchObject({ wrong: /body/ });
    // it opens a sheet, so it is muted after the noes like the others that do
    const visit = newVisit();
    const read = readMessage({ type: 'inscribe-transfer', ask: 8, ...asked });
    expect(read && 'asked' in read && admit(visit, read.asked, false)).toBe('ok');
    visit.noes = NOES;
    expect(read && 'asked' in read && admit(visit, read.asked, false)).toBe('muted');
  });

  it('answers the transfer it made: the reveal\'s i0 and :0, and only where the app asked', () => {
    const reveal = { role: 'reveal', txid: TXID, vsize: 150, fee: 300, inputs: [], outputs: [{ address: 'rltc1pthings', value: 10_000, kind: 'postage' }] };
    const plan = { txs: [{ ...reveal, role: 'commit', txid: 'cd'.repeat(32) }, reveal] } as unknown as Plan;
    expect(transferMade(plan, 'rltc1pthings')).toEqual({ inscription: `${TXID}i0`, outpoint: `${TXID}:0` });
    expect(transferMade(plan, 'rltc1pelsewhere')).toBeNull();
    expect(transferMade({ txs: [reveal].map((t) => ({ ...t, txid: undefined })) } as unknown as Plan, 'rltc1pthings')).toBeNull();
  });

  it('hears what became of a purchase it was handed', () => {
    expect(readMessage({ type: 'sent', txid: TXID })).toEqual({ told: { type: 'sent', txid: TXID } });
    expect(readMessage({ type: 'failed', txid: TXID, why: 'The seller moved it.' }))
      .toEqual({ told: { type: 'failed', txid: TXID, why: 'The seller moved it.' } });
    expect(readMessage({ type: 'failed', txid: TXID })).toMatchObject({ told: { why: 'It didn’t go through.' } });
    expect(readMessage({ type: 'sent', txid: 'nope' })).toBeNull();
  });

  it('draws the wallet’s view, never the app’s, and something it can’t read as a refusal', () => {
    const view = { does: 'buy' as const, things: [{ id: 'i0', label: 'moon.ltc' }], amount: 51_000, fee: 1_000, payments: [], refused: null };
    expect(askOf({ id: 'ask-1', view }, 'Market')).toMatchObject({ app: 'Market', does: 'buy', amount: 51_000, refused: null });
    const unknown = askOf({ id: 'ask-2', view: { ...view, does: null, refused: null } }, 'Market');
    expect(unknown.refused).toMatch(/isn’t something this wallet knows how to sign/);
    // a listing and its end are drawn as themselves, with the transfer the wallet checked
    const ltc20 = { tick: 'nosh', amount: '120' };
    expect(askOf({ id: 'ask-3', view: { ...view, does: 'list', amount: 49_000_000, fee: 0, ltc20 } }, 'Market')).toMatchObject({ does: 'list', ltc20, refused: null });
    expect(askOf({ id: 'ask-4', view: { ...view, does: 'cancel', amount: 0, fee: 222, ltc20 } }, 'Market')).toMatchObject({ does: 'cancel', fee: 222, refused: null });
    // something newer than these sheets is never drawn as one of them
    const newer = askOf({ id: 'ask-5', view: { ...view, does: 'offer' as never, refused: null } }, 'Market');
    expect(newer.refused).toMatch(/isn’t something this wallet knows how to sign/);
  });
});

describe('the channel’s rules for a visit', () => {
  it('answers each request once', () => {
    const visit = newVisit();
    visit.open = 4;
    expect(answerOnce(visit, 4)).toBe(true);
    expect(visit.open).toBeNull();
    expect(answerOnce(visit, 4)).toBe(false);
  });

  it('takes one request at a time, nothing while the person decides, and stops asking after the noes', () => {
    const visit = newVisit();
    const sign = { type: 'sign' as const, psbts: ['x'], intent: {}, standard: false };
    expect(admit(visit, sign, false)).toBe('ok');
    expect(admit(visit, sign, true)).toBe('busy');
    visit.open = 1;
    expect(admit(visit, { type: 'coins', amount: 1 }, false)).toBe('busy');
    visit.open = null;
    visit.noes = NOES;
    expect(admit(visit, sign, false)).toBe('muted');
    expect(admit(visit, { type: 'connect', standard: false }, false)).toBe('muted');
    // coins may offer to get the wallet ready to buy, so it is muted too; reading the key to sell under asks nothing
    expect(admit(visit, { type: 'coins', amount: 1 }, false)).toBe('muted');
    expect(admit(visit, { type: 'seller', thing: null }, false)).toBe('ok');
  });

  it('opens a claim or a name only for an app that connected, and never a place of noshi’s own', () => {
    const visit = newVisit();
    expect(admit(visit, { type: 'go', name: 'moon.ltc' }, false)).toBe('denied');
    expect(admit(visit, { type: 'claim', name: 'moon.ltc' }, false)).toBe('denied');
    visit.connected = true;
    expect(admit(visit, { type: 'go', name: 'moon.ltc' }, false)).toBe('ok');
    expect(readMessage({ type: 'go', ask: 1, name: 'about:settings' })).toMatchObject({ wrong: expect.any(String) });
    expect(readMessage({ type: 'go', ask: 1, name: 'moon.ltc/../x' })).toMatchObject({ wrong: expect.any(String) });
  });

  it('says why something wasn’t signed as a wallet says it, never in the wallet’s inner words', () => {
    expect(plainly({ code: 'expired', message: 'This plan is out of date (it is more than 30 minutes old); plan it again' }))
      .toMatch(/^It changed, or waited too long, since you looked at it\. Nothing was signed/);
    expect(plainly({ code: 'denied', message: 'Not signed: it would take 50004213 litoshis from this wallet, not the 50000912 litoshis it says' }))
      .toBe('It would take 0.50004213 LTC from this wallet, not the 0.50000912 LTC it says.');
    expect(plainly({ code: 'denied', message: 'Wrong passphrase' })).toBe('Wrong password');
    expect(plainly({ code: 'invalid', message: 'Buying and selling through apps isn’t open on Litecoin mainnet yet' })).toMatch(/^Buying and selling/);
  });
});
