// Envelope bytes for every tag, checked against a hand-built script that follows ord's builder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import { hex } from '@scure/base';
import { toTags, revealScript, parseRevealTx, idToBytes, encodeProperties, cbor } from '../src/index.js';

const utf8 = (s) => new TextEncoder().encode(s);
const PUB = hex.decode('cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115');
const PARENT0 = `${'ab'.repeat(32)}i0`;
const PARENT1 = `${'cd'.repeat(32)}i1`;
const DELEGATE = `${'ef'.repeat(32)}i300`;

// rust-bitcoin's push_slice: always a data push (never OP_1..OP_16), shortest push opcode
function push(bytes) {
  const n = bytes.length;
  if (n <= 75) return [n, ...bytes];
  if (n <= 255) return [0x4c, n, ...bytes];
  return [0x4d, n & 0xff, n >> 8, ...bytes];
}
const field = (tag, value) => [...push([tag]), ...push(value)];
const chunked = (tag, value) => {
  const out = [];
  for (let i = 0; i < value.length; i += 520) out.push(...field(tag, value.subarray(i, i + 520)));
  return out;
};

// A fake one-input transaction whose witness carries `script`, the way a script-path spend does
function txWith(script) {
  return btc.RawTx.encode({
    version: 2,
    segwitFlag: true,
    inputs: [{ txid: new Uint8Array(32).fill(1), index: 0, finalScriptSig: new Uint8Array(), sequence: 0xfffffffd }],
    outputs: [{ amount: 10_000n, script: hex.decode(`5120${'00'.repeat(32)}`) }],
    witnesses: [[new Uint8Array(64), script, new Uint8Array(65).fill(0xc0)]],
    lockTime: 0,
  });
}

test('every tag, in ord order: two parents, chunked metadata, properties, pointer', () => {
  const metadata = cbor.encode({ note: 'x'.repeat(591) }); // 600 bytes: chunks of 520 and 80
  assert.equal(metadata.length, 600);
  const properties = encodeProperties({ gallery: [{ id: PARENT0, title: 'home' }], title: 'neighborhood' });
  const body = new Uint8Array(700).fill(0x61);
  const ins = {
    contentType: 'text/html;charset=utf-8',
    contentEncoding: 'br',
    metaprotocol: 'ni',
    parents: [PARENT0, PARENT1],
    delegate: DELEGATE,
    pointer: 10_001,
    metadata,
    properties,
    propertyEncoding: 'br',
    body,
  };
  const expected = Uint8Array.from([
    ...push(PUB), 0xac, // <key> OP_CHECKSIG
    0x00, 0x63, ...push(utf8('ord')), // OP_FALSE OP_IF "ord"
    ...field(1, utf8(ins.contentType)),
    ...field(9, utf8('br')),
    ...field(7, utf8('ni')),
    ...field(3, idToBytes(PARENT0)),
    ...field(3, idToBytes(PARENT1)),
    ...field(11, idToBytes(DELEGATE)),
    ...field(2, [0x11, 0x27]), // 10001 little-endian
    ...chunked(5, metadata),
    ...chunked(17, properties),
    ...field(19, utf8('br')),
    0x00, ...push(body.subarray(0, 520)), ...push(body.subarray(520)), // body tag, then 520-byte chunks
    0x68, // OP_ENDIF
  ]);
  const script = revealScript(PUB, [ins]);
  assert.equal(hex.encode(script), hex.encode(expected));
  // the metadata split really is 520 + 80, with the tag repeated
  assert.equal(chunked(5, metadata).length, (2 + 3 + 520) + (2 + 2 + 80));
  // parent values: 32 bytes for index 0, 33 for index 1; delegate i300 → 2 index bytes
  assert.equal(idToBytes(PARENT0).length, 32);
  assert.equal(idToBytes(PARENT1).length, 33);
  assert.equal(hex.encode(idToBytes(DELEGATE).subarray(32)), '2c01');

  const [env, ...rest] = parseRevealTx(txWith(script));
  assert.equal(rest.length, 0);
  assert.equal(env.input, 0);
  assert.equal(env.contentType, ins.contentType);
  assert.equal(env.contentEncoding, 'br');
  assert.equal(env.metaprotocol, 'ni');
  assert.deepEqual(env.parents, [PARENT0, PARENT1]);
  assert.equal(env.delegate, DELEGATE);
  assert.equal(env.pointer, 10_001);
  assert.deepEqual(env.metadata, metadata);
  assert.deepEqual(env.properties, properties);
  assert.equal(env.propertyEncoding, 'br');
  assert.deepEqual(env.body, body);
  assert.equal(env.duplicateField, true); // repeated parent and metadata tags, exactly as ord writes them
  assert.equal(env.pushnum || env.stutter || env.incompleteField || env.unrecognizedEvenField, false);
});

test('one tag at a time', () => {
  const base = [...push(PUB), 0xac, 0x00, 0x63, ...push(utf8('ord'))];
  const end = [0x00, ...push([1, 2, 3]), 0x68];
  const body = new Uint8Array([1, 2, 3]);
  const cases = [
    [{ contentType: 'text/plain' }, field(1, utf8('text/plain'))],
    [{ contentEncoding: 'gzip' }, field(9, utf8('gzip'))],
    [{ metaprotocol: 'ni' }, field(7, utf8('ni'))],
    [{ parents: [PARENT1] }, field(3, idToBytes(PARENT1))],
    [{ delegate: PARENT0 }, field(11, idToBytes(PARENT0))],
    [{ pointer: 1 }, field(2, [1])], // a 1-byte push, never OP_1 (which ord flags as pushnum)
    [{ pointer: 2 ** 40 }, field(2, [0, 0, 0, 0, 0, 1])],
    [{ metadata: cbor.encode({ a: 1 }) }, field(5, cbor.encode({ a: 1 }))],
    [{ properties: { title: 't' } }, field(17, encodeProperties({ title: 't' }))],
    [{}, []],
  ];
  for (const [ins, tags] of cases) {
    const script = revealScript(PUB, [{ ...ins, body }]);
    assert.equal(hex.encode(script), hex.encode(Uint8Array.from([...base, ...tags, ...end])), JSON.stringify(ins));
    const [env] = parseRevealTx(txWith(script));
    assert.deepEqual(env.body, body);
    assert.equal(env.pushnum, false);
  }
});

test('several envelopes in one input get consecutive ids', () => {
  const script = revealScript(PUB, [
    { contentType: 'text/plain', body: utf8('a') },
    { contentType: 'text/plain', pointer: 1, body: utf8('b') },
    { contentType: 'text/plain', pointer: 2, body: utf8('c') },
  ]);
  const raw = txWith(script);
  const opts = { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true };
  const txid = btc.Transaction.fromRaw(raw, opts).id;
  const envs = parseRevealTx(hex.encode(raw));
  assert.deepEqual(envs.map((e) => [e.id, e.offset, e.pointer, new TextDecoder().decode(e.body)]),
    [[`${txid}i0`, 0, null, 'a'], [`${txid}i1`, 1, 1, 'b'], [`${txid}i2`, 2, 2, 'c']]);
});

test("ord's parser rules: pushnum, no envelope in key-path inputs, tag validation", () => {
  // OP_1 as the content-type tag is a pushnum envelope (cursed before the jubilee)
  const script = Uint8Array.from([...push(PUB), 0xac, 0x00, 0x63, ...push(utf8('ord')), 0x51, ...push(utf8('x')),
    0x00, 0x68]);
  const [env] = parseRevealTx(txWith(script));
  assert.equal(env.pushnum, true);
  assert.equal(env.contentType, 'x');
  assert.deepEqual(env.body, new Uint8Array());
  // an even tag nobody knows makes the inscription unbound
  const even = Uint8Array.from([...push(PUB), 0xac, 0x00, 0x63, ...push(utf8('ord')), ...field(66, [1]), 0x68]);
  assert.equal(parseRevealTx(txWith(even))[0].unrecognizedEvenField, true);
  assert.equal(parseRevealTx(txWith(even))[0].body, null);

  assert.throws(() => toTags({ parents: ['bad'] }), /Invalid parent/);
  assert.throws(() => toTags({ parents: [PARENT0, PARENT0] }), /twice/);
  assert.throws(() => toTags({ metadata: { a: 1 } }), /CBOR bytes/);
  assert.throws(() => toTags({ propertyEncoding: 'br' }), /needs properties/);
  assert.deepEqual(Object.keys(toTags({ properties: { title: 't' }, contentType: 'a/b', parents: [PARENT0] })),
    ['contentType', 'parent', 'unknown']);
});
