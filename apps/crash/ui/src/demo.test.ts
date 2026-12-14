import { describe, expect, it } from 'vitest';
import { calmDemo } from './demo';

const op = (id: string, state: string) => ({ op: { id, state } });

describe("noshi's demo network", () => {
  it('opens without an operation that is stuck, and keeps the rest as they are', () => {
    const s = { ops: [op('a', 'final'), op('op_inscribe_stuck', 'stuck'), op('b', 'failed'), op('c', 'committed')] } as never as Parameters<typeof calmDemo>[0];
    calmDemo(s);
    expect(s.ops.map((o) => o.op.id)).toEqual(['a', 'b', 'c']);
  });
});
