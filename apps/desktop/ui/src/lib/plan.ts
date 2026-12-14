// ni-desktop-ui — reading a Plan: what it costs, what leaves the spendable balance, whether its numbers add up,
// and the words for its kind. The review sheet, agent approvals and Activity all read plans through this.

import type { ChainStatus, FeeEstimates, Litoshis, Operation, OperationState, Plan, PlanKind, PlanOutput } from '../backend/types';

export interface PlanTotals {
  /** Fees to miners, from the plan's fees. */
  network: number;
  postage: number;
  tip: number;
  /** network + postage + tip */
  cost: number;
  /** Sent to other addresses (a send's amount). */
  payment: number;
  /** What leaves the spendable balance: plain coins in, minus change back. */
  spend: number;
  /** Coins and parents put in from outside the plan (not the commit outputs it makes itself). */
  inputs: number;
  change: number;
  vsize: number;
  inscriptions: number;
  bytes: number;
}

const sum = (xs: readonly number[]): number => xs.reduce((n, x) => n + x, 0);
const outputsOf = (plan: Plan, kind: PlanOutput['kind']) =>
  plan.txs.flatMap((tx) => tx.outputs.filter((o) => o.kind === kind));

export function planTotals(plan: Plan): PlanTotals {
  const coinsIn = sum(plan.txs.flatMap((tx) => tx.inputs.filter((i) => i.kind === 'coin').map((i) => i.value)));
  const parentsIn = sum(plan.txs.flatMap((tx) => tx.inputs.filter((i) => i.kind === 'parent').map((i) => i.value)));
  const change = sum(outputsOf(plan, 'change').map((o) => o.value));
  return {
    network: plan.fees.network,
    postage: plan.fees.postage,
    tip: plan.fees.tip,
    cost: plan.fees.network + plan.fees.postage + plan.fees.tip,
    payment: sum(outputsOf(plan, 'payment').map((o) => o.value)),
    spend: coinsIn - change,
    inputs: coinsIn + parentsIn,
    change,
    vsize: sum(plan.txs.map((tx) => tx.vsize)),
    inscriptions: plan.inscriptions.length,
    bytes: sum(plan.inscriptions.map((i) => i.bytes)),
  };
}

/**
 * What doesn't add up in a plan, in sentences; empty when it is consistent. The review sheet refuses to confirm a
 * plan with problems: they mean the core and the interface disagree, and money is involved.
 */
/** How many times the next block's rate a plan's rate has to be before the review warns, and by how much at least. */
const FAR_ABOVE = 4;
const FAR_ABOVE_BY = 10;

/**
 * A fee rate far above what the network asks for its next block: over FAR_ABOVE times the fast estimate and at least
 * FAR_ABOVE_BY lit/vB more (on a quiet chain, 4 against 1 lit/vB is no fortune). Says the fast rate and about what the
 * plan pays beyond it; null when the rate is in reason, or the estimates aren't known.
 */
export function feeFarAbove(plan: Plan, estimates: FeeEstimates | undefined): { fast: number; extra: Litoshis } | null {
  const fast = estimates ? Math.max(estimates.fast, estimates.normal) : 0;
  if (!(fast > 0) || plan.feeRate <= fast * FAR_ABOVE || plan.feeRate - fast < FAR_ABOVE_BY) return null;
  return { fast, extra: Math.round(plan.fees.network * (1 - fast / plan.feeRate)) };
}

export function planProblems(plan: Plan): string[] {
  const out: string[] = [];
  const { network, postage, tip, total } = plan.fees;
  const payment = sum(outputsOf(plan, 'payment').map((o) => o.value));
  if (network + postage + tip + payment !== total) {
    out.push(`The total (${total}) is not the network fee, postage, tip and payment added up (${network + postage + tip + payment}).`);
  }
  const txFees = sum(plan.txs.map((tx) => tx.fee));
  if (txFees !== network) out.push(`The transactions' fees (${txFees}) differ from the network fee (${network}).`);
  plan.txs.forEach((tx, i) => {
    const diff = sum(tx.inputs.map((x) => x.value)) - sum(tx.outputs.map((x) => x.value));
    if (diff !== tx.fee) out.push(`Transaction ${i + 1} (${tx.role}) pays ${diff} in fees, not ${tx.fee}.`);
    if (tx.inputs.length === 0) out.push(`Transaction ${i + 1} (${tx.role}) has no inputs.`);
    // a runestone (a rune mint's or send's message) carries no coins, as ord makes it; every other output carries some
    for (const o of tx.outputs) {
      const empty = o.kind === 'runestone' ? o.value !== 0 : !Number.isSafeInteger(o.value) || o.value <= 0;
      if (empty) out.push(o.kind === 'runestone' ? `Transaction ${i + 1}'s runestone carries coins.` : `Transaction ${i + 1} has an empty output.`);
    }
  });
  // no silent payments: what the transactions tip is what the plan says, output for output
  const tipOut = sum(outputsOf(plan, 'tip').map((o) => o.value));
  if (tipOut !== tip) out.push(`The tip outputs (${tipOut}) differ from the tip (${tip}).`);
  const payments = plan.payments ?? [];
  if (sum(payments.map((p) => p.amount)) !== tip) out.push(`The plan's payments differ from the tip (${tip}).`);
  for (const p of payments) {
    const o = plan.txs[p.tx]?.outputs[p.vout];
    if (!o || o.kind !== 'tip' || o.value !== p.amount || o.address !== p.address) out.push('A payment of the plan is not in its transactions.');
  }
  // a plan with no transaction (a message to sign) pays no network, so it has no fee rate
  if (plan.txs.length > 0 && (!Number.isFinite(plan.feeRate) || plan.feeRate <= 0)) out.push('The fee rate is not a positive number.');
  return out;
}

/** True when the plan is past its expiry. */
export const planExpired = (plan: Plan, now: number = Date.now()): boolean =>
  plan.expiresAt !== undefined && Date.parse(plan.expiresAt) <= now;

/** Seconds left before the plan expires, or null when it has no expiry. */
export function planSecondsLeft(plan: Plan, now: number = Date.now()): number | null {
  if (!plan.expiresAt) return null;
  return Math.max(0, Math.round((Date.parse(plan.expiresAt) - now) / 1000));
}

interface KindWords {
  /** As a noun phrase in lists: "Claim a name". */
  label: string;
  /** On the confirm button. */
  verb: string;
  /** In the past tense, for toasts. */
  done: string;
}

export const KIND_WORDS: Record<PlanKind, KindWords> = {
  'name.claim': { label: 'Claim a name', verb: 'Claim', done: 'Claim sent' },
  'name.set': { label: 'Update a name', verb: 'Update name', done: 'Name update sent' },
  'name.transfer': { label: 'Transfer a name', verb: 'Transfer', done: 'Transfer sent' },
  'site.publish': { label: 'Publish a site', verb: 'Publish', done: 'Publish sent' },
  'site.restore': { label: 'Restore a version', verb: 'Restore', done: 'Restore sent' },
  'ring.create': { label: 'Create a webring', verb: 'Create webring', done: 'Webring sent' },
  'ring.update': { label: 'Update a webring', verb: 'Update webring', done: 'Webring update sent' },
  inscribe: { label: 'Inscribe', verb: 'Inscribe', done: 'Inscription sent' },
  send: { label: 'Send LTC', verb: 'Send', done: 'Payment sent' },
  transfer: { label: 'Transfer an inscription', verb: 'Transfer', done: 'Transfer sent' },
  recover: { label: 'Recover coins', verb: 'Recover', done: 'Recovery sent' },
  'guestbook.sign': { label: 'Sign a guestbook', verb: 'Sign', done: 'Guestbook entry sent' },
  'guestbook.rules': { label: 'Change a guestbook', verb: 'Change guestbook', done: 'Guestbook change sent' },
  'rune.mint': { label: 'Mint a rune', verb: 'Mint', done: 'Mint sent' },
  'rune.send': { label: 'Send runes', verb: 'Send runes', done: 'Runes sent' },
  'rune.etch': { label: 'Etch a rune', verb: 'Etch', done: 'Etch sent' },
  'market.buy': { label: 'Buy on the Market', verb: 'Buy', done: 'Purchase sent' },
  'market.list': { label: 'Sell on the Market', verb: 'Sell', done: 'Put up for sale' },
  'market.stop': { label: 'Stop a sale', verb: 'Stop selling', done: 'Sale stopped' },
  split: { label: 'Split a coin', verb: 'Split', done: 'Split sent' },
  'message.sign': { label: 'Sign a message', verb: 'Sign', done: 'Message signed' },
};

/** "Claim", "Publish"… */
export const kindVerb = (kind: PlanKind): string => KIND_WORDS[kind].verb;
/** "Claim a name", "Publish a site"… */
export const kindLabel = (kind: PlanKind): string => KIND_WORDS[kind].label;

/** The headline of a plan: its first summary line, or its kind. */
export const planTitle = (plan: Plan): string => plan.summary[0] ?? kindLabel(plan.kind);

/** A cost line of ni-core's summary ("  fees      313 litoshis (…)"), as the terminal shows what a plan costs. */
const COST_LINE = /^\s*(fee|fees|postage|tip|total)\s/;

/**
 * What a plan does, in its own sentences: its summary after the headline, without the cost lines, which the review's
 * Cost box shows to the litoshi already.
 */
export const planWords = (plan: Plan): string[] => plan.summary.slice(1).filter((line) => !COST_LINE.test(line));

/**
 * A labelled line of ni-core's summary ("  after     whoever holds it…"): the terminal's two columns, the label padded
 * to 10, so a label of 9 letters ("  inscribes its name") has one space after it; a numbered one ("  output 1  …")
 * names a batch's place.
 */
const LABELLED_LINE = /^\s+(?:([a-z]+(?: \d+)?)\s{2,}|([a-z]{9})\s)(\S.*)$/;

/**
 * One of a plan's sentences, as the review shows it: ni-core's label ("after", "rules", "supply") apart from what it
 * says, as the terminal shows them in two columns, so "after whoever holds…" doesn't read as one run-on sentence.
 */
export function planLine(line: string): { label: string | null; text: string } {
  const [, padded, nine, text] = LABELLED_LINE.exec(line) ?? [];
  const word = padded ?? nine;
  if (word && text) return { label: word.charAt(0).toUpperCase() + word.slice(1), text };
  // a labelled entry's next line (a message to sign, line by line), under its text: the label column left empty
  if (CONTINUED_LINE.test(line)) return { label: '', text: line.trim() };
  return { label: null, text: line.trim() };
}

/** A labelled entry's further line, as ni-core writes it: indented past the label column (12 spaces) to its text. */
const CONTINUED_LINE = /^ {12}\S/;

/** "Claim zed.ltc", "Publish Home page": an operation in one line. */
export function operationTitle(op: Operation, siteTitle?: string | null): string {
  const what = op.name ?? siteTitle ?? null;
  const verb = KIND_WORDS[op.kind].verb;
  if (op.kind === 'site.restore') return what ? `Restore ${what}` : 'Restore a version';
  if (op.kind === 'guestbook.sign') return what ? `Sign ${what}'s guestbook` : kindLabel(op.kind);
  if (op.kind === 'guestbook.rules') return what ? `Change ${what}'s guestbook` : kindLabel(op.kind);
  if (op.kind === 'inscribe' || op.kind === 'send' || op.kind === 'recover') return kindLabel(op.kind);
  return what ? `${verb} ${what}` : kindLabel(op.kind);
}

/** States in which an operation still moves without help. */
export const IN_FLIGHT: readonly OperationState[] = ['planned', 'signed', 'committed', 'revealed', 'confirmed'];
export const isInFlight = (s: OperationState): boolean => IN_FLIGHT.includes(s);
export const needsAttention = (s: OperationState): boolean => s === 'stuck' || s === 'failed';

export const STATE_WORDS: Record<OperationState, string> = {
  planned: 'Planned',
  signed: 'Signed',
  committed: 'Committed',
  revealed: 'Revealed',
  confirmed: 'Confirmed',
  final: 'Final',
  failed: 'Failed',
  stuck: 'Stuck',
};

/** The tone of a state's badge: green final, amber pending, red failed, gray the rest. */
export function stateTone(s: OperationState): 'final' | 'pending' | 'failed' | 'neutral' {
  if (s === 'final') return 'final';
  if (s === 'failed' || s === 'stuck') return 'failed';
  if (s === 'planned') return 'neutral';
  return 'pending';
}

/** Beside a plan's tip: what it is, and about how many dollars where a price is known (never a guess). */
export function tipNote(plan: Plan): string {
  return plan.fees.tipUsd === undefined ? 'a gift to The New Internet' : `a gift to The New Internet, about $${plan.fees.tipUsd.toFixed(2)}`;
}

/** The tips offered, in litoshis; any other amount can be typed. */
export const TIP_PRESETS = [20_000, 50_000, 100_000] as const;

/** Whether a plan can carry a tip: one that inscribes or mints. */
export const canTip = (plan: Plan): boolean => plan.inscriptions.length > 0 || plan.kind === 'rune.mint';

/** A claim's vsize as ni-core plans one: the sealed claim (commit), then the name itself (reveal). */
export const CLAIM_VBYTES = 154 + 189;

/**
 * What a claim costs before any name is typed (the plan has the exact number): the network fee at the normal speed
 * and the postage that stays with the name. Nothing else: inscribing is free.
 */
export function claimEstimate(status: ChainStatus, postage: Litoshis): Litoshis {
  return Math.ceil(CLAIM_VBYTES * status.fees.normal) + postage;
}
