// ni-desktop-ui — Names: the names this wallet holds or is claiming, in a list; the selected one in a box beside it,
// with where its claim is (in plain steps), what it points at (a site, addresses, an avatar), who holds it (and a
// transfer), and its history. "Claim a name…" opens the claim dialog; the toolbar's Point and Transfer act on the
// selected name.

import type { ColumnDef } from '@tanstack/react-table';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Name } from '../backend/types';
import { isAddress } from '../lib/ids';
import { formatHeight, relativeTime } from '../lib/format';
import { browseHref } from '../app/browse';
import { useNameHistory, useNames, useSites, useStatus, useWallet } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { ActionIcon } from '../ui/icons/actions';
import { useReview } from '../app/review';
import { navigate, setQuery, useRoute } from '../app/router';
import { InspectorHeader, InspectorSection, Page } from '../app/shell';
import { Dialog } from '../ui/dialog';
import { useHotkey, useNow } from '../ui/hooks';
import { MonoId } from '../ui/ids';
import { Button, Callout, Details, EmptyState, Field, PropertyList, Segmented, Select, SkeletonLines, TextInput } from '../ui/primitives';
import { DataTable } from '../ui/table';
import { useBackend } from '../app/backend';
import { ClaimChecklist } from './ClaimName';
import { LoadError, NameMark, SearchField, useLinks } from './common';
import { NoWallet } from './NoWallet';

type Filter = 'all' | 'registered' | 'claiming';

/** "Yours", or "Claiming now" until its block. */
function plainState(n: Name): string {
  return n.state === 'registered' ? 'Yours' : 'Claiming now';
}

export function Names({ selected }: { selected: string | null }) {
  const wallet = useWallet().data;
  if (wallet === null) return <NoWallet title="Names" what="Your own names, like maya.ltc: no yearly fee, yours for good once your claim is in a block." />;
  return <NameList selected={selected} />;
}

function NameList({ selected }: { selected: string | null }) {
  const names = useNames();
  const sites = useSites().data;
  const dialogs = useDialogs();
  const route = useRoute();
  const now = useNow(10_000);
  const [q, setQ] = useState(route.query.get('q') ?? '');
  const filter = (route.query.get('filter') as Filter | null) ?? 'all';
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (names.data ?? []).filter((n) => (!t || n.name.includes(t)) && (filter === 'all' || n.state === filter));
  }, [names.data, q, filter]);
  const current = names.data?.find((n) => n.name === selected) ?? null;
  const close = () => navigate('/names', Object.fromEntries(route.query.entries()));
  useHotkey('escape', close, { enabled: !!current });

  const columns = useMemo<ColumnDef<Name>[]>(() => [
    {
      id: 'name', header: 'Name', accessorFn: (n) => n.name,
      cell: ({ row }) => <span className="cell-icon"><NameMark name={row.original} /><span className="cell-main">{row.original.name}</span></span>,
    },
    {
      id: 'state', header: 'Status', accessorFn: (n) => n.state,
      cell: ({ row }) => <span className={row.original.state === 'registered' ? 'is-yes' : undefined}>{plainState(row.original)}</span>,
      meta: { width: '170px' },
    },
    {
      id: 'site', header: 'Points at', accessorFn: (n) => n.site ?? '',
      cell: ({ row }) => {
        const s = row.original.site;
        if (!s) return <span className="is-muted">No site</span>;
        const site = sites?.find((x) => x.root === s);
        return site ? site.title : <MonoId value={s} copy={false} />;
      },
      meta: { wide: true },
    },
    {
      id: 'updated', header: 'Updated', accessorFn: (n) => n.updatedAt,
      cell: ({ row }) => <span className="is-muted">{relativeTime(row.original.updatedAt, now)}</span>,
      meta: { align: 'right', width: '110px', wide: true },
    },
  ], [sites, now]);

  return (
    <Page
      fill
      className="names-page"
      title="Names"
      description="The names you hold and the ones on their way. Any name, any ending: first come, first served, and yours for good."
      actions={<Button variant="primary" action="claim" onClick={() => dialogs.open({ kind: 'claim' })}>Claim a name…</Button>}
      toolbar={
        <>
          <SearchField value={q} onChange={setQ} placeholder="Filter names" label="Filter names" />
          <Segmented<Filter>
            label="Show"
            value={filter}
            onChange={(v) => setQuery({ filter: v === 'all' ? null : v })}
            options={[{ value: 'all', label: 'All' }, { value: 'registered', label: 'Yours' }, { value: 'claiming', label: 'On the way' }]}
          />
        </>
      }
      inspector={current && <NameInspector name={current} onClose={close} />}
      inspectorTitle={current?.name}
      onCloseInspector={close}
    >
      {names.error ? (
        <div className="page__pad"><LoadError error={names.error} retry={() => void names.refetch()} /></div>
      ) : (
        <DataTable
          label="Names"
          data={rows}
          columns={columns}
          loading={names.isPending}
          getRowId={(n) => n.name}
          selectedId={selected}
          onOpen={(n) => navigate(`/names/${encodeURIComponent(n.name)}`, Object.fromEntries(route.query.entries()))}
          empty={
            q ? `No name matches "${q}".` : (
              <EmptyState compact icon={<ActionIcon name="claim" size={32} />} title="No names yet" actions={<Button action="claim" onClick={() => dialogs.open({ kind: 'claim' })}>Claim a name…</Button>}>
                A name points people at your site, and it is yours until you transfer it.
              </EmptyState>
            )
          }
        />
      )}
    </Page>
  );
}

function NameInspector({ name: n, onClose }: { name: Name; onClose: () => void }) {
  const dialogs = useDialogs();
  const status = useStatus().data;
  const sites = useSites().data;
  const history = useNameHistory(n.name);
  const links = useLinks();
  const review = useReview();
  const backend = useBackend();
  const [editing, setEditing] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const site = sites?.find((s) => s.root === n.site);
  const now = useNow(10_000);
  // the toolbar's Point and Transfer (?do=point, ?do=transfer): each opens once, then leaves the address
  const asked = useRoute().query.get('do');
  const [handled, setHandled] = useState<string | null>(null);
  if (asked !== handled) {
    setHandled(asked);
    if (asked && n.state !== 'claiming') {
      if (asked === 'point') setEditing(true);
      if (asked === 'transfer') setTransfer(true);
    }
  }
  useEffect(() => {
    if (asked) setQuery({ do: null });
  }, [asked]);

  return (
    <>
      <InspectorHeader
        title={n.name}
        sub={<span>{plainState(n)}</span>}
        onClose={onClose}
      />
      {n.state === 'claiming' && status && (
        <InspectorSection title="On its way">
          <ClaimChecklist name={n.name} operationId={n.operationId} />
          <p className="hint">Your claim waits for a block. Once it is in one, the name is yours for good.</p>
        </InspectorSection>
      )}

      <InspectorSection
        title="Points at"
        actions={n.state !== 'claiming' && !editing && <Button size="sm" action="point" onClick={() => setEditing(true)}>Change…</Button>}
      >
        {editing ? (
          <RecordsForm
            name={n}
            onCancel={() => setEditing(false)}
            onReview={(siteRoot, records) => {
              setEditing(false);
              review({ make: (feeRate) => backend.planNameSet({ name: n.name, site: siteRoot, records, ...(feeRate ? { feeRate } : {}) }) });
            }}
          />
        ) : (
          <PropertyList
            items={[
              ['Site', n.site ? (site ? <a key="s" href={`#/sites/${encodeURIComponent(site.id)}`}>{site.title}</a> : <MonoId key="s" value={n.site} href={links.inscription(n.site)} />) : <span key="s" className="is-muted">None</span>],
              ...Object.entries(n.records).map(([k, v]): [ReactNode, ReactNode] => [<span key={`${k}-k`} className="mono">{k}</span>, <MonoId key={k} value={v} href={k === 'avatar' ? links.inscription(v) : k === 'ltc' ? links.address(v) : null} />]),
            ]}
          />
        )}
        {n.site && !editing && (
          <div className="inline-actions">
            <a className="btn btn--secondary btn--sm" href={browseHref(n.name)}><ActionIcon name="sites" />Go to {n.name}</a>
            <Button size="sm" action="share" onClick={() => dialogs.open({ kind: 'share', name: n.name })}>Share…</Button>
          </div>
        )}
      </InspectorSection>

      <InspectorSection title="Who holds it">
        <PropertyList items={[['Owner', <span key="o">You, at <MonoId value={n.owner} href={links.address(n.owner)} label="Copy address" /></span>]]} />
        <Details>
          <PropertyList
            items={[
              ['Registration', <MonoId key="r" value={n.registrationId} href={n.state === 'claiming' ? null : links.inscription(n.registrationId)} />],
              n.revealHeight != null && ['Registered', `Block ${formatHeight(n.revealHeight)}`],
            ]}
          />
        </Details>
        {n.state !== 'claiming' && (
          <div className="inline-actions">
            <Button size="sm" action="transfer" onClick={() => setTransfer(true)}>Transfer…</Button>
          </div>
        )}
      </InspectorSection>

      <InspectorSection title="History">
        {history.isPending ? (
          <SkeletonLines lines={3} />
        ) : (
          <ol className="timeline">
            {(history.data ?? []).map((e, i) => (
              <li key={i} className="timeline__item">
                <span className="timeline__dot" aria-hidden="true" />
                <div className="timeline__body">
                  <span className="timeline__title">{e.detail}</span>
                  <span className="timeline__meta">
                    {e.height != null ? `Block ${formatHeight(e.height)}` : 'Not in a block yet'} · {relativeTime(e.at, now)}
                    {e.txid && <> · <MonoId value={e.txid} href={links.tx(e.txid)} copy={false} /></>}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </InspectorSection>

      <TransferDialog
        open={transfer}
        name={n}
        onClose={() => setTransfer(false)}
        onReview={(to) => {
          setTransfer(false);
          review({ make: (feeRate) => backend.planNameTransfer({ name: n.name, to, ...(feeRate ? { feeRate } : {}) }), onConfirmed: () => navigate('/names') });
        }}
      />
    </>
  );
}

const RECORD_KEYS = [
  { key: 'ltc', label: 'Litecoin address', placeholder: 'ltc1… where people can pay you' },
  { key: 'btc', label: 'Bitcoin address', placeholder: 'bc1…' },
  { key: 'avatar', label: 'Avatar', placeholder: 'An inscription id (…i0)' },
];

function RecordsForm({
  name, onCancel, onReview,
}: { name: Name; onCancel: () => void; onReview: (site: string | null, records: Record<string, string>) => void }) {
  const sites = useSites().data ?? [];
  const [site, setSite] = useState(name.site ?? '');
  const [records, setRecords] = useState<Record<string, string>>({ ...name.records });
  const published = sites.filter((s) => s.root);
  return (
    <form
      className="form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        onReview(site || null, records);
      }}
    >
      <Field label="Site" hint="The name follows every new version of the site.">
        <Select
          value={site}
          onChange={(e) => setSite(e.target.value)}
          options={[{ value: '', label: 'No site' }, ...published.map((s) => ({ value: s.root!, label: s.title }))]}
        />
      </Field>
      {RECORD_KEYS.map((r) => (
        <Field key={r.key} label={r.label}>
          <TextInput mono value={records[r.key] ?? ''} placeholder={r.placeholder} onChange={(e) => setRecords({ ...records, [r.key]: e.target.value })} />
        </Field>
      ))}
      <p className="hint">The new records replace all the current ones. They are inscribed as a child of the name.</p>
      <div className="inline-actions">
        <Button type="submit" variant="primary" action="point">Review</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function TransferDialog({
  open, name, onClose, onReview,
}: { open: boolean; name: Name; onClose: () => void; onReview: (to: string) => void }) {
  const status = useStatus().data;
  const [to, setTo] = useState('');
  const [typed, setTyped] = useState('');
  const network = status?.network ?? 'playground';
  const addressBad = to.trim() !== '' && !isAddress(to, network);
  const ready = isAddress(to, network) && typed.trim().toLowerCase() === name.name;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Transfer ${name.name}`}
      titleIcon="transfer"
      description="Whoever holds the registration owns the name. This can't be undone."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="transfer" disabled={!ready} onClick={() => onReview(to.trim())}>Review transfer</Button>
        </>
      }
    >
      <form className="form-stack" onSubmit={(e) => {
        e.preventDefault();
        if (ready) onReview(to.trim());
      }}>
        <Field label="To address" error={addressBad ? `That is not a ${network} address.` : undefined}>
          <TextInput mono value={to} onChange={(e) => setTo(e.target.value)} placeholder={network === 'mainnet' ? 'ltc1p…' : 'rltc1p…'} data-autofocus="" />
        </Field>
        <Field label={<>Type <span className="mono">{name.name}</span> to confirm</>}>
          <TextInput mono value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        {name.site && (
          <Callout tone="warn">
            The records go with the name until the new owner sets new ones. The site itself stays yours: transfer it separately.
          </Callout>
        )}
      </form>
    </Dialog>
  );
}
