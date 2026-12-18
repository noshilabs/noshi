// crash-ui — the start page: where you begin, and where you find things.
//
//   the top row    the mark, one box to go anywhere, and what you can make and hold (a name, a site, an
//                  inscription, your wallet)
//   on now         one site, large and running, as its owner made it: the thing this browser is for. Surf puts the
//                  next one on
//   webrings       the network's places (GeoCities' way of finding each other, kept), as an index of names, the way
//                  a gazetteer lists them. The one the dial rests on has its sites in a row under the display
//   new            the other sites that went up or changed lately, small
//   new pages      the newest pages inscribed as files (text/html), each drawn small as it looks, still. Where no
//                  site has gone up yet (mainnet, so far), the newest of them is on the display instead
//
// Its look is noshi's own: tarmac black, lamp white, and the one color of a crash test's marker, kept for the mark,
// for what is live and for what is under the pointer. Places and sites are named in a serif, the app speaks in the
// system's sans. The sites' own pictures are the rest of the color.

import { formatLocation } from '@ni/lib/location';
import { shortId } from '@ni/lib/ids';
import { useCopy } from '@ni/ui/hooks';
import { useInfiniteQuery, useQueries } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileEntry, Target, Webring } from '@ni/backend/types';
import { useBackend } from '@ni/app/backend';
import { fromBase64, type PreviewFiles } from '@ni/lib/preview';
import { browseHref, browseTo } from '@ni/app/browse';
import { qk, usePageFile, useFeed, usePageFiles, useStatus, useTarget, useVisits, useWallet, useWebrings } from '@ni/app/data';
import { useDialogs } from '@ni/app/dialogs';
import { navigate } from '@ni/app/router';
import { SiteFrame } from '@ni/ui/preview';
import { glance } from './create';
import { Drum, type DrumRow } from './drum';
import { useAhead } from './ahead';
import { useArrived, useNear } from './arrive';
import { REAL } from './flags';
import { bawkRenderer } from './bawk';
import { isSiteRouter, needsSiteTree } from './document';
import { RecursiveFrame, RendererExample, useDocumentSource, useLiveLitecoin } from './recursive';
import { ago } from './when';
import { Icon, type IconName } from './icons';

const openOmnibox = () => window.dispatchEvent(new CustomEvent('cr:omnibox'));

/** Sites the start page leaves out: two of the old demo homepages. */
const NOT_LIVE = new Set(['garden.ltc', 'bob.ltc']);
/** How many sites the page keeps to show: the one on now, and the row under it. */
const SHOWN = 7;
/** How many of the newest pages are asked for: the display goes round them, the row under it shows ROW. */
const PAGES = 12;
/** How far past either end of the row's window a page's picture is kept running (and fetched). */
const ROW_AHEAD = '0px 60%';
/** A page larger than this is not fetched to be drawn small. */
const PAGE_BYTES = 1_048_576;

export function Home() {
  const news = useFeed(undefined, 30);
  const feed = news.data ?? [];
  const webrings = useWebrings();
  const rings = webrings.data ?? [];
  // what there is has not been said yet: the page has its shape meanwhile, and says nothing of there being nothing
  const waiting = news.isPending || webrings.isPending;
  // the newest pages inscribed as files
  const backend = useBackend();
  // newest first, and older as the row is scrolled along (PageRow)
  const pages = useInfiniteQuery({
    queryKey: ['browse', 'files', 'text/html', 'home'],
    queryFn: ({ pageParam }) => backend.files({ type: 'text/html', limit: PAGES, ...(pageParam ? { before: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => (last.more ? last.files.at(-1)?.id : undefined),
  });
  const newPages = (pages.data?.pages.flatMap((p) => p.files) ?? []).filter((f) => f.bytes <= PAGE_BYTES);
  const [pageTurn, setPageTurn] = useState(0);
  const height = useStatus().data?.height ?? null;
  const dialogs = useDialogs();
  const wallet = useWallet().data;
  // what there is to make and to hold: each opens what the bar's button or the File menu opens
  const acts: { label: string; icon: IconName; run: () => void }[] = [
    { label: 'Claim a name', icon: 'names', run: () => dialogs.open({ kind: 'claim' }) },
    { label: 'New site', icon: 'sites', run: () => navigate('/sites/new') },
    { label: 'Inscribe', icon: 'plus', run: () => navigate('/inscribe') },
    { label: wallet ? `${glance(wallet.balance.spendable)} LTC` : 'Wallet', icon: 'wallet', run: () => navigate('/wallet') },
  ];
  // One of each site, its newest news
  const seen = new Set<string>();
  const recent = feed.filter((e) => e.kind !== 'guestbook' && !NOT_LIVE.has(e.name) && !seen.has(e.name) && seen.add(e.name));
  const live = recent.slice(0, SHOWN);
  // Which of them is on first: the one you go to most (your own history, on this computer; the network keeps no count
  // of visits), else the newest. Surf puts the next one on
  // It is chosen once, when the history first arrives. The page must not rearrange itself afterwards: opening a
  // site from here is one more visit, and frames that change place load again from nothing (a white blink).
  const visits = useVisits(200).data;
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  if (chosen === undefined && visits && live.length) setChosen(mostVisited(visits.map((v) => v.location), live.map((e) => e.name)));
  const most = live.some((e) => e.name === chosen) ? chosen : null;
  const order = most ? [live.find((e) => e.name === most)!, ...live.filter((e) => e.name !== most)] : live;
  // The neighborhoods' dial is a tuner: the display goes over to the neighborhood the dial comes to rest on (not to
  // each one it passes: nothing flickers by), and Surf then goes round that neighborhood's sites. Until it is first
  // turned, what is on is what is newest (above), and Surf goes round those.
  const [{ tuned, turn }, setPlace] = useState<{ tuned: string | null; turn: number }>({ tuned: null, turn: 0 });
  const station = tuned ? rings.find((r) => r.id === tuned) ?? null : null;
  const playing: Shown[] = station
    ? station.members.map((m) => {
        const news = feed.find((e) => e.name === m.name && e.kind !== 'guestbook');
        return { name: m.name, title: m.title ?? news?.title ?? null, at: m.updatedAt ?? news?.at ?? null, version: m.version ?? news?.version ?? null, id: news?.id };
      })
    : order.map((e) => ({ name: e.name, title: e.title ?? null, at: e.at, version: e.version ?? null, id: e.id }));
  const on = playing.length ? playing[turn % playing.length]! : null;
  // the row under the display is what is new, less the one the page opened on: it stays as it is whatever the dial
  // and Surf put on the display
  const others = order.slice(1);
  const tune = useCallback((ring: string | null) => setPlace((was) => (was.tuned === ring ? was : { tuned: ring, turn: 0 })), []);
  const surf = useCallback(() => setPlace((was) => ({ ...was, turn: was.turn + 1 })), []);

  return (
    <div className="cr-home">
      <div className="cr-home__inner">
        <header className="cr-home__top">
          <h1 className="cr-home__mark"><Mark /><span>noshi</span></h1>
          <button type="button" className="cr-home__box" onClick={openOmnibox}>
            <Icon name="search" size={16} />
            <span>Go anywhere on The New Internet</span>
            <kbd className="cr-kbd">⌘K</kbd>
          </button>
          <nav className="cr-acts" aria-label="Make and hold">
            {acts.map((a) => (
              <button key={a.label} type="button" className="cr-act" onClick={a.run}>
                <Icon name={a.icon} size={15} /><span>{a.label}</span>
              </button>
            ))}
          </nav>
        </header>

        <div className="cr-home__main">
          {webrings.isError && !rings.length ? <button className="cr-now__surf" onClick={() => void webrings.refetch()}>Couldn’t load webrings. Retry</button> : <HoodIndex rings={rings} waiting={webrings.isPending} height={height} showing={on?.name ?? null} follows={tuned === null} onTune={tune} />}

          <section className="cr-now" aria-label="On now">
            {on
              ? <Stage site={on}
                  where={[(station ?? rings.find((r) => r.members.some((m) => m.name === on.name)))?.title, !station && on.name === most && turn === 0 ? 'where you go most' : null]
                    .filter(Boolean).map((w, i) => (i === 0 && w !== 'where you go most' ? `in ${w}` : w)).join(', ') || null}
                  onSurf={playing.length > 1 ? surf : null} />
              : station ? (
                <div className="cr-now__shot cr-now__shot--none">
                  <div style={{ textAlign: 'center', padding: 20 }}>
                    <h2><a href={browseHref(station.id)}>{station.title}</a></h2>
                    <p>{station.unavailable ? 'The ring could not be loaded.' : station.requests.length
                      ? (station.requests.length === 1 ? '1 site is' : station.requests.length + ' sites are') + ' awaiting keeper approval.'
                      : 'No sites have joined yet.'}</p>
                    {station.unavailable && <button className="cr-now__surf" onClick={() => void webrings.refetch()}>Retry</button>}
                    <button className="cr-now__surf" onClick={() => tune(null)}>Back to latest</button>
                  </div>
                </div>
              ) : waiting || pages.isPending ? <><div className="cr-now__shot" aria-busy="true" /><div className="cr-now__foot" aria-hidden="true" /></>
                : newPages.length > 0 ? (
                  <PageStage file={newPages[pageTurn % newPages.length]!} onSurf={newPages.length > 1 ? () => setPageTurn((n) => n + 1) : null} />
                ) : <div className="cr-now__shot cr-now__shot--none"><p>Nothing has gone up yet. The first site could be yours.</p></div>}
          </section>
        </div>

        {/* the webring the dial rests on, every site of it: Surprise Me goes round these, and each is one press away */}
        {station && playing.length > 0 && (
          <section className="cr-home__section" aria-label={`The sites of ${station.title}`}>
            <h2><a href={browseHref(station.id)} title={`Open ${station.title}`}>{station.title}</a>, {playing.length} {playing.length === 1 ? 'site' : 'sites'}</h2>
            <div className="cr-tiles">
              {playing.map((s, i) => <Tile key={s.name} site={s} order={i + 1} on={s.name === on?.name} />)}
            </div>
          </section>
        )}

        {newPages.length > 0 && (
          <section className="cr-home__section" aria-label="New pages">
            <h2><a href={browseHref('about:files')} title="Every file, by kind">New pages</a></h2>
            <PageRow sites={recent} files={newPages} more={pages.hasNextPage} loading={pages.isFetchingNextPage} onMore={() => void pages.fetchNextPage()} />
          </section>
        )}

        {others.length > 0 && (
          <section className="cr-home__section" aria-label="New on the network">
            <h2>New on the network</h2>
            <div className="cr-tiles cr-tiles--row">
              {others.slice(0, 6).map((e) => <Tile key={e.id} site={{ name: e.name, title: e.title ?? null, at: e.at }} />)}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** noshi's mark: the brand's n in a rounded tile (web/brand/icon_n_white.svg), lamp white with the n in tarmac. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg className="cr-mark" width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true">
      <rect width="1024" height="1024" rx="230.4" fill="var(--lamp, #fff)" />
      <path
        transform="translate(176.0 851.4) scale(1.120)"
        d="M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L430 -486 A50 50 0 0 1 480 -436 L480 -30 A30 30 0 0 0 510 0 L570 0 A30 30 0 0 0 600 -30 L600 -436 A170 170 0 0 0 430 -606 L170 -606 A170 170 0 0 0 0 -436 L0 -30 A30 30 0 0 0 30 0 Z"
        fill="var(--tarmac, #0a0b0d)"
      />
    </svg>
  );
}

/** A page's title, from its own <title>, if it says one. */
function titleOf(html: string | null | undefined): string | null {
  const said = html?.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1];
  const title = said ? new DOMParser().parseFromString(said, 'text/html').documentElement.textContent?.trim() : '';
  return title || null;
}

/** Mount only near the viewport. Recursive pages load from their document URL,
 * while self-contained pages keep the offline preview and its still mode. */
export function PagePicture({ file, className, still, at, onTitle, bitcoin }: {
  file: FileEntry; className: string; still: boolean; bitcoin?: boolean;
  /** `once`: at once (the display); `near`: once it comes near; `row`: only while it is near the row's window (a
   *  row scrolled along keeps running no more pictures than it shows) */
  at: 'once' | 'near' | 'row';
  /** its own title, once it is known */
  onTitle?: (title: string | null, needsSite: boolean) => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const latched = useNear(box, at === 'once');
  const inRow = useInRow(box, at === 'row');
  const near = at === 'row' ? inRow : latched;
  const got = usePageFile(near ? file.id : null).data;
  const needsSite = useMemo(() => needsSiteTree(got?.text), [got?.text]);
  const body = useMemo(() => got && !needsSite ? fromBase64(got.base64) : undefined, [got, needsSite]);
  const src = useDocumentSource(file.id, body, bitcoin);
  const renderer = useLiveLitecoin() && !bitcoin && file.id === bawkRenderer && near;
  const files = useMemo<PreviewFiles | null>(
    () => (body && got && !src && !renderer && !needsOtherFiles(got.text)
      ? { 'index.html': { body, contentType: got.contentType } } : null),
    [got, body, src, renderer],
  );
  const [loaded, setLoaded] = useState('');
  const arrived = useArrived(box, !!files);
  const told = useRef(onTitle);
  useEffect(() => { told.current = onTitle; }, [onTitle]);
  useEffect(() => {
    if (got) told.current?.(renderer ? 'BAWK · Shared renderer' : titleOf(got.text), needsSite);
  }, [renderer, got, needsSite]);
  const api = useMemo(() => ({ self: { name: file.id, root: null, version: null, still }, answers: {} }), [file.id, still]);
  // Files also lists the router itself. Resolve its published version just
  // as a visit does, instead of running the loader inside a srcdoc.
  const router = !bitcoin && isSiteRouter(got?.text);
  const visible = renderer || src ? loaded === file.id : arrived;
  return (
    <span ref={box} className={`cr-pic ${router || visible ? 'is-in' : ''}`} inert>
      {router ? <Picture site={{ name: file.id, title: null, at: null }} className={className} still={still} at="once" />
        : renderer ? <RendererExample className={className} decorative onLoad={() => setLoaded(file.id)} />
        : src ? <RecursiveFrame src={src} className={className} title={`Page ${shortId(file.id)}`} decorative onLoad={() => setLoaded(file.id)} />
        : files && <SiteFrame files={files} page="index.html" label={`The page ${shortId(file.id)}, as it looks`} className={className} api={api} decorative />}
    </span>
  );
}

/** A page that loads a script from another file (`<script src="game.js">`, `/content/<id>`): not one inline or in a
 *  data: URL. Drawn from its own file alone, it would be blank. */
export const needsOtherFiles = (html: string | null | undefined): boolean =>
  !!html && /<script\b[^>]*\bsrc\s*=\s*["']?(?!data:)[^"'\s>]/i.test(html);

/** When a file was inscribed, as the feed says it of a site. */
const madeAt = (file: FileEntry): string => new Date(file.time * 1000).toISOString();

/** The newest page, large, where no site has gone up yet: what it is, when, and Visit; Surprise Me puts the next on. */
function PageStage({ file, onSurf }: { file: FileEntry; onSurf: (() => void) | null }) {
  const [now] = useState(Date.now);
  const { copied, copy } = useCopy();
  const [title, setTitle] = useState<{ id: string; title: string | null; needsSite: boolean } | null>(null);
  const named = title?.id === file.id ? title.title : null;
  const blocked = title?.id === file.id && title.needsSite;
  const href = title?.id === file.id && !blocked ? browseHref(file.id) : undefined;
  return (
    <>
      <a className="cr-now__shot" href={href} aria-label={named ?? 'Page preview'}>
        {blocked ? 'Waiting for site files' : <PagePicture key={file.id} file={file} className="cr-now__site" still={REAL} at="once" onTitle={(t, needsSite) => setTitle({ id: file.id, title: t, needsSite })} />}
      </a>
      <div className="cr-now__foot">
        <div className="cr-now__text">
          <h2>{named ?? 'A page'}</h2>
          <p className="cr-dim cr-now__about">
            <button type="button" className="cr-now__id" onClick={() => copy(file.id)} title="Copy its id">{copied ? 'Copied' : shortId(file.id)}</button>
            <span>a page inscribed {ago(madeAt(file), now) ?? ''}, block {file.height.toLocaleString('en-US')}</span>
          </p>
        </div>
        <div className="cr-now__do">
          {onSurf && (
            <button type="button" className="cr-now__surf" onClick={onSurf} title="Put the next page on">
              <Icon name="shuffle" size={15} /><span>Surprise Me</span>
            </button>
          )}
          {href && <a className="cr-now__visit" href={href}>Visit</a>}
        </div>
      </div>
    </>
  );
}

/** The element is near the window of the row it scrolls in (`.cr-tiles--scroll`), or of the page (Files' grid),
 *  now: true and false as it comes and goes. */
function useInRow(el: React.RefObject<Element | null>, on: boolean): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = el.current;
    if (!on || !node) return;
    const seen = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)),
      node.closest('.cr-tiles--scroll') ? { root: node.closest('.cr-tiles--scroll'), rootMargin: ROW_AHEAD } : { root: node.closest('.cr-home'), rootMargin: '40% 0px' });
    seen.observe(node);
    return () => seen.disconnect();
  }, [el, on]);
  return near;
}

/** A published site's loader and entry file are both HTML. Show one complete
 * site at the first match, keeping unrelated HTML in its original order. */
export function pageCards(files: FileEntry[], sites: Shown[], targets: (Target | undefined)[]) {
  const byId = new Map<string, Shown>();
  const paths = new Map<string, string>();
  targets.forEach((t, i) => {
    if (t?.kind !== 'site' || !t.ids.root || !t.ids.file || t.missing) return;
    byId.set(t.ids.root, sites[i]!);
    for (const [path, id] of Object.entries(t.tree ?? {})) {
      if (!paths.has(id) && id !== t.ids.file && /\.html?$/i.test(path)) paths.set(id, formatLocation(sites[i]!.name, path));
    }
    if (!byId.has(t.ids.file)) byId.set(t.ids.file, sites[i]!);
  });
  const seen = new Set<string>();
  return files.flatMap<{ file: FileEntry; site?: Shown; location?: string }>((file) => {
    const site = byId.get(file.id);
    const location = paths.get(file.id);
    if (!site) return location ? [{ file, location }] : [{ file }];
    if (seen.has(site.name)) return [];
    seen.add(site.name);
    return [{ file, site }];
  });
}

/**
 * The newest pages as a row that scrolls along, as far back as there are pages: more are asked for as its end
 * comes near. Each picture runs only while it is near what the row shows.
 */
function PageRow({ files, sites, more, loading, onMore }: { files: FileEntry[]; sites: Shown[]; more: boolean; loading: boolean; onMore: () => void }) {
  // Share the stage and site tiles' cached resolutions. Never resolve every raw file.
  const backend = useBackend();
  const targets = useQueries({
    queries: sites.map(({ name }) => ({
      queryKey: qk.target(name), queryFn: () => backend.resolve({ input: name }), staleTime: 5_000, retry: false,
    })),
  });
  const cards = pageCards(files, sites, targets.map((q) => q.data));
  const row = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const ask = useRef(onMore);
  useEffect(() => { ask.current = onMore; }, [onMore]);
  useEffect(() => {
    const node = end.current;
    if (!node || !more || loading) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) ask.current();
    }, { root: row.current, rootMargin: '0px 100%' });
    seen.observe(node);
    return () => seen.disconnect();
  }, [more, loading, files.length]);
  // a wheel turned up and down goes along the row, as a trackpad's sideways swipe does
  const wheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const r = row.current;
    if (!r || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) return;
    const room = r.scrollWidth - r.clientWidth;
    if ((e.deltaY > 0 && r.scrollLeft < room) || (e.deltaY < 0 && r.scrollLeft > 0)) r.scrollLeft += e.deltaY;
  };
  return (
    <div ref={row} className="cr-tiles cr-tiles--scroll" onWheel={wheel}>
      {cards.map(({ file, site, location }) => site
        ? <Tile key={site.name} site={site} />
        : <PageTile key={file.id} file={file} location={location} />)}
      <span ref={end} className="cr-tiles__end" aria-hidden="true">{loading ? '…' : ''}</span>
    </div>
  );
}

/** A page inscribed as a file, small and still: its title (or that it is a page), its id and when. */
function PageTile({ file, location }: { file: FileEntry; location: string | undefined }) {
  const [now] = useState(Date.now);
  const [raw, setRaw] = useState<{ title: string | null; needsSite: boolean } | null>(null);
  const when = ago(madeAt(file), now);
  const linked = usePageFile(location ? file.id : null).data;
  // Keep incomplete components in Files. Once the version lands, pageCards
  // replaces the raw entry with its complete site or interior page.
  if (!location && raw?.needsSite) return null;
  const label = linked ? titleOf(linked.text) : raw?.title ?? null;
  return (
    <a className="cr-tile" href={location || raw ? browseHref(location ?? file.id) : undefined}>
      <div className="cr-tile__shot">
        {/* Keep the title visible while the sandbox loads. */}
        <span className="cr-tile__said" aria-hidden="true">{label ?? (raw ? 'Untitled page' : 'A page')}</span>
        {location
          ? <Picture site={{ name: location, title: label, at: null }} className="cr-tile__frame" still at="near" />
          : <PagePicture file={file} className="cr-tile__frame" still at="row" onTitle={(title, needsSite) => setRaw({ title, needsSite })} />}
      </div>
      <div className="cr-tile__text">
        <b>{label ?? (raw ? 'Untitled page' : 'A page')}</b>
        <span className="cr-dim">{shortId(file.id)}{when ? `, ${when}` : ''}</span>
      </div>
    </a>
  );
}

/** A site of more files than this has no picture: a picture fetches the whole page, and an inscribed site can be large. */
const PICTURE_FILES = 40;

/**
 * A site's files, once it is resolved: what its picture is drawn from. Nothing is asked for while `name` is null, nor
 * for a site too large to fetch just to look at (its place stays empty, under its name).
 */
export function useSitePicture(name: string | null) {
  const target = useTarget(name);
  const t = target.data;
  const tree = t?.kind === 'site' && t.version && !t.missing && Object.keys(t.tree ?? {}).length <= PICTURE_FILES ? t.tree : undefined;
  const { files, error } = usePageFiles(tree);
  const page = t?.path ?? 'index.html';
  const src = useDocumentSource(tree?.[page], files?.[page]?.body, t?.chain === 'bitcoin', t?.ids.root);
  const unavailable = !!name && (!!error || target.isError || (!!t && !tree));
  return { files, page, src, unavailable };
}

/**
 * A site's picture: its own page in a frame. It is loaded when it comes near the window (the stage's at once), and
 * shown when the page has drawn; until then the place it will fill shows (arrive.ts), never a white box.
 */
function Picture({ site: e, className, still, at, onArrived }: {
  site: Shown; className: string; still: boolean; at: 'once' | 'near';
  /** Its page has drawn. */
  onArrived?: () => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const near = useNear(box, at === 'once');
  const { files, page, src, unavailable } = useSitePicture(near ? e.name : null);
  const [loaded, setLoaded] = useState('');
  const previewed = useArrived(box, !!files && !src);
  const arrived = src ? loaded === src : previewed || unavailable;
  const said = useRef(onArrived);
  useEffect(() => { said.current = onArrived; }, [onArrived]);
  useEffect(() => {
    if (arrived) said.current?.();
  }, [arrived]);
  // the same object from one render to the next: the frame loads its page again whenever it is given a new one
  const api = useMemo(() => ({ self: { name: e.name, root: null, version: null, still }, answers: {} }), [e.name, still]);
  return (
    <span ref={box} className={`cr-pic ${arrived ? 'is-in' : ''}`} inert>
      {src ? <RecursiveFrame src={src} title={e.title ?? e.name} className={className} decorative onLoad={() => setLoaded(src)} />
        : unavailable ? <span className="cr-preview-error">Preview unavailable</span>
        : files && <SiteFrame files={files} page={page} label={`${e.title ?? e.name}, as it looks now`} className={className} api={api} decorative />}
    </span>
  );
}

/**
 * The site among `names` that `visited` (locations, as the history keeps them) has most often; null when none of them
 * was visited twice: one visit says nothing about where someone goes.
 */
export function mostVisited(visited: string[], names: string[]): string | null {
  const counts = new Map<string, number>();
  for (const location of visited) {
    const name = location.toLowerCase().split(/[/?#]/)[0]!;
    if (names.includes(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [name, n] of counts) if (n >= 2 && n > (best ? counts.get(best)! : 0)) best = name;
  return best;
}

/** Fewer neighborhoods than this are a plain list: a drum of three would show each of them several times over. */
const DRUM_FROM = 6;
/** The dial's rows while the neighborhoods are on their way: shapes of names, which it turns as it will the names. */
const GHOSTS: DrumRow[] = Array.from({ length: 13 }, (_, n) => ({ key: `ghost-${n}`, label: `${48 + ((n * 37) % 34)}%`, ghost: true }));

const ringCount = (r: Webring) => r.unavailable ? '—' : r.requests.length ? r.members.length + ' · ' + r.requests.length + ' pending' : String(r.members.length);

/** The neighborhoods as an index of their names, each with how many sites it holds: on a drum that turns, when
 *  there are enough of them to go round one (drum.tsx). */
function HoodIndex({ rings, waiting, height, showing, follows, onTune }: {
  rings: Webring[];
  /** The neighborhoods have not been said yet: the dial's place is kept for it. */
  waiting: boolean;
  height: number | null;
  /** The site on the display. */
  showing: string | null;
  /** The dial stands at the display's neighborhood and turns to follow it: until the person has turned it. */
  follows: boolean;
  /** The dial has come to rest on another neighborhood: the display goes over to it. */
  onTune: (ring: string) => void;
}) {
  // a neighborhood under the pointer or the keys is opened ahead (ahead.ts)
  const loadAhead = useAhead();
  const hoods = rings.filter((r) => r.neighborhood);
  // none yet (mainnet, so far): the dial stands where it will be, empty, so the page keeps its shape
  const none = !waiting && hoods.length === 0;
  const has = (r: Webring) => showing !== null && r.members.some((m) => m.name === showing);
  const stands = Math.max(0, hoods.findIndex(has));
  // the neighborhood the dial comes to rest on is tuned in, at once. So that it is there at once: each one's first
  // site is asked for the moment it comes to the middle, and where the dial rests, so are the sites the next turn
  // either way would put on
  const chose = (i: number, resting: boolean) => {
    const ring = hoods[i]!;
    if (ring.members[0]) loadAhead(ring.members[0].name);
    if (!resting) return;
    onTune(ring.id);
    loadAhead(ring.id);
    for (const by of [1, -1, 2, -2]) {
      const first = hoods[(i + by + hoods.length) % hoods.length]?.members[0];
      if (first) loadAhead(first.name);
    }
  };
  const sites = hoods.reduce((n, r) => n + r.members.length, 0);
  return (
    <section className="cr-hoods" aria-label="Webrings">
      {/* its heading is the way to all of them (the webrings' page), with how much there is beside it */}
      <header className="cr-hoods__head">
        <h2><a href={browseHref('about:rings')} title="Every webring">Webrings</a></h2>
        <span>{none ? 'none yet' : `${sites} sites`}{height !== null ? `, block ${height.toLocaleString('en-US')}` : ''}</span>
      </header>
      {none ? (
        <div className="cr-hoods__none" aria-hidden="true">
          <Drum label="Webrings" rows={GHOSTS} onOpen={() => {}} onChoose={() => {}} />
        </div>
      ) : waiting || hoods.length >= DRUM_FROM ? (
        // the same dial before and after the names come: it keeps where it was turned to
        <Drum label="Webrings" rows={waiting ? GHOSTS : hoods.map((r) => ({ key: r.id, label: r.title, detail: ringCount(r) }))}
          at={follows && !waiting ? stands : undefined} onOpen={(i) => { if (!waiting) browseTo(hoods[i]!.id); }}
          onChoose={(i, resting) => { if (!waiting) chose(i, resting); }} />
      ) : (
        <div className="cr-hoods__list">
          {hoods.map((r) => (
            <a key={r.id} className="cr-hood" data-ring={r.id} href={browseHref(r.id)}
              onPointerEnter={() => loadAhead(r.id)} onFocus={() => loadAhead(r.id)}>
              <span className="cr-hood__name">{r.title}</span>
              <span className="cr-dim">{ringCount(r)}</span>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

/** A site as the stage and the tiles are given it. */
export interface Shown { name: string; title: string | null; at: string | null; version?: number | null; /** its newest version's record */ id?: string }

/** A site, large, with its name, the record it is (short, copied whole at a press), where it is from, and what to do:
 *  Visit, and Surf (the next of what is on). */
function Stage({ site: e, where, onSurf }: { site: Shown; where: string | null; onSurf: (() => void) | null }) {
  const [now] = useState(Date.now);
  const { copied, copy } = useCopy();
  // When the display goes over to another site, the picture of the one before stays as it is until the new one's
  // has drawn, and gives way to it at once: the display is never empty between two sites, and nothing fades or dims.
  const [drawn, setDrawn] = useState<string | null>(null);
  const [before, setBefore] = useState<Shown | null>(null);
  const [showing, setShowing] = useState(e);
  if (showing.name !== e.name) {
    setBefore(drawn === showing.name ? showing : before);
    setShowing(e);
  }
  const pictures = before && before.name !== e.name && drawn !== e.name ? [before, e] : [e];
  const about = [shortId(e.name), where, e.version && e.version > 1 ? `version ${e.version}` : null, ago(e.at, now)].filter(Boolean).join(', ');
  // who made it: their page, by the name they're known by, when that isn't this site's own
  const owner = useTarget(e.name).data?.owner;
  const by = owner?.name && owner.name !== e.name ? owner : null;
  return (
    <>
      <a className="cr-now__shot" href={browseHref(e.name)} aria-label={`Visit ${e.title ?? e.name}`}>
        {/* Previews are inert. Visit opens a separate interactive document. */}
        {pictures.map((site) => (
          <Picture key={site.name} site={site} className="cr-now__site" still={REAL} at="once" onArrived={() => setDrawn(site.name)} />
        ))}
      </a>
      <div className="cr-now__foot">
        <div className="cr-now__text">
          <h2>{e.title ?? e.name}</h2>
          <p className="cr-dim cr-now__about">
            {e.id && /^[0-9a-f]{64}i\d+$/.test(e.id) && <button type="button" className="cr-now__id" onClick={() => copy(e.id!)} title="Copy its record’s id">{copied ? 'Copied' : shortId(e.id)}</button>}
            <span>{about}</span>
            {by && <span>, by <a className="cr-now__by" href={browseHref(by.address)}>{by.name}</a></span>}
          </p>
        </div>
        <div className="cr-now__do">
          {onSurf && (
            <button type="button" className="cr-now__surf" onClick={onSurf} title="Put the next site on">
              <Icon name="shuffle" size={15} /><span>Surprise Me</span>
            </button>
          )}
          <a className="cr-now__visit" href={browseHref(e.name)}>Visit</a>
        </div>
      </div>
    </>
  );
}

/** A site as it looks now, small and still, with its name; `order` is its place in a ring, `on` that it is the one on
 *  the display. */
export function Tile({ site: e, order, on }: { site: Shown; order?: number; on?: boolean }) {
  const [now] = useState(Date.now);
  const when = ago(e.at, now);
  return (
    <a className={`cr-tile${on ? ' is-on' : ''}`} href={browseHref(e.name)} aria-current={on || undefined}>
      <div className="cr-tile__shot">
        <Picture site={e} className="cr-tile__frame" still at="near" />
      </div>
      <div className="cr-tile__text">
        <b>{order ? `${order}. ` : ''}{e.title ?? e.name}</b>
        <span className="cr-dim">{shortId(e.name)}{when ? `, ${when}` : ''}</span>
      </div>
    </a>
  );
}
