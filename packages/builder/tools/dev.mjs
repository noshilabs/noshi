// A local look at the builder against a live playground: serves a build of this folder and passes every other GET
// to the playground, so the page has one origin (its CSP allows only 'self') and shows the playground's real names,
// sites and coins. POSTs (faucet, sending) are refused unless --allow-post is given, so nothing is sent by accident.
//   node tools/build.mjs --config <dev config> --out <dir>
//   node tools/dev.mjs [--dist <dir>] [--upstream https://play.noshi.cc] [--port 4330] [--allow-post]
//     [--gifs <raregifs selects/ folder>]   adds the GIF shelf (tools/gifshelf.mjs)

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadShelf, serveShelf } from './gifshelf.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const { values: args } = parseArgs({ options: {
  dist: { type: 'string', default: `${HERE}dist` },
  upstream: { type: 'string', default: 'https://play.noshi.cc' },
  port: { type: 'string', default: '4330' },
  'allow-post': { type: 'boolean', default: false },
  gifs: { type: 'string' },
} });
const shelf = args.gifs ? await loadShelf(args.gifs) : null;
const upstream = args.upstream.replace(/\/+$/, '');
const TYPES = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css',
  '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
// The builder's own files; everything else is the playground's
const OWN = new Set(['/', '/index.html', '/app.js', '/style.css', '/preview.html', '/parts.json', '/config.json',
  '/inter.woff2']);

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://dev.invalid').pathname;
  try {
    if (path.startsWith('/gifs/') && req.method === 'GET') {
      if (shelf && (await serveShelf(shelf, req, res))) return;
      res.writeHead(404).end();
      return;
    }
    if (OWN.has(path) && req.method === 'GET') {
      const file = normalize(join(args.dist, path === '/' ? 'index.html' : path));
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store' });
      return res.end(body);
    }
    if (!['GET', 'HEAD'].includes(req.method) && !args['allow-post']) {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'the local preview sends nothing (start it with --allow-post)' }));
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const up = await fetch(upstream + req.url, { method: req.method,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      headers: { Accept: req.headers.accept ?? '*/*', 'Content-Type': req.headers['content-type'] ?? 'text/plain' } });
    const headers = { 'Content-Type': up.headers.get('content-type') ?? 'application/octet-stream' };
    res.writeHead(up.status, headers);
    res.end(Buffer.from(await up.arrayBuffer()));
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
}).listen(Number(args.port), '127.0.0.1', () => {
  const mode = args['allow-post'] ? '' : ', read only';
  console.log(`builder: http://localhost:${args.port}/  (data from ${upstream}${mode})`);
  if (shelf) console.log(`GIF shelf: ${shelf.gifs.length} GIFs from ${args.gifs}`);
});
