// Ni: the wallet as the app, `ni` and `noshi mcp` use it (docs/APP.md). One per network: it holds that network's servers,
// the store ($NI_HOME), the unlocked keys and the plans waiting for a confirm.
//
//   plan_*()        builds a plan's transactions without signing them and keeps them, 30 minutes at most (plans.rs)
//   confirm()       signs, journals and sends a plan, if its coins and the chain are still as planned → an Operation
//   confirm_as()    the same for an agent, if its allowance lets it; otherwise the user decides
//   advance()       follows an operation one step: confirmed, then final
//   network_view()  the network now: node, mempool, the newest blocks and their NI ops, the indexes (netview.rs)
//   resolve()       Go to's input as a browser sees it, and fetch(), serve() and the network's lists (browse.rs)
//
// Every spend is checked twice before it leaves: the plan against what the chain says at confirm time, and each
// signed transaction against its plan (txid, size, fee, every envelope as ord reads it). Coins come in at receive(0),
// inscriptions go to receive(1), and each spend's change to a change address of its own (addresses.rs); the wallet's
// own transactions on their way count before ord has read them (settling.rs), so its change is spendable at once.

use {
  crate::{
    address::address_of,
    addresses::{self, Change, GAP},
    allowance::{
      Decision, Policy, Seals, Tally, load_ledger, load_policy, load_seals, needs_seal,
      save_ledger, save_policy, save_seals, sealed_network, unsealed_reason, untallied_reason,
    },
    chain::{Chain, Place, split_outpoint},
    clients::{Drip, Guestbook, NameInfo, RuneInfo, ltc_usd},
    config::{self, RpcAuth},
    envelope::parse_reveal,
    error::{Error, Result},
    etch::{self, ABANDONED, MATURE},
    http::Http,
    inscribe::{InscribePlan, sign_inscribe},
    journal::{
      self, COMMITTED, Entry, Hexes, OperationRecord, RECOVERED, SENT, SIGNED, Step as JournalStep,
      TxRef,
    },
    keys::{KeyInfo, Wallet},
    keystore::{self, KeystoreInfo},
    netview::{self, NetworkView},
    network::{Endpoints, Network},
    plan::{Money, OpState, Operation, OutputKind, Plan, PlanKind},
    runes::{self, RuneBalance, RuneCoin, RunicOutput, check_tx, mints_left},
    send::{CommitOutput, SendPlan, sign_recovery, sign_send},
    settling::{Layout, Sent, Settling},
    site::{SiteState, Version, write_state},
    store::{Clock, SecretStore, Store, iso_time, read_json, utc_day, write_json},
    tx::{HIGH_FEE_FACTOR, Location, MAX_FEE_RATE, MAX_TX_FEE, Signed, Utxo},
  },
  bitcoin::{Transaction, consensus::encode::deserialize_hex},
  serde::{Deserialize, Serialize},
  std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex, RwLock},
  },
  zeroize::Zeroizing,
};

/// How long a plan waits for its confirm.
pub(crate) const PLAN_LIFETIME_MS: u64 = 30 * 60 * 1000;
/// Confirmations after which an operation is final.
pub const FINAL_DEPTH: u32 = 6;
pub(crate) const NAMES: &str = "names.json";
const COINS: &str = "coins.json";
/// How long one of our transactions may be on its way before it no longer counts (settling.rs): one that went out
/// days ago and isn't final was dropped, or was mined long ago.
const SETTLING_MS: u64 = 3 * 24 * 60 * 60 * 1000;
/// How long a price read counts.
const PRICE_MS: u64 = 10 * 60 * 1000;

pub struct NiOptions {
  pub network: Network,
  pub endpoints: Endpoints,
  pub rpc_auth: Option<RpcAuth>,
  pub store: Arc<dyn Store>,
  pub http: Arc<dyn Http>,
  pub clock: Arc<dyn Clock>,
}

/// What any plan takes besides its own arguments: the Details a person can open.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
  /// litoshis per vbyte; the configured or estimated rate otherwise
  #[serde(default)]
  pub fee_rate: Option<f64>,
  /// what an output holding new inscriptions gets; 10,000 otherwise
  #[serde(default)]
  pub postage: Option<u64>,
  /// spend exactly these coins (`<txid>:<vout>`), none frozen or held; otherwise any spendable coin that isn't
  /// frozen
  #[serde(default)]
  pub coins: Option<Vec<String>>,
  /// where new inscriptions go; receive(0) otherwise
  #[serde(default)]
  pub destination: Option<String>,
  /// a tip in litoshis, to the network's tip address: a gift, only when the person asked for one
  #[serde(default)]
  pub tip: Option<u64>,
}

/// A step of a plan: one commit and reveal, or one transaction.
#[derive(Clone)]
pub(crate) enum Step {
  Inscribe {
    plan: Box<InscribePlan>,
    /// the journal's kind: site, version, files (a big version's files, in a reveal of their own), name, set, ring,
    /// sign, inscribe, etch
    kind: &'static str,
    /// each new inscription's path in a site, when it is a file
    paths: Vec<Option<String>>,
  },
  Send {
    plan: Box<SendPlan>,
    /// send, transfer, recover, mint or runes (a rune send)
    kind: &'static str,
    /// journal entries a sweep brings back
    sweeps: Vec<String>,
  },
}

impl Step {
  /// Its transactions' virtual size, and how many they are.
  pub(crate) fn size(&self) -> (usize, usize) {
    match self {
      Step::Inscribe { plan, .. } => (plan.commit.vsize + plan.reveal.vsize, 2),
      Step::Send { plan, .. } => (plan.vsize, 1),
    }
  }
}

/// What a node lets an unconfirmed transaction and its descendants weigh, and how many they may be (Litecoin Core's
/// -limitdescendantsize of 101,000 vB and -limitdescendantcount of 25, as Bitcoin Core's), less a margin. A plan's
/// steps go out while its transactions not yet in a block stay within them, counted as one chain, which they nearly
/// are (each commit is funded by the change of the one before); the next waits for a block (send_rest).
pub(crate) const CHAIN_VSIZE: usize = 95_000;
pub(crate) const CHAIN_TXS: usize = 24;

/// A mint's journal entry: what it pays in all and in fee, and that it was never sent, its repeat mint stopped early
/// (send_rest, stop_mints).
const MINT_SPENT: &str = "mintSpent";
const MINT_FEE: &str = "mintFee";
const MINT_STOPPED: &str = "mintStopped";

/// Whether a step of `size` (vsize, transactions) can go out after `unconfirmed`, by CHAIN_VSIZE and CHAIN_TXS. A step
/// after nothing unconfirmed always can: one standard pair is within them.
pub(crate) fn fits_chain(unconfirmed: (usize, usize), size: (usize, usize)) -> bool {
  unconfirmed.1 == 0
    || (unconfirmed.0 + size.0 <= CHAIN_VSIZE && unconfirmed.1 + size.1 <= CHAIN_TXS)
}

/// What must still hold when a plan is confirmed.
#[derive(Clone, Debug)]
pub(crate) enum Check {
  /// a coin ord listed is still unspent
  Unspent(String),
  /// an inscription is still where the plan found it
  At { id: String, satpoint: String },
  /// a site's HEAD is still the version the plan builds on
  Head { root: String, head: Option<String> },
  /// a name is still free, by the mirror
  Free(String),
  /// a rune can still be minted, by ord, `times` over (a repeat mint's): that many mints left of its cap
  Mintable { rune: String, times: u32 },
  /// a rune is still unetched, by ord, and this wallet isn't etching it already
  Unetched(String),
  /// an output holding runes still holds what the plan found on it, by ord, and no inscription
  Runes {
    outpoint: String,
    runes: Vec<(String, u128)>,
  },
}

/// A plan with everything confirming it needs; never stored, never shown (it holds the reveal keys).
#[derive(Clone)]
pub(crate) struct Prepared {
  pub plan: Plan,
  pub steps: Vec<Step>,
  pub checks: Vec<Check>,
  pub expires_ms: u64,
  pub name: Option<String>,
  pub site: Option<String>,
  /// a site folder and what its .ni.json says once the version is sent
  pub site_state: Option<(PathBuf, SiteState)>,
  /// a message to sign (message.sign): the address that signs it, and its words
  pub message: Option<(String, String)>,
}

/// Why a plan made a while ago (an agent's, waiting for the user) can't go through as it is now.
#[derive(Clone, Debug, PartialEq)]
pub enum OutOfDate {
  /// coins or parents it spends are gone
  Coins(Vec<String>),
  /// the site it publishes to has a newer version than the one it builds on (`head`, the newest now)
  Head { root: String, head: Option<String> },
}

/// An agent's confirm: done, or the user's to decide. (One is made per confirm and handed straight back, never kept in
/// a list, so the operation's size since it carries its money is no cost worth a box.)
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "result", rename_all = "kebab-case")]
#[allow(clippy::large_enum_variant)]
pub enum AgentConfirm {
  Confirmed { operation: Operation },
  NeedsApproval { reason: String },
  Denied { reason: String },
}

/// The wallet's money, in litoshis.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Balance {
  /// what plans may spend: confirmed coins, and the wallet's own change on its way (settling)
  pub spendable: u64,
  /// the part of spendable that is the wallet's own change, not in a block yet
  #[serde(skip_serializing_if = "is_zero")]
  pub settling: u64,
  /// mined coins that can't be spent for 100 blocks
  pub maturing: u64,
  /// coins the user froze
  pub frozen: u64,
  /// coins an app's purchase this wallet signed spends, while it holds them (asks.rs), and those the next steps of a
  /// publish gone out part way will spend
  #[serde(skip_serializing_if = "is_zero")]
  pub held: u64,
  /// inscriptions held
  pub inscriptions: Vec<String>,
}

/// One output at the wallet's addresses, for coin control.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Coin {
  pub outpoint: String,
  pub value: u64,
  pub address: String,
  pub confirmations: u32,
  pub inscriptions: Vec<String>,
  pub runes: bool,
  pub maturing: bool,
  pub frozen: bool,
  /// held for an app's purchase this wallet signed (asks.rs): not the wallet's to spend while that lasts
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub held: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub label: Option<String>,
  /// money that plans may spend: no inscriptions, no runes, mature, not frozen and not held
  pub spendable: bool,
  /// made by one of the wallet's own transactions on its way (settling.rs): not in a block yet, and trusted
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub settling: bool,
  /// in a sale box of the wallet's (asks.rs, boxed_coins): a thing still for sale after a purchase that died, the
  /// person's, never money; `noshi market home` brings it back
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub boxed: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct CoinNotes {
  #[serde(default)]
  frozen: Vec<String>,
  #[serde(default)]
  labels: BTreeMap<String, String>,
  /// coins an agent froze (freeze_as), by outpoint: that agent may thaw them; the user's freezes aren't here
  #[serde(
    default,
    rename = "frozenBy",
    skip_serializing_if = "BTreeMap::is_empty"
  )]
  frozen_by: BTreeMap<String, String>,
}

/// Where things stand.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
  pub network: Network,
  pub tip: Option<u32>,
  pub ord_height: Option<u32>,
  pub indexer_height: Option<u32>,
  pub address: Option<String>,
  pub locked: bool,
  /// what didn't answer, in plain words
  pub problems: Vec<String>,
}

pub struct Ni {
  network: Network,
  endpoints: Endpoints,
  pub(crate) chain: Chain,
  pub(crate) store: Arc<dyn Store>,
  pub(crate) clock: Arc<dyn Clock>,
  http: Arc<dyn Http>,
  /// where this network's tips go (config.rs); None: nothing can be tipped here
  tip_address: RwLock<Option<String>>,
  /// the inscription whose children are the featured neighborhoods (browse.rs), pinned in the release or set; None:
  /// the playground's own (its API says), else the oldest ring of each title
  pub(crate) directory: Option<String>,
  /// what the playground's API said its directory is, and when
  pub(crate) playground_directory: Mutex<Option<(Option<String>, u64)>>,
  /// what an LTC cost in US dollars, and when it was read
  price: Mutex<Option<(f64, u64)>>,
  wallet: RwLock<Option<Arc<Wallet>>>,
  /// every account's keys while unlocked (accounts.rs), so a switch to another account needs no passphrase again
  /// (adopt_keys); empty while locked
  keyring: RwLock<Vec<Arc<Wallet>>>,
  pub(crate) prepared: Mutex<HashMap<String, Prepared>>,
  /// held while an agent's confirm is weighed against its allowance and counted (confirm_as), so confirms at once
  /// are weighed one after the other; it holds the newest tally this process wrote or read (allowance.rs, Tally's n)
  counting: Mutex<u64>,
  /// where what agents spend on mainnet and testnet is counted, and the entry's name (keep_tally_in); None: nowhere,
  /// so no agent confirms by itself there
  tally: RwLock<Option<(Arc<dyn SecretStore>, String)>>,
  /// what apps handed the wallet, waiting for the sheet's button (asks.rs)
  pub(crate) asks: Mutex<HashMap<String, crate::asks::Asking>>,
  /// what market plans' confirms send to the Market (market.rs)
  pub(crate) market: crate::market::Waiting,
  /// what network_view() read about blocks, kept between reads
  views: netview::Cache,
  /// what browsing keeps: files by id, titles, block times, sites' files for a few seconds (browse.rs)
  pub(crate) browse: crate::browse::Cache,
  /// the most fee one transaction may pay, raised by the person for this session's spends (allow_fee); None: the
  /// network's config, else tx::MAX_TX_FEE
  fee_limit: RwLock<Option<u64>>,
}

impl Ni {
  pub fn new(options: NiOptions) -> Result<Self> {
    let chain = Chain::new(
      options.network,
      &options.endpoints,
      options.rpc_auth.as_ref(),
      options.http.clone(),
    )?;
    Ok(Self {
      network: options.network,
      endpoints: options.endpoints,
      chain,
      store: options.store,
      clock: options.clock,
      http: options.http,
      tip_address: RwLock::new(config::tip_address(options.network).map(Into::into)),
      directory: crate::browse::directory(options.network).map(Into::into),
      playground_directory: Mutex::new(None),
      price: Mutex::new(None),
      wallet: RwLock::new(None),
      keyring: RwLock::new(Vec::new()),
      prepared: Mutex::new(HashMap::new()),
      counting: Mutex::new(0),
      tally: RwLock::new(None),
      asks: Mutex::new(HashMap::new()),
      market: Mutex::new(HashMap::new()),
      views: netview::Cache::default(),
      browse: crate::browse::Cache::default(),
      fee_limit: RwLock::new(None),
    })
  }

  /// $NI_HOME (or `home`) with its config.json and the environment, as the `ni` CLI reads them; `network` overrides
  /// both (a --network flag).
  #[cfg(feature = "native")]
  pub fn open(home: Option<PathBuf>, network: Option<Network>) -> Result<Self> {
    Self::open_account(home, network, None)
  }

  /// As open, on one of the wallet's accounts (accounts.rs): `account`, else the one in use.
  #[cfg(feature = "native")]
  pub fn open_account(
    home: Option<PathBuf>,
    network: Option<Network>,
    account: Option<u32>,
  ) -> Result<Self> {
    let home = home
      .or_else(crate::store::FsStore::default_home)
      .ok_or_else(|| Error::Setup("No home folder: set NI_HOME".into()))?;
    let store = crate::accounts::home_store(Arc::new(crate::store::FsStore::new(home)), account)?;
    let config =
      crate::config::Config::load(store.as_ref(), |name| std::env::var(name).ok(), network)?;
    Self::new(NiOptions {
      network: config.network,
      endpoints: config.endpoints,
      rpc_auth: config.rpc_auth,
      store,
      http: Arc::new(crate::http::ReqwestHttp::new()?),
      clock: Arc::new(crate::store::SystemClock),
    })
  }

  pub fn network(&self) -> Network {
    self.network
  }

  pub fn endpoints(&self) -> &Endpoints {
    &self.endpoints
  }

  pub fn chain(&self) -> &Chain {
    &self.chain
  }

  pub fn store(&self) -> &dyn Store {
    self.store.as_ref()
  }

  /// The store, to keep: its account's view of $NI_HOME (accounts.rs).
  pub fn store_handle(&self) -> Arc<dyn Store> {
    self.store.clone()
  }

  pub(crate) fn http(&self) -> &dyn Http {
    self.http.as_ref()
  }

  pub(crate) fn now(&self) -> u64 {
    self.clock.now_ms()
  }

  /// The wallet's clock (ms): the day an agent's spending counts in is by it.
  pub fn now_ms(&self) -> u64 {
    self.now()
  }

  /// Where this network's tips go; None where the project has no tip address, and then nothing can be tipped.
  pub fn tip_address(&self) -> Option<String> {
    self.tip_address.read().expect("not poisoned").clone()
  }

  /// Sends tips somewhere else (a network of one's own, a test).
  pub fn set_tip_address(&self, address: Option<String>) {
    *self.tip_address.write().expect("not poisoned") = address;
  }

  /// Counts what agents confirm by themselves on mainnet and testnet in `keychain`, the OS keychain, under `account`
  /// (crates/ni-agent's keychain::tally_account): spent.json alone is a file an agent with a shell could delete
  /// (allowance.rs). Without it no agent confirms by itself there: the user does.
  pub fn keep_tally_in(&self, keychain: Arc<dyn SecretStore>, account: String) {
    // an account other than the first counts what its agents spend apart, as its allowances are its own
    let account = match self.store.account() {
      Some(n) if self.first_account() != Some(n) => format!("{account}#account-{n}"),
      _ => account,
    };
    *self.tally.write().expect("not poisoned") = Some((keychain, account));
  }

  /// Reads what an LTC costs, where coins are real money (for a tip's line), at most every ten minutes.
  pub(crate) async fn read_price(&self) {
    if !self.network.is_mainnet() {
      return;
    }
    let now = self.now();
    let known = *self.price.lock().expect("not poisoned");
    if known.is_some_and(|(_, at)| now < at + PRICE_MS) {
      return;
    }
    if let Some(usd) = ltc_usd(self.http.as_ref()).await {
      *self.price.lock().expect("not poisoned") = Some((usd, now));
    }
  }

  /// About what `lit` litoshis are in US dollars, to the cent, by a price read in the last ten minutes.
  pub(crate) fn usd(&self, lit: u64) -> Option<f64> {
    let (usd, at) = (*self.price.lock().expect("not poisoned"))?;
    (self.now() < at + PRICE_MS).then(|| (lit as f64 / 1e8 * usd * 100.0).round() / 100.0)
  }

  /// A rune ord says can be minted in the next block; refused when it has no mint, or its mint is over, capped out
  /// or not open yet.
  pub(crate) async fn mintable(&self, rune: &str) -> Result<RuneInfo> {
    let ord = self.chain.ord()?;
    let info = ord
      .rune(rune)
      .await?
      .ok_or_else(|| Error::NotFound(format!("No rune {rune} on {}", ord.base())))?;
    if !info.mintable {
      return Err(Error::invalid(format!(
        "{} can't be minted now: it has no open mint (closed, capped out, or not started)",
        info.entry.spaced_rune
      )));
    }
    Ok(info)
  }

  /// Refuses a rune that is etched already, by ord, or that this wallet is etching (a commit of its own maturing).
  pub(crate) async fn unetched(&self, rune: &str) -> Result<()> {
    let ord = self.chain.ord()?;
    if let Some(info) = ord.rune(rune).await? {
      return Err(Error::invalid(format!(
        "{} is etched already (rune {} on {}): pick another name",
        info.entry.spaced_rune,
        info.id,
        ord.base()
      )));
    }
    for entry in journal::entries(self.store.as_ref())? {
      if entry.network == self.network.as_str()
        && etch::is_maturing(&entry)
        && entry
          .extra
          .get(etch::RUNE)
          .and_then(serde_json::Value::as_str)
          == Some(rune)
      {
        let id = entry.operation().unwrap_or(&entry.id);
        return Err(Error::invalid(format!(
          "This wallet is etching {rune} already: its commit {} is maturing (noshi activity resume {id}; noshi \
           activity abandon {id} gives it up)",
          entry.id
        )));
      }
    }
    Ok(())
  }

  /// Refuses a name this wallet already has a claim in flight for (in the journal, not yet final or failed),
  /// preventing a second claim from paying and losing while the first sits in the mempool.
  pub(crate) fn unclaimed_locally(&self, name: &str) -> Result<()> {
    for record in journal::operation_records(self.store.as_ref())? {
      if record.network != self.network.as_str()
        || record.operation.kind != PlanKind::NameClaim
        || matches!(record.operation.state, OpState::Final | OpState::Failed)
      {
        continue;
      }
      if record.operation.name.as_deref() == Some(name) {
        return Err(Error::invalid(format!(
          "This wallet is already claiming {name} (operation {}): wait for it to confirm before claiming it again",
          record.operation.id
        )));
      }
    }
    Ok(())
  }

  /// Refuses a coin an etching's held reveal spends besides its commit (a parent of its inscription) while the commit
  /// matures: moved away, the reveal could never go out. ord's wallet keeps it out of reach the same way, as an
  /// inscription's output no plan of its own picks.
  pub(crate) fn kept_for_etching(&self, outpoint: &str, what: &str) -> Result<()> {
    for entry in journal::entries(self.store.as_ref())? {
      if entry.network == self.network.as_str()
        && etch::is_maturing(&entry)
        && etch::parent_coins(&entry)
          .iter()
          .any(|coin| coin == outpoint)
      {
        let id = entry.operation().unwrap_or(&entry.id);
        return Err(Error::invalid(format!(
          "{what} is a parent of the etching of {}, waiting to mature: its reveal spends {outpoint}, so it stays \
           where it is until the reveal goes (noshi activity resume {id}), unless the etching is given up first \
           (noshi activity abandon {id})",
          entry
            .extra
            .get(etch::RUNE)
            .and_then(serde_json::Value::as_str)
            .unwrap_or("a rune")
        )));
      }
    }
    Ok(())
  }

  /// No silent payments: what the transactions pay besides the network, postage and change is exactly what the plan
  /// shows, and that is at most one tip, to this network's tip address.
  fn check_payments(&self, prepared: &Prepared) -> Result<()> {
    let paid = crate::plans::payments(&prepared.steps, self.network);
    let shown = &prepared.plan.payments;
    if &paid != shown || paid.iter().map(|p| p.amount).sum::<u64>() != prepared.plan.fees.tip {
      return Err(Error::Stale(
        "its transactions pay something the plan doesn't show".into(),
      ));
    }
    let address = self.tip_address();
    if paid.len() > 1 || paid.iter().any(|p| Some(&p.address) != address.as_ref()) {
      return Err(Error::Stale(
        "its tip doesn't go to this network's tip address".into(),
      ));
    }
    Ok(())
  }

  // --- the wallet ---

  pub fn has_wallet(&self) -> Result<bool> {
    keystore::keystore_exists(self.store.as_ref())
  }

  /// The keystore's first account, when there is a keystore.
  fn first_account(&self) -> Option<u32> {
    keystore::keystore_info(self.store.as_ref())
      .ok()
      .map(|info| info.account)
  }

  /// The wallet account this Ni spends from (accounts.rs): its store's, else the keystore's first (0 without one).
  pub fn account(&self) -> u32 {
    self
      .store
      .account()
      .or_else(|| self.first_account())
      .unwrap_or(0)
  }

  /// This Ni's account as the terminal and the app show it: its number, its name and its coin address.
  pub fn account_info(&self) -> Result<crate::accounts::Account> {
    let account = self.account();
    crate::accounts::accounts(self.store.as_ref(), self.network)?
      .into_iter()
      .find(|a| a.index == account)
      .ok_or_else(|| Error::invalid(format!("This wallet has no account {account}")))
  }

  /// Every account of the wallet, the one in use marked (accounts.rs).
  pub fn accounts(&self) -> Result<Vec<crate::accounts::Account>> {
    crate::accounts::accounts(self.store.as_ref(), self.network)
  }

  /// Adds the next account of the phrase (the passphrase derives its keys), named if a name is given. It starts empty.
  /// An unlocked wallet keeps every account's keys, the new one's too.
  pub fn add_account(&self, passphrase: &str, name: Option<&str>) -> Result<u32> {
    let account = keystore::add_account(self.store.as_ref(), passphrase, None)?;
    if let Some(name) = name.filter(|name| !name.trim().is_empty()) {
      crate::accounts::name_account(self.store.as_ref(), account, name)?;
    }
    if !self.is_locked() {
      self.unlock(passphrase)?;
    }
    Ok(account)
  }

  /// After a restore: the accounts after the last one kept, each added while it holds anything at its first addresses
  /// (coins, inscriptions, runes at receive 0 and 1 and its first change addresses), stopping at the first that holds
  /// nothing, as BIP-44's discovery does, and at accounts::DISCOVER_AT_MOST. The accounts added, in order.
  pub async fn discover_accounts(&self, passphrase: &str) -> Result<Vec<u32>> {
    let phrase = keystore::reveal_mnemonic(self.store.as_ref(), passphrase)?;
    let kept = keystore::keystore_info(self.store.as_ref())?.accounts;
    let mut next = kept.iter().max().copied().unwrap_or(0);
    let mut added = Vec::new();
    for _ in 0..crate::accounts::DISCOVER_AT_MOST {
      next = next
        .checked_add(1)
        .ok_or_else(|| Error::invalid("No account number is left"))?;
      let wallet = Wallet::from_mnemonic_with(
        &phrase,
        self.network,
        &crate::keys::WalletOptions {
          account: next,
          ..crate::keys::WalletOptions::default()
        },
      )?;
      let mut addresses = vec![wallet.receive(0).address, wallet.receive(1).address];
      addresses.extend((0..3).map(|i| wallet.change(i).address));
      let mut found = false;
      for address in &addresses {
        if !self.chain.listed(address, "any").await?.is_empty() {
          found = true;
          break;
        }
      }
      if !found {
        break;
      }
      keystore::add_account(self.store.as_ref(), passphrase, Some(next))?;
      added.push(next);
    }
    if !added.is_empty() && !self.is_locked() {
      self.unlock(passphrase)?;
    }
    Ok(added)
  }

  /// Takes the keys another Ni of the same wallet and network unlocked, for this one's account: a switch of account
  /// keeps the wallet unlocked. False when it has none for it (locked, another network, an account added since).
  pub fn adopt_keys(&self, other: &Ni) -> bool {
    if other.network != self.network {
      return false;
    }
    let keyring = other.keyring.read().expect("not poisoned").clone();
    let account = self.account();
    let Some(wallet) = keyring.iter().find(|w| w.account() == account).cloned() else {
      return false;
    };
    *self.wallet.write().expect("not poisoned") = Some(wallet);
    *self.keyring.write().expect("not poisoned") = keyring;
    true
  }

  /// Seals a phrase (a new one from keys::generate_mnemonic, shown once to the person, or an imported one) into the
  /// keystore, and unlocks it.
  pub fn import_wallet(
    &self,
    phrase: &str,
    passphrase: &str,
    account: u32,
  ) -> Result<KeystoreInfo> {
    let info =
      keystore::create_keystore(self.store.as_ref(), phrase, passphrase, account, self.now())?;
    self.unlock(passphrase)?;
    Ok(info)
  }

  /// Opens the keystore with its passphrase (scrypt: about a second; call it off the UI thread).
  pub fn unlock(&self, passphrase: &str) -> Result<()> {
    let account = self.account();
    let wallets = keystore::open_accounts(self.store.as_ref(), passphrase, self.network)?
      .into_iter()
      .map(Arc::new)
      .collect::<Vec<_>>();
    let wallet = wallets
      .iter()
      .find(|w| w.account() == account)
      .cloned()
      .ok_or_else(|| Error::invalid(format!("This wallet has no account {account}")))?;
    *self.wallet.write().expect("not poisoned") = Some(wallet);
    *self.keyring.write().expect("not poisoned") = wallets;
    Ok(())
  }

  /// Uses keys from elsewhere (the OS keychain in the app, a test).
  pub fn unlock_with(&self, wallet: Wallet) -> Result<()> {
    if wallet.network() != self.network {
      return Err(Error::invalid(format!(
        "That wallet is for {}, not {}",
        wallet.network(),
        self.network
      )));
    }
    // an account's store takes that account's keys only
    if let Some(account) = self.store.account()
      && wallet.account() != account
    {
      return Err(Error::invalid(format!(
        "Those are account {}'s keys, not account {account}'s",
        wallet.account()
      )));
    }
    let wallet = Arc::new(wallet);
    *self.keyring.write().expect("not poisoned") = vec![wallet.clone()];
    *self.wallet.write().expect("not poisoned") = Some(wallet);
    Ok(())
  }

  /// Forgets the keys, every plan waiting for a confirm and everything apps asked to sign.
  pub fn lock(&self) {
    *self.wallet.write().expect("not poisoned") = None;
    self.keyring.write().expect("not poisoned").clear();
    self.prepared.lock().expect("not poisoned").clear();
    self.asks.lock().expect("not poisoned").clear();
  }

  pub fn is_locked(&self) -> bool {
    self.wallet.read().expect("not poisoned").is_none()
  }

  /// The keys plans are built with: the unlocked wallet, or while it is locked its public keys from the keystore, so
  /// planning needs no passphrase (only a confirm does).
  pub(crate) fn planner(&self) -> Result<Arc<Wallet>> {
    if let Some(wallet) = self.wallet.read().expect("not poisoned").clone() {
      return Ok(wallet);
    }
    match keystore::watch_account(self.store.as_ref(), self.network, self.account())? {
      Some(wallet) => Ok(Arc::new(wallet)),
      None => Err(Error::Locked),
    }
  }

  pub(crate) fn wallet(&self) -> Result<Arc<Wallet>> {
    if let Some(wallet) = self.wallet.read().expect("not poisoned").clone() {
      return Ok(wallet);
    }
    Err(if self.has_wallet()? {
      Error::Locked
    } else {
      Error::NoWallet
    })
  }

  /// The receive address (receive(0), where coins come in) and the next spend's change address; no passphrase
  /// needed.
  pub fn addresses(&self) -> Result<(String, String)> {
    match self.planner() {
      Ok(wallet) => Ok((wallet.receive(0).address, self.change_address(&wallet)?)),
      // a keystore without public keys yet (the `ni` CLI's, before its first unlock here): its clear-text ones
      Err(Error::Locked) => {
        let (addresses, change) = keystore::account_addresses(self.store.as_ref(), self.account())?;
        Ok((
          addresses.get(self.network).into(),
          change.get(self.network).into(),
        ))
      }
      Err(err) => Err(err),
    }
  }

  /// Where inscriptions go: receive(1), apart from the coins (addresses.rs); no passphrase needed.
  pub fn inscription_address(&self) -> Result<String> {
    Ok(addresses::inscription_address(&*self.planner()?))
  }

  /// The change addresses this network's spends used (addresses.rs).
  fn change_state(&self) -> Result<Change> {
    Ok(addresses::load(self.store.as_ref(), self.network)?.unwrap_or_default())
  }

  /// The next spend's change address: one of its own.
  pub(crate) fn change_address(&self, wallet: &Wallet) -> Result<String> {
    Ok(wallet.change(self.change_state()?.change).address)
  }

  /// Every address of the wallet worth looking at: receive(0), the inscriptions' receive(1), and the change addresses
  /// addresses.rs watches. Each is derived on `wallet`, the next change address too, so it signs for all of them.
  pub(crate) fn wallet_addresses(&self, wallet: &Wallet) -> Result<Vec<String>> {
    let change = self.change_state()?;
    let mut out = vec![
      wallet.receive(0).address,
      addresses::inscription_address(wallet),
    ];
    out.extend(
      change
        .watched()
        .into_iter()
        .map(|i| wallet.change(i).address),
    );
    wallet.change(change.change);
    Ok(out)
  }

  /// The wallet's addresses without asking anything: wallet_addresses, or a keystore's clear-text two.
  pub fn own_addresses(&self) -> Result<Vec<String>> {
    match self.planner() {
      Ok(wallet) => self.wallet_addresses(&wallet),
      Err(Error::Locked) => {
        let (receive, change) = self.addresses()?;
        Ok(vec![receive, change])
      }
      Err(err) => Err(err),
    }
  }

  /// A wallet new to this $NI_HOME (imported, or used by an older `ni`) finds the change addresses that hold coins
  /// among the first GAP, once; after that addresses.json knows them.
  pub(crate) async fn discover(&self, wallet: &Wallet) -> Result<()> {
    if addresses::load(self.store.as_ref(), self.network)?.is_some() {
      return Ok(());
    }
    let mut change = Change::default();
    for index in 0..GAP {
      if !self
        .chain
        .listed(&wallet.change(index).address, "any")
        .await?
        .is_empty()
      {
        change.used(index);
      }
    }
    addresses::save(self.store.as_ref(), self.network, &change)
  }

  /// A plan's change addresses are used once it is signed: the next spend's change goes past them.
  fn used_change(&self, wallet: &Wallet, plan: &Plan) -> Result<()> {
    let mut change = self.change_state()?;
    for output in plan
      .txs
      .iter()
      .flat_map(|tx| &tx.outputs)
      .filter(|output| output.kind == OutputKind::Change)
    {
      if let Some(index) = addresses::change_index(wallet, &output.address) {
        change.used(index);
      }
    }
    addresses::save(self.store.as_ref(), self.network, &change)
  }

  /// One of the wallet's addresses, by chain (0 receive, 1 change) and index.
  pub fn key(&self, change: bool, index: u32) -> Result<KeyInfo> {
    let wallet = self.wallet()?;
    Ok(if change {
      wallet.change(index)
    } else {
      wallet.receive(index)
    })
  }

  /// The recovery phrase, for a backup shown to a person: never to an agent or a log.
  pub fn backup(&self, passphrase: &str) -> Result<Zeroizing<String>> {
    keystore::reveal_mnemonic(self.store.as_ref(), passphrase)
  }

  // --- coins ---

  fn notes(&self) -> Result<CoinNotes> {
    Ok(read_json(self.store.as_ref(), COINS)?.unwrap_or_default())
  }

  /// Freezes a coin (plans never spend it by themselves) or thaws it, as the user: it is theirs then, whoever froze it.
  pub fn freeze(&self, outpoint: &str, frozen: bool) -> Result<()> {
    split_outpoint(outpoint)?;
    let mut notes = self.notes()?;
    notes.frozen.retain(|o| o != outpoint);
    notes.frozen_by.remove(outpoint);
    if frozen {
      notes.frozen.push(outpoint.into());
    }
    write_json(self.store.as_ref(), COINS, &notes)
  }

  /// Freezes a coin for an agent (the MCP tools): kept as the agent's, so it may thaw it again (thaw_as). A coin
  /// frozen already stays as it is, the user's freeze theirs.
  pub fn freeze_as(&self, agent: &str, outpoint: &str) -> Result<()> {
    split_outpoint(outpoint)?;
    let mut notes = self.notes()?;
    if notes.frozen.iter().any(|o| o == outpoint) {
      return Ok(());
    }
    notes.frozen.push(outpoint.into());
    notes.frozen_by.insert(outpoint.into(), agent.into());
    write_json(self.store.as_ref(), COINS, &notes)
  }

  /// Thaws a coin for an agent: only one that agent froze. The user's freezes, and other agents', are theirs to undo.
  pub fn thaw_as(&self, agent: &str, outpoint: &str) -> Result<()> {
    split_outpoint(outpoint)?;
    let mut notes = self.notes()?;
    if !notes.frozen.iter().any(|o| o == outpoint) {
      return Ok(());
    }
    if notes.frozen_by.get(outpoint).map(String::as_str) != Some(agent) {
      return Err(Error::NotAllowed(format!(
        "{outpoint} was frozen by the user or another agent: only they thaw it (`noshi coins thaw {outpoint}`)"
      )));
    }
    notes.frozen.retain(|o| o != outpoint);
    notes.frozen_by.remove(outpoint);
    write_json(self.store.as_ref(), COINS, &notes)
  }

  /// The frozen coins' outpoints.
  pub fn frozen(&self) -> Result<Vec<String>> {
    Ok(self.notes()?.frozen)
  }

  /// Labels a coin; an empty label removes it.
  pub fn label(&self, outpoint: &str, label: &str) -> Result<()> {
    split_outpoint(outpoint)?;
    let mut notes = self.notes()?;
    if label.trim().is_empty() {
      notes.labels.remove(outpoint);
    } else {
      notes.labels.insert(outpoint.into(), label.trim().into());
    }
    write_json(self.store.as_ref(), COINS, &notes)
  }

  /// Every output at the wallet's addresses: money, inscriptions and runes, frozen or not, and what the wallet's own
  /// transactions on their way make there (settling: not in a block yet), less what they spend.
  pub async fn coins(&self) -> Result<Vec<Coin>> {
    let wallet = match self.planner() {
      Ok(wallet) => Some(wallet),
      Err(Error::Locked) => None,
      Err(err) => return Err(err),
    };
    let addresses = match &wallet {
      Some(wallet) => {
        self.discover(wallet).await?;
        self.wallet_addresses(wallet)?
      }
      None => self.own_addresses()?,
    };
    let notes = self.notes()?;
    // coins a signed purchase of an app's spends (asks.rs), or a publish gone out part way: not the wallet's to spend
    // while that lasts
    let promised = self.held_back()?;
    let mut coins = Vec::new();
    let mut held = HashMap::new();
    for address in &addresses {
      for listed in self.chain.listed(address, "any").await? {
        let output = listed.output;
        let inscriptions = output.inscriptions.clone().unwrap_or_default();
        let runes = output.runes.as_ref().is_some_and(|r| !r.is_empty());
        let frozen = notes.frozen.contains(&output.outpoint);
        let promised = promised.contains(&output.outpoint);
        held.insert(output.outpoint.clone(), inscriptions.clone());
        coins.push(Coin {
          spendable: inscriptions.is_empty() && !runes && !listed.maturing && !frozen && !promised,
          label: notes.labels.get(&output.outpoint).cloned(),
          outpoint: output.outpoint,
          value: output.value,
          address: address.clone(),
          confirmations: output.confirmations,
          inscriptions,
          runes,
          maturing: listed.maturing,
          frozen,
          held: promised,
          settling: false,
          boxed: false,
        });
      }
    }
    let ours = addresses.iter().cloned().collect::<HashSet<_>>();
    let settling = self.settling(&ours, &held).await?;
    coins.retain(|coin| !settling.spends(&coin.outpoint));
    for made in settling.made() {
      let outpoint = made.outpoint();
      if coins.iter().any(|coin| coin.outpoint == outpoint) {
        continue;
      }
      let frozen = notes.frozen.contains(&outpoint);
      let held = promised.contains(&outpoint);
      coins.push(Coin {
        spendable: !made.inscribed && !frozen && !held,
        label: notes.labels.get(&outpoint).cloned(),
        outpoint,
        value: made.value,
        address: made.address.clone(),
        confirmations: 0,
        inscriptions: made.inscriptions.clone(),
        runes: false,
        maturing: false,
        frozen,
        held,
        settling: true,
        boxed: false,
      });
    }
    // things waiting in the wallet's sale boxes: at no address of its own, but its
    coins.extend(self.boxed_coins().await?);
    if let Some(wallet) = &wallet {
      // the older change addresses holding nothing any more are let go (addresses.rs)
      let holding = coins
        .iter()
        .filter_map(|coin| addresses::change_index(wallet, &coin.address))
        .collect::<BTreeSet<_>>();
      let mut change = self.change_state()?;
      change.seen(&holding);
      addresses::save(self.store.as_ref(), self.network, &change)?;
    }
    Ok(coins)
  }

  /// Recheck previously issued change addresses an older client stopped
  /// watching. Only add funded addresses, leaving signing and coin selection
  /// to the usual wallet code. Never advance the next change index.
  pub async fn rescan_change(&self) -> Result<()> {
    let wallet = self.planner()?;
    self.discover(&wallet).await?;
    let previous = self.change_state()?;
    let watched = previous.watched();
    let mut found = BTreeSet::new();
    for index in 0..previous.change {
      if watched.binary_search(&index).is_err()
        && !self
          .chain
          .listed(&wallet.change(index).address, "any")
          .await?
          .is_empty()
      {
        found.insert(index);
      }
    }
    if !found.is_empty() {
      let mut current = self.change_state()?;
      current.live.extend(found);
      addresses::save(self.store.as_ref(), self.network, &current)?;
    }
    Ok(())
  }

  pub async fn balance(&self) -> Result<Balance> {
    let mut balance = Balance::default();
    for coin in self.coins().await? {
      if !coin.inscriptions.is_empty() || coin.runes {
        balance.inscriptions.extend(coin.inscriptions);
      } else if coin.maturing {
        balance.maturing += coin.value;
      } else if coin.frozen {
        balance.frozen += coin.value;
      } else if coin.held {
        balance.held += coin.value;
      } else if coin.spendable {
        balance.spendable += coin.value;
        if coin.settling {
          balance.settling += coin.value;
        }
      }
    }
    Ok(balance)
  }

  /// What a plan may spend: the picked coins (checked), or every spendable coin that isn't frozen, the wallet's own
  /// change on its way included.
  pub(crate) async fn funding(&self, options: &Options) -> Result<Vec<Utxo>> {
    let wallet = self.planner()?;
    self.discover(&wallet).await?;
    let addresses = self.wallet_addresses(&wallet)?;
    let mut coins = self.chain.coins(&addresses).await?;
    let settling = self
      .settling(&addresses.into_iter().collect(), &HashMap::new())
      .await?;
    coins.retain(|coin| !settling.spends(&coin.outpoint().to_string()));
    let made = settling
      .made()
      .iter()
      .filter(|made| !made.inscribed)
      .map(|made| Utxo {
        txid: made.txid,
        vout: made.vout,
        value: made.value,
        address: made.address.clone(),
      })
      // one ord read already, when the chain didn't say where it is
      .filter(|made| !coins.contains(made))
      .collect::<Vec<_>>();
    coins.extend(made);
    // and none that a publish gone out part way still needs for its next steps
    let waiting = self.waiting_coins()?;
    coins.retain(|coin| !waiting.contains(&coin.outpoint().to_string()));
    let frozen = self.notes()?.frozen;
    let promised = self.held_back()?;
    match &options.coins {
      // picked by hand, an agent's `coins` too: never one the user froze (an agent may not thaw it, thaw_as, so it
      // may not spend it either) nor one a signed purchase holds, which the app may be sending
      Some(picked) => picked
        .iter()
        .map(|outpoint| {
          if frozen.contains(outpoint) {
            return Err(Error::invalid(format!(
              "{outpoint} is frozen: thaw it first (`noshi coins thaw {outpoint}`)"
            )));
          }
          if promised.contains(outpoint) {
            return Err(Error::invalid(format!(
              "{outpoint} is held for a purchase this wallet signed: the app may be sending it"
            )));
          }
          coins
            .iter()
            .find(|c| c.outpoint().to_string() == *outpoint)
            .cloned()
            .ok_or_else(|| {
              Error::invalid(format!(
                "{outpoint} is not a spendable coin of this wallet (it holds inscriptions or runes, is spent, or \
                 isn't in a block yet)"
              ))
            })
        })
        .collect(),
      None => Ok(
        coins
          .into_iter()
          .filter(|c| {
            let outpoint = c.outpoint().to_string();
            !frozen.contains(&outpoint) && !promised.contains(&outpoint)
          })
          .collect(),
      ),
    }
  }

  /// What a rune send may spend: the wallet's outputs holding runes, as ord lists them (each rune on them, and their
  /// inscriptions), less those our own transactions on their way spend, those the user froze and those an app's
  /// purchase holds. One ord can't say all of is left out (runes.rs, RunicOutput::of).
  pub(crate) async fn runic(&self) -> Result<Vec<RunicOutput>> {
    let wallet = self.planner()?;
    self.discover(&wallet).await?;
    let addresses = self.wallet_addresses(&wallet)?;
    let settling = self
      .settling(&addresses.iter().cloned().collect(), &HashMap::new())
      .await?;
    let frozen = self.notes()?.frozen;
    let promised = self.held_back()?;
    let mut out = Vec::new();
    for address in &addresses {
      for listed in self.chain.listed(address, "runic").await? {
        let outpoint = &listed.output.outpoint;
        if settling.spends(outpoint) || frozen.contains(outpoint) || promised.contains(outpoint) {
          continue;
        }
        out.extend(RunicOutput::of(&listed.output));
      }
    }
    Ok(out)
  }

  /// What the wallet holds of each rune, as ord lists its outputs: the amount, and each output with it (a lot, when
  /// it holds that rune alone). Every output, frozen ones too, marked; one ord can't read exactly is left out.
  pub async fn rune_balance(&self) -> Result<Vec<RuneBalance>> {
    let wallet = self.planner()?;
    self.discover(&wallet).await?;
    let frozen = self.notes()?.frozen;
    let mut runes = BTreeMap::<String, RuneBalance>::new();
    let mut totals = HashMap::<String, u128>::new();
    for address in &self.wallet_addresses(&wallet)? {
      for listed in self.chain.listed(address, "runic").await? {
        let Some(runic) = RunicOutput::of(&listed.output) else {
          continue;
        };
        let lot = runic.runes.len() == 1 && runic.inscriptions.as_ref().is_some_and(Vec::is_empty);
        let piles = listed.output.runes.clone().unwrap_or_default();
        for (rune, amount) in &runic.runes {
          let pile = &piles[rune];
          let divisibility = pile["divisibility"]
            .as_u64()
            .and_then(|d| u8::try_from(d).ok())
            .unwrap_or(0);
          let balance = runes.entry(rune.clone()).or_insert_with(|| RuneBalance {
            rune: rune.clone(),
            symbol: pile["symbol"]
              .as_str()
              .and_then(|symbol| symbol.chars().next()),
            divisibility,
            amount: String::new(),
            coins: Vec::new(),
          });
          balance.coins.push(RuneCoin {
            outpoint: listed.output.outpoint.clone(),
            amount: crate::runes::format_amount(*amount, divisibility),
            lot,
            frozen: frozen.contains(&listed.output.outpoint),
          });
          let total = totals.entry(rune.clone()).or_default();
          *total = total.saturating_add(*amount);
        }
      }
    }
    Ok(
      runes
        .into_values()
        .map(|mut balance| {
          balance.amount = crate::runes::format_amount(totals[&balance.rune], balance.divisibility);
          balance
        })
        .collect(),
    )
  }

  // --- the wallet's own transactions on their way (settling.rs) ---

  /// Our transactions that went out in the last days and may not be final: those of every operation that isn't (the
  /// `ni` CLI's journal entries too), in the order they were sent.
  fn sent_lately(&self) -> Result<Vec<Sent>> {
    let store = self.store.as_ref();
    let since = iso_time(self.now().saturating_sub(SETTLING_MS));
    let network = self.network.as_str();
    let records = journal::operation_records(store)?;
    let recorded = records
      .iter()
      .flat_map(|r| r.steps.iter().map(|s| s.entry.clone()))
      .collect::<HashSet<_>>();
    let mut sent = Vec::new();
    for record in records.iter().filter(|r| {
      r.network == network && r.operation.state != OpState::Final && r.operation.created_at >= since
    }) {
      for step in &record.steps {
        if let Some(entry) = journal::entry(store, &step.entry)? {
          went_out(&entry, &record.operation.txids, &mut sent);
        }
      }
    }
    for entry in journal::entries(store)? {
      if entry.network != network
        || recorded.contains(&entry.id)
        || entry.operation().is_some()
        || entry.created < since
      {
        continue;
      }
      let txids = match entry.state.as_str() {
        COMMITTED => entry.txids().into_iter().take(1).collect(),
        SENT => entry.txids(),
        _ => continue,
      };
      went_out(&entry, &txids, &mut sent);
    }
    Ok(sent)
  }

  /// What our transactions on their way change (settling.rs): those that went out lately, each still in the mempool
  /// or in a block ord hasn't read. `ours`: the wallet's addresses; `held`: the inscriptions ord lists at its outputs.
  pub(crate) async fn settling(
    &self,
    ours: &HashSet<String>,
    held: &HashMap<String, Vec<String>>,
  ) -> Result<Settling> {
    let mut on_its_way = Vec::new();
    let mut indexed = None;
    let mut seen = HashSet::new();
    for sent in self.sent_lately()? {
      let txid = sent.tx.compute_txid().to_string();
      if !seen.insert(txid.clone()) {
        continue;
      }
      let counts = match self.chain.place(&txid).await {
        Ok(Place::Mempool) => true,
        Ok(Place::Block(height)) => {
          if indexed.is_none() {
            indexed = Some(self.chain.ord()?.blockheight().await?.unwrap_or(0));
          }
          indexed.is_some_and(|indexed| height > indexed)
        }
        // dropped, or never sent
        Ok(Place::Unknown) => false,
        // a server that didn't answer: trusted, as a node trusts its own (at worst the node refuses a plan on it)
        Err(_) => true,
      };
      if counts {
        on_its_way.push(sent);
      }
    }
    Ok(Settling::new(on_its_way, self.network, ours, held))
  }

  /// Where an inscription is now: ord's location, followed through our own transactions on their way (a parent that
  /// went back, one of their reveals' new ones).
  pub(crate) async fn locate(&self, id: &str) -> Result<Location> {
    let ours = self.own_addresses()?.into_iter().collect();
    let settling = self.settling(&ours, &HashMap::new()).await?;
    let found = self.chain.locate(id).await;
    match settling.locate(id, found.as_ref().ok().cloned()) {
      Some(location) => Ok(location),
      None => found,
    }
  }

  // --- lookups ---

  pub async fn status(&self) -> Status {
    let mut problems = Vec::new();
    let mut note = |what: &str, err: Error| problems.push(format!("{what}: {err}"));
    let tip = match self.chain.tip().await {
      Ok(tip) => Some(tip),
      Err(err) => {
        note("tip", err);
        None
      }
    };
    let ord_height = match &self.chain.ord {
      None => None,
      Some(ord) => match ord.blockheight().await {
        Ok(height) => height,
        Err(err) => {
          note("ord", err);
          None
        }
      },
    };
    let indexer_height = match &self.chain.ni {
      None => None,
      Some(ni) => match ni.status().await {
        Ok(status) => status.and_then(|s| s["height"].as_u64()).map(|h| h as u32),
        Err(err) => {
          note("indexer", err);
          None
        }
      },
    };
    problems.extend(journal::unreadable(self.store.as_ref()));
    Status {
      network: self.network,
      tip,
      ord_height,
      indexer_height,
      address: self.addresses().ok().map(|(receive, _)| receive),
      locked: self.is_locked(),
      problems,
    }
  }

  /// The network now (netview.rs): the node, its mempool, the newest `blocks` blocks (1 to 30) with what happened on
  /// The New Internet in each, the indexes, and where this wallet's transactions that aren't final yet are. From the
  /// network's netview when it has one, otherwise from its other servers; what none of them tells is null and listed
  /// in `unknown`. An error only when the network has no server at all.
  pub async fn network_view(&self, blocks: usize) -> Result<NetworkView> {
    let pending = self
      .operations()?
      .into_iter()
      .filter(|op| !op.state.is_done() && op.state != OpState::Planned)
      .collect::<Vec<_>>();
    netview::read(&self.chain, &self.views, &pending, blocks, self.now()).await
  }

  /// A name as the mirror resolves it.
  pub async fn name(&self, name: &str) -> Result<Option<NameInfo>> {
    let normalized = ni_protocol::normalize_name(name).ok_or_else(|| not_a_name(name))?;
    self.chain.name(&normalized).await
  }

  /// Every version of a site, oldest first.
  pub async fn versions(&self, root: &str) -> Result<Vec<Version>> {
    self.chain.versions(root).await
  }

  /// A site's guestbook as the mirror lists it, by a name pointing at the site or its root id: newest first, `limit`
  /// entries (the mirror's 100 when None), older than the sign `before` when given. None when the mirror knows no
  /// such site, or lists no guestbooks.
  pub async fn guestbook(
    &self,
    site: &str,
    limit: Option<u32>,
    before: Option<&str>,
  ) -> Result<Option<Guestbook>> {
    let site = match ni_protocol::is_inscription_id(site) {
      true => site.to_string(),
      false => ni_protocol::normalize_name(site).ok_or_else(|| not_a_name(site))?,
    };
    self.chain.ni()?.guestbook(&site, limit, before).await
  }

  /// Play coins from the playground's faucet, to receive(0).
  pub async fn faucet(&self) -> Result<Drip> {
    let playground = self.chain.playground.as_ref().ok_or_else(|| {
      Error::Setup(format!(
        "No faucet on {}: only the playground has one",
        self.network
      ))
    })?;
    let (receive, _) = self.addresses()?;
    playground.drip(&receive).await
  }

  /// The names this wallet claimed, by network (names.json, as the `ni` CLI keeps it).
  pub fn claimed(&self) -> Result<BTreeMap<String, String>> {
    let names =
      read_json::<BTreeMap<String, BTreeMap<String, Registered>>>(self.store.as_ref(), NAMES)?
        .unwrap_or_default();
    Ok(
      names
        .get(self.network.as_str())
        .map(|names| {
          names
            .iter()
            .map(|(name, r)| (name.clone(), r.registration.clone()))
            .collect()
        })
        .unwrap_or_default(),
    )
  }

  fn remember_name(&self, name: &str, registration: &str) -> Result<()> {
    let mut names =
      read_json::<BTreeMap<String, BTreeMap<String, Registered>>>(self.store.as_ref(), NAMES)?
        .unwrap_or_default();
    names
      .entry(self.network.as_str().into())
      .or_default()
      .insert(
        name.into(),
        Registered {
          registration: registration.into(),
        },
      );
    write_json(self.store.as_ref(), NAMES, &names)
  }

  // --- confirming ---

  /// A plan still waiting for its confirm.
  pub fn plan(&self, id: &str) -> Option<Plan> {
    let mut prepared = self.prepared.lock().expect("not poisoned");
    let now = self.now();
    prepared.retain(|_, p| p.expires_ms > now);
    prepared.get(id).map(|p| p.plan.clone())
  }

  /// Drops a plan without sending anything.
  pub fn cancel(&self, id: &str) -> bool {
    self
      .prepared
      .lock()
      .expect("not poisoned")
      .remove(id)
      .is_some()
  }

  /// A kept plan's summary said in other words (what it does, for whom), the plan otherwise as it was made; confirm
  /// then takes the plan with these words.
  pub(crate) fn reword(&self, id: &str, summary: Vec<String>) -> Result<Plan> {
    let mut all = self.prepared.lock().expect("not poisoned");
    let prepared = all
      .get_mut(id)
      .ok_or_else(|| Error::UnknownPlan(id.into()))?;
    prepared.plan.summary = summary;
    Ok(prepared.plan.clone())
  }

  pub(crate) fn keep(&self, prepared: Prepared) -> Plan {
    let plan = prepared.plan.clone();
    let mut all = self.prepared.lock().expect("not poisoned");
    let now = self.now();
    all.retain(|_, p| p.expires_ms > now);
    all.insert(plan.id.clone(), prepared);
    plan
  }

  /// Signs, journals and sends a plan, as the user. It is refused if it differs from the plan that was made, if it is
  /// more than 30 minutes old, if its coins or the chain moved on since (then plan it again), or if a transaction of
  /// it pays more fee than the wallet allows (check_fees).
  pub async fn confirm(&self, plan: &Plan) -> Result<Operation> {
    self.confirm_by(plan, None).await
  }

  /// Raises the most fee one transaction may pay, for this Ni's spends: the person's own say-so (the CLI's
  /// `--max-fee`), as Core's -maxtxfee is raised. Never for an agent.
  pub fn allow_fee(&self, max: u64) {
    *self.fee_limit.write().expect("not poisoned") = Some(max);
  }

  /// The most fee one transaction, or a plan's together, may pay: allow_fee's, else the network's config (`maxFee`),
  /// else 0.1 LTC.
  pub fn max_fee(&self) -> u64 {
    self
      .fee_limit
      .read()
      .expect("not poisoned")
      .or(self.endpoints.max_fee)
      .unwrap_or(MAX_TX_FEE)
  }

  /// Litecoin Core's absurd-fee guards, on every transaction of a plan: refused when one pays more than max_fee
  /// (-maxtxfee) or more than MAX_FEE_RATE a vbyte (HIGH_TX_FEE_PER_KB), or when all of them together pay more than
  /// max_fee. Confirms check it again before signing, so a plan someone else laid out (the Market's) is held to it
  /// too.
  pub fn check_fees(&self, plan: &Plan) -> Result<()> {
    let max = self.max_fee();
    for tx in &plan.txs {
      if tx.fee > max {
        return Err(Error::FeeTooHigh(format!(
          "A transaction of this plan pays {} LTC in fees, more than the {} LTC this wallet lets one pay (Litecoin \
           Core's -maxtxfee; 0.1 LTC unless raised): nothing was sent. Plan it at a lower fee rate, or raise the \
           limit yourself: --max-fee <LTC> for one spend, or `config set maxFee <LTC>` for the network",
          crate::plan::format_ltc(tx.fee),
          crate::plan::format_ltc(max)
        )));
      }
      let rate = tx.fee as f64 / tx.vsize.max(1) as f64;
      if rate > MAX_FEE_RATE + 0.5 {
        return Err(Error::FeeTooHigh(format!(
          "A transaction of this plan pays {rate:.0} lit/vB, more than the {MAX_FEE_RATE} lit/vB any transaction of \
           this wallet may (Litecoin Core's HIGH_TX_FEE_PER_KB): nothing was sent"
        )));
      }
    }
    // the same limit for the plan's transactions together, so splitting a spend can't pass more than one may pay
    let total = plan.txs.iter().map(|tx| tx.fee).sum::<u64>();
    if plan.txs.len() > 1 && total > max {
      return Err(Error::FeeTooHigh(format!(
        "The {} transactions of this plan pay {} LTC in fees together, more than the {} LTC this wallet lets a spend \
         pay (Litecoin Core's -maxtxfee; 0.1 LTC unless raised): nothing was sent. Plan it at a lower fee rate, or \
         raise the limit yourself: --max-fee <LTC> for one spend, or `config set maxFee <LTC>` for the network",
        plan.txs.len(),
        crate::plan::format_ltc(total),
        crate::plan::format_ltc(max)
      )));
    }
    Ok(())
  }

  /// What a plan's fee rate is beside the network's estimate now: a warning when it is HIGH_FEE_FACTOR times that or
  /// more, else nothing (nor when no estimate can be had).
  pub async fn fee_warnings(&self, plan: &Plan) -> Vec<String> {
    let Ok(Some(estimate)) = self.chain.estimate().await else {
      return Vec::new();
    };
    let estimate = estimate.ceil().max(crate::tx::MIN_FEE_RATE);
    if plan.txs.is_empty() || plan.fee_rate < estimate * HIGH_FEE_FACTOR {
      return Vec::new();
    }
    vec![format!(
      "{} lit/vB is {:.0} times the network's estimate now ({estimate} lit/vB): the fee is far more than a block asks",
      plan.fee_rate,
      plan.fee_rate / estimate
    )]
  }

  /// The user's policy for agents.
  pub fn policy(&self) -> Result<Policy> {
    load_policy(self.store.as_ref())
  }

  /// Saves the policy. Allowances that need a seal (allowance.rs) keep theirs while their words are unchanged; those
  /// this call changes are sealed now when the wallet is unlocked, and otherwise count only once they are set again
  /// with it unlocked. Allowances already in the file are never sealed here because they were found there: an entry
  /// someone else wrote into it stays unsealed until the user sets it themselves.
  ///
  /// Sealing one starts the record of what agents spent today on mainnet and testnet in the OS keychain when it isn't
  /// there or doesn't count (start_tally): only the person setting an allowance, with the wallet unlocked, starts one.
  pub fn set_policy(&self, policy: &Policy) -> Result<()> {
    let before = self.policy()?;
    let kept = load_seals(self.store.as_ref())?;
    let key = self.seal_key();
    let mut seals = Seals::default();
    let mut sealed = false;
    for allowance in policy.allowances.iter().filter(|a| needs_seal(a)) {
      let changed = !before.allowances.contains(allowance);
      match key {
        Some(key) if changed => {
          seals.put(&key, allowance);
          sealed = true;
        }
        _ => {
          let who = format!("{}@{}", allowance.agent, allowance.network);
          if let Some(seal) = kept.seals.get(&who) {
            seals.seals.insert(who, seal.clone());
          }
        }
      }
    }
    if sealed {
      self.start_tally()?;
    }
    save_policy(self.store.as_ref(), policy)?;
    save_seals(self.store.as_ref(), &seals)
  }

  /// The tally in the OS keychain, if it counts: sealed by this wallet for this home, no older than `seen` and not
  /// from a later day. Err: why not, in the user's words.
  fn read_tally(
    &self,
    seen: u64,
    day: &str,
    agent: &str,
    network: Network,
  ) -> std::result::Result<Tally, String> {
    let held = self.tally.read().expect("not poisoned").clone();
    let Some((keychain, account)) = held else {
      return Err(format!(
        "on {network} what agents spend is counted in the OS keychain, and this wallet has none to count it in, so the \
         user confirms it"
      ));
    };
    let Some(key) = self.seal_key() else {
      return Err(
        "the wallet is locked for agents (no passphrase remembered): the user confirms it".into(),
      );
    };
    let kept = keychain
      .get(&account)
      .map_err(|err| format!("{err}, so the user confirms it"))?;
    Tally::open(
      kept.as_deref().map(String::as_str),
      &key,
      &account,
      seen,
      day,
    )
    .map_err(|why| untallied_reason(why, agent, network))
  }

  /// Writes the tally to the OS keychain, sealed, one count after the newest seen; that count.
  fn write_tally(&self, tally: &mut Tally, seen: u64) -> Result<u64> {
    let held = self.tally.read().expect("not poisoned").clone();
    let (Some((keychain, account)), Some(key)) = (held, self.seal_key()) else {
      return Err(Error::Locked);
    };
    tally.n = tally.n.max(seen) + 1;
    keychain.set(&account, &tally.sealed(&key, &account))?;
    Ok(tally.n)
  }

  /// A new record of what agents spent today on mainnet and testnet, when the one in the OS keychain is missing or
  /// doesn't count, from what spent.json says (the larger counts anyway). Nothing when this wallet keeps none.
  fn start_tally(&self) -> Result<()> {
    if self.tally.read().expect("not poisoned").is_none() {
      return Ok(());
    }
    let day = utc_day(self.now());
    let mut seen = self.counting.lock().expect("not poisoned");
    if let Ok(tally) = self.read_tally(*seen, &day, "", self.network) {
      *seen = (*seen).max(tally.n);
      return Ok(());
    }
    // counted on from the clock, and past what is there: another process that saw the old one (a `noshi mcp` still
    // running) takes the new one for newer, not for an old copy put back
    let (keychain, account) = self
      .tally
      .read()
      .expect("not poisoned")
      .clone()
      .expect("checked");
    let there = keychain.get(&account).ok().flatten();
    let mut tally = Tally {
      n: Tally::count_of(there.as_deref().map(String::as_str)).max(self.now()),
      ..Tally::default()
    };
    let ledger = load_ledger(self.store.as_ref())?;
    for (who, spent) in ledger.days.get(&day).into_iter().flatten() {
      let network = who
        .rsplit_once('@')
        .and_then(|(_, n)| n.parse::<Network>().ok());
      if network.is_some_and(sealed_network) {
        tally.spent.insert(who.clone(), *spent);
      }
    }
    tally.day = day;
    *seen = self.write_tally(&mut tally, *seen)?;
    Ok(())
  }

  /// What `agent` confirmed by itself today on `network`: spent.json's count, and on mainnet and testnet the OS
  /// keychain's when it is larger.
  pub fn spent_today(&self, agent: &str, network: Network) -> Result<u64> {
    let day = utc_day(self.now());
    let spent = load_ledger(self.store.as_ref())?.spent(&day, agent, network);
    if !sealed_network(network) {
      return Ok(spent);
    }
    let seen = *self.counting.lock().expect("not poisoned");
    let tallied = self
      .read_tally(seen, &day, agent, network)
      .map_or(0, |tally| tally.spent(&day, agent, network));
    Ok(spent.max(tallied))
  }

  /// The unlocked wallet's seal key.
  fn seal_key(&self) -> Option<[u8; 32]> {
    self
      .wallet
      .read()
      .expect("not poisoned")
      .as_ref()
      .and_then(|wallet| wallet.seal_key())
  }

  /// Whether the allowance that applies to `agent` on `network` is sealed: None when it needs no seal or the wallet is
  /// locked (then nothing can be checked, and nothing is confirmed by an agent alone either).
  pub fn sealed(&self, agent: &str, network: Network) -> Result<Option<bool>> {
    let policy = self.policy()?;
    let Some(allowance) = policy.allowance(agent, network).filter(|a| needs_seal(a)) else {
      return Ok(None);
    };
    let Some(key) = self.seal_key() else {
      return Ok(None);
    };
    Ok(Some(
      load_seals(self.store.as_ref())?.holds(&key, allowance),
    ))
  }

  /// The policy's decision, with the seal checked: an allowance that needs a seal and hasn't a good one asks the user.
  /// While the wallet is locked no seal can be checked; confirm_as then asks the user anyway.
  fn weigh(&self, agent: &str, plan: &Plan, spent: u64) -> Result<Decision> {
    let policy = self.policy()?;
    let decision = policy.evaluate(agent, plan, spent);
    if decision == Decision::Allow
      && let Some(allowance) = policy
        .allowance(agent, plan.network)
        .filter(|a| needs_seal(a))
      && let Some(key) = self.seal_key()
      && !load_seals(self.store.as_ref())?.holds(&key, allowance)
    {
      return Ok(Decision::NeedsApproval {
        reason: unsealed_reason(allowance),
      });
    }
    Ok(decision)
  }

  /// Whether `agent` may confirm `plan` by itself today.
  pub fn evaluate(&self, agent: &str, plan: &Plan) -> Result<Decision> {
    let day = utc_day(self.now());
    let spent = self.spent_today(agent, plan.network)?;
    let decision = self.weigh(agent, plan, spent)?;
    if decision == Decision::Allow && sealed_network(plan.network) {
      let seen = *self.counting.lock().expect("not poisoned");
      if let Err(reason) = self.read_tally(seen, &day, agent, plan.network) {
        return Ok(Decision::NeedsApproval { reason });
      }
    }
    Ok(decision)
  }

  /// An agent's confirm: sent if its allowance lets it, counted against its daily budget; otherwise the plan waits
  /// for the user (it stays until it expires) or is refused. A locked wallet can't confirm by itself: the user does.
  ///
  /// The spend is counted before anything is signed, in the same step that weighs it: an agent's calls run side by
  /// side (MCP), and confirms weighed at once would each find the budget as it was and all go out. When the confirm
  /// fails before anything was signed (no operation in the journal), it is taken off the count again.
  ///
  /// On mainnet and testnet the spend is counted in the OS keychain first (allowance.rs, Tally): a record there that
  /// is missing, doesn't hold its seal or is older than the last one written sends the plan to the user, never back
  /// to a whole day's budget.
  pub async fn confirm_as(&self, agent: &str, plan: &Plan) -> Result<AgentConfirm> {
    let day = utc_day(self.now());
    let network = plan.network;
    {
      let mut seen = self.counting.lock().expect("not poisoned");
      let mut ledger = load_ledger(self.store.as_ref())?;
      let tally = sealed_network(network).then(|| self.read_tally(*seen, &day, agent, network));
      // the larger of the two: lowering spent.json changes nothing
      let tallied = match &tally {
        Some(Ok(tally)) => tally.spent(&day, agent, network),
        _ => 0,
      };
      let spent = ledger.spent(&day, agent, network).max(tallied);
      match self.weigh(agent, plan, spent)? {
        Decision::Allow if self.is_locked() => {
          return Ok(AgentConfirm::NeedsApproval {
            reason:
              "the wallet is locked for agents (no passphrase remembered): the user confirms it"
                .into(),
          });
        }
        Decision::Allow => {}
        Decision::NeedsApproval { reason } => return Ok(AgentConfirm::NeedsApproval { reason }),
        Decision::Deny { reason } => return Ok(AgentConfirm::Denied { reason }),
      }
      match tally {
        None => {}
        Some(Err(reason)) => return Ok(AgentConfirm::NeedsApproval { reason }),
        Some(Ok(mut tally)) => {
          *seen = (*seen).max(tally.n);
          tally.add(&day, agent, network, plan.fees.total);
          match self.write_tally(&mut tally, *seen) {
            Ok(n) => *seen = n,
            Err(err) => {
              return Ok(AgentConfirm::NeedsApproval {
                reason: format!(
                  "it couldn't be counted in the OS keychain ({err}), so the user confirms it"
                ),
              });
            }
          }
        }
      }
      ledger.add(&day, agent, network, plan.fees.total);
      save_ledger(self.store.as_ref(), &ledger)?;
    }
    match self.confirm_by(plan, Some(agent)).await {
      Ok(operation) => Ok(AgentConfirm::Confirmed { operation }),
      Err(err) => {
        if matches!(self.operation(&plan.id), Ok(None)) {
          let mut seen = self.counting.lock().expect("not poisoned");
          let mut ledger = load_ledger(self.store.as_ref())?;
          ledger.refund(&day, agent, network, plan.fees.total);
          save_ledger(self.store.as_ref(), &ledger)?;
          // counted too much rather than too little: a tally that doesn't count now keeps what it said
          if sealed_network(network)
            && let Ok(mut tally) = self.read_tally(*seen, &day, agent, network)
          {
            tally.refund(&day, agent, network, plan.fees.total);
            if let Ok(n) = self.write_tally(&mut tally, *seen) {
              *seen = n;
            }
          }
        }
        Err(err)
      }
    }
  }

  async fn confirm_by(&self, plan: &Plan, agent: Option<&str>) -> Result<Operation> {
    // the absurd-fee guards, before anything else is looked at
    self.check_fees(plan)?;
    // a plan made for another account (accounts.rs) is never signed with this one's keys: switched since, or another
    // account's request
    let account = self.account();
    if plan.account != account {
      return Err(Error::Stale(format!(
        "it was planned for account {}, and this wallet is on account {account} now: plan it again there",
        plan.account
      )));
    }
    // a message is signed, not sent
    if plan.kind == PlanKind::MessageSign {
      return self.confirm_message(plan, agent);
    }
    // the Market's plans are handed to the Market, not sent from here (market.rs)
    if matches!(
      plan.kind,
      PlanKind::MarketBuy | PlanKind::MarketList | PlanKind::MarketStop
    ) {
      return self.confirm_market(plan, agent).await;
    }
    let wallet = self.wallet()?;
    // its coins may be at any change address the wallet watches: each derived, so it signs for them
    self.wallet_addresses(&wallet)?;
    let prepared = {
      let mut all = self.prepared.lock().expect("not poisoned");
      let prepared = all
        .get(&plan.id)
        .cloned()
        .ok_or_else(|| Error::UnknownPlan(plan.id.clone()))?;
      if prepared.plan != *plan {
        return Err(Error::Stale("it isn't the plan that was made".into()));
      }
      // taken out, so a second confirm can't send it twice
      all.remove(&plan.id);
      prepared
    };
    if self.now() > prepared.expires_ms {
      return Err(Error::Stale("it is more than 30 minutes old".into()));
    }
    self.check_payments(&prepared)?;
    if let Err(err) = self.check(&prepared).await {
      // a server that didn't answer says nothing about the plan: it can be confirmed again
      if matches!(
        err,
        Error::Unreachable { .. } | Error::Http { .. } | Error::BadReply { .. } | Error::Rpc { .. }
      ) {
        self
          .prepared
          .lock()
          .expect("not poisoned")
          .insert(plan.id.clone(), prepared);
      }
      return Err(err);
    }

    // nothing that would burn runes is signed
    for step in &prepared.steps {
      match step {
        Step::Inscribe { plan, .. } => {
          check_tx(&plan.commit.tx)?;
          check_tx(&plan.reveal.tx)?;
        }
        Step::Send { plan, .. } => check_tx(&plan.tx)?,
      }
    }

    // sign everything before sending anything
    let mut signed = Vec::new();
    for step in &prepared.steps {
      signed.push(match step {
        Step::Inscribe { plan, .. } => Signing::Inscribe(sign_inscribe(plan, &wallet)?),
        Step::Send { plan, kind, .. } => Signing::Send(if *kind == "recover" {
          sign_recovery(plan, &wallet)?
        } else {
          sign_send(plan, &wallet)?
        }),
      });
    }

    // the journal first, so a crash can't lose a signed commit
    let now = iso_time(self.now());
    let mut steps = Vec::new();
    for (step, signed) in prepared.steps.iter().zip(&signed) {
      let entry = self.entry(step, signed, &plan.id, &now);
      journal::record(self.store.as_ref(), &entry)?;
      steps.push(JournalStep {
        entry: entry.id.clone(),
        kind: entry.kind.clone(),
      });
    }
    let mut record = OperationRecord {
      operation: Operation {
        id: plan.id.clone(),
        kind: plan.kind,
        state: OpState::Signed,
        txids: Vec::new(),
        name: prepared.name.clone(),
        site: prepared.site.clone(),
        final_height: None,
        error: None,
        money: Some(Money::of(&prepared.plan)),
        signature: None,
        created_at: now.clone(),
        updated_at: now.clone(),
      },
      network: self.network.as_str().into(),
      steps,
      confirmed_height: None,
      agent: agent.map(String::from),
      site_dir: prepared
        .site_state
        .as_ref()
        .map(|(dir, _)| dir.display().to_string()),
      site_state: prepared.site_state.as_ref().map(|(_, state)| state.clone()),
    };
    journal::save_operation(self.store.as_ref(), &record)?;
    self.used_change(&wallet, &prepared.plan)?;

    let mut remembered = Ok(());
    let mut unconfirmed = (0, 0);
    let count = prepared.steps.len();
    for (i, (step, signed)) in prepared.steps.iter().zip(&signed).enumerate() {
      // as long a chain of unconfirmed transactions as a node takes: the rest waits for a block (send_rest)
      let size = step.size();
      if !fits_chain(unconfirmed, size) {
        self.save(&mut record)?;
        remembered?;
        return Ok(record.operation);
      }
      let sent = self.send_step(step, signed, &mut record).await;
      if let Err(err) = sent {
        if i > 0 && chain_full(&err) {
          // a node with less room than fits_chain allows for: the rest waits for a block all the same
          self.save(&mut record)?;
          remembered?;
          return Ok(record.operation);
        }
        if i == 0 && record.operation.txids.is_empty() {
          record.operation.state = OpState::Failed;
          record.operation.error = Some(format!("{err}. Nothing after it was sent."));
        } else if i == 0 {
          // its commit went out and its reveal didn't: it stays signed, so resuming sends the reveal from the journal
          // (send_rest), and the commit is never paid again; or `wallet recover` sweeps the commit back
          record.operation.error = Some(format!(
            "{err}. Its commit went out and its reveal didn't; the reveal is signed and journaled: `noshi activity \
             resume {}` sends it, and nothing is paid twice (or `noshi wallet recover` brings the commit's coins \
             back instead)",
            plan.id
          ));
        } else {
          // what went out stays out, and the rest is signed and journaled: resuming sends just that
          record.operation.error = Some(format!(
            "{err}. {i} of its {count} steps went out; the rest is signed and journaled: `noshi activity resume \
             {}` sends it, and nothing is paid twice",
            plan.id
          ));
        }
        self.save(&mut record)?;
        return Err(err);
      }
      unconfirmed = (unconfirmed.0 + size.0, unconfirmed.1 + size.1);
      // a site folder remembers its version once it is out, whatever comes after it (a name's set)
      if let Step::Inscribe { kind, .. } = step
        && *kind == "version"
        && let Some((dir, state)) = &prepared.site_state
      {
        remembered = write_state(dir, state);
      }
      if record.operation.state == OpState::Committed {
        // an etching: the reveal waits for the commit to mature (advance)
        break;
      }
    }
    if record.operation.state != OpState::Committed {
      record.operation.state = OpState::Revealed;
    }
    remembered?;
    self.save(&mut record)?;
    Ok(record.operation)
  }

  /// Signs a message the user said yes to (plans.rs, plan_message_sign): the signature comes back in the operation,
  /// which is final at once and journals nothing (no transaction). Never by an agent's allowance: Policy::evaluate
  /// sends every one to the user, and should one get here by an allowance all the same, it is refused.
  fn confirm_message(&self, plan: &Plan, agent: Option<&str>) -> Result<Operation> {
    if agent.is_some() {
      return Err(Error::Refused(
        "only the user signs a message with this wallet".into(),
      ));
    }
    let wallet = self.wallet()?;
    let prepared = {
      let mut all = self.prepared.lock().expect("not poisoned");
      let prepared = all
        .get(&plan.id)
        .cloned()
        .ok_or_else(|| Error::UnknownPlan(plan.id.clone()))?;
      if prepared.plan != *plan {
        return Err(Error::Stale("it isn't the plan that was made".into()));
      }
      // taken out: one yes signs once
      all.remove(&plan.id);
      prepared
    };
    if self.now() > prepared.expires_ms {
      return Err(Error::Stale("it is more than 30 minutes old".into()));
    }
    let (address, message) = prepared
      .message
      .as_ref()
      .ok_or_else(|| Error::bug("a message plan without its message"))?;
    let signature = crate::message::sign_message(&wallet, address, message)?;
    let now = iso_time(self.now());
    Ok(Operation {
      id: plan.id.clone(),
      kind: plan.kind,
      state: OpState::Final,
      txids: Vec::new(),
      name: None,
      site: None,
      final_height: None,
      error: None,
      money: None,
      signature: Some(signature),
      created_at: now.clone(),
      updated_at: now,
    })
  }

  fn entry(&self, step: &Step, signed: &Signing, operation: &str, now: &str) -> Entry {
    let mut extra = serde_json::Map::new();
    extra.insert("operation".into(), operation.into());
    if let Step::Inscribe {
      plan, kind: "etch", ..
    } = step
      && let Some(rune) = etch::etched_by(&plan.reveal.tx)
    {
      extra.insert(etch::RUNE.into(), rune.to_string().into());
    }
    match (step, signed) {
      (Step::Inscribe { plan, kind, .. }, Signing::Inscribe(signed)) => Entry {
        id: plan.commit.txid.to_string(),
        created: now.into(),
        state: SIGNED.into(),
        kind: (*kind).into(),
        network: self.network.as_str().into(),
        commit: Some(CommitOutput {
          txid: plan.commit.txid,
          vout: plan.commit.vout,
          value: plan.commit.value,
          address: plan.commit.address.clone(),
          tree: plan.commit.tree.clone(),
        }),
        reveal: Some(TxRef {
          txid: plan.reveal.txid.to_string(),
        }),
        ids: Some(plan.ids.clone()),
        hex: Hexes {
          commit: Some(signed.commit.hex.clone()),
          reveal: Some(signed.reveal.hex.clone()),
          tx: None,
        },
        txid: None,
        updated: None,
        recovered_by: None,
        extra,
      },
      (Step::Send { plan, kind, .. }, Signing::Send(signed)) => {
        // what a mint pays, so a repeat mint stopped early (send_rest) takes what it never sent off its money
        if *kind == "mint" {
          extra.insert(MINT_SPENT.into(), plan.total.into());
          extra.insert(MINT_FEE.into(), plan.fee.into());
        }
        Entry {
          id: plan.txid.to_string(),
          created: now.into(),
          state: SIGNED.into(),
          kind: (*kind).into(),
          network: self.network.as_str().into(),
          commit: None,
          reveal: None,
          ids: None,
          hex: Hexes {
            tx: Some(signed.hex.clone()),
            ..Hexes::default()
          },
          txid: Some(plan.txid.to_string()),
          updated: None,
          recovered_by: None,
          extra,
        }
      }
      _ => unreachable!("signed as planned"),
    }
  }

  /// Sends a signed transaction. A refusal, or an answer lost on the way (a timeout after the node took it), from a
  /// network that has it all the same counts as sent: it is asked where the transaction is before anything is called
  /// failed, as send_rest does, so a spend that went out is never shown as not sent and paid again.
  pub(crate) async fn send_tx(&self, hex: &str, txid: &str, what: &str) -> Result<()> {
    match self.chain.broadcast(hex, what).await {
      Ok(_) => Ok(()),
      Err(err) => match self.chain.place(txid).await {
        Ok(Place::Mempool | Place::Block(_)) => Ok(()),
        _ => Err(err),
      },
    }
  }

  async fn send_step(
    &self,
    step: &Step,
    signed: &Signing,
    record: &mut OperationRecord,
  ) -> Result<()> {
    let now = || iso_time(self.now());
    match (step, signed) {
      (Step::Inscribe { plan, kind, .. }, Signing::Inscribe(signed)) => {
        let id = plan.commit.txid.to_string();
        self.send_tx(&signed.commit.hex, &id, "commit").await?;
        record.operation.txids.push(id.clone());
        if *kind == "etch" {
          // its reveal waits in the journal until the commit matures (reveal, through advance)
          journal::update(self.store.as_ref(), &id, &now(), |e| {
            e.state = COMMITTED.into()
          })?;
          record.operation.state = OpState::Committed;
          return self.save(record);
        }
        self.save(record)?;
        self
          .send_tx(&signed.reveal.hex, &plan.reveal.txid.to_string(), "reveal")
          .await?;
        record.operation.txids.push(plan.reveal.txid.to_string());
        journal::update(self.store.as_ref(), &id, &now(), |e| e.state = SENT.into())?;
        if *kind == "name" {
          // every name of the step (one, or a batch), read from what was inscribed
          for planned in &plan.inscriptions {
            let envelope = &planned.envelope;
            if let Some(ni_protocol::Op::Name { name }) = envelope
              .content_type
              .as_deref()
              .and_then(|content_type| ni_protocol::parse_op(&envelope.body, content_type))
            {
              self.remember_name(&name, &planned.id)?;
            }
          }
        }
        self.save(record)
      }
      (Step::Send { plan, kind, sweeps }, Signing::Send(signed)) => {
        let txid = plan.txid.to_string();
        self.send_tx(&signed.hex, &txid, kind).await?;
        record.operation.txids.push(txid.clone());
        journal::update(self.store.as_ref(), &txid, &now(), |e| {
          e.state = SENT.into()
        })?;
        for entry in sweeps {
          journal::update(self.store.as_ref(), entry, &now(), |e| {
            e.state = RECOVERED.into();
            e.recovered_by = Some(txid.clone());
          })?;
          self.swept(entry, &txid)?;
        }
        self.save(record)
      }
      _ => unreachable!("signed as planned"),
    }
  }

  /// An operation whose commit a sweep brought back: stuck, and says so. An etching's is over instead (failed): its
  /// reveal never went, so the rune was never etched by it and its name never went on the chain; there is nothing
  /// left to recover or resume, as ord clears a pending etching whose commit was spent.
  fn swept(&self, entry: &str, by: &str) -> Result<()> {
    let etching = journal::entry(self.store.as_ref(), entry)?.filter(|e| e.kind == "etch");
    for mut record in journal::operation_records(self.store.as_ref())? {
      if record.steps.iter().any(|s| s.entry == entry) {
        match &etching {
          Some(etching) => {
            let rune = etching
              .extra
              .get(etch::RUNE)
              .and_then(serde_json::Value::as_str)
              .unwrap_or("the rune");
            // stuck already: someone else etched it first, or a parent moved; that stays said
            let why = match record.operation.state {
              OpState::Stuck => record.operation.error.clone(),
              _ => None,
            };
            record.operation.state = OpState::Failed;
            record.operation.error = Some(match why {
              Some(why) => format!("{why}. Its commit came back to the wallet by {by}"),
              None => format!(
                "Given up: its commit came back to the wallet by {by}, so its reveal never went and {rune} was \
                 never etched by it (its name never went on the chain)"
              ),
            });
          }
          None => {
            record.operation.state = OpState::Stuck;
            record.operation.error = Some(format!("Its commit was swept back by {by}"));
          }
        }
        self.save(&mut record)?;
      }
    }
    Ok(())
  }

  fn save(&self, record: &mut OperationRecord) -> Result<()> {
    record.operation.updated_at = iso_time(self.now());
    journal::save_operation(self.store.as_ref(), record)
  }

  /// Refuses a plan whose coins or chain moved on since it was made. Our own transactions on their way count: a coin
  /// one of them spends is gone, and one it makes is there.
  async fn check(&self, prepared: &Prepared) -> Result<()> {
    let ours = self.own_addresses()?.into_iter().collect();
    let settling = self.settling(&ours, &HashMap::new()).await?;
    for check in &prepared.checks {
      match check {
        Check::Unspent(outpoint) => {
          self.kept_for_etching(outpoint, outpoint)?;
          if settling.spends(outpoint)
            || (settling.output(outpoint).is_none()
              && self.chain.unspent(outpoint).await? != Some(true))
          {
            return Err(Error::Stale(format!("the coin {outpoint} was spent")));
          }
        }
        Check::At { id, satpoint } => {
          let mut parts = satpoint.splitn(3, ':');
          if let (Some(txid), Some(vout)) = (parts.next(), parts.next()) {
            self.kept_for_etching(&format!("{txid}:{vout}"), id)?;
          }
          let found = self.chain.locate(id).await;
          let now = match settling.locate(id, found.as_ref().ok().cloned()) {
            Some(location) => location,
            None => found?,
          };
          if now.satpoint() != *satpoint {
            return Err(Error::Stale(format!("{id} moved")));
          }
        }
        Check::Head { root, head } => {
          let now = self.chain.head(root).await?.map(|v| v.id);
          if now != *head {
            return Err(Error::Stale(format!("the site {root} has a newer version")));
          }
        }
        Check::Free(name) => {
          self.unclaimed_locally(name)?;
          if self.chain.ni.is_some()
            && let Some(info) = self.chain.name(name).await?
          {
            return Err(Error::NameTaken {
              name: name.clone(),
              registration: info.registration.id,
            });
          }
        }
        Check::Mintable { rune, times } => {
          let info = self.mintable(rune).await?;
          if *times > 1 && mints_left(&info).is_none_or(|left| left < u128::from(*times)) {
            return Err(Error::invalid(format!(
              "Fewer than {times} mints of {} are left now, by ord's count: plan it again with fewer",
              info.entry.spaced_rune
            )));
          }
        }
        Check::Unetched(rune) => {
          self.unetched(rune).await?;
        }
        Check::Runes { outpoint, runes } => {
          let output = self.chain.ord()?.output(outpoint).await?;
          if output.as_ref().is_some_and(|output| output.spent) {
            return Err(Error::Stale(format!("the coin {outpoint} was spent")));
          }
          let now = output.as_ref().and_then(RunicOutput::of);
          if !now.is_some_and(|now| now.bare() && now.runes == *runes) {
            return Err(Error::Stale(format!(
              "the runes in {outpoint} aren't what the plan found there"
            )));
          }
        }
      }
    }
    Ok(())
  }

  /// Whether a plan, made a while ago, can still go through: every coin and parent it spends is still there (our own
  /// transactions on their way count), and the site it publishes to is still at the version it builds on. A plan
  /// needn't be one this Ni keeps (a request `noshi mcp` left).
  pub async fn out_of_date(&self, plan: &Plan) -> Result<Option<OutOfDate>> {
    let own = |outpoint: &str| {
      plan
        .txs
        .iter()
        .any(|tx| outpoint.starts_with(tx.txid.as_str()))
    };
    let ours = self.own_addresses()?.into_iter().collect();
    let settling = self.settling(&ours, &HashMap::new()).await?;
    let mut gone = Vec::new();
    for input in plan
      .txs
      .iter()
      .flat_map(|tx| &tx.inputs)
      .filter(|input| input.kind != crate::plan::InputKind::Commit && !own(&input.outpoint))
    {
      if settling.spends(&input.outpoint)
        || (settling.output(&input.outpoint).is_none()
          && self.chain.unspent(&input.outpoint).await? == Some(false))
      {
        gone.push(input.outpoint.clone());
      }
    }
    if !gone.is_empty() {
      return Ok(Some(OutOfDate::Coins(gone)));
    }
    for inscription in plan
      .inscriptions
      .iter()
      .filter(|i| i.op.as_deref() == Some("commit"))
    {
      let Some(root) = inscription
        .parent
        .clone()
        .filter(|root| !plan.inscriptions.iter().any(|i| i.id == *root))
      else {
        continue;
      };
      let built_on = inscription
        .body
        .as_ref()
        .and_then(|body| body["parent"].as_str())
        .map(String::from);
      let head = self.chain.head(&root).await?.map(|version| version.id);
      if head != built_on {
        return Ok(Some(OutOfDate::Head { root, head }));
      }
    }
    Ok(None)
  }

  // --- following ---

  /// Every operation, oldest first: ours, and the `ni` CLI's journal entries that belong to none.
  pub fn operations(&self) -> Result<Vec<Operation>> {
    let records = journal::operation_records(self.store.as_ref())?;
    let ours = records
      .iter()
      .flat_map(|r| r.steps.iter().map(|s| s.entry.clone()))
      .collect::<Vec<_>>();
    let mut all = records
      .into_iter()
      .filter(|r| r.network == self.network.as_str())
      .map(|r| r.operation)
      .collect::<Vec<_>>();
    for entry in journal::entries(self.store.as_ref())? {
      if entry.network == self.network.as_str()
        && !ours.contains(&entry.id)
        && entry.operation().is_none()
      {
        all.push(journal::entry_operation(&entry));
      }
    }
    all.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    Ok(all)
  }

  pub fn operation(&self, id: &str) -> Result<Option<Operation>> {
    Ok(journal::load_operation(self.store.as_ref(), id)?.map(|r| r.operation))
  }

  /// Follows an operation one step, from what the chain says now: confirmed, then final; and an older claim's
  /// reveal, held back after its commit, goes out. Cheap to call on every new block.
  pub async fn advance(&self, id: &str) -> Result<Operation> {
    let mut record = match journal::load_operation(self.store.as_ref(), id)? {
      Some(record) => record,
      None => self.adopt(id)?,
    };
    match record.operation.state {
      OpState::Signed => self.send_rest(&mut record).await?,
      OpState::Committed => self.reveal(&mut record).await?,
      OpState::Revealed | OpState::Confirmed => self.settle(&mut record).await?,
      OpState::Stuck if record.operation.kind == PlanKind::SitePublish => {
        self.check_mined_publish(&mut record).await?
      }
      _ => {}
    }
    Ok(record.operation)
  }

  /// A second client may have marked the later entries sent before a refusal.
  /// Reconcile a completed publish only from its original, mined transaction
  /// pairs. Never broadcast, unlock or change the site's files on this path.
  async fn check_mined_publish(&self, record: &mut OperationRecord) -> Result<()> {
    if record.network != self.network.as_str()
      || record.steps.last().is_none_or(|s| s.kind != "version")
      || record
        .steps
        .first()
        .is_none_or(|s| s.entry != record.operation.id)
    {
      return Ok(());
    }
    let mut ids = Vec::new();
    for step in &record.steps {
      let Some(entry) = journal::entry(self.store.as_ref(), &step.entry)? else {
        return Ok(());
      };
      let pair: Vec<_> = signed_txs(&entry)
        .iter()
        .map(|tx| tx.compute_txid().to_string())
        .collect();
      if entry.network != record.network
        || entry.state != SENT
        || entry.recovered_by.is_some()
        || entry.operation() != Some(record.operation.id.as_str())
        || entry.kind != step.kind
        || !matches!(entry.kind.as_str(), "files" | "site" | "version")
        || pair.len() != 2
        || pair[0] != step.entry
        || pair != entry.txids()
      {
        return Ok(());
      }
      ids.extend(pair);
    }
    if !ids.starts_with(&record.operation.txids) {
      return Ok(());
    }
    for id in &ids {
      if !matches!(self.chain.place(id).await?, Place::Block(_)) {
        return Ok(());
      }
    }
    record.operation.txids = ids;
    record.operation.state = OpState::Revealed;
    record.operation.error = None;
    self.settle(record).await
  }

  /// advance() for every operation that isn't done, a publish that went out part way included: its next steps go
  /// once there is room for them (send_rest), and one that can't go yet is left as it is.
  pub async fn advance_all(&self) -> Result<Vec<Operation>> {
    let mut out = Vec::new();
    for record in journal::operation_records(self.store.as_ref())? {
      if record.network != self.network.as_str() {
        continue;
      }
      out.push(match record.operation.state {
        OpState::Committed | OpState::Revealed | OpState::Confirmed => {
          self.advance(&record.operation.id).await?
        }
        OpState::Signed if part_sent(&record) || self.cut_off(&record).await => {
          match self.advance(&record.operation.id).await {
            Ok(operation) => operation,
            Err(_) => record.operation,
          }
        }
        _ => record.operation,
      });
    }
    Ok(out)
  }

  /// Whether a confirm was cut off after its first transaction went out and before it was written down (the wallet
  /// closed while the network took it): the chain has it, though the operation names no txid. One that sent nothing
  /// stays as it is, for the person to resume.
  async fn cut_off(&self, record: &OperationRecord) -> bool {
    let Some(step) = record.steps.first().filter(|step| step.kind != "recover") else {
      return false;
    };
    let first = journal::entry(self.store.as_ref(), &step.entry)
      .ok()
      .flatten()
      .and_then(|entry| signed_txs(&entry).into_iter().next());
    match first {
      Some(tx) => matches!(
        self.chain.place(&tx.compute_txid().to_string()).await,
        Ok(Place::Mempool | Place::Block(_))
      ),
      None => false,
    }
  }

  /// The rest of an operation whose steps didn't all go out: a big publish's next batch, once a block has made room
  /// for it (fits_chain), or what an interrupted confirm left. Only what was signed at confirm goes out, from the
  /// journal, and a transaction the network has already counts as sent, so nothing is paid twice; that is ord's way
  /// with a batch too (its signed transactions, and the commit's recovery key for a reveal that can't go). A step
  /// whose coins were spent some other way can't go any more: the operation is stuck, and `wallet recover` brings back
  /// a commit that went out without its reveal.
  async fn send_rest(&self, record: &mut OperationRecord) -> Result<()> {
    if record.steps.is_empty() || record.steps.iter().any(|step| step.kind == "recover") {
      // the Market's (sent by the Market), and sweeps (whose entries a confirm marks): nothing to send from here
      return Ok(());
    }
    let store = self.store.as_ref();
    let mut entries = Vec::new();
    for step in &record.steps {
      entries.push(
        journal::entry(store, &step.entry)?
          .ok_or_else(|| Error::bug(format!("no journal entry {}", step.entry)))?,
      );
    }
    // what went out and isn't in a block yet
    let mut unconfirmed = (0, 0);
    let mut places = HashMap::new();
    for tx in entries
      .iter()
      .filter(|entry| entry.state != SIGNED)
      .flat_map(signed_txs)
    {
      let txid = tx.compute_txid().to_string();
      let place = self.chain.place(&txid).await?;
      if !matches!(place, Place::Block(_)) {
        unconfirmed = (unconfirmed.0 + tx.vsize(), unconfirmed.1 + 1);
      }
      places.insert(txid, place);
    }
    // how many more of a repeat mint may go before its cap is reached (mint_room), asked of ord once
    let mut mint_room = None;
    let count = entries.len();
    for (i, entry) in entries.iter().enumerate() {
      match entry.state.as_str() {
        SENT => continue,
        RECOVERED => {
          record.operation.state = OpState::Stuck;
          record.operation.error = Some(format!(
            "The commit of step {} of {count} was swept back{}, so the rest can't go out",
            i + 1,
            entry
              .recovered_by
              .as_ref()
              .map(|by| format!(" by {by}"))
              .unwrap_or_default()
          ));
          return self.save(record);
        }
        // an etching's reveal waits for its commit to mature (reveal)
        COMMITTED => continue,
        _ => {}
      }
      let mut txs = signed_txs(entry);
      if entry.kind == "etch" {
        txs.truncate(1);
      }
      // a step may be part out already: its commit, before an interruption
      let mut waiting = Vec::new();
      let mut size = (0, 0);
      for tx in &txs {
        match self.chain.place(&tx.compute_txid().to_string()).await? {
          Place::Block(_) => {}
          Place::Mempool => size = (size.0 + tx.vsize(), size.1 + 1),
          Place::Unknown => {
            size = (size.0 + tx.vsize(), size.1 + 1);
            waiting.push(tx);
          }
        }
      }
      if !waiting.is_empty() && !fits_chain(unconfirmed, size) {
        // its turn comes with a block
        return self.save(record);
      }
      // a mint still waiting is never sent once ord says the cap is reached or the mint is over: it would pay its fee
      // and postage for nothing, so the rest stop here
      if entry.kind == "mint" && !waiting.is_empty() {
        if mint_room.is_none() {
          mint_room = Some(self.mint_room(&entries, &places, waiting[0]).await?);
        }
        match mint_room.as_mut().expect("asked") {
          Ok(room) if *room > 0 => *room -= 1,
          Ok(_) => {
            let why =
              "its cap is reached, by ord's count and the mints of this one still on their way"
                .to_string();
            return self.stop_mints(record, &entries, i, &why);
          }
          Err(why) => {
            let why = why.clone();
            return self.stop_mints(record, &entries, i, &why);
          }
        }
      }
      for tx in waiting {
        let txid = tx.compute_txid().to_string();
        let hex = bitcoin::consensus::encode::serialize_hex(tx);
        if let Err(err) = self.chain.broadcast(&hex, &entry.kind).await {
          // sent already (by an earlier try): the network has it either way
          if self.chain.place(&txid).await? != Place::Unknown {
            continue;
          }
          if chain_full(&err) {
            // its turn comes with a block, on a node with less room than fits_chain allows for
            return self.save(record);
          }
          if gone(&err) {
            record.operation.state = OpState::Stuck;
            record.operation.error = Some(format!(
              "{err}. A coin step {} of {count} spends was spent some other way, so the rest can't go out; what \
               went out stays, and `noshi wallet recover` brings back a commit that went out without its reveal",
              i + 1
            ));
            return self.save(record);
          }
          record.operation.error = Some(format!(
            "{err}. {i} of its {count} steps went out; the rest is signed and journaled, and goes out on the next \
             try"
          ));
          self.save(record)?;
          return Err(err);
        }
      }
      for tx in &txs {
        let txid = tx.compute_txid().to_string();
        if !record.operation.txids.contains(&txid) {
          record.operation.txids.push(txid);
        }
      }
      unconfirmed = (unconfirmed.0 + size.0, unconfirmed.1 + size.1);
      let now = iso_time(self.now());
      if entry.kind == "etch" {
        journal::update(store, &entry.id, &now, |e| e.state = COMMITTED.into())?;
        record.operation.state = OpState::Committed;
        record.operation.error = None;
        return self.save(record);
      }
      journal::update(store, &entry.id, &now, |e| e.state = SENT.into())?;
      if entry.kind == "name"
        && let Some(reveal) = txs.get(1)
      {
        for envelope in parse_reveal(reveal) {
          let name = envelope
            .content_type
            .as_deref()
            .and_then(|content_type| std::str::from_utf8(content_type).ok())
            .zip(envelope.body.as_deref())
            .and_then(|(content_type, body)| ni_protocol::parse_op(body, content_type));
          if let Some(ni_protocol::Op::Name { name }) = name {
            self.remember_name(&name, &envelope.id)?;
          }
        }
      }
      // a site folder remembers its version once it is out
      if entry.kind == "version"
        && let (Some(dir), Some(state)) = (&record.site_dir, &record.site_state)
      {
        write_state(std::path::Path::new(dir), state)?;
      }
      self.save(record)?;
    }
    record.operation.state = OpState::Revealed;
    record.operation.error = None;
    self.save(record)
  }

  /// How many more mints of the rune `tx` mints may go out now, by ord: its cap less the mints in a block it has read,
  /// less this operation's mints that went out and it hasn't counted yet (in the mempool, or in a block past ord's
  /// height). Err with why, when ord says the rune can't be minted now (closed, capped out, not started).
  async fn mint_room(
    &self,
    entries: &[Entry],
    places: &HashMap<String, Place>,
    tx: &Transaction,
  ) -> Result<std::result::Result<u128, String>> {
    let Some(id) = runes::minted_by(tx) else {
      return Ok(Err("its runestone mints nothing".into()));
    };
    let ord = self.chain.ord()?;
    let Some(info) = ord.rune(&id.to_string()).await? else {
      return Ok(Err(format!("ord at {} knows no rune {id}", ord.base())));
    };
    if !info.mintable {
      return Ok(Err(format!(
        "ord says {} can't be minted now (closed, capped out, or not started)",
        info.entry.spaced_rune
      )));
    }
    let Some(left) = runes::mints_left(&info) else {
      return Ok(Err(format!(
        "ord's cap and mints for {} aren't whole numbers",
        info.entry.spaced_rune
      )));
    };
    let indexed = ord.blockheight().await?;
    let on_their_way = entries
      .iter()
      .filter(|entry| entry.kind == "mint" && entry.state == SENT)
      .flat_map(signed_txs)
      .filter(|sent| match places.get(&sent.compute_txid().to_string()) {
        Some(Place::Block(height)) => indexed.is_none_or(|indexed| *height > indexed),
        Some(Place::Mempool) => true,
        Some(Place::Unknown) | None => false,
      })
      .count();
    Ok(Ok(left.saturating_sub(on_their_way as u128)))
  }

  /// A repeat mint that stops part way (send_rest), at entry `at`: what went out stays out, and the mints from there on
  /// are never sent; the coins they would have spent are the wallet's again, and what they would have paid comes off
  /// the operation's money.
  fn stop_mints(
    &self,
    record: &mut OperationRecord,
    entries: &[Entry],
    at: usize,
    why: &str,
  ) -> Result<()> {
    let waiting = entries[at..]
      .iter()
      .filter(|entry| entry.state == SIGNED)
      .collect::<Vec<_>>();
    let paid = |key: &str| {
      waiting
        .iter()
        .filter_map(|entry| entry.extra.get(key).and_then(serde_json::Value::as_u64))
        .fold(0u64, u64::saturating_add)
    };
    if let Some(money) = record.operation.money.as_mut() {
      money.spent = money.spent.saturating_sub(paid(MINT_SPENT));
      money.fee = money.fee.saturating_sub(paid(MINT_FEE));
    }
    let now = iso_time(self.now());
    for entry in &waiting {
      journal::update(self.store.as_ref(), &entry.id, &now, |e| {
        e.extra.insert(MINT_STOPPED.into(), true.into());
      })?;
    }
    let sent = entries.len() - waiting.len();
    record.operation.state = match record.operation.txids.len() {
      0 => OpState::Failed,
      _ => OpState::Revealed,
    };
    record.operation.error = Some(format!(
      "Stopped after {sent} of {} mints: {why}. The other {} were never sent, and the coins they would have spent \
       stay in this wallet",
      entries.len(),
      waiting.len()
    ));
    self.save(record)
  }

  /// Coins the steps of a publish that went out part way will spend: kept from new plans, as a node's wallet keeps
  /// the coins of its own transactions not yet sent, so the rest can still go.
  pub(crate) fn waiting_coins(&self) -> Result<HashSet<String>> {
    let store = self.store.as_ref();
    let mut coins = HashSet::new();
    for record in journal::operation_records(store)? {
      if record.network != self.network.as_str()
        || record.operation.state != OpState::Signed
        || !part_sent(&record)
      {
        continue;
      }
      for step in &record.steps {
        if let Some(entry) = journal::entry(store, &step.entry)?
          && entry.state != SENT
        {
          for tx in signed_txs(&entry) {
            coins.extend(
              tx.input
                .iter()
                .map(|input| input.previous_output.to_string()),
            );
          }
        }
      }
    }
    Ok(coins)
  }

  /// An operation of this network that went out part way and isn't done: one for this site folder or root, if any.
  pub(crate) fn part_published(
    &self,
    dir: Option<&str>,
    root: Option<&str>,
  ) -> Result<Option<OperationRecord>> {
    Ok(
      journal::operation_records(self.store.as_ref())?
        .into_iter()
        .find(|record| {
          record.network == self.network.as_str()
            && record.operation.state == OpState::Signed
            && record.operation.kind == PlanKind::SitePublish
            && part_sent(record)
            && ((dir.is_some() && record.site_dir.as_deref() == dir)
              || (root.is_some() && record.operation.site.as_deref() == root))
        }),
    )
  }

  /// advance() until the operation reaches `state` (or is done, failed or stuck), looking every `poll_ms`.
  pub async fn wait(&self, id: &str, state: OpState, poll_ms: u64) -> Result<Operation> {
    loop {
      let operation = self.advance(id).await?;
      if rank(operation.state) >= rank(state)
        || matches!(operation.state, OpState::Failed | OpState::Stuck)
      {
        return Ok(operation);
      }
      self.clock.sleep(poll_ms).await;
    }
  }

  /// A journal entry the `ni` CLI wrote, taken over as an operation of ours, so a claim it left between its commit
  /// and its reveal (when names had a reveal window) can be finished here. A name's entry is read for its name (its signed reveal holds the op).
  fn adopt(&self, id: &str) -> Result<OperationRecord> {
    let entry = journal::entry(self.store.as_ref(), id)?
      .filter(|e| e.network == self.network.as_str())
      .ok_or_else(|| Error::invalid(format!("No operation {id}")))?;
    let mut operation = journal::entry_operation(&entry);
    if operation.state == OpState::Committed {
      // the reveal is sent by advance, not yet: the operation's txids are what went out
      operation.txids.truncate(1);
    }
    operation.name = entry
      .hex
      .reveal
      .as_deref()
      .and_then(|hex| bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(hex).ok())
      .and_then(|tx| parse_reveal(&tx).into_iter().next())
      .and_then(|envelope| {
        let content_type = String::from_utf8(envelope.content_type?).ok()?;
        match ni_protocol::parse_op(&envelope.body?, &content_type)? {
          ni_protocol::Op::Name { name } => Some(name),
          _ => None,
        }
      });
    let mut record = OperationRecord {
      operation,
      network: entry.network.clone(),
      steps: vec![JournalStep {
        entry: entry.id.clone(),
        kind: entry.kind.clone(),
      }],
      confirmed_height: None,
      agent: None,
      site_dir: None,
      site_state: None,
    };
    self.save(&mut record)?;
    journal::update(self.store.as_ref(), id, &iso_time(self.now()), |e| {
      e.extra.insert("operation".into(), id.into());
    })?;
    Ok(record)
  }

  /// The reveal of a commit sent alone, as claims were when names had a reveal window: it goes out now.
  async fn reveal(&self, record: &mut OperationRecord) -> Result<()> {
    let Some(step) = record.steps.first() else {
      return Ok(());
    };
    let entry = journal::entry(self.store.as_ref(), &step.entry)?
      .ok_or_else(|| Error::bug(format!("no journal entry {}", step.entry)))?;
    let (Some(commit), Some(reveal)) = (&entry.commit, &entry.reveal) else {
      return Ok(());
    };
    if self
      .chain
      .commit_status(&commit.txid.to_string(), commit.vout)
      .await?
      .is_none()
      && self.chain.place(&reveal.txid).await? == Place::Unknown
    {
      // the commit output is gone, and not by its reveal: dropped, or spent some other way
      record.operation.state = OpState::Stuck;
      record.operation.error = Some(format!(
        "The commit {} is gone from the node (dropped, or already spent)",
        commit.txid
      ));
      return self.save(record);
    }
    if entry.kind == "etch" && !self.matured(&entry, record).await? {
      return Ok(());
    }
    let hex = entry
      .hex
      .reveal
      .as_deref()
      .ok_or_else(|| Error::bug("no signed reveal"))?;
    if let Err(err) = self.chain.broadcast(hex, "reveal").await {
      // sent already (by an earlier try, or the `ni` CLI): the network has it either way
      if self.chain.place(&reveal.txid).await? == Place::Unknown {
        if entry.kind == "etch" && gone(&err) {
          // a parent's coin spent in the mempool, which ord can't say yet: the reveal can never go
          return self.parent_gone(&entry, record, &err.to_string());
        }
        return Err(err);
      }
    }
    journal::update(self.store.as_ref(), &entry.id, &iso_time(self.now()), |e| {
      e.state = SENT.into();
    })?;
    if let (Some(name), Some(id)) = (
      &record.operation.name,
      entry.ids.as_ref().and_then(|ids| ids.first()),
    ) {
      self.remember_name(name, id)?;
    }
    record.operation.txids.push(reveal.txid.clone());
    record.operation.state = OpState::Revealed;
    self.save(record)
  }

  /// Whether an etching's reveal can go out now: its commit is five blocks deep (ord's check_maturity), and its rune
  /// still unetched, or etched by this very reveal (sent already). A rune someone else etched first makes the
  /// operation stuck, its commit free for `wallet recover`.
  async fn matured(&self, entry: &Entry, record: &mut OperationRecord) -> Result<bool> {
    let (Some(commit), Some(reveal)) = (&entry.commit, &entry.reveal) else {
      return Ok(false);
    };
    if self.chain.place(&reveal.txid).await? != Place::Unknown {
      return Ok(true);
    }
    // a parent it spends, moved while the commit matured (by this wallet's keys elsewhere): it can never go
    for coin in etch::parent_coins(entry) {
      if self.chain.unspent(&coin).await? == Some(false) {
        self.parent_gone(entry, record, &format!("{coin} was spent"))?;
        return Ok(false);
      }
    }
    match self
      .chain
      .commit_status(&commit.txid.to_string(), commit.vout)
      .await?
    {
      Some(status) => match status.height {
        Some(height) if status.tip + 1 >= height + MATURE => {}
        // in the mempool, or not deep enough yet
        _ => return Ok(false),
      },
      None => return Ok(false),
    }
    let Some(rune) = entry
      .extra
      .get(etch::RUNE)
      .and_then(serde_json::Value::as_str)
    else {
      return Ok(true);
    };
    let ord = self.chain.ord()?;
    if let Some(info) = ord.rune(rune).await?
      && info.entry.etching.as_deref() != Some(reveal.txid.as_str())
    {
      journal::update(self.store.as_ref(), &entry.id, &iso_time(self.now()), |e| {
        e.extra.insert(ABANDONED.into(), true.into());
      })?;
      record.operation.state = OpState::Stuck;
      record.operation.error = Some(format!(
        "{rune} was etched by someone else first (rune {}), so this etching can't count: `noshi activity abandon \
         {}` (or `noshi wallet recover`) brings its commit's coins back",
        info.id, record.operation.id
      ));
      self.save(record)?;
      return Ok(false);
    }
    Ok(true)
  }

  /// An etching whose reveal can't go because a parent's coin it spends is gone: stuck, its commit free for
  /// `activity abandon` (or `wallet recover`).
  fn parent_gone(&self, entry: &Entry, record: &mut OperationRecord, why: &str) -> Result<()> {
    journal::update(self.store.as_ref(), &entry.id, &iso_time(self.now()), |e| {
      e.extra.insert(ABANDONED.into(), true.into());
    })?;
    record.operation.state = OpState::Stuck;
    record.operation.error = Some(format!(
      "A parent of its inscription moved while the commit matured ({why}), so its reveal can't go: `noshi activity \
       abandon {}` brings its commit's coins back",
      record.operation.id
    ));
    self.save(record)
  }

  async fn settle(&self, record: &mut OperationRecord) -> Result<()> {
    let Some(last) = record.operation.txids.last().cloned() else {
      return Ok(());
    };
    let tip = self.chain.tip().await?;
    if record.operation.state == OpState::Revealed {
      match self.chain.place(&last).await? {
        Place::Block(height) => {
          record.confirmed_height = Some(height);
          record.operation.state = OpState::Confirmed;
          if record.operation.final_height.is_none() {
            record.operation.final_height = Some(height + FINAL_DEPTH - 1);
          }
        }
        // not seen anywhere: dropped, or mined where a node without -txindex can't tell yet. Nothing is decided
        // here; recover() finds a commit that never got revealed
        Place::Mempool | Place::Unknown => return Ok(()),
      }
    }
    if record
      .operation
      .final_height
      .is_some_and(|final_height| tip >= final_height)
    {
      record.operation.state = OpState::Final;
    }
    self.save(record)
  }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Registered {
  registration: String,
}

/// The transactions of a journal entry that went out (`txids`), each with its layout.
/// Whether an operation went out part way: some of its transactions are out, and it has steps of its own to send.
fn part_sent(record: &OperationRecord) -> bool {
  !record.steps.is_empty() && !record.operation.txids.is_empty()
}

/// An entry's signed transactions, in the order they go out: its commit and reveal, or its one transaction.
fn signed_txs(entry: &journal::Entry) -> Vec<Transaction> {
  [&entry.hex.commit, &entry.hex.reveal, &entry.hex.tx]
    .into_iter()
    .filter_map(|hex| deserialize_hex::<Transaction>(hex.as_deref()?).ok())
    .collect()
}

/// Whether a node refused a transaction for the chain of unconfirmed ones it would join: too many, or too big
/// (Litecoin Core's too-long-mempool-chain). A block makes room.
fn chain_full(err: &Error) -> bool {
  matches!(err, Error::Rejected { reason, .. } if reason.to_lowercase().contains("too-long-mempool-chain"))
}

/// Whether a node refused a transaction because a coin it spends is gone: spent by another, or never there.
fn gone(err: &Error) -> bool {
  let Error::Rejected { reason, .. } = err else {
    return false;
  };
  let reason = reason.to_lowercase();
  [
    "missingorspent",
    "mempool-conflict",
    "missing-inputs",
    "missing inputs",
  ]
  .iter()
  .any(|word| reason.contains(word))
}

fn went_out(entry: &journal::Entry, txids: &[String], sent: &mut Vec<Sent>) {
  let hexes = [
    (&entry.hex.commit, Layout::Commit),
    (&entry.hex.reveal, Layout::Reveal),
    (
      &entry.hex.tx,
      match entry.kind.as_str() {
        "transfer" => Layout::Transfer,
        "mint" => Layout::Mint,
        "runes" => Layout::Runes,
        _ => Layout::Coins,
      },
    ),
  ];
  for (hex, layout) in hexes {
    if let Some(tx) = hex
      .as_deref()
      .and_then(|hex| deserialize_hex::<Transaction>(hex).ok())
      .filter(|tx| txids.contains(&tx.compute_txid().to_string()))
    {
      sent.push(Sent { tx, layout });
    }
  }
}

fn is_zero(n: &u64) -> bool {
  *n == 0
}

pub(crate) enum Signing {
  Inscribe(crate::inscribe::SignedInscribe),
  Send(Signed),
}

fn rank(state: OpState) -> u8 {
  match state {
    OpState::Planned => 0,
    OpState::Signed => 1,
    OpState::Committed => 2,
    OpState::Revealed => 3,
    OpState::Confirmed => 4,
    OpState::Final => 5,
    OpState::Failed | OpState::Stuck => 6,
  }
}

pub(crate) fn not_a_name(text: &str) -> Error {
  Error::invalid(format!(
    "\"{text}\" is not a name: label.tld, like alice.ltc (PROTOCOL.md, name)"
  ))
}

/// The address of a script on a network, for showing.
pub(crate) fn shown(script: &bitcoin::Script, network: Network) -> String {
  address_of(script, network).unwrap_or_else(|| script.to_hex_string())
}
