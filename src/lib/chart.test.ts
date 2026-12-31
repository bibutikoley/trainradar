import { describe, expect, it } from 'vitest';
import {
  applyCoachOrderToCoaches,
  berthType,
  buildBerthJourney,
  buildCoachDiagram,
  groupChairRows,
  groupSleeperByBay,
  parseCoachOrder,
  shiftIsoDate,
  sortByBerthNumber,
  sortColumnTopToBottom,
} from './chart';
import type { ChartBerth, ChartCoach } from './types';

function berth(berthNo: number, berthCode: string, cabinCoupeNo: string | null = null): ChartBerth {
  return {
    berthNo,
    berthCode,
    enable: true,
    damaged: false,
    cabinCoupeNo,
    status: 'vacant',
    vacantWindows: [],
    segments: [],
  };
}

describe('coach order alignment', () => {
  function coach(coachName: string, positionFromEngine: number | null = null): ChartCoach {
    return { coachName, classCode: 'SL', positionFromEngine, vacantBerths: 0 };
  }

  it('parses NTES coach order strings', () => {
    expect(parseCoachOrder('ENG-SLRD-GEN-GEN-S7-PC-LPR')).toEqual([
      'ENG',
      'SLRD',
      'GEN',
      'GEN',
      'S7',
      'PC',
      'LPR',
    ]);
    expect(parseCoachOrder('')).toEqual([]);
  });

  it('fills missing positions and sorts coaches from engine to rear', () => {
    const order = 'ENG-SLRD-GEN-GEN-S7-S6-S5-S4-S3-S2-S1-PC-B4-B3-B2-B1-M2-M1-A2-A1-GEN-GEN-LPR';
    const result = applyCoachOrderToCoaches(
      [coach('B1'), coach('A1'), coach('S7'), coach('GEN'), coach('S1'), coach('GEN')],
      order,
    );
    expect(result.map((c) => [c.coachName, c.positionFromEngine])).toEqual([
      ['GEN', 3],
      ['GEN', 4],
      ['S7', 5],
      ['S1', 11],
      ['B1', 16],
      ['A1', 20],
    ]);
  });

  it('sorts by existing IRCTC positions and preserves unmatched coaches', () => {
    const positioned = applyCoachOrderToCoaches(
      [coach('B2', 3), coach('A1', 16), coach('B1', 2)],
      '',
    );
    expect(positioned.map((c) => c.coachName)).toEqual(['B1', 'B2', 'A1']);

    const withExtra = applyCoachOrderToCoaches(
      [coach('B1'), coach('EXTRA'), coach('A1')],
      'ENG-B1-A1',
    );
    expect(withExtra.map((c) => [c.coachName, c.positionFromEngine])).toEqual([
      ['B1', 2],
      ['A1', 3],
      ['EXTRA', null],
    ]);
  });
});

describe('chart date helpers', () => {
  it('shifts ISO dates across month/year boundaries', () => {
    expect(shiftIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftIsoDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftIsoDate('bad', 1)).toBe('bad');
  });
});

describe('berth journey timeline', () => {
  const order = ['MMCT', 'ST', 'ADI', 'KOTA', 'JP', 'NDLS'];

  function chartBerth(overrides: Partial<ChartBerth> = {}): ChartBerth {
    return {
      berthNo: 12,
      berthCode: 'L',
      enable: true,
      damaged: false,
      cabinCoupeNo: '2',
      status: 'partial',
      vacantWindows: [],
      segments: [],
      ...overrides,
    };
  }

  it('returns a full-journey vacant segment when there are no bookings', () => {
    expect(buildBerthJourney(chartBerth(), 'MMCT', 'NDLS', order)).toEqual([
      { kind: 'vacant', from: 'MMCT', to: 'NDLS', quota: '' },
    ]);
  });

  it('orders multiple bookings and fills implicit vacant gaps between them', () => {
    const berth = chartBerth({
      segments: [
        { occupancy: true, from: 'ADI', to: 'KOTA', quota: 'GN' },
        { occupancy: true, from: 'JP', to: 'NDLS', quota: 'TQ' },
        { occupancy: true, from: 'MMCT', to: 'ST', quota: 'GN' },
      ],
    });
    expect(buildBerthJourney(berth, 'MMCT', 'NDLS', order)).toEqual([
      { kind: 'booked', from: 'MMCT', to: 'ST', quota: 'GN' },
      { kind: 'vacant', from: 'ST', to: 'ADI', quota: '' },
      { kind: 'booked', from: 'ADI', to: 'KOTA', quota: 'GN' },
      { kind: 'vacant', from: 'KOTA', to: 'JP', quota: '' },
      { kind: 'booked', from: 'JP', to: 'NDLS', quota: 'TQ' },
    ]);
  });

  it('keeps explicit vacant and blocked segments in order and merges adjacent vacancy', () => {
    const berth = chartBerth({
      segments: [
        { occupancy: true, from: 'MMCT', to: 'ST', quota: 'GN' },
        { occupancy: false, from: 'ST', to: 'ADI', quota: 'GN' },
        { occupancy: false, from: 'ADI', to: 'KOTA', quota: 'GNRS' },
        { occupancy: true, from: 'KOTA', to: 'NDLS', quota: 'GN' },
      ],
    });
    expect(buildBerthJourney(berth, 'MMCT', 'NDLS', order)).toEqual([
      { kind: 'booked', from: 'MMCT', to: 'ST', quota: 'GN' },
      { kind: 'vacant', from: 'ST', to: 'ADI', quota: 'GN' },
      { kind: 'blocked', from: 'ADI', to: 'KOTA', quota: 'GNRS' },
      { kind: 'booked', from: 'KOTA', to: 'NDLS', quota: 'GN' },
    ]);
  });

  it('falls back to IRCTC segment order without a route order, and hides disabled berths', () => {
    const berth = chartBerth({
      segments: [
        { occupancy: true, from: 'JP', to: 'NDLS', quota: 'GN' },
        { occupancy: true, from: 'MMCT', to: 'ST', quota: 'GN' },
      ],
    });
    expect(buildBerthJourney(berth, 'MMCT', 'NDLS', [])).toEqual([
      { kind: 'booked', from: 'JP', to: 'NDLS', quota: 'GN' },
      { kind: 'booked', from: 'MMCT', to: 'ST', quota: 'GN' },
    ]);
    expect(buildBerthJourney(chartBerth({ enable: false }), 'MMCT', 'NDLS', order)).toEqual([]);
    expect(buildBerthJourney(chartBerth({ damaged: true }), 'MMCT', 'NDLS', order)).toEqual([]);
  });
});

describe('chart diagram helpers', () => {
  it('resolves berth type labels for single and legacy codes', () => {
    expect(berthType('L')).toBe('Lower berth');
    expect(berthType('SU')).toBe('Side upper');
    expect(berthType('??')).toBe('??');
  });

  it('sorts berths numerically and columns top-to-bottom by tier', () => {
    const sorted = sortByBerthNumber([berth(10, 'U'), berth(2, 'U'), berth(3, 'L')]);
    expect(sorted.map((b) => b.berthNo)).toEqual([2, 3, 10]);
    const column = sortColumnTopToBottom([berth(1, 'L'), berth(2, 'M'), berth(3, 'U')]);
    expect(column.map((b) => b.berthCode)).toEqual(['U', 'M', 'L']);
  });

  it('groups sleeper berths by cabinCoupeNo when all berths have one', () => {
    const groups = groupSleeperByBay([
      berth(1, 'L', '2'),
      berth(2, 'U', '2'),
      berth(3, 'L', '1'),
      berth(4, 'R', '1'),
    ]);
    expect(groups.map((g) => g.key)).toEqual(['1', '2']);
    expect(groups[0].berths.map((b) => b.berthNo)).toEqual([3, 4]);
  });

  it('falls back to closing a bay after side berths when cabin numbers are missing', () => {
    const groups = groupSleeperByBay([
      berth(1, 'L'),
      berth(2, 'M'),
      berth(3, 'U'),
      berth(4, 'R'),
      berth(5, 'L'),
      berth(6, 'U'),
      berth(7, 'R'),
    ]);
    expect(groups.map((g) => g.berths.map((b) => b.berthNo))).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7],
    ]);
  });

  it('groups chair cars by cabin row numbers when they look like rows', () => {
    const rows = [
      berth(1, 'W', '1'),
      berth(2, 'S', '1'),
      berth(3, 'W', '2'),
      berth(4, 'S', '2'),
    ];
    const groups = groupChairRows(rows);
    expect(groups.map((g) => g.key)).toEqual(['1', '2']);
    expect(groups[0].berths).toHaveLength(2);
  });

  it('builds a two-column sleeper bay with upper berths on top and side berths separate', () => {
    const diagram = buildCoachDiagram(
      [
        berth(1, 'L', '1'),
        berth(2, 'M', '1'),
        berth(3, 'U', '1'),
        berth(4, 'L', '1'),
        berth(5, 'M', '1'),
        berth(6, 'U', '1'),
        berth(7, 'R', '1'),
      ],
      'SL',
    );
    expect(diagram.mode).toBe('sleeper');
    expect(diagram.groupWord).toBe('Bay');
    expect(diagram.groups).toHaveLength(1);
    expect(diagram.groups[0].mainColumns).toHaveLength(2);
    expect(diagram.groups[0].mainColumns[0].map((b) => b.berthCode)).toEqual(['U', 'M', 'L']);
    expect(diagram.groups[0].sideColumn.map((b) => b.berthNo)).toEqual([7]);
  });

  it('builds chair rows for chair classes and names first-AC groups cabins', () => {
    const chair = buildCoachDiagram(
      [berth(1, 'W'), berth(2, 'S'), berth(3, 'W'), berth(4, 'S')],
      'CC',
    );
    expect(chair.mode).toBe('chair');
    expect(chair.groupWord).toBe('Row');
    expect(chair.groups).toHaveLength(1);
    expect(chair.groups[0].leftSeats.map((b) => b.berthNo)).toEqual([1, 2]);
    expect(chair.groups[0].rightSeats.map((b) => b.berthNo)).toEqual([3, 4]);

    const firstAc = buildCoachDiagram([berth(1, 'L'), berth(2, 'U')], '1A');
    expect(firstAc.mode).toBe('sleeper');
    expect(firstAc.groupWord).toBe('Cabin');
  });
});
