// CBOR and gallery properties: byte-for-byte against ord 0.29.1's src/properties.rs tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hex } from '@scure/base';
import { cbor, encodeProperties, decodeProperties, idToBytes } from '../src/index.js';

// ord's test helpers: txid(n) is the hex digit n repeated 64 times, inscription_id(n) is `${txid(n)}i${n}`
const txid = (n) => n.toString(16).repeat(64);
const inscriptionId = (n) => `${txid(n)}i${n}`;

// A tiny writer that mirrors minicbor's Encoder calls in ord's tests
function encoder() {
  const parts = [];
  const head = (major, n) => {
    if (n < 24) parts.push(major << 5 | n);
    else if (n < 256) parts.push(major << 5 | 24, n);
    else throw new Error('test encoder: too long');
  };
  const e = {
    map: (n) => (head(5, n), e),
    array: (n) => (head(4, n), e),
    u8: (n) => (head(0, n), e),
    str: (s) => {
      const b = new TextEncoder().encode(s);
      head(3, b.length);
      parts.push(...b);
      return e;
    },
    bytes: (b) => (head(2, b.length), parts.push(...b), e),
    bool: (v) => (parts.push(v ? 0xf5 : 0xf4), e),
    null: () => (parts.push(0xf6), e),
    done: () => Uint8Array.from(parts),
  };
  return e;
}

const empty = { gallery: [], title: null, traits: {} };

test('cbor: integers take their shortest head, maps keep insertion order', () => {
  const cases = [[0, '00'], [23, '17'], [24, '1818'], [255, '18ff'], [256, '190100'], [65536, '1a00010000'],
    [2 ** 32, '1b0000000100000000'], [-1, '20'], [-25, '3818'], [true, 'f5'], [false, 'f4'], [null, 'f6'],
    ['foo', '63666f6f'], [new Uint8Array([1, 2]), '420102'], [[1, [2]], '820181' + '02'],
    [new Map([[1, 'a'], [0, 'b']]), 'a2016161006162'], [{ b: 1, a: 2 }, 'a2616201616102']];
  for (const [value, want] of cases) {
    assert.equal(hex.encode(cbor.encode(value)), want, String(value));
    const back = cbor.decode(hex.decode(want));
    if (value instanceof Map || value instanceof Uint8Array || Array.isArray(value)) assert.deepEqual(back, value);
    else if (typeof value !== 'object' || value === null) assert.equal(back, value);
  }
  assert.equal(cbor.decode(cbor.encode(2n ** 64n - 1n)), 2n ** 64n - 1n);
  assert.throws(() => cbor.encode(1.5), /integers/);
  assert.throws(() => cbor.encode(undefined), /undefined/);
  assert.throws(() => cbor.decode(hex.decode('bf')), /indefinite/);
  assert.throws(() => cbor.decode(hex.decode('c100')), /tags/);
  assert.throws(() => cbor.decode(hex.decode('0000')), /trailing/);
  assert.throws(() => cbor.decode(hex.decode('63666f')), /past the end/);
});

test("properties: ord's encode vector (inline form)", () => {
  // properties.rs `fn encode()`: the buffer is built by hand with minicbor's Encoder
  const buffer = encoder()
    .map(2).u8(0).array(3)
    // item 0
    .map(2).u8(0).bytes(idToBytes(inscriptionId(0))).u8(1).map(1).u8(0).str('bar')
    // item 1
    .map(2).u8(0).bytes(idToBytes(inscriptionId(1))).u8(1).map(2).u8(0).str('baz').u8(1).map(1).str('abc').str('xyz')
    // item 2
    .map(1).u8(0).bytes(idToBytes(inscriptionId(2)))
    // attributes
    .u8(1).map(2).u8(0).str('foo').u8(1).map(1).str('hello').bool(true)
    .done();
  const props = {
    gallery: [
      { id: inscriptionId(0), title: 'bar' },
      { id: inscriptionId(1), title: 'baz', traits: { abc: 'xyz' } },
      { id: inscriptionId(2) },
    ],
    title: 'foo',
    traits: { hello: true },
  };
  assert.equal(hex.encode(encodeProperties(props, { form: 'inline' })), hex.encode(buffer));
  // inscription ids in values: internal-order txid, then the index with trailing zero bytes stripped
  assert.equal(hex.encode(idToBytes(inscriptionId(0))), '00'.repeat(32));
  assert.equal(hex.encode(idToBytes(inscriptionId(1))), `${'11'.repeat(32)}01`);
  assert.equal(hex.encode(idToBytes(`${'ab'.repeat(31)}cd` + 'i256')), `cd${'ab'.repeat(31)}0001`);

  const decoded = decodeProperties(buffer);
  assert.deepEqual(decoded, {
    gallery: [
      { id: inscriptionId(0), title: 'bar', traits: {} },
      { id: inscriptionId(1), title: 'baz', traits: { abc: 'xyz' } },
      { id: inscriptionId(2), title: null, traits: {} },
    ],
    title: 'foo',
    traits: { hello: true },
  });

  // auto keeps the shorter of the two forms, and both decode to the same properties
  const inline = encodeProperties(props, { form: 'inline' });
  const packed = encodeProperties(props, { form: 'packed' });
  const auto = encodeProperties(props);
  assert.equal(auto.length, Math.min(inline.length, packed.length));
  assert.deepEqual(decodeProperties(packed), decoded);
  assert.deepEqual(decodeProperties(auto), decoded);
});

test("properties: ord's packed and decode cases", () => {
  assert.equal(encodeProperties({}), null);
  assert.equal(encodeProperties({ gallery: [] }, { form: 'packed' }), null);
  assert.deepEqual(decodeProperties(new Uint8Array()), empty);

  // packed_round_trip, packed_non_zero_index, packed_shared_txids, packed_round_trip_with_attributes_and_non_zero_index
  const rounds = [
    { gallery: [{ id: inscriptionId(0), title: 'foo' }, { id: inscriptionId(1) }] },
    { gallery: [{ id: inscriptionId(1) }] },
    { gallery: [0, 1, 2].map((i) => ({ id: `${txid(0)}i${i}` })) },
    { gallery: [{ id: `${txid(0)}i3`, title: 'foo' }] },
  ];
  for (const props of rounds) {
    const packed = encodeProperties(props, { form: 'packed' });
    const back = decodeProperties(packed);
    assert.deepEqual(back.gallery.map((g) => [g.id, g.title]), props.gallery.map((g) => [g.id, g.title ?? null]));
  }
  // Packed: the index rides in key 2 only when it isn't 0
  assert.equal(hex.encode(encodeProperties({ gallery: [{ id: inscriptionId(0) }] }, { form: 'packed' })),
    `a20081a0025820${'00'.repeat(32)}`);
  assert.equal(hex.encode(encodeProperties({ gallery: [{ id: inscriptionId(1) }] }, { form: 'packed' })),
    `a20081a10201025820${'11'.repeat(32)}`);
  // packed_shared_txids: one txid and three indexes is shorter packed, so auto picks packed
  const shared = { gallery: [0, 1, 2].map((i) => ({ id: `${txid(0)}i${i}` })) };
  assert.deepEqual(encodeProperties(shared), encodeProperties(shared, { form: 'packed' }));
  // packed_empty_gallery
  assert.ok(encodeProperties({ title: 'foo' }, { form: 'packed' }));

  // trait_names_may_not_be_duplicated
  const dup = encoder().map(1).u8(1).map(1).u8(1).map(2).str('foo').null().str('foo').null().done();
  assert.deepEqual(decodeProperties(dup), empty);
  // invalid_gallery_item_produces_empty_gallery
  const invalid = encoder().map(1).u8(0).array(2).map(1).u8(0).bytes(idToBytes(inscriptionId(0)))
    .map(1).u8(0).bytes([1, 2, 3]).done();
  assert.deepEqual(decodeProperties(invalid), empty);
  // packed_invalid_txids_length_produces_empty_gallery
  const short = encoder().map(2).u8(0).array(1).map(0).u8(2).bytes(new Uint8Array(31)).done();
  assert.deepEqual(decodeProperties(short), empty);
  // fewer_packed_txids_with_inline_ids_is_valid
  const fewer = encoder().map(2).u8(0).array(2).map(0).map(1).u8(0).bytes(idToBytes(inscriptionId(1)))
    .u8(2).bytes(new Uint8Array(32)).done();
  assert.deepEqual(decodeProperties(fewer).gallery.map((g) => g.id), [inscriptionId(0), inscriptionId(1)]);
  // fewer_packed_txids_without_inline_ids_clears_gallery
  const cleared = encoder().map(2).u8(0).array(2).map(0).map(0).u8(2).bytes(new Uint8Array(32)).done();
  assert.deepEqual(decodeProperties(cleared).gallery, []);
  // extra_packed_txids_are_ignored
  const extra = encoder().map(2).u8(0).array(1).map(0).u8(2)
    .bytes([...new Uint8Array(32), ...new Uint8Array(32).fill(0x11)]).done();
  assert.deepEqual(decodeProperties(extra).gallery.map((g) => g.id), [inscriptionId(0)]);
});

test("properties: ord's trait representation and input checks", () => {
  // trait_cbor_representation
  for (const [value, want] of [[false, 'f4'], [true, 'f5'], [null, 'f6'], [0, '00'], [1, '01'], ['foo', '63666f6f']]) {
    const bytes = encodeProperties({ traits: { t: value } });
    assert.equal(hex.encode(bytes), `a101a101a16174${want}`);
    assert.deepEqual(decodeProperties(bytes).traits, { t: value });
  }
  assert.throws(() => encodeProperties({ traits: { t: 1.5 } }), /boolean, an integer/);
  assert.throws(() => encodeProperties({ traits: [['a', 1], ['a', 2]] }), /Duplicate trait/);
  assert.throws(() => encodeProperties({ gallery: [{ id: 'nope' }] }), /Invalid inscription id/);
  assert.throws(() => encodeProperties({ title: 'x' }, { form: 'tiny' }), /Unknown properties form/);
});
