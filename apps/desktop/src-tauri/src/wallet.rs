// The wallet: one keystore in $NI_HOME (wallet.json, the `ni` CLI's format, sealed with the passphrase by scrypt), so
// the app and `ni` share it. Opening it takes about a second, so it runs off the async threads. A new phrase is shown
// once and kept only until createWallet takes it.
//
// More accounts from the same phrase (accounts.rs in ni-core): each its own coins, inscriptions, names, sites, tokens,
// history, agents' allowances and connected apps. Switching is a reconnect on the same network that keeps the keys
// the wallet unlocked, so it stays as open as it was; plans waiting for a confirm are forgotten, and a review left
// open on the old account is refused at its confirm.
//
// The name-first setup makes a quiet wallet, on the playground only: no words shown and no passphrase asked. Its
// keystore is sealed with a key of the app's own, 256 random bits kept in the system keychain (secrets.rs), until
// setPassphrase seals it with the person's; until then it isn't backed up, can't be locked (nothing would open it),
// and mainnet waits (settings.rs).

use {
  crate::{
    desktop::Desktop,
    error::{AppError, Result},
    settings::parse_network,
    shapes::{
      AccountRequest, AddAccountRequest, Balance, Coin, CreateWalletRequest, Drip, Event,
      HeldInscription, ImportWalletRequest, NewPhrase, PassphraseRequest, ReceiveRequest,
      RenameAccountRequest, SetPassphraseRequest, UnlockRequest, UpdateCoinRequest, WalletInfo,
    },
  },
  ni_core::{
    Network,
    browse::TokenHoldings,
    config::set_config,
    keys::{generate_mnemonic, is_mnemonic, normalize_phrase},
    keystore::keystore_info,
    site::sha256_hex,
    store::FsStore,
  },
  std::collections::HashMap,
  zeroize::Zeroizing,
};

/// The keystore's minimum, as ni-core checks it.
const MIN_PASSPHRASE: usize = 8;

/// The balance from the coins: the wallet's own change on its way (ni-core's settling) is spendable, and said apart.
fn balance(coins: &[ni_core::ni::Coin]) -> Balance {
  let mut balance = Balance::default();
  let mut settling = 0;
  for coin in coins {
    // a coin in a sale box is never money, whatever it holds: it stays with the thing it sells
    let inscribed = !coin.inscriptions.is_empty()
      || coin.runes
      || coin.boxed
      || (coin.settling && !coin.spendable && !coin.frozen);
    if inscribed {
      balance.inscribed += coin.value;
    } else if coin.maturing || (coin.confirmations == 0 && !coin.settling) {
      balance.unconfirmed += coin.value;
    } else if coin.frozen {
      balance.frozen += coin.value;
    } else if coin.held {
      // an app's purchase this wallet signed spends it (ni-core asks.rs): not the wallet's to spend for now
      *balance.held.get_or_insert(0) += coin.value;
    } else {
      balance.spendable += coin.value;
      if coin.settling {
        settling += coin.value;
      }
    }
  }
  balance.settling = (settling > 0).then_some(settling);
  balance
}

impl Desktop {
  pub async fn wallet(&self) -> Result<Option<WalletInfo>> {
    let ni = self.ni();
    if !ni.has_wallet()? {
      return Ok(None);
    }
    let info = keystore_info(&FsStore::new(&self.home))?;
    let (receive, _) = ni.addresses()?;
    let account = ni.account_info()?;
    // a server that doesn't answer leaves the balance at zero, not the window empty
    let coins = ni.coins().await.unwrap_or_default();
    let app = self.app_settings();
    Ok(Some(WalletInfo {
      id: sha256_hex(info.addresses.get(Network::Mainnet).as_bytes())[..12].into(),
      label: app.label.unwrap_or_else(|| "Wallet".into()),
      network: ni.network().as_str().into(),
      locked: ni.is_locked(),
      receive_address: receive,
      inscription_address: ni.inscription_address().ok(),
      balance: balance(&coins),
      backed_up: app.backed_up,
      has_passphrase: app.quiet.then_some(false),
      keystore: "file",
      created_at: info.created,
      account: account.index,
      account_name: account.name,
      accounts: ni.accounts()?,
    }))
  }

  /// Every account of the wallet, the one in use marked.
  pub async fn accounts(&self) -> Result<Vec<ni_core::accounts::Account>> {
    Ok(self.ni().accounts()?)
  }

  /// The next account of the phrase, named; it starts empty, and isn't put in use.
  pub async fn add_account(&self, req: AddAccountRequest) -> Result<ni_core::accounts::Account> {
    let passphrase = match self.app_settings().quiet {
      true => self
        .quiet_key()?
        .ok_or_else(|| AppError::internal("The wallet's key is gone from the system keychain"))?,
      false => Zeroizing::new(req.passphrase.ok_or_else(|| {
        AppError::invalid("Type the wallet's passphrase: it makes the new account's keys")
      })?),
    };
    let ni = self.ni();
    let name = req.name;
    let index = {
      let ni = ni.clone();
      tokio::task::spawn_blocking(move || ni.add_account(&passphrase, name.as_deref()))
        .await
        .map_err(|err| AppError::internal(err.to_string()))??
    };
    self.touch();
    self.emit(Event::Wallet);
    ni.accounts()?
      .into_iter()
      .find(|a| a.index == index)
      .ok_or_else(|| AppError::internal("The account was added but can't be read back"))
  }

  /// Puts another account in use, for the window, the terminal and agents.
  pub async fn switch_account(&self, req: AccountRequest) -> Result<WalletInfo> {
    let ni = self.ni();
    if ni.account() != req.index {
      ni_core::accounts::use_account(ni.store(), req.index)?;
      self.reconnect(ni.network()).await?;
    }
    self.touch();
    self
      .wallet()
      .await?
      .ok_or_else(|| AppError::not_found("There is no wallet yet"))
  }

  /// Names an account ("" gives back its default name).
  pub async fn rename_account(&self, req: RenameAccountRequest) -> Result<()> {
    ni_core::accounts::name_account(self.ni().store(), req.index, &req.name)?;
    self.emit(Event::Wallet);
    Ok(())
  }

  pub async fn new_phrase(&self) -> Result<NewPhrase> {
    let phrase = Zeroizing::new(generate_mnemonic(12)?);
    let words = phrase.split_whitespace().map(String::from).collect();
    let draft_id = format!(
      "draft_{}",
      &sha256_hex(format!("{}{:?}", self.now_ms(), std::time::Instant::now()).as_bytes())[..12]
    );
    let mut state = self.state.lock().expect("not poisoned");
    // one phrase on offer at a time
    state.drafts.clear();
    state.drafts.insert(draft_id.clone(), phrase);
    Ok(NewPhrase { draft_id, words })
  }

  pub async fn create_wallet(&self, req: CreateWalletRequest) -> Result<WalletInfo> {
    let quiet = req.quiet == Some(true);
    if quiet && parse_network(&req.network)? != Network::Playground {
      return Err(AppError::invalid(
        "Only a playground wallet can start without a password and a backup",
      ));
    }
    // its key would live only in the keychain, and this system's forgets it on restart
    if quiet && !ni_agent::keychain::KEEPS_ACROSS_RESTARTS {
      return Err(AppError::invalid(
        "This system's keychain forgets on restart, so the wallet needs a password from the start",
      ));
    }
    let phrase = self
      .state
      .lock()
      .expect("not poisoned")
      .drafts
      .remove(&req.draft_id)
      .ok_or_else(|| AppError::expired("That phrase is no longer on offer: start again"))?;
    let passphrase = match quiet {
      // 256 random bits, as words: the app's own key, in the keychain until setPassphrase
      true => {
        let key = Zeroizing::new(generate_mnemonic(24)?);
        self.keep_quiet_key(&key).map_err(|err| AppError {
          message: format!(
            "No system keychain to keep the wallet's key in ({}): make it with a password instead",
            err.message
          ),
          ..err
        })?;
        key
      }
      false => Zeroizing::new(req.passphrase.unwrap_or_default()),
    };
    self
      .install(phrase, passphrase, None, &req.network, req.label, quiet)
      .await
  }

  pub async fn import_wallet(&self, req: ImportWalletRequest) -> Result<WalletInfo> {
    let phrase = Zeroizing::new(normalize_phrase(&req.phrase.to_lowercase()));
    drop(req.phrase);
    if !is_mnemonic(&phrase) {
      return Err(AppError::invalid(
        "That isn't a recovery phrase: 12 or 24 English words, in order, with a valid last word",
      ));
    }
    let passphrase = Zeroizing::new(req.passphrase.unwrap_or_default());
    self
      .install(
        phrase,
        passphrase,
        Some(req.account.unwrap_or(0)),
        &req.network,
        req.label,
        false,
      )
      .await
  }

  /// Seals a phrase into $NI_HOME's keystore for a network, and unlocks it. `imported`: the person's own phrase, with
  /// its first account's number (0 unless it used another elsewhere); None: a new one, at account 0. `quiet`: sealed
  /// with the app's own key, not backed up yet.
  async fn install(
    &self,
    phrase: Zeroizing<String>,
    passphrase: Zeroizing<String>,
    imported: Option<u32>,
    network: &str,
    label: Option<String>,
    quiet: bool,
  ) -> Result<WalletInfo> {
    let account = imported.unwrap_or(0);
    if passphrase.chars().count() < MIN_PASSPHRASE {
      return Err(AppError::invalid(format!(
        "The passphrase needs at least {MIN_PASSPHRASE} characters"
      )));
    }
    let network = parse_network(network)?;
    if self.ni().has_wallet()? {
      return Err(AppError::conflict(format!(
        "There is a wallet in {} already; it may hold coins, so it stays",
        self.home.display()
      )));
    }
    if network != self.network_in_use() {
      set_config(
        &FsStore::new(&self.home),
        network,
        "network",
        network.as_str(),
      )?;
      self.reconnect(network).await?;
    }
    let ni = self.ni();
    {
      let ni = ni.clone();
      let passphrase = passphrase.clone();
      tokio::task::spawn_blocking(move || ni.import_wallet(&phrase, &passphrase, account))
        .await
        .map_err(|err| AppError::internal(err.to_string()))??;
    }
    // a restore: the accounts after the first that hold anything come back too (BIP-44 discovery); a network that
    // doesn't answer leaves them for Add account. A new phrase has nothing to find.
    if imported.is_some()
      && let Err(err) = ni.discover_accounts(&passphrase).await
    {
      eprintln!("looking for funds at more accounts: {err}");
    }
    let mut app = self.app_settings();
    app.label = label
      .filter(|l| !l.trim().is_empty())
      .map(|l| l.trim().into());
    // a new phrase was checked word by word before this, an imported one is the person's own copy; a quiet one waits
    app.backed_up = !quiet;
    app.quiet = quiet;
    self.save_app_settings(&app)?;
    self.touch();
    self.emit(Event::Wallet);
    self.emit(Event::Sites);
    self
      .wallet()
      .await?
      .ok_or_else(|| AppError::internal("The wallet was sealed but can't be read back"))
  }

  pub async fn unlock(&self, req: UnlockRequest) -> Result<WalletInfo> {
    let passphrase = Zeroizing::new(req.passphrase);
    let ni = self.ni();
    let opened = {
      let passphrase = passphrase.clone();
      tokio::task::spawn_blocking(move || ni.unlock(&passphrase))
        .await
        .map_err(|err| AppError::internal(err.to_string()))?
    };
    opened?;
    self.touch();
    self.emit(Event::Wallet);
    if req.remember == Some(true) {
      self.remember(&passphrase).map_err(|err| AppError {
        message: format!("Unlocked, but not remembered: {}", err.message),
        ..err
      })?;
      self.emit(Event::Settings {
        settings: self.settings().await?,
      });
    }
    self
      .wallet()
      .await?
      .ok_or_else(|| AppError::not_found("There is no wallet yet"))
  }

  pub async fn lock(&self) -> Result<()> {
    if self.app_settings().quiet {
      return Err(AppError::invalid(
        "Pick a password first (Wallet, Security): a locked wallet opens only with one",
      ));
    }
    self.ni().lock();
    self.emit(Event::Wallet);
    Ok(())
  }

  /// The words, with the passphrase; a quiet wallet's with its key, as it has no passphrase yet.
  pub async fn reveal_phrase(&self, req: PassphraseRequest) -> Result<Vec<String>> {
    let passphrase = match self.app_settings().quiet {
      true => self
        .quiet_key()?
        .ok_or_else(|| AppError::internal("The wallet's key is gone from the system keychain"))?,
      false => Zeroizing::new(req.passphrase),
    };
    let ni = self.ni();
    let phrase = tokio::task::spawn_blocking(move || ni.backup(&passphrase))
      .await
      .map_err(|err| AppError::internal(err.to_string()))??;
    self.touch();
    Ok(phrase.split_whitespace().map(String::from).collect())
  }

  /// A new passphrase, with the current one: the keystore is sealed again with it (the `ni` CLI's too, it is one
  /// file), and a remembered one is remembered anew. A quiet wallet's first: sealed with it instead of the app's key,
  /// which the keychain lets go.
  pub async fn set_passphrase(&self, req: SetPassphraseRequest) -> Result<WalletInfo> {
    let ni = self.ni();
    if !ni.has_wallet()? {
      return Err(AppError::not_found("There is no wallet yet"));
    }
    let quiet = self.app_settings().quiet;
    let passphrase = Zeroizing::new(req.passphrase);
    let current = match quiet {
      true => self
        .quiet_key()?
        .ok_or_else(|| AppError::internal("The wallet's key is gone from the system keychain"))?,
      false => Zeroizing::new(
        req
          .current
          .ok_or_else(|| AppError::invalid("Type the current passphrase too"))?,
      ),
    };
    if passphrase.chars().count() < MIN_PASSPHRASE {
      return Err(AppError::invalid(format!(
        "The passphrase needs at least {MIN_PASSPHRASE} characters"
      )));
    }
    {
      let home = self.home.clone();
      let passphrase = passphrase.clone();
      tokio::task::spawn_blocking(move || {
        ni_core::keystore::change_passphrase(&FsStore::new(&home), &current, &passphrase)
      })
      .await
      .map_err(|err| AppError::internal(err.to_string()))??;
    }
    if quiet {
      let mut app = self.app_settings();
      app.quiet = false;
      self.save_app_settings(&app)?;
      let _ = self.forget_quiet_key();
    }
    if self.remembered() {
      self.remember(&passphrase)?;
    }
    self.touch();
    self.emit(Event::Wallet);
    self
      .wallet()
      .await?
      .ok_or_else(|| AppError::not_found("There is no wallet yet"))
  }

  pub async fn mark_backed_up(&self) -> Result<()> {
    let mut app = self.app_settings();
    app.backed_up = true;
    self.save_app_settings(&app)?;
    self.emit(Event::Wallet);
    Ok(())
  }

  /// The wallet's address for coins: receive(0). ni-core follows it, its inscription address and its change
  /// addresses, so a fresh one would never show its coins.
  pub async fn receive_address(&self, _req: ReceiveRequest) -> Result<String> {
    Ok(self.ni().addresses()?.0)
  }

  pub async fn coins(&self) -> Result<Vec<Coin>> {
    let ni = self.ni();
    let coins = ni.coins().await?;
    let tip = self.tip(&ni).await.ok();
    Ok(
      coins
        .into_iter()
        .map(|coin| Coin {
          height: match (coin.confirmations, tip) {
            (0, _) | (_, None) => None,
            (n, Some(tip)) => Some(tip + 1 - n.min(tip + 1)),
          },
          kind: if !coin.inscriptions.is_empty()
            || (coin.settling && !coin.spendable && !coin.frozen)
          {
            "inscribed"
          } else if coin.runes {
            "rune"
          } else {
            "plain"
          },
          outpoint: coin.outpoint,
          value: coin.value,
          address: coin.address,
          inscriptions: coin.inscriptions,
          runes: Vec::new(),
          frozen: coin.frozen,
          held: coin.held,
          boxed: coin.boxed,
          label: coin.label,
        })
        .collect(),
    )
  }

  pub async fn update_coin(&self, req: UpdateCoinRequest) -> Result<Coin> {
    let ni = self.ni();
    if let Some(frozen) = req.frozen {
      ni.freeze(&req.outpoint, frozen)?;
    }
    if let Some(label) = req.label {
      ni.label(&req.outpoint, label.as_deref().unwrap_or(""))?;
    }
    self.emit(Event::Wallet);
    self
      .coins()
      .await?
      .into_iter()
      .find(|c| c.outpoint == req.outpoint)
      .ok_or_else(|| AppError::not_found("That coin is gone: it was spent"))
  }

  /// What the wallet holds of runes and LTC-20 tokens: at every address its coins are at, its receive address and
  /// where its inscriptions come in. Looked up, never spent from here. A sale box isn't counted: what waits there is
  /// still for sale and can't be sent, so Coins shows it, as in a sale box (Coin.boxed).
  pub async fn tokens(&self) -> Result<TokenHoldings> {
    let ni = self.ni();
    let mut addresses = ni
      .coins()
      .await?
      .into_iter()
      .filter(|coin| !coin.boxed)
      .map(|coin| coin.address)
      .collect::<Vec<String>>();
    addresses.push(ni.addresses()?.0);
    addresses.push(ni.inscription_address()?);
    addresses.sort();
    addresses.dedup();
    Ok(ni.token_holdings(&addresses).await?)
  }

  /// Inscriptions at the wallet's addresses, with what each is to the app: a name, a site, a version, a file of one.
  pub async fn inscriptions(&self) -> Result<Vec<HeldInscription>> {
    let ni = self.ni();
    let coins = ni.coins().await?;
    let mut roles: HashMap<String, (&'static str, String)> = HashMap::new();
    for (name, registration) in ni.claimed()? {
      roles.insert(registration, ("name", name));
    }
    for site in self.site_entries()? {
      let Ok(state) = ni_core::site::read_state(&site.path) else {
        continue;
      };
      if state.network.as_deref() != Some(ni.network().as_str()) {
        continue;
      }
      if let Some(root) = state.root {
        roles.insert(root, ("site", site.title.clone()));
      }
      if let Some(commit) = state.commit {
        roles.insert(
          commit,
          ("version", format!("{} (newest version)", site.title)),
        );
      }
      for (path, id) in state.files.unwrap_or_default() {
        roles.entry(id).or_insert(("file", path));
      }
    }
    let mut out = Vec::new();
    for coin in coins.iter().filter(|c| !c.inscriptions.is_empty()) {
      for (i, id) in coin.inscriptions.iter().enumerate() {
        let meta = self.inscription_meta(&ni, id).await.unwrap_or_default();
        let number = meta["number"].as_i64().unwrap_or(-1);
        let parent = meta["parents"]
          .as_array()
          .and_then(|p| p.first())
          .and_then(|p| p.as_str())
          .map(String::from);
        let (role, label) = roles.get(id).cloned().unwrap_or_else(|| {
          match parent.as_ref().and_then(|p| roles.get(p)) {
            Some(("site", title)) => ("version", format!("{title}, a version")),
            Some(("name", name)) => ("other", format!("{name}'s records")),
            _ => ("other", format!("Inscription #{number}")),
          }
        });
        out.push(HeldInscription {
          id: id.clone(),
          number,
          content_type: meta["content_type"].as_str().unwrap_or_default().into(),
          bytes: meta["content_length"].as_u64().unwrap_or(0),
          outpoint: coin.outpoint.clone(),
          value: if i == 0 { coin.value } else { 0 },
          height: meta["height"].as_u64().map(|h| h as u32),
          parent,
          role,
          label,
          created_at: meta["timestamp"]
            .as_u64()
            .map(crate::chain::iso_seconds)
            .unwrap_or_else(|| self.now()),
        });
      }
    }
    out.sort_by_key(|i| std::cmp::Reverse(i.number));
    Ok(out)
  }

  pub async fn faucet(&self) -> Result<Drip> {
    let drip = self.ni().faucet().await?;
    self.emit(Event::Wallet);
    Ok(Drip {
      txid: drip.txid,
      amount: drip.amount,
    })
  }
}
