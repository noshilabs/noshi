// noshi's updates, through Tauri's own updater (tauri-plugin-updater). Half a minute after noshi opens, and then once
// a day while it stays open, it asks the release feed (latest.json) whether a newer version is out. When one is, it
// asks the person in the system's own dialog; only "Install and Restart" downloads it, checks its signature against
// the update key built in, installs it over this copy and restarts. "Later" asks again the next day. Nothing installs
// on its own.
//
// The feed's address and the key are build settings, NOSHI_UPDATE_FEED and NOSHI_UPDATE_PUBKEY (the release workflow
// passes them, .github/workflows/release.yml; the `noshi` command line gets the same two). A build without them has no
// updater at all, and NOSHI_NO_UPDATE_CHECK=1 turns it off for a run. The feed alone isn't trusted: an archive must be
// signed by that key, for the very version the feed announces (tauri.conf.json, plugins.updater.requireSignedVersion).

use {
  std::time::Duration,
  tauri::{AppHandle, Url},
  tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind},
  tauri_plugin_updater::UpdaterExt,
};

/// The release feed, and the updater's public key (the base64 of a minisign public key file, as Tauri takes it).
const FEED: Option<&str> = option_env!("NOSHI_UPDATE_FEED");
const PUBKEY: Option<&str> = option_env!("NOSHI_UPDATE_PUBKEY");

/// When the first check comes (after the window and the chain have settled), and how often after it.
const FIRST: Duration = Duration::from_secs(30);
const EVERY: Duration = Duration::from_secs(24 * 60 * 60);

/// Starts the updater, when this build has a feed and a key and the person hasn't turned it off (ni-desktop's
/// Shell::started calls it once the window is open).
pub fn start(app: &AppHandle) {
  let (Some(feed), Some(pubkey)) = (
    FEED.filter(|feed| !feed.is_empty()),
    PUBKEY.filter(|key| !key.is_empty()),
  ) else {
    return;
  };
  let off = ["NOSHI_NO_UPDATE_CHECK", "NI_NO_UPDATE_CHECK"]
    .iter()
    .any(|name| std::env::var(name).is_ok_and(|value| !value.is_empty() && value != "0"));
  if off {
    return;
  }
  let Ok(feed) = feed.parse::<Url>() else {
    eprintln!("noshi's update feed isn't an address: {feed}");
    return;
  };
  if let Err(err) = app.plugin(tauri_plugin_updater::Builder::new().pubkey(pubkey).build()) {
    eprintln!("noshi's updater didn't start: {err}");
    return;
  }
  let app = app.clone();
  tauri::async_runtime::spawn(async move {
    tokio::time::sleep(FIRST).await;
    loop {
      if let Err(err) = check(&app, &feed).await {
        eprintln!("noshi's update check: {err}");
      }
      tokio::time::sleep(EVERY).await;
    }
  });
}

/// One check: the feed, then the person's answer, then (on a yes) the download, the install and the restart.
async fn check(app: &AppHandle, feed: &Url) -> tauri_plugin_updater::Result<()> {
  let updater = app
    .updater_builder()
    .endpoints(vec![feed.clone()])?
    .build()?;
  let Some(update) = updater.check().await? else {
    return Ok(());
  };
  let mut message = format!(
    "noshi {} is ready to install. You have {}.\n\nnoshi restarts once it is installed; anything waiting for your \
     approval will ask again.",
    update.version, update.current_version
  );
  if let Some(notes) = update
    .body
    .as_deref()
    .map(str::trim)
    .filter(|notes| !notes.is_empty())
  {
    let notes: String = notes.chars().take(600).collect();
    message = format!("{message}\n\n{notes}");
  }
  let (answer, answered) = tokio::sync::oneshot::channel();
  app
    .dialog()
    .message(message)
    .title("A new noshi")
    .kind(MessageDialogKind::Info)
    .buttons(MessageDialogButtons::OkCancelCustom(
      "Install and Restart".into(),
      "Later".into(),
    ))
    .show(move |yes| {
      let _ = answer.send(yes);
    });
  if !answered.await.unwrap_or(false) {
    return Ok(());
  }
  // on Windows the installer takes over from here and the app quits; elsewhere the new copy is in place, and it
  // restarts
  if let Err(err) = update.download_and_install(|_, _| {}, || {}).await {
    app
      .dialog()
      .message(format!("noshi {} didn't install: {err}", update.version))
      .title("A new noshi")
      .kind(MessageDialogKind::Warning)
      .show(|_| {});
    return Err(err);
  }
  app.restart();
}
