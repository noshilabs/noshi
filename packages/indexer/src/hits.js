// ni-indexer — visit counts: the one number on The New Internet that isn't on-chain (PROTOCOL.md, Visit counts).
// Each mirror counts the page views of the sites it serves, and how many different visitors each has a day, without
// keeping who they are. Our ord fork counts the same way (packages/ord/ord/src/subcommand/server/ni/hits.rs).
//
// A visitor is a hash of a salt, the site, their address (an IPv6 address by its /64) and their browser's User-Agent.
// The salt is random, lives only in memory and is replaced at midnight UTC, when the day's hashes are dropped with it,
// so nobody, the mirror included, can tell a visitor from one day to the next or from one site to another. Only the
// counts are saved, to --hits <file>, once a minute and never while a request waits.
//
// Limits: a visitor's views of a site count once every VIEW_GAP_MS and at most MAX_VIEWS a day; one address adds at
// most MAX_PER_ADDRESS visitors to a site a day, whatever User-Agents it sends; and a site counts at most MAX_VISITORS
// new visitors a day. At most MAX_KEPT hashes are kept in memory: past that the older half is let go (a visitor seen
// again then counts as new, within the limits), so flooding one site never stops the counts of another.

import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { isIPv4, isIPv6 } from 'node:net';

export const VIEW_GAP_MS = 10_000;
export const MAX_VIEWS = 100;
export const MAX_PER_ADDRESS = 3;
export const MAX_VISITORS = 100_000;
export const MAX_KEPT = 1_000_000;
const SAVE_EVERY_MS = 60_000;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The day's hashes, at most twice `half`: when the newer half is full, the older one is let go. */
function kept(half) {
  let newer = new Map();
  let older = new Map();
  const set = (key, value) => {
    if (newer.size >= half) {
      older = newer;
      newer = new Map();
    }
    newer.set(key, value);
  };
  return {
    /** A hash's value, moved to the newer half. */
    get(key) {
      if (newer.has(key)) return newer.get(key);
      if (!older.has(key)) return undefined;
      const value = older.get(key);
      older.delete(key);
      set(key, value);
      return value;
    },
    set,
    get size() {
      return newer.size + older.size;
    },
  };
}

// An IPv6 address's eight groups, from any of its spellings (an IPv4 tail included)
function groups(address) {
  const [head, tail = null] = address.split('::');
  const part = (text) => (text ? text.split(':') : []).flatMap((group) => {
    if (!isIPv4(group)) return [parseInt(group, 16)];
    const [a, b, c, d] = group.split('.').map(Number);
    return [(a << 8) | b, (c << 8) | d];
  });
  const left = part(head);
  const right = tail === null ? [] : part(tail);
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
}

/**
 * An address as the limits count it: an IPv4 address, or an IPv6 address's /64, which a provider gives one home or
 * one server. Anything else as it is.
 * @param {string} address
 */
export function network(address) {
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return address;
  const g = groups(address);
  // IPv4 written as IPv6 (::ffff:a.b.c.d), as Node's dual-stack sockets report it
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
  }
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64`;
}

/**
 * The counts of one mirror.
 * @param {{ file?: string|null, log?: (msg: string) => void, keep?: number }} [opts] where they are saved (none:
 *   memory only), and at most how many hashes of each kind are kept (the tests' small memory)
 */
export function makeHits({ file = null, log = () => {}, keep = MAX_KEPT } = {}) {
  let saved = { day: '', sites: {} };
  if (file && existsSync(file)) {
    try {
      const read = JSON.parse(readFileSync(file, 'utf8'));
      if (read && typeof read.day === 'string' && read.sites && typeof read.sites === 'object') saved = read;
    } catch (err) {
      log(`visit counts in ${file}: ${err.message}`);
    }
  }
  let salt = randomBytes(32);
  let visitors = kept(keep / 2);
  let addresses = kept(keep / 2);
  let dirty = false;
  let writing = null;

  // A new day: a new salt, the old hashes dropped, today's counts back to zero
  function roll(today) {
    if (saved.day === today) return;
    saved.day = today;
    for (const count of Object.values(saved.sites)) count.today = { views: 0, visitors: 0 };
    salt = randomBytes(32);
    visitors = kept(keep / 2);
    addresses = kept(keep / 2);
    dirty = true;
  }

  function hash(...parts) {
    const h = createHash('sha256').update(salt);
    for (const part of parts) h.update(part).update(Buffer.alloc(1));
    return h.digest().readBigUInt64LE(0);
  }

  // Saves the counts, if they changed: written beside the file and renamed over it, off the request's way
  async function save() {
    if (!file || !dirty || writing) return writing;
    dirty = false;
    const json = JSON.stringify(saved);
    writing = writeFile(`${file}.partial`, json).then(() => rename(`${file}.partial`, file)).catch((err) => {
      dirty = true;
      log(`visit counts in ${file}: ${err.message}`);
    }).finally(() => {
      writing = null;
    });
    return writing;
  }

  const timer = file ? setInterval(save, SAVE_EVERY_MS) : null;
  timer?.unref();

  return {
    /**
     * Counts a view of a site by a visitor; the caller counts only sites with a version or a name pointing at them.
     * @param {string} site the site's root id
     * @param {string} address the visitor's address
     * @param {string} agent their User-Agent
     * @param {number} [now] ms
     * @returns {boolean} whether it counted
     */
    count(site, address, agent, now = Date.now()) {
      const today = dayOf(now);
      roll(today);
      const from = network(address);
      const visitor = hash(site, from, agent);
      const was = visitors.get(visitor);
      if (was) {
        if (now - was.last < VIEW_GAP_MS || was.views >= MAX_VIEWS) return false;
        was.last = now;
        was.views++;
      } else {
        if ((saved.sites[site]?.today.visitors ?? 0) >= MAX_VISITORS) return false;
        const key = hash(site, from);
        const added = addresses.get(key) ?? 0;
        if (added >= MAX_PER_ADDRESS) return false;
        addresses.set(key, added + 1);
        visitors.set(visitor, { last: now, views: 1 });
      }
      const count = (saved.sites[site] ??= { views: 0, visitors: 0, today: { views: 0, visitors: 0 }, since: null });
      count.views++;
      count.today.views++;
      if (!was) {
        count.visitors++;
        count.today.visitors++;
      }
      count.since ??= today;
      dirty = true;
      return true;
    },

    /** A site's counts, today's as of `now`: { views, visitors, today: { views, visitors }, since }. */
    get(site, now = Date.now()) {
      roll(dayOf(now));
      const count = saved.sites[site];
      return count ? structuredClone(count) : { views: 0, visitors: 0, today: { views: 0, visitors: 0 }, since: null };
    },

    /** Hashes kept now, of each kind. */
    kept: () => ({ visitors: visitors.size, addresses: addresses.size }),

    /** Saves the counts now (what the minute's timer does), off the request's way. */
    save,

    /** Saves the counts now and at once, if they changed: on exit. */
    flush() {
      clearInterval(timer);
      if (!file || !dirty) return;
      try {
        writeFileSync(`${file}.partial`, JSON.stringify(saved));
        renameSync(`${file}.partial`, file);
        dirty = false;
      } catch (err) {
        log(`visit counts in ${file}: ${err.message}`);
      }
    },
  };
}
