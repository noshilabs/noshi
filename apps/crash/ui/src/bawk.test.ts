import { describe, expect, it } from 'vitest';
import type { Target } from '@ni/backend/types';
import pins from '@ni/lib/bawk-ids.txt?raw';
import { bawkPage } from './bawk';

const [chat, gallery, picker, archive, ...birds] = pins.trim().split(/\r?\n/);
const content = 'https://index.noshi.cc/content/';
const target = (id: string, extra = {}) => ({
  kind: 'inscription', location: id, ids: { file: id }, path: 'index.html',
  tree: { 'index.html': id }, yours: false, editable: false, claimable: false, behind: 0, height: 1, ...extra,
} satisfies Target);

describe('BAWK recursive mainnet pages', () => {
  it('preserves the actual IDs of the chat, gallery, picker and every bird', () => {
    expect(new Set(birds).size).toBe(1000);
    expect(chat).toBe('ae759cf5cabf3471423ee00a518c826db536c80d568f8cb430b0f98ca2ecc9b2i0');
    for (const id of [chat!, gallery!, picker!, ...birds]) {
      expect(id).toMatch(/^[0-9a-f]{64}i0$/);
      expect(bawkPage(target(id), true)).toBe(content + id);
    }
    const bird = target(birds[0]!, { tree: undefined, contentType: 'application/octet-stream' });
    expect(bawkPage(bird, true)).toBe(content + birds[0]);
    const delegate = 'c43df3bb143484f594eccbcd2b2c9e1d71c211f5a42bac5948d914812a00af65i0';
    // The renderer is a dependency. Its own id is neither a bird nor the gallery.
    expect(bawkPage(target(delegate), true)).toBeNull();
  });

  it('leaves the archive reader, arbitrary inscriptions and other chains alone', () => {
    for (const id of [archive!, '0'.repeat(64)+'i0', chat+'?x', '../'+gallery, '']) {
      expect(bawkPage(target(id), true)).toBeNull();
    }
    expect(bawkPage(undefined, true)).toBeNull();
    expect(bawkPage(target(chat!), false)).toBeNull();
    for (const extra of [{chain:'bitcoin'}, {kind:'file'}, {missing:true}, {version:{}},
      {path:'other.html'}, {tree:{}}, {ids:{root:gallery,file:chat}}]) {
      expect(bawkPage(target(chat!, extra), true)).toBeNull();
    }
  });
});
