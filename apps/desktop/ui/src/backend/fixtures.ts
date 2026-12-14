// ni-desktop-ui — the mock backend's world: one wallet a week into using The New Internet, built the same way every
// time from a seed. Heights come from a timeline (minutes ago), so the story holds on any network: names claimed,
// final and in flight, two sites with versions, coins with inscriptions and runes, agents with a request waiting.
// Around it, with a wallet or without, the network other people made (web.ts). Templates are the real ones from
// packages/sites/templates.

import type {
  Agent, AgentId, AgentRequest, Allowance, AuditEntry, Bookmark, Coin, Contact, Endpoints, Guestbook, GuestbookEntry,
  HeldInscription, InscriptionId, Name, NameEvent, Network, Operation, OperationStep, Plan, PlanKind, Ring, Settings,
  SiteSource, SiteVersion, Template, Timestamp, Visit,
} from './types';
import { TOOLBAR_FOLDER } from './types';
import { contentTypeFor } from '../lib/paths';
import { seedWeb } from './web';

// ---------------------------------------------------------------- determinism

/** mulberry32: a small seeded PRNG, so every run shows the same ids. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

export class Ids {
  private readonly next: () => number;
  constructor(seed: number) {
    this.next = rng(seed);
  }
  pick(chars: string, n: number): string {
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(this.next() * chars.length)];
    return s;
  }
  hex(n: number): string {
    return this.pick('0123456789abcdef', n);
  }
  txid(): string {
    return this.hex(64);
  }
  /** A taproot address (bech32m shape) for the network. */
  address(network: Network): string {
    return `${PREFIX[network]}p${this.pick(BECH32, 58)}`;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const PREFIX: Record<Network, string> = { mainnet: 'ltc1', testnet: 'tltc1', regtest: 'rltc1', playground: 'rltc1', custom: 'rltc1' };

export const SEED: Record<Network, number> = { playground: 0x6e69, regtest: 0x7265, testnet: 0x7465, mainnet: 0x6d61, custom: 0x6375 };

/** The tip and block interval each network starts at. */
export const CHAIN: Record<Network, { height: number; blockSeconds: number }> = {
  playground: { height: 24_512, blockSeconds: 30 },
  regtest: { height: 1_207, blockSeconds: 60 },
  testnet: { height: 3_941_207, blockSeconds: 150 },
  mainnet: { height: 3_201_515, blockSeconds: 150 },
  custom: { height: 1_207, blockSeconds: 60 },
};

export const enc = new TextEncoder();
export const dec = new TextDecoder();

export interface Blob {
  body: Uint8Array;
  contentType: string;
}

export const blob = (path: string, body: string | Uint8Array): Blob => ({
  body: typeof body === 'string' ? enc.encode(body) : body,
  contentType: contentTypeFor(path),
});

function fromDataUrl(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(',') + 1);
  const s = atob(b64);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// ---------------------------------------------------------------- templates (packages/sites/templates)

const TEXT = import.meta.glob('@templates/**/*.{html,css,js,txt,svg,json}', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;
const BINARY = import.meta.glob('@templates/**/*.{gif,png,jpg,jpeg,ico,webp}', {
  query: '?inline', import: 'default', eager: true,
}) as Record<string, string>;

const ABOUT: Record<string, { title: string; about: string }> = {
  home: { title: 'GeoCities home page', about: 'Starfield, a beveled box, About Me and a guestbook.' },
  fan: { title: 'Fan club', about: 'Deep space, a marquee, the facts every fan knows, and a guestbook to join.' },
  links: { title: 'Cool links', about: 'A hotlist of the sites you love, in a table, gray like the browser.' },
  recipes: { title: 'Recipe box', about: 'Red gingham, family recipes on index cards, and how they turned out.' },
};

/** Every template's files: { home: { 'index.html': Blob, … } } */
export function templateFiles(): Record<string, Record<string, Blob>> {
  const out: Record<string, Record<string, Blob>> = {};
  const add = (key: string, body: Uint8Array) => {
    const rel = key.slice(key.indexOf('templates/') + 'templates/'.length);
    const [id, ...rest] = rel.split('/');
    const path = rest.join('/');
    if (!id || !path) return;
    (out[id] ??= {})[path] = blob(path, body);
  };
  for (const [k, v] of Object.entries(TEXT)) add(k, enc.encode(v));
  for (const [k, v] of Object.entries(BINARY)) add(k, fromDataUrl(v));
  for (const files of Object.values(out)) {
    const sorted = Object.keys(files).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a < b ? -1 : 1));
    const copy = { ...files };
    for (const k of Object.keys(files)) delete files[k];
    for (const k of sorted) files[k] = copy[k]!;
  }
  return out;
}

export const BLANK_PAGE = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>My Page</title>
</head>
<body>
<h1>Hello, New Internet!</h1>
<p>Write anything here.</p>
</body>
</html>
`;

export function templates(): Template[] {
  const files = templateFiles();
  const list = Object.entries(files).map(([id, f]) => ({
    id,
    title: ABOUT[id]?.title ?? id,
    about: ABOUT[id]?.about ?? '',
    files: Object.keys(f).length,
    bytes: Object.values(f).reduce((n, b) => n + b.body.length, 0),
  }));
  return [...list, { id: 'blank', title: 'Blank page', about: 'One empty page. Write your own HTML.', files: 1, bytes: enc.encode(BLANK_PAGE).length }];
}

// ---------------------------------------------------------------- site contents

function homeFiles() {
  const t = templateFiles().home!;
  const text = (p: string) => dec.decode(t[p]!.body);
  // version 2 is the template as it was made, with the site's title; version 1 had no guestbook yet
  const index2 = text('index.html').replace('<title>My Home Page</title>', '<title>Home page</title>');
  const index1 = index2.replace('\n<li><a href="guestbook.html">Sign My Guestbook</a></li>', '');
  const css1 = text('css/style.css');
  const css3 = css1
    .replace('background: #000033 url(../img/bg.gif);', 'background: #000022 url(../img/bg.gif);')
    .replace('color: #ffff66;', 'color: #fff7a8;')
    .replace('.webring { background: #000080;', '.webring { background: #1a1a6e;');
  const about1 = text('about.html');
  const about3 = about1.replace('<li>Litecoin</li>', '<li>Litecoin</li>\n<li>Webrings, still</li>\n<li>MIDI files</li>');
  const indexDraft = index2.replace(
    "Thanks for stopping by! Don't forget to sign my guestbook!",
    'New: a guestbook and fresh colors. Thanks for stopping by!',
  );
  return {
    v1: {
      'index.html': blob('index.html', index1), 'about.html': t['about.html']!, 'css/style.css': t['css/style.css']!,
      'favicon.ico': t['favicon.ico']!, 'img/bg.gif': t['img/bg.gif']!,
    },
    index2: blob('index.html', index2),
    guestbook: t['guestbook.html']!,
    css3: blob('css/style.css', css3),
    about3: blob('about.html', about3),
    indexDraft: blob('index.html', indexDraft),
  };
}

const LAB_V1 = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Lab notes</title>
<link rel="stylesheet" href="notes.css">
</head>
<body>
<h1>Lab notes</h1>
<p>Small experiments with inscriptions on Litecoin. Every entry here is permanent, so I write carefully.</p>
<h2>2026-10-24</h2>
<p>Recursive pages load their parts with <code>/content/&lt;id&gt;</code>. A whole site fits on one floppy.</p>
<h2>2026-10-25</h2>
<p>Webrings are just JSON. A ring is it's own first inscription; members are listed by name or site id.</p>
<h2>2026-10-26</h2>
<p>Names take two steps: a sealed commit, then the reveal a block later. Nobody can copy a claim from the mempool.</p>
</body>
</html>
`;
const LAB_V2 = LAB_V1.replace("A ring is it's own first inscription", 'A ring is its own first inscription');
const LAB_CSS = `body { max-width: 38em; margin: 3em auto; padding: 0 1em; font: 16px/1.6 Georgia, serif; color: #222;
  background: #fdfdf8; }
h1 { font-weight: normal; border-bottom: 1px solid #ccc; padding-bottom: .3em; }
h2 { font-size: 1em; color: #666; margin-top: 2em; }
code { font-family: Menlo, monospace; font-size: .9em; background: #f0efe6; padding: 0 .2em; }
`;

const AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">
<rect width="16" height="16" fill="#000033"/><rect x="5" y="3" width="6" height="6" fill="#ffff66"/>
<rect x="3" y="10" width="10" height="4" fill="#66ffff"/><rect x="6" y="5" width="1" height="1" fill="#000033"/>
<rect x="9" y="5" width="1" height="1" fill="#000033"/></svg>
`;

// ---------------------------------------------------------------- the state

export interface MockVersion {
  version: SiteVersion;
}

export interface MockSite {
  id: string;
  title: string;
  root: InscriptionId | null;
  name: string | null;
  source: SiteSource;
  rings: InscriptionId[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  /** The working files: HEAD plus local edits. */
  draft: Record<string, Blob>;
  versions: SiteVersion[];
  /** A remix's starting tree: its files are already inscribed, so a publish reuses the ones that didn't change. */
  base?: Record<string, InscriptionId>;
}

/** A site's guestbook: every sign in a block, oldest first, and its owner's rules (the newest `guestbook` op). */
export interface MockGuestbook {
  entries: GuestbookEntry[];
  rules: Guestbook['rules'];
}

/** A guestbook with no entries and the default rules. */
export const emptyGuestbook = (): MockGuestbook => ({ entries: [], rules: { id: null, signers: 'anyone', hide: [] } });

/** A webring, with who holds it, its inscription's number (its page is ring:<number>) and whether the start page features it. */
export interface MockRing extends Ring {
  owner: string;
  neighborhood: boolean;
  number: number;
}

/** A site someone else holds: its versions, each with every file's inscription. */
export interface MockWebSite {
  name: string;
  title: string;
  root: InscriptionId;
  owner: string;
  versions: SiteVersion[];
  createdAt: Timestamp;
}

export interface MockOp {
  op: Operation;
  plan: Plan | null;
  steps: OperationStep[];
  agentId: AgentId | null;
  /** Heights the simulation tracks. */
  commitHeight: number | null;
  confirmHeight: number | null;
  /** What confirming does to the wallet, once the operation is in a block. */
  onConfirmed?: (() => void) | undefined;
}

/** What one account holds, apart from the others'. */
export interface AccountStash {
  coins: Coin[];
  inscriptions: HeldInscription[];
  names: Name[];
  sites: MockSite[];
  ops: MockOp[];
  receive: string;
  inscriptionsAddress?: string;
}

export interface MockState {
  network: Network;
  height: number;
  tipAt: number;
  blockSeconds: number;
  ids: Ids;
  wallet: { id: string; label: string; createdAt: Timestamp; receive: string; change: string; backedUp: boolean;
    phrase: string[]; passphrase: string;
    /** Where inscriptions come in, apart from coins. */
    inscriptions?: string;
    /** Every change address used so far: each spend's change goes to a fresh one. */
    changes?: string[];
    /** Made by the name-first setup: no passphrase yet. */
    quiet?: boolean } | null;
  locked: boolean;
  coins: Coin[];
  inscriptions: HeldInscription[];
  /** Bytes of every inscription the mock knows. */
  contents: Map<InscriptionId, Blob>;
  names: Name[];
  nameEvents: Map<string, NameEvent[]>;
  /** Names held by others. */
  /** `height`: the block of the registration. */
  others: Map<string, { owner: string; site: InscriptionId | null; registrationId: InscriptionId; height: number }>;
  sites: MockSite[];
  rings: MockRing[];
  /** Sites other people hold (web.ts). */
  web: MockWebSite[];
  /** By site root: a guestbook is the site's, not its name's. */
  guestbooks: Map<InscriptionId, MockGuestbook>;
  /** The browser's own store: on this computer, per network, never on-chain. */
  bookmarks: Bookmark[];
  /** The address book, the same way: on this computer, per network. */
  contacts: Contact[];
  /**
   * The wallet's accounts beyond the first (ni-core's accounts.rs): absent, one. `account` is the one in use, and
   * `stash` keeps what each account not in use holds, swapped in by switchAccount.
   */
  accounts?: { index: number; name: string; receive: string; inscriptions?: string }[];
  account?: number;
  stash?: Map<number, AccountStash>;
  visits: Visit[];
  ops: MockOp[];
  agents: Agent[];
  allowances: Allowance[];
  requests: AgentRequest[];
  audit: AuditEntry[];
  faucetAt: number | null;
  /** Files someone holds in a coin of their own, not as a site's: who, and the inscriptions they are children of (a
   *  pack's models are its children). A file no site uses and nobody is listed for here is held by nobody known. */
  held?: Map<InscriptionId, { owner: string; parents: InscriptionId[] }>;
  /** Where a tip goes in this made-up world, when the demo is asked to offer tips (MockOptions.tips). */
  tipAddress: string;
  nextNumber: number;
}

export function endpoints(): Record<Network, Endpoints> {
  return {
    playground: {
      ord: 'https://play-explorer.noshi.cc', esplora: 'https://play.noshi.cc/api', rpc: null,
      indexer: 'https://play-explorer.noshi.cc/ni/api', faucet: 'https://play.noshi.cc/api/faucet',
      explorer: 'https://play-explorer.noshi.cc',
    },
    regtest: {
      ord: 'http://127.0.0.1:8090', esplora: null, rpc: 'http://127.0.0.1:19443', indexer: 'http://127.0.0.1:8090/ni/api',
      faucet: null, explorer: 'http://127.0.0.1:8090',
    },
    testnet: {
      ord: 'http://127.0.0.1:8091', esplora: null, rpc: 'http://127.0.0.1:19332', indexer: null, faucet: null,
      explorer: 'http://127.0.0.1:8091',
    },
    mainnet: {
      ord: 'https://index.noshi.cc', esplora: 'https://coins.noshi.cc', rpc: null,
      indexer: 'https://index.noshi.cc', faucet: null, explorer: 'https://index.noshi.cc',
    },
    custom: { ord: '', esplora: null, rpc: null, indexer: null, faucet: null, explorer: null },
  };
}

/** Each network's domain for site hosts: none yet anywhere, as the core starts (the project has no domain). */
function withSitesDomains(e: Record<Network, Endpoints>): Record<Network, Endpoints> {
  for (const n of ['playground', 'regtest', 'testnet', 'mainnet'] as const) e[n].sitesDomain = null;
  return e;
}

export function defaultSettings(network: Network): Settings {
  return {
    network,
    endpoints: withSitesDomains(endpoints()),
    fees: { preset: 'normal', customRate: 3, postage: 10_000, maxFeeRate: 100 },
    advanced: false,
    appearance: { theme: 'system', unit: 'ltc' },
    lockAfterMinutes: 15,
    confirmAbove: 1_000_000,
    tip: 0,
  };
}

export const PHRASE = ['orbit', 'velvet', 'canyon', 'mirror', 'select', 'harbor', 'ticket', 'lunar', 'fabric', 'pepper',
  'outdoor', 'swallow'];

export const POSTAGE = 10_000;

/** A journal entry with nothing tracked yet. */
const op = (o: Operation, extra: Partial<MockOp> = {}): MockOp => ({
  op: o, plan: null, steps: [], agentId: null, commitHeight: null, confirmHeight: null, ...extra,
});

/** The web's own ids, apart from the wallet's, so the wallet's stay the same with it or without it. */
const webIds = (network: Network) => new Ids(SEED[network] ^ 0x77eb);

/** The starfield GIF of the home template, which the space-themed sites of the web tile too. */
const starfield = (): Uint8Array => templateFiles().home?.['img/bg.gif']?.body ?? new Uint8Array();

/** A fresh world with no wallet yet (the Start screen), and the network around it unless `web` is false. */
export function emptyState(network: Network, now: number, web = true): MockState {
  const { height, blockSeconds } = CHAIN[network];
  const ids = new Ids(SEED[network]);
  const s: MockState = {
    network, height, tipAt: now - 12_000, blockSeconds, ids, wallet: null, locked: false, coins: [], inscriptions: [],
    contents: new Map(), names: [], nameEvents: new Map(), others: new Map(), sites: [], rings: [], web: [],
    guestbooks: new Map(), bookmarks: [], contacts: [], visits: [], ops: [], agents: [], allowances: [], requests: [], audit: [],
    faucetAt: null, tipAddress: ids.address(network), nextNumber: 412,
  };
  if (web) seedWeb(s, webIds(network), now, starfield());
  return s;
}

/**
 * The seeded world. Times are minutes before `now`; each event's height follows from the block interval, so a name
 * claimed six days ago is final and one claimed two minutes ago is still pending.
 */
export function seedState(network: Network, now: number, withWallet = true): MockState {
  const s = emptyState(network, now, !withWallet);
  if (!withWallet) return s;
  const { ids } = s;
  const iso = (min: number): Timestamp => new Date(now - min * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const at = (min: number) => s.height - Math.round((min * 60) / s.blockSeconds);
  const receive = ids.address(network);
  const change = ids.address(network);
  // where its inscriptions are, apart from its coins: from ids of their own, so every other id stays as it was
  const holder = new Ids(SEED[network] ^ 0x1d5c).address(network);
  s.wallet = { id: 'w1', label: 'Main wallet', createdAt: iso(8700), receive, change, backedUp: true, phrase: PHRASE, passphrase: 'correct horse', changes: [change], inscriptions: holder };

  // two addresses other people held before the web (web.ts) had its own, so every later id stays as it was
  ids.address(network);
  ids.address(network);
  const number = () => s.nextNumber++;
  const held = (h: Omit<HeldInscription, 'number' | 'value' | 'height'> & { min: number; value?: number }) => {
    const { min, value, ...rest } = h;
    s.inscriptions.push({ ...rest, number: number(), value: value ?? POSTAGE, height: at(min) });
  };
  const reveal = () => ids.txid();

  // --- names
  const aliceTx = reveal();
  const aliceReg = `${aliceTx}i0`;
  const labTx = reveal();
  const labReg = `${labTx}i0`;
  const notesTx = reveal();
  const notesReg = `${notesTx}i0`;

  // --- sites: Home page (alice.ltc) with three versions and a local edit; Lab notes with two
  const home = homeFiles();
  const homeRootTx = reveal();
  const homeRoot = `${homeRootTx}i0`;
  const h1 = reveal();
  const h2 = reveal();
  const h3 = reveal();
  const ringTx = reveal();
  const ringId = `${ringTx}i0`;
  const avatarTx = reveal();
  const avatarId = `${avatarTx}i0`;
  const tree1 = { 'index.html': `${h1}i1`, 'about.html': `${h1}i2`, 'css/style.css': `${h1}i3`, 'img/bg.gif': `${h1}i4`, 'favicon.ico': `${h1}i5` };
  const tree2 = { ...tree1, 'index.html': `${h2}i1`, 'guestbook.html': `${h2}i2` };
  const tree3 = { ...tree2, 'css/style.css': `${h3}i1`, 'about.html': `${h3}i2` };
  const put = (id: string, b: Blob) => s.contents.set(id, b);
  put(tree1['index.html'], home.v1['index.html']);
  put(tree1['about.html'], home.v1['about.html']);
  put(tree1['css/style.css'], home.v1['css/style.css']);
  put(tree1['img/bg.gif'], home.v1['img/bg.gif']);
  put(tree1['favicon.ico'], home.v1['favicon.ico']);
  put(tree2['index.html'], home.index2);
  put(tree2['guestbook.html'], home.guestbook);
  put(tree3['css/style.css'], home.css3);
  put(tree3['about.html'], home.about3);
  put(avatarId, blob('avatar.svg', AVATAR_SVG));

  const version = (number: number, commitTx: string, min: number, message: string, tree: Record<string, string>,
    parent: string | null, changes: SiteVersion['changes'], rings: string[] = []): SiteVersion => ({
    number, commitId: `${commitTx}i0`, height: at(min), message, rings, tree, parent, at: iso(min), changes,
  });
  const homeVersions = [
    version(1, h1, 8590, 'First version', tree1, null, { added: 5, changed: 0, removed: 0 }),
    version(2, h2, 5760, 'Add a guestbook', tree2, `${h1}i0`, { added: 1, changed: 1, removed: 0 }),
    version(3, h3, 1400, 'New colors, more about me', tree3, `${h2}i0`, { added: 0, changed: 2, removed: 0 }, [ringId]),
  ];
  const homeDraft: Record<string, Blob> = {};
  for (const p of Object.keys(tree3).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a < b ? -1 : 1))) {
    homeDraft[p] = s.contents.get(tree3[p as keyof typeof tree3])!;
  }
  homeDraft['index.html'] = home.indexDraft;

  const labRootTx = reveal();
  const labRoot = `${labRootTx}i0`;
  const l1 = reveal();
  const l2 = reveal();
  const lt1 = { 'index.html': `${l1}i1`, 'notes.css': `${l1}i2` };
  const lt2 = { ...lt1, 'index.html': `${l2}i1` };
  put(lt1['index.html'], blob('index.html', LAB_V1));
  put(lt1['notes.css'], blob('notes.css', LAB_CSS));
  put(lt2['index.html'], blob('index.html', LAB_V2));
  const labVersions = [
    version(1, l1, 7200, 'First version', lt1, null, { added: 2, changed: 0, removed: 0 }),
    version(2, l2, 7000, 'Fix a typo', lt2, `${l1}i0`, { added: 0, changed: 1, removed: 0 }),
  ];

  s.sites = [
    {
      id: 'site_home', title: 'Home page', root: homeRoot, name: 'alice.ltc', source: { kind: 'template', template: 'home' },
      rings: [ringId], createdAt: iso(8592), updatedAt: iso(14), draft: homeDraft, versions: homeVersions,
    },
    {
      id: 'site_lab', title: 'Lab notes', root: labRoot, name: null, source: { kind: 'blank' }, rings: [],
      createdAt: iso(7205), updatedAt: iso(7000),
      draft: { 'index.html': blob('index.html', LAB_V2), 'notes.css': blob('notes.css', LAB_CSS) }, versions: labVersions,
    },
  ];

  // Area 51 is this wallet's webring; the rest of the network is seeded at the end (web.ts)
  ids.txid(); // the id the Litecoin Lounge ring had, so every later id stays as it was

  s.names = [
    {
      name: 'alice.ltc', state: 'registered', registrationId: aliceReg, owner: holder, site: homeRoot,
      records: { ltc: receive, avatar: avatarId }, revealHeight: at(8600), operationId: null, updatedAt: iso(4290),
    },
    {
      name: 'lab.ltc', state: 'registered', registrationId: labReg, owner: holder, site: null, records: {},
      revealHeight: s.height - 2, operationId: null, updatedAt: iso(1),
    },
    {
      name: 'notes.lits', state: 'claiming', registrationId: notesReg, owner: holder, site: null, records: {},
      revealHeight: null, operationId: 'op_claim_notes', updatedAt: iso(0.4),
    },
  ];
  s.nameEvents.set('alice.ltc', [
    { kind: 'set', height: at(4290), txid: avatarTx, inscriptionId: `${ids.txid()}i0`, detail: 'Records: ltc, avatar; site Home page', at: iso(4290) },
    { kind: 'set', height: at(8580), txid: ids.txid(), inscriptionId: `${ids.txid()}i0`, detail: 'Pointed at Home page', at: iso(8580) },
    { kind: 'registered', height: at(8600), txid: aliceTx, inscriptionId: aliceReg, detail: 'In a block: yours', at: iso(8600) },
    { kind: 'claim', height: null, txid: ids.txid(), inscriptionId: null, detail: 'Claim sent', at: iso(8601) },
  ]);
  s.nameEvents.set('lab.ltc', [
    { kind: 'registered', height: s.height - 2, txid: labTx, inscriptionId: labReg, detail: 'In a block: yours', at: iso(1) },
    { kind: 'claim', height: null, txid: ids.txid(), inscriptionId: null, detail: 'Claim sent', at: iso(1.5) },
  ]);
  s.nameEvents.set('notes.lits', [
    { kind: 'claim', height: null, txid: ids.txid(), inscriptionId: null, detail: 'Claim sent, waiting for a block', at: iso(0.4) },
  ]);
  // ids the names of others had here before the web (web.ts) held them, so every later id stays as it was
  for (let i = 0; i < 5; i++) ids.txid();

  // --- what the wallet holds
  held({ id: aliceReg, contentType: 'application/json', bytes: 39, outpoint: `${aliceTx}:0`, parent: null, role: 'name', label: 'alice.ltc', createdAt: iso(8600), min: 8600 });
  held({ id: homeRoot, contentType: 'text/html;charset=utf-8', bytes: 25_481, outpoint: `${homeRootTx}:0`, parent: null, role: 'site', label: 'Home page', createdAt: iso(8592), min: 8592 });
  const files = (tx: string, tree: Record<string, string>, label: string, min: number, root: string) => {
    held({ id: `${tx}i0`, contentType: 'application/json', bytes: 360, outpoint: `${tx}:1`, parent: root, role: 'version', label, createdAt: iso(min), min });
    for (const [path, id] of Object.entries(tree)) {
      if (!id.startsWith(tx)) continue;
      const b = s.contents.get(id)!;
      s.inscriptions.push({ id, number: number(), contentType: b.contentType, bytes: b.body.length, outpoint: `${tx}:1`, value: 0, height: at(min), parent: null, role: 'file', label: path, createdAt: iso(min) });
    }
  };
  files(h1, tree1, 'Home page v1', 8590, homeRoot);
  held({ id: labRoot, contentType: 'text/html;charset=utf-8', bytes: 25_481, outpoint: `${labRootTx}:0`, parent: null, role: 'site', label: 'Lab notes', createdAt: iso(7205), min: 7205 });
  files(l1, lt1, 'Lab notes v1', 7200, labRoot);
  files(l2, lt2, 'Lab notes v2', 7000, labRoot);
  files(h2, tree2, 'Home page v2', 5760, homeRoot);
  held({ id: ringId, contentType: 'application/json', bytes: 112, outpoint: `${ringTx}:0`, parent: null, role: 'ring', label: 'Area 51 (webring)', createdAt: iso(4320), min: 4320 });
  held({ id: avatarId, contentType: 'image/svg+xml', bytes: enc.encode(AVATAR_SVG).length, outpoint: `${avatarTx}:0`, parent: null, role: 'other', label: 'avatar.svg', createdAt: iso(4300), min: 4300 });
  files(h3, tree3, 'Home page v3', 1400, homeRoot);
  held({ id: labReg, contentType: 'application/json', bytes: 37, outpoint: `${labTx}:0`, parent: null, role: 'name', label: 'lab.ltc', createdAt: iso(1), min: 1 });
  s.inscriptions.reverse();

  const coin = (c: Partial<Coin> & Pick<Coin, 'outpoint' | 'value'>): Coin => ({
    address: receive, height: s.height - 100, kind: 'plain', inscriptions: [], runes: [], frozen: false, label: null, ...c,
  });
  const inscribedCoin = (outpoint: string, min: number) => coin({
    outpoint, value: POSTAGE, height: at(min), kind: 'inscribed', address: holder,
    inscriptions: s.inscriptions.filter((i) => i.outpoint === outpoint).map((i) => i.id),
  });
  const runeTx = ids.txid();
  s.coins = [
    coin({ outpoint: `${ids.txid()}:1`, value: 3_184_410, address: change, height: at(1400) }),
    coin({ outpoint: `${ids.txid()}:0`, value: 1_500_000, height: at(3000), label: 'Faucet' }),
    coin({ outpoint: `${ids.txid()}:2`, value: 250_000, height: at(6000), frozen: true, label: 'Keep for fees' }),
    coin({ outpoint: `${ids.txid()}:1`, value: 987_384, address: change, height: null }),
    inscribedCoin(`${aliceTx}:0`, 8600),
    inscribedCoin(`${homeRootTx}:0`, 8592),
    inscribedCoin(`${h1}:1`, 8590),
    inscribedCoin(`${labRootTx}:0`, 7205),
    inscribedCoin(`${l1}:1`, 7200),
    inscribedCoin(`${l2}:1`, 7000),
    inscribedCoin(`${h2}:1`, 5760),
    inscribedCoin(`${ringTx}:0`, 4320),
    inscribedCoin(`${avatarTx}:0`, 4300),
    inscribedCoin(`${h3}:1`, 1400),
    inscribedCoin(`${labTx}:0`, 1),
    coin({ outpoint: `${runeTx}:0`, value: POSTAGE, height: at(3100), kind: 'rune', runes: [{ name: 'LITE•PIXEL•CLUB', amount: '1,000' }] }),
  ];

  // --- the journal
  const done = (id: string, kind: PlanKind, min: number, more: Partial<Operation> = {}, txs = 2): MockOp => {
    const h = at(min);
    return op({
      id, kind, state: 'final', txids: Array.from({ length: txs }, () => ids.txid()), finalHeight: h + 5,
      createdAt: iso(min + 0.5), updatedAt: iso(min - (6 * s.blockSeconds) / 60), ...more,
    }, {
      commitHeight: h, confirmHeight: h,
      steps: [
        { state: 'signed', at: iso(min + 0.5), height: null, note: null },
        { state: 'committed', at: iso(min + 0.45), height: null, note: null },
        { state: 'confirmed', at: iso(min), height: h, note: null },
        { state: 'final', at: iso(min - (6 * s.blockSeconds) / 60), height: h + 5, note: null },
      ],
    });
  };
  s.ops = [
    op({ id: 'op_claim_notes', kind: 'name.claim', state: 'committed', txids: [ids.txid()], name: 'notes.lits', createdAt: iso(0.5), updatedAt: iso(0.4) }, {
      steps: [
        { state: 'signed', at: iso(0.5), height: null, note: null },
        { state: 'committed', at: iso(0.4), height: null, note: 'Sealed claim sent' },
      ],
    }),
    op({ id: 'op_claim_lab', kind: 'name.claim', state: 'confirmed', txids: [ids.txid(), labTx], name: 'lab.ltc', finalHeight: s.height + 3, createdAt: iso(2), updatedAt: iso(1) }, {
      agentId: 'claude-desktop', commitHeight: s.height - 3, confirmHeight: s.height - 2,
      steps: [
        { state: 'signed', at: iso(2), height: null, note: 'Confirmed by Claude Desktop within its allowance' },
        { state: 'committed', at: iso(2), height: null, note: null },
        { state: 'revealed', at: iso(1.5), height: s.height - 3, note: 'Commit in a block; reveal sent' },
        { state: 'confirmed', at: iso(1), height: s.height - 2, note: 'Registered; pending until no earlier claim can win' },
      ],
    }),
    op({ id: 'op_inscribe_stuck', kind: 'inscribe', state: 'stuck', txids: [ids.txid(), ids.txid()], error: 'The reveal has waited 40 blocks: its fee rate (1 lit/vB) is under what blocks take now (2 lit/vB). Send it again with a higher fee, or recover the coins.', createdAt: iso(122), updatedAt: iso(20) }, {
      commitHeight: at(121),
      steps: [
        { state: 'signed', at: iso(122), height: null, note: null },
        { state: 'committed', at: iso(121.9), height: at(121), note: null },
        { state: 'revealed', at: iso(121), height: null, note: 'Reveal sent at 1 lit/vB' },
        { state: 'stuck', at: iso(20), height: null, note: 'Not mined after 40 blocks' },
      ],
    }),
    done('op_publish_home3', 'site.publish', 1400, { site: 'site_home' }),
    op({ id: 'op_claim_zed', kind: 'name.claim', state: 'failed', txids: [ids.txid(), ids.txid()], name: 'zed.ltc', error: "Someone else's claim on zed.ltc was committed a block earlier, so theirs wins. Your commit's coins came back.", createdAt: iso(1441), updatedAt: iso(1430) }, {
      commitHeight: at(1440),
      steps: [
        { state: 'signed', at: iso(1441), height: null, note: null },
        { state: 'committed', at: iso(1440.9), height: at(1440), note: null },
        { state: 'confirmed', at: iso(1439), height: at(1439), note: null },
        { state: 'failed', at: iso(1430), height: at(1430), note: 'An earlier commit won' },
      ],
    }),
    done('op_send', 'send', 2880, {}, 1),
    done('op_set_alice_avatar', 'name.set', 4290, { name: 'alice.ltc' }),
    done('op_inscribe_avatar', 'inscribe', 4300),
    done('op_ring', 'ring.create', 4320),
    done('op_publish_home2', 'site.publish', 5760, { site: 'site_home' }),
    done('op_publish_lab2', 'site.publish', 7000, { site: 'site_lab' }),
    done('op_publish_lab1', 'site.publish', 7200, { site: 'site_lab' }, 4),
    done('op_set_alice', 'name.set', 8580, { name: 'alice.ltc' }),
    done('op_publish_home1', 'site.publish', 8590, { site: 'site_home' }, 4),
    done('op_claim_alice', 'name.claim', 8600, { name: 'alice.ltc' }),
  ];

  // --- agents
  s.agents = [
    { id: 'claude-desktop', name: 'Claude Desktop', client: 'claude-desktop', status: 'connected', transport: 'mcp', version: 'noshi mcp 0.1.0', firstSeenAt: iso(4400), lastSeenAt: iso(0.2), revoked: false },
    { id: 'claude-code', name: 'Claude Code', client: 'claude-code', status: 'idle', transport: 'mcp', version: 'noshi mcp 0.1.0', firstSeenAt: iso(3000), lastSeenAt: iso(3), revoked: false },
    { id: 'cursor', name: 'Cursor', client: 'cursor', status: 'disconnected', transport: 'mcp', version: 'noshi mcp 0.1.0', firstSeenAt: iso(6000), lastSeenAt: iso(4400), revoked: false },
  ];
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  const resetsAt = midnight.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const allowance = (agentId: string, net: Network, a: Partial<Allowance>): Allowance => ({
    agentId, network: net, mode: 'ask', dailyBudget: 0, spentToday: 0, actions: [], resetsAt, updatedAt: iso(4000), ...a,
  });
  s.allowances = [
    allowance('claude-desktop', 'playground', { mode: 'auto', dailyBudget: 1_000_000, spentToday: 24_416, actions: ['name.claim', 'name.set', 'site.publish', 'site.restore', 'inscribe'] }),
    allowance('claude-desktop', 'mainnet', { mode: 'ask' }),
    allowance('claude-code', 'playground', { mode: 'auto', dailyBudget: 50_000, spentToday: 38_400, actions: ['site.publish', 'site.restore', 'inscribe'] }),
    allowance('claude-code', 'mainnet', { mode: 'block' }),
    allowance('cursor', 'playground', { mode: 'ask' }),
    allowance('cursor', 'mainnet', { mode: 'block' }),
  ];

  // --- audit log: three days of agent calls, newest first
  const tools: [string, string, AuditEntry['outcome'], number | null][] = [
    ['status', 'Read network status and block height', 'ok', null],
    ['name_lookup', 'Looked up {name}', 'ok', null],
    ['names', 'Listed names', 'ok', null],
    ['site_files', 'Read the files of Home page', 'ok', null],
    ['activity', 'Read recent activity', 'ok', null],
    ['plan_publish', 'Planned a new version of Home page', 'ok', null],
    ['confirm', 'Published a version of Home page', 'auto', 22_816],
    ['plan_inscribe', 'Planned 1 inscription (notes.txt)', 'ok', null],
    ['confirm', 'Inscribed notes.txt', 'auto', 14_000],
    ['plan_send', 'Planned a payment of 0.01 LTC', 'ok', null],
    ['confirm', 'Asked to send 0.01 LTC', 'declined', 1_000_140],
    ['faucet', 'Asked the playground faucet for play coins', 'refused', null],
  ];
  const lookups = ['bob.ltc', 'lab.ltc', 'pixel.ltc', 'carol.ltc', 'web.ring', 'notes.lits', 'zed.ltc'];
  const agentsFor = ['claude-desktop', 'claude-code', 'claude-desktop', 'cursor', 'claude-code'];
  const audit: AuditEntry[] = [];
  let minute = 6;
  for (let i = 0; i < 96; i++) {
    const [tool, summary, outcome, amount] = tools[ids.int(0, tools.length - 1)]!;
    const agentId = agentsFor[i % agentsFor.length]!;
    if (outcome === 'auto' && agentId === 'cursor') continue;
    audit.push({
      id: `audit_${i}`, agentId, at: iso(minute), network, tool,
      summary: summary.replace('{name}', lookups[i % lookups.length]!), outcome, amount, operationId: null,
    });
    minute += ids.int(3, 48);
  }
  s.audit = [
    { id: 'audit_req', agentId: 'claude-code', at: iso(3), network, tool: 'confirm', summary: 'Asked to publish version 4 of Home page', outcome: 'waiting', amount: null, operationId: null, requestId: 'req_1' },
    { id: 'audit_plan', agentId: 'claude-code', at: iso(3.2), network, tool: 'plan_publish', summary: 'Planned version 4 of Home page (2 new files)', outcome: 'ok', amount: null, operationId: null, requestId: 'req_1' },
    { id: 'audit_lab', agentId: 'claude-desktop', at: iso(2), network, tool: 'confirm', summary: 'Claimed lab.ltc', outcome: 'auto', amount: 12_608, operationId: 'op_claim_lab' },
    { id: 'audit_lab_plan', agentId: 'claude-desktop', at: iso(2.1), network, tool: 'plan_name_claim', summary: 'Planned a claim of lab.ltc', outcome: 'ok', amount: null, operationId: null },
    ...audit,
  ];

  seedWeb(s, webIds(network), now, starfield(), {
    address: holder, names: s.names.map((n) => n.name),
    area51: { id: ringId, height: at(4320), number: s.inscriptions.find((i) => i.id === ringId)!.number },
  });
  // bookmarks on this computer: the personal toolbar's folder, a followed site, one in a folder of its own
  const mark = (id: string, location: string, title: string, folder: string | null, follow: boolean, min: number): Bookmark =>
    ({ id, location, title, folder, follow, createdAt: iso(min) });
  s.bookmarks = [
    mark('bm_bob', 'bob.ltc', "Bob's Bait Shop", TOOLBAR_FOLDER, true, 7_000),
    mark('bm_pixel', 'pixel.ltc', "Pixel's Arcade", TOOLBAR_FOLDER, false, 6_500),
    mark('bm_area51', ringId, 'Area 51', TOOLBAR_FOLDER, false, 6_000),
    mark('bm_cool', 'about:cool', "What's Cool", TOOLBAR_FOLDER, false, 5_900),
    mark('bm_recipes', 'recipes.ltc', "Grandma Rosa's Recipe Box", null, false, 3_000),
    mark('bm_poems', 'poems.ltc', 'Rain on a Tin Roof', 'Reading', false, 2_000),
  ];
  // the guestbook of alice.ltc's site: signs from names and one without, and an ad its owner hid
  const sign = (from: string | null, text: string, min: number): GuestbookEntry => ({ id: `${ids.txid()}i0`, from, text, height: at(min), at: iso(min) });
  const spam = sign(null, 'CHEAP LITECOIN NAMES!!! visit bestnames.ltc', 3_100);
  s.guestbooks.set(homeRoot, {
    entries: [
      sign('bob.ltc', 'Cool page! Love the stars.', 5_700),
      sign('carol.ltc', 'Found you through the Area 51 ring.', 5_000),
      spam,
      sign(null, 'Your marquee made my day. Greetings from a library computer!', 2_200),
      sign('pluto.ltc', 'Pluto says hi from the edge of the solar system.', 640),
    ],
    rules: { id: `${ids.txid()}i0`, signers: 'anyone', hide: [spam.id] },
  });
  return s;
}
