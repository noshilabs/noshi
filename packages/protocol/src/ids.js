// NI protocol v0: inscription ids and the same-transaction refs (`i<n>`) that commit trees may use.
//
// An ord id is `<txid>i<index>`: 64 lowercase hex chars, `i`, then the envelope's index in the reveal (a u32 in ord,
// written without leading zeros). A ref `i<n>` is inscription n of the commit's own transaction (PROTOCOL.md, commit).

export const ID_RE = /^[0-9a-f]{64}i(0|[1-9][0-9]*)$/;

const REF_RE = /^i(0|[1-9][0-9]*)$/;
const MAX_INDEX = 0xffffffff; // ord parses the index as u32, so a bigger one is not an id any gateway can serve

function indexFits(digits) {
  return digits.length <= 10 && Number(digits) <= MAX_INDEX;
}

/** True for an absolute inscription id (`<txid>i<n>`). */
export function isInscriptionId(s) {
  if (typeof s !== 'string') return false;
  const m = ID_RE.exec(s);
  return m !== null && indexFits(m[1]);
}

function isLocalRef(s) {
  if (typeof s !== 'string') return false;
  const m = REF_RE.exec(s);
  return m !== null && indexFits(m[1]);
}

/** True for an absolute id or a same-transaction ref `i<n>`: what a commit tree value may be. */
export function isRef(s) {
  return isInscriptionId(s) || isLocalRef(s);
}

/**
 * Absolute id for a tree value: `i3` in commit `<txid>i0` is `<txid>i3`; an absolute id is returned as is.
 * @param {string} ref
 * @param {string} commitId the id of the commit that holds the ref
 * @returns {string|null} null when the ref is invalid, or is local and commitId is not an id
 */
export function resolveRef(ref, commitId) {
  if (isInscriptionId(ref)) return ref;
  if (!isLocalRef(ref) || !isInscriptionId(commitId)) return null;
  return commitId.slice(0, 64) + ref;
}
