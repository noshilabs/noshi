// ni-netview: the page. Everything on it comes from the API (data-api on <html>), live over server-sent events, or
// from the JSON every 15 seconds when the stream is refused. Text from the chain (names, messages, webring titles)
// only ever goes in as text, never as markup, and inside <bdi>, so right-to-left text in it can't reorder the words
// around it.

const root = document.documentElement;
const API = root.dataset.api || '/api';
const EXPLORER = (root.dataset.explorer || '').replace(/\/+$/, '');
/** A typical payment (one input, two outputs), to say what a fee rate costs */
const PAYMENT_VB = 141;
const BLOCK_VB = 999_000;
const LIVE_BLOCKS = 8;
const CHAINS = { main: 'Litecoin mainnet', test: 'Litecoin testnet', regtest: 'Litecoin regtest', signet: 'signet' };

const state = { node: null, mempool: null, blocks: null, index: null, picked: null, page: 1, detail: null,
  showTxs: null };
const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US');

/** An element: h('p', { class: 'x', href }, 'text', child…). Strings become text nodes. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const icon = (name, size = 16) => h('img', { class: 'icon', src: `icons/${name}-${size}.svg`, alt: '', width: size,
  height: size });
/** Text from the chain, isolated from the words around it. */
const bdi = (text) => h('bdi', {}, text);
const num = (n) => (n == null ? '—' : fmt.format(n));
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const short = (id) => (id.length > 20 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id);
const link = (path, text) => (EXPLORER ? h('a', { href: `${EXPLORER}${path}`, rel: 'noreferrer' }, text) : text);

/** litoshis → "0.00012345 LTC", trimmed to `digits` decimals where that loses nothing that matters */
function ltc(litoshis, digits = 8) {
  if (litoshis == null) return '—';
  const v = litoshis / 1e8;
  const abs = Math.abs(v);
  const d = abs >= 1000 ? 2 : abs >= 1 ? Math.min(digits, 4) : digits;
  return `${v.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })} LTC`;
}

function rate(r) {
  if (r == null) return '—';
  return `${r < 10 ? fmt.format(Math.round(r * 10) / 10) : fmt.format(Math.round(r))} lit/vB`;
}

function bytes(n) {
  if (n == null) return '—';
  if (n >= 1e9) return `${fmt.format(Math.round(n / 1e8) / 10)} GB`;
  if (n >= 1e6) return `${fmt.format(Math.round(n / 1e5) / 10)} MB`;
  if (n >= 1e3) return `${fmt.format(Math.round(n / 100) / 10)} kB`;
  return `${fmt.format(n)} bytes`;
}

function ago(time) {
  const s = Math.max(0, Math.round(Date.now() / 1000 - time));
  if (s < 45) return 'just now';
  if (s < 90) return 'a minute ago';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

function duration(s) {
  if (s == null) return '—';
  const d = Math.floor(s / 86_400);
  const hh = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${plural(d, 'day')} ${hh} h`;
  if (hh) return `${hh} h ${m} min`;
  return `${m} min`;
}

function meter(percent, warn = false) {
  const fill = h('div', { class: 'meter__fill' });
  fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  return h('div', { class: `meter${warn ? ' meter--warn' : ''}`, role: 'img', 'aria-label': `${percent}%` }, fill);
}

function props(rows) {
  return h('dl', { class: 'props' }, rows.filter(Boolean).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
}

function replace(el, ...children) {
  el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
}

const isMain = () => state.node?.chain === 'main';
const isPlay = () => state.node && state.node.chain !== 'main';

// ---------------------------------------------------------------- the strip

function nextCube(m) {
  const fill = h('span', { class: 'cube__fill' });
  const full = m.next ? m.next.weight / 4_000_000 : 0;
  fill.style.height = `${Math.round(Math.min(1, full) * 100)}%`;
  const range = m.next?.feeRange;
  return h('div', { class: 'blk', title: 'The next block, as a miner would make it from what is waiting now' },
    h('span', { class: 'cube cube--next' }, fill,
      h('span', { class: 'cube__face' },
        h('span', { class: 'cube__height' }, 'Next block'),
        m.next?.txs ? [h('span', {}, plural(m.next.txs, 'transaction')),
          h('span', {}, m.blocks > 1 ? `${fmt.format(m.blocks)} blocks waiting` : `${Math.round(full * 100)}% full`),
          h('span', { class: 'cube__fees' }, range ? `${feeNum(range[0])} – ${feeNum(range[1])}` : ''),
          h('span', {}, m.next.medianFee != null ? `~${rate(m.next.medianFee)}` : '')] :
          h('span', {}, 'Nothing waiting yet'))),
    h('span', { class: 'blk__ago' }, 'in about 2½ min'));
}

// A fee rate without its unit: tenths only below 10
const feeNum = (r) => (r == null ? '—' : fmt.format(r < 10 ? Math.round(r * 10) / 10 : Math.round(r)));
// A block's fee span, from the 10th percentile: its cheapest is often MWEB's HogEx, which pays nothing
const feeSpan = (fees) => `${feeNum(fees.percentiles?.[0] ?? fees.min)} – ${feeNum(fees.max)}`;
// Nothing but its new coins: the coinbase, and with MWEB the HogEx, which every MWEB block has
const isEmpty = (b) => b.txs <= (b.mweb ? 2 : 1);

const OP_ICON = { name: 'claim', set: 'point', ring: 'webring' };
const opIcon = (op) => (op.kind === 'commit' ? (op.version === 1 ? 'new-site' : 'publish') : OP_ICON[op.kind]);

function blockCube(b) {
  const fill = h('span', { class: 'cube__fill' });
  fill.style.height = `${Math.round(Math.min(1, (b.weight ?? 0) / 4_000_000) * 100)}%`;
  const counted = (b.ni?.ops ?? []).filter((op) => op.counts);
  const kinds = [...new Set(counted.map(opIcon))].slice(0, 3);
  const pressed = state.picked === b.height || (state.picked == null && b.height === state.blocks?.blocks[0]?.height);
  return h('button', { class: 'blk', type: 'button', 'aria-pressed': String(pressed),
    title: `Block ${num(b.height)}: open it`, onclick: () => pick(b.height) },
  h('span', { class: 'cube' }, fill,
    h('span', { class: 'cube__face' },
      h('span', { class: 'cube__height' }, num(b.height)),
      h('span', {}, plural(b.txs, 'transaction')),
      b.ni?.inscriptions ? h('span', {}, plural(b.ni.inscriptions, 'inscription')) : null,
      // A block with only its new coins has no fees to show
      h('span', { class: 'cube__fees' }, isEmpty(b) ? 'Empty block' : b.fees ? feeSpan(b.fees) : '—'),
      h('span', {}, !isEmpty(b) && b.fees?.median != null ? `~${rate(b.fees.median)}` : '')),
    kinds.length ? h('span', { class: 'cube__ops', 'aria-label': 'Something happened on The New Internet' },
      kinds.map((k) => h('img', { src: `icons/${k}-16.svg`, alt: '', width: 16, height: 16 }))) : null),
  h('span', { class: 'blk__ago', 'data-time': b.time }, ago(b.time)));
}

function renderStrip() {
  const el = $('strip');
  const { blocks, mempool, node } = state;
  if (node?.state === 'starting') return replace(el, h('p', { class: 'empty' }, `The node is starting: ${node.message}`));
  if (!blocks?.blocks?.length) return replace(el, h('p', { class: 'empty' }, blocks?.error ?? 'Reading the node…'));
  replace(el, mempool && !mempool.error ? nextCube(mempool) : null, h('span', { class: 'strip__rule' }),
    blocks.blocks.slice(0, LIVE_BLOCKS).map(blockCube));
}

// ---------------------------------------------------------------- the mempool

function renderMempool() {
  const el = $('mempool');
  const m = state.mempool;
  if (!m) return;
  if (m.error) return replace(el, h('p', { class: 'empty' }, `Can't read the mempool: ${m.error}`));
  const full = Math.min(100, Math.round((m.vsize / BLOCK_VB) * 100));
  const est = m.estimates ?? {};
  const level = (label, when, r) => h('div', {}, h('dt', {}, label), h('dd', {}, rate(r)),
    h('dd', { class: 'levels__cost' }, r == null ? `${when}: the node has no estimate yet` :
      `${when}: a payment costs about ${ltc(Math.ceil(r * PAYMENT_VB))}`));
  // Past 30,000 waiting, netview reads only the totals: no fees, no histogram
  const used = (m.histogram ?? []).filter((b) => b.txs);
  const most = Math.max(1, ...used.map((b) => b.vsize));
  replace(el,
    m.txs ? [h('p', { class: 'headline' }, h('span', { class: 'big' }, plural(m.txs, 'transaction')), h('span', {}, 'waiting')),
      h('p', { class: 'muted' }, m.totalFee == null ? `${bytes(m.vsize)} in all; too many to add up their fees here` :
        `${bytes(m.vsize)} in all, ${ltc(m.totalFee)} in fees`)] :
      [h('p', { class: 'big' }, 'Nothing waiting'), h('p', { class: 'muted' }, 'Every transaction sent so far is in a block.')],
    meter(m.blocks > 1 ? 100 : full, m.blocks > 1),
    h('p', { class: 'muted' }, m.blocks > 1 ? `Enough to fill ${fmt.format(m.blocks)} blocks` :
      `The next block is ${full}% full`),
    h('h3', { class: 'subhead' }, 'Fees now'),
    h('dl', { class: 'levels' },
      level('Next block', 'In about 2½ minutes', est[1]),
      level('Within 3 blocks', 'In about 8 minutes', est[3]),
      level('Within 6 blocks', 'In about 15 minutes', est[6]),
      h('div', {}, h('dt', {}, 'Lowest accepted'), h('dd', {}, rate(m.minFee)))),
    used.length ? [h('h3', { class: 'subhead' }, 'Waiting, by fee'),
      h('div', { class: 'hist' }, used.map((b) => {
        const bar = h('span');
        bar.style.width = `${Math.round((b.vsize / most) * 100)}%`;
        return h('div', { class: 'hist__row' },
          h('span', {}, b.to == null ? `${num(b.from)}+` : `${num(b.from)}–${num(b.to)}`),
          h('span', { class: 'hist__bar', title: bytes(b.vsize) }, bar),
          h('span', { class: 'hist__n' }, num(b.txs)));
      })),
      h('p', { class: 'note' }, 'Transactions by fee in lit/vB; the bars are their size.')] : null);
}

// ---------------------------------------------------------------- The New Internet

function opLine(op) {
  const inscription = (text) => link(`/inscription/${op.id}`, text);
  let text;
  if (op.kind === 'name') {
    text = op.counts ? [link(`/name/${op.name}`, bdi(op.name)), ' was claimed'] :
      ['A claim for ', bdi(op.name), ' that doesn’t count: someone was first'];
  } else if (op.kind === 'set') {
    text = op.counts ? [link(`/name/${op.name}`, bdi(op.name)), ' now points to ', link(`/inscription/${op.site}`,
      'a site')] : ['A pointer from someone who doesn’t hold the name'];
  } else if (op.kind === 'commit') {
    const message = op.message ? [': “', bdi(op.message), '”'] : [];
    if (!op.counts) text = ['A version of a site that doesn’t count'];
    else if (op.version === 1) text = [inscription('A new site'), ` was published (${plural(op.files, 'file')})`, ...message];
    else text = [inscription('A site'), ` was updated to version ${num(op.version)}`, ...message];
  } else if (op.kind === 'ring') {
    const title = op.title ? ['“', bdi(op.title), '”'] : ['A webring'];
    text = !op.counts ? ['A webring the index doesn’t know'] : op.update ?
      ['The webring ', ...title, ` changed: ${plural(op.members, 'member')}`] :
      ['A new webring, ', ...title, `, with ${plural(op.members, 'member')}`];
  } else {
    return null;
  }
  return h('li', { class: `op${op.counts ? '' : ' op--void'}` }, icon(opIcon(op)), h('span', {}, text));
}

function niWords(ni) {
  if (!ni) return 'Not read yet';
  if (ni.error) return 'Can’t read the index for this block';
  if (ni.pending) return 'Waiting for the index to reach this block…';
  if (ni.inscriptions == null) return state.index?.ord?.up === false ? 'ord, the index, isn’t answering' : 'Not read yet';
  const ins = ni.inscriptions ? plural(ni.inscriptions, 'inscription') : 'No inscriptions';
  const index = state.index?.ni;
  // Without the NI index only inscriptions are counted (the box above says so); below its start nothing counts
  if (!ni.active) return index?.up ? `${ins}. The New Internet starts at block ${num(index.start)} here.` : `${ins}.`;
  if (!ni.ops.length) return `${ins}.`;
  return `${ins}:`;
}

function tally(blocks) {
  const t = { names: 0, sites: 0, updates: 0, rings: 0, ringUpdates: 0, sets: 0 };
  for (const b of blocks) {
    for (const op of b.ni?.ops ?? []) {
      if (!op.counts) continue;
      if (op.kind === 'name') t.names++;
      else if (op.kind === 'set') t.sets++;
      else if (op.kind === 'ring') t[op.update ? 'ringUpdates' : 'rings']++;
      else if (op.version === 1) t.sites++;
      else t.updates++;
    }
  }
  const parts = [t.names && `${plural(t.names, 'name')} claimed`, t.sites && `${plural(t.sites, 'site')} published`,
    t.updates && `${plural(t.updates, 'site')} updated`, t.rings && `${plural(t.rings, 'new webring')}`,
    t.ringUpdates && `${plural(t.ringUpdates, 'webring')} changed`, t.sets && `${plural(t.sets, 'name')} pointed`]
    .filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

function renderNi() {
  const el = $('ni');
  const blocks = state.blocks?.blocks?.slice(0, LIVE_BLOCKS);
  if (!blocks?.length) return;
  const ni = state.index?.ni;
  $('ni-meta').textContent = `the last ${blocks.length} blocks`;
  const sum = tally(blocks);
  replace(el,
    ni && !ni.up ? h('p', { class: 'summary' }, 'The New Internet’s index isn’t running on this mirror yet, ' +
      'so only inscriptions are counted. Names, sites and webrings show here once it is.') :
      h('p', { class: 'summary' }, sum ? `In the last ${blocks.length} blocks: ${sum}.` :
        `Nothing new on The New Internet in the last ${blocks.length} blocks.`),
    h('ul', { class: 'activity' }, blocks.map((b) => h('li', {},
      h('div', { class: 'activity__head' },
        h('button', { class: 'activity__block', type: 'button', onclick: () => pick(b.height) }, `Block ${num(b.height)}`),
        h('span', { class: 'muted', 'data-time': b.time }, ago(b.time))),
      h('p', { class: 'muted' }, niWords(b.ni)),
      b.ni?.ops?.length ? h('ul', { class: 'ops' }, b.ni.ops.map(opLine)) : null,
      b.ni?.more ? h('p', { class: 'note' }, `${num(b.ni.more)} more text inscriptions not read`) : null))));
}

// ---------------------------------------------------------------- node, index, MWEB

function renderNode() {
  const el = $('node');
  const n = state.node;
  if (!n) return;
  if (n.error) return replace(el, h('p', { class: 'bad' }, 'The node is not answering'), h('p', { class: 'note' }, n.error));
  if (n.state === 'starting') return replace(el, h('p', { class: 'warn' }, 'Starting'), h('p', { class: 'muted' }, n.message));
  const words = { synced: ['ok', 'Synced: at the tip of the chain'], syncing: ['warn', `Catching up: ${n.sync}%`],
    reindexing: ['warn', `Rebuilding its index from disk: ${n.sync}%`] }[n.state];
  replace(el,
    h('p', { class: words[0] }, words[1]),
    meter(n.sync, n.state !== 'synced'),
    props([
      ['Chain', CHAINS[n.chain] ?? n.chain],
      ['Block', [num(n.height), n.headers > n.height ? h('span', { class: 'muted' }, ` of ${num(n.headers)}`) : null]],
      ['Peers', n.peers === 0 ? h('span', { class: n.chain === 'regtest' ? 'muted' : 'warn' },
        n.chain === 'regtest' ? 'none: a private test chain' : 'none yet') :
        [num(n.peers), n.peersIn != null ? h('span', { class: 'muted' }, ` (${num(n.peersOut)} out, ${num(n.peersIn)} in)`) : null]],
      ['Running for', duration(n.uptime)],
      ['Software', n.version],
      n.sizeOnDisk ? ['On disk', bytes(n.sizeOnDisk)] : null,
    ]));
  const badge = $('chain-badge');
  badge.hidden = false;
  badge.textContent = isMain() ? 'Mainnet' : n.chain === 'regtest' ? 'Play money' : CHAINS[n.chain] ?? n.chain;
  badge.className = `chain-badge${isMain() ? ' is-main' : isPlay() ? ' is-play' : ''}`;
}

function lagWords(x) {
  if (x.lag == null) return num(x.height);
  return [num(x.height), h('span', { class: x.lag > 2 ? 'warn' : 'muted' },
    x.lag === 0 ? ' · up to date' : ` · ${plural(x.lag, 'block')} behind`)];
}

function renderIndex() {
  const el = $('index');
  const ix = state.index;
  if (!ix) return;
  if (ix.error) return replace(el, h('p', { class: 'bad' }, ix.error));
  const { ord, ni } = ix;
  const count = (v) => (v == null ? h('span', { class: 'muted' }, 'not counted by this index') : num(v));
  replace(el,
    h('h3', { class: 'subhead subhead--first' }, 'ord: inscriptions and runes'),
    ord.up ? props([['Block', lagWords(ord)], ['Inscriptions', num(ord.inscriptions)],
      ['Runes', ord.runes == null ? h('span', { class: 'muted' }, 'not indexed') : num(ord.runes)]]) :
      h('p', { class: 'warn' }, 'Not answering'),
    h('h3', { class: 'subhead' }, 'The New Internet'),
    ni.up ? props([['Block', lagWords(ni)], ['Starts at', `block ${num(ni.start)}`], ['Names', count(ni.names)],
      ['Sites', count(ni.sites)], ['Webrings', count(ni.rings)], ['Guestbook entries', count(ni.signs)]]) :
      h('p', { class: 'muted' }, 'Not running on this mirror yet.'));
}

function renderMweb() {
  const el = $('mweb');
  const n = state.node;
  if (!n || n.error || n.state === 'starting') return;
  const tip = state.blocks?.blocks?.[0];
  const about = h('p', { class: 'note' }, 'MWEB (MimbleWimble Extension Blocks) keeps amounts and addresses private. ' +
    'Coins move in with a peg-in and out with a peg-out; in between, only the total is public.');
  if (!n.mweb?.active) {
    return replace(el, h('p', { class: 'muted' }, n.mweb ? 'Not active on this chain.' : 'This chain has no MWEB.'),
      about);
  }
  const recent = (state.blocks?.blocks ?? []).slice(0, LIVE_BLOCKS).filter((b) => b.mweb);
  const kernels = recent.reduce((s, b) => s + (b.mweb.kernels ?? 0), 0);
  const change = recent.reduce((s, b) => s + (b.mweb.change ?? 0), 0);
  replace(el,
    tip?.mweb?.pool != null ? [h('p', { class: 'big' }, ltc(tip.mweb.pool, 2)), h('p', { class: 'muted' }, 'held privately in MWEB')] :
      null,
    props([
      ['Active since', `block ${num(n.mweb.since)}`],
      recent.length ? [`Last ${recent.length} blocks`, `${plural(kernels, 'private transaction')}, ` +
        `${change > 0 ? '+' : change < 0 ? '−' : ''}${ltc(Math.abs(change), 4)} net`] : null,
    ]),
    about);
}

// ---------------------------------------------------------------- one block

function pick(height) {
  state.picked = height === state.blocks?.blocks?.[0]?.height ? null : height;
  state.page = 1;
  renderStrip();
  loadDetail(height, 1, true);
}

const TX_KIND = { coinbase: ['New coins and fees', ''], hogex: ['MWEB total', 'tag--mweb'], pegin: ['Into MWEB', 'tag--mweb'] };

function renderDetail() {
  const d = state.detail;
  const panel = $('block-panel');
  if (!d) return;
  panel.hidden = false;
  $('block-title').textContent = `Block ${num(d.height)}`;
  const t = d.transactions;
  const go = (page) => loadDetail(d.height, page, false);
  replace($('block-actions'), EXPLORER ? h('a', { class: 'btn', href: `${EXPLORER}/block/${d.height}`, rel: 'noreferrer' },
    'Explorer') : null);
  const rows = t.items.map((tx) => {
    const kind = TX_KIND[tx.kind];
    return h('tr', {},
      h('td', { class: 'txid' }, link(`/tx/${tx.txid}`, short(tx.txid))),
      h('td', {}, tx.ops ? h('span', { class: 'tag tag--ni' }, 'New Internet') : kind ? h('span', { class: `tag ${kind[1]}` },
        kind[0]) : 'Payment'),
      h('td', { class: 'num hide-narrow' }, `${tx.ins} → ${tx.outs}`),
      h('td', { class: 'num' }, ltc(tx.value, 4)),
      h('td', { class: 'num hide-narrow' }, num(tx.vsize)));
  });
  const m = d.mweb;
  replace($('block'),
    props([
      ['Mined', [new Date(d.time * 1000).toLocaleString(), h('span', { class: 'muted', 'data-time': d.time }, ` · ${ago(d.time)}`)]],
      ['Transactions', num(d.txs)],
      ['Size', `${bytes(d.size)} · ${Math.round((d.weight / 4_000_000) * 1000) / 10}% of a full block`],
      d.fees ? ['Fees', isEmpty(d) ? 'None: an empty block, only its new coins' :
        `${ltc(d.fees.total)} · ${feeSpan(d.fees)} lit/vB, ~${rate(d.fees.median)}`] : null,
      d.subsidy != null ? ['New coins', ltc(d.subsidy, 4)] : null,
      m ? ['MWEB', `${plural(m.kernels, 'private transaction')} · ${plural(m.pegins?.count ?? 0, 'peg-in')}, ` +
        `${plural(m.pegouts?.count ?? 0, 'peg-out')}`] : null,
      ['Hash', h('span', { class: 'mono' }, d.hash)],
    ]),
    h('h3', { class: 'subhead' }, 'On The New Internet'),
    h('p', { class: 'muted' }, niWords(d.ni)),
    d.ni?.ops?.length ? h('ul', { class: 'ops' }, d.ni.ops.map(opLine)) : null,
    txList(t, rows, go));
}

// The transactions are details: open on a wide screen, closed on a phone, until the visitor says otherwise
function txList(t, rows, go) {
  const box = h('details', { class: 'disclosure' },
    h('summary', {}, `Transactions (${num(t.total)})`),
    h('table', { class: 'txs' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Transaction'), h('th', {}, 'What'), h('th', { class: 'num hide-narrow' }, 'In → out'),
        h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num hide-narrow' }, 'vB'))),
      h('tbody', {}, rows)),
    t.pages > 1 ? h('div', { class: 'pager' },
      h('button', { class: 'btn', type: 'button', disabled: t.page <= 1, onclick: () => go(t.page - 1) }, '< Previous'),
      h('span', { class: 'muted' }, `Page ${num(t.page)} of ${num(t.pages)}`),
      h('button', { class: 'btn', type: 'button', disabled: t.page >= t.pages, onclick: () => go(t.page + 1) }, 'Next >')) :
      null);
  box.open = state.showTxs ?? matchMedia('(min-width: 1101px)').matches;
  box.addEventListener('toggle', () => {
    state.showTxs = box.open;
  });
  return box;
}

let detailSeq = 0;
async function loadDetail(height, page = 1, scroll = false) {
  const seq = ++detailSeq;
  try {
    const res = await fetch(`${API}/block/${height}?page=${page}`);
    // A proxy's own answer (429, 502) is text: say its status, not that it isn't JSON
    const body = await res.json().catch(() => (res.ok ? Promise.reject(new Error('not answering')) : {}));
    if (seq !== detailSeq) return;
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    state.detail = body;
    state.page = page;
    renderDetail();
    if (scroll && matchMedia('(max-width: 1100px)').matches) $('block-panel').scrollIntoView({ block: 'start' });
  } catch (err) {
    if (seq !== detailSeq) return;
    $('block-panel').hidden = false;
    replace($('block'), h('p', { class: 'warn' }, `Can't read block ${num(height)}: ${err.message}`));
  }
}

// ---------------------------------------------------------------- status bar and clocks

function renderStatus() {
  const n = state.node;
  const tip = state.blocks?.blocks?.[0];
  const text = $('status-text');
  if (!n) return;
  if (n.error) text.textContent = 'The node is not answering';
  else if (n.state === 'starting') text.textContent = `Starting: ${n.message}`;
  else {
    text.textContent = `${n.state === 'synced' ? 'Synced' : n.state === 'reindexing' ? 'Reindexing' : 'Syncing'}, ` +
      `block ${num(n.height)}${tip ? ` · last block ${ago(tip.time)}` : ''}`;
  }
  const net = $('status-net');
  net.textContent = isMain() ? 'Mainnet: real coins' : n.chain ? 'Play money' : '';
  net.className = `status__cell status__net${isMain() ? ' is-main' : isPlay() ? ' is-play' : ''}`;
  if (n.chain) document.title = `Litecoin Mempool · Block ${num(n.height)}`;
}

function setLive(ok, words) {
  const cell = $('live');
  cell.className = `status__cell ${ok === true ? 'is-live' : ok === false ? 'is-down' : ''}`;
  $('live-text').textContent = words;
}

setInterval(() => {
  for (const el of document.querySelectorAll('[data-time]')) {
    const t = Number(el.dataset.time);
    el.textContent = el.textContent.startsWith(' · ') ? ` · ${ago(t)}` : ago(t);
  }
  renderStatus();
}, 15_000);

// ---------------------------------------------------------------- data

const RENDER = {
  node: () => [renderNode(), renderMweb(), renderStatus(), renderStrip()],
  mempool: () => [renderMempool(), renderStrip()],
  blocks: () => {
    renderStrip();
    renderNi();
    renderMweb();
    renderStatus();
    // Follow the tip unless a block was picked; read the open block again when the index has more to say about it
    const tip = state.blocks?.blocks?.[0];
    if (!tip) return;
    if (state.picked == null && state.detail?.hash !== tip.hash) return loadDetail(tip.height, 1);
    const fresh = state.detail && state.blocks.blocks.find((b) => b.hash === state.detail.hash);
    if (fresh && JSON.stringify(fresh.ni) !== JSON.stringify(state.detail.ni)) loadDetail(state.detail.height, state.page);
  },
  index: () => [renderIndex(), renderNi()],
};

function take(event, value) {
  state[event] = value;
  RENDER[event]();
}

let polling = null;
async function poll() {
  const reads = [['node', 'node'], ['mempool', 'mempool'], ['blocks', `blocks?count=${LIVE_BLOCKS}`], ['index', 'index']];
  await Promise.all(reads.map(async ([event, path]) => {
    try {
      const res = await fetch(`${API}/${path}`);
      const body = await res.json().catch(() => (res.ok ? Promise.reject(new Error('not answering')) : {}));
      take(event, res.ok ? body : { error: body.error || `HTTP ${res.status}` });
    } catch {
      take(event, { error: 'not answering' });
    }
  }));
}

function startPolling() {
  if (polling) return;
  setLive(null, 'Updating every 15 s');
  poll();
  polling = setInterval(poll, 15_000);
}

function connect() {
  let heard = false;
  const es = new EventSource(`${API}/events`);
  for (const event of Object.keys(RENDER)) {
    es.addEventListener(event, (e) => {
      heard = true;
      setLive(true, 'Live');
      take(event, JSON.parse(e.data));
    });
  }
  es.addEventListener('error', () => {
    // Refused (too many viewers): the JSON still answers. Otherwise the browser tries again by itself.
    if (es.readyState === EventSource.CLOSED) startPolling();
    else setLive(false, heard ? 'Reconnecting…' : 'Connecting…');
  });
}

if (typeof EventSource === 'function') connect();
else startPolling();
