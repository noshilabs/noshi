// Settings: the network and its servers live in $NI_HOME/config.json, where the `ni` CLI reads them (ni-core's
// config.rs); the rest is the interface's own (app/settings.json): fees, Advanced, appearance, the lock after idle
// time, where "Open on explorer" goes, the wallet's label and whether it is backed up or still quiet (no passphrase
// yet: wallet.rs), each network's domain for site hosts (none until the project has one). Mainnet waits for a wallet backed up with a
// passphrase.

use {
  crate::{
    desktop::Desktop,
    error::{AppError, Result},
    shapes::{Appearance, Endpoints, Event, Fees, Settings, SettingsUpdate},
  },
  ni_core::{
    MAX_FEE_RATE, MIN_FEE_RATE, Network,
    address::TAPROOT_DUST,
    config::{Config, set_config},
    network::PLAYGROUND_EXPLORER,
    store::FsStore,
  },
  serde::{Deserialize, Serialize},
  std::collections::BTreeMap,
};

const SETTINGS: &str = "settings.json";

/// app/settings.json
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
  pub label: Option<String>,
  pub backed_up: bool,
  pub fees: Fees,
  pub advanced: bool,
  pub appearance: Appearance,
  pub lock_after_minutes: u32,
  /// "Open on explorer", by network; the network's ord otherwise
  pub explorers: BTreeMap<String, String>,
  /// the domain whose subdomains are sites' own hosts, by network (PROTOCOL.md, Site hosts): none by default
  pub sites_domains: BTreeMap<String, String>,
  /// mainnet: a spend over this many litoshis needs the password again (CONFIRM_ABOVE when None)
  pub confirm_above: Option<u64>,
  /// a tip in litoshis added to what the person inscribes or mints: 0, the default, is none
  pub tip: u64,
  /// the wallet was made by the name-first setup and has no passphrase yet: its keys are sealed with a key of the
  /// app's own, in the system keychain (wallet.rs)
  pub quiet: bool,
  /// the apps the person let see the wallet (Connect), by their exact origin (asks.rs): the keystore's first
  /// account's
  pub apps: Vec<String>,
  /// the same for each other account (accounts.rs), by its number: an app sees only the account it connected with
  #[serde(skip_serializing_if = "BTreeMap::is_empty")]
  pub account_apps: BTreeMap<u32, Vec<String>>,
}

/// Settings.confirmAbove when it isn't set: 0.01 LTC.
pub const CONFIRM_ABOVE: u64 = 1_000_000;

impl Default for AppSettings {
  fn default() -> Self {
    Self {
      label: None,
      backed_up: false,
      fees: Fees {
        preset: "normal".into(),
        custom_rate: 2.0,
        postage: ni_core::DEFAULT_POSTAGE,
        max_fee_rate: 100.0,
      },
      advanced: false,
      appearance: Appearance {
        theme: "system".into(),
        unit: "ltc".into(),
      },
      lock_after_minutes: 15,
      explorers: BTreeMap::new(),
      sites_domains: BTreeMap::new(),
      confirm_above: None,
      tip: 0,
      quiet: false,
      apps: Vec::new(),
      account_apps: BTreeMap::new(),
    }
  }
}

/// A domain for site hosts as the settings take it: a hostname with at least one dot, lowercase, no scheme, port or
/// path ("sites.example", not "https://sites.example/").
fn check_sites_domain(domain: &str) -> Result<String> {
  let domain = domain.trim().trim_end_matches('.').to_ascii_lowercase();
  let label_ok = |label: &str| {
    (1..=63).contains(&label.len())
      && label
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
      && !label.starts_with('-')
      && !label.ends_with('-')
  };
  if domain.len() > 200 || !domain.contains('.') || !domain.split('.').all(label_ok) {
    return Err(AppError::invalid(format!(
      "\"{domain}\" isn't a domain for site hosts: a name like sites.example, without https:// or a path"
    )));
  }
  Ok(domain)
}

/// A network as the interface names it; its `custom` is servers set on any network (ni-core has no such network).
pub fn parse_network(name: &str) -> Result<Network> {
  if name == "custom" {
    return Err(AppError::invalid(
      "Custom servers go under Settings, Network, on any network",
    ));
  }
  Ok(name.parse::<Network>()?)
}

impl Desktop {
  pub fn app_settings(&self) -> AppSettings {
    self
      .read_app::<AppSettings>(SETTINGS)
      .ok()
      .flatten()
      .unwrap_or_default()
  }

  pub(crate) fn save_app_settings(&self, settings: &AppSettings) -> Result<()> {
    self.write_app(SETTINGS, settings)
  }

  /// A network's servers as the `ni` CLI would use them: config.json, then the environment.
  pub(crate) fn endpoints_of(&self, network: Network) -> Result<ni_core::Endpoints> {
    let store = FsStore::new(&self.home);
    Ok(Config::load(&store, |name| (self.env)(name), Some(network))?.endpoints)
  }

  pub fn explorer_of(&self, network: Network, endpoints: &ni_core::Endpoints) -> Option<String> {
    self
      .app_settings()
      .explorers
      .get(network.as_str())
      .cloned()
      .or_else(|| match network {
        Network::Playground => Some(PLAYGROUND_EXPLORER.into()),
        _ => endpoints.ord.clone(),
      })
  }

  pub async fn settings(&self) -> Result<Settings> {
    let app = self.app_settings();
    let mut endpoints = BTreeMap::new();
    for network in Network::ALL {
      let e = self.endpoints_of(network)?;
      endpoints.insert(
        network.as_str().to_string(),
        Endpoints {
          explorer: self.explorer_of(network, &e),
          ord: e.ord.unwrap_or_default(),
          esplora: e.esplora,
          rpc: e.rpc,
          indexer: e.indexer,
          faucet: e.faucet,
          sites_domain: Some(app.sites_domains.get(network.as_str()).cloned()),
        },
      );
    }
    endpoints.insert("custom".into(), Endpoints::default());
    let apps = self.connected_apps(&app);
    Ok(Settings {
      network: self.network_in_use().as_str().into(),
      endpoints,
      fees: app.fees,
      advanced: app.advanced,
      appearance: app.appearance,
      lock_after_minutes: app.lock_after_minutes,
      confirm_above: app.confirm_above.unwrap_or(CONFIRM_ABOVE),
      remember_passphrase: self.remembered(),
      tip: app.tip,
      apps,
    })
  }

  /// The network's domain for site hosts, when one is set.
  pub(crate) fn sites_domain(&self, network: Network) -> Option<String> {
    self
      .app_settings()
      .sites_domains
      .get(network.as_str())
      .cloned()
  }

  pub async fn update_settings(&self, update: SettingsUpdate) -> Result<Settings> {
    let mut app = self.app_settings();
    let current = self.network_in_use();
    let mut reconnect = None;

    if let Some(fees) = update.fees {
      if let Some(preset) = fees.preset {
        if !["slow", "normal", "fast", "custom"].contains(&preset.as_str()) {
          return Err(AppError::invalid(format!(
            "Unknown fee preset \"{preset}\""
          )));
        }
        app.fees.preset = preset;
      }
      if let Some(rate) = fees.custom_rate {
        app.fees.custom_rate = ni_core::network::check_fee_rate(rate)?;
      }
      if let Some(postage) = fees.postage {
        if postage < TAPROOT_DUST {
          return Err(AppError::invalid(format!(
            "Postage must be at least {TAPROOT_DUST} litoshis (dust)"
          )));
        }
        app.fees.postage = postage;
      }
      if let Some(max) = fees.max_fee_rate {
        if !(MIN_FEE_RATE..=MAX_FEE_RATE).contains(&max) {
          return Err(AppError::invalid(format!(
            "The highest fee rate must be {MIN_FEE_RATE} to {MAX_FEE_RATE} lit/vB"
          )));
        }
        app.fees.max_fee_rate = max;
      }
    }
    if let Some(advanced) = update.advanced {
      app.advanced = advanced;
    }
    if let Some(appearance) = update.appearance {
      if let Some(theme) = appearance.theme {
        if !["system", "light", "dark"].contains(&theme.as_str()) {
          return Err(AppError::invalid(format!("Unknown theme \"{theme}\"")));
        }
        app.appearance.theme = theme;
      }
      if let Some(unit) = appearance.unit {
        if !["ltc", "lit"].contains(&unit.as_str()) {
          return Err(AppError::invalid(format!("Unknown unit \"{unit}\"")));
        }
        app.appearance.unit = unit;
      }
    }
    if let Some(minutes) = update.lock_after_minutes {
      if minutes > 24 * 60 {
        return Err(AppError::invalid("Lock after at most a day"));
      }
      app.lock_after_minutes = minutes;
    }
    if let Some(endpoints) = update.endpoints {
      let store = FsStore::new(&self.home);
      for (name, wanted) in endpoints {
        if name == "custom" {
          continue;
        }
        let network = parse_network(&name)?;
        let saved = self.endpoints_of(network)?;
        let pairs = [
          (
            "ord",
            saved.ord.clone(),
            Some(wanted.ord.clone()).filter(|u| !u.is_empty()),
          ),
          ("esplora", saved.esplora.clone(), wanted.esplora.clone()),
          ("rpc", saved.rpc.clone(), wanted.rpc.clone()),
          ("indexer", saved.indexer.clone(), wanted.indexer.clone()),
          ("faucet", saved.faucet.clone(), wanted.faucet.clone()),
        ];
        for (key, before, after) in pairs {
          let after = after.filter(|u| !u.trim().is_empty());
          if before != after {
            set_config(&store, network, key, after.as_deref().unwrap_or(""))?;
            if network == current {
              reconnect = Some(current);
            }
          }
        }
        match wanted.explorer.filter(|u| !u.trim().is_empty()) {
          Some(url) => {
            let url = ni_core::network::check_url("The explorer", &url)?;
            app.explorers.insert(network.as_str().into(), url);
          }
          None => {
            app.explorers.remove(network.as_str());
          }
        }
        match wanted.sites_domain {
          None => {}
          Some(Some(domain)) if !domain.trim().is_empty() => {
            app
              .sites_domains
              .insert(network.as_str().into(), check_sites_domain(&domain)?);
          }
          Some(_) => {
            app.sites_domains.remove(network.as_str());
          }
        }
      }
    }
    if let Some(above) = update.confirm_above {
      app.confirm_above = Some(above);
    }
    if let Some(tip) = update.tip {
      app.tip = tip;
    }
    if let Some(name) = update.network {
      let network = parse_network(&name)?;
      // real money waits for the recovery words to be written down, and for a passphrase
      if network.is_mainnet()
        && network != current
        && self.ni().has_wallet()?
        && (!app.backed_up || app.quiet)
      {
        return Err(AppError::denied(
          "Back up your recovery words and set a password first (Wallet, Security): mainnet is real money",
        ));
      }
      if network != current {
        set_config(
          &FsStore::new(&self.home),
          network,
          "network",
          network.as_str(),
        )?;
        reconnect = Some(network);
      }
    }
    match update.remember_passphrase {
      Some(false) => {
        self.forget()?;
      }
      Some(true) if !self.remembered() => {
        return Err(AppError::invalid(
          "Unlock with the passphrase and tick \"Remember on this computer\"",
        ));
      }
      _ => {}
    }
    if app != self.app_settings() {
      self.save_app_settings(&app)?;
    }
    if let Some(network) = reconnect {
      self.reconnect(network).await?;
    }
    let settings = self.settings().await?;
    self.emit(Event::Settings {
      settings: settings.clone(),
    });
    Ok(settings)
  }
}
