// ni-desktop-ui — bookmarks, following and the page on screen: what ⌘D, Follow This Site, Edit This Page, Share and
// View Source act on, and the Bookmarks menu's items (the same in the menu bar and on the Go to bar's Bookmarks
// button). A bookmark of a name follows its newest version; Page Info can bookmark one version. Following is a
// bookmark that reports: the site's new versions show in What's New > Following and on the status bar. Bookmarks
// stay on this computer, per network, and never go on-chain.

import { useQueryClient } from '@tanstack/react-query';
import { type Bookmark, BackendError, type Target } from '../backend/types';
import { bookmarkFolders, bookmarkIcon, bookmarkLocation } from '../lib/browsing';
import { formatLocation, innerPage } from '../lib/location';
import { ActionIcon } from '../ui/icons/actions';
import { MenuItem, MenuLabel, MenuSeparator, MenuSub } from '../ui/primitives';
import { comboText } from '../ui/keys';
import { useToast } from '../ui/toast';
import { useBackend } from './backend';
import { browseTo, routeLocation } from './browse';
import { qk, useBookmarks, useTarget } from './data';
import { useDialogs } from './dialogs';
import { usePlatform } from './platform';
import { useRoute } from './router';



/** The page in the browser, and what can be done with it. */
export function usePage() {
  const route = useRoute();
  const location = routeLocation(route);
  const page = location ? innerPage(location) : null;
  const t = useTarget(page).data ?? null;
  const marks = useBookmarks().data ?? [];
  const name = t?.name && t.kind !== 'free' ? t.name : null;
  const followed = name ? marks.find((m) => m.follow && m.location.split('/')[0] === name) ?? null : null;
  const markable = !!t && t.kind !== 'search' && t.kind !== 'web';
  return {
    location,
    page,
    target: t,
    draft: route.query.get('draft'),
    /** A site, a page of one, or a name: something to share. */
    share: name && (t!.kind === 'site' || t!.kind === 'file' || t!.kind === 'name') ? name : null,
    markable,
    marked: markable ? marks.find((m) => m.location === bookmarkLocation(t!)) ?? null : null,
    followed,
    followable: !!name && (t!.kind === 'site' || t!.kind === 'name'),
  };
}

/** Add Bookmark, Bookmark This Version, Follow This Site: each says what it did, with a way to undo or edit. */
export function useBookmarkActions() {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const slim = usePlatform().slim;
  const marks = useBookmarks().data ?? [];
  const changed = () => {
    void qc.invalidateQueries({ queryKey: qk.bookmarks });
    void qc.invalidateQueries({ queryKey: qk.feed('following') });
  };
  const failed = (e: unknown) => toast({ title: "The bookmark couldn't be saved", body: BackendError.from(e).message, tone: 'danger' });

  const add = async (location: string, title: string, folder: string | null = null) => {
    const had = marks.find((m) => m.location === location);
    if (had) {
      toast({ title: 'Already bookmarked', body: `${had.title} is in ${had.folder ?? 'your bookmarks'}.`, icon: 'bookmark', action: { label: 'Edit Bookmarks', onClick: () => browseTo('about:bookmarks') } });
      return;
    }
    try {
      const m = await backend.addBookmark({ location, title, folder });
      changed();
      toast({
        title: 'Bookmarked', body: `${m.title} is in the Bookmarks menu${folder ? `, in ${folder}` : ''}.`, tone: 'ok', icon: 'bookmark',
        action: { label: 'Undo', onClick: () => void backend.removeBookmark({ id: m.id }).then(changed) },
      });
    } catch (e) {
      failed(e);
    }
  };

  return {
    /** ⌘D: the page, following its newest version. */
    bookmark: (t: Target) => void add(bookmarkLocation(t), t.title ?? t.location),
    /** Page Info: this version, for good. */
    bookmarkVersion: (t: Target) => {
      if (!t.name || !t.version) return;
      void add(formatLocation(t.name, t.path ?? 'index.html', { version: t.version.number }), `${t.title ?? t.name} (version ${t.version.number})`);
    },
    /** Follow This Site, or stop following it. */
    follow: async (name: string, title: string, on = true) => {
      try {
        const had = marks.find((m) => m.location === name) ?? marks.find((m) => m.location.split('/')[0] === name && !m.location.includes('@'));
        if (had) await backend.updateBookmark({ id: had.id, follow: on });
        else if (on) await backend.addBookmark({ location: name, title, follow: true });
        changed();
        toast(on
          ? { title: `Following ${name}`, body: slim ? 'It stays in your bookmarks, marked as followed.' : "Its new versions show in What's New > Following, and on the status bar.", tone: 'ok', icon: 'follow' }
          : { title: `Not following ${name}`, body: 'It stays in your bookmarks.', icon: 'follow' });
      } catch (e) {
        failed(e);
      }
    },
  };
}


/** The Bookmarks menu: Add Bookmark, Follow This Site, Edit Bookmarks…, Make a Cool Links Page…, then the folders. */
export function BookmarkMenuItems() {
  const page = usePage();
  const marks = useBookmarks().data ?? [];
  const actions = useBookmarkActions();
  const dialogs = useDialogs();
  const t = page.target;
  const name = page.followable ? t?.name ?? null : null;
  return (
    <>
      <MenuItem action="bookmark" hint={comboText('mod+d')} disabled={!page.markable || !!page.marked} onSelect={() => t && actions.bookmark(t)}>
        {page.marked ? 'Bookmarked' : 'Add Bookmark'}
      </MenuItem>
      <MenuItem action="follow" disabled={!name} onSelect={() => name && void actions.follow(name, t?.title ?? name, !page.followed)}>
        {page.followed ? `Stop Following ${name}` : name ? `Follow ${name}` : 'Follow This Site'}
      </MenuItem>
      <MenuItem action="edit" onSelect={() => browseTo('about:bookmarks')}>Edit Bookmarks…</MenuItem>
      <MenuItem action="new-site" disabled={marks.length === 0} onSelect={() => dialogs.open({ kind: 'links' })}>Make a Cool Links Page…</MenuItem>
      {marks.length > 0 && <MenuSeparator />}
      {bookmarkFolders(marks).map(({ folder, marks: inside }) => folder ? (
        <MenuSub key={folder} label={folder} icon={<ActionIcon name="bookmark" />}>
          {inside.map((m) => <BookmarkItem key={m.id} mark={m} />)}
        </MenuSub>
      ) : inside.map((m) => <BookmarkItem key={m.id} mark={m} />))}
      {marks.length === 0 && <MenuLabel>No bookmarks yet: press {comboText('mod+d')} on a page.</MenuLabel>}
    </>
  );
}

function BookmarkItem({ mark: m }: { mark: Bookmark }) {
  return (
    <MenuItem action={m.follow ? 'follow' : bookmarkIcon(m.location)} hint={m.title !== m.location ? m.location : undefined} onSelect={() => browseTo(m.location)}>
      {m.title}
    </MenuItem>
  );
}
