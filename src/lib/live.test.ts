import { describe, expect, it } from 'vitest';
import { RadarEngine } from './engine';
import { IST_OFFSET_MS } from './format';
import { haversineKm } from './geo';
import type { DeviceLocationFix } from './types';
import { deriveTracker, feedIsReady, radarToNtesStationCode } from './live';
import type { LiveFeed, LiveFeedTrain, RadarData, RawTrain, StationTuple } from './types';

function istMs(y: number, month: number, d: number, h: number, mi: number): number {
  return Date.UTC(y, month - 1, d, h, mi) - IST_OFFSET_MS;
}

const stations: StationTuple[] = [
  ['AAA', 'Alpha Junction', 28.6, 77.2, 'Delhi', 'NR'],
  ['BBB', 'Beta City', 26.9, 75.8, 'Rajasthan', 'NWR'],
  ['CCC', 'Gamma Central', 19.07, 72.87, 'Maharashtra', 'WR'],
  ['DDD', 'Delta Terminus', 22.3, 70.8, 'Gujarat', 'WR'],
  ['CSTM', 'Mumbai CST', 18.94, 72.83, 'Maharashtra', 'CR'],
];

// Daily train departing 16:40, halt at BBB 17:40–17:50, halt at CCC 19:40–19:50, arrives DDD 21:40.
const daily: RawTrain = {
  n: '90001', m: 'Alpha Delta Superfast', t: 'SF', c: 1, s: 0, d: 3, o: 16 * 60 + 40,
  r: 0b1111111, k: 1500, u: 300,
  p: [0, 0, 0, 1, 60, 70, 2, 180, 190, 3, 300, 300],
};

// Another daily train that uses a renamed station code (NTES CSMT, dataset CSTM).
const renamed: RawTrain = {
  n: '90002', m: 'Renamed Code Express', t: 'Exp', c: 2, s: 4, d: 3, o: 10 * 60,
  r: 0b1111111, k: 400, u: 120,
  p: [4, 0, 0, 3, 120, 120],
};

const data: RadarData = {
  meta: { generatedAt: '', timezone: 'Asia/Kolkata', trainCount: 2, stationCount: 5, categoryCounts: [0, 1, 1, 0], attribution: '' },
  categories: ['premium', 'superfast', 'express', 'passenger'],
  stations,
  trains: [daily, renamed],
};

const engine = new RadarEngine(data);

// IST day index for 2026-12-17 and its 00:00 IST instant.
const DAY0 = Math.floor((istMs(2026, 12, 17, 0, 0) + IST_OFFSET_MS) / 86_400_000);
const at = (day: number, h: number, m: number) => istMs(2026, 12, 17 + day, h, m);

function feed(trains: LiveFeedTrain[], extra: Partial<LiveFeed> = {}): LiveFeed {
  return {
    ok: true,
    source: 'Indian Railways NTES (CRIS)',
    serverTime: at(0, 18, 0),
    stale: false,
    syncing: false,
    sweep: {
      startedAt: at(0, 17, 59),
      completedAt: at(0, 17, 59),
      durationMs: 1000,
      count: 1,
      total: 2,
      found: 2,
      active: trains.length,
      errors: 0,
      ageMs: 1000,
    },
    trains,
    ...extra,
  };
}

const originDepAbs = DAY0 * 1440 + (16 * 60 + 40);

function rec(over: Partial<LiveFeedTrain> = {}): LiveFeedTrain {
  return {
    trainNo: '90001',
    startDay: DAY0,
    startDate: '17-Dec-2026',
    event: 'DR',
    code: 'BBB',
    stationName: 'BETA CITY',
    eventAbsMin: originDepAbs + 70, // scheduled 17:50 departure, on time
    delayMin: 0,
    excp: '',
    syncedAt: at(0, 18, 0),
    ...over,
  };
}

describe('RadarEngine.liveSnapshot', () => {
  it('is active only for trains present in the NTES feed', () => {
    // Timetable would have 90001 running at 17:10, but the feed says it is not running.
    const snap = engine.liveSnapshot(feed([]), at(0, 17, 10));
    expect(snap.mode).toBe('live');
    expect(snap.total).toBe(0);
    expect(snap.byId.has('90001')).toBe(false);
  });

  it('interpolates along the timetable leg from a delayed departure anchor', () => {
    // Departed BBB 30 min late at 18:20; at 19:15 half of the 110-min BBB→CCC leg is done.
    const feedRec = rec({ event: 'DR', eventAbsMin: originDepAbs + 70 + 30, delayMin: 30 });
    const snap = engine.liveSnapshot(feed([feedRec]), at(0, 19, 15));
    const live = snap.byId.get('90001')!;
    expect(live).toBeDefined();
    expect(live.phase).toBe('moving');
    expect(live.segIndex).toBe(1);
    expect(live.nextIdx).toBe(2);
    expect(live.lat).toBeCloseTo((stations[1][2] + stations[2][2]) / 2, 5);
    expect(live.lon).toBeCloseTo((stations[1][3] + stations[2][3]) / 2, 5);
    // Next stop is CCC, scheduled 110 min after BBB departure.
    expect(live.etaMin).toBeCloseTo(55, 5);
    expect(live.nextArrAbsMin).toBeCloseTo(originDepAbs + 70 + 30 + 110, 5);
    expect(live.haltDepAbsMin).toBeNull();
    expect(live.live).toMatchObject({
      event: 'DR',
      delayMin: 30,
      eventCode: 'BBB',
      eventRadarCode: 'BBB',
      startDay: DAY0,
      startDate: '17-Dec-2026',
    });
    expect(live.live!.reportAgeMin).toBeCloseTo(55, 5);
    expect(snap.counts[1]).toBe(1);
  });

  it('holds an arrived train at the station for the scheduled halt, then departs', () => {
    // Arrived BBB at 17:40 (on time). At 17:45 it is 5 min into a 10-min halt.
    const arrival = rec({ event: 'AR', eventAbsMin: originDepAbs + 60, delayMin: 0 });
    const during = engine.liveSnapshot(feed([arrival]), at(0, 17, 45)).byId.get('90001')!;
    expect(during.phase).toBe('halted');
    expect(during.segIndex).toBe(1);
    expect(during.speedKmh).toBe(0);
    expect(during.lat).toBe(stations[1][2]);
    expect(during.nextIdx).toBe(2);
    expect(during.haltDepAbsMin).toBeCloseTo(originDepAbs + 70, 5);
    expect(during.etaMin).toBeCloseTo(5 + 110, 5);

    // At 18:05 it is 15 min into the 110-min leg to CCC.
    const after = engine.liveSnapshot(feed([arrival]), at(0, 18, 5)).byId.get('90001')!;
    expect(after.phase).toBe('moving');
    expect(after.segIndex).toBe(1);
    expect(after.etaMin).toBeCloseTo(110 - 15, 5);
  });

  it('uses NTES arrival delay to project the expected next arrival after a halt', () => {
    // Arrived BBB 20 min late at 18:00; halt is 10 min; CCC arrival expected 20:10.
    const arrival = rec({ event: 'AR', eventAbsMin: originDepAbs + 60 + 20, delayMin: 20 });
    const snap = engine.liveSnapshot(feed([arrival]), at(0, 18, 5));
    const live = snap.byId.get('90001')!;
    expect(live.phase).toBe('halted');
    expect(live.haltDepAbsMin).toBeCloseTo(originDepAbs + 60 + 20 + 10, 5);
    expect(live.nextArrAbsMin).toBeCloseTo(originDepAbs + 60 + 20 + 10 + 110, 5);
    expect(live.etaMin).toBeCloseTo(5 + 110, 5);
  });

  it('omits trains that have reported arrival at their destination', () => {
    const finished = rec({ event: 'AR', code: 'DDD', stationName: 'DELTA TERMINUS', eventAbsMin: originDepAbs + 300 });
    const snap = engine.liveSnapshot(feed([finished]), at(0, 21, 45));
    expect(snap.byId.has('90001')).toBe(false);
  });

  it('resolves renamed NTES station codes on the radar fallback route', () => {
    // 90002 runs CSTM → DDD 10:00–12:00; NTES reports the renamed code CSMT at 10:00.
    const renamedRec = rec({
      trainNo: '90002',
      startDate: '17-Dec-2026',
      event: 'DR',
      code: 'CSMT',
      stationName: 'C SHIVAJI MAH T',
      eventAbsMin: DAY0 * 1440 + 10 * 60,
      delayMin: 0,
    });
    const at11 = engine.liveSnapshot(feed([renamedRec]), at(0, 11, 0)).byId.get('90002')!;
    expect(at11.live?.eventRadarCode).toBe('CSTM');
    expect(at11.route?.source).toBe('radar');
    expect(at11.segIndex).toBe(0);
    expect(at11.phase).toBe('moving');
    expect(at11.lat).toBeCloseTo((stations[4][2] + stations[3][2]) / 2, 4);
  });

  it('drops trains whose reported event is not on their route (never guesses a route)', () => {
    // Unknown code / name / time must NOT be snapped onto some arbitrary stop.
    const bogus = rec({ code: 'ZZZ', stationName: 'Gamma Central', eventAbsMin: originDepAbs + 180 });
    expect(engine.liveSnapshot(feed([bogus]), at(0, 19, 0)).byId.has('90001')).toBe(false);
  });

  it('uses the official NTES schedule route when provided (including renamed codes and minor WTT points)', () => {
    // NTES schedule uses CSMT (renamed from CSTM) plus a minor passing point MID between CSTM and DDD.
    const schedules = {
      '90002': {
        n: 'RENAMED CODE EXPRESS (NTES)',
        s: 'CSMT',
        sn: 'C SHIVAJI MAH T',
        d: 'DDD',
        dn: 'DELTA TERMINUS',
        o: 10 * 60,
        t: 400,
        f: at(0, 10, 0),
        st: [
          ['CSMT', 'C SHIVAJI MAH T', 0, 0, 0],
          ['MID', 'MID POINT', 30, 30, 100, 0],
          ['DDD', 'DELTA TERMINUS', 120, 120, 400, 1],
        ] as [string, string, number, number, number | null, number][],
      },
    };
    // Event at the minor WTT point MID at 10:30 on time.
    const midRec = rec({
      trainNo: '90002',
      startDate: '17-Dec-2026',
      event: 'DR',
      code: 'MID',
      stationName: 'MID POINT',
      eventAbsMin: DAY0 * 1440 + 10 * 60 + 30,
      delayMin: 0,
    });
    const snap = engine.liveSnapshot(feed([midRec]), at(0, 11, 15), schedules);
    const live = snap.byId.get('90002')!;
    expect(live.route?.source).toBe('ntes');
    expect(live.route?.name).toBe('RENAMED CODE EXPRESS (NTES)');
    expect(live.route?.srcCode).toBe('CSMT');
    // MID (index 1) is a passing point; the next halt is DDD (index 2), 90 min after MID.
    expect(live.nextIdx).toBe(2);
    expect(live.segIndex).toBe(1);
    expect(live.etaMin).toBeCloseTo(45, 5);
    expect(live.haltDepAbsMin).toBeNull();
    // Midway along the CSTM→DDD straight line? MID has no coordinates, so interpolation runs
    // along the mapped polyline CSTM→DDD by distance fraction: 100/400 + 45/90 * 300/400 = 0.625.
    // Distances are haversine along the mapped stops; MID sits 25% of the time along CSMT→DDD,
    // then the train is halfway through the 90-min MID→DDD leg: 0.25 + 0.5 * 0.75 = 0.625.
    const straight = haversineKm(stations[4][2], stations[4][3], stations[3][2], stations[3][3]);
    expect(live.totalKm).toBeCloseTo(straight, 3);
    expect(live.coveredKm).toBeCloseTo(straight * 0.625, 3);
    expect(live.lat).toBeCloseTo(stations[4][2] + (stations[3][2] - stations[4][2]) * 0.625, 3);
    expect(live.lon).toBeCloseTo(stations[4][3] + (stations[3][3] - stations[4][3]) * 0.625, 3);
  });

  it('clamps overdue reports at the next stop instead of overshooting', () => {
    // Departed BBB at 17:50 on time, but NTES has not reported CCC arrival by 21:00 (expected 19:40).
    const staleLeg = rec({ event: 'DR', code: 'BBB', eventAbsMin: originDepAbs + 70, delayMin: 0 });
    const live = engine.liveSnapshot(feed([staleLeg]), at(0, 21, 0)).byId.get('90001')!;
    expect(live.phase).toBe('moving');
    expect(live.lat).toBe(stations[2][2]);
    expect(live.lon).toBe(stations[2][3]);
    expect(live.speedKmh).toBe(0);
    expect(live.etaMin).toBe(0);
  });

  it('floors interpolation at the reported station when the report time is in the future', () => {
    const future = rec({ event: 'DR', code: 'BBB', eventAbsMin: originDepAbs + 70, delayMin: 0 });
    const live = engine.liveSnapshot(feed([future]), at(0, 17, 45)).byId.get('90001')!;
    expect(live.lat).toBe(stations[1][2]);
    expect(live.lon).toBe(stations[1][3]);
    expect(live.speedKmh).toBe(0);
  });

  it('handles overnight runs with negative dayOffset', () => {
    // Next day 00:30, still on yesterday's run from BBB toward CCC.
    const overnight = rec({ event: 'DR', code: 'BBB', eventAbsMin: originDepAbs + 70 });
    const live = engine.liveSnapshot(feed([overnight]), at(1, 0, 30)).byId.get('90001')!;
    expect(live.dayOffset).toBe(-1);
    expect(live.phase).toBe('moving');
    expect(live.nextIdx).toBe(2);
  });

  it('re-computes position as the clock advances without a new feed object', () => {
    const f = feed([rec({ event: 'DR', code: 'BBB', eventAbsMin: originDepAbs + 70 })]);
    const a = engine.liveSnapshot(f, at(0, 18, 0)).byId.get('90001')!;
    const b = engine.liveSnapshot(f, at(0, 18, 55)).byId.get('90001')!;
    expect(b.coveredKm).toBeGreaterThan(a.coveredKm);
    expect(b.etaMin).toBeLessThan(a.etaMin);
    expect(b.etaMin).toBeCloseTo(45, 5);
  });

  it('keeps timetable snapshot separate with mode=timetable', () => {
    expect(engine.snapshot(at(0, 17, 10)).mode).toBe('timetable');
    const t = engine.snapshot(at(0, 17, 10)).byId.get('90001')!;
    expect(t.live).toBeUndefined();
    expect(t.nextArrAbsMin).toBeCloseTo(originDepAbs + 60, 5);
  });
});

describe('deriveTracker', () => {
  it('detects syncing, live, stale and estimate modes', () => {
    const syncing = feed([], { syncing: true, sweep: { ...feed([]).sweep!, completedAt: null, count: 0 } });
    expect(feedIsReady(syncing)).toBe(false);
    expect(deriveTracker({ simTime: null, feed: syncing, receivedAt: null, error: null }).mode).toBe('syncing');

    const liveFeed = feed([rec()]);
    expect(feedIsReady(liveFeed)).toBe(true);
    const live = deriveTracker({ simTime: null, feed: liveFeed, receivedAt: 123, error: null });
    expect(live).toMatchObject({ mode: 'live', live: true, stale: false, lastSyncAt: liveFeed.sweep!.completedAt });

    const stale = deriveTracker({ simTime: null, feed: liveFeed, receivedAt: 123, error: 'timeout' });
    expect(stale).toMatchObject({ mode: 'live', live: true, stale: true, error: 'timeout' });

    const estimate = deriveTracker({ simTime: null, feed: null, receivedAt: null, error: 'offline' });
    expect(estimate).toMatchObject({ mode: 'estimate', live: false, error: 'offline' });

    const sim = deriveTracker({ simTime: 456, feed: liveFeed, receivedAt: 123, error: null });
    expect(sim).toMatchObject({ mode: 'sim', live: false, sim: true });
  });
});

describe('RadarEngine.withDeviceGps', () => {
  const schedules = {
    '90002': {
      n: 'RENAMED CODE EXPRESS (NTES)',
      s: 'CSMT',
      sn: 'C SHIVAJI MAH T',
      d: 'DDD',
      dn: 'DELTA TERMINUS',
      o: 10 * 60,
      t: 400,
      f: at(0, 10, 0),
      st: [
        ['CSMT', 'C SHIVAJI MAH T', 0, 0, 0, 1],
        ['MID', 'MID POINT', 30, 30, 100, 0],
        ['DDD', 'DELTA TERMINUS', 120, 120, 400, 1],
      ] as [string, string, number, number, number | null, number][],
    },
  };

  function liveSnapshotWithSchedule() {
    const record = rec({
      trainNo: '90002',
      startDate: '17-Dec-2026',
      event: 'DR',
      code: 'MID',
      stationName: 'MID POINT',
      eventAbsMin: DAY0 * 1440 + 10 * 60 + 30,
      delayMin: 0,
    });
    return engine.liveSnapshot(feed([record]), at(0, 11, 15), schedules);
  }

  function fixAt(lat: number, lon: number, extra: Partial<DeviceLocationFix> = {}): DeviceLocationFix {
    return { lat, lon, accuracyM: 12, heading: null, speedMps: null, timestamp: at(0, 11, 15), ...extra };
  }

  it('places the train at the device fix and snaps progress to the route', () => {
    const snap = liveSnapshotWithSchedule();
    const before = snap.byId.get('90002')!;
    expect(before.live?.gps).toBeUndefined();
    // Device is at the midpoint of the CSTM→DDD straight line (~50% covered).
    const midLat = (stations[4][2] + stations[3][2]) / 2;
    const midLon = (stations[4][3] + stations[3][3]) / 2;
    const out = engine.withDeviceGps(snap, '90002', fixAt(midLat, midLon, { accuracyM: 18, speedMps: 20, heading: 45 }), at(0, 11, 15));
    const live = out.byId.get('90002')!;
    expect(live.lat).toBe(midLat);
    expect(live.lon).toBe(midLon);
    expect(live.bearing).toBe(45);
    expect(live.speedKmh).toBeCloseTo(72, 5);
    expect(live.live?.gps).toMatchObject({ accuracyM: 18, snapped: true });
    expect(live.live?.gps?.offRouteKm).toBeLessThan(0.1);
    expect(live.progress).toBeCloseTo(0.5, 2);
    expect(live.segIndex).toBe(1); // MID passed
    expect(live.nextIdx).toBe(2); // DDD next halt
    expect(live.coveredKm).toBeCloseTo(live.totalKm * 0.5, 0);
    // Original snapshot is untouched.
    expect(snap.byId.get('90002')!.live?.gps).toBeUndefined();
    expect(out.byId).not.toBe(snap.byId);
  });

  it('records distance from the route when the fix is off-route', () => {
    const snap = liveSnapshotWithSchedule();
    const off = engine.withDeviceGps(snap, '90002', fixAt(stations[4][2], stations[4][3] + 1), at(0, 11, 15));
    const gps = off.byId.get('90002')!.live?.gps;
    expect(gps).toBeDefined();
    expect(gps!.offRouteKm).toBeGreaterThan(50);
    expect(off.byId.get('90002')!.lat).toBe(stations[4][2]);
  });

  it('is a no-op for non-live snapshots or trains without a live route', () => {
    const timetable = engine.snapshot(at(0, 11, 0));
    expect(engine.withDeviceGps(timetable, '90002', fixAt(20, 71), at(0, 11, 0))).toBe(timetable);
    const snap = liveSnapshotWithSchedule();
    expect(engine.withDeviceGps(snap, 'nope', fixAt(20, 71), at(0, 11, 15))).toBe(snap);
  });
});

describe('radarToNtesStationCode', () => {
  it('maps offline dataset codes to current NTES/IRCTC codes', () => {
    expect(radarToNtesStationCode('CSTM')).toBe('CSMT');
    expect(radarToNtesStationCode('bct')).toBe('MMCT');
    expect(radarToNtesStationCode('NDLS')).toBe('NDLS');
    expect(radarToNtesStationCode('')).toBe('');
  });
});
