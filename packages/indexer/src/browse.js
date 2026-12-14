// ni-indexer — what the browser asks of the index (docs/research/usability-2026-10-31.md, "What the ord fork must
// provide"): a site's guestbook as its owner's rules leave it, the feed of new sites, versions and webrings, the
// webrings with a site's neighbors in each and the sites asking to join, a random site, search by name, title and
// words, which names point at a site, a name's site host, and why a page is missing. Our ord fork gives the same
// answers (packages/ord/ord/src/index/ni/browse.rs), with its own rule for which registration of a name wins.
//
// Every answer reads what db.js keeps beside the ops, so its work grows with the page asked for, not with the chain.
// Two things are kept in memory for the indexed tip, and read again when it moves: which names point at which site,
// and each ring's members with their sites.

import { isInscriptionId, normalizeName, listVersions, selectVersion, filePath, siteHost } from 'ni-protocol';
import { matched, titleHas, wordsOf } from './text.js';

/** The sites a ring's answer lists as asking to join, at most; the rings' members kept for the tip, at most. */
const MAX_ASKING = 1000;
const MAX_KEPT_MEMBERS = 100_000;

/** A `before` that isn't one of the list's own: a 400. */
export class BadCursor extends Error {}

const brief = (o) => ({ id: o.id, number: o.number, height: o.height });

/**
 * @param {{ db: object, ord: object, resolver: object }} deps an index (openDb), ord (makeOrd) and makeResolver's
 */
export function makeBrowser({ db, ord, resolver }) {
  let names = null; // { tip, value }, or the reading in progress: { tip, promise }
  let rings = { tip: null, kept: new Map(), members: 0 };

  const tipHash = () => db.tip()?.hash ?? null;
  const asChild = (o) => ({ id: o.id, height: o.height, op: o.op });
  const childrenOf = (root) => db.children(root).map(asChild);
  const titleOfFile = (file) => (file && db.page(file)?.title) ?? null;
  // the title of a site's HEAD's index.html
  const titleOf = (site) => titleOfFile(db.head(site)?.file);

  /** Which names point at which site (each name's newest set), as of the indexed tip; read once a block. */
  function nameSites() {
    const tip = tipHash();
    if (names?.tip === tip) return names.value ?? names.promise;
    const promise = (async () => {
      const value = { byName: new Map(), bySite: new Map(), hashed: new Map() };
      for (const registration of db.winners()) {
        const site = db.newestChild(registration.id, 'set')?.op.site ?? null;
        if (site) {
          if (!value.bySite.has(site)) value.bySite.set(site, []);
          value.bySite.get(site).push(registration.name);
        }
        const host = await siteHost(registration.name);
        if (host?.startsWith('h--')) value.hashed.set(host, registration.name);
        value.byName.set(registration.name, site);
      }
      if (names?.promise === promise) names = { tip, value };
      return value;
    })();
    names = { tip, promise };
    return promise;
  }

  /** A site by a name pointing at it or by its root id: { root, name }. null for a name pointing nowhere, or an id
   * that isn't an inscription. */
  async function siteOf(text) {
    const t = resolver.target(text);
    if (!t) return null;
    // an inscription with children is one; anything else, ord says
    if (!db.hasAnyChild(t.root) && !(await ord.recursive(t.root))) return null;
    return { root: t.root, name: t.byName ? normalizeName(text) : null };
  }

  /** A ring as of the tip, kept until the tip moves: its newest list, and each member's site and whether that site's
   * HEAD lists the ring back. */
  async function liveRing(ring) {
    const tip = tipHash();
    if (rings.tip === tip && rings.kept.has(ring.id)) return rings.kept.get(ring.id);
    const latest = db.newestChild(ring.id, 'ring') ?? ring;
    const sites = (await nameSites()).byName;
    const listed = latest.op.members.map((member) => {
      const site = isInscriptionId(member) ? member : sites.get(member) ?? null;
      const head = site && db.head(site);
      const listing = head ? db.op(head.id).op.rings ?? [] : [];
      return { member, site, listed: listing.includes(ring.id) };
    });
    const live = { ring, latest, sites: listed };
    if (rings.tip !== tip || rings.members + listed.length > MAX_KEPT_MEMBERS) {
      rings = { tip, kept: new Map(), members: 0 };
    }
    if (!rings.kept.has(ring.id)) rings.members += listed.length;
    rings.kept.set(ring.id, live);
    return live;
  }

  const inRing = (live) => live.sites.filter((s) => s.listed && s.site);

  return {
    nameSites,
    siteOf,

    /** Whether a site's visits are counted (PROTOCOL.md, Visit counts): it has a version, or a name points at it. */
    async countable(site) {
      return Boolean(db.head(site)) || (await nameSites()).bySite.has(site);
    },

    /** A ring by id or number, and its members that are in it, in its order: { ring, live } or null. */
    async ringLive(text) {
      const ring = resolver.ringOf(text);
      if (!ring) return null;
      const live = await liveRing(ring);
      return { ring: { ...brief(ring), title: live.latest.op.title }, live: inRing(live) };
    },

    /** Which of a ring's live members `from` is: the member as listed, or a name or root of its site. */
    ringPosition(live, from) {
      const member = normalizeName(from) ?? from;
      const root = resolver.target(from)?.root ?? null;
      return live.findIndex((s) => s.member === member || (root !== null && s.site === root));
    },

    /**
     * GET /ni/api/guestbook/<name or root>: the entries the site owner's rules let through, newest first. A sign's
     * name counts when the sign is a child of that name's winning registration; otherwise it is anonymous. The counts
     * and the signs that show are kept as blocks are stored (db.js).
     * @returns {Promise<object|null>} null for no site; throws BadCursor when `before` isn't one of its signs
     */
    async guestbook(text, { limit = 100, before } = {}) {
      const site = await siteOf(text);
      if (!site) return null;
      const rules = db.newestChild(site.root, 'guestbook');
      let from = [Number.MAX_SAFE_INTEGER, 0];
      if (before !== undefined) {
        const o = isInscriptionId(before) ? db.op(before) : null;
        if (o?.kind !== 'sign' || o.op.site !== site.root) {
          throw new BadCursor('before is not a sign in this guestbook');
        }
        from = [o.height, o.pos];
      }
      const { signs, shown } = db.guestbook(site.root);
      const page = db.shownBelow(site.root, from, limit + 1);
      return {
        site: site.root,
        name: site.name,
        rules: { id: rules?.id ?? null, signers: rules?.op.signers ?? 'anyone', hide: rules?.op.hide ?? [] },
        entries: page.slice(0, limit).map((s) => ({ id: s.id, height: s.height, time: s.time ?? null, name: s.signer,
          message: s.op.message })),
        count: shown,
        hidden: signs - shown,
        more: page.length > limit,
      };
    },

    /**
     * GET /ni/api/new: new sites, versions and rings, newest first, `limit` of them older than `before` (an op's
     * id, or a height). A version belongs to its first parent's site; a ring update to the ring that is its parent.
     * @returns {Promise<{ items: object[], more: boolean }>} throws BadCursor for a `before` that is neither
     */
    async feed({ limit = 100, before } = {}) {
      let from = [Number.MAX_SAFE_INTEGER, 0];
      if (before !== undefined) {
        if (/^[0-9]+$/.test(before) && Number(before) <= 0xffffffff) {
          from = [Number(before), 0];
        } else {
          const o = isInscriptionId(before) ? db.op(before) : null;
          if (!o) throw new BadCursor('before is an item\'s id or a height');
          from = [o.height, o.pos];
        }
      }
      const sites = await nameSites();
      const items = [];
      let more = false;
      // read in one go, without awaiting, so the sync loop can't write under the open statement
      for (const o of db.feedBelow(...from)) {
        if (items.length === limit) {
          more = true;
          break;
        }
        if (o.kind === 'commit') {
          const root = o.parents[0];
          if (root === undefined) continue;
          const number = db.versionNumber(root, o);
          items.push({ kind: number === 1 ? 'site' : 'version', id: o.id, height: o.height,
            time: o.time ?? null, site: root, version: number, message: o.op.message ?? null,
            names: sites.bySite.get(root) ?? [], title: titleOfFile(filePath(o.op, o.id, '')) });
        } else {
          const isRing = (id) => {
            const p = db.op(id);
            return p?.kind === 'ring' && !p.parents.some((q) => db.op(q)?.kind === 'ring');
          };
          const update = o.parents.some((p) => db.op(p)?.kind === 'ring');
          const ring = update ? o.parents.find(isRing) : o.id;
          if (ring === undefined) continue;
          items.push({ kind: 'ring', id: o.id, height: o.height, time: o.time ?? null, ring, update,
            title: o.op.title, members: o.op.members.length });
        }
      }
      return { items, more };
    },

    /**
     * GET /ni/api/rings: the rings, newest first, with their newest title and member count, `limit` of them older
     * than `before` (a ring's id or number). Throws BadCursor for a `before` that isn't a ring.
     */
    rings({ limit = 100, before } = {}) {
      let from = [Number.MAX_SAFE_INTEGER, 0];
      if (before !== undefined) {
        const ring = resolver.ringOf(before);
        if (!ring) throw new BadCursor('before is a ring\'s id or number');
        from = [ring.height, ring.pos];
      }
      const page = db.ringsBelow(from, limit + 1);
      return {
        rings: page.slice(0, limit).map((ring) => {
          const latest = db.newestChild(ring.id, 'ring') ?? ring;
          return { ...brief(ring), title: latest.op.title, members: latest.op.members.length, updated: latest.height };
        }),
        more: page.length > limit,
      };
    },

    /**
     * GET /ni/api/ring/<id or number>: the ring's newest title, its sites, the sites asking to join (oldest request
     * first), and every member as its newest list has it. null for anything but a ring.
     */
    async ring(text) {
      const ring = resolver.ringOf(text);
      if (!ring) return null;
      const live = await liveRing(ring);
      const sites = await nameSites();
      const firstName = (site) => sites.bySite.get(site)?.[0] ?? null;
      const members = inRing(live);
      const inside = new Set(members.map((s) => s.site));
      return {
        ...brief(ring),
        title: live.latest.op.title,
        updated: live.latest.height,
        owner: (await ord.recursive(ring.id))?.address ?? null,
        update: live.latest.id === ring.id ? null : brief(live.latest),
        members: members.map((s) => ({ site: s.site, name: normalizeName(s.member) ?? firstName(s.site),
          title: titleOf(s.site) })),
        asking: db.ringSites(ring.id).filter((r) => !inside.has(r.site)).slice(0, MAX_ASKING)
          .map((r) => ({ site: r.site, name: firstName(r.site), title: titleOf(r.site), since: r.height })),
        sites: live.sites,
      };
    },

    /** GET /ni/api/site/<root>/rings: each ring the site's HEAD lists, its members, and the site's neighbors in it. */
    async siteRings(root) {
      if (!isInscriptionId(root)) return null;
      const head = db.head(root);
      if (!head) return null;
      const rings = [];
      for (const id of db.op(head.id).op.rings ?? []) {
        const ring = resolver.ringOf(id);
        if (!ring) continue;
        const live = await liveRing(ring);
        const members = inRing(live);
        const n = members.length;
        const at = members.findIndex((s) => s.site === root);
        rings.push({ id: ring.id, number: ring.number, title: live.latest.op.title, members: n, member: at >= 0,
          prev: at >= 0 ? members[(at + n - 1) % n].member : null,
          next: at >= 0 ? members[(at + 1) % n].member : null });
      }
      return { site: root, rings };
    },

    /** GET /ni/api/random?not=: a site with a version and a name, not one of `not`. null when there is none. Sites
     * are drawn until one has a version and isn't left out, so a draw reads a few sites, not all of them. */
    async random(not = []) {
      const excluded = new Set(not.map((text) => resolver.target(text)?.root).filter(Boolean));
      const candidates = [...(await nameSites()).bySite];
      while (candidates.length) {
        const i = Math.floor(Math.random() * candidates.length);
        const [site, list] = candidates[i];
        const head = !excluded.has(site) && db.head(site);
        if (head) return { site, name: list[0], names: list, version: head.versions, height: head.height };
        candidates[i] = candidates.at(-1);
        candidates.pop();
      }
      return null;
    },

    /**
     * GET /ni/api/search?q=: names that start with the words, then names that hold them elsewhere (each
     * alphabetically); sites whose HEAD's title holds the words, then those whose description and then keywords have a
     * word beginning with each of them (PROTOCOL.md, Search), each newest HEAD first; rings whose title holds the
     * words, newest first. What a page says is kept with its file, so nothing is read from ord.
     * @param {string} q already searchWords
     */
    async search(q, limit = 20) {
      const sites = await nameSites();
      const all = [...sites.byName];
      const names = [...all.filter(([n]) => n.startsWith(q)), ...all.filter(([n]) => !n.startsWith(q) && n.includes(q))]
        .slice(0, limit).map(([name, site]) => ({ name, site }));
      const words = wordsOf(q);
      const tiers = { title: [], description: [], keywords: [] };
      for (const head of db.heads()) {
        const match = matched(head, q, words);
        if (match) tiers[match].push({ head, match });
      }
      // newest HEAD first (db.heads' order); a commit that is two sites' HEAD lists them by root
      const byRoot = (list) => list.sort((a, b) => b.head.height - a.head.height || b.head.pos - a.head.pos ||
        (a.head.site < b.head.site ? -1 : a.head.site > b.head.site ? 1 : 0));
      const found = [...byRoot(tiers.title), ...byRoot(tiers.description), ...byRoot(tiers.keywords)];
      const rings = [];
      for (const ring of db.rings()) {
        if (rings.length === limit) break;
        const latest = db.newestChild(ring.id, 'ring') ?? ring;
        if (titleHas(latest.op.title, q)) {
          rings.push({ id: ring.id, number: ring.number, title: latest.op.title, members: latest.op.members.length });
        }
      }
      return {
        q,
        names,
        sites: found.slice(0, limit).map(({ head, match }) => ({ site: head.site,
          names: sites.bySite.get(head.site) ?? [], title: head.title ?? null, description: head.description ?? null,
          version: head.versions, match })),
        rings,
      };
    },

    /** The name a site host's `h--` label stands for, among the registered names. */
    async hashedHost(label) {
      return (await nameSites()).hashed.get(label) ?? null;
    },

    /**
     * Why /ni/<who>[@pin]/<path> serves nothing: { kind: 'not-a-name' | 'free' | 'no-site' | 'no-version' |
     * 'no-file' | 'unknown', … }. This index has no reveal window, so a registered name is never 'claimed' here.
     */
    async missing(who, pin) {
      let site;
      if (isInscriptionId(who)) {
        site = who;
      } else {
        const name = normalizeName(who);
        if (name === null) return { kind: 'not-a-name' };
        const s = resolver.nameState(name);
        if (!s) return { kind: 'free', name };
        if (!s.set) {
          return { kind: 'no-site', name, owner: (await ord.recursive(s.registration.id))?.address ?? null,
            height: s.registration.height };
        }
        site = s.set.op.site;
      }
      const children = childrenOf(site);
      if (!children.length && !(await ord.recursive(site))) return { kind: 'unknown' };
      if (listVersions(children).length && !selectVersion(children, pin)) return { kind: 'no-version' };
      return { kind: 'no-file' };
    },
  };
}
