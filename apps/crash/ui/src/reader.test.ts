import { describe, expect, it } from 'vitest';
import { archiveEntry, archiveReader, needsReader } from './reader';

describe('compatibility frame for the original archive', () => {
  const encode = (id: string) => new TextEncoder().encode(
    ('<html data-recursive><body><script defer src="/content/' + id + '"></script></body></html>').padStart(576),
  );

  it('uses the adapter only with the pinned entry and script', () => {
    const body = encode(archiveReader);
    expect(needsReader(archiveEntry, body)).toBe(true);
    expect(needsReader(archiveEntry, encode('0'.repeat(64) + 'i0'))).toBe(false);
    expect(needsReader(archiveReader, body)).toBe(false);
    expect(needsReader(archiveEntry, body.subarray(1))).toBe(false);
    expect(needsReader(archiveEntry, undefined)).toBe(false);
  });
});
