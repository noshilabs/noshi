// ni-indexer — the index in SQLite (node:sqlite): one row per block (hash and inscription ids, for reorgs and
// rebuild checks) and one per valid op. Names, versions, rings and guestbooks are queries over the ops, so the rules
// live in resolve.js. What a request would otherwise have to work out from every op of a kind is kept beside them as
// blocks are stored, and worked out again from the ops after a reorg: each site's HEAD (heads), what each index.html
// says (pages), the sites whose HEAD lists each ring (ring_sites), and a guestbook's counts and the signs its rules
// let through (guestbooks, ops.signer and ops.shown).
//
// Order is ord's: block height, then position in the block (ord's sequence number). Each block is one transaction,
// so the index is always a prefix of the chain. An index from an older SCHEMA is emptied and built again: it is only
// ever derived from ord.

import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { filePath } from 'ni-protocol';

/** Bumped when the tables change; 2 added ops.time and ops.target (2026-10-31), 3 what is kept beside the ops. */
export const SCHEMA_VERSION = 3;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS blocks (
  height INTEGER PRIMARY KEY,
  hash TEXT NOT NULL,
  inscriptions TEXT NOT NULL   -- JSON array of ids, in ord's order
);
CREATE TABLE IF NOT EXISTS ops (
  id TEXT PRIMARY KEY,
  height INTEGER NOT NULL,
  pos INTEGER NOT NULL,        -- index in the block's inscriptions
  number INTEGER NOT NULL,     -- ord's inscription number
  parents TEXT NOT NULL,       -- JSON array, ord's parents
  kind TEXT NOT NULL,          -- name | set | commit | ring | sign | guestbook
  name TEXT,                   -- normalized, for name ops
  op TEXT NOT NULL,            -- parseOp's result as JSON
  time INTEGER,                -- the block's timestamp (Unix seconds)
  target TEXT,                 -- the site a sign is for
  signer TEXT,                 -- the name a sign proves
  shown INTEGER                -- a sign its site's rules let through (1) or not (0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ops_order ON ops (height, pos);
CREATE INDEX IF NOT EXISTS ops_name ON ops (name, height, pos) WHERE name IS NOT NULL;
CREATE INDEX IF NOT EXISTS ops_kind ON ops (kind, height, pos);
CREATE INDEX IF NOT EXISTS ops_target ON ops (target, height, pos) WHERE target IS NOT NULL;
CREATE INDEX IF NOT EXISTS ops_feed ON ops (height, pos) WHERE kind IN ('commit', 'ring');
CREATE INDEX IF NOT EXISTS ops_shown ON ops (target, height, pos) WHERE kind = 'sign' AND shown = 1;
CREATE INDEX IF NOT EXISTS ops_ring_number ON ops (number) WHERE kind = 'ring';
CREATE TABLE IF NOT EXISTS children (
  parent TEXT NOT NULL,
  height INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  kind TEXT NOT NULL,
  PRIMARY KEY (parent, height, pos)
) WITHOUT ROWID;
-- a registration's newest set is one seek, however many signs it has
CREATE INDEX IF NOT EXISTS children_kind ON children (parent, kind, height, pos);
CREATE TABLE IF NOT EXISTS pages (
  file TEXT PRIMARY KEY,       -- an index.html, read once (content never changes)
  title TEXT,
  description TEXT,
  keywords TEXT
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS heads (
  site TEXT PRIMARY KEY,       -- a site's root
  id TEXT NOT NULL,            -- its newest commit
  height INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  versions INTEGER NOT NULL,
  file TEXT                    -- that commit's index.html
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS heads_order ON heads (height, pos);
CREATE TABLE IF NOT EXISTS ring_sites (
  ring TEXT NOT NULL,          -- a ring id a site's HEAD lists
  site TEXT NOT NULL,
  height INTEGER NOT NULL,     -- the version from which on its versions list it
  pos INTEGER NOT NULL,
  PRIMARY KEY (ring, site)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS ring_sites_site ON ring_sites (site);
CREATE INDEX IF NOT EXISTS ring_sites_order ON ring_sites (ring, height, pos, site);
CREATE TABLE IF NOT EXISTS guestbooks (
  site TEXT PRIMARY KEY,
  signs INTEGER NOT NULL,
  shown INTEGER NOT NULL
) WITHOUT ROWID;
`;

const OP_COLUMNS = 'o.id, o.height, o.pos, o.number, o.parents, o.kind, o.name, o.op, o.time';
const SIGN_COLUMNS = `${OP_COLUMNS}, o.signer`;
// ring ops that are not a ring op's child: rings, not updates
const IS_RING = `o.kind = 'ring' AND NOT EXISTS (SELECT 1 FROM json_each(o.parents) p JOIN ops q ON q.id = p.value
  WHERE q.kind = 'ring')`;

function row(r) {
  return r && { ...r, parents: JSON.parse(r.parents), op: JSON.parse(r.op) };
}

const plain = (r) => r && { ...r };

/** Parents in order, each once: ord keeps one child however often a parent is named. */
const unique = (parents) => [...new Set(parents)];

/** A guestbook's rules as kept: who may sign, and what is hidden. */
function rulesOf(op) {
  return { signers: op?.signers ?? 'anyone', hide: new Set(op?.hide ?? []) };
}

/** Whether a sign shows under a guestbook's rules; `signer` is the name it proves, or null. */
function shows(rules, id, signer) {
  return (rules.signers === 'anyone' || (rules.signers === 'names' && signer !== null)) && !rules.hide.has(id) &&
    !(signer !== null && rules.hide.has(signer));
}

/**
 * Opens (and creates) the index.
 * @param {string} file a path, or ':memory:'
 * @returns {object} the queries below; all synchronous
 */
export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = OFF;');
  const had = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  const version = had && db.prepare("SELECT value FROM meta WHERE key = 'schema'").get()?.value;
  if (had && Number(version ?? 1) !== SCHEMA_VERSION) {
    db.exec(`DROP TABLE IF EXISTS guestbooks; DROP TABLE IF EXISTS ring_sites; DROP TABLE IF EXISTS heads;
      DROP TABLE IF EXISTS pages; DROP TABLE IF EXISTS children; DROP TABLE IF EXISTS ops; DROP TABLE IF EXISTS blocks;
      DROP TABLE meta;`);
  }
  db.exec(SCHEMA);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', ?)").run(String(SCHEMA_VERSION));

  const q = (sql) => db.prepare(sql);
  const s = {
    getMeta: q('SELECT value FROM meta WHERE key = ?'),
    setMeta: q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
    tip: q('SELECT height, hash FROM blocks ORDER BY height DESC LIMIT 1'),
    hashAt: q('SELECT hash FROM blocks WHERE height = ?'),
    addBlock: q('INSERT INTO blocks (height, hash, inscriptions) VALUES (?, ?, ?)'),
    addOp: q(`INSERT INTO ops (id, height, pos, number, parents, kind, name, op, time, target, signer, shown)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    addChild: q('INSERT OR IGNORE INTO children (parent, height, pos, kind) VALUES (?, ?, ?, ?)'),
    addPage: q('INSERT OR IGNORE INTO pages (file, title, description, keywords) VALUES (?, ?, ?, ?)'),
    page: q('SELECT title, description, keywords FROM pages WHERE file = ?'),
    dropBlocks: q('DELETE FROM blocks WHERE height >= ?'),
    dropOps: q('DELETE FROM ops WHERE height >= ?'),
    dropChildren: q('DELETE FROM children WHERE height >= ?'),
    op: q(`SELECT ${SIGN_COLUMNS} FROM ops o WHERE o.id = ?`),
    firstName: q(`SELECT ${OP_COLUMNS} FROM ops o WHERE o.name = ? ORDER BY o.height, o.pos LIMIT 1`),
    children: q(`SELECT ${OP_COLUMNS} FROM children c JOIN ops o ON o.height = c.height AND o.pos = c.pos
      WHERE c.parent = ? ORDER BY c.height, c.pos`),
    childrenOfKind: q(`SELECT ${OP_COLUMNS} FROM children c JOIN ops o ON o.height = c.height AND o.pos = c.pos
      WHERE c.parent = ? AND c.kind = ? ORDER BY c.height, c.pos`),
    newestChild: q(`SELECT ${OP_COLUMNS} FROM children c JOIN ops o ON o.height = c.height AND o.pos = c.pos
      WHERE c.parent = ? AND c.kind = ? ORDER BY c.height DESC, c.pos DESC LIMIT 1`),
    hasChild: q('SELECT 1 FROM children WHERE parent = ? AND kind = ? LIMIT 1'),
    hasAnyChild: q('SELECT 1 FROM children WHERE parent = ? LIMIT 1'),
    versionNumber: q(`SELECT count(*) AS n FROM children WHERE parent = ? AND kind = 'commit'
      AND (height, pos) <= (?, ?)`),
    countOps: q('SELECT count(*) AS n FROM ops'),
    countNames: q("SELECT count(DISTINCT name) AS n FROM ops WHERE kind = 'name'"),
    countSites: q('SELECT count(*) AS n FROM heads'),
    countRings: q(`SELECT count(*) AS n FROM ops o WHERE ${IS_RING}`),
    countSigns: q("SELECT count(*) AS n FROM ops WHERE kind = 'sign'"),
    signsOf: q("SELECT id, signer, shown FROM ops WHERE target = ? AND kind = 'sign' ORDER BY height, pos"),
    setShown: q('UPDATE ops SET shown = ? WHERE id = ?'),
    guestbook: q('SELECT signs, shown FROM guestbooks WHERE site = ?'),
    setGuestbook: q(`INSERT INTO guestbooks (site, signs, shown) VALUES (?, ?, ?) ON CONFLICT (site) DO UPDATE
      SET signs = excluded.signs, shown = excluded.shown`),
    shownBelow: q(`SELECT ${SIGN_COLUMNS} FROM ops o WHERE o.target = ? AND o.kind = 'sign' AND o.shown = 1
      AND (o.height, o.pos) < (?, ?) ORDER BY o.height DESC, o.pos DESC LIMIT ?`),
    signSitesFrom: q("SELECT DISTINCT target FROM ops WHERE kind = 'sign' AND height >= ?"),
    rulesSitesFrom: q("SELECT DISTINCT parent FROM children WHERE kind = 'guestbook' AND height >= ?"),
    // read backwards along its own index: SQLite would rather sort every commit and ring below the cursor
    feed: q(`SELECT ${OP_COLUMNS} FROM ops o INDEXED BY ops_feed WHERE o.kind IN ('commit', 'ring')
      AND (o.height, o.pos) < (?, ?) ORDER BY o.height DESC, o.pos DESC`),
    ringsBelow: q(`SELECT ${OP_COLUMNS} FROM ops o WHERE ${IS_RING} AND (o.height, o.pos) < (?, ?)
      ORDER BY o.height DESC, o.pos DESC LIMIT ?`),
    rings: q(`SELECT ${OP_COLUMNS} FROM ops o WHERE ${IS_RING} ORDER BY o.height DESC, o.pos DESC`),
    ringByNumber: q(`SELECT ${OP_COLUMNS} FROM ops o WHERE o.number = ? AND o.kind = 'ring'`),
    head: q('SELECT site, id, height, pos, versions, file FROM heads WHERE site = ?'),
    setHead: q(`INSERT INTO heads (site, id, height, pos, versions, file) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (site) DO UPDATE SET id = excluded.id, height = excluded.height, pos = excluded.pos,
      versions = excluded.versions, file = excluded.file`),
    dropHead: q('DELETE FROM heads WHERE site = ?'),
    headsFrom: q('SELECT site FROM heads WHERE height >= ?'),
    heads: q(`SELECT h.site, h.id, h.height, h.pos, h.versions, p.title, p.description, p.keywords FROM heads h
      LEFT JOIN pages p ON p.file = h.file ORDER BY h.height DESC, h.pos DESC`),
    addRingSite: q('INSERT OR IGNORE INTO ring_sites (ring, site, height, pos) VALUES (?, ?, ?, ?)'),
    dropRingSite: q('DELETE FROM ring_sites WHERE ring = ? AND site = ?'),
    dropRingSites: q('DELETE FROM ring_sites WHERE site = ?'),
    ringSites: q('SELECT site, height, pos FROM ring_sites WHERE ring = ? ORDER BY height, pos, site'),
    // each name's first registration, one seek of ops_name each
    winners: q(`SELECT ${OP_COLUMNS} FROM ops o WHERE o.name IS NOT NULL AND o.id = (SELECT e.id FROM ops e
      WHERE e.name = o.name ORDER BY e.height, e.pos LIMIT 1) ORDER BY o.name`),
    dumpBlocks: q('SELECT height, hash, inscriptions FROM blocks WHERE height <= ? ORDER BY height'),
    dumpOps: q(`SELECT id, height, pos, number, parents, kind, name, op, time, target FROM ops WHERE height <= ?
      ORDER BY height, pos`),
  };

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // A site's guestbook rules: its newest `guestbook` child's (the defaults without one)
  const rulesFor = (site) => rulesOf(row(s.newestChild.get(site, 'guestbook'))?.op);

  // A site's signs worked out again under its rules: which show, and the counts
  function regather(site) {
    const rules = rulesFor(site);
    let shown = 0;
    const signs = s.signsOf.all(site);
    for (const sign of signs) {
      const show = shows(rules, sign.id, sign.signer) ? 1 : 0;
      if (show !== sign.shown) s.setShown.run(show, sign.id);
      shown += show;
    }
    s.setGuestbook.run(site, signs.length, shown);
  }

  // A site's HEAD and the rings it lists, worked out again from its versions (after a reorg)
  function rehead(site) {
    const versions = s.childrenOfKind.all(site, 'commit').map(row);
    s.dropRingSites.run(site);
    if (!versions.length) return s.dropHead.run(site);
    const head = versions.at(-1);
    s.setHead.run(site, head.id, head.height, head.pos, versions.length, filePath(head.op, head.id, ''));
    for (const ring of new Set(head.op.rings ?? [])) {
      let since = versions.length - 1;
      while (since > 0 && (versions[since - 1].op.rings ?? []).includes(ring)) since--;
      s.addRingSite.run(ring, site, versions[since].height, versions[since].pos);
    }
    return undefined;
  }

  return {
    close: () => db.close(),
    meta: (key) => s.getMeta.get(key)?.value ?? null,
    setMeta: (key, value) => s.setMeta.run(key, String(value)),

    /** The highest indexed block, or null when empty. */
    tip: () => s.tip.get() ?? null,
    hashAt: (height) => s.hashAt.get(height)?.hash ?? null,

    /**
     * Stores one block in one transaction, and what it changes: HEADs and the rings they list, guestbooks.
     * @param {{ height: number, hash: string, inscriptions: string[], ops: { id: string, pos: number, number: number,
     *   parents: string[], op: object, time?: number }[], pages?: { file: string, title: string|null,
     *   description: string|null, keywords: string|null }[] }} block
     */
    addBlock({ height, hash, inscriptions, ops, pages = [] }) {
      tx(() => {
        s.addBlock.run(height, hash, JSON.stringify(inscriptions));
        for (const p of pages) s.addPage.run(p.file, p.title, p.description, p.keywords);
        const rules = new Map();
        for (const o of ops) {
          const kind = o.op.op;
          const parents = unique(o.parents);
          let signer = null;
          let shown = null;
          if (kind === 'sign') {
            if (o.op.name !== undefined && parents.includes(s.firstName.get(o.op.name)?.id)) signer = o.op.name;
            if (!rules.has(o.op.site)) rules.set(o.op.site, rulesFor(o.op.site));
            shown = shows(rules.get(o.op.site), o.id, signer) ? 1 : 0;
          }
          const name = kind === 'name' ? o.op.name : null;
          const target = kind === 'sign' ? o.op.site : null;
          s.addOp.run(o.id, height, o.pos, o.number, JSON.stringify(o.parents), kind, name, JSON.stringify(o.op),
            o.time ?? null, target, signer, shown);
          for (const parent of parents) s.addChild.run(parent, height, o.pos, kind);
          if (kind === 'commit') {
            const listed = o.op.rings ?? [];
            for (const parent of parents) {
              const head = s.head.get(parent);
              const before = head ? (row(s.op.get(head.id)).op.rings ?? []) : [];
              s.setHead.run(parent, o.id, height, o.pos, (head?.versions ?? 0) + 1, filePath(o.op, o.id, ''));
              for (const ring of before) if (!listed.includes(ring)) s.dropRingSite.run(ring, parent);
              for (const ring of listed) if (!before.includes(ring)) s.addRingSite.run(ring, parent, height, o.pos);
            }
          } else if (kind === 'sign') {
            const counts = s.guestbook.get(o.op.site) ?? { signs: 0, shown: 0 };
            s.setGuestbook.run(o.op.site, counts.signs + 1, counts.shown + shown);
          } else if (kind === 'guestbook') {
            for (const parent of parents) {
              rules.delete(parent);
              regather(parent);
            }
          }
        }
      });
    },

    /** Forgets every block at or above a height (a reorg's fork point), and works out again what they changed. */
    rollback(height) {
      tx(() => {
        const heads = s.headsFrom.all(height).map((r) => r.site);
        const books = new Set([...s.signSitesFrom.all(height).map((r) => r.target),
          ...s.rulesSitesFrom.all(height).map((r) => r.parent)]);
        s.dropChildren.run(height);
        s.dropOps.run(height);
        s.dropBlocks.run(height);
        for (const site of heads) rehead(site);
        for (const site of books) regather(site);
      });
    },

    /** Empties the index (--rebuild). */
    reset() {
      tx(() => db.exec(`DELETE FROM guestbooks; DELETE FROM ring_sites; DELETE FROM heads; DELETE FROM pages;
        DELETE FROM children; DELETE FROM ops; DELETE FROM blocks; DELETE FROM meta;`));
    },

    op: (id) => row(s.op.get(id)),
    /** The first op that names `name` (normalized), in ord's order: the registration that wins. */
    firstName: (name) => row(s.firstName.get(name)),
    /** Ops that list `parent` among their parents, oldest first. */
    children: (parent) => s.children.all(parent).map(row),
    /** The newest child op of a kind. */
    newestChild: (parent, kind) => row(s.newestChild.get(parent, kind)),
    hasChild: (parent, kind) => Boolean(s.hasChild.get(parent, kind)),
    hasAnyChild: (parent) => Boolean(s.hasAnyChild.get(parent)),
    /** A commit's version number in a site: how many of the site's commits there are up to it. */
    versionNumber: (site, commit) => s.versionNumber.get(site, commit.height, commit.pos).n,
    counts: () => ({ ops: s.countOps.get().n, names: s.countNames.get().n, sites: s.countSites.get().n,
      rings: s.countRings.get().n, signs: s.countSigns.get().n }),
    /** What an index.html says, if it has been read: { title, description, keywords }. */
    page: (file) => plain(s.page.get(file)) ?? null,
    /** A site's HEAD: { site, id, height, pos, versions, file }, or null without a version. */
    head: (site) => plain(s.head.get(site)) ?? null,
    /** Every site's HEAD with what its index.html says, newest first. */
    heads: () => s.heads.all().map(plain),
    /** A guestbook's counts: { signs, shown }. */
    guestbook: (site) => plain(s.guestbook.get(site)) ?? { signs: 0, shown: 0 },
    /** The signs of a site its rules let through, below a position, newest first; `signer` is the name proved. */
    shownBelow: (site, [height, pos], limit) => s.shownBelow.all(site, height, pos, limit).map(row),
    /** Commit and ring ops below a position, newest first, one at a time (the feed reads only what it shows). */
    *feedBelow(height = Number.MAX_SAFE_INTEGER, pos = 0) {
      for (const r of s.feed.iterate(height, pos)) yield row(r);
    },
    /** Rings (ring ops that aren't a ring's update) below a position, newest first. */
    ringsBelow: ([height, pos], limit) => s.ringsBelow.all(height, pos, limit).map(row),
    /** Every ring, newest first. */
    rings: () => s.rings.all().map(row),
    /** The ring op with an inscription number, if any. */
    ringByNumber: (number) => row(s.ringByNumber.get(number)),
    /** The sites whose HEAD lists a ring, by the version from which on they do: { site, height, pos }. */
    ringSites: (ring) => s.ringSites.all(ring).map(plain),
    /** Each name's first registration, by name. */
    winners: () => s.winners.all().map(row),

    /**
     * sha256 of a canonical dump (chain, start, blocks, ops) up to a height: two indexes of the same chain built
     * from the same start have the same hash.
     * @param {number} [upTo] defaults to the tip
     */
    stateHash(upTo = this.tip()?.height ?? -1) {
      const h = createHash('sha256');
      h.update(JSON.stringify({ chain: this.meta('chain'), start: this.meta('start') }) + '\n');
      for (const b of s.dumpBlocks.iterate(upTo)) {
        h.update(JSON.stringify(['block', b.height, b.hash, b.inscriptions]) + '\n');
      }
      for (const o of s.dumpOps.iterate(upTo)) {
        h.update(JSON.stringify(['op', o.id, o.height, o.pos, o.number, o.parents, o.kind, o.name, o.op, o.time,
          o.target]) + '\n');
      }
      return h.digest('hex');
    },

    /** How SQLite answers a query: EXPLAIN QUERY PLAN's details (the tests check the feed uses its index). */
    plan: (name) => db.prepare(`EXPLAIN QUERY PLAN ${s[name].sourceSQL}`)
      .all(...Array(s[name].sourceSQL.split('?').length - 1).fill(0)).map((r) => r.detail),
  };
}
