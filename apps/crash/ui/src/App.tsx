// crash-ui — the app: the desktop interface's providers and dialogs, a new shell (shell.tsx) and new pages for the
// two things people do most, looking at a site (Viewport) and starting somewhere (Home). The components' screens
// (Names, Sites, Wallet, Agents, Preferences…) are the desktop interface's, shown in a panel until each has its new
// form.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { Backend } from '@ni/backend/types';
import { CoolLinksDialog } from '@ni/screens/Bookmarks';
import { RemixDialog } from '@ni/screens/PageInfo';
import { AddCoinsDialog } from '@ni/screens/AddCoins';
import { BackupDialog } from '@ni/screens/Backup';
import { type KeyGroups, ShortcutsDialog } from '@ni/screens/Help';
import { ClaimDialog } from '@ni/screens/ClaimName';
import { PublishDialog } from '@ni/screens/Publish';
import { RequestDialog } from '@ni/screens/Request';
import { SignDialog } from '@ni/screens/Guestbook';
import { AddToRingDialog, NewRingDialog, RenameRingDialog } from '@ni/screens/NewRing';
import { ShareDialog } from '@ni/screens/Share';
import { Start } from '@ni/screens/Start';
import { SkeletonLines, TooltipProvider } from '@ni/ui/primitives';
import { type Prefs, PrefsContext } from '@ni/ui/prefs';
import { ToastProvider } from '@ni/ui/toast';
import { BackendProvider } from '@ni/app/backend';
import { useLiveUpdates, useSettings, useWallet } from '@ni/app/data';
import { type AppDialog, DialogsContext, useDialogs } from '@ni/app/dialogs';
import { type Platform, PlatformProvider, WEB } from '@ni/app/platform';
import { ReviewProvider } from '@ni/app/review';
import { navigate, useRoute } from '@ni/app/router';
import { AboutDialog } from './about';
import { Panel, Shell } from './shell';
import { COLD } from './flags';
import { Viewport } from './viewport';
import { WebWelcomeDialog } from './webwelcome';

// The app's own screens are fetched when one is first opened. Showing the start page and looking at sites asks for
// none of them: 235 KB less script to begin with (tools/perf-bench.mjs), the site editor among it.
const ActivityScreen = lazy(() => import('@ni/screens/Activity').then((m) => ({ default: m.Activity })));
const Agents = lazy(() => import('@ni/screens/Agents').then((m) => ({ default: m.Agents })));
const Inscribe = lazy(() => import('@ni/screens/Inscribe').then((m) => ({ default: m.Inscribe })));
const Names = lazy(() => import('@ni/screens/Names').then((m) => ({ default: m.Names })));
const NewSite = lazy(() => import('@ni/screens/NewSite').then((m) => ({ default: m.NewSite })));
const SettingsScreen = lazy(() => import('@ni/screens/Settings').then((m) => ({ default: m.Settings })));
const SiteDetail = lazy(() => import('@ni/screens/SiteDetail').then((m) => ({ default: m.SiteDetail })));
const Sites = lazy(() => import('@ni/screens/Sites').then((m) => ({ default: m.Sites })));
const WalletScreen = lazy(() => import('@ni/screens/Wallet').then((m) => ({ default: m.Wallet })));
const TokenWallet = lazy(() => import('./tokenwallet').then((m) => ({ default: m.TokenWallet })));



/** The keys noshi answers to (shell.tsx's hotkeys, and the dialogs' own), for Help › Keyboard Shortcuts. */
const KEYS: KeyGroups = [
  {
    group: 'Browsing',
    keys: [
      ['mod+k', 'Go anywhere: names, sites, files and every command'], ['mod+l', 'The same, to type where to go'],
      ['mod+[', 'Back'], ['mod+]', 'Forward'], ['mod+r', 'Reload'], ['mod+shift+h', 'Start page'],
      ['mod+d', 'Bookmark this page'], ['mod+i', 'Page Info'], ['mod+u', 'View Source (a site)'],
    ],
  },
  {
    group: 'The window',
    keys: [
      ['ctrl+mod+f', 'Hide the bar: the page has the whole window'], ['mod+shift+a', 'Agents'], ['mod+,', 'Preferences'],
      ['mod+/', 'This list'],
    ],
  },
  {
    group: 'Dialogs and lists',
    keys: [
      ['mod+enter', 'Press the default button (the bold one)'], ['escape', 'Close a dialog, a menu or Page Info'],
      ['up', 'Up and down a list; Enter opens the row'],
    ],
  },
];

export function App({ backend, platform = WEB }: { backend: Backend; platform?: Platform }) {
  const client = useMemo(
    // measuring cold (flags.ts): what a page fetched is dropped as soon as nothing on screen uses it
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1, ...(COLD ? { gcTime: 0 } : {}) } } }),
    [],
  );
  return (
    <QueryClientProvider client={client}>
      <BackendProvider backend={backend}>
        <PlatformProvider platform={platform}>
          <TooltipProvider>
            <ToastProvider>
              <PrefsProvider>
                <ReviewProvider>
                  <Root />
                </ReviewProvider>
              </PrefsProvider>
            </ToastProvider>
          </TooltipProvider>
        </PlatformProvider>
      </BackendProvider>
    </QueryClientProvider>
  );
}

function PrefsProvider({ children }: { children: React.ReactNode }) {
  const settings = useSettings().data;
  const prefs = useMemo<Prefs>(
    () => ({ unit: settings?.appearance.unit ?? 'ltc', advanced: settings?.advanced ?? false }),
    [settings?.appearance.unit, settings?.advanced],
  );
  return <PrefsContext.Provider value={prefs}>{children}</PrefsContext.Provider>;
}

function Root() {
  useLiveUpdates();
  const wallet = useWallet();
  const route = useRoute();
  const [dialog, setDialog] = useState<AppDialog | null>(null);
  const open = useCallback((d: AppDialog) => setDialog(d), []);
  const close = useCallback(() => setDialog(null), []);
  const dialogs = useMemo(() => ({ open, close, current: dialog }), [open, close, dialog]);

  if (wallet.isPending) return <div className="cr-splash" aria-busy="true"><SkeletonLines lines={2} /></div>;
  if (route.parts[0] === 'start') return <Start />;

  return (
    <DialogsContext.Provider value={dialogs}>
      <Shell>
        <Viewport />
        {/* until a screen's code has come, the page it was opened from is what shows */}
        <Suspense fallback={null}><Screen /></Suspense>
      </Shell>
      {dialog?.kind === 'claim' && <ClaimDialog name={dialog.name} onClose={close} />}
      {dialog?.kind === 'publish' && <PublishDialog siteId={dialog.siteId} join={dialog.join} leave={dialog.leave} onClose={close} />}
      {dialog?.kind === 'remix' && <RemixDialog location={dialog.location} title={dialog.title} onClose={close} />}
      {dialog?.kind === 'links' && <CoolLinksDialog onClose={close} />}
      {dialog?.kind === 'share' && <ShareDialog name={dialog.name} onClose={close} />}
      {dialog?.kind === 'sign' && <SignDialog site={dialog.site} onClose={close} />}
      {dialog?.kind === 'ring' && <NewRingDialog onClose={close} />}
      {dialog?.kind === 'ring-rename' && <RenameRingDialog ring={dialog.ring} onClose={close} />}
      {dialog?.kind === 'ring-add' && <AddToRingDialog ring={dialog.ring} onClose={close} />}
      {dialog?.kind === 'request' && <RequestDialog id={dialog.id} onClose={close} />}
      {dialog?.kind === 'coins' && <AddCoinsDialog onClose={close} />}
      {dialog?.kind === 'backup' && <BackupDialog onClose={close} />}
      {dialog?.kind === 'shortcuts' && <ShortcutsDialog onClose={close} groups={KEYS} />}
      {dialog?.kind === 'about' && <AboutDialog onClose={close} />}
      <WebWelcomeDialog />
    </DialogsContext.Provider>
  );
}

/** A component's screen, over the page it was opened from: the page stays where it was underneath. */
function Screen() {
  const { parts } = useRoute();
  const [a, b] = parts;
  switch (a) {
    case 'names':
      return <Panel title="Names">{b === 'claim' && <ClaimRoute />}<Names selected={b === 'claim' ? null : b ?? null} /></Panel>;
    case 'sites':
      return <Panel title="Sites">{b === 'new' ? <NewSite /> : b ? <SiteDetail id={b} /> : <Sites />}</Panel>;
    case 'inscribe':
      return <Panel title="Inscribe"><Inscribe /></Panel>;
    case 'activity':
      return <Panel title="Activity"><ActivityScreen selected={b ?? null} /></Panel>;
    case 'wallet':
      return <Panel title="Wallet"><WalletScreen /></Panel>;
    case 'tokens':
      return <Panel title="Tokens"><TokenWallet /></Panel>;
    case 'agents':
      return <Panel title="Agents"><Agents /></Panel>;
    case 'settings':
      return <Panel title="Preferences"><SettingsScreen /></Panel>;
    default:
      return null;
  }
}

/** #/names/claim?name=…, where Start's last step and links send you: the claim dialog over Names, as the desktop's. */
function ClaimRoute() {
  const { query } = useRoute();
  const dialogs = useDialogs();
  const name = query.get('name') ?? undefined;
  useEffect(() => {
    navigate('/names', undefined, { replace: true });
    dialogs.open({ kind: 'claim', name });
  }, [dialogs, name]);
  return null;
}
