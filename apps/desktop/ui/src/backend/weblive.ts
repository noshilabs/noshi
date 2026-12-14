// ni-desktop-ui — live web backend: runs the full noshi desktop interface (apps/crash/ui) inside any regular browser.
// Read-only browsing & site mirroring talk to the live Litecoin & Bitcoin mirrors (via same-origin proxy or CORS);
// wallet state, accounts, and every on-chain action (claims, inscriptions, LTC-20, sends, guestbooks, Market, BIP-322)
// delegate to the user's `window.noshi` browser wallet extension — zero private keys ever touch the web page.

import {
  type Account,
  type Agent,
  type AgentRequest,
  type AgentSetup,
  type Allowance,
  type AppHoldings,
  type AppInscribeTransfer,
  type AppLook,
  type AppPurse,
  type AppSeller,
  type AuditEntry,
  type Backend,
  type BackendEvent,
  BackendError,
  type Bookmark,
  type ChainStatus,
  type Coin,
  type Contact,
  type EndpointStatus,
  type FeedEntry,
  type FileContent,
  type FileEntry,
  type FileInfo,
  type FileKind,
  type FilePage,
  type FileShelf,
  type Guestbook,
  type HeldInscription,
  type Ltc20Message,
  type Ltc20Token,
  type Ltc20Wallet,
  type Name,
  type NameEvent,
  type NameLookup,
  type NamePage,
  type NetworkHit,
  type NetworkView,
  type Operation,
  type OperationDetail,
  type PageFile,
  type Plan,
  type PlanKind,
  type Ring,
  type RuneDetail,
  type SearchResult,
  type Settings,
  type SettingsUpdate,
  type Site,
  type SiteFile,
  type SiteVersion,
  type Target,
  type Template,
  type TokenHoldings,
  type TokenPage,
  type Visit,
  type WalletInfo,
  type Webring,
} from './types';

export interface WebLiveConfig {
  mirrorUrl: string;
  btcUrl: string;
  coinsUrl: string;
  marketUrl: string;
  /** Optional ni-netview base URL for `about:network` ("Litecoin, live"). */
  netviewUrl?: string;
  /** Public site mirror origin (e.g. https://litecoin.noshi.info) when serving mirrored sites directly; omitted to use sandboxed preview.html. */
  siteOrigin?: string;
}

interface NoshiExtension {
  requestAccounts(): Promise<string[]>;
  getAccounts(): Promise<string[]>;
  getPublicKey(): Promise<string>;
  getNetwork(): Promise<string>;
  getBalance(): Promise<{ confirmed: number; unconfirmed: number; total: number }>;
  getBitcoinUtxos(cursor?: number, size?: number): Promise<{ txid: string; vout: number; satoshis: number; scriptPk?: string; inscriptions?: { inscriptionId: string }[] }[]>;
  sendBitcoin(toAddress: string, satoshis: number, options?: { feeRate?: number }): Promise<string>;
  sendInscription(toAddress: string, inscriptionId: string, options?: { feeRate?: number }): Promise<string>;
  signMessage(text: string, type?: string): Promise<string>;
  signPsbts(psbtHexs: string[], options?: unknown[]): Promise<string[]>;
  signWithdrawal?(terms: string, listing: string): Promise<string>;
  inscribeTransfer?(tick: string, amount: string): Promise<string>;
  inscribe?(params: {
    kind: 'file' | 'text' | 'name' | 'ltc20';
    contentType: string;
    bodyBase64: string;
    label?: string;
    feeRate?: number;
    postage?: number;
  }): Promise<{ inscription: string; commitTxid: string; revealTxid: string }>;
  mintRune?(params: {
    runeId: string;
    runeName?: string;
    repeat?: number;
    feeRate?: number;
    postage?: number;
  }): Promise<{ txids: string[]; count: number }>;
  etchRune?(params: {
    runeName: string;
    symbol?: string;
    divisibility?: number;
    premine?: string;
    amount?: string;
    cap?: string;
    heightStart?: number;
    heightEnd?: number;
    offsetStart?: number;
    offsetEnd?: number;
    turbo?: boolean;
    contentType?: string;
    bodyBase64?: string;
    feeRate?: number;
    postage?: number;
  }): Promise<{ runeName: string; commitTxid: string; revealTxid: string; matureConfirmations: number }>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
}

const ext = (): NoshiExtension | undefined => (window as unknown as { noshi?: NoshiExtension }).noshi;
const LS_PREFIX = 'noshi-web:';
const nowIso = (): string => new Date().toISOString();
const isoFromSec = (sec: number | null | undefined): string =>
  sec ? new Date(sec * 1000).toISOString() : nowIso();

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function fail(code: BackendError['code'], message: string): never {
  throw new BackendError({ code, message });
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new BackendError({ code: 'network', message: `Mirror answered ${res.status}` });
  return (await res.json()) as T;
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    out += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(out);
}

function textToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

function guessKind(contentType: string): FileKind {
  const mime = contentType.split(';')[0]!.trim().toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('font/')) return 'font';
  if (mime.startsWith('model/')) return 'model';
  if (mime === 'text/html' || mime === 'text/css' || mime.includes('javascript') || mime === 'application/json') return 'code';
  if (mime === 'application/pdf') return 'document';
  if (mime.startsWith('text/')) return 'text';
  return 'other';
}

interface PendingAction {
  plan: Plan;
  run: () => Promise<{ txid?: string; revealTxid?: string; inscription?: string; signature?: string }>;
}

const DEFAULT_SETTINGS: Settings = {
  network: 'mainnet',
  endpoints: {
    litecoin: '',
    bitcoin: '',
    coins: '',
    market: '',
  } as unknown as Settings['endpoints'],
  appearance: { unit: 'ltc' },
  fees: { defaultSpeed: 'normal', postage: 10_000, maxFeeRate: 100 },
  lockAfterMinutes: 15,
  confirmAbove: 10_000_000,
  apps: [],
} as unknown as Settings;

/** Connects the noshi wallet extension from anywhere in the web shell. */
export async function connectWebExtension(): Promise<string[]> {
  const provider = ext();
  if (!provider) {
    fail('denied', 'Install the noshi wallet browser extension to connect your wallet.');
  }
  const accounts = await provider.requestAccounts();
  if (accounts.length > 0) saveJson('connected', true);
  return accounts;
}

export function createWebLiveBackend(config: WebLiveConfig): Backend {
  const listeners = new Set<(event: BackendEvent) => void>();
  const emit = (event: BackendEvent) => {
    for (const fn of listeners) fn(event);
  };

  let abortCtrl: AbortController | null = null;
  let cachedHeight = 0;
  let cachedFees = { fast: 4, normal: 2, slow: 1, minimum: 1 };
  const pendingPlans = new Map<string, PendingAction>();
  const operations: Operation[] = loadJson<Operation[]>('operations', []);
  let tipOverride: number | null = null;
  let cachedSettings: Settings = {
    ...DEFAULT_SETTINGS,
    ...loadJson<Partial<Settings>>('settings', {}),
  };

  const getConnectedAddress = async (): Promise<string | null> => {
    const provider = ext();
    if (!provider) return null;
    try {
      const accs = await provider.getAccounts();
      return accs[0] ?? null;
    } catch {
      return null;
    }
  };

  const requireExt = async (): Promise<{ provider: NoshiExtension; address: string }> => {
    const provider = ext();
    if (!provider) fail('denied', 'Install the noshi wallet browser extension to sign transactions on the web.');
    let accs = await provider.getAccounts();
    if (accs.length === 0) accs = await provider.requestAccounts();
    const address = accs[0];
    if (!address) fail('locked', 'Connect your noshi wallet extension first.');
    return { provider, address };
  };

  const registerPlan = (
    kind: PlanKind,
    summary: string[],
    feeRate: number,
    postage: number,
    networkFee: number,
    extraTotal: number,
    run: PendingAction['run'],
  ): Plan => {
    const id = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const plan: Plan = {
      id,
      kind,
      network: 'mainnet',
      summary,
      feeRate,
      inscriptions: [],
      reused: [],
      txs: [],
      fees: {
        network: networkFee,
        postage,
        tip: tipOverride ?? 0,
        total: networkFee + postage + extraTotal + (tipOverride ?? 0),
      },
      blocks: 1,
    };
    pendingPlans.set(id, { plan, run });
    return plan;
  };

  const mirror = (path: string) => `${config.mirrorUrl}${path}`;
  const btc = (path: string) => `${config.btcUrl}${path}`;
  const coinsApi = (path: string) => `${config.coinsUrl}${path}`;

  // Listen to extension account changes
  ext()?.on?.('accountsChanged', () => emit({ type: 'wallet' }));

  const backend: Backend = {
    async status(): Promise<ChainStatus> {
      const [st, feeRes] = await Promise.all([
        fetchJson<{ height?: number; indexed_height?: number; indexedHeight?: number; tip?: number; time?: number }>(mirror('/ni/api/status')).catch(() => null),
        fetchJson<{ economy?: number; standard?: number; fast?: number }>(`${config.marketUrl}/api/inscribe/fees`).catch(() => null),
      ]);
      const height = st?.height ?? st?.indexed_height ?? st?.indexedHeight ?? cachedHeight;
      if (height > 0) cachedHeight = height;
      if (feeRes?.standard) {
        cachedFees = {
          fast: feeRes.fast ?? Math.max(2, feeRes.standard * 2),
          normal: feeRes.standard,
          slow: feeRes.economy ?? 1,
          minimum: 1,
        };
      }
      return {
        network: 'mainnet',
        height,
        indexedHeight: st?.indexed_height ?? st?.indexedHeight ?? height,
        tipAt: isoFromSec(st?.time),
        blockSeconds: 150,
        sync: st ? 'synced' : 'offline',
        endpoints: [
          { role: 'ord', url: config.mirrorUrl, ok: !!st, height, latencyMs: null, error: null },
        ],
        inFlight: operations.filter((o) => !['final', 'failed'].includes(o.state)).length,
        fees: cachedFees,
        version: '0.1.0-web',
      };
    },

    async search({ query, limit = 12 }): Promise<SearchResult[]> {
      const hits = await backend.searchNetwork({ query, limit });
      return hits.map((h) => ({
        kind: h.kind === 'ring' ? 'ring' : h.kind === 'site' ? 'site' : 'name',
        title: h.title,
        subtitle: h.detail,
        location: h.location,
      })) as unknown as SearchResult[];
    },

    async network(): Promise<NetworkView> {
      const base = (config.netviewUrl ?? '').replace(/\/$/, '');
      const emptyNode: NetworkView['node'] = {
        state: null, chain: 'main', network: 'mainnet', version: null, height: null, headers: null,
        sync: null, reindexing: null, peers: null, peersIn: null, peersOut: null, uptime: null,
        sizeOnDisk: null, mweb: null, tip: null, updated: null,
      };
      const emptyMempool: NetworkView['mempool'] = {
        txs: null, vsize: null, usage: null, maxUsage: null, totalFee: null, minFee: null,
        blocks: null, histogram: null, next: null, estimates: null, updated: null, ours: [],
      };
      const emptyIndex: NetworkView['index'] = {
        ord: { up: false, chain: null, height: null, inscriptions: null, runes: null, sats: null, addresses: null, lag: null },
        ni: { up: false, chain: null, start: null, height: null, names: null, sites: null, rings: null, ops: null, lag: null },
        updated: null,
      };
      if (!base) {
        const st = await backend.status();
        return {
          network: 'mainnet',
          source: 'servers',
          node: { ...emptyNode, state: st.sync === 'synced' ? 'synced' : null, height: st.height },
          mempool: emptyMempool,
          blocks: null,
          index: {
            ...emptyIndex,
            ord: { ...emptyIndex.ord, up: st.sync === 'synced', height: st.indexedHeight, lag: Math.max(0, st.height - st.indexedHeight) },
          },
          ours: [],
          unknown: ['mempool', 'blocks'],
          problems: [],
        };
      }
      const problems: string[] = [];
      const [nodeRes, mempoolRes, blocksRes, indexRes] = await Promise.allSettled([
        fetchJson<NetworkView['node']>(`${base}/api/node`),
        fetchJson<Omit<NetworkView['mempool'], 'ours'>>(`${base}/api/mempool`),
        fetchJson<{ tip?: number; blocks?: Array<Omit<NonNullable<NetworkView['blocks']>[number], 'ours'>> }>(`${base}/api/blocks?count=8`),
        fetchJson<NetworkView['index']>(`${base}/api/index`),
      ]);
      const node = nodeRes.status === 'fulfilled' && nodeRes.value ? nodeRes.value : (problems.push('The Litecoin node status could not be read.'), emptyNode);
      const mempool = mempoolRes.status === 'fulfilled' && mempoolRes.value
        ? { ...mempoolRes.value, ours: [] }
        : (problems.push('The mempool could not be read.'), emptyMempool);
      const blocks = blocksRes.status === 'fulfilled' && Array.isArray(blocksRes.value?.blocks)
        ? blocksRes.value.blocks.map((b) => ({ ...b, ours: [] }))
        : (problems.push('Recent blocks could not be read.'), null);
      const index = indexRes.status === 'fulfilled' && indexRes.value ? indexRes.value : emptyIndex;
      return {
        network: 'mainnet',
        source: 'netview',
        node,
        mempool,
        blocks,
        index,
        ours: [],
        unknown: [],
        problems,
      };
    },

    // ---------------------------------------------------------------- wallet (via window.noshi extension)
    async wallet(): Promise<WalletInfo | null> {
      const provider = ext();
      if (!provider) return null;
      const address = await getConnectedAddress();
      if (!address) return null;
      const bal = await provider.getBalance().catch(() => ({ confirmed: 0, unconfirmed: 0, total: 0 }));
      return {
        id: `ext:${address.slice(0, 12)}`,
        label: 'noshi extension',
        network: 'mainnet',
        locked: false,
        receiveAddress: address,
        inscriptionAddress: address,
        balance: {
          spendable: bal.confirmed,
          unconfirmed: bal.unconfirmed,
          inscribed: 0,
          frozen: 0,
        },
        backedUp: true,
        hasPassphrase: true,
        keystore: 'browser',
        createdAt: nowIso(),
        account: 0,
        accountName: 'Extension',
        accounts: [{ index: 0, name: 'Extension', current: true, first: true, address }],
      };
    },

    async newPhrase() {
      fail('denied', 'Create and back up wallets inside the noshi wallet browser extension.');
    },
    async createWallet() {
      fail('denied', 'Create wallets inside the noshi wallet browser extension.');
    },
    async importWallet() {
      fail('denied', 'Import recovery words inside the noshi wallet browser extension.');
    },
    async unlock() {
      await connectWebExtension();
      const w = await backend.wallet();
      if (!w) fail('locked', 'No account connected in the noshi wallet extension.');
      emit({ type: 'wallet' });
      return w;
    },
    async lock() {
      saveJson('connected', false);
      emit({ type: 'wallet' });
    },
    async revealPhrase() {
      fail('denied', 'Recovery words stay sealed inside the noshi wallet extension (Settings → Show Secret Recovery Phrase).');
    },
    async markBackedUp() {
      return;
    },
    async setPassphrase() {
      fail('denied', 'Change your password inside the noshi wallet extension.');
    },
    async accounts(): Promise<Account[]> {
      const address = await getConnectedAddress();
      return address ? [{ index: 0, name: 'Extension', current: true, first: true, address }] : [];
    },
    async addAccount() {
      fail('denied', 'Add or switch accounts inside the noshi wallet browser extension.');
    },
    async switchAccount() {
      fail('denied', 'Switch accounts inside the noshi wallet browser extension.');
    },
    async renameAccount() {
      fail('denied', 'Rename accounts inside the noshi wallet browser extension.');
    },
    async receiveAddress() {
      const { address } = await requireExt();
      return address;
    },
    async coins(): Promise<Coin[]> {
      const provider = ext();
      const address = await getConnectedAddress();
      if (!provider || !address) return [];
      const utxos = await provider.getBitcoinUtxos(0, 100).catch(() => []);
      return utxos.map((u) => ({
        outpoint: `${u.txid}:${u.vout}`,
        value: u.satoshis,
        address,
        height: cachedHeight || null,
        kind: (u.inscriptions?.length ?? 0) > 0 ? 'inscribed' : 'plain',
        inscriptions: (u.inscriptions ?? []).map((i) => i.inscriptionId),
        runes: [],
        frozen: false,
        label: null,
      }));
    },
    async updateCoin() {
      fail('denied', 'Coin freezing and labels are available in the noshi desktop app.');
    },
    async inscriptions(): Promise<HeldInscription[]> {
      const address = await getConnectedAddress();
      if (!address) return [];
      const owned = await fetchJson<{ files?: { id: string; number?: number; content_type?: string; bytes?: number; height?: number; time?: number }[]; names?: { name: string; id: string; height?: number; time?: number }[] }>(
        mirror(`/ni/api/owner/${encodeURIComponent(address)}`),
      ).catch(() => null);
      if (!owned) return [];
      const out: HeldInscription[] = [];
      for (const n of owned.names ?? []) {
        out.push({
          id: n.id,
          number: 0,
          contentType: 'text/plain;charset=utf-8',
          bytes: n.name.length,
          outpoint: `${n.id.split('i')[0]}:0`,
          value: 10_000,
          height: n.height ?? null,
          parent: null,
          role: 'name',
          label: n.name,
          createdAt: isoFromSec(n.time),
        });
      }
      for (const f of owned.files ?? []) {
        out.push({
          id: f.id,
          number: f.number ?? 0,
          contentType: f.content_type ?? 'application/octet-stream',
          bytes: f.bytes ?? 0,
          outpoint: `${f.id.split('i')[0]}:0`,
          value: 10_000,
          height: f.height ?? null,
          parent: null,
          role: 'file',
          label: f.number ? `#${f.number}` : f.id.slice(0, 12),
          createdAt: isoFromSec(f.time),
        });
      }
      return out;
    },
    async tokens(): Promise<TokenHoldings> {
      const address = await getConnectedAddress();
      if (!address) return { runes: [], ltc20: [] };
      const [rows, addrInfo] = await Promise.all([
        fetchJson<{ balances?: { tick: string; available: string; transferable: string; total: string }[] }>(
          mirror(`/ni/api/ltc20-balances/${encodeURIComponent(address)}`),
        ).catch(() => null),
        fetchJson<{ runes_balances?: [string, string, string | null][] }>(
          mirror(`/address/${encodeURIComponent(address)}`),
        ).catch(() => null),
      ]);
      return {
        runes: (addrInfo?.runes_balances ?? []).map(([name, amount, symbol]) => ({
          standard: 'rune',
          name,
          symbol: symbol ?? null,
          amount: String(amount),
          transferable: null,
        })),
        ltc20: (rows?.balances ?? []).map((b) => ({
          standard: 'ltc20',
          name: b.tick,
          symbol: null,
          amount: b.total,
          transferable: b.transferable,
        })),
      };
    },
    async runeInfo({ rune }): Promise<RuneDetail> {
      const data = await fetchJson<{ id?: string; mintable?: boolean; entry?: { spaced_rune?: string; symbol?: string | null; divisibility?: number; mints?: number; terms?: { amount?: number | null; cap?: number | null } | null } }>(
        mirror(`/rune/${encodeURIComponent(rune)}`),
      );
      if (!data?.id) fail('not-found', `No rune named ${rune}.`);
      return {
        id: data.id,
        name: data.entry?.spaced_rune ?? rune,
        symbol: data.entry?.symbol ?? null,
        divisibility: data.entry?.divisibility ?? 0,
        mintable: Boolean(data.mintable),
        perMint: data.entry?.terms?.amount != null ? String(data.entry.terms.amount) : null,
        mints: data.entry?.mints != null ? String(data.entry.mints) : null,
        cap: data.entry?.terms?.cap != null ? String(data.entry.terms.cap) : null,
      };
    },
    async ltc20Token({ tick }): Promise<Ltc20Token | null> {
      const data = await fetchJson<Ltc20Token>(mirror(`/ni/api/ltc20/${encodeURIComponent(tick.toLowerCase())}`)).catch(() => null);
      return data;
    },
    async ltc20Wallet(): Promise<Ltc20Wallet> {
      const address = (await getConnectedAddress()) ?? '';
      if (!address) return { address: '', counted: true, balances: [], listed: true, transfers: [] };
      const [bal, xfers] = await Promise.all([
        fetchJson<{ balances?: { tick: string; available: string; transferable: string; total: string }[] }>(
          mirror(`/ni/api/ltc20-balances/${encodeURIComponent(address)}`),
        ).catch(() => null),
        fetchJson<{ transfers?: { inscription: string; number: number; tick: string; amount: string }[] }>(
          mirror(`/ni/api/ltc20-transfers/${encodeURIComponent(address)}`),
        ).catch(() => null),
      ]);
      return {
        address,
        counted: true,
        balances: bal?.balances ?? [],
        listed: true,
        transfers: (xfers?.transfers ?? []).map((t) => ({
          inscription: t.inscription,
          number: t.number,
          tick: t.tick,
          amount: t.amount,
          state: 'ready',
        })),
      };
    },
    async faucet() {
      fail('denied', 'Mainnet uses real LTC (no faucet).');
    },

    // ---------------------------------------------------------------- embedded app bridge (via window.noshi)
    async appAllow({ app, allow }) {
      const apps = new Set(cachedSettings.apps ?? []);
      if (allow) apps.add(app);
      else apps.delete(app);
      cachedSettings = { ...cachedSettings, apps: [...apps] };
      saveJson('settings', cachedSettings);
    },
    async appConnect(): Promise<AppHoldings> {
      const { provider, address } = await requireExt();
      const [pub, bal, held] = await Promise.all([
        provider.getPublicKey(),
        provider.getBalance(),
        backend.inscriptions(),
      ]);
      return {
        network: 'mainnet',
        address,
        accounts: [
          { address, publicKey: pub.length === 66 ? pub.slice(2) : pub, purpose: 'payment', addressType: 'p2tr' },
          { address, publicKey: pub.length === 66 ? pub.slice(2) : pub, purpose: 'ordinals', addressType: 'p2tr' },
        ],
        balance: bal.total,
        things: held.map((h) => h.id),
        thingsAt: [address],
        lots: [],
      };
    },
    async appCoins({ amount }): Promise<AppPurse> {
      const { provider, address } = await requireExt();
      const utxos = (await provider.getBitcoinUtxos(0, 200)).slice().sort((a, b) => a.satoshis - b.satoshis);
      const needed = amount + 20_000;
      const behind = utxos.slice(2).reduce((sum, u) => sum + u.satoshis, 0);
      if (utxos.length < 3) return { ready: false, short: 'coins', available: behind, front: [], funds: [], to: address, change: address };
      if (behind < needed) return { ready: false, short: 'money', available: behind, front: [], funds: [], to: address, change: address };
      const funds: string[] = [];
      let sum = 0;
      for (const u of utxos.slice(2).reverse()) {
        if (sum >= needed) break;
        funds.push(`${u.txid}:${u.vout}`);
        sum += u.satoshis;
      }
      return {
        ready: true,
        available: behind,
        front: utxos.slice(0, 2).map((u) => `${u.txid}:${u.vout}`),
        funds,
        to: address,
        change: address,
      };
    },
    async appReady() {
      fail('denied', 'Send yourself two small amounts in the noshi wallet extension to prepare coins for buying.');
    },
    async appSeller(): Promise<AppSeller> {
      const { provider, address } = await requireExt();
      const key = await provider.getPublicKey();
      return { key: key.length === 66 ? key.slice(2) : key, to: address };
    },
    async appLook(): Promise<AppLook> {
      fail('denied', 'On the web, the noshi wallet extension opens its own verification sheet directly.');
    },
    async appCancel() {
      return;
    },
    async appSign() {
      fail('denied', 'Sign Market transactions directly through the noshi wallet extension.');
    },
    async appRelease() {
      return { released: true };
    },
    async appWithdraw({ terms, listing }) {
      const { provider } = await requireExt();
      if (!provider.signWithdrawal) fail('denied', 'Update your noshi wallet extension to stop sales.');
      return { request: await provider.signWithdrawal(terms, listing) };
    },
    async appInscribeTransfer(req: AppInscribeTransfer & { feeRate?: number }) {
      return registerPlan(
        'inscribe',
        [`Inscribe transfer of ${req.amount} ${req.tick}`],
        req.feeRate ?? cachedFees.normal,
        10_000,
        1_200,
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.inscribeTransfer) fail('denied', 'Update your noshi wallet extension.');
          const inscription = await provider.inscribeTransfer(req.tick, req.amount);
          return { inscription, revealTxid: inscription.split('i')[0] };
        },
      );
    },
    async planMarketHome() {
      fail('denied', 'Take It Home is available in the noshi desktop app.');
    },

    // ---------------------------------------------------------------- names
    async names(): Promise<Name[]> {
      const address = await getConnectedAddress();
      if (!address) return [];
      const owned = await fetchJson<{ names?: { name: string; id: string; site?: string | null; height?: number; time?: number }[] }>(
        mirror(`/ni/api/owner/${encodeURIComponent(address)}`),
      ).catch(() => null);
      return (owned?.names ?? []).map((n) => ({
        name: n.name,
        state: 'registered',
        registrationId: n.id,
        owner: address,
        site: n.site ?? null,
        records: {},
        revealHeight: n.height ?? null,
        operationId: null,
        updatedAt: isoFromSec(n.time),
      }));
    },
    async lookupName({ name }): Promise<NameLookup> {
      const clean = name.trim().toLowerCase();
      const res = await fetchJson<{ name?: string; id?: string; owner?: string; site?: string | null }>(
        mirror(`/ni/api/name/${encodeURIComponent(clean)}`),
      ).catch(() => null);
      if (!res?.id) return { name: clean, state: 'available' };
      const mine = (await getConnectedAddress())?.toLowerCase();
      return {
        name: res.name ?? clean,
        state: mine && res.owner?.toLowerCase() === mine ? 'yours' : 'taken',
        owner: res.owner,
        site: res.site ?? null,
        registrationId: res.id,
      };
    },
    async nameHistory(): Promise<NameEvent[]> {
      return [];
    },

    // ---------------------------------------------------------------- local site drafts (stored in browser)
    async sites(): Promise<Site[]> {
      return loadJson<Site[]>('sites', []);
    },
    async site({ id }): Promise<Site> {
      const found = loadJson<Site[]>('sites', []).find((s) => s.id === id);
      if (!found) fail('not-found', 'Site draft not found.');
      return found;
    },
    async siteFiles({ id }): Promise<SiteFile[]> {
      const files = loadJson<Record<string, FileContent[]>>('site-files', {})[id] ?? [];
      return files.map((f) => ({ path: f.path, contentType: f.contentType, bytes: f.bytes, status: 'added' })) as unknown as SiteFile[];
    },
    async readFile({ id, path }): Promise<FileContent> {
      const files = loadJson<Record<string, FileContent[]>>('site-files', {})[id] ?? [];
      const found = files.find((f) => f.path === path);
      if (!found) fail('not-found', `File ${path} not found.`);
      return found;
    },
    async writeFile({ id, path, text, base64 }): Promise<SiteFile> {
      const all = loadJson<Record<string, FileContent[]>>('site-files', {});
      const list = (all[id] ?? []).filter((f) => f.path !== path);
      const b64 = base64 ?? textToBase64(text ?? '');
      const bytes = text !== undefined ? new TextEncoder().encode(text).length : Math.floor((b64.length * 3) / 4);
      const entry: FileContent = { path, contentType: path.endsWith('.html') ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8', bytes, text: text ?? null, base64: b64 } as unknown as FileContent;
      all[id] = [...list, entry];
      saveJson('site-files', all);
      return { path, contentType: entry.contentType, bytes, status: 'added' } as unknown as SiteFile;
    },
    async renameFile({ id, from, to }) {
      const all = loadJson<Record<string, FileContent[]>>('site-files', {});
      all[id] = (all[id] ?? []).map((f) => (f.path === from ? { ...f, path: to } : f));
      saveJson('site-files', all);
    },
    async deleteFile({ id, path }) {
      const all = loadJson<Record<string, FileContent[]>>('site-files', {});
      all[id] = (all[id] ?? []).filter((f) => f.path !== path);
      saveJson('site-files', all);
    },
    async discardChanges() {
      return;
    },
    async versions(): Promise<SiteVersion[]> {
      return [];
    },
    async templates(): Promise<Template[]> {
      return [
        { id: 'blank', title: 'Blank Page', description: 'One clean HTML page ready to inscribe.', files: 1 } as unknown as Template,
      ];
    },
    async templateFiles(): Promise<FileContent[]> {
      const html =
        '<!doctype html>\n<html>\n<head>\n' +
        '  <meta charset="utf-8">\n' +
        '  <title>My Site</title>\n' +
        '  <meta name="description" content="Published on Litecoin with noshi.">\n' +
        '  <meta property="og:title" content="My Site">\n' +
        '  <meta property="og:description" content="Published on Litecoin with noshi.">\n' +
        '  <!-- Optional custom share image: <meta property="og:image" content="img/cover.png"> -->\n' +
        '</head>\n<body>\n  <h1>Hello from Litecoin</h1>\n</body>\n</html>\n';
      return [{ path: 'index.html', contentType: 'text/html;charset=utf-8', bytes: html.length, text: html, base64: textToBase64(html) } as unknown as FileContent];
    },
    async createSite(req): Promise<Site> {
      const id = `site_${Date.now()}`;
      const site: Site = {
        id,
        title: req.title || 'Untitled site',
        name: null,
        rootId: null,
        version: 0,
        changes: 1,
        updatedAt: nowIso(),
      } as unknown as Site;
      const sites = [...loadJson<Site[]>('sites', []), site];
      saveJson('sites', sites);
      const tpl = await backend.templateFiles({ id: 'blank' });
      const all = loadJson<Record<string, FileContent[]>>('site-files', {});
      all[id] = tpl;
      saveJson('site-files', all);
      return site;
    },
    async rings(): Promise<Ring[]> {
      return [];
    },

    // ---------------------------------------------------------------- plans (verified & signed in window.noshi)
    async planNameClaim({ name, feeRate }) {
      const clean = name.trim().toLowerCase();
      const rate = feeRate ?? cachedFees.normal;
      return registerPlan(
        'name.claim',
        [`Claim ${clean}`, 'Built and signed locally in your noshi wallet extension.'],
        rate,
        10_000,
        Math.ceil(300 * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.inscribe) fail('denied', 'Update your noshi wallet extension to claim names from the web.');
          const res = await provider.inscribe({
            kind: 'name',
            label: clean,
            contentType: 'text/plain;charset=utf-8',
            bodyBase64: textToBase64(clean),
            feeRate: rate,
          });
          return { txid: res.commitTxid, revealTxid: res.revealTxid, inscription: res.inscription };
        },
      );
    },
    async planNamesClaim({ names, feeRate }) {
      if (names.length !== 1) fail('denied', 'Claim one name at a time on the web, or use the noshi desktop app for batch claims.');
      return backend.planNameClaim({ name: names[0]!, feeRate });
    },
    async planNameSet() {
      fail('denied', 'Updating name records is available in the noshi desktop app and CLI.');
    },
    async planNameTransfer({ name, to, feeRate }) {
      const found = await backend.lookupName({ name });
      if (!found.registrationId) fail('not-found', `Name ${name} is not registered.`);
      return backend.planInscriptionSend({ id: found.registrationId, to, feeRate });
    },
    async planPublish({ id, feeRate }) {
      const files = loadJson<Record<string, FileContent[]>>('site-files', {})[id] ?? [];
      const index = files.find((f) => f.path === 'index.html') ?? files[0];
      if (!index) fail('invalid', 'Add an index.html file before publishing.');
      if (files.length > 1) fail('denied', 'Multi-file directory publishing is in the noshi desktop app; single-page HTML sites can publish right here.');
      const rate = feeRate ?? cachedFees.normal;
      return registerPlan(
        'site.publish',
        [`Inscribe ${index.path} (${index.bytes} B)`, 'Signed locally in your noshi wallet extension.'],
        rate,
        10_000,
        Math.ceil((270 + Math.ceil(index.bytes / 4)) * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.inscribe) fail('denied', 'Update your noshi wallet extension to inscribe from the web.');
          const res = await provider.inscribe({
            kind: 'file',
            label: index.path,
            contentType: index.contentType,
            bodyBase64: index.base64,
            feeRate: rate,
          });
          return { txid: res.commitTxid, revealTxid: res.revealTxid, inscription: res.inscription };
        },
      );
    },
    async planRestore() {
      fail('denied', 'Restoring a site version is available in the noshi desktop app.');
    },
    async planRingCreate() {
      fail('denied', 'Creating webrings is available in the noshi desktop app and CLI.');
    },
    async planRingUpdate() {
      fail('denied', 'Updating webrings is available in the noshi desktop app and CLI.');
    },
    async planInscribe(req) {
      const first = req.files[0];
      if (!first) fail('invalid', 'Pick at least one file to inscribe.');
      if (req.files.length > 1) fail('denied', 'Inscribe one file at a time on the web, or use the noshi desktop app for multi-file batches.');
      const rate = req.feeRate ?? cachedFees.normal;
      const bodyBase64 = first.base64;
      const size = Math.floor((bodyBase64.length * 3) / 4);
      const contentType = first.contentType ?? 'application/octet-stream';
      return registerPlan(
        'inscribe',
        [`Inscribe ${first.name} (${size} B)`, 'Signed locally in your noshi wallet extension.'],
        rate,
        req.postage ?? 10_000,
        Math.ceil((270 + Math.ceil(size / 4)) * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.inscribe) fail('denied', 'Update your noshi wallet extension to inscribe from the web.');
          const res = await provider.inscribe({
            kind: contentType.startsWith('text/') ? 'text' : 'file',
            label: first.name,
            contentType,
            bodyBase64,
            feeRate: rate,
            postage: req.postage,
          });
          return { txid: res.commitTxid, revealTxid: res.revealTxid, inscription: res.inscription };
        },
      );
    },
    async planSend({ to, amount, feeRate }) {
      if (amount === 'all') fail('denied', 'Enter an exact LTC amount to send from the web, or send Max inside the noshi wallet extension.');
      const rate = feeRate ?? cachedFees.normal;
      return registerPlan(
        'send',
        [`Send ${amount} litoshis to ${to.slice(0, 12)}…`, 'Signed locally in your noshi wallet extension.'],
        rate,
        0,
        Math.ceil(160 * rate),
        amount,
        async () => {
          const { provider } = await requireExt();
          const txid = await provider.sendBitcoin(to, amount, { feeRate: rate });
          return { txid };
        },
      );
    },
    async planInscriptionSend({ id, to, feeRate }) {
      const rate = feeRate ?? cachedFees.normal;
      return registerPlan(
        'transfer',
        [`Send inscription ${id.slice(0, 12)}… to ${to.slice(0, 12)}…`, 'Signed locally in your noshi wallet extension.'],
        rate,
        0,
        Math.ceil(180 * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          const txid = await provider.sendInscription(to, id, { feeRate: rate });
          return { txid };
        },
      );
    },
    async planSplit() {
      fail('denied', 'Splitting coins is available in the noshi desktop app.');
    },
    async planSignMessage({ message }) {
      return registerPlan(
        'message.sign',
        ['Sign BIP-322 message', 'Nothing moves and nothing is paid.'],
        0,
        0,
        0,
        0,
        async () => {
          const { provider } = await requireExt();
          const signature = await provider.signMessage(message, 'bip322-simple');
          return { signature };
        },
      );
    },
    async planRecover() {
      fail('denied', 'Recovery sweeps are available in the noshi desktop app.');
    },
    async planSign({ site, message, from, feeRate }) {
      const rate = feeRate ?? cachedFees.normal;
      const body = JSON.stringify({ p: 'ni', op: 'sign', site, text: message, ...(from ? { from } : {}) });
      return registerPlan(
        'guestbook.sign',
        [`Sign guestbook on ${site}`, 'Signed locally in your noshi wallet extension.'],
        rate,
        10_000,
        Math.ceil(320 * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.inscribe) fail('denied', 'Update your noshi wallet extension to sign guestbooks on the web.');
          const res = await provider.inscribe({
            kind: 'text',
            label: `Guestbook: ${site}`,
            contentType: 'application/json',
            bodyBase64: textToBase64(body),
            feeRate: rate,
          });
          return { txid: res.commitTxid, revealTxid: res.revealTxid, inscription: res.inscription };
        },
      );
    },
    async planGuestbookRules() {
      fail('denied', 'Guestbook moderation rules are available in the noshi desktop app.');
    },
    async planRuneMint({ rune, repeat = 1, feeRate }) {
      const info = await backend.runeInfo({ rune });
      if (!info.mintable) fail('invalid', `${info.name} is not open for minting.`);
      const count = Math.max(1, Math.min(25, repeat));
      const rate = feeRate ?? cachedFees.normal;
      return registerPlan(
        'rune.mint',
        [`Mint ${info.name}${count > 1 ? ` × ${count}` : ''}`, 'Built and signed locally in your noshi wallet extension.'],
        rate,
        10_000 * count,
        Math.ceil(180 * rate * count),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.mintRune) fail('denied', 'Update your noshi wallet extension to mint Runes on the web.');
          const res = await provider.mintRune({ runeId: info.id, runeName: info.name, repeat: count, feeRate: rate });
          return { txid: res.txids[0] };
        },
      );
    },
    async planRuneSend() {
      fail('denied', 'Send Runes directly from your noshi wallet extension or the desktop app.');
    },
    async planRuneSendBatch() {
      fail('denied', 'Batch Rune sends are available in the noshi desktop app.');
    },
    async planRuneEtch(req) {
      const rate = req.feeRate ?? cachedFees.normal;
      const outputs = req.premine && Number(req.premine) > 0 ? 2 : 1;
      return registerPlan(
        'rune.etch',
        [`Etch Rune ${req.rune}`, 'Commit broadcasts now; reveal matures after 5 blocks in your noshi wallet extension.'],
        rate,
        10_000 * outputs,
        Math.ceil(380 * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.etchRune) fail('denied', 'Update your noshi wallet extension to etch Runes on the web.');
          const res = await provider.etchRune({
            runeName: req.rune,
            symbol: req.symbol,
            divisibility: req.divisibility,
            premine: req.premine,
            amount: req.mint?.amount,
            cap: req.mint?.cap,
            heightStart: req.mint?.startHeight,
            heightEnd: req.mint?.endHeight,
            offsetStart: req.mint?.startOffset,
            offsetEnd: req.mint?.endOffset,
            turbo: req.turbo,
            contentType: req.file?.contentType,
            bodyBase64: req.file?.base64,
            feeRate: rate,
          });
          return { txid: res.commitTxid, revealTxid: res.revealTxid };
        },
      );
    },
    async planLtc20(m: Ltc20Message & { feeRate?: number }) {
      const rate = m.feeRate ?? cachedFees.normal;
      const payload =
        m.op === 'deploy'
          ? JSON.stringify({ p: 'ltc-20', op: 'deploy', tick: m.tick.toLowerCase(), max: m.max, ...(m.lim ? { lim: m.lim } : {}), ...(m.dec !== undefined ? { dec: String(m.dec) } : {}) })
          : JSON.stringify({ p: 'ltc-20', op: m.op, tick: m.tick.toLowerCase(), amt: m.amt });
      return registerPlan(
        'inscribe',
        [`LTC-20 ${m.op} ${m.tick.toLowerCase()}`, 'Signed locally in your noshi wallet extension.'],
        rate,
        10_000,
        Math.ceil(300 * rate),
        0,
        async () => {
          const { provider } = await requireExt();
          if (!provider.inscribe) fail('denied', 'Update your noshi wallet extension to inscribe LTC-20 from the web.');
          const res = await provider.inscribe({
            kind: 'ltc20',
            label: `${m.op} ${m.tick.toLowerCase()}`,
            contentType: 'text/plain;charset=utf-8',
            bodyBase64: textToBase64(payload),
            feeRate: rate,
          });
          return { txid: res.commitTxid, revealTxid: res.revealTxid, inscription: res.inscription };
        },
      );
    },
    async planLtc20Send({ inscription, to, feeRate }) {
      return backend.planInscriptionSend({ id: inscription, to, feeRate });
    },
    async planLtc20TransferBatch() {
      fail('denied', 'Batch LTC-20 transfers are available in the noshi desktop app.');
    },

    async confirm({ planId }): Promise<Operation> {
      const entry = pendingPlans.get(planId);
      if (!entry) fail('not-found', 'That plan expired. Try again.');
      pendingPlans.delete(planId);
      const result = await entry.run();
      const op: Operation = {
        id: `op_${Date.now()}`,
        kind: entry.plan.kind,
        network: 'mainnet',
        state: result.signature ? 'final' : 'revealed',
        summary: entry.plan.summary,
        commitTxid: result.txid ?? null,
        revealTxid: result.revealTxid ?? null,
        inscriptionId: result.inscription ?? null,
        signature: result.signature,
        fees: entry.plan.fees,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      } as unknown as Operation;
      operations.unshift(op);
      saveJson('operations', operations.slice(0, 50));
      emit({ type: 'wallet' });
      return op;
    },
    async discardPlan({ planId }) {
      pendingPlans.delete(planId);
    },
    async operations(): Promise<Operation[]> {
      return [...operations];
    },
    async operation({ id }): Promise<OperationDetail> {
      const found = operations.find((o) => o.id === id);
      if (!found) fail('not-found', 'Operation not found.');
      return { operation: found, plan: null, steps: [], agentId: null, etch: null };
    },
    async resumeOperation() {
      fail('denied', 'Operations signed in the browser extension settle directly on Litecoin.');
    },

    // ---------------------------------------------------------------- local MCP agents (desktop only)
    async agents(): Promise<Agent[]> {
      return [];
    },
    async allowances(): Promise<Allowance[]> {
      return [];
    },
    async setAllowance() {
      fail('denied', 'Local MCP agent allowances require the noshi desktop app or CLI.');
    },
    async requests(): Promise<AgentRequest[]> {
      return [];
    },
    async approveRequest() {
      fail('denied', 'Local MCP agents require the noshi desktop app.');
    },
    async declineRequest() {
      return;
    },
    async redoRequest() {
      fail('denied', 'Local MCP agents require the noshi desktop app.');
    },
    async audit(): Promise<AuditEntry[]> {
      return [];
    },
    async revokeAgent() {
      return;
    },
    async agentSetup(): Promise<AgentSetup> {
      return { command: 'npx', args: ['noshi-app', 'mcp'], env: {} };
    },

    // ---------------------------------------------------------------- live mirroring & browsing
    async resolve({ input }): Promise<Target> {
      abortCtrl?.abort();
      abortCtrl = new AbortController();
      const { signal } = abortCtrl;
      const raw = input.trim();
      const lower = raw.toLowerCase();

      if (lower.startsWith('about:')) {
        return {
          kind: 'about',
          location: lower,
          query: lower.slice(6),
          ids: {},
          yours: false,
          editable: false,
          claimable: false,
          behind: 0,
          height: cachedHeight,
        };
      }
      if (/^https?:\/\//i.test(raw)) {
        return {
          kind: 'web',
          location: raw,
          query: raw,
          ids: {},
          yours: false,
          editable: false,
          claimable: false,
          behind: 0,
          height: cachedHeight,
        };
      }
      if (/^(ltc1|tltc1|rltc1|[LM])[a-zA-Z0-9]{20,}$/.test(raw)) {
        const owned = await fetchJson<{ names?: { name: string }[]; rings?: { id: string }[]; files?: { id: string }[] }>(
          mirror(`/ni/api/owner/${encodeURIComponent(raw)}`),
          signal,
        ).catch(() => null);
        return {
          kind: 'address',
          location: raw,
          ids: {},
          holds: {
            names: (owned?.names ?? []).map((n) => n.name),
            rings: (owned?.rings ?? []).map((r) => r.id),
            files: (owned?.files ?? []).map((f) => f.id),
          },
          yours: false,
          editable: false,
          claimable: false,
          behind: 0,
          height: cachedHeight,
        };
      }
      if (lower.startsWith('ring:')) {
        const ringRef = raw.slice(5);
        const r = await fetchJson<{ id?: string; title?: string; owner?: string }>(
          mirror(`/ni/api/ring/${encodeURIComponent(ringRef)}`),
          signal,
        ).catch(() => null);
        return {
          kind: 'ring',
          location: `ring:${ringRef}`,
          title: r?.title ?? `Ring ${ringRef}`,
          ids: { ring: r?.id },
          owner: r?.owner ? { address: r.owner, name: null } : undefined,
          yours: false,
          editable: false,
          claimable: false,
          behind: 0,
          height: cachedHeight,
        };
      }
      if (/^[0-9a-f]{64}i\d+$/i.test(raw)) {
        const id = lower;
        let info = await fetchJson<{ content_type?: string; address?: string }>(mirror(`/inscription/${id}`), signal).catch(() => null);
        let chain: 'bitcoin' | undefined;
        if (!info) {
          info = await fetchJson<{ content_type?: string; address?: string }>(btc(`/inscription/${id}`), signal).catch(() => null);
          if (info) chain = 'bitcoin';
        }
        const ct = info?.content_type ?? 'application/octet-stream';
        return {
          kind: 'inscription',
          location: id,
          contentType: ct,
          chain,
          ids: { file: id },
          tree: ct.includes('text/html') ? { 'index.html': id } : undefined,
          path: 'index.html',
          owner: info?.address ? { address: info.address, name: null } : undefined,
          yours: false,
          editable: false,
          claimable: false,
          behind: 0,
          height: cachedHeight,
        };
      }

      // Domain / site resolution: e.g. "alice.ltc" or "alice.ltc/about.html"
      const [hostPart = '', ...rest] = raw.replace(/^\/ni\//i, '').split('/');
      const cleanName = hostPart.split('@')[0]!.toLowerCase();
      const path = rest.join('/') || 'index.html';
      if (cleanName.includes('.') && !/\s/.test(cleanName)) {
        const nameRes = await fetchJson<{ id?: string; name?: string; owner?: string; site?: string | null; height?: number }>(
          mirror(`/ni/api/name/${encodeURIComponent(cleanName)}`),
          signal,
        ).catch(() => null);

        if (!nameRes?.id) {
          return {
            kind: 'free',
            location: cleanName,
            name: cleanName,
            ids: {},
            yours: false,
            editable: false,
            claimable: true,
            behind: 0,
            height: cachedHeight,
          };
        }

        const mine = (await getConnectedAddress())?.toLowerCase();
        const yours = Boolean(mine && nameRes.owner?.toLowerCase() === mine);
        if (!nameRes.site) {
          return {
            kind: 'name',
            location: cleanName,
            name: nameRes.name ?? cleanName,
            ids: { registration: nameRes.id },
            owner: nameRes.owner ? { address: nameRes.owner, name: null } : undefined,
            yours,
            editable: yours,
            claimable: false,
            behind: 0,
            height: nameRes.height ?? cachedHeight,
          };
        }

        const siteRes = await fetchJson<{
          root?: string;
          title?: string;
          version?: number;
          versions?: number;
          commit?: string;
          height?: number;
          time?: number;
          message?: string | null;
          files?: Record<string, string>;
          tree?: Record<string, string>;
          rings?: string[];
        }>(mirror(`/ni/api/site/${encodeURIComponent(nameRes.site)}`), signal).catch(() => null);

        const tree = siteRes?.files ?? siteRes?.tree ?? {};
        const resolvedPath = tree[path] ? path : tree[`${path.replace(/\/$/, '')}/index.html`] ? `${path.replace(/\/$/, '')}/index.html` : path;
        const fileId = tree[resolvedPath];
        return {
          kind: 'site',
          location: resolvedPath === 'index.html' ? `${cleanName}/` : `${cleanName}/${resolvedPath}`,
          name: cleanName,
          path: resolvedPath,
          title: siteRes?.title ?? cleanName,
          ids: { registration: nameRes.id, root: nameRes.site, commit: siteRes?.commit, file: fileId },
          owner: nameRes.owner ? { address: nameRes.owner, name: null } : undefined,
          version: siteRes?.version
            ? { number: siteRes.version, of: siteRes.versions ?? siteRes.version, height: siteRes.height ?? null, message: siteRes.message ?? null, at: isoFromSec(siteRes.time) }
            : undefined,
          tree,
          missing: !fileId,
          rings: siteRes?.rings ?? [],
          url: config.siteOrigin ? `${config.siteOrigin}/ni/${encodeURIComponent(cleanName)}/${resolvedPath === 'index.html' ? '' : resolvedPath}` : undefined,
          yours,
          editable: yours,
          claimable: false,
          behind: 0,
          height: siteRes?.height ?? cachedHeight,
        };
      }

      return {
        kind: 'search',
        location: raw,
        query: raw,
        ids: {},
        yours: false,
        editable: false,
        claimable: false,
        behind: 0,
        height: cachedHeight,
      };
    },

    async fetch({ location }): Promise<PageFile> {
      const id = location.trim().toLowerCase();
      let res = await fetch(mirror(`/content/${encodeURIComponent(id)}`));
      if (res.status === 404) {
        res = await fetch(btc(`/content/${encodeURIComponent(id)}`));
      }
      if (!res.ok) fail('not-found', `Could not fetch ${id} (${res.status}).`);
      const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
      const buf = new Uint8Array(await res.arrayBuffer());
      const isText = contentType.startsWith('text/') || contentType.includes('json') || contentType.includes('svg') || contentType.includes('javascript');
      return {
        location,
        id,
        contentType,
        bytes: buf.length,
        text: isText ? new TextDecoder('utf-8', { fatal: false }).decode(buf) : null,
        base64: bytesToBase64(buf),
        from: 'mirror',
        fetchedAt: nowIso(),
      };
    },

    async stop() {
      abortCtrl?.abort();
    },

    async feed({ before, limit = 40 }): Promise<FeedEntry[]> {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (before) qs.set('before', String(before));
      const data = await fetchJson<{ entries?: FeedEntry[]; items?: FeedEntry[] }>(mirror(`/ni/api/new?${qs}`)).catch(() => null);
      return data?.entries ?? data?.items ?? [];
    },

    async files({ chain, type, before, limit = 60 }): Promise<FilePage> {
      const base = chain === 'bitcoin' ? config.btcUrl : config.mirrorUrl;
      const qs = new URLSearchParams({ limit: String(limit) });
      if (type) qs.set('type', type);
      if (before) qs.set('before', before);
      const data = await fetchJson<{ files?: { id: string; number: number; height: number; time: number; type: string; kind?: FileKind; bytes: number }[]; more?: boolean }>(
        `${base}/ni/api/files?${qs}`,
      ).catch(() => null);
      return {
        files: (data?.files ?? []).map((f) => ({
          id: f.id,
          number: f.number,
          height: f.height,
          time: f.time,
          type: f.type,
          kind: f.kind ?? guessKind(f.type),
          bytes: f.bytes,
        })) as FileEntry[],
        more: Boolean(data?.more),
      };
    },

    async fileTypes({ chain }): Promise<FileShelf[]> {
      const base = chain === 'bitcoin' ? config.btcUrl : config.mirrorUrl;
      const data = await fetchJson<{ kinds?: FileShelf[] }>(`${base}/ni/api/files/types`).catch(() => null);
      return data?.kinds ?? [];
    },

    async fileInfo({ id }): Promise<FileInfo | null> {
      let data = await fetchJson<{ address?: string | null; satpoint?: string; value?: number | null; parents?: string[]; timestamp?: number | null }>(
        mirror(`/inscription/${encodeURIComponent(id)}`),
      ).catch(() => null);
      let chain: 'bitcoin' | undefined;
      if (!data) {
        data = await fetchJson<{ address?: string | null; satpoint?: string; value?: number | null; parents?: string[]; timestamp?: number | null }>(
          btc(`/inscription/${encodeURIComponent(id)}`),
        ).catch(() => null);
        if (data) chain = 'bitcoin';
      }
      if (!data) return null;
      return {
        address: data.address ?? null,
        satpoint: data.satpoint ?? '',
        value: data.value ?? null,
        parents: data.parents ?? [],
        time: data.timestamp ?? null,
        chain,
      };
    },

    async fileAfter() {
      return null;
    },

    async networkNames({ before, limit = 60 }): Promise<NamePage> {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (before) qs.set('before', before);
      const data = await fetchJson<NamePage>(mirror(`/ni/api/names?${qs}`)).catch(() => null);
      return data ?? { names: [], more: false };
    },

    async networkTokens({ standard, cursor }): Promise<TokenPage> {
      if (standard === 'rune') {
        const page = cursor ? Number(cursor) : 1;
        const data = await fetchJson<{ entries?: [string, { spaced_rune?: string; symbol?: string | null; divisibility?: number; mints?: number; premine?: number; terms?: { amount?: number | null; cap?: number | null } | null }][]; more?: boolean }>(
          mirror(page > 1 ? `/runes/${page}` : '/runes'),
        ).catch(() => null);
        return {
          tokens: (data?.entries ?? []).map(([id, e]) => ({
            standard: 'rune',
            id,
            name: e.spaced_rune ?? id,
            symbol: e.symbol ?? null,
            divisibility: e.divisibility ?? 0,
            mints: String(e.mints ?? 0),
            cap: e.terms?.cap != null ? String(e.terms.cap) : null,
            perMint: e.terms?.amount != null ? String(e.terms.amount) : null,
            mintable: Boolean(e.terms?.cap && (e.mints ?? 0) < e.terms.cap),
          })) as unknown as TokenPage['tokens'],
          next: data?.more ? String(page + 1) : null,
        };
      }
      const qs = new URLSearchParams();
      if (cursor) qs.set('cursor', cursor);
      const data = await fetchJson<TokenPage>(mirror(`/ni/api/ltc20${qs.size ? `?${qs}` : ''}`)).catch(() => null);
      return data ?? { tokens: [], next: null };
    },

    async oldWebAsks() {
      return;
    },

    async webrings(): Promise<Webring[]> {
      const data = await fetchJson<{ rings?: Webring[] }>(mirror('/ni/api/rings')).catch(() => null);
      return data?.rings ?? [];
    },

    async random({ not, ring }): Promise<string | null> {
      const qs = new URLSearchParams();
      if (not?.length) qs.set('not', not.join(','));
      if (ring) qs.set('ring', ring);
      const data = await fetchJson<{ name?: string; site?: string }>(mirror(`/ni/api/random${qs.size ? `?${qs}` : ''}`)).catch(() => null);
      return data?.name ?? data?.site ?? null;
    },

    async searchNetwork({ query }): Promise<NetworkHit[]> {
      const q = query.trim();
      if (!q) return [];
      const data = await fetchJson<{
        sites?: { name?: string; site?: string; title?: string }[];
        names?: { name: string }[];
        rings?: { number?: number; id?: string; title?: string }[];
      }>(mirror(`/ni/api/search?q=${encodeURIComponent(q)}`)).catch(() => null);
      if (!data) return [];
      const hits: NetworkHit[] = [];
      for (const s of data.sites ?? []) {
        hits.push({ kind: 'site', location: s.name ?? s.site ?? '', title: s.title ?? s.name ?? 'Site', detail: 'Site on Litecoin' });
      }
      for (const n of data.names ?? []) {
        hits.push({ kind: 'name', location: n.name, title: n.name, detail: 'Litecoin name' });
      }
      for (const r of data.rings ?? []) {
        hits.push({ kind: 'ring', location: `ring:${r.number ?? r.id ?? ''}`, title: r.title ?? 'Webring', detail: 'Webring' });
      }
      return hits;
    },

    async guestbook({ name, before, limit = 30 }): Promise<Guestbook> {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (before) qs.set('before', before);
      const data = await fetchJson<Guestbook>(mirror(`/ni/api/guestbook/${encodeURIComponent(name)}?${qs}`)).catch(() => null);
      if (!data) {
        return {
          site: name,
          name,
          rules: { id: null, signers: 'anyone', hide: [] },
          entries: [],
          count: 0,
          hidden: 0,
          more: false,
        };
      }
      return data;
    },

    async shareLink({ name }): Promise<string | null> {
      return `${location.origin}/s/${encodeURIComponent(name)}`;
    },

    // ---------------------------------------------------------------- local browser bookmarks, contacts, history, settings
    async bookmarks(): Promise<Bookmark[]> {
      return loadJson<Bookmark[]>('bookmarks', []);
    },
    async addBookmark(req): Promise<Bookmark> {
      const list = loadJson<Bookmark[]>('bookmarks', []);
      const item: Bookmark = {
        id: `bm_${Date.now()}`,
        location: req.location,
        title: req.title,
        folder: req.folder ?? null,
        follow: req.follow ?? false,
        createdAt: nowIso(),
      } as unknown as Bookmark;
      saveJson('bookmarks', [item, ...list]);
      return item;
    },
    async updateBookmark(req): Promise<Bookmark> {
      const list = loadJson<Bookmark[]>('bookmarks', []);
      let updated: Bookmark | null = null;
      const next = list.map((b) => {
        if (b.id !== req.id) return b;
        updated = { ...b, ...req };
        return updated;
      });
      if (!updated) fail('not-found', 'Bookmark not found.');
      saveJson('bookmarks', next);
      return updated;
    },
    async removeBookmark({ id }) {
      saveJson('bookmarks', loadJson<Bookmark[]>('bookmarks', []).filter((b) => b.id !== id));
    },

    async contacts(): Promise<Contact[]> {
      return loadJson<Contact[]>('contacts', []);
    },
    async addContact(req): Promise<Contact> {
      const list = loadJson<Contact[]>('contacts', []);
      const item: Contact = { id: `ct_${Date.now()}`, label: req.label, address: req.address } as unknown as Contact;
      saveJson('contacts', [...list, item]);
      return item;
    },
    async updateContact(req): Promise<Contact> {
      const list = loadJson<Contact[]>('contacts', []);
      let updated: Contact | null = null;
      const next = list.map((c) => {
        if (c.id !== req.id) return c;
        updated = { ...c, ...req };
        return updated;
      });
      if (!updated) fail('not-found', 'Contact not found.');
      saveJson('contacts', next);
      return updated;
    },
    async removeContact({ id }) {
      saveJson('contacts', loadJson<Contact[]>('contacts', []).filter((c) => c.id !== id));
    },

    async history({ limit = 100 }): Promise<Visit[]> {
      return loadJson<Visit[]>('history', []).slice(0, limit);
    },
    async recordVisit({ location, title }) {
      const list = loadJson<Visit[]>('history', []).filter((v) => v.location !== location);
      const next: Visit[] = [{ location, title, at: nowIso() } as unknown as Visit, ...list].slice(0, 200);
      saveJson('history', next);
    },
    async clearHistory() {
      saveJson('history', []);
    },
    async setPlanTip({ tip }) {
      tipOverride = tip;
    },

    async settings(): Promise<Settings> {
      return cachedSettings;
    },
    async updateSettings(req: SettingsUpdate): Promise<Settings> {
      cachedSettings = { ...cachedSettings, ...(req as Partial<Settings>) };
      saveJson('settings', cachedSettings);
      return cachedSettings;
    },
    async checkEndpoint({ role, url }): Promise<EndpointStatus> {
      const target = role === 'esplora' ? coinsApi('/blocks/tip/height') : mirror('/ni/api/status');
      const ok = await fetch(target).then((r) => r.ok).catch(() => false);
      return { role, url, ok, height: ok ? cachedHeight : null, latencyMs: null, error: ok ? null : 'Unreachable' };
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return backend;
}
