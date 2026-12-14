// Plans for the tests: a claim (commit and reveal, postage and a tip) and a send.

import type { Plan } from '../backend/types';

const ME = 'rltc1pme';
const OTHER = 'rltc1pother';
const TIP = 'rltc1ptip';
const T = 'a'.repeat(64);
const U = 'b'.repeat(64);

/** A claim: a commit from one coin with change and a tip, then a reveal with postage. */
export function claimPlan(): Plan {
  return {
    id: 'plan-1',
    kind: 'name.claim',
    network: 'playground',
    summary: ['Claim zed.ltc', 'Two transactions a block apart.'],
    feeRate: 2,
    inscriptions: [{ index: 0, contentType: 'application/json', bytes: 39, op: 'name' }],
    reused: [],
    txs: [
      {
        role: 'commit', vsize: 154, fee: 308,
        inputs: [{ outpoint: `${T}:0`, value: 1_000_000, address: ME, kind: 'coin' }],
        outputs: [
          { address: 'rltc1pcommit', value: 10_300, kind: 'commit' },
          { address: ME, value: 987_392, kind: 'change' },
          { address: TIP, value: 2_000, kind: 'tip' },
        ],
      },
      {
        role: 'reveal', vsize: 150, fee: 300,
        inputs: [{ outpoint: `${U}:0`, value: 10_300, address: 'rltc1pcommit', kind: 'commit' }],
        outputs: [
          { address: ME, value: 10_000, kind: 'postage' },
        ],
      },
    ],
    fees: { network: 608, postage: 10_000, tip: 2_000, total: 12_608 },
    payments: [{ kind: 'tip', address: TIP, amount: 2_000, tx: 0, vout: 2 }],
    blocks: 1,
    expiresAt: '2026-10-31T12:10:00Z',
  };
}

export function sendPlan(): Plan {
  return {
    id: 'plan-2', kind: 'send', network: 'mainnet', summary: ['Send 0.01 LTC'], feeRate: 1,
    inscriptions: [], reused: [],
    txs: [{
      role: 'send', vsize: 140, fee: 140,
      inputs: [
        { outpoint: `${T}:1`, value: 600_000, address: ME, kind: 'coin' },
        { outpoint: `${T}:2`, value: 500_000, address: ME, kind: 'coin' },
      ],
      outputs: [
        { address: OTHER, value: 1_000_000, kind: 'payment' },
        { address: ME, value: 99_860, kind: 'change' },
      ],
    }],
    fees: { network: 140, postage: 0, tip: 0, total: 1_000_140 },
    blocks: 1,
  };
}
