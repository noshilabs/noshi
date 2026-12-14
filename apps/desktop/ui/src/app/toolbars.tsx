// ni-desktop-ui — the toolbar under the menu bar, one per component, as Communicator gave each of its windows its own:
// big labeled buttons with the same icons as everywhere, and the throbber at the end, which moves while something
// loads or is on its way (a click goes to the start page, like Netscape's N). Every toolbar starts with the component
// bar (Browser, Names, Sites, Wallet, Agents) and ends with Find, so neither has to be discovered.
//
// The browser's: Back and Forward (hold either, or right-click, for the list), Reload (Shift: skip the cache), Home,
// Guide, Surf! (Shift: within this webring), the page's action (Edit This Page on yours, Claim This Name… on a free
// one, Sign Guestbook… on someone else's site), Share, Info and Stop. At phone width it keeps Back, Forward, Reload, Home, Surf! and Info, with small labels;
// Share and Stop move into Info. Names: Claim, Point, Transfer. Sites: New Site, Publish, Preview, History, Share.
// Wallet: Add Coins, Receive, Send, Coins, Lock. Agents: Approve, Decline, Allowances, Connect.

import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQueryClient } from '@tanstack/react-query';
import {
  type ButtonHTMLAttributes, forwardRef, type KeyboardEvent, type PointerEvent, useRef, useState,
} from 'react';
import type { Target } from '../backend/types';
import { bookmarkIcon } from '../lib/browsing';
import { cn } from '../ui/cn';
import { ActionIcon, type ActionName } from '../ui/icons/actions';
import { Throbber } from '../ui/icons/glyphs';
import { comboText } from '../ui/keys';
import { DropdownMenu, MenuItem, MenuLabel, MenuSeparator, MenuSub } from '../ui/primitives';
import { useBackend } from './backend';
import { usePage } from './bookmarks';
import { browseTo, START, useSurf } from './browse';
import {
  canPublish, qk, useGuestbook, useNames, usePublishTarget, useRequests, useSites, useStatus, useVisits, useWallet,
  useWebrings,
} from './data';
import { useDialogs } from './dialogs';
import { href, navigate, setQuery, useRoute } from './router';
import {
  backIndex, browserCommand, type Component, COMPONENTS, componentHref, componentOf, forwardIndex, goBack, goForward,
  goToPlace, isBrowsing, openComponent, toggleInfo,
  useHomePage, useInfoOpen, usePageStatus, usePlaces,
} from './session';
import { hintProps, useWorking } from './status';

export function Toolbar({ component, onFind }: { component: Component; onFind: () => void }) {
  const status = useStatus().data;
  const working = useWorking();
  const page = usePageStatus();
  const busy = working || (status?.inFlight ?? 0) > 0 || (component === 'browser' && !!page?.busy);
  const label = { browser: 'Browser', names: 'Names', sites: 'Sites', wallet: 'Wallet', agents: 'Agents' }[component];
  return (
    <div className={cn('toolbar', `toolbar--${component}`)}>
      <ComponentBar />
      <Sep />
      <div className="toolbar__nav" role="toolbar" tabIndex={-1} aria-label={`${label} toolbar`} onKeyDown={arrowKeys}>
        {component === 'browser' && <BrowserTools />}
        {component === 'names' && <NamesTools />}
        {component === 'sites' && <SitesTools />}
        {component === 'wallet' && <WalletTools />}
        {component === 'agents' && <AgentsTools />}
        <Sep wide />
        <TB action="find" label="Find" wide hint={`Find anything, or do anything (${comboText('mod+k')})`} aria-keyshortcuts="Meta+K Control+K" onClick={onFind} />
      </div>
      <a className="throbber" href={href('/')} aria-label={busy ? 'Working. Go to the start page' : 'Go to the start page'} {...hintProps('The start page')}>
        <Throbber busy={busy} size={58} />
      </a>
    </div>
  );
}

/** Communicator's component bar: the first group of every toolbar, or the labeled bar at the bottom of a phone. */
export function ComponentBar({ bottom = false }: { bottom?: boolean }) {
  const route = useRoute();
  const current = componentOf(route);
  const waiting = (useRequests().data ?? []).filter((r) => r.state === 'waiting').length;
  return (
    <nav className={cn('compbar', bottom && 'compbar--bottom')} aria-label="Components">
      {COMPONENTS.map((c) => (
        <a
          key={c.id}
          className={bottom ? 'compbar__item' : 'tb compbar__item'}
          href={componentHref(c.id)}
          aria-current={current === c.id ? 'page' : undefined}
          aria-keyshortcuts={c.key.replace('mod', 'Meta')}
          onClick={(e) => {
            e.preventDefault();
            openComponent(c.id);
          }}
          {...hintProps(`${c.label}: ${c.hint} (${comboText(c.key)})`)}
        >
          <ActionIcon name={c.icon} size={bottom ? 24 : 32} />
          <span className={bottom ? 'compbar__label' : 'tb__label'}>{c.label}</span>
          {c.id === 'agents' && waiting > 0 && <span className={bottom ? 'compbar__count' : 'tb__count'} aria-label={`${waiting} waiting`}>{waiting}</span>}
        </a>
      ))}
    </nav>
  );
}

/** ← and → move between the toolbar's buttons. */
function arrowKeys(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.tb:not(:disabled)')].filter((b) => b.getClientRects().length > 0);
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  e.preventDefault();
  all[(at + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.focus();
}

type TBProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  action: ActionName;
  label: string;
  hint: string;
  count?: number;
  /** Shown at desktop widths only. */
  wide?: boolean;
  /** A label longer than one word: the button grows to fit it. */
  text?: boolean;
};

/** A toolbar button: the action's icon at 32 px over its label; its hint shows in the status bar. */
const TB = forwardRef<HTMLButtonElement, TBProps>(function TB(
  { action, label, hint, count, wide, text, className, onPointerEnter, onPointerLeave, onFocus, onBlur, ...rest }, ref,
) {
  const h = hintProps(hint);
  return (
    <button
      ref={ref}
      type="button"
      className={cn('tb', wide && 'tb--wide', text && 'tb--text', className)}
      onPointerEnter={(e) => {
        h.onPointerEnter();
        onPointerEnter?.(e);
      }}
      onPointerLeave={(e) => {
        h.onPointerLeave();
        onPointerLeave?.(e);
      }}
      onFocus={(e) => {
        h.onFocus();
        onFocus?.(e);
      }}
      onBlur={(e) => {
        h.onBlur();
        onBlur?.(e);
      }}
      {...rest}
    >
      <ActionIcon name={action} size={32} />
      <span className="tb__label">{label}</span>
      {!!count && <span className="tb__count" aria-label={`${count} waiting`}>{count}</span>}
    </button>
  );
});

const Sep = ({ wide }: { wide?: boolean }) => <span className={cn('toolbar__sep', wide && 'tb--wide')} aria-hidden="true" />;

// ---------------------------------------------------------------- the browser

function BrowserTools() {
  const page = usePage();
  const dialogs = useDialogs();
  const info = useInfoOpen();
  const status = usePageStatus();
  const { surf, busy } = useSurf();
  const rings = useWebrings().data ?? [];
  const t = page.target;
  const here = t?.location ?? page.page;
  const home = useHomePage();
  return (
    <>
      <PlaceButton dir="back" />
      <PlaceButton dir="forward" />
      <TB
        action="reload" label="Reload" hint="Check for a newer version and load the page again (⌘R; with Shift, skip the cache)"
        aria-keyshortcuts="Meta+R Control+R" onClick={(e) => browserCommand(e.shiftKey ? 'reload-hard' : 'reload')}
      />
      <TB action="home" label="Home" hint={`${home ? `Your home page, ${home}` : 'The start page'} (⇧⌘H)`} aria-keyshortcuts="Meta+Shift+H Control+Shift+H" onClick={() => browseTo(home ?? START)} />
      <DropdownMenu
        label="Guide"
        trigger={<TB action="guide" label="Guide" hint="What's New!, What's Cool!, the webrings and Litecoin, live" wide aria-haspopup="menu" />}
      >
        <MenuItem action="guide" onSelect={() => browseTo('about:new')}>What's New!</MenuItem>
        <MenuItem action="guide" onSelect={() => browseTo('about:cool')}>What's Cool!</MenuItem>
        <MenuItem action="webring" onSelect={() => browseTo('about:rings')}>Webrings</MenuItem>
        <MenuSub label="Webrings" icon={<ActionIcon name="webring" />}>
          {rings.filter((r) => r.neighborhood).map((r) => (
            <MenuItem key={r.id} action="webring" hint={`${r.members.length} sites`} onSelect={() => browseTo(r.id)}>{r.title}</MenuItem>
          ))}
          {rings.length === 0 && <MenuLabel>Looking them up…</MenuLabel>}
        </MenuSub>
        <MenuSeparator />
        <MenuItem action="network" onSelect={() => browseTo('about:network')}>Litecoin, live</MenuItem>
      </DropdownMenu>
      <TB
        action="surf" label="Surprise Me" hint="Somewhere random you haven't been (with Shift: in this webring)" disabled={busy}
        onClick={(e) => void surf({ here, ...(e.shiftKey && t?.rings?.[0] ? { ring: t.rings[0] } : {}) })}
      />
      <Sep wide />
      {t?.editable && t.siteId && !page.draft && (
        <TB
          action="edit" label="Edit This Page" text wide hint="Open this page in Sites, where you make the next version"
          onClick={() => navigate(`/sites/${encodeURIComponent(t.siteId!)}`, { file: t.path && t.path !== 'index.html' ? t.path : null })}
        />
      )}
      {t?.kind === 'free' && t.name && (
        <TB action="claim" label="Claim This Name…" text wide hint="Nothing is spent until you confirm it" onClick={() => dialogs.open({ kind: 'claim', name: t.name })} />
      )}
      {t?.kind === 'site' && t.version && !t.yours && !page.draft && <SignTool target={t} />}
      <TB
        action="share" label="Share" wide disabled={!page.share} hint={page.share ? `Send ${page.share} to a friend` : 'Nothing to share here'}
        onClick={() => page.share && dialogs.open({ kind: 'share', name: page.share })}
      />
      <Sep wide />
      <TB
        action="info" label="Info" hint="Page Info: whose it is, its versions, where it came from (⌘I)" disabled={!page.location}
        aria-pressed={info && !!page.location} aria-keyshortcuts="Meta+I Control+I" onClick={toggleInfo}
      />
      <TB action="stop" label="Stop" wide hint="Stop loading (Esc)" disabled={!status?.busy} onClick={() => browserCommand('stop')} />
    </>
  );
}

/** Sign Guestbook…, on a site whose guestbook takes entries. */
function SignTool({ target: t }: { target: Target }) {
  const dialogs = useDialogs();
  const site = t.name ?? t.ids.root ?? null;
  const book = useGuestbook(site).data;
  if (!site || !book || book.rules.signers === 'nobody') return null;
  return (
    <TB
      action="guestbook" label="Sign Guestbook…" text wide hint={`Leave a message in ${t.name ?? 'this site'}'s guestbook`}
      onClick={() => dialogs.open({ kind: 'sign', site })}
    />
  );
}

/** Back or Forward: a click steps once; holding it (or a right-click, or ↓) lists the places to jump to. */
function PlaceButton({ dir }: { dir: 'back' | 'forward' }) {
  const p = usePlaces();
  const route = useRoute();
  const titles = useVisits(100).data;
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const browsing = isBrowsing(route);
  const i = dir === 'back' ? backIndex(p, browsing) : forwardIndex(p, browsing);
  const list = dir === 'back'
    ? p.entries.slice(0, i + 1).map((l, k) => ({ l, k })).reverse()
    : i < 0 ? [] : p.entries.slice(i).map((l, k) => ({ l, k: k + i }));
  const step = dir === 'back' ? goBack : goForward;
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const title = (l: string) => titles?.find((v) => v.location === l)?.title;
  return (
    <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
      <Menu.Trigger asChild>
        <TB
          action={dir} label={dir === 'back' ? 'Back' : 'Forward'} disabled={i < 0}
          hint={`${dir === 'back' ? 'Back' : 'Forward'} (${comboText(dir === 'back' ? 'mod+[' : 'mod+]')}): hold for the list`}
          aria-keyshortcuts={dir === 'back' ? 'Meta+[ Control+[' : 'Meta+] Control+]'}
          onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
            // the menu opens on a hold, not on the press
            e.preventDefault();
            held.current = false;
            stop();
            if (e.button === 0) {
              timer.current = setTimeout(() => {
                held.current = true;
                setOpen(true);
              }, 450);
            }
          }}
          onPointerUp={stop}
          onPointerLeave={stop}
          onClick={() => {
            if (held.current) held.current = false;
            else step();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              step();
            }
          }}
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu" align="start" sideOffset={2} collisionPadding={8}>
          {list.slice(0, 15).map(({ l, k }) => (
            <MenuItem key={k} action={bookmarkIcon(l)} hint={title(l) && title(l) !== l ? l : undefined} onSelect={() => goToPlace(k)}>
              {title(l) ?? (l === START ? 'Start Page' : l)}
            </MenuItem>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

// ---------------------------------------------------------------- the other components

function NamesTools() {
  const route = useRoute();
  const dialogs = useDialogs();
  const names = useNames().data ?? [];
  const [a, b] = route.parts;
  const selected = a === 'names' && b && b !== 'claim' ? names.find((n) => n.name === b) ?? null : null;
  const usable = !!selected && selected.state !== 'claiming';
  const pick = 'Pick one of your names in the list first';
  return (
    <>
      <TB action="claim" label="Claim" hint="Claim a name: your own, no yearly fee" onClick={() => dialogs.open({ kind: 'claim' })} />
      <TB action="point" label="Point" disabled={!usable} hint={usable ? `Point ${selected.name} at a site` : pick} onClick={() => setQuery({ do: 'point' })} />
      <TB action="transfer" label="Transfer" disabled={!usable} hint={usable ? `Give ${selected.name} to someone else` : pick} onClick={() => setQuery({ do: 'transfer' })} />
    </>
  );
}

function SitesTools() {
  const route = useRoute();
  const dialogs = useDialogs();
  const sites = useSites().data ?? [];
  const target = usePublishTarget();
  const [a, b] = route.parts;
  const onScreen = a === 'sites' && b && b !== 'new' ? sites.find((s) => s.id === b) ?? null : null;
  const site = onScreen ?? target ?? sites[0] ?? null;
  const preview = () => site && browseTo(site.name ?? site.root ?? 'about:draft', { query: { draft: site.id } });
  return (
    <>
      <TB action="new-site" label="New Site" hint="From a template, a folder or a blank page" onClick={() => navigate('/sites/new')} />
      <TB
        action="publish" label="Publish" disabled={!canPublish(target)}
        hint={target && canPublish(target) ? `Put the changes to ${target.title} live` : 'Nothing to publish: every site is up to date'}
        onClick={() => target && dialogs.open({ kind: 'publish', siteId: target.id })}
      />
      <TB action="browser" label="Preview" disabled={!site} hint={site ? `See your draft of ${site.title} in the browser, before you publish` : 'No site yet'} onClick={preview} />
      <TB
        action="history" label="History" disabled={!site} hint={site ? `The versions of ${site.title}` : 'No site yet'}
        onClick={() => site && navigate(`/sites/${encodeURIComponent(site.id)}`, { tab: 'history' })}
      />
      <TB
        action="share" label="Share" disabled={!site?.name} hint={site?.name ? `Send ${site.name} to a friend` : 'A site needs a name to share'}
        onClick={() => site?.name && dialogs.open({ kind: 'share', name: site.name })}
      />
    </>
  );
}

function WalletTools() {
  const dialogs = useDialogs();
  const wallet = useWallet().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const locked = !!wallet?.locked;
  return (
    <>
      <TB action="receive" label="Add Coins" hint="Receive LTC to your wallet" onClick={() => dialogs.open({ kind: 'coins' })} />
      <TB action="receive" label="Receive" hint="Your coin address and its QR code" onClick={() => navigate('/wallet', { tab: 'receive' })} />
      <TB action="send" label="Send" hint="Coins to someone else" onClick={() => navigate('/wallet', { tab: 'send' })} />
      <TB action="wallet" label="Coins" hint="Every coin this wallet holds: freeze, label and pick them" onClick={() => navigate('/wallet', { tab: 'coins' })} />
      {locked ? (
        <TB action="unlock" label="Unlock" hint="Unlock the wallet to spend" onClick={() => navigate('/wallet', { tab: 'security' })} />
      ) : (
        <TB
          action="lock" label="Lock" disabled={!wallet || wallet.hasPassphrase === false}
          hint={wallet?.hasPassphrase === false ? 'Pick a password first (Wallet, Security): a locked wallet opens only with one' : 'Lock the wallet: nothing can be spent until it is unlocked'}
          onClick={() => void backend.lock().then(() => qc.invalidateQueries({ queryKey: qk.wallet }))}
        />
      )}
    </>
  );
}

function AgentsTools() {
  const dialogs = useDialogs();
  const waiting = (useRequests().data ?? []).filter((r) => r.state === 'waiting');
  const first = waiting[0];
  const none = 'No requests waiting';
  return (
    <>
      <TB
        action="approve" label="Approve" count={waiting.length} disabled={!first} hint={first ? 'Review the request waiting, then approve it' : none}
        onClick={() => first && dialogs.open({ kind: 'request', id: first.id })}
      />
      <TB action="decline" label="Decline" disabled={!first} hint={first ? 'Review the request waiting, then decline it' : none} onClick={() => first && dialogs.open({ kind: 'request', id: first.id })} />
      <TB action="settings" label="Allowances" hint="What each agent may spend by itself" onClick={() => navigate('/agents', { tab: 'allowances' })} />
      <TB action="agents" label="Connect" hint="Connect Claude or another agent" onClick={() => navigate('/agents', { tab: 'setup' })} />
    </>
  );
}
