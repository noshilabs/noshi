// Each site in an origin of its own, so no site can read or plant another's storage: the
// `nisite` protocol serves nisite://<host>/<path> from ni-core (its browse.rs, serve), where <host> is a name's own
// label (maya.ltc → maya-ltc) or a root's (i--…), so each site's storage is its own; on Windows Tauri serves it as
// http://nisite.<host>/. The interface shows a site in an iframe on that URL, sandboxed with allow-scripts,
// allow-same-origin and allow-forms (never allow-top-navigation or allow-popups): Tauri puts its IPC scripts and
// their key into the window's main frame only, so a frame has no way to the app's commands, whatever origin it has.
//
// A child webview was tried first (2026-10-31, on WebKitGTK) and not kept: Tauri gives every webview its IPC and the
// key, and a capability granted to the window (capabilities/main.json) covers its child webviews, so a page there
// could call every command; only a capability by webview label refuses it. And a native view sits above the
// window's own menus and dialogs.
//
// A site's page may load what its own origin serves (its files, ord's /content/ and /r/, the mirror's /ni/api/) and
// nothing of the old web. What /content/ and /r/ serve is anything inscribed, anyone's: a page of it opens sandboxed,
// in an origin of its own (SANDBOX), so another site's inscription can't read or plant this site's storage; as a
// subresource (an image, a script, a fetch) it works as it did. `ni://bob.ltc/…` links (the `ni` protocol) and the mirrors' /ni/bob.ltc/… move the frame on
// to that name's origin. The window's navigation hook lets frames go to site pages and tells the interface where a
// site's frame is (`page` events: from the URL the frame really loads, never from the page); the old web is a
// question, one at a time: open it in the system's browser? The hook gets a URL and nothing else, so it can't tell
// the site's own frame from one inside it (an <iframe>, a <frameset>): a `page` event is a hint, and a nested frame's
// page sends one too.
//
// The window's own policy (the interface's csp.mjs, and tauri.conf.json with it) governs every navigation of its
// frames, so its frame-src must name nisite:, ni:, http: and https:, or a site's links to another name or to the old
// web are stopped before the hook sees them. The hook decides: sites' pages go, the old web never loads in a frame.
// That holds on macOS and Linux, where the hook sees every frame's navigations. On Windows it sees the main frame's
// only (wry 0.57 listens to WebView2's NavigationStarting, not FrameNavigationStarting), so there http: and https:
// must stay out of frame-src until a frame hook is wired, or the old web would load in a site's frame unasked.

use {
  crate::{desktop::Desktop, shapes::Event},
  ni_core::browse::{self, Served},
  std::{
    sync::{
      Arc,
      atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
  },
  tauri::{
    AppHandle, Manager, Runtime, Url,
    http::{HeaderValue, Method, Request, Response, StatusCode, header},
  },
  tauri_plugin_dialog::{DialogExt, MessageDialogButtons},
  tauri_plugin_opener::OpenerExt,
};

pub const SCHEME: &str = browse::SITE_SCHEME;
/// `ni://bob.ltc/…`: a link to a name, which moves the frame on to its own origin.
pub const LINK_SCHEME: &str = "ni";

/// What a site's page may load: what its own origin serves, inline scripts and styles, data: and blob: URLs, and
/// nothing else; forms only to itself.
pub const POLICY: &str = "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; \
  form-action 'self'; base-uri 'self'";

/// What /content/ and /r/ answer with besides: opened as a page, it runs sandboxed in an origin of its own (scripts,
/// forms, popups and alerts as a page has them), never the site's.
pub const SANDBOX: &str = "sandbox allow-scripts allow-forms allow-popups allow-modals";

/// One question about the old web at a time, and not more often than this (ms): a page can't flood the person.
const ASK_EVERY_MS: u64 = 2_000;
static ASKING: AtomicBool = AtomicBool::new(false);
/// Whether the old web is asked about at all. The interface says (`old_web_asks`): noshi only while a site is the
/// page on screen, so a page drawn as a picture (Home's tiles, Files') that sends itself to the old web as it
/// loads is refused without a word, never a question nobody's action raised. The desktop app never turns it off.
static ASKS: AtomicBool = AtomicBool::new(true);

/// The interface says whether the old web may be asked about now (`ASKS`).
pub fn set_asks(on: bool) {
  ASKS.store(on, Ordering::SeqCst);
}
static ASKED_AT: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map_or(0, |d| d.as_millis() as u64)
}

/// A request's URL as the site protocol reads it: nisite://<host>/<path>?<query>.
fn site_url(request: &Request<Vec<u8>>) -> String {
  let uri = request.uri();
  let host = uri.host().unwrap_or_default();
  // Windows: http://nisite.<host>/, should the URL come as the webview sent it
  let host = host.strip_prefix(&format!("{SCHEME}.")).unwrap_or(host);
  let rest = uri.path_and_query().map_or("/", |p| p.as_str());
  format!("{SCHEME}://{host}{rest}")
}

/// A site's answer as an HTTP response, with the headers that keep it to itself.
pub fn response(served: Served) -> Response<Vec<u8>> {
  let content_type = HeaderValue::from_str(&served.content_type)
    .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
  let policy = match served.sandboxed {
    true => format!("{POLICY}; {SANDBOX}"),
    false => POLICY.into(),
  };
  Response::builder()
    .status(StatusCode::from_u16(served.status).unwrap_or(StatusCode::BAD_GATEWAY))
    .header(header::CONTENT_TYPE, content_type)
    .header(header::CONTENT_SECURITY_POLICY, policy)
    .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
    .header(header::REFERRER_POLICY, "no-referrer")
    .header(
      header::CACHE_CONTROL,
      if served.immutable {
        "max-age=31536000, immutable"
      } else {
        "no-cache"
      },
    )
    .body(served.body)
    .expect("a valid response")
}

fn read_only() -> Served {
  Served {
    status: 405,
    content_type: "text/plain;charset=utf-8".into(),
    body: b"Sites here are read-only.".to_vec(),
    immutable: false,
    sandboxed: false,
  }
}

/// nisite://<host>/<path>: the site's file, or what a page asks its own origin for (ni-core's serve).
pub async fn respond_site(
  desktop: Option<Arc<Desktop>>,
  request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
  if !matches!(*request.method(), Method::GET | Method::HEAD) {
    return response(read_only());
  }
  let Some(desktop) = desktop else {
    return response(browse::moved("about:blank"));
  };
  response(desktop.ni().serve(&site_url(&request)).await)
}

/// ni://bob.ltc/about.html: on to nisite://bob-ltc/about.html.
pub fn respond_link(
  desktop: Option<Arc<Desktop>>,
  request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
  let link = request.uri().to_string();
  let Some(desktop) = desktop else {
    return response(browse::moved("about:blank"));
  };
  let ni = desktop.ni();
  match browse::location_url(&link, ni.network()) {
    Some(url) => {
      if let browse::Place::Name { name, .. } = browse::Place::parse(&link, ni.network()) {
        ni.remember_host(&name);
      }
      response(browse::moved(&url))
    }
    None => response(Served {
      status: 404,
      content_type: "text/plain;charset=utf-8".into(),
      body: b"That link doesn't go to a name.".to_vec(),
      immutable: false,
      sandboxed: false,
    }),
  }
}

/// A site's page in a frame: nisite://… (http://nisite.<host>/ on Windows only: anywhere else that is the old web).
pub fn is_site(url: &Url) -> bool {
  url.scheme() == SCHEME
    || (cfg!(windows)
      && url.scheme() == "http"
      && url
        .host_str()
        .is_some_and(|h| h.starts_with(&format!("{SCHEME}."))))
}

/// The window's navigation hook, for every frame: the app's own pages, the preview's, and sites' pages go; the old
/// web goes to the system's browser if the person says so; nothing else.
pub fn navigation<R: Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
  if crate::own_page(url) {
    return true;
  }
  if is_site(url) {
    if let Some(desktop) = app.try_state::<Arc<Desktop>>() {
      let site = match url.scheme() {
        "http" => format!(
          "{SCHEME}://{}{}{}",
          url
            .host_str()
            .unwrap_or_default()
            .trim_start_matches(&format!("{SCHEME}.")),
          url.path(),
          url.query().map(|q| format!("?{q}")).unwrap_or_default()
        ),
        _ => url.to_string(),
      };
      if let Some(location) = desktop.ni().location_of(&site) {
        desktop.emit(Event::Page {
          location,
          url: site,
        });
      }
    }
    return true;
  }
  if url.scheme() == LINK_SCHEME {
    return true;
  }
  if bawk_page(url)
    && app.try_state::<crate::Shell>().is_some_and(|s| s.frameless)
    && app
      .try_state::<Arc<Desktop>>()
      .is_some_and(|d| d.ni().network().is_mainnet())
  {
    return true;
  }
  if shell_app(app, url) {
    return true;
  }
  if matches!(url.scheme(), "http" | "https") && ASKS.load(Ordering::SeqCst) {
    old_web(app, url);
  }
  false
}

// The recursive BAWK frame needs the original /content/ pathname. Pin the
// release, not the whole mirror. This never makes a page an IPC or wallet origin.
const BAWK: &str = include_str!("../../ui/src/lib/bawk-ids.txt");

fn bawk_page(url: &Url) -> bool {
  if !url.as_str().starts_with("https://index.noshi.cc/content/") {
    return false;
  }
  let Some(id) = url.path().strip_prefix("/content/") else {
    return false;
  };
  let Some(entry) = BAWK.lines().position(|pin| pin == id) else {
    return false;
  };
  match (entry, url.query()) {
    (_, None) => true,
    (0, Some(query)) => query
      .strip_prefix("n=")
      .map(|n| n.strip_suffix("&from=flock").unwrap_or(n))
      .is_some_and(|n| {
        n.len() <= 4
          && n.bytes().all(|b| b.is_ascii_digit())
          && matches!(n.parse::<u16>(), Ok(1..=1000))
      }),
    (2, Some("picker")) => true,
    (2, Some(query)) => query.strip_prefix("home=") == BAWK.lines().next(),
    _ => false,
  }
}

/// The shell's own app (Shell::app): a page from exactly its origin, in a frame. Anything else on the old web is
/// asked about as ever, and the app's page can never be the window's own (lib.rs, on_page_load).
fn shell_app<R: Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
  let allowed = app.try_state::<crate::Shell>().and_then(|shell| shell.app);
  allowed.is_some_and(|origin| {
    matches!(url.scheme(), "http" | "https") && url.origin().ascii_serialization() == origin
  })
}

/// The old web, from a site: a question, then the system's browser. Debug builds answer it with NI_E2E_OLD_WEB
/// (open or cancel) when it is set, since WebDriver can't press a native dialog's buttons (apps/desktop/e2e); either
/// way nothing is opened, and the question is written to stderr.
fn old_web<R: Runtime>(app: &AppHandle<R>, url: &Url) {
  let now = now_ms();
  if now.saturating_sub(ASKED_AT.load(Ordering::Relaxed)) < ASK_EVERY_MS
    || ASKING.swap(true, Ordering::SeqCst)
  {
    return;
  }
  ASKED_AT.store(now, Ordering::Relaxed);
  let target = url.to_string();
  #[cfg(debug_assertions)]
  if let Ok(answer) = std::env::var("NI_E2E_OLD_WEB") {
    eprintln!("ni-desktop: the old web asked for: {target} (answered {answer}, nothing opened)");
    ASKING.store(false, Ordering::SeqCst);
    return;
  }
  let opener = app.clone();
  app
    .dialog()
    .message(format!(
      "{target}\n\nThat's the old web, outside The New Internet. Open it in your usual browser?"
    ))
    .title("Open in Your Browser?")
    .buttons(MessageDialogButtons::OkCancelCustom(
      "Open".into(),
      "Cancel".into(),
    ))
    .show(move |open| {
      if open {
        let _ = opener.opener().open_url(&target, None::<&str>);
      }
      ASKED_AT.store(now_ms(), Ordering::Relaxed);
      ASKING.store(false, Ordering::SeqCst);
    });
}

#[cfg(test)]
mod tests {
  use {super::*, tauri::http::Request};

  #[test]
  fn bawk_navigation_is_limited_to_the_release() {
    let pages: Vec<_> = BAWK.lines().collect();
    assert_eq!(pages.len(), 1004);
    let base = "https://index.noshi.cc/content/";
    let chat = pages[0];
    let picker = pages[2];
    let allows = |s: &str| bawk_page(&s.parse().unwrap());
    for id in [chat, pages[1], picker, pages[4], pages[1003]] {
      assert!(allows(&format!("{base}{id}")));
    }
    assert!(allows(&format!("{base}{picker}?picker")));
    assert!(allows(&format!("{base}{picker}?home={chat}")));
    assert!(allows(&format!("{base}{chat}?n=81&from=flock")));
    for url in [
      format!("{base}{chat}?n=1001"),
      format!("{base}{chat}?n=1&to=other"),
      format!("{base}{picker}?home=other"),
      format!("{base}{chat}/other"),
      format!("{base}{}i0", "0".repeat(64)),
      format!("http://index.noshi.cc/content/{chat}"),
      format!("https://index.noshi.cc.example/content/{chat}"),
      format!("https://index.noshi.cc@other.example/content/{chat}"),
      format!("https://index.noshi.cc:8123/content/{chat}"),
    ] {
      assert!(!allows(&url), "{url}");
    }
  }

  #[test]
  fn site_urls() {
    assert!(is_site(&"nisite://maya-ltc/".parse().unwrap()));
    // Windows serves the protocol as http://nisite.<host>/; elsewhere that is a host on the old web
    assert_eq!(
      is_site(&"http://nisite.maya-ltc/about.html".parse().unwrap()),
      cfg!(windows)
    );
    for url in [
      "https://nisite.example.com/",
      "nipreview://localhost/preview.html",
      "ni://maya.ltc/",
    ] {
      assert!(!is_site(&url.parse().unwrap()), "{url}");
    }
    let request = |uri: &str| Request::builder().uri(uri).body(Vec::new()).unwrap();
    assert_eq!(
      site_url(&request("nisite://maya-ltc/@2/a.html?x=1")),
      "nisite://maya-ltc/@2/a.html?x=1"
    );
    assert_eq!(
      site_url(&request("http://nisite.maya-ltc/")),
      "nisite://maya-ltc/"
    );
  }

  #[test]
  fn responses_keep_to_their_origin() {
    let served = |content_type: &str| Served {
      status: 200,
      content_type: content_type.into(),
      body: b"<p>hi".to_vec(),
      immutable: false,
      sandboxed: false,
    };
    let response = response(served("text/html"));
    let header = |name| response.headers().get(name).unwrap().to_str().unwrap();
    assert_eq!(header(header::CONTENT_SECURITY_POLICY), POLICY);
    assert_eq!(header(header::X_CONTENT_TYPE_OPTIONS), "nosniff");
    assert_eq!(header(header::CACHE_CONTROL), "no-cache");
    // anything inscribed opens as a page of its own, never in the site's origin
    let inscribed = super::response(Served {
      sandboxed: true,
      immutable: true,
      ..served("text/html")
    });
    let policy = inscribed.headers()[header::CONTENT_SECURITY_POLICY]
      .to_str()
      .unwrap();
    assert!(
      policy.starts_with(POLICY) && policy.ends_with(SANDBOX),
      "{policy}"
    );
    assert_eq!(
      inscribed.headers()[header::CACHE_CONTROL],
      "max-age=31536000, immutable"
    );
    // a content type from the chain that isn't a header value
    let odd = super::response(served("text/html\r\nSet-Cookie: x=1"));
    assert_eq!(
      odd.headers()[header::CONTENT_TYPE],
      "application/octet-stream"
    );
    assert!(odd.headers().get(header::SET_COOKIE).is_none());
  }
}
