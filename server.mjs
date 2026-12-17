/**
 * Standalone production server: serves the built SPA from dist/ and mounts the live
 * NTES API (same handler as the Vite dev/preview middleware).
 *
 *   npm run build && npm start
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiHandler } from './server/api.mjs';
import { LiveService } from './server/live-service.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(process.env.DIST_DIR || path.join(root, 'dist'));
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(`No built app found at ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

const service = new LiveService({
  radarDataPath: process.env.RADAR_DATA_PATH || path.join(root, 'public/data/radar.json'),
  cachePath: process.env.LIVE_CACHE_PATH || path.join(root, '.cache/live-state.json'),
}).start();
const handleApi = createApiHandler(service);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  void (async () => {
    try {
      if (req.url && req.url.startsWith('/api/')) {
        const handled = await handleApi(req, res);
        if (handled) return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.end('Method not allowed');
        return;
      }
      const url = new URL(req.url || '/', 'http://localhost');
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        res.statusCode = 400;
        res.end('Bad request');
        return;
      }
      if (pathname === '/' || !path.extname(pathname)) pathname = '/index.html';
      const filePath = path.resolve(distDir, `.${pathname}`);
      if (filePath !== distDir && !filePath.startsWith(`${distDir}${path.sep}`)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }
      fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Not found');
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream');
        res.setHeader('Content-Length', stat.size);
        res.setHeader(
          'Cache-Control',
          path.basename(filePath) === 'index.html' ? 'no-cache' : 'public, max-age=3600',
        );
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(filePath).pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Internal server error');
      } else {
        res.end();
      }
      console.error('[server] request failed:', err);
    }
  })();
});

server.listen(port, host, () => {
  console.log(`TrainRadar → http://${host}:${port}`);
});

function shutdown() {
  service.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
