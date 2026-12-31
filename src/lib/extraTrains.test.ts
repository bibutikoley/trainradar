import { describe, expect, it } from 'vitest';
import { mergeExtraTrains } from './extraTrains';
import type { RadarData } from './types';

const base: RadarData = {
  meta: {
    generatedAt: '2026-12-17T00:00:00.000Z',
    timezone: 'Asia/Kolkata',
    trainCount: 1,
    stationCount: 4,
    categoryCounts: [0, 0, 1, 0],
    attribution: 'test',
  },
  categories: ['premium', 'superfast', 'express', 'passenger'],
  stations: [
    ['LKU', 'LAL KUA', 28.0, 79.5, '', ''],
    ['NZM', 'NIZAMUDDIN', 28.6, 77.2, '', ''],
    ['CSTM', 'MUMBAI CST', 18.9, 72.8, '', ''],
    ['BDTS', 'BANDRA', 19.0, 72.8, '', ''],
  ] as RadarData['stations'],
  trains: [
    {
      n: '10001',
      m: 'Existing Express',
      t: 'Exp',
      c: 2,
      s: 1,
      d: 2,
      o: 600,
      r: 127,
      k: 100,
      u: 120,
      p: [1, 0, 0, 2, 120, 120],
    },
  ],
};

describe('mergeExtraTrains', () => {
  it('appends new trains, maps station codes (incl. renamed codes), and updates counts', () => {
    const merged = mergeExtraTrains(base, {
      trains: [
        {
          n: '22544',
          m: 'Lal Kuan - Bandra Terminus Weekly SF Express',
          t: 'SF',
          c: 1,
          o: 465,
          r: 2,
          k: 1492,
          u: 1485,
          p: [
            ['LKU', 0, 0],
            ['CSMT', 45, 50],
            ['BDTS', 1485, 1485],
          ],
        },
      ],
    });
    expect(merged.trains.map((t) => t.n)).toEqual(['10001', '22544']);
    const added = merged.trains.find((t) => t.n === '22544');
    expect(added).toMatchObject({ s: 0, d: 3, o: 465, r: 2, c: 1, u: 1485 });
    // CSMT maps to the dataset's renamed CSTM station, so its station index is 2.
    expect(added?.p).toEqual([0, 0, 0, 2, 45, 50, 3, 1485, 1485]);
    expect(merged.meta.trainCount).toBe(2);
    expect(merged.meta.categoryCounts).toEqual([0, 1, 1, 0]);
  });

  it('ignores duplicates, invalid entries, and unknown stations', () => {
    const merged = mergeExtraTrains(base, {
      trains: [
        { n: '10001', m: 'Dup', t: 'Exp', c: 2, o: 0, r: 1, p: [['LKU', 0, 0], ['NZM', 10, 10]] },
        { n: 'abc', m: 'Bad', t: 'Exp', c: 2, o: 0, r: 1, p: [['LKU', 0, 0], ['NZM', 10, 10]] },
        { n: '99999', m: 'No stops', t: 'Exp', c: 2, o: 0, r: 1, p: [['XXX', 0, 0], ['YYY', 10, 10]] },
      ],
    });
    expect(merged).toBe(base);
  });
});
