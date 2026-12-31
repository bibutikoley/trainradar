/**
 * Automatic supplementary timetable refresher.
 *
 * The bundled open timetable dataset is a static snapshot and does not include
 * newly introduced trains or later schedule changes. NTES exposes its current
 * train directory via FindTrainJson (searchable by 3-character numeric prefix)
 * and each train's current schedule via GetTrainSchedule. On server start and at
 * a configurable interval this service:
 *
 *   1. scans NTES's train directory (000-999 prefixes) to discover train numbers,
 *   2. diffs against the bundled dataset + existing supplement,
 *   3. fetches current NTES schedules for missing/supplemental trains,
 *   4. writes a compact supplement cache served by /api/extra-trains and merges
 *      the train numbers into the live sweep.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchTrainSchedule, fetchTrainSearch } from './ntes.mjs';

export const DEFAULT_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const ALL_PREFIXES = Array.from({ length: 1000 }, (_, i) => String(i).padStart(3, '0'));

const LOCAL_TRAIN_TYPES = new Set(['SUB', 'MEMU', 'MEX', 'DMU', 'EMU', 'PAS', 'PEXP']);
const PREMIUM_TRAIN_TYPES = new Set([
  'RAJ',
  'SHT',
  'DRNT',
  'JSH',
  'JSHB',
  'GBR',
  'VNDB',
  'VNDS',
  'VNDM',
  'TEJ',
  'TRST',
]);
const SUPERFAST_TRAIN_TYPES = new Set(['SUF', 'SF', 'SKR', 'AMTB']);
const TYPE_LABELS = {
  SUF: 'SF',
  RAJ: 'Raj',
  SHT: 'Shtb',
  DRNT: 'Drnt',
  JSH: 'JShtb',
  JSHB: 'JShtb',
  GBR: 'GR',
  VNDB: 'VB',
  VNDS: 'VB',
  VNDM: 'VB',
  TEJ: 'Tejas',
  AMTB: 'Amrit',
};
const DAY_BITS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload));
  fs.renameSync(tmp, filePath);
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

/** Parse NTES DaysOfRun ("Mon", "Mon,tue,wed", "Daily") into the dataset bitmask. */
export function parseNtesRunningDays(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return 0;
  if (/\bdaily\b|\ball\b/.test(s)) return 127;
  let mask = 0;
  for (const token of s.split(/[^a-z]+/)) {
    if (!token) continue;
    const key = token.slice(0, 3);
    if (key in DAY_BITS) mask |= 1 << DAY_BITS[key];
  }
  return mask;
}

/** Map NTES TrainType/TrainName to the app's category index. */
export function ntesTrainCategory(typeValue, nameValue) {
  const type = String(typeValue || '').trim().toUpperCase();
  const name = String(nameValue || '').trim().toUpperCase();
  if (LOCAL_TRAIN_TYPES.has(type)) return 3;
  if (
    PREMIUM_TRAIN_TYPES.has(type) ||
    /RAJDHANI|SHATABDI|DURONTO|GARIB RATH|JAN SHATABDI|TEJAS|VANDE BHARAT/.test(name)
  ) {
    return 0;
  }
  if (
    SUPERFAST_TRAIN_TYPES.has(type) ||
    /SUPERFAST|SAMPARK KRANTI|AMRIT BHARAT/.test(name)
  ) {
    return 1;
  }
  if (type === 'TOD' || type === 'EXP' || type === 'MAIL' || type === 'EXPRESS') return 2;
  return 3;
}

export function isLocalNtesTrainType(typeValue) {
  return LOCAL_TRAIN_TYPES.has(String(typeValue || '').trim().toUpperCase());
}

function labelForNtesType(typeValue) {
  const type = String(typeValue || '').trim().toUpperCase();
  return TYPE_LABELS[type] ?? (type || 'Exp');
}

function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(text || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Convert a raw NTES GetTrainSchedule reply into the supplemental train format
 * (compact stops as [stationCode, arrivalOffsetMin, departureOffsetMin]).
 */
export function normalizeNtesSchedule(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const number = String(raw.TrainNumber || '').trim();
  if (!/^\d{4,6}$/.test(number)) return null;
  const stations = Array.isArray(raw.stations) ? raw.stations : [];
  if (stations.length < 2) return null;

  const rawStops = [];
  let lastDay = 1;
  let prevDepAbs = null;
  for (const station of stations) {
    if (!station || typeof station !== 'object') continue;
    const code = String(station.StationCode || '').trim().toUpperCase();
    if (!code) continue;
    const dayRaw = Number(station.Day);
    const day = Number.isFinite(dayRaw) && dayRaw >= 1 ? dayRaw : lastDay;
    lastDay = day;
    const sta = parseClock(station.STA);
    const std = parseClock(station.STD);
    if (sta == null && std == null) continue;
    let arrAbs = sta != null ? (day - 1) * 1440 + sta : null;
    let depAbs = std != null ? (day - 1) * 1440 + std : null;
    if (arrAbs == null) arrAbs = depAbs;
    if (depAbs == null) depAbs = arrAbs;
    if (depAbs < arrAbs) depAbs += 1440;
    if (prevDepAbs != null) {
      while (arrAbs < prevDepAbs) {
        // Bad/missing day field: roll forward only when it looks like midnight crossing.
        if (prevDepAbs - arrAbs > 360) {
          arrAbs += 1440;
          depAbs += 1440;
        } else {
          arrAbs = prevDepAbs;
          depAbs = Math.max(depAbs, arrAbs);
          break;
        }
      }
      if (depAbs < arrAbs) depAbs = arrAbs;
    }
    rawStops.push({ code, arrAbs, depAbs });
    prevDepAbs = depAbs;
  }
  if (rawStops.length < 2) return null;

  const originDepAbs = rawStops[0].depAbs;
  const stops = [];
  let prevOffset = 0;
  for (const stop of rawStops) {
    let arrOff = Math.max(0, Math.round(stop.arrAbs - originDepAbs));
    let depOff = Math.max(arrOff, Math.round(stop.depAbs - originDepAbs));
    if (arrOff < prevOffset) arrOff = prevOffset;
    if (depOff < arrOff) depOff = arrOff;
    stops.push([stop.code, arrOff, depOff]);
    prevOffset = depOff;
  }
  const durationMin = stops[stops.length - 1][2];
  if (durationMin <= 0 || durationMin > 10 * 24 * 60) return null;

  const runningDays = parseNtesRunningDays(raw.DaysOfRun);
  if (runningDays === 0) return null;

  const activeStations = stations.filter((s) => s && String(s.StationCode || '').trim());
  const lastStation = activeStations[activeStations.length - 1];
  const distance = Number.parseFloat(String(lastStation?.Distance ?? ''));

  return {
    n: number,
    m: String(raw.TrainName || `${number} Express`).replace(/\s+/g, ' ').trim(),
    t: labelForNtesType(raw.TrainType),
    c: ntesTrainCategory(raw.TrainType, raw.TrainName),
    o: ((Math.round(originDepAbs) % 1440) + 1440) % 1440,
    r: runningDays,
    k: Number.isFinite(distance) && distance > 0 ? Math.round(distance) : 1,
    u: durationMin,
    p: stops,
  };
}

export class TimetableRefreshService {
  constructor(options = {}) {
    if (!options.radarDataPath) throw new Error('radarDataPath is required');
    this.radarDataPath = options.radarDataPath;
    this.cachePath = options.cachePath || path.join(process.cwd(), '.cache/extra-trains.json');
    this.seedPath = options.seedPath || null;
    this.intervalMs = clampInt(
      options.intervalMs ?? process.env.TIMETABLE_REFRESH_INTERVAL_MS,
      DEFAULT_REFRESH_INTERVAL_MS,
      60_000,
      7 * 24 * 60 * 60_000,
    );
    this.retryMs = clampInt(options.retryMs, 15 * 60_000, 10_000, 6 * 60 * 60_000);
    this.startupDelayMs = clampInt(options.startupDelayMs, 5_000, 0, 60 * 60_000);
    this.concurrency = clampInt(options.concurrency ?? process.env.TIMETABLE_REFRESH_CONCURRENCY, 4, 1, 16);
    this.timeoutMs = clampInt(options.timeoutMs, 10_000, 1_000, 60_000);
    this.includeLocal =
      options.includeLocal ?? process.env.TIMETABLE_REFRESH_INCLUDE_LOCAL === '1';
    this.enabled = options.enabled ?? process.env.TIMETABLE_REFRESH !== '0';
    this.prefixes = Array.isArray(options.prefixes) && options.prefixes.length > 0 ? options.prefixes : ALL_PREFIXES;
    this.fetchTrainSearch = options.fetchTrainSearch || fetchTrainSearch;
    this.fetchTrainSchedule = options.fetchTrainSchedule || fetchTrainSchedule;
    this.onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;
    this.log = options.log || ((msg) => console.log(`[timetable] ${msg}`));

    this.state = { source: 'NTES timetable supplement', updatedAt: null, trains: [] };
    this.lastError = null;
    this.refreshing = false;
    this.running = null;
    this.timer = null;
    this.stopped = false;
    this.scheduleCache = new Map();
  }

  start() {
    this.#loadInitial();
    this.#notify();
    if (this.enabled) this.#schedule(this.startupDelayMs);
    return this;
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  getData() {
    return {
      source: this.state.source,
      updatedAt: this.state.updatedAt,
      trains: this.state.trains,
    };
  }

  status() {
    return {
      enabled: this.enabled,
      refreshing: this.refreshing,
      updatedAt: this.state.updatedAt,
      count: this.state.trains.length,
      includeLocal: this.includeLocal,
      intervalMs: this.intervalMs,
      lastError: this.lastError,
    };
  }

  /** Fetch a train's current NTES schedule on demand (short in-memory cache). */
  async getTrainSchedule(trainNo) {
    const number = String(trainNo || '').trim();
    if (!/^\d{4,6}$/.test(number)) return { ok: false, error: 'Invalid train number' };
    const cached = this.scheduleCache.get(number);
    if (cached && Date.now() - cached.at < 5 * 60_000) {
      return { ok: true, source: 'NTES GetTrainSchedule', fetchedAt: cached.at, schedule: cached.schedule };
    }
    try {
      const raw = await this.fetchTrainSchedule(number, { timeoutMs: this.timeoutMs, retries: 1 });
      const schedule = normalizeNtesSchedule(raw);
      if (!schedule) {
        return { ok: false, error: 'NTES returned no current schedule for this train' };
      }
      const at = Date.now();
      this.scheduleCache.set(number, { at, schedule });
      if (this.scheduleCache.size > 200) {
        const oldest = [...this.scheduleCache.entries()]
          .sort((a, b) => a[1].at - b[1].at)
          .slice(0, 50);
        for (const [key] of oldest) this.scheduleCache.delete(key);
      }
      return { ok: true, source: 'NTES GetTrainSchedule', fetchedAt: at, schedule };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'NTES schedule request failed' };
    }
  }

  #loadInitial() {
    for (const file of [this.cachePath, this.seedPath]) {
      if (!file) continue;
      const parsed = readJsonFile(file);
      if (!parsed || !Array.isArray(parsed.trains)) continue;
      const trains = parsed.trains.filter(
        (t) => t && /^\d{4,6}$/.test(String(t.n)) && Array.isArray(t.p) && t.p.length >= 2,
      );
      if (trains.length === 0 && file === this.cachePath) continue;
      this.state = {
        source: String(parsed.source || 'NTES timetable supplement'),
        updatedAt: Number(parsed.updatedAt) || null,
        trains,
      };
      return;
    }
  }

  #notify() {
    if (this.onUpdate) {
      try {
        this.onUpdate(this.state.trains.map((t) => String(t.n)));
      } catch (err) {
        this.log(`onUpdate callback failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  #schedule(delay) {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      let ok = false;
      try {
        await this.refreshNow();
        ok = true;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
        this.log(`refresh failed: ${this.lastError}`);
      }
      this.#schedule(ok ? this.intervalMs : this.retryMs);
    }, delay);
    this.timer.unref?.();
  }

  async refreshNow() {
    if (this.running) return this.running;
    this.refreshing = true;
    this.running = this.#doRefresh().finally(() => {
      this.running = null;
      this.refreshing = false;
    });
    return this.running;
  }

  async #discoverDirectory() {
    const items = new Map();
    let failed = 0;
    await mapWithConcurrency(this.prefixes, this.concurrency, async (prefix) => {
      try {
        const raw = await this.fetchTrainSearch(prefix, { timeoutMs: this.timeoutMs, retries: 0 });
        const list = Array.isArray(raw?.Trains) ? raw.Trains : [];
        for (const train of list) {
          const number = String(train?.TrainNumber || '').trim();
          if (!/^\d{4,6}$/.test(number) || items.has(number)) continue;
          items.set(number, {
            number,
            name: String(train.TrainName || '').trim(),
            type: String(train.Type || '').trim().toUpperCase(),
          });
        }
      } catch {
        failed += 1;
      }
    });
    return { items, failed };
  }

  async #doRefresh() {
    const base = readJsonFile(this.radarDataPath);
    if (!base || !Array.isArray(base.trains)) {
      throw new Error(`could not read base timetable ${this.radarDataPath}`);
    }
    const baseNumbers = new Set(base.trains.map((t) => String(t?.n || '').trim()).filter(Boolean));
    const existing = new Map(
      (this.state.trains || []).map((t) => [String(t?.n || '').trim(), t]).filter(([n]) => n),
    );

    const { items: directory, failed } = await this.#discoverDirectory();
    if (directory.size === 0 && failed > 0) {
      throw new Error(`NTES train directory scan failed (${failed}/${this.prefixes.length} prefixes)`);
    }
    if (failed > Math.max(5, this.prefixes.length * 0.25)) {
      throw new Error(`NTES train directory scan incomplete (${failed}/${this.prefixes.length} prefixes failed)`);
    }

    const targets = new Set();
    for (const [number, item] of directory) {
      if (baseNumbers.has(number)) continue;
      if (!this.includeLocal && isLocalNtesTrainType(item.type)) continue;
      targets.add(number);
    }
    for (const number of existing.keys()) {
      if (baseNumbers.has(number)) continue;
      if (directory.has(number) || failed > 0) targets.add(number);
    }

    const targetList = [...targets].sort();
    this.log(
      `refreshing ${targetList.length} supplemental train(s) ` +
        `(directory ${directory.size}, base ${baseNumbers.size}, failed prefixes ${failed})`,
    );

    let okCount = 0;
    let failedSchedules = 0;
    const results = await mapWithConcurrency(targetList, this.concurrency, async (number) => {
      try {
        const raw = await this.fetchTrainSchedule(number, { timeoutMs: this.timeoutMs, retries: 0 });
        const normalized = normalizeNtesSchedule(raw);
        if (normalized && String(normalized.n) === number) {
          okCount += 1;
          return normalized;
        }
        failedSchedules += 1;
      } catch {
        failedSchedules += 1;
      }
      return existing.get(number) || null;
    });
    if (targetList.length > 0 && failedSchedules === targetList.length) {
      throw new Error(`all ${targetList.length} supplemental schedule requests failed`);
    }

    const trains = results
      .filter(Boolean)
      .filter((t) => !baseNumbers.has(String(t.n)))
      .sort((a, b) => String(a.n).localeCompare(String(b.n)));
    const updated = {
      source: 'NTES FindTrainJson + GetTrainSchedule (auto-refreshed)',
      updatedAt: Date.now(),
      trains,
    };
    writeJsonAtomic(this.cachePath, updated);
    this.state = updated;
    this.lastError = null;
    if (this.onUpdate) this.#notify();
    this.log(
      `supplement refreshed: ${trains.length} train(s) ` +
        `(${okCount} schedules fetched, ${failedSchedules} failed/kept)`,
    );
    return updated;
  }
}
