// Which network, and which servers to talk to: $NI_HOME/config.json in the `ni` CLI's format, then the environment.
//
//   { "network": "regtest", "networks": { "regtest": { "ord": …, "rpc": …, "indexer": …, "esplora": …, "feeRate": 1 } } }
//
// config.json holds no secrets. A key that is absent takes the network's default; null clears it. The environment
// overrides the file: NI_NETWORK, NI_ORD, NI_RPC, NI_INDEXER, NI_ESPLORA, NI_FAUCET, NI_NETVIEW, NI_FEE_RATE,
// NI_MAX_FEE. `maxFee` is the most fee one transaction may pay, in LTC as it is set (kept in litoshis), Litecoin Core's
// -maxtxfee; without it 0.1 LTC, Core's default (tx::MAX_TX_FEE).
// `market` names the Market a network's wallet buys and sells on (market.rs reads it, and NI_MARKET); unset by
// default.
// Secrets come only from the environment or files: NI_RPC_USER and NI_RPC_PASS, or NI_RPC_COOKIE (the
// node's .cookie file). With no network set anywhere it defaults to Litecoin mainnet.
//
// Inscribing is free: nothing here charges for it. A tip is a gift the person adds to a plan themselves, to the
// network's tip address (tip_address), where the project has one. A config.json from when the wallet charged a
// service fee (`serviceFee`) still loads; the key is ignored, and dropped at the next write.

use {
  crate::{
    error::{Error, Result},
    network::{Endpoints, Network, check_fee_rate, check_url},
    store::{Store, read_json, write_json},
  },
  serde_json::{Map, Value},
};

pub const CONFIG: &str = "config.json";

/// Keys `set_config` takes; each is stored for one network (except `network`).
pub const KEYS: [&str; 10] = [
  "network", "ord", "rpc", "indexer", "esplora", "faucet", "netview", "feeRate", "maxFee", "market",
];

/// Where a network's tips go. None until the project has an address there: then nothing can be tipped, and no
/// interface offers it. Never an address the project didn't give.
pub fn tip_address(network: Network) -> Option<&'static str> {
  match network {
    Network::Mainnet | Network::Testnet => None,
    // play coins: nothing to give
    Network::Regtest | Network::Playground => None,
  }
}

const ENV: [(&str, &str); 10] = [
  ("ord", "NI_ORD"),
  ("rpc", "NI_RPC"),
  ("indexer", "NI_INDEXER"),
  ("esplora", "NI_ESPLORA"),
  ("faucet", "NI_FAUCET"),
  ("netview", "NI_NETVIEW"),
  ("runes", "NI_RUNES"),
  ("bitcoin", "NI_BITCOIN"),
  ("feeRate", "NI_FEE_RATE"),
  ("maxFee", "NI_MAX_FEE"),
];

/// The node's RPC login.
#[derive(Clone, PartialEq)]
pub enum RpcAuth {
  UserPass {
    user: String,
    password: String,
  },
  /// the node's .cookie file ("user:password")
  Cookie(String),
}

impl std::fmt::Debug for RpcAuth {
  fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
    match self {
      Self::UserPass { .. } => f.write_str("NI_RPC_USER/NI_RPC_PASS"),
      Self::Cookie(file) => write!(f, "cookie {file}"),
    }
  }
}

impl RpcAuth {
  /// The user and password, reading the cookie file if that is the login.
  pub fn login(&self) -> Result<(String, String)> {
    match self {
      Self::UserPass { user, password } => Ok((user.clone(), password.clone())),
      Self::Cookie(file) => {
        let text = std::fs::read_to_string(file).map_err(|err| Error::file(file, err))?;
        let (user, password) = text
          .trim()
          .split_once(':')
          .ok_or_else(|| Error::file(file, "is not a cookie file"))?;
        Ok((user.into(), password.into()))
      }
    }
  }
}

/// The effective config.
#[derive(Clone, Debug)]
pub struct Config {
  pub network: Network,
  pub endpoints: Endpoints,
  pub rpc_auth: Option<RpcAuth>,
}

fn check_value(key: &str, value: &str) -> Result<Value> {
  if value.is_empty() {
    return Ok(Value::Null);
  }
  Ok(match key {
    "network" => Value::from(value.parse::<Network>()?.as_str()),
    "feeRate" => {
      let rate = value
        .parse::<f64>()
        .ok()
        .and_then(|rate| check_fee_rate(rate).ok())
        .ok_or_else(|| {
          Error::invalid(format!(
            "feeRate must be 1 to 1000 litoshis/vB, not {value}"
          ))
        })?;
      serde_json::Number::from_f64(rate).map_or(Value::Null, Value::Number)
    }
    // LTC, as Core's -maxtxfee takes it; kept in litoshis
    "maxFee" => match crate::plan::parse_ltc(value) {
      Ok(lit) if lit > 0 => Value::from(lit),
      _ => {
        return Err(Error::invalid(format!(
          "maxFee is an amount of LTC above 0 (the most fee one transaction may pay), not {value}"
        )));
      }
    },
    _ => Value::from(check_url(key, value)?),
  })
}

/// A network's servers: the defaults, then config.json (absent keeps the default, null clears it).
fn endpoints(defaults: Endpoints, saved: Option<&Map<String, Value>>) -> Endpoints {
  let Some(saved) = saved else {
    return defaults;
  };
  let url = |key: &str, default: Option<String>| match saved.get(key) {
    None => default,
    Some(value) => value.as_str().map(Into::into),
  };
  Endpoints {
    ord: url("ord", defaults.ord),
    rpc: url("rpc", defaults.rpc),
    indexer: url("indexer", defaults.indexer),
    esplora: url("esplora", defaults.esplora),
    faucet: url("faucet", defaults.faucet),
    netview: url("netview", defaults.netview),
    runes: url("runes", defaults.runes),
    bitcoin: url("bitcoin", defaults.bitcoin),
    fee_rate: match saved.get("feeRate") {
      None => defaults.fee_rate,
      Some(value) => value.as_f64(),
    },
    max_fee: match saved.get("maxFee") {
      None => defaults.max_fee,
      Some(value) => value.as_u64(),
    },
  }
}

impl Config {
  /// config.json, then the environment (`env` looks a variable up), then `network` (a --network flag) over both.
  pub fn load(
    store: &dyn Store,
    env: impl Fn(&str) -> Option<String>,
    network: Option<Network>,
  ) -> Result<Self> {
    let saved = read_json::<Value>(store, CONFIG)?.unwrap_or(Value::Null);
    let env = |name: &str| env(name).filter(|v| !v.is_empty());
    let network = match network {
      Some(network) => network,
      None => match env("NI_NETWORK").or_else(|| saved["network"].as_str().map(Into::into)) {
        Some(name) => name.parse()?,
        // Litecoin mainnet by default
        None => Network::Mainnet,
      },
    };
    let mut endpoints = endpoints(
      network.default_endpoints(),
      saved["networks"][network.as_str()].as_object(),
    );
    for (key, name) in ENV {
      let Some(value) = env(name) else {
        continue;
      };
      let value = check_value(key, &value)?;
      let url = value.as_str().map(String::from);
      match key {
        "ord" => endpoints.ord = url,
        "rpc" => endpoints.rpc = url,
        "indexer" => endpoints.indexer = url,
        "esplora" => endpoints.esplora = url,
        "faucet" => endpoints.faucet = url,
        "netview" => endpoints.netview = url,
        "runes" => endpoints.runes = url,
        "bitcoin" => endpoints.bitcoin = url,
        "maxFee" => endpoints.max_fee = value.as_u64(),
        _ => endpoints.fee_rate = value.as_f64(),
      }
    }
    let rpc_auth = match (env("NI_RPC_USER"), env("NI_RPC_PASS"), env("NI_RPC_COOKIE")) {
      (None, None, None) => None,
      (None, None, Some(cookie)) => Some(RpcAuth::Cookie(cookie)),
      (user, password, _) => Some(RpcAuth::UserPass {
        user: user.unwrap_or_default(),
        password: password.unwrap_or_default(),
      }),
    };
    Ok(Self {
      network,
      endpoints,
      rpc_auth,
    })
  }
}

/// Stores one key in config.json: `network` itself, or a server or the fee rate for `network`. An empty value clears
/// it.
pub fn set_config(store: &dyn Store, network: Network, key: &str, value: &str) -> Result<()> {
  if !KEYS.contains(&key) {
    return Err(Error::invalid(format!(
      "Unknown key \"{key}\" ({})",
      KEYS.join(", ")
    )));
  }
  let value = check_value(key, value)?;
  let mut saved = read_json::<Value>(store, CONFIG)?
    .filter(Value::is_object)
    .unwrap_or_else(|| Value::Object(Map::new()));
  // from when the wallet charged a service fee
  if let Some(networks) = saved["networks"].as_object_mut() {
    for network in networks.values_mut().filter_map(Value::as_object_mut) {
      network.remove("serviceFee");
    }
  }
  if key == "network" {
    saved["network"] = value;
  } else {
    if !saved["networks"].is_object() {
      saved["networks"] = Value::Object(Map::new());
    }
    if !saved["networks"][network.as_str()].is_object() {
      saved["networks"][network.as_str()] = Value::Object(Map::new());
    }
    saved["networks"][network.as_str()][key] = value;
  }
  write_json(store, CONFIG, &saved)
}

#[cfg(test)]
mod tests {
  use {super::*, crate::store::MemStore, std::collections::HashMap};

  #[test]
  fn file_env_and_flags() {
    let store = MemStore::new();
    let none = |_: &str| None;
    let config = Config::load(&store, none, None).unwrap();
    assert_eq!(config.network, Network::Mainnet);
    assert_eq!(config.endpoints, Network::Mainnet.default_endpoints());
    // the CLI's own file: regtest with ord cleared and an indexer
    store
      .write(
        CONFIG,
        br#"{"network":"regtest","networks":{"regtest":{"ord":null,"indexer":"http://127.0.0.1:28082"}}}"#,
      )
      .unwrap();
    let config = Config::load(&store, none, None).unwrap();
    assert_eq!(config.network, Network::Regtest);
    assert_eq!(config.endpoints.ord, None);
    assert_eq!(
      config.endpoints.rpc.as_deref(),
      Some("http://127.0.0.1:29443")
    );
    assert_eq!(
      config.endpoints.indexer.as_deref(),
      Some("http://127.0.0.1:28082")
    );
    assert_eq!(config.endpoints.fee_rate, Some(1.0));
    let env = HashMap::from([
      ("NI_ORD", "http://localhost:8080/"),
      ("NI_FEE_RATE", "2.5"),
      ("NI_RPC_USER", "rt"),
    ]);
    let config = Config::load(&store, |name| env.get(name).map(|v| v.to_string()), None).unwrap();
    assert_eq!(
      config.endpoints.ord.as_deref(),
      Some("http://localhost:8080")
    );
    assert_eq!(config.endpoints.fee_rate, Some(2.5));
    assert!(matches!(config.rpc_auth, Some(RpcAuth::UserPass { .. })));
    assert_eq!(
      format!("{:?}", config.rpc_auth),
      "Some(NI_RPC_USER/NI_RPC_PASS)"
    );
    let config = Config::load(&store, none, Some(Network::Playground)).unwrap();
    assert_eq!(
      config.endpoints.faucet.as_deref(),
      Some(crate::network::PLAYGROUND_API)
    );
    assert_eq!(
      config.endpoints.netview.as_deref(),
      Some(crate::network::PLAYGROUND_NETVIEW)
    );
    let local =
      |name: &str| (name == "NI_NETVIEW").then(|| "http://127.0.0.1:8096/api/".to_string());
    let config = Config::load(&store, local, Some(Network::Playground)).unwrap();
    assert_eq!(
      config.endpoints.netview.as_deref(),
      Some("http://127.0.0.1:8096/api")
    );

    set_config(
      &store,
      Network::Regtest,
      "esplora",
      "https://example.com/api/",
    )
    .unwrap();
    set_config(&store, Network::Regtest, "indexer", "").unwrap();
    set_config(&store, Network::Regtest, "network", "testnet").unwrap();
    assert!(set_config(&store, Network::Regtest, "feeRate", "0").is_err());
    assert!(set_config(&store, Network::Regtest, "password", "x").is_err());
    let saved = read_json::<Value>(&store, CONFIG).unwrap().unwrap();
    assert_eq!(saved["network"], "testnet");
    assert_eq!(
      saved["networks"]["regtest"]["esplora"],
      "https://example.com/api"
    );
    assert_eq!(saved["networks"]["regtest"]["indexer"], Value::Null);
    assert_eq!(saved["networks"]["regtest"]["ord"], Value::Null);
  }

  #[test]
  fn no_tip_address_is_made_up() {
    for network in [
      Network::Mainnet,
      Network::Testnet,
      Network::Regtest,
      Network::Playground,
    ] {
      assert_eq!(tip_address(network), None);
    }
  }

  #[test]
  fn a_config_from_the_service_fee_days_loads_and_loses_the_key() {
    let store = MemStore::new();
    store
      .write(
        CONFIG,
        br#"{"network":"regtest","networks":{"regtest":{"serviceFee":50000,"feeRate":2},"mainnet":{"serviceFee":0}}}"#,
      )
      .unwrap();
    // NI_SERVICE_FEE means nothing any more
    let env = |name: &str| (name == "NI_SERVICE_FEE").then(|| "not a number".to_string());
    let config = Config::load(&store, env, None).unwrap();
    assert_eq!(config.network, Network::Regtest);
    assert_eq!(config.endpoints.fee_rate, Some(2.0));
    assert!(set_config(&store, Network::Regtest, "serviceFee", "0").is_err());
    set_config(&store, Network::Regtest, "feeRate", "3").unwrap();
    let saved = read_json::<Value>(&store, CONFIG).unwrap().unwrap();
    assert_eq!(
      saved["networks"],
      serde_json::json!({ "regtest": { "feeRate": 3.0 }, "mainnet": {} })
    );
  }
}
