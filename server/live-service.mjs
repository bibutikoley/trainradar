/**
 * Live fleet service: continuously polls NTES GetTrainInstance for every train in the
 * timetable dataset, keeps the verified-running set in memory, persists a snapshot to
 * disk for instant startup, and fetches on-demand detail (full run) / station boards
 * with short-lived caches.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  NTES_SOURCE,
  RADAR_TO_NTES_STATION,
  fetchFullRun,
  fetchStationBoard,
  fetchTrainInstance,
  istDayIndex,
  normalizeFullRun,
  normalizeSchedule,
  normalizeStationBoard,
  parseTrainPosition,
  selectActiveInstance,
} from './ntes.mjs';

const CACHE_VERSION = 1;
const SCHEDULE_CACHE_VERSION = 2;
const LIVE_STALE_AFTER_MS = 4 * 60_000;
const SCHEDULE_MAX_AGE_MS = 24 * 60 * 60_000;
const SCHEDULE_RETRY_MS = 60_000;
const TRAIN_RUN_TTL_MS = 20_000;
const STATION_BOARD_TTL_MS = 40_000;
const ERROR_VALUE_TTL_MS = 12_000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export class LiveService {
  /**
   * @param {object} options
   * @param {string} options.radarDataPath  path to public/data/radar.json (train number list)
   * @param {string} [options.cachePath]   disk snapshot path (.cache/live-state.json)
   * @param {number} [options.concurrency]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.sweepPauseMs]
   * @param {(msg: string) => void} [options.log]
   */
  constructor(options = {}) {
    this.radarDataPath = options.radarDataPath;
    this.cachePath = options.cachePath || null;
    this.scheduleCachePath =
      options.scheduleCachePath ||
      process.env.NTES_SCHEDULES_CACHE_PATH ||
      (this.cachePath ? path.join(path.dirname(this.cachePath), 'ntes-schedules.json') : null);
    this.concurrency = clampInt(options.concurrency ?? process.env.NTES_CONCURRENCY, 8, 1, 16);
    this.timeoutMs = clampInt(options.timeoutMs ?? process.env.NTES_TIMEOUT_MS, 9_000, 1_500, 30_000);
    this.sweepPauseMs = clampInt(options.sweepPauseMs ?? process.env.NTES_SWEEP_PAUSE_MS, 4_000, 0, 60_000);
    this.scheduleConcurrency = clampInt(options.scheduleConcurrency ?? process.env.NTES_SCHEDULE_CONCURRENCY, 4, 1, 8);
    this.scheduleBatchSize = clampInt(options.scheduleBatchSize ?? process.env.NTES_SCHEDULE_BATCH, 30, 1, 100);
    this.log = options.log || ((msg) => console.log(`[live] ${msg}`));

    /** @type {string[]} */
    this.trainNumbers = [];
    this.state = {
      trains: [],
      sweep: {
        startedAt: null,
        completedAt: null,
        durationMs: null,
        count: 0,
        total: 0,
        found: 0,
        active: 0,
        errors: 0,
      },
      refreshing: false,
      lastError: null,
      fatalError: null,
      loadedFromCache: false,
      /** @type {Map<string, {fetchedAt: number, startDate: string, schedule: any}>} */
      schedules: new Map(),
      scheduleVersion: Date.now(),
      scheduleUpdatedAt: null,
    };
    /** @type {Map<string, {at: number, ttl: number, value: any}>} */
    this.cache = new Map();
    /** @type {Map<string, Promise<any>>} */
    this.inflight = new Map();
    this.#started = false;
    this.#stopped = false;
    this.#loop = null;
    this.#timer = null;
    this.#wake = null;
    this.#scheduleTimer = null;
    this.#scheduleWake = null;
    this.#scheduleQueue = [];
    this.#scheduleQueued = new Set();
    this.#scheduleRetryAfter = new Map();
    this.#lastScheduleSave = 0;
  }

  #started;
  #stopped;
  #loop;
  #timer;
  #wake;
  #scheduleLoop;
  #scheduleTimer;
  #scheduleWake;
  #scheduleQueue;
  #scheduleQueued;
  #scheduleRetryAfter;
  #lastScheduleSave;

  start() {
    if (this.#started) return this;
    this.#started = true;
    try {
      this.#loadTrainNumbers();
      this.#loadCacheSync();
      this.#loadScheduleCacheSync();
    } catch (err) {
      this.state.fatalError = err instanceof Error ? err.message : String(err);
      this.log(`startup error: ${this.state.fatalError}`);
      return this;
    }
    this.#loop = this.#runLoop();
    this.#scheduleLoop = this.#runScheduleLoop();
    return this;
  }

  stop() {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    if (this.#scheduleTimer) clearTimeout(this.#scheduleTimer);
    this.#wake?.();
    this.#scheduleWake?.();
    this.#saveScheduleCache(true);
  }

  // ---------- setup / cache ----------

  #loadTrainNumbers() {
    const raw = fs.readFileSync(this.radarDataPath, 'utf8');
    const data = JSON.parse(raw);
    const numbers = [];
    const seen = new Set();
    for (const t of data?.trains || []) {
      const no = String(t?.n || '').trim();
      if (!/^\d{1,6}$/.test(no) || seen.has(no)) continue;
      seen.add(no);
      numbers.push(no);
    }
    if (numbers.length === 0) throw new Error(`No trains found in ${this.radarDataPath}`);
    this.trainNumbers = numbers;
    this.state.sweep.total = numbers.length;
  }

  #loadCacheSync() {
    if (!this.cachePath) return;
    let cache;
    try {
      if (!fs.existsSync(this.cachePath)) return;
      cache = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
    } catch (err) {
      this.log(`could not read live cache: ${err instanceof Error ? err.message : err}`);
      return;
    }
    if (!cache || cache.version !== CACHE_VERSION || !Array.isArray(cache.trains)) return;
    const trains = [];
    for (const rec of cache.trains) {
      if (!rec || typeof rec !== 'object') continue;
      const trainNo = String(rec.trainNo || '');
      const startDay = Number(rec.startDay);
      const eventAbsMin = Number(rec.eventAbsMin);
      const delayMin = Number(rec.delayMin);
      if (!/^\d{1,6}$/.test(trainNo) || !Number.isFinite(startDay) || !Number.isFinite(eventAbsMin)) continue;
      const event = rec.event === 'AR' ? 'AR' : 'DR';
      trains.push({
        trainNo,
        startDay,
        startDate: String(rec.startDate || ''),
        event,
        code: String(rec.code || ''),
        stationName: String(rec.stationName || ''),
        eventAbsMin,
        delayMin: Number.isFinite(delayMin) ? delayMin : 0,
        excp: String(rec.excp || ''),
        syncedAt: Number(rec.syncedAt) || Number(cache.savedAt) || Date.now(),
      });
    }
    const prevSweep = cache.sweep && typeof cache.sweep === 'object' ? cache.sweep : {};
    this.state.trains = trains;
    this.state.sweep = {
      startedAt: Number(prevSweep.startedAt) || null,
      completedAt: Number(prevSweep.completedAt) || Number(cache.savedAt) || null,
      durationMs: Number(prevSweep.durationMs) || null,
      count: Number(prevSweep.count) || 0,
      total: this.trainNumbers.length,
      found: Number(prevSweep.found) || 0,
      active: trains.length,
      errors: Number(prevSweep.errors) || 0,
    };
    this.state.loadedFromCache = true;
  }

  #saveCache(completedAt) {
    if (!this.cachePath) return;
    try {
      fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
      const tmp = `${this.cachePath}.${process.pid}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({
          version: CACHE_VERSION,
          savedAt: completedAt,
          sweep: this.state.sweep,
          trains: this.state.trains,
        }),
      );
      fs.renameSync(tmp, this.cachePath);
    } catch (err) {
      this.log(`could not write live cache: ${err instanceof Error ? err.message : err}`);
    }
  }

  #loadScheduleCacheSync() {
    if (!this.scheduleCachePath) return;
    let cache;
    try {
      if (!fs.existsSync(this.scheduleCachePath)) return;
      cache = JSON.parse(fs.readFileSync(this.scheduleCachePath, 'utf8'));
    } catch (err) {
      this.log(`could not read schedule cache: ${err instanceof Error ? err.message : err}`);
      return;
    }
    if (!cache || cache.version !== SCHEDULE_CACHE_VERSION || !cache.schedules || typeof cache.schedules !== 'object') return;
    let loaded = 0;
    for (const [no, entry] of Object.entries(cache.schedules)) {
      if (!/^\d{1,6}$/.test(no) || !entry || typeof entry !== 'object') continue;
      const s = entry.s;
      if (!s || !Array.isArray(s.stops) || s.stops.length < 2) continue;
      this.state.schedules.set(no, {
        fetchedAt: Number(entry.f) || Date.now(),
        startDate: String(entry.sd || ''),
        schedule: s,
      });
      loaded++;
    }
    if (loaded > 0) {
      this.state.scheduleVersion = Date.now();
      this.state.scheduleUpdatedAt = Number(cache.savedAt) || null;
      this.log(`loaded ${loaded} cached NTES schedules`);
    }
  }

  #saveScheduleCache(force = false) {
    if (!this.scheduleCachePath) return;
    const now = Date.now();
    if (!force && now - this.#lastScheduleSave < 15_000) return;
    this.#lastScheduleSave = now;
    try {
      fs.mkdirSync(path.dirname(this.scheduleCachePath), { recursive: true });
      const schedules = {};
      for (const [no, entry] of this.state.schedules) {
        schedules[no] = { f: entry.fetchedAt, sd: entry.startDate, s: entry.schedule };
      }
      const tmp = `${this.scheduleCachePath}.${process.pid}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ version: SCHEDULE_CACHE_VERSION, savedAt: now, schedules }),
      );
      fs.renameSync(tmp, this.scheduleCachePath);
    } catch (err) {
      this.log(`could not write schedule cache: ${err instanceof Error ? err.message : err}`);
    }
  }

  // ---------- polling loop ----------

  #sleep(ms) {
    return new Promise((resolve) => {
      this.#wake = resolve;
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#wake = null;
        resolve();
      }, ms);
      this.#timer.unref?.();
    });
  }

  async #runLoop() {
    while (!this.#stopped) {
      try {
        await this.#sweep();
      } catch (err) {
        this.state.refreshing = false;
        this.state.lastError = err instanceof Error ? err.message : String(err);
        this.log(`sweep failed: ${this.state.lastError}`);
      }
      if (this.#stopped) break;
      await this.#sleep(this.sweepPauseMs);
    }
  }

  async #sweep() {
    this.state.refreshing = true;
    const startedAt = Date.now();
    const total = this.trainNumbers.length;
    const prevByNo = new Map(this.state.trains.map((t) => [t.trainNo, t]));

    // Query currently-active trains first so they refresh earliest in each cycle.
    const queue = [];
    const queued = new Set();
    for (const rec of this.state.trains) {
      if (!queued.has(rec.trainNo)) {
        queued.add(rec.trainNo);
        queue.push(rec.trainNo);
      }
    }
    for (const no of this.trainNumbers) {
      if (!queued.has(no)) {
        queued.add(no);
        queue.push(no);
      }
    }

    /** @type {Map<string, {list: any[] | null, at: number} | {error: string, at: number}>} */
    const results = new Map();
    let cursor = 0;
    let errors = 0;
    let found = 0;
    let lastErr = null;

    const worker = async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= queue.length || this.#stopped) break;
        const no = queue[idx];
        try {
          const list = await fetchTrainInstance(no, { timeoutMs: this.timeoutMs, retries: 1 });
          if (list && list.length) found++;
          results.set(no, { list, at: Date.now() });
        } catch (err) {
          errors++;
          lastErr = err instanceof Error ? err.message : String(err);
          results.set(no, { error: lastErr, at: Date.now() });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, queue.length) }, () => worker()));

    if (errors === total) {
      this.state.refreshing = false;
      this.state.lastError = `NTES sweep failed for all ${total} trains (${lastErr || 'network error'})`;
      throw new Error(this.state.lastError);
    }

    const nowMs = Date.now();
    const active = [];
    for (const no of this.trainNumbers) {
      const res = results.get(no);
      if (!res) continue;
      if ('error' in res) {
        const prev = prevByNo.get(no);
        if (prev) active.push(prev);
        continue;
      }
      const inst = selectActiveInstance(res.list, { nowMs, trainNo: no });
      if (inst) active.push({ ...inst, syncedAt: res.at });
    }
    active.sort((a, b) => a.trainNo.localeCompare(b.trainNo));

    const completedAt = Date.now();
    this.state.trains = active;
    this.state.sweep = {
      startedAt,
      completedAt,
      durationMs: completedAt - startedAt,
      count: this.state.sweep.count + 1,
      total,
      found,
      active: active.length,
      errors,
    };
    this.state.refreshing = false;
    this.state.loadedFromCache = false;
    this.state.lastError = errors > 0 ? `${errors} of ${total} NTES requests failed (${lastErr || 'network error'})` : null;
    this.#saveCache(completedAt);

    const sweep = this.state.sweep;
    if (sweep.count === 1) {
      this.log(
        `first sweep: ${active.length} active of ${found} trains reported (${total} queried, ${errors} errors) in ${(sweep.durationMs / 1000).toFixed(1)}s`,
      );
    } else if (errors > total * 0.25) {
      this.log(`sweep #${sweep.count}: ${active.length} active, ${errors} request errors (${lastErr || 'network error'})`);
    }
    // Queue NTES schedule fetches for newly-active / expired trains.
    this.#enqueueSchedulesForActive(Date.now());
    this.#scheduleWake?.();
  }

  // ---------- NTES schedule prefetch loop (for accurate live route geometry + timings) ----------

  #enqueueSchedulesForActive(now) {
    const active = this.#activeByTrainNo();
    for (const no of active.keys()) {
      if (this.#scheduleQueued.has(no)) continue;
      const existing = this.state.schedules.get(no);
      if (existing && now - existing.fetchedAt < SCHEDULE_MAX_AGE_MS) continue;
      const retryAt = this.#scheduleRetryAfter.get(no);
      if (retryAt && retryAt > now) continue;
      this.#scheduleQueued.add(no);
      this.#scheduleQueue.push(no);
    }
  }

  #scheduleSleep(ms) {
    return new Promise((resolve) => {
      this.#scheduleWake = resolve;
      this.#scheduleTimer = setTimeout(() => {
        this.#scheduleTimer = null;
        this.#scheduleWake = null;
        resolve();
      }, ms);
      this.#scheduleTimer.unref?.();
    });
  }

  async #runScheduleLoop() {
    while (!this.#stopped) {
      this.#enqueueSchedulesForActive(Date.now());
      const batch = [];
      while (batch.length < this.scheduleBatchSize && this.#scheduleQueue.length > 0) {
        const no = this.#scheduleQueue.shift();
        this.#scheduleQueued.delete(no);
        const retryAt = this.#scheduleRetryAfter.get(no);
        if (retryAt && retryAt > Date.now()) continue;
        const active = this.#activeByTrainNo().get(no);
        if (!active) continue;
        const existing = this.state.schedules.get(no);
        if (existing && Date.now() - existing.fetchedAt < SCHEDULE_MAX_AGE_MS) continue;
        batch.push({ no, startDate: active.startDate });
      }
      if (batch.length === 0) {
        if (this.#stopped) break;
        await this.#scheduleSleep(1500);
        continue;
      }

      let changed = false;
      let cursor = 0;
      const worker = async () => {
        for (;;) {
          const idx = cursor++;
          if (idx >= batch.length || this.#stopped) break;
          const { no, startDate } = batch[idx];
          try {
            const raw = await fetchFullRun(no, startDate, { timeoutMs: 20_000, retries: 1 });
            const norm = normalizeSchedule(raw, Date.now());
            if (norm.ok) {
              this.state.schedules.set(no, { fetchedAt: Date.now(), startDate, schedule: norm.schedule });
              this.#scheduleRetryAfter.delete(no);
              changed = true;
            } else {
              this.#scheduleRetryAfter.set(no, Date.now() + SCHEDULE_RETRY_MS);
            }
          } catch {
            this.#scheduleRetryAfter.set(no, Date.now() + SCHEDULE_RETRY_MS);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(this.scheduleConcurrency, batch.length) }, () => worker()));

      if (changed) {
        this.state.scheduleVersion = Math.max(Date.now(), this.state.scheduleVersion + 1);
        this.state.scheduleUpdatedAt = Date.now();
        const drained = this.#scheduleQueue.length === 0;
        this.#saveScheduleCache(drained);
        if (drained) {
          const active = this.#activeByTrainNo();
          let scheduled = 0;
          for (const no of active.keys()) if (this.state.schedules.has(no)) scheduled++;
          this.log(`NTES schedules ready for ${scheduled} of ${active.size} active trains`);
        }
      }
    }
  }

  // ---------- read APIs ----------

  snapshot() {
    const now = Date.now();
    if (this.state.fatalError) {
      return {
        ok: false,
        source: NTES_SOURCE,
        serverTime: now,
        error: this.state.fatalError,
        trains: [],
      };
    }
    const sweep = this.state.sweep;
    const ageMs = sweep.completedAt ? now - sweep.completedAt : null;
    const stale = sweep.completedAt ? ageMs > LIVE_STALE_AFTER_MS : false;
    let schedulesActive = 0;
    for (const rec of this.state.trains) if (this.state.schedules.has(rec.trainNo)) schedulesActive++;
    return {
      ok: true,
      source: NTES_SOURCE,
      serverTime: now,
      stale,
      syncing: this.state.refreshing || sweep.completedAt === null,
      scheduleVersion: this.state.scheduleVersion,
      scheduleUpdatedAt: this.state.scheduleUpdatedAt,
      schedulesActive,
      sweep: {
        startedAt: sweep.startedAt,
        completedAt: sweep.completedAt,
        durationMs: sweep.durationMs,
        count: sweep.count,
        total: sweep.total,
        found: sweep.found,
        active: sweep.active,
        errors: sweep.errors,
        ageMs,
      },
      trains: this.state.trains,
    };
  }

  health() {
    return {
      ok: !this.state.fatalError,
      service: 'trainradar-live',
      source: NTES_SOURCE,
      time: Date.now(),
      refreshing: this.state.refreshing,
      lastError: this.state.lastError,
      fatalError: this.state.fatalError,
      loadedFromCache: this.state.loadedFromCache,
      sweep: this.state.sweep,
      activeTrains: this.state.trains.length,
      schedules: {
        cached: this.state.schedules.size,
        version: this.state.scheduleVersion,
        updatedAt: this.state.scheduleUpdatedAt,
        queue: this.#scheduleQueue.length,
        pendingRetry: this.#scheduleRetryAfter.size,
        failed: [...this.#scheduleRetryAfter.values()].filter((t) => t > Date.now()).length,
      },
      caches: {
        entries: this.cache.size,
        inflight: this.inflight.size,
      },
      config: {
        concurrency: this.concurrency,
        timeoutMs: this.timeoutMs,
        sweepPauseMs: this.sweepPauseMs,
        scheduleConcurrency: this.scheduleConcurrency,
        scheduleBatchSize: this.scheduleBatchSize,
        cachePath: this.cachePath,
        scheduleCachePath: this.scheduleCachePath,
      },
    };
  }

  /** Compact NTES schedules for every currently-active train (live route + timing source). */
  getSchedules() {
    const active = this.#activeByTrainNo();
    const schedules = {};
    let count = 0;
    for (const no of active.keys()) {
      const entry = this.state.schedules.get(no);
      if (!entry) continue;
      const s = entry.schedule;
      schedules[no] = {
        n: s.trainName,
        s: s.srcCode,
        sn: s.srcName,
        d: s.dstCode,
        dn: s.dstName,
        o: s.originTodMin,
        t: s.totalDistKm,
        f: entry.fetchedAt,
        st: s.stops,
      };
      count++;
    }
    return {
      ok: true,
      source: NTES_SOURCE,
      version: this.state.scheduleVersion,
      updatedAt: this.state.scheduleUpdatedAt,
      count,
      schedules,
    };
  }

  #cacheGet(key) {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > hit.ttl) {
      this.cache.delete(key);
      return undefined;
    }
    return hit.value;
  }

  #cacheSet(key, value, ttl) {
    if (this.cache.size > 400) {
      // Drop expired entries; if still large, drop oldest.
      for (const [k, v] of this.cache) {
        if (Date.now() - v.at > v.ttl) this.cache.delete(k);
      }
      if (this.cache.size > 400) {
        const oldest = [...this.cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
        for (const [k] of oldest) this.cache.delete(k);
      }
    }
    this.cache.set(key, { at: Date.now(), ttl, value });
  }

  #activeByTrainNo() {
    const map = new Map();
    for (const rec of this.state.trains) map.set(rec.trainNo, rec);
    return map;
  }

  async getTrainRun(trainNoParam, startDateParam) {
    const trainNo = String(trainNoParam || '').trim();
    if (!/^\d{1,6}$/.test(trainNo)) {
      return { ok: false, source: NTES_SOURCE, error: 'Invalid train number', fetchedAt: Date.now() };
    }
    let startDate =
      typeof startDateParam === 'string' && /^\d{2}-[A-Za-z]{3}-\d{4}$/.test(startDateParam.trim())
        ? startDateParam.trim()
        : null;

    if (!startDate) {
      const active = this.#activeByTrainNo().get(trainNo);
      if (active) startDate = active.startDate;
    }
    if (!startDate) {
      // Not in the current live snapshot (e.g. right after boot): ask NTES directly.
      let list = null;
      try {
        list = await fetchTrainInstance(trainNo, { timeoutMs: this.timeoutMs, retries: 1 });
      } catch {
        list = null;
      }
      const today = istDayIndex();
      let best = null;
      for (const inst of list || []) {
        if (!inst || Number(inst.trainStatus) !== 1) continue;
        const pos = parseTrainPosition(inst.trainPosition, today);
        if (!pos) continue;
        if (!best || pos.eventAbsMin > best.absMin) best = { absMin: pos.eventAbsMin, startDate: String(inst.startDate || '') };
      }
      if (best && best.startDate) {
        startDate = best.startDate;
      } else {
        return {
          ok: false,
          source: NTES_SOURCE,
          fetchedAt: Date.now(),
          trainNo,
          notRunning: true,
          error: 'NTES does not report this train as running right now',
        };
      }
    }

    const key = `run:${trainNo}:${startDate}`;
    const hit = this.#cacheGet(key);
    if (hit !== undefined) return hit;
    if (this.inflight.has(key)) return this.inflight.get(key);

    const p = (async () => {
      try {
        const raw = await fetchFullRun(trainNo, startDate, { timeoutMs: Math.max(this.timeoutMs, 12_000), retries: 1 });
        const norm = normalizeFullRun(raw, Date.now());
        if (!norm.ok) {
          const value = {
            ok: false,
            source: NTES_SOURCE,
            fetchedAt: Date.now(),
            trainNo,
            startDate,
            error: norm.error,
          };
          this.#cacheSet(key, value, ERROR_VALUE_TTL_MS);
          return value;
        }
        const value = {
          ok: true,
          source: NTES_SOURCE,
          fetchedAt: Date.now(),
          trainNo,
          startDate,
          run: norm.run,
        };
        this.#cacheSet(key, value, TRAIN_RUN_TTL_MS);
        return value;
      } catch (err) {
        const value = {
          ok: false,
          source: NTES_SOURCE,
          fetchedAt: Date.now(),
          trainNo,
          startDate,
          error: err instanceof Error ? err.message : String(err),
        };
        this.#cacheSet(key, value, ERROR_VALUE_TTL_MS);
        return value;
      }
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }

  async getStationBoard(codeParam, hoursParam, nameParam) {
    const requestedCode = String(codeParam || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{1,10}$/.test(requestedCode)) {
      return { ok: false, source: NTES_SOURCE, error: 'Invalid station code', fetchedAt: Date.now() };
    }
    let hours = Number.parseInt(String(hoursParam ?? '4'), 10);
    if (!Number.isFinite(hours)) hours = 4;
    hours = Math.min(8, Math.max(1, hours));

    const candidates = [];
    const mapped = RADAR_TO_NTES_STATION[requestedCode];
    if (mapped) candidates.push(mapped);
    candidates.push(requestedCode);

    const key = `station:${candidates.join(',')}:${hours}`;
    const hit = this.#cacheGet(key);
    if (hit !== undefined) return hit;
    if (this.inflight.has(key)) return this.inflight.get(key);

    const p = (async () => {
      let lastError = null;
      let retryable = false;
      for (const candidate of candidates) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const raw = await fetchStationBoard(candidate, hours, {
              timeoutMs: Math.max(this.timeoutMs, 12_000),
              retries: 1,
            });
            const norm = normalizeStationBoard(raw, { hours, nowMs: Date.now() });
            if (norm.ok) {
              const value = {
                ok: true,
                source: NTES_SOURCE,
                fetchedAt: Date.now(),
                requestedCode,
                ntesCode: candidate,
                stationCode: norm.stationCode || candidate,
                stationName: norm.stationName || String(nameParam || ''),
                hours: norm.hours,
                total: norm.total,
                entries: norm.entries,
              };
              this.#cacheSet(key, value, STATION_BOARD_TTL_MS);
              return value;
            }
            lastError = norm.error;
            if (/invalid station code/i.test(norm.error) || /invalid value/i.test(norm.error)) {
              retryable = true;
              break;
            }
            if (attempt === 0 && /temporarily|try later|technical|not available/i.test(norm.error)) {
              await delay(450);
              continue;
            }
            const value = {
              ok: false,
              source: NTES_SOURCE,
              fetchedAt: Date.now(),
              requestedCode,
              ntesCode: candidate,
              error: norm.error,
            };
            this.#cacheSet(key, value, ERROR_VALUE_TTL_MS);
            return value;
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            retryable = true;
            if (attempt === 0) {
              await delay(350);
              continue;
            }
          }
        }
      }
      const value = {
        ok: false,
        source: NTES_SOURCE,
        fetchedAt: Date.now(),
        requestedCode,
        error: lastError || (retryable ? 'NTES rejected the station code' : 'NTES station board unavailable'),
      };
      this.#cacheSet(key, value, ERROR_VALUE_TTL_MS);
      return value;
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }
}
