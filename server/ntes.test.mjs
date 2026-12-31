import { describe, expect, it } from 'vitest';
import {
  dayIndexFromDateString,
  formatNtesDate,
  istAbsMin,
  istDayIndex,
  normalizeFullRun,
  normalizeSchedule,
  normalizeStationBoard,
  parseDelayMinutes,
  parseNtesDateTime,
  parseTrainInstanceResponse,
  parseTrainPosition,
  selectActiveInstance,
} from './ntes.mjs';

// 2026-12-17 14:00 IST
const NOW = Date.UTC(2026, 11, 17, 8, 30, 0);
const TODAY = istDayIndex(NOW);

describe('NTES date/time parsing', () => {
  it('round-trips IST day indexes and DD-Mon-YYYY strings', () => {
    expect(TODAY).toBe(dayIndexFromDateString('17-Dec-2026'));
    expect(formatNtesDate(TODAY)).toBe('17-Dec-2026');
    expect(istAbsMin(NOW)).toBe(TODAY * 1440 + 14 * 60);
    expect(dayIndexFromDateString('nonsense')).toBeNull();
  });

  it('rejects impossible calendar dates instead of rolling them over', () => {
    expect(dayIndexFromDateString('31-Feb-2026')).toBeNull();
    expect(dayIndexFromDateString('29-Feb-2026')).toBeNull();
    expect(dayIndexFromDateString('29-Feb-2024')).toBe(dayIndexFromDateString('01-Mar-2024') - 1);
    expect(dayIndexFromDateString('32-Jan-2026')).toBeNull();
    expect(dayIndexFromDateString('01-Foo-2026')).toBeNull();
  });

  it('parses year-less NTES date-times using the closest year', () => {
    expect(parseNtesDateTime('12:30 17-Dec', TODAY)).toBe(TODAY * 1440 + 12 * 60 + 30);
    expect(parseNtesDateTime('23:55 16-Dec', TODAY)).toBe((TODAY - 1) * 1440 + 23 * 60 + 55);
    expect(parseNtesDateTime('Source', TODAY)).toBeNull();
    // New Year rollover: reference is 31-Dec-2026, event on 01-Jan should be 2027.
    const dec31 = dayIndexFromDateString('31-Dec-2026');
    expect(parseNtesDateTime('00:30 01-Jan', dec31)).toBe((dec31 + 1) * 1440 + 30);
  });

  it('parses delay strings', () => {
    expect(parseDelayMinutes('00:11')).toBe(11);
    expect(parseDelayMinutes('02:54')).toBe(174);
    expect(parseDelayMinutes('RT')).toBe(0);
    expect(parseDelayMinutes('On Time')).toBe(0);
    expect(parseDelayMinutes('')).toBeNull();
  });
});

describe('NTES train position parsing', () => {
  it('parses departed/arrived reports with and without delays', () => {
    expect(parseTrainPosition('Departed from WARDHA JN(WR) at 12:10 17-Dec (Delay: 00:11)', TODAY)).toEqual({
      event: 'DR',
      code: 'WR',
      stationName: 'WARDHA JN',
      eventAbsMin: TODAY * 1440 + 12 * 60 + 10,
      delayMin: 11,
    });
    expect(parseTrainPosition('Arrived at JHAJHA(JAJ) at 11:54 17-Dec (On Time)', TODAY)).toEqual({
      event: 'AR',
      code: 'JAJ',
      stationName: 'JHAJHA',
      eventAbsMin: TODAY * 1440 + 11 * 60 + 54,
      delayMin: 0,
    });
    const noName = parseTrainPosition('Departed from (GMC) at 12:20 17-Dec', TODAY);
    expect(noName).toMatchObject({ event: 'DR', code: 'GMC', stationName: '', delayMin: null });
    expect(parseTrainPosition('Yet to start from its source', TODAY)).toBeNull();
    expect(parseTrainPosition('', TODAY)).toBeNull();
  });
});

describe('selectActiveInstance', () => {
  const mk = (startDate, trainStatus, trainPosition) => ({
    startDate,
    trainStatus,
    trainPosition,
    excpMsg: '',
  });

  it('prefers the freshest status-1 instance and drops stale running reports', () => {
    const list = [
      mk('18-Dec-2026', 0, 'Yet to start from its source'),
      mk('17-Dec-2026', 1, 'Departed from WARDHA JN(WR) at 13:10 17-Dec (Delay: 00:11)'),
      mk('16-Dec-2026', 2, 'Arrived at HOWRAH JN(HWH) at 11:45 17-Dec (Delay: 00:35)'),
      // Lingering stale "running" instance from two days ago.
      mk('15-Dec-2026', 1, 'Departed from NAVADE ROAD(NVRD) at 21:07 15-Dec'),
    ];
    const rec = selectActiveInstance(list, { nowMs: NOW, trainNo: '11040' });
    expect(rec).toMatchObject({
      trainNo: '11040',
      startDay: TODAY,
      startDate: '17-Dec-2026',
      event: 'DR',
      code: 'WR',
      stationName: 'WARDHA JN',
      delayMin: 11,
    });
    expect(rec.eventAbsMin).toBe(TODAY * 1440 + 13 * 60 + 10);
  });

  it('returns null when no instance is currently running', () => {
    const list = [
      mk('17-Dec-2026', 0, 'Yet to start from its source'),
      mk('16-Dec-2026', 2, 'Arrived at KOLHAPUR(KOP) at 11:25 17-Dec (On Time)'),
    ];
    expect(selectActiveInstance(list, { nowMs: NOW, trainNo: '11040' })).toBeNull();
    expect(selectActiveInstance(null, { nowMs: NOW, trainNo: '11040' })).toBeNull();
  });

  it('treats transient NTES alert payloads as upstream errors but per-train alerts as empty', () => {
    expect(parseTrainInstanceResponse({ vInstanceList: [{ trainStatus: 1 }] })).toEqual([{ trainStatus: 1 }]);
    expect(parseTrainInstanceResponse({ AlertMsg: 'Invalid Train Number' })).toBeNull();
    expect(parseTrainInstanceResponse({ AlertMsg: 'Unable to get details for Train 03284 !!!' })).toBeNull();
    expect(parseTrainInstanceResponse({ AlertMsg: 'No Record Found' })).toBeNull();
    expect(parseTrainInstanceResponse({})).toBeNull();
    expect(() => parseTrainInstanceResponse({ AlertMsg: 'Temporarily unavailable, try later' })).toThrow(/NTES:/);
    expect(() => parseTrainInstanceResponse({ AlertMsg: 'Server busy' })).toThrow(/NTES:/);
    expect(() => parseTrainInstanceResponse({ AlertMsg: 'Session expired, please login again' })).toThrow(/NTES:/);
  });
});

describe('normalizeStationBoard', () => {
  it('computes expected times from schedule + delay and keeps platform/coach data', () => {
    const raw = {
      Station: 'NDLS',
      StationName: 'NEW DELHI',
      NextHr: '2',
      AlertMsg: '',
      TrainsAtStation: [
        {
          TrainNumber: '20847',
          TrainName: 'DURG MCTM SF',
          TrainType: 'SUF',
          TrainTypeDesc: 'SUPERFAST',
          Source: 'DURG',
          SourceName: 'DURG',
          Destination: 'MCTM',
          DestinationName: 'MARTYR CAPTAIN TUSHAR MAHAJAN',
          StartDate: '16-Dec-2026',
          STA: '07:30 17-Dec',
          STD: '07:45 17-Dec',
          ETA: '11:43',
          ETD: '11:48',
          DelayArr: '04:13',
          DelayDep: '04:03',
          Platform: '4',
          ArrFlag: '1',
          DepFlag: '0',
          ArrCancelFlag: 0,
          DepCancelFlag: 0,
          Cancel: 0,
          Diverted: 0,
          departureCoachPosition: 'ENG-B1-B2',
          arrivalCoachPosition: 'ENG-B2-B1',
        },
        {
          TrainNumber: '12393',
          TrainName: 'SAMPARK KRANTI',
          TrainType: 'SUF',
          TrainTypeDesc: 'SUPERFAST',
          Source: 'SDAH',
          SourceName: 'KOLKATA SEALDAH',
          Destination: 'NDLS',
          DestinationName: 'NEW DELHI',
          StartDate: '16-Dec-2026',
          STA: '08:05 17-Dec',
          STD: 'DSTN',
          ETA: '12:33',
          ETD: 'DSTN',
          DelayArr: '04:28',
          DelayDep: 'RT',
          Platform: '12',
          ArrFlag: '0',
          DepFlag: '0',
          Cancel: 0,
          Diverted: 0,
        },
      ],
    };
    const out = normalizeStationBoard(raw, { hours: 2, nowMs: NOW });
    expect(out.ok).toBe(true);
    expect(out.stationCode).toBe('NDLS');
    expect(out.entries).toHaveLength(2);
    const first = out.entries[0];
    expect(first.trainNo).toBe('20847');
    expect(first.staAbs).toBe(TODAY * 1440 + 7 * 60 + 30);
    expect(first.etaAbs).toBe(TODAY * 1440 + 7 * 60 + 30 + 4 * 60 + 13);
    expect(first.etdAbs).toBe(TODAY * 1440 + 7 * 60 + 45 + 4 * 60 + 3);
    expect(first.delayArrMin).toBe(253);
    expect(first.delayDepMin).toBe(243);
    expect(first.platform).toBe('4');
    expect(first.arrived).toBe(true);
    expect(first.departed).toBe(false);
    expect(first.coachPosition).toBe('ENG-B1-B2');
    const second = out.entries[1];
    expect(second.trainNo).toBe('12393');
    expect(second.isDest).toBe(true);
    expect(second.etdAbs).toBeNull();
    expect(second.etaAbs).toBe(TODAY * 1440 + 8 * 60 + 5 + 4 * 60 + 28);
  });

  it('surfaces NTES alerts such as invalid station codes', () => {
    const out = normalizeStationBoard(
      { AlertMsg: 'Invalid Station Code  CSTM !', Station: '', TrainsAtStation: [] },
      { hours: 4, nowMs: NOW },
    );
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/Invalid Station Code/);
  });

  it('treats a source train (STA=SRC) as arriving at its expected departure time', () => {
    const raw = {
      Station: 'NDLS',
      StationName: 'NEW DELHI',
      NextHr: '2',
      AlertMsg: '',
      TrainsAtStation: [
        {
          TrainNumber: '12420',
          TrainName: 'MAGADH EXPRESS',
          STA: 'SRC',
          STD: '12:55 17-Dec',
          ETA: 'SRC',
          ETD: '13:55',
          DelayArr: 'RT',
          DelayDep: '01:00',
          Platform: '12',
          ArrFlag: '0',
          DepFlag: '0',
          Cancel: 0,
          Diverted: 0,
        },
      ],
    };
    const out = normalizeStationBoard(raw, { hours: 2, nowMs: NOW });
    const e = out.entries[0];
    expect(e.isSource).toBe(true);
    expect(e.staAbs).toBeNull();
    expect(e.etaAbs).toBe(TODAY * 1440 + 13 * 60 + 55);
    expect(e.etdAbs).toBe(TODAY * 1440 + 13 * 60 + 55);
  });
});

describe('normalizeFullRun', () => {
  it('normalizes stop times, delays, platforms and coach order', () => {
    const raw = {
      TN: '12716',
      TNM: 'SACHKHAND EXP',
      STD: '17-Dec-2026',
      SRC: 'ASR',
      SRCN: 'AMRITSAR',
      DSTN: 'NED',
      DSTNN: 'NANDED',
      TRUNST: 1,
      LDEL: '97',
      LSTN: 'ANDI',
      LSTNN: 'ADARSH NAGAR DELHI',
      NPSTN: 'NDLS',
      NPSTNN: 'NEW DELHI',
      NSTN: 'DAZ',
      NSTNN: 'DELHI AZADPUR',
      LEVNT: 'DR',
      LUPDT: '13:36 17-Dec',
      LUPDFULL: 'Departed from Adarsh Nagar Delhi at 17-Dec-2026 13:35. Next stoppage station is New Delhi.',
      TTLDIST: 2072,
      STNS: [
        {
          SC: 'ASR',
          SN: 'AMRITSAR',
          STA: 'Source',
          STD: '05:30 17-Dec',
          ETA: 'Source',
          ETD: '05:30 17-Dec',
          DARR: '',
          DDEP: 'On Time',
          PF: '5',
          DIST: 0,
          ISA: false,
          ISD: true,
          ETA_UA_FLAG: 0,
          ETD_UA_FLAG: 0,
          departureCoachPosition: 'ENG-LPR-GEN-H1-A1-B1',
        },
        {
          SC: 'NDLS',
          SN: 'NEW DELHI',
          STA: '12:45 17-Dec',
          STD: '13:00 17-Dec',
          ETA: '14:22 17-Dec',
          ETD: '14:28 17-Dec',
          DARR: '01:37',
          DDEP: '01:28',
          PF: '9',
          DIST: 448,
          ISA: false,
          ISD: false,
          ETA_UA_FLAG: 0,
          ETD_UA_FLAG: 0,
          departureCoachPosition: 'ENG-LPR-GEN-H1-A1-B1',
        },
      ],
    };
    const out = normalizeFullRun(raw, NOW);
    expect(out.ok).toBe(true);
    expect(out.run).toMatchObject({
      trainNo: '12716',
      trainName: 'SACHKHAND EXP',
      startDay: TODAY,
      delayMin: 97,
      lastStationCode: 'ANDI',
      nextStoppageCode: 'NDLS',
      lastUpdateAbsMin: TODAY * 1440 + 13 * 60 + 36,
      coachPosition: 'ENG-LPR-GEN-H1-A1-B1',
    });
    expect(out.run.stops).toHaveLength(2);
    expect(out.run.stops[0]).toMatchObject({ code: 'ASR', staAbs: null, stdAbs: TODAY * 1440 + 5 * 60 + 30, platform: '5' });
    expect(out.run.stops[1]).toMatchObject({
      code: 'NDLS',
      etaAbs: TODAY * 1440 + 14 * 60 + 22,
      delayArrMin: 97,
      delayDepMin: 88,
      platform: '9',
    });
  });

  it('returns an error result when NTES has no run data', () => {
    const out = normalizeFullRun({ SchType: 'WTT', AlertMsg: '' }, NOW);
    expect(out.ok).toBe(false);
    expect(out.error).toBeTruthy();
  });

  it('keeps empty/unknown stop distances and schedule totals null', () => {
    const raw = {
      TN: '90001',
      TNM: 'TEST EXP',
      STD: '17-Dec-2026',
      TTLDIST: '',
      STNS: [
        { SC: 'AAA', SN: 'ALPHA', STA: 'Source', STD: '10:00 17-Dec', DIST: '', WTTSTNS: [{ SC: 'MID', SN: 'MID', STA: '10:20', STD: '10:20', DIST: '' }] },
        { SC: 'BBB', SN: 'BETA', STA: '11:00 17-Dec', STD: '11:10 17-Dec', DIST: '   ' },
        { SC: 'CCC', SN: 'GAMMA', STA: '12:00 17-Dec', STD: 'Destination', DIST: 200 },
      ],
    };
    const schedule = normalizeSchedule(raw, NOW);
    expect(schedule.ok).toBe(true);
    expect(schedule.schedule.totalDistKm).toBeNull();
    expect(schedule.schedule.stops.map((s) => s[4])).toEqual([null, null, null, 200]);
  });

  it('keeps missing/empty LDEL and TTLDIST unknown instead of coercing to zero', () => {
    const base = () => ({
      TN: '12716',
      TNM: 'SACHKHAND EXP',
      STD: '17-Dec-2026',
      STNS: [{ SC: 'ASR', SN: 'AMRITSAR', STA: 'Source', STD: '05:30 17-Dec' }],
    });
    const missingCases = [
      {},
      { LDEL: '', TTLDIST: '' },
      { LDEL: '   ', TTLDIST: '  ' },
      { LDEL: null, TTLDIST: null },
      { LDEL: 'not-a-number', TTLDIST: 'not-a-number' },
      { LDEL: Number.NaN, TTLDIST: Number.POSITIVE_INFINITY },
    ];
    for (const extra of missingCases) {
      const out = normalizeFullRun({ ...base(), ...extra }, NOW);
      expect(out.ok).toBe(true);
      expect(out.run.delayMin).toBeNull();
      expect(out.run.totalDistKm).toBeNull();
    }

    const zeroStrings = normalizeFullRun({ ...base(), LDEL: '0', TTLDIST: '0' }, NOW);
    expect(zeroStrings.run.delayMin).toBe(0);
    expect(zeroStrings.run.totalDistKm).toBe(0);

    const zeroNumbers = normalizeFullRun({ ...base(), LDEL: 0, TTLDIST: 2072 }, NOW);
    expect(zeroNumbers.run.delayMin).toBe(0);
    expect(zeroNumbers.run.totalDistKm).toBe(2072);

    const paddedStrings = normalizeFullRun({ ...base(), LDEL: ' 97 ', TTLDIST: ' 2072 ' }, NOW);
    expect(paddedStrings.run.delayMin).toBe(97);
    expect(paddedStrings.run.totalDistKm).toBe(2072);
  });
});


describe('normalizeSchedule', () => {
  it('flattens major STNS halts and nested WTTSTNS points into origin-relative offsets', () => {
    const raw = {
      TN: '90001',
      TNM: 'TEST EXP',
      STD: '17-Dec-2026',
      SRC: 'AAA',
      SRCN: 'ALPHA',
      DSTN: 'CCC',
      DSTNN: 'GAMMA',
      TTLDIST: 200,
      STNS: [
        {
          SC: 'AAA', SN: 'ALPHA', STA: 'Source', STD: '10:00 17-Dec', DIST: 0,
          WTTSTNS: [{ SC: 'MID', SN: 'MID POINT', STA: '10:20', STD: '10:20', DIST: 50 }],
        },
        {
          SC: 'BBB', SN: 'BETA', STA: '11:00 17-Dec', STD: '11:10 17-Dec', DIST: 100,
          WTTSTNS: [{ SC: 'MIN', SN: 'MINOR', STA: '11:25', STD: '11:30', DIST: 130 }],
        },
        { SC: 'CCC', SN: 'GAMMA', STA: '12:00 17-Dec', STD: 'Destination', DIST: 200 },
      ],
    };
    const out = normalizeSchedule(raw, NOW);
    expect(out.ok).toBe(true);
    const s = out.schedule;
    expect(s).toMatchObject({
      trainNo: '90001',
      trainName: 'TEST EXP',
      srcCode: 'AAA',
      dstCode: 'CCC',
      originTodMin: 10 * 60,
      durationMin: 120,
      totalDistKm: 200,
    });
    expect(s.stops).toEqual([
      ['AAA', 'ALPHA', 0, 0, 0, 1],
      ['MID', 'MID POINT', 20, 20, 50, 0],
      ['BBB', 'BETA', 60, 70, 100, 1],
      ['MIN', 'MINOR', 85, 90, 130, 0],
      ['CCC', 'GAMMA', 120, 120, 200, 1],
    ]);
  });

  it('handles minor WTT points crossing IST midnight', () => {
    const raw = {
      TN: '90002', TNM: 'OVERNIGHT', STD: '17-Dec-2026',
      SRC: 'AAA', SRCN: 'ALPHA', DSTN: 'BBB', DSTNN: 'BETA',
      STNS: [
        {
          SC: 'AAA', SN: 'ALPHA', STA: 'Source', STD: '23:30 17-Dec', DIST: 0,
          WTTSTNS: [{ SC: 'MID', SN: 'MID', STA: '00:10', STD: '00:10', DIST: 30 }],
        },
        { SC: 'BBB', SN: 'BETA', STA: '01:00 18-Dec', STD: 'Destination', DIST: 100 },
      ],
    };
    const out = normalizeSchedule(raw, NOW);
    expect(out.ok).toBe(true);
    expect(out.schedule.originTodMin).toBe(23 * 60 + 30);
    expect(out.schedule.stops.map((r) => [r[0], r[2], r[5]])).toEqual([
      ['AAA', 0, 1],
      ['MID', 40, 0],
      ['BBB', 90, 1],
    ]);
  });

  it('rejects responses without a usable schedule', () => {
    expect(normalizeSchedule({ SchType: 'WTT', AlertMsg: '' }, NOW).ok).toBe(false);
    expect(normalizeSchedule(null, NOW).ok).toBe(false);
  });
});
