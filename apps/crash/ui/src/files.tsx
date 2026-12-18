// crash-ui — the network's files, by what they are (about:files). Every inscription says its own type, and the
// mirror keeps them by it (the fork's src/index/ni/files.rs): this is that list, to look through and to take from.
// A file is used by its id: a site's version names it in its tree, and nothing is inscribed again.
//
//   the kinds across the top (Images, Code, Fonts…), each with how many; under them the kind's types
//   images as pictures, everything else as lines, each with who made it (who holds it, by name) and its pack; more
//   of them as you ask. The chain keeps no title for a file, so none is made up
//   a file opens where you are, over the list: itself in the middle, and under it what ord's own page says of an
//   inscription (its id, number, type, size, when, who holds it, where it sits, what it is a child of). Left and
//   Right go to the file before and after; Open goes to it as a place.
//
// A file here is a stranger's: a picture is drawn by the window as an image and nothing else (never a page, never
// a script), whatever type it says; sound and video play from the bytes noshi fetched (a blob: URL, csp.mjs's
// media-src), never from an address the file names; text and code are shown read-only in the code editor, colored by
// their language; HTML is shown as code or in a sandbox, at its original URL for recursive documents.
// A file over SHOWN_BYTES (MEDIA_BYTES for
// sound and video) is not fetched to be looked at.

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import type { FileEntry, FileKind, NameEntry, Target } from '@ni/backend/types';
import { useBackend } from '@ni/app/backend';
import { browseHref, START } from '@ni/app/browse';
import { usePageFile, useTarget } from '@ni/app/data';
import { formatBytes, formatDateTime, formatHeight, formatLtcShort } from '@ni/lib/format';
import { shortId } from '@ni/lib/ids';
import { fromBase64, type PreviewFiles } from '@ni/lib/preview';
import { CodeEditor, type EditorLanguage } from '@ni/ui/editor';
import { useCopy } from '@ni/ui/hooks';
import { SiteFrame } from '@ni/ui/preview';
import { useNear } from './arrive';
import { Icon } from './icons';
import { ModelStage, ModelStill } from './model';
import { useModal } from './modal';
import { Trail } from './ring';
import { gistOf, laidOut } from './gist';
import { isSiteRouter } from './document';
import { PagePicture, useSitePicture } from './home';
import { bawkRenderer } from './bawk';
import { RecursiveFrame, RendererExample, useDocumentSource, useLiveLitecoin } from './recursive';
import { PdfPages, PdfStill } from './pdf';
import { monthEnd, monthKey, monthOf, Scrubber } from './scrub';
import { ago } from './when';
import { STANDARDS, TokenShelf, type TokenStandard } from './tokens';

/** The kinds in the order they are shown, each by its name and what one of them is called. */
const KINDS: [FileKind, string, string][] = [
  ['image', 'Images', 'image'], ['code', 'Code', 'code file'], ['font', 'Fonts', 'font'], ['audio', 'Audio', 'sound'], ['video', 'Video', 'video'],
  ['model', '3D models', 'model'], ['document', 'Documents', 'document'], ['archive', 'Archives', 'archive'], ['program', 'Programs', 'program'],
  ['text', 'Text', 'text'], ['data', 'Data', 'data file'], ['op', 'Mints and names', 'protocol message'], ['other', 'Other', 'other file'],
];
/** A file larger than this is not fetched just to be looked at: its line says what it is and how large. */
const SHOWN_BYTES = 1_048_576;
/** Sound and video are fetched whole to be played: an inscription is a few megabytes at most on Litecoin. */
const MEDIA_BYTES = 16 * 1_048_576;
/** A picture narrower than this is drawn pixel for pixel when it is enlarged, as ord draws it. */
const SMALL_PIXELS = 200;
const PAGE = 60;

const many = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
/** What a file is called: its type, or for a protocol's message (no type of its own) what it is. */
const called = (file: FileEntry): string => (file.kind === 'op' ? 'protocol message' : file.type);

/** The language a file's code is colored as, by its type. */
export function languageOf(type: string): EditorLanguage {
  const t = type.split(';')[0]!.trim().toLowerCase();
  if (t === 'text/html' || t === 'application/xhtml+xml' || t === 'image/svg+xml') return 'html';
  if (t === 'text/css') return 'css';
  if (/^(text|application)\/(x-)?(javascript|ecmascript)$/.test(t)) return 'javascript';
  if (t === 'application/json' || t.endsWith('+json')) return 'json';
  return 'text';
}

/** Code or text, not a page: what is shown as its code, colored (JavaScript, CSS, JSON, XML, plain text…). */
export const isCode = (type: string): boolean => {
  const t = type.split(';')[0]!.trim().toLowerCase();
  return !isPage(t) && t !== 'image/svg+xml' && (t.startsWith('text/') || /(json|javascript|ecmascript|xml|yaml|toml)$/.test(t));
};

/**
 * An inscription of code or text, opened as a place: the whole window its code, colored and read-only, with what a
 * protocol's message says above it; and above that what it is (its type and size) and Copy for its id.
 */
export function CodePlace({ target: t }: { target: Target }) {
  const id = t.ids.file!;
  const got = usePageFile(id);
  const text = got.data?.text ?? null;
  const type = got.data?.contentType ?? t.contentType ?? '';
  const gist = text !== null ? gistOf(text, type) : null;
  const json = gist !== null && /^\s*[{[]/.test(text ?? '');
  return (
    <div className="cr-code cr-lent">
      <header className="cr-code__bar">
        <b>{t.title && t.title !== shortId(id) ? t.title : shortId(id)}</b>
        <span className="cr-dim">{type}{got.data ? `, ${formatBytes(got.data.bytes)}` : ''}</span>
        {gist?.protocol && <span className="cr-code__gist">{gist.line} <span className="cr-dim">{gist.protocol}</span></span>}
        <span className="cr-code__fill" />
        <Copy text={id}>Copy id</Copy>
      </header>
      {got.isError ? <p className="cr-dim cr-code__said">{(got.error as Error).message}</p>
        : text === null ? (got.data ? <p className="cr-dim cr-code__said">Not text: {type}.</p> : null)
          : <CodeEditor key={id} value={json ? laidOut(text) : text} language={json ? 'json' : languageOf(type)} readOnly label={`The code of ${shortId(id)}, read-only`} />}
    </div>
  );
}

/** A page: what the viewer can show as a page as well as its code. */
export const isPage = (type: string): boolean => /^(text\/html|application\/xhtml\+xml)\b/i.test(type);

/** A file's bytes as a blob: URL the window may play, let go of when it is no longer shown. */
function useBlobUrl(base64: string | null, type: string): string | null {
  const url = useMemo(
    () => (base64 === null ? null : URL.createObjectURL(new Blob([fromBase64(base64) as BlobPart], { type }))),
    [base64, type],
  );
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/** How far ahead of the window pictures are fetched: about a screen, so the next rows are there when they come. */
const AHEAD = '100% 0px';
/** How long a picture must stay near before it is fetched: a list flung past, or gone through by the scrubber,
 *  doesn't fetch everything it passed, and what the window stops on comes first. */
const SETTLE_MS = 140;

/**
 * Where the element is: `near` while it is within a screen of the window (it is drawn only then: a list scrolled far
 * keeps no more pictures in memory than a few screens' worth), and `settled` once it has stayed near for SETTLE_MS
 * (it is fetched only then; once fetched it is kept, so coming back draws it at once).
 */
function useWhere(el: RefObject<Element | null>): { near: boolean; settled: boolean } {
  const always = typeof IntersectionObserver === 'undefined';
  const [near, setNear] = useState(always);
  const [settled, setSettled] = useState(always);
  useEffect(() => {
    const node = el.current;
    if (always || !node) return;
    let timer = 0;
    const seen = new IntersectionObserver((entries) => {
      const now = entries.some((e) => e.isIntersecting);
      setNear(now);
      clearTimeout(timer);
      if (now) timer = window.setTimeout(() => setSettled(true), SETTLE_MS);
    }, { root: node.closest('.cr-home'), rootMargin: AHEAD });
    seen.observe(node);
    return () => {
      clearTimeout(timer);
      seen.disconnect();
    };
  }, [el, always]);
  return { near, settled };
}

/** A picture of an image file, or a still of a 3D model, fetched once the list rests near it and it is small enough,
 *  and drawn while it is near. Until it has decoded, its place shows a slow sweep and what it is (GIF, 12 KB): never a
 *  blank square, and never a picture half drawn; then it comes in. Too large to fetch here, its place says its size. */
function Picture({ file }: { file: FileEntry }) {
  const box = useRef<HTMLSpanElement>(null);
  const { near, settled } = useWhere(box);
  const shown = file.bytes <= SHOWN_BYTES;
  const model = file.kind === 'model';
  // asked for only while near: a picture far away lets go of its bytes too (kept a few minutes, should it come back)
  const got = usePageFile(near && settled && shown && !model ? file.id : null).data;
  const [drawn, setDrawn] = useState(false);
  const showing = near && !!got;
  const isIn = (drawn && showing) || model;
  const what = (file.type.split('/')[1] ?? file.type).replace(/^x-|\+xml$/g, '').toUpperCase();
  return (
    <span ref={box} className={`cr-file__pic${isIn ? ' is-in' : shown ? ' is-coming' : ''}`}>
      {!isIn && <span className="cr-file__what">{shown ? what : `${what}, ${formatBytes(file.bytes)}`}</span>}
      {model && near && settled && shown ? <ModelStill id={file.id} size={256} />
        : showing ? <img src={`data:${file.type};base64,${got.base64}`} alt="" decoding="async" onLoad={() => setDrawn(true)} onError={() => setDrawn(false)} /> : null}
    </span>
  );
}

/** A video tile is fetched to show only up to this size: a larger one says its size, and plays where it is opened. */
const TILE_VIDEO_BYTES = 8 * 1_048_576;

/** A length of time as a player says it: 0:07, 3:25, 1:02:09. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.round(seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/**
 * A video in the list: a frame of it, fetched once the list rests near it and shown while it is near, with how long
 * it runs; under the pointer it plays, silent, round and round. Until its frame is there its place sweeps, saying
 * what it is.
 */
function VideoTile({ file }: { file: FileEntry }) {
  const box = useRef<HTMLSpanElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const { near, settled } = useWhere(box);
  const shown = file.bytes <= TILE_VIDEO_BYTES;
  const got = usePageFile(near && settled && shown ? file.id : null).data;
  const url = useBlobUrl(near && got ? got.base64 : null, file.type);
  const [drawn, setDrawn] = useState(false);
  const [length, setLength] = useState<number | null>(null);
  const isIn = drawn && !!url;
  const what = (file.type.split('/')[1] ?? file.type).replace(/^x-/, '').toUpperCase();
  const play = () => void video.current?.play().catch(() => {});
  const rest = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.min(0.1, (v.duration || 0) / 2);
  };
  return (
    <span ref={box} className={`cr-file__pic cr-file__pic--video${isIn ? ' is-in' : shown ? ' is-coming' : ''}`} onPointerEnter={play} onPointerLeave={rest}>
      {!isIn && <span className="cr-file__what">{shown ? what : `${what}, ${formatBytes(file.bytes)}`}</span>}
      {url && (
        <video ref={video} src={url} muted playsInline loop preload="auto"
          onLoadedMetadata={(e) => { setLength(e.currentTarget.duration); e.currentTarget.currentTime = Math.min(0.1, (e.currentTarget.duration || 0) / 2); }}
          onLoadedData={() => setDrawn(true)} onError={() => setDrawn(false)} />
      )}
      {length !== null && clock(length) && <span className="cr-file__len">{clock(length)}</span>}
      <span className="cr-file__mark" aria-hidden="true"><Icon name="play" size={14} /></span>
    </span>
  );
}

/** The one sound playing from the list: another started stops it. */
let playing: HTMLAudioElement | null = null;

/**
 * A sound in the list: a button that plays it there (fetched when first pressed), how long it is, and a line along
 * the row that fills as it plays. One plays at a time; leaving the list stops it.
 */
function Listen({ file }: { file: FileEntry }) {
  const [asked, setAsked] = useState(false);
  const got = usePageFile(asked && file.bytes <= MEDIA_BYTES ? file.id : null);
  const url = useBlobUrl(got.data ? got.data.base64 : null, file.type);
  const sound = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const [done, setDone] = useState(0);
  const [length, setLength] = useState<number | null>(null);
  const [cant, setCant] = useState(false);

  useEffect(() => {
    if (!url) return;
    const a = new Audio(url);
    sound.current = a;
    const tick = () => setDone(a.duration ? a.currentTime / a.duration : 0);
    a.addEventListener('loadedmetadata', () => setLength(a.duration));
    a.addEventListener('timeupdate', tick);
    a.addEventListener('play', () => setOn(true));
    a.addEventListener('pause', () => setOn(false));
    a.addEventListener('ended', () => { setOn(false); setDone(0); });
    a.addEventListener('error', () => setCant(true));
    if (playing && playing !== a) playing.pause();
    playing = a;
    void a.play().catch(() => setCant(true));
    return () => {
      a.pause();
      if (playing === a) playing = null;
      sound.current = null;
    };
  }, [url]);

  const press = () => {
    const a = sound.current;
    if (!a) return setAsked(true);
    if (a.paused) {
      if (playing && playing !== a) playing.pause();
      playing = a;
      void a.play().catch(() => setCant(true));
    } else a.pause();
  };
  const big = file.bytes > MEDIA_BYTES;
  return (
    <>
      <button type="button" className={`cr-file__play${on ? ' is-on' : ''}`} onClick={press} disabled={big || cant}
        aria-label={big ? `Too large to play here: ${formatBytes(file.bytes)}` : cant ? `This window can't play ${file.type}` : on ? 'Pause' : 'Play'}
        title={big ? `Too large to play here: ${formatBytes(file.bytes)}` : cant ? `This window can't play ${file.type}` : on ? 'Pause' : 'Play'}
        aria-busy={asked && got.isPending}>
        <Icon name={on ? 'pause' : 'play'} size={14} />
      </button>
      {length !== null && clock(length) && <span className="cr-file__len cr-file__len--row">{clock(length)}</span>}
      {(on || done > 0) && <span className="cr-file__heard" style={{ transform: `scaleX(${done})` }} aria-hidden="true" />}
    </>
  );
}

/** A document's tile: a PDF's first page, fetched once the list rests near it and drawn while it is near. */
function DocTile({ file }: { file: FileEntry }) {
  const box = useRef<HTMLSpanElement>(null);
  const { near, settled } = useWhere(box);
  const pdf = /^application\/pdf\b/i.test(file.type);
  const shown = pdf && file.bytes <= MEDIA_BYTES;
  const got = usePageFile(near && settled && shown ? file.id : null).data;
  const bytes = useMemo(() => (got ? fromBase64(got.base64) : null), [got]);
  const [drawn, setDrawn] = useState<string | null>(null);
  const isIn = drawn === file.id && near && !!bytes;
  const what = pdf ? 'PDF' : (file.type.split('/')[1] ?? file.type).toUpperCase();
  return (
    <span ref={box} className={`cr-file__pic cr-file__pic--doc${isIn ? ' is-in' : shown ? ' is-coming' : ''}`}>
      {!isIn && <span className="cr-file__what">{shown || !pdf ? what : `${what}, ${formatBytes(file.bytes)}`}</span>}
      {near && bytes && <PdfStill bytes={bytes} width={220} className="cr-file__sheet" onDrawn={() => setDrawn(file.id)} />}
    </span>
  );
}

/** How many of a script's first lines its tile shows. */
const SNIPPET_LINES = 16;

/** A code file's tile: a page (HTML) as it looks, still; a script or a stylesheet as its first lines. */
function CodeTile({ file, bitcoin }: { file: FileEntry; bitcoin: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const { near, settled } = useWhere(box);
  const page = isPage(file.type);
  const shown = file.bytes <= SHOWN_BYTES;
  const got = usePageFile(!page && near && settled && shown ? file.id : null).data;
  const lines = got?.text?.split(/\r?\n/).slice(0, SNIPPET_LINES).join('\n') ?? null;
  const what = (file.type.split('/')[1] ?? file.type).toUpperCase();
  if (page && shown) {
    return (
      <span ref={box} className="cr-file__pic cr-file__pic--page">
        <PagePicture file={file} bitcoin={bitcoin} className="cr-tile__frame" still at="row" />
      </span>
    );
  }
  return (
    <span ref={box} className={`cr-file__pic cr-file__pic--code${lines !== null && near ? ' is-in' : shown ? ' is-coming' : ''}`}>
      {lines !== null && near ? <pre>{lines}</pre> : <span className="cr-file__what">{shown ? what : `${what}, ${formatBytes(file.bytes)}`}</span>}
    </span>
  );
}

/** How large a file may be for its row to say what is in it. */
const GIST_BYTES = 4096;

/** What a small file says, on its row: a protocol's message as what it does, a text's first line, JSON's keys. Read
 *  once the list rests near it; until then, and for a larger file, its type. */
function RowGist({ file, near }: { file: FileEntry; near: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const { settled } = useWhere(box);
  const small = file.bytes <= GIST_BYTES && file.kind !== 'program' && file.kind !== 'archive' && file.kind !== 'font';
  const got = usePageFile(near && settled && small ? file.id : null).data;
  const gist = got?.text != null ? gistOf(got.text, got.contentType) : null;
  return (
    <span ref={box} className="cr-file__type">
      {gist ? <>{gist.line}<span className="cr-dim"> {gist.protocol ?? called(file)}</span></> : called(file)}
    </span>
  );
}

/** Who holds a file: their page, by the name they're known by. */
function Holder({ address, onGo }: { address: string; onGo: () => void }) {
  const who = useTarget(address).data?.owner?.name ?? null;
  return <a href={browseHref(address)} onClick={onGo} title={address}>{who ?? shortId(address)}</a>;
}

/** A value with a press that copies it. */
function Copy({ text, children }: { text: string; children: ReactNode }) {
  const { copied, copy } = useCopy();
  return <button type="button" className="cr-file__id" onClick={() => copy(text)} title="Copy">{copied ? 'Copied' : children}</button>;
}

/** What is known of a file: who holds it and what it is part of, shared by its line and its viewer. */
function useFileInfo(id: string | null) {
  const backend = useBackend();
  return useQuery({ queryKey: ['browse', 'file-info', id], queryFn: () => backend.fileInfo({ id: id! }), staleTime: 30_000, enabled: id !== null }).data;
}

/** Who made a file, as far as the chain says: who holds it, by the name they're known by, and the pack it is in. Asked
 *  for once the file comes near. */
function Maker({ id }: { id: string | null }) {
  const info = useFileInfo(id);
  const who = useTarget(info?.address ?? null).data?.owner?.name ?? null;
  const by = who ?? (info?.address ? shortId(info.address) : null);
  const words = [by && `by ${by}`, info && info.parents.length > 0 ? 'in a pack' : null].filter(Boolean).join(', ');
  return <span className="cr-file__by">{words}</span>;
}

/** One file in the list: what it is, who made it and how large. Pictures for images, a line for everything else. */
function File({ file, picture, onOpen, bitcoin }: { file: FileEntry; bitcoin: boolean; picture: boolean; onOpen: () => void }) {
  const box = useRef<HTMLLIElement>(null);
  const near = useNear(box);
  const sound = file.kind === 'audio';
  return (
    <li ref={box} className={picture ? 'cr-file cr-file--pic' : sound ? 'cr-file cr-file--sound' : 'cr-file'} data-time={file.time}>
      {sound && <Listen file={file} />}
      <button type="button" className="cr-file__open" onClick={onOpen} aria-label={`${called(file)}, ${formatBytes(file.bytes)}: look at it`}>
        {picture ? (
          <>
            {file.kind === 'video' ? <VideoTile file={file} /> : file.kind === 'document' ? <DocTile file={file} />
              : file.kind === 'code' ? <CodeTile file={file} bitcoin={bitcoin} /> : <Picture file={file} />}
            <Maker id={near ? file.id : null} />
            <span className="cr-dim">{called(file)}, {formatBytes(file.bytes)}</span>
          </>
        ) : (
          <>
            <RowGist file={file} near={near} />
            <Maker id={near ? file.id : null} />
            <span className="cr-dim">{formatBytes(file.bytes)}, block {formatHeight(file.height)}</span>
          </>
        )}
      </button>
      {!picture && <Copy text={file.id}>{shortId(file.id)}</Copy>}
    </li>
  );
}

/**
 * A file, opened over the list: itself in the middle (a picture, or its letters), and under it what is known of it.
 * `onPrev` and `onNext` are null at the ends.
 */
function Viewer({ file, onClose, onPrev, onNext, bitcoin }: { file: FileEntry; bitcoin: boolean; onClose: () => void; onPrev: (() => void) | null; onNext: (() => void) | null }) {
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose, { quiet: true });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // the keys of what has them (the code's cursor, a player's seeking) are its own
      if (e.target instanceof Element && e.target.closest('.cm-editor, audio, video, input, textarea, [contenteditable]')) return;
      if (e.key === 'ArrowLeft') onPrev?.();
      else if (e.key === 'ArrowRight') onNext?.();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onPrev, onNext]);

  const media = file.kind === 'audio' || file.kind === 'video';
  const pdf = /^application\/pdf\b/i.test(file.type);
  const small = file.bytes <= (media || pdf ? MEDIA_BYTES : SHOWN_BYTES);
  const got = usePageFile(small ? file.id : null);
  const info = useFileInfo(file.id);
  // the picture's own size, once it has loaded, for the file it belongs to
  const [drawn, setDrawn] = useState<{ id: string; width: number; height: number } | null>(null);
  const size = drawn?.id === file.id ? drawn : null;
  // an image of a type this window can't draw (a TIFF, say) says so instead
  const [undrawn, setUndrawn] = useState<string | null>(null);
  const picture = file.kind === 'image' && undrawn !== file.id;
  const text = got.data?.text ?? null;
  // sound and video, from the bytes fetched; one this window can't play says so
  const played = useBlobUrl(media && got.data ? got.data.base64 : null, file.type);
  const [unplayed, setUnplayed] = useState<string | null>(null);
  // a page is shown as a page first, and as its code at a press
  const page = isPage(file.type) && text !== null;
  const pdfBytes = useMemo(() => (pdf && got.data ? fromBase64(got.data.base64) : null), [pdf, got.data]);
  // a protocol's message, or any JSON: what it says above it, and the JSON laid out to be read
  const gist = text !== null && !page ? gistOf(text, got.data?.contentType ?? file.type) : null;
  const json = gist !== null && /^\s*[{[]/.test(text ?? '');
  const [asCode, setAsCode] = useState(false);
  const pageFiles = useMemo<PreviewFiles | null>(
    () => (page && got.data ? { 'index.html': { body: fromBase64(got.data.base64), contentType: got.data.contentType } } : null),
    [page, got.data],
  );
  const otherChain = bitcoin || info?.chain === 'bitcoin';
  const router = page && !asCode && !otherChain && isSiteRouter(text);
  const site = useSitePicture(router ? file.id : null);
  const direct = useDocumentSource(file.id, pageFiles?.['index.html']?.body, otherChain);
  const src = router ? site.src : direct;
  const renderer = useLiveLitecoin() && !otherChain && file.id === bawkRenderer;

  return (
    <dialog ref={box} className="cr-view" aria-label={`${called(file)}, ${shortId(file.id)}`}>
      <div className="cr-view__stage">
        <button type="button" className="cr-view__step" disabled={!onPrev} onClick={() => onPrev?.()} aria-label="The file before it" title="Before (Left)">
          <Icon name="back" size={18} />
        </button>
        <div className="cr-view__show" aria-busy={small && got.isPending}>
          {!small ? <p className="cr-dim">Too large to show here: {formatBytes(file.bytes)}. Open it to see it.</p>
            : got.isError ? <p className="cr-dim">{(got.error as Error).message}</p>
              : !got.data ? null
                : picture ? (
                  <img className={size && size.width < SMALL_PIXELS ? 'is-small' : undefined} src={`data:${file.type};base64,${got.data.base64}`} alt=""
                    onLoad={(e) => setDrawn({ id: file.id, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
                    onError={() => setUndrawn(file.id)} />
                ) : renderer && !asCode ? <RendererExample className="cr-view__page" onClose={onClose} />
                  : src && !asCode ? <RecursiveFrame src={src} title={`Page ${shortId(file.id)}`} className="cr-view__page" />
                  : router ? (site.files
                    ? <SiteFrame key={file.id} files={site.files} page={site.page} label={`Site ${shortId(file.id)}`} className="cr-view__page" />
                    : <p className="cr-dim">{site.unavailable ? 'Preview unavailable. Open the site to view it.' : 'Loading site…'}</p>)
                  : file.kind === 'model' ? <ModelStage id={file.id} base64={got.data.base64} className="cr-view__model" />
                  : media && unplayed === file.id ? <p className="cr-dim">This window can't play {file.type}. Open it to try.</p>
                  : media ? (!played ? null
                    : file.kind === 'audio' ? <audio key={file.id} className="cr-view__audio" src={played} controls onError={() => setUnplayed(file.id)}><track kind="captions" /></audio>
                      : <video key={file.id} className="cr-view__video" src={played} controls playsInline onError={() => setUnplayed(file.id)}><track kind="captions" /></video>)
                  : page && !asCode && pageFiles ? (
                    <SiteFrame key={file.id} files={pageFiles} page="index.html" label={`The page ${shortId(file.id)}`} className="cr-view__page" />
                  ) : pdfBytes ? (
                    <div className="cr-view__doc"><PdfPages key={file.id} bytes={pdfBytes} width={560} /></div>
                  ) : text !== null ? (
                    <div className="cr-view__code cr-lent">
                      {gist?.protocol && <p className="cr-view__gist"><b>{gist.line}</b> <span className="cr-dim">{gist.protocol}</span></p>}
                      <CodeEditor key={file.id} value={json ? laidOut(text) : text} language={json ? 'json' : languageOf(got.data.contentType || file.type)}
                        readOnly label={`The code of ${shortId(file.id)}, read-only`} />
                    </div>
                  ) : <p className="cr-dim">Not shown here. Open it to see it.</p>}
        </div>
        <button type="button" className="cr-view__step" disabled={!onNext} onClick={() => onNext?.()} aria-label="The file after it" title="After (Right)">
          <Icon name="forward" size={18} />
        </button>
      </div>

      <dl className="cr-view__facts">
        <dt>id</dt><dd><Copy text={file.id}>{file.id}</Copy></dd>
        <dt>number</dt><dd>{file.number.toLocaleString('en-US')}</dd>
        <dt>type</dt><dd>{file.kind === 'op' ? (got.data?.contentType ?? called(file)) : file.type}</dd>
        <dt>size</dt><dd>{formatBytes(file.bytes)}{size ? `, ${size.width} × ${size.height}` : ''}</dd>
        <dt>inscribed</dt><dd>{formatDateTime(new Date(file.time * 1000).toISOString())}, block {formatHeight(file.height)}</dd>
        {info?.address && <><dt>held by</dt><dd><Holder address={info.address} onGo={onClose} /></dd></>}
        {info && <><dt>location</dt><dd><code>{info.satpoint}</code></dd></>}
        {info?.value != null && <><dt>value</dt><dd>{formatLtcShort(info.value)} {info.chain === 'bitcoin' ? 'BTC' : 'LTC'}</dd></>}
        {info && info.parents.length > 0 && (
          <><dt>part of</dt><dd>{info.parents.map((p) => <a key={p} href={browseHref(p)} onClick={onClose}>{shortId(p)}</a>)}</dd></>
        )}
      </dl>

      <div className="cr-view__do">
        {page && (
          <fieldset className="cr-view__as" aria-label="Show it as" style={{ border: 0, padding: 0, margin: 0 }}>
            <button type="button" aria-pressed={!asCode} onClick={() => setAsCode(false)}>Page</button>
            <button type="button" aria-pressed={asCode} onClick={() => setAsCode(true)}>Code</button>
          </fieldset>
        )}
        <a className="cr-now__visit" href={browseHref(file.id)} onClick={onClose}>Open</a>
        <button type="button" className="cr-now__surf" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}

/** The Names tab's list, as `asked`: not a kind of file but the mirror's index of names. */
const NAMES = 'names';

/** A file of the list, or a name's registration (Names), which carries its name. */
type Named = FileEntry & { name?: string };

const named = (n: NameEntry): Named => ({ id: n.id, number: n.number, height: n.height, time: n.time, type: 'text/plain', kind: 'op', bytes: 0, name: n.name });

/** A name in the Names list: the name, which goes to it, who holds it (by the name they're known by), and when it was
 *  registered; Copy for its registration's id. */
function NameRow({ file, name }: { file: Named; name: string }) {
  const box = useRef<HTMLLIElement>(null);
  const near = useNear(box);
  const [now] = useState(Date.now);
  const when = ago(new Date(file.time * 1000).toISOString(), now);
  return (
    <li ref={box} className="cr-file cr-file--name" data-time={file.time}>
      <a className="cr-file__open" href={browseHref(name)} title={`Go to ${name}`}>
        <span className="cr-file__name">{name}</span>
        <Maker id={near ? file.id : null} />
        <span className="cr-dim">{when ? `${when}, ` : ''}block {formatHeight(file.height)}</span>
      </a>
      <Copy text={file.id}>{shortId(file.id)}</Copy>
    </li>
  );
}

/** Files open on these first, where there are any: moving pictures, the chain's oldest delight. */
const FIRST: { kind: FileKind; type: string } = { kind: 'image', type: 'image/gif' };

/** The files of the list in months, each month's under its name. */
function byMonth<T extends FileEntry>(files: T[]): { month: string; files: T[] }[] {
  const months: { month: string; files: T[] }[] = [];
  for (const f of files) {
    const month = monthOf(f.time);
    if (months.at(-1)?.month === month) months.at(-1)!.files.push(f);
    else months.push({ month, files: [f] });
  }
  return months;
}

export function FilesPage() {
  const backend = useBackend();
  // whose files: this network's, or Bitcoin's from the Bitcoin mirror (no names or tokens of Bitcoin's here)
  const [chain, setChain] = useState<'bitcoin' | null>(null);
  const on = chain ? { chain } : {};
  const types = useQuery({ queryKey: ['browse', 'file-types', chain], queryFn: () => backend.fileTypes(on), retry: chain ? 0 : 3 });
  const shelves = types.data ?? [];
  const kinds = KINDS.filter(([kind]) => shelves.some((s) => s.kind === kind));
  const opens = shelves.some((s) => s.kind === FIRST.kind && s.types.some((t) => t.type === FIRST.type));
  // the kind looked at and one of its types or all of them: GIFs until another is chosen, where there are any, else
  // the first kind that has files
  const [chosen, setChosen] = useState<{ kind: FileKind; type: string | null } | null>(null);
  // or the network's names (Names): every name registered, the newest first, from the mirror's name index
  const [names, setNames] = useState(false);
  // or the network's tokens (Tokens): runes, or LTC-20 as the mirror counts them
  const [tokens, setTokens] = useState<TokenStandard | null>(null);
  const kind = names || tokens ? null : chosen?.kind ?? (opens ? FIRST.kind : kinds[0]?.[0] ?? null);
  const shelf = shelves.find((s) => s.kind === kind) ?? null;
  const type = names || tokens ? null : chosen ? chosen.type : opens ? FIRST.type : null;
  const asked = tokens ? null : names ? NAMES : type ?? kind;
  // GIFs first among the images' types, the rest as the mirror has them (the fullest first)
  const shelfTypes = shelf ? [...shelf.types].sort((a, b) => Number(b.type === FIRST.type) - Number(a.type === FIRST.type)) : [];

  // where the list starts: the newest, or a month the scrubber went to (the first file after it, as the cursor)
  const [from, setFrom] = useState<{ time: number; cursor: string | null } | null>(null);
  const [going, setGoing] = useState<number | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const qc = useQueryClient();
  // the list from a cursor: the same query whether it is asked ahead (the scrubber held on a month) or shown
  const listFrom = (cursor: string) => ({
    queryKey: ['browse', 'files', chain, asked, cursor],
    queryFn: ({ pageParam }: { pageParam: string }): Promise<{ files: Named[]; more: boolean }> => (asked === NAMES
      ? backend.networkNames({ limit: PAGE, ...(pageParam ? { before: pageParam } : {}) }).then((p) => ({ files: p.names.map(named), more: p.more }))
      : backend.files({ ...on, type: asked!, limit: PAGE, ...(pageParam ? { before: pageParam } : {}) })),
    initialPageParam: cursor,
    getNextPageParam: (last: { more: boolean; files: FileEntry[] }) => (last.more ? last.files.at(-1)?.id : undefined),
  });
  const pages = useInfiniteQuery({ ...listFrom(from?.cursor ?? ''), enabled: asked !== null });
  // where a month begins in the list, by the first file after it: asked once, kept
  const cursorOf = (time: number) => qc.fetchQuery({
    queryKey: ['browse', 'file-after', chain, time],
    queryFn: () => backend.fileAfter({ ...on, time }),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const files: Named[] = pages.data?.pages.flatMap((p) => p.files) ?? [];
  // the file opened over the list, by its id; when it is the last one fetched, the file after it is the next page's
  const [opened, setOpened] = useState<string | null>(null);
  const at = opened === null ? -1 : files.findIndex((f) => f.id === opened);
  const after = at < 0 ? null
    : files[at + 1] ? () => setOpened(files[at + 1]!.id)
      : pages.hasNextPage ? () => void pages.fetchNextPage().then((next) => setOpened(next.data?.pages.at(-1)?.files[0]?.id ?? opened))
        : null;
  const total = type === null ? (shelf?.count ?? 0) : (shelf?.types.find((t) => t.type === type)?.count ?? 0);

  // more as the end of the list comes near: no button to press
  const page = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  useEffect(() => {
    const node = end.current;
    if (!node || !hasNextPage || isFetchingNextPage) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void fetchNextPage();
    }, { root: page.current, rootMargin: '1600px 0px' });
    seen.observe(node);
    return () => seen.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, files.length]);

  // the rail's span: from now back to the network's first file
  const oldest = useQuery({
    queryKey: ['browse', 'first-file', chain],
    queryFn: async () => {
      const first = await backend.fileAfter({ ...on, time: 0 });
      return (first ? (await backend.fileInfo({ id: first }))?.time : null) ?? null;
    },
    staleTime: Number.POSITIVE_INFINITY,
  }).data ?? null;
  const [newest] = useState(() => Math.floor(Date.now() / 1000));
  // when the files at the top of the window were made: the rail's mark
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const scroller = page.current;
    if (!scroller) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      const edge = scroller.getBoundingClientRect().top + 40;
      const items = scroller.querySelectorAll<HTMLElement>('[data-time]');
      let lo = 0;
      let hi = items.length - 1;
      // the first whose bottom is below the top edge (they are in order down the page)
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (items[mid]!.getBoundingClientRect().bottom < edge) lo = mid + 1;
        else hi = mid;
      }
      const time = Number(items[lo]?.dataset.time);
      setTop(Number.isFinite(time) ? time : null);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(look);
    };
    look();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [files.length]);

  const switchTo = (next: 'bitcoin' | null) => {
    setChain(next);
    setNames(false);
    setTokens(null);
    setChosen(null);
    setFrom(null);
    setLost(null);
    setOpened(null);
  };
  const choose = (next: { kind: FileKind; type: string | null }) => {
    setNames(false);
    setTokens(null);
    setChosen(next);
    setFrom(null);
    setLost(null);
  };
  const goTo = async (time: number) => {
    // a month already in the list is scrolled to: nothing to ask
    const there = page.current?.querySelector<HTMLElement>(`.cr-files__month[data-month="${monthKey(time)}"]`);
    if (there) {
      there.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    setGoing(time);
    setLost(null);
    try {
      const cursor = time >= monthEnd(newest) ? null : await cursorOf(time);
      setFrom(cursor === null ? null : { time, cursor });
      page.current?.querySelector('.cr-files__sum')?.scrollIntoView({ block: 'start' });
    } catch (e) {
      setLost((e as Error).message);
    } finally {
      setGoing(null);
    }
  };
  // a month the scrubber is held on: where it begins and its first page, asked for ahead
  const aim = (time: number) => {
    if (asked === null || time >= monthEnd(newest)) return;
    if (page.current?.querySelector(`.cr-files__month[data-month="${monthKey(time)}"]`)) return;
    void cursorOf(time).then((cursor) => (cursor ? qc.prefetchInfiniteQuery(listFrom(cursor)) : undefined)).catch(() => {});
  };
  const pictures = kind === 'image' || kind === 'model' || kind === 'video' || kind === 'document' || kind === 'code';

  return (
    <div ref={page} className="cr-home cr-files">
      <div className="cr-home__inner">
        <Trail steps={[{ label: 'Home', to: START }, { label: 'Files' }]} />
        <header className="cr-ring__head">
          <div>
            <h1>Files</h1>
            <p className="cr-dim">{chain
              ? 'Every file inscribed on Bitcoin, by what it is. A Litecoin site can use one by naming its id, as it does its own.'
              : 'Every file inscribed on the network, by what it is. A site uses one by naming its id: nothing is inscribed twice.'}</p>
            <nav className="cr-files__types cr-files__chains" aria-label="Chain">
              <button type="button" aria-pressed={chain === null} onClick={() => switchTo(null)}>Litecoin</button>
              <button type="button" aria-pressed={chain === 'bitcoin'} onClick={() => switchTo('bitcoin')}>Bitcoin</button>
            </nav>
          </div>
        </header>

        {types.isError ? <p className="cr-ring__note">{(types.error as Error).message}</p>
          : !types.data ? <p className="cr-dim" aria-busy="true">Looking up the files…</p>
            : kinds.length === 0 ? <p className="cr-ring__note">{chain
              ? 'The Bitcoin mirror is still reading Bitcoin from its first block: its files appear here as it reaches them.'
              : 'Nothing has been inscribed here yet.'}</p> : (
              <>
                <nav className="cr-files__kinds" aria-label="Kinds of file">
                  {!chain && <>
                    <button type="button" aria-pressed={names} onClick={() => { setNames(true); setTokens(null); setFrom(null); setLost(null); }}>Names</button>
                    <button type="button" aria-pressed={tokens !== null} onClick={() => { setNames(false); setTokens('rune'); setFrom(null); setLost(null); }}>Tokens</button>
                  </>}
                  {kinds.map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={k === kind} onClick={() => choose({ kind: k, type: null })}>
                      {label}<span className="cr-dim">{shelves.find((s) => s.kind === k)!.count.toLocaleString('en-US')}</span>
                    </button>
                  ))}
                </nav>
                {kind && shelf && shelfTypes.length > 1 && (
                  <nav className="cr-files__types" aria-label="Types">
                    <button type="button" aria-pressed={type === null} onClick={() => choose({ kind, type: null })}>All</button>
                    {shelfTypes.map((t) => (
                      <button key={t.type} type="button" aria-pressed={t.type === type} onClick={() => choose({ kind, type: t.type })}>
                        {t.type}<span className="cr-dim">{t.count.toLocaleString('en-US')}</span>
                      </button>
                    ))}
                  </nav>
                )}
                {tokens && (
                  <nav className="cr-files__types" aria-label="Kinds of token">
                    {STANDARDS.map(([s, label]) => (
                      <button key={s} type="button" aria-pressed={s === tokens} onClick={() => setTokens(s)}>{label}</button>
                    ))}
                  </nav>
                )}
                {tokens && (
                  <p className="cr-dim cr-files__sum">
                    {tokens === 'rune' ? 'Every rune etched, the newest first, as ord counts them.'
                      : 'Every LTC-20 token deployed, the newest first, counted as ord20-indexer counts them: the chain itself has no rules for LTC-20, so another index may count them otherwise.'}
                  </p>
                )}
                {names && (
                  <p className="cr-dim cr-files__sum">
                    Every name registered, the first of each{from ? `, from ${monthOf(from.time)} back` : ', the newest first'}
                    {from && <> <button type="button" className="cr-files__newest" onClick={() => setFrom(null)}>Back to the newest</button></>}
                  </p>
                )}
                {kind && (
                  <p className="cr-dim cr-files__sum">
                    {type === null ? many(total, KINDS.find(([k]) => k === kind)![2]) : `${total.toLocaleString('en-US')} of type ${type}`}
                    {from ? `, from ${monthOf(from.time)} back` : ', the newest first'}
                    {kind === 'program' ? '. noshi shows what a program is and never runs one.' : ''}
                    {from && <> <button type="button" className="cr-files__newest" onClick={() => setFrom(null)}>Back to the newest</button></>}
                  </p>
                )}
                {lost && <p className="cr-ring__note">{lost}</p>}

                {tokens ? <TokenShelf standard={tokens} scroller={page} /> : (
                <div className="cr-files__body">
                  <div>
                    {pages.isError ? <p className="cr-ring__note">{(pages.error as Error).message}</p>
                      : pages.data && files.length === 0 ? <p className="cr-ring__note">Nothing of this kind from then or before.</p> : (
                        <ul className={pictures ? 'cr-files__list cr-files__list--pics' : 'cr-files__list'} aria-busy={pages.isPending}>
                          {byMonth(files).map((m) => (
                            <Fragment key={`${m.month}-${m.files[0]!.id}`}>
                              <li className="cr-files__month" data-time={m.files[0]!.time} data-month={monthKey(m.files[0]!.time)}><h2>{m.month}</h2></li>
                              {m.files.map((f) => (names && f.name
                                ? <NameRow key={f.id} file={f} name={f.name} />
                                : <File key={f.id} file={f} bitcoin={!!chain} picture={pictures} onOpen={() => setOpened(f.id)} />))}
                            </Fragment>
                          ))}
                        </ul>
                      )}
                    <div ref={end} className="cr-files__end" aria-hidden={!pages.hasNextPage}>
                      {pages.isFetchingNextPage ? <span className="cr-dim">Loading more…</span> : null}
                    </div>
                  </div>
                  {oldest !== null && newest - oldest > 86_400 * 31 && (
                    <Scrubber newest={newest} oldest={oldest} at={from && top === null ? from.time : top} going={going} onGo={(t) => void goTo(t)} onAim={aim} />
                  )}
                </div>
                )}
              </>
            )}
      </div>
      {at >= 0 && (
        <Viewer file={files[at]!} bitcoin={!!chain} onClose={() => setOpened(null)} onPrev={at > 0 ? () => setOpened(files[at - 1]!.id) : null} onNext={after} />
      )}
    </div>
  );
}
