import { describe, expect, it } from 'vitest';
import {
  applyCoachOrderToCoaches,
  berthType,
  buildCoachDiagram,
  groupChairRows,
  groupSleeperByBay,
  parseCoachOrder,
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
