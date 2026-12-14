// ni-desktop-ui — the menu bar: File, Edit, View, Go, Bookmarks, Window, Help, and the Wallet or Agents menu while
// that component is on screen (as Communicator's windows each added their own). Every item mirrors an action of Find
// (⌘K) or a place in the app. It works like the menu bars of the time: click a title to open its menu, slide across to
// the next one, ←/→ between menus, ↑/↓ and Enter inside, Esc to close. On the Mac look it sits at the very top with
// the mark and a clock, above the window's title bar.

import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { BackendError } from '../backend/types';
import { bookmarkIcon } from '../lib/browsing';
import { formatAmount } from '../lib/format';
import { planTitle } from '../lib/plan';
import { useNow } from '../ui/hooks';
import { ActionIcon, type ActionName, KIND_ACTION } from '../ui/icons/actions';
import { MarkIcon } from '../ui/icons/glyphs';
import { comboText } from '../ui/keys';
import { useToast } from '../ui/toast';
import { useBackend } from './backend';
import { BookmarkMenuItems, usePage } from './bookmarks';
import { canEdit, type EditCommand, editCommand } from './editing';
import { browseTo, routeLocation, START, useSurf } from './browse';
import { useDialogs } from './dialogs';
import {
  canPublish, qk, useAgents, useNames, usePublishTarget, useRequests, useSettings, useSites, useStatus, useTarget, useVisits,
  useWallet,
} from './data';
import { navigate, useRoute } from './router';
import {
  backIndex, browserCommand, COMPONENTS, componentOf, forwardIndex, goBack, goForward, goToPlace, isBrowsing,
  homePage, openComponent, setPersonalToolbar, toggleInfo, useInfoOpen, usePageStatus, usePersonalToolbar, usePlaces,
} from './session';
import { LOOK_CHOICES, LOOK_LABEL, LOOK_NOTE, type LookChoice, setLook, useLook } from './theme';
import { helpTo } from '../screens/Help';

function Item({
  children, action, hint, onSelect, disabled,
}: { children: ReactNode; action?: ActionName; hint?: string; onSelect: () => void; disabled?: boolean }) {
  return (
    <Menu.Item className="menu__item" onSelect={onSelect} disabled={disabled}>
      {action && <ActionIcon name={action} />}
      <span>{children}</span>
      {hint && <span className="menu__hint">{hint}</span>}
    </Menu.Item>
  );
}

const Sep = () => <Menu.Separator className="menu__sep" />;

const Tick = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 5l2.5 2.5L9 2" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
);
const Dot = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="2.5" fill="currentColor" /></svg>
);

function Sub({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Menu.Sub>
      <Menu.SubTrigger className="menu__item">
        <span>{label}</span>
        <span className="menu__hint" aria-hidden="true">▸</span>
      </Menu.SubTrigger>
      <Menu.Portal>
        <Menu.SubContent className="menu" sideOffset={-1} alignOffset={-3} collisionPadding={4}>{children}</Menu.SubContent>
      </Menu.Portal>
    </Menu.Sub>
  );
}

function Radio({ value, children }: { value: string; children: ReactNode }) {
  return (
    <Menu.RadioItem className="menu__item" value={value}>
      <Menu.ItemIndicator className="menu__check"><Dot /></Menu.ItemIndicator>
      <span>{children}</span>
    </Menu.RadioItem>
  );
}

type MenuName = 'File' | 'Edit' | 'View' | 'Go' | 'Wallet' | 'Agents' | 'Bookmarks' | 'Window' | 'Help';

export function MenuBar({ onFind, onGoTo }: { onFind: () => void; onGoTo: () => void }) {
  const [open, setOpen] = useState<MenuName | null>(null);
  const triggers = useRef<Partial<Record<MenuName, HTMLButtonElement | null>>>({});
  const switching = useRef(false);
  const now = useNow(15_000);
  // the component on screen adds its own menu
  const component = componentOf(useRoute());
  const own: MenuName[] = component === 'wallet' ? ['Wallet'] : component === 'agents' ? ['Agents'] : [];
  const MENUS: MenuName[] = ['File', 'Edit', 'View', 'Go', ...own, 'Bookmarks', 'Window', 'Help'];

  const at = (name: MenuName, step: number): MenuName => MENUS[(MENUS.indexOf(name) + step + MENUS.length) % MENUS.length]!;
  const switchTo = (name: MenuName) => {
    switching.current = true;
    setOpen(name);
    setTimeout(() => {
      switching.current = false;
    }, 0);
  };

  const onTriggerKey = (name: MenuName) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = at(name, e.key === 'ArrowRight' ? 1 : -1);
    if (open) switchTo(next);
    else triggers.current[next]?.focus();
  };

  const onContentKey = (name: MenuName) => (e: KeyboardEvent<HTMLDivElement>) => {
    // Only this menu's own items: a submenu's keys reach here through React's tree, not the DOM's
    if (!e.currentTarget.contains(e.target as Node)) return;
    const onSubTrigger = (e.target as HTMLElement).getAttribute('aria-haspopup') === 'menu';
    if (e.key === 'ArrowRight' && !onSubTrigger) {
      e.preventDefault();
      switchTo(at(name, 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      switchTo(at(name, -1));
    }
  };

  const items: Record<MenuName, ReactNode> = {
    File: <FileMenu />,
    Edit: <EditMenu onFind={onFind} />,
    View: <ViewMenu />,
    Go: <GoMenu onGoTo={onGoTo} />,
    Wallet: <WalletMenu />,
    Agents: <AgentsMenu />,
    Bookmarks: <BookmarkMenuItems />,
    Window: <WindowMenu />,
    Help: <HelpMenu />,
  };

  return (
    <div className="menubar" role="menubar" aria-label="Menu bar" data-tauri-drag-region>
      <span className="menubar__mark" aria-hidden="true"><MarkIcon size={16} /></span>
      {MENUS.map((name) => (
        <Menu.Root key={name} modal={false} open={open === name} onOpenChange={(o) => setOpen((cur) => (o ? name : cur === name ? null : cur))}>
          <Menu.Trigger asChild>
            <button
              type="button"
              role="menuitem"
              className="menubar__item"
              ref={(el) => {
                triggers.current[name] = el;
              }}
              onPointerEnter={() => {
                if (open && open !== name) switchTo(name);
              }}
              onKeyDown={onTriggerKey(name)}
            >
              {name}
            </button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              className="menu menubar__menu"
              align="start"
              sideOffset={1}
              collisionPadding={4}
              loop
              onKeyDown={onContentKey(name)}
              onCloseAutoFocus={(e) => {
                if (switching.current || keepFocus.current) e.preventDefault();
                keepFocus.current = false;
              }}
            >
              {items[name]}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      ))}
      <span className="menubar__clock" aria-hidden="true">
        {new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- the menus

/** The name Share… sends: the site on screen, else this wallet's own site. */
function useShareName(): string | null {
  const route = useRoute();
  const page = useTarget(routeLocation(route)).data;
  const sites = useSites().data;
  const names = useNames().data;
  const [a, b] = route.parts;
  if (a === 'browse') return page?.name && page.kind !== 'free' ? page.name : null;
  if (a === 'sites' && b) return sites?.find((x) => x.id === b)?.name ?? null;
  if (a === 'names' && b && b !== 'claim') return b;
  return names?.find((n) => n.state === 'registered' && n.site)?.name ?? null;
}

function FileMenu() {
  const dialogs = useDialogs();
  const target = usePublishTarget();
  const wallet = useWallet().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const share = useShareName();
  return (
    <>
      <Item action="new-site" onSelect={() => navigate('/sites/new')}>New Site…</Item>
      <Item action="claim" onSelect={() => dialogs.open({ kind: 'claim' })}>Claim a Name…</Item>
      <Item action="inscribe" onSelect={() => navigate('/inscribe')}>Inscribe…</Item>
      <Sep />
      <Item action="publish" onSelect={() => target && dialogs.open({ kind: 'publish', siteId: target.id })} disabled={!canPublish(target)}>
        {target ? `Publish ${target.title}…` : 'Publish…'}
      </Item>
      <Item action="share" onSelect={() => share && dialogs.open({ kind: 'share', name: share })} disabled={!share}>
        {share ? `Share ${share}…` : 'Share…'}
      </Item>
      <Sep />
      <Item action="lock" onSelect={() => void backend.lock().then(() => qc.invalidateQueries({ queryKey: qk.wallet }))} disabled={!wallet || wallet.locked || wallet.hasPassphrase === false}>
        Lock Wallet
      </Item>
    </>
  );
}

/** Undo, Redo, Cut, Copy, Paste and Select All act where the person was working (app/editing.ts). */
function EditMenu({ onFind }: { onFind: () => void }) {
  return (
    <>
      <Item action="undo" hint={comboText('mod+z')} disabled={!canEdit('undo')} onSelect={edit('undo')}>Undo</Item>
      <Item action="redo" hint={comboText('mod+shift+z')} disabled={!canEdit('redo')} onSelect={edit('redo')}>Redo</Item>
      <Sep />
      <Item action="cut" hint={comboText('mod+x')} onSelect={edit('cut')}>Cut</Item>
      <Item action="copy" hint={comboText('mod+c')} onSelect={edit('copy')}>Copy</Item>
      <Item action="paste" hint={comboText('mod+v')} onSelect={edit('paste')}>Paste</Item>
      <Item hint={comboText('mod+a')} onSelect={edit('selectAll')}>Select All</Item>
      <Sep />
      <Item action="find" onSelect={onFind} hint={comboText('mod+k')}>Find…</Item>
      <Sep />
      <Item action="settings" onSelect={() => navigate('/settings')}>Preferences…</Item>
    </>
  );
}

/** An Edit command leaves the focus where it put it: the menu doesn't take it back to its title. */
const keepFocus = { current: false };

const edit = (c: EditCommand) => () => {
  keepFocus.current = true;
  void editCommand(c);
};

function ViewMenu() {
  const { choice } = useLook();
  const settings = useSettings().data;
  const backend = useBackend();
  const personal = usePersonalToolbar();
  const info = useInfoOpen();
  const page = usePage();
  const loading = !!usePageStatus()?.busy;
  const browsing = componentOf(useRoute()) === 'browser';
  return (
    <>
      <Sub label="Appearance">
        <Menu.RadioGroup value={choice} onValueChange={(v) => setLook(v as LookChoice)}>
          {LOOK_CHOICES.map((c) => (
            <Radio key={c} value={c}>{c === 'auto' ? 'Automatic' : `${LOOK_LABEL[c]} (${LOOK_NOTE[c]})`}</Radio>
          ))}
        </Menu.RadioGroup>
      </Sub>
      <Sub label="Amounts">
        <Menu.RadioGroup value={settings?.appearance.unit ?? 'ltc'} onValueChange={(v) => void backend.updateSettings({ appearance: { unit: v as 'ltc' | 'lit' } })}>
          <Radio value="ltc">In LTC</Radio>
          <Radio value="lit">In Litoshis</Radio>
        </Menu.RadioGroup>
      </Sub>
      <Menu.CheckboxItem className="menu__item" checked={!!settings?.advanced} onCheckedChange={(v) => void backend.updateSettings({ advanced: v })}>
        <Menu.ItemIndicator className="menu__check"><Tick /></Menu.ItemIndicator>
        <span>Show Details Everywhere</span>
      </Menu.CheckboxItem>
      <Menu.CheckboxItem className="menu__item" checked={personal} onCheckedChange={(v) => setPersonalToolbar(v)}>
        <Menu.ItemIndicator className="menu__check"><Tick /></Menu.ItemIndicator>
        <span>Show Personal Toolbar</span>
      </Menu.CheckboxItem>
      <Sep />
      <Item action="info" hint={comboText('mod+i')} disabled={!browsing} onSelect={toggleInfo}>{info ? 'Hide Page Info' : 'Page Info'}</Item>
      <Item action="source" hint={comboText('mod+u')} disabled={!browsing || !page.target?.tree} onSelect={() => page.target && browseTo(`view-source:${page.target.location}`)}>
        Page Source
      </Item>
      <Item action="reload" hint={comboText('mod+r')} disabled={!browsing} onSelect={() => browserCommand('reload')}>Reload</Item>
      <Item action="stop" hint="Esc" disabled={!browsing || !loading} onSelect={() => browserCommand('stop')}>Stop Loading</Item>
    </>
  );
}

function GoMenu({ onGoTo }: { onGoTo: () => void }) {
  const route = useRoute();
  const { surf } = useSurf();
  const places = usePlaces();
  const titles = useVisits(100).data;
  const browsing = isBrowsing(route);
  // the last ten places of this window, newest first, by their titles; the one on screen says so
  const recent = places.entries.map((l, i) => ({ l, i })).slice(-10).reverse();
  const title = (l: string) => (l === START ? 'Start Page' : titles?.find((v) => v.location === l)?.title ?? l);
  return (
    <>
      <Item action="back" hint={comboText('mod+[')} disabled={backIndex(places, browsing) < 0} onSelect={goBack}>Back</Item>
      <Item action="forward" hint={comboText('mod+]')} disabled={forwardIndex(places, browsing) < 0} onSelect={goForward}>Forward</Item>
      <Item action="home" hint={comboText('mod+shift+h')} onSelect={() => browseTo(homePage() ?? START)}>Home</Item>
      <Sep />
      <Item action="surf" onSelect={() => void surf({ here: routeLocation(route) })}>Surprise Me</Item>
      <Item action="guide" onSelect={() => browseTo('about:new')}>What's New!</Item>
      <Item action="guide" onSelect={() => browseTo('about:cool')}>What's Cool!</Item>
      <Item action="webring" onSelect={() => browseTo('about:rings')}>Webrings</Item>
      <Item action="network" onSelect={() => browseTo('about:network')}>Litecoin, live</Item>
      <Sep />
      <Item action="history" hint={comboText('mod+y')} onSelect={() => browseTo('about:history')}>History</Item>
      {recent.map(({ l, i }) => (
        <Item key={i} action={bookmarkIcon(l)} hint={i === places.index && browsing ? 'here' : undefined} onSelect={() => goToPlace(i)}>
          {title(l)}
        </Item>
      ))}
      <Sep />
      <Item action="find" hint={comboText('mod+l')} onSelect={onGoTo}>Go to a Name…</Item>
    </>
  );
}

/** Window: the components (⌘1 to ⌘5), then the places each holds. */
function WindowMenu() {
  return (
    <>
      {COMPONENTS.map((c) => (
        <Item key={c.id} action={c.icon} hint={comboText(c.key)} onSelect={() => openComponent(c.id)}>
          {c.label}
        </Item>
      ))}
      <Sep />
      <Item action="history" hint={comboText('mod+y')} onSelect={() => browseTo('about:history')}>History</Item>
      <Item action="bookmark" onSelect={() => browseTo('about:bookmarks')}>Bookmarks</Item>
      <Item action="activity" onSelect={() => navigate('/activity')}>Activity</Item>
      <Item action="network" onSelect={() => browseTo('about:network')}>Litecoin, live</Item>
    </>
  );
}

function WalletMenu() {
  const dialogs = useDialogs();
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const status = useStatus().data;
  const wallet = useWallet().data;
  return (
    <>
      <Item action="receive" onSelect={() => dialogs.open({ kind: 'coins' })}>Add Coins…</Item>
      {status?.network === 'playground' && (
        <Item
          action="receive"
          onSelect={() => void backend.faucet().then(
            (r) => {
              toast({ title: 'Play coins on the way', body: `${formatAmount(r.amount)} arrive with the next block.`, tone: 'ok' });
              void qc.invalidateQueries({ queryKey: qk.wallet });
            },
            (e: unknown) => toast({ title: 'No play coins', body: BackendError.from(e).message, tone: 'danger' }),
          )}
        >
          Get Play Coins
        </Item>
      )}
      <Item
        action="receive"
        hint="to receive LTC"
        disabled={!wallet}
        onSelect={() => {
          if (!wallet) return;
          void navigator.clipboard?.writeText(wallet.receiveAddress).then(
            () => toast({
              title: 'Coin address copied',
              body: 'Send LTC to it to add coins to this wallet. It is for coins only: to send someone your site, use Share.',
              tone: 'ok', icon: 'receive',
            }),
            () => toast({ title: "The coin address couldn't be copied", tone: 'danger' }),
          );
        }}
      >
        Copy Coin Address
      </Item>
      <Sep />
      <Item action="receive" onSelect={() => navigate('/wallet', { tab: 'receive' })}>Receive</Item>
      <Item action="send" onSelect={() => navigate('/wallet', { tab: 'send' })}>Send…</Item>
      <Item action="wallet" onSelect={() => navigate('/wallet', { tab: 'coins' })}>Coins</Item>
      <Item action="lock" onSelect={() => navigate('/wallet', { tab: 'security' })}>Security</Item>
      <Item action="key" disabled={!wallet || (wallet.backedUp && wallet.hasPassphrase !== false)} onSelect={() => dialogs.open({ kind: 'backup' })}>Back Up Wallet…</Item>
      <Sep />
      <Item action="lock" onSelect={() => void backend.lock().then(() => qc.invalidateQueries({ queryKey: qk.wallet }))} disabled={!wallet || wallet.locked || wallet.hasPassphrase === false}>
        Lock Wallet
      </Item>
    </>
  );
}

function AgentsMenu() {
  const dialogs = useDialogs();
  const requests = useRequests().data ?? [];
  const agents = useAgents().data ?? [];
  const waiting = requests.filter((r) => r.state === 'waiting');
  return (
    <>
      {waiting.map((r) => (
        <Item key={r.id} action={KIND_ACTION[r.plan.kind]} onSelect={() => dialogs.open({ kind: 'request', id: r.id })}>
          {`${agents.find((a) => a.id === r.agentId)?.name ?? 'An agent'}: ${planTitle(r.plan)}…`}
        </Item>
      ))}
      {waiting.length === 0 && <Item disabled onSelect={() => {}}>No Requests Waiting</Item>}
      <Sep />
      <Item action="agents" onSelect={() => navigate('/agents', { tab: 'connected' })}>Connected Agents</Item>
      <Item action="approve" onSelect={() => navigate('/agents', { tab: 'allowances' })}>Allowances</Item>
      <Item action="activity" onSelect={() => navigate('/agents', { tab: 'audit' })}>Audit Log</Item>
      <Sep />
      <Item action="agents" onSelect={() => navigate('/agents', { tab: 'setup' })}>Connect an Agent…</Item>
    </>
  );
}

/** Help: the topics of about:help, the keys, and About. The developer pages only with Advanced on. */
function HelpMenu() {
  const dialogs = useDialogs();
  const settings = useSettings().data;
  return (
    <>
      <Item action="help" onSelect={() => helpTo('start')}>Getting Started</Item>
      <Item action="share" onSelect={() => helpTo('share')}>How Do I Share My Site?</Item>
      <Item action="surf" onSelect={() => helpTo('find')}>How Do I Find Sites?</Item>
      <Sep />
      <Item action="keyboard" hint={comboText('mod+/')} onSelect={() => dialogs.open({ kind: 'shortcuts' })}>Keyboard Shortcuts</Item>
      {settings?.advanced && (
        <>
          <Sep />
          <Item action="new" onSelect={() => navigate('/icons')}>Icon Gallery</Item>
          <Item action="settings" onSelect={() => navigate('/design')}>Design System</Item>
        </>
      )}
      <Sep />
      <Item onSelect={() => dialogs.open({ kind: 'about' })}>About The New Internet</Item>
    </>
  );
}
