// ni-desktop-ui — the seam between the interface and the core. Every screen talks to one `Backend`. mock.ts implements
// it in the browser; the Tauri app implements it with one command per method over ni-core (invoke.ts maps them), and
// the web playground can do the same over HTTP.
//
// The shapes are what the Rust core returns: serde `rename_all = "camelCase"`, amounts as integer litoshis, times as
// RFC 3339 strings in UTC, ids as strings, optional fields left out (Option<T> with skip_serializing_if) unless a
// field is typed `| null`, which is always present. Every method takes at most one request object, so a Tauri
// command is `fn <snake_case_method>(req: Request)` and the call is `invoke("<snake_case_method>", { req })`.
// Errors reject with a BackendErrorShape.

// ---------------------------------------------------------------- primitives

export type Network = 'mainnet' | 'testnet' | 'regtest' | 'playground' | 'custom';

/** Networks offered in the UI: Litecoin Mainnet and Custom servers. */
export const NETWORKS: readonly Network[] = ['mainnet', 'custom'];

/** Integer litoshis: 1 LTC = 100,000,000. Never a fraction. */
export type Litoshis = number;
/** Litoshis per virtual byte. */
export type FeeRate = number;
/** RFC 3339 in UTC, e.g. "2026-10-31T09:41:07Z". */
export type Timestamp = string;
/** 64 lowercase hex characters. */
export type Txid = string;
/** `<txid>i<n>`: inscription n of a reveal transaction. */
export type InscriptionId = string;
/** `<txid>:<vout>` */
export type Outpoint = string;
/** bech32: ltc1… on mainnet, tltc1… on testnet, rltc1… on regtest and the playground. */
export type Address = string;

export type PlanId = string;
export type OperationId = string;
/** A site's id in the app: stable from the first draft, before the site has a root inscription. */
export type SiteId = string;
export type AgentId = string;
export type RequestId = string;

// ---------------------------------------------------------------- plans (docs/APP.md, "One way to spend")

export type PlanKind =
  | 'name.claim'
  | 'name.set'
  | 'name.transfer'
  | 'site.publish'
  | 'site.restore'
  | 'ring.create'
  | 'ring.update'
  | 'inscribe'
  | 'send'
  /** Moving an inscription that isn't a name (a site, a webring, any other) to an address. */
  | 'transfer'
  | 'recover'
  /** A `sign` op: an entry in a site's guestbook, anonymous or as one of this wallet's names. */
  | 'guestbook.sign'
  /** A `guestbook` op: the rules of a site's guestbook (who may sign, the entries hidden), by its holder. */
  | 'guestbook.rules'
  /** Minting a rune once: one transaction with a mint runestone. */
  | 'rune.mint'
  /** Sending runes to an address: one transaction whose runestone gives the amount to the recipient, the rest back. */
  | 'rune.send'
  /** Etching a new rune, as `ord wallet batch` does: a commit, then after it matures a reveal that etches it. */
  | 'rune.etch'
  /** The Market's kinds, which the CLI and agents plan (ni-core market.rs): a purchase, a sale put up, and a sale
   *  ended, which is also a thing taken home from its sale box (planMarketHome). */
  | 'market.buy'
  | 'market.list'
  | 'market.stop'
  /** A coin of money split into several of the wallet's own (planSplit): only the fee leaves the wallet. */
  | 'split'
  /** A message signed with one of the wallet's keys (BIP-322, planSignMessage): no transaction; confirm gives the
   *  signature (Operation.signature). An agent never signs one by itself. */
  | 'message.sign';

/** The kinds an allowance can let an agent do by itself, as the editor offers them. Etching and the Market's kinds
 *  aren't offered yet: an agent asks for each of those until the owner says otherwise. Signing a message never is:
 *  only the person signs (ni-core's allowance.rs). */
export const PLAN_KINDS: readonly PlanKind[] = [
  'name.claim', 'name.set', 'name.transfer', 'site.publish', 'site.restore', 'ring.create', 'ring.update', 'inscribe',
  'send', 'transfer', 'recover', 'guestbook.sign', 'guestbook.rules', 'rune.mint', 'rune.send', 'split',
];

export interface PlanInscription {
  /** Its position in the reveal: inscription `i<index>`. */
  index: number;
  /** Its id once the reveal is in a block (ni-core knows it from the plan: the reveal's txid and the index). */
  id?: InscriptionId;
  /** The tree path, for a site's files. */
  path?: string;
  contentType: string;
  /** The body's size as inscribed (after compression). */
  bytes: number;
  /** The inscription it is a child of: a name's registration, a site root, a ring. */
  parent?: InscriptionId;
  /** The NI op it carries (docs/PROTOCOL.md, Ops). */
  op?: 'name' | 'set' | 'commit' | 'ring' | 'sign' | 'guestbook';
  /** The file's size before compression; `bytes` is its body as inscribed. */
  rawBytes?: number;
  /** ord's content-encoding tag (9), when the body is compressed. */
  encoding?: 'br' | 'gzip';
  /** The CBOR metadata's size (tag 5), apart from the body. */
  metadataBytes?: number;
  /** ord's pointer (tag 2): the sat offset in its output, when it isn't the first. */
  pointer?: number;
}

export interface PlanInput {
  outpoint: Outpoint;
  value: Litoshis;
  address: Address;
  /** coin: spendable funds; parent: an inscription spent so its child counts; commit: the commit output. */
  kind: 'coin' | 'parent' | 'commit';
}

export interface PlanOutput {
  address: Address;
  value: Litoshis;
  /**
   * postage: an output holding inscriptions or runes; payment: to someone else; commit: spent by the reveal;
   * runestone: what a rune mint or send says (no value); tip: a gift to The New Internet the person added.
   */
  kind: 'postage' | 'change' | 'tip' | 'payment' | 'commit' | 'runestone';
}

export interface PlanTx {
  role: 'commit' | 'reveal' | 'send';
  /** Its txid, as signed: a plan made again has new ones (the audit log shows both). */
  txid?: Txid;
  vsize: number;
  fee: Litoshis;
  inputs: PlanInput[];
  outputs: PlanOutput[];
}

export interface PlanFees {
  network: Litoshis;
  /** New postage: the value that sits with new inscriptions (it stays yours, but it isn't spendable). */
  postage: Litoshis;
  /** A tip, when the person added one: a gift to The New Internet, never added by itself. 0 otherwise. */
  tip: Litoshis;
  /** About what the tip is in US dollars: only where coins are real money and a price source answered. */
  tipUsd?: number;
  /** What leaves the spendable balance: network + postage + tip, and a payment's amount (in the outputs). */
  total: Litoshis;
}

/** What a plan pays besides the network and a send's recipient: one output of one of its transactions. */
export interface PlanPayment {
  kind: 'tip';
  address: Address;
  amount: Litoshis;
  /** Which of the plan's transactions pays it (an index into `txs`), and which of its outputs. */
  tx: number;
  vout: number;
}

/**
 * The exact transactions of a spend, unsigned. `summary[0]` is the headline ("Claim zed.ltc"), the rest are plain
 * sentences for the review sheet. A plan expires when its coins or the chain change, or at `expiresAt`. It is
 * ni-core's JSON as agents get it too, less what the interface doesn't read (an inscription's id and body, a
 * transaction's txid, fees.payment).
 */
export interface Plan {
  id: PlanId;
  kind: PlanKind;
  network: Network;
  summary: string[];
  feeRate: FeeRate;
  inscriptions: PlanInscription[];
  /** Files already on-chain that the new version points at instead of inscribing again. */
  reused: { path: string; id: InscriptionId }[];
  txs: PlanTx[];
  fees: PlanFees;
  /** What it pays besides the network and a send's recipient: a tip, when the person added one. */
  payments?: PlanPayment[];
  /** Blocks until it is done: in a block. */
  blocks: number;
  expiresAt?: Timestamp;
  /** The coins were picked by hand (coin control), not by the wallet. */
  pickedByHand?: boolean;
  /** The wallet account it spends from (WalletInfo.account): only that account confirms it. Absent: 0. */
  account?: number;
}

// ---------------------------------------------------------------- operations (the journal, Activity)

export type OperationState =
  | 'planned'
  | 'signed'
  | 'committed'
  | 'revealed'
  | 'confirmed'
  | 'final'
  | 'failed'
  | 'stuck';

export interface Operation {
  id: OperationId;
  kind: PlanKind;
  state: OperationState;
  /** In the order sent: commit, then reveal (twice over for a first publish). */
  txids: Txid[];
  name?: string;
  site?: SiteId;
  finalHeight?: number;
  error?: string;
  /** What it did with money, from the plan it was confirmed from (none for one the `ni` CLI wrote). */
  money?: OperationMoney;
  /** A message signed (message.sign): its BIP-322 signature, base64, as UniSat's signMessage gives it. */
  signature?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** An operation's money: what left the wallet's spendable coins, the network's part, and what a payment brought whom. */
export interface OperationMoney {
  spent: Litoshis;
  fee: Litoshis;
  paid: Litoshis;
  to?: Address;
}

export interface OperationStep {
  state: OperationState;
  at: Timestamp;
  height: number | null;
  note: string | null;
}

export interface OperationDetail {
  operation: Operation;
  /** The plan it was confirmed from, while the journal keeps it. */
  plan: Plan | null;
  steps: OperationStep[];
  /** The agent that asked for it, if one did. */
  agentId: AgentId | null;
  /** An etching whose commit is maturing: where it is, and when its reveal goes out. */
  etch: EtchWait | null;
}

// ---------------------------------------------------------------- chain status

export type EndpointRole = 'ord' | 'esplora' | 'rpc' | 'indexer' | 'faucet';

export interface EndpointStatus {
  role: EndpointRole;
  url: string;
  ok: boolean;
  height: number | null;
  latencyMs: number | null;
  error: string | null;
}

/** Fee rates for a block soon (fast), in about 2 blocks (normal) and in about 6 (slow). */
export interface FeeEstimates {
  slow: FeeRate;
  normal: FeeRate;
  fast: FeeRate;
  minimum: FeeRate;
}

export interface ChainStatus {
  network: Network;
  /** The chain tip. */
  height: number;
  /** What ord and the NI index have read. */
  indexedHeight: number;
  tipAt: Timestamp;
  /** The average block interval: 150 on Litecoin, shorter on the playground. */
  blockSeconds: number;
  sync: 'synced' | 'syncing' | 'offline';
  endpoints: EndpointStatus[];
  /** Operations not yet final or failed. */
  inFlight: number;
  fees: FeeEstimates;
  /** The core's version. */
  version: string;
  /**
   * Where a tip goes on this network. Absent where the project has no tip address: nothing can be tipped there, and
   * the interface offers none.
   */
  tipAddress?: Address;
  /** A demo made up in the browser (the mock): nothing it shows is on a real explorer or mirror, so nothing links out. */
  demo?: boolean;
  /**
   * Mainnet only: what 1 LTC is worth in US dollars, and when that was read, so every real-money review can say what a
   * spend is worth ("about $0.01"). Absent when no price source answers, and on every network of play coins.
   */
  price?: { usd: number; at: Timestamp };
}

// ---------------------------------------------------------------- wallet

export interface Balance {
  /**
   * Plain coins, not frozen, that a spend can use: confirmed ones, and the wallet's own change on its way back
   * (`settling`), which the core trusts the way Bitcoin Core trusts its own change. A spend never takes more off it
   * than its plan's total.
   */
  spendable: Litoshis;
  /** Coins from elsewhere, not in a block yet. */
  unconfirmed: Litoshis;
  /** Postage in outputs that hold inscriptions or runes. */
  inscribed: Litoshis;
  /** Plain coins frozen by hand. */
  frozen: Litoshis;
  /** Plain coins an app's purchase this wallet signed spends, until it is sent, released or 30 minutes on. */
  held?: Litoshis;
  /** The part of `spendable` that is this wallet's own change, not in a block yet: "0.0317 settling". */
  settling?: Litoshis;
}

export interface WalletInfo {
  id: string;
  label: string;
  network: Network;
  locked: boolean;
  receiveAddress: Address;
  /**
   * Where inscriptions come in, apart from coins (`receiveAddress`), so a payment never spends one by accident. Absent:
   * the receive address takes both.
   */
  inscriptionAddress?: Address;
  balance: Balance;
  /** The recovery words were checked: when it was made, or later (markBackedUp). */
  backedUp: boolean;
  /**
   * false: made by the name-first setup (CreateWalletRequest.quiet) and no password set yet, so Lock and the lock
   * after idle time wait for one (setPassphrase). Absent: it has one.
   */
  hasPassphrase?: boolean;
  /** Where the keys are: the OS keychain (desktop) or sealed in the browser (the web playground). */
  keystore: 'keychain' | 'browser' | 'file';
  createdAt: Timestamp;
  /**
   * The account in use: more wallets from the same recovery phrase (m/86'/coin'/N'), each with its own coins,
   * inscriptions, names, sites, tokens, history, agents' allowances and connected sites. Absent (an older backend): one
   * account.
   */
  account?: number;
  accountName?: string;
  /** Every account of the wallet, the one in use marked. */
  accounts?: Account[];
}

/** One of the wallet's accounts. */
export interface Account {
  /** BIP-44's account number: m/86'/coin'/index'. */
  index: number;
  name: string;
  /** The one in use. */
  current: boolean;
  /** The recovery phrase's first account, the wallet as it was made. */
  first: boolean;
  /** Where its coins come in on this network. */
  address: Address;
}

export interface NewPhrase {
  /** Names this phrase until it is confirmed with createWallet; it is shown once. */
  draftId: string;
  words: string[];
}

export interface CreateWalletRequest {
  draftId: string;
  network: Network;
  label?: string;
  /** Seals the phrase where there is no keychain (the browser). */
  passphrase?: string;
  /**
   * The name-first setup, on the playground only (refused elsewhere): the words aren't shown yet and there is no
   * passphrase. The core seals the keys with a key of its own, kept in the system keychain (the browser: its own
   * store) until setPassphrase; the wallet starts with `backedUp` and `hasPassphrase` false, and the app reminds the
   * person to back it up. Mainnet needs both done first.
   */
  quiet?: boolean;
}

export interface ImportWalletRequest {
  phrase: string;
  network: Network;
  label?: string;
  passphrase?: string;
  /** BIP86's account (m/86'/coin'/account'): 0 unless the phrase used another one elsewhere. */
  account?: number;
}

export interface Coin {
  outpoint: Outpoint;
  value: Litoshis;
  address: Address;
  /** null while unconfirmed. */
  height: number | null;
  /** inscribed and rune coins are never spent by accident: only as a parent, or picked by hand in Details. */
  kind: 'plain' | 'inscribed' | 'rune';
  inscriptions: InscriptionId[];
  runes: { name: string; amount: string }[];
  frozen: boolean;
  /** held for an app's purchase this wallet signed */
  held?: boolean;
  /** in a sale box of the wallet's after a purchase that didn't go through: still for sale and the person's, never
   *  money; planMarketHome brings it back */
  boxed?: boolean;
  label: string | null;
}

export interface HeldInscription {
  id: InscriptionId;
  number: number;
  contentType: string;
  bytes: number;
  outpoint: Outpoint;
  value: Litoshis;
  height: number | null;
  parent: InscriptionId | null;
  /** What it is to the app. */
  role: 'name' | 'site' | 'version' | 'file' | 'ring' | 'other';
  /** "alice.ltc", "Home page", "Home page v3", "img/me.gif" */
  label: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------- names

/** A name this wallet holds or is claiming. */
export interface Name {
  name: string;
  /** claiming: sent, not yet in a block. registered: in a block, so it is this wallet's (a name's first inscription
   * holds it for good). */
  state: 'claiming' | 'registered';
  registrationId: InscriptionId;
  owner: Address;
  /** The site root it points at (from its newest `set`). */
  site: InscriptionId | null;
  /** From its newest `set`: ltc, btc, avatar… */
  records: Record<string, string>;
  /** The block of its registration, once it is in one. */
  revealHeight: number | null;
  /** The claim in flight, if any. */
  operationId: OperationId | null;
  updatedAt: Timestamp;
}

export interface NameLookup {
  /** Canonical: trimmed, lowercased. */
  name: string;
  /** claiming and yours: this wallet's. */
  state: 'available' | 'taken' | 'claiming' | 'yours';
  owner?: Address;
  site?: InscriptionId | null;
  registrationId?: InscriptionId;
}

export interface NameEvent {
  kind: 'claim' | 'registered' | 'set' | 'transfer-in' | 'transfer-out';
  height: number | null;
  txid: Txid | null;
  inscriptionId: InscriptionId | null;
  detail: string;
  at: Timestamp;
}

// ---------------------------------------------------------------- sites

export interface SiteVersion {
  /** 1 is the first valid commit. */
  number: number;
  commitId: InscriptionId;
  /** null while the version is not in a block. */
  height: number | null;
  message: string | null;
  rings: InscriptionId[];
  /** path → inscription id, every file of the version. */
  tree: Record<string, InscriptionId>;
  parent: InscriptionId | null;
  at: Timestamp;
  changes: { added: number; changed: number; removed: number };
}

export type SiteSource =
  | { kind: 'template'; template: string }
  | { kind: 'blank' }
  | { kind: 'folder'; path: string; watching: boolean }
  /** Remixed from a version of a site, by its pinned location ("bob.ltc@5/"): the first version's note credits it. */
  | { kind: 'remix'; from: string };

export interface Site {
  id: SiteId;
  /** The root inscription (the router page): null until the first publish. */
  root: InscriptionId | null;
  title: string;
  /** A name of this wallet that points at it. */
  name: string | null;
  head: SiteVersion | null;
  versions: number;
  files: number;
  bytes: number;
  /** Files new, changed or removed since HEAD: what the next publish inscribes. */
  changes: number;
  rings: InscriptionId[];
  source: SiteSource;
  updatedAt: Timestamp;
}

export interface SiteFile {
  path: string;
  contentType: string;
  bytes: number;
  /** Against HEAD. A removed file is listed until the next publish. */
  state: 'new' | 'changed' | 'same' | 'removed';
  /** Its inscription in HEAD. */
  inscriptionId: InscriptionId | null;
}

export interface FileContent {
  path: string;
  contentType: string;
  bytes: number;
  /** UTF-8 text for text files, else null. */
  text: string | null;
  /** base64 for every file. */
  base64: string;
}

export interface UploadFile {
  path: string;
  base64: string;
  contentType?: string;
}

export interface NewSiteRequest {
  title: string;
  from:
    | { kind: 'template'; template: string }
    | { kind: 'blank' }
    /** Desktop: a folder path, watched for changes. Web: the files picked. */
    | { kind: 'folder'; path?: string; files?: UploadFile[] }
    /**
     * Remix: a copy of a version of anyone's site, by its location ("bob.ltc", "bob.ltc@5/"). Its files keep their
     * inscriptions, so the first publish inscribes only what changed; the source records the version, pinned.
     */
    | { kind: 'remix'; from: string };
  /**
   * Webrings the site lists from its first version, GeoCities style: the neighborhood picked, and Newcomers. Their
   * keeper (the playground's ring keeper, for the open rings) adds the site once that version is in a block.
   */
  rings?: InscriptionId[];
}

export interface Template {
  id: string;
  title: string;
  about: string;
  files: number;
  bytes: number;
}

export interface Ring {
  id: InscriptionId;
  title: string;
  members: string[];
  mine: boolean;
  height: number | null;
}

// ---------------------------------------------------------------- inscribe

export interface InscribeFile {
  name: string;
  contentType: string;
  base64: string;
  /** The inscription whose content this one shows (ord's delegate, tag 11): then it needs no content of its own. */
  delegate?: InscriptionId;
}

export interface InscribeRequest {
  files: InscribeFile[];
  /** separate: one output per file (the default); together: one output holds them all, a sat apart. */
  layout?: 'separate' | 'together';
  /** Default: this wallet's receive address. */
  destination?: Address;
  /** Per output. Default: 10,000 litoshis. */
  postage?: Litoshis;
  feeRate?: FeeRate;
  /** auto: brotli when it makes the file smaller. */
  compression?: 'auto' | 'none' | 'br' | 'gzip';
  /** JSON, inscribed as CBOR metadata (tag 5). */
  metadata?: unknown;
  /** Inscriptions this wallet holds; each is spent in the reveal so the new ones are its children. */
  parents?: InscriptionId[];
  /**
   * ord's pointer (tag 2): the sat offset of the first inscription in its output. Default 0; with layout "together"
   * the next ones follow a sat apart.
   */
  pointer?: number;
  /** Coins to pay with (coin control). Default: picked by the wallet. */
  coins?: Outpoint[];
}

// ---------------------------------------------------------------- agents (docs/APP.md, Agents)

export type AgentClient = 'claude-desktop' | 'claude-code' | 'cursor' | 'other';

export interface Agent {
  id: AgentId;
  name: string;
  client: AgentClient;
  status: 'connected' | 'idle' | 'disconnected';
  transport: 'mcp' | 'cli';
  version: string | null;
  firstSeenAt: Timestamp;
  lastSeenAt: Timestamp;
  revoked: boolean;
}

/** auto: confirms by itself within the budget and actions, else asks; ask: every spend asks; block: no spends. */
export type AllowanceMode = 'auto' | 'ask' | 'block';

export interface Allowance {
  agentId: AgentId;
  network: Network;
  mode: AllowanceMode;
  dailyBudget: Litoshis;
  spentToday: Litoshis;
  /** What it may confirm by itself. */
  actions: PlanKind[];
  resetsAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AllowanceUpdate {
  agentId: AgentId;
  network: Network;
  mode: AllowanceMode;
  dailyBudget: Litoshis;
  actions: PlanKind[];
}

export interface AgentRequest {
  id: RequestId;
  agentId: AgentId;
  plan: Plan;
  /** What the agent said it is for. */
  note: string | null;
  /** Why it waits instead of going through (allowance.ts words it the same way). */
  reason: string;
  state: 'waiting' | 'approved' | 'declined' | 'expired';
  createdAt: Timestamp;
  decidedAt: Timestamp | null;
  operationId: OperationId | null;
  /** The site a publish or restore is for. */
  site?: SiteId;
  /** A publish or restore: the version its plan was made on top of. */
  base?: number;
  /**
   * Out of date while it waits: a coin it spends is gone (`coins`), or the site has a newer version than the one it
   * was planned on (`head`, the newest now). Approving it would fail, or undo that version; redoRequest asks the agent
   * to plan it again on what is there now. The core watches every waiting plan's inputs and its site's HEAD.
   */
  stale?: { reason: 'coins' | 'head'; detail: string; head?: number };
  /** redoRequest asked the agent to plan it again, and it hasn't yet. */
  redoing?: boolean;
}

export interface AuditEntry {
  id: string;
  agentId: AgentId;
  at: Timestamp;
  network: Network;
  /** The MCP tool or CLI command: status, name_lookup, plan_publish, confirm… ("allowance" and "decide" for yours). */
  tool: string;
  summary: string;
  /**
   * auto: confirmed within the allowance; approved and declined: by you; refused: blocked by the allowance; changed:
   * you changed its allowance; replanned: its plan was made again (`replan` has both plans' txids). An ask that was
   * decided has the decision as its outcome, not "waiting".
   */
  outcome: 'ok' | 'auto' | 'approved' | 'declined' | 'refused' | 'waiting' | 'error' | 'changed' | 'replanned';
  /** The plan's total, also when it was declined or refused. */
  amount: Litoshis | null;
  operationId: OperationId | null;
  /** Who did it: the agent (absent), or you, in the app (an approval, a decline, an allowance changed). */
  by?: 'agent' | 'you';
  /** The request it belongs to: the ask, its re-plans and the decision share it. */
  requestId?: RequestId;
  /** A plan made again: the old plan's txids, then the new one's. */
  replan?: { from: Txid[]; to: Txid[] };
}

/** How to start `noshi mcp` (`ni mcp` before the rename) on this machine, for the setup snippets. */
export interface AgentSetup {
  command: string;
  args: string[];
  env: Record<string, string>;
}

// ---------------------------------------------------------------- settings

export interface Endpoints {
  ord: string;
  esplora: string | null;
  rpc: string | null;
  indexer: string | null;
  faucet: string | null;
  /** Where "Open on explorer" goes. */
  explorer: string | null;
  /**
   * The domain whose subdomains are sites' own hosts on this network (PROTOCOL.md, Site hosts): Share links go to
   * https://<name's label>.<it>/. null or absent: none yet, so they go to the mirror's /ni/<name>/. In an update,
   * absent leaves it as it is, and null or "" clears it.
   */
  sitesDomain?: string | null;
}

export type FeePreset = 'slow' | 'normal' | 'fast' | 'custom';
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  network: Network;
  endpoints: Record<Network, Endpoints>;
  fees: {
    preset: FeePreset;
    customRate: FeeRate;
    /** Per new inscription output. */
    postage: Litoshis;
    /** Plans above this rate are refused: a guard against typos. */
    maxFeeRate: FeeRate;
  };
  /** Details open everywhere: fee rate, postage, coin control, raw transactions. */
  advanced: boolean;
  appearance: { theme: Theme; unit: 'ltc' | 'lit' };
  lockAfterMinutes: number;
  /**
   * Mainnet: a spend over this many litoshis asks for the passphrase again as it is confirmed (or Touch ID, which the
   * core asks for itself where it can); 0 asks every time. Absent: 1,000,000 (0.01 LTC).
   */
  confirmAbove?: Litoshis;
  /**
   * Desktop: the passphrase is remembered in the system keychain ("Remember on this computer"), so the app unlocks
   * by itself when it starts and `noshi mcp` can confirm by agents' allowances. Absent where there is no keychain.
   */
  rememberPassphrase?: boolean;
  /**
   * The tip added to what you inscribe or mint, in litoshis; 0 (the default) is none. Offered only where the network
   * has a tip address.
   */
  tip: Litoshis;
  /** The sites allowed to see this wallet (Connect), by origin; appAllow with allow false disconnects one. */
  apps?: string[];
}

export interface SettingsUpdate {
  network?: Network;
  endpoints?: Partial<Record<Network, Endpoints>>;
  fees?: Partial<Settings['fees']>;
  advanced?: boolean;
  appearance?: Partial<Settings['appearance']>;
  lockAfterMinutes?: number;
  confirmAbove?: Litoshis;
  /** false forgets a remembered passphrase; remembering one goes through unlock, which has it. */
  rememberPassphrase?: boolean;
  tip?: Litoshis;
}

// ---------------------------------------------------------------- browsing
//
// Visiting never spends and needs no unlocked wallet. A location is what the Go to bar shows: "bob.ltc",
// "bob.ltc/about.html", "bob.ltc@2/" (a version), "bob.ltc@h24100/" (the version at a block), a webring by its number
// ("ring:428"), an inscription id, an address, "about:home", or words to search for. Bookmarks and history stay on
// this computer, per network.

/**
 * What a location is. site: a page of a site (file: any other file of one); name: claimed, with no site yet; free:
 * nobody holds it; ring: a webring's page; inscription: anything else inscribed; address: what an owner holds; search: words; about: the browser's own pages; web: the old web
 * (http and https), which opens in the system's browser.
 */
export type TargetKind =
  | 'site' | 'file' | 'name' | 'free' | 'ring' | 'inscription' | 'address' | 'search' | 'about' | 'web';

/** A location, resolved: what it is, where the bar says it is, and what the browser may offer on it. */
export interface Target {
  kind: TargetKind;
  /** Canonical, for the Go to bar and history: "bob.ltc/about.html", "bob.ltc@2/", "about:new". */
  location: string;
  /** The name, for every kind that has one. */
  name?: string;
  /** The file in the site: "index.html", "about.html". */
  path?: string;
  /** The version is pinned (`@2`, `@h24100`, or a version's own id) rather than the newest. */
  pinned?: boolean;
  /** The page's own <title>, else the site's title. */
  title?: string;
  ids: { registration?: InscriptionId; root?: InscriptionId; commit?: InscriptionId; file?: InscriptionId; ring?: InscriptionId };
  /** Who holds the name, site or ring, by the name they are known by when they have one. */
  owner?: { address: Address; name: string | null };
  /** For a site: the version shown, of how many are in blocks. */
  version?: { number: number; of: number; height: number | null; message: string | null; at: Timestamp };
  /** What a lone inscription says it is (text/html, image/png…): a page of one is shown as a site is. */
  contentType?: string;
  /** The chain it is on when it isn't this one: an inscription only the mirror's proxy knows is Bitcoin's. */
  chain?: 'bitcoin';
  /** path → inscription id: every file of the version shown, for sites. */
  tree?: Record<string, InscriptionId>;
  /** The file asked for isn't in the version shown. */
  missing?: boolean;
  /** Webrings the site belongs to: both list each other. */
  rings?: InscriptionId[];
  /** Yours: a newer version that isn't in a block yet. */
  upcoming?: number;
  /** Yours: changes in the draft that aren't published. */
  changes?: number;
  /** The site's id in this wallet, when it is yours. */
  siteId?: SiteId;
  /** For a site: every version in a block, oldest first (Page Info's Wayback strip). */
  history?: TargetVersion[];
  /** free: names close to it that have sites. */
  nearby?: string[];
  /** address: the names and webrings it holds, and the files it holds apart from any site's (each in a coin of its own). */
  holds?: { names: string[]; rings: InscriptionId[]; files?: InscriptionId[] };
  /** search: the words; about: the page ("home", "new", "rings"); web: the URL. */
  query?: string;
  /**
   * Where the page itself loads, in an origin of its own: on the desktop nisite://<host>/<path>, which the interface
   * shows in the site frame. Absent where pages render in the sandboxed preview (the web demo).
   */
  url?: string;
  /** This wallet holds it. */
  yours: boolean;
  /** This wallet can publish its next version. */
  editable: boolean;
  /** Nobody holds the name: it can be claimed. */
  claimable: boolean;
  /** Blocks the mirror is behind the chain's tip (0 when it has caught up). */
  behind: number;
  /** The block the answer is from. */
  height: number;
}

/** A version of a site, as Page Info's strip lists it. */
export interface TargetVersion {
  number: number;
  commit: InscriptionId;
  height: number | null;
  message: string | null;
  at: Timestamp;
}

/** A file, as the browser loads it: by inscription id, so a copy never goes stale. */
export interface PageFile {
  location: string;
  id: InscriptionId;
  contentType: string;
  bytes: number;
  /** UTF-8 text for text files, else null. */
  text: string | null;
  base64: string;
  /** Your node, the mirror, or this computer's cache (dated by fetchedAt when offline). */
  from: 'node' | 'mirror' | 'cache';
  fetchedAt: Timestamp;
}

/**
 * What a file is for: how the network's files are shelved (the mirror's kinds, GET /ni/api/files). The mirror works
 * a kind out from the type, so any type has one. A `program` is what a machine runs (a console's ROM too); an `op`
 * is a protocol's message (a token's mint, a name, a site's version), kept apart from the files people take to use.
 */
export type FileKind =
  | 'image' | 'code' | 'font' | 'audio' | 'video' | 'model' | 'document' | 'archive' | 'program' | 'text' | 'data' | 'op' | 'other';

/** A file on the network: an inscription with a body of its own. `fetch` reads it by its id. */
export interface FileEntry {
  id: InscriptionId;
  number: number;
  height: number;
  /** The block's timestamp, Unix seconds. */
  time: number;
  /** Its content type as the mirror keeps it: no parameters, lowercase ("image/gif"); "op" for a protocol's message. */
  type: string;
  kind: FileKind;
  /** Its body as inscribed: compressed, when it says an encoding. */
  bytes: number;
}

/** A name, as the mirror lists the network's names: the name, its registration, and when (seconds since 1970). */
export interface NameEntry {
  name: string;
  id: InscriptionId;
  number: number;
  height: number;
  time: number;
}

export interface NamePage {
  names: NameEntry[];
  more: boolean;
}

/** A token on the network: a rune (ord's own index) or an LTC-20 (the mirror's count, as ord20-indexer counts
 *  them). Amounts are exact decimal text in whole tokens. */
export interface TokenEntry {
  standard: 'rune' | 'ltc20';
  /** a rune's spaced name (LITECOIN•MUSIC), an LTC-20's tick (lite) */
  name: string;
  /** a rune's id (block:tx), an LTC-20's deploy inscription */
  id: string;
  symbol: string | null;
  decimals: number;
  /** the most there can ever be */
  supply: string;
  /** how much exists so far */
  minted: string;
  /** how many addresses hold some: LTC-20 only (ord doesn't count a rune's holders) */
  holders: number | null;
  mints: string;
  height: number;
  time: number;
  number: number;
}

export interface TokenPage {
  tokens: TokenEntry[];
  /** where the next page starts, for `cursor` */
  next: string | null;
}

/** What the wallet holds of one token, over all its addresses. */
export interface TokenHeld {
  standard: 'rune' | 'ltc20';
  name: string;
  symbol: string | null;
  amount: string;
  /** LTC-20: how much of it is written into transfers not yet sent */
  transferable: string | null;
}

/** The wallet's tokens; a standard is null when the mirror can't say (no rune index, or no LTC-20 count). */
/**
 * What an app in noshi's frame is answered (docs/APPS.md; the desktop's asks.rs over ni-core's). `app` is always the
 * app's exact origin, as noshi checked its message's. Nothing is answered before the person allows Connect.
 */
/** One of the wallet's accounts as an app sees it: `payment`, where money comes; `ordinals`, where things come. */
export interface AppAccount {
  address: Address;
  /** the x-only key of the address (hex) */
  publicKey: string;
  purpose: 'payment' | 'ordinals';
  addressType: 'p2tr';
}

export interface AppHoldings {
  /** the network the wallet is on, so an app on another can say so */
  network: Network;
  /** where the wallet's things are: a domain bought comes here */
  address: Address;
  /** its two accounts, in the shape ordinals wallets hand a page (sats-connect's getAccounts) */
  accounts: AppAccount[];
  /** money it can spend */
  balance: Litoshis;
  /** the inscriptions it holds */
  things: string[];
  /** every address of its own a thing or a lot is at, besides the accounts */
  thingsAt: Address[];
  /** its coins holding runes, each a lot it could put up */
  lots: { outpoint: Outpoint; rune: string; amount: string }[];
  /** the inscriptions among `things` waiting in a sale box after a purchase that didn't go through */
  boxed?: InscriptionId[];
}

/** Coins to buy with: two small ones in front, the largest of the rest for the price and the network. */
export interface AppPurse {
  ready: boolean;
  /** why not: `confirming`, ready once money of its own on its way is in a block (the two small coins just made, say);
   *  `money`, not enough to pay the price and the network; `coins`, fewer than three coins of money (noshi offers to
   *  make the two small ones: appReady); `held`, some are held for a purchase already signed */
  short?: 'confirming' | 'money' | 'coins' | 'held';
  /** the money it could pay with now: confirmed, and not held for a purchase */
  available: Litoshis;
  front: Outpoint[];
  funds: Outpoint[];
  to: Address;
  change: Address;
}

/** What a thing is sold under: the key of the address it is at, and where the price is paid. */
export interface AppSeller {
  key: string;
  to: Address;
}

/**
 * What the wallet makes of what an app handed it (ni-core app.rs), under the id its sign is asked by. `list` is an
 * LTC-20 listing (`amount`: what the seller gets when it sells; nothing is paid now), `cancel` its end (`fee`: the
 * network's, out of the transfer's own coin); both carry the transfer's `ltc20`, checked against the index, and name
 * it by what it moves ("120 nosh").
 */
export interface AppLook {
  id: string;
  view: {
    does: 'buy' | 'sell' | 'list' | 'cancel' | null;
    things: { id: string; label: string }[];
    amount: Litoshis;
    fee: Litoshis;
    each?: Litoshis | null;
    payments: { to: Address; name: string | null; amount: Litoshis }[];
    ltc20?: { tick: string; amount: string } | null;
    refused: string | null;
  };
}

/** The Market's `inscribe-transfer`, as noshi hands it on: the transfer the app wrote (`body`, `contentType`), which
 *  the wallet inscribes only if it reads to exactly `amount` of `tick`, at `address`, one of its own. */
export interface AppInscribeTransfer {
  app: string;
  tick: string;
  amount: string;
  address: Address;
  contentType: string;
  body: string;
}

export interface TokenHoldings {
  runes: TokenHeld[] | null;
  ltc20: TokenHeld[] | null;
}

/** A rune as ord has it, for minting and sending. Amounts are decimal text in its own units; counts are ord's. */
export interface RuneDetail {
  /** block:tx */
  id: string;
  /** with its spacers (UNCOMMON•GOODS) */
  name: string;
  symbol: string | null;
  divisibility: number;
  /** a mint in the next block counts: its terms are open and its cap isn't reached */
  mintable: boolean;
  /** what one mint gives, when its terms say */
  perMint: string | null;
  /** how many mints there have been, and how many its terms allow */
  mints: string | null;
  cap: string | null;
}

/** An LTC-20 token as the mirror counts it (ord20-indexer's way). Amounts are exact decimal text; `lim` 0 is no limit
 *  per mint. */
export interface Ltc20Token {
  tick: string;
  /** its deploy inscription */
  id: InscriptionId;
  number: number;
  height: number;
  time: number;
  max: string;
  lim: string;
  dec: number;
  minted: string;
  holders: number;
  transfers: number;
  mints: number;
}

/** What the inscription address holds of one LTC-20 token: available to transfer, and written into transfers not sent
 *  yet. */
export interface Ltc20Held {
  tick: string;
  available: string;
  transferable: string;
  total: string;
}

/**
 * A transfer inscription not sent yet. `ready`: counted by the index, to send (step 2); `inscribing`: not in a block
 * yet; `unchecked`: in a block, on a mirror that can't say whether the index counts it, so it isn't sent; `uncounted`:
 * in a block, and the index didn't count it (sending it would move nothing). Only `ready` is sent.
 */
export interface Ltc20Waiting {
  inscription: InscriptionId;
  number: number | null;
  tick: string;
  amount: string;
  state: 'ready' | 'inscribing' | 'unchecked' | 'uncounted';
}

/** The wallet's LTC-20 at the one address its messages speak for: its inscription address. */
export interface Ltc20Wallet {
  address: Address;
  /** the mirror counts LTC-20; without it nothing can be checked first, so nothing is planned */
  counted: boolean;
  balances: Ltc20Held[];
  /** the mirror lists the transfers waiting; without it they are the app's own record, each asked of the mirror */
  listed: boolean;
  transfers: Ltc20Waiting[];
}

/**
 * A new rune, as `noshi rune etch` takes it: its name with spacers (• or . between letters), one character for its
 * symbol, its decimals (0 to 38), what the etcher gets at once, the open mint if anyone may mint it, turbo, and the
 * parents its inscription is a child of. Amounts are decimal text in the rune's own units, the cap a whole number as
 * text.
 */
export interface RuneEtch {
  rune: string;
  symbol?: string;
  divisibility: number;
  premine?: string;
  /**
   * `cap` mints of `amount` each, from block `startHeight` to `endHeight` (not included), and from `startOffset` to
   * `endOffset` blocks after the etching (ord's `+N`); an end left out: no limit.
   */
  mint?: { amount: string; cap: string; startHeight?: number; endHeight?: number; startOffset?: number; endOffset?: number };
  /** takes part in future runestone upgrades (ord's turbo) */
  turbo?: boolean;
  /** the inscription the etching rides on; its name, as text, when there is none */
  file?: { name: string; contentType?: string; base64: string };
  /** inscriptions this wallet holds that the etching's inscription is a child of (ord's batch `parents`) */
  parents?: InscriptionId[];
}

/** A recipient of a rune send: its address, and the amount it gets in the rune's own units. */
export interface RuneRecipient {
  to: Address;
  amount: string;
}

/** An etching's wait (ord's: a named rune is etched by a reveal whose commit is 6 blocks old, the reveal's block
 *  counted): the commit's block, and the block it is 5 deep at, when the reveal goes out. */
export interface EtchWait {
  commitHeight: number | null;
  revealAt: number | null;
}

/** A new site's credits, kept in its root for good (Dublin Core, served at /r/metadata/<root>). */
export interface SiteCredits {
  creator?: string;
  created?: string;
  source?: string;
  rights?: string;
}

/** An LTC-20 message: deploy (max, and lim and dec when wanted), mint or transfer (amt). Amounts as decimal text. */
export type Ltc20Message =
  | { op: 'deploy'; tick: string; max: string; lim?: string; dec?: number }
  /** `repeat`: the same mint inscribed that many times at once, one reveal, each on its own output (UniSat's repeat mint) */
  | { op: 'mint'; tick: string; amt: string; repeat?: number }
  | { op: 'transfer'; tick: string; amt: string };

export interface FilePage {
  files: FileEntry[];
  more: boolean;
}

/** How many files the network has of a type. */
export interface FileType {
  type: string;
  count: number;
}

/** A kind of file: how many the network has, and the fullest of its types (twelve at most). */
export interface FileShelf {
  kind: FileKind;
  count: number;
  types: FileType[];
}

/** What ord says of a file beyond its content: who holds it, where it sits, and what it is a child of. */
export interface FileInfo {
  address: Address | null;
  /** `<txid>:<vout>:<offset>` */
  satpoint: string;
  /** The output's value, in litoshi (sats on Bitcoin). */
  value: number | null;
  parents: InscriptionId[];
  /** When it was inscribed (its block's time), seconds since 1970. */
  time: number | null;
  /** Bitcoin's, when only the mirror's proxy knows it (`value` is then in sats). */
  chain?: 'bitcoin';
}

/** What's New across the network, newest first. */
export interface FeedEntry {
  id: string;
  /** version: a new version, with its note; site: a new site; ring: a site joined a webring. */
  kind: 'version' | 'site' | 'ring' | 'guestbook';
  name: string;
  /** The site's title. */
  title: string | null;
  /** A version's note, a guestbook entry's words. */
  note: string | null;
  version?: number;
  ring?: { id: InscriptionId; title: string };
  /** guestbook: who signed it. */
  from?: string;
  height: number;
  at: Timestamp;
}

/** A member of a webring, or a site asking to join one. */
export interface RingSite {
  /** A live member may have a root even when the mirror omits its version number. */
  site?: InscriptionId;
  name: string;
  title: string | null;
  /** Its newest version; null when the name has no site yet. */
  version: number | null;
  updatedAt: Timestamp | null;
}

/** A webring on the network: its own inscription lists its members, and each member lists it back. */
export interface Webring {
  unavailable?: boolean;
  id: InscriptionId;
  title: string;
  owner: { address: Address; name: string | null };
  /** In the ring's order: sites the ring lists that list it back. */
  members: RingSite[];
  /** Sites that list the ring but that it doesn't list yet: join requests, for its owner to add. */
  requests: RingSite[];
  mine: boolean;
  /** Featured on the start page, GeoCities style. */
  neighborhood: boolean;
  height: number | null;
}

/** A search across the network: names (prefix, then substring), site titles, webrings; a free name last. */
export interface NetworkHit {
  kind: 'site' | 'name' | 'ring' | 'free';
  /** A location: the name, or a webring's number (`ring:428`). */
  location: string;
  title: string;
  detail: string;
}

/** Who may sign a guestbook (PROTOCOL.md, `guestbook`): anyone, only signs that prove a name, or nobody (closed). */
export type GuestbookSigners = 'anyone' | 'names' | 'nobody';

/** An entry of a guestbook: a `sign` op (PROTOCOL.md, `sign`), with its block's height and time. */
export interface GuestbookEntry {
  /** The sign's inscription id. */
  id: string;
  /** The name the sign proves; null: anonymous (the interface writes "Anonymous"). */
  from: string | null;
  /** Plain text, never HTML: up to 280 characters, line feeds allowed. */
  text: string;
  height: number;
  at: Timestamp;
}

/** A site's guestbook as its owner's rules leave it, newest first, a page at a time. */
export interface Guestbook {
  /** The site's root: the guestbook is the site's, not its name's. */
  site: InscriptionId;
  /** The name asked for, or one pointing at the site; null for a site known by its root alone. */
  name: string | null;
  /** The owner's rules, from the newest `guestbook` op (id null: there is none, so the defaults). */
  rules: { id: InscriptionId | null; signers: GuestbookSigners; hide: string[] };
  /** This page of entries, newest first. */
  entries: GuestbookEntry[];
  /** How many entries the rules let through, in all. */
  count: number;
  /** How many they leave out. */
  hidden: number;
  /** Older entries follow: ask again with `before`, the last entry's id. */
  more: boolean;
}

/** The bookmarks folder the browser's personal toolbar shows (View > Show Personal Toolbar). */
export const TOOLBAR_FOLDER = 'Personal Toolbar';

export interface Bookmark {
  id: string;
  /** A name follows its newest version; "bob.ltc@2/" stays on version 2. */
  location: string;
  title: string;
  folder: string | null;
  /** Reports the site's new versions and guestbook entries in What's New > Following. */
  follow: boolean;
  createdAt: Timestamp;
}

/** A recipient in the address book: on this computer only, one book per network, never on-chain. */
export interface Contact {
  id: string;
  label: string;
  address: Address;
  createdAt: Timestamp;
}

export interface Visit {
  location: string;
  title: string;
  at: Timestamp;
}

// ---------------------------------------------------------------- the network view: "Litecoin, live"
//
// netview's JSON (packages/netview, API) field for field, one part per route, and where this wallet's transactions
// that aren't final yet are (crates/ni-core/README.md, The network view). Amounts are litoshis, fee rates lit/vB,
// times Unix seconds. A `| null` field is always there: null is what no server here could tell (listed in `unknown`).

export interface NetworkView {
  network: Exclude<Network, 'custom'>;
  /** A netview answered it whole, or the servers were asked one by one. */
  source: 'netview' | 'servers';
  node: NetNode;
  mempool: NetMempool;
  /** The newest blocks, newest first; null when no server lists them. */
  blocks: NetBlock[] | null;
  index: NetIndex;
  /** This wallet's transactions that aren't final yet, and where each one is. */
  ours: NetOurs[];
  /** What no server here could tell: a part ("mempool") or a field ("node.peers"; "blocks[].size" is every block's). */
  unknown: string[];
  /** The servers that didn't answer, in plain words. */
  problems: string[];
}

/** GET /api/node: the node, its sync and peers (counts: no address is ever read). */
export interface NetNode {
  state: 'synced' | 'syncing' | 'reindexing' | 'starting' | null;
  /** A starting node's own words. */
  message?: string;
  /** 'main', 'test', 'regtest' */
  chain: string | null;
  network: string | null;
  /** "Litecoin Core 0.21.5.8" */
  version: string | null;
  height: number | null;
  headers: number | null;
  /** Percent. */
  sync: number | null;
  reindexing: boolean | null;
  peers: number | null;
  peersIn: number | null;
  peersOut: number | null;
  /** Seconds. */
  uptime: number | null;
  /** Bytes. */
  sizeOnDisk: number | null;
  mweb: { active: boolean; since: number | null; status: string | null } | null;
  tip: { hash: string; height: number; mediantime: number | null } | null;
  updated: number | null;
}

/** A band of the mempool by fee rate; `to` null: and up. */
export interface NetFeeBucket {
  from: number;
  to: number | null;
  txs: number;
  vsize: number;
}

/** GET /api/mempool: what waits to be mined, and the fees now. */
export interface NetMempool {
  txs: number | null;
  vsize: number | null;
  usage: number | null;
  maxUsage: number | null;
  totalFee: number | null;
  /** The lowest fee rate the node accepts. */
  minFee: number | null;
  /** How many blocks it fills. */
  blocks: number | null;
  histogram: NetFeeBucket[] | null;
  /** The next block, as a miner would make it from the mempool now. */
  next: { txs: number; vsize: number; weight: number; fees: number; feeRange: [number, number] | null; medianFee: number | null } | null;
  /** The node's estimatesmartfee for 1, 3 and 6 blocks. */
  estimates: { '1': number | null; '3': number | null; '6': number | null } | null;
  updated: number | null;
  /** This wallet's txids waiting. */
  ours: string[];
}

/** An op in a block, and whether it counts (the NI index's word on it). */
export type NetOp =
  | { kind: 'name'; id: InscriptionId; name: string; counts: boolean }
  | { kind: 'set'; id: InscriptionId; name: string | null; site: InscriptionId | null; counts: boolean }
  /** A site's version; version 1 is a new site. */
  | { kind: 'commit'; id: InscriptionId; root: InscriptionId | null; version: number | null; message: string | null; files: number; counts: boolean }
  /** A new webring, or a ring's new member list (update). */
  | { kind: 'ring'; id: InscriptionId; ring: InscriptionId; update: boolean; title: string | null; members: number; counts: boolean };

/** GET /api/blocks: a block, with MWEB's part and what happened on The New Internet in it. */
export interface NetBlock {
  height: number;
  hash: string;
  prev: string | null;
  time: number;
  mediantime: number | null;
  txs: number | null;
  size: number | null;
  weight: number | null;
  fees: { min: number; max: number; median: number | null; percentiles: number[] | null; avg: number; total: number } | null;
  subsidy: number | null;
  mweb: { kernels: number; inputs: number; outputs: number; pool: number | null; change: number | null } | null;
  ni: {
    inscriptions: number | null;
    inscriptionsMore?: true;
    ops: NetOp[];
    /** The NI index reads this block. */
    active: boolean;
    /** ord or the index hasn't reached it yet. */
    pending: boolean;
    /** Text inscriptions left unread past 200. */
    more: number;
    /** Nothing in it can change (6 blocks deep for names). */
    final: boolean;
    error?: true;
  } | null;
  /** This wallet's txids in it. */
  ours: string[];
}

/** GET /api/index: ord and the NI index, and how far each trails the node; a count an index doesn't keep is null. */
export interface NetIndex {
  ord: { up: boolean; chain: string | null; height: number | null; inscriptions: number | null; runes: number | null; sats: boolean | null; addresses: boolean | null; lag: number | null };
  ni: { up: boolean; chain: string | null; start: number | null; height: number | null; names: number | null; sites: number | null; rings: number | null; ops: number | null; lag: number | null };
  updated: number | null;
}

/** One of this wallet's transactions that isn't final, and where it is. */
export interface NetOurs {
  txid: Txid;
  operation: OperationId;
  kind: PlanKind;
  state: OperationState;
  place: 'mempool' | 'block' | 'unknown';
  height: number | null;
}

// ---------------------------------------------------------------- search, events, errors

export interface SearchResult {
  kind: 'name' | 'site' | 'inscription' | 'operation' | 'coin' | 'address' | 'txid';
  /** The name, site id, inscription id, operation id, outpoint, address or txid. */
  id: string;
  title: string;
  detail: string;
}

export type BackendEvent =
  | { type: 'operation'; operation: Operation }
  | { type: 'block'; height: number; at: Timestamp }
  | { type: 'request'; request: AgentRequest }
  | { type: 'wallet' }
  | { type: 'sites' }
  | { type: 'settings'; settings: Settings }
  /**
   * The network view again, while "Litecoin, live" is open (for two minutes after each `network()` call): on a new
   * block, or when a part changed. `changed` names the parts: node, mempool, blocks, index, ours, problems.
   */
  | { type: 'network'; network: NetworkView; changed: string[] }
  /**
   * The desktop: a frame went to a site's page, by the window's navigation hook, never by the page's word. The hook
   * can't tell the site frame from frames inside it, so the interface takes it as a hint (lib/frames.ts): where the Go
   * to bar says it is ("bob.ltc/about.html"), and the URL in the site's own origin.
   */
  | { type: 'page'; location: string; url: string };

export type BackendErrorCode =
  | 'invalid'
  | 'not-found'
  | 'insufficient-funds'
  | 'expired'
  | 'locked'
  | 'conflict'
  | 'network'
  | 'denied'
  /** The spend needs the passphrase with it: mainnet, over Settings.confirmAbove (confirm and approveRequest). */
  | 'passphrase'
  /** Stop came first (stop): the call gave up. */
  | 'cancelled'
  /** A fee over Settings' highest fee rate. The review shows it on its own, with a slower speed to pick. */
  | 'fee-limit'
  /**
   * A fee over the core's own cap (as Bitcoin Core's maxfeerate and maxtxfee refuse one): 0.1 LTC or 1,000 lit/vB unless
   * raised with `config set maxFee` or --max-fee, which Preferences can't do. Shown like fee-limit, with the core's words.
   */
  | 'fee-cap'
  | 'internal';

export interface BackendErrorShape {
  code: BackendErrorCode;
  message: string;
  /** insufficient-funds: litoshis still missing, for the funding box. */
  short?: Litoshis;
}

// ---------------------------------------------------------------- the interface

export interface Backend {
  // chain
  status(): Promise<ChainStatus>;
  search(req: { query: string; limit?: number }): Promise<SearchResult[]>;
  /**
   * "Litecoin, live": the node, the mempool and fees, the newest blocks with what happened on The New Internet in
   * each, the indexes, and this wallet's transactions among them. The core sends it again as a `network` event while
   * the page is open.
   */
  network(): Promise<NetworkView>;

  // wallet
  wallet(): Promise<WalletInfo | null>;
  newPhrase(): Promise<NewPhrase>;
  createWallet(req: CreateWalletRequest): Promise<WalletInfo>;
  importWallet(req: ImportWalletRequest): Promise<WalletInfo>;
  /** `remember`: keep the passphrase in the system keychain (desktop), as `noshi unlock --remember` does. */
  unlock(req: { passphrase: string; remember?: boolean }): Promise<WalletInfo>;
  lock(): Promise<void>;
  revealPhrase(req: { passphrase: string }): Promise<string[]>;
  markBackedUp(): Promise<void>;
  /**
   * Sets the passphrase of a wallet the name-first setup made without one (`hasPassphrase` false), or changes it, with
   * the current one. The keys are sealed with it from then on.
   */
  setPassphrase(req: { passphrase: string; current?: string }): Promise<WalletInfo>;
  /** Every account of the wallet, the one in use marked. */
  accounts(): Promise<Account[]>;
  /**
   * The next account of the recovery phrase, named: it starts empty and isn't put in use. The passphrase makes its
   * keys; a wallet without one yet (hasPassphrase false) needs none.
   */
  addAccount(req: { name?: string; passphrase?: string }): Promise<Account>;
  /**
   * Puts another account in use, for the window, the terminal and agents. The wallet stays as open as it was; plans
   * waiting for a confirm are forgotten, so a review open on the old account is refused.
   */
  switchAccount(req: { index: number }): Promise<WalletInfo>;
  /** Names an account ('' gives back its default name). */
  renameAccount(req: { index: number; name: string }): Promise<void>;
  receiveAddress(req: { fresh?: boolean }): Promise<Address>;
  coins(): Promise<Coin[]>;
  updateCoin(req: { outpoint: Outpoint; frozen?: boolean; label?: string | null }): Promise<Coin>;
  inscriptions(): Promise<HeldInscription[]>;
  /** The wallet's runes and LTC-20 tokens, looked up at its addresses; never spent from here. */
  tokens(): Promise<TokenHoldings>;
  /** A rune as ord has it, by its name (spacers optional) or its id. */
  runeInfo(req: { rune: string }): Promise<RuneDetail>;
  /** An LTC-20 token as the mirror counts it; null when nobody has deployed the tick. Refused by a mirror that doesn't
   *  count LTC-20. */
  ltc20Token(req: { tick: string }): Promise<Ltc20Token | null>;
  /** The wallet's LTC-20 at its inscription address, and the transfers waiting for their second step. */
  ltc20Wallet(): Promise<Ltc20Wallet>;
  /** Play coins, on the playground only. */
  faucet(): Promise<{ txid: Txid; amount: Litoshis }>;

  // what an app in noshi's frame asks of the wallet (AppHoldings and the rest); never an agent's
  /** Connect's answer: let the app see the wallet, or forget it. */
  appAllow(req: { app: string; allow: boolean }): Promise<void>;
  appConnect(req: { app: string }): Promise<AppHoldings>;
  appCoins(req: { app: string; amount: Litoshis }): Promise<AppPurse>;
  /** Getting ready to buy: the plan that sets two small coins aside in the wallet (a payment to itself), confirmed
   *  with `confirm` like any other; only for a wallet whose purse said `coins`. */
  appReady(req: { app: string; amount: Litoshis }): Promise<Plan>;
  appSeller(req: { app: string; id?: string | null }): Promise<AppSeller>;
  /** Transactions the app hands over (PSBTs, base64) and what it says they are for: what the sheet shows. */
  appLook(req: { app: string; psbts: string[]; intent: unknown }): Promise<AppLook>;
  appCancel(req: { app: string; id: string }): Promise<void>;
  /** The sheet's button: signed as it was shown, or refused; on mainnet over the limit, with the password. */
  appSign(req: { app: string; id: string; passphrase?: string }): Promise<{ psbts: string[]; txid: string | null }>;
  /** The app says a purchase it was handed signed didn't go out: `released` when the chain says none of its coins is
   *  spent (they are the wallet's again, and nothing was paid); otherwise its hold stays. */
  appRelease(req: { app: string; txid: string }): Promise<{ released: boolean }>;
  /** The request that stops a sale the app put up from this wallet (hex). */
  appWithdraw(req: { app: string; terms: string; listing: string }): Promise<{ request: string }>;
  /** The plan that inscribes the LTC-20 transfer an app asks for (AppInscribeTransfer), for the review sheet; the app is
   *  answered with its reveal's inscription and outpoint once it is confirmed. */
  appInscribeTransfer(req: AppInscribeTransfer & { feeRate?: FeeRate }): Promise<Plan>;
  /** Take it home: a thing waiting in its sale box (Coin.boxed) back to the inscription address, by the wallet's key
   *  alone, its fee out of its own coin. `thing`: its inscription id, a name, or the box coin's outpoint; `label`: what
   *  the wallet calls it, for the headline. */
  planMarketHome(req: { thing: string; label?: string; feeRate?: FeeRate }): Promise<Plan>;

  // names
  names(): Promise<Name[]>;
  lookupName(req: { name: string }): Promise<NameLookup>;
  nameHistory(req: { name: string }): Promise<NameEvent[]>;

  // sites
  sites(): Promise<Site[]>;
  site(req: { id: SiteId }): Promise<Site>;
  siteFiles(req: { id: SiteId }): Promise<SiteFile[]>;
  /** A file of the draft, or of a version. */
  readFile(req: { id: SiteId; path: string; version?: number }): Promise<FileContent>;
  writeFile(req: { id: SiteId; path: string; text?: string; base64?: string }): Promise<SiteFile>;
  renameFile(req: { id: SiteId; from: string; to: string }): Promise<void>;
  deleteFile(req: { id: SiteId; path: string }): Promise<void>;
  /** Back to HEAD's files. */
  discardChanges(req: { id: SiteId }): Promise<void>;
  versions(req: { id: SiteId }): Promise<SiteVersion[]>;
  templates(): Promise<Template[]>;
  /** A template's files, to show a picture of it before a site is made from it (New Site). "blank" is the blank page. */
  templateFiles(req: { id: string }): Promise<FileContent[]>;
  createSite(req: NewSiteRequest): Promise<Site>;
  rings(): Promise<Ring[]>;

  // plans: nothing is signed until confirm
  planNameClaim(req: { name: string; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * Several names in one commit and reveal, each in an output of its own. Names already taken are left out and listed
   * in the plan's summary; refused when none is left.
   */
  planNamesClaim(req: { names: string[]; feeRate?: FeeRate }): Promise<Plan>;
  planNameSet(req: { name: string; site: InscriptionId | null; records: Record<string, string>; feeRate?: FeeRate }): Promise<Plan>;
  planNameTransfer(req: { name: string; to: Address; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * A version of a site. `credits`: a new site's, kept in its root for good (refused for a site published already);
   * `aliases`: more paths for files of the site, alias → the path it names, the same inscription in the tree.
   */
  planPublish(req: {
    id: SiteId; message?: string; rings?: InscriptionId[]; pointName?: string; credits?: SiteCredits; aliases?: Record<string, string>;
    feeRate?: FeeRate;
  }): Promise<Plan>;
  planRestore(req: { id: SiteId; version: number; feeRate?: FeeRate }): Promise<Plan>;
  planRingCreate(req: { title: string; members: string[]; feeRate?: FeeRate }): Promise<Plan>;
  planRingUpdate(req: { ring: InscriptionId; title: string; members: string[]; feeRate?: FeeRate }): Promise<Plan>;
  planInscribe(req: InscribeRequest): Promise<Plan>;
  planSend(req: { to: Address; amount: Litoshis | 'all'; feeRate?: FeeRate; coins?: Outpoint[] }): Promise<Plan>;
  /**
   * Any inscription the wallet holds, to an address, as `ord wallet send` does: its whole output, the fee from money
   * only. Refused when its output holds other inscriptions or runes too, unless `withOthers` (they all go); refused
   * for one in a sale box. A name's registration goes as name.transfer, any other as transfer.
   */
  planInscriptionSend(req: { id: InscriptionId; to: Address; withOthers?: boolean; feeRate?: FeeRate; coins?: Outpoint[] }): Promise<Plan>;
  /**
   * A coin of money split into `into` equal coins, or one coin per amount with change back; the coin named, or the
   * largest spendable one. Never a coin holding inscriptions or runes.
   */
  planSplit(req: { coin?: Outpoint; into?: number; amounts?: Litoshis[]; feeRate?: FeeRate }): Promise<Plan>;
  /** A message to sign (BIP-322) with one of the wallet's addresses, its inscription address by default. */
  planSignMessage(req: { message: string; address?: Address }): Promise<Plan>;
  /** Sweeps a stuck commit's coins back. */
  planRecover(req: { operationId: OperationId; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * Sign the Guestbook: a `sign` op for a site (`site`: a name or its root id), anonymous, or as `from`, one of this
   * wallet's names (the sign is then a child of its registration). A guestbook closed to it is refused.
   */
  planSign(req: { site: string; message: string; from?: string; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * The rules of a site's guestbook, by its holder: a `guestbook` op, a child of the site's root. The newest op
   * states every rule: `hide` is the whole list of sign ids and names left out, and what is left out says the same.
   */
  planGuestbookRules(req: { site: string; signers?: GuestbookSigners; hide?: string[]; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * One mint of a rune ord says is open, to the wallet's inscription address with the postage that stays with it; or
   * `repeat` of them, as UniSat's repeat mint: a transaction each (a runestone mints once), each paid from the change
   * of the one before, 24 at once and the rest a block later. Refused past 100, or when fewer mints are left of its
   * cap; those still waiting are never sent once the cap is reached.
   */
  planRuneMint(req: { rune: string; repeat?: number; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * Runes to an address, as `ord wallet send` sends them: `amount` of one rune in its own units, from outputs holding
   * it (never one with an inscription), every other rune on them back to the wallet.
   */
  planRuneSend(req: { rune: string; amount: string; to: Address; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * One rune to several recipients in one transaction, as `ord wallet split` sends it: one runestone with an edict for
   * each, each recipient's amount on an output of its own with its postage, from output 2 in the order given, the rest
   * back to the wallet. Refused as a send is, for any recipient (named by its place: "Recipient 2: …"), and when the
   * runestone would pass 83 bytes (about 10 to 18 recipients, fewer for large amounts).
   */
  planRuneSendBatch(req: { rune: string; recipients: RuneRecipient[]; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * A new rune, etched as `ord wallet batch` etches one: a commit now, and a reveal, signed with it, that goes out by
   * itself once the commit is 5 blocks deep (the operation waits `committed` until then). Refused, before anything is
   * paid, by ord's checks: the name, the supply, the mint's heights and offsets, a parent this wallet doesn't hold.
   */
  planRuneEtch(req: RuneEtch & { feeRate?: FeeRate }): Promise<Plan>;
  /**
   * An LTC-20 message, inscribed at the wallet's inscription address; refused unless the index would count it. A
   * transfer is step 1 of 2: planLtc20Send sends it once it is in a block.
   */
  planLtc20(req: Ltc20Message & { feeRate?: FeeRate }): Promise<Plan>;
  /** A transfer's step 2: a transfer waiting at the inscription address, sent to the recipient. */
  planLtc20Send(req: { inscription: InscriptionId; to: Address; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * Several transfers of one token inscribed at once, as UniSat inscribes several: one commit and one reveal, transfer
   * k alone on output k, each then sent on its own (planLtc20Send). Refused unless the index would count every one:
   * together no more than the inscription address has available.
   */
  planLtc20TransferBatch(req: { tick: string; amounts: string[]; feeRate?: FeeRate }): Promise<Plan>;
  /**
   * Signs and sends a plan; the operation then moves on through `subscribe`. `passphrase`: on mainnet, a spend over
   * Settings.confirmAbove needs it again (else the `passphrase` error).
   */
  confirm(req: { planId: PlanId; passphrase?: string }): Promise<Operation>;
  discardPlan(req: { planId: PlanId }): Promise<void>;

  // activity
  operations(req: { limit?: number }): Promise<Operation[]>;
  operation(req: { id: OperationId }): Promise<OperationDetail>;
  /** Sends a stuck operation's next transaction again. */
  resumeOperation(req: { id: OperationId }): Promise<Operation>;

  // agents
  agents(): Promise<Agent[]>;
  allowances(): Promise<Allowance[]>;
  setAllowance(req: AllowanceUpdate): Promise<Allowance>;
  requests(): Promise<AgentRequest[]>;
  /** As confirm: on mainnet, over Settings.confirmAbove, with the passphrase. An out-of-date request is refused. */
  approveRequest(req: { id: RequestId; passphrase?: string }): Promise<Operation>;
  declineRequest(req: { id: RequestId; reason?: string }): Promise<void>;
  /**
   * Asks the agent to plan an out-of-date request again, on what is there now (its MCP session gets the request back
   * with the reason). The request waits, `redoing`, until the new plan arrives as a `request` event.
   */
  redoRequest(req: { id: RequestId }): Promise<AgentRequest>;
  audit(req: { agentId?: AgentId; limit?: number }): Promise<AuditEntry[]>;
  revokeAgent(req: { id: AgentId }): Promise<void>;
  agentSetup(): Promise<AgentSetup>;

  // browsing: never spends, works locked
  /** Go to's input: what it is, and where the bar says it is. */
  resolve(req: { input: string }): Promise<Target>;
  /** A file's bytes, by location or inscription id, from your node or the mirror; cached by id. */
  fetch(req: { location: string }): Promise<PageFile>;
  /** Stop: what resolve and fetch are loading now gives up (each rejects with `cancelled`), and the requests they had out. */
  stop(): Promise<void>;
  /** What's New: versions with their notes, new sites, ring joins, guestbook entries. */
  feed(req: { before?: number; limit?: number; only?: 'following' | 'rings' }): Promise<FeedEntry[]>;
  /**
   * The network's files, newest first: every one, or a kind's ("image") or a type's ("image/gif"); `before` a file's
   * id. `chain: 'bitcoin'`: Bitcoin's, from the Bitcoin mirror (a network without one answers 'network').
   */
  files(req: { chain?: 'bitcoin'; type?: string; before?: InscriptionId; limit?: number }): Promise<FilePage>;
  /** How many files there are of each type that has any (Bitcoin's with `chain: 'bitcoin'`). */
  fileTypes(req: { chain?: 'bitcoin' }): Promise<FileShelf[]>;
  /** A file's holder and place; null when the network doesn't know the id. */
  fileInfo(req: { id: InscriptionId }): Promise<FileInfo | null>;
  /** The first file inscribed after `time` (seconds), to list files from (`files`' before); null when none was. */
  fileAfter(req: { time: number; chain?: 'bitcoin' }): Promise<InscriptionId | null>;
  /** The network's names, newest first: `before` a registration's id. */
  networkNames(req: { before?: InscriptionId; limit?: number }): Promise<NamePage>;
  /** The network's runes or LTC-20 tokens, newest first: `cursor` the last page's `next`. */
  networkTokens(req: { standard: 'rune' | 'ltc20'; cursor?: string | null }): Promise<TokenPage>;
  /** Whether a frame's way to the old web is asked about (a question, then the system's browser) or refused without
   *  a word: noshi turns it on only while a site is the page on screen. */
  oldWebAsks(req: { on: boolean }): Promise<void>;
  /** Every webring on the network, with its members and join requests. */
  webrings(): Promise<Webring[]>;
  /** A named site with at least one version: never yours, nor one in `not`; within `ring` when given. */
  random(req: { not?: string[]; ring?: InscriptionId }): Promise<string | null>;
  searchNetwork(req: { query: string; limit?: number }): Promise<NetworkHit[]>;
  /** A site's guestbook (`name`: a name or a root id), newest first; `before`, a sign's id, for the page after it. */
  guestbook(req: { name: string; before?: string; limit?: number }): Promise<Guestbook>;
  /** The link that opens a site in any browser, on this network; null where there is none (the demo). */
  shareLink(req: { name: string }): Promise<string | null>;
  bookmarks(): Promise<Bookmark[]>;
  addBookmark(req: { location: string; title: string; folder?: string | null; follow?: boolean }): Promise<Bookmark>;
  updateBookmark(req: { id: string; title?: string; folder?: string | null; follow?: boolean }): Promise<Bookmark>;
  removeBookmark(req: { id: string }): Promise<void>;
  /** The address book, this network's, by label. */
  contacts(): Promise<Contact[]>;
  addContact(req: { label: string; address: Address }): Promise<Contact>;
  updateContact(req: { id: string; label?: string; address?: Address }): Promise<Contact>;
  removeContact(req: { id: string }): Promise<void>;
  /** Places visited, newest first. */
  history(req: { limit?: number }): Promise<Visit[]>;
  recordVisit(req: { location: string; title: string }): Promise<void>;
  clearHistory(): Promise<void>;
  /**
   * The tip for the plan being reviewed: litoshis (0 for none), or null for the setting's. The review sheet sets it
   * before it plans again, and back to null as it closes.
   */
  setPlanTip(req: { tip: number | null }): Promise<void>;

  // settings
  settings(): Promise<Settings>;
  updateSettings(req: SettingsUpdate): Promise<Settings>;
  checkEndpoint(req: { role: EndpointRole; url: string }): Promise<EndpointStatus>;

  /** Operation updates, new blocks, agent requests. Returns the unsubscribe. */
  subscribe(listener: (event: BackendEvent) => void): () => void;
}

/** A rejected backend call, with the core's error code. */
export class BackendError extends Error {
  readonly code: BackendErrorCode;
  readonly short?: Litoshis;

  constructor(shape: BackendErrorShape) {
    super(shape.message);
    this.name = 'BackendError';
    this.code = shape.code;
    if (shape.short !== undefined) this.short = shape.short;
  }

  static from(err: unknown): BackendError {
    if (err instanceof BackendError) return err;
    if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
      return new BackendError(err as BackendErrorShape);
    }
    return new BackendError({ code: 'internal', message: err instanceof Error ? err.message : String(err) });
  }
}
