// CLI parity: this package's `ni` (the JavaScript reference) and the Rust `ni` (crates/ni-cli) run the same commands
// with --json against the same fake servers (ord, esplora and an indexer, on one local port), and their exit codes
// and JSON must match. Ids that come from one-time keys differ on every run, so every txid and inscription id is
// replaced by a label first (in the order of a sorted walk), and home folders by <home>. The Rust ni's documented
// additions (INTENDED) are taken out of its answer before comparing; error messages may be worded differently.
//   NI_RUST=<path to the Rust ni> node test/parity.mjs        (tools/parity.sh runs it on the box)

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walletFromMnemonic } from 'ni-wallet';

const RUST = process.env.NI_RUST;
if (!RUST) {
  console.error('set NI_RUST to the Rust ni (tools/parity.sh does)');
  process.exit(1);
}
const JS = fileURLToPath(new URL('../bin/ni.js', import.meta.url));
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PASSPHRASE = 'parity passphrase, regtest only';
const TIP = 100;
const wallet = walletFromMnemonic(PHRASE, { network: 'regtest' });
const RECEIVE = wallet.receive(0).address;
const CHANGE = wallet.change(0).address;
const TO = walletFromMnemonic(PHRASE, { network: 'regtest', account: 1 }).receive(0).address;

// What the fake chain holds: two coins, a site (root and version 1), a name and a ring at the wallet's address
const hex = (b) => b.repeat(32);
const COIN_A = `${hex('aa')}:0`;
const COIN_B = `${hex('bb')}:1`;
const SITE = `${hex('11')}i0`;
const COMMIT1 = `${hex('22')}i0`;
const REG = `${hex('33')}i0`;
const RING = `${hex('44')}i0`;
const LABELS = { [hex('aa')]: 'COIN_A', [hex('bb')]: 'COIN_B', [hex('11')]: 'SITE', [hex('22')]: 'COMMIT1',
  [hex('33')]: 'REG', [hex('44')]: 'RING' };
const CONTENT = {
  [COMMIT1]: ['application/json', JSON.stringify({ p: 'ni', op: 'commit', tree: { 'index.html': 'i1',
    'about.html': 'i2' }, message: 'first' })],
  [`${hex('22')}i1`]: ['text/html;charset=utf-8', '<h1>v1</h1>'],
  [`${hex('22')}i2`]: ['text/html;charset=utf-8', '<p>about</p>'],
  [REG]: ['application/json', JSON.stringify({ p: 'ni', op: 'name', name: 'parity.ltc' })],
  [RING]: ['application/json', JSON.stringify({ p: 'ni', op: 'ring', title: 'Parity', members: ['parity.ltc'] })],
  [SITE]: ['text/html;charset=utf-8', '<html>router</html>'],
};
const HELD = { [SITE]: `${hex('11')}:0`, [REG]: `${hex('33')}:0`, [RING]: `${hex('44')}:0` };

function output(outpoint, value, address, inscriptions = []) {
  return { address, confirmations: 10, indexed: true, inscriptions, outpoint, runes: {}, sat_ranges: null,
    script_pubkey: '', spent: false, transaction: outpoint.split(':')[0], value };
}

const outputs = {
  [RECEIVE]: [output(COIN_A, 100_000_000, RECEIVE),
    ...Object.entries(HELD).map(([id, outpoint]) => output(outpoint, 10_000, RECEIVE, [id]))],
  [CHANGE]: [output(COIN_B, 30_000, CHANGE)],
};

const posted = new Set();
// outputs of the transactions sent here that a later one spends (the wallet's coins stay unspent: every command
// starts from the same two)
const spent = new Set();

const sha256d = (bytes) => createHash('sha256').update(createHash('sha256').update(bytes).digest()).digest();

/** A raw transaction's txid and the outpoints it spends. */
function parseTx(hexTx) {
  const b = Buffer.from(hexTx, 'hex');
  let i = 0;
  const read = (n) => b.subarray((i += n) - n, i);
  const varint = () => {
    const first = b[i++];
    if (first < 0xfd) return first;
    const size = first === 0xfd ? 2 : first === 0xfe ? 4 : 8;
    return Number(b.readUIntLE((i += size) - size, Math.min(size, 6)));
  };
  const version = read(4);
  const segwit = b[i] === 0 && b[i + 1] === 1;
  if (segwit) i += 2;
  const body = i;
  const inputs = [];
  for (let n = varint(); n > 0; n--) {
    const txid = Buffer.from(read(32)).reverse().toString('hex');
    const vout = b.readUInt32LE((i += 4) - 4);
    read(varint());
    read(4);
    inputs.push(`${txid}:${vout}`);
  }
  for (let n = varint(); n > 0; n--) {
    read(8);
    read(varint());
  }
  const end = i;
  if (segwit) {
    for (let n = inputs.length; n > 0; n--) for (let items = varint(); items > 0; items--) read(varint());
  }
  const txid = Buffer.from(sha256d(Buffer.concat([version, b.subarray(body, end), read(4)]))).reverse()
    .toString('hex');
  return { txid, inputs };
}

function fake(req, res) {
  const url = new URL(req.url, 'http://fake');
  const path = decodeURIComponent(url.pathname);
  const json = (value, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  const text = (value, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'text/plain' });
    res.end(String(value));
  };
  let m;
  if ((m = /^\/outputs\/(.+)$/.exec(path))) {
    const all = outputs[m[1]] ?? [];
    const type = url.searchParams.get('type') ?? 'any';
    return json(all.filter((o) => type === 'any' || (type === 'cardinal') === !o.inscriptions.length));
  }
  if ((m = /^\/output\/(.+)$/.exec(path))) {
    const all = Object.values(outputs).flat();
    return json(all.find((o) => o.outpoint === m[1]) ?? { ...output(m[1], 10_000, RECEIVE), spent: spent.has(m[1]) });
  }
  if ((m = /^\/inscription\/(.+)$/.exec(path))) {
    const id = m[1];
    if (!HELD[id]) return json({ error: 'not found' }, 404);
    return json({ id, address: RECEIVE, satpoint: `${HELD[id]}:0`, value: 10_000, height: 90, number: 7,
      content_type: CONTENT[id][0], content_length: CONTENT[id][1].length, parents: [], children: [], fee: 300,
      sat: null, timestamp: 1_800_000_000, charms: [], effective_content_type: CONTENT[id][0], next: null,
      previous: null, rune: null });
  }
  if ((m = /^\/content\/(.+)$/.exec(path))) {
    const found = CONTENT[m[1]];
    if (!found) return text('not found', 404);
    res.writeHead(200, { 'Content-Type': found[0] });
    return res.end(found[1]);
  }
  if ((m = /^\/r\/children\/([^/]+)\/inscriptions(?:\/(\d+))?$/.exec(path))) {
    const children = m[1] === SITE && Number(m[2] ?? 0) === 0 ? [{ id: COMMIT1, height: 90, number: 8 }] : [];
    return json({ children, more: false, page: Number(m[2] ?? 0) });
  }
  if (path === '/blockheight' || path === '/api/blocks/tip/height') return text(TIP);
  if (path === '/status') return json({ height: TIP, address_index: true, rune_index: true });
  if (path === '/api/v1/fees/recommended') return json({ fastestFee: 1, halfHourFee: 1, hourFee: 1 });
  if (path === '/api/tx' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const { txid, inputs } = parseTx(body.trim());
      posted.add(txid);
      for (const input of inputs) spent.add(input);
      text(txid);
    });
    return undefined;
  }
  if ((m = /^\/api\/tx\/([0-9a-f]{64})\/status$/.exec(path))) {
    return posted.has(m[1]) ? json({ confirmed: true, block_height: TIP }) : text('Transaction not found', 404);
  }
  if (path === '/ni/api/status') return json({ chain: 'regtest', height: TIP, names: 1 });
  if ((m = /^\/ni\/api\/name\/(.+)$/.exec(path))) {
    if (m[1] !== 'parity.ltc') return json({ error: 'name not registered' }, 404);
    return json({ name: 'parity.ltc', registration: { id: REG, number: 7, height: 80, owner: RECEIVE }, set: null,
      final: true, final_height: 86 });
  }
  if ((m = /^\/ni\/api\/ring\/(.+)$/.exec(path))) {
    if (m[1] !== RING) return json({ error: 'not a ring' }, 404);
    return json({ id: RING, number: 9, height: 85, title: 'Parity', updated: 85, owner: RECEIVE, update: null,
      members: [], asking: [], sites: [{ member: 'parity.ltc', site: null, listed: false }] });
  }
  return json({ error: 'not found' }, 404);
}

// The Rust ni's additions, taken out before comparing: path in its JSON → why
const INTENDED = {
  code: 'errors also carry ni-core\'s code (Error::code), for scripts and agents',
  'status.esplora': 'status also shows the esplora and faucet servers',
  'status.faucet': 'status also shows the esplora and faucet servers',
  'config.faucet': 'the faucet is a per-network server (the playground\'s)',
  'config.netview': 'the network view ("Litecoin, live", `ni network`) is a per-network server of the Rust ni\'s',
  'status.netview': 'the network view ("Litecoin, live", `ni network`) is a per-network server of the Rust ni\'s',
  'balance.frozen': 'coin control: frozen coins are counted apart',
};

function run(bin, home, args, stdin = '') {
  const [cmd, argv] = bin === 'js' ? [process.execPath, [JS, ...args]] : [RUST, args];
  return new Promise((done) => {
    const child = spawn(cmd, argv, { env: { PATH: process.env.PATH, NI_HOME: home, NI_NETWORK: 'regtest',
      NI_ORD: base, NI_ESPLORA: `${base}/api`, NI_INDEXER: base, NI_FEE_RATE: '1', NI_PASSPHRASE: PASSPHRASE } });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => {
      let json = null;
      try {
        json = out.trim() ? JSON.parse(out) : null;
      } catch {
        json = { notJson: out.slice(0, 200) };
      }
      done({ code, json, err: err.trim() });
    });
    child.stdin.end(stdin);
  });
}

// Every txid (and so every inscription id) becomes a label, in the order a sorted walk meets them
function normalize(value, home) {
  const seen = new Map(Object.entries(LABELS));
  const label = (s) => s.replaceAll(home, '<home>').replace(/[0-9a-f]{64}/g, (h) => {
    if (!seen.has(h)) seen.set(h, `TX${seen.size - Object.keys(LABELS).length + 1}`);
    return seen.get(h);
  });
  const walk = (v) => {
    if (typeof v === 'string') return label(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [label(k), walk(v[k])]));
    }
    return v;
  };
  return walk(value);
}

function strip(json, command) {
  if (!json || typeof json !== 'object') return { json, dropped: [] };
  const copy = structuredClone(json);
  const dropped = [];
  for (const path of Object.keys(INTENDED)) {
    const [where, key] = path.includes('.') ? path.split('.') : [null, path];
    if ((where === null || where === command) && key in copy) {
      delete copy[key];
      dropped.push(key);
    }
  }
  return { json: copy, dropped };
}

let base;
const results = [];

async function both(name, args, { stdin = '', kind = name.split(' ')[0], homes, messages = true, exitOnly = false } =
  {}) {
  const [js, rs] = await Promise.all([
    run('js', homes.js, args.map((a) => (typeof a === 'function' ? a(homes.js) : a)), stdin),
    run('rust', homes.rust, args.map((a) => (typeof a === 'function' ? a(homes.rust) : a)), stdin),
  ]);
  const { json: rust, dropped } = strip(rs.json, kind);
  const a = normalize(js.json, homes.js);
  const b = normalize(rust, homes.rust);
  let same = js.code === rs.code;
  const notes = [];
  if (dropped.length) notes.push(`Rust adds ${dropped.join(', ')}`);
  if (js.json?.error !== undefined && rs.json?.error !== undefined) {
    // errors: the same exit code and both say what went wrong; the words may differ
    if (normalize(js.json.error, homes.js) !== normalize(rs.json.error, homes.rust) && messages) {
      notes.push(`message: js "${js.json.error}" / rust "${rs.json.error}"`);
    }
    delete a.error;
    delete b.error;
  }
  try {
    if (!exitOnly) assert.deepEqual(b, a);
  } catch {
    same = false;
    notes.push(`json differs:\n      js   ${JSON.stringify(a)}\n      rust ${JSON.stringify(b)}`);
  }
  if (js.code !== rs.code) notes.push(`exit js ${js.code} (${js.err}) / rust ${rs.code} (${rs.err})`);
  results.push({ name, js: js.code, rust: rs.code, same, notes });
  return { js, rs };
}

const server = http.createServer(fake).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
base = `http://127.0.0.1:${server.address().port}`;
const root = await mkdtemp(join(tmpdir(), 'ni-parity-'));
const homes = { js: join(root, 'js'), rust: join(root, 'rust') };
for (const home of Object.values(homes)) {
  await mkdir(home, { recursive: true });
  // no node: regtest's default RPC is the box's tunnel
  await writeFile(join(home, 'config.json'), JSON.stringify({ networks: { regtest: { rpc: null } } }));
}
const o = { homes };

try {
  // usage and config
  await both('--help', ['--help'], { ...o, exitOnly: true });
  await both('unknown command', ['site', 'frobnicate', '--json'], o);
  await both('config', ['config', '--json'], o);
  await both('config set network', ['config', 'set', 'network', 'regtest', '--json'], { ...o, kind: 'config set' });
  await both('config set indexer', ['config', 'set', 'indexer', `${base}/`, '--json'], o);
  await both('config set rpc (credentials)', ['config', 'set', 'rpc', 'http://u:p@127.0.0.1:1', '--json'], o);
  await both('config (after)', ['config', 'show', '--json'], { ...o, kind: 'config' });
  // the wallet
  await both('wallet address (none yet)', ['wallet', 'address', '--json'], o);
  await both('wallet import', ['wallet', 'import', '--json'], { ...o, stdin: PHRASE });
  await both('wallet create (one exists)', ['wallet', 'create', '--json'], o);
  await both('wallet create --words 13', ['wallet', 'create', '--words', '13', '--json'], o);
  await both('wallet address', ['wallet', 'address', '--json'], o);
  await both('wallet balance', ['wallet', 'balance', '--json'], { ...o, kind: 'balance' });
  await both('status', ['status', '--json'], o);
  await both('wallet backup (no terminal)', ['wallet', 'backup', '--json'], o);
  await both('wallet send (bad amount)', ['wallet', 'send', TO, '0.000000001', '--json'], o);
  await both('wallet send', ['wallet', 'send', TO, '0.01', '--json'], o);
  await both('wallet send --dry-run', ['wallet', 'send', TO, '0.01', '--dry-run', '--json'], o);
  await both('wallet send all --dry-run', ['wallet', 'send', TO, 'all', '--dry-run', '--json'], o);
  await both('wallet send --fee-rate 0', ['wallet', 'send', TO, '0.01', '--fee-rate', '0', '--json'], o);
  await both('wallet send --yes', ['wallet', 'send', TO, '0.01', '--yes', '--json'], o);
  // a site
  await both('site init', ['site', 'init', (h) => join(h, 'mysite'), '--json'], o);
  await both('site init (not empty)', ['site', 'init', (h) => join(h, 'mysite'), '--json'], o);
  await both('site publish (new)', ['site', 'publish', (h) => join(h, 'mysite'), '--json'], o);
  await both('site publish --dry-run', ['site', 'publish', (h) => join(h, 'mysite'), '-m', 'hello', '--dry-run',
    '--json'], o);
  await both('site publish --yes', ['site', 'publish', (h) => join(h, 'mysite'), '--yes', '--json'], o);
  for (const home of Object.values(homes)) {
    await mkdir(join(home, 'v2'), { recursive: true });
    await writeFile(join(home, 'v2', 'index.html'), '<h1>v2</h1>');
    await writeFile(join(home, 'v2', 'about.html'), '<p>about</p>');
    await writeFile(join(home, 'v2', 'new.css'), 'body { color: navy }');
  }
  await both('site publish (next version) --dry-run', ['site', 'publish', (h) => join(h, 'v2'), '--root', SITE,
    '--ring', RING, '--dry-run', '--json'], o);
  await both('site log', ['site', 'log', SITE, '--json'], o);
  await both('site log (not a site)', ['site', 'log', (h) => join(h, 'nothing'), '--json'], o);
  // names
  await both('name register (taken)', ['name', 'register', 'parity.ltc', '--json'], o);
  await both('name register (bad)', ['name', 'register', 'not a name', '--json'], o);
  await both('name register', ['name', 'register', 'Alice.LTC', '--json'], o);
  await both('name register --dry-run', ['name', 'register', 'alice.ltc', '--dry-run', '--json'], o);
  await both('name register --yes', ['name', 'register', 'alice.ltc', '--yes', '--json'], o);
  await both('name show', ['name', 'show', 'parity.ltc', '--json'], o);
  await both('name show (free)', ['name', 'show', 'free.ltc', '--json'], o);
  await both('name set --dry-run', ['name', 'set', 'parity.ltc', '--site', SITE, '--record', 'email=a@b.c',
    '--record', '2=two', '--dry-run', '--json'], o);
  await both('name set --yes', ['name', 'set', 'parity.ltc', '--site', SITE, '--yes', '--json'], o);
  await both('name set (no site)', ['name', 'set', 'parity.ltc', '--json'], o);
  await both('name set (bad record)', ['name', 'set', 'parity.ltc', '--site', SITE, '--record', 'x', '--json'], o);
  // rings
  await both('ring create --dry-run', ['ring', 'create', 'Retro', 'Web', '--member', 'Parity.LTC', '--member', SITE,
    '--dry-run', '--json'], o);
  await both('ring create (no member)', ['ring', 'create', 'Retro', '--json'], o);
  await both('ring create --yes', ['ring', 'create', 'Retro', '--member', 'parity.ltc', '--yes', '--json'], o);
  await both('ring update --dry-run', ['ring', 'update', RING, '--title', 'Parity 2', '--member', 'parity.ltc',
    '--member', 'alice.ltc', '--dry-run', '--json'], o);
  await both('ring update (no title)', ['ring', 'update', RING, '--member', 'x.ltc', '--json'], o);
  await both('ring show', ['ring', 'show', RING, '--json'], o);
  await both('ring show (none)', ['ring', 'show', `${hex('55')}i0`, '--json'], o);
  // recovering: the JavaScript ni needs a node for it, the Rust one doesn't (INTENDED)
  await both('wallet recover', ['wallet', 'recover', '--json'], o);
} finally {
  server.close();
}

const width = Math.max(...results.map((r) => r.name.length));
let unexpected = 0;
for (const r of results) {
  const known = r.name === 'wallet recover' && r.js === 1 && r.rust === 0;
  if (!r.same && !known) unexpected += 1;
  console.log(`${r.same ? 'same' : known ? 'known' : 'DIFF'}  ${r.name.padEnd(width)}  exit ${r.js}/${r.rust}`);
  for (const note of r.notes) console.log(`      ${note}`);
}
console.log(`\n${results.length} commands, ${results.filter((r) => r.same).length} the same, ${unexpected} unexpected` +
  ' differences');
console.log('Intended: ' + Object.values(INTENDED).filter((v, i, a) => a.indexOf(v) === i).join('; ') +
  '; wallet recover needs no node in the Rust ni.');
process.exitCode = unexpected ? 1 : 0;
