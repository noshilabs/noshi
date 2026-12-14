// crash-ui — the wallet's sheet for a transaction somebody else laid out. A web app asks; this shows what the
// wallet itself worked out the transaction does (ni-core's effect.rs) and the two buttons that decide it. It is a
// modal in the top layer, over the page that asked, so that page can neither cover it nor press it, and every word
// in it is the wallet's: nothing here is the asking page's text.
//
//   checking     the wallet is still working it out
//   review       what leaves and what comes, the total first; Cancel, and one button that says what it does
//   refused      the wallet's reason, and Close: there is nothing to press that signs
//   after        a receipt that moves (paid, being confirmed, yours), with a wheel and a clock on the step that is
//                under way; or what went wrong and that nothing was paid
//
// Four things are signed, each on a sheet of its own: a purchase (buy), a co-signed sale (sell), and an LTC-20
// listing (list) and its end (cancel), as UniSat and Magic Eden trade BRC-20. A listing pays nothing now: whoever
// buys the transfer pays the seller what the sheet says. Its end is a transaction, so it costs a small network fee,
// out of the transfer's own coin, and the transfer comes back. Anything else is drawn as a refusal, never as one of
// these.
//
// And Connect, once per app: whether it may see the wallet at all (the owner's words, docs/APPS.md).
//
// The button that signs can't be pressed in the sheet's first moments: a press already on its way to the page
// underneath must not land on it.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { aboutTime, formatLtcShort } from '@ni/lib/format';
import { useModal } from './modal';
import { Wheel } from './wheel';

/** What the wallet makes of a request. Amounts are litoshis. */
export interface Ask {
  /** The app that asks, as noshi knows it. */
  app: string;
  does: 'buy' | 'sell' | 'list' | 'cancel';
  /** What comes to the wallet (buy), would leave it (sell, list), or comes back to it (cancel): an LTC-20 transfer
   *  by what it moves, "120 nosh". */
  things: { id: string; label: string }[];
  /** Buy: everything that leaves the wallet, the network's part in it. Sell and list: what comes when it sells.
   *  Cancel: nothing. */
  amount: number;
  /** The network's part of a purchase, or of a cancel (out of the transfer's own coin). */
  fee: number;
  /** A sale of several things: what each one brings in when it sells, the same for all of them. */
  each?: number | null;
  /** Who else a purchase pays: by name where noshi knows one, by address otherwise. */
  payments: { to: string; name: string | null; amount: number }[];
  /** The wallet's reason, when it won't sign. */
  refused: string | null;
  /** The chain's time between blocks, as its node says; Litecoin's two and a half minutes when not given. */
  blockSeconds?: number;
  /** A listing or its cancel: the transfer's tick and amount, which the wallet checked against the index. */
  ltc20?: { tick: string; amount: string } | null;
}

/** Where a request stands: before the person decides, while it is signed, and what became of it. */
/** `sending`: signed and handed to the app, which hasn't said it went out yet. `failed.paid`: whether anything left the
 *  wallet, as noshi itself knows it ('no' when nothing was signed, or the chain says its coins are unspent). */
export type Step = 'review' | 'signing' | 'sending' | 'confirming' | 'done' | { failed: string; paid?: 'no' | 'unknown' };

/** How long the signing button waits before it can be pressed. */
const ARMS_AFTER_MS = 600;
/** Litecoin adds a block about every two and a half minutes: how long a payment usually waits to be confirmed, when the
 *  chain's own figure isn't given (Ask.blockSeconds). */
const BLOCK_SECONDS = 150;

const ltc = (litoshis: number): string => `${formatLtcShort(litoshis)} LTC`;
const short = (address: string): string => (address.length > 18 ? `${address.slice(0, 9)}…${address.slice(-6)}` : address);
const listed = (labels: string[]): string =>
  labels.length < 2 ? (labels[0] ?? 'nothing') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
/** The wallet's reason as a sentence of its own, with its amounts as people read them: "Not signed: it would take
 *  50000912 litoshis…" is "It would take 0.50000912 LTC…". */
export const reason = (refused: string): string => {
  const said = refused.replace(/^Not signed: /, '').replace(/(\d+) litoshis/g, (_, n: string) => ltc(Number(n)));
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
};

/** What the button needs typed first: the password to unlock the wallet, or (mainnet, over the limit) to confirm. */
export type Password = 'unlock' | 'confirm';

/** Whether the button that signs can be pressed yet: ARMS_AFTER_MS after the sheet is shown. */
function useArmed(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return armed;
}

/** The password a signing sheet asks for, when the wallet says it needs one. */
function PassField({ password, wrong, typed, onType, busy }: { password: Password; wrong?: boolean; typed: string; onType: (typed: string) => void; busy: boolean }) {
  return (
    <label className="cr-approve__pass">
      <span>
        {wrong ? 'That password isn’t right. ' : ''}
        {password === 'unlock' ? 'The wallet is locked. Type your password to unlock it and sign.' : 'This spends real money. Type your password to confirm it.'}
      </span>
      <input type="password" autoComplete="current-password" value={typed} onChange={(e) => onType(e.target.value)} disabled={busy} />
    </label>
  );
}

/** What one token of a listing brings in: exact, or "about" where the payout doesn't divide; null below a litoshi. */
export const perToken = (ask: Ask): string | null => {
  const tokens = Number(ask.ltc20?.amount);
  if (!(tokens > 0) || ask.amount <= 0) return null;
  const each = ask.amount / tokens;
  if (each < 1) return null;
  const whole = Math.round(each);
  return `${whole === each ? '' : 'about '}${ltc(whole)}`;
};

interface Deciding {
  ask: Ask; names: string; busy: boolean; real?: boolean; password?: Password | null; wrong?: boolean; onConfirm: (passphrase?: string) => void; onClose: () => void;
}

function Review({ ask, names, busy, real, password, wrong, onConfirm, onClose }: Deciding) {
  const armed = useArmed();
  const [typed, setTyped] = useState('');
  const buy = ask.does === 'buy';
  const one = ask.things.length === 1;
  return (
    <>
      <h2>{buy ? 'Buy' : 'Sell'} {names}</h2>
      <dl className="cr-approve__sum">
        <dt>{buy ? 'Total' : one ? 'You get, when it sells' : 'You get, when they all sell'}</dt>
        <dd>{ltc(ask.amount)}</dd>
      </dl>
      <dl className="cr-approve__rows">
        {buy ? <><dt>You get</dt><dd>{names}</dd></> : <><dt>You pay now</dt><dd>nothing</dd></>}
        {!buy && !one && ask.each != null && <><dt>For each one</dt><dd>{ltc(ask.each)}</dd></>}
      </dl>
      <p className="cr-approve__said">
        {buy
          ? `noshi checked this itself: ${names} ${one ? 'comes' : 'come'} to this wallet, and nothing else leaves it.`
          : `noshi checked this itself: ${names} ${one ? 'stays' : 'stay'} yours until a buyer pays that amount. ${ask.app} can’t take ${one ? 'it' : 'them'} or sell ${one ? 'it' : 'them'} for less, and you can end the sale yourself at any time.`}
      </p>
      {real && <RealMoney>{buy ? 'Once it is sent, nobody can take it back.' : `Once someone buys ${one ? 'it' : 'them'}, the sale can’t be taken back.`}</RealMoney>}
      {password && <PassField password={password} wrong={wrong} typed={typed} onType={setTyped} busy={busy} />}
      <div className="cr-approve__do">
        <button type="button" className="cr-now__surf" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="cr-now__visit" onClick={() => onConfirm(password ? typed : undefined)} disabled={busy || !armed || (!!password && !typed)}>
          {busy ? <><Wheel />Signing…</> : buy ? `Pay ${ltc(ask.amount)}` : one ? 'List item' : 'List items'}
        </button>
      </div>
      {buy && (
        <details>
          <summary>Where it goes</summary>
          <dl className="cr-approve__rows">
            {ask.payments.map((p) => (
              <Row key={p.to} label={p.name ?? short(p.to)} value={ltc(p.amount)} />
            ))}
            <Row label="The network" value={ltc(ask.fee)} />
          </dl>
          <p>It takes {aboutTime(ask.blockSeconds ?? BLOCK_SECONDS)} to be confirmed.</p>
        </details>
      )}
    </>
  );
}

/** An LTC-20 listing (the Market's signer requirements, 2): the transfer's coin and the seller's payout, signed
 *  SIGHASH_SINGLE|ANYONECANPAY. Nothing moves now. Whoever buys it pays the seller `amount`, and the coin goes to them
 *  only in that same transaction. */
function ListReview({ ask, names, busy, real, password, wrong, onConfirm, onClose }: Deciding) {
  const armed = useArmed();
  const [typed, setTyped] = useState('');
  const each = perToken(ask);
  return (
    <>
      <h2>List {names}</h2>
      <dl className="cr-approve__sum">
        <dt>You get, when it sells</dt>
        <dd>{ltc(ask.amount)}</dd>
      </dl>
      <dl className="cr-approve__rows">
        {each && <><dt>For each {ask.ltc20?.tick}</dt><dd>{each}</dd></>}
        <dt>You pay now</dt><dd>nothing</dd>
      </dl>
      <p className="cr-approve__said">
        noshi checked this itself: when someone buys {names}, the buyer pays you {ltc(ask.amount)}, after {ask.app}’s fee.
        Nothing moves until someone buys it: the transfer stays in your wallet until then.
      </p>
      <p className="cr-approve__said">
        Taking it off the market later sends the transfer back to you, which costs a small network fee. Until then your
        signature stays good, and {ask.app} keeps it private.
      </p>
      {real && <RealMoney>Once someone buys it, the sale can’t be taken back.</RealMoney>}
      {password && <PassField password={password} wrong={wrong} typed={typed} onType={setTyped} busy={busy} />}
      <div className="cr-approve__do">
        <button type="button" className="cr-now__surf" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="cr-now__visit" onClick={() => onConfirm(password ? typed : undefined)} disabled={busy || !armed || (!!password && !typed)}>
          {busy ? <><Wheel />Signing…</> : `List ${names}`}
        </button>
      </div>
    </>
  );
}

/** The end of an LTC-20 listing (the signer requirements, 4): the transfer's coin back to its own address, signed
 *  whole. It is a transaction, so the network takes a fee, out of that coin; the app sends it. Its dismiss button
 *  isn't "Cancel", which would read as the very thing it doesn't do. */
function CancelReview({ ask, names, busy, real, password, wrong, onConfirm, onClose }: Deciding) {
  const armed = useArmed();
  const [typed, setTyped] = useState('');
  const amount = ask.ltc20 ? `${ask.ltc20.amount} ${ask.ltc20.tick}` : names;
  return (
    <>
      <h2>End the listing of {names}</h2>
      <dl className="cr-approve__sum">
        <dt>The network takes</dt>
        <dd>{ltc(ask.fee)}</dd>
      </dl>
      <dl className="cr-approve__rows">
        <dt>Comes back to you</dt><dd>{names}</dd>
        <dt>The fee comes out of</dt><dd>the transfer’s own coin</dd>
      </dl>
      <p className="cr-approve__said">
        noshi checked this itself: it sends the transfer back to your own address, and that ends the listing. It costs a
        small network fee, {ltc(ask.fee)}, out of the transfer’s own coin. Nothing else leaves your wallet.
      </p>
      <p className="cr-approve__said">Once it is in a block, the {amount} {ask.ltc20 ? 'are' : 'is'} yours to use again.</p>
      {real && <RealMoney>The network fee is paid once it is sent.</RealMoney>}
      {password && <PassField password={password} wrong={wrong} typed={typed} onType={setTyped} busy={busy} />}
      <div className="cr-approve__do">
        <button type="button" className="cr-now__surf" onClick={onClose} disabled={busy}>Keep Listing</button>
        <button type="button" className="cr-now__visit" onClick={() => onConfirm(password ? typed : undefined)} disabled={busy || !armed || (!!password && !typed)}>
          {busy ? <><Wheel />Signing…</> : 'End Listing'}
        </button>
      </div>
    </>
  );
}

/** Mainnet's line on every sheet that signs, as the wallet's own reviews say it (review.tsx, RealMoneyBox). */
function RealMoney({ children }: { children: ReactNode }) {
  return <p className="cr-approve__real"><b>Real money: this can’t be undone.</b> {children}</p>;
}

function Row({ label, value }: { label: string; value: string }) {
  return <><dt>{label}</dt><dd>{value}</dd></>;
}

function Refused({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const nothing = ask.does === 'buy' && ask.things.length === 0 && ask.amount > 0;
  return (
    <>
      <h2>noshi won’t sign this</h2>
      <p className="cr-approve__no">
        {nothing ? `It would take ${ltc(ask.amount)} from this wallet and bring nothing back.` : reason(ask.refused ?? '')}
      </p>
      {nothing && <p className="cr-approve__said">{reason(ask.refused ?? '')}</p>}
      <div className="cr-approve__do">
        <button type="button" className="cr-now__surf" onClick={onClose}>Close</button>
      </div>
    </>
  );
}

function Failed({ why, paid, onClose }: { why: string; paid: 'no' | 'unknown'; onClose: () => void }) {
  return (
    <>
      <h2>It didn’t go through</h2>
      <p className="cr-approve__no">{why}</p>
      <p className="cr-approve__said">{paid === 'no' ? 'Nothing was paid.' : 'noshi can’t tell yet whether anything was paid: look in your wallet in a few minutes.'}</p>
      <div className="cr-approve__do"><button type="button" className="cr-now__surf" onClick={onClose}>Close</button></div>
    </>
  );
}

/** Whole seconds since this was first shown, counted while `running`. */
function useSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  const began = useRef(0);
  useEffect(() => {
    if (!running) return;
    began.current ||= Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - began.current) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return seconds;
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
/** A length of time as people say it: "14 seconds", "3 minutes". */
const lasted = (seconds: number): string => {
  const [n, unit] = seconds < 90 ? [seconds, 'second'] : [Math.round(seconds / 60), 'minute'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
};

/** A sale that was put up: what happened now, and what is still to come. */
function Listed({ ask, names, sending, after, onClose }: { ask: Ask; names: string; sending: boolean; after?: ReactNode; onClose: () => void }) {
  return (
    <>
      <h2>{sending ? `Selling ${names}` : `${names} ${ask.things.length === 1 ? 'is' : 'are'} for sale`}</h2>
      <ol className="cr-approve__steps" aria-live="polite">
        {sending ? <li className="is-now"><Wheel /><span>Approved: {ask.app} is putting {ask.things.length === 1 ? 'it' : 'them'} up</span></li>
          : <li className="is-done"><Wheel is="done" /><span>{ask.things.length === 1 ? 'Item listed' : 'Items listed'}</span></li>}
        <li><Wheel is="todo" /><span>You get {ltc(ask.amount)} when {ask.things.length === 1 ? 'it sells' : 'they all sell'}</span></li>
      </ol>
      <div className="cr-approve__do">{after}<button type="button" className="cr-now__surf" onClick={onClose}>Done</button></div>
    </>
  );
}

/** An LTC-20 listing once it is signed. A listing is no transaction: nothing is sent and nothing waits for a block, and
 *  the app lists it with the signature. noshi can't see the app's order book, so it says what it knows. */
function ListedTransfer({ ask, names, after, onClose }: { ask: Ask; names: string; after?: ReactNode; onClose: () => void }) {
  return (
    <>
      <h2>Listing {names}</h2>
      <ol className="cr-approve__steps" aria-live="polite">
        <li className="is-done"><Wheel is="done" /><span>Signed: {ask.app} lists it</span></li>
        <li><Wheel is="todo" /><span>You get {ltc(ask.amount)} when it sells</span></li>
      </ol>
      <p className="cr-approve__said">Nothing has moved: the transfer stays in your wallet until someone buys it.</p>
      <div className="cr-approve__do">{after}<button type="button" className="cr-now__surf" onClick={onClose}>Done</button></div>
    </>
  );
}

/** An LTC-20 listing's end once it is signed: handed to the app, which sends it, then on its way back. */
function Ended({ ask, names, sending, after, onClose }: { ask: Ask; names: string; sending: boolean; after?: ReactNode; onClose: () => void }) {
  const amount = ask.ltc20 ? `${ask.ltc20.amount} ${ask.ltc20.tick}` : names;
  return (
    <>
      <h2>{sending ? `Ending the listing of ${names}` : `The listing of ${names} ended`}</h2>
      <ol className="cr-approve__steps" aria-live="polite">
        {sending ? <li className="is-now"><Wheel /><span>Approved: {ask.app} is sending it</span></li>
          : <li className="is-done"><Wheel is="done" /><span>Sent back to you, for {ltc(ask.fee)}</span></li>}
        <li><Wheel is="todo" /><span>The {amount} {ask.ltc20 ? 'are' : 'is'} yours to use again once it is in a block</span></li>
      </ol>
      <div className="cr-approve__do">{after}<button type="button" className="cr-now__surf" onClick={onClose}>Done</button></div>
    </>
  );
}

/** A purchase once it is paid: where it stands, as it happens, until the thing is the person's. */
function Receipt({ ask, names, done, sending, after, onClose }: { ask: Ask; names: string; done: boolean; sending: boolean; after?: ReactNode; onClose: () => void }) {
  const seconds = useSeconds(!done && !sending);
  const one = ask.things.length === 1;
  // blocks come at random, about one every BLOCK_SECONDS: this is how likely one has come by now, and it is what
  // the wheel shows as behind. It never says more than it knows: it closes only when the block is there
  const block = ask.blockSeconds ?? BLOCK_SECONDS;
  const part = 1 - Math.exp(-seconds / block);
  return (
    <>
      <h2>{done ? `${names} ${one ? 'is' : 'are'} yours` : `Buying ${names}`}</h2>
      <ol className="cr-approve__steps" aria-live="polite">
        {sending ? (
          <li className="is-now"><Wheel /><span>Approved: {ask.app} is sending it</span></li>
        ) : <li className="is-done"><Wheel is="done" /><span>Paid {ltc(ask.amount)}</span></li>}
        {sending ? <li><Wheel is="todo" /><span>Being confirmed</span></li> : done ? <li className="is-done"><Wheel is="done" /><span>Confirmed{seconds > 0 ? ` in ${lasted(seconds)}` : ''}</span></li> : (
          <li className="is-now">
            <Wheel part={part} /><span>Being confirmed</span><time aria-hidden="true">{clock(seconds)}</time>
            <small>{seconds < 2 * block ? `Usually ${aboutTime(block)}.` : 'Taking longer than usual. Nothing more is needed from you.'}</small>
          </li>
        )}
        <li className={done ? 'is-done' : ''}>
          <Wheel is={done ? 'done' : 'todo'} /><span>{done ? 'In your wallet' : `Then ${one ? 'it is' : 'they are'} yours`}</span>
        </li>
      </ol>
      {!done && <p className="cr-approve__said">You can close this. It finishes by itself.</p>}
      <div className="cr-approve__do">{done && after}<button type="button" className="cr-now__surf" onClick={onClose}>{done ? 'Done' : 'Close'}</button></div>
    </>
  );
}

/** Getting ready to buy (APPS.md part 6, the owner's words of 2026-11-17): two small coins set aside in this wallet,
 *  a payment to itself that costs only the network's fee (`fee`, the plan's own). `failed` says why it didn't go. */
export function Ready({ app, where, fee, busy, real, password, wrong, failed, onMake, onClose }: {
  app: string; where?: string; fee: number; busy: boolean; real?: boolean; password?: Password | null; wrong?: boolean; failed?: string | null;
  onMake: (passphrase?: string) => void; onClose: () => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose, { quiet: true });
  const [armed, setArmed] = useState(false);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <dialog ref={box} className="cr-approve" aria-label="Get ready to buy">
      <div className="cr-approve__body">
        <p className="cr-approve__from">{app} asks</p>
        {where && <p className="cr-approve__where">{where}</p>}
        <div className="cr-approve__state">
          <h2>Get ready to buy</h2>
          <p className="cr-approve__said">
            noshi puts two small coins aside in this wallet. A purchase puts them in front, so what you buy lands in your
            wallet whole. You pay only the network fee, about {ltc(fee)}. The coins stay yours.
          </p>
          {real && <RealMoney>The network fee is paid once it is sent.</RealMoney>}
          {failed && <p className="cr-approve__no">{failed}</p>}
          {password && (
            <label className="cr-approve__pass">
              <span>
                {wrong ? 'That password isn’t right. ' : ''}
                {password === 'unlock' ? 'The wallet is locked. Type your password to unlock it.' : 'This spends real money. Type your password to confirm it.'}
              </span>
              <input type="password" autoComplete="current-password" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={busy} />
            </label>
          )}
          <div className="cr-approve__do">
            <button type="button" className="cr-now__surf" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className="cr-now__visit" onClick={() => onMake(password ? typed : undefined)} disabled={busy || !armed || (!!password && !typed)}>
              {busy ? <><Wheel />Making them…</> : 'Make Them'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** Connect: may the app see this wallet? Its button can't be pressed in the sheet's first moments either. */
export function Connect({ app, where, onAllow, onClose }: { app: string; where?: string; onAllow: () => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose, { quiet: true });
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARMS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <dialog ref={box} className="cr-approve" aria-label={`Let ${app} see this wallet?`}>
      <div className="cr-approve__body">
        <p className="cr-approve__from">{app} asks</p>
        {where && <p className="cr-approve__where">{where}</p>}
        <div className="cr-approve__state">
          <h2>Let {app} see this wallet?</h2>
          <p className="cr-approve__said">
            It will see your two addresses, your balance and your names. It can’t spend anything: every payment, sale
            and offer asks you first.
          </p>
          <div className="cr-approve__do">
            <button type="button" className="cr-now__surf" onClick={onClose}>Not Now</button>
            <button type="button" className="cr-now__visit" onClick={onAllow} disabled={!armed}>Allow</button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

/**
 * The sheet. `ask` is null while the wallet works the request out; `after` is what the host offers once a purchase
 * is the person's (to open it, say).
 */
export function Approve({ ask, where, real, step, password, wrong, onConfirm, onClose, after }: {
  ask: Ask | null; where?: string; real?: boolean; step: Step; password?: Password | null; wrong?: boolean; onConfirm: (passphrase?: string) => void; onClose: () => void; after?: ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose, { quiet: true });
  const names = listed(ask?.things.map((t) => t.label) ?? []);
  const deciding = step === 'review' || step === 'signing';
  const state = typeof step === 'object' ? 'failed' : !ask ? 'checking' : deciding ? 'asked' : 'after';
  // each kind on its own sheet, before and after; one the switch doesn't know can't be reached (askOf refuses it)
  const decide = (a: Ask): ReactNode => {
    const props = { ask: a, names, busy: step === 'signing', real, password, wrong, onConfirm, onClose };
    switch (a.does) {
      case 'buy':
      case 'sell':
        return <Review {...props} />;
      case 'list':
        return <ListReview {...props} />;
      case 'cancel':
        return <CancelReview {...props} />;
    }
  };
  const done = (a: Ask): ReactNode => {
    switch (a.does) {
      case 'buy':
        return <Receipt ask={a} names={names} done={step === 'done'} sending={step === 'sending'} after={after} onClose={onClose} />;
      case 'sell':
        return <Listed ask={a} names={names} sending={step === 'sending'} after={after} onClose={onClose} />;
      case 'list':
        return <ListedTransfer ask={a} names={names} after={after} onClose={onClose} />;
      case 'cancel':
        return <Ended ask={a} names={names} sending={step === 'sending'} after={after} onClose={onClose} />;
    }
  };
  const doing = ask?.does === 'cancel' ? `end the listing of ${names}` : `${ask?.does} ${names}`;
  return (
    <dialog ref={box} className="cr-approve" aria-label={ask ? `${ask.app} asks: ${doing}` : 'A request to sign'}>
      <div className="cr-approve__body">
        <p className="cr-approve__from">{!ask ? 'Checking' : deciding ? `${ask.app} asks` : ask.app}</p>
        {where && <p className="cr-approve__where">{where}</p>}
        <div className="cr-approve__state" key={state}>
        {typeof step === 'object' ? <Failed why={step.failed} paid={step.paid ?? 'no'} onClose={onClose} /> : !ask ? (
          <>
            <h2>One moment</h2>
            <p className="cr-approve__said" aria-busy="true"><Wheel /> noshi is working out what this would do to your wallet.</p>
          </>
        ) : !deciding ? done(ask) : ask.refused !== null ? <Refused ask={ask} onClose={onClose} /> : decide(ask)}
        </div>
      </div>
    </dialog>
  );
}
