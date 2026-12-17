// The original Heretic Archive reader predates Safari's async stream iterator.
// Restrict the adapter to the original entry and the same site's stream shim.
// No content from the supplied page is executed. The sandbox loads the pinned reader with SRI.
export const archiveRoot = '7747212d2cb1c33c2aa0dcaa924b710fefb5ca539eeeff9c4621ef97cf2a35bdi0';
export const streamHash = 'sha256-5P0WDr3PXohWuOHVkDzks9CvZp7nU6AzkwvW9G/8JHQ=';
export const archiveEntry = '01a2f6957d6f7825a1834fa4998f5fd5122aa00a7b9c3d31ec2204f17cb42e61i1';
export const archiveReader = '6c6d7ad337b4fb94f07f8a8523880b42700a3961700f2fdc18604971065eef07i0';

export function needsReader(id: string | undefined, body: Uint8Array | undefined, root?: string): boolean {
  if (!body || !id) return false;
  const original = id === archiveEntry && body.length === 576;
  const revised = root === archiveRoot && body.length === 894;
  if (!original && !revised) return false;
  const source = new TextDecoder().decode(body);
  return (original || source.includes(streamHash)) && source.includes(' data-recursive>') &&
    source.endsWith('<script defer src="/content/' + archiveReader + '"></script></body></html>');
}
