// ni-desktop-ui — the front door to the new internet: the start page (about:home) and the Guide's pages. The start
// page is headed by live counts from the chain ("214 sites, 31 updated today"); the Go to bar above it is the one
// place to type a name or words. Then
// What's New! across the whole network (Everything, Following, My rings), Your corner (your names and sites with
// View, Edit and Share, your guestbook, what agents ask; with no name yet, "Get your own name"), What's Cool! (a
// curator's webring as live pictures; Change picks whose), the Neighborhoods (the featured webrings), and Surf!.
//
// about:new is What's New! in full, about:cool What's Cool!, about:rings every webring and New Webring…. A webring's
// own page (its id in Go to, or a ring bar's List) shows its keeper, its members as pictures with their last update,
// Surf This Ring, Join… or Leave…, and to its keeper the sites asking to join, each with Add (and Add All…, as
// `noshi ring keep` adds them), and the sites it lists, each with Remove.

import { listsSite } from '../lib/rings';
import { type FormEvent, useEffect, useId, useState } from 'react';
import type { FeedEntry, Site, Target, Webring } from '../backend/types';
import { feedWho, feedWords } from '../lib/browsing';
import { entryFrom } from '../lib/guestbook';
import { cleanName, nameProblem } from '../lib/names';
import { formatAmount, formatLtcAbout, plural, relativeTime } from '../lib/format';
import { claimEstimate } from '../lib/plan';
import { keepList, ringChangeOnItsWay } from '../lib/rings';
import { shortId } from '../lib/ids';
import { useBackend } from '../app/backend';
import { browseHref, useSurf } from '../app/browse';
import {
  qk, useAgents, useFeed, useGuestbook, useLookup, useNames, useNetwork, useOperations, usePageFiles, useRequests, useRings,
  useSettings, useSites, useStatus, useTarget, useWallet, useWebrings,
} from '../app/data';
import { useDialogs } from '../app/dialogs';
import { useReview } from '../app/review';
import { href, navigate, setQuery, useRoute } from '../app/router';
import { markFollowSeen, setCoolRing, useCoolRing } from '../app/session';
import { useBackupNeeds, useMakeItMine } from '../app/setup';
import { useQueryClient } from '@tanstack/react-query';
import { BackendError } from '../backend/types';
import { cn } from '../ui/cn';
import { useNow } from '../ui/hooks';
import { ActionIcon, type ActionName, KindIcon } from '../ui/icons/actions';
import { Badge, Button, DropdownMenu, MenuItem, MenuLabel, MenuSeparator, Panel, Segmented, SkeletonLines, TextInput } from '../ui/primitives';
import { SiteFrame } from '../ui/preview';
import { useToast } from '../ui/toast';
import { requestQuestion } from './Request';

const DAY = 86_400_000;

// ---------------------------------------------------------------- the start page

export function StartPage() {
  const view = useNetwork({ live: false }).data;
  const feed = useFeed(undefined, 200).data;
  const now = useNow(60_000);
  const sites = view?.index.ni.sites;
  const today = feed ? new Set(feed.filter((e) => (e.kind === 'version' || e.kind === 'site') && now - Date.parse(e.at) < DAY).map((e) => e.name)).size : null;
  return (
    <div className="front">
      <header className="front__mast">
        <div className="front__brand">
          <h1 className="front__logo">The New Internet</h1>
          <p className="front__tag">
            Homepages that stay up.{' '}
            {sites != null && <b>{plural(sites, 'site')}{today != null ? `, ${today} updated today` : ''}.</b>}
          </p>
        </div>
      </header>
      <div className="front__cols">
        <div className="front__col">
          <WhatsNewBox />
          <NeighborhoodsBox />
        </div>
        <div className="front__col">
          <YourCorner />
          <CoolBox />
        </div>
      </div>
      <SurfBar />
    </div>
  );
}

function SurfBar() {
  const { surf, busy } = useSurf();
  return (
    <div className="front__surf">
      <Button variant="primary" size="lg" action="surf" loading={busy} onClick={() => void surf()}>Surprise Me</Button>
      <span>Take me somewhere I haven't been</span>
    </div>
  );
}

// ---------------------------------------------------------------- What's New!

type FeedFilter = 'everything' | 'following' | 'rings';

const FEED_ICON: Record<FeedEntry['kind'], ActionName> = { version: 'publish', site: 'new-site', ring: 'webring', guestbook: 'guestbook' };


/** Rows of news: NEW for under a day, the name, what happened, how long ago. */
export function FeedList({ entries, compact = false }: { entries: FeedEntry[] | undefined; compact?: boolean }) {
  const now = useNow(60_000);
  if (!entries) return <SkeletonLines lines={compact ? 5 : 8} />;
  if (!entries.length) return <p className="feed__none">Nothing yet. Follow a site, or join a webring, and its news shows here.</p>;
  return (
    <ul className={cn('feed', compact && 'feed--compact')}>
      {entries.map((e) => (
        <li key={e.id} className="feed__row">
          <span className="feed__new">{now - Date.parse(e.at) < DAY && <span className="news__new">New</span>}</span>
          <ActionIcon name={FEED_ICON[e.kind]} />
          <span className="feed__main">
            <a className="feed__name" href={browseHref(e.name)}>{feedWho(e)}</a>
            <span className="feed__what">{feedWords(e)}</span>
          </span>
          <span className="feed__when">{relativeTime(e.at, now)}</span>
        </li>
      ))}
    </ul>
  );
}

const FILTERS = [
  { value: 'everything' as const, label: 'Everything' },
  { value: 'following' as const, label: 'Following' },
  { value: 'rings' as const, label: 'My rings' },
];

/** A box whose part of the network can't be read right now. */
function Unreadable({ what }: { what: string }) {
  return <p className="feed__none">{what} can't be read right now. It comes back by itself.</p>;
}

function WhatsNewBox() {
  const [filter, setFilter] = useState<FeedFilter>('everything');
  const news = useFeed(filter === 'everything' ? undefined : filter, 7);
  const feed = news.data;
  return (
    <Panel
      title="What's New!"
      icon={<ActionIcon name="guide" />}
      className="front__box front__box--new"
      actions={<Segmented<FeedFilter> label="Show" size="sm" value={filter} onChange={setFilter} options={FILTERS} />}
      footer={<span className="front__foot"><span>The whole network, newest first</span><a href={browseHref('about:new', filter === 'everything' ? undefined : { only: filter })}>More &gt;&gt;</a></span>}
    >
      {news.error && !feed ? <Unreadable what="The network's news" /> : <FeedList entries={feed} compact />}
    </Panel>
  );
}

export function WhatsNewPage() {
  const route = useRoute();
  const asked = route.query.get('only');
  const only = asked === 'following' || asked === 'rings' ? asked : null;
  const [limit, setLimit] = useState(40);
  const feed = useFeed(only ?? undefined, limit).data;
  useEffect(() => {
    if (only === 'following') markFollowSeen();
  }, [only]);
  return (
    <div className="browse__doc guide">
      <h1 className="browse__h1"><ActionIcon name="guide" size={32} /> What's New!</h1>
      <p>Everything that happened on The New Internet, newest first: new sites, new versions with their notes, webrings joined, guestbook entries.</p>
      <div className="guide__tools">
        <Segmented<FeedFilter> label="Show" value={only ?? 'everything'} onChange={(v) => setQuery({ only: v === 'everything' ? null : v })} options={FILTERS} />
      </div>
      <FeedList entries={feed} />
      {feed && feed.length >= limit && <div className="guide__more"><Button onClick={() => setLimit((n) => n + 40)}>More</Button></div>}
    </div>
  );
}

// ---------------------------------------------------------------- Your corner

function YourCorner() {
  const names = useNames().data;
  const sites = useSites().data;
  const requests = useRequests().data;
  const agents = useAgents().data;
  const wallet = useWallet().data;
  const status = useStatus().data;
  const dialogs = useDialogs();
  const waiting = (requests ?? []).filter((r) => r.state === 'waiting');
  const needs = useBackupNeeds();
  // running low: only what is really short, not change still settling or play coins on their way
  const low = status?.network === 'playground' && wallet && wallet.balance.spendable + wallet.balance.unconfirmed < 100_000;
  const bare = (names ?? []).filter((n) => !n.site || !(sites ?? []).some((s) => s.root === n.site));
  const primary = (sites ?? []).find((s) => s.name && s.head);
  return (
    <Panel title="Your corner" icon={<ActionIcon name="home" />} className="front__box front__box--corner">
      {waiting.map((r) => {
        const who = agents?.find((a) => a.id === r.agentId)?.name ?? 'An agent';
        return (
          <div key={r.id} className="corner__ask">
            <KindIcon kind={r.plan.kind} size={24} />
            <p>
              <b>{who} asks:</b> {requestQuestion(r)}
              {r.redoing ? <> <Badge tone="pending" size="sm">Being redone</Badge></> : r.stale ? <> <Badge tone="failed" size="sm">Out of date</Badge></> : null}
            </p>
            <Button variant="primary" action="agents" onClick={() => dialogs.open({ kind: 'request', id: r.id })}>Review…</Button>
          </div>
        );
      })}
      {low && <PlayCoins />}
      {needs.any && !!names?.length && (
        <div className="corner__ask corner__ask--keep">
          <ActionIcon name="key" size={24} />
          <p><b>Keep this wallet.</b> Write down your recovery words{needs.password ? ' and pick a password' : ''}: they bring your names and sites back on any computer.</p>
          <Button action="key" onClick={() => dialogs.open({ kind: 'backup' })}>Back Up…</Button>
        </div>
      )}
      {wallet === null ? <GetAName /> : !names || !sites ? <SkeletonLines lines={4} /> : names.length === 0 && sites.length === 0 ? <GetAName /> : (
        <ul className="corner__list">
          {sites.map((s) => <CornerSite key={s.id} site={s} />)}
          {bare.length > 0 && (
            <li className="corner__row">
              <ActionIcon name="names" />
              <span className="corner__main">
                <span>
                  {bare.map((n, i) => (
                    <span key={n.name}>
                      {i > 0 && ', '}<a href={browseHref(n.name)}><b>{n.name}</b></a>
                      {n.state === 'claiming' && <span className="corner__note"> (on its way)</span>}
                    </span>
                  ))}
                  : no site yet.
                </span>
                <span className="corner__actions">
                  <Button size="sm" action="new-site" onClick={() => navigate('/sites/new')}>Make a Homepage…</Button>
                </span>
              </span>
            </li>
          )}
        </ul>
      )}
      {primary?.name && <GuestbookLine name={primary.name} />}
      <AskingLine />
      {names && names.length > 0 && (
        <p className="corner__more"><button type="button" className="linklike" onClick={() => dialogs.open({ kind: 'claim' })}>Claim another name</button></p>
      )}
    </Panel>
  );
}

function CornerSite({ site: s }: { site: Site }) {
  const dialogs = useDialogs();
  const live = s.name ?? s.root;
  return (
    <li className="corner__row">
      <ActionIcon name="sites" />
      <span className="corner__main">
        <span>
          {s.name ? <a href={browseHref(s.name)}><b>{s.name}</b></a> : <b>{s.title}</b>}
          {s.name && <>: {s.title}</>}
          {s.head ? `, version ${s.head.number}` : ', not published yet'}
          {s.changes > 0 && s.head && <span className="corner__note"> ({plural(s.changes, 'change')} not live yet)</span>}
        </span>
        <span className="corner__actions">
          {live && s.head ? <a className="btn btn--sm" href={browseHref(live)}><ActionIcon name="sites" />View</a>
            : <a className="btn btn--sm" href={browseHref(live ?? 'about:draft', { draft: s.id })}><ActionIcon name="browser" />Preview</a>}
          <a className="btn btn--sm" href={href(`/sites/${encodeURIComponent(s.id)}`)}><ActionIcon name="edit" />Edit</a>
          {s.name && <Button size="sm" action="share" onClick={() => dialogs.open({ kind: 'share', name: s.name! })}>Share…</Button>}
        </span>
      </span>
    </li>
  );
}

/** Your guestbook in a line: how many entries, the newest one's signer, and the way to every entry and the rules. */
function GuestbookLine({ name }: { name: string }) {
  const book = useGuestbook(name).data;
  const now = useNow(60_000);
  if (!book?.count) return null;
  const newest = book.entries[0];
  return (
    <p className="corner__book">
      <ActionIcon name="guestbook" />
      <span>
        <a href={browseHref(`guestbook:${name}`)}>{plural(book.count, 'guestbook entry', 'guestbook entries')}</a> on {name}
        {newest ? `, the newest from ${entryFrom(newest)}, ${relativeTime(newest.at, now)}` : ''}
        {book.hidden > 0 ? ` (${book.hidden} hidden)` : ''}.
      </span>
    </p>
  );
}

/** A ring's keeper: the sites asking to join each ring they keep (the mirror's list), a click from Add…. */
function AskingLine() {
  const rings = (useWebrings().data ?? []).filter((r) => r.mine && r.requests.length > 0);
  return (
    <>
      {rings.map((r) => (
        <p key={r.id} className="corner__book">
          <ActionIcon name="webring" />
          <span>
            {plural(r.requests.length, 'site')} asking to join {r.title}: {r.requests.slice(0, 3).map((s) => s.name).join(', ')}
            {r.requests.length > 3 ? ' and more' : ''}. <a href={browseHref(r.id)}>See Them</a>
          </span>
        </p>
      ))}
    </>
  );
}

/** "Get your own name: [ maya ].ltc [Check]", for someone with no name yet. */
function GetAName() {
  const dialogs = useDialogs();
  const wallet = useWallet().data;
  const status = useStatus().data;
  const settings = useSettings().data;
  const quote = status && settings ? formatLtcAbout(claimEstimate(status, settings.fees.postage)) : null;
  const mine = useMakeItMine();
  const id = useId();
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const problem = asked ? nameProblem(asked.includes('.') ? asked : `${asked}.ltc`) : null;
  const name = asked && !problem ? cleanName(asked.includes('.') ? asked : `${asked}.ltc`) : null;
  const found = useLookup(name).data;
  const look = (e: FormEvent) => {
    e.preventDefault();
    setAsked(text.trim());
  };
  return (
    <div className="corner__get">
      <form className="corner__name" onSubmit={look} aria-label="Get your own name">
        <label htmlFor={id}>Get your own name:</label>
        <span className="corner__field">
          <TextInput id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="maya" spellCheck={false} autoCapitalize="none" />
          {!text.includes('.') && <span className="corner__tld">.ltc</span>}
        </span>
        <Button type="submit" action="find">Check</Button>
      </form>
      {problem && <p className="field__error">{problem}</p>}
      {name && found && found.name === name && (
        found.state === 'available' ? (
          <div className="corner__found">
            <p className="is-yes">
              {name} is free! Your own name, no yearly fee{quote ? `: about ${quote} LTC once` : ''}.
            </p>
            {wallet === null ? (
              <Button variant="primary" action="claim" loading={mine.busy} onClick={() => void mine.make(name, () => dialogs.open({ kind: 'claim', name }))}>
                {mine.label}
              </Button>
            ) : (
              <Button size="sm" action="claim" onClick={() => dialogs.open({ kind: 'claim', name })}>Claim {name}…</Button>
            )}
            <p className="hint">Nothing is spent until you see the cost and click Claim.</p>
          </div>
        ) : (
          <p className="corner__found">{name} is taken. <a href={browseHref(name)}>See who lives there</a>, or try another ending, like {name.split('.')[0]}.litecoin.</p>
        )
      )}
      {wallet === null && !mine.isWebLive && (
        <p className="corner__more">
          Already have a wallet? <a href={href('/start', { mode: 'import' })}>I have recovery words…</a>
        </p>
      )}
    </div>
  );
}

function PlayCoins() {
  const backend = useBackend();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const faucet = async () => {
    setBusy(true);
    try {
      const r = await backend.faucet();
      toast({ title: 'Play coins on the way', body: `${formatAmount(r.amount)} arrive with the next block.`, tone: 'ok', icon: 'receive' });
      void qc.invalidateQueries({ queryKey: qk.wallet });
    } catch (e) {
      toast({ title: 'No play coins', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="corner__ask">
      <ActionIcon name="receive" size={24} />
      <p><b>Running low.</b> Play coins are free here, and worth nothing.</p>
      <Button action="receive" loading={busy} onClick={() => void faucet()}>Get Play Coins</Button>
    </div>
  );
}

// ---------------------------------------------------------------- What's Cool!, the neighborhoods

/** Whose webring What's Cool! shows: the one picked, else the project's curator (What's Cool), else any. */
function curatorRing(rings: Webring[] | undefined, picked: string | null): Webring | null {
  if (!rings?.length) return null;
  return rings.find((r) => r.id === picked) ?? rings.find((r) => r.title === "What's Cool") ?? rings.find((r) => !r.neighborhood) ?? rings[0]!;
}

function ChangeCurator({ rings, ring }: { rings: Webring[]; ring: Webring }) {
  return (
    <DropdownMenu label="Change whose picks What's Cool shows" align="end" trigger={<button type="button" className="linklike">Change</button>}>
      <MenuLabel>Show the picks of</MenuLabel>
      {rings.map((r) => (
        <MenuItem key={r.id} action="webring" hint={r.id === ring.id ? 'now' : `${r.members.length} sites`} onSelect={() => setCoolRing(r.id)}>
          {r.title}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => setCoolRing(null)}>The Default Curator</MenuItem>
    </DropdownMenu>
  );
}

function CoolBox() {
  const all = useWebrings();
  const rings = all.data;
  const ring = curatorRing(rings, useCoolRing());
  return (
    <Panel
      title="What's Cool!"
      icon={<ActionIcon name="guide" />}
      className="front__box front__box--cool"
      footer={ring && (
        <span className="front__foot">
          <span>Picked by {ring.owner.name ? <a href={browseHref(ring.owner.name)}>{ring.owner.name}</a> : ring.mine ? 'you' : shortId(ring.owner.address)}</span>
          <span className="front__foot-end"><ChangeCurator rings={rings ?? []} ring={ring} /><a href={browseHref('about:cool')}>More &gt;&gt;</a></span>
        </span>
      )}
    >
      {all.error && !rings ? <Unreadable what="The webrings" /> : !ring ? <SkeletonLines lines={4} /> : (
        <div className="thumbs">
          {ring.members.slice(0, 6).map((m) => <Thumb key={m.name} name={m.name} title={m.title} />)}
        </div>
      )}
    </Panel>
  );
}

export function CoolPage() {
  const rings = useWebrings().data;
  const ring = curatorRing(rings, useCoolRing());
  const now = useNow(60_000);
  return (
    <div className="browse__doc browse__doc--wide guide">
      <h1 className="browse__h1"><ActionIcon name="guide" size={32} /> What's Cool!</h1>
      {!ring ? <SkeletonLines lines={6} /> : (
        <>
          <p>
            Sites {ring.owner.name ? <a href={browseHref(ring.owner.name)}>{ring.owner.name}</a> : 'its keeper'} likes, from the{' '}
            <a href={browseHref(ring.id)}>{ring.title}</a> webring. Nobody owns cool: <ChangeCurator rings={rings ?? []} ring={ring} /> whose picks you see.
          </p>
          <div className="thumbs thumbs--big">
            {ring.members.map((m) => <Thumb key={m.name} name={m.name} title={m.title} sub={m.updatedAt ? `updated ${relativeTime(m.updatedAt, now)}` : null} />)}
          </div>
        </>
      )}
    </div>
  );
}

function NeighborhoodsBox() {
  const all = useWebrings();
  const rings = all.data;
  const hoods = (rings ?? []).filter((r) => r.neighborhood);
  return (
    <Panel
      title="Neighborhoods"
      icon={<ActionIcon name="webring" />}
      className="front__box front__box--hoods"
      footer={<span className="front__foot"><span>Webrings, GeoCities style</span><a href={browseHref('about:rings')}>All webrings &gt;&gt;</a></span>}
    >
      {all.error && !rings ? <Unreadable what="The webrings" /> : !rings ? <SkeletonLines lines={2} /> : (
        <ul className="hoods">
          {hoods.map((r) => (
            <li key={r.id}><ActionIcon name="webring" /><a href={browseHref(r.id)}>{r.title}</a> <span className="hoods__n">({r.members.length})</span></li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function RingsPage() {
  const rings = useWebrings().data;
  const dialogs = useDialogs();
  const { surf, busy } = useSurf();
  const hoods = (rings ?? []).filter((r) => r.neighborhood);
  const others = (rings ?? []).filter((r) => !r.neighborhood);
  const row = (r: Webring) => (
    <li key={r.id} className="hits__row">
      <ActionIcon name="webring" />
      <span className="hits__main">
        <a href={browseHref(r.id)}>{r.title}</a>
        <span className="hits__detail">{plural(r.members.length, 'site')}{r.mine ? ' · yours' : r.owner.name ? ` · kept by ${r.owner.name}` : ''}</span>
      </span>
      <Button size="sm" action="surf" disabled={busy || !r.members.length} onClick={() => void surf({ ring: r.id })}>Surf It</Button>
    </li>
  );
  return (
    <div className="browse__doc guide">
      <h1 className="browse__h1"><ActionIcon name="webring" size={32} /> Webrings</h1>
      <p>A webring is a circle of sites that link to each other: Prev, Next and Random go around it. Anyone can join a public neighborhood by publishing a site that lists it.</p>
      <div className="nobody__actions">
        <Button action="webring" onClick={() => dialogs.open({ kind: 'ring' })}>New Webring…</Button>
      </div>
      {!rings ? <SkeletonLines lines={6} /> : (
        <>
          <section className="browse__list" aria-label="Neighborhoods">
            <h2 className="browse__h2">Neighborhoods</h2>
            <ul className="hits">{hoods.map(row)}</ul>
          </section>
          {others.length > 0 && (
            <section className="browse__list" aria-label="More webrings">
              <h2 className="browse__h2">More webrings</h2>
              <ul className="hits">{others.map(row)}</ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- a webring's page

export function RingPage({ target: t }: { target: Target }) {
  const rings = useWebrings().data;
  const sites = useSites().data ?? [];
  const dialogs = useDialogs();
  const now = useNow(60_000);
  const ring = rings?.find((r) => r.id === t.ids.ring);
  const { surf, busy } = useSurf();
  if (!ring) return <div className="browse__loading"><SkeletonLines lines={5} /></div>;
  // your sites in it, and the ones that asked and wait for its keeper
  const inIt = sites.filter((s) => listsSite(ring.members, s));
  const asking = sites.filter((s) => listsSite(ring.requests, s));
  return (
    <div className="browse__doc browse__doc--wide guide">
      <h1 className="browse__h1"><ActionIcon name="webring" size={32} /> {ring.title} webring</h1>
      <p>
        Kept by {ring.mine ? 'you' : ring.owner.name ? <a href={browseHref(ring.owner.name)}>{ring.owner.name}</a> : shortId(ring.owner.address)}.
        {' '}{ring.members.length ? plural(ring.members.length, 'site') + ' in the ring.' : 'No sites yet.'}
        {ring.requests.length > 0 && ' ' + plural(ring.requests.length, 'request') + ' awaiting keeper approval.'}
      </p>
      <div className="nobody__actions">
        <Button action="surf" loading={busy} disabled={!ring.members.length} onClick={() => void surf({ ring: ring.id })}>Surf This Ring</Button>
        <JoinButton ring={ring} size="md" />
        {inIt.map((s) => (
          <Button key={s.id} action="webring" onClick={() => dialogs.open({ kind: 'publish', siteId: s.id, leave: [ring.id] })}>Leave with {s.name ?? s.title}…</Button>
        ))}
      </div>
      {asking.length > 0 && !ring.mine && (
        <p className="hint">You asked to join with {asking.map((s) => s.name ?? s.title).join(', ')}: you're in once {ring.owner.name ?? 'its keeper'} adds you.</p>
      )}
      <div className="thumbs thumbs--big">
        {ring.members.map((m) => <Thumb key={m.name} name={m.name} title={m.title} sub={m.updatedAt ? `updated ${relativeTime(m.updatedAt, now)}` : null} />)}
      </div>
      {ring.mine && ring.requests.length > 0 && <JoinRequests ring={ring} />}
      {ring.mine && !ring.neighborhood && <Listed ring={ring} />}
    </div>
  );
}

/** Sites that list a ring of yours but that it doesn't list yet: Add plans the ring's next version. */
/** One change to a ring at a time: true while the last one of yours isn't in a block (lib/rings.ts). */
const useRingBusy = (): boolean => ringChangeOnItsWay(useOperations().data ?? []);
const RING_BUSY = 'Your last change to a webring is on its way. Once it is in a block you can make the next one.';

export function JoinRequests({ ring }: { ring: Webring }) {
  const backend = useBackend();
  const review = useReview();
  const busy = useRingBusy();
  const now = useNow(60_000);
  const listed = useRings().data?.find((r) => r.id === ring.id)?.members ?? ring.members.map((m) => m.name);
  // Add All: every site asking, oldest first, in one update, as `noshi ring keep` does; past 1,000 they wait
  const all = keepList(listed, ring.requests.map((s) => s.name));
  return (
    <section className="browse__list" aria-label={`${ring.title}: asking to join`}>
      <h2 className="browse__h2">Asking to join</h2>
      <p className="hint">These sites list {ring.title}. Add one, and it's in the ring.</p>
      {all.adds.length > 1 && (
        <div className="inline-actions">
          <Button size="sm" action="webring" disabled={busy} title={busy ? RING_BUSY : `Add the ${all.adds.length} sites asking, in one update`} onClick={() => review({
            make: (feeRate) => backend.planRingUpdate({ ring: ring.id, title: ring.title, members: all.members, ...(feeRate ? { feeRate } : {}) }),
          })}>Add All…</Button>
        </div>
      )}
      {all.leftOut.length > 0 && (
        <p className="hint">{ring.title} is full: {plural(all.leftOut.length, 'site')} asking won't fit. Open a suburb ring for them, like “{ring.title} Porch”.</p>
      )}
      <ul className="hits">
        {ring.requests.map((s) => (
          <li key={s.name} className="hits__row">
            <ActionIcon name="sites" />
            <span className="hits__main">
              <a href={browseHref(s.name)}>{s.title ?? s.name}</a>
              <span className="hits__detail">{s.name}{s.version ? ` · version ${s.version}` : ''}{s.updatedAt ? ` · ${relativeTime(s.updatedAt, now)}` : ''}</span>
            </span>
            <Button size="sm" action="webring" disabled={busy} title={busy ? RING_BUSY : undefined} onClick={() => review({
              make: (feeRate) => backend.planRingUpdate({ ring: ring.id, title: ring.title, members: [...listed, s.name], ...(feeRate ? { feeRate } : {}) }),
            })}>Add…</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A ring of yours, kept: Rename…, Add a Site… (one that hasn't asked), and every site it lists (in or not yet), where
 * Remove plans the ring's next version without it.
 */
export function Listed({ ring }: { ring: Webring }) {
  const backend = useBackend();
  const review = useReview();
  const dialogs = useDialogs();
  const busy = useRingBusy();
  const listed = useRings().data?.find((r) => r.id === ring.id)?.members ?? ring.members.map((m) => m.name);
  return (
    <section className="browse__list" aria-label={`${ring.title}: listed`}>
      <h2 className="browse__h2">Listed by this ring</h2>
      <p className="hint">
        You keep {ring.title}. {listed.length ? "Remove a site, and it's out of the ring." : 'It lists no site yet.'}
      </p>
      <div className="inline-actions">
        <Button size="sm" action="webring" disabled={busy} onClick={() => dialogs.open({ kind: 'ring-add', ring: ring.id })}>Add a Site…</Button>
        <Button size="sm" disabled={busy} onClick={() => dialogs.open({ kind: 'ring-rename', ring: ring.id })}>Rename…</Button>
      </div>
      {busy && <p className="hint">{RING_BUSY}</p>}
      <ul className="hits">
        {listed.map((name) => (
          <li key={name} className="hits__row">
            <ActionIcon name="sites" />
            <span className="hits__main">
              <a href={browseHref(name)}>{name}</a>
              {!ring.members.some((m) => m.name === name) && <span className="hits__detail">hasn't listed the ring back yet</span>}
            </span>
            <Button size="sm" action="webring" disabled={busy} onClick={() => review({
              make: (feeRate) => backend.planRingUpdate({ ring: ring.id, title: ring.title, members: listed.filter((m) => m !== name), ...(feeRate ? { feeRate } : {}) }),
            })}>Remove…</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Join…: list a ring in your site's next version; it's in once the ring's keeper adds it. */
export function JoinButton({ ring, size = 'sm' }: { ring: Webring; size?: 'sm' | 'md' }) {
  const sites = useSites().data ?? [];
  const dialogs = useDialogs();
  const candidates = sites.filter((s) => s.root && !s.rings.includes(ring.id) && !listsSite(ring.members, s) && !listsSite(ring.requests, s));
  if (!candidates.length) return null;
  const join = (siteId: string) => dialogs.open({ kind: 'publish', siteId, join: [ring.id] });
  const hint = ring.neighborhood ? `Publish your site in ${ring.title}` : `List your site in ${ring.title}: you're in once its keeper adds you`;
  if (candidates.length === 1) {
    return <Button size={size} action="webring" className="ring-join" title={hint} onClick={() => join(candidates[0]!.id)}>Join…</Button>;
  }
  return (
    <DropdownMenu align="end" trigger={<Button size={size} action="webring" className="ring-join" title={hint}>Join…</Button>}>
      <MenuLabel>Join {ring.title} with</MenuLabel>
      {candidates.map((s) => <MenuItem key={s.id} action="sites" hint={s.name ?? undefined} onSelect={() => join(s.id)}>{s.title}</MenuItem>)}
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------- a site, small

/** A site as a live picture: its newest version in the sandboxed frame, scaled down, with its title as the link. */
export function Thumb({ name, title, sub }: { name: string; title: string | null; sub?: string | null }) {
  const t = useTarget(name).data;
  const tree = t?.kind === 'site' && t.version && !t.missing ? t.tree : undefined;
  const { files } = usePageFiles(tree);
  return (
    <div className="thumb">
      <div className="thumb__shot" inert>
        {files ? (
          <SiteFrame files={files} page={t?.path ?? 'index.html'} label={`${title ?? name}, a small picture`} className="thumb__frame" decorative lazy />
        ) : (
          <span className="thumb__empty"><ActionIcon name={t && !tree ? 'new-site' : 'sites'} size={32} /></span>
        )}
      </div>
      <a className="thumb__link" href={browseHref(name)}>{title ?? name}</a>
      <span className="thumb__sub">{name}{sub ? ` · ${sub}` : ''}</span>
    </div>
  );
}
