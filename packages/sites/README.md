# sites: the inscribed parts

- `portal/`: The New Internet's homepage, a GeoCities-style portal (directory, What's New!, Go box, webrings). Mirrors serve
  it at `/` through ord's `--homepage`, and it is itself an upgradeable site.
- `router/`: the site root page. It opens its own newest `commit` (via `/r/children`), renders `tree["index.html"]`, and
  honors `?v=n`, `?h=<height>` and `?p=<path>` (see "The router" below). Built and in use.
- `ni-latest/`: a module for other pages: `latest(root)`, `childAt(root, n)`, `selfId()`.
- `templates/`: starter sites for New Site in the app and `noshi site init`, each under 16 KB, with a favicon, a
  description and keywords: `home/` a GeoCities-1997 homepage (starfield tile, beveled box, About Me, a guestbook
  page), `fan/` a fan club, `links/` a page of cool links, `recipes/` a recipe box. A new site's index.html takes the
  site's own title. They don't mention the command line. "Last updated" reads the version's own block (`/r/ni/name/…`,
  `/r/ni/site/<root>`, then `/ni/api/…`) at run time, and stays hidden where no mirror answers; a guestbook page lists `/r/ni/guestbook/<name>`, each signer linked
  to their site, in a box that is hidden until a mirror answers. So on a plain ord gateway (one without The New
  Internet's index) a template shows its pages with no errors and no empty boxes. They have no webring box: the app draws the ring bar, and a commented one is there for people who
  want their own. `crates/ni-core/assets` holds the same files (tools/rust-assets.mjs).

Ported from the project's earlier Bitcoin prototype (not published): its portal, router and `ni-latest.js`, and the
Build page templates. What changes:

- **Versions**: commits are now JSON trees, where the prototype's children were whole pages.
- **React**: the prototype loads React/htm from Bitcoin inscriptions. That works on our mirror through `--proxy`, but plain
  Litecoin gateways can't reach Bitcoin, so inscribe React and htm on Litecoin once (cheap) and the portal works
  everywhere.

## The router

`src/build.js` bundles `router/router.js` and the ni-protocol modules it uses into `router/shell.html`, as one inline
module script: each module in its own function scope, imports turned into destructuring, unused modules and top-level
declarations left out, comments dropped, nothing renamed. The output is the same bytes every time (about 25 KB).

```
npm test                    unit tests: helpers, CSS/srcset rewriting, the bundle (and a run in node:vm), templates
node tools/build.mjs        writes dist/router.html, prints its size and sha256
../wallet/tools/regtest.sh run node test/router.e2e.mjs     a site on regtest, checked in headless Chromium
```

From code: `import { routerHtml, loadTemplate } from 'ni-sites'`. `loadTemplate('home')` returns
`{ [path]: { body, contentType } }`, ready for the wallet's `publishVersion`.

### URLs

The router reads its own id from the URL (`/content/<root>` or `/preview/<root>`), so it works on any ord gateway and
in ord's explorer iframe. It only uses `/content` and `/r/children/<root>/inscriptions[/page]`; the children requests
get a `?cb=` that changes every minute, in case a gateway caches them.

| URL | shows |
| --- | --- |
| `/content/<root>` | HEAD's `index.html` |
| `?p=about.html` | another file; `?p=` or `?p=blog/` is that folder's `index.html` |
| `?v=2&p=about.html` | version 2 (1 is the first valid commit) |
| `?h=3201515` | the newest commit at or below that block height |

A non-HTML file redirects to its `/content/<id>`. A path not in the tree shows a 404 page listing the site's pages; a
missing folder `index.html` shows an "Index of /" listing. No commits yet shows how to publish (`ni site publish
<dir>`), and every failure shows a message in the same gray box, never a blank page. A version that is itself a router
is refused instead of routing forever.

### Rewriting

An HTML file is fetched from `/content/<id>`, rewritten with DOMParser, and written over the router with
`document.open/write/close` (its doctype kept, so quirks-mode pages stay in quirks mode).

- **Attributes**: `a`/`area`/`link` href, `img`/`script`/`iframe`/`frame`/`source`/`video`/`audio`/`track`/`embed`/
  `input` src, `img`/`source` srcset, `video` poster, `object` data, `form` action, `body`/`table`/`td`/`th`
  background, SVG `image`/`use` href and xlink:href, and the URL in `<meta http-equiv=refresh>`.
- **CSS**: `url()` (quoted or not) and `@import "…"` in `<style>` and `style=""`. Stylesheet links to in-tree CSS are
  fetched, rewritten relative to the CSS file's own path, and inlined as `<style>` in the same place with the same
  `media`.
- **Left alone**: any scheme (`https:`, `data:`, `blob:`, `mailto:`…), `/…`, `//…`, `#…`, and anything not in the
  tree (including paths that climb above the root).
- **Relative URLs** resolve against the current file's folder. An in-tree page becomes `?p=<path>` with the current pin,
  its query appended and its `#fragment` kept; any other in-tree file becomes `/content/<id>` (query and fragment
  kept).
- **Injected** before the page's first script: `window.ni = { root, commit, version, path, tree, url(path) }` (`tree`
  holds absolute ids; `version` is null for HEAD and `?h=`, since numbering needs every older child; `url` resolves a
  path like a link would and returns `/content/<id>` or null), plus `fetch` and `XMLHttpRequest.open` shims that map
  relative in-tree URLs to `/content/<id>`. When the tree has `.js`/`.mjs`/`.json` files and the page has module
  scripts, an import map sends `/content/<path>` to `/content/<id>`.

### Limitations

- Scripts that build relative URLs without `fetch`/XHR (`img.src = 'a.gif'`, `new Image()`, `location.href = …`,
  `innerHTML` with links, `new URL(…, location)`) are not rewritten; use `ni.url(path)`.
- ES module relative imports work only as if every module sat at the site root: modules are served from
  `/content/<id>`, so `./x.js` resolves to `/content/x.js`, which the import map sends to the tree's `x.js`. A module
  in a subfolder importing a sibling gets the root's file of that name (or a 404). Pages with their own import map get
  none from the router.
- CSS pulled in by `@import` is linked as `/content/<id>`, not inlined, so its own relative `url()`s don't resolve.
  The same goes for CSS fetched by scripts, and for `url()` inside SVG files.
- Pages run on the gateway's origin with the router's URL: `location.pathname` is the root's, and the path is in
  `?p=`. Fragment links within a page work; the scroll to the URL's `#fragment` is done once after writing.
- `<base href>` in a page is not interpreted, and `%`-encoded relative links never match (tree paths can't hold `%`).
- HEAD's number is not shown (it would cost a read of every older child).
