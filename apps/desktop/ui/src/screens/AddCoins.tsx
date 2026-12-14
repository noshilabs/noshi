// ni-desktop-ui — Add coins, and About: two small dialogs of the window. Add coins gives the coin address to send to
// (with its QR, in a box), and free play coins on the playground with one click; with no wallet yet, the way to one.
// About says what the app is, which version, and its keys.

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendError } from '../backend/types';
import { connectWebExtension } from '../backend/weblive';
import { NETWORK_LABEL } from '../lib/allowance';
import { formatAmount, paymentUri } from '../lib/format';
import { useBackend } from '../app/backend';
import { qk, useStatus, useWallet } from '../app/data';
import { href } from '../app/router';
import { Dialog } from '../ui/dialog';
import { useCopy } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { MarkIcon } from '../ui/icons/glyphs';
import { MonoId } from '../ui/ids';
import { Button, Group, Kbd } from '../ui/primitives';
import { QrCode } from '../ui/qr';
import { useToast } from '../ui/toast';

export function AddCoinsDialog({ onClose }: { onClose: () => void }) {
  const wallet = useWallet().data;
  const status = useStatus().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const { copied, copy } = useCopy();
  const [busy, setBusy] = useState(false);
  const playground = status?.network === 'playground';
  const isWebLive = (import.meta.env as Record<string, string | undefined>).VITE_WEB_LIVE === '1' && !('__TAURI_INTERNALS__' in window);
  const hasExt = typeof window !== 'undefined' && Boolean((window as unknown as { noshi?: unknown }).noshi);
  if (wallet === null) {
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
      <Dialog
        open
        onClose={onClose}
        title="Receive Litecoin"
        titleIcon="receive"
        icon={<ActionIcon name="receive" size={32} />}
        description={
          <>
            <h3>{isWebLive ? 'Connect your wallet' : 'No wallet yet'}</h3>
            <p>
              {isWebLive
                ? 'Connect the noshi Chrome extension to view your Litecoin receive address on mainnet.'
                : 'Set up your non-custodial Litecoin wallet to get a mainnet receive address.'}
            </p>
          </>
        }
        footer={
          <>
            <Button onClick={onClose}>Close</Button>
            {isWebLive ? (
              hasExt ? (
                <Button variant="primary" action="wallet" loading={busy} onClick={() => void connect()}>Connect Wallet</Button>
              ) : (
                <a className="btn btn--primary" href="https://wallet.noshi.cc" target="_blank" rel="noopener" onClick={onClose}>
                  <ActionIcon name="wallet" />Get Chrome Wallet →
                </a>
              )
            ) : (
              <a className="btn btn--primary" href={href('/start')} onClick={onClose}>
                <ActionIcon name="new" />Create Wallet…
              </a>
            )}
          </>
        }
      >
        {null}
      </Dialog>
    );
  }

  const faucet = async () => {
    setBusy(true);
    try {
      const r = await backend.faucet();
      toast({ title: 'Play coins on the way', body: `${formatAmount(r.amount)} arrive with the next block.`, tone: 'ok', icon: 'receive' });
      void qc.invalidateQueries({ queryKey: qk.wallet });
      onClose();
    } catch (e) {
      toast({ title: 'No play coins', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add Coins"
      titleIcon="receive"
      icon={<ActionIcon name="receive" size={32} />}
      description={
        <>
          <h3>{playground ? 'Free play coins' : 'Add coins'}</h3>
          <p>
            {playground
              ? 'On the playground, coins are play money: free, and worth nothing. Get some with one click, or send some to your coin address.'
              : `Send Litecoin to your coin address below. ${status?.network === 'mainnet' ? 'This is real money.' : `This is ${NETWORK_LABEL[status?.network ?? 'testnet']}: test coins only.`}`}
          </p>
        </>
      }
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {playground ? (
            <Button variant="primary" action="receive" onClick={() => void faucet()} loading={busy}>Get Play Coins</Button>
          ) : (
            <Button variant="primary" action="copy" onClick={() => wallet && copy(wallet.receiveAddress)} disabled={!wallet}>{copied ? 'Copied' : 'Copy Coin Address'}</Button>
          )}
        </>
      }
    >
      {wallet && (
        <Group label="Your coin address">
          <div className="add-coins">
            <QrCode text={paymentUri(wallet.receiveAddress)} size={132} label="Your coin address as a QR code" />
            <div className="add-coins__text">
              <MonoId value={wallet.receiveAddress} full label="Copy coin address" />
              <p className="hint">Any wallet can pay it: scan the code, or paste the address. Coins count once they are in a block, and a note says when they arrive.</p>
              <p className="hint">It's for coins only: to send someone your site, use Share.</p>
            </div>
          </div>
        </Group>
      )}
    </Dialog>
  );
}

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const status = useStatus().data;
  return (
    <Dialog
      open
      onClose={onClose}
      title="About The New Internet"
      icon={<MarkIcon size={40} />}
      description={
        <>
          <h3>The New Internet</h3>
          <p>Names and little websites that live on Litecoin: yours for good, and nobody can take them down.</p>
          <p className="hint">Version {status?.version ?? '…'}{status ? `, on ${NETWORK_LABEL[status.network]}` : ''}.</p>
        </>
      }
      footer={<Button variant="primary" onClick={onClose}>OK</Button>}
    >
      <dl className="props keys-list">
        <div className="props__row"><dt><Kbd combo="mod+k" /> or <Kbd combo="/" /></dt><dd>Find a name, a site, a page or a command</dd></div>
        <div className="props__row"><dt><Kbd combo="mod+enter" /></dt><dd>Press the default button (the bold one)</dd></div>
        <div className="props__row"><dt><Kbd combo="escape" /></dt><dd>Cancel and close</dd></div>
        <div className="props__row"><dt><Kbd combo="mod+/" /></dt><dd>Every key, in Help, Keyboard Shortcuts</dd></div>
      </dl>
    </Dialog>
  );
}
