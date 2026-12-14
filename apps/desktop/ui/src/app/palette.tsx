// ni-desktop-ui — Find (⌘K, the toolbar's Find, or / where a page has no list): every action and every search in one
// window (cmdk). Typing a name goes there in the browser (a free one to its "nobody lives here" page, with Claim
// beside it); words find sites and webrings across the network; pasting an id, address or txid finds what it is in
// this wallet; commands cover every screen and the common actions, the same ones as the menus. Enter takes the top
// row unless the person picked another (the pointer moved onto it, or the arrow keys): a list that changes under a
// resting pointer never picks for it, and results that arrive above the highlighted row take the highlight.

import { useQueryClient } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BackendError, type NetworkHit, type SearchResult } from '../backend/types';
import { idKind, shortId } from '../lib/ids';
import { cleanName } from '../lib/names';
import { Dialog } from '../ui/dialog';
import { ActionIcon, type ActionName } from '../ui/icons/actions';
import { Button, Kbd } from '../ui/primitives';
import { useToast } from '../ui/toast';
import { useBackend } from './backend';
import { browseTo, useSurf } from './browse';
import { canPublish, qk, useLookup, useNames, usePublishTarget, useSettings, useStatus } from './data';
import { useDialogs } from './dialogs';
import { navigate } from './router';
import { LOOK_LABEL, LOOKS, setLook, useLook } from './theme';

interface Action {
  id: string;
  label: string;
  icon: ReactNode;
  keywords?: string[];
  hint?: string;
  run: () => void;
}

export function CommandPalette({ open, onClose, initialQuery = '' }: { open: boolean; onClose: () => void; initialQuery?: string }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const dialogs = useDialogs();
  const target = usePublishTarget();
  const { look } = useLook();
  const status = useStatus().data;
  const settings = useSettings().data;
  const [query, setQuery] = useState(initialQuery);
  // the row Enter takes: the top one, or the one the person picked (the pointer moved onto it, or the arrow keys)
  const [selected, setSelected] = useState('');
  const picked = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [network, setNetwork] = useState<NetworkHit[]>([]);
  const names = useNames().data ?? [];
  const { surf } = useSurf();
  const name = cleanName(query.trim().includes(' ') ? '' : query);
  const lookup = useLookup(open && name && query.trim().length >= 2 ? name : null).data;

  const close = () => {
    setQuery('');
    onClose();
  };

  useEffect(() => {
    const q = query.trim();
    if (!q) return undefined;
    let live = true;
    const t = setTimeout(() => {
      void backend.search({ query: q, limit: 12 }).then((r) => live && setResults(r)).catch(() => {});
      void backend.searchNetwork({ query: q, limit: 8 }).then((r) => live && setNetwork(r)).catch(() => live && setNetwork([]));
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, backend]);

  const go = (fn: () => void) => () => {
    close();
    fn();
  };
  // A row is picked by the pointer only when it moves: results arriving under a resting one don't move it
  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    const last = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (!last || (last.x === e.clientX && last.y === e.clientY)) return;
    const row = (e.target as Element).closest('[cmdk-item]');
    const value = row?.getAttribute('data-value');
    if (value && row?.getAttribute('aria-disabled') !== 'true') {
      picked.current = true;
      setSelected(value);
    }
  };

  // Until the person picks a row, the highlight stays on the top one, as results come in above it (cmdk orders the
  // rows in the page itself, so the list is watched)
  useEffect(() => {
    const el = list.current;
    if (!open || !el) return undefined;
    const top = () => {
      if (picked.current) return;
      const value = el.querySelector('[cmdk-item]:not([aria-disabled="true"])')?.getAttribute('data-value');
      if (value) setSelected((now) => (now === value ? now : value));
    };
    const watching = new MutationObserver(top);
    watching.observe(el, { childList: true, subtree: true });
    top();
    return () => watching.disconnect();
  }, [open]);

  // The name lookup above already covers a name typed in full, and the network's hits cover other people's names and
  // webrings (a webring of yours is among them, by its readable place)
  const shown = query.trim() ? results.filter((r) => !(r.kind === 'name' && (r.id === name || network.some((h) => h.location === r.id)))
    && !(r.kind === 'inscription' && network.some((h) => h.kind === 'ring' && r.detail.endsWith(h.location)))) : [];
  const web = query.trim() ? network.filter((h) => h.kind !== 'free' && h.location !== name) : [];
  const mine = (n: string) => names.some((x) => x.name === n);

  const other = LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length]!;
  const actions: Action[] = useMemo(() => [
    { id: 'surf', label: 'Surf to a random site', icon: <ActionIcon name="surf" />, keywords: ['random', 'browse', 'visit', 'explore'], run: () => void surf() },
    { id: 'whats-new', label: "What's New! on the network", icon: <ActionIcon name="guide" />, keywords: ['feed', 'news', 'browse', 'sites', 'following'], run: () => browseTo('about:new') },
    { id: 'whats-cool', label: "What's Cool!", icon: <ActionIcon name="guide" />, keywords: ['picks', 'best', 'browse', 'sites'], run: () => browseTo('about:cool') },
    { id: 'webrings', label: 'Webrings', icon: <ActionIcon name="webring" />, keywords: ['neighborhoods', 'rings', 'browse'], run: () => browseTo('about:rings') },
    { id: 'new-webring', label: 'New webring', icon: <ActionIcon name="webring" />, keywords: ['ring', 'create', 'start', 'neighborhood'], run: () => dialogs.open({ kind: 'ring' }) },
    { id: 'network', label: 'Litecoin, live', icon: <ActionIcon name="network" />, keywords: ['blocks', 'mempool', 'fees', 'node', 'mweb', 'chain', 'network'], run: () => browseTo('about:network') },
    { id: 'history', label: 'History', icon: <ActionIcon name="history" />, keywords: ['visited', 'places', 'back'], run: () => browseTo('about:history') },
    { id: 'bookmarks', label: 'Bookmarks', icon: <ActionIcon name="bookmark" />, keywords: ['favorites', 'follow', 'saved'], run: () => browseTo('about:bookmarks') },
    { id: 'claim', label: 'Claim a name', icon: <ActionIcon name="claim" />, keywords: ['register', 'name', 'new'], run: () => dialogs.open({ kind: 'claim' }) },
    ...(target && canPublish(target)
      ? [{ id: 'publish', label: `Publish ${target.title}`, icon: <ActionIcon name="publish" />, keywords: ['site', 'live', 'version'], run: () => dialogs.open({ kind: 'publish', siteId: target.id }) }]
      : []),
    { id: 'add-coins', label: 'Add coins', icon: <ActionIcon name="receive" />, keywords: ['fund', 'deposit', 'balance', 'qr'], run: () => dialogs.open({ kind: 'coins' }) },
    { id: 'new-site', label: 'New site', icon: <ActionIcon name="new-site" />, keywords: ['create', 'template', 'folder', 'blank'], run: () => navigate('/sites/new') },
    { id: 'inscribe', label: 'Inscribe text, files or names', icon: <ActionIcon name="inscribe" />, keywords: ['upload', 'batch', 'file', 'text', 'names', 'delegate'], run: () => navigate('/inscribe') },
    { id: 'send', label: 'Send LTC', icon: <ActionIcon name="send" />, keywords: ['pay', 'transfer'], run: () => navigate('/wallet', { tab: 'send' }) },
    { id: 'receive', label: 'Receive LTC', icon: <ActionIcon name="receive" />, keywords: ['address', 'qr', 'deposit'], run: () => navigate('/wallet', { tab: 'receive' }) },
    ...(status?.network === 'playground'
      ? [{
        id: 'faucet', label: 'Get play coins', icon: <ActionIcon name="receive" />, keywords: ['faucet', 'playground', 'free'],
        run: () => void backend.faucet().then(
          (r) => toast({ title: 'Play coins on the way', body: `${(r.amount / 1e8).toString()} LTC with the next block.`, tone: 'ok' }),
          (e: Error) => toast({ title: 'No play coins', body: e.message, tone: 'danger' }),
        ),
      }]
      : []),
    {
      id: 'lock', label: 'Lock wallet', icon: <ActionIcon name="lock" />, keywords: ['security'],
      run: () => void backend.lock().then(
        () => qc.invalidateQueries({ queryKey: qk.wallet }),
        (e: unknown) => toast({ title: "The wallet wasn't locked", body: BackendError.from(e).message, tone: 'danger', icon: 'lock' }),
      ),
    },
    {
      id: 'look', label: `Switch to the ${LOOK_LABEL[other]} look`, icon: <ActionIcon name="settings" />,
      keywords: ['appearance', 'theme', 'windows', 'mac', 'platinum', 'graphite', 'dark', 'light', 'classic'],
      run: () => setLook(other),
    },
    {
      id: 'advanced', label: settings?.advanced ? 'Turn Advanced off' : 'Turn Advanced on', icon: <ActionIcon name="settings" />, keywords: ['details', 'granular', 'expert'],
      run: () => void backend.updateSettings({ advanced: !settings?.advanced }),
    },
  ], [backend, dialogs, other, qc, settings?.advanced, status?.network, target, toast, surf]);

  const pages: Action[] = [
    { id: 'p-home', label: 'Start page', icon: <ActionIcon name="home" />, keywords: ['home', 'browser', 'start'], run: () => navigate('/') },
    { id: 'p-names', label: 'Names', icon: <ActionIcon name="names" />, run: () => navigate('/names') },
    { id: 'p-sites', label: 'Sites', icon: <ActionIcon name="sites" />, run: () => navigate('/sites') },
    { id: 'p-inscribe', label: 'Inscribe', icon: <ActionIcon name="inscribe" />, run: () => navigate('/inscribe') },
    { id: 'p-activity', label: 'Activity', icon: <ActionIcon name="activity" />, run: () => navigate('/activity') },
    { id: 'p-wallet', label: 'Wallet', icon: <ActionIcon name="wallet" />, keywords: ['coins', 'balance'], run: () => navigate('/wallet') },
    { id: 'p-coins', label: 'Coins', icon: <ActionIcon name="wallet" />, keywords: ['utxo', 'coin control', 'freeze'], run: () => navigate('/wallet', { tab: 'coins' }) },
    { id: 'p-agents', label: 'Agents', icon: <ActionIcon name="agents" />, keywords: ['mcp', 'claude', 'cursor', 'allowance'], run: () => navigate('/agents') },
    { id: 'p-settings', label: 'Preferences', icon: <ActionIcon name="settings" />, keywords: ['settings', 'network', 'fees', 'endpoints', 'home page', 'history'], run: () => navigate('/settings') },
    { id: 'p-help', label: 'Help: Getting Started', icon: <ActionIcon name="help" />, keywords: ['help', 'how', 'start', 'share', 'find', 'guide'], run: () => browseTo('about:help') },
    { id: 'p-keys', label: 'Keyboard Shortcuts', icon: <ActionIcon name="keyboard" />, keywords: ['keys', 'shortcuts', 'keyboard'], run: () => dialogs.open({ kind: 'shortcuts' }) },
    { id: 'p-backup', label: 'Back up the wallet', icon: <ActionIcon name="key" />, keywords: ['recovery', 'words', 'password', 'phrase', 'backup'], run: () => dialogs.open({ kind: 'backup' }) },
    // the developer pages, with Advanced on
    ...(settings?.advanced ? [
    ] : []),
  ];

  const kind = idKind(query.trim());
  const freeLast = !query.trim().includes('.') && lookup?.state === 'available' && web.length > 0;
  const nameGroup = name && lookup && (
    <Command.Group heading="Name">
      <Command.Item value={`go to ${name}`} keywords={[query]} onSelect={go(() => browseTo(name))}>
        <ActionIcon name={lookup.state === 'available' ? 'claim' : 'sites'} />
        <span className="palette__item-main">Go to {name}</span>
        <span className="palette__item-sub">
          {lookup.state === 'available' ? 'Nobody lives here yet'
            : lookup.state === 'yours' ? 'Yours'
              : lookup.state === 'claiming' ? 'Yours, on its way'
                : network.find((h) => h.location === name)?.title ?? (lookup.owner ? `Belongs to ${shortId(lookup.owner)}` : 'Taken')}
        </span>
      </Command.Item>
      {lookup.state === 'available' && (
        <Command.Item value={`claim ${name}`} keywords={[query]} onSelect={go(() => dialogs.open({ kind: 'claim', name }))}>
          <ActionIcon name="claim" />
          <span className="palette__item-main">Claim {name}…</span>
          <span className="palette__item-sub">Free</span>
        </Command.Item>
      )}
    </Command.Group>
  );
  const webGroup = web.length > 0 && (
    <Command.Group heading="On The New Internet">
      {web.map((h) => (
        <Command.Item key={`web:${h.location}`} value={`web ${h.title} ${h.location}`} keywords={[query]} onSelect={go(() => browseTo(h.location))}>
          <ActionIcon name={h.kind === 'ring' ? 'webring' : h.kind === 'site' ? 'sites' : 'names'} />
          <span className="palette__item-main">{h.title}</span>
          <span className="palette__item-sub">{h.detail}</span>
        </Command.Item>
      ))}
    </Command.Group>
  );

  return (
    <Dialog open={open} onClose={close} title={<>Find<span className="sr-only">: search and commands</span></>} variant="palette">
      <Command
        className="palette" label="Search and commands" loop disablePointerSelection value={selected} onValueChange={setSelected}
        onKeyDown={(e) => {
          if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) picked.current = true;
        }}
      >
        <div className="palette__row">
          <label className="palette__label" htmlFor="find-input">Find:</label>
          <div className="input">
            <Command.Input
              id="find-input" value={query} placeholder="A name, a site, an id, or a command" data-autofocus=""
              onValueChange={(q) => {
                picked.current = false;
                setQuery(q);
              }}
            />
          </div>
          <Button onClick={close}>Close</Button>
        </div>
        <Command.List ref={list} className="palette__list" onPointerMove={onPointer}>
          <Command.Empty>{kind === 'txid' ? 'No operation of this wallet has that transaction.' : 'Nothing matches.'}</Command.Empty>
          {/* words find sites first; a free name typed as a bare word comes last */}
          {freeLast ? <>{webGroup}{nameGroup}</> : <>{nameGroup}{webGroup}</>}
          {shown.length > 0 && (
            <Command.Group heading="Results">
              {shown.map((r) => (
                <Command.Item key={`${r.kind}:${r.id}`} value={`${r.kind} ${r.title} ${r.id}`} keywords={[query]} onSelect={go(() => openResult(r, mine))}>
                  {resultIcon(r.kind)}
                  <span className="palette__item-main">{r.title}</span>
                  <span className="palette__item-sub">{r.detail}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
          <Command.Group heading="Actions">
            {actions.map((a) => (
              <Command.Item key={a.id} value={a.label} keywords={a.keywords} onSelect={go(a.run)}>
                {a.icon}
                <span className="palette__item-main">{a.label}</span>
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Go to">
            {pages.map((a) => (
              <Command.Item key={a.id} value={`Go to ${a.label}`} keywords={a.keywords} onSelect={go(a.run)}>
                {a.icon}
                <span className="palette__item-main">{a.label}</span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
        <div className="palette__foot">
          <span><Kbd combo="up" /><Kbd combo="down" /> move</span>
          <span><Kbd combo="enter" /> open</span>
          <span><Kbd combo="escape" /> close</span>
          <span className="spacer" />
          <span><Kbd combo="/" /> searches the list on screen</span>
        </div>
      </Command>
    </Dialog>
  );
}

function openResult(r: SearchResult, mine: (name: string) => boolean): void {
  // your names open where you manage them; anyone else's in the browser
  if (r.kind === 'name') {
    if (mine(r.id)) navigate(`/names/${encodeURIComponent(r.id)}`);
    else browseTo(r.id);
  } else if (r.kind === 'site') navigate(`/sites/${encodeURIComponent(r.id)}`);
  else if (r.kind === 'operation') navigate(`/activity/${encodeURIComponent(r.id)}`);
  else if (r.kind === 'coin') navigate('/wallet', { tab: 'coins', q: r.id });
  else navigate('/wallet', { tab: 'inscriptions', q: r.id });
}

const RESULT_ACTION: Record<SearchResult['kind'], ActionName> = {
  name: 'names', site: 'sites', inscription: 'inscribe', operation: 'activity', coin: 'wallet', address: 'wallet', txid: 'activity',
};

const resultIcon = (k: SearchResult['kind']): ReactNode => <ActionIcon name={RESULT_ACTION[k]} />;
