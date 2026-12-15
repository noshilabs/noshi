// crash-ui — the entry point: the same backends as the desktop interface (apps/desktop/ui/src/main.tsx), the Rust
// side in Tauri and the mock in a plain browser, under a new shell. The desktop interface's stylesheets come first,
// for the dialogs it lends (claim, publish, sign, an agent's request); crash.css is noshi's own.

import '@ni/ui/fonts.css';
import '@ni/ui/tokens.css';
import '@ni/ui/base.css';
import '@ni/ui/components.css';
import '@ni/app/app.css';
import '@ni/screens/screens.css';
import './lent-dark.css';
import './crash.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createInvokeBackend } from '@ni/backend/invoke';
import type { Backend } from '@ni/backend/types';
import { type PickedFolder, type Platform, WEB } from '@ni/app/platform';
import { setLook } from '@ni/app/theme';
import { App } from './App';
import { DEMO, OPEN, TOOL } from './flags';

/** How often, at most, the window tells the Rust side that the person is active. */
const ACTIVE_EVERY_MS = 60_000;

async function desktop(): Promise<{ backend: Backend; platform: Platform }> {
  const [{ invoke, convertFileSrc }, { listen }, { getCurrentWindow }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
    import('@tauri-apps/api/window'),
  ]);
  const win = getCurrentWindow();
  const backend = createInvokeBackend({ invoke, listen: (channel, handler) => listen(channel, (e) => handler(e.payload)) });
  // the wallet locks itself after Preferences' minutes with nobody at the window (desktop.rs, lock_if_idle): the
  // window says when someone is, as the desktop interface's does, so it doesn't lock under a person browsing
  let told = 0;
  const active = () => {
    const now = Date.now();
    if (now - told < ACTIVE_EVERY_MS) return;
    told = now;
    void invoke('touch');
  };
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) addEventListener(type, active, { capture: true, passive: true });
  return {
    backend,
    platform: {
      previewUrl: convertFileSrc('preview.html', 'nipreview'),
      pickFolder: () => invoke<PickedFolder | null>('pick_folder'),
      // noshi's window has no frame from the system (apps/crash/src-tauri): its buttons are the shell's, at the right
      systemTitleBar: false,
      windowControls: {
        minimize: () => void win.minimize(),
        toggleMaximize: () => void win.toggleMaximize(),
        close: () => void win.close(),
      },
      openWindow: (path) => invoke<void>('open_window', { path }),
      slim: true,
      tokens: true,
      nativeMenu: {
        set: (menus) => invoke<boolean>('set_menu', { menus }),
        listen: (chosen) => listen<string>('ni://menu', (e) => chosen(e.payload)),
      },
    },
  };
}

/**
 * Live web mode: runs the full noshi desktop interface inside a regular browser against live Litecoin/Bitcoin
 * mirrors, delegating all wallet state & transaction signing to the user's `window.noshi` browser extension.
 */
async function webLive(): Promise<{ backend: Backend; platform: Platform }> {
  const { createWebLiveBackend } = await import('@ni/backend/weblive');
  const env = import.meta.env as Record<string, string | undefined>;
  const backend = createWebLiveBackend({
    mirrorUrl: env.VITE_MIRROR_URL || '/ni-mirror',
    btcUrl: env.VITE_BTC_URL || '/ni-btc',
    coinsUrl: env.VITE_COINS_URL || '/ni-coins',
    marketUrl: env.VITE_MARKET_URL || '/ni-market',
    netviewUrl: env.VITE_NETVIEW_URL || '/ni-netview',
    siteOrigin: env.VITE_SITE_ORIGIN || undefined,
  });
  return { backend, platform: { ...WEB, slim: true, tokens: true, webLive: true } };
}

/**
 * The demo network, with noshi's neighborhoods in it. It is fetched only here: the mock and the demo sites' pictures
 * are megabytes, and the app on a real network never loads them.
 */
async function browser(): Promise<{ backend: Backend; platform: Platform }> {
  // Exclude demo payloads and keep a production build from ever selecting the mock backend.
  if (import.meta.env.VITE_WEB_LIVE === '1') throw new Error('The demo is unavailable on the live web app.');
  const [{ mockFromLocation }, { seedDemoscene }, { seedPeople }, { calmDemo }] = await Promise.all([
    import('@ni/backend/mock'), import('./demoscene/seed'), import('./demoscene/people'), import('./demo'),
  ]);
  const backend = mockFromLocation(location, { extend: (state) => { seedPeople(state, seedDemoscene(state)); calmDemo(state); } });
  (window as unknown as { __niMock: typeof backend }).__niMock = backend;
  return { backend, platform: { ...WEB, slim: true, tokens: true } };
}

// noshi has one look: the lent screens and dialogs in their flat finish with the line icons (nothing of the older
// looks: no colored icons, no title-bar boxes). The screens shown as pages are dark, as the shell is (lent-dark.css);
// the dialogs stay light, on the dark app
setLook('graphite');
// a tool opened in a window of its own starts at that tool; clean web paths (/files, /s/<who>, etc.) map to app routes
const CLEAN_WEB_PATHS: Record<string, string> = {
  '/files': '#/browse/about:files',
  '/rings': '#/browse/about:rings',
  '/mempool': '#/browse/about:network',
  '/network': '#/browse/about:network',
  '/market': '#/browse/about:market',
  '/names': '#/names',
  '/sites': '#/sites',
  '/inscribe': '#/inscribe',
  '/wallet': '#/wallet',
  '/tokens': '#/tokens',
  '/activity': '#/activity',
  '/agents': '#/agents',
  '/settings': '#/settings',
};
const cleanPath = location.pathname.replace(/\/+$/, '') || '/';
const sharedMatch = /^\/s\/([^/]+)$/.exec(cleanPath);
const mappedHash = CLEAN_WEB_PATHS[cleanPath] ?? (sharedMatch ? `#/browse/${sharedMatch[1]}` : null);
if (TOOL) location.hash = `#${TOOL}`;
else if (OPEN) location.hash = `#/browse/${OPEN}`;
else if (mappedHash && !location.hash) {
  history.replaceState(null, '', `/${mappedHash}`);
  // The router read the original hash during import. replaceState fires no hashchange.
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

const inApp = '__TAURI_INTERNALS__' in window;
const liveWeb = !inApp && (import.meta.env.VITE_WEB_LIVE === '1' || new URLSearchParams(location.search).get('live') === '1');
// the demo network in the app: the mock's data, in the app's own window and its own frame for sites
const { backend, platform } = !inApp
  ? (liveWeb ? await webLive() : await browser())
  : DEMO ? { backend: (await browser()).backend, platform: (await desktop()).platform } : await desktop();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App backend={backend} platform={platform} />
  </StrictMode>,
);
