import { describe, expect, it } from 'vitest';
import { RadarEngine, routeCoordinates, travelledCoordinates } from './engine';
import { IST_OFFSET_MS, istPartsFromMs, maskHasDay, weekdayOfDayIndex } from './format';
import { haversineKm } from './geo';
import { searchAll } from './search';
import type { RadarData, RawTrain, StationTuple } from './types';

/** Real UTC ms for an IST wall-clock instant. */
function istMs(y: number, month: number, d: number, h: number, mi: number, s = 0): number {
  return Date.UTC(y, month - 1, d, h, mi, s) - IST_OFFSET_MS;
}

const stations: StationTuple[] = [
  ['AAA', 'Alpha Junction', 28.6, 77.2, 'Delhi', 'NR'],
  ['BBB', 'Beta City', 26.9, 75.8, 'Rajasthan', 'NWR'],
  ['CCC', 'Gamma Central', 19.07, 72.87, 'Maharashtra', 'WR'],
];

// Daily train departing 16:40, halt at BBB 17:40–17:50, arrives CCC 19:40.
const daily: RawTrain = {
  n: '90001', m: 'Alpha Gamma Superfast', t: 'SF', c: 1, s: 0, d: 2, o: 16 * 60 + 40,
  r: 0b1111111, k: 1000, u: 180,
  p: [0, 0, 0, 1, 60, 70, 2, 180, 180],
};

// Sunday-only overnight train: departs 23:50, reaches BBB 00:20 (+1), CCC 01:20.
const sundayOvernight: RawTrain = {
  n: '90002', m: 'Sunday Overnight Express', t: 'Exp', c: 2, s: 0, d: 2, o: 23 * 60 + 50,
  r: 1 << 0, k: 500, u: 90,
  p: [0, 0, 0, 1, 30, 35, 2, 90, 90],
};

const data: RadarData = {
  meta: { generatedAt: '', timezone: 'Asia/Kolkata', trainCount: 2, stationCount: 3, categoryCounts: [0, 1, 1, 0], attribution: '' },
  categories: ['premium', 'superfast', 'express', 'passenger'],
  stations,
  trains: [daily, sundayOvernight],
};

const engine = new RadarEngine(data);

// 2026-12-17 is a Thursday (weekday 4). 2026-12-20 is a Sunday (weekday 0).
const THU = { y: 2026, m: 12, d: 17 };

describe('IST calendar helpers', () => {
  it('computes IST weekday and day index regardless of UTC timezone', () => {
    const parts = istPartsFromMs(istMs(THU.y, THU.m, THU.d, 0, 5));
    expect(parts.weekday).toBe(4); // Thursday
    expect(weekdayOfDayIndex(parts.dayIndex)).toBe(4);
    // 2026-12-17 00:05 IST is still 2026-12-16 in UTC
    expect(new Date(istMs(2026, 12, 17, 0, 5)).getUTCDate()).toBe(16);
  });

  it('maps running-day masks', () => {
    expect(maskHasDay(0b1111111, 0)).toBe(true);
    expect(maskHasDay(1 << 0, 0)).toBe(true);
    expect(maskHasDay(1 << 0, 1)).toBe(false);
  });
});

describe('RadarEngine snapshot', () => {
  it('interpolates position, speed and bearing mid-segment', () => {
    // 17:10 IST → 30 min after 16:40 departure, halfway to BBB (arr 17:40).
    const snap = engine.snapshot(istMs(THU.y, THU.m, THU.d, 17, 10));
    const live = snap.byId.get('90001');
    expect(live).toBeDefined();
    expect(live!.phase).toBe('moving');
    expect(live!.segIndex).toBe(0);
    expect(live!.nextIdx).toBe(1);
    expect(live!.lat).toBeCloseTo((stations[0][2] + stations[1][2]) / 2, 5);
    expect(live!.lon).toBeCloseTo((stations[0][3] + stations[1][3]) / 2, 5);
    const expectedKm = haversineKm(stations[0][2], stations[0][3], stations[1][2], stations[1][3]);
    expect(live!.speedKmh).toBeCloseTo(expectedKm, 3); // covered in exactly 1 hour
    expect(live!.etaMin).toBeCloseTo(30, 5);
    expect(live!.coveredKm).toBeCloseTo(expectedKm / 2, 3);
    expect(live!.progress).toBeCloseTo(expectedKm / 2 / live!.totalKm, 4);
    expect(snap.counts[1]).toBe(1);
    expect(snap.counts[2]).toBe(0);
  });

  it('reports a halted train with zero speed', () => {
    // 17:45 IST → 5 min into the 10 min halt at BBB.
    const snap = engine.snapshot(istMs(THU.y, THU.m, THU.d, 17, 45));
    const live = snap.byId.get('90001')!;
    expect(live.phase).toBe('halted');
    expect(live.segIndex).toBe(1);
    expect(live.speedKmh).toBe(0);
    expect(live.lat).toBe(stations[1][2]);
    expect(live.lon).toBe(stations[1][3]);
    expect(live.nextIdx).toBe(2);
    expect(live.etaMin).toBeCloseTo(115, 5); // arrives CCC at 19:40 (2h after 17:45 = 115)
    expect(snap.haltedCount).toBe(1);
    expect(snap.movingCount).toBe(0);
  });

  it('is inactive before departure and after arrival', () => {
    expect(engine.snapshot(istMs(THU.y, THU.m, THU.d, 16, 39)).byId.has('90001')).toBe(false);
    expect(engine.snapshot(istMs(THU.y, THU.m, THU.d, 19, 40)).byId.has('90001')).toBe(false);
    // Just before arrival is active.
    const beforeArrival = engine.snapshot(istMs(THU.y, THU.m, THU.d, 19, 39));
    expect(beforeArrival.byId.get('90001')!.nextIdx).toBe(2);
    expect(beforeArrival.byId.get('90001')!.etaMin).toBeCloseTo(1, 5);
  });

  it('handles overnight journeys crossing IST midnight', () => {
    // Sunday 23:55 → 5 min after departure.
    const sun = engine.snapshot(istMs(2026, 12, 20, 23, 55));
    const liveSun = sun.byId.get('90002')!;
    expect(liveSun).toBeDefined();
    expect(liveSun.dayOffset).toBe(0);
    expect(liveSun.progressMin).toBeCloseTo(5, 5);
    expect(liveSun.phase).toBe('moving');

    // Monday 00:10 → 20 min after Sunday's departure; Thursday's daily train is not running.
    const mon = engine.snapshot(istMs(2026, 12, 21, 0, 10));
    const liveMon = mon.byId.get('90002')!;
    expect(liveMon).toBeDefined();
    expect(liveMon.dayOffset).toBe(-1);
    expect(liveMon.progressMin).toBeCloseTo(20, 5);
    expect(liveMon.originDepAbsMin).toBeCloseTo(
      (Math.floor((istMs(2026, 12, 21, 0, 10) + IST_OFFSET_MS) / 86400000) - 1) * 1440 + 23 * 60 + 50,
      5,
    );
    expect(mon.byId.has('90001')).toBe(false); // 90001 ends at 19:40, not running at 00:10
  });

  it('respects weekly running days', () => {
    // Friday 23:55: the Sunday-only train does not run.
    expect(engine.snapshot(istMs(2026, 12, 18, 23, 55)).byId.has('90002')).toBe(false);
    // Sunday 10:00: train is not active yet.
    expect(engine.snapshot(istMs(2026, 12, 20, 10, 0)).byId.has('90002')).toBe(false);
    // Monday 00:50 (Sunday's run): active between BBB and CCC.
    const live = engine.snapshot(istMs(2026, 12, 21, 0, 50)).byId.get('90002')!;
    expect(live.phase).toBe('moving');
    expect(live.segIndex).toBe(1);
  });

  it('builds aggregate snapshot stats', () => {
    // Monday 00:10: only the overnight train is active.
    const snap = engine.snapshot(istMs(2026, 12, 21, 0, 10));
    expect(snap.total).toBe(1);
    expect(snap.live).toHaveLength(1);
    expect(snap.counts).toEqual([0, 0, 1, 0]);
    expect(snap.movingCount).toBe(1);
    expect(snap.avgSpeedKmh).toBeGreaterThan(100);
  });
});

describe('RadarEngine next departure', () => {
  it('finds the next run later the same day', () => {
    const run = engine.nextRun(engine.byId.get('90001')!, istMs(THU.y, THU.m, THU.d, 9, 0));
    expect(run).not.toBeNull();
    expect(run!.dayOffset).toBe(0);
    expect(run!.minutesUntil).toBeCloseTo(7 * 60 + 40, 5);
  });

  it('finds the next run on a later day', () => {
    const run = engine.nextRun(engine.byId.get('90001')!, istMs(THU.y, THU.m, THU.d, 20, 0));
    expect(run!.dayOffset).toBe(1);
    expect(run!.minutesUntil).toBeCloseTo(20 * 60 + 40, 5);
  });

  it('skips to the next running weekday', () => {
    // Thursday 12:00 → next Sunday 23:50 (3 days 11h 50m later).
    const run = engine.nextRun(engine.byId.get('90002')!, istMs(THU.y, THU.m, THU.d, 12, 0));
    expect(run!.dayOffset).toBe(3);
    expect(run!.minutesUntil).toBeCloseTo(3 * 1440 + 11 * 60 + 50, 5);
  });

  it('getTrainView returns live or nextRun', () => {
    const active = engine.getTrainView('90001', istMs(THU.y, THU.m, THU.d, 17, 10))!;
    expect(active.live).not.toBeNull();
    expect(active.nextRun).toBeNull();
    const inactive = engine.getTrainView('90001', istMs(THU.y, THU.m, THU.d, 9, 0))!;
    expect(inactive.live).toBeNull();
    expect(inactive.nextRun!.dayOffset).toBe(0);
    expect(engine.getTrainView('nope', Date.now())).toBeNull();
  });
});

describe('RadarEngine station board', () => {
  it('lists trains yet to depart from their origin today', () => {
    const board = engine.stationBoard(0, istMs(THU.y, THU.m, THU.d, 16, 30));
    const entry = board.find((e) => e.train.id === '90001')!;
    expect(entry).toBeDefined();
    expect(entry.state).toBe('upcoming');
    expect(entry.live).toBe(false);
    expect(entry.etaMin).toBeCloseTo(10, 5);
  });

  it('lists en-route trains arriving at a station and excludes passed ones', () => {
    const t = istMs(THU.y, THU.m, THU.d, 16, 45); // 5 min after departure
    const atB = engine.stationBoard(1, t);
    const entryB = atB.find((e) => e.train.id === '90001')!;
    expect(entryB.state).toBe('arriving');
    expect(entryB.live).toBe(true);
    expect(entryB.etaMin).toBeCloseTo(55, 5);
    // Origin is already behind the train.
    expect(engine.stationBoard(0, t).find((e) => e.train.id === '90001')).toBeUndefined();
  });

  it('marks trains currently halted at the station', () => {
    const board = engine.stationBoard(1, istMs(THU.y, THU.m, THU.d, 17, 45));
    const entry = board.find((e) => e.train.id === '90001')!;
    expect(entry.state).toBe('at-station');
    expect(entry.etaMin).toBe(0);
    expect(board.find((e) => e.train.id === '90001')!.departureAbsMin).toBeGreaterThan(entry.arrivalAbsMin);
  });

  it('sorts the board chronologically', () => {
    const board = engine.stationBoard(0, istMs(THU.y, THU.m, THU.d, 0, 1));
    expect(board.length).toBeGreaterThan(0);
    for (let i = 1; i < board.length; i++) {
      expect(board[i].arrivalAbsMin).toBeGreaterThanOrEqual(board[i - 1].arrivalAbsMin);
    }
  });
});

describe('route geometry helpers', () => {
  it('builds full route and travelled coordinates', () => {
    const train = engine.byId.get('90001')!;
    expect(routeCoordinates(engine, train)).toEqual([
      [77.2, 28.6],
      [75.8, 26.9],
      [72.87, 19.07],
    ]);
    const live = engine.snapshot(istMs(THU.y, THU.m, THU.d, 17, 10)).byId.get('90001')!;
    const travelled = travelledCoordinates(engine, live);
    expect(travelled).toHaveLength(2);
    expect(travelled[0]).toEqual([77.2, 28.6]);
    expect(travelled[1][0]).toBeCloseTo(76.5, 5);
    expect(travelled[1][1]).toBeCloseTo(27.75, 5);
  });
});

describe('searchAll', () => {
  it('matches train numbers, names and station codes/names', () => {
    expect(searchAll(engine, '90002').trains[0].train.id).toBe('90002');
    const byName = searchAll(engine, 'overnight');
    expect(byName.trains.map((h) => h.train.id)).toEqual(['90002']);
    expect(byName.stations).toHaveLength(0);
    const byCode = searchAll(engine, 'ccc');
    expect(byCode.stations[0].station[0]).toBe('CCC');
    const byStationName = searchAll(engine, 'beta');
    expect(byStationName.stations[0].station[1]).toBe('Beta City');
  });

  it('ranks running trains ahead of idle ones when relevance is similar', () => {
    // Both names contain "er" mid-word (equal base score); the shorter name wins on a tie.
    const all = searchAll(engine, 'er');
    expect(all.trains[0].train.id).toBe('90001');
    const liveFirst = searchAll(engine, 'er', 7, 5, (id) => id === '90002');
    expect(liveFirst.trains[0].train.id).toBe('90002');
    // An exact number query still beats the live bonus.
    const number = searchAll(engine, '90001', 7, 5, (id) => id === '90002');
    expect(number.trains[0].train.id).toBe('90001');
    // Live trains with zero textual relevance are not pulled into results.
    expect(searchAll(engine, 'superfast', 7, 5, (id) => id === '90002').trains.map((h) => h.train.id)).toEqual(['90001']);
  });

  it('matches official NTES live names supplied by the live snapshot', () => {
    const liveName = (id: string) => (id === '90002' ? 'Official NTES Superfast' : undefined);
    const res = searchAll(engine, 'official', 7, 5, undefined, liveName);
    expect(res.trains.map((h) => h.train.id)).toEqual(['90002']);
    // A number query still finds the train even when it is not currently live.
    expect(searchAll(engine, '90001', 7, 5, undefined, liveName).trains[0].train.id).toBe('90001');
  });
});
