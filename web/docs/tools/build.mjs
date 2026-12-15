// Builds noshi's docs: every page in docs/src/*.md, in the order docs/src/nav.json gives, becomes a static page at
// docs/<slug>/index.html (the first page is docs/index.html), with the sidebar, an "on this page" list, previous and
// next, and docs/search.json for the search box. No dependencies: the Markdown it reads is the small part the pages use.
//
//   node docs/tools/build.mjs            then   node landing/tools/serve.mjs   and open http://localhost:4321/docs/
//
// A page starts with its title and summary between --- lines. In the body, besides the usual Markdown:
//   ![alt](img/x.webp "caption")   a screenshot in a frame, with its caption under it
//   > [!NOTE] / [!TIP] / [!WARNING]   a call-out box
//   ```terminal                    a terminal, dark; lines starting "$ " are what you type
//   {{steps}} … {{/steps}}         an ordered list drawn as numbered steps
//   [text](other-page) [text](other-page#part)   links to pages by slug, made relative here
//   Lines starting with < are HTML, passed through.

import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const DOCS = new URL('../', import.meta.url).pathname;
const SRC = join(DOCS, 'src');
const nav = JSON.parse(await readFile(join(SRC, 'nav.json'), 'utf8'));
const slugs = nav.flatMap(g => g.pages);

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const idOf = s => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---------------------------------------------------------------- pages

const pages = {};
for (const slug of slugs) {
  const raw = await readFile(join(SRC, `${slug}.md`), 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n/.exec(raw);
  if (!m) throw new Error(`${slug}.md: no --- header`);
  const meta = Object.fromEntries(m[1].split('\n').map(l => l.split(/:\s(.*)/s).slice(0, 2)).map(([k, v]) => [k.trim(), v.trim()]));
  pages[slug] = { slug, ...meta, body: raw.slice(m[0].length) };
}
const unused = (await readdir(SRC)).filter(f => f.endsWith('.md') && !slugs.includes(f.slice(0, -3)));
if (unused.length) console.warn('not in nav.json:', unused.join(', '));

// ---------------------------------------------------------------- Markdown, the part the pages use

function inline(s, ctx) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(esc(c)) - 1}\u0000`);
  s = s.replace(/(<[a-z/][^>]*>)|([^<]+)/gi, (_, tag, text) => tag ?? esc(text).replace(/&quot;/g, '"'));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${ctx.root}${src}" alt="${alt}" loading="lazy" />`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, to) => `<a href="${ctx.link(to)}"${/^https?:/.test(to) ? ' rel="noopener"' : ''}>${text}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  s = s.replace(/ -- /g, ' – ');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

function markdown(src, ctx) {
  const lines = src.replace(/\r/g, '').split('\n'), out = [], toc = [];
  let i = 0;
  const para = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join(' '), ctx)}</p>`); para.length = 0; };
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { flush(); i++; continue; }
    // fenced code: ```terminal is a terminal, anything else a plain block
    if (l.startsWith('```')) {
      flush();
      const kind = l.slice(3).trim(), body = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) body.push(lines[i]);
      i++;
      if (kind === 'terminal') {
        const html = body.map(b => b.startsWith('$ ') ? `<span class="t-in"><span class="t-ps" aria-hidden="true">$ </span>${esc(b.slice(2))}</span>` : esc(b)).join('\n');
        out.push(`<div class="term"><div class="term__bar" aria-hidden="true"><i></i><i></i><i></i></div><pre><code>${html}</code></pre></div>`);
      } else out.push(`<pre class="code"><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{2,3})\s+(.*)$/.exec(l);
    if (h) {
      flush();
      const level = h[1].length, html = inline(h[2], ctx), id = idOf(h[2]);
      if (level === 2 || level === 3) toc.push({ level, id, text: html.replace(/<[^>]+>/g, '') });
      out.push(`<h${level} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${html}</h${level}>`);
      i++; continue;
    }
    // a screenshot on a line of its own, with its caption
    const fig = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/.exec(l.trim());
    if (fig) {
      flush();
      out.push(`<figure class="shot"><img src="${ctx.root}${fig[2]}" alt="${esc(fig[1])}" loading="lazy" />${fig[3] ? `<figcaption>${inline(fig[3], ctx)}</figcaption>` : ''}</figure>`);
      i++; continue;
    }
    if (l.startsWith('>')) {
      flush();
      const body = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) body.push(lines[i].replace(/^>\s?/, ''));
      const kind = /^\[!(NOTE|TIP|WARNING)\]\s*/.exec(body[0]);
      if (kind) body[0] = body[0].slice(kind[0].length);
      const label = { NOTE: 'Note', TIP: 'Tip', WARNING: 'Careful' }[kind?.[1]];
      out.push(`<aside class="callout callout--${(kind?.[1] ?? 'note').toLowerCase()}">${label ? `<strong class="callout__label">${label}</strong>` : ''}${markdown(body.join('\n'), ctx).html}</aside>`);
      continue;
    }
    if (l.trim() === '{{steps}}') { flush(); out.push('<div class="steps">'); i++; continue; }
    if (l.trim() === '{{/steps}}') { flush(); out.push('</div>'); i++; continue; }
    // lists, one level, with continuation lines indented
    const li = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(l);
    if (li && !li[1]) {
      flush();
      const ordered = /\d/.test(li[2]), items = [];
      while (i < lines.length) {
        const m = /^([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m && /\d/.test(m[1]) === ordered) { items.push([m[2]]); i++; continue; }
        if (items.length && /^\s{2,}\S/.test(lines[i])) { items.at(-1).push(lines[i]); i++; continue; }
        // a blank line inside an item (before a picture or a second paragraph) keeps the list going
        if (items.length && !lines[i].trim()) {
          let j = i; while (j < lines.length && !lines[j].trim()) j++;
          const nx = lines[j] ?? '', item = /^([-*]|\d+\.)\s+/.exec(nx);
          if (/^\s{2,}\S/.test(nx)) { items.at(-1).push(''); i = j; continue; }
          if (item && /\d/.test(item[1]) === ordered) { i = j; continue; }
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map(it => {
        const [first, ...rest] = it, more = rest.map(r => r.replace(/^\s{2,4}/, ''));
        return `<li>${more.length ? markdown([first, ...more].join('\n'), ctx).html : inline(first, ctx)}</li>`;
      }).join('')}</${tag}>`);
      continue;
    }
    if (l.startsWith('|')) {
      flush();
      const rows = [];
      for (; i < lines.length && lines[i].startsWith('|'); i++) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      const [head, , ...body] = rows;
      out.push(`<div class="table"><table><thead><tr>${head.map(c => `<th>${inline(c, ctx)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c, ctx)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (l.startsWith('<')) { flush(); out.push(l); i++; continue; }
    para.push(l.trim()); i++;
  }
  flush();
  return { html: out.join('\n'), toc };
}

// ---------------------------------------------------------------- the page around it

const SVG = await readFile(join(DOCS, 'tools/symbols.svg'), 'utf8');
const where = slug => (slug === slugs[0] ? '' : `${slug}/`);

function render(page) {
  const depth = page.slug === slugs[0] ? 0 : 1, root = '../'.repeat(depth);
  const link = to => {
    if (/^(https?:|mailto:|#)/.test(to)) return to;
    if (to.startsWith('/')) return `${root}..${to}`;
    const [slug, hash] = to.split('#');
    if (!slugs.includes(slug)) throw new Error(`${page.slug}: link to an unknown page "${slug}"`);
    return `${root}${where(slug)}${hash ? `#${hash}` : ''}`;
  };
  const ctx = { root, link };
  const { html, toc } = markdown(page.body, ctx);
  const at = slugs.indexOf(page.slug), prev = pages[slugs[at - 1]], next = pages[slugs[at + 1]];
  const group = nav.find(g => g.pages.includes(page.slug));
  const side = nav.map(g => `<div class="side__group"><p class="side__head">${esc(g.group)}</p><ul>${g.pages.map(s =>
    `<li><a href="${root}${where(s)}"${s === page.slug ? ' aria-current="page"' : ''}>${esc(pages[s].nav ?? pages[s].title)}</a></li>`).join('')}</ul></div>`).join('');
  const onThis = toc.length > 1 ? `<nav class="toc" aria-label="On this page"><p class="toc__head">On this page</p><ul>${toc.map(t =>
    `<li class="toc--${t.level}"><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ul></nav>` : '<div class="toc"></div>';
  const pager = `<nav class="pager" aria-label="Previous and next">${prev ? `<a class="pager__prev" href="${root}${where(prev.slug)}"><span>Previous</span>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a class="pager__next" href="${root}${where(next.slug)}"><span>Next</span>${esc(next.title)}</a>` : '<span></span>'}</nav>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(page.title)} · noshi docs</title>
  <meta name="description" content="${esc(page.description ?? '')}" />
  <meta property="og:site_name" content="noshi docs" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://docs.noshi.cc/${where(page.slug)}" />
  <meta property="og:title" content="${esc(page.title)} · noshi docs" />
  <meta property="og:description" content="${esc(page.description ?? 'Documentation for the noshi Litecoin ecosystem.')}" />
  <meta property="og:image" content="https://docs.noshi.cc/og.png" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(page.title)} · noshi docs" />
  <meta name="twitter:description" content="${esc(page.description ?? 'Documentation for the noshi Litecoin ecosystem.')}" />
  <meta name="twitter:image" content="https://docs.noshi.cc/og.png" />
  <link rel="icon" href="${root}../brand/icon_n_black.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="${root}../fonts/fonts.css" />
  <link rel="stylesheet" href="${root}docs.css" />
</head>
<body data-root="${root}">
  <a class="skip" href="#content">Skip to the page</a>
  <header class="bar">
    <button class="bar__menu" type="button" aria-label="Pages" aria-expanded="false" aria-controls="side"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" /></svg></button>
    <a class="bar__brand" href="https://noshi.cc/"><span class="tile" aria-hidden="true"><svg viewBox="0 0 600 606"><use href="#n" /></svg></span>noshi</a>
    <a class="bar__docs" href="${root}">Docs</a>
    <button class="bar__search" type="button" aria-haspopup="dialog"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg><span>Search the docs</span><kbd>⌘K</kbd></button>
    <nav class="bar__links" aria-label="noshi">
      <a href="https://noshi.cc/">Home</a>
      <a href="https://app.noshi.cc/">Web App</a>
      <a href="https://app.noshi.cc/#/inscribe">Inscribe</a>
      <a href="https://github.com/noshilabs" target="_blank" rel="noopener">GitHub</a>
      <a class="bar__pill" href="https://wallet.noshi.cc/">Get Wallet</a>
    </nav>
  </header>
  <div class="frame">
    <aside class="side" id="side" aria-label="Pages"><nav>${side}</nav></aside>
    <main class="page" id="content">
      <article>
        <p class="page__group">${esc(group.group)}</p>
        <h1>${esc(page.title)}</h1>
        ${page.description ? `<p class="page__lede">${inline(page.description, ctx)}</p>` : ''}
${html}
      </article>
      ${pager}
      <footer class="page__foot"><span>noshi docs</span><span>Screenshots show noshi on its built-in demo network.</span></footer>
    </main>
    ${onThis}
  </div>
  <div class="find" role="dialog" aria-modal="true" aria-label="Search the docs" hidden>
    <div class="find__box">
      <label class="find__field"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg><input type="search" placeholder="Search the docs" autocomplete="off" spellcheck="false" aria-controls="find-list" /><kbd>esc</kbd></label>
      <ul class="find__list" id="find-list" role="listbox"></ul>
    </div>
  </div>
  <svg width="0" height="0" style="position:absolute" aria-hidden="true">${SVG}</svg>
  <script src="${root}docs.js" defer></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- write

const search = [];
for (const slug of slugs) {
  const page = pages[slug], dir = slug === slugs[0] ? DOCS : join(DOCS, slug);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'index.html'), render(page));
  // what the search box looks through: the page, and each of its parts with the words under it
  const parts = page.body.split(/^(?=##\s)/m);
  const plain = s => s.replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>|[*`>#|]|\{\{\/?steps\}\}|\[!(NOTE|TIP|WARNING)\]/g, ' ').replace(/\s+/g, ' ').trim();
  search.push({ url: where(slug), title: page.title, group: nav.find(g => g.pages.includes(slug)).group, text: plain(`${page.description ?? ''} ${parts[0]}`).slice(0, 600) });
  for (const p of parts.slice(1)) {
    const head = /^#{2,3}\s+(.*)/.exec(p)[1];
    search.push({ url: `${where(slug)}#${idOf(head)}`, title: head.replace(/[`*]/g, ''), page: page.title, text: plain(p.replace(/^.*\n/, '')).slice(0, 400) });
  }
}
await writeFile(join(DOCS, 'search.json'), JSON.stringify(search));
// pages that left nav.json leave their folders behind: take those away
for (const d of await readdir(DOCS, { withFileTypes: true }))
  if (d.isDirectory() && !['src', 'img', 'tools'].includes(d.name) && !slugs.includes(d.name)) await rm(join(DOCS, d.name), { recursive: true });
console.log(`docs: ${slugs.length} pages, ${search.length} search entries`);
