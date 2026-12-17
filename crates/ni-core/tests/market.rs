// The Market's plans (market.rs) against a fake Market that answers in the real API's shapes, over a fake mirror:
// a purchase laid out as the Market lays one out (the seller's move into its sale box, then the purchase), judged,
// planned, confirmed and handed back; a sale put up and stopped; and what is refused, at the plan and at the confirm:
// a purchase that takes more than it says, a price other than the one asked, a plan changed after it was made, a
// chain that moved on. An agent's market plan waits for the user by default. An LTC-20 transfer is listed by its coin
// and price alone and taken off with a fee, checked against a fake index; one that isn't what it says is refused. A
// lot of runes is put up by its coin, stopped, and bought by a swap that follows the runes by its runestone; a lot
// whose terms pay someone else, or a swap that brings other runes than it says, is refused.

use {
  async_trait::async_trait,
  bitcoin::{
    Amount, OutPoint, Psbt, ScriptBuf, Sequence, TapSighashType, Transaction, TxIn, TxOut, Witness,
    XOnlyPublicKey, absolute::LockTime, psbt::PsbtSighashType, transaction::Version,
  },
  ni_core::{
    Endpoints, Error, Network,
    address::script_for,
    allowance::{Allowance, Mode, Policy},
    config::set_config,
    cosign::Cosigned,
    http::{Http, Request, Response},
    keys::{Wallet, WalletOptions},
    market::Swap,
    ni::{AgentConfirm, Ni, NiOptions, Options},
    plan::{InputKind, OpState, OutputKind, PlanKind},
    store::{Clock, MemStore},
  },
  serde_json::{Value, json},
  std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering},
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORD: &str = "http://ord.test";
const MARKET: &str = "http://market.test";
const ESPLORA: &str = "http://esplora.test/api";
/// alice.ltc's registration, at the wallet's inscription address
const REGISTRATION: &str = "ddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddi0";
/// a thing somebody else holds, for sale at 50,000 litoshis
const THING: &str = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeei0";
const PRICE: u64 = 50_000;
/// an LTC-20 transfer of 120 nosh waiting at the wallet's inscription address, on its own genesis output
const TRANSFER: &str = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffi0";
/// what the fake Market takes out of a transfer's coin to end its listing
const CANCEL_FEE: u64 = 222;
/// the Market's network fee for a purchase, and what the seller's move into its box gives the network
const NETWORK: u64 = 1_000;
const MOVE_FEE: u64 = 200;
/// a rune with two decimals; the wallet holds a lot of 2,500.00 of it at its inscription address, and somebody else
/// has one of 1,000.00 for sale at LOT_PRICE
const RUNE: &str = "NOSHI•LOT•RUNE";
const LOT_PRICE: u64 = 80_000;

fn wallet(account: u32) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

/// The Market's co-signing key.
fn cosigner() -> XOnlyPublicKey {
  wallet(2).receive(0).pubkey.parse().unwrap()
}

/// The sale box of the wallet's key for alice.ltc's address and the Market's, as an address.
fn sale_box() -> String {
  let cosigned = Cosigned {
    owner: wallet(0).receive(1).pubkey.parse().unwrap(),
    cosigner: cosigner(),
  };
  ni_core::address::address_of(&cosigned.script(), Network::Regtest).unwrap()
}

fn outpoint(byte: &str, vout: u32) -> String {
  format!("{}:{vout}", byte.repeat(32))
}

/// The wallet's money at receive(0), smallest first.
fn money() -> Vec<(String, u64)> {
  vec![
    (outpoint("aa", 0), 5_000),
    (outpoint("aa", 1), 6_000),
    (outpoint("aa", 2), 100_000),
    (outpoint("aa", 3), 300_000),
  ]
}

fn value_of(at: &str) -> u64 {
  money()
    .into_iter()
    .find(|(outpoint, _)| outpoint == at)
    .map_or(0, |(_, value)| value)
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

fn refusal(why: &str) -> Response {
  Response {
    status: 400,
    headers: vec![],
    body: serde_json::to_vec(&json!({ "error": why })).unwrap(),
  }
}

fn output(outpoint: &str, value: u64, address: &str, inscriptions: Value) -> Value {
  let script = script_for(address, Network::Regtest)
    .unwrap()
    .to_hex_string();
  json!({ "address": address, "confirmations": 3, "indexed": true, "inscriptions": inscriptions,
    "outpoint": outpoint, "runes": {}, "spent": false, "script_pubkey": script,
    "transaction": outpoint.split(':').next(), "value": value })
}

/// An output holding `amount` of RUNE, in its smallest unit.
fn runic(mut output: Value, amount: u128) -> Value {
  output["runes"] = json!({ RUNE: { "amount": amount, "divisibility": 2, "symbol": "¤" } });
  output
}

fn spend(at: OutPoint) -> TxIn {
  TxIn {
    previous_output: at,
    script_sig: ScriptBuf::new(),
    sequence: Sequence::ENABLE_RBF_NO_LOCKTIME,
    witness: Witness::new(),
  }
}

fn pay(value: u64, address: &str) -> TxOut {
  TxOut {
    value: Amount::from_sat(value),
    script_pubkey: script_for(address, Network::Regtest).unwrap(),
  }
}

fn tx(inputs: Vec<OutPoint>, outputs: Vec<TxOut>) -> Transaction {
  Transaction {
    version: Version::TWO,
    lock_time: LockTime::ZERO,
    input: inputs.into_iter().map(spend).collect(),
    output: outputs,
  }
}

fn base64(tx: &Transaction) -> String {
  use base64::Engine;
  base64::engine::general_purpose::STANDARD
    .encode(Psbt::from_unsigned_tx(tx.clone()).unwrap().serialize())
}

fn psbt(text: &Value) -> Psbt {
  use base64::Engine;
  Psbt::deserialize(
    &base64::engine::general_purpose::STANDARD
      .decode(text.as_str().unwrap())
      .unwrap(),
  )
  .unwrap()
}

/// What the fake Market does wrong, when it does.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Wrong {
  Nothing,
  /// the purchase pays the seller 5,000 more than the quote says, out of the wallet's change
  Overpays,
  /// it says no when the purchase comes back
  RefusesTheBuy,
  /// an LTC-20 listing it lays out pays the price to someone else
  ListsToSomeoneElse,
  /// an LTC-20 listing's end it lays out takes more than a move may out of the transfer's coin
  CancelTakesTooMuch,
  /// a lot's terms pay the price to someone else
  LotPaysSomeoneElse,
  /// a swap says it brings 2,000.00 of the rune, and the lot holds 1,000.00
  SwapSaysMore,
  /// a swap's runestone sends the runes to the seller's payout, not to the buyer
  SwapRunesElsewhere,
}

struct Fake {
  wrong: Wrong,
  /// the seller's thing has gone elsewhere since
  moved: AtomicBool,
  /// every POST to the Market: its path and its body
  posts: Mutex<Vec<(String, Value)>>,
  /// the terms of the sale put up, for the stop's quote
  terms: Mutex<Option<String>>,
  /// alice.ltc waits in its sale box after a purchase that died (its move is in a block)
  boxed: AtomicBool,
  /// where the move of the sale put up puts it: the box's coin
  placed: Mutex<String>,
  /// the Market doesn't answer
  gone: AtomicBool,
  /// the lots of runes are on the chain
  lots: AtomicBool,
  /// what was sent through the esplora API, which takes each and loses its answer (a gateway timing out)
  sent: Mutex<Vec<String>>,
}

impl Fake {
  fn new(wrong: Wrong) -> Arc<Self> {
    Arc::new(Self {
      wrong,
      moved: false.into(),
      posts: Mutex::new(Vec::new()),
      terms: Mutex::new(None),
      boxed: false.into(),
      placed: Mutex::new(outpoint("bb", 0)),
      gone: false.into(),
      lots: false.into(),
      sent: Mutex::new(Vec::new()),
    })
  }

  fn posted(&self, path: &str) -> Vec<Value> {
    self
      .posts
      .lock()
      .unwrap()
      .iter()
      .filter(|(at, _)| at == path)
      .map(|(_, body)| body.clone())
      .collect()
  }

  fn outputs(&self) -> Vec<Value> {
    let w = wallet(0);
    let (receive, things) = (w.receive(0).address, w.receive(1).address);
    let mut all = money()
      .into_iter()
      .map(|(at, value)| output(&at, value, &receive, json!([])))
      .collect::<Vec<Value>>();
    let mut registration = output(&outpoint("dd", 0), 10_000, &things, json!([REGISTRATION]));
    if self.boxed.load(Ordering::Relaxed) {
      registration["spent"] = true.into();
      let placed = self.placed.lock().unwrap().clone();
      all.push(output(&placed, 9_778, &sale_box(), json!([REGISTRATION])));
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
    all.push(output(
      &outpoint("ff", 0),
      10_000,
      &things,
      json!([TRANSFER]),
    ));
    if self.lots.load(Ordering::Relaxed) {
      all.push(runic(
        output(&outpoint("c1", 0), 10_000, &things, json!([])),
        250_000,
      ));
      all.push(runic(
        output(
          &outpoint("c2", 0),
          10_000,
          &wallet(1).receive(1).address,
          json!([]),
        ),
        100_000,
      ));
    }
    all
  }

  /// POST /api/quote/sell-lot: as for a thing, the lot's move into the sale box, the terms that pay the seller the
  /// price less 2%, and the way back; the sale of the rune the coin holds.
  fn quote_sell_lot(&self, body: &Value) -> Response {
    if body["outpoint"] != outpoint("c1", 0) {
      return refusal("That is not a lot of yours.");
    }
    let price = body["price"].as_u64().unwrap();
    let key = body["seller"]["key"].as_str().unwrap();
    let to = match self.wrong {
      Wrong::LotPaysSomeoneElse => wallet(2).receive(0).address,
      _ => body["seller"]["to"].as_str().unwrap().to_string(),
    };
    let cosigned = Cosigned {
      owner: key.parse().unwrap(),
      cosigner: cosigner(),
    };
    let moves = tx(
      vec![outpoint("c1", 0).parse().unwrap()],
      vec![TxOut {
        value: Amount::from_sat(9_778),
        script_pubkey: cosigned.script(),
      }],
    );
    let placed = OutPoint::new(moves.compute_txid(), 0);
    let market = price * 200 / 10_000;
    let terms = tx(vec![placed], vec![pay(price - market, &to)]);
    let back = tx(
      vec![placed],
      vec![pay(9_556, &wallet(0).receive(1).address)],
    );
    *self.terms.lock().unwrap() = Some(terms.compute_txid().to_string());
    let mut asking = Psbt::from_unsigned_tx(terms).unwrap();
    asking.inputs[0].sighash_type = Some(PsbtSighashType::from(
      TapSighashType::SinglePlusAnyoneCanPay,
    ));
    use base64::Engine;
    let asking = base64::engine::general_purpose::STANDARD.encode(asking.serialize());
    ok(json!({
      "psbts": [base64(&moves), asking, base64(&back)],
      "intent": { "sell": { "give": [], "runes": [{ "rune": RUNE, "amount": "250000" }],
        "receive": price - market, "cosigner": cosigner().to_string() } },
      "price": price, "payout": price - market, "market": market, "rate": 200,
    }))
  }

  /// POST /api/quote/swap: somebody else's lot, the seller's move into its box first, then the purchase as the
  /// Market lays one out for lots: the box, then the buyer's coins; the seller's payout beside its box, the runes to
  /// the buyer on a coin as large as the lot's was, the Market's fee, the change, and a runestone that points at the
  /// buyer's output. Its network part counts the refill of what the move took, as the Market's does.
  fn quote_swap(&self, body: &Value) -> Response {
    if body["rune"] != RUNE {
      return refusal("Nobody sells that here.");
    }
    let purse = &body["purse"];
    assert_eq!(
      purse["front"],
      json!([]),
      "a purchase of lots puts no coins in front"
    );
    let funds = purse["funds"]
      .as_array()
      .unwrap()
      .iter()
      .map(|at| at.as_str().unwrap().to_string())
      .collect::<Vec<String>>();
    let (to, change) = (
      purse["to"].as_str().unwrap(),
      purse["change"].as_str().unwrap(),
    );
    let seller = wallet(1);
    let cosigned = Cosigned {
      owner: seller.receive(1).pubkey.parse().unwrap(),
      cosigner: cosigner(),
    };
    let moves = tx(
      vec![outpoint("c2", 0).parse().unwrap()],
      vec![TxOut {
        value: Amount::from_sat(10_000 - MOVE_FEE),
        script_pubkey: cosigned.script(),
      }],
    );
    let market = LOT_PRICE * 200 / 10_000;
    let paying = funds.iter().map(|at| value_of(at)).sum::<u64>();
    let mut inputs = vec![OutPoint::new(moves.compute_txid(), 0)];
    inputs.extend(funds.iter().map(|at| at.parse::<OutPoint>().unwrap()));
    let pointer = match self.wrong {
      Wrong::SwapRunesElsewhere => 0,
      _ => 1,
    };
    let purchase = tx(
      inputs,
      vec![
        pay(LOT_PRICE - market, &seller.receive(0).address),
        pay(10_000, to),
        pay(market, &wallet(2).receive(0).address),
        pay(paying - LOT_PRICE - NETWORK - MOVE_FEE, change),
        TxOut {
          value: Amount::ZERO,
          script_pubkey: ordinals::Runestone {
            pointer: Some(pointer),
            ..ordinals::Runestone::default()
          }
          .encipher(),
        },
      ],
    );
    let amount = match self.wrong {
      Wrong::SwapSaysMore => "200000",
      _ => "100000",
    };
    let network = NETWORK + MOVE_FEE;
    ok(json!({
      "psbts": [base64(&moves), base64(&purchase)],
      "intent": { "buy": { "get": [], "runes": [{ "rune": RUNE, "amount": amount }], "pay": LOT_PRICE + network } },
      "lots": [outpoint("c2", 0)], "price": LOT_PRICE, "network": network, "total": LOT_PRICE + network,
      "amount": amount, "rune": RUNE,
    }))
  }

  /// POST /api/ltc20/quote/list: the transfer's coin and the seller's payout alone, SIGHASH_SINGLE|ANYONECANPAY.
  fn quote_list_ltc20(&self, body: &Value) -> Response {
    if body["outpoint"] != outpoint("ff", 0) {
      return refusal("No transfer waits there.");
    }
    let price = body["price"].as_u64().unwrap();
    let market = price * 200 / 10_000;
    let to = match self.wrong {
      Wrong::ListsToSomeoneElse => wallet(2).receive(0).address,
      _ => body["seller"]["to"].as_str().unwrap().to_string(),
    };
    let listing = tx(
      vec![outpoint("ff", 0).parse().unwrap()],
      vec![pay(price - market, &to)],
    );
    let mut asking = Psbt::from_unsigned_tx(listing).unwrap();
    asking.inputs[0].sighash_type = Some(PsbtSighashType::from(
      TapSighashType::SinglePlusAnyoneCanPay,
    ));
    use base64::Engine;
    let asking = base64::engine::general_purpose::STANDARD.encode(asking.serialize());
    ok(json!({
      "psbts": [asking],
      "intent": { "list": { "give": [TRANSFER], "receive": price - market, "ltc20": { "tick": "nosh", "amount": "120" } } },
      "price": price, "payout": price - market, "market": market, "rate": 200,
    }))
  }

  /// POST /api/ltc20/quote/cancel: the transfer's coin back to its own address, less the network's fee.
  fn quote_cancel_ltc20(&self) -> Response {
    let things = wallet(0).receive(1).address;
    let fee = match self.wrong {
      Wrong::CancelTakesTooMuch => 5_000,
      _ => CANCEL_FEE,
    };
    let cancel = tx(
      vec![outpoint("ff", 0).parse().unwrap()],
      vec![pay(10_000 - fee, &things)],
    );
    ok(json!({
      "psbts": [base64(&cancel)],
      "intent": { "cancel": { "give": [TRANSFER], "to": things, "fee": fee, "ltc20": { "tick": "nosh", "amount": "120" } } },
      "fee": fee, "tick": "nosh", "amount": "120",
    }))
  }

  /// POST /api/quote/buy: the seller's move into its sale box, then the purchase, laid out as the Market lays one out:
  /// the two small coins, the box, the money; the small ones back merged, the thing to `to` with the postage it had
  /// before its move (the buyer refills what the move took), the seller and the Market paid, the change back. Its
  /// network part counts the refill with the purchase's own fee, as the Market's does.
  fn quote_buy(&self, body: &Value) -> Response {
    if body["id"] != THING {
      return refusal("That is not for sale.");
    }
    let purse = &body["purse"];
    let coins = |key: &str| {
      purse[key]
        .as_array()
        .unwrap()
        .iter()
        .map(|at| at.as_str().unwrap().to_string())
        .collect::<Vec<String>>()
    };
    let (front, funds) = (coins("front"), coins("funds"));
    let (to, change) = (
      purse["to"].as_str().unwrap(),
      purse["change"].as_str().unwrap(),
    );
    let seller = wallet(1);
    let cosigned = Cosigned {
      owner: seller.receive(1).pubkey.parse().unwrap(),
      cosigner: cosigner(),
    };
    let moves = tx(
      vec![outpoint("ee", 0).parse().unwrap()],
      vec![TxOut {
        value: Amount::from_sat(10_000 - MOVE_FEE),
        script_pubkey: cosigned.script(),
      }],
    );
    let market = PRICE * 200 / 10_000;
    let fronts = front.iter().map(|at| value_of(at)).sum::<u64>();
    let paying = funds.iter().map(|at| value_of(at)).sum::<u64>();
    let extra = if self.wrong == Wrong::Overpays {
      5_000
    } else {
      0
    };
    let mut inputs = front
      .iter()
      .map(|at| at.parse::<OutPoint>().unwrap())
      .collect::<Vec<OutPoint>>();
    inputs.push(OutPoint::new(moves.compute_txid(), 0));
    inputs.extend(funds.iter().map(|at| at.parse::<OutPoint>().unwrap()));
    let purchase = tx(
      inputs,
      vec![
        pay(fronts, change),
        pay(10_000, to),
        pay(PRICE - market + extra, &seller.receive(0).address),
        pay(market, &wallet(2).receive(0).address),
        pay(paying - PRICE - NETWORK - MOVE_FEE - extra, change),
      ],
    );
    let network = NETWORK + MOVE_FEE;
    ok(json!({
      "psbts": [base64(&moves), base64(&purchase)],
      "intent": { "buy": { "get": [THING], "pay": PRICE + network } },
      "price": PRICE, "network": network, "total": PRICE + network, "seller": PRICE - market, "market": market,
    }))
  }

  /// POST /api/quote/sell: the move of the thing into the sale box of the seller's key and the Market's, the terms
  /// that pay the seller the price less 2%, and the way back.
  fn quote_sell(&self, body: &Value) -> Response {
    let price = body["price"].as_u64().unwrap();
    let key = body["seller"]["key"].as_str().unwrap();
    let to = body["seller"]["to"].as_str().unwrap();
    let cosigned = Cosigned {
      owner: key.parse().unwrap(),
      cosigner: cosigner(),
    };
    let moves = tx(
      vec![outpoint("dd", 0).parse().unwrap()],
      vec![TxOut {
        value: Amount::from_sat(9_778),
        script_pubkey: cosigned.script(),
      }],
    );
    let placed = OutPoint::new(moves.compute_txid(), 0);
    *self.placed.lock().unwrap() = placed.to_string();
    let market = price * 200 / 10_000;
    let terms = tx(vec![placed], vec![pay(price - market, to)]);
    let back = tx(
      vec![placed],
      vec![pay(9_556, &wallet(0).receive(1).address)],
    );
    *self.terms.lock().unwrap() = Some(terms.compute_txid().to_string());
    let mut asking = Psbt::from_unsigned_tx(terms).unwrap();
    asking.inputs[0].sighash_type = Some(PsbtSighashType::from(
      TapSighashType::SinglePlusAnyoneCanPay,
    ));
    use base64::Engine;
    let asking = base64::engine::general_purpose::STANDARD.encode(asking.serialize());
    ok(json!({
      "psbts": [base64(&moves), asking, base64(&back)],
      "intent": { "sell": { "give": [body["id"]], "receive": price - market, "cosigner": cosigner().to_string() } },
      "price": price, "payout": price - market, "market": market, "rate": 200,
    }))
  }

  fn market(&self, request: &Request) -> Response {
    if self.gone.load(Ordering::Relaxed) {
      return Response {
        status: 503,
        headers: vec![],
        body: b"down".to_vec(),
      };
    }
    let path = request.url.strip_prefix(MARKET).unwrap();
    let body = request
      .body
      .as_ref()
      .map(|body| serde_json::from_slice::<Value>(body).unwrap())
      .unwrap_or(Value::Null);
    if !body.is_null() {
      self
        .posts
        .lock()
        .unwrap()
        .push((path.to_string(), body.clone()));
    }
    match path {
      "/api/market" => ok(
        json!({ "chain": "litecoin", "network": "regtest", "rate": 200, "most": 1000,
        "cosigner": cosigner().to_string() }),
      ),
      "/api/quote/buy" => self.quote_buy(&body),
      "/api/buy" if self.wrong == Wrong::RefusesTheBuy => {
        refusal("It didn't go through, and nothing was paid: the node said no.")
      }
      "/api/buy" => {
        let purchase = psbt(body["psbts"].as_array().unwrap().last().unwrap());
        ok(json!({ "txid": purchase.unsigned_tx.compute_txid().to_string() }))
      }
      "/api/quote/sell" => self.quote_sell(&body),
      "/api/sell" => ok(json!({})),
      "/api/quote/stop" => match self.terms.lock().unwrap().clone() {
        // the listing's id, which the stop request names beside the terms (cosign.rs, withdrawal)
        Some(terms) => ok(
          json!({ "terms": terms, "listing": "ab".repeat(32), "address": wallet(0).receive(1).address }),
        ),
        None => refusal("That is not for sale."),
      },
      "/api/stop" => ok(json!({ "stopped": true })),
      "/api/ltc20/quote/list" => self.quote_list_ltc20(&body),
      "/api/ltc20/list" => ok(json!({ "listed": true, "listing": "cd".repeat(32) })),
      "/api/ltc20/quote/cancel" => self.quote_cancel_ltc20(),
      "/api/ltc20/cancel" => {
        let cancel = psbt(&body["psbts"][0]);
        ok(json!({ "txid": cancel.unsigned_tx.compute_txid().to_string() }))
      }
      "/api/quote/sell-lot" => self.quote_sell_lot(&body),
      "/api/sell-lot" => ok(json!({ "listed": true, "listing": "ef".repeat(32) })),
      "/api/quote/swap" => self.quote_swap(&body),
      "/api/swap" => {
        let purchase = psbt(body["psbts"].as_array().unwrap().last().unwrap());
        ok(json!({ "txid": purchase.unsigned_tx.compute_txid().to_string() }))
      }
      _ => Response {
        status: 404,
        headers: vec![],
        body: br#"{"error":"There is nothing here."}"#.to_vec(),
      },
    }
  }
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    if request.url.starts_with(MARKET) {
      return Ok(self.market(&request));
    }
    let url = request.url.as_str();
    if url == format!("{ESPLORA}/tx") {
      let hex = String::from_utf8(request.body.clone().unwrap()).unwrap();
      self.sent.lock().unwrap().push(hex);
      return Ok(Response {
        status: 504,
        headers: vec![],
        body: b"gateway timeout".to_vec(),
      });
    }
    if let Some(txid) = url
      .strip_prefix(&format!("{ESPLORA}/tx/"))
      .map(|rest| rest.strip_suffix("/status").unwrap_or(rest))
    {
      let known = self.sent.lock().unwrap().iter().any(|hex| {
        bitcoin::consensus::encode::deserialize_hex::<Transaction>(hex)
          .unwrap()
          .compute_txid()
          .to_string()
          == txid
      });
      return Ok(match known {
        true if !url.ends_with("/status") => ok(json!({"txid":txid,"status":{"confirmed":false}})),
        true => ok(json!({ "confirmed": false })),
        false => Response {
          status: 404,
          headers: vec![],
          body: b"Transaction not found".to_vec(),
        },
      });
    }
    if url == format!("{ESPLORA}/blocks/tip/height") {
      return Ok(Response {
        status: 200,
        headers: vec![],
        body: b"100".to_vec(),
      });
    }
    let all = self.outputs();
    if let Some(rest) = url.strip_prefix(&format!("{ORD}/outputs/")) {
      let (address, kind) = rest.split_once("?type=").unwrap();
      let listed = all
        .iter()
        .filter(|o| o["address"] == address)
        .filter(|o| {
          kind != "cardinal"
            || (o["inscriptions"].as_array().unwrap().is_empty()
              && o["runes"].as_object().unwrap().is_empty())
        })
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
    if url == format!("{ORD}/inscription/{REGISTRATION}") {
      let (address, at) = match self.boxed.load(Ordering::Relaxed) {
        true => (sale_box(), self.placed.lock().unwrap().clone()),
        false => (wallet(0).receive(1).address, outpoint("dd", 0)),
      };
      return Ok(ok(
        json!({ "id": REGISTRATION, "address": address, "satpoint": format!("{at}:0"), "value": 10_000,
        "height": 90, "number": 7 }),
      ));
    }
    if url == format!("{ORD}/inscription/{THING}") {
      return Ok(ok(
        json!({ "id": THING, "address": wallet(1).receive(1).address,
        "satpoint": format!("{}:0", outpoint("ee", 0)), "value": 10_000, "height": 95, "number": 8 }),
      ));
    }
    // the index's transfer waiting on its genesis output (the fake mirror is at the same place as ord)
    if url.replace("%3A", ":") == format!("{ORD}/ni/api/ltc20-transfer/{}", outpoint("ff", 0)) {
      return Ok(ok(json!({
        "outpoint": outpoint("ff", 0), "inscription": TRANSFER, "number": 12, "tick": "nosh", "amount": "120",
        "sender": wallet(0).receive(1).address,
      })));
    }
    if url == format!("{ORD}/inscription/{TRANSFER}") {
      return Ok(ok(
        json!({ "id": TRANSFER, "address": wallet(0).receive(1).address,
        "satpoint": format!("{}:0", outpoint("ff", 0)), "value": 10_000, "height": 96, "number": 12 }),
      ));
    }
    if url.replace("%E2%80%A2", "•") == format!("{ORD}/rune/{RUNE}") {
      return Ok(ok(json!({
        "id": "100:1", "mintable": false,
        "entry": { "spaced_rune": RUNE, "divisibility": 2, "symbol": "¤", "etching": "c0".repeat(32) },
      })));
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

/// A clock that stands still.
struct Hands(AtomicU64);

#[async_trait]
impl Clock for Hands {
  fn now_ms(&self) -> u64 {
    self.0.load(Ordering::Relaxed)
  }

  async fn sleep(&self, _: u64) {}
}

const NOW: u64 = 1_793_439_667_123;

/// A wallet whose mirror counts LTC-20 too: the fake answers the index at ord's own place.
fn indexed(fake: Arc<Fake>) -> Ni {
  let store = Arc::new(MemStore::new());
  set_config(store.as_ref(), Network::Regtest, "market", MARKET).unwrap();
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      indexer: Some(ORD.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: fake,
    clock: Arc::new(Hands(AtomicU64::new(NOW))),
  })
  .unwrap();
  ni.unlock_with(wallet(0)).unwrap();
  ni
}

fn ni(fake: Arc<Fake>) -> Ni {
  sending(fake, None)
}

/// The wallet, with an esplora API to send with when `esplora` is given.
fn sending(fake: Arc<Fake>, esplora: Option<&str>) -> Ni {
  let store = Arc::new(MemStore::new());
  set_config(store.as_ref(), Network::Regtest, "market", MARKET).unwrap();
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      esplora: esplora.map(String::from),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: fake,
    clock: Arc::new(Hands(AtomicU64::new(NOW))),
  })
  .unwrap();
  ni.unlock_with(wallet(0)).unwrap();
  ni
}

#[tokio::test]
async fn a_purchase_is_judged_planned_confirmed_and_handed_to_the_market() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = ni(fake.clone());
  let plan = ni
    .plan_market_buy(THING, PRICE, &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::MarketBuy);
  // what leaves the wallet: the price, the Market's network fee and the refill of what the seller's move took out of
  // the thing's coin (it arrives with the postage it had), nothing else
  assert_eq!(
    (
      plan.fees.payment,
      plan.fees.network,
      plan.fees.postage,
      plan.fees.total
    ),
    (PRICE, NETWORK, MOVE_FEE, PRICE + NETWORK + MOVE_FEE)
  );
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("refill    200 litoshis")),
    "{:?}",
    plan.summary
  );
  // the purchase alone (the seller's move is the seller's): the wallet's three coins and the seller's box in; the
  // thing to the wallet's inscription address, the seller and the Market paid, the rest back
  let [purchase] = &plan.txs[..] else {
    panic!("one transaction: {:?}", plan.txs)
  };
  assert_eq!(purchase.fee, NETWORK);
  let kinds = purchase
    .inputs
    .iter()
    .map(|input| input.kind)
    .collect::<Vec<InputKind>>();
  assert_eq!(
    kinds,
    [
      InputKind::Coin,
      InputKind::Coin,
      InputKind::Parent,
      InputKind::Coin
    ]
  );
  let kinds = purchase
    .outputs
    .iter()
    .map(|output| output.kind)
    .collect::<Vec<OutputKind>>();
  assert_eq!(
    kinds,
    [
      OutputKind::Change,
      OutputKind::Postage,
      OutputKind::Payment,
      OutputKind::Payment,
      OutputKind::Change
    ]
  );
  assert_eq!(purchase.outputs[1].address, wallet(0).receive(1).address);
  assert!(
    plan.fee_rate > 1.0 && plan.fee_rate < 3.0,
    "{}",
    plan.fee_rate
  );
  assert!(plan.summary[0].contains("Buy"), "{:?}", plan.summary);

  // planned again from the same coins, as `noshi approve` does for an agent's plan, it is the same purchase
  let coins = purchase
    .inputs
    .iter()
    .filter(|input| input.kind == InputKind::Coin)
    .map(|input| input.outpoint.clone())
    .collect::<Vec<String>>();
  let again = ni
    .plan_market_buy(
      THING,
      PRICE,
      &Options {
        coins: Some(coins),
        ..Options::default()
      },
    )
    .await
    .unwrap();
  assert_eq!(
    (&again.fees, again.fee_rate, &again.txs),
    (&plan.fees, plan.fee_rate, &plan.txs)
  );

  let operation = ni.confirm(&again).await.unwrap();
  assert_eq!(operation.kind, PlanKind::MarketBuy);
  assert_eq!(operation.state, OpState::Revealed);
  assert_eq!(operation.txids, std::slice::from_ref(&purchase.txid));
  assert_eq!(
    operation.money.as_ref().unwrap().spent,
    PRICE + NETWORK + MOVE_FEE
  );
  // the Market got the purchase back with the wallet's signatures on its own coins, and the seller's move untouched
  let [bought] = &fake.posted("/api/buy")[..] else {
    panic!("one purchase handed over")
  };
  assert_eq!(bought["id"], THING);
  let psbts = bought["psbts"].as_array().unwrap();
  assert_eq!(psbts.len(), 2);
  let signed = psbt(&psbts[1]);
  let keyed = signed
    .inputs
    .iter()
    .map(|input| input.tap_key_sig.is_some() || input.final_script_witness.is_some())
    .collect::<Vec<bool>>();
  assert_eq!(keyed, [true, true, false, true]);
  assert!(psbt(&psbts[0]).inputs[0].tap_key_sig.is_none());
  // confirmed once
  assert!(matches!(
    ni.confirm(&again).await,
    Err(Error::UnknownPlan(_))
  ));
  assert_eq!(
    ni.operation(&again.id).unwrap().unwrap().state,
    OpState::Revealed
  );
}

#[tokio::test]
async fn a_purchase_that_takes_more_than_it_says_is_never_planned() {
  let fake = Fake::new(Wrong::Overpays);
  let ni = ni(fake.clone());
  let err = ni
    .plan_market_buy(THING, PRICE, &Options::default())
    .await
    .unwrap_err();
  assert!(matches!(err, Error::Refused(_)), "{err}");
  assert!(fake.posted("/api/buy").is_empty());
}

#[tokio::test]
async fn another_price_than_the_one_asked_is_refused() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = ni(fake.clone());
  let err = ni
    .plan_market_buy(THING, 40_000, &Options::default())
    .await
    .unwrap_err();
  assert!(err.to_string().contains("The Market asks"), "{err}");
  assert!(err.to_string().contains("nothing was signed"), "{err}");
}

#[tokio::test]
async fn a_market_plan_takes_the_markets_fee_and_nothing_of_the_wallets_own() {
  let ni = ni(Fake::new(Wrong::Nothing));
  for options in [
    Options {
      fee_rate: Some(5.0),
      ..Options::default()
    },
    Options {
      tip: Some(1_000),
      ..Options::default()
    },
    Options {
      destination: Some(wallet(1).receive(0).address),
      ..Options::default()
    },
  ] {
    let err = ni
      .plan_market_buy(THING, PRICE, &options)
      .await
      .unwrap_err();
    assert!(err.to_string().contains("leave out"), "{err}");
  }
}

#[tokio::test]
async fn a_plan_changed_after_it_was_made_or_a_chain_that_moved_on_is_refused_at_the_confirm() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = ni(fake.clone());
  let plan = ni
    .plan_market_buy(THING, PRICE, &Options::default())
    .await
    .unwrap();
  let mut changed = plan.clone();
  changed.fees.total -= 1_000;
  assert!(matches!(ni.confirm(&changed).await, Err(Error::Stale(_))));

  let plan = ni
    .plan_market_buy(THING, PRICE, &Options::default())
    .await
    .unwrap();
  // the seller's thing went elsewhere: the wallet judges again before it signs, and signs nothing
  fake.moved.store(true, Ordering::Relaxed);
  let err = ni.confirm(&plan).await.unwrap_err();
  assert!(matches!(err, Error::Refused(_) | Error::Stale(_)), "{err}");
  assert!(fake.posted("/api/buy").is_empty());
  assert!(ni.operation(&plan.id).unwrap().is_none());
}

#[tokio::test]
async fn a_purchase_the_market_turns_down_is_journaled_failed_and_its_coins_come_back() {
  let fake = Fake::new(Wrong::RefusesTheBuy);
  let ni = ni(fake.clone());
  let plan = ni
    .plan_market_buy(THING, PRICE, &Options::default())
    .await
    .unwrap();
  let err = ni.confirm(&plan).await.unwrap_err();
  assert!(err.to_string().contains("The Market says"), "{err}");
  let operation = ni.operation(&plan.id).unwrap().unwrap();
  assert_eq!(operation.state, OpState::Failed);
  // the chain says its coins are unspent, so they are the wallet's again: it can buy at once
  assert!(ni.app_purse(PRICE).await.unwrap().ready);
}

#[tokio::test]
async fn a_thing_is_put_up_for_sale_and_the_sale_stopped() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = ni(fake.clone());
  // a stop for a sale this wallet never put up
  assert!(
    ni.plan_market_stop(REGISTRATION, &Options::default())
      .await
      .is_err()
  );

  let plan = ni
    .plan_market_list(REGISTRATION, 1_000_000, &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::MarketList);
  assert!(
    plan.summary[0].starts_with("Put alice.ltc up for sale"),
    "{:?}",
    plan.summary
  );
  // nothing leaves the wallet's money; the move's fee is the thing's coin's, when it sells
  assert_eq!((plan.fees.total, plan.fees.network), (0, 222));
  assert_eq!(plan.blocks, 0);
  let [moves] = &plan.txs[..] else {
    panic!("the move: {:?}", plan.txs)
  };
  assert_eq!(moves.inputs[0].kind, InputKind::Parent);
  assert_eq!(moves.outputs[0].kind, OutputKind::Postage);
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("you get   0.00980000 LTC")),
    "{:?}",
    plan.summary
  );
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.state, OpState::Final);
  let [sold] = &fake.posted("/api/sell")[..] else {
    panic!("one sale handed over")
  };
  assert_eq!(sold["id"], REGISTRATION);
  assert_eq!(sold["price"], 1_000_000);
  assert_eq!(sold["seller"]["to"], wallet(0).receive(0).address);
  assert_eq!(sold["psbts"].as_array().unwrap().len(), 3);
  let terms = psbt(&sold["psbts"][1]);
  assert!(!terms.inputs[0].tap_script_sigs.is_empty());

  let stop = ni
    .plan_market_stop(REGISTRATION, &Options::default())
    .await
    .unwrap();
  assert_eq!(stop.kind, PlanKind::MarketStop);
  assert_eq!(stop.fees.total, 0);
  assert!(stop.txs.is_empty());
  assert_ne!(stop.id, plan.id);
  let operation = ni.confirm(&stop).await.unwrap();
  assert_eq!(operation.state, OpState::Final);
  let [stopped] = &fake.posted("/api/stop")[..] else {
    panic!("one stop handed over")
  };
  assert_eq!(stopped["request"].as_str().unwrap().len(), 128);
}

#[tokio::test]
async fn a_sale_at_more_than_the_markets_published_rate_is_refused() {
  // the Market's quote keeps 2%: a Market that publishes 1% is held to that
  struct Cheap(Arc<Fake>);
  #[async_trait]
  impl Http for Cheap {
    async fn send(&self, request: Request) -> ni_core::Result<Response> {
      if request.url == format!("{MARKET}/api/market") {
        return Ok(ok(
          json!({ "chain": "litecoin", "network": "regtest", "rate": 100, "most": 1000,
          "cosigner": cosigner().to_string() }),
        ));
      }
      self.0.send(request).await
    }
  }
  let store = Arc::new(MemStore::new());
  set_config(store.as_ref(), Network::Regtest, "market", MARKET).unwrap();
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: Arc::new(Cheap(Fake::new(Wrong::Nothing))),
    clock: Arc::new(Hands(AtomicU64::new(NOW))),
  })
  .unwrap();
  ni.unlock_with(wallet(0)).unwrap();
  let err = ni
    .plan_market_list(REGISTRATION, 1_000_000, &Options::default())
    .await
    .unwrap_err();
  assert!(err.to_string().contains("published"), "{err}");
}

#[tokio::test]
async fn an_agents_market_plan_waits_for_the_user_by_default() {
  let ni = ni(Fake::new(Wrong::Nothing));
  // an allowance that lets the agent confirm the usual kinds by itself
  ni.set_policy(&Policy {
    allowances: vec![Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: Some(10_000_000),
      kinds: None,
    }],
  })
  .unwrap();
  let plan = ni
    .plan_market_buy(THING, PRICE, &Options::default())
    .await
    .unwrap();
  match ni.confirm_as("claude", &plan).await.unwrap() {
    AgentConfirm::NeedsApproval { reason } => assert!(reason.contains("market.buy"), "{reason}"),
    other => panic!("{other:?}"),
  }
  // still there for the user
  assert!(ni.plan(&plan.id).is_some());
}

#[tokio::test]
async fn no_market_is_talked_to_until_one_is_set() {
  let store = Arc::new(MemStore::new());
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store,
    http: Fake::new(Wrong::Nothing),
    clock: Arc::new(Hands(AtomicU64::new(NOW))),
  })
  .unwrap();
  let err = ni.market_info().await.unwrap_err();
  assert!(err.to_string().contains("No Market"), "{err}");
  assert_eq!(
    ni_core::market::origin_of("https://Market.Example:443/api/").unwrap(),
    "https://market.example"
  );
}

#[tokio::test]
async fn an_ltc20_transfer_is_listed_by_its_coin_and_price_alone_and_taken_off_with_a_fee() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = indexed(fake.clone());
  let plan = ni
    .plan_market_list(TRANSFER, 96_000, &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::MarketList);
  assert!(
    plan.summary[0].starts_with("List 120 nosh on the Market"),
    "{:?}",
    plan.summary
  );
  assert_eq!(plan.fees.total, 0);
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("SIGHASH_SINGLE|ANYONECANPAY"))
  );
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.state, OpState::Final);
  let [listed] = &fake.posted("/api/ltc20/list")[..] else {
    panic!("one listing handed over")
  };
  assert_eq!(listed["outpoint"], outpoint("ff", 0));
  assert_eq!(listed["price"], 96_000);
  // signed for its coin and its payout alone, by the BIP86 key, and left for the buyer's transaction to finish
  let signed = psbt(&listed["psbts"][0]);
  let signature = signed.inputs[0]
    .tap_key_sig
    .expect("the seller's signature");
  assert_eq!(
    signature.sighash_type,
    TapSighashType::SinglePlusAnyoneCanPay
  );
  assert!(signed.inputs[0].final_script_witness.is_none());

  // taken off: the transfer back to its own address, the fee out of its own coin, said plainly
  let stop = ni
    .plan_market_stop(TRANSFER, &Options::default())
    .await
    .unwrap();
  assert_eq!(stop.kind, PlanKind::MarketStop);
  assert_eq!(
    (stop.fees.network, stop.fees.total),
    (CANCEL_FEE, CANCEL_FEE)
  );
  assert_eq!(stop.blocks, 1);
  let [cancel] = &stop.txs[..] else {
    panic!("one transaction: {:?}", stop.txs)
  };
  assert_eq!(cancel.inputs[0].kind, InputKind::Parent);
  assert_eq!(cancel.outputs[0].kind, OutputKind::Postage);
  assert!(
    stop.summary[0].starts_with("Take 120 nosh off the Market"),
    "{:?}",
    stop.summary
  );
  assert!(
    stop
      .summary
      .iter()
      .any(|line| line.contains("out of the transfer's own coin"))
  );
  let operation = ni.confirm(&stop).await.unwrap();
  assert_eq!(operation.state, OpState::Revealed);
  assert_eq!(operation.txids, vec![cancel.txid.clone()]);
  let [ended] = &fake.posted("/api/ltc20/cancel")[..] else {
    panic!("one cancel handed over")
  };
  let signed = psbt(&ended["psbts"][0]);
  assert_eq!(
    signed.inputs[0].tap_key_sig.unwrap().sighash_type,
    TapSighashType::Default
  );
}

// A thing an etching's held reveal spends (a parent of its inscription) stays where it is while the commit matures, an
// LTC-20 transfer as much as any: put up for sale, a purchase would move it, and the reveal could never go.
#[tokio::test]
async fn a_parent_an_etching_waits_on_is_never_put_up() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = indexed(fake.clone());
  let commit = outpoint("ab", 0);
  let reveal = Transaction {
    version: Version::TWO,
    lock_time: LockTime::ZERO,
    input: [commit.clone(), outpoint("dd", 0), outpoint("ff", 0)]
      .iter()
      .map(|coin| TxIn {
        previous_output: coin.parse().unwrap(),
        script_sig: ScriptBuf::new(),
        sequence: Sequence::from_height(5),
        witness: Witness::new(),
      })
      .collect(),
    output: vec![],
  };
  let leaf = json!({ "script": "", "controlBlock": "" });
  let entry = json!({
    "id": "ab".repeat(32), "created": "2026-10-31T09:41:07.123Z", "state": "committed", "kind": "etch",
    "network": "regtest",
    "commit": { "txid": "ab".repeat(32), "vout": 0, "value": 20_000, "address": wallet(0).receive(1).address,
      "tree": { "internalKey": "", "merkleRoot": "", "reveal": leaf, "recovery": leaf } },
    "reveal": { "txid": reveal.compute_txid().to_string() },
    "hex": { "reveal": bitcoin::consensus::encode::serialize_hex(&reveal) },
    "rune": "NOSHI•PARENTS•TEST",
  });
  ni_core::journal::record(ni.store(), &serde_json::from_value(entry).unwrap()).unwrap();
  for thing in [REGISTRATION, TRANSFER] {
    let listed = ni
      .plan_market_list(thing, 1_000_000, &Options::default())
      .await;
    assert!(
      matches!(&listed, Err(Error::Invalid(why)) if why.contains("a parent of the etching of NOSHI•PARENTS•TEST")),
      "{thing}: {listed:?}"
    );
  }
  assert!(fake.posted("/api/ltc20/quote/list").is_empty());
}

#[tokio::test]
async fn an_ltc20_listing_or_its_end_that_isnt_what_it_says_is_never_planned() {
  // the price paid to someone else
  let ni = indexed(Fake::new(Wrong::ListsToSomeoneElse));
  let refused = ni
    .plan_market_list(TRANSFER, 96_000, &Options::default())
    .await;
  assert!(
    matches!(&refused, Err(Error::Refused(why)) if why.contains("doesn't pay")),
    "{refused:?}"
  );
  // more out of the transfer's coin than a move may take
  let ni = indexed(Fake::new(Wrong::CancelTakesTooMuch));
  let refused = ni.plan_market_stop(TRANSFER, &Options::default()).await;
  assert!(
    matches!(&refused, Err(Error::Refused(why)) if why.contains("1000")),
    "{refused:?}"
  );
  // a page that says the transfer moves more than the index says it does
  let fake = Fake::new(Wrong::Nothing);
  let ni = indexed(fake.clone());
  let quote = fake.quote_list_ltc20(&json!({ "outpoint": outpoint("ff", 0), "price": 96_000,
    "seller": { "to": wallet(0).receive(0).address } }));
  let quote: Value = serde_json::from_slice(&quote.body).unwrap();
  use base64::Engine;
  let psbts = vec![
    base64::engine::general_purpose::STANDARD
      .decode(quote["psbts"][0].as_str().unwrap())
      .unwrap(),
  ];
  let mut said = quote["intent"].clone();
  said["list"]["ltc20"]["amount"] = json!("999");
  let look = ni.app_look(MARKET, psbts.clone(), said).await.unwrap();
  let why = look.view["refused"].as_str().unwrap_or_default();
  assert!(
    why.contains("by the index it moves 120 nosh"),
    "{}",
    look.view
  );
  // as it is, the sheet names the transfer by what it moves
  let look = ni
    .app_look(MARKET, psbts, quote["intent"].clone())
    .await
    .unwrap();
  assert_eq!(look.view["refused"], Value::Null, "{}", look.view);
  assert_eq!(look.view["things"][0]["label"], "120 nosh");
  // a name or any other inscription is no LTC-20, and goes the co-signed way
  let plan = ni
    .plan_market_list(REGISTRATION, 1_000_000, &Options::default())
    .await
    .unwrap();
  assert!(plan.summary[0].starts_with("Put"), "{:?}", plan.summary);
}

#[tokio::test]
async fn a_thing_left_in_its_sale_box_is_the_wallets_and_comes_home() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = ni(fake.clone());
  let plan = ni
    .plan_market_list(REGISTRATION, 1_000_000, &Options::default())
    .await
    .unwrap();
  ni.confirm(&plan).await.unwrap();
  // nothing waits in the box yet: it is no coin of the wallet's, and nothing comes home
  assert!(ni.coins().await.unwrap().iter().all(|coin| !coin.boxed));
  assert!(
    ni.plan_market_home(REGISTRATION, &Options::default())
      .await
      .is_err()
  );

  // a purchase died after its move was in a block: the thing waits in the box, the person's, never money
  fake.boxed.store(true, Ordering::Relaxed);
  let coins = ni.coins().await.unwrap();
  let boxed = coins
    .iter()
    .find(|coin| coin.boxed)
    .expect("the box's coin");
  assert_eq!(
    (boxed.address.as_str(), boxed.spendable),
    (sale_box().as_str(), false)
  );
  assert_eq!(boxed.inscriptions, vec![REGISTRATION.to_string()]);
  let holdings = ni.app_holdings().await.unwrap();
  assert_eq!(holdings.boxed, vec![REGISTRATION.to_string()]);
  assert!(
    holdings.things.contains(&REGISTRATION.to_string()) && holdings.things_at.contains(&sale_box())
  );
  assert!(!ni.balance().await.unwrap().inscriptions.is_empty());

  // with the Market answering: out by the wallet's key alone, at the fee rate now, out of the thing's own coin
  let home = ni
    .plan_market_home(REGISTRATION, &Options::default())
    .await
    .unwrap();
  assert_eq!(home.kind, PlanKind::MarketStop);
  assert!(
    home
      .summary
      .iter()
      .any(|line| line.contains("your key alone")),
    "{:?}",
    home.summary
  );
  assert_eq!(home.fees.total, home.fees.network);
  assert_eq!(home.txs[0].outputs[0].address, wallet(0).receive(1).address);
  assert_eq!(home.txs[0].inputs[0].outpoint, boxed.outpoint);

  // the Market gone: the way back signed with the sale, as it was signed (its fee is the one the Market laid out)
  fake.gone.store(true, Ordering::Relaxed);
  let back = ni
    .plan_market_home(REGISTRATION, &Options::default())
    .await
    .unwrap();
  assert!(
    back
      .summary
      .iter()
      .any(|line| line.contains("the way back you signed")),
    "{:?}",
    back.summary
  );
  assert_eq!(back.fees.network, 9_778 - 9_556);
}

// The way home, taken by the network whose answer was lost, is followed on the chain as sent, never called failed
// while it waits in the mempool.
#[tokio::test]
async fn a_way_home_the_network_took_without_answering_is_followed_as_sent() {
  let fake = Fake::new(Wrong::Nothing);
  let ni = sending(fake.clone(), Some(ESPLORA));
  let plan = ni
    .plan_market_list(REGISTRATION, 1_000_000, &Options::default())
    .await
    .unwrap();
  ni.confirm(&plan).await.unwrap();
  fake.boxed.store(true, Ordering::Relaxed);
  let home = ni
    .plan_market_home(REGISTRATION, &Options::default())
    .await
    .unwrap();
  let sent = ni.confirm(&home).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 1);
  assert_eq!(
    (sent.state, sent.txids.clone()),
    (OpState::Revealed, vec![home.txs[0].txid.clone()])
  );
  assert_eq!(sent.error, None);
}

#[tokio::test]
async fn a_lot_of_runes_is_put_up_by_its_coin_stopped_and_bought_by_a_swap() {
  let fake = Fake::new(Wrong::Nothing);
  fake.lots.store(true, Ordering::Relaxed);
  let ni = ni(fake.clone());
  let lot = outpoint("c1", 0);
  let theirs = outpoint("c2", 0);

  // the wallet's runes, by coin: its lot, the rune alone on it
  let held = ni.rune_balance().await.unwrap();
  let [rune] = &held[..] else {
    panic!("one rune: {held:?}")
  };
  assert_eq!((rune.rune.as_str(), rune.amount.as_str()), (RUNE, "2500"));
  assert_eq!(rune.coins.len(), 1);
  assert!(rune.coins[0].lot && rune.coins[0].outpoint == lot);
  // a coin of money, or one with an inscription, is no lot
  let money = ni
    .plan_market_list(&outpoint("aa", 3), 1_000, &Options::default())
    .await
    .unwrap_err();
  assert!(money.to_string().contains("holds no runes"), "{money}");
  let inscribed = ni
    .plan_market_list(&outpoint("dd", 0), 1_000, &Options::default())
    .await
    .unwrap_err();
  assert!(
    inscribed.to_string().contains("holds an inscription"),
    "{inscribed}"
  );

  // put up by its coin: the move into its sale box, the terms and the way back, judged against the rune and amount
  // the wallet's index gives for the coin; nothing leaves the wallet's money
  let plan = ni
    .plan_market_list(&lot, 1_000_000, &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::MarketList);
  assert!(
    plan.summary[0].starts_with(&format!("Put 2,500 {RUNE} up for sale")),
    "{:?}",
    plan.summary
  );
  assert_eq!((plan.fees.total, plan.fees.network), (0, 222));
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("you get   0.00980000 LTC")),
    "{:?}",
    plan.summary
  );
  let operation = ni.confirm(&plan).await.unwrap();
  assert_eq!(operation.state, OpState::Final);
  let [sold] = &fake.posted("/api/sell-lot")[..] else {
    panic!("one lot handed over")
  };
  assert_eq!(sold["outpoint"], lot.as_str());
  assert_eq!(sold["price"], 1_000_000);
  assert_eq!(sold["seller"]["to"], wallet(0).receive(0).address);
  assert_eq!(sold["psbts"].as_array().unwrap().len(), 3);
  assert!(!psbt(&sold["psbts"][1]).inputs[0].tap_script_sigs.is_empty());

  // stopped by its coin, as the Market names it: a signed request, nothing moves
  let stop = ni
    .plan_market_stop(&lot, &Options::default())
    .await
    .unwrap();
  assert_eq!(stop.kind, PlanKind::MarketStop);
  assert_eq!(stop.fees.total, 0);
  assert!(stop.txs.is_empty());
  assert_eq!(ni.confirm(&stop).await.unwrap().state, OpState::Final);
  let [stopped] = &fake.posted("/api/stop")[..] else {
    panic!("one stop handed over")
  };
  assert_eq!(stopped["id"], lot.as_str());
  assert_eq!(stopped["request"].as_str().unwrap().len(), 128);

  // somebody else's lot, bought by its coin at exactly its price, or not at all
  let asked = ni
    .plan_market_buy(&theirs, LOT_PRICE - 1, &Options::default())
    .await
    .unwrap_err();
  assert!(asked.to_string().contains("The Market asks"), "{asked}");
  // a swap: the runes followed by the runestone, from the chain's facts, to the wallet's inscription address; what
  // leaves is the price, the Market's network fee and the refill of what the seller's move took out of the lot's coin
  let swap = Swap {
    rune: RUNE.into(),
    spend: LOT_PRICE + 5_000,
    ..Swap::default()
  };
  let plan = ni
    .plan_market_swap(&swap, &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::MarketBuy);
  assert_eq!(
    (
      plan.fees.payment,
      plan.fees.network,
      plan.fees.postage,
      plan.fees.total
    ),
    (LOT_PRICE, NETWORK, MOVE_FEE, LOT_PRICE + NETWORK + MOVE_FEE)
  );
  assert!(
    plan.summary[0].starts_with(&format!(
      "Buy 1,000 {RUNE} on the Market for 0.00080000 LTC (1 lot)"
    )),
    "{:?}",
    plan.summary
  );
  assert!(
    !plan
      .summary
      .iter()
      .any(|line| line.contains("pays      0.00000000")),
    "the runestone pays nobody: {:?}",
    plan.summary
  );
  let [purchase] = &plan.txs[..] else {
    panic!("the purchase alone: {:?}", plan.txs)
  };
  assert_eq!(purchase.outputs[1].address, wallet(0).receive(1).address);
  assert_eq!(purchase.outputs[1].kind, OutputKind::Postage);
  // the same lot by its coin, at its price, is the same purchase
  let one = ni
    .plan_market_buy(&theirs, LOT_PRICE, &Options::default())
    .await
    .unwrap();
  assert_eq!((&one.txs, &one.fees), (&plan.txs, &plan.fees));
  let operation = ni.confirm(&one).await.unwrap();
  assert_eq!(operation.state, OpState::Revealed);
  assert_eq!(operation.txids, std::slice::from_ref(&purchase.txid));
  let [bought] = &fake.posted("/api/swap")[..] else {
    panic!("one swap handed over")
  };
  assert_eq!(bought["lots"], json!([theirs]));
  let psbts = bought["psbts"].as_array().unwrap();
  assert_eq!(psbts.len(), 2);
  // the wallet signed its own coins and neither the seller's box nor its move
  let keyed = psbt(&psbts[1])
    .inputs
    .iter()
    .map(|input| input.tap_key_sig.is_some() || input.final_script_witness.is_some())
    .collect::<Vec<bool>>();
  assert!(!keyed[0]);
  assert!(keyed[1..].iter().all(|signed| *signed), "{keyed:?}");
  assert!(psbt(&psbts[0]).inputs[0].tap_key_sig.is_none());
}

#[tokio::test]
async fn a_lot_or_a_swap_that_isnt_what_it_says_is_never_planned() {
  // a lot's terms that pay the price to someone else
  let fake = Fake::new(Wrong::LotPaysSomeoneElse);
  fake.lots.store(true, Ordering::Relaxed);
  let seller = ni(fake.clone());
  let err = seller
    .plan_market_list(&outpoint("c1", 0), 1_000_000, &Options::default())
    .await
    .unwrap_err();
  assert!(matches!(err, Error::Refused(_)), "{err}");
  assert!(
    err.to_string().contains("does not come to this wallet"),
    "{err}"
  );
  assert!(fake.posted("/api/sell-lot").is_empty());

  // a swap that says it brings twice what the lot holds, and one whose runestone sends the runes to the seller
  for wrong in [Wrong::SwapSaysMore, Wrong::SwapRunesElsewhere] {
    let fake = Fake::new(wrong);
    fake.lots.store(true, Ordering::Relaxed);
    let buyer = ni(fake.clone());
    let swap = Swap {
      rune: RUNE.into(),
      spend: LOT_PRICE,
      ..Swap::default()
    };
    let err = buyer
      .plan_market_swap(&swap, &Options::default())
      .await
      .unwrap_err();
    assert!(matches!(err, Error::Refused(_)), "{wrong:?}: {err}");
    // the judge's own count of what arrives, from the chain's facts, against what the Market says
    assert!(
      err.to_string().contains("it would bring") && err.to_string().contains(RUNE),
      "{wrong:?}: {err}"
    );
    assert!(fake.posted("/api/swap").is_empty());
  }
}
