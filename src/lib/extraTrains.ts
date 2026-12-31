import type { RadarData, RawTrain } from './types';
import { NTES_TO_RADAR_STATION } from './live';

export interface ExtraTrainInput {
  n: string;
  m: string;
  t: string;
  c: number;
  o: number;
  r: number;
  k?: number;
  u?: number;
  /** [(station code), arrival offset minutes, departure offset minutes] */
  p: Array<[string, number, number]>;
}

export interface ExtraTrainsFile {
  trains?: ExtraTrainInput[];
}

/**
 * Merge supplementary trains (e.g. newly introduced services absent from the open
 * timetable dataset) into the loaded RadarData. Station codes are resolved against
 * the dataset's own station table, with renamed-code aliases applied.
 */
export function mergeExtraTrains(
  data: RadarData,
  extra: ExtraTrainsFile | null | undefined,
): RadarData {
  const list = Array.isArray(extra?.trains) ? extra.trains : [];
  if (list.length === 0) return data;

  const stationIdx = new Map<string, number>();
  data.stations.forEach((station, idx) => {
    const code = String(station[0] || '').trim().toUpperCase();
    if (code && !stationIdx.has(code)) stationIdx.set(code, idx);
  });
  const existing = new Set(data.trains.map((t) => String(t.n)));
  const additions: RawTrain[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const number = String(item.n || '').trim();
    if (!/^\d{4,6}$/.test(number) || existing.has(number)) continue;
    const stops = Array.isArray(item.p) ? item.p : [];
    const flat: number[] = [];
    for (const stop of stops) {
      if (!Array.isArray(stop)) continue;
      const rawCode = String(stop[0] || '').trim().toUpperCase();
      const code = NTES_TO_RADAR_STATION[rawCode] ?? rawCode;
      const idx = stationIdx.get(code) ?? stationIdx.get(rawCode);
      if (idx === undefined) continue;
      const arr = Math.max(0, Math.round(Number(stop[1]) || 0));
      const dep = Math.max(arr, Math.round(Number(stop[2]) || arr));
      flat.push(idx, arr, dep);
    }
    if (flat.length < 6) continue;
    const s = flat[0];
    const d = flat[flat.length - 3];
    const u = Math.max(1, flat[flat.length - 1]);
    additions.push({
      n: number,
      m: String(item.m || `${number} Express`).trim(),
      t: String(item.t || 'Exp').trim(),
      c: Number.isInteger(item.c) ? item.c : 2,
      s,
      d,
      o: Math.max(0, Math.round(Number(item.o) || 0)),
      r: Math.max(0, Math.round(Number(item.r) || 0)),
      k: Math.max(1, Math.round(Number(item.k) || 1)),
      u,
      p: flat,
    });
    existing.add(number);
  }
  if (additions.length === 0) return data;

  const trains = [...data.trains, ...additions].sort((a, b) => String(a.n).localeCompare(String(b.n)));
  const categoryCounts = Array.isArray(data.categories)
    ? data.categories.map((_, i) => trains.filter((t) => t.c === i).length)
    : data.meta.categoryCounts;
  return {
    ...data,
    meta: { ...data.meta, trainCount: trains.length, categoryCounts },
    trains,
  };
}
