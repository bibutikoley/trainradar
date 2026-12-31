/**
 * Browser-fingerprint transport for the IRCTC chart client.
 *
 * IRCTC's Akamai edge holds plain Node fetch/http2 requests until timeout.
 * node-awesome-tls (MIT) drives bogdanfinn/tls-client in-process with real
 * browser TLS/HTTP2 profiles. We cycle Chrome/Safari/Firefox profiles with a
 * fresh session per attempt, pace requests, retry held attempts, and absorb
 * Set-Cookie renewals. If the native TLS library is unavailable the chart
 * service falls back to native fetch.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DEFAULT_LIBRARY = 'node-awesome-tls';

const PRESET_CYCLE = [
  { identifier: 'chrome_144', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36' },
  { identifier: 'safari_16_0', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Safari/605.1.15' },
  { identifier: 'firefox_148', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:148.0) Gecko/20100101 Firefox/148.0' },
];

const DEFAULT_PACING_MS = 800;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 8000;
const DEFAULT_RETRY_WAIT_MS = 1500;
const DEFAULT_MAX_ATTEMPTS = 5;

export class TransportUnavailableError extends Error {
  constructor(message = 'IRCTC browser-fingerprint transport is unavailable') {
    super(message);
    this.name = 'TransportUnavailableError';
    this.code = 'transport-unavailable';
  }
}

export class TransportBlockedError extends Error {
  constructor(message = 'IRCTC held or refused the request') {
    super(message);
    this.name = 'TransportBlockedError';
    this.code = 'blocked';
  }
}

export function parseCookieHeader(header) {
  const jar = new Map();
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name) jar.set(name, value);
  }
  return jar;
}

export function formatCookieHeader(jar) {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function headerValue(headers, wanted) {
  if (!headers) return undefined;
  const lower = wanted.toLowerCase();
  if (typeof headers.get === 'function') {
    if (lower === 'set-cookie' && typeof headers.getSetCookie === 'function') {
      const all = headers.getSetCookie();
      if (all && all.length) return all;
    }
    const direct = headers.get(wanted);
    return direct == null ? undefined : direct;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/**
 * Absorb Set-Cookie headers and node-awesome-tls `cookies` objects into a jar.
 * Shared by the TLS transport and the native-fetch cookie fallback.
 */
export function absorbCookies(jar, response) {
  const setCookie = headerValue(response?.headers, 'set-cookie');
  const items = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const item of items) {
    for (const chunk of String(item).split(/,\s*(?=[^;,=\s]+=)/)) {
      const pair = chunk.split(';', 1)[0].trim();
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (name) jar.set(name, value);
    }
  }
  if (response?.cookies && typeof response.cookies === 'object') {
    for (const [name, value] of Object.entries(response.cookies)) {
      if (name && typeof value === 'string') jar.set(name, value);
    }
  }
  return jar;
}

function retryAfterMs(value, fallbackMs = 5000, capMs = 120_000) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw == null) return fallbackMs;
  const text = String(raw).trim();
  if (/^\d+$/.test(text)) return Math.min(Number(text) * 1000, capMs);
  const when = Date.parse(text);
  if (Number.isFinite(when)) return Math.min(Math.max(when - Date.now(), 1000), capMs);
  return fallbackMs;
}

function abortError() {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  err.code = 'ABORT_ERR';
  return err;
}

function abortReason(signal) {
  const reason = signal?.reason;
  if (reason && typeof reason === 'object') return reason;
  return abortError();
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}

function sleep(ms, signal) {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class IrctcTlsTransport {
  constructor(options = {}) {
    this.attemptTimeoutMs = Number(options.attemptTimeoutMs) || DEFAULT_ATTEMPT_TIMEOUT_MS;
    const pacing = Number(options.pacingMs);
    this.pacingMs = Number.isFinite(pacing) && pacing >= 0 ? pacing : DEFAULT_PACING_MS;
    const retryWait = Number(options.retryWaitMs);
    this.retryWaitMs = Number.isFinite(retryWait) && retryWait >= 0 ? retryWait : DEFAULT_RETRY_WAIT_MS;
    this.maxAttempts = Number(options.maxAttempts) || DEFAULT_MAX_ATTEMPTS;
    this.onWarning =
      typeof options.onWarning === 'function'
        ? options.onWarning
        : (message) => process.stderr.write(`[irctc] ${message}\n`);
    this.libraryName = options.libraryName || DEFAULT_LIBRARY;
    this.bootstrapUrl = options.bootstrapUrl || process.env.IRCTC_BOOTSTRAP_URL || '';
    this._injectedModule = options.tlsModule || null;
    this._api = null;
    this._initPromise = null;
    this._broken = false;
    this._closed = false;
    this._jar = new Map();
    this._bootstrappedAt = 0;
    this._lastRequestAt = 0;
    this._queue = Promise.resolve();
    this._cooldownUntil = 0;
    this._consecutiveBlocked = 0;
  }

  async _ensureApi() {
    if (this._api) return this._api;
    if (this._broken) throw new TransportUnavailableError('IRCTC browser-fingerprint transport stopped earlier');
    if (!this._initPromise) {
      this._initPromise = (async () => {
        let mod = this._injectedModule;
        if (!mod) {
          try {
            mod = require(this.libraryName);
          } catch (err) {
            throw new TransportUnavailableError(
              `could not load ${this.libraryName} (${err instanceof Error ? err.message : String(err)})`,
            );
          }
        }
        const api = mod && mod.initTLS ? mod : mod?.default;
        if (!api || typeof api.initTLS !== 'function' || typeof api.Session !== 'function') {
          throw new TransportUnavailableError(`${this.libraryName} did not expose initTLS/Session`);
        }
        try {
          await api.initTLS();
        } catch (err) {
          throw new TransportUnavailableError(
            `could not initialize ${this.libraryName} (${err instanceof Error ? err.message : String(err)})`,
          );
        }
        this._api = api;
        return api;
      })();
    }
    try {
      return await this._initPromise;
    } catch (err) {
      this._broken = true;
      this._initPromise = null;
      throw err instanceof TransportUnavailableError
        ? err
        : new TransportUnavailableError(err instanceof Error ? err.message : String(err));
    }
  }

  _absorbCookies(response) {
    absorbCookies(this._jar, response);
  }

  async _pace(signal) {
    const wait = this.pacingMs - (Date.now() - this._lastRequestAt);
    if (wait > 0) await sleep(wait, signal);
    throwIfAborted(signal);
  }

  _bootstrapUrlFor(targetUrl) {
    if (this.bootstrapUrl) return this.bootstrapUrl;
    try {
      return `${new URL(targetUrl).origin}/online-charts/`;
    } catch {
      return 'https://www.irctc.co.in/online-charts/';
    }
  }

  /** Load the public charts HTML page and capture fresh Akamai session cookies. */
  async _bootstrap(api, targetUrl, signal) {
    throwIfAborted(signal);
    const pageUrl = this._bootstrapUrlFor(targetUrl);
    const clientId = api.ClientIdentifier || {};
    const preset = PRESET_CYCLE[0];
    await this._pace(signal);
    const session = new api.Session({
      clientIdentifier: clientId.chrome_144 || preset.identifier,
      timeout: this.attemptTimeoutMs,
      randomTlsExtensionOrder: false,
      headers: {
        'user-agent': preset.userAgent,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'accept-language': 'en-GB,en-IN;q=0.9,en-US;q=0.8,en;q=0.7',
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'none',
        'upgrade-insecure-requests': '1',
      },
    });
    this._lastRequestAt = Date.now();
    try {
      const response = await session.get(pageUrl, { followRedirects: true });
      throwIfAborted(signal);
      const status = Number(response?.status) || 0;
      if (status !== 200) {
        this.onWarning(`cookie bootstrap GET ${pageUrl} answered ${status || 'no answer'}`);
        return false;
      }
      const previous = this._jar;
      this._jar = new Map();
      this._absorbCookies(response);
      if (!this._jar.size) {
        this._jar = previous;
        this.onWarning(`cookie bootstrap GET ${pageUrl} returned no cookies`);
        return false;
      }
      this._bootstrappedAt = Date.now();
      return true;
    } catch (err) {
      if (signal?.aborted) throw abortReason(signal);
      this.onWarning(
        `cookie bootstrap GET ${pageUrl} failed (${err instanceof Error ? err.message : String(err)})`,
      );
      return false;
    } finally {
      await session.close().catch(() => {});
    }
  }

  async _perform(url, options = {}) {
    const signal = options.signal;
    throwIfAborted(signal);
    if (this._closed) throw new TransportUnavailableError('IRCTC transport was closed');
    if (this._cooldownUntil > Date.now()) {
      const waitSeconds = Math.max(1, Math.ceil((this._cooldownUntil - Date.now()) / 1000));
      throw new TransportBlockedError(
        `IRCTC chart requests are paused after recent timeouts; try again in about ${waitSeconds}s.`,
      );
    }
    const api = await this._ensureApi();
    throwIfAborted(signal);
    const method = String(options.method || 'GET').toUpperCase();
    const baseHeaders = { ...(options.headers || {}) };
    const providedCookie = headerValue(baseHeaders, 'cookie');
    for (const key of Object.keys(baseHeaders)) {
      const lower = key.toLowerCase();
      if (lower === 'cookie' || lower === 'user-agent') delete baseHeaders[key];
    }
    if (providedCookie != null && !this._jar.size && providedCookie) {
      this._jar = parseCookieHeader(providedCookie);
    }
    const body = typeof options.body === 'string' ? options.body : options.body == null ? undefined : String(options.body);
    const timeoutMs = Number(options.timeoutMs) || this.attemptTimeoutMs;
    const maxAttempts = Math.max(1, Math.min(Number(options.maxAttempts) || this.maxAttempts, 10));
    const clientId = api.ClientIdentifier || {};
    const profileIds = [
      clientId.chrome_144 || PRESET_CYCLE[0].identifier,
      clientId.safari_16_0 || PRESET_CYCLE[1].identifier,
      clientId.firefox_148 || PRESET_CYCLE[2].identifier,
    ];

    if (!this._jar.size) {
      throwIfAborted(signal);
      const bootstrapped = await this._bootstrap(api, url, signal);
      if (!bootstrapped) {
        this.onWarning('could not obtain fresh IRCTC page cookies automatically; trying request anyway');
      }
    }

    let lastProblem = 'no attempt was made';
    let refreshedCookies = false;
    const refreshCookies = async (reason) => {
      if (refreshedCookies) return false;
      refreshedCookies = true;
      throwIfAborted(signal);
      this.onWarning(`${url} ${reason}; attempting automatic cookie refresh`);
      const ok = await this._bootstrap(api, url, signal);
      if (ok) this.onWarning('refreshed IRCTC page cookies; retrying');
      return ok;
    };
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      throwIfAborted(signal);
      if (this._closed) throw new TransportUnavailableError('IRCTC transport was closed');
      await this._pace(signal);
      const preset = PRESET_CYCLE[attempt % PRESET_CYCLE.length];
      const headers = {
        ...baseHeaders,
        'user-agent': preset.userAgent,
      };
      if (this._jar.size) headers.cookie = formatCookieHeader(this._jar);
      const session = new api.Session({
        clientIdentifier: profileIds[attempt % profileIds.length],
        headers,
        timeout: timeoutMs,
        // Shuffling extensions breaks the exact profile match Akamai expects.
        randomTlsExtensionOrder: false,
      });
      this._lastRequestAt = Date.now();
      let response;
      try {
        response = method === 'GET' ? await session.get(url) : await session.post(url, { body });
      } catch (err) {
        lastProblem = `request failed (${err instanceof Error ? err.message : String(err)})`;
        await session.close().catch(() => {});
        if (signal?.aborted) throw abortReason(signal);
        if (await refreshCookies('failed or timed out')) {
          attempt -= 1;
          continue;
        }
        this.onWarning(`${method} ${url} failed (${lastProblem}; attempt ${attempt + 1}/${maxAttempts}, profile ${preset.identifier}); retrying`);
        await sleep(this.retryWaitMs * (attempt + 1), signal);
        continue;
      }
      await session.close().catch(() => {});
      if (signal?.aborted) throw abortReason(signal);

      const status = Number(response?.status) || 0;
      if (status === 0) {
        lastProblem = `no answer within ${timeoutMs}ms`;
        if (await refreshCookies('got no answer (held request)')) {
          attempt -= 1;
          continue;
        }
        this.onWarning(`${method} ${url} got no answer in ${timeoutMs}ms (attempt ${attempt + 1}/${maxAttempts}, profile ${preset.identifier}); retrying`);
        await sleep(this.retryWaitMs * (attempt + 1), signal);
        continue;
      }
      if (status === 429) {
        const wait = retryAfterMs(headerValue(response.headers, 'retry-after'));
        this.onWarning(`HTTP 429 from ${url}; waiting ${wait}ms as asked`);
        await sleep(wait, signal);
        lastProblem = 'HTTP 429 (rate limited)';
        continue;
      }
      if (status === 401 || status === 403) {
        lastProblem = `HTTP ${status} (refused)`;
        if (await refreshCookies(`answered HTTP ${status}`)) {
          attempt -= 1;
          continue;
        }
        this.onWarning(`${url} answered HTTP ${status} (attempt ${attempt + 1}/${maxAttempts}); retrying`);
        await sleep(this.retryWaitMs * (attempt + 1), signal);
        continue;
      }
      if (status >= 500) {
        lastProblem = `HTTP ${status} (server error)`;
        this.onWarning(`${url} answered HTTP ${status} (attempt ${attempt + 1}/${maxAttempts}); retrying`);
        await sleep(this.retryWaitMs * (attempt + 1), signal);
        continue;
      }

      this._absorbCookies(response);
      const contentType = headerValue(response.headers, 'content-type');
      const text = typeof response.body === 'string'
        ? response.body
        : response.body == null
          ? ''
          : String(response.body);
      this._consecutiveBlocked = 0;
      this._cooldownUntil = 0;
      return {
        status,
        headers: contentType ? { 'content-type': Array.isArray(contentType) ? contentType[0] : String(contentType) } : {},
        text,
        cookie: this._jar.size ? formatCookieHeader(this._jar) : '',
      };
    }

    this._consecutiveBlocked += 1;
    const cooldownMs = 15_000 * Math.min(this._consecutiveBlocked, 4);
    this._cooldownUntil = Date.now() + cooldownMs;
    throw new TransportBlockedError(
      `IRCTC did not answer ${url} after ${maxAttempts} attempts (${lastProblem}). ` +
        `Page cookies were refreshed automatically; IRCTC appears to be temporarily holding requests from ` +
        `this connection. Paused for ${Math.round(cooldownMs / 1000)}s — try again after that.`,
    );
  }

  /**
   * @param {string} url
   * @param {{method?: string, headers?: Record<string,string>, body?: string|null, timeoutMs?: number, maxAttempts?: number, signal?: AbortSignal}} options
   * @returns {Promise<{status:number, headers:Record<string,string>, text:string, cookie?:string}>}
   */
  request(url, options = {}) {
    if (this._closed) {
      return Promise.reject(new TransportUnavailableError('IRCTC transport was closed'));
    }
    const signal = options.signal;
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const run = this._queue.then(() => {
      throwIfAborted(signal);
      return this._perform(url, options);
    });
    this._queue = run.then(() => undefined, () => undefined);
    if (!signal) return run;
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => signal.removeEventListener('abort', onAbort);
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };
      const onAbort = () => settle(reject, abortReason(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      run.then(
        (value) => settle(resolve, value),
        (err) => settle(reject, err),
      );
    });
  }

  close() {
    this._closed = true;
    this._queue = Promise.resolve();
    try {
      this._api?.destroyTLS?.();
    } catch {
      // ignore
    }
  }
}
