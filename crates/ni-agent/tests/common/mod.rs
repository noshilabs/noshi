// A wallet on a fake chain for ni-agent's tests: ord and esplora answer from memory (two coins, every transaction
// taken), and the keystore is account 32 of the public test phrase, in a MemStore.

#![allow(dead_code)]

use {
  async_trait::async_trait,
  ni_agent::Wallets,
  ni_core::{
    Endpoints, Network, Result,
    http::{Http, Method, Request, Response},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions},
    store::{Clock, MemStore},
  },
  serde_json::json,
  std::sync::{Arc, Mutex},
};

pub const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
pub const PASSPHRASE: &str = "a passphrase for tests";
pub const ACCOUNT: u32 = 32;
const ORD: &str = "http://ord.test";
const ESPLORA: &str = "http://esplora.test/api";

pub fn wallet() -> Wallet {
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

/// ord's outputs for two coins, and an esplora that takes every transaction.
#[derive(Default)]
pub struct Fake {
  pub sent: Mutex<Vec<String>>,
}

fn coin(outpoint: &str, value: u64, address: &str) -> serde_json::Value {
  json!({ "address": address, "confirmations": 3, "indexed": true, "inscriptions": [], "outpoint": outpoint,
    "runes": {}, "spent": false, "transaction": outpoint.split(':').next(), "value": value })
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> Result<Response> {
    let w = wallet();
    let (receive, change) = (w.receive(0).address, w.change(0).address);
    let a = format!("{}:0", "aa".repeat(32));
    let b = format!("{}:1", "bb".repeat(32));
    let ok = |body: serde_json::Value| Response {
      status: 200,
      headers: vec![("content-type".into(), "application/json".into())],
      body: serde_json::to_vec(&body).unwrap(),
    };
    let text = |body: &str| Response {
      status: 200,
      headers: vec![],
      body: body.as_bytes().to_vec(),
    };
    let url = request.url.as_str();
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    Ok(
      if path == format!("{ORD}/outputs/{receive}") && query != "type=inscribed" {
        ok(json!([coin(&a, 100_000_000, &receive)]))
      } else if path == format!("{ORD}/outputs/{change}") && query != "type=inscribed" {
        ok(json!([coin(&b, 30_000, &change)]))
      } else if path.starts_with(&format!("{ORD}/outputs/")) {
        ok(json!([]))
      } else if let Some(outpoint) = path.strip_prefix(&format!("{ORD}/output/")) {
        ok(coin(&outpoint.replace("%3A", ":"), 1, &receive))
      } else if path == format!("{ORD}/blockheight")
        || path == format!("{ESPLORA}/blocks/tip/height")
      {
        text("100")
      } else if path == format!("{ESPLORA}/tx") && request.method == Method::Post {
        let hex = String::from_utf8(request.body.unwrap()).unwrap();
        let tx = bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&hex).unwrap();
        self.sent.lock().unwrap().push(hex);
        text(&tx.compute_txid().to_string())
      } else {
        Response {
          status: 404,
          headers: vec![],
          body: b"not found".to_vec(),
        }
      },
    )
  }
}

pub struct Frozen(pub u64);

#[async_trait]
impl Clock for Frozen {
  fn now_ms(&self) -> u64 {
    self.0
  }

  async fn sleep(&self, _: u64) {}
}

/// A regtest wallet on the fake chain, sharing `store`.
pub fn ni(fake: Arc<Fake>, store: Arc<MemStore>) -> Ni {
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

/// A store with the keystore in it.
pub fn store() -> Arc<MemStore> {
  let store = Arc::new(MemStore::new());
  ni_core::keystore::create_keystore(store.as_ref(), PHRASE, PASSPHRASE, ACCOUNT, 0).unwrap();
  store
}

/// One wallet, for regtest.
pub struct OneWallet(pub Arc<Ni>);

#[async_trait]
impl Wallets for OneWallet {
  fn default_network(&self) -> Network {
    Network::Regtest
  }

  async fn open(&self, network: Network) -> Result<Arc<Ni>> {
    if network != Network::Regtest {
      return Err(ni_core::Error::Setup(format!("no {network} here")));
    }
    Ok(self.0.clone())
  }

  async fn opened(&self) -> Vec<Arc<Ni>> {
    vec![self.0.clone()]
  }
}

/// A temporary folder, short enough for a Unix socket's path.
pub fn temp(what: &str) -> std::path::PathBuf {
  let dir = std::path::PathBuf::from(format!(
    "/tmp/ni-{what}-{}-{}",
    std::process::id(),
    std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .subsec_nanos()
  ));
  std::fs::create_dir_all(&dir).unwrap();
  dir
}
