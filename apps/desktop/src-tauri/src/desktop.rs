// The app's backend: one Desktop per app, behind every command (commands.rs is only the Tauri side). It holds the
// wallet for the network in use (ni-core's Ni, on the same $NI_HOME and keystore as the `ni` CLI, so both share one
// wallet), the app's own files under $NI_HOME/app, the site folders it watches, and what the interface hears on
// `ni://event`. Nothing here depends on Tauri, so the tests drive it with a fake chain.
//
//   $NI_HOME/app/settings.json   the interface's settings (fees, appearance, lock time, explorers, the wallet's label)
//   $NI_HOME/app/sites.json      the sites: a title and a folder each (a template's or a blank one's is under
//                                app/sites/<id>; a folder the user opened stays where it is)
//   $NI_HOME/app/plans/<id>.json the plan an operation was confirmed from, for Activity
//   $NI_HOME/app/steps.json      each operation's states as the app saw them change
//   $NI_HOME/app/hashes.json     sha256 of inscriptions this wallet published, by id (contents never change)

use {
  crate::{
    error::{AppError, Result},
    secrets::Secrets,
    shapes::Event,
  },
  ni_core::{
    Network,
    config::Config,
    http::Http,
    ni::{Ni, NiOptions},
    store::{Clock, FsStore, iso_time},
  },
  serde::{Serialize, de::DeserializeOwned},
  std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
      Arc, Mutex, RwLock,
      atomic::{AtomicU64, Ordering},
    },
  },
};

/// The app's own files, beside the CLI's in $NI_HOME.
pub const APP_DIR: &str = "app";

/// The environment, as the `ni` CLI reads it: a variable by name.
pub type Env = dyn Fn(&str) -> Option<String> + Send + Sync;

/// What a Desktop is made of: where the wallet lives and how it reaches the chain. The app passes the real ones; tests
/// a fake chain and a fixed environment.
pub struct Setup {
  pub home: PathBuf,
  pub http: Arc<dyn Http>,
  pub clock: Arc<dyn Clock>,
  /// the environment, as the `ni` CLI reads it (NI_NETWORK, NI_ORD, NI_RPC_USER…)
  pub env: Arc<Env>,
  pub secrets: Arc<dyn Secrets>,
  pub events: Arc<dyn Fn(Event) + Send + Sync>,
}

pub struct Desktop {
  pub(crate) home: PathBuf,
  pub(crate) http: Arc<dyn Http>,
  pub(crate) clock: Arc<dyn Clock>,
  pub(crate) env: Arc<Env>,
  pub(crate) secrets: Arc<dyn Secrets>,
  events: Arc<dyn Fn(Event) + Send + Sync>,
  ni: RwLock<Arc<Ni>>,
  /// the last time the person did something in the window (ms), for the lock after idle time
  activity: AtomicU64,
  /// what the app keeps in memory: phrases waiting for createWallet, what confirmed plans still do, caches
  pub(crate) state: Mutex<State>,
  pub(crate) sites: crate::sites::Watching,
  /// agents' requests through the bridge, waiting for the person or decided (bridge.rs)
  pub(crate) asked: tokio::sync::Mutex<Vec<crate::bridge::Asked>>,
  /// a spend went out since the waiting requests were looked at (agents.rs, check_requests)
  requests_dirty: std::sync::atomic::AtomicBool,
  /// Stop: what resolve and fetch are loading gives up (browse.rs)
  pub(crate) stopping: tokio::sync::Notify,
}

#[derive(Default)]
pub(crate) struct State {
  /// new phrases by draft id, shown once, until createWallet takes one
  pub drafts: HashMap<String, zeroize::Zeroizing<String>>,
  /// the tip for the plan being reviewed, when the person changed it there (plans.rs, set_plan_tip): Some(0) is none
  pub plan_tip: Option<u64>,
  /// what a confirmed plan still has to do in the app: a restore writes the version's files to the folder
  pub after: HashMap<String, crate::plans::After>,
  /// a plan's summary in the app's own words, by plan id, where ni-core's says less than the review must (an LTC-20
  /// message is an inscription to ni-core): Activity keeps these words with the plan (tokens.rs)
  pub words: HashMap<String, Vec<String>>,
  /// the chain tip the follower saw last, and when
  pub tip: Option<(u32, String)>,
  pub cache: crate::chain::Cache,
  /// the Network screen: whether it is open, and the view it has
  pub network: crate::network::Watch,
}

impl Desktop {
  pub fn new(setup: Setup) -> Result<Self> {
    fs::create_dir_all(setup.home.join(APP_DIR)).map_err(|err| AppError::file(&setup.home, err))?;
    let network = Self::configured_network(&setup.home, setup.env.as_ref())?;
    let ni = Self::connect(
      &setup.home,
      network,
      &setup.http,
      &setup.clock,
      setup.env.as_ref(),
      setup.secrets.as_ref(),
    )?;
    let now = setup.clock.now_ms();
    Ok(Self {
      home: setup.home,
      http: setup.http,
      clock: setup.clock,
      env: setup.env,
      secrets: setup.secrets,
      events: setup.events,
      ni: RwLock::new(Arc::new(ni)),
      activity: AtomicU64::new(now),
      state: Mutex::new(State::default()),
      sites: crate::sites::Watching::default(),
      asked: tokio::sync::Mutex::new(Vec::new()),
      requests_dirty: std::sync::atomic::AtomicBool::new(false),
      stopping: tokio::sync::Notify::new(),
    })
  }

  /// $NI_HOME's network: config.json, then NI_NETWORK (as the `ni` CLI decides it).
  fn configured_network(home: &Path, env: &Env) -> Result<Network> {
    let store = FsStore::new(home);
    Ok(Config::load(&store, env, None)?.network)
  }

  fn connect(
    home: &Path,
    network: Network,
    http: &Arc<dyn Http>,
    clock: &Arc<dyn Clock>,
    env: &Env,
    secrets: &dyn Secrets,
  ) -> Result<Ni> {
    // the account in use (accounts.rs): its own files under accounts/<N>/, the shared ones at the top
    let store = ni_core::accounts::home_store(Arc::new(FsStore::new(home)), None)?;
    let config = Config::load(store.as_ref(), env, Some(network))?;
    let ni = Ni::new(NiOptions {
      network,
      endpoints: config.endpoints,
      rpc_auth: config.rpc_auth,
      store,
      http: http.clone(),
      clock: clock.clone(),
    })?;
    // what agents spend on mainnet and testnet, counted in the keychain entry `noshi mcp` uses too
    ni.keep_tally_in(secrets.keychain(), ni_agent::keychain::tally_account(home));
    Ok(ni)
  }

  /// Another network's wallet, locked, on the same $NI_HOME (for agents asking about it).
  pub(crate) fn open_network(&self, network: Network) -> Result<Ni> {
    Self::connect(
      &self.home,
      network,
      &self.http,
      &self.clock,
      self.env.as_ref(),
      self.secrets.as_ref(),
    )
  }

  /// The wallet for the network in use.
  pub fn ni(&self) -> Arc<Ni> {
    self.ni.read().expect("not poisoned").clone()
  }

  /// The network in use (network() is the Network screen's view of it, network.rs).
  pub fn network_in_use(&self) -> Network {
    self.ni().network()
  }

  /// Opens the wallet again: another network, other servers, or another account. Its keys are per network, so on
  /// another network it comes back locked, and a remembered passphrase unlocks it again (secrets.rs); another account
  /// of the same network takes the keys the wallet unlocked (accounts.rs), so it stays as open as it was. Either way
  /// the plans waiting for a confirm are forgotten: a review open on the old one is refused at its confirm.
  pub(crate) async fn reconnect(&self, network: Network) -> Result<()> {
    let ni = Self::connect(
      &self.home,
      network,
      &self.http,
      &self.clock,
      self.env.as_ref(),
      self.secrets.as_ref(),
    )?;
    ni.adopt_keys(&self.ni());
    let old = std::mem::replace(&mut *self.ni.write().expect("not poisoned"), Arc::new(ni));
    old.lock();
    {
      let mut state = self.state.lock().expect("not poisoned");
      state.after.clear();
      state.words.clear();
      state.tip = None;
      state.cache = Default::default();
      state.network.forget();
    }
    self.unlock_remembered().await;
    self.emit(Event::Wallet);
    self.emit(Event::Sites);
    Ok(())
  }

  pub fn emit(&self, event: Event) {
    (self.events)(event);
  }

  pub fn now_ms(&self) -> u64 {
    self.clock.now_ms()
  }

  pub fn now(&self) -> String {
    iso_time(self.now_ms())
  }

  /// A spend went out: the requests waiting are looked at again at the follower's next look (agents.rs).
  pub(crate) fn requests_changed(&self) {
    self.requests_dirty.store(true, Ordering::Relaxed);
  }

  /// Whether the waiting requests are due a look, which takes it.
  pub(crate) fn take_requests_changed(&self) -> bool {
    self.requests_dirty.swap(false, Ordering::Relaxed)
  }

  /// The person did something in the window: the lock after idle time starts over.
  pub fn touch(&self) {
    self.activity.store(self.now_ms(), Ordering::Relaxed);
  }

  /// Locks the wallet when it was left alone longer than Settings says. True when it did.
  pub fn lock_if_idle(&self) -> bool {
    let minutes = u64::from(self.app_settings().lock_after_minutes);
    let idle = self
      .now_ms()
      .saturating_sub(self.activity.load(Ordering::Relaxed));
    let ni = self.ni();
    // a quiet wallet has no passphrase to open it with yet (wallet.rs): it stays open
    if minutes == 0 || ni.is_locked() || idle < minutes * 60_000 || self.app_settings().quiet {
      return false;
    }
    ni.lock();
    self.emit(Event::Wallet);
    true
  }

  pub fn app_path(&self, name: &str) -> PathBuf {
    self.home.join(APP_DIR).join(name)
  }

  pub(crate) fn read_app<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>> {
    read_json(&self.app_path(name))
  }

  pub(crate) fn write_app<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
    write_json(&self.app_path(name), value)
  }
}

/// A JSON file, or None when there is none.
pub fn read_json<T: DeserializeOwned>(path: &Path) -> Result<Option<T>> {
  match fs::read(path) {
    Ok(bytes) => serde_json::from_slice(&bytes)
      .map(Some)
      .map_err(|err| AppError::file(path, err)),
    Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(err) => Err(AppError::file(path, err)),
  }
}

/// Writes a JSON file whole (a crash leaves the old one), readable by the user only, as ni-core writes $NI_HOME.
pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
  let mut bytes =
    serde_json::to_vec_pretty(value).map_err(|err| AppError::internal(err.to_string()))?;
  bytes.push(b'\n');
  write_atomic(path, &bytes)
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
  let dir = path.parent().unwrap_or(Path::new("."));
  fs::create_dir_all(dir).map_err(|err| AppError::file(dir, err))?;
  let tmp = dir.join(format!(
    ".{}.tmp",
    path.file_name().and_then(|n| n.to_str()).unwrap_or("file")
  ));
  let mut options = fs::OpenOptions::new();
  options.write(true).create(true).truncate(true);
  #[cfg(unix)]
  std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
  let mut file = options
    .open(&tmp)
    .map_err(|err| AppError::file(&tmp, err))?;
  file
    .write_all(bytes)
    .and_then(|()| file.sync_all())
    .map_err(|err| AppError::file(&tmp, err))?;
  fs::rename(&tmp, path).map_err(|err| AppError::file(path, err))
}
