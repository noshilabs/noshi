// crash-ui — what the benches share: the production build (npm run build) served from dist/, and the installed
// Chrome on the real GPU. NI_PLAYWRIGHT names playwright-core where it isn't on the path.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

/** Serves dist/ on a free local port: its address (with `query`, as `?cold`), and how to stop it. */
export async function serve(query = '') {
  const server = createServer(async (req, res) => {
    let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '');
    if (!path || path.endsWith('/')) path += 'index.html';
    const file = join(DIST, path);
    try {
      if (!file.startsWith(DIST) || !(await stat(file)).isFile()) throw new Error('not a file');
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}/${query}`, close: () => server.close() };
}

/** The installed Chrome, drawing on the real GPU as the app would. */
export async function chrome() {
  const { chromium } = await import(process.env.NI_PLAYWRIGHT ?? 'playwright-core');
  return chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
}

export const VIEW = { width: 1280, height: 792 };
