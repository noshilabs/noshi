// What an app in noshi's frame is answered (asks.rs, docs/APPS.md part 3), against a fake mirror: the coins handed
// over to buy with, the key a thing is sold under, a look and its sign, and the coins a signed purchase holds back.
// The judge's own refusals are tested where it is (app.rs, and effect.rs's tampered purchases); here, that what
// goes around it in a real wallet hands over only what it should, signs only what it showed, and only once.

use {
  async_trait::async_trait,
  bitcoin::{
    Amount, OutPoint, Psbt, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Witness,
    absolute::LockTime, transaction::Version,
  },
  ni_core::{
    Endpoints, Error, Network,
    address::{dust_limit, script_for},
    http::{Http, Request, Response},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions, Options},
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
/// alice.ltc's registration, at the wallet's inscription address
const REGISTRATION: &str = "ddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddi0";
/// a thing somebody else holds, for sale
const THING: &str = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeei0";

thread_local! {
  /// The network a test's wallet and coins are on: regtest, unless the test says mainnet.
  static NET: std::cell::Cell<Network> = const { std::cell::Cell::new(Network::Regtest) };
  /// alice.ltc's output holds runes too, as ord lists it
  static RUNIC: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
  /// the mirror has no rune index (mainnet's): runes are the rune server's word, at RUNES
  static RUNE_SERVER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

const RUNES: &str = "http://runes.test";

fn net() -> Network {
  NET.with(std::cell::Cell::get)
}

fn wallet(account: u32) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    net(),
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

/// The wallet's money at receive(0), smallest first: 5,000, 6,000, 100,000 and 300,000 litoshis; alice.ltc at
/// receive(1).
fn money() -> Vec<(String, u64)> {
  vec![
    (outpoint("aa", 0), 5_000),
    (outpoint("aa", 1), 6_000),
    (outpoint("aa", 2), 100_000),
    (outpoint("aa", 3), 300_000),
  ]
}

struct Fake {
  /// how many of `money` the wallet has
  coins: usize,
  /// how many of the smallest it hasn't, before those
  skip: usize,
  /// how many of those, the largest, aren't in a block yet
  waiting: usize,
  /// the seller's thing has gone elsewhere since
  moved: std::sync::atomic::AtomicBool,
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

fn output(outpoint: &str, value: u64, address: &str, inscriptions: Value) -> Value {
  let script = script_for(address, net()).unwrap().to_hex_string();
  json!({ "address": address, "confirmations": 3, "indexed": true, "inscriptions": inscriptions,
    "outpoint": outpoint, "runes": {}, "spent": false, "script_pubkey": script,
    "transaction": outpoint.split(':').next(), "value": value })
}

impl Fake {
  fn outputs(&self) -> Vec<Value> {
    let w = wallet(0);
    let (receive, things) = (w.receive(0).address, w.receive(1).address);
    let mut all = money()
      .into_iter()
      .skip(self.skip)
      .take(self.coins)
      .map(|(at, value)| output(&at, value, &receive, json!([])))
      .collect::<Vec<Value>>();
    let mine = all.len();
    for coin in all.iter_mut().skip(mine.saturating_sub(self.waiting)) {
      coin["confirmations"] = json!(0);
    }
    let mut registration = output(&outpoint("dd", 0), 10_000, &things, json!([REGISTRATION]));
    if RUNIC.with(std::cell::Cell::get) {
      registration["runes"] =
        json!({ "MOON•RUNE": { "amount": 500, "divisibility": 0, "symbol": null } });
    }
    all.push(registration);
    let mut theirs = output(
      &outpoint("ee", 0),
      10_000,
      &wallet(1).receive(1).address,
      json!([THING]),
    );
    theirs["spent"] = self.moved.load(Ordering::Relaxed).into();
    all.push(theirs);
    all
  }
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    let url = request.url.as_str();
    let all = self.outputs();
    if let Some(rest) = url.strip_prefix(&format!("{ORD}/outputs/")) {
      let (address, kind) = rest.split_once("?type=").unwrap();
      let at = all.iter().filter(|o| o["address"] == address);
      let listed = at
        .filter(|o| kind != "cardinal" || o["inscriptions"].as_array().unwrap().is_empty())
        .cloned()
        .collect::<Vec<Value>>();
      return Ok(ok(Value::Array(listed)));
    }
    let rune_server = RUNE_SERVER.with(std::cell::Cell::get);
    if let Some(at) = url.strip_prefix(&format!("{ORD}/output/")) {
      let at = at.replace("%3A", ":");
      if let Some(found) = all.iter().find(|o| o["outpoint"] == at) {
        let mut found = found.clone();
        if rune_server {
          found["runes"] = Value::Null;
        }
        return Ok(ok(found));
      }
    }
    if let Some(at) = url.strip_prefix(&format!("{RUNES}/output/"))
      && rune_server
      && let Some(found) = all.iter().find(|o| o["outpoint"] == at)
    {
      return Ok(ok(found.clone()));
    }
    if url == format!("{ORD}/inscription/{REGISTRATION}") {
      let things = wallet(0).receive(1).address;
      return Ok(ok(
        json!({ "id": REGISTRATION, "address": things, "satpoint": format!("{}:0", outpoint("dd", 0)),
          "value": 10_000, "height": 90, "number": 7 }),
      ));
    }
    if url == format!("{ORD}/inscription/{THING}") {
      return Ok(ok(
        json!({ "id": THING, "address": wallet(1).receive(1).address,
          "satpoint": format!("{}:0", outpoint("ee", 0)), "value": 10_000, "height": 95, "number": 8 }),
      ));
    }
    if url == format!("{ORD}/content/{REGISTRATION}") {
      return Ok(Response {
        status: 200,
        headers: vec![("content-type".into(), "text/plain;charset=utf-8".into())],
        body: b"alice.ltc".to_vec(),
      });
    }
    Ok(Response {
      status: 404,
      headers: vec![],
      body: b"not found".to_vec(),
    })
  }
}

/// A clock the test moves.
struct Hands(AtomicU64);

#[async_trait]
impl Clock for Hands {
  fn now_ms(&self) -> u64 {
    self.0.load(Ordering::Relaxed)
  }

  async fn sleep(&self, _: u64) {}
}

const NOW: u64 = 1_793_439_667_123;

fn ni(coins: usize, store: Arc<MemStore>, clock: Arc<Hands>) -> Ni {
  ni_on(
    Arc::new(Fake {
      coins,
      skip: 0,
      waiting: 0,
      moved: false.into(),
    }),
    store,
    clock,
  )
}

fn ni_on(fake: Arc<Fake>, store: Arc<MemStore>, clock: Arc<Hands>) -> Ni {
  let ni = Ni::new(NiOptions {
    network: net(),
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      runes: RUNE_SERVER.with(std::cell::Cell::get).then(|| RUNES.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: fake,
    clock,
  })
  .unwrap();
  ni.unlock_with(wallet(0)).unwrap();
  ni
}

fn clock() -> Arc<Hands> {
  Arc::new(Hands(AtomicU64::new(NOW)))
}

/// A bundle that takes `value` from the wallet's 300,000 coin to somebody else and brings nothing back, said to be
/// a purchase of alice.ltc's neighbour.
fn spend(at: &str) -> TxIn {
  TxIn {
    previous_output: at.parse::<OutPoint>().unwrap(),
    script_sig: ScriptBuf::new(),
    sequence: Sequence::ENABLE_RBF_NO_LOCKTIME,
    witness: Witness::new(),
  }
}

fn pay(value: u64, address: &str) -> TxOut {
  TxOut {
    value: Amount::from_sat(value),
    script_pubkey: script_for(address, net()).unwrap(),
  }
}

/// THING bought for 50,000 litoshis as the Market lays a purchase out: the two small coins in front, the seller's
/// coin, then the money; the two small ones come back merged, the thing lands whole at the wallet's inscription
/// address, the seller is paid, the change comes back, and the network takes 1,000.
fn a_purchase() -> (Vec<Vec<u8>>, Value) {
  let w = wallet(0);
  let tx = Transaction {
    version: Version::TWO,
    lock_time: LockTime::ZERO,
    input: vec![
      spend(&outpoint("aa", 0)),
      spend(&outpoint("aa", 1)),
      spend(&outpoint("ee", 0)),
      spend(&outpoint("aa", 3)),
    ],
    output: vec![
      pay(11_000, &w.receive(1).address),
      pay(10_000, &w.receive(1).address),
      pay(50_000, &wallet(1).receive(0).address),
      pay(249_000, &w.change(0).address),
    ],
  };
  let psbt = Psbt::from_unsigned_tx(tx).unwrap().serialize();
  (
    vec![psbt],
    json!({ "buy": { "get": [THING], "pay": 51_000 } }),
  )
}

fn takes_and_gives_nothing() -> (Vec<Vec<u8>>, Value) {
  let tx = Transaction {
    version: Version::TWO,
    lock_time: LockTime::ZERO,
    input: vec![spend(&outpoint("aa", 3))],
    output: vec![pay(290_000, &wallet(1).receive(0).address)],
  };
  let psbt = Psbt::from_unsigned_tx(tx).unwrap().serialize();
  let intent = json!({ "buy": { "get": ["eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeei0"], "pay": 290_000 } });
  (vec![psbt], intent)
}

#[tokio::test]
async fn the_purse_puts_two_small_coins_in_front_and_pays_with_the_largest() {
  let store = Arc::new(MemStore::new());
  let ni = ni(4, store, clock());
  let w = wallet(0);
  let purse = ni.app_purse(50_000).await.unwrap();
  assert!(purse.ready);
  assert_eq!(purse.front, [outpoint("aa", 0), outpoint("aa", 1)]);
  // the largest first, until the price and the most the network may take are covered
  assert_eq!(purse.funds, [outpoint("aa", 3)]);
  assert_eq!(purse.to, w.receive(1).address);
  assert_eq!(purse.change, w.change(0).address);
  let dear = ni.app_purse(350_000).await.unwrap();
  assert_eq!(dear.funds, [outpoint("aa", 3), outpoint("aa", 2)]);
  assert_eq!(dear.available, purse.available);
  // more than the wallet has, the two in front left out: not enough money, and how much there is
  let more = ni.app_purse(500_000).await.unwrap();
  assert!(!more.ready);
  assert_eq!(more.short, Some("money"));
  assert!(more.available > 0 && more.front.is_empty() && more.funds.is_empty());
}

#[tokio::test]
async fn a_wallet_with_fewer_than_three_coins_isnt_ready_to_buy() {
  // the two largest: 400,000 litoshis, enough for the price, in too few coins
  let fake = Arc::new(Fake {
    coins: 2,
    skip: 2,
    waiting: 0,
    moved: false.into(),
  });
  let large = ni_on(fake, Arc::new(MemStore::new()), clock());
  let purse = large.app_purse(1_000).await.unwrap();
  assert!(!purse.ready);
  assert_eq!(purse.short, Some("coins"));
  assert_eq!(purse.available, 400_000);
  assert!(purse.front.is_empty() && purse.funds.is_empty());
  // without the money for it, that is said first: setting up wouldn't help
  assert_eq!(
    large.app_purse(10_000_000).await.unwrap().short,
    Some("money")
  );
  // and the two smallest alone (11,000) don't cover even a small price and the network's most
  let small = ni(2, Arc::new(MemStore::new()), clock());
  assert_eq!(small.app_purse(1_000).await.unwrap().short, Some("money"));
}

#[tokio::test]
async fn connect_shows_what_the_wallet_holds_and_a_thing_is_sold_under_its_own_key() {
  let ni = ni(4, Arc::new(MemStore::new()), clock());
  let w = wallet(0);
  let holdings = ni.app_holdings().await.unwrap();
  assert_eq!(holdings.address, w.receive(1).address);
  assert_eq!(holdings.network, "regtest");
  let purposes = holdings
    .accounts
    .iter()
    .map(|a| {
      (
        a.purpose,
        a.address.clone(),
        a.public_key.clone(),
        a.address_type,
      )
    })
    .collect::<Vec<_>>();
  assert_eq!(
    purposes,
    [
      ("payment", w.receive(0).address, w.receive(0).pubkey, "p2tr"),
      (
        "ordinals",
        w.receive(1).address,
        w.receive(1).pubkey,
        "p2tr"
      ),
    ]
  );
  assert_eq!(holdings.balance, 411_000);
  assert_eq!(holdings.things, [REGISTRATION]);
  assert_eq!(holdings.things_at, [w.receive(1).address]);
  assert!(holdings.lots.is_empty());
  // alice.ltc is at receive(1): the Market's sale box is built on that address's key
  let seller = ni.app_seller(Some(REGISTRATION)).await.unwrap();
  assert_eq!(seller.key, w.receive(1).pubkey);
  assert_eq!(seller.to, w.receive(0).address);
  assert_eq!(ni.app_seller(None).await.unwrap(), seller);
}

#[tokio::test]
async fn a_look_the_wallet_refuses_is_never_signed() {
  let ni = ni(4, Arc::new(MemStore::new()), clock());
  let (psbts, intent) = takes_and_gives_nothing();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  assert_eq!(look.view["does"], "buy");
  assert!(look.view["refused"].is_string(), "{}", look.view);
  assert_eq!(ni.app_asking(&look.id), Some(look.view.clone()));
  // another app can't press it
  assert!(matches!(
    ni.app_sign("https://other.test", &look.id).await,
    Err(Error::NotAllowed(_))
  ));
  assert!(matches!(
    ni.app_sign("https://market.test", &look.id).await,
    Err(Error::Refused(_))
  ));
  // and it is gone: a second press finds nothing
  assert!(matches!(
    ni.app_sign("https://market.test", &look.id).await,
    Err(Error::UnknownPlan(_))
  ));
  assert!(ni.app_asking(&look.id).is_none());
}

#[tokio::test]
async fn a_look_waits_thirty_minutes_and_locking_forgets_it() {
  let clock = clock();
  let ni = ni(4, Arc::new(MemStore::new()), clock.clone());
  let (psbts, intent) = takes_and_gives_nothing();
  let look = ni
    .app_look("https://market.test", psbts.clone(), intent.clone())
    .await
    .unwrap();
  clock.0.store(NOW + 31 * 60 * 1000, Ordering::Relaxed);
  assert!(ni.app_asking(&look.id).is_none());
  assert!(matches!(
    ni.app_sign("https://market.test", &look.id).await,
    Err(Error::Stale(_))
  ));
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  ni.lock();
  ni.unlock_with(wallet(0)).unwrap();
  assert!(ni.app_asking(&look.id).is_none());
}

#[tokio::test]
async fn coins_a_signed_purchase_spends_are_held_back_until_the_hold_runs_out() {
  let store = Arc::new(MemStore::new());
  let clock = clock();
  let ni = ni(4, store.clone(), clock.clone());
  // as app_sign keeps a purchase it signed (asks.rs, apps.json)
  let held = json!({ "regtest": { "held": [{ "txid": "ab".repeat(32), "coins": [outpoint("aa", 3)],
    "untilMs": NOW + 30 * 60 * 1000 }], "sales": [] } });
  store
    .write("apps.json", &serde_json::to_vec(&held).unwrap())
    .unwrap();
  let purse = ni.app_purse(50_000).await.unwrap();
  assert_eq!(purse.funds, [outpoint("aa", 2)]);
  // a price only the held coin could pay: held, not short of money (it is the wallet's again soon); one even it
  // couldn't: short of money
  assert_eq!(ni.app_purse(200_000).await.unwrap().short, Some("held"));
  assert_eq!(ni.app_purse(600_000).await.unwrap().short, Some("money"));
  let coins = ni.coins().await.unwrap();
  let promised = coins
    .iter()
    .find(|c| c.outpoint == outpoint("aa", 3))
    .unwrap();
  assert!(!promised.spendable && promised.held);
  let balance = ni.balance().await.unwrap();
  assert_eq!((balance.spendable, balance.held), (111_000, 300_000));
  // once the hold runs out, the wallet's own spends may use it (which ends that purchase)
  clock.0.store(NOW + 31 * 60 * 1000, Ordering::Relaxed);
  assert_eq!(
    ni.app_purse(50_000).await.unwrap().funds,
    [outpoint("aa", 3)]
  );
}

#[tokio::test]
async fn only_a_sale_this_wallet_put_up_is_withdrawn() {
  let store = Arc::new(MemStore::new());
  let ni = ni(4, store.clone(), clock());
  let terms = "cd".repeat(32);
  let listing = "ab".repeat(32);
  assert!(matches!(
    ni.app_withdraw("https://market.test", &terms, &listing),
    Err(Error::NotFound(_))
  ));
  let sales = json!({ "regtest": { "held": [], "sales": [{ "terms": terms,
    "address": wallet(0).receive(1).address, "app": "https://market.test", "atMs": NOW }] } });
  store
    .write("apps.json", &serde_json::to_vec(&sales).unwrap())
    .unwrap();
  assert_eq!(
    ni.app_withdraw("https://market.test", &terms, &listing)
      .unwrap()
      .len(),
    64
  );
  // another app's word doesn't stop it
  assert!(
    ni.app_withdraw("https://other.test", &terms, &listing)
      .is_err()
  );
  // nor does a request with no listing's id
  assert!(
    ni.app_withdraw("https://market.test", &terms, "ab")
      .is_err()
  );
}

#[tokio::test]
async fn a_purchase_is_signed_as_it_was_shown_once_and_its_coins_are_held_back() {
  let store = Arc::new(MemStore::new());
  let ni = ni(4, store.clone(), clock());
  let (psbts, intent) = a_purchase();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  assert_eq!(look.view["refused"], Value::Null, "{}", look.view);
  assert_eq!(look.view["does"], "buy");
  assert_eq!(look.view["amount"], 51_000);
  assert_eq!(look.view["fee"], 1_000);
  assert_eq!(look.view["things"][0]["id"], THING);
  let signed = ni.app_sign("https://market.test", &look.id).await.unwrap();
  assert_eq!(signed.view, look.view);
  let signed = {
    let purchase = Psbt::deserialize(&signed.psbts[0]).unwrap();
    assert_eq!(
      signed.txid,
      Some(purchase.unsigned_tx.compute_txid().to_string())
    );
    signed.psbts
  };
  // the wallet's three coins carry its signature; the seller's is the seller's to sign
  let signed = Psbt::deserialize(&signed[0]).unwrap();
  let keyed = signed
    .inputs
    .iter()
    .map(|input| input.tap_key_sig.is_some() || input.final_script_witness.is_some())
    .collect::<Vec<bool>>();
  assert_eq!(keyed, [true, true, false, true]);
  // signed once
  assert!(matches!(
    ni.app_sign("https://market.test", &look.id).await,
    Err(Error::UnknownPlan(_))
  ));
  // its coins are the app's to send now: one coin of money is left, too few to buy with again
  let purse = ni.app_purse(1_000).await.unwrap();
  assert_eq!((purse.ready, purse.short), (false, Some("held")));
  // and its change address is used: the next spend's change goes past it
  assert_eq!(
    ni.app_purse(1_000).await.unwrap().change,
    wallet(0).change(1).address
  );
}

#[tokio::test]
async fn a_purchase_whose_chain_moved_on_since_it_was_shown_isnt_signed() {
  let fake = Arc::new(Fake {
    coins: 4,
    skip: 0,
    waiting: 0,
    moved: false.into(),
  });
  let ni = ni_on(fake.clone(), Arc::new(MemStore::new()), clock());
  let (psbts, intent) = a_purchase();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  assert_eq!(look.view["refused"], Value::Null, "{}", look.view);
  // the seller's thing went elsewhere before the press
  fake.moved.store(true, Ordering::Relaxed);
  assert!(ni.app_sign("https://market.test", &look.id).await.is_err());
  assert!(ni.app_purse(1_000).await.unwrap().ready);
}

#[tokio::test]
async fn coins_held_for_one_purchase_are_never_signed_for_another_until_released() {
  let ni = ni(4, Arc::new(MemStore::new()), clock());
  let (psbts, intent) = a_purchase();
  let txid = Psbt::deserialize(&psbts[0])
    .unwrap()
    .unsigned_tx
    .compute_txid()
    .to_string();
  let first = ni
    .app_look("https://market.test", psbts.clone(), intent.clone())
    .await
    .unwrap();
  ni.app_sign("https://market.test", &first.id).await.unwrap();
  // the same coins, in another purchase: the page kept an old purse
  let (mut other, _) = takes_and_gives_nothing();
  let mut tx = Psbt::deserialize(&psbts[0]).unwrap().unsigned_tx;
  tx.output[3].value = Amount::from_sat(248_000);
  other[0] = Psbt::from_unsigned_tx(tx).unwrap().serialize();
  let intent = json!({ "buy": { "get": [THING], "pay": 52_000 } });
  let second = ni
    .app_look("https://market.test", other.clone(), intent.clone())
    .await
    .unwrap();
  let refused = second.view["refused"].as_str().unwrap();
  assert!(refused.contains("held for a purchase"), "{refused}");
  assert!(matches!(
    ni.app_sign("https://market.test", &second.id).await,
    Err(Error::Refused(_))
  ));
  // the app says the first didn't go out: only that app can say so, and then the coins are the wallet's again
  assert!(!ni.app_release("https://other.test", &txid).await.unwrap());
  assert!(ni.app_release("https://market.test", &txid).await.unwrap());
  assert_eq!(ni.balance().await.unwrap().held, 0);
  let again = ni
    .app_look("https://market.test", other, intent)
    .await
    .unwrap();
  assert_eq!(again.view["refused"], Value::Null, "{}", again.view);
}

#[tokio::test]
async fn on_mainnet_an_app_is_answered_within_the_owners_caps() {
  NET.with(|net| net.set(Network::Mainnet));
  let ni = ni(4, Arc::new(MemStore::new()), clock());
  let w = wallet(0);
  assert!(
    w.receive(0).address.starts_with("ltc1p"),
    "{}",
    w.receive(0).address
  );
  let limits = ni.app_limits().unwrap();
  assert_eq!((limits.most_fee, limits.most_move_fee), (20_000, 1_000));
  // coins, a key to sell under and a purchase looked at, all on mainnet's own addresses
  let purse = ni.app_purse(50_000).await.unwrap();
  assert!(purse.ready, "{purse:?}");
  assert_eq!(purse.to, w.receive(1).address);
  let seller = ni.app_seller(None).await.unwrap();
  assert!(seller.to.starts_with("ltc1"), "{seller:?}");
  let (psbts, intent) = a_purchase();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  assert_eq!(look.view["refused"], Value::Null, "{}", look.view);
  assert_eq!(look.view["amount"], 51_000);
  // and one that takes money and brings nothing back is refused there as anywhere
  let (psbts, intent) = takes_and_gives_nothing();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  assert_ne!(look.view["refused"], Value::Null, "{}", look.view);
}

#[tokio::test]
async fn getting_ready_to_buy_sets_two_small_coins_aside_in_the_wallet_itself() {
  // 400,000 litoshis in two coins: enough for the price, too few coins
  let fake = Arc::new(Fake {
    coins: 2,
    skip: 2,
    waiting: 0,
    moved: false.into(),
  });
  let large = ni_on(fake, Arc::new(MemStore::new()), clock());
  let w = wallet(0);
  let plan = large.app_ready(50_000, &Options::default()).await.unwrap();
  let tx = &plan.txs[0];
  // the two small coins, each the least the network relays to the wallet's own address, and the change: all its own
  let each = dust_limit(&script_for(&w.receive(0).address, Network::Regtest).unwrap());
  let small = tx
    .outputs
    .iter()
    .filter(|out| out.address == w.receive(0).address && out.value == each)
    .count();
  assert_eq!(small, 2);
  assert_eq!(tx.outputs.len(), 3);
  // the change to its own change address (the payment, then the change, then the second coin)
  assert_eq!(tx.outputs[1].address, w.change(0).address);
  assert!(plan.fees.network > 0);
  // a wallet that is ready already, or short of money, is never asked to pay for it
  let ready = ni_on(
    Arc::new(Fake {
      coins: 4,
      skip: 0,
      waiting: 0,
      moved: false.into(),
    }),
    Arc::new(MemStore::new()),
    clock(),
  );
  assert!(matches!(
    ready.app_ready(50_000, &Options::default()).await,
    Err(Error::Invalid(_))
  ));
  let small_wallet = ni(2, Arc::new(MemStore::new()), clock());
  assert!(matches!(
    small_wallet.app_ready(1_000, &Options::default()).await,
    Err(Error::Invalid(_))
  ));
  // and enough to buy, but not once the two are made and the network is paid
  assert!(matches!(
    large.app_ready(379_000, &Options::default()).await,
    Err(Error::Invalid(_))
  ));
}

#[tokio::test]
async fn money_of_its_own_on_its_way_is_waited_for_not_made_again() {
  // three coins, the largest not in a block yet: ready in a few minutes, and nothing more to make
  let fake = Arc::new(Fake {
    coins: 3,
    skip: 1,
    waiting: 1,
    moved: false.into(),
  });
  let soon = ni_on(fake, Arc::new(MemStore::new()), clock());
  let purse = soon.app_purse(50_000).await.unwrap();
  assert_eq!(purse.short, Some("confirming"));
  assert!(matches!(
    soon.app_ready(50_000, &Options::default()).await,
    Err(Error::Invalid(_))
  ));
}

#[tokio::test]
async fn a_coin_the_user_froze_is_never_signed_into_an_apps_purchase() {
  let ni = ni(4, Arc::new(MemStore::new()), clock());
  // the purchase pays with the 300,000 coin, which the user froze (a coin to keep, or one holding what no index sees)
  ni.freeze(&outpoint("aa", 3), true).unwrap();
  let (psbts, intent) = a_purchase();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  let refused = look.view["refused"].as_str().unwrap_or_default();
  assert!(refused.contains("frozen"), "{}", look.view);
  assert!(matches!(
    ni.app_sign("https://market.test", &look.id).await,
    Err(Error::Refused(_))
  ));
  // thawed, the same purchase is the wallet's to sign
  ni.freeze(&outpoint("aa", 3), false).unwrap();
  let (psbts, intent) = a_purchase();
  let look = ni
    .app_look("https://market.test", psbts, intent)
    .await
    .unwrap();
  assert_eq!(look.view["refused"], Value::Null, "{}", look.view);
}

#[tokio::test]
async fn a_frozen_or_held_coin_picked_by_hand_pays_for_nothing() {
  let store = Arc::new(MemStore::new());
  let ni = ni(4, store.clone(), clock());
  let to = wallet(1).receive(0).address;
  let picked = |coin: &str| Options {
    coins: Some(vec![coin.to_string()]),
    ..Options::default()
  };
  // frozen by the user: no plan spends it, picked or not (an agent's `coins` included), until it is thawed
  ni.freeze(&outpoint("aa", 3), true).unwrap();
  let refused = ni
    .plan_send(
      &to,
      ni_core::send::Amount::Lit(50_000),
      &picked(&outpoint("aa", 3)),
    )
    .await;
  assert!(matches!(refused, Err(Error::Invalid(_))), "{refused:?}");
  ni.freeze(&outpoint("aa", 3), false).unwrap();
  ni.plan_send(
    &to,
    ni_core::send::Amount::Lit(50_000),
    &picked(&outpoint("aa", 3)),
  )
  .await
  .unwrap();
  // held for a purchase this wallet signed: the app may be sending it, so a spend of the wallet's own would race it
  let held = json!({ "regtest": { "held": [{ "txid": "ab".repeat(32), "coins": [outpoint("aa", 2)],
    "untilMs": NOW + 30 * 60 * 1000 }], "sales": [] } });
  store
    .write("apps.json", &serde_json::to_vec(&held).unwrap())
    .unwrap();
  let refused = ni
    .plan_send(
      &to,
      ni_core::send::Amount::Lit(50_000),
      &picked(&outpoint("aa", 2)),
    )
    .await;
  assert!(matches!(refused, Err(Error::Invalid(_))), "{refused:?}");
}

#[tokio::test]
async fn an_inscription_whose_output_holds_runes_too_is_never_sent_with_them() {
  let ni = ni(4, Arc::new(MemStore::new()), clock());
  let to = wallet(1).receive(0).address;
  // alone on its output, it goes as always
  ni.plan_name_transfer(REGISTRATION, &to, &Options::default())
    .await
    .unwrap();
  // with runes on the same output, the send would take them to the recipient too (input 0, no runestone: output 0),
  // which ord's wallet refuses ("runic outpoints may not be sent by satpoint") and so does this one
  RUNIC.with(|runic| runic.set(true));
  let sent = ni
    .plan_name_transfer(REGISTRATION, &to, &Options::default())
    .await;
  assert!(matches!(sent, Err(Error::Invalid(_))), "{sent:?}");
  // where the mirror has no rune index (mainnet's) and only the rune server knows them, the same
  RUNE_SERVER.with(|server| server.set(true));
  let ni = ni_on(
    Arc::new(Fake {
      coins: 4,
      skip: 0,
      waiting: 0,
      moved: false.into(),
    }),
    Arc::new(MemStore::new()),
    clock(),
  );
  let sent = ni
    .plan_name_transfer(REGISTRATION, &to, &Options::default())
    .await;
  assert!(matches!(sent, Err(Error::Invalid(_))), "{sent:?}");
  // and with none on it, by the rune server's word, it goes
  RUNIC.with(|runic| runic.set(false));
  ni.plan_name_transfer(REGISTRATION, &to, &Options::default())
    .await
    .unwrap();
}
