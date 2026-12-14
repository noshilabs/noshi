// ni-desktop-ui — extension-grade wallet security controls:
//   SecretPhrase   blur-by-default recovery words with 60s auto-hide, instant hide on window blur/visibilitychange,
//                  guarded clipboard copy (auto-clears after 30s), and optional PBKDF2+AES-GCM encrypted vault export.
//   PasswordInput  password field with show/hide toggle and optional live strength meter.

import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { encryptVaultBackup, passwordStrength } from '../lib/vault';
import { cn } from './cn';
import { Button, Callout, TextInput } from './primitives';

const AUTO_HIDE_SECONDS = 60;
const CLIPBOARD_CLEAR_SECONDS = 30;

export function SecretPhrase({
  words,
  large,
  allowExport,
  exportMeta,
  exportPassword,
}: {
  words: readonly string[];
  large?: boolean;
  allowExport?: boolean;
  exportMeta?: { network: string; label: string };
  /** If already verified (e.g. PhraseDialog), reuses that password for encrypted vault export; otherwise asks inline. */
  exportPassword?: string;
}) {
  const [shown, setShown] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_HIDE_SECONDS);
  const [copiedLeft, setCopiedLeft] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const clearTimer = useRef<number | null>(null);

  // Auto-hide on window blur or tab switch to prevent shoulder-surfing / accidental screen shares
  useEffect(() => {
    const hide = () => setShown(false);
    const onVis = () => { if (document.hidden) hide(); };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Countdown while visible
  useEffect(() => {
    if (!shown) return;
    const id = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setShown(false);
          return AUTO_HIDE_SECONDS;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [shown]);

  // Cleanup clipboard auto-clear timer on unmount
  useEffect(() => () => {
    if (clearTimer.current !== null) window.clearTimeout(clearTimer.current);
  }, []);

  const reveal = () => {
    setSecondsLeft(AUTO_HIDE_SECONDS);
    setShown(true);
  };

  const copyGuarded = () => {
    const text = words.join(' ');
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedLeft(CLIPBOARD_CLEAR_SECONDS);
      if (clearTimer.current !== null) window.clearTimeout(clearTimer.current);
      const tick = (remaining: number) => {
        if (remaining <= 0) {
          setCopiedLeft(null);
          void navigator.clipboard?.writeText('').catch(() => {});
          return;
        }
        clearTimer.current = window.setTimeout(() => {
          setCopiedLeft(remaining - 1);
          tick(remaining - 1);
        }, 1000);
      };
      tick(CLIPBOARD_CLEAR_SECONDS);
    });
  };

  const downloadVault = async () => {
    if (!exportPassword || !exportMeta) return;
    setExporting(true);
    setExportNote(null);
    try {
      const vault = await encryptVaultBackup(words, exportPassword, exportMeta);
      const blob = new Blob([JSON.stringify(vault, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const day = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `noshi-vault-${exportMeta.network}-${day}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportNote('Encrypted backup saved (PBKDF2 600k + AES-256-GCM). Keep your password to restore it.');
    } catch (e) {
      setExportNote((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="phrase-shield">
      <div className={cn('phrase-shield__box', !shown && 'is-hidden')}>
        <ol className={cn('phrase', large && 'phrase--large')} aria-hidden={!shown}>
          {words.map((w, i) => (
            <li key={i}>
              <span className="phrase__n">{i + 1}</span>
              <span className="mono">{shown ? w : '••••••'}</span>
            </li>
          ))}
        </ol>
        {!shown && (
          <div className="phrase-shield__veil">
            <Button variant="primary" action="key" onClick={reveal}>Reveal {words.length} recovery words</Button>
            <span className="hint">Make sure nobody is viewing or recording your screen.</span>
          </div>
        )}
      </div>

      {shown && (
        <div className="phrase-shield__bar">
          <span className="hint">Auto-hides in {secondsLeft}s or if you leave this window.</span>
          <div className="inline-actions">
            <Button size="sm" onClick={() => setShown(false)}>Hide</Button>
            <Button size="sm" onClick={copyGuarded}>
              {copiedLeft !== null ? `Copied (clears in ${copiedLeft}s)` : 'Copy briefly'}
            </Button>
            {allowExport && exportPassword && exportMeta && (
              <Button size="sm" loading={exporting} onClick={() => void downloadVault()}>
                Save encrypted backup…
              </Button>
            )}
          </div>
        </div>
      )}

      {copiedLeft !== null && (
        <Callout tone="warn">
          Your recovery words are on the clipboard and will clear in {copiedLeft}s. Paper is much safer than clipboard history.
        </Callout>
      )}
      {exportNote && <Callout tone="ok">{exportNote}</Callout>}
    </div>
  );
}

export function PasswordInput({
  value,
  showStrength,
  ...rest
}: Omit<ComponentProps<typeof TextInput>, 'type'> & { value: string; showStrength?: boolean }) {
  const [visible, setVisible] = useState(false);
  const strength = showStrength ? passwordStrength(value) : null;

  return (
    <div className="pw-field">
      <div className="pw-field__row">
        <TextInput {...rest} type={visible ? 'text' : 'password'} value={value} />
        <button
          type="button"
          className="pw-field__eye"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      {strength && strength.score > 0 && (
        <div className={cn('pw-strength', `is-${strength.tone}`)} aria-live="polite">
          <div className="pw-strength__bars" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className={cn(strength.score >= n && 'is-on')} />
            ))}
          </div>
          <span className="pw-strength__label">{strength.label}</span>
        </div>
      )}
    </div>
  );
}
