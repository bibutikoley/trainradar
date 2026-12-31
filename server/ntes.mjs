/**
 * Indian Railways NTES (CRIS) mobile API client, used as the official live
 * running-status source for TrainRadar.
 *
 * The undocumented mobile endpoint encrypts query strings in an AES-128-CBC
 * "jsonIn" envelope (MD5 integrity prefix + hex-encoded base64 ciphertext). The
 * envelope constants below are public protocol constants reverse-engineered from
 * the official Android client — NOT credentials or secrets. MD5 is mandated by
 * that envelope format and is not relied on for security (TLS protects transport;
 * the response `#` prefix is not treated as authentication). No API key or
 * account is required; this module is the only place that knows about the envelope.
 *
 * Override `NTES_ENDPOINT` / `NTES_USER_AGENT` via env if upstream policy changes
 * or for testing.
 */
import crypto from 'node:crypto';

const ENVELOPE_KEY = Buffer.from('8EA4DB2CC1EB3DC5');
const ENVELOPE_IV = Buffer.from('7DC5EB3BB4DB6EA8');
const ENVELOPE_CHECKSUM_SALT = '645fbc1e56e23365f2f3c204ae0899f6';
const DEFAULT_ENDPOINT = 'https://enquiry.indianrail.gov.in/crisns/AppServAnd';
const DEFAULT_USER_AGENT = 'Dalvik/2.1.0 (Linux; Android 11)';

// Read lazily so .env values loaded after module evaluation (e.g. by server.mjs) apply.
const endpoint = () => (process.env.NTES_ENDPOINT || DEFAULT_ENDPOINT).trim();
const userAgent = () => (process.env.NTES_USER_AGENT || DEFAULT_USER_AGENT).trim();

export const NTES_SOURCE = 'Indian Railways NTES (CRIS)';
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_INDEX = new Map(MONTHS.map((m, i) => [m.toLowerCase(), i]));

export const DAY_MS = 86_400_000;
export const IST_OFFSET_MS = 5.5 * 3_600_000;
export const MINUTES_PER_DAY = 1440;

/** Station codes differ between the open timetable dataset (older names) and NTES. */
export const RADAR_TO_NTES_STATION = Object.freeze({
  CSTM: 'CSMT',
  BCT: 'MMCT',
  ALD: 'PRYJ',
  JHS: 'VGLJ',
  MGS: 'DDU',
  FD: 'AY',
  HBJ: 'RKMP',
});

// ---------- IST pseudo-time helpers (minutes since 1970-01-01 00:00 IST) ----------

export function istDayIndex(nowMs = Date.now()) {
  return Math.floor((nowMs + IST_OFFSET_MS) / DAY_MS);
}

export function istAbsMin(nowMs = Date.now()) {
  return (nowMs + IST_OFFSET_MS) / 60_000;
}

function yearOfDay(dayIdx) {
  return new Date(dayIdx * DAY_MS).getUTCFullYear();
}

/** IST calendar day index -> "DD-Mon-YYYY" as NTES expects. */
export function formatNtesDate(dayIdx) {
  const d = new Date(dayIdx * DAY_MS);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** "17-Dec-2026" -> IST day index, or null. */
export function dayIndexFromDateString(text) {
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const mon = MONTH_INDEX.get(m[2].toLowerCase());
  if (mon === undefined) return null;
  const dd = Number(m[1]);
  const yy = Number(m[3]);
  if (dd < 1 || dd > 31) return null;
  const dt = new Date(Date.UTC(yy, mon, dd));
  if (dt.getUTCFullYear() !== yy || dt.getUTCMonth() !== mon || dt.getUTCDate() !== dd) return null;
  return Math.floor(dt.getTime() / DAY_MS);
}

/**
 * Parse NTES date-times that omit the year ("HH:MM DD-Mon", e.g. "12:30 17-Dec")
 * into absolute IST-pseudo minutes, choosing the year closest to `refDay`.
 */
export function parseNtesDateTime(text, refDay) {
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})\s+(\d{1,2})-([A-Za-z]{3})$/.exec(text.trim());
  if (!m) return null;
  const mon = MONTH_INDEX.get(m[4].toLowerCase());
  if (mon === undefined) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  if (hh > 47 || mm > 59 || dd < 1 || dd > 31) return null;
  if (hh < 24) {
    // Normal wall-clock time; verify the calendar date exists.
    const check = new Date(Date.UTC(2000, mon, dd));
    if (check.getUTCMonth() !== mon) return null;
  }
  let best = null;
  const baseYear = yearOfDay(refDay);
  for (const y of [baseYear - 1, baseYear, baseYear + 1]) {
    const di = Math.floor(Date.UTC(y, mon, dd) / DAY_MS);
    if (best === null || Math.abs(di - refDay) < Math.abs(best - refDay)) best = di;
  }
  return best * MINUTES_PER_DAY + hh * 60 + mm;
}

/** "17-Dec-2026 13:35" (LTIME format) -> absolute IST-pseudo minutes. */
export function parseNtesDateLongTime(text) {
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const mon = MONTH_INDEX.get(m[2].toLowerCase());
  if (mon === undefined) return null;
  const day = Math.floor(Date.UTC(Number(m[3]), mon, Number(m[1])) / DAY_MS);
  return day * MINUTES_PER_DAY + Number(m[4]) * 60 + Number(m[5]);
}

// ---------- text parsers ----------

/** "04:13" / "RT" / "On Time" -> delay minutes, null when absent/unknown. */
export function parseDelayMinutes(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (s === 'RT' || /^on time$/i.test(s)) return 0;
  const m = /^(\d{1,3}):(\d{2})$/.exec(s);
  if (!m) return null;
  const mm = Number(m[2]);
  if (mm > 59) return null;
  return Number(m[1]) * 60 + mm;
}

const POSITION_RE =
  /^(Departed from|Arrived at) (.*)\(([A-Z0-9]+)\) at (\d{1,2}):(\d{2}) (\d{1,2})-([A-Za-z]{3})(?: \((Delay: (\d{2,3}):(\d{2})|On Time)\))?$/;

/**
 * Parse GetTrainInstance `trainPosition`, e.g.
 *   "Departed from WARDHA JN(WR) at 12:10 17-Dec (Delay: 00:11)"
 *   "Arrived at NEW DELHI(NDLS) at 09:58 17-Dec (On Time)"
 *   "Departed from (GMC) at 12:20 17-Dec"
 * Returns null for "Yet to start..." / unknown strings.
 */
export function parseTrainPosition(text, refDay = istDayIndex()) {
  if (typeof text !== 'string') return null;
  const m = POSITION_RE.exec(text.trim());
  if (!m) return null;
  const mon = MONTH_INDEX.get(m[7].toLowerCase());
  if (mon === undefined) return null;
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const dd = Number(m[6]);
  if (hh > 47 || mm > 59 || dd < 1 || dd > 31) return null;
  let bestDi = null;
  const baseYear = yearOfDay(refDay);
  for (const y of [baseYear - 1, baseYear, baseYear + 1]) {
    const di = Math.floor(Date.UTC(y, mon, dd) / DAY_MS);
    if (bestDi === null || Math.abs(di - refDay) < Math.abs(bestDi - refDay)) bestDi = di;
  }
  // No delay suffix at all means NTES omitted it (common at non-halting report points):
  // treat as unknown rather than claiming the train is on time.
  let delayMin = null;
  if (m[8] === 'On Time') delayMin = 0;
  else if (m[9]) delayMin = Number(m[9]) * 60 + Number(m[10]);
  return {
    event: m[1] === 'Departed from' ? 'DR' : 'AR',
    code: m[3],
    stationName: m[2].replace(/\s+/g, ' ').trim(),
    eventAbsMin: bestDi * MINUTES_PER_DAY + hh * 60 + mm,
    delayMin,
  };
}

// ---------- encrypted transport ----------

function buildEnvelope(data) {
  const hash = crypto.createHash('md5').update(data + ENVELOPE_CHECKSUM_SALT).digest('hex').toUpperCase();
  const cipher = crypto.createCipheriv('aes-128-cbc', ENVELOPE_KEY, ENVELOPE_IV);
  const enc = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]);
  const hex = Buffer.from(enc.toString('base64'), 'utf8').toString('hex').toUpperCase();
  return `${hash}#${hex}`;
}

function decodeEnvelope(enc) {
  if (typeof enc !== 'string') throw new Error('NTES response missing envelope');
  // The checksum prefix is protocol framing, not authentication; TLS protects transport.
  const payload = enc.includes('#') ? enc.slice(enc.indexOf('#') + 1) : enc;
  const b64 = Buffer.from(payload, 'hex').toString('utf8');
  const raw = Buffer.from(b64, 'base64');
  const decipher = crypto.createDecipheriv('aes-128-cbc', ENVELOPE_KEY, ENVELOPE_IV);
  const text = Buffer.concat([decipher.update(raw), decipher.final()]).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestOnce(payload, timeoutMs) {
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      charset: 'utf-8',
      'User-Agent': userAgent(),
    },
    body: JSON.stringify({ jsonIn: buildEnvelope(payload) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`NTES HTTP ${res.status}`);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('NTES returned a non-JSON response');
  }
  if (json && typeof json.jsonIn === 'string') return decodeEnvelope(json.jsonIn);
  return json;
}

/**
 * Call an NTES TrainRunningMob sub-service.
 * @param {string} subService
 * @param {Record<string, string|number>} params
 */
export async function ntesCall(subService, params = {}, { timeoutMs = 10_000, retries = 1 } = {}) {
  let query = `service=TrainRunningMob&subService=${encodeURIComponent(subService)}`;
  for (const [k, v] of Object.entries(params)) {
    query += `&${encodeURIComponent(k)}=${encodeURIComponent(String(v ?? ''))}`;
  }
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await requestOnce(query, timeoutMs);
    } catch (err) {
      lastError = err;
      if (attempt < retries) await sleep(180 + attempt * 220);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

// ---------- high-level endpoints ----------

/**
 * Normalize a GetTrainInstance payload. Per-train replies such as
 * "Unable to get details for Train 03284 !!!" or "Invalid Train Number" are normal
 * "no data for this train" responses -> null, so the sweep continues. Only known
 * per-train alerts are swallowed; any other alert is treated as a systemic/upstream
 * error so the sweep's circuit breaker can react instead of silently returning
 * an empty fleet.
 */
export function parseTrainInstanceResponse(out) {
  if (Array.isArray(out?.vInstanceList)) return out.vInstanceList;
  const alert = String(out?.AlertMsg || '').trim();
  if (
    alert &&
    !/invalid|not found|no train|not running|no such|unable to get details|could not find|does not exist|no data|no record/i.test(
      alert,
    )
  ) {
    throw new Error(`NTES: ${alert}`);
  }
  return null;
}

/** Raw vInstanceList (array) or null if NTES has no instance data for the train. */
export async function fetchTrainInstance(trainNo, opts) {
  const out = await ntesCall('GetTrainInstance', { trainNo }, opts);
  return parseTrainInstanceResponse(out);
}

/** Raw ShowFullRunJson response. */
export async function fetchFullRun(trainNo, startDate, opts) {
  return ntesCall('ShowFullRunJson', { trainNo, startDate }, opts);
}

/** Raw TrainsAtStationJson response. */
export async function fetchStationBoard(code, hours, opts) {
  return ntesCall('TrainsAtStationJson', { jStation: code, nHr: hours, jToStation: '' }, opts);
}

/** Raw FindTrainJson search response (directory lookup; query must be >= 3 chars). */
export async function fetchTrainSearch(query, opts) {
  return ntesCall('FindTrainJson', { trainNo: query }, opts);
}

/** Raw GetTrainSchedule response for a train's current schedule. */
export async function fetchTrainSchedule(trainNo, opts) {
  return ntesCall('GetTrainSchedule', { trainNo, startDate: '' }, opts);
}

// ---------- normalizers (raw NTES -> compact client payloads) ----------

export const MAX_STALE_EVENT_AGE_MIN = 12 * 60;
export const MAX_FUTURE_EVENT_MIN = 60;

/**
 * Pick the currently-running instance for a train from its GetTrainInstance list.
 * A train is live only when NTES gives it trainStatus === 1 (departed, not yet arrived)
 * with a parseable, non-stale position report. Old instances of a train can linger
 * with status 1 for days, so the freshest event wins and stale events are discarded.
 */
export function selectActiveInstance(instances, { nowMs = Date.now(), trainNo = '' } = {}) {
  if (!Array.isArray(instances) || instances.length === 0) return null;
  const today = istDayIndex(nowMs);
  const nowMin = istAbsMin(nowMs);
  let best = null;
  for (const inst of instances) {
    if (!inst || Number(inst.trainStatus) !== 1) continue;
    const startDay = dayIndexFromDateString(inst.startDate);
    if (startDay === null) continue;
    const pos = parseTrainPosition(inst.trainPosition, today);
    if (!pos) continue;
    const ageMin = nowMin - pos.eventAbsMin;
    if (ageMin > MAX_STALE_EVENT_AGE_MIN) continue;
    if (ageMin < -MAX_FUTURE_EVENT_MIN) continue;
    if (
      best === null ||
      pos.eventAbsMin > best.eventAbsMin ||
      (pos.eventAbsMin === best.eventAbsMin && startDay > best.startDay)
    ) {
      best = {
        trainNo: String(trainNo),
        startDay,
        startDate: String(inst.startDate),
        event: pos.event,
        code: pos.code,
        stationName: pos.stationName,
        eventAbsMin: pos.eventAbsMin,
        delayMin: pos.delayMin,
        excp: String(inst.excpMsg || '').trim(),
      };
    }
  }
  return best;
}

function parseStopTime(value, refDay) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  if (!t || /^(Source|Destination)$/i.test(t)) return null;
  const abs = parseNtesDateTime(t, refDay);
  if (abs !== null) return abs;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh <= 47 && mm <= 59) return refDay * MINUTES_PER_DAY + hh * 60 + mm;
  }
  return null;
}

/**
 * Parse a finite number from NTES payloads; missing/empty/non-numeric -> null
 * (avoids JavaScript's Number('') === 0 / Number(null) === 0 coercions).
 */
export function parseFiniteNumberOrNull(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalize ShowFullRunJson into the compact payload consumed by the train detail panel.
 * Returns { ok: false, error } when NTES has no run data.
 */
export function normalizeFullRun(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.STNS) || raw.STNS.length === 0) {
    return { ok: false, error: String(raw?.AlertMsg || 'NTES returned no run details for this train') };
  }
  const today = istDayIndex(nowMs);
  const startDay = dayIndexFromDateString(raw.STD) ?? today;
  const stops = [];
  let coachPosition = '';
  let fallbackCoach = '';
  for (let i = 0; i < raw.STNS.length; i++) {
    const s = raw.STNS[i] || {};
    const code = String(s.SC || '').toUpperCase();
    const depCoach = typeof s.departureCoachPosition === 'string' ? s.departureCoachPosition.trim() : '';
    const arrCoach = typeof s.arrivalCoachPosition === 'string' ? s.arrivalCoachPosition.trim() : '';
    if (!fallbackCoach && (depCoach || arrCoach)) fallbackCoach = depCoach || arrCoach;
    if (code && code === String(raw.LSTN || '').toUpperCase() && (depCoach || arrCoach)) {
      coachPosition = arrCoach || depCoach;
    }
    stops.push({
      sr: Number(s.Sr) || i + 1,
      code,
      name: String(s.SN || '').trim(),
      staAbs: parseStopTime(s.STA, startDay),
      stdAbs: parseStopTime(s.STD, startDay),
      etaAbs: parseStopTime(s.ETA, startDay),
      etdAbs: parseStopTime(s.ETD, startDay),
      delayArrMin: parseDelayMinutes(s.DARR),
      delayDepMin: parseDelayMinutes(s.DDEP),
      platform: String(s.PF ?? '').trim(),
      distKm: parseFiniteNumberOrNull(s.DIST),
      arrived: s.ISA === true,
      departed: s.ISD === true,
      uaArr: Number(s.ETA_UA_FLAG) === 1,
      uaDep: Number(s.ETD_UA_FLAG) === 1,
    });
  }
  if (!coachPosition) coachPosition = fallbackCoach;
  const lastUpdateAbsMin =
    parseNtesDateTime(raw.LUPDT, today) ?? parseNtesDateLongTime(raw.LTIME) ?? parseNtesDateLongTime(raw.LASTUPD);
  return {
    ok: true,
    run: {
      trainNo: String(raw.TN || ''),
      trainName: String(raw.TNM || ''),
      startDate: String(raw.STD || ''),
      startDay,
      srcCode: String(raw.SRC || ''),
      srcName: String(raw.SRCN || ''),
      dstCode: String(raw.DSTN || ''),
      dstName: String(raw.DSTNN || ''),
      status: raw.TRUNST ?? null,
      isPtt: raw.ISPTT === true,
      delayMin: parseFiniteNumberOrNull(raw.LDEL),
      lastEvent: raw.LEVNT || null,
      lastStationCode: String(raw.LSTN || ''),
      lastStationName: String(raw.LSTNN || ''),
      nextStoppageCode: String(raw.NPSTN || ''),
      nextStoppageName: String(raw.NPSTNN || ''),
      nextPointCode: String(raw.NSTN || ''),
      nextPointName: String(raw.NSTNN || ''),
      lastUpdateText: String(raw.LUPDFULL || raw.LASTUPD || '').trim(),
      lastUpdateAbsMin,
      totalDistKm: parseFiniteNumberOrNull(raw.TTLDIST),
      coachPosition,
      isArrivedDest: raw.isArrDSTN === true,
      stops,
    },
  };
}

function parseHHMM(text) {
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 47 || mm > 59) return null;
  return hh * 60 + mm;
}

/** Place a time-of-day within the current day of prevAbs (or next day), near upperBound. */
function placeAbs(prevAbs, todMin, upperBound) {
  let t = Math.floor(prevAbs / MINUTES_PER_DAY) * MINUTES_PER_DAY + todMin;
  while (t < prevAbs - 1) t += MINUTES_PER_DAY;
  if (upperBound != null && t > upperBound + 120 && t - MINUTES_PER_DAY >= prevAbs - 1) t -= MINUTES_PER_DAY;
  return t;
}

/**
 * Normalize a ShowFullRunJson response into a reusable, date-independent live schedule:
 * every WTT point (major halt + nested WTTSTNS minor points) flattened into ordered stops
 * with minute offsets relative to the scheduled origin departure.
 *
 * stops: [code, name, staOffsetMin, stdOffsetMin, distanceKm | null, haltFlag]
 */
export function normalizeSchedule(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.STNS) || raw.STNS.length < 2) {
    return { ok: false, error: String(raw?.AlertMsg || 'NTES returned no schedule for this train') };
  }
  const today = istDayIndex(nowMs);
  const startDay = dayIndexFromDateString(raw.STD) ?? today;
  const majors = [];
  for (const s of raw.STNS) {
    if (!s || typeof s !== 'object') continue;
    const code = String(s.SC || '').toUpperCase();
    if (!code) continue;
    let staAbs = parseStopTime(s.STA, startDay);
    let stdAbs = parseStopTime(s.STD, startDay);
    if (staAbs === null) staAbs = stdAbs;
    if (stdAbs === null) stdAbs = staAbs;
    if (staAbs === null || stdAbs === null) continue;
    if (stdAbs < staAbs) stdAbs = staAbs;
    majors.push({
      code,
      name: String(s.SN || code).trim(),
      staAbs,
      stdAbs,
      distKm: parseFiniteNumberOrNull(s.DIST),
      wtt: Array.isArray(s.WTTSTNS) ? s.WTTSTNS : [],
    });
  }
  if (majors.length < 2) return { ok: false, error: 'NTES schedule has too few timed stops' };

  const originAbs = majors[0].stdAbs;
  const rawStops = [];
  for (let i = 0; i < majors.length; i++) {
    const m = majors[i];
    let staAbs = i === 0 ? originAbs : Math.max(m.staAbs, originAbs);
    let stdAbs = i === 0 ? originAbs : Math.max(m.stdAbs, staAbs);
    rawStops.push({ code: m.code, name: m.name, staAbs, stdAbs, distKm: m.distKm, halt: true });
    if (i < majors.length - 1) {
      const nextArr = Math.max(majors[i + 1].staAbs, stdAbs);
      let prevAbs = stdAbs;
      for (const w of m.wtt) {
        if (!w || typeof w !== 'object') continue;
        const code = String(w.SC || '').toUpperCase();
        if (!code) continue;
        // Skip a WTT row that repeats the major stop we are standing at.
        if (code === m.code) continue;
        const staMin = parseHHMM(w.STA) ?? parseHHMM(w.STD);
        const stdMin = parseHHMM(w.STD) ?? staMin;
        if (staMin === null) continue;
        const wSta = placeAbs(prevAbs, staMin, nextArr);
        let wStd = placeAbs(Math.max(prevAbs, wSta), stdMin, nextArr);
        if (wStd < wSta) wStd = wSta;
        rawStops.push({
          code,
          name: String(w.SN || code).trim(),
          staAbs: wSta,
          stdAbs: wStd,
          distKm: parseFiniteNumberOrNull(w.DIST),
          halt: false,
        });
        prevAbs = wStd;
      }
    }
  }

  const stops = [];
  let prevDepOff = 0;
  for (let i = 0; i < rawStops.length; i++) {
    const s = rawStops[i];
    let staOff = Math.round(s.staAbs - originAbs);
    let stdOff = Math.round(s.stdAbs - originAbs);
    if (i === 0) {
      staOff = 0;
      stdOff = 0;
    }
    if (staOff < prevDepOff) staOff = prevDepOff;
    if (stdOff < staOff) stdOff = staOff;
    stops.push([s.code, s.name, staOff, stdOff, s.distKm, s.halt ? 1 : 0]);
    prevDepOff = stdOff;
  }
  if (prevDepOff < 1) return { ok: false, error: 'NTES schedule has zero duration' };

  const lastCode = stops[stops.length - 1][0];
  const lastDist = parseFiniteNumberOrNull(raw.TTLDIST);
  return {
    ok: true,
    schedule: {
      trainNo: String(raw.TN || ''),
      trainName: String(raw.TNM || '').trim(),
      srcCode: String(raw.SRC || stops[0][0]).toUpperCase(),
      srcName: String(raw.SRCN || stops[0][1]).trim(),
      dstCode: String(raw.DSTN || lastCode).toUpperCase(),
      dstName: String(raw.DSTNN || stops[stops.length - 1][1]).trim(),
      originTodMin: ((originAbs % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY,
      totalDistKm: lastDist,
      durationMin: prevDepOff,
      stops,
    },
  };
}

/**
 * Normalize TrainsAtStationJson into compact board entries with absolute IST-pseudo
 * expected arrival/departure minutes. Expected times are computed as NTES does on its
 * own board: scheduled time + DelayArr / DelayDep (verified to match NTES ETA/ETD).
 */
export function normalizeStationBoard(raw, { hours = 4, nowMs = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Empty response from NTES' };
  const alert = String(raw.AlertMsg || '').trim();
  if (alert) {
    return {
      ok: false,
      error: alert,
      stationCode: String(raw.Station || ''),
      stationName: String(raw.StationName || ''),
    };
  }
  if (!Array.isArray(raw.TrainsAtStation)) {
    return { ok: false, error: 'Unexpected response from NTES station board' };
  }
  const today = istDayIndex(nowMs);
  const entries = [];
  for (const x of raw.TrainsAtStation) {
    if (!x || typeof x !== 'object') continue;
    const staAbs = parseStopTime(x.STA, today);
    const stdAbs = parseStopTime(x.STD, today);
    const delayArrMin = parseDelayMinutes(x.DelayArr);
    const delayDepMin = parseDelayMinutes(x.DelayDep);
    let etaAbs = staAbs !== null ? staAbs + (delayArrMin ?? 0) : null;
    const etdAbs = stdAbs !== null ? stdAbs + (delayDepMin ?? 0) : null;
    if (etaAbs === null) etaAbs = etdAbs;
    if (etaAbs === null && etdAbs === null) continue;
    const isSource = staAbs === null;
    const isDest = stdAbs === null;
    const depCoach = typeof x.departureCoachPosition === 'string' ? x.departureCoachPosition.trim() : '';
    const arrCoach = typeof x.arrivalCoachPosition === 'string' ? x.arrivalCoachPosition.trim() : '';
    entries.push({
      trainNo: String(x.TrainNumber || ''),
      trainName: String(x.TrainName || '').trim(),
      trainType: String(x.TrainType || '').trim(),
      typeDesc: String(x.TrainTypeDesc || '').trim(),
      source: String(x.Source || '').trim(),
      sourceName: String(x.SourceName || '').trim(),
      dest: String(x.Destination || '').trim(),
      destName: String(x.DestinationName || '').trim(),
      startDate: String(x.StartDate || ''),
      staAbs,
      stdAbs,
      etaAbs,
      etdAbs,
      delayArrMin,
      delayDepMin,
      platform: String(x.Platform ?? '').trim(),
      isSource,
      isDest,
      arrived: String(x.ArrFlag) === '1',
      departed: String(x.DepFlag) === '1',
      cancelled: Number(x.Cancel) === 1 || (Number(x.ArrCancelFlag) === 1 && Number(x.DepCancelFlag) === 1),
      arrCancelled: Number(x.ArrCancelFlag) === 1,
      depCancelled: Number(x.DepCancelFlag) === 1,
      diverted: Number(x.Diverted) === 1,
      coachPosition: isDest ? arrCoach || depCoach : depCoach || arrCoach,
    });
  }
  entries.sort(
    (a, b) =>
      (a.etaAbs ?? a.etdAbs ?? 0) - (b.etaAbs ?? b.etdAbs ?? 0) || a.trainNo.localeCompare(b.trainNo),
  );
  return {
    ok: true,
    stationCode: String(raw.Station || '').toUpperCase(),
    stationName: String(raw.StationName || ''),
    hours: Number(raw.NextHr) || hours,
    total: entries.length,
    entries,
  };
}
