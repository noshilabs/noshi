// Runs test/vectors.json, the cases every NI implementation must agree on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  isInscriptionId, isRef, resolveRef, normalizeName, isIcannTld, siteHost, hostName, normalizePath, contentTypeFor, parseOp,
  encodeOp,
  listVersions, selectVersion, parsePin, filePath
} from '../src/index.js';

const vectors = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));

function bodyOf(v) {
  return v.bodyHex !== undefined ? Uint8Array.from(Buffer.from(v.bodyHex, 'hex')) : new TextEncoder().encode(v.body);
}

function children(list) {
  return list.map((c) => ({ id: c.id, height: c.height, op: parseOp(new TextEncoder().encode(c.body), c.contentType) }));
}

test('inscription ids and refs', () => {
  for (const s of vectors.ids.valid) assert.equal(isInscriptionId(s), true, s);
  for (const s of vectors.ids.invalid) assert.equal(isInscriptionId(s), false, String(s));
  for (const s of vectors.ids.refs.valid) assert.equal(isRef(s), true, s);
  for (const s of vectors.ids.refs.invalid) assert.equal(isRef(s), false, String(s));
  for (const { ref, commit, expected } of vectors.ids.resolve) assert.equal(resolveRef(ref, commit), expected, `${ref} in ${commit}`);
});

test('names', () => {
  for (const [input, expected] of vectors.names.valid) assert.equal(normalizeName(input), expected, JSON.stringify(input));
  for (const input of vectors.names.invalid) assert.equal(normalizeName(input), null, JSON.stringify(input));
  for (const input of vectors.names.invalidNonString) assert.equal(normalizeName(input), null, JSON.stringify(input));
});

test('ICANN TLDs: the list ni-protocol pins, word for word', () => {
  const list = readFileSync(new URL('../../ord/ord/crates/ni-protocol/src/icann-tlds.txt', import.meta.url), 'utf8');
  const [version, ...tlds] = list.trim().split('\n');
  assert.match(version, /^# Version \d{10}/);
  assert.ok(readFileSync(new URL('../src/icann.js', import.meta.url), 'utf8').includes(version.slice(2)), 'tools/icann.mjs');
  for (const tld of tlds) assert.equal(isIcannTld(tld.toLowerCase()), true, tld);
  for (const tld of ['ltc', 'litecoin', 'lits', 'sats', 'COM']) assert.equal(isIcannTld(tld), false, tld);
});

test('site hosts', async () => {
  for (const [name, label] of vectors.hosts.site) assert.equal(await siteHost(name), label, JSON.stringify(name));
  for (const [label, read] of vectors.hosts.read) assert.deepEqual(hostName(label), read, label);
});

test('paths', () => {
  for (const p of vectors.paths.valid) assert.equal(normalizePath(p), p, JSON.stringify(p));
  for (const p of vectors.paths.invalid) assert.equal(normalizePath(p), null, JSON.stringify(p));
  for (const [p, type] of vectors.contentTypes) assert.equal(contentTypeFor(p), type, p);
});

test('valid ops parse to their normalized form', async (t) => {
  for (const v of vectors.ops.valid) {
    await t.test(v.description, () => {
      const op = parseOp(bodyOf(v), v.contentType);
      // what the wallet tags it with (ord's tag 7): ni on every op but a name
      if (op !== null) assert.equal(encodeOp(op).metaprotocol ?? null, vectors.metaprotocol[op.op], 'metaprotocol');
      if (v.expectedJson !== undefined) {
        assert.notEqual(op, null);
        assert.equal(new TextDecoder().decode(encodeOp(op).body), v.expectedJson);
        return;
      }
      assert.deepEqual(op, v.expected);
      // the same op from a string body, and back through the canonical encoding
      assert.deepEqual(parseOp(v.body, v.contentType), v.expected);
      assert.deepEqual(parseOp(encodeOp(op).body, encodeOp(op).contentType), v.expected);
    });
  }
});

test('invalid ops parse to null', async (t) => {
  for (const v of vectors.ops.invalid) {
    await t.test(v.description, () => assert.equal(parseOp(bodyOf(v), v.contentType), null));
  }
});

test('pins', () => {
  for (const [text, expected] of vectors.pins) assert.deepEqual(parsePin(text), expected, JSON.stringify(text));
});

test('versions: numbering and pins', async (t) => {
  for (const v of vectors.versions) {
    await t.test(v.description, () => {
      const kids = children(v.children);
      assert.deepEqual(listVersions(kids).map((x) => [x.id, x.number]), v.list);
      for (const { pin, expected, number } of v.select) {
        const got = selectVersion(kids, pin);
        assert.equal(got?.id ?? null, expected, JSON.stringify(pin));
        if (expected !== null) assert.equal(got.number, number, JSON.stringify(pin));
      }
    });
  }
});

test('file lookup in a commit', async (t) => {
  for (const v of vectors.files) {
    await t.test(v.description, () => {
      const op = parseOp(v.body, 'application/json');
      for (const [path, expected] of v.cases) assert.equal(filePath(op, v.commitId, path), expected, JSON.stringify(path));
    });
  }
});

// The Rust port (ni-protocol in our ord fork's crates, which the fork and ni-core use) runs a copy of this very
// file, so the fork builds alone: the two are the same, byte for byte
const rust = new URL('../../ord/ord/crates/ni-protocol/tests/vectors.json', import.meta.url);
test('the Rust port runs these vectors', { skip: !existsSync(rust) && 'no ord fork checkout' }, () => {
  assert.equal(readFileSync(rust, 'utf8'), readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
});
