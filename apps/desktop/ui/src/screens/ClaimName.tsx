// ni-desktop-ui — claiming a name, in one dialog: type a name (or arrive with one from Find a name or a free name's
// page in the browser), see whether it is free and what it costs, Claim; then the same dialog walks the claim in plain
// steps (sign it, send it, wait for a block: then it is yours for good, as a name's first inscription holds it). It
// can be closed at any point: the claim carries on and the status bar follows it. Enter in the name field only looks
// the name up: only the Claim button (or ⌘↵) spends. Commit, reveal and txids are in Details.
//
// With no wallet yet (the name-first setup), the default button is Make It Mine: it makes a playground wallet on the
// spot, with play coins, and the same dialog then shows the cost and Claim. While the claim settles, it offers Start
// Your Homepage. On mainnet it says real money, in dollars too, and over Preferences' line asks for the password.

import { useMemo, useState } from 'react';
import type { Operation } from '../backend/types';
import { usePlatform } from '../app/platform';
import { aboutBlocks, formatAmount, formatLtcAbout } from '../lib/format';
import { cleanName, nameProblem, operationSteps, type Step } from '../lib/names';
import { claimEstimate } from '../lib/plan';
import { useBackend } from '../app/backend';
import { browseHref } from '../app/browse';
import { useLookup, useNames, useOperation, useSettings, useSites, useStatus, useTarget, useWallet } from '../app/data';
import { PlanCost, PlanCostPending, PlanDetails, PlanTrouble, RealMoneyBox, usePlanFlow, useRealMoney } from '../app/review';
import { navigate } from '../app/router';
import { useMakeItMine } from '../app/setup';
import { Dialog } from '../ui/dialog';
import { useDebounced } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { CheckIcon, PieIcon, StopIcon } from '../ui/icons/glyphs';
import { MonoId } from '../ui/ids';
import { Badge, Button, DetailsButton, Group, Segments, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';
import { useLinks } from './common';

/** The claim dialog. Without a name it starts with the name field. */
export function ClaimDialog({ name: initial, onClose }: { name?: string; onClose: () => void }) {
  const [text, setText] = useState(initial ?? '');
  const [op, setOp] = useState<{ op: Operation; name: string } | null>(null);
  if (op) return <ClaimWalk name={op.name} op={op.op} onClose={onClose} />;
  return <ClaimReview key={initial ?? ''} text={text} setText={setText} askName={!initial} onClose={onClose} onSent={(o, n) => setOp({ op: o, name: n })} />;
}

function ClaimReview({
  text, setText, askName, onClose, onSent,
}: { text: string; setText: (t: string) => void; askName: boolean; onClose: () => void; onSent: (op: Operation, name: string) => void }) {
  const backend = useBackend();
  const status = useStatus().data;
  const settings = useSettings().data;
  const wallet = useWallet();
  const toast = useToast();
  const slim = usePlatform().slim;
  const mine$ = useMakeItMine();
  const noWallet = wallet.data === null;
  // Enter looks the name up at once, instead of after a pause in typing; it never claims
  const [asked, setAsked] = useState<string | null>(null);
  const debounced = useDebounced(text, 250);
  const typed = asked === text ? text : debounced;
  const settled = typed === text;
  const problem = text.trim() ? nameProblem(text) : null;
  const name = problem ? null : cleanName(typed);
  const lookup = useLookup(name);
  const found = settled && name && lookup.data?.name === name ? lookup.data : null;
  const available = found?.state === 'available';
  const taken = found && found.state !== 'available' && found.state !== 'yours' && found.state !== 'claiming' ? found.name : null;
  const holder = useTarget(taken).data?.owner;
  const hasWallet = !!wallet.data;
  const make = useMemo(
    () => (available && name && hasWallet ? (feeRate?: number) => backend.planNameClaim({ name, ...(feeRate ? { feeRate } : {}) }) : null),
    [available, name, backend, hasWallet],
  );
  const flow = usePlanFlow(make, available && name && hasWallet ? name : '');
  const money = useRealMoney(flow.plan, flow.error);
  const [details, setDetails] = useState(false);
  const blockSeconds = status?.blockSeconds ?? 150;
  const explorer = settings && status && !status.demo ? settings.endpoints[status.network].explorer : null;
  const shown = name ?? (cleanName(text) || '');
  const title = shown ? `Claim ${shown}` : 'Claim a name';
  const yoursIn = aboutBlocks(1, blockSeconds);
  const quote = status && settings ? formatLtcAbout(claimEstimate(status, settings.fees.postage)) : null;
  const isWebLive = (import.meta.env as Record<string, string | undefined>).VITE_WEB_LIVE === '1' && !('__TAURI_INTERNALS__' in window);
  const hasExt = typeof window !== 'undefined' && Boolean((window as unknown as { noshi?: unknown }).noshi);

  const claim = async () => {
    if (!name || !money.ready) return;
    const op = await flow.confirm({ passphrase: money.passphrase });
    if (!op) return;
    toast({ title: 'Claim sent', body: `${name} is on its way. ${slim ? 'Activity' : 'The status bar'} follows it.`, tone: 'ok', icon: 'claim' });
    onSent(op, name);
  };

  const mine = found?.state === 'yours' || found?.state === 'claiming';

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      titleIcon="claim"
      icon={<ActionIcon name="claim" size={32} />}
      description={
        <>
          <h3>{title}</h3>
          {available && noWallet ? (
            <p>
              Your own name on Litecoin, with no yearly fee. Connect your wallet to review the exact network fee. Nothing is spent until you click Claim.
            </p>
          ) : available ? (
            <p>Your own name, with no yearly fee. It's yours once your claim is in a block, in {yoursIn}. Nothing is sent until you click Claim.</p>
          ) : (
            <p>A name like maya.ltc. Any ending works except the web's own (.com, .org…). Whoever claims a name first holds it.</p>
          )}
        </>
      }
      footerStart={flow.plan && <DetailsButton open={details} onToggle={() => setDetails(!details)} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {mine ? (
            <Button variant="primary" action="names" onClick={() => {
              onClose();
              navigate(`/names/${encodeURIComponent(found.name)}`);
            }}>Open {found.name}</Button>
          ) : noWallet ? (
            <Button variant="primary" action="wallet" disabled={!available || !name} loading={mine$.busy} onClick={() => name && void mine$.make(name, () => {})}>
              {isWebLive ? (hasExt ? 'Connect Wallet' : 'Get Chrome Wallet →') : 'Set Up Wallet…'}
            </Button>
          ) : (
            <Button variant="primary" action="claim" onClick={() => void claim()} disabled={!flow.canConfirm || !money.ready} loading={flow.phase === 'confirming'}>{money.verb('Claim')}</Button>
          )}
        </>
      }
    >
      <div className="claim-dialog">
        {askName && (
          <form
            className="claim-dialog__field"
            onSubmit={(e) => {
              e.preventDefault();
              setAsked(text);
            }}
          >
            <label htmlFor="claim-name">Name:</label>
            <TextInput
              id="claim-name"
              data-autofocus=""
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="yourname.ltc"
              spellCheck={false}
              autoCapitalize="none"
              invalid={!!problem}
              suffix={text && !text.includes('.') ? <span className="input__unit">.ltc</span> : undefined}
            />
          </form>
        )}
        {problem && <p className="field__error">{problem}</p>}

        {name && !problem && (
          <div className="verdict" aria-live="polite">
            {!found ? (
              <p className="verdict__line is-muted"><span className="spinner" aria-hidden="true" /> Looking up {name}…</p>
            ) : available ? (
              askName ? <p className="verdict__line verdict__line--free"><CheckIcon /> <b className="verdict__name">{name}</b> is available.</p> : null
            ) : mine ? (
              <p className="verdict__line"><CheckIcon /> <b className="verdict__name">{name}</b> is already yours{found.state === 'claiming' ? ', on its way' : ''}.</p>
            ) : (
              <div className="verdict__taken">
                <p className="verdict__line">
                  <StopIcon size={14} /> <b className="verdict__name">{name}</b> is taken.
                  {' '}<a href={browseHref(name)} onClick={onClose}>Go to {name}</a>
                </p>
                {holder?.name && holder.name !== name && <p className="hint">It belongs to {holder.name}.</p>}
                <p className="hint">The first to claim a name holds it. Try another ending:</p>
                <Alternatives label={name.split('.')[0]!} current={name} onPick={setText} />
              </div>
            )}
          </div>
        )}

        {available && noWallet && quote && (
          <p className="claim-dialog__quote">
            About <b>{quote} LTC</b>, once: the Litecoin network fee, plus postage that stays with the name.
          </p>
        )}
        {available && hasWallet && (
          <>
            <RealMoneyBox money={money} plan={flow.plan} error={flow.error} onSubmit={() => void claim()} />
            <PlanTrouble flow={flow} />
            {flow.plan ? <PlanCost plan={flow.plan} onTip={flow.setTip} /> : !flow.error && <PlanCostPending />}
            {flow.plan && details && <PlanDetails plan={flow.plan} fee={flow.fee} onFee={flow.setFee} explorer={explorer} />}
          </>
        )}
        {!name && !problem && settings && status && (
          <p className="hint">
            No yearly fee: about {quote} LTC once. That&apos;s the network fee, and
            {' '}{formatAmount(settings.fees.postage)} of postage that stays with the name.
          </p>
        )}
      </div>
    </Dialog>
  );
}

function Alternatives({ label, current, onPick }: { label: string; current: string; onPick: (n: string) => void }) {
  const options = [`${label}.ltc`, `${label}.litecoin`, `${label}.lits`, `${label}1.ltc`].filter((x) => x !== current).slice(0, 3);
  return (
    <div className="alts">
      {options.map((o) => <Alternative key={o} name={o} onPick={onPick} />)}
    </div>
  );
}

function Alternative({ name, onPick }: { name: string; onPick: (n: string) => void }) {
  const lookup = useLookup(name).data;
  return (
    <button type="button" className="btn btn--sm alt" onClick={() => onPick(name)}>
      {name}
      {lookup && (lookup.state === 'available' ? <Badge tone="final" size="sm">Free</Badge> : <Badge size="sm">Taken</Badge>)}
    </button>
  );
}

// ---------------------------------------------------------------- after Claim: the walk to its block

const PLAIN: Record<string, string> = {
  sign: 'Sign your claim',
  send: 'Send it',
  block: 'Wait for a block: then it is yours',
};

/** Where a claim is, in plain steps, and how far along (0 to 1). It is yours once it is in a block. */
export function useClaimProgress(name: string, operationId: string | null): {
  steps: Step[];
  part: number;
  yours: boolean;
  failed: boolean;
} | null {
  const names = useNames().data;
  const status = useStatus().data;
  const n = names?.find((x) => x.name === name);
  const op = useOperation(n?.operationId ?? operationId).data;
  if (!status) return null;
  const yours = n?.state === 'registered';
  const state = yours ? 'final' : op?.operation.state ?? 'revealed';
  // an operation's steps up to its block: a name needs no more
  const steps = operationSteps({ state }, status.height, status.blockSeconds).filter((s) => s.key !== 'final');
  const failed = state === 'failed' || state === 'stuck';
  const part = yours ? 1 : steps.filter((s) => s.status === 'done').length / steps.length;
  return { steps, part, yours, failed };
}

/** The plain checklist of a claim on its way, with its meter: the claim dialog's walk, and the Names inspector. */
export function ClaimChecklist({ name, operationId }: { name: string; operationId: string | null }) {
  const progress = useClaimProgress(name, operationId);
  if (!progress) return null;
  const { steps, part } = progress;
  return (
    <div className="walk">
      <ol className="walk__steps" aria-label={`Claim of ${name}`}>
        {steps.map((s) => (
          <li key={s.key} className={`walk__step walk__step--${s.status}`} aria-current={s.status === 'current' ? 'step' : undefined}>
            <span className="walk__mark" aria-hidden="true">
              {s.status === 'done' ? <CheckIcon /> : s.status === 'failed' ? <StopIcon size={14} /> : s.status === 'current' ? <PieIcon part={part} tone="amber" /> : null}
            </span>
            <span className="walk__label">{PLAIN[s.key] ?? s.label}<span className="sr-only">{` (${s.status})`}</span></span>
            <span className="walk__detail">{walkDetail(s)}</span>
          </li>
        ))}
      </ol>
      <div className="walk__meter">
        <Segments part={part} count={20} label="How far the claim is" className="segments--wide" />
      </div>
    </div>
  );
}

function ClaimWalk({ name, op, onClose }: { name: string; op: Operation; onClose: () => void }) {
  const progress = useClaimProgress(name, op.id);
  const detail = useOperation(op.id).data;
  const sites = useSites().data;
  const links = useLinks();
  const [details, setDetails] = useState(false);
  if (!progress) return null;
  const { steps, yours, failed } = progress;
  const title = yours ? `${name} is yours` : failed ? `${name} wasn't claimed` : `Claiming ${name}`;
  // while it settles, the homepage can be started: it's ready to publish when the name is
  const homeless = !!sites && !sites.some((x) => x.name === name);
  const startHome = () => {
    onClose();
    navigate('/sites/new', { for: name });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      titleIcon="claim"
      icon={<ActionIcon name={yours ? 'names' : 'claim'} size={32} />}
      description={
        <>
          <h3>{title}</h3>
          <p>
            {yours
              ? 'It is yours for good: nobody can take it, and there is nothing to renew. Point it at a site whenever you like.'
              : failed
                ? detail?.operation.error ?? 'Something stopped the claim. Activity has what happened.'
                : `You can close this: the claim carries on by itself, and Activity shows how far it is. It is yours once it is in a block.${homeless ? ' You can make its site now, ready to publish when the name is yours.' : ''}`}
          </p>
        </>
      }
      footerStart={<DetailsButton open={details} onToggle={() => setDetails(!details)} />}
      footer={
        yours ? (
          <>
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" action="names" onClick={() => {
              onClose();
              navigate(`/names/${encodeURIComponent(name)}`);
            }}>Open {name}</Button>
          </>
        ) : homeless && !failed ? (
          <>
            <Button action="new-site" onClick={startHome}>Make a Site for It</Button>
            <Button variant="primary" onClick={onClose}>Close</Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>Close</Button>
        )
      }
    >
      <div className="walk-dialog">
        <ClaimChecklist name={name} operationId={op.id} />
        {details && (
          <Group label="Details">
            <dl className="props">
              {steps.map((s) => (
                <div className="props__row" key={s.key}><dt>{s.label}</dt><dd>{s.detail || '–'}</dd></div>
              ))}
              {(detail?.operation.txids ?? op.txids).map((t, i) => (
                <div className="props__row" key={t}><dt>{i === 0 ? 'Commit txid' : 'Reveal txid'}</dt><dd><MonoId value={t} href={links.tx(t)} /></dd></div>
              ))}
            </dl>
          </Group>
        )}
      </div>
    </Dialog>
  );
}

/** A step's detail in plain words: block numbers wait in Details. */
function walkDetail(s: Step): string {
  if (s.status === 'done') return 'Done';
  if (s.status === 'failed') return 'Stopped';
  if (s.status === 'upcoming') return '';
  if (s.key === 'block') return s.detail.replace('~', 'about ');
  return 'Now';
}
