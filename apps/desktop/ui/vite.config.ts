// ni-desktop-ui — Vite: React through esbuild's automatic JSX (no plugin), relative paths so the same build runs in
// Tauri, on the playground under any path, or from a folder, and the CSP meta tag added at build time (the dev
// server injects styles inline, so it runs without one). preview.html, the sandboxed site preview, is made here:
// its script (src/preview/shell.ts) is bundled inline, because in its opaque origin it can't load the app's files.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { defineConfig, type Plugin } from 'vitest/config';
import { cspPolicy } from './csp.mjs';

function csp(): Plugin {
  return {
    name: 'ni-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<!-- csp -->', () => `<meta http-equiv="Content-Security-Policy" content="${cspPolicy()}">`),
  };
}

async function previewHtml(): Promise<string> {
  const out = await esbuild({
    entryPoints: [fileURLToPath(new URL('./src/preview/shell.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
  });
  const code = out.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1');
  const page = await readFile(new URL('./src/preview/preview.html', import.meta.url), 'utf8');
  // A function, so "$&" and friends in the code stay as they are
  return page.replace('<!-- shell -->', () => `<script>${code}</script>`);
}

function previewShell(): Plugin {
  return {
    name: 'ni-preview-shell',
    configureServer(server) {
      server.middlewares.use('/preview.html', (_req, res, next) => {
        previewHtml().then((html) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        }, next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'preview.html', source: await previewHtml() });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [csp(), previewShell()],
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@templates': fileURLToPath(new URL('../../../packages/sites/templates', import.meta.url)),
      // the TLDs ICANN has delegated, as ni-protocol pins them (one list for every implementation)
      '@icann': fileURLToPath(new URL('../../../packages/protocol/src/icann.js', import.meta.url)),
      'ni-protocol': fileURLToPath(new URL('../../../packages/protocol/src/index.js', import.meta.url)),
    },
  },
  server: { fs: { allow: ['.', '../../../packages/sites', '../../../packages/protocol'] } },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      // Libraries ship React Server Components' "use client" markers, which a client bundle ignores anyway
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE') return;
        warn(warning);
      },
      output: {
        manualChunks: (id) => {
          if (id.includes('node_modules/@codemirror') || id.includes('node_modules/@lezer')) return 'editor';
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          // the mock and the network it makes up: the web demo's backend, not the desktop app's
          if (/\/src\/backend\/(mock|fixtures|web|netmock)\.ts$/.test(id)) return 'mock';
          return undefined;
        },
      },
    },
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
