// The mock is what every screenshot and demo shows, so its plans must add up like ni-core's: each kind of plan is
// checked with planProblems, and a claim is walked from commit to final.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockBackend } from './mock';
import { TOOLBAR_FOLDER } from './types';
import { planProblems, planTotals } from '../lib/plan';
import { keepList } from '../lib/rings';
import { base64 } from '../lib/preview';

const enc = new TextEncoder();
let b: MockBackend;

beforeEach(() => {
  b = new MockBackend({ blockMs: 0, latencyMs: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('mock plans add up', () => {
  it('claims a name in two transactions, sent together', async () => {
    const p = await b.planNameClaim({ name: 'maya' });
    expect(p.summary[0]).toBe('Claim maya.ltc');
    expect(p.txs.map((t) => t.role)).toEqual(['commit', 'reveal']);
    expect(p.blocks).toBe(1);
    // free: the network fee and the postage, nothing else
    expect(p.fees.tip).toBe(0);
    expect(p.payments).toBeUndefined();
    expect(p.fees.total).toBe(p.fees.network + p.fees.postage);
    expect(p.fees.postage).toBe(10_000);
    expect(planProblems(p)).toEqual([]);
  });

  it('publishes only what changed and reuses the rest', async () => {
    const p = await b.planPublish({ id: 'site_home', message: 'New marquee' });
    expect(planProblems(p)).toEqual([]);
    expect(p.inscriptions.map((i) => i.path ?? i.op)).toEqual(['commit', 'index.html']);
    expect(p.reused.map((r) => r.path).sort()).toEqual(['about.html', 'css/style.css', 'favicon.ico', 'guestbook.html', 'img/bg.gif']);
    expect(p.txs[1]!.inputs[0]!.kind).toBe('parent');
    expect(p.fees.postage).toBe(10_000); // the root goes back with its own postage: only the new output counts
  });

  it('restores a version by inscribing only the version', async () => {
    const p = await b.planRestore({ id: 'site_home', version: 1 });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('site.restore');
    expect(p.inscriptions).toHaveLength(1);
    expect(p.reused).toHaveLength(5);
  });

  it('publishes a new site with its root first, then points a name at it', async () => {
    const site = await b.createSite({ title: 'Pixels & Co', from: { kind: 'template', template: 'home' } });
    expect(site.root).toBe(null);
    expect(site.files).toBe(6);
    // the template takes the site's own title
    expect((await b.readFile({ id: site.id, path: 'index.html' })).text).toContain('<title>Pixels &#38; Co</title>');
    const p = await b.planPublish({ id: site.id, message: 'First version', pointName: 'alice.ltc' });
    expect(p.txs.map((t) => t.role)).toEqual(['commit', 'reveal', 'commit', 'reveal', 'commit', 'reveal']);
    expect(planProblems(p)).toEqual([]);
  });

  it('sends an amount with change, and everything without', async () => {
    const to = (await b.wallet())!.receiveAddress.replace(/.$/, 'q');
    const p = await b.planSend({ to, amount: 1_000_000 });
    expect(planProblems(p)).toEqual([]);
    expect(planTotals(p).payment).toBe(1_000_000);
    const all = await b.planSend({ to, amount: 'all' });
    expect(planProblems(all)).toEqual([]);
    expect(all.txs[0]!.outputs.map((o) => o.kind)).toEqual(['payment']);
    expect(planTotals(all).spend).toBe((await b.wallet())!.balance.spendable);
  });

  it('keeps what a spend did with money, for the history', async () => {
    const to = (await b.wallet())!.receiveAddress.replace(/.$/, 'q');
    const p = await b.planSend({ to, amount: 1_000_000 });
    const op = await b.confirm({ planId: p.id });
    const listed = (await b.operations({})).find((o) => o.id === op.id)!;
    expect(listed.money).toEqual({ spent: p.fees.total, fee: p.fees.network, paid: 1_000_000, to });
  });

  it('transfers, sets, inscribes and makes webrings', async () => {
    const to = (await b.wallet())!.receiveAddress.replace(/.$/, 'q');
    const plans = await Promise.all([
      b.planNameTransfer({ name: 'alice.ltc', to }),
      b.planNameSet({ name: 'alice.ltc', site: null, records: { ltc: to } }),
      b.planInscribe({ files: [{ name: 'a.txt', contentType: 'text/plain', base64: base64(enc.encode('hello')) }, { name: 'b.txt', contentType: 'text/plain', base64: base64(enc.encode('world')) }], layout: 'together' }),
      b.planInscribe({ files: [{ name: 'a.txt', contentType: 'text/plain', base64: base64(enc.encode('hello')) }], parents: [(await b.names())[0]!.registrationId] }),
      b.planRingCreate({ title: 'Pixel ring', members: ['alice.ltc'] }),
    ]);
    for (const p of plans) expect(planProblems(p), p.kind).toEqual([]);
    expect(planTotals(plans[0]!).spend).toBe(plans[0]!.fees.network); // the name's postage moves with it
  });

  it('lets a ring\'s keeper rename it and add a site that has not asked', async () => {
    vi.useFakeTimers();
    await b.confirm({ planId: (await b.planRingCreate({ title: 'Retro Web', members: [] })).id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    const ring = (await b.webrings()).find((r) => r.title === 'Retro Web')!;
    expect(ring.mine).toBe(true);
    const renamed = await b.planRingUpdate({ ring: ring.id, title: 'Retro Web Ring', members: [] });
    expect(renamed.kind).toBe('ring.update');
    expect(planProblems(renamed)).toEqual([]);
    await b.confirm({ planId: renamed.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    expect((await b.webrings()).find((r) => r.id === ring.id)!.title).toBe('Retro Web Ring');
    // a site that never asked: listed by the ring, in once it lists the ring back
    await b.confirm({ planId: (await b.planRingUpdate({ ring: ring.id, title: 'Retro Web Ring', members: ['pixel.ltc'] })).id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    expect((await b.rings()).find((r) => r.id === ring.id)!.members).toEqual(['pixel.ltc']);
    expect((await b.webrings()).find((r) => r.id === ring.id)!.members.map((m) => m.name)).toEqual([]);
  });

  it('keeps a webring it made: its keeper can take a site out again', async () => {
    vi.useFakeTimers();
    const p = await b.planRingCreate({ title: 'Retro Web', members: ['alice.ltc'] });
    await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    const ring = (await b.webrings()).find((r) => r.title === 'Retro Web')!;
    expect(ring).toMatchObject({ mine: true, neighborhood: false });
    const update = await b.planRingUpdate({ ring: ring.id, title: ring.title, members: [] });
    expect(planProblems(update)).toEqual([]);
    expect(update.txs[1]!.inputs[0]!.kind).toBe('parent');
  });

  it('claims names in bulk, leaving out the taken ones, and inscribes a delegate', async () => {
    vi.useFakeTimers();
    const p = await b.planNamesClaim({ names: ['Maya', 'alice.ltc', 'zed.litecoin', 'maya.ltc'] });
    expect(p.summary[0]).toBe('Claim 2 names');
    expect(p.summary.some((line) => line.includes('alice.ltc'))).toBe(true);
    expect(p.inscriptions).toHaveLength(2);
    expect(p.fees.postage).toBe(20_000);
    expect(p.fees.tip).toBe(0);
    expect(planProblems(p)).toEqual([]);
    await expect(b.planNamesClaim({ names: ['alice.ltc'] })).rejects.toMatchObject({ code: 'conflict' });
    await expect(b.planNamesClaim({ names: [] })).rejects.toMatchObject({ code: 'invalid' });
    await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    const mine = (await b.names()).filter((n) => ['maya.ltc', 'zed.litecoin'].includes(n.name));
    expect(mine.map((n) => n.state)).toEqual(['registered', 'registered']);
    expect(new Set(mine.map((n) => n.registrationId)).size).toBe(2);

    const id = mine[0]!.registrationId;
    const d = await b.planInscribe({ files: [{ name: 'delegate', contentType: '', base64: '', delegate: id }], compression: 'none' });
    expect(d.inscriptions).toHaveLength(1);
    expect(planProblems(d)).toEqual([]);
  });

  it('refuses what ni-core refuses', async () => {
    await expect(b.planNameClaim({ name: 'alice.ltc' })).rejects.toMatchObject({ code: 'conflict' });
    await expect(b.planSend({ to: 'ltc1qnope', amount: 5000 })).rejects.toMatchObject({ code: 'invalid' });
    const addr = (await b.wallet())!.receiveAddress;
    await expect(b.planSend({ to: addr, amount: 10_000_000_000 })).rejects.toMatchObject({ code: 'insufficient-funds' });
    await b.lock();
    await expect(b.planNameClaim({ name: 'zzz' })).rejects.toMatchObject({ code: 'locked' });
  });

  it('explains the waiting agent request with the allowance', async () => {
    const [r] = await b.requests();
    expect(r!.state).toBe('waiting');
    expect(planProblems(r!.plan)).toEqual([]);
    expect(r!.reason).toMatch(/over what is left of today's budget/);
  });
});

describe('mock operations', () => {
  it('walks a claim to its block, where it is yours, and on to final', async () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    b.subscribe((e) => {
      if (e.type === 'operation' && e.operation.name === 'maya.ltc') seen.push(e.operation.state);
    });
    const p = await b.planNameClaim({ name: 'maya' });
    const op = await b.confirm({ planId: p.id });
    expect(op.state).toBe('signed');
    await vi.advanceTimersByTimeAsync(1000);
    expect((await b.names()).find((n) => n.name === 'maya.ltc')?.state).toBe('claiming');
    b.mine(); // commit and reveal in a block: yours
    expect((await b.names()).find((n) => n.name === 'maya.ltc')?.state).toBe('registered');
    b.mine(5);
    expect(seen).toEqual(['signed', 'revealed', 'confirmed', 'final']);
    await expect(b.confirm({ planId: p.id })).rejects.toMatchObject({ code: 'expired' });
  });

  it('mints and sends runes, one rune a send, the rest back to the inscription address', async () => {
    vi.useFakeTimers();
    const info = await b.runeInfo({ rune: 'demo.rune' });
    expect(info).toMatchObject({ name: 'DEMO•RUNE', mintable: true, perMint: '100', divisibility: 0 });
    await expect(b.planRuneMint({ rune: 'CLOSED•DEMO•RUNE' })).rejects.toMatchObject({ code: 'invalid' });
    const mint = await b.planRuneMint({ rune: info.id });
    expect(mint.kind).toBe('rune.mint');
    expect(planProblems(mint)).toEqual([]);
    expect(mint.txs[0]!.outputs.map((o) => o.kind)).toContain('runestone');
    await b.confirm({ planId: mint.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.tokens()).runes!.find((r) => r.name === 'DEMO•RUNE')!.amount).toBe('1350');
    const to = await b.receiveAddress({});
    await expect(b.planRuneSend({ rune: 'DEMO•RUNE', amount: '2000', to })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planRuneSend({ rune: 'DEMO•RUNE', amount: '1.5', to })).rejects.toMatchObject({ code: 'invalid' });
    const send = await b.planRuneSend({ rune: 'DEMO•RUNE', amount: '350', to });
    expect(planProblems(send)).toEqual([]);
    const tx = send.txs[0]!;
    // ord's layout: the runestone, the runes' change back, the recipient, the change
    expect(tx.outputs.slice(0, 3).map((o) => o.kind)).toEqual(['runestone', 'postage', 'postage']);
    expect(tx.outputs[2]!.address).toBe(to);
    expect(tx.inputs[0]!.kind).toBe('parent');
    expect(send.summary[2]).toContain('1000 DEMO•RUNE');
    await b.confirm({ planId: send.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.tokens()).runes!.find((r) => r.name === 'DEMO•RUNE')!.amount).toBe('1000');
  });

  it("sends one rune to several in one transaction, as ord splits it: an output each, from output 2 in order", async () => {
    vi.useFakeTimers();
    const to = await b.receiveAddress({});
    const other = await b.receiveAddress({ fresh: true });
    // ni-core's refusals, a recipient named by its place; the demo holds 1,250 DEMO•RUNE
    await expect(b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: [] })).rejects.toThrow('Name someone to send DEMO•RUNE to');
    await expect(b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: [{ to, amount: '1' }, { to, amount: '0' }] })).rejects.toThrow('Recipient 2: "0" is not a positive amount');
    await expect(b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: [{ to, amount: '1' }, { to, amount: '1.5' }] })).rejects.toThrow('Recipient 2: DEMO•RUNE has 0 decimals');
    await expect(b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: [{ to, amount: '1' }, { to: 'ltc1nope', amount: '1' }] })).rejects.toThrow('Recipient 2: "ltc1nope" is not a valid address');
    await expect(b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: [{ to, amount: '1000' }, { to: other, amount: '251' }] }))
      .rejects.toThrow('Not enough DEMO•RUNE: the 2 recipients get 1251 DEMO•RUNE together, and this wallet holds 1250 DEMO•RUNE');
    // 840000:3 with one-byte amounts: 18 fit the 83 bytes, the 19th doesn't
    const many = (n: number) => Array.from({ length: n }, () => ({ to, amount: '1' }));
    expect(planProblems(await b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: many(18) }))).toEqual([]);
    await expect(b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: many(19) })).rejects.toThrow(/Too many recipients for one transaction: its runestone would be 85 bytes/);

    const p = await b.planRuneSendBatch({ rune: 'DEMO•RUNE', recipients: [{ to, amount: '100' }, { to: other, amount: '250' }, { to, amount: '1' }] });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('rune.send');
    expect(p.fees.tip).toBe(0);
    expect(p.fees.postage).toBe(30_000);
    const tx = p.txs[0]!;
    // the runestone, the rest back to the inscription address, each recipient in order, the change
    expect(tx.outputs.slice(0, 5).map((o) => o.kind)).toEqual(['runestone', 'postage', 'postage', 'postage', 'postage']);
    expect(tx.outputs.slice(2, 5).map((o) => o.address)).toEqual([to, other, to]);
    expect(p.summary[0]).toBe('Send 351 DEMO•RUNE to 3 recipients in one transaction, an output each');
    expect(p.summary[2]).toBe(`  output 3  250 DEMO•RUNE to ${other}`);
    expect(p.summary.find((l) => l.trim().startsWith('back'))).toContain('899 DEMO•RUNE');
    expect(p.summary.find((l) => l.trim().startsWith('postage'))).toContain('(10,000 to each recipient)');
    await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.tokens()).runes!.find((r) => r.name === 'DEMO•RUNE')!.amount).toBe('899');
  });

  it('deploys, mints and transfers LTC-20 in its two steps', async () => {
    vi.useFakeTimers();
    expect(await b.ltc20Token({ tick: 'nosh' })).toBeNull();
    await expect(b.ltc20Token({ tick: 'toolong' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planLtc20({ op: 'deploy', tick: 'demo', max: '1' })).rejects.toMatchObject({ code: 'invalid' });
    const deploy = await b.planLtc20({ op: 'deploy', tick: 'NOSH', max: '21000000', lim: '1000', dec: 8 });
    expect(planProblems(deploy)).toEqual([]);
    expect(deploy.summary[0]).toBe('Deploy the LTC-20 token nosh');
    expect(deploy.summary.find((l) => l.includes('message'))).toContain('{"p":"ltc-20","op":"deploy","tick":"nosh","max":"21000000","lim":"1000","dec":8}');
    await b.confirm({ planId: deploy.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect(await b.ltc20Token({ tick: 'nosh' })).toMatchObject({ max: '21000000', lim: '1000', dec: 8 });
    await expect(b.planLtc20({ op: 'mint', tick: 'nosh', amt: '1001' })).rejects.toMatchObject({ code: 'invalid' });
    const mint = await b.planLtc20({ op: 'mint', tick: 'nosh', amt: '1000' });
    await b.confirm({ planId: mint.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.ltc20Wallet()).balances.find((x) => x.tick === 'nosh')).toMatchObject({ available: '1000', transferable: '0' });
    // step 1: the amount is set aside in a transfer inscription at the inscription address
    await expect(b.planLtc20({ op: 'transfer', tick: 'nosh', amt: '1000.5' })).rejects.toMatchObject({ code: 'invalid' });
    const one = await b.planLtc20({ op: 'transfer', tick: 'nosh', amt: '400' });
    expect(one.summary[0]).toBe('Inscribe a transfer of 400 nosh (step 1 of 2)');
    await b.confirm({ planId: one.id });
    const waiting = (await b.ltc20Wallet()).transfers.find((t) => t.tick === 'nosh')!;
    expect(waiting.state).toBe('inscribing');
    const to = await b.receiveAddress({});
    await expect(b.planLtc20Send({ inscription: waiting.inscription, to })).rejects.toMatchObject({ code: 'invalid' });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.ltc20Wallet()).transfers.find((t) => t.tick === 'nosh')!.state).toBe('ready');
    // step 2: the inscription goes to output 0 at the recipient, and the amount with it
    const two = await b.planLtc20Send({ inscription: waiting.inscription, to });
    expect(planProblems(two)).toEqual([]);
    expect(two.summary[0]).toBe(`Send 400 nosh to ${to} (step 2 of 2)`);
    expect(two.txs[0]!.inputs[0]!.outpoint).toBe(`${waiting.inscription.slice(0, 64)}:0`);
    expect(two.txs[0]!.outputs[0]!.address).toBe(to);
    await b.confirm({ planId: two.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    const after = await b.ltc20Wallet();
    expect(after.transfers.find((t) => t.tick === 'nosh')).toBeUndefined();
    expect(after.balances.find((x) => x.tick === 'nosh')).toMatchObject({ available: '600', transferable: '0' });
  });

  it('inscribes several LTC-20 transfers at once, each on its own output, each sent on its own', async () => {
    vi.useFakeTimers();
    // the demo holds 3,000 demo available
    await expect(b.planLtc20TransferBatch({ tick: 'demo', amounts: [] })).rejects.toThrow(/one or more/);
    await expect(b.planLtc20TransferBatch({ tick: 'demo', amounts: ['100', '0'] })).rejects.toThrow(/Transfer 2 of 2/);
    await expect(b.planLtc20TransferBatch({ tick: 'demo', amounts: ['2000', '1500'] })).rejects.toThrow(/take together/);
    await expect(b.planLtc20TransferBatch({ tick: 'nope', amounts: ['1'] })).rejects.toThrow(/Nobody has deployed/);
    const p = await b.planLtc20TransferBatch({ tick: 'DEMO', amounts: ['100', '250.5', '400'] });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('inscribe');
    expect(p.summary[0]).toBe('Inscribe 3 transfers of demo at once, 750.5 in all (step 1 of 2)');
    expect(p.summary).toContain('  output 1  250.5 demo  {"p":"ltc-20","op":"transfer","tick":"demo","amt":"250.5"}');
    expect(p.summary.find((l) => l.trim().startsWith('next'))).toContain('step 2, in Tokens');
    // transfer k alone on output k, all at the inscription address
    const reveal = p.txs[1]!;
    expect(reveal.outputs).toHaveLength(3);
    expect(new Set(reveal.outputs.map((o) => o.address)).size).toBe(1);
    expect(p.inscriptions.map((i) => i.id)).toEqual([0, 1, 2].map((k) => `${reveal.txid}i${k}`));
    await b.confirm({ planId: p.id });
    let w = await b.ltc20Wallet();
    expect(w.balances.find((x) => x.tick === 'demo')).toMatchObject({ available: '2249.5', transferable: '1750.5' });
    expect(w.transfers.filter((t) => t.state === 'inscribing').map((t) => t.amount)).toEqual(['100', '250.5', '400']);
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    w = await b.ltc20Wallet();
    expect(w.transfers.filter((t) => t.inscription.startsWith(reveal.txid!)).every((t) => t.state === 'ready')).toBe(true);
    // each goes on its own, as one transfer does
    const to = await b.receiveAddress({});
    const two = await b.planLtc20Send({ inscription: `${reveal.txid}i1`, to });
    expect(two.summary[0]).toBe(`Send 250.5 demo to ${to} (step 2 of 2)`);
    expect(two.txs[0]!.inputs[0]!.outpoint).toBe(`${reveal.txid}:1`);
  });

  it("mints a rune several times, as UniSat's repeat mint: a transaction each, each paid from the change of the one before", async () => {
    vi.useFakeTimers();
    // ni-core's refusals: none, past 100, more than are left of the cap (DEMO•RUNE: 988 left)
    await expect(b.planRuneMint({ rune: '840000:3', repeat: 0 })).rejects.toThrow(/once or more/);
    await expect(b.planRuneMint({ rune: '840000:3', repeat: 101 })).rejects.toThrow(/At most 100 mints/);
    await expect(b.planRuneMint({ rune: 'CLOSED•DEMO•RUNE', repeat: 2 })).rejects.toThrow(/can't be minted now/);
    const p = await b.planRuneMint({ rune: '840000:3', repeat: 5 });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('rune.mint');
    expect(p.txs).toHaveLength(5);
    expect(p.summary[0]).toBe('Mint DEMO•RUNE 5 times, a transaction each (a runestone mints once)');
    expect(p.summary).toContain('  mints     100 DEMO•RUNE each, 500 in all');
    expect(p.summary).toContain('  left      988 of its cap, by ord\'s count of mints in a block');
    expect(p.summary).toContain('  sends     5 transactions at once, each paid from the change of the one before');
    p.txs.forEach((tx, k) => {
      expect(tx.outputs.map((o) => o.kind)).toEqual(['postage', 'change', 'runestone']);
      if (k > 0) expect(tx.inputs.map((i) => i.outpoint)).toEqual([`${p.txs[k - 1]!.txid}:1`]);
    });
    expect(p.fees.postage).toBe(50_000);
    // past 24, the rest a block later
    const many = await b.planRuneMint({ rune: '840000:3', repeat: 30 });
    expect(many.summary.find((l) => l.startsWith('  sends'))).toContain('24 at once and the rest over about 1 more blocks');
    await b.discardPlan({ planId: many.id });
    await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.tokens()).runes!.find((r) => r.name === 'DEMO•RUNE')!.amount).toBe('1750');
    expect(await b.runeInfo({ rune: '840000:3' })).toMatchObject({ mints: '17' });
  });

  it("mints LTC-20 several times at once, as UniSat's repeat mint: one reveal, each mint on its own output", async () => {
    vi.useFakeTimers();
    await expect(b.planLtc20({ op: 'mint', tick: 'demo', amt: '1000', repeat: 0 })).rejects.toThrow(/once or more/);
    await expect(b.planLtc20({ op: 'mint', tick: 'demo', amt: '1000', repeat: 1001 })).rejects.toThrow(/At most 1000 mints/);
    await expect(b.planLtc20({ op: 'mint', tick: 'demo', amt: '1001', repeat: 2 })).rejects.toThrow(/at most 1000/);
    await expect(b.planLtc20({ op: 'mint', tick: 'moon', amt: '1', repeat: 2 })).rejects.toThrow(/all minted/);
    const p = await b.planLtc20({ op: 'mint', tick: 'demo', amt: '1000', repeat: 4 });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('inscribe');
    expect(p.summary[0]).toBe('Mint 1,000 demo 4 times at once, 4,000 in all (LTC-20)');
    expect(p.summary).toContain('  batch     one commit and one reveal, as ord batches: each mint on its own output');
    const reveal = p.txs[1]!;
    expect(reveal.outputs).toHaveLength(4);
    expect(new Set(reveal.outputs.map((o) => o.address)).size).toBe(1);
    expect(p.inscriptions.map((i) => i.id)).toEqual([0, 1, 2, 3].map((k) => `${reveal.txid}i${k}`));
    await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    expect((await b.ltc20Wallet()).balances.find((x) => x.tick === 'demo')).toMatchObject({ available: '7000' });
    expect(await b.ltc20Token({ tick: 'demo' })).toMatchObject({ minted: '8000', mints: 8 });
  });

  it('refuses an LTC-20 repeat when a mint would get nothing, and says what the last one gets', async () => {
    vi.useFakeTimers();
    const deploy = await b.planLtc20({ op: 'deploy', tick: 'tail', max: '2500', lim: '1000', dec: 0 });
    await b.confirm({ planId: deploy.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    await expect(b.planLtc20({ op: 'mint', tick: 'tail', amt: '1000', repeat: 4 }))
      .rejects.toThrow('tail has 2,500 left to mint (0 of 2,500 minted): 3 mints of 1,000 take it all, so mint it at most 3 times');
    const p = await b.planLtc20({ op: 'mint', tick: 'tail', amt: '1000', repeat: 3 });
    expect(p.summary[0]).toBe('Mint 1,000 tail 3 times at once, 2,500 in all (LTC-20): the last gets the 500 left, all the index will credit');
  });

  it('etches a rune as ord does: the commit now, the reveal once it is 5 blocks deep, then the premine is yours', async () => {
    vi.useFakeTimers();
    const etch = { rune: 'NOSHI•DESKTOP•ETCH', symbol: '⧉', divisibility: 2, premine: '1000', mint: { amount: '10', cap: '100000' } };
    // ord's checks, before anything is paid
    await expect(b.planRuneEtch({ ...etch, rune: 'noshi rune' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planRuneEtch({ ...etch, rune: 'SHORT' })).rejects.toThrow(/too short/);
    await expect(b.planRuneEtch({ ...etch, rune: 'DEMO•RUNE' })).rejects.toThrow(/etched already/);
    await expect(b.planRuneEtch({ ...etch, symbol: 'ab' })).rejects.toThrow(/one character/);
    await expect(b.planRuneEtch({ ...etch, premine: '1.005' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planRuneEtch({ rune: etch.rune, divisibility: 0 })).rejects.toThrow(/needs a supply/);
    const { height } = await b.status();
    await expect(b.planRuneEtch({ ...etch, mint: { amount: '10', cap: '5', startHeight: height + 2 } })).rejects.toThrow(/must be after block/);
    await expect(b.planRuneEtch({ ...etch, mint: { amount: '10', cap: '0' } })).rejects.toThrow(/at least one mint/);

    const p = await b.planRuneEtch({ ...etch, rune: 'NOSHI.DESKTOP.ETCH' });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('rune.etch');
    expect(p.blocks).toBe(6);
    expect(p.txs.map((t) => t.role)).toEqual(['commit', 'reveal']);
    // the reveal: the inscription, the premine, the runestone
    expect(p.txs[1]!.outputs.map((o) => o.kind)).toEqual(['postage', 'postage', 'runestone']);
    expect(p.summary[0]).toBe('Etch the rune NOSHI•DESKTOP•ETCH');
    expect(p.summary.find((l) => l.includes('supply'))).toContain('1001000 ⧉ at most');
    const reveal = p.summary.find((l) => l.trim().startsWith('reveal'))!;
    expect(reveal).toContain(`block ${height + 5} at the earliest`);
    expect(reveal).toContain('this app sends the reveal');
    expect(reveal).not.toContain('noshi activity');

    const op = await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(1000);
    let detail = await b.operation({ id: op.id });
    expect(detail.operation.state).toBe('committed');
    expect(detail.operation.name).toBe('NOSHI•DESKTOP•ETCH');
    expect(detail.operation.txids).toEqual([p.txs[0]!.txid]);
    expect(detail.etch).toEqual({ commitHeight: null, revealAt: null });
    // this wallet is etching it already
    await expect(b.planRuneEtch(etch)).rejects.toThrow(/etching NOSHI•DESKTOP•ETCH already/);
    b.mine();
    detail = await b.operation({ id: op.id });
    expect(detail.etch).toEqual({ commitHeight: height + 1, revealAt: height + 5 });
    b.mine(3);
    expect((await b.operation({ id: op.id })).operation.state).toBe('committed');
    // 5 deep: the reveal goes out by itself
    b.mine();
    detail = await b.operation({ id: op.id });
    expect(detail.operation.state).toBe('revealed');
    expect(detail.operation.txids).toEqual([p.txs[0]!.txid, p.txs[1]!.txid]);
    expect(detail.etch).toBeNull();
    b.mine();
    expect((await b.operation({ id: op.id })).operation.state).toBe('confirmed');
    expect((await b.tokens()).runes!.find((r) => r.name === 'NOSHI•DESKTOP•ETCH')!.amount).toBe('1000');
    expect(await b.runeInfo({ rune: 'NOSHIDESKTOPETCH' })).toMatchObject({ mintable: true, perMint: '10', cap: '100000', divisibility: 2 });
    b.mine(5);
    expect((await b.operation({ id: op.id })).operation.state).toBe('final');
  });

  it("etches with ord's batch options: a parent spent in the reveal and back, turbo, a mint window in blocks after it", async () => {
    const held = await b.inscriptions();
    const parent = held.find((h) => h.role === 'other')!.id;
    const etch = { rune: 'NOSHI•PARENT•ETCH', divisibility: 0, premine: '500', mint: { amount: '10', cap: '100', startOffset: 10, endOffset: 1000 }, turbo: true, parents: [parent, ` ${parent} `] };
    await expect(b.planRuneEtch({ ...etch, parents: ['logo.png'] })).rejects.toThrow(/is not an inscription id/);
    await expect(b.planRuneEtch({ ...etch, parents: [`${'e'.repeat(64)}i0`] })).rejects.toThrow(/isn't in this wallet/);
    await expect(b.planRuneEtch({ ...etch, mint: { amount: '10', cap: '100', startOffset: 10, endOffset: 10 } })).rejects.toThrow("The mint's offset ends at 10, which isn't after its start, 10");

    const p = await b.planRuneEtch(etch);
    expect(planProblems(p)).toEqual([]);
    // the parent first, in and straight back; then the inscription, the premine and the runestone
    const reveal = p.txs[1]!;
    expect(reveal.inputs.map((i) => i.kind)).toEqual(['parent', 'commit']);
    expect(reveal.outputs.map((o) => o.kind)).toEqual(['postage', 'postage', 'postage', 'runestone']);
    expect(reveal.outputs[0]).toMatchObject({ address: reveal.inputs[0]!.address, value: reveal.inputs[0]!.value });
    expect(p.inscriptions[0]!.parent).toBe(parent);
    // ni-core's lines: turbo with the symbol, the window, the parent once
    expect(p.summary).toContain('  symbol    ¤; 0 decimals; turbo');
    expect(p.summary.find((l) => l.trim().startsWith('mints'))).toBe('  mints     100 mints of 10 NOSHI•PARENT•ETCH each, open to anyone 10 to 1000 blocks after the etching');
    expect(p.summary.filter((l) => l.trim().startsWith('parent'))).toEqual([`  parent    ${parent}: the inscription is its child; it is spent in the reveal and comes straight back, and stays where it is until then`]);
    // heights and offsets together, as ord's batch file takes them
    const both = await b.planRuneEtch({ ...etch, rune: 'NOSHI•PARENT•ETCHES', turbo: false, parents: [], mint: { amount: '10', cap: '100', startHeight: (await b.status()).height + 10, endOffset: 1000 } });
    expect(both.summary.find((l) => l.trim().startsWith('mints'))).toMatch(/open to anyone from block \d+ and until 1000 blocks after the etching$/);
    expect(both.summary).toContain('  symbol    ¤; 0 decimals');
    expect(both.txs[1]!.inputs.map((i) => i.kind)).toEqual(['commit']);
  });

  it('publishes a new site with its credits, and keeps its aliases from version to version', async () => {
    vi.useFakeTimers();
    const site = await b.createSite({ title: 'Archive', from: { kind: 'template', template: 'home' } });
    const credits = { creator: 'Tim Berners-Lee', created: '1990-11-13', source: 'https://info.cern.ch', rights: '' };
    // ni-core's checks of an alias
    await expect(b.planPublish({ id: site.id, aliases: { 'index.html': 'about.html' } })).rejects.toThrow(/a file of the site already/);
    await expect(b.planPublish({ id: site.id, aliases: { 'INDEX.HTML': 'nope.html' } })).rejects.toThrow(/isn't a file of the site/);
    await expect(b.planPublish({ id: site.id, aliases: { '../x': 'index.html' } })).rejects.toThrow(/can't be a site path/);
    await expect(b.planPublish({ id: site.id, aliases: { 'A.HTML': 'B.HTML', 'B.HTML': 'index.html' } })).rejects.toThrow(/an alias itself/);
    const p = await b.planPublish({ id: site.id, credits, aliases: { 'INDEX.HTML': 'index.html' } });
    expect(planProblems(p)).toEqual([]);
    expect(p.summary).toContain('  root says created, creator, source too, for good (Dublin Core, /r/metadata/<root>)');
    expect(p.summary.find((l) => l.includes('aliases'))).toBe("  aliases   1 path naming another path's file, nothing more inscribed: INDEX.HTML = index.html");
    await b.confirm({ planId: p.id });
    await vi.advanceTimersByTimeAsync(1200);
    b.mine();
    const head = (await b.versions({ id: site.id }))[0]!;
    expect(head.tree['INDEX.HTML']).toBe(head.tree['index.html']);
    // the alias isn't a file removed, and nothing has changed
    expect((await b.siteFiles({ id: site.id })).map((f) => f.path)).not.toContain('INDEX.HTML');
    expect((await b.site({ id: site.id })).changes).toBe(0);
    // a root is written once: a published site's credits can't be given again
    await b.writeFile({ id: site.id, path: 'index.html', text: '<!doctype html><title>Archive</title><p>v2</p>' });
    await expect(b.planPublish({ id: site.id, credits: { creator: 'Someone else' } })).rejects.toThrow(/written once/);
    const two = await b.planPublish({ id: site.id, aliases: { 'INDEX.HTML': 'index.html' } });
    expect(two.summary.find((l) => l.includes('aliases'))).toContain('INDEX.HTML = index.html');
  });

  it('refuses a fee over the limit with a code of its own', async () => {
    await b.updateSettings({ fees: { maxFeeRate: 2 } });
    await expect(b.planSend({ to: await b.receiveAddress({}), amount: 10_000, feeRate: 5 })).rejects.toMatchObject({ code: 'fee-limit' });
  });

  it('publishes a version that shows in the history once mined', async () => {
    vi.useFakeTimers();
    await b.writeFile({ id: 'site_lab', path: 'index.html', text: '<!doctype html><p>new</p>' });
    expect((await b.site({ id: 'site_lab' })).changes).toBe(1);
    const p = await b.planPublish({ id: 'site_lab', message: 'Rewrite' });
    await b.confirm({ planId: p.id });
    const versions = await b.versions({ id: 'site_lab' });
    expect(versions[0]).toMatchObject({ number: 3, message: 'Rewrite', height: null });
    expect((await b.site({ id: 'site_lab' })).changes).toBe(0);
    await vi.advanceTimersByTimeAsync(1200);
    b.mine();
    expect((await b.versions({ id: 'site_lab' }))[0]!.height).toBe((await b.status()).height);
  });
});

describe('mock agent requests', () => {
  it('marks a request out of date as soon as a coin it spends is gone, and redoes it on what is there now', async () => {
    vi.useFakeTimers();
    const [before] = await b.requests();
    expect(before).toMatchObject({ state: 'waiting', site: 'site_home', base: 3 });
    expect(before!.stale).toBeUndefined();
    const to = (await b.wallet())!.receiveAddress.replace(/.$/, 'q');
    const send = await b.planSend({ to, amount: 1_000_000 }); // spends the coin the request's plan uses
    await b.confirm({ planId: send.id });
    const [stale] = await b.requests();
    expect(stale!.stale).toMatchObject({ reason: 'coins' });
    await expect(b.approveRequest({ id: before!.id })).rejects.toMatchObject({ code: 'conflict' });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine(); // the change confirms, so there is something to plan with again
    expect((await b.redoRequest({ id: before!.id })).redoing).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    const [after] = await b.requests();
    expect(after).toMatchObject({ state: 'waiting' });
    expect(after!.stale).toBeUndefined();
    expect(after!.redoing).toBe(false);
    expect(after!.plan.id).not.toBe(before!.plan.id);
    // the audit log has the plan made again, with the old plan's txids and the new one's
    const replan = (await b.audit({})).find((e) => e.outcome === 'replanned');
    expect(replan).toMatchObject({ requestId: before!.id, agentId: 'claude-code' });
    expect(replan!.replan!.from).toEqual(before!.plan.txs.map((t) => t.txid));
    expect(replan!.replan!.to).toEqual(after!.plan.txs.map((t) => t.txid));
  });

  it("marks a publish out of date when you publish the site's next version yourself", async () => {
    vi.useFakeTimers();
    await b.writeFile({ id: 'site_home', path: 'about.html', text: '<p>Mine, now.</p>' });
    const mine = await b.planPublish({ id: 'site_home', message: 'My own version 4' });
    await b.confirm({ planId: mine.id });
    const [r] = await b.requests();
    expect(r!.stale).toMatchObject({ reason: 'head', head: 4 });
    expect(r!.stale!.detail).toContain('version 3');
  });

  it('logs your decisions as yours, with the amount, and settles the ask', async () => {
    const [r] = await b.requests();
    await b.declineRequest({ id: r!.id });
    const log = await b.audit({});
    const times = log.map((e) => e.at);
    expect(times).toEqual([...times].sort().reverse());
    const decision = log.find((e) => e.requestId === r!.id && e.by === 'you')!;
    expect(decision).toMatchObject({ outcome: 'declined', amount: planTotals(r!.plan).spend });
    const ask = log.find((e) => e.requestId === r!.id && e.tool === 'confirm')!;
    expect(ask.outcome).toBe('declined');
    expect(log.every((e) => e.network === 'playground')).toBe(true);
  });

  it('logs an allowance you change as yours, and refreshes the reasons of what waits', async () => {
    const [r] = await b.requests();
    await b.setAllowance({ agentId: 'claude-code', network: 'playground', mode: 'ask', dailyBudget: 0, actions: [] });
    const [entry] = await b.audit({});
    expect(entry).toMatchObject({ by: 'you', outcome: 'changed', tool: 'allowance', agentId: 'claude-code' });
    const [after] = await b.requests();
    expect(after!.reason).not.toBe(r!.reason);
    expect(after!.reason).toBe('You approve every spend on Playground.');
  });
});

/** An LTC-20 transfer's body, as the Market writes one. */
const transferBody = (tick: string, amt: string | number) => JSON.stringify({ p: 'ltc-20', op: 'transfer', tick, amt });

describe("the Market's asks", () => {
  const app = 'http://127.0.0.1:4810';
  const transfer = `${'7'.repeat(64)}i0`;
  const body = transferBody;

  it('inscribes the transfer it asks for, in the wallet\'s own words, and nothing else', async () => {
    vi.useFakeTimers();
    await b.appAllow({ app, allow: true });
    const address = (await b.appConnect({ app })).address;
    const ask = { app, tick: 'demo', amount: '120', address, contentType: 'text/plain;charset=utf-8', body: body('demo', '120') };
    // what the index wouldn't read as this transfer is refused, with why
    await expect(b.appInscribeTransfer({ ...ask, body: body('demo', '121') })).rejects.toMatchObject({ code: 'denied' });
    await expect(b.appInscribeTransfer({ ...ask, body: JSON.stringify({ p: 'brc-20', op: 'transfer', tick: 'demo', amt: '120' }) })).rejects.toMatchObject({ code: 'denied' });
    await expect(b.appInscribeTransfer({ ...ask, contentType: 'image/png' })).rejects.toMatchObject({ code: 'denied', message: expect.stringContaining("which the index doesn't read") });
    await expect(b.appInscribeTransfer({ ...ask, address: 'tltc1qnotours' })).rejects.toMatchObject({ code: 'denied', message: expect.stringContaining('is not an address of this wallet') });
    await expect(b.appInscribeTransfer({ ...ask, app: 'http://elsewhere.test' })).rejects.toMatchObject({ code: 'denied' });
    // the amount as a number is the same transfer to the index
    await expect(b.appInscribeTransfer({ ...ask, body: body('DEMO', 120) })).resolves.toMatchObject({ summary: expect.arrayContaining(['Inscribe a transfer of 120 demo, for listing on the Market']) });
    const plan = await b.appInscribeTransfer(ask);
    expect(planProblems(plan)).toEqual([]);
    expect(plan.summary[0]).toBe('Inscribe a transfer of 120 demo, for listing on the Market');
    expect(plan.summary.join('\n')).not.toContain('step 1 of 2');
    // the transfer is the reveal's inscription 0, in its output 0 at the address asked for
    const reveal = plan.txs.find((t) => t.role === 'reveal')!;
    expect(reveal.outputs[0]!.address).toBe(address);
    await b.confirm({ planId: plan.id });
    await vi.advanceTimersByTimeAsync(1000);
    b.mine();
    const made = (await b.ltc20Wallet()).transfers.find((t) => t.inscription === `${reveal.txid}i0`);
    expect(made).toMatchObject({ tick: 'demo', amount: '120', state: 'ready' });
  });

  it('judges a listing and its end by the transfer, and the end brings it back', async () => {
    await b.appAllow({ app, allow: true });
    const ltc20 = { tick: 'demo', amount: '1000' };
    const list = await b.appLook({ app, psbts: ['cHNidP8='], intent: { list: { give: [transfer], receive: 49_000_000, ltc20 } } });
    expect(list.view).toMatchObject({ does: 'list', things: [{ id: transfer, label: '1,000 demo' }], amount: 49_000_000, fee: 0, ltc20, refused: null });
    // a listing pays nothing now and is no transaction: signed, it has no txid
    await expect(b.appSign({ app, id: list.id })).resolves.toEqual({ psbts: ['cHNidP8='], txid: null });
    await expect(b.appSign({ app, id: list.id })).rejects.toMatchObject({ code: 'denied' });
    // what the index says the transfer moves is what counts
    const wrong = await b.appLook({ app, psbts: [], intent: { list: { give: [transfer], receive: 1, ltc20: { tick: 'demo', amount: '999' } } } });
    expect(wrong.view.refused).toBe('Not signed: by the index it moves 1,000 demo, not the 999 it says');
    await expect(b.appSign({ app, id: wrong.id })).rejects.toMatchObject({ code: 'denied', message: wrong.view.refused });
    const to = (await b.appConnect({ app })).address;
    const greedy = await b.appLook({ app, psbts: [], intent: { cancel: { give: [transfer], to, fee: 1_001, ltc20 } } });
    expect(greedy.view.refused).toBe("Not signed: it gives the network 1001 litoshis, more than the 1000 a transfer's move may");
    const cancel = await b.appLook({ app, psbts: ['cHNidP8='], intent: { cancel: { give: [transfer], to, fee: 222, ltc20 } } });
    expect(cancel.view).toMatchObject({ does: 'cancel', amount: 0, fee: 222, refused: null });
    const signed = await b.appSign({ app, id: cancel.id });
    expect(signed.txid).toMatch(/^[0-9a-f]{64}$/);
    // its 1,000 demo are available again from its block
    expect((await b.ltc20Wallet()).transfers.find((t) => t.inscription === transfer)).toBeDefined();
    b.mine();
    const after = await b.ltc20Wallet();
    expect(after.transfers.find((t) => t.inscription === transfer)).toBeUndefined();
    expect(after.balances.find((x) => x.tick === 'demo')).toMatchObject({ available: '4000', transferable: '0' });
  });

  it('shows a thing in a sale box as the person\'s, never as money, and takes it home', async () => {
    vi.useFakeTimers();
    const before = (await b.wallet())!.balance;
    const boxed = b.boxSale()!;
    expect(boxed.boxed).toBe(true);
    // the move into the box took its fee out of the thing's coin, and none of it is money
    expect((await b.wallet())!.balance).toMatchObject({ spendable: before.spendable, inscribed: before.inscribed - 222 });
    await b.appAllow({ app, allow: true });
    const seen = await b.appConnect({ app });
    expect(seen.boxed).toEqual(boxed.inscriptions);
    expect(seen.thingsAt).toContain(boxed.address);
    await expect(b.planMarketHome({ thing: 'nothing:0' })).rejects.toMatchObject({ code: 'not-found' });
    const home = await b.planMarketHome({ thing: boxed.outpoint, label: 'avatar.svg' });
    expect(planProblems(home)).toEqual([]);
    expect(home.kind).toBe('market.stop');
    expect(home.summary[0]).toBe('Take avatar.svg home from its sale box');
    // its fee comes out of its own coin: nothing of the balance
    expect(planTotals(home).spend).toBe(0);
    expect(home.fees.total).toBe(home.txs[0]!.fee);
    expect(home.txs[0]!.inputs[0]).toMatchObject({ outpoint: boxed.outpoint, kind: 'parent' });
    await b.confirm({ planId: home.id });
    const back = (await b.coins()).find((c) => c.inscriptions.includes(boxed.inscriptions[0]!))!;
    expect(back.boxed).toBeUndefined();
    expect(back.address).toBe((await b.appConnect({ app })).address);
    expect((await b.appConnect({ app })).boxed).toBeUndefined();
  });
});

describe('the name-first setup', () => {
  it('makes a playground wallet quietly: no password and no backup yet, until both are done', async () => {
    const fresh = new MockBackend({ blockMs: 0, latencyMs: 0, fresh: true });
    const words = await fresh.newPhrase();
    await expect(fresh.createWallet({ draftId: words.draftId, network: 'mainnet', quiet: true })).rejects.toMatchObject({ code: 'invalid' });
    const w = await fresh.createWallet({ draftId: words.draftId, network: 'playground', quiet: true });
    expect(w).toMatchObject({ backedUp: false, hasPassphrase: false, network: 'playground' });
    expect(w.inscriptionAddress).toBeTruthy();
    expect(w.inscriptionAddress).not.toBe(w.receiveAddress);
    await expect(fresh.lock()).rejects.toMatchObject({ code: 'invalid' });
    // mainnet waits for the backup and a password
    await expect(fresh.updateSettings({ network: 'mainnet' })).rejects.toMatchObject({ code: 'denied' });
    expect((await fresh.revealPhrase({ passphrase: '' })).length).toBe(12);
    await fresh.markBackedUp();
    const set = await fresh.setPassphrase({ passphrase: 'correct horse battery' });
    expect(set.hasPassphrase).toBeUndefined();
    await fresh.lock();
    await expect(fresh.unlock({ passphrase: 'nope' })).rejects.toMatchObject({ code: 'denied' });
    await fresh.unlock({ passphrase: 'correct horse battery' });
    await expect(fresh.updateSettings({ network: 'mainnet' })).resolves.toMatchObject({ network: 'mainnet' });
  });
});

describe('each network apart (M8)', () => {
  it("never shows the playground's names and coins on mainnet, and keeps them for the way back", async () => {
    const names = (await b.names()).map((n) => n.name);
    expect(names).toContain('alice.ltc');
    await b.updateSettings({ network: 'mainnet' });
    const main = (await b.wallet())!;
    expect(main.network).toBe('mainnet');
    expect(main.balance.spendable).toBe(0);
    expect(main.receiveAddress.startsWith('ltc1')).toBe(true);
    expect(await b.names()).toEqual([]);
    expect(await b.sites()).toEqual([]);
    await b.updateSettings({ network: 'playground' });
    expect((await b.names()).map((n) => n.name)).toEqual(names);
  });

  it("opens on mainnet as the same wallet with nothing on it: the playground's week stays on the playground", async () => {
    const main = new MockBackend({ blockMs: 0, latencyMs: 0, network: 'mainnet' });
    const w = (await main.wallet())!;
    expect(w).toMatchObject({ network: 'mainnet', backedUp: true });
    expect(w.balance.spendable).toBe(0);
    expect(w.receiveAddress.startsWith('ltc1')).toBe(true);
    expect(await main.names()).toEqual([]);
    expect(await main.operations({})).toEqual([]);
    expect(await main.requests()).toEqual([]);
    expect(await main.audit({})).toEqual([]);
    expect(await main.agents()).toEqual([]);
    // the network around it is there to browse
    expect((await main.resolve({ input: 'bob.ltc' })).kind).toBe('site');
    await main.updateSettings({ network: 'playground' });
    expect((await main.names()).map((n) => n.name)).toContain('alice.ltc');
  });

  it('asks for the password again for a mainnet spend over the line, and quotes its price', async () => {
    const main = new MockBackend({ blockMs: 0, latencyMs: 0, network: 'mainnet' });
    expect((await main.status()).price?.usd).toBeGreaterThan(0);
    main.deposit(5_000_000);
    main.mine();
    const to = (await main.wallet())!.receiveAddress.replace(/.$/, 'q');
    const small = await main.planSend({ to, amount: 10_000 });
    await expect(main.confirm({ planId: small.id })).resolves.toMatchObject({ kind: 'send' });
    const big = await main.planSend({ to, amount: 2_000_000 });
    await expect(main.confirm({ planId: big.id })).rejects.toMatchObject({ code: 'passphrase' });
    await expect(main.confirm({ planId: big.id, passphrase: 'wrong' })).rejects.toMatchObject({ code: 'passphrase' });
    await expect(main.confirm({ planId: big.id, passphrase: 'correct horse' })).resolves.toMatchObject({ kind: 'send' });
  });
});

describe('a new site in a neighborhood', () => {
  it('lists the neighborhood and Newcomers from its first version, and the ring keeper adds it a block after', async () => {
    vi.useFakeTimers();
    const rings = await b.webrings();
    const heartland = rings.find((r) => r.title === 'Heartland')!;
    const newcomers = rings.find((r) => r.title === 'Newcomers')!;
    const site = await b.createSite({ title: 'Lake Notes', from: { kind: 'template', template: 'home' }, rings: [heartland.id, newcomers.id] });
    expect(site.rings).toEqual([heartland.id, newcomers.id]);
    expect((await b.templateFiles({ id: 'home' })).some((f) => f.path === 'index.html')).toBe(true);
    const plan = await b.planPublish({ id: site.id, message: 'First version', rings: site.rings, pointName: 'lab.ltc' });
    await b.confirm({ planId: plan.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine(); // the version is in a block
    b.mine(); // and the keeper has seen it
    const after = await b.webrings();
    expect(after.find((r) => r.id === newcomers.id)!.members.map((m) => m.name)).toContain('lab.ltc');
    expect(after.find((r) => r.id === heartland.id)!.members.map((m) => m.name)).toContain('lab.ltc');
  });
});

describe('joining and leaving a webring', () => {
  it('joins with a version that changes only its rings, keeps its other rings, and leaves again', async () => {
    vi.useFakeTimers();
    const rings = await b.webrings();
    const heartland = rings.find((r) => r.title === 'Heartland')!;
    const newcomers = rings.find((r) => r.title === 'Newcomers')!;
    const arcade = rings.find((r) => r.title === 'Arcade')!;
    const site = await b.createSite({ title: 'Lake Notes', from: { kind: 'template', template: 'home' }, rings: [heartland.id, newcomers.id] });
    await b.confirm({ planId: (await b.planPublish({ id: site.id, rings: site.rings, pointName: 'lab.ltc' })).id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    b.mine();

    // Join…: no file changed, one more ring; only the version itself is inscribed
    const join = await b.planPublish({ id: site.id, rings: [heartland.id, newcomers.id, arcade.id] });
    expect(planProblems(join)).toEqual([]);
    expect(join.inscriptions.map((i) => i.op)).toEqual(['commit']);
    expect(join.summary).toContain('Joins Arcade.');
    await b.confirm({ planId: join.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    b.mine(); // the keeper has seen it
    expect((await b.sites()).find((s) => s.id === site.id)!.rings).toEqual([heartland.id, newcomers.id, arcade.id]);
    const after = await b.webrings();
    for (const r of [heartland, newcomers, arcade]) expect(after.find((x) => x.id === r.id)!.members.map((m) => m.name)).toContain('lab.ltc');

    // Leave…: one ring out, the others kept
    const leave = await b.planPublish({ id: site.id, rings: [newcomers.id, arcade.id] });
    expect(leave.inscriptions).toHaveLength(1);
    expect(leave.summary).toContain('Leaves Heartland.');
    await b.confirm({ planId: leave.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    expect((await b.sites()).find((s) => s.id === site.id)!.rings).toEqual([newcomers.id, arcade.id]);

    // the same files and the same rings: nothing to publish
    await expect(b.planPublish({ id: site.id, rings: [newcomers.id, arcade.id] })).rejects.toMatchObject({ code: 'invalid' });
  });

  it("lets a ring's keeper add every site asking in one update", async () => {
    vi.useFakeTimers();
    const area51 = (await b.webrings()).find((r) => r.title === 'Area 51')!;
    expect(area51.mine).toBe(true);
    const listed = (await b.rings()).find((r) => r.id === area51.id)!.members;
    const { members, adds } = keepList(listed, area51.requests.map((r) => r.name));
    expect(adds.sort()).toEqual(['helo.ltc', 'pluto.ltc']);
    const plan = await b.planRingUpdate({ ring: area51.id, title: area51.title, members });
    expect(planProblems(plan)).toEqual([]);
    expect(plan.inscriptions).toHaveLength(1);
    await b.confirm({ planId: plan.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    const kept = (await b.webrings()).find((r) => r.id === area51.id)!;
    expect(kept.requests).toEqual([]);
    expect(kept.members.map((m) => m.name)).toEqual(expect.arrayContaining(['helo.ltc', 'pluto.ltc']));
  });
});

describe('coin control and the inscribe review', () => {
  it('says when coins were picked by hand, and lists each inscription with its tags', async () => {
    const coin = (await b.coins()).find((c) => c.kind === 'plain' && c.height !== null && !c.frozen)!;
    const to = (await b.wallet())!.receiveAddress.replace(/.$/, 'q');
    expect((await b.planSend({ to, amount: 10_000 })).pickedByHand).toBeUndefined();
    expect((await b.planSend({ to, amount: 10_000, coins: [coin.outpoint] })).pickedByHand).toBe(true);
    const text = 'Inscribed from The New Internet app.\n'.repeat(12);
    const p = await b.planInscribe({
      files: [{ name: 'notes.txt', contentType: 'text/plain;charset=utf-8', base64: base64(enc.encode(text)) }],
      metadata: { title: 'Notes' }, pointer: 5,
    });
    const [i] = p.inscriptions;
    expect(i).toMatchObject({ path: 'notes.txt', contentType: 'text/plain;charset=utf-8', rawBytes: text.length, encoding: 'br', pointer: 5 });
    expect(i!.bytes).toBeLessThan(text.length);
    expect(i!.metadataBytes).toBeGreaterThan(0);
    expect(planProblems(p)).toEqual([]);
  });
});

describe('the balance after a spend', () => {
  it('keeps its own change as settling, so it drops by the plan only', async () => {
    vi.useFakeTimers();
    const before = (await b.wallet())!.balance;
    const p = await b.planNameClaim({ name: 'maya' });
    await b.confirm({ planId: p.id });
    const after = (await b.wallet())!.balance;
    expect(before.spendable - after.spendable).toBe(planTotals(p).spend);
    expect(after.settling).toBeGreaterThan(0);
    expect(after.unconfirmed).toBe(0);
    // and that change can pay for the next spend at once
    await expect(b.planNameClaim({ name: 'sam' })).resolves.toMatchObject({ kind: 'name.claim' });
    b.mine();
    expect((await b.wallet())!.balance.settling).toBe(0);
  });

  it('offers no tip unless asked to, and then tips once per plan: the setting, or the review\'s own', async () => {
    expect((await b.status()).tipAddress).toBeUndefined();
    expect((await b.settings()).tip).toBe(0);
    // the setting alone adds nothing where no tips are offered
    await b.updateSettings({ tip: 20_000 });
    expect((await b.planNameClaim({ name: 'maya' })).fees.tip).toBe(0);

    const tipping = new MockBackend({ blockMs: 0, latencyMs: 0, tips: true });
    const to = (await tipping.status()).tipAddress!;
    expect(to).toBeTruthy();
    // off until the person turns it on
    expect((await tipping.planNameClaim({ name: 'maya' })).fees.tip).toBe(0);
    await tipping.updateSettings({ tip: 20_000 });
    const p = await tipping.planNamesClaim({ names: ['maya', 'zed.litecoin'] });
    expect(p.fees.tip).toBe(20_000);
    expect(p.payments).toEqual([{ kind: 'tip', address: to, amount: 20_000, tx: 0, vout: p.txs[0]!.outputs.length - 1 }]);
    expect(p.fees.total).toBe(p.fees.network + p.fees.postage + 20_000);
    expect(planProblems(p)).toEqual([]);
    // the review changes it for one plan, removes it, and gives the setting back
    await tipping.setPlanTip({ tip: 50_000 });
    expect((await tipping.planNameClaim({ name: 'maya' })).fees.tip).toBe(50_000);
    await tipping.setPlanTip({ tip: 0 });
    expect((await tipping.planNameClaim({ name: 'maya' })).fees.tip).toBe(0);
    await tipping.setPlanTip({ tip: null });
    expect((await tipping.planNameClaim({ name: 'maya' })).fees.tip).toBe(20_000);
    // a send never tips
    const send = await tipping.planSend({ to, amount: 50_000 });
    expect(send.fees.tip).toBe(0);
  });
});

describe('the network to browse', () => {
  it('has twenty to thirty sites in four neighborhoods, with guestbooks', async () => {
    const rings = await b.webrings();
    expect(rings.filter((r) => r.neighborhood).map((r) => r.title)).toEqual(['Area 51', 'Arcade', 'Athens', 'Heartland', 'Newcomers']);
    const sites = new Set<string>();
    for (const q of 'abcdefghijklmnopqrstuvwxyz0123456789'.split('')) {
      for (const h of await b.searchNetwork({ query: q, limit: 500 })) if (h.kind === 'site') sites.add(h.location);
    }
    expect(sites.size).toBeGreaterThanOrEqual(20);
    expect(sites.size).toBeLessThanOrEqual(30);
    expect((await b.guestbook({ name: 'bob.ltc' })).entries.length).toBeGreaterThan(1);
  });

  it('resolves a site, a page of it and a pinned version', async () => {
    const bob = await b.resolve({ input: 'Bob.ltc' });
    expect(bob).toMatchObject({ kind: 'site', location: 'bob.ltc', title: "Bob's Bait Shop", yours: false, owner: { name: 'bob.ltc' } });
    expect(bob.version!.number).toBe(bob.version!.of);
    const monster = await b.resolve({ input: 'ni://bob.ltc/monster.html' });
    expect(monster).toMatchObject({ kind: 'site', location: 'bob.ltc/monster.html', path: 'monster.html' });
    const v2 = await b.resolve({ input: 'bob.ltc@2/' });
    expect(v2).toMatchObject({ location: 'bob.ltc@2/', pinned: true, version: { number: 2 } });
    const file = await b.fetch({ location: monster.ids.file! });
    expect(file.text).toContain('Lake Monster Sightings');
    expect((await b.resolve({ input: bob.ids.root! })).location).toBe('bob.ltc');
  });

  it('says who lives where: free with neighbors, claimed with no site (just now or long ago), yours', async () => {
    expect(await b.resolve({ input: 'hello.ltc' })).toMatchObject({ kind: 'free', claimable: true, nearby: ['hello.lit', 'hallo.ltc', 'helo.ltc'] });
    expect(await b.resolve({ input: 'nova.ltc' })).toMatchObject({ kind: 'name', yours: false });
    expect(await b.resolve({ input: 'zed.ltc' })).toMatchObject({ kind: 'name', yours: false });
    expect(await b.resolve({ input: 'lab.ltc' })).toMatchObject({ kind: 'name', yours: true });
    const mine = await b.resolve({ input: 'alice.ltc' });
    expect(mine).toMatchObject({ kind: 'site', yours: true, editable: true, siteId: 'site_home', changes: 1 });
    expect(await b.resolve({ input: 'https://example.com' })).toMatchObject({ kind: 'web' });
    expect(await b.resolve({ input: 'cooking' })).toMatchObject({ kind: 'search', query: 'cooking' });
  });

  it('follows a webring\'s links in order, and lists join requests for its owner', async () => {
    const area51 = (await b.webrings()).find((r) => r.title === 'Area 51')!;
    expect(area51.mine).toBe(true);
    expect(area51.requests.map((r) => r.name).sort()).toEqual(['helo.ltc', 'pluto.ltc']);
    const names = area51.members.map((m) => m.name);
    const next = await b.resolve({ input: `/ni/ring/${area51.id}/next?from=${names[0]}` });
    expect(next.name).toBe(names[1]);
    const prev = await b.resolve({ input: `/ni/ring/${area51.id}/prev?from=${names[0]}` });
    expect(prev.name).toBe(names.at(-1));
    expect(await b.resolve({ input: `/ni/ring/${area51.id}/list` })).toMatchObject({ kind: 'ring' });
  });

  it('surfs to other people\'s sites only', async () => {
    const mine = (await b.names()).map((n) => n.name);
    for (let i = 0; i < 40; i++) {
      const name = (await b.random({ not: ['bob.ltc'] }))!;
      expect(mine).not.toContain(name);
      expect(name).not.toBe('bob.ltc');
      expect((await b.resolve({ input: name })).kind).toBe('site');
    }
  });

  it('searches names first, then titles and webrings, and a free name last', async () => {
    const hits = await b.searchNetwork({ query: 'pixel' });
    expect(hits[0]).toMatchObject({ kind: 'site', location: 'pixel.ltc' });
    const recipes = await b.searchNetwork({ query: 'recipe' });
    expect(recipes.map((h) => h.location)).toContain('recipes.ltc');
    const free = await b.searchNetwork({ query: 'maya' });
    expect(free.at(-1)).toMatchObject({ kind: 'free', location: 'maya.ltc' });
  });

  it('lists the files by what they are, a page at a time', async () => {
    const shelves = await b.fileTypes({});
    expect(shelves.every((s) => s.count > 0 && s.count >= s.types.reduce((n, t) => n + t.count, 0))).toBe(true);
    const code = shelves.find((s) => s.kind === 'code')!;
    const html = code.types.find((t) => t.type === 'text/html')!;
    const pages = await b.files({ type: 'text/html', limit: 1000 });
    expect(pages.files).toHaveLength(html.count);
    expect(pages.files.every((f) => f.type === 'text/html' && f.kind === 'code' && f.bytes > 0)).toBe(true);
    // a kind is all its types, and any media type may be asked for, with files or without
    expect((await b.files({ type: 'code', limit: 1000 })).files).toHaveLength(code.count);
    expect((await b.files({ type: 'application/x-nes-rom' })).files).toEqual([]);
    await expect(b.files({ type: 'page' })).rejects.toThrow(/type is a kind/);
    // every file, two at a time: the second page begins after the first one's last
    const first = await b.files({ limit: 2 });
    expect(first.more).toBe(true);
    const second = await b.files({ limit: 2, before: first.files[1]!.id });
    expect(second.files.map((f) => f.id)).not.toContain(first.files[1]!.id);
    expect((await b.files({ limit: 4 })).files.map((f) => f.id)).toEqual([...first.files, ...second.files].map((f) => f.id));
    // what is known of one of them, and nothing of an id the network doesn't have
    const one = first.files[0]!;
    expect(await b.fileInfo({ id: one.id })).toMatchObject({ satpoint: `${one.id.slice(0, 64)}:0:0`, parents: [] });
    expect(await b.fileInfo({ id: `${'0'.repeat(64)}i0` })).toBeNull();
  });

  it('has a feed of the whole network, newest first', async () => {
    const feed = await b.feed({ limit: 200 });
    expect(feed[0]).toMatchObject({ kind: 'version', name: 'bob.ltc', note: 'New MIDI file' });
    expect(new Set(feed.map((e) => e.kind))).toEqual(new Set(['site', 'version', 'ring', 'guestbook']));
    for (let i = 1; i < feed.length; i++) expect(feed[i - 1]!.height).toBeGreaterThanOrEqual(feed[i]!.height);
  });

  it('sends any inscription with its whole output, and says first what else would go', async () => {
    const to = (await b.wallet())!.receiveAddress.replace(/.$/, 'q');
    const avatar = (await b.inscriptions()).find((i) => i.label === 'avatar.svg')!;
    const p = await b.planInscriptionSend({ id: avatar.id, to });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('transfer');
    expect(p.txs[0]!.inputs[0]).toMatchObject({ outpoint: avatar.outpoint, kind: 'parent' });
    expect(p.txs[0]!.inputs.slice(1).every((i) => i.kind === 'coin')).toBe(true);
    expect(p.txs[0]!.outputs[0]).toMatchObject({ address: to, value: avatar.value, kind: 'postage' });
    expect(planTotals(p).spend).toBe(p.fees.network);
    // a name's registration goes as a name transfer
    const name = (await b.names()).find((n) => n.state !== 'claiming')!;
    expect((await b.planInscriptionSend({ id: name.registrationId, to })).kind).toBe('name.transfer');
    // not the wallet's, not an id, not an address
    await expect(b.planInscriptionSend({ id: `${'e'.repeat(64)}i0`, to })).rejects.toMatchObject({ code: 'not-found' });
    await expect(b.planInscriptionSend({ id: 'alice.ltc', to })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planInscriptionSend({ id: avatar.id, to: 'ltc1qnope' })).rejects.toMatchObject({ code: 'invalid' });
    // a second inscription on the same output: refused until the person says to send both
    const coins = (b as unknown as { s: { coins: { inscriptions: string[]; outpoint: string }[] } }).s.coins;
    const shared = coins.find((c) => c.outpoint === avatar.outpoint)!;
    shared.inscriptions.push(`${'f'.repeat(64)}i0`);
    await expect(b.planInscriptionSend({ id: avatar.id, to })).rejects.toThrow(/1 more inscription/);
    const both = await b.planInscriptionSend({ id: avatar.id, to, withOthers: true });
    expect(both.summary.some((l) => l.startsWith('  also'))).toBe(true);
    // in a sale box: home first
    shared.inscriptions.pop();
    const boxed = b.boxSale()!;
    await expect(b.planInscriptionSend({ id: boxed.inscriptions[0]!, to })).rejects.toThrow(/sale box/);
  });

  it('splits a coin of money, and only money', async () => {
    const p = await b.planSplit({ into: 3 });
    expect(planProblems(p)).toEqual([]);
    expect(p.kind).toBe('split');
    expect(p.txs[0]!.inputs).toHaveLength(1);
    expect(p.txs[0]!.outputs).toHaveLength(3);
    expect(new Set(p.txs[0]!.outputs.map((o) => o.value)).size).toBe(1);
    expect(p.fees.total).toBe(p.fees.network);
    const given = await b.planSplit({ amounts: [100_000, 200_000] });
    expect(planProblems(given)).toEqual([]);
    expect(given.txs[0]!.outputs.map((o) => o.value).slice(0, 2)).toEqual([100_000, 200_000]);
    const runes = (await b.coins()).find((c) => c.kind === 'rune')!;
    await expect(b.planSplit({ coin: runes.outpoint, into: 2 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planSplit({ into: 1 })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planSplit({})).rejects.toMatchObject({ code: 'invalid' });
  });

  it('signs a message through the review, with no transaction and nothing in Activity', async () => {
    const before = (await b.operations({})).length;
    const p = await b.planSignMessage({ message: 'sign in to market.example\nnonce 7c1d' });
    expect(p.kind).toBe('message.sign');
    expect(p.txs).toEqual([]);
    expect(p.fees.total).toBe(0);
    expect(planProblems(p)).toEqual([]);
    expect(p.summary[1]).toBe('  message   sign in to market.example');
    expect(p.summary[2]).toBe('            nonce 7c1d');
    const op = await b.confirm({ planId: p.id });
    expect(op.signature).toBeTruthy();
    expect((await b.operations({})).length).toBe(before);
    await expect(b.planSignMessage({ message: '' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planSignMessage({ message: 'x', address: 'ltc1qnope' })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('keeps an address book, by label, one address once', async () => {
    const w = (await b.wallet())!;
    const mum = w.receiveAddress.replace(/.$/, 'q');
    const shop = w.receiveAddress.replace(/.$/, 'p');
    const added = await b.addContact({ label: '  Mum ', address: mum });
    expect(added.label).toBe('Mum');
    await b.addContact({ label: 'A shop', address: shop });
    expect((await b.contacts()).map((c) => c.label)).toEqual(['A shop', 'Mum']);
    await expect(b.addContact({ label: 'Mother', address: mum })).rejects.toThrow(/already, as Mum/);
    await expect(b.addContact({ label: ' ', address: w.receiveAddress })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.addContact({ label: 'Nope', address: 'ltc1qnope' })).rejects.toMatchObject({ code: 'invalid' });
    expect((await b.updateContact({ id: added.id, label: "Mum's" })).label).toBe("Mum's");
    await b.removeContact({ id: added.id });
    expect((await b.contacts()).map((c) => c.label)).toEqual(['A shop']);
  });

  it('adds, names and switches accounts, each with its own coins', async () => {
    const w = (await b.wallet())!;
    expect(w.accounts!.map((a) => [a.index, a.name, a.current])).toEqual([[0, 'Main', true]]);
    await expect(b.addAccount({ name: 'Savings', passphrase: 'wrong' })).rejects.toMatchObject({ code: 'denied' });
    const added = await b.addAccount({ name: ' Savings ', passphrase: 'correct horse' });
    expect([added.index, added.name, added.current]).toEqual([1, 'Savings', false]);
    expect(added.address).not.toBe(w.receiveAddress);
    // a review open on Main, then a switch: the other account is empty, the plan is gone
    const p = await b.planSend({ to: w.receiveAddress.replace(/.$/, 'q'), amount: 1_000_000 });
    const on = await b.switchAccount({ index: 1 });
    expect([on.account, on.accountName, on.receiveAddress, on.balance.spendable]).toEqual([1, 'Savings', added.address, 0]);
    expect(await b.coins()).toEqual([]);
    expect(await b.inscriptions()).toEqual([]);
    await expect(b.confirm({ planId: p.id })).rejects.toBeTruthy();
    await b.renameAccount({ index: 1, name: 'Market' });
    // back: Main's coins again, and plans made there say so
    const back = await b.switchAccount({ index: 0 });
    expect(back.balance.spendable).toBe(w.balance.spendable);
    expect(back.accounts!.map((a) => a.name)).toEqual(['Main', 'Market']);
    await expect(b.switchAccount({ index: 7 })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('keeps bookmarks and history on this computer', async () => {
    await b.recordVisit({ location: 'bob.ltc', title: "Bob's Bait Shop" });
    await b.recordVisit({ location: 'bob.ltc', title: "Bob's Bait Shop" });
    await b.recordVisit({ location: 'pixel.ltc', title: "Pixel's Arcade" });
    expect((await b.history({})).map((v) => v.location)).toEqual(['pixel.ltc', 'bob.ltc']);
    // the sample wallet's: a personal toolbar folder, and bob.ltc followed
    const before = await b.bookmarks();
    expect(before.filter((m) => m.folder === TOOLBAR_FOLDER).map((m) => m.title)).toEqual(["Bob's Bait Shop", "Pixel's Arcade", 'Area 51', "What's Cool"]);
    const mark = await b.addBookmark({ location: 'recipes.ltc@2/', title: 'The pie', folder: 'Reading', follow: true });
    const following = await b.feed({ only: 'following', limit: 100 });
    expect(new Set(following.map((e) => e.name))).toEqual(new Set(['bob.ltc', 'recipes.ltc']));
    await b.removeBookmark({ id: mark.id });
    expect(await b.bookmarks()).toEqual(before);
    await b.clearHistory();
    expect(await b.history({})).toEqual([]);
    expect(await b.shareLink({ name: 'bob.ltc' })).toBe(null);
  });

  it('keeps every version of a site for the Wayback strip, and What\'s Cool as a curator\'s webring', async () => {
    const bob = await b.resolve({ input: 'bob.ltc@2/' });
    expect(bob.history!.map((v) => v.number)).toEqual([1, 2, 3, 4, 5]);
    expect(bob.history![4]).toMatchObject({ message: 'New MIDI file' });
    const cool = (await b.webrings()).find((r) => r.title === "What's Cool")!;
    expect(cool).toMatchObject({ neighborhood: false, owner: { name: 'cool.ltc' } });
    expect(cool.members.map((m) => m.name)).toEqual(['pixel.ltc', 'poems.ltc', 'bob.ltc', 'recipes.ltc', 'mazes.ltc', 'pluto.ltc']);
  });

  it('remixes a site: its files stay the inscriptions they were, so only what changed is inscribed', async () => {
    const site = await b.createSite({ title: 'My bait shop', from: { kind: 'remix', from: 'bob.ltc' } });
    expect(site.source).toEqual({ kind: 'remix', from: 'bob.ltc@5/' });
    const bob = await b.resolve({ input: 'bob.ltc' });
    expect(site.files).toBe(Object.keys(bob.tree!).length);
    await b.writeFile({ id: site.id, path: 'index.html', text: '<!doctype html><title>Mine</title><h1>My bait shop</h1>' });
    const plan = await b.planPublish({ id: site.id, message: 'Remix of bob.ltc' });
    expect(plan.reused.map((r) => r.path).sort()).toEqual(Object.keys(bob.tree!).filter((p) => p !== 'index.html').sort());
    expect(plan.inscriptions.filter((i) => i.path).map((i) => i.path)).toEqual(['index.html']);
    expect(plan.summary[1]).toContain('reused from bob.ltc@5/');
  });

  it('shows Litecoin, live: the node, the mempool, the blocks with what happened on The New Internet', async () => {
    const view = await b.network();
    expect(view).toMatchObject({ network: 'playground', source: 'netview', node: { state: 'synced', chain: 'regtest' }, unknown: [], problems: [] });
    expect(view.blocks).toHaveLength(8);
    expect(view.blocks![0]!.height).toBe((await b.status()).height);
    const ops = view.blocks!.flatMap((x) => x.ni?.ops ?? []);
    expect(ops).toContainEqual(expect.objectContaining({ kind: 'commit', version: 5, message: 'New MIDI file' }));
    expect(ops).toContainEqual(expect.objectContaining({ kind: 'name', name: 'nova.ltc' }));
    expect(view.mempool.estimates).toEqual({ 1: 5, 3: 2, 6: 1 });
    expect(view.index.ni.sites).toBeGreaterThanOrEqual(20);
    // the wallet's claim of lab.ltc is on its way
    expect(view.ours.length).toBeGreaterThan(0);
    const seen: string[] = [];
    const off = b.subscribe((e) => {
      if (e.type === 'network') seen.push(...e.changed);
    });
    b.mine();
    off();
    expect(seen).toContain('blocks');
  });

  it('is there without a wallet too, where alice.ltc is someone else\'s', async () => {
    const fresh = new MockBackend({ blockMs: 0, latencyMs: 0, fresh: true });
    expect(await fresh.resolve({ input: 'alice.ltc' })).toMatchObject({ kind: 'site', yours: false, title: "Alice's Corner of the Web" });
    expect((await fresh.webrings()).find((r) => r.title === 'Area 51')!.mine).toBe(false);
  });
});

describe('guestbooks', () => {
  it('reads a guestbook newest first, a page at a time, as its rules leave it', async () => {
    const first = await b.guestbook({ name: 'pluto.ltc', limit: 8 });
    expect(first.entries).toHaveLength(8);
    expect(first.more).toBe(true);
    expect(first.hidden).toBe(1);
    expect(first.count).toBe(19);
    expect(first.entries[0]!.at >= first.entries[1]!.at).toBe(true);
    expect(first.entries.some((e) => e.from === null)).toBe(true);
    const next = await b.guestbook({ name: 'pluto.ltc', limit: 8, before: first.entries.at(-1)!.id });
    expect(next.entries[0]!.id).not.toBe(first.entries.at(-1)!.id);
    const last = await b.guestbook({ name: 'pluto.ltc', limit: 8, before: next.entries.at(-1)!.id });
    expect(last.more).toBe(false);
    expect(first.entries.length + next.entries.length + last.entries.length).toBe(19);
    // the site's root reads the same book: it is the site's, not the name's
    expect((await b.guestbook({ name: first.site, limit: 8 })).entries).toEqual(first.entries);
    await expect(b.guestbook({ name: 'hello.ltc' })).rejects.toMatchObject({ code: 'not-found' });
  });

  it('signs a guestbook as a name or anonymously, and the entry shows once it is in a block', async () => {
    vi.useFakeTimers();
    const named = await b.planSign({ site: 'bob.ltc', message: 'Hi Bob! From alice.', from: 'alice.ltc' });
    expect(named.kind).toBe('guestbook.sign');
    expect(planProblems(named)).toEqual([]);
    expect(named.inscriptions[0]).toMatchObject({ op: 'sign' });
    expect(named.inscriptions[0]!.parent).toBeTruthy();
    expect(named.txs[1]!.inputs[0]!.kind).toBe('parent');
    expect(named.fees.postage).toBe(10_000);
    await b.discardPlan({ planId: named.id });
    const anon = await b.planSign({ site: 'bob.ltc', message: 'Nice shop.' });
    expect(anon.inscriptions[0]!.parent).toBeUndefined();
    expect(anon.txs[1]!.inputs.map((i) => i.kind)).toEqual(['commit']);
    await b.confirm({ planId: anon.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    const book = await b.guestbook({ name: 'bob.ltc' });
    expect(book.entries[0]).toMatchObject({ from: null, text: 'Nice shop.' });
  });

  it('refuses an entry the rules would leave out, or one that is too long', async () => {
    await expect(b.planSign({ site: 'cool.ltc', message: 'Hi!' })).rejects.toMatchObject({ code: 'denied' });
    await expect(b.planSign({ site: 'cool.ltc', message: 'Hi!', from: 'alice.ltc' })).resolves.toMatchObject({ kind: 'guestbook.sign' });
    await expect(b.planSign({ site: 'bob.ltc', message: 'x'.repeat(281) })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planSign({ site: 'bob.ltc', message: 'tab\there' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(b.planSign({ site: 'bob.ltc', message: 'Hi', from: 'notes.lits' })).rejects.toMatchObject({ code: 'invalid' });
  });

  it("lets the site's holder hide an entry or a name, and say who may sign", async () => {
    vi.useFakeTimers();
    const before = await b.guestbook({ name: 'alice.ltc' });
    expect(before.hidden).toBe(1);
    const bob = before.entries.find((e) => e.from === 'bob.ltc')!;
    const plan = await b.planGuestbookRules({ site: 'alice.ltc', hide: [...before.rules.hide, 'bob.ltc'], signers: 'names' });
    expect(plan.kind).toBe('guestbook.rules');
    expect(planProblems(plan)).toEqual([]);
    expect(plan.inscriptions[0]).toMatchObject({ op: 'guestbook', parent: before.site });
    expect(plan.summary.join(' ')).toContain('every entry from bob.ltc');
    await b.confirm({ planId: plan.id });
    await vi.advanceTimersByTimeAsync(2000);
    b.mine();
    const after = await b.guestbook({ name: 'alice.ltc' });
    expect(after.rules).toMatchObject({ signers: 'names', hide: [...before.rules.hide, 'bob.ltc'] });
    expect(after.entries.map((e) => e.id)).not.toContain(bob.id);
    expect(after.entries.every((e) => e.from !== null)).toBe(true);
    expect(after.count + after.hidden).toBe(before.count + before.hidden);
    // only the holder can change them, and only to something new
    await expect(b.planGuestbookRules({ site: 'bob.ltc', signers: 'nobody' })).rejects.toMatchObject({ code: 'denied' });
    await expect(b.planGuestbookRules({ site: 'alice.ltc', signers: 'names' })).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('addresses', () => {
  it('sends each spend\'s change to an address of its own, and names to the inscription address', async () => {
    vi.useFakeTimers();
    const w = (await b.wallet())!;
    expect(w.inscriptionAddress).toBeTruthy();
    expect((await b.names()).every((n) => n.owner === w.inscriptionAddress)).toBe(true);
    const changeOf = (p: Awaited<ReturnType<typeof b.planNameClaim>>) => p.txs.flatMap((t) => t.outputs).find((o) => o.kind === 'change')?.address;
    const one = await b.planNameClaim({ name: 'maya' });
    expect(one.txs[1]!.outputs.find((o) => o.kind === 'postage')!.address).toBe(w.inscriptionAddress);
    await b.confirm({ planId: one.id });
    const two = await b.planNameClaim({ name: 'zoe' });
    expect(changeOf(two)).toBeTruthy();
    expect(changeOf(two)).not.toBe(changeOf(one));
  });

  it('names a webring by its number, the place Go to shows', async () => {
    const rings = await b.webrings();
    const area51 = rings.find((r) => r.title === 'Area 51')!;
    const t = await b.resolve({ input: area51.id });
    expect(t.location).toMatch(/^ring:\d+$/);
    expect((await b.resolve({ input: t.location })).ids.ring).toBe(area51.id);
    expect((await b.searchNetwork({ query: 'area' })).find((h) => h.kind === 'ring')?.location).toBe(t.location);
  });

  it('keeps a domain for site hosts, checked as the core checks it', async () => {
    const s = await b.settings();
    expect(s.endpoints.playground.sitesDomain).toBeNull();
    const sites = { ...s.endpoints.playground, sitesDomain: 'Sites.Example.' };
    expect((await b.updateSettings({ endpoints: { playground: sites } })).endpoints.playground.sitesDomain).toBe('sites.example');
    await expect(b.updateSettings({ endpoints: { playground: { ...sites, sitesDomain: 'https://x.example/' } } })).rejects.toMatchObject({ code: 'invalid' });
    expect((await b.updateSettings({ endpoints: { playground: { ...sites, sitesDomain: '' } } })).endpoints.playground.sitesDomain).toBeNull();
  });
});
