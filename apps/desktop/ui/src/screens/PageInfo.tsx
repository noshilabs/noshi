// ni-desktop-ui — Page Info (⌘I), beside the page: NAME (whose it is, by name, with the address), SITE (its title, the
// version shown and the Wayback strip of every version: pick a dot and the page shows that version), PAGE (the file,
// its type, size and inscription id), GUESTBOOK (its entries, and Sign the Guestbook…), RINGS, and FROM (your node,
// the mirror, or this computer's copy). Then View
// Source, Remix… and Bookmark This Version, and Open on the Block Explorer. On a phone it is a sheet, and Share and
// Stop move into it. Also Remix itself (a new site from a version's files, which keep their inscriptions) and Follow.

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendError, type PageFile, type Target, type TargetVersion } from '../backend/types';
import { formatBytes, formatDateTime, formatHeight, plural } from '../lib/format';
import { shortId } from '../lib/ids';
import { formatLocation } from '../lib/location';
import { mixedScripts } from '../lib/names';
import { useBackend } from '../app/backend';
import { useBookmarkActions, usePage } from '../app/bookmarks';
import { browseHref, browseTo } from '../app/browse';
import { qk, useBookmarks, usePageFile, useSettings, useStatus, useTarget, useWallet, useWebrings } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { useReview } from '../app/review';
import { navigate } from '../app/router';
import { browserCommand } from '../app/session';
import { cn } from '../ui/cn';
import { Dialog } from '../ui/dialog';
import { ActionIcon } from '../ui/icons/actions';
import { Glyph } from '../ui/icons/glyphs';
import { MonoId } from '../ui/ids';
import { Button, Field, IconButton, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';
import { useLinks } from './common';
import { GuestbookSummary } from './Guestbook';

export function PageInfo({ target: t, location, from, fetchedAt, onClose, phone = false, loading = false }: {
  target: Target;
  location: string;
  from: PageFile['from'] | null;
  fetchedAt: string | null;
  onClose: () => void;
  /** The phone's sheet: Share, Stop and the page's action move in here. */
  phone?: boolean;
  loading?: boolean;
}) {
  const dialogs = useDialogs();
  const rings = useWebrings().data ?? [];
  const links = useLinks();
  const actions = useBookmarkActions();
  const page = usePage();
  const status = useStatus().data;
  const settings = useSettings().data;
  const file = usePageFile(t.kind === 'site' || t.kind === 'file' ? t.ids.file : null).data;
  const review = useReview();
  const backend = useBackend();
  const v = t.version;
  const owner = t.owner;
  const id = t.ids.file ?? t.ids.commit ?? t.ids.ring ?? t.ids.registration ?? null;
  // the block explorer is this chain's: a Bitcoin inscription isn't on it
  const explorer = id && !t.chain ? links.inscription(id) : null;
  const mirror = settings && status ? settings.endpoints[status.network].ord : null;
  const fromWords = status?.demo
    ? 'this demo: made up in your browser'
    : from === 'node' ? 'your own node' : from === 'cache' ? `your copy${fetchedAt ? ` from ${formatDateTime(fetchedAt)}` : ''}` : from === 'mirror' ? `the mirror${mirror ? ` at ${mirror.replace(/^https?:\/\//, '')}` : ''}` : null;
  const ownerWords = !owner ? null : t.yours ? 'you' : owner.name ?? null;

  return (
    <aside className={cn('pageinfo', phone && 'pageinfo--sheet')} aria-label="Page Info">
      <div className="pageinfo__head">
        <ActionIcon name="info" />
        <h2 className="pageinfo__title">Page Info</h2>
        <IconButton label="Close Page Info" icon={<Glyph name="close" />} size="sm" variant="secondary" onClick={onClose} />
      </div>
      <dl className="pageinfo__list">
        {t.kind === 'about' && (
          <Row label="Page">
            <b>{t.location}</b>
            <span>The browser's own page: nothing here is on-chain.</span>
          </Row>
        )}
        {t.name && (
          <Row label="Name">
            <b>{t.name}</b>
            <span>
              {t.kind === 'free' ? 'Free: nobody holds it yet.' : 'Claimed: the first inscription of it holds it.'}
            </span>
            <Mixed name={t.name} />
            {owner && <Maker owner={owner} yours={t.yours} made={!!v} self={t.name} />}
          </Row>
        )}
        {t.kind === 'ring' && (
          <Row label="Webring">
            <b>{t.title}</b>
            {owner && <span>Kept by {ownerWords && ownerWords !== 'you' ? <a href={browseHref(ownerWords)}>{ownerWords}</a> : ownerWords ?? shortId(owner.address)}</span>}
          </Row>
        )}
        {v && (
          <Row label="Site">
            <b>{t.title}, version {v.number} of {v.of}</b>
            <span>{v.height != null ? `Block ${formatHeight(v.height)}` : 'Not in a block yet'}{v.message ? `: “${v.message}”` : ''}</span>
            <VersionStrip target={t} />
          </Row>
        )}
        {(t.kind === 'site' || t.kind === 'file' || t.kind === 'inscription') && (
          <Row label="Page">
            <b>{t.path ?? shortId(t.location)}</b>
            <span>{file ? `${file.contentType.split(';')[0]}, ${formatBytes(file.bytes)}` : 'Loading…'}</span>
            {t.ids.file && <span className="pageinfo__id"><MonoId value={t.ids.file} label="Copy id" /></span>}
          </Row>
        )}
        {t.chain === 'bitcoin' && (
          <Row label="Chain">
            <b>Bitcoin</b>
            <span>Not on Litecoin: the mirror fetches it from Bitcoin. Litecoin sites can use it by its id.</span>
          </Row>
        )}
        {t.kind === 'site' && v && (
          <Row label="Guestbook"><GuestbookSummary target={t} /></Row>
        )}
        {!!t.rings?.length && (
          <Row label="Webrings">
            {t.rings.map((r) => {
              const ring = rings.find((x) => x.id === r);
              return <span key={r}><a href={browseHref(r)}>{ring?.title ?? shortId(r)}</a> (member{ring ? `, ${plural(ring.members.length, 'site')}` : ''})</span>;
            })}
          </Row>
        )}
        {fromWords && (t.kind === 'site' || t.kind === 'file') && (
          <Row label="From"><span>{fromWords}</span></Row>
        )}
      </dl>
      <div className="pageinfo__actions">
        {(t.kind === 'site' || t.kind === 'file') && (
          <Button size="sm" action="source" onClick={() => browseTo(`view-source:${t.location}`)}>View Source</Button>
        )}
        {t.kind === 'site' && v && (
          <Button size="sm" action="remix" onClick={() => dialogs.open({ kind: 'remix', location: t.location, title: t.title ?? t.name ?? 'This site' })}>Remix…</Button>
        )}
        {t.name && v && (
          <Button size="sm" action="bookmark" onClick={() => actions.bookmarkVersion(t)}>Bookmark v{v.number}</Button>
        )}
        {t.editable && t.siteId && v && v.number !== v.of && (
          <Button size="sm" action="restore" onClick={() => review({
            make: (feeRate) => backend.planRestore({ id: t.siteId!, version: v.number, ...(feeRate ? { feeRate } : {}) }),
          })}>Restore This Version…</Button>
        )}
        {page.followable && t.name && <FollowButton name={t.name} title={t.title ?? t.name} />}
      </div>
      {explorer && (
        <p className="pageinfo__foot">
          <a href={explorer} target="_blank" rel="noreferrer noopener">Open on the Block Explorer</a>
        </p>
      )}
      {phone && (
        <div className="pageinfo__actions pageinfo__phone">
          {page.share && <Button action="share" onClick={() => dialogs.open({ kind: 'share', name: page.share! })}>Share…</Button>}
          {t.editable && t.siteId && (
            <Button action="edit" onClick={() => navigate(`/sites/${encodeURIComponent(t.siteId!)}`, { file: t.path && t.path !== 'index.html' ? t.path : null })}>Edit This Page</Button>
          )}
          {t.kind === 'free' && t.name && <Button action="claim" onClick={() => dialogs.open({ kind: 'claim', name: t.name })}>Claim This Name…</Button>}
          <Button action="stop" disabled={!loading} onClick={() => browserCommand('stop')}>Stop</Button>
        </div>
      )}
      <p className="sr-only">Showing {location}.</p>
    </aside>
  );
}

/**
 * Who a name or site is by: the person, as their own name's site calls them ("Made by Dmitri Vale (vale.ltc)"), and a
 * link to everything their address holds. A name that is all they have shows as itself; no name, the address.
 */
/** A name whose letters mix scripts, spelled out: which letters aren't in the script the rest is in. It is a name of its
 *  own (PROTOCOL.md), and can look like another. */
function Mixed({ name }: { name: string }) {
  const m = mixedScripts(name);
  if (!m) return null;
  const letters = m.odd.map((l) => `${l.char} (${l.script}, ${l.code})`);
  const unique = [...new Set(letters)];
  return (
    <span className="pageinfo__mixed">
      Its letters mix {m.scripts.join(' and ')}: {unique.join(', ')} {unique.length === 1 && m.odd.length === 1 ? 'isn’t' : 'aren’t'} {m.scripts[0]}.
      It can look like another name.
    </span>
  );
}

function Maker({ owner, yours, made, self }: { owner: NonNullable<Target['owner']>; yours: boolean; made: boolean; self: string | undefined }) {
  const named = owner.name && owner.name !== self ? owner.name : null;
  const theirs = useTarget(named).data;
  const person = theirs?.kind === 'site' && theirs.title && theirs.title !== named ? theirs.title : null;
  const verb = made ? 'Made by' : 'Belongs to';
  if (yours) return <span>{verb} you</span>;
  return (
    <span>
      {verb} <a href={browseHref(owner.address)}>{person ?? named ?? shortId(owner.address)}</a>
      {person && named ? ` (${named})` : ''}
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="pageinfo__row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The Wayback strip: v1 o----o----@ v5. A dot opens that version, pinned; the newest is the name itself. */
function VersionStrip({ target: t }: { target: Target }) {
  const v = t.version!;
  const versions: TargetVersion[] = t.history?.length ? t.history
    : Array.from({ length: v.of }, (_, i) => ({ number: i + 1, commit: '', height: null, message: null, at: '' }));
  const path = t.path ?? 'index.html';
  const at = (n: TargetVersion) => (t.name
    ? formatLocation(t.name, path, n.number === v.of ? null : { version: n.number })
    : n.commit || null);
  return (
    <div className="vstrip">
      <span className="vstrip__end" aria-hidden="true">v1</span>
      <ol className="vstrip__dots" aria-label="Every version">
        {versions.map((n) => {
          const to = at(n);
          const here = n.number === v.number;
          const words = `Version ${n.number}${n.height != null ? `, block ${formatHeight(n.height)}` : ''}${n.message ? `: “${n.message}”` : ''}`;
          return (
            <li key={n.number}>
              {to ? (
                <a className={cn('vstrip__dot', here && 'is-here')} href={browseHref(to)} aria-current={here ? 'page' : undefined} aria-label={words} title={words} />
              ) : (
                <span className={cn('vstrip__dot', here && 'is-here')} title={words} />
              )}
            </li>
          );
        })}
      </ol>
      <span className="vstrip__end" aria-hidden="true">v{v.of}</span>
    </div>
  );
}

/** Follow: the site's new versions show in What's New > Following and on the status bar. */
export function FollowButton({ name, title, size = 'sm' }: { name: string; title: string; size?: 'sm' | 'md' }) {
  const marks = useBookmarks().data ?? [];
  const actions = useBookmarkActions();
  const following = marks.some((m) => m.follow && m.location.split('/')[0] === name);
  return (
    <Button size={size} action="follow" aria-pressed={following} onClick={() => void actions.follow(name, title, !following)}>
      {following ? 'Following' : 'Follow'}
    </Button>
  );
}

/** Remix: a new site of yours from a version of this one. Its files are already inscribed: you pay for what you change. */
export function RemixDialog({ location, title, onClose }: { location: string; title: string; onClose: () => void }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const wallet = useWallet().data;
  const t = useTarget(location).data;
  const [name, setName] = useState(`${title} (remix)`);
  const [busy, setBusy] = useState(false);
  const v = t?.version;
  // the version on screen, pinned: a remix starts from what you saw
  const from = t?.name && v ? formatLocation(t.name, 'index.html', { version: v.number }) : location;
  const files = t?.tree ? Object.keys(t.tree).length : null;
  const remix = async () => {
    setBusy(true);
    try {
      const site = await backend.createSite({ title: name.trim() || `${title} (remix)`, from: { kind: 'remix', from } });
      void qc.invalidateQueries({ queryKey: qk.sites });
      toast({
        title: 'Remixed', icon: 'remix', tone: 'ok',
        body: `${site.title} starts as a copy of ${t?.name ?? title}. Change anything, then publish: only what you change is inscribed.`,
      });
      onClose();
      navigate(`/sites/${encodeURIComponent(site.id)}`);
    } catch (e) {
      toast({ title: "It couldn't be remixed", body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Remix ${title}`}
      titleIcon="remix"
      icon={<ActionIcon name="remix" size={32} />}
      description={
        <>
          <h3>Make your own version of {title}?</h3>
          <p>
            A new site of yours starts from {v ? `version ${v.number}` : 'it'}{files ? `, all ${plural(files, 'file')}` : ''}. They're already on
            Litecoin, so when you publish you pay only for what you change. Your first version's note says where it came from.
          </p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="remix" loading={busy} disabled={!wallet || !t} onClick={() => void remix()}>Remix</Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void remix();
        }}
      >
        <Field label="Title of your site">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-autofocus="" />
        </Field>
      </form>
    </Dialog>
  );
}
