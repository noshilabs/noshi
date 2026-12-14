// ni-desktop-ui — the browser's own lists, which stay on this computer (per network) and never go on-chain. History
// (⌘Y, about:history): the places visited, by day, with Clear History. Bookmarks (Edit Bookmarks…, about:bookmarks):
// rename, file into folders (the Personal Toolbar folder is the bar under Go to), follow or stop following, remove.
// And Make a Cool Links Page: your bookmarks written into a site of yours as links.html, like a 1997 hotlist.

import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useMemo, useState } from 'react';
import { BackendError, type Bookmark, TOOLBAR_FOLDER, type Visit } from '../backend/types';
import { formatClock, plural } from '../lib/format';
import { parseLocation } from '../lib/location';
import { useBackend } from '../app/backend';
import { bookmarkFolders, bookmarkIcon, coolLinksPage, gatewayLink } from '../lib/browsing';
import { browseHref } from '../app/browse';
import { qk, useBookmarks, useSiteFiles, useSites, useVisits } from '../app/data';
import { navigate } from '../app/router';
import { Dialog } from '../ui/dialog';
import { useNow } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { Glyph } from '../ui/icons/glyphs';
import { Button, Callout, Field, IconButton, Select, SkeletonLines, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';
import { SearchField } from './common';

// ---------------------------------------------------------------- history

const startOfDay = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();

/** "Today", "Yesterday", "Thursday, October 29". */
function dayLabel(iso: string, now: number): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

export function HistoryPage() {
  const visits = useVisits(500).data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState(false);
  const now = useNow(60_000);
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const out: { label: string; visits: Visit[] }[] = [];
    for (const v of visits ?? []) {
      if (t && !v.location.toLowerCase().includes(t) && !v.title.toLowerCase().includes(t)) continue;
      const label = dayLabel(v.at, now);
      const g = out.at(-1)?.label === label ? out.at(-1)! : (out.push({ label, visits: [] }), out.at(-1)!);
      g.visits.push(v);
    }
    return out;
  }, [visits, q, now]);
  const clear = async () => {
    try {
      await backend.clearHistory();
      void qc.invalidateQueries({ queryKey: qk.visits });
      toast({ title: 'History cleared', body: 'Your bookmarks stay.', icon: 'history' });
    } catch (e) {
      toast({ title: "History couldn't be cleared", body: BackendError.from(e).message, tone: 'danger' });
    }
    setAsking(false);
  };
  return (
    <div className="browse__doc guide">
      <h1 className="browse__h1"><ActionIcon name="history" size={32} /> History</h1>
      <p>The places you've visited, on this computer only: they never go on-chain.</p>
      <div className="guide__tools">
        <SearchField value={q} onChange={setQ} placeholder="Find in history" label="Find in history" />
        <Button action="history" disabled={!visits?.length} onClick={() => setAsking(true)}>Clear History…</Button>
      </div>
      {!visits ? <SkeletonLines lines={8} /> : groups.length === 0 ? (
        <p className="is-muted">{q ? `Nothing you've visited matches “${q}”.` : "Nothing yet: the places you visit show here."}</p>
      ) : groups.map((g) => (
        <section key={g.label} className="browse__list" aria-label={g.label}>
          <h2 className="browse__h2">{g.label}</h2>
          <ul className="hits">
            {g.visits.map((v, i) => (
              <li key={`${v.location}:${v.at}:${i}`} className="hits__row">
                <ActionIcon name={bookmarkIcon(v.location)} />
                <span className="hits__main">
                  <a href={browseHref(v.location)}>{v.title}</a>
                  <span className="hits__detail">{v.location} · {formatClock(v.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Clear History"
        titleIcon="history"
        icon={<ActionIcon name="history" size={32} />}
        description={<><h3>Forget the places you've visited?</h3><p>Only this computer's list is cleared. Your bookmarks stay, and so does everything on-chain.</p></>}
        footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button variant="danger" onClick={() => void clear()}>Clear History</Button></>}
      >
        <span />
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- bookmarks

export function BookmarksPage() {
  const marks = useBookmarks().data;
  const folders = bookmarkFolders(marks ?? []);
  const names = [...new Set([TOOLBAR_FOLDER, ...(marks ?? []).map((m) => m.folder).filter((f): f is string => !!f)])];
  return (
    <div className="browse__doc guide">
      <h1 className="browse__h1"><ActionIcon name="bookmark" size={32} /> Bookmarks</h1>
      <p>
        On this computer only, and never on-chain. A bookmark of a name follows its newest version; Follow also reports its
        news in What's New. The {TOOLBAR_FOLDER} folder is the bar under Go to.
      </p>
      {!marks ? <SkeletonLines lines={6} /> : marks.length === 0 ? (
        <p className="is-muted">No bookmarks yet. On any page, press ⌘D to keep it here.</p>
      ) : folders.map(({ folder, marks: inside }) => (
        <section key={folder ?? ''} className="browse__list" aria-label={folder ?? 'Not in a folder'}>
          <h2 className="browse__h2">{folder ?? 'Not in a folder'}</h2>
          <ul className="marks">{inside.map((m) => <MarkRow key={m.id} mark={m} folders={names} />)}</ul>
        </section>
      ))}
    </div>
  );
}

function MarkRow({ mark: m, folders }: { mark: Bookmark; folders: string[] }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(m.title);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const changed = () => {
    void qc.invalidateQueries({ queryKey: qk.bookmarks });
    void qc.invalidateQueries({ queryKey: qk.feed('following') });
  };
  const save = (patch: { title?: string; folder?: string | null; follow?: boolean }) => backend.updateBookmark({ id: m.id, ...patch }).then(changed, (e: unknown) =>
    toast({ title: "The bookmark couldn't be changed", body: BackendError.from(e).message, tone: 'danger' }));
  const remove = () => void backend.removeBookmark({ id: m.id }).then(() => {
    changed();
    toast({ title: 'Bookmark removed', body: m.title, icon: 'bookmark', action: { label: 'Undo', onClick: () => void backend.addBookmark({ location: m.location, title: m.title, folder: m.folder, follow: m.follow }).then(changed) } });
  });
  const file = (e: FormEvent) => {
    e.preventDefault();
    if (newFolder?.trim()) void save({ folder: newFolder.trim() });
    setNewFolder(null);
  };
  return (
    <li className="marks__row">
      <ActionIcon name={bookmarkIcon(m.location)} />
      <span className="marks__main">
        <TextInput
          aria-label={`Title of ${m.location}`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() !== m.title && void save({ title })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <a className="marks__where" href={browseHref(m.location)}>{m.location}</a>
      </span>
      {newFolder !== null ? (
        <form className="marks__folder" onSubmit={file}>
          <TextInput aria-label="New folder's name" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="Folder name" autoFocus onBlur={() => setNewFolder(null)} />
        </form>
      ) : (
        <Select
          className="marks__folder"
          aria-label={`Folder of ${m.title}`}
          value={m.folder ?? ''}
          onChange={(e) => (e.target.value === '+' ? setNewFolder('') : void save({ folder: e.target.value || null }))}
          options={[{ value: '', label: 'No folder' }, ...folders.map((f) => ({ value: f, label: f })), { value: '+', label: 'New folder…' }]}
        />
      )}
      {parseLocation(m.location).kind === 'name' ? (
        <Button size="sm" action="follow" aria-pressed={m.follow} onClick={() => void save({ follow: !m.follow })}>{m.follow ? 'Following' : 'Follow'}</Button>
      ) : <span className="marks__nofollow" />}
      <IconButton label={`Remove ${m.title}`} icon={<Glyph name="close" />} size="sm" variant="secondary" onClick={remove} />
    </li>
  );
}

// ---------------------------------------------------------------- a Cool Links page

/** Bookmarks > Make a Cool Links Page…: writes links.html into a site's draft, then opens it in Sites. */
export function CoolLinksDialog({ onClose }: { onClose: () => void }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const marks = (useBookmarks().data ?? []).filter((m) => gatewayLink(m.location));
  const sites = useSites().data ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const site = sites.find((s) => s.id === picked) ?? sites.find((s) => s.name) ?? sites[0] ?? null;
  const files = useSiteFiles(site?.id ?? null).data ?? [];
  const [busy, setBusy] = useState(false);
  const exists = files.some((f) => f.path === 'links.html' && f.state !== 'removed');
  const write = async () => {
    if (!site) return;
    setBusy(true);
    try {
      await backend.writeFile({ id: site.id, path: 'links.html', text: coolLinksPage(site.title, marks, files.some((f) => f.path === 'style.css')) });
      void qc.invalidateQueries({ queryKey: qk.siteFiles(site.id) });
      void qc.invalidateQueries({ queryKey: ['file', site.id] });
      void qc.invalidateQueries({ queryKey: qk.site(site.id) });
      toast({ title: 'links.html is in your draft', body: `${plural(marks.length, 'link')}. Link to it from your home page, then publish.`, tone: 'ok', icon: 'bookmark' });
      onClose();
      navigate(`/sites/${encodeURIComponent(site.id)}`, { file: 'links.html' });
    } catch (e) {
      toast({ title: "links.html couldn't be written", body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Make a Cool Links Page"
      titleIcon="bookmark"
      icon={<ActionIcon name="bookmark" size={32} />}
      description={
        <>
          <h3>Put your bookmarks on your site?</h3>
          <p>Your {plural(marks.length, 'bookmark')} go into a new page, links.html, as a list of links that work on any mirror. It's a draft until you publish.</p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="new-site" loading={busy} disabled={!site || marks.length === 0} onClick={() => void write()}>Write links.html</Button>
        </>
      }
    >
      {sites.length === 0 ? (
        <Callout tone="info" title="No site yet">Make a site first: then your links have a home.</Callout>
      ) : (
        <Field label="Into the site">
          <Select value={site?.id ?? ''} onChange={(e) => setPicked(e.target.value)} options={sites.map((s) => ({ value: s.id, label: s.name ? `${s.title} (${s.name})` : s.title }))} />
        </Field>
      )}
      {exists && <Callout tone="warn" title="It replaces links.html">{site?.title} already has a links.html: this writes over it in the draft.</Callout>}
    </Dialog>
  );
}
