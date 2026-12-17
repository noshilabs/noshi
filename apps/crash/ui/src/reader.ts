// The original Heretic Archive reader predates Safari's async stream iterator.
// Pin both immutable files. A later edition must go through normal resolution.
export const archiveEntry = '01a2f6957d6f7825a1834fa4998f5fd5122aa00a7b9c3d31ec2204f17cb42e61i1';
export const archiveReader = '6c6d7ad337b4fb94f07f8a8523880b42700a3961700f2fdc18604971065eef07i0';

export function needsReader(id: string | undefined, body: Uint8Array | undefined): boolean {
  if (id !== archiveEntry || body?.length !== 576) return false;
  const source = new TextDecoder().decode(body);
  return source.includes(' data-recursive>') &&
    source.endsWith('<body><script defer src="/content/' + archiveReader + '"></script></body></html>');
}
