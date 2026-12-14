// tools/set-domain.mjs: the move from temporary hosts to the project's domain, over a small tree of fixtures made
// here (two repositories: one walked, one with a .set-domain-keep), and tools/domains.example.json itself.
//   node --test tools/*.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkDomains, dnsRecords, globToRegExp, loadDomains, matcher, rewriteText } from './set-domain.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'set-domain.mjs');
const PLAN = join(HERE, 'domains.example.json');
const PLAY = 'play.203.0.113.10.sslip.io';
const MIRROR = 'mainnet.203.0.113.10.nip.io';
const COINS = 'coins.203.0.113.10.nip.io';

/** A filled-in domains file: a domain nobody uses, so a real run is allowed. */
const DOMAINS = {
  apex: 'noshi-fixture.net',
  server: { ipv4: '203.0.113.10', ipv6: '2001:db8::2' },
  roles: {
    landing: { host: 'noshi-fixture.net' },
    download: { host: 'get.noshi-fixture.net', was: ['noshi.example'] },
    litecoin: { host: 'litecoin.noshi-fixture.net', was: [MIRROR], inscriptions: true },
    coins: { host: 'coins.noshi-fixture.net', was: [COINS] },
    play: { host: 'play.noshi-fixture.net', was: [PLAY], tests: true },
  },
  literals: [{ role: 'firefox-addon-id', was: 'noshi-wallet@placeholder.invalid', now: 'wallet@noshi-fixture.net' }],
  notes: ['stands in for the download address'],
};

/** Each fixture file and what it must hold after a real run (null: untouched). */
const FILES = {
  'open/src/config.js': [
    `const PLAY = 'https://${PLAY}/api';\nconst MIRROR = 'https://${MIRROR}';\n` +
      `// not ours: https://ni-play.example.org, mail@noshi.example.org\n` +
      `var firefoxAddonId = 'noshi-wallet@placeholder.invalid';\n`,
    `const PLAY = 'https://play.noshi-fixture.net/api';\nconst MIRROR = 'https://litecoin.noshi-fixture.net';\n` +
      `// not ours: https://ni-play.example.org, mail@noshi.example.org\n` +
      `var firefoxAddonId = 'wallet@noshi-fixture.net';\n`,
  ],
  'open/up.sh': [`PLAY_HOST=\${PLAY_HOST:-${PLAY}}\n`, 'PLAY_HOST=${PLAY_HOST:-play.noshi-fixture.net}\n'],
  'open/README.md': [
    'curl -fsSL https://noshi.example/install.sh | sh\n`https://noshi.example` stands in for the download address.\n',
    'curl -fsSL https://get.noshi-fixture.net/install.sh | sh\n`https://get.noshi-fixture.net` stands in for the download address.\n',
  ],
  'open/test/cli.test.js': [
    `assert.equal(api, 'https://${PLAY}/api');\nassert.equal(coins, 'https://${COINS}');\n`,
    `assert.equal(api, 'https://play.noshi-fixture.net/api');\nassert.equal(coins, 'https://${COINS}');\n`,
  ],
  'open/CHANGELOG.md': [`The mirror moved to https://${MIRROR}.\n`, null],
  'open/node_modules/dep/index.js': [`fetch('https://${MIRROR}')\n`, null],
  'open/dist/app.js': [`fetch('https://${MIRROR}')\n`, null],
  'open/package-lock.json': [`{ "resolved": "https://${MIRROR}/x.tgz" }\n`, null],
  'open/notes/latin1.txt': [
    Buffer.concat([Buffer.from([0xe9, 0x20]), Buffer.from(`https://${COINS}\n`)]),
    Buffer.concat([Buffer.from([0xe9, 0x20]), Buffer.from('https://coins.noshi-fixture.net\n')]),
  ],
  'open/logo.png': [Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), Buffer.from(MIRROR)]), null],
  'open/data.raw': [Buffer.concat([Buffer.from([1, 0, 2]), Buffer.from(MIRROR)]), null],
  'log/.set-domain-keep': ['# history\nlog/**\n2026-*.md\n', null],
  'log/2026-12-01.md': [`Up at https://${MIRROR}.\n`, null],
  'log/log/a/b.md': [`Up at https://${COINS}.\n`, null],
  'log/RUNBOOK.md': [
    `curl https://${COINS}/blocks/tip/height\n`,
    'curl https://coins.noshi-fixture.net/blocks/tip/height\n',
  ],
};

/** The fixture tree and a filled-in domains file, in a folder of their own. */
function fixture(domains = DOMAINS) {
  const dir = mkdtempSync(join(tmpdir(), 'set-domain-'));
  for (const [path, [content]] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  writeFileSync(join(dir, 'domains.json'), JSON.stringify(domains));
  return dir;
}

/** Every file under a folder, with a hash of its bytes. */
function hashes(dir) {
  const out = {};
  const walk = (sub) => {
    for (const entry of readdirSync(join(dir, sub), { withFileTypes: true })) {
      const path = join(sub, entry.name);
      if (entry.isDirectory()) walk(path);
      else
        out[path] = createHash('sha256')
          .update(readFileSync(join(dir, path)))
          .digest('hex');
    }
  };
  walk('');
  return out;
}

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('the plan in tools/domains.example.json is sound, and only for a dry run', () => {
  const plan = loadDomains(PLAN);
  assert.deepEqual(plan.errors, []);
  assert.ok(plan.examples.length, 'its noshi.example hosts keep it from a real run');
  for (const role of plan.roles) {
    assert.ok(role.host === plan.apex || role.host.endsWith(`.${plan.apex}`), `${role.name} is under the apex`);
  }
  for (const want of [
    'landing',
    'www',
    'docs',
    'download',
    'litecoin',
    'bitcoin',
    'coins',
    'market-api',
    'market',
    'play',
    'play-market',
  ]) {
    assert.ok(
      plan.roles.some((role) => role.name === want),
      `a ${want} role`,
    );
  }
  assert.match(plan.warnings.join('\n'), /serve inscribed pages under noshi\.example/);
  const dir = mkdtempSync(join(tmpdir(), 'set-domain-'));
  const real = run('--domains', PLAN, dir);
  assert.equal(real.status, 2);
  assert.match(real.stdout, /still has examples/);
  rmSync(dir, { recursive: true });
});

test('a dry run says each file, line and change, and writes nothing', () => {
  const dir = fixture();
  const before = hashes(dir);
  const result = run('--domains', join(dir, 'domains.json'), '--dry-run', join(dir, 'open'), join(dir, 'log'));
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(hashes(dir), before);
  assert.match(
    result.stdout,
    /^open\/src\/config\.js\n {2}1 \[play\]\n {4}- const PLAY = 'https:\/\/play\.203\.0\.113\.10\.sslip\.io\/api';\n {4}\+ const PLAY = 'https:\/\/play\.noshi-fixture\.net\/api';$/m,
  );
  assert.match(result.stdout, /open\s+8 in 5 files: play 3, download 2, coins 1, firefox-addon-id 1, litecoin 1/);
  assert.match(result.stdout, /log\s+1 in 1 files: coins 1/);
  assert.match(result.stdout, /open\/test\/cli\.test\.js \(tests \(coins\)\): 1/);
  assert.match(result.stdout, /open\/CHANGELOG\.md \(history\): 1/);
  assert.match(result.stdout, /log\/2026-12-01\.md \(\.set-domain-keep\): 1/);
  assert.match(result.stdout, /log\/log\/a\/b\.md \(\.set-domain-keep\): 1/);
  assert.match(result.stdout, /open\/README\.md:2 {2}`https:\/\/get\.noshi-fixture\.net` stands in/);
  assert.match(result.stdout, /Left over: none/);
  for (const never of ['node_modules', 'dist/app.js', 'package-lock', 'logo.png', 'data.raw']) {
    assert.ok(!result.stdout.includes(never), `${never} is never read`);
  }
  rmSync(dir, { recursive: true });
});

test('a real run rewrites by role and leaves everything else as it was, byte for byte', () => {
  const dir = fixture();
  const result = run('--domains', join(dir, 'domains.json'), join(dir, 'open'), join(dir, 'log'));
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /Checking every file again/);
  for (const [path, [before, after]] of Object.entries(FILES)) {
    const want = after ?? before;
    assert.deepEqual(readFileSync(join(dir, path)), Buffer.from(want), path);
  }
  // a second run finds nothing to do; the check fails only on the note, until it is edited
  const again = run('--domains', join(dir, 'domains.json'), join(dir, 'open'), join(dir, 'log'));
  assert.equal(again.status, 0);
  assert.match(again.stdout, /open\s+0 in 0 files/);
  assert.equal(run('--domains', join(dir, 'domains.json'), '--check', join(dir, 'open'), join(dir, 'log')).status, 1);
  writeFileSync(join(dir, 'open/README.md'), 'curl -fsSL https://get.noshi-fixture.net/install.sh | sh\n');
  const check = run('--domains', join(dir, 'domains.json'), '--check', join(dir, 'open'), join(dir, 'log'));
  assert.equal(check.status, 0, check.stdout);
  assert.match(check.stdout, /Checked:\n {2}open\s+\d+ files read/);
  rmSync(dir, { recursive: true });
});

test('anything left over fails, in a dry run as in a real one', () => {
  const dir = fixture();
  writeFileSync(
    join(dir, 'open/src/extra.js'),
    `const a = 'https://ni-${PLAY}';\nconst b = 'http://203.0.113.10:8080/';\nconst c = 'HTTPS://Play.203.0.113.10.SSLIP.IO';\n` +
      `const d = 'https://[2001:db8::2]/';\nconst e = 'https%3A%2F%2F${PLAY}';\nconst f = 'security@noshi.example';\n`,
  );
  const result = run('--domains', join(dir, 'domains.json'), '--dry-run', join(dir, 'open'));
  assert.equal(result.status, 1);
  const left = result.stdout.slice(result.stdout.indexOf('Left over:'));
  assert.match(left, /Left over: 6/);
  for (const line of [1, 2, 3, 4, 5, 6]) assert.match(left, new RegExp(`open/src/extra\\.js:${line} `));
  assert.equal(run('--domains', join(dir, 'domains.json'), join(dir, 'open')).status, 1);
  rmSync(dir, { recursive: true });
});

test('a domains file with temporary or example hosts, or an old host twice, is refused', () => {
  const bad = (change) => checkDomains({ ...structuredClone(DOMAINS), ...change(structuredClone(DOMAINS)) });
  assert.match(
    bad((d) => ({ roles: { ...d.roles, coins: { host: `x.${COINS}` } } })).errors.join(),
    /temporary host itself/,
  );
  assert.match(
    bad((d) => ({ roles: { ...d.roles, coins: { host: 'Coins.Example.net' } } })).errors.join(),
    /lower case/,
  );
  assert.match(
    bad((d) => ({ roles: { ...d.roles, coins: { host: 'coins.noshi-fixture.net', was: [MIRROR] } } })).errors.join(),
    /already litecoin's/,
  );
  assert.match(bad(() => ({ apex: 'nope' })).errors.join(), /apex/);
  assert.match(bad(() => ({ notes: ['('] })).errors.join(), /notes/);
  const example = bad((d) => ({ roles: { ...d.roles, play: { host: 'play.noshi.example', was: [PLAY] } } }));
  assert.deepEqual(example.errors, []);
  assert.deepEqual(example.examples, ['play: play.noshi.example']);
  const dir = fixture({ ...DOMAINS, roles: { ...DOMAINS.roles, play: { host: 'play.noshi.example', was: [PLAY] } } });
  const before = hashes(dir);
  assert.equal(run('--domains', join(dir, 'domains.json'), join(dir, 'open')).status, 2);
  assert.equal(run('--domains', join(dir, 'domains.json'), '--dry-run', join(dir, 'open')).status, 0);
  assert.deepEqual(hashes(dir), before);
  assert.equal(run('--domains', join(dir, 'missing.json'), '--dry-run', join(dir, 'open')).status, 2);
  assert.equal(run('--domains', join(dir, 'domains.json'), '--dry-run', '--check', join(dir, 'open')).status, 2);
  rmSync(dir, { recursive: true });
});

test('a host is a whole name: not part of a longer one, not a mailbox', () => {
  const match = matcher(checkDomains(DOMAINS));
  const cases = [
    [`\${H:-${PLAY}}`, '${H:-play.noshi-fixture.net}'],
    [`Host(\`${PLAY}\`)`, 'Host(`play.noshi-fixture.net`)'],
    [`ni-${PLAY}`, `ni-${PLAY}`],
    [`x.${PLAY}`, `x.${PLAY}`],
    [`${PLAY}.evil.net`, `${PLAY}.evil.net`],
    [`${PLAY}.`, 'play.noshi-fixture.net.'],
    ['noshi.example.org', 'noshi.example.org'],
    ['a@noshi.example', 'a@noshi.example'],
    ['get.noshi.example', 'get.noshi.example'],
    ['"https://noshi.example"', '"https://get.noshi-fixture.net"'],
  ];
  for (const [text, want] of cases) assert.equal(rewriteText(text, match).out, want, text);
  // a test file keeps a role's old host unless the role says tests: true
  const kept = rewriteText(`${COINS} ${PLAY}`, match, { test: true });
  assert.equal(kept.out, `${COINS} play.noshi-fixture.net`);
  assert.deepEqual(
    kept.kept.map((span) => span.role),
    ['coins'],
  );
});

test('in a git work tree, ignored files are neither read nor written', (t) => {
  if (spawnSync('git', ['--version']).status !== 0) return t.skip('no git');
  const dir = fixture();
  const repo = join(dir, 'open');
  assert.equal(spawnSync('git', ['init', '-q', repo]).status, 0);
  writeFileSync(join(repo, '.gitignore'), 'secret.env\n');
  writeFileSync(join(repo, 'secret.env'), `MIRROR=https://${MIRROR}\n`);
  const result = run('--domains', join(dir, 'domains.json'), repo);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(readFileSync(join(repo, 'secret.env'), 'utf8'), `MIRROR=https://${MIRROR}\n`);
  assert.match(readFileSync(join(repo, 'src/config.js'), 'utf8'), /litecoin\.noshi-fixture\.net/);
  assert.ok(statSync(join(repo, '.git')).isDirectory());
  rmSync(dir, { recursive: true });
});

test('a keep glob matches from the root; ** goes any depth; a folder keeps what is in it', () => {
  assert.ok(globToRegExp('log/**').test('log/a/b.md'));
  assert.ok(globToRegExp('audit').test('audit/2026-12-09-server.md'));
  assert.ok(globToRegExp('MAINNET.md').test('MAINNET.md'));
  assert.ok(!globToRegExp('MAINNET.md').test('docs/MAINNET.md'));
  assert.ok(globToRegExp('**/MAINNET.md').test('docs/MAINNET.md'));
  assert.ok(globToRegExp('2026-*.md').test('2026-12-01.md'));
  assert.ok(!globToRegExp('2026-*.md').test('x/2026-12-01.md'));
});

test('--hosts and --dns say each host, and every record it needs', () => {
  const dir = fixture();
  const hosts = run('--domains', join(dir, 'domains.json'), '--hosts');
  assert.equal(hosts.status, 0);
  assert.match(hosts.stdout, /^litecoin\tlitecoin\.noshi-fixture\.net$/m);
  const records = dnsRecords(checkDomains(DOMAINS)).join('\n');
  assert.match(records, /^get\.noshi-fixture\.net\.\s+300\s+IN A\s+203\.0\.113\.10$/m);
  assert.match(records, /^get\.noshi-fixture\.net\.\s+300\s+IN AAAA\s+2001:db8::2$/m);
  assert.match(records, /^noshi-fixture\.net\.\s+3600 IN CAA\s+0 issue "letsencrypt\.org"$/m);
  assert.equal((records.match(/ CAA /g) ?? []).length, 2, 'the apex covers the hosts under it');
  rmSync(dir, { recursive: true });
});
