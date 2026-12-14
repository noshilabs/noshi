// Op builders and the canonical encoding.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nameOp, setOp, commitOp, ringOp, signOp, guestbookOp, encodeOp, parseOp, filePath, listVersions, selectVersion,
  MAX_OP_BYTES, MAX_SIGN_CHARS,
} from '../src/index.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const text = (op) => new TextDecoder().decode(encodeOp(op).body);

test('builders normalize and validate', () => {
  assert.deepEqual(nameOp(' Alice.LTC '), { p: 'ni', op: 'name', name: 'alice.ltc' });
  assert.deepEqual(setOp({ site: A + 'i0' }), { p: 'ni', op: 'set', site: A + 'i0' });
  assert.deepEqual(ringOp({ title: 'Area 51', members: ['Bob.LTC', A + 'i0'] }),
    { p: 'ni', op: 'ring', title: 'Area 51', members: ['bob.ltc', A + 'i0'] });
  assert.throws(() => nameOp('alice'), RangeError);
  assert.throws(() => nameOp('alice.com'), RangeError);
  assert.throws(() => nameOp(42), TypeError);
  assert.throws(() => setOp({ site: 'i0' }), RangeError);
  assert.throws(() => setOp({}), TypeError);
  assert.throws(() => setOp({ site: A + 'i0', records: { BAD: 'x' } }), RangeError);
  assert.throws(() => commitOp({ tree: {} }), RangeError);
  assert.throws(() => commitOp({ tree: { '/x': 'i1' } }), RangeError);
  assert.throws(() => commitOp({ tree: { x: 'nope' } }), RangeError);
  assert.throws(() => commitOp({ tree: { x: 'i1' }, message: 5 }), TypeError);
  assert.throws(() => commitOp({ tree: { x: 'i1' }, rings: new Array(17).fill(A + 'i0') }), RangeError);
  assert.throws(() => ringOp({ title: '', members: [] }), RangeError);
  assert.throws(() => ringOp({ title: 'x' }), TypeError);
});

test('guestbook builders: a sign\'s name normalized, its message plain text; the owner\'s rules', () => {
  assert.deepEqual(signOp({ site: A + 'i0', name: ' Bob.LTC ', message: 'Love the stars!\nCome back' }),
    { p: 'ni', op: 'sign', site: A + 'i0', name: 'bob.ltc', message: 'Love the stars!\nCome back' });
  assert.equal(text(signOp({ message: 'hi', site: A + 'i0' })),
    `{"p":"ni","op":"sign","site":"${A}i0","message":"hi"}`);
  assert.equal(signOp({ site: A + 'i0', message: '😀'.repeat(MAX_SIGN_CHARS) }).message.length, 2 * MAX_SIGN_CHARS);
  assert.throws(() => signOp({ site: 'bob.ltc', message: 'hi' }), RangeError);
  assert.throws(() => signOp({ site: A + 'i0' }), TypeError);
  assert.throws(() => signOp({ site: A + 'i0', message: '' }), RangeError);
  assert.throws(() => signOp({ site: A + 'i0', message: '😀'.repeat(MAX_SIGN_CHARS + 1) }), RangeError);
  assert.throws(() => signOp({ site: A + 'i0', name: 'nope', message: 'hi' }), RangeError);
  for (const unshown of ['a\tb', 'a\r\nb', '\u001b[2J', '\u007f', '\u0085', '\u202e', '\u2068']) {
    assert.throws(() => signOp({ site: A + 'i0', message: unshown }), /plain text/, JSON.stringify(unshown));
  }
  assert.equal(text(guestbookOp({ signers: 'names', hide: ['Spam.LTC', B + 'i1'] })),
    `{"p":"ni","op":"guestbook","hide":["spam.ltc","${B}i1"],"signers":"names"}`);
  assert.equal(text(guestbookOp()), '{"p":"ni","op":"guestbook"}');
  assert.throws(() => guestbookOp({ signers: 'Names' }), RangeError);
  assert.throws(() => guestbookOp({ hide: ['i1'] }), RangeError);
  assert.throws(() => guestbookOp({ hide: new Array(1001).fill('a.ltc') }), RangeError);
});

test('canonical encoding: key order, sorted tree, omitted optionals', () => {
  const op = commitOp({ rings: [B + 'i0'], message: 'hi', parent: A + 'i0', tree: { 'z.html': 'i2', 'a/b.css': 'i1', 'index.html': B + 'i3' } });
  assert.equal(text(op),
    `{"p":"ni","op":"commit","tree":{"a/b.css":"i1","index.html":"${B}i3","z.html":"i2"},"parent":"${A}i0","message":"hi","rings":["${B}i0"]}`);
  assert.equal(text(commitOp({ tree: { 'index.html': 'i1' } })), '{"p":"ni","op":"commit","tree":{"index.html":"i1"}}');
  assert.equal(text(setOp({ records: { ltc: 'x' }, site: A + 'i0' })), `{"p":"ni","op":"set","site":"${A}i0","records":{"ltc":"x"}}`);
  assert.equal(text(nameOp('alice.ltc')), 'alice.ltc');
  assert.equal(encodeOp(nameOp('alice.ltc')).contentType, 'text/plain;charset=utf-8');
  assert.equal(encodeOp(setOp({ site: A + 'i0' })).contentType, 'application/json');
  assert.ok(encodeOp(nameOp('alice.ltc')).body instanceof Uint8Array);
});

test('encodeOp round-trips through parseOp', () => {
  const ops = [
    nameOp('xn--mnchen-3ya.litecoin'),
    setOp({ site: A + 'i0', records: { ltc: 'ltc1p', avatar: B + 'i0', note: 'héllo 😀' } }),
    commitOp({ tree: { 'index.html': 'i1', 'img/me.gif': B + 'i9' }, parent: A + 'i0', message: 'ünïcode 😀', rings: [] }),
    ringOp({ title: 'Area 51 😀', members: ['alice.ltc', A + 'i0'] })
  ];
  for (const op of ops) assert.deepEqual(parseOp(encodeOp(op).body, encodeOp(op).contentType), op);
});

test('encodeOp refuses invalid or unknown input', () => {
  assert.throws(() => encodeOp(null), TypeError);
  assert.throws(() => encodeOp({ p: 'x', op: 'name', name: 'alice.ltc' }), RangeError);
  assert.throws(() => encodeOp({ p: 'ni', op: 'transfer' }), RangeError);
  assert.throws(() => encodeOp({ p: 'ni', op: 'name', name: 'nope' }), RangeError);
  assert.throws(() => encodeOp({ p: 'ni', op: 'commit', tree: { 'index.html': 'i1' }, mesage: 'typo' }), TypeError);
});

test('non-commit ops never count as versions', () => {
  const kids = [
    { id: A + 'i0', height: 1, op: nameOp('alice.ltc') },
    { id: A + 'i1', height: 2, op: commitOp({ tree: { 'index.html': 'i1' } }) },
    { id: A + 'i2', height: 3, op: null }
  ];
  assert.deepEqual(listVersions(kids).map((v) => v.id), [A + 'i1']);
  assert.equal(selectVersion(kids).id, A + 'i1');
  assert.equal(filePath(nameOp('alice.ltc'), A + 'i0', 'index.html'), null);
  assert.equal(filePath(selectVersion(kids).op, A + 'i1', 'index.html'), A + 'i1');
});

test('an op over MAX_OP_BYTES is not an op, as bytes or as a string', () => {
  const op = (pad) => `{"p":"ni","op":"guestbook","signers":"names","pad":"${'x'.repeat(pad)}"}`;
  const fits = op(MAX_OP_BYTES - op(0).length);
  assert.equal(fits.length, MAX_OP_BYTES);
  assert.equal(parseOp(new TextEncoder().encode(fits), 'application/json')?.signers, 'names');
  assert.equal(parseOp(fits, 'application/json')?.signers, 'names');
  const over = op(MAX_OP_BYTES - op(0).length + 1);
  assert.equal(parseOp(new TextEncoder().encode(over), 'application/json'), null);
  assert.equal(parseOp(over, 'application/json'), null);
  // counted in UTF-8 bytes, not string length
  const wide = op(MAX_OP_BYTES - op(0).length - 1).replace('xx', 'é');
  assert.equal(parseOp(wide, 'application/json')?.signers, 'names');
  assert.equal(parseOp(wide.replace('xx', 'éé'), 'application/json'), null);
});
