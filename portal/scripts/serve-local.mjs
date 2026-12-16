/**
 * Local preview server for the BUILT site (portal/_site).
 *
 * Unlike `python -m http.server`, this sends
 * `Access-Control-Allow-Origin: *` on every response — required for
 * the giscus widget iframe (origin https://giscus.app) to fetch the
 * theme stylesheets (assets/css/giscus-*.css) from your local
 * origin. Without it the comment box falls back to unthemed Primer
 * styles locally (production GitHub Pages sends CORS headers, so
 * this only affects local testing).
 *
 * Usage (after `node scripts/build-pages.mjs _site`):
 *   node scripts/serve-local.mjs            # http://localhost:8137/
 *   PORT=8080 node scripts/serve-local.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '_site');
const PORT = Number(process.env.PORT || 8137);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

if (!fs.existsSync(ROOT)) {
  console.error(`No built site at ${ROOT} — run: node scripts/build-pages.mjs _site`);
  process.exit(1);
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  let filePath = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  if (url.pathname.endsWith('/')) filePath = path.join(filePath, 'index.html');
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA-style fallback for extensionless pretty URLs is unnecessary
      // (all pages are directory indexes); try <path>/index.html.
      const alt = path.join(filePath, 'index.html');
      fs.stat(alt, (err2, stat2) => {
        if (err2 || !stat2.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
          return;
        }
        serveFile(alt);
      });
      return;
    }
    serveFile(filePath);
  });

  function serveFile(file) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`helix-portal preview: http://localhost:${PORT}/  (LAN: http://<your-lan-ip>:${PORT}/)`);
  console.log('Ctrl+C to stop.');
});
