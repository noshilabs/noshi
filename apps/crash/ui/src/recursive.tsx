import { useMemo } from 'react';
import { useStatus, useTarget } from '@ni/app/data';
import { usePlatform } from '@ni/app/platform';
import { REAL } from './flags';
import { browseHref } from '@ni/app/browse';
import { bawkContent, firstBird, flock } from './bawk';
import { documentUrl, isRecursivePage } from './document';
import { archiveEntry, needsReader } from './reader';

export function useLiveLitecoin() {
  const { webLive } = usePlatform();
  const network = useStatus().data?.network;
  return !!webLive || (REAL && network === 'mainnet');
}

/** One decision for a card, the Files dialog and a visit. Only published
 * Litecoin HTML can opt into this path. Keep drafts and site bundles local. */
export function useDocumentSource(id: string | undefined, body: Uint8Array | undefined,
  bitcoin = false, root?: string | null) {
  const { webLive } = usePlatform();
  const live = useLiveLitecoin() && !bitcoin;
  const recursive = useMemo(() => live && body && isRecursivePage(id, new TextDecoder().decode(body)),
    [id, body, live]);
  // The archive needs the pinned stream adapter on Safari. BAWK's worker
  // runtime also needs HTTPS on native WebKit (only its release is allowed).
  const archive = recursive && needsReader(id, body, root ?? undefined);
  const pinned = recursive && !webLive && id && bawkContent(id);
  const native = useTarget(recursive && !webLive && !pinned && !archive ? id ?? null : null).data;
  if (!id || !live) return null;
  if (archive) return webLive ? './reader.html' : documentUrl(archiveEntry, true);
  if (pinned) return pinned;
  if (!recursive || native?.chain === 'bitcoin') return null;
  return documentUrl(id, !!webLive, native?.url);
}

// Cards have no input, sound, downloads or wallet channel. Even when opened,
// the document retains an opaque origin with no top navigation or popups.
export function RecursiveFrame({ src, className, onLoad, title, decorative = false }: {
  src: string; className: string; onLoad?: () => void; title: string; decorative?: boolean;
}) {
  return <iframe key={src} title={title} className={className} referrerPolicy="no-referrer"
    sandbox={decorative ? 'allow-scripts' : 'allow-scripts allow-downloads'}
    allow={decorative ? "autoplay 'none'; fullscreen 'none'" : 'fullscreen'}
    tabIndex={decorative ? -1 : undefined} aria-hidden={decorative || undefined}
    src={src} onLoad={onLoad} />;
}

// The shared renderer is not itself a model fragment. It can only run
// using the URL of a real delegate. Identify the example everywhere it runs.
export function RendererExample({ className, decorative, onLoad, onClose }: {
  className: string; decorative?: boolean; onLoad?: () => void; onClose?: () => void;
}) {
  return (
    <span className={'cr-renderer' + (decorative ? ' cr-renderer--small' : '')}>
      <RecursiveFrame src={bawkContent(firstBird)!} title="BAWK shared renderer on bird #0001"
        className={className} decorative={decorative} onLoad={onLoad} />
      <span className="cr-renderer__label">
        {decorative ? 'Example #0001' : <>
          Shared renderer · Example <a href={browseHref(firstBird)} onClick={onClose}>#0001</a>
          <a href={browseHref(flock)} onClick={onClose}>View flock</a>
        </>}
      </span>
    </span>
  );
}
