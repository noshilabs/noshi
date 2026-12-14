// noshi — the new shell (apps/crash/ui) as a desktop app: the desktop app's Rust side, unchanged, under this
// crate's own context (tauri.conf.json: its interface and its name), in a window without the system's frame: the
// shell's bar holds the window's buttons, at the right on every system.

// No console window next to the app on Windows (release builds)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod update;

fn main() {
  ni_desktop::run_with(
    tauri::generate_context!(),
    ni_desktop::Shell {
      frameless: true,
      app: app(),
      started: Some(update::start),
    },
  )
}

/// The app noshi shows from its own address, if this build has one: CRASH_MARKET_ORIGIN when it was built, an exact
/// origin. A debug build also takes it from the environment it runs in, to try one out.
fn app() -> Option<&'static str> {
  let built = option_env!("CRASH_MARKET_ORIGIN").filter(|origin| !origin.is_empty());
  if built.is_some() || !cfg!(debug_assertions) {
    return built;
  }
  let running = std::env::var("CRASH_MARKET_ORIGIN")
    .ok()
    .filter(|origin| !origin.is_empty())?;
  Some(Box::leak(running.into_boxed_str()))
}
