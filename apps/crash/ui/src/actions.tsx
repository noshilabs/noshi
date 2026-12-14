// crash-ui — the action center: everything that is waiting for you or under way, in one place, as an OS keeps its
// notifications. An agent's request for your yes; something of yours on its way into a block; something that went
// wrong and needs a look. Three parts, each a component:
//
//   useActions      what there is, newest first (the one list the other two draw)
//   ActionCenter    the bar's button, with how many need you
//   ActionList      the list the button opens
//   ActionToasts    each new thing that needs you, said once at the top right, plainly enough to be seen on any page
//
// Its surfaces are the menus' (the palette's, checked against the page's color), so it reads on every page.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Operation } from '@ni/backend/types';
import { useAgents, useOperations, useRequests } from '@ni/app/data';
import { useDialogs } from '@ni/app/dialogs';
import { navigate } from '@ni/app/router';
import { requestQuestion } from '@ni/screens/Request';
import { Icon, type IconName } from './icons';
import { useAppActions } from './appwallet';
import { APP_PLACE } from './appframe';
import { browseTo } from '@ni/app/browse';

interface Action {
  id: string;
  icon: IconName;
  title: string;
  body: string;
  /** What its button says. */
  act: string;
  run: () => void;
  /** It is waiting for you: counted on the bar's button, and said in a toast when it arrives. */
  needsYou: boolean;
}

const ON_ITS_WAY = new Set(['planned', 'signed', 'committed', 'revealed']);
const WENT_WRONG = new Set(['failed', 'stuck']);

/** "site.publish" as words: "Site publish". */
export const kindWords = (kind: string): string => {
  const words = kind.replace(/[._-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Something';
};

/** An operation as an action; null for one that is done and needs nothing. */
export function operationAction(o: Pick<Operation, 'id' | 'kind' | 'state' | 'name' | 'error'>, show: (id: string) => void): Action | null {
  const wrong = WENT_WRONG.has(o.state);
  if (!wrong && !ON_ITS_WAY.has(o.state)) return null;
  return {
    id: `op:${o.id}`,
    icon: wrong ? 'info' : 'bolt',
    title: `${kindWords(o.kind)}${o.name ? `: ${o.name}` : ''}`,
    body: wrong ? o.error ?? 'It did not go through. Have a look.' : o.state === 'planned' ? 'Ready to send.' : 'On its way: waiting for a block.',
    act: wrong ? 'Look' : 'Show',
    run: () => show(o.id),
    needsYou: wrong,
  };
}

/** What is waiting for you, then what is under way. */
export function useActions(): Action[] {
  const requests = useRequests().data;
  const agents = useAgents().data;
  const operations = useOperations().data;
  const dialogs = useDialogs();
  const apps = useAppActions();
  return useMemo(() => {
    const asks: Action[] = (requests ?? []).filter((r) => r.state === 'waiting').map((r) => ({
      id: `request:${r.id}`,
      icon: 'agent',
      title: `${agents?.find((a) => a.id === r.agentId)?.name ?? 'An agent'} asks`,
      body: requestQuestion(r),
      act: 'Review',
      run: () => dialogs.open({ kind: 'request', id: r.id }),
      needsYou: true,
    }));
    const ops = (operations ?? []).flatMap((o) => operationAction(o, (id) => navigate(`/activity/${id}`)) ?? []);
    // what an app in noshi's frame asked: its sheet is on the app's page
    const fromApps: Action[] = apps.map((a) => ({
      ...a,
      icon: a.needsYou ? 'info' : 'bolt',
      act: 'Show',
      run: () => browseTo(APP_PLACE),
    }));
    const needs = fromApps.filter((a) => a.needsYou);
    const under = fromApps.filter((a) => !a.needsYou);
    return [...asks, ...needs, ...ops.filter((a) => a.needsYou), ...under, ...ops.filter((a) => !a.needsYou)];
  }, [requests, agents, operations, dialogs, apps]);
}

const PUT_AWAY = 'crash.actions.dismissed';
/** How many dismissed ids are remembered: the newest. */
const PUT_AWAY_MAX = 300;

/** The ids put away, as they were last saved; none where there is nothing to read. */
export function readDismissed(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(PUT_AWAY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string').slice(-PUT_AWAY_MAX) : [];
  } catch {
    return [];
  }
}

/**
 * What has been dismissed from the action center, kept on this computer so it stays away. Dismissing puts a thing
 * out of the list and the count; it does nothing to the thing itself (an agent's request still waits in Agents, an
 * operation is still in Activity).
 */
export function useDismissed(): { dismissed: Set<string>; dismiss: (ids: string[]) => void } {
  const [ids, setIds] = useState(() => readDismissed(typeof localStorage === 'undefined' ? null : localStorage));
  const dismiss = useCallback((more: string[]) => {
    setIds((now) => {
      const next = [...new Set([...now, ...more])].slice(-PUT_AWAY_MAX);
      try {
        localStorage.setItem(PUT_AWAY, JSON.stringify(next));
      } catch {
        // kept for this run of the app only
      }
      return next;
    });
  }, []);
  return { dismissed: useMemo(() => new Set(ids), [ids]), dismiss };
}

/** One thing, as a row: the whole row does it. Its words fit two lines; the rest is in its tooltip. */
function Card({ action, onDone, onDismiss }: { action: Action; onDone?: () => void; onDismiss?: () => void }) {
  return (
    <div className={`cr-action ${action.needsYou ? 'cr-action--you' : ''}`}>
      <button type="button" className="cr-action__row" title={action.body} onClick={() => { action.run(); onDone?.(); }}>
        <Icon name={action.icon} size={15} className="cr-action__icon" />
        <span className="cr-action__text">
          <b>{action.title}</b>
          <span>{action.body}</span>
        </span>
        <span className="cr-action__go">{action.act}</span>
      </button>
      {onDismiss && (
        <button type="button" className="cr-action__x" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}><Icon name="close" size={12} /></button>
      )}
    </div>
  );
}

/** The bar's button: a bell, and how many are waiting for you. */
export function ActionCenter({ actions, open, onToggle }: { actions: Action[]; open: boolean; onToggle: () => void }) {
  const waiting = actions.filter((a) => a.needsYou).length;
  return (
    <button type="button" className={`cr-tool cr-status cr-ac__button ${open ? 'is-on' : ''}`} aria-expanded={open} aria-haspopup="dialog"
      aria-label={waiting ? `Action Center: ${waiting} waiting for you` : 'Action Center'} title="Action Center" onClick={onToggle}>
      <Icon name="bell" size={14} />
      {waiting > 0 && <span className="cr-ac__count">{waiting}</span>}
    </button>
  );
}

/** The list the button opens, over the window's top right. Esc, or a click beside it, closes it. */
export function ActionList({ actions, onClose, onDismiss }: { actions: Action[]; onClose: () => void; onDismiss: (ids: string[]) => void }) {
  const waiting = actions.filter((a) => a.needsYou).length;
  useEffect(() => {
    // first, and alone: a sheet under the list (the wallet's) stays open
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <>
      <button type="button" className="cr-ac__away" tabIndex={-1} aria-label="Close Action Center" onClick={onClose} />
      <aside className="cr-ac" aria-label="Action Center">
        <header className="cr-ac__head">
          <b>Action Center</b>
          <span>{actions.length === 0 ? 'All clear' : waiting ? `${waiting} waiting for you` : 'Nothing needs you'}</span>
          {actions.length > 0 && (
            <button type="button" className="cr-ac__clear" onClick={() => onDismiss(actions.map((a) => a.id))}>Clear all</button>
          )}
        </header>
        {actions.length === 0
          ? <p className="cr-ac__none">Nothing is waiting, and nothing is on its way. What agents ask for and what you send shows up here.</p>
          : <div className="cr-ac__list">{actions.map((a) => <Card key={a.id} action={a} onDone={onClose} onDismiss={() => onDismiss([a.id])} />)}</div>}
      </aside>
    </>
  );
}

/** How long a toast stays when nobody touches it. */
const TOAST_MS = 12_000;
/** What is already waiting when the window opens is said in one line, not a card each: this long counts as opening. */
const OPENING_MS = 4_000;

/**
 * Each thing that newly needs you, said once at the top right. What was waiting already when the window opened is
 * one card that says how many, and opens the list.
 */
export function ActionToasts({ actions, hidden, onOpen }: { actions: Action[]; hidden: boolean; onOpen: () => void }) {
  const said = useRef(new Set<string>());
  const timers = useRef<number[]>([]);
  const [opened] = useState(() => Date.now());
  const [showing, setShowing] = useState<string[]>([]);
  const [already, setAlready] = useState(0);
  useEffect(() => {
    const fresh = actions.filter((a) => a.needsYou && !said.current.has(a.id)).map((a) => a.id);
    if (fresh.length === 0) return;
    for (const id of fresh) said.current.add(id);
    if (Date.now() - opened < OPENING_MS && fresh.length > 1) {
      setAlready((n) => n + fresh.length);
      timers.current.push(window.setTimeout(() => setAlready(0), TOAST_MS));
    } else {
      setShowing((now) => [...now, ...fresh]);
      timers.current.push(window.setTimeout(() => setShowing((now) => now.filter((id) => !fresh.includes(id))), TOAST_MS));
    }
  }, [actions, opened]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const dismiss = (id: string) => setShowing((now) => now.filter((x) => x !== id));
  // one that was answered meanwhile is no longer in the list, and goes
  const cards = showing.flatMap((id) => actions.find((a) => a.id === id) ?? []).slice(-3);
  const waiting = actions.filter((a) => a.needsYou).length;
  // with the list open everything is in it: the toasts step aside
  if (hidden || (cards.length === 0 && !(already && waiting))) return null;
  return (
    <output className="cr-toasts" aria-live="polite">
      {already > 0 && waiting > 0 && (
        <Card
          action={{ id: 'already', icon: 'bell', title: `${waiting} waiting for you`, body: 'Requests and things that need a look.', act: 'Open', run: onOpen, needsYou: true }}
          onDone={() => setAlready(0)} onDismiss={() => setAlready(0)} />
      )}
      {cards.map((a) => <Card key={a.id} action={a} onDone={() => dismiss(a.id)} onDismiss={() => dismiss(a.id)} />)}
    </output>
  );
}
