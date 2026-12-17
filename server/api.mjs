import { NTES_SOURCE } from './ntes.mjs';

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.removeHeader?.('ETag');
  res.end(text);
}

/**
 * Connect-style / Node http API handler. Returns true when the request was handled,
 * false when the path is not an /api/ route (so Vite or static serving can continue).
 */
export function createApiHandler(service) {
  return async function handleApi(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return false;
    }
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) return false;

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      res.end();
      return true;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return true;
    }

    try {
      if (pathname === '/api/health') {
        sendJson(res, 200, service.health());
        return true;
      }
      if (pathname === '/api/live') {
        sendJson(res, 200, service.snapshot());
        return true;
      }
      if (pathname === '/api/schedules') {
        sendJson(res, 200, service.getSchedules());
        return true;
      }

      const trainMatch = /^\/api\/train\/([^/]+)$/.exec(pathname);
      if (trainMatch) {
        const trainNo = decodeURIComponent(trainMatch[1]);
        const startDate = url.searchParams.get('startDate') || undefined;
        const data = await service.getTrainRun(trainNo, startDate);
        const status = data.ok ? 200 : data.notRunning ? 404 : 502;
        sendJson(res, status, data);
        return true;
      }

      const stationMatch = /^\/api\/station\/([^/]+)$/.exec(pathname);
      if (stationMatch) {
        const code = decodeURIComponent(stationMatch[1]);
        const hours = url.searchParams.get('hours') || '4';
        const name = url.searchParams.get('name') || '';
        const data = await service.getStationBoard(code, hours, name);
        const status = data.ok ? 200 : /invalid station code/i.test(String(data.error || '')) ? 404 : 502;
        sendJson(res, status, data);
        return true;
      }

      sendJson(res, 404, { ok: false, error: 'Unknown API route' });
      return true;
    } catch (err) {
      sendJson(res, 502, {
        ok: false,
        source: NTES_SOURCE,
        error: err instanceof Error ? err.message : 'Upstream NTES request failed',
      });
      return true;
    }
  };
}
