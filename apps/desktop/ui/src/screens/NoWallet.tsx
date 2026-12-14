// ni-desktop-ui — empty wallet gate for wallet-owned screens (Wallet, Names, Sites, Activity, Tokens).
// On the web (app.noshi.cc), connects the noshi Chrome wallet extension; on desktop, opens mainnet wallet setup.

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendError } from '../backend/types';
import { connectWebExtension } from '../backend/weblive';
import { qk } from '../app/data';
import { href } from '../app/router';
import { Page } from '../app/shell';
import { ActionIcon } from '../ui/icons/actions';
import { Button, Panel } from '../ui/primitives';
import { useToast } from '../ui/toast';

export function NoWallet({ title, what }: { title: string; what: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const isWebLive = (import.meta.env as Record<string, string | undefined>).VITE_WEB_LIVE === '1' && !('__TAURI_INTERNALS__' in window);
  const hasExt = typeof window !== 'undefined' && Boolean((window as unknown as { noshi?: unknown }).noshi);

  const connect = async () => {
    setBusy(true);
    try {
      await connectWebExtension();
      await qc.invalidateQueries({ queryKey: qk.wallet });
    } catch (e) {
      toast({ title: 'Could not connect wallet', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title={title} description={what}>
      <div className="nowallet">
        <Panel title={isWebLive ? 'Connect your wallet' : 'No wallet yet'} icon={<ActionIcon name="wallet" />}>
          <div className="nowallet__body">
            <ActionIcon name="wallet" size={48} />
            <div className="form-stack">
              {isWebLive ? (
                <>
                  <p>
                    <b>Connect noshi wallet.</b> Connect the noshi Chrome extension to manage your Litecoin balance,
                    inscriptions, names, Runes, and LTC-20 tokens on mainnet. Browsing needs no wallet:{' '}
                    <a href={href('/')}>the start page</a> is always open.
                  </p>
                  <div className="inline-actions">
                    {hasExt ? (
                      <Button variant="primary" action="wallet" loading={busy} onClick={() => void connect()}>
                        Connect Wallet
                      </Button>
                    ) : (
                      <a className="btn btn--primary" href="https://wallet.noshi.cc" target="_blank" rel="noopener">
                        <ActionIcon name="wallet" />Get Chrome Wallet →
                      </a>
                    )}
                    <a className="btn" href="https://noshi.cc/#download" target="_blank" rel="noopener">
                      Download Desktop App
                    </a>
                  </div>
                </>
              ) : (
                <>
                  <p>
                    <b>Set up your Litecoin wallet.</b> Create a new non-custodial wallet or restore existing recovery
                    words. Your keys stay encrypted locally on your machine. Browsing needs no wallet:{' '}
                    <a href={href('/')}>the start page</a> is always open.
                  </p>
                  <div className="inline-actions">
                    <a className="btn btn--primary" href={href('/start')}>
                      <ActionIcon name="new" />Create Wallet…
                    </a>
                    <a className="btn" href={href('/start', { mode: 'import' })}>
                      <ActionIcon name="key" />I Have Recovery Words…
                    </a>
                  </div>
                </>
              )}
            </div>
          </div>
        </Panel>
      </div>
    </Page>
  );
}
