#!/usr/bin/env node
/**
 * Builds the compact TrainRadar dataset from open Indian Railways data.
 *
 * Sources (downloaded to .cache/ on first run):
 *   - https://github.com/prasenjit-27/Indian-Railway-Data  (MIT) — trains.json, stations.json
 *   - Derived from DataMeet / Indian Railways open timetable data
 *
 * Output: public/data/radar.json
 *
 * The pipeline cleans noisy source timetables:
 *   - drops stops without timings (keeps timed stops only)
 *   - clamps non-monotonic timestamps (bad journey-day data)
 *   - computes distance along the route from station coordinates
 *   - normalises every stop to minutes relative to origin departure
 */
import { createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache');
const OUT_DIR = join(ROOT, 'public', 'data');
const OUT_FILE = join(OUT_DIR, 'radar.json');

const SOURCES = {
  trains: {
    url: 'https://raw.githubusercontent.com/prasenjit-27/Indian-Railway-Data/main/trains.json',
    file: join(CACHE, 'trains-raw.json'),
  },
  stations: {
    url: 'https://raw.githubusercontent.com/prasenjit-27/Indian-Railway-Data/main/stations.json',
    file: join(CACHE, 'stations-raw.json'),
  },
};

const WEEKDAY_KEYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

// Order matters: index is stored in each train as `c`.
// Keep in sync with src/lib/categories.ts
const CATEGORIES = ['premium', 'superfast', 'express', 'passenger'];

function categoryOf(train) {
  const type = String(train.type ?? '').trim();
  const name = String(train.trainName ?? '').toUpperCase();
  if (['Raj', 'Shtb', 'Drnt', 'JShtb', 'GR'].includes(type)) return 0;
  if (/RAJDHANI|SHATABDI|DURONTO|GARIB RATH|JAN SHATABDI|TEJAS|VANDE BHARAT/.test(name)) return 0;
  if (['SF', 'SKr'].includes(type)) return 1;
  if (/SUPERFAST|SAMPARK KRANTI/.test(name)) return 1;
  if (['Exp', 'Mail', 'Express'].includes(type)) return 2;
  return 3;
}

function parseTime(value) {
  if (!value || value === 'None') return null;
  const [h, m, s = 0] = String(value).split(':').map(Number);
  if (![h, m, s].every(Number.isFinite)) return null;
  return h * 3600 + m * 60 + s;
}

const R = 6371.0088;
function haversineKm(aLat, aLon, bLat, bLon) {
  const toRad = Math.PI / 180;
  const dLat = (bLat - aLat) * toRad;
  const dLon = (bLon - aLon) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

async function ensureDownloaded({ url, file }) {
  if (existsSync(file) && statSync(file).size > 1000) return;
  mkdirSync(dirname(file), { recursive: true });
  console.log(`↓ downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  await pipeline(res.body, createWriteStream(file));
}

function round(value, digits) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  await Promise.all(Object.values(SOURCES).map(ensureDownloaded));

  console.log('· parsing source data…');
  const rawTrains = JSON.parse(await (await import('node:fs/promises')).readFile(SOURCES.trains.file, 'utf8'));
  const rawStations = JSON.parse(await (await import('node:fs/promises')).readFile(SOURCES.stations.file, 'utf8'));

  // ---- stations (all with plausible coordinates, for search + geometry) ----
  const stations = [];
  const stationIndex = new Map();
  const stationCoords = [];
  for (const s of rawStations) {
    const lat = Number(s?.coordinates?.latitude);
    const lon = Number(s?.coordinates?.longitude);
    if (!s?.code || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (stationIndex.has(s.code)) continue;
    // Drop phantom placeholder stations (0,0) and anything outside the subcontinent.
    if ((lat === 0 && lon === 0) || lat < 6 || lat > 38 || lon < 67 || lon > 98) continue;
    stationIndex.set(s.code, stations.length);
    stationCoords.push({ lat, lon });
    stations.push([
      String(s.code).trim(),
      String(s.name ?? s.code).trim(),
      round(lat, 5),
      round(lon, 5),
      String(s.state ?? '').trim(),
      String(s.zone ?? '').trim(),
    ]);
  }
  console.log(`  stations: ${stations.length}`);

  // ---- trains ----
  const trains = [];
  const skipped = {
    notFiveDigit: 0, tooFewTimedStops: 0, badDuration: 0, noDistance: 0,
    badSpeed: 0, noDays: 0, duplicate: 0, zigzag: 0,
  };
  const seen = new Set();

  for (const tr of rawTrains) {
    const number = String(tr?.trainNumber ?? '').trim();
    if (!/^\d{5}$/.test(number)) { skipped.notFiveDigit++; continue; }
    if (seen.has(number)) { skipped.duplicate++; continue; }

    const route = Array.isArray(tr.completeOrderedRoute) ? tr.completeOrderedRoute : [];
    // Keep only stops that have a usable timestamp and a known station.
    let timed = [];
    for (const stop of route) {
      const code = String(stop?.stationCode ?? '').trim();
      const idx = stationIndex.get(code);
      if (idx === undefined) continue;
      const arrTod = parseTime(stop.arrivalTime);
      const depTod = parseTime(stop.departureTime);
      if (arrTod === null && depTod === null) continue;
      timed.push({ idx, arrTod, depTod });
    }

    // Remove spurious detours caused by reused station codes: an interior stop
    // whose detour penalty (prev→stop→next minus prev→next) is implausibly large.
    for (let pass = 0; pass < 6 && timed.length > 3; pass++) {
      const drop = new Set();
      for (let i = 1; i < timed.length - 1; i++) {
        const a = stationCoords[timed[i - 1].idx];
        const b = stationCoords[timed[i].idx];
        const c = stationCoords[timed[i + 1].idx];
        const penalty =
          haversineKm(a.lat, a.lon, b.lat, b.lon) +
          haversineKm(b.lat, b.lon, c.lat, c.lon) -
          haversineKm(a.lat, a.lon, c.lat, c.lon);
        if (penalty > 120) drop.add(i);
      }
      if (drop.size === 0) break;
      timed = timed.filter((_, i) => !drop.has(i));
    }
    if (timed.length < 2) { skipped.tooFewTimedStops++; continue; }

    // Build a monotonic timeline by unwrapping time-of-day sequentially.
    // (Source journeyDay values are unreliable; this also handles midnight crossings.)
    const origin = timed[0];
    const originDepTod = origin.depTod !== null ? origin.depTod : origin.arrTod;
    let prevAbs = originDepTod;
    const offsets = [[0, 0]];
    for (let i = 1; i < timed.length; i++) {
      const s = timed[i];
      const anchor = s.depTod !== null ? s.depTod : s.arrTod;
      const prevTod = ((prevAbs % 86400) + 86400) % 86400;
      let depAbs = prevAbs + (((anchor - prevTod) % 86400) + 86400) % 86400;
      let arrAbs;
      if (s.arrTod !== null && s.depTod !== null) {
        // If departure is earlier on the clock than arrival, the halt spans midnight.
        const halt = (((s.depTod - s.arrTod) % 86400) + 86400) % 86400;
        arrAbs = depAbs - halt;
      } else {
        arrAbs = depAbs;
      }
      if (arrAbs < prevAbs) arrAbs = prevAbs;
      if (depAbs < arrAbs) depAbs = arrAbs;
      prevAbs = depAbs;
      offsets.push([
        Math.round((arrAbs - originDepTod) / 60),
        Math.round((depAbs - originDepTod) / 60),
      ]);
    }

    // Guard against offsets going negative or out of order after rounding.
    let monotonic = true;
    for (let i = 1; i < offsets.length; i++) {
      if (offsets[i][0] < offsets[i - 1][1] || offsets[i][1] < offsets[i][0]) { monotonic = false; break; }
    }
    const durationMin = offsets[offsets.length - 1][1];
    if (!monotonic || durationMin <= 0 || durationMin > 6 * 24 * 60) { skipped.badDuration++; continue; }

    // Distances along the station chain.
    let totalKm = 0;
    for (let i = 1; i < offsets.length; i++) {
      const a = stationCoords[timed[i - 1].idx];
      const b = stationCoords[timed[i].idx];
      totalKm += haversineKm(a.lat, a.lon, b.lat, b.lon);
    }
    if (totalKm < 1) { skipped.noDistance++; continue; }

    // Reject routes that zigzag wildly (usually merged/duplicated source routes).
    const originPt = stationCoords[timed[0].idx];
    const destPt = stationCoords[timed[timed.length - 1].idx];
    const straightKm = haversineKm(originPt.lat, originPt.lon, destPt.lat, destPt.lon);
    if (totalKm > 300 && totalKm > straightKm * 3.5) { skipped.zigzag++; continue; }

    const avgSpeed = totalKm / (durationMin / 60);
    if (avgSpeed > 140 || avgSpeed < 2.5) { skipped.badSpeed++; continue; }

    // Running days bitmask (bit 0 = Sunday … bit 6 = Saturday, matching Date#getDay()).
    let days = 0;
    WEEKDAY_KEYS.forEach((key, i) => { if (tr.runningDays?.[key]) days |= 1 << i; });
    if (days === 0) { skipped.noDays++; continue; }

    const type = String(tr.type ?? '').trim();
    const name = String(tr.trainName ?? `${number} Express`).replace(/\s+/g, ' ').trim();
    const cat = categoryOf(tr);

    // Flat stops array: [stationIdx, arrOffsetMin, depOffsetMin, ...]
    const stops = new Array(offsets.length * 3);
    for (let i = 0; i < offsets.length; i++) {
      stops[i * 3] = timed[i].idx;
      stops[i * 3 + 1] = offsets[i][0];
      stops[i * 3 + 2] = offsets[i][1];
    }

    seen.add(number);
    trains.push({
      n: number,
      m: name,
      t: type,
      c: cat,
      s: timed[0].idx,
      d: timed[timed.length - 1].idx,
      o: Math.round(originDepTod / 60),
      r: days,
      k: Math.round(totalKm),
      u: durationMin,
      p: stops,
    });
  }

  trains.sort((a, b) => a.n.localeCompare(b.n));

  // Category counts for sanity output.
  const catCounts = CATEGORIES.map((_, i) => trains.filter((t) => t.c === i).length);

  const payload = {
    meta: {
      generatedAt: new Date().toISOString(),
      timezone: 'Asia/Kolkata',
      trainCount: trains.length,
      stationCount: stations.length,
      categoryCounts: catCounts,
      attribution:
        'Timetable data: Indian Railway Data (MIT) / DataMeet open Indian Railways datasets. Map: © OpenStreetMap contributors.',
    },
    categories: CATEGORIES,
    stations,
    trains,
  };

  writeFileSync(OUT_FILE, JSON.stringify(payload));
  const size = statSync(OUT_FILE).size;
  console.log(`✓ wrote ${OUT_FILE} (${(size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  trains: ${trains.length}`, 'categories:', CATEGORIES.map((c, i) => `${c}=${catCounts[i]}`).join(' '));
  console.log('  skipped:', JSON.stringify(skipped));
  console.log(`  avg stops/train: ${(trains.reduce((s, t) => s + t.p.length / 3, 0) / trains.length).toFixed(1)}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
