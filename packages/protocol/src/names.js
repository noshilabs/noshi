// NI protocol v0: name normalization (PROTOCOL.md, Names). Two labels, `label.tld`, with any TLD that ICANN hasn't
// delegated, so a name never stands for a real domain; subnames are an open question, so `blog.alice.ltc` is not a v0
// name. A label is any text without spaces, as ordinals' other names are (`.sats`, `.lits`): letters of any script and
// emoji included. And the host label that gives each name its own origin.

import { isIcannTld } from './icann.js';

/** The most a name may be, in UTF-8 bytes: a DNS name's limit, so an index's keys stay small. */
export const NAME_MAX = 255;

// What String.prototype.trim() strips (WhiteSpace and LineTerminator), spelled out so that every implementation, and
// every Unicode version, strips the same characters
const SPACE = '[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
const TRIM_RE = new RegExp(`^${SPACE}+|${SPACE}+$`, 'g');
// What a name may not hold: a space of any kind, a control character (Unicode's Cc), a character that shows nothing or
// turns the text's direction, the few that mean something in an address, and markup's quotes and brackets. The
// zero-width joiner stays: emoji are made of it. The same set as ni-protocol's Rust is_barred.
const BARRED_RE = new RegExp(`${SPACE}|[\\u0000-\\u001f\\u007f-\\u009f\\u180e\\u200b\\u2060\\u202a-\\u202e\\u2066-\\u2069/\\\\@?#:%"<>\`]`, 'u');

/** `s` without leading and trailing whitespace, as trim() does today. */
export function trimSpace(s) {
  return s.replace(TRIM_RE, '');
}

/**
 * Canonical form of a name: trimmed, lowercased by Unicode's rules, `label.tld`, each label any text without a barred
 * character or a dot (`maya.ltc`, `münchen.ltc`, `😀.ltc`), at most NAME_MAX bytes, and a TLD ICANN hasn't delegated
 * (isIcannTld). Look-alikes in other scripts are names of their own, as on `.sats`. Punycode (`xn--…`) is text like
 * any other, not decoded.
 * @param {string} text
 * @returns {string|null} null for anything that is not a valid v0 name
 */
export function normalizeName(text) {
  if (typeof text !== 'string') return null;
  // a character at a time: lowercasing with context (Greek's final sigma) is where implementations part
  const name = Array.from(trimSpace(text), (c) => c.toLowerCase()).join('');
  if (new TextEncoder().encode(name).length > NAME_MAX || BARRED_RE.test(name)) return null;
  const dot = name.indexOf('.');
  if (dot <= 0) return null;
  const tld = name.slice(dot + 1);
  return tld && !tld.includes('.') && !isIcannTld(tld) ? name : null;
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const HASHED = 'h--';

// RFC 4648 base32, lowercase and without padding
function base32(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(buffer >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

/**
 * The host label of a name's own origin (PROTOCOL.md, Site hosts): `maya.ltc` is `maya-ltc`, with exactly one hyphen,
 * so it reads back one way only. A name of anything but a–z and 0–9 (a hyphen of its own, punycode, another script,
 * an emoji), or one that would pass 63 characters, is `h--` and the base32 of its SHA-256.
 * @param {string} text
 * @returns {Promise<string|null>} null for anything that isn't a name
 */
export async function siteHost(text) {
  const name = normalizeName(text);
  if (name === null) return null;
  if (/^[a-z0-9]+\.[a-z0-9]+$/.test(name) && name.length <= 63) return name.replace('.', '-');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  return HASHED + base32(new Uint8Array(digest));
}

/**
 * What a site host's label names: `maya-ltc` is `{ name: 'maya.ltc' }`, `h--…` is `{ hash }` (a name's hash, which the
 * gateway looks up). Labels are lowercase: a gateway lowercases the Host header first.
 * @param {string} label
 * @returns {{ name: string }|{ hash: string }|null} null for anything siteHost doesn't write
 */
export function hostName(label) {
  if (typeof label !== 'string') return null;
  if (label.startsWith(HASHED)) {
    const hash = label.slice(HASHED.length);
    return hash.length === 52 && /^[a-z2-7]+$/.test(hash) ? { hash } : null;
  }
  // exactly one hyphen, read as the dot; what siteHost writes for a name with no hyphen of its own
  const name = label.replace('-', '.');
  const plain = /^[a-z0-9-]+$/.test(label) && name !== label && !name.includes('-') && name.length <= 63;
  return plain && normalizeName(name) === name ? { name } : null;
}
