// Ni without a network: a fake ord and esplora answer from memory, so plan → confirm → journal, the checks a confirm
// makes, agents' allowances and the `ni` CLI's journal entries can be tested anywhere. The regtest test (regtest.rs)
// runs the same against real servers.

use {
  async_trait::async_trait,
  ni_core::{
    Endpoints, Error, Network,
    allowance::{Allowance, Mode, Policy},
    flows::about_metadata,
    http::{Http, Method, Request, Response},
    journal,
    keys::{Wallet, WalletOptions},
    ltc20::Ltc20,
    ni::{AgentConfirm, Ni, NiOptions, Options},
    plan::{InputKind, OpState, OutputKind, Payment, PaymentKind, Plan, PlanKind, TxRole},
    plans::{About, Publish},
    send::Amount,
    site::SiteFile,
    store::{Clock, MemStore, Store},
  },
  serde_json::json,
  std::sync::{Arc, Mutex},
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

fn wallet() -> Wallet {
  wallet_on(Network::Regtest)
}

fn wallet_on(network: Network) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    network,
    &WalletOptions {
      account: 18,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

/// ord's /outputs and /output for two coins and a name's registration at the wallet's address, and an esplora that
/// takes every transaction.
#[derive(Default)]
struct Fake {
  spent: Mutex<Vec<String>>,
  sent: Mutex<Vec<String>>,
  /// every request, as it came
  asked: Mutex<Vec<Request>>,
  /// the outputs holding runes at the wallet's inscription address, as ord's /outputs and /output say
  runic: Mutex<Vec<serde_json::Value>>,
  /// esplora says where what it took is: in the mempool, or in a block for the first `mined` of them
  track: Mutex<bool>,
  mined: Mutex<usize>,
  /// esplora takes no more once it has taken this many, as if the connection were lost
  refuse_from: Mutex<Option<usize>>,
  /// esplora takes what it is sent but its answer is lost, from this many on (a timeout after the node took it)
  lose_answers_from: Mutex<Option<usize>>,
  /// the network of the wallet whose coins it holds; none: regtest
  network: Mutex<Option<Network>>,
  /// esplora takes what it is sent from this many on and never answers: the wallet is closed while it waits
  hang_from: Mutex<Option<usize>>,
  /// ord's count of LITECOIN•GOODS's mints, past the 7 it starts at
  rune_mints: Mutex<Option<u64>>,
  /// ord's /blockheight, when it says one
  indexed: Mutex<Option<u32>>,
}

const ORD: &str = "http://ord.test";
const ESPLORA: &str = "http://esplora.test/api";
const INDEXER: &str = "http://indexer.test";
const PLAYGROUND: &str = "http://play.test/api";
/// the public price source (clients.rs)
const PRICE: &str = "https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd";
/// alice.ltc's registration, held by the wallet
const REGISTRATION: &str = "ddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddi0";

/// An LTC-20 token on the fake mirror: 1,000 a mint, 2 decimals, not all minted.
static LITE: std::sync::LazyLock<serde_json::Value> = std::sync::LazyLock::new(|| {
  json!({ "tick": "lite", "id": format!("{}i0", "ee".repeat(32)), "number": 3, "height": 100, "time": 0,
    "max": "21000000", "lim": "1000", "dec": 2, "minted": "5000", "holders": 2, "transfers": 0, "mints": 5 })
});

fn coin(outpoint: &str, value: u64, address: &str) -> serde_json::Value {
  json!({ "address": address, "confirmations": 3, "indexed": true, "inscriptions": [], "outpoint": outpoint,
    "runes": {}, "spent": false, "transaction": outpoint.split(':').next(), "value": value })
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    // as a server's answer would, it comes later: futures waiting on it take turns
    tokio::task::yield_now().await;
    let w = wallet_on(self.network.lock().unwrap().unwrap_or(Network::Regtest));
    let (receive, change) = (w.receive(0).address, w.change(0).address);
    let held_at = ni_core::addresses::inscription_address(&w);
    let a = format!("{}:0", "aa".repeat(32));
    let b = format!("{}:1", "bb".repeat(32));
    let ok = |body: serde_json::Value| Response {
      status: 200,
      headers: vec![("content-type".into(), "application/json".into())],
      body: serde_json::to_vec(&body).unwrap(),
    };
    self.asked.lock().unwrap().push(request.clone());
    let url = request.url.as_str();
    Ok(if url == format!("{PLAYGROUND}/playground") {
      // the playground's settings: its faucet, and what a playground from the service fee's days still sends
      let settings = json!({ "network": "regtest", "height": 120,
        "faucet": { "address": change, "amount": 100_000_000, "cooldown": 3600 },
        "serviceFee": { "address": change, "perInscription": 5_000 } });
      ok(settings)
    } else if url == format!("{INDEXER}/ni/api/ltc20?limit=1") {
      // LTC-20 as the mirror counts it: one token, lite, and what the wallet's inscription address holds of it
      ok(json!({ "tokens": [LITE.clone()], "more": true }))
    } else if url == format!("{INDEXER}/ni/api/ltc20/lite") {
      ok(LITE.clone())
    } else if url == format!("{INDEXER}/ni/api/ltc20/tail") {
      // a token with 2,500 left to mint
      let mut tail = LITE.clone();
      tail["tick"] = "tail".into();
      tail["minted"] = "20997500".into();
      ok(tail)
    } else if url == format!("{INDEXER}/ni/api/ltc20/gone") {
      let mut gone = LITE.clone();
      gone["tick"] = "gone".into();
      gone["minted"] = gone["max"].clone();
      ok(gone)
    } else if url.starts_with(&format!("{INDEXER}/ni/api/ltc20/")) {
      ok(serde_json::Value::Null)
    } else if url == format!("{INDEXER}/ni/api/ltc20-transfer/{}:0", "dd".repeat(32)) {
      // an LTC-20 transfer waiting on REGISTRATION's output, as if it were one
      ok(
        json!({ "outpoint": format!("{}:0", "dd".repeat(32)), "inscription": REGISTRATION, "number": 7,
        "tick": "lite", "amount": "100", "sender": "rltc1qsender" }),
      )
    } else if url.starts_with(&format!("{INDEXER}/ni/api/ltc20-transfers/")) {
      // the same transfer, in the list of those waiting at an address
      ok(
        json!([{ "outpoint": format!("{}:0", "dd".repeat(32)), "inscription": REGISTRATION, "number": 7,
        "tick": "lite", "amount": "100", "sender": "rltc1qsender" }]),
      )
    } else if url.starts_with(&format!("{INDEXER}/ni/api/ltc20-balances/")) {
      ok(json!([{ "tick": "lite", "available": "250.5", "transferable": "0", "total": "250.5" }]))
    } else if url == format!("{INDEXER}/ni/api/name/alice.ltc") {
      ok(json!({ "name": "alice.ltc", "registration": { "id": REGISTRATION } }))
    } else if let Some(rune) = url.strip_prefix(&format!("{ORD}/rune/")) {
      // a rune with an open mint (by its name, spaced or not, or its id), and one whose cap is reached
      let rune = rune.replace("%E2%80%A2", "").replace("%3A", ":");
      let entry = |name: &str, mints: u64| {
        json!({ "block": 2_675_600, "burned": 0, "divisibility": 2, "etching": "ee".repeat(32), "mints": mints,
          "number": 1, "premine": 0, "spaced_rune": name, "symbol": "⧉",
          "terms": { "amount": 100, "cap": 1000, "height": [null, null], "offset": [null, null] },
          "timestamp": 0, "turbo": true })
      };
      let closed = self
        .spent
        .lock()
        .unwrap()
        .contains(&"mint closed".to_string());
      let mints = self.rune_mints.lock().unwrap().unwrap_or(7);
      match rune.as_str() {
        "LITECOINGOODS" | "2675600:1" => ok(
          json!({ "entry": entry("LITECOIN•GOODS", mints), "id": "2675600:1",
          "mintable": !closed && mints < 1000, "parent": null }),
        ),
        "NEARLYDONE" | "2675600:3" => ok(
          json!({ "entry": entry("NEARLY•DONE", 997), "id": "2675600:3",
          "mintable": true, "parent": null }),
        ),
        "SOLDOUTRUNE" => ok(
          json!({ "entry": entry("SOLD•OUT•RUNE", 1000), "id": "2675600:2",
          "mintable": false, "parent": null }),
        ),
        _ => Response {
          status: 404,
          headers: vec![],
          body: b"not found".to_vec(),
        },
      }
    } else if url == format!("{ORD}/blockheight") && self.indexed.lock().unwrap().is_some() {
      Response {
        status: 200,
        headers: vec![],
        body: self
          .indexed
          .lock()
          .unwrap()
          .unwrap()
          .to_string()
          .into_bytes(),
      }
    } else if url == PRICE {
      ok(json!({ "litecoin": { "usd": 51.37 } }))
    } else if url == format!("{ORD}/outputs/{receive}?type=cardinal") {
      ok(json!([coin(&a, 100_000_000, &receive)]))
    } else if url == format!("{ORD}/outputs/{change}?type=cardinal") {
      ok(json!([coin(&b, 30_000, &change)]))
    } else if url == format!("{ORD}/outputs/{held_at}?type=runic") {
      ok(json!(self.runic.lock().unwrap().clone()))
    } else if url.starts_with(&format!("{ORD}/outputs/")) {
      // the wallet's other addresses (its inscriptions', its change), with nothing at them
      ok(json!([]))
    } else if let Some(outpoint) = url.strip_prefix(&format!("{ORD}/output/")) {
      let outpoint = outpoint.replace("%3A", ":");
      let runic = self.runic.lock().unwrap().clone();
      let held = runic
        .into_iter()
        .find(|output| output["outpoint"] == outpoint.as_str());
      let mut output = held.unwrap_or_else(|| coin(&outpoint, 1, &receive));
      output["spent"] = self.spent.lock().unwrap().contains(&outpoint).into();
      ok(output)
    } else if url == format!("{ORD}/inscription/{REGISTRATION}") {
      let satpoint = format!("{}:0:0", "dd".repeat(32));
      let inscription = json!({ "id": REGISTRATION, "address": receive, "satpoint": satpoint,
        "value": 10_000, "height": 90, "number": 7 });
      ok(inscription)
    } else if url == format!("{ORD}/content/{REGISTRATION}") {
      Response {
        status: 200,
        headers: vec![("content-type".into(), "text/plain;charset=utf-8".into())],
        body: b"alice.ltc".to_vec(),
      }
    } else if let Some(txid) = url
      .strip_prefix(&format!("{ESPLORA}/tx/"))
      .map(|rest| rest.strip_suffix("/status").unwrap_or(rest))
      .filter(|_| *self.track.lock().unwrap())
    {
      let sent = self.sent.lock().unwrap();
      let at = sent.iter().position(|hex| {
        bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(hex)
          .unwrap()
          .compute_txid()
          .to_string()
          == txid
      });
      match at {
        Some(at) if at < *self.mined.lock().unwrap() => {
          ok(json!({ "confirmed": true, "block_height": 121 }))
        }
        Some(_) if !url.ends_with("/status") => {
          ok(json!({"txid":txid,"status":{"confirmed":false}}))
        }
        Some(_) => ok(json!({ "confirmed": false })),
        None => Response {
          status: 404,
          headers: vec![],
          body: b"Transaction not found".to_vec(),
        },
      }
    } else if url == format!("{ESPLORA}/blocks/tip/height") && *self.track.lock().unwrap() {
      Response {
        status: 200,
        headers: vec![],
        body: b"121".to_vec(),
      }
    } else if url == format!("{ESPLORA}/tx")
      && request.method == Method::Post
      && self
        .refuse_from
        .lock()
        .unwrap()
        .is_some_and(|n| self.sent.lock().unwrap().len() >= n)
    {
      Response {
        status: 503,
        headers: vec![],
        body: b"connection lost".to_vec(),
      }
    } else if url == format!("{ESPLORA}/tx") && request.method == Method::Post {
      let hex = String::from_utf8(request.body.unwrap()).unwrap();
      let tx = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&hex).unwrap();
      let hangs = {
        let mut sent = self.sent.lock().unwrap();
        sent.push(hex.clone());
        self
          .hang_from
          .lock()
          .unwrap()
          .is_some_and(|n| sent.len() > n)
      };
      if hangs {
        std::future::pending::<()>().await;
      }
      let sent = self.sent.lock().unwrap();
      if self
        .lose_answers_from
        .lock()
        .unwrap()
        .is_some_and(|n| sent.len() > n)
      {
        return Ok(Response {
          status: 504,
          headers: vec![],
          body: b"gateway timeout".to_vec(),
        });
      }
      Response {
        status: 200,
        headers: vec![],
        body: tx.compute_txid().to_string().into_bytes(),
      }
    } else {
      Response {
        status: 404,
        headers: vec![],
        body: b"not found".to_vec(),
      }
    })
  }
}

struct Frozen(u64);

#[async_trait]
impl Clock for Frozen {
  fn now_ms(&self) -> u64 {
    self.0
  }

  async fn sleep(&self, _: u64) {}
}

fn ni(fake: Arc<Fake>, store: Arc<MemStore>) -> Ni {
  ni_with(fake, store)
}

fn ni_with(fake: Arc<Fake>, store: Arc<MemStore>) -> Ni {
  Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: fake,
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap()
}

fn send<T: Send>(_: &T) {}

#[tokio::test]
async fn plan_confirm_and_the_journal() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;

  // no wallet, then a locked one
  assert!(matches!(
    ni.plan_send(&to, Amount::Lit(1_000_000), &Options::default())
      .await,
    Err(Error::NoWallet)
  ));
  ni_core::keystore::create_keystore(store.as_ref(), PHRASE, "a passphrase", 18, 0).unwrap();
  // locked, it plans with the keystore's public keys; confirming needs the passphrase, and an agent the user
  let locked = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  assert!(ni.is_locked());
  assert!(matches!(ni.confirm(&locked).await, Err(Error::Locked)));
  let locked = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &locked).await.unwrap(),
    AgentConfirm::NeedsApproval { .. }
  ));
  ni.unlock_with(wallet()).unwrap();
  // unlocked, the plan made while locked confirms as it was made
  let operation = ni.confirm(&locked).await.unwrap();
  assert_eq!(operation.txids, std::slice::from_ref(&locked.id));
  fake.sent.lock().unwrap().clear();

  // the futures can move between threads (Tauri commands, tokio::spawn), and Ni can be shared
  fn shared<T: Send + Sync>() {}
  shared::<Ni>();
  let options = Options::default();
  let planning = ni.plan_send(&to, Amount::Lit(1_000_000), &options);
  send(&planning);
  // a site's plans read many contents at once, and stay Send
  send(&ni.plan_site_publish(&Publish::default(), &options));
  send(&ni.plan_site_restore("x", 1, None, &options));
  send(&ni.plan_site_publish_dir(std::path::Path::new("x"), Publish::default(), &options));
  let plan = planning.await.unwrap();
  assert_eq!(plan.kind, PlanKind::Send);
  assert_eq!(plan.network, Network::Regtest);
  assert_eq!(plan.txs.len(), 1);
  assert_eq!(plan.txs[0].outputs[0].kind, OutputKind::Payment);
  assert_eq!(plan.txs[0].outputs[1].kind, OutputKind::Change);
  assert_eq!(plan.fees.payment, 1_000_000);
  assert_eq!(plan.fees.total, 1_000_000 + plan.fees.network);
  assert_eq!(plan.expires_at.as_deref(), Some("2026-10-31T10:11:07.123Z"));
  assert_eq!(plan.summary[0], "Send 0.01000000 LTC to ".to_string() + &to);
  // the contract's JSON: camelCase, amounts as integers
  let json = serde_json::to_value(&plan).unwrap();
  assert_eq!(json["kind"], "send");
  assert_eq!(json["feeRate"], 1.0);
  assert_eq!(json["txs"][0]["role"], "send");
  assert_eq!(json["txs"][0]["inputs"][0]["kind"], "coin");
  assert!(json["fees"]["total"].is_u64());

  // a plan that isn't the one that was made is refused, and the one that was is still there
  let mut edited = plan.clone();
  edited.summary.push("and a little extra".into());
  assert!(matches!(ni.confirm(&edited).await, Err(Error::Stale(_))));
  assert_eq!(ni.plan(&plan.id), Some(plan.clone()));

  // a coin spent since: refused, and the plan is gone (plan again)
  let spent = plan.txs[0].inputs[0].outpoint.clone();
  fake.spent.lock().unwrap().push(spent);
  assert!(matches!(ni.confirm(&plan).await, Err(Error::Stale(_))));
  assert!(matches!(
    ni.confirm(&plan).await,
    Err(Error::UnknownPlan(_))
  ));
  fake.spent.lock().unwrap().clear();

  // confirmed: signed, journaled in the CLI's format, sent
  let plan = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  let confirming = ni.confirm(&plan);
  send(&confirming);
  let operation = confirming.await.unwrap();
  assert_eq!(operation.state, OpState::Revealed);
  assert_eq!(operation.txids, std::slice::from_ref(&plan.id));
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  let entry = journal::entry(store.as_ref(), &plan.id).unwrap().unwrap();
  assert_eq!(
    (entry.kind.as_str(), entry.state.as_str()),
    ("send", "sent")
  );
  assert_eq!(
    entry.hex.tx.as_deref(),
    fake.sent.lock().unwrap().first().map(String::as_str)
  );
  assert_eq!(entry.operation(), Some(plan.id.as_str()));
  // the one confirmed while locked is there too: its change went to an address of its own, so its txid is another
  let operations = ni.operations().unwrap();
  assert_eq!(operations.len(), 2);
  assert_eq!(operations.last(), Some(&operation));
  let change = |plan: &ni_core::plan::Plan| plan.txs[0].outputs[1].address.clone();
  assert_ne!(change(&locked), change(&plan));
}

#[tokio::test]
async fn agents_and_the_clis_journal() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;

  // a new agent asks the user, on regtest too
  let plan = ni
    .plan_send(&to, Amount::Lit(2_000_000), &Options::default())
    .await
    .unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &plan).await.unwrap(),
    AgentConfirm::NeedsApproval { .. }
  ));
  // with an allowance it confirms by itself, and its spend is counted
  let mut policy = Policy::default();
  policy.allowances.insert(
    0,
    Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: None,
      kinds: None,
    },
  );
  ni.set_policy(&policy).unwrap();
  let AgentConfirm::Confirmed { operation } = ni.confirm_as("claude", &plan).await.unwrap() else {
    panic!("its allowance lets it")
  };
  assert_eq!(operation.kind, PlanKind::Send);
  let ledger = ni_core::allowance::load_ledger(store.as_ref()).unwrap();
  assert_eq!(
    ledger.spent("2026-10-31", "claude", Network::Regtest),
    plan.fees.total
  );

  // with a budget of 1 LTC a day, the next one waits for the user; denied outright when the user says so
  policy.allowances[0].daily_budget = Some(100_000_000);
  policy.allowances[0].kinds = Some(vec![PlanKind::Send]);
  ni.set_policy(&policy).unwrap();
  let big = ni
    .plan_send(&to, Amount::Lit(99_000_000), &Options::default())
    .await
    .unwrap();
  let AgentConfirm::NeedsApproval { reason } = ni.confirm_as("claude", &big).await.unwrap() else {
    panic!("over the budget")
  };
  assert!(reason.contains("daily budget"), "{reason}");
  // the plan waits for the user, who can confirm it
  assert!(ni.plan(&big.id).is_some());
  policy.allowances[0].mode = Mode::Deny;
  ni.set_policy(&policy).unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &big).await.unwrap(),
    AgentConfirm::Denied { .. }
  ));
  assert!(ni.cancel(&big.id));

  // an entry the `ni` CLI wrote shows as an operation of its own
  let cli = r#"{ "id": "1111111111111111111111111111111111111111111111111111111111111111",
    "created": "2026-10-30T12:00:00.000Z", "state": "sent", "kind": "send", "network": "regtest",
    "txid": "1111111111111111111111111111111111111111111111111111111111111111", "hex": { "tx": "00" } }"#;
  store
    .write(&format!("journal/{}.json", "1".repeat(64)), cli.as_bytes())
    .unwrap();
  let operations = ni.operations().unwrap();
  assert_eq!(operations.len(), 2);
  assert_eq!(operations[0].id, "1".repeat(64));
  assert_eq!(operations[0].state, OpState::Revealed);
}

// An agent's MCP calls run side by side: two confirms at once, each within the daily budget but not both, send one
// and leave the other for the user. A confirm that sends nothing isn't counted.
#[tokio::test]
async fn confirms_at_once_keep_to_the_budget() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  let mut policy = Policy::default();
  policy.allowances.insert(
    0,
    Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: Some(30_000),
      kinds: None,
    },
  );
  ni.set_policy(&policy).unwrap();
  // each from a coin of its own, so both could go out
  let picked = |outpoint: String| Options {
    coins: Some(vec![outpoint]),
    ..Options::default()
  };
  let one = ni
    .plan_send(
      &to,
      Amount::Lit(20_000),
      &picked(format!("{}:0", "aa".repeat(32))),
    )
    .await
    .unwrap();
  let two = ni
    .plan_send(
      &to,
      Amount::Lit(20_000),
      &picked(format!("{}:1", "bb".repeat(32))),
    )
    .await
    .unwrap();
  assert!(one.fees.total <= 30_000 && one.fees.total + two.fees.total > 30_000);
  let (a, b) = tokio::join!(ni.confirm_as("claude", &one), ni.confirm_as("claude", &two));
  let answers = [a.unwrap(), b.unwrap()];
  let sent = answers
    .iter()
    .filter(|answer| matches!(answer, AgentConfirm::Confirmed { .. }))
    .count();
  assert_eq!(sent, 1, "{answers:?}");
  assert!(
    answers
      .iter()
      .any(|answer| matches!(answer, AgentConfirm::NeedsApproval { reason } if reason.contains("daily budget")))
  );
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  let spent = |store: &MemStore| {
    ni_core::allowance::load_ledger(store)
      .unwrap()
      .spent("2026-10-31", "claude", Network::Regtest)
  };
  let counted = spent(&store);
  assert!(counted == one.fees.total || counted == two.fees.total);

  // a confirm that fails before signing (the plan is gone) gives its count back
  let mut policy = ni.policy().unwrap();
  policy.allowances[0].daily_budget = None;
  ni.set_policy(&policy).unwrap();
  let waiting = [&one, &two]
    .into_iter()
    .find(|plan| ni.plan(&plan.id).is_some())
    .expect("the one left for the user")
    .clone();
  assert!(ni.cancel(&waiting.id));
  assert!(matches!(
    ni.confirm_as("claude", &waiting).await,
    Err(Error::UnknownPlan(_))
  ));
  assert_eq!(spent(&store), counted);
}

#[tokio::test]
async fn adopts_a_claim_the_cli_left() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake, store.clone());
  ni.unlock_with(wallet()).unwrap();

  // a claim the `ni` CLI signed and sent the commit of, then stopped: its journal entry, as journal.js writes it
  let w = wallet();
  let funding = vec![ni_core::tx::Utxo {
    txid: "cc".repeat(32).parse().unwrap(),
    vout: 0,
    value: 1_000_000,
    address: w.receive(0).address,
  }];
  let context = ni_core::flows::Context::new(&w, 1.0);
  let plan = ni_core::flows::register_name(
    &context,
    &ni_protocol::name_op("alice.ltc").unwrap(),
    funding,
    ni_core::inscribe::reveal_key(),
  )
  .unwrap();
  let signed = ni_core::inscribe::sign_inscribe(&plan, &w).unwrap();
  let id = plan.commit.txid.to_string();
  let entry = json!({
    "id": id, "created": "2026-10-30T12:00:00.000Z", "state": "committed", "kind": "name", "network": "regtest",
    "commit": { "txid": id, "vout": 0, "value": plan.commit.value, "address": plan.commit.address,
      "tree": plan.commit.tree },
    "reveal": { "txid": plan.reveal.txid.to_string() }, "ids": plan.ids,
    "window": { "minDepth": 1, "maxAge": 6 },
    "hex": { "commit": signed.commit.hex, "reveal": signed.reveal.hex },
  });
  store
    .write(
      &format!("journal/{id}.json"),
      &serde_json::to_vec(&entry).unwrap(),
    )
    .unwrap();

  // taken over: its name read from the signed reveal; here the fake chain knows neither transaction, so it is stuck
  let operation = ni.advance(&id).await.unwrap();
  assert_eq!(operation.kind, PlanKind::NameClaim);
  assert_eq!(operation.name.as_deref(), Some("alice.ltc"));
  assert_eq!(operation.txids, std::slice::from_ref(&id));
  assert_eq!(operation.state, OpState::Stuck);
  assert_eq!(ni.operations().unwrap().len(), 1);
  let entry = journal::entry(store.as_ref(), &id).unwrap().unwrap();
  assert_eq!(entry.operation(), Some(id.as_str()));
  assert_eq!(entry.state, "committed");
}

#[tokio::test]
async fn a_new_site_and_a_name_pointed_at_it_from_one_coin() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  // the name, as this wallet's claim left it in names.json
  let names = json!({ "regtest": { "alice.ltc": { "registration": REGISTRATION } } });
  store
    .write("names.json", names.to_string().as_bytes())
    .unwrap();
  let files = [
    ("index.html", "<title>Alice's  Home</title><h1>Home</h1>"),
    ("about.html", "<p>Me</p>"),
  ]
  .into_iter()
  .map(|(path, body)| {
    (
      path.to_string(),
      SiteFile {
        body: body.into(),
        content_type: None,
      },
    )
  })
  .collect();
  let coin = format!("{}:0", "aa".repeat(32));
  let plan = ni
    .plan_site_publish(
      &Publish {
        files,
        point_name: Some("Alice.LTC".into()),
        ..Publish::default()
      },
      &Options {
        coins: Some(vec![coin.clone()]),
        ..Options::default()
      },
    )
    .await
    .unwrap();

  // one plan: the root, the version, then the name's set, each commit paid by the change of the one before
  assert_eq!(plan.kind, PlanKind::SitePublish);
  assert_eq!(
    plan.txs.iter().map(|tx| tx.role).collect::<Vec<_>>(),
    [TxRole::Commit, TxRole::Reveal].repeat(3)
  );
  let coins = |i: usize| {
    plan.txs[i]
      .inputs
      .iter()
      .filter(|input| input.kind == InputKind::Coin)
      .map(|input| input.outpoint.clone())
      .collect::<Vec<_>>()
  };
  assert_eq!(coins(0), [coin]);
  assert_eq!(coins(2), [format!("{}:1", plan.txs[0].txid)]);
  assert_eq!(coins(4), [format!("{}:1", plan.txs[2].txid)]);
  let root = &plan.inscriptions[0];
  // the root says what the site is, for good: its front page's title, and that it is a site
  assert_eq!(
    root.metadata_bytes,
    about_metadata(Some("Alice's Home"), None, Some("site"))
      .unwrap()
      .map(|cbor| cbor.len())
  );
  assert_eq!(plan.inscriptions[1].metadata_bytes, None);
  // a root that is inscribed says what it said: nothing more is written for it
  let late = ni
    .plan_site_publish(
      &Publish {
        root: Some(format!("{}i0", "ab".repeat(32))),
        about: About {
          description: Some("Too late".into()),
          ..About::default()
        },
        ..Publish::default()
      },
      &Options::default(),
    )
    .await;
  assert!(
    matches!(&late, Err(Error::Invalid(why)) if why.contains("written once")),
    "{late:?}"
  );
  let odd = ni
    .plan_site_publish(
      &Publish {
        files: [(
          "index.html".to_string(),
          SiteFile {
            body: "<h1>Home</h1>".into(),
            content_type: None,
          },
        )]
        .into(),
        about: About {
          kind: Some("shop".into()),
          ..About::default()
        },
        ..Publish::default()
      },
      &Options::default(),
    )
    .await;
  assert!(
    matches!(&odd, Err(Error::Invalid(why)) if why.contains("site or app")),
    "{odd:?}"
  );
  let set = plan.inscriptions.last().unwrap();
  assert_eq!(plan.inscriptions[1].op.as_deref(), Some("commit"));
  assert_eq!(
    (set.op.as_deref(), set.parent.as_deref()),
    (Some("set"), Some(REGISTRATION))
  );
  assert_eq!(set.body.as_ref().unwrap()["site"], root.id.as_str());
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.starts_with("  point     alice.ltc at the site")),
    "{:?}",
    plan.summary
  );
  // what leaves the balance: the one coin, less the last change
  let fees = &plan.fees;
  assert_eq!(fees.postage, 3 * 10_000);
  assert_eq!(fees.total, fees.network + fees.postage);
  assert_eq!((fees.tip, plan.payments.len()), (0, 0));
  let change = plan.txs[4]
    .outputs
    .iter()
    .find(|output| output.kind == OutputKind::Change)
    .unwrap()
    .value;
  assert_eq!(fees.total, 100_000_000 - change);
  assert_eq!(plan.blocks, 1);

  // confirmed: six transactions in that order, one operation, the set journaled as the CLI's
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(
    operation.txids,
    plan
      .txs
      .iter()
      .map(|tx| tx.txid.clone())
      .collect::<Vec<_>>()
  );
  assert_eq!(operation.site.as_deref(), Some(root.id.as_str()));
  assert_eq!(fake.sent.lock().unwrap().len(), 6);
  let entry = journal::entry(store.as_ref(), &plan.txs[4].txid)
    .unwrap()
    .unwrap();
  assert_eq!((entry.kind.as_str(), entry.state.as_str()), ("set", "sent"));
  assert_eq!(ni.operations().unwrap(), [operation]);
}

/// What a plan's transactions tip: (address, litoshis) of every tip output.
fn tip_outputs(plan: &Plan) -> Vec<(String, u64)> {
  plan
    .txs
    .iter()
    .flat_map(|tx| &tx.outputs)
    .filter(|output| output.kind == OutputKind::Tip)
    .map(|output| (output.address.clone(), output.value))
    .collect()
}

fn tipping(amount: u64) -> Options {
  Options {
    tip: Some(amount),
    ..Options::default()
  }
}

#[tokio::test]
async fn inscribing_is_free_and_a_tip_is_shown_weighed_and_checked() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni_with(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();

  // free: the network fee and the postage, nothing else, and no line about anything else
  let plan = ni.plan_name_claim("bob.ltc", &options).await.unwrap();
  let fees = &plan.fees;
  assert_eq!(fees.total, fees.network + fees.postage);
  assert_eq!((fees.tip, fees.tip_usd), (0, None));
  assert_eq!(plan.payments, []);
  assert_eq!(tip_outputs(&plan), []);
  assert!(
    !plan
      .summary
      .iter()
      .any(|line| line.contains("tip") || line.contains("service")),
    "{:?}",
    plan.summary
  );
  let json = serde_json::to_value(&plan).unwrap();
  assert_eq!(json.get("payments"), None);
  assert_eq!(json["fees"].get("service"), None);

  // no tip address is made up: without one, a tip is refused; 0 is no tip
  assert_eq!(ni.tip_address(), None);
  let refused = ni.plan_name_claim("bob.ltc", &tipping(20_000)).await;
  assert!(
    matches!(&refused, Err(Error::Invalid(why)) if why.contains("no tip address")),
    "{refused:?}"
  );
  let none = ni.plan_name_claim("bob.ltc", &tipping(0)).await.unwrap();
  assert_eq!(none.fees.tip, 0);

  // the tip's addresses: regtest ones of another wallet
  let gift = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
  let to = |index: u32| gift.receive(index).address;
  ni.set_tip_address(Some(to(0)));
  // off unless asked for
  let plan = ni.plan_name_claim("bob.ltc", &options).await.unwrap();
  assert_eq!((plan.fees.tip, tip_outputs(&plan)), (0, vec![]));
  // under the dust limit no node would relay it
  let dust = ni.plan_name_claim("bob.ltc", &tipping(100)).await;
  assert!(
    matches!(&dust, Err(Error::Invalid(why)) if why.contains("A tip is at least")),
    "{dust:?}"
  );

  // shown: its own amount, output, payment and line, in the total and never in the network fee
  let plan = ni
    .plan_name_claim("bob.ltc", &tipping(20_000))
    .await
    .unwrap();
  let fees = &plan.fees;
  assert_eq!(fees.tip, 20_000);
  // play money has no price
  assert_eq!(fees.tip_usd, None);
  assert_eq!(fees.total, fees.network + fees.postage + 20_000);
  assert_eq!(fees.network, plan.txs.iter().map(|tx| tx.fee).sum::<u64>());
  assert_eq!(tip_outputs(&plan), [(to(0), 20_000)]);
  assert_eq!(
    plan.payments,
    [Payment {
      kind: PaymentKind::Tip,
      address: to(0),
      amount: 20_000,
      tx: 0,
      vout: 2,
    }]
  );
  assert_eq!(plan.txs[0].outputs[2].kind, OutputKind::Tip);
  let line = plan
    .summary
    .iter()
    .position(|line| {
      line == "  tip       20,000 litoshis = 0.00020000 LTC (a gift to The New Internet)"
    })
    .unwrap_or_else(|| panic!("{:?}", plan.summary));
  assert!(plan.summary[line + 1].starts_with("  total "));

  // once: a new site is a root and a version, two commits, and the first of them carries the tip
  let site = ni
    .plan_site_publish(
      &Publish {
        files: [(
          "index.html".to_string(),
          SiteFile {
            body: "<h1>Home</h1>".into(),
            content_type: None,
          },
        )]
        .into(),
        ..Publish::default()
      },
      &tipping(20_000),
    )
    .await
    .unwrap();
  assert_eq!(
    site.txs.iter().map(|tx| tx.role).collect::<Vec<_>>(),
    [TxRole::Commit, TxRole::Reveal].repeat(2)
  );
  assert_eq!(tip_outputs(&site), [(to(0), 20_000)]);
  assert_eq!(
    site
      .payments
      .iter()
      .map(|payment| (payment.tx, payment.amount))
      .collect::<Vec<_>>(),
    [(0, 20_000)]
  );
  assert_eq!(site.fees.tip, 20_000);
  assert_eq!(
    site.fees.total,
    site.fees.network + site.fees.postage + 20_000
  );

  // weighed: an agent's daily budget counts a tip like the network fee
  let mut policy = Policy::default();
  policy.allowances.insert(
    0,
    Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: Some(fees.network + fees.postage + 19_999),
      kinds: None,
    },
  );
  ni.set_policy(&policy).unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &plan).await.unwrap(),
    AgentConfirm::NeedsApproval { .. }
  ));

  // checked: a plan that doesn't show the tip its transactions pay, or shows another amount, isn't the plan made
  let stale = |result: ni_core::Result<ni_core::plan::Operation>, why: &str| {
    assert!(
      matches!(&result, Err(Error::Stale(said)) if said.contains(why)),
      "{result:?}"
    );
  };
  let mut hidden = plan.clone();
  hidden.payments.clear();
  hidden.fees.tip = 0;
  hidden.fees.total -= 20_000;
  stale(ni.confirm(&hidden).await, "isn't the plan that was made");
  let plan = ni
    .plan_name_claim("bob.ltc", &tipping(20_000))
    .await
    .unwrap();
  let mut other = plan.clone();
  other.payments[0].amount = 546;
  stale(ni.confirm(&other).await, "isn't the plan that was made");
  // a tip to an address that isn't the network's tip address any more, or with none in force
  let plan = ni
    .plan_name_claim("bob.ltc", &tipping(20_000))
    .await
    .unwrap();
  ni.set_tip_address(Some(to(1)));
  stale(ni.confirm(&plan).await, "tip address");
  let plan = ni
    .plan_name_claim("bob.ltc", &tipping(20_000))
    .await
    .unwrap();
  assert_eq!(tip_outputs(&plan), [(to(1), 20_000)]);
  ni.set_tip_address(None);
  stale(ni.confirm(&plan).await, "tip address");
  assert!(fake.sent.lock().unwrap().is_empty());
  ni.set_tip_address(Some(to(0)));

  // as planned, it goes out: the commit pays the tip
  let plan = ni
    .plan_name_claim("bob.ltc", &tipping(20_000))
    .await
    .unwrap();
  ni.confirm(&plan).await.unwrap();
  let sent = fake.sent.lock().unwrap()[0].clone();
  let commit = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&sent).unwrap();
  let paid = ni_core::address::output_script(&to(0), Network::Regtest, "tip").unwrap();
  assert_eq!(
    commit
      .output
      .iter()
      .filter(|out| out.script_pubkey == paid)
      .map(|out| out.value.to_sat())
      .collect::<Vec<_>>(),
    [20_000]
  );
  // a send never tips
  let send = ni
    .plan_send(&to(2), Amount::Lit(50_000), &tipping(20_000))
    .await
    .unwrap();
  assert_eq!((send.fees.tip, send.payments.len()), (0, 0));
}

// What was stored while the wallet charged a service fee still reads: a plan's fees and its fee output.
#[test]
fn a_plan_from_the_service_fee_days_still_reads() {
  let fees = serde_json::from_value::<ni_core::plan::Fees>(json!({
    "network": 343, "postage": 10_000, "service": 200_000, "noService": "off", "total": 210_343 }))
  .unwrap();
  assert_eq!((fees.tip, fees.total), (200_000, 210_343));
  assert_eq!(
    serde_json::from_value::<OutputKind>(json!("service-fee")).unwrap(),
    OutputKind::Tip
  );
  assert_eq!(serde_json::to_value(OutputKind::Tip).unwrap(), "tip");
}

#[tokio::test]
async fn an_old_playgrounds_fee_is_ignored_and_the_price() {
  let fake = Arc::new(Fake::default());
  let asked = |url: &str| {
    fake
      .asked
      .lock()
      .unwrap()
      .iter()
      .filter(|request| request.url == url)
      .cloned()
      .collect::<Vec<_>>()
  };
  // a playground that still says a service fee: nobody pays it
  let ni = Ni::new(NiOptions {
    network: Network::Playground,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      faucet: Some(PLAYGROUND.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: Arc::new(MemStore::new()),
    http: fake.clone(),
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap();
  // the same keys and addresses as regtest's
  let options = WalletOptions {
    account: 18,
    ..WalletOptions::default()
  };
  ni.unlock_with(Wallet::from_mnemonic_with(PHRASE, Network::Playground, &options).unwrap())
    .unwrap();
  let options = Options::default();
  let plan = ni.plan_name_claim("bob.ltc", &options).await.unwrap();
  assert_eq!(plan.fees.tip, 0);
  assert_eq!(plan.fees.total, plan.fees.network + plan.fees.postage);
  assert_eq!(plan.payments, []);
  assert_eq!(
    plan.txs[0]
      .outputs
      .iter()
      .map(|output| output.kind)
      .collect::<Vec<_>>(),
    [OutputKind::Commit, OutputKind::Change]
  );
  // play coins have no price: none is asked for or shown
  assert!(asked(PRICE).is_empty());
  ni.confirm(&plan).await.unwrap();

  // the price: asked as ni-build, a figure or nothing
  assert_eq!(ni_core::clients::ltc_usd(fake.as_ref()).await, Some(51.37));
  let request = &asked(PRICE)[0];
  let agent = request
    .headers
    .iter()
    .find(|(name, _)| name == "User-Agent");
  assert_eq!(agent.map(|(_, value)| value.as_str()), Some("ni-build"));
  struct Down;
  #[async_trait]
  impl Http for Down {
    async fn send(&self, _: Request) -> ni_core::Result<Response> {
      Ok(Response {
        status: 429,
        headers: vec![],
        body: b"{}".to_vec(),
      })
    }
  }
  assert_eq!(ni_core::clients::ltc_usd(&Down).await, None);
}

#[tokio::test]
async fn names_in_bulk() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let service = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      indexer: Some(INDEXER.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: store.clone(),
    http: fake.clone(),
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap();
  ni.set_tip_address(Some(service.receive(0).address));
  ni.unlock_with(wallet()).unwrap();
  let options = tipping(20_000);
  let names = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();

  // one commit and reveal: a taken name is left out and listed, a repeat counts once, each name has its own output
  let asked = names(&[
    "Bob.ltc",
    "alice.ltc",
    "carol.ltc",
    " bob.ltc ",
    "dave.litecoin",
  ]);
  let plan = ni.plan_names_claim(&asked, &options).await.unwrap();
  assert_eq!(plan.kind, PlanKind::NameClaim);
  assert_eq!(plan.summary[0], "Register 3 names");
  assert!(
    plan
      .summary
      .contains(&"  taken     alice.ltc (left out)".to_string()),
    "{:?}",
    plan.summary
  );
  assert_eq!(
    plan.txs.iter().map(|tx| tx.role).collect::<Vec<_>>(),
    [TxRole::Commit, TxRole::Reveal]
  );
  assert_eq!(plan.inscriptions.len(), 3);
  let postage = plan.txs[1]
    .outputs
    .iter()
    .filter(|output| output.kind == OutputKind::Postage)
    .count();
  assert_eq!(postage, 3);
  // a tip is for the whole operation, never per inscription
  assert_eq!(plan.fees.tip, 20_000);
  assert_eq!(plan.payments.len(), 1);
  assert_eq!(plan.fees.postage, 3 * 10_000);

  // refused: not a name, nothing left
  assert!(matches!(
    ni.plan_names_claim(&names(&["bob.ltc", "bob.com"]), &options)
      .await,
    Err(Error::Invalid(_))
  ));
  assert!(matches!(
    ni.plan_names_claim(&names(&["alice.ltc"]), &options).await,
    Err(Error::NameTaken { .. })
  ));
  assert!(matches!(
    ni.plan_names_claim(&[], &options).await,
    Err(Error::Invalid(_))
  ));

  // sent: every name is remembered with its registration
  ni.confirm(&plan).await.unwrap();
  let claimed = ni.claimed().unwrap();
  assert_eq!(
    claimed.keys().map(String::as_str).collect::<Vec<_>>(),
    ["bob.ltc", "carol.ltc", "dave.litecoin"]
  );
  assert_eq!(
    claimed.values().collect::<Vec<_>>(),
    plan.inscriptions.iter().map(|i| &i.id).collect::<Vec<_>>()
  );
  // one name is the plain claim
  let one = ni
    .plan_names_claim(&names(&["erin.ltc"]), &options)
    .await
    .unwrap();
  assert_eq!(one.summary[0], "Register erin.ltc");
}

#[tokio::test]
async fn a_rune_mint() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let service = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
  let to = service.receive(0).address;
  let ni = ni_with(fake.clone(), store.clone());
  ni.set_tip_address(Some(to.clone()));
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();

  // free: the runes' output, change, then the runestone
  let free = ni.plan_rune_mint("LITECOIN•GOODS", &options).await.unwrap();
  assert_eq!(
    free.txs[0]
      .outputs
      .iter()
      .map(|output| output.kind)
      .collect::<Vec<_>>(),
    [
      OutputKind::Postage,
      OutputKind::Change,
      OutputKind::Runestone
    ]
  );
  assert_eq!((free.fees.tip, free.payments.len()), (0, 0));
  assert_eq!(free.fees.total, free.fees.network + 10_000);

  // with a tip, one transaction: the runes' output, change, the tip, then the runestone
  let plan = ni
    .plan_rune_mint("LITECOIN•GOODS", &tipping(20_000))
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RuneMint);
  assert_eq!(plan.summary[0], "Mint LITECOIN•GOODS");
  assert_eq!(plan.txs.len(), 1);
  assert_eq!(
    plan.txs[0]
      .outputs
      .iter()
      .map(|output| output.kind)
      .collect::<Vec<_>>(),
    [
      OutputKind::Postage,
      OutputKind::Change,
      OutputKind::Tip,
      OutputKind::Runestone
    ]
  );
  // minted runes go where inscriptions go, never among the coins
  assert_eq!(
    plan.txs[0].outputs[0].address,
    ni.inscription_address().unwrap()
  );
  assert_eq!(tip_outputs(&plan), [(to.clone(), 20_000)]);
  assert_eq!(
    plan.payments,
    [Payment {
      kind: PaymentKind::Tip,
      address: to.clone(),
      amount: 20_000,
      tx: 0,
      vout: 2,
    }]
  );
  let fees = &plan.fees;
  assert_eq!((fees.postage, fees.tip), (10_000, 20_000));
  assert_eq!(fees.total, fees.network + 30_000);
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.starts_with("  tip       20,000 litoshis")),
    "{:?}",
    plan.summary
  );

  // refused at plan: no such rune, a cap that is reached
  assert!(matches!(
    ni.plan_rune_mint("NOSUCHRUNE", &options).await,
    Err(Error::NotFound(_))
  ));
  let sold_out = ni.plan_rune_mint("SOLD•OUT•RUNE", &options).await;
  assert!(
    matches!(&sold_out, Err(Error::Invalid(why)) if why.contains("can't be minted now")),
    "{sold_out:?}"
  );

  // refused at confirm: the tip address isn't the one in force; the mint closed meanwhile
  ni.set_tip_address(None);
  assert!(matches!(ni.confirm(&plan).await, Err(Error::Stale(_))));
  ni.set_tip_address(Some(to));
  let plan = ni.plan_rune_mint("LITECOINGOODS", &options).await.unwrap();
  fake.spent.lock().unwrap().push("mint closed".into());
  let closed = ni.confirm(&plan).await;
  assert!(
    matches!(&closed, Err(Error::Invalid(why)) if why.contains("can't be minted now")),
    "{closed:?}"
  );
  assert!(fake.sent.lock().unwrap().is_empty());
  fake.spent.lock().unwrap().clear();

  // sent: ord's own code reads the transaction back as one mint to output 0, never a cenotaph
  let plan = ni.plan_rune_mint("2675600:1", &options).await.unwrap();
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.kind, PlanKind::RuneMint);
  let sent = fake.sent.lock().unwrap()[0].clone();
  let tx = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&sent).unwrap();
  assert_eq!(
    ordinals::Runestone::decipher(&tx),
    Some(ordinals::Artifact::Runestone(ordinals::Runestone {
      mint: Some("2675600:1".parse().unwrap()),
      pointer: Some(0),
      ..Default::default()
    }))
  );
  assert_eq!(tx.output[0].value.to_sat(), 10_000);
}

// A rune minted several times at once, as UniSat's and Xverse's repeat mints: a transaction each (ord's runestone
// mints once), each paid from the change of the one before, the tip in the first alone; within what is left of the cap
// by ord's count; 24 at once and the rest a block later, and those still waiting never sent once the cap is reached.
#[tokio::test]
async fn a_rune_minted_several_times_at_once() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let service = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
  let to = service.receive(0).address;
  let ni = ni_with(fake.clone(), store.clone());
  ni.set_tip_address(Some(to.clone()));
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();
  let held_at = ni.inscription_address().unwrap();
  let refused = |result: ni_core::Result<Plan>, words: &str| {
    let err = result.expect_err(words).to_string();
    assert!(err.contains(words), "{err}");
  };

  // refused: none, past the most, more than are left of the cap, a rune whose cap is reached
  refused(
    ni.plan_rune_mint_repeat("LITECOIN•GOODS", 0, &options)
      .await,
    "once or more",
  );
  refused(
    ni.plan_rune_mint_repeat("LITECOIN•GOODS", 101, &options)
      .await,
    "At most 100 mints",
  );
  refused(
    ni.plan_rune_mint_repeat("NEARLY•DONE", 4, &options).await,
    "has 3 mints left of its cap, by ord's count: mint it at most 3 times",
  );
  refused(
    ni.plan_rune_mint_repeat("SOLD•OUT•RUNE", 2, &options).await,
    "can't be minted now",
  );

  // three, the last of its cap: three mints, each laid out as one mint's, each paid from the change of the one before
  let plan = ni
    .plan_rune_mint_repeat("NEARLY•DONE", 3, &tipping(20_000))
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RuneMint);
  assert_eq!(plan.txs.len(), 3);
  assert_eq!(
    plan.summary[0],
    "Mint NEARLY•DONE 3 times, a transaction each (a runestone mints once)"
  );
  for line in [
    "  mints     100 of its smallest unit (2 decimals) each, 300 in all",
    "  left      3 of its cap, by ord's count of mints in a block",
    "  sends     3 transactions at once, each paid from the change of the one before",
    "  postage   30,000 litoshis (10,000 stays in each output that holds the runes)",
  ] {
    assert!(
      plan.summary.contains(&line.to_string()),
      "{:?}",
      plan.summary
    );
  }
  for (k, tx) in plan.txs.iter().enumerate() {
    let kinds = tx
      .outputs
      .iter()
      .map(|output| output.kind)
      .collect::<Vec<_>>();
    if k == 0 {
      assert_eq!(
        kinds,
        [
          OutputKind::Postage,
          OutputKind::Change,
          OutputKind::Tip,
          OutputKind::Runestone
        ]
      );
    } else {
      assert_eq!(
        kinds,
        [
          OutputKind::Postage,
          OutputKind::Change,
          OutputKind::Runestone
        ]
      );
      assert_eq!(tx.inputs.len(), 1);
      assert_eq!(
        tx.inputs[0].outpoint,
        format!("{}:1", plan.txs[k - 1].txid),
        "mint {k} is paid from the change of the one before"
      );
    }
    assert_eq!(
      (tx.outputs[0].address.as_str(), tx.outputs[0].value),
      (held_at.as_str(), 10_000)
    );
  }
  // the tip once, in the first; the money is every mint's
  assert_eq!(tip_outputs(&plan), [(to.clone(), 20_000)]);
  assert_eq!(plan.payments.len(), 1);
  assert_eq!(plan.payments[0].tx, 0);
  let fees = &plan.fees;
  assert_eq!(fees.network, plan.txs.iter().map(|tx| tx.fee).sum::<u64>());
  assert_eq!((fees.postage, fees.tip), (30_000, 20_000));
  assert_eq!(fees.total, fees.network + 50_000);
  assert!(ni.cancel(&plan.id));

  // one is a mint as it always was
  let one = ni
    .plan_rune_mint_repeat("LITECOIN•GOODS", 1, &options)
    .await
    .unwrap();
  assert_eq!(one.summary[0], "Mint LITECOIN•GOODS");
  assert_eq!(one.txs.len(), 1);
  assert!(ni.cancel(&one.id));

  // the fee guard holds for the mints together: each under it, all of them past it
  let thirty = ni
    .plan_rune_mint_repeat("LITECOIN•GOODS", 30, &options)
    .await
    .unwrap();
  let each = thirty.txs.iter().map(|tx| tx.fee).max().unwrap();
  ni.allow_fee(each * 2);
  let guarded = ni.confirm(&thirty).await;
  assert!(
    matches!(&guarded, Err(Error::FeeTooHigh(why)) if why.contains("The 30 transactions of this plan pay")),
    "{guarded:?}"
  );
  ni.allow_fee(10_000_000);

  // refused at confirm when fewer are left by then
  let five = ni
    .plan_rune_mint_repeat("LITECOIN•GOODS", 5, &options)
    .await
    .unwrap();
  *fake.rune_mints.lock().unwrap() = Some(997);
  let late = ni.confirm(&five).await.expect_err("fewer left").to_string();
  assert!(
    late.contains("Fewer than 5 mints of LITECOIN•GOODS are left now"),
    "{late}"
  );
  *fake.rune_mints.lock().unwrap() = None;
  assert!(fake.sent.lock().unwrap().is_empty());

  // thirty: 24 at once, the rest a block later
  let plan = ni
    .plan_rune_mint_repeat("LITECOIN•GOODS", 30, &options)
    .await
    .unwrap();
  assert!(
    plan.summary.iter().any(|line| line.starts_with(
      "  sends     30 transactions, each paid from the change of the one before: 24 at once and the rest over \
       about 1 more blocks"
    )),
    "{:?}",
    plan.summary
  );
  let spent = plan.fees.total;
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.state, OpState::Signed);
  assert_eq!(operation.txids.len(), 24);
  let sent = fake.sent.lock().unwrap().clone();
  assert_eq!(sent.len(), 24);
  for (k, hex) in sent.iter().enumerate() {
    let tx = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(hex).unwrap();
    // ord's own code reads each as one mint of the rune to output 0, never a cenotaph
    assert_eq!(
      ordinals::Runestone::decipher(&tx),
      Some(ordinals::Artifact::Runestone(ordinals::Runestone {
        mint: Some("2675600:1".parse().unwrap()),
        pointer: Some(0),
        ..Default::default()
      }))
    );
    assert_eq!(tx.compute_txid().to_string(), plan.txs[k].txid);
  }

  // a block: the 24 are in it and ord has read it, and 3 mints are left of the cap: 3 more go, and the rest stop
  *fake.track.lock().unwrap() = true;
  *fake.mined.lock().unwrap() = 24;
  *fake.indexed.lock().unwrap() = Some(121);
  *fake.rune_mints.lock().unwrap() = Some(997);
  let operation = ni.advance(&plan.id).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 27);
  assert_eq!(operation.txids.len(), 27);
  assert_eq!(operation.state, OpState::Revealed);
  let error = operation.error.clone().unwrap();
  assert!(
    error.starts_with("Stopped after 27 of 30 mints: its cap is reached")
      && error.contains("The other 3 were never sent"),
    "{error}"
  );
  // what the three never sent would have paid is off its money
  let unsent = plan.txs[27..].iter().map(|tx| tx.fee + 10_000).sum::<u64>();
  assert_eq!(operation.money.as_ref().unwrap().spent, spent - unsent);
  for tx in &plan.txs[27..] {
    let entry = journal::entry(store.as_ref(), &tx.txid).unwrap().unwrap();
    assert_eq!(entry.state, "signed");
    assert_eq!(entry.extra["mintStopped"], true);
  }
  // nothing more goes, however often it is followed
  ni.advance(&plan.id).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 27);

  // another: 24 out, then the mint closes before the rest
  let fake = Arc::new(Fake::default());
  let ni = ni_with(fake.clone(), Arc::new(MemStore::new()));
  ni.unlock_with(wallet()).unwrap();
  let plan = ni
    .plan_rune_mint_repeat("LITECOIN•GOODS", 26, &options)
    .await
    .unwrap();
  ni.confirm(&plan).await.unwrap();
  *fake.track.lock().unwrap() = true;
  *fake.mined.lock().unwrap() = 24;
  fake.spent.lock().unwrap().push("mint closed".into());
  let operation = ni.advance(&plan.id).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 24);
  assert_eq!(operation.state, OpState::Revealed);
  let error = operation.error.unwrap();
  assert!(
    error.starts_with("Stopped after 24 of 26 mints: ord says LITECOIN•GOODS can't be minted now"),
    "{error}"
  );
}

#[tokio::test]
async fn a_rune_send() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni_with(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();
  let held_at = ni.inscription_address().unwrap();
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  // at the inscription address: 10 LITECOIN•GOODS with another rune, and 500 more with an inscription on them
  let goods = format!("{}:0", "e1".repeat(32));
  let inscribed = format!("{}:0", "e2".repeat(32));
  let runic = |outpoint: &str, runes: serde_json::Value, inscriptions: serde_json::Value| {
    let mut output = coin(outpoint, 10_000, &held_at);
    output["runes"] = runes;
    output["inscriptions"] = inscriptions;
    output
  };
  *fake.runic.lock().unwrap() = vec![
    runic(
      &goods,
      json!({ "LITECOIN•GOODS": { "amount": 1_000, "divisibility": 2, "symbol": "⧉" },
        "OTHER•RUNE": { "amount": 5, "divisibility": 0 } }),
      json!([]),
    ),
    runic(
      &inscribed,
      json!({ "LITECOIN•GOODS": { "amount": 50_000, "divisibility": 2, "symbol": "⧉" } }),
      json!([format!("{}i0", "e2".repeat(32))]),
    ),
  ];

  // the runes' output and a coin in; the runestone, the runes that stay, the recipient's, change out
  let plan = ni
    .plan_rune_send("LITECOIN•GOODS", "6", &to, &options)
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RuneSend);
  assert_eq!(plan.summary[0], format!("Send 6 LITECOIN•GOODS to {to}"));
  assert!(
    plan.summary.iter().any(|line| line
      == &format!(
        "  back      4 LITECOIN•GOODS, and the other runes on them (OTHER•RUNE), to {held_at}"
      )),
    "{:?}",
    plan.summary
  );
  let tx = &plan.txs[0];
  assert_eq!(
    tx.inputs
      .iter()
      .map(|input| (input.outpoint.clone(), input.kind))
      .collect::<Vec<_>>(),
    [
      (goods.clone(), InputKind::Parent),
      (format!("{}:0", "aa".repeat(32)), InputKind::Coin)
    ]
  );
  assert_eq!(
    tx.outputs
      .iter()
      .map(|output| output.kind)
      .collect::<Vec<_>>(),
    [
      OutputKind::Runestone,
      OutputKind::Postage,
      OutputKind::Postage,
      OutputKind::Change
    ]
  );
  assert_eq!(
    (tx.outputs[1].address.as_str(), tx.outputs[1].value),
    (held_at.as_str(), 10_000)
  );
  assert_eq!(
    (tx.outputs[2].address.as_str(), tx.outputs[2].value),
    (to.as_str(), 10_000)
  );
  // the network fee and the recipient's postage leave the balance; the postage that stays came with the runes
  let fees = &plan.fees;
  assert_eq!((fees.postage, fees.payment, fees.tip), (10_000, 0, 0));
  assert_eq!(fees.total, fees.network + 10_000);
  assert!(plan.payments.is_empty());
  let json = serde_json::to_value(&plan).unwrap();
  assert_eq!(json["kind"], "rune.send");

  // refused at plan: too many decimals, nothing, more than the wallet can send, no such rune
  for (amount, why) in [
    ("0.001", "has 2 decimals"),
    ("0", "not a positive amount"),
    (
      "10.01",
      "this wallet holds 10 LITECOIN•GOODS, and 500 LITECOIN•GOODS more in outputs that hold inscriptions too",
    ),
  ] {
    let refused = ni
      .plan_rune_send("LITECOINGOODS", amount, &to, &options)
      .await;
    assert!(
      matches!(&refused, Err(Error::Invalid(message)) if message.contains(why)),
      "{amount}: {refused:?}"
    );
  }
  assert!(matches!(
    ni.plan_rune_send("NOSUCHRUNE", "1", &to, &options).await,
    Err(Error::NotFound(_))
  ));

  // an agent's allowance without kinds doesn't cover giving runes away
  let mut policy = Policy::default();
  policy.allowances.insert(
    0,
    Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: None,
      kinds: None,
    },
  );
  ni.set_policy(&policy).unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &plan).await.unwrap(),
    AgentConfirm::NeedsApproval { .. }
  ));

  // refused at confirm: the output holds something else by now; it is spent
  fake.runic.lock().unwrap()[0]["runes"]["LITECOIN•GOODS"]["amount"] = json!(900);
  let changed = ni.confirm(&plan).await;
  assert!(
    matches!(&changed, Err(Error::Stale(why)) if why.contains("aren't what the plan found")),
    "{changed:?}"
  );
  fake.runic.lock().unwrap()[0]["runes"]["LITECOIN•GOODS"]["amount"] = json!(1_000);
  let plan = ni
    .plan_rune_send("LITECOINGOODS", "6", &to, &options)
    .await
    .unwrap();
  fake.spent.lock().unwrap().push(goods.clone());
  let spent = ni.confirm(&plan).await;
  assert!(
    matches!(&spent, Err(Error::Stale(why)) if why.contains("was spent")),
    "{spent:?}"
  );
  fake.spent.lock().unwrap().clear();
  assert!(fake.sent.lock().unwrap().is_empty());

  // sent: ord's own code reads one edict to the recipient and a pointer back to the wallet, never a cenotaph
  let plan = ni
    .plan_rune_send("2675600:1", "6", &to, &options)
    .await
    .unwrap();
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.kind, PlanKind::RuneSend);
  let sent = fake.sent.lock().unwrap()[0].clone();
  let tx = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&sent).unwrap();
  assert_eq!(
    ordinals::Runestone::decipher(&tx),
    Some(ordinals::Artifact::Runestone(ordinals::Runestone {
      edicts: vec![ordinals::Edict {
        id: "2675600:1".parse().unwrap(),
        amount: 600,
        output: 2,
      }],
      pointer: Some(1),
      ..Default::default()
    }))
  );
  assert_eq!(tx.input[0].previous_output.to_string(), goods);
}

/// Runes to several recipients in one transaction, as `ord wallet split` and UniSat's multi-send: an edict and an
/// output each, the rest back to the wallet.
#[tokio::test]
async fn a_rune_send_to_several() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni_with(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();
  let held_at = ni.inscription_address().unwrap();
  let to = |account: u32| {
    Wallet::from_mnemonic_with(
      PHRASE,
      Network::Regtest,
      &ni_core::keys::WalletOptions {
        account,
        ..Default::default()
      },
    )
    .unwrap()
    .receive(0)
    .address
  };
  let (a, b, c) = (to(1), to(2), to(3));
  let goods = format!("{}:0", "e1".repeat(32));
  let mut output = coin(&goods, 10_000, &held_at);
  output["runes"] = json!({ "LITECOIN•GOODS": { "amount": 1_000, "divisibility": 2, "symbol": "⧉" },
    "OTHER•RUNE": { "amount": 5, "divisibility": 0 } });
  output["inscriptions"] = json!([]);
  *fake.runic.lock().unwrap() = vec![output];
  let recipients = |list: &[(&str, &str)]| {
    list
      .iter()
      .map(|(to, amount)| (to.to_string(), amount.to_string()))
      .collect::<Vec<_>>()
  };

  let plan = ni
    .plan_rune_send_batch(
      "LITECOIN•GOODS",
      &recipients(&[(&a, "2.5"), (&b, "1,000"), (&c, "0.01")]),
      &options,
    )
    .await;
  assert!(
    matches!(&plan, Err(Error::Invalid(why)) if why.starts_with("Recipient 2: ")),
    "{plan:?}"
  );
  let plan = ni
    .plan_rune_send_batch(
      "LITECOINGOODS",
      &recipients(&[(&a, "2.5"), (&b, "4"), (&c, "0.01")]),
      &options,
    )
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RuneSend);
  assert_eq!(
    plan.summary[..4],
    [
      "Send 6.51 LITECOIN•GOODS to 3 recipients in one transaction, an output each".to_string(),
      format!("  output 2  2.5 LITECOIN•GOODS to {a}"),
      format!("  output 3  4 LITECOIN•GOODS to {b}"),
      format!("  output 4  0.01 LITECOIN•GOODS to {c}"),
    ]
  );
  assert!(
    plan.summary.iter().any(|line| line
      == &format!(
        "  back      3.49 LITECOIN•GOODS, and the other runes on them (OTHER•RUNE), to {held_at}"
      )),
    "{:?}",
    plan.summary
  );
  assert!(
    plan.summary.iter().any(|line| line
      .starts_with("  postage   30,000 litoshis go with the runes (10,000 to each recipient)")),
    "{:?}",
    plan.summary
  );
  let tx = &plan.txs[0];
  assert_eq!(
    tx.outputs
      .iter()
      .map(|output| (output.kind, output.address.clone(), output.value))
      .take(5)
      .collect::<Vec<_>>(),
    [
      (OutputKind::Runestone, tx.outputs[0].address.clone(), 0),
      (OutputKind::Postage, held_at.clone(), 10_000),
      (OutputKind::Postage, a.clone(), 10_000),
      (OutputKind::Postage, b.clone(), 10_000),
      (OutputKind::Postage, c.clone(), 10_000),
    ]
  );
  assert_eq!(tx.outputs[5].kind, OutputKind::Change);
  // the coins add the three recipients' postage; the wallet's own came with the runes
  assert_eq!(plan.fees.postage, 30_000);
  assert_eq!(plan.fees.total, plan.fees.network + 30_000);

  // refused at plan: nobody, a bad amount or address named by its place, more than the wallet holds together
  assert!(matches!(
    ni.plan_rune_send_batch("LITECOINGOODS", &[], &options)
      .await,
    Err(Error::Invalid(_))
  ));
  for (list, why) in [
    (
      recipients(&[(&a, "1"), (&b, "0.001")]),
      "Recipient 2: LITECOIN•GOODS has 2 decimals",
    ),
    (recipients(&[(&a, "1"), ("nowhere", "1")]), "Recipient 2"),
    (
      recipients(&[(&a, "6"), (&b, "4.01")]),
      "the 2 recipients get 10.01 LITECOIN•GOODS together, and this wallet holds 10 LITECOIN•GOODS",
    ),
  ] {
    let refused = ni
      .plan_rune_send_batch("LITECOINGOODS", &list, &options)
      .await;
    assert!(
      matches!(&refused, Err(Error::Invalid(message)) if message.contains(why)),
      "{why}: {refused:?}"
    );
  }

  // sent: ord's own code reads an edict for each recipient and the pointer back to the wallet, never a cenotaph
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.kind, PlanKind::RuneSend);
  let sent = fake.sent.lock().unwrap()[0].clone();
  let tx = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&sent).unwrap();
  let id = "2675600:1".parse().unwrap();
  assert_eq!(
    ordinals::Runestone::decipher(&tx),
    Some(ordinals::Artifact::Runestone(ordinals::Runestone {
      edicts: [(250, 2), (400, 3), (1, 4)]
        .into_iter()
        .map(|(amount, output)| ordinals::Edict { id, amount, output })
        .collect(),
      pointer: Some(1),
      ..Default::default()
    }))
  );
  assert_eq!(tx.input[0].previous_output.to_string(), goods);
}

/// A ring made as a child of an inscription this wallet holds: the keeper's way to make a featured neighborhood.
#[tokio::test]
async fn a_ring_under_the_directory() {
  let fake = Arc::new(Fake::default());
  let mut ni = ni(fake.clone(), Arc::new(MemStore::new()));
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();
  let child_of = |plan: &Plan| {
    plan
      .summary
      .iter()
      .find(|line| line.starts_with("  child of "))
      .cloned()
  };

  // on its own it is a ring like any other
  let plain = ni
    .plan_ring_create("Area 51", &[], None, &options)
    .await
    .unwrap();
  assert_eq!(child_of(&plain), None);
  assert_eq!(plain.inscriptions[0].parent, None);

  // under an inscription that isn't this network's directory: a child, and no more is said
  let plan = ni
    .plan_ring_create("Area 51", &[], Some(REGISTRATION), &options)
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RingCreate);
  assert_eq!(plan.inscriptions[0].parent.as_deref(), Some(REGISTRATION));
  assert_eq!(child_of(&plan), Some(format!("  child of  {REGISTRATION}")));

  // under the directory, the plan says what that means
  ni.set_directory(Some(REGISTRATION.into()));
  let plan = ni
    .plan_ring_create("Area 51", &[], Some(REGISTRATION), &options)
    .await
    .unwrap();
  assert_eq!(
    child_of(&plan),
    Some(format!(
      "  child of  {REGISTRATION} (the directory: featured on start pages)"
    ))
  );
  // the parent is spent in the reveal and comes straight back, as ord counts a child
  assert!(
    plan.txs[1]
      .inputs
      .iter()
      .any(|input| input.kind == InputKind::Parent)
  );
  ni.confirm(&plan).await.unwrap();
}

// LTC-20: each message is checked against the index's rules and the mirror's count before anything is paid for, then
// planned as one text inscription at the wallet's inscription address, the first output of its reveal (the address
// the index credits, and whose balance a transfer moves).
#[tokio::test]
async fn ltc20_messages_the_index_would_count() {
  let fake = Arc::new(Fake::default());
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      indexer: Some(INDEXER.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: Arc::new(MemStore::new()),
    http: fake.clone(),
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap();
  ni.unlock_with(wallet()).unwrap();
  let plan = |message: Ltc20| {
    let ni = &ni;
    async move { ni.plan_ltc20(&message, &Options::default()).await }
  };
  let mint = |amt: &str| Ltc20::Mint {
    tick: "LITE".into(),
    amt: amt.into(),
  };
  let transfer = |amt: &str| Ltc20::Transfer {
    tick: "lite".into(),
    amt: amt.into(),
  };
  let deploy = |tick: &str| Ltc20::Deploy {
    tick: tick.into(),
    max: "1000".into(),
    lim: None,
    dec: Some(0),
  };

  // refused: a tick taken, a token nobody deployed or all minted, past the limit or the decimals, more than is held
  let refused = |result: ni_core::Result<Plan>, words: &str| {
    let err = result.expect_err(words).to_string();
    assert!(err.contains(words), "{err}");
  };
  refused(plan(deploy("lite")).await, "deployed already");
  refused(plan(mint("1000.001")).await, "decimals");
  refused(plan(mint("1000.01")).await, "at most 1000");
  refused(
    plan(Ltc20::Mint {
      tick: "none".into(),
      amt: "1".into(),
    })
    .await,
    "Nobody has deployed",
  );
  refused(
    plan(Ltc20::Mint {
      tick: "gone".into(),
      amt: "1".into(),
    })
    .await,
    "all minted",
  );
  refused(plan(transfer("250.51")).await, "available to transfer");
  assert!(fake.sent.lock().unwrap().is_empty());

  // planned: one text inscription, its body the message, at the inscription address, output 0 of the reveal
  let address = ni.inscription_address().unwrap();
  for (message, body, head) in [
    (
      deploy("newt"),
      r#"{"p":"ltc-20","op":"deploy","tick":"newt","max":"1000","dec":0}"#,
      "Deploy the LTC-20 token newt",
    ),
    (
      mint("1000"),
      r#"{"p":"ltc-20","op":"mint","tick":"LITE","amt":"1000"}"#,
      "Mint 1,000 lite (LTC-20)",
    ),
    (
      transfer("250.5"),
      r#"{"p":"ltc-20","op":"transfer","tick":"lite","amt":"250.5"}"#,
      "Inscribe a transfer of 250.5 lite (step 1 of 2)",
    ),
  ] {
    let planned = plan(message).await.unwrap();
    assert_eq!(planned.kind, PlanKind::Inscribe);
    assert_eq!(planned.inscriptions.len(), 1);
    let inscription = &planned.inscriptions[0];
    assert_eq!(inscription.content_type, ni_core::ltc20::CONTENT_TYPE);
    assert_eq!(inscription.bytes, body.len());
    assert!(inscription.parent.is_none());
    let reveal = planned
      .txs
      .iter()
      .find(|tx| tx.role == TxRole::Reveal)
      .unwrap();
    assert_eq!(reveal.outputs[0].address, address);
    // what it does and for whom, the exact message, then what it costs; the plan kept is the one with these words
    assert_eq!(planned.summary[0], head);
    assert!(
      planned.summary[1..]
        .iter()
        .any(|line| line.contains(&format!("{address} (your inscription address)"))),
      "{:?}",
      planned.summary
    );
    assert!(
      planned.summary.contains(&format!("  message   {body}")),
      "{:?}",
      planned.summary
    );
    assert!(planned.summary.last().unwrap().starts_with("  total"));
    assert_eq!(ni.plan(&planned.id).unwrap(), planned);
    assert!(ni.cancel(&planned.id));
  }

  // several transfers at once, as UniSat inscribes them: one commit and one reveal, transfer k alone on output k,
  // where the index keeps it (`txid:k`); refused unless the index would count every one
  let batch = |amounts: &[&str]| {
    let ni = &ni;
    let amounts = amounts.iter().map(|a| a.to_string()).collect::<Vec<_>>();
    async move {
      ni.plan_ltc20_transfer_batch("lite", &amounts, &Options::default())
        .await
    }
  };
  refused(batch(&[]).await, "one or more");
  refused(
    batch(&["100", "150.51"]).await,
    "not the 250.51 these 2 transfers take together",
  );
  refused(batch(&["100", "0.001"]).await, "transfer 2 has more");
  refused(batch(&["100", "1e3"]).await, "Transfer 2 of 2");
  assert!(fake.sent.lock().unwrap().is_empty());
  let planned = batch(&["100", "50", "100.5"]).await.unwrap();
  assert_eq!(planned.kind, PlanKind::Inscribe);
  let reveal = planned
    .txs
    .iter()
    .find(|tx| tx.role == TxRole::Reveal)
    .unwrap();
  assert_eq!(
    reveal
      .outputs
      .iter()
      .map(|o| (o.address.as_str(), o.value))
      .collect::<Vec<_>>(),
    [(address.as_str(), 10_000); 3]
  );
  for (k, amt) in ["100", "50", "100.5"].into_iter().enumerate() {
    let body = format!(r#"{{"p":"ltc-20","op":"transfer","tick":"lite","amt":"{amt}"}}"#);
    let inscription = &planned.inscriptions[k];
    assert_eq!(inscription.id, format!("{}i{k}", reveal.txid));
    assert_eq!(inscription.bytes, body.len());
    assert!(inscription.pointer.is_none() && inscription.parent.is_none());
    assert!(
      planned
        .summary
        .iter()
        .any(|line| line.starts_with(&format!("  output {k}  ")) && line.ends_with(&body)),
      "{:?}",
      planned.summary
    );
  }
  assert_eq!(
    planned.summary[0],
    "Inscribe 3 transfers of lite at once, 250.5 in all (step 1 of 2)"
  );
  assert!(planned.summary.last().unwrap().starts_with("  total"));
  assert_eq!(planned.fees.postage, 30_000);
  assert_eq!(ni.plan(&planned.id).unwrap(), planned);
  assert!(ni.cancel(&planned.id));

  // the second step of a transfer: only an inscription the mirror counts a transfer waiting on, and the plan says
  // what lands with the recipient
  let other = format!("{}i0", "ee".repeat(32));
  // REGISTRATION's output, with postage enough to move
  fake.runic.lock().unwrap().push(coin(
    &format!("{}:0", "dd".repeat(32)),
    10_000,
    &wallet().receive(0).address,
  ));
  refused(
    ni.plan_ltc20_send(&other, &address, &Options::default())
      .await,
    "carries no LTC-20 waiting",
  );
  let waiting = ni.ltc20_waiting(REGISTRATION).await.unwrap().unwrap();
  assert_eq!(
    (waiting.tick.as_str(), waiting.amount.as_str()),
    ("lite", "100")
  );
  // the list of transfers waiting at the inscription address has it too
  assert_eq!(
    ni.ltc20_transfers(None).await.unwrap(),
    std::slice::from_ref(&waiting)
  );
  let sent = ni
    .plan_ltc20_send(REGISTRATION, &address, &Options::default())
    .await
    .unwrap();
  assert_eq!(
    sent.summary[..2],
    [
      format!("Send 100 lite to {address} (step 2 of 2)"),
      format!("  transfer  #7, {REGISTRATION}, inscribed at rltc1qsender"),
    ]
  );
  assert!(
    sent
      .summary
      .last()
      .unwrap()
      .contains(&format!("the index credits {address} with 100 lite")),
    "{:?}",
    sent.summary
  );
  assert_eq!(ni.plan(&sent.id).unwrap(), sent);
  assert!(fake.sent.lock().unwrap().is_empty());
}

// LTC-20 minted several times at once, as UniSat's repeat mint: one commit and one reveal, mint k alone on output k at
// the address the index credits, refused when a mint would get nothing.
#[tokio::test]
async fn ltc20_minted_several_times_at_once() {
  let fake = Arc::new(Fake::default());
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      indexer: Some(INDEXER.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: Arc::new(MemStore::new()),
    http: fake.clone(),
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap();
  ni.unlock_with(wallet()).unwrap();
  let options = Options::default();
  let mints = |tick: &str, amt: &str, times: usize| {
    let (ni, options) = (&ni, &options);
    let (tick, amt) = (tick.to_string(), amt.to_string());
    async move { ni.plan_ltc20_mint_repeat(&tick, &amt, times, options).await }
  };
  let refused = |result: ni_core::Result<Plan>, words: &str| {
    let err = result.expect_err(words).to_string();
    assert!(err.contains(words), "{err}");
  };

  // refused as one mint is, and for none, past the most, or a mint that would get nothing
  refused(mints("lite", "1000", 0).await, "once or more");
  refused(mints("lite", "1000", 1001).await, "At most 1000 mints");
  refused(mints("lite", "1000.01", 5).await, "at most 1000");
  refused(mints("lite", "0.001", 5).await, "decimals");
  refused(mints("gone", "1", 5).await, "all minted");
  refused(mints("none", "1", 5).await, "Nobody has deployed");
  refused(
    mints("tail", "1000", 4).await,
    "tail has 2,500 left to mint (20,997,500 of 21,000,000 minted): 3 mints of 1,000 take it all, so mint it at most \
     3 times",
  );
  assert!(fake.sent.lock().unwrap().is_empty());

  // one is plan_ltc20's mint
  let one = mints("lite", "1000", 1).await.unwrap();
  assert_eq!(one.summary[0], "Mint 1,000 lite (LTC-20)");
  assert!(ni.cancel(&one.id));

  // five: one commit and one reveal, mint k alone on output k at the inscription address, each the same body
  let address = ni.inscription_address().unwrap();
  let body = r#"{"p":"ltc-20","op":"mint","tick":"LITE","amt":"1000"}"#;
  let plan = mints("LITE", "1000", 5).await.unwrap();
  assert_eq!(plan.kind, PlanKind::Inscribe);
  assert_eq!(plan.txs.len(), 2);
  assert_eq!(
    plan.summary[0],
    "Mint 1,000 lite 5 times at once, 5,000 in all (LTC-20)"
  );
  for line in [
    format!(
      "  credits   {address} (your inscription address), once they are in a block and while the supply lasts"
    ),
    "  left      20,995,000 of 21,000,000 to mint, by the index's count now".into(),
    "  batch     one commit and one reveal, as ord batches: each mint on its own output".into(),
    format!("  message   {body} (5 times)"),
  ] {
    assert!(plan.summary.contains(&line), "{:?}", plan.summary);
  }
  assert!(plan.summary.last().unwrap().starts_with("  total"));
  let reveal = plan
    .txs
    .iter()
    .find(|tx| tx.role == TxRole::Reveal)
    .unwrap();
  assert_eq!(reveal.outputs.len(), 5);
  assert!(
    reveal
      .outputs
      .iter()
      .all(|output| output.address == address)
  );
  assert_eq!(plan.inscriptions.len(), 5);
  for (k, inscription) in plan.inscriptions.iter().enumerate() {
    assert_eq!(inscription.id, format!("{}i{k}", reveal.txid));
    assert_eq!(inscription.bytes, body.len());
    assert_eq!(inscription.content_type, ni_core::ltc20::CONTENT_TYPE);
  }
  assert_eq!(plan.fees.postage, 50_000);
  assert!(ni.cancel(&plan.id));

  // the last of a token: the third gets the 500 left, and the index credits 2,500 in all
  let plan = mints("tail", "1000", 3).await.unwrap();
  assert_eq!(
    plan.summary[0],
    "Mint 1,000 tail 3 times at once, 2,500 in all (LTC-20): the last gets the 500 left, all the index will credit"
  );

  // sent: the commit and the reveal, the reveal carrying the three mints
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.txids.len(), 2);
  let sent = fake.sent.lock().unwrap().clone();
  let reveal =
    bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&sent[1]).unwrap();
  assert_eq!(reveal.output.len(), 3);
}

#[tokio::test]
async fn a_fee_past_the_limit_is_never_sent() {
  // Litecoin Core's -maxtxfee: 0.1 LTC a transaction unless raised; here the network's config lowers it to 100 lit
  let fake = Arc::new(Fake::default());
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      fee_rate: Some(2.0),
      max_fee: Some(100),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: Arc::new(MemStore::new()),
    http: fake.clone(),
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap();
  assert_eq!(ni.max_fee(), 100);
  ni.unlock_with(wallet()).unwrap();
  let to = wallet().receive(1).address;
  let plan = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  assert!(plan.txs[0].fee > 100);
  assert!(matches!(ni.check_fees(&plan), Err(Error::FeeTooHigh(_))));
  let refused = ni.confirm(&plan).await;
  assert!(
    matches!(&refused, Err(Error::FeeTooHigh(why)) if why.contains("maxtxfee")),
    "{refused:?}"
  );
  assert_eq!(refused.unwrap_err().code(), "fee-too-high");
  // an agent its allowance would let send is held to it the same way
  ni.set_policy(&Policy {
    allowances: vec![Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: None,
      kinds: None,
    }],
  })
  .unwrap();
  let plan = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  let agent = ni.confirm_as("claude", &plan).await;
  assert!(matches!(&agent, Err(Error::FeeTooHigh(_))), "{agent:?}");
  assert!(fake.sent.lock().unwrap().is_empty());
  // the person raises it for their own spends
  ni.allow_fee(ni_core::tx::MAX_TX_FEE);
  assert_eq!(ni.max_fee(), 10_000_000);
  let plan = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  assert!(ni.check_fees(&plan).is_ok());
  ni.confirm(&plan).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn an_edited_mainnet_allowance_asks_the_user() {
  use ni_core::allowance::{SEALS, Seals};
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = Ni::new(NiOptions {
    network: Network::Mainnet,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: store.clone(),
    http: fake.clone(),
    clock: Arc::new(Frozen(1_793_439_667_123)),
  })
  .unwrap();
  let mainnet =
    Wallet::from_mnemonic_with(PHRASE, Network::Mainnet, &WalletOptions::default()).unwrap();
  let allowance = Allowance {
    agent: "claude".into(),
    network: Network::Mainnet,
    mode: Mode::Allow,
    daily_budget: Some(100_000),
    kinds: None,
  };
  // set while locked: no seal, so it asks
  ni.set_policy(&Policy {
    allowances: vec![allowance.clone()],
  })
  .unwrap();
  ni.unlock_with(mainnet).unwrap();
  assert_eq!(ni.sealed("claude", Network::Mainnet).unwrap(), Some(false));
  // set again with the wallet unlocked: sealed
  ni.set_policy(&Policy::default()).unwrap();
  ni.set_policy(&Policy {
    allowances: vec![allowance.clone()],
  })
  .unwrap();
  assert_eq!(ni.sealed("claude", Network::Mainnet).unwrap(), Some(true));
  let seals: Seals = serde_json::from_slice(&store.read(SEALS).unwrap().unwrap()).unwrap();
  assert_eq!(seals.seals.len(), 1);
  // an agent with a shell raises its budget in the file: the seal no longer holds, and the user is asked
  let mut policy = ni.policy().unwrap();
  policy.allowances[0].daily_budget = Some(100_000_000);
  store
    .write(
      ni_core::allowance::ALLOWANCES,
      serde_json::to_vec(&policy).unwrap().as_slice(),
    )
    .unwrap();
  assert_eq!(ni.sealed("claude", Network::Mainnet).unwrap(), Some(false));
  // a save that doesn't touch it (the desktop's, say) doesn't seal the edit
  ni.set_policy(&ni.policy().unwrap()).unwrap();
  assert_eq!(ni.sealed("claude", Network::Mainnet).unwrap(), Some(false));
}

// spent.json is a plain file: an agent with a shell on the same computer could delete it, or put an older copy back,
// and its daily budget would start over. On mainnet and testnet the OS keychain counts too, sealed with the wallet's
// seal key and counted up with every write: a record that is missing, changed or put back sends the agent's spends to
// the user, never back to a whole day's budget.
#[tokio::test]
async fn an_agents_daily_budget_on_real_money_never_starts_over() {
  use ni_core::{
    allowance::SPENT,
    store::{MemoryKeychain, SecretStore},
  };
  const ACCOUNT: &str = "agents' spending for (memory)";
  let fake = Arc::new(Fake::default());
  *fake.network.lock().unwrap() = Some(Network::Testnet);
  let store = Arc::new(MemStore::new());
  let open = || {
    Ni::new(NiOptions {
      network: Network::Testnet,
      endpoints: Endpoints {
        ord: Some(ORD.into()),
        esplora: Some(ESPLORA.into()),
        fee_rate: Some(1.0),
        ..Endpoints::default()
      },
      rpc_auth: None,
      store: store.clone(),
      http: fake.clone(),
      clock: Arc::new(Frozen(1_793_439_667_123)),
    })
    .unwrap()
  };
  let ni = open();
  let keychain = Arc::new(MemoryKeychain::default());
  ni.keep_tally_in(keychain.clone(), ACCOUNT.into());
  ni.unlock_with(wallet_on(Network::Testnet)).unwrap();
  let to = Wallet::from_mnemonic(PHRASE, Network::Testnet)
    .unwrap()
    .receive(0)
    .address;
  let picked = |outpoint: String| Options {
    coins: Some(vec![outpoint]),
    ..Options::default()
  };
  let (a, b) = (
    format!("{}:0", "aa".repeat(32)),
    format!("{}:1", "bb".repeat(32)),
  );
  // a budget the first spend fits in and the second doesn't, sealed as the user sets it: the record starts then
  ni.set_policy(&Policy {
    allowances: vec![Allowance {
      agent: "claude".into(),
      network: Network::Testnet,
      mode: Mode::Allow,
      daily_budget: Some(30_000),
      kinds: None,
    }],
  })
  .unwrap();
  let started = keychain.get(ACCOUNT).unwrap().expect("started").to_string();
  let one = ni
    .plan_send(&to, Amount::Lit(20_000), &picked(a))
    .await
    .unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &one).await.unwrap(),
    AgentConfirm::Confirmed { .. }
  ));
  let counted = keychain.get(ACCOUNT).unwrap().unwrap().to_string();
  assert_ne!(counted, started);
  assert_eq!(
    ni.spent_today("claude", Network::Testnet).unwrap(),
    one.fees.total
  );

  // spent.json deleted, or lowered: the keychain still counts, so the next spend passes the budget and waits
  let two = ni
    .plan_send(&to, Amount::Lit(20_000), &picked(b.clone()))
    .await
    .unwrap();
  // raised past what a count holds with the plan, it doesn't wrap under the budget either
  let raised = json!({ "2026-10-31": { "claude@testnet": u64::MAX - 10 } }).to_string();
  for lowered in [None, Some("{}"), Some(raised.as_str())] {
    match lowered {
      None => store.remove(SPENT).unwrap(),
      Some(text) => store.write(SPENT, text.as_bytes()).unwrap(),
    }
    let answer = ni.confirm_as("claude", &two).await.unwrap();
    assert!(
      matches!(&answer, AgentConfirm::NeedsApproval { reason } if reason.contains("daily budget")),
      "{answer:?}"
    );
  }
  store.remove(SPENT).unwrap();
  assert_eq!(
    ni.spent_today("claude", Network::Testnet).unwrap(),
    one.fees.total
  );

  // a spend within the budget, while the record is removed, put back older, or written by something else: the user
  let three = ni
    .plan_send(&to, Amount::Lit(5_000), &picked(b))
    .await
    .unwrap();
  assert!(one.fees.total + three.fees.total <= 30_000);
  let mut forged: serde_json::Value = serde_json::from_str(&counted).unwrap();
  forged["spent"] = json!({});
  let tampered = [
    (None, "isn't there"),
    (
      Some(started.clone()),
      "older than the one this wallet last wrote",
    ),
    (
      Some(forged.to_string()),
      "changed by something other than this wallet",
    ),
    (
      Some("not even JSON".into()),
      "changed by something other than this wallet",
    ),
  ];
  for (kept, why) in tampered {
    match &kept {
      None => assert!(keychain.delete(ACCOUNT).unwrap()),
      Some(kept) => keychain.set(ACCOUNT, kept).unwrap(),
    }
    let answer = ni.confirm_as("claude", &three).await.unwrap();
    assert!(
      matches!(&answer, AgentConfirm::NeedsApproval { reason } if reason.contains(why) && reason.contains("agents policy set --agent claude")),
      "{why}: {answer:?}"
    );
    assert!(matches!(
      ni.evaluate("claude", &three).unwrap(),
      ni_core::allowance::Decision::NeedsApproval { .. }
    ));
  }
  // as it was: the spend fits, and is counted
  keychain.set(ACCOUNT, &counted).unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &three).await.unwrap(),
    AgentConfirm::Confirmed { .. }
  ));
  assert_eq!(
    ni.spent_today("claude", Network::Testnet).unwrap(),
    one.fees.total + three.fees.total
  );

  // the user sets the allowance again over a record that doesn't count: a new one, from what spent.json says
  keychain.set(ACCOUNT, &started).unwrap();
  ni.set_policy(&Policy::default()).unwrap();
  ni.set_policy(&Policy {
    allowances: vec![Allowance {
      agent: "claude".into(),
      network: Network::Testnet,
      mode: Mode::Allow,
      daily_budget: Some(30_000),
      kinds: None,
    }],
  })
  .unwrap();
  assert_eq!(
    ni.spent_today("claude", Network::Testnet).unwrap(),
    three.fees.total
  );
  assert_eq!(
    ni.evaluate("claude", &one).unwrap(),
    ni_core::allowance::Decision::Allow
  );

  // a wallet that keeps no record (no OS keychain) lets no agent confirm by itself on real money
  let bare = open();
  bare.unlock_with(wallet_on(Network::Testnet)).unwrap();
  let four = bare
    .plan_send(&to, Amount::Lit(5_000), &Options::default())
    .await
    .unwrap();
  let answer = bare.confirm_as("claude", &four).await.unwrap();
  assert!(
    matches!(&answer, AgentConfirm::NeedsApproval { reason } if reason.contains("has none to count it in")),
    "{answer:?}"
  );
}

// The node takes a claim's commit and refuses its reveal: the commit is out, so the operation stays signed and says
// how to resume, and the follower sends only the reveal from the journal; the commit is never paid again. A lone send
// the node took whose answer was lost on the way counts as sent, not as failed; so does a commit the node took as the
// wallet was closed, before anything was written down but the journal.
#[tokio::test]
async fn a_reveal_refused_after_its_commit_went_out_is_resumed_never_paid_twice() {
  let fake = Arc::new(Fake::default());
  *fake.track.lock().unwrap() = true;
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let txids_sent = || {
    fake
      .sent
      .lock()
      .unwrap()
      .iter()
      .map(|hex| {
        bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(hex)
          .unwrap()
          .compute_txid()
          .to_string()
      })
      .collect::<Vec<_>>()
  };
  let plan = ni
    .plan_name_claim("bob.ltc", &Options::default())
    .await
    .unwrap();
  let (commit, reveal) = (plan.txs[0].txid.clone(), plan.txs[1].txid.clone());
  // the commit is taken, the reveal refused
  *fake.refuse_from.lock().unwrap() = Some(1);
  let refused = ni.confirm(&plan).await;
  assert!(
    matches!(refused, Err(Error::Rejected { .. })),
    "{refused:?}"
  );
  let stopped = ni.operation(&plan.id).unwrap().unwrap();
  assert_eq!(stopped.state, OpState::Signed, "{stopped:?}");
  assert_eq!(stopped.txids, std::slice::from_ref(&commit));
  let error = stopped.error.clone().unwrap();
  assert!(
    error.contains("Its commit went out")
      && error.contains(&format!("activity resume {}", plan.id))
      && !error.contains("Nothing after it was sent"),
    "{error}"
  );
  assert_eq!(
    journal::entry(store.as_ref(), &commit)
      .unwrap()
      .unwrap()
      .state,
    "signed"
  );
  assert_eq!(txids_sent(), std::slice::from_ref(&commit));

  // the follower picks it up: only the reveal goes, from the journal
  *fake.refuse_from.lock().unwrap() = None;
  let followed = ni.advance_all().await.unwrap();
  let resumed = followed.iter().find(|o| o.id == plan.id).unwrap();
  assert_eq!(resumed.state, OpState::Revealed, "{resumed:?}");
  assert_eq!(resumed.txids, [commit.clone(), reveal.clone()]);
  assert_eq!(resumed.error, None);
  assert_eq!(txids_sent(), [commit.clone(), reveal]);
  assert_eq!(
    journal::entry(store.as_ref(), &commit)
      .unwrap()
      .unwrap()
      .state,
    "sent"
  );

  // a lone send the node took, its answer lost: sent
  *fake.lose_answers_from.lock().unwrap() = Some(fake.sent.lock().unwrap().len());
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  let send = ni
    .plan_send(&to, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  let sent = ni.confirm(&send).await;
  assert!(
    matches!(&sent, Ok(operation) if operation.state == OpState::Revealed && operation.txids == [send.id.clone()]),
    "{sent:?}"
  );
  assert_eq!(txids_sent().last(), Some(&send.id));

  // the wallet closed while the node took a commit, before it answered: nothing says it went out but the chain, and
  // the follower asks the chain, so only the reveal goes
  *fake.lose_answers_from.lock().unwrap() = None;
  let plan = ni
    .plan_name_claim("carol.ltc", &Options::default())
    .await
    .unwrap();
  let (commit, reveal) = (plan.txs[0].txid.clone(), plan.txs[1].txid.clone());
  *fake.hang_from.lock().unwrap() = Some(fake.sent.lock().unwrap().len());
  let closed = tokio::time::timeout(std::time::Duration::from_secs(2), ni.confirm(&plan)).await;
  assert!(closed.is_err(), "{closed:?}");
  let cut = ni.operation(&plan.id).unwrap().unwrap();
  assert_eq!((cut.state, cut.txids.len()), (OpState::Signed, 0));
  assert_eq!(txids_sent().last(), Some(&commit));
  *fake.hang_from.lock().unwrap() = None;
  let followed = ni.advance_all().await.unwrap();
  let resumed = followed.iter().find(|o| o.id == plan.id).unwrap();
  assert_eq!(resumed.state, OpState::Revealed, "{resumed:?}");
  assert_eq!(resumed.txids, [commit.clone(), reveal.clone()]);
  let sent = txids_sent();
  assert_eq!(
    (
      sent.iter().filter(|txid| **txid == commit).count(),
      sent.iter().filter(|txid| **txid == reveal).count()
    ),
    (1, 1)
  );
  // a commit the node refused is over, and the follower sends nothing of it later
  let plan = ni
    .plan_name_claim("dave.ltc", &Options::default())
    .await
    .unwrap();
  *fake.refuse_from.lock().unwrap() = Some(fake.sent.lock().unwrap().len());
  *fake.hang_from.lock().unwrap() = None;
  let before = fake.sent.lock().unwrap().len();
  let _ = ni.confirm(&plan).await;
  *fake.refuse_from.lock().unwrap() = None;
  ni.advance_all().await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), before);
}

// An amount, postage or tip past all the litoshis there can ever be (84,000,000 LTC, Litecoin Core's MAX_MONEY), as
// an agent's tool call or the app's form may send one, is refused by name, before any sum of it can overflow.
#[tokio::test]
async fn amounts_past_all_there_can_be_are_refused() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake, store);
  ni.unlock_with(wallet()).unwrap();
  let to = Wallet::from_mnemonic(PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;
  let too_much = |result: ni_core::Result<Plan>| {
    assert!(
      matches!(&result, Err(Error::Invalid(why)) if why.contains("more than there can ever be")),
      "{result:?}"
    );
  };
  for lit in [u64::MAX, u64::MAX - 1_000, 8_400_000_000_000_001] {
    too_much(
      ni.plan_send(&to, Amount::Lit(lit), &Options::default())
        .await,
    );
    let postage = Options {
      postage: Some(lit),
      ..Options::default()
    };
    too_much(ni.plan_name_claim("bob.ltc", &postage).await);
    too_much(
      ni.plan_rune_send("LITECOIN•GOODS", "1", &to, &postage)
        .await,
    );
    ni.set_tip_address(Some(to.clone()));
    let tip = Options {
      tip: Some(lit),
      ..Options::default()
    };
    too_much(ni.plan_name_claim("bob.ltc", &tip).await);
  }
  // all there can be is still an amount, refused for the money it takes, not its size
  let all = ni
    .plan_send(&to, Amount::Lit(8_400_000_000_000_000), &Options::default())
    .await;
  assert!(
    matches!(all, Err(Error::InsufficientFunds { .. })),
    "{all:?}"
  );
}

#[tokio::test]
async fn a_new_sites_credits_and_aliases() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let files = [
    (
      "index.html",
      "<title>First</title><a href=WWW/NeXT/a.html>a</a>",
    ),
    ("WWW/NeXT/a.html", "<p>A</p>"),
  ]
  .into_iter()
  .map(|(path, body)| {
    (
      path.to_string(),
      SiteFile {
        body: body.into(),
        content_type: None,
      },
    )
  })
  .collect::<std::collections::BTreeMap<_, _>>();
  let more = [
    ("creator", "Tim Berners-Lee, CERN"),
    ("created", "1992"),
    (
      "source",
      "https://www.w3.org/History/19921103-hypertext/hypertext/",
    ),
    ("rights", "CERN"),
  ]
  .into_iter()
  .map(|(k, v)| (k.to_string(), v.to_string()))
  .collect::<std::collections::BTreeMap<_, _>>();
  let aliases = [("WWW/next/a.html".to_string(), "WWW/NeXT/a.html".to_string())]
    .into_iter()
    .collect::<std::collections::BTreeMap<_, _>>();
  let plan = ni
    .plan_site_publish(
      &Publish {
        files: files.clone(),
        about: About {
          more: more.clone(),
          ..About::default()
        },
        aliases: aliases.clone(),
        ..Publish::default()
      },
      &Options::default(),
    )
    .await
    .unwrap();
  // the root's metadata: Dublin Core, the extra keys beside title and type, in key order
  assert_eq!(
    plan.inscriptions[0].metadata_bytes,
    ni_core::flows::about_metadata_with(Some("First"), None, Some("site"), &more)
      .unwrap()
      .map(|cbor| cbor.len())
  );
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("root says created, creator, rights, source too")),
    "{:?}",
    plan.summary
  );
  // two files inscribed, three paths in the tree: the alias has the file's ref
  let commit = plan
    .inscriptions
    .iter()
    .find(|i| i.op.as_deref() == Some("commit"))
    .unwrap();
  let tree = &commit.body.as_ref().unwrap()["tree"];
  assert_eq!(tree.as_object().unwrap().len(), 3);
  assert_eq!(tree["WWW/next/a.html"], tree["WWW/NeXT/a.html"]);
  assert_eq!(
    plan
      .inscriptions
      .iter()
      .filter(|i| i.path.is_some())
      .count(),
    2
  );
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("aliases   1 path"))
  );
  // refused: an unknown key, an alias that is a file, names nothing, or names an alias
  let refused = |about: About, aliases: &[(&str, &str)]| {
    let ni = &ni;
    let files = files.clone();
    let aliases = aliases
      .iter()
      .map(|(a, p)| (a.to_string(), p.to_string()))
      .collect();
    async move {
      ni.plan_site_publish(
        &Publish {
          files,
          about,
          aliases,
          ..Publish::default()
        },
        &Options::default(),
      )
      .await
      .unwrap_err()
      .to_string()
    }
  };
  let odd = About {
    more: [("colour".to_string(), "blue".to_string())].into(),
    ..About::default()
  };
  assert!(refused(odd, &[]).await.contains("colour"));
  assert!(
    refused(About::default(), &[("index.html", "WWW/NeXT/a.html")])
      .await
      .contains("is a file of the site")
  );
  assert!(
    refused(About::default(), &[("b.html", "missing.html")])
      .await
      .contains("isn't a file")
  );
  assert!(
    refused(
      About::default(),
      &[("b.html", "c.html"), ("c.html", "index.html")]
    )
    .await
    .contains("alias itself")
  );
  assert!(fake.sent.lock().unwrap().is_empty());
}

/// A site too big for one reveal goes as ord's practice is for a set that big: its files first, in reveals of their own,
/// each a standard transaction; the root and the commit last, naming every file by its id. Its steps go out as a node
/// takes them (one big reveal a block), and a publish stopped part way goes on from the journal, sending nothing twice.
#[tokio::test]
async fn a_site_too_big_for_one_reveal() {
  let fake = Arc::new(Fake::default());
  *fake.track.lock().unwrap() = true;
  let store = Arc::new(MemStore::new());
  let ni = ni(fake.clone(), store.clone());
  ni.unlock_with(wallet()).unwrap();
  let dir = std::env::temp_dir().join(format!("ni-engine-split-{}", std::process::id()));
  let _ = std::fs::remove_dir_all(&dir);
  std::fs::create_dir_all(&dir).unwrap();
  // 450 KB in three pages, and a home page
  for (path, letter) in [("a.html", "a"), ("b.html", "b"), ("c.html", "c")] {
    std::fs::write(dir.join(path), letter.repeat(150_000)).unwrap();
  }
  std::fs::write(dir.join("index.html"), "<title>Big</title>").unwrap();
  let aliases = [("same.html".to_string(), "b.html".to_string())].into();
  let request = Publish {
    aliases,
    ..Publish::default()
  };
  let plan = ni
    .plan_site_publish_dir(&dir, request.clone(), &Options::default())
    .await
    .unwrap();
  let said = |words: &str| plan.summary.iter().any(|line| line.contains(words));
  assert!(said("  batches   "), "{:?}", plan.summary);
  assert!(
    said("in 2 reveals of their own (3, 1 files"),
    "{:?}",
    plan.summary
  );
  assert!(said(
    "  sends     8 transactions in order, over about 2 blocks"
  ));
  assert_eq!(plan.blocks, 2);
  // two reveals of files, then the root and the version: each a standard transaction
  assert_eq!(plan.txs.len(), 8);
  for tx in plan.txs.iter().filter(|tx| tx.role == TxRole::Reveal) {
    assert!(tx.vsize * 4 <= 400_000, "{}", tx.vsize);
  }
  let paths = plan
    .inscriptions
    .iter()
    .map(|i| i.path.as_deref())
    .collect::<Vec<_>>();
  assert_eq!(
    paths,
    [
      Some("a.html"),
      Some("b.html"),
      Some("index.html"),
      Some("c.html"),
      None,
      None
    ]
  );
  // the commit, alone in its reveal, names every file by its full id, the alias too
  let commit = &plan.inscriptions[5];
  assert_eq!(commit.op.as_deref(), Some("commit"));
  let tree = commit.body.as_ref().unwrap()["tree"]
    .as_object()
    .unwrap()
    .clone();
  assert_eq!(tree.len(), 5);
  for file in plan.inscriptions.iter().filter(|i| i.path.is_some()) {
    assert_eq!(tree[file.path.as_deref().unwrap()], file.id.as_str());
  }
  assert_eq!(tree["same.html"], tree["b.html"]);
  assert_eq!(
    commit.parent.as_deref(),
    Some(plan.inscriptions[4].id.as_str())
  );

  // the fee limit holds for the transactions together as well as for each
  let most = plan.txs.iter().map(|tx| tx.fee).max().unwrap();
  ni.allow_fee(most);
  let err = ni.check_fees(&plan).unwrap_err();
  assert_eq!(err.code(), "fee-too-high");
  assert!(
    err.to_string().contains("8 transactions of this plan pay"),
    "{err}"
  );
  ni.allow_fee(10_000_000);

  // sent as a node takes them: the first reveal of files fills the chain of unconfirmed transactions
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.state, OpState::Signed);
  assert_eq!(
    operation.txids,
    [plan.txs[0].txid.clone(), plan.txs[1].txid.clone()]
  );
  assert!(!dir.join(".ni.json").exists());
  // nothing more before a block, and the same site isn't published again meanwhile
  assert_eq!(ni.advance(&plan.id).await.unwrap().txids.len(), 2);
  let again = ni
    .plan_site_publish_dir(&dir, request.clone(), &Options::default())
    .await
    .unwrap_err()
    .to_string();
  assert!(again.contains("went out part way"), "{again}");
  assert!(
    again.contains(&format!("activity resume {}", plan.id)),
    "{again}"
  );

  // a block, then the second reveal of files goes, and the connection is lost after it
  *fake.mined.lock().unwrap() = 2;
  *fake.refuse_from.lock().unwrap() = Some(4);
  assert!(ni.advance(&plan.id).await.is_err());
  let stopped = ni.operation(&plan.id).unwrap().unwrap();
  assert_eq!(stopped.state, OpState::Signed);
  assert_eq!(stopped.txids.len(), 4);
  assert!(!dir.join(".ni.json").exists());

  // resumed: the root and the version, and nothing that went out goes again
  *fake.refuse_from.lock().unwrap() = None;
  let done = ni.advance(&plan.id).await.unwrap();
  assert_eq!(done.state, OpState::Revealed);
  assert_eq!(done.error, None);
  let sent = fake
    .sent
    .lock()
    .unwrap()
    .iter()
    .map(|hex| {
      bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(hex)
        .unwrap()
        .compute_txid()
        .to_string()
    })
    .collect::<Vec<_>>();
  assert_eq!(
    sent,
    plan
      .txs
      .iter()
      .map(|tx| tx.txid.clone())
      .collect::<Vec<_>>()
  );
  assert_eq!(done.txids, sent);
  // A second client recorded every step as sent while the operation itself
  // stopped at step two. A positive mempool result alone cannot clear it.
  let mut interrupted = journal::load_operation(store.as_ref(), &plan.id)
    .unwrap()
    .unwrap();
  interrupted.operation.state = OpState::Stuck;
  interrupted.operation.error = Some("Missing inputs".into());
  interrupted.operation.txids.truncate(4);
  journal::save_operation(store.as_ref(), &interrupted).unwrap();
  *fake.mined.lock().unwrap() = 7;
  assert_eq!(ni.advance(&plan.id).await.unwrap().state, OpState::Stuck);
  *fake.mined.lock().unwrap() = 8;
  let reconciled = ni.advance(&plan.id).await.unwrap();
  assert!(matches!(
    reconciled.state,
    OpState::Confirmed | OpState::Final
  ));
  assert_eq!(reconciled.txids, sent);
  assert!(reconciled.error.is_none());
  assert_eq!(fake.sent.lock().unwrap().len(), 8);
  // the folder remembers the version once it is out
  let state = ni_core::site::read_state(&dir).unwrap();
  assert_eq!(
    state.root.as_deref(),
    Some(plan.inscriptions[4].id.as_str())
  );
  assert_eq!(state.commit.as_deref(), Some(commit.id.as_str()));
  assert_eq!(state.files.unwrap().len(), 5);
  std::fs::remove_dir_all(&dir).unwrap();
}
