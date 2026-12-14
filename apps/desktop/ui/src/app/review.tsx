// ni-desktop-ui — the one way to spend (docs/APP.md): every spend is a dialog. Plain words first (what it does, how
// long it takes, nothing is sent until you click), then what it costs, then "Details >>" for the precise controls:
// the speed (fee rate), the coins, each step with its size and fee, and the raw transactions. ⌘↵ presses the default
// button; Esc cancels. The dialog also handles what stops a plan: a locked wallet (unlock here), too few coins (the
// funding box, with play coins on the playground), an expired plan (plan again).
//
// usePlanFlow is the life of a plan in a dialog (made, made again at another speed or with new inputs, confirmed or
// discarded); PlanCost and PlanDetails draw it. The claim, publish and agent-request dialogs use the same pieces.
//
// Inscribing is free. Where the network has a tip address, the cost box of a plan that inscribes or mints has a Tip
// row: the setting's amount (none unless the person chose one), changed or removed here for this one plan.
//
// On mainnet every review says it is real money, with what the spend is worth in dollars, its confirm button says so
// ("Claim (spends real LTC)"), and a spend over Preferences' line asks for the password again (useRealMoney, M8).

import { useQueryClient } from '@tanstack/react-query';
import {
  createContext, type ReactNode, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { BackendError, type Operation, type Plan, type PlanKind, type PlanTx } from '../backend/types';
import { aboutBlocks, aboutTime, formatAmount, formatBytes, formatFeeRate, formatUsd, formatVsize, paymentUri, plural } from '../lib/format';
import { KIND_WORDS, TIP_PRESETS, canTip, feeFarAbove, planExpired, planLine, planProblems, planTitle, planTotals, planWords, tipNote } from '../lib/plan';
import { shortType } from '../lib/paths';
import { Amount, type FeeChoice, feeRateOf } from '../ui/amount';
import { Dialog } from '../ui/dialog';
import { KIND_ACTION, KindIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Button, Callout, DetailsButton, Field, Group, Radios, Select, TextInput } from '../ui/primitives';
import { usePrefs } from '../ui/prefs';
import { QrCode } from '../ui/qr';
import { useToast } from '../ui/toast';
import { useBackend } from './backend';
import { qk, useSettings, useStatus, useWallet } from './data';
import { navigate } from './router';
import { useBusyWhile } from './status';

export type MakePlan = (feeRate?: number) => Promise<Plan>;

export interface ReviewRequest {
  /** Makes the plan; called again with a fee rate when the speed changes in Details. */
  make: MakePlan;
  /** Sent: the operation, and the plan it was confirmed from (an app asking for a transfer is answered by its reveal). */
  onConfirmed?: (op: Operation, plan: Plan) => void;
  /** Closed without sending: what stopped the plan, if anything did. Whoever asked for it is told so. */
  onCancel?: (error: BackendError | null) => void;
  /**
   * The confirm button's word, and the toast's once it is sent, where the plan's kind says less than what it does: an
   * LTC-20 deploy is an inscription to the core, and its button says Deploy.
   */
  verb?: string;
  done?: string;
}

const ReviewContext = createContext<(r: ReviewRequest) => void>(() => {});
/** review({ make }) opens the review dialog for a plan. */
export const useReview = () => useContext(ReviewContext);

export function ReviewProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ReviewRequest | null>(null);
  const [key, setKey] = useState(0);
  const review = useCallback((r: ReviewRequest) => {
    setRequest(r);
    setKey((k) => k + 1);
  }, []);
  return (
    <ReviewContext.Provider value={review}>
      {children}
      {request && <ReviewDialog key={key} request={request} onClose={() => setRequest(null)} />}
    </ReviewContext.Provider>
  );
}

// ---------------------------------------------------------------- the plan's life in a dialog

export type PlanPhase = 'idle' | 'planning' | 'ready' | 'error' | 'confirming' | 'done';

export interface PlanFlow {
  phase: PlanPhase;
  plan: Plan | null;
  error: BackendError | null;
  fee: FeeChoice;
  setFee: (f: FeeChoice) => void;
  /** Plans again with this tip for this one plan: litoshis, 0 for none. Until it is called, the setting's is used. */
  setTip: (tip: number) => void;
  canConfirm: boolean;
  /**
   * Signs and sends the plan; the operation, or null when it didn't go (the error says why). `passphrase`: a mainnet
   * spend over Preferences' line needs it again.
   */
  confirm: (opts?: { passphrase?: string }) => Promise<Operation | null>;
  replan: () => void;
  unlock: (passphrase: string) => Promise<void>;
}

/**
 * Makes the plan while `make` is set, again whenever `key` changes (new inputs) or the speed does, and discards every
 * plan that isn't confirmed. `make` may change identity freely; only `key` says when to plan again.
 */
export function usePlanFlow(make: MakePlan | null, key: string): PlanFlow {
  const backend = useBackend();
  const qc = useQueryClient();
  const status = useStatus().data;
  const settings = useSettings().data;
  const [fee, setFeeState] = useState<FeeChoice>(() => ({ preset: settings?.fees.preset ?? 'normal', custom: String(settings?.fees.customRate ?? '') }));
  const [state, setState] = useState<{ phase: PlanPhase; plan: Plan | null; error: BackendError | null }>({
    phase: make ? 'planning' : 'idle', plan: null, error: null,
  });
  const makeRef = useRef(make);
  const planRef = useRef<Plan | null>(null);
  const confirmed = useRef(false);
  const seq = useRef(0);
  // Until the tip is changed here, the backend plans with the setting's
  const [tip, setTipState] = useState<number | null>(null);
  const tipRef = useRef<number | null>(null);
  // Until the speed is changed, the backend plans at the default from Settings
  const [touched, setTouched] = useState(false);
  const rate = status ? feeRateOf(fee, status.fees) : null;
  const rateRef = useRef(touched ? rate : null);
  useLayoutEffect(() => {
    makeRef.current = make;
    rateRef.current = touched ? rate : null;
    tipRef.current = tip;
  });

  const run = useCallback(async () => {
    const n = ++seq.current;
    const m = makeRef.current;
    const old = planRef.current;
    planRef.current = null;
    if (old) void backend.discardPlan({ planId: old.id }).catch(() => {});
    if (!m) {
      setState({ phase: 'idle', plan: null, error: null });
      return;
    }
    setState((s) => ({ ...s, phase: 'planning', error: null }));
    try {
      if (tipRef.current !== null) await backend.setPlanTip({ tip: tipRef.current });
      const p = await m(rateRef.current ?? undefined);
      if (n !== seq.current) {
        void backend.discardPlan({ planId: p.id }).catch(() => {});
        return;
      }
      planRef.current = p;
      setState({ phase: 'ready', plan: p, error: null });
    } catch (e) {
      if (n !== seq.current) return;
      setState({ phase: 'error', plan: null, error: BackendError.from(e) });
    }
  }, [backend]);

  // New inputs plan again; so does another speed, once it is a number
  const rateKey = touched && rate !== null ? String(rate) : '';
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => {
    void run();
  }, [key, rateKey, tip, run]);

  // Whatever wasn't confirmed is discarded when the dialog goes
  useEffect(() => () => {
    seq.current++;
    const p = planRef.current;
    if (p && !confirmed.current) void backend.discardPlan({ planId: p.id }).catch(() => {});
    // the tip chosen here was for this plan only
    if (tipRef.current !== null) void backend.setPlanTip({ tip: null }).catch(() => {});
  }, [backend]);

  useBusyWhile(state.phase === 'planning' || state.phase === 'confirming');

  const plan = state.plan;
  const canConfirm = state.phase === 'ready' && !!plan && planProblems(plan).length === 0;

  const confirm = async (opts?: { passphrase?: string }): Promise<Operation | null> => {
    const p = planRef.current;
    if (!p || !canConfirm) return null;
    if (planExpired(p)) {
      void run();
      return null;
    }
    setState((s) => ({ ...s, phase: 'confirming' }));
    try {
      const op = await backend.confirm({ planId: p.id, ...(opts?.passphrase ? { passphrase: opts.passphrase } : {}) });
      confirmed.current = true;
      void qc.invalidateQueries({ queryKey: qk.operations });
      setState((s) => ({ ...s, phase: 'done' }));
      return op;
    } catch (e) {
      const err = BackendError.from(e);
      // a password missing or wrong leaves the plan as it was, ready to confirm again
      setState((s) => ({ ...s, phase: err.code === 'passphrase' ? 'ready' : 'error', error: err }));
      return null;
    }
  };

  const unlock = async (passphrase: string) => {
    try {
      await backend.unlock({ passphrase });
      void qc.invalidateQueries({ queryKey: qk.wallet });
      void run();
    } catch (e) {
      setState((s) => ({ ...s, error: BackendError.from(e) }));
    }
  };

  return {
    phase: state.phase,
    plan,
    error: state.error,
    fee,
    setFee: (f) => {
      setTouched(true);
      setFeeState(f);
    },
    setTip: setTipState,
    canConfirm,
    confirm,
    replan: () => void run(),
    unlock,
  };
}

// ---------------------------------------------------------------- real money (mainnet)

/**
 * What a plan spends of the person's: what leaves the balance, or its total where that is more. A thing taken home
 * from its sale box pays its fee out of its own coin, so nothing leaves the balance, but the fee is still spent (and
 * the core asks the password by the total).
 */
const planSpend = (plan: Plan): number => Math.max(planTotals(plan).spend, plan.fees.total);

/** Above this, a mainnet spend asks for the password again (Settings.confirmAbove's default). */
export const CONFIRM_ABOVE = 1_000_000;

/** The lines Preferences and the Wallet offer for confirmAbove: every spend, or over 0.001, 0.01 or 0.1 LTC. */
export const CONFIRM_CHOICES = [0, 100_000, 1_000_000, 10_000_000] as const;

/** The minutes with nobody at the window after which the wallet locks itself (Settings.lockAfterMinutes; 15 unset). */
export const LOCK_CHOICES = [5, 15, 30, 60, 240] as const;
export const LOCK_AFTER = 15;
export const lockWords = (m: number): string => (m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`);

export interface RealMoney {
  /** The plan spends real money: mainnet. */
  real: boolean;
  /** Over Preferences' line, or the core asked: the password goes with the confirm. */
  needsPassword: boolean;
  password: string;
  setPassword: (p: string) => void;
  /** The confirm button can be pressed: no password needed, or one typed. */
  ready: boolean;
  /** For confirm: the password when one is needed. */
  passphrase: string | undefined;
  /** "Claim (spends real LTC)" on mainnet, "Claim" elsewhere. */
  verb: (v: string) => string;
}

/** What a review needs on mainnet: the words, the dollars, and the password over the line (M8). */
export function useRealMoney(plan: Plan | null, error?: BackendError | null): RealMoney {
  const status = useStatus().data;
  const settings = useSettings().data;
  const wallet = useWallet().data;
  const [password, setPassword] = useState('');
  // a signature spends nothing, on mainnet as anywhere: no red box, no password
  const real = (plan?.network ?? status?.network) === 'mainnet' && !isSignature(plan);
  const above = settings?.confirmAbove ?? CONFIRM_ABOVE;
  const over = real && !!plan && planSpend(plan) > above && wallet?.hasPassphrase !== false;
  const needsPassword = over || error?.code === 'passphrase';
  return {
    real, needsPassword, password, setPassword, ready: !needsPassword || password.length > 0,
    passphrase: needsPassword ? password : undefined,
    verb: (v) => (real ? `${v} (spends real LTC)` : v),
  };
}

/** The red box of every real-money review: it can't be undone, what it is worth, and the password over the line. */
export function RealMoneyBox({ money, plan, error, onSubmit }: { money: RealMoney; plan: Plan | null; error?: BackendError | null; onSubmit?: () => void }) {
  const status = useStatus().data;
  const settings = useSettings().data;
  const id = useId();
  if (!money.real) return null;
  const spend = plan ? planSpend(plan) : null;
  const usd = spend !== null && status?.price ? formatUsd(spend, status.price.usd) : null;
  return (
    <Callout tone="danger" title="Real money: this can't be undone">
      <p>
        {spend !== null ? <>It spends <b>{formatAmount(spend)}</b>{usd ? <>, {usd}</> : null} of real Litecoin. </> : 'It spends real Litecoin. '}
        Once it is sent, nobody can take it back.
      </p>
      {money.needsPassword && (
        <form className="realmoney__password" onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}>
          <label htmlFor={id}>
            {error?.code === 'passphrase' ? error.message : `Over ${formatAmount(settings?.confirmAbove ?? CONFIRM_ABOVE)}: type your password to confirm it.`}
          </label>
          <TextInput id={id} type="password" value={money.password} onChange={(e) => money.setPassword(e.target.value)} autoComplete="current-password" data-autofocus="" />
        </form>
      )}
    </Callout>
  );
}

// ---------------------------------------------------------------- the pieces

/** The large icon of a kind of spend, for the dialog's corner: its action's own icon. */
export const KindArt = ({ kind }: { kind: PlanKind }) => <KindIcon kind={kind} size={32} />;

const POSTAGE_NOTE: Partial<Record<PlanKind, string>> = {
  'name.claim': 'stays with your name',
  'name.set': 'stays with your name',
  'name.transfer': 'goes with the name',
  transfer: 'goes with it',
  'site.publish': 'stays with your site',
  'site.restore': 'stays with your site',
  'ring.create': 'stays with the webring',
  'ring.update': 'stays with the webring',
  inscribe: 'stays with your files',
  'guestbook.sign': 'stays with you, with your entry',
  'guestbook.rules': 'stays with your site',
  'rune.mint': 'stays with the runes you mint',
  'rune.send': 'goes with the runes, and stays with the rest',
  'rune.etch': 'stays with the etching and the premine',
};

/**
 * The Tip row's control: none, the amounts offered, or another amount in litoshis. Shown only where the network has a
 * tip address, on a plan that inscribes or mints.
 */
function TipChoice({ plan, onTip }: { plan: Plan; onTip: (tip: number) => void }) {
  const prefs = usePrefs();
  const [other, setOther] = useState<string | null>(null);
  const tip = plan.fees.tip;
  const preset = tip === 0 || (TIP_PRESETS as readonly number[]).includes(tip);
  const amount = Number(other);
  return (
    <span className="cost__tip">
      <Select
        size="sm"
        aria-label="Tip"
        value={other !== null || !preset ? 'other' : String(tip)}
        onChange={(e) => {
          if (e.target.value === 'other') return setOther(tip > 0 ? String(tip) : '');
          setOther(null);
          onTip(Number(e.target.value));
        }}
        options={[
          { value: '0', label: 'No tip' },
          ...TIP_PRESETS.map((lit) => ({ value: String(lit), label: formatAmount(lit, prefs.unit) })),
          { value: 'other', label: 'Another amount…' },
        ]}
      />
      {other !== null && (
        <>
          <TextInput
            className="cost__tip-other"
            inputMode="numeric"
            aria-label="Tip in litoshis"
            placeholder="litoshis"
            value={other}
            onChange={(e) => setOther(e.target.value.replace(/\D/g, ''))}
          />
          <Button size="sm" disabled={!other || !Number.isSafeInteger(amount)} onClick={() => { setOther(null); onTip(amount); }}>Set</Button>
        </>
      )}
    </span>
  );
}

/**
 * What it costs, in a group box: each part, then the total that leaves your balance. With `onTip` (a plan the person
 * is making, not an agent's), a plan that can carry a tip has a Tip row where the network has a tip address.
 */
export function PlanCost({ plan, onTip }: { plan: Plan; onTip?: (tip: number) => void }) {
  const t = planTotals(plan);
  const status = useStatus().data;
  const offer = !!onTip && !!status?.tipAddress && canTip(plan);
  return (
    <Group label="Cost">
      <table className="cost">
        <tbody>
          {t.payment > 0 && (
            <tr><td>Amount <small>(to the recipient)</small></td><td><Amount lit={t.payment} /></td></tr>
          )}
          <tr><td>Network fee</td><td><Amount lit={plan.fees.network} /></td></tr>
          {plan.fees.postage > 0 && (
            <tr><td>Postage <small>({POSTAGE_NOTE[plan.kind] ?? 'stays with what you make'})</small></td><td><Amount lit={plan.fees.postage} /></td></tr>
          )}
          {(offer || plan.fees.tip > 0) && (
            <tr>
              <td>Tip <small>({tipNote(plan)})</small>{offer && <TipChoice plan={plan} onTip={onTip} />}</td>
              <td>{plan.fees.tip > 0 ? <Amount lit={plan.fees.tip} /> : 'None'}</td>
            </tr>
          )}
          {t.spend < plan.fees.total
            ? <tr className="cost__total"><td>Total <small>(out of the coin it moves, not your balance)</small></td><td><Amount lit={plan.fees.total} /></td></tr>
            : <tr className="cost__total"><td>Total</td><td><Amount lit={t.spend} /></td></tr>}
        </tbody>
      </table>
    </Group>
  );
}

/** The cost's place while the plan is being made, so the dialog doesn't jump. */
export function PlanCostPending({ text = 'Working out the cost…', idle = false }: { text?: string; idle?: boolean }) {
  return (
    <Group label="Cost">
      <p className="cost__pending" aria-live="polite">{!idle && <span className="spinner" aria-hidden="true" />}{text}</p>
    </Group>
  );
}

const ROLE_WORD: Record<PlanTx['role'], string> = { commit: 'Commit', reveal: 'Reveal', send: 'Send' };

function stepWords(kind: PlanKind, tx: PlanTx, i = 0): string {
  if (tx.role === 'send') {
    if (kind === 'name.transfer') return 'Moves the name to its new owner';
    if (kind === 'transfer') return 'Moves it to its new holder';
    if (kind === 'recover') return 'Brings the coins back';
    if (kind === 'split') return 'Splits the coin into new coins of yours';
    // a repeat mint: a transaction each, each paid from the change of the one before
    if (kind === 'rune.mint') return i > 0 ? 'Mints the runes to you again, paid from the change of the one before' : 'Mints the runes to you';
    // ord's split: an output for each recipient after the runestone and the runes coming back
    if (kind === 'rune.send') return tx.outputs.filter((o) => o.kind === 'postage').length > 2 ? 'Gives each recipient its runes on an output of its own, the rest back to you' : 'Gives the runes to the recipient, the rest back to you';
    return 'Sends the coins';
  }
  if (kind === 'name.claim') return tx.role === 'commit' ? 'Prepares the claim, without showing the name yet' : 'Writes the name after the first is in a block; it is yours once this one is too';
  if (kind === 'site.publish' || kind === 'site.restore') return tx.role === 'commit' ? 'Seals the new files' : 'Writes them on Litecoin, a block later';
  if (kind === 'guestbook.sign') return tx.role === 'commit' ? 'Seals your entry' : 'Writes it in the guestbook, a block later';
  // ord's etching: the name stays hidden in the commit until the reveal etches it, 5 blocks later
  if (kind === 'rune.etch') return tx.role === 'commit' ? 'Commits to the rune, without showing its name yet' : 'Etches the rune once the commit is 5 blocks deep; sent by itself then';
  return tx.role === 'commit' ? 'Seals what is written next' : 'Writes it on Litecoin, a block later';
}

const INPUT_WORDS = { coin: 'Coin', parent: 'Inscription (parent)', commit: 'Commit output' } as const;
const OUTPUT_WORDS = { postage: 'Postage', change: 'Change, back to you', tip: 'Tip, your gift', payment: 'Payment', commit: 'Commit output', runestone: 'Runestone (what the runes do)' } as const;

/** An input's word: what a "parent" is depends on the plan, the runes a rune send moves, the inscription a transfer does. */
function inputWords(kind: PlanKind, input: PlanTx['inputs'][number]['kind']): string {
  if (input === 'parent' && kind === 'rune.send') return 'Runes (yours, moving)';
  if (input === 'parent' && (kind === 'transfer' || kind === 'name.transfer')) return 'Inscription (moving)';
  return INPUT_WORDS[input];
}

/**
 * Details: the speed (fee rate), the coins, each step with its size and fee, the inscriptions, and the raw
 * transactions. `fixed` shows the speed as planned (an agent's request can't be planned again here).
 */
export function PlanDetails({
  plan, fee, onFee, fixed, explorer, extra, id,
}: {
  plan: Plan;
  fee?: FeeChoice;
  onFee?: (f: FeeChoice) => void;
  fixed?: boolean;
  explorer?: string | null;
  /** More rows at the end, like the files of a publish. */
  extra?: ReactNode;
  id?: string;
}) {
  const status = useStatus().data;
  const [raw, setRaw] = useState(false);
  const rawId = useId();
  // the wallet's own coins: not a step's change that pays for the next
  const own = new Set(plan.txs.map((tx) => tx.txid).filter(Boolean));
  const coins = plan.txs.flatMap((tx) => tx.inputs.filter((i) => i.kind === 'coin' && !own.has(i.outpoint.split(':')[0]))).length;
  // The change, when one step makes it: in a chain of steps each one's change pays for the next (the grid has them all)
  const changes = plan.txs.flatMap((tx) => tx.outputs.filter((o) => o.kind === 'change'));
  const link = (kind: 'output' | 'address', v: string) => (explorer ? `${explorer}/${kind}/${v}` : null);
  const estimates = status?.fees;
  return (
    <Group label="Details" id={id}>
      <div className="plan-details">
        <div className="plan-details__row">
          <span className="plan-details__label">Speed:</span>
          {fixed || !fee || !onFee || !estimates ? (
            <span>{formatFeeRate(plan.feeRate)}, as planned</span>
          ) : (
            <>
              <Radios
                label="Speed"
                value={fee.preset}
                onChange={(preset) => onFee({ preset, custom: preset === 'custom' ? fee.custom || String(estimates.normal) : fee.custom })}
                options={[
                  { value: 'slow', label: `Slow, ${formatFeeRate(estimates.slow)}` },
                  { value: 'normal', label: `Normal, ${formatFeeRate(estimates.normal)}` },
                  { value: 'fast', label: `Fast, ${formatFeeRate(estimates.fast)}` },
                  { value: 'custom', label: 'Custom' },
                ]}
              />
              {fee.preset === 'custom' && (
                <TextInput
                  size="sm"
                  mono
                  aria-label="Custom speed, litoshis per vbyte"
                  inputMode="decimal"
                  value={fee.custom}
                  onChange={(e) => onFee({ ...fee, custom: e.target.value })}
                  suffix={<span className="input__unit">lit/vB</span>}
                  wrapperClassName="plan-details__custom"
                  invalid={!(Number(fee.custom) > 0)}
                />
              )}
            </>
          )}
        </div>
        <div className="plan-details__row">
          <span className="plan-details__label">Coins:</span>
          {/* a thing taken home pays its way out of its own coin: none of the balance's is spent */}
          <span>{coins === 0 ? 'None of your balance' : plan.pickedByHand ? `You picked ${plural(coins, 'coin')}` : `Picked for you (${plural(coins, 'coin')})`}</span>
        </div>
        {changes.length === 1 && (
          <div className="plan-details__row plan-details__row--top">
            <span className="plan-details__label">Change:</span>
            <span><Amount lit={changes[0]!.value} /> comes back to you. It's settling until the next block, and you can spend it right away.</span>
          </div>
        )}
        <table className="lv">
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">What it does</th>
              <th scope="col" className="is-num">Size</th>
              <th scope="col" className="is-num">Fee</th>
            </tr>
          </thead>
          <tbody>
            {plan.txs.map((tx, i) => (
              <tr key={i}>
                <td>{i + 1}. {ROLE_WORD[tx.role]}</td>
                <td>{stepWords(plan.kind, tx, i)}</td>
                <td className="is-num">{formatVsize(tx.vsize)}</td>
                <td className="is-num">{tx.fee.toLocaleString('en-US')} lit</td>
              </tr>
            ))}
          </tbody>
        </table>
        {plan.inscriptions.length > 0 && (
          <div className="plan-details__row plan-details__row--top">
            <span className="plan-details__label">Written:</span>
            <span>
              {writtenWords(plan)}, {formatBytes(plan.inscriptions.reduce((n, x) => n + x.bytes + (x.metadataBytes ?? 0), 0))}
              {plan.reused.length > 0 && <>; {plural(plan.reused.length, 'file')} reused, not written again</>}
              {plan.kind !== 'inscribe' && plan.inscriptions.some((x) => x.path) && (
                <span className="plan-details__files">
                  {plan.inscriptions.filter((x) => x.path).map((x) => `${x.path} (${shortType(x.contentType)}, ${formatBytes(x.bytes)})`).join(' · ')}
                </span>
              )}
            </span>
          </div>
        )}
        {plan.kind === 'rune.etch' && <EtchTerms plan={plan} />}
        {(plan.kind === 'inscribe' || plan.kind === 'rune.etch') && <InscriptionTags plan={plan} />}
        {extra}
        <div>
          <button type="button" className="linklike" aria-expanded={raw} aria-controls={rawId} onClick={() => setRaw(!raw)}>
            {raw ? 'Hide the transactions' : 'Show the transactions'}
          </button>
        </div>
        {raw && (
          <div className="plan-details__raw" id={rawId}>
            {plan.txs.map((tx, i) => (
              <div className="tx" key={i}>
                <div className="tx__head">
                  <b>{i + 1}. {ROLE_WORD[tx.role]}</b>
                  <span className="tx__meta">{formatVsize(tx.vsize)} · fee {tx.fee.toLocaleString('en-US')} lit · {formatFeeRate(plan.feeRate)}</span>
                </div>
                <div className="tx__io">
                  <div className="tx__side">
                    <div className="tx__side-label">In</div>
                    {tx.inputs.map((x, j) => (
                      <div className="tx__line" key={j}>
                        <MonoId value={x.outpoint} href={link('output', x.outpoint)} />
                        <Amount lit={x.value} unit="lit" />
                        <span className="tx__kind">{inputWords(plan.kind, x.kind)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="tx__side">
                    <div className="tx__side-label">Out</div>
                    {tx.outputs.map((o, j) => (
                      <div className="tx__line" key={j}>
                        <MonoId value={o.address} href={link('address', o.address)} />
                        <Amount lit={o.value} unit="lit" />
                        <span className="tx__kind">{OUTPUT_WORDS[o.kind]}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
            <pre className="raw mono">{JSON.stringify(plan, null, 2)}</pre>
          </div>
        )}
      </div>
    </Group>
  );
}

/**
 * What a plan writes, in words: a publish is its version and its new files ("the version and 2 new files, 3
 * inscriptions"), so "2 new files" elsewhere never seems to disagree with the count.
 */
function writtenWords(plan: Plan): string {
  const files = plan.inscriptions.filter((x) => x.path).length;
  const version = plan.inscriptions.some((x) => x.op === 'commit');
  const n = plural(plan.inscriptions.length, 'inscription');
  if (!version) return n;
  const parts = [plan.inscriptions.some((x) => !x.op && !x.path) ? 'its home page' : null, 'the version', files ? plural(files, 'new file') : null,
    plan.inscriptions.some((x) => x.op === 'set') ? 'the name pointed at it' : null].filter(Boolean);
  return `${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')} (${n})`;
}

/**
 * What an etching writes for good, in ni-core's own words (the lead says them in full): its symbol and decimals, its
 * mint and the window (blocks, or blocks after the etching), and turbo, said out.
 */
function EtchTerms({ plan }: { plan: Plan }) {
  const said = (label: string) => plan.summary.map(planLine).find((l) => l.label === label)?.text ?? null;
  const symbol = said('Symbol');
  const turbo = !!symbol?.endsWith('; turbo');
  return (
    <>
      <div className="plan-details__row plan-details__row--top">
        <span className="plan-details__label">Runestone:</span>
        <span>{[symbol?.replace(/; turbo$/, ''), said('Mints')].filter(Boolean).join('. ')}</span>
      </div>
      <div className="plan-details__row">
        <span className="plan-details__label">Turbo:</span>
        <span>{turbo ? 'On: the rune takes part in future runestone upgrades' : 'Off'}</span>
      </div>
    </>
  );
}

/** Each inscription of an Inscribe or an etching, with its tags in full: content type, body and metadata apart, encoding, pointer, parent. */
function InscriptionTags({ plan }: { plan: Plan }) {
  return (
    <table className="lv lv--tags">
      <thead>
        <tr>
          <th scope="col">Inscription</th>
          <th scope="col">Content type</th>
          <th scope="col" className="is-num">Body</th>
          <th scope="col" className="is-num">Metadata</th>
          <th scope="col">Pointer</th>
          <th scope="col">Parent</th>
        </tr>
      </thead>
      <tbody>
        {plan.inscriptions.map((x) => (
          <tr key={x.index}>
            <td><span className="mono">i{x.index}</span>{x.path ? ` ${x.path}` : ''}</td>
            <td className="mono">{x.contentType}</td>
            <td className="is-num">
              {x.rawBytes !== undefined && x.rawBytes !== x.bytes ? <>{formatBytes(x.rawBytes)} → </> : null}
              {formatBytes(x.bytes)}{x.encoding ? <span className="is-muted"> {x.encoding === 'br' ? 'brotli' : 'gzip'}</span> : null}
            </td>
            <td className="is-num">{x.metadataBytes ? formatBytes(x.metadataBytes) : <span className="is-muted">none</span>}</td>
            <td>{x.pointer ? `sat ${x.pointer.toLocaleString('en-US')}` : <span className="is-muted">first sat</span>}</td>
            <td>{x.parent ? <MonoId value={x.parent} copy={false} /> : <span className="is-muted">none</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What stops a plan, and the way past it: unlock, add coins, plan again. */
export function PlanTrouble({ flow }: { flow: PlanFlow }) {
  const wallet = useWallet().data;
  const status = useStatus().data;
  const [passphrase, setPassphrase] = useState('');
  const { error, plan } = flow;
  const short = error?.code === 'insufficient-funds' ? error.short ?? 0 : 0;
  // coins already on their way (play coins just asked for) cover it: wait for them, then work it out again
  const coming = !!wallet && short > 0 && wallet.balance.unconfirmed >= short;
  const spendable = wallet?.balance.spendable;
  const replan = flow.replan;
  const waiting = error?.code === 'insufficient-funds';
  useEffect(() => {
    if (waiting && spendable !== undefined) replan();
    // oxlint-disable-next-line react/exhaustive-deps
  }, [spendable]);
  const far = plan ? feeFarAbove(plan, status?.fees) : null;
  return (
    <>
      {plan && planProblems(plan).length > 0 && (
        <Callout tone="danger" title="This doesn't add up, so it can't be sent">
          {planProblems(plan).map((p, i) => <p key={i}>{p}</p>)}
        </Callout>
      )}
      {plan && far && (
        <Callout tone="warn" title="This fee rate is far above what the network asks"
          actions={<Button onClick={() => flow.setFee({ preset: 'fast', custom: '' })}>Use Fast Speed</Button>}>
          {formatFeeRate(plan.feeRate)}, where about {formatFeeRate(far.fast)} makes the next block: about {formatAmount(far.extra)} more than
          it needs to cost. Check the speed in Details before you go ahead.
        </Callout>
      )}
      {error?.code === 'fee-limit' && (
        <Callout tone="danger" title="The fee is over the limit, so nothing was planned"
          actions={<Button onClick={() => flow.setFee({ preset: 'normal', custom: '' })}>Use Normal Speed</Button>}>
          {error.message.replace(/\.$/, '')}. Use a slower speed, or raise the limit in Preferences, Fees, if you mean it.
        </Callout>
      )}
      {error?.code === 'fee-cap' && (
        <Callout tone="danger" title="The fee is over the wallet's hard limit, so nothing was planned"
          actions={<Button onClick={() => flow.setFee({ preset: 'normal', custom: '' })}>Use Normal Speed</Button>}>
          {error.message.replace(/\.$/, '')}.
        </Callout>
      )}
      {error?.code === 'locked' && (
        <Callout tone="info" title="Unlock the wallet first">
          <form
            className="unlock"
            onSubmit={(e) => {
              e.preventDefault();
              void flow.unlock(passphrase).then(() => setPassphrase(''));
            }}
          >
            <Field label="Password">
              <TextInput type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} data-autofocus="" />
            </Field>
            <Button type="submit" variant="primary">Unlock</Button>
          </form>
        </Callout>
      )}
      {coming && (
        <Callout tone="info" title="Your coins are on their way">
          {formatAmount(wallet.balance.unconfirmed)} come in with the next block{status ? `, in ${aboutTime(status.blockSeconds)}` : ''}.
          The cost shows here as soon as they do.
        </Callout>
      )}
      {error?.code === 'insufficient-funds' && wallet && !coming && (
        <FundingBox
          short={error.short ?? 0}
          address={wallet.receiveAddress}
          message={error.message}
          playground={status?.network === 'playground'}
          onFunded={flow.replan}
        />
      )}
      {error?.code === 'expired' && (
        <Callout tone="warn" title="The price changed" actions={<Button onClick={flow.replan}>Work it out again</Button>}>
          {error.message}
        </Callout>
      )}
      {error && !['locked', 'insufficient-funds', 'expired', 'passphrase', 'fee-limit', 'fee-cap'].includes(error.code) && (
        <Callout tone="danger" title="This can't be done right now" actions={<Button onClick={flow.replan}>Try again</Button>}>
          {error.message}
        </Callout>
      )}
    </>
  );
}

/** When the wallet is short: what is missing, the address and a QR for it, play coins on the playground. */
export function FundingBox({
  short, address, message, playground, onFunded,
}: { short: number; address: string; message: string; playground: boolean; onFunded: () => void }) {
  const backend = useBackend();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const faucet = async () => {
    setBusy(true);
    try {
      const r = await backend.faucet();
      toast({ title: 'Play coins on the way', body: `${formatAmount(r.amount)} arrive with the next block.`, tone: 'ok' });
      void qc.invalidateQueries({ queryKey: qk.wallet });
      onFunded();
    } catch (e) {
      toast({ title: 'No play coins', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="funding">
      <Callout tone="warn" title={`${formatAmount(short)} more is needed`}>{message}</Callout>
      <div className="funding__body">
        <QrCode text={paymentUri(address, short)} size={120} label="Payment request for the missing amount" />
        <div className="funding__text">
          <p>Send at least <Amount lit={short} /> to this wallet. It is worked out again once the coins are in a block.</p>
          <MonoId value={address} full label="Copy address" />
          <div className="funding__actions">
            {playground && <Button action="receive" onClick={() => void faucet()} loading={busy}>Get play coins</Button>}
            <Button onClick={onFunded}>Check again</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the review dialog for any plan

/** The plain words of a plan: how long it takes, then its own sentences. */
export function planLead(plan: Plan, blockSeconds: number): string[] {
  // a message to sign: no transaction, no block to wait for
  if (isSignature(plan)) return [...planWords(plan), 'Nothing moves and nothing is paid: it is a signature, done at once.'];
  return [...planWords(plan), `It takes ${aboutBlocks(plan.blocks, blockSeconds)}.`];
}

/** A plan that is a signature alone (a message to sign): no cost, no Activity, no real money at stake. */
export const isSignature = (plan: Plan | null): boolean => plan?.kind === 'message.sign';

function ReviewDialog({ request, onClose }: { request: ReviewRequest; onClose: () => void }) {
  const prefs = usePrefs();
  const toast = useToast();
  const status = useStatus().data;
  const settings = useSettings().data;
  const flow = usePlanFlow(request.make, 'once');
  const [details, setDetails] = useState(prefs.advanced);
  const detailsId = useId();
  const plan = flow.plan;
  const money = useRealMoney(plan, flow.error);
  // the account it spends from, said when the wallet has more than one; switched away since it was worked out, it
  // can't be sent (the wallet refuses another account's plan), only worked out again on the account in use
  const wallet = useWallet().data;
  const from = plan && wallet?.accounts && wallet.accounts.length > 1
    ? wallet.accounts.find((a) => a.index === (plan.account ?? 0))
    : undefined;
  const elsewhere = !!plan && wallet?.account !== undefined && (plan.account ?? 0) !== wallet.account;
  // a refusal says so in its own words below; the title doesn't go on saying it is still working
  const title = plan ? planTitle(plan) : flow.phase === 'error' ? 'Nothing was planned' : 'Working it out…';
  const verb = request.verb ?? (plan ? KIND_WORDS[plan.kind].verb : 'Confirm');
  const explorer = settings && status && !status.demo ? settings.endpoints[status.network].explorer : null;
  // closed without sending: whoever asked is told, once
  const sent = useRef(false);
  const close = () => {
    if (!sent.current) request.onCancel?.(flow.error);
    sent.current = true;
    onClose();
  };

  const go = async () => {
    if (plan && planExpired(plan)) {
      flow.replan();
      return;
    }
    if (!money.ready) return;
    const op = await flow.confirm({ passphrase: money.passphrase });
    if (!op || !plan) return;
    sent.current = true;
    toast(isSignature(plan)
      ? { title: request.done ?? KIND_WORDS[plan.kind].done, body: 'The signature is ready to copy. Nothing was sent.', tone: 'ok', icon: KIND_ACTION[plan.kind] }
      : {
        title: request.done ?? KIND_WORDS[plan.kind].done,
        body: `${planTitle(plan)}. Follow it in Activity.`,
        tone: 'ok',
        icon: KIND_ACTION[plan.kind],
        action: { label: 'Activity', onClick: () => navigate(`/activity/${op.id}`) },
      });
    request.onConfirmed?.(op, plan);
    onClose();
  };

  return (
    <Dialog
      open
      onClose={close}
      title={<><span className="sr-only">Review: </span>{title}</>}
      titleIcon={plan ? KIND_ACTION[plan.kind] : undefined}
      icon={plan ? <KindArt kind={plan.kind} /> : undefined}
      description={
        <>
          <h3>{title}</h3>
          {plan && planLead(plan, status?.blockSeconds ?? 150).map((l, i) => {
            const { label, text } = planLine(l);
            return label !== null
              ? <p key={i} className="review__line"><span className="review__label">{label}</span><span>{text}</span></p>
              : <p key={i}>{text}</p>;
          })}
          {from && <p className="review__line"><span className="review__label">account</span><span>{from.name} (account {from.index})</span></p>}
          <p>Nothing is sent until you click {verb}.</p>
        </>
      }
      footerStart={plan && !isSignature(plan) && <DetailsButton open={details} onToggle={() => setDetails(!details)} controls={detailsId} />}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" action={plan ? KIND_ACTION[plan.kind] : undefined} onClick={() => void go()} disabled={!flow.canConfirm || !money.ready || elsewhere} loading={flow.phase === 'confirming'}>
            {plan && planExpired(plan) ? 'Work it out again' : money.verb(verb)}
          </Button>
        </>
      }
    >
      <div className="review" aria-busy={flow.phase === 'planning'}>
        {elsewhere && (
          <Callout tone="danger" title="This was worked out for another account"
            actions={<Button onClick={() => flow.replan()}>Work It Out Again</Button>}>
            You switched to {wallet?.accountName ?? 'another account'} after it was worked out, so it can't be sent from here. Work it out again to
            {isSignature(plan!) ? ' sign' : ' spend'} from this account, or switch back.
          </Callout>
        )}
        <RealMoneyBox money={money} plan={plan} error={flow.error} onSubmit={() => void go()} />
        <PlanTrouble flow={flow} />
        {plan && isSignature(plan)
          ? <Group label="Cost"><p>Nothing: no transaction, only a signature.</p></Group>
          : plan ? <PlanCost plan={plan} onTip={flow.setTip} /> : !flow.error && <PlanCostPending />}
        {plan && details && !isSignature(plan) && <PlanDetails id={detailsId} plan={plan} fee={flow.fee} onFee={flow.setFee} explorer={explorer} />}
      </div>
    </Dialog>
  );
}
