// crash-ui — what noshi's demo network leaves out of the desktop interface's fixtures.
//
// The fixtures hold an inscription that is stuck on purpose, so the desktop interface can show and test "Send
// again". The demo network keeps nothing between launches: in an app that is opened again and again, that one
// inscription is stuck again every time, and reads as a wallet that keeps failing. noshi's demo opens without it.
// Nothing is changed for a real network: there an operation is stuck only when its transaction really isn't mined.

import type { MockState } from '@ni/backend/fixtures';

/** The demo state without the operations that are stuck when it opens. */
export function calmDemo(s: Pick<MockState, 'ops'>): void {
  s.ops = s.ops.filter((o) => o.op.state !== 'stuck');
}
