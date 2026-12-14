// ord and litecoind clients against a fake fetch: paths, headers, and how errors come back.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeOrd, makeRpc, makeEsplora, RpcError } from '../src/index.js';

function fakeFetch(handler) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const { status = 200, body = '', type = 'application/json' } = handler(url, init) ?? {};
    return new Response(typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
      { status, headers: { 'content-type': type } });
  };
  return { fetch, calls };
}

test('ord: JSON endpoints send Accept: application/json; 404 is null', async () => {
  const { fetch, calls } = fakeFetch((url) => {
    if (url.endsWith('/blockheight')) return { body: '2900001', type: 'text/plain' };
    if (url.includes('/content/')) return { body: new Uint8Array([1, 2]), type: 'image/gif' };
    if (url.includes('/output/')) return { status: 404, body: 'not found', type: 'text/plain' };
    return { body: { ok: url } };
  });
  const ord = makeOrd('http://ord.local/', { fetch });
  assert.equal(await ord.blockheight(), 2_900_001);
  assert.deepEqual(await ord.outputs('rltc1pabc'), { ok: 'http://ord.local/outputs/rltc1pabc?type=cardinal' });
  assert.deepEqual(await ord.children('x'.repeat(64) + 'i0', 2),
    { ok: `http://ord.local/r/children/${'x'.repeat(64)}i0/2` });
  assert.equal(await ord.output(`${'a'.repeat(64)}:0`), null);
  assert.deepEqual(await ord.content('id'), { contentType: 'image/gif', bytes: new Uint8Array([1, 2]) });
  await ord.status();
  await ord.inscription('id');
  const json = calls.filter((c) => !/blockheight|content/.test(c.url));
  assert.ok(json.every((c) => c.init.headers?.Accept === 'application/json'));
  const failing = makeOrd('http://ord.local', { fetch: fakeFetch(() => ({ status: 500 })).fetch });
  await assert.rejects(failing.status(), /HTTP 500/);
});

test('rpc: JSON-RPC 1.0 with basic auth; node errors become RpcError', async () => {
  const { fetch, calls } = fakeFetch((url, init) => {
    const { method, params, id } = JSON.parse(init.body);
    if (method === 'sendrawtransaction') {
      return { status: 500, body: { result: null, error: { code: -26, message: 'min relay fee not met' }, id } };
    }
    const results = {
      getblockcount: 101,
      estimatesmartfee: { feerate: 0.00001, blocks: 2 },
      testmempoolaccept: [{ txid: 't', allowed: true, vsize: 150 }],
      generatetoaddress: params,
    };
    return { body: { result: results[method], error: null, id } };
  });
  const rpc = makeRpc('http://127.0.0.1:19443', { user: 'u', password: 'p', fetch });
  assert.equal(await rpc.getBlockCount(), 101);
  assert.deepEqual(await rpc.estimateSmartFee(2), { feerate: 0.00001, blocks: 2, litPerVb: 1 });
  assert.deepEqual(await rpc.testMempoolAccept('00'), { txid: 't', allowed: true, vsize: 150 });
  assert.deepEqual(await rpc.generateToAddress(1, 'rltc1q'), [1, 'rltc1q']);
  await assert.rejects(rpc.sendRawTransaction('00'), (err) => err instanceof RpcError && err.code === -26);
  assert.equal(calls[0].init.headers.Authorization, `Basic ${btoa('u:p')}`);
  assert.deepEqual(JSON.parse(calls[2].init.body).params, [['00']], 'one transaction per testmempoolaccept');
  const denied = makeRpc('http://x', { fetch: fakeFetch(() => ({ status: 401, body: '', type: 'text/plain' })).fetch });
  await assert.rejects(denied.getBlockCount(), /401/);
});

test('esplora: POST /tx, fee estimate, transaction status, tip; unknown is null', async () => {
  const { fetch, calls } = fakeFetch((url, init) => {
    if (url.endsWith('/tx') && init.method === 'POST') {
      return init.body === 'bad' ? { status: 400, body: 'sendrawtransaction RPC error: dust', type: 'text/plain' }
        : { body: 'f'.repeat(64), type: 'text/plain' };
    }
    if (url.endsWith('/v1/fees/recommended')) return { body: { fastestFee: 3, halfHourFee: 2, hourFee: 1 } };
    if (url.endsWith('/blocks/tip/height')) return { body: '912', type: 'text/plain' };
    if (url.includes('/tx/aa')) return { body: { confirmed: true, block_height: 910 } };
    return { status: 404, body: 'Transaction not found', type: 'text/plain' };
  });
  const esplora = makeEsplora('http://play.local/api/', { fetch });
  assert.equal(await esplora.sendRawTransaction('00'), 'f'.repeat(64));
  await assert.rejects(esplora.sendRawTransaction('bad'), /refused the transaction: sendrawtransaction RPC error/);
  assert.equal(await esplora.feeRate(), 2);
  assert.equal(await esplora.tipHeight(), 912);
  assert.deepEqual(await esplora.txStatus('aa'), { confirmed: true, block_height: 910 });
  assert.equal(await esplora.txStatus('bb'), null);
  assert.equal(calls[0].url, 'http://play.local/api/tx');
  assert.deepEqual(await esplora.testMempoolAccept('00'), { allowed: true });

  // a bare electrs: no /v1/fees/recommended, so its node's estimate for 6 blocks; nothing at all is null
  const electrs = makeEsplora('http://coins.local/api', {
    fetch: fakeFetch((url) => url.endsWith('/fee-estimates') ? { body: { 1: 4.2, 6: 1.5 } }
      : { status: 404, body: 'Invalid path', type: 'text/plain' }).fetch,
  });
  assert.equal(await electrs.feeRate(), 1.5);
  const bare = makeEsplora('http://bare.local/api', {
    fetch: fakeFetch(() => ({ status: 404, body: 'Invalid path', type: 'text/plain' })).fetch,
  });
  assert.equal(await bare.feeRate(), null);
});
