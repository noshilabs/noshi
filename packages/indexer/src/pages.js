// ni-indexer — the gateway's own pages: what a missing name or page is (what the app says on its no-site pages), a
// webring's list of sites, and the frame host page of a site host. The same words as our ord fork's
// (packages/ord/ord/src/subcommand/server/ni/pages.rs); `<meta name="ni-status">` says which page it is.

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * A page in the gateway's look: gray, centered, a title, a heading and paragraphs (already HTML).
 * @param {string} status the page's ni-status
 * @param {number|null} tip the mirror's height, in the footer
 */
export function page(status, title, heading, paragraphs, tip = null) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="ni-status" content="${status}"><title>${escape(title)}</title></head>
<body bgcolor="#c0c0c0" text="#000000"><center>
<h1>${escape(heading)}</h1>
${paragraphs.map((p) => `<p>${p}</p>\n`).join('')}<hr width="300"><font size="2" face="Courier New">NI gateway${
  tip === null ? '' : ` at block ${tip}`}</font>
</center></body></html>
`;
}

/**
 * Why /ni/<who>[@pin]/<path> serves nothing.
 * @param {{ kind: string, name?: string, owner?: string|null, height?: number, finalHeight?: number }} why from
 *   the browser's missing()
 * @param {string} who as asked
 * @param {{ v?: number, h?: number }} pin
 * @param {string} path
 * @param {string} home the site's front page as linked from here: /ni/<who>/ on a mirror, / on a site host
 */
export function missing(why, who, pin, path, home, tip) {
  // titles and headings are text (page escapes them); paragraphs are HTML
  const w = who;
  const h = escape(home);
  switch (why.kind) {
    case 'free':
      return page('free', `${why.name} is free`, `Nobody lives at ${why.name} yet.`, [
        'It could be yours: your own name on The New Internet, with no yearly fee and a homepage that stays up.',
        `Claim it in The New Internet app, or with <tt>ni name register ${escape(why.name)}</tt>. Nothing is spent until you confirm.`,
      ], tip);
    case 'claimed':
      return page('claimed', `${why.name} was just claimed`, `${why.name} was just claimed.`,
        [`It is final at block ${why.finalHeight}. Its owner hasn't put a site there yet.`], tip);
    case 'no-site':
      return page('no-site', `${why.name}: under construction`, 'Under Construction', [
        `${escape(why.name)} belongs to ${why.owner ? `<tt>${escape(why.owner)}</tt>` : 'someone'} since block ${why.height}, and has no site yet.`,
      ], tip);
    case 'no-version': {
      const heading = pin.h !== undefined ? `${w} had no version at block ${pin.h}.` :
        pin.v !== undefined ? `${w} has no version ${pin.v}.` : `${w} has no version yet.`;
      return page('no-version', `${w}: no such version`, heading, [`<a href="${h}">See the newest version</a>.`], tip);
    }
    case 'no-file':
      return page('no-file', `${w}: page not found`, `There's no page at ${w}/${path}.`,
        [`<a href="${h}">Go to the front page</a>.`], tip);
    case 'not-a-name':
      return page('not-a-name', 'Not a name', "That isn't a name.",
        ['Names look like alice.ltc: a label, a dot and any ending.'], tip);
    default:
      return page('unknown', '404 Not Found', '404 Not Found',
        ['Nothing lives at this address on The New Internet... yet.'], tip);
  }
}

/** A webring's sites, for its List link: [href, member] for each one in it. */
export function ringList(title, sites, tip) {
  const items = `<ol>${sites.map(([href, member]) => `<li><a href="${escape(href)}">${escape(member)}</a></li>`)
    .join('')}</ol>`;
  return page('ring', `${title}: the sites`, `The ${title} webring`,
    [`${sites.length} ${sites.length === 1 ? 'site' : 'sites'} in this ring.`, items], tip);
}

/** The frame host page of a site host (/.ni/frame), its style and its script, as in our ord fork. */
export const FRAME_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>The New Internet</title><link rel="stylesheet" href="/.ni/frame.css">
<script src="/.ni/frame.js" defer></script></head>
<body><iframe id="site" src="/" title="site"></iframe></body></html>
`;
export const FRAME_CSS = 'html,body,iframe{margin:0;border:0;padding:0;width:100%;height:100%;display:block;overflow:hidden}\n';
export const FRAME_JS = `(() => {
  const frame = document.getElementById('site');
  const tell = (message) => window.parent !== window && window.parent.postMessage(message, '*');
  frame.addEventListener('load', () => {
    let doc;
    try { doc = frame.contentDocument; } catch { return; }
    if (!doc) return;
    const where = frame.contentWindow.location;
    tell({ type: 'ni:location', path: where.pathname + where.search + where.hash, title: doc.title });
    doc.addEventListener('click', (event) => {
      const link = event.target.closest && event.target.closest('a[href]');
      if (!link) return;
      const href = link.getAttribute('href');
      const match = /^ni:\\/\\/(.+)$/.exec(href) || /^\\/ni\\/([^/?#]+\\/?.*)$/.exec(href);
      if (!match) return;
      event.preventDefault();
      tell({ type: 'ni:go', to: match[1] });
    });
  });
  window.addEventListener('message', (event) => {
    if (event.source === frame.contentWindow && event.data && event.data.type === 'ni:sign') tell({ type: 'ni:sign' });
  });
})();
`;
