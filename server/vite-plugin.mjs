import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiHandler } from './api.mjs';
import { LiveService } from './live-service.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * Mounts the live NTES API on Vite's dev and preview servers. The polling service is
 * created lazily on the first /api request so builds and plain page loads stay fast.
 */
export function liveApiPlugin(options = {}) {
  let handlerPromise = null;

  const getHandler = () => {
    if (!handlerPromise) {
      handlerPromise = Promise.resolve().then(() => {
        const service = new LiveService({
          radarDataPath: options.radarDataPath || process.env.RADAR_DATA_PATH || path.join(repoRoot, 'public/data/radar.json'),
          cachePath: options.cachePath || process.env.LIVE_CACHE_PATH || path.join(repoRoot, '.cache/live-state.json'),
        });
        service.start();
        return createApiHandler(service);
      });
    }
    return handlerPromise;
  };

  const mount = (middlewares) => {
    middlewares.use((req, res, next) => {
      if (!req.url || !req.url.startsWith('/api/')) return next();
      getHandler()
        .then((handler) => handler(req, res))
        .catch((err) => {
          if (res.headersSent) {
            res.end();
            return;
          }
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Live API middleware failed',
            }),
          );
        });
    });
  };

  return {
    name: 'trainradar-live-api',
    configureServer(server) {
      mount(server.middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}
