// Web-only dialogs for app.noshi.cc:
// 1. WebWelcomeDialog: short first-visit intro pointing to the desktop app and Chrome wallet (never shown on desktop).
// 2. GetWalletDialog: shown when a web visitor clicks "Connect wallet" without the noshi Chrome extension installed.

import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'noshi.webWelcome.dismissed.v1';

export function isWebLiveMode(): boolean {
  const env = import.meta.env as Record<string, string | undefined>;
  return env.VITE_WEB_LIVE === '1' && !('__TAURI_INTERNALS__' in window);
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function WebWelcomeDialog() {
  const [open, setOpen] = useState(() => isWebLiveMode() && !readDismissed());

  const dismiss = useCallback(() => {
    setOpen(false);
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // ignore storage errors in private browsing
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, dismiss]);

  if (!open) return null;

  return (
    <div
      className="cr-welcome__backdrop"
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
    >
      <dialog open className="cr-welcome" aria-modal="true" aria-labelledby="cr-welcome-title">
        <div className="cr-welcome__top">
          <span className="cr-welcome__badge">web preview</span>
          <button type="button" className="cr-welcome__close" onClick={dismiss} aria-label="Close">×</button>
        </div>

        <h2 id="cr-welcome-title" className="cr-welcome__title">noshi on the web</h2>
        <p className="cr-welcome__lede">
          browse live litecoin sites, names, files, runes, and ltc-20 right in your browser.
          noshi is best experienced on desktop — download the app for the full local experience, or connect the Chrome wallet to sign here.
        </p>

        <div className="cr-welcome__actions">
          <a className="cr-welcome__btn cr-welcome__btn--primary" href="https://noshi.cc/#download" target="_blank" rel="noopener">
            Download desktop app
          </a>
          <a className="cr-welcome__btn" href="https://wallet.noshi.cc" target="_blank" rel="noopener">
            Get Chrome wallet
          </a>
          <button type="button" className="cr-welcome__btn cr-welcome__btn--ghost" onClick={dismiss}>
            Continue
          </button>
        </div>
      </dialog>
    </div>
  );
}

export function GetWalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="cr-welcome__backdrop"
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <dialog open className="cr-welcome" aria-modal="true" aria-labelledby="cr-getwallet-title">
        <div className="cr-welcome__top">
          <span className="cr-welcome__badge">noshi wallet · chrome</span>
          <button type="button" className="cr-welcome__close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <h2 id="cr-getwallet-title" className="cr-welcome__title">get the chrome wallet</h2>
        <p className="cr-welcome__lede">
          browsing is free, but signing transactions, claiming names, etching runes, and trading on the web require the noshi wallet extension.
        </p>

        <div className="cr-welcome__actions">
          <a className="cr-welcome__btn cr-welcome__btn--primary" href="https://wallet.noshi.cc" target="_blank" rel="noopener">
            Get Chrome wallet →
          </a>
          <button type="button" className="cr-welcome__btn" onClick={() => location.reload()}>
            I installed it · Reload
          </button>
          <button type="button" className="cr-welcome__btn cr-welcome__btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </dialog>
    </div>
  );
}
