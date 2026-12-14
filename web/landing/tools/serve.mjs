// Serves the landing page on this machine: node landing/tools/serve.mjs [port], then open http://localhost:4321/landing/
// It serves all of noshi-web, because the page takes its fonts and brand marks from ../fonts and ../brand. Videos are
// sent in ranges, as Safari needs to play them and every browser needs to seek and loop them.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const ROOT = new URL('../../', import.meta.url).pathname;
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4321);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.json': 'application/json', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/') return res.writeHead(302, { Location: '/landing/' }).end();
  let p = normalize(path).replace(/^(\.\.[/\\])+/, '').replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  const f = join(ROOT, p);
  try {
    let s = await stat(f);
    if (s.isDirectory()) return res.writeHead(301, { Location: path + '/' }).end();
    const type = T[extname(f)] ?? 'application/octet-stream', m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (m && (m[1] || m[2])) {
      // bytes=a-b, bytes=a- or bytes=-n (the last n)
      let a = m[1] ? Number(m[1]) : Math.max(0, s.size - Number(m[2])), b = m[1] && m[2] ? Math.min(Number(m[2]), s.size - 1) : s.size - 1;
      if (a > b || a >= s.size) return res.writeHead(416, { 'Content-Range': `bytes */${s.size}` }).end();
      res.writeHead(206, { 'Content-Type': type, 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${s.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      return req.method === 'HEAD' ? res.end() : createReadStream(f, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': s.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    req.method === 'HEAD' ? res.end() : createReadStream(f).pipe(res);
  }
  catch { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found\n'); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`noshi landing page: http://localhost:${PORT}/landing/`));
