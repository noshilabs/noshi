// ni-desktop-ui — what the window watches while it is open: coins arriving from elsewhere get a word (m11: a balance
// never grows with no explanation), and on mainnet the wallet locks itself after the idle time in Preferences (M8).
// The desktop core keeps its own lock after idle time too (main.tsx tells it about activity); this one covers the web.

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { formatAmount } from '../lib/format';
import { useToast } from '../ui/toast';
import { useBackend } from './backend';
import { qk, useSettings, useStatus, useWallet } from './data';

/** "0.05 LTC arrived": coins from elsewhere, once they are in a block. */
export function useArrivals(): void {
  const wallet = useWallet().data;
  const toast = useToast();
  const seen = useRef<{ key: string; incoming: number } | null>(null);
  const key = wallet ? `${wallet.id}:${wallet.network}` : '';
  const incoming = wallet?.balance.unconfirmed ?? 0;
  useEffect(() => {
    const before = seen.current;
    seen.current = key ? { key, incoming } : null;
    if (!before || before.key !== key || incoming >= before.incoming) return;
    toast({
      title: `${formatAmount(before.incoming - incoming)} arrived`,
      body: 'Coins sent to this wallet are in a block now, and in your balance.',
      tone: 'ok', icon: 'receive',
    });
  }, [key, incoming, toast]);
}

/** Mainnet: locks the wallet after `lockAfterMinutes` with no key, click or scroll. */
export function useIdleLock(): void {
  const status = useStatus().data;
  const settings = useSettings().data;
  const wallet = useWallet().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const minutes = settings?.lockAfterMinutes ?? 15;
  const armed = status?.network === 'mainnet' && !!wallet && !wallet.locked && wallet.hasPassphrase !== false;
  useEffect(() => {
    if (!armed) return undefined;
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    const types = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const t of types) addEventListener(t, touch, { capture: true, passive: true });
    const timer = setInterval(() => {
      if (Date.now() - last < minutes * 60_000) return;
      last = Date.now();
      void backend.lock().then(() => {
        void qc.invalidateQueries({ queryKey: qk.wallet });
        toast({ title: 'Wallet locked', body: `Nothing happened for ${minutes} minutes, and this is real money. Unlock it when you next spend.`, icon: 'lock' });
      }, () => {});
    }, 10_000);
    return () => {
      clearInterval(timer);
      for (const t of types) removeEventListener(t, touch, { capture: true });
    };
  }, [armed, minutes, backend, qc, toast]);
}
