// What every command shares: the home folder, the network asked for, --json, whether a person is at a terminal, and
// the passphrase, which comes from NI_PASSPHRASE, stdin's first line (--passphrase-stdin) or a prompt that doesn't
// echo; never from the command line, and never from the keychain (that one is only for agents: `noshi mcp`).

use {
  crate::out::{Fail, Style},
  ni_core::{
    Network, accounts,
    config::Config,
    ni::Ni,
    store::{FsStore, Store},
  },
  std::{
    io::{BufRead, IsTerminal, Write},
    path::PathBuf,
    sync::Arc,
  },
  zeroize::Zeroizing,
};

pub struct Ctx {
  pub home: PathBuf,
  /// --network, over NI_NETWORK and config.json
  pub network: Option<Network>,
  /// --account: the wallet account to use (accounts.rs), over the one in use; with `wallet create` or `import`, the
  /// first account's number
  pub account: Option<u32>,
  /// $NI_HOME as that account sees it: its own files under accounts/<N>/, the shared ones at the top
  store: Arc<dyn Store>,
  pub json: bool,
  /// a person at a terminal: stdin and stdout are one
  pub interactive: bool,
  pub style: Style,
}

impl Ctx {
  pub fn new(
    json: bool,
    network: Option<&str>,
    home: Option<PathBuf>,
    account: Option<u32>,
  ) -> Result<Self, Fail> {
    let network = network.map(str::parse::<Network>).transpose()?;
    let home = home
      .or_else(FsStore::default_home)
      .ok_or_else(|| Fail::new("No home folder: set NI_HOME, or pass --home <dir>"))?;
    // without a wallet yet, --account is the new one's first account (wallet create or import), so not looked up
    let root: Arc<dyn Store> = Arc::new(FsStore::new(home.clone()));
    let store = match ni_core::keystore::keystore_exists(root.as_ref())? {
      true => accounts::home_store(root, account)?,
      false => root,
    };
    Ok(Self {
      home,
      network,
      account,
      store,
      json,
      interactive: std::io::stdin().is_terminal() && std::io::stdout().is_terminal(),
      style: Style::detect(),
    })
  }

  /// A folder with no wallet, no color and no person at the terminal, for tests.
  #[cfg(test)]
  pub fn bare(home: PathBuf) -> Self {
    Self {
      store: Arc::new(FsStore::new(home.clone())),
      home,
      network: None,
      account: None,
      json: false,
      interactive: false,
      style: Style { on: false },
    }
  }

  /// The same folder, account and terminal on `network` (None: the config's).
  pub fn on(&self, network: Option<Network>) -> Self {
    Self {
      home: self.home.clone(),
      network,
      account: self.account,
      store: self.store.clone(),
      json: self.json,
      interactive: self.interactive,
      style: self.style,
    }
  }

  /// The same folder and network for the terminal app's pages: no color, and never a prompt (a page that needed one
  /// fails instead of reading the keyboard under the app).
  pub fn plain(&self) -> Self {
    Self {
      home: self.home.clone(),
      network: self.network,
      account: self.account,
      store: self.store.clone(),
      json: false,
      interactive: false,
      style: Style { on: false },
    }
  }

  /// $NI_HOME as a store, as the account in use (or --account's) sees it.
  pub fn store(&self) -> Arc<dyn Store> {
    self.store.clone()
  }

  /// config.json and the environment, with --network over both.
  pub fn config(&self) -> Result<Config, Fail> {
    Ok(Config::load(
      self.store().as_ref(),
      |name| std::env::var(name).ok(),
      self.network,
    )?)
  }

  pub fn network(&self) -> Result<Network, Fail> {
    Ok(self.config()?.network)
  }

  /// The wallet on the network asked for. What agents spend on mainnet and testnet is counted in the OS keychain
  /// (ni-core's allowance.rs), so setting an allowance there starts that record.
  pub fn ni(&self) -> Result<Ni, Fail> {
    let ni = Ni::open_account(Some(self.home.clone()), self.network, self.store.account())?;
    ni.keep_tally_in(
      ni_agent::keychain::os(),
      ni_agent::keychain::tally_account(&self.home),
    );
    Ok(ni)
  }

  pub fn keystore_path(&self) -> String {
    self.store().location(ni_core::keystore::KEYSTORE)
  }

  /// One line of stdin, without its line ending.
  pub fn stdin_line(&self, what: &str) -> Result<Zeroizing<String>, Fail> {
    let mut line = Zeroizing::new(String::new());
    std::io::stdin()
      .lock()
      .read_line(&mut line)
      .map_err(|err| Fail::new(format!("Can't read {what} from stdin: {err}")))?;
    let trimmed = Zeroizing::new(line.trim_end_matches(['\r', '\n']).to_string());
    if trimmed.is_empty() {
      return Err(Fail::new(format!("No {what} on stdin")));
    }
    Ok(trimmed)
  }

  fn prompt(&self, question: &str) -> Result<Zeroizing<String>, Fail> {
    rpassword::prompt_password(question)
      .map(Zeroizing::new)
      .map_err(|err| Fail::new(format!("Can't read the passphrase: {err}")))
  }

  /// The wallet's passphrase.
  pub fn passphrase(&self, from_stdin: bool) -> Result<Zeroizing<String>, Fail> {
    if let Some(passphrase) = std::env::var("NI_PASSPHRASE")
      .ok()
      .filter(|p| !p.is_empty())
    {
      return Ok(Zeroizing::new(passphrase));
    }
    if from_stdin {
      return self.stdin_line("passphrase");
    }
    if !self.interactive {
      return Err(Fail::new(
        "Set NI_PASSPHRASE, use --passphrase-stdin, or run noshi in a terminal to type the passphrase",
      ));
    }
    self.prompt("Wallet passphrase: ")
  }

  /// A new wallet's passphrase, typed twice at a terminal.
  pub fn new_passphrase(&self, from_stdin: bool) -> Result<Zeroizing<String>, Fail> {
    if let Some(passphrase) = std::env::var("NI_PASSPHRASE")
      .ok()
      .filter(|p| !p.is_empty())
    {
      return Ok(Zeroizing::new(passphrase));
    }
    if from_stdin {
      return self.stdin_line("passphrase");
    }
    if !self.interactive {
      return Err(Fail::new(
        "Set NI_PASSPHRASE, use --passphrase-stdin, or run noshi in a terminal to choose a passphrase",
      ));
    }
    let first = self.prompt("New passphrase (8+ characters): ")?;
    if *first != *self.prompt("Again: ")? {
      return Err(Fail::new("The passphrases differ"));
    }
    Ok(first)
  }

  /// A yes or no from the person at the terminal (no is the default).
  pub fn ask(&self, question: &str) -> bool {
    eprint!("{question}");
    let _ = std::io::stderr().flush();
    let mut answer = String::new();
    if std::io::stdin().lock().read_line(&mut answer).is_err() {
      return false;
    }
    matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes")
  }
}
