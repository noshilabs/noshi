// The wallet's addresses as it uses them (BIP86, keys.rs): coins come in at receive(0), the address it gives out;
// inscriptions it makes go to receive(1), apart from the coins, so a payment from another wallet never spends one by
// accident; and each spend's change goes to a change address of its own, change(n) with n counting up. A wallet from
// before kept its change at change(0), which is always followed.
//
//   addresses.json   { "<network>": { "change": 4, "live": [0, 2] } }
//                    change: the next spend's change index (every one below it was used); live: ones that held
//                    coins the last time they were looked at
//
// So a balance asks ord about a handful of addresses however many spends there were: receive(0) and (1), the newest
// RECENT change addresses, and the older ones still holding something. A wallet new to this $NI_HOME (imported, or
// the `ni` CLI's from before) finds its change by looking at the first GAP change addresses once.

use {
  crate::{
    error::Result,
    keys::Wallet,
    network::Network,
    store::{Store, read_json, write_json},
  },
  serde::{Deserialize, Serialize},
  std::collections::{BTreeMap, BTreeSet},
};

pub const ADDRESSES: &str = "addresses.json";
/// The receive address inscriptions go to.
pub const INSCRIPTIONS: u32 = 1;
/// The newest change addresses that are always looked at: a spend's change may still be on its way there.
const RECENT: u32 = 3;
/// How many change addresses a wallet new to this $NI_HOME looks at once, as wallets restoring a phrase do.
pub const GAP: u32 = 20;

/// One network's change addresses.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Change {
  /// the next spend's change index
  pub change: u32,
  /// indices that held coins when last looked at
  #[serde(default)]
  pub live: BTreeSet<u32>,
}

impl Change {
  /// The change indices worth looking at: change(0), the live ones and the newest RECENT.
  pub fn watched(&self) -> Vec<u32> {
    let mut indices = self.live.clone();
    indices.insert(0);
    indices.extend(self.change.saturating_sub(RECENT)..self.change);
    indices.into_iter().collect()
  }

  /// A spend sent change to `index`: the next one goes past it.
  pub fn used(&mut self, index: u32) {
    // Older clients omit recent coins from live. Give any address leaving the
    // recent window a last scan, so untouched change never falls off the list.
    let next = self.change.max(index + 1);
    self
      .live
      .extend(self.change.saturating_sub(RECENT)..self.change.min(next.saturating_sub(RECENT)));
    self.change = next;
    self.live.insert(index);
  }

  /// What a look at the watched addresses found: the indices holding something stay live, the rest are let go (the
  /// newest RECENT are looked at anyway).
  pub fn seen(&mut self, holding: &BTreeSet<u32>) {
    // Recent coins may leave the window on the very next publication.
    self.live.clone_from(holding);
  }
}

fn load_all(store: &dyn Store) -> Result<BTreeMap<String, Change>> {
  Ok(read_json(store, ADDRESSES)?.unwrap_or_default())
}

/// A network's change addresses; None when this $NI_HOME never looked (Ni::discover).
pub fn load(store: &dyn Store, network: Network) -> Result<Option<Change>> {
  Ok(load_all(store)?.remove(network.as_str()))
}

pub fn save(store: &dyn Store, network: Network, change: &Change) -> Result<()> {
  let mut all = load_all(store)?;
  if all.get(network.as_str()) == Some(change) {
    return Ok(());
  }
  all.insert(network.as_str().into(), change.clone());
  write_json(store, ADDRESSES, &all)
}

/// Where inscriptions go.
pub fn inscription_address(wallet: &Wallet) -> String {
  wallet.receive(INSCRIPTIONS).address
}

/// The change index of one of the wallet's addresses, when it is a change address.
pub fn change_index(wallet: &Wallet, address: &str) -> Option<u32> {
  let info = wallet.owns(address)?;
  let mut parts = info.path.rsplit('/');
  let index = parts.next()?.parse().ok()?;
  (parts.next()? == "1").then_some(index)
}

#[cfg(test)]
mod tests {
  use {super::*, crate::store::MemStore};

  #[test]
  fn separate_change_remains_visible_across_a_long_publication() {
    let mut change = Change::default();
    change.used(5);
    // The previous wallet kept recent outputs out of the live set.
    change.live.clear();
    change.used(6);
    change.used(7);
    change.used(8);
    assert!(change.watched().contains(&5));
    for next in 9..1110 {
      change.seen(&BTreeSet::from([5, next - 1]));
      change.used(next);
      assert!(change.watched().contains(&5));
      assert!(change.watched().len() <= 6);
    }
    change.seen(&BTreeSet::from([1109]));
    assert!(!change.watched().contains(&5));
  }

  #[test]
  fn change_counts_up_and_old_ones_are_let_go() {
    let mut change = Change::default();
    assert_eq!(change.watched(), [0]);
    for index in 0..6 {
      change.used(index);
    }
    assert_eq!(change.change, 6);
    assert_eq!(change.watched(), [0, 1, 2, 3, 4, 5]);
    // only 1 and 4 hold coins: 4 is among the newest three anyway, 1 stays live, the others go
    change.seen(&BTreeSet::from([1, 4]));
    assert_eq!(change.live, BTreeSet::from([1, 4]));
    assert_eq!(change.watched(), [0, 1, 3, 4, 5]);
    // a plan made before another's confirm may pay to an index already passed
    change.used(2);
    assert_eq!(change.change, 6);
    assert!(change.live.contains(&2));

    let store = MemStore::new();
    assert_eq!(load(&store, Network::Regtest).unwrap(), None);
    save(&store, Network::Regtest, &change).unwrap();
    assert_eq!(load(&store, Network::Regtest).unwrap(), Some(change));
    assert_eq!(load(&store, Network::Playground).unwrap(), None);

    // the BIP86 test-vector phrase (public)
    let phrase = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    let wallet = Wallet::from_mnemonic(phrase, Network::Regtest).unwrap();
    assert_eq!(change_index(&wallet, &wallet.change(7).address), Some(7));
    assert_eq!(change_index(&wallet, &wallet.receive(7).address), None);
    assert_eq!(inscription_address(&wallet), wallet.receive(1).address);
  }
}
