import { CATEGORIES } from './categories';
import { DAY_MS, IST_OFFSET_MS, MINUTE_MS, MINUTES_PER_DAY, weekdayOfDayIndex } from './format';
import { bearingDeg, clamp, haversineKm, lerp, round } from './geo';
import { NTES_TO_RADAR_STATION } from './live';
import type {
  CategoryKey,
  DeviceLocationFix,
  LiveEventType,
  LiveFeed,
  LiveFeedTrain,
  LiveScheduleWire,
  RadarData,
  RawTrain,
  StationTuple,
} from './types';

/** A train with pre-computed route geometry and typed schedule arrays. */
export class TrainRuntime {
  readonly raw: RawTrain;
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly cat: number;
  readonly catKey: CategoryKey;
  readonly catColor: string;
  readonly stationIds: Int32Array;
  /** minutes after origin departure at which the train arrives at each stop */
  readonly arr: Int32Array;
  /** minutes after origin departure at which the train departs each stop */
  readonly dep: Int32Array;
  /** cumulative distance in km at each stop */
  readonly cumKm: Float64Array;
  readonly stopCount: number;
  readonly durationMin: number;
  readonly totalKm: number;
  readonly days: number;
  readonly originTodMin: number;
  readonly maxDaysBack: number;
  readonly sourceStation: number;
  readonly destStation: number;
  readonly idLower: string;
  readonly nameLower: string;

  constructor(raw: RawTrain, index: number, stations: StationTuple[]) {
    this.raw = raw;
    this.index = index;
    this.id = raw.n;
    this.name = raw.m;
    this.type = raw.t;
    this.cat = raw.c;
    const meta = CATEGORIES[raw.c] ?? CATEGORIES[3];
    this.catKey = meta.key;
    this.catColor = meta.color;
    this.stopCount = Math.floor(raw.p.length / 3);
    this.stationIds = new Int32Array(this.stopCount);
    this.arr = new Int32Array(this.stopCount);
    this.dep = new Int32Array(this.stopCount);
    this.cumKm = new Float64Array(this.stopCount);
    for (let i = 0; i < this.stopCount; i++) {
      this.stationIds[i] = raw.p[i * 3];
      this.arr[i] = raw.p[i * 3 + 1];
      this.dep[i] = raw.p[i * 3 + 2];
    }
    let km = 0;
    for (let i = 1; i < this.stopCount; i++) {
      const a = stations[this.stationIds[i - 1]];
      const b = stations[this.stationIds[i]];
      if (a && b) km += haversineKm(a[2], a[3], b[2], b[3]);
      this.cumKm[i] = km;
    }
    this.totalKm = km || Math.max(1, raw.k);
    this.durationMin = Math.max(1, this.dep[this.stopCount - 1]);
    this.days = raw.r;
    this.originTodMin = raw.o;
    this.maxDaysBack = Math.min(6, Math.ceil(this.durationMin / MINUTES_PER_DAY));
    this.sourceStation = raw.s;
    this.destStation = raw.d;
    this.idLower = raw.n.toLowerCase();
    this.nameLower = raw.m.toLowerCase();
  }
}

/** Provenance of a live (NTES-verified) train position. */
export interface LiveTrainSource {
  /** NTES last reported event: departed from / arrived at the last station */
  event: LiveEventType;
  /** IST-pseudo minutes of the reported event */
  eventAbsMin: number;
  /** NTES station code of the reported station */
  eventCode: string;
  /** NTES station name as printed in the position report */
  eventStationName: string;
  /** Radar dataset code of the resolved event stop (may differ for renamed stations) */
  eventRadarCode: string;
  /** Index of the resolved event stop in the active route */
  eventStopIdx: number;
  /** delay reported by NTES at that event, or null when the position report omits it */
  delayMin: number | null;
  /** IST day index of the run's scheduled origin departure */
  startDay: number;
  /** minutes between the reported event and the snapshot instant */
  reportAgeMin: number;
  /** server epoch ms when this train's NTES instance was fetched */
  syncedAt: number;
  /** NTES exception note for this instance, if any */
  excp: string;
  /** "DD-Mon-YYYY" start date of this run as reported by NTES */
  startDate: string;
  /** Set when this position was overridden by the user's opt-in device GPS (never shared) */
  gps?: {
    accuracyM: number;
    timestamp: number;
    /** how far the device fix is from the train's scheduled route polyline */
    offRouteKm: number;
    snapped: boolean;
  };
}

/**
 * A route used for live interpolation. For NTES-scheduled trains this is built from
 * Indian Railways' own current timetable (flattened STNS + WTTSTNS stops); when a
 * schedule has not been fetched yet, a route-verified radar timetable route can be
 * used as a fallback.
 */
export interface LiveRouteStop {
  code: string;
  name: string;
  /** scheduled arrival/departure offsets (minutes from scheduled origin departure) */
  arrOff: number;
  depOff: number;
  /** cumulative route distance in km (monotonic) */
  distKm: number;
  /** radar station index for coordinates, or -1 when the station is unknown */
  stationIdx: number;
  /** whether the train actually stops here (NTES major halt, or radar arr<dep) */
  halt: boolean;
}

export interface LiveRoute {
  source: 'ntes' | 'radar';
  trainNo: string;
  name: string;
  srcCode: string;
  srcName: string;
  dstCode: string;
  dstName: string;
  originTodMin: number;
  stops: LiveRouteStop[];
  /** indices into stops that have coordinates, in ascending order */
  mapped: number[];
  /** cumulative distance at each mapped stop */
  mappedKm: Float64Array;
  totalKm: number;
  durationMin: number;
  /** next halting stop index (> i) after stop i; last stop maps to itself */
  nextHaltAfter: Int32Array;
  /** stop indices keyed by station code */
  codeToStops: Map<string, number[]>;
}

export interface LiveTrain {
  train: TrainRuntime;
  lat: number;
  lon: number;
  /** degrees clockwise from north */
  bearing: number;
  speedKmh: number;
  phase: 'moving' | 'halted';
  /**
   * moving: stop index we departed from; halted: stop index we are standing at.
   * When `route` is present this indexes `route.stops`; otherwise `train`'s stops.
   */
  segIndex: number;
  /** minutes since this run's scheduled origin departure */
  progressMin: number;
  coveredKm: number;
  totalKm: number;
  /** 0..1 of journey distance covered */
  progress: number;
  /** index of the next stopping point (in `route.stops` when route is set) */
  nextIdx: number;
  /** minutes until arrival at nextIdx (0 if already there) */
  etaMin: number;
  /** absolute IST-pseudo minutes of this run's scheduled origin departure */
  originDepAbsMin: number;
  /** 0 = departed today (IST), -1 = departed yesterday, … */
  dayOffset: number;
  /** expected arrival (IST-pseudo minutes) at nextIdx */
  nextArrAbsMin: number;
  /** expected departure from current halt, when phase === 'halted' */
  haltDepAbsMin: number | null;
  /** route used for interpolation (NTES current schedule, or route-verified radar fallback) */
  route?: LiveRoute;
  /** present only for NTES-verified live positions */
  live?: LiveTrainSource;
}

export interface Snapshot {
  /** 'live' = positions built from verified NTES running data; 'timetable' = schedule replay */
  mode: 'live' | 'timetable';
  nowMs: number;
  /** IST pseudo-time values for the snapshot instant */
  nowMin: number;
  dayIndex: number;
  live: LiveTrain[];
  byId: Map<string, LiveTrain>;
  /** active train counts per category index */
  counts: number[];
  total: number;
  movingCount: number;
  haltedCount: number;
  avgSpeedKmh: number;
}

export interface NextRun {
  /** absolute IST-pseudo minutes of departure */
  depAbsMin: number;
  /** 0 = today, 1 = tomorrow, … */
  dayOffset: number;
  minutesUntil: number;
}

export interface TrainView {
  train: TrainRuntime;
  live: LiveTrain | null;
  nextRun: NextRun | null;
}

export interface StationBoardEntry {
  train: TrainRuntime;
  stopIdx: number;
  arrivalAbsMin: number;
  departureAbsMin: number;
  etaMin: number;
  state: 'arriving' | 'at-station' | 'upcoming';
  /** whether the train is already en route (at-station/arriving) or yet to start today */
  live: boolean;
}

interface StationPair {
  train: TrainRuntime;
  stopIdx: number;
}

const EMPTY_SNAPSHOT_COUNTS = () => [0, 0, 0, 0];

function buildNextHalt(stops: { halt: boolean }[]): Int32Array {
  const n = stops.length;
  const out = new Int32Array(n);
  if (n === 0) return out;
  out[n - 1] = n - 1;
  let nxt = n - 1;
  for (let i = n - 2; i >= 0; i--) {
    const candidate = i + 1;
    if (candidate === n - 1 || stops[candidate].halt) nxt = candidate;
    out[i] = nxt;
  }
  return out;
}

export class RadarEngine {
  readonly data: RadarData;
  readonly stations: StationTuple[];
  readonly trains: TrainRuntime[];
  readonly byId = new Map<string, TrainRuntime>();
  readonly stationIdxByCode = new Map<string, number>();
  private stationPairCache = new Map<number, StationPair[]>();

  constructor(data: RadarData) {
    this.data = data;
    this.stations = data.stations;
    for (let i = 0; i < data.stations.length; i++) {
      const code = String(data.stations[i][0] || '').toUpperCase();
      if (code && !this.stationIdxByCode.has(code)) this.stationIdxByCode.set(code, i);
    }
    this.trains = data.trains.map((raw, i) => new TrainRuntime(raw, i, data.stations));
    for (const t of this.trains) this.byId.set(t.id, t);
  }

  /** Resolve an NTES (possibly renamed) station code to a radar station index, or -1. */
  stationIndexForCode(code: string): number {
    const upper = String(code || '').toUpperCase();
    const direct = this.stationIdxByCode.get(upper);
    if (direct !== undefined) return direct;
    const alias = NTES_TO_RADAR_STATION[upper];
    if (alias) {
      const idx = this.stationIdxByCode.get(alias);
      if (idx !== undefined) return idx;
    }
    return -1;
  }

  istNow(nowMs: number): { dayIndex: number; nowMin: number } {
    const istMs = nowMs + IST_OFFSET_MS;
    return { dayIndex: Math.floor(istMs / DAY_MS), nowMin: istMs / MINUTE_MS };
  }

  /** Position of a train at a given instant if it is currently running, else null. */
  private activeAt(train: TrainRuntime, nowMin: number, dayIndex: number): LiveTrain | null {
    const stations = this.stations;
    for (let back = 0; back <= train.maxDaysBack; back++) {
      const day = dayIndex - back;
      const weekday = weekdayOfDayIndex(day);
      if ((train.days & (1 << weekday)) === 0) continue;
      const depAbs = day * MINUTES_PER_DAY + train.originTodMin;
      const progress = nowMin - depAbs;
      if (progress < 0 || progress >= train.durationMin) continue;

      // Largest stop index j with dep[j] <= progress.
      const dep = train.dep;
      let lo = 0;
      let hi = train.stopCount - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (dep[mid] <= progress) lo = mid;
        else hi = mid - 1;
      }
      const j = lo;
      const last = train.stopCount - 1;

      let phase: 'moving' | 'halted';
      let segIndex: number;
      let nextIdx: number;
      let etaMin: number;
      let coveredKm: number;
      let speedKmh: number;
      let lat: number;
      let lon: number;
      let bearing: number;
      let nextArrAbsMin: number;
      let haltDepAbsMin: number | null = null;

      if (j < last && progress < train.arr[j + 1]) {
        // Travelling from stop j to stop j + 1.
        phase = 'moving';
        segIndex = j;
        nextIdx = j + 1;
        const segStart = train.dep[j];
        const segEnd = train.arr[j + 1];
        const fraction = segEnd > segStart ? clamp((progress - segStart) / (segEnd - segStart), 0, 1) : 1;
        const a = stations[train.stationIds[j]];
        const b = stations[train.stationIds[j + 1]];
        lat = lerp(a[2], b[2], fraction);
        lon = lerp(a[3], b[3], fraction);
        bearing = bearingDeg(a[2], a[3], b[2], b[3]);
        coveredKm = lerp(train.cumKm[j], train.cumKm[j + 1], fraction);
        const segKm = train.cumKm[j + 1] - train.cumKm[j];
        const segHours = (segEnd - segStart) / 60;
        speedKmh = segHours > 0 ? segKm / segHours : 0;
        etaMin = Math.max(0, segEnd - progress);
        nextArrAbsMin = depAbs + segEnd;
      } else {
        // Standing at stop k = j + 1 during its halt.
        const k = Math.min(j + 1, last);
        phase = 'halted';
        segIndex = k;
        nextIdx = k < last ? k + 1 : k;
        etaMin = k < last ? Math.max(0, train.arr[k + 1] - progress) : 0;
        nextArrAbsMin = depAbs + (k < last ? train.arr[k + 1] : train.arr[last]);
        haltDepAbsMin = depAbs + train.dep[k];
        const here = stations[train.stationIds[k]];
        lat = here[2];
        lon = here[3];
        coveredKm = train.cumKm[k];
        speedKmh = 0;
        if (k < last) {
          const next = stations[train.stationIds[k + 1]];
          bearing = bearingDeg(here[2], here[3], next[2], next[3]);
        } else {
          const prev = stations[train.stationIds[last - 1]];
          bearing = bearingDeg(prev[2], prev[3], here[2], here[3]);
        }
      }

      return {
        train,
        lat,
        lon,
        bearing,
        speedKmh,
        phase,
        segIndex,
        progressMin: progress,
        coveredKm,
        totalKm: train.totalKm,
        progress: train.totalKm > 0 ? clamp(coveredKm / train.totalKm, 0, 1) : 0,
        nextIdx,
        etaMin,
        originDepAbsMin: depAbs,
        dayOffset: back === 0 ? 0 : -back,
        nextArrAbsMin,
        haltDepAbsMin,
      };
    }
    return null;
  }

  snapshot(nowMs: number): Snapshot {
    const { dayIndex, nowMin } = this.istNow(nowMs);
    const live: LiveTrain[] = [];
    const byId = new Map<string, LiveTrain>();
    const counts = EMPTY_SNAPSHOT_COUNTS();
    let speedSum = 0;
    let movingCount = 0;
    let haltedCount = 0;

    for (const train of this.trains) {
      const instance = this.activeAt(train, nowMin, dayIndex);
      if (!instance) continue;
      live.push(instance);
      byId.set(train.id, instance);
      counts[train.cat] = (counts[train.cat] ?? 0) + 1;
      if (instance.phase === 'moving') {
        movingCount++;
        speedSum += instance.speedKmh;
      } else {
        haltedCount++;
      }
    }

    return {
      mode: 'timetable',
      nowMs,
      nowMin,
      dayIndex,
      live,
      byId,
      counts,
      total: live.length,
      movingCount,
      haltedCount,
      avgSpeedKmh: movingCount > 0 ? speedSum / movingCount : 0,
    };
  }

  // ---------- live routes ----------

  /** Route caches: one per schedules payload object, plus one per radar train for fallback. */
  private liveRouteCaches = new WeakMap<object, Map<string, LiveRoute | null>>();
  private radarFallbackRoutes = new Map<number, LiveRoute | null>();

  /** Build (or reuse) a LiveRoute from an NTES current schedule payload. */
  private getNtesLiveRoute(trainNo: string, schedules: Record<string, LiveScheduleWire>): LiveRoute | null {
    let cache = this.liveRouteCaches.get(schedules);
    if (!cache) {
      cache = new Map();
      this.liveRouteCaches.set(schedules, cache);
    }
    let route = cache.get(trainNo);
    if (route !== undefined) return route;
    const wire = schedules[trainNo];
    route = wire ? this.buildNtesLiveRoute(trainNo, wire) : null;
    cache.set(trainNo, route);
    return route;
  }

  private buildNtesLiveRoute(trainNo: string, wire: LiveScheduleWire): LiveRoute | null {
    if (!wire || !Array.isArray(wire.st) || wire.st.length < 2) return null;
    const stations = this.stations;
    const stops: LiveRouteStop[] = wire.st.map((row) => {
      const code = String(row[0] || '').toUpperCase();
      const rawName = String(row[1] || '').trim();
      const arrOff = Number(row[2]) || 0;
      const depOff = Math.max(arrOff, Number(row[3]) || 0);
      const stationIdx = this.stationIndexForCode(code);
      const name = rawName || (stationIdx >= 0 ? stations[stationIdx][1] : code);
      const halt = row[5] === undefined ? depOff > arrOff : Number(row[5]) === 1;
      return { code, name, arrOff, depOff, distKm: 0, stationIdx, halt };
    });
    const n = stops.length;
    const mapped: number[] = [];
    for (let i = 0; i < n; i++) if (stops[i].stationIdx >= 0) mapped.push(i);
    if (mapped.length < 2) return null;
    const mappedKm = new Float64Array(mapped.length);
    let km = 0;
    let prev = stations[stops[mapped[0]].stationIdx];
    for (let k = 1; k < mapped.length; k++) {
      const cur = stations[stops[mapped[k]].stationIdx];
      km += haversineKm(prev[2], prev[3], cur[2], cur[3]);
      mappedKm[k] = km;
      prev = cur;
    }
    if (!(km > 0.5)) return null;

    // Assign cumulative distance to all stops (mapped stops exactly, gaps by time fraction).
    for (let k = 0; k < mapped.length; k++) stops[mapped[k]].distKm = mappedKm[k];
    for (let m = 0; m < mapped.length - 1; m++) {
      const i0 = mapped[m];
      const i1 = mapped[m + 1];
      if (i1 === i0 + 1) continue;
      const t0 = stops[i0].depOff;
      const t1 = stops[i1].arrOff;
      const d0 = mappedKm[m];
      const d1 = mappedKm[m + 1];
      for (let i = i0 + 1; i < i1; i++) {
        const frac = t1 > t0 ? clamp((stops[i].arrOff - t0) / (t1 - t0), 0, 1) : 0;
        stops[i].distKm = lerp(d0, d1, frac);
      }
    }
    for (let i = 0; i < mapped[0]; i++) stops[i].distKm = 0;

    const codeToStops = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const code = stops[i].code;
      const list = codeToStops.get(code);
      if (list) list.push(i);
      else codeToStops.set(code, [i]);
    }
    const srcName = String(wire.sn || '').trim() || stops[0].name;
    const dstName = String(wire.dn || '').trim() || stops[n - 1].name;
    return {
      source: 'ntes',
      trainNo,
      name: String(wire.n || trainNo).trim(),
      srcCode: String(wire.s || stops[0].code).toUpperCase(),
      srcName,
      dstCode: String(wire.d || stops[n - 1].code).toUpperCase(),
      dstName,
      originTodMin: ((Number(wire.o) || 0) % MINUTES_PER_DAY + MINUTES_PER_DAY) % MINUTES_PER_DAY,
      stops,
      mapped,
      mappedKm,
      totalKm: km,
      durationMin: Math.max(1, stops[n - 1].depOff),
      nextHaltAfter: buildNextHalt(stops),
      codeToStops,
    };
  }

  /** Build (or reuse) a strict fallback route from the radar timetable for a live train. */
  private getRadarLiveRoute(train: TrainRuntime): LiveRoute | null {
    const cached = this.radarFallbackRoutes.get(train.index);
    if (cached !== undefined) return cached;
    const stations = this.stations;
    if (train.stopCount < 2) {
      this.radarFallbackRoutes.set(train.index, null);
      return null;
    }
    const stops: LiveRouteStop[] = [];
    for (let i = 0; i < train.stopCount; i++) {
      const stationIdx = train.stationIds[i];
      const s = stations[stationIdx];
      if (!s) continue;
      stops.push({
        code: s[0].toUpperCase(),
        name: s[1],
        arrOff: train.arr[i],
        depOff: Math.max(train.arr[i], train.dep[i]),
        distKm: train.cumKm[i],
        stationIdx,
        halt: train.dep[i] > train.arr[i],
      });
    }
    if (stops.length < 2) {
      this.radarFallbackRoutes.set(train.index, null);
      return null;
    }
    const mapped = stops.map((_, i) => i);
    const mappedKm = Float64Array.from(stops.map((s) => s.distKm));
    const codeToStops = new Map<string, number[]>();
    for (let i = 0; i < stops.length; i++) {
      const code = stops[i].code;
      const list = codeToStops.get(code);
      if (list) list.push(i);
      else codeToStops.set(code, [i]);
    }
    const src = stations[train.sourceStation];
    const dst = stations[train.destStation];
    const route: LiveRoute = {
      source: 'radar',
      trainNo: train.id,
      name: train.name,
      srcCode: src ? src[0].toUpperCase() : stops[0].code,
      srcName: src ? src[1] : stops[0].name,
      dstCode: dst ? dst[0].toUpperCase() : stops[stops.length - 1].code,
      dstName: dst ? dst[1] : stops[stops.length - 1].name,
      originTodMin: train.originTodMin,
      stops,
      mapped,
      mappedKm,
      totalKm: train.totalKm,
      durationMin: Math.max(1, stops[stops.length - 1].depOff),
      nextHaltAfter: buildNextHalt(stops),
      codeToStops,
    };
    this.radarFallbackRoutes.set(train.index, route);
    return route;
  }

  /** Resolve an NTES event to a stop index in a route (exact code, then renamed alias). */
  private resolveEventStop(route: LiveRoute, rec: LiveFeedTrain, originDepAbsMin: number): number {
    const tryCode = (code: string): number => {
      const list = route.codeToStops.get(code);
      if (!list || list.length === 0) return -1;
      if (list.length === 1) return list[0];
      const schedTarget = rec.eventAbsMin - (rec.delayMin ?? 0); // unknown delay assumed 0 only to disambiguate repeated station codes
      let best = list[0];
      let bestDiff = Infinity;
      for (const i of list) {
        const st = route.stops[i];
        const sched = originDepAbsMin + (rec.event === 'DR' ? st.depOff : st.arrOff);
        const diff = Math.abs(sched - schedTarget);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = i;
        }
      }
      return best;
    };
    let idx = tryCode(rec.code);
    if (idx < 0) {
      const alias = NTES_TO_RADAR_STATION[rec.code];
      if (alias) idx = tryCode(alias);
    }
    return idx;
  }

  /** Interpolate position & bearing along a route at a given covered distance. */
  private positionAlongRoute(
    route: LiveRoute,
    dist: number,
  ): { lat: number; lon: number; bearing: number; coveredKm: number } {
    const stations = this.stations;
    const mapped = route.mapped;
    const km = route.mappedKm;
    const total = route.totalKm;
    const target = clamp(dist, 0, total);
    const coordAt = (mappedPos: number) => stations[route.stops[mapped[mappedPos]].stationIdx];
    const mCount = mapped.length;
    if (mCount < 2) {
      const s = coordAt(0);
      return { lat: s[2], lon: s[3], bearing: 0, coveredKm: 0 };
    }
    if (target <= km[0]) {
      const a = coordAt(0);
      const b = coordAt(1);
      return { lat: a[2], lon: a[3], bearing: bearingDeg(a[2], a[3], b[2], b[3]), coveredKm: target };
    }
    if (target >= km[mCount - 1]) {
      const a = coordAt(mCount - 2);
      const b = coordAt(mCount - 1);
      return { lat: b[2], lon: b[3], bearing: bearingDeg(a[2], a[3], b[2], b[3]), coveredKm: target };
    }
    let lo = 0;
    let hi = mCount - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (km[mid] <= target) lo = mid;
      else hi = mid;
    }
    const a = coordAt(lo);
    const b = coordAt(lo + 1);
    const span = km[lo + 1] - km[lo];
    const frac = span > 0 ? clamp((target - km[lo]) / span, 0, 1) : 0;
    return {
      lat: lerp(a[2], b[2], frac),
      lon: lerp(a[3], b[3], frac),
      bearing: bearingDeg(a[2], a[3], b[2], b[3]),
      coveredKm: target,
    };
  }

  /**
   * Build a live snapshot from the verified NTES active-instance set.
   *
   * Every position is anchored to NTES's last reported station event (arrival or
   * departure + event time) and interpolated along the train's official current NTES
   * schedule leg to the next halt. Trains whose event cannot be resolved on their route
   * are omitted rather than drawn on a guessed route.
   */
  liveSnapshot(
    feed: LiveFeed,
    nowMs: number,
    schedules?: Record<string, LiveScheduleWire> | null,
  ): Snapshot {
    const { dayIndex, nowMin } = this.istNow(nowMs);
    const live: LiveTrain[] = [];
    const byId = new Map<string, LiveTrain>();
    const counts = EMPTY_SNAPSHOT_COUNTS();
    let speedSum = 0;
    let movingCount = 0;
    let haltedCount = 0;

    for (const rec of feed.trains) {
      const train = this.byId.get(rec.trainNo);
      if (!train || byId.has(train.id)) continue;

      let route: LiveRoute | null = schedules ? this.getNtesLiveRoute(rec.trainNo, schedules) : null;
      let originDepAbsMin = rec.startDay * MINUTES_PER_DAY + (route ? route.originTodMin : train.originTodMin);
      let j = route ? this.resolveEventStop(route, rec, originDepAbsMin) : -1;

      // If the NTES schedule did not contain the event code, try a strict radar-route match.
      if (route && j < 0) {
        const fb = this.getRadarLiveRoute(train);
        if (fb) {
          const fbOrigin = rec.startDay * MINUTES_PER_DAY + fb.originTodMin;
          const fbJ = this.resolveEventStop(fb, rec, fbOrigin);
          if (fbJ >= 0) {
            route = fb;
            originDepAbsMin = fbOrigin;
            j = fbJ;
          }
        }
      }
      if (!route) {
        const fb = this.getRadarLiveRoute(train);
        if (!fb) continue;
        const fbOrigin = rec.startDay * MINUTES_PER_DAY + fb.originTodMin;
        const fbJ = this.resolveEventStop(fb, rec, fbOrigin);
        if (fbJ < 0) continue;
        route = fb;
        originDepAbsMin = fbOrigin;
        j = fbJ;
      }
      if (j < 0) continue;

      const last = route.stops.length - 1;
      if (j >= last) continue; // reported at destination — no longer running on the map

      const stopJ = route.stops[j];
      const h = route.nextHaltAfter[j];
      if (h <= j || h > last) continue;
      const stopH = route.stops[h];
      const haltSched = Math.max(0, stopJ.depOff - stopJ.arrOff);
      const legDur = Math.max(1, stopH.arrOff - stopJ.depOff);
      const depEstAbs = rec.event === 'AR' ? rec.eventAbsMin + haltSched : rec.eventAbsMin;
      const nextArrAbsMin = depEstAbs + legDur;

      let phase: 'moving' | 'halted';
      let segIndex: number;
      let coveredKm: number;
      let speedKmh: number;

      if (rec.event === 'AR' && nowMin < depEstAbs) {
        phase = 'halted';
        segIndex = j;
        coveredKm = stopJ.distKm;
        speedKmh = 0;
      } else {
        phase = 'moving';
        const elapsed = nowMin - depEstAbs;
        const fraction = clamp(elapsed / legDur, 0, 1);
        coveredKm = lerp(stopJ.distKm, stopH.distKm, fraction);
        const legKm = Math.max(0, stopH.distKm - stopJ.distKm);
        speedKmh = fraction > 0 && fraction < 1 ? legKm / (legDur / 60) : 0;
        // Stop index reached along the schedule (for timeline passed/next styling).
        const progressOff = stopJ.depOff + elapsed;
        let reached = j;
        for (let s = j + 1; s < h; s++) {
          if (route.stops[s].depOff <= progressOff) reached = s;
          else break;
        }
        segIndex = reached;
      }

      // Snap to the actual stop distance when halted (defensive vs. tiny interpolation gaps).
      const distForPos = phase === 'halted' ? stopJ.distKm : coveredKm;
      const pos = this.positionAlongRoute(route, distForPos);
      const covered = phase === 'halted' ? stopJ.distKm : pos.coveredKm;
      const etaMin = Math.max(0, nextArrAbsMin - nowMin);
      const eventStationName = rec.stationName || stopJ.name;
      const radarStationIdx = this.stationIndexForCode(stopJ.code);
      const eventRadarCode = radarStationIdx >= 0 ? this.stations[radarStationIdx][0] : stopJ.code;

      const liveTrain: LiveTrain = {
        train,
        lat: pos.lat,
        lon: pos.lon,
        bearing: pos.bearing,
        speedKmh,
        phase,
        segIndex,
        progressMin: nowMin - originDepAbsMin,
        coveredKm: covered,
        totalKm: route.totalKm,
        progress: route.totalKm > 0 ? clamp(covered / route.totalKm, 0, 1) : 0,
        nextIdx: h,
        etaMin,
        originDepAbsMin,
        dayOffset: rec.startDay - dayIndex,
        nextArrAbsMin,
        haltDepAbsMin: phase === 'halted' ? depEstAbs : null,
        route,
        live: {
          event: rec.event,
          eventAbsMin: rec.eventAbsMin,
          eventCode: rec.code,
          eventStationName,
          eventRadarCode,
          eventStopIdx: j,
          delayMin: rec.delayMin,
          startDay: rec.startDay,
          reportAgeMin: nowMin - rec.eventAbsMin,
          syncedAt: rec.syncedAt,
          excp: rec.excp,
          startDate: rec.startDate,
        },
      };
      live.push(liveTrain);
      byId.set(train.id, liveTrain);
      counts[train.cat] = (counts[train.cat] ?? 0) + 1;
      if (phase === 'moving') {
        movingCount++;
        speedSum += speedKmh;
      } else {
        haltedCount++;
      }
    }

    return {
      mode: 'live',
      nowMs,
      nowMin,
      dayIndex,
      live,
      byId,
      counts,
      total: live.length,
      movingCount,
      haltedCount,
      avgSpeedKmh: movingCount > 0 ? speedSum / movingCount : 0,
    };
  }

  /**
   * Override a live train's interpolated position with the user's own device GPS fix
   * (opt-in "I'm on this train" mode). The marker sits at the actual device coordinates
   * while progress, covered distance and the next stop are snapped to the nearest point
   * on the train's live NTES route. Local-only: never sent to the TrainRadar backend or shared;
   * basemap tiles are still requested from Esri and can reveal the approximate area to that provider.
   */
  withDeviceGps(snapshot: Snapshot, trainId: string, fix: DeviceLocationFix, nowMs = snapshot.nowMs): Snapshot {
    if (snapshot.mode !== 'live') return snapshot;
    const live = snapshot.byId.get(trainId);
    if (!live || !live.route || !live.live) return snapshot;
    const route = live.route;
    const stations = this.stations;
    const mapped = route.mapped;
    const mappedKm = route.mappedKm;
    if (mapped.length < 2) return snapshot;

    // Project the device coordinates onto the route polyline in a local equirectangular plane.
    const kx = 111.32 * Math.cos((fix.lat * Math.PI) / 180);
    const ky = 110.574;
    let bestDist = Infinity;
    let bestT = 0;
    let bestSeg = 0;
    for (let k = 0; k < mapped.length - 1; k++) {
      const a = stations[route.stops[mapped[k]].stationIdx];
      const b = stations[route.stops[mapped[k + 1]].stationIdx];
      if (!a || !b) continue;
      const ax = (a[3] - fix.lon) * kx;
      const ay = (a[2] - fix.lat) * ky;
      const bx = (b[3] - fix.lon) * kx;
      const by = (b[2] - fix.lat) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
      const dist = Math.hypot(ax + t * dx, ay + t * dy);
      if (dist < bestDist) {
        bestDist = dist;
        bestT = t;
        bestSeg = k;
      }
    }
    const offRouteKm = bestDist;
    const coveredKm = clamp(lerp(mappedKm[bestSeg], mappedKm[bestSeg + 1], bestT), 0, route.totalKm);
    const segA = stations[route.stops[mapped[bestSeg]].stationIdx];
    const segB = stations[route.stops[mapped[bestSeg + 1]].stationIdx];
    const segBearing = bearingDeg(segA[2], segA[3], segB[2], segB[3]);

    const stops = route.stops;
    const last = stops.length - 1;
    // Largest stop index whose scheduled route distance has been reached.
    let k = 0;
    let lo = 0;
    let hi = last;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (stops[mid].distKm <= coveredKm + 0.02) {
        k = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    let h = route.nextHaltAfter[Math.min(k, last - 1)];
    if (!(h > k)) h = last;
    const passedIdx = Math.min(k, Math.max(0, h - 1));
    const stopP = stops[passedIdx];
    const stopH = stops[h];
    const spanKm = Math.max(0.1, stopH.distKm - stopP.distKm);
    const spanMin = Math.max(1, stopH.arrOff - stopP.depOff);
    const remainingKm = Math.max(0, stopH.distKm - coveredKm);
    const remainingMin = spanKm > 0 ? spanMin * clamp(remainingKm / spanKm, 0, 1) : 0;

    const { nowMin } = this.istNow(nowMs);
    const nextArrAbsMin = nowMin + remainingMin;
    const gpsSpeedKmh =
      fix.speedMps != null && Number.isFinite(fix.speedMps) ? Math.max(0, fix.speedMps * 3.6) : null;
    const speedKmh = gpsSpeedKmh ?? live.speedKmh;
    const heading =
      fix.heading != null && Number.isFinite(fix.heading) && (gpsSpeedKmh == null || gpsSpeedKmh > 2)
        ? fix.heading
        : segBearing;

    const updated: LiveTrain = {
      ...live,
      lat: fix.lat,
      lon: fix.lon,
      bearing: heading,
      speedKmh,
      phase: 'moving',
      segIndex: passedIdx,
      coveredKm,
      progress: route.totalKm > 0 ? clamp(coveredKm / route.totalKm, 0, 1) : 0,
      nextIdx: h,
      etaMin: Math.max(0, nextArrAbsMin - nowMin),
      nextArrAbsMin,
      haltDepAbsMin: null,
      live: {
        ...live.live,
        gps: {
          accuracyM: fix.accuracyM,
          timestamp: fix.timestamp,
          offRouteKm,
          snapped: true,
        },
      },
    };

    const liveArr = snapshot.live.map((l) => (l.train.id === trainId ? updated : l));
    const byId = new Map(snapshot.byId);
    byId.set(trainId, updated);
    const counts = EMPTY_SNAPSHOT_COUNTS();
    let movingCount = 0;
    let haltedCount = 0;
    let speedSum = 0;
    for (const l of liveArr) {
      counts[l.train.cat] = (counts[l.train.cat] ?? 0) + 1;
      if (l.phase === 'moving') {
        movingCount++;
        speedSum += l.speedKmh;
      } else {
        haltedCount++;
      }
    }
    return {
      ...snapshot,
      nowMs,
      live: liveArr,
      byId,
      counts,
      movingCount,
      haltedCount,
      avgSpeedKmh: movingCount > 0 ? speedSum / movingCount : 0,
    };
  }

  getLive(train: TrainRuntime, nowMs: number): LiveTrain | null {
    const { dayIndex, nowMin } = this.istNow(nowMs);
    return this.activeAt(train, nowMin, dayIndex);
  }

  /** Next scheduled departure strictly after now. */
  nextRun(train: TrainRuntime, nowMs: number): NextRun | null {
    const { dayIndex, nowMin } = this.istNow(nowMs);
    for (let ahead = 0; ahead <= 8; ahead++) {
      const day = dayIndex + ahead;
      if ((train.days & (1 << weekdayOfDayIndex(day))) === 0) continue;
      const depAbs = day * MINUTES_PER_DAY + train.originTodMin;
      if (depAbs > nowMin) {
        return { depAbsMin: depAbs, dayOffset: ahead, minutesUntil: depAbs - nowMin };
      }
    }
    return null;
  }

  /** Live state for a train, or its next scheduled departure if it is not running. */
  getTrainView(id: string, nowMs: number): TrainView | null {
    const train = this.byId.get(id);
    if (!train) return null;
    const live = this.getLive(train, nowMs);
    return { train, live, nextRun: live ? null : this.nextRun(train, nowMs) };
  }

  /** All (train, stopIdx) pairs that call at a station. Cached lazily. */
  stationTrains(stationIdx: number): StationPair[] {
    let cached = this.stationPairCache.get(stationIdx);
    if (!cached) {
      cached = [];
      for (const train of this.trains) {
        for (let i = 0; i < train.stopCount; i++) {
          if (train.stationIds[i] === stationIdx) cached.push({ train, stopIdx: i });
        }
      }
      this.stationPairCache.set(stationIdx, cached);
    }
    return cached;
  }

  /**
   * Upcoming arrivals/departures at a station for today (IST):
   * trains already en route that have not yet passed the station, plus
   * trains scheduled to start later today, sorted by arrival time.
   */
  stationBoard(stationIdx: number, nowMs: number, limit = 30): StationBoardEntry[] {
    const { dayIndex, nowMin } = this.istNow(nowMs);
    const pairs = this.stationTrains(stationIdx);
    const out: StationBoardEntry[] = [];

    for (const { train, stopIdx } of pairs) {
      const isLast = stopIdx === train.stopCount - 1;
      for (let back = 0; back <= train.maxDaysBack; back++) {
        const day = dayIndex - back;
        if ((train.days & (1 << weekdayOfDayIndex(day))) === 0) continue;
        const depAbs = day * MINUTES_PER_DAY + train.originTodMin;
        const instEnd = depAbs + train.durationMin;
        const arrAbs = depAbs + train.arr[stopIdx];
        const depStopAbs = depAbs + train.dep[stopIdx];

        if (nowMin >= depAbs && nowMin < instEnd) {
          // This run is already under way.
          if (nowMin < arrAbs) {
            out.push({
              train,
              stopIdx,
              arrivalAbsMin: arrAbs,
              departureAbsMin: depStopAbs,
              etaMin: arrAbs - nowMin,
              state: 'arriving',
              live: true,
            });
          } else if (!isLast && nowMin < depStopAbs) {
            out.push({
              train,
              stopIdx,
              arrivalAbsMin: arrAbs,
              departureAbsMin: depStopAbs,
              etaMin: 0,
              state: 'at-station',
              live: true,
            });
          }
          // otherwise the train has already passed / terminated here.
        } else if (day === dayIndex && nowMin < depAbs) {
          // Scheduled to leave its origin later today.
          out.push({
            train,
            stopIdx,
            arrivalAbsMin: arrAbs,
            departureAbsMin: depStopAbs,
            etaMin: arrAbs - nowMin,
            state: 'upcoming',
            live: false,
          });
        }
      }
    }

    out.sort((a, b) => a.arrivalAbsMin - b.arrivalAbsMin || a.train.id.localeCompare(b.train.id));
    return out.slice(0, limit);
  }
}

/** Coordinates of the selected train's full route (for the map polyline). */
export function routeCoordinates(engine: RadarEngine, train: TrainRuntime): [number, number][] {
  const coords: [number, number][] = [];
  for (let i = 0; i < train.stopCount; i++) {
    const s = engine.stations[train.stationIds[i]];
    coords.push([round(s[3], 5), round(s[2], 5)]);
  }
  return coords;
}

/** Coordinates of a live route's mapped stops (for the selected-train polyline). */
export function liveRouteCoordinates(engine: RadarEngine, route: LiveRoute): [number, number][] {
  const coords: [number, number][] = [];
  for (const idx of route.mapped) {
    const stop = route.stops[idx];
    const s = engine.stations[stop.stationIdx];
    if (s) coords.push([round(s[3], 5), round(s[2], 5)]);
  }
  return coords;
}

/** Travelled portion of the route up to a live position (for the solid progress line). */
export function travelledCoordinates(engine: RadarEngine, live: LiveTrain): [number, number][] {
  if (live.route) {
    const route = live.route;
    const coords: [number, number][] = [];
    for (let k = 0; k < route.mapped.length; k++) {
      if (route.mappedKm[k] <= live.coveredKm + 1e-6) {
        const s = engine.stations[route.stops[route.mapped[k]].stationIdx];
        if (s) coords.push([round(s[3], 5), round(s[2], 5)]);
      } else {
        break;
      }
    }
    const pt: [number, number] = [round(live.lon, 5), round(live.lat, 5)];
    const lastPt = coords[coords.length - 1];
    if (!lastPt || Math.abs(lastPt[0] - pt[0]) > 1e-6 || Math.abs(lastPt[1] - pt[1]) > 1e-6) coords.push(pt);
    return coords;
  }
  const train = live.train;
  const coords: [number, number][] = [];
  const upto = live.segIndex;
  for (let i = 0; i <= upto; i++) {
    const s = engine.stations[train.stationIds[i]];
    coords.push([round(s[3], 5), round(s[2], 5)]);
  }
  if (live.phase === 'moving') coords.push([round(live.lon, 5), round(live.lat, 5)]);
  return coords;
}
