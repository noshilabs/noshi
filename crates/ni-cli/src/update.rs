// The update check. At most once a day, and only for a person at a terminal, the command line reads the release feed
// that noshi's app updates from (latest.json, with latest.json.sig beside it, made by the release workflow) and, when
// a newer version is out, says so on stderr after the command. It never downloads or installs anything: updating stays
// the installer's job (or the app's, on a Mac, where the command line lives inside it), started by the person.
//
// The feed's address and the key that signs it are build settings, NOSHI_UPDATE_FEED and NOSHI_UPDATE_PUBKEY (the
// app's updater gets the same two; .github/workflows/release.yml passes them). A build without them never checks.
// Turned off by NOSHI_NO_UPDATE_CHECK=1 (or NI_NO_UPDATE_CHECK=1), and by --json, a script or an agent on the other
// end (no terminal), and CI.
// The feed is believed only when its signature checks out against that key and signs the very version it announces;
// anything else is dropped without a word, so a broken or forged feed costs nothing but the request.
//
// When it last asked, and what it heard, are kept in update-check.json in the home folder (~/.ni, or NI_HOME);
// without a home folder yet, it doesn't ask (it makes no folder for this).

use {
  crate::{VERSION, ctx::Ctx},
  base64::Engine,
  minisign_verify::{PublicKey, Signature},
  ni_core::http::{Http, Request, ReqwestHttp},
  serde_json::{Value, json},
  std::{
    io::IsTerminal,
    path::Path,
    sync::mpsc,
    time::{Duration, SystemTime, UNIX_EPOCH},
  },
};

/// The release feed, and the updater's public key (the base64 of a minisign public key file, as Tauri takes it).
const FEED: Option<&str> = option_env!("NOSHI_UPDATE_FEED");
const PUBKEY: Option<&str> = option_env!("NOSHI_UPDATE_PUBKEY");

/// How often the feed is asked.
const EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// The longest a check may take; and how long the end of a command waits for one that is still out.
const TIMEOUT: Duration = Duration::from_secs(5);
const GRACE: Duration = Duration::from_millis(1500);
/// What the command line remembers of its last check, in its folder.
const STATE: &str = "update-check.json";
/// The switch that turns it off, and its name from before the rename.
const OFF: [&str; 2] = ["NOSHI_NO_UPDATE_CHECK", "NI_NO_UPDATE_CHECK"];

/// A check under way: when it is dropped, at the end of `main`, it says whether a newer version is out.
pub struct Check {
  feed: &'static str,
  known: Option<String>,
  asking: Option<mpsc::Receiver<String>>,
}

/// Starts the check for this run, if it should run at all (the file's header says when).
pub fn check(ctx: &Ctx) -> Option<Check> {
  let feed = FEED.filter(|feed| !feed.is_empty())?;
  let pubkey = PUBKEY.filter(|key| !key.is_empty())?;
  let off = OFF
    .iter()
    .any(|name| std::env::var(name).is_ok_and(|value| !value.is_empty() && value != "0"));
  let ci = std::env::var("CI").is_ok_and(|value| !value.is_empty() && value != "false");
  if off
    || ci
    || ctx.json
    || !ctx.interactive
    || !std::io::stderr().is_terminal()
    || !ctx.home.is_dir()
  {
    return None;
  }
  let path = ctx.home.join(STATE);
  let (checked, known) = read_state(&path);
  let now = unix_now();
  if now.saturating_sub(checked) < EVERY.as_secs() {
    return Some(Check {
      feed,
      known,
      asking: None,
    });
  }
  // the attempt is written down first: a failed or slow check waits a day too, rather than every command
  write_state(&path, now, known.as_deref());
  let (tx, rx) = mpsc::channel();
  std::thread::spawn(move || {
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
      .enable_all()
      .build()
    else {
      return;
    };
    let heard =
      runtime.block_on(async { tokio::time::timeout(TIMEOUT, latest(feed, pubkey)).await });
    if let Ok(Ok(version)) = heard {
      write_state(&path, now, Some(&version));
      let _ = tx.send(version);
    }
  });
  Some(Check {
    feed,
    known,
    asking: Some(rx),
  })
}

impl Drop for Check {
  fn drop(&mut self) {
    let latest = match self.asking.take() {
      Some(asking) => asking
        .recv_timeout(GRACE)
        .ok()
        .or_else(|| self.known.take()),
      None => self.known.take(),
    };
    if let Some(latest) = latest.filter(|latest| newer(latest, VERSION)) {
      eprintln!("\nA new noshi is out: {VERSION} to {latest}");
      eprintln!("To update: {}", how_to_update(self.feed));
      eprintln!("({}=1 turns this notice off)", OFF[0]);
    }
  }
}

/// The version the feed announces, once its signature is checked.
async fn latest(feed: &str, pubkey: &str) -> Result<String, String> {
  let http = ReqwestHttp::new().map_err(|err| err.to_string())?;
  let fetch = |url: String| {
    let http = &http;
    async move {
      let response = http
        .send(Request::get(url))
        .await
        .map_err(|err| err.to_string())?;
      if response.ok() {
        Ok(response.body)
      } else {
        Err(format!("HTTP {}", response.status))
      }
    }
  };
  let (document, signature) =
    tokio::try_join!(fetch(feed.to_string()), fetch(format!("{feed}.sig")))?;
  verified(&document, &signature, pubkey).map_err(String::from)
}

/// The feed's version, if `signature` (the base64 of a minisign signature file, as `tauri signer sign` writes it) is
/// the key's over these exact bytes and its trusted comment names this version: a signed feed can't be paired with
/// another release's number.
fn verified(document: &[u8], signature: &[u8], pubkey: &str) -> Result<String, &'static str> {
  let base64 = base64::engine::general_purpose::STANDARD;
  let text = |encoded: &[u8]| {
    let encoded: Vec<u8> = encoded
      .iter()
      .copied()
      .filter(|byte| !byte.is_ascii_whitespace())
      .collect();
    base64
      .decode(encoded)
      .ok()
      .and_then(|bytes| String::from_utf8(bytes).ok())
  };
  let key = text(pubkey.as_bytes())
    .and_then(|key| PublicKey::decode(&key).ok())
    .ok_or("not a public key")?;
  let signature = text(signature)
    .and_then(|signature| Signature::decode(&signature).ok())
    .ok_or("not a signature")?;
  key
    .verify(document, &signature, false)
    .map_err(|_| "the signature doesn't check out")?;
  let feed: Value = serde_json::from_slice(document).map_err(|_| "not JSON")?;
  let version = feed
    .get("version")
    .and_then(Value::as_str)
    .map(|version| version.trim_start_matches('v'))
    .ok_or("no version")?;
  let signed = signature
    .trusted_comment()
    .split('\t')
    .find_map(|field| field.strip_prefix("version:"))
    .map(|signed| signed.trim_start_matches('v'))
    .ok_or("the signature names no version")?;
  if signed != version {
    return Err("the signature is for another version");
  }
  Ok(version.to_string())
}

/// Whether `latest` comes after `current` in semver's order: the numbers first, and a pre-release before its release.
/// Anything that isn't a version is never newer.
fn newer(latest: &str, current: &str) -> bool {
  fn parse(version: &str) -> Option<([u64; 3], Option<&str>)> {
    let version = version.trim().trim_start_matches('v');
    let version = version.split('+').next()?;
    let (numbers, pre) = match version.split_once('-') {
      Some((numbers, pre)) => (numbers, Some(pre)),
      None => (version, None),
    };
    let mut parts = numbers.split('.').map(|part| part.parse::<u64>().ok());
    let triple = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some((triple, pre))
  }
  let (Some((latest, latest_pre)), Some((current, current_pre))) = (parse(latest), parse(current))
  else {
    return false;
  };
  match latest.cmp(&current) {
    std::cmp::Ordering::Greater => true,
    std::cmp::Ordering::Less => false,
    std::cmp::Ordering::Equal => match (latest_pre, current_pre) {
      (None, Some(_)) => true,
      (Some(latest), Some(current)) => latest > current,
      _ => false,
    },
  }
}

/// What updates this command line: the app, when it is the one inside noshi.app; otherwise the installer that put it
/// here, from the folder the feed is in (the release puts install.sh and install.ps1 beside latest.json).
fn how_to_update(feed: &str) -> String {
  let base = feed.rsplit_once('/').map_or(feed, |(base, _)| base);
  let inside_app = std::env::current_exe()
    .and_then(std::fs::canonicalize)
    .is_ok_and(|exe| exe.to_string_lossy().contains(".app/Contents/MacOS/"));
  if inside_app {
    format!(
      "noshi updates itself (and this command with it) when you open it; or run curl -fsSL {base}/install.sh | sh"
    )
  } else if cfg!(windows) {
    format!("irm {base}/install.ps1 | iex")
  } else {
    format!("curl -fsSL {base}/install.sh | sh")
  }
}

fn unix_now() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map_or(0, |since| since.as_secs())
}

/// When the feed was last asked (0: never), and the newest version it announced.
fn read_state(path: &Path) -> (u64, Option<String>) {
  let state: Value = std::fs::read(path)
    .ok()
    .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    .unwrap_or(Value::Null);
  let checked = state.get("checked").and_then(Value::as_u64).unwrap_or(0);
  let latest = state
    .get("latest")
    .and_then(Value::as_str)
    .map(String::from);
  (checked, latest)
}

/// Written whole or not at all: a temporary file beside it, then a rename.
fn write_state(path: &Path, checked: u64, latest: Option<&str>) {
  let temporary = path.with_extension("json.tmp");
  let state = json!({ "checked": checked, "latest": latest });
  if std::fs::write(&temporary, format!("{state}\n")).is_ok()
    && std::fs::rename(&temporary, path).is_err()
  {
    let _ = std::fs::remove_file(&temporary);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  // A key made for these tests only (`tauri signer generate`, its secret half thrown away), and a feed it signed
  // with `tauri signer sign --app-version 0.2.0`, as the release workflow signs latest.json.
  const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQ2Q0IxN0YyRDA4QkM0NkUKUldSdXhJdlE4aGZMUmhuSlZTSlgvdkVGU1RBZkR5K2tnc2xwQ0s5SHdtTFRPNkoySi9NSSs1S2oK";
  const FEED_0_2_0: &str = "{\n  \"version\": \"0.2.0\",\n  \"notes\": \"test\",\n  \"pub_date\": \"2026-12-09T00:00:00Z\",\n  \"platforms\": {}\n}\n";
  const SIG_0_2_0: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSdXhJdlE4aGZMUnZDZDdDNmVGVmVTTkJpQTltd29TSTNLaFRNc0UzV2NZOUxTSXhsMDJDNW1DRGdza0t5eGJ4cFZVckZka0lqeVZ0NzRIWFc4alFlbUpzZTdFazl3YXd3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2ODQ4MDM1CWZpbGU6bGF0ZXN0Lmpzb24JdmVyc2lvbjowLjIuMApETzJYNUZhZEJSYnpaVGwreS9vK2swbFFjblU1dnRTdmNtQ2RpSXZleDliQzE5Q1J1REhiV2hmVzBJY3d1SlB1UklJU1pXR1BHWnNKVU9EcWxqVHlDQT09Cg==";

  #[test]
  fn a_signed_feed_is_believed() {
    assert_eq!(
      verified(FEED_0_2_0.as_bytes(), SIG_0_2_0.as_bytes(), KEY),
      Ok("0.2.0".to_string())
    );
    // the .sig file as served, with its line break
    let served = format!("{SIG_0_2_0}\n");
    assert!(verified(FEED_0_2_0.as_bytes(), served.as_bytes(), KEY).is_ok());
  }

  #[test]
  fn a_changed_feed_is_not() {
    let raised = FEED_0_2_0.replace("0.2.0", "9.0.0");
    assert_eq!(
      verified(raised.as_bytes(), SIG_0_2_0.as_bytes(), KEY),
      Err("the signature doesn't check out")
    );
    assert!(verified(b"", SIG_0_2_0.as_bytes(), KEY).is_err());
    assert_eq!(
      verified(FEED_0_2_0.as_bytes(), b"bm90IGEgc2lnbmF0dXJl", KEY),
      Err("not a signature")
    );
    assert_eq!(
      verified(FEED_0_2_0.as_bytes(), SIG_0_2_0.as_bytes(), "AAAA"),
      Err("not a public key")
    );
  }

  #[test]
  fn versions_in_order() {
    assert!(newer("0.2.0", "0.1.0"));
    assert!(newer("v0.1.1", "0.1.0"));
    assert!(newer("1.0.0", "0.99.99"));
    assert!(newer("0.2.0", "0.2.0-rc.1"));
    assert!(newer("0.2.0-rc.2", "0.2.0-rc.1"));
    assert!(!newer("0.1.0", "0.1.0"));
    assert!(!newer("0.1.0", "0.2.0"));
    assert!(!newer("0.2.0-rc.1", "0.2.0"));
    assert!(!newer("0.10", "0.1.0"));
    assert!(!newer("latest", "0.1.0"));
    assert!(!newer("0.2.0.1", "0.1.0"));
  }

  #[test]
  fn the_installer_is_beside_the_feed() {
    let how = how_to_update("https://downloads.example/noshi/latest.json");
    assert!(
      how.contains("https://downloads.example/noshi/install."),
      "{how}"
    );
  }

  #[test]
  fn state_round_trip() {
    let dir = std::env::temp_dir().join(format!("ni-update-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(STATE);
    assert_eq!(read_state(&path), (0, None));
    write_state(&path, 42, Some("0.2.0"));
    assert_eq!(read_state(&path), (42, Some("0.2.0".to_string())));
    write_state(&path, 43, None);
    assert_eq!(read_state(&path), (43, None));
    std::fs::remove_dir_all(&dir).unwrap();
  }
}
