import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { ChartError, createChartService, validateChartRequest } from './irctc-charts.mjs';
import { NTES_SOURCE } from './ntes.mjs';

const gzipAsync = promisify(gzip);

function parsePositiveInt(value, fallback, min, max) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeOrigins(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function resolveCorsOrigin(req, origins) {
  if (origins.length === 0) return null;
  if (origins.includes('*')) return '*';
  const origin = req?.headers?.origin;
  return typeof origin === 'string' && origins.includes(origin) ? origin : null;
}

function setCorsHeaders(res, corsOrigin) {
  if (!corsOrigin) return;
  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

/**
 * Apply CORS headers for a request (used by server/vite error fallbacks too).
 * `CORS_ORIGINS` is a comma-separated allowlist or `*`; empty disables CORS.
 */
export function applyCorsHeaders(req, res, corsOrigins = process.env.CORS_ORIGINS ?? '') {
  const corsOrigin = resolveCorsOrigin(req, normalizeOrigins(corsOrigins));
  setCorsHeaders(res, corsOrigin);
  if (corsOrigin && corsOrigin !== '*') res.setHeader('Vary', 'Origin');
  return Boolean(corsOrigin);
}

function createRateLimiter({ windowMs, generalMax, upstreamMax, globalMax }) {
  const buckets = new Map();
  let globalWindow = -1;
  let globalCount = 0;
  const retryAfterFor = (now) => Math.max(1, Math.ceil(((Math.floor(now / windowMs) + 1) * windowMs - now) / 1000));

  return function check(ip, upstream, now = Date.now()) {
    const window = Math.floor(now / windowMs);
    if (globalWindow !== window) {
      globalWindow = window;
      globalCount = 0;
    }
    globalCount += 1;
    if (globalCount > globalMax) return { allowed: false, retryAfter: retryAfterFor(now) };

    // Lazily drop previous-window buckets so memory stays bounded.
    if (buckets.size > 2048) {
      for (const key of buckets.keys()) {
        if (!key.startsWith(`${window}|`)) buckets.delete(key);
      }
    }
    const key = `${window}|${upstream ? 'u' : 'g'}|${ip}`;
    const count = (buckets.get(key) || 0) + 1;
    buckets.set(key, count);
    const max = upstream ? upstreamMax : generalMax;
    if (count > max) return { allowed: false, retryAfter: retryAfterFor(now) };
    return { allowed: true, retryAfter: 0 };
  };
}

function decodeParam(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

function statusForServiceError(data) {
  if (data.ok) return 200;
  if (data.notRunning) return 404;
  const error = String(data.error || '');
  if (/^(invalid train number|invalid station code|invalid start date)$/i.test(error)) return 400;
  if (/^invalid station code/i.test(error)) return 400;
  return 502;
}

async function sendJson(req, res, status, body, { corsOrigin = null, cacheControl = 'no-store', etag = null } = {}) {
  let payload = JSON.stringify(body);
  let compressed = false;
  const acceptEncoding = String(req?.headers?.['accept-encoding'] ?? '');
  if (payload.length >= 1024 && /\bgzip\b/.test(acceptEncoding)) {
    payload = await gzipAsync(Buffer.from(payload));
    compressed = true;
  }
  res.statusCode = status;
  res.removeHeader?.('ETag');
  setCorsHeaders(res, corsOrigin);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (etag) res.setHeader('ETag', etag);
  if (compressed) res.setHeader('Content-Encoding', 'gzip');
  const vary = [];
  if (compressed) vary.push('Accept-Encoding');
  if (corsOrigin && corsOrigin !== '*') vary.push('Origin');
  if (vary.length > 0) res.setHeader('Vary', vary.join(', '));
  res.end(payload);
}

function sendNotModified(res, { corsOrigin, cacheControl, etag }) {
  res.statusCode = 304;
  setCorsHeaders(res, corsOrigin);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (corsOrigin && corsOrigin !== '*') res.setHeader('Vary', 'Origin');
  res.end();
}

/**
 * Connect-style / Node http API handler. Returns true when the request was handled,
 * false when the path is not an /api/ route (so Vite or static serving can continue).
 */
export function createApiHandler(service, options = {}) {
  const corsOrigins = normalizeOrigins(options.corsOrigins ?? process.env.CORS_ORIGINS ?? '');
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY === '1';
  const rateCheck = createRateLimiter({
    windowMs: 60_000,
    generalMax: parsePositiveInt(options.rateLimitPerMin ?? process.env.API_RATE_LIMIT_PER_MIN, 240, 1, 100_000),
    upstreamMax: parsePositiveInt(
      options.upstreamRateLimitPerMin ?? process.env.API_UPSTREAM_RATE_LIMIT_PER_MIN,
      60,
      1,
      100_000,
    ),
    globalMax: parsePositiveInt(
      options.globalRateLimitPerMin ?? process.env.API_GLOBAL_RATE_LIMIT_PER_MIN,
      1200,
      1,
      1_000_000,
    ),
  });
  const maxUpstreamConcurrent = parsePositiveInt(
    options.upstreamConcurrency ?? process.env.API_UPSTREAM_CONCURRENCY,
    16,
    1,
    256,
  );
  const chartService = options.chartService || createChartService();
  const timetableRefresh = options.timetableRefresh || null;
  let upstreamInFlight = 0;

  const clientIp = (req) => {
    if (trustProxy) {
      const forwarded = req?.headers?.['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
    }
    return req?.socket?.remoteAddress || req?.ip || 'local';
  };

  return async function handleApi(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return false;
    }
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) return false;

    const corsOrigin = resolveCorsOrigin(req, corsOrigins);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      setCorsHeaders(res, corsOrigin);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (corsOrigin && corsOrigin !== '*') res.setHeader('Vary', 'Origin');
      res.removeHeader?.('ETag');
      res.end();
      return true;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      await sendJson(req, res, 405, { ok: false, error: 'Method not allowed' }, { corsOrigin });
      return true;
    }

    const isUpstreamRoute =
      pathname.startsWith('/api/train/') ||
      pathname.startsWith('/api/station/') ||
      pathname.startsWith('/api/chart/') ||
      pathname.startsWith('/api/schedule/');
    if (pathname !== '/api/health') {
      const limit = rateCheck(clientIp(req), isUpstreamRoute);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfter));
        await sendJson(
          req,
          res,
          429,
          { ok: false, error: 'Too many requests; please slow down' },
          { corsOrigin },
        );
        return true;
      }
    }

    try {
      if (pathname === '/api/health') {
        const health = service.health();
        if (timetableRefresh) health.timetableRefresh = timetableRefresh.status();
        await sendJson(req, res, 200, health, { corsOrigin });
        return true;
      }
      if (pathname === '/api/live') {
        await sendJson(req, res, 200, service.snapshot(), { corsOrigin });
        return true;
      }
      if (pathname === '/api/extra-trains') {
        const data = timetableRefresh
          ? timetableRefresh.getData()
          : { source: 'NTES timetable supplement', updatedAt: null, trains: [] };
        await sendJson(req, res, 200, { ok: true, ...data }, { corsOrigin, cacheControl: 'public, max-age=30' });
        return true;
      }
      if (pathname === '/api/schedules') {
        const data = service.getSchedules();
        const etag = `W/"sched-${data.version ?? 0}-${data.count ?? 0}"`;
        const cacheControl = 'public, max-age=30';
        if (req.headers?.['if-none-match'] === etag) {
          sendNotModified(res, { corsOrigin, cacheControl, etag });
          return true;
        }
        await sendJson(req, res, 200, data, { corsOrigin, cacheControl, etag });
        return true;
      }

      const trainMatch = /^\/api\/train\/([^/]+)$/.exec(pathname);
      if (trainMatch) {
        const trainNo = decodeParam(trainMatch[1]);
        if (trainNo === null || !/^\d{1,6}$/.test(trainNo)) {
          await sendJson(req, res, 400, { ok: false, error: 'Invalid train number' }, { corsOrigin });
          return true;
        }
        if (upstreamInFlight >= maxUpstreamConcurrent) {
          res.setHeader('Retry-After', '1');
          await sendJson(req, res, 503, { ok: false, error: 'Server busy; try again shortly' }, { corsOrigin });
          return true;
        }
        upstreamInFlight += 1;
        let data;
        try {
          const startDate = url.searchParams.get('startDate') || undefined;
          data = await service.getTrainRun(trainNo, startDate);
        } finally {
          upstreamInFlight -= 1;
        }
        await sendJson(req, res, statusForServiceError(data), data, { corsOrigin });
        return true;
      }

      const chartMatch = /^\/api\/chart\/([^/]+)$/.exec(pathname);
      if (chartMatch) {
        const trainNo = decodeParam(chartMatch[1]);
        let clean;
        try {
          clean = validateChartRequest({
            trainNo,
            date: url.searchParams.get('date') || undefined,
            boardingStation: url.searchParams.get('boarding') || '',
          });
        } catch (err) {
          const message = err instanceof ChartError ? err.message : 'Invalid chart request';
          await sendJson(req, res, 400, { ok: false, source: 'IRCTC Online Charts', error: message }, { corsOrigin });
          return true;
        }
        if (upstreamInFlight >= maxUpstreamConcurrent) {
          res.setHeader('Retry-After', '1');
          await sendJson(req, res, 503, { ok: false, error: 'Server busy; try again shortly' }, { corsOrigin });
          return true;
        }
        upstreamInFlight += 1;
        try {
          const coach = url.searchParams.get('coach');
          const chart = coach
            ? await chartService.getCoachLayout({
                ...clean,
                coach,
                classCode: url.searchParams.get('cls') || undefined,
              })
            : await chartService.getChart({
                ...clean,
                // Loading every coach's layout is a large upstream fan-out; keep it opt-in.
                includeLayouts: url.searchParams.get('layouts') === '1',
              });
          await sendJson(req, res, 200, { ok: true, ...chart }, { corsOrigin });
        } catch (err) {
          if (err instanceof ChartError) {
            await sendJson(
              req,
              res,
              err.statusCode,
              { ok: false, source: 'IRCTC Online Charts', error: err.message, code: err.code },
              { corsOrigin },
            );
          } else {
            console.error('[api] chart request failed:', err);
            await sendJson(
              req,
              res,
              502,
              { ok: false, source: 'IRCTC Online Charts', error: 'IRCTC chart request failed' },
              { corsOrigin },
            );
          }
        } finally {
          upstreamInFlight -= 1;
        }
        return true;
      }

      const scheduleMatch = /^\/api\/schedule\/([^/]+)$/.exec(pathname);
      if (scheduleMatch) {
        const trainNo = decodeParam(scheduleMatch[1]);
        if (trainNo === null || !/^\d{4,6}$/.test(trainNo)) {
          await sendJson(req, res, 400, { ok: false, error: 'Invalid train number' }, { corsOrigin });
          return true;
        }
        if (!timetableRefresh) {
          await sendJson(req, res, 503, { ok: false, error: 'Train schedule lookup unavailable' }, { corsOrigin });
          return true;
        }
        if (upstreamInFlight >= maxUpstreamConcurrent) {
          res.setHeader('Retry-After', '1');
          await sendJson(req, res, 503, { ok: false, error: 'Server busy; try again shortly' }, { corsOrigin });
          return true;
        }
        upstreamInFlight += 1;
        try {
          const data = await timetableRefresh.getTrainSchedule(trainNo);
          await sendJson(req, res, data.ok ? 200 : 502, data, { corsOrigin });
        } finally {
          upstreamInFlight -= 1;
        }
        return true;
      }

      const stationMatch = /^\/api\/station\/([^/]+)$/.exec(pathname);
      if (stationMatch) {
        const code = decodeParam(stationMatch[1]);
        if (code === null || !/^[A-Za-z0-9]{1,10}$/.test(code)) {
          await sendJson(req, res, 400, { ok: false, error: 'Invalid station code' }, { corsOrigin });
          return true;
        }
        if (upstreamInFlight >= maxUpstreamConcurrent) {
          res.setHeader('Retry-After', '1');
          await sendJson(req, res, 503, { ok: false, error: 'Server busy; try again shortly' }, { corsOrigin });
          return true;
        }
        upstreamInFlight += 1;
        let data;
        try {
          const hours = url.searchParams.get('hours') || '4';
          const name = url.searchParams.get('name') || '';
          data = await service.getStationBoard(code, hours, name);
        } finally {
          upstreamInFlight -= 1;
        }
        await sendJson(req, res, statusForServiceError(data), data, { corsOrigin });
        return true;
      }

      await sendJson(req, res, 404, { ok: false, error: 'Unknown API route' }, { corsOrigin });
      return true;
    } catch (err) {
      console.error('[api] request failed:', err);
      await sendJson(
        req,
        res,
        502,
        { ok: false, source: NTES_SOURCE, error: 'Upstream NTES request failed' },
        { corsOrigin },
      );
      return true;
    }
  };
}
