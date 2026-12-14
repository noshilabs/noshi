// ni-desktop-ui — the window, a browser first, as Netscape Communicator was: a title bar and a menu bar (the menu bar
// first on the Mac), the toolbar of the component on screen with the throbber, the "Go to:" bar with the balance, the
// personal toolbar (in the browser), the page in a sunken frame, and a status bar: the lock, what the page or the
// wallet is doing, a progress meter, the block (a click opens Litecoin, live), play or real money, and the component
// bar docked at its right end (Browser, Names, Sites, Wallet, Agents; ⌘1 to ⌘5). At phone width the components
// move to a labeled bar at the bottom, in place of the status bar.

import { type ReactNode, useCallback, useEffect, useRef } from 'react';
import { feedWho } from '../lib/browsing';
import { formatHeight } from '../lib/format';
import { guestbookOf, viewSource } from '../lib/location';
import { statusLine } from '../lib/status';
import { cn } from '../ui/cn';
import { Sheet } from '../ui/dialog';
import { useHotkey, useNarrow, useNow } from '../ui/hooks';
import { ActionIcon, KindIcon } from '../ui/icons/actions';
import { Glyph, MarkIcon } from '../ui/icons/glyphs';
import { isMac } from '../ui/keys';
import { IconButton, Segments } from '../ui/primitives';
import { useBookmarkActions, usePage } from './bookmarks';
import { browseHref, browseTo, routeLocation, START } from './browse';
import { useFeed, useNames, useOperations, useSites, useStatus, useTarget, useWallet } from './data';
import { LocationBar, PersonalToolbar } from './locbar';
import { MenuBar } from './menubar';
import { usePlatform } from './platform';
import { href, takeNavigated, useRoute } from './router';
import {
  browserCommand, type Component, componentOf, goBack, goForward, markFollowSeen, notePlace,
  homePage, noteRoute, openComponent, toggleInfo, useFollowSeen, usePageStatus, usePersonalToolbar,
} from './session';
import { hintProps, useHint } from './status';
import { ComponentBar, Toolbar } from './toolbars';
import { useArrivals, useIdleLock } from './watch';

/** The app's mark, for the splash. */
export function Mark() {
  return <MarkIcon className="mark" size={18} />;
}

export function AppShell({ children, onFind }: { children: ReactNode; onFind: () => void }) {
  const route = useRoute();
  const status = useStatus().data;
  const component = componentOf(route);
  const here = routeLocation(route);
  const draft = route.query.get('draft');
  const personal = usePersonalToolbar();
  const goTo = useRef<HTMLInputElement>(null);
  const focusGoTo = useCallback(() => {
    goTo.current?.focus();
    goTo.current?.select();
  }, []);
  // The session follows the route: each component's place, and the places browsed (a draft isn't one)
  useEffect(() => {
    noteRoute(route);
    const ours = takeNavigated();
    if (here && !draft) notePlace(here, ours);
  }, [route, here, draft]);
  useBrowserKeys(component, focusGoTo);
  useArrivals();
  useIdleLock();
  return (
    <div className={cn('app', `app--${component ?? 'other'}`, status?.network === 'mainnet' && 'app--mainnet')}>
      <a className="skip-link" href="#main" onClick={(e) => {
        e.preventDefault();
        document.getElementById('main')?.focus();
      }}>Skip to content</a>
      <TitleBar />
      <MenuBar onFind={onFind} onGoTo={focusGoTo} />
      <Toolbar component={component ?? 'browser'} onFind={onFind} />
      <LocationBar inputRef={goTo} browsing={component === 'browser'} />
      {component === 'browser' && personal && <PersonalToolbar />}
      <main id="main" className="main" tabIndex={-1}>
        {children}
      </main>
      <StatusBar component={component} />
      <ComponentBar bottom />
    </div>
  );
}

/** A shortcut the app keeps for itself: the web view's own (⌘R reloading the whole app) doesn't happen. */
const keep = (fn: () => void) => (e: KeyboardEvent) => {
  e.preventDefault();
  fn();
};

/** The browser's keys: ⌘[ ⌘] ⌘R ⇧⌘R ⇧⌘H ⌘I ⌘L ⌘D ⌘Y ⌘U, Esc to stop; ⌘1 to ⌘5 for the components. */
function useBrowserKeys(component: Component | null, focusGoTo: () => void) {
  const page = usePage();
  const actions = useBookmarkActions();
  const busy = !!usePageStatus()?.busy;
  const browsing = component === 'browser';
  const t = page.target;
  useHotkey('mod+[', keep(goBack));
  useHotkey('mod+]', keep(goForward));
  // ⌘R reloads the page, never the whole app
  useHotkey('mod+r', keep(() => browsing && browserCommand('reload')));
  useHotkey('mod+shift+r', keep(() => browsing && browserCommand('reload-hard')));
  useHotkey('mod+shift+h', keep(() => browseTo(homePage() ?? START)));
  // ⌘I also closes Page Info where it is a sheet (a phone-wide window), and no other dialog
  useHotkey('mod+i', (e) => {
    const open = document.querySelector('dialog[open]');
    if (open && !open.querySelector('.pageinfo')) return;
    e.preventDefault();
    if (browsing) toggleInfo();
  }, { inDialog: true });
  useHotkey('mod+l', keep(focusGoTo));
  // a page already bookmarked says so
  useHotkey('mod+d', keep(() => {
    if (browsing && t && page.markable) actions.bookmark(t);
  }));
  useHotkey('mod+y', keep(() => browseTo('about:history')));
  useHotkey('mod+u', keep(() => {
    if (browsing && t?.tree && page.location && !viewSource(page.location)) browseTo(`view-source:${t.location}`);
  }));
  useHotkey('escape', () => browserCommand('stop'), { enabled: browsing && busy });
  useHotkey('mod+1', keep(() => openComponent('browser')));
  useHotkey('mod+2', keep(() => openComponent('names')));
  useHotkey('mod+3', keep(() => openComponent('sites')));
  useHotkey('mod+4', keep(() => openComponent('wallet')));
  useHotkey('mod+5', keep(() => openComponent('agents')));
}

// ---------------------------------------------------------------- title bar

/** "Bob's Bait Shop (bob.ltc)", "Names", "Start Page": what the window shows, for its title bar and the document's. */
function useWindowTitle(): string {
  const route = useRoute();
  const { parts } = route;
  const sites = useSites().data;
  const [a, b] = parts;
  const here = routeLocation(route);
  const page = useTarget(here).data;
  const draft = route.query.get('draft');
  if (here !== null) {
    if (draft) return `${sites?.find((s) => s.id === draft)?.title ?? here} (draft)`;
    if (!page) return here === START ? 'Start Page' : here;
    // the page's own title, with the name the chrome knows it by: a page can't pretend to be another name
    const named = page.name && page.title && page.title !== page.name ? `${page.title} (${page.name})` : page.title ?? page.location;
    return viewSource(here) ? `Source of ${page.location}` : guestbookOf(here) ? `Guestbook of ${named}` : named;
  }
  switch (a) {
    case 'names':
      return b === 'claim' ? 'Claim a name' : b ?? 'Names';
    case 'sites':
      return b === 'new' ? 'New site' : b ? sites?.find((s) => s.id === b)?.title ?? 'Site' : 'Sites';
    case 'settings':
      return 'Preferences';
    default:
      return a ? a[0]!.toUpperCase() + a.slice(1) : 'Start Page';
  }
}

/**
 * The window's title bar, drawn for the web. The desktop app's window has the system's, with the same title; on a Mac
 * that one is hidden too (src-tauri/src/lib.rs), so the menu bar is the window's top: it makes room for the window's
 * buttons and drags the window.
 */
function TitleBar() {
  const title = useWindowTitle();
  const { systemTitleBar } = usePlatform();
  useEffect(() => {
    document.title = `The New Internet - ${title}`;
  }, [title]);
  // dialogs keep under the window's own bars: with the system's title bar, only the menu bar is in the page
  useEffect(() => {
    if (systemTitleBar) document.documentElement.dataset.titlebar = 'system';
    if (systemTitleBar && isMac) document.documentElement.dataset.windowButtons = 'overlay';
  }, [systemTitleBar]);
  if (systemTitleBar) return null;
  return (
    <div className="titlebar">
      <span className="titlebar__box titlebar__box--close" aria-hidden="true" />
      <MarkIcon className="titlebar__icon" size={16} />
      <span className="titlebar__text">The New Internet - {title}</span>
      <span className="titlebar__buttons" aria-hidden="true">
        <span className="titlebar__btn"><Glyph name="min" /></span>
        <span className="titlebar__btn"><Glyph name="max" /></span>
        <span className="titlebar__btn titlebar__btn--close"><Glyph name="close" /></span>
      </span>
      <span className="titlebar__box titlebar__box--zoom" aria-hidden="true" />
      <span className="titlebar__box titlebar__box--collapse" aria-hidden="true" />
    </div>
  );
}

// ---------------------------------------------------------------- status bar and the component bar

const MONEY: Record<string, string> = { mainnet: 'Litecoin Mainnet', testnet: 'Testnet', custom: 'Custom network' };

function StatusBar({ component }: { component: Component | null }) {
  const status = useStatus().data;
  const wallet = useWallet().data;
  const names = useNames().data;
  const ops = useOperations().data;
  const sites = useSites().data;
  const page = usePageStatus();
  const hint = useHint();
  if (!status) return <footer className="statusbar" aria-label="Status" />;
  const line = statusLine({
    status, names: names ?? [], ops: ops ?? [], siteTitle: (id) => sites?.find((s) => s.id === id)?.title,
  });
  // In the browser the page's own state ("Done: bob.ltc v5, block 24,512"); elsewhere what the wallet is doing
  const browsing = component === 'browser' && !!page;
  const text = browsing ? page.text : line.text;
  const locked = !!wallet?.locked;
  const lock = wallet === null ? 'No wallet yet' : locked ? 'Locked' : 'Unlocked';
  const block = status.sync === 'synced'
    ? `Block ${formatHeight(status.height)}`
    : status.sync === 'syncing' ? `Catching up, block ${formatHeight(status.indexedHeight)}` : 'Offline';
  return (
    <footer className="statusbar" aria-label="Status">
      <span className="status__cell status__lock" title={wallet === null ? 'No wallet connected' : locked ? 'The wallet is locked' : 'The wallet is unlocked'}>
        <ActionIcon name={locked ? 'lock' : 'unlock'} />
        <span className="status__lock-text">{lock}</span>
      </span>
      <span className="status__cell status__message">
        {!hint && !browsing && line.kind && <KindIcon kind={line.kind} />}
        <span className={hint ? 'sr-only' : 'status__text'} aria-live="polite">{text}</span>
        {hint && <span className="status__text" aria-hidden="true">{hint}</span>}
      </span>
      <FollowNews />
      <a className="status__cell status__meter" href={href('/activity')} aria-label={`Activity: ${status.inFlight ? `${status.inFlight} on the way` : 'nothing on the way'}`} {...hintProps('Open Activity: everything on its way and done')}>
        <Segments part={line.progress} label="Progress" />
      </a>
      <a
        className="status__cell status__block" href={browseHref('about:network')}
        aria-label={`${block}: open Litecoin, live`} {...hintProps('Litecoin, live: the newest blocks, the mempool and fees, and what happened in each')}
      >
        <ActionIcon name="network" />
        <span>{block}</span>
      </a>
      <span className={cn('status__cell status__money', status.network === 'mainnet' && 'is-real')}>
        {MONEY[status.network] ?? 'Litecoin'}
      </span>
    </footer>
  );
}

/** "bob.ltc published version 5": news from the sites you follow, until you look. */
function FollowNews() {
  const feed = useFeed('following', 6).data;
  const seen = useFollowSeen();
  const now = useNow(60_000);
  const fresh = (feed ?? []).filter((e) => e.kind !== 'ring' && Date.parse(e.at) > Math.max(seen, now - 86_400_000));
  const e = fresh[0];
  if (!e) return null;
  const who = feedWho(e);
  const words = e.kind === 'guestbook' ? `${e.from ?? 'Someone, anonymously,'} signed ${who}'s guestbook`
    : e.kind === 'site' ? `${who} has a new site` : `${who} published version ${e.version}`;
  return (
    <button
      type="button" className="status__cell status__news"
      onClick={() => {
        markFollowSeen();
        browseTo(fresh.length > 1 ? 'about:new' : e.name, fresh.length > 1 ? { query: { only: 'following' } } : {});
      }}
      {...hintProps(fresh.length > 1 ? "What's New from the sites you follow" : `Go to ${who}`)}
    >
      <ActionIcon name="follow" />
      <span className="status__text">{words}{fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : ''}</span>
    </button>
  );
}

// ---------------------------------------------------------------- page layout: a component's screen under its title

export function Page({
  title, description, actions, toolbar, children, fill, inspector, inspectorTitle, onCloseInspector, crumbs, className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** A row under the header: search and filters. */
  toolbar?: ReactNode;
  children: ReactNode;
  /** The body fills the height and scrolls inside (tables), instead of the page scrolling. */
  fill?: boolean;
  inspector?: ReactNode;
  inspectorTitle?: string;
  onCloseInspector?: () => void;
  crumbs?: { label: string; to: string }[];
  className?: string;
}) {
  const narrow = useNarrow();
  return (
    <div className={cn('workspace', className)}>
      <section className={cn('page', fill && 'page--fill')} aria-labelledby="page-title">
        <header className="page__header">
          <div className="page__heading">
            {crumbs && (
              <nav className="crumbs" aria-label="Breadcrumb">
                {crumbs.map((c) => (
                  <span key={c.to}>
                    <a href={href(c.to)}>{c.label}</a>
                    <span aria-hidden="true">›</span>
                  </span>
                ))}
              </nav>
            )}
            <h1 className="page__title" id="page-title">{title}</h1>
            {description && <p className="page__description">{description}</p>}
          </div>
          {actions && <div className="page__actions">{actions}</div>}
        </header>
        {toolbar && <div className="page__toolbar">{toolbar}</div>}
        <div className="page__body">{children}</div>
      </section>
      {inspector && !narrow && (
        <aside className="inspector" aria-label={inspectorTitle ?? 'Details'}>
          {inspector}
        </aside>
      )}
      {narrow && (
        <Sheet open={!!inspector} onClose={() => onCloseInspector?.()} title={inspectorTitle ?? 'Details'} hideHeader>
          <div className="inspector inspector--sheet">{inspector}</div>
        </Sheet>
      )}
    </div>
  );
}

/** The inspector's header: what is selected, its actions, and a close button (Esc). */
export function InspectorHeader({ title, sub, actions, onClose }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; onClose: () => void }) {
  return (
    <div className="inspector__header">
      <div className="inspector__heading">
        <h2 className="inspector__title">{title}</h2>
        {sub && <div className="inspector__sub">{sub}</div>}
      </div>
      <div className="inspector__actions">
        {actions}
        <IconButton label="Close" shortcut="escape" icon={<Glyph name="close" />} onClick={onClose} size="sm" variant="secondary" />
      </div>
    </div>
  );
}

export function InspectorSection({ title, children, actions }: { title?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="inspector__section">
      {(title || actions) && (
        <div className="inspector__section-head">
          {title && <h3 className="inspector__section-title">{title}</h3>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
