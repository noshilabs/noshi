// ni-desktop-ui — what an agent may do by itself (docs/APP.md, Agents), in words people can check: the budget left
// today, the actions allowed, and why a plan goes through or waits. The core decides; this explains, in the same
// terms, so the Agents screen and an approval say the same thing the core did.

import type { Allowance, AllowanceMode, Network, Plan, PlanKind } from '../backend/types';
import { formatAmount } from './format';
import { planTotals } from './plan';

export const NETWORK_LABEL: Record<Network, string> = {
  mainnet: 'Mainnet',
  testnet: 'Testnet',
  regtest: 'Regtest',
  playground: 'Playground',
  custom: 'Custom',
};

/** Networks where coins are play coins. */
export const isPlayNetwork = (n: Network): boolean => n !== 'mainnet';

/**
 * The default for a new agent: it asks before every spend, on every network, until you give it an allowance (the
 * setup's last step). Play coins are free, but a habit of approving is worth more than the time it saves.
 */
export function defaultMode(_network: Network): AllowanceMode {
  return 'ask';
}

/** Actions in the words of the allowance editor. */
export const ACTION_WORDS: Record<PlanKind, string> = {
  'name.claim': 'claim names',
  'name.set': 'update names',
  'name.transfer': 'transfer names',
  'site.publish': 'publish sites',
  'site.restore': 'restore versions',
  'ring.create': 'create webrings',
  'ring.update': 'update webrings',
  inscribe: 'inscribe files',
  send: 'send LTC',
  transfer: 'give away sites and inscriptions',
  recover: 'recover coins',
  'guestbook.sign': 'sign guestbooks',
  'guestbook.rules': 'change their guestbooks',
  'rune.mint': 'mint runes',
  'rune.send': 'send runes',
  'rune.etch': 'etch runes',
  'market.buy': 'buy on the Market',
  'market.list': 'sell on the Market',
  'market.stop': 'stop sales on the Market',
  split: 'split coins',
  'message.sign': 'sign messages',
};

/** "claim names, publish sites and inscribe files" */
export function actionList(actions: readonly PlanKind[]): string {
  const words = actions.map((a) => ACTION_WORDS[a]);
  if (words.length === 0) return 'nothing';
  if (words.length === 1) return words[0]!;
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

export interface BudgetUse {
  spent: number;
  budget: number;
  remaining: number;
  /** 0–100, for the meter. */
  percent: number;
  over: boolean;
}

export function budgetUse(a: Pick<Allowance, 'dailyBudget' | 'spentToday'>): BudgetUse {
  const remaining = Math.max(0, a.dailyBudget - a.spentToday);
  const percent = a.dailyBudget > 0 ? Math.min(100, Math.round((a.spentToday / a.dailyBudget) * 100)) : 100;
  return { spent: a.spentToday, budget: a.dailyBudget, remaining, percent, over: a.spentToday > a.dailyBudget };
}

/** One sentence: what this agent may do on this network. */
export function allowanceSummary(a: Allowance, unit: 'ltc' | 'lit' = 'ltc'): string {
  const net = NETWORK_LABEL[a.network];
  if (a.mode === 'block') return `Can't spend on ${net}.`;
  if (a.mode === 'ask') return `Asks you before every spend on ${net}.`;
  if (a.actions.length === 0 || a.dailyBudget <= 0) return `Asks you before every spend on ${net}: nothing is allowed by itself.`;
  return `Confirms by itself up to ${formatAmount(a.dailyBudget, unit)} a day on ${net}: may ${actionList(a.actions)}.`;
}

/** "resets in 6 h", "resets in 25 min" */
export function resetsIn(a: Pick<Allowance, 'resetsAt'>, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((Date.parse(a.resetsAt) - now) / 1000));
  if (s < 60) return 'resets in under a minute';
  if (s < 3600) return `resets in ${Math.round(s / 60)} min`;
  return `resets in ${Math.round(s / 3600)} h`;
}

export interface Decision {
  verdict: 'auto' | 'ask' | 'refuse';
  reason: string;
}

/**
 * What the allowance does with a plan: confirm it by itself, ask you, or refuse it. Mainnet always asks unless the
 * allowance was set to auto there on purpose, and even then the budget and actions apply.
 */
export function decide(a: Allowance, plan: Plan, unit: 'ltc' | 'lit' = 'ltc'): Decision {
  const net = NETWORK_LABEL[a.network];
  if (plan.network !== a.network) {
    return { verdict: 'refuse', reason: `This allowance is for ${net}; the plan is on ${NETWORK_LABEL[plan.network]}.` };
  }
  if (a.mode === 'block') return { verdict: 'refuse', reason: `Spending is off for this agent on ${net}.` };
  if (a.mode === 'ask') return { verdict: 'ask', reason: `You approve every spend on ${net}.` };
  if (!a.actions.includes(plan.kind)) {
    const what = ACTION_WORDS[plan.kind];
    return { verdict: 'ask', reason: `It may not ${what} by itself.` };
  }
  const cost = planTotals(plan).spend;
  const { remaining } = budgetUse(a);
  if (cost > remaining) {
    return {
      verdict: 'ask',
      reason: `It costs ${formatAmount(cost, unit)}, over what is left of today's budget (${formatAmount(remaining, unit)}).`,
    };
  }
  return { verdict: 'auto', reason: `Within today's budget: ${formatAmount(remaining - cost, unit)} left after it.` };
}
