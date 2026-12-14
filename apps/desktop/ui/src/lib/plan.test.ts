import { describe, expect, it } from 'vitest';
import type { ChainStatus, Operation } from '../backend/types';
import { claimPlan, sendPlan } from './plans.fixture';
import { canTip, claimEstimate, feeFarAbove, operationTitle, planExpired, planLine, planProblems, planSecondsLeft, planTotals, planWords, stateTone, tipNote } from './plan';

const ME = 'rltc1pme';
const U = 'b'.repeat(64);

describe('plan totals', () => {
  it('adds up a claim', () => {
    const t = planTotals(claimPlan());
    expect(t.cost).toBe(12_608);
    expect(t.network).toBe(608);
    expect(t.payment).toBe(0);
    expect(t.spend).toBe(12_608); // 1,000,000 in, 987,392 back as change
    expect(t.vsize).toBe(304);
    expect(t.inscriptions).toBe(1);
    expect(t.bytes).toBe(39);
  });

  it('counts a payment in what leaves the balance, not in the cost', () => {
    const t = planTotals(sendPlan());
    expect(t.cost).toBe(140);
    expect(t.payment).toBe(1_000_000);
    expect(t.spend).toBe(1_000_140);
  });

  it('leaves a parent out of what is spent', () => {
    const p = claimPlan();
    p.kind = 'name.set';
    p.txs[1]!.inputs.unshift({ outpoint: `${U}:9`, value: 10_000, address: ME, kind: 'parent' });
    p.txs[1]!.outputs.unshift({ address: ME, value: 10_000, kind: 'postage' });
    expect(planTotals(p).spend).toBe(12_608);
    expect(planTotals(p).inputs).toBe(1_010_000);
    expect(planProblems(p)).toEqual([]);
  });
});

describe('plan checks', () => {
  it('passes consistent plans', () => {
    expect(planProblems(claimPlan())).toEqual([]);
    expect(planProblems(sendPlan())).toEqual([]);
  });

  it('catches a total that does not add up', () => {
    const p = claimPlan();
    p.fees.total = 12_000;
    expect(planProblems(p)[0]).toMatch(/total \(12000\)/);
    const s = sendPlan();
    s.fees.total = s.fees.network; // the payment left out of what leaves the balance
    expect(planProblems(s)[0]).toMatch(/total \(140\)/);
  });

  it('catches a transaction whose fee is not inputs minus outputs', () => {
    const p = claimPlan();
    p.txs[0]!.outputs[1]!.value -= 1000;
    const problems = planProblems(p);
    expect(problems.some((s) => s.includes('Transaction 1 (commit) pays 1308'))).toBe(true);
  });

  it('takes a runestone with no coins, and no other output without them', () => {
    const p = sendPlan();
    const tx = p.txs[0]!;
    tx.outputs.push({ kind: 'runestone', address: '', value: 0 });
    expect(planProblems(p)).toEqual([]);
    tx.outputs.at(-1)!.value = 546;
    tx.fee -= 546;
    p.fees.network -= 546;
    p.fees.total -= 546;
    expect(planProblems(p)).toContain("Transaction 1's runestone carries coins.");
    const q = sendPlan();
    q.txs[0]!.outputs.push({ ...q.txs[0]!.outputs[0]!, kind: 'change', value: 0 });
    expect(planProblems(q)).toContain('Transaction 1 has an empty output.');
  });

  it('catches a tip that is not where it says: another amount, an output the plan does not show, a payment missing', () => {
    const p = claimPlan();
    p.fees.tip = 3_000;
    p.fees.total = 13_608;
    expect(planProblems(p).some((s) => s.includes('tip outputs'))).toBe(true);
    const hidden = claimPlan();
    hidden.payments = [];
    expect(planProblems(hidden).some((s) => s.includes("plan's payments"))).toBe(true);
    const elsewhere = claimPlan();
    elsewhere.payments![0]!.address = 'rltc1pother';
    expect(planProblems(elsewhere)).toContain('A payment of the plan is not in its transactions.');
  });

  it('knows when a plan expires', () => {
    const p = claimPlan();
    expect(planExpired(p, Date.parse('2026-10-31T12:09:59Z'))).toBe(false);
    expect(planExpired(p, Date.parse('2026-10-31T12:10:00Z'))).toBe(true);
    expect(planSecondsLeft(p, Date.parse('2026-10-31T12:08:00Z'))).toBe(120);
    expect(planSecondsLeft(sendPlan())).toBe(null);
  });
});

const op = (o: Partial<Operation>): Operation => ({
  id: 'op', kind: 'name.claim', state: 'committed', txids: [], createdAt: '', updatedAt: '', ...o,
});

describe('a plan in words', () => {
  it('leaves the cost lines to the Cost box', () => {
    const plan = { ...claimPlan(), summary: [
      'Mint 10.5 wv2q (LTC-20)',
      '  credits   rltc1p… (your inscription address), once it is in a block and while the supply lasts',
      '  message   {"p":"ltc-20","op":"mint","tick":"wv2q","amt":"10.5"}',
      '  fees      313 litoshis (313 vB at 1 lit/vB)',
      '  postage   10,000 litoshis (stays in the outputs that hold your inscriptions)',
      '  tip       1,000 litoshis = 0.00001 LTC (a gift to The New Internet)',
      '  total     10,313 litoshis = 0.00010313 LTC',
      'a total of what moved is still a sentence',
    ] };
    expect(planWords(plan)).toEqual([plan.summary[1], plan.summary[2], plan.summary[7]]);
  });
});

describe('operations in words', () => {
  it('titles operations', () => {
    expect(operationTitle(op({ name: 'zed.ltc' }))).toBe('Claim zed.ltc');
    expect(operationTitle(op({ kind: 'site.publish', site: 's1' }), 'Home page')).toBe('Publish Home page');
    expect(operationTitle(op({ kind: 'send' }))).toBe('Send LTC');
  });
  it('colors states', () => {
    expect(stateTone('final')).toBe('final');
    expect(stateTone('committed')).toBe('pending');
    expect(stateTone('stuck')).toBe('failed');
  });
});

describe('the tip line', () => {
  it('says what it is, and about how many dollars only where a price is known', () => {
    const plan = claimPlan();
    expect(tipNote(plan)).toBe('a gift to The New Internet');
    expect(tipNote({ ...plan, fees: { ...plan.fees, tipUsd: 0.01 } })).toBe('a gift to The New Internet, about $0.01');
  });

  it('is offered on plans that inscribe or mint, never on a send', () => {
    expect(canTip(claimPlan())).toBe(true);
    expect(canTip(sendPlan())).toBe(false);
  });
});

describe('a claim quoted before a name is typed', () => {
  it('adds the network fee at the normal speed and the postage, nothing else', () => {
    const status = { fees: { slow: 1, normal: 2, fast: 5, minimum: 1 } } as ChainStatus;
    expect(claimEstimate(status, 10_000)).toBe(686 + 10_000);
  });
});

describe('a fee rate far above what the network asks', () => {
  const estimates = { slow: 1, normal: 1, fast: 2, minimum: 1 };
  it('warns past four times the next block\'s rate and ten more, and says about what it costs beyond it', () => {
    const plan = { ...sendPlan(), feeRate: 40, fees: { ...sendPlan().fees, network: 8_000 } };
    expect(feeFarAbove(plan, estimates)).toEqual({ fast: 2, extra: 7_600 });
  });
  it('keeps quiet in reason, on a quiet chain, and without estimates', () => {
    expect(feeFarAbove({ ...sendPlan(), feeRate: 8 }, estimates)).toBeNull();
    expect(feeFarAbove({ ...sendPlan(), feeRate: 11 }, estimates)).toBeNull();
    expect(feeFarAbove({ ...sendPlan(), feeRate: 40 }, undefined)).toBeNull();
  });
});

describe('planLine', () => {
  it('parts ni-core\'s label from what it says, and leaves a plain sentence whole', () => {
    expect(planLine("  after     whoever holds that address holds the runes; this can't be undone")).toEqual({
      label: 'After', text: "whoever holds that address holds the runes; this can't be undone",
    });
    expect(planLine('  back      1240 DEMO•RUNE, to rltc1p…')).toEqual({ label: 'Back', text: '1240 DEMO•RUNE, to rltc1p…' });
    expect(planLine('It takes under a minute.')).toEqual({ label: null, text: 'It takes under a minute.' });
    // a label of 9 letters, padded to 10 as ni-core pads them
    expect(planLine('  inscribes its name, "NOSHI•RUNE", as text, to rltc1p…')).toEqual({ label: 'Inscribes', text: 'its name, "NOSHI•RUNE", as text, to rltc1p…' });
    expect(planLine('  the commit goes now')).toEqual({ label: null, text: 'the commit goes now' });
    expect(planLine('  output 1  250.5 nosh  {"p":"ltc-20"}')).toEqual({ label: 'Output 1', text: '250.5 nosh  {"p":"ltc-20"}' });
    expect(planLine('from 1 output of this wallet')).toEqual({ label: null, text: 'from 1 output of this wallet' });
    // a message to sign's further lines, under the first
    expect(planLine('            nonce 7c1d')).toEqual({ label: '', text: 'nonce 7c1d' });
  });
});
