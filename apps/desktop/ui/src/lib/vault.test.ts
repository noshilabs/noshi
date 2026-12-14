import { describe, expect, it } from 'vitest';
import { VAULT_FORMAT, badWordTokens, decryptVaultBackup, encryptVaultBackup, passwordStrength } from './vault';

const SAMPLE_WORDS = [
  'abandon', 'abandon', 'abandon', 'abandon', 'abandon', 'abandon',
  'abandon', 'abandon', 'abandon', 'abandon', 'abandon', 'about',
];

describe('vault encrypted backup', () => {
  it('round-trips a recovery phrase with PBKDF2-600k + AES-256-GCM', async () => {
    const file = await encryptVaultBackup(SAMPLE_WORDS, 'correct horse battery staple', {
      network: 'mainnet',
      label: 'Main',
    });
    expect(file.format).toBe(VAULT_FORMAT);
    expect(file.kdf.iterations).toBe(600_000);
    expect(JSON.stringify(file)).not.toContain('abandon');

    const restored = await decryptVaultBackup(JSON.stringify(file), 'correct horse battery staple');
    expect(restored.words).toEqual(SAMPLE_WORDS);
    expect(restored.network).toBe('mainnet');
    expect(restored.label).toBe('Main');
  });

  it('rejects wrong passwords and corrupted vault files', async () => {
    const file = await encryptVaultBackup(SAMPLE_WORDS, 'correct horse battery', {
      network: 'mainnet',
      label: 'Main',
    });
    await expect(decryptVaultBackup(JSON.stringify(file), 'wrong password')).rejects.toThrow(/Wrong backup password/i);
    await expect(decryptVaultBackup('{"format":"unknown"}', 'correct horse battery')).rejects.toThrow(/not a recognized/i);
  });

  it('scores password strength and flags malformed word tokens', () => {
    expect(passwordStrength('short').score).toBe(1);
    expect(passwordStrength('abcdefgh').label).toBe('Weak');
    expect(passwordStrength('correct horse battery staple').score).toBe(4);
    expect(badWordTokens(['abandon', 'bad123', 'ok'])).toEqual([2, 3]);
    expect(badWordTokens(SAMPLE_WORDS)).toEqual([]);
  });
});
