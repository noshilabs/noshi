// ni-desktop-ui — the status bar's line, in plain words: what is on its way and how far along it is ("lab.ltc: claim
// sent, waiting for a block"), or what needs you, or how the connection is. The progress (0 to 1) fills the
// meter beside it; null leaves it empty. The kind says which action's icon goes with it.

import type { ChainStatus, Name, Operation, OperationState, PlanKind } from '../backend/types';
import { formatHeight } from './format';
import { isInFlight, operationTitle } from './plan';

export interface StatusLine {
  text: string;
  progress: number | null;
  kind: PlanKind | null;
}

const STEP_WORDS: Partial<Record<OperationState, string>> = {
  planned: 'getting ready',
  signed: 'signed, sending',
  committed: 'sent, waiting for a block',
  revealed: 'second part sent, waiting for a block',
  confirmed: 'in a block, settling',
};

const STEP_PART: Partial<Record<OperationState, number>> = {
  planned: 0.05, signed: 0.15, committed: 0.35, revealed: 0.6, confirmed: 0.85,
};

const more = (n: number): string => (n > 0 ? ` (and ${n} more)` : '');

/** What a stuck operation is, in plain words, where its title would be jargon ("Inscribe"). */
const STUCK_WORDS: Partial<Record<Operation['kind'], string>> = {
  inscribe: 'An upload of files',
  send: 'A payment',
  recover: 'A recovery of coins',
  'guestbook.sign': 'A guestbook entry',
};

export function statusLine({
  status, names, ops, siteTitle,
}: {
  status: ChainStatus;
  names: readonly Name[];
  ops: readonly Operation[];
  siteTitle?: (siteId: string) => string | undefined;
}): StatusLine {
  const claims = names.filter((n) => n.state === 'claiming');
  const flying = ops.filter((o) => isInFlight(o.state) && !(o.kind === 'name.claim' && claims.some((n) => n.name === o.name)));
  const others = claims.length + flying.length - 1;

  // A name on its way first: it is yours with its block
  const claiming = claims[0];
  if (claiming) {
    return { text: `${claiming.name}: claim sent, waiting for a block${more(others)}`, progress: 0.5, kind: 'name.claim' };
  }
  const op = [...flying].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (op) {
    const title = operationTitle(op, op.site ? siteTitle?.(op.site) : null);
    return { text: `${title}: ${STEP_WORDS[op.state] ?? 'on its way'}${more(others)}`, progress: STEP_PART[op.state] ?? 0.5, kind: op.kind };
  }
  const stuck = ops.find((o) => o.state === 'stuck');
  if (stuck) {
    const what = STUCK_WORDS[stuck.kind] ?? operationTitle(stuck, stuck.site ? siteTitle?.(stuck.site) : null);
    return { text: `${what} is stuck. Open Activity to help it along.`, progress: null, kind: stuck.kind };
  }
  if (status.sync === 'offline') return { text: "Offline: the network can't be reached.", progress: null, kind: null };
  if (status.sync === 'syncing') {
    return {
      text: `Catching up: block ${formatHeight(status.indexedHeight)} of ${formatHeight(status.height)}`,
      progress: status.height > 0 ? status.indexedHeight / status.height : null,
      kind: null,
    };
  }
  return { text: 'Done', progress: null, kind: null };
}
