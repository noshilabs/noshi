// ni-indexer — PROTOCOL.md's rules as queries over the stored ops. Version numbering, pins, paths and refs come from
// ni-protocol, the same code the inscribed router runs, so the gateway and the router can't disagree.
//
//   name    the first valid registration in ord's order wins
//   set     the newest `set` child of the winning registration (other sets are ignored)
//   site    the root's `commit` children in ord's order: listVersions / selectVersion, files through filePath
//   ring    a `ring` op that is not itself a ring's child; its newest `ring` child replaces title and members; a ring
//           is asked for by its id or its inscription number
//   owner   ord's current address for the inscription, read at query time and never stored

import { isInscriptionId, normalizeName, listVersions, selectVersion, filePath, resolveRef } from 'ni-protocol';

const brief = (o) => ({ id: o.id, number: o.number, height: o.height });
const asChild = (o) => ({ id: o.id, height: o.height, op: o.op });

/**
 * @param {{ db: object, ord: object }} deps an index from openDb, a client from makeOrd
 */
export function makeResolver({ db, ord }) {
  async function owner(id) {
    return (await ord.recursive(id))?.address ?? null;
  }

  /** The winning registration and its newest set, or null when the name is invalid or unregistered. */
  function nameState(text) {
    const name = normalizeName(text);
    if (name === null) return null;
    const registration = db.firstName(name);
    if (!registration) return null;
    return { name, registration, set: db.newestChild(registration.id, 'set') };
  }

  /** Ops below a root, as listVersions takes them. */
  const childrenOf = (root) => db.children(root).map(asChild);

  /** A site root's id for a name or an id; null when a name has no set. */
  function target(text) {
    if (isInscriptionId(text)) return { root: text, byName: false };
    const s = nameState(text);
    return s?.set ? { root: s.set.op.site, byName: true } : null;
  }

  // A ring is a ring op that is not an update of another ring
  function ringOp(o) {
    if (o?.kind !== 'ring') return null;
    return o.parents.some((p) => db.op(p)?.kind === 'ring') ? null : o;
  }

  return {
    nameState,
    target,

    /** A ring by its id or its inscription number (`-12` or `34`): its op, or null for anything but a ring. */
    ringOf(text) {
      if (isInscriptionId(text)) return ringOp(db.op(text));
      if (!/^-?[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text))) return null;
      return ringOp(db.ringByNumber(Number(text)));
    },

    /** GET /ni/api/name/<name> */
    async name(text) {
      const s = nameState(text);
      if (!s) return null;
      const { name, registration: r, set } = s;
      return {
        name,
        registration: { ...brief(r), owner: await owner(r.id) },
        set: set ? { ...brief(set), site: set.op.site, records: set.op.records ?? {} } : null,
      };
    },

    /**
     * GET /ni/api/site/<root>: every version, and the one a pin selects (HEAD without one).
     * @param {string} root
     * @param {{ v?: number, h?: number }} [pin]
     * @returns {Promise<object|null|{ error: string }>} null when the root has no versions
     */
    async site(root, pin = {}) {
      if (!isInscriptionId(root)) return null;
      const children = childrenOf(root);
      const versions = listVersions(children);
      if (versions.length === 0) return null;
      const v = selectVersion(children, pin);
      if (!v) return { error: 'no such version' };
      const tree = Object.fromEntries(Object.entries(v.op.tree).map(([p, ref]) => [p, resolveRef(ref, v.id)]));
      return {
        root,
        owner: await owner(root),
        versions: versions.map((x) => ({ id: x.id, number: x.number, height: x.height,
          message: x.op.message ?? null })),
        version: { id: v.id, number: v.number, height: v.height, message: v.op.message ?? null,
          parent: v.op.parent ?? null, rings: v.op.rings ?? [], tree },
      };
    },

    /** GET /ni/api/owner/<address>: the names, site roots and rings an address holds now. */
    async owner(address) {
      const info = await ord.address(address);
      if (!info) return null;
      const out = { address, names: [], sites: [], rings: [], indexed: Array.isArray(info.inscriptions) };
      for (const id of info.inscriptions ?? []) {
        const o = db.op(id);
        if (o?.kind === 'name' && db.firstName(o.name)?.id === id) out.names.push({ name: o.name, id });
        if (ringOp(o)) out.rings.push(id);
        if (db.head(id)) out.sites.push(id);
      }
      return out;
    },

    /**
     * The inscription that serves /ni/<x>[@pin]/<path>. A name's site may be a plain inscription (pinned) rather
     * than a root with versions: then only its own address, with no pin and no path, serves it.
     * @param {string} text a name or a root id
     * @param {{ v?: number, h?: number }} pin
     * @param {string} path '' or relative, as in the tree
     * @returns {{ id: string, site: string, immutable: boolean }|null} the file, its site's root (visits count
     *   there), and immutable when nothing can change what the URL serves: a root id with a version pin, or a height
     *   pin at or below the indexed tip
     */
    file(text, pin, path) {
      const t = target(text);
      if (!t) return null;
      const pinned = pin.v !== undefined || pin.h !== undefined;
      const head = db.head(t.root);
      if (!head) return !pinned && path === '' ? { id: t.root, site: t.root, immutable: false } : null;
      // HEAD is kept; a pin reads the versions
      const v = pinned ? selectVersion(childrenOf(t.root), pin) : asChild(db.op(head.id));
      const id = v && filePath(v.op, v.id, path);
      if (!id) return null;
      const tip = db.tip()?.height ?? -1;
      return { id, site: t.root,
        immutable: !t.byName && (pin.v !== undefined || (pin.h !== undefined && pin.h <= tip)) };
    },
  };
}
