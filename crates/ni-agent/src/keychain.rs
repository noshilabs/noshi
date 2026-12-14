// A passphrase remembered for agents (`noshi unlock --remember`): only the user's explicit opt-in lets `noshi mcp` unlock
// the wallet without a person, so agents confirm by their allowances. It lives in the OS keychain (macOS Keychain,
// Windows Credential Manager, Linux's kernel keyring, which forgets on reboot), under names::KEYCHAIN_SERVICE, one
// entry per $NI_HOME. Without it agents still read and plan, and every confirm waits for the user. The app keeps its
// own keys and needs none of this.
//
// The same service keeps, per $NI_HOME, what agents confirmed by themselves today on mainnet and testnet (ni-core's
// allowance.rs, Tally), where an agent with a shell can't delete it or put an old copy back unseen as it could
// spent.json.

pub use ni_core::store::{MemoryKeychain, SecretStore};
use {
  ni_core::{Error, Result, names::KEYCHAIN_SERVICE},
  std::{
    path::{Path, PathBuf},
    sync::Arc,
  },
  zeroize::Zeroizing,
};

/// The OS keychain (the keyring crate).
pub struct OsKeychain;

/// Whether what the OS keychain keeps outlives a restart: Linux's kernel keyring forgets everything then. A remembered
/// passphrase is only typed again, but a key kept nowhere else would be lost, with the keys it seals.
pub const KEEPS_ACROSS_RESTARTS: bool = !cfg!(target_os = "linux");

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl SecretStore for OsKeychain {
  fn set(&self, account: &str, secret: &str) -> Result<()> {
    entry(account)?.set_password(secret).map_err(keychain_error)
  }

  fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
    match entry(account)?.get_password() {
      Ok(secret) => Ok(Some(Zeroizing::new(secret))),
      Err(keyring::Error::NoEntry) => Ok(None),
      Err(err) => Err(keychain_error(err)),
    }
  }

  fn delete(&self, account: &str) -> Result<bool> {
    match entry(account)?.delete_credential() {
      Ok(()) => Ok(true),
      Err(keyring::Error::NoEntry) => Ok(false),
      Err(err) => Err(keychain_error(err)),
    }
  }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn entry(account: &str) -> Result<keyring::Entry> {
  keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(keychain_error)
}

/// keyring's errors never hold the secret.
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn keychain_error(err: keyring::Error) -> Error {
  Error::Setup(format!("The OS keychain: {err}"))
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
impl SecretStore for OsKeychain {
  fn set(&self, _: &str, _: &str) -> Result<()> {
    Err(unsupported())
  }

  fn get(&self, _: &str) -> Result<Option<Zeroizing<String>>> {
    Ok(None)
  }

  fn delete(&self, _: &str) -> Result<bool> {
    Ok(false)
  }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn unsupported() -> Error {
  Error::Setup(format!(
    "No OS keychain on this system for {KEYCHAIN_SERVICE}: agents' confirms wait for you"
  ))
}

/// A home by its full path, so two homes never share an entry.
fn full(home: &Path) -> PathBuf {
  std::fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf())
}

/// The keychain entry's account for a home: its full path, so two homes never share a passphrase.
pub fn account(home: &Path) -> String {
  format!("passphrase for {}", full(home).display())
}

/// The account of a home's record of what agents spent today on mainnet and testnet (ni-core's Ni::keep_tally_in).
pub fn tally_account(home: &Path) -> String {
  format!("agents' spending for {}", full(home).display())
}

/// Remembers the wallet's passphrase for agents (the caller has checked it opens the wallet).
pub fn remember(store: &dyn SecretStore, home: &Path, passphrase: &str) -> Result<()> {
  store.set(&account(home), passphrase)
}

/// The passphrase the user remembered for agents, if any.
pub fn recall(store: &dyn SecretStore, home: &Path) -> Result<Option<Zeroizing<String>>> {
  store.get(&account(home))
}

/// Forgets it; false when nothing was remembered.
pub fn forget(store: &dyn SecretStore, home: &Path) -> Result<bool> {
  store.delete(&account(home))
}

/// The OS keychain, shared. A debug build run with NI_TEST_KEYCHAIN=<folder> keeps its secrets in files there instead,
/// so the CLI's tests never touch the real keychain; a release build has no such switch, as an agent could set it for
/// the `noshi mcp` its client starts.
pub fn os() -> Arc<dyn SecretStore> {
  #[cfg(debug_assertions)]
  if let Some(dir) = std::env::var_os("NI_TEST_KEYCHAIN").filter(|dir| !dir.is_empty()) {
    return Arc::new(FileKeychain(dir.into()));
  }
  Arc::new(OsKeychain)
}

/// Secrets in files, one per account: a debug build's stand-in for the OS keychain in the CLI's tests (os()).
#[cfg(debug_assertions)]
struct FileKeychain(PathBuf);

#[cfg(debug_assertions)]
impl FileKeychain {
  fn file(&self, account: &str) -> PathBuf {
    self.0.join(hex::encode(account))
  }
}

#[cfg(debug_assertions)]
fn file_error(file: &Path, err: std::io::Error) -> Error {
  Error::File {
    path: file.display().to_string(),
    reason: err.to_string(),
  }
}

#[cfg(debug_assertions)]
impl SecretStore for FileKeychain {
  fn set(&self, account: &str, secret: &str) -> Result<()> {
    std::fs::create_dir_all(&self.0).map_err(|err| file_error(&self.0, err))?;
    let file = self.file(account);
    std::fs::write(&file, secret).map_err(|err| file_error(&file, err))
  }

  fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
    let file = self.file(account);
    match std::fs::read_to_string(&file) {
      Ok(secret) => Ok(Some(Zeroizing::new(secret))),
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
      Err(err) => Err(file_error(&file, err)),
    }
  }

  fn delete(&self, account: &str) -> Result<bool> {
    let file = self.file(account);
    match std::fs::remove_file(&file) {
      Ok(()) => Ok(true),
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(false),
      Err(err) => Err(file_error(&file, err)),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn remember_recall_forget() {
    let store = MemoryKeychain::default();
    let home = Path::new("/nonexistent/ni-home");
    let other = Path::new("/nonexistent/ni-other");
    assert_eq!(recall(&store, home).unwrap(), None);
    remember(&store, home, "correct horse").unwrap();
    assert_eq!(
      recall(&store, home).unwrap().as_deref().map(String::as_str),
      Some("correct horse")
    );
    assert_eq!(recall(&store, other).unwrap(), None);
    assert!(forget(&store, home).unwrap());
    assert!(!forget(&store, home).unwrap());
    assert_eq!(recall(&store, home).unwrap(), None);
    assert!(account(home).ends_with("/nonexistent/ni-home"));
    assert_ne!(tally_account(home), account(home));
  }
}
