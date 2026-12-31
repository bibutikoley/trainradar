/**
 * Standalone production server: serves the built SPA from dist/ and mounts the live
 * NTES API (same handler as the Vite dev/preview middleware).
 *
 *   npm run build && npm start
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { applyCorsHeaders, createApiHandler } from './server/api.mjs';
import { LiveService } from './server/live-service.mjs';
import { TimetableRefreshService } from './server/timetable-refresh.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

// Load local .env (Node >= 20.12 / 21.7) so server settings work outside the shell.
const envFile = path.join(root, '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    console.error(`[server] could not load .env: ${err instanceof Error ? err.message : err}`);
  }
}

const distDir = path.resolve(process.env.DIST_DIR || path.join(root, 'dist'));
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}
const host = process.env.HOST || '127.0.0.1';

function normalizeBase(value) {
  let base = String(value || '/').trim();
  if (!base || base === '/') return '/';
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}
const basePath = normalizeBase(process.env.VITE_BASE_PATH || process.env.BASE_PATH || '/');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(`No built app found at ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

const timetableCachePath = process.env.TIMETABLE_CACHE_PATH || path.join(root, '.cache/extra-trains.json');
const timetableSeedPath = path.join(root, 'public/data/extra-trains.json');
const service = new LiveService({
  radarDataPath: process.env.RADAR_DATA_PATH || path.join(root, 'public/data/radar.json'),
  cachePath: process.env.LIVE_CACHE_PATH || path.join(root, '.cache/live-state.json'),
  extraTrainNumbersPath: timetableCachePath,
  extraTrainNumbersSeedPath: timetableSeedPath,
}).start();
const timetableRefresh = new TimetableRefreshService({
  radarDataPath: process.env.RADAR_DATA_PATH || path.join(root, 'public/data/radar.json'),
  cachePath: timetableCachePath,
  seedPath: timetableSeedPath,
  onUpdate: (numbers) => service.setExtraTrainNumbers(numbers),
}).start();
const handleApi = createApiHandler(service, { timetableRefresh });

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
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map']);

const gzipAsync = promisify(zlib.gzip);
const pipelineAsync = promisify(pipeline);

function staticHeaders(res, filePath) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  if (path.basename(filePath) === 'index.html') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (filePath.startsWith(path.join(distDir, 'assets') + path.sep)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }
}

async function sendStatic(req, res, filePath, stat) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
  const lastModified = stat.mtime.toUTCString();
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', lastModified);
  staticHeaders(res, filePath);

  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }
  const ifModifiedSince = req.headers['if-modified-since'];
  if (!req.headers['if-none-match'] && ifModifiedSince && Date.parse(ifModifiedSince) >= Math.floor(stat.mtimeMs / 1000) * 1000) {
    res.statusCode = 304;
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', type);

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', stat.size);
    res.end();
    return;
  }

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const canCompress = COMPRESSIBLE.has(ext) && stat.size > 1024;
  const useBr = canCompress && /\bbr\b/.test(acceptEncoding);
  const useGzip = canCompress && !useBr && /\bgzip\b/.test(acceptEncoding);
  if (canCompress) res.setHeader('Vary', 'Accept-Encoding');

  const isAbort = (err) =>
    err && (err.code === 'ERR_STREAM_PREMATURE_CLOSE' || err.code === 'ECONNRESET' || err.code === 'EPIPE');
  if (useBr || useGzip) {
    res.setHeader('Content-Encoding', useBr ? 'br' : 'gzip');
    const stream = fs.createReadStream(filePath);
    const compressor = useBr
      ? zlib.createBrotliCompress({
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
        })
      : zlib.createGzip({ level: 6 });
    try {
      await pipelineAsync(stream, compressor, res);
    } catch (err) {
      stream.destroy();
      res.destroy();
      if (!isAbort(err)) console.error('[server] stream failed:', err);
    }
    return;
  }

  res.setHeader('Content-Length', stat.size);
  try {
    await pipelineAsync(fs.createReadStream(filePath), res);
  } catch (err) {
    res.destroy();
    if (!isAbort(err)) console.error('[server] stream failed:', err);
  }
}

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
      if (basePath !== '/') {
        if (pathname === basePath.slice(0, -1)) {
          res.statusCode = 308;
          res.setHeader('Location', basePath);
          res.end();
          return;
        }
        if (!pathname.startsWith(basePath)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('Not found');
          return;
        }
        pathname = `/${pathname.slice(basePath.length)}`;
      }
      if (pathname === '/' || !path.extname(pathname)) pathname = '/index.html';
      const filePath = path.resolve(distDir, `.${pathname}`);
      if (filePath !== distDir && !filePath.startsWith(`${distDir}${path.sep}`)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }
      let stat;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        stat = null;
      }
      if (!stat || !stat.isFile()) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not found');
        return;
      }
      await sendStatic(req, res, filePath, stat);
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        if (req.url && req.url.startsWith('/api/')) {
          applyCorsHeaders(req, res);
        }
        res.end('Internal server error');
      } else {
        res.end();
      }
      console.error('[server] request failed:', err);
    }
  })();
});

server.on('error', (err) => {
  console.error(`[server] failed to listen on ${host}:${port}: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`TrainRadar → http://${host}:${port}${basePath === '/' ? '' : basePath}`);
});

function shutdown() {
  service.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
