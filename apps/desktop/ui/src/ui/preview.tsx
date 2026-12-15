// ni-desktop-ui — a site in a frame: preview.html in an iframe sandboxed without allow-same-origin, so a site's scripts
// run in an opaque origin, never next to the wallet (packages/builder, Safety). The desktop app serves preview.html
// from an origin of its own besides (app/platform.tsx). The app sends it the site's files and the page to show; the
// shell makes the page self-contained there (src/preview/shell.ts), so a site's HTML is never parsed in the app's own
// document. Clicks on links come back as messages: the site's own pages, other names, and the old web.
//
// SiteFrame is the frame alone: the browser shows published sites in it, full size. SitePreview adds the bar and the
// notes the editor's preview has. EditFrame is the same frame with the page editable in place (Composer's Normal
// view, preview/edit.ts): what comes back from it is the edited blocks' markup and the caret's state, nothing else,
// and the app checks it before it goes into the source.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOptionalBackend } from '../app/backend';
import { usePlatform } from '../app/platform';
import { fromBase64, recursiveContentIds, type EditRender, type PreviewFile, type PreviewFiles } from '../lib/preview';
import type { SiteApi } from '../lib/siteapi';
import { cn } from './cn';
import { ActionIcon } from './icons/actions';
import { Button, IconButton } from './primitives';

const MAX_RECURSIVE_BYTES = 2 * 1024 * 1024;
const recursiveCache = new Map<string, PreviewFile>();
const fetching = new Map<string, Promise<PreviewFile | null>>();

export interface FrameLinks {
  /** A link to another page of the same site, with its fragment ("#links"). */
  onOpenPath?: (path: string, hash: string) => void;
  /** A link to another name: "/ni/bob.ltc/", "ni://bob.ltc/about.html". */
  onGo?: (href: string) => void;
  /** A link to the old web (http, https, mailto…). */
  onExternal?: (href: string) => void;
}

export function SiteFrame({
  files, page, hash = '', api = null, label, className, onOpenPath, onGo, onExternal, reload = 0, decorative = false, lazy = false,
  whole = false,
}: FrameLinks & {
  files: PreviewFiles | null;
  page: string | null;
  hash?: string;
  /** What the page's own mirror would answer it: the preview has no network (lib/siteapi.ts). */
  api?: SiteApi | null;
  label: string;
  className?: string;
  /** Changing it loads the frame afresh. */
  reload?: number;
  /** A picture of a site (What's Cool!, a webring): out of the tab order and hidden from screen readers. */
  decorative?: boolean;
  /** Loaded once it scrolls near the window. */
  lazy?: boolean;
  /**
   * The page has the machine, as a browser's own tab would (apps/crash): it may go full screen, lock the pointer,
   * read gamepads and ask for XR. Still no wallet, no IPC, no network.
   */
  whole?: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const backend = useOptionalBackend();
  const { previewUrl } = usePlatform();
  // Resolve recursive `/content/<id>` assets referenced by HTML/CSS inscriptions into data: URLs while preserving the zero-network sandbox
  const missingRecursive = useMemo(() => (files ? recursiveContentIds(files) : []), [files]);
  const [resolved, setResolved] = useState<{ source: PreviewFiles; files: PreviewFiles } | null>(null);
  useEffect(() => {
    if (!backend || !files || !missingRecursive.length) return;
    let alive = true;
    const read = async (id: string) => {
      const cached = recursiveCache.get(id);
      if (cached) return cached;
      const current = fetching.get(id);
      if (current) return current;
      const pending = backend.fetch({ location: id }).then((got) => {
        if (got.bytes > MAX_RECURSIVE_BYTES || !got.base64) return null;
        const hit = { body: fromBase64(got.base64), contentType: got.contentType };
        if (recursiveCache.size >= 64) recursiveCache.delete(recursiveCache.keys().next().value!);
        recursiveCache.set(id, hit);
        return hit;
      }).catch(() => null).finally(() => fetching.delete(id));
      fetching.set(id, pending);
      return pending;
    };
    void Promise.all(missingRecursive.map(read)).then((assets) => {
      if (!alive) return;
      const merged = { ...files };
      assets.forEach((asset, i) => { if (asset) merged['/content/' + missingRecursive[i]] = asset; });
      setResolved({ source: files, files: merged });
    });
    return () => { alive = false; };
  }, [backend, files, missingRecursive, reload]);
  // Never start scripts with just half of their inputs or reuse the previous site's files.
  const effectiveFiles = !backend || !missingRecursive.length ? files : resolved?.source === files ? resolved.files : null;
  // The shell says it's ready once per load: a reload makes a new frame, which says so again
  const [readyFor, setReadyFor] = useState(-1);
  const ready = readyFor === reload;
  const loaded = useRef(reload);
  const links = useRef<FrameLinks>({});
  useLayoutEffect(() => {
    links.current = { onOpenPath, onGo, onExternal };
    loaded.current = reload;
  });

  // What the page is told is the same thing for as long as it says the same. A block that changes nothing here still
  // makes the answers anew (the target they are made from carries the block's height), and sending them again would
  // load the page from nothing: a game or a measurement in it would be lost every block.
  const said = JSON.stringify(api);
  // oxlint-disable-next-line react/exhaustive-deps
  const told = useMemo(() => api, [said]);

  const send = useCallback(() => {
    const w = frame.current?.contentWindow;
    if (!w || !effectiveFiles) return;
    w.postMessage({ files: effectiveFiles, page, hash, api: told }, '*');
  }, [effectiveFiles, page, hash, told]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = (e.data ?? {}) as { niPreview?: string; path?: string; hash?: string; href?: string };
      if (m.niPreview === 'ready') setReadyFor(loaded.current);
      else if (m.niPreview === 'open' && typeof m.path === 'string') links.current.onOpenPath?.(m.path, typeof m.hash === 'string' ? m.hash : '');
      else if (m.niPreview === 'go' && typeof m.href === 'string') links.current.onGo?.(m.href);
      else if (m.niPreview === 'external' && typeof m.href === 'string') links.current.onExternal?.(m.href);
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!ready) return undefined;
    const t = setTimeout(send, 120);
    return () => clearTimeout(t);
  }, [ready, send]);

  return (
    <iframe
      key={reload}
      ref={frame}
      className={cn('preview__frame', className)}
      src={previewUrl}
      sandbox={whole ? 'allow-scripts allow-pointer-lock' : 'allow-scripts'}
      {...(whole ? { allow: 'fullscreen; gamepad; xr-spatial-tracking' } : {})}
      title={label}
      referrerPolicy="no-referrer"
      {...(decorative ? { tabIndex: -1, 'aria-hidden': true } : {})}
      {...(lazy ? { loading: 'lazy' as const } : {})}
    />
  );
}

/** What the edit frame says: an edited block, Enter, Backspace or Delete at a block's edge, the caret, undo, redo. */
export type EditMessage =
  | { niPreview: 'edit'; gen: number; block: number; html: string }
  | { niPreview: 'split'; gen: number; block: number; before: string; after: string }
  | { niPreview: 'join'; gen: number; block: number; edge: 'start' | 'end' }
  | { niPreview: 'caret'; gen: number; block: number; tag: string; center: boolean; list: boolean; bold: boolean; italic: boolean; underline: boolean; link: string | null; selected: boolean; text: string }
  | { niPreview: 'edit-ready'; gen: number; blocks: number; refused: number }
  | { niPreview: 'undo'; gen: number }
  | { niPreview: 'redo'; gen: number }
  | { niPreview: 'no-block'; gen: number };

const EDIT_KINDS = new Set(['edit', 'split', 'join', 'caret', 'edit-ready', 'undo', 'redo', 'no-block']);

/** The shape of a message from the edit frame, checked field by field before anything reads it. */
function editMessage(d: unknown): EditMessage | null {
  if (!d || typeof d !== 'object') return null;
  const m = d as Record<string, unknown>;
  if (typeof m.niPreview !== 'string' || !EDIT_KINDS.has(m.niPreview) || typeof m.gen !== 'number') return null;
  const num = (k: string) => typeof m[k] === 'number' && Number.isSafeInteger(m[k]);
  const str = (k: string) => typeof m[k] === 'string' && (m[k] as string).length <= 1 << 20;
  switch (m.niPreview) {
    case 'edit':
      return num('block') && str('html') ? (m as unknown as EditMessage) : null;
    case 'split':
      return num('block') && str('before') && str('after') ? (m as unknown as EditMessage) : null;
    case 'join':
      return num('block') && (m.edge === 'start' || m.edge === 'end') ? (m as unknown as EditMessage) : null;
    case 'caret':
      return num('block') && str('tag') ? (m as unknown as EditMessage) : null;
    default:
      return m as unknown as EditMessage;
  }
}

export interface EditFrameHandle {
  /** A command for the page: bold, italic, underline, color, link, image, unlink, selectAll, delete, insertText, focus. */
  command: (name: string, value?: unknown) => void;
}

/** The page, editable in place, in the sandboxed preview: Composer's Normal view. */
export const EditFrame = forwardRef<EditFrameHandle, {
  files: PreviewFiles | null;
  page: string | null;
  edit: EditRender | null;
  label: string;
  onMessage: (m: EditMessage) => void;
  className?: string;
}>(function EditFrame({ files, page, edit, label, onMessage, className }, ref) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { previewUrl } = usePlatform();
  const [ready, setReady] = useState(false);
  const handler = useRef(onMessage);
  useLayoutEffect(() => {
    handler.current = onMessage;
  });

  useImperativeHandle(ref, () => ({
    command: (name, value) => frame.current?.contentWindow?.postMessage({ cmd: { name, value } }, '*'),
  }), []);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      if ((e.data as { niPreview?: string })?.niPreview === 'ready') {
        setReady(true);
        return;
      }
      const m = editMessage(e.data);
      if (m) handler.current(m);
    };
    addEventListener('message', onMsg);
    return () => removeEventListener('message', onMsg);
  }, []);

  // each render of the page (a new generation) goes in whole, and only then: the frame shows the edits typed there
  // already, and the files change with them (the draft's pictures and styles go with the next render)
  const latest = useRef({ files, page });
  useLayoutEffect(() => {
    latest.current = { files, page };
  });
  const has = !!files;
  useEffect(() => {
    const w = frame.current?.contentWindow;
    if (!ready || !w || !has || !edit) return;
    w.postMessage({ files: latest.current.files, page: latest.current.page, edit }, '*');
  }, [ready, has, edit]);

  return (
    <iframe
      ref={frame}
      className={cn('preview__frame', className)}
      src={previewUrl}
      sandbox="allow-scripts"
      title={label}
      referrerPolicy="no-referrer"
    />
  );
});

export function SitePreview({
  files, page, onOpenPath, onGo, label = 'Site preview',
}: {
  files: PreviewFiles | null;
  page: string | null;
  /** A link in the preview to another file of the draft. */
  onOpenPath?: (path: string) => void;
  /** A link in the preview to another name: the browser can open it. */
  onGo?: (href: string) => void;
  label?: string;
}) {
  const [note, setNote] = useState<{ text: string; go?: string } | null>(null);
  const [nonce, setNonce] = useState(0);

  return (
    <div className="preview">
      <div className="preview__bar">
        <span>Preview</span>
        <span className="preview__path">{page ?? ''}</span>
        <span className="spacer" />
        <IconButton
          size="sm"
          label="Reload preview"
          icon={<ActionIcon name="reload" />}
          onClick={() => {
            setNote(null);
            setNonce((n) => n + 1);
          }}
        />
      </div>
      <SiteFrame
        files={files}
        page={page}
        label={label}
        reload={nonce}
        onOpenPath={(path) => onOpenPath?.(path)}
        onGo={(href) => setNote({ text: `That link goes to another name (${href.slice(0, 60)}).`, go: href })}
        onExternal={(href) => setNote({ text: `Links to the old web (${String(href).slice(0, 60)}) open in your browser from the live site.` })}
      />
      {note && (
        <p className="preview__note">
          <ActionIcon name="open" />
          {note.text}
          {note.go && onGo && <Button size="sm" variant="ghost" className="preview__go" onClick={() => onGo(note.go!)}>Open it in the browser</Button>}
        </p>
      )}
    </div>
  );
}
