#!/usr/bin/env node
// Moves noshi from its temporary hosts to its own domain, by role: every temporary host (nip.io, sslip.io), the
// placeholder download address and the server's bare address, in the repositories it is given, replaced as a domains
// file says (tools/domains.example.json is the plan, with noshi.example standing in for the apex). Then it looks again
// for anything left over, and fails if there is any. Plain Node; it only reads the repositories named on its line.
//   node tools/set-domain.mjs --domains <file> --dry-run <repo>...   each file, line and change; nothing is written
//   node tools/set-domain.mjs --domains <file> <repo>...             rewrites, then checks every file again
//   node tools/set-domain.mjs --domains <file> --check <repo>...     only the check: nothing left over, no note to edit
//   node tools/set-domain.mjs --domains <file> --hosts               each role and its host, a line each
//   node tools/set-domain.mjs --domains <file> --dns                 the A, AAAA and CAA records, as zone-file lines
// Never read or written: .git, node_modules, target, dist and other build folders; lockfiles; binary files. Never
// written: history (CHANGELOG*), and whatever a repository's .set-domain-keep names (a glob a line, from its root, **
// for any depth); this script, its test and the domains file. Test files and fixtures keep a role's old host unless
// the role says "tests": true. In a git work tree the files are git's (tracked, and untracked but not ignored);
// anywhere else, every file under the folder.
// Notes are lines that say a placeholder or a temporary host stands in (the domains file's "notes"): they are listed
// to be edited by hand, and --check fails until they are. A real run refuses a domains file whose hosts are still
// examples (.example, .invalid, .test, .localhost).
// Exit: 0 clean; 1 something left over (with --check, a note too); 2 a bad domains file or command line.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
/** This script, its test and the plan beside it: they name the old hosts on purpose. */
const OWN = ['set-domain.mjs', 'set-domain.test.mjs', 'domains.example.json'].map((name) => join(HERE, name));

/** Folders never read: version control, dependencies, and what builds make. */
export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  'dist',
  '.next',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.vite',
  '.parcel-cache',
  'coverage',
]);
/** Lockfiles, which package managers write. */
export const LOCKFILE =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|go\.sum|[^/]+\.lock)$/;
/** History: it says what was true then. */
export const HISTORY = /(^|\/)(CHANGELOG|HISTORY)[^/]*$/i;
/** Binary by name; any other file with a NUL in its first 8,000 bytes is binary too, as git decides. */
const BINARY =
  /\.(png|jpe?g|gif|webp|avif|bmp|ico|icns|tiff?|psd|woff2?|ttf|otf|eot|mp[34]|m4a|mov|webm|wav|ogg|flac|zip|gz|tgz|xz|bz2|zst|7z|rar|tar|xpi|crx|dmg|pkg|deb|rpm|appimage|exe|msi|dll|so|dylib|a|o|rlib|wasm|pdf|sqlite|db|bin|node|jar|class|pyc)$/i;
/** Test files and fixtures, which keep a role's old host unless the role says "tests": true. */
export const TEST =
  /(^|\/)(tests?|__tests__|__mocks__|fixtures?|testdata|e2e)\/|\.(test|spec)\.[^/]+$|(^|\/)fixtures?\.[^/]+$|_test\.[^/]+$/;
/** Names that only stand in for a real one (RFC 2606, RFC 6761). */
const EXAMPLE = /\.(example|invalid|test|localhost)$/i;
/** Wildcard DNS for an address (203.0.113.10.nip.io and its kind): temporary, whatever comes before it. */
const TEMPORARY =
  /(?<![A-Za-z0-9])(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:nip|sslip|xip)\.io(?![A-Za-z0-9-])/gi;
/**
 * Where a host starts and ends: no host character just before or after it. A hyphen before it is the name's, except
 * after a colon (the shell's `${HOST:-play.…}`); an @ before it makes it a mailbox, not a host.
 */
const BEFORE = String.raw`(?<![A-Za-z0-9_.@])(?<!(?<!:)-)`;
const AFTER = String.raw`(?![A-Za-z0-9_-]|\.[A-Za-z0-9])`;
/** The check is looser: an old name anywhere, in a mailbox or under another name too, is still there. */
const BEFORE_LOOSE = String.raw`(?<![A-Za-z0-9_])`;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Text read as latin1 (a byte a character, so a file is written back byte for byte) shown as the UTF-8 it is. */
const shown = (text) => Buffer.from(text, 'latin1').toString('utf8');
const latin1 = (text) => Buffer.from(text, 'utf8').toString('latin1');

/**
 * A domains file, read and checked.
 * @param {object} raw the parsed JSON
 * @returns {{ apex: string, server: { ipv4?: string, ipv6?: string }, roles: Array<{ name: string, host: string,
 *   was: string[], tests: boolean, inscriptions: boolean }>, literals: Array<{ role: string, was: string, now: string,
 *   tests: boolean }>, notes: RegExp[], errors: string[], examples: string[], warnings: string[] }}
 *   errors make it unusable; examples make it unusable for a real run; warnings are said and go on.
 */
export function checkDomains(raw) {
  const errors = [];
  const examples = [];
  const warnings = [];
  const apex = raw?.apex;
  if (typeof apex !== 'string' || !HOST.test(apex)) errors.push(`apex: not a domain: ${JSON.stringify(apex)}`);
  const server = raw?.server ?? {};
  if (server.ipv4 !== undefined && !IPV4.test(server.ipv4))
    errors.push(`server.ipv4: not an IPv4 address: ${server.ipv4}`);
  if (server.ipv6 !== undefined && !/^[0-9a-f:]+$/i.test(server.ipv6))
    errors.push(`server.ipv6: not an IPv6 address: ${server.ipv6}`);
  const temporary = (name) =>
    new RegExp(TEMPORARY.source, 'i').test(name) || name === server.ipv4 || name.includes(server.ipv6 ?? '\0');

  const roles = [];
  const owner = new Map();
  if (!raw?.roles || typeof raw.roles !== 'object' || !Object.keys(raw.roles).length) errors.push('roles: none');
  for (const [name, role] of Object.entries(raw?.roles ?? {})) {
    if (name.startsWith('_')) continue;
    const host = role?.host;
    if (typeof host !== 'string' || !HOST.test(host)) {
      errors.push(`${name}: host: not a host name in lower case: ${JSON.stringify(host)}`);
      continue;
    }
    if (temporary(host)) errors.push(`${name}: host: ${host} is a temporary host itself`);
    if (EXAMPLE.test(host)) examples.push(`${name}: ${host}`);
    const was = role.was ?? [];
    if (!Array.isArray(was)) errors.push(`${name}: was: not a list`);
    for (const old of Array.isArray(was) ? was : []) {
      if (typeof old !== 'string' || !HOST.test(old))
        errors.push(`${name}: was: not a host name in lower case: ${JSON.stringify(old)}`);
      else if (owner.has(old)) errors.push(`${name}: was: ${old} is already ${owner.get(old)}'s`);
      else owner.set(old, name);
    }
    roles.push({
      name,
      host,
      was: Array.isArray(was) ? was : [],
      tests: role.tests === true,
      inscriptions: role.inscriptions === true,
    });
  }
  for (const role of roles) {
    if (owner.has(role.host)) examples.push(`${role.name}: ${role.host} is also ${owner.get(role.host)}'s old host`);
  }

  const literals = [];
  for (const [i, literal] of (raw?.literals ?? []).entries()) {
    const { role = `literals[${i}]`, was, now } = literal ?? {};
    if (typeof was !== 'string' || !was || typeof now !== 'string' || !now) {
      errors.push(`${role}: a literal needs was and now`);
      continue;
    }
    if (owner.has(was)) errors.push(`${role}: was: ${was} is already ${owner.get(was)}'s`);
    owner.set(was, role);
    if (temporary(now)) errors.push(`${role}: now: ${now} is temporary itself`);
    if (EXAMPLE.test(now.split('@').pop())) examples.push(`${role}: ${now}`);
    literals.push({ role, was, now, tests: literal.tests === true });
  }

  const notes = [];
  for (const note of raw?.notes ?? []) {
    try {
      notes.push(new RegExp(note, 'i'));
    } catch (error) {
      errors.push(`notes: ${error.message}`);
    }
  }

  // An inscription's script runs on the host that serves it, so it can set cookies for every host under the same
  // registrable domain: PROTOCOL.md (Site hosts) wants those hosts on a domain of their own
  const under = (host) => typeof apex === 'string' && (host === apex || host.endsWith(`.${apex}`));
  const shared = roles.filter((role) => role.inscriptions && under(role.host)).map((role) => role.name);
  if (shared.length && roles.some((role) => !role.inscriptions && under(role.host))) {
    warnings.push(
      `${shared.join(', ')} ${shared.length > 1 ? 'serve' : 'serves'} inscribed pages under ${apex}, the same site ` +
        `as the rest: an inscription's script there can set cookies for every ${apex} host. A second domain for ` +
        'them keeps them apart (PROTOCOL.md, Site hosts).',
    );
  }
  return { apex, server, roles, literals, notes, errors, examples, warnings };
}

/** A domains file from disk, read and checked (checkDomains). */
export function loadDomains(path) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { ...checkDomains({}), errors: [`${path}: ${error.message}`] };
  }
  return checkDomains(raw);
}

/** What finds the old names to replace, and what each becomes. */
export function matcher(domains) {
  const by = new Map();
  for (const role of domains.roles) {
    for (const old of role.was) by.set(old, { role: role.name, now: role.host, tests: role.tests });
  }
  const hosts = [...by.keys()].sort((a, b) => b.length - a.length);
  const literals = domains.literals.map((literal) => literal.was).sort((a, b) => b.length - a.length);
  for (const literal of domains.literals) {
    by.set(latin1(literal.was), { role: literal.role, now: latin1(literal.now), tests: literal.tests });
  }
  const parts = [];
  if (hosts.length) parts.push(`${BEFORE}(?:${hosts.map(escape).join('|')})${AFTER}`);
  if (literals.length) parts.push(literals.map((literal) => escape(latin1(literal))).join('|'));
  return { re: parts.length ? new RegExp(parts.join('|'), 'g') : null, by };
}

/** What the check looks for: temporary hosts, every old name, and the server's own addresses. */
export function checker(domains) {
  const patterns = [TEMPORARY];
  const hosts = domains.roles.flatMap((role) => role.was);
  if (hosts.length) patterns.push(new RegExp(`${BEFORE_LOOSE}(?:${hosts.map(escape).join('|')})${AFTER}`, 'gi'));
  if (domains.literals.length) {
    patterns.push(new RegExp(domains.literals.map((literal) => escape(latin1(literal.was))).join('|'), 'g'));
  }
  if (domains.server.ipv4) patterns.push(new RegExp(`(?<![0-9.])${escape(domains.server.ipv4)}(?!\\d|\\.\\d)`, 'g'));
  if (domains.server.ipv6)
    patterns.push(new RegExp(`(?<![0-9A-Fa-f:])${escape(domains.server.ipv6)}(?![0-9A-Fa-f:])`, 'gi'));
  return patterns;
}

/**
 * One file's text with every old name replaced by its role's new one (or, with rewrite false, only found).
 * @param {string} text the file, as latin1
 * @param {{ re: RegExp | null, by: Map<string, { role: string, now: string, tests: boolean }> }} match from matcher()
 * @param {{ test?: boolean, rewrite?: boolean }} options test: the file is a test or fixture
 * @returns {{ out: string, changes: Array<{ at: number, was: string, now: string, role: string }>,
 *   kept: Array<{ start: number, end: number, role: string }>, inserted: Array<{ start: number, end: number }> }}
 *   at is in the text; kept and inserted are spans of out.
 */
export function rewriteText(text, match, { test = false, rewrite = true } = {}) {
  const changes = [];
  const kept = [];
  const inserted = [];
  if (!match.re) return { out: text, changes, kept, inserted };
  let out = '';
  let last = 0;
  for (const found of text.matchAll(match.re)) {
    const to = match.by.get(found[0]);
    out += text.slice(last, found.index);
    if (test && !to.tests) {
      kept.push({ start: out.length, end: out.length + found[0].length, role: to.role });
      out += found[0];
    } else if (!rewrite) {
      out += found[0];
    } else {
      changes.push({ at: found.index, was: found[0], now: to.now, role: to.role });
      inserted.push({ start: out.length, end: out.length + to.now.length });
      out += to.now;
    }
    last = found.index + found[0].length;
  }
  return { out: out + text.slice(last), changes, kept, inserted };
}

/**
 * Whatever the check finds in a text, outside the given spans (what was just written, what is kept on purpose).
 * Overlapping finds are one.
 * @returns {Array<{ start: number, end: number, text: string }>}
 */
export function findLeft(text, patterns, skip = []) {
  const found = [];
  for (const pattern of patterns) {
    for (const m of text.matchAll(pattern)) {
      const start = m.index;
      const end = start + m[0].length;
      if (skip.some((span) => span.start < end && start < span.end)) continue;
      found.push({ start, end });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const span of found) {
    const prev = merged.at(-1);
    if (prev && span.start < prev.end) prev.end = Math.max(prev.end, span.end);
    else merged.push({ ...span });
  }
  return merged.map((span) => ({ ...span, text: text.slice(span.start, span.end) }));
}

/** The start of each line of a text, for line numbers. */
function lineStarts(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** The 1-based line of an offset. */
function lineAt(starts, at) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** A glob from .set-domain-keep as a pattern for a path from the repository's root; a folder keeps what is in it. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += escape(c);
  }
  return new RegExp(`^${re.replace(/^\/+/, '')}(?:/.*)?$`);
}

/** A repository's .set-domain-keep, as patterns. */
function keepOf(repo) {
  const file = join(repo, '.set-domain-keep');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean)
    .map(globToRegExp);
}

/** The files of a repository, from its root, with / between folders: git's in a work tree, else every file. */
export function listFiles(repo) {
  if (existsSync(join(repo, '.git'))) {
    try {
      const out = execFileSync('git', ['-C', repo, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return [...new Set(out.split('\0').filter(Boolean))].sort();
    } catch {
      // no git, or not a work tree: walk it
    }
  }
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(repo, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walk('');
  return files.sort();
}

/** Why a file is left alone without reading it, if it is: 'build', 'lockfile', 'binary' or 'keep' (the keep file). */
function unread(path) {
  if (path.split('/').some((part) => SKIP_DIRS.has(part))) return 'build';
  if (path === '.set-domain-keep') return 'keep';
  if (LOCKFILE.test(path)) return 'lockfile';
  if (BINARY.test(path)) return 'binary';
  return null;
}

/**
 * One pass over a repository.
 * @param {string} repo its folder
 * @param {ReturnType<typeof checkDomains>} domains
 * @param {{ rewrite: boolean, own: Set<string> }} options rewrite: replace (in memory: what to write is in the
 *   report's writes); own: real paths never touched
 */
export function scanRepo(repo, domains, { rewrite, own }) {
  const match = matcher(domains);
  const patterns = checker(domains);
  const keep = keepOf(repo);
  const report = {
    repo,
    read: 0,
    files: [],
    writes: [],
    kept: [],
    left: [],
    notes: [],
    skipped: { build: 0, lockfile: 0, binary: 0, keep: 0 },
  };
  for (const path of listFiles(repo)) {
    const why = unread(path);
    if (why) {
      report.skipped[why]++;
      continue;
    }
    const abs = join(repo, path);
    let stat;
    try {
      stat = lstatSync(abs);
    } catch {
      continue; // deleted from the work tree, still in git's index
    }
    if (!stat.isFile() || own.has(realpathSync(abs))) continue;
    const bytes = readFileSync(abs);
    if (bytes.subarray(0, 8000).includes(0)) {
      report.skipped.binary++;
      continue;
    }
    const text = bytes.toString('latin1');
    report.read++;
    const kind = HISTORY.test(path) ? 'history' : keep.some((re) => re.test(path)) ? '.set-domain-keep' : null;
    if (kind) {
      const old = findLeft(text, patterns);
      if (old.length) report.kept.push({ path, why: kind, count: old.length });
      continue;
    }
    const test = TEST.test(path);
    const result = rewriteText(text, match, { test, rewrite });
    if (result.changes.length) {
      report.files.push({ path, text, changes: result.changes });
      report.writes.push({ path: abs, bytes: Buffer.from(result.out, 'latin1') });
    }
    for (const span of result.kept) report.kept.push({ path, why: `tests (${span.role})`, count: 1 });
    const starts = lineStarts(result.out);
    const left = findLeft(result.out, patterns, [...result.inserted, ...result.kept]);
    for (const span of left) report.left.push({ path, line: lineAt(starts, span.start), text: shown(span.text) });
    const flagged = new Set(left.map((span) => lineAt(starts, span.start)));
    if (domains.notes.length) {
      const lines = result.out.split('\n');
      lines.forEach((line, i) => {
        if (!flagged.has(i + 1) && domains.notes.some((note) => note.test(line))) {
          report.notes.push({ path, line: i + 1, text: shown(line.trim()) });
        }
      });
    }
  }
  return report;
}

/** A line of a change, shortened around each change when the line is long (a built page, a JSON file). */
function excerpts(text, starts, line, changes) {
  const begin = starts[line - 1];
  const end = line < starts.length ? starts[line] - 1 : text.length;
  const old = text.slice(begin, end).replace(/\r$/, '');
  if (old.length <= 200) {
    let now = '';
    let last = 0;
    for (const change of changes) {
      now += old.slice(last, change.at - begin) + change.now;
      last = change.at - begin + change.was.length;
    }
    return [[shown(old.trim()), shown((now + old.slice(last)).trim())]];
  }
  return changes.map((change) => {
    const at = change.at - begin;
    const from = Math.max(0, at - 50);
    const before = `${from ? '…' : ''}${shown(old.slice(from, at))}`;
    const after = `${shown(old.slice(at + change.was.length, at + change.was.length + 50))}…`;
    return [before + shown(change.was) + after, before + shown(change.now) + after];
  });
}

const repoName = (report) => basename(report.repo);

/** Each change, by file and line, as diff lines. */
function sayChanges(reports, log) {
  for (const report of reports) {
    for (const file of report.files) {
      const starts = lineStarts(file.text);
      const byLine = new Map();
      for (const change of file.changes) {
        const line = lineAt(starts, change.at);
        byLine.set(line, [...(byLine.get(line) ?? []), change]);
      }
      log(`${repoName(report)}/${file.path}`);
      for (const [line, changes] of byLine) {
        log(`  ${line} [${[...new Set(changes.map((change) => change.role))].join(', ')}]`);
        for (const [old, now] of excerpts(file.text, starts, line, changes)) {
          log(`    - ${old}`);
          log(`    + ${now}`);
        }
      }
    }
  }
}

/** A line a repository: its changes by role, or for a check the files read; and what wasn't read. */
function saySummary(reports, mode, log) {
  log('');
  log({ 'dry-run': 'Would change (dry run, nothing written):', write: 'Changed:', check: 'Checked:' }[mode]);
  for (const report of reports) {
    const roles = new Map();
    for (const file of report.files) {
      for (const change of file.changes) roles.set(change.role, (roles.get(change.role) ?? 0) + 1);
    }
    const count = [...roles.values()].reduce((sum, n) => sum + n, 0);
    const list = [...roles]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([role, n]) => `${role} ${n}`)
      .join(', ');
    const skipped = Object.entries(report.skipped)
      .filter(([, n]) => n)
      .map(([why, n]) => `${n} ${why}`)
      .join(', ');
    const what =
      mode === 'check'
        ? `${report.read} files read`
        : `${count} in ${report.files.length} files${list ? `: ${list}` : ''}`;
    log(`  ${repoName(report).padEnd(18)} ${what}${skipped ? ` (not read: ${skipped})` : ''}`);
  }
}

/** What is kept on purpose, the notes to edit and whatever is left over. @returns {{ left: number, notes: number }} */
function sayFindings(reports, log) {
  const all = (key) => reports.flatMap((report) => report[key].map((item) => ({ ...item, repo: repoName(report) })));
  const kept = new Map();
  for (const k of all('kept')) {
    const key = `${k.repo}/${k.path} (${k.why})`;
    kept.set(key, (kept.get(key) ?? 0) + k.count);
  }
  if (kept.size) {
    log('');
    log('Kept on purpose (old names left as they are):');
    for (const [key, n] of kept) log(`  ${key}: ${n}`);
  }
  const notes = all('notes');
  if (notes.length) {
    log('');
    log('Notes to edit by hand (they say a placeholder or a temporary host stands in):');
    for (const n of notes)
      log(`  ${n.repo}/${n.path}:${n.line}  ${n.text.length > 160 ? `${n.text.slice(0, 157)}…` : n.text}`);
  }
  const left = all('left');
  log('');
  if (left.length) {
    log(`Left over: ${left.length} (no role says what they become):`);
    for (const l of left) log(`  ${l.repo}/${l.path}:${l.line}  ${l.text}`);
  } else log('Left over: none');
  return { left: left.length, notes: notes.length };
}

/** The records each host needs, as zone-file lines: A and AAAA to the server, CAA for Let's Encrypt only. */
export function dnsRecords(domains) {
  const hosts = [...new Set(domains.roles.map((role) => role.host))];
  const under = (host) => host === domains.apex || host.endsWith(`.${domains.apex}`);
  const width = Math.max(...hosts.map((host) => host.length)) + 2;
  const lines = [`; noshi's hosts: TTL 300 while switching, 3600 once settled`];
  for (const host of hosts) {
    if (domains.server.ipv4) lines.push(`${`${host}.`.padEnd(width)} 300  IN A     ${domains.server.ipv4}`);
    if (domains.server.ipv6) lines.push(`${`${host}.`.padEnd(width)} 300  IN AAAA  ${domains.server.ipv6}`);
  }
  // CAA is looked up from the name towards the root, so the apex's covers every host under it
  for (const name of [domains.apex, ...hosts.filter((host) => !under(host))]) {
    lines.push(`${`${name}.`.padEnd(width)} 3600 IN CAA   0 issue "letsencrypt.org"`);
    lines.push(`${`${name}.`.padEnd(width)} 3600 IN CAA   0 issuewild ";"`);
  }
  return lines;
}

/**
 * The command line.
 * @param {string[]} argv its arguments
 * @param {(line: string) => void} log
 * @returns {number} the exit code
 */
export function main(argv, log = console.log) {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        domains: { type: 'string' },
        'dry-run': { type: 'boolean' },
        check: { type: 'boolean' },
        hosts: { type: 'boolean' },
        dns: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    log(`set-domain: ${error.message}`);
    return 2;
  }
  const { values, positionals } = args;
  const modes = ['dry-run', 'check', 'hosts', 'dns'].filter((mode) => values[mode]);
  if (values.help || !values.domains || modes.length > 1) {
    const usage = readFileSync(fileURLToPath(import.meta.url), 'utf8')
      .split('\n')
      .slice(5, 10);
    log(usage.map((line) => line.replace(/^\/\/ +/, '  ')).join('\n'));
    return values.help ? 0 : 2;
  }
  const domains = loadDomains(values.domains);
  if (domains.errors.length) {
    for (const error of domains.errors) log(`set-domain: ${values.domains}: ${error}`);
    return 2;
  }
  if (values.hosts) {
    for (const role of domains.roles) log(`${role.name}\t${role.host}`);
    return 0;
  }
  if (values.dns) {
    for (const line of dnsRecords(domains)) log(line);
    return 0;
  }
  const mode = values['dry-run'] ? 'dry-run' : values.check ? 'check' : 'write';
  if (mode === 'write' && domains.examples.length) {
    log(`set-domain: ${values.domains} still has examples, so it is only for --dry-run and --check:`);
    for (const example of domains.examples) log(`  ${example}`);
    return 2;
  }
  if (!positionals.length) {
    log('set-domain: name the repositories to go through');
    return 2;
  }
  const repos = positionals.map((repo) => resolve(repo));
  for (const repo of repos) {
    if (!existsSync(repo) || !statSync(repo).isDirectory()) {
      log(`set-domain: not a folder: ${repo}`);
      return 2;
    }
  }
  for (const warning of domains.warnings) log(`set-domain: warning: ${warning}`);
  const own = new Set(
    [...OWN, resolve(values.domains)].filter((path) => existsSync(path)).map((path) => realpathSync(path)),
  );
  const reports = repos.map((repo) => scanRepo(repo, domains, { rewrite: mode !== 'check', own }));
  // written only once every repository has been read through, so a failure on the way writes nothing
  if (mode === 'write')
    for (const { path, bytes } of reports.flatMap((report) => report.writes)) writeFileSync(path, bytes);
  if (mode !== 'check') sayChanges(reports, log);
  saySummary(reports, mode, log);
  let found;
  if (mode === 'write') {
    // the check is of what is on disk now: every file read again
    log('');
    log('Checking every file again, as it is on disk now:');
    found = sayFindings(
      repos.map((repo) => scanRepo(repo, domains, { rewrite: false, own })),
      log,
    );
  } else found = sayFindings(reports, log);
  if (found.left) return 1;
  if (mode === 'check' && found.notes) return 1;
  return 0;
}

/** Whether this file is the one node was asked to run. */
function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) process.exitCode = main(process.argv.slice(2));
