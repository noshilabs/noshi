// ni-desktop-ui — the Content-Security-Policy, in one place: the build writes it into index.html as a meta tag, the
// screenshot server sends it as a header, and tauri.conf.json (tauri.windows.conf.json on Windows) takes the same
// directives, which Tauri sends as the header of the app's page.
//
// Nothing inline runs: scripts and stylesheets are the app's own files. Styles set from script go through the CSSOM
// (React's style prop, CodeMirror in a shadow root with constructed stylesheets), which the policy doesn't govern.
// The one exception is the code editor's `tab-size` attribute, allowed by its exact value ('unsafe-hashes').
// public/preview.html, the sandboxed site preview, has a policy of its own.
//
// In the desktop app (apps/desktop/src-tauri) the same build also talks to the Rust side over Tauri's IPC, frames the
// preview from an origin of its own (its nipreview protocol), and frames each site from its own origin (nisite:, with
// ni: links to names: sitehost.rs), so the policy names them; on the web nothing uses them. On Windows Tauri serves
// each protocol as http://<name>.localhost.
//
// The frames' own navigations are held to frame-src too, so a site's link to the old web must pass it to reach the
// window's navigation hook, which asks before opening it in the system's browser and never loads it in the frame.
// That hook sees frames' navigations on macOS and Linux only (wry listens to the main frame's alone on Windows), so
// http: and https: are in frame-src there and not on Windows, where an old-web link in a site is simply refused.
// frame-ancestors 'none' keeps the app's page out of any frame, a site's included; a meta tag can't carry it (browsers
// ignore it there and say so), so it goes in the headers only. Several policies all apply: the meta tag is the widest,
// and each header narrows it.

import { createHash } from 'node:crypto';

/** The editor's tab width (src/ui/CodeEditor.tsx sets the same), so its style attribute can be allowed by hash. */
export const EDITOR_TAB_SIZE = 2;

const hash = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** Tauri's IPC, which the desktop app's commands go through. */
export const DESKTOP_IPC = ['ipc://localhost', 'http://ipc.localhost'];

/** The desktop app's preview origin (src-tauri/src/preview.rs): untrusted drafts never share the app's. */
export const DESKTOP_PREVIEW = ['nipreview://localhost', 'http://nipreview.localhost'];

/** Each site in its own origin on the desktop (nisite://<host>/), and links to names (ni://bob.ltc/): sitehost.rs. */
export const DESKTOP_SITES = ['nisite:', 'ni:'];

/**
 * The app a build of noshi shows from its own address (CRASH_MARKET_ORIGIN, an exact https origin; or a local one
 * while developing), which its frames may load: none in the open source. Only noshi's build passes it to the policy
 * (`app`), so the desktop app's is the same whatever is set.
 * @returns {string[]}
 */
export function shellApp(origin = process.env.CRASH_MARKET_ORIGIN ?? '') {
  try {
    const url = new URL(origin);
    const local = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
    return url.origin === origin && (url.protocol === 'https:' || local) ? [origin] : [];
  } catch {
    return [];
  }
}

/** The old web, which a site's frame may only try to go to where the navigation hook sees it (macOS and Linux). */
export const OLD_WEB = ['http:', 'https:'];

/**
 * @param {{ os?: 'any' | 'windows', header?: boolean, app?: string[] }} [opts] `os`: windows leaves the old web out of frame-src;
 *   `header`: the policy as a header, with frame-ancestors (a meta tag can't carry it)
 * @returns {Record<string, string[]>}
 */
export function cspDirectives({ os = 'any', header = false, app = [] } = {}) {
  return {
    'default-src': ["'none'"],
    'script-src': ["'self'"],
    'style-src': ["'self'", "'unsafe-hashes'", hash(`tab-size: ${EDITOR_TAB_SIZE}`),
      hash(`-moz-tab-size: ${EDITOR_TAB_SIZE}`)],
    'font-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    // sound and video as images are: from what the app fetched itself (a file's bytes, made a blob), never a URL
    'media-src': ["'self'", 'data:', 'blob:'],
    'connect-src': ["'self'", ...DESKTOP_IPC],
    'frame-src': ["'self'", ...DESKTOP_PREVIEW, ...DESKTOP_SITES, ...app, ...(os === 'windows' ? [] : OLD_WEB)],
    'manifest-src': ["'self'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
    ...(header ? { 'frame-ancestors': ["'none'"] } : {}),
  };
}

/**
 * The policy as one value: the meta tag's by default, a header's with `header`.
 * @param {{ os?: 'any' | 'windows', header?: boolean, app?: string[] }} [opts]
 */
export function cspPolicy(opts = {}) {
  return Object.entries(cspDirectives(opts)).map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
}
