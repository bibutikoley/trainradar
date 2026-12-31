export type CategoryKey = 'premium' | 'superfast' | 'express' | 'passenger';

/** Raw train record as produced by scripts/build-data.mjs */
export interface RawTrain {
  /** 5-digit train number */
  n: string;
  /** train name */
  m: string;
  /** raw IR train type (Raj, SF, Exp, Pass, …) */
  t: string;
  /** category index into CATEGORIES */
  c: number;
  /** source station index */
  s: number;
  /** destination station index */
  d: number;
  /** scheduled origin departure, minutes after IST midnight */
  o: number;
  /** running-days bitmask, bit 0 = Sunday … bit 6 = Saturday */
  r: number;
  /** total distance in km */
  k: number;
  /** total duration in minutes from origin departure to destination arrival */
  u: number;
  /** flat stops: [stationIdx, arrivalOffsetMin, departureOffsetMin, …] */
  p: number[];
}

/** [code, name, latitude, longitude, state, zone] */
export type StationTuple = [string, string, number, number, string, string];

export interface RadarData {
  meta: {
    generatedAt: string;
    timezone: string;
    trainCount: number;
    stationCount: number;
    categoryCounts: number[];
    attribution: string;
  };
  categories: CategoryKey[];
  stations: StationTuple[];
  trains: RawTrain[];
}

export type BasemapKey = 'dark' | 'light' | 'satellite';

// ---------- Live NTES feed / API payloads ----------

export type LiveEventType = 'DR' | 'AR';

/** One verified-running train from the server's NTES fleet sweep. */
export interface LiveFeedTrain {
  trainNo: string;
  /** IST day index of the run's scheduled origin departure */
  startDay: number;
  /** "17-Dec-2026" */
  startDate: string;
  event: LiveEventType;
  /** NTES station code of the last reported event */
  code: string;
  stationName: string;
  /** IST-pseudo minutes of the reported event */
  eventAbsMin: number;
  /** delay in minutes, or null when NTES did not report it */
  delayMin: number | null;
  excp: string;
  /** server epoch ms when this train's instance data was fetched */
  syncedAt: number;
}

export interface LiveFeedSweep {
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
  count: number;
  total: number;
  found: number;
  active: number;
  errors: number;
  ageMs: number | null;
}

export type LiveFeed = {
  ok: boolean;
  source: string;
  serverTime: number;
  stale?: boolean;
  syncing?: boolean;
  sweep?: LiveFeedSweep;
  trains: LiveFeedTrain[];
  scheduleVersion?: number;
  scheduleUpdatedAt?: number | null;
  schedulesActive?: number;
  error?: string;
};

/** Compact NTES live schedule as served by /api/schedules. */
export type LiveScheduleStopTuple = [
  code: string,
  name: string,
  staOff: number,
  stdOff: number,
  distKm: number | null,
  halt?: number,
];

export interface LiveScheduleWire {
  /** train name */
  n: string;
  /** source code / name */
  s: string;
  sn: string;
  /** destination code / name */
  d: string;
  dn: string;
  /** scheduled origin departure, minutes after IST midnight */
  o: number;
  /** total distance in km (may be null) */
  t: number | null;
  /** server epoch ms when fetched */
  f: number;
  /** stops with offsets in minutes relative to scheduled origin departure */
  st: LiveScheduleStopTuple[];
}

export interface LiveSchedulesResponse {
  ok: boolean;
  source?: string;
  version?: number;
  updatedAt?: number | null;
  count?: number;
  schedules?: Record<string, LiveScheduleWire>;
  error?: string;
}

export interface NtesRunStop {
  sr: number;
  code: string;
  name: string;
  staAbs: number | null;
  stdAbs: number | null;
  etaAbs: number | null;
  etdAbs: number | null;
  delayArrMin: number | null;
  delayDepMin: number | null;
  platform: string;
  distKm: number | null;
  arrived: boolean;
  departed: boolean;
  uaArr: boolean;
  uaDep: boolean;
}

export interface NtesRun {
  trainNo: string;
  trainName: string;
  startDate: string;
  startDay: number;
  srcCode: string;
  srcName: string;
  dstCode: string;
  dstName: string;
  status: number | null;
  isPtt: boolean;
  delayMin: number | null;
  lastEvent: string | null;
  lastStationCode: string;
  lastStationName: string;
  nextStoppageCode: string;
  nextStoppageName: string;
  nextPointCode: string;
  nextPointName: string;
  lastUpdateText: string;
  lastUpdateAbsMin: number | null;
  totalDistKm: number | null;
  coachPosition: string;
  isArrivedDest: boolean;
  stops: NtesRunStop[];
}

export interface TrainRunResponse {
  ok: boolean;
  source?: string;
  fetchedAt?: number;
  trainNo?: string;
  startDate?: string;
  run?: NtesRun;
  error?: string;
  notRunning?: boolean;
}

export interface StationBoardLiveEntry {
  trainNo: string;
  trainName: string;
  trainType: string;
  typeDesc: string;
  source: string;
  sourceName: string;
  dest: string;
  destName: string;
  startDate: string;
  staAbs: number | null;
  stdAbs: number | null;
  etaAbs: number | null;
  etdAbs: number | null;
  delayArrMin: number | null;
  delayDepMin: number | null;
  platform: string;
  isSource: boolean;
  isDest: boolean;
  arrived: boolean;
  departed: boolean;
  cancelled: boolean;
  arrCancelled: boolean;
  depCancelled: boolean;
  diverted: boolean;
  coachPosition: string;
}

export interface StationBoardResponse {
  ok: boolean;
  source?: string;
  fetchedAt?: number;
  requestedCode?: string;
  ntesCode?: string;
  stationCode?: string;
  stationName?: string;
  hours?: number;
  total?: number;
  entries?: StationBoardLiveEntry[];
  error?: string;
}

// ---------- IRCTC reservation chart / vacant berths ----------

export interface ChartCoach {
  coachName: string;
  classCode: string;
  positionFromEngine: number | null;
  vacantBerths: number | null;
}

export interface ChartVacantBerth {
  coachName: string;
  classCode: string;
  berthNumber: number | null;
  berthCode: string;
  cabinCoupeNo: string | null;
  from: string;
  to: string;
  splitNo?: number | null;
}

export interface ChartBerthSegment {
  occupancy: boolean;
  from: string;
  to: string;
  quota: string;
}

export interface ChartBerth {
  berthNo: number | string;
  berthCode: string;
  enable: boolean;
  damaged: boolean;
  cabinCoupeNo: string | null;
  status: 'vacant' | 'partial' | 'occupied' | 'disabled';
  vacantWindows: { from: string; to: string }[];
  segments: ChartBerthSegment[];
}

export interface ChartCoachLayout {
  coachName: string;
  classCode: string;
  berths: ChartBerth[];
}

export interface ChartWarning {
  scope: 'vacant-berths' | 'layout' | string;
  classCode?: string;
  coach?: string;
  code?: string;
  message: string;
}

export interface ReservationChartResponse {
  ok: boolean;
  source?: string;
  error?: string;
  code?: string;
  fetchedAt?: number;
  request?: { trainNo: string; date: string; boardingStation: string; includeLayouts: boolean };
  trainNo?: string;
  trainName?: string;
  from?: string;
  to?: string;
  destinationStation?: string;
  boardingStation?: string;
  requestedDate?: string;
  journeyDate?: string;
  trainStartDate?: string;
  remote?: string;
  nextRemote?: string;
  chartOneDate?: string | null;
  chartTwoDate?: string | null;
  chartStatus?: {
    chartOneFlag: number | null;
    chartTwoFlag: number | null;
    messageType: string;
    chartPrepared: boolean;
  };
  coaches?: ChartCoach[];
  vacantBerths?: ChartVacantBerth[];
  layouts?: ChartCoachLayout[];
  warnings?: ChartWarning[];
  partial?: boolean;
}

// ---------- Device geolocation (user's own device; not sent to the TrainRadar backend) ----------

export interface DeviceLocationFix {
  lat: number;
  lon: number;
  /** horizontal accuracy radius in metres */
  accuracyM: number;
  /** degrees clockwise from north, when the device reports it */
  heading: number | null;
  /** metres per second, when the device reports it */
  speedMps: number | null;
  /** epoch ms of the fix */
  timestamp: number;
}

export type DeviceLocationStatus = 'idle' | 'requesting' | 'active' | 'denied' | 'error';
