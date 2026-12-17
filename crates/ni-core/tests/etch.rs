// Etching a rune without a network: a fake ord and esplora with a chain that moves on when the test says, so the
// plan's shape, its fees, the reveal held in the journal until the commit is five blocks deep, and what `wallet
// recover` does with a maturing commit (nothing) and one whose rune someone else etched first (sweeps it) can be
// tested anywhere; so can giving one up while it matures (ord's pending etchings) and etching with a parent, held for
// the reveal until it goes. The playground run (MAINNET.md's runes steps) does the same against real servers.

use {
  async_trait::async_trait,
  bitcoin::{Transaction, consensus::encode::deserialize_hex},
  ni_core::{
    Endpoints, Network,
    envelope::parse_reveal,
    etch::{self, EtchRequest, EtchTerms},
    http::{Http, Method, Request, Response},
    journal,
    keys::Wallet,
    ni::{FINAL_DEPTH, Ni, NiOptions, Options},
    plan::{OpState, OutputKind, PlanKind, TxRole},
    store::{Clock, MemStore},
  },
  serde_json::json,
  std::{
    collections::HashMap,
    sync::{Arc, Mutex},
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORD: &str = "http://ord.test";
const ESPLORA: &str = "http://esplora.test/api";
const RUNE: &str = "NOSHI•ETCHING•TEST•RUNE";

/// An inscription this wallet holds, alone on its output: the parent of an etching.
fn parent() -> String {
  format!("{}i0", "bb".repeat(32))
}

fn parent_coin() -> String {
  format!("{}:0", "bb".repeat(32))
}

fn wallet() -> Wallet {
  Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap()
}

/// A chain: its tip, the transactions sent (each in the mempool, or mined at a height), and the runes ord has etched
/// (by their name without spacers: their id and the transaction that etched them).
#[derive(Default)]
struct Fake {
  tip: Mutex<u32>,
  sent: Mutex<Vec<Transaction>>,
  mined: Mutex<HashMap<String, Option<u32>>>,
  etched: Mutex<HashMap<String, (String, String)>>,
  /// the parent's coin spent some other way, by ord's word
  parent_moved: Mutex<bool>,
  /// offer a second cardinal coin so two concurrent plans can spend disjoint funding coins
  extra_coin: Mutex<bool>,
}

impl Fake {
  fn new(tip: u32) -> Arc<Self> {
    let fake = Self::default();
    *fake.tip.lock().unwrap() = tip;
    Arc::new(fake)
  }

  /// Mines every transaction in the mempool in the next block, then `empty` blocks more.
  fn mine(&self, empty: u32) {
    let mut tip = self.tip.lock().unwrap();
    *tip += 1;
    for height in self.mined.lock().unwrap().values_mut() {
      if height.is_none() {
        *height = Some(*tip);
      }
    }
    *tip += empty;
  }

  /// Whether a mined transaction of ours spends an output.
  fn spent(&self, outpoint: &str) -> bool {
    let mined = self.mined.lock().unwrap();
    self.sent.lock().unwrap().iter().any(|tx| {
      mined
        .get(&tx.compute_txid().to_string())
        .is_some_and(Option::is_some)
        && tx
          .input
          .iter()
          .any(|i| i.previous_output.to_string() == outpoint)
    })
  }
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    let w = wallet();
    let receive = w.receive(0).address;
    let coin = format!("{}:0", "aa".repeat(32));
    let ok = |body: serde_json::Value| Response {
      status: 200,
      headers: vec![("content-type".into(), "application/json".into())],
      body: serde_json::to_vec(&body).unwrap(),
    };
    let text = |body: String| Response {
      status: 200,
      headers: vec![("content-type".into(), "text/plain".into())],
      body: body.into_bytes(),
    };
    let not_found = Response {
      status: 404,
      headers: vec![],
      body: b"not found".to_vec(),
    };
    let output = |outpoint: &str, value: u64| {
      json!({ "address": receive, "confirmations": 3, "indexed": true, "inscriptions": [], "outpoint": outpoint,
        "runes": {}, "spent": self.spent(outpoint), "transaction": outpoint.split(':').next(), "value": value })
    };
    let url = request.url.as_str();
    Ok(if url == format!("{ESPLORA}/blocks/tip/height") {
      text(self.tip.lock().unwrap().to_string())
    } else if url == format!("{ESPLORA}/tx") && request.method == Method::Post {
      let tx =
        deserialize_hex::<Transaction>(&String::from_utf8(request.body.unwrap()).unwrap()).unwrap();
      let txid = tx.compute_txid().to_string();
      self
        .mined
        .lock()
        .unwrap()
        .entry(txid.clone())
        .or_insert(None);
      self.sent.lock().unwrap().push(tx);
      text(txid)
    } else if let Some(txid) = url
      .strip_prefix(&format!("{ESPLORA}/tx/"))
      .map(|rest| rest.strip_suffix("/status").unwrap_or(rest))
    {
      match self.mined.lock().unwrap().get(txid) {
        Some(_) if !url.ends_with("/status") => {
          ok(json!({"txid":txid,"status":{"confirmed":false}}))
        }
        Some(height) => ok(json!({ "confirmed": height.is_some(), "block_height": height })),
        None => not_found,
      }
    } else if let Some(rune) = url.strip_prefix(&format!("{ORD}/rune/")) {
      let rune = rune.replace("%E2%80%A2", "").replace('•', "");
      match self.etched.lock().unwrap().get(&rune) {
        Some((id, etching)) => ok(json!({ "id": id, "mintable": true, "parent": null,
          "entry": { "spaced_rune": RUNE, "divisibility": 2, "etching": etching, "symbol": "⧉" } })),
        None => not_found,
      }
    } else if url == format!("{ORD}/outputs/{receive}?type=cardinal") {
      let mut list = vec![output(&coin, 1_000_000)];
      if *self.extra_coin.lock().unwrap() {
        list.push(output(&format!("{}:0", "cc".repeat(32)), 1_000_000));
      }
      ok(json!(list))
    } else if url.starts_with(&format!("{ORD}/outputs/")) {
      ok(json!([]))
    } else if url == format!("{ORD}/inscription/{}", parent()) {
      ok(
        json!({ "id": parent(), "address": receive, "satpoint": format!("{}:0", parent_coin()),
        "value": 10_000, "height": 900, "number": 7, "content_type": "text/plain" }),
      )
    } else if let Some(outpoint) = url.strip_prefix(&format!("{ORD}/output/")) {
      let outpoint = outpoint.replace("%3A", ":");
      if outpoint == parent_coin() {
        let mut held = output(&outpoint, 10_000);
        held["inscriptions"] = json!([parent()]);
        held["spent"] = json!(*self.parent_moved.lock().unwrap() || self.spent(&outpoint));
        ok(held)
      } else {
        ok(output(&outpoint, 1))
      }
    } else {
      not_found
    })
  }
}

struct Frozen;

#[async_trait]
impl Clock for Frozen {
  fn now_ms(&self) -> u64 {
    1_793_439_667_123
  }

  async fn sleep(&self, _: u64) {}
}

fn ni(fake: Arc<Fake>) -> Ni {
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: Some(ESPLORA.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: Arc::new(MemStore::new()),
    http: fake,
    clock: Arc::new(Frozen),
  })
  .unwrap();
  ni.unlock_with(wallet()).unwrap();
  ni
}

fn request() -> EtchRequest {
  EtchRequest {
    rune: RUNE.into(),
    symbol: Some('⧉'),
    divisibility: 2,
    premine: Some("100".into()),
    terms: Some(EtchTerms {
      amount: "10".into(),
      cap: 1_000,
      ..EtchTerms::default()
    }),
    turbo: true,
    file: None,
    parents: Vec::new(),
  }
}

#[tokio::test]
async fn an_etching_from_plan_to_final() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let options = Options::default();

  // the plan: a commit, and a reveal with the inscription, the premine and the runestone
  let plan = ni.plan_rune_etch(&request(), &options).await.unwrap();
  assert_eq!(plan.kind, PlanKind::RuneEtch);
  assert_eq!(plan.blocks, 6);
  assert_eq!(
    plan.txs.iter().map(|tx| tx.role).collect::<Vec<_>>(),
    [TxRole::Commit, TxRole::Reveal]
  );
  assert_eq!(
    plan.txs[1]
      .outputs
      .iter()
      .map(|o| (o.kind, o.value))
      .collect::<Vec<_>>(),
    [
      (OutputKind::Postage, 10_000),
      (OutputKind::Postage, 10_000),
      (OutputKind::Runestone, 0)
    ]
  );
  assert_eq!(plan.inscriptions.len(), 1);
  assert_eq!(
    plan.fees.network,
    plan.txs.iter().map(|tx| tx.fee).sum::<u64>()
  );
  assert_eq!(plan.fees.postage, 20_000);
  assert_eq!(plan.fees.total, plan.fees.network + plan.fees.postage);
  // at 1 lit/vB, each transaction's fee is its size
  for tx in &plan.txs {
    assert_eq!(tx.fee, tx.vsize as u64);
  }
  let summary = plan.summary.join("\n");
  for line in [
    "Etch the rune NOSHI•ETCHING•TEST•RUNE",
    "  premine   100 ⧉ to ",
    "  mints     1000 mints of 10 ⧉ each, open to anyone once it is etched, with no end",
    "  supply    10100 ⧉ at most",
    "about 6 blocks (~15 minutes) in all",
    "  total     ",
  ] {
    assert!(summary.contains(line), "{line}\n{summary}");
  }

  // confirmed: the commit goes out alone, the reveal waits in the journal
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.state, OpState::Committed);
  assert_eq!(operation.txids, [plan.txs[0].txid.clone()]);
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  let entry = journal::entry(ni.store(), &plan.txs[0].txid)
    .unwrap()
    .unwrap();
  assert_eq!(
    (entry.kind.as_str(), entry.state.as_str()),
    ("etch", journal::COMMITTED)
  );
  assert_eq!(entry.extra["rune"], RUNE);
  assert!(etch::is_maturing(&entry));
  let reveal = deserialize_hex::<Transaction>(entry.hex.reveal.as_deref().unwrap()).unwrap();
  // the reveal: its commit input locked for five blocks, the commitment in its envelope, the runestone ord reads
  assert_eq!(reveal.input[0].sequence, bitcoin::Sequence(5));
  let commitment = etch::spaced_rune(RUNE).unwrap().rune.commitment();
  assert_eq!(
    parse_reveal(&reveal)[0].rune.as_deref(),
    Some(&commitment[..])
  );
  assert_eq!(etch::etched_by(&reveal).unwrap().to_string(), RUNE);

  // a second etching of the same rune is refused while this one matures
  let again = ni.plan_rune_etch(&request(), &options).await.unwrap_err();
  assert!(
    again
      .to_string()
      .contains("etching NOSHI•ETCHING•TEST•RUNE already"),
    "{again}"
  );
  // nothing to recover: a maturing commit is left alone, and its reveal isn't sent by a rebroadcast
  let recover = ni.plan_recover(&options).await.unwrap_err();
  assert!(
    recover.to_string().contains("Nothing to recover"),
    "{recover}"
  );
  assert!(ni.rebroadcast().await.unwrap().is_empty());

  // in the mempool, then four blocks deep: not yet
  assert_eq!(
    ni.advance(&plan.id).await.unwrap().state,
    OpState::Committed
  );
  fake.mine(3);
  assert_eq!(
    ni.advance(&plan.id).await.unwrap().state,
    OpState::Committed
  );
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  // five deep: the reveal goes out, to land with the commit's sixth confirmation
  fake.mine(0);
  let operation = ni.advance(&plan.id).await.unwrap();
  assert_eq!(operation.state, OpState::Revealed);
  assert_eq!(
    operation.txids,
    [plan.txs[0].txid.clone(), plan.txs[1].txid.clone()]
  );
  assert_eq!(
    fake.sent.lock().unwrap()[1].compute_txid().to_string(),
    plan.txs[1].txid
  );
  // its reveal out, there is nothing left to give up
  let late = ni.plan_abandon_etch(&plan.id, &options).await.unwrap_err();
  assert!(late.to_string().contains("went out already"), "{late}");
  // ord etches it from that reveal: the rune is now ours, and advance doesn't call it someone else's
  fake.etched.lock().unwrap().insert(
    RUNE.replace('•', ""),
    ("1006:1".into(), plan.txs[1].txid.clone()),
  );
  fake.mine(0);
  assert_eq!(
    ni.advance(&plan.id).await.unwrap().state,
    OpState::Confirmed
  );
  fake.mine(FINAL_DEPTH);
  assert_eq!(ni.advance(&plan.id).await.unwrap().state, OpState::Final);
  // and now etched, it is refused by ord's word
  let taken = ni.plan_rune_etch(&request(), &options).await.unwrap_err();
  assert!(taken.to_string().contains("is etched already"), "{taken}");
}

#[tokio::test]
async fn an_etching_someone_else_beat() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let options = Options::default();
  let plan = ni.plan_rune_etch(&request(), &options).await.unwrap();
  ni.confirm(&plan).await.unwrap();
  fake.mine(4);
  // etched by another transaction while ours matured: the reveal can't count, so it isn't sent
  fake
    .etched
    .lock()
    .unwrap()
    .insert(RUNE.replace('•', ""), ("1003:7".into(), "ff".repeat(32)));
  let operation = ni.advance(&plan.id).await.unwrap();
  assert_eq!(operation.state, OpState::Stuck);
  assert!(
    operation
      .error
      .as_deref()
      .unwrap()
      .contains("was etched by someone else first"),
    "{operation:?}"
  );
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  // and recover sweeps its commit back
  let recover = ni.plan_recover(&options).await.unwrap();
  assert_eq!(recover.kind, PlanKind::Recover);
  assert_eq!(
    recover.txs[0].inputs[0].outpoint,
    format!("{}:0", plan.txs[0].txid)
  );
}

#[tokio::test]
async fn ords_checks_before_anything_is_paid() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let refused = |error: ni_core::Error, why: &str| {
    assert!(error.to_string().contains(why), "{error}");
  };
  let mut short = request();
  short.rune = "NOSHI".into();
  refused(
    ni.plan_rune_etch(&short, &Options::default())
      .await
      .unwrap_err(),
    "is too short for block 1006",
  );
  let mut early = request();
  early.terms.as_mut().unwrap().height = (Some(1_006), None);
  refused(
    ni.plan_rune_etch(&early, &Options::default())
      .await
      .unwrap_err(),
    "start height must be after block 1006",
  );
  assert!(fake.sent.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_etching_given_up_while_it_matures() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let options = Options::default();
  let plan = ni.plan_rune_etch(&request(), &options).await.unwrap();
  ni.confirm(&plan).await.unwrap();
  fake.mine(2);
  // waiting, as ord's `wallet pending` lists it: three blocks deep, its reveal going at the commit's fifth block
  let etchings = ni.etchings().await.unwrap();
  assert_eq!(etchings.len(), 1);
  let waiting = &etchings[0];
  assert_eq!(
    (waiting.id.as_str(), waiting.rune.as_str()),
    (plan.id.as_str(), RUNE)
  );
  assert!(waiting.waiting);
  assert_eq!((waiting.depth, waiting.mature_at), (Some(3), Some(1_005)));
  assert_eq!(waiting.premine, "100");
  let mint = waiting.mint.as_ref().unwrap();
  assert_eq!((mint.amount.as_str(), mint.cap), ("10", 1_000));
  assert_eq!(mint.window(), "once it is etched, with no end");
  assert_eq!(waiting.content_type, "text/plain;charset=utf-8");

  // given up by its rune: its commit swept back by the recovery leaf, so the held reveal can never go
  let give_up = ni.plan_abandon_etch(RUNE, &options).await.unwrap();
  assert_eq!(give_up.kind, PlanKind::Recover);
  assert_eq!(
    give_up.txs[0].inputs[0].outpoint,
    format!("{}:0", plan.txs[0].txid)
  );
  let summary = give_up.summary.join("\n");
  for line in [
    "Give up the etching of NOSHI•ETCHING•TEST•RUNE",
    "3 of 5 blocks deep",
    "never goes on the chain",
    "it can't be resumed",
  ] {
    assert!(summary.contains(line), "{line}\n{summary}");
  }
  // by its id, the same
  assert_eq!(
    ni.plan_abandon_etch(&plan.id, &options).await.unwrap().txs[0].inputs,
    give_up.txs[0].inputs
  );
  ni.confirm(&give_up).await.unwrap();
  let sent = fake.sent.lock().unwrap().clone();
  assert_eq!(sent.len(), 2);
  assert_eq!(sent[1].compute_txid().to_string(), give_up.txs[0].txid);
  // the etching is over, and says why; nothing moves it on, and its reveal never goes
  let operation = ni.operation(&plan.id).unwrap().unwrap();
  assert_eq!(operation.state, OpState::Failed);
  assert!(
    operation.error.as_deref().unwrap().starts_with("Given up"),
    "{operation:?}"
  );
  fake.mine(4);
  assert_eq!(ni.advance(&plan.id).await.unwrap().state, OpState::Failed);
  assert_eq!(fake.sent.lock().unwrap().len(), 2);
  let entry = journal::entry(ni.store(), &plan.txs[0].txid)
    .unwrap()
    .unwrap();
  assert_eq!(entry.state, journal::RECOVERED);
  assert!(!ni.etchings().await.unwrap()[0].waiting);
  // given up already; and its name is free to etch again
  let again = ni.plan_abandon_etch(RUNE, &options).await.unwrap_err();
  assert!(again.to_string().contains("given up already"), "{again}");
  ni.plan_rune_etch(&request(), &options).await.unwrap();
  let unknown = ni
    .plan_abandon_etch("NOSHI•NOT•ETCHED•HERE", &options)
    .await
    .unwrap_err();
  assert!(unknown.to_string().contains("No etching"), "{unknown}");
}

// Given up once it is deep enough, but its reveal goes first (the follower's next advance): the sweep is refused at
// the confirm, and nothing more goes out; the reveal etched the rune, and the commit was paid once.
#[tokio::test]
async fn an_etching_whose_reveal_goes_before_its_giving_up_is_never_given_up() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let options = Options::default();
  let plan = ni.plan_rune_etch(&request(), &options).await.unwrap();
  ni.confirm(&plan).await.unwrap();
  fake.mine(4);
  let give_up = ni.plan_abandon_etch(RUNE, &options).await.unwrap();
  assert!(
    give_up.summary.join("\n").contains("deep enough"),
    "{:?}",
    give_up.summary
  );
  assert_eq!(ni.advance(&plan.id).await.unwrap().state, OpState::Revealed);
  assert_eq!(fake.sent.lock().unwrap().len(), 2);
  let late = ni.confirm(&give_up).await;
  assert!(late.is_err(), "{late:?}");
  assert_eq!(fake.sent.lock().unwrap().len(), 2);
  assert_eq!(
    ni.operation(&plan.id).unwrap().unwrap().state,
    OpState::Revealed
  );
  assert_eq!(
    journal::entry(ni.store(), &plan.txs[0].txid)
      .unwrap()
      .unwrap()
      .state,
    journal::SENT
  );
}

#[tokio::test]
async fn an_etching_with_a_parent_holds_it_until_the_reveal() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let options = Options::default();
  let mut child = request();
  child.parents = vec![parent()];
  let plan = ni.plan_rune_etch(&child, &options).await.unwrap();
  // the parent spent first and back first, then the inscription, the premine and the runestone, which points past
  // the parent's output at the premine's, as ord's does
  let reveal = &plan.txs[1];
  assert_eq!(reveal.inputs[0].outpoint, parent_coin());
  assert_eq!(
    reveal
      .outputs
      .iter()
      .map(|o| (o.kind, o.value))
      .collect::<Vec<_>>(),
    [
      (OutputKind::Postage, 10_000),
      (OutputKind::Postage, 10_000),
      (OutputKind::Postage, 10_000),
      (OutputKind::Runestone, 0)
    ]
  );
  assert_eq!(
    plan.inscriptions[0].parent.as_deref(),
    Some(parent().as_str())
  );
  assert!(
    plan
      .summary
      .join("\n")
      .contains(&format!("  parent    {}", parent())),
    "{:?}",
    plan.summary
  );
  ni.confirm(&plan).await.unwrap();
  let entry = journal::entry(ni.store(), &plan.txs[0].txid)
    .unwrap()
    .unwrap();
  let held = deserialize_hex::<Transaction>(entry.hex.reveal.as_deref().unwrap()).unwrap();
  // only the commit input waits five blocks; the envelope names the parent
  assert_eq!(held.input[0].previous_output.to_string(), parent_coin());
  assert_ne!(held.input[0].sequence, bitcoin::Sequence(5));
  assert_eq!(held.input[1].sequence, bitcoin::Sequence(5));
  assert_eq!(parse_reveal(&held)[0].parents, [parent()]);
  let Some(ordinals::Artifact::Runestone(stone)) = ordinals::Runestone::decipher(&held) else {
    panic!("a runestone")
  };
  assert_eq!(stone.pointer, Some(2));
  assert_eq!(etch::parent_coins(&entry), [parent_coin()]);
  assert_eq!(ni.etchings().await.unwrap()[0].parents, [parent()]);

  // while the commit matures, the parent stays where it is: no other plan may spend it
  let moved = ni
    .plan_inscribe(
      &ni_core::plans::Inscribe {
        files: vec![ni_core::plans::InscribeFile {
          name: Some("note.txt".into()),
          body: b"hi".to_vec(),
          ..Default::default()
        }],
        parents: vec![parent()],
        ..Default::default()
      },
      &options,
    )
    .await
    .unwrap_err();
  assert!(
    moved.to_string().contains("is a parent of the etching of"),
    "{moved}"
  );
  let mut other = request();
  other.rune = "NOSHI•ANOTHER•TEST•RUNE".into();
  other.parents = vec![parent()];
  let twice = ni.plan_rune_etch(&other, &options).await.unwrap_err();
  assert!(twice.to_string().contains("abandon"), "{twice}");

  // moved all the same (the same keys elsewhere): the reveal can never go, so the etching is stuck, and given up
  fake.mine(1);
  *fake.parent_moved.lock().unwrap() = true;
  let operation = ni.advance(&plan.id).await.unwrap();
  assert_eq!(operation.state, OpState::Stuck);
  assert!(
    operation
      .error
      .as_deref()
      .unwrap()
      .contains("A parent of its inscription moved"),
    "{operation:?}"
  );
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  let give_up = ni.plan_abandon_etch(&plan.id, &options).await.unwrap();
  ni.confirm(&give_up).await.unwrap();
  let operation = ni.operation(&plan.id).unwrap().unwrap();
  assert_eq!(operation.state, OpState::Failed);
  assert!(
    operation
      .error
      .as_deref()
      .unwrap()
      .contains("Its commit came back to the wallet by"),
    "{operation:?}"
  );
  // and the parent is free again for other plans
  *fake.parent_moved.lock().unwrap() = false;
  ni.plan_rune_etch(&other, &options).await.unwrap();
}

#[tokio::test]
async fn a_name_claim_in_flight_cannot_be_planned_or_confirmed_twice() {
  let fake = Fake::new(1_000);
  let ni = ni(fake.clone());
  let options = Options::default();
  let first = ni.plan_name_claim("alpha.ltc", &options).await.unwrap();
  // a second plan made before the first confirms can't confirm once the first is in flight
  let concurrent = ni.plan_name_claim("alpha.ltc", &options).await.unwrap();
  ni.confirm(&first).await.unwrap();
  let blocked_plan = ni.plan_name_claim("alpha.ltc", &options).await.unwrap_err();
  assert!(
    blocked_plan
      .to_string()
      .contains("already claiming alpha.ltc"),
    "{blocked_plan}"
  );
  let blocked_confirm = ni.confirm(&concurrent).await.unwrap_err();
  assert!(
    blocked_confirm
      .to_string()
      .contains("already claiming alpha.ltc"),
    "{blocked_confirm}"
  );
}

#[tokio::test]
async fn a_planned_inscribe_is_refused_at_confirm_if_its_parent_is_held_by_an_etching_in_between() {
  let fake = Fake::new(1_000);
  *fake.extra_coin.lock().unwrap() = true;
  let ni = ni(fake.clone());
  let coin_a = Options {
    coins: Some(vec![format!("{}:0", "aa".repeat(32))]),
    ..Options::default()
  };
  let coin_c = Options {
    coins: Some(vec![format!("{}:0", "cc".repeat(32))]),
    ..Options::default()
  };
  let inscribe = ni
    .plan_inscribe(
      &ni_core::plans::Inscribe {
        files: vec![ni_core::plans::InscribeFile {
          name: Some("note.txt".into()),
          body: b"hi".to_vec(),
          ..Default::default()
        }],
        parents: vec![parent()],
        ..Default::default()
      },
      &coin_a,
    )
    .await
    .unwrap();
  let mut child = request();
  child.parents = vec![parent()];
  let etch = ni.plan_rune_etch(&child, &coin_c).await.unwrap();
  ni.confirm(&etch).await.unwrap();
  let err = ni.confirm(&inscribe).await.unwrap_err();
  assert!(
    err.to_string().contains("is a parent of the etching of"),
    "{err}"
  );
}
