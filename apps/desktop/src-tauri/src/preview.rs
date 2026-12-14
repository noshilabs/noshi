// The site preview's own origin. Drafts and inscriptions are untrusted HTML, so the preview shell (the interface's
// preview.html) is not served from the app's origin but from this protocol: nipreview://localhost/preview.html
// (http://nipreview.localhost/preview.html on Windows), inside the interface's iframe that is sandboxed without
// allow-same-origin. Its pages run in an opaque origin: they can't reach the window around them, Tauri's IPC (whose
// scripts go into the main frame only, with a key the frames never see) or the app's files. The response's own
// policy repeats preview.html's and sandboxes it again, in case it is ever opened some other way.

use tauri::{
  AppHandle, Runtime,
  http::{Request, Response, StatusCode, header},
};

pub const SCHEME: &str = "nipreview";

/// preview.html's policy (ui/src/preview/preview.html), with `sandbox allow-scripts`: an opaque origin, scripts and
/// inline styles of the draft itself, nothing from the network, no forms, no popups, no top-level navigation.
pub const POLICY: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; \
  style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; frame-src 'self'; form-action 'none'; \
  base-uri 'none'";

pub fn respond<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
  let page = (request.uri().path() == "/preview.html")
    .then(|| app.asset_resolver().get("preview.html".into()))
    .flatten();
  match page {
    Some(page) => Response::builder()
      .status(StatusCode::OK)
      .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
      .header(header::CONTENT_SECURITY_POLICY, POLICY)
      .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
      .header(header::REFERRER_POLICY, "no-referrer")
      .header(header::CACHE_CONTROL, "no-store")
      .body(page.bytes)
      .expect("a valid response"),
    None => Response::builder()
      .status(StatusCode::NOT_FOUND)
      .header(header::CONTENT_TYPE, "text/plain")
      .body(b"Not found".to_vec())
      .expect("a valid response"),
  }
}
