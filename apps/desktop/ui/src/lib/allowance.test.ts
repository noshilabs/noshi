import { describe, expect, it } from 'vitest';
import type { Allowance } from '../backend/types';
import { actionList, allowanceSummary, budgetUse, decide, defaultMode, resetsIn } from './allowance';
import { claimPlan } from './plans.fixture';

const allowance = (a: Partial<Allowance> = {}): Allowance => ({
  agentId: 'claude-code',
  network: 'playground',
  mode: 'auto',
  dailyBudget: 50_000,
  spentToday: 20_000,
  actions: ['name.claim', 'site.publish', 'inscribe'],
  resetsAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-10-30T00:00:00Z',
  ...a,
});

describe('allowance display', () => {
  it('lists actions in a sentence', () => {
    expect(actionList([])).toBe('nothing');
    expect(actionList(['send'])).toBe('send LTC');
    expect(actionList(['name.claim', 'site.publish', 'inscribe'])).toBe('claim names, publish sites and inscribe files');
  });

  it('sums up an allowance in one sentence', () => {
    expect(allowanceSummary(allowance())).toBe(
      'Confirms by itself up to 0.0005 LTC a day on Playground: may claim names, publish sites and inscribe files.',
    );
    expect(allowanceSummary(allowance({ mode: 'ask', network: 'mainnet' }))).toBe('Asks you before every spend on Mainnet.');
    expect(allowanceSummary(allowance({ mode: 'block', network: 'mainnet' }))).toBe("Can't spend on Mainnet.");
    expect(allowanceSummary(allowance({ actions: [] }))).toMatch(/nothing is allowed by itself/);
    expect(allowanceSummary(allowance(), 'lit')).toMatch(/up to 50,000 lit a day/);
  });

  it('measures the budget', () => {
    expect(budgetUse(allowance())).toEqual({ spent: 20_000, budget: 50_000, remaining: 30_000, percent: 40, over: false });
    expect(budgetUse(allowance({ spentToday: 60_000 }))).toMatchObject({ remaining: 0, percent: 100, over: true });
    expect(budgetUse(allowance({ dailyBudget: 0, spentToday: 0 }))).toMatchObject({ remaining: 0, percent: 100 });
  });

  it('says when the budget resets', () => {
    expect(resetsIn(allowance(), Date.parse('2026-10-31T18:00:00Z'))).toBe('resets in 6 h');
    expect(resetsIn(allowance(), Date.parse('2026-10-31T23:35:00Z'))).toBe('resets in 25 min');
  });

  it('makes a new agent ask before every spend, on every network, until it gets an allowance', () => {
    for (const n of ['playground', 'regtest', 'testnet', 'mainnet'] as const) expect(defaultMode(n)).toBe('ask');
  });
});

describe('decisions', () => {
  it('confirms a plan within the budget and actions', () => {
    const d = decide(allowance(), claimPlan());
    expect(d.verdict).toBe('auto');
    expect(d.reason).toBe("Within today's budget: 0.00017392 LTC left after it.");
  });

  it('asks when the plan is over what is left today', () => {
    const d = decide(allowance({ spentToday: 40_000 }), claimPlan());
    expect(d.verdict).toBe('ask');
    expect(d.reason).toBe("It costs 0.00012608 LTC, over what is left of today's budget (0.0001 LTC).");
  });

  it('asks when the action is not allowed', () => {
    const d = decide(allowance({ actions: ['site.publish'] }), claimPlan());
    expect(d).toEqual({ verdict: 'ask', reason: 'It may not claim names by itself.' });
  });

  it('asks every time in ask mode, and refuses when blocked', () => {
    expect(decide(allowance({ mode: 'ask' }), claimPlan()).verdict).toBe('ask');
    expect(decide(allowance({ mode: 'block' }), claimPlan())).toEqual({
      verdict: 'refuse', reason: 'Spending is off for this agent on Playground.',
    });
  });

  it('refuses a plan for another network', () => {
    const d = decide(allowance({ network: 'mainnet' }), claimPlan());
    expect(d.verdict).toBe('refuse');
    expect(d.reason).toMatch(/for Mainnet; the plan is on Playground/);
  });
});
