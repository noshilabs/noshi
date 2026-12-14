// ni-desktop-ui — a Plan, readable: the review sheet before every spend and an agent's approval request show it the
// same way. Plain first (what it does, what it costs, how long), then Details: the fee rate, the inscriptions, the
// files reused, each transaction's inputs and outputs, and the raw plan.

import type { ReactNode } from 'react';
import type { Plan, PlanInput, PlanOutput } from '../backend/types';
import { NETWORK_LABEL } from '../lib/allowance';
import { formatBytes, formatFeeRate, formatVsize, plural, shortDuration } from '../lib/format';
import { kindLabel, planProblems, planSecondsLeft, planTitle, planTotals, tipNote } from '../lib/plan';
import { shortType } from '../lib/paths';
import { Amount } from './amount';
import { useNow } from './hooks';
import { MonoId } from './ids';
import { Badge, Callout, Details, NetworkBadge } from './primitives';
import { usePrefs } from './prefs';

const INPUT_WORDS: Record<PlanInput['kind'], string> = { coin: 'Coin', parent: 'Inscription (parent)', commit: 'Commit output' };
const OUTPUT_WORDS: Record<PlanOutput['kind'], string> = {
  postage: 'Postage (inscriptions)', change: 'Change', tip: 'Tip', payment: 'Payment', commit: 'Commit output',
  runestone: 'Runestone',
};

function countdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PlanView({
  plan, blockSeconds, feeSlot, explorer, defaultOpen,
}: {
  plan: Plan;
  blockSeconds: number;
  /** A fee control that plans again at another rate. */
  feeSlot?: ReactNode;
  /** Base URL of the explorer, for links. */
  explorer?: string | null;
  defaultOpen?: boolean;
}) {
  const prefs = usePrefs();
  const now = useNow(1000);
  const totals = planTotals(plan);
  const problems = planProblems(plan);
  const left = planSecondsLeft(plan, now);
  const [, ...lines] = plan.summary;
  const mainnet = plan.network === 'mainnet';
  const link = (kind: 'output' | 'address', v: string) => (explorer ? `${explorer}/${kind}/${v}` : null);

  return (
    <div className="plan">
      <div className="plan__head">
        <div className="plan__kicker">
          <NetworkBadge network={plan.network} />
          <span>{kindLabel(plan.kind)}</span>
          {left !== null && (
            <span className="plan__expiry tabular" title="A plan expires when its coins or the chain change">
              {left > 0 ? `Valid for ${countdown(left)}` : 'Expired'}
            </span>
          )}
        </div>
        <h3 className="plan__title">{planTitle(plan)}</h3>
        {lines.length > 0 && (
          <div className="plan__summary">
            {lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </div>
        )}
      </div>

      {mainnet && (
        <Callout tone="danger" title="Mainnet: this spends real money">
          <Amount lit={totals.spend} /> leaves your wallet once you confirm. It can't be undone.
        </Callout>
      )}

      {problems.length > 0 && (
        <Callout tone="danger" title="This plan doesn't add up, so it can't be confirmed">
          {problems.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </Callout>
      )}

      <div className="ledger" aria-label="Cost">
        {totals.payment > 0 && (
          <Row label="Amount" note="To the recipient" lit={totals.payment} />
        )}
        <Row label="Network fee" note={`${formatFeeRate(plan.feeRate)} · ${formatVsize(totals.vsize)}`} lit={plan.fees.network} />
        {plan.fees.postage > 0 && <Row label="Postage" note="Stays with your inscriptions" lit={plan.fees.postage} />}
        {plan.fees.tip > 0 && <Row label="Tip" note={tipNote(plan)} lit={plan.fees.tip} />}
        <div className="ledger__row ledger__row--total">
          <span className="ledger__label">Total from your balance</span>
          <span className="ledger__value">
            <Amount lit={totals.spend} />
            {prefs.advanced && prefs.unit === 'ltc' && (
              <span className="ledger__sub mono">
                {totals.spend.toLocaleString('en-US')} lit
              </span>
            )}
          </span>
        </div>
      </div>

      <div className="facts">
        <Fact label="Takes" value={`${plural(plan.blocks, 'block')} · ${shortDuration(plan.blocks * blockSeconds)}`} />
        <Fact label="Network" value={NETWORK_LABEL[plan.network]} />
        <Fact
          label="Inscriptions"
          value={totals.inscriptions ? `${totals.inscriptions}, ${formatBytes(totals.bytes)}` : 'None'}
        />
      </div>

      <Details aside={`${plural(plan.txs.length, 'transaction')} · ${formatFeeRate(plan.feeRate)}`} defaultOpen={defaultOpen}>
        {feeSlot}

        {plan.inscriptions.length > 0 && (
          <section className="plan__section">
            <h4 className="plan__section-title">Inscriptions</h4>
            <div className="panel">
              <table className="table table--dense">
                <colgroup>
                  <col style={{ width: '44px' }} />
                  <col />
                  <col style={{ width: '64px' }} />
                  <col style={{ width: '76px' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">What</th>
                    <th scope="col">Type</th>
                    <th scope="col" className="is-num">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.inscriptions.map((ins, i) => (
                    <tr key={i}>
                      <td className="mono is-muted">i{ins.index}</td>
                      <td>
                        <div className="cell-stack">
                          <span>{ins.path ?? (ins.op ? `${ins.op} op` : 'Inscription')}</span>
                          {ins.parent && (
                            <span className="cell-sub">
                              child of <MonoId value={ins.parent} copy={false} />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="is-muted">{shortType(ins.contentType)}</td>
                      <td className="is-num">{formatBytes(ins.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {plan.reused.length > 0 && (
          <section className="plan__section">
            <h4 className="plan__section-title">Reused, already on-chain ({plan.reused.length})</h4>
            <ul className="plan__reused">
              {plan.reused.map((r) => (
                <li key={r.path}>
                  <span className="mono">{r.path}</span>
                  <MonoId value={r.id} />
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="plan__section">
          <h4 className="plan__section-title">Transactions</h4>
          {plan.txs.map((tx, i) => (
            <div className="tx" key={i}>
              <div className="tx__head">
                <Badge tone="outline">{tx.role}</Badge>
                <span className="tx__meta">
                  {formatVsize(tx.vsize)} · fee {tx.fee.toLocaleString('en-US')} lit
                </span>
              </div>
              <div className="tx__io">
                <div className="tx__side">
                  <div className="tx__side-label">Inputs</div>
                  {tx.inputs.map((x, j) => (
                    <div className="tx__line" key={j}>
                      <MonoId value={x.outpoint} href={link('output', x.outpoint)} />
                      <Amount lit={x.value} unit="lit" />
                      <span className="tx__kind">{INPUT_WORDS[x.kind]}</span>
                    </div>
                  ))}
                </div>
                <div className="tx__side">
                  <div className="tx__side-label">Outputs</div>
                  {tx.outputs.map((o, j) => (
                    <div className="tx__line" key={j}>
                      <MonoId value={o.address} href={link('address', o.address)} />
                      <Amount lit={o.value} unit="lit" />
                      <span className="tx__kind">{OUTPUT_WORDS[o.kind]}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </section>

        <section className="plan__section">
          <h4 className="plan__section-title">Raw plan</h4>
          <pre className="raw mono">{JSON.stringify(plan, null, 2)}</pre>
        </section>
      </Details>
    </div>
  );
}

function Row({ label, note, lit }: { label: string; note?: string | undefined; lit: number }) {
  return (
    <div className="ledger__row">
      <span className="ledger__label">
        {label}
        {note && <span className="ledger__note">{note}</span>}
      </span>
      <Amount lit={lit} />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="facts__item">
      <span className="facts__label">{label}</span>
      <span className="facts__value" title={typeof value === 'string' ? value : undefined}>
        {value}
      </span>
    </div>
  );
}
