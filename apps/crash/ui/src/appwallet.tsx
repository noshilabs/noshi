// crash-ui — the wallet's side of the channel to an app in noshi's frame (docs/APPS.md, part 4). The app asks in
// messages (appasks.ts); noshi answers with the desktop's commands (the Backend's `app…`), and decides nothing on the
// app's word: every sheet is noshi's own (approve.tsx), and its words are the wallet's.
//
//   Connect    the first thing an app asks, once: noshi's sheet, then remembered (the desktop keeps the allowed
//              origins); until it is allowed, every other request is refused by the desktop itself, and claim and go
//              by noshi
//   sign       the sheet: working it out, then what it does and one button; the button signs as it was shown and
//              the transactions go back to the app, with the txid it reports on. A purchase then shows as handed to
//              the app until the app says it went out (`sent`), then as paid and being confirmed until the wallet
//              holds what it bought (the mirror lists it there only once it is in a block). If the app says it
//              didn't go out (`failed`), noshi asks the chain whether its coins are still unspent before it says
//              nothing was paid. A sale shows as handed to the app until it says it is up (a sale pays nothing now,
//              so if it isn't, nothing was paid). An LTC-20 listing is no transaction, so it is done once signed; its
//              end is handed to the app, which sends it, and if the app says it didn't go out, noshi can't say it
//              never will (the app holds it signed)
//   inscribe-transfer
//              the Market's: the transfer it asks for, planned by the wallet and shown on the wallet's own review
//              sheet (plan, cost, the button), confirmed as every spend is; answered with the reveal's inscription
//              and outpoint once it is sent, or `cancelled` (or why not) when the sheet is closed
//   the rest   read only, answered without a sheet; claim and go open noshi's own claim flow, or the name
//
// Each request is answered once. One is open at a time (another is answered "busy"); leaving the page cancels what is
// open, and a purchase signed as the page went away is let go at once (its answer can't be delivered); an app turned
// down three times (Not Now, Cancel, or a refusal closed) is not asked about again for the rest of the visit.
// A purchase is followed apart from its sheet, so closing the sheet or leaving the page doesn't lose it: it stays in
// the Action Center (`useAppActions`) until the wallet holds what it bought, and no longer than its hold while the
// app hasn't said it went out, or three hours once it has.

import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBackend } from '@ni/app/backend';
import { useStatus } from '@ni/app/data';
import { browseTo } from '@ni/app/browse';
import { useDialogs } from '@ni/app/dialogs';
import { useReview } from '@ni/app/review';
import type { AppHoldings, AppLook, AppPurse, Backend, Plan } from '@ni/backend/types';
import { NETWORK_LABEL } from '@ni/lib/allowance';
import { Approve, Connect, type Password, Ready, type Step } from './approve';
import { admit, answerOnce, askOf, type Asked, ENVELOPE, newVisit, plainly, readMessage, type Told, transferMade } from './appasks';

/** How often a purchase being confirmed is looked for in the wallet. */
const LOOKS_EVERY_MS = 15_000;
/** How long a purchase the app hasn't said went out is followed: its hold (ni-core asks.rs). */
const HOLD_MS = 30 * 60_000;
/** How long one the app says went out is followed before noshi stops watching it here. */
const SENT_MS = 3 * 60 * 60_000;

type Sheet =
  | { kind: 'connect'; ask: number; standard: boolean }
  // getting ready to buy (part 6): the plan that sets two small coins aside, and the purse that asked for it
  | { kind: 'ready'; ask: number; plan: Plan; purse: AppPurse; busy: boolean; password?: Password | null; wrong?: boolean; failed?: string | null }
  | { kind: 'sign'; ask: number; standard: boolean; look: AppLook | null; step: Step; txid: string | null; password?: Password | null; wrong?: boolean }
  // a transfer to inscribe for a listing: the wallet's own review sheet draws itself (review.tsx); this keeps the
  // request open, one at a time, and in the Action Center
  | { kind: 'inscribe'; ask: number; tick: string; amount: string };

/** How the Action Center says what a sheet would sign. */
const VERB: Record<NonNullable<AppLook['view']['does']>, string> = { buy: 'Buy', sell: 'Sell', list: 'List', cancel: 'End the listing of' };

/** A site's address as a wallet shows it: its host and port, without the scheme. */
const hostOf = (origin: string): string => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

/** Connect's answer in the shape it was asked in: by the standard name (getAccounts), the two accounts alone. */
const connected = (holdings: AppHoldings, standard: boolean): unknown => (standard ? holdings.accounts : holdings);

interface AppAction {
  id: string;
  title: string;
  body: string;
  needsYou: boolean;
}

/** A purchase signed and handed back, until the wallet holds what it buys. */
interface Buying {
  txid: string;
  app: string;
  label: string;
  look: AppLook;
  sent: boolean;
  until: number;
}

const named = (look: AppLook | null): string => {
  const labels = look?.view.things.map((t) => t.label) ?? [];
  return labels.length < 2 ? (labels[0] ?? 'something') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
};

// what is waiting for the person, the purchases on their way, and those that arrived: what the Action Center shows
let waiting: AppAction | null = null;
let buying: Buying[] = [];
const arrived = new Set<string>();
let actions: AppAction[] = [];
const listeners = new Set<() => void>();
function changed(): void {
  const ways = buying.map((b) => ({
    id: `app:buying:${b.txid}`,
    title: `Buying ${named(b.look)}`,
    body: b.sent ? 'Being confirmed: it finishes by itself.' : `Approved: ${b.label} is sending it.`,
    needsYou: false,
  }));
  actions = [...(waiting ? [waiting] : []), ...ways];
  for (const hear of listeners) hear();
}
const listen = (change: () => void) => {
  listeners.add(change);
  return () => { listeners.delete(change); };
};
/** What an app's requests put in the Action Center. */
export const useAppActions = (): AppAction[] => useSyncExternalStore(listen, () => actions);
/** Whether the purchase with this txid is in the wallet now. */
const useArrived = (txid: string | null): boolean => useSyncExternalStore(listen, () => txid !== null && arrived.has(txid));

function setWaiting(next: AppAction | null): void {
  if (next?.id === waiting?.id && next?.body === waiting?.body) return;
  waiting = next;
  changed();
}

let looking: ReturnType<typeof setInterval> | null = null;
/** Follows a purchase until the wallet holds what it buys, whatever happens to its sheet, for as long as it may. */
function follow(backend: Backend, purchase: Buying, onArrived: () => void): void {
  buying = [...buying.filter((b) => b.txid !== purchase.txid), purchase];
  changed();
  if (looking) return;
  looking = setInterval(() => {
    const now = Date.now();
    const lapsed = buying.filter((b) => b.until < now);
    if (lapsed.length > 0) {
      buying = buying.filter((b) => !lapsed.includes(b));
      changed();
    }
    for (const b of buying) {
      void backend.appConnect({ app: b.app }).then((holds) => {
        const ids = b.look.view.things.map((t) => t.id);
        const has = (id: string) => holds.things.includes(id) || holds.lots.some((lot) => lot.rune === id);
        if (!ids.every(has) || !buying.includes(b)) return;
        buying = buying.filter((other) => other !== b);
        arrived.add(b.txid);
        changed();
        onArrived();
      }, () => undefined);
    }
    if (buying.length === 0 && looking) {
      clearInterval(looking);
      looking = null;
    }
  }, LOOKS_EVERY_MS);
}

/** The app said the purchase went out: it is followed for longer. */
function markSent(txid: string): void {
  buying = buying.map((b) => (b.txid === txid ? { ...b, sent: true, until: Date.now() + SENT_MS } : b));
  changed();
}

function stopFollowing(txid: string): void {
  buying = buying.filter((b) => b.txid !== txid);
  changed();
}

interface Failure { code?: string; message?: string }
const failure = (err: unknown): { code: string; message: string } => {
  const e = (err ?? {}) as Failure;
  return { code: e.code ?? 'internal', message: e.message ?? String(err) };
};

/** The wallet's side for the app at `origin` (its name `label`) in `frame`: hand it the frame's messages, and draw
 *  the sheet it returns. */
export function useAppWallet(origin: string, label: string, frame: RefObject<HTMLIFrameElement | null>): {
  hear: (m: Record<string, unknown>) => void;
  /** The frame was replaced by a new one: a new page, which numbers its requests afresh. */
  reset: () => void;
  sheet: ReactNode;
} {
  const backend = useBackend();
  const network = useStatus().data?.network;
  const dialogs = useDialogs();
  const review = useReview();
  const queries = useQueryClient();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const visit = useRef(newVisit());
  const mounted = useRef(true);
  const current = useRef(sheet);
  useEffect(() => { current.current = sheet; }, [sheet]);

  const answer = useCallback((ask: number, result: { value: unknown } | { error: { code: string; message: string } }) => {
    if (!answerOnce(visit.current, ask)) return;
    const ok = 'value' in result;
    frame.current?.contentWindow?.postMessage({ ...ENVELOPE, type: 'answer', ask, ok, ...result }, origin);
  }, [frame, origin]);
  const no = useCallback((ask: number, code: string, message: string) => answer(ask, { error: { code, message } }), [answer]);

  // the Action Center's entry for what waits for the person
  useEffect(() => {
    if (sheet?.kind === 'connect') setWaiting({ id: 'app:connect', title: `${label} asks`, body: 'To see this wallet', needsYou: true });
    else if (sheet?.kind === 'ready') setWaiting({ id: 'app:ready', title: `${label} asks`, body: 'To get ready to buy', needsYou: true });
    else if (sheet?.kind === 'inscribe') setWaiting({ id: 'app:inscribe', title: `${label} asks`, body: `To inscribe a transfer of ${sheet.amount} ${sheet.tick}`, needsYou: true });
    else if (sheet?.kind === 'sign' && (sheet.step === 'review' || sheet.step === 'signing')) {
      const body = !sheet.look ? 'noshi is working out what it would do'
        : sheet.look.view.refused ? 'noshi won’t sign this'
          : `${VERB[sheet.look.view.does ?? 'buy']} ${named(sheet.look)}`;
      setWaiting({ id: 'app:sign', title: `${label} asks`, body, needsYou: true });
    } else setWaiting(null);
  }, [sheet, label]);

  // leaving the page cancels what is open, and what is waiting for the person
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const was = current.current;
      if (was?.kind === 'sign' && was.look && was.step === 'review') void backend.appCancel({ app: origin, id: was.look.id });
      if (was?.kind === 'ready' && !was.busy) void backend.discardPlan({ planId: was.plan.id }).catch(() => undefined);
      setWaiting(null);
    };
  }, [backend, origin]);

  // the receipt moves on once the purchase it shows is in the wallet
  const shown = sheet?.kind === 'sign' && (sheet.step === 'sending' || sheet.step === 'confirming') ? sheet.txid : null;
  const isIn = useArrived(shown);
  useEffect(() => {
    if (!isIn) return undefined;
    const timer = setTimeout(() => {
      setSheet((s) => (s?.kind === 'sign' && (s.step === 'sending' || s.step === 'confirming') ? { ...s, step: 'done' } : s));
    }, 0);
    return () => clearTimeout(timer);
  }, [isIn]);

  const told = useCallback((t: Told) => {
    const onSheet = (s: Sheet | null): s is Extract<Sheet, { kind: 'sign' }> => s?.kind === 'sign' && s.txid === t.txid;
    const does = (s: Sheet | null) => (s?.kind === 'sign' ? s.look?.view.does : null);
    if (t.type === 'sent') {
      markSent(t.txid);
      // a sale put up, and a listing's end, are done once the app has them out; a purchase is then being confirmed
      setSheet((s) => (onSheet(s) && s.step === 'sending' ? { ...s, step: does(s) === 'buy' ? 'confirming' : 'done' } : s));
      return;
    }
    // a sale put up signs nothing that pays: if it didn't go up, nothing left the wallet
    if (does(current.current) === 'sell' && onSheet(current.current)) {
      setSheet((s) => (onSheet(s) && s.step === 'sending' ? { ...s, step: { failed: `${label} says it didn’t go up.`, paid: 'no' } } : s));
      return;
    }
    // a listing's end holds no coin back to release: the app has it signed, so whether its fee goes is the chain's to say
    if (does(current.current) === 'cancel' && onSheet(current.current)) {
      setSheet((s) => (onSheet(s) && s.step === 'sending' ? { ...s, step: { failed: `${label} says it didn’t go out.`, paid: 'unknown' } } : s));
      return;
    }
    // not on the app's word: the chain says whether its coins are still the wallet's
    void backend.appRelease({ app: origin, txid: t.txid }).then(({ released }) => {
      if (!released) return;
      stopFollowing(t.txid);
      setSheet((s) => (onSheet(s) && s.step !== 'done' ? { ...s, step: { failed: `${label} says it didn’t go out.`, paid: 'no' } } : s));
    }, () => undefined);
  }, [backend, origin, label]);

  const asked = useCallback((ask: number, a: Asked) => {
    const v = visit.current;
    const reads = (run: () => Promise<unknown>) => {
      v.open = ask;
      run().then((value) => answer(ask, { value }), (err: unknown) => answer(ask, { error: failure(err) }));
    };
    switch (a.type) {
      case 'connect':
        v.open = ask;
        backend.appConnect({ app: origin }).then(
          (holdings) => {
            v.connected = true;
            answer(ask, { value: connected(holdings, a.standard) });
          },
          (err: unknown) => {
            const f = failure(err);
            // disconnected in the wallet while the page was open: it is told so, and asks again only when the person
            // presses its own Connect (as a site disconnected in any wallet does); never a sheet out of nowhere
            if (f.code === 'denied' && v.connected) {
              v.connected = false;
              answer(ask, { error: f });
            } else if (f.code === 'denied') setSheet({ kind: 'connect', ask, standard: a.standard });
            else answer(ask, { error: f });
          },
        );
        return;
      case 'coins':
        v.open = ask;
        backend.appCoins({ app: origin, amount: a.amount }).then(
          (purse) => {
            // too few coins to buy with: noshi offers to make the two small ones, on its own sheet, with the real fee
            if (purse.short !== 'coins') return answer(ask, { value: purse });
            return backend.appReady({ app: origin, amount: a.amount }).then(
              (plan) => setSheet({ kind: 'ready', ask, plan, purse, busy: false }),
              (err: unknown) => answer(ask, { error: failure(err) }),
            );
          },
          (err: unknown) => answer(ask, { error: failure(err) }),
        );
        return;
      case 'seller':
        return reads(() => backend.appSeller({ app: origin, id: a.thing }));
      case 'withdraw':
        return reads(async () => (await backend.appWithdraw({ app: origin, terms: a.terms, listing: a.listing })).request);
      case 'inscribe-transfer': {
        v.open = ask;
        const { tick, amount, address, contentType, body } = a;
        setSheet({ kind: 'inscribe', ask, tick, amount });
        const settle = () => setSheet((s) => (s?.kind === 'inscribe' && s.ask === ask ? null : s));
        // the wallet's own plan of it, on the wallet's own review sheet; ni-core refuses a body that isn't exactly this
        // transfer, or an address that isn't the wallet's, and the sheet says why
        review({
          make: (feeRate) => backend.appInscribeTransfer({ app: origin, tick, amount, address, contentType, body, ...(feeRate ? { feeRate } : {}) }),
          verb: 'Inscribe Transfer',
          done: 'Transfer inscribed',
          onConfirmed: (_op, plan) => {
            void queries.invalidateQueries();
            settle();
            // the page that asked: one replaced since is answered nothing (its numbers are a new page's)
            if (visit.current !== v) return;
            const made = transferMade(plan, address);
            answer(ask, made ? { value: made }
              : { error: { code: 'internal', message: 'The transfer was sent, but not where it was asked for: find it in Tokens' } });
          },
          onCancel: (error) => {
            settle();
            if (visit.current !== v) return;
            // closed, refused or not: a no, as on every sheet
            v.noes += 1;
            answer(ask, { error: error ? { code: error.code, message: error.message } : { code: 'cancelled', message: 'The person cancelled it' } });
          },
        });
        return;
      }
      case 'claim':
        dialogs.open({ kind: 'claim', name: a.name });
        return answer(ask, { value: null });
      case 'go':
        browseTo(a.name);
        return answer(ask, { value: null });
      case 'sign':
        v.open = ask;
        setSheet({ kind: 'sign', ask, standard: a.standard, look: null, step: 'review', txid: null });
        backend.appLook({ app: origin, psbts: a.psbts, intent: a.intent }).then(
          (look) => setSheet((s) => (s?.kind === 'sign' && s.ask === ask ? { ...s, look } : s)),
          (err: unknown) => {
            const f = failure(err);
            setSheet((s) => (s?.kind === 'sign' && s.ask === ask ? { ...s, step: { failed: plainly(f), paid: 'no' } } : s));
            answer(ask, { error: f });
          },
        );
    }
  }, [answer, backend, dialogs, origin, queries, review]);

  const hear = useCallback((m: Record<string, unknown>) => {
    const read = readMessage(m);
    if (!read) return;
    if ('told' in read) return told(read.told);
    if ('wrong' in read) return no(read.ask, 'invalid', read.wrong);
    // the person is still deciding on a sheet: nothing else until then
    const s = current.current;
    const deciding = s?.kind === 'connect' || s?.kind === 'ready' || s?.kind === 'inscribe' || (s?.kind === 'sign' && (s.step === 'review' || s.step === 'signing'));
    switch (admit(visit.current, read.asked, deciding)) {
      case 'busy':
        return no(read.ask, 'busy', 'noshi is answering another request: ask again once it is done');
      case 'muted':
        return no(read.ask, 'muted', `noshi isn’t asking about ${label}’s requests again on this visit`);
      case 'denied':
        return no(read.ask, 'denied', 'Connect first');
      case 'ok':
        return asked(read.ask, read.asked);
    }
  }, [told, no, asked, label]);

  const reset = useCallback(() => {
    const was = current.current;
    if (was?.kind === 'sign' && was.look && was.step === 'review') void backend.appCancel({ app: origin, id: was.look.id });
    if (was?.kind === 'ready' && !was.busy) void backend.discardPlan({ planId: was.plan.id }).catch(() => undefined);
    // a purchase on its way is followed on as before; what the old page asked is gone with it
    if (!(was?.kind === 'sign' && (was.step === 'sending' || was.step === 'confirming'))) setSheet(null);
    visit.current = newVisit();
  }, [backend, origin]);

  const close = () => {
    const s = current.current;
    if (!s) return;
    // while it is being signed there is no going back: the sheet stays until it has an answer
    if (s.kind === 'sign' && s.step === 'signing') return;
    // the review sheet closes itself, and answers then
    if (s.kind === 'inscribe') return;
    if (s.kind === 'ready') {
      if (s.busy) return;
      visit.current.noes += 1;
      void backend.discardPlan({ planId: s.plan.id }).catch(() => undefined);
      no(s.ask, 'cancelled', 'The person didn’t set coins aside');
      setSheet(null);
      return;
    }
    if (s.kind === 'connect') {
      visit.current.noes += 1;
      no(s.ask, 'declined', 'Not now: the person didn’t let it see the wallet');
    } else if (s.step === 'review') {
      // closed before the button: nothing was signed
      visit.current.noes += 1;
      if (s.look) void backend.appCancel({ app: origin, id: s.look.id });
      no(s.ask, 'cancelled', s.look?.view.refused ? 'noshi won’t sign it' : 'The person cancelled it');
    }
    // a purchase on its way goes on being followed
    setSheet(null);
  };

  // Make Them: the wallet's own payment to itself, confirmed like any other (a locked wallet is unlocked first, with
  // the password typed on the sheet). The app is answered at once: ready in a few minutes, once it is in a block
  const make = (passphrase?: string) => {
    const s = current.current;
    if (s?.kind !== 'ready' || s.busy) return;
    const { ask, plan, purse, password } = s;
    // the page that asked: one replaced since is answered nothing (its numbers are a new page's)
    const at = visit.current;
    setSheet({ ...s, busy: true, failed: null });
    const unlocked = password === 'unlock' && passphrase ? backend.unlock({ passphrase }).then(() => undefined) : Promise.resolve();
    const withPassword = password === 'confirm' && passphrase ? { passphrase } : {};
    unlocked.then(() => backend.confirm({ planId: plan.id, ...withPassword })).then(
      () => {
        // the coins are the wallet's whatever became of the page
        void queries.invalidateQueries();
        if (visit.current !== at) return;
        answer(ask, { value: { ...purse, short: 'confirming' } satisfies AppPurse });
        setSheet((now) => (now?.kind === 'ready' && now.ask === ask ? null : now));
      },
      (err: unknown) => {
        const f = failure(err);
        const wrong = f.code === 'denied' && !!password && f.message.startsWith('Wrong passphrase');
        // locked: the password is asked for on the sheet, and the same plan made with it
        if (f.code === 'locked' || wrong) {
          setSheet((now) => (now?.kind === 'ready' && now.ask === ask ? { ...now, busy: false, password: password ?? 'unlock', wrong } : now));
          return;
        }
        // mainnet, over the limit: the password confirms it, as on the signing sheet
        if (f.code === 'passphrase') {
          setSheet((now) => (now?.kind === 'ready' && now.ask === ask ? { ...now, busy: false, password: 'confirm' } : now));
          return;
        }
        setSheet((now) => (now?.kind === 'ready' && now.ask === ask ? { ...now, busy: false, failed: plainly(f) } : now));
      },
    );
  };

  const allow = () => {
    const s = current.current;
    if (s?.kind !== 'connect') return;
    setSheet(null);
    backend.appAllow({ app: origin, allow: true })
      .then(() => backend.appConnect({ app: origin }))
      .then((holdings) => {
        visit.current.connected = true;
        // the wallet's list of connected sites has one more
        void queries.invalidateQueries({ queryKey: ['settings'] });
        answer(s.ask, { value: connected(holdings, s.standard) });
      }, (err: unknown) => answer(s.ask, { error: failure(err) }));
  };

  const confirm = (passphrase?: string) => {
    const s = current.current;
    if (s?.kind !== 'sign' || !s.look || s.step !== 'review') return;
    const { ask, look, password, standard } = s;
    const does = look.view.does;
    setSheet({ ...s, step: 'signing' });
    // a locked wallet is unlocked first, with the password typed on the sheet; mainnet's password goes with the sign
    const unlocked = password === 'unlock' && passphrase ? backend.unlock({ passphrase }).then(() => undefined) : Promise.resolve();
    const withPassword = password === 'confirm' && passphrase ? { passphrase } : {};
    unlocked.then(() => backend.appSign({ app: origin, id: look.id, ...withPassword })).then(
      ({ psbts, txid }) => {
        // the page went away while it was signed: its answer can't be delivered, so the purchase is let go
        if (!mounted.current) {
          if (txid) void backend.appRelease({ app: origin, txid }).catch(() => undefined);
          return;
        }
        // by the standard name (signPsbt), the one transaction back as `psbt`
        answer(ask, { value: standard ? { psbt: psbts[0], txid } : { psbts, txid } });
        void queries.invalidateQueries();
        const ids = look.view.things.map((t) => t.id);
        // only a purchase brings something in to follow
        if (txid && does === 'buy' && ids.length > 0) {
          follow(backend, { txid, app: origin, label, look, sent: false, until: Date.now() + HOLD_MS }, () => void queries.invalidateQueries());
        }
        // a listing is no transaction: nothing goes out, so it is done once it is signed
        setSheet((now) => (now?.kind === 'sign' && now.ask === ask ? { ...now, txid, step: does === 'list' ? 'done' : 'sending' } : now));
      },
      (err: unknown) => {
        const f = failure(err);
        // the wallet is locked, or mainnet wants the password: the sheet asks for it, and the request stays open
        const needs: Password | null = f.code === 'locked' ? 'unlock' : f.code === 'passphrase' ? 'confirm' : null;
        // ni-core's WrongPassphrase ("Wrong passphrase"), which the desktop says as `denied` like a refusal
        const wrong = f.code === 'denied' && !!password && f.message.startsWith('Wrong passphrase');
        if (needs || wrong) {
          setSheet((now) => (now?.kind === 'sign' && now.ask === ask ? { ...now, step: 'review', password: needs ?? password, wrong } : now));
          return;
        }
        answer(ask, { error: f });
        // nothing was signed
        setSheet((now) => (now?.kind === 'sign' && now.ask === ask ? { ...now, step: { failed: plainly(f), paid: 'no' } } : now));
      },
    );
  };

  // where the request comes from and which chain it is on, as every wallet's sheet says: the site's own address
  // (never what the page calls itself) and the wallet's network
  const where = `${hostOf(origin)} · ${network ? (network === 'mainnet' ? 'Litecoin' : `Litecoin ${NETWORK_LABEL[network]}`) : 'Litecoin'}`;
  const drawn = sheet?.kind === 'connect' ? <Connect app={label} where={where} onAllow={allow} onClose={close} />
    : sheet?.kind === 'ready' ? (
      <Ready
        app={label}
        where={where}
        fee={sheet.plan.fees.network}
        busy={sheet.busy}
        real={network === 'mainnet'}
        password={sheet.password}
        wrong={sheet.wrong}
        failed={sheet.failed}
        onMake={make}
        onClose={close}
      />
    )
    : sheet?.kind === 'sign' ? (
      <Approve
        ask={sheet.look ? askOf(sheet.look, label) : null}
        where={where}
        real={network === 'mainnet'}
        step={sheet.step}
        password={sheet.password}
        wrong={sheet.wrong}
        onConfirm={confirm}
        onClose={close}
      />
    ) : null;
  return { hear, reset, sheet: drawn };
}
