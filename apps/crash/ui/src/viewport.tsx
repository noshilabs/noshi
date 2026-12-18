// crash-ui — the page, edge to edge. A site fills the window as its owner made it, and it is the same page whatever
// the network:
//
//   on a real network (mainnet, testnet, the playground) the site is somebody's inscriptions, served from an origin
//   of its own (Target.url, nisite://<host>/, the Rust side's sitehost) in the desktop interface's frame for it
//   (useSiteFrame: sandboxed with scripts, its own storage and forms; never the app's origin, never a popup, never the
//   window's own navigation). A link inside it moves it by itself, and the bar follows without loading it again.
//
//   Shells without a site origin draw the site's files in the sandboxed preview (ui/preview.tsx).
//
// Either way the rules of a change of place are the same (Viewport). The start page is Home. Every other place (a
// name nobody holds, search, the browser's other about: pages, view-source:, guestbook:) is still the desktop
// interface's Browse, on a sheet, until it has a page of its own here.

import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BackendError, type Target } from '@ni/backend/types';
import { useBackend } from '@ni/app/backend';
import { browseTo, routeLocation, START } from '@ni/app/browse';
import { qk, useGuestbook, usePageFiles, useTarget } from '@ni/app/data';
import { useRoute } from '@ni/app/router';
import { onBrowserCommand, usePlaces } from '@ni/app/session';
import { innerPage, parseLocation, siblingLocation } from '@ni/lib/location';
import { siteApi } from '@ni/lib/siteapi';
import { usePlatform } from '@ni/app/platform';
import { bawkPage, bawkRenderer } from './bawk';
import { RecursiveFrame, RendererExample, useDocumentSource, useLiveLitecoin } from './recursive';
import { SiteFrame } from '@ni/ui/preview';
import { guestbookSite } from '@ni/screens/Guestbook';
import { useArrived } from './arrive';
import { Browse, useSiteFrame } from '@ni/screens/Browse';
import { CodePlace, FilesPage, isCode, isPage } from './files';
import { HelpPage } from './help';
import { APP_ORIGIN, APP_PLACE, AppFrame } from './appframe';
import { Home } from './home';
import { PersonPage } from './person';
import { RingPage, RingsPage } from './ring';

/** The place on screen: the route's, or under a component's panel the page it was opened from. */
export function useHere(): string {
  const route = useRoute();
  const places = usePlaces();
  return routeLocation(route) || places.entries[places.index] || START;
}

/** A page noshi draws as its own, in the start page's look: a webring's page, the list of them all, the files, Help,
 *  and a person's (what an address holds). */
export const ownPage = (here: string, t: Target | undefined): boolean =>
  here === 'about:rings' || here === 'about:files' || here === 'about:help' || (here === APP_PLACE && !!APP_ORIGIN) || t?.kind === 'ring' || t?.kind === 'address'
  || codePlace(t);

/** An inscription of code or text opened as a place (a script, a stylesheet, JSON, a protocol's message, plain text):
 *  shown as its code, colored, as the Files viewer shows it, never run. */
export const codePlace = (t: Target | undefined): boolean =>
  !!t && !t.missing && (t.kind === 'inscription' || t.kind === 'file') && !!t.ids.file && isCode(t.contentType ?? '');

/** A site the shell draws itself, edge to edge: its newest (or pinned) version, and a page that is there; and a page
 *  inscribed on its own (an HTML inscription, by its id or a name that points at it), which is a site of one page. */
export const fullBleed = (t: Target | undefined): boolean =>
  !!t && !t.missing && ((t.kind === 'site' && (!!t.version || (!!t.tree && isPage(t.contentType ?? '')))) || (t.kind === 'inscription' && !!t.tree && isPage(t.contentType ?? '')));

/** What the page area shows for a place: `waits` when it is a framed page, which isn't there until it has drawn. */
interface View { key: string; node: ReactNode; waits: boolean }

/**
 * The page area: the page on screen, and over it the next one, unseen until it has drawn. The page on screen stays
 * while a place is being looked up and while a site's page is loading and drawing (with a thin line at the top that
 * says something is coming); then the new page takes its place, whole, in one frame. There is no moment between two
 * pages when the area is empty, and nothing is kept once it is off the screen.
 *
 * The page it replaces stays under it for two frames more, covered, and then goes. A framed page that is taken out
 * of the document can vanish a frame before what replaces it is painted, and where it was is white for that frame
 * (measured: one change in three from the start page, tools/flash-bench.mjs). Under the new page nobody sees it go.
 *
 * The layers keep their order in the document (the page that goes, the page on screen, the next): a frame that is
 * moved in the document loads again from nothing, so a page that changed place beside its neighbor would go blank.
 */
export function Viewport() {
  const here = useHere();
  const route = useRoute();
  const target = useTarget(here);
  const t = target.data;
  const draft = !!route.query.get('draft');
  const live = useLiveLitecoin();
  // Raw delegated fragments lack an HTML tree. On the web all other
  // recursive HTML, including BAWK, uses the same detection as the cards.
  const { webLive } = usePlatform();
  const bawk = webLive && t?.tree ? null : bawkPage(t, live);
  const renderer = live && t?.kind === 'inscription' && t.chain !== 'bitcoin' &&
    t.ids.file === bawkRenderer && !t.ids.root && !t.missing;
  // Each time the place changes is a visit of its own (a page that drew last time has not drawn this time), unless
  // the site's frame went there by itself: a link inside it. Then it is the same visit, in the same frame.
  const [followed, setFollowed] = useState<string | null>(null);
  const [visit, setVisit] = useState({ here, n: 0 });
  if (visit.here !== here) setVisit({ here, n: followed === here ? visit.n : visit.n + 1 });
  // the site itself, not a view of it (its source, its guestbook): those are Browse's
  const itself = innerPage(here) === here;
  // the site whose page has drawn, and the page on screen
  const [arrived, setArrived] = useState<string | null>(null);
  const [on, setOn] = useState<View | null>(null);
  const [gone, setGone] = useState<View | null>(null);
  // Reload (⌘R, Go › Reload): a page on a sheet is Browse's, which hears it itself. Any other page asks the network
  // again for what it shows, and a framed one (a site, the Market) is a visit of its own: loaded again from nothing,
  // under the page on screen until it has drawn, as any change of place is
  const qc = useQueryClient();
  const onKey = useRef<string | undefined>(undefined);
  useEffect(() => { onKey.current = on?.key; }, [on?.key]);
  useEffect(() => onBrowserCommand((c) => {
    if (c === 'stop' || onKey.current?.startsWith('sheet:')) return;
    void qc.invalidateQueries();
    setVisit((v) => ({ ...v, n: v.n + 1 }));
  }), [qc]);
  useEffect(() => {
    if (!gone) return undefined;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setGone((g) => (g === gone ? null : g)));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [gone]);

  const next: View | null = here === START ? { key: 'home', node: <Home />, waits: false }
    : here === 'about:rings' ? { key: 'rings', node: <RingsPage />, waits: false }
    : here === 'about:files' ? { key: 'files', node: <FilesPage />, waits: false }
    : here === 'about:help' ? { key: 'help', node: <HelpPage />, waits: false }
    : here === APP_PLACE && APP_ORIGIN ? { key: `app:${visit.n}`, node: <AppFrame origin={APP_ORIGIN} label="Market" place={APP_PLACE} said={`app:${visit.n}`} onArrived={setArrived} />, waits: true }
    : target.isPending && !draft ? null
    : t?.kind === 'ring' ? { key: `ring:${here}`, node: <RingPage target={t} />, waits: false }
    : t?.kind === 'address' ? { key: `person:${here}`, node: <PersonPage target={t} />, waits: false }
    : itself && !draft && (bawk || renderer) ? { key: `site:bawk:${visit.n}`, node: <BawkFrame target={t!} src={bawk} said={`site:bawk:${visit.n}`} onArrived={setArrived} />, waits: true }
    : itself && codePlace(t) ? { key: `code:${here}`, node: <CodePlace target={t!} />, waits: false }
    : draft || !itself || !fullBleed(t) ? { key: `sheet:${here}`, node: <div className="cr-sheet"><Browse location={here} /></div>, waits: false }
    : t!.url ? { key: `site:${visit.n}`, node: <SiteByOrigin target={t!} url={t!.url} location={here} said={`site:${visit.n}`} onArrived={setArrived} onFollow={setFollowed} />, waits: true }
    : { key: `site:${visit.n}`, node: <SiteByFiles target={t!} location={here} said={`site:${visit.n}`} onArrived={setArrived} />, waits: true };

  const drawn = !!next && (!next.waits || arrived === next.key);
  if (next && drawn && on?.key !== next.key) {
    setOn(next);
    setGone(on);
  }
  const coming = next && next.key !== on?.key ? next : null;
  // the old web is asked about only while a site is the page on screen: a picture of a page elsewhere (Home's tiles,
  // Files') that sends itself there as it loads is refused without a word (sitehost.rs, ASKS)
  const backend = useBackend();
  const siteOn = !!on && on.key.startsWith('site:');
  useEffect(() => {
    void backend.oldWebAsks({ on: siteOn }).catch(() => {});
  }, [backend, siteOn]);
  return (
    <>
      {gone && gone.key !== on?.key && gone.key !== coming?.key && <div key={gone.key} className="cr-layer cr-layer--gone" inert>{gone.node}</div>}
      {on && <div key={on.key} className="cr-layer cr-layer--on" inert={!!coming}>{on.key === next?.key ? next.node : on.node}</div>}
      {coming && <div key={coming.key} className="cr-layer cr-layer--next">{coming.node}</div>}
      {!on && !coming && <div className="cr-center" aria-busy="true"><div className="cr-loading"><span className="cr-loading__some" /></div></div>}
      {!drawn && (on || coming) && <div className="cr-progress" aria-hidden="true" />}
    </>
  );
}

// Run the original recursive document in an opaque frame. No wallet bridge,
// shared origin, top navigation or popup permissions. The id stays in the URL.
function BawkFrame({ target, src, said, onArrived }: {
  target: Target; src: string | null; said: string; onArrived: (key: string) => void;
}) {
  useVisit(target);
  return (
    <div className="cr-framebox is-in" data-place={target.location}>
      {src ? <RecursiveFrame className="cr-frame" src={src} title="BAWK" onLoad={() => onArrived(said)} />
        : <RendererExample className="cr-frame" onLoad={() => onArrived(said)} />}
    </div>
  );
}

/** History, on this computer only, as the desktop's browser keeps it. */
function useVisit(t: Target): void {
  const backend = useBackend();
  const qc = useQueryClient();
  useEffect(() => {
    backend.recordVisit({ location: t.location, title: t.title ?? t.location })
      .then(() => qc.invalidateQueries({ queryKey: qk.visits }), () => {});
  }, [t.location, t.title, backend, qc]);
}

/**
 * A site on a real network: its page from its own origin, in the desktop interface's frame for it. It has drawn when
 * that frame has loaded. Where the frame goes by itself is told to the Viewport first (`onFollow`), which keeps this
 * same frame for the new place.
 */
function SiteByOrigin({ target: t, url, location, said, onArrived, onFollow }: {
  target: Target; url: string; location: string; said: string; onArrived: (key: string) => void; onFollow: (location: string) => void;
}) {
  useVisit(t);
  const frame = useSiteFrame(url, location, false, onFollow);
  const element = frame.element?.(`${t.title ?? t.location}, ${t.location}`) ?? null;
  // once it has loaded it is the page on screen; it stays so while a link inside it loads the next
  const [loaded, setLoaded] = useState(false);
  if (element && !frame.busy && !loaded) setLoaded(true);
  useEffect(() => {
    if (loaded) onArrived(said);
  }, [loaded, onArrived, said]);
  return <div className={`cr-framebox ${loaded ? 'is-in' : ''}`} data-place={location}>{element}</div>;
}

/** A site rendered from its files. Show load errors even when there is no frame to signal arrival. */
function SiteByFiles({ target: t, location, said, onArrived }: { target: Target; location: string; said: string; onArrived: (key: string) => void }) {
  useVisit(t);
  const { files, error } = usePageFiles(t.tree);
  const book = useGuestbook(guestbookSite(t)).data;
  const api = useMemo(() => siteApi(t, book), [t, book]);
  const parsed = useMemo(() => parseLocation(location), [location]);
  const hash = parsed.kind === 'name' ? parsed.hash : '';
  // the frame is shown when the page in it has drawn (arrive.ts): until then the stage's color stands, not a blank
  const frame = useRef<HTMLDivElement>(null);
  const page = t.path ?? 'index.html';
  const src = useDocumentSource(t.tree?.[page], files?.[page]?.body, t.chain === 'bitcoin', t.ids.root);
  const arrived = useArrived(frame, !!files && !src);
  useEffect(() => {
    if (arrived || error) onArrived(said);
  }, [arrived, error, onArrived, said]);

  if (error) return <div className="cr-center cr-center--said"><p>{t.location} didn't load: {BackendError.from(error).message}</p></div>;
  // while its files come, the page before it is what shows (Viewport)
  if (!files) return null;
  return (
    <div ref={frame} className={`cr-framebox ${src || arrived ? 'is-in' : ''}`} data-place={location}>
    {src ? (
      <RecursiveFrame title={t.title ?? t.location} className="cr-frame" src={src + hash} onLoad={() => onArrived(said)} />
    ) : <SiteFrame
      className="cr-frame"
      files={files}
      page={page}
      hash={hash}
      api={api}
      label={`${t.title ?? t.location}, ${t.location}`}
      whole
      onOpenPath={(path, h) => browseTo(siblingLocation(t.location, path) + h)}
      onGo={(link) => browseTo(link)}
      onExternal={() => {}}
    />}
    </div>
  );
}
