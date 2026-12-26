// dist/ klasörünü salt okunur sunar. Yalnızca açılışta listelenen dosyalar verilir (yol kaçışı imkânsız).
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = join(import.meta.dirname, 'dist'), port = Number(process.env.PORT ?? 5320), host = process.env.HOST ?? '127.0.0.1';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const files = new Map();
for (const f of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!f.isFile() || !types[extname(f.name)]) continue;
  const p = join(f.parentPath, f.name), body = readFileSync(p);
  files.set('/' + p.slice(root.length + 1), { body, gz: gzipSync(body), type: types[extname(p)] });
}
files.set('/', files.get('/index.html'));

createServer((req, res) => {
  const f = files.get((req.url ?? '').split('?')[0]);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  if (!f) { res.writeHead(404).end('404'); return; }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  const body = gz ? f.gz : f.body;
  res.writeHead(200, {
    'Content-Type': f.type, 'Content-Length': body.length, Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': req.url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...(gz ? { 'Content-Encoding': 'gzip' } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}).listen(port, host, () => console.log(`http://${host}:${port}`));
