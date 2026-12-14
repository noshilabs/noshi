// ni-desktop-ui — the Backend in the browser, on the fixtures in fixtures.ts. Plans are built the way ni-core builds
// them (coins picked, a commit and a reveal, vsizes and fees from the fee rate, postage, a tip when the person adds
// one), so every number on screen adds up; confirm then walks the operation through its states, a block at a time.
// Blocks come every few seconds, or only when asked (`?mock=manual`, then `__niMock.mine()` from the console or a
// test). `?mock=fresh` starts with no wallet. Around the wallet is a small network of other people's sites (web.ts)
// to browse, and "Litecoin, live" reads its chain (netmock.ts); the mock never links out to a real mirror.

import {
  type Account, type Agent, type AgentClient, type AgentId, type AppAccount, type AppHoldings, type AppInscribeTransfer, type AppLook, type AppPurse, type AppSeller, type AgentRequest, type Allowance, type AllowanceUpdate, type AuditEntry,
  type Backend, BackendError,
  type BackendEvent, type Bookmark, type ChainStatus, type Coin, type Contact, type EndpointRole, type EndpointStatus, type FeeRate,
  type FeedEntry, type FileContent, type FileEntry, type FileInfo, type FileKind, type FilePage, type FileShelf, type NameEntry, type NamePage, type TokenEntry, type TokenHoldings, type TokenPage,
  type Ltc20Message, type Ltc20Token, type Ltc20Wallet, type RuneDetail, type RuneEtch, type RuneRecipient, type SiteCredits, type Guestbook, type GuestbookEntry, type GuestbookSigners, type InscribeRequest,
  type InscriptionId, type NameLookup, type Network,
  type NetworkHit, type NewSiteRequest, type Operation, type OperationDetail, type OperationState, type Outpoint,
  type PageFile, type Plan, type PlanInscription, type PlanTx, type RingSite, type SearchResult, type Settings,
  type SettingsUpdate, type NameEvent, type NetworkView, type Site, type SiteFile, type SiteVersion, type Target,
  type Timestamp, type Visit, type WalletInfo, type Webring,
} from './types';
import { networkView } from './netmock';
import {
  BLANK_PAGE, type Blob, blob, CHAIN, dec, defaultSettings, emptyGuestbook, emptyState, enc, type MockGuestbook,
  type MockOp, type MockRing, type MockSite, type MockState, PHRASE, POSTAGE, seedState, templateFiles,
  templates,
} from './fixtures';
import { diffTrees } from '../lib/diff';
import { isAddress, isInscriptionId, shortId } from '../lib/ids';
import { formatLocation, parseLocation, type Pin } from '../lib/location';
import { guestbookShows, rulesWords, signProblem } from '../lib/guestbook';
import { cleanName } from '../lib/names';
import { contentTypeFor, isTextType, normalizePath } from '../lib/paths';
import { base64, fromBase64 } from '../lib/preview';
import { formatAmount, formatBytes, formatLit, formatLtcShort, plural } from '../lib/format';
import { addDecimal, amountProblem, compareDecimal, decimalsOf, groupDecimal, isDecimal, isZeroDecimal, mulDecimal, subDecimal } from '../lib/decimal';
import { isInFlight, operationTitle, planTotals, STATE_WORDS } from '../lib/plan';
import { decide, defaultMode, NETWORK_LABEL } from '../lib/allowance';
import { MAX_RUNESTONE, runeUnits, sendRunestoneBytes } from '../lib/runes';
import { AT_ONCE, MOST_LTC20_MINTS, MOST_RUNE_MINTS, ltc20MintsLeft } from '../lib/mints';

const DUST = 3_300; // Litecoin's dust limit for a taproot output, measured (PROTOCOL.md, Publishing)
const PLAN_TTL_MS = 10 * 60_000;
const FAUCET_AMOUNT = 5_000_000;
const FAUCET_COOLDOWN_MS = 60 * 60_000;
/** Settings.confirmAbove when it isn't set: over 0.01 LTC, a mainnet spend asks for the password again. */
const CONFIRM_ABOVE = 1_000_000;
/** What the mock says 1 LTC is worth on mainnet, for the real-money reviews' fiat estimate. */
const LTC_USD = 71.84;
const AGENT_NAMES: Record<AgentClient, string> = { 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', cursor: 'Cursor', other: 'Agent' };
/** The tool an agent plans a kind with, for the audit log. */
const PLAN_TOOL: Partial<Record<Plan['kind'], string>> = {
  'site.publish': 'plan_publish', 'site.restore': 'plan_restore', 'name.claim': 'plan_name_claim', send: 'plan_send', inscribe: 'plan_inscribe',
  'guestbook.sign': 'plan_sign', 'guestbook.rules': 'plan_guestbook_rules',
};
/** A guestbook page's entries when none is asked for (PROTOCOL.md, Resolution), and the most. */
const GUESTBOOK_PAGE = 100;
const GUESTBOOK_MAX = 1_000;

export interface MockOptions {
  /** Start without a wallet (the Start screen). */
  fresh?: boolean;
  /** Mine a block every this many ms; 0 mines only on `mine()`. */
  blockMs?: number;
  /** Delay of every call, so loading states show. */
  latencyMs?: number;
  network?: Network;
  /** The theme the page already shows (public/theme.js), so settings agree with it. */
  theme?: Settings['appearance']['theme'];
  /** Offer tips, to an address as made up as the rest of the demo. Off unless asked. */
  tips?: boolean;
  /** More of the web, seeded after it on every network the mock makes (apps/crash adds its demoscene). */
  extend?: (s: MockState) => void;
  /** Start with one of the wallet's things in a sale box, as a purchase that didn't go through leaves it (boxSale). */
  boxed?: boolean;
}

/** A site the browser can show: one of this wallet's, published, or someone else's. */
interface Browsable {
  title: string;
  root: InscriptionId;
  owner: string;
  versions: SiteVersion[];
  yours: boolean;
  siteId?: string;
  changes?: number;
}

/** Titles of the browser's own pages. */
const ABOUT: Record<string, string> = {
  home: 'The New Internet', new: "What's New", rings: 'Webrings', cool: "What's Cool", network: 'Litecoin, live',
  history: 'History', bookmarks: 'Bookmarks', help: 'Help',
};

interface StoredPlan {
  plan: Plan;
  apply: (op: MockOp) => void;
  /** Coins of the wallet this plan spends; confirm checks they are still there. */
  spends: Outpoint[];
  agentId: AgentId | null;
  /** message.sign: the signature confirm gives (the mock's stands in for BIP-322's: no key signs here). */
  signature?: string;
}

/**
 * The mirror's kinds, as it works one out from a type (the fork's src/index/ni/files.rs, KINDS and ENDS): the first
 * that fits, a name ending in `/` or `.` standing for every type that begins so; then how the type ends; else other.
 */
const FILE_KINDS: [FileKind, string[]][] = [
  ['image', ['image/']], ['audio', ['audio/']], ['video', ['video/']], ['font', ['font/']], ['model', ['model/']],
  ['code', ['text/javascript', 'text/css', 'text/html', 'application/xhtml+xml', 'application/wasm', 'text/x-python', 'application/x-sh']],
  ['data', ['application/json', 'application/cbor', 'application/yaml', 'application/toml', 'application/xml', 'text/xml', 'text/csv', 'application/protobuf', 'application/vnd.sqlite3']],
  ['document', ['application/pdf', 'application/epub+zip', 'application/rtf', 'application/postscript', 'application/msword', 'application/vnd.ms-excel',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.', 'application/vnd.oasis.opendocument.']],
  ['archive', ['application/zip', 'application/gzip', 'application/zstd', 'application/x-tar', 'application/x-bzip2', 'application/x-xz', 'application/x-7z-compressed', 'application/vnd.rar']],
  ['program', ['application/vnd.microsoft.portable-executable', 'application/x-msdownload', 'application/x-msi', 'application/x-executable', 'application/x-elf',
    'application/x-mach-binary', 'application/x-apple-diskimage', 'application/java-archive', 'application/vnd.android.package-archive']],
  ['text', ['text/']],
];
const FILE_ENDS: [string, FileKind][] = [['+json', 'data'], ['+xml', 'data'], ['+cbor', 'data'], ['+zip', 'archive'], ['.rom', 'program'], ['-rom', 'program']];
/** The kinds in the order the mirror lists them. */
const FILE_SHELVES: FileKind[] = ['image', 'code', 'font', 'audio', 'video', 'model', 'document', 'archive', 'program', 'text', 'data', 'op', 'other'];
const fileKind = (type: string): FileKind =>
  FILE_KINDS.find(([, names]) => names.some((name) => (/[/.]$/.test(name) ? type.startsWith(name) : type === name)))?.[0]
  ?? FILE_ENDS.find(([end]) => type.endsWith(end))?.[1] ?? 'other';

/** The most the network may take from a transfer's move, as ni-core caps an LTC-20 cancel (asks.rs MOST_MOVE_FEE). */
const MOST_MOVE_FEE = 1_000;
/** A key-path spend of one coin to one output, as ni-core reckons a thing's way home from its sale box. */
const HOME_VBYTES = 111;

/**
 * An LTC-20 transfer's body as the index reads it (ni-core's ltc20.rs, transfer_in): one JSON object whose `p` says
 * ltc-20, `op` transfer, a `tick` and an `amt` above 0, as a number or numeric text. Its tick (lowercase) and amount,
 * or null for any other body.
 */
function transferIn(body: string): { tick: string; amount: string } | null {
  let m: unknown;
  try {
    m = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return null;
  const { p, op, tick, amt } = m as Record<string, unknown>;
  const amount = typeof amt === 'number' ? String(amt) : amt;
  if (typeof p !== 'string' || !p.includes('ltc-20') || op !== 'transfer' || typeof tick !== 'string') return null;
  if (typeof amount !== 'string' || !isDecimal(amount) || isZeroDecimal(amount)) return null;
  return { tick: tick.toLowerCase(), amount };
}

/** One of the demo wallet's accounts as an app sees it: the demo has no keys, so none to show. */
const demoAccount = (address: string, purpose: 'payment' | 'ordinals'): AppAccount => ({ address, publicKey: '', purpose, addressType: 'p2tr' });
const iso = (ms: number): Timestamp => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** The page Claude Code's request adds to alice.ltc's site. */
const LINKS_PAGE = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">
<html>
<head>
<title>My Favorite Links</title>
<meta charset="utf-8">
<link rel="stylesheet" href="css/style.css">
</head>
<body>
<center>
<h1>My Favorite Links</h1>
<table class="bevel" border="4" cellpadding="10" cellspacing="2" width="520">
<tr><td>
<ul>
<li><a href="/ni/carol.ltc/">Carol's Star Charts</a></li>
<li><a href="/ni/roswell.ltc/">The Roswell Files</a></li>
<li><a href="/ni/pixel.ltc/">Pixel's Arcade</a></li>
</ul>
<p><a href="index.html">Back home</a></p>
</td></tr>
</table>
</center>
</body>
</html>
`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fail = (code: BackendError['code'], message: string, short?: number): never => {
  throw new BackendError(short === undefined ? { code, message } : { code, message, short });
};

/** The demo has no Bitcoin mirror, as a network without Endpoints.bitcoin answers. */
const noBitcoin = (): never => fail('network', 'No Bitcoin mirror for this network: set one to list Bitcoin\'s files');

/** What a version's rings change, in a plan's words: the rings it joins and those it leaves. */
function ringMoves(before: readonly string[], after: readonly string[], title: (ring: string) => string): string[] {
  const joins = after.filter((r) => !before.includes(r));
  const leaves = before.filter((r) => !after.includes(r));
  return [
    ...(joins.length ? [`Joins ${joins.map(title).join(', ')}.`] : []),
    ...(leaves.length ? [`Leaves ${leaves.map(title).join(', ')}.`] : []),
  ];
}

export class MockBackend implements Backend {
  private s: MockState;
  private settingsState: Settings;
  private readonly listeners = new Set<(e: BackendEvent) => void>();
  private readonly plans = new Map<string, StoredPlan>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private planSeq = 1;
  private opSeq = 1;
  private draftPhrase: { draftId: string; words: string[] } | null = null;
  /** How to plan each agent request again, as the agent would, when its plan goes out of date. */
  private readonly replans = new Map<string, () => Plan>();
  /** Each network's world, kept apart: the playground's names and coins never show on mainnet (M8). */
  private readonly worlds = new Map<Network, MockState>();
  private readonly latency: number;
  private blockMs: number;
  /** The demo offers tips (off unless asked: `?mock=tip`, or a test): to an address as made up as the rest. */
  private readonly tips: boolean;
  private readonly extend: ((s: MockState) => void) | null;
  /** The tip for the plan being reviewed, when the review changed it (setPlanTip); null: the setting's. */
  private planTip: number | null = null;

  constructor(opts: MockOptions = {}) {
    this.extend = opts.extend ?? null;
    const network = opts.network ?? 'playground';
    this.settingsState = defaultSettings(network);
    if (opts.theme) this.settingsState.appearance.theme = opts.theme;
    this.s = opts.fresh ? emptyState(network, Date.now()) : this.seed(network === 'mainnet' ? 'playground' : network);
    // mainnet is real money: the week of play-coin history is the playground's, so mainnet starts as the same wallet,
    // with nothing on it yet (M8)
    if (!opts.fresh && network === 'mainnet') this.switchNetwork('mainnet', false);
    this.latency = opts.latencyMs ?? 120;
    this.tips = opts.tips ?? false;
    this.blockMs = opts.blockMs ?? 15_000;
    this.setAutoMine(this.blockMs);
    if (opts.boxed && this.s.wallet) this.boxSale();
  }

  // ---------------------------------------------------------------- controls for tests and the console

  /** Mines `n` blocks now. */
  mine(n = 1): number {
    for (let i = 0; i < n; i++) this.block();
    return this.s.height;
  }

  /**
   * Coins from elsewhere arrive at the wallet's coin address: not in a block until the next one. For the console and
   * the screenshot script (mainnet's own wallet starts empty).
   */
  deposit(amount: number): Coin {
    const w = this.needWallet();
    const c: Coin = { outpoint: `${this.s.ids.txid()}:0`, value: amount, address: w.receive, height: null, kind: 'plain', inscriptions: [], runes: [], frozen: false, label: null };
    this.s.coins.unshift(c);
    this.emit({ type: 'wallet' });
    return { ...c };
  }

  /**
   * One of the wallet's things into a sale box, as a co-signed sale whose purchase died leaves it (ni-core's D1): the
   * picture avatar.svg, or the newest thing that is no name or site. For the console, the screenshot script and the
   * docs (`?mock=boxed`). Its coin then shows as boxed, and Take It Home brings it back (planMarketHome).
   */
  boxSale(): Coin | null {
    this.needWallet();
    const plain = (c: Coin) => c.kind === 'inscribed' && !c.boxed && c.inscriptions.every((id) => {
      const held = this.s.inscriptions.find((i) => i.id === id);
      return held?.role === 'other';
    });
    const avatar = this.s.coins.find((c) => plain(c) && c.inscriptions.some((id) => this.s.inscriptions.find((i) => i.id === id)?.label === 'avatar.svg'));
    const c = avatar ?? this.s.coins.find(plain);
    if (!c) return null;
    // the move into the box: a new coin at the box's address (the wallet's key with the Market's), its fee out of it
    const outpoint = `${this.s.ids.txid()}:0`;
    for (const i of this.s.inscriptions) if (i.outpoint === c.outpoint) i.outpoint = outpoint;
    Object.assign(c, { outpoint, value: c.value - 222, address: this.s.ids.address(this.s.network), boxed: true });
    this.emit({ type: 'wallet' });
    return { ...c };
  }

  /** Mines a block every `ms` (0 stops). */
  setAutoMine(ms: number): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.blockMs = ms;
    if (ms > 0) this.timer = setInterval(() => this.block(), ms);
  }

  private seed(network: Network, withWallet = true): MockState {
    const s = seedState(network, Date.now(), withWallet);
    this.extend?.(s);
    this.s = s;
    if (withWallet) this.seedRequest();
    return s;
  }

  // ---------------------------------------------------------------- plumbing

  /** Answers after the call's latency (none in fast mode), with errors thrown as rejections. */
  private async wait<T>(value: T | (() => T), extra = 0): Promise<T> {
    const ms = this.latency > 0 ? Math.max(0, this.latency + extra) : 0;
    if (ms > 0) await sleep(ms);
    return typeof value === 'function' ? (value as () => T)() : value;
  }

  private emit(e: BackendEvent): void {
    for (const l of this.listeners) l(e);
  }

  subscribe(listener: (event: BackendEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private get now(): number {
    return Date.now();
  }

  private needWallet() {
    if (!this.s.wallet) fail('not-found', 'There is no wallet yet.');
    return this.s.wallet!;
  }

  private needUnlocked() {
    const w = this.needWallet();
    if (this.s.locked) fail('locked', 'Unlock the wallet first.');
    return w;
  }

  private feeRate(rate?: FeeRate): FeeRate {
    const f = this.settingsState.fees;
    const est = this.estimates();
    const r = rate ?? (f.preset === 'custom' ? f.customRate : est[f.preset]);
    if (!(r > 0)) fail('invalid', 'The fee rate must be above zero.');
    if (r > f.maxFeeRate) fail('fee-limit', `${r} lit/vB is over your limit of ${f.maxFeeRate} lit/vB (Preferences, Fees).`);
    return r;
  }

  private estimates() {
    return this.s.network === 'mainnet'
      ? { slow: 1, normal: 2, fast: 4, minimum: 1 }
      : { slow: 1, normal: 2, fast: 5, minimum: 1 };
  }

  // ---------------------------------------------------------------- chain

  status(): Promise<ChainStatus> {
    return this.wait(() => {
      const e = this.settingsState.endpoints[this.s.network];
      const ep = (role: EndpointRole, url: string | null, latencyMs: number): EndpointStatus | null =>
        url ? { role, url, ok: true, height: this.s.height, latencyMs, error: null } : null;
      return {
        network: this.s.network,
        height: this.s.height,
        indexedHeight: this.s.height,
        tipAt: iso(this.s.tipAt),
        blockSeconds: this.s.blockSeconds,
        sync: 'synced',
        endpoints: [ep('ord', e.ord, 41), ep('esplora', e.esplora, 63), ep('rpc', e.rpc, 4), ep('indexer', e.indexer, 48),
          ep('faucet', e.faucet, 70)].filter((x): x is EndpointStatus => x !== null),
        inFlight: this.s.ops.filter((o) => isInFlight(o.op.state)).length,
        fees: this.estimates(),
        version: '0.1.0',
        ...(this.tips ? { tipAddress: this.s.tipAddress } : {}),
        ...(this.s.network === 'mainnet' ? { price: { usd: LTC_USD, at: iso(this.now - 90_000) } } : {}),
        demo: true,
      };
    }, -60);
  }

  network(): Promise<NetworkView> {
    return this.wait(() => networkView(this.s), -40);
  }

  search({ query, limit = 20 }: { query: string; limit?: number }): Promise<SearchResult[]> {
    return this.wait(() => {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const out: SearchResult[] = [];
      const has = (s: string | null | undefined) => !!s && s.toLowerCase().includes(q);
      for (const n of this.s.names) if (has(n.name)) out.push({ kind: 'name', id: n.name, title: n.name, detail: `Your name · ${n.state}` });
      for (const [name, o] of this.s.others) if (has(name)) out.push({ kind: 'name', id: name, title: name, detail: `Belongs to ${this.ownerName(o.owner, name) ?? shortId(o.owner)}` });
      for (const site of this.s.sites) {
        if (has(site.title) || has(site.name) || has(site.root)) {
          out.push({ kind: 'site', id: site.id, title: site.title, detail: site.name ?? (site.root ? shortId(site.root) : 'Not published') });
        }
      }
      for (const i of this.s.inscriptions) {
        if (i.role !== 'file' && (has(i.label) || i.id.startsWith(q))) {
          out.push({ kind: 'inscription', id: i.id, title: i.label, detail: i.role === 'ring' ? `Your webring · ring:${i.number}` : `#${i.number} · ${shortId(i.id)}` });
        }
      }
      for (const m of this.s.ops) {
        const site = this.s.sites.find((x) => x.id === m.op.site);
        const title = operationTitle(m.op, site?.title);
        if (has(title) || m.op.txids.some((t) => t.startsWith(q))) out.push({ kind: 'operation', id: m.op.id, title, detail: STATE_WORDS[m.op.state] });
      }
      for (const c of this.s.coins) if (c.outpoint.startsWith(q) || has(c.label)) out.push({ kind: 'coin', id: c.outpoint, title: c.label ?? shortId(c.outpoint), detail: formatAmount(c.value) });
      return out.slice(0, limit);
    }, -60);
  }

  // ---------------------------------------------------------------- wallet

  private walletInfo(): WalletInfo | null {
    const w = this.s.wallet;
    if (!w) return null;
    // a coin in a sale box is never money, whatever it holds: it stays with the thing it sells (wallet.rs, balance)
    const sum = (f: (c: Coin) => boolean) => this.s.coins.filter((c) => !c.boxed && f(c)).reduce((n, c) => n + c.value, 0);
    const boxed = this.s.coins.filter((c) => c.boxed).reduce((n, c) => n + c.value, 0);
    const settling = (c: Coin) => this.settling(c);
    return {
      id: w.id, label: w.label, network: this.s.network, locked: this.s.locked, receiveAddress: w.receive,
      ...(w.inscriptions ? { inscriptionAddress: w.inscriptions } : {}),
      balance: {
        spendable: sum((c) => c.kind === 'plain' && !c.frozen && (c.height !== null || settling(c))),
        unconfirmed: sum((c) => c.kind === 'plain' && c.height === null && !c.frozen && !settling(c)),
        inscribed: sum((c) => c.kind !== 'plain') + boxed,
        frozen: sum((c) => c.kind === 'plain' && c.frozen),
        settling: sum(settling),
      },
      backedUp: w.backedUp, ...(w.quiet ? { hasPassphrase: false } : {}), keystore: 'keychain', createdAt: w.createdAt,
      account: this.s.account ?? 0, accountName: this.accountList().find((a) => a.current)!.name, accounts: this.accountList(),
    };
  }

  /** Every account, the first one first (ni-core's accounts.rs): "Main", then "Account N" unless named. */
  private accountList(): Account[] {
    const w = this.needWallet();
    const current = this.s.account ?? 0;
    const all = this.s.accounts ?? [{ index: 0, name: 'Main', receive: w.receive }];
    return all.map((a) => ({
      index: a.index, name: a.name, current: a.index === current, first: a.index === all[0]!.index,
      address: a.index === current ? w.receive : a.receive,
    }));
  }

  accounts() {
    return this.wait(() => this.accountList());
  }

  addAccount(req: { name?: string; passphrase?: string }) {
    return this.wait(() => {
      const w = this.needWallet();
      if (!w.quiet && w.passphrase && req.passphrase !== w.passphrase) fail('denied', 'That password does not open this wallet.');
      const name = (req.name ?? '').trim().replace(/\s+/g, ' ');
      if (name.length > 40) fail('invalid', "An account's name is at most 40 characters");
      this.s.accounts ??= [{ index: 0, name: 'Main', receive: w.receive, inscriptions: w.inscriptions }];
      const index = Math.max(...this.s.accounts.map((a) => a.index)) + 1;
      this.s.accounts.push({ index, name: name || `Account ${index}`, receive: this.s.ids.address(this.s.network), inscriptions: this.s.ids.address(this.s.network) });
      this.emit({ type: 'wallet' });
      return this.accountList().find((a) => a.index === index)!;
    }, 300);
  }

  switchAccount({ index }: { index: number }) {
    return this.wait(() => {
      const w = this.needWallet();
      const all = this.s.accounts ?? [];
      const to = all.find((a) => a.index === index) ?? fail('invalid', `This wallet has no account ${index}`);
      const current = this.s.account ?? 0;
      if (index !== current) {
        // what this account holds goes aside; the other's comes back (an account added since starts empty)
        this.s.stash ??= new Map();
        this.s.stash.set(current, {
          coins: this.s.coins, inscriptions: this.s.inscriptions, names: this.s.names, sites: this.s.sites, ops: this.s.ops,
          receive: w.receive, inscriptionsAddress: w.inscriptions,
        });
        const back = this.s.stash.get(index);
        this.s.coins = back?.coins ?? [];
        this.s.inscriptions = back?.inscriptions ?? [];
        this.s.names = back?.names ?? [];
        this.s.sites = back?.sites ?? [];
        this.s.ops = back?.ops ?? [];
        w.receive = back?.receive ?? to.receive;
        w.inscriptions = back?.inscriptionsAddress ?? to.inscriptions;
        this.s.account = index;
        // the plans waiting for a confirm are forgotten: a review open on the old account is refused
        this.plans.clear();
        this.emit({ type: 'wallet' });
        this.emit({ type: 'sites' });
      }
      return this.walletInfo()!;
    }, 300);
  }

  renameAccount({ index, name }: { index: number; name: string }) {
    return this.wait(() => {
      const w = this.needWallet();
      this.s.accounts ??= [{ index: 0, name: 'Main', receive: w.receive, inscriptions: w.inscriptions }];
      const a = this.s.accounts.find((x) => x.index === index) ?? fail('invalid', `This wallet has no account ${index}`);
      const trimmed = name.trim().replace(/\s+/g, ' ');
      if (trimmed.length > 40) fail('invalid', "An account's name is at most 40 characters");
      a.name = trimmed || (index === this.s.accounts[0]!.index ? 'Main' : `Account ${index}`);
      this.emit({ type: 'wallet' });
    });
  }

  wallet(): Promise<WalletInfo | null> {
    return this.wait(() => this.walletInfo());
  }

  /** The wallet's own change, not in a block yet: trusted and spendable, as ni-core trusts it (M3). */
  private settling(c: Coin): boolean {
    const w = this.s.wallet;
    return c.kind === 'plain' && !c.frozen && c.height === null && !!w && (w.changes ?? [w.change]).includes(c.address);
  }

  /** Where new inscriptions go: the wallet's inscription address, apart from its coins. */
  private holder(): string {
    const w = this.needWallet();
    return w.inscriptions ?? w.receive;
  }

  /** The wallet's own addresses, old change included. */
  private ours(address: string): boolean {
    const w = this.s.wallet;
    return !!w && (address === w.receive || address === w.inscriptions || (w.changes ?? [w.change]).includes(address));
  }

  /** The next spend's change goes to an address of its own. */
  private freshChange(): void {
    const w = this.needWallet();
    w.change = this.s.ids.address(this.s.network);
    (w.changes ??= []).push(w.change);
  }

  newPhrase() {
    return this.wait(() => {
      this.draftPhrase = { draftId: `draft_${this.planSeq++}`, words: [...PHRASE] };
      return { ...this.draftPhrase };
    });
  }

  createWallet(req: { draftId: string; network: Network; label?: string; passphrase?: string; quiet?: boolean }) {
    return this.wait(() => {
      if (!this.draftPhrase || this.draftPhrase.draftId !== req.draftId) fail('expired', 'Those recovery words are no longer on offer: start again.');
      if (req.quiet && req.network !== 'playground') fail('invalid', 'Only a playground wallet can start without a password and a backup.');
      this.switchNetwork(req.network, false);
      const s = this.s;
      const receive = s.ids.address(s.network);
      const change = s.ids.address(s.network);
      s.wallet = {
        id: 'w1', label: req.label || 'Main wallet', createdAt: iso(this.now), receive, change, changes: [change],
        inscriptions: s.ids.address(s.network), backedUp: !req.quiet, phrase: this.draftPhrase!.words,
        passphrase: req.quiet ? '' : req.passphrase ?? '', ...(req.quiet ? { quiet: true } : {}),
      };
      this.draftPhrase = null;
      this.emit({ type: 'wallet' });
      return this.walletInfo()!;
    }, 300);
  }

  importWallet(req: { phrase: string; network: Network; label?: string; passphrase?: string }) {
    return this.wait(() => {
      const words = req.phrase.trim().toLowerCase().split(/\s+/);
      if (![12, 15, 18, 21, 24].includes(words.length) || words.some((w) => !/^[a-z]+$/.test(w))) {
        fail('invalid', 'A recovery phrase is 12 or 24 words, separated by spaces.');
      }
      this.switchNetwork(req.network, true);
      this.s.wallet!.label = req.label || 'Imported wallet';
      this.s.wallet!.passphrase = req.passphrase ?? '';
      this.emit({ type: 'wallet' });
      this.emit({ type: 'sites' });
      return this.walletInfo()!;
    }, 500);
  }

  unlock({ passphrase }: { passphrase: string }) {
    return this.wait(() => {
      const w = this.needWallet();
      if (w.passphrase && passphrase !== w.passphrase) fail('denied', 'That password does not open this wallet.');
      this.s.locked = false;
      this.emit({ type: 'wallet' });
      return this.walletInfo()!;
    }, 200);
  }

  lock() {
    return this.wait(() => {
      if (this.needWallet().quiet) fail('invalid', 'Set a password first: a locked wallet opens only with one.');
      this.s.locked = true;
      this.emit({ type: 'wallet' });
    });
  }

  revealPhrase({ passphrase }: { passphrase: string }) {
    return this.wait(() => {
      const w = this.needWallet();
      if (w.passphrase && passphrase !== w.passphrase) fail('denied', 'That password does not open this wallet.');
      return [...w.phrase];
    }, 200);
  }

  markBackedUp() {
    return this.wait(() => {
      this.needWallet().backedUp = true;
      this.emit({ type: 'wallet' });
    });
  }

  setPassphrase({ passphrase, current }: { passphrase: string; current?: string }) {
    return this.wait(() => {
      const w = this.needWallet();
      if (passphrase.length < 8) fail('invalid', 'A password needs at least 8 characters.');
      if (!w.quiet && w.passphrase && current !== w.passphrase) fail('denied', 'That is not the current password.');
      w.passphrase = passphrase;
      delete w.quiet;
      this.emit({ type: 'wallet' });
      return this.walletInfo()!;
    }, 200);
  }

  receiveAddress({ fresh }: { fresh?: boolean }) {
    return this.wait(() => {
      const w = this.needWallet();
      if (fresh) w.receive = this.s.ids.address(this.s.network);
      this.emit({ type: 'wallet' });
      return w.receive;
    });
  }

  coins() {
    return this.wait(() => this.s.coins.map((c) => ({ ...c })));
  }

  updateCoin(req: { outpoint: Outpoint; frozen?: boolean; label?: string | null }) {
    return this.wait(() => {
      const c = this.s.coins.find((x) => x.outpoint === req.outpoint) ?? fail('not-found', 'That coin is gone: it was spent.');
      if (req.frozen !== undefined) {
        if (c.kind !== 'plain' && !req.frozen) fail('invalid', 'Coins with inscriptions or runes stay protected.');
        c.frozen = req.frozen;
      }
      if (req.label !== undefined) c.label = req.label?.trim() || null;
      this.emit({ type: 'wallet' });
      return { ...c };
    });
  }

  inscriptions() {
    return this.wait(() => this.s.inscriptions.map((i) => ({ ...i })));
  }

  tokens() {
    // the demo's wallet holds a little of the demo tokens once it has a wallet (tok, below)
    return this.wait((): TokenHoldings => {
      this.needWallet();
      return {
        runes: [...this.tok.held].filter(([, amount]) => !isZeroDecimal(amount)).map(([name, amount]) => {
          const rune = this.tok.runes.find((r) => r.name === name);
          return { standard: 'rune' as const, name, symbol: rune?.symbol ?? null, amount, transferable: null };
        }),
        ltc20: [...this.tok.ltc20].map(([tick, b]) => ({
          standard: 'ltc20' as const, name: tick, symbol: null, amount: addDecimal(b.available, b.transferable), transferable: b.transferable,
        })).filter((t) => !isZeroDecimal(t.amount)),
      };
    });
  }

  // ---------------------------------------------------------------- tokens: runes and LTC-20
  //
  // The demo's tokens, made up and named so: runes to mint (one open, one closed), the one the wallet holds, LTC-20
  // ticks deployed, the wallet's balance at its inscription address and a transfer waiting for its second step. Plans
  // are laid out as ni-core lays them out (a rune send: the runestone, the runes' change back, the recipient, the
  // change), with the words the app gives them (the desktop's tokens.rs).

  private tok = {
    runes: [
      { id: '840000:3', name: 'DEMO•RUNE', symbol: 'ᚱ', divisibility: 0, perMint: '100', mints: 12, cap: 1000 },
      { id: '840112:7', name: 'CLOSED•DEMO•RUNE', symbol: '◎', divisibility: 2, perMint: '50', mints: 400, cap: 400 },
    ],
    held: new Map<string, string>([['DEMO•RUNE', '1250']]),
    deployed: new Map<string, { id: string; number: number; max: string; lim: string; dec: number; minted: string; holders: number; transfers: number; mints: number }>([
      ['demo', { id: `${'d'.repeat(63)}0i0`, number: 309, max: '21000000', lim: '1000', dec: 18, minted: '4000', holders: 3, transfers: 2, mints: 4 }],
      ['moon', { id: `${'d'.repeat(63)}1i0`, number: 311, max: '1000', lim: '1000', dec: 0, minted: '1000', holders: 1, transfers: 0, mints: 1 }],
    ]),
    ltc20: new Map<string, { available: string; transferable: string }>([['demo', { available: '3000', transferable: '1000' }]]),
    waiting: [{ inscription: `${'7'.repeat(64)}i0`, number: 310 as number | null, tick: 'demo', amount: '1000', state: 'ready' as 'ready' | 'inscribing' }],
  };

  private runeOf(text: string) {
    const plain = text.trim().toUpperCase().replace(/[•.]/g, '');
    const known = this.tok.runes.find((r) => r.id === text.trim() || r.name.replace(/•/g, '') === plain);
    if (known) return known;
    // one of Files, Tokens' runes: kept from its first look, so its mints count up
    const listed = this.networkTokenList('rune').find((t) => t.id === text.trim() || t.name.replace(/•/g, '') === plain);
    if (!listed) return undefined;
    const rune = { id: listed.id, name: listed.name, symbol: listed.symbol ?? '', divisibility: listed.decimals, perMint: '1000', mints: Number(listed.minted) / 1000, cap: Number(listed.supply) / 1000 };
    this.tok.runes.push(rune);
    return rune;
  }

  private deployedOf(tick: string) {
    const known = this.tok.deployed.get(tick);
    if (known) return known;
    const listed = this.networkTokenList('ltc20').find((t) => t.name === tick);
    if (!listed) return undefined;
    const token = { id: listed.id, number: listed.number, max: listed.supply, lim: '1000', dec: listed.decimals, minted: listed.minted, holders: listed.holders ?? 0, transfers: 0, mints: Number(listed.mints) };
    this.tok.deployed.set(tick, token);
    return token;
  }

  runeInfo(req: { rune: string }) {
    return this.wait((): RuneDetail => {
      if (!req.rune.trim()) fail('invalid', "Type a rune's name or its id.");
      const r = this.runeOf(req.rune) ?? fail('not-found', `There is no rune ${req.rune.trim()} on ${this.s.network}.`);
      return { id: r.id, name: r.name, symbol: r.symbol, divisibility: r.divisibility, mintable: r.mints < r.cap, perMint: r.perMint, mints: String(r.mints), cap: String(r.cap) };
    }, 150);
  }

  ltc20Token(req: { tick: string }) {
    return this.wait((): Ltc20Token | null => {
      const tick = req.tick.trim().toLowerCase();
      if (new TextEncoder().encode(tick).length !== 4) fail('invalid', 'An LTC-20 tick is 4 bytes: 4 letters or digits.');
      const t = this.deployedOf(tick);
      return t ? { tick, id: t.id, number: t.number, height: this.s.height - 40, time: Math.floor(this.now / 1000) - 86_400, max: t.max, lim: t.lim, dec: t.dec, minted: t.minted, holders: t.holders, transfers: t.transfers, mints: t.mints } : null;
    }, 150);
  }

  ltc20Wallet() {
    return this.wait((): Ltc20Wallet => ({
      address: this.holder(),
      counted: true,
      balances: [...this.tok.ltc20].map(([tick, b]) => ({ tick, available: b.available, transferable: b.transferable, total: addDecimal(b.available, b.transferable) }))
        .filter((b) => !isZeroDecimal(b.total)),
      listed: true,
      transfers: this.tok.waiting.map((t) => ({ ...t })),
    }), 150);
  }

  planRuneMint(req: { rune: string; repeat?: number; feeRate?: FeeRate }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const times = req.repeat ?? 1;
      // ni-core's plan_rune_mint_repeat: a transaction each, each paid from the change of the one before
      if (!Number.isInteger(times) || times < 1) fail('invalid', 'Mint it once or more');
      if (times > MOST_RUNE_MINTS) fail('invalid', `At most ${MOST_RUNE_MINTS} mints go in one plan, not ${times}: mint the rest once these are out`);
      const r = this.runeOf(req.rune) ?? fail('not-found', `There is no rune ${req.rune.trim()} on ${this.s.network}.`);
      if (r.mints >= r.cap) fail('invalid', `${r.name} can't be minted now: it has no open mint (closed, capped out, or not started)`);
      const left = r.cap - r.mints;
      if (times > left) {
        fail('invalid', `${r.name} has ${left.toLocaleString('en-US')} mint${left === 1 ? '' : 's'} left of its cap, by ord's count: mint it at most ${left.toLocaleString('en-US')} times`);
      }
      const rate = this.feeRate(req.feeRate);
      const postage = this.settingsState.fees.postage;
      const tip = this.tip();
      const to = this.holder();
      // ni-core's layout: the runes' output, change, the tip (the first alone), then the runestone
      const sel = this.select(postage + tip, rate, tip ? 3 : 2, this.spendableCoins(), 12);
      const txs: PlanTx[] = [];
      let paidFrom: { outpoint: Outpoint; value: number; address: string }[] = sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address }));
      let change = sel.change;
      for (let k = 0; k < times; k++) {
        const txid = this.s.ids.txid();
        const inputs = paidFrom.map((c) => ({ ...c, kind: 'coin' as const }));
        const vsize = k === 0 ? sel.vsize : vsizeOf(1, 2, 12);
        const fee = k === 0 ? sel.fee : Math.ceil(vsize * rate);
        if (k > 0) {
          const before = paidFrom[0]!.value;
          if (before < postage + fee + DUST) fail('insufficient-funds', `This needs ${formatAmount((times - k) * (postage + fee))} more than the change of mint ${k} brings.`, (times - k) * (postage + fee));
          change = before - postage - fee;
        }
        txs.push({
          role: 'send', txid, vsize, fee, inputs,
          outputs: [
            { address: to, value: postage, kind: 'postage' },
            ...(change ? [{ address: w.change, value: change, kind: 'change' as const }] : []),
            ...(k === 0 && tip ? [{ address: this.s.tipAddress, value: tip, kind: 'tip' as const }] : []),
            { address: 'OP_RETURN', value: 0, kind: 'runestone' },
          ],
        });
        paidFrom = [{ outpoint: `${txid}:1`, value: change, address: w.change }];
      }
      const summary = times === 1
        ? [`Mint ${r.name}`, `  mints     ${r.perMint} ${r.name} (${r.divisibility} decimals), once`, `  to        ${to}`]
        : [
          `Mint ${r.name} ${times} times, a transaction each (a runestone mints once)`,
          `  mints     ${groupDecimal(r.perMint)} ${r.name} each, ${groupDecimal(mulDecimal(r.perMint, String(times)))} in all`,
          `  left      ${left.toLocaleString('en-US')} of its cap, by ord's count of mints in a block`,
          `  to        ${to}, an output each`,
          times <= AT_ONCE
            ? `  sends     ${times} transactions at once, each paid from the change of the one before`
            : `  sends     ${times} transactions, each paid from the change of the one before: ${AT_ONCE} at once and the rest over about ${Math.ceil(times / AT_ONCE) - 1} more blocks, as a node takes no longer a chain of unconfirmed ones; once ord says the cap is reached or the mint is over, those still waiting are never sent and their coins stay yours`,
        ];
      return this.store({
        kind: 'rune.mint', summary, feeRate: rate, inscriptions: [], reused: [], txs, blocks: 1,
      }, (m) => this.startFlow(m, { picked: sel.picked, change }, () => {
        r.mints += times;
        this.tok.held.set(r.name, addDecimal(this.tok.held.get(r.name) ?? '0', mulDecimal(r.perMint, String(times))));
        this.emit({ type: 'wallet' });
      }));
    }, 250);
  }

  planRuneSend(req: { rune: string; amount: string; to: string; feeRate?: FeeRate }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const r = this.runeOf(req.rune) ?? fail('not-found', `There is no rune ${req.rune.trim()} on ${this.s.network}.`);
      const held = this.tok.held.get(r.name) ?? '0';
      const amount = req.amount.trim();
      const problem = amountProblem(amount, r.divisibility);
      if (!amount || problem) fail('invalid', `${amount || 'That'} is not an amount of ${r.name}: ${problem ?? 'give one'}`);
      if (compareDecimal(amount, held) > 0) fail('invalid', `This wallet holds ${held} ${r.name}, not ${amount}`);
      if (!isAddress(req.to.trim(), this.s.network)) fail('invalid', `Recipient: that is not a ${this.s.network} address.`);
      const rate = this.feeRate(req.feeRate);
      const postage = this.settingsState.fees.postage;
      const runic = { outpoint: `${'5'.repeat(64)}:1`, value: postage, address: this.holder() };
      // the runes' own output brings its postage; the coins add the recipient's and pay the fee
      const sel = this.select(postage, rate, 3, this.spendableCoins(), 57.5 + 12);
      const back = subDecimal(held, amount);
      const tx: PlanTx = {
        role: 'send', vsize: sel.vsize, fee: sel.fee,
        inputs: [{ ...runic, kind: 'parent' }, ...sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const }))],
        outputs: [
          { address: 'OP_RETURN', value: 0, kind: 'runestone' },
          { address: runic.address, value: runic.value, kind: 'postage' },
          { address: req.to.trim(), value: postage, kind: 'postage' },
          ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : []),
        ],
      };
      return this.store({
        kind: 'rune.send',
        summary: [
          `Send ${amount} ${r.name} to ${req.to.trim()}`,
          `  from      1 output of this wallet, with ${held} ${r.name} in all`,
          `  back      ${back} ${r.name}, to ${runic.address}`,
          '  after     whoever holds that address holds the runes; this can\'t be undone',
        ],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => this.startFlow(m, { picked: sel.picked, change: sel.change }, () => {
        this.tok.held.set(r.name, subDecimal(this.tok.held.get(r.name) ?? '0', amount));
        this.emit({ type: 'wallet' });
      }));
    }, 250);
  }

  /**
   * One rune to several recipients, as ni-core's plan_rune_send_batch (ord's split): one runestone, an edict and an
   * output with its postage each, from output 2 in the order given, the rest back by the pointer to output 1. Refused
   * in ni-core's words, a recipient named by its place, and past a runestone of 83 bytes.
   */
  planRuneSendBatch(req: { rune: string; recipients: RuneRecipient[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const r = this.runeOf(req.rune) ?? fail('not-found', `No rune ${req.rune.trim()} on ${this.s.network}`);
      if (!req.recipients.length) fail('invalid', `Name someone to send ${r.name} to`);
      const several = req.recipients.length > 1;
      const recipients = req.recipients.map((x, k) => {
        const which = several ? `Recipient ${k + 1}` : 'Recipient';
        const amount = x.amount.trim();
        const to = x.to.trim();
        const why = !isDecimal(amount) ? `"${amount}" is not an amount of ${r.name} (like 12.5)`
          : decimalsOf(amount) > r.divisibility ? `${r.name} has ${r.divisibility} decimal${r.divisibility === 1 ? '' : 's'}, and "${amount}" has more`
            : isZeroDecimal(amount) ? `"${amount}" is not a positive amount` : null;
        if (why) fail('invalid', several ? `${which}: ${why}` : why);
        if (!isAddress(to, this.s.network)) fail('invalid', `${which}: "${to}" is not a valid address on this network`);
        return { to, amount };
      });
      const stone = sendRunestoneBytes(r.id, recipients.map((x) => runeUnits(x.amount, r.divisibility) ?? 0n)) ?? 0;
      if (stone > MAX_RUNESTONE) {
        fail('invalid', `Too many recipients for one transaction: its runestone would be ${stone} bytes, more than the ${MAX_RUNESTONE} a node relays. Send to fewer at once`);
      }
      const held = this.tok.held.get(r.name) ?? '0';
      const total = recipients.reduce((n, x) => addDecimal(n, x.amount), '0');
      const shown = (amount: string) => `${groupDecimal(amount)} ${r.name}`;
      // ni-core's send.rs writes these amounts ungrouped; its summary groups them
      if (compareDecimal(total, held) > 0) {
        fail('invalid', `Not enough ${r.name}: ${several ? `the ${recipients.length} recipients get ${total} ${r.name} together, and ` : ''}this wallet holds ${held} ${r.name}`);
      }
      const rate = this.feeRate(req.feeRate);
      const postage = this.settingsState.fees.postage;
      const runic = { outpoint: `${'5'.repeat(64)}:1`, value: postage, address: this.holder() };
      // the runes' own output keeps its postage back at output 1; the coins add each recipient's and pay the fee
      const sel = this.select(postage * recipients.length, rate, 2 + recipients.length, this.spendableCoins(), 57.5 + stone);
      const tx: PlanTx = {
        role: 'send', vsize: sel.vsize, fee: sel.fee,
        inputs: [{ ...runic, kind: 'parent' }, ...sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const }))],
        outputs: [
          { address: 'OP_RETURN', value: 0, kind: 'runestone' },
          { address: runic.address, value: runic.value, kind: 'postage' },
          ...recipients.map((x) => ({ address: x.to, value: postage, kind: 'postage' as const })),
          ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : []),
        ],
      };
      const cost = sel.fee + postage * recipients.length;
      return this.store({
        kind: 'rune.send',
        summary: [
          ...(several
            ? [`Send ${shown(total)} to ${recipients.length} recipients in one transaction, an output each`, ...recipients.map((x, k) => `  output ${k + 2}  ${shown(x.amount)} to ${x.to}`)]
            : [`Send ${shown(total)} to ${recipients[0]!.to}`]),
          `  from      1 output of this wallet, with ${shown(held)} in all`,
          `  back      ${shown(subDecimal(held, total))}, to ${runic.address}`,
          `  fee       ${formatLit(sel.fee)} litoshis (${Math.ceil(sel.vsize)} vB at ${rate} lit/vB)`,
          `  postage   ${formatLit(postage * recipients.length)} litoshis go with the runes${several ? ` (${formatLit(postage)} to each recipient)` : ''} and ${formatLit(runic.value)} stay with yours (the outputs spent held ${formatLit(runic.value)}; coins add ${formatLit(cost - sel.fee)})`,
          `  total     ${formatLit(cost)} litoshis = ${(cost / 1e8).toFixed(8)} LTC`,
          several ? '  after     whoever holds each address holds its runes; this can\'t be undone' : '  after     whoever holds that address holds the runes; this can\'t be undone',
        ],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => this.startFlow(m, { picked: sel.picked, change: sel.change }, () => {
        this.tok.held.set(r.name, subDecimal(this.tok.held.get(r.name) ?? '0', total));
        this.emit({ type: 'wallet' });
      }));
    }, 250);
  }

  /** Rune names this wallet is etching: a commit of its own maturing, which ni-core refuses to etch again. */
  private etching = new Set<string>();

  planRuneEtch(req: RuneEtch & { feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      // ni-core's checks (etch.rs, as ord's batch makes them), in its words
      const text = req.rune.trim();
      if (!/^[A-Z](?:[•.]?[A-Z])*$/.test(text) || text.replace(/[•.]/g, '').length > 28) {
        fail('invalid', `"${text}" is not a rune's name: capital letters A to Z, with • or . between letters where you want spacers, like NOSHI•PLAYGROUND•RUNE`);
      }
      const name = text.replace(/\./g, '•');
      const letters = name.replace(/•/g, '');
      const div = req.divisibility;
      if (!Number.isInteger(div) || div < 0 || div > 38) fail('invalid', `A rune has 0 to 38 decimals, not ${div}`);
      const symbol = req.symbol?.trim() || null;
      if (symbol && Array.from(symbol).length !== 1) fail('invalid', `A rune's symbol is one character, not "${symbol}"`);
      const premine = req.premine?.trim() && !isZeroDecimal(req.premine.trim()) ? req.premine.trim() : null;
      if (premine && amountProblem(premine, div)) fail('invalid', `${premine} is not an amount of ${name}: ${amountProblem(premine, div)}`);
      const reveal = this.s.height + 6;
      let mintable = '0';
      const mint = req.mint;
      if (mint) {
        const amount = mint.amount.trim();
        if (!amount || amountProblem(amount, div)) fail('invalid', `${amount || 'That'} is not an amount of ${name}: ${amountProblem(amount, div) ?? 'give one'}`);
        if (!/^\d+$/.test(mint.cap.trim())) fail('invalid', `"${mint.cap.trim()}" is not a number of mints: a whole number, 1 or more`);
        if (BigInt(mint.cap.trim()) === 0n) fail('invalid', 'An open mint needs a cap of at least one mint');
        for (const [what, height] of [['start', mint.startHeight], ['end', mint.endHeight]] as const) {
          if (height !== undefined && height <= reveal) fail('invalid', `The mint's ${what} height must be after block ${reveal}, where the etching can land at the earliest, not ${height}`);
        }
        for (const [what, start, end] of [['height', mint.startHeight, mint.endHeight], ['offset', mint.startOffset, mint.endOffset]] as const) {
          if (start !== undefined && end !== undefined && end <= start) fail('invalid', `The mint's ${what} ends at ${end}, which isn't after its start, ${start}`);
        }
        mintable = mulDecimal(amount, mint.cap.trim());
      }
      const supply = addDecimal(premine ?? '0', mintable);
      if (isZeroDecimal(supply)) fail('invalid', 'A rune needs a supply: a premine, an open mint, or both');
      // names unlock over time (ord's Rune::minimum_at_height); any length is open on Litecoin's mainnet by now
      if (this.s.network !== 'mainnet' && letters.length < 7) {
        fail('invalid', `${name} is too short for block ${reveal}: names are unlocked over time, and the shortest one open then is like AAAAAAA (7 letters); pick a longer name`);
      }
      const taken = this.tok.runes.find((r) => r.name.replace(/•/g, '') === letters)
        ?? this.networkTokenList('rune').find((t) => t.name.replace(/•/g, '') === letters);
      if (taken) fail('invalid', `${taken.name} is etched already (rune ${taken.id})`);
      if (this.etching.has(letters)) fail('invalid', `This wallet is etching ${name} already: its commit is maturing (Activity shows its wait)`);
      // each parent once, held by this wallet: spent in the reveal and straight back, before the inscription
      const parentIds = [...new Set((req.parents ?? []).map((p) => p.trim()))];
      for (const p of parentIds) {
        if (!isInscriptionId(p)) fail('invalid', `"${p}" is not an inscription id: pick a parent among this wallet's inscriptions`);
        if (!this.s.coins.some((c) => c.inscriptions.includes(p))) fail('invalid', `Parent ${p} isn't in this wallet: it can't sign for it`);
      }
      const parents = parentIds.map((p) => this.parentCoin(p));

      const rate = this.feeRate(req.feeRate);
      const postage = this.settingsState.fees.postage;
      const to = this.holder();
      const file = req.file;
      const contentType = file ? (file.contentType || contentTypeFor(file.name)) : 'text/plain;charset=utf-8';
      const bytes = file ? base64Bytes(file.base64) : new TextEncoder().encode(name).length;
      const t = this.inscriptionTxs({
        rate, envelopes: [{ contentType, bytes: bytes + 18 }], parents,
        postage: [{ address: to, value: postage }, ...(premine ? [{ address: to, value: postage }] : [])],
        tip: this.tip(), pool: this.spendableCoins(),
      });
      t.reveal.outputs.push({ address: 'OP_RETURN', value: 0, kind: 'runestone' });
      const units = (amount: string) => `${amount} ${symbol ?? name}`;
      // ni-core's mint_window: the heights, then the blocks after the etching
      const when = [
        mint?.startHeight !== undefined && mint.endHeight !== undefined ? `from block ${mint.startHeight} to ${mint.endHeight}`
          : mint?.startHeight !== undefined ? `from block ${mint.startHeight}` : mint?.endHeight !== undefined ? `until block ${mint.endHeight}` : null,
        mint?.startOffset !== undefined && mint.endOffset !== undefined ? `${mint.startOffset} to ${mint.endOffset} blocks after the etching`
          : mint?.startOffset !== undefined ? `${mint.startOffset} blocks after the etching on` : mint?.endOffset !== undefined ? `until ${mint.endOffset} blocks after the etching` : null,
      ].filter(Boolean);
      const id = `${t.reveal.txid ?? this.s.ids.txid()}i0`;
      if (!t.reveal.txid) t.reveal.txid = id.slice(0, 64);
      return this.store({
        kind: 'rune.etch',
        summary: [
          `Etch the rune ${name}`,
          `  symbol    ${symbol ?? '¤'}; ${div} decimal${div === 1 ? '' : 's'}${req.turbo ? '; turbo' : ''}`,
          ...(premine ? [`  premine   ${units(premine)} to ${to}`] : []),
          mint
            ? `  mints     ${mint.cap.trim()} mint${mint.cap.trim() === '1' ? '' : 's'} of ${units(mint.amount.trim())} each, open to anyone ${when.length ? when.join(' and ') : 'once it is etched, with no end'}`
            : '  mints     none: the premine is all there is',
          `  supply    ${units(supply)} at most`,
          `  inscribes ${file ? `${file.name} (${contentType}, ${formatBytes(bytes)})` : `its name, "${name}", as text`}, to ${to}`,
          ...parentIds.map((p) => `  parent    ${p}: the inscription is its child; it is spent in the reveal and comes straight back, and stays where it is until then`),
          `  reveal    etches the rune once the commit is 5 blocks deep (block ${reveal - 1} at the earliest): the commit goes now, and this app sends the reveal then by itself, while it is open (Activity shows the wait)`,
        ],
        feeRate: rate, inscriptions: [{ index: 0, id, contentType, bytes, rawBytes: bytes, ...(parentIds[0] ? { parent: parentIds[0] } : {}) }], reused: [], txs: [t.commit, t.reveal], blocks: 6,
      }, (m) => {
        // Activity names it by its rune, as the journal keeps it
        m.op.name = name;
        this.etching.add(letters);
        this.spend(t.picked, []);
        this.addChange(t.change);
        m.onConfirmed = () => {
          this.etching.delete(letters);
          this.tok.runes.push({ id: `${this.s.height}:1`, name, symbol: symbol ?? '', divisibility: div, perMint: mint?.amount.trim() ?? '0', mints: 0, cap: mint ? Number(mint.cap.trim()) : 0 });
          if (premine) this.tok.held.set(name, addDecimal(this.tok.held.get(name) ?? '0', premine));
          this.emit({ type: 'wallet' });
        };
        // the commit goes now; its reveal waits in the journal until the commit is 5 blocks deep (stepEtch)
        setTimeout(() => {
          m.op.txids.push(t.commit.txid!);
          this.set(m, 'committed', 'Commit sent');
        }, 600);
      });
    }, 300);
  }

  planLtc20(req: Ltc20Message & { feeRate?: FeeRate }) {
    if (req.op === 'mint' && req.repeat !== undefined && req.repeat !== 1) return this.planLtc20Mints(req);
    return this.wait(() => {
      this.needUnlocked();
      const tick = req.tick.trim().toLowerCase();
      if (new TextEncoder().encode(tick).length !== 4) fail('invalid', `"${req.tick}" is not an LTC-20 tick: it is 4 bytes (4 letters or digits)`);
      const token = this.deployedOf(tick);
      const address = this.holder();
      const balance = this.tok.ltc20.get(tick) ?? { available: '0', transferable: '0' };
      let words: string[];
      let body: Record<string, string | number>;
      if (req.op === 'deploy') {
        if (token) fail('invalid', `${tick} is deployed already (inscription ${token.id}): the first deploy of a tick is the only one`);
        const dec = req.dec ?? 18;
        if (!isDecimal(req.max) || isZeroDecimal(req.max)) fail('invalid', 'max is above 0 and at most 9223372036854775807');
        if (decimalsOf(req.max) > dec) fail('invalid', `max has more than ${dec} decimals`);
        // dec is a JSON number: the index counts nothing from a deploy that writes it as text (ni-core's ltc20.rs)
        body = { p: 'ltc-20', op: 'deploy', tick, max: req.max, ...(req.lim ? { lim: req.lim } : {}), ...(req.dec !== undefined ? { dec: req.dec } : {}) };
        words = [`Deploy the LTC-20 token ${tick}`,
          `  supply    at most ${groupDecimal(req.max)}, ${req.lim && !isZeroDecimal(req.lim) ? `up to ${groupDecimal(req.lim)} a mint` : 'any amount a mint'}, ${dec} decimals`,
          `  deployer  ${address} (your inscription address); the first deploy of a tick is the only one the index counts`];
      } else {
        const t = token ?? fail('invalid', `Nobody has deployed the LTC-20 token ${tick} on ${this.s.network}`);
        if (!isDecimal(req.amt) || isZeroDecimal(req.amt)) fail('invalid', 'amt is above 0');
        if (decimalsOf(req.amt) > t.dec) fail('invalid', `${tick} has ${t.dec} decimals: amt has more`);
        body = { p: 'ltc-20', op: req.op, tick, amt: req.amt };
        if (req.op === 'mint') {
          if (!isZeroDecimal(t.lim) && compareDecimal(req.amt, t.lim) > 0) fail('invalid', `${tick} lets one mint take at most ${t.lim}`);
          if (compareDecimal(t.minted, t.max) >= 0) fail('invalid', `${tick} is all minted (${t.minted} of ${t.max})`);
          words = [`Mint ${groupDecimal(req.amt)} ${tick} (LTC-20)`, `  credits   ${address} (your inscription address), once it is in a block and while the supply lasts`];
        } else {
          if (compareDecimal(req.amt, balance.available) > 0) fail('invalid', `${address} has ${balance.available} ${tick} available to transfer, not ${req.amt}`);
          words = [`Inscribe a transfer of ${groupDecimal(req.amt)} ${tick} (step 1 of 2)`,
            `  from      the ${tick} available at ${address} (your inscription address): ${groupDecimal(req.amt)} of it is set aside in this inscription`,
            '  next      once it is in a block, send it to the recipient (step 2, in Tokens); until then it stays yours'];
        }
      }
      const text = JSON.stringify(body);
      words.push(`  message   ${text}`);
      const rate = this.feeRate(req.feeRate);
      const contentType = 'text/plain;charset=utf-8';
      const postage = this.settingsState.fees.postage;
      const t = this.inscriptionTxs({ rate, envelopes: [{ contentType, bytes: text.length }], parents: [], postage: [{ address, value: postage }], tip: this.tip(), pool: this.spendableCoins() });
      const id = `${t.reveal.txid ?? this.s.ids.txid()}i0`;
      if (!t.reveal.txid) t.reveal.txid = id.slice(0, 64);
      return this.store({
        kind: 'inscribe', summary: words, feeRate: rate,
        inscriptions: [{ index: 0, id, path: `ltc-20 ${req.op} ${tick}`, contentType, bytes: text.length, rawBytes: text.length }],
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => {
        if (req.op === 'transfer') {
          // set aside at once, as the index does when it reads the inscription; sent in step 2
          this.tok.ltc20.set(tick, { available: subDecimal(balance.available, req.amt), transferable: addDecimal(balance.transferable, req.amt) });
          this.tok.waiting.unshift({ inscription: id, number: null, tick, amount: req.amt, state: 'inscribing' });
        }
        this.startFlow(m, t, () => {
          if (req.op === 'deploy') {
            this.tok.deployed.set(tick, { id, number: this.s.nextNumber++, max: req.max, lim: req.lim || '0', dec: req.dec ?? 18, minted: '0', holders: 0, transfers: 0, mints: 0 });
          } else if (req.op === 'mint') {
            const d = this.tok.deployed.get(tick)!;
            d.minted = addDecimal(d.minted, req.amt);
            d.mints += 1;
            this.tok.ltc20.set(tick, { ...balance, available: addDecimal(this.tok.ltc20.get(tick)?.available ?? '0', req.amt) });
          } else {
            const w = this.tok.waiting.find((x) => x.inscription === id);
            if (w) Object.assign(w, { state: 'ready', number: this.s.nextNumber++ });
          }
          this.emit({ type: 'wallet' });
        });
      });
    }, 300);
  }

  planLtc20Send(req: { inscription: InscriptionId; to: string; feeRate?: FeeRate }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const waiting = this.tok.waiting.find((t) => t.inscription === req.inscription.trim())
        ?? fail('invalid', `${shortId(req.inscription)} isn't a transfer waiting at ${this.holder()}: only a transfer inscribed there, and not sent yet, moves LTC-20`);
      if (waiting.state === 'inscribing') fail('invalid', "This transfer isn't in a block yet: send it once it is");
      const to = req.to.trim();
      if (!isAddress(to, this.s.network)) fail('invalid', `That is not a ${this.s.network} address.`);
      const rate = this.feeRate(req.feeRate);
      const postage = this.settingsState.fees.postage;
      // on the output it was made on: transfer k of a batch on output k (its id's txid and index)
      const held = { outpoint: `${waiting.inscription.slice(0, 64)}:${waiting.inscription.slice(65)}`, value: postage, address: this.holder() };
      const sel = this.select(0, rate, 1, this.spendableCoins(), 57.5);
      const tx: PlanTx = {
        role: 'send', vsize: sel.vsize, fee: sel.fee,
        inputs: [{ ...held, kind: 'parent' }, ...sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const }))],
        outputs: [{ address: to, value: held.value, kind: 'postage' }, ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : [])],
      };
      return this.store({
        kind: 'transfer',
        summary: [
          `Send ${groupDecimal(waiting.amount)} ${waiting.tick} to ${to} (step 2 of 2)`,
          `  moves     the transfer inscription ${waiting.number !== null ? `#${waiting.number}, ` : ''}${waiting.inscription} and its output (${held.value.toLocaleString('en-US')} litoshis), from ${held.address}`,
          `  after     the index credits ${to} with ${groupDecimal(waiting.amount)} ${waiting.tick} once it is in a block; this can't be undone`,
        ],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => this.startFlow(m, { picked: sel.picked, change: sel.change }, () => {
        this.tok.waiting = this.tok.waiting.filter((t) => t !== waiting);
        const b = this.tok.ltc20.get(waiting.tick);
        if (b) b.transferable = subDecimal(b.transferable, waiting.amount);
        this.emit({ type: 'wallet' });
      }));
    }, 250);
  }

  /** Several transfers inscribed at once, as ni-core's plan_ltc20_transfer_batch: transfer k alone on output k. */
  /** ni-core's plan_ltc20_mint_repeat: the same mint inscribed N times in one commit and reveal, each on its own output. */
  private planLtc20Mints(req: { tick: string; amt: string; repeat?: number; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const times = req.repeat ?? 1;
      if (!Number.isInteger(times) || times < 1) fail('invalid', 'Mint it once or more');
      if (times > MOST_LTC20_MINTS) fail('invalid', `At most ${MOST_LTC20_MINTS} mints go in one batch, not ${times}`);
      const tick = req.tick.trim().toLowerCase();
      const amt = req.amt.trim();
      if (new TextEncoder().encode(tick).length !== 4) fail('invalid', `"${req.tick}" is not an LTC-20 tick: it is 4 bytes (4 letters or digits)`);
      if (!isDecimal(amt) || isZeroDecimal(amt)) fail('invalid', 'amt is above 0');
      const t = this.deployedOf(tick) ?? fail('invalid', `Nobody has deployed the LTC-20 token ${tick} on ${this.s.network}`);
      if (decimalsOf(amt) > t.dec) fail('invalid', `${tick} has ${t.dec} decimals: amt has more`);
      if (!isZeroDecimal(t.lim) && compareDecimal(amt, t.lim) > 0) fail('invalid', `${tick} lets one mint take at most ${t.lim}`);
      if (compareDecimal(t.minted, t.max) >= 0) fail('invalid', `${tick} is all minted (${t.minted} of ${t.max})`);
      // the index takes them in order, each up to what is left: every one but the last must find some
      const left = subDecimal(t.max, t.minted);
      const most = ltc20MintsLeft(amt, left, MOST_LTC20_MINTS);
      if (times > most) {
        fail('invalid', `${tick} has ${groupDecimal(left)} left to mint (${groupDecimal(t.minted)} of ${groupDecimal(t.max)} minted): ${most} mints of ${groupDecimal(amt)} take it all, so mint it at most ${most} times`);
      }
      const all = mulDecimal(amt, String(times));
      const over = compareDecimal(all, left) > 0;
      const credited = over ? left : all;
      const last = over ? subDecimal(left, mulDecimal(amt, String(times - 1))) : null;
      const address = this.holder();
      const body = JSON.stringify({ p: 'ltc-20', op: 'mint', tick: req.tick.trim(), amt });
      const rate = this.feeRate(req.feeRate);
      const contentType = 'text/plain;charset=utf-8';
      const postage = this.settingsState.fees.postage;
      const txs = this.inscriptionTxs({
        rate, envelopes: Array.from({ length: times }, () => ({ contentType, bytes: body.length })), parents: [],
        postage: Array.from({ length: times }, () => ({ address, value: postage })), tip: this.tip(), pool: this.spendableCoins(),
      });
      const reveal = txs.reveal.txid ?? this.s.ids.txid();
      txs.reveal.txid = reveal;
      return this.store({
        kind: 'inscribe',
        summary: [
          last
            ? `Mint ${groupDecimal(amt)} ${tick} ${times} times at once, ${groupDecimal(credited)} in all (LTC-20): the last gets the ${groupDecimal(last)} left, all the index will credit`
            : `Mint ${groupDecimal(amt)} ${tick} ${times} times at once, ${groupDecimal(credited)} in all (LTC-20)`,
          `  credits   ${address} (your inscription address), once they are in a block and while the supply lasts`,
          `  left      ${groupDecimal(left)} of ${groupDecimal(t.max)} to mint, by the index's count now`,
          '  batch     one commit and one reveal, as ord batches: each mint on its own output',
          `  message   ${body} (${times} times)`,
        ],
        feeRate: rate,
        inscriptions: Array.from({ length: times }, (_, k) => ({ index: k, id: `${reveal}i${k}`, path: `ltc-20 mint ${tick} ${k + 1}`, contentType, bytes: body.length, rawBytes: body.length })),
        reused: [], txs: [txs.commit, txs.reveal], blocks: 1,
      }, (m) => this.startFlow(m, txs, () => {
        const d = this.tok.deployed.get(tick)!;
        d.minted = addDecimal(d.minted, credited);
        d.mints += times;
        const balance = this.tok.ltc20.get(tick) ?? { available: '0', transferable: '0' };
        this.tok.ltc20.set(tick, { ...balance, available: addDecimal(balance.available, credited) });
        this.emit({ type: 'wallet' });
      }));
    }, 300);
  }

  planLtc20TransferBatch(req: { tick: string; amounts: string[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const amounts = req.amounts.map((a) => a.trim());
      if (!amounts.length) fail('invalid', 'Give the amount of each transfer: one or more');
      if (amounts.length > 1000) fail('invalid', `At most 1000 transfers go in one batch, not ${amounts.length}`);
      const tick = req.tick.trim().toLowerCase();
      amounts.forEach((amt, k) => {
        const of = amounts.length > 1 ? `Transfer ${k + 1} of ${amounts.length}: ` : '';
        if (!isDecimal(amt) || isZeroDecimal(amt)) fail('invalid', `${of}amt is above 0`);
      });
      const t = this.deployedOf(tick) ?? fail('invalid', `Nobody has deployed the LTC-20 token ${tick} on ${this.s.network}`);
      const over = amounts.findIndex((amt) => decimalsOf(amt) > t.dec);
      if (over >= 0) fail('invalid', `${tick} has ${t.dec} decimals: transfer ${over + 1} has more`);
      const address = this.holder();
      const balance = this.tok.ltc20.get(tick) ?? { available: '0', transferable: '0' };
      const total = amounts.reduce((sum, amt) => addDecimal(sum, amt), '0');
      if (compareDecimal(total, balance.available) > 0) {
        fail('invalid', `${address} has ${balance.available} ${tick} available to transfer, not the ${total} these ${amounts.length} transfers take together`);
      }
      const bodies = amounts.map((amt) => JSON.stringify({ p: 'ltc-20', op: 'transfer', tick, amt }));
      const rate = this.feeRate(req.feeRate);
      const contentType = 'text/plain;charset=utf-8';
      const postage = this.settingsState.fees.postage;
      const txs = this.inscriptionTxs({
        rate, envelopes: bodies.map((b) => ({ contentType, bytes: b.length })), parents: [],
        postage: bodies.map(() => ({ address, value: postage })), tip: this.tip(), pool: this.spendableCoins(),
      });
      const reveal = txs.reveal.txid ?? this.s.ids.txid();
      txs.reveal.txid = reveal;
      const n = amounts.length;
      return this.store({
        kind: 'inscribe',
        summary: [
          `Inscribe ${n} transfer${n === 1 ? '' : 's'} of ${tick} at once, ${groupDecimal(total)} in all (step 1 of 2)`,
          `  from      the ${tick} available at ${address} (your inscription address): ${groupDecimal(total)} of it is set aside in these inscriptions`,
          '  batch     one commit and one reveal, as ord batches: each transfer on its own output, so each is sent alone',
          ...bodies.map((body, k) => `  output ${k}  ${groupDecimal(amounts[k]!)} ${tick}  ${body}`),
          '  next      once they are in a block, send each to its recipient (step 2, in Tokens); until then they stay yours',
        ],
        feeRate: rate,
        inscriptions: bodies.map((b, k) => ({ index: k, id: `${reveal}i${k}`, path: `ltc-20 transfer ${tick} ${k + 1}`, contentType, bytes: b.length, rawBytes: b.length })),
        reused: [], txs: [txs.commit, txs.reveal], blocks: 1,
      }, (m) => {
        // set aside at once, as the index does when it reads them; each sent on its own in step 2
        this.tok.ltc20.set(tick, { available: subDecimal(balance.available, total), transferable: addDecimal(balance.transferable, total) });
        this.tok.waiting.unshift(...amounts.map((amount, k) => ({ inscription: `${reveal}i${k}`, number: null, tick, amount, state: 'inscribing' as const })));
        this.startFlow(m, txs, () => {
          for (let k = 0; k < n; k++) {
            const w = this.tok.waiting.find((x) => x.inscription === `${reveal}i${k}`);
            if (w) Object.assign(w, { state: 'ready', number: this.s.nextNumber++ });
          }
          this.emit({ type: 'wallet' });
        });
      });
    }, 300);
  }

  // an app in noshi's frame: the demo lets one connect and see the wallet, and signs nothing it would pay for. An
  // LTC-20 listing and its cancel are judged as ni-core judges them, by what the intent says against the demo's
  // transfers (the demo reads no transactions), and handed back as they came: the demo has no keys
  private apps = new Set<string>();
  private looks = new Map<string, { app: string; psbts: string[]; view: AppLook['view'] }>();
  private lookSeq = 1;
  /** What the next block does: a cancel's transfer back at its own address, its amount available again. */
  private readonly nextBlock: (() => void)[] = [];

  private needApp(app: string) {
    if (!this.apps.has(app)) fail('denied', `${app} hasn't been let see this wallet: Connect first`);
  }

  appAllow({ app, allow }: { app: string; allow: boolean }) {
    return this.wait(() => {
      if (allow) this.apps.add(app);
      else this.apps.delete(app);
    });
  }

  appConnect({ app }: { app: string }) {
    return this.wait((): AppHoldings => {
      const w = this.needWallet();
      this.needApp(app);
      const money = this.s.coins.filter((c) => c.kind === 'plain' && !c.frozen);
      const things = w.inscriptions ?? w.receive;
      // what waits in a sale box is the person's still: among the things, its box among where they are
      const boxes = this.s.coins.filter((c) => c.boxed);
      return {
        network: this.s.network,
        address: things,
        accounts: [demoAccount(w.receive, 'payment'), demoAccount(things, 'ordinals')],
        balance: money.reduce((sum, c) => sum + c.value, 0),
        things: this.s.inscriptions.map((i) => i.id),
        thingsAt: [...new Set([...(this.s.inscriptions.length > 0 ? [things] : []), ...boxes.map((c) => c.address)])],
        lots: [],
        ...(boxes.length ? { boxed: boxes.flatMap((c) => c.inscriptions) } : {}),
      };
    });
  }

  appReady({ app }: { app: string; amount: number }) {
    return this.wait((): Plan => {
      this.needWallet();
      this.needApp(app);
      // the demo signs nothing for an app, so it sets nothing aside either
      return fail('invalid', 'The demo doesn’t set coins aside: try it with a real wallet on a test network.');
    });
  }

  appCoins({ app }: { app: string; amount: number }) {
    return this.wait((): AppPurse => {
      const w = this.needWallet();
      this.needApp(app);
      const available = this.s.coins.filter((c) => c.kind === 'plain' && !c.frozen).reduce((sum, c) => sum + c.value, 0);
      return { ready: false, short: 'coins', available, front: [], funds: [], to: w.receive, change: w.change };
    });
  }

  appSeller({ app }: { app: string; id?: string | null }) {
    return this.wait((): AppSeller => {
      const w = this.needWallet();
      this.needApp(app);
      return { key: '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', to: w.receive };
    });
  }

  appLook({ app, psbts, intent }: { app: string; psbts: string[]; intent: unknown }) {
    return this.wait((): AppLook => {
      this.needWallet();
      this.needApp(app);
      const said = (intent ?? {}) as Record<string, Record<string, unknown> | undefined>;
      const does = said.list ? 'list' : said.cancel ? 'cancel' : null;
      if (!does) {
        const refused = 'The demo signs nothing an app hands it';
        return { id: 'ask-demo', view: { does: null, things: [], amount: 0, fee: 0, payments: [], refused } };
      }
      const view = this.ltc20View(does, said[does]!);
      const id = `ask-${this.lookSeq++}`;
      this.looks.set(id, { app, psbts, view });
      return { id, view };
    });
  }

  /** An LTC-20 listing or its cancel, judged as ni-core's app.rs and asks.rs judge one, against the demo's transfers. */
  private ltc20View(does: 'list' | 'cancel', said: Record<string, unknown>): AppLook['view'] {
    const give = Array.isArray(said.give) ? said.give.filter((x): x is string => typeof x === 'string') : [];
    const ltc20 = (said.ltc20 ?? null) as { tick?: unknown; amount?: unknown } | null;
    const receive = typeof said.receive === 'number' ? said.receive : 0;
    const fee = typeof said.fee === 'number' ? said.fee : 0;
    const waiting = this.tok.waiting.find((t) => t.inscription === give[0]);
    const things = give.map((id) => ({ id, label: waiting && id === waiting.inscription ? `${groupDecimal(waiting.amount)} ${waiting.tick}` : shortId(id) }));
    const tick = typeof ltc20?.tick === 'string' ? ltc20.tick.toLowerCase() : '';
    const amount = typeof ltc20?.amount === 'string' ? ltc20.amount : '';
    const refused = ((): string | null => {
      if (give.length !== 1) return `Not signed: an LTC-20 ${does} names one transfer`;
      if (!tick || !amount) return `Not signed: an LTC-20 ${does} says the transfer's tick and amount`;
      if (!waiting || waiting.state !== 'ready') {
        return `Not signed: the index says no LTC-20 transfer waits on ${give[0]!.slice(0, 64)}:0 as ${give[0]}: it was never one, isn't in a block yet, or was sent already`;
      }
      if (waiting.tick !== tick) return `Not signed: ${give[0]} is a transfer of ${waiting.tick}, not ${tick}, by the index`;
      if (!isDecimal(amount) || compareDecimal(waiting.amount, amount) !== 0) return `Not signed: by the index it moves ${groupDecimal(waiting.amount)} ${tick}, not the ${amount} it says`;
      if (does === 'list' && receive <= 0) return `Not signed: the listing doesn't pay ${receive} litoshis to this wallet`;
      if (does === 'cancel' && said.to !== this.holder()) return 'Not signed: a cancel sends the transfer back to its own address';
      if (does === 'cancel' && fee > MOST_MOVE_FEE) return `Not signed: it gives the network ${fee} litoshis, more than the ${MOST_MOVE_FEE} a transfer's move may`;
      return null;
    })();
    return {
      does, things, amount: does === 'list' ? receive : 0, fee: does === 'cancel' && !refused ? fee : 0, payments: [],
      ltc20: tick && amount ? { tick, amount } : null, refused,
    };
  }

  appCancel({ id }: { app: string; id: string }) {
    return this.wait(() => {
      this.looks.delete(id);
    });
  }

  appSign({ app, id, passphrase }: { app: string; id: string; passphrase?: string }): Promise<{ psbts: string[]; txid: string | null }> {
    return this.wait(() => {
      this.needApp(app);
      const look = this.looks.get(id);
      if (!look || look.app !== app) return fail('denied', 'Not signed: the demo signs nothing an app hands it');
      if (look.view.refused) return fail('denied', look.view.refused);
      const w = this.needUnlocked();
      // a cancel spends its fee: over the line on mainnet it needs the password, as every spend does
      const above = this.settingsState.confirmAbove ?? CONFIRM_ABOVE;
      if (look.view.does === 'cancel' && this.s.network === 'mainnet' && look.view.fee > above && w.passphrase && passphrase !== w.passphrase) {
        return fail('passphrase', passphrase ? 'Wrong passphrase' : 'This spends real money: type your password to confirm it');
      }
      // one press signs once
      this.looks.delete(id);
      if (look.view.does === 'list') return { psbts: look.psbts, txid: null };
      // the transfer back at its own address: the index counts its amount as available again from its block
      const sent = look.view.things[0]?.id;
      this.nextBlock.push(() => {
        const t = this.tok.waiting.find((x) => x.inscription === sent);
        if (!t) return;
        this.tok.waiting = this.tok.waiting.filter((x) => x !== t);
        const b = this.tok.ltc20.get(t.tick);
        if (b) this.tok.ltc20.set(t.tick, { available: addDecimal(b.available, t.amount), transferable: subDecimal(b.transferable, t.amount) });
        this.emit({ type: 'wallet' });
      });
      return { psbts: look.psbts, txid: this.s.ids.txid() };
    });
  }

  appRelease({ app }: { app: string; txid: string }) {
    return this.wait(() => {
      this.needApp(app);
      return { released: false };
    });
  }

  appWithdraw({ app }: { app: string; terms: string; listing: string }): Promise<{ request: string }> {
    return this.wait(() => {
      this.needApp(app);
      return fail('not-found', "This wallet didn't put that sale up");
    });
  }

  /** The Market's inscribe-transfer, checked as ni-core checks it (asks.rs), then planned as Tokens plans a transfer,
   *  in the desktop's words for it (tokens.rs, listing_transfer). */
  appInscribeTransfer(req: AppInscribeTransfer & { feeRate?: FeeRate }): Promise<Plan> {
    return this.wait(() => {
      this.needApp(req.app);
      this.needUnlocked();
      const tick = req.tick.trim().toLowerCase();
      if (!/^(text\/plain|application\/json)/.test(req.contentType)) {
        fail('denied', `Not signed: ${req.app} asks for an LTC-20 transfer as ${req.contentType}, which the index doesn't read`);
      }
      const read = transferIn(req.body);
      if (!read || read.tick !== tick || !isDecimal(req.amount) || compareDecimal(read.amount, req.amount) !== 0) {
        fail('denied', `Not signed: what ${req.app} asks to inscribe isn't a transfer of ${req.amount} ${tick}, as the index reads it`);
      }
      if (!this.ours(req.address)) fail('denied', `Not signed: ${req.address} is not an address of this wallet`);
      // the demo's LTC-20 is all at its inscription address
      if (req.address !== this.holder()) fail('invalid', `${req.address} has 0 ${tick} available to transfer, not ${req.amount}`);
      return tick;
    }).then((tick) => this.planLtc20({ op: 'transfer', tick, amt: req.amount, ...(req.feeRate ? { feeRate: req.feeRate } : {}) })).then((plan) => {
      const message = plan.summary.filter((l) => l.trim().startsWith('message '));
      plan.summary = [
        `Inscribe a transfer of ${groupDecimal(req.amount)} ${req.tick.trim().toLowerCase()}, for listing on the Market`,
        `  from      the ${req.tick.trim().toLowerCase()} available at ${req.address} (your inscription address): ${groupDecimal(req.amount)} of it is set aside in this inscription`,
        '  next      once it is in a block, the Market can list it at your price, which asks you again; it stays yours until someone buys it',
        ...message,
      ];
      return plan;
    });
  }

  /** Take it home: the box's coin back to the inscription address, by the wallet's key alone, its fee out of the coin
   *  (ni-core's plan_market_home, with the desktop's headline). */
  planMarketHome(req: { thing: string; label?: string; feeRate?: FeeRate }): Promise<Plan> {
    return this.wait(() => {
      this.needUnlocked();
      const thing = req.thing.trim();
      const label = req.label?.trim() || thing;
      const c = this.s.coins.find((x) => x.boxed && (x.outpoint === thing || x.inscriptions.includes(thing)))
        ?? fail('not-found', `${label} isn't waiting in a sale box of this wallet's`);
      const rate = this.feeRate(req.feeRate);
      const fee = Math.ceil(rate * HOME_VBYTES);
      if (c.value - fee < DUST) fail('invalid', `${label}'s coin holds ${c.value} litoshis, too little to pay ${fee} for its way home`);
      const to = this.holder();
      const tx: PlanTx = {
        role: 'send', vsize: HOME_VBYTES, fee,
        inputs: [{ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'parent' }],
        outputs: [{ address: to, value: c.value - fee, kind: 'postage' }],
      };
      const plan = this.store({
        kind: 'market.stop',
        summary: [
          `Take ${label} home from its sale box`,
          `  box       ${c.address}: your key's with the Market's, where it waits after a purchase that didn't go through`,
          `  to        ${to} (yours)`,
          '  signs     by your key alone: a sale box is yours to leave without the Market',
          '  ends      the sale: the coin it sells is spent, so nobody can buy it any more',
          `  fee       ${fee.toLocaleString('en-US')} litoshis (${HOME_VBYTES} vB at about ${rate} lit/vB), out of the thing's own coin`,
          `  total     ${fee.toLocaleString('en-US')} litoshis, from the thing's coin; nothing else of yours`,
        ],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => {
        // the box's coin is spent at once; the thing is back at the inscription address, in a block soon
        const home: Coin = { ...c, outpoint: `${m.plan?.txs[0]?.txid ?? this.s.ids.txid()}:0`, value: c.value - fee, address: to, height: null };
        delete home.boxed;
        this.s.coins = this.s.coins.map((x) => (x === c ? home : x));
        for (const i of this.s.inscriptions) if (i.outpoint === c.outpoint) i.outpoint = home.outpoint;
        this.launch(m, () => this.emit({ type: 'wallet' }));
        this.emit({ type: 'wallet' });
      });
      // its fee comes out of the coin it moves: nothing of the balance, and no new postage (ni-core's Fees)
      plan.fees = { network: fee, postage: 0, tip: 0, total: fee };
      return plan;
    }, 200);
  }

  faucet() {
    return this.wait(() => {
      const w = this.needWallet();
      if (this.s.network !== 'playground') fail('invalid', 'Play coins are for the playground only.');
      if (this.s.faucetAt && this.now - this.s.faucetAt < FAUCET_COOLDOWN_MS) {
        const min = Math.ceil((FAUCET_COOLDOWN_MS - (this.now - this.s.faucetAt)) / 60_000);
        fail('denied', `Play coins come once an hour: try again in ${min} min.`);
      }
      this.s.faucetAt = this.now;
      const txid = this.s.ids.txid();
      this.s.coins.unshift({ outpoint: `${txid}:0`, value: FAUCET_AMOUNT, address: w.receive, height: null, kind: 'plain', inscriptions: [], runes: [], frozen: false, label: 'Play coins' });
      this.emit({ type: 'wallet' });
      return { txid, amount: FAUCET_AMOUNT };
    }, 400);
  }

  // ---------------------------------------------------------------- names

  names() {
    return this.wait(() => this.s.names.map((n) => ({ ...n, records: { ...n.records } })));
  }

  lookupName({ name }: { name: string }) {
    return this.wait((): NameLookup => {
      const n = cleanName(name) ?? fail('invalid', `"${name}" can't be a name.`);
      const mine = this.s.names.find((x) => x.name === n);
      if (mine) {
        return { name: n, state: mine.state === 'claiming' ? 'claiming' : 'yours', owner: mine.owner, site: mine.site,
          registrationId: mine.registrationId };
      }
      const o = this.s.others.get(n);
      if (o) {
        return { name: n, state: 'taken', owner: o.owner, site: o.site, registrationId: o.registrationId };
      }
      return { name: n, state: 'available' };
    }, 120);
  }

  nameHistory({ name }: { name: string }) {
    return this.wait(() => [...(this.s.nameEvents.get(name) ?? [])]);
  }

  // ---------------------------------------------------------------- sites

  private siteOf(id: string): MockSite {
    return this.s.sites.find((x) => x.id === id) ?? fail('not-found', 'That site is not in this wallet.');
  }

  private head(site: MockSite): SiteVersion | null {
    return site.versions.at(-1) ?? null;
  }

  private headFile(site: MockSite, path: string): Blob | null {
    const id = this.head(site)?.tree[path];
    return id ? (this.s.contents.get(id) ?? null) : null;
  }

  private filesOf(site: MockSite): SiteFile[] {
    const head = this.head(site);
    const out: SiteFile[] = Object.entries(site.draft).map(([path, b]) => {
      const before = this.headFile(site, path);
      const state: SiteFile['state'] = !before ? 'new' : same(before.body, b.body) ? 'same' : 'changed';
      return { path, contentType: b.contentType, bytes: b.body.length, state, inscriptionId: head?.tree[path] ?? null };
    });
    for (const [path, id] of Object.entries(head?.tree ?? {})) {
      // an alias: the same inscription as a path the draft still has (sites.rs, file_states)
      const alias = Object.entries(head!.tree).some(([other, same]) => same === id && !!site.draft[other]);
      if (!site.draft[path] && !alias) {
        const b = this.headFile(site, path);
        out.push({ path, contentType: b?.contentType ?? contentTypeFor(path), bytes: b?.body.length ?? 0, state: 'removed', inscriptionId: head!.tree[path]! });
      }
    }
    return out;
  }

  private summary(site: MockSite): Site {
    const files = this.filesOf(site);
    const live = files.filter((f) => f.state !== 'removed');
    return {
      id: site.id, root: site.root, title: site.title, name: site.name, head: this.head(site),
      versions: site.versions.length, files: live.length, bytes: live.reduce((n, f) => n + f.bytes, 0),
      changes: files.filter((f) => f.state !== 'same').length, rings: [...site.rings], source: site.source,
      updatedAt: site.updatedAt,
    };
  }

  sites() {
    return this.wait(() => this.s.sites.map((x) => this.summary(x)));
  }

  site({ id }: { id: string }) {
    return this.wait(() => this.summary(this.siteOf(id)));
  }

  siteFiles({ id }: { id: string }) {
    return this.wait(() => this.filesOf(this.siteOf(id)));
  }

  readFile({ id, path, version }: { id: string; path: string; version?: number }) {
    return this.wait(() => {
      const site = this.siteOf(id);
      let b: Blob | null | undefined;
      if (version !== undefined) {
        const v = site.versions.find((x) => x.number === version) ?? fail('not-found', `There is no version ${version}.`);
        const ins = v.tree[path];
        b = ins ? this.s.contents.get(ins) : null;
      } else {
        b = site.draft[path] ?? this.headFile(site, path);
      }
      if (!b) fail('not-found', `${path} is not in this site.`);
      return {
        path, contentType: b!.contentType, bytes: b!.body.length,
        text: isTextType(b!.contentType) ? dec.decode(b!.body) : null, base64: base64(b!.body),
      };
    }, -80);
  }

  writeFile(req: { id: string; path: string; text?: string; base64?: string }) {
    return this.wait(() => {
      const site = this.siteOf(req.id);
      if (normalizePath(req.path) !== req.path) fail('invalid', `"${req.path}" can't be a file name: use letters, digits, - _ . and /.`);
      const body = req.text !== undefined ? enc.encode(req.text) : fromBase64(req.base64 ?? '');
      site.draft[req.path] = blob(req.path, body);
      site.draft = sortTree(site.draft);
      site.updatedAt = iso(this.now);
      this.emit({ type: 'sites' });
      return this.filesOf(site).find((f) => f.path === req.path)!;
    }, -100);
  }

  renameFile(req: { id: string; from: string; to: string }) {
    return this.wait(() => {
      const site = this.siteOf(req.id);
      if (normalizePath(req.to) !== req.to) fail('invalid', `"${req.to}" can't be a file name: use letters, digits, - _ . and /.`);
      if (site.draft[req.to]) fail('conflict', `There is already a file called ${req.to}.`);
      const b = site.draft[req.from] ?? fail('not-found', `${req.from} is not in this site.`);
      delete site.draft[req.from];
      site.draft[req.to] = blob(req.to, b.body);
      site.draft = sortTree(site.draft);
      this.emit({ type: 'sites' });
    });
  }

  deleteFile(req: { id: string; path: string }) {
    return this.wait(() => {
      const site = this.siteOf(req.id);
      delete site.draft[req.path];
      this.emit({ type: 'sites' });
    });
  }

  discardChanges({ id }: { id: string }) {
    return this.wait(() => {
      const site = this.siteOf(id);
      const head = this.head(site);
      if (!head) fail('invalid', 'This site has no published version to go back to.');
      site.draft = sortTree(Object.fromEntries(Object.entries(head!.tree).map(([p, i]) => [p, this.s.contents.get(i)!])));
      this.emit({ type: 'sites' });
    });
  }

  versions({ id }: { id: string }) {
    return this.wait(() => [...this.siteOf(id).versions].reverse());
  }

  templates() {
    return this.wait(() => templates());
  }

  templateFiles({ id }: { id: string }) {
    return this.wait((): FileContent[] => {
      const files = id === 'blank' ? { 'index.html': blob('index.html', BLANK_PAGE) } : templateFiles()[id] ?? fail('not-found', 'There is no such template.');
      return Object.entries(files).map(([path, b]) => ({
        path, contentType: b.contentType, bytes: b.body.length, text: isTextType(b.contentType) ? dec.decode(b.body) : null, base64: base64(b.body),
      }));
    }, -80);
  }

  createSite(req: NewSiteRequest) {
    return this.wait(() => {
      this.needWallet();
      const title = req.title.trim() || 'Untitled site';
      let draft: Record<string, Blob>;
      let source: MockSite['source'];
      let base: MockSite['base'];
      if (req.from.kind === 'remix') {
        // a version of anyone's site: its files as they are, each still the inscription it was
        const t = this.resolveNow(req.from.from);
        if (!t.tree || !t.version) fail('invalid', `${req.from.from} has no published version to remix.`);
        base = { ...t.tree! };
        draft = Object.fromEntries(Object.entries(base).map(([path, id]) => [path, this.s.contents.get(id) ?? fail('not-found', `This mirror doesn't have ${path}.`)]));
        source = { kind: 'remix', from: t.name ? formatLocation(t.name, 'index.html', { version: t.version!.number }) : t.ids.commit ?? t.location };
      } else if (req.from.kind === 'template' && req.from.template !== 'blank') {
        draft = titled({ ...(templateFiles()[req.from.template] ?? fail('not-found', 'There is no such template.')) }, title);
        source = { kind: 'template', template: req.from.template };
      } else if (req.from.kind === 'folder') {
        const files = req.from.files ?? [];
        if (!files.length) fail('invalid', 'That folder has no files.');
        draft = Object.fromEntries(files.map((f) => [f.path, blob(f.path, fromBase64(f.base64))]));
        source = { kind: 'folder', path: req.from.path ?? files[0]!.path.split('/')[0]!, watching: !!req.from.path };
      } else {
        draft = { 'index.html': blob('index.html', BLANK_PAGE.replace('<title>My Page</title>', `<title>${escapeHtml(title)}</title>`)) };
        source = { kind: 'blank' };
      }
      const site: MockSite = {
        id: `site_${this.s.ids.hex(6)}`, title, root: null, name: null, source,
        rings: (req.rings ?? []).filter((r) => this.s.rings.some((x) => x.id === r)), createdAt: iso(this.now),
        updatedAt: iso(this.now), draft: sortTree(draft), versions: [], ...(base ? { base } : {}),
      };
      this.s.sites.unshift(site);
      this.emit({ type: 'sites' });
      return this.summary(site);
    }, 200);
  }

  rings() {
    return this.wait(() => this.s.rings.map((r) => ({ id: r.id, title: r.title, members: [...r.members], mine: r.mine, height: r.height })));
  }

  // ---------------------------------------------------------------- planning

  private spendableCoins(only?: Outpoint[]): Coin[] {
    if (only?.length) {
      return only.map((o) => {
        const c = this.s.coins.find((x) => x.outpoint === o) ?? fail('not-found', `Coin ${shortId(o)} is gone: it was spent.`);
        if (c.kind !== 'plain') fail('invalid', `Coin ${shortId(o)} holds inscriptions or runes: it is not spent to pay fees.`);
        return c;
      });
    }
    return this.s.coins
      .filter((c) => c.kind === 'plain' && !c.frozen && (c.height !== null || this.settling(c)))
      .sort((a, b) => b.value - a.value);
  }

  /** Coins to cover `need` plus the fee of a transaction with `outputs` outputs (change included). */
  private select(need: number, rate: FeeRate, outputs: number, pool: Coin[], extraVbytes = 0) {
    const picked: Coin[] = [];
    let total = 0;
    for (const c of pool) {
      picked.push(c);
      total += c.value;
      const fee = Math.ceil(vsizeOf(picked.length, outputs + 1, extraVbytes) * rate);
      if (total >= need + fee) break;
    }
    const fullFee = Math.ceil(vsizeOf(picked.length, outputs + 1, extraVbytes) * rate);
    if (total < need + fullFee) {
      const balance = pool.reduce((n, c) => n + c.value, 0);
      fail('insufficient-funds', `This needs ${formatAmount(need + fullFee)}; the wallet has ${formatAmount(balance)} to spend.`, need + fullFee - balance);
    }
    // Change under the dust limit goes to the miners instead
    let change = total - need - fullFee;
    let fee = fullFee;
    if (change < DUST) {
      fee = total - need;
      change = 0;
    }
    return { picked, change, fee, vsize: vsizeOf(picked.length, change ? outputs + 1 : outputs, extraVbytes) };
  }

  /**
   * A commit and a reveal, as ni-core plans them: the reveal spends the parents (back to their holders, same value)
   * and the commit output, and makes the postage outputs. A tip is an output of the commit.
   */
  private inscriptionTxs(o: {
    rate: FeeRate;
    envelopes: { contentType: string; bytes: number }[];
    parents: { outpoint: Outpoint; value: number; address: string }[];
    postage: { address: string; value: number }[];
    /** a tip, on the commit after its change, as ni-core lays it out */
    tip: number;
    pool: Coin[];
  }): { commit: PlanTx; reveal: PlanTx; picked: Coin[]; change: number } {
    const w = this.needWallet();
    const commitTxid = this.s.ids.txid();
    const commitAddr = this.s.ids.address(this.s.network);
    const witness = o.envelopes.reduce((n, e) => n + e.bytes + e.contentType.length + 14, 64 + 33 + 40);
    const revealOutputs = o.parents.length + o.postage.length;
    const revealVsize = Math.ceil(10.5 + 57.5 * o.parents.length + 41 + witness / 4 + 43 * revealOutputs);
    const revealFee = Math.ceil(revealVsize * o.rate);
    const newPostage = o.postage.reduce((n, p) => n + p.value, 0);
    const commitValue = newPostage + revealFee;
    const sel = this.select(commitValue + o.tip, o.rate, o.tip ? 2 : 1, o.pool);
    const commit: PlanTx = {
      role: 'commit', txid: commitTxid, vsize: sel.vsize, fee: sel.fee,
      inputs: sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const })),
      outputs: [
        { address: commitAddr, value: commitValue, kind: 'commit' as const },
        ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : []),
        ...(o.tip ? [{ address: this.s.tipAddress, value: o.tip, kind: 'tip' as const }] : []),
      ],
    };
    const reveal: PlanTx = {
      role: 'reveal', vsize: revealVsize, fee: revealFee,
      inputs: [
        ...o.parents.map((p) => ({ outpoint: p.outpoint, value: p.value, address: p.address, kind: 'parent' as const })),
        { outpoint: `${commitTxid}:0`, value: commitValue, address: commitAddr, kind: 'commit' as const },
      ],
      outputs: [
        ...o.parents.map((p) => ({ address: p.address, value: p.value, kind: 'postage' as const })),
        ...o.postage.map((p) => ({ address: p.address, value: p.value, kind: 'postage' as const })),
      ],
    };
    return { commit, reveal, picked: sel.picked, change: sel.change };
  }

  /**
   * The tip a plan made now carries: the review's for this plan, else the setting's; none where no tips are offered,
   * and never on an agent's plan.
   */
  private tip(agentId: AgentId | null = null): number {
    return this.tips && !agentId ? this.planTip ?? this.settingsState.tip : 0;
  }

  private store(plan: Omit<Plan, 'id' | 'network' | 'expiresAt' | 'fees'>, apply: StoredPlan['apply'], agentId: AgentId | null = null): Plan {
    const network = plan.txs.reduce((n, t) => n + t.fee, 0);
    const postage = plan.txs.flatMap((t) => t.outputs).filter((o) => o.kind === 'postage').reduce((n, o) => n + o.value, 0) -
      plan.txs.flatMap((t) => t.inputs).filter((i) => i.kind === 'parent').reduce((n, i) => n + i.value, 0);
    const payments = plan.txs.flatMap((t, tx) => t.outputs.flatMap((o, vout) => (o.kind === 'tip' ? [{ kind: 'tip' as const, address: o.address, amount: o.value, tx, vout }] : [])));
    const tip = payments.reduce((n, x) => n + x.amount, 0);
    const payment = plan.txs.flatMap((t) => t.outputs).filter((o) => o.kind === 'payment').reduce((n, o) => n + o.value, 0);
    const full: Plan = {
      ...plan, txs: plan.txs.map((t) => (t.txid ? t : { ...t, txid: this.s.ids.txid() })), id: `plan_${this.planSeq++}`, network: this.s.network,
      fees: { network, postage, tip, total: network + postage + tip + payment },
      ...(payments.length ? { payments } : {}),
      expiresAt: iso(this.now + PLAN_TTL_MS),
      ...(this.s.account ? { account: this.s.account } : {}),
    };
    const spends = full.txs.flatMap((t) => t.inputs.map((i) => i.outpoint))
      .filter((o) => this.s.coins.some((c) => c.outpoint === o));
    this.plans.set(full.id, { plan: full, apply, spends, agentId });
    return full;
  }

  private parentCoin(id: InscriptionId) {
    const c = this.s.coins.find((x) => x.inscriptions.includes(id)) ?? fail('not-found', `This wallet doesn't hold ${shortId(id)}.`);
    return { outpoint: c.outpoint, value: c.value, address: c.address };
  }

  planNameClaim(req: { name: string; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      return this.planClaim(req.name, req.feeRate);
    }, 250);
  }

  private planClaim(input: string, feeRate?: FeeRate, agentId: AgentId | null = null): Plan {
    const name = cleanName(input) ?? fail('invalid', `"${input}" can't be a name.`);
    if (this.s.names.some((n) => n.name === name) || this.s.others.has(name)) fail('conflict', `${name} is already claimed.`);
    const rate = this.feeRate(feeRate);
    // the name alone, in plain text
    const contentType = 'text/plain;charset=utf-8';
    const t = this.inscriptionTxs({ rate, envelopes: [{ contentType, bytes: name.length }], parents: [],
      postage: [{ address: this.holder(), value: this.settingsState.fees.postage }], tip: this.tip(agentId), pool: this.spendableCoins() });
    return this.store({
      kind: 'name.claim',
      summary: [`Claim ${name}`, 'The name alone, inscribed as plain text: the first inscription of a name holds it.',
        'Yours for good once it is in a block. No renewals.'],
      feeRate: rate, inscriptions: [{ index: 0, contentType, bytes: name.length, op: 'name' }],
      reused: [], txs: [t.commit, t.reveal], blocks: 1,
    }, (m) => this.startClaim(m, [name], t), agentId);
  }

  planNamesClaim(req: { names: string[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const wanted = [...new Set(req.names.map((input) => cleanName(input) ?? fail('invalid', `"${input}" can't be a name.`)))];
      const isTaken = (name: string) => this.s.names.some((n) => n.name === name) || this.s.others.has(name);
      const taken = wanted.filter(isTaken);
      const free = wanted.filter((name) => !isTaken(name));
      if (!free.length) fail(taken.length ? 'conflict' : 'invalid', taken.length ? `${taken[0]} is already claimed.` : 'Add a name to claim.');
      if (free.length === 1 && !taken.length) return this.planClaim(free[0]!, req.feeRate);
      const rate = this.feeRate(req.feeRate);
      const contentType = 'text/plain;charset=utf-8';
      const postage = this.settingsState.fees.postage;
      const t = this.inscriptionTxs({ rate, envelopes: free.map((name) => ({ contentType, bytes: name.length })), parents: [],
        postage: free.map(() => ({ address: this.holder(), value: postage })), tip: this.tip(), pool: this.spendableCoins() });
      return this.store({
        kind: 'name.claim',
        summary: [`Claim ${plural(free.length, 'name')}`, `${free.join(', ')}: each alone, in plain text, in an output of its own.`,
          ...(taken.length ? [`Left out, already claimed: ${taken.join(', ')}.`] : []),
          'Yours for good once they are in a block. No renewals.'],
        feeRate: rate, inscriptions: free.map((name, index) => ({ index, contentType, bytes: name.length, op: 'name' })),
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => this.startClaim(m, free, t));
    }, 250);
  }

  planNameSet(req: { name: string; site: InscriptionId | null; records: Record<string, string>; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const n = this.s.names.find((x) => x.name === req.name) ?? fail('not-found', `${req.name} is not yours.`);
      if (n.state === 'claiming') fail('invalid', `${n.name} is still being claimed: set it once it is registered.`);
      const rate = this.feeRate(req.feeRate);
      const records = Object.fromEntries(Object.entries(req.records).filter(([, v]) => v.trim()));
      const body = JSON.stringify({ p: 'ni', op: 'set', ...(req.site ? { site: req.site } : {}), records });
      const t = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'application/json', bytes: body.length }],
        parents: [this.parentCoin(n.registrationId)], postage: [{ address: this.holder(), value: this.settingsState.fees.postage }],
        tip: this.tip(), pool: this.spendableCoins() });
      const siteTitle = req.site ? this.s.sites.find((x) => x.root === req.site)?.title ?? shortId(req.site) : null;
      const keys = Object.keys(records);
      return this.store({
        kind: 'name.set',
        summary: [`Update ${n.name}`, siteTitle ? `Point ${n.name} at ${siteTitle}.` : `${n.name} points at no site.`,
          keys.length ? `Records: ${keys.join(', ')}. They replace the current ones.` : 'No records: the current ones are cleared.'],
        feeRate: rate,
        inscriptions: [{ index: 0, contentType: 'application/json', bytes: body.length, parent: n.registrationId, op: 'set' }],
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => this.startFlow(m, t, () => {
        n.site = req.site;
        n.records = records;
        n.updatedAt = iso(this.now);
        for (const site of this.s.sites) if (site.name === n.name && site.root !== req.site) site.name = null;
        const site = this.s.sites.find((x) => x.root === req.site);
        if (site) site.name = n.name;
        this.event(n.name, 'set', `Records: ${keys.join(', ') || 'none'}${siteTitle ? `; site ${siteTitle}` : ''}`);
      }));
    }, 250);
  }

  planNameTransfer(req: { name: string; to: string; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const n = this.s.names.find((x) => x.name === req.name) ?? fail('not-found', `${req.name} is not yours.`);
      if (!isAddress(req.to, this.s.network)) fail('invalid', `That is not a ${this.s.network} address.`);
      if (n.state === 'claiming') fail('invalid', `${n.name} is still being claimed.`);
      const rate = this.feeRate(req.feeRate);
      const parent = this.parentCoin(n.registrationId);
      const coin = this.s.coins.find((c) => c.outpoint === parent.outpoint)!;
      const sel = this.select(0, rate, 1, this.spendableCoins(), 57.5);
      const w = this.needWallet();
      const tx: PlanTx = {
        role: 'send', vsize: sel.vsize, fee: sel.fee,
        inputs: [{ ...parent, kind: 'parent' }, ...sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const }))],
        outputs: [{ address: req.to, value: parent.value, kind: 'postage' }, ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : [])],
      };
      const also = coin.inscriptions.filter((i) => i !== n.registrationId).length;
      return this.store({
        kind: 'name.transfer',
        summary: [`Transfer ${n.name}`, `To ${shortId(req.to)}. Whoever holds the registration owns the name: this can't be undone.`,
          ...(also ? [`The same output holds ${plural(also, 'other inscription')}; they go too.`] : []),
          'Records stay until the new owner sets new ones.'],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => {
        this.spend(sel.picked, [parent.outpoint]);
        this.addChange(sel.change);
        m.op.name = n.name;
        this.launch(m, () => {
          this.s.names = this.s.names.filter((x) => x.name !== n.name);
          this.s.others.set(n.name, { owner: req.to, site: n.site, registrationId: n.registrationId, height: n.revealHeight ?? this.s.height });
          this.s.inscriptions = this.s.inscriptions.filter((i) => i.outpoint !== parent.outpoint);
        });
      });
    }, 250);
  }

  private publishPlan(site: MockSite, files: Record<string, Blob>, message: string, rings: InscriptionId[] | undefined,
    pointName: string | undefined, rate: FeeRate, kind: 'site.publish' | 'site.restore', restoreOf?: number,
    agentId: AgentId | null = null, more: { aliases?: Record<string, string>; credits?: string[] } = {}): Plan {
    const aliases = Object.entries(more.aliases ?? {});
    const w = this.needWallet();
    const head = this.head(site);
    const reused: { path: string; id: InscriptionId }[] = [];
    const fresh: { path: string; blob: Blob }[] = [];
    const known = new Map<string, InscriptionId>();
    for (const v of site.versions) for (const [p, id] of Object.entries(v.tree)) known.set(`${p}\u0000${hash(this.s.contents.get(id)!.body)}`, id);
    // a remix reuses the files it started from that didn't change
    for (const [p, id] of Object.entries(site.base ?? {})) {
      const b = this.s.contents.get(id);
      if (b && !known.has(`${p}\u0000${hash(b.body)}`)) known.set(`${p}\u0000${hash(b.body)}`, id);
    }
    for (const [path, b] of Object.entries(files)) {
      const id = known.get(`${path}\u0000${hash(b.body)}`);
      if (id) reused.push({ path, id });
      else fresh.push({ path, blob: b });
    }
    const commitBody = JSON.stringify({ p: 'ni', op: 'commit', tree: Object.fromEntries(Object.keys(files).map((p, i) => [p, `i${i + 1}`])), parent: head?.commitId, message, rings });
    const pool = this.spendableCoins();
    const txs: PlanTx[] = [];
    const inscriptions: PlanInscription[] = [];
    let rootParent: { outpoint: Outpoint; value: number; address: string };
    const postage = this.settingsState.fees.postage;
    let rootId = site.root;
    let rootFlow: ReturnType<MockBackend['inscriptionTxs']> | null = null;
    if (!site.root) {
      rootFlow = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'text/html;charset=utf-8', bytes: 25_481 }], parents: [],
        postage: [{ address: this.holder(), value: postage }], tip: this.tip(agentId), pool });
      txs.push(rootFlow.commit, rootFlow.reveal);
      inscriptions.push({ index: 0, path: undefined, contentType: 'text/html;charset=utf-8', bytes: 25_481 });
      const revealTxid = this.s.ids.txid();
      rootId = `${revealTxid}i0`;
      rootParent = { outpoint: `${revealTxid}:0`, value: postage, address: this.holder() };
    } else {
      rootParent = this.parentCoin(site.root);
    }
    // Change of an earlier transaction in the same plan funds the next one, as ni-core chains them
    const virtual: Coin[] = [];
    const changeCoin = (value: number): Coin[] => {
      if (!value) return [];
      const c: Coin = { outpoint: `${this.s.ids.txid()}:1`, value, address: w.change, height: this.s.height, kind: 'plain', inscriptions: [], runes: [], frozen: false, label: null };
      virtual.push(c);
      return [c];
    };
    const restPool = rootFlow ? [...pool.filter((c) => !rootFlow!.picked.includes(c)), ...changeCoin(rootFlow.change)] : pool;
    const envelopes = [{ contentType: 'application/json', bytes: commitBody.length }, ...fresh.map((f) => ({ contentType: f.blob.contentType, bytes: f.blob.body.length }))];
    const flow = this.inscriptionTxs({ rate, envelopes, parents: [rootParent], postage: [{ address: this.holder(), value: postage }],
      tip: rootFlow ? 0 : this.tip(agentId), pool: restPool });
    txs.push(flow.commit, flow.reveal);
    inscriptions.push({ index: 0, contentType: 'application/json', bytes: commitBody.length, parent: rootId!, op: 'commit' },
      ...fresh.map((f, i) => ({ index: i + 1, path: f.path, contentType: f.blob.contentType, bytes: f.blob.body.length })));
    const number = site.versions.length + 1;
    const summary = kind === 'site.restore'
      ? [`Restore version ${restoreOf} of ${site.title}`, `As version ${number}: its ${plural(Object.keys(files).length, 'file')} are already on-chain, so only the version itself is inscribed.`]
      : [site.root ? `Publish version ${number} of ${site.title}` : `Publish ${site.title}`,
        site.root ? `${plural(fresh.length, 'new file')} to inscribe, ${plural(reused.length, 'file')} reused from earlier versions.`
          : reused.length
            ? `Its home (the page that always shows the newest version) and version 1: ${plural(fresh.length, 'new file')} to inscribe, ${plural(reused.length, 'file')} reused from ${site.source.kind === 'remix' ? site.source.from : 'inscriptions already on Litecoin'}.`
            : `Its home (the page that always shows the newest version) and version 1 with ${plural(fresh.length, 'file')}.`,
        ...(message ? [`Message: “${message}”`] : []),
        ...(rings?.length ? [`Webrings: ${rings.map((r) => this.s.rings.find((x) => x.id === r)?.title ?? shortId(r)).join(', ')}.`] : []),
        // a version that joins or leaves rings, as ni-core's joins and leaves lines say (the site's other rings stay)
        ...(site.root && rings ? ringMoves(site.rings, rings, (r) => this.s.rings.find((x) => x.id === r)?.title ?? shortId(r)) : []),
        ...(aliases.length
          ? [`  aliases   ${aliases.length} path${aliases.length > 1 ? 's' : ''} naming another path's file, nothing more inscribed: ${aliases.slice(0, 5).map(([a, p]) => `${a} = ${p}`).join(', ')}${aliases.length > 5 ? ', …' : ''}`]
          : []),
        ...(pointName ? [`Then point ${pointName} at it.`] : []),
        ...(more.credits?.length ? [`  root says ${more.credits.join(', ')} too, for good (Dublin Core, /r/metadata/<root>)`] : [])];
    let setFlow: ReturnType<MockBackend['inscriptionTxs']> | null = null;
    const pointed = pointName ? this.s.names.find((n) => n.name === pointName) : null;
    if (pointed) {
      const body = JSON.stringify({ p: 'ni', op: 'set', site: rootId, records: pointed.records });
      const pool2 = [...restPool.filter((c) => !flow.picked.includes(c)), ...changeCoin(flow.change)];
      setFlow = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'application/json', bytes: body.length }],
        parents: [this.parentCoin(pointed.registrationId)], postage: [{ address: this.holder(), value: postage }], tip: 0, pool: pool2 });
      txs.push(setFlow.commit, setFlow.reveal);
      inscriptions.push({ index: 0, contentType: 'application/json', bytes: body.length, parent: pointed.registrationId, op: 'set' });
    }
    return this.store({ kind, summary, feeRate: rate, inscriptions, reused, txs, blocks: 1 }, (m) => {
      m.op.site = site.id;
      const picked = [...(rootFlow?.picked ?? []), ...flow.picked, ...(setFlow?.picked ?? [])];
      this.spend(picked, []);
      const used = new Set(picked.map((c) => c.outpoint));
      for (const c of virtual) if (!used.has(c.outpoint)) this.addChange(c.value);
      if (!setFlow) this.addChange(flow.change);
      else this.addChange(setFlow.change);
      const commitTx = this.s.ids.txid();
      const tree: Record<string, InscriptionId> = {};
      for (const r of reused) tree[r.path] = r.id;
      fresh.forEach((f, i) => {
        const id = `${commitTx}i${i + 1}`;
        tree[f.path] = id;
        this.s.contents.set(id, f.blob);
      });
      // an alias takes its file's inscription: the same id at two paths
      for (const [alias, path] of aliases) if (tree[path]) tree[alias] = tree[path];
      const prev = head?.tree ?? {};
      const d = diffTrees(prev, tree);
      const v: SiteVersion = {
        number, commitId: `${commitTx}i0`, height: null, message: message || null, rings: rings ?? site.rings, tree: sortTree(tree),
        parent: head?.commitId ?? null, at: iso(this.now), changes: { added: d.added.length, changed: d.changed.length, removed: d.removed.length },
      };
      site.versions.push(v);
      if (!site.root) site.root = rootId;
      site.rings = rings ?? site.rings;
      site.draft = sortTree({ ...files });
      site.updatedAt = iso(this.now);
      if (pointed) {
        pointed.site = rootId;
        site.name = pointed.name;
      }
      this.emit({ type: 'sites' });
      this.launch(m, () => {
        v.height = this.s.height;
        // a new site's root: the wallet holds it, and its next version is its child
        if (rootFlow && rootId && !this.s.coins.some((c) => c.inscriptions.includes(rootId!))) {
          this.s.coins.unshift({ outpoint: rootParent.outpoint, value: postage, address: this.holder(), height: this.s.height, kind: 'inscribed', inscriptions: [rootId], runes: [], frozen: false, label: null });
          this.s.inscriptions.unshift({ id: rootId, number: this.s.nextNumber++, contentType: 'text/html;charset=utf-8', bytes: 25_481, outpoint: rootParent.outpoint, value: postage, height: this.s.height, parent: null, role: 'site', label: site.title, createdAt: iso(this.now) });
        }
        const out = `${commitTx}:1`;
        this.s.coins.unshift({ outpoint: out, value: postage, address: this.holder(), height: this.s.height, kind: 'inscribed', inscriptions: [v.commitId, ...fresh.map((_, i) => `${commitTx}i${i + 1}`)], runes: [], frozen: false, label: null });
        this.s.inscriptions.unshift(
          { id: v.commitId, number: this.s.nextNumber++, contentType: 'application/json', bytes: commitBody.length, outpoint: out, value: postage, height: this.s.height, parent: site.root, role: 'version', label: `${site.title} v${number}`, createdAt: iso(this.now) },
          ...fresh.map((f, i) => ({ id: `${commitTx}i${i + 1}`, number: this.s.nextNumber++, contentType: f.blob.contentType, bytes: f.blob.body.length, outpoint: out, value: 0, height: this.s.height, parent: null, role: 'file' as const, label: f.path, createdAt: iso(this.now) })),
        );
        this.emit({ type: 'sites' });
      });
    }, agentId);
  }

  planPublish(req: {
    id: string; message?: string; rings?: InscriptionId[]; pointName?: string; credits?: SiteCredits; aliases?: Record<string, string>; feeRate?: FeeRate;
  }) {
    return this.wait(() => {
      this.needUnlocked();
      const site = this.siteOf(req.id);
      if (!site.draft['index.html']) fail('invalid', 'A site needs an index.html: the page it opens with.');
      // a new site's credits go in its root, for good; a root never changes, so a published site's can't be given
      // in ni-core's order: the keys sorted, as its map keeps them
      const credits = Object.entries(req.credits ?? {}).filter(([, text]) => !!text?.trim()).map(([key]) => key).sort();
      if (credits.length && site.root) fail('invalid', `Credits are written once, in a site's root, and ${site.title} is published already`);
      // aliases as ni-core checks them (plan_version_with): more paths for files of the site, nothing more inscribed
      const aliases: Record<string, string> = {};
      for (const [typed, to] of Object.entries(req.aliases ?? {})) {
        const alias = typed.trim().replace(/^\/+/, '');
        const path = to.trim().replace(/^\/+/, '');
        if (!alias) continue;
        if (normalizePath(alias) !== alias) fail('invalid', `"${alias}" can't be a site path (see PROTOCOL.md, commit)`);
        if (site.draft[alias]) fail('invalid', `${alias} is a file of the site already, so it can't also be an alias`);
        if (req.aliases?.[path] !== undefined) fail('invalid', `${alias} names ${path}, which is an alias itself: name the file's own path`);
        if (!site.draft[path]) fail('invalid', `${alias} names ${path}, which isn't a file of the site`);
        aliases[alias] = path;
      }
      const changes = this.filesOf(site).filter((f) => f.state !== 'same').length;
      const head = this.head(site);
      const aliasesChanged = Object.entries(aliases).some(([alias, path]) => !head || head.tree[alias] !== head.tree[path]);
      if (site.root && !changes && !aliasesChanged && !req.pointName && JSON.stringify(req.rings ?? site.rings) === JSON.stringify(site.rings)) {
        fail('invalid', 'Nothing has changed since the last version.');
      }
      return this.publishPlan(site, site.draft, req.message?.trim() ?? '', req.rings, req.pointName, this.feeRate(req.feeRate), 'site.publish', undefined, null, { aliases, credits });
    }, 300);
  }

  planRestore(req: { id: string; version: number; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const site = this.siteOf(req.id);
      const v = site.versions.find((x) => x.number === req.version) ?? fail('not-found', `There is no version ${req.version}.`);
      const files = Object.fromEntries(Object.entries(v.tree).map(([p, id]) => [p, this.s.contents.get(id)!]));
      return this.publishPlan(site, files, `Restore version ${v.number}`, undefined, undefined, this.feeRate(req.feeRate), 'site.restore', v.number);
    }, 300);
  }

  planRingCreate(req: { title: string; members: string[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const title = req.title.trim() || fail('invalid', 'A webring needs a title.');
      const rate = this.feeRate(req.feeRate);
      const body = JSON.stringify({ p: 'ni', op: 'ring', title, members: req.members });
      const t = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'application/json', bytes: body.length }], parents: [],
        postage: [{ address: this.holder(), value: this.settingsState.fees.postage }], tip: this.tip(), pool: this.spendableCoins() });
      return this.store({
        kind: 'ring.create', summary: [`Create the webring ${title}`, `${plural(req.members.length, 'member')}: ${req.members.join(', ') || 'none yet'}.`],
        feeRate: rate, inscriptions: [{ index: 0, contentType: 'application/json', bytes: body.length, op: 'ring' }],
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => this.startFlow(m, t, () => {
        // the ring is an inscription this wallet holds: its keeper's updates are its children
        const tx = this.s.ids.txid();
        const id = `${tx}i0`;
        const number = this.s.nextNumber++;
        const value = this.settingsState.fees.postage;
        this.s.inscriptions.unshift({ id, number, contentType: 'application/json', bytes: body.length, outpoint: `${tx}:0`, value, height: this.s.height, parent: null, role: 'ring', label: `${title} (webring)`, createdAt: iso(this.now) });
        this.s.coins.unshift({ outpoint: `${tx}:0`, value, address: this.holder(), height: this.s.height, kind: 'inscribed', inscriptions: [id], runes: [], frozen: false, label: null });
        this.s.rings.unshift({ id, title, members: req.members, mine: true, height: this.s.height, owner: this.holder(), neighborhood: false, number });
      }));
    }, 250);
  }

  planRingUpdate(req: { ring: InscriptionId; title: string; members: string[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const ring = this.s.rings.find((r) => r.id === req.ring && r.mine) ?? fail('not-found', 'That webring is not yours.');
      const rate = this.feeRate(req.feeRate);
      const body = JSON.stringify({ p: 'ni', op: 'ring', title: req.title, members: req.members });
      const t = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'application/json', bytes: body.length }],
        parents: [this.parentCoin(ring.id)], postage: [{ address: this.holder(), value: this.settingsState.fees.postage }],
        tip: this.tip(), pool: this.spendableCoins() });
      return this.store({
        kind: 'ring.update', summary: [`Update the webring ${ring.title}`, `${plural(req.members.length, 'member')}: ${req.members.join(', ') || 'none'}.`],
        feeRate: rate, inscriptions: [{ index: 0, contentType: 'application/json', bytes: body.length, parent: ring.id, op: 'ring' }],
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => this.startFlow(m, t, () => {
        ring.title = req.title;
        ring.members = req.members;
      }));
    }, 250);
  }

  planInscribe(req: InscribeRequest) {
    return this.wait(() => {
      this.needUnlocked();
      if (!req.files.length) fail('invalid', 'Add a file to inscribe.');
      const rate = this.feeRate(req.feeRate);
      const destination = req.destination?.trim() || this.holder();
      if (!isAddress(destination, this.s.network)) fail('invalid', `The destination is not a ${this.s.network} address.`);
      const postageEach = req.postage ?? this.settingsState.fees.postage;
      if (postageEach < DUST) fail('invalid', `Postage under ${DUST.toLocaleString('en-US')} litoshis is dust on Litecoin: nodes won't relay it.`);
      const pointer = req.pointer ?? 0;
      const last = pointer + (req.layout === 'together' ? req.files.length - 1 : 0);
      if (!Number.isSafeInteger(pointer) || pointer < 0 || last >= postageEach) {
        fail('invalid', `The pointer must leave every inscription inside its output: 0 to ${(postageEach - (req.layout === 'together' ? req.files.length : 1)).toLocaleString('en-US')}.`);
      }
      // metadata is CBOR: a little smaller than its JSON
      const meta = req.metadata === undefined ? 0 : Math.ceil(JSON.stringify(req.metadata).length * 0.9);
      const compression = req.compression ?? 'auto';
      const sizes = req.files.map((f) => {
        const raw = base64Bytes(f.base64);
        const squeeze = compression !== 'none' && isTextType(f.contentType) && Math.ceil(raw * 0.42) < raw;
        return {
          name: f.name, contentType: f.contentType, raw, bytes: squeeze ? Math.ceil(raw * 0.42) : raw,
          encoding: squeeze ? (compression === 'gzip' ? 'gzip' as const : 'br' as const) : null,
        };
      });
      const together = req.layout === 'together';
      const parents = (req.parents ?? []).map((p) => this.parentCoin(p));
      const t = this.inscriptionTxs({ rate, envelopes: sizes.map((x) => ({ contentType: x.contentType, bytes: x.bytes + meta })), parents,
        postage: together ? [{ address: destination, value: postageEach }] : sizes.map(() => ({ address: destination, value: postageEach })),
        tip: this.tip(), pool: this.spendableCoins(req.coins) });
      const total = sizes.reduce((n, s) => n + s.bytes + meta, 0);
      return this.store({
        kind: 'inscribe',
        summary: [sizes.length === 1 ? `Inscribe ${sizes[0]!.name}` : `Inscribe ${plural(sizes.length, 'file')}`,
          `${plural(sizes.length, 'inscription')}, ${total.toLocaleString('en-US')} bytes, ${together ? 'in one output' : sizes.length === 1 ? 'in its own output' : 'each in its own output'}.`,
          ...(!this.ours(destination) ? [`To ${shortId(destination)}, not this wallet.`] : []),
          ...(parents.length ? [`As children of ${(req.parents ?? []).map(shortId).join(', ')}.`] : [])],
        feeRate: rate,
        inscriptions: sizes.map((s, i) => {
          const at = pointer + (together ? i : 0);
          return {
            index: i, path: s.name, contentType: s.contentType, bytes: s.bytes, rawBytes: s.raw,
            ...(s.encoding ? { encoding: s.encoding } : {}), ...(meta ? { metadataBytes: meta } : {}), ...(at ? { pointer: at } : {}),
            ...(req.parents?.[0] ? { parent: req.parents[0] } : {}),
          };
        }),
        reused: [], txs: [t.commit, t.reveal], blocks: 1, ...(req.coins?.length ? { pickedByHand: true } : {}),
      }, (m) => this.startFlow(m, t, () => {
        if (!this.ours(destination)) return;
        const tx = this.s.ids.txid();
        sizes.forEach((s, i) => {
          const out = `${tx}:${together ? 0 : i}`;
          const id = `${tx}i${i}`;
          this.s.inscriptions.unshift({ id, number: this.s.nextNumber++, contentType: s.contentType, bytes: s.bytes, outpoint: out, value: together && i > 0 ? 0 : postageEach, height: this.s.height, parent: req.parents?.[0] ?? null, role: 'other', label: s.name, createdAt: iso(this.now) });
          if (!together || i === 0) this.s.coins.unshift({ outpoint: out, value: postageEach, address: destination, height: this.s.height, kind: 'inscribed', inscriptions: [id], runes: [], frozen: false, label: null });
        });
      }));
    }, 300);
  }

  planSend(req: { to: string; amount: number | 'all'; feeRate?: FeeRate; coins?: Outpoint[] }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      if (!isAddress(req.to, this.s.network)) fail('invalid', `That is not a ${this.s.network} address.`);
      const rate = this.feeRate(req.feeRate);
      const pool = this.spendableCoins(req.coins);
      let tx: PlanTx;
      let picked: Coin[];
      let change = 0;
      if (req.amount === 'all') {
        picked = pool;
        const total = pool.reduce((n, c) => n + c.value, 0);
        const vsize = vsizeOf(pool.length, 1);
        const fee = Math.ceil(vsize * rate);
        if (total - fee < DUST) fail('insufficient-funds', 'There is not enough to send after the fee.', DUST + fee - total);
        tx = { role: 'send', vsize, fee, inputs: pool.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const })), outputs: [{ address: req.to, value: total - fee, kind: 'payment' }] };
      } else {
        if (req.amount < DUST) fail('invalid', `Payments under ${DUST.toLocaleString('en-US')} litoshis are dust on Litecoin.`);
        const sel = this.select(req.amount, rate, 1, pool);
        picked = sel.picked;
        change = sel.change;
        tx = { role: 'send', vsize: sel.vsize, fee: sel.fee, inputs: sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const })),
          outputs: [{ address: req.to, value: req.amount, kind: 'payment' }, ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : [])] };
      }
      const amount = tx.outputs[0]!.value;
      return this.store({
        kind: 'send', summary: [`Send ${formatLtcShort(amount)} LTC`, `To ${shortId(req.to)}.`, ...(req.amount === 'all' ? ['Everything spendable: the fee comes out of the amount.'] : [])],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1, ...(req.coins?.length ? { pickedByHand: true } : {}),
      }, (m) => {
        this.spend(picked, []);
        this.addChange(change);
        this.launch(m);
      });
    }, 250);
  }

  planInscriptionSend(req: { id: InscriptionId; to: string; withOthers?: boolean; feeRate?: FeeRate; coins?: Outpoint[] }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const id = req.id.trim();
      if (!isInscriptionId(id)) fail('invalid', `"${req.id}" is not an inscription id (<txid>i<index>).`);
      const to = req.to.trim();
      if (!isAddress(to, this.s.network)) fail('invalid', `That is not a ${this.s.network} address.`);
      const coin = this.s.coins.find((c) => c.inscriptions.includes(id)) ?? fail('not-found', `This wallet doesn't hold ${shortId(id)}.`);
      if (coin.boxed) fail('invalid', `${shortId(id)} waits in its sale box on the Market, after a purchase that didn't go through: take it home first.`);
      if (coin.held) fail('invalid', `${shortId(id)} is held for a purchase this wallet signed.`);
      const others = coin.inscriptions.filter((i) => i !== id);
      const runes = coin.runes.map((r) => `${r.amount} ${r.name}`);
      if ((others.length || runes.length) && !req.withOthers) {
        const parts = [...(others.length ? [`${plural(others.length, 'more inscription')} (${others.map(shortId).join(', ')})`] : []),
          ...(runes.length ? [`runes (${runes.join(', ')})`] : [])];
        fail('invalid', `Its output carries ${parts.join(' and ')} too: sending it sends them all. Nothing was planned: say you mean to send them together.`);
      }
      const name = this.s.names.find((n) => n.registrationId === id);
      if (name?.state === 'claiming') fail('invalid', `${name.name} is still being claimed.`);
      const rate = this.feeRate(req.feeRate);
      const parent = { outpoint: coin.outpoint, value: coin.value, address: coin.address };
      const sel = this.select(0, rate, 1, this.spendableCoins(req.coins), 57.5);
      const tx: PlanTx = {
        role: 'send', vsize: sel.vsize, fee: sel.fee,
        inputs: [{ ...parent, kind: 'parent' }, ...sel.picked.map((c) => ({ outpoint: c.outpoint, value: c.value, address: c.address, kind: 'coin' as const }))],
        outputs: [{ address: to, value: parent.value, kind: 'postage' }, ...(sel.change ? [{ address: w.change, value: sel.change, kind: 'change' as const }] : [])],
      };
      const what = name ? name.name : `the inscription ${id}`;
      return this.store({
        kind: name ? 'name.transfer' : 'transfer',
        summary: [`Send ${what} to ${to}`,
          `  moves     its whole output (${parent.value.toLocaleString('en-US')} litoshis), ${parent.outpoint}`,
          ...(others.length ? [`  also      ${plural(others.length, 'more inscription')} on the same output: ${others.join(', ')}`] : []),
          ...(runes.length ? [`  runes     ${runes.join(', ')}, on the same output: they go to ${to} too`] : []),
          `  after     it belongs to ${to} once it is in a block; this can't be undone`],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1, ...(req.coins?.length ? { pickedByHand: true } : {}),
      }, (m) => {
        this.spend(sel.picked, [parent.outpoint]);
        this.addChange(sel.change);
        if (name) m.op.name = name.name;
        this.launch(m, () => {
          if (name) {
            this.s.names = this.s.names.filter((x) => x.name !== name.name);
            this.s.others.set(name.name, { owner: to, site: name.site, registrationId: name.registrationId, height: name.revealHeight ?? this.s.height });
          }
          this.s.inscriptions = this.s.inscriptions.filter((i) => i.outpoint !== parent.outpoint);
        });
      });
    }, 250);
  }

  planSplit(req: { coin?: Outpoint; into?: number; amounts?: number[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const amounts = req.amounts?.length ? req.amounts : null;
      if ((req.into === undefined) === (amounts === null)) fail('invalid', 'Split it into a number of equal coins, or into amounts: one of the two.');
      const coin = req.coin ? this.spendableCoins([req.coin])[0]! : this.spendableCoins()[0] ?? fail('insufficient-funds', 'There is no spendable coin to split.');
      if (coin.frozen) fail('invalid', `Coin ${shortId(coin.outpoint)} is frozen: thaw it first.`);
      const rate = this.feeRate(req.feeRate);
      let outputs: { address: string; value: number; kind: 'change' }[];
      let fee: number;
      if (amounts) {
        if (amounts.length > 100) fail('invalid', 'A coin splits into 100 coins at most.');
        if (amounts.some((a) => !Number.isInteger(a) || a < DUST)) fail('invalid', `Each new coin is at least ${DUST.toLocaleString('en-US')} litoshis.`);
        const sum = amounts.reduce((n, a) => n + a, 0);
        fee = Math.ceil(vsizeOf(1, amounts.length + 1) * rate);
        let change = coin.value - sum - fee;
        if (change < 0) fail('insufficient-funds', `This needs ${formatAmount(sum + fee)}; the coin holds ${formatAmount(coin.value)}.`, -change);
        if (change < DUST) {
          fee += change;
          change = 0;
        }
        outputs = [...amounts.map((value) => ({ address: w.receive, value, kind: 'change' as const })), ...(change ? [{ address: w.change, value: change, kind: 'change' as const }] : [])];
      } else {
        const n = req.into!;
        if (!Number.isInteger(n) || n < 2 || n > 100) fail('invalid', 'Split it into 2 to 100 coins.');
        fee = Math.ceil(vsizeOf(1, n) * rate);
        const each = Math.floor((coin.value - fee) / n);
        if (each < DUST) fail('invalid', `${formatAmount(coin.value)} is too small to split into ${n}.`);
        fee = coin.value - each * n;
        outputs = Array.from({ length: n }, () => ({ address: w.receive, value: each, kind: 'change' as const }));
      }
      const tx: PlanTx = {
        role: 'send', vsize: vsizeOf(1, outputs.length), fee,
        inputs: [{ outpoint: coin.outpoint, value: coin.value, address: coin.address, kind: 'coin' }],
        outputs,
      };
      const made = amounts ? amounts.length : outputs.length;
      return this.store({
        kind: 'split',
        summary: [`Split a coin of ${formatLtcShort(coin.value)} LTC into ${plural(made, 'coin')}`,
          `  coin      ${coin.outpoint}`,
          `  into      ${amounts ? amounts.map((a) => formatLtcShort(a)).join(', ') + ' LTC' : `${made} × ${formatLtcShort(outputs[0]!.value)} LTC`}, at ${w.receive}`,
          '  total     only the fee leaves the wallet'],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => {
        this.spend([coin], []);
        const txid = this.s.ids.txid();
        outputs.forEach((o, vout) => this.s.coins.unshift({ outpoint: `${txid}:${vout}`, value: o.value, address: o.address, height: null, kind: 'plain', inscriptions: [], runes: [], frozen: false, label: null }));
        this.launch(m);
      });
    }, 250);
  }

  planSignMessage(req: { message: string; address?: string }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      if (!req.message) fail('invalid', 'There is no message to sign.');
      if (enc.encode(req.message).length > 10_000) fail('invalid', 'A message to sign is at most 10,000 bytes.');
      const address = req.address?.trim() || this.holder();
      if (address !== w.receive && address !== this.holder()) fail('invalid', `${shortId(address)} is not an address of this wallet.`);
      // control and direction characters as spaces, so the review shows the words as they will be signed
      // oxlint-disable-next-line no-control-regex
      const shown = req.message.split('\n').map((l) => l.replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, ' '));
      const plan = this.store({
        kind: 'message.sign',
        summary: [`Sign a message as ${address}`, ...shown.map((l, i) => `${i ? '          ' : '  message '}  ${l}`),
          '  after     whoever has the signature can show this address signed these words; nothing moves'],
        feeRate: 0, inscriptions: [], reused: [], txs: [], blocks: 0,
      }, () => {});
      this.plans.get(plan.id)!.signature = base64(enc.encode(`mock-bip322:${address}:${hash(enc.encode(req.message))}`));
      return plan;
    }, 150);
  }

  planRecover(req: { operationId: string; feeRate?: FeeRate }) {
    return this.wait(() => {
      const w = this.needUnlocked();
      const target = this.s.ops.find((o) => o.op.id === req.operationId) ?? fail('not-found', 'There is no such operation.');
      if (target.op.state !== 'stuck') fail('invalid', 'Only a stuck operation can be recovered.');
      const rate = this.feeRate(req.feeRate);
      const value = 24_380;
      const vsize = 111;
      const fee = Math.ceil(vsize * rate);
      const tx: PlanTx = { role: 'send', vsize, fee, inputs: [{ outpoint: `${target.op.txids[0]}:0`, value, address: this.s.ids.address(this.s.network), kind: 'commit' }], outputs: [{ address: w.change, value: value - fee, kind: 'change' }] };
      return this.store({
        kind: 'recover', summary: ['Recover coins', `Sweeps the stuck commit of “${operationTitle(target.op)}” back to this wallet. Its reveal will then never confirm.`],
        feeRate: rate, inscriptions: [], reused: [], txs: [tx], blocks: 1,
      }, (m) => {
        target.op.state = 'failed';
        target.op.error = 'Stopped: its coins were recovered.';
        target.op.updatedAt = iso(this.now);
        target.steps.push({ state: 'failed', at: iso(this.now), height: null, note: 'Coins recovered' });
        this.emit({ type: 'operation', operation: { ...target.op } });
        this.addChange(value - fee);
        this.launch(m);
      });
    }, 250);
  }

  /** The site a guestbook belongs to: its root, the name it goes by, and its book (made when first signed). */
  private bookOf(site: string): { root: InscriptionId; name: string | null; book: MockGuestbook } {
    const input = site.trim().toLowerCase();
    const root = isInscriptionId(input) ? (this.browsable(input) ? input : null)
      : this.allNames().find((n) => n.name === (cleanName(input) ?? input))?.site ?? null;
    if (!root || !this.browsable(root)) fail('not-found', `${site} has no site, so it has no guestbook.`);
    const name = isInscriptionId(input) ? this.allNames().find((n) => n.site === root)?.name ?? null : cleanName(input);
    let book = this.s.guestbooks.get(root!);
    if (!book) {
      book = emptyGuestbook();
      this.s.guestbooks.set(root!, book);
    }
    return { root: root!, name, book };
  }

  planSign(req: { site: string; message: string; from?: string; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const problem = signProblem(req.message);
      if (problem) fail('invalid', problem);
      const { root, name, book } = this.bookOf(req.site);
      const whose = name ?? shortId(root);
      const from = req.from ? this.s.names.find((n) => n.name === req.from) ?? fail('not-found', `${req.from} isn't one of your names.`) : null;
      if (from?.state === 'claiming') fail('invalid', `${from.name} is still being claimed: sign with it once it is registered.`);
      // a sign that wouldn't count is refused before anything is spent
      if (book.rules.signers === 'nobody') fail('denied', `${whose}'s guestbook is closed: its owner takes no entries.`);
      if (book.rules.signers === 'names' && !from) fail('denied', `${whose}'s guestbook takes entries signed with a name: sign as one of yours.`);
      if (from && book.rules.hide.includes(from.name)) fail('denied', `${whose}'s owner leaves out entries from ${from.name}.`);
      const rate = this.feeRate(req.feeRate);
      const body = JSON.stringify({ p: 'ni', op: 'sign', site: root, ...(from ? { name: from.name } : {}), message: req.message });
      const t = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'application/json', bytes: enc.encode(body).length }],
        parents: from ? [this.parentCoin(from.registrationId)] : [], postage: [{ address: this.holder(), value: this.settingsState.fees.postage }],
        tip: this.tip(), pool: this.spendableCoins() });
      return this.store({
        kind: 'guestbook.sign',
        summary: [`Sign ${whose}'s guestbook`, from ? `As ${from.name}: the entry links to your site.` : 'Anonymous: no name goes with it.',
          'Everyone can read it, for good. The site\'s owner can hide it, but nobody can erase it.'],
        feeRate: rate,
        inscriptions: [{ index: 0, contentType: 'application/json', bytes: enc.encode(body).length, op: 'sign', ...(from ? { parent: from.registrationId } : {}) }],
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => {
        m.op.name = whose;
        const id = `${m.plan?.txs.at(-1)?.txid ?? this.s.ids.txid()}i0`;
        this.startFlow(m, t, () => {
          book.entries.push({ id, from: from?.name ?? null, text: req.message, height: this.s.height, at: iso(this.now) });
          this.emit({ type: 'sites' });
        });
      });
    }, 250);
  }

  planGuestbookRules(req: { site: string; signers?: GuestbookSigners; hide?: string[]; feeRate?: FeeRate }) {
    return this.wait(() => {
      this.needUnlocked();
      const { root, name, book } = this.bookOf(req.site);
      const site = this.s.sites.find((x) => x.root === root) ?? fail('denied', `Only whoever holds ${name ?? shortId(root)} can change its guestbook.`);
      const signers = req.signers ?? book.rules.signers;
      const hide = [...new Set((req.hide ?? book.rules.hide).map((x) => x.trim()).filter(Boolean))];
      if (hide.length > GUESTBOOK_MAX) fail('invalid', `A guestbook hides at most ${GUESTBOOK_MAX.toLocaleString('en-US')} entries and names.`);
      for (const x of hide) if (!isInscriptionId(x) && !cleanName(x)) fail('invalid', `"${x}" is neither an entry nor a name.`);
      if (signers === book.rules.signers && JSON.stringify([...hide].sort()) === JSON.stringify([...book.rules.hide].sort())) {
        fail('invalid', 'Those are the rules it has now.');
      }
      const rate = this.feeRate(req.feeRate);
      const body = JSON.stringify({ p: 'ni', op: 'guestbook', ...(hide.length ? { hide } : {}), ...(signers !== 'anyone' ? { signers } : {}) });
      const t = this.inscriptionTxs({ rate, envelopes: [{ contentType: 'application/json', bytes: enc.encode(body).length }],
        parents: [this.parentCoin(root)], postage: [{ address: this.holder(), value: this.settingsState.fees.postage }],
        tip: this.tip(), pool: this.spendableCoins() });
      const words = (id: string) => {
        const e = book.entries.find((x) => x.id === id);
        return e ? `the entry “${e.text.length > 40 ? `${e.text.slice(0, 40)}…` : e.text}”` : null;
      };
      return this.store({
        kind: 'guestbook.rules',
        summary: [`Change ${name ?? site.title}'s guestbook`, ...rulesWords(book.rules, { signers, hide }, words)],
        feeRate: rate,
        inscriptions: [{ index: 0, contentType: 'application/json', bytes: enc.encode(body).length, parent: root, op: 'guestbook' }],
        reused: [], txs: [t.commit, t.reveal], blocks: 1,
      }, (m) => {
        m.op.name = name ?? site.title;
        m.op.site = site.id;
        const id = `${m.plan?.txs.at(-1)?.txid ?? this.s.ids.txid()}i0`;
        this.startFlow(m, t, () => {
          book.rules = { id, signers, hide };
          this.emit({ type: 'sites' });
        });
      });
    }, 250);
  }

  confirm({ planId, passphrase }: { planId: string; passphrase?: string }) {
    return this.wait(() => this.confirmPlan(planId, null, passphrase), 200);
  }

  /** Mainnet: a spend over Settings.confirmAbove needs the password again as it is confirmed (M8). */
  private guardRealMoney(plan: Plan, passphrase: string | undefined): void {
    if (plan.network !== 'mainnet') return;
    const above = this.settingsState.confirmAbove ?? CONFIRM_ABOVE;
    if (planTotals(plan).spend <= above) return;
    const w = this.needWallet();
    if (!w.passphrase || passphrase === w.passphrase) return;
    fail('passphrase', passphrase
      ? 'That password is not this wallet\'s.'
      : `This spends real money, over ${formatAmount(above)}: type your password to confirm it.`);
  }

  private confirmPlan(planId: string, agentId: AgentId | null, passphrase?: string): Operation {
    const w = this.needUnlocked();
    const stored = this.plans.get(planId) ?? fail('expired', 'This plan is gone: review it again.');
    if (Date.parse(stored.plan.expiresAt!) <= this.now) {
      this.plans.delete(planId);
      fail('expired', 'This plan expired: the chain moved on. Review it again.');
    }
    for (const o of stored.spends) {
      if (!this.s.coins.some((c) => c.outpoint === o)) {
        this.plans.delete(planId);
        fail('expired', 'A coin in this plan was spent since: review it again.');
      }
    }
    this.guardRealMoney(stored.plan, passphrase);
    this.plans.delete(planId);
    // a message signed: no transaction, nothing for Activity; the signature goes back to the caller alone
    if (stored.plan.kind === 'message.sign') {
      return { id: stored.plan.id, kind: 'message.sign', state: 'final', txids: [], signature: stored.signature, createdAt: iso(this.now), updatedAt: iso(this.now) };
    }
    const m: MockOp = {
      op: { id: `op_${this.opSeq++}_${this.s.ids.hex(4)}`, kind: stored.plan.kind, state: 'signed', txids: [], money: moneyOf(stored.plan), createdAt: iso(this.now), updatedAt: iso(this.now) },
      plan: stored.plan, steps: [{ state: 'signed', at: iso(this.now), height: null, note: agentId ? 'Approved for an agent' : null }],
      agentId: agentId ?? stored.agentId, commitHeight: null, confirmHeight: null,
    };
    this.s.ops.unshift(m);
    stored.apply(m);
    // the next spend's change goes to a new address
    if (stored.plan.txs.some((t) => t.outputs.some((o) => o.kind === 'change' && o.address === w.change))) this.freshChange();
    this.emit({ type: 'operation', operation: { ...m.op } });
    this.emit({ type: 'wallet' });
    this.checkRequests();
    return { ...m.op };
  }

  discardPlan({ planId }: { planId: string }) {
    return this.wait(() => {
      this.plans.delete(planId);
    }, -100);
  }

  // ---------------------------------------------------------------- the simulation

  private spend(coins: Coin[], also: Outpoint[]): void {
    const gone = new Set([...coins.map((c) => c.outpoint), ...also]);
    this.s.coins = this.s.coins.filter((c) => !gone.has(c.outpoint));
  }

  /** Change back to the wallet, unconfirmed until the next block. */
  private addChange(value: number): void {
    if (value <= 0) return;
    const w = this.needWallet();
    this.s.coins.unshift({ outpoint: `${this.s.ids.txid()}:1`, value, address: w.change, height: null, kind: 'plain', inscriptions: [], runes: [], frozen: false, label: null });
  }

  private set(m: MockOp, state: OperationState, note: string | null = null): void {
    m.op.state = state;
    m.op.updatedAt = iso(this.now);
    m.steps.push({ state, at: iso(this.now), height: state === 'confirmed' || state === 'final' ? this.s.height : null, note });
    this.emit({ type: 'operation', operation: { ...m.op } });
  }

  /** After confirm: signed, then sent (the commits, then the reveals), then a block at a time. */
  private launch(m: MockOp, onConfirmed?: () => void): void {
    m.onConfirmed = onConfirmed;
    const txs = m.plan?.txs ?? [];
    const txids = txs.map((t) => t.txid ?? this.s.ids.txid());
    const first = txids.filter((_, i) => txs[i]!.role !== 'reveal');
    const reveals = txids.filter((_, i) => txs[i]!.role === 'reveal');
    setTimeout(() => {
      m.op.txids.push(...first);
      this.set(m, 'committed', reveals.length ? 'Commit sent' : 'Sent');
      if (reveals.length) {
        setTimeout(() => {
          m.op.txids.push(...reveals);
          // a block may have come between the two: then both are in it already, and the state stays where it is
          if (m.op.state === 'committed') this.set(m, 'revealed', 'Reveal sent');
        }, 500);
      }
    }, 600);
  }

  private startFlow(m: MockOp, t: { picked: Coin[]; change: number }, onConfirmed: () => void): void {
    this.spend(t.picked, []);
    this.addChange(t.change);
    this.launch(m, onConfirmed);
  }

  /** One name, or a batch in one reveal: the k-th is that reveal's inscription k, in its output k. */
  private startClaim(m: MockOp, names: string[], t: { picked: Coin[]; change: number }): void {
    this.spend(t.picked, []);
    this.addChange(t.change);
    if (names.length === 1) m.op.name = names[0]!;
    const reveal = m.plan?.txs[1]?.txid ?? this.s.ids.txid();
    names.forEach((name, k) => {
      this.s.names.unshift({ name, state: 'claiming', registrationId: `${reveal}i${k}`, owner: this.holder(), site: null, records: {}, revealHeight: null, operationId: m.op.id, updatedAt: iso(this.now) });
      this.s.nameEvents.set(name, []);
      this.event(name, 'claim', 'Claim sent, waiting for a block');
    });
    setTimeout(() => {
      m.op.txids.push(m.plan?.txs[0]?.txid ?? this.s.ids.txid(), m.plan?.txs[1]?.txid ?? this.s.ids.txid());
      this.set(m, 'revealed', 'Claim sent');
    }, 600);
  }

  private event(name: string, kind: NameEvent['kind'], detail: string): void {
    const list = this.s.nameEvents.get(name) ?? [];
    list.unshift({ kind, height: this.s.height, txid: this.s.ids.txid(), inscriptionId: null, detail, at: iso(this.now) });
    this.s.nameEvents.set(name, list);
  }

  private block(): void {
    this.s.height += 1;
    this.s.tipAt = this.now;
    const h = this.s.height;
    for (const c of this.s.coins) if (c.height === null) c.height = h;
    for (const settle of this.nextBlock.splice(0)) settle();
    for (const m of this.s.ops) {
      const st = m.op.state;
      if (!isInFlight(st)) continue;
      if (m.op.kind === 'name.claim') this.stepClaim(m);
      else if (m.op.kind === 'rune.etch' && st === 'committed') this.stepEtch(m);
      else if (st === 'committed' || st === 'revealed') {
        m.confirmHeight = h;
        m.op.finalHeight = h + 5;
        this.set(m, 'confirmed', 'In a block');
        // what confirming does, once
        const done = m.onConfirmed;
        m.onConfirmed = undefined;
        done?.();
      } else if (st === 'confirmed' && m.op.finalHeight != null && h >= m.op.finalHeight) {
        this.set(m, 'final', null);
      }
    }
    if (this.s.network === 'playground') this.keepRings();
    this.checkRequests();
    this.emit({ type: 'block', height: h, at: iso(this.now) });
    this.emit({ type: 'wallet' });
    this.emit({ type: 'network', network: networkView(this.s), changed: ['node', 'mempool', 'blocks', 'index', 'ours'] });
  }

  /**
   * The playground's ring keeper: an open ring (a neighborhood, Newcomers) lists the sites that list it, a block after
   * their version is in one, so Prev and Next work from a site's first publish.
   */
  private keepRings(): void {
    for (const r of this.s.rings) {
      if (!r.neighborhood || r.mine) continue;
      for (const n of this.livedIn()) {
        if (!r.members.includes(n.name) && n.head.rings.includes(r.id) && n.head.height !== null && n.head.height < this.s.height) r.members.push(n.name);
      }
    }
  }

  /**
   * An etching's commit, a block at a time, as ni-core's advance moves it: in a block, then 5 deep, when the reveal
   * goes out (ord etches a named rune only from a reveal whose commit is 6 blocks old, the reveal's block counted).
   */
  private stepEtch(m: MockOp): void {
    const h = this.s.height;
    if (m.op.txids.length === 0) return;
    m.commitHeight ??= h;
    if (h >= m.commitHeight + 4) {
      m.op.txids.push(m.plan?.txs[1]?.txid ?? this.s.ids.txid());
      this.set(m, 'revealed', 'Reveal sent');
    } else {
      this.emit({ type: 'operation', operation: { ...m.op } });
    }
  }

  private stepClaim(m: MockOp): void {
    const h = this.s.height;
    const claimed = this.s.names.filter((x) => x.operationId === m.op.id);
    if (m.op.state === 'revealed') {
      // in a block: the name is this wallet's for good
      m.confirmHeight = h;
      m.op.finalHeight = h + 5;
      this.set(m, 'confirmed', `In block ${h.toLocaleString('en-US')}: ${claimed.length > 1 ? 'the names are' : 'the name is'} yours`);
      for (const n of claimed) {
        n.state = 'registered';
        n.revealHeight = h;
        n.operationId = null;
        n.updatedAt = iso(this.now);
        const out = `${n.registrationId.slice(0, 64)}:${n.registrationId.slice(65)}`;
        this.s.coins.unshift({ outpoint: out, value: POSTAGE, address: n.owner, height: h, kind: 'inscribed', inscriptions: [n.registrationId], runes: [], frozen: false, label: null });
        this.s.inscriptions.unshift({ id: n.registrationId, number: this.s.nextNumber++, contentType: 'text/plain;charset=utf-8', bytes: n.name.length, outpoint: out, value: POSTAGE, height: h, parent: null, role: 'name', label: n.name, createdAt: iso(this.now) });
        this.event(n.name, 'registered', 'In a block: yours');
      }
    } else if (m.op.state === 'confirmed' && m.op.finalHeight != null && h >= m.op.finalHeight) {
      this.set(m, 'final', null);
    }
  }


  // ---------------------------------------------------------------- activity

  operations({ limit }: { limit?: number }) {
    return this.wait(() => this.s.ops.slice(0, limit ?? 500).map((m) => ({
      ...m.op, txids: [...m.op.txids], ...(!m.op.money && m.plan ? { money: moneyOf(m.plan) } : {}),
    })));
  }

  operation({ id }: { id: string }) {
    return this.wait((): OperationDetail => {
      const m = this.s.ops.find((o) => o.op.id === id) ?? fail('not-found', 'There is no such operation.');
      const etch = m.op.kind === 'rune.etch' && m.op.state === 'committed' && m.op.txids.length > 0
        ? { commitHeight: m.commitHeight, revealAt: m.commitHeight === null ? null : m.commitHeight + 4 }
        : null;
      return { operation: { ...m.op }, plan: m.plan, steps: [...m.steps], agentId: m.agentId, etch };
    }, -60);
  }

  resumeOperation({ id }: { id: string }) {
    return this.wait(() => {
      this.needUnlocked();
      const m = this.s.ops.find((o) => o.op.id === id) ?? fail('not-found', 'There is no such operation.');
      if (m.op.state !== 'stuck') fail('invalid', 'Only a stuck operation can be sent again.');
      delete m.op.error;
      this.set(m, 'revealed', 'Sent again at 2 lit/vB');
      return { ...m.op };
    }, 300);
  }

  // ---------------------------------------------------------------- agents

  private seedRequest(): void {
    const site = this.s.sites.find((x) => x.id === 'site_home');
    if (!site) return;
    // Claude Code's plan: what the site has now, plus a page of links. Planned again, it starts from what is there
    // then, as the agent would
    const make = () => {
      const files = { ...site.draft, 'links.html': blob('links.html', LINKS_PAGE) };
      const plan = this.publishPlan(site, files, 'Add a page of links and new colors', undefined, undefined, 2, 'site.publish', undefined, 'claude-code');
      this.plans.get(plan.id)!.plan.expiresAt = iso(this.now + 30 * 60_000);
      return this.plans.get(plan.id)!.plan;
    };
    this.replans.set('req_1', make);
    const prev = this.s.locked;
    this.s.locked = false;
    const plan = make();
    this.s.locked = prev;
    const stored = this.plans.get(plan.id)!;
    this.s.requests = [{
      id: 'req_1', agentId: 'claude-code', plan: stored.plan, note: 'Adds a page of your favorite links and keeps your new marquee text, as you asked.',
      reason: this.reasonFor('claude-code', stored.plan, 'You approve every spend.'), state: 'waiting',
      createdAt: iso(this.now - 3 * 60_000), decidedAt: null, operationId: null, site: site.id, base: site.versions.length,
    }];
  }

  /** Why an agent's plan waits: what its allowance on the plan's network says now. */
  private reasonFor(agentId: AgentId, plan: Plan, otherwise: string): string {
    const a = this.s.allowances.find((x) => x.agentId === agentId && x.network === plan.network);
    return a ? decide(a, plan).reason : otherwise;
  }

  private agentName(id: AgentId): string {
    return this.s.agents.find((a) => a.id === id)?.name ?? 'The agent';
  }

  private log(e: Omit<AuditEntry, 'id' | 'at'>): void {
    this.s.audit.unshift({ id: `audit_${this.s.ids.hex(6)}`, at: iso(this.now), ...e });
  }

  /** The ask of a request takes the decision as its outcome: it no longer says "waiting". */
  private settleAsk(r: AgentRequest, outcome: 'approved' | 'declined'): void {
    for (const e of this.s.audit) if (e.requestId === r.id && e.outcome === 'waiting') Object.assign(e, { outcome, amount: planTotals(r.plan).spend });
  }

  /**
   * Marks waiting requests out of date as soon as a coin their plan spends is gone, or their site has a newer version
   * than the one they were planned on (M10), before anyone acts on them.
   */
  private checkRequests(): void {
    for (const r of this.s.requests) {
      if (r.state !== 'waiting' || r.redoing) continue;
      const before = JSON.stringify(r.stale ?? null);
      const site = r.site ? this.s.sites.find((x) => x.id === r.site) : null;
      const head = site?.versions.length ?? 0;
      const gone = r.plan.txs.flatMap((t) => t.inputs.filter((i) => i.kind === 'coin').map((i) => i.outpoint))
        .filter((o) => !this.s.coins.some((c) => c.outpoint === o));
      if (site && r.base !== undefined && head > r.base) {
        r.stale = {
          reason: 'head', head,
          detail: `${site.title} is at version ${head} now, and this plan was made on version ${r.base}: approving it would undo what version ${head} changed.`,
        };
      } else if (gone.length) {
        r.stale = { reason: 'coins', detail: `${plural(gone.length, 'coin')} it spends ${gone.length === 1 ? 'was' : 'were'} spent since, so it can't go through as it is.` };
      } else {
        delete r.stale;
      }
      if (JSON.stringify(r.stale ?? null) !== before) this.emit({ type: 'request', request: { ...r } });
    }
  }

  /** The agent plans it again on what is there now, as redoRequest asked: a new plan, logged with both plans' txids. */
  private redo(r: AgentRequest): void {
    const replan = this.replans.get(r.id);
    const old = r.plan;
    const prev = this.s.locked;
    this.s.locked = false;
    try {
      if (!replan) throw new BackendError({ code: 'invalid', message: 'Nothing to plan again.' });
      this.plans.delete(old.id);
      r.plan = replan();
    } catch {
      r.redoing = false;
      this.emit({ type: 'request', request: { ...r } });
      return;
    } finally {
      this.s.locked = prev;
    }
    const site = r.site ? this.s.sites.find((x) => x.id === r.site) : null;
    if (site) r.base = site.versions.length;
    delete r.stale;
    r.redoing = false;
    r.reason = this.reasonFor(r.agentId, r.plan, r.reason);
    this.log({
      agentId: r.agentId, network: r.plan.network, tool: PLAN_TOOL[r.plan.kind] ?? 'plan', outcome: 'replanned',
      summary: `Planned again${site ? ` on top of version ${site.versions.length}` : ''}: ${r.plan.summary[0]}`,
      amount: planTotals(r.plan).spend, operationId: null, requestId: r.id,
      replan: { from: old.txs.flatMap((t) => (t.txid ? [t.txid] : [])), to: r.plan.txs.flatMap((t) => (t.txid ? [t.txid] : [])) },
    });
    this.emit({ type: 'request', request: { ...r } });
  }

  agents() {
    return this.wait(() => this.s.agents.map((a) => ({ ...a })));
  }

  allowances() {
    return this.wait(() => this.s.allowances.map((a) => ({ ...a, actions: [...a.actions] })));
  }

  setAllowance(req: AllowanceUpdate) {
    return this.wait((): Allowance => {
      if (req.dailyBudget < 0 || !Number.isSafeInteger(req.dailyBudget)) fail('invalid', 'The budget is a whole number of litoshis.');
      let a = this.s.allowances.find((x) => x.agentId === req.agentId && x.network === req.network);
      // as the app: a mainnet or testnet "By itself" is sealed with the passphrase, so it waits for the unlock
      const same = a && a.mode === req.mode && a.dailyBudget === req.dailyBudget && JSON.stringify(a.actions) === JSON.stringify(req.actions);
      if (this.s.locked && req.mode === 'auto' && (req.network === 'mainnet' || req.network === 'testnet') && !same) {
        fail('locked', 'The wallet is locked: unlock it to let an agent spend by itself here.');
      }
      if (!a) {
        const midnight = new Date(this.now);
        midnight.setUTCHours(24, 0, 0, 0);
        a = { agentId: req.agentId, network: req.network, mode: 'ask', dailyBudget: 0, spentToday: 0, actions: [], resetsAt: iso(midnight.getTime()), updatedAt: iso(this.now) };
        this.s.allowances.push(a);
      }
      Object.assign(a, { mode: req.mode, dailyBudget: req.dailyBudget, actions: [...req.actions], updatedAt: iso(this.now) });
      const words = req.mode === 'block' ? 'no spending' : req.mode === 'ask' ? 'asks before every spend'
        : `by itself up to ${formatAmount(req.dailyBudget)} a day`;
      this.log({
        agentId: req.agentId, network: req.network, tool: 'allowance', by: 'you', outcome: 'changed', amount: null, operationId: null,
        summary: `You changed ${this.agentName(req.agentId)}'s allowance on ${NETWORK_LABEL[req.network]}: ${words}`,
      });
      // the requests it has waiting say what the allowance says now
      for (const r of this.s.requests) {
        if (r.state !== 'waiting' || r.agentId !== req.agentId || r.plan.network !== req.network) continue;
        r.reason = decide(a, r.plan).reason;
        this.emit({ type: 'request', request: { ...r } });
      }
      return { ...a, actions: [...a.actions] };
    }, 150);
  }

  requests() {
    return this.wait(() => this.s.requests.map((r) => ({ ...r })));
  }

  approveRequest({ id, passphrase }: { id: string; passphrase?: string }) {
    return this.wait(() => {
      const r = this.s.requests.find((x) => x.id === id) ?? fail('not-found', 'That request is gone.');
      if (r.state !== 'waiting') fail('conflict', 'That request was already decided.');
      if (r.redoing) fail('conflict', `${this.agentName(r.agentId)} is planning it again: approve the new plan once it is in.`);
      if (r.stale) fail('conflict', `This request is out of date: ${r.stale.detail} Ask ${this.agentName(r.agentId)} to redo it, or decline it.`);
      let op: Operation;
      try {
        op = this.confirmPlan(r.plan.id, r.agentId, passphrase);
      } catch (e) {
        if (!(e instanceof BackendError) || e.code !== 'expired' || !this.replans.has(r.id)) throw e;
        // The plan went out of date between two looks: plan it again, as the agent would, and ask again
        this.redo(r);
        return fail('expired', 'Its plan was out of date: coins in it were spent since. It was planned again; check the new numbers, then approve.');
      }
      Object.assign(r, { state: 'approved', decidedAt: iso(this.now), operationId: op.id } satisfies Partial<AgentRequest>);
      const a = this.s.allowances.find((x) => x.agentId === r.agentId && x.network === r.plan.network);
      if (a) a.spentToday += planTotals(r.plan).spend;
      this.settleAsk(r, 'approved');
      this.log({
        agentId: r.agentId, network: r.plan.network, tool: 'approve', by: 'you', summary: `You approved: ${r.plan.summary[0]}`,
        outcome: 'approved', amount: planTotals(r.plan).spend, operationId: op.id, requestId: r.id,
      });
      this.emit({ type: 'request', request: { ...r } });
      return op;
    }, 200);
  }

  declineRequest({ id, reason }: { id: string; reason?: string }) {
    return this.wait(() => {
      const r = this.s.requests.find((x) => x.id === id) ?? fail('not-found', 'That request is gone.');
      if (r.state !== 'waiting') fail('conflict', 'That request was already decided.');
      Object.assign(r, { state: 'declined', decidedAt: iso(this.now) } satisfies Partial<AgentRequest>);
      delete r.redoing;
      this.plans.delete(r.plan.id);
      this.settleAsk(r, 'declined');
      this.log({
        agentId: r.agentId, network: r.plan.network, tool: 'decline', by: 'you',
        summary: `You declined: ${r.plan.summary[0]}${reason ? ` (${reason})` : ''}`, outcome: 'declined',
        amount: planTotals(r.plan).spend, operationId: null, requestId: r.id,
      });
      this.emit({ type: 'request', request: { ...r } });
    }, 150);
  }

  redoRequest({ id }: { id: string }) {
    return this.wait(() => {
      const r = this.s.requests.find((x) => x.id === id) ?? fail('not-found', 'That request is gone.');
      if (r.state !== 'waiting') fail('conflict', 'That request was already decided.');
      if (!this.replans.has(r.id)) fail('invalid', `${this.agentName(r.agentId)} isn't connected to plan it again.`);
      r.redoing = true;
      this.emit({ type: 'request', request: { ...r } });
      // the agent takes a moment to plan it again
      setTimeout(() => this.redo(r), this.latency > 0 ? 2_400 : 300);
      return { ...r };
    }, 150);
  }

  audit({ agentId, limit }: { agentId?: string; limit?: number }) {
    return this.wait(() => [...this.s.audit]
      .sort((a, b) => b.at.localeCompare(a.at))
      .filter((a) => !agentId || a.agentId === agentId)
      .slice(0, limit ?? 1000)
      .map((a): AuditEntry => ({ ...a })));
  }

  revokeAgent({ id }: { id: string }) {
    return this.wait(() => {
      const a = this.s.agents.find((x) => x.id === id) ?? fail('not-found', 'There is no such agent.');
      a.revoked = true;
      a.status = 'disconnected';
      for (const al of this.s.allowances) if (al.agentId === id) al.mode = 'block';
      this.log({ agentId: id, network: this.s.network, tool: 'revoke', by: 'you', summary: `You revoked ${a.name}: it can't plan or spend any more`, outcome: 'changed', amount: null, operationId: null });
    });
  }

  agentSetup() {
    return this.wait(() => ({ command: 'noshi', args: ['mcp'], env: { NI_NETWORK: this.s.network } }));
  }

  /**
   * The setup's "wait for it to connect", for the console and the screenshot script: an agent of this kind connects
   * through noshi mcp (a new one asks before every spend, on every network).
   */
  connectAgent(client: AgentClient = 'claude-code'): Agent {
    let a = this.s.agents.find((x) => x.client === client);
    if (!a) {
      a = { id: client, name: AGENT_NAMES[client], client, status: 'connected', transport: 'mcp', version: 'noshi mcp 0.1.0', firstSeenAt: iso(this.now), lastSeenAt: iso(this.now), revoked: false };
      this.s.agents.push(a);
      const midnight = new Date(this.now);
      midnight.setUTCHours(24, 0, 0, 0);
      for (const network of ['playground', 'regtest', 'testnet', 'mainnet'] as const) {
        this.s.allowances.push({ agentId: a.id, network, mode: defaultMode(network), dailyBudget: 0, spentToday: 0, actions: [], resetsAt: iso(midnight.getTime()), updatedAt: iso(this.now) });
      }
    }
    Object.assign(a, { status: 'connected', lastSeenAt: iso(this.now), revoked: false });
    this.log({ agentId: a.id, network: this.s.network, tool: 'status', summary: 'Connected through noshi mcp', outcome: 'ok', amount: null, operationId: null });
    return { ...a };
  }

  /** The setup's test request, as the agent sends it when asked: a claim of a free name, to approve or decline. */
  agentAsks(agentId: AgentId = 'claude-code'): AgentRequest | null {
    const agent = this.s.agents.find((x) => x.id === agentId);
    if (!agent || !this.s.wallet) return null;
    const prev = this.s.locked;
    this.s.locked = false;
    let plan: Plan;
    try {
      const name = `test${this.s.ids.int(1000, 9999)}.ltc`;
      plan = this.plans.get(this.planClaim(name, undefined, agentId).id)!.plan;
    } catch {
      return null;
    } finally {
      this.s.locked = prev;
    }
    const r: AgentRequest = {
      id: `req_${this.s.ids.hex(4)}`, agentId, plan, note: 'A test from the setup: decline it, and nothing is spent.',
      reason: this.reasonFor(agentId, plan, 'You approve every spend.'), state: 'waiting', createdAt: iso(this.now), decidedAt: null, operationId: null,
    };
    this.s.requests.unshift(r);
    this.log({ agentId, network: plan.network, tool: 'confirm', summary: `Asked to ${plan.summary[0]!.toLowerCase()}`, outcome: 'waiting', amount: null, operationId: null, requestId: r.id });
    this.emit({ type: 'request', request: { ...r } });
    return { ...r };
  }

  // ---------------------------------------------------------------- browsing: never spends, works locked

  /** The site at a root: this wallet's (once published) or someone else's. */
  private browsable(root: InscriptionId): Browsable | null {
    const own = this.s.sites.find((x) => x.root === root);
    if (own) {
      return {
        title: own.title, root, owner: this.s.wallet ? this.holder() : '', versions: own.versions, yours: true, siteId: own.id,
        changes: this.filesOf(own).filter((f) => f.state !== 'same').length,
      };
    }
    const web = this.s.web.find((x) => x.root === root);
    return web ? { title: web.title, root, owner: web.owner, versions: web.versions, yours: false } : null;
  }

  /** Every name with the root it points at and who holds it: this wallet's and everyone else's. */
  private allNames(): { name: string; owner: string; site: InscriptionId | null; yours: boolean }[] {
    return [
      ...this.s.names.map((n) => ({ name: n.name, owner: n.owner, site: n.site, yours: true })),
      ...[...this.s.others].map(([name, o]) => ({ name, owner: o.owner, site: o.site, yours: false })),
    ];
  }

  /** Names with a site that has a version in a block: the places Surf and search go. */
  private livedIn() {
    return this.allNames().flatMap((n) => {
      const site = n.site ? this.browsable(n.site) : null;
      const live = site?.versions.filter((v) => v.height !== null) ?? [];
      return site && live.length ? [{ ...n, site, head: live.at(-1)! }] : [];
    });
  }

  /** The name an owner is known by: one of theirs with a site, else any; not `other` (the name being looked at: a
   *  site isn't made by itself) while they hold another. */
  private ownerName(address: string, other?: string): string | null {
    const held = this.allNames().filter((n) => n.owner === address);
    const known = held.filter((n) => n.name !== other);
    const pick = known.length ? known : held;
    return (pick.find((n) => n.site) ?? pick[0])?.name ?? null;
  }

  /** Names close to one that is free and that have sites: other endings, or one letter away. */
  private nearby(name: string): string[] {
    const label = name.split('.')[0]!;
    const close = this.livedIn().map((n) => n.name).filter((n) => {
      if (n === name) return false;
      const other = n.split('.')[0]!;
      return other === label || editDistance(other, label) === 1;
    });
    // the same name with another ending first, then the ones a letter away
    const same = (n: string) => (n.split('.')[0] === label ? 0 : 1);
    return close.sort((a, b) => same(a) - same(b) || a.localeCompare(b)).slice(0, 4);
  }

  /** A ring's members: the names it lists whose newest version lists it back. */
  private ringMembers(r: MockRing): string[] {
    return r.members.filter((name) => this.livedIn().some((n) => n.name === name && n.head.rings.includes(r.id)));
  }

  private ringSite(name: string): RingSite {
    const n = this.livedIn().find((x) => x.name === name);
    return n
      ? { name, title: n.site.title, version: n.head.number, updatedAt: n.head.at }
      : { name, title: null, version: null, updatedAt: null };
  }

  private target(t: Omit<Target, 'ids' | 'yours' | 'editable' | 'claimable' | 'behind' | 'height'> & Partial<Target>): Target {
    return { ids: {}, yours: false, editable: false, claimable: false, behind: 0, height: this.s.height, ...t };
  }

  /** A page of a site: the version pinned or the newest in a block, and the file in it. */
  private sitePage(site: Browsable, o: { name: string | null; path: string; pin: Pin | null; registration?: InscriptionId; byCommit?: boolean }): Target {
    const live = site.versions.filter((v) => v.height !== null);
    const v = o.pin?.version !== undefined ? live.find((x) => x.number === o.pin!.version)
      : o.pin?.height !== undefined ? [...live].reverse().find((x) => x.height! <= o.pin!.height!)
        : live.at(-1);
    const upcoming = site.yours ? site.versions.find((x) => x.height === null)?.number : undefined;
    const where = o.name ? formatLocation(o.name, o.path, o.pin) : o.byCommit && v ? (o.path === 'index.html' ? v.commitId : `${v.commitId}/${o.path}`)
      : o.path === 'index.html' ? site.root : `${site.root}/${o.path}`;
    const common = {
      ...(o.name ? { name: o.name } : {}), path: o.path, ...(o.pin || o.byCommit ? { pinned: true } : {}),
      ids: { ...(o.registration ? { registration: o.registration } : {}), root: site.root, ...(v ? { commit: v.commitId } : {}) },
      owner: { address: site.owner, name: this.ownerName(site.owner, o.name ?? undefined) },
      ...(upcoming ? { upcoming } : {}), ...(site.yours && site.changes ? { changes: site.changes } : {}),
      ...(site.siteId ? { siteId: site.siteId } : {}),
      yours: site.yours, editable: site.yours,
    };
    if (!v) return this.target({ kind: 'site', location: where, title: site.title, missing: live.length > 0, ...common });
    const file = v.tree[o.path];
    const body = file ? this.s.contents.get(file) : undefined;
    const html = !!body && body.contentType.startsWith('text/html');
    const own = html ? /<title[^>]*>([^<]*)<\/title>/i.exec(dec.decode(body!.body))?.[1]?.trim() : undefined;
    return this.target({
      kind: !file || html ? 'site' : 'file', location: where, title: own ? unescapeHtml(own) : site.title, ...common,
      ids: { ...common.ids, ...(file ? { file } : {}) },
      version: { number: v.number, of: live.length, height: v.height, message: v.message, at: v.at },
      history: live.map((x) => ({ number: x.number, commit: x.commitId, height: x.height, message: x.message, at: x.at })),
      tree: { ...v.tree }, ...(file ? {} : { missing: true }),
      rings: v.rings.filter((id) => !!o.name && this.s.rings.some((r) => r.id === id && r.members.includes(o.name!))),
    });
  }

  private nameTarget(name: string, path: string, pin: Pin | null): Target {
    const n = this.allNames().find((x) => x.name === name);
    if (!n) return this.target({ kind: 'free', location: name, name, title: name, claimable: true, nearby: this.nearby(name) });
    const registration = this.s.names.find((x) => x.name === name)?.registrationId ?? this.s.others.get(name)?.registrationId;
    const site = n.site ? this.browsable(n.site) : null;
    const owner = { address: n.owner, name: this.ownerName(n.owner, name) };
    const base = {
      name, title: name, owner, yours: n.yours, ids: registration ? { registration } : {},
    };
    if (!site) return this.target({ kind: 'name', location: name, ...base });
    return this.sitePage(site, { name, path, pin, ...(registration ? { registration } : {}) });
  }

  private ringTarget(r: MockRing): Target {
    return this.target({
      kind: 'ring', location: `ring:${r.number}`, title: `${r.title} webring`, ids: { ring: r.id },
      owner: { address: r.owner, name: this.ownerName(r.owner) }, yours: r.mine, editable: r.mine,
    });
  }

  private idTarget(id: InscriptionId, path: string | null): Target {
    const ring = this.s.rings.find((r) => r.id === id);
    if (ring) return this.ringTarget(ring);
    const named = (root: InscriptionId) => this.allNames().find((n) => n.site === root)?.name ?? null;
    const site = this.browsable(id);
    if (site) {
      const name = named(id);
      if (name) return this.nameTarget(name, path ?? 'index.html', null);
      return this.sitePage(site, { name: null, path: path ?? 'index.html', pin: null });
    }
    for (const s of [...this.s.sites.filter((x) => x.root), ...this.s.web]) {
      const v = s.versions.find((x) => x.commitId === id);
      if (!v) continue;
      const b = this.browsable(s.root!)!;
      const name = named(s.root!);
      if (name) return this.nameTarget(name, path ?? 'index.html', { version: v.number });
      return this.sitePage(b, { name: null, path: path ?? 'index.html', pin: { version: v.number }, byCommit: true });
    }
    const reg = this.allNames().find((n) => (this.s.names.find((x) => x.name === n.name)?.registrationId ?? this.s.others.get(n.name)?.registrationId) === id);
    if (reg) return this.nameTarget(reg.name, path ?? 'index.html', null);
    const body = this.s.contents.get(id);
    const held = this.s.inscriptions.find((i) => i.id === id);
    return this.target({
      kind: 'inscription', location: id, title: held?.label ?? shortId(id), ids: { file: id },
      ...(body ? { contentType: body.contentType, tree: { 'index.html': id } } : { missing: true }), yours: !!held,
    });
  }

  private resolveNow(input: string): Target {
    const p = parseLocation(input);
    switch (p.kind) {
      case 'web':
        return this.target({ kind: 'web', location: p.url, title: p.url, query: p.url });
      case 'about':
        return this.target({ kind: 'about', location: `about:${p.page}`, title: ABOUT[p.page] ?? `about:${p.page}`, query: p.page });
      case 'search':
        return this.target({ kind: 'search', location: p.query, title: p.query ? `Search: ${p.query}` : 'Search', query: p.query });
      case 'address': {
        const names = this.allNames().filter((n) => n.owner === p.address).map((n) => n.name);
        const rings = this.s.rings.filter((r) => r.owner === p.address).map((r) => r.id);
        const files = [...(this.s.held ?? [])].filter(([, h]) => h.owner === p.address).map(([id]) => id);
        const yours = this.ours(p.address);
        return this.target({ kind: 'address', location: p.address, title: this.ownerName(p.address) ?? shortId(p.address), holds: { names, rings, files }, yours, owner: { address: p.address, name: this.ownerName(p.address) } });
      }
      case 'number': {
        const held = this.s.inscriptions.find((i) => i.number === p.number);
        return held ? this.idTarget(held.id, null) : this.target({ kind: 'search', location: `#${p.number}`, title: `#${p.number}`, query: `#${p.number}` });
      }
      case 'ring':
        return this.ringTarget(this.s.rings.find((r) => r.number === p.number) ?? fail('not-found', `There is no webring number ${p.number}.`));
      case 'ring-link': {
        const ring = this.s.rings.find((r) => r.id === p.ring) ?? fail('not-found', 'There is no such webring.');
        if (p.step === 'list') return this.ringTarget(ring);
        const members = this.ringMembers(ring);
        if (!members.length) return this.ringTarget(ring);
        const at = p.from ? members.indexOf(p.from) : -1;
        const others = members.filter((m) => m !== p.from);
        // a site that isn't in the ring yet starts at its first member going forward, its last going back
        const pick = p.step === 'random'
          ? others[Math.floor(Math.random() * others.length)] ?? members[0]!
          : members[(at + (p.step === 'next' ? 1 : members.length - 1) + (at < 0 && p.step === 'prev' ? 1 : 0)) % members.length]!;
        return this.nameTarget(pick, 'index.html', null);
      }
      case 'id':
        return this.idTarget(p.id, p.path);
      case 'name':
        return this.nameTarget(p.name, p.path, p.pin);
    }
  }

  resolve({ input }: { input: string }) {
    return this.wait(() => this.resolveNow(input), -60);
  }

  fetch({ location }: { location: string }) {
    return this.wait((): PageFile => {
      let id = location.trim();
      if (!isInscriptionId(id)) {
        const t = this.resolveNow(location);
        id = t.ids.file ?? fail('not-found', `Nothing at ${location}.`);
      }
      const b = this.s.contents.get(id) ?? fail('not-found', `This mirror doesn't have ${shortId(id)}.`);
      return {
        location, id, contentType: b.contentType, bytes: b.body.length,
        text: isTextType(b.contentType) ? dec.decode(b.body) : null, base64: base64(b.body), from: 'mirror', fetchedAt: iso(this.now),
      };
    }, -100);
  }

  /** The demo's files as the mirror lists them: every body it holds, the newest first, under the mirror's own types. */
  private filesNow(): FileEntry[] {
    // spread over the months before now, three days apart, so that Files has dates to go back through
    const all = [...this.s.contents];
    return all.map(([id, b], i): FileEntry => {
      const type = b.contentType.split(';')[0]!.trim().toLowerCase();
      const time = Math.floor(this.now / 1000) - (all.length - 1 - i) * 3 * 86_400;
      return { id, number: i, height: this.s.height, time, type, kind: fileKind(type), bytes: b.body.length };
    }).reverse();
  }

  files({ chain, type, before, limit = 60 }: { chain?: 'bitcoin'; type?: string; before?: InscriptionId; limit?: number }) {
    return this.wait((): FilePage => {
      if (chain) noBitcoin();
      if (type !== undefined && !FILE_SHELVES.includes(type as FileKind) && !/^[^/\s]+\/[^/\s]+$/.test(type)) {
        fail('invalid', 'type is a kind (image, code, program) or a media type (image/gif)');
      }
      // as the mirror: older than `before`, whatever its kind
      const now = this.filesNow();
      const all = now.slice(before ? now.findIndex((f) => f.id === before) + 1 : 0).filter((f) => type === undefined || f.kind === type || f.type === type);
      return { files: all.slice(0, limit), more: all.length > limit };
    });
  }

  networkNames({ before, limit = 60 }: { before?: InscriptionId; limit?: number }) {
    return this.wait((): NamePage => {
      // as the mirror: newest first, a registration's id the cursor; the demo's names a day apart
      const now = Math.floor(this.now / 1000);
      const all = this.allNames().map((n, i, list): NameEntry => {
        const id = this.s.names.find((x) => x.name === n.name)?.registrationId ?? this.s.others.get(n.name)?.registrationId ?? `${'0'.repeat(63)}${i % 10}i${i}`;
        return { name: n.name, id, number: i, height: this.s.height - (list.length - i), time: now - (list.length - i) * 86_400 };
      }).reverse();
      const from = before ? all.findIndex((n) => n.id === before) + 1 : 0;
      return { names: all.slice(from, from + limit), more: all.length > from + limit };
    });
  }

  networkTokens({ standard, cursor }: { standard: 'rune' | 'ltc20'; cursor?: string | null }) {
    return this.wait((): TokenPage => {
      const all = this.networkTokenList(standard);
      const from = cursor ? Number(cursor) : 0;
      const tokens = all.slice(from, from + 10);
      return { tokens, next: from + 10 < all.length ? String(from + 10) : null };
    });
  }

  /** The demo's own tokens, made up and named so: newest first, a day apart. */
  private networkTokenList(standard: 'rune' | 'ltc20'): TokenEntry[] {
    const now = Math.floor(this.now / 1000);
    const rune = standard === 'rune';
    return Array.from({ length: 24 }, (_, i): TokenEntry => ({
      standard,
      name: rune ? `DEMO•RUNE•${i + 1}` : `dm${String(i + 1).padStart(2, '0')}`,
      id: rune ? `${this.s.height - 24 + i}:1` : `${'d'.repeat(63)}${i % 10}i0`,
      symbol: rune ? 'ᚱ' : null,
      decimals: rune ? 0 : 18,
      supply: rune ? '21000000' : '21000000',
      minted: String(Math.round(21_000_000 * ((i * 37) % 100) / 100)),
      holders: rune ? null : 3 + ((i * 13) % 90),
      mints: String(100 + i * 7),
      height: this.s.height - 24 + i,
      time: now - (24 - i) * 86_400,
      number: i,
    })).reverse();
  }

  oldWebAsks() {
    return this.wait(() => undefined);
  }

  fileAfter({ time, chain }: { time: number; chain?: 'bitcoin' }) {
    return this.wait((): InscriptionId | null => {
      if (chain) noBitcoin();
      return this.filesNow().findLast((f) => f.time > time)?.id ?? null;
    });
  }

  fileTypes({ chain }: { chain?: 'bitcoin' }) {
    return this.wait((): FileShelf[] => {
      if (chain) noBitcoin();
      const files = this.filesNow();
      // as the mirror answers: the kinds that have files, in its order, each with its twelve fullest types
      return FILE_SHELVES.flatMap((kind): FileShelf[] => {
        const counts = new Map<string, number>();
        for (const f of files) if (f.kind === kind) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
        const types = [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
        return types.length > 0 ? [{ kind, count: types.reduce((n, t) => n + t.count, 0), types: types.slice(0, 12) }] : [];
      });
    });
  }

  fileInfo({ id }: { id: InscriptionId }) {
    return this.wait((): FileInfo | null => {
      if (!this.s.contents.has(id)) return null;
      const time = this.filesNow().find((f) => f.id === id)?.time ?? null;
      const held = this.s.held?.get(id);
      if (held) return { address: held.owner, satpoint: `${id.slice(0, 64)}:0:0`, value: POSTAGE, parents: [...held.parents], time };
      // the demo keeps no coin for a file: it is held by whoever holds the site that uses it, when one does
      const uses = (versions: SiteVersion[]) => versions.some((v) => Object.values(v.tree).includes(id));
      const theirs = this.s.web.find((w) => uses(w.versions));
      const mine = this.s.sites.some((s) => uses(s.versions));
      const wallet = this.s.wallet;
      return {
        address: theirs?.owner ?? (mine && wallet ? wallet.inscriptions ?? wallet.receive : null),
        satpoint: `${id.slice(0, 64)}:0:0`, value: POSTAGE, parents: [], time,
      };
    });
  }

  stop() {
    // the demo's answers are made in memory: nothing is out to give up
    return Promise.resolve();
  }

  feed({ before, limit = 40, only }: { before?: number; limit?: number; only?: 'following' | 'rings' }) {
    return this.wait(() => {
      const out: FeedEntry[] = [];
      for (const n of this.livedIn()) {
        const live = n.site.versions.filter((v) => v.height !== null);
        live.forEach((v, i) => {
          out.push({ id: `v:${n.name}:${v.number}`, kind: v.number === 1 ? 'site' : 'version', name: n.name, title: n.site.title, note: v.message, version: v.number, height: v.height!, at: v.at });
          if (i === 0) return;
          for (const id of v.rings.filter((r) => !live[i - 1]!.rings.includes(r))) {
            const ring = this.s.rings.find((r) => r.id === id && r.members.includes(n.name));
            if (ring) out.push({ id: `r:${n.name}:${id}`, kind: 'ring', name: n.name, title: n.site.title, note: null, ring: { id, title: ring.title }, height: v.height!, at: v.at });
          }
        });
      }
      for (const [root, book] of this.s.guestbooks) {
        const name = this.allNames().find((n) => n.site === root)?.name;
        if (!name) continue;
        for (const e of book.entries.filter((x) => guestbookShows(book.rules, x))) {
          out.push({ id: `g:${e.id}`, kind: 'guestbook', name, title: null, note: e.text, ...(e.from ? { from: e.from } : {}), height: e.height, at: e.at });
        }
      }
      const following = new Set(this.s.bookmarks.filter((b) => b.follow).map((b) => parseLocation(b.location)).flatMap((p) => (p.kind === 'name' ? [p.name] : [])));
      const mine = new Set(this.s.sites.flatMap((s) => s.rings));
      const inMyRings = new Set(this.s.rings.filter((r) => r.mine || mine.has(r.id)).flatMap((r) => r.members));
      return out
        .filter((e) => (before === undefined || e.height < before) && (!only || (only === 'following' ? following.has(e.name) : inMyRings.has(e.name))))
        // strictly newest first, by time: a block's height and a version's minute round differently
        .sort((a, b) => b.at.localeCompare(a.at) || b.height - a.height)
        .slice(0, limit);
    }, -60);
  }

  webrings() {
    return this.wait(() => {
      const lived = this.livedIn();
      return this.s.rings.map((r): Webring => {
        const members = this.ringMembers(r);
        const requests = lived.filter((n) => !r.members.includes(n.name) && n.head.rings.includes(r.id)).map((n) => n.name);
        return {
          id: r.id, title: r.title, owner: { address: r.owner, name: this.ownerName(r.owner) },
          members: members.map((m) => this.ringSite(m)), requests: requests.map((m) => this.ringSite(m)),
          mine: r.mine, neighborhood: r.neighborhood, height: r.height,
        };
      });
    }, -60);
  }

  random({ not = [], ring }: { not?: string[]; ring?: InscriptionId }) {
    return this.wait(() => {
      const skip = new Set([...not, ...this.s.names.map((n) => n.name)]);
      const r = ring ? this.s.rings.find((x) => x.id === ring) : null;
      const pool = (r ? this.ringMembers(r) : this.livedIn().map((n) => n.name)).filter((n) => !skip.has(n));
      // rarely one you've seen lately
      const seen = new Set(this.s.visits.slice(0, 12).map((v) => parseLocation(v.location)).flatMap((p) => (p.kind === 'name' ? [p.name] : [])));
      const fresh = pool.filter((n) => !seen.has(n));
      const from = fresh.length ? fresh : pool;
      return from[Math.floor(Math.random() * from.length)] ?? null;
    }, -60);
  }

  searchNetwork({ query, limit = 20 }: { query: string; limit?: number }) {
    return this.wait(() => {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const out: NetworkHit[] = [];
      const seen = new Set<string>();
      const push = (h: NetworkHit) => {
        if (seen.has(h.location)) return;
        seen.add(h.location);
        out.push(h);
      };
      const lived = this.livedIn();
      const hood = (name: string) => this.s.rings.filter((r) => r.members.includes(name) && lived.some((n) => n.name === name && n.head.rings.includes(r.id))).map((r) => r.title);
      const siteHit = (n: (typeof lived)[number]) => push({
        kind: 'site', location: n.name, title: n.site.title,
        detail: [n.name, `version ${n.head.number}`, ...hood(n.name)].join(' · '),
      });
      const names = this.allNames();
      for (const pass of [(n: string) => n === q || n.split('.')[0] === q, (n: string) => n.startsWith(q), (n: string) => n.includes(q)]) {
        for (const n of names.filter((x) => pass(x.name))) {
          const l = lived.find((x) => x.name === n.name);
          if (l) siteHit(l);
          else push({ kind: 'name', location: n.name, title: n.name, detail: 'Claimed, no site yet' });
        }
      }
      for (const n of lived) if (n.site.title.toLowerCase().includes(q)) siteHit(n);
      for (const r of this.s.rings) {
        if (r.title.toLowerCase().includes(q)) push({ kind: 'ring', location: `ring:${r.number}`, title: `${r.title} webring`, detail: `${plural(this.ringMembers(r).length, 'site')} · ring:${r.number}` });
      }
      const name = !q.includes(' ') ? cleanName(q) : null;
      if (name && !names.some((n) => n.name === name)) push({ kind: 'free', location: name, title: `${name} is free`, detail: 'Nobody lives here yet' });
      return out.slice(0, limit);
    }, -60);
  }

  guestbook({ name, before, limit = GUESTBOOK_PAGE }: { name: string; before?: string; limit?: number }) {
    return this.wait((): Guestbook => {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > GUESTBOOK_MAX) fail('invalid', `A page holds 1 to ${GUESTBOOK_MAX} entries.`);
      const { root, name: named, book } = this.bookOf(name);
      // newest first, as the rules leave it
      const shown: GuestbookEntry[] = book.entries.filter((e) => guestbookShows(book.rules, e)).reverse();
      const at = before === undefined ? 0 : shown.findIndex((e) => e.id === before) + 1;
      if (before !== undefined && at === 0) fail('not-found', 'That entry is not in this guestbook.');
      return {
        site: root, name: named, rules: { ...book.rules, hide: [...book.rules.hide] },
        entries: shown.slice(at, at + limit).map((e) => ({ ...e })), count: shown.length,
        hidden: book.entries.length - shown.length, more: at + limit < shown.length,
      };
    }, -80);
  }

  shareLink(_req: { name: string }) {
    // The demo's names live only in this browser: there is no link anyone else could open
    return this.wait((): string | null => null, -100);
  }

  bookmarks() {
    return this.wait(() => this.s.bookmarks.map((b) => ({ ...b })), -100);
  }

  addBookmark(req: { location: string; title: string; folder?: string | null; follow?: boolean }) {
    return this.wait((): Bookmark => {
      const b: Bookmark = { id: `bm_${this.s.ids.hex(8)}`, location: req.location, title: req.title.trim() || req.location, folder: req.folder ?? null, follow: !!req.follow, createdAt: iso(this.now) };
      this.s.bookmarks.push(b);
      return { ...b };
    }, -100);
  }

  updateBookmark(req: { id: string; title?: string; folder?: string | null; follow?: boolean }) {
    return this.wait((): Bookmark => {
      const b = this.s.bookmarks.find((x) => x.id === req.id) ?? fail('not-found', 'That bookmark is gone.');
      if (req.title !== undefined) b.title = req.title.trim() || b.location;
      if (req.folder !== undefined) b.folder = req.folder;
      if (req.follow !== undefined) b.follow = req.follow;
      return { ...b };
    }, -100);
  }

  removeBookmark({ id }: { id: string }) {
    return this.wait(() => {
      this.s.bookmarks = this.s.bookmarks.filter((b) => b.id !== id);
    }, -100);
  }

  contacts() {
    return this.wait(() => [...this.s.contacts].sort((a, b) => a.label.toLowerCase().localeCompare(b.label.toLowerCase())).map((c) => ({ ...c })), -100);
  }

  /** As ni-core's contacts.rs: a label, an address of this network, never the same address twice. */
  private contactCheck(label: string | undefined, address: string | undefined, id?: string): void {
    if (label !== undefined) {
      if (!label.trim()) fail('invalid', 'Give the address a label, like a name.');
      if ([...label.trim()].length > 64) fail('invalid', 'A label is at most 64 characters.');
    }
    if (address !== undefined) {
      if (!isAddress(address.trim(), this.s.network)) fail('invalid', `That is not a ${this.s.network} address.`);
      const known = this.s.contacts.find((c) => c.address === address.trim() && c.id !== id);
      if (known) fail('conflict', `Your address book has that address already, as ${known.label}.`);
    }
  }

  addContact(req: { label: string; address: string }) {
    return this.wait((): Contact => {
      this.contactCheck(req.label, req.address);
      const c: Contact = { id: `ct_${this.s.ids.hex(12)}`, label: req.label.trim().replace(/\s+/g, ' '), address: req.address.trim(), createdAt: iso(this.now) };
      this.s.contacts.push(c);
      return { ...c };
    }, -100);
  }

  updateContact(req: { id: string; label?: string; address?: string }) {
    return this.wait((): Contact => {
      const c = this.s.contacts.find((x) => x.id === req.id) ?? fail('not-found', 'That address is no longer in the book.');
      this.contactCheck(req.label, req.address, req.id);
      if (req.label !== undefined) c.label = req.label.trim().replace(/\s+/g, ' ');
      if (req.address !== undefined) c.address = req.address.trim();
      return { ...c };
    }, -100);
  }

  removeContact({ id }: { id: string }) {
    return this.wait(() => {
      this.s.contacts = this.s.contacts.filter((c) => c.id !== id);
    }, -100);
  }

  history({ limit = 50 }: { limit?: number }) {
    return this.wait((): Visit[] => this.s.visits.slice(0, limit).map((v) => ({ ...v })), -100);
  }

  recordVisit({ location, title }: { location: string; title: string }) {
    return this.wait(() => {
      if (this.s.visits[0]?.location === location) this.s.visits.shift();
      this.s.visits.unshift({ location, title, at: iso(this.now) });
      this.s.visits.length = Math.min(this.s.visits.length, 500);
    }, -100);
  }

  setPlanTip({ tip }: { tip: number | null }) {
    return this.wait(() => {
      this.planTip = tip;
    }, -60);
  }

  clearHistory() {
    return this.wait(() => {
      this.s.visits = [];
    }, -100);
  }

  // ---------------------------------------------------------------- settings

  settings() {
    return this.wait(() => ({ ...structuredClone(this.settingsState), apps: [...this.apps] }));
  }

  /**
   * Another network: its own world, kept from the last visit (M8: the playground's names and coins never show on
   * mainnet). The wallet is the same words and password everywhere, with its own addresses and coins on each.
   * `seeded` is an import: the wallet's history there (the fixtures).
   */
  private switchNetwork(network: Network, seeded: boolean): void {
    const from = this.s;
    this.worlds.set(from.network, from);
    this.settingsState.network = network;
    this.plans.clear();
    if (seeded) {
      this.s = this.seed(network, true);
    } else {
      this.s = this.worlds.get(network) ?? emptyState(network, this.now);
      const w = from.wallet;
      if (w && !this.s.wallet) {
        const ids = this.s.ids;
        const receive = ids.address(network);
        const change = ids.address(network);
        this.s.wallet = { ...w, receive, change, changes: [change], inscriptions: ids.address(network) };
      } else if (w && this.s.wallet) {
        const { label, backedUp, phrase, passphrase, quiet } = w;
        Object.assign(this.s.wallet, { label, backedUp, phrase, passphrase });
        if (quiet) this.s.wallet.quiet = true;
        else delete this.s.wallet.quiet;
      }
    }
    this.worlds.set(network, this.s);
    this.s.blockSeconds = CHAIN[network].blockSeconds;
  }

  updateSettings(req: SettingsUpdate) {
    return this.wait(() => {
      const s = this.settingsState;
      if (req.network && req.network !== s.network) {
        const w = this.s.wallet;
        if (req.network === 'mainnet' && w && (!w.backedUp || w.quiet)) {
          fail('denied', 'Back up this wallet before mainnet: check your recovery words and set a password.');
        }
        this.switchNetwork(req.network, false);
        this.emit({ type: 'block', height: this.s.height, at: iso(this.s.tipAt) });
        this.emit({ type: 'wallet' });
        this.emit({ type: 'sites' });
      }
      if (req.endpoints) {
        for (const [k, v] of Object.entries(req.endpoints)) {
          if (!v) continue;
          const domain = v.sitesDomain === undefined ? s.endpoints[k as Network].sitesDomain : sitesDomain(v.sitesDomain);
          s.endpoints[k as Network] = { ...v, ...(domain !== undefined ? { sitesDomain: domain } : {}) };
        }
      }
      if (req.fees) s.fees = { ...s.fees, ...req.fees };
      if (req.advanced !== undefined) s.advanced = req.advanced;
      if (req.appearance) s.appearance = { ...s.appearance, ...req.appearance };
      if (req.lockAfterMinutes !== undefined) s.lockAfterMinutes = req.lockAfterMinutes;
      if (req.confirmAbove !== undefined) s.confirmAbove = req.confirmAbove;
      if (req.tip !== undefined) s.tip = req.tip;
      this.emit({ type: 'settings', settings: structuredClone(s) });
      return structuredClone(s);
    }, -60);
  }

  checkEndpoint({ role, url }: { role: EndpointRole; url: string }) {
    return this.wait((): EndpointStatus => {
      if (!/^https?:\/\/[^\s/]+/.test(url)) return { role, url, ok: false, height: null, latencyMs: null, error: 'Not an http(s) URL' };
      return { role, url, ok: true, height: this.s.height, latencyMs: 40 + (url.length % 50), error: null };
    }, 300);
  }

  /** For the console and screenshot scripts. */
  get state(): MockState {
    return this.s;
  }
}

/** The bytes a base64 string holds: its padding is not a byte. */
function base64Bytes(b64: string): number {
  const t = b64.replace(/\s+/g, '');
  return Math.floor((t.length * 3) / 4) - (t.endsWith('==') ? 2 : t.endsWith('=') ? 1 : 0);
}

/** A DNS label: letters, digits and hyphens, not at either end. */
const hostLabel = (l: string): boolean => /^[a-z0-9-]{1,63}$/.test(l) && !l.startsWith('-') && !l.endsWith('-');

/**
 * A domain for site hosts as the core takes it (src-tauri settings.rs): a hostname with a dot, lowercase, no scheme,
 * port or path; "" or null clears it.
 */
function sitesDomain(value: string | null): string | null {
  const d = (value ?? '').trim().replace(/\.$/, '').toLowerCase();
  if (!d) return null;
  if (d.length > 200 || !d.includes('.') || !d.split('.').every(hostLabel)) {
    fail('invalid', `"${d}" isn't a domain for site hosts: a name like sites.example, without https:// or a path.`);
  }
  return d;
}

/** vsize of a taproot key-path transaction. */
function vsizeOf(inputs: number, outputs: number, extra = 0): number {
  return Math.ceil(10.5 + 57.5 * inputs + 43 * outputs + extra);
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** FNV-1a: enough to recognize a file that is already on-chain. */
function hash(b: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) {
    h ^= b[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + b.length;
}

function sortTree<T>(files: Record<string, T>): Record<string, T> {
  const keys = Object.keys(files).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a < b ? -1 : 1));
  return Object.fromEntries(keys.map((k) => [k, files[k]!]));
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A template's files with the site's own title: the text of index.html's first <title>, as ni-core writes it for a
 * new site (so the window and What's New say "Maya's Corner", not the template's).
 */
function titled(files: Record<string, Blob>, title: string): Record<string, Blob> {
  const index = files['index.html'];
  if (!index) return files;
  const html = dec.decode(index.body).replace(/(<title[^>]*>)[^<]*(<\/title>)/i, (_m, a: string, b: string) => a + escapeHtml(title) + b);
  return { ...files, 'index.html': blob('index.html', html) };
}

/** The text of a page's <title>: the entities people write there, back to characters. */
function unescapeHtml(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

/** Levenshtein distance, for names one letter away. */
function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

/** The mock with options from the page's URL: ?mock=fresh, ?mock=manual, ?mock=fast, ?mock=boxed (comma-separated). */
export function mockFromLocation(loc: Location = location, more: Pick<MockOptions, 'extend'> = {}): MockBackend {
  const opts = new URLSearchParams(loc.search).get('mock')?.split(',') ?? [];
  const net = new URLSearchParams(loc.search).get('network') as Network | null;
  let theme: Settings['appearance']['theme'] | undefined;
  try {
    const t = localStorage.getItem('ni.theme');
    if (t === 'light' || t === 'dark' || t === 'system') theme = t;
  } catch {
    theme = undefined;
  }
  return new MockBackend({
    ...(theme ? { theme } : {}),
    fresh: opts.includes('fresh'),
    blockMs: opts.includes('manual') ? 0 : 15_000,
    latencyMs: opts.includes('fast') ? 0 : 120,
    tips: opts.includes('tip'),
    boxed: opts.includes('boxed'),
    ...(net ? { network: net } : {}),
    ...more,
  });
}

/** A plan's money, as the core keeps it with an operation (ni-core plan.rs, Money::of). */
function moneyOf(plan: Plan): NonNullable<Operation['money']> {
  const payments = plan.txs.flatMap((tx) => tx.outputs).filter((o) => o.kind === 'payment');
  const to = payments[0]?.address;
  return { spent: plan.fees.total, fee: plan.fees.network, paid: payments.reduce((n, o) => n + o.value, 0), ...(to ? { to } : {}) };
}
