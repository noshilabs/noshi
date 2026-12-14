// crash-ui — one box for everything (⌘K, ⌘L, or the address): go to a name or a place, search the network, a
// place you've been, a webring, sites and people the network has by name or title ("mina" finds Mina Sato and her
// kitchen), or something to do (claim a name nobody has, a new site, connect an agent). Arrows move, ↵ goes.
// It is a native modal <dialog> (the top layer, the page inert behind it, Esc closes) holding WAI-ARIA's combobox: the
// field keeps the focus and names the highlighted choice (aria-activedescendant), so a screen reader follows it.

import { useId, useMemo, useRef, useState } from 'react';
import { browseTo } from '@ni/app/browse';
import { useLookup, useNetworkSearch, useVisits, useWebrings } from '@ni/app/data';
import type { NetworkHit, Visit, Webring } from '@ni/backend/types';
import { useDialogs } from '@ni/app/dialogs';
import { navigate } from '@ni/app/router';
import { useDebounced } from '@ni/ui/hooks';
import { APP_ORIGIN, APP_PLACE } from './appframe';
import { Icon, type IconName } from './icons';
import { useModal } from './modal';

interface Row {
  key: string;
  icon: IconName;
  text: string;
  detail?: string;
  run: () => void;
}

/** The places you've been and the webrings the box offers, `most` of each, less what it offers already: a webring
 *  comes from the network's search ("Demoscene webring", at ring:437), from where you've been (the same, once you
 *  went there) and from the list of webrings (by its id), and is offered the first way it comes. A ring is known by
 *  its place, or by its title. */
export function unoffered<V extends Pick<Visit, 'location' | 'title'>, R extends Pick<Webring, 'id' | 'title'>>(
  hits: Pick<NetworkHit, 'location' | 'title'>[], visits: V[], rings: R[], most: { visits: number; rings: number },
): { visits: V[]; rings: R[] } {
  const places = new Set(hits.map((h) => h.location));
  const been = visits.filter((v) => !places.has(v.location) && Boolean(places.add(v.location))).slice(0, most.visits);
  const titles = new Set([...hits, ...been].map((x) => x.title));
  return { visits: been, rings: rings.filter((r) => !places.has(r.id) && !titles.has(`${r.title} webring`)).slice(0, most.rings) };
}

const looksLikePlace = (q: string) => /^[a-z0-9-]+\.[a-z0-9-]+(\/.*)?$/i.test(q) || /^[a-z]+:/i.test(q) || /^[0-9a-f]{64}i\d+$/i.test(q);

export function Omnibox({ initial, onClose }: { initial: string; onClose: () => void }) {
  const [q, setQ] = useState(initial);
  const [at, setAt] = useState(0);
  const visited = useVisits(30).data;
  const ringList = useWebrings().data;
  const box = useRef<HTMLDialogElement>(null);
  const listId = useId();
  useModal(box, onClose);
  const dialogs = useDialogs();
  const typed = q.trim();
  const lower = typed.toLowerCase();
  // what the network has for the words, and whether a name typed is free: asked once the typing pauses
  const settled = useDebounced(lower, 200);
  const hits = useNetworkSearch(settled.length >= 2 ? settled : null).data;
  const wanted = !lower || lower.includes(' ') ? null : lower.includes('.') ? lower : `${lower}.ltc`;
  const lookup = useLookup(wanted && settled === lower && lower.length >= 2 ? wanted : null).data;

  const rows = useMemo<Row[]>(() => {
    const visits = visited ?? [];
    const rings = ringList ?? [];
    const go = (location: string) => () => { browseTo(location); onClose(); };
    const out: Row[] = [];
    const found = typed ? (hits ?? []).filter((x) => x.kind !== 'free').slice(0, 5) : [];
    if (typed) {
      if (looksLikePlace(typed)) out.push({ key: 'go', icon: 'forward', text: typed, detail: 'Go there', run: go(typed) });
      for (const h of found) {
        out.push({ key: `n:${h.location}`, icon: h.kind === 'ring' ? 'ring' : h.kind === 'site' ? 'sites' : 'names', text: h.title, detail: h.detail, run: go(h.location) });
      }
      out.push({ key: 'search', icon: 'search', text: typed, detail: 'Search the network', run: go(typed) });
      // only a name nobody has is offered to claim
      if (wanted && lookup?.state === 'available') {
        out.push({ key: 'claim', icon: 'names', text: `Claim ${wanted}`, detail: 'Nobody has it yet',
          run: () => { onClose(); dialogs.open({ kind: 'claim', name: wanted }); } });
      }
    }
    const match = (s: string) => !lower || s.toLowerCase().includes(lower);
    const left = unoffered(found, visits.filter((v) => match(v.location) || match(v.title)), rings.filter((r) => match(r.title)),
      { visits: typed ? 4 : 5, rings: typed ? 3 : 4 });
    for (const v of left.visits) {
      out.push({ key: `v:${v.location}`, icon: 'reload', text: v.title, detail: v.location, run: go(v.location) });
    }
    for (const r of left.rings) {
      out.push({ key: `r:${r.id}`, icon: 'ring', text: r.title, detail: `Webring · ${r.members.length} sites`, run: go(r.id) });
    }
    const actions: Row[] = [
      { key: 'p:files', icon: 'files', text: 'Files', detail: 'Every file on the network', run: go('about:files') },
      ...(APP_ORIGIN ? [{ key: 'p:market', icon: 'market' as const, text: 'Market', detail: 'Names, collections and tokens for sale', run: go(APP_PLACE) }] : []),
      { key: 'a:claim', icon: 'names', text: 'Claim a name', run: () => { onClose(); dialogs.open({ kind: 'claim' }); } },
      { key: 'a:site', icon: 'plus', text: 'Make a new site', run: () => { onClose(); navigate('/sites/new'); } },
      { key: 'a:ring', icon: 'ring', text: 'Start a webring', run: () => { onClose(); dialogs.open({ kind: 'ring' }); } },
      { key: 'a:agents', icon: 'agent', text: 'Connect an agent', detail: 'Claude Code, Codex, Cursor or Claude Desktop, through MCP',
        run: () => { onClose(); navigate('/agents', { tab: 'setup' }); } },
      { key: 'a:wallet', icon: 'wallet', text: 'Wallet', run: () => { onClose(); navigate('/wallet'); } },
      { key: 'a:tokens', icon: 'wallet', text: 'Tokens', detail: 'Send and mint runes; deploy, mint and transfer LTC-20', run: () => { onClose(); navigate('/tokens'); } },
      { key: 'a:activity', icon: 'wallet', text: 'Activity', detail: 'What you paid, sent, claimed and published', run: () => { onClose(); navigate('/activity'); } },
      { key: 'p:help', icon: 'search', text: 'Help', detail: 'Where to start, and a glossary of the words', run: go('about:help') },
    ];
    out.push(...actions.filter((a) => match(a.text)));
    return out;
  }, [typed, lower, hits, wanted, lookup?.state, visited, ringList, dialogs, onClose]);

  const pick = Math.min(at, rows.length - 1);
  return (
    <dialog ref={box} className="cr-omnibox" aria-label="Go anywhere">
      <label className="cr-omnibox__field">
        <Icon name="search" />
        <input
          autoFocus
          value={q}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows[pick] ? `${listId}-${pick}` : undefined}
          aria-label="A name, a ring, words, or something to do"
          placeholder="A name, a ring, words, or something to do"
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(i + 1, rows.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); rows[pick]?.run(); }
          }}
        />
      </label>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div className="cr-omnibox__rows" id={listId} role="listbox" aria-label="Choices">
        {rows.map((r, i) => (
          // the field keeps the focus: a press chooses before it could move
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          <div key={r.key} id={`${listId}-${i}`} role="option" aria-selected={i === pick} className={i === pick ? 'is-on' : ''}
            onPointerMove={() => setAt(i)} onPointerDown={(e) => { e.preventDefault(); r.run(); }}>
            <Icon name={r.icon} size={16} />
            <span className="cr-omnibox__text">{r.text}</span>
            {r.detail && <span className="cr-omnibox__detail">{r.detail}</span>}
          </div>
        ))}
      </div>
    </dialog>
  );
}
