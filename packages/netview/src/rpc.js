// ni-netview — a JSON-RPC client for Litecoin Core with the shape of ni-wallet's makeRpc (call(method, ...params),
// RpcError with the node's code), so the playground can pass its own. The login comes from the caller (the
// environment) or the node's cookie file, which is read again after a 401: the node writes a new one on each start.
// Errors never carry the login or the URL.

import { readFile } from 'node:fs/promises';

/** An error the node answered with: `code` is the node's (-5 not found, -8 out of range, -28 warming up). */
export class RpcError extends Error {
  constructor(method, { code, message }) {
    super(`${method}: ${message}`);
    this.name = 'RpcError';
    this.code = code;
  }
}

/** The login in a cookie file (`user:password`), or a clear error that doesn't show the file's content. */
export async function readCookie(file) {
  const text = (await readFile(file, 'utf8')).trim();
  const colon = text.indexOf(':');
  if (colon < 0) throw new Error(`${file} is not a cookie file`);
  return { user: text.slice(0, colon), password: text.slice(colon + 1) };
}

/**
 * @param {string} url the node's RPC URL, without a login
 * @param {{ user?: string, password?: string, cookie?: string, timeout?: number, fetch?: Function }} [opts] a login,
 *   or the cookie file to read it from
 */
export function makeRpc(url, { user, password, cookie, timeout = 15_000, fetch = globalThis.fetch } = {}) {
  let login = user != null ? { user, password: password ?? '' } : null;
  let nextId = 0;

  async function post(method, params) {
    if (!login && cookie) login = await readCookie(cookie);
    const headers = { 'Content-Type': 'application/json' };
    if (login) headers.Authorization = `Basic ${Buffer.from(`${login.user}:${login.password}`).toString('base64')}`;
    return fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ jsonrpc: '1.0', id: ++nextId, method, params }) });
  }

  async function call(method, ...params) {
    let res;
    try {
      res = await post(method, params);
      // A new cookie after the node restarted
      if (res.status === 401 && cookie) {
        login = await readCookie(cookie);
        res = await post(method, params);
      }
    } catch (err) {
      throw new Error(`${method}: ${err.name === 'TimeoutError' ? 'the node timed out' : 'the node is not answering'}`);
    }
    // Core answers RPC errors with HTTP 500 and a JSON body, so read the body before judging the status
    const text = await res.text();
    let reply;
    try {
      reply = JSON.parse(text);
    } catch {
      throw new Error(`${method}: HTTP ${res.status}${res.status === 401 ? ' (check the login)' : ''}`);
    }
    if (reply.error) throw new RpcError(method, reply.error);
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
    return reply.result;
  }

  return Object.freeze({ call });
}
