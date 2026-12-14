//! Checking the app without a mouse, in debug builds only (lib.rs declares this module under debug_assertions, so a
//! release build has none of it: no variable, no code), after the evaluate-and-screenshot switches browser test
//! harnesses have.
//!
//! - `CRASH_UI=/wallet` opens the main window at one of the app's own screens (a route of its address: lowercase
//!   letters, digits, `/`, `.` and `-`), for screenshots taken with `screencapture -l<window id>`.
//! - `CRASH_EVAL='<expression>'` runs a JavaScript expression in the main window's page once it has loaded and
//!   waited `CRASH_EVAL_WAIT` milliseconds (3000 unless set), and prints `[probe] <its value>` on stderr: a string
//!   as it is, anything else as JSON, a thrown error as `error: …`. One expression, not statements: wrap those in
//!   `(() => { …; return x; })()`. A Promise is not waited for. It runs once per launch.
//!
//! The expression runs in the app's own page, which holds Tauri's IPC and can call every command, the wallet's
//! included, and a debug build opens the real home folder and keychain. That is why this is never in a release
//! build. Run probes with `NI_DEMO=1` and a scratch `NI_HOME`, and never write one that plans, confirms or signs.
//! Sites' frames are other origins: a probe sees the shell, not a site's page.

use {
  std::{
    sync::{
      atomic::{AtomicBool, Ordering},
      mpsc,
    },
    thread,
    time::Duration,
  },
  tauri::WebviewWindow,
};

/// How long a probe waits after the page has loaded, unless CRASH_EVAL_WAIT says.
const WAIT: Duration = Duration::from_secs(3);

/// How long the page has to answer before the probe says it didn't (a syntax error leaves no answer at all).
const ANSWER: Duration = Duration::from_secs(5);

/// Set by the first load of the app's page in the main window: going back home later doesn't run anything again.
static STARTED: AtomicBool = AtomicBool::new(false);

/// The main window's page has finished loading: on the first time, go to CRASH_UI's screen and run CRASH_EVAL.
pub fn loaded(window: &WebviewWindow) {
  if window.label() != "main" || STARTED.swap(true, Ordering::SeqCst) {
    return;
  }
  if let Some(raw) = var("CRASH_UI") {
    match route(&raw) {
      Some(hash) => {
        let _ = window.eval(format!("location.hash = {}", js_string(&hash)));
      }
      None => eprintln!("[probe] CRASH_UI isn't one of the app's screens: {raw:?}"),
    }
  }
  let Some(expression) = var("CRASH_EVAL") else {
    return;
  };
  let wait = var("CRASH_EVAL_WAIT")
    .and_then(|ms| ms.parse().ok())
    .map_or(WAIT, Duration::from_millis);
  let window = window.clone();
  thread::spawn(move || {
    thread::sleep(wait);
    let (answered, answer) = mpsc::channel();
    let asked = window.eval_with_callback(wrapped(&expression), move |value| {
      let _ = answered.send(value);
    });
    match asked.map(|()| answer.recv_timeout(ANSWER)) {
      // the wrapper always answers with a JSON string, "" included: nothing at all is the script not running
      Ok(Ok(value)) if !value.trim().is_empty() => eprintln!("[probe] {}", printed(&value)),
      Ok(_) => eprintln!("[probe] no answer from the page (is it one expression?)"),
      Err(err) => eprintln!("[probe] couldn't run: {err}"),
    }
  });
}

fn var(name: &str) -> Option<String> {
  std::env::var(name).ok().filter(|value| !value.is_empty())
}

/// The address's hash for a screen of the app ("/wallet" → "#/wallet"), or None for anything else.
fn route(path: &str) -> Option<String> {
  let ok = path.len() <= 200
    && path.strip_prefix('/').is_some_and(|rest| {
      !rest.is_empty()
        && rest
          .bytes()
          .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'/' | b'.' | b'-'))
    });
  ok.then(|| format!("#{path}"))
}

/// The expression inside a function that always answers with a string: the page's CSP has no 'unsafe-eval', so the
/// expression is part of the evaluated script itself, never handed to eval() or new Function.
fn wrapped(expression: &str) -> String {
  format!(
    "(() => {{ try {{ const value = (\n{expression}\n); return typeof value === 'string' ? value : String(JSON.stringify(value)); }} catch (err) {{ return 'error: ' + err; }} }})()"
  )
}

/// What the page answered, as text: the engine hands it back as JSON (here, a JSON string).
fn printed(value: &str) -> String {
  serde_json::from_str::<String>(value).unwrap_or_else(|_| value.to_string())
}

fn js_string(text: &str) -> String {
  serde_json::to_string(text).expect("a string serializes")
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn routes() {
    assert_eq!(route("/wallet").as_deref(), Some("#/wallet"));
    assert_eq!(
      route("/browse/bob.ltc").as_deref(),
      Some("#/browse/bob.ltc")
    );
    for bad in [
      "",
      "/",
      "wallet",
      "/Wallet",
      "/a b",
      "/a?b",
      "/a#b",
      "/a'b",
      "javascript:x",
    ] {
      assert_eq!(route(bad), None, "{bad:?}");
    }
    assert_eq!(route(&format!("/{}", "a".repeat(200))), None);
  }

  #[test]
  fn answers() {
    assert_eq!(printed("\"noshi\""), "noshi");
    assert_eq!(printed("null"), "null");
    assert!(wrapped("1 + 1").contains("const value = (\n1 + 1\n)"));
  }
}
