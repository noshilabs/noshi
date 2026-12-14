// ni-desktop-ui — Agents (docs/APP.md, Agents), Communicator's inbox for agents: what they ask, each in a box with the
// whole plan (and, when it went out of date while it waited, what Approve would change and Redo); the agents that
// have connected through `noshi mcp`; their allowances (per agent and network: Ask me, By itself up to a daily budget,
// or Off; the budget is a real field that saves on Enter and says Saved); the audit log, strictly by time, with your
// own changes and decisions as yours and each ask linked to its request; and Setup, a wizard: pick the agent, add
// ni to it, wait for it to connect, set its allowance (Ask me to start), and see a test request arrive. Keys never
// leave the app; agents get plans and, within an allowance, confirmations.

import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  type Agent, type AgentClient, type AgentRequest, type Allowance, type AllowanceMode, type AuditEntry, BackendError,
  type Network, PLAN_KINDS, type PlanKind,
} from '../backend/types';
import { ACTION_WORDS, allowanceSummary, budgetUse, defaultMode, NETWORK_LABEL, resetsIn } from '../lib/allowance';
import { formatClock, formatDateTime, formatLtcShort, relativeTime } from '../lib/format';
import { shortId } from '../lib/ids';
import { planTitle } from '../lib/plan';
import { useBackend } from '../app/backend';
import { qk, useAgents, useAgentSetup, useAllowances, useAudit, useRequests, useStatus, useWallet } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { PlanCost, PlanDetails, RealMoneyBox, useRealMoney } from '../app/review';
import { navigate, setQuery, useRoute } from '../app/router';
import { Page } from '../app/shell';
import { Amount, AmountInput, useAmountField } from '../ui/amount';
import { cn } from '../ui/cn';
import { useCopy, useHotkey, useNow } from '../ui/hooks';
import { ActionIcon, KindIcon } from '../ui/icons/actions';
import { CheckIcon } from '../ui/icons/glyphs';
import { usePrefs } from '../ui/prefs';
import {
  Badge, Button, Callout, Checkbox, DetailsButton, EmptyState, Meter, NetworkBadge, OptionList, Panel, Segmented, Select,
  SkeletonLines,
} from '../ui/primitives';
import { DataTable } from '../ui/table';
import { TabPanel, Tabs } from '../ui/tabs';
import { useToast } from '../ui/toast';
import { SearchField, useLinks } from './common';
import { requestWords, StaleNote, useRequestActions } from './Request';

type Tab = 'requests' | 'connected' | 'allowances' | 'audit' | 'setup';

export function Agents() {
  const route = useRoute();
  const requests = useRequests().data;
  const agents = useAgents().data;
  const waiting = requests?.filter((r) => r.state === 'waiting') ?? [];
  const tab = (route.query.get('tab') as Tab | null) ?? (waiting.length ? 'requests' : 'connected');
  return (
    <Page
      fill
      title="Agents"
      description={<>Agents such as Claude plan and confirm through <span className="mono">noshi mcp</span>. They never get your keys: within an allowance they confirm by themselves; otherwise they ask you here.</>}
      actions={<Button action="agents" onClick={() => setQuery({ tab: 'setup' })}>Connect an Agent…</Button>}
    >
      <Tabs<Tab>
        label="Agents"
        value={tab}
        onChange={(t) => setQuery({ tab: t })}
        className="agents-tabs"
        items={[
          { value: 'requests', label: 'Requests', count: waiting.length, alert: true },
          { value: 'connected', label: 'Connected', count: agents?.filter((a) => !a.revoked).length },
          { value: 'allowances', label: 'Allowances' },
          { value: 'audit', label: 'Audit log' },
          { value: 'setup', label: 'Setup' },
        ]}
      >
        <TabPanel value="requests" className="tab-scroll"><Requests /></TabPanel>
        <TabPanel value="connected" className="tab-fill"><Connected /></TabPanel>
        <TabPanel value="allowances" className="tab-scroll"><Allowances /></TabPanel>
        <TabPanel value="audit" className="tab-fill"><Audit /></TabPanel>
        <TabPanel value="setup" className="tab-scroll"><Setup /></TabPanel>
      </Tabs>
    </Page>
  );
}

// ---------------------------------------------------------------- requests

function Requests() {
  const requests = useRequests();
  const agents = useAgents().data;
  const dialogs = useDialogs();
  const now = useNow(10_000);
  const waiting = requests.data?.filter((r) => r.state === 'waiting') ?? [];
  const decided = requests.data?.filter((r) => r.state !== 'waiting') ?? [];
  if (requests.isPending) return <SkeletonLines lines={6} />;
  return (
    <div className="requests">
      {waiting.length === 0 && (
        <Panel title="Nothing waiting" icon={<ActionIcon name="approve" />}>
          <p>When an agent plans something its allowance doesn't cover, it waits here for you, with the whole plan. <button type="button" className="linklike" onClick={() => setQuery({ tab: 'setup' })}>Connect an agent…</button></p>
        </Panel>
      )}
      {waiting.map((r, i) => (
        <RequestBox key={r.id} request={r} agent={agents?.find((a) => a.id === r.agentId)} first={i === 0} />
      ))}
      {decided.length > 0 && (
        <Panel title="Decided" icon={<ActionIcon name="history" />} flush>
          <ul className="decided">
            {decided.map((r) => (
              <li key={r.id}>
                <Badge tone={r.state === 'approved' ? 'final' : r.state === 'declined' ? 'failed' : 'neutral'}>{r.state[0]!.toUpperCase() + r.state.slice(1)}</Badge>
                <KindIcon kind={r.plan.kind} />
                <span className="cell-main">{planTitle(r.plan)}</span>
                <span className="is-muted">{agents?.find((a) => a.id === r.agentId)?.name}</span>
                <span className="spacer" />
                <span className="is-muted">{r.decidedAt ? relativeTime(r.decidedAt, now) : ''}</span>
                <Button size="sm" onClick={() => dialogs.open({ kind: 'request', id: r.id })}>What Happened</Button>
                {r.operationId && <Button size="sm" action="activity" onClick={() => navigate(`/activity/${r.operationId}`)}>Activity</Button>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

/** A request in a box under its title bar: the question, the agent's note and why it waits, the cost, the buttons. */
function RequestBox({ request: r, agent, first }: { request: AgentRequest; agent: Agent | undefined; first: boolean }) {
  const status = useStatus().data;
  const links = useLinks();
  const prefs = usePrefs();
  const now = useNow(10_000);
  const [details, setDetails] = useState(prefs.advanced);
  const act = useRequestActions(r);
  const money = useRealMoney(r.plan, act.error);
  const blocked = !!r.stale || !!r.redoing;
  const approve = () => {
    if (blocked || !money.ready) return;
    void act.approve(money.passphrase);
  };
  useHotkey('mod+enter', (e) => {
    e.preventDefault();
    approve();
  }, { enabled: first && act.busy === null && !blocked });
  return (
    <Panel
      className="request"
      title={`${agent?.name ?? 'An agent'} asks`}
      icon={<ActionIcon name="agents" />}
      meta={<span title={formatDateTime(r.createdAt)}>{relativeTime(r.createdAt, now)}</span>}
      footer={
        <div className="request__foot">
          <DetailsButton open={details} onToggle={() => setDetails(!details)} />
          <span className="spacer" />
          <Button action="decline" loading={act.busy === 'decline'} disabled={act.busy !== null} onClick={() => void act.decline()}>Decline</Button>
          <Button variant={blocked ? 'secondary' : 'primary'} action="approve" loading={act.busy === 'approve'} disabled={act.busy !== null || blocked || !money.ready} onClick={approve} kbd={first && !blocked ? 'mod+enter' : undefined}>
            {money.verb('Approve')}
          </Button>
        </div>
      }
    >
      <div className="request__body">
        <div className="request__lead">
          <KindIcon kind={r.plan.kind} size={32} />
          <div>
            <h3 className="request__q">{planTitle(r.plan)}?</h3>
            <p>{requestWords(r)}</p>
            <p className="hint">Approving signs this exact plan. {agent?.name ?? 'The agent'} never sees your keys.</p>
          </div>
        </div>
        <StaleNote r={r} who={agent?.name ?? 'the agent'} busy={act.busy === 'redo'} onRedo={() => void act.redo()} />
        <RealMoneyBox money={money} plan={r.plan} error={act.error} onSubmit={approve} />
        <PlanCost plan={r.plan} />
        {details && <PlanDetails plan={r.plan} fixed explorer={links.explorer} />}
        {status?.network !== r.plan.network && <Callout tone="info">This plan is on {NETWORK_LABEL[r.plan.network]}; the app is on {NETWORK_LABEL[status?.network ?? 'playground']}.</Callout>}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- connected

const NO_ALLOWANCES: Allowance[] = [];
const NO_AGENTS: Agent[] = [];

function Connected() {
  const agents = useAgents();
  const allowances = useAllowances().data ?? NO_ALLOWANCES;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const now = useNow(10_000);
  const columns = useMemo<ColumnDef<Agent>[]>(() => [
    {
      id: 'name', header: 'Agent', accessorFn: (a) => a.name,
      cell: ({ row }) => (
        <span className="cell-icon">
          <ActionIcon name="agents" />
          <span className="cell-stack">
            <span className="cell-main">{row.original.name}</span>
            <span className="cell-sub">{row.original.version ?? row.original.transport}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'status', header: 'Status', accessorFn: (a) => a.status,
      cell: ({ row }) => {
        const a = row.original;
        if (a.revoked) return <Badge tone="failed">Revoked</Badge>;
        return a.status === 'connected' ? <Badge tone="final" dot>Connected</Badge> : a.status === 'idle' ? <Badge dot>Idle</Badge> : <Badge tone="outline">Not connected</Badge>;
      },
      meta: { width: '140px' },
    },
    {
      id: 'spent', header: 'Spent today', accessorFn: (a) => allowances.filter((x) => x.agentId === a.id).reduce((n, x) => n + x.spentToday, 0),
      cell: ({ getValue }) => <Amount lit={getValue() as number} />,
      meta: { width: '150px', align: 'right' },
    },
    {
      id: 'allow', header: 'May spend', accessorFn: (a) => a.id, enableSorting: false,
      cell: ({ row }) => (
        <span className="allow-chips">
          {allowances.filter((x) => x.agentId === row.original.id).map((x) => (
            <Badge key={x.network} tone={x.mode === 'auto' ? 'accent' : x.mode === 'block' ? 'outline' : 'neutral'} size="sm">
              {NETWORK_LABEL[x.network]}: {x.mode === 'auto' ? 'by itself' : x.mode === 'ask' ? 'asks' : 'off'}
            </Badge>
          ))}
        </span>
      ),
      meta: { wide: true },
    },
    { id: 'seen', header: 'Last seen', accessorFn: (a) => a.lastSeenAt, cell: ({ row }) => <span className="is-muted">{relativeTime(row.original.lastSeenAt, now)}</span>, meta: { width: '120px', align: 'right' } },
    {
      id: 'actions', header: '', enableSorting: false,
      cell: ({ row }) => !row.original.revoked && (
        <Button size="sm" action="revoke" onClick={async (e) => {
          e.stopPropagation();
          await backend.revokeAgent({ id: row.original.id });
          void qc.invalidateQueries({ queryKey: qk.agents });
          void qc.invalidateQueries({ queryKey: qk.allowances });
          void qc.invalidateQueries({ queryKey: qk.audit });
          toast({ title: `${row.original.name} revoked`, body: "It can't plan or spend any more. Connect it again from Setup.", icon: 'revoke' });
        }}>Revoke</Button>
      ),
      meta: { width: '120px', align: 'right' },
    },
  ], [allowances, backend, now, qc, toast]);
  return (
    <DataTable
      label="Connected agents"
      data={agents.data ?? []}
      columns={columns}
      loading={agents.isPending}
      getRowId={(a) => a.id}
      onOpen={() => setQuery({ tab: 'allowances' })}
      empty={<EmptyState compact icon={<ActionIcon name="agents" size={32} />} title="No agent yet" actions={<Button onClick={() => setQuery({ tab: 'setup' })}>Connect an Agent…</Button>}>Add noshi mcp to Claude Code, Codex, Cursor or Claude Desktop.</EmptyState>}
    />
  );
}

// ---------------------------------------------------------------- allowances

const SHOWN_NETWORKS: Network[] = ['playground', 'regtest', 'testnet', 'mainnet'];

function Allowances() {
  const agents = useAgents().data;
  const allowances = useAllowances();
  if (allowances.isPending || !agents) return <SkeletonLines lines={8} />;
  const live = agents.filter((a) => !a.revoked);
  return (
    <div className="allowances">
      <Callout tone="neutral" title="How allowances work">
        On each network an agent may confirm some actions by itself, up to a daily budget; everything else waits for you
        under Requests. A new agent asks before every spend, everywhere, until you change it here.
      </Callout>
      {live.length === 0 && <p className="hint">No agent yet: Setup connects one.</p>}
      {live.map((a) => (
        <Panel key={a.id} title={a.name} icon={<ActionIcon name="agents" />} meta={a.status === 'connected' ? 'Connected' : `Last seen ${relativeTime(a.lastSeenAt)}`} flush>
          <div className="allowance-rows">
            {SHOWN_NETWORKS.map((net) => {
              const found = allowances.data?.find((x) => x.agentId === a.id && x.network === net);
              return <AllowanceRow key={net} agentId={a.id} network={net} allowance={found ?? null} />;
            })}
          </div>
        </Panel>
      ))}
    </div>
  );
}

/** "0.01" for the field, in the unit the person reads amounts in. */
const budgetText = (lit: number, unit: 'ltc' | 'lit'): string => (unit === 'ltc' ? formatLtcShort(lit) : String(lit));

/**
 * One network's allowance for one agent: the mode, and with By itself the daily budget (the saved one as real text,
 * Enter saves, and Saved shows beside it) and the actions it may do by itself.
 */
export function AllowanceRow({ agentId, network, allowance, onSaved }: { agentId: string; network: Network; allowance: Allowance | null; onSaved?: () => void }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const prefs = usePrefs();
  const now = useNow(60_000);
  const base: Allowance = allowance ?? {
    agentId, network, mode: defaultMode(network), dailyBudget: 0, spentToday: 0, actions: [], resetsAt: '', updatedAt: '',
  };
  const [mode, setMode] = useState<AllowanceMode>(base.mode);
  const [actions, setActions] = useState<PlanKind[]>(base.actions.length || base.mode === 'auto' ? base.actions : network === 'mainnet' ? [] : ['site.publish', 'site.restore']);
  const budget = useAmountField(prefs.unit, base.dailyBudget ? budgetText(base.dailyBudget, prefs.unit) : '');
  const [saved, setSaved] = useState(false);
  const budgetLit = budget.text.trim() ? budget.lit : 0;
  const dirty = mode !== base.mode || (mode === 'auto' && (JSON.stringify(actions) !== JSON.stringify(base.actions) || budgetLit !== base.dailyBudget));
  const draft: Allowance = { ...base, mode, actions: mode === 'auto' ? actions : base.actions, dailyBudget: mode === 'auto' ? budgetLit ?? base.dailyBudget : base.dailyBudget };
  const use = budgetUse(base);
  useEffect(() => {
    if (!saved) return undefined;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!dirty || (mode === 'auto' && (budget.error || budgetLit === null))) return;
    try {
      await backend.setAllowance({ agentId, network, mode, dailyBudget: mode === 'auto' ? budgetLit ?? 0 : base.dailyBudget, actions: mode === 'auto' ? actions : base.actions });
      void qc.invalidateQueries({ queryKey: qk.allowances });
      void qc.invalidateQueries({ queryKey: qk.audit });
      void qc.invalidateQueries({ queryKey: qk.requests });
      setSaved(true);
      onSaved?.();
    } catch (err) {
      const error = BackendError.from(err);
      toast({
        title: 'Not saved',
        body: error.code === 'locked'
          ? 'Unlock the wallet first: letting an agent spend by itself on this network is sealed with your password.'
          : error.message,
        tone: 'danger',
      });
    }
  };
  return (
    <form className={cn('allowance', network === 'mainnet' && 'allowance--mainnet')} onSubmit={(e) => void save(e)}>
      <div className="allowance__head">
        <NetworkBadge network={network} />
        <p className="allowance__summary">{allowanceSummary(draft, prefs.unit)}</p>
        <Segmented<AllowanceMode>
          size="sm"
          label={`${NETWORK_LABEL[network]} mode`}
          value={mode}
          onChange={setMode}
          options={[{ value: 'ask', label: 'Ask me' }, { value: 'auto', label: 'By itself' }, { value: 'block', label: 'Off' }]}
        />
      </div>
      {mode === 'auto' && (
        <div className="allowance__body">
          <div className="allowance__budget">
            <label className="field__label" htmlFor={`budget-${agentId}-${network}`}>Daily budget</label>
            <div className="allowance__field">
              <AmountInput field={budget} id={`budget-${agentId}-${network}`} />
              {saved && !dirty && <span className="allowance__saved"><CheckIcon /> Saved</span>}
            </div>
            {budget.error && <span className="field__error">{budget.error}</span>}
            <Meter value={use.spent} max={draft.dailyBudget || 1} label="Spent today" />
            <span className="hint"><Amount lit={use.spent} /> spent today · {base.resetsAt ? resetsIn(base, now) : 'resets daily'}</span>
          </div>
          <fieldset className="allowance__actions">
            <legend className="field__label">May do by itself</legend>
            <div className="action-grid">
              {PLAN_KINDS.map((k) => (
                <label key={k} className="action-grid__item">
                  <Checkbox checked={actions.includes(k)} onCheckedChange={(v) => setActions(v ? [...actions, k] : actions.filter((x) => x !== k))} label={ACTION_WORDS[k]} />
                  <span>{ACTION_WORDS[k]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}
      {network === 'mainnet' && mode === 'auto' && (
        <Callout tone="danger">Real money: this agent could spend up to <Amount lit={draft.dailyBudget} /> a day on mainnet without asking.</Callout>
      )}
      {(dirty || (saved && mode !== 'auto')) && (
        <div className="allowance__save">
          {saved && !dirty ? <span className="allowance__saved"><CheckIcon /> Saved</span> : (
            <>
              <Button size="sm" onClick={() => {
                setMode(base.mode);
                setActions(base.actions);
                budget.setText(base.dailyBudget ? budgetText(base.dailyBudget, prefs.unit) : '');
              }}>Undo</Button>
              <Button size="sm" variant="primary" type="submit" disabled={mode === 'auto' && (!!budget.error || budgetLit === null)}>Save</Button>
            </>
          )}
        </div>
      )}
      <button type="submit" hidden aria-label="Save" />
    </form>
  );
}

// ---------------------------------------------------------------- audit

const OUTCOME: Record<AuditEntry['outcome'], { label: string; tone: 'final' | 'pending' | 'failed' | 'neutral' | 'accent' | 'outline' }> = {
  ok: { label: 'Done', tone: 'neutral' },
  auto: { label: 'By itself', tone: 'accent' },
  approved: { label: 'Approved', tone: 'final' },
  declined: { label: 'Declined', tone: 'failed' },
  refused: { label: 'Refused', tone: 'failed' },
  waiting: { label: 'Waiting', tone: 'pending' },
  error: { label: 'Error', tone: 'failed' },
  changed: { label: 'Changed', tone: 'outline' },
  replanned: { label: 'Planned again', tone: 'pending' },
};

function Audit() {
  const audit = useAudit();
  const agents = useAgents().data ?? NO_AGENTS;
  const dialogs = useDialogs();
  const [agent, setAgent] = useState('');
  const [q, setQ] = useState('');
  const name = (e: AuditEntry) => agents.find((a) => a.id === e.agentId)?.name ?? e.agentId;
  // strictly by time, newest first, whatever order they arrive in
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...(audit.data ?? [])]
      .sort((a, b) => b.at.localeCompare(a.at))
      .filter((e) => (!agent || e.agentId === agent) && (!t || e.summary.toLowerCase().includes(t) || e.tool.includes(t)));
  }, [audit.data, agent, q]);
  const columns = useMemo<ColumnDef<AuditEntry>[]>(() => [
    {
      id: 'at', header: 'Time', accessorFn: (e) => e.at,
      cell: ({ row }) => <span className="tabular" title={formatDateTime(row.original.at)}>{new Date(row.original.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} <span className="is-muted">{formatClock(row.original.at)}</span></span>,
      meta: { width: '150px' },
    },
    {
      id: 'who', header: 'Who', accessorFn: (e) => (e.by === 'you' ? 'You' : name(e)),
      cell: ({ row }) => {
        const e = row.original;
        return e.by === 'you'
          ? <span className="cell-stack"><span className="cell-main">You</span><span className="cell-sub">for {name(e)}</span></span>
          : <span>{name(e)}</span>;
      },
      meta: { width: '140px' },
    },
    {
      id: 'summary', header: 'What', accessorFn: (e) => e.summary,
      cell: ({ row }) => {
        const e = row.original;
        return (
          <span className="cell-stack">
            <span>{e.summary}</span>
            {e.replan && <span className="cell-sub mono">{e.replan.from.map((t) => shortId(t)).join(', ')} → {e.replan.to.map((t) => shortId(t)).join(', ')}</span>}
            {!e.replan && <span className="cell-sub mono">{e.tool}</span>}
          </span>
        );
      },
    },
    { id: 'net', header: 'Network', accessorFn: (e) => NETWORK_LABEL[e.network], meta: { width: '100px', muted: true, wide: true } },
    { id: 'amount', header: 'Amount', accessorFn: (e) => e.amount ?? 0, cell: ({ row }) => (row.original.amount ? <Amount lit={row.original.amount} /> : <span className="is-muted">–</span>), meta: { width: '140px', align: 'right', wide: true } },
    {
      id: 'outcome', header: 'Outcome', accessorFn: (e) => e.outcome,
      cell: ({ row }) => {
        const e = row.original;
        return (
          <span className="audit__outcome">
            <Badge tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].label}</Badge>
            {e.requestId && (
              <button type="button" className="linklike" onClick={(ev) => {
                ev.stopPropagation();
                dialogs.open({ kind: 'request', id: e.requestId! });
              }} aria-label={`The request: ${e.summary}`}>Request</button>
            )}
          </span>
        );
      },
      meta: { width: '190px' },
    },
    // oxlint-disable-next-line react/exhaustive-deps
  ], [agents, dialogs]);
  return (
    <div className="tab-table">
      <div className="tab-toolbar">
        <SearchField value={q} onChange={setQ} placeholder="Filter the log" label="Filter the audit log" />
        <Select size="sm" aria-label="Agent" value={agent} onChange={(e) => setAgent(e.target.value)} options={[{ value: '', label: 'All agents' }, ...agents.map((a) => ({ value: a.id, label: a.name }))]} />
        <span className="hint">{rows.length.toLocaleString('en-US')} entries, newest first. What you did is marked You.</span>
      </div>
      <DataTable
        label="Audit log" virtual dense data={rows} columns={columns} loading={audit.isPending} getRowId={(e) => e.id}
        onOpen={(e) => e.requestId && dialogs.open({ kind: 'request', id: e.requestId })}
      />
    </div>
  );
}

// ---------------------------------------------------------------- setup: the wizard

const CLIENTS: { id: AgentClient; name: string; note: string }[] = [
  { id: 'claude-desktop', name: 'Claude Desktop', note: 'The Claude app on this computer.' },
  { id: 'claude-code', name: 'Claude Code', note: 'Claude in a terminal or your editor.' },
  { id: 'cursor', name: 'Cursor', note: 'The editor, with its agent.' },
];

const WIZARD = ['Pick your agent', 'Add noshi to it', 'Wait for it to connect', 'Set its allowance', 'Try a request'];

function Setup() {
  const setup = useAgentSetup().data;
  const status = useStatus().data;
  const wallet = useWallet().data;
  const agents = useAgents({ poll: true }).data ?? NO_AGENTS;
  const requests = useRequests().data ?? [];
  const allowances = useAllowances().data ?? NO_ALLOWANCES;
  const dialogs = useDialogs();
  const [client, setClient] = useState<AgentClient>('claude-code');
  const [step, setStep] = useState(0);
  const [since] = useState(() => new Date().toISOString());
  if (!setup) return <SkeletonLines lines={8} />;
  const picked = CLIENTS.find((c) => c.id === client)!;
  const agent = agents.find((a) => a.client === client && !a.revoked);
  const connected = !!agent && agent.status !== 'disconnected';
  const network = status?.network ?? 'playground';
  const allowance = agent ? allowances.find((x) => x.agentId === agent.id && x.network === network) ?? null : null;
  const test = agent ? requests.find((r) => r.agentId === agent.id && r.createdAt >= since.replace(/\.\d{3}Z$/, 'Z')) : undefined;
  const server = { command: setup.command, args: setup.args, env: setup.env };
  // the server's name as `noshi agents connect` writes it (ni-core's MCP_SERVER), so the two ways never add it twice
  const json = JSON.stringify({ mcpServers: { 'new-internet': server } }, null, 2);
  const env = Object.entries(setup.env).map(([k, v]) => `-e ${k}=${v}`).join(' ');
  const cli = `claude mcp add --scope user ${env ? `${env} ` : ''}new-internet -- ${[setup.command, ...setup.args].join(' ')}`;
  const where = client === 'claude-desktop' ? '~/Library/Application Support/Claude/claude_desktop_config.json' : '~/.cursor/mcp.json (or .cursor/mcp.json in a project)';
  const next = () => setStep((s) => Math.min(WIZARD.length - 1, s + 1));
  return (
    <div className="wizard">
      <ol className="wizard__steps" aria-label="Connect an agent">
        {WIZARD.map((w, i) => (
          <li key={w} className={cn(i < step && 'is-done', i === step && 'is-current')} aria-current={i === step ? 'step' : undefined}>
            <button type="button" className="linklike" onClick={() => setStep(i)} disabled={i > step}>{i + 1}. {w}</button>
          </li>
        ))}
      </ol>
      <Panel title={`${step + 1}. ${WIZARD[step]}`} icon={<ActionIcon name="agents" />} className="wizard__box" footer={
        <div className="wizard__foot">
          {step > 0 && <Button onClick={() => setStep(step - 1)}>&lt; Back</Button>}
          <span className="spacer" />
          {step === 2 && !connected && <Button onClick={next}>Skip</Button>}
          {step < WIZARD.length - 1 && <Button variant="primary" onClick={next} disabled={step === 2 && !connected}>Continue &gt;</Button>}
          {step === WIZARD.length - 1 && <Button variant="primary" onClick={() => setQuery({ tab: 'requests' })}>Done</Button>}
        </div>
      }>
        {step === 0 && (
          <div className="form-stack">
            <p>Which agent should work with your names and sites? It plans through <span className="mono">{setup.command} mcp</span>; it never gets your keys.</p>
            <p className="hint">Codex, or any of these from a terminal: <span className="mono">{setup.command} agents connect codex --write</span> (or claude-code, claude-desktop, cursor) shows the change and makes it.</p>
            <OptionList<AgentClient>
              label="Agent"
              value={client}
              onChange={setClient}
              options={CLIENTS.map((c) => ({
                value: c.id, title: c.name, note: c.note, icon: <ActionIcon name="agents" size={32} />,
                aside: agents.some((a) => a.client === c.id && !a.revoked) ? 'connected before' : undefined,
              }))}
            />
          </div>
        )}
        {step === 1 && (
          <div className="form-stack">
            <p>Two lines. The first checks that <span className="mono">{setup.command}</span> answers on this computer; the second adds it to {picked.name}.</p>
            <Snippet title={`1. Check ${setup.command}`} where="In a terminal" code={`${setup.command} status`} note={`It prints the network (${NETWORK_LABEL[network]}) and the newest block.`} />
            {client === 'claude-code' ? (
              <Snippet title={`2. Add ${setup.command} to ${picked.name}`} where="In a terminal" code={cli} note="Or add the JSON below to a project's .mcp.json." />
            ) : (
              <Snippet title={`2. Add ${setup.command} to ${picked.name}`} where={where} code={json} note={client === 'claude-desktop' ? 'Save, then restart Claude Desktop.' : 'Cursor picks it up from Settings, MCP.'} />
            )}
          </div>
        )}
        {step === 2 && (
          <div className="form-stack">
            {connected ? (
              <Callout tone="ok" title={`${picked.name} is connected`}>
                {agent!.status === 'connected' ? 'It is talking to the app now.' : `It connected before, and was last seen ${relativeTime(agent!.lastSeenAt)}.`}
              </Callout>
            ) : (
              <Callout tone="info" title={`Waiting for ${picked.name}…`}>
                <p><span className="spinner" aria-hidden="true" /> {client === 'claude-code' ? 'Start Claude Code in a terminal' : `Restart ${picked.name}`}, and it shows up here as it connects.</p>
              </Callout>
            )}
          </div>
        )}
        {step === 3 && (
          <div className="form-stack">
            <p>
              What {picked.name} may do on {NETWORK_LABEL[network]} without asking. <b>Ask me</b> is where every agent starts:
              each spend waits for you under Requests.
            </p>
            {agent ? (
              <div className="allowance-rows allowance-rows--boxed">
                <AllowanceRow key={agent.id} agentId={agent.id} network={network} allowance={allowance} />
              </div>
            ) : (
              <p className="hint">Once {picked.name} has connected, its allowance is set here. Until then it can't spend at all.</p>
            )}
          </div>
        )}
        {step === 4 && (
          <div className="form-stack">
            <p>Ask {picked.name} something like this, and its request shows up here. Decline it, and nothing is spent.</p>
            <Snippet title={`Say to ${picked.name}`} where="In the chat" code={`Use ${setup.command} to plan a claim of a free name, and ask me before you spend anything.`} note="It plans the claim and asks; you see the whole plan first." />
            {test ? (
              <Callout tone="ok" title={`It works: ${picked.name} asked`} actions={<Button action="agents" onClick={() => dialogs.open({ kind: 'request', id: test.id })}>Review…</Button>}>
                {planTitle(test.plan)}.
              </Callout>
            ) : (
              <p className="hint"><span className="spinner" aria-hidden="true" /> Waiting for its request…{!wallet ? ' (A request needs a wallet: get your own name first.)' : ''}</p>
            )}
          </div>
        )}
      </Panel>
      <Panel title="What an agent can do" icon={<ActionIcon name="info" />}>
        <ul className="bullets">
          <li>Read: network status, names, sites, files, inscriptions, activity. Reads are always allowed and logged.</li>
          <li>Plan anything you can: claims, publishes, restores, inscriptions, payments. A plan signs nothing.</li>
          <li>Confirm a plan: by itself within its allowance; otherwise the plan waits for you under Requests.</li>
          <li>Never: see the recovery words or the keys, change its own allowance, or unlock the wallet.</li>
        </ul>
      </Panel>
    </div>
  );
}

function Snippet({ title, where, code, note }: { title: string; where: string; code: string; note: ReactNode }) {
  const { copied, copy } = useCopy();
  return (
    <Panel title={title} actions={<Button size="sm" action="copy" onClick={() => copy(code)}>{copied ? 'Copied' : 'Copy'}</Button>} flush>
      <div className="snippet">
        <p className="snippet__where mono">{where}</p>
        <pre className="snippet__code mono">{code}</pre>
        <p className="hint">{note}</p>
      </div>
    </Panel>
  );
}
