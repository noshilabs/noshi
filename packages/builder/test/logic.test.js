// The builder's logic without a browser: QR codes, amounts, names, diffs, drafts, the sealed wallet, config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qrEncode, qrSvg } from '../src/qr.js';
import { parseLtc, formatLtc, roundUpLtc, paymentUri, aboutTime, short, ago } from '../src/format.js';
import { cleanName, nameStatus, nearbyNames, indexRows, filterNames } from '../src/names.js';
import { diffTrees, diffLines, foldDiff } from '../src/diff.js';
import {
  FLOPPY, addFiles, renameFile, freePath, floppy, draftProblem, makeFile, readTemplates, isTextPath, sortFiles,
  insertGif, decodeText,
} from '../src/draft.js';
import { seal, unseal, openWallet, cleanPhrase } from '../src/keystore.js';
import { mergeConfig } from '../src/config.js';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const bits = (m) => createHash('sha256').update(m.modules.flat().map(Number).join('')).digest('hex').slice(0, 16);

test('qrEncode: matches the qrcode package (byte mode, level M), version and mask included', () => {
  // Checked module for module against qrcode 1.5.4 for every mask; these are its automatic choices
  const cases = [
    ['hi', 1, 2, '69f439bee9c38226'],
    ['litecoin:rltc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr?amount=0.00034567', 6, 2,
      '34a753ed84e131f4'],
    ['x'.repeat(60), 4, 0, '3b239892bb588062'],
    ['é'.repeat(100), 10, 0, '1f4105ad86b6f9e2'],
    ['a'.repeat(213), 10, 1, 'c463831103cf2588'],
  ];
  for (const [text, version, mask, hash] of cases) {
    const qr = qrEncode(text);
    assert.deepEqual([qr.version, qr.mask, qr.size, bits(qr)], [version, mask, version * 4 + 17, hash], text);
  }
  assert.throws(() => qrEncode('a'.repeat(214)), RangeError);
  assert.match(qrSvg('hi', { label: 'a "QR"' }), /^<svg [^>]*aria-label="a &#34;QR&#34;"/);
});

test('amounts: parse, format, round up for payment links', () => {
  assert.equal(parseLtc('0.05'), 5_000_000);
  assert.throws(() => parseLtc('1.123456789'));
  assert.equal(formatLtc(10_496), '0.00010496');
  assert.equal(roundUpLtc(10_496), '0.000105');
  assert.equal(roundUpLtc(100_000_000), '1');
  assert.equal(paymentUri('rltc1pabc', 10_496), 'litecoin:rltc1pabc?amount=0.000105');
  assert.equal(paymentUri('rltc1pabc', 0), 'litecoin:rltc1pabc');
  assert.equal(aboutTime(2, 150), 'about 5 minutes');
  assert.equal(aboutTime(1, 30), 'under a minute');
  assert.equal(short('rltc1p5cyxnuxmeuwuvkwfem96lqzszd'), 'rltc1p5c…lqzszd');
});

test('names: a bare word gets .ltc; free, taken and yours', () => {
  assert.equal(cleanName('  Alice '), 'alice.ltc');
  assert.equal(cleanName('bob.LITECOIN'), 'bob.litecoin');
  assert.equal(cleanName('bob.com'), null, 'a TLD ICANN has delegated is not a name');
  assert.equal(cleanName('a b'), null);
  assert.equal(cleanName(''), null);
  assert.deepEqual(nameStatus(null), { state: 'available' });
  const found = { registration: { id: 'x', height: 100, owner: 'rltc1pme' }, set: { site: 's', records: null } };
  // a name's first inscription holds it: registered is someone's for good
  assert.equal(nameStatus(found).state, 'taken');
  assert.equal(nameStatus(found, { mine: ['rltc1pme'] }).state, 'yours');
});

test('diffTrees and diffLines', () => {
  assert.deepEqual(diffTrees({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' }),
    { added: ['d'], removed: ['c'], changed: ['b'], same: ['a'] });
  const d = diffLines('one\ntwo\nthree\nfour', 'one\n2\nthree\nfour\nfive');
  assert.deepEqual(d.map((l) => l.op + l.text), [' one', '-two', '+2', ' three', ' four', '+five']);
  const many = Array.from({ length: 20 }, (_, i) => `l${i}`);
  const folded = foldDiff(diffLines(many.join('\n'), [...many.slice(0, 10), 'X', ...many.slice(11)].join('\n')), 2);
  assert.deepEqual(folded.map((l) => (l.op === '…' ? `…${l.skipped}` : l.op + l.text)),
    ['…8', ' l8', ' l9', '-l10', '+X', ' l11', ' l12', '…7']);
});

test('drafts: a dropped folder loses its own name; hidden and bad paths are skipped', () => {
  const bytes = (s) => new TextEncoder().encode(s);
  const r = addFiles({}, [
    { path: 'mysite/index.html', bytes: bytes('<p>hi') },
    { path: 'mysite/img/me.gif', bytes: Uint8Array.of(1, 2) },
    { path: 'mysite/.DS_Store', bytes: Uint8Array.of(1) },
    { path: 'mysite/bad name.html', bytes: bytes('x') },
    { path: 'mysite/empty.txt', bytes: new Uint8Array() },
  ]);
  assert.deepEqual(Object.keys(r.files), ['index.html', 'img/me.gif']);
  assert.equal(r.files['img/me.gif'].contentType, 'image/gif');
  assert.deepEqual(r.skipped.map((s) => s.why), ['hidden file', 'not a valid file name (letters, digits, - _ .)',
    'empty']);
  // Loose files keep their names
  assert.deepEqual(addFiles({}, [{ path: 'a.html', bytes: bytes('a') }]).added, ['a.html']);
  const renamed = renameFile(r.files, 'img/me.gif', 'me.png');
  assert.equal(renamed['me.png'].contentType, 'image/png');
  assert.throws(() => renameFile(r.files, 'img/me.gif', 'index.html'), /already/);
  assert.throws(() => renameFile(r.files, 'img/me.gif', '../x'), /can't be a file name/);
  assert.equal(freePath({ 'page.html': 1, 'page-2.html': 1 }), 'page-3.html');
  assert.deepEqual(Object.keys(sortFiles({ 'b.css': 1, 'index.html': 1, 'a.html': 1 })), ['index.html', 'a.html',
    'b.css']);
  assert.equal(draftProblem({}), 'Your site has no files yet.');
  assert.match(draftProblem({ 'a.html': makeFile('a.html', 'x') }), /index\.html/);
  assert.equal(draftProblem({ 'index.html': makeFile('index.html', 'x') }), null);
  assert.deepEqual(floppy(FLOPPY + 1), { bytes: FLOPPY + 1, percent: 100, over: true, left: -1 });
  assert.equal(floppy(FLOPPY / 2).percent, 50);
  assert.ok(isTextPath('a.css') && isTextPath('x.svg') && !isTextPath('a.gif'));
});

test('templates come from parts.json, plus a blank page', () => {
  const list = readTemplates({ templates: { home: { title: 'Home', about: 'a', files: {
    'index.html': Buffer.from('<p>hi').toString('base64') } } } });
  assert.deepEqual(list.map((t) => t.id), ['home', 'blank']);
  assert.equal(new TextDecoder().decode(list[0].files['index.html'].body), '<p>hi');
  assert.equal(list[0].files['index.html'].contentType, 'text/html;charset=utf-8');
});

test('keystore: seal and unseal; a wrong passphrase, a short one, a bad phrase, an edited address', async () => {
  const kdf = { N: 2 ** 10, r: 8, p: 1 }; // fast for the test; the builder's is 2^16
  const record = await seal(` ${PHRASE.toUpperCase()} `, 'correct horse', { kdf });
  assert.equal(record.kdf.N, 1024);
  assert.equal(record.addresses.regtest.slice(0, 6), 'rltc1p');
  assert.equal(JSON.stringify(record).includes('abandon'), false);
  assert.equal(await unseal(record, 'correct horse'), PHRASE);
  await assert.rejects(unseal(record, 'wrong horse'), /Wrong passphrase/);
  await assert.rejects(seal(PHRASE, 'short'), /at least 8/);
  assert.throws(() => cleanPhrase('abandon about'), /not a recovery phrase/);
  const wallet = await openWallet(record, 'correct horse', 'regtest');
  assert.equal(wallet.receive(0).address, record.addresses.regtest);
  await assert.rejects(openWallet({ ...record, addresses: { regtest: 'rltc1pother' } }, 'correct horse', 'regtest'),
    /doesn't match/);
});

test('config: the playground sets the network and the block time, and a fee from before is ignored', () => {
  const parts = { router: '<html>', templates: {} };
  const c = mergeConfig({ network: 'mainnet', mirror: 'https://m.example/', playground: true }, parts,
    { network: 'regtest', serviceFee: { address: 'rltc1pfee', perInscription: 2000 }, blockInterval: 30,
      faucet: { amount: 5e6 } }, 'http://x');
  assert.deepEqual([c.network, c.mirror, c.serviceFee, c.blockSeconds, c.playground.faucet.amount],
    ['regtest', 'https://m.example', undefined, 30, 5e6]);
  const off = mergeConfig({ network: 'mainnet', serviceFee: { address: 'ltc1p', perInscription: 0 } }, parts, null,
    'http://x');
  assert.deepEqual([off.serviceFee, off.blockSeconds, off.mirror, off.playground], [undefined, 150, 'http://x', null]);
  assert.throws(() => mergeConfig({ network: 'bitcoin' }, parts, null, 'http://x'), /unknown network/);
});

test('nearbyNames: four names close to a taken one, same ending, each a name', () => {
  assert.deepEqual(nearbyNames('alice.ltc'), ['myalice.ltc', 'alice1.ltc', 'thealice.ltc', 'alicehq.ltc']);
  assert.deepEqual(nearbyNames('bob.lite'), ['mybob.lite', 'bob1.lite', 'thebob.lite', 'bobhq.lite']);
});

test('indexRows and filterNames: the names list or a search, filtered by every word', () => {
  const listed = indexRows({ names: [{ name: 'maya.ltc', id: 'a'.repeat(64) + 'i0', number: 3, height: 9, time: 100 }],
    more: true });
  assert.deepEqual(listed, [{ name: 'maya.ltc', id: 'a'.repeat(64) + 'i0', time: 100, site: null }]);
  const found = indexRows({ q: 'ltc', names: [{ name: 'bob.ltc', site: 'x' }, { name: 'bookworm.ltc', site: 'y' }] });
  assert.deepEqual(found.map((r) => [r.name, r.time, r.site]), [['bob.ltc', null, 'x'], ['bookworm.ltc', null, 'y']]);
  assert.deepEqual(indexRows(null), []);
  assert.deepEqual(filterNames(found, 'BOO').map((r) => r.name), ['bookworm.ltc']);
  assert.deepEqual(filterNames(found, 'bo ltc').length, 2);
  assert.deepEqual(filterNames(found, '  ').length, 2);
});

test('ago: block times as people say them', () => {
  const now = 1_800_000_000;
  assert.equal(ago(now - 30, now), 'just now');
  assert.equal(ago(now - 600, now), '10 minutes ago');
  assert.equal(ago(now - 3700, now), 'an hour ago');
  assert.equal(ago(now - 5 * 3600, now), '5 hours ago');
  assert.equal(ago(now - 86400 - 60, now), 'yesterday');
  assert.equal(ago(now - 3 * 86400, now), '3 days ago');
  assert.match(ago(now - 30 * 86400, now), /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
});

test('insertGif: the file under img/, and its <img> at the caret or before </body>, relative to the page', () => {
  const gif = { name: 'alien_walk', width: 72, height: 40 };
  const bytes = new Uint8Array([0x47, 0x49, 0x46]);
  const page = '<html><body><h1>Hi</h1></BODY></html>';
  let files = { 'index.html': makeFile('index.html', page) };
  let r = insertGif(files, 'index.html', undefined, gif, bytes);
  assert.equal(r.path, 'img/alien_walk.gif');
  assert.deepEqual([...r.files['img/alien_walk.gif'].body], [0x47, 0x49, 0x46]);
  assert.equal(decodeText(r.files['index.html'].body),
    '<html><body><h1>Hi</h1><img src="img/alien_walk.gif" width="72" height="40" alt="alien walk">\n</BODY></html>');
  // a second one does not overwrite the first, and goes where the caret was
  r = insertGif(r.files, 'index.html', 12, gif, bytes);
  assert.equal(r.path, 'img/alien_walk-2.gif');
  assert.ok(decodeText(r.files['index.html'].body).startsWith('<html><body><img src="img/alien_walk-2.gif"'));
  // a caret in the head is ignored: the picture goes before </body>
  r = insertGif({ 'index.html': makeFile('index.html', page) }, 'index.html', 3, gif, bytes);
  assert.ok(decodeText(r.files['index.html'].body).endsWith('alt="alien walk">\n</BODY></html>'));
  // a page in a folder links up to it
  files = { 'fan/page.html': makeFile('fan/page.html', '<p>x</p>') };
  r = insertGif(files, 'fan/page.html', 0, gif, bytes);
  assert.ok(decodeText(r.files['fan/page.html'].body).startsWith('<img src="../img/alien_walk.gif"'));
  // a GIF picked while a picture is open is still added, and no page changes
  files = { 'me.png': makeFile('me.png', new Uint8Array([1])) };
  r = insertGif(files, 'me.png', 0, gif, bytes);
  assert.deepEqual(Object.keys(r.files), ['img/alien_walk.gif', 'me.png']);
});
