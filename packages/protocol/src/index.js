// NI protocol v0 (docs/PROTOCOL.md) as plain ES modules with no dependencies: the indexer, wallet, extension and
// inscribed routers all import the same rules from here.

export { ID_RE, isInscriptionId, isRef, resolveRef } from './ids.js';
export { normalizeName, siteHost, hostName } from './names.js';
export { isIcannTld } from './icann.js';
export { MAX_PATH_BYTES, MAX_TREE_ENTRIES, normalizePath, contentTypeFor } from './paths.js';
export {
  MAX_OP_BYTES, MAX_JSON_DEPTH, MAX_SIGN_CHARS, METAPROTOCOL, parseOp, nameOp, setOp, commitOp, ringOp, signOp, guestbookOp,
  encodeOp
} from './ops.js';
export { listVersions, selectVersion, parsePin, filePath, fetchVersions, fetchVersion } from './versions.js';
export { sha256Hex, planVersion } from './site.js';
