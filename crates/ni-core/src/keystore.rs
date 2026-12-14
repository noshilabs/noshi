// The encrypted keystore, $NI_HOME/wallet.json, in the `ni` CLI's format so wallets carry over both ways: one BIP39
// phrase sealed with scrypt (N=2¹⁷, r=8, p=1, the passphrase NFKC-normalized) and AES-256-GCM. The receive and change
// addresses are kept in the clear, so an address and a balance need no passphrase; so are the account's extended
// public keys (ours: `xpubs`, added at the first unlock of a keystore the `ni` CLI wrote, which ignores them), so a
// locked wallet can still plan. The phrase is decrypted only in memory, to open a wallet; nothing here prints or
// returns it, except reveal_mnemonic for a backup shown to a person. The builder's browser keystore has the same shape
// with N=2¹⁶; the parameters are read from the file.
//
// More accounts from the same phrase (m/86'/coin'/N', accounts.rs) are kept beside the first, each with its addresses
// and public keys in the clear, so each plans while locked as the first does. The first is the file's own `account`
// (0, unless it was made with --account); a keystore without `accounts` has that one alone, as every keystore did.

use {
  crate::{
    error::{Error, Result},
    keys::{Wallet, WalletOptions, normalize_phrase},
    network::Network,
    store::{Store, iso_time, read_json, to_json},
  },
  aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead},
  bitcoin::secp256k1::rand::{RngCore, thread_rng},
  serde::{Deserialize, Serialize},
  unicode_normalization::UnicodeNormalization,
  zeroize::{Zeroize, Zeroizing},
};

pub const KEYSTORE: &str = "wallet.json";
const VERSION: u32 = 1;
const LOG_N: u8 = 17;
const R: u32 = 8;
const P: u32 = 1;
const MIN_PASSPHRASE: usize = 8;

/// The clear-text addresses, per chain (the playground's are regtest's).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Addresses {
  pub mainnet: String,
  pub testnet: String,
  pub regtest: String,
}

impl Addresses {
  pub fn get(&self, network: Network) -> &str {
    match network.chain() {
      "mainnet" => &self.mainnet,
      "testnet" => &self.testnet,
      _ => &self.regtest,
    }
  }
}

/// The account's extended public key per chain (Wallet::xpub): testnet's and regtest's are the same key.
pub type Xpubs = Addresses;

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Kdf {
  name: String,
  #[serde(rename = "N")]
  n: u64,
  r: u32,
  p: u32,
  salt: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Cipher {
  name: String,
  iv: String,
  tag: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Document {
  version: u32,
  kdf: Kdf,
  cipher: Cipher,
  ciphertext: String,
  addresses: Addresses,
  change: Addresses,
  created: String,
  /// the BIP86 account, when not 0 (ours, and the `ni` CLI reads it)
  #[serde(default, skip_serializing_if = "is_zero")]
  account: u32,
  /// what a locked wallet plans with (ours; the `ni` CLI ignores it)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  xpubs: Option<Xpubs>,
  /// more accounts from the same phrase, in the order they were added (ours; the `ni` CLI ignores them)
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  accounts: Vec<MoreAccount>,
}

/// Another account of the phrase (m/86'/coin'/account'): its first addresses and its public keys, in the clear.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct MoreAccount {
  account: u32,
  addresses: Addresses,
  change: Addresses,
  xpubs: Xpubs,
}

fn is_zero(n: &u32) -> bool {
  *n == 0
}

/// The keystore's public part.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct KeystoreInfo {
  pub addresses: Addresses,
  pub change: Addresses,
  pub created: String,
  /// the first account, the file's own: 0 unless it was made with --account
  pub account: u32,
  /// every account, the first one first
  pub accounts: Vec<u32>,
}

/// The most accounts one keystore keeps.
pub const MOST_ACCOUNTS: usize = 100;

fn derive_key(
  passphrase: &str,
  salt: &[u8],
  n: u64,
  r: u32,
  p: u32,
) -> Result<Zeroizing<[u8; 32]>> {
  if !n.is_power_of_two() || !(2..=1 << 20).contains(&n) || r == 0 || r > 32 || p == 0 || p > 16 {
    return Err(Error::invalid(
      "The keystore's scrypt parameters are out of range",
    ));
  }
  let params = scrypt::Params::new(n.trailing_zeros() as u8, r, p, 32)
    .map_err(|_| Error::invalid("The keystore's scrypt parameters are out of range"))?;
  let normalized = Zeroizing::new(passphrase.nfkc().collect::<String>());
  let mut key = Zeroizing::new([0u8; 32]);
  scrypt::scrypt(normalized.as_bytes(), salt, &params, key.as_mut())
    .map_err(|err| Error::bug(err.to_string()))?;
  Ok(key)
}

/// Seals a phrase into a new keystore. Refuses to overwrite one: that would lose the coins it holds.
pub fn create_keystore(
  store: &dyn Store,
  phrase: &str,
  passphrase: &str,
  account: u32,
  now_ms: u64,
) -> Result<KeystoreInfo> {
  if passphrase.chars().count() < MIN_PASSPHRASE {
    return Err(Error::invalid(format!(
      "The passphrase needs at least {MIN_PASSPHRASE} characters"
    )));
  }
  if store.read(KEYSTORE)?.is_some() {
    return Err(Error::invalid(format!(
      "{} already exists; move it away first (it may hold coins)",
      store.location(KEYSTORE)
    )));
  }
  let phrase = Zeroizing::new(normalize_phrase(phrase));
  // opening a wallet checks the phrase (without echoing it) and gives the addresses kept in the clear
  let (addresses, change, xpubs) = derive_account(&phrase, account)?;

  let (kdf, cipher, ciphertext) = seal(&phrase, passphrase)?;
  let document = Document {
    version: VERSION,
    kdf,
    cipher,
    ciphertext,
    addresses,
    change,
    created: iso_time(now_ms),
    account,
    xpubs: Some(xpubs),
    accounts: Vec::new(),
  };
  if !store.create(KEYSTORE, &to_json(&document))? {
    return Err(Error::invalid(format!(
      "{} already exists; move it away first (it may hold coins)",
      store.location(KEYSTORE)
    )));
  }
  Ok(info(&document))
}

/// An account's first receive and change addresses and its public keys, on every chain.
fn derive_account(phrase: &str, account: u32) -> Result<(Addresses, Addresses, Xpubs)> {
  let options = WalletOptions {
    account,
    ..WalletOptions::default()
  };
  let mut addresses = Addresses::default();
  let mut change = Addresses::default();
  let mut xpubs = Xpubs::default();
  for (network, receive, change_address, xpub) in [
    (
      Network::Mainnet,
      &mut addresses.mainnet,
      &mut change.mainnet,
      &mut xpubs.mainnet,
    ),
    (
      Network::Testnet,
      &mut addresses.testnet,
      &mut change.testnet,
      &mut xpubs.testnet,
    ),
    (
      Network::Regtest,
      &mut addresses.regtest,
      &mut change.regtest,
      &mut xpubs.regtest,
    ),
  ] {
    let wallet = Wallet::from_mnemonic_with(phrase, network, &options)?;
    *receive = wallet.receive(0).address;
    *change_address = wallet.change(0).address;
    *xpub = wallet.xpub();
  }
  Ok((addresses, change, xpubs))
}

/// Adds another account of the phrase: `account`, or the one after the highest kept. The passphrase opens the phrase
/// to derive its keys (hardened, so the public keys alone can't). Refused when the keystore has it already.
pub fn add_account(store: &dyn Store, passphrase: &str, account: Option<u32>) -> Result<u32> {
  let mut document = read_document(store)?;
  let phrase = decrypt(&document, passphrase)?;
  let kept = accounts_of(&document);
  let account = match account {
    Some(account) => account,
    None => kept
      .iter()
      .max()
      .and_then(|n| n.checked_add(1))
      .ok_or_else(|| Error::invalid("No account number is left"))?,
  };
  if kept.contains(&account) {
    return Err(Error::invalid(format!(
      "This wallet has account {account} already"
    )));
  }
  if kept.len() >= MOST_ACCOUNTS {
    return Err(Error::invalid(format!(
      "A wallet keeps {MOST_ACCOUNTS} accounts at most"
    )));
  }
  let (addresses, change, xpubs) = derive_account(&phrase, account)?;
  document.accounts.push(MoreAccount {
    account,
    addresses,
    change,
    xpubs,
  });
  store.write(KEYSTORE, &to_json(&document))?;
  Ok(account)
}

/// Every account the keystore keeps, the first one first.
fn accounts_of(document: &Document) -> Vec<u32> {
  std::iter::once(document.account)
    .chain(document.accounts.iter().map(|more| more.account))
    .collect()
}

/// An account's addresses in the clear and its public keys (None: the first account's, not added yet).
fn account_keys(
  document: &Document,
  account: u32,
) -> Result<(&Addresses, &Addresses, Option<&Xpubs>)> {
  if account == document.account {
    return Ok((
      &document.addresses,
      &document.change,
      document.xpubs.as_ref(),
    ));
  }
  document
    .accounts
    .iter()
    .find(|more| more.account == account)
    .map(|more| (&more.addresses, &more.change, Some(&more.xpubs)))
    .ok_or_else(|| Error::invalid(format!("This wallet has no account {account}")))
}

/// A phrase sealed with a passphrase: a fresh salt and IV, scrypt at this keystore's parameters, AES-256-GCM.
fn seal(phrase: &str, passphrase: &str) -> Result<(Kdf, Cipher, String)> {
  let mut salt = [0u8; 16];
  let mut iv = [0u8; 12];
  thread_rng().fill_bytes(&mut salt);
  thread_rng().fill_bytes(&mut iv);
  let key = derive_key(passphrase, &salt, 1 << LOG_N, R, P)?;
  let cipher =
    Aes256Gcm::new_from_slice(key.as_ref()).map_err(|err| Error::bug(err.to_string()))?;
  let mut sealed = cipher
    .encrypt(Nonce::from_slice(&iv), phrase.as_bytes())
    .map_err(|err| Error::bug(err.to_string()))?;
  // AES-GCM's output is the ciphertext, then the 16-byte tag, which the file keeps apart
  let tag = sealed.split_off(sealed.len() - 16);
  let ciphertext = hex::encode(&sealed);
  sealed.zeroize();
  Ok((
    Kdf {
      name: "scrypt".into(),
      n: 1 << LOG_N,
      r: R,
      p: P,
      salt: hex::encode(salt),
    },
    Cipher {
      name: "aes-256-gcm".into(),
      iv: hex::encode(iv),
      tag: hex::encode(tag),
    },
    ciphertext,
  ))
}

/// Seals the keystore's phrase again with a new passphrase; the current one opens it first (WrongPassphrase when it
/// doesn't). Everything else in the file stays as it is.
pub fn change_passphrase(store: &dyn Store, current: &str, passphrase: &str) -> Result<()> {
  if passphrase.chars().count() < MIN_PASSPHRASE {
    return Err(Error::invalid(format!(
      "The passphrase needs at least {MIN_PASSPHRASE} characters"
    )));
  }
  let mut document = read_document(store)?;
  let phrase = decrypt(&document, current)?;
  let (kdf, cipher, ciphertext) = seal(&phrase, passphrase)?;
  document.kdf = kdf;
  document.cipher = cipher;
  document.ciphertext = ciphertext;
  store.write(KEYSTORE, &to_json(&document))
}

fn info(document: &Document) -> KeystoreInfo {
  KeystoreInfo {
    addresses: document.addresses.clone(),
    change: document.change.clone(),
    created: document.created.clone(),
    account: document.account,
    accounts: accounts_of(document),
  }
}

/// An account's first receive and change addresses, in the clear: no passphrase needed.
pub fn account_addresses(store: &dyn Store, account: u32) -> Result<(Addresses, Addresses)> {
  let document = read_document(store)?;
  let (addresses, change, _) = account_keys(&document, account)?;
  Ok((addresses.clone(), change.clone()))
}

fn read_document(store: &dyn Store) -> Result<Document> {
  let document = read_json::<Document>(store, KEYSTORE)?.ok_or(Error::NoWallet)?;
  if document.version != VERSION
    || document.kdf.name != "scrypt"
    || document.cipher.name != "aes-256-gcm"
  {
    return Err(Error::file(
      store.location(KEYSTORE),
      format!("is not a version {VERSION} keystore"),
    ));
  }
  Ok(document)
}

/// Whether there is a keystore.
pub fn keystore_exists(store: &dyn Store) -> Result<bool> {
  Ok(store.read(KEYSTORE)?.is_some())
}

/// The keystore's public part: addresses and creation time. No passphrase needed.
pub fn keystore_info(store: &dyn Store) -> Result<KeystoreInfo> {
  Ok(info(&read_document(store)?))
}

fn decrypt(document: &Document, passphrase: &str) -> Result<Zeroizing<String>> {
  let bad = |_| Error::invalid("The keystore is damaged (bad hex)");
  let salt = hex::decode(&document.kdf.salt).map_err(bad)?;
  let iv = hex::decode(&document.cipher.iv).map_err(bad)?;
  let mut sealed = hex::decode(&document.ciphertext).map_err(bad)?;
  sealed.extend(hex::decode(&document.cipher.tag).map_err(bad)?);
  if iv.len() != 12 {
    return Err(Error::invalid("The keystore is damaged (bad IV)"));
  }
  let key = derive_key(
    passphrase,
    &salt,
    document.kdf.n,
    document.kdf.r,
    document.kdf.p,
  )?;
  let cipher =
    Aes256Gcm::new_from_slice(key.as_ref()).map_err(|err| Error::bug(err.to_string()))?;
  let phrase = cipher
    .decrypt(Nonce::from_slice(&iv), sealed.as_slice())
    .map_err(|_| Error::WrongPassphrase)?;
  String::from_utf8(phrase)
    .map(Zeroizing::new)
    .map_err(|_| Error::invalid("The keystore is damaged (not text)"))
}

/// Opens the wallet in the keystore for one network. A keystore whose clear-text address disagrees with its phrase
/// was edited: it is refused, so nobody funds the wrong address. A keystore without public keys (the `ni` CLI's)
/// gets them, so the wallet can plan while it is locked from then on.
pub fn open_keystore(store: &dyn Store, passphrase: &str, network: Network) -> Result<Wallet> {
  let account = read_document(store)?.account;
  Ok(
    open_accounts(store, passphrase, network)?
      .into_iter()
      .find(|wallet| wallet.account() == account)
      .expect("the first account is always opened"),
  )
}

/// Opens every account of the keystore for one network, the first one first, each checked against its addresses.
pub fn open_accounts(store: &dyn Store, passphrase: &str, network: Network) -> Result<Vec<Wallet>> {
  let mut document = read_document(store)?;
  let phrase = decrypt(&document, passphrase)?;
  let options = WalletOptions {
    account: document.account,
    ..WalletOptions::default()
  };
  let mut wallets = Vec::new();
  for account in accounts_of(&document) {
    let wallet = Wallet::from_mnemonic_with(
      &phrase,
      network,
      &WalletOptions {
        account,
        ..options.clone()
      },
    )?;
    let (addresses, _, _) = account_keys(&document, account)?;
    if wallet.receive(0).address != addresses.get(network) {
      return Err(Error::file(
        store.location(KEYSTORE),
        "doesn't match its addresses",
      ));
    }
    wallets.push(wallet);
  }
  if document.xpubs.is_none() {
    let xpub = |network| Wallet::from_mnemonic_with(&phrase, network, &options).map(|w| w.xpub());
    document.xpubs = Some(Xpubs {
      mainnet: xpub(Network::Mainnet)?,
      testnet: xpub(Network::Testnet)?,
      regtest: xpub(Network::Regtest)?,
    });
    store.write(KEYSTORE, &to_json(&document))?;
  }
  Ok(wallets)
}

/// The wallet as a locked one plans with: its public keys, for one network. None when the keystore has none yet (the
/// `ni` CLI's, until its first unlock here). Refused, like open_keystore, when they don't give its addresses.
pub fn watch_keystore(store: &dyn Store, network: Network) -> Result<Option<Wallet>> {
  let account = read_document(store)?.account;
  watch_account(store, network, account)
}

/// One account's watch-only wallet, as watch_keystore gives the first's.
pub fn watch_account(store: &dyn Store, network: Network, account: u32) -> Result<Option<Wallet>> {
  let document = read_document(store)?;
  let (addresses, change, xpubs) = account_keys(&document, account)?;
  let Some(xpubs) = xpubs else {
    return Ok(None);
  };
  let wallet = Wallet::watch_only(xpubs.get(network), network, account)?;
  if wallet.receive(0).address != addresses.get(network)
    || wallet.change(0).address != change.get(network)
  {
    return Err(Error::file(
      store.location(KEYSTORE),
      "doesn't match its addresses",
    ));
  }
  Ok(Some(wallet))
}

/// The phrase itself, for a backup: the caller must only show it to a person.
pub fn reveal_mnemonic(store: &dyn Store, passphrase: &str) -> Result<Zeroizing<String>> {
  decrypt(&read_document(store)?, passphrase)
}

#[cfg(test)]
mod tests {
  use {super::*, crate::store::MemStore};

  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  #[test]
  fn seal_and_open() {
    let store = MemStore::new();
    assert!(matches!(keystore_info(&store), Err(Error::NoWallet)));
    assert!(create_keystore(&store, PHRASE, "short", 0, 0).is_err());
    let info = create_keystore(&store, PHRASE, "correct horse", 0, 0).unwrap();
    let regtest = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    assert_eq!(info.addresses.regtest, regtest.receive(0).address);
    assert_eq!(
      info.change.get(Network::Playground),
      regtest.change(0).address
    );
    assert!(create_keystore(&store, PHRASE, "correct horse", 0, 0).is_err());
    let text = String::from_utf8(store.read(KEYSTORE).unwrap().unwrap()).unwrap();
    assert!(!text.contains("abandon"));
    assert!(text.contains("\"N\": 131072"));
    assert!(matches!(
      open_keystore(&store, "wrong horse", Network::Regtest),
      Err(Error::WrongPassphrase)
    ));
    let wallet = open_keystore(&store, "correct horse", Network::Playground).unwrap();
    assert_eq!(wallet.receive(0), regtest.receive(0));
    // locked, it still plans: the same keys, no signing
    let watch = watch_keystore(&store, Network::Playground)
      .unwrap()
      .unwrap();
    assert_eq!(watch.receive(0), regtest.receive(0));
    assert_eq!(watch.recovery_pubkey(), regtest.recovery_pubkey());
    assert!(!watch.can_sign());
    // public keys that don't give its addresses: refused
    let edited = text.replace(
      &info.addresses.regtest,
      &Wallet::from_mnemonic(PHRASE, Network::Mainnet)
        .unwrap()
        .receive(0)
        .address,
    );
    let other = MemStore::new();
    other.write(KEYSTORE, edited.as_bytes()).unwrap();
    assert!(watch_keystore(&other, Network::Regtest).is_err());
    assert_eq!(
      reveal_mnemonic(&store, "correct horse").unwrap().as_str(),
      PHRASE
    );
  }

  // A keystore written by the `ni` CLI (packages/skill, keystore.js) with the passphrase "e2e passphrase, regtest
  // only" and the public test phrase: the Rust wallet opens it.
  #[test]
  fn a_new_passphrase() {
    let store = MemStore::new();
    let info = create_keystore(&store, PHRASE, "correct horse", 0, 0).unwrap();
    assert!(matches!(
      change_passphrase(&store, "wrong horse", "battery staple"),
      Err(Error::WrongPassphrase)
    ));
    assert!(change_passphrase(&store, "correct horse", "short").is_err());
    change_passphrase(&store, "correct horse", "battery staple").unwrap();
    assert!(matches!(
      open_keystore(&store, "correct horse", Network::Regtest),
      Err(Error::WrongPassphrase)
    ));
    let wallet = open_keystore(&store, "battery staple", Network::Regtest).unwrap();
    assert_eq!(wallet.receive(0).address, info.addresses.regtest);
    assert_eq!(keystore_info(&store).unwrap(), info);
  }

  #[test]
  fn opens_the_clis_keystores() {
    let store = MemStore::new();
    store
      .write(KEYSTORE, include_bytes!("../tests/fixtures/keystore.json"))
      .unwrap();
    // no public keys until it is unlocked here once
    assert!(watch_keystore(&store, Network::Regtest).unwrap().is_none());
    let wallet = open_keystore(&store, "e2e passphrase, regtest only", Network::Regtest).unwrap();
    assert_eq!(
      wallet.receive(0),
      Wallet::from_mnemonic(PHRASE, Network::Regtest)
        .unwrap()
        .receive(0)
    );
    let watch = watch_keystore(&store, Network::Mainnet).unwrap().unwrap();
    assert_eq!(
      watch.receive(0),
      Wallet::from_mnemonic(PHRASE, Network::Mainnet)
        .unwrap()
        .receive(0)
    );
    // the rest of the file is as the CLI wrote it
    let document =
      serde_json::from_slice::<serde_json::Value>(&store.read(KEYSTORE).unwrap().unwrap()).unwrap();
    let fixture = serde_json::from_slice::<serde_json::Value>(include_bytes!(
      "../tests/fixtures/keystore.json"
    ))
    .unwrap();
    for key in [
      "version",
      "kdf",
      "cipher",
      "ciphertext",
      "addresses",
      "change",
      "created",
    ] {
      assert_eq!(document[key], fixture[key], "{key}");
    }
  }
}
