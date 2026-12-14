// What the wallet does beside names and sites, against a fake mirror: sending any inscription it holds (and what it
// refuses to send), splitting a coin of money, signing a message, the address book, and accounts. The transactions themselves
// are tested where they are built (send.rs, message.rs); here, that the wallet hands them the right outputs, refuses
// what it should before anything is signed, and holds every one to the fee caps and the agents' allowances.

use {
  async_trait::async_trait,
  ni_core::{
    Endpoints, Error, Network,
    accounts::{self, home_store},
    address::script_for,
    allowance::{Allowance, Decision, Mode, Policy},
    contacts::ContactUpdate,
    http::{Http, Request, Response},
    keys::{Wallet, WalletOptions},
    keystore::{self, create_keystore},
    message::verify_message,
    ni::{AgentConfirm, Ni, NiOptions, Options},
    plan::{InputKind, OutputKind, PlanKind},
    plans::{InscriptionSend, MessageSign},
    send::{Amount, Split},
    store::{Clock, MemStore, Store},
  },
  serde_json::{Value, json},
  std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORD: &str = "http://ord.test";
const NET: Network = Network::Regtest;

/// alone on its output, at the inscription address
const ART: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccci0";
/// two on one output
const PAIR: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbi0";
const PAIRED: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbi1";
/// on an output that holds runes too
const RUNED: &str = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffi0";
/// in a sale box of the wallet's, after a purchase that died
const BOXED: &str = "1111111111111111111111111111111111111111111111111111111111111111i0";
/// somebody else's
const THEIRS: &str = "2222222222222222222222222222222222222222222222222222222222222222i0";
/// on an output of 0.02 LTC, far more than postage
const BIG: &str = "9999999999999999999999999999999999999999999999999999999999999999i0";

fn wallet(account: u32) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    NET,
    &WalletOptions {
      account,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

fn outpoint(byte: &str, vout: u32) -> String {
  format!("{}:{vout}", byte.repeat(32))
}

/// Where a sale box of the wallet's is (any address that isn't the wallet's own does, for the wallet).
fn sale_box() -> String {
  wallet(7).receive(0).address
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

fn output(outpoint: &str, value: u64, address: &str, inscriptions: &[&str], runes: Value) -> Value {
  let script = script_for(address, NET).unwrap().to_hex_string();
  json!({ "address": address, "confirmations": 3, "indexed": true, "inscriptions": inscriptions,
    "outpoint": outpoint, "runes": runes, "spent": false, "script_pubkey": script,
    "transaction": outpoint.split(':').next(), "value": value })
}

/// The wallet's money at receive(0) (5,000, 100,000 and 300,000 litoshis), a coin of runes alone that is larger than
/// any of them, and the inscriptions above.
fn outputs() -> Vec<Value> {
  let w = wallet(0);
  let (coins, things) = (w.receive(0).address, w.receive(1).address);
  let moon = json!({ "MOON•RUNE": { "amount": 500, "divisibility": 0, "symbol": null } });
  vec![
    output(&outpoint("aa", 0), 5_000, &coins, &[], json!({})),
    output(&outpoint("aa", 1), 100_000, &coins, &[], json!({})),
    output(&outpoint("aa", 2), 300_000, &coins, &[], json!({})),
    output(&outpoint("ab", 0), 900_000, &coins, &[], moon.clone()),
    output(&outpoint("cc", 0), 10_000, &things, &[ART], json!({})),
    output(
      &outpoint("bb", 0),
      10_000,
      &things,
      &[PAIR, PAIRED],
      json!({}),
    ),
    output(&outpoint("ff", 0), 10_000, &things, &[RUNED], moon),
    output(&outpoint("11", 0), 10_000, &sale_box(), &[BOXED], json!({})),
    output(
      &outpoint("22", 0),
      10_000,
      &wallet(1).receive(1).address,
      &[THEIRS],
      json!({}),
    ),
    output(&outpoint("99", 0), 2_000_000, &things, &[BIG], json!({})),
    // account 1's money (THEIRS above is its inscription)
    output(
      &outpoint("a1", 0),
      200_000,
      &wallet(1).receive(0).address,
      &[],
      json!({}),
    ),
  ]
}

struct Fake;

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    let url = request.url.as_str();
    let all = outputs();
    if let Some(rest) = url.strip_prefix(&format!("{ORD}/outputs/")) {
      let (address, kind) = rest.split_once("?type=").unwrap();
      let listed = all
        .iter()
        .filter(|o| o["address"] == address)
        .filter(|o| kind != "cardinal" || o["inscriptions"].as_array().unwrap().is_empty())
        .cloned()
        .collect::<Vec<Value>>();
      return Ok(ok(Value::Array(listed)));
    }
    if let Some(at) = url.strip_prefix(&format!("{ORD}/output/")) {
      let at = at.replace("%3A", ":");
      if let Some(found) = all.iter().find(|o| o["outpoint"] == at) {
        return Ok(ok(found.clone()));
      }
    }
    if let Some(id) = url.strip_prefix(&format!("{ORD}/inscription/"))
      && let Some(found) = all.iter().find(|o| {
        o["inscriptions"]
          .as_array()
          .unwrap()
          .iter()
          .any(|i| i == id)
      })
    {
      let n = found["inscriptions"]
        .as_array()
        .unwrap()
        .iter()
        .position(|i| i == id)
        .unwrap();
      return Ok(ok(json!({ "id": id, "address": found["address"],
        "satpoint": format!("{}:{n}", found["outpoint"].as_str().unwrap()),
        "value": found["value"], "height": 90, "number": 7 })));
    }
    if url.starts_with(&format!("{ORD}/content/")) {
      return Ok(Response {
        status: 200,
        headers: vec![("content-type".into(), "text/plain;charset=utf-8".into())],
        body: b"hello".to_vec(),
      });
    }
    Ok(Response {
      status: 404,
      headers: vec![],
      body: b"not found".to_vec(),
    })
  }
}

struct Hands(AtomicU64);

#[async_trait]
impl Clock for Hands {
  fn now_ms(&self) -> u64 {
    self.0.load(Ordering::Relaxed)
  }

  async fn sleep(&self, _: u64) {}
}

const NOW: u64 = 1_793_439_667_123;

fn ni_on(store: Arc<dyn Store>, network: Network) -> Ni {
  Ni::new(NiOptions {
    network,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: Arc::new(Fake),
    clock: Arc::new(Hands(AtomicU64::new(NOW))),
  })
  .unwrap()
}

fn ni_with(store: Arc<MemStore>, network: Network) -> Ni {
  let ni = Ni::new(NiOptions {
    network,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: Arc::new(Fake),
    clock: Arc::new(Hands(AtomicU64::new(NOW))),
  })
  .unwrap();
  if network == NET {
    ni.unlock_with(wallet(0)).unwrap();
  }
  ni
}

fn ni() -> Ni {
  ni_with(Arc::new(MemStore::new()), NET)
}

fn send(id: &str, with_others: bool) -> InscriptionSend {
  InscriptionSend {
    id: id.into(),
    to: wallet(1).receive(1).address,
    with_others,
  }
}

fn picked(outpoint: &str) -> Options {
  Options {
    coins: Some(vec![outpoint.into()]),
    ..Options::default()
  }
}

fn refused(result: ni_core::Result<impl std::fmt::Debug>, why: &str) {
  match result {
    Err(err) => assert!(err.to_string().contains(why), "{err}"),
    Ok(planned) => panic!("planned, where it should refuse ({why}): {planned:?}"),
  }
}

#[tokio::test]
async fn an_inscription_goes_with_its_whole_output_and_the_fee_from_money_alone() {
  let ni = ni();
  let plan = ni
    .plan_inscription_send(&send(ART, false), &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::Transfer);
  let tx = &plan.txs[0];
  // in: the inscription's output, then money; never the coin of runes, though it is the largest, nor another
  // inscription's output
  assert_eq!(
    (tx.inputs[0].outpoint.as_str(), tx.inputs[0].kind),
    (outpoint("cc", 0).as_str(), InputKind::Parent)
  );
  let money = [outpoint("aa", 0), outpoint("aa", 1), outpoint("aa", 2)];
  assert!(tx.inputs.len() > 1);
  assert!(
    tx.inputs[1..]
      .iter()
      .all(|input| input.kind == InputKind::Coin && money.contains(&input.outpoint))
  );
  // out: all of the output to the recipient, then change
  assert_eq!(
    (
      tx.outputs[0].address.as_str(),
      tx.outputs[0].value,
      tx.outputs[0].kind
    ),
    (
      wallet(1).receive(1).address.as_str(),
      10_000,
      OutputKind::Postage
    )
  );
  assert_eq!(tx.outputs[1].kind, OutputKind::Change);
  assert_eq!(plan.fees.total, plan.fees.network);
  assert!(plan.summary[0].starts_with(&format!("Send the inscription {ART} to ")));
  assert!(
    plan
      .summary
      .iter()
      .any(|l| l.starts_with("  moves     its whole output (10,000"))
  );
  assert!(
    !plan
      .summary
      .iter()
      .any(|l| l.starts_with("  also") || l.starts_with("  runes"))
  );

  // coins picked by hand are money only: never the coin of runes, never another inscription's output
  refused(
    ni.plan_inscription_send(&send(ART, false), &picked(&outpoint("ab", 0)))
      .await,
    "not a spendable coin",
  );
  refused(
    ni.plan_inscription_send(&send(ART, false), &picked(&outpoint("bb", 0)))
      .await,
    "not a spendable coin",
  );
  let by_hand = ni
    .plan_inscription_send(&send(ART, false), &picked(&outpoint("aa", 2)))
    .await
    .unwrap();
  assert_eq!(by_hand.txs[0].inputs[1].outpoint, outpoint("aa", 2));

  // an output of far more than postage says how much goes with it
  let big = ni
    .plan_inscription_send(&send(BIG, false), &Options::default())
    .await
    .unwrap();
  assert_eq!(big.txs[0].outputs[0].value, 2_000_000);
  assert!(
    big
      .summary
      .iter()
      .any(|l| l.contains("holds 0.02000000 LTC, more than postage"))
  );
}

#[tokio::test]
async fn others_on_the_same_output_go_only_when_asked() {
  let ni = ni();
  // another inscription on the output: refused, both named, unless the person says so
  let error = ni
    .plan_inscription_send(&send(PAIR, false), &Options::default())
    .await
    .unwrap_err()
    .to_string();
  assert!(
    error.contains(&format!("1 more inscription ({PAIRED})")),
    "{error}"
  );
  assert!(error.contains("Nothing was planned"), "{error}");
  let both = ni
    .plan_inscription_send(&send(PAIR, true), &Options::default())
    .await
    .unwrap();
  assert!(
    both
      .summary
      .iter()
      .any(|l| l.starts_with("  also      1 more inscription") && l.contains(PAIRED))
  );
  // the other way round, the same
  assert!(
    ni.plan_inscription_send(&send(PAIRED, false), &Options::default())
      .await
      .is_err()
  );

  // runes on the output: refused unless asked; then they go to output 0, with no runestone to send them elsewhere
  refused(
    ni.plan_inscription_send(&send(RUNED, false), &Options::default())
      .await,
    "runes (500 MOON•RUNE)",
  );
  let runed = ni
    .plan_inscription_send(&send(RUNED, true), &Options::default())
    .await
    .unwrap();
  assert!(
    runed
      .summary
      .iter()
      .any(|l| l.starts_with("  runes     500 MOON•RUNE"))
  );
  assert!(
    runed.txs[0]
      .outputs
      .iter()
      .all(|o| o.kind != OutputKind::Runestone)
  );
  assert_eq!(
    runed.txs[0].outputs[0].address,
    wallet(1).receive(1).address
  );
}

#[tokio::test]
async fn what_the_wallet_cant_or_mustnt_send_is_refused() {
  let store = Arc::new(MemStore::new());
  // a thing in a sale box of the wallet's, and one put up for sale on its own coin
  let apps = json!({ "regtest": { "held": [], "sales": [
    { "terms": "ab".repeat(32), "address": wallet(0).receive(1).address, "app": "http://market.test", "atMs": NOW,
      "coin": outpoint("11", 0), "cosigner": "cd".repeat(32), "place": sale_box(), "back": "00" },
    { "terms": "ef".repeat(32), "address": wallet(0).receive(1).address, "app": "http://market.test", "atMs": NOW,
      "coin": outpoint("cc", 0) } ] } });
  store
    .write("apps.json", &serde_json::to_vec(&apps).unwrap())
    .unwrap();
  let ni = ni_with(store, NET);
  refused(
    ni.plan_inscription_send(&send(BOXED, false), &Options::default())
      .await,
    &format!(
      "waits in its sale box on the Market, after a purchase that didn't go through: take it home first (`noshi market home {BOXED}`"
    ),
  );
  refused(
    ni.plan_inscription_send(&send(THEIRS, false), &Options::default())
      .await,
    &format!("This wallet doesn't hold {THEIRS}"),
  );
  refused(
    ni.plan_inscription_send(
      &InscriptionSend {
        id: "alice.ltc".into(),
        ..send(ART, false)
      },
      &Options::default(),
    )
    .await,
    "is not an inscription id",
  );
  refused(
    ni.plan_inscription_send(
      &InscriptionSend {
        to: "ltc1qnotanaddress".into(),
        ..send(ART, false)
      },
      &Options::default(),
    )
    .await,
    "Recipient",
  );
  // up for sale, not in its box: it goes, and the plan says that ends the sale
  let listed = ni
    .plan_inscription_send(&send(ART, false), &Options::default())
    .await
    .unwrap();
  assert!(
    listed
      .summary
      .iter()
      .any(|l| l.starts_with("  market    it is up for sale"))
  );
}

#[tokio::test]
async fn sends_are_held_to_the_fee_caps_and_the_allowances() {
  let ni = ni();
  let plan = ni
    .plan_inscription_send(
      &send(ART, false),
      &Options {
        fee_rate: Some(50.0),
        ..Options::default()
      },
    )
    .await
    .unwrap();
  // past the most a transaction may pay (Core's -maxtxfee, lowered here): refused before anything is signed
  ni.allow_fee(1_000);
  assert!(matches!(ni.check_fees(&plan), Err(Error::FeeTooHigh(_))));
  assert!(matches!(ni.confirm(&plan).await, Err(Error::FeeTooHigh(_))));
  ni.allow_fee(10_000_000);

  // an agent allowed to spend by itself still asks before giving an inscription away, unless its allowance lists
  // transfers; a split, which only costs the fee, it may do by itself
  let allow = |kinds: Option<Vec<PlanKind>>| Policy {
    allowances: vec![Allowance {
      agent: "claude".into(),
      network: NET,
      mode: Mode::Allow,
      daily_budget: Some(1_000_000),
      kinds,
    }],
  };
  ni.set_policy(&allow(None)).unwrap();
  let away = ni
    .plan_inscription_send(&send(ART, false), &Options::default())
    .await
    .unwrap();
  assert!(matches!(
    ni.evaluate("claude", &away).unwrap(),
    Decision::NeedsApproval { .. }
  ));
  let split = ni
    .plan_split(None, &Split::Even(2), &Options::default())
    .await
    .unwrap();
  assert_eq!(ni.evaluate("claude", &split).unwrap(), Decision::Allow);
  ni.set_policy(&allow(Some(vec![PlanKind::Transfer])))
    .unwrap();
  assert_eq!(ni.evaluate("claude", &away).unwrap(), Decision::Allow);
}

#[tokio::test]
async fn a_coin_of_money_splits_and_nothing_else_does() {
  let ni = ni();
  // the largest coin of money, never the larger coin of runes
  let plan = ni
    .plan_split(None, &Split::Even(3), &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::Split);
  let tx = &plan.txs[0];
  assert_eq!(tx.inputs.len(), 1);
  assert_eq!(tx.inputs[0].outpoint, outpoint("aa", 2));
  assert_eq!(tx.outputs.len(), 3);
  assert!(tx.outputs.iter().all(|o| o.kind == OutputKind::Change
    && o.address == wallet(0).receive(0).address
    && o.value == tx.outputs[0].value));
  // only the fee leaves the wallet
  assert_eq!((plan.fees.total, plan.fees.payment), (plan.fees.network, 0));
  assert!(plan.summary[0].starts_with("Split a coin of 0.00300000 LTC into 3 coins"));

  // a coin named: amounts and change back
  let given = ni
    .plan_split(
      Some(&outpoint("aa", 1)),
      &Split::Amounts(vec![20_000, 30_000]),
      &Options::default(),
    )
    .await
    .unwrap();
  assert_eq!(given.txs[0].inputs[0].outpoint, outpoint("aa", 1));
  assert_eq!(
    given.txs[0]
      .outputs
      .iter()
      .map(|o| o.value)
      .take(2)
      .collect::<Vec<_>>(),
    [20_000, 30_000]
  );
  assert!(given.summary.iter().any(|l| l.starts_with("  change")));

  // never a coin with runes or an inscription on it, never a frozen one, never coins picked to pay with
  for coin in [outpoint("ab", 0), outpoint("bb", 0), outpoint("cc", 0)] {
    refused(
      ni.plan_split(Some(&coin), &Split::Even(2), &Options::default())
        .await,
      "not a spendable coin",
    );
  }
  ni.freeze(&outpoint("aa", 1), true).unwrap();
  refused(
    ni.plan_split(
      Some(&outpoint("aa", 1)),
      &Split::Even(2),
      &Options::default(),
    )
    .await,
    "is frozen",
  );
  refused(
    ni.plan_split(None, &Split::Even(2), &picked(&outpoint("aa", 2)))
      .await,
    "takes its one coin",
  );
  // a coin too small for its parts
  refused(
    ni.plan_split(
      Some(&outpoint("aa", 0)),
      &Split::Even(4),
      &Options::default(),
    )
    .await,
    "too small to split into 4",
  );
}

#[tokio::test]
async fn a_message_is_signed_once_by_the_user_and_never_by_an_agent() {
  let ni = ni();
  let things = wallet(0).receive(1).address;
  let request = MessageSign {
    message: "market.example wants you to sign in\nnonce: 7c1d9a\u{202e}evil".into(),
    address: None,
  };
  let plan = ni.plan_message_sign(&request).await.unwrap();
  assert_eq!(plan.kind, PlanKind::MessageSign);
  assert!(plan.txs.is_empty() && plan.fees.total == 0);
  // the message whole, by lines, its direction characters as spaces; the inscription address signs when none is said
  assert_eq!(plan.summary[0], format!("Sign a message as {things}"));
  assert_eq!(
    plan.summary[1],
    "  message   market.example wants you to sign in"
  );
  assert_eq!(plan.summary[2], "            nonce: 7c1d9a evil");

  // an agent never signs by itself, whatever its allowance lists
  ni.set_policy(&Policy {
    allowances: vec![Allowance {
      agent: "claude".into(),
      network: NET,
      mode: Mode::Allow,
      daily_budget: None,
      kinds: Some(vec![PlanKind::MessageSign]),
    }],
  })
  .unwrap();
  assert!(matches!(
    ni.confirm_as("claude", &plan).await.unwrap(),
    AgentConfirm::NeedsApproval { .. }
  ));

  // the user's yes: signed, a BIP-322 signature of the address over the message, and only once
  let signed = ni.confirm(&plan).await.unwrap();
  let signature = signed.signature.clone().unwrap();
  assert!(verify_message(NET, &things, &request.message, &signature).unwrap());
  assert!(signed.txids.is_empty() && signed.money.is_none());
  assert!(matches!(
    ni.confirm(&plan).await,
    Err(Error::UnknownPlan(_))
  ));
  // nothing of it is in the journal: no transaction, nothing on its way
  assert!(ni.operations().unwrap().is_empty());

  // the coin address signs when asked; an address that isn't the wallet's never does
  let coins = wallet(0).receive(0).address;
  let by_coins = ni
    .plan_message_sign(&MessageSign {
      address: Some(coins.clone()),
      ..request.clone()
    })
    .await
    .unwrap();
  let signature = ni.confirm(&by_coins).await.unwrap().signature.unwrap();
  assert!(verify_message(NET, &coins, &request.message, &signature).unwrap());
  refused(
    ni.plan_message_sign(&MessageSign {
      address: Some(wallet(1).receive(0).address),
      ..request.clone()
    })
    .await,
    "not an address of this wallet",
  );
  refused(
    ni.plan_message_sign(&MessageSign {
      message: String::new(),
      address: None,
    })
    .await,
    "no message to sign",
  );
  // locked, it signs nothing (a lock forgets every plan, this one too)
  let later = ni.plan_message_sign(&request).await.unwrap();
  ni.lock();
  assert!(matches!(
    ni.confirm(&later).await,
    Err(Error::Locked | Error::NoWallet)
  ));
  ni.unlock_with(wallet(0)).unwrap();
  assert!(matches!(
    ni.confirm(&later).await,
    Err(Error::UnknownPlan(_))
  ));
}

#[tokio::test]
async fn the_address_book_keeps_each_networks_addresses_apart() {
  let store = Arc::new(MemStore::new());
  let ni = ni_with(store.clone(), NET);
  let mum = wallet(1).receive(0).address;
  let shop = wallet(2).receive(1).address;
  let added = ni.add_contact("  Mum  ", &mum).unwrap();
  assert_eq!(
    (added.label.as_str(), added.address.as_str()),
    ("Mum", mum.as_str())
  );
  ni.add_contact("A shop", &shop).unwrap();
  // by label
  assert_eq!(
    ni.contacts()
      .unwrap()
      .iter()
      .map(|c| c.label.as_str())
      .collect::<Vec<_>>(),
    ["A shop", "Mum"]
  );
  // refused: the same address again, no label, a label too long, an address of another network
  refused(ni.add_contact("Mother", &mum), "already, as Mum");
  refused(
    ni.add_contact("   ", &wallet(3).receive(0).address),
    "label",
  );
  refused(
    ni.add_contact(&"x".repeat(65), &wallet(3).receive(0).address),
    "at most 64",
  );
  let mainnet = Wallet::from_mnemonic(PHRASE, Network::Mainnet)
    .unwrap()
    .receive(0)
    .address;
  refused(ni.add_contact("Elsewhere", &mainnet), "not a valid address");
  // changed, then gone
  let renamed = ni
    .update_contact(
      &added.id,
      ContactUpdate {
        label: Some("Mum's".into()),
        address: None,
      },
    )
    .unwrap();
  assert_eq!(renamed.label, "Mum's");
  refused(
    ni.update_contact(
      &added.id,
      ContactUpdate {
        label: None,
        address: Some(shop.clone()),
      },
    ),
    "already, as A shop",
  );
  ni.remove_contact(&added.id).unwrap();
  assert_eq!(ni.contacts().unwrap().len(), 1);
  // another network's book is its own, in the same folder
  let main = ni_with(store, Network::Mainnet);
  assert!(main.contacts().unwrap().is_empty());
  main.add_contact("Elsewhere", &mainnet).unwrap();
  assert_eq!(ni.contacts().unwrap().len(), 1);
}

const PASSPHRASE: &str = "correct horse battery";

/// A keystore of the phrase with accounts 0 and 1, and each account's Ni, locked.
fn two_accounts() -> (Arc<dyn Store>, Ni, Ni) {
  let root: Arc<dyn Store> = Arc::new(MemStore::new());
  create_keystore(root.as_ref(), PHRASE, PASSPHRASE, 0, NOW).unwrap();
  assert_eq!(
    keystore::add_account(root.as_ref(), PASSPHRASE, None).unwrap(),
    1
  );
  let first = ni_on(home_store(root.clone(), Some(0)).unwrap(), NET);
  let second = ni_on(home_store(root.clone(), Some(1)).unwrap(), NET);
  (root, first, second)
}

#[tokio::test]
async fn each_account_has_its_own_addresses_coins_and_files() {
  let (root, first, second) = two_accounts();
  assert_eq!((first.account(), second.account()), (0, 1));
  // its own addresses, m/86'/1'/1' on regtest, planned while locked from its public keys
  assert_eq!(first.addresses().unwrap().0, wallet(0).receive(0).address);
  assert_eq!(second.addresses().unwrap().0, wallet(1).receive(0).address);
  assert_eq!(
    second.inscription_address().unwrap(),
    wallet(1).receive(1).address
  );
  // its own coins only
  let coins = second.coins().await.unwrap();
  let mut held = coins.iter().map(|c| c.outpoint.clone()).collect::<Vec<_>>();
  held.sort();
  assert_eq!(held, [outpoint("22", 0), outpoint("a1", 0)]);
  assert!(
    first
      .coins()
      .await
      .unwrap()
      .iter()
      .all(|c| c.outpoint != outpoint("a1", 0) && c.outpoint != outpoint("22", 0))
  );

  // no plan of one account spends the other's coins: a send, an inscription's, a split
  let to = wallet(5).receive(0).address;
  let plan = second
    .plan_send(&to, Amount::Lit(50_000), &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.account, 1);
  assert!(
    plan.txs[0]
      .inputs
      .iter()
      .all(|input| input.outpoint == outpoint("a1", 0))
  );
  let plan = first
    .plan_send(&to, Amount::Lit(50_000), &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.account, 0);
  assert!(
    plan.txs[0]
      .inputs
      .iter()
      .all(|input| input.outpoint.starts_with(&"aa".repeat(32)))
  );
  let plan = second
    .plan_inscription_send(&send(THEIRS, false), &Options::default())
    .await
    .unwrap();
  assert_eq!(
    plan.txs[0]
      .inputs
      .iter()
      .map(|input| input.outpoint.as_str())
      .collect::<Vec<_>>(),
    [outpoint("22", 0), outpoint("a1", 0)]
  );
  refused(
    first
      .plan_inscription_send(&send(THEIRS, false), &Options::default())
      .await,
    "doesn't hold",
  );
  refused(
    second
      .plan_inscription_send(&send(ART, false), &Options::default())
      .await,
    "doesn't hold",
  );
  // a coin picked by hand from the other account isn't the wallet's either
  refused(
    second
      .plan_send(&to, Amount::Lit(50_000), &picked(&outpoint("aa", 2)))
      .await,
    "",
  );
  refused(
    second
      .plan_split(
        Some(&outpoint("aa", 2)),
        &Split::Even(2),
        &Options::default(),
      )
      .await,
    "",
  );

  // its own files: coin notes, allowances; the keystore and the browser's are shared
  second.freeze(&outpoint("a1", 0), true).unwrap();
  assert!(root.read("coins.json").unwrap().is_none());
  assert!(root.read("accounts/1/coins.json").unwrap().is_some());
  second
    .set_policy(&Policy {
      allowances: vec![Allowance {
        agent: "*".into(),
        network: NET,
        mode: Mode::Allow,
        daily_budget: None,
        kinds: None,
      }],
    })
    .unwrap();
  assert!(root.read("allowances.json").unwrap().is_none());
  assert!(root.read("accounts/1/allowances.json").unwrap().is_some());
  assert!(
    first
      .policy()
      .unwrap()
      .allowances
      .iter()
      .all(|a| a.network != NET || a.mode != Mode::Allow)
  );
  second
    .add_contact("Mum", &wallet(4).receive(0).address)
    .unwrap();
  assert_eq!(first.contacts().unwrap().len(), 1);
}

#[tokio::test]
async fn a_plan_is_confirmed_only_by_the_account_it_was_made_for() {
  let (_root, first, second) = two_accounts();
  let to = wallet(5).receive(0).address;
  let plan = first
    .plan_send(&to, Amount::Lit(50_000), &Options::default())
    .await
    .unwrap();
  // an account's store takes that account's keys only
  refused(second.unlock_with(wallet(0)), "account 0's keys");
  // unlocking opens every account; the other one takes the keys without the passphrase again (a switch)
  second.unlock(PASSPHRASE).unwrap();
  assert!(!second.is_locked());
  // switched mid-review: the plan made on account 0 is refused by account 1's wallet before anything is signed
  match second.confirm(&plan).await {
    Err(Error::Stale(why)) => assert!(why.contains("planned for account 0"), "{why}"),
    other => panic!("confirmed another account's plan: {other:?}"),
  }
  // and back: account 0's wallet, unlocked by adopting account 1's keyring
  assert!(first.is_locked());
  assert!(first.adopt_keys(&second));
  assert!(!first.is_locked());
  // a Ni of another network adopts nothing
  let mainnet = ni_on(first.store_handle(), Network::Mainnet);
  assert!(!mainnet.adopt_keys(&second));
}

#[tokio::test]
async fn an_old_wallet_file_loads_as_account_zero_and_takes_more() {
  let root: Arc<dyn Store> = Arc::new(MemStore::new());
  let old = include_bytes!("fixtures/keystore.json");
  root.write("wallet.json", old).unwrap();
  let store = home_store(root.clone(), None).unwrap();
  assert_eq!(store.account(), Some(0));
  let ni = ni_on(store, NET);
  assert_eq!(ni.account(), 0);
  let listed = ni.accounts().unwrap();
  assert_eq!(listed.len(), 1);
  assert_eq!(
    (listed[0].index, listed[0].name.as_str(), listed[0].current),
    (0, "Main", true)
  );
  assert_eq!(listed[0].address, wallet(0).receive(0).address);
  // its files stay where they were
  ni.freeze(&outpoint("aa", 0), true).unwrap();
  assert!(root.read("coins.json").unwrap().is_some());
  // another account added; the old fields untouched
  let added = ni
    .add_account("e2e passphrase, regtest only", Some("Savings"))
    .unwrap();
  assert_eq!(added, 1);
  let before: Value = serde_json::from_slice(old).unwrap();
  let after: Value = serde_json::from_slice(&root.read("wallet.json").unwrap().unwrap()).unwrap();
  for key in [
    "version",
    "kdf",
    "cipher",
    "ciphertext",
    "addresses",
    "change",
    "created",
  ] {
    assert_eq!(before[key], after[key], "{key}");
  }
  assert_eq!(accounts::account_name(root.as_ref(), 1).unwrap(), "Savings");
  // the first stays in use until another is chosen
  assert_eq!(home_store(root.clone(), None).unwrap().account(), Some(0));
  accounts::use_account(root.as_ref(), 1).unwrap();
  let now = ni_on(home_store(root.clone(), None).unwrap(), NET);
  assert_eq!(now.addresses().unwrap().0, wallet(1).receive(0).address);
}

#[tokio::test]
async fn a_restore_finds_the_accounts_that_hold_something() {
  let root: Arc<dyn Store> = Arc::new(MemStore::new());
  create_keystore(root.as_ref(), PHRASE, PASSPHRASE, 0, NOW).unwrap();
  let ni = ni_on(home_store(root.clone(), None).unwrap(), NET);
  // account 1 holds coins and an inscription; account 2 nothing, so the look stops there
  assert_eq!(ni.discover_accounts(PASSPHRASE).await.unwrap(), [1]);
  assert_eq!(
    keystore::keystore_info(root.as_ref()).unwrap().accounts,
    [0, 1]
  );
  // again: nothing more
  assert!(ni.discover_accounts(PASSPHRASE).await.unwrap().is_empty());
  refused(ni.discover_accounts("wrong").await, "");
}
