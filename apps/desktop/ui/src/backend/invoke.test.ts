import { describe, expect, it } from 'vitest';
import { commandName, createInvokeBackend, EVENT_CHANNEL, type Invoke } from './invoke';
import { BackendError, type BackendEvent } from './types';

describe('the command transport', () => {
  it('names commands in snake_case', () => {
    expect(commandName('status')).toBe('status');
    expect(commandName('planNameClaim')).toBe('plan_name_claim');
    expect(commandName('revealPhrase')).toBe('reveal_phrase');
  });

  it('calls one command per method, with the request as `req`', async () => {
    const calls: [string, unknown][] = [];
    const invoke: Invoke = async (cmd, args) => {
      calls.push([cmd, args]);
      return { ok: true };
    };
    const b = createInvokeBackend({ invoke, listen: async () => () => {} });
    await b.status();
    await b.planNameClaim({ name: 'zed.ltc', feeRate: 2 });
    expect(calls).toEqual([['status', {}], ['plan_name_claim', { req: { name: 'zed.ltc', feeRate: 2 } }]]);
  });

  it('maps the browsing commands too', async () => {
    const calls: string[] = [];
    const b = createInvokeBackend({ invoke: async (cmd) => void calls.push(cmd), listen: async () => () => {} });
    await b.resolve({ input: 'bob.ltc' });
    await b.stop();
    await b.searchNetwork({ query: 'bait' });
    await b.recordVisit({ location: 'bob.ltc', title: "Bob's Bait Shop" });
    await b.shareLink({ name: 'bob.ltc' });
    await b.clearHistory();
    await b.network();
    expect(calls).toEqual(['resolve', 'stop', 'search_network', 'record_visit', 'share_link', 'clear_history', 'network']);
  });

  it('maps the name-first setup and the agents\' redo', async () => {
    const calls: [string, unknown][] = [];
    const b = createInvokeBackend({ invoke: async (cmd, args) => void calls.push([cmd, args]), listen: async () => () => {} });
    await b.setPassphrase({ passphrase: 'correct horse' });
    await b.redoRequest({ id: 'req_1' });
    await b.templateFiles({ id: 'home' });
    await b.confirm({ planId: 'p', passphrase: 'correct horse' });
    expect(calls).toEqual([
      ['set_passphrase', { req: { passphrase: 'correct horse' } }],
      ['redo_request', { req: { id: 'req_1' } }],
      ['template_files', { req: { id: 'home' } }],
      ['confirm', { req: { planId: 'p', passphrase: 'correct horse' } }],
    ]);
  });

  it('turns rejections into BackendErrors with the core code', async () => {
    const b = createInvokeBackend({
      invoke: async () => {
        throw { code: 'insufficient-funds', message: 'Not enough coins', short: 1200 };
      },
      listen: async () => () => {},
    });
    const err = await b.confirm({ planId: 'p' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BackendError);
    expect(err).toMatchObject({ code: 'insufficient-funds', message: 'Not enough coins', short: 1200 });
  });

  it('delivers events and stops after unsubscribe', async () => {
    let handler: ((p: unknown) => void) | null = null;
    let unlistened = false;
    const b = createInvokeBackend({
      invoke: async () => null,
      listen: async (channel, h) => {
        expect(channel).toBe(EVENT_CHANNEL);
        handler = h;
        return () => {
          unlistened = true;
        };
      },
    });
    const seen: BackendEvent[] = [];
    const off = b.subscribe((e) => seen.push(e));
    await Promise.resolve();
    handler!({ type: 'block', height: 5, at: '2026-10-31T00:00:00Z' });
    off();
    expect(seen).toEqual([{ type: 'block', height: 5, at: '2026-10-31T00:00:00Z' }]);
    expect(unlistened).toBe(true);
  });
});
