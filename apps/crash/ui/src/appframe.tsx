// crash-ui — an app noshi shows in its page area from the app's own address: made, updated and checked apart from
// noshi, and shown here as one of its places (about:market). Its page is in a sandboxed frame on its own origin, so it
// can reach nothing of noshi's: the window's commands are in the window's own page alone, and the frame may not go
// anywhere else (the navigation hook allows that one origin, sitehost.rs).
//
// It is there when its page says so (a message from that frame, from that origin): a frame's load event fires for an
// error page too, so it is never taken as an answer. Until then the page before stays on screen (Viewport). If the
// person is offline, or the app doesn't say it is there in time, noshi says so in its own words, and tries again by
// itself when the person is back online, or at a press. Once it is there it stays: the app says for itself if it
// loses its way after that.
//
// The two talk in a few plain messages, each checked to come from that frame and that origin. From the app: that it
// is there; how many steps back it has within itself; and one of noshi's own shortcuts, pressed while the frame held
// the keys (a frame swallows them otherwise, and ⌘K would do nothing there). From noshi: one step back. So the app
// is one place of noshi's, and the bar's Back steps back within it before it leaves it (shell.tsx).
//
// Which app, if any, is fixed when noshi is built (CRASH_MARKET_ORIGIN): none in the open source.
//
// What it asks of the wallet comes the same way and goes to the wallet's side (appwallet.tsx), which answers it with
// noshi's own sheets.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Wheel } from './wheel';
import { ENVELOPE, inEnvelope, WALLET_TYPES } from './appasks';
import { useAppWallet } from './appwallet';

declare const __CRASH_MARKET__: string;

/** The app's origin in this build, or null: an exact https origin, or a local one while developing. */
export const APP_ORIGIN: string | null = (() => {
  try {
    const url = new URL(__CRASH_MARKET__);
    const local = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
    return url.origin === __CRASH_MARKET__ && (url.protocol === 'https:' || local) ? url.origin : null;
  } catch {
    return null;
  }
})();

/** Its place in noshi. */
export const APP_PLACE = 'about:market';

/** How long its page has to say it is there before noshi says it isn't answering. */
const ANSWERS_IN_MS = 9000;
/** How often noshi tries again by itself while it isn't answering. */
const TRIES_EVERY_MS = 20_000;

type State = 'coming' | 'there' | 'offline' | 'unanswered';

/** The way one step back within the app, while it has one; null when it has none (or isn't on screen). */
let stepBack: (() => void) | null = null;
const heard = new Set<() => void>();
function setStepBack(next: (() => void) | null): void {
  if (next === stepBack) return;
  stepBack = next;
  for (const hear of heard) hear();
}
const hear = (change: () => void) => {
  heard.add(change);
  return () => { heard.delete(change); };
};
/** The app's own step back, for the bar's Back to take before it leaves the app. */
export const useAppBack = (): (() => void) | null => useSyncExternalStore(hear, () => stepBack);

/**
 * One of noshi's shortcuts, passed on by the app: only those that go somewhere (Go Anywhere, Back, Forward, Home),
 * so a page can do no more with them than point the person elsewhere. It is pressed here as if the keys were noshi's.
 */
function pressed(key: string, shift: boolean): void {
  const k = key.toLowerCase();
  if (!(shift ? k === 'h' : ['k', 'l', '[', ']'].includes(k))) return;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
}

export function AppFrame({ origin, label, place, said: arrivedAs, onArrived }: {
  origin: string; label: string; place: string; said: string; onArrived: (key: string) => void;
}) {
  const [state, setState] = useState<State>(() => (navigator.onLine ? 'coming' : 'offline'));
  // a new try is a new frame
  const [tries, setTries] = useState(0);
  // what noshi last had to say: it stays on screen while it tries again, so the place is never empty
  const [said, setSaid] = useState<'offline' | 'unanswered' | null>(null);
  if ((state === 'offline' || state === 'unanswered') && said !== state) setSaid(state);
  if (state === 'there' && said !== null) setSaid(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const wallet = useAppWallet(origin, label, frame);
  const hearWallet = useRef(wallet.hear);
  const now = useRef(state);
  useEffect(() => {
    hearWallet.current = wallet.hear;
    now.current = state;
  }, [wallet.hear, state]);
  const again = () => {
    setTries((n) => n + 1);
    setState(navigator.onLine ? 'coming' : 'offline');
  };

  useEffect(() => {
    const online = () => {
      if (now.current === 'there') return;
      setTries((n) => n + 1);
      setState('coming');
    };
    const offline = () => {
      if (now.current !== 'there') setState('offline');
    };
    addEventListener('online', online);
    addEventListener('offline', offline);
    return () => {
      removeEventListener('online', online);
      removeEventListener('offline', offline);
    };
  }, []);

  // what the app says, from this frame and this origin and nowhere else
  useEffect(() => {
    const back = () => frame.current?.contentWindow?.postMessage({ ...ENVELOPE, type: 'back' }, origin);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== origin) return;
      if (typeof e.data !== 'object' || e.data === null) return;
      const m = e.data as { noshiMarket?: unknown; crashMarket?: unknown; type?: unknown; depth?: unknown; key?: unknown; shift?: unknown };
      if (!inEnvelope(m)) return;
      if (typeof m.type === 'string' && WALLET_TYPES.has(m.type)) return hearWallet.current(e.data as Record<string, unknown>);
      if (m.type === 'ready') setState((was) => (was === 'coming' ? 'there' : was));
      else if (m.type === 'depth') setStepBack(typeof m.depth === 'number' && m.depth > 0 ? back : null);
      else if (m.type === 'key' && typeof m.key === 'string') pressed(m.key, m.shift === true);
    };
    addEventListener('message', onMessage);
    return () => {
      removeEventListener('message', onMessage);
      setStepBack(null);
    };
  }, [origin]);
  // a new frame starts at its start, and is a new page to the wallet
  const resetWallet = wallet.reset;
  useEffect(() => {
    setStepBack(null);
    if (tries > 0) resetWallet();
  }, [tries, resetWallet]);

  useEffect(() => {
    if (state !== 'coming') return undefined;
    const timer = setTimeout(() => setState((was) => (was === 'coming' ? 'unanswered' : was)), ANSWERS_IN_MS);
    return () => clearTimeout(timer);
  }, [state, tries]);

  useEffect(() => {
    if (state !== 'unanswered') return undefined;
    const timer = setTimeout(again, TRIES_EVERY_MS);
    return () => clearTimeout(timer);
  }, [state]);

  // whatever it comes to, it is what this place shows now: the page before it doesn't stay on screen for ever
  useEffect(() => {
    if (state !== 'coming') onArrived(arrivedAs);
  }, [state, onArrived, arrivedAs]);

  const trying = state === 'coming';
  const message = said && (
    <output className="cr-center cr-center--said cr-appoff">
      <div className="cr-appoff__in">
        <h2>{said === 'offline' ? 'You’re offline' : `${label} isn’t answering`}</h2>
        <p className="cr-dim">
          {said === 'offline'
            ? `${label} is on the internet, apart from noshi. It opens here again as soon as you’re back online. Your wallet and everything in it are here, as they were.`
            : `${label} runs apart from noshi, at its own address, and it didn’t answer. noshi tries again by itself. Your wallet and everything in it are here, as they were.`}
        </p>
        <button type="button" className="cr-btn cr-btn--primary" onClick={again} disabled={trying}>
          {trying ? <><Wheel />Trying again…</> : 'Try again'}
        </button>
      </div>
    </output>
  );
  if (state === 'offline' || state === 'unanswered') return message;
  return (
    <div className={`cr-framebox ${state === 'there' ? 'is-in' : ''}`} data-place={place}>
      {message}
      {wallet.sheet}
      <iframe
        key={tries}
        ref={frame}
        className="cr-frame"
        src={`${origin}/`}
        title={label}
        sandbox="allow-scripts allow-same-origin allow-forms"
        referrerPolicy="no-referrer"
        allow=""
      />
    </div>
  );
}
