// BAWK v0.1.0 uses its actual /content/<id> path as data. A srcdoc preview
// cannot supply this identity, its CSP or the binary /r/undelegated-content responses.
import type { Target } from '@ni/backend/types';
import pins from '@ni/lib/bawk-ids.txt?raw';

// Shared with the native navigation policy. The first four rows are chat, gallery,
// picker and archive. The rest are exactly the ordered IDs in the gallery properties.
const [chat, gallery, picker, , ...birds] = pins.trim().split(/\r?\n/);
const entries = new Set([chat, gallery, picker, ...birds]);
export const bawkRenderer = 'c43df3bb143484f594eccbcd2b2c9e1d71c211f5a42bac5948d914812a00af65i0';

export const flock = gallery!;
export const firstBird = birds[0]!;

export function bawkContent(id: string): string | null {
  return entries.has(id) ? 'https://index.noshi.cc/content/' + id : null;
}

export function bawkPage(t: Target | undefined, live: boolean): string | null {
  if (!live || !t || t.missing || t.chain === 'bitcoin' || t.version ||
      (t.kind !== 'inscription' && t.kind !== 'site')) return null;
  const id = t.ids.file;
  if (!id || t.ids.root || (t.path && t.path !== 'index.html')) return null;
  // A delegated bird stores an octet-stream and has no HTML tree in the resolver.
  if (t.tree && t.tree['index.html'] !== id) return null;
  return bawkContent(id);
}
