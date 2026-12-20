import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LIVE_RECORD_MAX_AGE_MS,
  LIVE_STALE_AFTER_MS,
  LIVE_SWEEP_MAX_CONSECUTIVE_ERRORS,
  LiveService,
  isLiveRecordWithinMaxAge,
  isLiveSnapshotStale,
  parseLiveCache,
} from './live-service.mjs';

const NOW = Date.UTC(2026, 11, 17, 8, 30, 0);
const CACHE_VERSION = 2;

function cacheRecord(over = {}) {
  return {
    trainNo: '12716',
    startDay: 20800,
    startDate: '17-Dec-2026',
    event: 'DR',
    code: 'NDLS',
    stationName: 'NEW DELHI',
    eventAbsMin: 20800 * 1440 + 13 * 60,
    delayMin: 12,
    excp: '',
    syncedAt: NOW - 60_000,
    ...over,
  };
}

function feedRecord(over = {}) {
  return {
    trainNo: '12716',
    startDay: 20800,
    startDate: '17-Dec-2026',
    event: 'DR',
    code: 'NDLS',
    stationName: 'NEW DELHI',
    eventAbsMin: 20800 * 1440 + 13 * 60,
    delayMin: 12,
    excp: '',
    syncedAt: NOW - 60_000,
    ...over,
  };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'trainradar-test-'));
}

describe('parseLiveCache', () => {
  it('preserves unknown delay as null instead of coercing to on-time zero', () => {
    const trains = parseLiveCache(
      {
        version: CACHE_VERSION,
        savedAt: NOW,
        trains: [
          cacheRecord({ trainNo: '10001', delayMin: null }),
          cacheRecord({ trainNo: '10002', delayMin: undefined }),
          cacheRecord({ trainNo: '10003', delayMin: '' }),
          cacheRecord({ trainNo: '10004', delayMin: '   ' }),
          cacheRecord({ trainNo: '10005', delayMin: 'unknown' }),
        ],
      },
      { nowMs: NOW },
    );
    expect(trains).toHaveLength(5);
    for (const train of trains) expect(train.delayMin).toBeNull();
  });

  it('keeps valid numeric delays including zero', () => {
    const trains = parseLiveCache(
      {
        version: CACHE_VERSION,
        savedAt: NOW,
        trains: [
          cacheRecord({ trainNo: '10001', delayMin: 0 }),
          cacheRecord({ trainNo: '10002', delayMin: 37 }),
          cacheRecord({ trainNo: '10003', delayMin: '0' }),
          cacheRecord({ trainNo: '10004', delayMin: ' 45 ' }),
        ],
      },
      { nowMs: NOW },
    );
    expect(trains.map((t) => t.delayMin)).toEqual([0, 37, 0, 45]);
  });

  it('rejects incompatible/legacy caches and skips malformed records', () => {
    expect(parseLiveCache(null)).toBeNull();
    expect(parseLiveCache({ version: 1, trains: [] })).toBeNull();
    expect(parseLiveCache({ version: CACHE_VERSION, trains: 'nope' })).toBeNull();

    const trains = parseLiveCache(
      {
        version: CACHE_VERSION,
        savedAt: NOW,
        trains: [
          null,
          { trainNo: 'bad', startDay: 1, eventAbsMin: 1 },
          { trainNo: '10001', startDay: 'nope', eventAbsMin: 1 },
          cacheRecord({ trainNo: '10010', startDay: '' }),
          cacheRecord({ trainNo: '10011', startDay: null }),
          cacheRecord({ trainNo: '10012', startDay: false }),
          cacheRecord({ trainNo: '10013', startDay: 1.5 }),
          cacheRecord({ trainNo: '10014', eventAbsMin: '' }),
          cacheRecord({ trainNo: '10015', eventAbsMin: null }),
          cacheRecord({ trainNo: '10002', syncedAt: undefined }),
          cacheRecord({ trainNo: '10003', syncedAt: 0 }),
        ],
      },
      { nowMs: NOW },
    );
    expect(trains.map((t) => t.trainNo)).toEqual(['10002', '10003']);
    expect(trains[0].syncedAt).toBe(NOW);
    expect(trains[1].syncedAt).toBe(NOW);
  });

  it('does not treat a record with no timestamp and no savedAt as freshly synced', () => {
    const trains = parseLiveCache(
      {
        version: CACHE_VERSION,
        trains: [cacheRecord({ syncedAt: undefined })],
      },
      { nowMs: NOW },
    );
    expect(trains).toHaveLength(1);
    expect(trains[0].syncedAt).toBe(0);
    expect(isLiveSnapshotStale({ completedAt: NOW }, trains, NOW)).toBe(true);
  });
});

describe('carry-forward record age', () => {
  it('keeps recent syncedAt records and drops old or invalid ones', () => {
    expect(LIVE_RECORD_MAX_AGE_MS).toBe(10 * 60_000);
    expect(isLiveRecordWithinMaxAge(feedRecord({ syncedAt: NOW }), NOW)).toBe(true);
    expect(isLiveRecordWithinMaxAge(feedRecord({ syncedAt: NOW - LIVE_RECORD_MAX_AGE_MS }), NOW)).toBe(true);
    expect(isLiveRecordWithinMaxAge(feedRecord({ syncedAt: NOW - LIVE_RECORD_MAX_AGE_MS - 1 }), NOW)).toBe(false);
    expect(isLiveRecordWithinMaxAge(feedRecord({ syncedAt: 0 }), NOW)).toBe(false);
    expect(isLiveRecordWithinMaxAge(feedRecord({ syncedAt: undefined }), NOW)).toBe(false);
    expect(isLiveRecordWithinMaxAge(null, NOW)).toBe(false);
  });
});

describe('snapshot staleness', () => {
  it('marks the feed stale when the completed sweep is old', () => {
    expect(LIVE_STALE_AFTER_MS).toBe(4 * 60_000);
    const sweep = { completedAt: NOW - LIVE_STALE_AFTER_MS - 1 };
    expect(isLiveSnapshotStale(sweep, [feedRecord({ syncedAt: NOW })], NOW)).toBe(true);
    expect(
      isLiveSnapshotStale({ completedAt: NOW - LIVE_STALE_AFTER_MS }, [feedRecord({ syncedAt: NOW })], NOW),
    ).toBe(false);
  });

  it('marks the feed stale when any included train syncedAt is old even with a fresh sweep', () => {
    const sweep = { completedAt: NOW };
    const fresh = feedRecord({ trainNo: '10001', syncedAt: NOW - 30_000 });
    const old = feedRecord({ trainNo: '10002', syncedAt: NOW - LIVE_STALE_AFTER_MS - 1 });
    expect(isLiveSnapshotStale(sweep, [fresh], NOW)).toBe(false);
    expect(isLiveSnapshotStale(sweep, [fresh, old], NOW)).toBe(true);
    expect(isLiveSnapshotStale(sweep, [feedRecord({ syncedAt: undefined })], NOW)).toBe(true);
    expect(isLiveSnapshotStale({ completedAt: null }, [], NOW)).toBe(false);
  });

  it('LiveService.snapshot reports stale for a carried-forward old train', () => {
    const service = new LiveService();
    // snapshot() uses Date.now(); anchor both timestamps relative to it.
    const now = Date.now();
    service.state.sweep.completedAt = now;
    service.state.trains = [
      feedRecord({ trainNo: '10001', syncedAt: now - 60_000 }),
      feedRecord({ trainNo: '10002', syncedAt: now - LIVE_STALE_AFTER_MS - 1 }),
    ];
    const snap = service.snapshot();
    expect(snap.ok).toBe(true);
    expect(snap.stale).toBe(true);

    service.state.trains = [feedRecord({ trainNo: '10001', syncedAt: now - 60_000 })];
    expect(service.snapshot().stale).toBe(false);
  });

  it('LiveService.snapshot reports an aborted first sweep as an error instead of syncing forever', () => {
    const service = new LiveService();
    service.state.sweep.completedAt = null;
    service.state.sweepAborted = true;
    service.state.lastError = 'NTES sweep aborted after 24 consecutive request failures';
    const snap = service.snapshot();
    expect(snap.ok).toBe(false);
    expect(snap.error).toMatch(/unavailable/i);
    expect(snap.trains).toEqual([]);
  });

  it('LiveService.snapshot marks existing data stale immediately after an aborted sweep', () => {
    const service = new LiveService();
    const now = Date.now();
    service.state.sweep.completedAt = now;
    service.state.trains = [feedRecord({ trainNo: '10001', syncedAt: now - 60_000 })];
    expect(service.snapshot().stale).toBe(false);
    service.state.sweepAborted = true;
    service.state.lastError = 'NTES sweep aborted';
    expect(service.snapshot().stale).toBe(true);
  });

  it('snapshot fatal errors and health do not expose filesystem paths or raw errors', () => {
    const dir = tempDir();
    const service = new LiveService({ cachePath: path.join(dir, 'secret-dir/live-state.json') });
    service.state.fatalError = `No trains found in /home/secret-user/radar.json`;
    const snap = service.snapshot();
    expect(snap.ok).toBe(false);
    expect(snap.error).not.toMatch(/secret-user|radar\.json/);

    const healthText = JSON.stringify(service.health());
    expect(healthText).not.toMatch(/secret-dir|live-state\.json|scheduleCachePath|cachePath/);
    expect(service.health().ok).toBe(false);
  });
});

describe('sweep execution', () => {
  it('aborts after repeated consecutive failures keeping previous state and cache intact', async () => {
    const dir = tempDir();
    const cachePath = path.join(dir, 'live-state.json');
    const service = new LiveService({
      cachePath,
      concurrency: 8,
      fetchTrainInstance: async () => {
        throw new Error('NTES HTTP 503');
      },
    });
    service.trainNumbers = Array.from({ length: LIVE_SWEEP_MAX_CONSECUTIVE_ERRORS + 6 }, (_, i) => String(10000 + i));
    const previous = [feedRecord({ trainNo: '10000', syncedAt: Date.now() - 60_000 })];
    service.state.trains = previous;
    service.state.sweep.completedAt = Date.now() - 60_000;
    const beforeSweep = service.state.sweep;

    await expect(service.sweepOnce()).rejects.toThrow(/aborted/i);
    expect(service.state.trains).toBe(previous);
    expect(service.state.sweep).toBe(beforeSweep);
    expect(service.state.sweepAborted).toBe(true);
    expect(service.state.refreshing).toBe(false);
    expect(fs.existsSync(cachePath)).toBe(false);
  });

  it('does not apply or persist a partial fleet when stopped mid-sweep', async () => {
    const dir = tempDir();
    const cachePath = path.join(dir, 'live-state.json');
    const service = new LiveService({
      cachePath,
      concurrency: 2,
      fetchTrainInstance: async () => [],
    });
    service.trainNumbers = ['10001', '10002', '10003'];
    const previous = [feedRecord({ trainNo: '10001', syncedAt: Date.now() - 60_000 })];
    service.state.trains = previous;
    service.stop();
    await service.sweepOnce();
    expect(service.state.trains).toBe(previous);
    expect(service.state.sweep.completedAt).toBe(null);
    expect(service.state.refreshing).toBe(false);
    expect(fs.existsSync(cachePath)).toBe(false);
  });

  it('carries forward only fresh errored records and drops expired ones', async () => {
    const service = new LiveService({
      concurrency: 1,
      fetchTrainInstance: async (no) => {
        if (no === '10001') throw new Error('timeout');
        return [];
      },
    });
    service.trainNumbers = ['10001', '10002'];
    const now = Date.now();
    service.state.trains = [
      feedRecord({ trainNo: '10001', syncedAt: now - 60_000 }),
      feedRecord({ trainNo: '10002', syncedAt: now - 60_000 }),
    ];
    await service.sweepOnce();
    expect(service.state.trains.map((t) => t.trainNo)).toEqual(['10001']);
    expect(service.state.sweep.errors).toBe(1);

    service.state.trains = [feedRecord({ trainNo: '10001', syncedAt: now - LIVE_RECORD_MAX_AGE_MS - 60_000 })];
    await service.sweepOnce();
    expect(service.state.trains).toEqual([]);
  });
});

describe('getTrainRun fallback', () => {
  it('rejects malformed calendar start dates without calling upstream', async () => {
    let called = 0;
    const service = new LiveService({
      fetchTrainInstance: async () => {
        called += 1;
        return [];
      },
    });
    const bad = await service.getTrainRun('12345', '31-Feb-2026');
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/Invalid start date/);
    expect(called).toBe(0);
  });

  it('reports upstream failure separately from not-running', async () => {
    const failing = new LiveService({
      fetchTrainInstance: async () => {
        throw new Error('NTES HTTP 503');
      },
    });
    const err = await failing.getTrainRun('12345');
    expect(err.ok).toBe(false);
    expect(err.notRunning).toBeUndefined();

    const idle = new LiveService({ fetchTrainInstance: async () => [] });
    const none = await idle.getTrainRun('12345');
    expect(none.ok).toBe(false);
    expect(none.notRunning).toBe(true);
  });
});
