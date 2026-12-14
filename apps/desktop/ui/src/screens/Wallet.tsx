// ni-desktop-ui — Wallet: the balance in a box (spendable, with the change still settling said in words, what is
// coming in, what stays with your names and sites, what is set aside), then Receive (the coin address and its QR, and
// the address where names and art come in), Send (coin control: let the wallet pick, or pick by hand), Coins and
// Inscriptions by name instead of by hash, and Security (the recovery words, the password, the lock, real money, a
// message signed). Coins with inscriptions or runes are never spent by accident. A thing left in its sale box after a
// purchase that didn't go through shows as in a sale box, never as money, wherever the wallet lists it, with Take It
// Home. Send has the address book beside it; Coins splits a coin of money into several; every inscription has its own
// Send, which moves its whole output as `ord wallet send` does and says first what else is on that output. The account
// in use is named at the top, with its menu to switch or add one (Accounts.tsx); Security lists them.

import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { type FormEvent, useCallback, useMemo, useState } from 'react';
import { BackendError, type Coin, type HeldInscription, type Network, type Operation, type TokenHeld } from '../backend/types';
import { aboutTime, formatAmount, formatBytes, formatHeight, formatLit, formatLtcAbout, parseAmount, paymentUri, plural, relativeTime } from '../lib/format';
import { byId, coinName, inscriptionName } from '../lib/holdings';
import { isAddress, shortId } from '../lib/ids';
import { PASSWORD_MIN } from '../lib/words';
import { useBackend } from '../app/backend';
import { usePlatform } from '../app/platform';
import { operationTitle } from '../lib/plan';
import { qk, useCoins, useInscriptions, useOperations, useSettings, useStatus, useTokens, useWallet } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { CONFIRM_ABOVE, CONFIRM_CHOICES, LOCK_AFTER, LOCK_CHOICES, lockWords, useReview } from '../app/review';
import { navigate, setQuery, useRoute } from '../app/router';
import { backupNeeds } from '../app/setup';
import { Page } from '../app/shell';
import { Amount, AmountInput, FeeControl, type FeeChoice, feeRateOf, useAmountField } from '../ui/amount';
import { Dialog } from '../ui/dialog';
import { useHotkey, useNarrow, useNow } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { CopyButton, MonoId } from '../ui/ids';
import { usePrefs } from '../ui/prefs';
import {
  Badge, Button, Callout, Checkbox, CheckRow, Details, DetailsButton, Field, Group, OptionList, Panel, Select, SkeletonLines,
  Textarea, TextInput,
} from '../ui/primitives';
import { QrCode } from '../ui/qr';
import { PasswordInput, SecretPhrase } from '../ui/secret';
import { DataTable } from '../ui/table';
import { TabPanel, Tabs } from '../ui/tabs';
import { useToast } from '../ui/toast';
import { AccountSwitch, AccountsPanel, accountWords } from './Accounts';
import { AddressBook, ToAddress } from './AddressBook';
import { NoWallet } from './NoWallet';
import { SearchField } from './common';

type Tab = 'activity' | 'receive' | 'send' | 'coins' | 'inscriptions' | 'tokens' | 'security';

export function Wallet() {
  const wallet = useWallet();
  const coins = useCoins().data;
  const ins = useInscriptions().data;
  const dialogs = useDialogs();
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const route = useRoute();
  // it opens on what the money did: the history first, coin control further along
  const tab = (route.query.get('tab') as Tab | null) ?? 'activity';
  const w = wallet.data;
  const needs = backupNeeds(w);
  if (w === null) return <NoWallet title="Wallet" what="Your wallet holds your names, your sites and your coins." />;

  return (
    <Page
      fill
      title="Wallet"
      description={w ? `${w.label}${w.accounts && w.accounts.length > 1 && w.account !== undefined ? `, ${accountWords({ index: w.account, name: w.accountName ?? 'Main' })}` : ''}. Its keys stay ${w.keystore === 'keychain' ? 'in the system keychain' : w.keystore === 'browser' ? 'in this browser, sealed with your password' : 'in the keystore file'}; only signed transactions leave.` : undefined}
      actions={
        <>
          {w?.receiveAddress && (
            <CopyButton value={w.receiveAddress} label={`Copy ${shortId(w.receiveAddress)}`} className="wallet-addr-pill" />
          )}
          <AccountSwitch />
          {w && !w.locked && !needs.password && w.keystore !== 'browser' && (
            <Button
              action="lock"
              title="Lock wallet now"
              onClick={async () => {
                await backend.lock();
                void qc.invalidateQueries({ queryKey: qk.wallet });
                toast({ title: 'Wallet locked', body: 'Unlock it when you next spend.', icon: 'lock' });
              }}
            >
              Lock
            </Button>
          )}
          <Button action="receive" onClick={() => setQuery({ tab: 'receive' })}>Receive</Button>
          <Button variant="primary" action="send" onClick={() => setQuery({ tab: 'send' })}>Send…</Button>
        </>
      }
    >
      <div className="wallet-top">
        {needs.any && (
          <Callout
            tone="warn"
            title="Keep this wallet"
            actions={<Button size="sm" action="key" onClick={() => dialogs.open({ kind: 'backup' })}>Back Up…</Button>}
          >
            Write down your recovery words{needs.password ? ' and pick a password' : ''} to keep your wallet safe.
          </Callout>
        )}
        <BalanceBox />
      </div>
      <Tabs<Tab>
        label="Wallet"
        value={tab}
        onChange={(t) => setQuery({ tab: t === 'activity' ? null : t, q: null })}
        className="wallet-tabs"
        items={[
          { value: 'activity', label: 'Activity' },
          { value: 'receive', label: 'Receive' },
          { value: 'send', label: 'Send' },
          { value: 'coins', label: 'Coins', count: coins?.length },
          { value: 'inscriptions', label: 'Inscriptions', count: ins?.length },
          { value: 'tokens', label: 'Tokens' },
          { value: 'security', label: 'Security', count: needs.any ? 1 : undefined, alert: true },
        ]}
      >
        <TabPanel value="activity" className="tab-fill"><History /></TabPanel>
        <TabPanel value="receive" className="tab-scroll"><Receive /></TabPanel>
        <TabPanel value="send" className="tab-scroll"><Send /></TabPanel>
        <TabPanel value="coins" className="tab-fill"><Coins /></TabPanel>
        <TabPanel value="inscriptions" className="tab-fill"><Inscriptions /></TabPanel>
        <TabPanel value="tokens" className="tab-fill"><Tokens /></TabPanel>
        <TabPanel value="security" className="tab-scroll"><Security /></TabPanel>
      </Tabs>
    </Page>
  );
}

// ---------------------------------------------------------------- the history

/** Where an operation stands, in a word or two, for the wallet's list. */
const WHERE: Record<Operation['state'], string> = {
  planned: 'Not sent', signed: 'Going out', committed: 'On its way', revealed: 'On its way', confirmed: 'In a block',
  final: 'Done', failed: 'Stopped', stuck: 'Needs you',
};

/**
 * What the wallet's money did, newest first: each spend with its amount and where it stands; one opens its receipt in
 * Activity. Coins that came in are each a coin, under Coins.
 */
function History() {
  const ops = useOperations();
  const now = useNow(30_000);
  const rows = useMemo(() => [...(ops.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [ops.data]);
  const columns = useMemo<ColumnDef<Operation>[]>(() => [
    { id: 'what', header: 'What', accessorFn: (o) => operationTitle(o), cell: ({ row }) => <span className="cell-main">{operationTitle(row.original)}</span> },
    {
      id: 'where', header: 'Where it is', accessorFn: (o) => WHERE[o.state],
      cell: ({ row }) => <span className={row.original.state === 'stuck' || row.original.state === 'failed' ? 'is-real' : 'is-muted'}>{WHERE[row.original.state]}</span>,
      meta: { width: '120px' },
    },
    {
      id: 'when', header: 'When', accessorFn: (o) => o.createdAt,
      cell: ({ row }) => <span className="is-muted">{relativeTime(row.original.createdAt, now)}</span>, meta: { width: '110px', align: 'right' },
    },
    {
      id: 'amount', header: 'Amount', accessorFn: (o) => o.money?.spent ?? 0,
      cell: ({ row }) => (row.original.money ? <span className="tabular"><Amount lit={-row.original.money.spent} sign /></span> : <span className="is-muted">–</span>),
      meta: { width: '140px', align: 'right' },
    },
  ], [now]);
  return (
    <div className="tab-table">
      <DataTable
        label="What the wallet did"
        data={rows}
        columns={columns}
        loading={ops.isPending}
        getRowId={(o) => o.id}
        onOpen={(o) => navigate(`/activity/${o.id}`)}
        empty="Nothing yet: what you claim, publish, send and buy shows here, with what it cost. Coins that come in are under Coins."
      />
    </div>
  );
}

// ---------------------------------------------------------------- the balance

/** Spendable, with the change still settling in words; then what is coming in, with your names and sites, set aside. */
function BalanceBox() {
  const w = useWallet().data;
  const status = useStatus().data;
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  if (!w) return <Panel title="Your balance" icon={<ActionIcon name="wallet" />}><SkeletonLines lines={2} /></Panel>;
  const b = w.balance;
  const settling = b.settling ?? 0;
  // a phone: the spendable amount and its settling part in a line; the rest a click away, so the tabs keep the room
  if (narrow) {
    return (
      <Panel title="Your balance" icon={<ActionIcon name="wallet" />} className="balance-box" actions={<DetailsButton open={open} onToggle={() => setOpen(!open)} />}>
        <div className="balance balance--compact">
          <div className="balance__main">
            <Amount lit={b.spendable} size="lg" />
            {settling > 0 && <p className="balance__note"><b>{formatLtcAbout(settling)} LTC of it is settling</b>: your change, spendable now.</p>}
          </div>
          {open && (
            <dl className="balance__parts">
              <div className="balance__part"><dt>Coming in</dt><dd><Amount lit={b.unconfirmed} /></dd></div>
              <div className="balance__part"><dt>With your names and sites</dt><dd><Amount lit={b.inscribed} /></dd></div>
              <div className="balance__part"><dt>Frozen</dt><dd><Amount lit={b.frozen} /></dd></div>
              {b.held ? <div className="balance__part"><dt>Held for a purchase</dt><dd><Amount lit={b.held} /></dd></div> : null}
            </dl>
          )}
        </div>
      </Panel>
    );
  }
  return (
    <Panel title="Your balance" icon={<ActionIcon name="wallet" />} className="balance-box">
      <div className="balance">
        <div className="balance__main">
          <span className="balance__label">Spendable</span>
          <Amount lit={b.spendable} size="lg" />
          {settling > 0 ? (
            <p className="balance__note">
              <b>{formatLtcAbout(settling)} LTC of it is settling:</b> change from your last spend, on its way back to you. It's
              yours to spend now, and it confirms with the next block{status ? `, in ${aboutTime(status.blockSeconds)}` : ''}.
            </p>
          ) : (
            <p className="balance__note">Ready to spend on names, sites and payments.</p>
          )}
        </div>
        <dl className="balance__parts">
          <div className="balance__part">
            <dt>Coming in</dt>
            <dd><Amount lit={b.unconfirmed} /><span className="hint">{b.unconfirmed ? 'From elsewhere: it counts once it is in a block.' : 'Nothing on its way.'}</span></dd>
          </div>
          <div className="balance__part">
            <dt>With your names and sites</dt>
            <dd><Amount lit={b.inscribed} /><span className="hint">Postage: it stays with them, and isn't spent.</span></dd>
          </div>
          <div className="balance__part">
            <dt>Frozen</dt>
            <dd><Amount lit={b.frozen} /><span className="hint">Coins you set aside, in Coins.</span></dd>
          </div>
          {b.held ? (
            <div className="balance__part">
              <dt>Held for a purchase</dt>
              <dd><Amount lit={b.held} /><span className="hint">A purchase you approved spends them. They come back if it doesn't go out within 30 minutes.</span></dd>
            </div>
          ) : null}
        </dl>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- receive

function Receive() {
  const wallet = useWallet().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const amount = useAmountField();
  if (!wallet) return <div className="tab-pad"><SkeletonLines /></div>;
  const uri = paymentUri(wallet.receiveAddress, amount.lit ?? undefined);
  return (
    <div className="wallet-boxes">
      <Panel title="Receive LTC" icon={<ActionIcon name="receive" />}>
        <div className="receive">
          <div className="receive__qr">
            <QrCode text={uri} size={176} label={`QR code for ${uri}`} />
          </div>
          <div className="receive__info form-stack">
            <Field label="Your coin address" hint="A Litecoin address. Send only LTC to it.">
              <div className="address-box">
                <span className="mono address-box__text">{wallet.receiveAddress}</span>
                <CopyButton value={wallet.receiveAddress} label="Copy coin address" className="address-box__copy" />
              </div>
            </Field>
            <Field label="Ask for an amount" aside="Optional" hint={amount.error ?? (amount.other ? `${amount.other}, in the QR code` : 'The QR code carries it, so the sender doesn’t type it.')}>
              <AmountInput field={amount} />
            </Field>
            <div className="inline-actions">
              <Button size="sm" action="reload" onClick={async () => {
                await backend.receiveAddress({ fresh: true });
                void qc.invalidateQueries({ queryKey: qk.wallet });
              }}>New Address</Button>
              <Button size="sm" action="copy" onClick={() => {
                void navigator.clipboard?.writeText(uri).then(() => toast({ title: 'Payment link copied', body: uri.length > 60 ? `${uri.slice(0, 57)}…` : uri, icon: 'copy' }));
              }}>Copy Payment Link</Button>
            </div>
            <p className="hint">It's for coins only. To send someone your site, use Share.</p>
          </div>
        </div>
      </Panel>
      {wallet.inscriptionAddress && (
        <Panel title="Receive names and art" icon={<ActionIcon name="inscribe" />}>
          <div className="form-stack">
            <p>
              Where a name, a site or any inscription comes in, kept apart from your coins so a payment never spends one by
              accident. Give it to someone who transfers a name to you.
            </p>
            <Field label="Your inscription address">
              <div className="address-box">
                <span className="mono address-box__text">{wallet.inscriptionAddress}</span>
                <CopyButton value={wallet.inscriptionAddress} label="Copy inscription address" className="address-box__copy" />
              </div>
            </Field>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- send

function Send() {
  const wallet = useWallet().data;
  const status = useStatus().data;
  const settings = useSettings().data;
  const coins = useCoins().data ?? [];
  const prefs = usePrefs();
  const backend = useBackend();
  const review = useReview();
  const amount = useAmountField();
  const [to, setTo] = useState('');
  const [all, setAll] = useState(false);
  const [fee, setFee] = useState<FeeChoice>({ preset: settings?.fees.preset ?? 'normal', custom: String(settings?.fees.customRate ?? 2) });
  const [pick, setPick] = useState<'wallet' | 'hand'>('wallet');
  const [picked, setPicked] = useState<string[]>([]);
  const network = status?.network ?? 'mainnet';
  const plain = coins.filter((c) => c.kind === 'plain' && !c.frozen && c.height !== null);
  // a coin spent since it was picked drops out of the pick
  const chosen = picked.filter((o) => plain.some((c) => c.outpoint === o));
  const byHand = pick === 'hand' && chosen.length > 0;
  const ready = isAddress(to, network) && (all || (amount.lit !== null && !amount.error)) && (pick === 'wallet' || byHand);
  const go = () => {
    if (!ready) return;
    const feeRate = status ? feeRateOf(fee, status.fees) ?? undefined : undefined;
    review({
      make: (rate) => backend.planSend({ to: to.trim(), amount: all ? 'all' : amount.lit!, ...((rate ?? feeRate) ? { feeRate: rate ?? feeRate } : {}), ...(byHand ? { coins: chosen } : {}) }),
      onConfirmed: () => {
        setTo('');
        amount.setText('');
        setAll(false);
        // the coins it spent are gone: the pick starts over
        setPicked([]);
        setPick('wallet');
      },
    });
  };
  useHotkey('mod+enter', (e) => {
    e.preventDefault();
    go();
  }, { enabled: ready });

  return (
    <div className="wallet-boxes wallet-boxes--two">
      <Panel title="Send LTC" icon={<ActionIcon name="send" />}>
        <form className="send form-stack" onSubmit={(e) => {
          e.preventDefault();
          go();
        }}>
          {network === 'mainnet' && (
            <Callout tone="danger" title="Real money">A payment can't be taken back. Check the address with the person you pay.</Callout>
          )}
          <ToAddress value={to} onChange={setTo} network={network} autoFocus />
          <Field
            label="Amount"
            error={!all ? amount.error : undefined}
            hint={all ? 'Everything spendable: the fee comes out of the amount.' : amount.other ?? (wallet ? `${formatLit(wallet.balance.spendable)} litoshis spendable` : undefined)}
          >
            {all ? (
              <div className="input input--disabled"><span className="mono">Everything spendable</span><span className="spacer" /><button type="button" className="btn btn--ghost btn--sm" onClick={() => setAll(false)}>Enter an amount</button></div>
            ) : (
              <AmountInput field={amount} onMax={() => setAll(true)} />
            )}
          </Field>
          <Details defaultOpen={prefs.advanced} aside="speed, which coins">
            {status && (
              <Field label="Speed">
                <FeeControl value={fee} onChange={setFee} estimates={status.fees} blockSeconds={status.blockSeconds} />
              </Field>
            )}
            <div className="field">
              <span className="field__label">Pay with</span>
              <OptionList<'wallet' | 'hand'>
                label="Pay with"
                value={pick}
                onChange={setPick}
                options={[
                  { value: 'wallet', title: 'Let the wallet pick', note: 'Frozen coins, and coins with inscriptions or runes, are left alone.' },
                  { value: 'hand', title: 'I’ll pick the coins', note: chosen.length ? `You picked ${plural(chosen.length, 'coin')}: ${formatAmount(plain.filter((c) => chosen.includes(c.outpoint)).reduce((n, c) => n + c.value, 0))}` : 'Choose them below.' },
                ]}
              />
            </div>
            {pick === 'hand' && (
              <ul className="coin-pick">
                {plain.map((c) => (
                  <li key={c.outpoint}>
                    <Checkbox label={`Use ${c.label ?? 'LTC'}, ${formatAmount(c.value)}`} checked={chosen.includes(c.outpoint)} onCheckedChange={(v) => setPicked(v ? [...chosen, c.outpoint] : chosen.filter((x) => x !== c.outpoint))} />
                    <span>{c.label ?? 'LTC'}</span>
                    <span className="mono is-muted coin-pick__id">{c.outpoint.slice(0, 8)}…</span>
                    <span className="spacer" />
                    <Amount lit={c.value} />
                  </li>
                ))}
                {plain.length === 0 && <li className="is-muted">No coins to pick yet: they show once they're in a block.</li>}
              </ul>
            )}
          </Details>
          <div className="inline-actions">
            <Button type="submit" variant="primary" action="send" disabled={!ready} kbd="mod+enter">Review…</Button>
            <span className="hint">The review shows the exact fee before anything is signed.</span>
          </div>
        </form>
      </Panel>
      <AddressBook network={network} />
    </div>
  );
}

// ---------------------------------------------------------------- sale boxes

/** Take It Home: a thing waiting in its sale box back to the inscription address, by the wallet's key alone, on the
 *  review sheet. By its coin, which a rune lot has and an id doesn't. */
export function useTakeHome(): (coin: Coin, label: string) => void {
  const backend = useBackend();
  const review = useReview();
  return useCallback((coin: Coin, label: string) => review({
    make: (feeRate) => backend.planMarketHome({ thing: coin.outpoint, label, ...(feeRate ? { feeRate } : {}) }),
    verb: 'Take It Home',
    done: 'On its way home',
  }), [backend, review]);
}

/**
 * What waits in a sale box after a purchase that didn't go through (Coin.boxed, ni-core's D1): still the person's and
 * still for sale at the same price, never money. Shown above the lists that hold it (`runes`: only boxes holding
 * runes, for the token lists), each with Take It Home.
 */
export function SaleBoxes({ runes }: { runes?: boolean }) {
  const coins = useCoins().data;
  const ins = useInscriptions().data;
  const takeHome = useTakeHome();
  const held = useMemo(() => byId(ins), [ins]);
  const boxed = (coins ?? []).filter((c) => c.boxed && (!runes || c.kind === 'rune'));
  if (boxed.length === 0) return null;
  const one = boxed.length === 1;
  return (
    <Callout tone="info" title="In a sale box">
      <p>
        After a purchase that didn't go through, {one ? 'this waits in its sale box' : 'these wait in their sale boxes'}:
        your key's with the Market's. {one ? 'It is' : 'They are'} still yours, and still for sale at the same price.
        Take {one ? 'it' : 'one'} home to end the sale, for a small network fee out of its own coin.
      </p>
      <ul className="sale-boxes">
        {boxed.map((c) => (
          <li key={c.outpoint}>
            <span className="sale-boxes__name">{coinName(c, held)}</span>
            <Button size="sm" action="recover" onClick={() => takeHome(c, coinName(c, held))} aria-label={`Take ${coinName(c, held)} home`}>Take It Home</Button>
          </li>
        ))}
      </ul>
    </Callout>
  );
}

// ---------------------------------------------------------------- coins

function Coins() {
  const coins = useCoins();
  const wallet = useWallet().data;
  const ins = useInscriptions().data;
  const status = useStatus().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const route = useRoute();
  const [q, setQ] = useState(route.query.get('q') ?? '');
  const [editing, setEditing] = useState<string | null>(null);
  const [splitting, setSplitting] = useState(false);
  const narrow = useNarrow();
  const held = useMemo(() => byId(ins), [ins]);
  const update = useCallback(async (outpoint: string, patch: { frozen?: boolean; label?: string | null }) => {
    try {
      await backend.updateCoin({ outpoint, ...patch });
      void qc.invalidateQueries({ queryKey: qk.coins });
      void qc.invalidateQueries({ queryKey: qk.wallet });
    } catch (e) {
      toast({ title: 'Not changed', body: BackendError.from(e).message, tone: 'danger' });
    }
  }, [backend, qc, toast]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (coins.data ?? []).filter((c) => !t || c.outpoint.includes(t) || coinName(c, held).toLowerCase().includes(t) || (c.label ?? '').toLowerCase().includes(t));
  }, [coins.data, q, held]);

  const columns = useMemo<ColumnDef<Coin>[]>(() => [
    {
      id: 'what', header: 'Coin', accessorFn: (c) => coinName(c, held),
      cell: ({ row }) => {
        const c = row.original;
        return (
          <span className="cell-icon" title={c.outpoint}>
            <ActionIcon name={c.kind === 'plain' ? (c.frozen ? 'freeze' : 'wallet') : c.inscriptions.some((i) => held.get(i)?.role === 'name') ? 'names' : 'sites'} />
            <span className="cell-stack">
              <span className="cell-main">{coinName(c, held)}</span>
              {/* a phone has no Value column: the amount goes under the name */}
              {narrow
                ? <span className="cell-sub"><Amount lit={c.value} /></span>
                : <span className="cell-sub mono">{c.outpoint.slice(0, 10)}…:{c.outpoint.split(':')[1]}</span>}
            </span>
          </span>
        );
      },
    },
    { id: 'value', header: 'Value', accessorFn: (c) => c.value, cell: ({ row }) => <Amount lit={row.original.value} />, meta: { width: '150px', align: 'right', wide: true } },
    {
      id: 'conf', header: 'In a block', accessorFn: (c) => (c.height === null ? -1 : (status?.height ?? 0) - c.height + 1),
      cell: ({ row }) => {
        const c = row.original;
        if (c.height !== null) return <span className="is-muted tabular">{plural((status?.height ?? 0) - c.height + 1, 'block')} ago</span>;
        // not in a block yet: coins from elsewhere come in at your addresses; your own change settles at its own
        const received = c.address === wallet?.receiveAddress || c.address === wallet?.inscriptionAddress;
        return <Badge tone="pending" dot live>{received ? 'Coming in' : 'Settling'}</Badge>;
      },
      meta: { width: '140px', align: 'right', wide: true },
    },
    {
      id: 'label', header: 'Your note', accessorFn: (c) => c.label ?? '',
      cell: ({ row }) => {
        const c = row.original;
        if (editing === c.outpoint) {
          return (
            <form onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const v = new FormData(e.currentTarget).get('label');
              setEditing(null);
              void update(c.outpoint, { label: typeof v === 'string' ? v : null });
            }}>
              <TextInput size="sm" name="label" defaultValue={c.label ?? ''} autoFocus aria-label="Note" onClick={(e) => e.stopPropagation()} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
            </form>
          );
        }
        return (
          <button type="button" className="label-edit" onClick={(e) => {
            e.stopPropagation();
            setEditing(c.outpoint);
          }}>{c.label ?? <span className="label-edit__empty">Add a note</span>}</button>
        );
      },
      meta: { wide: true },
    },
    {
      id: 'spend', header: 'Spending', enableSorting: false,
      cell: ({ row }) => {
        const c = row.original;
        // never money, whatever it holds; Take It Home is in the box above the table, which a row has no room for
        if (c.boxed) return <span className="is-muted" title="Still yours and still for sale, after a purchase that didn't go through">In a sale box</span>;
        if (c.kind !== 'plain') return <span className="is-muted" title="Only spent as a parent, or picked by hand">Protected</span>;
        if (c.held) return <span className="is-muted" title="A purchase you approved spends it">Held for a purchase</span>;
        return c.frozen ? (
          <span className="freeze">
            <Badge tone="outline"><ActionIcon name="freeze" />Frozen</Badge>
            <Button size="sm" onClick={(e) => {
              e.stopPropagation();
              void update(c.outpoint, { frozen: false });
            }} aria-label={`Unfreeze ${coinName(c, held)}, ${formatAmount(c.value)}`}>Unfreeze</Button>
          </span>
        ) : (
          <span className="freeze">
            <span className="is-muted">Spendable</span>
            <Button size="sm" action="freeze" onClick={(e) => {
              e.stopPropagation();
              void update(c.outpoint, { frozen: true });
            }} aria-label={`Freeze ${coinName(c, held)}, ${formatAmount(c.value)}`}>Freeze</Button>
          </span>
        );
      },
      meta: { width: narrow ? '170px' : '220px' },
    },
  ], [editing, held, narrow, status?.height, update, wallet?.receiveAddress, wallet?.inscriptionAddress]);

  return (
    <div className="tab-table">
      <div className="tab-toolbar">
        <SearchField value={q} onChange={setQ} placeholder="Filter coins" label="Filter coins" />
        <Button size="sm" action="freeze" onClick={() => setSplitting(true)} disabled={!wallet}>Split a Coin…</Button>
        <span className="hint">Freeze a coin to set it aside: no spend takes it. Coins with names, sites or runes are protected.</span>
      </div>
      <SaleBoxNote />
      <DataTable label="Coins" virtual data={rows} columns={columns} loading={coins.isPending} getRowId={(c) => c.outpoint} />
      {splitting && <SplitDialog coins={coins.data ?? []} onClose={() => setSplitting(false)} />}
    </div>
  );
}

/** The most coins one split makes, as ni-core's MOST_SPLIT. */
const MOST_SPLIT = 100;

/**
 * Split a Coin: one coin of money into several of the wallet's own, as the extension's split does: equal coins, or
 * one per amount with the rest back as change. Only a spendable coin is offered (never one with inscriptions or runes,
 * a frozen one or one held for a purchase); only the network fee leaves the wallet. Useful before several spends at
 * once, or to keep a coin the size a Market purchase wants in front.
 */
function SplitDialog({ coins, onClose }: { coins: Coin[]; onClose: () => void }) {
  const backend = useBackend();
  const review = useReview();
  const prefs = usePrefs();
  const plain = useMemo(() => coins.filter((c) => c.kind === 'plain' && !c.frozen && !c.held && !c.boxed && c.height !== null).sort((a, b) => b.value - a.value), [coins]);
  const [coin, setCoin] = useState(plain[0]?.outpoint ?? '');
  const [how, setHow] = useState<'even' | 'amounts'>('even');
  const [into, setInto] = useState('2');
  const [amounts, setAmounts] = useState('');
  const picked = plain.find((c) => c.outpoint === coin) ?? null;
  const n = Number(into);
  const intoBad = how === 'even' && into.trim() !== '' && (!Number.isInteger(n) || n < 2 || n > MOST_SPLIT) ? `2 to ${MOST_SPLIT} coins` : undefined;
  // amounts in the unit the window shows, separated by commas or spaces
  const parsed = useMemo(() => {
    const parts = amounts.split(/[\s,]+/).filter(Boolean);
    try {
      return { lits: parts.map((p) => parseAmount(p, prefs.unit)), error: null as string | null };
    } catch (e) {
      return { lits: [] as number[], error: (e as Error).message };
    }
  }, [amounts, prefs.unit]);
  const sum = parsed.lits.reduce((t, v) => t + v, 0);
  const amountsBad = how === 'amounts' ? parsed.error ?? (parsed.lits.length > MOST_SPLIT ? `${MOST_SPLIT} coins at most` : picked && sum >= picked.value ? `More than the coin holds (${formatAmount(picked.value)})` : undefined) : undefined;
  const ready = !!picked && (how === 'even' ? !intoBad && into.trim() !== '' : parsed.lits.length > 0 && !amountsBad);
  const go = () => {
    if (!ready || !picked) return;
    onClose();
    review({
      make: (feeRate) => backend.planSplit({ coin: picked.outpoint, ...(how === 'even' ? { into: n } : { amounts: parsed.lits }), ...(feeRate ? { feeRate } : {}) }),
      verb: 'Split',
    });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Split a coin"
      titleIcon="freeze"
      description="One coin of money into several, all at your coin address. Only the network fee leaves the wallet."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="freeze" disabled={!ready} onClick={go}>Review…</Button>
        </>
      }
    >
      <form className="form-stack" onSubmit={(e) => {
        e.preventDefault();
        go();
      }}>
        {plain.length === 0 ? (
          <Callout tone="warn" title="No coin to split">Only a spendable coin in a block splits: not one with inscriptions or runes, nor a frozen one.</Callout>
        ) : (
          <>
            <Field label="Coin" hint="Coins with inscriptions or runes are never split.">
              <Select value={coin} onChange={(e) => setCoin(e.target.value)} options={plain.map((c) => ({ value: c.outpoint, label: `${c.label ?? 'LTC'}, ${formatAmount(c.value)} (${c.outpoint.slice(0, 8)}…:${c.outpoint.split(':')[1]})` }))} data-autofocus="" />
            </Field>
            <OptionList<'even' | 'amounts'>
              label="Split it into"
              value={how}
              onChange={setHow}
              options={[
                { value: 'even', title: 'Equal coins', note: 'The fee comes out of the coin; what is left over after an even split goes to the fee too.' },
                { value: 'amounts', title: 'Amounts I choose', note: 'A coin for each amount; the rest comes back as change.' },
              ]}
            />
            {how === 'even' ? (
              <Field label="How many coins" error={intoBad} hint={picked && !intoBad && into.trim() ? `About ${formatAmount(Math.floor(picked.value / n))} each, before the fee` : undefined}>
                <TextInput mono inputMode="numeric" value={into} onChange={(e) => setInto(e.target.value.trim())} />
              </Field>
            ) : (
              <Field label={`Amounts, in ${prefs.unit === 'ltc' ? 'LTC' : 'litoshis'}`} error={amountsBad} hint={parsed.lits.length ? `${plural(parsed.lits.length, 'coin')}, ${formatAmount(sum)} in all` : 'Separated by commas, like 0.01, 0.02'}>
                <TextInput mono value={amounts} onChange={(e) => setAmounts(e.target.value)} placeholder={prefs.unit === 'ltc' ? '0.01, 0.01, 0.02' : '100000, 200000'} />
              </Field>
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- inscriptions

const ROLE: Record<HeldInscription['role'], string> = {
  name: 'Name', site: 'Site', version: 'Version', file: 'File', ring: 'Webring', other: 'Inscription',
};

const ROLE_ICON: Record<HeldInscription['role'], 'names' | 'sites' | 'publish' | 'source' | 'webring' | 'inscribe'> = {
  name: 'names', site: 'sites', version: 'publish', file: 'source', ring: 'webring', other: 'inscribe',
};

/** The sale boxes above a tab's list, when there are any. */
function SaleBoxNote({ runes }: { runes?: boolean }) {
  const coins = useCoins().data;
  if (!coins?.some((c) => c.boxed && (!runes || c.kind === 'rune'))) return null;
  return <div className="tab-note"><SaleBoxes runes={runes} /></div>;
}

function Inscriptions() {
  const ins = useInscriptions();
  const coins = useCoins().data;
  const route = useRoute();
  const [q, setQ] = useState(route.query.get('q') ?? '');
  const [sending, setSending] = useState<HeldInscription | null>(null);
  const now = useNow(30_000);
  const all = useMemo(() => ins.data ?? [], [ins.data]);
  // what waits in a sale box, by its coin: still the person's, and said so
  const boxed = useMemo(() => new Set((coins ?? []).filter((c) => c.boxed).map((c) => c.outpoint)), [coins]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.filter((i) => {
      if (!t) return true;
      const n = inscriptionName(i, all);
      return n.name.toLowerCase().includes(t) || (n.part ?? '').toLowerCase().includes(t) || i.id.startsWith(t) || i.role.includes(t) || String(i.number) === t;
    });
  }, [all, q]);
  const columns = useMemo<ColumnDef<HeldInscription>[]>(() => [
    {
      id: 'name', header: 'Inscription', accessorFn: (i) => inscriptionName(i, all).name,
      cell: ({ row }) => {
        const n = inscriptionName(row.original, all);
        return (
          <span className="cell-icon" title={`#${row.original.number} · ${row.original.id}`}>
            <ActionIcon name={ROLE_ICON[row.original.role]} />
            <span className="cell-stack">
              <span className={row.original.role === 'file' ? 'cell-main mono' : 'cell-main'}>{n.name}</span>
              {boxed.has(row.original.outpoint) ? <span className="cell-sub">In a sale box{n.part ? `, ${n.part}` : ''}</span>
                : n.part && <span className="cell-sub">{n.part}</span>}
            </span>
          </span>
        );
      },
    },
    { id: 'role', header: 'What', accessorFn: (i) => ROLE[i.role], meta: { width: '110px', muted: true } },
    { id: 'size', header: 'Size', accessorFn: (i) => i.bytes, cell: ({ row }) => formatBytes(row.original.bytes), meta: { width: '90px', align: 'right', wide: true } },
    {
      id: 'block', header: 'Block', accessorFn: (i) => i.height ?? 0,
      cell: ({ row }) => <span className="is-muted tabular" title={relativeTime(row.original.createdAt, now)}>{row.original.height ? formatHeight(row.original.height) : 'Not yet'}</span>,
      meta: { width: '100px', align: 'right', wide: true },
    },
    {
      id: 'id', header: 'Id', enableSorting: false,
      cell: ({ row }) => <MonoId value={row.original.id} label={`Copy the id of ${inscriptionName(row.original, all).name}`} className="mono-id--quiet" />,
      meta: { width: '170px', wide: true },
    },
    {
      id: 'send', header: '', enableSorting: false,
      // one in a sale box goes home first (Take It Home, above), never straight to someone else
      cell: ({ row }) => (boxed.has(row.original.outpoint) ? null : (
        <Button size="sm" variant="ghost" action="send" onClick={(e) => {
          e.stopPropagation();
          setSending(row.original);
        }} aria-label={`Send ${inscriptionName(row.original, all).name}`}>Send</Button>
      )),
      meta: { width: '90px', align: 'right' },
    },
  ], [all, boxed, now]);
  return (
    <div className="tab-table">
      <div className="tab-toolbar">
        <SearchField value={q} onChange={setQ} placeholder="Filter by name, file or number" label="Filter inscriptions" />
        <span className="hint">Your names, your sites' versions and their files, and anything else you inscribed.</span>
      </div>
      <SaleBoxNote />
      <DataTable label="Inscriptions" virtual data={rows} columns={columns} loading={ins.isPending} getRowId={(i) => i.id} dense />
      {sending && <InscriptionSendDialog inscription={sending} all={all} coin={coins?.find((c) => c.outpoint === sending.outpoint) ?? null} onClose={() => setSending(null)} />}
    </div>
  );
}

/**
 * Send an inscription: to an address, with its whole output, as `ord wallet send` sends one (and the extension's
 * ordinals send): no sat of it is cut away, and the fee comes from money, never from another inscription's or a rune's
 * coin. What else is on the same output goes with it, so the dialog names it first and asks the person to say so; the
 * core refuses the plan otherwise. A name moves as a name transfer, which the review says.
 */
function InscriptionSendDialog({ inscription, all, coin, onClose }: { inscription: HeldInscription; all: HeldInscription[]; coin: Coin | null; onClose: () => void }) {
  const backend = useBackend();
  const review = useReview();
  const status = useStatus().data;
  const network: Network = status?.network ?? 'mainnet';
  const [to, setTo] = useState('');
  const [together, setTogether] = useState(false);
  const name = inscriptionName(inscription, all).name;
  const others = (coin?.inscriptions ?? []).filter((i) => i !== inscription.id);
  const runes = coin?.runes ?? [];
  const more = others.length > 0 || runes.length > 0;
  const ready = isAddress(to.trim(), network) && (!more || together);
  const go = () => {
    if (!ready) return;
    onClose();
    review({
      make: (feeRate) => backend.planInscriptionSend({ id: inscription.id, to: to.trim(), ...(more ? { withOthers: true } : {}), ...(feeRate ? { feeRate } : {}) }),
      verb: 'Send',
    });
  };
  const known = byId(all);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Send ${name}`}
      titleIcon="send"
      description="It goes with its whole output to the address you give. Whoever holds it then owns it: this can't be undone."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="send" disabled={!ready} onClick={go}>Review…</Button>
        </>
      }
    >
      <form className="form-stack" onSubmit={(e) => {
        e.preventDefault();
        go();
      }}>
        {network === 'mainnet' && (
          <Callout tone="danger" title="Real money">An inscription sent can't be taken back. Check the address with the person you send it to.</Callout>
        )}
        <ToAddress value={to} onChange={setTo} network={network} hint="A Taproot address (ltc1p…) is what ordinals wallets use for inscriptions." autoFocus />
        {inscription.role === 'name' && (
          <Callout tone="warn">This is a name's registration: sending it gives the name away, records and all, until its new owner sets new ones.</Callout>
        )}
        {more && (
          <Callout tone="warn" title="Its output holds more">
            <p>
              Sending it sends {[
                ...(others.length ? [`${plural(others.length, 'other inscription')} (${others.map((i) => (known.get(i) ? inscriptionName(known.get(i)!, all).name : shortId(i))).join(', ')})`] : []),
                ...(runes.length ? [`runes (${runes.map((r) => `${r.amount} ${r.name}`).join(', ')})`] : []),
              ].join(' and ')} too: they share its output, and an output moves whole.
            </p>
            <CheckRow checked={together} onCheckedChange={setTogether} label="Send them all together" />
          </Callout>
        )}
        {coin && coin.value > 20_000 && (
          <p className="hint">Its output holds {formatAmount(coin.value)}, more than postage: all of it goes with the inscription.</p>
        )}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- security

function Security() {
  const wallet = useWallet().data;
  const settings = useSettings().data;
  const status = useStatus().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const dialogs = useDialogs();
  const [reveal, setReveal] = useState(false);
  const [remember, setRemember] = useState(false);
  const [changing, setChanging] = useState(false);
  if (!wallet) return <div className="tab-pad"><SkeletonLines /></div>;
  const needs = backupNeeds(wallet);
  const save = async (patch: Parameters<typeof backend.updateSettings>[0], note: string) => {
    try {
      qc.setQueryData(qk.settings, await backend.updateSettings(patch));
      toast({ title: note, tone: 'ok' });
    } catch (e) {
      toast({ title: 'Not saved', body: BackendError.from(e).message, tone: 'danger' });
    }
  };
  return (
    <div className="wallet-boxes wallet-boxes--two">
      <Panel title="Recovery words" icon={<ActionIcon name="key" />}>
        <div className="form-stack">
          {wallet.backedUp ? (
            <Callout tone="ok" title="Backed up">You checked your 12 words. Show them again to make another copy.</Callout>
          ) : (
            <Callout tone="warn" title="Not backed up yet">Without your words, a lost computer means lost names and coins. Mainnet waits until they're checked.</Callout>
          )}
          <p className="hint">The 12 words are the master key (BIP-86 Taproot, m/86&apos;/2&apos;/N&apos; — compatible with the noshi browser extension). Write them on paper or save an encrypted backup file; never paste them into a website or chat.</p>
          <div className="inline-actions">
            {needs.words
              ? <Button variant="primary" action="key" onClick={() => dialogs.open({ kind: 'backup' })}>Back Up Now…</Button>
              : <Button action="key" onClick={() => setReveal(true)}>Show the Words…</Button>}
          </div>
        </div>
      </Panel>
      <Panel title="Password" icon={<ActionIcon name="lock" />}>
        <div className="form-stack">
          {needs.password ? (
            <Callout tone="warn" title="No password yet">The wallet was made for you, with no password. Pick one: Lock, and mainnet, wait for it.</Callout>
          ) : (
            <p>It unlocks the wallet to spend, and shows the recovery words. It stays on this computer.</p>
          )}
          <div className="inline-actions">
            {needs.password
              ? <Button action="lock" onClick={() => dialogs.open({ kind: 'backup' })}>Pick a Password…</Button>
              : <Button action="lock" onClick={() => setChanging(true)}>Change Password…</Button>}
          </div>
        </div>
      </Panel>
      <Panel title="Lock" icon={<ActionIcon name={wallet.locked ? 'lock' : 'unlock'} />}>
        <div className="form-stack">
          <p>{wallet.locked ? 'Locked: it shows balances and names, and spends nothing until you unlock it.' : 'Unlocked: spends still wait for your click in a review.'}</p>
          <Field label="Lock by itself after" hint="Time with no click, key or scroll in the window. Also in Preferences, Security.">
            <Select
              value={String(settings?.lockAfterMinutes ?? LOCK_AFTER)}
              onChange={(e) => void save({ lockAfterMinutes: Number(e.target.value) }, 'Lock time saved')}
              options={LOCK_CHOICES.map((m) => ({ value: String(m), label: lockWords(m) }))}
            />
          </Field>
          {settings?.rememberPassphrase !== undefined && (
            <CheckRow
              control="switch"
              checked={settings.rememberPassphrase}
              onCheckedChange={(on) => {
                if (on) return setRemember(true);
                void backend.updateSettings({ rememberPassphrase: false }).then(() => {
                  void qc.invalidateQueries({ queryKey: qk.settings });
                  toast({ title: 'Password forgotten', body: 'The system keychain no longer has it.' });
                });
              }}
              label="Remember on this computer"
              hint="The password goes in the system keychain: the app unlocks when it starts, and noshi mcp can confirm by your agents' allowances. The lock after idle time still applies."
            />
          )}
          <div className="inline-actions">
            <Button action="lock" disabled={wallet.locked || needs.password} onClick={async () => {
              await backend.lock();
              void qc.invalidateQueries({ queryKey: qk.wallet });
              toast({ title: 'Wallet locked', body: 'Unlock it when you next spend.', icon: 'lock' });
            }}>Lock Now</Button>
          </div>
        </div>
      </Panel>
      <Panel title="Real money" icon={<ActionIcon name="network" />}>
        <div className="form-stack">
          <p>On mainnet every review says real money and what it is worth in dollars. Over this amount it also asks for your password again.</p>
          <Field label="Ask for the password for a mainnet spend over">
            <Select
              value={String(settings?.confirmAbove ?? CONFIRM_ABOVE)}
              onChange={(e) => void save({ confirmAbove: Number(e.target.value) }, 'Saved')}
              options={CONFIRM_CHOICES.map((v) => ({ value: String(v), label: v === 0 ? 'Every spend' : formatAmount(v) }))}
            />
          </Field>
          {status?.network === 'mainnet' && <Badge tone="failed">You're on mainnet now</Badge>}
        </div>
      </Panel>
      <Panel title="Connected sites" icon={<ActionIcon name="network" />}>
        <div className="form-stack">
          <p>Sites you let see this account. They see its addresses, balance and names; every payment and sale still asks you first. Disconnect one and it has to ask again.</p>
          {(settings?.apps ?? []).length === 0 ? <p className="hint">No site is connected.</p> : (
            <ul className="connected-sites">
              {(settings?.apps ?? []).map((app) => (
                <li key={app}>
                  <span>{app.replace(/^https?:\/\//, '')}</span>
                  <Button onClick={async () => {
                    await backend.appAllow({ app, allow: false });
                    void qc.invalidateQueries({ queryKey: qk.settings });
                    toast({ title: 'Disconnected', body: `${app.replace(/^https?:\/\//, '')} has to ask again to see this wallet.` });
                  }}>Disconnect</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
      <AccountsPanel />
      <SignMessage />
      <PhraseDialog open={reveal} onClose={() => setReveal(false)} />
      <RememberDialog open={remember} onClose={() => setRemember(false)} />
      <PasswordDialog open={changing} onClose={() => setChanging(false)} />
    </div>
  );
}

/** The most a message to sign may be, in bytes, as ni-core's and the extension's signMessage take. */
const MOST_MESSAGE = 10_000;

/**
 * Sign a message: words signed with the key of one of the wallet's addresses, as BIP-322's simple signature, the one
 * UniSat's signMessage(text, "bip322-simple") gives and sites check for a login or a proof that an address is yours.
 * The inscription address signs unless the coin address is picked. It goes through the review like a spend, nothing
 * moves and nothing is paid; an agent can ask for one, and the person signs it in Agents, never the agent.
 */
function SignMessage() {
  const wallet = useWallet().data;
  const backend = useBackend();
  const review = useReview();
  const [message, setMessage] = useState('');
  const [address, setAddress] = useState<string>('');
  const [signed, setSigned] = useState<{ address: string; message: string; signature: string } | null>(null);
  if (!wallet) return null;
  // the inscription address, apart from coins; a wallet made before it had one signs with its coin address
  const things = wallet.inscriptionAddress ?? wallet.receiveAddress;
  const signer = address || things;
  const bytes = new TextEncoder().encode(message).length;
  const tooLong = bytes > MOST_MESSAGE;
  const ready = message.length > 0 && !tooLong;
  const go = () => {
    if (!ready) return;
    const asked = { address: signer, message };
    review({
      make: () => backend.planSignMessage({ message, address: signer }),
      verb: 'Sign',
      onConfirmed: (op) => op.signature && setSigned({ ...asked, signature: op.signature }),
    });
  };
  return (
    <Panel title="Sign a message" icon={<ActionIcon name="key" />}>
      <form className="form-stack" onSubmit={(e) => {
        e.preventDefault();
        go();
      }}>
        <p>Prove an address is yours, or sign in to a site, with a signature of the words it gives you (BIP-322, as Litecoin ordinals wallets sign). Nothing moves and nothing is paid.</p>
        <Field label="Message" error={tooLong ? `At most ${MOST_MESSAGE.toLocaleString('en-US')} bytes` : undefined} hint="Sign only words you mean: whoever has the signature can show this address signed them.">
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} spellCheck={false} />
        </Field>
        <Field label="Signed by">
          <Select
            value={signer}
            onChange={(e) => setAddress(e.target.value)}
            options={[
              { value: things, label: `Inscription address, ${shortId(things)}` },
              ...(wallet.receiveAddress !== things ? [{ value: wallet.receiveAddress, label: `Coin address, ${shortId(wallet.receiveAddress)}` }] : []),
            ]}
          />
        </Field>
        <div className="inline-actions">
          <Button type="submit" action="key" disabled={!ready}>Sign…</Button>
        </div>
        {signed && (
          <Group label={`Signature, by ${shortId(signed.address)}`}>
            <div className="signature">
              <p className="signature__text">{signed.signature}</p>
              <CopyButton value={signed.signature} label="Copy the signature" />
            </div>
          </Group>
        )}
      </form>
    </Panel>
  );
}

function RememberDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setPassphrase('');
    setError(null);
    onClose();
  };
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    try {
      await backend.unlock({ passphrase, remember: true });
      void qc.invalidateQueries({ queryKey: qk.settings });
      void qc.invalidateQueries({ queryKey: qk.wallet });
      toast({ title: 'Remembered', body: 'The app unlocks by itself when it starts.', tone: 'ok' });
      close();
    } catch (err) {
      setError(BackendError.from(err).message);
    }
  };
  return (
    <Dialog
      open={open} onClose={close} title="Remember on this computer" titleIcon="lock"
      description={<p>The password goes in the system keychain.</p>}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!passphrase} onClick={() => void submit()}>Remember</Button></>}
    >
      <form onSubmit={(e) => void submit(e)}>
        <Field label="Password" error={error}>
          <TextInput type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} data-autofocus="" />
        </Field>
      </form>
    </Dialog>
  );
}

function PasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ok = current.length > 0 && next.length >= PASSWORD_MIN && next === again;
  const close = () => {
    setCurrent('');
    setNext('');
    setAgain('');
    setError(null);
    onClose();
  };
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ok) return;
    try {
      await backend.setPassphrase({ passphrase: next, current });
      void qc.invalidateQueries({ queryKey: qk.wallet });
      toast({ title: 'Password changed', tone: 'ok', icon: 'lock' });
      close();
    } catch (err) {
      setError(BackendError.from(err).message);
    }
  };
  return (
    <Dialog
      open={open} onClose={close} title="Change Password" titleIcon="lock"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => void submit()}>Change Password</Button></>}
    >
      <form className="form-stack" onSubmit={(e) => void submit(e)}>
        <Field label="Current password" error={error}>
          <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} data-autofocus="" autoComplete="current-password" />
        </Field>
        <Field label="New password" hint={`At least ${PASSWORD_MIN} characters.`}>
          <PasswordInput showStrength value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Again" error={again && again !== next ? "The two don't match." : undefined}>
          <PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
        </Field>
        <button type="submit" hidden aria-label="Save" />
      </form>
    </Dialog>
  );
}

function PhraseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const backend = useBackend();
  const status = useStatus().data;
  const wallet = useWallet().data;
  const [passphrase, setPassphrase] = useState('');
  const [words, setWords] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setWords(null);
    setPassphrase('');
    setError(null);
    onClose();
  };
  const show = async (e?: FormEvent) => {
    e?.preventDefault();
    try {
      setWords(await backend.revealPhrase({ passphrase }));
    } catch (err) {
      setError(BackendError.from(err).message);
    }
  };
  return (
    <Dialog
      open={open} onClose={close} title="Your Recovery Words" titleIcon="key"
      description={<p>Blurred until you reveal them. Auto-hides after 60 seconds or if you switch windows.</p>}
      footer={words ? <Button variant="primary" onClick={close}>Done</Button> : <><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!passphrase} onClick={() => void show()}>Unlock Words</Button></>}
    >
      {words ? (
        <div className="form-stack">
          <SecretPhrase
            words={words}
            allowExport
            exportPassword={passphrase}
            exportMeta={wallet ? { network: wallet.network, label: wallet.label } : undefined}
          />
          <Callout tone="warn">Anyone with these words controls all accounts under this wallet. Never share them with websites or agents.</Callout>
        </div>
      ) : (
        <form className="form-stack" onSubmit={(e) => void show(e)}>
          <Field label="Password" error={error} hint={status?.demo ? "In this demo, the sample wallet's password is correct horse." : undefined}>
            <PasswordInput value={passphrase} onChange={(e) => setPassphrase(e.target.value)} data-autofocus="" autoComplete="current-password" />
          </Field>
        </form>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- tokens

/** Toggle for showing Runes in Wallet → Tokens (coins holding runes stay protected from accidental spend either way). */
const SHOW_RUNES: boolean = true;

/** Tokens at the wallet's addresses, as the mirror counts them. Shown, never spent from here: a
 *  coin that carries runes is kept out of every payment, and an LTC-20 moves only by a transfer inscription. */
function Tokens() {
  const tokens = useTokens();
  const { tokens: screen } = usePlatform();
  const rows = useMemo(
    () => [...(SHOW_RUNES ? (tokens.data?.runes ?? []) : []), ...(tokens.data?.ltc20 ?? [])],
    [tokens.data],
  );
  const columns = useMemo<ColumnDef<TokenHeld>[]>(() => [
    {
      id: 'name', header: 'Token', accessorFn: (t) => t.name,
      cell: ({ row }) => (
        <span className="cell-stack">
          <span className="cell-main">{row.original.symbol ? `${row.original.symbol} ` : ''}{row.original.standard === 'ltc20' ? row.original.name.toUpperCase() : row.original.name}</span>
        </span>
      ),
    },
    { id: 'standard', header: 'Kind', accessorFn: (t) => (t.standard === 'rune' ? 'Rune' : 'LTC-20'), meta: { width: '90px', muted: true } },
    { id: 'amount', header: 'Amount', accessorFn: (t) => t.amount, cell: ({ row }) => <span className="tabular">{groupDigits(row.original.amount)}</span>, meta: { width: '200px', align: 'right' } },
    {
      id: 'transferable', header: 'In transfers', enableSorting: false,
      cell: ({ row }) => <span className="is-muted tabular">{row.original.transferable && row.original.transferable !== '0' ? groupDigits(row.original.transferable) : ''}</span>,
      meta: { width: '140px', align: 'right', wide: true },
    },
  ], []);
  const unknown = [tokens.data?.runes === null && 'runes', tokens.data?.ltc20 === null && 'LTC-20 tokens'].filter(Boolean);
  return (
    <div className="tab-table">
      <div className="tab-toolbar">
        <span className="hint">
          {tokens.isError ? (tokens.error as Error).message
            : unknown.length ? `This mirror doesn't count ${unknown.join(' or ')} yet, so those aren't shown.`
              : 'Runes and LTC-20 tokens at this wallet\'s addresses. Coins that carry runes are never spent by a payment.'}
        </span>
        {screen && <Button size="sm" action="send" onClick={() => navigate('/tokens')}>Send, Mint or Deploy…</Button>}
      </div>
      <SaleBoxNote runes />
      <DataTable label="Tokens" data={rows} columns={columns} loading={tokens.isPending} getRowId={(t) => `${t.standard}:${t.name}`} dense
        empty={tokens.data ? 'No tokens at this wallet\'s addresses.' : undefined} />
    </div>
  );
}

/** A decimal amount with its whole part grouped by thousands, exactly as written. */
function groupDigits(amount: string): string {
  const [whole, part] = amount.split('.');
  const grouped = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return part ? `${grouped}.${part}` : grouped;
}
