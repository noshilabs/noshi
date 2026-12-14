// The status bar's line: what is on its way and how far, in plain words.

import { describe, expect, it } from 'vitest';
import type { ChainStatus, Name, Operation } from '../backend/types';
import { statusLine } from './status';

const status = (over: Partial<ChainStatus> = {}): ChainStatus => ({
  network: 'playground', height: 100, indexedHeight: 100, tipAt: '2026-10-31T09:00:00Z', blockSeconds: 60, sync: 'synced',
  endpoints: [], inFlight: 0, fees: { slow: 1, normal: 2, fast: 5, minimum: 1 }, version: '0.1.0', ...over,
});

const name = (over: Partial<Name>): Name => ({
  name: 'lab.ltc', state: 'registered', registrationId: 'r', owner: 'o', site: null, records: {}, revealHeight: null,
  operationId: null, updatedAt: '2026-10-31T09:00:00Z', ...over,
});

const op = (over: Partial<Operation>): Operation => ({
  id: 'op', kind: 'site.publish', state: 'committed', txids: [], createdAt: '2026-10-31T09:00:00Z',
  updatedAt: '2026-10-31T09:00:00Z', ...over,
});

describe('the status line', () => {
  it('says a claim waits for its block, and how many more are on their way', () => {
    const line = statusLine({
      status: status(),
      names: [name({ name: 'notes.lits', state: 'claiming' }), name({ name: 'done.ltc' })],
      ops: [op({ id: 'p', site: 's1' })],
      siteTitle: () => 'Home page',
    });
    expect(line).toEqual({ text: 'notes.lits: claim sent, waiting for a block (and 1 more)', progress: 0.5, kind: 'name.claim' });
  });

  it('words other operations by their step', () => {
    const line = statusLine({ status: status(), names: [], ops: [op({ site: 's1', state: 'committed' })], siteTitle: () => 'Home page' });
    expect(line).toEqual({ text: 'Publish Home page: sent, waiting for a block', progress: 0.35, kind: 'site.publish' });
  });

  it('points at a stuck operation, then the connection, then says Done', () => {
    expect(statusLine({ status: status(), names: [], ops: [op({ kind: 'inscribe', state: 'stuck' })] }).text).toBe('An upload of files is stuck. Open Activity to help it along.');
    expect(statusLine({ status: status({ sync: 'syncing', indexedHeight: 90 }), names: [], ops: [] })).toEqual({ text: 'Catching up: block 90 of 100', progress: 0.9, kind: null });
    expect(statusLine({ status: status(), names: [name({})], ops: [op({ state: 'final' })] })).toEqual({ text: 'Done', progress: null, kind: null });
  });
});
