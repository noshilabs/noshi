// crash-ui — the shell: one thin bar over the page, and the page edge to edge under it.
//
// The bar is an OS's menu bar: Back and Forward at the far left, then the menus (noshi, File, Go, Page, Webring, Agents,
// Help), where you are in the middle (the page, or the screen in front of it; click it, or ⌘K, ⌘L, to go anywhere; its
// badge is the page's info), and on the right the notifications, Agents and the balance. noshi has no agent of its
// own: people connect theirs (Claude Code, Codex…) through `noshi mcp`, and Agents is where they connect, set what it may
// spend, and approve what it asks. It has no dark or light look: it takes the page's own color (color.ts), and its
// text, lines and menus are picked to read on that color by WCAG's contrast ratios, so a site's bar is part of the
// site. View > Hide Menu Bar (⌃⌘F) gives the page the whole window; the bar comes back at the top edge.
//
// A site in a webring gets the ring's dock in a strip of its own under the page, centered: Prev, the ring, Random,
// Next. It never lies over the page, whose own footer stays readable.

import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BackendError, type Network, type Target, type Webring } from '@ni/backend/types';
import { connectWebExtension } from '@ni/backend/weblive';
import { useBackend } from '@ni/app/backend';
import { useBookmarkActions } from '@ni/app/bookmarks';
import { browseHref, browsePath, browseTo, START, useSurf } from '@ni/app/browse';
import { qk, useBookmarks, useRequests, useSettings, useTarget, useWallet, useWebrings } from '@ni/app/data';
import { type Dialogs, useDialogs } from '@ni/app/dialogs';
import { usePlatform } from '@ni/app/platform';
import { navigate, takeNavigated, useRoute } from '@ni/app/router';
import { useArrivals, useIdleLock } from '@ni/app/watch';
import {
  backIndex, browserCommand, forwardIndex, goBack, goForward, notePlace, noteRoute, usePlaces,
} from '@ni/app/session';
import { NETWORK_LABEL } from '@ni/lib/allowance';
import { formatLtc } from '@ni/lib/format';
import { mixedScripts } from '@ni/lib/names';
import { useToast } from '@ni/ui/toast';
import { useHotkey } from '@ni/ui/hooks';
import { PageInfo } from '@ni/screens/PageInfo';
import { requestQuestion } from '@ni/screens/Request';
import { APP_ORIGIN, APP_PLACE, useAppBack } from './appframe';
import { CreateMenu, type Tool, glance } from './create';
import { ActionCenter, ActionList, ActionToasts, useActions, useDismissed } from './actions';
import { useAhead, useStep } from './ahead';
import { palette, paletteStyle, parseColor, type Rgb } from './color';
import { TOOL } from './flags';
import { Icon } from './icons';
import { type Menu, MenuBar } from './menus';
import { useModal } from './modal';
import { useNativeMenu } from './native-menu';
import { GetWalletDialog } from './webwelcome';
import { Omnibox } from './omnibox';
import { fullBleed, ownPage, useHere } from './viewport';

/** The start page's own color (its field, home.tsx), and the sheets' (the desktop's pages, until they're noshi's). */
const HOME_COLOR: Rgb = [10, 11, 13];
const SHEET_COLOR: Rgb = [23, 24, 26];

/**
 * The color of the page on screen: what a site's frame says (its theme-color or its background), what the shell
 * knows of its own pages, else the color already on screen: a page that is still loading changes nothing.
 */
function usePageColor(here: string, t: Target | undefined): Rgb {
  const [told, setTold] = useState<Record<string, Rgb>>({});
  // the color on screen: what a place keeps until its own is known
  const [shown, setShown] = useState<Rgb>(HOME_COLOR);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = (e.data ?? {}) as { niPreview?: string; color?: string };
      if (m.niPreview !== 'color' || typeof m.color !== 'string') return;
      // the page before may still be under the new one: each frame speaks for its own place
      const frame = [...document.querySelectorAll<HTMLIFrameElement>('.cr-frame')].find((f) => f.contentWindow === e.source);
      const place = frame?.closest<HTMLElement>('.cr-framebox')?.dataset.place;
      // a color it can't read leaves the bar as it is: not a flash of white
      const c = parseColor(m.color);
      if (place && c) setTold((all) => ({ ...all, [place]: c }));
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, []);
  const known = here === START || ownPage(here, t) ? HOME_COLOR : !t ? null : fullBleed(t) ? told[here] ?? null : SHEET_COLOR;
  if (known && known.some((v, i) => v !== shown[i])) setShown(known);
  return known ?? shown;
}

/** The window's own buttons, at a bar's far right: minimize, maximize, close. */
function WindowButtons({ controls }: { controls: NonNullable<ReturnType<typeof usePlatform>['windowControls']> }) {
  return (
    <div className="cr-win" aria-label="Window">
      <button type="button" className="cr-win__b" aria-label="Minimize" title="Minimize" onClick={controls.minimize}>
        <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d="M1 5.5h9" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
      </button>
      <button type="button" className="cr-win__b" aria-label="Maximize" title="Maximize" onClick={controls.toggleMaximize}>
        <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><rect x="1.5" y="1.5" width="8" height="8" rx="1.2" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
      </button>
      <button type="button" className="cr-win__b cr-win__b--close" aria-label="Close" title="Close" onClick={controls.close}>
        <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.2" fill="none" /></svg>
      </button>
    </div>
  );
}

/** The bar's places: the pages everything starts from. */
const APPS: { label: string; hint: string; icon: Parameters<typeof Icon>[0]['name']; place: string }[] = [
  { label: 'Home', hint: 'Home ⇧⌘H', icon: 'home', place: START },
  { label: 'Files', hint: 'Every file on the network, by what it is', icon: 'files', place: 'about:files' },
  // the app this build shows from its own address, when it has one (appframe.tsx)
  ...(APP_ORIGIN ? [{ label: 'Market', hint: 'Names, collections and tokens for sale', icon: 'market' as const, place: APP_PLACE }] : []),
];
/** The app's own tools that open beside the page, in one menu (create.tsx). The wallet is the balance's, at the right. */
const CREATE: Tool[] = [
  { label: 'Names', hint: 'Claim a name, point one at a site', icon: 'names', panel: 'names' },
  { label: 'Sites', hint: 'Make a site, publish it', icon: 'sites', panel: 'sites' },
  { label: 'Inscribe', hint: 'Put a file or a text on the network', icon: 'plus', panel: 'inscribe' },
];
/** The app's own screens, each shown over the page (App.tsx, Screen). */
const TOOLS = new Map<string, string>([
  ['names', 'Names'], ['sites', 'Sites'], ['inscribe', 'Inscribe'], ['activity', 'Activity'], ['wallet', 'Wallet'], ['agents', 'Agents'],
  ['settings', 'Preferences'],
]);

/** How long a page has to itself before its ring's neighbors are loaded ahead. */
const AHEAD_AFTER_MS = 700;

export function Shell({ children }: { children: ReactNode }) {
  // coins that arrive say so, and on mainnet the window locks the wallet after Preferences' minutes with nobody at it
  // (the Rust side locks it on every network, desktop.rs)
  useArrivals();
  useIdleLock();
  const route = useRoute();
  const here = useHere();
  const t = useTarget(here).data;
  const immersive = here !== START && fullBleed(t) && !route.query.get('draft');
  const dialogs = useDialogs();
  const { systemTitleBar, windowControls } = usePlatform();
  const qc = useQueryClient();
  const toast = useToast();
  const wallet = useWallet().data;
  const account = wallet?.accounts && wallet.accounts.length > 1 ? `${wallet.accountName} (account ${wallet.account})` : null;
  const places = usePlaces();
  const [hidden, setHidden] = useState(false);
  const [peek, setPeek] = useState(false);
  const [omnibox, setOmnibox] = useState<string | null>(null);
  const [getWallet, setGetWallet] = useState(false);
  // Page Info is open for one place: going elsewhere closes it
  const [infoFor, setInfoFor] = useState<string | null>(null);
  const info = infoFor === here;
  const setInfo = (open: boolean | ((was: boolean) => boolean)) =>
    setInfoFor((typeof open === 'function' ? open(info) : open) ? here : null);
  const onTool = TOOLS.has(route.parts[0] ?? '');
  // Page Info takes the keys when it opens, as the sheets do: the page under it loses them, and a game there pauses
  const pop = useRef<HTMLElement>(null);
  useEffect(() => {
    if (info) pop.current?.focus({ preventScroll: true });
  }, [info]);
  const color = usePageColor(here, t);
  const everything = useActions();
  const { dismissed, dismiss } = useDismissed();
  const actions = useMemo(() => everything.filter((a) => !dismissed.has(a.id)), [everything, dismissed]);
  const [center, setCenter] = useState(false);
  const closeCenter = useCallback(() => setCenter(false), []);
  const style = useMemo(() => paletteStyle(palette(color)), [color]);
  // What shows past a page's top and bottom when a scroll bounces is the document's own background (and, in the app,
  // the window's under it): it follows the page's color too, so a bounce never shows a strip of another color
  useEffect(() => {
    const paint = `rgb(${color[0]} ${color[1]} ${color[2]})`;
    document.documentElement.style.backgroundColor = paint;
    document.body.style.backgroundColor = paint;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.append(meta);
    }
    meta.content = paint;
  }, [color]);

  // The session follows the route, as the desktop's shell has it: each place browsed, for Back and Forward
  useEffect(() => {
    noteRoute(route);
    const ours = takeNavigated();
    const at = route.parts.length === 0 ? START : route.parts[0] === 'browse' ? here : null;
    if (at && !route.query.get('draft')) notePlace(at, ours);
  }, [route, here]);
  // The footer strip is there only while you are in a webring (the page is a site in one): Home, the ring's dock, and
  // Webrings (the explorer of them all). Everywhere else the page has the window down to its edge. With the bar
  // hidden (the whole window is the page's) it goes too
  const ringed = immersive && !hidden && !onTool && !!t?.rings?.length;

  const backNow = useRef<() => void>(goBack);
  useOwnMenu();
  const openBox = useCallback(() => setOmnibox(''), []);
  useEffect(() => {
    addEventListener('cr:omnibox', openBox);
    return () => removeEventListener('cr:omnibox', openBox);
  }, [openBox]);
  useHotkey('mod+k', (e) => { e.preventDefault(); openBox(); });
  useHotkey('mod+l', (e) => { e.preventDefault(); openBox(); });
  useHotkey('mod+[', (e) => { e.preventDefault(); backNow.current(); });
  useHotkey('mod+]', (e) => { e.preventDefault(); goForward(); });
  useHotkey('mod+r', (e) => { e.preventDefault(); browserCommand('reload'); });
  useHotkey('mod+i', (e) => { e.preventDefault(); if (t) setInfo((v) => !v); });
  const marking = useBookmarkActions();
  useHotkey('mod+d', (e) => { e.preventDefault(); if (markable(t, here)) marking.bookmark(t!); });
  useHotkey('mod+u', (e) => { e.preventDefault(); if (t?.kind === 'site') browseTo(`view-source:${t.location}`); });
  useHotkey('mod+shift+h', (e) => { e.preventDefault(); browseTo(START); });
  useHotkey('mod+shift+a', (e) => { e.preventDefault(); navigate('/agents'); });
  useHotkey('mod+,', (e) => { e.preventDefault(); navigate('/settings'); });
  useHotkey('ctrl+mod+f', (e) => { e.preventDefault(); setHidden((h) => !h); });
  useHotkey('mod+/', (e) => { e.preventDefault(); dialogs.open({ kind: 'shortcuts' }); });
  useHotkey('escape', () => { setInfo(false); setPeek(false); });

  // in the app's place (the Market), Back takes a step within it while it has one, and leaves it when it has none
  const appBack = useAppBack();
  const within = here === APP_PLACE && !onTool ? appBack : null;
  const back = within ?? goBack;
  const canBack = !!within || backIndex(places) >= 0;
  useEffect(() => { backNow.current = back; }, [back]);
  const menus = useMenus({ target: t, here, dialogs, hidden, setHidden, openInfo: () => setInfo(true), openBox, back, canBack });
  const nativeMenus = useNativeMenu(menus);
  const showBar = !hidden || peek || info;
  const site = t?.kind === 'site' ? t : null;
  const title = here === START ? null : t?.title && t.title !== t.location ? t.title : null;
  // a name whose letters mix scripts, the way a look-alike is made: said in the bar, spelled out in Page Info
  const mixed = t?.name ? mixedScripts(t.name) : null;
  // what connected agents (Claude Code, Codex… through `noshi mcp`) are waiting on you for: the Agents screen has each
  const asking = (useRequests().data ?? []).filter((r) => r.state === 'waiting').length;

  if (TOOL !== null) {
    // a window opened for one of the app's screens: the same slim bar, holding only the screen's name and the
    // window's buttons, and the screen under it
    return (
      <div className="cr cr--tool" style={style}>
        <header className="cr-bar is-shown" data-tauri-drag-region>
          <div className="cr-bar__left" data-tauri-drag-region />
          <div className="cr-where" data-tauri-drag-region><span className="cr-where__tool" data-tauri-drag-region>{TOOLS.get(route.parts[0] ?? '') ?? 'noshi'}</span></div>
          <div className="cr-bar__right" data-tauri-drag-region>
            {windowControls && <WindowButtons controls={windowControls} />}
          </div>
        </header>
        <main className="cr-stage" id="main">{children}</main>
      </div>
    );
  }

  return (
    <div className={`cr ${hidden ? 'cr--full' : ''} ${ringed ? 'cr--ringed' : ''}`} style={style}>
      <header className={`cr-bar ${showBar ? 'is-shown' : ''} ${systemTitleBar ? 'cr-bar--traffic' : ''}`}
        data-tauri-drag-region onPointerLeave={() => hidden && setPeek(false)}>
        <div className="cr-bar__left" data-tauri-drag-region>
          <nav className="cr-bar__nav" aria-label="History">
            <button type="button" className="cr-tool" aria-label="Back" title="Back ⌘[" disabled={!canBack} onClick={back}>
              <Icon name="back" size={15} />
            </button>
            <button type="button" className="cr-tool" aria-label="Forward" title="Forward ⌘]" disabled={forwardIndex(places) < 0} onClick={goForward}>
              <Icon name="forward" size={15} />
            </button>
          </nav>
          {/* what matters most, one press away whatever the menus are: where to go, and what to make and hold */}
          <nav className={`cr-apps ${nativeMenus ? 'cr-apps--named' : ''}`} aria-label="Places and tools">
            {APPS.map((a) => {
              const on = a.place === here && !onTool;
              return (
                <button key={a.label} type="button" className={`cr-tool cr-app ${on ? 'is-on' : ''}`} title={a.hint} aria-label={a.label}
                  aria-current={on ? 'page' : undefined} onClick={() => browseTo(a.place)}>
                  <Icon name={a.icon} size={15} /><span>{a.label}</span>
                </button>
              );
            })}
          </nav>
          <div className={`cr-apps cr-apps--tools ${nativeMenus ? 'cr-apps--named' : ''}`}>
            <CreateMenu tools={CREATE} open={CREATE.some((c) => c.panel === route.parts[0]) ? route.parts[0]! : null} onOpen={(panel) => navigate(`/${panel}`)} />
          </div>
          {/* where the system's menu bar has them (a Mac), the window's bar doesn't repeat them */}
          {!nativeMenus && <MenuBar menus={menus} label="noshi" />}
        </div>

        <div className="cr-where" data-tauri-drag-region>
          {here !== START && t && !onTool && (
            <button type="button" className={`cr-tool cr-where__info ${info ? 'is-on' : ''}`} aria-label="About this page"
              title="Page Info ⌘I" aria-expanded={info} onClick={() => setInfo((v) => !v)}>
              <Icon name="info" size={14} />
            </button>
          )}
          <button type="button" className="cr-where__field" onClick={openBox} aria-label="Go anywhere ⌘K">
            {onTool ? <b>{TOOLS.get(route.parts[0] ?? '')}</b> : here === START ? <span className="cr-dim">Go anywhere</span> : (
              <>
                <b>{t?.location ?? here}</b>
                {t?.chain === 'bitcoin' && <span className="cr-where__chain" title="On Bitcoin, not Litecoin: the mirror fetches it from Bitcoin">Bitcoin</span>}
                {mixed && <span className="cr-where__mixed" title="Its letters mix scripts, the way a look-alike name is made. Page Info spells them out.">Mixes {mixed.scripts.join(' and ')}</span>}
                {title && <span className="cr-dim cr-where__title">{title}</span>}
                {site?.version && site.version.number < site.version.of && <span className="cr-dim">v{site.version.number} of {site.version.of}</span>}
              </>
            )}
          </button>
        </div>

        <div className="cr-bar__right" data-tauri-drag-region>
          <ActionCenter actions={actions} open={center} onToggle={() => setCenter((v) => !v)} />
          <button type="button" className={`cr-tool cr-status ${route.parts[0] === 'agents' ? 'is-on' : ''}`} onClick={() => navigate('/agents')}
            title="Agents ⇧⌘A: connect Claude Code, Codex or another agent, and approve what it asks">
            <Icon name="agent" size={14} />
            <span>{asking ? `${asking} waiting` : 'Agents'}</span>
            {asking > 0 && <span className="cr-dot" aria-hidden="true" />}
          </button>
          {wallet ? (
            // a wallet of more than one account says which one the balance is (accounts.rs): the one spends come from
            <button type="button" className={`cr-tool cr-status cr-balance ${route.parts[0] === 'wallet' ? 'is-on' : ''}`} onClick={() => navigate('/wallet')}
              title={`Wallet${account ? `, ${account}` : ''}: ${formatLtc(wallet.balance.spendable)} LTC to spend`}
              aria-label={`Wallet${account ? `, ${account}` : ''}, ${formatLtc(wallet.balance.spendable)} LTC`}>
              <Icon name="wallet" size={14} />
              {account && <span className="cr-balance__account">{wallet.accountName}</span>}
              {glance(wallet.balance.spendable)} LTC
            </button>
          ) : !('__TAURI_INTERNALS__' in window) && (
            <button
              type="button"
              className="cr-tool cr-status cr-balance"
              onClick={() => {
                if (!(window as { noshi?: unknown }).noshi) {
                  setGetWallet(true);
                  return;
                }
                void connectWebExtension().then(
                  () => {
                    void qc.invalidateQueries();
                    toast({ title: 'Wallet connected', body: 'Using your noshi browser extension.', tone: 'ok', icon: 'wallet' });
                  },
                  (e: unknown) => toast({ title: 'Connect noshi wallet', body: BackendError.from(e).message, tone: 'info', icon: 'wallet' }),
                );
              }}
              title="Connect your noshi wallet browser extension"
            >
              <Icon name="wallet" size={14} />
              <span>Connect wallet</span>
            </button>
          )}
          {windowControls && <WindowButtons controls={windowControls} />}
        </div>
      </header>
      {hidden && !peek && <div className="cr-edge cr-edge--top" onPointerEnter={() => setPeek(true)} />}

      <main className="cr-stage" id="main">
        {children}
      </main>

      {ringed && (
        <nav className="cr-ringbar" aria-label="Places">
          <button type="button" className="cr-tool cr-foot" aria-label="Home" onClick={() => browseTo(START)} title="Home ⇧⌘H">
            <Icon name="home" size={15} /><span>Home</span>
          </button>
          <RingDock target={t} />
          <button type="button" className="cr-tool cr-foot" aria-label="Webrings" onClick={() => browseTo('about:rings')} title="Every webring">
            <Icon name="ring" size={15} /><span>Webrings</span>
          </button>
        </nav>
      )}
      {info && t && (
        <aside ref={pop} tabIndex={-1} className="cr-pop" aria-label="About this page">
          <PageInfo target={t} location={here} from={null} fetchedAt={null} onClose={() => setInfo(false)} />
        </aside>
      )}
      {center && <ActionList actions={actions} onClose={closeCenter} onDismiss={dismiss} />}
      <ActionToasts actions={actions} hidden={center} onOpen={() => setCenter(true)} />
      {omnibox !== null && <Omnibox initial={omnibox} onClose={() => setOmnibox(null)} />}
      <GetWalletDialog open={getWallet} onClose={() => setGetWallet(false)} />
    </div>
  );
}

/**
 * noshi's own surfaces have no web page's menu (Reload, Back, Inspect): a right press on them does nothing, as in any
 * app. Where there are words to copy or a field to paste into, the system's menu is kept; so it is on the lent
 * screens, and anywhere with Option held (to inspect, in a debug build). A site's page is its own document.
 */
function useOwnMenu(): void {
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.altKey || (getSelection()?.toString() ?? '') !== '') return;
      const on = e.target instanceof Element ? e.target : null;
      if (on?.closest('input, textarea, [contenteditable="true"], .cr-panel, .cr-sheet, .cr-pop, .dialog')) return;
      e.preventDefault();
    };
    addEventListener('contextmenu', onMenu);
    return () => removeEventListener('contextmenu', onMenu);
  }, []);
}

/** A place that can be bookmarked: a site, a name, a file or a person's page; not the start page, a list of noshi's own
 *  (about:files, about:rings…), a search or the old web. */
const markable = (t: Target | undefined, here: string): boolean =>
  !!t && here !== START && !here.startsWith('about:') && t.kind !== 'search' && t.kind !== 'web';

function useMenus({ target: t, here, dialogs, hidden, setHidden, openInfo, openBox, back, canBack }: {
  target: Target | undefined; here: string; dialogs: Dialogs; hidden: boolean;
  setHidden: (f: (h: boolean) => boolean) => void; openInfo: () => void; openBox: () => void; back: () => void; canBack: boolean;
}): Menu[] {
  const places = usePlaces();
  const marks = useBookmarks().data ?? [];
  const rings = useWebrings().data ?? [];
  const requests = (useRequests().data ?? []).filter((r) => r.state === 'waiting');
  const { surf } = useSurf();
  const go = useStep();
  const site = t?.kind === 'site' ? t : null;
  const name = site?.name ?? null;
  const ring = (t?.rings ?? []).map((id) => rings.find((r) => r.id === id)).find((r): r is Webring => !!r);
  const switchTo = useNetworkSwitch();
  const marking = useBookmarkActions();
  const settings = useSettings().data;
  // the networks this copy can reach: the one it is on, and any whose servers are set (mainnet, once its mirror is)
  const reachable = (n: Network) => n === settings?.network || Boolean(settings?.endpoints[n]?.ord && (settings.endpoints[n]?.esplora || settings.endpoints[n]?.rpc));
  const networks: Network[] = ['mainnet'];

  return [
    {
      label: 'noshi',
      app: true,
      items: [
        { label: 'About noshi', run: () => dialogs.open({ kind: 'about' }) },
        '-',
        { label: 'Preferences…', keys: '⌘,', run: () => navigate('/settings') },
        '-',
        { label: 'Names', run: () => navigate('/names') },
        { label: 'Sites', run: () => navigate('/sites') },
        { label: 'Wallet', run: () => navigate('/wallet') },
        { label: 'Tokens', run: () => navigate('/tokens') },
        { label: 'Agents', run: () => navigate('/agents') },
        '-',
        { heading: 'Network' },
        ...networks.map((n) => ({
          label: n === 'mainnet' ? 'Litecoin Mainnet' : NETWORK_LABEL[n], checked: settings?.network === n, disabled: !settings || !reachable(n),
          run: () => switchTo(n),
        })),
      ],
    },
    {
      label: 'File',
      items: [
        { label: 'Go Anywhere…', keys: '⌘K', run: openBox },
        '-',
        { label: 'New Site…', run: () => navigate('/sites/new') },
        { label: 'Claim a Name…', run: () => dialogs.open({ kind: 'claim' }) },
        { label: 'Inscribe…', run: () => navigate('/inscribe') },
        '-',
        { label: 'Publish…', disabled: !site?.editable || !site.siteId, run: () => site?.siteId && dialogs.open({ kind: 'publish', siteId: site.siteId }) },
        { label: 'Share…', disabled: !name, run: () => name && dialogs.open({ kind: 'share', name }) },
      ],
    },
    {
      label: 'Go',
      items: [
        { label: 'Back', keys: '⌘[', disabled: !canBack, run: back },
        { label: 'Forward', keys: '⌘]', disabled: forwardIndex(places) < 0, run: goForward },
        { label: 'Reload', keys: '⌘R', run: () => browserCommand('reload') },
        { label: 'Home', keys: '⇧⌘H', run: () => browseTo(START) },
        { label: 'Files', run: () => browseTo('about:files') },
        ...(APP_ORIGIN ? [{ label: 'Market', run: () => browseTo(APP_PLACE) }] : []),
        { label: 'Surprise Me', run: () => void surf({ here: name }) },
        '-',
        { label: 'Activity', run: () => navigate('/activity') },
        { label: 'History', run: () => browseTo('about:history') },
        { label: 'Bookmarks', run: () => browseTo('about:bookmarks') },
        { label: 'Litecoin, Live', run: () => browseTo('about:network') },
        ...(marks.length ? ['-' as const, { heading: 'Pinned' }, ...marks.slice(0, 10).map((m) => ({ label: m.title, run: () => browseTo(m.location) }))] : []),
      ],
    },
    {
      label: 'Page',
      items: [
        { label: 'Page Info', keys: '⌘I', disabled: !t || here === START, run: openInfo },
        { label: 'Bookmark This Page', keys: '⌘D', disabled: !markable(t, here), run: () => t && marking.bookmark(t) },
        { label: 'View Source', keys: '⌘U', disabled: !site, run: () => site && browseTo(`view-source:${site.location}`) },
        { label: 'Remix…', disabled: !site, run: () => site && dialogs.open({ kind: 'remix', location: site.location, title: site.title ?? site.location }) },
        '-',
        { label: 'Read the Guestbook', disabled: !name, run: () => name && browseTo(`guestbook:${name}`) },
        { label: 'Sign the Guestbook…', disabled: !name, run: () => name && dialogs.open({ kind: 'sign', site: name }) },
        '-',
        { label: 'Hide Menu Bar', keys: '⌃⌘F', checked: hidden, run: () => setHidden((h) => !h) },
      ],
    },
    {
      label: 'Webring',
      items: [
        ...(ring && name ? [
          { heading: ring.title },
          { label: 'Previous Site', run: () => go(`/ni/ring/${ring.id}/prev?from=${name}`) },
          { label: 'Next Site', run: () => go(`/ni/ring/${ring.id}/next?from=${name}`) },
          { label: 'Random Site', run: () => void surf({ ring: ring.id, here: name }) },
          { label: `All ${ring.members.length} Sites`, run: () => browseTo(ring.id) },
          '-' as const,
        ] : []),
        { label: 'All Webrings', run: () => browseTo('about:rings') },
        { label: 'Files', run: () => browseTo('about:files') },
        { label: 'Start a Webring…', run: () => dialogs.open({ kind: 'ring' }) },
      ],
    },
    {
      label: 'Agents',
      items: [
        { label: 'Agents', keys: '⇧⌘A', run: () => navigate('/agents') },
        { label: 'Connect an Agent…', run: () => navigate('/agents', { tab: 'setup' }) },
        { label: 'Allowances', run: () => navigate('/agents', { tab: 'allowances' }) },
        { label: 'What Agents Did', run: () => navigate('/agents', { tab: 'audit' }) },
        ...(requests.length ? ['-' as const, { heading: 'Waiting for you' },
          ...requests.map((r) => ({ label: requestQuestion(r), run: () => dialogs.open({ kind: 'request', id: r.id }) }))] : []),
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'noshi Help', run: () => browseTo('about:help') },
        { label: 'Glossary', run: () => browseTo('about:help', { query: { topic: 'glossary' } }) },
        { label: 'Keyboard Shortcuts', keys: '⌘/', run: () => dialogs.open({ kind: 'shortcuts' }) },
      ],
    },
  ];
}

/**
 * Another network, from noshi's own menu. Mainnet is real money, so it goes through Preferences, where the switch asks
 * for the backup and says what changes; the others switch at once, and everything is asked again on the new one.
 */
function useNetworkSwitch(): (n: Network) => void {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  return useCallback((n: Network) => {
    if (n === 'mainnet') return navigate('/settings', { tab: 'advanced' });
    backend.updateSettings({ network: n }).then((s) => {
      qc.setQueryData(qk.settings, s);
      void qc.invalidateQueries();
      toast({ title: `Now on ${NETWORK_LABEL[n]}`, tone: 'ok' });
    }, (e: unknown) => toast({ title: `Still on the network you were on`, body: BackendError.from(e).message, tone: 'danger' }));
  }, [backend, qc, toast]);
}

/** The webring a site is in, as a dock in its strip under the page: the GeoCities bar, kept, at today's size. */
function RingDock({ target: t }: { target: Target }) {
  const rings = useWebrings().data ?? [];
  const { surf, busy } = useSurf();
  const ring = (t.rings ?? []).map((id) => rings.find((r) => r.id === id)).find((r): r is Webring => !!r);
  // The ring's next and previous sites load while this one is read (ahead.ts), once it has had a moment to itself
  const loadAhead = useAhead();
  const go = useStep();
  const [ringId, size, name] = [ring?.id, ring?.members.length ?? 0, t.name];
  useEffect(() => {
    if (!ringId || !name || size < 2) return;
    const soon = window.setTimeout(() => {
      loadAhead(`/ni/ring/${ringId}/next?from=${name}`);
      if (size > 2) loadAhead(`/ni/ring/${ringId}/prev?from=${name}`);
    }, AHEAD_AFTER_MS);
    return () => window.clearTimeout(soon);
  }, [ringId, name, size, loadAhead]);
  if (!ring || !t.name) return null;
  const step = (s: 'prev' | 'next') => go(`/ni/ring/${ring.id}/${s}?from=${t.name}`);
  const at = ring.members.findIndex((m) => m.name === t.name);
  return (
    <nav className="cr-dock" aria-label={`${ring.title} webring`}>
      <button type="button" className="cr-tool" aria-label="Previous site" title={`The site before this one in ${ring.title}`} onClick={() => step('prev')}><Icon name="prev" size={15} /></button>
      <a className="cr-dock__ring" href={browseHref(ring.id)} title={`Every site in ${ring.title}`}>
        <Icon name="ring" size={14} />
        <b>{ring.title}</b>
        {at >= 0 && <span className="cr-dim">{at + 1} of {ring.members.length}</span>}
      </a>
      <button type="button" className="cr-tool" aria-label="A random site in the ring" title={`Any site in ${ring.title}`} disabled={busy}
        onClick={() => void surf({ ring: ring.id, here: t.name ?? null })}><Icon name="shuffle" size={15} /></button>
      <button type="button" className="cr-tool" aria-label="Next site" title={`The site after this one in ${ring.title}`} onClick={() => step('next')}><Icon name="next" size={15} /></button>
    </nav>
  );
}

/** Whether the app's own screens open as the page, not as a sheet beside it: the person's choice, kept on this
 *  computer, for every screen alike. */
const AS_PAGE = 'crash.panel.page';
const pageHeard = new Set<() => void>();
let asPage = (() => {
  try {
    return localStorage.getItem(AS_PAGE) === '1';
  } catch {
    return false;
  }
})();
function setAsPage(page: boolean): void {
  asPage = page;
  try {
    localStorage.setItem(AS_PAGE, page ? '1' : '0');
  } catch {
    // for this run of the app only
  }
  for (const hear of pageHeard) hear();
}
const useAsPage = (): boolean => useSyncExternalStore((change) => {
  pageHeard.add(change);
  return () => { pageHeard.delete(change); };
}, () => asPage);

/**
 * One of the app's own screens (Names, Sites, Inscribe, Wallet…), on a sheet that slides in from the window's right
 * edge over the page, in a native modal <dialog>: the top layer, the focus kept inside, the page inert behind it. The
 * sheet is light on the dark app, as the dialogs are, and has no bar of its own: the screen's title is the only one.
 * Its two buttons (close, and the page) hang off its top left corner. Esc, or a click beside it, returns to the page.
 *
 * Or, at the person's choice, the screen is the page: it fills the page area under the bar (which stays, and works),
 * and a strip at its foot goes between Names, Sites and Inscribe. That choice is kept for every screen until they
 * put it back at the side.
 */
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const places = usePlaces();
  const page = useAsPage();
  // a window that was opened for a tool is that tool's: the screen fills it under the bar, which names it and holds
  // the window's buttons; nothing is behind it, so it is no modal sheet and Esc does nothing there
  const own = TOOL !== null;
  const close = useCallback(() => { if (!own) navigate(browsePath(places.entries[places.index] ?? START)); }, [own, places]);
  useEffect(() => {
    if (own) document.title = title;
  }, [own, title]);
  if (own) {
    return (
      <section className="cr-panel cr-panel--own" aria-label={title}>
        <div className="cr-panel__body">{children}</div>
      </section>
    );
  }
  if (page) return <PanelPage title={title} onClose={close}>{children}</PanelPage>;
  return <PanelSheet title={title} onClose={close}>{children}</PanelSheet>;
}

function PanelSheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose);
  return (
    <dialog ref={box} className="cr-panel" aria-label={title}>
      <div className="cr-panel__tools">
        <button type="button" className="cr-panel__tool" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="close" size={14} /></button>
        <button type="button" className="cr-panel__tool" aria-label={`Open ${title} as the page`} title="Make it the page" onClick={() => setAsPage(true)}>
          <Icon name="expand" size={14} />
        </button>
      </div>
      <div className="cr-panel__body">{children}</div>
    </dialog>
  );
}

function PanelPage({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const route = useRoute();
  const on = route.parts[0] ?? '';
  useHotkey('escape', (e) => { e.preventDefault(); onClose(); });
  return (
    <section className="cr-panel cr-panel--page" aria-label={title}>
      <div className="cr-panel__body">{children}</div>
      <nav className="cr-panel__foot" aria-label="Create">
        <div className="cr-dock">
          {CREATE.map((tool) => (
            <button key={tool.panel} type="button" className={`cr-tool cr-panel__tab ${tool.panel === on ? 'is-on' : ''}`}
              aria-current={tool.panel === on ? 'page' : undefined} onClick={() => navigate(`/${tool.panel}`)}>
              <Icon name={tool.icon} size={14} /><span>{tool.label}</span>
            </button>
          ))}
        </div>
        <div className="cr-panel__ends">
          <button type="button" className="cr-tool" title="Back to the side" aria-label={`Show ${title} beside the page`} onClick={() => setAsPage(false)}>
            <Icon name="expand" size={14} />
          </button>
          <button type="button" className="cr-tool" title="Close (Esc)" aria-label="Close" onClick={onClose}><Icon name="close" size={14} /></button>
        </div>
      </nav>
    </section>
  );
}
