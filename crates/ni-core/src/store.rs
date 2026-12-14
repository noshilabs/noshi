// Where the wallet keeps things, behind a trait so the app, the CLI and a WebAssembly build can each bring their own:
// FsStore is $NI_HOME (default ~/.ni) as the `ni` CLI lays it out, MemStore is for tests. Keys are relative paths
// ("config.json", "journal/<txid>.json"). And the clock, and the OS keychain (SecretStore), for the same reason.

use {
  crate::error::{Error, Result},
  serde::{Serialize, de::DeserializeOwned},
  std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{
      Mutex,
      atomic::{AtomicU64, Ordering},
    },
  },
  zeroize::Zeroizing,
};

pub trait Store: Send + Sync {
  /// The bytes at `key`, or None when there is nothing.
  fn read(&self, key: &str) -> Result<Option<Vec<u8>>>;
  /// Writes atomically (a crash never leaves half a file), readable by the user only.
  fn write(&self, key: &str, bytes: &[u8]) -> Result<()>;
  /// Writes only when nothing is at `key` yet; false when something is.
  fn create(&self, key: &str, bytes: &[u8]) -> Result<bool>;
  /// The names directly under `dir`.
  fn list(&self, dir: &str) -> Result<Vec<String>>;
  /// Removes what is at `key`, if anything.
  fn remove(&self, key: &str) -> Result<()>;
  /// Where it is, for messages.
  fn location(&self, key: &str) -> String;
  /// The wallet account whose files these are (accounts.rs's AccountStore); None: the keystore's first.
  fn account(&self) -> Option<u32> {
    None
  }
}

pub(crate) fn read_json<T: DeserializeOwned>(store: &dyn Store, key: &str) -> Result<Option<T>> {
  match store.read(key)? {
    None => Ok(None),
    Some(bytes) => serde_json::from_slice(&bytes)
      .map(Some)
      .map_err(|err| Error::file(store.location(key), err)),
  }
}

/// JSON as the `ni` CLI writes it: two-space indents and a final newline.
pub(crate) fn to_json<T: Serialize>(value: &T) -> Vec<u8> {
  let mut bytes = serde_json::to_vec_pretty(value).expect("JSON values serialize");
  bytes.push(b'\n');
  bytes
}

pub(crate) fn write_json<T: Serialize>(store: &dyn Store, key: &str, value: &T) -> Result<()> {
  store.write(key, &to_json(value))
}

/// The files of $NI_HOME.
pub struct FsStore {
  home: PathBuf,
}

impl FsStore {
  pub fn new(home: impl Into<PathBuf>) -> Self {
    Self { home: home.into() }
  }

  /// $NI_HOME, else ~/.ni (names::HOME_DIR).
  pub fn default_home() -> Option<PathBuf> {
    if let Some(home) = std::env::var_os("NI_HOME").filter(|h| !h.is_empty()) {
      return Some(home.into());
    }
    std::env::var_os("HOME")
      .or_else(|| std::env::var_os("USERPROFILE"))
      .map(|home| PathBuf::from(home).join(crate::names::HOME_DIR))
  }

  pub fn home(&self) -> &Path {
    &self.home
  }

  fn path(&self, key: &str) -> Result<PathBuf> {
    if key
      .split('/')
      .any(|part| part.is_empty() || part == "." || part == "..")
    {
      return Err(Error::bug(format!("bad store key {key}")));
    }
    Ok(self.home.join(key))
  }
}

fn private_dir(dir: &Path) -> Result<()> {
  #[cfg(unix)]
  {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
      .recursive(true)
      .mode(0o700)
      .create(dir)
      .map_err(|err| Error::file(dir, err))
  }
  #[cfg(not(unix))]
  fs::create_dir_all(dir).map_err(|err| Error::file(dir, err))
}

/// Write, then rename, mode 600: a crash never leaves half a file, and only the user can read it.
pub(crate) fn write_file(file: &Path, bytes: &[u8]) -> Result<()> {
  let tmp = write_tmp(file, bytes)?;
  fs::rename(&tmp, file).map_err(|err| {
    let _ = fs::remove_file(&tmp);
    Error::file(file, err)
  })
}

/// Write, then link, mode 600: false, and nothing written, when something is at `file` already, even when another
/// process makes it in the same instant (a hard link never replaces a file).
fn create_file(file: &Path, bytes: &[u8]) -> Result<bool> {
  let tmp = write_tmp(file, bytes)?;
  let linked = fs::hard_link(&tmp, file);
  let _ = fs::remove_file(&tmp);
  match linked {
    Ok(()) => Ok(true),
    Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
    Err(err) => Err(Error::file(file, err)),
  }
}

/// The whole of `bytes` in a file of its own next to `file`, synced: its name holds the process and a count, so no two
/// writers, in one process or two, ever share one.
fn write_tmp(file: &Path, bytes: &[u8]) -> Result<PathBuf> {
  static NEXT: AtomicU64 = AtomicU64::new(0);
  if let Some(dir) = file.parent() {
    private_dir(dir)?;
  }
  let tmp = file.with_extension(format!(
    "{}.{}-{}.tmp",
    file
      .extension()
      .and_then(|e| e.to_str())
      .unwrap_or_default(),
    std::process::id(),
    NEXT.fetch_add(1, Ordering::Relaxed)
  ));
  let mut options = fs::OpenOptions::new();
  options.write(true).create_new(true);
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  let written = (|| {
    use std::io::Write;
    let mut out = options.open(&tmp)?;
    out.write_all(bytes)?;
    out.sync_all()
  })();
  match written {
    Ok(()) => Ok(tmp),
    Err(err) => {
      let _ = fs::remove_file(&tmp);
      Err(Error::file(file, err))
    }
  }
}

pub(crate) fn write_json_file<T: Serialize>(file: &Path, value: &T) -> Result<()> {
  write_file(file, &to_json(value))
}

impl Store for FsStore {
  fn read(&self, key: &str) -> Result<Option<Vec<u8>>> {
    let path = self.path(key)?;
    match fs::read(&path) {
      Ok(bytes) => Ok(Some(bytes)),
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
      Err(err) => Err(Error::file(path, err)),
    }
  }

  fn write(&self, key: &str, bytes: &[u8]) -> Result<()> {
    write_file(&self.path(key)?, bytes)
  }

  fn create(&self, key: &str, bytes: &[u8]) -> Result<bool> {
    create_file(&self.path(key)?, bytes)
  }

  fn list(&self, dir: &str) -> Result<Vec<String>> {
    let path = self.path(dir)?;
    match fs::read_dir(&path) {
      Ok(entries) => {
        let mut names = entries
          .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
          .collect::<Vec<_>>();
        names.sort();
        Ok(names)
      }
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
      Err(err) => Err(Error::file(path, err)),
    }
  }

  fn remove(&self, key: &str) -> Result<()> {
    let path = self.path(key)?;
    match fs::remove_file(&path) {
      Ok(()) => Ok(()),
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
      Err(err) => Err(Error::file(path, err)),
    }
  }

  fn location(&self, key: &str) -> String {
    self.home.join(key).display().to_string()
  }
}

/// Everything in memory: tests, and hosts that persist on their own.
#[derive(Default)]
pub struct MemStore {
  files: Mutex<BTreeMap<String, Vec<u8>>>,
}

impl MemStore {
  pub fn new() -> Self {
    Self::default()
  }
}

impl Store for MemStore {
  fn read(&self, key: &str) -> Result<Option<Vec<u8>>> {
    Ok(self.files.lock().expect("not poisoned").get(key).cloned())
  }

  fn write(&self, key: &str, bytes: &[u8]) -> Result<()> {
    self
      .files
      .lock()
      .expect("not poisoned")
      .insert(key.into(), bytes.to_vec());
    Ok(())
  }

  fn create(&self, key: &str, bytes: &[u8]) -> Result<bool> {
    let mut files = self.files.lock().expect("not poisoned");
    if files.contains_key(key) {
      return Ok(false);
    }
    files.insert(key.into(), bytes.to_vec());
    Ok(true)
  }

  fn list(&self, dir: &str) -> Result<Vec<String>> {
    let prefix = format!("{dir}/");
    Ok(
      self
        .files
        .lock()
        .expect("not poisoned")
        .keys()
        .filter_map(|key| key.strip_prefix(&prefix))
        .filter(|rest| !rest.contains('/'))
        .map(Into::into)
        .collect(),
    )
  }

  fn remove(&self, key: &str) -> Result<()> {
    self.files.lock().expect("not poisoned").remove(key);
    Ok(())
  }

  fn location(&self, key: &str) -> String {
    format!("(memory)/{key}")
  }
}

/// Where noshi keeps what no other program may change unseen: the OS keychain (crates/ni-agent's keychain.rs: macOS's
/// Keychain, Windows' Credential Manager, Linux's kernel keyring), or memory in tests. The passphrase remembered for
/// agents lives there, and the record of what agents spent today on real money (allowance.rs, Tally).
pub trait SecretStore: Send + Sync {
  fn set(&self, account: &str, secret: &str) -> Result<()>;
  fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>>;
  /// false when there was nothing
  fn delete(&self, account: &str) -> Result<bool>;
}

/// Secrets in memory, for tests (and an app's own tests).
#[derive(Default)]
pub struct MemoryKeychain {
  secrets: Mutex<BTreeMap<String, Zeroizing<String>>>,
}

impl SecretStore for MemoryKeychain {
  fn set(&self, account: &str, secret: &str) -> Result<()> {
    self
      .secrets
      .lock()
      .expect("not poisoned")
      .insert(account.into(), Zeroizing::new(secret.into()));
    Ok(())
  }

  fn get(&self, account: &str) -> Result<Option<Zeroizing<String>>> {
    Ok(
      self
        .secrets
        .lock()
        .expect("not poisoned")
        .get(account)
        .cloned(),
    )
  }

  fn delete(&self, account: &str) -> Result<bool> {
    Ok(
      self
        .secrets
        .lock()
        .expect("not poisoned")
        .remove(account)
        .is_some(),
    )
  }
}

/// The time, and waiting: behind a trait so a WebAssembly host can bring its own.
#[cfg_attr(not(target_arch = "wasm32"), async_trait::async_trait)]
#[cfg_attr(target_arch = "wasm32", async_trait::async_trait(?Send))]
pub trait Clock: Send + Sync {
  /// Milliseconds since 1970.
  fn now_ms(&self) -> u64;
  async fn sleep(&self, ms: u64);
}

/// The system's clock, with tokio's timer.
#[cfg(feature = "native")]
pub struct SystemClock;

#[cfg(feature = "native")]
#[async_trait::async_trait]
impl Clock for SystemClock {
  fn now_ms(&self) -> u64 {
    std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .map_or(0, |d| d.as_millis() as u64)
  }

  async fn sleep(&self, ms: u64) {
    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
  }
}

/// The civil date of a day count since 1970-01-01 (Howard Hinnant's algorithm).
fn civil(days: i64) -> (i64, u32, u32) {
  let z = days + 719_468;
  let era = z.div_euclid(146_097);
  let doe = z.rem_euclid(146_097);
  let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
  let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  let mp = (5 * doy + 2) / 153;
  let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
  let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
  (yoe + era * 400 + i64::from(month <= 2), month, day)
}

/// A moment as JavaScript's toISOString writes it: `2026-10-31T09:41:07.123Z`.
pub fn iso_time(ms: u64) -> String {
  let (secs, millis) = ((ms / 1000) as i64, ms % 1000);
  let (year, month, day) = civil(secs.div_euclid(86_400));
  let of_day = secs.rem_euclid(86_400);
  format!(
    "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
    of_day / 3600,
    of_day % 3600 / 60,
    of_day % 60
  )
}

/// The UTC day of a moment: `2026-10-31`, for "spent today".
pub fn utc_day(ms: u64) -> String {
  iso_time(ms)[..10].into()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn times() {
    assert_eq!(iso_time(0), "1970-01-01T00:00:00.000Z");
    // 2026-10-31T09:41:07.123Z, checked with new Date(…).toISOString()
    assert_eq!(iso_time(1_793_439_667_123), "2026-10-31T09:41:07.123Z");
    assert_eq!(iso_time(951_782_400_000), "2000-02-29T00:00:00.000Z");
    assert_eq!(utc_day(1_793_439_667_123), "2026-10-31");
  }

  #[test]
  fn stores() {
    let dir = std::env::temp_dir().join(format!("ni-store-{}", std::process::id()));
    let fs_store = FsStore::new(&dir);
    for store in [&fs_store as &dyn Store, &MemStore::new()] {
      assert_eq!(store.read("journal/a.json").unwrap(), None);
      store.write("journal/a.json", b"1").unwrap();
      assert!(!store.create("journal/a.json", b"2").unwrap());
      assert!(store.create("journal/b.json", b"3").unwrap());
      assert_eq!(store.read("journal/a.json").unwrap().unwrap(), b"1");
      assert_eq!(store.list("journal").unwrap(), ["a.json", "b.json"]);
      assert_eq!(store.list("nothing").unwrap(), Vec::<String>::new());
      store.remove("journal/b.json").unwrap();
      store.remove("journal/b.json").unwrap();
      assert_eq!(store.list("journal").unwrap(), ["a.json"]);
    }
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      let mode = fs::metadata(dir.join("journal/a.json"))
        .unwrap()
        .permissions()
        .mode();
      assert_eq!(mode & 0o777, 0o600);
    }
    assert!(fs_store.read("../x").is_err());
    fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn writers_at_once() {
    let dir = std::env::temp_dir().join(format!("ni-store-race-{}", std::process::id()));
    let store = std::sync::Arc::new(FsStore::new(&dir));
    // threads of one process writing one key: each write lands whole, the last one wins, no temp file is left
    let writers = (0..16)
      .map(|n| {
        let store = store.clone();
        std::thread::spawn(move || {
          let body = format!("{{\"writer\":{n},\"pad\":\"{}\"}}", "x".repeat(64 * 1024));
          store.write("spent.json", body.as_bytes()).unwrap();
        })
      })
      .collect::<Vec<_>>();
    writers.into_iter().for_each(|t| t.join().unwrap());
    let read = store.read("spent.json").unwrap().unwrap();
    assert!(serde_json::from_slice::<serde_json::Value>(&read).is_ok());
    // and creating one key at once: exactly one wins
    let creators = (0..16)
      .map(|n| {
        let store = store.clone();
        std::thread::spawn(move || {
          store
            .create("journal/c.json", format!("{n}").as_bytes())
            .unwrap()
        })
      })
      .collect::<Vec<_>>();
    let won = creators
      .into_iter()
      .map(|t| t.join().unwrap())
      .filter(|won| *won)
      .count();
    assert_eq!(won, 1);
    let mut left = fs::read_dir(&dir)
      .unwrap()
      .map(|e| e.unwrap().file_name().into_string().unwrap())
      .collect::<Vec<_>>();
    left.sort();
    assert_eq!(left, ["journal", "spent.json"]);
    assert_eq!(store.list("journal").unwrap(), ["c.json"]);
    fs::remove_dir_all(dir).unwrap();
  }
}
