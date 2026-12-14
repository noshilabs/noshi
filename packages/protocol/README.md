# protocol: NI protocol v0 as code

The spec is [docs/PROTOCOL.md](../../docs/PROTOCOL.md). `ni-protocol` is plain ES modules with no dependencies, so the
same file runs in the indexer (Node 22), the wallet and CLI, the extension, and inside inscribed pages.

```js
import { parseOp, fetchVersion, filePath } from 'ni-protocol';
```

`npm test` runs `node --test`.

## Ids, names, paths

- `ID_RE`, `isInscriptionId(s)`: `<txid>i<n>`, n a u32
- `isRef(s)`: an id, or `i<n>` (inscription n of the commit's own transaction)
- `resolveRef(ref, commitId)` → absolute id or `null` (`i3` in `<tx>i0` is `<tx>i3`)
- `normalizeName(text)` → `label.tld` (trimmed, lowercased, ASCII and punycode only, a TLD ICANN hasn't delegated) or
  `null`; `isIcannTld(tld)` reads the list ni-protocol pins (`src/icann.js`, written by `tools/icann.mjs`)
- `normalizePath(p)` → the path or `null`: relative, URL-safe characters only, no `.`/`..`/empty segments, ≤ 255 bytes
- `contentTypeFor(path)` → content type by extension, `application/octet-stream` otherwise
- `MAX_PATH_BYTES` (255), `MAX_TREE_ENTRIES` (1000)

## Ops

- `parseOp(body, contentType)` → normalized op or `null`; never throws, drops unknown fields. A `text/plain` body that
  is one name and nothing else is that name's registration (`{ p: 'ni', op: 'name', name }`); the rest is JSON, stricter than
  `JSON.parse`, so strict parsers elsewhere agree: no escaped lone surrogate or number too big for a double anywhere,
  and at most `MAX_JSON_DEPTH` (32) levels (PROTOCOL.md, Envelope)
- `nameOp(name)`, `setOp({ site, records })`, `commitOp({ tree, parent, message, rings })`, `ringOp({ title, members })`
  → op objects; throw `TypeError`/`RangeError` on bad input
- Guestbooks: `signOp({ site, name, message })` (a visitor's entry: the site's root, the signer's name, which counts
  only from a child of its registration, and plain text up to `MAX_SIGN_CHARS`, 280) and `guestbookOp({ hide,
  signers })` (the owner's rules, a child of the root: signs hidden by id or name; `anyone`, `names` or `nobody`)
- `encodeOp(op)` → `{ contentType, body }`: a name alone as `text/plain;charset=utf-8`, the other ops as canonical
  JSON (spec key order, sorted tree)

## Versions

A site's versions are the root's valid `commit` children, oldest first, numbered from 1; HEAD is the newest.

- `listVersions(children)` → `[{ id, height, number, op }]`, from `[{ id, height, op }]` in ord's order
- `selectVersion(children, { v, h })` → HEAD, version `v`, or the newest at or below height `h`
- `parsePin(text)` → `{}`, `{ v }` or `{ h }` from `@3`, `?v=3`, `@h3201515`, `?h=3201515`
- `filePath(op, commitId, path)` → the file's absolute id (`''` and `dir/` mean `index.html`)
- `fetchVersions(rootId, { base, fetch })` → every version, read from a gateway's `/r/children` and `/content`
- `fetchVersion(rootId, pin, { base, fetch, count })` → one version with few requests; `number` is `null` unless
  `count` (or a `v` pin)

## Publishing

- `planVersion({ files, head, headId, headHashes, known, message, rings })` → `{ inscriptions, op, added, changed,
  removed, reused, bytes }`. Inscription 0 is the commit, then the new files in tree order (`i1`, `i2`, …). Files with
  the same path and hash as HEAD, or a hash in `known`, are reused. Throws `nothing to publish` when the tree is HEAD's.
- `sha256Hex(bytes)` → hex digest (Web Crypto)

## Files

- `src/`: the modules above, re-exported by `src/index.js`
- `schemas/`: JSON Schema (2020-12) for each op, documentation only; the code is the reference
- `test/vectors.json`: valid and invalid ops, names, paths, pins, version selection and content encodings that every
  implementation must pass. ni-indexer runs the encodings; the Rust port, `ni-protocol` (`packages/ord/ord/crates/ni-protocol`, in the ord fork)
  (which our ord fork and ni-core use), runs all of it from this file, and a test here checks that it still does
