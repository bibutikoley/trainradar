/**
 * IRCTC "Online Charts" client.
 *
 * Public reservation-chart endpoints used by https://www.irctc.co.in/online-charts/
 * (no login, no captcha):
 *
 *   POST /online-charts/api/trainComposition  {trainNo, jDate, boardingStation}
 *     -> chart times/status + coach composition (cdd) with per-coach vacancy counts
 *   POST /online-charts/api/vacantBerth       {trainNo, boardingStation, remoteStation,
 *                                              trainSourceStation, jDate, cls, chartType}
 *     -> vbd[] segment-wise vacant berths (from/to)
 *   POST /online-charts/api/coachComposition  {trainNo, boardingStation, remoteStation,
 *                                              trainSourceStation, jDate, coach, cls}
 *     -> bdd[] per-berth segments: bsd[{occupancy, from, to, quota}]
 *
 * Charts are only published a few hours before departure (final chart ~30 min
 * before), so "Chart not prepared" is a normal response for future dates.
 *
 * IRCTC's Akamai edge holds plain HTTP clients (no answer until timeout) and
 * blocks many datacenter/cloud IPs. By default the service uses the Node
 * browser-fingerprint transport (server/irctc-transport.mjs, powered by
 * node-awesome-tls / bogdanfinn tls-client). Cookies are bootstrapped from the
 * public /online-charts/ page and refreshed on 401/403 automatically; renewed
 * values are kept in memory (IRCTC_COOKIE is an optional override). If the
 * native TLS library is unavailable the service falls back to native fetch,
 * which also bootstraps/refreshes page cookies (but only works where the edge
 * is not holding the connection). Set IRCTC_TRANSPORT=native to force plain
 * fetch.
 *
 * All-coach berth layouts are opt-in (includeLayouts / layouts=1); the UI
 * fetches the selected coach lazily. Per-class/coach upstream failures are
 * surfaced as `warnings` + `partial` rather than silently returning empty data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  IrctcTlsTransport,
  TransportBlockedError,
  TransportUnavailableError,
  absorbCookies,
  formatCookieHeader,
  parseCookieHeader,
} from './irctc-transport.mjs';
import { RADAR_TO_NTES_STATION } from './ntes.mjs';

const DEFAULT_BASE_URL = 'https://www.irctc.co.in/online-charts/api';
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 8_000;
const DEFAULT_CACHE_TTL_MS = 45_000;
const MAX_CONCURRENT_LAYOUTS = 4;
const MAX_LAYOUT_COACHES = 30;
const DEFAULT_ENV_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** Upsert IRCTC_COOKIE in .env (atomic, mode 600) so renewed cookies survive restarts. */
export function saveCookieToEnv(envPath, cookie) {
  if (!envPath || !cookie) return false;
  // Cookie headers never contain line breaks; strip control characters so a
  // malformed upstream value cannot corrupt or inject into .env.
  const safeCookie = String(cookie).replace(/[\r\n\0]+/g, ' ').trim();
  if (!safeCookie) return false;
  let lines = [];
  try {
    lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  const out = [];
  let replaced = false;
  for (const line of lines) {
    if (/^\s*IRCTC_COOKIE\s*=/.test(line)) {
      if (!replaced) {
        out.push(`IRCTC_COOKIE=${safeCookie}`);
        replaced = true;
      }
    } else {
      out.push(line);
    }
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  if (!replaced) out.push(`IRCTC_COOKIE=${safeCookie}`);
  const tempPath = `${envPath}.tmp-${process.pid}`;
  fs.writeFileSync(tempPath, `${out.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(tempPath, 0o600);
  } catch {
    // best effort on platforms without chmod semantics
  }
  fs.renameSync(tempPath, envPath);
  return true;
}

export class ChartError extends Error {
  /**
   * @param {string} message
   * @param {'input'|'not-prepared'|'blocked'|'upstream'} code
   * @param {number} statusCode
   */
  constructor(message, code = 'upstream', statusCode = 502) {
    super(message);
    this.name = 'ChartError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function asString(value) {
  return value == null ? '' : String(value).trim();
}

function asUpper(value) {
  return asString(value).toUpperCase();
}

function finiteOrNull(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_INDEX = new Map(MONTHS.map((m, i) => [m.toLowerCase(), i]));

function validIsoDate(year, month, day) {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function toIso(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Today's date in IST as YYYY-MM-DD. */
export function todayIstIso(nowMs = Date.now()) {
  return new Date(nowMs + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Accept YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY or DD-MMM-YYYY and return YYYY-MM-DD,
 * or null when invalid.
 */
export function parseChartDateInput(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  let year;
  let month;
  let day;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else if ((m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s))) {
    day = Number(m[1]);
    month = Number(m[2]);
    year = Number(m[3]);
  } else if ((m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s))) {
    const mon = MONTH_INDEX.get(m[2].toLowerCase());
    if (mon === undefined) return null;
    day = Number(m[1]);
    month = mon + 1;
    year = Number(m[3]);
  } else {
    return null;
  }
  if (year < 1900 || year > 2200 || !validIsoDate(year, month, day)) return null;
  return toIso(year, month, day);
}

function normalizeHeaderDate(value, fallbackIso) {
  const parsed = parseChartDateInput(typeof value === 'string' ? value : '');
  return parsed ?? fallbackIso;
}

function headers(cookie) {
  const h = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-GB,en-IN;q=0.9,en-US;q=0.8,en;q=0.7',
    Origin: 'https://www.irctc.co.in',
    Referer: 'https://www.irctc.co.in/online-charts/',
    'User-Agent': BROWSER_UA,
  };
  if (cookie) h.Cookie = cookie;
  return h;
}

function summarizeBlockPage(body) {
  const flat = String(body || '').replace(/<script[\s\S]*?<\/script>/gi, ' ');
  const title = flat.match(/<title[^>]*>([^<]{0,120})<\/title>/i)?.[1]?.trim();
  const reference = flat.match(/Reference\s*#?\s*[:.]?\s*([\w.-]{6,60})/i)?.[1];
  return [title && `title="${title}"`, reference && `reference=${reference}`].filter(Boolean).join(' ');
}

function isNotPreparedMessage(message) {
  return /chart\s*(is\s*)?not\s*(prepared|available)|not prepared|no record found|no chart/i.test(message);
}

async function postChart(path, body, ctx) {
  const timeoutMs = ctx.timeoutMs;
  let res;
  try {
    res = await ctx.fetchImpl(`${ctx.baseUrl}/${path}`, {
      method: 'POST',
      headers: headers(ctx.cookie),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof ChartError) throw err;
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ABORT_ERR') {
      throw new ChartError(`IRCTC online-charts request timed out after ${timeoutMs}ms`, 'upstream', 504);
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new ChartError(`IRCTC online-charts request failed (${message})`, 'upstream', 502);
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const summary = summarizeBlockPage(text);
    const blocked = res.status === 403 || /access denied|bot|reference|akamai/i.test(text) || summary.length > 0;
    if (blocked) {
      throw new ChartError(
        `IRCTC blocked this request (HTTP ${res.status}${summary ? `, ${summary}` : ''}). ` +
          'IRCTC online charts reject many cloud/datacenter IPs — run the backend on a residential/local ' +
          'connection; cookies are acquired automatically.',
        'blocked',
        502,
      );
    }
    throw new ChartError(`IRCTC ${path} returned a non-JSON response (HTTP ${res.status})`, 'upstream', 502);
  }
  if (!res.ok) {
    const message = asString(data?.error || data?.message || data?.errorMessage) || `HTTP ${res.status}`;
    if (isNotPreparedMessage(message)) throw new ChartError(message, 'not-prepared', 404);
    throw new ChartError(`IRCTC ${path} failed (HTTP ${res.status}): ${message}`, 'upstream', 502);
  }
  const errorMessage = asString(data?.errorMessage || data?.error);
  if (errorMessage) {
    if (isNotPreparedMessage(errorMessage)) throw new ChartError(errorMessage, 'not-prepared', 404);
    throw new ChartError(errorMessage, 'upstream', 502);
  }
  return data;
}

/** Normalize trainComposition response. Exported for tests. */
export function normalizeComposition(raw, { requestDate, boardingStation }) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const status = data.chartStatusResponseDto && typeof data.chartStatusResponseDto === 'object'
    ? data.chartStatusResponseDto
    : {};
  const chartOneFlag = finiteOrNull(status.chartOneFlag);
  const chartTwoFlag = finiteOrNull(status.chartTwoFlag);
  const chartOneDate = asString(data.chartOneDate) || null;
  const chartTwoDate = asString(data.chartTwoDate) || null;
  const cdd = Array.isArray(data.cdd) ? data.cdd : [];
  const coaches = [];
  for (const c of cdd) {
    if (!c || typeof c !== 'object') continue;
    const rawCoach = c.coachName || c.coach || c.coachId;
    const coachName = asUpper(rawCoach);
    if (!coachName) continue;
    const rawPosition = finiteOrNull(c.positionFromEngine);
    coaches.push({
      coachName,
      classCode: asUpper(c.classCode || c.cls || c.coachClass),
      // IRCTC sends 0 for every coach when no engine-relative position is published;
      // keep that as null instead of displaying a misleading "#0 from engine".
      positionFromEngine: rawPosition != null && rawPosition > 0 ? rawPosition : null,
      vacantBerths: finiteOrNull(c.vacantBerths),
    });
  }
  const from = asUpper(data.from || data.trainSourceStation) || boardingStation;
  const remote = asUpper(data.remote || data.remoteStation || data.boardingStation) || boardingStation;
  const startDate = normalizeHeaderDate(data.trainStartDate, requestDate);
  return {
    trainNo: asString(data.trainNo) || '',
    trainName: asString(data.trainName || data.name),
    from,
    to: asUpper(data.to || data.destinationStation),
    destinationStation: asUpper(data.destinationStation),
    boardingStation,
    requestedDate: requestDate,
    // Journey date at the boarding station (the date asked for), distinct from
    // trainStartDate (the date the train left its origin; earlier mid-route).
    journeyDate: requestDate,
    trainStartDate: asString(data.trainStartDate) || startDate,
    remote,
    nextRemote: asUpper(data.nextRemote || data.nextRemoteStation),
    chartOneDate,
    chartTwoDate,
    chartStatus: {
      chartOneFlag,
      chartTwoFlag,
      messageType: asString(status.messageType),
      chartPrepared: Boolean(
        (chartOneFlag != null && chartOneFlag > 0) ||
          (chartTwoFlag != null && chartTwoFlag > 0) ||
          chartOneDate ||
          chartTwoDate,
      ),
    },
    coaches,
  };
}

/** Normalize vacantBerth response. Exported for tests. */
export function normalizeVacantBerths(raw, classCode, coachClassByCoach = new Map()) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const rows = Array.isArray(data.vbd) ? data.vbd : [];
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const coachName = asUpper(row.coachName || row.coach);
    const from = asUpper(row.fromStation || row.from || row.fromStn);
    const to = asUpper(row.toStation || row.to || row.toStn);
    if (!coachName || !from || !to) continue;
    out.push({
      coachName,
      classCode: asUpper(row.classCode || row.cls) || classCode || coachClassByCoach.get(coachName) || '',
      berthNumber: finiteOrNull(row.berthNumber ?? row.berthNo ?? row.berth),
      berthCode: asUpper(row.berthCode || row.berthType || row.berth),
      cabinCoupeNo: asString(row.cabinCoupeNo || row.cabinCoupeNameNo) || null,
      from,
      to,
      splitNo: finiteOrNull(row.splitNo),
    });
  }
  return out;
}

function deriveBerthStatus(enable, damaged, segments, vacantWindows) {
  if (!enable || damaged) return 'disabled';
  if (segments.length === 0) return 'vacant';
  const hasFree = vacantWindows.length > 0;
  const hasOccupied = segments.some((s) => s.occupancy || s.quota === 'GNRS');
  if (hasFree && hasOccupied) return 'partial';
  if (hasFree) return 'vacant';
  return 'occupied';
}

/** Normalize coachComposition response. Exported for tests. */
export function normalizeCoachLayout(raw, { coachName, classCode, from, to }) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const rows = Array.isArray(data.bdd) ? data.bdd : [];
  const berths = [];
  for (const b of rows) {
    if (!b || typeof b !== 'object') continue;
    const segments = (Array.isArray(b.bsd) ? b.bsd : [])
      .map((s) => ({
        occupancy: s?.occupancy === true,
        from: asUpper(s?.from),
        to: asUpper(s?.to),
        quota: asUpper(s?.quota),
      }))
      .filter((s) => s.from && s.to);
    const enable = b.enable !== false;
    const damaged = segments.some((s) => s.quota === 'DMGD');
    const vacantWindows = [];
    if (enable && !damaged) {
      if (segments.length === 0) {
        if (from && to) vacantWindows.push({ from, to });
      } else {
        for (const seg of segments) {
          if (!seg.occupancy && seg.quota !== 'GNRS' && seg.quota !== 'DMGD') {
            vacantWindows.push({ from: seg.from, to: seg.to });
          }
        }
      }
    }
    const rawNo = b.berthNo ?? b.berthNumber ?? b.berth;
    const numericNo = finiteOrNull(rawNo);
    const berthNo = numericNo !== null ? numericNo : asString(rawNo);
    berths.push({
      berthNo,
      berthCode: asUpper(b.berthCode || b.berthType),
      enable,
      damaged,
      cabinCoupeNo: asString(b.cabinCoupeNameNo || b.cabinCoupeNo) || null,
      status: deriveBerthStatus(enable, damaged, segments, vacantWindows),
      vacantWindows,
      segments,
    });
  }
  berths.sort((a, b) => {
    const an = typeof a.berthNo === 'number' ? a.berthNo : Number.MAX_SAFE_INTEGER;
    const bn = typeof b.berthNo === 'number' ? b.berthNo : Number.MAX_SAFE_INTEGER;
    return an - bn || String(a.berthNo).localeCompare(String(b.berthNo));
  });
  return { coachName, classCode, berths };
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export function validateChartRequest({ trainNo, date, boardingStation }) {
  const cleanTrain = asString(trainNo);
  if (!/^\d{4,6}$/.test(cleanTrain)) throw new ChartError('Invalid train number', 'input', 400);
  const rawBoarding = asUpper(boardingStation);
  // Accept older offline-dataset codes (e.g. CSTM) and send IRCTC the current code (CSMT).
  const cleanBoarding = RADAR_TO_NTES_STATION[rawBoarding] ?? rawBoarding;
  if (!/^[A-Z0-9]{1,10}$/.test(cleanBoarding)) throw new ChartError('Invalid boarding station code', 'input', 400);
  const iso = parseChartDateInput(date || todayIstIso());
  if (!iso) throw new ChartError('Invalid journey date (use YYYY-MM-DD)', 'input', 400);
  return { trainNo: cleanTrain, boardingStation: cleanBoarding, date: iso };
}

/**
 * Create a chart service with its own cache/inflight map and injectable fetch for tests.
 */
export function createChartService(options = {}) {
  const baseUrl = (options.baseUrl || process.env.IRCTC_CHARTS_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  let cookie = options.cookie ?? process.env.IRCTC_COOKIE ?? '';
  const timeoutMs =
    Number.parseInt(String(options.timeoutMs ?? process.env.IRCTC_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS), 10) ||
    DEFAULT_TIMEOUT_MS;
  const attemptTimeoutMs =
    Number.parseInt(
      String(options.attemptTimeoutMs ?? process.env.IRCTC_ATTEMPT_TIMEOUT_MS ?? DEFAULT_ATTEMPT_TIMEOUT_MS),
      10,
    ) || DEFAULT_ATTEMPT_TIMEOUT_MS;
  const cacheTtlRaw = Number.parseInt(String(options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS), 10);
  const cacheTtlMs = Number.isFinite(cacheTtlRaw) ? cacheTtlRaw : DEFAULT_CACHE_TTL_MS;
  const transportMode = String(options.transport || process.env.IRCTC_TRANSPORT || 'auto').toLowerCase();
  const nativeFetch = options.fetchImpl || globalThis.fetch;
  const injectedFetch = Boolean(options.fetchImpl);
  const envPath = options.envPath || DEFAULT_ENV_PATH;
  const bootstrapUrlOption = options.bootstrapUrl || process.env.IRCTC_BOOTSTRAP_URL || '';
  // Cookies are bootstrapped and renewed automatically in memory; writing them to
  // .env is opt-in (dev servers restart when .env changes, which aborts chart loads).
  const persistCookie = options.persistCookie === true;
  const onWarning = typeof options.onWarning === 'function' ? options.onWarning : null;
  // Native fetch also bootstraps page cookies unless disabled. The injected
  // fetch implementation used by tests opts in explicitly via bootstrap: true.
  const allowNativeBootstrap =
    options.bootstrap === true || (options.bootstrap !== false && !injectedFetch);
  const cache = new Map();
  const inflight = new Map();

  let transport = null;
  let useTlsTransport = !options.fetchImpl && transportMode !== 'native';
  if (useTlsTransport) {
    transport = new IrctcTlsTransport({
      attemptTimeoutMs,
      pacingMs: options.pacingMs ?? process.env.IRCTC_PACING_MS,
      maxAttempts: options.maxAttempts ?? process.env.IRCTC_MAX_ATTEMPTS,
      retryWaitMs: options.retryWaitMs,
      tlsModule: options.tlsModule,
      libraryName: options.tlsLibrary,
      bootstrapUrl: bootstrapUrlOption,
      onWarning: options.onWarning,
    });
  }

  let nativeJar = parseCookieHeader(cookie);
  let nativeBootstrapped = false;

  const persistCookieValue = (value) => {
    if (!persistCookie) return;
    try {
      saveCookieToEnv(envPath, value);
    } catch (err) {
      onWarning?.(`could not save renewed IRCTC cookie to .env: ${err?.message || err}`);
    }
  };

  const rememberCookie = (value) => {
    if (!value || value === cookie) return;
    cookie = value;
    nativeJar = parseCookieHeader(value);
    persistCookieValue(value);
  };

  const syncCookieFromNativeJar = () => {
    if (nativeJar.size === 0) return;
    const next = formatCookieHeader(nativeJar);
    if (next !== cookie) {
      cookie = next;
      persistCookieValue(next);
    }
  };

  const bootstrapPageUrl = (targetUrl) => {
    if (bootstrapUrlOption) return bootstrapUrlOption;
    try {
      return `${new URL(targetUrl).origin}/online-charts/`;
    } catch {
      return 'https://www.irctc.co.in/online-charts/';
    }
  };

  const bootstrapNative = async (targetUrl, signal) => {
    const pageUrl = bootstrapPageUrl(targetUrl);
    const headers = {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-GB,en-IN;q=0.9,en-US;q=0.8,en;q=0.7',
      'User-Agent': BROWSER_UA,
    };
    try {
      const timeoutSignal = AbortSignal.timeout(attemptTimeoutMs);
      const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const pageRes = await nativeFetch(pageUrl, { method: 'GET', headers, signal: combined });
      if (signal?.aborted) throw signal.reason ?? new Error('The operation was aborted');
      const previous = nativeJar;
      nativeJar = new Map();
      absorbCookies(nativeJar, pageRes);
      if (nativeJar.size > 0) {
        nativeBootstrapped = true;
        syncCookieFromNativeJar();
        return true;
      }
      nativeJar = previous;
      onWarning?.(`cookie bootstrap GET ${pageUrl} answered ${pageRes.status || 'no answer'}`);
      return false;
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err;
      onWarning?.(
        `cookie bootstrap GET ${pageUrl} failed (${err instanceof Error ? err.message : String(err)})`,
      );
      return false;
    }
  };

  const nativeRequest = async (url, opts = {}) => {
    const requestHeaders = { ...(opts.headers || {}) };
    const applyCookie = () => {
      for (const key of Object.keys(requestHeaders)) {
        if (key.toLowerCase() === 'cookie') delete requestHeaders[key];
      }
      if (nativeJar.size > 0) requestHeaders.Cookie = formatCookieHeader(nativeJar);
    };
    if (nativeJar.size === 0 && !nativeBootstrapped && allowNativeBootstrap) {
      await bootstrapNative(url, opts.signal);
    }
    applyCookie();
    let refreshed = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await nativeFetch(url, { ...opts, headers: requestHeaders });
      absorbCookies(nativeJar, res);
      syncCookieFromNativeJar();
      if ((res.status === 401 || res.status === 403) && !refreshed && allowNativeBootstrap) {
        refreshed = true;
        nativeBootstrapped = false;
        const ok = await bootstrapNative(url, opts.signal);
        if (ok) {
          applyCookie();
          continue;
        }
        return res;
      }
      return res;
    }
  };

  const fetchImpl = async (url, opts = {}) => {
    if (useTlsTransport && transport) {
      try {
        const res = await transport.request(url, {
          method: opts.method || 'GET',
          headers: opts.headers || {},
          body: typeof opts.body === 'string' || opts.body == null ? opts.body : String(opts.body),
          timeoutMs: attemptTimeoutMs,
          signal: opts.signal,
        });
        if (res.cookie && res.cookie !== cookie) {
          rememberCookie(res.cookie);
        }
        return new Response(res.text ?? '', {
          status: res.status ?? 200,
          headers: res.headers || {},
        });
      } catch (err) {
        if (err instanceof TransportBlockedError) {
          throw new ChartError(err.message, 'blocked', 502);
        }
        if (err instanceof TransportUnavailableError) {
          // Native TLS library is missing/broken: fall back to plain fetch for this service.
          useTlsTransport = false;
          try {
            transport?.close();
          } catch {
            // ignore
          }
          onWarning?.(`${err.message}; falling back to native fetch`);
        } else {
          throw err;
        }
      }
    }
    return nativeRequest(url, opts);
  };

  const ctx = {
    fetchImpl,
    baseUrl,
    timeoutMs,
    get cookie() {
      return cookie;
    },
  };
  const baseCache = new Map();
  const baseInflight = new Map();
  const layoutCache = new Map();
  const layoutInflight = new Map();

  function cacheGet(map, key) {
    const hit = map.get(key);
    if (hit && Date.now() - hit.at <= cacheTtlMs) return hit.value;
    if (cacheTtlMs <= 0) map.delete(key);
    return null;
  }

  function cacheSet(map, key, value) {
    if (cacheTtlMs <= 0) return;
    if (map.size > 100) {
      const oldest = [...map.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 25);
      for (const [k] of oldest) map.delete(k);
    }
    map.set(key, { at: Date.now(), value });
  }

  async function loadBase({ trainNo, date, boardingStation }) {
    const compRaw = await postChart(
      'trainComposition',
      { trainNo, jDate: date, boardingStation },
      ctx,
    );
    const comp = normalizeComposition(compRaw, { requestDate: date, boardingStation });
    if (!comp.trainNo) {
      comp.trainNo = trainNo;
    } else if (comp.trainNo !== trainNo) {
      throw new ChartError(
        `IRCTC trainComposition answered for train ${comp.trainNo}, not ${trainNo}`,
        'upstream',
        502,
      );
    }
    const coachClassByCoach = new Map(comp.coaches.map((c) => [c.coachName, c.classCode]));
    const classCodes = [...new Set(comp.coaches.map((c) => c.classCode).filter(Boolean))];
    // The chart page uses the second chart whenever chartTwoDate is present
    // (falling back to the composition flag when the date is absent).
    const hasSecondChart =
      Boolean(comp.chartTwoDate) || (comp.chartStatus.chartTwoFlag != null && comp.chartStatus.chartTwoFlag > 0);
    const chartType = hasSecondChart ? 2 : 1;
    // Follow-up chart calls key off the date string the composition response reported.
    const chartDateValue = comp.trainStartDate || comp.journeyDate;

    const classTasks = classCodes.map(async (cls) => {
      const body = {
        trainNo,
        boardingStation,
        remoteStation: comp.remote,
        trainSourceStation: comp.from,
        jDate: chartDateValue,
        cls,
        chartType,
      };
      const warningFor = (err) => ({
        scope: 'vacant-berths',
        classCode: cls,
        code: err instanceof ChartError ? err.code : 'upstream',
        message: err instanceof Error ? err.message : String(err),
      });
      try {
        const raw = await postChart('vacantBerth', body, ctx);
        return { rows: normalizeVacantBerths(raw, cls, coachClassByCoach), warnings: [] };
      } catch (err) {
        if (err instanceof ChartError && err.code === 'not-prepared') return { rows: [], warnings: [] };
        // Blocked responses are not retried; surface a warning instead of pretending
        // there are zero vacant segments.
        if (err instanceof ChartError && err.code === 'blocked') {
          return { rows: [], warnings: [warningFor(err)] };
        }
        // Fallback to the other chart type once, then record a warning for this class.
        try {
          const raw = await postChart('vacantBerth', { ...body, chartType: chartType === 1 ? 2 : 1 }, ctx);
          return { rows: normalizeVacantBerths(raw, cls, coachClassByCoach), warnings: [] };
        } catch (fallbackErr) {
          const finalErr = fallbackErr instanceof ChartError ? fallbackErr : err;
          return { rows: [], warnings: [warningFor(finalErr)] };
        }
      }
    });
    const classResults = await Promise.all(classTasks);
    const vacantBerths = classResults.flatMap((r) => r.rows);
    const warnings = classResults.flatMap((r) => r.warnings);
    const seen = new Set();
    const dedupedVacant = vacantBerths.filter((v) => {
      const key = `${v.coachName}|${v.berthNumber}|${v.from}|${v.to}|${v.splitNo ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return {
      source: 'IRCTC Online Charts',
      fetchedAt: Date.now(),
      request: { trainNo, date, boardingStation, includeLayouts: false },
      trainNo: comp.trainNo,
      trainName: comp.trainName,
      from: comp.from,
      to: comp.to,
      destinationStation: comp.destinationStation,
      boardingStation: comp.boardingStation,
      requestedDate: comp.requestedDate,
      journeyDate: comp.journeyDate,
      trainStartDate: comp.trainStartDate,
      remote: comp.remote,
      nextRemote: comp.nextRemote,
      chartOneDate: comp.chartOneDate,
      chartTwoDate: comp.chartTwoDate,
      chartStatus: comp.chartStatus,
      coaches: comp.coaches,
      vacantBerths: dedupedVacant,
      layouts: [],
      warnings,
      partial: warnings.length > 0,
    };
  }

  async function getBase(clean) {
    const key = `${clean.trainNo}|${clean.date}|${clean.boardingStation}`;
    const hit = cacheGet(baseCache, key);
    if (hit) return hit;
    if (baseInflight.has(key)) return baseInflight.get(key);
    const promise = loadBase(clean)
      .then((value) => {
        cacheSet(baseCache, key, value);
        return value;
      })
      .finally(() => {
        baseInflight.delete(key);
      });
    baseInflight.set(key, promise);
    return promise;
  }

  async function loadLayoutForCoach(base, { trainNo, date, boardingStation }, coach) {
    const layoutKey = `${trainNo}|${date}|${boardingStation}|${coach.coachName}|${coach.classCode}`;
    const hit = cacheGet(layoutCache, layoutKey);
    if (hit) return { layout: hit, warning: null };
    if (layoutInflight.has(layoutKey)) return layoutInflight.get(layoutKey);
    const chartDateValue = base.trainStartDate || base.journeyDate;
    const variants = [
      {
        trainNo,
        boardingStation,
        remoteStation: base.remote,
        trainSourceStation: base.from,
        jDate: chartDateValue,
        coach: coach.coachName,
        cls: coach.classCode,
      },
      {
        trainNo,
        jDate: chartDateValue,
        boardingStation: base.remote || boardingStation,
        coach: coach.coachName,
        cls: coach.classCode,
      },
    ];
    const promise = (async () => {
      let lastWarning = null;
      for (const body of variants) {
        try {
          const raw = await postChart('coachComposition', body, ctx);
          if (!Array.isArray(raw?.bdd)) continue;
          const layout = normalizeCoachLayout(raw, {
            coachName: coach.coachName,
            classCode: coach.classCode,
            from: base.from,
            to: base.to,
          });
          if (layout.berths.length > 0) return { layout, warning: null };
          return { layout: null, warning: null };
        } catch (err) {
          lastWarning = {
            scope: 'layout',
            coach: coach.coachName,
            classCode: coach.classCode,
            code: err instanceof ChartError ? err.code : 'upstream',
            message: err instanceof Error ? err.message : String(err),
          };
          // Blocked requests are not retried; surface the block to the caller.
          if (err instanceof ChartError && err.code === 'blocked') break;
          // Otherwise try the next request variant.
        }
      }
      if (lastWarning?.code === 'not-prepared') lastWarning = null;
      return { layout: null, warning: lastWarning };
    })()
      .then((result) => {
        if (result.layout) cacheSet(layoutCache, layoutKey, result.layout);
        return result;
      })
      .finally(() => {
        layoutInflight.delete(layoutKey);
      });
    layoutInflight.set(layoutKey, promise);
    return promise;
  }

  async function loadAllLayouts(base, clean) {
    const layoutCoaches = base.coaches.filter((c) => {
      if (!c.coachName || !c.classCode) return false;
      if (/^(ENG|SLR|EOG|LPR|PWR|GENJ|GRD)$/i.test(c.coachName)) return false;
      return true;
    });
    const capped = layoutCoaches.slice(0, MAX_LAYOUT_COACHES);
    const results = await mapWithConcurrency(capped, MAX_CONCURRENT_LAYOUTS, (coach) =>
      loadLayoutForCoach(base, clean, coach),
    );
    const layouts = [];
    const warnings = [];
    for (const result of results) {
      if (result.layout) layouts.push(result.layout);
      if (result.warning) warnings.push(result.warning);
    }
    return { layouts, warnings };
  }

  return {
    async getChart(params) {
      const clean = validateChartRequest(params);
      // Layouts are expensive (one upstream call per coach), so all-coach layout
      // loading is explicit opt-in; the UI fetches the selected coach lazily.
      const includeLayouts = params.includeLayouts === true;
      const key = `${clean.trainNo}|${clean.date}|${clean.boardingStation}|${includeLayouts ? 1 : 0}`;
      const hit = cacheGet(cache, key);
      if (hit) return hit;
      if (inflight.has(key)) return inflight.get(key);
      const promise = (async () => {
        const base = await getBase(clean);
        const layoutResult = includeLayouts ? await loadAllLayouts(base, clean) : { layouts: [], warnings: [] };
        const warnings = [...(base.warnings ?? []), ...layoutResult.warnings];
        return {
          ...base,
          fetchedAt: Date.now(),
          request: { ...clean, includeLayouts },
          layouts: layoutResult.layouts,
          warnings,
          partial: warnings.length > 0,
        };
      })()
        .then((value) => {
          cacheSet(cache, key, value);
          return value;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, promise);
      return promise;
    },

    async getCoachLayout(params) {
      const clean = validateChartRequest(params);
      const coachName = asUpper(params.coach);
      if (!/^[A-Z0-9]{1,12}$/.test(coachName)) {
        throw new ChartError('Invalid coach name', 'input', 400);
      }
      const classCode = asUpper(params.classCode);
      const base = await getBase(clean);
      const matches = base.coaches.filter(
        (c) => c.coachName === coachName && (!classCode || c.classCode === classCode),
      );
      if (matches.length === 0) {
        throw new ChartError(
          `Coach ${coachName} is not in train ${clean.trainNo}'s composition${classCode ? ` for class ${classCode}` : ''}`,
          'input',
          404,
        );
      }
      const coach = matches[0];
      const { layout, warning } = await loadLayoutForCoach(base, clean, coach);
      const warnings = [...(base.warnings ?? [])];
      if (warning) warnings.push(warning);
      return {
        ...base,
        fetchedAt: Date.now(),
        request: {
          ...clean,
          includeLayouts: false,
          coach: coach.coachName,
          classCode: coach.classCode,
        },
        layouts: layout ? [layout] : [],
        warnings,
        partial: warnings.length > 0,
      };
    },

    clearCache() {
      cache.clear();
      baseCache.clear();
      layoutCache.clear();
    },
    close() {
      try {
        transport?.close();
      } catch {
        // ignore
      }
    },
  };
}
