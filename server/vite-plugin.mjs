import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyCorsHeaders, createApiHandler } from './api.mjs';
import { LiveService } from './live-service.mjs';
import { TimetableRefreshService } from './timetable-refresh.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * Mounts the live NTES API on Vite's dev and preview servers. The polling service is
 * created lazily on the first /api request so builds and plain page loads stay fast.
 */
export function liveApiPlugin(options = {}) {
  let handlerPromise = null;
  let serviceInstance = null;
  let refreshInstance = null;

  const getHandler = () => {
    if (!handlerPromise) {
      handlerPromise = Promise.resolve().then(() => {
        const radarDataPath =
          options.radarDataPath || process.env.RADAR_DATA_PATH || path.join(repoRoot, 'public/data/radar.json');
        const timetableCachePath =
          process.env.TIMETABLE_CACHE_PATH || path.join(repoRoot, '.cache/extra-trains.json');
        const timetableSeedPath = path.join(repoRoot, 'public/data/extra-trains.json');
        const service = new LiveService({
          radarDataPath,
          cachePath: options.cachePath || process.env.LIVE_CACHE_PATH || path.join(repoRoot, '.cache/live-state.json'),
          extraTrainNumbersPath: timetableCachePath,
          extraTrainNumbersSeedPath: timetableSeedPath,
        });
        service.start();
        if (service.state.fatalError) {
          service.stop();
          throw new Error('Live service failed to start (check RADAR_DATA_PATH)');
        }
        serviceInstance = service;
        refreshInstance = new TimetableRefreshService({
          radarDataPath,
          cachePath: timetableCachePath,
          seedPath: timetableSeedPath,
          onUpdate: (numbers) => service.setExtraTrainNumbers(numbers),
        }).start();
        return createApiHandler(service, { timetableRefresh: refreshInstance });
      });
      // Allow a later request to retry service creation if startup failed.
      handlerPromise.catch(() => {
        handlerPromise = null;
      });
    }
    return handlerPromise;
  };

  const stopService = () => {
    refreshInstance?.stop();
    refreshInstance = null;
    serviceInstance?.stop();
    serviceInstance = null;
    handlerPromise = null;
  };

  const mount = (middlewares) => {
    middlewares.use((req, res, next) => {
      if (!req.url || !req.url.startsWith('/api/')) return next();
      getHandler()
        .then((handler) => handler(req, res))
        .catch((err) => {
          console.error('[live-api] middleware failed:', err);
          if (res.headersSent) {
            res.end();
            return;
          }
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          applyCorsHeaders(req, res);
          res.end(JSON.stringify({ ok: false, error: 'Live API middleware failed' }));
        });
    });
  };

  return {
    name: 'trainradar-live-api',
    configureServer(server) {
      mount(server.middlewares);
      server.httpServer?.once('close', stopService);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
      server.httpServer?.once('close', stopService);
    },
  };
}
