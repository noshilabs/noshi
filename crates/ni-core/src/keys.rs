// BIP39 phrase → BIP86 taproot keys and addresses (m/86'/coin'/account'/chain/index), as ni-wallet's
// walletFromMnemonic derives them: the same phrase gives the same addresses on every network and account.
//
// Private keys never leave a Wallet: it hands out addresses and public keys, and signs inputs of transactions it is
// given (inscribe.rs, send.rs). Nothing here prints or returns a secret, and Debug shows none. A watch-only Wallet
// (the account's extended public key, which the keystore keeps in the clear) derives the same addresses and plans
// with them, so agents and the CLI can plan while the wallet is locked; it signs nothing.

use {
  crate::{
    address::taproot_address,
    error::{Error, Result},
    network::Network,
  },
  bitcoin::{
    NetworkKind,
    bip32::{ChildNumber, Xpriv, Xpub},
    key::{Keypair, TapTweak, XOnlyPublicKey},
    secp256k1::{All, Secp256k1, rand::RngCore},
  },
  serde::{Deserialize, Serialize},
  std::{collections::HashMap, fmt, sync::Mutex},
  zeroize::Zeroize,
};

/// How far `owns` looks when an address was not derived yet (both chains)
const GAP: u32 = 20;
const HARDENED: u32 = 0x8000_0000;

/// A new English BIP39 phrase of 12 or 24 words.
pub fn generate_mnemonic(words: usize) -> Result<String> {
  let bytes = match words {
    12 => 16,
    24 => 32,
    _ => return Err(Error::invalid("A recovery phrase has 12 or 24 words")),
  };
  let mut entropy = [0u8; 32];
  bitcoin::secp256k1::rand::thread_rng().fill_bytes(&mut entropy[..bytes]);
  let phrase = bip39::Mnemonic::from_entropy(&entropy[..bytes])
    .map_err(|err| Error::bug(err.to_string()))?
    .to_string();
  entropy.zeroize();
  Ok(phrase)
}

/// A phrase as it was pasted, with its words one space apart.
pub fn normalize_phrase(phrase: &str) -> String {
  phrase.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Whether a phrase is an English BIP39 phrase (its words and checksum).
pub fn is_mnemonic(phrase: &str) -> bool {
  bip39::Mnemonic::parse_in(bip39::Language::English, normalize_phrase(phrase)).is_ok()
}

/// An address of the wallet: where it is in the tree, and its internal (untweaked, x-only) key.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct KeyInfo {
  pub address: String,
  pub path: String,
  pub pubkey: String,
}

/// Opening options; the defaults are what the keystore uses.
#[derive(Clone, Default)]
pub struct WalletOptions {
  /// BIP39's optional passphrase (the "25th word"); not the keystore's
  pub passphrase: String,
  pub account: u32,
  /// Overrides SLIP-44 (2 on mainnet, 1 on test networks), to check derivation against other wallets and the
  /// BIP86 vectors; not for everyday use
  pub coin_type: Option<u32>,
}

/// The account's key (m/86'/coin'/account'): the private one signs, the public one only derives addresses.
enum AccountKey {
  Private(Xpriv),
  Public(Xpub),
}

pub struct Wallet {
  network: Network,
  account: u32,
  account_path: String,
  secp: Secp256k1<All>,
  account_key: AccountKey,
  recovery: XOnlyPublicKey,
  derived: Mutex<HashMap<String, (u32, u32)>>,
  /// the key that seals agents' allowances (seal_key); None while watch-only
  seal: Option<[u8; 32]>,
}

impl fmt::Debug for Wallet {
  fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
    f.debug_struct("Wallet")
      .field("network", &self.network)
      .field("account", &self.account)
      .field("can_sign", &self.can_sign())
      .finish_non_exhaustive()
  }
}

impl Wallet {
  /// Account 0 of a phrase, with no BIP39 passphrase: what the keystore holds.
  pub fn from_mnemonic(phrase: &str, network: Network) -> Result<Self> {
    Self::from_mnemonic_with(phrase, network, &WalletOptions::default())
  }

  pub fn from_mnemonic_with(
    phrase: &str,
    network: Network,
    options: &WalletOptions,
  ) -> Result<Self> {
    let coin_type = options.coin_type.unwrap_or(network.params().coin_type);
    if options.account >= HARDENED || coin_type >= HARDENED {
      return Err(Error::invalid("Invalid account or coin type"));
    }
    // bip39 normalizes to NFKD itself; only the whitespace is collapsed here, so pasted phrases work. Never echo the
    // phrase: error messages end up in logs
    let mnemonic = bip39::Mnemonic::parse_in(bip39::Language::English, normalize_phrase(phrase))
      .map_err(|_| Error::invalid("Invalid mnemonic (not an English BIP39 phrase)"))?;
    let mut seed = mnemonic.to_seed(&options.passphrase);
    let secp = Secp256k1::new();
    let master =
      Xpriv::new_master(NetworkKind::Main, &seed).map_err(|err| Error::bug(err.to_string()));
    seed.zeroize();
    let seal = master.as_ref().ok().map(seal_of);
    let path = [
      ChildNumber::from_hardened_idx(86).expect("86 is an index"),
      ChildNumber::from_hardened_idx(coin_type).expect("checked above"),
      ChildNumber::from_hardened_idx(options.account).expect("checked above"),
    ];
    let account_key = master?
      .derive_priv(&secp, &path)
      .map_err(|err| Error::bug(err.to_string()))?;
    let recovery = internal_key(&secp, &account_key, 0, 0)?
      .x_only_public_key()
      .0;
    Ok(Self {
      network,
      account: options.account,
      account_path: format!("m/86'/{coin_type}'/{}'", options.account),
      secp,
      account_key: AccountKey::Private(account_key),
      recovery,
      derived: Mutex::new(HashMap::new()),
      seal,
    })
  }

  /// A wallet that only plans, from its account's extended public key (xpub(), as the keystore keeps it): the same
  /// addresses and recovery key, and no signing.
  pub fn watch_only(xpub: &str, network: Network, account: u32) -> Result<Self> {
    let key = xpub
      .parse::<Xpub>()
      .map_err(|_| Error::invalid("Not an extended public key"))?;
    let secp = Secp256k1::new();
    let recovery = public_key(&secp, &key, 0, 0)?;
    Ok(Self {
      network,
      account,
      account_path: format!("m/86'/{}'/{account}'", network.params().coin_type),
      secp,
      account_key: AccountKey::Public(key),
      recovery,
      derived: Mutex::new(HashMap::new()),
      seal: None,
    })
  }

  /// The account's extended public key (BIP32, m/86'/coin'/account'): every address of the wallet, no secret.
  pub fn xpub(&self) -> String {
    match &self.account_key {
      AccountKey::Private(key) => Xpub::from_priv(&self.secp, key).to_string(),
      AccountKey::Public(key) => key.to_string(),
    }
  }

  /// Whether it holds the private keys (a watch-only wallet doesn't).
  pub fn can_sign(&self) -> bool {
    matches!(self.account_key, AccountKey::Private(_))
  }

  pub fn network(&self) -> Network {
    self.network
  }

  pub fn account(&self) -> u32 {
    self.account
  }

  pub(crate) fn secp(&self) -> &Secp256k1<All> {
    &self.secp
  }

  fn derive(&self, chain: u32, index: u32) -> Result<KeyInfo> {
    if index >= HARDENED {
      return Err(Error::invalid(format!("Invalid address index: {index}")));
    }
    let internal = match &self.account_key {
      AccountKey::Private(key) => {
        internal_key(&self.secp, key, chain, index)?
          .x_only_public_key()
          .0
      }
      AccountKey::Public(key) => public_key(&self.secp, key, chain, index)?,
    };
    let (output, _) = internal.tap_tweak(&self.secp, None);
    let address = taproot_address(output, self.network);
    self
      .derived
      .lock()
      .expect("not poisoned")
      .insert(address.clone(), (chain, index));
    Ok(KeyInfo {
      address,
      path: format!("{}/{chain}/{index}", self.account_path),
      pubkey: internal.to_string(),
    })
  }

  /// Receive address `index` (chain 0).
  pub fn receive(&self, index: u32) -> KeyInfo {
    self.derive(0, index).expect("index below 2^31")
  }

  /// Change address `index` (chain 1).
  pub fn change(&self, index: u32) -> KeyInfo {
    self.derive(1, index).expect("index below 2^31")
  }

  /// The key of every commit's recovery leaf: receive(0)'s internal key.
  pub fn recovery_pubkey(&self) -> XOnlyPublicKey {
    self.recovery
  }

  fn position(&self, address: &str) -> Option<(u32, u32)> {
    if let Some(found) = self.derived.lock().expect("not poisoned").get(address) {
      return Some(*found);
    }
    for index in 0..GAP {
      for chain in [0, 1] {
        if self.derive(chain, index).ok()?.address == address {
          return Some((chain, index));
        }
      }
    }
    None
  }

  /// The address's key info when it is one of this wallet's: the first 20 receive and change addresses, and any
  /// derived before.
  pub fn owns(&self, address: &str) -> Option<KeyInfo> {
    let (chain, index) = self.position(address)?;
    self.derive(chain, index).ok()
  }

  /// The untweaked key pair of one of this wallet's addresses, for signing.
  pub(crate) fn keypair(&self, address: &str) -> Option<Keypair> {
    let AccountKey::Private(key) = &self.account_key else {
      return None;
    };
    let (chain, index) = self.position(address)?;
    internal_key(&self.secp, key, chain, index).ok()
  }

  /// The key pair of the recovery leaf.
  pub(crate) fn recovery_keypair(&self) -> Result<Keypair> {
    match &self.account_key {
      AccountKey::Private(key) => internal_key(&self.secp, key, 0, 0),
      AccountKey::Public(_) => Err(Error::Locked),
    }
  }

  /// The key that seals what agents may do with the wallet's money (allowance.rs), the same on every network: only an
  /// unlocked wallet, which only the passphrase opens, can make or check a seal. None while the wallet is watch-only.
  pub(crate) fn seal_key(&self) -> Option<[u8; 32]> {
    self.seal
  }
}

/// The seal key of a phrase: HMAC-SHA256 of a fixed label under its BIP32 master private key. The label keeps it apart
/// from every key that signs, and it doesn't depend on the network or the account.
fn seal_of(master: &Xpriv) -> [u8; 32] {
  use bitcoin::hashes::{Hash, HashEngine, Hmac, HmacEngine, sha256};
  let mut secret = master.private_key.secret_bytes();
  let mut engine = HmacEngine::<sha256::Hash>::new(&secret);
  secret.zeroize();
  engine.input(b"ni/allowance-seal/v1");
  Hmac::<sha256::Hash>::from_engine(engine).to_byte_array()
}

/// The internal (x-only) key at chain/index of an account's public key.
fn public_key(
  secp: &Secp256k1<All>,
  account: &Xpub,
  chain: u32,
  index: u32,
) -> Result<XOnlyPublicKey> {
  let path = [
    ChildNumber::from_normal_idx(chain).map_err(|err| Error::bug(err.to_string()))?,
    ChildNumber::from_normal_idx(index).map_err(|err| Error::invalid(err.to_string()))?,
  ];
  let child = account
    .derive_pub(secp, &path)
    .map_err(|err| Error::bug(err.to_string()))?;
  Ok(child.public_key.x_only_public_key().0)
}

fn internal_key(secp: &Secp256k1<All>, account: &Xpriv, chain: u32, index: u32) -> Result<Keypair> {
  let path = [
    ChildNumber::from_normal_idx(chain).map_err(|err| Error::bug(err.to_string()))?,
    ChildNumber::from_normal_idx(index).map_err(|err| Error::invalid(err.to_string()))?,
  ];
  let child = account
    .derive_priv(secp, &path)
    .map_err(|err| Error::bug(err.to_string()))?;
  Ok(child.to_keypair(secp))
}

#[cfg(test)]
mod tests {
  use {super::*, crate::address::script_for};

  // The BIP86 test-vector phrase (public); never print it
  pub(crate) const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  #[test]
  fn bip86_vectors() {
    // https://github.com/bitcoin/bips/blob/master/bip-0086.mediawiki#test-vectors, with Bitcoin's coin type: Litecoin
    // only changes the encoding (same witness program, hrp ltc)
    let wallet = Wallet::from_mnemonic_with(
      PHRASE,
      Network::Mainnet,
      &WalletOptions {
        coin_type: Some(0),
        ..WalletOptions::default()
      },
    )
    .unwrap();
    for (info, path, internal, output) in [
      (
        wallet.receive(0),
        "m/86'/0'/0'/0/0",
        "cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115",
        "a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c",
      ),
      (
        wallet.receive(1),
        "m/86'/0'/0'/0/1",
        "83dfe85a3151d2517290da461fe2815591ef69f2b18a2ce63f01697a8b313145",
        "a82f29944d65b86ae6b5e5cc75e294ead6c59391a1edc5e016e3498c67fc7bbb",
      ),
      (
        wallet.change(0),
        "m/86'/0'/0'/1/0",
        "399f1b2f4393f29a18c937859c5dd8a77350103157eb880f02e8c08214277cef",
        "882d74e5d0572d5a816cef0041a96b6c1de832f6f9676d9605c44d5e9a97d3dc",
      ),
    ] {
      assert_eq!(info.path, path);
      assert_eq!(info.pubkey, internal);
      assert!(info.address.starts_with("ltc1p"));
      let script = script_for(&info.address, Network::Mainnet).unwrap();
      assert_eq!(script.to_hex_string(), format!("5120{output}"));
    }
  }

  /// Account N is m/86'/2'/N'/0/0, the extension's too for a wallet made or restored as noshi's
  /// (extension/packages/wallet-background/test/noshi-accounts.test.ts pins the same four addresses).
  #[test]
  fn extra_accounts_are_bip44_accounts_as_the_extension_derives_them() {
    let addresses = (0..4)
      .map(|account| {
        Wallet::from_mnemonic_with(
          PHRASE,
          Network::Mainnet,
          &WalletOptions {
            account,
            ..WalletOptions::default()
          },
        )
        .unwrap()
        .receive(0)
      })
      .collect::<Vec<_>>();
    assert_eq!(
      addresses
        .iter()
        .map(|a| (a.path.as_str(), a.address.as_str()))
        .collect::<Vec<_>>(),
      [
        (
          "m/86'/2'/0'/0/0",
          "ltc1puht8rk95c53q3u9w3pf9h3jfcutcrl9lxc7rqsdthjrse4k6sn7q9tuqm9"
        ),
        (
          "m/86'/2'/1'/0/0",
          "ltc1pq9ndrvcrfrw6lwfsqfdkkmgny3czerqw4whxylkm4g7lfgrf20hs7v9aft"
        ),
        (
          "m/86'/2'/2'/0/0",
          "ltc1pfvrpym72c9fqgdlt0709934kk29dgqcr5k6tkx3m40yt5du0l5csmht6au"
        ),
        (
          "m/86'/2'/3'/0/0",
          "ltc1p6k0j6hmv83c7kqjklntnmje3c7hl7gwpd0prc2c0gq7pd3ethrkq8puj0h"
        ),
      ]
    );
  }

  #[test]
  fn networks_accounts_and_ownership() {
    let main = Wallet::from_mnemonic(PHRASE, Network::Mainnet).unwrap();
    let test = Wallet::from_mnemonic(PHRASE, Network::Testnet).unwrap();
    let reg = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let play = Wallet::from_mnemonic(PHRASE, Network::Playground).unwrap();
    assert_eq!(main.receive(0).path, "m/86'/2'/0'/0/0");
    assert_eq!(reg.receive(0).path, "m/86'/1'/0'/0/0");
    assert!(test.receive(0).address.starts_with("tltc1p"));
    assert!(reg.receive(0).address.starts_with("rltc1p"));
    assert_eq!(play.receive(0), reg.receive(0));
    assert_eq!(test.receive(0).pubkey, reg.receive(0).pubkey);
    assert_ne!(main.receive(0).pubkey, test.receive(0).pubkey);
    assert_eq!(main.recovery_pubkey().to_string(), main.receive(0).pubkey);
    let other = Wallet::from_mnemonic_with(
      PHRASE,
      Network::Mainnet,
      &WalletOptions {
        account: 1,
        ..WalletOptions::default()
      },
    )
    .unwrap();
    assert_eq!(other.receive(0).path, "m/86'/2'/1'/0/0");
    assert_ne!(other.receive(0).pubkey, main.receive(0).pubkey);
    // a fresh wallet finds the first 20 of each chain, and nothing past them
    let fresh = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    assert_eq!(
      fresh.owns(&reg.change(19).address).unwrap().path,
      "m/86'/1'/0'/1/19"
    );
    assert_eq!(fresh.owns(&reg.receive(25).address), None);
    assert!(fresh.owns(&reg.receive(25).address).is_none());
    assert!(Wallet::from_mnemonic("abandon abandon", Network::Mainnet).is_err());
    // pasted with odd whitespace, the same wallet
    let pasted = format!("  {}\n", PHRASE.replace(' ', "\t "));
    assert_eq!(
      Wallet::from_mnemonic(&pasted, Network::Mainnet)
        .unwrap()
        .receive(0),
      main.receive(0)
    );
    // watch-only: the same addresses and recovery key from the account's xpub, and no signing
    for network in Network::ALL {
      let full = Wallet::from_mnemonic_with(
        PHRASE,
        network,
        &WalletOptions {
          account: 31,
          ..WalletOptions::default()
        },
      )
      .unwrap();
      let watch = Wallet::watch_only(&full.xpub(), network, 31).unwrap();
      assert_eq!(watch.receive(0), full.receive(0));
      assert_eq!(watch.change(3), full.change(3));
      assert_eq!(watch.recovery_pubkey(), full.recovery_pubkey());
      assert_eq!(watch.xpub(), full.xpub());
      assert_eq!(
        watch.owns(&full.receive(7).address),
        full.owns(&full.receive(7).address)
      );
      assert!(full.can_sign() && !watch.can_sign());
      assert!(watch.keypair(&full.receive(0).address).is_none());
      assert!(matches!(watch.recovery_keypair(), Err(Error::Locked)));
    }
    assert!(Wallet::watch_only("xpub-nonsense", Network::Mainnet, 0).is_err());
    let phrase = generate_mnemonic(24).unwrap();
    assert_eq!(phrase.split(' ').count(), 24);
    assert!(is_mnemonic(&phrase));
    assert!(!format!("{main:?}").contains("abandon"));
  }
}
