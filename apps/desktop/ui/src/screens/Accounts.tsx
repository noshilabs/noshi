// ni-desktop-ui — accounts: more wallets from the same recovery words (ni-core's accounts.rs, m/86'/coin'/N'), each
// with its own coins, inscriptions, names, sites, tokens, history, agents' allowances and connected sites. The words
// back up every one; there is no key to import or export on its own. AccountSwitch is the Wallet page's menu: the one
// in use by name, the others to switch to, and Add Account. AccountsPanel is Security's list, to rename one or put it
// in use. A switch keeps the wallet as open as it was; a review left open on the old account can't be sent (review.tsx
// says so), and every list is read again for the new one.

import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { type Account, BackendError, type WalletInfo } from '../backend/types';
import { useBackend } from '../app/backend';
import { useWallet } from '../app/data';
import { Dialog } from '../ui/dialog';
import { ActionIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Badge, Button, DropdownMenu, Field, MenuItem, MenuLabel, MenuSeparator, Panel, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';

/** The longest name ni-core keeps, in characters. */
const MOST_NAME = 40;

/** "Savings (account 1)": how the window names an account wherever it says which. */
export const accountWords = (a: Pick<Account, 'index' | 'name'>) => `${a.name} (account ${a.index})`;

/** Puts an account in use, then every list again: the coins, names and history are the other account's now. */
function useSwitch() {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  return async (to: Account): Promise<WalletInfo | null> => {
    try {
      const w = await backend.switchAccount({ index: to.index });
      void qc.invalidateQueries();
      toast({ title: `On ${to.name}`, body: 'Its coins, inscriptions, names and history. Agents act on it too.', icon: 'wallet' });
      return w;
    } catch (e) {
      toast({ title: 'Not switched', body: BackendError.from(e).message, tone: 'danger' });
      return null;
    }
  };
}

/** The Wallet page's account menu: the one in use, the others, and Add Account. */
export function AccountSwitch() {
  const wallet = useWallet().data;
  const go = useSwitch();
  const [adding, setAdding] = useState(false);
  if (!wallet?.accounts) return null;
  const current = wallet.accounts.find((a) => a.current);
  return (
    <>
      <DropdownMenu
        align="end"
        label="Account"
        trigger={<Button action="wallet" aria-label={`Account: ${current ? accountWords(current) : 'Main'}`}>{current?.name ?? 'Main'}</Button>}
      >
        <MenuLabel>Accounts of these recovery words</MenuLabel>
        {wallet.accounts.map((a) => (
          <MenuItem key={a.index} hint={a.current ? 'in use' : `account ${a.index}`} disabled={a.current} onSelect={() => void go(a)}>
            {a.name}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem action="new" onSelect={() => setAdding(true)}>Add Account…</MenuItem>
      </DropdownMenu>
      <AddAccountDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

/** The next account of the words, named; it starts empty and is put in use. */
function AddAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const wallet = useWallet().data;
  const backend = useBackend();
  const go = useSwitch();
  const toast = useToast();
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a wallet with no password yet opens with the app's own key, so it asks for none
  const asks = wallet?.hasPassphrase !== false;
  const ready = !asks || passphrase.length > 0;
  const close = () => {
    setName('');
    setPassphrase('');
    setError(null);
    onClose();
  };
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      const added = await backend.addAccount({ name: name.trim() || undefined, ...(asks ? { passphrase } : {}) });
      toast({ title: `${added.name} added`, body: 'It starts empty: send it coins from another account or from anywhere.', tone: 'ok' });
      await go(added);
      close();
    } catch (err) {
      setError(BackendError.from(err).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open} onClose={close} title="Add an account" titleIcon="wallet"
      description={<p>Another wallet from the same recovery words, with its own coins, inscriptions, names and history. Your words back it up too.</p>}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!ready} loading={busy} onClick={() => void submit()}>Add Account</Button></>}
    >
      <form className="form-stack" onSubmit={(e) => void submit(e)}>
        <Field label="Name" hint="Like Savings, or Market. You can rename it later.">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={MOST_NAME} data-autofocus="" />
        </Field>
        {asks && (
          <Field label="Password" error={error} hint="It makes the new account's keys.">
            <TextInput type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </Field>
        )}
        {!asks && error && <p className="is-real">{error}</p>}
      </form>
    </Dialog>
  );
}

/** Security's list of accounts: each by name and coin address, renamed in place or put in use. */
export function AccountsPanel() {
  const wallet = useWallet().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const go = useSwitch();
  const [editing, setEditing] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  if (!wallet?.accounts) return null;
  const rename = async (a: Account) => {
    try {
      await backend.renameAccount({ index: a.index, name: newName });
      void qc.invalidateQueries();
      setEditing(null);
    } catch (e) {
      toast({ title: 'Not renamed', body: BackendError.from(e).message, tone: 'danger' });
    }
  };
  return (
    <Panel title="Accounts" icon={<ActionIcon name="wallet" />}>
      <div className="form-stack">
        <p className="hint">Wallets from the same recovery words, each with its own coins, inscriptions, names, sites and history. Agents and connected sites see only the one in use.</p>
        <ul className="address-book">
          {wallet.accounts.map((a) => (
            <li key={a.index}>
              {editing === a.index ? (
                <form className="inline-actions" onSubmit={(e) => {
                  e.preventDefault();
                  void rename(a);
                }}>
                  <TextInput size="sm" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={MOST_NAME} aria-label={`New name for ${a.name}`} autoFocus />
                  <Button size="sm" type="submit">Save</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <span className="address-book__label">
                  {a.name} <span className="hint mono">m/86&apos;/2&apos;/{a.index}&apos;</span>
                </span>
              )}
              <MonoId value={a.address} label={`Copy ${a.name}'s coin address`} className="mono-id--quiet" />
              <span className="spacer" />
              {editing !== a.index && (
                <>
                  {a.current ? <Badge size="sm">In use</Badge> : <Button size="sm" variant="ghost" onClick={() => void go(a)}>Use</Button>}
                  <Button size="sm" variant="ghost" onClick={() => {
                    setEditing(a.index);
                    setNewName(a.name);
                  }}>Rename</Button>
                </>
              )}
            </li>
          ))}
        </ul>
        <div className="inline-actions">
          <Button action="new" onClick={() => setAdding(true)}>Add Account…</Button>
        </div>
      </div>
      <AddAccountDialog open={adding} onClose={() => setAdding(false)} />
    </Panel>
  );
}
