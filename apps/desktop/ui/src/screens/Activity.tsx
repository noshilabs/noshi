// ni-desktop-ui — Activity: the journal. Every operation by what it did, in plain words and live; the selected one
// in the inspector with its steps, its cost, its timeline, and (in Details) its transactions; and for a stuck one,
// Send It Again or Recover the Coins. Hashes stay out of the list: they are the inspector's small print. An etching
// waits committed for 5 blocks, as `noshi activity` shows it, and says why and the block its reveal goes out at.

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { BackendError, type Operation } from '../backend/types';
import { formatDateTime, formatHeight, relativeTime } from '../lib/format';
import { etchSteps, operationSteps } from '../lib/names';
import { isInFlight, kindLabel, needsAttention, operationTitle, planTotals } from '../lib/plan';
import { useBackend } from '../app/backend';
import { useAgents, useOperation, useOperations, useSites, useStatus, useWallet } from '../app/data';
import { useReview } from '../app/review';
import { navigate, setQuery, useRoute } from '../app/router';
import { InspectorHeader, InspectorSection, Page } from '../app/shell';
import { Amount } from '../ui/amount';
import { useHotkey, useNow } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Badge, Button, Callout, DetailsButton, PropertyList, Segmented, SkeletonLines, StateBadge } from '../ui/primitives';
import { Steps } from '../ui/steps';
import { DataTable } from '../ui/table';
import { useToast } from '../ui/toast';
import { KindIcon, LoadError, SearchField, useLinks } from './common';
import { NoWallet } from './NoWallet';

type Filter = 'all' | 'flight' | 'attention' | 'done';

export function Activity({ selected }: { selected: string | null }) {
  const wallet = useWallet().data;
  if (wallet === null) return <NoWallet title="Activity" what="Every claim, publish and payment, from the plan to final, shows here." />;
  return <Journal selected={selected} />;
}

/** What an operation is doing now, in words: the newest step's note, else its state. */
const doing = (o: Operation): string => (o.kind === 'rune.etch' && o.state === 'committed' ? 'Committed: the reveal waits 5 blocks' : STATE_LINE[o.state]);

/** After "2 transactions": where they are, honestly (a stopped one is not on its way). */
const TXS_LINE: Record<Operation['state'], string> = {
  planned: ', not sent.', signed: ', signed, going out.', committed: ', on their way.', revealed: ', on their way.',
  confirmed: ', in a block.', final: ', final.', failed: ', stopped: nothing more will happen to them.', stuck: ', stuck: they need you.',
};

const STATE_LINE: Record<Operation['state'], string> = {
  planned: 'Planned, not sent', signed: 'Signed, going out', committed: 'Sent, waiting for a block', revealed: 'Sent, waiting for a block',
  confirmed: 'In a block, settling', final: 'Final', failed: 'Stopped', stuck: 'Stuck: it needs you',
};

function Journal({ selected }: { selected: string | null }) {
  const ops = useOperations();
  const sites = useSites().data;
  const route = useRoute();
  const now = useNow(5000);
  const filter = (route.query.get('filter') as Filter | null) ?? 'all';
  const [q, setQ] = useState('');
  const titles = useMemo(() => new Map((sites ?? []).map((s) => [s.id, s.title])), [sites]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (ops.data ?? []).filter((o) => {
      if (filter === 'flight' && !isInFlight(o.state)) return false;
      if (filter === 'attention' && !needsAttention(o.state)) return false;
      if (filter === 'done' && o.state !== 'final') return false;
      if (!t) return true;
      const title = operationTitle(o, o.site ? titles.get(o.site) : null);
      return title.toLowerCase().includes(t) || o.txids.some((x) => x.startsWith(t)) || o.state.includes(t);
    });
  }, [ops.data, filter, q, titles]);
  const counts = useMemo(() => {
    const all = ops.data ?? [];
    return { flight: all.filter((o) => isInFlight(o.state)).length, attention: all.filter((o) => needsAttention(o.state)).length };
  }, [ops.data]);
  const current = ops.data?.find((o) => o.id === selected) ?? null;
  const close = () => navigate('/activity', Object.fromEntries(route.query.entries()));
  useHotkey('escape', close, { enabled: !!current });

  const columns = useMemo<ColumnDef<Operation>[]>(() => [
    {
      id: 'op', header: 'Operation', accessorFn: (o) => operationTitle(o),
      cell: ({ row }) => (
        <span className="op-title">
          <KindIcon kind={row.original.kind} />
          <span className="cell-main">{operationTitle(row.original, row.original.site ? titles.get(row.original.site) : null)}</span>
        </span>
      ),
    },
    { id: 'state', header: 'State', accessorFn: (o) => o.state, cell: ({ row }) => <StateBadge state={row.original.state} />, meta: { width: '120px' } },
    {
      id: 'doing', header: 'Where it is', accessorFn: (o) => doing(o), enableSorting: false,
      cell: ({ row }) => <span className={row.original.state === 'stuck' || row.original.state === 'failed' ? 'is-real' : 'is-muted'}>{doing(row.original)}</span>,
      meta: { width: '230px', wide: true },
    },
    {
      // what left the wallet, the fee included; a payment says where it went under the title, in the inspector
      id: 'amount', header: 'Amount', accessorFn: (o) => o.money?.spent ?? 0,
      cell: ({ row }) => (row.original.money ? <span className="tabular"><Amount lit={-row.original.money.spent} sign /></span> : <span className="is-muted">–</span>),
      meta: { width: '130px', align: 'right' },
    },
    {
      id: 'updated', header: 'Updated', accessorFn: (o) => o.updatedAt,
      cell: ({ row }) => <span className="is-muted" title={formatDateTime(row.original.updatedAt)}>{relativeTime(row.original.updatedAt, now)}</span>,
      meta: { width: '110px', align: 'right' },
    },
  ], [now, titles]);

  return (
    <Page
      fill
      title="Activity"
      description="Every claim, publish and payment, from the plan to final. A stuck one can be sent again, or have its coins recovered."
      toolbar={
        <>
          <SearchField value={q} onChange={setQ} placeholder="Filter by name or site" label="Filter activity" />
          <Segmented<Filter>
            label="Show"
            value={filter}
            onChange={(v) => setQuery({ filter: v === 'all' ? null : v })}
            options={[
              { value: 'all', label: 'All' },
              { value: 'flight', label: `On their way${counts.flight ? ` ${counts.flight}` : ''}` },
              { value: 'attention', label: `Need you${counts.attention ? ` ${counts.attention}` : ''}` },
              { value: 'done', label: 'Final' },
            ]}
          />
        </>
      }
      inspector={current && <OperationInspector op={current} onClose={close} />}
      inspectorTitle={current ? operationTitle(current) : undefined}
      onCloseInspector={close}
    >
      {ops.error ? (
        <div className="page__pad"><LoadError error={ops.error} retry={() => void ops.refetch()} /></div>
      ) : (
        <DataTable
          label="Operations"
          virtual
          data={rows}
          columns={columns}
          loading={ops.isPending}
          getRowId={(o) => o.id}
          selectedId={selected}
          onOpen={(o) => navigate(`/activity/${o.id}`, Object.fromEntries(route.query.entries()))}
          empty={filter === 'all' && !q ? 'Nothing yet: claims, publishes and payments show here.' : 'No operation matches.'}
        />
      )}
    </Page>
  );
}

function OperationInspector({ op, onClose }: { op: Operation; onClose: () => void }) {
  const detail = useOperation(op.id);
  const status = useStatus().data;
  const sites = useSites().data;
  const agents = useAgents().data;
  const links = useLinks();
  const backend = useBackend();
  const review = useReview();
  const toast = useToast();
  const now = useNow(5000);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);
  const d = detail.data;
  const site = sites?.find((s) => s.id === op.site);
  const agent = d?.agentId ? agents?.find((a) => a.id === d.agentId) : null;
  const steps = !status ? [] : op.kind === 'rune.etch' ? etchSteps(op, d?.etch ?? null, status.height, status.blockSeconds) : operationSteps(op, status.height, status.blockSeconds);
  const wait = op.kind === 'rune.etch' && op.state === 'committed' ? d?.etch ?? null : null;

  const resume = async () => {
    setBusy(true);
    try {
      await backend.resumeOperation({ id: op.id });
      toast({ title: 'Sent again', body: 'At the current fee rate.', tone: 'ok' });
    } catch (e) {
      toast({ title: 'Not sent', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <InspectorHeader
        title={<span className="op-title"><KindIcon kind={op.kind} />{operationTitle(op, site?.title)}</span>}
        sub={<><StateBadge state={op.state} /><span>{kindLabel(op.kind)}</span>{agent && <Badge tone="outline"><ActionIcon name="agents" className="badge__icon" />For {agent.name}</Badge>}</>}
        onClose={onClose}
      />
      <InspectorSection title="Progress">
        <Steps vertical steps={steps} label="Progress" />
        {wait && (
          <p className="hint">
            ord etches a named rune only from a reveal whose commit is at least 6 blocks old, the reveal's own block counted. Until then its name is
            nowhere on the chain, so nobody can see it and etch it first. This app sends the reveal by itself
            {wait.revealAt !== null ? ` at block ${formatHeight(wait.revealAt)}` : ' once the commit is 5 blocks deep'}, while it is open.
          </p>
        )}
        {op.error && (
          <Callout
            tone={op.state === 'stuck' ? 'warn' : 'danger'}
            title={op.state === 'stuck' ? 'Stuck' : 'Failed'}
            actions={op.state === 'stuck' && (
              <>
                <Button size="sm" variant="primary" action="reload" loading={busy} onClick={() => void resume()}>Send It Again</Button>
                <Button size="sm" action="recover" onClick={() => review({ make: (feeRate) => backend.planRecover({ operationId: op.id, ...(feeRate ? { feeRate } : {}) }) })}>Recover the Coins…</Button>
              </>
            )}
          >
            {op.error}
          </Callout>
        )}
      </InspectorSection>

      <InspectorSection title="Transactions" actions={op.txids.length > 0 && <DetailsButton open={details} onToggle={() => setDetails(!details)} />}>
        {op.txids.length === 0 ? (
          <p className="is-muted">Not sent yet.</p>
        ) : !details ? (
          <p className="is-muted">{op.txids.length === 1 ? 'One transaction' : `${op.txids.length} transactions`}{TXS_LINE[op.state]}</p>
        ) : (
          <ul className="txids">
            {op.txids.map((t, i) => (
              <li key={t}>
                <span className="txids__role">{d?.plan?.txs[i]?.role === 'send' ? 'Payment' : op.txids.length > 1 ? `Step ${i + 1} of ${op.txids.length}` : 'Transaction'}</span>
                <MonoId value={t} href={links.tx(t)} />
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>

      {!d?.plan && op.money && (
        <InspectorSection title="Money">
          <PropertyList
            items={[
              op.money.paid > 0 && ['Paid', <Amount key="a" lit={op.money.paid} />],
              op.money.to && ['To', <MonoId key="to" value={op.money.to} label="Copy address" />],
              ['Network fee', <Amount key="n" lit={op.money.fee} />],
              ['From balance', <Amount key="t" lit={op.money.spent} />],
            ]}
          />
        </InspectorSection>
      )}

      {d?.plan && (
        <InspectorSection title="Money">
          <PropertyList
            items={[
              planTotals(d.plan).payment > 0 && ['Paid', <Amount key="a" lit={planTotals(d.plan).payment} />],
              op.money?.to && ['To', <MonoId key="to" value={op.money.to} label="Copy address" />],
              ['Network fee', <Amount key="n" lit={d.plan.fees.network} />],
              d.plan.fees.postage > 0 && ['Postage', <Amount key="p" lit={d.plan.fees.postage} />],
              d.plan.fees.tip > 0 && ['Tip', <Amount key="s" lit={d.plan.fees.tip} />],
              ['From balance', <Amount key="t" lit={planTotals(d.plan).spend} />],
            ]}
          />
        </InspectorSection>
      )}

      <InspectorSection title="Timeline">
        {detail.isPending ? (
          <SkeletonLines lines={3} />
        ) : (
          <ol className="timeline">
            {[...(d?.steps ?? [])].reverse().map((s, i) => (
              <li key={i} className="timeline__item">
                <span className="timeline__dot" aria-hidden="true" />
                <div className="timeline__body">
                  <span className="timeline__title">{s.note ?? s.state[0]!.toUpperCase() + s.state.slice(1)}</span>
                  <span className="timeline__meta" title={formatDateTime(s.at)}>
                    {relativeTime(s.at, now)}{s.height != null && ` · block ${formatHeight(s.height)}`}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </InspectorSection>

      <InspectorSection title="Ids">
        <PropertyList
          items={[
            ['Operation', <span key="o" className="mono">{op.id}</span>],
            ['Started', formatDateTime(op.createdAt)],
            op.finalHeight != null && ['Final at', `Block ${formatHeight(op.finalHeight)}`],
            op.name && ['Name', <a key="n" href={`#/names/${encodeURIComponent(op.name)}`}>{op.name}</a>],
            site && ['Site', <a key="s" href={`#/sites/${encodeURIComponent(site.id)}`}>{site.title}</a>],
          ]}
        />
      </InspectorSection>
    </>
  );
}
