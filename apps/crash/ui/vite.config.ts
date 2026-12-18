// crash-ui — Vite, as the desktop interface builds (apps/desktop/ui/vite.config.ts): React through esbuild's JSX,
// relative paths, the CSP meta tag at build time, and preview.html (the sandboxed site frame) bundled from the desktop
// interface's own shell. Its code comes in as @ni; node_modules is a link to the desktop interface's for now.

import { createHash } from 'node:crypto';
import { archiveReader } from './src/reader';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { defineConfig, type Plugin } from 'vite';
import { cspPolicy, shellApp } from '../../desktop/ui/csp.mjs';

const desktop = (path: string) => fileURLToPath(new URL(`../../desktop/ui/${path}`, import.meta.url));

function csp(): Plugin {
  // Native navigation is gated in sitehost.rs. The web build has no such
  // hook, so restrict its frame destinations in the document policy itself.
  const policy = process.env.VITE_WEB_LIVE === '1'
    ? cspPolicy({ os: 'windows', app: [...shellApp(), 'https://index.noshi.cc/content/'] })
    : cspPolicy({ app: shellApp() });
  return {
    name: 'ni-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<!-- csp -->', () => `<meta http-equiv="Content-Security-Policy" content="${policy}">`),
  };
}

async function previewHtml(): Promise<string> {
  const out = await esbuild({
    entryPoints: [desktop('src/preview/shell.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
  });
  const code = out.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1');
  const page = await readFile(desktop('src/preview/preview.html'), 'utf8');
  return page.replace('<!-- shell -->', () => `<script>${code}</script>`);
}

// The production frame can only read the app's recursive content proxy.
async function readerHtml(origin = 'https://app.noshi.cc'): Promise<string> {
  const template = await readFile(new URL('src/reader.html', import.meta.url), 'utf8');
  const html = template.replaceAll('READER', archiveReader).replaceAll('CONTENT', origin + '/content');
  const script = html.split('<script>')[1]!.split('</script>')[0]!;
  return html.replace('BOOTSTRAP', createHash('sha256').update(script).digest('base64'));
}

function previewShell(): Plugin {
  return {
    name: 'ni-preview-shell',
    configureServer(server) {
      server.middlewares.use('/reader.html', (req, res, next) => {
        if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) return next();
        readerHtml('http://' + req.headers.host).then((html) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        }, next);
      });
      server.middlewares.use('/preview.html', (_req, res, next) => {
        previewHtml().then((html) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        }, next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'reader.html', source: await readerHtml() });
      this.emitFile({ type: 'asset', fileName: 'preview.html', source: await previewHtml() });
    },
  };
}

export default defineConfig({
  // the Arcade's story files (Z-machine, .z3) are kept as they were published and read in as data
  assetsInclude: ['**/*.z3'],
  base: './',
  // the app this build shows from its own address, if any (appframe.tsx): none in the open source
  define: { __CRASH_MARKET__: JSON.stringify(shellApp()[0] ?? '') },
  plugins: [csp(), previewShell()],
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@ni': desktop('src'),
      '@templates': fileURLToPath(new URL('../../../packages/sites/templates', import.meta.url)),
      '@icann': fileURLToPath(new URL('../../../packages/protocol/src/icann.js', import.meta.url)),
      'ni-protocol': fileURLToPath(new URL('../../../packages/protocol/src/index.js', import.meta.url)),
    },
  },
  server: {
    fs: { allow: ['.', '../../desktop/ui', '../../../packages/sites', '../../../packages/protocol'] },
    proxy: {
      '/ni-mirror': { target: process.env.VITE_MIRROR_TARGET ?? 'https://index.noshi.cc', changeOrigin: true, rewrite: (p) => p.replace(/^\/ni-mirror/, '') },
      '/content': { target: process.env.VITE_MIRROR_TARGET ?? 'https://index.noshi.cc', changeOrigin: true },
      '/r': { target: process.env.VITE_MIRROR_TARGET ?? 'https://index.noshi.cc', changeOrigin: true },
      '/ni-btc': { target: process.env.VITE_BTC_TARGET ?? 'https://btc.noshi.cc', changeOrigin: true, rewrite: (p) => p.replace(/^\/ni-btc/, '') },
      '/ni-coins': { target: process.env.VITE_COINS_TARGET ?? 'https://coins.noshi.cc', changeOrigin: true, rewrite: (p) => p.replace(/^\/ni-coins/, '') },
      '/ni-market': { target: process.env.VITE_MARKET_TARGET ?? 'https://market-api.noshi.cc', changeOrigin: true, rewrite: (p) => p.replace(/^\/ni-market/, '') },
      '/ni-netview': { target: process.env.VITE_NETVIEW_TARGET ?? 'https://mempool.noshi.cc', changeOrigin: true, rewrite: (p) => p.replace(/^\/ni-netview/, '') },
    },
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
        warn(warning);
      },
    },
  },
});
