import { expect, it } from 'vitest';
import { siteZip } from './siteZip';

it('writes intact bytes, standard CRC32 and a central directory, rejecting unsafe paths', async () => {
  const bytes = await siteZip([{ path: 'a/b', base64: btoa('123456789') }]).arrayBuffer();
  const view = new DataView(bytes);
  expect(view.getUint32(14, true)).toBe(0xcbf43926);
  expect(new TextDecoder().decode(bytes.slice(30, 47))).toBe('site/a/b123456789');
  const central = view.getUint32(bytes.byteLength - 6, true);
  expect(view.getUint32(central, true)).toBe(0x02014b50);
  for (const path of ['../a', '/b', 'a/../b']) expect(() => siteZip([{ path, base64: '' }])).toThrow();
});
