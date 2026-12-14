// ni-desktop-ui — wallet setup helper for actions like claiming a name before a wallet is connected.
// On the web (app.noshi.cc), connects the noshi Chrome extension (or opens wallet.noshi.cc);
// on desktop, opens the mainnet wallet setup assistant (#/start) with the requested name preserved.

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendError, type WalletInfo } from '../backend/types';
import { connectWebExtension } from '../backend/weblive';
import { useToast } from '../ui/toast';
import { qk, useWallet } from './data';
import { useDialogs } from './dialogs';
import { navigate } from './router';

export function useQuietSetup(): { run: () => Promise<boolean>; busy: boolean } {
  return { run: async () => false, busy: false };
}

export function useMakeItMine(): {
  make: (name: string, then: () => void) => Promise<void>;
  busy: boolean;
  quiet: boolean;
  isWebLive: boolean;
  label: string;
} {
  const dialogs = useDialogs();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const isWebLive = (import.meta.env as Record<string, string | undefined>).VITE_WEB_LIVE === '1' && !('__TAURI_INTERNALS__' in window);
  const hasExt = typeof window !== 'undefined' && Boolean((window as unknown as { noshi?: unknown }).noshi);
  const label = isWebLive ? (hasExt ? 'Connect Wallet to Claim' : 'Get Chrome Wallet →') : 'Set Up a Wallet…';

  const make = async (name: string, then: () => void) => {
    if (isWebLive) {
      if (!hasExt) {
        window.open('https://wallet.noshi.cc', '_blank', 'noopener');
        return;
      }
      setBusy(true);
      try {
        await connectWebExtension();
        await qc.invalidateQueries({ queryKey: qk.wallet });
        then();
      } catch (e) {
        toast({ title: 'Could not connect wallet', body: BackendError.from(e).message, tone: 'danger' });
      } finally {
        setBusy(false);
      }
      return;
    }
    dialogs.close();
    navigate('/start', { name });
  };
  return { make, busy, quiet: false, isWebLive, label };
}

/** What the wallet still needs: a backup (the words checked) and a password. Nothing while there is no wallet. */
export function backupNeeds(w: WalletInfo | null | undefined): { words: boolean; password: boolean; any: boolean } {
  const words = !!w && !w.backedUp;
  const password = !!w && w.hasPassphrase === false;
  return { words, password, any: words || password };
}

export const useBackupNeeds = () => backupNeeds(useWallet().data);
