// ni-desktop-ui — the app: providers, the routes (the browser first: #/ is its start page, #/browse/<location> any
// other place; then the components' screens), the app's own dialogs (claim, publish, share, remix, sign a guestbook, a
// Cool Links page, an agent's request, add coins, back up, the keyboard shortcuts, About, Find), and the shortcuts that work
// everywhere: ⌘K and / for Find, ⌘↵ for the default button (the browser's own keys are the shell's). With no wallet
// yet the window still opens as the browser, name first (app/setup.ts); #/start is the setup assistant, for recovery
// words someone already has, or a wallet off the playground.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import type { Backend } from '../backend/types';
import { Activity as ActivityScreen } from '../screens/Activity';
import { Agents } from '../screens/Agents';
import { Browse } from '../screens/Browse';
import { CoolLinksDialog } from '../screens/Bookmarks';
import { RemixDialog } from '../screens/PageInfo';
import { Inscribe } from '../screens/Inscribe';
import { AboutDialog, AddCoinsDialog } from '../screens/AddCoins';
import { BackupDialog } from '../screens/Backup';
import { ShortcutsDialog } from '../screens/Help';
import { ClaimDialog } from '../screens/ClaimName';
import { Names } from '../screens/Names';
import { NewSite } from '../screens/NewSite';
import { PublishDialog } from '../screens/Publish';
import { RequestDialog } from '../screens/Request';
import { Settings as SettingsScreen } from '../screens/Settings';
import { SignDialog } from '../screens/Guestbook';
import { AddToRingDialog, NewRingDialog, RenameRingDialog } from '../screens/NewRing';
import { ShareDialog } from '../screens/Share';
import { SiteDetail } from '../screens/SiteDetail';
import { Sites } from '../screens/Sites';
import { Start } from '../screens/Start';
import { Wallet as WalletScreen } from '../screens/Wallet';
import { pressDefault } from '../ui/dialog';
import { useHotkey } from '../ui/hooks';
import { EmptyState, SkeletonLines, TooltipProvider } from '../ui/primitives';
import { type Prefs, PrefsContext } from '../ui/prefs';
import { ToastProvider } from '../ui/toast';
import { BackendProvider } from './backend';
import { routeLocation, START } from './browse';
import { useLiveUpdates, useSettings, useWallet } from './data';
import { type AppDialog, DialogsContext } from './dialogs';
import { CommandPalette } from './palette';
import { type Platform, PlatformProvider, WEB } from './platform';
import { ReviewProvider } from './review';
import { href, navigate, useRoute } from './router';
import { AppShell, Mark } from './shell';

export function App({ backend, platform = WEB }: { backend: Backend; platform?: Platform }) {
  const client = useMemo(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 } } }),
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
  const [findKey, setFindKey] = useState(0);
  const open = useCallback((d: AppDialog) => {
    if (d.kind === 'find') setFindKey((k) => k + 1);
    setDialog(d);
  }, []);
  const close = useCallback(() => setDialog(null), []);
  const dialogs = useMemo(() => ({ open, close, current: dialog }), [open, close, dialog]);
  const find = () => open({ kind: 'find' });

  useHotkey('mod+k', (e) => {
    e.preventDefault();
    if (dialog?.kind === 'find') close();
    else find();
  });
  // ⌘/ lists every key, as Help > Keyboard Shortcuts does
  useHotkey('mod+/', (e) => {
    e.preventDefault();
    open({ kind: 'shortcuts' });
  });
  useHotkey('/', (e) => {
    e.preventDefault();
    const field = document.querySelector<HTMLInputElement>('[data-page-search]');
    if (field) field.focus();
    else find();
  });
  // ⌘↵ outside a dialog: the default button of the box with the focus, else the first on the page. Screens with a
  // default of their own register later and win.
  useHotkey('mod+enter', (e) => {
    const main = document.getElementById('main');
    if (!main) return;
    const box = (document.activeElement as HTMLElement | null)?.closest('.panel, .box, form');
    if ((box && main.contains(box) && pressDefault(box)) || pressDefault(main)) e.preventDefault();
  });

  if (wallet.isPending) {
    return (
      <div className="splash" aria-busy="true" aria-label="Loading">
        <Mark />
        <SkeletonLines lines={2} />
      </div>
    );
  }
  if (route.parts[0] === 'start') return <Start />;

  return (
    <DialogsContext.Provider value={dialogs}>
      <AppShell onFind={find}>
        <Routes />
      </AppShell>
      <CommandPalette key={findKey} open={dialog?.kind === 'find'} onClose={close} initialQuery={dialog?.kind === 'find' ? dialog.query : ''} />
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
      {dialog?.kind === 'shortcuts' && <ShortcutsDialog onClose={close} />}
      {dialog?.kind === 'about' && <AboutDialog onClose={close} />}
    </DialogsContext.Provider>
  );
}

/** #/names/claim?name=…: the claim dialog over Names, for links and the Go menu. */
function ClaimRoute() {
  const { query } = useRoute();
  return (
    <>
      <Names selected={null} />
      <ClaimDialog name={query.get('name') ?? undefined} onClose={() => navigate('/names')} />
    </>
  );
}

function Routes() {
  const route = useRoute();
  const { parts, path } = route;
  const [a, b] = parts;
  switch (a) {
    case undefined:
    case 'browse':
      return <Browse location={routeLocation(route) || START} />;
    case 'names':
      return b === 'claim' ? <ClaimRoute /> : <Names selected={b ?? null} />;
    case 'sites':
      return b === 'new' ? <NewSite /> : b ? <SiteDetail id={b} /> : <Sites />;
    case 'inscribe':
      return <Inscribe />;
    case 'activity':
      return <ActivityScreen selected={b ?? null} />;
    case 'wallet':
      return <WalletScreen />;
    case 'agents':
      return <Agents />;
    case 'settings':
      return <SettingsScreen />;
    default:
      return (
        <EmptyState title="Nothing here" actions={<a className="btn btn--secondary" href={href('/')}>Go to the Start Page</a>}>
          There is no page at {`#${path}`}.
        </EmptyState>
      );
  }
}
