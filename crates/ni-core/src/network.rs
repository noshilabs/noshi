// Litecoin's networks as Litecoin Core's chainparams have them: bech32 hrp ltc / tltc / rltc, P2PKH 0x30 (L…), P2SH
// 0x32 (M…; the old 0x05 "3…" prefix is deprecated), WIF 0xb0; testnet and regtest share their base58 prefixes and
// differ only in the hrp. BIP86 coin type 2 on mainnet, 1 on every test network (SLIP-44).
//
// The playground is a regtest chain of its own behind public servers (docs/APP.md, Networks): the same keys and
// addresses as regtest, but other coins and another journal. Every network can point at other servers (Endpoints).

use {
  crate::error::{Error, Result},
  serde::{Deserialize, Serialize},
  std::{fmt, str::FromStr},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Network {
  Mainnet,
  Testnet,
  Regtest,
  Playground,
}

/// Address and key prefixes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Params {
  pub hrp: &'static str,
  pub p2pkh: u8,
  pub p2sh: u8,
  pub wif: u8,
  pub coin_type: u32,
}

const MAINNET: Params = Params {
  hrp: "ltc",
  p2pkh: 0x30,
  p2sh: 0x32,
  wif: 0xb0,
  coin_type: 2,
};
const TESTNET: Params = Params {
  hrp: "tltc",
  p2pkh: 0x6f,
  p2sh: 0x3a,
  wif: 0xef,
  coin_type: 1,
};
const REGTEST: Params = Params {
  hrp: "rltc",
  p2pkh: 0x6f,
  p2sh: 0x3a,
  wif: 0xef,
  coin_type: 1,
};

/// The public playground on `noshi.cc` (Litecoin regtest, play money).
pub const PLAYGROUND_API: &str = "https://play.noshi.cc/api";
pub const PLAYGROUND_EXPLORER: &str = "https://play-explorer.noshi.cc";
/// Its "Litecoin, live" (packages/netview, which the playground mounts at /api/network).
pub const PLAYGROUND_NETVIEW: &str = "https://play.noshi.cc/api/network";
/// The project's mainnet mirror: the ord fork with names, run by the project, published 2026-11-17.
/// It reads the chain; it never holds a key or sends coins. It indexes runes too
/// (since 2026-12-09), so a coin's runes, a rune's mint and a rune send are all asked of it.
pub const MAINNET_MIRROR: &str = "https://index.noshi.cc";
/// Mainnet's coin server: the project's own esplora (the Litecoin Foundation's electrs with `/fee-estimates` put
/// back), for balances, coins, fees and sending, in place of litecoinspace.org since 2026-12-05.
/// It sees the addresses the wallet asks about; it never holds a key.
pub const MAINNET_ESPLORA: &str = "https://coins.noshi.cc";
/// Mainnet's Bitcoin mirror: our ord fork built for Bitcoin, with `--index-ni` for its files by type (since
/// 2026-12-05). Files lists Bitcoin's files from it; Litecoin's mirror still serves their content.
pub const MAINNET_BITCOIN: &str = "https://btc.noshi.cc";

impl Network {
  pub const ALL: [Network; 4] = [
    Network::Mainnet,
    Network::Testnet,
    Network::Regtest,
    Network::Playground,
  ];

  pub fn as_str(self) -> &'static str {
    match self {
      Self::Mainnet => "mainnet",
      Self::Testnet => "testnet",
      Self::Regtest => "regtest",
      Self::Playground => "playground",
    }
  }

  pub fn params(self) -> Params {
    match self {
      Self::Mainnet => MAINNET,
      Self::Testnet => TESTNET,
      Self::Regtest | Self::Playground => REGTEST,
    }
  }

  /// The chain's kind, as ni-wallet and the keystore name it: the playground is a regtest chain.
  pub fn chain(self) -> &'static str {
    match self {
      Self::Playground => "regtest",
      other => other.as_str(),
    }
  }

  /// Real money: every spend needs the user (allowances), and nothing defaults to a server.
  pub fn is_mainnet(self) -> bool {
    self == Self::Mainnet
  }

  /// The servers a fresh config points at. Regtest is the box's test chain through
  /// `packages/wallet/tools/regtest.sh tunnel`. Mainnet reads names, sites and files from the project's mirror, and
  /// coins from our own esplora. Testnet has none.
  pub fn default_endpoints(self) -> Endpoints {
    match self {
      Self::Testnet => Endpoints::default(),
      Self::Mainnet => Endpoints {
        ord: Some(MAINNET_MIRROR.into()),
        indexer: Some(MAINNET_MIRROR.into()),
        esplora: Some(MAINNET_ESPLORA.into()),
        bitcoin: Some(MAINNET_BITCOIN.into()),
        ..Endpoints::default()
      },
      Self::Regtest => Endpoints {
        ord: Some("http://127.0.0.1:28081".into()),
        rpc: Some("http://127.0.0.1:29443".into()),
        fee_rate: Some(1.0),
        ..Endpoints::default()
      },
      Self::Playground => Endpoints {
        ord: Some(PLAYGROUND_EXPLORER.into()),
        indexer: Some(PLAYGROUND_EXPLORER.into()),
        esplora: Some(PLAYGROUND_API.into()),
        faucet: Some(PLAYGROUND_API.into()),
        netview: Some(PLAYGROUND_NETVIEW.into()),
        ..Endpoints::default()
      },
    }
  }
}

impl fmt::Display for Network {
  fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
    f.write_str(self.as_str())
  }
}

impl FromStr for Network {
  type Err = Error;

  fn from_str(s: &str) -> Result<Self> {
    Self::ALL
      .into_iter()
      .find(|n| n.as_str() == s)
      .ok_or_else(|| {
        Error::invalid(format!(
          "Unknown network \"{s}\" (mainnet, testnet, regtest or playground)"
        ))
      })
  }
}

/// Where a network's servers are. Every one is optional: what a command needs, it asks for by name.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Endpoints {
  /// An ord server with `--index-addresses` and `--index-runes` (its JSON API and `/content`)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub ord: Option<String>,
  /// Litecoin Core's JSON-RPC
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub rpc: Option<String>,
  /// A mirror's `/ni/api` (our ord fork, or ni-indexer)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub indexer: Option<String>,
  /// A mempool-style API to send with, when there is no node
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub esplora: Option<String>,
  /// The playground's API: `<faucet>/faucet` and `<faucet>/playground`
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub faucet: Option<String>,
  /// A netview's JSON API ("Litecoin, live", packages/netview): `<netview>/node`, `/mempool`, `/blocks`, `/index`
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub netview: Option<String>,
  /// An ord server with `--index-runes` asked about single coins (`/output/<txid>:<vout>`), when `ord` has no rune
  /// index: the wallet checks every coin there before it counts it as money, and never spends one it can't check
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub runes: Option<String>,
  /// A Bitcoin mirror (our ord fork on Bitcoin with `--index-ni`): its ord API and `/ni/api/files`, for Bitcoin's
  /// files by type. Looking only: the wallet never asks it
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub bitcoin: Option<String>,
  /// litoshis per vbyte; without one, the node's or the API's estimate
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub fee_rate: Option<f64>,
  /// the most fee one transaction may pay, in litoshis (Litecoin Core's -maxtxfee); without one, tx::MAX_TX_FEE
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub max_fee: Option<u64>,
}

impl Endpoints {
  /// `other`'s settings over these, field by field.
  pub fn merge(&self, other: &Endpoints) -> Endpoints {
    Endpoints {
      ord: other.ord.clone().or_else(|| self.ord.clone()),
      rpc: other.rpc.clone().or_else(|| self.rpc.clone()),
      indexer: other.indexer.clone().or_else(|| self.indexer.clone()),
      esplora: other.esplora.clone().or_else(|| self.esplora.clone()),
      faucet: other.faucet.clone().or_else(|| self.faucet.clone()),
      netview: other.netview.clone().or_else(|| self.netview.clone()),
      runes: other.runes.clone().or_else(|| self.runes.clone()),
      bitcoin: other.bitcoin.clone().or_else(|| self.bitcoin.clone()),
      fee_rate: other.fee_rate.or(self.fee_rate),
      max_fee: other.max_fee.or(self.max_fee),
    }
  }
}

/// A server URL as config takes it: http or https, no credentials (they would end up in files and error messages),
/// no trailing slash.
pub fn check_url(what: &str, url: &str) -> Result<String> {
  let url = url.trim();
  let rest = url
    .strip_prefix("http://")
    .or_else(|| url.strip_prefix("https://"))
    .ok_or_else(|| {
      Error::invalid(format!(
        "{what} must be an http or https URL, not \"{url}\""
      ))
    })?;
  let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
  if host.is_empty() || host.chars().any(char::is_whitespace) {
    return Err(Error::invalid(format!(
      "{what} must be a URL, not \"{url}\""
    )));
  }
  if host.contains('@') {
    return Err(Error::invalid(format!(
      "Put no credentials in {what}; use NI_RPC_USER and NI_RPC_PASS"
    )));
  }
  Ok(url.trim_end_matches('/').into())
}

/// A fee rate as everything here takes it: 1 to 1,000 litoshis per vbyte.
pub fn check_fee_rate(fee_rate: f64) -> Result<f64> {
  if !fee_rate.is_finite() || !(crate::MIN_FEE_RATE..=crate::MAX_FEE_RATE).contains(&fee_rate) {
    return Err(Error::invalid(format!(
      "Invalid fee rate {fee_rate} ({} to {} litoshis/vB)",
      crate::MIN_FEE_RATE,
      crate::MAX_FEE_RATE
    )));
  }
  Ok(fee_rate)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn names_and_urls() {
    for network in Network::ALL {
      assert_eq!(network.as_str().parse::<Network>().unwrap(), network);
    }
    assert!("bitcoin".parse::<Network>().is_err());
    assert_eq!(Network::Playground.params(), Network::Regtest.params());
    assert_eq!(
      check_url("ord", "https://example.com/ ").unwrap(),
      "https://example.com"
    );
    assert!(check_url("rpc", "http://user:pass@127.0.0.1:9332").is_err());
    assert!(check_url("ord", "example.com").is_err());
    assert!(check_fee_rate(0.5).is_err());
    assert_eq!(check_fee_rate(2.5).unwrap(), 2.5);
  }
}
