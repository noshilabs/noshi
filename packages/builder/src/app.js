// ni-builder — the app: five steps (name, build, publish, history, settings), a single-file inscriber, and the
// wallet dialog. Views are plain functions that return elements; a job (a claim, a publish) keeps running and
// repaints wherever it is shown, so moving between steps never loses it. The wallet's keys stay in this page's
// memory while it is unlocked, and sealed in IndexedDB otherwise; nothing leaves the browser but signed
// transactions.

import { generateMnemonic, walletFromMnemonic } from 'ni-wallet';
import { contentTypeFor, normalizePath } from 'ni-protocol';
import { isHtml } from '../../sites/router/router.js';
import { loadConfig } from './config.js';
import { openStore, memoryStore } from './store.js';
import { seal, unseal, cleanPhrase, openWallet as openSealed, MIN_PASSPHRASE } from './keystore.js';
import {
  makeChain, planClaim, sendClaim, resumeClaim, recoverClaim, planPublish, send, planSetName, planRing, planFile,
  planPayment, planMove,
} from './chain.js';
import { cleanName, nameStatus, nearbyNames, indexRows, filterNames, DEFAULT_TLD } from './names.js';
import {
  FLOPPY, isTextPath, encodeText, decodeText, makeFile, draftBytes, floppy, addFiles, renameFile, freePath,
  draftProblem, readTemplates, sortFiles, insertGif,
} from './draft.js';
import { renderPreview, dataUrl } from './preview.js';
import { diffTrees, diffLines, foldDiff } from './diff.js';
import { formatLtc, formatBytes, parseLtc, aboutTime, short, paymentUri, ago } from './format.js';
import { h, windowBox, copyButton, outLink, qrImage, startJob, getJob, clearJob, jobBox, summaryTable, fundBox }
  from './ui.js';

const STEPS = ['name', 'build', 'publish', 'history', 'settings', 'file', 'names'];
const main = document.getElementById('main');
const S = {
  config: null, chain: null, store: null, templates: [],
  record: null, // the sealed wallet
  wallet: null, // the open wallet, while unlocked
  waiting: [], // promises waiting for an unlock
  acct: { claims: {}, rings: null }, // what the builder remembers for this wallet on this network
  owner: null, // /ni/api/owner/<address>
  balance: null,
  draft: null,
  query: '',
  index: null, // the name index: { rows, more, cursor, full, total }
  indexQuery: '',
  preview: 'desktop', // the preview's width: desktop or phone
  mode: 'split', // the editor's layout: edit (code), split, or preview
  shelf: undefined, // whether this server has the GIF shelf (/gifs/api), once asked
  shelfOpen: false,
  shelfQuery: { q: '', shape: '' },
  shelfCache: null, // { key, total, gifs }: the last page of results, kept across renders
  trees: new Map(), // commit id → tree, for history
};

const network = () => S.config.network;
const me = () => S.record?.addresses?.[network()] ?? null;
const blocks = (n) => aboutTime(n, S.config.blockSeconds);
const mirror = (x, pin = '') => `${S.config.mirror}/ni/${x}${pin}/`;
const acctKey = () => `acct:${network()}:${me() ?? 'guest'}`;
const draftKey = (root = S.acct.rootId) => `draft:${network()}:${me() ?? 'guest'}:${root ?? 'new'}`;

// ⌘S (Ctrl+S) saves the draft at once instead of the browser's "Save page"; / goes to the page's search box
function onKey(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && currentStep() === 'build' && S.draft) {
    e.preventDefault();
    clearTimeout(saveTimer);
    saveDraft({ now: true });
  } else if (e.key === 'Escape' && document.querySelector('.view.full')) {
    toggleFull(undefined, false);
  } else if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey && document.getElementById('full')
    && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
    e.preventDefault();
    toggleFull();
  } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
    const box = document.getElementById(currentStep() === 'names' ? 'nq' : 'q');
    if (box) {
      e.preventDefault();
      box.focus();
      box.select();
    }
  }
}

function friendly(err) {
  const m = err?.message ?? String(err);
  if (m === 'nothing to publish') return 'Nothing new to publish: your draft is the same as the live version.';
  if (/Failed to fetch|NetworkError/.test(m)) return "Can't reach the server. Check your connection and try again.";
  return m;
}

// ---------------------------------------------------------------- start

async function start() {
  // Framed by another site, the buttons could be dressed up as something else
  if (window.top !== window.self) throw new Error('Open the builder in its own tab.');
  S.store = await openStore().catch(() => memoryStore());
  S.config = await loadConfig();
  S.chain = makeChain(S.config);
  S.templates = readTemplates(S.config);
  S.record = await S.store.get('wallet');
  const banner = document.getElementById('banner');
  const bannerText = document.getElementById('banner-text');
  if (S.config.playground) {
    bannerText.textContent = 'Playground: play coins on a test chain. Nothing here is real money.';
    banner.append(playCoinsButton());
    banner.hidden = false;
  } else if (network() !== 'mainnet') {
    bannerText.textContent = `Test network (${network()}): coins here have no value.`;
    banner.hidden = false;
  }
  document.getElementById('wallet-btn').addEventListener('click', () => openWalletDialog());
  document.getElementById('wallet-close').addEventListener('click', () => closeWalletDialog());
  document.getElementById('wallet').addEventListener('close', () => {
    if (!S.wallet) S.waiting.splice(0).forEach((w) => w.reject(new Error('Your wallet is locked')));
  });
  addEventListener('hashchange', () => render({ focus: true }));
  addEventListener('keydown', onKey);
  addEventListener('message', onPreviewMessage);
  await loadAccount();
  render();
  setInterval(() => document.visibilityState === 'visible' && refreshBalance(), 15_000);
}

async function loadAccount() {
  S.acct = { claims: {}, rings: null, ...(await S.store.get(acctKey())) };
  S.draft = null;
  S.owner = null;
  paintWalletButton();
  if (!me()) return;
  refreshBalance();
  await refreshOwner();
}

const saveAcct = () => S.store.set(acctKey(), S.acct);

// What the index says this wallet holds: its names and sites
async function refreshOwner() {
  S.owner = await S.chain.owner(me()).catch(() => null);
  const names = S.owner?.names ?? [];
  if (!S.acct.name && names.length) Object.assign(S.acct, { name: names[0].name, registrationId: names[0].id });
  if (!S.acct.rootId && S.owner?.sites?.length) {
    const found = S.acct.name ? await S.chain.name(S.acct.name).catch(() => null) : null;
    S.acct.rootId = S.owner.sites.includes(found?.set?.site) ? found.set.site : S.owner.sites[0];
  }
  await saveAcct();
}

async function refreshBalance() {
  if (!me()) return;
  try {
    // Locked, the addresses are enough to list coins
    const wallet = S.wallet ?? { network: network(), signerFor: (a) => [me(), S.record.change[network()]].includes(a),
      receive: () => ({ address: me() }), change: () => ({ address: S.record.change[network()] }) };
    S.balance = (await S.chain.balance(wallet)).value;
  } catch {
    // shown as unknown
  }
  paintWalletButton();
}

function paintWalletButton() {
  const btn = document.getElementById('wallet-btn');
  btn.textContent = !S.record ? 'Create wallet'
    : S.balance == null ? (S.wallet ? 'Wallet' : 'Unlock wallet')
      : `${S.wallet ? '' : '\u{1F512} '}${formatLtc(S.balance).replace(/0{4}$/, '')} LTC`;
}

// ---------------------------------------------------------------- routing

function currentStep() {
  const step = location.hash.slice(1);
  return STEPS.includes(step) ? step : 'name';
}

let renderSeq = 0;

/** Draws the current step. Views may be async; a newer render wins. */
async function render({ focus = false } = {}) {
  const step = currentStep();
  const seq = ++renderSeq;
  document.body.classList.toggle('wide', step === 'build' || step === 'publish');
  const namesLink = document.querySelector('.names-link');
  if (step === 'names') namesLink?.setAttribute('aria-current', 'page');
  else namesLink?.removeAttribute('aria-current');
  for (const a of document.querySelectorAll('.steps a')) {
    if (a.dataset.step === step) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
    const done = { name: S.acct.name, build: S.draft || S.acct.rootId, publish: S.acct.rootId }[a.dataset.step];
    a.classList.toggle('done', Boolean(done));
  }
  const views = { name: viewName, build: viewBuild, publish: viewPublish, history: viewHistory,
    settings: viewSettings, file: viewFile, names: viewNames };
  let out;
  try {
    out = views[step]();
    if (out instanceof Promise) {
      main.replaceChildren(h('p', { class: 'loading', text: 'Loading…' }));
      out = await out;
    }
  } catch (err) {
    out = windowBox('Something went wrong', h('p', { class: 'warn', role: 'alert', text: friendly(err) }),
      h('button', { type: 'button', class: 'btn', text: 'Try again', onclick: () => render() }));
  }
  if (seq !== renderSeq) return;
  document.body.classList.remove('has-full');
  main.replaceChildren(...[out].flat().filter(Boolean));
  if (focus) main.focus();
}

const go = (step) => {
  if (location.hash === `#${step}`) render({ focus: true });
  else location.hash = step;
};

// ---------------------------------------------------------------- the wallet

/** The open wallet; asks for it (create, import or unlock) when there is none. */
function needWallet() {
  if (S.wallet) return Promise.resolve(S.wallet);
  openWalletDialog();
  return new Promise((resolve, reject) => S.waiting.push({ resolve, reject }));
}

function openWalletDialog() {
  const dialog = document.getElementById('wallet');
  paintWallet();
  if (!dialog.open) dialog.showModal();
}

function closeWalletDialog() {
  document.getElementById('wallet').close();
}

async function unlocked(wallet) {
  S.wallet = wallet;
  await loadAccount();
  S.waiting.splice(0).forEach((w) => w.resolve(wallet));
  paintWallet();
  render();
  resumeClaims();
}

function field(id, label, input, hint) {
  input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), input,
    hint && h('span', { class: 'hint', text: hint }));
}

const say = (el, text, cls = 'hint') => {
  el.className = cls;
  el.textContent = text;
};

function paintWallet(mode) {
  const body = document.getElementById('wallet-body');
  body.replaceChildren(...(!S.record ? walletNew(mode) : !S.wallet ? walletLocked() : walletOpen()));
}

function walletNew(mode = 'create') {
  const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'New or existing wallet' },
    h('button', { type: 'button', class: 'btn', 'aria-pressed': String(mode === 'create'), text: 'Create a new wallet',
      onclick: () => paintWallet('create') }),
    h('button', { type: 'button', class: 'btn', 'aria-pressed': String(mode === 'import'), text: 'I have a phrase',
      onclick: () => paintWallet('import') }));
  const phrase = h('textarea', { rows: 3, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const pw1 = h('input', { type: 'password', autocomplete: 'new-password', minlength: MIN_PASSPHRASE });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });
  const form = h('form', { class: 'grid', onsubmit: async (e) => {
    e.preventDefault();
    if (pw1.value !== pw2.value) return say(status, "The passphrases don't match.", 'bad');
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    try {
      const words = mode === 'import' ? cleanPhrase(phrase.value) : generateMnemonic();
      say(status, 'Sealing your wallet in this browser…');
      const record = await seal(words, pw1.value,
        { onProgress: (f) => say(status, `Sealing… ${Math.round(f * 100)}%`) });
      await S.store.set('wallet', record);
      S.record = record;
      await unlocked(walletFromMnemonic(words, { network: network() }));
    } catch (err) {
      say(status, friendly(err), 'bad');
      submit.disabled = false;
    }
  } },
  mode === 'import' && field('w-phrase', 'Recovery phrase', phrase, '12 or 24 words, in order'),
  field('w-pw1', 'Choose a passphrase', pw1, `At least ${MIN_PASSPHRASE} characters. It unlocks the wallet in this ` +
    'browser; nobody can reset it.'),
  field('w-pw2', 'Type it again', pw2),
  h('button', { type: 'submit', class: 'btn big go', text: mode === 'import' ? 'Import wallet' : 'Create wallet' }),
  status);
  return [h('p', { text: 'Your wallet lives in this browser. Its keys never leave it, and nobody here can see them.' }),
    tabs, form];
}

function walletLocked() {
  const pw = h('input', { type: 'password', autocomplete: 'current-password' });
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });
  const form = h('form', { class: 'grid', onsubmit: async (e) => {
    e.preventDefault();
    try {
      say(status, 'Unlocking…');
      await unlocked(await openSealed(S.record, pw.value, network()));
    } catch (err) {
      say(status, friendly(err), 'bad');
    }
  } }, field('w-unlock', 'Passphrase', pw), h('button', { type: 'submit', class: 'btn big go', text: 'Unlock' }),
  status);
  const forget = h('details', {}, h('summary', { text: 'Forget this wallet' }),
    h('p', { class: 'warn', text: 'This deletes the wallet from this browser. Without its recovery phrase, its coins ' +
      'and names are gone for good.' }),
    h('button', { type: 'button', class: 'btn danger', text: 'Delete it from this browser', onclick: async () => {
      if (!confirm('Delete this wallet from this browser?')) return;
      await S.store.del('wallet');
      S.record = null;
      S.balance = null;
      await loadAccount();
      paintWallet();
      render();
    } }));
  return [h('p', { class: 'mono', text: me() }), form, forget];
}

function walletOpen() {
  const address = me();
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });
  const balance = h('p', { class: 'balance', text: S.balance == null ? '…' : `${formatLtc(S.balance)} LTC` });
  const faucet = S.config.playground && h('button', { type: 'button', class: 'btn go', text: 'Get play coins',
    onclick: async (e) => {
      e.target.disabled = true;
      try {
        say(status, await getPlayCoins());
      } catch (err) {
        say(status, friendly(err), 'bad');
      }
    } });
  return [
    h('div', { class: 'fund' }, qrImage(paymentUri(address, 0)),
      h('div', { class: 'grid' }, h('p', { class: 'hint', text: 'Your address' }),
        h('p', { class: 'mono', text: address }),
        h('div', { class: 'row' }, copyButton(address, 'Copy address'), faucet))),
    h('div', { class: 'row' }, h('span', { text: 'Spendable:' }), balance,
      h('button', { type: 'button', class: 'btn small', text: 'Refresh', onclick: async () => {
        await refreshBalance();
        paintWallet();
      } })),
    status,
    sendForm(),
    phraseForm(),
    h('button', { type: 'button', class: 'btn', text: 'Lock', onclick: () => {
      S.wallet = null;
      paintWalletButton();
      paintWallet();
    } }),
  ];
}

// The banner's button: play coins for this wallet (made or unlocked first, when there is none)
function playCoinsButton() {
  const btn = h('button', { type: 'button', class: 'btn small', text: 'Get play coins' });
  const label = btn.textContent;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (!me()) await needWallet();
      await getPlayCoins();
      btn.textContent = `On the way: ${blocks(1)}`;
    } catch (err) {
      btn.textContent = /locked/.test(err.message) ? label : 'Try again later';
    }
    setTimeout(() => {
      btn.textContent = label;
      btn.disabled = false;
    }, 8000);
  });
  return btn;
}

async function getPlayCoins() {
  const r = await S.chain.faucet(me());
  setTimeout(refreshBalance, S.config.blockSeconds * 1000);
  return `${formatLtc(r.amount)} play LTC are on the way. They arrive with the next block (${blocks(1)}).`;
}

function sendForm() {
  const to = h('input', { autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const amount = h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: '0.01' });
  const all = h('input', { type: 'checkbox' });
  const out = h('div', { 'aria-live': 'polite' });
  const form = h('form', { class: 'grid', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const p = await planPayment(S.chain, S.wallet, { to: to.value.trim(),
        amount: all.checked ? 'all' : parseLtc(amount.value) });
      out.replaceChildren(h('p', { text: `Send ${formatLtc(p.plan.amount)} LTC to ${short(p.plan.to, 12, 8)}; ` +
        `network fee ${formatLtc(p.plan.fee)} LTC.` }),
      h('button', { type: 'button', class: 'btn go', text: 'Send now', onclick: async (ev) => {
        ev.target.disabled = true;
        try {
          await S.chain.esplora.sendRawTransaction(p.hex);
          out.replaceChildren(h('p', { class: 'ok', text: `Sent. Transaction ${short(p.txid)}.` }));
          setTimeout(refreshBalance, S.config.blockSeconds * 1000);
        } catch (err) {
          out.replaceChildren(h('p', { class: 'bad', text: friendly(err) }));
        }
      } }));
    } catch (err) {
      out.replaceChildren(h('p', { class: 'bad', text: friendly(err) }));
    }
  } }, field('s-to', 'To address', to), field('s-amount', 'Amount in LTC', amount),
  h('label', {}, all, ' Send everything'), h('button', { type: 'submit', class: 'btn', text: 'Review' }), out);
  return h('details', {}, h('summary', { text: 'Send coins' }), form);
}

function phraseForm() {
  const pw = h('input', { type: 'password', autocomplete: 'current-password' });
  const out = h('div', { 'aria-live': 'polite' });
  const form = h('form', { class: 'grid', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const words = await unseal(S.record, pw.value);
      pw.value = '';
      out.replaceChildren(h('p', { class: 'warn', text: 'Anyone who sees these words can take everything. Write them ' +
        'on paper; never type them into a website.' }), h('p', { class: 'phrase', text: words }),
      h('button', { type: 'button', class: 'btn', text: 'Hide', onclick: () => out.replaceChildren() }));
    } catch (err) {
      out.replaceChildren(h('p', { class: 'bad', text: friendly(err) }));
    }
  } }, field('p-pw', 'Type your passphrase again', pw), h('button', { type: 'submit', class: 'btn', text: 'Show' }),
  out);
  return h('details', {}, h('summary', { text: 'Show my recovery phrase' }), form);
}

// ---------------------------------------------------------------- the summary before spending

/**
 * What every spending action shows: a summary, the funding box when coins are missing, one button, then progress.
 * @param {object} o
 * @param {string} o.key the job's key
 * @param {(wallet) => Promise<object>} o.plan plan()'s answer
 * @param {(p) => Array} o.rows the table's first rows
 * @param {string} o.confirm the button
 * @param {string} o.title the job's title
 * @param {string[]} o.steps the job's steps
 * @param {(p, job, wallet) => Promise<any>} o.run
 * @param {(result) => Node} o.done
 * @param {Node} [o.before] shown above the summary (a warning)
 */
function checkout(o) {
  const box = h('div', { class: 'grid' });
  if (getJob(o.key)) return jobView(o);
  box.append(h('p', { class: 'hint', text: 'Working out the cost…' }));
  (async () => {
    let wallet;
    try {
      wallet = await needWallet();
    } catch {
      box.replaceChildren(h('p', { class: 'hint', text: 'Unlock your wallet to see what it costs.' }),
        h('button', { type: 'button', class: 'btn go', text: 'Unlock wallet', onclick: () => render() }));
      return;
    }
    const show = async () => {
      let p;
      try {
        p = await o.plan(wallet);
      } catch (err) {
        box.replaceChildren(h('p', { class: 'warn', role: 'alert', text: friendly(err) }));
        return;
      }
      const goBtn = h('button', { type: 'button', class: 'btn big go', text: o.confirm, disabled: p.short > 0,
        onclick: async () => {
          goBtn.disabled = true;
          const job = startJob(o.key, o.title, o.steps);
          box.replaceWith(jobView(o));
          try {
            job.finish(await o.run(p, job, wallet));
          } catch (err) {
            job.fail(new Error(friendly(err)));
          }
          refreshBalance();
        } });
      box.replaceChildren(...[o.before, summaryTable(o.rows(p), p.cost),
        p.short > 0 && fundBox({ address: me(), short: p.short, ready: () => {
          refreshBalance();
          return show();
        },
          check: async () => (await S.chain.balance(wallet)).value >= p.balance + p.short,
          faucet: S.config.playground ? getPlayCoins : null }),
        h('div', { class: 'row' }, goBtn,
          p.short > 0 && h('span', { class: 'hint', text: 'The button wakes up when your coins arrive.' }))]
        .filter(Boolean));
    };
    await show();
  })();
  return box;
}

function jobView(o) {
  const box = jobBox(o.key, o.done);
  const job = getJob(o.key);
  return h('div', { class: 'grid' }, box, job?.error && h('button', { type: 'button', class: 'btn', text: 'Start again',
    onclick: () => {
      clearJob(o.key);
      render();
    } }));
}

// ---------------------------------------------------------------- 1. name

function viewName() {
  const input = h('input', { id: 'q', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
    placeholder: 'alice.ltc', value: S.query, 'aria-describedby': 'q-hint q-as' });
  const as = h('p', { class: 'find-as', id: 'q-as', 'aria-live': 'polite' });
  const result = h('div', { class: 'grid', 'aria-live': 'polite' });
  const showAs = () => {
    const name = cleanName(input.value);
    as.replaceChildren(...(!input.value.trim() ? [] : name ? ['Looks up ', h('b', { text: name })]
      : ["That can't be a name yet."]));
  };
  // Looks up as you type, a moment after the last key; Search (or Enter) looks up at once
  let timer = null;
  input.addEventListener('input', () => {
    S.query = input.value;
    showAs();
    clearTimeout(timer);
    // An answer about another name (and its Claim button) never stays under the box
    const name = cleanName(input.value);
    if (name !== shownName) {
      searchSeq++;
      shownName = null;
      result.replaceChildren();
    }
    if (name) timer = setTimeout(() => search(result), 450);
  });
  const form = h('form', { class: 'find', role: 'search', onsubmit: (e) => {
    e.preventDefault();
    clearTimeout(timer);
    S.query = input.value;
    search(result);
  } }, input, h('button', { type: 'submit', class: 'btn big go', text: 'Search' }));
  showAs();
  if (S.query) search(result);
  setTimeout(() => !S.query && document.activeElement === document.body && input.focus());
  return [
    windowBox('Find your name', h('label', { for: 'q', text: 'Your name on The New Internet' }), form, as,
      h('p', { id: 'q-hint', class: 'hint', text: 'Any name, any ending but the web\u2019s own: alice, alice.ltc, ' +
        'alice.lite. First come, first served, and yours for good: no renewals.' }), result),
    yourNames(),
    recentNames(),
  ];
}

let searchSeq = 0;
let shownName = null; // the name the answer under the box is about

async function search(box) {
  const seq = ++searchSeq;
  const name = cleanName(S.query);
  if (!name) {
    box.replaceChildren(h('div', { class: 'verdict taken' }, h('p', { text: "That can't be a name. Use letters, " +
      'digits and hyphens, like alice or alice.ltc.' })));
    return;
  }
  if (name !== shownName) box.replaceChildren(h('p', { class: 'hint', text: `Looking up ${name}…` }));
  try {
    const found = await S.chain.name(name);
    if (seq !== searchSeq) return; // a newer search is on its way
    const status = nameStatus(found, { mine: me() ? [me()] : [] });
    shownName = name;
    box.replaceChildren(verdict(name, status));
    if (status.state === 'taken') box.append(nearby(name));
  } catch (err) {
    if (seq === searchSeq) box.replaceChildren(h('p', { class: 'warn', text: friendly(err) }));
  }
}

// Names close to a taken one that are free, as chips that look them up
function nearby(name) {
  const box = h('div', { class: 'suggest', 'aria-live': 'polite' });
  (async () => {
    const free = [];
    for (const n of nearbyNames(name)) {
      const found = await S.chain.name(n).catch(() => undefined);
      if (found === null) free.push(n);
    }
    if (!box.isConnected || !free.length) return;
    box.append(h('span', { class: 'hint', text: 'Free nearby:' }), ...free.map((n) => h('button', { type: 'button',
      class: 'chip free', text: n, onclick: () => {
        S.query = n;
        const q = document.getElementById('q');
        if (q) q.value = n;
        render();
      } })));
  })();
  return box;
}

// The newest names, a taste of the index under the search
function recentNames() {
  const list = h('ul', { class: 'names' }, Array.from({ length: 6 }, () => h('li', { class: 'ghost' })));
  const box = windowBox('Newest names', list,
    h('div', { class: 'row' }, h('a', { class: 'btn', href: '#names', text: 'Browse the name index' }),
      h('span', { class: 'hint', id: 'index-total' })));
  (async () => {
    const idx = await loadIndex().catch(() => null);
    if (!list.isConnected) return;
    if (!idx?.rows.length) return box.remove();
    if (!idx.full) box.querySelector('.titlebar h1').textContent = 'On the name index';
    list.replaceChildren(...idx.rows.slice(0, 6).map(nameRow));
    const total = document.getElementById('index-total');
    if (total && idx.total) total.textContent = `${idx.total.toLocaleString('en-US')} names so far`;
  })();
  return box;
}

function verdict(name, st) {
  const key = `claim:${name}`;
  const says = { available: ' is available!', yours: ' is yours.', taken: ' is taken.' };
  const line = (text) => h('p', { class: 'name' }, name, h('span', { class: 'says', text }));
  const nameEl = line(says[st.state]);
  const visit = st.site && outLink(mirror(name), `Visit ${name}`, 'btn');
  if (getJob(key)) return h('div', { class: 'verdict yours' }, line(''), jobView({ key, done: claimDone }));
  if (S.acct.claims[name]?.state === 'committed') {
    return h('div', { class: 'verdict yours' }, line(''),
      h('p', { text: 'Your claim is half done. Unlock your wallet to finish it.' }),
      h('button', { type: 'button', class: 'btn go', text: 'Unlock wallet',
        onclick: () => needWallet().then(() => render(), () => {}) }));
  }
  if (st.state === 'available') {
    const area = h('div', { class: 'grid' }, h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn big go', text: `Claim ${name}`, onclick: () => {
        area.replaceChildren(claimCheckout(name));
      } })));
    return h('div', { class: 'verdict available' }, nameEl, area);
  }
  if (st.state === 'yours') {
    return h('div', { class: 'verdict yours' }, nameEl,
      h('div', { class: 'row' }, h('a', { class: 'btn go', href: '#build', text: 'Build your site' }), visit));
  }
  return h('div', { class: 'verdict taken' }, nameEl, h('p', { text: `Its owner: ${short(st.owner, 10, 8)}` }),
    h('div', { class: 'row' }, visit ?? h('span', { class: 'hint', text: 'No site there yet.' })));
}

function claimCheckout(name) {
  return checkout({
    key: `claim:${name}`,
    plan: (w) => planClaim(S.chain, w, name),
    rows: () => [['Name', name, 'yours for good: no renewals']],
    confirm: `Claim ${name}`,
    title: `Claiming ${name}… ${blocks(1)}`,
    steps: ['Send your claim', `Wait for a block (${blocks(1)}): then it is yours`],
    run: (p, job, wallet) => runClaim(p.flows[0], job, wallet),
    done: claimDone,
    before: h('p', { class: 'hint', text: 'A name is the name alone, inscribed as plain text. The first inscription ' +
      'of a name holds it, so it is yours once your claim is in a block.' }),
  });
}

async function runClaim(flow, job, wallet) {
  const name = flow.name;
  // A last look: someone may have claimed it since the search
  if ((await S.chain.name(name))?.registration) throw new Error(`${name} was claimed by someone else a moment ago.`);
  job.step(0);
  await sendClaim(S.chain, wallet, flow, {
    onCommit: async (record) => {
      S.acct.claims[name] = { ...record, state: 'committed' };
      await saveAcct();
    },
  });
  return finishClaim(name, job);
}

// A claim whose reveal can't go out (its commit is gone): the claim's coins come back
async function stuck(claim, wallet, err) {
  claim.state = 'late';
  await saveAcct();
  const txid = await recoverClaim(S.chain, wallet, claim).catch(() => null);
  return new Error(`${claim.name} wasn't claimed: ${friendly(err)}. ` +
    (txid ? 'Your coins are on their way back.' : 'Your coins can be swept back later.'));
}

async function finishClaim(name, job) {
  const claim = S.acct.claims[name];
  claim.state = 'revealed';
  await saveAcct();
  job.step(1);
  // A block is due every few minutes and the index follows it; past that, say what is going on rather than look stuck
  const patience = Math.max(600, 4 * S.config.blockSeconds) * 1000;
  const INDEX_LATE = 'Your claim is in a block; waiting for the name index to list it. Keep this page open to finish.';
  let mined = false;
  let late = false;
  const slow = setTimeout(() => {
    late = true;
    if (job.running) job.step(1, mined ? INDEX_LATE : 'Still waiting for a block. Your claim is sent; keep this ' +
      'page open and it finishes when the block comes.');
  }, patience);
  try {
    await S.chain.mined(claim.revealTxid);
    mined = true;
    if (late) job.step(1, INDEX_LATE);
    await S.chain.until(async () => (await S.chain.name(name))?.registration);
  } finally {
    clearTimeout(slow);
  }
  const won = (await S.chain.name(name))?.registration?.id === claim.registrationId;
  claim.state = won ? 'done' : 'lost';
  if (won && !S.acct.name) Object.assign(S.acct, { name, registrationId: claim.registrationId });
  if (won) S.index = null;
  await saveAcct();
  if (!won) throw new Error(`Someone else's claim on ${name} came first.`);
  refreshOwner();
  return { name };
}

function claimDone() {
  return h('div', { class: 'live' }, h('p', { class: 'big-link', text: 'Yours, for good.' }),
    h('div', { class: 'row' }, h('a', { class: 'btn big go', href: '#build', text: 'Build your site' })));
}

// Claims a reload stopped after their first step
function resumeClaims() {
  for (const claim of Object.values(S.acct.claims)) {
    if (claim.state !== 'committed' || getJob(`claim:${claim.name}`)) continue;
    const job = startJob(`claim:${claim.name}`, `Claiming ${claim.name}…`, ['Send your claim',
      'Wait for a block: then it is yours']);
    (async () => {
      try {
        await resumeClaim(S.chain, S.wallet, claim);
        job.finish(await finishClaim(claim.name, job));
      } catch (err) {
        job.fail(await stuck(claim, S.wallet, err));
      }
    })();
  }
}

function yourNames() {
  const names = new Map((S.owner?.names ?? []).map((n) => [n.name, { name: n.name, id: n.id, state: 'yours' }]));
  for (const c of Object.values(S.acct.claims)) {
    if (names.has(c.name) || !['committed', 'revealed'].includes(c.state)) continue;
    names.set(c.name, { ...c, state: 'claiming' });
  }
  if (!names.size) return null;
  return windowBox('Your names', h('ul', { class: 'list' }, [...names.values()].map((n) => h('li', {},
    h('b', { class: 'mono grow', text: n.name }),
    n.state === 'claiming' ? h('span', { class: 'hint', text: 'claiming…' })
      : S.acct.name === n.name ? h('span', { class: 'ok', text: 'your site’s name' })
        : h('button', { type: 'button', class: 'btn small', text: 'Use for my site', onclick: async () => {
          Object.assign(S.acct, { name: n.name, registrationId: n.id });
          await saveAcct();
          render();
        } }),
    outLink(mirror(n.name), 'Visit', 'btn small')))));
}

// ---------------------------------------------------------------- 2. build

async function getDraft() {
  if (S.draft) return S.draft;
  const saved = await S.store.get(draftKey());
  if (saved) return (S.draft = saved);
  if (S.acct.rootId) {
    const site = await S.chain.site(S.acct.rootId);
    if (site?.version) {
      const { files } = await S.chain.versionFiles(site.version.tree);
      if (S.acct.rings === null) S.acct.rings = site.version.rings ?? [];
      return (S.draft = { files, active: 'index.html', page: 'index.html', base: site.version.id });
    }
  }
  // A guest's draft, from before the wallet
  const guest = me() && await S.store.get(`draft:${network()}:guest:new`);
  if (guest && !S.acct.rootId) return (S.draft = guest);
  return null;
}

let saveTimer = null;
function saveDraft({ now = false } = {}) {
  if (!getJob('publish')?.running) clearJob('publish');
  clearTimeout(saveTimer);
  const write = async () => {
    if (!S.draft) return;
    await S.store.set(draftKey(), S.draft);
    const el = document.getElementById('saved');
    if (el) {
      el.textContent = 'Saved in this browser';
      el.classList.add('on');
    }
  };
  const el = document.getElementById('saved');
  if (el) {
    el.textContent = 'Saving…';
    el.classList.remove('on');
  }
  if (now) return write();
  saveTimer = setTimeout(write, 400);
}

async function viewBuild() {
  const draft = await getDraft();
  if (!draft) return templatePicker();
  S.shelf ??= await fetch('/gifs/api?limit=0').then((r) => r.ok, () => false);
  return editor(draft);
}

function templatePicker() {
  const upload = folderInput((list) => startDraft({}, list));
  // Each template's own page, drawn small in a sandboxed preview frame (onPreviewMessage sends it the page)
  const picture = (t) => {
    if (!t.files['index.html']) return h('div', { class: 'thumb', 'aria-hidden': 'true', text: t.title });
    const frame = h('iframe', { src: 'preview.html', sandbox: 'allow-scripts', tabindex: '-1', title: '',
      'data-thumb': t.id, loading: 'lazy' });
    return h('div', { class: `thumb${t.id === 'blank' ? ' blank' : ''}`, 'aria-hidden': 'true' }, frame);
  };
  const cards = h('div', { class: 'cards' },
    S.templates.map((t) => h('button', { type: 'button', class: 'card', onclick: () => startDraft(t.files) },
      picture(t), h('b', { text: t.title }), h('span', { class: 'hint', text: t.about }))),
    h('button', { type: 'button', class: 'card', onclick: () => upload.click() },
      h('div', { class: 'thumb upload', 'aria-hidden': 'true', text: 'Your files' }),
      h('b', { text: 'Upload my own site' }), h('span', { class: 'hint', text: 'A folder with an index.html.' })));
  // The pictures are 1000 px pages scaled to their card
  new ResizeObserver(() => {
    for (const f of cards.querySelectorAll('.thumb iframe')) {
      const scale = f.parentElement.clientWidth / 1000;
      f.style.transform = `scale(${scale})`;
      f.style.height = `${f.parentElement.clientHeight / scale}px`;
    }
  }).observe(cards);
  return windowBox('Pick a template',
    h('p', { text: 'Start from a template, then make it yours. You can change everything, and nothing is ' +
      'published until you say so.' }),
    cards, upload);
}

async function startDraft(files, incoming = []) {
  const added = addFiles(files, incoming);
  S.draft = { files: added.files, active: 'index.html', page: 'index.html', base: null };
  if (!added.files['index.html']) S.draft.active = Object.keys(added.files)[0] ?? 'index.html';
  await saveDraft({ now: true });
  render({ focus: true });
}

// Hidden file pickers, opened by buttons (a label can't take focus)
function fileInput(onFiles, { folder = false, multiple = true } = {}) {
  const input = h('input', { type: 'file', multiple, hidden: true, webkitdirectory: folder, tabindex: '-1' });
  input.addEventListener('change', async () => {
    const list = await Promise.all([...input.files].map(async (f) => ({ path: f.webkitRelativePath || f.name,
      bytes: new Uint8Array(await f.arrayBuffer()) })));
    input.value = '';
    onFiles(list);
  });
  return input;
}
const folderInput = (onFiles) => fileInput(onFiles, { folder: true });

async function readDrop(dt) {
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((done, fail) => entry.file(done, fail));
      out.push({ path: prefix + file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((done, fail) => reader.readEntries(done, fail));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) for (const e of entries) await walk(e, '');
  else for (const f of dt.files) out.push({ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  return out;
}

function meter(files) {
  const f = floppy(draftBytes(files));
  const fill = h('div', { class: 'fill' });
  fill.style.width = `${f.percent}%`;
  return h('div', { class: `meter${f.over ? ' over' : ''}`, id: 'meter' },
    h('div', { class: 'row' }, h('b', { text: '\u{1F4BE} Floppy' }),
      h('span', { text: `${formatBytes(f.bytes)} of 1.44 MB (${f.percent}%)` }),
      f.over && h('span', { class: 'bad', text: 'Bigger than a floppy: it still works, but costs more.' })),
    h('div', { class: 'bar', role: 'progressbar', 'aria-label': 'Space used on the floppy', 'aria-valuemin': 0,
      'aria-valuemax': FLOPPY, 'aria-valuenow': f.bytes, 'aria-valuetext': `${formatBytes(f.bytes)} of 1.44 MB` },
    fill));
}

function previewPage(d) {
  if (d.files[d.page] && isHtml(d.page)) return d.page;
  if (d.files['index.html']) return 'index.html';
  return Object.keys(d.files).find(isHtml) ?? null;
}

let previewTimer = null;
function sendPreview() {
  const frame = document.getElementById('preview');
  const d = S.draft;
  if (!frame?.contentWindow || !d) return;
  const page = previewPage(d);
  let html;
  try {
    html = page ? renderPreview(d.files, page)
      : '<!doctype html><p style="font:16px sans-serif">Add an HTML page to see a preview.</p>';
  } catch (err) {
    html = `<!doctype html><pre>${String(err.message).replace(/</g, '&lt;')}</pre>`;
  }
  const label = document.getElementById('preview-label');
  const base = label?.dataset.base ?? 'Preview';
  if (label) label.textContent = page ? `${base}: ${page}` : base;
  frame.contentWindow.postMessage({ html }, '*');
}

function onPreviewMessage(e) {
  // A template's picture asks for its page
  const thumb = [...document.querySelectorAll('iframe[data-thumb]')].find((f) => f.contentWindow === e.source);
  if (thumb) {
    const t = S.templates.find((x) => x.id === thumb.dataset.thumb);
    if (e.data?.niPreview === 'ready' && t) {
      let html;
      try {
        html = renderPreview(t.files, 'index.html');
      } catch {
        return;
      }
      thumb.contentWindow.postMessage({ html }, '*');
    }
    return;
  }
  const frame = document.getElementById('preview');
  if (!frame || e.source !== frame.contentWindow || !S.draft) return;
  const m = e.data ?? {};
  if (m.niPreview === 'ready') return sendPreview();
  if (m.niPreview === 'open' && S.draft.files[m.path]) {
    S.draft.active = m.path;
    if (isHtml(m.path)) S.draft.page = m.path;
    saveDraft();
    render();
  } else if (m.niPreview === 'external') {
    const note = document.getElementById('preview-note');
    if (note) note.textContent = `Links to other sites (${String(m.href).slice(0, 60)}) open on the live site.`;
  }
}

function editor(d) {
  const paths = Object.keys(d.files);
  if (!d.files[d.active]) d.active = paths[0];
  const status = h('p', { class: 'hint', 'aria-live': 'polite', id: 'files-status' });
  const addIncoming = (list) => {
    const r = addFiles(d.files, list);
    d.files = r.files;
    if (r.added.length) d.active = r.added.find((p) => p === 'index.html') ?? r.added[0];
    saveDraft();
    render();
    const skipped = r.skipped.map((s) => `${s.path} (${s.why})`).join(', ');
    setTimeout(() => {
      const el = document.getElementById('files-status');
      if (el) el.textContent = `Added ${r.added.length} file${r.added.length === 1 ? '' : 's'}.` +
        (skipped ? ` Skipped: ${skipped}.` : '');
    });
  };
  const pickFiles = fileInput(addIncoming);
  const pickFolder = folderInput(addIncoming);

  const nameBox = h('div');
  const askName = (label, initial, apply) => {
    const input = h('input', { value: initial, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
    const msg = h('p', { class: 'hint', 'aria-live': 'polite' });
    nameBox.replaceChildren(h('form', { class: 'grid', onsubmit: (e) => {
      e.preventDefault();
      try {
        apply(input.value.trim());
        saveDraft();
        render();
      } catch (err) {
        say(msg, err.message, 'bad');
      }
    } }, field('file-name', label, input, 'Letters, digits, - _ . and / for folders: about.html, img/me.gif'),
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn small go', text: 'OK' }),
      h('button', { type: 'button', class: 'btn small', text: 'Cancel', onclick: () => nameBox.replaceChildren() })),
    msg));
    input.focus();
    input.select();
  };

  const list = h('ul', { class: 'sunken', 'aria-label': 'Files' }, paths.map((p) => h('li', {},
    h('button', { type: 'button', 'aria-current': String(p === d.active), text: p, onclick: () => {
      d.active = p;
      if (isHtml(p)) d.page = p;
      saveDraft();
      render();
    } }))));

  const files = h('div', { class: 'files' }, h('h2', { class: 'hint', text: 'Files' }), list,
    h('div', { class: 'tools' },
      h('button', { type: 'button', class: 'btn small', text: 'New file', onclick: () => askName('New file name',
        freePath(d.files, 'page.html'), (path) => {
          if (normalizePath(path) !== path) throw new Error(`"${path}" can't be a file name`);
          if (d.files[path]) throw new Error(`There is already a file called ${path}`);
          const body = isHtml(path) ? `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n` +
            `<title>${path}</title>\n</head>\n<body>\n<h1>${path}</h1>\n<p><a href="index.html">Home</a></p>\n` +
            '</body>\n</html>\n' : '\n';
          d.files = sortFiles({ ...d.files, [path]: makeFile(path, body) });
          d.active = path;
          if (isHtml(path)) d.page = path;
        }) }),
      h('button', { type: 'button', class: 'btn small', text: 'Rename', onclick: () => askName(`Rename ${d.active}`,
        d.active, (path) => {
          d.files = renameFile(d.files, d.active, path);
          if (d.page === d.active) d.page = path;
          d.active = path;
        }) }),
      h('button', { type: 'button', class: 'btn small', text: 'Upload files', onclick: () => pickFiles.click() }),
      h('button', { type: 'button', class: 'btn small', text: 'Upload folder', onclick: () => pickFolder.click() }),
      h('button', { type: 'button', class: 'btn small danger', text: 'Delete', onclick: () => {
        if (!confirm(`Delete ${d.active} from your draft?`)) return;
        const rest = { ...d.files };
        delete rest[d.active];
        d.files = sortFiles(rest);
        d.active = Object.keys(d.files)[0];
        saveDraft();
        render();
      } })),
    nameBox, status, pickFiles, pickFolder,
    h('p', { class: 'hint', text: 'Tip: drag files or a whole folder onto the editor.' }));

  const file = d.files[d.active];
  let code;
  if (file && isTextPath(d.active)) {
    const ta = h('textarea', { id: 'code', spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off',
      wrap: 'off', value: decodeText(file.body) });
    ta.addEventListener('input', () => {
      d.files[d.active] = makeFile(d.active, encodeText(ta.value));
      saveDraft();
      document.getElementById('meter')?.replaceWith(meter(d.files));
      const f = floppy(draftBytes(d.files));
      const size = document.getElementById('size');
      if (size) size.textContent = `${formatBytes(f.bytes)} \u00b7 ${f.percent}% of a floppy`;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(sendPreview, 250);
    });
    ta.addEventListener('keydown', (e) => {
      // Tab types two spaces; Escape then Tab leaves the editor
      if (e.key !== 'Tab' || e.shiftKey || ta.dataset.escaped) return;
      e.preventDefault();
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    });
    ta.addEventListener('keyup', (e) => {
      if (e.key === 'Escape') ta.dataset.escaped = '1';
    });
    ta.addEventListener('blur', () => delete ta.dataset.escaped);
    code = h('div', { class: 'code' }, h('label', { for: 'code', text: `Editing ${d.active}` }), ta);
  } else if (file) {
    const type = contentTypeFor(d.active);
    code = h('div', { class: 'code' }, h('p', { class: 'hint', text: d.active }),
      h('div', { class: 'binary sunken' }, type.startsWith('image/') ? h('img', { src: dataUrl(file), alt: d.active })
        : h('p', { text: 'A binary file: it is published as it is.' }),
      h('p', { text: formatBytes(file.body.length) })));
  } else {
    code = h('div', { class: 'code' }, h('p', { text: 'No files yet: upload some, or add a new file.' }));
  }

  const view = previewPane();

  const drop = h('div', { class: 'drop', hidden: true, text: 'Drop files or a folder' });
  const ed = h('div', { class: `editor ${S.mode}` }, files, code, view, drop);
  let depth = 0;
  ed.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth++;
    drop.hidden = false;
  });
  ed.addEventListener('dragleave', () => {
    if (--depth <= 0) drop.hidden = true;
  });
  ed.addEventListener('dragover', (e) => e.preventDefault());
  ed.addEventListener('drop', async (e) => {
    e.preventDefault();
    depth = 0;
    drop.hidden = true;
    addIncoming(await readDrop(e.dataTransfer));
  });

  const problem = draftProblem(d.files);
  // The toolbar: how much of the page is preview, and Publish always in reach
  const modes = h('div', { class: 'seg', role: 'group', 'aria-label': 'Layout' },
    [['edit', 'Code'], ['split', 'Split'], ['preview', 'Preview']].map(([id, text]) => h('button', { type: 'button',
      text, 'aria-pressed': String(S.mode === id), onclick: (e) => {
        S.mode = id;
        ed.className = `editor ${id}`;
        for (const b of modes.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      } })));
  const f = floppy(draftBytes(d.files));
  const shelfBtn = S.shelf && h('button', { type: 'button', class: 'btn small', 'aria-pressed': String(S.shelfOpen),
    'aria-controls': 'shelf', text: 'GIFs', onclick: () => {
      S.shelfOpen = !S.shelfOpen;
      render();
    } });
  const bar = h('div', { class: 'toolbar' }, modes, shelfBtn,
    h('span', { class: 'grow row' }, problem ? h('span', { class: 'hint bad', text: problem })
      : h('span', { class: 'saved on', id: 'saved', 'aria-live': 'polite', text: 'Saved in this browser' })),
    h('span', { class: 'hint size', id: 'size', text: `${formatBytes(f.bytes)} \u00b7 ${f.percent}% of a floppy` }),
    h('button', { type: 'button', class: 'btn go', text: 'Next: Publish', disabled: Boolean(problem),
      onclick: () => go('publish') }));
  return windowBox(S.acct.rootId ? `Edit ${S.acct.name ?? 'your site'}` : 'Build your site', bar,
    S.shelf && S.shelfOpen ? gifShelf(d) : null, ed, meter(d.files),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn', text: 'Start over', onclick: async () => {
        if (!confirm('Start over from a template? Your unpublished changes are lost.')) return;
        S.draft = null;
        await S.store.del(draftKey());
        render();
      } }),
      h('span', { class: 'grow hint' }, 'It saves as you type; ',
        h('kbd', { text: /Mac|iP/.test(navigator.platform) ? '\u2318S' : 'Ctrl+S' }), ' saves at once. ',
        h('kbd', { text: 'F' }), ' outside the code shows the preview full screen.')));
}

/**
 * The GIF shelf: the server's archive of GeoCities GIFs, searchable by name and place. A pick is added to the draft
 * as img/<name>.gif, with an <img> at the code's caret (or before </body> of the page in the preview).
 */
function gifShelf(d) {
  const PAGE = 60;
  const q = S.shelfQuery;
  const grid = h('div', { class: 'shelf-grid', role: 'list' });
  const count = h('span', { class: 'hint' });
  const more = h('button', { type: 'button', class: 'btn small', text: 'More', hidden: true });
  const status = h('p', { class: 'hint', 'aria-live': 'polite', id: 'shelf-status' });
  let seq = 0;

  const tile = (gif) => h('button', { type: 'button', class: 'shelf-gif', role: 'listitem',
    title: `${gif.name} \u00b7 ${gif.width}\u00d7${gif.height} \u00b7 ${formatBytes(gif.bytes)}\n` +
      `${gif.from.replace(/^https?:\/\//, '')} (${gif.year})`,
    'aria-label': `Add ${gif.name}, ${gif.width} by ${gif.height}`, onclick: () => add(gif) },
  h('img', { src: gif.url, alt: '', loading: 'lazy', width: String(gif.width), height: String(gif.height) }));

  const show = (page, append) => {
    if (!append) grid.replaceChildren();
    grid.append(...page.gifs.map(tile));
    const shown = grid.children.length;
    count.textContent = page.total ? `${shown.toLocaleString()} of ${page.total.toLocaleString()}` : 'No GIFs match';
    more.hidden = shown >= page.total;
  };
  const load = async (append = false) => {
    const offset = append ? grid.children.length : 0;
    const key = `${q.q}|${q.shape}`;
    if (!append && S.shelfCache?.key === key) return show(S.shelfCache, false);
    const mine = ++seq;
    count.textContent = 'Looking…';
    try {
      const params = new URLSearchParams({ q: q.q, shape: q.shape, offset: String(offset), limit: String(PAGE) });
      const r = await fetch(`/gifs/api?${params}`);
      if (!r.ok) throw new Error(`the GIF shelf answered ${r.status}`);
      const page = await r.json();
      if (mine !== seq) return;
      const kept = append && S.shelfCache?.key === key ? S.shelfCache.gifs : [];
      S.shelfCache = { key, total: page.total, gifs: [...kept, ...page.gifs] };
      show(page, append);
    } catch (err) {
      if (mine === seq) count.textContent = friendly(err);
    }
  };
  more.addEventListener('click', () => load(true));

  async function add(gif) {
    // the caret, while the page is open in the code; else the page in the preview, before </body>
    const ta = document.getElementById('code');
    const onPage = isHtml(d.active) && ta;
    const page = onPage ? d.active : d.page ?? 'index.html';
    say(status, `Adding ${gif.name}…`);
    try {
      const r = await fetch(gif.url);
      if (!r.ok) throw new Error(`the GIF shelf answered ${r.status}`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      const out = insertGif(d.files, page, onPage ? ta.selectionStart : undefined, gif, bytes);
      d.files = out.files;
      saveDraft();
      await render();
      const where = d.files[page] ? ` and put it on ${page}` : '';
      const el = document.getElementById('shelf-status');
      if (el) el.textContent = `Added ${out.path} (${formatBytes(bytes.length)})${where}.`;
    } catch (err) {
      say(status, friendly(err), 'bad');
    }
  }

  let typing;
  const search = h('input', { type: 'search', id: 'gq', value: q.q, autocomplete: 'off', spellcheck: 'false',
    placeholder: 'alien, email, flame, construction, Area51…', 'aria-label': 'Search the GIFs' });
  search.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      q.q = search.value.trim();
      load();
    }, 300);
  });
  const shapes = h('div', { class: 'seg', role: 'group', 'aria-label': 'Shape' },
    [['', 'All'], ['square', 'Square'], ['wide', 'Wide'], ['banner', 'Banners'], ['tall', 'Tall']].map(([id, text]) =>
      h('button', { type: 'button', text, 'aria-pressed': String(q.shape === id), onclick: (e) => {
        q.shape = id;
        for (const b of shapes.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        load();
      } })));
  load();
  return h('section', { class: 'shelf', id: 'shelf', 'aria-label': 'GIF shelf' },
    h('div', { class: 'row' }, h('h2', { class: 'shelf-title', text: 'GIF shelf' }), search, shapes, count),
    grid,
    h('div', { class: 'row' }, more, status),
    h('p', { class: 'hint' }, 'GIFs from GeoCities (1995\u20132009), saved by the Internet Archive; point at one ' +
      'to see where it came from. Click one to add it to your site. Publishing writes it onto Litecoin for good, ' +
      'so pick ones you are glad to keep.'));
}

/**
 * The draft's page in the sandboxed preview frame (#preview: sendPreview fills it), with its width (desktop or
 * phone) and a full-screen view that Escape or Close leaves. Built and Publish both show it.
 */
function previewPane({ label = 'Preview' } = {}) {
  const frame = h('div', { class: `frame ${S.preview}` },
    h('iframe', { id: 'preview', title: 'Preview of your page', src: 'preview.html', sandbox: 'allow-scripts' }));
  const widths = h('div', { class: 'seg', role: 'group', 'aria-label': 'Preview width' },
    [['desktop', 'Desktop'], ['phone', 'Phone']].map(([id, text]) => h('button', { type: 'button', text,
      'aria-pressed': String(S.preview === id), onclick: (e) => {
        S.preview = id;
        frame.className = `frame ${id}`;
        for (const b of widths.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      } })));
  const full = h('button', { type: 'button', class: 'btn small', id: 'full', text: 'Full screen',
    'aria-pressed': 'false', onclick: () => toggleFull(view) });
  const view = h('div', { class: 'view' },
    h('div', { class: 'view-bar' }, h('span', { id: 'preview-label', 'data-base': label, text: label }), widths, full),
    frame,
    h('p', { class: 'hint', id: 'preview-note', 'aria-live': 'polite' }));
  return view;
}

// The preview over the whole window, and back; the frame stays the same element, so nothing reloads
function toggleFull(view = document.querySelector('.view'), on = !view?.classList.contains('full')) {
  if (!view) return;
  view.classList.toggle('full', on);
  document.body.classList.toggle('has-full', on);
  const btn = view.querySelector('#full');
  if (btn) {
    btn.textContent = on ? 'Close' : 'Full screen';
    btn.setAttribute('aria-pressed', String(on));
    btn.focus();
  }
}

// ---------------------------------------------------------------- 3. publish

async function viewPublish() {
  const d = await getDraft();
  if (!d) {
    return windowBox('Publish', h('p', { text: 'Build your site first.' }),
      h('a', { class: 'btn big go', href: '#build', text: 'Go to Build' }));
  }
  const problem = draftProblem(d.files);
  if (problem) {
    return windowBox('Publish', h('p', { class: 'warn', text: problem }),
      h('a', { class: 'btn', href: '#build', text: 'Back to Build' }));
  }
  const rootId = S.acct.rootId ?? null;
  const name = S.acct.name ?? null;
  // A new version lists the same webrings as HEAD unless they were changed here
  if (rootId && S.acct.rings === null) {
    S.acct.rings = (await S.chain.site(rootId).catch(() => null))?.version?.rings ?? null;
    if (S.acct.rings) await saveAcct();
  }
  const found = name ? await S.chain.name(name).catch(() => null) : null;
  const canPoint = Boolean(name && S.acct.registrationId && found?.registration?.owner === me()
    && (!rootId || found?.set?.site !== rootId));
  const point = h('input', { type: 'checkbox', id: 'point', checked: true });
  const message = h('input', { id: 'message', autocomplete: 'off', maxlength: 200,
    placeholder: rootId ? 'New photos, fixed a typo…' : 'First version', value: S.publishNote ?? '' });
  const area = h('div');
  const make = () => {
    S.publishNote = message.value;
    area.replaceChildren(publishCheckout({ d, rootId, name, found, pointName: canPoint && point.checked,
      message: message.value.trim() || (rootId ? undefined : 'First version') }));
  };
  let timer;
  message.addEventListener('input', () => {
    if (getJob('publish')?.running) return;
    clearTimeout(timer);
    clearJob('publish');
    timer = setTimeout(make, 600);
  });
  point.addEventListener('change', () => {
    clearJob('publish');
    make();
  });
  make();
  // What goes live, big, beside what it takes
  return windowBox(rootId ? 'Publish a new version' : 'Publish your site',
    h('div', { class: 'publish' },
      previewPane({ label: 'Goes live' }),
      h('div', { class: 'grid publish-side' },
        h('p', { text: rootId ? 'Your changes become the next version. Older versions stay on-chain, and you can ' +
          'restore any of them.' : 'This puts your site on Litecoin: its home (it stays the same forever) and its ' +
          'first version.' }),
        field('message', 'What changed?', message, rootId ? 'A short note for your history.' : 'Optional.'),
        canPoint && h('label', {}, point, ` Point ${name} at this site`),
        area,
        h('a', { class: 'btn', href: '#build', text: 'Back to editing' }))));
}

function publishCheckout({ d, rootId, name, found, pointName, message }) {
  return checkout({
    key: 'publish',
    plan: (w) => planPublish(S.chain, w, { rootId, files: d.files, message, rings: S.acct.rings ?? undefined,
      pointName: pointName ? { registrationId: S.acct.registrationId, records: found?.set?.records ?? undefined }
        : null }),
    rows: (p) => {
      const v = p.version;
      const fresh = [...v.added, ...v.changed].filter((x) => !v.reused.includes(x));
      return [
        ...(rootId ? [] : [['Site home', 'the page that always shows your newest version',
          `${formatBytes(p.flows[0].plan.inscriptions[0].body.length)}, once`]]),
        ['New files', fresh.length ? fresh.join(', ') : 'none', `${formatBytes(v.bytes)} to inscribe`],
        ['Reused files', v.reused.length ? v.reused.join(', ') : 'none', 'already on-chain: free'],
        ...(v.removed.length ? [['Removed', v.removed.join(', '), '']] : []),
        ...(pointName ? [['Name', `${name} → this site`, '']] : []),
      ];
    },
    confirm: rootId ? 'Publish new version' : 'Publish my site',
    title: rootId ? 'Publishing your new version' : 'Publishing your site',
    steps: ['Sign', 'Send', `Wait for a block (${blocks(1)})`, 'Go live on the mirror'],
    run: (p, job) => runPublish(p, job, { name, pointName }),
    done: publishDone,
  });
}

async function runPublish(p, job, { name, pointName, restoreOf }) {
  const wallet = S.wallet;
  job.step(1);
  const last = await send(S.chain, wallet, p.flows);
  if (!S.acct.rootId) {
    const draft = S.draft;
    S.acct.rootId = p.rootId;
    if (draft) await S.store.set(draftKey(p.rootId), draft);
    await S.store.del(`draft:${network()}:${me()}:new`);
    await S.store.del(`draft:${network()}:guest:new`);
  }
  if (S.acct.rings === null) S.acct.rings = [];
  await saveAcct();
  job.step(2);
  const height = await S.chain.mined(last);
  job.step(3);
  const site = await S.chain.until(async () => {
    const s = await S.chain.site(p.rootId);
    return s?.versions?.some((v) => v.id === p.commitId) && s;
  });
  if (pointName) await S.chain.until(async () => (await S.chain.name(name))?.set?.site === p.rootId);
  const pointed = name && (pointName || (await S.chain.name(name).catch(() => null))?.set?.site === p.rootId);
  const number = site.versions.find((v) => v.id === p.commitId).number;
  if (S.draft) {
    S.draft.base = p.commitId;
    await S.store.set(draftKey(), S.draft);
  }
  if (restoreOf) S.draft = null;
  return { rootId: p.rootId, commitId: p.commitId, number, height, name: pointed ? name : null, restoreOf };
}

function publishDone(r) {
  const url = r.name ? mirror(r.name) : mirror(r.rootId);
  return h('div', { class: 'live' },
    h('h2', { text: r.restoreOf ? `Version ${r.restoreOf} is back, as version ${r.number}.` : 'Your site is live!' }),
    outLink(url, url, 'big-link'),
    h('p', { text: `Version ${r.number}, in block ${r.height}.` }),
    h('div', { class: 'row' }, h('span', { text: 'Site id:' }),
      h('span', { class: 'mono', text: short(r.rootId, 12, 6) }), copyButton(r.rootId, 'Copy id')),
    h('div', { class: 'row' }, h('a', { class: 'btn', href: '#history', text: 'See history' }),
      h('a', { class: 'btn', href: '#build', text: 'Keep editing' }), outLink(mirror(r.rootId), 'Open by id', 'btn')),
    h('details', {}, h('summary', { text: 'Details' }),
      h('p', { class: 'mono', text: `Site root inscription: ${r.rootId}` }),
      h('p', { class: 'mono', text: `Version inscription: ${r.commitId}` })));
}

// ---------------------------------------------------------------- 4. history

async function treeOf(root, number, id) {
  if (!S.trees.has(id)) S.trees.set(id, (await S.chain.site(root, number)).version.tree);
  return S.trees.get(id);
}

async function viewHistory() {
  const root = S.acct.rootId;
  if (!root) {
    return windowBox('History', h('p', { text: 'Your versions show here once your site is published.' }),
      h('a', { class: 'btn big go', href: '#build', text: 'Build your site' }));
  }
  const site = await S.chain.site(root);
  if (!site?.versions?.length) {
    return windowBox('History', h('p', { text: 'No versions yet: the first is on its way.' }));
  }
  const versions = site.versions;
  const trees = await Promise.all(versions.map((v) => treeOf(root, v.number, v.id)));
  const head = versions.at(-1);
  const where = S.acct.name ?? root;
  const rows = versions.map((v, i) => {
    const d = diffTrees(i ? trees[i - 1] : {}, trees[i]);
    const changes = [d.added.length && `${d.added.length} added`, d.changed.length && `${d.changed.length} changed`,
      d.removed.length && `${d.removed.length} removed`].filter(Boolean).join(', ') || 'no file changes';
    return h('tr', {}, h('th', { scope: 'row', text: `#${v.number}` }),
      h('td', { 'data-label': 'What changed', text: v.message ?? '' }),
      h('td', { class: 'num', 'data-label': 'Block', text: String(v.height) }),
      h('td', { 'data-label': 'Files', text: changes }),
      h('td', {}, h('div', { class: 'row' }, outLink(mirror(where, `@${v.number}`), `View #${v.number}`, 'btn small'),
        v.id === head.id ? h('span', { class: 'ok', text: 'Live now' })
          : h('button', { type: 'button', class: 'btn small', text: `Restore #${v.number}`, onclick: () => {
            restoreArea.replaceChildren(restoreCheckout(root, v, trees[i]));
            restoreArea.scrollIntoView({ block: 'nearest' });
          } }))));
  }).reverse();

  const restoreArea = h('div', { class: 'grid' });
  if (getJob('restore')) restoreArea.append(jobView({ key: 'restore', done: publishDone }));
  const options = (sel) => versions.map((v) => h('option', { value: String(v.number), selected: v.number === sel,
    text: `#${v.number} ${v.message ?? ''}`.trim() })).reverse();
  const from = h('select', {}, options(Math.max(1, head.number - 1)));
  const to = h('select', {}, options(head.number));
  const out = h('div', { class: 'grid', 'aria-live': 'polite' });
  const compare = h('form', { class: 'grid', onsubmit: (e) => {
    e.preventDefault();
    const a = versions.find((v) => v.number === Number(from.value));
    const b = versions.find((v) => v.number === Number(to.value));
    out.replaceChildren(comparison(trees[versions.indexOf(a)], trees[versions.indexOf(b)], a, b));
  } }, h('div', { class: 'row' }, field('cmp-from', 'From', from), field('cmp-to', 'To', to),
    h('button', { type: 'submit', class: 'btn', text: 'Compare' })), out);

  return [
    windowBox(`History of ${where.length > 40 ? short(where) : where}`,
      h('p', { class: 'hint', text: 'Newest first. Every version stays on-chain for good.' }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'stack' },
        h('thead', {}, h('tr', {}, ['Version', 'What changed', 'Block', 'Files', ''].map((t) => h('th', { scope: 'col',
          class: t === 'Block' ? 'num' : null, text: t })))), h('tbody', {}, rows))),
      restoreArea),
    windowBox('Compare two versions', compare),
  ];
}

function comparison(a, b, va, vb) {
  const d = diffTrees(a, b);
  const shown = h('div', { class: 'grid' });
  const item = (path, label, cls) => h('li', {}, h('span', { class: `mono grow ${cls}`, text: path }),
    h('span', { class: 'hint', text: label }),
    label === 'changed' && isTextPath(path) && h('button', { type: 'button', class: 'btn small', text: 'Show changes',
      onclick: async () => {
        shown.replaceChildren(h('p', { class: 'hint', text: 'Loading…' }));
        const [x, y] = await Promise.all([S.chain.file(a[path]), S.chain.file(b[path])]);
        const lines = foldDiff(diffLines(decodeText(x.bytes), decodeText(y.bytes)));
        shown.replaceChildren(h('h3', { text: `${path}: #${va.number} → #${vb.number}` }),
          h('pre', { class: 'diff', tabindex: '0', 'aria-label': `Changes in ${path}` }, lines.map((l) => l.op === '…'
            ? h('span', { class: 'skip', text: `… ${l.skipped} unchanged line${l.skipped === 1 ? '' : 's'}` })
            : h('span', { class: l.op === '+' ? 'add' : l.op === '-' ? 'del' : null,
              text: `${l.op === ' ' ? ' ' : l.op} ${l.text}` }))));
      } }));
  const items = [...d.added.map((p) => item(p, 'added', 'ok')), ...d.changed.map((p) => item(p, 'changed', '')),
    ...d.removed.map((p) => item(p, 'removed', 'bad'))];
  return h('div', { class: 'grid' },
    h('p', { text: items.length ? `From #${va.number} to #${vb.number}: ${d.added.length} added, ${d.changed.length} ` +
      `changed, ${d.removed.length} removed, ${d.same.length} the same.` : 'These two versions have the same files.' }),
    items.length && h('ul', { class: 'list' }, items), shown);
}

function restoreCheckout(root, v, tree) {
  clearJob('restore');
  return checkout({
    key: 'restore',
    plan: async (w) => {
      const { files, known } = await S.chain.versionFiles(tree);
      const p = await planPublish(S.chain, w, { rootId: root, files, known, message: `Restored version ${v.number}`,
        rings: S.acct.rings ?? undefined });
      return { ...p, files };
    },
    rows: (p) => [['Restore', `version ${v.number}${v.message ? ` (${v.message})` : ''}`, 'as a new version'],
      ['Files', `${Object.keys(p.files).length}, all already on-chain`, 'nothing to upload again']],
    confirm: `Restore version ${v.number}`,
    title: `Restoring version ${v.number}`,
    steps: ['Sign', 'Send', `Wait for a block (${blocks(1)})`, 'Go live on the mirror'],
    run: async (p, job) => {
      const r = await runPublish(p, job, { name: S.acct.name, restoreOf: v.number });
      S.draft = { files: p.files, active: 'index.html', page: 'index.html', base: p.commitId };
      await S.store.set(draftKey(), S.draft);
      return r;
    },
    done: publishDone,
  });
}

// ---------------------------------------------------------------- 5. settings

async function viewSettings() {
  const name = S.acct.name;
  const root = S.acct.rootId;
  const found = name ? await S.chain.name(name).catch(() => null) : null;
  const out = [];

  // The name: where it points, and its records
  if (name && found?.registration?.owner === me()) {
    const area = h('div', { class: 'grid' });
    const ltc = h('input', { value: found.set?.records?.ltc ?? '', autocomplete: 'off', spellcheck: 'false' });
    const avatar = h('input', { value: found.set?.records?.avatar ?? '', autocomplete: 'off', spellcheck: 'false',
      placeholder: '…i0' });
    const site = found.set?.site ?? root;
    const points = found.set?.site ? (found.set.site === root ? 'your site' : short(found.set.site)) : 'nothing yet';
    if (getJob('name')) area.append(jobView({ key: 'name', done: nameSaved }));
    const save = (records, label) => {
      clearJob('name');
      area.replaceChildren(checkout({
        key: 'name',
        plan: (w) => planSetName(S.chain, w, { registrationId: S.acct.registrationId ?? found.registration.id, site,
          records }),
        rows: () => [['Name', name, ''], ['Points at', site === root ? 'your site' : site, ''],
          ...Object.entries(records ?? {}).map(([k, v]) => [`Record: ${k}`, v, ''])],
        confirm: label, title: `Saving ${name}`, steps: ['Send', `Wait for a block (${blocks(1)})`],
        run: async (p, job) => {
          job.step(0);
          const last = await send(S.chain, S.wallet, p.flows);
          job.step(1);
          await S.chain.mined(last);
          return { name };
        },
        done: nameSaved,
      }));
    };
    out.push(windowBox(`Your name: ${name}`,
      h('p', {}, `${name} points at `, h('b', { text: points }), '.'),
      root && found.set?.site !== root && h('button', { type: 'button', class: 'btn go',
        text: `Point ${name} at my site`,
        onclick: () => save(found.set?.records ?? undefined, `Point ${name} at my site`) }),
      !site ? h('p', { class: 'hint', text: 'Publish your site first; then you can add records.' })
        : h('form', { class: 'grid', onsubmit: (e) => {
          e.preventDefault();
          const records = {};
          if (ltc.value.trim()) records.ltc = ltc.value.trim();
          if (avatar.value.trim()) records.avatar = avatar.value.trim();
          save(Object.keys(records).length ? records : undefined, 'Save records');
        } },
        h('h3', { text: 'Records' }),
        h('p', { class: 'hint', text: 'Public details people can look up by your name. Saving replaces all of them.' }),
        field('rec-ltc', 'Litecoin address (for tips)', ltc),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn small', text: "Use my wallet's address",
          onclick: () => (ltc.value = me()) })),
        field('rec-avatar', 'Avatar (an inscription id)', avatar),
        h('button', { type: 'submit', class: 'btn', text: 'Save records' })),
      area));
  } else {
    out.push(windowBox('Your name', h('p', { text: 'You have no name yet.' }),
      h('a', { class: 'btn go', href: '#name', text: 'Find your name' })));
  }

  // Webrings: the rings the site lists (in its next version), and a new ring
  const rings = S.acct.rings ?? [];
  const ringInput = h('input', { autocomplete: 'off', spellcheck: 'false', placeholder: '…i0' });
  const ringMsg = h('p', { class: 'hint', 'aria-live': 'polite' });
  const titles = await Promise.all(rings.map((id) => S.chain.api(`/ni/api/ring/${id}`).catch(() => null)));
  const ringArea = h('div', { class: 'grid' });
  if (getJob('ring')) ringArea.append(jobView({ key: 'ring', done: ringMade }));
  const title = h('input', { autocomplete: 'off', maxlength: 100 });
  const members = h('textarea', { rows: 3, spellcheck: 'false', value: name ?? root ?? '' });
  out.push(windowBox('Webrings',
    h('p', { text: 'Your site lists these webrings. Changes go out with your next version.' }),
    rings.length ? h('ul', { class: 'list' }, rings.map((id, i) => h('li', {},
      h('span', { class: 'grow' }, h('b', { text: titles[i]?.title ?? 'Webring' }), ' ', h('span', { class: 'mono hint',
        text: short(id) })),
      h('button', { type: 'button', class: 'btn small', text: 'Remove', onclick: async () => {
        S.acct.rings = rings.filter((r) => r !== id);
        await saveAcct();
        render();
      } })))) : h('p', { class: 'hint', text: 'None yet.' }),
    h('form', { class: 'row', onsubmit: async (e) => {
      e.preventDefault();
      const id = ringInput.value.trim();
      if (!/^[0-9a-f]{64}i\d+$/.test(id)) return say(ringMsg, 'A webring is an id like …i0.', 'bad');
      S.acct.rings = [...new Set([...rings, id])];
      await saveAcct();
      render();
    } }, field('ring-id', 'Join a webring (its id)', ringInput),
    h('button', { type: 'submit', class: 'btn', text: 'Add' })),
    ringMsg,
    h('details', {}, h('summary', { text: 'Start a new webring' }),
      h('form', { class: 'grid', onsubmit: (e) => {
        e.preventDefault();
        const list = members.value.split(/[\s,]+/).map((m) => m.trim()).filter(Boolean);
        clearJob('ring');
        ringArea.replaceChildren(checkout({
          key: 'ring',
          plan: (w) => planRing(S.chain, w, { title: title.value.trim(), members: list.map((m) => cleanName(m) ?? m) }),
          rows: () => [['Webring', title.value.trim(), ''], ['Members', list.join(', '), '']],
          confirm: 'Start the webring', title: 'Starting your webring',
          steps: ['Send', `Wait for a block (${blocks(1)})`],
          run: async (p, job) => {
            job.step(0);
            const last = await send(S.chain, S.wallet, p.flows);
            S.acct.rings = [...new Set([...(S.acct.rings ?? []), p.flows[0].ringId])];
            await saveAcct();
            job.step(1);
            await S.chain.mined(last);
            return { id: p.flows[0].ringId };
          },
          done: ringMade,
        }));
      } }, field('ring-title', 'Title', title), field('ring-members', 'Members', members,
        'Names or site ids, one per line.'), h('button', { type: 'submit', class: 'btn', text: 'Review' }))),
    ringArea));

  // Transfer
  const what = h('select', {}, name && h('option', { value: 'name', text: `My name (${name})` }),
    root && h('option', { value: 'site', text: 'My site (its home and all its versions)' }));
  const to = h('input', { autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const sure = h('input', { autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const sureWord = () => (what.value === 'name' ? name : 'my site');
  what.addEventListener('change', () => {
    document.querySelector('label[for="mv-sure"]').textContent = `Type "${sureWord()}" to confirm`;
  });
  const moveArea = h('div', { class: 'grid', 'aria-live': 'polite' });
  if (name || root) {
    out.push(windowBox('Transfer',
      h('p', { class: 'warn', text: 'Whoever holds the address you enter will own it: they can change it or give it ' +
        "away, and you can't undo a transfer. Double-check the address." }),
      h('form', { class: 'grid', onsubmit: async (e) => {
        e.preventDefault();
        const kind = what.value;
        const id = kind === 'name' ? (S.acct.registrationId ?? found?.registration?.id) : root;
        const label = sureWord();
        if (sure.value.trim().toLowerCase() !== label) {
          return moveArea.replaceChildren(h('p', { class: 'bad', text: `Type "${label}" to confirm.` }));
        }
        try {
          const wallet = await needWallet();
          const p = await planMove(S.chain, wallet, { id, to: to.value.trim() });
          moveArea.replaceChildren(h('p', { text: `Give ${label} to ${short(p.plan.to, 12, 8)}. Network fee: ` +
            `${formatLtc(p.plan.fee)} LTC.` }),
          p.alsoMoves.length && h('p', { class: 'warn',
            text: `${p.alsoMoves.length} other inscription(s) in the same output go with it.` }),
          h('button', { type: 'button', class: 'btn big danger', text: `Transfer ${label} now`, onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              await S.chain.esplora.sendRawTransaction(p.hex);
              if (kind === 'name') Object.assign(S.acct, { name: null, registrationId: null });
              else Object.assign(S.acct, { rootId: null, rings: null });
              await saveAcct();
              moveArea.replaceChildren(h('p', { class: 'ok', text: `Sent: ${label} moves with the next block.` }));
            } catch (err) {
              moveArea.replaceChildren(h('p', { class: 'bad', text: friendly(err) }));
            }
          } }));
        } catch (err) {
          moveArea.replaceChildren(h('p', { class: 'bad', text: friendly(err) }));
        }
      } }, field('mv-what', 'What', what), field('mv-to', 'To address', to),
      field('mv-sure', `Type "${name ?? 'my site'}" to confirm`, sure),
      h('button', { type: 'submit', class: 'btn danger', text: 'Review transfer' })),
      moveArea));
  }
  return out;
}

const nameSaved = ({ name }) => h('div', { class: 'live' }, h('p', { text: `Saved. ${name} is up to date.` }),
  outLink(mirror(name), `Visit ${name}`, 'btn'));
const ringMade = ({ id }) => h('div', { class: 'live' },
  h('p', { text: 'Your webring is on-chain. Your site lists it from your next version; share its id so others can ' +
    'join.' }),
  h('div', { class: 'row' }, h('span', { class: 'mono', text: short(id, 12, 6) }), copyButton(id, 'Copy id')));

// ---------------------------------------------------------------- the name index

/**
 * The index's first page, loaded once a visit: /ni/api/names, newest first. An index without that list (an older
 * ord) still answers search, which finds the .ltc names: then the page says how many of the total it shows.
 */
async function loadIndex() {
  if (S.index) return S.index;
  const [page, status] = await Promise.all([S.chain.names(), S.chain.status().catch(() => null)]);
  const total = status?.names ?? null;
  if (page) {
    S.index = { rows: indexRows(page), more: page.more, full: true, total };
  } else {
    const found = await S.chain.search(DEFAULT_TLD);
    const rows = indexRows(found).sort((a, b) => a.name.localeCompare(b.name));
    S.index = { rows, more: false, full: false, total };
  }
  return S.index;
}

async function moreNames() {
  const idx = S.index;
  const last = idx.rows.at(-1);
  const page = await S.chain.names({ before: last.id });
  idx.rows.push(...indexRows(page));
  idx.more = Boolean(page?.more);
}

// A name in the index: Visit when it is known to have a site, else Look up (the Name step says the rest)
function nameRow(r) {
  const lookUp = () => {
    S.query = r.name;
    go('name');
  };
  return h('li', {}, h('span', { class: 'n', title: r.name, text: r.name }),
    h('span', { class: 'when', text: r.time ? `claimed ${ago(r.time)}` : r.site ? 'has a site' : 'no site yet' }),
    h('span', { class: 'acts' }, r.site ? outLink(mirror(r.name), 'Visit', 'btn small')
      : h('button', { type: 'button', class: 'btn small', text: 'Look up', onclick: lookUp })));
}

function viewNames() {
  const input = h('input', { type: 'search', id: 'nq', autocomplete: 'off', autocapitalize: 'none',
    spellcheck: 'false', placeholder: 'Filter names', value: S.indexQuery, 'aria-label': 'Filter names' });
  const list = h('ul', { class: 'names', 'aria-live': 'polite' },
    Array.from({ length: 12 }, () => h('li', { class: 'ghost' })));
  const foot = h('div', { class: 'row' });
  const stats = h('p', { class: 'stats' });
  let found = null; // { q, rows }: what search found for the filter, past the pages loaded
  const paint = () => {
    const idx = S.index;
    const loaded = filterNames(idx.rows, S.indexQuery);
    const extra = found?.q === S.indexQuery
      ? found.rows.filter((r) => !loaded.some((l) => l.name === r.name)) : [];
    const rows = [...loaded, ...extra];
    list.replaceChildren(...(rows.length ? rows.map(nameRow) : [h('li', { class: 'empty' }, S.indexQuery
      ? `No name with “${S.indexQuery}” in it.` : 'No names yet.')]));
    const q = cleanName(S.indexQuery);
    foot.replaceChildren(...[
      idx.more && h('button', { type: 'button', class: 'btn', text: 'Load more names', onclick: async (e) => {
        e.target.disabled = true;
        await moreNames().catch(() => {});
        paint();
      } }),
      q && !idx.rows.some((r) => r.name === q) && h('button', { type: 'button', class: 'btn go',
        text: `Is ${q} free?`, onclick: () => {
          S.query = q;
          go('name');
        } }),
      !idx.full && h('span', { class: 'hint', text: 'This playground\u2019s index is older: it lists only names ' +
        'that end in .ltc, by name, and can\u2019t say when each was claimed.' }),
    ].filter(Boolean));
    stats.replaceChildren(
      h('span', {}, h('b', { text: (idx.total ?? idx.rows.length).toLocaleString('en-US') }), 'names'),
      h('span', {}, h('b', { text: rows.length.toLocaleString('en-US') }),
        S.indexQuery ? 'match' : idx.full ? 'shown, newest first' : 'shown'));
  };
  let timer = null;
  input.addEventListener('input', () => {
    S.indexQuery = input.value.trim();
    if (S.index) paint();
    // More names than are loaded: ask search too, a moment after the last key
    clearTimeout(timer);
    const q = S.indexQuery;
    if (!q || !S.index?.more) return;
    timer = setTimeout(async () => {
      const r = await S.chain.search(q).catch(() => null);
      if (q !== S.indexQuery || !list.isConnected) return;
      found = { q, rows: filterNames(indexRows(r), q) };
      paint();
    }, 350);
  });
  (async () => {
    try {
      await loadIndex();
      if (list.isConnected) paint();
    } catch (err) {
      list.replaceChildren(h('li', { class: 'empty', text: friendly(err) }));
    }
  })();
  return windowBox('Name index',
    h('p', { text: 'Every name claimed on this network. Each one is someone\u2019s for good; visit the ones with a ' +
      'site, or filter to see whether yours is taken.' }),
    h('div', { class: 'index-head' }, input, stats), list, foot);
}

// ---------------------------------------------------------------- inscribe a single file

function viewFile() {
  const area = h('div', { class: 'grid' });
  const parent = h('input', { autocomplete: 'off', spellcheck: 'false', placeholder: '…i0 (optional)' });
  const picked = h('p', { class: 'hint', 'aria-live': 'polite', text: 'No file chosen.' });
  let chosen = null;
  const input = fileInput(([f]) => {
    chosen = f;
    picked.textContent = f ? `${f.path}: ${formatBytes(f.bytes.length)}, ${contentTypeFor(f.path)}` : 'No file chosen.';
  }, { multiple: false });
  if (getJob('file')) area.append(jobView({ key: 'file', done: fileDone }));
  const quick = [S.acct.rootId && ['My site', S.acct.rootId], S.acct.registrationId && [S.acct.name,
    S.acct.registrationId]].filter(Boolean);
  return windowBox('Inscribe a single file',
    h('p', { text: 'Put one file on Litecoin: an image, a song, a page. Make it a child of something you hold to ' +
      'build a collection.' }),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', text: 'Choose a file',
      onclick: () => input.click() }), picked, input),
    field('parent', 'Child of', parent, 'An inscription you hold; leave empty for none.'),
    quick.length && h('div', { class: 'row' }, quick.map(([label, id]) => h('button', { type: 'button',
      class: 'btn small', text: label, onclick: () => (parent.value = id) }))),
    h('button', { type: 'button', class: 'btn big go', text: 'Review', onclick: () => {
      if (!chosen) return say(picked, 'Choose a file first.', 'bad');
      const f = chosen;
      const parentId = parent.value.trim() || undefined;
      clearJob('file');
      area.replaceChildren(checkout({
        key: 'file',
        plan: (w) => planFile(S.chain, w, { body: f.bytes, contentType: contentTypeFor(f.path), parentId }),
        rows: () => [['File', `${f.path} (${formatBytes(f.bytes.length)})`, ''],
          ...(parentId ? [['Child of', short(parentId), '']] : [])],
        confirm: 'Inscribe it', title: `Inscribing ${f.path}`, steps: ['Send', `Wait for a block (${blocks(1)})`],
        run: async (p, job) => {
          job.step(0);
          const last = await send(S.chain, S.wallet, p.flows);
          job.step(1);
          await S.chain.mined(last);
          return { id: p.flows[0].id };
        },
        done: fileDone,
      }));
    } }),
    area);
}

const fileDone = ({ id }) => h('div', { class: 'live' }, h('p', { text: 'Done: your file is on-chain.' }),
  h('div', { class: 'row' }, h('span', { class: 'mono', text: short(id, 12, 6) }), copyButton(id, 'Copy id'),
    outLink(`${S.config.mirror}/content/${id}`, 'Open', 'btn small')));

start().catch((err) => {
  main.replaceChildren(windowBox("The builder can't start", h('p', { class: 'warn', text: friendly(err) })));
});
