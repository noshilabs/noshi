import { describe, expect, it } from 'vitest';
import type { Plan } from '../backend/types';
import { planChanges } from './requests';

const plan = (p: Partial<Plan>): Plan => ({
  id: 'p', kind: 'site.publish', network: 'playground', summary: ['Publish version 4 of Home page'], feeRate: 2,
  inscriptions: [], reused: [], txs: [], fees: { network: 0, postage: 0, tip: 0, total: 0 }, blocks: 1, ...p,
});

describe('what Approve would change', () => {
  it('compares an agent version with the newest one: added, replaced, put back, removed', () => {
    // the plan was made on version 3; you published version 4 since, which changed about.html and added links.html
    const head = { 'index.html': 'i1', 'about.html': 'a4', 'links.html': 'l4', 'guestbook.html': 'g3' };
    const p = plan({
      reused: [{ path: 'index.html', id: 'i1' }, { path: 'about.html', id: 'a3' }],
      inscriptions: [
        { index: 0, contentType: 'application/json', bytes: 100, op: 'commit' },
        { index: 1, path: 'guestbook.html', contentType: 'text/html', bytes: 700 },
        { index: 2, path: 'colors.css', contentType: 'text/css', bytes: 90 },
      ],
    });
    expect(planChanges(p, head)).toEqual([
      { path: 'about.html', change: 'puts back' },
      { path: 'colors.css', change: 'adds' },
      { path: 'guestbook.html', change: 'replaces' },
      { path: 'links.html', change: 'removes' },
    ]);
  });
});
