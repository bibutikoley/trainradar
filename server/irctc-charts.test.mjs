import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChartError,
  createChartService,
  normalizeCoachLayout,
  normalizeComposition,
  normalizeVacantBerths,
  parseChartDateInput,
  saveCookieToEnv,
  validateChartRequest,
} from './irctc-charts.mjs';
import { IrctcTlsTransport } from './irctc-transport.mjs';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('chart date/input validation', () => {
  it('parses supported date formats and rejects impossible dates', () => {
    expect(parseChartDateInput('2026-12-17')).toBe('2026-12-17');
    expect(parseChartDateInput('17-12-2026')).toBe('2026-12-17');
    expect(parseChartDateInput('17/12/2026')).toBe('2026-12-17');
    expect(parseChartDateInput('17-Dec-2026')).toBe('2026-12-17');
    expect(parseChartDateInput('31-Feb-2026')).toBeNull();
    expect(parseChartDateInput('')).toBeNull();
    expect(parseChartDateInput('garbage')).toBeNull();
  });

  it('validates chart requests', () => {
    expect(
      validateChartRequest({ trainNo: '12951', date: '2026-12-17', boardingStation: 'ndls' }),
    ).toEqual({ trainNo: '12951', boardingStation: 'NDLS', date: '2026-12-17' });
    // Renamed station codes from the offline dataset are mapped to current codes.
    expect(
      validateChartRequest({ trainNo: '12859', date: '2026-12-31', boardingStation: 'CSTM' }),
    ).toEqual({ trainNo: '12859', boardingStation: 'CSMT', date: '2026-12-31' });
    expect(() => validateChartRequest({ trainNo: 'abc', date: '2026-12-17', boardingStation: 'NDLS' })).toThrow(ChartError);
    expect(() => validateChartRequest({ trainNo: '12951', date: 'bad', boardingStation: 'NDLS' })).toThrow(/Invalid journey date/);
    expect(() => validateChartRequest({ trainNo: '12951', date: '2026-12-17', boardingStation: '' })).toThrow(/boarding station/);
  });
});

describe('chart normalizers', () => {
  const compositionRaw = {
    trainNo: '12951',
    trainName: 'MUMBAI RAJDHANI',
    from: 'MMCT',
    to: 'NDLS',
    remote: 'MMCT',
    nextRemote: 'ST',
    trainStartDate: '2026-12-17',
    chartOneDate: '17-12-2026 12:00',
    chartTwoDate: null,
    chartStatusResponseDto: { chartOneFlag: 1, chartTwoFlag: 0, messageType: 'FIRST' },
    cdd: [
      { coachName: 'B1', classCode: '2A', positionFromEngine: 2, vacantBerths: 4 },
      { coachName: 'S1', classCode: 'SL', positionFromEngine: 10, vacantBerths: 0 },
      { coachName: '', classCode: 'SL' },
    ],
  };

  it('normalizes trainComposition', () => {
    const comp = normalizeComposition(compositionRaw, {
      requestDate: '2026-12-17',
      boardingStation: 'NDLS',
    });
    expect(comp.trainNo).toBe('12951');
    expect(comp.trainName).toBe('MUMBAI RAJDHANI');
    expect(comp.from).toBe('MMCT');
    expect(comp.to).toBe('NDLS');
    expect(comp.remote).toBe('MMCT');
    expect(comp.boardingStation).toBe('NDLS');
    expect(comp.journeyDate).toBe('2026-12-17');
    expect(comp.chartStatus.chartPrepared).toBe(true);
    expect(comp.coaches).toEqual([
      { coachName: 'B1', classCode: '2A', positionFromEngine: 2, vacantBerths: 4 },
      { coachName: 'S1', classCode: 'SL', positionFromEngine: 10, vacantBerths: 0 },
    ]);
  });

  it('treats positionFromEngine 0 or missing as unknown rather than coach position zero', () => {
    const comp = normalizeComposition(
      {
        ...compositionRaw,
        cdd: [
          { coachName: 'A1', classCode: '2A', positionFromEngine: 0, vacantBerths: 3 },
          { coachName: 'B1', classCode: '2A', vacantBerths: 1 },
          { coachName: 'C1', classCode: '2A', positionFromEngine: 7, vacantBerths: 0 },
        ],
      },
      { requestDate: '2026-12-17', boardingStation: 'NDLS' },
    );
    expect(comp.coaches.map((c) => [c.coachName, c.positionFromEngine])).toEqual([
      ['A1', null],
      ['B1', null],
      ['C1', 7],
    ]);
  });

  it('keeps the boarding journey date separate from the train start date mid-route', () => {
    const comp = normalizeComposition(
      { ...compositionRaw, trainStartDate: '2026-12-16' },
      { requestDate: '2026-12-17', boardingStation: 'CNB' },
    );
    expect(comp.journeyDate).toBe('2026-12-17');
    expect(comp.trainStartDate).toBe('2026-12-16');
  });

  it('normalizes vacantBerth rows (from/to segment vacancies)', () => {
    const rows = normalizeVacantBerths(
      {
        vbd: [
          { coachName: 'S1', berthNumber: 12, berthCode: 'L', fromStation: 'MMCT', toStation: 'CNB', cabinCoupeNo: '1' },
          { coachName: 'S1', berthNumber: 14, berthCode: 'U', from: 'rtm', to: 'ndls' },
          { coachName: 'S1', berthNumber: 15, from: '', to: 'NDLS' },
          // Second-chart answers send a single-space berth code and no cabinCoupeNo.
          { coachName: 'S1', berthNumber: 16, berthCode: ' ', from: 'MMCT', to: 'NDLS', splitNo: 2 },
        ],
      },
      'SL',
    );
    expect(rows).toEqual([
      { coachName: 'S1', classCode: 'SL', berthNumber: 12, berthCode: 'L', cabinCoupeNo: '1', from: 'MMCT', to: 'CNB', splitNo: null },
      { coachName: 'S1', classCode: 'SL', berthNumber: 14, berthCode: 'U', cabinCoupeNo: null, from: 'RTM', to: 'NDLS', splitNo: null },
      { coachName: 'S1', classCode: 'SL', berthNumber: 16, berthCode: '', cabinCoupeNo: null, from: 'MMCT', to: 'NDLS', splitNo: 2 },
    ]);
  });

  it('normalizes coachComposition berths and statuses', () => {
    const layout = normalizeCoachLayout(
      {
        bdd: [
          { berthNo: 1, berthCode: 'LB', enable: true, bsd: [] },
          { berthNo: 2, berthCode: 'MB', enable: true, bsd: [{ occupancy: true, from: 'NDLS', to: 'HWH', quota: 'GN' }] },
          {
            berthNo: 3,
            berthCode: 'UB',
            enable: true,
            bsd: [
              { occupancy: true, from: 'NDLS', to: 'CNB', quota: 'GN' },
              { occupancy: false, from: 'CNB', to: 'HWH', quota: 'GN' },
            ],
          },
          { berthNo: 4, berthCode: 'SL', enable: true, bsd: [{ occupancy: false, from: 'NDLS', to: 'HWH', quota: 'GNRS' }] },
          { berthNo: 5, berthCode: 'SU', enable: true, bsd: [{ occupancy: false, from: 'NDLS', to: 'HWH', quota: 'DMGD' }] },
          { berthNo: 6, berthCode: 'LB', enable: false, bsd: [] },
        ],
      },
      { coachName: 'S1', classCode: 'SL', from: 'NDLS', to: 'HWH' },
    );
    expect(layout.coachName).toBe('S1');
    expect(layout.berths.map((b) => [b.berthNo, b.status])).toEqual([
      [1, 'vacant'],
      [2, 'occupied'],
      [3, 'partial'],
      [4, 'occupied'],
      [5, 'disabled'],
      [6, 'disabled'],
    ]);
    expect(layout.berths[0].vacantWindows).toEqual([{ from: 'NDLS', to: 'HWH' }]);
    expect(layout.berths[2].vacantWindows).toEqual([{ from: 'CNB', to: 'HWH' }]);
    expect(layout.berths[2].segments).toHaveLength(2);
  });

  it('marks a berth damaged when DMGD is not the first segment and never treats it as vacant', () => {
    const layout = normalizeCoachLayout(
      {
        bdd: [
          {
            berthNo: 7,
            berthCode: 'U',
            enable: true,
            bsd: [
              { occupancy: false, from: 'NDLS', to: 'CNB', quota: 'GN' },
              { occupancy: false, from: 'CNB', to: 'HWH', quota: 'DMGD' },
            ],
          },
        ],
      },
      { coachName: 'S1', classCode: 'SL', from: 'NDLS', to: 'HWH' },
    );
    expect(layout.berths[0].damaged).toBe(true);
    expect(layout.berths[0].status).toBe('disabled');
    expect(layout.berths[0].vacantWindows).toEqual([]);
  });
});

describe('createChartService', () => {
  const composition = {
    trainNo: '12951',
    trainName: 'MUMBAI RAJDHANI',
    from: 'MMCT',
    to: 'NDLS',
    remote: 'MMCT',
    nextRemote: 'ST',
    trainStartDate: '2026-12-17',
    chartOneDate: '17-12-2026 12:00',
    chartTwoDate: null,
    chartStatusResponseDto: { chartOneFlag: 1, chartTwoFlag: 0, messageType: 'FIRST' },
    cdd: [
      { coachName: 'B1', classCode: '2A', positionFromEngine: 2, vacantBerths: 1 },
      { coachName: 'S1', classCode: 'SL', positionFromEngine: 10, vacantBerths: 2 },
    ],
  };

  it('orchestrates composition, vacant berths, layouts, variant fallback, and caching', async () => {
    const calls = [];
    const fetchImpl = async (url, opts) => {
      const path = String(url).split('/').pop();
      const body = JSON.parse(opts.body);
      calls.push({ path, body });
      if (path === 'trainComposition') return jsonResponse(composition);
      if (path === 'vacantBerth') {
        return jsonResponse({
          vbd: [
            { coachName: body.cls === '2A' ? 'B1' : 'S1', berthNumber: 12, berthCode: 'LB', fromStation: 'MMCT', toStation: 'NDLS' },
          ],
        });
      }
      if (path === 'coachComposition') {
        // First request variant (with remoteStation) fails; fallback variant succeeds.
        if (body.remoteStation !== undefined) return jsonResponse({ error: 'No Record Found' });
        return jsonResponse({
          bdd: [
            { berthNo: 1, berthCode: 'LB', enable: true, bsd: [] },
            { berthNo: 2, berthCode: 'MB', enable: true, bsd: [{ occupancy: true, from: 'MMCT', to: 'NDLS', quota: 'GN' }] },
          ],
        });
      }
      throw new Error(`unexpected path ${path}`);
    };
    const service = createChartService({ fetchImpl, cacheTtlMs: 60_000 });
    const chart = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      includeLayouts: true,
    });

    expect(chart.trainNo).toBe('12951');
    expect(chart.boardingStation).toBe('NDLS');
    expect(chart.journeyDate).toBe('2026-12-17');
    expect(chart.coaches).toHaveLength(2);
    expect(chart.vacantBerths).toHaveLength(2);
    expect(chart.vacantBerths[0]).toMatchObject({ coachName: 'B1', classCode: '2A', from: 'MMCT', to: 'NDLS' });
    expect(chart.layouts).toHaveLength(2);
    expect(chart.layouts[0].berths.map((b) => b.status)).toEqual(['vacant', 'occupied']);
    expect(chart.warnings).toEqual([]);
    expect(chart.partial).toBe(false);

    const compCalls = calls.filter((c) => c.path === 'trainComposition');
    expect(compCalls).toHaveLength(1);
    expect(compCalls[0].body).toEqual({ trainNo: '12951', jDate: '2026-12-17', boardingStation: 'NDLS' });

    const vacCalls = calls.filter((c) => c.path === 'vacantBerth');
    expect(vacCalls).toHaveLength(2);
    expect(vacCalls.map((c) => c.body.cls).sort()).toEqual(['2A', 'SL']);
    expect(vacCalls[0].body).toMatchObject({
      trainNo: '12951',
      boardingStation: 'NDLS',
      remoteStation: 'MMCT',
      trainSourceStation: 'MMCT',
      jDate: '2026-12-17',
      chartType: 1,
    });

    const layoutCalls = calls.filter((c) => c.path === 'coachComposition');
    // Both coaches start concurrently: each tries variant A (fail) then variant B (ok) = 3-4 calls.
    expect(layoutCalls.length).toBeGreaterThanOrEqual(3);
    expect(layoutCalls.length).toBeLessThanOrEqual(4);

    // Second call hits the cache.
    const before = calls.length;
    const cached = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      includeLayouts: true,
    });
    expect(calls.length).toBe(before);
    expect(cached.fetchedAt).toBe(chart.fetchedAt);
  });

  it('loads a single coach layout lazily, reusing the cached composition and vacancies', async () => {
    const calls = [];
    const service = createChartService({
      cacheTtlMs: 60_000,
      fetchImpl: async (url, opts) => {
        const pathName = String(url).split('/').pop();
        const body = JSON.parse(opts.body);
        calls.push({ path: pathName, body });
        if (pathName === 'trainComposition') return jsonResponse(composition);
        if (pathName === 'vacantBerth') return jsonResponse({ vbd: [] });
        if (pathName === 'coachComposition') {
          return jsonResponse({
            bdd: [{ berthNo: 1, berthCode: 'L', enable: true, bsd: [] }],
          });
        }
        throw new Error(`unexpected path ${pathName}`);
      },
    });
    const base = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      includeLayouts: false,
    });
    expect(base.layouts).toEqual([]);
    expect(calls.filter((c) => c.path === 'trainComposition')).toHaveLength(1);
    expect(calls.filter((c) => c.path === 'vacantBerth')).toHaveLength(2);
    expect(calls.filter((c) => c.path === 'coachComposition')).toHaveLength(0);

    const single = await service.getCoachLayout({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      coach: 'B1',
      classCode: '2A',
    });
    expect(single.layouts).toHaveLength(1);
    expect(single.layouts[0].coachName).toBe('B1');
    expect(calls.filter((c) => c.path === 'trainComposition')).toHaveLength(1);
    expect(calls.filter((c) => c.path === 'vacantBerth')).toHaveLength(2);
    expect(calls.filter((c) => c.path === 'coachComposition')).toHaveLength(1);
    expect(calls.filter((c) => c.path === 'coachComposition')[0].body).toMatchObject({
      trainNo: '12951',
      boardingStation: 'NDLS',
      remoteStation: 'MMCT',
      trainSourceStation: 'MMCT',
      jDate: '2026-12-17',
      coach: 'B1',
      cls: '2A',
    });

    const before = calls.length;
    await service.getCoachLayout({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      coach: 'B1',
      classCode: '2A',
    });
    expect(calls.length).toBe(before);
  });

  it('uses the second chart when chartTwoDate is present and sends the train start date', async () => {
    const calls = [];
    const midRouteComposition = {
      ...composition,
      trainStartDate: '2026-12-16',
      chartTwoDate: '2026-12-17 05:45:02',
      chartStatusResponseDto: { chartOneFlag: 1, chartTwoFlag: 0, messageType: 'SECOND' },
    };
    const service = createChartService({
      cacheTtlMs: 0,
      fetchImpl: async (url, opts) => {
        const pathName = String(url).split('/').pop();
        const body = JSON.parse(opts.body);
        calls.push({ path: pathName, body });
        if (pathName === 'trainComposition') return jsonResponse(midRouteComposition);
        if (pathName === 'vacantBerth') return jsonResponse({ vbd: [] });
        throw new Error(`unexpected path ${pathName}`);
      },
    });
    const chart = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      includeLayouts: false,
    });
    expect(chart.journeyDate).toBe('2026-12-17');
    expect(chart.trainStartDate).toBe('2026-12-16');
    const vacCalls = calls.filter((c) => c.path === 'vacantBerth');
    expect(vacCalls.length).toBe(2);
    for (const call of vacCalls) {
      expect(call.body).toMatchObject({ jDate: '2026-12-16', chartType: 2 });
    }
  });

  it('bootstraps cookies automatically from the public page when none are saved', async () => {
    const sessions = [];
    const fakeModule = {
      initTLS: async () => {},
      ClientIdentifier: { chrome_144: 'chrome_144', safari_16_0: 'safari_16_0', firefox_148: 'firefox_148' },
      Session: class {
        constructor(opts) {
          this.opts = opts;
          this.closed = false;
          sessions.push(this);
        }
        async get() {
          return {
            status: 200,
            headers: {
              'content-type': 'text/html',
              'set-cookie': ['_abck=fresh; Path=/', 'bm_sz=xyz; Path=/'],
            },
            body: '<html></html>',
            cookies: { EF: '3' },
          };
        }
        async post() {
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: '{"cdd":[]}',
            cookies: {},
          };
        }
        async close() {
          this.closed = true;
        }
      },
    };
    const transport = new IrctcTlsTransport({
      tlsModule: fakeModule,
      pacingMs: 0,
      retryWaitMs: 0,
      onWarning: () => {},
    });
    const res = await transport.request('https://www.irctc.co.in/online-charts/api/trainComposition', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(res.cookie).toContain('_abck=fresh');
    expect(res.cookie).toContain('bm_sz=xyz');
    expect(res.cookie).toContain('EF=3');
    expect(sessions).toHaveLength(2);
    expect(sessions[0].opts.headers.accept).toContain('text/html');
    expect(sessions[0].opts.headers.cookie).toBeUndefined();
    expect(sessions[1].opts.headers.cookie).toContain('_abck=fresh');
    expect(sessions[1].opts.headers.cookie).toContain('EF=3');
    transport.close();
  });

  it('refreshes stale cookies automatically on HTTP 403/401', async () => {
    const sessions = [];
    let apiCalls = 0;
    const fakeModule = {
      initTLS: async () => {},
      ClientIdentifier: { chrome_144: 'chrome_144', safari_16_0: 'safari_16_0', firefox_148: 'firefox_148' },
      Session: class {
        constructor(opts) {
          this.opts = opts;
          this.closed = false;
          sessions.push(this);
        }
        async get() {
          return {
            status: 200,
            headers: { 'content-type': 'text/html', 'set-cookie': ['_abck=refreshed; Path=/'] },
            body: '<html></html>',
            cookies: {},
          };
        }
        async post() {
          apiCalls += 1;
          if (apiCalls === 1) return { status: 403, headers: {}, body: 'blocked', cookies: {} };
          return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"cdd":[]}', cookies: {} };
        }
        async close() {
          this.closed = true;
        }
      },
    };
    const transport = new IrctcTlsTransport({
      tlsModule: fakeModule,
      pacingMs: 0,
      retryWaitMs: 0,
      onWarning: () => {},
    });
    const res = await transport.request('https://www.irctc.co.in/online-charts/api/trainComposition', {
      method: 'POST',
      headers: { cookie: 'stale=1', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(apiCalls).toBe(2);
    expect(sessions).toHaveLength(3);
    expect(sessions[0].opts.headers.cookie).toBe('stale=1');
    expect(sessions[1].opts.headers.accept).toContain('text/html');
    expect(sessions[1].opts.headers.cookie).toBeUndefined();
    expect(sessions[2].opts.headers.cookie).toBe('_abck=refreshed');
    expect(res.cookie).toBe('_abck=refreshed');
    transport.close();
  });

  it('maps "Chart not prepared" to a not-prepared ChartError', async () => {
    const service = createChartService({
      fetchImpl: async () => jsonResponse({ errorMessage: 'Chart not prepared' }),
    });
    await expect(
      service.getChart({ trainNo: '12951', date: '2026-12-17', boardingStation: 'NDLS' }),
    ).rejects.toMatchObject({ name: 'ChartError', code: 'not-prepared', statusCode: 404 });
  });

  it('maps HTML/403 bot blocks to a friendly blocked ChartError', async () => {
    const service = createChartService({
      fetchImpl: async () =>
        new Response('<html><title>Access Denied</title><body>Reference #18.abc</body></html>', {
          status: 403,
          headers: { 'content-type': 'text/html' },
        }),
    });
    await expect(
      service.getChart({ trainNo: '12951', date: '2026-12-17', boardingStation: 'NDLS' }),
    ).rejects.toMatchObject({ name: 'ChartError', code: 'blocked' });
    await expect(
      service.getChart({ trainNo: '12951', date: '2026-12-17', boardingStation: 'NDLS' }),
    ).rejects.toThrow(/IRCTC blocked this request/);
  });

  it('persists renewed cookies into .env atomically, replacing existing values', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trainradar-env-'));
    const envPath = path.join(dir, '.env');
    fs.writeFileSync(envPath, 'PORT=4173\nIRCTC_COOKIE=old=1\nOTHER=x\n');
    expect(saveCookieToEnv(envPath, 'new=2; other=3')).toBe(true);
    const text = fs.readFileSync(envPath, 'utf8');
    expect(text).toBe('PORT=4173\nIRCTC_COOKIE=new=2; other=3\nOTHER=x\n');
    expect(saveCookieToEnv(envPath, 'a=b\nINJECTED=1\r\nmore=2')).toBe(true);
    const sanitized = fs.readFileSync(envPath, 'utf8');
    expect(sanitized).toBe('PORT=4173\nIRCTC_COOKIE=a=b INJECTED=1 more=2\nOTHER=x\n');
    expect(saveCookieToEnv(envPath, '\n\r')).toBe(false);
    const missing = path.join(dir, 'created.env');
    expect(saveCookieToEnv(missing, 'a=b')).toBe(true);
    expect(fs.readFileSync(missing, 'utf8')).toBe('IRCTC_COOKIE=a=b\n');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reports a missing browser-fingerprint transport module as unavailable', async () => {
    const transport = new IrctcTlsTransport({
      libraryName: 'node-awesome-tls-missing-for-trainradar-test',
      onWarning: () => {},
    });
    await expect(transport.request('https://example.invalid/', { method: 'GET' })).rejects.toMatchObject({
      code: 'transport-unavailable',
    });
    transport.close();
  });

  it('refreshes cookies on a held timeout, then cycles browser profiles and renews cookies', async () => {
    let apiAttempts = 0;
    let pageVisits = 0;
    const sessions = [];
    const fakeModule = {
      initTLS: async () => {},
      ClientIdentifier: { chrome_144: 'chrome_144', safari_16_0: 'safari_16_0', firefox_148: 'firefox_148' },
      Session: class {
        constructor(opts) {
          this.opts = opts;
          this.closed = false;
          sessions.push(this);
        }
        async get(url) {
          if (String(url).includes('/online-charts/')) {
            pageVisits += 1;
            return { status: 0, headers: {}, body: 'page timeout' };
          }
          return { status: 200, headers: {}, body: '' };
        }
        async post() {
          apiAttempts += 1;
          if (apiAttempts === 1) return { status: 0, headers: {}, body: 'timeout' };
          return {
            status: 200,
            headers: { 'content-type': 'application/json', 'set-cookie': ['_abck=new; Path=/'] },
            body: '{"ok":true}',
            cookies: { TS018: 'xyz' },
          };
        }
        async close() {
          this.closed = true;
        }
      },
    };
    const warnings = [];
    const transport = new IrctcTlsTransport({
      tlsModule: fakeModule,
      pacingMs: 0,
      retryWaitMs: 0,
      attemptTimeoutMs: 100,
      onWarning: (message) => warnings.push(message),
    });
    const res = await transport.request('https://example.test/api', {
      method: 'POST',
      headers: { Cookie: 'old=1', 'User-Agent': 'stale-agent', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(res.text).toBe('{"ok":true}');
    expect(res.cookie).toContain('old=1');
    expect(res.cookie).toContain('_abck=new');
    expect(res.cookie).toContain('TS018=xyz');
    expect(apiAttempts).toBe(2);
    expect(pageVisits).toBe(1);
    expect(sessions).toHaveLength(3);
    expect(sessions[0].opts.clientIdentifier).toBe('chrome_144');
    expect(sessions[1].opts.clientIdentifier).toBe('chrome_144');
    expect(sessions[1].opts.headers.accept).toContain('text/html');
    expect(sessions[2].opts.clientIdentifier).toBe('safari_16_0');
    expect(sessions[0].opts.randomTlsExtensionOrder).toBe(false);
    expect(sessions[0].opts.headers['user-agent']).toMatch(/Chrome\/144/);
    expect(sessions[0].opts.headers['User-Agent']).toBeUndefined();
    expect(sessions[0].opts.headers.cookie).toBe('old=1');
    expect(sessions.every((s) => s.closed)).toBe(true);
    expect(warnings.length).toBeGreaterThan(0);
    transport.close();
  });

  it('enters a cooldown after repeated held attempts instead of hammering IRCTC', async () => {
    let sessionsCreated = 0;
    const fakeModule = {
      initTLS: async () => {},
      ClientIdentifier: { chrome_144: 'chrome_144', safari_16_0: 'safari_16_0', firefox_148: 'firefox_148' },
      Session: class {
        constructor() {
          sessionsCreated += 1;
        }
        async get() {
          return { status: 0, headers: {}, body: 'timeout' };
        }
        async post() {
          return { status: 0, headers: {}, body: 'timeout' };
        }
        async close() {}
      },
    };
    const transport = new IrctcTlsTransport({
      tlsModule: fakeModule,
      pacingMs: 0,
      retryWaitMs: 0,
      maxAttempts: 1,
      attemptTimeoutMs: 100,
      onWarning: () => {},
    });
    transport._jar = new Map([['old', '1']]);
    await expect(
      transport.request('https://www.irctc.co.in/online-charts/api/trainComposition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    ).rejects.toMatchObject({ code: 'blocked' });
    const sessionsAfterFirst = sessionsCreated;
    await expect(
      transport.request('https://www.irctc.co.in/online-charts/api/trainComposition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    ).rejects.toThrow(/paused after recent timeouts/);
    expect(sessionsCreated).toBe(sessionsAfterFirst);
    transport.close();
  });

  it('rejects queued and in-flight requests when the caller aborts via signal', async () => {
    let apiCalls = 0;
    let releaseFirst;
    let markStarted;
    const firstStarted = new Promise((resolve) => {
      markStarted = resolve;
    });
    const fakeModule = {
      initTLS: async () => {},
      ClientIdentifier: { chrome_144: 'chrome_144', safari_16_0: 'safari_16_0', firefox_148: 'firefox_148' },
      Session: class {
        async get() {
          return { status: 200, headers: { 'set-cookie': ['_abck=ok; Path=/'] }, body: '', cookies: {} };
        }
        async post() {
          apiCalls += 1;
          if (apiCalls === 1) {
            markStarted();
            await new Promise((resolve) => {
              releaseFirst = resolve;
            });
          }
          return { status: 200, headers: {}, body: '{}', cookies: {} };
        }
        async close() {}
      },
    };
    const transport = new IrctcTlsTransport({
      tlsModule: fakeModule,
      pacingMs: 0,
      retryWaitMs: 0,
      onWarning: () => {},
    });
    transport._jar = new Map([['old', '1']]);
    const first = transport.request('https://www.irctc.co.in/online-charts/api/trainComposition', {
      method: 'POST',
      body: '{}',
    });
    await firstStarted;
    const queuedController = new AbortController();
    const queued = transport.request(
      'https://www.irctc.co.in/online-charts/api/vacantBerth',
      { method: 'POST', body: '{}', signal: queuedController.signal },
    );
    const queuedPromise = queued.catch((err) => err);
    queuedController.abort();
    const queuedError = await queuedPromise;
    expect(queuedError).toMatchObject({ name: 'AbortError' });
    expect(apiCalls).toBe(1);
    releaseFirst();
    await expect(first).resolves.toMatchObject({ status: 200 });
    // The aborted queued request must never reach the upstream once its turn comes.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(apiCalls).toBe(1);
    transport.close();
  });

  it('defaults to no layouts unless includeLayouts is explicitly true', async () => {
    const calls = [];
    const service = createChartService({
      fetchImpl: async (url, opts) => {
        const pathName = String(url).split('/').pop();
        calls.push({ path: pathName, body: JSON.parse(opts.body) });
        if (pathName === 'trainComposition') return jsonResponse(composition);
        if (pathName === 'vacantBerth') return jsonResponse({ vbd: [] });
        throw new Error(`unexpected path ${pathName}`);
      },
    });
    const chart = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
    });
    expect(chart.request.includeLayouts).toBe(false);
    expect(chart.layouts).toEqual([]);
    expect(calls.filter((c) => c.path === 'coachComposition')).toHaveLength(0);
  });

  it('records partial warnings when a class vacancy request fails', async () => {
    const service = createChartService({
      fetchImpl: async (url) => {
        const path = String(url).split('/').pop();
        if (path === 'trainComposition') return jsonResponse(composition);
        if (path === 'vacantBerth') throw new Error('boom');
        if (path === 'coachComposition') return jsonResponse({ bdd: [] });
        throw new Error('unexpected');
      },
      cacheTtlMs: 0,
    });
    const chart = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      includeLayouts: true,
    });
    expect(chart.coaches).toHaveLength(2);
    expect(chart.vacantBerths).toEqual([]);
    expect(chart.layouts).toEqual([]);
    expect(chart.partial).toBe(true);
    expect(chart.warnings).toHaveLength(2);
    expect(chart.warnings[0]).toMatchObject({
      scope: 'vacant-berths',
      code: 'upstream',
      message: expect.stringContaining('boom'),
    });
  });

  it('reports a blocked coach layout as a warning instead of a silent empty layout', async () => {
    const service = createChartService({
      fetchImpl: async (url) => {
        const path = String(url).split('/').pop();
        if (path === 'trainComposition') return jsonResponse(composition);
        if (path === 'vacantBerth') return jsonResponse({ vbd: [] });
        if (path === 'coachComposition') {
          return new Response('<html><title>Access Denied</title></html>', {
            status: 403,
            headers: { 'content-type': 'text/html' },
          });
        }
        throw new Error(`unexpected path ${path}`);
      },
      cacheTtlMs: 0,
    });
    const single = await service.getCoachLayout({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
      coach: 'B1',
      classCode: '2A',
    });
    expect(single.layouts).toEqual([]);
    expect(single.partial).toBe(true);
    expect(single.warnings).toEqual([
      expect.objectContaining({ scope: 'layout', coach: 'B1', classCode: '2A', code: 'blocked' }),
    ]);
  });

  it('bootstraps and refreshes cookies in native fetch mode', async () => {
    let pageVisits = 0;
    let apiAttempts = 0;
    const cookieHeaders = [];
    const service = createChartService({
      cacheTtlMs: 0,
      bootstrap: true,
      fetchImpl: async (url, opts) => {
        const u = String(url);
        if (u.endsWith('/online-charts/')) {
          pageVisits += 1;
          const headers = new Headers({ 'content-type': 'text/html' });
          headers.append('set-cookie', `_abck=native-${pageVisits}; Path=/`);
          headers.append('set-cookie', `bm_sz=z${pageVisits}; Path=/`);
          return new Response('<html></html>', { status: 200, headers });
        }
        const requestHeaders = opts.headers || {};
        const cookieKey = Object.keys(requestHeaders).find((k) => k.toLowerCase() === 'cookie');
        const sentCookie = cookieKey ? requestHeaders[cookieKey] : '';
        if (u.endsWith('/trainComposition')) {
          apiAttempts += 1;
          cookieHeaders.push(sentCookie);
          if (apiAttempts === 1) {
            return new Response(JSON.stringify({ error: 'expired' }), {
              status: 403,
              headers: { 'content-type': 'application/json' },
            });
          }
          return jsonResponse({ ...composition, cdd: [] });
        }
        throw new Error(`unexpected path ${u}`);
      },
    });
    const chart = await service.getChart({
      trainNo: '12951',
      date: '2026-12-17',
      boardingStation: 'NDLS',
    });
    expect(chart.trainNo).toBe('12951');
    expect(pageVisits).toBe(2);
    expect(apiAttempts).toBe(2);
    expect(cookieHeaders[0]).toContain('_abck=native-1');
    expect(cookieHeaders[0]).toContain('bm_sz=z1');
    expect(cookieHeaders[1]).toContain('_abck=native-2');
  });
});
