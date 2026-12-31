import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TimetableRefreshService,
  ntesTrainCategory,
  normalizeNtesSchedule,
  parseNtesRunningDays,
} from './timetable-refresh.mjs';

function sampleSchedule(overrides = {}) {
  return {
    TrainNumber: '22544',
    TrainName: 'LKU BDTS SUP EXP',
    TrainType: 'SUF',
    DaysOfRun: 'Mon',
    stations: [
      { StationCode: 'LKU', STA: '', STD: '07:45', Day: 1, Distance: '0' },
      { StationCode: 'ST', STA: '12:00', STD: '12:05', Day: 1, Distance: '100' },
      { StationCode: 'BDTS', STA: '08:30', STD: '', Day: 2, Distance: '1623' },
    ],
    ...overrides,
  };
}

describe('NTES schedule normalization', () => {
  it('parses running days into the weekday bitmask', () => {
    expect(parseNtesRunningDays('Mon')).toBe(2);
    expect(parseNtesRunningDays('Daily')).toBe(127);
    expect(parseNtesRunningDays('Mon,Wed,Fri')).toBe(42);
    expect(parseNtesRunningDays('')).toBe(0);
  });

  it('maps NTES train types to app categories', () => {
    expect(ntesTrainCategory('SUF', 'LKU BDTS SUP EXP')).toBe(1);
    expect(ntesTrainCategory('RAJ', 'MUMBAI RAJDHANI')).toBe(0);
    expect(ntesTrainCategory('VNDB', 'VANDE BHARAT EX')).toBe(0);
    expect(ntesTrainCategory('DMU', 'DLI-RE DMU')).toBe(3);
    expect(ntesTrainCategory('TOD', 'SOME SPECIAL')).toBe(2);
  });

  it('normalizes stops, offsets, running days and distance', () => {
    const extra = normalizeNtesSchedule(sampleSchedule());
    expect(extra).toEqual({
      n: '22544',
      m: 'LKU BDTS SUP EXP',
      t: 'SF',
      c: 1,
      o: 465,
      r: 2,
      k: 1623,
      u: 1485,
      p: [
        ['LKU', 0, 0],
        ['ST', 255, 260],
        ['BDTS', 1485, 1485],
      ],
    });
  });

  it('handles a halt crossing midnight and rejects invalid schedules', () => {
    const extra = normalizeNtesSchedule(
      sampleSchedule({
        stations: [
          { StationCode: 'AAA', STA: '', STD: '23:50', Day: 1, Distance: '0' },
          { StationCode: 'BBB', STA: '23:55', STD: '00:05', Day: 1, Distance: '10' },
          { StationCode: 'CCC', STA: '01:00', STD: '', Day: 2, Distance: '50' },
        ],
      }),
    );
    expect(extra?.p).toEqual([
      ['AAA', 0, 0],
      ['BBB', 5, 15],
      ['CCC', 70, 70],
    ]);
    expect(normalizeNtesSchedule({ TrainNumber: '22544', stations: [] })).toBeNull();
    expect(normalizeNtesSchedule(sampleSchedule({ DaysOfRun: '' }))).toBeNull();
  });
});

describe('TimetableRefreshService', () => {
  function tempPaths() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trainradar-refresh-'));
    const radarDataPath = path.join(dir, 'radar.json');
    fs.writeFileSync(radarDataPath, JSON.stringify({ trains: [{ n: '10001' }] }));
    return { dir, radarDataPath, cachePath: path.join(dir, 'extra.json') };
  }

  it('discovers missing trains, fetches schedules, writes cache, and invokes onUpdate', async () => {
    const { dir, radarDataPath, cachePath } = tempPaths();
    const calls = [];
    const updates = [];
    const service = new TimetableRefreshService({
      radarDataPath,
      cachePath,
      seedPath: null,
      prefixes: ['225'],
      includeLocal: false,
      enabled: false,
      timeoutMs: 1000,
      fetchTrainSearch: async (prefix) => {
        expect(prefix).toBe('225');
        return {
          Trains: [
            { TrainNumber: '22544', TrainName: 'LKU BDTS SUP EXP', Type: 'SUF' },
            { TrainNumber: '74001', TrainName: 'DLI-RE DMU', Type: 'DMU' },
          ],
        };
      },
      fetchTrainSchedule: async (number) => {
        calls.push(number);
        if (number === '22544') return sampleSchedule();
        return sampleSchedule({
          TrainNumber: '74001',
          TrainName: 'DLI-RE DMU',
          TrainType: 'DMU',
          DaysOfRun: 'Daily',
        });
      },
      onUpdate: (numbers) => updates.push(numbers),
      log: () => {},
    });

    await service.refreshNow();
    expect(calls).toEqual(['22544']);
    const data = service.getData();
    expect(data.trains).toHaveLength(1);
    expect(data.trains[0]).toMatchObject({ n: '22544', c: 1, r: 2, t: 'SF' });
    expect(updates).toEqual([['22544']]);
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    expect(cached.trains).toHaveLength(1);
    expect(cached.trains[0].n).toBe('22544');

    // Second refresh preserves/updates from cache; includeLocal can opt into locals.
    const localService = new TimetableRefreshService({
      radarDataPath,
      cachePath: path.join(dir, 'extra-local.json'),
      prefixes: ['225'],
      includeLocal: true,
      enabled: false,
      fetchTrainSearch: async () => ({
        Trains: [
          { TrainNumber: '22544', TrainName: 'LKU BDTS SUP EXP', Type: 'SUF' },
          { TrainNumber: '74001', TrainName: 'DLI-RE DMU', Type: 'DMU' },
        ],
      }),
      fetchTrainSchedule: async (number) => {
        if (number === '22544') return sampleSchedule();
        return sampleSchedule({
          TrainNumber: '74001',
          TrainName: 'DLI-RE DMU',
          TrainType: 'DMU',
          DaysOfRun: 'Daily',
        });
      },
      log: () => {},
    });
    await localService.refreshNow();
    expect(localService.getData().trains.map((t) => [t.n, t.c])).toEqual([
      ['22544', 1],
      ['74001', 3],
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('prunes stale supplemental trains and keeps previous state if all schedule fetches fail', async () => {
    const { dir, radarDataPath, cachePath } = tempPaths();
    const seedPath = path.join(dir, 'seed.json');
    fs.writeFileSync(
      seedPath,
      JSON.stringify({
        source: 'seed',
        trains: [
          {
            n: '22599',
            m: 'STALE TRAIN',
            t: 'SF',
            c: 1,
            o: 0,
            r: 1,
            k: 10,
            u: 60,
            p: [
              ['LKU', 0, 0],
              ['BDTS', 60, 60],
            ],
          },
        ],
      }),
    );
    const service = new TimetableRefreshService({
      radarDataPath,
      cachePath,
      seedPath,
      prefixes: ['225'],
      enabled: false,
      fetchTrainSearch: async () => ({
        Trains: [{ TrainNumber: '22544', TrainName: 'LKU BDTS SUP EXP', Type: 'SUF' }],
      }),
      fetchTrainSchedule: async () => sampleSchedule(),
      log: () => {},
    });
    service.start();
    expect(service.getData().trains.map((t) => t.n)).toEqual(['22599']);
    await service.refreshNow();
    expect(service.getData().trains.map((t) => t.n)).toEqual(['22544']);

    const failing = new TimetableRefreshService({
      radarDataPath,
      cachePath: path.join(dir, 'extra-fail.json'),
      prefixes: ['225'],
      enabled: false,
      fetchTrainSearch: async () => ({
        Trains: [{ TrainNumber: '22544', TrainName: 'LKU BDTS SUP EXP', Type: 'SUF' }],
      }),
      fetchTrainSchedule: async () => {
        throw new Error('network down');
      },
      log: () => {},
    });
    await expect(failing.refreshNow()).rejects.toThrow(/all 1 supplemental schedule requests failed/);
    expect(failing.getData().trains).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
