// "Remember on this computer": the wallet's passphrase in the OS keychain, opt-in. It is the same entry `noshi unlock
// --remember` writes (crates/ni-agent's keychain.rs: the service ni_core::names::KEYCHAIN_SERVICE, one account per
// $NI_HOME), so remembering it in either place lets the app unlock by itself when it starts and lets `noshi mcp` confirm
// by agents' allowances. The keys stay sealed in $NI_HOME/wallet.json either way; the lock after idle time still
// locks, and then the person unlocks with the passphrase.

use {
  crate::{desktop::Desktop, error::Result, shapes::Event},
  ni_agent::keychain::{self, SecretStore},
  std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
  },
  zeroize::Zeroizing,
};

/// The keychain entry for a $NI_HOME: (service, account), as crates/ni-agent names it, so the app and `ni` find the
/// same one.
pub fn entry_names(home: &Path) -> (&'static str, String) {
  (ni_core::names::KEYCHAIN_SERVICE, keychain::account(home))
}

/// Where a remembered passphrase is kept: the OS keychain, or memory in tests.
pub trait Secrets: Send + Sync {
  fn set(&self, home: &Path, secret: &str) -> Result<()>;
  fn get(&self, home: &Path) -> Result<Option<Zeroizing<String>>>;
  /// false when there was nothing
  fn delete(&self, home: &Path) -> Result<bool>;
  /// The keychain itself, where ni-core counts what agents spend on mainnet and testnet (Ni::keep_tally_in), in the
  /// entry `noshi mcp` uses too.
  fn keychain(&self) -> Arc<dyn SecretStore>;
}

/// The OS keychain through ni-agent: macOS's Keychain, Windows' Credential Manager, Linux's kernel keyring.
pub struct OsKeychain;

impl Secrets for OsKeychain {
  fn set(&self, home: &Path, secret: &str) -> Result<()> {
    Ok(keychain::remember(&keychain::OsKeychain, home, secret)?)
  }

  fn get(&self, home: &Path) -> Result<Option<Zeroizing<String>>> {
    Ok(keychain::recall(&keychain::OsKeychain, home)?)
  }

  fn delete(&self, home: &Path) -> Result<bool> {
    Ok(keychain::forget(&keychain::OsKeychain, home)?)
  }

  fn keychain(&self) -> Arc<dyn SecretStore> {
    Arc::new(keychain::OsKeychain)
  }
}

/// Secrets in memory, for tests.
#[derive(Default)]
pub struct MemorySecrets(
  Mutex<HashMap<String, Zeroizing<String>>>,
  Arc<keychain::MemoryKeychain>,
);

impl Secrets for MemorySecrets {
  fn set(&self, home: &Path, secret: &str) -> Result<()> {
    let (_, account) = entry_names(home);
    self
      .0
      .lock()
      .expect("not poisoned")
      .insert(account, Zeroizing::new(secret.into()));
    Ok(())
  }

  fn get(&self, home: &Path) -> Result<Option<Zeroizing<String>>> {
    let (_, account) = entry_names(home);
    Ok(self.0.lock().expect("not poisoned").get(&account).cloned())
  }

  fn delete(&self, home: &Path) -> Result<bool> {
    let (_, account) = entry_names(home);
    Ok(
      self
        .0
        .lock()
        .expect("not poisoned")
        .remove(&account)
        .is_some(),
    )
  }

  fn keychain(&self) -> Arc<dyn SecretStore> {
    self.1.clone()
  }
}

impl Desktop {
  /// Where a quiet wallet's key is kept (wallet.rs): the keychain, under an entry of its own beside a remembered
  /// passphrase, so forgetting that one never loses it.
  fn quiet_entry(&self) -> std::path::PathBuf {
    self.home.join(crate::desktop::APP_DIR).join("quiet")
  }

  /// The key a quiet wallet's keys are sealed with until it has a passphrase.
  pub(crate) fn quiet_key(&self) -> Result<Option<Zeroizing<String>>> {
    self.secrets.get(&self.quiet_entry())
  }

  pub(crate) fn keep_quiet_key(&self, key: &str) -> Result<()> {
    self.secrets.set(&self.quiet_entry(), key)
  }

  pub(crate) fn forget_quiet_key(&self) -> Result<bool> {
    self.secrets.delete(&self.quiet_entry())
  }

  pub fn remembered(&self) -> bool {
    matches!(self.secrets.get(&self.home), Ok(Some(_)))
  }

  /// Keeps a passphrase that just opened the wallet.
  pub(crate) fn remember(&self, passphrase: &str) -> Result<()> {
    self.secrets.set(&self.home, passphrase)
  }

  pub(crate) fn forget(&self) -> Result<bool> {
    self.secrets.delete(&self.home)
  }

  /// Unlocks with a remembered passphrase, if there is one that still opens the wallet (scrypt: off this thread).
  /// One that doesn't (the passphrase changed since) is forgotten.
  pub async fn unlock_remembered(&self) {
    let ni = self.ni();
    if !ni.is_locked() || !ni.has_wallet().unwrap_or(false) {
      return;
    }
    // a quiet wallet opens with the app's key until it has a passphrase
    if self.app_settings().quiet {
      if let Ok(Some(key)) = self.quiet_key()
        && let Ok(Ok(())) = tokio::task::spawn_blocking(move || ni.unlock(&key)).await
      {
        self.emit(Event::Wallet);
      }
      return;
    }
    let Ok(Some(passphrase)) = self.secrets.get(&self.home) else {
      return;
    };
    let opened = tokio::task::spawn_blocking(move || ni.unlock(&passphrase)).await;
    match opened {
      Ok(Ok(())) => self.emit(Event::Wallet),
      Ok(Err(ni_core::Error::WrongPassphrase)) => {
        let _ = self.forget();
      }
      _ => {}
    }
  }
}
