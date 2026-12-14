// ni-desktop-ui — the address book: recipients saved with a label, on this computer only, one book per network
// (ni-core's contacts.rs, beside the bookmarks). ToAddress is the To field of every send (LTC, an inscription, runes,
// LTC-20): type an address or pick one from the book, and save a new one with a label as you go. AddressBook is the
// Send tab's panel that lists them, to rename, remove or add one by hand. Nothing here spends: a send takes the
// address as it shows in the field, checked, and the review shows it again.

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BackendError, type Contact, type Network } from '../backend/types';
import { isAddress, shortId } from '../lib/ids';
import { useBackend } from '../app/backend';
import { qk, useContacts } from '../app/data';
import { ActionIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Button, DropdownMenu, Field, MenuItem, MenuLabel, Panel, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';

/** The longest label ni-core keeps, in characters. */
const MOST_LABEL = 64;

/** Saves, renames and removes, then the book again everywhere it shows. */
function useBook() {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const done = () => void qc.invalidateQueries({ queryKey: qk.contacts });
  const run = async <T,>(what: Promise<T>, failed: string): Promise<T | null> => {
    try {
      const value = await what;
      done();
      return value;
    } catch (e) {
      toast({ title: failed, body: BackendError.from(e).message, tone: 'danger' });
      return null;
    }
  };
  return {
    add: (label: string, address: string) => run(backend.addContact({ label, address }), 'Not saved'),
    rename: (id: string, label: string) => run(backend.updateContact({ id, label }), 'Not renamed'),
    remove: (id: string) => run(backend.removeContact({ id }), 'Not removed'),
  };
}

/** The contact an address is saved as, if it is. */
export const contactFor = (contacts: Contact[] | undefined, address: string): Contact | undefined =>
  contacts?.find((c) => c.address === address.trim());

/**
 * The To field of a send: the address typed or picked from the address book, and a Save under it for a good address
 * the book doesn't have yet. `hint` shows while the address isn't one of the book's; once it is, its label does.
 */
export function ToAddress({
  value, onChange, network, label = 'To', hint, autoFocus,
}: {
  value: string;
  onChange: (address: string) => void;
  network: Network;
  label?: string;
  hint?: string;
  autoFocus?: boolean;
}) {
  const contacts = useContacts().data;
  const book = useBook();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const address = value.trim();
  const bad = address !== '' && !isAddress(address, network);
  const known = contactFor(contacts, address);
  const canSave = address !== '' && !bad && !known;
  const save = async () => {
    if (!name.trim()) return;
    if (await book.add(name, address)) {
      setSaving(false);
      setName('');
    }
  };
  return (
    <Field
      label={label}
      error={bad ? `That is not a ${network} address.` : undefined}
      hint={known ? `${known.label}, from your address book` : hint}
      aside={
        <DropdownMenu
          align="end"
          label="Address book"
          trigger={<button type="button" className="btn btn--ghost btn--sm">Address book</button>}
        >
          <MenuLabel>{contacts?.length ? 'Send to' : 'No saved addresses yet'}</MenuLabel>
          {(contacts ?? []).map((c) => (
            <MenuItem key={c.id} hint={shortId(c.address)} onSelect={() => onChange(c.address)}>{c.label}</MenuItem>
          ))}
          {canSave && <MenuItem action="bookmark" onSelect={() => setSaving(true)}>Save this address…</MenuItem>}
        </DropdownMenu>
      }
    >
      <TextInput
        mono value={value} onChange={(e) => onChange(e.target.value)} placeholder={network === 'mainnet' ? 'ltc1…' : 'rltc1…'}
        spellCheck={false} autoCapitalize="none" autoFocus={autoFocus}
      />
      {canSave && saving && (
        <div className="inline-actions">
          <TextInput
            size="sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="A label, like a name" maxLength={MOST_LABEL}
            aria-label="Label for this address" autoFocus
            onKeyDown={(e) => {
              // its own Enter, never the send form's
              if (e.key === 'Enter') {
                e.preventDefault();
                void save();
              }
            }}
          />
          <Button size="sm" disabled={!name.trim()} onClick={() => void save()}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setSaving(false)}>Cancel</Button>
        </div>
      )}
    </Field>
  );
}

/** The Send tab's address book: every saved address, renamed or removed in place, and a new one added by hand. */
export function AddressBook({ network }: { network: Network }) {
  const contacts = useContacts();
  const book = useBook();
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState('');
  const bad = address.trim() !== '' && !isAddress(address.trim(), network);
  const ready = label.trim() !== '' && isAddress(address.trim(), network);
  const add = async () => {
    if (!ready) return;
    if (await book.add(label, address.trim())) {
      setLabel('');
      setAddress('');
    }
  };
  const list = contacts.data ?? [];
  return (
    <Panel title="Address book" icon={<ActionIcon name="bookmark" />}>
      <div className="form-stack">
        <p className="hint">Addresses you send to, with a label. Kept on this computer only, one book per network; pick one in any To field.</p>
        {list.length === 0 && !contacts.isPending && <p className="is-muted">No saved addresses yet.</p>}
        {list.length > 0 && (
          <ul className="address-book">
            {list.map((c) => (
              <li key={c.id}>
                {editing === c.id ? (
                  <form className="inline-actions" onSubmit={(e) => {
                    e.preventDefault();
                    if (!newLabel.trim()) return;
                    void book.rename(c.id, newLabel).then((r) => r && setEditing(null));
                  }}>
                    <TextInput size="sm" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} maxLength={MOST_LABEL} aria-label={`New label for ${c.label}`} autoFocus />
                    <Button size="sm" type="submit" disabled={!newLabel.trim()}>Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                  </form>
                ) : (
                  <span className="address-book__label">{c.label}</span>
                )}
                <MonoId value={c.address} label={`Copy ${c.label}'s address`} className="mono-id--quiet" />
                <span className="spacer" />
                {editing !== c.id && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => {
                      setEditing(c.id);
                      setNewLabel(c.label);
                    }}>Rename</Button>
                    <Button size="sm" variant="ghost" onClick={() => void book.remove(c.id)} aria-label={`Remove ${c.label}`}>Remove</Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <form className="form-stack" onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}>
          <Field label="Label">
            <TextInput value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Mum, the shop, my other wallet" maxLength={MOST_LABEL} />
          </Field>
          <Field label="Address" error={bad ? `That is not a ${network} address.` : undefined}>
            <TextInput mono value={address} onChange={(e) => setAddress(e.target.value)} placeholder={network === 'mainnet' ? 'ltc1…' : 'rltc1…'} spellCheck={false} autoCapitalize="none" />
          </Field>
          <div className="inline-actions">
            <Button type="submit" action="bookmark" disabled={!ready}>Save Address</Button>
          </div>
        </form>
      </div>
    </Panel>
  );
}
