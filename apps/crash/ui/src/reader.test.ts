import { describe, expect, it } from 'vitest';
import { archiveEntry, archiveReader, archiveRoot, needsReader, streamHash } from './reader';

describe('compatibility frame for the original archive', () => {
  const encode = (id: string) => new TextEncoder().encode(
    ('<html data-recursive><body><script defer src="/content/' + id + '"></script></body></html>').padStart(576),
  );

  it('keeps a compatibility revision on its original site and reader', () => {
    const id = 'a'.repeat(64) + 'i1';
    const revision = new TextEncoder().encode((streamHash + new TextDecoder().decode(encode(archiveReader))).padStart(894));
    expect(needsReader(id, revision, archiveRoot)).toBe(true);
    expect(needsReader(id, revision, id)).toBe(false);
    expect(needsReader(id, encode(archiveReader), archiveRoot)).toBe(false);
    expect(needsReader(id, revision.fill(0), archiveRoot)).toBe(false);
  });

  it('uses the adapter only with the pinned entry and script', () => {
    const body = encode(archiveReader);
    expect(needsReader(archiveEntry, body)).toBe(true);
    expect(needsReader(archiveEntry, encode('0'.repeat(64) + 'i0'))).toBe(false);
    expect(needsReader(archiveReader, body)).toBe(false);
    expect(needsReader(archiveEntry, body.subarray(1))).toBe(false);
    expect(needsReader(archiveEntry, undefined)).toBe(false);
  });
});
