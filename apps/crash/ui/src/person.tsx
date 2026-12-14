// crash-ui — a person: what an address holds, as noshi's own page. There is no profile on this network, and none is
// made up here. A person is their address; the name they're known by is the first of their names with a site, and
// who they say they are is that site's own page: its title is what they call themselves, and its description what
// they make (meta name="description", and "x-makes" when they say it in a word). Everything else is what they hold:
//
//   made       their other names with sites, each as it looks now (the start page's tiles)
//   packs      files they hold with children, each with the children they still hold beside it (a pack of models)
//   collected  files they hold that are someone else's children: what they bought or were given
//   said       the latest few signs in their sites' guestbooks
//
// It is black and white, the people's own work the only colour on it. The top of it is glass over their newest work.

import { useQueries } from '@tanstack/react-query';
import { useMemo, useState, useRef } from 'react';
import type { FileInfo, Target } from '@ni/backend/types';
import { useBackend } from '@ni/app/backend';
import { browseHref, START } from '@ni/app/browse';
import { useGuestbook, usePageFile, useTarget } from '@ni/app/data';
import { shortId } from '@ni/lib/ids';
import { useCopy } from '@ni/ui/hooks';
import { Tile } from './home';
import { ModelStage, ModelStill } from './model';
import { useModal } from './modal';
import { Trail } from './ring';
import { ago } from './when';

/** What a person says of themself on their own page. */
interface Said { title: string | null; about: string | null; makes: string | null }

/** Their page's title and description, read from its markup (parsed apart from this document; nothing in it runs). */
function useSaid(name: string | null): Said & { known: boolean } {
  const home = useTarget(name).data;
  const id = home?.kind === 'site' ? home.tree?.['index.html'] ?? null : null;
  const page = usePageFile(id).data;
  return useMemo(() => {
    if (!page?.text) return { title: null, about: null, makes: null, known: !name || (!!home && !id) };
    const doc = new DOMParser().parseFromString(page.text, 'text/html');
    const meta = (n: string) => doc.querySelector<HTMLMetaElement>(`meta[name="${n}"]`)?.content.trim() || null;
    return { title: doc.title.trim() || null, about: meta('description'), makes: meta('x-makes'), known: true };
  }, [page, name, home, id]);
}

const initials = (s: string) => s.replace(/\.[a-z]+$/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function PersonPage({ target: t }: { target: Target }) {
  const backend = useBackend();
  const name = t.owner?.name ?? null;
  const said = useSaid(name);
  const names = t.holds?.names ?? [];
  const files = t.holds?.files ?? [];
  const works = names.filter((n) => n !== name);
  const { copied, copy } = useCopy();
  const [now] = useState(Date.now);
  const [opened, setOpened] = useState<string | null>(null);

  // what each file they hold is a child of: a pack's models have its cover for parent
  const infos = useQueries({
    queries: files.map((id) => ({ queryKey: ['browse', 'file-info', id], queryFn: () => backend.fileInfo({ id }), staleTime: 30_000 })),
  });
  const parentOf = new Map<string, FileInfo['parents']>();
  infos.forEach((q, i) => { if (q.data) parentOf.set(files[i]!, q.data.parents); });
  const theirs = new Set(files);
  const packs = files.filter((id) => (parentOf.get(id) ?? []).length === 0 && files.some((f) => parentOf.get(f)?.includes(id)));
  const collected = files.filter((id) => (parentOf.get(id) ?? []).some((p) => !theirs.has(p)));
  const waiting = infos.some((q) => q.isPending);

  const home = useTarget(name).data;
  const since = home?.history?.[0]?.at ?? home?.version?.at ?? null;
  const shown = said.title ?? name ?? shortId(t.location);
  const facts = [
    works.length ? plural(works.length, 'site') : null,
    files.length ? plural(files.length, 'file') : null,
    since ? `here since ${ago(since, now)}` : null,
  ].filter(Boolean).join(', ');

  return (
    <div className="cr-home cr-person">
      {works[0] && (
        // their newest work, large and out of focus, under the glass
        <div className="cr-person__behind" aria-hidden="true" inert><Tile site={{ name: works[0], title: null, at: null }} /></div>
      )}
      <div className="cr-home__inner">
        <Trail steps={[{ label: 'Home', to: START }, { label: shown }]} />

        <header className="cr-person__card">
          <span className="cr-person__mark" aria-hidden="true">{initials(said.title ?? name ?? 'Someone')}</span>
          <div className="cr-person__who">
            <h1 aria-busy={!said.known}>{said.known ? shown : <span className="cr-person__ghost" />}</h1>
            <p className="cr-person__line">
              {said.makes && <span>{said.makes}</span>}
              {name && <a href={browseHref(name)}>{name}</a>}
              <button type="button" className="cr-person__address" onClick={() => copy(t.location)} title="Copy the address">
                {copied ? 'Copied' : shortId(t.location)}
              </button>
            </p>
            {said.about && <p className="cr-person__about">{said.about}</p>}
            {facts && <p className="cr-person__facts">{facts}</p>}
          </div>
          {name && <a className="cr-person__visit" href={browseHref(name)}>Visit</a>}
        </header>

        {works.length > 0 && (
          <section className="cr-person__section" aria-label="What they made">
            <h2>Made</h2>
            <div className="cr-tiles cr-tiles--ring">
              {works.map((w) => <Work key={w} name={w} />)}
            </div>
          </section>
        )}

        {packs.map((pack) => {
          const items = files.filter((f) => parentOf.get(f)?.includes(pack));
          return (
            <section key={pack} className="cr-person__section" aria-label="A pack">
              <div className="cr-person__pack">
                <PackCover id={pack} />
                <div className="cr-person__plates">
                  {items.map((id) => (
                    <button key={id} type="button" className="cr-person__plate" onClick={() => setOpened(id)} aria-label="Look at this model">
                      <ModelStill id={id} />
                    </button>
                  ))}
                </div>
              </div>
            </section>
          );
        })}

        {collected.length > 0 && (
          <section className="cr-person__section" aria-label="What they collected">
            <h2>Collected</h2>
            <div className="cr-person__plates cr-person__plates--wide">
              {collected.map((id) => (
                <button key={id} type="button" className="cr-person__plate" onClick={() => setOpened(id)} aria-label="Look at this model">
                  <ModelStill id={id} />
                </button>
              ))}
            </div>
          </section>
        )}

        {works.length > 0 && (
          <section className="cr-person__section" aria-label="What people said">
            <h2>Guestbooks</h2>
            <div className="cr-person__said">
              {works.map((w) => <Signs key={w} name={w} />)}
            </div>
          </section>
        )}

        {!works.length && !files.length && !waiting && (
          <p className="cr-dim">{name ? `${name} has nothing else here yet.` : 'This address holds nothing yet.'}</p>
        )}
      </div>
      {opened && <ModelSheet id={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

/** One of their sites, as it looks now: nothing, if the name has no site. */
function Work({ name }: { name: string }) {
  const t = useTarget(name).data;
  if (!t || t.kind !== 'site' || !t.version) return null;
  return <Tile site={{ name, title: t.title ?? null, at: t.version.at, version: t.version.number }} />;
}

/** A pack's cover, as it is: a picture. */
function PackCover({ id }: { id: string }) {
  const got = usePageFile(id).data;
  return (
    <a className={`cr-person__cover ${got ? 'is-in' : ''}`} href={browseHref(id)} aria-label="The pack">
      {got && got.contentType.startsWith('image/') && <img src={`data:${got.contentType};base64,${got.base64}`} alt="" />}
    </a>
  );
}

/** The latest signs in one site's guestbook. */
function Signs({ name }: { name: string }) {
  const book = useGuestbook(name).data;
  const [now] = useState(Date.now);
  const entries = book?.entries.slice(0, 3) ?? [];
  if (!entries.length) return null;
  return (
    <>
      {entries.map((e) => (
        <figure key={e.id} className="cr-person__sign">
          <blockquote>{e.text}</blockquote>
          <figcaption>
            {e.from ? <a href={browseHref(e.from)}>{e.from}</a> : 'Anonymous'}
            <span>{`on ${name}, ${ago(e.at, now)}`}</span>
          </figcaption>
        </figure>
      ))}
    </>
  );
}

/** A model, large and turning, over the page: what it is, and who holds it. */
function ModelSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose, { quiet: true });
  const got = usePageFile(id).data;
  const backend = useBackend();
  const [info] = useQueries({ queries: [{ queryKey: ['browse', 'file-info', id], queryFn: () => backend.fileInfo({ id }), staleTime: 30_000 }] });
  const holder = useTarget(info?.data?.address ?? null).data;
  return (
    <dialog ref={box} className="cr-person__sheet" aria-label="A 3D model">
      <div className="cr-person__turn">{got && <ModelStage id={id} base64={got.base64} />}</div>
      <div className="cr-person__sheetfoot">
        <div>
          <b>{got ? `${(got.bytes / 1024).toFixed(1)} KB, GLB` : '3D model'}</b>
          {info?.data?.address && (
            <span className="cr-dim">
              Held by <a href={browseHref(info.data.address)} onClick={onClose}>{holder?.owner?.name ?? shortId(info.data.address)}</a>
            </span>
          )}
        </div>
        <button type="button" className="cr-person__visit" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
