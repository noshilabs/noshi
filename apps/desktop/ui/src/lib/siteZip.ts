// Stored ZIP entries preserve the exact uploaded bytes, including images and other binary files.
// Browser drafts are bounded by local storage and the protocol's file count, well below ZIP64.
import { MAX_TREE_ENTRIES, normalizePath } from './paths';

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

export function siteZip(files: { path: string; base64: string }[]): Blob {
  if (!files.length || files.length > MAX_TREE_ENTRIES) throw Error('Invalid site file count.');
  const entries: BlobPart[] = [], directory: BlobPart[] = [];
  let offset = 0, size = 0;
  const seen = new Set<string>();
  for (const { path, base64 } of files) {
    if (!normalizePath(path) || seen.has(path.toLowerCase())) throw Error('Invalid or duplicate path: ' + path);
    seen.add(path.toLowerCase());
    const name = new TextEncoder().encode('site/' + path);
    const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true); // 1980-01-01, the earliest DOS date
    local.setUint32(14, crc32(data), true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
    central.setUint32(42, offset, true);
    entries.push(local.buffer, name, data);
    directory.push(central.buffer, name);
    offset += 30 + name.length + data.length;
    size += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...entries, ...directory, end.buffer], { type: 'application/zip' });
}
