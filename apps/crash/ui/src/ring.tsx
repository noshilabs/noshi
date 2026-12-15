// crash-ui — the webrings, as noshi's own pages (the start page's look: home.tsx).
//
//   RingPage    one webring: where you are (Home, Webrings, this ring), what it is and who keeps it, and then its
//               sites, every one as a picture in the ring's order, across the whole page. It is not the start page
//               again: no site on a stage, no index of neighborhoods beside it. Surf, Join, Leave and the keeper's
//               tools (the sites asking, the list, Rename, Add a Site) are the desktop interface's own, unchanged.
//   RingsPage   every webring: the neighborhoods first, each with a few of its sites as pictures, then the rest.
//
// Getting back is never more than one press: the trail at the top (Webrings is every ring) and the bar's Back.

import { listsSite } from '@ni/lib/rings';
import type { Target, Webring } from '@ni/backend/types';
import { browseHref, START, useSurf } from '@ni/app/browse';
import { useSites, useWebrings } from '@ni/app/data';
import { useDialogs } from '@ni/app/dialogs';
import { shortId } from '@ni/lib/ids';
import { JoinButton, JoinRequests, Listed } from '@ni/screens/StartPage';
import { Tile } from './home';
import { Icon } from './icons';

/** The trail from Home to here: each step but the last goes back to it. */
export function Trail({ steps }: { steps: { label: string; to?: string }[] }) {
  return (
    <nav className="cr-trail" aria-label="You are here">
      {steps.map((s, i) => (
        <span key={s.label} className="cr-trail__step">
          {i > 0 && <Icon name="forward" size={11} className="cr-trail__gap" />}
          {s.to ? <a href={browseHref(s.to)}>{s.label}</a> : <span aria-current="page">{s.label}</span>}
        </span>
      ))}
    </nav>
  );
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function RingPage({ target: t }: { target: Target }) {
  const { data: rings, isError, refetch } = useWebrings();
  const sites = useSites().data ?? [];
  const dialogs = useDialogs();
  const { surf, busy } = useSurf();
  const ring = rings?.find((r) => r.id === t.ids.ring);
  if (ring?.unavailable || (isError && !rings)) return <button className="cr-now__surf" onClick={() => void refetch()}>Couldn’t load this ring. Retry</button>;
  if (!ring) {
    return (
      <div className="cr-home cr-ring"><div className="cr-home__inner">
        <Trail steps={[{ label: 'Home', to: START }, { label: 'Webrings', to: 'about:rings' }, { label: t.title ?? 'A webring' }]} />
        <p className="cr-dim" aria-busy={!rings}>{rings ? 'This webring is not on the network any more.' : 'Looking up the webring…'}</p>
      </div></div>
    );
  }
  const members = ring.members.filter((m) => m.site || m.version !== null);
  // your sites in it, and the ones that asked and wait for its keeper
  const inIt = sites.filter((s) => listsSite(ring.members, s));
  const asking = sites.filter((s) => listsSite(ring.requests, s));

  return (
    <div className="cr-home cr-ring">
      <div className="cr-home__inner">
        <Trail steps={[{ label: 'Home', to: START }, { label: 'Webrings', to: 'about:rings' }, { label: ring.title }]} />

        <div className="cr-ring__main">
          <header className="cr-ring__head">
            <div>
              <h1>{ring.title}</h1>
              <p className="cr-dim">
                A webring of {count(ring.members.length, 'site')}, each linking to the next, kept by{' '}
                {ring.mine ? 'you' : ring.owner.name ? <a href={browseHref(ring.owner.name)}>{ring.owner.name}</a> : shortId(ring.owner.address)}.
              </p>
            </div>
            {/* the desktop interface's own buttons, in its dark finish */}
            <div className="cr-ring__do cr-lent">
              <button type="button" className="cr-now__visit" disabled={busy || !ring.members.length} onClick={() => void surf({ ring: ring.id })}>
                <Icon name="shuffle" size={15} /><span>Surf this ring</span>
              </button>
              <JoinButton ring={ring} size="md" />
              {inIt.map((s) => (
                <button key={s.id} type="button" className="cr-now__surf" onClick={() => dialogs.open({ kind: 'publish', siteId: s.id, leave: [ring.id] })}>
                  Leave with {s.name ?? s.title}…
                </button>
              ))}
            </div>
          </header>
          {ring.requests.length > 0 && <p className="cr-ring__note">{count(ring.requests.length, 'request')} awaiting keeper approval.</p>}
          {asking.length > 0 && !ring.mine && (
            <p className="cr-ring__note">You asked to join with {asking.map((s) => s.name ?? s.title).join(', ')}: you're in once {ring.owner.name ?? 'its keeper'} adds you.</p>
          )}

          {members.length > 0 ? (
            <section className="cr-home__section" aria-label="Every site in the ring">
              <div className="cr-tiles cr-tiles--ring">
                {members.map((m, i) => (
                  <Tile key={m.name} site={{ name: m.name, title: m.title, at: m.updatedAt }} order={i + 1} />
                ))}
              </div>
            </section>
          ) : (
            <p className="cr-ring__note">No sites have joined yet. Both the site and the keeper must list each other.</p>
          )}

          {ring.mine && (
            <section className="cr-ring__keeper cr-lent" aria-label="Keeping the ring">
              {ring.requests.length > 0 && <JoinRequests ring={ring} />}
              <Listed ring={ring} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** A webring in the list of them all: its name, how many sites, and a few of them as pictures. */
function RingRow({ ring: r }: { ring: Webring }) {
  const { surf, busy } = useSurf();
  const shown = r.members.filter((m) => m.site || m.version !== null).slice(0, 4);
  return (
    <li className="cr-rings__row">
      <div className="cr-rings__text">
        <a className="cr-rings__name" href={browseHref(r.id)}>{r.title}</a>
        <span className="cr-dim">{r.unavailable ? 'Unavailable' : count(r.members.length, 'site')}{r.requests.length > 0 && ' · ' + r.requests.length + ' pending'}{r.mine ? ', yours' : r.owner.name ? `, kept by ${r.owner.name}` : ''}</span>
        <button type="button" className="cr-now__surf cr-rings__surf" disabled={busy || !r.members.length} onClick={() => void surf({ ring: r.id })}>
          <Icon name="shuffle" size={14} /><span>Surf it</span>
        </button>
      </div>
      <div className="cr-rings__sites">
        {shown.map((m) => <Tile key={m.name} site={{ name: m.name, title: m.title, at: null }} />)}
        {!r.unavailable && shown.length === 0 && <p className="cr-dim">No sites yet.</p>}
      </div>
    </li>
  );
}

export function RingsPage() {
  const { data: rings, isError, refetch } = useWebrings();
  const dialogs = useDialogs();
  const hoods = (rings ?? []).filter((r) => r.neighborhood);
  const others = (rings ?? []).filter((r) => !r.neighborhood);
  return (
    <div className="cr-home cr-ring">
      <div className="cr-home__inner">
        <Trail steps={[{ label: 'Home', to: START }, { label: 'Webrings' }]} />
        <header className="cr-ring__head">
          <div>
            <h1>Webrings</h1>
            <p className="cr-dim">A webring is a circle of sites that link to each other: Previous, Next and Random go round it. A site is in a ring when the ring lists it and it lists the ring back.</p>
          </div>
          <div className="cr-ring__do">
            <button type="button" className="cr-now__visit" onClick={() => dialogs.open({ kind: 'ring' })}>
              <Icon name="plus" size={15} /><span>New webring…</span>
            </button>
          </div>
        </header>
        {isError && !rings ? <button className="cr-now__surf" onClick={() => void refetch()}>Couldn’t load webrings. Retry</button> : !rings ? <p className="cr-dim" aria-busy="true">Looking up the webrings…</p> : (
          <>
            <section className="cr-home__section" aria-label="Webrings">
              <ul className="cr-rings">{hoods.map((r) => <RingRow key={r.id} ring={r} />)}</ul>
            </section>
            {others.length > 0 && (
              <section className="cr-home__section" aria-label="More webrings">
                <h2>More webrings</h2>
                <ul className="cr-rings">{others.map((r) => <RingRow key={r.id} ring={r} />)}</ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
