// Coins without our mirror: on a gateway with no address index (ordinalslite.com has none), any esplora lists an
// address's unspent outputs and the gateway's /output says what each holds. ord's own address index stays the way
// where it exists.

use {
  async_trait::async_trait,
  ni_core::{
    Endpoints, Error, Network,
    chain::Chain,
    http::{Http, Request, Response},
  },
  serde_json::{Value, json},
  std::sync::{Arc, Mutex},
};

const ORD: &str = "http://gateway.test";
const ESPLORA: &str = "http://esplora.test/api";
const ADDRESS: &str = "rltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgzylpy";

fn txid(byte: &str) -> String {
  byte.repeat(32)
}

/// A gateway and an esplora for one address: a plain coin, an output holding an inscription, one holding runes, one
/// the gateway hasn't read yet, and one it says is spent.
struct Fake {
  /// the gateway has an address index
  address_index: bool,
  /// the gateway indexes runes (then /output says `runes`, even when empty)
  rune_index: bool,
  asked: Mutex<Vec<String>>,
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

fn missing() -> Response {
  Response {
    status: 404,
    headers: vec![],
    body: b"not found".to_vec(),
  }
}

impl Fake {
  fn output(
    &self,
    byte: &str,
    value: u64,
    inscriptions: Value,
    runes: Value,
    spent: bool,
  ) -> Value {
    json!({ "address": ADDRESS, "confirmations": 3, "indexed": true, "inscriptions": inscriptions,
      "outpoint": format!("{}:0", txid(byte)), "runes": if self.rune_index { runes } else { Value::Null },
      "spent": spent, "value": value })
  }

  fn outputs(&self) -> Vec<Value> {
    vec![
      self.output("aa", 100_000, json!([]), json!({}), false),
      self.output(
        "bb",
        10_000,
        json!([format!("{}i0", txid("b1"))]),
        json!({}),
        false,
      ),
      self.output(
        "cc",
        10_000,
        json!([]),
        json!({ "LITECOINGOODS": { "amount": 5 } }),
        false,
      ),
      self.output("ee", 70_000, json!([]), json!({}), true),
    ]
  }
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    let url = request.url.as_str();
    self.asked.lock().unwrap().push(url.to_string());
    if let Some(rest) = url.strip_prefix(&format!("{ORD}/outputs/{ADDRESS}?type=")) {
      if !self.address_index {
        return Ok(missing());
      }
      let all = self.outputs();
      let cardinal = |o: &&Value| {
        o["inscriptions"].as_array().unwrap().is_empty()
          && o["runes"].as_object().is_none_or(|r| r.is_empty())
      };
      return Ok(ok(match rest {
        "cardinal" => all.iter().filter(cardinal).cloned().collect(),
        _ => Value::Array(all),
      }));
    }
    if let Some(outpoint) = url.strip_prefix(&format!("{ORD}/output/")) {
      // as a URL carries it: the colon escaped
      let outpoint = outpoint.replace("%3A", ":");
      return Ok(
        self
          .outputs()
          .into_iter()
          .find(|o| o["outpoint"] == outpoint)
          .map_or_else(missing, ok),
      );
    }
    if url == format!("{ESPLORA}/address/{ADDRESS}/utxo") {
      // the esplora knows nothing of inscriptions: every unspent output, the one the gateway hasn't read too
      return Ok(ok(json!([
        { "txid": txid("aa"), "vout": 0, "value": 100_000, "status": { "confirmed": true, "block_height": 120 } },
        { "txid": txid("bb"), "vout": 0, "value": 10_000, "status": { "confirmed": true, "block_height": 121 } },
        { "txid": txid("cc"), "vout": 0, "value": 10_000, "status": { "confirmed": true, "block_height": 121 } },
        { "txid": txid("dd"), "vout": 0, "value": 50_000, "status": { "confirmed": false } },
        { "txid": txid("ee"), "vout": 0, "value": 70_000, "status": { "confirmed": true, "block_height": 119 } },
      ])));
    }
    Ok(missing())
  }
}

fn chain(fake: &Arc<Fake>, esplora: bool) -> Chain {
  Chain::new(
    Network::Regtest,
    &Endpoints {
      ord: Some(ORD.into()),
      esplora: esplora.then(|| ESPLORA.into()),
      ..Endpoints::default()
    },
    None,
    fake.clone(),
  )
  .unwrap()
}

fn fake(address_index: bool, rune_index: bool) -> Arc<Fake> {
  Arc::new(Fake {
    address_index,
    rune_index,
    asked: Mutex::new(Vec::new()),
  })
}

#[tokio::test]
async fn coins_from_any_esplora_checked_against_the_gateways_outputs() {
  let fake = fake(false, true);
  let chain = chain(&fake, true);
  let addresses = [ADDRESS.to_string()];

  // money: the plain coin only. Never the output with an inscription or with runes, one the gateway hasn't read
  // (it can't say what is in it), or one it says is spent
  let coins = chain.coins(&addresses).await.unwrap();
  assert_eq!(
    coins
      .iter()
      .map(|coin| (coin.txid.to_string(), coin.vout, coin.value))
      .collect::<Vec<_>>(),
    [(txid("aa"), 0, 100_000)]
  );
  assert_eq!(coins[0].address, ADDRESS);

  // everything the wallet holds, and what holds inscriptions
  let outpoints = |kind: &'static str| {
    let chain = &chain;
    async move {
      chain
        .listed(ADDRESS, kind)
        .await
        .unwrap()
        .into_iter()
        .map(|listed| listed.output.outpoint[..2].to_string())
        .collect::<Vec<_>>()
    }
  };
  assert_eq!(outpoints("any").await, ["aa", "bb", "cc"]);
  assert_eq!(outpoints("inscribed").await, ["bb"]);
  assert_eq!(outpoints("runic").await, ["cc"]);
  let asked = fake.asked.lock().unwrap().clone();
  assert!(asked.contains(&format!("{ESPLORA}/address/{ADDRESS}/utxo")));
  assert!(asked.contains(&format!("{ORD}/output/{}:0", txid("dd"))));
}

#[tokio::test]
async fn ords_address_index_is_used_where_it_exists() {
  let fake = fake(true, true);
  let chain = chain(&fake, true);
  let coins = chain.coins(&[ADDRESS.to_string()]).await.unwrap();
  assert_eq!(coins.len(), 1);
  assert_eq!(coins[0].value, 100_000);
  let asked = fake.asked.lock().unwrap().clone();
  assert!(
    asked.iter().all(|url| !url.starts_with(ESPLORA)),
    "{asked:?}"
  );
}

#[tokio::test]
async fn without_either_it_says_what_is_missing_and_never_guesses() {
  // no address index and no esplora: nothing to list with
  let none = fake(false, true);
  let err = chain(&none, false)
    .coins(&[ADDRESS.to_string()])
    .await
    .unwrap_err();
  assert!(
    matches!(&err, Error::Setup(why) if why.contains("--index-addresses") && why.contains("esplora")),
    "{err:?}"
  );

  // a gateway that can't tell runes: an output is never taken for money on its word
  let blind = fake(false, false);
  let err = chain(&blind, true)
    .coins(&[ADDRESS.to_string()])
    .await
    .unwrap_err();
  assert!(
    matches!(&err, Error::Setup(why) if why.contains("--index-runes")),
    "{err:?}"
  );
}
