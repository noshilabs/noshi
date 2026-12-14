// ni-desktop-ui — the Go to bar and the personal toolbar. The bar: the Bookmarks button (the Bookmarks menu, as
// Netscape's quickfile), "Go to:" with where you are (a site's page, a version, a webring, a draft) and its list
// (recent places, then bookmarks, then your names), and the balance with Add coins. Typing completes from those
// places first, then from the index across the network; Enter always goes somewhere and never spends. The personal
// toolbar (View > Show Personal Toolbar) shows one bookmarks folder, or the Guide's pages until it has any.

import { type FormEvent, type KeyboardEvent, useId, useMemo, useState } from 'react';
import { TOOLBAR_FOLDER } from '../backend/types';
import { bookmarkIcon, completions } from '../lib/browsing';
import { formatLtcAbout } from '../lib/format';
import { Amount } from '../ui/amount';
import { cn } from '../ui/cn';
import { useDebounced } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { Glyph } from '../ui/icons/glyphs';
import { Button, DropdownMenu, MenuItem, MenuLabel, MenuSeparator } from '../ui/primitives';
import { BookmarkMenuItems } from './bookmarks';
import { browseHref, browseTo, routeLocation, START } from './browse';
import { useBookmarks, useNames, useNetworkSearch, useSites, useVisits, useWallet } from './data';
import { useDialogs } from './dialogs';
import { href, useRoute } from './router';
import { usePageStatus } from './session';
import { hintProps } from './status';

export function LocationBar({ inputRef, browsing }: { inputRef: React.RefObject<HTMLInputElement | null>; browsing: boolean }) {
  const route = useRoute();
  const wallet = useWallet().data;
  const sites = useSites().data;
  const dialogs = useDialogs();

  // What the bar shows: where you are, like a browser shows the page's address. The start page shows nothing, so
  // the field asks for a name.
  const [a, b] = route.parts;
  const here = routeLocation(route);
  const draft = route.query.get('draft');
  const shown = here !== null
    ? here === START ? '' : draft ? `${here} (draft)` : here
    : a === 'names' && b && b !== 'claim' ? b
      : a === 'sites' && b ? sites?.find((s) => s.id === b)?.name ?? '' : '';
  const settling = wallet?.balance.settling ?? 0;

  return (
    <div className={cn('locbar', browsing && 'locbar--browser')}>
      <DropdownMenu
        label="Bookmarks"
        trigger={
          <button type="button" className="btn locbar__marks" {...hintProps('Your bookmarks: add this page, follow a site, or go to one')}>
            <ActionIcon name="bookmark" />
            <span className="locbar__marks-label">Bookmarks</span>
            <Glyph name="down" />
          </button>
        }
      >
        <BookmarkMenuItems />
      </DropdownMenu>
      <GoTo inputRef={inputRef} shown={shown} />
      {wallet === null ? (
        <div className="locbar__coins locbar__coins--none">
          <span className="locbar__balance-label">No wallet yet:</span>
          <Button action="claim" onClick={() => dialogs.open({ kind: 'claim' })} {...hintProps('Your own name, no yearly fee: the app sets up a wallet when you claim one')}>Get Your Own Name…</Button>
        </div>
      ) : (
      <div className={cn('locbar__coins', settling > 0 && 'locbar__coins--settling')}>
        {/* a wallet of more than one account says whose balance it is: the account spends come from (Accounts.tsx) */}
        <span className="locbar__balance-label" aria-hidden="true">
          {wallet?.accounts && wallet.accounts.length > 1 ? `${wallet.accountName}:` : 'Balance:'}
        </span>
        <a
          className="locbar__balance"
          href={href('/wallet')}
          aria-label={`${wallet?.accounts && wallet.accounts.length > 1 ? `${wallet.accountName}'s balance` : 'Balance'}${settling > 0 ? `, ${formatLtcAbout(settling)} LTC of it settling` : ''}`}
          {...hintProps(settling > 0
            ? `${formatLtcAbout(settling)} LTC is change from your last spend, on its way back to you. It's yours and spendable now, and it confirms with the next block.`
            : 'Your spendable balance: open the wallet')}
        >
          {wallet ? <Amount lit={wallet.balance.spendable} /> : '…'}
          {settling > 0 && <span className="locbar__settling">({formatLtcAbout(settling)} of it settling)</span>}
        </a>
        <Button action="receive" onClick={() => dialogs.open({ kind: 'coins' })}>Add coins</Button>
      </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Go to, with completion

function GoTo({ inputRef, shown }: { inputRef: React.RefObject<HTMLInputElement | null>; shown: string }) {
  const id = useId();
  const listId = useId();
  const page = usePageStatus();
  const names = useNames().data;
  const marks = useBookmarks().data;
  const [text, setText] = useState(shown);
  const [was, setWas] = useState(shown);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  if (shown !== was) {
    setWas(shown);
    setText(shown);
  }
  const typed = text.trim();
  const editing = open && typed !== shown;
  const visits = useVisits(60).data;
  const asked = useDebounced(editing && typed.length >= 2 ? typed : '', 160);
  const hits = useNetworkSearch(asked || null).data;
  const list = useMemo(
    () => (editing ? completions(typed, { visits, marks, names, hits: asked === typed ? hits : undefined }) : []),
    [editing, typed, visits, marks, names, hits, asked],
  );
  const recent = (visits ?? []).filter((v, i, all) => all.findIndex((x) => x.location === v.location) === i).slice(0, 6);
  const toolbar = (marks ?? []).filter((m) => m.folder === TOOLBAR_FOLDER).slice(0, 6);

  const go = (location: string) => {
    setOpen(false);
    if (!location.trim()) return;
    browseTo(location.trim());
    inputRef.current?.blur();
  };
  // Go to always goes somewhere: a site, a free name's page, a webring, search results. It never spends.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    go(active >= 0 && list[active] ? list[active].location : typed);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!list.length) return;
      e.preventDefault();
      setOpen(true);
      setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % list.length : i <= 0 ? list.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      if (open && list.length) {
        e.preventDefault();
        setOpen(false);
      } else {
        setText(shown);
        inputRef.current?.blur();
      }
    }
  };

  return (
    <form className="locbar__go" aria-label="Go to a name" onSubmit={submit}>
      <label className="locbar__label" htmlFor={id}>Go to:</label>
      <div className="input locbar__field">
        {page?.busy ? <span className="spinner locbar__spin" aria-hidden="true" /> : <ActionIcon name="names" />}
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={list.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={onKey}
          onFocus={(e) => e.target.select()}
          onBlur={() => setOpen(false)}
          placeholder="Type a name, like bob.ltc, or words to search"
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          enterKeyHint="go"
        />
        <DropdownMenu
          label="Recent places, bookmarks and your names"
          align="end"
          trigger={
            <button type="button" className="locbar__drop" aria-label="Recent places, bookmarks and your names">
              <Glyph name="down" />
            </button>
          }
        >
          {recent.length > 0 && <MenuLabel>Recent places</MenuLabel>}
          {recent.map((v) => (
            <MenuItem key={`${v.location}:${v.at}`} action={bookmarkIcon(v.location)} hint={v.title !== v.location ? v.title : undefined} onSelect={() => go(v.location)}>
              {v.location === START ? 'Start Page' : v.location}
            </MenuItem>
          ))}
          {toolbar.length > 0 && <MenuSeparator />}
          {toolbar.length > 0 && <MenuLabel>Bookmarks</MenuLabel>}
          {toolbar.map((m) => (
            <MenuItem key={m.id} action="bookmark" hint={m.location} onSelect={() => go(m.location)}>{m.title}</MenuItem>
          ))}
          <MenuSeparator />
          <MenuLabel>Your names</MenuLabel>
          {(names ?? []).map((n) => (
            <MenuItem key={n.name} action="names" hint={n.state === 'registered' ? undefined : 'claiming'} onSelect={() => go(n.name)}>
              {n.name}
            </MenuItem>
          ))}
          {names?.length === 0 && <MenuLabel>None yet</MenuLabel>}
        </DropdownMenu>
      </div>
      {list.length > 0 && (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <div className="menu goto__list" id={listId} role="listbox" aria-label="Places that fit">
          {list.map((s, i) => (
            // the field keeps the focus: a press picks before the field's blur closes the list
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            <div role="option"
              key={s.location}
              id={`${listId}-${i}`}
              aria-selected={i === active}
              className={cn('menu__item goto__item', i === active && 'is-active')}
              onPointerDown={(e) => {
                e.preventDefault();
                go(s.location);
              }}
            >
              <ActionIcon name={s.icon} />
              <span className="goto__text">
                <span className="goto__title">{s.title}</span>
                {s.title !== s.location && <span className="goto__where">{s.location}</span>}
              </span>
              <span className="menu__hint goto__from">{s.from}</span>
            </div>
          ))}
        </div>
      )}
      <Button type="submit" className="locbar__submit">Go</Button>
    </form>
  );
}

// ---------------------------------------------------------------- the personal toolbar

const GUIDE: { location: string; title: string }[] = [
  { location: 'about:new', title: "What's New!" },
  { location: 'about:cool', title: "What's Cool!" },
  { location: 'about:rings', title: 'Webrings' },
  { location: 'about:network', title: 'Litecoin, live' },
];

export function PersonalToolbar() {
  const marks = useBookmarks().data;
  const folder = (marks ?? []).filter((m) => m.folder === TOOLBAR_FOLDER);
  const items = folder.length ? folder : GUIDE;
  return (
    <nav className="ptoolbar" aria-label="Personal toolbar">
      {items.map((m) => (
        <a key={m.location} className="ptoolbar__item" href={browseHref(m.location)} {...hintProps(m.location)}>
          <ActionIcon name={bookmarkIcon(m.location)} />
          <span>{m.title}</span>
        </a>
      ))}
    </nav>
  );
}
