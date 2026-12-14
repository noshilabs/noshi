// The wallet's addresses as ni-core uses them: coins at receive(0), inscriptions at receive(1), each spend's change at
// an address of its own; addresses.json's bookkeeping, the same numbers as crates/ni-core/src/addresses.rs's test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walletFromMnemonic, walletAddresses, watchedChange, usedChange, seenChange, changeIndex } from '../src/index.js';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wallet = walletFromMnemonic(MNEMONIC, { network: 'regtest' });

test('change counts up, and old change addresses are let go', () => {
  let change = {};
  assert.deepEqual(watchedChange(change), [0]);
  for (let i = 0; i < 6; i++) change = usedChange(change, i);
  assert.equal(change.change, 6);
  assert.deepEqual(watchedChange(change), [0, 1, 2, 3, 4, 5]);
  // only 1 and 4 hold coins: 4 is among the newest three anyway, 1 stays live, the others go
  change = seenChange(change, [1, 4]);
  assert.deepEqual(change.live, [1]);
  assert.deepEqual(watchedChange(change), [0, 1, 3, 4, 5]);
  // a plan made before another's confirm may pay to an index already passed
  change = usedChange(change, 2);
  assert.equal(change.change, 6);
  assert.ok(change.live.includes(2));

  const a = walletAddresses(wallet, change);
  assert.equal(a.receive, wallet.receive(0).address);
  assert.equal(a.inscriptions, wallet.receive(1).address);
  assert.equal(a.change, wallet.change(6).address);
  assert.deepEqual(a.watched.slice(2), [0, 1, 2, 3, 4, 5].map((i) => wallet.change(i).address));
  assert.equal(changeIndex(wallet, wallet.change(7).address, 20), 7);
  assert.equal(changeIndex(wallet, wallet.receive(7).address, 20), null);
});
