import type { RadarEngine } from '../lib/engine';
import { bearingDeg, haversineKm } from '../lib/geo';
import type { StationTuple } from '../lib/types';
import type { GraphEdge, RailBranch } from './types';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function compassLabel(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return COMPASS[Math.round(norm / 45) % 8];
}

/** Signed smallest angular difference (b - a) in [-180, 180]. */
export function angleDiffDeg(a: number, b: number): number {
  let d = ((b - a + 540) % 360) - 180;
  if (d < -180) d += 360;
  return d;
}

export function turnDirectionLabel(turnDeg: number): string {
  const abs = Math.abs(turnDeg);
  if (abs <= 24) return 'Straight';
  if (abs <= 75) return turnDeg < 0 ? 'Left' : 'Right';
  if (abs <= 135) return turnDeg < 0 ? 'Sharp L' : 'Sharp R';
  return 'U-Turn';
}

const CAT_SPEED_LIMIT = [145, 125, 105, 85];

export class RailGraph {
  readonly stations: StationTuple[];
  readonly edges: GraphEdge[];
  /** Outgoing directed edges per station index */
  readonly adj: GraphEdge[][];
  /** Major hub station indices sorted by connectivity */
  readonly hubs: number[];
  /** Set of station indices in the main connected component */
  readonly mainComponent: Set<number>;
  /** Unique states & railway zones present in the network */
  readonly states: string[];
  readonly zones: string[];
  /** Undirected line collection for MapLibre network rendering */
  readonly trackGeoJson: GeoJSON.FeatureCollection;
  /** Station point collection for MapLibre station markers */
  readonly stationGeoJson: GeoJSON.FeatureCollection;

  constructor(engine: RadarEngine) {
    this.stations = engine.stations;
    const n = this.stations.length;
    const pairMap = new Map<string, { a: number; b: number; distKm: number; count: number; bestCat: number }>();

    // Collect undirected edges between consecutive stops of every train in radar.json
    for (const train of engine.trains) {
      const ids = train.stationIds;
      for (let i = 0; i < ids.length - 1; i++) {
        const u = ids[i];
        const v = ids[i + 1];
        if (u === v || u < 0 || v < 0 || u >= n || v >= n) continue;
        const sa = this.stations[u];
        const sb = this.stations[v];
        if (!sa || !sb) continue;
        const distKm = haversineKm(sa[2], sa[3], sb[2], sb[3]);
        // Filter out implausible teleport segments (corrupted dataset jumps)
        if (!Number.isFinite(distKm) || distKm < 0.25 || distKm > 280) continue;
        const a = u < v ? u : v;
        const b = u < v ? v : u;
        const key = `${a}:${b}`;
        const existing = pairMap.get(key);
        if (existing) {
          existing.count += 1;
          if (train.cat < existing.bestCat) existing.bestCat = train.cat;
        } else {
          pairMap.set(key, { a, b, distKm, count: 1, bestCat: train.cat });
        }
      }
    }

    const edges: GraphEdge[] = [];
    const adj: GraphEdge[][] = Array.from({ length: n }, () => []);
    const lineFeatures: GeoJSON.Feature[] = [];

    for (const pair of pairMap.values()) {
      const sa = this.stations[pair.a];
      const sb = this.stations[pair.b];
      const speedLimitKmh = CAT_SPEED_LIMIT[pair.bestCat] ?? 90;
      const eFwd: GraphEdge = {
        id: edges.length,
        from: pair.a,
        to: pair.b,
        distKm: pair.distKm,
        bearing: bearingDeg(sa[2], sa[3], sb[2], sb[3]),
        speedLimitKmh,
        trainCount: pair.count,
        bestCat: pair.bestCat,
      };
      edges.push(eFwd);
      adj[pair.a].push(eFwd);

      const eRev: GraphEdge = {
        id: edges.length,
        from: pair.b,
        to: pair.a,
        distKm: pair.distKm,
        bearing: bearingDeg(sb[2], sb[3], sa[2], sa[3]),
        speedLimitKmh,
        trainCount: pair.count,
        bestCat: pair.bestCat,
      };
      edges.push(eRev);
      adj[pair.b].push(eRev);

      lineFeatures.push({
        type: 'Feature',
        properties: {
          a: pair.a,
          b: pair.b,
          cat: pair.bestCat,
          w: pair.count >= 12 ? 2 : pair.count >= 4 ? 1 : 0,
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [sa[3], sa[2]],
            [sb[3], sb[2]],
          ],
        },
      });
    }

    this.edges = edges;
    this.adj = adj;

    // Find giant connected component via BFS so players can always roam India seamlessly
    const visited = new Uint8Array(n);
    let bestComp: number[] = [];
    for (let i = 0; i < n; i++) {
      if (visited[i] || adj[i].length === 0) continue;
      const comp: number[] = [];
      const queue: number[] = [i];
      visited[i] = 1;
      for (let head = 0; head < queue.length; head++) {
        const u = queue[head];
        comp.push(u);
        for (const e of adj[u]) {
          if (!visited[e.to]) {
            visited[e.to] = 1;
            queue.push(e.to);
          }
        }
      }
      if (comp.length > bestComp.length) bestComp = comp;
    }
    this.mainComponent = new Set(bestComp);

    // Hubs: top stations by train throughput & degree inside the main component
    const scored = bestComp.map((idx) => {
      const list = adj[idx];
      let traffic = 0;
      for (const e of list) traffic += e.trainCount;
      return { idx, deg: list.length, traffic };
    });
    scored.sort((a, b) => b.traffic - a.traffic || b.deg - a.deg);
    this.hubs = scored.slice(0, 120).map((s) => s.idx);

    // Unique states & zones across stations in the network
    const stateSet = new Set<string>();
    const zoneSet = new Set<string>();
    const stationFeatures: GeoJSON.Feature[] = [];
    const hubSet = new Set(this.hubs.slice(0, 60));

    for (let i = 0; i < n; i++) {
      const st = this.stations[i];
      if (!st || !this.mainComponent.has(i)) continue;
      if (st[4]) stateSet.add(st[4]);
      if (st[5]) zoneSet.add(st[5]);
      const list = adj[i];
      let traffic = 0;
      for (const e of list) traffic += e.trainCount;
      stationFeatures.push({
        type: 'Feature',
        properties: {
          idx: i,
          code: st[0],
          name: st[1],
          hub: hubSet.has(i) ? 2 : list.length >= 3 || traffic >= 16 ? 1 : 0,
        },
        geometry: {
          type: 'Point',
          coordinates: [st[3], st[2]],
        },
      });
    }

    this.states = Array.from(stateSet).sort();
    this.zones = Array.from(zoneSet).sort();
    this.trackGeoJson = { type: 'FeatureCollection', features: lineFeatures };
    this.stationGeoJson = { type: 'FeatureCollection', features: stationFeatures };
  }

  /** Pick a solid starting hub (prefers NDLS -> CSMT -> HWH -> first hub). */
  defaultStartStation(): number {
    for (const code of ['NDLS', 'CSMT', 'CSTM', 'HWH', 'SBC', 'MAS', 'BPL']) {
      const idx = this.stations.findIndex((s) => s[0].toUpperCase() === code && this.mainComponent.has(this.stations.indexOf(s)));
      if (idx >= 0 && (this.adj[idx]?.length ?? 0) >= 2) return idx;
    }
    return this.hubs[0] ?? 0;
  }

  /** Sorted outgoing junction branches at a station relative to incoming bearing. */
  getBranches(stationIdx: number, currentHeadingDeg: number, nextGpsStation: number | null): RailBranch[] {
    const outgoing = this.adj[stationIdx] ?? [];
    if (outgoing.length === 0) return [];
    const branches: RailBranch[] = outgoing.map((edge) => {
      const turnDeg = angleDiffDeg(currentHeadingDeg, edge.bearing);
      return {
        edge,
        turnDeg,
        label: turnDirectionLabel(turnDeg),
        compass: compassLabel(edge.bearing),
        onGpsPath: nextGpsStation !== null && edge.to === nextGpsStation,
      };
    });
    // Sort left → straight → right (so A/D feels completely natural)
    branches.sort((a, b) => a.turnDeg - b.turnDeg);
    return branches;
  }

  /** Dijkstra shortest path (by km) between two stations. Returns ordered station indices. */
  findPath(startIdx: number, goalIdx: number): { path: number[]; distKm: number } | null {
    if (startIdx === goalIdx) return { path: [startIdx], distKm: 0 };
    if (!this.adj[startIdx]?.length || !this.adj[goalIdx]?.length) return null;

    const n = this.stations.length;
    const dist = new Float64Array(n);
    dist.fill(Infinity);
    const prev = new Int32Array(n);
    prev.fill(-1);
    const closed = new Uint8Array(n);

    // Lightweight binary min-heap keyed on distance
    const heapNode: number[] = [startIdx];
    const heapDist: number[] = [0];
    dist[startIdx] = 0;

    const push = (node: number, d: number) => {
      let i = heapNode.length;
      heapNode.push(node);
      heapDist.push(d);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapDist[p] <= d) break;
        heapNode[i] = heapNode[p];
        heapDist[i] = heapDist[p];
        i = p;
      }
      heapNode[i] = node;
      heapDist[i] = d;
    };

    const pop = (): number => {
      const top = heapNode[0];
      const lastN = heapNode.pop()!;
      const lastD = heapDist.pop()!;
      if (heapNode.length > 0) {
        let i = 0;
        const len = heapNode.length;
        while (true) {
          let l = i * 2 + 1;
          let r = l + 1;
          let s = i;
          if (l < len && heapDist[l] < lastD) s = l;
          if (r < len && heapDist[r] < (s === i ? lastD : heapDist[s])) s = r;
          if (s === i) break;
          heapNode[i] = heapNode[s];
          heapDist[i] = heapDist[s];
          i = s;
        }
        heapNode[i] = lastN;
        heapDist[i] = lastD;
      }
      return top;
    };

    const gLat = this.stations[goalIdx][2];
    const gLon = this.stations[goalIdx][3];

    while (heapNode.length > 0) {
      const u = pop();
      if (closed[u]) continue;
      closed[u] = 1;
      if (u === goalIdx) {
        const path: number[] = [];
        for (let cur = u; cur !== -1; cur = prev[cur]) path.push(cur);
        path.reverse();
        return { path, distKm: dist[goalIdx] };
      }
      const du = dist[u];
      for (const e of this.adj[u]) {
        if (closed[e.to]) continue;
        const nd = du + e.distKm;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = u;
          // A* heuristic (admissible haversine) speeds up cross-India routing dramatically
          const st = this.stations[e.to];
          const h = haversineKm(st[2], st[3], gLat, gLon) * 0.98;
          push(e.to, nd + h);
        }
      }
    }

    return null;
  }

  /** Collect stations within maxDistKm of origin via bounded BFS. */
  reachableStations(originIdx: number, minDistKm: number, maxDistKm: number, maxCount = 80): number[] {
    const visited = new Map<number, number>();
    const queue: Array<{ idx: number; dist: number }> = [{ idx: originIdx, dist: 0 }];
    visited.set(originIdx, 0);
    const out: number[] = [];

    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      if (cur.dist >= minDistKm && cur.dist <= maxDistKm && cur.idx !== originIdx) {
        out.push(cur.idx);
        if (out.length >= maxCount && cur.dist > minDistKm * 1.3) break;
      }
      if (cur.dist >= maxDistKm) continue;
      for (const e of this.adj[cur.idx] ?? []) {
        const nd = cur.dist + e.distKm;
        if (nd > maxDistKm) continue;
        const prev = visited.get(e.to);
        if (prev === undefined || nd < prev) {
          visited.set(e.to, nd);
          queue.push({ idx: e.to, dist: nd });
        }
      }
    }
    return out;
  }

  /** Find nearest station in the main component to given coordinates. */
  nearestStation(lat: number, lon: number): number {
    let bestIdx = this.hubs[0] ?? 0;
    let bestDist = Infinity;
    for (const idx of this.mainComponent) {
      const st = this.stations[idx];
      const d = haversineKm(lat, lon, st[2], st[3]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  /** Build GeoJSON LineString coordinates from a list of station indices. */
  pathCoords(path: number[]): [number, number][] {
    const coords: [number, number][] = [];
    for (const idx of path) {
      const st = this.stations[idx];
      if (st) coords.push([st[3], st[2]]);
    }
    return coords;
  }
}
