//! ni-desktop: The New Internet's desktop app (docs/APP.md). The interface (apps/desktop/ui) runs in the window and
//! calls one command per Backend method; behind them is Desktop, on ni-core: the same keystore and $NI_HOME as the `ni`
//! CLI, so both share one wallet. The app's name and identifier are in tauri.conf.json only (they change when the
//! project is named); the CLI's names (binary, keychain service, socket, home folder) are in ni_core::names.

mod activity;
mod agents;
mod asks;
mod bridge;
mod browse;
mod chain;
mod commands;
mod desktop;
mod error;
mod follow;
mod menu;
mod naming;
mod network;
mod plans;
mod preview;
// checking the app without a mouse: never in a release build
#[cfg(debug_assertions)]
mod probe;
mod secrets;
mod settings;
pub mod shapes;
mod sitehost;
mod sites;
mod tokens;
mod wallet;

pub use {
  bridge::start as start_bridge,
  desktop::{Desktop, Setup},
  error::AppError,
  follow::Seen,
  secrets::{MemorySecrets, OsKeychain, Secrets},
  shapes::Event,
};

use {
  ni_core::{
    http::ReqwestHttp,
    store::{FsStore, SystemClock},
  },
  std::{sync::Arc, time::Duration},
  tauri::{Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse},
  tauri_plugin_opener::OpenerExt,
};

/// The channel the interface listens on (ui/src/backend/invoke.ts).
pub const EVENTS: &str = "ni://event";

/// How often the app looks at the chain tip.
const FOLLOW_EVERY: Duration = Duration::from_secs(3);

pub fn run() {
  run_with(tauri::generate_context!(), Shell::default());
}

/// How another shell's window differs from the app's.
#[derive(Clone, Copy, Debug, Default)]
pub struct Shell {
  /// No frame from the system: the shell draws the window's own buttons (minimize, maximize, close) in its bar, in
  /// the same place on every system, and its bar is what the window is dragged by.
  pub frameless: bool,
  /// An app this shell shows in its page area from the app's own address: its origin, exact (scheme, host and port),
  /// which frames may load and nothing else of the old web. None in the open source; set by a build that has one.
  pub app: Option<&'static str>,
  /// Run once, with the app's handle, after its window opens: the shell's own extras (noshi's update check,
  /// apps/crash/src-tauri/src/update.rs).
  pub started: Option<fn(&tauri::AppHandle)>,
}

/// The app under another shell's own context: its interface, name and window (apps/crash/src-tauri). The commands,
/// the core and everything else are the same.
pub fn run_with(context: tauri::Context, shell: Shell) {
  let commands = commands::handler();
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .register_uri_scheme_protocol(preview::SCHEME, |context, request| {
      preview::respond(context.app_handle(), &request)
    })
    // each site's own origin, served from the chain (sitehost.rs), and links to names
    .register_asynchronous_uri_scheme_protocol(sitehost::SCHEME, |context, request, responder| {
      let desktop = context
        .app_handle()
        .try_state::<Arc<Desktop>>()
        .map(|d| d.inner().clone());
      tauri::async_runtime::spawn(async move {
        responder.respond(sitehost::respond_site(desktop, request).await);
      });
    })
    .register_uri_scheme_protocol(sitehost::LINK_SCHEME, |context, request| {
      let desktop = context
        .app_handle()
        .try_state::<Arc<Desktop>>()
        .map(|d| d.inner().clone());
      sitehost::respond_link(desktop, &request)
    })
    // only the app's own page calls its commands: should a site's page ever be the window's main frame, where Tauri's
    // scripts and key are, it gets no command. On macOS and Linux frames never get the key (sitehost.rs); on Windows
    // WebView2 runs Tauri's scripts in every frame, key and all (wry 0.57: "scripts are always added to subframes"),
    // and Tauri counts every protocol of ours (nisite, nipreview) as the app's own. So the request's Origin, which
    // the webview sets and no page can, must be the app's page too, when the request has one
    .invoke_handler(move |invoke| {
      let ours = invoke
        .message
        .webview_ref()
        .url()
        .is_ok_and(|url| app_page(&url))
        && from_app_page(invoke.message.headers());
      if !ours {
        invoke
          .resolver
          .reject(AppError::denied("Only the app's own page can do that"));
        return true;
      }
      commands(invoke)
    })
    // an item of the interface's chosen in the system's menu bar (menu.rs)
    .on_menu_event(|app, event| {
      if let Some(id) = menu::chosen(event.id().as_ref()) {
        // to the window in front: each window has the menus of its own page
        let front = app
          .webview_windows()
          .into_values()
          .find(|window| window.is_focused().unwrap_or(false))
          .map_or_else(|| "main".to_string(), |window| window.label().to_string());
        let _ = app.emit_to(front, menu::MENU_EVENT, id);
      }
    })
    .setup(move |app| {
      let home = FsStore::default_home().ok_or("No home folder: set NI_HOME")?;
      let events = app.handle().clone();
      let desktop = Arc::new(Desktop::new(Setup {
        home,
        http: Arc::new(ReqwestHttp::new()?),
        clock: Arc::new(SystemClock),
        env: Arc::new(|name| std::env::var(name).ok()),
        secrets: Arc::new(OsKeychain),
        events: Arc::new(move |event| {
          let _ = events.emit(EVENTS, event);
        }),
      })?);
      app.manage(desktop.clone());
      desktop.watch_all();
      let watching = desktop.clone();
      tauri::async_runtime::spawn(async move { watching.run_watch().await });
      tauri::async_runtime::spawn(desktop.clone().follow(FOLLOW_EVERY));
      tauri::async_runtime::spawn(desktop.clone().watch_network(FOLLOW_EVERY));
      let bridging = desktop.clone();
      tauri::async_runtime::spawn(async move {
        // agents' calls come to the app while it runs; the bridge stops (and its socket goes) with it
        match bridge::start(bridging).await {
          Ok(_bridge) => std::future::pending::<()>().await,
          Err(err) => eprintln!("The agent bridge isn't running: {err}"),
        }
      });
      tauri::async_runtime::spawn(async move { desktop.unlock_remembered().await });
      app.manage(shell);
      app_window(app.handle(), "main", &app_page_path(None), shell, MAIN)?;
      if let Some(started) = shell.started {
        started(app.handle());
      }
      Ok(())
    })
    .run(context)
    .expect("the app runs");
}

/// A window of the app (the main one, or a tool's own: open_tool). It shows the app's own pages, the preview's frames and sites' frames (each in its own origin,
/// sitehost.rs), nothing else; the old web goes to the system browser, after a question when a site asks for it. A
/// link that opens a new window (an explorer link) opens in the system browser, and only http and https do. Its title
/// bar is the system's (the interface draws none in the app: ui/src/main.tsx), hidden on a Mac, and its title the
/// app page's (document.title), never a site's.
fn app_window(
  app: &tauri::AppHandle,
  label: &str,
  page: &str,
  shell: Shell,
  place: Place,
) -> tauri::Result<tauri::WebviewWindow> {
  let opener = app.clone();
  let navigating = app.clone();
  let title = app.config().product_name.clone().unwrap_or_default();
  let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()));
  // Only a missing WebKit stream API in inscription frames. Do not expose
  // Tauri, the parent document or an application command to a child frame.
  #[cfg(any(target_os = "macos", target_os = "linux"))]
  let window = window.initialization_script_for_all_frames(include_str!("stream-iterator.js"));
  let window = if shell.frameless {
    // the shell's own bar is the window's top on every system, with the window's buttons in it. The window is dark
    // before its page has drawn, and under the page where a scroll bounces past its edge, as the shell is
    window
      .decorations(false)
      .shadow(true)
      .background_color(tauri::window::Color(7, 8, 12, 255))
  } else {
    // on a Mac the title bar is hidden: the interface's menu bar is the window's top, beside the window's buttons
    #[cfg(target_os = "macos")]
    let window = window
      .title_bar_style(tauri::TitleBarStyle::Overlay)
      .hidden_title(true);
    window
  };
  let window = match place.at {
    Some((x, y)) => window.position(x, y),
    None => window,
  };
  window
    .title(title)
    .inner_size(place.size.0, place.size.1)
    .min_inner_size(390.0, 560.0)
    .on_document_title_changed(|window, title| {
      let _ = window.set_title(&title);
    })
    .on_navigation(move |url| sitehost::navigation(&navigating, url))
    // the hook can't tell the window's main frame from a frame: should a site's page ever start loading as the main
    // frame, where Tauri's scripts are (no command answers it: app_page), the window goes back to the app
    .on_page_load(|window, payload| {
      let url = payload.url();
      #[cfg(debug_assertions)]
      if payload.event() == tauri::webview::PageLoadEvent::Finished && app_page(url) {
        probe::loaded(&window);
      }
      let away = sitehost::is_site(url)
        || url.scheme() == sitehost::LINK_SCHEME
        || (matches!(url.scheme(), "http" | "https") && !app_page(url));
      if away {
        let home = if cfg!(windows) {
          "http://tauri.localhost/index.html"
        } else {
          "tauri://localhost/index.html"
        };
        // from outside the load's own callback, which a new load from within may not survive
        tauri::async_runtime::spawn(async move {
          let _ = window.navigate(home.parse().expect("the app's page"));
        });
      }
    })
    .on_new_window(move |url, _| {
      if matches!(url.scheme(), "http" | "https") {
        let _ = opener.opener().open_url(url.as_str(), None::<&str>);
      }
      NewWindowResponse::Deny
    })
    .build()
}

/// Where a window opens and how large, in the screen's own points: at `at`, or where the system puts it.
#[derive(Clone, Copy, Debug)]
struct Place {
  at: Option<(f64, f64)>,
  size: (f64, f64),
}

/// The main window's.
const MAIN: Place = Place {
  at: None,
  size: (1280.0, 820.0),
};
/// A tool's own window: smaller than the main one.
const TOOL_SIZE: (f64, f64) = (1040.0, 740.0);
/// How far each tool's window is set off from the main one's corner, and from the one before it.
const TOOL_STEP: f64 = 44.0;

/// The app's page as a window opens it. NI_DEMO: the interface on its own demo network (?demo), for showing it
/// without a chain. NI_COLD: nothing loaded ahead and nothing fetched kept (?cold), for measuring. NI_OPEN: the place
/// the main window starts at (?open=bob.ltc), a name or an id and nothing else. `tool`: one of the app's own screens,
/// which the window starts at (?window=/inscribe).
fn app_page_path(tool: Option<&str>) -> String {
  let mut query = Vec::new();
  if std::env::var_os("NI_DEMO").is_some() {
    query.push("demo".to_string());
  }
  if std::env::var_os("NI_COLD").is_some() {
    query.push("cold".to_string());
  }
  if let Some(tool) = tool {
    query.push(format!("window={tool}"));
  } else if let Some(place) = std::env::var("NI_OPEN").ok().filter(|place| opens(place)) {
    query.push(format!("open={place}"));
  }
  if query.is_empty() {
    "index.html".into()
  } else {
    format!("index.html?{}", query.join("&"))
  }
}

/// A place the main window may start at: a name ("bob.ltc") or an inscription id. Nothing else gets into the
/// window's address.
fn opens(place: &str) -> bool {
  (1..=100).contains(&place.len())
    && place
      .bytes()
      .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'))
}

/// A path of the app's own screens that a window may open at: "/inscribe", "/sites/new". Nothing else gets into the
/// window's address.
#[must_use]
pub fn tool_path(path: &str) -> bool {
  path.len() <= 200
    && path.strip_prefix('/').is_some_and(|rest| {
      !rest.is_empty()
        && rest
          .bytes()
          .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'/' || b == b'-')
    })
}

/// One of the app's own screens in a window of its own, beside the main one: framed as the shell's main window is,
/// the same app on the same wallet and core, started at that screen and showing only it.
pub fn open_tool(app: &tauri::AppHandle, path: &str) -> Result<(), String> {
  static OPENED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
  if !tool_path(path) {
    return Err(format!("{path} is not one of the app's screens"));
  }
  let shell = app
    .try_state::<Shell>()
    .map(|s| *s.inner())
    .unwrap_or_default();
  let nth = OPENED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
  // set off from the main window's corner, each a step further (and round again after a few), so it is plainly a
  // window of its own and not the main one redrawn; and in front, with the keys
  let step = TOOL_STEP * f64::from(nth % 5 + 1);
  let at = app.get_webview_window("main").and_then(|main| {
    let corner = main.outer_position().ok()?;
    let scale = main.scale_factor().ok()?;
    Some((
      f64::from(corner.x) / scale + step,
      f64::from(corner.y) / scale + step,
    ))
  });
  let window = app_window(
    app,
    &format!("tool-{nth}"),
    &app_page_path(Some(path)),
    shell,
    Place {
      at,
      size: TOOL_SIZE,
    },
  )
  .map_err(|err| err.to_string())?;
  let _ = window.set_focus();
  Ok(())
}

/// The app's own page, the only one that calls commands: tauri://localhost (http(s)://tauri.localhost on Windows).
pub fn app_page(url: &Url) -> bool {
  match url.scheme() {
    "tauri" => url.host_str() == Some("localhost"),
    "http" | "https" => cfg!(windows) && url.host_str() == Some("tauri.localhost"),
    _ => false,
  }
}

/// Whether a command's request came from the app's own page by its Origin header: a request over Tauri's IPC
/// protocol always has one, set by the webview for the frame that sent it (a site's nisite://…, the preview's
/// nipreview://…, a sandboxed frame's "null"), and only the app's page passes. A request without one (Linux, where
/// Tauri posts messages instead, from the main frame only) is left to app_page.
#[must_use]
pub fn from_app_page(headers: &tauri::http::HeaderMap) -> bool {
  match headers.get(tauri::http::header::ORIGIN) {
    None => true,
    Some(origin) => origin
      .to_str()
      .ok()
      .and_then(|origin| Url::parse(origin).ok())
      .is_some_and(|url| app_page(&url)),
  }
}

/// The app's pages (tauri://localhost) and the preview (nipreview://localhost, its srcdoc frames); on Windows Tauri
/// serves both as http(s)://<name>.localhost.
pub fn own_page(url: &Url) -> bool {
  match url.scheme() {
    "tauri" => url.host_str() == Some("localhost"),
    scheme if scheme == preview::SCHEME => url.host_str() == Some("localhost"),
    // Windows only: anywhere else these are hosts on the network
    "http" | "https" => {
      cfg!(windows)
        && (url.host_str() == Some("tauri.localhost")
          || url.host_str() == Some(&format!("{}.localhost", preview::SCHEME)))
    }
    "about" => matches!(url.path(), "blank" | "srcdoc"),
    _ => false,
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_main_window_starts_at_a_name_or_an_id_only() {
    for place in [
      "bob.ltc",
      "my-site.ltc",
      "c09662a47c56424c2c001b6f2ab63e6f07e4d3d54b95f028a9cbf12fbd3cc8f9i0",
    ] {
      assert!(opens(place), "{place}");
    }
    for place in [
      "",
      "Bob.ltc",
      "bob.ltc/x",
      "bob.ltc?x=1",
      "a#b",
      "about:history",
      "a b",
      &"a".repeat(101),
    ] {
      assert!(!opens(place), "{place}");
    }
  }

  #[test]
  fn a_tool_window_opens_at_the_apps_own_screens_only() {
    for path in [
      "/inscribe",
      "/sites/new",
      "/wallet",
      "/names/claim",
      "/activity/op-12",
    ] {
      assert!(tool_path(path), "{path}");
    }
    for path in [
      "",
      "/",
      "inscribe",
      "/inscribe?x=1",
      "/a#b",
      "/../x",
      "/Inscribe",
      "//evil.test/x&demo",
      "/a b",
    ] {
      assert!(!tool_path(path), "{path}");
    }
    assert!(!tool_path(&format!("/{}", "a".repeat(200))));
    // the page a window opens: the app's, with the tool it starts at
    assert!(app_page_path(Some("/inscribe")).ends_with("window=/inscribe"));
  }

  mod list {
    include!("command_list.rs");
  }

  #[test]
  fn commands_are_listed_once() {
    assert_eq!(commands::all(), list::COMMANDS);
    let mut seen = std::collections::HashSet::new();
    assert!(list::COMMANDS.iter().all(|c| seen.insert(c)));
  }

  /// One command per method of the interface's Backend, named as invoke.ts calls it (but those it doesn't call yet).
  #[test]
  fn one_command_per_backend_method() {
    let invoke = include_str!("../../ui/src/backend/invoke.ts");
    let start =
      invoke.find("export const METHODS = [").expect("METHODS") + "export const METHODS = [".len();
    let end = start + invoke[start..].find("] as const").expect("its end");
    let methods = invoke[start..end]
      .split(',')
      .map(|m| m.trim().trim_matches('\''))
      .filter(|m| !m.is_empty())
      .map(|m| {
        m.chars()
          .flat_map(|c| {
            if c.is_ascii_uppercase() {
              vec!['_', c.to_ascii_lowercase()]
            } else {
              vec![c]
            }
          })
          .collect::<String>()
      })
      .collect::<Vec<_>>();
    let called = commands::BACKEND
      .iter()
      .copied()
      .filter(|c| !commands::NOT_IN_UI_YET.contains(c))
      .collect::<Vec<_>>();
    assert_eq!(methods, called);
    for command in commands::NOT_IN_UI_YET {
      assert!(
        !methods.iter().any(|m| m == command),
        "the interface calls {command} now: take it off NOT_IN_UI_YET"
      );
    }
  }

  #[test]
  fn commands_answer_the_app_page_only() {
    assert!(app_page(
      &"tauri://localhost/index.html#/browse/maya.ltc"
        .parse()
        .unwrap()
    ));
    // Tauri's Windows form of the app's page; anywhere else a host on the network
    assert_eq!(
      app_page(&"http://tauri.localhost/index.html".parse().unwrap()),
      cfg!(windows)
    );
    for url in [
      "nisite://maya-ltc/",
      "http://nisite.maya-ltc/",
      "nipreview://localhost/preview.html",
      "tauri://evil.example/",
      "about:srcdoc",
    ] {
      assert!(!app_page(&url.parse().unwrap()), "{url}");
    }
  }

  #[test]
  fn commands_answer_requests_from_the_app_page_only() {
    use tauri::http::{HeaderMap, HeaderValue, header::ORIGIN};
    let from = |origin: &str| {
      let mut headers = HeaderMap::new();
      headers.insert(ORIGIN, HeaderValue::from_str(origin).unwrap());
      from_app_page(&headers)
    };
    // the app's page: tauri://localhost, and http://tauri.localhost on Windows
    assert!(from("tauri://localhost"));
    assert_eq!(from("http://tauri.localhost"), cfg!(windows));
    // a frame's request, however it got the key: a site, the preview, a sandboxed frame, the Market, the old web
    for origin in [
      "nisite://maya-ltc",
      "http://nisite.maya-ltc",
      "http://nisite.i--abc",
      "nipreview://localhost",
      "http://nipreview.localhost",
      "null",
      "https://market.example",
      "http://127.0.0.1:8080",
      "",
    ] {
      assert!(!from(origin), "{origin}");
    }
    // no Origin at all (Tauri's posted messages, from the main frame): app_page decides
    assert!(from_app_page(&HeaderMap::new()));
  }

  #[test]
  fn the_window_shows_only_its_own_pages() {
    for url in [
      "tauri://localhost/index.html",
      "nipreview://localhost/preview.html",
      "about:srcdoc",
      "about:blank",
    ] {
      assert!(own_page(&url.parse().unwrap()), "{url}");
    }
    for url in [
      "http://tauri.localhost/index.html",
      "http://nipreview.localhost/preview.html",
    ] {
      assert_eq!(own_page(&url.parse().unwrap()), cfg!(windows), "{url}");
    }
    for url in [
      "https://play-explorer.noshi.cc/inscription/x",
      "http://127.0.0.1:8080/",
      "file:///etc/passwd",
      "tauri://evil.example/",
      "data:text/html,hi",
      "javascript:alert(1)",
    ] {
      assert!(!own_page(&url.parse().unwrap()), "{url}");
    }
  }
}
