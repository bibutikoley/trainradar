import type { RailGraph } from './graph';
import { effectiveStats } from './locomotives';
import type { ActiveContract, ContractKind, LocomotiveSpec, UpgradeLevels } from './types';

let contractSeq = 1;

const TITLES: Record<ContractKind, string[]> = {
  passenger: ['Express Commuter', 'Intercity Special', 'Shatabdi Charter', 'Pilgrim Express'],
  freight: ['Coal Rake Haul', 'Steel Coils Run', 'Container Freight', 'Grain Corridor'],
  mail: ['Night Mail Dispatch', 'RMS Parcel Express', 'State Courier Run', 'Priority Post'],
  medical: ['Emergency Relief', 'Medical Oxygen Run', 'Disaster Aid Express', 'Critical Supply'],
};

const DISTANCE_BANDS: Array<{ min: number; max: number; diff: ActiveContract['difficulty'] }> = [
  { min: 45, max: 145, diff: 'Easy' },
  { min: 130, max: 290, diff: 'Standard' },
  { min: 260, max: 520, diff: 'Hard' },
  { min: 90, max: 320, diff: 'Urgent' },
];

/**
 * Arcade time scale factor converting real km/h into exciting map-crossing speed.
 * 1 real second at 100 km/h moves ~0.85 km on the map? Wait: 100 km/h = 0.0278 km/s.
 * With 85× scale, 100 km/h covers ~2.36 km/s (~60 km in 25 seconds) at 1× speed!
 */
export const BASE_DISTANCE_SCALE = 85;

function pickRandom<T>(arr: T[], rng = Math.random): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

export function generateContracts(
  graph: RailGraph,
  originIdx: number,
  loco: LocomotiveSpec,
  upgrades: UpgradeLevels,
  count = 4,
  rng = Math.random,
): ActiveContract[] {
  const stats = effectiveStats(loco, upgrades);
  const used = new Set<number>([originIdx]);
  const results: ActiveContract[] = [];

  for (let i = 0; i < count; i++) {
    const band = DISTANCE_BANDS[i % DISTANCE_BANDS.length];
    const kind: ContractKind =
      band.diff === 'Urgent'
        ? 'medical'
        : pickRandom(i === 0 ? ['passenger', 'mail'] : ['passenger', 'freight', 'mail'], rng);

    const candidates = graph
      .reachableStations(originIdx, band.min, band.max, 120)
      .filter((idx) => !used.has(idx));

    // Prefer well-connected stations / hubs for rewarding destinations
    const weighted = candidates.map((idx) => {
      const deg = graph.adj[idx]?.length ?? 1;
      const isHub = deg >= 3;
      return { idx, w: isHub ? 3 : 1 };
    });

    let destIdx: number | null = null;
    if (weighted.length > 0) {
      weighted.sort((a, b) => (b.w - a.w) * (0.4 + rng()));
      destIdx = weighted[Math.floor(rng() * Math.min(10, weighted.length))].idx;
    } else {
      // Fallback: pick any hub in main component not too close
      const fallback = graph.hubs.filter((h) => !used.has(h));
      if (fallback.length > 0) destIdx = pickRandom(fallback, rng);
    }

    if (destIdx === null) continue;
    const routed = graph.findPath(originIdx, destIdx);
    if (!routed || routed.path.length < 2) continue;

    used.add(destIdx);
    const fromSt = graph.stations[originIdx];
    const toSt = graph.stations[destIdx];
    const distKm = Math.max(20, Math.round(routed.distKm));

    // Fair arcade travel time estimate in game-seconds at 1× speed
    const cruiseKmh = Math.max(70, Math.min(stats.maxSpeedKmh, 118));
    const expectedSec = (distKm / (cruiseKmh / 3600)) / BASE_DISTANCE_SCALE;
    const bufferMult = band.diff === 'Urgent' ? 1.28 : band.diff === 'Hard' ? 1.65 : band.diff === 'Standard' ? 1.8 : 2.1;
    const timeLimitSec = Math.max(45, Math.round(expectedSec * bufferMult));

    const kindMult = kind === 'medical' ? 1.65 : kind === 'freight' ? 1.25 * loco.freightMult : kind === 'mail' ? 1.15 * loco.expressMult : 1.0 * loco.expressMult;
    const diffMult = band.diff === 'Urgent' ? 1.25 : band.diff === 'Hard' ? 1.2 : band.diff === 'Standard' ? 1.08 : 1.0;
    const baseReward = Math.round((3200 + distKm * 62) * kindMult * diffMult * stats.rewardMult / 100) * 100;
    const xpReward = Math.round((70 + distKm * 1.1) * diffMult);

    results.push({
      id: `job-${Date.now().toString(36)}-${contractSeq++}`,
      kind,
      title: pickRandom(TITLES[kind], rng),
      fromIdx: originIdx,
      toIdx: destIdx,
      fromCode: fromSt[0],
      toCode: toSt[0],
      fromName: fromSt[1],
      toName: toSt[1],
      distanceKm: distKm,
      timeLimitSec,
      remainingSec: timeLimitSec,
      baseReward,
      xpReward,
      difficulty: band.diff,
      path: routed.path,
      incidents: 0,
    });
  }

  return results;
}
