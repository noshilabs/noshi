// ni-desktop-ui — the browser's page: whatever is at a location, in the
// window's main frame. A site renders as its owner made it, full size and read-only. In the desktop app it loads from
// its own origin (Target.url, nisite://<host>/…) in a frame sandboxed without popups or top navigation: it gets no
// wallet and no IPC, the core answers what it asks, and the window's navigation hook says where it went (`page`
// events, taken as hints: lib/frames.ts). Elsewhere it renders in the sandboxed frame the editor's preview uses
// (ui/preview.tsx), with its links coming back as requests and what it asks its mirror answered from what the app
// knows (lib/siteapi.ts). Links inside the site move within it; links to other names (/ni/bob.ltc/, ni://) go there;
// the old web asks first.
//
// Over the page sit the chrome's own bars: a version that isn't the newest (the Wayback way, with Restore for its
// owner), your changes not live yet (Preview, Publish…), one on its way, this computer's copy when the mirror is out
// of reach. Under a member site, the webring bar (Prev, Random, Next, the list, Join…). Page Info opens beside it
// (⌘I). A name with no site gets a page that says so: nobody lives here yet, just claimed, under construction, on its
// way. The browser's own pages are about: pages (the start page and the Guide's, Litecoin live, history, bookmarks);
// view-source: shows a page's files, guestbook: a site's guestbook (screens/Guestbook.tsx); ?draft=<site> shows your
// draft as nobody else can see it yet.

import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackendError, type Target, type Webring } from '../backend/types';
import { FrameFollower, frameUrl } from '../lib/frames';
import { siteApi } from '../lib/siteapi';
import { aboutTime, formatBytes, formatDateTime, formatHeight, formatLtcAbout, plural } from '../lib/format';
import { shortId } from '../lib/ids';
import { formatLocation, guestbookOf, parseLocation, siblingLocation, viewSource } from '../lib/location';
import { editorLanguage, isImageType, isTextType } from '../lib/paths';
import { dataUrl, fromBase64, previewPath } from '../lib/preview';
import { claimEstimate } from '../lib/plan';
import { useBackend } from '../app/backend';
import { browseHref, browseTo, START, useSurf } from '../app/browse';
import {
  canPublish, qk, useDraftFiles, useGuestbook, useNetworkSearch, usePageFile, usePageFiles, useSettings, useSite, useStatus,
  useTarget, useWebrings,
} from '../app/data';
import { useDialogs } from '../app/dialogs';
import { useReview } from '../app/review';
import { href, navigate, setQuery, useRoute } from '../app/router';
import { browserCommand, onBrowserCommand, replacePlace, setInfoOpen, setPageStatus, useInfoOpen } from '../app/session';
import { cn } from '../ui/cn';
import { Sheet } from '../ui/dialog';
import { CodeEditor } from '../ui/editor';
import { useNarrow } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Button, SkeletonLines } from '../ui/primitives';
import { SiteFrame } from '../ui/preview';
import { Page, useLinks } from './common';
import { BookmarksPage, HistoryPage } from './Bookmarks';
import { HelpPage } from './Help';
import { NetworkPage } from './Network';
import { GuestbookBar, GuestbookPage, guestbookSite } from './Guestbook';
import { FollowButton, PageInfo } from './PageInfo';
import { CoolPage, JoinButton, RingPage, RingsPage, StartPage, WhatsNewPage } from './StartPage';

export function Browse({ location }: { location: string }) {
  const route = useRoute();
  const qc = useQueryClient();
  const backend = useBackend();
  const narrow = useNarrow();
  const info = useInfoOpen();
  const source = viewSource(location);
  const book = guestbookOf(location);
  const page = source ?? book ?? location;
  const draft = route.query.get('draft');
  const parsed = useMemo(() => parseLocation(page), [page]);
  const hash = parsed.kind === 'name' ? parsed.hash : '';
  const target = useTarget(page);
  const t = target.data;
  const [reload, setReload] = useState(0);
  // Stop, for the location it was pressed on
  const [stopped, setStopped] = useState<string | null>(null);
  // A link out of the site (the old web, a page it hasn't got), for the location it was clicked on
  const [awayFrom, setAwayFrom] = useState<{ at: string; href: string } | null>(null);
  const away = awayFrom?.at === location ? awayFrom.href : null;
  // A site's page in its own origin (the desktop), or else every file of its version, by id, for the preview
  const page$ = t?.kind === 'site' && t.version && !t.missing && !draft && !source && !book;
  const siteUrl = page$ && t.url ? t.url : null;
  const tree = page$ && !t.url ? t.tree : undefined;
  const files = usePageFiles(tree);
  const halted = stopped === location;
  const frame = useSiteFrame(siteUrl, page, !t);

  // The bar shows the canonical place: "Bob.LTC" becomes bob.ltc, a webring's Next link the site it leads to
  const canonical = !t ? null
    : book ? `guestbook:${guestbookSite(t) ?? t.location}` : source ? `view-source:${t.location}${hash}` : t.location + hash;
  useEffect(() => {
    if (!canonical || canonical === location || t?.kind === 'search' || draft) return;
    replacePlace(canonical);
    browseTo(canonical, { replace: true, query: Object.fromEntries(route.query.entries()) });
  }, [canonical, location, t?.kind, draft, route.query]);

  // History: the places visited, on this computer only (not the start page, the lists themselves, a search, the old
  // web or a draft)
  const listing = t?.location === START || t?.location === 'about:history' || t?.location === 'about:bookmarks';
  const visited = t && t.kind !== 'search' && t.kind !== 'web' && canonical === location && !draft && !listing
    ? (book ? canonical : source ? `view-source:${t.location}` : t.location) : null;
  const visitedTitle = !t ? visited : book ? `Guestbook of ${t.title ?? t.location}` : source ? `Source of ${t.location}` : t.title ?? visited;
  useEffect(() => {
    if (!visited) return;
    // history is a convenience: a core that can't keep it yet doesn't stop the page
    backend.recordVisit({ location: visited, title: visitedTitle ?? visited })
      .then(() => qc.invalidateQueries({ queryKey: qk.visits }), () => {});
  }, [visited, visitedTitle, backend, qc]);

  // Reload checks for a newer version and loads the page again (Shift: the files too); Stop drops what is loading,
  // here and in the core (its requests out)
  const ids = useMemo(() => Object.values(tree ?? {}), [tree]);
  const commands = useRef({ stop: () => {}, reload: (_hard: boolean) => {} });
  useLayoutEffect(() => {
    commands.current = {
      stop: () => {
        backend.stop().catch(() => {});
        void qc.cancelQueries({ queryKey: qk.target(page) });
        for (const id of ids) void qc.cancelQueries({ queryKey: qk.pageFile(id) });
        setStopped(location);
      },
      reload: (hard) => {
        setStopped(null);
        if (hard) for (const id of ids) qc.removeQueries({ queryKey: qk.pageFile(id) });
        void qc.invalidateQueries({ queryKey: qk.target(page) });
        frame.reload();
        setReload((n) => n + 1);
      },
    };
  });
  useEffect(() => onBrowserCommand((c) => (c === 'stop' ? commands.current.stop() : commands.current.reload(c === 'reload-hard'))), []);

  // The status bar: what the page is doing
  const loading = !halted && ((target.isFetching && !t) || (!!tree && !files.files && !files.error) || (!!siteUrl && frame.busy));
  const status = halted ? 'Stopped.'
    : target.error ? `Can't open ${page}`
      : !t ? `Looking up ${page}…`
        : tree && !files.files ? `Loading ${t.location}: ${files.loaded} of ${files.total} files…`
          : siteUrl && frame.busy ? `Loading ${t.location}…`
            : doneWords(t, draft);
  useEffect(() => setPageStatus({ text: status, busy: loading }), [status, loading]);
  useEffect(() => () => setPageStatus(null), []);

  let view: ReactNode;
  if (draft) view = <DraftView siteId={draft} location={location} path={route.query.get('page')} />;
  else if (target.error) view = <Trouble error={target.error} location={page} onRetry={() => commands.current.reload(false)} />;
  // the site's own frame stays while the place it went to by itself is looked up
  else if (frame.element) view = frame.element(t?.title ?? t?.location ?? page);
  else if (!t) view = halted ? <Stopped location={page} /> : <div className="browse__loading" aria-busy="true"><p className="is-muted">Looking up {page}…</p><SkeletonLines lines={4} /></div>;
  else if (source) view = <SourceView target={t} />;
  else if (book) view = <GuestbookPage target={t} />;
  else view = <View target={t} hash={hash} reload={reload} files={files} halted={halted} onAway={(link) => setAwayFrom({ at: location, href: link })} />;

  const showInfo = info && !!t && !draft;
  return (
    <div className={cn('browse', showInfo && !narrow && 'browse--info')}>
      <div className="browse__main">
        {t && !draft && !source && !book && <Notes target={t} welcome={route.query.get('welcome') === '1'} from={files.from} fetchedAt={files.fetchedAt} onRetry={() => commands.current.reload(true)} />}
        {away && <AwayNote href={away} onStay={() => setAwayFrom(null)} />}
        <div className="browse__view">{view}</div>
        {t?.kind === 'site' && t.name && !!t.rings?.length && !draft && !source && !book && <RingBar target={t} />}
      </div>
      {showInfo && !narrow && <PageInfo target={t} location={location} from={files.from} fetchedAt={files.fetchedAt} onClose={() => setInfoOpen(false)} />}
      {narrow && t && (
        <Sheet open={showInfo} onClose={() => setInfoOpen(false)} title="Page Info" hideHeader>
          <PageInfo target={t} location={location} from={files.from} fetchedAt={files.fetchedAt} onClose={() => setInfoOpen(false)} phone loading={loading} />
        </Sheet>
      )}
    </div>
  );
}

/**
 * The desktop's site frame: the page in its own origin, sandboxed with scripts, its own origin's storage and forms,
 * never popups or the window's own navigation (src-tauri/src/sitehost.rs). The app sends it somewhere by making a new
 * frame; a link inside it moves it by itself, and the core's `page` events say where to, as hints (lib/frames.ts),
 * taken when the frame's own load follows them. Then the bar follows it, as a new place, without loading it again.
 */
export function useSiteFrame(url: string | null, page: string, looking: boolean, onFollow?: (location: string) => void) {
  const backend = useBackend();
  const follower = useRef(new FrameFollower());
  // told, before the bar follows it, where the frame went by itself (another shell keeps the same frame for it)
  const follow = useRef(onFollow);
  useLayoutEffect(() => {
    follow.current = onFollow;
  });
  const shown = useRef<string | null>(null);
  // a place the frame went to by itself: while it is looked up, the frame stays as it is
  const [followed, setFollowed] = useState<string | null>(null);
  const [frame, setFrame] = useState<{ key: number; src: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => backend.subscribe((e) => {
    if (e.type === 'page') follower.current.hint({ location: e.location, url: e.url });
  }), [backend]);

  // away from sites, the frame goes: the next site page gets a frame of its own
  useEffect(() => {
    if (!url && !looking) shown.current = null;
  }, [url, looking]);

  // the app's own way there (Go to, a link of the chrome, Back, Reload): a new frame at the page's URL
  const open = useCallback((to: string) => {
    shown.current = frameUrl(to);
    follower.current.expect(to);
    setBusy(true);
    setFrame((f) => ({ key: (f?.key ?? 0) + 1, src: to }));
  }, []);
  useEffect(() => {
    if (url && shown.current !== frameUrl(url)) open(url);
  }, [url, open]);

  const onLoad = useCallback((children: number) => {
    setBusy(false);
    // the hints of this load may still be on their way: a moment for them
    setTimeout(() => {
      const p = follower.current.loaded(children);
      if (!p || frameUrl(p.url) === shown.current) return;
      shown.current = frameUrl(p.url);
      setFollowed(p.location);
      follow.current?.(p.location);
      browseTo(p.location);
    }, 40);
  }, []);

  const showing = !!frame && (!!url || (looking && followed === page));
  return {
    busy: !!url && busy,
    reload: () => {
      if (url) open(url);
    },
    element: showing ? (label: string) => (
      <iframe
        key={frame.key}
        className="preview__frame browse__frame"
        src={frame.src}
        // its own origin, never the app's: its scripts and its own storage can't reach the app (sitehost.rs)
        // oxlint-disable-next-line react/iframe-missing-sandbox
        sandbox="allow-scripts allow-same-origin allow-forms"
        title={label}
        referrerPolicy="no-referrer"
        onLoad={(e) => {
          let children = 0;
          try {
            children = e.currentTarget.contentWindow?.length ?? 0;
          } catch {
            children = 0;
          }
          onLoad(children);
        }}
      />
    ) : null,
  };
}

/** "Done: bob.ltc v5, block 24,512", "hello.ltc is free (checked at block 24,537)". */
function doneWords(t: Target, draft: string | null): string {
  if (draft) return `Done: your draft${t.name ? ` of ${t.name}` : ''}`;
  switch (t.kind) {
    case 'site':
      return t.version
        ? `Done: ${t.location} v${t.version.number}${t.version.height != null ? `, block ${formatHeight(t.version.height)}` : ''}`
        : `${t.name ?? t.location} is on its way`;
    case 'free':
      return `${t.name} is free (checked at block ${formatHeight(t.height)})`;
    case 'name':
      return `${t.name} has no site yet`;
    case 'search':
      return `Search: ${t.query ?? ''}`;
    case 'web':
      return 'The old web';
    default:
      return 'Done';
  }
}

// ---------------------------------------------------------------- the bars over the page

/** The bars over a page: a version that isn't the newest, your changes not published yet, one on its way, a copy. */
function Notes({ target: t, welcome, from, fetchedAt, onRetry }: {
  target: Target; welcome: boolean; from: string | null; fetchedAt: string | null; onRetry: () => void;
}) {
  const dialogs = useDialogs();
  const status = useStatus().data;
  const review = useReview();
  const backend = useBackend();
  const v = t.version;
  const newest = t.name ? formatLocation(t.name, t.path ?? 'index.html') : t.ids.root;
  return (
    <>
      {welcome && t.name && v && (
        <div className="browse__note browse__note--ok" aria-live="polite">
          <ActionIcon name="publish" />
          <span><b>This is {t.name} as everyone sees it.</b> Send it to a friend:</span>
          <Button size="sm" action="share" onClick={() => dialogs.open({ kind: 'share', name: t.name! })}>Share…</Button>
          <Button size="sm" variant="ghost" onClick={() => setQuery({ welcome: null })}>Close</Button>
        </div>
      )}
      {t.pinned && v && newest && (
        <div className="browse__note browse__note--old" aria-live="polite">
          <ActionIcon name="history" />
          <span>
            <b>Version {v.number} of {v.of}</b>{v.height != null && `, block ${formatHeight(v.height)}`}{v.message && `: “${v.message}”`}.
            {' '}Every version stays.
          </span>
          {v.number !== v.of && <a className="btn btn--sm" href={browseHref(newest)}>Newest</a>}
          {v.number !== v.of && t.editable && t.siteId && (
            <Button size="sm" action="restore" onClick={() => review({
              make: (feeRate) => backend.planRestore({ id: t.siteId!, version: v.number, ...(feeRate ? { feeRate } : {}) }),
            })}>Restore This Version…</Button>
          )}
        </div>
      )}
      {t.upcoming && v && (
        <div className="browse__note" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <span>Version {t.upcoming} is on its way. It's live once it's in a block{status ? `, in ${aboutTime(status.blockSeconds)}` : ''}.</span>
        </div>
      )}
      {!t.upcoming && t.editable && !!t.changes && t.siteId && (
        <div className="browse__note browse__note--draft" aria-live="polite">
          <ActionIcon name="edit" />
          <span><b>Your changes aren't live yet.</b> This is the published version.</span>
          <a className="btn btn--sm" href={browseHref(t.name ?? t.location, { draft: t.siteId })}><ActionIcon name="browser" />Preview</a>
          <Button size="sm" action="publish" onClick={() => dialogs.open({ kind: 'publish', siteId: t.siteId! })}>Publish…</Button>
        </div>
      )}
      {t.kind === 'site' && v && /(^|\/)guestbook[^/]*\.html?$/i.test(t.path ?? '') && <GuestbookBar target={t} />}
      {from === 'cache' && (
        <div className="browse__note browse__note--old" aria-live="polite">
          <span><b>Can't reach the mirror.</b> This is your copy{fetchedAt ? ` from ${formatDateTime(fetchedAt)}` : ''}.</span>
          <Button size="sm" action="reload" onClick={onRetry}>Retry</Button>
        </div>
      )}
      {t.behind > 0 && (
        <div className="browse__note browse__note--old" aria-live="polite">
          <span>This mirror is {plural(t.behind, 'block')} behind, so a newer version may not show yet. It catches up by itself.</span>
        </div>
      )}
    </>
  );
}

/** A link out of the new internet: to the old web, or to a page the site doesn't have. */
function AwayNote({ href: url, onStay }: { href: string; onStay: () => void }) {
  const web = /^[a-z][a-z0-9+.-]*:/i.test(url);
  return (
    <div className="browse__note browse__note--old" aria-live="polite">
      {web ? (
        <>
          <span><b>That's the old web:</b> {url.slice(0, 80)}. It opens in your browser, outside The New Internet.</span>
          {/^https?:/i.test(url) && <a className="btn btn--sm" href={url} target="_blank" rel="noreferrer noopener" onClick={onStay}>Open in Your Browser</a>}
        </>
      ) : (
        <span>This site has no page at {url.slice(0, 80)}.</span>
      )}
      <Button size="sm" variant="ghost" onClick={onStay}>{web ? 'Stay Here' : 'OK'}</Button>
    </div>
  );
}

// ---------------------------------------------------------------- the webring bar

/** Under every page of a member site: Prev, Random, Next and the list, drawn by the app whatever the site's HTML is. */
function RingBar({ target: t }: { target: Target }) {
  const rings = useWebrings().data ?? [];
  const { surf, busy } = useSurf();
  const listed = (t.rings ?? []).map((id) => rings.find((r) => r.id === id)).filter((r): r is Webring => !!r);
  const [pick, setPick] = useState<string | null>(null);
  const ring = listed.find((r) => r.id === pick) ?? listed[0];
  if (!ring || !t.name) return null;
  const step = (s: 'prev' | 'next') => browseHref(`/ni/ring/${ring.id}/${s}?from=${t.name}`);
  return (
    <nav className="ringbar" aria-label={`${ring.title} webring`}>
      <ActionIcon name="webring" />
      {listed.length > 1 ? (
        <select className="ringbar__pick" aria-label="Webring" value={ring.id} onChange={(e) => setPick(e.target.value)}>
          {listed.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      ) : (
        <b className="ringbar__title">{ring.title}</b>
      )}
      <span className="ringbar__word">webring:</span>
      <span className="ringbar__links">
        <a href={step('prev')}>&lt;&lt; Prev</a>
        <span aria-hidden="true">|</span>
        <button type="button" className="linklike" disabled={busy} onClick={() => void surf({ ring: ring.id, here: t.name ?? null })}>Random</button>
        <span aria-hidden="true">|</span>
        <a href={step('next')}>Next &gt;&gt;</a>
        <span aria-hidden="true" className="ringbar__wide">|</span>
        <a className="ringbar__wide" href={browseHref(ring.id)}>List the {plural(ring.members.length, 'site')}</a>
      </span>
      <JoinButton ring={ring} />
    </nav>
  );
}


// ---------------------------------------------------------------- what is there

function View({ target: t, hash, reload, files, halted, onAway }: {
  target: Target; hash: string; reload: number; files: ReturnType<typeof usePageFiles>; halted: boolean; onAway: (href: string) => void;
}) {
  switch (t.kind) {
    case 'site':
      if (!t.version) return <OnItsWay target={t} />;
      if (t.missing) return <NoSuchPage target={t} />;
      if (files.error) return <Page icon="sites" title={`${t.location} didn't load`}><p>{BackendError.from(files.error).message}</p></Page>;
      if (halted && !files.files) return <Stopped location={t.location} />;
      return <PreviewPage target={t} files={files.files} hash={hash} reload={reload} onAway={onAway} />;
    case 'file':
    case 'inscription':
      return <FilePage target={t} onAway={onAway} />;
    case 'free':
      return <Nobody target={t} />;
    case 'name':
      return <UnderConstruction target={t} />;
    case 'ring':
      return <RingPage target={t} />;
    case 'address':
      return <AddressPage target={t} />;
    case 'search':
      return <SearchPage query={t.query ?? ''} />;
    case 'about':
      return <AboutPage page={t.query ?? 'home'} />;
    case 'web':
      return <OldWeb url={t.query ?? t.location} />;
  }
}

/** A published page in the sandboxed preview, its mirror's answers (its site, its versions, its guestbook) with it. */
function PreviewPage({ target: t, files, hash, reload, onAway }: {
  target: Target; files: ReturnType<typeof usePageFiles>['files']; hash: string; reload: number; onAway: (href: string) => void;
}) {
  const book = useGuestbook(guestbookSite(t)).data;
  const api = useMemo(() => siteApi(t, book), [t, book]);
  return (
    <SiteFrame
      className="browse__frame"
      files={files}
      page={t.path ?? 'index.html'}
      hash={hash}
      api={api}
      reload={reload}
      label={`${t.title ?? t.location}, ${t.location}`}
      onOpenPath={(path, h) => browseTo(siblingLocation(t.location, path) + h)}
      onGo={(link) => browseTo(link)}
      onExternal={onAway}
    />
  );
}

/** The browser's own pages. */
function AboutPage({ page }: { page: string }) {
  switch (page) {
    case 'home':
      return <StartPage />;
    case 'new':
      return <WhatsNewPage />;
    case 'cool':
      return <CoolPage />;
    case 'rings':
      return <RingsPage />;
    case 'network':
      return <NetworkPage />;
    case 'history':
      return <HistoryPage />;
    case 'bookmarks':
      return <BookmarksPage />;
    case 'help':
      return <HelpPage />;
    default:
      return (
        <Page icon="guide" title={<>No page called about:{page}</>}>
          <p>The browser's own pages are{' '}
            {['home', 'new', 'cool', 'rings', 'network', 'history', 'bookmarks', 'help'].map((p, i) => (
              <span key={p}>{i > 0 && ', '}<a href={browseHref(`about:${p}`)}>about:{p}</a></span>
            ))}.
          </p>
        </Page>
      );
  }
}

function FilePage({ target: t, onAway }: { target: Target; onAway: (href: string) => void }) {
  const id = t.ids.file;
  const { files, error } = usePageFiles(id ? { file: id } : undefined);
  const file = files?.file;
  if (!id || t.missing || error) {
    return <Page icon="find" title="Nothing here">{error ? BackendError.from(error).message : `This mirror doesn't know ${shortId(t.location)}.`}</Page>;
  }
  if (!file) return <div className="browse__loading"><SkeletonLines lines={4} /></div>;
  if (file.contentType.startsWith('text/html')) {
    return (
      <SiteFrame
        className="browse__frame"
        files={{ 'index.html': file }}
        page="index.html"
        label={t.title ?? t.location}
        onGo={(link) => browseTo(link)}
        onExternal={onAway}
      />
    );
  }
  return (
    <div className="browse__file">
      {isImageType(file.contentType) ? (
        <img src={dataUrl(file)} alt={t.title ?? t.location} />
      ) : isTextType(file.contentType) ? (
        <pre className="browse__text">{new TextDecoder().decode(file.body)}</pre>
      ) : (
        <p className="is-muted">{file.contentType}, {file.body.length.toLocaleString('en-US')} bytes.</p>
      )}
    </div>
  );
}

function Stopped({ location }: { location: string }) {
  return (
    <Page icon="stop" title="Stopped.">
      <p>{location} didn't finish loading. Whatever arrived is kept, so it's quicker next time.</p>
      <div className="nobody__actions"><Button action="reload" onClick={() => browserCommand('reload')}>Load It Again</Button></div>
    </Page>
  );
}

function Trouble({ error, location, onRetry }: { error: unknown; location: string; onRetry: () => void }) {
  const links = useLinks();
  const e = BackendError.from(error);
  const p = parseLocation(location);
  const mirror = p.kind === 'name' ? links.site(p.name) : null;
  const unreachable = e.code === 'network';
  return (
    <Page icon="find" title={unreachable ? "Can't reach the mirror" : `Can't open ${location}`}>
      <p>{e.message}</p>
      <div className="nobody__actions">
        <Button action="reload" onClick={onRetry}>Retry</Button>
        {unreachable && <a className="btn" href={href('/settings', { tab: 'network' })}><ActionIcon name="settings" />Preferences: Network</a>}
        {mirror && <a className="btn" href={mirror} target="_blank" rel="noreferrer noopener">Open It on the Mirror</a>}
      </div>
    </Page>
  );
}

function Nobody({ target: t }: { target: Target }) {
  const dialogs = useDialogs();
  const status = useStatus().data;
  const settings = useSettings().data;
  const { surf, busy } = useSurf();
  const name = t.name!;
  const cost = status && settings ? claimEstimate(status, settings.fees.postage) : null;
  return (
    <Page
      icon="claim"
      title={<>Nobody lives at {name} yet.</>}
      foot={`${name} is free (checked at block ${formatHeight(t.height)}).`}
    >
      <p>
        It could be yours: your own name on The New Internet, no yearly fee, and a homepage that stays up.
        {cost !== null && <> About {formatLtcAbout(cost)} LTC once.</>}
      </p>
      <div className="nobody__actions">
        <Button action="claim" onClick={() => dialogs.open({ kind: 'claim', name })}>Claim {name}…</Button>
        <span className="hint">Nothing is spent until you confirm it.</span>
      </div>
      <div className="nobody__nearby">
        {t.nearby && t.nearby.length > 0 && (
          <span>Lived-in names nearby: {t.nearby.map((n) => <a key={n} href={browseHref(n)}>{n}</a>)}</span>
        )}
        <Button action="surf" loading={busy} onClick={() => void surf({ here: name })}>Surprise Me</Button>
      </div>
    </Page>
  );
}

function UnderConstruction({ target: t }: { target: Target }) {
  const { surf, busy } = useSurf();
  const who = t.yours ? 'you' : t.owner?.name && t.owner.name !== t.name ? t.owner.name : null;
  return (
    <Page icon="new-site" title={<>Under Construction: {t.name}</>} foot={`Checked at block ${formatHeight(t.height)}.`}>
      <p>
        {t.yours ? `${t.name} is yours` : `${t.name} belongs to ${who ?? 'someone'}`}
        , and there's no site on it yet.
      </p>
      {t.behind > 0 && (
        <p className="hint">This mirror is {plural(t.behind, 'block')} behind: a site published in the last few blocks shows here once it catches up.</p>
      )}
      {!t.yours && t.owner && !who && (
        <p className="hint">It belongs to <MonoId value={t.owner.address} copy={false} />.</p>
      )}
      <div className="nobody__actions">
        {t.yours && <Button action="new-site" onClick={() => navigate('/sites/new')}>Make Your Homepage…</Button>}
        {!t.yours && t.name && <FollowButton name={t.name} title={t.name} />}
        <Button action="surf" loading={busy} onClick={() => void surf({ here: t.name ?? null })}>Surprise Me</Button>
      </div>
    </Page>
  );
}

function OnItsWay({ target: t }: { target: Target }) {
  const status = useStatus().data;
  return (
    <Page icon="publish" title={<>{t.name ?? 'This site'} is on its way.</>} foot={`Checked at block ${formatHeight(t.height)}. This page updates by itself.`}>
      <p>
        {t.upcoming ? `Version ${t.upcoming}` : 'Its first version'} is published and waiting for a block
        {status ? ` (${aboutTime(status.blockSeconds)})` : ''}. Then everyone can see it here.
      </p>
    </Page>
  );
}

function NoSuchPage({ target: t }: { target: Target }) {
  const home = t.name ?? t.ids.root ?? t.location;
  return (
    <Page icon="sites" title={<>No page called {t.path}</>}>
      <p>{t.title ?? home} has no {t.path} in version {t.version?.number}.</p>
      <div className="nobody__actions"><a className="btn" href={browseHref(home)}>Go to the Front Page</a></div>
    </Page>
  );
}

function OldWeb({ url }: { url: string }) {
  return (
    <Page icon="find" title="That's the old web.">
      <p>{url} isn't on The New Internet: it opens in your usual browser.</p>
      <div className="nobody__actions">
        {/^https?:\/\//i.test(url) && <a className="btn" href={url} target="_blank" rel="noreferrer noopener">Open in Your Browser</a>}
        <Button action="back" onClick={() => history.back()}>Go Back</Button>
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------- your draft, a page's source

/** Your draft in the browser, as `maya.ltc (draft)`: only you can see it, until you publish. */
function DraftView({ siteId, location, path }: { siteId: string; location: string; path: string | null }) {
  const site = useSite(siteId).data;
  const dialogs = useDialogs();
  const { files } = useDraftFiles(siteId);
  const page = files ? previewPath(Object.keys(files), path) : null;
  const live = site?.name ?? site?.root ?? null;
  return (
    <div className="browse__draft">
      <div className="browse__note browse__note--draft">
        <ActionIcon name="edit" />
        <span>
          <b>Your draft of {site?.title ?? 'this site'}.</b> Only you can see it
          {site && site.changes > 0 ? `: ${plural(site.changes, 'change')} not live yet` : ''}.
        </span>
        <a className="btn btn--sm" href={href(`/sites/${encodeURIComponent(siteId)}`, { file: path })}><ActionIcon name="edit" />Edit</a>
        {live && site?.head && <a className="btn btn--sm" href={browseHref(live)}><ActionIcon name="sites" />See the Live Page</a>}
        <Button size="sm" action="publish" disabled={!canPublish(site)} onClick={() => dialogs.open({ kind: 'publish', siteId })}>Publish…</Button>
      </div>
      <SiteFrame
        className="browse__frame"
        files={files}
        page={page}
        label={`${site?.title ?? 'Your site'}, your draft`}
        onOpenPath={(p) => browseTo(location, { query: { draft: siteId, page: p } })}
        onGo={(link) => browseTo(link)}
      />
    </div>
  );
}

/** view-source:bob.ltc/about.html: the file, read-only, beside the site's other files (and Remix). */
function SourceView({ target: t }: { target: Target }) {
  const dialogs = useDialogs();
  const tree: Record<string, string> = t.tree ?? (t.ids.file ? { [t.path ?? 'file']: t.ids.file } : {});
  const paths = Object.keys(tree);
  const path = t.path && tree[t.path] ? t.path : paths[0] ?? null;
  const id = path ? tree[path] : null;
  const file = usePageFile(id).data;
  const remixable = !!t.version && t.kind === 'site';
  return (
    <div className="source">
      <nav className="source__files" aria-label={`Files of ${t.title ?? t.location}`}>
        <h2 className="source__head">{plural(paths.length, 'file')}</h2>
        <ul>
          {paths.map((p) => (
            <li key={p}>
              <a href={browseHref(`view-source:${siblingLocation(t.location, p)}`)} aria-current={p === path ? 'page' : undefined}>
                <ActionIcon name={/\.html?$/.test(p) ? 'sites' : 'source'} />
                <span>{p}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section className="source__main" aria-label={path ? `Source of ${path}` : 'Source'}>
        <div className="source__bar">
          <b className="source__path">{path ?? t.location}</b>
          {file && <span className="is-muted">{file.contentType.split(';')[0]}, {formatBytes(file.bytes)}</span>}
          <span className="spacer" />
          <a className="btn btn--sm" href={browseHref(t.location)}><ActionIcon name="sites" />View the Page</a>
          {remixable && (
            <Button size="sm" action="remix" onClick={() => dialogs.open({ kind: 'remix', location: t.location, title: t.title ?? t.name ?? 'This site' })}>Remix…</Button>
          )}
        </div>
        {!file ? (
          <div className="source__loading"><SkeletonLines lines={10} /></div>
        ) : file.text !== null ? (
          <CodeEditor value={file.text} language={editorLanguage(path ?? '')} readOnly label={`Source of ${path ?? t.location}, read-only`} />
        ) : isImageType(file.contentType) ? (
          <div className="browse__file"><img src={dataUrl({ body: fromBase64(file.base64), contentType: file.contentType })} alt={path ?? ''} /></div>
        ) : (
          <p className="source__binary is-muted">{file.contentType}, {formatBytes(file.bytes)}: not text.</p>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- owners, search

function AddressPage({ target: t }: { target: Target }) {
  const rings = useWebrings().data ?? [];
  const holds = t.holds ?? { names: [], rings: [] };
  return (
    <div className="browse__doc">
      <h1 className="browse__h1"><ActionIcon name="wallet" size={32} /> {t.yours ? 'Your address' : t.owner?.name ?? 'An address'}</h1>
      <p><MonoId value={t.location} full label="Copy address" /></p>
      <section className="browse__list" aria-label="Names">
        <h2 className="browse__h2">Names</h2>
        {holds.names.length ? (
          <ul className="hits">{holds.names.map((n) => <li key={n} className="hits__row"><ActionIcon name="names" /><a href={browseHref(n)}>{n}</a></li>)}</ul>
        ) : <p className="is-muted">No names.</p>}
      </section>
      {holds.rings.length > 0 && (
        <section className="browse__list" aria-label="Webrings">
          <h2 className="browse__h2">Webrings</h2>
          <ul className="hits">{holds.rings.map((id) => <li key={id} className="hits__row"><ActionIcon name="webring" /><a href={browseHref(id)}>{rings.find((r) => r.id === id)?.title ?? shortId(id)}</a></li>)}</ul>
        </section>
      )}
    </div>
  );
}

const HIT_ICON = { site: 'sites', name: 'names', ring: 'webring', free: 'claim' } as const;

function SearchPage({ query }: { query: string }) {
  const hits = useNetworkSearch(query.trim() || null);
  const { surf, busy } = useSurf();
  return (
    <div className="browse__doc">
      <h1 className="browse__h1"><ActionIcon name="find" size={32} /> {query ? <>Search: {query}</> : 'Search'}</h1>
      {hits.isPending && query ? <SkeletonLines lines={4} /> : (hits.data ?? []).length === 0 ? (
        <>
          <p>Nothing on The New Internet matches “{query}”.</p>
          <div className="nobody__actions"><Button action="surf" loading={busy} onClick={() => void surf()}>Surprise Me</Button></div>
        </>
      ) : (
        <ul className="hits">
          {(hits.data ?? []).map((h) => (
            <li key={h.location} className={cn('hits__row', h.kind === 'free' && 'hits__row--free')}>
              <ActionIcon name={HIT_ICON[h.kind]} />
              <span className="hits__main">
                <a href={browseHref(h.location)}>{h.title}</a>
                <span className="hits__detail">{h.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
