import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { applyCorsHeaders, createApiHandler } from './api.mjs';
import { ChartError } from './irctc-charts.mjs';

function mockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headersSent: false,
    body: undefined,
    headers,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    removeHeader(name) {
      delete headers[name.toLowerCase()];
    },
    end(body) {
      this.body = body;
      this.headersSent = true;
    },
  };
}

const service = {
  health: () => ({ ok: true, service: 'test' }),
  snapshot: () => ({ ok: true, trains: [] }),
  getSchedules: () => ({ ok: true, version: 7, count: 2, schedules: {} }),
  getTrainRun: async (trainNo, startDate) => {
    if (startDate === '99-Zzz-9999') return { ok: false, error: 'Invalid start date' };
    if (trainNo === '99999') return { ok: false, error: 'upstream down' };
    if (trainNo === '88888') return { ok: false, notRunning: true, error: 'not running' };
    return { ok: true, trainNo, startDate };
  },
  getStationBoard: async (code, hours, name) => {
    if (code === 'ZZZZZ') return { ok: false, error: 'Invalid Station Code ZZZZZ !' };
    return { ok: true, stationCode: code, name };
  },
};

describe('createApiHandler CORS', () => {
  it('is same-origin only by default (no CORS headers)', async () => {
    const handle = createApiHandler(service);
    const res = mockRes();
    await handle({ method: 'GET', url: '/api/health' }, res);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows wildcard or allowlisted origins when configured', async () => {
    const wildcard = createApiHandler(service, { corsOrigins: '*' });
    const res = mockRes();
    const handled = await wildcard({ method: 'OPTIONS', url: '/api/live' }, res);
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-methods']).toBe('GET, HEAD, OPTIONS');
    expect(res.headers['access-control-allow-headers']).toBe('Content-Type, Accept');
    expect(res.body).toBeUndefined();

    const allowlisted = createApiHandler(service, { corsOrigins: 'https://app.example' });
    const good = mockRes();
    await allowlisted({ method: 'GET', url: '/api/health', headers: { origin: 'https://app.example' } }, good);
    expect(good.headers['access-control-allow-origin']).toBe('https://app.example');
    expect(good.headers.vary).toMatch(/Origin/);

    const bad = mockRes();
    await allowlisted({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } }, bad);
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('applyCorsHeaders helper works for fallback handlers', () => {
    const res = mockRes();
    expect(applyCorsHeaders({ headers: { origin: 'https://x.example' } }, res, 'https://x.example')).toBe(true);
    expect(res.headers['access-control-allow-origin']).toBe('https://x.example');
  });

  it('adds JSON security headers and error status codes', async () => {
    const handle = createApiHandler(service);
    const okRes = mockRes();
    expect(await handle({ method: 'GET', url: '/api/health' }, okRes)).toBe(true);
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect(JSON.parse(okRes.body)).toEqual({ ok: true, service: 'test' });

    const badRes = mockRes();
    await handle({ method: 'POST', url: '/api/live' }, badRes);
    expect(badRes.statusCode).toBe(405);
    expect(badRes.headers['cache-control']).toBe('no-store');
  });

  it('passes through non-API paths', async () => {
    const handle = createApiHandler(service);
    expect(await handle({ method: 'GET', url: '/data/radar.json' }, mockRes())).toBe(false);
  });
});

describe('createApiHandler validation and errors', () => {
  const handle = createApiHandler(service);

  it('returns 400 for malformed or invalid params', async () => {
    for (const url of ['/api/train/%E0%A4%A', '/api/train/abc', '/api/train/1234567']) {
      const res = mockRes();
      await handle({ method: 'GET', url }, res);
      expect(res.statusCode).toBe(400);
    }
    const badStation = mockRes();
    await handle({ method: 'GET', url: '/api/station/%E0%A4%A' }, badStation);
    expect(badStation.statusCode).toBe(400);

    const badDate = mockRes();
    await handle({ method: 'GET', url: '/api/train/12345?startDate=99-Zzz-9999' }, badDate);
    expect(badDate.statusCode).toBe(400);
    expect(JSON.parse(badDate.body).error).toMatch(/Invalid start date/);
  });

  it('distinguishes upstream failures (502) from not-running (404) and NTES invalid station (400)', async () => {
    const upstream = mockRes();
    await handle({ method: 'GET', url: '/api/train/99999' }, upstream);
    expect(upstream.statusCode).toBe(502);

    const notRunning = mockRes();
    await handle({ method: 'GET', url: '/api/train/88888' }, notRunning);
    expect(notRunning.statusCode).toBe(404);

    const invalidStation = mockRes();
    await handle({ method: 'GET', url: '/api/station/ZZZZZ' }, invalidStation);
    expect(invalidStation.statusCode).toBe(400);
  });

  it('never leaks raw exception text on handler failure', async () => {
    const failing = createApiHandler({
      ...service,
      snapshot: () => {
        throw new Error('secret /absolute/path');
      },
    });
    const res = mockRes();
    await failing({ method: 'GET', url: '/api/live' }, res);
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain('secret');
    expect(res.body).not.toContain('/absolute/path');
  });
});

describe('createApiHandler reservation chart route', () => {
  const chartPayload = {
    source: 'IRCTC Online Charts',
    fetchedAt: 1,
    trainNo: '12951',
    trainName: 'MUMBAI RAJDHANI',
    coaches: [],
    vacantBerths: [],
    layouts: [],
  };

  it('validates params and returns chart data', async () => {
    const chartService = {
      getChart: async (params) => ({ ...chartPayload, request: params }),
    };
    const handle = createApiHandler(service, { chartService });

    const badTrain = mockRes();
    await handle({ method: 'GET', url: '/api/chart/abc?boarding=NDLS' }, badTrain);
    expect(badTrain.statusCode).toBe(400);

    const missingBoarding = mockRes();
    await handle({ method: 'GET', url: '/api/chart/12951?date=2026-12-17' }, missingBoarding);
    expect(missingBoarding.statusCode).toBe(400);

    const badDate = mockRes();
    await handle({ method: 'GET', url: '/api/chart/12951?date=31-Feb-2026&boarding=NDLS' }, badDate);
    expect(badDate.statusCode).toBe(400);

    const ok = mockRes();
    await handle({ method: 'GET', url: '/api/chart/12951?date=2026-12-17&boarding=ndls' }, ok);
    expect(ok.statusCode).toBe(200);
    const body = JSON.parse(ok.body);
    expect(body.ok).toBe(true);
    expect(body.request).toEqual({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      includeLayouts: false,
    });

    const withLayouts = mockRes();
    await handle({ method: 'GET', url: '/api/chart/12951?date=2026-12-17&boarding=NDLS&layouts=1' }, withLayouts);
    expect(withLayouts.statusCode).toBe(200);
    expect(JSON.parse(withLayouts.body).request.includeLayouts).toBe(true);

    const layoutService = {
      getCoachLayout: async (params) => ({ ...chartPayload, layouts: [], layoutRequest: params }),
    };
    const withCoach = createApiHandler(service, { chartService: layoutService });
    const coachRes = mockRes();
    await withCoach(
      { method: 'GET', url: '/api/chart/12951?date=2026-12-17&boarding=NDLS&coach=B1&cls=2A' },
      coachRes,
    );
    expect(coachRes.statusCode).toBe(200);
    expect(JSON.parse(coachRes.body).layoutRequest).toMatchObject({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      coach: 'B1',
      classCode: '2A',
    });
  });

  it('maps chart errors to their status/code without leaking internals', async () => {
    const notPrepared = createApiHandler(service, {
      chartService: {
        getChart: async () => {
          throw new ChartError('Chart not prepared', 'not-prepared', 404);
        },
      },
    });
    const res = mockRes();
    await notPrepared({ method: 'GET', url: '/api/chart/12951?date=2026-12-17&boarding=NDLS' }, res);
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, code: 'not-prepared', error: 'Chart not prepared' });

    const blocked = createApiHandler(service, {
      chartService: {
        getChart: async () => {
          throw new ChartError('IRCTC blocked this request', 'blocked', 502);
        },
      },
    });
    const blockedRes = mockRes();
    await blocked({ method: 'GET', url: '/api/chart/12951?date=2026-12-17&boarding=NDLS' }, blockedRes);
    expect(blockedRes.statusCode).toBe(502);
    expect(JSON.parse(blockedRes.body).code).toBe('blocked');
  });
});

describe('createApiHandler caching, compression and rate limits', () => {
  it('supports ETag/304 caching for /api/schedules', async () => {
    const handle = createApiHandler(service);
    const first = mockRes();
    await handle({ method: 'GET', url: '/api/schedules' }, first);
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('public, max-age=30');
    const etag = first.headers.etag;
    expect(etag).toBeTruthy();

    const second = mockRes();
    await handle({ method: 'GET', url: '/api/schedules', headers: { 'if-none-match': etag } }, second);
    expect(second.statusCode).toBe(304);
    expect(second.body).toBeUndefined();
  });

  it('gzip-compresses large JSON responses when accepted', async () => {
    const big = createApiHandler({
      ...service,
      snapshot: () => ({ ok: true, trains: [], pad: 'x'.repeat(5000) }),
    });
    const res = mockRes();
    await big({ method: 'GET', url: '/api/live', headers: { 'accept-encoding': 'gzip' } }, res);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.headers.vary).toMatch(/Accept-Encoding/);
    expect(JSON.parse(gunzipSync(res.body).toString('utf8')).pad).toHaveLength(5000);
  });

  it('returns 429 with Retry-After once per-IP limit is exceeded', async () => {
    const limited = createApiHandler(service, { rateLimitPerMin: 2, globalRateLimitPerMin: 100 });
    for (let i = 0; i < 2; i++) {
      const res = mockRes();
      await limited({ method: 'GET', url: '/api/live' }, res);
      expect(res.statusCode).toBe(200);
    }
    const third = mockRes();
    await limited({ method: 'GET', url: '/api/live' }, third);
    expect(third.statusCode).toBe(429);
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);

    // Health checks are exempt from rate limiting.
    const health = mockRes();
    await limited({ method: 'GET', url: '/api/health' }, health);
    expect(health.statusCode).toBe(200);
  });
});
