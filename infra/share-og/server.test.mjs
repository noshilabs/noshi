import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSiteCardSvg,
  extractHtmlMeta,
  injectOgTags,
  resolveSiteImage,
  wrapLines,
} from './server.mjs';

test('extractHtmlMeta honors author custom og:* tags and falls back to title/description', () => {
  const custom = extractHtmlMeta(`<!doctype html><html><head>
    <title>Fallback Title</title>
    <meta name="description" content="Fallback desc">
    <meta property="og:title" content="Maya's Studio &amp; Lab">
    <meta property="og:description" content="Hand-built Litecoin pages.">
    <meta property="og:image" content="img/cover.png">
  </head><body></body></html>`);
  assert.equal(custom.ogTitle, "Maya's Studio & Lab");
  assert.equal(custom.ogDescription, 'Hand-built Litecoin pages.');
  assert.equal(custom.ogImage, 'img/cover.png');

  const basic = extractHtmlMeta('<title>Plain Site</title><meta name="description" content="Simple text.">');
  assert.equal(basic.ogTitle, '');
  assert.equal(basic.title, 'Plain Site');
  assert.equal(basic.description, 'Simple text.');
});

test('resolveSiteImage resolves site-relative, /content/, and https images while blocking unsafe schemes', () => {
  assert.equal(
    resolveSiteImage('img/cover.png', 'maya.ltc', 'https://index.noshi.cc'),
    'https://index.noshi.cc/ni/maya.ltc/img/cover.png'
  );
  const id = `${'a'.repeat(64)}i0`;
  assert.equal(
    resolveSiteImage(`/content/${id}`, 'maya.ltc', 'https://index.noshi.cc'),
    `https://index.noshi.cc/content/${id}`
  );
  assert.equal(
    resolveSiteImage('https://cdn.example.com/card.png', 'maya.ltc', 'https://index.noshi.cc'),
    'https://cdn.example.com/card.png'
  );
  assert.equal(resolveSiteImage('javascript:alert(1)', 'maya.ltc', 'https://index.noshi.cc'), null);
  assert.equal(resolveSiteImage('../secret', 'maya.ltc', 'https://index.noshi.cc'), null);
});

test('injectOgTags replaces title, description, and og block with escaped values', () => {
  const base = '<html><head><title>noshi</title><meta name="description" content="old"><!-- og -->OLD<!-- /og --></head></html>';
  const out = injectOgTags(base, {
    title: 'Alice <Studio>',
    description: 'Built "on" Litecoin',
    url: 'https://app.noshi.cc/s/alice.ltc',
    image: 'https://app.noshi.cc/og/site/alice.ltc.png',
  });
  assert.match(out, /<title>Alice &lt;Studio&gt;<\/title>/);
  assert.match(out, /property="og:title" content="Alice &lt;Studio&gt;"/);
  assert.match(out, /property="og:description" content="Built &quot;on&quot; Litecoin"/);
  assert.match(out, /name="twitter:image" content="https:\/\/app\.noshi\.cc\/og\/site\/alice\.ltc\.png"/);
  assert.doesNotMatch(out, /OLD/);
});

test('buildSiteCardSvg produces valid SVG with wrapped headline', () => {
  const lines = wrapLines('A wonderfully long Litecoin site title that wraps cleanly across two lines', 26, 2);
  assert.equal(lines.length, 2);
  const svg = buildSiteCardSvg({
    who: 'alice.ltc',
    title: 'Urania Mirror',
    description: 'Star charts from 1825 on Litecoin',
    badge: 'litecoin · on-chain site',
    publicApp: 'https://app.noshi.cc',
  });
  assert.match(svg, /Urania Mirror/);
  assert.match(svg, /alice\.ltc/);
  assert.match(svg, /app\.noshi\.cc\/s\/alice\.ltc/);
});
