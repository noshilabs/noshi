// Several accounts from one phrase, as BIP-44 has them: m/86'/coin'/N', each its own wallet. Account N has its own
// addresses, so its own coins, inscriptions, names, sites and tokens on the chain, and here its own files: its journal
// (Activity), coin notes, change addresses, sales, agents' allowances and what they spent, and the approvals they
// asked for. The keystore keeps every account's public keys (keystore.rs); nothing else is shared with the others but
// the phrase, the servers (config.json), the browser's bookmarks, history and address book, and which account is in
// use (accounts.json).
//
// The keystore's first account (0, unless it was made with --account) keeps its files where they have always been, at
// the top of $NI_HOME, so a wallet from before accounts loads as it was. Another account's files are under
// accounts/<N>/, the same names: AccountStore puts them there, and every caller that opens $NI_HOME's store for a
// wallet goes through home_store, so the terminal, the app and the agents agree on where an account's files are.
//
//   accounts.json   { "current": 1, "names": { "0": "Main", "1": "Savings" } }
//   accounts/1/     journal/, coins.json, addresses.json, apps.json, allowances.json, approvals/, …
//
// A new account starts empty: no coins until some are sent to it. A restore (an imported phrase) looks for funds at
// the next few accounts and adds those that have some (Ni::discover_accounts), as BIP-44 discovery does, stopping at
// the first one with nothing.

use {
  crate::{
    config::CONFIG,
    error::{Error, Result},
    keystore::{self, KEYSTORE, keystore_exists, keystore_info},
    network::Network,
    store::{Store, read_json, write_json},
  },
  serde::{Deserialize, Serialize},
  std::{collections::BTreeMap, sync::Arc},
};

/// Which account is in use, and the names given to them: at the top of $NI_HOME, for every account.
pub const ACCOUNTS: &str = "accounts.json";
/// Where an account other than the first keeps its files.
const ACCOUNTS_DIR: &str = "accounts";
/// The longest name, in characters.
pub const MOST_NAME: usize = 40;
/// How many accounts past the last one with funds a restore looks at: the next one only, as BIP-44's gap of one
/// account, and never more than this many in all.
pub const DISCOVER_AT_MOST: u32 = 10;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct AccountsFile {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  current: Option<u32>,
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  names: BTreeMap<u32, String>,
}

/// An account, as the terminal and the app list them.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
  /// its BIP-44 account number: m/86'/coin'/index'
  pub index: u32,
  pub name: String,
  /// the one in use
  pub current: bool,
  /// the keystore's first, whose files are at the top of $NI_HOME
  pub first: bool,
  /// where its coins come in (receive 0) on this network
  pub address: String,
}

/// The files at the top of $NI_HOME that every account shares: the keystore (one phrase), the servers, which account
/// is in use, and the browser's own (bookmarks, history, places, the address book).
fn shared(key: &str) -> bool {
  key == KEYSTORE
    || key == CONFIG
    || key == ACCOUNTS
    || key == "browser"
    || key.starts_with("browser/")
}

/// One account's view of $NI_HOME: its own files under accounts/<N>/, the shared ones where they are.
pub struct AccountStore {
  root: Arc<dyn Store>,
  account: u32,
  /// "accounts/<N>/", or nothing for the keystore's first account
  prefix: String,
}

impl AccountStore {
  fn key(&self, key: &str) -> String {
    if self.prefix.is_empty() || shared(key) {
      key.to_string()
    } else {
      format!("{}{key}", self.prefix)
    }
  }
}

impl Store for AccountStore {
  fn read(&self, key: &str) -> Result<Option<Vec<u8>>> {
    self.root.read(&self.key(key))
  }

  fn write(&self, key: &str, bytes: &[u8]) -> Result<()> {
    self.root.write(&self.key(key), bytes)
  }

  fn create(&self, key: &str, bytes: &[u8]) -> Result<bool> {
    self.root.create(&self.key(key), bytes)
  }

  fn list(&self, dir: &str) -> Result<Vec<String>> {
    self.root.list(&self.key(dir))
  }

  fn remove(&self, key: &str) -> Result<()> {
    self.root.remove(&self.key(key))
  }

  fn location(&self, key: &str) -> String {
    self.root.location(&self.key(key))
  }

  fn account(&self) -> Option<u32> {
    Some(self.account)
  }
}

fn load(store: &dyn Store) -> Result<AccountsFile> {
  Ok(read_json(store, ACCOUNTS)?.unwrap_or_default())
}

/// The account in use: the one chosen last (`noshi wallet account use`, the app's switch), else the keystore's first.
/// None without a wallet.
pub fn current_account(store: &dyn Store) -> Result<Option<u32>> {
  if !keystore_exists(store)? {
    return Ok(None);
  }
  let info = keystore_info(store)?;
  Ok(Some(
    load(store)?
      .current
      .filter(|n| info.accounts.contains(n))
      .unwrap_or(info.account),
  ))
}

/// $NI_HOME's store as an account sees it: `account`, else the one in use. Refused for an account the wallet doesn't
/// have. Without a wallet yet, the store as it is.
pub fn home_store(root: Arc<dyn Store>, account: Option<u32>) -> Result<Arc<dyn Store>> {
  if !keystore_exists(root.as_ref())? {
    if let Some(account) = account {
      return Err(Error::invalid(format!(
        "There is no wallet yet, so no account {account}"
      )));
    }
    return Ok(root);
  }
  let info = keystore_info(root.as_ref())?;
  let account = match account {
    Some(account) if !info.accounts.contains(&account) => {
      return Err(Error::invalid(format!(
        "This wallet has no account {account} (it has {}): add one with `noshi wallet account add`",
        list_words(&info.accounts)
      )));
    }
    Some(account) => account,
    None => current_account(root.as_ref())?.unwrap_or(info.account),
  };
  let prefix = match account == info.account {
    true => String::new(),
    false => format!("{ACCOUNTS_DIR}/{account}/"),
  };
  Ok(Arc::new(AccountStore {
    root,
    account,
    prefix,
  }))
}

fn list_words(accounts: &[u32]) -> String {
  accounts
    .iter()
    .map(u32::to_string)
    .collect::<Vec<_>>()
    .join(", ")
}

/// Puts an account in use, for the terminal, the app and agents opened after this.
pub fn use_account(store: &dyn Store, account: u32) -> Result<()> {
  let info = keystore_info(store)?;
  if !info.accounts.contains(&account) {
    return Err(Error::invalid(format!(
      "This wallet has no account {account} (it has {})",
      list_words(&info.accounts)
    )));
  }
  let mut file = load(store)?;
  file.current = Some(account);
  write_json(store, ACCOUNTS, &file)
}

/// A name for an account, as it shows in the wallet's header and every review; an empty one gives back the default.
pub fn name_account(store: &dyn Store, account: u32, name: &str) -> Result<()> {
  let info = keystore_info(store)?;
  if !info.accounts.contains(&account) {
    return Err(Error::invalid(format!(
      "This wallet has no account {account}"
    )));
  }
  let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
  if name.chars().count() > MOST_NAME {
    return Err(Error::invalid(format!(
      "An account's name is at most {MOST_NAME} characters"
    )));
  }
  let mut file = load(store)?;
  match name.is_empty() {
    true => file.names.remove(&account),
    false => file.names.insert(account, name),
  };
  write_json(store, ACCOUNTS, &file)
}

/// An account's name: the one given, else "Main" for the first and "Account N" for the others.
pub fn account_name(store: &dyn Store, account: u32) -> Result<String> {
  let first = keystore_info(store)?.account;
  Ok(name_of(&load(store)?, account, first))
}

fn name_of(file: &AccountsFile, account: u32, first: u32) -> String {
  file
    .names
    .get(&account)
    .cloned()
    .unwrap_or_else(|| match account == first {
      true => "Main".into(),
      false => format!("Account {account}"),
    })
}

/// Every account of the wallet, the first one first, with the one in use marked.
pub fn accounts(store: &dyn Store, network: Network) -> Result<Vec<Account>> {
  let info = keystore_info(store)?;
  let file = load(store)?;
  let current = current_account(store)?;
  info
    .accounts
    .iter()
    .map(|&index| {
      let (addresses, _) = keystore::account_addresses(store, index)?;
      Ok(Account {
        index,
        name: name_of(&file, index, info.account),
        current: Some(index) == current,
        first: index == info.account,
        address: addresses.get(network).to_string(),
      })
    })
    .collect()
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{keystore::create_keystore, store::MemStore},
  };

  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  #[test]
  fn each_account_keeps_its_own_files_and_shares_the_rest() {
    let root: Arc<dyn Store> = Arc::new(MemStore::new());
    // no wallet yet: the store as it is
    assert!(home_store(root.clone(), None).unwrap().account().is_none());
    assert!(home_store(root.clone(), Some(1)).is_err());
    create_keystore(root.as_ref(), PHRASE, "correct horse", 0, 0).unwrap();
    assert_eq!(current_account(root.as_ref()).unwrap(), Some(0));
    assert!(home_store(root.clone(), Some(1)).is_err());
    assert_eq!(
      keystore::add_account(root.as_ref(), "correct horse", None).unwrap(),
      1
    );
    assert!(keystore::add_account(root.as_ref(), "correct horse", Some(1)).is_err());
    assert!(keystore::add_account(root.as_ref(), "wrong horse", None).is_err());

    // the first account's files where they always were; account 1's under accounts/1/; shared ones shared
    let first = home_store(root.clone(), None).unwrap();
    let second = home_store(root.clone(), Some(1)).unwrap();
    assert_eq!((first.account(), second.account()), (Some(0), Some(1)));
    first.write("coins.json", b"0").unwrap();
    second.write("coins.json", b"1").unwrap();
    second.write("journal/a.json", b"{}").unwrap();
    second
      .write("browser/regtest/contacts.json", b"[]")
      .unwrap();
    assert_eq!(root.read("coins.json").unwrap().unwrap(), b"0");
    assert_eq!(root.read("accounts/1/coins.json").unwrap().unwrap(), b"1");
    assert_eq!(second.list("journal").unwrap(), ["a.json"]);
    assert!(first.list("journal").unwrap().is_empty());
    assert!(
      root
        .read("browser/regtest/contacts.json")
        .unwrap()
        .is_some()
    );
    assert_eq!(second.read(KEYSTORE).unwrap(), root.read(KEYSTORE).unwrap());

    // in use, named, listed
    use_account(second.as_ref(), 1).unwrap();
    assert!(use_account(root.as_ref(), 7).is_err());
    assert_eq!(home_store(root.clone(), None).unwrap().account(), Some(1));
    name_account(root.as_ref(), 1, "  Savings  ").unwrap();
    assert!(name_account(root.as_ref(), 1, &"x".repeat(41)).is_err());
    let listed = accounts(root.as_ref(), Network::Regtest).unwrap();
    assert_eq!(
      listed
        .iter()
        .map(|a| (a.index, a.name.as_str(), a.current, a.first))
        .collect::<Vec<_>>(),
      [(0, "Main", false, true), (1, "Savings", true, false)]
    );
    assert_ne!(listed[0].address, listed[1].address);
    name_account(root.as_ref(), 1, "").unwrap();
    assert_eq!(account_name(root.as_ref(), 1).unwrap(), "Account 1");
  }
}
