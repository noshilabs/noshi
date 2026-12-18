// The command layer against ni-core, without a network: a fake chain (ord, esplora and the NI index answering from
// memory, blocks mined on demand) behind the same Desktop the app's commands call, and the network view of it. The
// end-to-end test (apps/desktop/e2e) runs the real app on the box's regtest chain.

use {
  async_trait::async_trait,
  bitcoin::consensus::encode::deserialize_hex,
  ni_core::{
    Network,
    address::address_of,
    envelope::parse_reveal,
    http::{Http, Method, Request, Response},
    keys::{Wallet, WalletOptions},
    plan::{OutputKind, PlanKind, TxRole},
    store::Clock,
  },
  ni_desktop::{Desktop, Event, MemorySecrets, Seen, Setup, shapes::*},
  serde_json::{Value, json},
  std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::{
      Arc, Mutex,
      atomic::{AtomicU64, Ordering},
    },
    time::Duration,
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const PASSPHRASE: &str = "correct horse battery";
const ACCOUNT: u32 = 18;
const ORD: &str = "http://ord.test";
const ESPLORA: &str = "http://esplora.test/api";
const INDEXER: &str = "http://ni.test";

fn wallet() -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

struct Out {
  address: String,
  value: u64,
  inscriptions: Vec<String>,
  /// what ord says of its runes: `{ "<spaced rune>": { amount, divisibility, symbol } }`
  runes: Value,
  spent: bool,
  height: Option<u32>,
}

/// An inscription as its reveal carried it: what ord's /content and /r/children answer from.
struct Inscribed {
  id: String,
  txid: String,
  content_type: Option<String>,
  encoding: Option<String>,
  body: Vec<u8>,
  parents: Vec<String>,
}

/// A chain in memory: outputs, transactions and the tip; what is sent waits in the mempool until mine().
#[derive(Default)]
struct Chain {
  tip: u32,
  outputs: BTreeMap<String, Out>,
  txs: HashMap<String, Option<u32>>,
  names: HashMap<String, Value>,
  sent: Vec<String>,
  /// more of the mirror's answers, by URL (the browser's), and the POSTs to them
  api: HashMap<String, Value>,
  posts: Vec<String>,
  /// inscriptions' contents: content type and body
  contents: HashMap<String, (String, String)>,
  /// what every reveal sent inscribed, in the order sent
  inscribed: Vec<Inscribed>,
}

#[derive(Default)]
struct Fake(Mutex<Chain>);

impl Fake {
  fn new(coins: &[u64]) -> Arc<Self> {
    let fake = Self::default();
    {
      let mut chain = fake.0.lock().unwrap();
      chain.tip = 200;
      let address = wallet().receive(0).address;
      for (i, value) in coins.iter().enumerate() {
        chain.outputs.insert(
          format!("{}:{i}", "aa".repeat(32)),
          Out {
            address: address.clone(),
            value: *value,
            inscriptions: Vec::new(),
            runes: json!({}),
            spent: false,
            height: Some(100),
          },
        );
      }
    }
    Arc::new(fake)
  }

  fn mine(&self, blocks: u32) -> u32 {
    let mut chain = self.0.lock().unwrap();
    let height = chain.tip + 1;
    chain.tip += blocks;
    for at in chain.txs.values_mut() {
      at.get_or_insert(height);
    }
    for out in chain.outputs.values_mut() {
      out.height.get_or_insert(height);
    }
    chain.tip
  }

  fn tip(&self) -> u32 {
    self.0.lock().unwrap().tip
  }
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

fn text(body: String) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "text/plain".into())],
    body: body.into_bytes(),
  }
}

fn missing() -> Response {
  Response {
    status: 404,
    headers: Vec::new(),
    body: b"not found".to_vec(),
  }
}

/// A block's hash in the fake chain: its height in hex.
fn block_hash(height: u32) -> String {
  format!("{height:064x}")
}

fn output_json(outpoint: &str, out: &Out, tip: u32) -> Value {
  json!({
    "address": out.address, "confirmations": out.height.map_or(0, |h| tip + 1 - h), "indexed": true,
    "inscriptions": out.inscriptions, "outpoint": outpoint, "runes": out.runes, "spent": out.spent,
    "transaction": outpoint.split(':').next(), "value": out.value,
  })
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    // a name the mirror never answers for (Stop's test)
    if request.url.ends_with("/ni/api/name/hang.ltc") {
      std::future::pending::<()>().await;
    }
    let mut chain = self.0.lock().unwrap();
    let tip = chain.tip;
    let url = request.url.replace("%3A", ":");
    let path = url.split('?').next().unwrap_or_default().to_string();
    Ok(
      if path == format!("{ORD}/blockheight") || path == format!("{ESPLORA}/blocks/tip/height") {
        text(tip.to_string())
      } else if let Some(address) = path.strip_prefix(&format!("{ORD}/outputs/")) {
        let cardinal = url.ends_with("type=cardinal");
        let runic = url.ends_with("type=runic");
        let has_runes = |o: &Out| o.runes.as_object().is_some_and(|r| !r.is_empty());
        let listed = chain
          .outputs
          .iter()
          .filter(|(_, o)| o.address == address && !o.spent && o.height.is_some())
          .filter(|(_, o)| !cardinal || (o.inscriptions.is_empty() && !has_runes(o)))
          .filter(|(_, o)| !runic || (o.inscriptions.is_empty() && has_runes(o)))
          .map(|(outpoint, o)| output_json(outpoint, o, tip))
          .collect::<Vec<_>>();
        ok(Value::Array(listed))
      } else if let Some(outpoint) = path.strip_prefix(&format!("{ORD}/output/")) {
        match chain.outputs.get(outpoint) {
          Some(out) if out.height.is_some() => ok(output_json(outpoint, out, tip)),
          _ => missing(),
        }
      } else if let Some(block) = path.strip_prefix(&format!("{ORD}/r/blockinfo/")) {
        // by height or hash
        let height = match block.len() {
          64 => u32::from_str_radix(&block[56..], 16).unwrap(),
          _ => block.parse().unwrap(),
        };
        if height > tip {
          return Ok(missing());
        }
        ok(json!({ "hash": block_hash(height), "height": height,
          "previous_block": (height > 0).then(|| block_hash(height - 1)), "timestamp": 1_793_439_600,
          "median_time": 1_793_439_000, "transaction_count": 1, "min_fee_rate": 0, "max_fee_rate": 0,
          "average_fee_rate": 0, "feerate_percentiles": [0, 0, 0, 0, 0], "total_fee": 0,
          "subsidy": 5_000_000_000u64 }))
      } else if let Some(height) = path.strip_prefix(&format!("{ORD}/r/blockhash/")) {
        ok(json!(block_hash(height.parse().unwrap())))
      } else if path.starts_with(&format!("{ORD}/inscriptions/block/")) {
        ok(json!({ "ids": [], "more": false }))
      } else if path == format!("{ORD}/status") {
        ok(json!({ "chain": "regtest", "height": tip, "inscriptions": 0 }))
      } else if path == format!("{ESPLORA}/tx") && request.method == Method::Post {
        let hex = String::from_utf8(request.body.clone().unwrap()).unwrap();
        let tx = deserialize_hex::<bitcoin::Transaction>(&hex).unwrap();
        let txid = tx.compute_txid().to_string();
        // what the coins it spends carry goes on with their first sat, first in first out, as ord moves it
        let mut moving = Vec::new();
        let mut at = 0;
        for input in &tx.input {
          if let Some(out) = chain.outputs.get_mut(&input.previous_output.to_string()) {
            out.spent = true;
            moving.extend(out.inscriptions.iter().map(|id| (at, id.clone())));
            at += out.value;
          }
        }
        let revealed = parse_reveal(&tx);
        let inscribed = revealed.len();
        let utf8 = |bytes: Option<Vec<u8>>| bytes.and_then(|b| String::from_utf8(b).ok());
        for envelope in revealed {
          chain.inscribed.push(Inscribed {
            id: envelope.id,
            txid: txid.clone(),
            content_type: utf8(envelope.content_type),
            encoding: utf8(envelope.content_encoding),
            body: envelope.body.unwrap_or_default(),
            parents: envelope.parents,
          });
        }
        let mut start = 0;
        for (vout, output) in tx.output.iter().enumerate() {
          let value = output.value.to_sat();
          // a reveal's first small outputs hold its inscriptions, one each; then what moved into this output's sats
          let mut inscriptions = if vout < inscribed && value <= 10_000 {
            vec![format!("{txid}i{vout}")]
          } else {
            Vec::new()
          };
          inscriptions.extend(
            moving
              .iter()
              .filter(|(sat, _)| (start..start + value).contains(sat))
              .map(|(_, id)| id.clone()),
          );
          start += value;
          chain.outputs.insert(
            format!("{txid}:{vout}"),
            Out {
              address: address_of(&output.script_pubkey, Network::Regtest).unwrap_or_default(),
              value,
              inscriptions,
              runes: json!({}),
              spent: false,
              height: None,
            },
          );
        }
        chain.txs.insert(txid.clone(), None);
        chain.sent.push(txid.clone());
        text(txid)
      } else if let Some(rest) = path.strip_prefix(&format!("{ESPLORA}/tx/")) {
        let txid = rest.strip_suffix("/status").unwrap_or(rest);
        let status = match chain.txs.get(txid) {
          Some(Some(height)) => json!({ "confirmed": true, "block_height": height }),
          Some(None) => json!({ "confirmed": false }),
          None => return Ok(missing()),
        };
        if rest == txid {
          ok(json!({ "txid": txid, "status": status }))
        } else {
          ok(status)
        }
      } else if path == format!("{INDEXER}/ni/api/status") {
        ok(json!({ "chain": "regtest", "start": 0, "height": tip }))
      } else if let Some(name) = path.strip_prefix(&format!("{INDEXER}/ni/api/name/")) {
        chain.names.get(name).cloned().map_or_else(missing, ok)
      } else if let Some(answer) = chain.api.get(&url).cloned() {
        if request.method == Method::Post {
          chain.posts.push(url.clone());
        }
        ok(answer)
      } else if let Some(id) = path.strip_prefix(&format!("{ORD}/content/"))
        && let Some((content_type, body)) = chain.contents.get(id)
      {
        Response {
          status: 200,
          headers: vec![("content-type".into(), content_type.clone())],
          body: body.clone().into_bytes(),
        }
      } else if let Some(id) = path.strip_prefix(&format!("{ORD}/content/"))
        && let Some(revealed) = chain.inscribed.iter().find(|i| i.id == id)
      {
        // what a reveal sent, as ord serves it: its type, its encoding, its body as inscribed
        let mut headers = Vec::new();
        if let Some(content_type) = &revealed.content_type {
          headers.push(("content-type".into(), content_type.clone()));
        }
        if let Some(encoding) = &revealed.encoding {
          headers.push(("content-encoding".into(), encoding.clone()));
        }
        Response {
          status: 200,
          headers,
          body: revealed.body.clone(),
        }
      } else if let Some(rest) = path.strip_prefix(&format!("{ORD}/r/children/"))
        && let Some((parent, page)) = rest.split_once("/inscriptions/")
      {
        // a parent's children once their reveals are in a block, oldest first, all on page 0
        let children = chain
          .inscribed
          .iter()
          .filter(|i| i.parents.iter().any(|p| p == parent))
          .filter_map(|i| Some(json!({ "id": i.id, "height": (*chain.txs.get(&i.txid)?)? })))
          .collect::<Vec<_>>();
        let children = if page == "0" { children } else { Vec::new() };
        ok(json!({ "children": children, "more": false }))
      } else if let Some(id) = path.strip_prefix(&format!("{ORD}/inscription/"))
        && let Some((outpoint, out)) = chain
          .outputs
          .iter()
          .find(|(_, o)| !o.spent && o.height.is_some() && o.inscriptions.iter().any(|i| i == id))
      {
        ok(
          json!({ "id": id, "address": out.address, "satpoint": format!("{outpoint}:0"), "value": out.value,
          "height": out.height, "number": 1 }),
        )
      } else {
        missing()
      },
    )
  }
}

struct FakeClock(AtomicU64);

#[async_trait]
impl Clock for FakeClock {
  fn now_ms(&self) -> u64 {
    self.0.load(Ordering::Relaxed)
  }

  async fn sleep(&self, _: u64) {}
}

impl FakeClock {
  fn pass(&self, ms: u64) {
    self.0.fetch_add(ms, Ordering::Relaxed);
  }
}

type Events = Arc<Mutex<Vec<Value>>>;

struct App {
  home: PathBuf,
  fake: Arc<Fake>,
  clock: Arc<FakeClock>,
  secrets: Arc<MemorySecrets>,
  events: Events,
  desktop: Desktop,
}

/// A folder of its own: tests run at once, and the clock alone can give two of them the same name.
fn temp(what: &str) -> PathBuf {
  static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
  // short: the app's socket goes inside, and macOS allows a socket path of 104 bytes
  let dir = std::env::temp_dir().join(format!(
    "ni-desktop-{what}-{}-{}",
    std::process::id(),
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
  ));
  // a folder an earlier run with the same pid left
  let _ = std::fs::remove_dir_all(&dir);
  std::fs::create_dir_all(&dir).unwrap();
  dir
}

impl App {
  fn new(coins: &[u64]) -> Self {
    let home = temp("home");
    std::fs::write(
      home.join("config.json"),
      json!({ "network": "regtest", "networks": { "regtest": {
        "ord": ORD, "esplora": ESPLORA, "indexer": INDEXER, "rpc": null, "feeRate": 1 } } })
      .to_string(),
    )
    .unwrap();
    let fake = Fake::new(coins);
    let clock = Arc::new(FakeClock(AtomicU64::new(1_793_439_667_123)));
    let secrets = Arc::new(MemorySecrets::default());
    let events = Events::default();
    let desktop = Self::open(&home, &fake, &clock, &secrets, &events);
    Self {
      home,
      fake,
      clock,
      secrets,
      events,
      desktop,
    }
  }

  /// The app started on a home: what it would be after a restart.
  fn open(
    home: &Path,
    fake: &Arc<Fake>,
    clock: &Arc<FakeClock>,
    secrets: &Arc<MemorySecrets>,
    events: &Events,
  ) -> Desktop {
    let events = events.clone();
    Desktop::new(Setup {
      home: home.to_path_buf(),
      http: fake.clone(),
      clock: clock.clone(),
      env: Arc::new(|_| None),
      secrets: secrets.clone(),
      events: Arc::new(move |event: Event| {
        events
          .lock()
          .unwrap()
          .push(serde_json::to_value(event).unwrap())
      }),
    })
    .unwrap()
  }

  fn restart(&self) -> Desktop {
    Self::open(
      &self.home,
      &self.fake,
      &self.clock,
      &self.secrets,
      &self.events,
    )
  }

  async fn import(&self) -> WalletInfo {
    self
      .desktop
      .import_wallet(
        serde_json::from_value(json!({
          "phrase": PHRASE, "network": "regtest", "passphrase": PASSPHRASE, "account": ACCOUNT }))
        .unwrap(),
      )
      .await
      .unwrap()
  }

  fn saw(&self, kind: &str) -> usize {
    self
      .events
      .lock()
      .unwrap()
      .iter()
      .filter(|e| e["type"] == kind)
      .count()
  }

  fn last(&self, kind: &str) -> Value {
    self
      .events
      .lock()
      .unwrap()
      .iter()
      .rfind(|e| e["type"] == kind)
      .cloned()
      .unwrap_or(Value::Null)
  }
}

fn req<T: serde::de::DeserializeOwned>(value: Value) -> T {
  serde_json::from_value(value).unwrap()
}

async fn state_of(d: &Desktop, id: &str) -> Value {
  let detail = d.operation(req(json!({ "id": id }))).await.unwrap();
  serde_json::to_value(detail.operation.state).unwrap()
}

#[tokio::test]
async fn the_wallet_shared_with_ni() {
  let app = App::new(&[100_000_000, 50_000_000]);
  let d = &app.desktop;
  assert!(d.wallet().await.unwrap().is_none());

  let info = app.import().await;
  assert_eq!(info.receive_address, wallet().receive(0).address);
  // inscriptions come in apart from the coins
  assert_eq!(
    info.inscription_address.as_deref(),
    Some(wallet().receive(1).address.as_str())
  );
  assert_eq!(info.network, "regtest");
  assert!(!info.locked && info.backed_up);
  assert_eq!(info.has_passphrase, None);
  assert_eq!(info.balance.spendable, 150_000_000);
  assert_eq!(info.balance.settling, None);
  // the CLI's keystore, with the account it was imported at
  let keystore = std::fs::read_to_string(app.home.join("wallet.json")).unwrap();
  assert!(keystore.contains("\"account\": 18"), "{keystore}");
  assert!(!keystore.contains("abandon"));
  let again = d
    .import_wallet(req(
      json!({ "phrase": PHRASE, "network": "regtest", "passphrase": PASSPHRASE }),
    ))
    .await
    .unwrap_err();
  assert_eq!(again.code, "conflict");

  d.lock().await.unwrap();
  assert!(d.wallet().await.unwrap().unwrap().locked);
  let wrong = d
    .unlock(req(json!({ "passphrase": "not the passphrase" })))
    .await
    .unwrap_err();
  assert_eq!((wrong.code, wrong.core), ("denied", "wrong-passphrase"));
  assert!(
    !d.unlock(req(json!({ "passphrase": PASSPHRASE })))
      .await
      .unwrap()
      .locked
  );
  let words = d
    .reveal_phrase(req(json!({ "passphrase": PASSPHRASE })))
    .await
    .unwrap();
  assert_eq!(words.join(" "), PHRASE);

  // remembered on this computer: the next start unlocks by itself
  assert!(!d.settings().await.unwrap().remember_passphrase);
  d.unlock(req(json!({ "passphrase": PASSPHRASE, "remember": true })))
    .await
    .unwrap();
  assert!(d.settings().await.unwrap().remember_passphrase);
  let restarted = app.restart();
  assert!(restarted.wallet().await.unwrap().unwrap().locked);
  restarted.unlock_remembered().await;
  assert!(!restarted.wallet().await.unwrap().unwrap().locked);
  restarted
    .update_settings(req(json!({ "rememberPassphrase": false })))
    .await
    .unwrap();
  let restarted = app.restart();
  restarted.unlock_remembered().await;
  assert!(restarted.wallet().await.unwrap().unwrap().locked);

  // the lock after idle time
  d.update_settings(req(json!({ "lockAfterMinutes": 5 })))
    .await
    .unwrap();
  d.touch();
  app.clock.pass(4 * 60_000);
  assert!(!d.lock_if_idle());
  d.touch();
  app.clock.pass(5 * 60_000 + 1);
  let before = app.saw("wallet");
  assert!(d.lock_if_idle());
  assert!(d.wallet().await.unwrap().unwrap().locked);
  assert_eq!(app.saw("wallet"), before + 1);
}

#[tokio::test]
async fn a_name_from_plan_to_registered() {
  let app = App::new(&[100_000_000, 50_000_000]);
  let d = &app.desktop;
  app.import().await;
  let mut seen = Seen::default();
  d.follow_once(&mut seen).await;

  // a tip is off by default, and where the network has no tip address the setting adds none: nothing is offered
  // there, and no address is made up
  let settings = d.settings().await.unwrap();
  assert_eq!(settings.tip, 0);
  assert_eq!(d.status().await.unwrap().tip_address, None);
  let settings = d
    .update_settings(req(json!({ "tip": 20_000 })))
    .await
    .unwrap();
  assert_eq!(settings.tip, 20_000);
  d.set_plan_tip(req(json!({ "tip": 50_000 }))).await.unwrap();

  let plan = d
    .plan_name_claim(req(json!({ "name": "Zed.ltc" })))
    .await
    .unwrap();
  // ni-core's Plan as it is (the interface reads it): what leaves the balance, ops by kind and in full. Free: the
  // network fee and the postage, nothing else
  let fees = &plan.fees;
  assert_eq!(fees.total, fees.network + fees.postage);
  assert_eq!((fees.tip, plan.payments.len()), (0, 0));
  d.set_plan_tip(req(json!({ "tip": null }))).await.unwrap();
  assert_eq!(plan.kind, PlanKind::NameClaim);
  let json = serde_json::to_value(&plan).unwrap();
  assert_eq!(json["inscriptions"][0]["op"], "name");
  assert_eq!(json["inscriptions"][0]["body"]["name"], "zed.ltc");
  assert_eq!(
    json["inscriptions"][0]["contentType"],
    "text/plain;charset=utf-8"
  );
  assert_eq!(plan.blocks, 1);
  let registration = plan.inscriptions[0].id.clone();
  let id = plan.id.clone();

  let op = d.confirm(req(json!({ "planId": id }))).await.unwrap();
  assert_eq!(serde_json::to_value(op.state).unwrap(), "revealed");
  assert_eq!(app.saw("operation"), 1);
  assert!(app.home.join(format!("app/plans/{id}.json")).exists());
  let twice = d.confirm(req(json!({ "planId": id }))).await.unwrap_err();
  assert_eq!((twice.code, twice.core), ("expired", "expired"));

  let names = d.names().await.unwrap();
  assert_eq!(names.len(), 1);
  assert_eq!(
    (names[0].name.as_str(), names[0].state),
    ("zed.ltc", "claiming")
  );
  assert_eq!(names[0].registration_id, registration);
  assert_eq!(names[0].operation_id.as_deref(), Some(id.as_str()));

  // commit and reveal went out together; in a block, it is ours
  assert_eq!(app.fake.0.lock().unwrap().sent.len(), 2);
  let height = app.fake.mine(1);
  d.follow_once(&mut seen).await;
  assert_eq!(state_of(d, &id).await, "confirmed");
  assert_eq!(d.names().await.unwrap()[0].state, "registered");
  assert_eq!(d.names().await.unwrap()[0].operation_id, None);
  while app.fake.tip() < height + 5 {
    app.fake.mine(1);
    d.follow_once(&mut seen).await;
  }
  assert_eq!(state_of(d, &id).await, "final");
  let detail = d.operation(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(detail.plan.as_ref().unwrap().kind, PlanKind::NameClaim);
  let steps = detail
    .steps
    .iter()
    .map(|s| s.state.as_str())
    .collect::<Vec<_>>();
  assert_eq!(steps, ["revealed", "confirmed", "final"]);
  let history = d
    .name_history(req(json!({ "name": "zed.ltc" })))
    .await
    .unwrap();
  assert_eq!(
    history.iter().map(|e| e.kind).collect::<Vec<_>>(),
    ["registered", "claim"]
  );
  let ops = d.operations(LimitRequest::default()).await.unwrap();
  assert_eq!(ops[0].id, id);
  // the mirror holds it at the inscription address (receive(1)), where the claim put it: still this wallet's
  let held = d
    .wallet()
    .await
    .unwrap()
    .unwrap()
    .inscription_address
    .unwrap();
  app.fake.0.lock().unwrap().names.insert(
    "zed.ltc".into(),
    json!({ "name": "zed.ltc", "registration": { "id": registration, "owner": held, "height": height },
      "set": null }),
  );
  app.fake.mine(1);
  d.follow_once(&mut seen).await;
  let name = &d.names().await.unwrap()[0];
  assert_eq!(
    (name.name.as_str(), name.state, name.owner.as_str()),
    ("zed.ltc", "registered", held.as_str())
  );
}

#[tokio::test]
async fn the_network_screen() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let (mut seen, mut tip) = (Seen::default(), None);
  d.follow_once(&mut seen).await;
  d.network_once(&mut tip).await;
  assert_eq!(app.saw("network"), 0, "nobody is looking");

  // read from the servers there are: esplora's tip, ord's blocks and the index; what they don't tell is unknown
  let view = d.network().await.unwrap();
  assert_eq!(serde_json::to_value(view.source).unwrap(), "servers");
  assert_eq!(view.node.height, Some(200));
  assert_eq!(
    view.node.tip.as_ref().unwrap().hash,
    format!("{:064x}", 200)
  );
  let blocks = view.blocks.as_ref().unwrap();
  assert_eq!(blocks.len(), 8);
  assert_eq!(blocks[0].ni.as_ref().unwrap().inscriptions, Some(0));
  assert!(view.unknown.iter().any(|p| p == "node.peers"));
  assert!(view.problems.is_empty(), "{:?}", view.problems);

  // a payment: waiting, then in the next block, each sent once while the screen is open
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  let plan = d
    .plan_send(req(json!({ "to": to, "amount": 10_000_000 })))
    .await
    .unwrap();
  let op = d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  let txid = op.txids[0].clone();
  d.follow_once(&mut seen).await;
  d.network_once(&mut tip).await;
  assert_eq!(app.saw("network"), 0, "read again only every few seconds");
  app.clock.pass(5_000);
  d.follow_once(&mut seen).await;
  assert_eq!(
    app.saw("network"),
    0,
    "the follower never reads the view: its own loop does"
  );
  d.network_once(&mut tip).await;
  let event = app.last("network");
  assert_eq!(event["changed"], json!(["mempool", "ours"]));
  assert_eq!(event["network"]["mempool"]["ours"], json!([txid]));
  app.fake.mine(1);
  d.follow_once(&mut seen).await;
  d.network_once(&mut tip).await;
  let event = app.last("network");
  assert!(
    event["changed"]
      .as_array()
      .unwrap()
      .contains(&json!("blocks"))
  );
  assert_eq!(event["network"]["blocks"][0]["height"], 201);
  assert_eq!(event["network"]["blocks"][0]["ours"], json!([txid]));
  assert_eq!(event["network"]["ours"][0]["place"], "block");
  let sent = app.saw("network");
  app.clock.pass(5_000);
  d.follow_once(&mut seen).await;
  d.network_once(&mut tip).await;
  assert_eq!(app.saw("network"), sent, "nothing changed, nothing sent");
  // two minutes on the screen is closed: nothing is read
  app.clock.pass(2 * 60_000);
  app.fake.mine(1);
  d.follow_once(&mut seen).await;
  d.network_once(&mut tip).await;
  assert_eq!(app.saw("network"), sent);
}

#[tokio::test]
async fn sends_and_errors_in_the_interface_words() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  let plan = d
    .plan_send(req(json!({ "to": to, "amount": 10_000_000 })))
    .await
    .unwrap();
  // the total is what leaves the balance: the payment and the network fee
  assert_eq!(plan.fees.payment, 10_000_000);
  assert_eq!(plan.fees.total, 10_000_000 + plan.fees.network);
  assert!(
    plan.txs[0]
      .outputs
      .iter()
      .any(|o| o.kind == OutputKind::Payment && o.value == 10_000_000)
  );
  d.discard_plan(req(json!({ "planId": plan.id })))
    .await
    .unwrap();
  let gone = d
    .confirm(req(json!({ "planId": plan.id })))
    .await
    .unwrap_err();
  assert_eq!(gone.code, "expired");

  let short = d
    .plan_send(req(json!({ "to": to, "amount": 500_000_000 })))
    .await
    .unwrap_err();
  assert_eq!(short.code, "insufficient-funds");
  assert!(short.short.unwrap() > 400_000_000);
  let bad = d
    .plan_send(req(json!({ "to": to, "amount": "most" })))
    .await
    .unwrap_err();
  assert_eq!(bad.code, "invalid");
  assert_eq!(
    d.lookup_name(req(json!({ "name": "not a name!" })))
      .await
      .unwrap_err()
      .code,
    "invalid"
  );
  // the highest fee rate in Settings
  d.update_settings(req(json!({ "fees": { "maxFeeRate": 2 } })))
    .await
    .unwrap();
  let over = d
    .plan_send(req(json!({ "to": to, "amount": 1_000_000, "feeRate": 5 })))
    .await
    .unwrap_err();
  // a refusal of its own, which the review shows with a slower speed to pick
  assert_eq!(over.code, "fee-limit");
  let all = d
    .plan_send(req(json!({ "to": to, "amount": "all" })))
    .await
    .unwrap();
  let sent = all.txs[0].outputs[0].value;
  assert_eq!(sent + all.fees.network, 100_000_000);
  assert_eq!(all.fees.total, 100_000_000);
  let op = d.confirm(req(json!({ "planId": all.id }))).await.unwrap();
  assert_eq!(serde_json::to_value(op.state).unwrap(), "revealed");
  // settings: the network's servers come from config.json, as `ni` reads them
  let settings = d.settings().await.unwrap();
  assert_eq!(settings.endpoints["regtest"].ord, ORD);
  assert_eq!(settings.endpoints["regtest"].rpc, None);
  assert_eq!(settings.endpoints.len(), 5);
}

#[tokio::test]
async fn stop_gives_up_what_is_loading() {
  let app = App::new(&[]);
  let d = &app.desktop;
  // a mirror that never answers: Stop gives Go to's place up, and its request with it
  let (resolved, ()) = tokio::join!(d.resolve(req(json!({ "input": "hang.ltc" }))), async {
    tokio::time::sleep(Duration::from_millis(100)).await;
    d.stop().await.unwrap();
  });
  let err = resolved.unwrap_err();
  assert_eq!((err.code, err.message.as_str()), ("cancelled", "Stopped."));
  // with nothing loading, nothing happens; the next place loads as ever
  d.stop().await.unwrap();
  let free = d.resolve(req(json!({ "input": "zed.ltc" }))).await.unwrap();
  assert_eq!(free.location, "zed.ltc");
}

#[tokio::test]
async fn sites_in_folders() {
  let app = App::new(&[100_000_000, 50_000_000]);
  let d = &app.desktop;
  app.import().await;

  // a template's site: its files, all new
  let site = d
    .create_site(req(
      json!({ "title": "Home", "from": { "kind": "template", "template": "home" } }),
    ))
    .await
    .unwrap();
  assert_eq!((site.files, site.changes, site.versions), (6, 6, 0));
  let id = site.id.clone();
  let files = d.site_files(req(json!({ "id": id }))).await.unwrap();
  assert!(files.iter().all(|f| f.state == "new"));
  assert_eq!(
    files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(),
    [
      "about.html",
      "css/style.css",
      "favicon.ico",
      "guestbook.html",
      "img/bg.gif",
      "index.html"
    ]
  );
  let index = d
    .read_file(req(json!({ "id": id, "path": "index.html" })))
    .await
    .unwrap();
  // the site's title in its front page's <title>
  let index = index.text.unwrap();
  assert!(index.contains("<html") && index.contains("<title>Home</title>"));

  // nothing outside the folder, no dotfile, nothing through a symlink
  for path in [
    "../escape.html",
    ".ni.json",
    "a//b.html",
    "/etc/passwd",
    "css/../../x",
  ] {
    let err = d
      .write_file(req(json!({ "id": id, "path": path, "text": "x" })))
      .await
      .unwrap_err();
    assert_eq!(err.code, "invalid", "{path}");
  }
  let written = d
    .write_file(req(
      json!({ "id": id, "path": "pages/me.html", "text": "<p>me</p>" }),
    ))
    .await
    .unwrap();
  assert_eq!((written.state, written.bytes), ("new", 9));
  d.rename_file(req(
    json!({ "id": id, "from": "pages/me.html", "to": "me.html" }),
  ))
  .await
  .unwrap();
  d.delete_file(req(json!({ "id": id, "path": "me.html" })))
    .await
    .unwrap();

  // the first publish: a root and version 1; .ni.json remembers them as the `ni` CLI does
  let plan = d
    .plan_publish(req(json!({ "id": id, "message": "Hello", "rings": [] })))
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::SitePublish);
  let paths = plan
    .inscriptions
    .iter()
    .filter_map(|i| i.path.as_deref())
    .collect::<Vec<_>>();
  assert_eq!(paths.len(), 6);
  let op = d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  assert_eq!(
    op.site.as_deref(),
    Some(id.as_str()),
    "the app's id, not the root"
  );
  let site = d.site(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(site.root.as_deref(), Some(plan.inscriptions[0].id.as_str()));
  assert_eq!((site.versions, site.changes), (1, 0));
  let head = site.head.unwrap();
  assert_eq!((head.number, head.height), (1, None));
  assert_eq!(head.message.as_deref(), Some("Hello"));
  let files = d.site_files(req(json!({ "id": id }))).await.unwrap();
  assert!(files.iter().all(|f| f.state == "same"), "{files:?}");

  // an edit shows as changed
  d.write_file(req(
    json!({ "id": id, "path": "index.html", "text": "<h1>v2</h1>" }),
  ))
  .await
  .unwrap();
  let files = d.site_files(req(json!({ "id": id }))).await.unwrap();
  let index = files.iter().find(|f| f.path == "index.html").unwrap();
  assert_eq!(index.state, "changed");

  // a folder of the person's own: opened where it is, and watched
  let folder = temp("folder");
  std::fs::write(folder.join("index.html"), "<h1>mine</h1>").unwrap();
  std::fs::create_dir(folder.join(".git")).unwrap();
  #[cfg(unix)]
  std::os::unix::fs::symlink("/etc/hosts", folder.join("hosts")).unwrap();
  let picked = d.inspect_folder(&folder).unwrap();
  assert_eq!(picked.files.len(), 1);
  assert_eq!(picked.skipped, if cfg!(unix) { 1 } else { 0 });
  let desktop = Arc::new(app.restart());
  let watching = desktop.clone();
  tokio::spawn(async move { watching.run_watch().await });
  let mine = desktop
    .create_site(req(
      json!({ "title": "Mine", "from": { "kind": "folder", "path": folder } }),
    ))
    .await
    .unwrap();
  assert!(matches!(
    mine.source,
    SiteSource::Folder { watching: true, .. }
  ));
  let again = desktop
    .create_site(req(
      json!({ "title": "Again", "from": { "kind": "folder", "path": folder } }),
    ))
    .await
    .unwrap_err();
  assert_eq!(again.code, "conflict");
  tokio::time::sleep(Duration::from_millis(300)).await;
  let before = app.saw("sites");
  std::fs::write(folder.join("about.html"), "<p>new</p>").unwrap();
  let mut waited = 0;
  while app.saw("sites") == before && waited < 50 {
    tokio::time::sleep(Duration::from_millis(100)).await;
    waited += 1;
  }
  assert!(
    app.saw("sites") > before,
    "a change on disk reaches the interface"
  );
  let files = desktop
    .site_files(req(json!({ "id": mine.id })))
    .await
    .unwrap();
  assert_eq!(
    files
      .iter()
      .map(|f| (f.path.as_str(), f.state))
      .collect::<Vec<_>>(),
    [("about.html", "new"), ("index.html", "new")]
  );
  assert_eq!(desktop.sites().await.unwrap().len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_asks_and_the_person_approves() {
  let app = App::new(&[100_000_000, 50_000_000]);
  app.import().await;
  let desktop = Arc::new(app.restart());
  desktop
    .unlock(req(json!({ "passphrase": PASSPHRASE })))
    .await
    .unwrap();
  // a new agent asks before every spend, on every network, and signing guestbooks is the user's to allow
  let defaults = desktop.allowances().await.unwrap();
  assert!(
    defaults
      .iter()
      .all(|a| a.agent_id == "*" && a.mode == "ask")
  );
  assert!(!defaults[0].actions.contains(&PlanKind::GuestbookSign));
  // "By itself" on mainnet is sealed with the passphrase: locked, it isn't saved (as the CLI asks for the passphrase)
  let mainnet_auto = json!({ "agentId": "claude-code", "network": "mainnet", "mode": "auto",
    "dailyBudget": 1_000_000, "actions": ["send"] });
  desktop.lock().await.unwrap();
  let locked = desktop
    .set_allowance(req(mainnet_auto.clone()))
    .await
    .unwrap_err();
  assert_eq!(locked.code, "locked");
  // play money needs no seal, locked or not
  desktop
    .set_allowance(req(
      json!({ "agentId": "claude-code", "network": "regtest", "mode": "auto",
      "dailyBudget": 1_000_000, "actions": ["send"] }),
    ))
    .await
    .unwrap();
  desktop
    .unlock(req(json!({ "passphrase": PASSPHRASE })))
    .await
    .unwrap();
  desktop.set_allowance(req(mainnet_auto)).await.unwrap();
  assert_eq!(
    desktop
      .ni()
      .sealed("claude-code", Network::Mainnet)
      .unwrap(),
    Some(true)
  );
  desktop
    .set_allowance(req(
      json!({ "agentId": "claude-code", "network": "mainnet", "mode": "ask", "dailyBudget": 0, "actions": [] }),
    ))
    .await
    .unwrap();
  // this agent may only ask on regtest
  desktop
    .set_allowance(req(
      json!({ "agentId": "claude-code", "network": "regtest", "mode": "ask",
      "dailyBudget": 1_000_000, "actions": ["send"] }),
    ))
    .await
    .unwrap();
  let _bridge = ni_desktop::start_bridge(desktop.clone()).await.unwrap();
  let agent = Arc::new(
    ni_agent::Client::connect(&app.home, "claude-code")
      .await
      .expect("the app answers on its socket"),
  );
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  let args = |value: Value| value.as_object().unwrap().clone();
  let planned = agent
    .call("plan_send", args(json!({ "to": to, "amount": 1_000_000 })))
    .await
    .unwrap();
  let plan = &planned["structuredContent"];
  let plan_id = plan["id"].as_str().expect("a plan").to_string();

  // the agent's confirm waits for the person
  let confirming = {
    let agent = agent.clone();
    let plan_id = plan_id.clone();
    tokio::spawn(async move {
      agent
        .call("confirm", args(json!({ "planId": plan_id })))
        .await
        .unwrap()
    })
  };
  let mut waiting = None;
  for _ in 0..100 {
    let requests = desktop.requests().await.unwrap();
    if let Some(r) = requests.into_iter().find(|r| r.state == "waiting") {
      waiting = Some(r);
      break;
    }
    tokio::time::sleep(Duration::from_millis(50)).await;
  }
  let request = waiting.expect("the request reaches the Agents screen");
  assert_eq!(request.agent_id, "claude-code");
  assert_eq!(request.plan.id, plan_id);
  assert_eq!(
    serde_json::to_value(&request.plan).unwrap(),
    *plan,
    "the agent and the person see the same plan"
  );
  assert!(request.reason.contains("regtest"), "{}", request.reason);
  assert!(app.saw("request") >= 1);

  let operation = desktop
    .approve_request(req(json!({ "id": request.id })))
    .await
    .unwrap();
  assert_eq!(operation.id, plan_id);
  let answered = confirming.await.unwrap();
  assert_eq!(answered["structuredContent"]["result"], "confirmed");
  assert_eq!(
    answered["structuredContent"]["operation"]["id"],
    plan_id.as_str()
  );
  let requests = desktop.requests().await.unwrap();
  assert_eq!(requests[0].state, "approved");
  assert_eq!(requests[0].operation_id.as_deref(), Some(plan_id.as_str()));

  // the audit log: the plan, the request, the person's approval; the ask says the decision, and the person's own
  // doings are theirs; the agent is listed
  let audit = desktop.audit(AuditRequest::default()).await.unwrap();
  let outcomes = audit.iter().map(|e| e.outcome).collect::<Vec<_>>();
  assert!(outcomes.contains(&"approved"), "{outcomes:?}");
  let about = audit
    .iter()
    .filter(|e| e.request_id.as_deref() == Some(request.id.as_str()))
    .collect::<Vec<_>>();
  assert_eq!(about.len(), 2, "the ask and the decision: {audit:?}");
  assert!(about.iter().all(|e| e.outcome == "approved"));
  assert!(
    about
      .iter()
      .all(|e| e.amount == Some(request.plan.fees.total))
  );
  let decision = about.iter().find(|e| e.by == Some("you")).unwrap();
  assert_eq!(decision.tool, "decide");
  let changed = audit.iter().find(|e| e.outcome == "changed").unwrap();
  assert_eq!(
    (changed.by, changed.tool.as_str(), changed.network.as_str()),
    (Some("you"), "allowance", "regtest")
  );
  assert!(
    audit.windows(2).all(|pair| pair[0].at >= pair[1].at),
    "newest first"
  );
  let agents = desktop.agents().await.unwrap();
  assert_eq!(agents[0].id, "claude-code");
  // seen just now by the audit log's clock (the system's; this test's runs ahead)
  assert_eq!(agents[0].client, "claude-code");
  assert_ne!(agents[0].status, "disconnected");

  // a second plan, declined
  let planned = agent
    .call("plan_send", args(json!({ "to": to, "amount": 2_000_000 })))
    .await
    .unwrap();
  let plan_id = planned["structuredContent"]["id"]
    .as_str()
    .unwrap()
    .to_string();
  let confirming = {
    let agent = agent.clone();
    tokio::spawn(async move {
      agent
        .call("confirm", args(json!({ "planId": plan_id })))
        .await
        .unwrap()
    })
  };
  let mut declined = false;
  for _ in 0..100 {
    if let Some(r) = desktop
      .requests()
      .await
      .unwrap()
      .into_iter()
      .find(|r| r.state == "waiting")
    {
      desktop
        .decline_request(req(json!({ "id": r.id, "reason": "not today" })))
        .await
        .unwrap();
      declined = true;
      break;
    }
    tokio::time::sleep(Duration::from_millis(50)).await;
  }
  assert!(declined);
  let answered = confirming.await.unwrap();
  assert_eq!(answered["structuredContent"]["result"], "denied");
  assert_eq!(answered["structuredContent"]["reason"], "not today");

  // a third, out of date: a coin it spends goes to another spend, so it can't be approved; planned again here, the
  // new plan takes the old one's place in the same request
  let ask = |amount: u64| {
    let agent = agent.clone();
    let to = to.clone();
    tokio::spawn(async move {
      let planned = agent
        .call("plan_send", args(json!({ "to": to, "amount": amount })))
        .await
        .unwrap();
      let plan_id = planned["structuredContent"]["id"]
        .as_str()
        .unwrap()
        .to_string();
      agent
        .call("confirm", args(json!({ "planId": plan_id })))
        .await
        .unwrap()
    })
  };
  let waiting_one = async || {
    for _ in 0..100 {
      if let Some(r) = desktop
        .requests()
        .await
        .unwrap()
        .into_iter()
        .find(|r| r.state == "waiting" && r.redoing.is_none())
      {
        return r;
      }
      tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("no request waits");
  };
  let confirming = ask(3_000_000);
  let old = waiting_one().await;
  let coin = old.plan.txs[0].inputs[0].outpoint.clone();
  let other = desktop
    .plan_send(req(
      json!({ "to": to, "amount": 10_000_000, "coins": [coin], "feeRate": 1 }),
    ))
    .await
    .unwrap();
  desktop
    .confirm(req(json!({ "planId": other.id })))
    .await
    .unwrap();
  let mut seen = Seen::default();
  desktop.follow_once(&mut seen).await;
  let stale = desktop
    .requests()
    .await
    .unwrap()
    .into_iter()
    .find(|r| r.id == old.id)
    .unwrap();
  assert_eq!(stale.stale.as_ref().map(|s| s.reason), Some("coins"));
  assert_eq!(app.last("request")["request"]["stale"]["reason"], "coins");
  let refused = desktop
    .approve_request(req(json!({ "id": old.id })))
    .await
    .unwrap_err();
  assert_eq!(refused.code, "conflict");
  assert!(
    refused.message.contains("out of date"),
    "{}",
    refused.message
  );
  // the person changes its allowance: the request says what the allowance says now
  desktop
    .set_allowance(req(
      json!({ "agentId": "claude-code", "network": "regtest", "mode": "block", "dailyBudget": 0, "actions": [] }),
    ))
    .await
    .unwrap();
  let blocked = desktop
    .requests()
    .await
    .unwrap()
    .into_iter()
    .find(|r| r.id == old.id)
    .unwrap();
  assert!(
    blocked.reason.contains("may not confirm"),
    "{}",
    blocked.reason
  );
  desktop
    .set_allowance(req(
      json!({ "agentId": "claude-code", "network": "regtest", "mode": "ask",
      "dailyBudget": 1_000_000, "actions": ["send"] }),
    ))
    .await
    .unwrap();
  let redone = desktop
    .redo_request(req(json!({ "id": old.id })))
    .await
    .unwrap();
  assert_eq!(
    (redone.state, redone.redoing, redone.stale.is_none()),
    ("waiting", None, true)
  );
  assert_ne!(redone.plan.id, old.plan.id);
  assert!(
    !redone.plan.txs[0]
      .inputs
      .iter()
      .any(|input| input.outpoint == coin)
  );
  assert_eq!(
    app.last("request")["request"]["plan"]["id"],
    redone.plan.id.as_str()
  );
  // the audit log keeps both plans' txids, under the request
  let audit = desktop.audit(AuditRequest::default()).await.unwrap();
  let replanned = audit.iter().find(|e| e.outcome == "replanned").unwrap();
  assert_eq!(
    (replanned.request_id.as_deref(), replanned.by),
    (Some(old.id.as_str()), Some("you"))
  );
  let replan = replanned.replan.as_ref().unwrap();
  assert_eq!(
    (replan.from[0].as_str(), replan.to[0].as_str()),
    (
      old.plan.txs[0].txid.as_str(),
      redone.plan.txs[0].txid.as_str()
    )
  );
  // approved: the agent hears its request went out, as planned again
  let operation = desktop
    .approve_request(req(json!({ "id": old.id })))
    .await
    .unwrap();
  assert_eq!(operation.id, redone.plan.id);
  let answered = confirming.await.unwrap();
  assert_eq!(answered["structuredContent"]["result"], "confirmed");
  let decided = desktop
    .redo_request(req(json!({ "id": old.id })))
    .await
    .unwrap_err();
  assert_eq!(decided.code, "conflict");
}

#[tokio::test]
async fn the_browser() {
  const ROOT: &str = "1111111111111111111111111111111111111111111111111111111111111111i0";
  const V1: &str = "2222222222222222222222222222222222222222222222222222222222222222i0";
  const PAGE: &str = "2222222222222222222222222222222222222222222222222222222222222222i1";
  const BOB: &str = "3333333333333333333333333333333333333333333333333333333333333333i0";
  let app = App::new(&[100_000_000, 50_000_000]);
  app.import().await;
  let d = &app.desktop;
  let theirs = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  {
    let mut chain = app.fake.0.lock().unwrap();
    chain.names.insert(
      "bob.ltc".into(),
      json!({ "name": "bob.ltc", "registration": { "id": BOB, "owner": theirs, "height": 140 },
        "set": { "id": "x", "site": ROOT } }),
    );
    chain.api.insert(
      format!("{INDEXER}/ni/api/site/{ROOT}"),
      json!({ "root": ROOT, "owner": theirs, "versions": [{ "id": V1, "number": 1, "height": 190, "message": "hi" }],
        "version": { "id": V1, "number": 1, "height": 190, "message": "hi", "parent": null, "rings": [],
          "tree": { "index.html": PAGE } } }),
    );
    chain.contents.insert(
      PAGE.into(),
      (
        "text/html".into(),
        "<title>Bob's Bait Shop</title><p>fish".into(),
      ),
    );
  }

  // someone else's site by name: the page, in its own origin
  let t = d.resolve(req(json!({ "input": "Bob.LTC" }))).await.unwrap();
  let json = serde_json::to_value(&t).unwrap();
  assert_eq!(
    (json["kind"].clone(), json["location"].clone()),
    (json!("site"), json!("bob.ltc"))
  );
  assert_eq!(json["title"], "Bob's Bait Shop");
  assert_eq!(json["tree"]["index.html"], PAGE);
  if cfg!(windows) {
    assert!(json.get("url").is_none());
  } else {
    assert_eq!(json["url"], "nisite://bob-ltc/");
  }
  assert_eq!(
    json["owner"],
    json!({ "address": theirs, "name": "bob.ltc" })
  );
  assert_eq!(
    (json["yours"].clone(), json["editable"].clone()),
    (json!(false), json!(false))
  );
  assert_eq!(json["version"]["number"], 1);
  // Page Info's Wayback strip: every version in a block
  assert_eq!(json["history"][0]["number"], 1);
  assert_eq!(json["history"][0]["commit"], V1);
  let page = d
    .fetch(req(json!({ "location": "bob.ltc" })))
    .await
    .unwrap();
  assert_eq!((page.id.as_str(), page.from.as_str()), (PAGE, "mirror"));
  assert_eq!(
    page.text.as_deref(),
    Some("<title>Bob's Bait Shop</title><p>fish")
  );
  let gone = d
    .fetch(req(json!({ "location": "carol.ltc" })))
    .await
    .unwrap_err();
  assert_eq!(gone.code, "not-found");

  // a free name; and one this wallet is claiming, which isn't free for anyone else to claim from here
  let free = d.resolve(req(json!({ "input": "zed.ltc" }))).await.unwrap();
  assert_eq!(
    (free.kind, free.claimable),
    (ni_core::browse::TargetKind::Free, true)
  );
  d.unlock(req(json!({ "passphrase": PASSPHRASE })))
    .await
    .unwrap();
  let plan = d
    .plan_name_claim(req(json!({ "name": "zed.ltc" })))
    .await
    .unwrap();
  d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  let claiming = d.resolve(req(json!({ "input": "zed.ltc" }))).await.unwrap();
  assert_eq!(
    (claiming.kind, claiming.yours, claiming.claimable),
    (ni_core::browse::TargetKind::Name, true, false)
  );

  // bookmarks and history, kept in $NI_HOME across a restart; a visit is never reported to the mirror, and settings
  // saved when it could be (browser.reportVisits) still load
  let mark = d
    .add_bookmark(req(
      json!({ "location": "bob.ltc", "title": "Bob's", "follow": true }),
    ))
    .await
    .unwrap();
  d.record_visit(req(
    json!({ "location": "bob.ltc", "title": "Bob's Bait Shop" }),
  ))
  .await
  .unwrap();
  d.record_visit(req(
    json!({ "location": "bob.ltc/", "title": "Bob's Bait Shop" }),
  ))
  .await
  .unwrap();
  d.record_visit(req(
    json!({ "location": "about:home", "title": "The New Internet" }),
  ))
  .await
  .unwrap();
  assert!(app.fake.0.lock().unwrap().posts.is_empty());
  d.update_settings(req(json!({ "advanced": true })))
    .await
    .unwrap();
  let saved = app.home.join("app/settings.json");
  let mut settings = serde_json::from_slice::<Value>(&std::fs::read(&saved).unwrap()).unwrap();
  settings["browser"] = json!({ "reportVisits": true });
  std::fs::write(&saved, serde_json::to_vec(&settings).unwrap()).unwrap();
  let restarted = app.restart();
  assert_eq!(restarted.bookmarks().await.unwrap()[0].id, mark.id);
  let visits = restarted
    .history(req(json!({ "limit": 10 })))
    .await
    .unwrap();
  assert_eq!(
    visits
      .iter()
      .map(|v| v.location.as_str())
      .collect::<Vec<_>>(),
    ["about:home", "bob.ltc/", "bob.ltc"]
  );
  let updated = restarted
    .update_bookmark(req(json!({ "id": mark.id, "folder": "Personal Toolbar" })))
    .await
    .unwrap();
  assert_eq!(
    (updated.folder.as_deref(), updated.follow),
    (Some("Personal Toolbar"), true)
  );
  restarted
    .remove_bookmark(req(json!({ "id": mark.id })))
    .await
    .unwrap();
  restarted.clear_history().await.unwrap();
  assert!(restarted.bookmarks().await.unwrap().is_empty());
  assert!(restarted.history(req(json!({}))).await.unwrap().is_empty());

  // the address book, beside the bookmarks: kept across a restart, by label, one address once, this network's only
  let other = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: 1,
      ..WalletOptions::default()
    },
  )
  .unwrap();
  let mum = restarted
    .add_contact(req(
      json!({ "label": "Mum", "address": other.receive(0).address }),
    ))
    .await
    .unwrap();
  restarted
    .add_contact(req(
      json!({ "label": "A shop", "address": other.receive(1).address }),
    ))
    .await
    .unwrap();
  assert!(
    restarted
      .add_contact(req(
        json!({ "label": "Mother", "address": other.receive(0).address })
      ))
      .await
      .is_err()
  );
  let again = app.restart();
  assert_eq!(
    again
      .contacts()
      .await
      .unwrap()
      .iter()
      .map(|c| c.label.as_str())
      .collect::<Vec<_>>(),
    ["A shop", "Mum"]
  );
  assert_eq!(
    again
      .update_contact(req(json!({ "id": mum.id, "label": "Mum's" })))
      .await
      .unwrap()
      .label,
    "Mum's"
  );
  again
    .remove_contact(req(json!({ "id": mum.id })))
    .await
    .unwrap();
  assert_eq!(again.contacts().await.unwrap().len(), 1);

  // share links: the mirror's /ni/<name>/ until the network has a domain for site hosts, then the site's own host
  let link = async |d: &Desktop| {
    d.share_link(req(json!({ "name": "bob.ltc" })))
      .await
      .unwrap()
  };
  assert_eq!(
    link(d).await.as_deref(),
    Some("http://ord.test/ni/bob.ltc/")
  );
  let endpoints = |sites: Value| {
    json!({ "endpoints": { "regtest": { "ord": ORD, "esplora": ESPLORA, "rpc": null, "indexer": INDEXER,
      "faucet": null, "explorer": null, "sitesDomain": sites } } })
  };
  let bad = d
    .update_settings(req(endpoints(json!("https://sites.example/"))))
    .await
    .unwrap_err();
  assert_eq!(bad.code, "invalid");
  let settings = d
    .update_settings(req(endpoints(json!("Sites.Example"))))
    .await
    .unwrap();
  assert_eq!(
    settings.endpoints["regtest"].sites_domain,
    Some(Some("sites.example".into()))
  );
  assert_eq!(
    link(d).await.as_deref(),
    Some("https://bob-ltc.sites.example/")
  );
  // an update that doesn't name it leaves it; null clears it
  let mut kept = endpoints(Value::Null);
  kept["endpoints"]["regtest"]
    .as_object_mut()
    .unwrap()
    .remove("sitesDomain");
  d.update_settings(req(kept)).await.unwrap();
  assert_eq!(
    link(d).await.as_deref(),
    Some("https://bob-ltc.sites.example/")
  );
  d.update_settings(req(endpoints(Value::Null)))
    .await
    .unwrap();
  assert_eq!(
    link(d).await.as_deref(),
    Some("http://ord.test/ni/bob.ltc/")
  );

  // Remix: bob.ltc's newest version as a site of this wallet's; its files keep their inscriptions, so its first
  // version reuses them, credits bob.ltc and lists the webrings picked
  const RING: &str = "4444444444444444444444444444444444444444444444444444444444444444i0";
  let remix = d
    .create_site(req(
      json!({ "title": "Bob, remixed", "from": { "kind": "remix", "from": "bob.ltc" },
      "rings": [RING] }),
    ))
    .await
    .unwrap();
  assert_eq!(
    serde_json::to_value(&remix.source).unwrap(),
    json!({ "kind": "remix", "from": "bob.ltc@1/" })
  );
  let plan = d
    .plan_publish(req(json!({ "id": remix.id })))
    .await
    .unwrap();
  let plan = serde_json::to_value(&plan).unwrap();
  assert_eq!(
    plan["reused"],
    json!([{ "path": "index.html", "id": PAGE }])
  );
  let commit = plan["inscriptions"]
    .as_array()
    .unwrap()
    .iter()
    .find(|i| i["op"] == "commit")
    .unwrap();
  assert_eq!(commit["body"]["rings"], json!([RING]));
  assert_eq!(commit["body"]["message"], "Remixed from bob.ltc@1/");
  d.discard_plan(req(json!({ "planId": plan["id"] })))
    .await
    .unwrap();

  // a site's guestbook as its owner's rules leave it, a page at a time
  let book = json!({ "site": ROOT, "name": "bob.ltc", "rules": { "id": null, "signers": "anyone", "hide": [] },
    "entries": [{ "id": format!("{}i0", "55".repeat(32)), "height": 195, "time": 1_793_439_600,
      "name": null, "message": "Hi from nowhere" }], "count": 1, "hidden": 0, "more": false });
  {
    let mut chain = app.fake.0.lock().unwrap();
    chain
      .api
      .insert(format!("{INDEXER}/ni/api/guestbook/bob.ltc"), book.clone());
    chain
      .api
      .insert(format!("{INDEXER}/ni/api/guestbook/{ROOT}?limit=1"), book);
    chain.api.insert(
      format!("{ORD}/r/children/{ROOT}/inscriptions/0"),
      json!({ "children": [{ "id": V1, "height": 190 }], "more": false }),
    );
    chain.api.insert(
      format!("{ORD}/inscription/{ROOT}"),
      json!({ "id": ROOT, "address": theirs, "satpoint": format!("{}:0:0", &ROOT[..64]), "value": 10_000,
        "height": 180, "number": 3 }),
    );
    chain.contents.insert(
      V1.into(),
      (
        "application/json".into(),
        json!({ "p": "ni", "op": "commit", "tree": { "index.html": "i1" } }).to_string(),
      ),
    );
  }
  let guestbook = serde_json::to_value(
    d.guestbook(req(json!({ "name": "bob.ltc" })))
      .await
      .unwrap(),
  )
  .unwrap();
  assert_eq!(
    (&guestbook["site"], &guestbook["count"], &guestbook["more"]),
    (&json!(ROOT), &json!(1), &json!(false))
  );
  assert_eq!(guestbook["rules"]["id"], Value::Null);
  assert_eq!(guestbook["entries"][0]["from"], Value::Null);
  assert_eq!(guestbook["entries"][0]["text"], "Hi from nowhere");
  // Sign the Guestbook: a plan of its own kind, the sign to the inscription address
  let sign = d
    .plan_sign(req(json!({ "site": "bob.ltc", "message": "Nice bait!" })))
    .await
    .unwrap();
  assert_eq!(sign.kind, PlanKind::GuestbookSign);
  assert_eq!(sign.txs[1].outputs[0].address, wallet().receive(1).address);
  let signed = d.confirm(req(json!({ "planId": sign.id }))).await.unwrap();
  assert_eq!(app.last("operation")["operation"]["kind"], "guestbook.sign");
  assert_eq!(signed.kind, PlanKind::GuestbookSign);
  // its change is spendable at once: settling
  let balance = d.wallet().await.unwrap().unwrap().balance;
  assert_eq!(
    balance.settling,
    Some(sign.txs[0].outputs[1].value),
    "{balance:?}"
  );
  // the rules are the site's holder's
  let theirs_rules = d
    .plan_guestbook_rules(req(json!({ "site": "bob.ltc", "signers": "names" })))
    .await
    .unwrap_err();
  assert!(
    theirs_rules.message.contains("can't sign for"),
    "{}",
    theirs_rules.message
  );
  let bad = d
    .plan_guestbook_rules(req(json!({ "site": "bob.ltc", "signers": "everyone" })))
    .await
    .unwrap_err();
  assert_eq!(bad.code, "invalid");

  // mainnet's line for asking the password again (0: every spend)
  let settings = d
    .update_settings(req(json!({ "confirmAbove": 0 })))
    .await
    .unwrap();
  assert_eq!(settings.confirm_above, 0);

  // Sign Guestbook: a message that can't be a sign is refused before anything is planned
  let empty = d
    .plan_sign(req(json!({ "site": "bob.ltc", "message": "" })))
    .await
    .unwrap_err();
  assert_eq!(empty.code, "invalid", "{}", empty.message);

  // New Site's pictures, and a new passphrase
  let home = d
    .template_files(req(json!({ "id": "home" })))
    .await
    .unwrap();
  assert!(
    home
      .iter()
      .any(|f| f.path == "index.html" && f.text.is_some())
  );
  assert_eq!(
    d.template_files(req(json!({ "id": "blank" })))
      .await
      .unwrap()
      .len(),
    1
  );
  assert_eq!(
    d.template_files(req(json!({ "id": "nope" })))
      .await
      .unwrap_err()
      .code,
    "not-found"
  );
  let wrong = d
    .set_passphrase(req(
      json!({ "passphrase": "a new passphrase", "current": "not it at all" }),
    ))
    .await
    .unwrap_err();
  assert_eq!(wrong.code, "denied");
  d.set_passphrase(req(
    json!({ "passphrase": "a new passphrase", "current": PASSPHRASE }),
  ))
  .await
  .unwrap();
  d.lock().await.unwrap();
  assert_eq!(
    d.unlock(req(json!({ "passphrase": PASSPHRASE })))
      .await
      .unwrap_err()
      .code,
    "denied"
  );
  d.unlock(req(json!({ "passphrase": "a new passphrase" })))
    .await
    .unwrap();
}

#[tokio::test]
async fn a_quiet_wallet_first() {
  let app = App::new(&[]);
  let d = &app.desktop;
  // the name-first setup: on the playground only
  let draft = d.new_phrase().await.unwrap();
  let elsewhere = d
    .create_wallet(req(
      json!({ "draftId": draft.draft_id, "network": "regtest", "quiet": true }),
    ))
    .await
    .unwrap_err();
  assert_eq!(elsewhere.code, "invalid");
  let quiet = d
    .create_wallet(req(
      json!({ "draftId": draft.draft_id, "network": "playground", "quiet": true }),
    ))
    .await;
  if !ni_agent::keychain::KEEPS_ACROSS_RESTARTS {
    // A volatile keychain can't keep the only key. The same draft still works with a password.
    let err = quiet.unwrap_err();
    assert_eq!(err.code, "invalid");
    assert!(err.message.contains("keychain forgets on restart"));
    assert!(d.wallet().await.unwrap().is_none());
    let info = d
      .create_wallet(req(
        json!({ "draftId": draft.draft_id, "network": "playground", "passphrase": PASSPHRASE }),
      ))
      .await
      .unwrap();
    assert_eq!(info.network, "playground");
    assert!(info.backed_up && !info.locked);
    let restarted = app.restart();
    restarted.unlock_remembered().await;
    assert!(restarted.wallet().await.unwrap().unwrap().locked);
    restarted
      .unlock(req(json!({ "passphrase": PASSPHRASE })))
      .await
      .unwrap();
    return;
  }
  let info = quiet.unwrap();
  assert_eq!(info.network, "playground");
  assert!(!info.locked && !info.backed_up);
  assert_eq!(info.has_passphrase, Some(false));
  // nothing could open it once locked; idle time leaves it open; mainnet waits
  assert_eq!(d.lock().await.unwrap_err().code, "invalid");
  d.update_settings(req(json!({ "lockAfterMinutes": 5 })))
    .await
    .unwrap();
  app.clock.pass(6 * 60_000);
  assert!(!d.lock_if_idle());
  let mainnet = d
    .update_settings(req(json!({ "network": "mainnet" })))
    .await
    .unwrap_err();
  assert_eq!(mainnet.code, "denied");
  // the words, without a passphrase to give; and its own key opens it after a restart
  let words = d
    .reveal_phrase(req(json!({ "passphrase": "" })))
    .await
    .unwrap();
  assert_eq!(words, draft.words);
  let restarted = app.restart();
  assert!(restarted.wallet().await.unwrap().unwrap().locked);
  restarted.unlock_remembered().await;
  assert!(!restarted.wallet().await.unwrap().unwrap().locked);
  assert!(!restarted.settings().await.unwrap().remember_passphrase);

  // a passphrase: sealed with it from now on, and the app's key let go
  let info = d
    .set_passphrase(req(json!({ "passphrase": "a passphrase at last" })))
    .await
    .unwrap();
  assert_eq!(info.has_passphrase, None);
  d.lock().await.unwrap();
  d.unlock(req(json!({ "passphrase": "a passphrase at last" })))
    .await
    .unwrap();
  let restarted = app.restart();
  restarted.unlock_remembered().await;
  assert!(restarted.wallet().await.unwrap().unwrap().locked);
  // backed up too: mainnet is open
  assert_eq!(
    d.update_settings(req(json!({ "network": "mainnet" })))
      .await
      .unwrap_err()
      .code,
    "denied"
  );
  d.mark_backed_up().await.unwrap();
  let settings = d
    .update_settings(req(json!({ "network": "mainnet" })))
    .await
    .unwrap();
  assert_eq!(settings.network, "mainnet");
}

#[tokio::test]
async fn an_app_is_answered_only_once_connect_is_allowed() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let market = json!({ "app": "https://market.test" });
  // before Connect: nothing, whatever it asks
  let denied = d.app_connect(req(market.clone())).await.unwrap_err();
  assert_eq!(denied.code, "denied");
  assert_eq!(
    d.app_coins(req(
      json!({ "app": "https://market.test", "amount": 1_000 })
    ))
    .await
    .unwrap_err()
    .code,
    "denied"
  );
  assert_eq!(
    d.app_sign(req(json!({ "app": "https://market.test", "id": "ask-1" })))
      .await
      .unwrap_err()
      .code,
    "denied"
  );
  // nor is it handed a plan to get ready to buy
  assert_eq!(
    d.app_ready(req(
      json!({ "app": "https://market.test", "amount": 1_000 })
    ))
    .await
    .unwrap_err()
    .code,
    "denied"
  );
  // allowed, it sees the wallet; another app still doesn't
  d.app_allow(req(json!({ "app": "https://market.test", "allow": true })))
    .await
    .unwrap();
  let holdings = d.app_connect(req(market.clone())).await.unwrap();
  assert_eq!(holdings.balance, 100_000_000);
  // and it is listed among the connected sites, which the wallet's settings show with a Disconnect each
  assert_eq!(d.settings().await.unwrap().apps, ["https://market.test"]);
  assert_eq!(
    d.app_connect(req(json!({ "app": "https://other.test" })))
      .await
      .unwrap_err()
      .code,
    "denied"
  );
  // a look that is gone says so in the interface's words
  assert_eq!(
    d.app_sign(req(json!({ "app": "https://market.test", "id": "ask-1" })))
      .await
      .unwrap_err()
      .code,
    "expired"
  );
  // forgotten (Disconnect), gone from the list, and after a restart still forgotten
  d.app_allow(req(json!({ "app": "https://market.test", "allow": false })))
    .await
    .unwrap();
  assert!(d.settings().await.unwrap().apps.is_empty());
  assert_eq!(
    app
      .restart()
      .app_connect(req(market))
      .await
      .unwrap_err()
      .code,
    "denied"
  );
}

#[tokio::test]
async fn accounts_added_switched_and_kept_apart() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  let first = app.import().await;
  assert_eq!(
    (first.account, first.account_name.as_str()),
    (ACCOUNT, "Main")
  );
  assert_eq!(first.accounts.len(), 1);
  // the next one, named; it needs the passphrase, starts empty and isn't put in use
  assert!(
    d.add_account(req(json!({ "name": "Savings" })))
      .await
      .is_err()
  );
  let added = d
    .add_account(req(json!({ "name": "Savings", "passphrase": PASSPHRASE })))
    .await
    .unwrap();
  assert_eq!((added.index, added.name.as_str()), (ACCOUNT + 1, "Savings"));
  assert_ne!(added.address, first.receive_address);
  assert_eq!(d.wallet().await.unwrap().unwrap().account, ACCOUNT);
  // a review open on the first account, then a switch: still unlocked, its own (empty) coins, the old plan refused
  let to = wallet().receive(5).address;
  let plan = d
    .plan_send(req(json!({ "to": to, "amount": 10_000_000 })))
    .await
    .unwrap();
  assert_eq!(plan.account, ACCOUNT);
  let switched = d
    .switch_account(req(json!({ "index": ACCOUNT + 1 })))
    .await
    .unwrap();
  assert_eq!(
    (
      switched.account,
      switched.account_name.as_str(),
      switched.locked
    ),
    (ACCOUNT + 1, "Savings", false)
  );
  assert_eq!(switched.receive_address, added.address);
  assert_eq!(switched.balance.spendable, 0);
  assert!(d.confirm(req(json!({ "planId": plan.id }))).await.is_err());
  assert!(app.fake.0.lock().unwrap().sent.is_empty());
  // an app connected with one account sees only that one
  d.app_allow(req(json!({ "app": "https://market.test", "allow": true })))
    .await
    .unwrap();
  assert_eq!(d.settings().await.unwrap().apps, ["https://market.test"]);
  assert_eq!(
    d.app_connect(req(json!({ "app": "https://market.test" })))
      .await
      .unwrap()
      .balance,
    0
  );
  // kept across a restart: the account in use, its name
  let restarted = app.restart();
  let again = restarted.wallet().await.unwrap().unwrap();
  assert_eq!(
    (again.account, again.account_name.as_str()),
    (ACCOUNT + 1, "Savings")
  );
  restarted
    .rename_account(req(json!({ "index": ACCOUNT + 1, "name": "Market" })))
    .await
    .unwrap();
  let back = restarted
    .switch_account(req(json!({ "index": ACCOUNT })))
    .await
    .unwrap();
  assert_eq!(back.account, ACCOUNT);
  assert_eq!(back.balance.spendable, 100_000_000);
  assert!(restarted.settings().await.unwrap().apps.is_empty());
  assert_eq!(
    restarted
      .app_connect(req(json!({ "app": "https://market.test" })))
      .await
      .unwrap_err()
      .code,
    "denied"
  );
  assert_eq!(
    back
      .accounts
      .iter()
      .map(|a| (a.index, a.name.as_str(), a.current))
      .collect::<Vec<_>>(),
    [(ACCOUNT, "Main", true), (ACCOUNT + 1, "Market", false)]
  );
  // an account the wallet hasn't is refused
  assert!(
    restarted
      .switch_account(req(json!({ "index": 3 })))
      .await
      .is_err()
  );
}

#[tokio::test]
async fn a_site_published_with_its_credits_and_aliases_kept_from_version_to_version() {
  let app = App::new(&[100_000_000, 50_000_000]);
  let d = &app.desktop;
  app.import().await;
  let site = d
    .create_site(req(
      json!({ "title": "Archive", "from": { "kind": "template", "template": "home" } }),
    ))
    .await
    .unwrap();
  let id = site.id.clone();
  // ni-core's checks of an alias: a path of its own, naming one of the site's files
  for aliases in [
    json!({ "index.html": "index.html" }),
    json!({ "INDEX.HTM": "nope.html" }),
    json!({ "../up": "index.html" }),
  ] {
    let refused = d
      .plan_publish(req(
        json!({ "id": id, "message": "First", "rings": [], "aliases": aliases }),
      ))
      .await
      .unwrap_err();
    assert_eq!(refused.code, "invalid", "{aliases}: {}", refused.message);
  }
  // version 1 with its credits in the root, empty ones left out, and an alias
  let v1 = d
    .plan_publish(req(json!({ "id": id, "message": "First", "rings": [],
      "credits": { "creator": "Tim Berners-Lee", "created": "1990-11-13", "source": " https://info.cern.ch ", "rights": "" },
      "aliases": { "/INDEX.HTM": "index.html" } })))
    .await
    .unwrap();
  let said = v1.summary.join("\n");
  assert!(
    said.contains("root says created, creator, source too, for good"),
    "{said}"
  );
  assert!(said.contains("INDEX.HTM = index.html"), "{said}");
  d.confirm(req(json!({ "planId": v1.id }))).await.unwrap();
  app.fake.mine(1);
  let versions = d.versions(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(
    versions[0].tree["INDEX.HTM"],
    versions[0].tree["index.html"]
  );
  // the alias is no file removed: nothing to publish
  let now = d.site(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(now.changes, 0);

  // a root is written once: version 2 can't give credits, and keeps the alias when it is sent again
  d.write_file(req(
    json!({ "id": id, "path": "index.html", "text": "<h1>v2</h1>" }),
  ))
  .await
  .unwrap();
  let again = d
    .plan_publish(req(json!({ "id": id, "message": "Second", "rings": [],
      "credits": { "creator": "Someone else" } })))
    .await
    .unwrap_err();
  assert!(again.message.contains("written once"), "{}", again.message);
  let v2 = d
    .plan_publish(req(json!({ "id": id, "message": "Second", "rings": [],
      "aliases": { "INDEX.HTM": "index.html" } })))
    .await
    .unwrap();
  d.confirm(req(json!({ "planId": v2.id }))).await.unwrap();
  app.fake.mine(1);
  let versions = d.versions(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(versions[0].number, 2);
  assert_eq!(
    versions[0].tree["INDEX.HTM"],
    versions[0].tree["index.html"]
  );
  assert_ne!(
    versions[0].tree["index.html"],
    versions[1].tree["index.html"]
  );
}

#[tokio::test]
async fn a_version_restored_from_the_chain() {
  let app = App::new(&[100_000_000, 50_000_000]);
  let d = &app.desktop;
  app.import().await;
  let site = d
    .create_site(req(
      json!({ "title": "Home", "from": { "kind": "template", "template": "home" } }),
    ))
    .await
    .unwrap();
  let id = site.id.clone();
  let read = |path: &'static str| {
    let id = id.clone();
    async move {
      d.read_file(req(json!({ "id": id, "path": path })))
        .await
        .unwrap()
        .text
        .unwrap()
    }
  };
  let first = read("index.html").await;
  // version 1, in a block; then version 2 with a new front page, in the next
  let v1 = d
    .plan_publish(req(json!({ "id": id, "message": "First", "rings": [] })))
    .await
    .unwrap();
  d.confirm(req(json!({ "planId": v1.id }))).await.unwrap();
  app.fake.mine(1);
  d.write_file(req(
    json!({ "id": id, "path": "index.html", "text": "<h1>v2</h1>" }),
  ))
  .await
  .unwrap();
  d.write_file(req(
    json!({ "id": id, "path": "new.html", "text": "<p>only in v2</p>" }),
  ))
  .await
  .unwrap();
  let v2 = d
    .plan_publish(req(json!({ "id": id, "message": "Second", "rings": [] })))
    .await
    .unwrap();
  d.confirm(req(json!({ "planId": v2.id }))).await.unwrap();
  app.fake.mine(1);
  let versions = d.versions(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(
    versions.iter().map(|v| v.number).collect::<Vec<_>>(),
    [2, 1],
    "newest first"
  );
  assert!(versions[0].tree.contains_key("new.html") && !versions[1].tree.contains_key("new.html"));

  // the newest can't be restored, and a version that isn't there isn't found
  assert_eq!(
    d.plan_restore(req(json!({ "id": id, "version": 2 })))
      .await
      .unwrap_err()
      .code,
    "invalid"
  );
  assert_eq!(
    d.plan_restore(req(json!({ "id": id, "version": 9 })))
      .await
      .unwrap_err()
      .code,
    "not-found"
  );

  // version 1 again: one new commit naming version 1's files, which are inscribed already
  let plan = d
    .plan_restore(req(json!({ "id": id, "version": 1 })))
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::SiteRestore);
  assert_eq!(plan.inscriptions.len(), 1, "the commit, and no file again");
  d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  // the folder holds version 1's files once more: its front page back, the page only v2 had gone
  assert_eq!(read("index.html").await, first);
  let files = d.site_files(req(json!({ "id": id }))).await.unwrap();
  assert!(files.iter().all(|f| f.path != "new.html"), "{files:?}");
  assert!(files.iter().all(|f| f.state == "same"), "{files:?}");
  // and the site's head is the restore's commit (.ni.json, as the `noshi` CLI reads it)
  let site = d.site(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(site.head.unwrap().commit_id, plan.inscriptions[0].id);
  app.fake.mine(1);
  let versions = d.versions(req(json!({ "id": id }))).await.unwrap();
  assert_eq!(versions.len(), 3);
  assert_eq!(
    versions[0].tree, versions[2].tree,
    "version 3 is version 1's files"
  );
}

#[tokio::test]
async fn the_market_bridge_names_the_seller_and_signs_only_its_own_withdrawals() {
  use bitcoin::{
    hashes::{Hash, sha256},
    secp256k1::{Message, Secp256k1, XOnlyPublicKey, schnorr::Signature},
  };
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let market = "https://market.test";
  let terms = "cd".repeat(32);
  // the listing's id the Market gave the terms (32 bytes, hex)
  let listing = "4e".repeat(32);
  // before Connect, neither
  let seller = d.app_seller(req(json!({ "app": market }))).await;
  assert_eq!(seller.unwrap_err().code, "denied");
  let withdrawn = d
    .app_withdraw(req(
      json!({ "app": market, "terms": terms, "listing": listing }),
    ))
    .await;
  assert_eq!(withdrawn.unwrap_err().code, "denied");
  d.app_allow(req(json!({ "app": market, "allow": true })))
    .await
    .unwrap();

  // a thing is sold under the key of the inscription address, and the price comes to the receive address
  let w = wallet();
  let seller = d.app_seller(req(json!({ "app": market }))).await.unwrap();
  assert_eq!(seller.key, w.receive(1).pubkey);
  assert_eq!(seller.to, w.receive(0).address);
  // a thing at an address of this wallet is sold under that address's key; one elsewhere isn't this wallet's to sell
  let ours = format!("{}i0", "ef".repeat(32));
  let theirs = format!("{}i0", "fe".repeat(32));
  let stranger = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT + 1,
      ..WalletOptions::default()
    },
  )
  .unwrap()
  .receive(0)
  .address;
  {
    let mut chain = app.fake.0.lock().unwrap();
    for (id, address) in [(&ours, w.receive(1).address), (&theirs, stranger)] {
      chain.api.insert(
        format!("{ORD}/inscription/{id}"),
        json!({ "id": id, "address": address, "satpoint": format!("{}:0:0", &id[..64]), "value": 10_000,
          "height": 150, "number": 7 }),
      );
    }
  }
  let thing = d
    .app_seller(req(json!({ "app": market, "id": ours })))
    .await
    .unwrap();
  assert_eq!(thing.key, w.receive(1).pubkey);
  let elsewhere = d
    .app_seller(req(json!({ "app": market, "id": theirs })))
    .await
    .unwrap_err();
  assert_eq!(elsewhere.code, "invalid");

  // a withdrawal: of terms and a listing only, of a sale this wallet put up, through the app that put it up
  let bad = d
    .app_withdraw(req(
      json!({ "app": market, "terms": "not terms", "listing": listing }),
    ))
    .await
    .unwrap_err();
  assert_eq!(bad.code, "invalid");
  let no_listing = d
    .app_withdraw(req(
      json!({ "app": market, "terms": terms, "listing": "4e4e" }),
    ))
    .await
    .unwrap_err();
  assert_eq!(no_listing.code, "invalid");
  let unknown = d
    .app_withdraw(req(
      json!({ "app": market, "terms": terms, "listing": listing }),
    ))
    .await
    .unwrap_err();
  assert_eq!(unknown.code, "not-found");
  // as app_sign keeps a sale it signed (ni-core's asks.rs, apps.json)
  std::fs::write(
    app.home.join("apps.json"),
    json!({ "regtest": { "held": [], "sales": [{ "terms": terms, "address": w.receive(1).address,
      "app": market, "atMs": 1_793_439_667_123u64 }] } })
    .to_string(),
  )
  .unwrap();
  let request = d
    .app_withdraw(req(
      json!({ "app": market, "terms": terms, "listing": listing }),
    ))
    .await
    .unwrap()
    .request;
  assert_eq!(request.len(), 128);
  // a Schnorr signature over the withdrawal's tagged hash of the terms and the listing, by the key the sale was put
  // up under: SHA256(T || T || txid || listing), T = SHA256(tag), as the co-signer makes it (ni-core's cosign.rs)
  let bytes = (0..64)
    .map(|i| u8::from_str_radix(&request[i * 2..i * 2 + 2], 16).unwrap())
    .collect::<Vec<_>>();
  let signature = Signature::from_slice(&bytes).unwrap();
  let tag = sha256::Hash::hash(b"ni/cosign/withdraw").to_byte_array();
  let txid: bitcoin::Txid = terms.parse().unwrap();
  let digest = |listing: [u8; 32]| {
    Message::from_digest(
      sha256::Hash::hash(&[tag, tag, txid.to_byte_array(), listing].concat()).to_byte_array(),
    )
  };
  let key: XOnlyPublicKey = seller.key.parse().unwrap();
  let secp = Secp256k1::verification_only();
  secp
    .verify_schnorr(&signature, &digest([0x4e; 32]), &key)
    .expect("signed by the seller's key");
  // so it ends that listing and no other, not even the same terms listed again
  assert!(
    secp
      .verify_schnorr(&signature, &digest([0x4f; 32]), &key)
      .is_err()
  );
  // another app can't stop it, even once connected
  d.app_allow(req(json!({ "app": "https://other.test", "allow": true })))
    .await
    .unwrap();
  let other = d
    .app_withdraw(req(
      json!({ "app": "https://other.test", "terms": terms, "listing": listing }),
    ))
    .await
    .unwrap_err();
  assert_eq!(other.code, "not-found");
  // and a locked wallet signs nothing
  d.lock().await.unwrap();
  let locked = d
    .app_withdraw(req(
      json!({ "app": market, "terms": terms, "listing": listing }),
    ))
    .await
    .unwrap_err();
  assert_eq!(locked.code, "locked");
}

#[tokio::test]
async fn runes_minted_and_sent_one_rune_a_send() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let w = wallet();
  let runes_at = format!("{}:0", "bb".repeat(32));
  {
    let mut chain = app.fake.0.lock().unwrap();
    // 1,250 of a rune, at the inscription address, with its postage
    chain.outputs.insert(
      runes_at.clone(),
      Out {
        address: w.receive(1).address,
        value: 10_000,
        inscriptions: Vec::new(),
        runes: json!({ "DEMO•RUNE": { "amount": 1_250, "divisibility": 0, "symbol": "ᚱ" } }),
        spent: false,
        height: Some(120),
      },
    );
    let entry = |mintable: bool, mints: u64| {
      json!({ "id": "150:1", "mintable": mintable, "entry": { "spaced_rune": "DEMO•RUNE", "symbol": "ᚱ",
        "divisibility": 0, "mints": mints, "terms": { "amount": 100, "cap": 1_000 }, "etching": "cc".repeat(32) } })
    };
    chain
      .api
      .insert(format!("{ORD}/rune/150:1"), entry(true, 12));
    chain.api.insert(format!("{ORD}/rune/151:1"), {
      let mut closed = entry(false, 1_000);
      closed["id"] = json!("151:1");
      closed
    });
  }
  let info = d.rune_info(req(json!({ "rune": "150:1" }))).await.unwrap();
  let info = serde_json::to_value(info).unwrap();
  assert_eq!(
    info,
    json!({ "id": "150:1", "name": "DEMO•RUNE", "symbol": "ᚱ", "divisibility": 0, "mintable": true,
      "perMint": "100", "mints": "12", "cap": "1000" })
  );
  assert_eq!(
    d.rune_info(req(json!({ "rune": "  " })))
      .await
      .unwrap_err()
      .code,
    "invalid"
  );

  // a mint: the runestone, and the minted runes to the inscription address with their postage
  let mint = d
    .plan_rune_mint(req(json!({ "rune": "150:1" })))
    .await
    .unwrap();
  assert_eq!(mint.kind, PlanKind::RuneMint);
  let outputs = &mint.txs[0].outputs;
  assert!(outputs.iter().any(|o| o.kind == OutputKind::Runestone));
  assert!(outputs.iter().any(|o| o.address == w.receive(1).address));
  // a closed one isn't planned
  assert!(
    d.plan_rune_mint(req(json!({ "rune": "151:1" })))
      .await
      .is_err()
  );

  // a send: never more than is held, never more decimals than the rune has
  let to = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT + 1,
      ..WalletOptions::default()
    },
  )
  .unwrap()
  .receive(0)
  .address;
  for amount in ["2000", "1.5", "0"] {
    let refused = d
      .plan_rune_send(req(json!({ "rune": "150:1", "amount": amount, "to": to })))
      .await
      .unwrap_err();
    assert_eq!(refused.code, "invalid", "{amount}");
  }
  let send = d
    .plan_rune_send(req(json!({ "rune": "150:1", "amount": "350", "to": to })))
    .await
    .unwrap();
  assert_eq!(send.kind, PlanKind::RuneSend);
  // no tip on a send
  assert_eq!(send.fees.tip, 0);
  let tx = &send.txs[0];
  // ord's layout: the runestone, the rest back to the inscription address, the recipient, the change
  assert_eq!(tx.outputs[0].kind, OutputKind::Runestone);
  assert_eq!(tx.outputs[1].address, w.receive(1).address);
  assert_eq!(tx.outputs[2].address, to);
  assert_eq!(tx.inputs[0].outpoint, runes_at);
  // the review says what moves where
  let said = send.summary.join("\n");
  assert!(said.contains("350") && said.contains(&to), "{said}");
  assert!(said.contains("900"), "what comes back: {said}");

  let op = d.confirm(req(json!({ "planId": send.id }))).await.unwrap();
  assert!(!op.txids.is_empty());
}

#[tokio::test]
async fn ltc20_deployed_minted_and_transferred_in_two_steps() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let w = wallet();
  let holder = w.receive(1).address;
  let to = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT + 1,
      ..WalletOptions::default()
    },
  )
  .unwrap()
  .receive(0)
  .address;
  let api = |url: String, answer: Value| {
    app.fake.0.lock().unwrap().api.insert(url, answer);
  };
  // a mirror that doesn't count LTC-20: nothing is planned, and the wallet says so
  let uncounted = d
    .plan_ltc20(req(
      json!({ "op": "deploy", "tick": "nosh", "max": "21000000" }),
    ))
    .await
    .unwrap_err();
  assert_eq!(uncounted.code, "invalid");
  assert!(!d.ltc20_wallet().await.unwrap().counted);

  // one that does
  api(
    format!("{INDEXER}/ni/api/ltc20?limit=1"),
    json!({ "tokens": [], "more": false }),
  );
  api(format!("{INDEXER}/ni/api/ltc20/nosh"), Value::Null);
  api(
    format!("{INDEXER}/ni/api/ltc20-balances/{holder}"),
    json!([]),
  );
  assert!(
    d.ltc20_token(req(json!({ "tick": "NOSH" })))
      .await
      .unwrap()
      .is_none()
  );
  assert_eq!(
    d.ltc20_token(req(json!({ "tick": "toolong" })))
      .await
      .unwrap_err()
      .code,
    "invalid"
  );
  let deploy = d
    .plan_ltc20(req(
      json!({ "op": "deploy", "tick": "NOSH", "max": "21000000", "lim": "1000", "dec": 8 }),
    ))
    .await
    .unwrap();
  assert_eq!(deploy.kind, PlanKind::Inscribe);
  assert_eq!(deploy.summary[0], "Deploy the LTC-20 token nosh");
  let said = deploy.summary.join("\n");
  assert!(
    said.contains("at most 21,000,000, up to 1,000 a mint, 8 decimals"),
    "{said}"
  );
  assert!(said.contains(&holder), "{said}");
  assert!(
    said.contains(
      r#"{"p":"ltc-20","op":"deploy","tick":"NOSH","max":"21000000","lim":"1000","dec":8}"#
    ),
    "{said}"
  );
  // the postage goes to the inscription address, the one an LTC-20 message speaks for
  assert!(deploy.txs[1].outputs.iter().any(|o| o.address == holder));
  d.discard_plan(req(json!({ "planId": deploy.id })))
    .await
    .unwrap();

  // deployed: a mint within its limit
  api(
    format!("{INDEXER}/ni/api/ltc20/nosh"),
    json!({ "tick": "nosh", "id": format!("{}i0", "dd".repeat(32)), "number": 9, "height": 150, "time": 1_793_000_000u64,
      "max": "21000000", "lim": "1000", "dec": 8, "minted": "1000", "holders": 1, "transfers": 0, "mints": 1 }),
  );
  let over = d
    .plan_ltc20(req(json!({ "op": "mint", "tick": "nosh", "amt": "1001" })))
    .await
    .unwrap_err();
  assert_eq!(over.code, "invalid");
  let mint = d
    .plan_ltc20(req(json!({ "op": "mint", "tick": "nosh", "amt": "1000" })))
    .await
    .unwrap();
  assert_eq!(mint.summary[0], "Mint 1,000 nosh (LTC-20)");
  d.discard_plan(req(json!({ "planId": mint.id })))
    .await
    .unwrap();
  // the last mint: the index credits only what is left, and the review says so, as ni-core's words do
  api(
    format!("{INDEXER}/ni/api/ltc20/nosh"),
    json!({ "tick": "nosh", "id": format!("{}i0", "dd".repeat(32)), "number": 9, "height": 150, "time": 1_793_000_000u64,
      "max": "21000000", "lim": "1000", "dec": 8, "minted": "20999750", "holders": 1, "transfers": 0, "mints": 1 }),
  );
  let last = d
    .plan_ltc20(req(json!({ "op": "mint", "tick": "nosh", "amt": "1000" })))
    .await
    .unwrap();
  assert_eq!(
    last.summary[0],
    "Mint 1,000 nosh (LTC-20): the last 250 left, all the index will credit"
  );
  d.discard_plan(req(json!({ "planId": last.id })))
    .await
    .unwrap();

  // step 1: only what is available goes into a transfer
  api(
    format!("{INDEXER}/ni/api/ltc20-balances/{holder}"),
    json!([{ "tick": "nosh", "available": "1000", "transferable": "0", "total": "1000" }]),
  );
  let short = d
    .plan_ltc20(req(
      json!({ "op": "transfer", "tick": "nosh", "amt": "1000.5" }),
    ))
    .await
    .unwrap_err();
  assert_eq!(short.code, "invalid");
  let one = d
    .plan_ltc20(req(
      json!({ "op": "transfer", "tick": "nosh", "amt": "400" }),
    ))
    .await
    .unwrap();
  assert_eq!(
    one.summary[0],
    "Inscribe a transfer of 400 nosh (step 1 of 2)"
  );
  let inscription = one.inscriptions[0].id.clone();
  d.confirm(req(json!({ "planId": one.id }))).await.unwrap();
  // Activity keeps the app's words, not "Inscribe 1 file"
  let ops = d.operations(req(json!({}))).await.unwrap();
  let detail = d.operation(req(json!({ "id": ops[0].id }))).await.unwrap();
  let kept = serde_json::to_value(&detail).unwrap();
  assert!(
    kept.to_string().contains("Inscribe a transfer of 400 nosh"),
    "{kept}"
  );
  // waiting for its block: shown, and not sent
  let wallet = d.ltc20_wallet().await.unwrap();
  let waiting = wallet
    .transfers
    .iter()
    .find(|t| t.inscription == inscription)
    .unwrap();
  assert_eq!(waiting.state, "inscribing");
  let early = d
    .plan_ltc20_send(req(json!({ "inscription": inscription, "to": to })))
    .await
    .unwrap_err();
  assert_eq!(early.code, "invalid");
  app.fake.mine(1);
  // in a block, on a mirror that can't say whether the index counted it: not sent
  let wallet = d.ltc20_wallet().await.unwrap();
  assert_eq!(
    wallet
      .transfers
      .iter()
      .find(|t| t.inscription == inscription)
      .unwrap()
      .state,
    "unchecked"
  );
  assert!(
    d.plan_ltc20_send(req(json!({ "inscription": inscription, "to": to })))
      .await
      .is_err()
  );

  // counted: the mirror lists it on the output it was made on
  let outpoint = format!("{}:0", &inscription[..64]);
  let counted = json!({ "outpoint": outpoint, "inscription": inscription, "number": 12, "tick": "nosh",
    "amount": "400", "sender": holder });
  api(
    format!("{INDEXER}/ni/api/ltc20-transfers/{holder}?limit=1000"),
    json!([counted]),
  );
  api(
    format!("{INDEXER}/ni/api/ltc20-transfer/{outpoint}"),
    counted.clone(),
  );
  let wallet = d.ltc20_wallet().await.unwrap();
  let ready = wallet
    .transfers
    .iter()
    .find(|t| t.inscription == inscription)
    .unwrap();
  assert_eq!((ready.state, ready.number), ("ready", Some(12)));
  // step 2: that output, spent first, to the recipient at output 0
  let two = d
    .plan_ltc20_send(req(json!({ "inscription": inscription, "to": to })))
    .await
    .unwrap();
  assert_eq!(two.kind, PlanKind::Transfer);
  assert_eq!(
    two.summary[0],
    format!("Send 400 nosh to {to} (step 2 of 2)")
  );
  assert_eq!(two.fees.tip, 0);
  assert_eq!(two.txs[0].inputs[0].outpoint, outpoint);
  assert_eq!(two.txs[0].outputs[0].address, to);
  d.discard_plan(req(json!({ "planId": two.id })))
    .await
    .unwrap();
  // where the index and ord disagree on its output, it waits
  let mut elsewhere = counted.clone();
  elsewhere["outpoint"] = json!(format!("{}:1", &inscription[..64]));
  api(
    format!("{INDEXER}/ni/api/ltc20-transfers/{holder}?limit=1000"),
    json!([elsewhere]),
  );
  let disagree = d
    .plan_ltc20_send(req(json!({ "inscription": inscription, "to": to })))
    .await
    .unwrap_err();
  assert_eq!(disagree.code, "invalid");
  // and an inscription that is no transfer of this wallet's isn't sent as one
  let stranger = d
    .plan_ltc20_send(req(
      json!({ "inscription": format!("{}i0", "ab".repeat(32)), "to": to }),
    ))
    .await
    .unwrap_err();
  assert_eq!(stranger.code, "invalid");
}

#[tokio::test]
async fn ltc20_transfers_inscribed_at_once_each_on_its_own_output() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let holder = wallet().receive(1).address;
  let api = |url: String, answer: Value| {
    app.fake.0.lock().unwrap().api.insert(url, answer);
  };
  api(
    format!("{INDEXER}/ni/api/ltc20?limit=1"),
    json!({ "tokens": [], "more": false }),
  );
  api(
    format!("{INDEXER}/ni/api/ltc20/nosh"),
    json!({ "tick": "nosh", "id": format!("{}i0", "dd".repeat(32)), "number": 9, "height": 150, "time": 1_793_000_000u64,
      "max": "21000000", "lim": "1000", "dec": 2, "minted": "1000", "holders": 1, "transfers": 0, "mints": 1 }),
  );
  api(
    format!("{INDEXER}/ni/api/ltc20-balances/{holder}"),
    json!([{ "tick": "nosh", "available": "1000", "transferable": "0", "total": "1000" }]),
  );
  // together never more than is available, never more decimals than the token's
  for amounts in [json!(["600", "500"]), json!(["100", "0.125"]), json!([])] {
    let refused = d
      .plan_ltc20_transfer_batch(req(json!({ "tick": "nosh", "amounts": amounts })))
      .await
      .unwrap_err();
    assert_eq!(refused.code, "invalid", "{amounts}");
  }
  let batch = d
    .plan_ltc20_transfer_batch(req(
      json!({ "tick": "NOSH", "amounts": ["100", " 250.5 ", "400"] }),
    ))
    .await
    .unwrap();
  assert_eq!(batch.kind, PlanKind::Inscribe);
  assert_eq!(
    batch.summary[0],
    "Inscribe 3 transfers of nosh at once, 750.5 in all (step 1 of 2)"
  );
  let said = batch.summary.join("\n");
  assert!(
    said.contains(
      r#"output 1  250.5 nosh  {"p":"ltc-20","op":"transfer","tick":"NOSH","amt":"250.5"}"#
    ),
    "{said}"
  );
  // step 2 in the app's words, not the CLI's
  assert!(
    said.contains("step 2, in Tokens") && !said.contains("noshi ltc20"),
    "{said}"
  );
  // transfer k alone on the reveal's output k, all at the inscription address
  let reveal = batch.txs.iter().find(|t| t.role == TxRole::Reveal).unwrap();
  assert_eq!(reveal.outputs.len(), 3);
  assert!(reveal.outputs.iter().all(|o| o.address == holder));
  let ids = batch
    .inscriptions
    .iter()
    .map(|i| i.id.clone())
    .collect::<Vec<_>>();
  assert_eq!(
    ids,
    (0..3)
      .map(|k| format!("{}i{k}", reveal.txid))
      .collect::<Vec<_>>()
  );
  d.confirm(req(json!({ "planId": batch.id }))).await.unwrap();
  // each kept for its second step, as one transfer is
  let wallet = d.ltc20_wallet().await.unwrap();
  let kept = ids
    .iter()
    .map(|id| {
      let t = wallet
        .transfers
        .iter()
        .find(|t| &t.inscription == id)
        .unwrap();
      (t.amount.as_str(), t.state)
    })
    .collect::<Vec<_>>();
  assert_eq!(
    kept,
    [
      ("100", "inscribing"),
      ("250.5", "inscribing"),
      ("400", "inscribing")
    ]
  );
}

// UniSat's repeat mint from the window: a rune minted several times, a transaction each, within what is left of its
// cap; an LTC-20 mint inscribed several times at once, refused when a mint would get nothing.
#[tokio::test]
async fn runes_and_ltc20_minted_several_times_at_once() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let holder = wallet().receive(1).address;
  let api = |url: String, answer: Value| {
    app.fake.0.lock().unwrap().api.insert(url, answer);
  };
  // 3 mints left of the rune's cap
  api(
    format!("{ORD}/rune/150:1"),
    json!({ "id": "150:1", "mintable": true, "entry": { "spaced_rune": "DEMO•RUNE", "symbol": "ᚱ",
      "divisibility": 0, "mints": 997, "terms": { "amount": 100, "cap": 1_000 }, "etching": "cc".repeat(32) } }),
  );
  for (repeat, words) in [
    (4, "has 3 mints left of its cap"),
    (0, "once or more"),
    (101, "At most 100 mints"),
  ] {
    let refused = d
      .plan_rune_mint(req(json!({ "rune": "150:1", "repeat": repeat })))
      .await
      .unwrap_err();
    assert_eq!(refused.code, "invalid", "{repeat}");
    assert!(refused.message.contains(words), "{}", refused.message);
  }
  let mints = d
    .plan_rune_mint(req(json!({ "rune": "150:1", "repeat": 3 })))
    .await
    .unwrap();
  assert_eq!(mints.kind, PlanKind::RuneMint);
  assert_eq!(mints.txs.len(), 3);
  assert_eq!(
    mints.summary[0],
    "Mint DEMO•RUNE 3 times, a transaction each (a runestone mints once)"
  );
  for (k, tx) in mints.txs.iter().enumerate() {
    assert_eq!(tx.outputs[0].address, holder);
    assert!(tx.outputs.iter().any(|o| o.kind == OutputKind::Runestone));
    if k > 0 {
      assert_eq!(
        tx.inputs[0].outpoint,
        format!("{}:1", mints.txs[k - 1].txid)
      );
    }
  }
  assert_eq!(mints.fees.postage, 30_000);
  let op = d.confirm(req(json!({ "planId": mints.id }))).await.unwrap();
  assert_eq!(op.txids.len(), 3);

  // LTC-20: 2,500 left of nosh, 1,000 a mint
  api(
    format!("{INDEXER}/ni/api/ltc20?limit=1"),
    json!({ "tokens": [], "more": false }),
  );
  api(
    format!("{INDEXER}/ni/api/ltc20/nosh"),
    json!({ "tick": "nosh", "id": format!("{}i0", "dd".repeat(32)), "number": 9, "height": 150, "time": 1_793_000_000u64,
      "max": "21000000", "lim": "1000", "dec": 2, "minted": "20997500", "holders": 1, "transfers": 0, "mints": 1 }),
  );
  let refused = d
    .plan_ltc20(req(
      json!({ "op": "mint", "tick": "nosh", "amt": "1000", "repeat": 4 }),
    ))
    .await
    .unwrap_err();
  assert_eq!(refused.code, "invalid");
  assert!(
    refused.message.contains("mint it at most 3 times"),
    "{}",
    refused.message
  );
  let batch = d
    .plan_ltc20(req(
      json!({ "op": "mint", "tick": "nosh", "amt": "1000", "repeat": 3 }),
    ))
    .await
    .unwrap();
  assert_eq!(batch.kind, PlanKind::Inscribe);
  assert_eq!(
    batch.summary[0],
    "Mint 1,000 nosh 3 times at once, 2,500 in all (LTC-20): the last gets the 500 left, all the index will credit"
  );
  let reveal = batch.txs.iter().find(|t| t.role == TxRole::Reveal).unwrap();
  assert_eq!(reveal.outputs.len(), 3);
  assert!(reveal.outputs.iter().all(|o| o.address == holder));
  assert_eq!(batch.inscriptions.len(), 3);
  // one is a mint as it always was
  let one = d
    .plan_ltc20(req(
      json!({ "op": "mint", "tick": "nosh", "amt": "1000", "repeat": 1 }),
    ))
    .await
    .unwrap();
  assert_eq!(one.inscriptions.len(), 1);
  d.confirm(req(json!({ "planId": batch.id }))).await.unwrap();
}

#[tokio::test]
async fn a_rune_etched_its_reveal_sent_once_the_commit_is_5_blocks_deep() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let mut seen = Seen::default();
  d.follow_once(&mut seen).await;
  let etch = json!({ "rune": "NOSHI.DESKTOP.ETCH", "symbol": "⧉", "divisibility": 2, "premine": "1000",
    "mint": { "amount": "10", "cap": "100" } });
  // ord's checks, before anything is paid: a name too short for the block the reveal lands in, a symbol of more than
  // one character, a supply of nothing, a rune etched already
  let mut short = etch.clone();
  short["rune"] = json!("SHORT");
  let mut symbol = etch.clone();
  symbol["symbol"] = json!("ab");
  let nothing = json!({ "rune": "NOSHI•DESKTOP•ETCH", "divisibility": 0 });
  let mut taken = etch.clone();
  taken["rune"] = json!("NOSHI•TAKEN•RUNES");
  app.fake.0.lock().unwrap().api.insert(
    format!("{ORD}/rune/NOSHI%E2%80%A2TAKEN%E2%80%A2RUNES"),
    json!({ "id": "150:1", "mintable": false, "entry": { "spaced_rune": "NOSHI•TAKEN•RUNES", "divisibility": 0,
      "mints": 0, "etching": "cc".repeat(32) } }),
  );
  for refused in [short, symbol, nothing, taken] {
    let err = d.plan_rune_etch(req(refused.clone())).await.unwrap_err();
    assert_eq!(err.code, "invalid", "{refused}: {}", err.message);
  }

  let plan = d.plan_rune_etch(req(etch.clone())).await.unwrap();
  assert_eq!(plan.kind, PlanKind::RuneEtch);
  assert_eq!(
    plan.txs.iter().map(|t| t.role).collect::<Vec<_>>(),
    [TxRole::Commit, TxRole::Reveal]
  );
  assert!(
    plan.txs[1]
      .outputs
      .iter()
      .any(|o| o.kind == OutputKind::Runestone)
  );
  assert_eq!(plan.summary[0], "Etch the rune NOSHI•DESKTOP•ETCH");
  // the reveal's wait in the app's words: the follower sends it, not `noshi activity resume`
  let reveal = plan
    .summary
    .iter()
    .find(|l| l.trim_start().starts_with("reveal "))
    .unwrap();
  assert!(
    reveal.contains("block 205 at the earliest") && reveal.contains("this app sends the reveal"),
    "{reveal}"
  );
  assert!(!plan.summary.join("\n").contains("noshi activity"));
  let reveal_txid = plan.txs[1].txid.clone();

  // the commit goes now; the reveal waits, signed, in the journal
  let op = d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  assert_eq!(serde_json::to_value(op.state).unwrap(), "committed");
  // Activity names it by its rune
  let listed = d.operations(req(json!({}))).await.unwrap();
  assert_eq!(listed[0].name.as_deref(), Some("NOSHI•DESKTOP•ETCH"));
  assert_eq!(app.fake.0.lock().unwrap().sent.len(), 1);
  let wait = |detail: OperationDetail| serde_json::to_value(detail.etch).unwrap();
  let detail = d.operation(req(json!({ "id": op.id }))).await.unwrap();
  // Activity keeps the app's words
  assert!(
    serde_json::to_value(&detail.plan)
      .unwrap()
      .to_string()
      .contains("this app sends the reveal")
  );
  assert_eq!(
    wait(detail),
    json!({ "commitHeight": null, "revealAt": null })
  );
  // this wallet is etching it already, and the refusal points at Activity
  let again = d.plan_rune_etch(req(etch.clone())).await.unwrap_err();
  assert!(
    again.message.contains("etching NOSHI•DESKTOP•ETCH already")
      && again.message.ends_with("(Activity shows its wait)"),
    "{}",
    again.message
  );

  // in block 201: the reveal goes once the commit is 5 blocks deep, at 205, and lands in 206, its sixth
  app.fake.mine(1);
  d.follow_once(&mut seen).await;
  assert_eq!(
    wait(d.operation(req(json!({ "id": op.id }))).await.unwrap()),
    json!({ "commitHeight": 201, "revealAt": 205 })
  );
  for _ in 202..205 {
    app.fake.mine(1);
    d.follow_once(&mut seen).await;
    assert_eq!(state_of(d, &op.id).await, "committed");
    assert_eq!(app.fake.0.lock().unwrap().sent.len(), 1);
  }
  app.fake.mine(1);
  d.follow_once(&mut seen).await;
  assert_eq!(state_of(d, &op.id).await, "revealed");
  assert_eq!(app.fake.0.lock().unwrap().sent.last(), Some(&reveal_txid));
  assert_eq!(
    wait(d.operation(req(json!({ "id": op.id }))).await.unwrap()),
    Value::Null
  );
  app.fake.mine(1);
  d.follow_once(&mut seen).await;
  assert_eq!(state_of(d, &op.id).await, "confirmed");
}

#[tokio::test]
async fn a_rune_sent_to_several_in_one_transaction_an_output_each_as_ord_splits() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let w = wallet();
  let runes_at = format!("{}:0", "bb".repeat(32));
  {
    let mut chain = app.fake.0.lock().unwrap();
    // 1,250 of a rune at the inscription address, as in the one-recipient send
    chain.outputs.insert(
      runes_at.clone(),
      Out {
        address: w.receive(1).address,
        value: 10_000,
        inscriptions: Vec::new(),
        runes: json!({ "DEMO•RUNE": { "amount": 1_250, "divisibility": 0, "symbol": "ᚱ" } }),
        spent: false,
        height: Some(120),
      },
    );
    chain.api.insert(
      format!("{ORD}/rune/150:1"),
      json!({ "id": "150:1", "mintable": true, "entry": { "spaced_rune": "DEMO•RUNE", "symbol": "ᚱ",
        "divisibility": 0, "mints": 12, "terms": { "amount": 100, "cap": 1_000 }, "etching": "cc".repeat(32) } }),
    );
  }
  let other = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT + 1,
      ..WalletOptions::default()
    },
  )
  .unwrap();
  let (to, to2) = (other.receive(0).address, other.receive(1).address);
  let batch = |recipients: Value| {
    d.plan_rune_send_batch(req(json!({ "rune": "150:1", "recipients": recipients })))
  };

  // ni-core's refusals, before anything is built: nobody, a recipient named by its place, more than is held together,
  // more than a runestone of 83 bytes holds (150:1 with one-byte amounts: 18 fit)
  let many = |n: usize| Value::Array((0..n).map(|_| json!({ "to": to, "amount": "1" })).collect());
  for (recipients, said) in [
    (json!([]), "Name someone to send 150:1 to".to_string()),
    (
      json!([{ "to": to, "amount": "1" }, { "to": to2, "amount": "0" }]),
      "Recipient 2: \"0\" is not a positive amount".into(),
    ),
    (
      json!([{ "to": to, "amount": "1" }, { "to": "nope", "amount": "1" }]),
      "Recipient 2: \"nope\" is not a valid address".into(),
    ),
    (
      json!([{ "to": to, "amount": "1000" }, { "to": to2, "amount": "251" }]),
      "Not enough DEMO•RUNE: the 2 recipients get 1251 DEMO•RUNE together, and this wallet holds 1250 DEMO•RUNE"
        .into(),
    ),
    (
      many(19),
      "Too many recipients for one transaction: its runestone would be 84 bytes".into(),
    ),
  ] {
    let err = batch(recipients.clone()).await.unwrap_err();
    assert_eq!(err.code, "invalid", "{recipients}");
    assert!(err.message.contains(&said), "{}", err.message);
  }
  let most = batch(many(18)).await.unwrap();
  assert_eq!(most.txs[0].outputs.len(), 18 + 3);
  d.discard_plan(req(json!({ "planId": most.id })))
    .await
    .unwrap();

  let send = batch(json!([
    { "to": to, "amount": "100" }, { "to": to2, "amount": " 250 " }, { "to": format!(" {to} "), "amount": "1" }
  ]))
  .await
  .unwrap();
  assert_eq!(send.kind, PlanKind::RuneSend);
  // no tip on a send
  assert_eq!(send.fees.tip, 0);
  let tx = &send.txs[0];
  // ord's split: the runestone, the rest back to the inscription address, each recipient in order, the change
  assert_eq!(tx.inputs[0].outpoint, runes_at);
  assert_eq!(tx.outputs[0].kind, OutputKind::Runestone);
  assert_eq!(tx.outputs[1].address, w.receive(1).address);
  assert_eq!(
    tx.outputs[2..5]
      .iter()
      .map(|o| o.address.as_str())
      .collect::<Vec<_>>(),
    [to.as_str(), to2.as_str(), to.as_str()]
  );
  assert!(
    tx.outputs[2..5]
      .iter()
      .all(|o| o.kind == OutputKind::Postage && o.value == tx.outputs[2].value)
  );
  assert_eq!(tx.outputs.last().map(|o| o.kind), Some(OutputKind::Change));
  // the review says what goes where, an output each
  assert_eq!(
    send.summary[..4],
    [
      "Send 351 DEMO•RUNE to 3 recipients in one transaction, an output each".to_string(),
      format!("  output 2  100 DEMO•RUNE to {to}"),
      format!("  output 3  250 DEMO•RUNE to {to2}"),
      format!("  output 4  1 DEMO•RUNE to {to}"),
    ]
  );
  let said = send.summary.join("\n");
  assert!(said.contains("899 DEMO•RUNE"), "what comes back: {said}");
  assert!(said.contains("to each recipient"), "{said}");

  // one recipient is a send as plan_rune_send words it
  let one = batch(json!([{ "to": to, "amount": "350" }])).await.unwrap();
  assert_eq!(one.summary[0], format!("Send 350 DEMO•RUNE to {to}"));
  assert_eq!(one.txs[0].outputs[2].address, to);
  d.discard_plan(req(json!({ "planId": one.id })))
    .await
    .unwrap();

  let op = d.confirm(req(json!({ "planId": send.id }))).await.unwrap();
  assert_eq!(op.txids, std::slice::from_ref(&tx.txid));
  assert_eq!(app.fake.0.lock().unwrap().sent.last(), Some(&tx.txid));
}

#[tokio::test]
async fn a_rune_etched_with_a_parent_turbo_and_a_mint_window_after_it() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let mut seen = Seen::default();
  d.follow_once(&mut seen).await;
  let w = wallet();
  let parent = format!("{}i0", "dd".repeat(32));
  let parent_at = format!("{}:0", "dd".repeat(32));
  let theirs = format!("{}i0", "ee".repeat(32));
  let somebody = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT + 1,
      ..WalletOptions::default()
    },
  )
  .unwrap()
  .receive(0)
  .address;
  {
    let mut chain = app.fake.0.lock().unwrap();
    // a collection's parent at the inscription address, and an inscription at somebody else's
    for (id, address) in [(&parent, w.receive(1).address), (&theirs, somebody)] {
      chain.outputs.insert(
        format!("{}:0", &id[..64]),
        Out {
          address,
          value: 10_000,
          inscriptions: vec![id.clone()],
          runes: json!({}),
          spent: false,
          height: Some(150),
        },
      );
    }
  }
  let etch = json!({ "rune": "NOSHI•PARENT•ETCH", "premine": "500", "turbo": true,
    "mint": { "amount": "10", "cap": "100", "startOffset": 10, "endOffset": 1000 },
    "parents": [parent, format!(" {parent} ")] });
  // refused before anything is paid: a parent that isn't an id, one this wallet can't sign for, a window that closes
  // before it opens
  let with = |key: &str, value: Value| {
    let mut changed = etch.clone();
    changed[key] = value;
    changed
  };
  for refused in [
    with("parents", json!(["logo.png"])),
    with("parents", json!([theirs])),
    with(
      "mint",
      json!({ "amount": "10", "cap": "100", "startOffset": 10, "endOffset": 10 }),
    ),
  ] {
    let err = d.plan_rune_etch(req(refused.clone())).await.unwrap_err();
    assert_eq!(err.code, "invalid", "{refused}: {}", err.message);
  }

  let plan = d.plan_rune_etch(req(etch)).await.unwrap();
  assert_eq!(plan.kind, PlanKind::RuneEtch);
  // the parent, once: spent first in the reveal and straight back to where it was, as ord's batch does
  let reveal = &plan.txs[1];
  assert_eq!(reveal.inputs[0].outpoint, parent_at);
  assert_eq!(reveal.inputs[0].kind, ni_core::plan::InputKind::Parent);
  assert_eq!(
    reveal
      .inputs
      .iter()
      .filter(|i| i.kind == ni_core::plan::InputKind::Parent)
      .count(),
    1
  );
  assert_eq!(
    (reveal.outputs[0].address.as_str(), reveal.outputs[0].value),
    (w.receive(1).address.as_str(), 10_000)
  );
  // then the inscription, the premine and the runestone
  assert_eq!(
    reveal.outputs.iter().map(|o| o.kind).collect::<Vec<_>>(),
    [
      OutputKind::Postage,
      OutputKind::Postage,
      OutputKind::Postage,
      OutputKind::Runestone
    ]
  );
  assert_eq!(
    plan.inscriptions[0].parent.as_deref(),
    Some(parent.as_str())
  );
  // ni-core's lines: turbo with the symbol, the window in blocks after the etching, the parent once
  assert!(
    plan
      .summary
      .contains(&"  symbol    ¤; 0 decimals; turbo".to_string()),
    "{:?}",
    plan.summary
  );
  let mints = plan
    .summary
    .iter()
    .find(|l| l.trim_start().starts_with("mints "))
    .unwrap();
  assert!(
    mints.ends_with("open to anyone 10 to 1000 blocks after the etching"),
    "{mints}"
  );
  let parents = plan
    .summary
    .iter()
    .filter(|l| l.trim_start().starts_with("parent "))
    .collect::<Vec<_>>();
  assert_eq!(parents.len(), 1);
  assert!(
    parents[0].starts_with(&format!(
      "  parent    {parent}: the inscription is its child"
    )),
    "{}",
    parents[0]
  );
  let reveal_txid = reveal.txid.clone();

  // the commit goes now, the parent stays where it is; the reveal 5 blocks later, the inscription its child
  let op = d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  assert_eq!(serde_json::to_value(op.state).unwrap(), "committed");
  assert!(!app.fake.0.lock().unwrap().outputs[&parent_at].spent);
  for _ in 201..=205 {
    app.fake.mine(1);
    d.follow_once(&mut seen).await;
  }
  assert_eq!(state_of(d, &op.id).await, "revealed");
  let chain = app.fake.0.lock().unwrap();
  assert_eq!(chain.sent.last(), Some(&reveal_txid));
  let inscribed = chain.inscribed.last().unwrap();
  assert_eq!(
    (inscribed.txid.as_str(), inscribed.parents.as_slice()),
    (reveal_txid.as_str(), [parent.clone()].as_slice())
  );
  // the parent back at the inscription address, on the reveal's first output
  let back = &chain.outputs[&format!("{reveal_txid}:0")];
  assert!(
    back.inscriptions.contains(&parent),
    "{:?}",
    back.inscriptions
  );
  assert_eq!(back.address, w.receive(1).address);
}

#[tokio::test]
async fn market_transfer_inscribed_in_the_wallets_words() {
  let app = App::new(&[100_000_000]);
  let d = &app.desktop;
  app.import().await;
  let holder = wallet().receive(1).address;
  let stranger = Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account: ACCOUNT + 1,
      ..WalletOptions::default()
    },
  )
  .unwrap()
  .receive(0)
  .address;
  let api = |url: String, answer: Value| {
    app.fake.0.lock().unwrap().api.insert(url, answer);
  };
  api(
    format!("{INDEXER}/ni/api/ltc20?limit=1"),
    json!({ "tokens": [], "more": false }),
  );
  api(
    format!("{INDEXER}/ni/api/ltc20/nosh"),
    json!({ "tick": "nosh", "id": format!("{}i0", "dd".repeat(32)), "number": 9, "height": 150, "time": 1_793_000_000u64,
      "max": "21000000", "lim": "1000", "dec": 8, "minted": "1000", "holders": 1, "transfers": 0, "mints": 1 }),
  );
  api(
    format!("{INDEXER}/ni/api/ltc20-balances/{holder}"),
    json!([{ "tick": "nosh", "available": "1000", "transferable": "0", "total": "1000" }]),
  );
  let market = "https://market.test";
  let body = r#"{"p":"ltc-20","op":"transfer","tick":"nosh","amt":"120"}"#;
  let ask = |over: Value| {
    let mut asked = json!({ "app": market, "tick": "nosh", "amount": "120", "address": holder,
      "contentType": "text/plain;charset=utf-8", "body": body });
    for (key, value) in over.as_object().unwrap() {
      asked[key] = value.clone();
    }
    asked
  };
  // an app that wasn't let see the wallet asks for nothing
  let unknown = d
    .app_inscribe_transfer(req(ask(json!({}))))
    .await
    .unwrap_err();
  assert_eq!(unknown.code, "denied");
  d.app_allow(req(json!({ "app": market, "allow": true })))
    .await
    .unwrap();
  // what the index wouldn't read as this transfer, or an address not the wallet's, is refused with why
  for (over, why) in [
    (json!({ "amount": "999" }), "isn't a transfer of 999 nosh"),
    (
      json!({ "contentType": "image/png" }),
      "which the index doesn't read",
    ),
    (
      json!({ "address": stranger }),
      "is not an address of this wallet",
    ),
  ] {
    let refused = d.app_inscribe_transfer(req(ask(over))).await.unwrap_err();
    assert_eq!(refused.code, "denied");
    assert!(refused.message.contains(why), "{}", refused.message);
  }
  // the real one, in the wallet's own words: what it is for, where it comes from, what comes next
  let plan = d.app_inscribe_transfer(req(ask(json!({})))).await.unwrap();
  assert_eq!(
    plan.summary[0],
    "Inscribe a transfer of 120 nosh, for listing on the Market"
  );
  let said = plan.summary.join("\n");
  assert!(
    said.contains(&format!("{holder} (your inscription address)")),
    "{said}"
  );
  assert!(
    said.contains("it stays yours until someone buys it"),
    "{said}"
  );
  assert!(
    !said.contains("step 1 of 2") && !said.contains("noshi ltc20"),
    "{said}"
  );
  // the transfer is the reveal's inscription 0, in its output 0 at the address asked for, as the app is answered
  let reveal = plan
    .txs
    .iter()
    .find(|tx| tx.role == TxRole::Reveal)
    .unwrap();
  assert_eq!(reveal.outputs[0].address, holder);
  let inscription = plan.inscriptions[0].id.clone();
  assert_eq!(inscription, format!("{}i0", reveal.txid));
  // confirmed, Tokens keeps it as a transfer on its way, as one inscribed there
  d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
  let waiting = d.ltc20_wallet().await.unwrap();
  let kept = waiting
    .transfers
    .iter()
    .find(|t| t.inscription == inscription)
    .unwrap();
  assert_eq!((kept.state, kept.amount.as_str()), ("inscribing", "120"));
}
