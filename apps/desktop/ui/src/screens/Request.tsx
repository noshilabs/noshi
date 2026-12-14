// ni-desktop-ui — an agent's request, as a dialog: what it asks in plain words (its own note, why it waits for you),
// what it costs, Approve or Decline. Details holds the exact plan the agent made: the speed, the steps and the raw
// transactions. Approving signs that exact plan; the agent never sees the keys.
//
// A request that went out of date while it waited (a coin it spends is gone, or the site has a newer version than the
// one it was planned on) says so before anyone acts, shows what Approve would change against the newest version, and
// offers Ask <agent> to Redo It instead of Approve. A decided request shows its history: asked, planned again,
// decided. On mainnet it says real money, and asks for the password over Preferences' line.

import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { type AgentRequest, type AuditEntry, BackendError } from '../backend/types';
import { formatAmount, formatClock, relativeTime } from '../lib/format';
import { shortId } from '../lib/ids';
import { planTitle, planTotals } from '../lib/plan';
import { planChanges } from '../lib/requests';
import { useBackend } from '../app/backend';
import { qk, useAgents, useAudit, useRequests, useSettings, useStatus, useVersions } from '../app/data';
import { PlanCost, PlanDetails, RealMoneyBox, useRealMoney } from '../app/review';
import { navigate } from '../app/router';
import { useBusyWhile } from '../app/status';
import { Dialog } from '../ui/dialog';
import { useNow } from '../ui/hooks';
import { KIND_ACTION, KindIcon } from '../ui/icons/actions';
import { Button, Callout, DetailsButton } from '../ui/primitives';
import { useToast } from '../ui/toast';

/** "Publish version 4 of Home page?" */
export const requestQuestion = (r: AgentRequest): string => `${planTitle(r.plan)}?`;

/**
 * The plain sentence under the question: the agent's note, the cost, and why it waits. A request waiting while its
 * allowance now covers it (a budget raised after it asked) still waits for you, so it says that, not that it fits.
 */
export function requestWords(r: AgentRequest): string {
  const cost = formatAmount(planTotals(r.plan).spend);
  const why = r.reason.startsWith('It costs')
    ? r.reason.replace(/^It costs [^,]+, /, 'That is ').replace(/\.$/, ', so it waits for you.')
    : r.state === 'waiting' && r.reason.startsWith("Within today's budget")
      ? 'It fits today\'s budget now, but it asked before that, so it waits for you to approve it.'
      : r.reason;
  return [r.note, `It costs ${cost}.`, why].filter(Boolean).join(' ');
}

/** Approve, Decline and Redo, with what each says when done. `onDone` runs after an approval or a decline. */
export function useRequestActions(r: AgentRequest | undefined, onDone?: () => void) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const agents = useAgents().data;
  const who = agents?.find((a) => a.id === r?.agentId)?.name ?? 'The agent';
  const [busy, setBusy] = useState<'approve' | 'decline' | 'redo' | null>(null);
  const [error, setError] = useState<BackendError | null>(null);
  useBusyWhile(busy !== null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.requests });
    void qc.invalidateQueries({ queryKey: qk.audit });
  };
  const approve = async (passphrase?: string) => {
    if (!r) return;
    setBusy('approve');
    setError(null);
    try {
      const op = await backend.approveRequest({ id: r.id, ...(passphrase ? { passphrase } : {}) });
      refresh();
      toast({ title: 'Approved', body: `${planTitle(r.plan)}. Follow it in Activity.`, tone: 'ok', icon: KIND_ACTION[r.plan.kind], action: { label: 'Activity', onClick: () => navigate(`/activity/${op.id}`) } });
      onDone?.();
    } catch (e) {
      const err = BackendError.from(e);
      refresh();
      if (err.code === 'passphrase') setError(err);
      else toast(err.code === 'expired' ? { title: 'Worked out again', body: err.message } : { title: 'Not approved', body: err.message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };
  const decline = async () => {
    if (!r) return;
    setBusy('decline');
    try {
      await backend.declineRequest({ id: r.id });
      refresh();
      toast({ title: 'Declined', body: `${who} is told no. Nothing is spent.`, icon: 'decline' });
      onDone?.();
    } catch (e) {
      toast({ title: 'Not declined', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };
  const redo = async () => {
    if (!r) return;
    setBusy('redo');
    try {
      await backend.redoRequest({ id: r.id });
      refresh();
      toast({ title: `Asked ${who} to redo it`, body: 'Its new plan shows here as soon as it is made.', icon: 'agents' });
    } catch (e) {
      toast({ title: "Couldn't ask", body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };
  return { who, busy, error, approve, decline, redo };
}

/**
 * An out-of-date request: why, what Approve would change against the site's newest version (for a publish), and the
 * way on: Ask <agent> to Redo It. While the agent plans again, it says so.
 */
export function StaleNote({ r, who, onRedo, busy }: { r: AgentRequest; who: string; onRedo: () => void; busy: boolean }) {
  const versions = useVersions(r.stale?.reason === 'head' ? r.site ?? null : null).data;
  const head = r.stale?.head ? versions?.find((v) => v.number === r.stale!.head) : undefined;
  const changes = useMemo(() => (head ? planChanges(r.plan, head.tree) : []), [head, r.plan]);
  if (r.redoing) {
    return (
      <Callout tone="info" title={`${who} is planning it again`}>
        <p><span className="spinner" aria-hidden="true" /> On what is there now. The new plan shows here, to approve or decline.</p>
      </Callout>
    );
  }
  if (!r.stale) return null;
  return (
    <Callout
      tone="warn"
      title="Out of date"
      actions={<Button variant="primary" action="agents" loading={busy} onClick={onRedo}>{`Ask ${who} to Redo It${r.stale.head ? ` on Version ${r.stale.head}` : ''}`}</Button>}
    >
      <p>{r.stale.detail}</p>
      {head && changes.length > 0 && (
        <div className="stale__diff">
          <p className="stale__lead">Against version {head.number}{head.message ? ` (“${head.message}”)` : ''}, Approve would:</p>
          <ul className="stale__changes">
            {changes.map((c) => (
              <li key={c.path} className={`stale__change stale__change--${c.change.replace(' ', '-')}`}>
                <span className="stale__verb">{c.change === 'puts back' ? 'put back an older copy of' : c.change === 'replaces' ? 'replace your copy of' : c.change === 'adds' ? 'add' : 'remove'}</span>{' '}
                <span className="mono">{c.path}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Callout>
  );
}

const STEP_WORDS: Partial<Record<AuditEntry['outcome'], string>> = {
  waiting: 'Asked', approved: 'Approved', declined: 'Declined', replanned: 'Planned again', ok: 'Planned', changed: 'Changed',
};

/** A decided request's history from the audit log: asked, planned again (with both plans' txids), decided. */
export function RequestHistory({ r }: { r: AgentRequest }) {
  const audit = useAudit().data;
  const agents = useAgents().data;
  // oldest first; the log is newest first, so within the same second its order reversed is the order things happened
  const steps = (audit ?? []).filter((e) => e.requestId === r.id).reverse().sort((a, b) => a.at.localeCompare(b.at));
  if (!steps.length) return null;
  return (
    <ol className="req-history" aria-label="What happened">
      {steps.map((e) => (
        <li key={e.id}>
          <span className="req-history__at">{formatClock(e.at)}</span>
          <span>
            <b>{e.by === 'you' ? 'You' : agents?.find((a) => a.id === e.agentId)?.name ?? 'The agent'}</b>{' '}
            {e.summary.replace(/^You /, '').replace(/^(Asked|Planned)/, (m) => m.toLowerCase())}
            {e.replan && <span className="req-history__tx mono"> {e.replan.from.map((t) => shortId(t)).join(', ')} → {e.replan.to.map((t) => shortId(t)).join(', ')}</span>}
          </span>
          <span className="is-muted">{STEP_WORDS[e.outcome] ?? ''}</span>
        </li>
      ))}
    </ol>
  );
}

export function RequestDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const requests = useRequests().data;
  const status = useStatus().data;
  const settings = useSettings().data;
  const now = useNow(10_000);
  const [details, setDetails] = useState(false);
  const r = requests?.find((x) => x.id === id);
  const act = useRequestActions(r, onClose);
  const money = useRealMoney(r?.plan ?? null, act.error);
  const explorer = settings && status && !status.demo ? settings.endpoints[status.network].explorer : null;
  const waiting = r?.state === 'waiting';
  const blocked = !!r?.stale || !!r?.redoing;
  const approve = () => {
    if (blocked || !money.ready) return;
    void act.approve(money.passphrase);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${act.who} asks`}
      titleIcon="agents"
      icon={r ? <KindIcon kind={r.plan.kind} size={32} /> : undefined}
      description={
        r ? (
          <>
            <h3>{requestQuestion(r)}</h3>
            <p>{requestWords(r)}</p>
            <p className="hint">Asked {relativeTime(r.createdAt, now)}. Approving sends this exact plan; {act.who} never sees your keys.</p>
          </>
        ) : (
          <p>This request is gone.</p>
        )
      }
      footerStart={r && <DetailsButton open={details} onToggle={() => setDetails(!details)} />}
      footer={
        waiting ? (
          <>
            <Button action="decline" onClick={() => void act.decline()} loading={act.busy === 'decline'} disabled={act.busy !== null}>Decline</Button>
            <Button onClick={onClose} disabled={act.busy !== null}>Not Now</Button>
            <Button variant={blocked ? 'secondary' : 'primary'} action="approve" onClick={approve} loading={act.busy === 'approve'} disabled={act.busy !== null || blocked || !money.ready}>
              {money.verb('Approve')}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>Close</Button>
        )
      }
    >
      {r && (
        <div className="request-dialog">
          {!waiting && (
            <Callout tone={r.state === 'approved' ? 'ok' : 'info'} title={`${r.state[0]!.toUpperCase()}${r.state.slice(1)}${r.decidedAt ? `, ${relativeTime(r.decidedAt, now)}` : ''}`}>
              <RequestHistory r={r} />
            </Callout>
          )}
          {waiting && <StaleNote r={r} who={act.who} busy={act.busy === 'redo'} onRedo={() => void act.redo()} />}
          {waiting && <RealMoneyBox money={money} plan={r.plan} error={act.error} onSubmit={approve} />}
          <PlanCost plan={r.plan} />
          {details && <PlanDetails plan={r.plan} fixed explorer={explorer} />}
        </div>
      )}
    </Dialog>
  );
}
