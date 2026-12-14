// ni-desktop-ui — encrypted vault backup (PBKDF2-HMAC-SHA256 600k + AES-256-GCM, matching the noshi extension's
// v2 vault crypto parameters) and password/mnemonic client-side helpers. Nothing here ever sends secrets off-device.

import { PASSWORD_MIN } from './words';

export const VAULT_FORMAT = 'noshi-vault-v1';
export const VAULT_ITERATIONS = 600_000;

export interface EncryptedVaultFile {
  format: typeof VAULT_FORMAT;
  createdAt: string;
  network: string;
  label: string;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  ciphertext: string;
}

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b);
  return btoa(out);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(b64.trim());
  const buf = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypts a recovery phrase into a portable `.noshi-vault.json` payload using PBKDF2 (600k) + AES-256-GCM. */
export async function encryptVaultBackup(
  words: readonly string[],
  password: string,
  meta: { network: string; label: string },
): Promise<EncryptedVaultFile> {
  if (words.length < 12) throw new Error('Recovery phrase must have at least 12 words.');
  if (password.length < PASSWORD_MIN) throw new Error(`Password must be at least ${PASSWORD_MIN} characters.`);
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const key = await deriveKey(password, salt, VAULT_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify({ words: [...words] }));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  return {
    format: VAULT_FORMAT,
    createdAt: new Date().toISOString(),
    network: meta.network,
    label: meta.label,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: VAULT_ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    ciphertext: toBase64(encrypted),
  };
}

/** Decrypts a `.noshi-vault.json` payload back into its recovery words and metadata. */
export async function decryptVaultBackup(
  rawJson: string,
  password: string,
): Promise<{ words: string[]; network: string; label: string }> {
  let parsed: Partial<EncryptedVaultFile>;
  try {
    parsed = JSON.parse(rawJson) as Partial<EncryptedVaultFile>;
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (
    parsed.format !== VAULT_FORMAT
    || parsed.kdf?.name !== 'PBKDF2'
    || parsed.kdf?.hash !== 'SHA-256'
    || typeof parsed.kdf?.iterations !== 'number'
    || parsed.kdf.iterations < 100_000
    || parsed.cipher?.name !== 'AES-GCM'
    || typeof parsed.ciphertext !== 'string'
  ) {
    throw new Error('That file is not a recognized noshi encrypted backup.');
  }
  const salt = fromBase64(parsed.kdf.salt);
  const iv = fromBase64(parsed.cipher.iv);
  const ciphertext = fromBase64(parsed.ciphertext);
  const key = await deriveKey(password, salt, parsed.kdf.iterations);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch {
    throw new Error('Wrong backup password, or the backup file was damaged.');
  }
  const body = JSON.parse(new TextDecoder().decode(plainBuf)) as { words?: unknown };
  if (!Array.isArray(body.words) || !body.words.every((w) => typeof w === 'string' && w.length > 0)) {
    throw new Error('The backup did not contain valid recovery words.');
  }
  return {
    words: body.words,
    network: typeof parsed.network === 'string' ? parsed.network : 'mainnet',
    label: typeof parsed.label === 'string' ? parsed.label : 'Wallet',
  };
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  tone: 'bad' | 'warn' | 'ok';
}

/** Honest client-side password strength estimate for local vault encryption. */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length === 0) return { score: 0, label: '', tone: 'bad' };
  if (password.length < PASSWORD_MIN) return { score: 1, label: 'Too short', tone: 'bad' };
  let points = 1;
  if (password.length >= 12) points += 1;
  if (password.length >= 16) points += 1;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes >= 3) points += 1;
  if (password.trim().split(/\s+/).length >= 3 && password.length >= 14) points += 1;
  const score = Math.min(4, Math.max(1, points)) as 1 | 2 | 3 | 4;
  if (score <= 1) return { score: 1, label: 'Weak', tone: 'bad' };
  if (score === 2) return { score: 2, label: 'Fair', tone: 'warn' };
  if (score === 3) return { score: 3, label: 'Strong', tone: 'ok' };
  return { score: 4, label: 'Very strong', tone: 'ok' };
}

/** Flags tokens that cannot be valid English BIP-39 words (non-ASCII-letter or bad length). */
export function badWordTokens(words: readonly string[]): number[] {
  const bad: number[] = [];
  for (let i = 0; i < words.length; i += 1) {
    if (!/^[a-z]{3,8}$/.test(words[i]!)) bad.push(i + 1);
  }
  return bad;
}
