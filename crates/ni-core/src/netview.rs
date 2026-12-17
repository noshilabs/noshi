// The network view: "Litecoin, live" (packages/netview) for the app's Network screen, `noshi network` and the
// network_status tool. What the network is doing now: the node (sync, peers, version, MWEB), its mempool (size, fees,
// a fee histogram, the block a miner would make now, the node's estimates), the newest blocks with what happened on
// The New Internet in each (names claimed, sites published, webrings), and the indexes (ord and the NI index, how far
// each trails the node). In netview's JSON, field for field (packages/netview/README.md, API), plus where the wallet's
// own transactions that aren't final yet are: in the mempool, in one of the blocks, or nowhere known.
//
// A netview answers it whole when one is set (Endpoints.netview: the playground's /api/network, a mirror's /api).
// Without one, or while it doesn't answer, the view is read from the servers there are, the way netview reads them:
// the node's RPC first (node, mempool, blocks), then esplora (the tip, the mempool's size, blocks' sizes) and ord
// (blocks with their fee statistics, and per block its inscriptions read as ops, each judged by the NI index). What
// none of them tells is null and listed in `unknown`, never guessed. Amounts are litoshis, fee rates lit/vB.
//
// Blocks never change once they have a hash, so what was read about one is kept (Cache, one per Ni), and so is what
// happened in it on The New Internet until ord or the index read further: reading the view again costs little.

use {
  crate::{
    chain::{Chain, Place},
    clients::{BlockInfo, Esplora, Netview, NiApi, Ord, Rpc},
    error::{Error, Result},
    network::Network,
    ni::FINAL_DEPTH,
    plan::{OpState, Operation, PlanKind},
  },
  futures::{StreamExt, stream},
  ni_protocol::{MAX_OP_BYTES, Op},
  serde::{Deserialize, Serialize},
  serde_json::{Value, json},
  std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    sync::Mutex,
  },
};

/// A view's parts, as changed_from names them.
pub const PARTS: [&str; 6] = ["node", "mempool", "blocks", "index", "ours", "problems"];
/// The blocks a view shows unless asked (netview's live page), and the most it shows.
pub const LIVE_BLOCKS: usize = 8;
pub const MAX_BLOCKS: usize = 30;
/// A block's weight limit, and the share the projected next block leaves for the coinbase (as Core's miner does).
const MAX_BLOCK_WEIGHT: u64 = 4_000_000;
const COINBASE_RESERVE: u64 = 4000;
/// MWEB's own limit per block (Litecoin's mw::MAX_BLOCK_WEIGHT), in its own weight units (getrawmempool mwebweight).
const MAX_MWEB_WEIGHT: u64 = 21_000;
/// The fee levels of the mempool's histogram, in lit/vB: each bucket is [from, next from).
const FEE_BUCKETS: [u32; 22] = [
  0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000,
];
/// What a block's summary takes from getblockstats.
const STATS: [&str; 8] = [
  "totalfee",
  "minfeerate",
  "maxfeerate",
  "avgfeerate",
  "feerate_percentiles",
  "subsidy",
  "ins",
  "outs",
];
/// A synced node may trail its headers by a block or two while one arrives.
const SYNCED_SLACK: u64 = 2;
/// How long one of headers and blocks holds still while the other moves before a node in initial download is called
/// reindexing (node_from_rpc). A new block comes every 2½ minutes, so half an hour without one almost never happens.
const REINDEX_STILL_MS: u64 = 30 * 60_000;
/// The JSON and text inscriptions of a block read for ops; past this the block says how many were left.
const MAX_CANDIDATES: usize = 200;
/// A mempool with more transactions than this is read by its totals only: getrawmempool's list of each would run to
/// tens of megabytes, read again every few seconds. Its fees, histogram and next block are then unknown.
const MAX_MEMPOOL_TXS: u64 = 30_000;
/// ord's pages of a block's inscription ids (100 each) read at most: a block with more counts 5,000+.
const MAX_PAGES: u32 = 50;
/// A netview that didn't answer is asked again after this long (ms); the servers answer meanwhile.
const NETVIEW_REST_MS: u64 = 60_000;
/// Requests in flight at once.
const AT_ONCE: usize = 4;
/// The node's fields, for `unknown` when no node answers.
const NODE_FIELDS: [&str; 13] = [
  "state",
  "chain",
  "network",
  "version",
  "headers",
  "sync",
  "reindexing",
  "peers",
  "peersIn",
  "peersOut",
  "uptime",
  "sizeOnDisk",
  "mweb",
];

// ---------------------------------------------------------------- the view

/// Where a view came from: a netview, or the servers asked one by one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
  Netview,
  Servers,
}

/// The network now, as netview's API has it (/api/node, /api/mempool, /api/blocks, /api/index), and the wallet's
/// transactions in it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkView {
  pub network: Network,
  pub source: Source,
  pub node: Node,
  pub mempool: Mempool,
  /// The newest blocks, newest first; null when no server lists them
  pub blocks: Option<Vec<Block>>,
  pub index: Index,
  /// The wallet's transactions that aren't final yet, and where each is
  pub ours: Vec<Ours>,
  /// What no server here could tell, null in the view and never guessed: a part ("mempool") or one of its fields
  /// ("node.peers"); "blocks[].size" is every block's
  pub unknown: Vec<String>,
  /// The servers that didn't answer, in plain words
  pub problems: Vec<String>,
}

/// GET /api/node: the node, its sync and peers (a count: no address is ever read).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Node {
  /// synced, syncing, reindexing (inferred: Litecoin Core 0.21 doesn't report one) or starting
  pub state: Option<String>,
  /// What a starting node is doing, in its words
  #[serde(skip_serializing_if = "Option::is_none")]
  pub message: Option<String>,
  /// The node's name for its chain: main, test or regtest
  pub chain: Option<String>,
  /// mainnet, testnet or regtest
  pub network: Option<String>,
  /// "Litecoin Core 0.21.5.8"
  pub version: Option<String>,
  pub height: Option<u32>,
  pub headers: Option<u32>,
  /// Percent verified, 0 to 100
  pub sync: Option<f64>,
  pub reindexing: Option<bool>,
  pub peers: Option<u32>,
  pub peers_in: Option<u32>,
  pub peers_out: Option<u32>,
  /// Seconds
  pub uptime: Option<u64>,
  /// Bytes
  pub size_on_disk: Option<u64>,
  /// The MWEB deployment; null on a chain without one
  pub mweb: Option<MwebDeployment>,
  pub tip: Option<Tip>,
  /// When it was read, Unix seconds
  pub updated: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MwebDeployment {
  pub active: bool,
  /// The height it activated at
  pub since: Option<u32>,
  pub status: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tip {
  pub hash: String,
  pub height: u32,
  /// Unix seconds
  pub mediantime: Option<u64>,
}

/// GET /api/mempool: what waits to be mined.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Mempool {
  /// Transactions waiting, and their virtual size (vbytes)
  pub txs: Option<u64>,
  pub vsize: Option<u64>,
  /// The memory they take and the node's limit, bytes
  pub usage: Option<u64>,
  pub max_usage: Option<u64>,
  /// Their fees, litoshis
  pub total_fee: Option<u64>,
  /// The lowest fee rate accepted now, lit/vB
  pub min_fee: Option<f64>,
  /// How many blocks they would fill
  pub blocks: Option<f64>,
  /// The waiting transactions by fee rate
  pub histogram: Option<Vec<FeeBucket>>,
  /// The block a miner would make now
  pub next: Option<NextBlock>,
  /// The node's estimates (estimatesmartfee) for "1", "3" and "6" blocks, lit/vB; null where it has none
  pub estimates: Option<BTreeMap<String, Option<f64>>>,
  /// When it was read, Unix seconds
  pub updated: Option<u64>,
  /// The wallet's transactions in it (txids)
  pub ours: Vec<String>,
}

/// Fee rates from `from` up to `to` (lit/vB; `to` null: and up).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FeeBucket {
  pub from: u32,
  pub to: Option<u32>,
  pub txs: u64,
  pub vsize: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextBlock {
  pub txs: u64,
  pub vsize: u64,
  pub weight: u64,
  /// Litoshis
  pub fees: u64,
  /// The lowest and highest fee rates in it (with the ancestors each needs), lit/vB
  pub fee_range: Option<Vec<f64>>,
  pub median_fee: Option<f64>,
}

/// One of GET /api/blocks: a block's numbers and what happened in it on The New Internet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Block {
  pub height: u32,
  pub hash: String,
  #[serde(default)]
  pub prev: Option<String>,
  /// The miner's time, and the median of the last 11 blocks' (Unix seconds)
  pub time: u64,
  #[serde(default)]
  pub mediantime: Option<u64>,
  /// Transactions, the coinbase too
  #[serde(default)]
  pub txs: Option<u64>,
  /// Bytes, and weight units (4,000,000 fill a block)
  #[serde(default)]
  pub size: Option<u64>,
  #[serde(default)]
  pub weight: Option<u64>,
  /// The fee rates paid (lit/vB) and their total (litoshis); null for a block the node has no statistics for
  #[serde(default)]
  pub fees: Option<BlockFees>,
  /// The new coins, litoshis
  #[serde(default)]
  pub subsidy: Option<u64>,
  /// Its MWEB extension block; null before MWEB
  #[serde(default)]
  pub mweb: Option<BlockMweb>,
  /// What happened in it on The New Internet
  #[serde(default)]
  pub ni: Option<BlockNi>,
  /// The wallet's transactions in it (txids)
  #[serde(default)]
  pub ours: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BlockFees {
  pub min: u64,
  pub max: u64,
  pub median: Option<u64>,
  /// The 10th, 25th, 50th, 75th and 90th percentiles
  pub percentiles: Option<Vec<u64>>,
  pub avg: u64,
  /// Litoshis
  pub total: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BlockMweb {
  pub kernels: u64,
  pub inputs: u64,
  pub outputs: u64,
  /// What MWEB holds after the block, and how much that changed in it (litoshis)
  pub pool: Option<u64>,
  pub change: Option<i64>,
}

/// What happened in a block on The New Internet.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BlockNi {
  /// Its inscriptions (ord's count); null until ord has the block
  pub inscriptions: Option<u64>,
  /// More than 5,000: the count stops there
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub inscriptions_more: bool,
  /// Its ops, each with the NI index's verdict
  #[serde(deserialize_with = "known_ops")]
  pub ops: Vec<NiOp>,
  /// The NI index reads this block (it runs, and the block is at or above its start)
  pub active: bool,
  /// ord or the index hasn't reached it yet
  pub pending: bool,
  /// JSON and text inscriptions left unread past 200
  pub more: u64,
  /// Nothing in it can change any more (6 blocks deep)
  #[serde(rename = "final")]
  pub is_final: bool,
  /// ord or the index failed while reading it
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub error: bool,
}

/// An op in a block, and whether it counts (the NI index's word on it).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum NiOp {
  /// A name claimed: it counts when it is the name's winning registration
  Name {
    id: String,
    name: String,
    counts: bool,
  },
  /// A name pointed at a site: it counts when its parent is the name's winning registration
  Set {
    id: String,
    name: Option<String>,
    #[serde(default)]
    site: Option<String>,
    counts: bool,
  },
  /// A site's version (version 1: a new site): it counts when the site lists it
  Commit {
    id: String,
    root: Option<String>,
    version: Option<u64>,
    message: Option<String>,
    files: u64,
    counts: bool,
  },
  /// A new webring, or a ring's new member list (update): it counts when the index knows the ring
  Ring {
    id: String,
    ring: String,
    update: bool,
    title: Option<String>,
    members: u64,
    counts: bool,
  },
}

/// GET /api/index: ord and the NI index, and how far each trails the node.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Index {
  pub ord: OrdIndex,
  pub ni: NiIndex,
  /// When it was read, Unix seconds
  pub updated: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct OrdIndex {
  /// It answers
  pub up: bool,
  pub chain: Option<String>,
  pub height: Option<u32>,
  pub inscriptions: Option<u64>,
  /// null without a rune index
  pub runes: Option<u64>,
  /// Whether it indexes sats and addresses
  pub sats: Option<bool>,
  pub addresses: Option<bool>,
  /// Blocks behind the node
  pub lag: Option<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NiIndex {
  /// It answers
  pub up: bool,
  pub chain: Option<String>,
  /// The first block it reads
  pub start: Option<u32>,
  pub height: Option<u32>,
  /// What it counts; null: not counted by this index (our ord fork counts names; ni-indexer names, sites and ops)
  pub names: Option<u64>,
  pub sites: Option<u64>,
  pub rings: Option<u64>,
  pub ops: Option<u64>,
  /// Blocks behind the node
  pub lag: Option<u32>,
}

/// One of the wallet's transactions that isn't final yet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ours {
  pub txid: String,
  /// The operation it belongs to (Activity)
  pub operation: String,
  pub kind: PlanKind,
  pub state: OpState,
  /// mempool, block, or unknown (no server here knows it now)
  pub place: String,
  /// The block it is in
  pub height: Option<u32>,
}

/// ops from a netview, leaving out kinds this version doesn't know.
fn known_ops<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Vec<NiOp>, D::Error> {
  let ops = Vec::<Value>::deserialize(deserializer)?;
  Ok(
    ops
      .into_iter()
      .filter_map(|op| serde_json::from_value(op).ok())
      .collect(),
  )
}

impl NetworkView {
  fn new(network: Network, source: Source) -> Self {
    Self {
      network,
      source,
      node: Node::default(),
      mempool: Mempool::default(),
      blocks: None,
      index: Index::default(),
      ours: Vec::new(),
      unknown: Vec::new(),
      problems: Vec::new(),
    }
  }

  /// The parts that changed since `before`: node, mempool, blocks, index, ours, and problems (where it came from,
  /// what is unknown, what didn't answer). The read times and the node's uptime change on every read and don't count.
  pub fn changed_from(&self, before: &NetworkView) -> Vec<&'static str> {
    let (mut now, mut then) = (self.clone(), before.clone());
    for view in [&mut now, &mut then] {
      view.node.updated = None;
      view.node.uptime = None;
      view.mempool.updated = None;
      view.index.updated = None;
    }
    let all = now.network != then.network;
    let mut changed = Vec::new();
    for (part, same) in [
      ("node", now.node == then.node),
      ("mempool", now.mempool == then.mempool),
      ("blocks", now.blocks == then.blocks),
      ("index", now.index == then.index),
      ("ours", now.ours == then.ours),
      (
        "problems",
        (now.source, &now.unknown, &now.problems) == (then.source, &then.unknown, &then.problems),
      ),
    ] {
      if all || !same {
        changed.push(part);
      }
    }
    changed
  }
}

/// Text from the chain as a terminal may show it: no control characters, and no bidirectional controls, which would
/// turn the rest of the line around.
fn plain(text: &str) -> String {
  text
    .chars()
    .filter(|c| !c.is_control() && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
    .collect()
}

fn plural(n: u64, word: &str) -> String {
  format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

impl NiOp {
  /// The NI index takes it (a claim that came second, or a pointer from someone else, doesn't).
  pub fn counts(&self) -> bool {
    match self {
      Self::Name { counts, .. }
      | Self::Set { counts, .. }
      | Self::Commit { counts, .. }
      | Self::Ring { counts, .. } => *counts,
    }
  }

  /// What it did, in plain words, as netview's page says it ("alice.ltc was claimed").
  pub fn words(&self) -> String {
    let quoted = |message: &Option<String>| {
      message
        .as_deref()
        .map(|m| format!(": “{}”", plain(m)))
        .unwrap_or_default()
    };
    match self {
      Self::Name {
        name, counts: true, ..
      } => format!("{} was claimed", plain(name)),
      Self::Name { name, .. } => format!(
        "A claim for {} that doesn't count: someone was first",
        plain(name)
      ),
      Self::Set {
        name: Some(name),
        counts: true,
        ..
      } => format!("{} now points to a site", plain(name)),
      Self::Set { .. } => "A pointer from someone who doesn't hold the name".into(),
      Self::Commit { counts: false, .. } => "A version of a site that doesn't count".into(),
      Self::Commit {
        version: Some(1),
        files,
        message,
        ..
      } => format!(
        "A new site was published ({}){}",
        plural(*files, "file"),
        quoted(message)
      ),
      Self::Commit {
        version, message, ..
      } => format!(
        "A site was updated to version {}{}",
        version.map_or_else(|| "?".into(), |v| v.to_string()),
        quoted(message)
      ),
      Self::Ring { counts: false, .. } => "A webring the index doesn't know".into(),
      Self::Ring {
        title,
        update,
        members,
        ..
      } => {
        let title = title
          .as_deref()
          .map_or_else(|| "A webring".into(), |t| format!("“{}”", plain(t)));
        if *update {
          format!(
            "The webring {title} changed: {}",
            plural(*members, "member")
          )
        } else {
          format!(
            "A new webring, {title}, with {}",
            plural(*members, "member")
          )
        }
      }
    }
  }
}

// ---------------------------------------------------------------- what is kept

/// What reads keep, one per Ni: blocks by hash, which never change; per block, its inscriptions once ord has it, and
/// what happened in it on The New Internet until ord or the index read further; inscriptions' ops; the routes an
/// esplora API doesn't have; and a netview that didn't answer, with why.
pub struct Cache(Mutex<Kept>);

struct Kept {
  /// the node's headers and blocks, and when each last moved: how a reindex shows (node_from_rpc)
  seen: Moved,
  /// by "<source>:<hash>": what each source tells differs
  blocks: Fifo<Block>,
  listed: Fifo<Listed>,
  candidates: Fifo<Vec<Candidate>>,
  ni: Fifo<(BlockNi, Heights)>,
  ops: Fifo<Option<Op>>,
  lacks: HashSet<&'static str>,
  netview_down: Option<(u64, String)>,
}

impl Default for Cache {
  fn default() -> Self {
    Self(Mutex::new(Kept {
      seen: Moved::default(),
      blocks: Fifo::new(256),
      listed: Fifo::new(128),
      candidates: Fifo::new(64),
      ni: Fifo::new(128),
      ops: Fifo::new(4096),
      lacks: HashSet::new(),
      netview_down: None,
    }))
  }
}

impl Cache {
  fn with<T>(&self, f: impl FnOnce(&mut Kept) -> T) -> T {
    f(&mut self.0.lock().expect("not poisoned"))
  }
}

/// The heights ord and the NI index had read when a block's ops were judged.
type Heights = (Option<u32>, Option<u32>);

/// A node's headers and blocks as last read, and when each last moved (ms).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Moved {
  headers: Option<u64>,
  headers_at: u64,
  blocks: Option<u64>,
  blocks_at: u64,
}

impl Moved {
  /// Takes a read; whether exactly one of the two held still for REINDEX_STILL_MS while the other moved.
  fn one_still(&mut self, headers: u64, blocks: u64, now_ms: u64) -> bool {
    if self.headers != Some(headers) {
      (self.headers, self.headers_at) = (Some(headers), now_ms);
    }
    if self.blocks != Some(blocks) {
      (self.blocks, self.blocks_at) = (Some(blocks), now_ms);
    }
    let still = |at: u64| now_ms.saturating_sub(at) >= REINDEX_STILL_MS;
    still(self.headers_at) != still(self.blocks_at)
  }
}

/// A map that forgets its oldest entries past a size.
struct Fifo<V> {
  map: HashMap<String, V>,
  order: VecDeque<String>,
  max: usize,
}

impl<V: Clone> Fifo<V> {
  fn new(max: usize) -> Self {
    Self {
      map: HashMap::new(),
      order: VecDeque::new(),
      max,
    }
  }

  fn get(&self, key: &str) -> Option<V> {
    self.map.get(key).cloned()
  }

  fn put(&mut self, key: String, value: V) {
    if self.map.insert(key.clone(), value).is_none() {
      self.order.push_back(key);
    }
    while self.order.len() > self.max {
      if let Some(old) = self.order.pop_front() {
        self.map.remove(&old);
      }
    }
  }
}

/// A block's inscription ids, as ord lists them.
#[derive(Clone)]
struct Listed {
  ids: Vec<String>,
  more: bool,
}

/// An inscription that could be an op: JSON or plain text by its own type, bound, no delegate of another type.
#[derive(Clone)]
struct Candidate {
  id: String,
  parent: Option<String>,
}

/// What a read couldn't tell, and what didn't answer.
#[derive(Default)]
struct Notes {
  unknown: Vec<String>,
  problems: Vec<String>,
}

impl Notes {
  fn unknown(&mut self, path: impl Into<String>) {
    self.unknown.push(path.into());
  }

  fn problem(&mut self, what: &str, err: impl std::fmt::Display) {
    self.problems.push(format!("{what}: {err}"));
  }

  fn merge(&mut self, other: Notes) {
    self.unknown.extend(other.unknown);
    self.problems.extend(other.problems);
  }
}

fn dedupe(list: &mut Vec<String>) {
  let mut seen = HashSet::new();
  list.retain(|item| seen.insert(item.clone()));
}

// ---------------------------------------------------------------- reading

/// The view of `chain`'s network: `count` blocks (1 to 30), and where the transactions of `pending` (the wallet's
/// operations that aren't final) are. An error only when the network has no server to read anything from.
pub async fn read(
  chain: &Chain,
  cache: &Cache,
  pending: &[Operation],
  count: usize,
  now_ms: u64,
) -> Result<NetworkView> {
  if chain.netview.is_none()
    && chain.rpc.is_none()
    && chain.esplora.is_none()
    && chain.ord.is_none()
  {
    return Err(Error::Setup(format!(
      "Nothing to read {} from: set netview, rpc, esplora or ord",
      chain.network
    )));
  }
  let count = count.clamp(1, MAX_BLOCKS);
  let mut problems = Vec::new();
  let mut read = None;
  if let Some(netview) = &chain.netview {
    let down = cache
      .with(|kept| kept.netview_down.clone())
      .filter(|(at, _)| now_ms < at + NETVIEW_REST_MS);
    match down {
      Some((_, why)) => problems.push(format!("netview: {why}; read from the servers instead")),
      None => match from_netview(netview, chain.network, count).await {
        Ok(view) => {
          cache.with(|kept| kept.netview_down = None);
          read = Some(view);
        }
        Err(err) => {
          problems.push(format!("netview: {err}; read from the servers instead"));
          cache.with(|kept| kept.netview_down = Some((now_ms, err.to_string())));
        }
      },
    }
  }
  let (mut view, in_mempool) = match read {
    Some(view) => (view, None),
    None => from_servers(chain, cache, count, now_ms).await,
  };
  view.problems.splice(0..0, problems);
  mark_ours(chain, &mut view, pending, in_mempool.as_ref()).await;
  dedupe(&mut view.unknown);
  dedupe(&mut view.problems);
  Ok(view)
}

#[derive(Deserialize)]
struct NetviewBlocks {
  blocks: Vec<Block>,
}

/// A netview's answer, or an error: none of its four parts answered, or it shows another chain.
async fn from_netview(netview: &Netview, network: Network, count: usize) -> Result<NetworkView> {
  let path = format!("blocks?count={count}");
  let (node, mempool, blocks, index) = futures::join!(
    netview.get::<Node>("node"),
    netview.get::<Mempool>("mempool"),
    netview.get::<NetviewBlocks>(&path),
    netview.get::<Index>("index"),
  );
  fn found<T>(netview: &Netview, part: &str, read: Result<Option<T>>) -> Result<T> {
    read?.ok_or_else(|| Error::Http {
      url: format!("{}/{part}", netview.base()),
      status: 404,
      body: String::new(),
    })
  }
  let node = found(netview, "node", node);
  let mempool = found(netview, "mempool", mempool);
  let blocks = found(netview, "blocks", blocks);
  let index = found(netview, "index", index);
  if node.is_err() && mempool.is_err() && blocks.is_err() && index.is_err() {
    return Err(node.expect_err("an error"));
  }
  if let Ok(node) = &node
    && let Some(shows) = node.network.as_deref()
    && shows != network.chain()
  {
    return Err(Error::Setup(format!(
      "{} shows {shows}, not {}",
      netview.base(),
      network.chain()
    )));
  }
  let mut view = NetworkView::new(network, Source::Netview);
  let mut notes = Notes::default();
  let mut failed = |part: &'static str, err: Error| {
    notes.unknown(part);
    notes.problem(&format!("netview's {part}"), err);
  };
  match node {
    Ok(node) => view.node = node,
    Err(err) => failed("node", err),
  }
  let mut gaps = Vec::new();
  match mempool {
    Ok(mempool) => {
      gaps = mempool_gaps(&mempool);
      view.mempool = mempool;
    }
    Err(err) => failed("mempool", err),
  }
  match blocks {
    Ok(blocks) => view.blocks = Some(blocks.blocks),
    Err(err) => failed("blocks", err),
  }
  match index {
    Ok(index) => view.index = index,
    Err(err) => failed("index", err),
  }
  // what the netview left null, such as a big mempool's histogram, is unknown here too
  for field in gaps {
    notes.unknown(format!("mempool.{field}"));
  }
  view.unknown = notes.unknown;
  view.problems = notes.problems;
  Ok(view)
}

/// The view from the servers there are; with the txids in the node's mempool when the node answered.
async fn from_servers(
  chain: &Chain,
  cache: &Cache,
  count: usize,
  now_ms: u64,
) -> (NetworkView, Option<HashSet<String>>) {
  let mut view = NetworkView::new(chain.network, Source::Servers);
  let updated = Some(now_ms / 1000);
  let ((node, from_node, a), (mempool, in_mempool, b), (ord, c), (ni, d)) = futures::join!(
    read_node(chain, cache, now_ms),
    read_mempool(chain, cache, now_ms),
    ord_index(chain.ord.as_ref()),
    ni_index(chain.ni.as_ref()),
  );
  let mut notes = Notes::default();
  for part in [a, b, c, d] {
    notes.merge(part);
  }
  view.node = node;
  view.mempool = mempool;
  view.index = Index { ord, ni, updated };

  let (blocks, e) = read_blocks(chain, cache, &view.node, from_node, count).await;
  notes.merge(e);
  view.blocks = blocks;
  // without the node, its tip is the newest block when they agree on the height
  if view.node.tip.is_none()
    && let (Some(height), Some(newest)) = (
      view.node.height,
      view.blocks.as_ref().and_then(|b| b.first()),
    )
    && newest.height == height
  {
    view.node.tip = Some(Tip {
      hash: newest.hash.clone(),
      height,
      mediantime: newest.mediantime,
    });
    notes.unknown.retain(|path| path != "node.tip");
  }

  let height = view.node.height;
  let lag = |indexed: Option<u32>| Some(height?.saturating_sub(indexed?));
  if view.index.ord.up {
    view.index.ord.lag = lag(view.index.ord.height);
    if height.is_none() {
      notes.unknown("index.ord.lag");
    }
  }
  if view.index.ni.up {
    view.index.ni.lag = lag(view.index.ni.height);
    if height.is_none() {
      notes.unknown("index.ni.lag");
    }
  }

  if let Some(blocks) = &mut view.blocks {
    notes.merge(read_ni(chain, cache, blocks, &view.index).await);
  }
  view.unknown = notes.unknown;
  view.problems = notes.problems;
  (view, in_mempool)
}

// ---------------------------------------------------------------- the node

/// The node from its RPC (true), else its height from esplora.
async fn read_node(chain: &Chain, cache: &Cache, now_ms: u64) -> (Node, bool, Notes) {
  let mut notes = Notes::default();
  if let Some(rpc) = &chain.rpc {
    match node_from_rpc(rpc, cache, now_ms).await {
      Ok(node) => return (node, true, notes),
      Err(err) => notes.problem("the node", err),
    }
  }
  let mut node = Node {
    updated: Some(now_ms / 1000),
    ..Node::default()
  };
  if let Some(esplora) = &chain.esplora {
    match esplora.tip_height().await {
      Ok(height) => node.height = Some(height),
      Err(err) => notes.problem("esplora", err),
    }
  }
  for field in NODE_FIELDS {
    notes.unknown(format!("node.{field}"));
  }
  if node.height.is_none() {
    notes.unknown("node.height");
  }
  notes.unknown("node.tip");
  (node, false, notes)
}

/// The node as netview reads it (packages/netview/src/chain.js, readNode).
///
/// Litecoin Core 0.21 doesn't say over RPC that it is reindexing. During a reindex it reads blocks from its own disk
/// and asks peers for nothing: first its headers climb while its blocks stay at the start, then its blocks climb
/// toward headers that stay put. A sync from peers moves both, the headers to the network's tip within minutes, and
/// then with every new block. So a node in initial download is called reindexing when, while this wallet watched,
/// one of the two held still for REINDEX_STILL_MS as the other moved; or when its headers are level with its blocks on
/// a chain more than a day old, after its first two minutes, with peers (one without peers is waiting for them).
async fn node_from_rpc(rpc: &Rpc, cache: &Cache, now_ms: u64) -> Result<Node> {
  let updated = Some(now_ms / 1000);
  let info = match rpc.call::<Value>("getblockchaininfo", json!([])).await {
    Ok(info) => info,
    // -28: loading the block index, verifying blocks, …: the node says which
    Err(Error::Rpc {
      code: -28, message, ..
    }) => {
      return Ok(Node {
        state: Some("starting".into()),
        message: Some(message),
        updated,
        ..Node::default()
      });
    }
    Err(err) => return Err(err),
  };
  let (net, uptime) = futures::try_join!(
    rpc.call::<Value>("getnetworkinfo", json!([])),
    rpc.call::<u64>("uptime", json!([])),
  )?;
  let bad = |what: &str| Error::BadReply {
    url: rpc.url().into(),
    reason: format!("getblockchaininfo has no {what}"),
  };
  let blocks = info["blocks"].as_u64().ok_or_else(|| bad("blocks"))?;
  let headers = info["headers"].as_u64().unwrap_or(blocks);
  let behind = headers.saturating_sub(blocks);
  let ibd = info["initialblockdownload"].as_bool().unwrap_or(false);
  let mediantime = info["mediantime"].as_u64();
  let stale = mediantime.is_some_and(|t| (now_ms / 1000).saturating_sub(t) > 86_400);
  let peers = net["connections"].as_u64().map(|n| n as u32);
  let one_still = cache.with(|kept| kept.seen.one_still(headers, blocks, now_ms));
  let level = behind <= 1 && stale && uptime > 120 && peers.unwrap_or(0) > 0;
  let state = if !ibd && behind <= SYNCED_SLACK {
    "synced"
  } else if ibd && (one_still || level) {
    "reindexing"
  } else {
    "syncing"
  };
  // Litecoin Core 24 (Bitcoin Core 24's code) moved the deployments from getblockchaininfo's softforks to
  // getdeploymentinfo, entry for entry; 0.21 has only softforks. A node that refuses the call shows no MWEB.
  let deployments = match info.get("softforks").filter(|forks| forks.is_object()) {
    Some(forks) => forks.clone(),
    None => rpc
      .call::<Value>("getdeploymentinfo", json!([]))
      .await
      .map(|reply| reply["deployments"].clone())
      .unwrap_or(Value::Null),
  };
  let progress = info["verificationprogress"]
    .as_f64()
    .unwrap_or(0.0)
    .clamp(0.0, 1.0);
  let chain = info["chain"].as_str().map(String::from);
  Ok(Node {
    state: Some(state.into()),
    message: None,
    network: chain.as_deref().map(|chain| {
      match chain {
        "main" => "mainnet",
        "test" => "testnet",
        other => other,
      }
      .to_string()
    }),
    chain,
    version: net["subversion"].as_str().map(version),
    height: Some(blocks as u32),
    headers: Some(headers as u32),
    sync: Some(if state == "synced" {
      100.0
    } else {
      (progress * 1e6).floor() / 1e4
    }),
    reindexing: Some(state == "reindexing"),
    peers,
    peers_in: net["connections_in"].as_u64().map(|n| n as u32),
    peers_out: net["connections_out"].as_u64().map(|n| n as u32),
    uptime: Some(uptime),
    size_on_disk: info["size_on_disk"].as_u64(),
    mweb: mweb_deployment(&deployments),
    tip: info["bestblockhash"].as_str().map(|hash| Tip {
      hash: hash.into(),
      height: blocks as u32,
      mediantime,
    }),
    updated,
  })
}

/// "/LitecoinCore:0.21.5.8/" → "Litecoin Core 0.21.5.8"
fn version(subversion: &str) -> String {
  let trimmed = subversion.strip_prefix('/').unwrap_or(subversion);
  let trimmed = trimmed.strip_suffix('/').unwrap_or(trimmed);
  let first = trimmed
    .split('/')
    .next()
    .unwrap_or_default()
    .replacen(':', " ", 1);
  match first.strip_prefix("LitecoinCore") {
    Some(rest) if !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_') => {
      format!("Litecoin Core{rest}")
    }
    _ => first,
  }
}

/// The MWEB deployment from getblockchaininfo's softforks (0.21) or getdeploymentinfo's deployments (24); None where
/// the chain has none.
fn mweb_deployment(softforks: &Value) -> Option<MwebDeployment> {
  let fork = softforks.get("mweb").filter(|fork| fork.is_object())?;
  let params = ["bip8", "bip9"]
    .iter()
    .find_map(|key| fork.get(*key).filter(|p| !p.is_null()))
    .cloned()
    .unwrap_or(Value::Null);
  let active = fork["active"].as_bool().unwrap_or(false);
  Some(MwebDeployment {
    active,
    since: if active {
      fork["height"]
        .as_u64()
        .or_else(|| params["since"].as_u64())
        .map(|h| h as u32)
    } else {
      None
    },
    status: params["status"]
      .as_str()
      .map(String::from)
      .or_else(|| active.then(|| "active".into())),
  })
}

// ---------------------------------------------------------------- the mempool

/// A mempool's fields that are null, as `unknown` names them.
fn mempool_gaps(mempool: &Mempool) -> Vec<&'static str> {
  [
    ("txs", mempool.txs.is_none()),
    ("vsize", mempool.vsize.is_none()),
    ("usage", mempool.usage.is_none()),
    ("maxUsage", mempool.max_usage.is_none()),
    ("totalFee", mempool.total_fee.is_none()),
    ("minFee", mempool.min_fee.is_none()),
    ("blocks", mempool.blocks.is_none()),
    ("histogram", mempool.histogram.is_none()),
    ("next", mempool.next.is_none()),
    ("estimates", mempool.estimates.is_none()),
  ]
  .into_iter()
  .filter_map(|(field, null)| null.then_some(field))
  .collect()
}

/// The mempool from the node (with its txids, unless there are too many to read), else what esplora tells.
async fn read_mempool(
  chain: &Chain,
  cache: &Cache,
  now_ms: u64,
) -> (Mempool, Option<HashSet<String>>, Notes) {
  let mut notes = Notes::default();
  if let Some(rpc) = &chain.rpc {
    match mempool_from_rpc(rpc, now_ms).await {
      Ok((mempool, txids)) => {
        for field in mempool_gaps(&mempool) {
          notes.unknown(format!("mempool.{field}"));
        }
        return (mempool, txids, notes);
      }
      Err(err) => notes.problem("the node's mempool", err),
    }
  }
  let mut mempool = Mempool {
    updated: Some(now_ms / 1000),
    ..Mempool::default()
  };
  let mut sized = false;
  let mut floor = false;
  if let Some(esplora) = &chain.esplora {
    if !cache.with(|kept| kept.lacks.contains("esplora /mempool")) {
      match esplora.mempool().await {
        Ok(Some(info)) => {
          mempool.txs = info["count"].as_u64();
          mempool.vsize = info["vsize"].as_u64();
          mempool.total_fee = info["total_fee"].as_u64();
          mempool.blocks = mempool.vsize.map(blocks_of);
          sized = mempool.txs.is_some();
        }
        Ok(None) => {
          cache.with(|kept| kept.lacks.insert("esplora /mempool"));
        }
        Err(err) => notes.problem("esplora", err),
      }
    }
    match esplora.recommended().await {
      Ok(fees) => {
        mempool.min_fee = fees.and_then(|fees| fees["minimumFee"].as_f64());
        floor = mempool.min_fee.is_some();
      }
      Err(err) => notes.problem("esplora", err),
    }
  }
  if !sized {
    for field in ["txs", "vsize", "totalFee", "blocks"] {
      notes.unknown(format!("mempool.{field}"));
    }
  }
  if !floor {
    notes.unknown("mempool.minFee");
  }
  for field in ["usage", "maxUsage", "histogram", "next", "estimates"] {
    notes.unknown(format!("mempool.{field}"));
  }
  (mempool, None, notes)
}

/// A waiting transaction, as the projected block weighs it.
#[derive(Clone, Copy, Debug)]
struct Waiting {
  weight: u64,
  vsize: u64,
  fee: u64,
  rate: f64,
  /// with the ancestors it needs
  package_rate: f64,
  mweb: u64,
}

fn lit(ltc: f64) -> u64 {
  (ltc * 1e8).round() as u64
}

/// LTC per 1,000 vB (estimatesmartfee, mempoolminfee) → lit/vB, to 0.001.
fn per_vb(ltc_per_kvb: f64) -> f64 {
  (ltc_per_kvb * 1e8).round() / 1000.0
}

/// How many blocks `vsize` fills.
fn blocks_of(vsize: u64) -> f64 {
  (vsize as f64 / ((MAX_BLOCK_WEIGHT - COINBASE_RESERVE) as f64 / 4.0) * 100.0).round() / 100.0
}

fn round1(n: f64) -> f64 {
  (n * 10.0).round() / 10.0
}

/// The mempool as netview reads it (chain.js, readMempool), and its txids. Past MAX_MEMPOOL_TXS only its totals are
/// read: no fees, histogram, next block or txids.
async fn mempool_from_rpc(rpc: &Rpc, now_ms: u64) -> Result<(Mempool, Option<HashSet<String>>)> {
  let (info, estimates) = futures::join!(
    rpc.call::<Value>("getmempoolinfo", json!([])),
    futures::future::join_all([1, 3, 6].map(|n| rpc.estimate_smart_fee(n))),
  );
  let info = info?;
  let vsize = info["bytes"].as_u64();
  let floor = info["mempoolminfee"]
    .as_f64()
    .unwrap_or(0.0)
    .max(info["minrelaytxfee"].as_f64().unwrap_or(0.0));
  let estimates = ["1", "3", "6"]
    .into_iter()
    .zip(estimates)
    .map(|(n, estimate)| (n.to_string(), estimate.ok().flatten()))
    .collect();
  let mut mempool = Mempool {
    txs: info["size"].as_u64(),
    vsize,
    usage: info["usage"].as_u64(),
    max_usage: info["maxmempool"].as_u64(),
    total_fee: None,
    min_fee: Some(per_vb(floor)),
    blocks: vsize.map(blocks_of),
    histogram: None,
    next: None,
    estimates: Some(estimates),
    updated: Some(now_ms / 1000),
    ours: Vec::new(),
  };
  if mempool.txs.is_none_or(|txs| txs > MAX_MEMPOOL_TXS) {
    return Ok((mempool, None));
  }
  let entries = rpc
    .call::<serde_json::Map<String, Value>>("getrawmempool", json!([true]))
    .await?;
  let txs = entries.values().map(waiting).collect::<Vec<_>>();
  let mut histogram = FEE_BUCKETS
    .iter()
    .enumerate()
    .map(|(i, from)| FeeBucket {
      from: *from,
      to: FEE_BUCKETS.get(i + 1).copied(),
      txs: 0,
      vsize: 0,
    })
    .collect::<Vec<_>>();
  for tx in &txs {
    let mut i = histogram.len() - 1;
    while i > 0 && tx.rate < f64::from(histogram[i].from) {
      i -= 1;
    }
    histogram[i].txs += 1;
    histogram[i].vsize += tx.vsize;
  }
  mempool.total_fee = Some(txs.iter().map(|tx| tx.fee).sum());
  mempool.histogram = Some(histogram);
  mempool.next = Some(project_block(&txs));
  Ok((mempool, Some(entries.keys().cloned().collect())))
}

/// One getrawmempool entry: its fee from `fees.base` (or the older `fee`), in LTC.
fn waiting(entry: &Value) -> Waiting {
  let vsize = entry["vsize"].as_u64().unwrap_or(0).max(1);
  let fee = lit(
    entry["fees"]["base"]
      .as_f64()
      .or_else(|| entry["fee"].as_f64())
      .unwrap_or(0.0),
  );
  let ancestor_fee = entry["fees"]["ancestor"].as_f64().map_or(fee, lit);
  let rate = fee as f64 / vsize as f64;
  Waiting {
    weight: entry["weight"].as_u64().unwrap_or(vsize * 4),
    vsize,
    fee,
    rate,
    package_rate: match entry["ancestorsize"].as_u64().filter(|size| *size > 0) {
      Some(size) => ancestor_fee as f64 / size as f64,
      None => rate,
    },
    mweb: entry["mwebweight"].as_u64().unwrap_or(0),
  }
}

/// The block a miner would make now, near enough: transactions by their package's fee rate (with the ancestors they
/// need), highest first, up to a block's weight and MWEB's limit. Core's miner does the same with exact packages.
fn project_block(txs: &[Waiting]) -> NextBlock {
  let mut sorted = txs.to_vec();
  sorted.sort_by(|a, b| {
    b.package_rate
      .total_cmp(&a.package_rate)
      .then(b.rate.total_cmp(&a.rate))
  });
  let room = MAX_BLOCK_WEIGHT - COINBASE_RESERVE;
  let (mut weight, mut mweb) = (0, 0);
  let mut picked = Vec::new();
  for tx in sorted {
    if weight + tx.weight > room || mweb + tx.mweb > MAX_MWEB_WEIGHT {
      continue;
    }
    weight += tx.weight;
    mweb += tx.mweb;
    picked.push(tx);
    // full: nothing smaller than a payment fits
    if weight > room - 400 {
      break;
    }
  }
  let mut rates = picked.iter().map(|tx| tx.package_rate).collect::<Vec<_>>();
  rates.sort_by(f64::total_cmp);
  NextBlock {
    txs: picked.len() as u64,
    vsize: picked.iter().map(|tx| tx.vsize).sum(),
    weight,
    fees: picked.iter().map(|tx| tx.fee).sum(),
    fee_range: rates
      .first()
      .zip(rates.last())
      .map(|(low, high)| vec![round1(*low), round1(*high)]),
    median_fee: rates
      .get((rates.len() / 2).min(rates.len().saturating_sub(1)))
      .map(|rate| round1(*rate)),
  }
}

// ---------------------------------------------------------------- the indexes

/// ord's /status as the view needs it; down when it doesn't answer.
async fn ord_index(ord: Option<&Ord>) -> (OrdIndex, Notes) {
  let mut notes = Notes::default();
  let Some(ord) = ord else {
    return (OrdIndex::default(), notes);
  };
  let status = match ord.status().await {
    Ok(Some(status)) => status,
    Ok(None) => {
      notes.problem("ord", format!("{} has no /status", ord.base()));
      return (OrdIndex::default(), notes);
    }
    Err(err) => {
      notes.problem("ord", err);
      return (OrdIndex::default(), notes);
    }
  };
  let index = OrdIndex {
    up: true,
    chain: status["chain"].as_str().map(String::from),
    height: status["height"].as_u64().map(|h| h as u32),
    inscriptions: status["inscriptions"].as_u64(),
    runes: if status["rune_index"].as_bool() == Some(true) {
      status["runes"].as_u64()
    } else {
      None
    },
    sats: Some(status["sat_index"].as_bool() == Some(true)),
    addresses: Some(status["address_index"].as_bool() == Some(true)),
    lag: None,
  };
  (index, notes)
}

/// The NI index's /ni/api/status: up when it says where it starts.
async fn ni_index(ni: Option<&NiApi>) -> (NiIndex, Notes) {
  let mut notes = Notes::default();
  let Some(ni) = ni else {
    return (NiIndex::default(), notes);
  };
  let status = match ni.status().await {
    Ok(status) => status.filter(|s| s["start"].is_u64()),
    Err(err) => {
      notes.problem("the NI index", err);
      return (NiIndex::default(), notes);
    }
  };
  let Some(status) = status else {
    notes.problem(
      "the NI index",
      format!("{} has no /ni/api/status with a start", ni.base()),
    );
    return (NiIndex::default(), notes);
  };
  let count = |key: &str| status[key].as_u64();
  let index = NiIndex {
    up: true,
    chain: status["chain"].as_str().map(String::from),
    start: count("start").map(|h| h as u32),
    height: count("height").map(|h| h as u32),
    names: count("names"),
    sites: count("sites"),
    rings: count("rings"),
    ops: count("ops"),
    lag: None,
  };
  (index, notes)
}

// ---------------------------------------------------------------- blocks

/// The newest blocks: walked back from the node's tip by hash, else from ord's newest (sizes from esplora when it
/// lists blocks), else esplora's list.
async fn read_blocks(
  chain: &Chain,
  cache: &Cache,
  node: &Node,
  from_node: bool,
  count: usize,
) -> (Option<Vec<Block>>, Notes) {
  let mut notes = Notes::default();
  if let Some(rpc) = &chain.rpc
    && from_node
  {
    if node.state.as_deref() == Some("starting") {
      return (Some(Vec::new()), notes);
    }
    if let Some(tip) = &node.tip {
      match rpc_blocks(rpc, cache, &tip.hash, count).await {
        Ok(blocks) => return (Some(blocks), notes),
        Err(err) => notes.problem("the node's blocks", err),
      }
    }
  }
  if let Some(ord) = &chain.ord {
    match ord_blocks(ord, cache, count).await {
      Ok(Some(mut blocks)) => {
        if let Some(esplora) = &chain.esplora {
          esplora_sizes(esplora, cache, &mut blocks, &mut notes).await;
        }
        if blocks.iter().any(|b| b.size.is_none()) {
          notes.unknown("blocks[].size");
          notes.unknown("blocks[].weight");
        }
        notes.unknown("blocks[].mweb");
        return (Some(blocks), notes);
      }
      Ok(None) => {}
      Err(err) => notes.problem("ord's blocks", err),
    }
  }
  if let Some(esplora) = &chain.esplora
    && !cache.with(|kept| kept.lacks.contains("esplora /blocks"))
  {
    match esplora_blocks(esplora, count).await {
      Ok(Some(blocks)) => {
        for field in ["fees", "subsidy", "mweb"] {
          notes.unknown(format!("blocks[].{field}"));
        }
        return (Some(blocks), notes);
      }
      Ok(None) => {
        cache.with(|kept| kept.lacks.insert("esplora /blocks"));
      }
      Err(err) => notes.problem("esplora's blocks", err),
    }
  }
  notes.unknown("blocks");
  (None, notes)
}

/// `count` blocks back from `tip` through the node, each read once.
async fn rpc_blocks(rpc: &Rpc, cache: &Cache, tip: &str, count: usize) -> Result<Vec<Block>> {
  let mut blocks = Vec::new();
  let mut next = Some(tip.to_string());
  while let Some(hash) = next.take() {
    if blocks.len() >= count {
      break;
    }
    let key = format!("rpc:{hash}");
    let block = match cache.with(|kept| kept.blocks.get(&key)) {
      Some(block) => block,
      None => {
        let block = rpc_block(rpc, &hash).await?;
        cache.with(|kept| kept.blocks.put(key, block.clone()));
        block
      }
    };
    next = block.prev.clone();
    blocks.push(block);
  }
  Ok(blocks)
}

/// A block's summary as netview reads it (chain.js, readBlock): its header (MWEB's pool), getblock (size, weight,
/// MWEB's inputs, outputs and kernels) and getblockstats (fees).
async fn rpc_block(rpc: &Rpc, hash: &str) -> Result<Block> {
  let (header, block, stats) = futures::join!(
    rpc.call::<Value>("getblockheader", json!([hash])),
    rpc.call::<Value>("getblock", json!([hash, 1])),
    rpc.call::<Value>("getblockstats", json!([hash, STATS])),
  );
  let (header, block) = (header?, block?);
  // the genesis block has no undo data, so no stats
  let stats = stats.ok();
  let percentiles = stats.as_ref().and_then(|s| {
    s["feerate_percentiles"]
      .as_array()
      .map(|p| p.iter().filter_map(Value::as_u64).collect::<Vec<_>>())
  });
  let height = header["height"].as_u64().ok_or_else(|| Error::BadReply {
    url: rpc.url().into(),
    reason: format!("getblockheader {hash} has no height"),
  })?;
  let pool = header["mweb_amount"].as_i64();
  Ok(Block {
    height: height as u32,
    hash: hash.into(),
    prev: header["previousblockhash"].as_str().map(String::from),
    time: header["time"].as_u64().unwrap_or_default(),
    mediantime: header["mediantime"].as_u64(),
    txs: header["nTx"].as_u64(),
    size: block["size"].as_u64(),
    weight: block["weight"].as_u64(),
    fees: stats.as_ref().map(|s| BlockFees {
      min: s["minfeerate"].as_u64().unwrap_or_default(),
      max: s["maxfeerate"].as_u64().unwrap_or_default(),
      median: percentiles.as_ref().and_then(|p| p.get(2).copied()),
      percentiles: percentiles.clone(),
      avg: s["avgfeerate"].as_u64().unwrap_or_default(),
      total: s["totalfee"].as_u64().unwrap_or_default(),
    }),
    subsidy: stats.as_ref().and_then(|s| s["subsidy"].as_u64()),
    mweb: block
      .get("mweb")
      .filter(|mweb| mweb.is_object())
      .map(|mweb| {
        let len = |key: &str| mweb[key].as_array().map(|items| items.len() as u64);
        BlockMweb {
          kernels: len("kernels")
            .or_else(|| header["mweb_header"]["num_kernels"].as_u64())
            .unwrap_or_default(),
          inputs: len("inputs").unwrap_or_default(),
          outputs: len("outputs").unwrap_or_default(),
          pool: pool.map(|p| p as u64),
          change: pool
            .zip(header["prev_mweb_amount"].as_i64())
            .map(|(p, q)| p - q),
        }
      }),
    ni: None,
    ours: Vec::new(),
  })
}

/// `count` blocks back from ord's newest, by hash; sizes, weights and MWEB are not in ord's answer.
/// None when ord can't describe its newest block (a gateway without /r/blockinfo).
async fn ord_blocks(ord: &Ord, cache: &Cache, count: usize) -> Result<Option<Vec<Block>>> {
  let Some(height) = ord.blockheight().await? else {
    return Ok(Some(Vec::new()));
  };
  let mut blocks = Vec::new();
  // the newest by its height, then each by the hash before it
  let mut next = Some(height.to_string());
  while let Some(query) = next.take() {
    if blocks.len() >= count {
      break;
    }
    let key = format!("ord:{query}");
    let block = match cache.with(|kept| kept.blocks.get(&key)) {
      Some(block) => block,
      None => {
        let Some(info) = ord.block_info(&query).await? else {
          if blocks.is_empty() {
            return Ok(None);
          }
          break;
        };
        let block = block_from_ord(info);
        cache.with(|kept| {
          kept
            .blocks
            .put(format!("ord:{}", block.hash), block.clone())
        });
        block
      }
    };
    next = block.prev.clone();
    blocks.push(block);
  }
  Ok(Some(blocks))
}

fn block_from_ord(info: BlockInfo) -> Block {
  Block {
    height: info.height,
    hash: info.hash,
    prev: info.previous_block,
    time: info.timestamp,
    mediantime: info.median_time,
    txs: Some(info.transaction_count),
    size: None,
    weight: None,
    fees: Some(BlockFees {
      min: info.min_fee_rate,
      max: info.max_fee_rate,
      median: info.feerate_percentiles.get(2).copied(),
      percentiles: Some(info.feerate_percentiles),
      avg: info.average_fee_rate,
      total: info.total_fee,
    }),
    subsidy: Some(info.subsidy),
    mweb: None,
    ni: None,
    ours: Vec::new(),
  }
}

/// Sizes and weights from esplora's block lists (ten a page), for blocks read from ord.
async fn esplora_sizes(esplora: &Esplora, cache: &Cache, blocks: &mut [Block], notes: &mut Notes) {
  let mut from = blocks.first().map(|b| b.height);
  while let Some(height) = from.take() {
    if cache.with(|kept| kept.lacks.contains("esplora /blocks"))
      || !blocks
        .iter()
        .any(|b| b.size.is_none() && b.height <= height)
    {
      break;
    }
    match esplora.blocks(Some(height)).await {
      Ok(Some(list)) => {
        for item in &list {
          if let Some(block) = blocks.iter_mut().find(|b| item["id"] == b.hash.as_str()) {
            block.size = item["size"].as_u64();
            block.weight = item["weight"].as_u64();
          }
        }
        from = list
          .iter()
          .filter_map(|item| item["height"].as_u64())
          .min()
          .filter(|lowest| *lowest > 0 && *lowest < u64::from(height))
          .map(|lowest| lowest as u32 - 1);
      }
      Ok(None) => {
        cache.with(|kept| kept.lacks.insert("esplora /blocks"));
      }
      Err(err) => notes.problem("esplora's blocks", err),
    }
  }
}

/// `count` blocks from esplora's lists, newest first; None when it doesn't list blocks.
async fn esplora_blocks(esplora: &Esplora, count: usize) -> Result<Option<Vec<Block>>> {
  let mut blocks = Vec::<Block>::new();
  let mut from = None;
  loop {
    let Some(list) = esplora.blocks(from).await? else {
      return Ok(None);
    };
    for item in &list {
      let bad = || Error::BadReply {
        url: esplora.base().into(),
        reason: "a block without an id, height or timestamp".into(),
      };
      blocks.push(Block {
        height: item["height"].as_u64().ok_or_else(bad)? as u32,
        hash: item["id"].as_str().ok_or_else(bad)?.into(),
        prev: item["previousblockhash"].as_str().map(String::from),
        time: item["timestamp"].as_u64().ok_or_else(bad)?,
        mediantime: item["mediantime"].as_u64(),
        txs: item["tx_count"].as_u64(),
        size: item["size"].as_u64(),
        weight: item["weight"].as_u64(),
        fees: None,
        subsidy: None,
        mweb: None,
        ni: None,
        ours: Vec::new(),
      });
      if blocks.len() >= count {
        return Ok(Some(blocks));
      }
    }
    match blocks.last().map(|b| b.height) {
      Some(lowest) if lowest > 0 && !list.is_empty() => from = Some(lowest - 1),
      _ => return Ok(Some(blocks)),
    }
  }
}

// ---------------------------------------------------------------- what happened on The New Internet

/// Every block's ops, as netview finds them (packages/netview/src/ord.js); null without ord.
async fn read_ni(chain: &Chain, cache: &Cache, blocks: &mut [Block], index: &Index) -> Notes {
  let mut notes = Notes::default();
  let Some(ord) = &chain.ord else {
    notes.unknown("blocks[].ni");
    return notes;
  };
  let wanted = blocks
    .iter()
    .map(|b| (b.height, b.hash.clone()))
    .collect::<Vec<_>>();
  let views = stream::iter(wanted)
    .map(|(height, hash)| async move {
      block_ni(ord, chain.ni.as_ref(), cache, height, &hash, index).await
    })
    .buffered(AT_ONCE)
    .collect::<Vec<_>>()
    .await;
  let mut failed = false;
  for (block, view) in blocks.iter_mut().zip(views) {
    block.ni = Some(match view {
      Ok(view) => view,
      Err(err) => {
        if !failed {
          notes.problem("what happened on The New Internet", err);
          failed = true;
        }
        BlockNi {
          error: true,
          ..BlockNi::default()
        }
      }
    });
  }
  notes
}

/// One block on The New Internet: its inscriptions (ord) and its ops, with the NI index's verdict on each. Kept until
/// ord or the index read further, and for good once it is final.
async fn block_ni(
  ord: &Ord,
  ni: Option<&NiApi>,
  cache: &Cache,
  height: u32,
  hash: &str,
  index: &Index,
) -> Result<BlockNi> {
  let heights = (index.ord.height, index.ni.height);
  if let Some((view, then)) = cache.with(|kept| kept.ni.get(hash))
    && (view.is_final || then == heights)
  {
    return Ok(view);
  }
  let mut out = BlockNi::default();
  if !index.ord.up || index.ord.height.is_none_or(|h| h < height) {
    out.pending = index.ord.up;
    return Ok(out);
  }
  let Some(listed) = listed(ord, cache, height, hash).await? else {
    out.pending = true;
    return Ok(out);
  };
  out.inscriptions = Some(listed.ids.len() as u64);
  out.inscriptions_more = listed.more;
  let n = &index.ni;
  out.active = n.up && n.start.is_some_and(|start| height >= start);
  match ni {
    Some(ni) if out.active => {
      if n.height.is_none_or(|h| h < height) {
        out.pending = true;
        return Ok(out);
      }
      let candidates = candidates(ord, cache, hash, &listed.ids).await?;
      out.more = candidates.len().saturating_sub(MAX_CANDIDATES) as u64;
      let judged = stream::iter(candidates.into_iter().take(MAX_CANDIDATES))
        .map(|candidate| async move { judge(ord, ni, cache, candidate).await })
        .buffered(AT_ONCE)
        .collect::<Vec<_>>()
        .await;
      for op in judged {
        out.ops.extend(op?);
      }
      out.is_final = n.height.is_some_and(|h| h >= height + FINAL_DEPTH);
    }
    // below the start nothing ever counts; without an index, it may start later
    _ => {
      out.active = false;
      out.is_final = n.up;
    }
  }
  cache.with(|kept| kept.ni.put(hash.into(), (out.clone(), heights)));
  Ok(out)
}

/// A block's inscription ids, kept once ord has the block; None while ord is on another chain at this height (or
/// mid-reorg): read again later.
async fn listed(ord: &Ord, cache: &Cache, height: u32, hash: &str) -> Result<Option<Listed>> {
  if let Some(listed) = cache.with(|kept| kept.listed.get(hash)) {
    return Ok(Some(listed));
  }
  if ord.block_hash(height).await?.as_deref() != Some(hash) {
    return Ok(None);
  }
  let mut ids = Vec::new();
  let mut more = true;
  let mut page = 0;
  while more && page < MAX_PAGES {
    let next = ord
      .block_inscriptions(height, page)
      .await?
      .ok_or_else(|| Error::BadReply {
        url: ord.base().into(),
        reason: format!("no inscriptions list for block {height}"),
      })?;
    ids.extend(next.ids);
    more = next.more;
    page += 1;
  }
  let listed = Listed { ids, more };
  cache.with(|kept| kept.listed.put(hash.into(), listed.clone()));
  Ok(Some(listed))
}

fn media_type(content_type: &str) -> String {
  content_type
    .split(';')
    .next()
    .unwrap_or_default()
    .trim()
    .to_ascii_lowercase()
}

/// Could it be an op: JSON or plain text by its own type, bound, no delegate of another type (ni-indexer's rule).
fn is_candidate(info: &Value) -> bool {
  let Some(content_type) = info["content_type"].as_str() else {
    return false;
  };
  if !matches!(
    media_type(content_type).as_str(),
    "application/json" | "text/plain"
  ) {
    return false;
  }
  if info["charms"]
    .as_array()
    .is_some_and(|charms| charms.iter().any(|c| c == "unbound"))
  {
    return false;
  }
  info["effective_content_type"].is_null() || info["effective_content_type"] == info["content_type"]
}

/// A block's inscriptions that could be ops, 100 described at a time; kept.
async fn candidates(
  ord: &Ord,
  cache: &Cache,
  hash: &str,
  ids: &[String],
) -> Result<Vec<Candidate>> {
  if let Some(candidates) = cache.with(|kept| kept.candidates.get(hash)) {
    return Ok(candidates);
  }
  let mut out = Vec::new();
  for part in ids.chunks(100) {
    let infos = ord.inscriptions(part).await?;
    if infos.len() != part.len() {
      return Err(Error::BadReply {
        url: format!("{}/inscriptions", ord.base()),
        reason: format!("{} inscriptions for {} asked", infos.len(), part.len()),
      });
    }
    for (id, info) in part.iter().zip(&infos) {
      if is_candidate(info) {
        out.push(Candidate {
          id: id.clone(),
          parent: info["parents"][0].as_str().map(String::from),
        });
      }
    }
  }
  cache.with(|kept| kept.candidates.put(hash.into(), out.clone()));
  Ok(out)
}

/// The op an inscription's body is, decoded as strictly as ni-protocol says; kept (bodies never change). An op is the
/// inscription's own body, so one with a delegate is none, whatever /content serves for it: POST /inscriptions only
/// tells a delegate of another content type, and /r/inscription tells them all.
async fn op_of(ord: &Ord, cache: &Cache, id: &str) -> Result<Option<Op>> {
  if let Some(op) = cache.with(|kept| kept.ops.get(id)) {
    return Ok(op);
  }
  let op = match ord.content(id).await? {
    Some(content) if content.raw.len() <= MAX_OP_BYTES => content.op(),
    _ => None,
  };
  let op = match op {
    Some(op) => match ord.recursive(id).await? {
      Some(info) if info["delegate"].is_null() => Some(op),
      _ => None,
    },
    None => None,
  };
  cache.with(|kept| kept.ops.put(id.into(), op.clone()));
  Ok(op)
}

/// What the NI index says of one op: a name counts if it is the name's winning registration, a version if the site
/// lists it, a `set` if its parent is the winning registration, a ring if the index knows it.
async fn judge(ord: &Ord, ni: &NiApi, cache: &Cache, candidate: Candidate) -> Result<Option<NiOp>> {
  let Some(op) = op_of(ord, cache, &candidate.id).await? else {
    return Ok(None);
  };
  let Candidate { id, parent } = candidate;
  let parent_op = match &parent {
    Some(parent) if matches!(op, Op::Set { .. } | Op::Ring { .. }) => {
      op_of(ord, cache, parent).await?
    }
    _ => None,
  };
  Ok(Some(match op {
    Op::Name { name } => {
      let counts = ni
        .name(&name)
        .await?
        .is_some_and(|info| info.registration.id == id);
      NiOp::Name { id, name, counts }
    }
    Op::Set { site, .. } => match parent_op {
      Some(Op::Name { name }) => {
        let counts = ni
          .name(&name)
          .await?
          .is_some_and(|info| Some(&info.registration.id) == parent.as_ref());
        NiOp::Set {
          id,
          name: Some(name),
          site: Some(site),
          counts,
        }
      }
      _ => NiOp::Set {
        id,
        name: None,
        site: None,
        counts: false,
      },
    },
    Op::Commit { tree, message, .. } => {
      let site = match &parent {
        Some(root) => ni.site(root, "").await?,
        None => None,
      };
      let listed = site.as_ref().and_then(|site| {
        site["versions"]
          .as_array()?
          .iter()
          .find(|v| v["id"] == id.as_str())
          .cloned()
      });
      NiOp::Commit {
        version: listed.as_ref().and_then(|v| v["number"].as_u64()),
        counts: listed.is_some(),
        id,
        root: parent,
        message,
        files: tree.len() as u64,
      }
    }
    Op::Ring { title, members } => {
      // a ring op that is a child of a ring is that ring's new member list
      let ring = match (parent_op, parent) {
        (Some(Op::Ring { .. }), Some(parent)) => parent,
        _ => id.clone(),
      };
      let counts = ni.ring(&ring).await?.is_some();
      NiOp::Ring {
        update: ring != id,
        id,
        ring,
        title: Some(title),
        members: members.len() as u64,
        counts,
      }
    }
    // guestbooks aren't in netview's JSON yet: both sides add them together, field for field
    Op::Sign { .. } | Op::Guestbook { .. } => return Ok(None),
  }))
}

// ---------------------------------------------------------------- the wallet's own

/// Where each transaction of the wallet's unfinished operations is: the mempool (the node's own list when it gave
/// one), a block (marked in the view's when it is one of them), or unknown.
async fn mark_ours(
  chain: &Chain,
  view: &mut NetworkView,
  pending: &[Operation],
  in_mempool: Option<&HashSet<String>>,
) {
  let txs = pending
    .iter()
    .flat_map(|op| op.txids.iter().map(move |txid| (op, txid.clone())))
    .collect::<Vec<_>>();
  let places = stream::iter(txs.iter().map(|(_, txid)| txid.clone()).collect::<Vec<_>>())
    .map(|txid| async move {
      if in_mempool.is_some_and(|txids| txids.contains(&txid)) {
        return Ok(Place::Mempool);
      }
      chain.place(&txid).await
    })
    .buffered(AT_ONCE)
    .collect::<Vec<_>>()
    .await;
  for ((op, txid), place) in txs.into_iter().zip(places) {
    let (place, height) = match place {
      Ok(Place::Mempool) => {
        view.mempool.ours.push(txid.clone());
        ("mempool", None)
      }
      Ok(Place::Block(height)) => {
        if let Some(block) = view
          .blocks
          .iter_mut()
          .flatten()
          .find(|b| b.height == height)
        {
          block.ours.push(txid.clone());
        }
        ("block", Some(height))
      }
      Ok(Place::Unknown) => ("unknown", None),
      Err(err) => {
        view.problems.push(format!("where {txid} is: {err}"));
        ("unknown", None)
      }
    };
    view.ours.push(Ours {
      txid,
      operation: op.id.clone(),
      kind: op.kind,
      state: op.state,
      place: place.into(),
      height,
    });
  }
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{
      http::{Http, Method, Request, Response},
      network::Endpoints,
    },
    std::sync::Arc,
  };

  const RPC: &str = "http://node.test";
  const ORD: &str = "http://ord.test";
  const NI: &str = "http://ni.test";
  const ESPLORA: &str = "http://esplora.test/api";
  const NETVIEW: &str = "http://netview.test/api/network";
  const NOW: u64 = 1_793_472_600_000;

  fn h(n: u32) -> String {
    format!("{n:064x}")
  }

  fn id(n: u32) -> String {
    format!("{}i0", "ab".repeat(31) + &format!("{n:02x}"))
  }

  fn txid(c: char) -> String {
    c.to_string().repeat(64)
  }

  /// Servers in memory: GETs by URL, RPC calls by method (or "method first-param"), and POST /inscriptions from the
  /// inscriptions it describes. It counts the requests.
  #[derive(Default)]
  struct Fake {
    get: HashMap<String, Response>,
    rpc: HashMap<String, Value>,
    inscriptions: HashMap<String, Value>,
    asked: Mutex<Vec<String>>,
  }

  fn json_response(status: u16, body: Value) -> Response {
    Response {
      status,
      headers: vec![("content-type".into(), "application/json".into())],
      body: serde_json::to_vec(&body).unwrap(),
    }
  }

  impl Fake {
    fn json(&mut self, url: impl Into<String>, body: Value) {
      self.get.insert(url.into(), json_response(200, body));
    }

    fn text(&mut self, url: impl Into<String>, body: &str) {
      self.get.insert(
        url.into(),
        Response {
          status: 200,
          headers: vec![("content-type".into(), "text/plain".into())],
          body: body.as_bytes().to_vec(),
        },
      );
    }

    fn asked(&self, part: &str) -> usize {
      self
        .asked
        .lock()
        .unwrap()
        .iter()
        .filter(|a| a.contains(part))
        .count()
    }
  }

  #[async_trait::async_trait]
  impl Http for Fake {
    async fn send(&self, request: Request) -> Result<Response> {
      if request.method == Method::Post && request.url == RPC {
        let body = serde_json::from_slice::<Value>(request.body.as_deref().unwrap()).unwrap();
        let method = body["method"].as_str().unwrap();
        let first = &body["params"][0];
        let first = first
          .as_str()
          .map_or_else(|| first.to_string(), String::from);
        self
          .asked
          .lock()
          .unwrap()
          .push(format!("rpc {method} {first}"));
        return Ok(
          match self
            .rpc
            .get(&format!("{method} {first}"))
            .or_else(|| self.rpc.get(method))
          {
            Some(reply) if reply.get("code").is_some() => {
              json_response(500, json!({ "result": null, "error": reply }))
            }
            Some(reply) => json_response(200, json!({ "result": reply, "error": null })),
            None => json_response(
              500,
              json!({ "result": null, "error": { "code": -32601, "message": "Method not found" } }),
            ),
          },
        );
      }
      self.asked.lock().unwrap().push(request.url.clone());
      if request.method == Method::Post && request.url == format!("{ORD}/inscriptions") {
        let ids = serde_json::from_slice::<Vec<String>>(request.body.as_deref().unwrap()).unwrap();
        let infos = ids.iter().map(|id| self.inscriptions[id].clone()).collect();
        return Ok(json_response(200, Value::Array(infos)));
      }
      Ok(self.get.get(&request.url).cloned().unwrap_or(Response {
        status: 404,
        headers: Vec::new(),
        body: b"not found".to_vec(),
      }))
    }
  }

  fn chain(fake: Fake, endpoints: Endpoints) -> (Arc<Fake>, Chain) {
    let fake = Arc::new(fake);
    let chain = Chain::new(Network::Regtest, &endpoints, None, fake.clone()).unwrap();
    (fake, chain)
  }

  fn operation(id: &str, kind: PlanKind, state: OpState, txids: &[String]) -> Operation {
    Operation {
      id: id.into(),
      kind,
      state,
      txids: txids.to_vec(),
      name: None,
      site: None,
      final_height: None,
      money: None,
      signature: None,
      error: None,
      created_at: "2026-10-31T12:00:00.000Z".into(),
      updated_at: "2026-10-31T12:00:00.000Z".into(),
    }
  }

  /// Block 101 holds a name claim (alice.ltc), its pointer, a site's version 2, a new webring and a picture; block
  /// 100 nothing. ord and the NI index (our ord fork) have read both.
  fn ord_and_index(fake: &mut Fake) {
    let (name, set, commit, ring, picture, root) = (id(1), id(2), id(3), id(4), id(5), id(9));
    fake.json(
      format!("{ORD}/status"),
      json!({ "chain": "regtest", "height": 101, "inscriptions": 6, "rune_index": true, "runes": 0,
        "sat_index": false, "address_index": true }),
    );
    fake.json(format!("{ORD}/r/blockhash/101"), json!(h(101)));
    fake.json(format!("{ORD}/r/blockhash/100"), json!(h(100)));
    fake.json(
      format!("{ORD}/inscriptions/block/101/0"),
      json!({ "ids": [name, set, commit, ring, picture], "more": false, "page_index": 0 }),
    );
    fake.json(
      format!("{ORD}/inscriptions/block/100/0"),
      json!({ "ids": [], "more": false, "page_index": 0 }),
    );
    let info = |id: &str, kind: &str, parent: Option<&str>| {
      json!({ "id": id, "content_type": kind, "effective_content_type": kind, "charms": [],
        "parents": parent.map(|p| vec![p]).unwrap_or_default() })
    };
    for (id, kind, parent, body) in [
      (&name, "text/plain;charset=utf-8", None, json!("alice.ltc")),
      (
        &set,
        "application/json",
        Some(&name),
        json!({ "p": "ni", "op": "set", "site": root }),
      ),
      (
        &commit,
        "application/json",
        Some(&root),
        json!({ "p": "ni", "op": "commit", "tree": { "index.html": id(7), "about.html": id(8) },
          "message": "add\u{1b}[2J guestbook" }),
      ),
      (
        &ring,
        "text/plain;charset=utf-8",
        None,
        json!({ "p": "ni", "op": "ring", "title": "Area 51", "members": ["alice.ltc", "bob.ltc"] }),
      ),
    ] {
      fake
        .inscriptions
        .insert(id.clone(), info(id, kind, parent.map(String::as_str)));
      fake.get.insert(
        format!("{ORD}/content/{id}"),
        Response {
          status: 200,
          headers: vec![("content-type".into(), kind.into())],
          body: match body.as_str() {
            Some(text) => text.as_bytes().to_vec(),
            None => serde_json::to_vec(&body).unwrap(),
          },
        },
      );
      fake.json(
        format!("{ORD}/r/inscription/{id}"),
        json!({ "id": id, "content_type": kind, "delegate": null }),
      );
    }
    fake
      .inscriptions
      .insert(picture.clone(), info(&picture, "image/png", None));
    fake.json(
      format!("{NI}/ni/api/status"),
      json!({ "chain": "regtest", "start": 0, "height": 101, "names": 1 }),
    );
    fake.json(
      format!("{NI}/ni/api/name/alice.ltc"),
      json!({ "name": "alice.ltc", "registration": { "id": name } }),
    );
    fake.json(
      format!("{NI}/ni/api/site/{root}"),
      json!({ "root": root, "versions": [{ "id": id(6), "number": 1 }, { "id": commit, "number": 2 }] }),
    );
    fake.json(format!("{NI}/ni/api/ring/{ring}"), json!({ "id": ring }));
  }

  fn expected_ops() -> Vec<NiOp> {
    vec![
      NiOp::Name {
        id: id(1),
        name: "alice.ltc".into(),
        counts: true,
      },
      NiOp::Set {
        id: id(2),
        name: Some("alice.ltc".into()),
        site: Some(id(9)),
        counts: true,
      },
      NiOp::Commit {
        id: id(3),
        root: Some(id(9)),
        version: Some(2),
        message: Some("add\u{1b}[2J guestbook".into()),
        files: 2,
        counts: true,
      },
      NiOp::Ring {
        id: id(4),
        ring: id(4),
        update: false,
        title: Some("Area 51".into()),
        members: 2,
        counts: true,
      },
    ]
  }

  /// A regtest node at block 101 with three waiting transactions, one of them the wallet's.
  fn node(fake: &mut Fake) {
    fake.rpc.insert(
      "getblockchaininfo".into(),
      json!({ "chain": "regtest", "blocks": 101, "headers": 101, "bestblockhash": h(101),
        "mediantime": NOW / 1000 - 600, "verificationprogress": 1, "initialblockdownload": false,
        "size_on_disk": 123_456,
        "softforks": { "mweb": { "type": "bip9", "bip9": { "status": "defined" }, "active": false } } }),
    );
    fake.rpc.insert(
      "getnetworkinfo".into(),
      json!({ "subversion": "/LitecoinCore:0.21.5.8/", "connections": 2, "connections_in": 0,
        "connections_out": 2 }),
    );
    fake.rpc.insert("uptime".into(), json!(600));
    fake.rpc.insert(
      "getmempoolinfo".into(),
      json!({ "size": 3, "bytes": 600, "usage": 4000, "maxmempool": 300_000_000,
        "mempoolminfee": 0.00001, "minrelaytxfee": 0.00001 }),
    );
    fake.rpc.insert(
      "getrawmempool".into(),
      json!({
        txid('a'): { "vsize": 200, "weight": 800, "fees": { "base": 0.00000800, "ancestor": 0.00000800 },
          "ancestorsize": 200 },
        txid('c'): { "vsize": 150, "weight": 600, "fees": { "base": 0.00004500, "ancestor": 0.00004500 },
          "ancestorsize": 150 },
        txid('d'): { "vsize": 250, "fee": 0.00000250 }
      }),
    );
    fake
      .rpc
      .insert("estimatesmartfee 1".into(), json!({ "feerate": 0.00002 }));
    fake.rpc.insert(
      "estimatesmartfee 3".into(),
      json!({ "errors": ["Insufficient data or no feerate found"], "blocks": 3 }),
    );
    fake.rpc.insert(
      "estimatesmartfee 6".into(),
      json!({ "code": -32603, "message": "Fee estimation disabled" }),
    );
    for (height, txs) in [(101, 3), (100, 1)] {
      let hash = h(height);
      fake.rpc.insert(
        format!("getblockheader {hash}"),
        json!({ "height": height, "previousblockhash": h(height - 1), "time": NOW / 1000 - 150 * u64::from(102 - height),
          "mediantime": NOW / 1000 - 900, "nTx": txs }),
      );
      fake.rpc.insert(
        format!("getblock {hash}"),
        json!({ "size": 1200, "weight": 4000, "tx": [] }),
      );
      fake.rpc.insert(
        format!("getblockstats {hash}"),
        json!({ "totalfee": 5000, "minfeerate": 1, "maxfeerate": 30, "avgfeerate": 12,
          "feerate_percentiles": [1, 2, 5, 7, 15], "subsidy": 5_000_000_000u64, "ins": 2, "outs": 4 }),
      );
    }
    fake.rpc.insert("getblockcount".into(), json!(101));
    // the wallet's send is in block 101 (txindex)
    fake.rpc.insert(
      format!("getrawtransaction {}", txid('b')),
      json!({ "txid": txid('b'), "confirmations": 1 }),
    );
  }

  #[tokio::test]
  async fn from_a_netview() {
    let mut fake = Fake::default();
    let netview = |part: &str| format!("{NETVIEW}/{part}");
    fake.json(
      netview("node"),
      json!({"state":"synced","chain":"regtest","network":"regtest","version":"Litecoin Core 0.21.5.8",
        "height":101,"headers":101,"sync":100,"reindexing":false,"peers":2,"peersIn":0,"peersOut":2,
        "uptime":585489,"sizeOnDisk":269033943170u64,"mweb":{"active":false,"since":null,"status":"defined"},
        "tip":{"hash":h(101),"height":101,"mediantime":1793471877},"updated":1793472600}),
    );
    fake.json(
      netview("mempool"),
      json!({"txs":427,"vsize":99735,"usage":626752,"maxUsage":300000000,"totalFee":1549353,"minFee":1,
        "blocks":0.1,"histogram":[{"from":1,"to":2,"txs":86,"vsize":19588},{"from":1000,"to":null,"txs":0,"vsize":0}],
        "next":{"txs":427,"vsize":99735,"weight":398230,"fees":1549353,"feeRange":[1,301],"medianFee":5},
        "estimates":{"1":0.997,"3":0.997,"6":null},"updated":1793472600}),
    );
    fake.json(
      netview("blocks?count=8"),
      json!({"tip":101,"blocks":[
        {"height":101,"hash":h(101),"prev":h(100),"time":1793472398,"mediantime":1793471877,"txs":428,
         "size":128269,"weight":379218,"fees":{"min":1,"max":366,"median":5,"percentiles":[1,2,5,7,15],"avg":12,
         "total":1194236},"subsidy":625000000,"mweb":{"kernels":1,"inputs":0,"outputs":1,"pool":52019331621722u64,
         "change":357713285},"ni":{"inscriptions":2,"ops":[
           {"kind":"name","id":id(1),"name":"alice.ltc","counts":true},
           {"kind":"tag","id":id(2)}],"active":true,"pending":false,"more":0,"final":false}},
        {"height":100,"hash":h(100),"prev":h(99),"time":1793472248,"mediantime":1793471700,"txs":1,
         "size":250,"weight":1000,"fees":null,"subsidy":null,"mweb":null,
         "ni":{"inscriptions":0,"ops":[],"active":true,"pending":false,"more":0,"final":false}}]}),
    );
    fake.json(
      netview("index"),
      json!({"ord":{"up":true,"chain":"regtest","height":101,"inscriptions":26848557,"runes":684,"sats":true,
        "addresses":true,"lag":0},"ni":{"up":true,"start":0,"height":101,"names":40,"sites":null,"rings":null,
        "ops":null,"lag":0},"updated":1793472600}),
    );
    // where the wallet's transactions are: esplora
    fake.json(
      format!("{ESPLORA}/tx/{}", txid('a')),
      json!({"txid":txid('a'), "status":{ "confirmed": false }}),
    );
    fake.json(
      format!("{ESPLORA}/tx/{}/status", txid('a')),
      json!({ "confirmed": false }),
    );
    fake.json(
      format!("{ESPLORA}/tx/{}/status", txid('b')),
      json!({ "confirmed": true, "block_height": 101 }),
    );
    let (fake, chain) = chain(
      fake,
      Endpoints {
        netview: Some(NETVIEW.into()),
        esplora: Some(ESPLORA.into()),
        ..Endpoints::default()
      },
    );
    let pending = [
      operation(
        "claim",
        PlanKind::NameClaim,
        OpState::Committed,
        &[txid('a')],
      ),
      operation(
        "pay",
        PlanKind::Send,
        OpState::Confirmed,
        &[txid('b'), txid('e')],
      ),
    ];
    let cache = Cache::default();
    let view = read(&chain, &cache, &pending, LIVE_BLOCKS, NOW)
      .await
      .unwrap();
    assert_eq!(view.source, Source::Netview);
    assert_eq!(
      (view.unknown.len(), view.problems.len()),
      (0, 0),
      "{view:?}"
    );
    assert_eq!(view.node.version.as_deref(), Some("Litecoin Core 0.21.5.8"));
    assert_eq!(view.node.tip.as_ref().unwrap().hash, h(101));
    assert_eq!(
      view.mempool.next.as_ref().unwrap().fee_range,
      Some(vec![1.0, 301.0])
    );
    assert_eq!(view.mempool.estimates.as_ref().unwrap()["6"], None);
    let blocks = view.blocks.as_ref().unwrap();
    assert_eq!(blocks.len(), 2);
    // an op of a kind this version doesn't know is left out, the others kept
    assert_eq!(blocks[0].ni.as_ref().unwrap().ops, expected_ops()[..1]);
    assert_eq!(
      blocks[0].mweb.as_ref().unwrap().pool,
      Some(52_019_331_621_722)
    );
    assert_eq!(view.index.ni.names, Some(40));
    // the wallet's: one waiting, one in block 101, one nobody knows
    assert_eq!(view.mempool.ours, [txid('a')]);
    assert_eq!(blocks[0].ours, [txid('b')]);
    assert!(blocks[1].ours.is_empty());
    let places = view
      .ours
      .iter()
      .map(|o| (o.operation.as_str(), o.place.as_str(), o.height))
      .collect::<Vec<_>>();
    assert_eq!(
      places,
      [
        ("claim", "mempool", None),
        ("pay", "block", Some(101)),
        ("pay", "unknown", None)
      ]
    );
    assert_eq!(fake.asked("/blocks?count=8"), 1);

    // the JSON is netview's, field for field, with the wallet's added
    let json = serde_json::to_value(&view).unwrap();
    assert_eq!(json["source"], "netview");
    assert_eq!(json["node"]["peersIn"], 0);
    assert_eq!(json["mempool"]["maxUsage"], 300_000_000);
    assert_eq!(json["blocks"][0]["ni"]["final"], false);
    assert!(json["blocks"][0]["ni"].get("error").is_none());
    assert_eq!(json["blocks"][0]["ni"]["ops"][0]["kind"], "name");
    assert_eq!(json["ours"][1]["kind"], "send");
    assert_eq!(serde_json::from_value::<NetworkView>(json).unwrap(), view);

    // a netview of another chain is no view of this one
    let mut wrong = Fake::default();
    wrong.json(netview("node"), json!({ "network": "mainnet" }));
    let (_, chain) = chain_of(wrong, NETVIEW);
    let view = read(&chain, &Cache::default(), &[], LIVE_BLOCKS, NOW)
      .await
      .unwrap();
    assert_eq!(view.source, Source::Servers);
    assert!(
      view.problems[0].contains("shows mainnet, not regtest"),
      "{:?}",
      view.problems
    );
  }

  fn chain_of(fake: Fake, netview: &str) -> (Arc<Fake>, Chain) {
    chain(
      fake,
      Endpoints {
        netview: Some(netview.into()),
        ..Endpoints::default()
      },
    )
  }

  /// Litecoin Core 24 has no softforks in getblockchaininfo: MWEB comes from getdeploymentinfo, the same entry. A node
  /// that has neither (or refuses the call) shows no MWEB, and the rest of the node still reads.
  #[tokio::test]
  async fn mweb_from_getdeploymentinfo_on_litecoin_core_24() {
    for (deployments, want) in [
      (
        Some(
          json!({ "hash": h(101), "height": 101, "deployments": { "mweb": { "type": "bip9", "active": true,
          "height": 2_265_984, "bip9": { "status": "active", "since": 2_265_984 } } } }),
        ),
        Some(MwebDeployment {
          active: true,
          since: Some(2_265_984),
          status: Some("active".into()),
        }),
      ),
      (None, None),
    ] {
      let mut fake = Fake::default();
      node(&mut fake);
      ord_and_index(&mut fake);
      let mut info = fake.rpc["getblockchaininfo"].clone();
      info.as_object_mut().unwrap().remove("softforks");
      fake.rpc.insert("getblockchaininfo".into(), info);
      fake.rpc.insert(
        "getnetworkinfo".into(),
        json!({ "subversion": "/LitecoinCore:24.0.1/", "connections": 2, "connections_in": 0,
          "connections_out": 2 }),
      );
      if let Some(reply) = deployments {
        fake.rpc.insert("getdeploymentinfo".into(), reply);
      }
      let (_fake, chain) = chain(
        fake,
        Endpoints {
          rpc: Some(RPC.into()),
          ord: Some(ORD.into()),
          indexer: Some(NI.into()),
          ..Endpoints::default()
        },
      );
      let view = read(&chain, &Cache::default(), &[], 2, NOW).await.unwrap();
      assert_eq!(view.node.version.as_deref(), Some("Litecoin Core 24.0.1"));
      assert_eq!(view.node.state.as_deref(), Some("synced"));
      assert_eq!(view.node.mweb, want);
    }
  }

  #[tokio::test]
  async fn from_the_node_ord_and_the_index_when_netview_is_not_there() {
    let mut fake = Fake::default();
    node(&mut fake);
    ord_and_index(&mut fake);
    let (fake, chain) = chain(
      fake,
      Endpoints {
        netview: Some(NETVIEW.into()),
        rpc: Some(RPC.into()),
        ord: Some(ORD.into()),
        indexer: Some(NI.into()),
        ..Endpoints::default()
      },
    );
    let pending = [
      operation(
        "claim",
        PlanKind::NameClaim,
        OpState::Committed,
        &[txid('a')],
      ),
      operation("pay", PlanKind::Send, OpState::Confirmed, &[txid('b')]),
    ];
    let cache = Cache::default();
    let view = read(&chain, &cache, &pending, 2, NOW).await.unwrap();
    assert_eq!(view.source, Source::Servers);
    assert!(view.unknown.is_empty(), "{:?}", view.unknown);
    assert_eq!(view.problems.len(), 1, "{:?}", view.problems);
    assert!(
      view.problems[0]
        .starts_with("netview: http://netview.test/api/network/node answered HTTP 404")
        && view.problems[0].ends_with("read from the servers instead"),
      "{:?}",
      view.problems
    );

    let node = &view.node;
    assert_eq!(node.state.as_deref(), Some("synced"));
    assert_eq!(
      (node.chain.as_deref(), node.network.as_deref()),
      (Some("regtest"), Some("regtest"))
    );
    assert_eq!(node.version.as_deref(), Some("Litecoin Core 0.21.5.8"));
    assert_eq!(
      (node.height, node.sync, node.peers, node.peers_out),
      (Some(101), Some(100.0), Some(2), Some(2))
    );
    assert_eq!(
      node.mweb,
      Some(MwebDeployment {
        active: false,
        since: None,
        status: Some("defined".into())
      })
    );

    // 4, 30 and 1 lit/vB: the histogram, the next block (all three fit) and the node's floor
    let mempool = &view.mempool;
    assert_eq!(
      (mempool.txs, mempool.vsize, mempool.total_fee),
      (Some(3), Some(600), Some(5550))
    );
    assert_eq!((mempool.min_fee, mempool.blocks), (Some(1.0), Some(0.0)));
    let histogram = mempool.histogram.as_ref().unwrap();
    let filled = histogram
      .iter()
      .filter(|b| b.txs > 0)
      .map(|b| (b.from, b.txs, b.vsize))
      .collect::<Vec<_>>();
    assert_eq!(filled, [(1, 1, 250), (4, 1, 200), (30, 1, 150)]);
    assert_eq!(
      mempool.next,
      Some(NextBlock {
        txs: 3,
        vsize: 600,
        weight: 2400,
        fees: 5550,
        fee_range: Some(vec![1.0, 30.0]),
        median_fee: Some(4.0),
      })
    );
    let estimates = mempool.estimates.as_ref().unwrap();
    assert_eq!(
      (estimates["1"], estimates["3"], estimates["6"]),
      (Some(2.0), None, None)
    );

    let blocks = view.blocks.as_ref().unwrap();
    assert_eq!(
      blocks.iter().map(|b| b.height).collect::<Vec<_>>(),
      [101, 100]
    );
    let fees = blocks[0].fees.as_ref().unwrap();
    assert_eq!((fees.median, fees.total), (Some(5), 5000));
    assert_eq!(
      (blocks[0].size, blocks[0].mweb.as_ref()),
      (Some(1200), None)
    );
    let ni = blocks[0].ni.as_ref().unwrap();
    assert_eq!(ni.ops, expected_ops());
    assert_eq!(
      (ni.inscriptions, ni.active, ni.pending, ni.is_final, ni.more),
      (Some(5), true, false, false, 0)
    );
    assert_eq!(blocks[1].ni.as_ref().unwrap().inscriptions, Some(0));
    assert_eq!(view.index.ord.lag, Some(0));
    assert_eq!(view.index.ni.names, Some(1));
    // the node's own mempool list, and block 101 through txindex
    assert_eq!(view.mempool.ours, [txid('a')]);
    assert_eq!(blocks[0].ours, [txid('b')]);
    assert_eq!(view.ours[1].height, Some(101));
    // a terminal never gets the chain's control characters
    assert_eq!(
      ni.ops[2].words(),
      "A site was updated to version 2: “add[2J guestbook”"
    );
    assert_eq!(ni.ops[0].words(), "alice.ltc was claimed");
    assert_eq!(
      ni.ops[3].words(),
      "A new webring, “Area 51”, with 2 members"
    );

    // again: the netview rests a minute, blocks and their ops are kept while the heights stand
    let before = (
      fake.asked("netview.test"),
      fake.asked("rpc getblockheader"),
      fake.asked("/content/"),
      fake.asked("/ni/api/name/"),
    );
    let again = read(&chain, &cache, &pending, 2, NOW + 5000).await.unwrap();
    assert_eq!(
      (
        fake.asked("netview.test"),
        fake.asked("rpc getblockheader"),
        fake.asked("/content/"),
        fake.asked("/ni/api/name/")
      ),
      before
    );
    assert!(again.changed_from(&view).is_empty());
    assert_eq!(again.problems, view.problems);
  }

  #[tokio::test]
  async fn an_inscription_with_a_delegate_is_no_op() {
    let mut fake = Fake::default();
    node(&mut fake);
    ord_and_index(&mut fake);
    // the ring's /content is its delegate's, an op of the same type: only /r/inscription tells
    fake.json(
      format!("{ORD}/r/inscription/{}", id(4)),
      json!({ "id": id(4), "content_type": "text/plain;charset=utf-8", "delegate": id(7) }),
    );
    let (_, chain) = chain(
      fake,
      Endpoints {
        rpc: Some(RPC.into()),
        ord: Some(ORD.into()),
        indexer: Some(NI.into()),
        ..Endpoints::default()
      },
    );
    let view = read(&chain, &Cache::default(), &[], 2, NOW).await.unwrap();
    let ni = view.blocks.as_ref().unwrap()[0].ni.as_ref().unwrap();
    assert_eq!(ni.ops, expected_ops()[..3]);
  }

  #[tokio::test]
  async fn a_big_mempool_by_its_totals() {
    let mut fake = Fake::default();
    node(&mut fake);
    fake.rpc.insert(
      "getmempoolinfo".into(),
      json!({ "size": 30_001, "bytes": 12_000_000, "usage": 60_000_000, "maxmempool": 300_000_000,
        "mempoolminfee": 0.00001, "minrelaytxfee": 0.00001 }),
    );
    // the wallet's waiting transaction, asked for on its own
    fake.rpc.insert(
      format!("getrawtransaction {}", txid('a')),
      json!({ "txid": txid('a') }),
    );
    let (fake, chain) = chain(
      fake,
      Endpoints {
        rpc: Some(RPC.into()),
        ..Endpoints::default()
      },
    );
    let pending = [operation(
      "claim",
      PlanKind::NameClaim,
      OpState::Committed,
      &[txid('a')],
    )];
    let view = read(&chain, &Cache::default(), &pending, 2, NOW)
      .await
      .unwrap();
    assert_eq!(fake.asked("rpc getrawmempool"), 0);
    let mempool = &view.mempool;
    assert_eq!(
      (mempool.txs, mempool.vsize, mempool.blocks),
      (Some(30_001), Some(12_000_000), Some(12.01))
    );
    assert_eq!(
      (&mempool.total_fee, &mempool.histogram, &mempool.next),
      (&None, &None, &None)
    );
    for field in ["mempool.totalFee", "mempool.histogram", "mempool.next"] {
      assert!(
        view.unknown.iter().any(|u| u == field),
        "{:?}",
        view.unknown
      );
    }
    assert_eq!(mempool.ours, [txid('a')]);
  }

  #[tokio::test]
  async fn a_netview_that_leaves_the_histogram_out() {
    let mut fake = Fake::default();
    let netview = |part: &str| format!("{NETVIEW}/{part}");
    fake.json(
      netview("node"),
      json!({ "state": "synced", "network": "regtest", "height": 101 }),
    );
    fake.json(
      netview("mempool"),
      json!({"txs":31000,"vsize":12000000,"usage":60000000,"maxUsage":300000000,"totalFee":null,"minFee":1,
        "blocks":12.03,"histogram":null,"next":null,"estimates":{"1":1,"3":1,"6":1},"updated":1793472600}),
    );
    fake.json(
      netview("blocks?count=8"),
      json!({ "tip": 101, "blocks": [] }),
    );
    fake.json(netview("index"), json!({}));
    let (_, chain) = chain_of(fake, NETVIEW);
    let view = read(&chain, &Cache::default(), &[], LIVE_BLOCKS, NOW)
      .await
      .unwrap();
    assert_eq!(view.source, Source::Netview);
    assert_eq!(view.mempool.txs, Some(31_000));
    assert_eq!(view.mempool.histogram, None);
    assert_eq!(
      view.unknown,
      ["mempool.totalFee", "mempool.histogram", "mempool.next"]
    );
  }

  #[test]
  fn a_reindex_shows_as_one_of_two_holding_still() {
    let mut moved = Moved::default();
    let t0 = 1_000_000;
    // both move: a sync from peers
    assert!(!moved.one_still(100, 50, t0));
    assert!(!moved.one_still(200, 60, t0 + 60_000));
    // the headers hold still for half an hour while the blocks climb: a reindex
    assert!(!moved.one_still(200, 70, t0 + 20 * 60_000));
    assert!(moved.one_still(200, 80, t0 + 32 * 60_000));
    // both still for half an hour: a node that stopped, not a reindex
    assert!(!moved.one_still(200, 80, t0 + 120 * 60_000));
  }

  #[test]
  fn plain_text_turns_nothing_around() {
    assert_eq!(
      plain("a\u{1b}[2Jb\u{202e}c\u{2066}d\u{2069}e\u{85}f\u{202a}g\n"),
      "a[2Jbcdefg"
    );
    assert_eq!(plain("é😀 \u{200d}x\u{a0}"), "é😀 \u{200d}x\u{a0}");
  }

  #[tokio::test]
  async fn from_esplora_and_ord_what_they_tell() {
    // the playground before netview: esplora's subset (the tip, its fixed fee advice), ord and the index
    let mut fake = Fake::default();
    ord_and_index(&mut fake);
    fake.text(format!("{ESPLORA}/blocks/tip/height"), "102");
    fake.json(
      format!("{ESPLORA}/v1/fees/recommended"),
      json!({ "fastestFee": 1, "halfHourFee": 1, "hourFee": 1, "economyFee": 1, "minimumFee": 1 }),
    );
    fake.text(format!("{ORD}/blockheight"), "101");
    for height in [101, 100] {
      let info = json!({ "hash": h(height), "height": height, "previous_block": h(height - 1),
        "timestamp": NOW / 1000 - 300, "median_time": NOW / 1000 - 900, "transaction_count": 2,
        "min_fee_rate": 1, "max_fee_rate": 9, "average_fee_rate": 3, "feerate_percentiles": [1, 1, 2, 4, 9],
        "total_fee": 900, "subsidy": 5_000_000_000u64, "total_size": 400, "total_weight": 1600 });
      fake.json(format!("{ORD}/r/blockinfo/{height}"), info.clone());
      fake.json(format!("{ORD}/r/blockinfo/{}", h(height)), info);
    }
    fake.json(
      format!("{ESPLORA}/tx/{}", txid('a')),
      json!({"txid":txid('a'), "status":{ "confirmed": false }}),
    );
    fake.json(
      format!("{ESPLORA}/tx/{}/status", txid('a')),
      json!({ "confirmed": false }),
    );
    let (fake, chain) = chain(
      fake,
      Endpoints {
        ord: Some(ORD.into()),
        indexer: Some(NI.into()),
        esplora: Some(ESPLORA.into()),
        ..Endpoints::default()
      },
    );
    let pending = [operation(
      "claim",
      PlanKind::NameClaim,
      OpState::Committed,
      &[txid('a')],
    )];
    let cache = Cache::default();
    let view = read(&chain, &cache, &pending, 2, NOW).await.unwrap();
    assert_eq!(view.source, Source::Servers);
    assert!(view.problems.is_empty(), "{:?}", view.problems);
    // known: the node's height (esplora), ord's newest two blocks with their fees, the floor, the ops
    assert_eq!(view.node.height, Some(102));
    assert_eq!(
      view.node.tip, None,
      "ord trails the node: its newest isn't the tip"
    );
    assert_eq!(view.mempool.min_fee, Some(1.0));
    assert_eq!(view.index.ord.lag, Some(1));
    let blocks = view.blocks.as_ref().unwrap();
    assert_eq!(blocks[0].fees.as_ref().unwrap().median, Some(2));
    assert_eq!(blocks[0].size, None);
    assert_eq!(blocks[0].ni.as_ref().unwrap().ops, expected_ops());
    assert_eq!(view.mempool.ours, [txid('a')]);
    // unknown, never guessed: everything else about the node, the mempool's size, the blocks' sizes and MWEB
    for path in [
      "node.version",
      "node.peers",
      "node.tip",
      "mempool.txs",
      "mempool.histogram",
      "mempool.next",
      "mempool.estimates",
      "blocks[].size",
      "blocks[].mweb",
    ] {
      assert!(
        view.unknown.iter().any(|p| p == path),
        "{path}: {:?}",
        view.unknown
      );
    }
    for path in [
      "node.height",
      "mempool.minFee",
      "blocks[].fees",
      "blocks[].ni",
    ] {
      assert!(!view.unknown.iter().any(|p| p == path), "{path}");
    }
    // esplora's missing routes are asked once
    read(&chain, &cache, &pending, 2, NOW + 5000).await.unwrap();
    assert_eq!(fake.asked("/api/mempool"), 1);
    assert_eq!(fake.asked("/api/blocks/101"), 1);

    // nothing to read from
    let (_, nothing) = self::chain(Fake::default(), Endpoints::default());
    let err = read(&nothing, &Cache::default(), &[], 8, NOW)
      .await
      .unwrap_err();
    assert_eq!(err.code(), "setup");
  }

  #[test]
  fn words_versions_and_changes() {
    assert_eq!(version("/LitecoinCore:0.21.5.8/"), "Litecoin Core 0.21.5.8");
    assert_eq!(version("/Satoshi:25.0.0/"), "Satoshi 25.0.0");
    assert_eq!(version("/LitecoinCoreX:1/"), "LitecoinCoreX 1");
    // a full block: the cheapest of 2,000 transactions of 2,000 weight units each stay out
    let txs = (0..2000)
      .map(|i| Waiting {
        weight: 2000,
        vsize: 500,
        fee: 500 * (i + 1),
        rate: (i + 1) as f64,
        package_rate: (i + 1) as f64,
        mweb: 0,
      })
      .collect::<Vec<_>>();
    let next = project_block(&txs);
    assert_eq!((next.txs, next.weight), (1998, 3_996_000));
    assert_eq!(next.fee_range, Some(vec![3.0, 2000.0]));
    assert_eq!(blocks_of(999_000 * 3), 3.0);
    assert_eq!(per_vb(0.00001), 1.0);

    let view = NetworkView::new(Network::Regtest, Source::Servers);
    let mut later = view.clone();
    later.node.uptime = Some(99);
    later.mempool.updated = Some(1);
    assert!(later.changed_from(&view).is_empty());
    later.mempool.txs = Some(1);
    later.ours.push(Ours {
      txid: txid('a'),
      operation: "x".into(),
      kind: PlanKind::Send,
      state: OpState::Revealed,
      place: "mempool".into(),
      height: None,
    });
    assert_eq!(later.changed_from(&view), ["mempool", "ours"]);
    let mut other = view.clone();
    other.network = Network::Playground;
    assert_eq!(other.changed_from(&view).len(), 6);
  }
}
