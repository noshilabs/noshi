import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type Ask, Approve, perToken, Ready } from './approve';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the sheets, as they are drawn', () => {
  it('asks to get ready to buy in the owner’s words, with the plan’s own fee and where the request comes from', () => {
    const html = renderToStaticMarkup(
      <Ready app="Market" where="127.0.0.1:4810 · Litecoin Regtest" fee={197} busy={false} onMake={() => {}} onClose={() => {}} />,
    );
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('Market asks');
    expect(text).toContain('127.0.0.1:4810 · Litecoin Regtest');
    expect(text).toContain('Get ready to buy');
    expect(text).toContain('noshi puts two small coins aside in this wallet. A purchase puts them in front, so what you buy lands in your wallet whole. You pay only the network fee, about 0.00000197 LTC. The coins stay yours.');
    expect(text).toContain('Cancel');
    expect(text).toContain('Make Them');
    // no password asked for until the wallet says it needs one
    expect(html).not.toContain('type="password"');
  });

  it('asks for the password when the wallet is locked, and says why it didn’t go', () => {
    const html = renderToStaticMarkup(
      <Ready app="Market" fee={197} busy={false} password="unlock" failed="noshi couldn’t reach the network." onMake={() => {}} onClose={() => {}} />,
    );
    expect(html).toContain('type="password"');
    expect(html).toContain('The wallet is locked. Type your password to unlock it.');
    expect(html).toContain('noshi couldn’t reach the network.');
  });

  it('says it is real money on mainnet, and only there', () => {
    const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const ready = (real: boolean) => text(renderToStaticMarkup(
      <Ready app="Market" fee={197} busy={false} real={real} onMake={() => {}} onClose={() => {}} />,
    ));
    expect(ready(true)).toContain('Real money: this can’t be undone. The network fee is paid once it is sent.');
    expect(ready(false)).not.toContain('Real money');
    const ask: Ask = {
      app: 'Market', does: 'buy', things: [{ id: 'a'.repeat(64) + 'i0', label: 'moon.ltc' }], amount: 50_000_912, fee: 912,
      payments: [], refused: null,
    };
    const buy = (real: boolean) => text(renderToStaticMarkup(
      <Approve ask={ask} real={real} step="review" onConfirm={() => {}} onClose={() => {}} />,
    ));
    expect(buy(true)).toContain('Real money: this can’t be undone. Once it is sent, nobody can take it back.');
    expect(buy(true)).toContain('Pay 0.50000912 LTC');
    expect(buy(false)).not.toContain('Real money');
  });
});

describe('an LTC-20 listing and its end, each on its own sheet', () => {
  const transfer = { id: `${'7'.repeat(64)}i0`, label: '120 nosh' };
  const ltc20 = { tick: 'nosh', amount: '120' };
  const list: Ask = { app: 'Market', does: 'list', things: [transfer], amount: 49_000_000, fee: 0, payments: [], ltc20, refused: null };
  const cancel: Ask = { app: 'Market', does: 'cancel', things: [transfer], amount: 0, fee: 222, payments: [], ltc20, refused: null };
  const draw = (ask: Ask, step: Parameters<typeof Approve>[0]['step'], real = false) =>
    text(renderToStaticMarkup(<Approve ask={ask} real={real} step={step} where="127.0.0.1:4810 · Litecoin Regtest" onConfirm={() => {}} onClose={() => {}} />));

  it('lists a transfer for what the seller gets, and says nothing moves until someone buys', () => {
    const sheet = draw(list, 'review');
    expect(sheet).toContain('List 120 nosh');
    expect(sheet).toContain('You get, when it sells 0.49 LTC');
    expect(sheet).toContain('For each nosh about 0.00408333 LTC');
    expect(sheet).toContain('You pay now nothing');
    expect(sheet).toContain('when someone buys 120 nosh, the buyer pays you 0.49 LTC, after Market’s fee.');
    expect(sheet).toContain('Nothing moves until someone buys it');
    expect(sheet).toContain('costs a small network fee');
    expect(sheet).toContain('127.0.0.1:4810 · Litecoin Regtest');
    // never the purchase's or the co-signed sale's words
    expect(sheet).not.toMatch(/Pay |Put It Up for Sale|Total /);
    expect(draw(list, 'review', true)).toContain('Real money: this can’t be undone. Once someone buys it, the sale can’t be taken back.');
    expect(perToken({ ...list, amount: 100 })).toBeNull();
    expect(perToken({ ...list, amount: 1_200 })).toBe('0.0000001 LTC');
  });

  it('ends a listing for a small network fee, with the amount, and says the transfer comes back', () => {
    const sheet = draw(cancel, 'review');
    expect(sheet).toContain('End the listing of 120 nosh');
    expect(sheet).toContain('The network takes 0.00000222 LTC');
    expect(sheet).toContain('It costs a small network fee, 0.00000222 LTC, out of the transfer’s own coin.');
    expect(sheet).toContain('it sends the transfer back to your own address, and that ends the listing.');
    expect(sheet).toContain('Once it is in a block, the 120 nosh are yours to use again.');
    expect(sheet).toContain('Keep Listing');
    expect(sheet).toContain('End Listing');
    expect(sheet).not.toMatch(/Pay |Put It Up for Sale|You get, when it sells/);
    expect(draw(cancel, 'review', true)).toContain('Real money: this can’t be undone. The network fee is paid once it is sent.');
  });

  it('says what became of each, never with a purchase\'s or a sale\'s receipt', () => {
    const listed = draw(list, 'done');
    expect(listed).toContain('Listing 120 nosh');
    expect(listed).toContain('Signed: Market lists it');
    expect(listed).toContain('You get 0.49 LTC when it sells');
    expect(listed).toContain('Nothing has moved');
    expect(listed).not.toMatch(/Paid|is yours|up for sale/i);
    expect(draw(cancel, 'sending')).toContain('Approved: Market is sending it');
    const ended = draw(cancel, 'done');
    expect(ended).toContain('The listing of 120 nosh ended');
    expect(ended).toContain('Sent back to you, for 0.00000222 LTC');
    expect(ended).not.toMatch(/Paid|up for sale/i);
  });

  it('draws the wallet\'s refusal of either, with nothing that signs', () => {
    const refused = draw({ ...list, refused: 'Not signed: by the index it moves 1,000 nosh, not the 120 it says' }, 'review');
    expect(refused).toContain('noshi won’t sign this By the index it moves 1,000 nosh, not the 120 it says. Close');
    expect(refused).not.toMatch(/List 120 nosh|End Listing/);
  });
});
