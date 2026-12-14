// What noshi asks of the chain before it judges an app's transactions (Chain::fact, app.rs): each coin's value and
// script, the inscriptions on it and where they sit, its runes, and that it is unspent and in a block. Mainnet's
// mirror has no rune index, so there the rune server is asked too, and a coin it can't vouch for is refused, never
// taken as holding none.

use {
  async_trait::async_trait,
  bitcoin::{OutPoint, Txid},
  ni_core::{
    Endpoints, Network,
    chain::Chain,
    effect::{Held, Thing},
    http::{Http, Request, Response},
  },
  serde_json::{Value, json},
  std::sync::Arc,
};

const ORD: &str = "http://mirror.test";
const RUNES: &str = "http://runes.test";
const SCRIPT: &str = "00141a75329a768792d503256895d7942044869aaac8";

fn txid(byte: &str) -> String {
  byte.repeat(32)
}

fn outpoint(byte: &str) -> OutPoint {
  OutPoint {
    txid: txid(byte).parse::<Txid>().unwrap(),
    vout: 0,
  }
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

/// A mirror without runes (as mainnet's), and a rune server, for these coins:
/// aa plain; bb an inscription 7 litoshis in; cc runes; dd spent; ee in the mempool; ff not indexed yet; 11 an
/// inscription the mirror places on another coin; 22 the rune server doesn't know.
struct Fake;

fn output(byte: &str, runes: Value) -> Value {
  let (confirmations, indexed, spent) = match byte {
    "dd" => (5, true, true),
    "ee" => (0, true, false),
    "ff" => (5, false, false),
    _ => (5, true, false),
  };
  let inscriptions = match byte {
    "bb" => json!([format!("{}i0", txid("b1"))]),
    "11" => json!([format!("{}i0", txid("c1"))]),
    _ => json!([]),
  };
  json!({ "address": "ltc1qrf6n9xnks7fd2qe9dz2a09pqgjrf42kgj8gqax", "confirmations": confirmations,
    "indexed": indexed, "inscriptions": inscriptions, "outpoint": format!("{}:0", txid(byte)), "runes": runes,
    "script_pubkey": SCRIPT, "spent": spent, "value": 10_000 })
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    let url = request.url.replace("%3A", ":");
    let byte = |rest: &str| rest.get(..2).map(String::from);
    if let Some(rest) = url.strip_prefix(&format!("{ORD}/output/")) {
      let byte = byte(rest).unwrap();
      return Ok(if byte == "99" {
        missing()
      } else {
        ok(output(&byte, Value::Null))
      });
    }
    if let Some(rest) = url.strip_prefix(&format!("{RUNES}/output/")) {
      let byte = byte(rest).unwrap();
      let runes = match byte.as_str() {
        "cc" => json!({ "MOON•ROCKET": { "amount": 8_500_000, "divisibility": 0, "symbol": "M" } }),
        _ => json!({}),
      };
      return Ok(if byte == "22" {
        missing()
      } else {
        ok(output(&byte, runes))
      });
    }
    if let Some(rest) = url.strip_prefix(&format!("{ORD}/inscription/")) {
      let on = if rest.starts_with(&txid("b1")) {
        format!("{}:0:7", txid("bb"))
      } else {
        format!("{}:1:0", txid("99"))
      };
      return Ok(ok(
        json!({ "id": rest, "address": null, "satpoint": on, "value": 10_000, "height": 1, "number": 1 }),
      ));
    }
    Ok(missing())
  }
}

fn mirror(runes: bool) -> Chain {
  let endpoints = Endpoints {
    ord: Some(ORD.into()),
    runes: runes.then(|| RUNES.into()),
    ..Endpoints::default()
  };
  Chain::new(Network::Mainnet, &endpoints, None, Arc::new(Fake)).unwrap()
}

#[tokio::test]
async fn a_coin_as_the_chain_has_it() {
  let chain = mirror(true);
  let plain = chain.fact(outpoint("aa")).await.unwrap().unwrap();
  assert_eq!(plain.output.value.to_sat(), 10_000);
  assert_eq!(plain.output.script_pubkey.to_hex_string(), SCRIPT);
  assert!(plain.things.is_empty() && plain.runes.is_empty());

  let thing = chain.fact(outpoint("bb")).await.unwrap().unwrap();
  assert_eq!(
    thing.things,
    [Thing {
      id: format!("{}i0", txid("b1")),
      offset: 7
    }]
  );

  let runes = chain.fact(outpoint("cc")).await.unwrap().unwrap();
  assert_eq!(
    runes.runes,
    [Held {
      rune: "MOON•ROCKET".into(),
      amount: 8_500_000
    }]
  );
}

#[tokio::test]
async fn spent_or_unknown_coins_are_none() {
  let chain = mirror(true);
  assert_eq!(chain.fact(outpoint("dd")).await.unwrap(), None, "spent");
  assert_eq!(
    chain.fact(outpoint("99")).await.unwrap(),
    None,
    "no index has it"
  );
}

#[tokio::test]
async fn what_cant_be_known_is_refused() {
  let chain = mirror(true);
  for (byte, why) in [
    ("ee", "in a block"),
    ("ff", "reached it"),
    ("11", "somewhere else"),
    ("22", "can't vouch"),
  ] {
    let said = chain.fact(outpoint(byte)).await.unwrap_err().to_string();
    assert!(said.contains(why), "{byte}: {said}");
  }
  // without a rune server, a mirror that says null about runes can't vouch for any coin
  let said = mirror(false)
    .fact(outpoint("aa"))
    .await
    .unwrap_err()
    .to_string();
  assert!(said.contains("which runes"), "{said}");
}

#[tokio::test]
async fn each_coin_is_asked_once() {
  let facts = mirror(true)
    .facts(&[outpoint("aa"), outpoint("dd"), outpoint("aa")])
    .await
    .unwrap();
  assert_eq!(facts.len(), 2);
  assert!(facts[&outpoint("aa")].is_some() && facts[&outpoint("dd")].is_none());
}

/// An inscribed coin on mainnet, through the published mirror and rune server (Endpoints' mainnet defaults).
#[tokio::test]
#[ignore = "asks mainnet's mirror and rune server over the internet"]
async fn on_mainnet() {
  let http = Arc::new(ni_core::http::ReqwestHttp::new().unwrap());
  let chain = Chain::new(
    Network::Mainnet,
    &Network::Mainnet.default_endpoints(),
    None,
    http,
  )
  .unwrap();
  let coin = "59ee4d0803563c91985947ea71520d2f5fa916e6b70702a8bb19b319c98c8cf8:0"
    .parse()
    .unwrap();
  let fact = chain.fact(coin).await.unwrap().unwrap();
  assert_eq!(fact.output.value.to_sat(), 10_000);
  assert_eq!(fact.things.len(), 1);
  assert!(fact.runes.is_empty());
}
