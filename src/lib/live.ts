import type { LiveFeed } from './types';

/**
 * NTES renamed several major stations to new codes while the open timetable dataset
 * still uses the older codes. Used to match NTES live events / run stops to route stops.
 */
export const NTES_TO_RADAR_STATION: Record<string, string> = {
  CSMT: 'CSTM',
  MMCT: 'BCT',
  PRYJ: 'ALD',
  VGLJ: 'JHS',
  DDU: 'MGS',
  AY: 'FD',
  RKMP: 'HBJ',
};

export const RADAR_TO_NTES_STATION: Record<string, string> = Object.fromEntries(
  Object.entries(NTES_TO_RADAR_STATION).map(([ntes, radar]) => [radar, ntes]),
);

/** Convert an offline-dataset station code to the current NTES/IRCTC code. */
export function radarToNtesStationCode(code: string): string {
  const upper = String(code || '').trim().toUpperCase();
  return RADAR_TO_NTES_STATION[upper] ?? upper;
}

export type TrackerMode = 'live' | 'syncing' | 'estimate' | 'sim';

export interface TrackerStatus {
  mode: TrackerMode;
  /** True only when the on-screen snapshot is built from verified NTES running data. */
  live: boolean;
  sim: boolean;
  stale: boolean;
  syncing: boolean;
  lastSyncAt: number | null;
  sweepDurationMs: number | null;
  activeSent: number;
  totalQueried: number;
  errors: number;
  error: string | null;
}

export function feedIsReady(feed: LiveFeed | null): feed is LiveFeed {
  return Boolean(feed && feed.ok && feed.sweep && !(feed.syncing && feed.sweep.completedAt == null));
}

/**
 * Resolve which mode the map is currently in and how trustworthy it is:
 *  - live:     verified NTES running set, interpolated along timetable legs
 *  - syncing:  first NTES fleet sweep is still in progress (timetable fallback shown)
 *  - estimate: live API unreachable or failed (timetable fallback shown)
 *  - sim:      user is time-travelling (timetable replay)
 */
export function deriveTracker(opts: {
  simTime: number | null;
  feed: LiveFeed | null;
  receivedAt: number | null;
  error: string | null;
  /** false while the NTES live schedule set needed for accurate live routes is still loading */
  schedulesReady?: boolean;
}): TrackerStatus {
  const { simTime, feed, receivedAt, error } = opts;
  const schedulesReady = opts.schedulesReady ?? true;
  const base = {
    sim: simTime !== null,
    lastSyncAt: null as number | null,
    sweepDurationMs: null as number | null,
    activeSent: 0,
    totalQueried: 0,
    errors: 0,
    error,
  };
  if (simTime !== null) {
    return { ...base, mode: 'sim', live: false, stale: false, syncing: false };
  }
  if (feed && !feed.ok) {
    return {
      ...base,
      mode: 'estimate',
      live: false,
      stale: false,
      syncing: false,
      error: feed.error || error || 'Live feed unavailable',
    };
  }
  if (feed && feed.ok && feed.sweep) {
    const ready = !(feed.syncing && feed.sweep.completedAt == null) && schedulesReady;
    if (ready) {
      return {
        ...base,
        mode: 'live',
        live: true,
        stale: Boolean(feed.stale) || error != null,
        syncing: Boolean(feed.syncing),
        lastSyncAt: feed.sweep.completedAt ?? receivedAt,
        sweepDurationMs: feed.sweep.durationMs,
        activeSent: feed.sweep.active,
        totalQueried: feed.sweep.total,
        errors: feed.sweep.errors,
        error,
      };
    }
    return {
      ...base,
      mode: 'syncing',
      live: false,
      stale: false,
      syncing: true,
      totalQueried: feed.sweep.total,
      errors: feed.sweep.errors,
    };
  }
  if (error) {
    return { ...base, mode: 'estimate', live: false, stale: false, syncing: false };
  }
  return { ...base, mode: 'syncing', live: false, stale: false, syncing: true };
}
