// ni-builder — small DOM helpers: elements without innerHTML (the page's CSP allows no inline anything), progress
// lists for long jobs, and the summary every spending action shows before its one button.

import { formatLtc, formatLit, paymentUri, short } from './format.js';
import { qrSvg } from './qr.js';

/**
 * An element. props: class, text, on<Event> handlers, attributes (true → empty, false/null → left out).
 * Children: nodes, strings, numbers, arrays; null and false are skipped.
 */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (kid) => {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) return kid.forEach(add);
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  return el;
}

/** A gray window with a navy title bar. */
export function windowBox(title, ...body) {
  const id = `w-${Math.random().toString(36).slice(2, 8)}`;
  return h('section', { class: 'window', 'aria-labelledby': id },
    h('div', { class: 'titlebar' }, h('h1', { id, text: title })),
    h('div', { class: 'body' }, ...body));
}

/** A button that copies text, and says so. */
export function copyButton(text, label = 'Copy') {
  const btn = h('button', { type: 'button', class: 'btn small', text: label });
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied!';
    } catch {
      btn.textContent = 'Select and copy it';
    }
    setTimeout(() => (btn.textContent = label), 2000);
  });
  return btn;
}

/** An external link that opens in a new tab and tells nothing about the builder. */
export const outLink = (href, text, cls) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: cls },
  text);

/** A QR code image of a payment link, with the link as its text alternative. */
export function qrImage(text) {
  return h('img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(text))}`,
    alt: `QR code for ${text}`, width: 168, height: 168 });
}

// --- jobs: a list of steps that a long action walks through, repainted wherever it is shown ---

const jobs = new Map();

/**
 * @param {string} key one job per key at a time (a new one replaces the old)
 * @param {string[]} labels
 * @returns {{ key, title, steps, step: Function, finish: Function, fail: Function, result, error, running: boolean }}
 */
export function startJob(key, title, labels) {
  const job = {
    key, title, steps: labels.map((text) => ({ text, state: 'todo' })), result: null, error: null, running: true,
    /** Marks step i as doing (the ones before it done), with new text if given. */
    step(i, text) {
      job.steps.forEach((s, k) => {
        s.state = k < i ? 'done' : k === i ? 'doing' : s.state === 'done' ? 'done' : 'todo';
      });
      if (text) job.steps[i].text = text;
      paint(job);
    },
    finish(result) {
      job.steps.forEach((s) => (s.state = 'done'));
      Object.assign(job, { result, running: false });
      paint(job);
    },
    fail(err) {
      const doing = job.steps.find((s) => s.state === 'doing');
      if (doing) doing.state = 'failed';
      Object.assign(job, { error: err?.message ?? String(err), running: false });
      paint(job);
    },
    onDone: null,
  };
  jobs.set(key, job);
  return job;
}

export const getJob = (key) => jobs.get(key) ?? null;
export const clearJob = (key) => jobs.delete(key);

// What a job looks like; `done` renders its result
const views = new Map();

/**
 * Where a job shows: a placeholder that repaints with it.
 * @param {string} key
 * @param {(result: any) => Node} [done] the result's view
 */
export function jobBox(key, done) {
  if (done) views.set(key, done);
  const box = h('div', { 'data-job': key, 'aria-live': 'polite' });
  fill(box, jobs.get(key));
  return box;
}

function fill(box, job) {
  box.replaceChildren();
  if (!job) return;
  box.append(h('p', { class: 'hint' }, h('b', { text: job.title })),
    h('ol', { class: 'steps-list' }, job.steps.map((s) => h('li', { class: s.state, text: s.text }))));
  if (job.error) box.append(h('p', { class: 'warn', role: 'alert', text: job.error }));
  if (job.result !== null && views.get(job.key)) box.append(views.get(job.key)(job.result));
}

function paint(job) {
  for (const box of document.querySelectorAll(`[data-job="${CSS.escape(job.key)}"]`)) fill(box, job);
}

// --- the summary before spending ---

/** The cost rows of a plan()'s answer: network fee, postage, total. */
export function costRows(cost) {
  return [
    ['Network fee', `${formatLtc(cost.fees)} LTC`, `${formatLit(cost.vsize)} vB`],
    ['Postage', `${formatLtc(cost.postage)} LTC`, 'stays with what you inscribe'],
  ];
}

/**
 * A summary table: what happens, what it costs, the total in LTC.
 * @param {[string, string|Node, string?][]} rows
 * @param {object} cost costOf()
 */
export function summaryTable(rows, cost) {
  const row = ([k, v, note]) => h('tr', {}, h('th', { scope: 'row', text: k }), h('td', {}, v),
    h('td', { class: 'hint', text: note ?? '' }));
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('tbody', {}, rows.map(row), costRows(cost).map(row),
      h('tr', { class: 'total' }, h('th', { scope: 'row', text: 'Total' }),
        h('td', { text: `${formatLtc(cost.total)} LTC` }), h('td', { class: 'hint', text: '' })))));
}

/**
 * The funding box: what's missing, as a QR code and an address; a faucet button on the playground. It waits for
 * the coins and calls ready().
 * @param {object} args
 * @param {string} args.address
 * @param {number} args.short litoshis still needed
 * @param {() => Promise<boolean>} args.check true once there is enough
 * @param {() => void} args.ready
 * @param {(() => Promise<string>)|null} args.faucet asks the faucet; resolves to what to say
 */
export function fundBox({ address, short: missing, check, ready, faucet }) {
  const uri = paymentUri(address, missing);
  const status = h('p', { class: 'hint', 'aria-live': 'polite', text: 'Waiting for your coins…' });
  const box = h('div', { class: 'fund' }, qrImage(uri),
    h('div', { class: 'grid' },
      h('p', {}, h('b', { text: `Add ${uri.split('amount=')[1] ?? ''} LTC to continue` })),
      h('p', { class: 'mono', text: address }),
      h('div', { class: 'row' }, copyButton(address, 'Copy address'),
        faucet && h('button', { type: 'button', class: 'btn go', text: 'Get play coins', onclick: async (e) => {
          e.target.disabled = true;
          try {
            status.textContent = await faucet();
          } catch (err) {
            status.textContent = err.message;
            e.target.disabled = false;
          }
        } })),
      status));
  // Looks every 3 seconds while the box is on the page (it is added right after this returns)
  (async () => {
    for (;;) {
      await new Promise((r) => setTimeout(r, 3000));
      if (!box.isConnected) return;
      if (await check().catch(() => false)) {
        status.textContent = 'Coins arrived.';
        return ready();
      }
    }
  })();
  return box;
}

export { short };
