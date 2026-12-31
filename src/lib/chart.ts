import type { ChartBerth, ChartBerthSegment, ChartCoach } from './types';

export const CLASS_LABELS: Record<string, string> = {
  '1A': 'AC First',
  '2A': 'AC 2-Tier',
  '3A': 'AC 3-Tier',
  '3E': 'AC 3 Economy',
  SL: 'Sleeper',
  CC: 'AC Chair',
  EC: 'Executive Chair',
  '2S': 'Second Sitting',
  FC: 'First Class',
  GEN: 'General',
};

export const BERTH_TYPES: Record<string, string> = {
  // IRCTC Online Charts sends single-letter berth codes.
  L: 'Lower berth',
  M: 'Middle berth',
  U: 'Upper berth',
  R: 'Side lower',
  D: 'Side middle',
  P: 'Side upper',
  W: 'Window seat',
  S: 'Aisle seat',
  // Older/two-letter codes kept for compatibility.
  LB: 'Lower berth',
  MB: 'Middle berth',
  UB: 'Upper berth',
  SL: 'Side lower',
  SU: 'Side upper',
  WS: 'Window seat',
  AS: 'Aisle seat',
  MS: 'Middle seat',
};

export function berthType(code: string): string {
  return BERTH_TYPES[code.toUpperCase()] ?? code.toUpperCase() ?? '';
}

export function classLabel(code: string): string {
  return CLASS_LABELS[code] ?? code;
}

/** Shift a YYYY-MM-DD date by whole days; returns the input unchanged if invalid. */
export function shiftIsoDate(iso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return iso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  if (!Number.isFinite(dt.getTime())) return iso;
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate(),
  ).padStart(2, '0')}`;
}

/** Parse an NTES coach-order string like "ENG-SLRD-GEN-S1-PC-..." into tokens. */
export function parseCoachOrder(order: string | null | undefined): string[] {
  return String(order || '')
    .split('-')
    .map((token) => token.trim().toUpperCase())
    .filter(Boolean);
}

function coachPositionValue(coach: ChartCoach): number {
  const n = coach.positionFromEngine;
  return n != null && Number.isFinite(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER;
}

export type BerthJourneyKind = 'booked' | 'vacant' | 'blocked';

export interface BerthJourneyStep {
  kind: BerthJourneyKind;
  from: string;
  to: string;
  quota: string;
}

function segmentToJourneyStep(seg: ChartBerthSegment): BerthJourneyStep {
  const blocked = !seg.occupancy && (seg.quota === 'GNRS' || seg.quota === 'DMGD');
  return {
    kind: seg.occupancy ? 'booked' : blocked ? 'blocked' : 'vacant',
    from: String(seg.from || '').trim().toUpperCase(),
    to: String(seg.to || '').trim().toUpperCase(),
    quota: String(seg.quota || '').trim().toUpperCase(),
  };
}

/**
 * Build a complete, chronological journey for one berth: booked segments, vacant
 * gaps (including implicit gaps between consecutive bookings) and blocked segments.
 * Uses the route station order to sort and fill gaps; without a usable order it
 * falls back to the segment order returned by IRCTC.
 */
export function buildBerthJourney(
  berth: ChartBerth,
  origin: string | null | undefined,
  destination: string | null | undefined,
  stationOrder?: string[] | null,
): BerthJourneyStep[] {
  if (!berth.enable || berth.damaged) return [];
  const from = String(origin || '').trim().toUpperCase();
  const to = String(destination || '').trim().toUpperCase();
  const steps = (berth.segments ?? [])
    .map(segmentToJourneyStep)
    .filter((step) => step.from && step.to);
  if (steps.length === 0) {
    return from && to ? [{ kind: 'vacant', from, to, quota: '' }] : [];
  }

  const order = (stationOrder ?? [])
    .map((code) => String(code || '').trim().toUpperCase())
    .filter(Boolean);
  const rankOf = (code: string) => {
    const idx = order.indexOf(code);
    return idx >= 0 ? idx : Number.POSITIVE_INFINITY;
  };
  const allOnRoute =
    order.length > 0 &&
    steps.every((step) => Number.isFinite(rankOf(step.from)) && Number.isFinite(rankOf(step.to)));
  if (!allOnRoute) return steps;

  const sorted = steps
    .map((step, index) => ({ step, index }))
    .sort((a, b) => rankOf(a.step.from) - rankOf(b.step.from) || a.index - b.index)
    .map((entry) => entry.step);

  const result: BerthJourneyStep[] = [];
  const push = (step: BerthJourneyStep) => {
    const prev = result[result.length - 1];
    if (prev && prev.kind === 'vacant' && step.kind === 'vacant' && prev.to === step.from) {
      result[result.length - 1] = { ...prev, to: step.to };
    } else {
      result.push(step);
    }
  };

  const startRank = Number.isFinite(rankOf(from)) ? rankOf(from) : rankOf(sorted[0].from);
  let cursor = from && Number.isFinite(rankOf(from)) ? from : sorted[0].from;
  let cursorRank = startRank;
  for (const step of sorted) {
    const fromRank = rankOf(step.from);
    if (fromRank > cursorRank) {
      push({ kind: 'vacant', from: cursor, to: step.from, quota: '' });
    }
    push(step);
    const toRank = rankOf(step.to);
    if (toRank > cursorRank) {
      cursor = step.to;
      cursorRank = toRank;
    }
  }
  if (to && Number.isFinite(rankOf(to)) && rankOf(to) > cursorRank) {
    push({ kind: 'vacant', from: cursor, to, quota: '' });
  }
  return result;
}

/**
 * Fill missing IRCTC positionFromEngine values from the NTES coach-order string
 * (1-based rake positions including the engine token, matching IRCTC's numbering)
 * and sort coaches from engine to rear. Coaches with no known position keep their
 * original relative order at the end.
 */
export function applyCoachOrderToCoaches(
  coaches: ChartCoach[],
  order: string | null | undefined,
): ChartCoach[] {
  const tokens = parseCoachOrder(order);
  const positionsByName = new Map<string, number[]>();
  tokens.forEach((token, index) => {
    const list = positionsByName.get(token);
    if (list) list.push(index + 1);
    else positionsByName.set(token, [index + 1]);
  });
  const positioned = coaches.map((coach) => {
    const name = String(coach.coachName || '').trim().toUpperCase();
    const queue = positionsByName.get(name);
    if (coach.positionFromEngine != null && coach.positionFromEngine > 0) {
      if (queue) {
        const idx = queue.indexOf(coach.positionFromEngine);
        if (idx >= 0) queue.splice(idx, 1);
      }
      return { ...coach };
    }
    if (!queue || queue.length === 0) return { ...coach };
    return { ...coach, positionFromEngine: queue.shift() ?? null };
  });
  const hasAnyPosition = positioned.some(
    (c) => c.positionFromEngine != null && c.positionFromEngine > 0,
  );
  if (!hasAnyPosition) return positioned;
  return positioned
    .map((coach, index) => ({ coach, index }))
    .sort((a, b) => coachPositionValue(a.coach) - coachPositionValue(b.coach) || a.index - b.index)
    .map((entry) => entry.coach);
}

const SIDE_BERTH_CODES = new Set(['R', 'D', 'P']);
const MAIN_BERTH_CODES = new Set(['L', 'M', 'U']);
const CHAIR_SEAT_CODES = new Set(['W', 'S', 'A']);

export type CoachDiagramMode = 'sleeper' | 'chair';

export interface CoachDiagramGroup {
  key: string;
  label: string;
  mainColumns: ChartBerth[][];
  sideColumn: ChartBerth[];
  leftSeats: ChartBerth[];
  rightSeats: ChartBerth[];
}

export interface CoachDiagram {
  mode: CoachDiagramMode;
  groupWord: string;
  groups: CoachDiagramGroup[];
}

export function normalizedBerthCode(code: string): string {
  const c = String(code || '').trim().toUpperCase();
  switch (c) {
    case 'LB':
      return 'L';
    case 'MB':
      return 'M';
    case 'UB':
      return 'U';
    case 'SL':
      return 'R';
    case 'SU':
      return 'P';
    case 'WS':
      return 'W';
    case 'AS':
    case 'MS':
      return 'S';
    default:
      return c;
  }
}

export function berthTierRank(code: string): number {
  const c = normalizedBerthCode(code);
  if (c === 'L' || c === 'R') return 1;
  if (c === 'M' || c === 'D') return 2;
  if (c === 'U' || c === 'P') return 3;
  return 2;
}

export function berthNumberValue(berth: ChartBerth): number {
  if (typeof berth.berthNo === 'number' && Number.isFinite(berth.berthNo)) return berth.berthNo;
  const n = Number(berth.berthNo);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

export function sortByBerthNumber(berths: ChartBerth[]): ChartBerth[] {
  return [...berths].sort((a, b) => berthNumberValue(a) - berthNumberValue(b));
}

/** Bottom-to-top order: upper/lower berths render top-to-bottom in the same column. */
export function sortColumnTopToBottom(berths: ChartBerth[]): ChartBerth[] {
  return [...berths].sort(
    (a, b) =>
      berthTierRank(b.berthCode) - berthTierRank(a.berthCode) ||
      berthNumberValue(a) - berthNumberValue(b),
  );
}

function berthCabinKey(berth: ChartBerth): string {
  return berth.cabinCoupeNo != null ? String(berth.cabinCoupeNo).trim() : '';
}

function sortCabinKeys(a: string, b: string): number {
  const an = Number(a);
  const bn = Number(b);
  if (Number.isFinite(an) && Number.isFinite(bn) && a.trim() !== '' && b.trim() !== '') {
    return an - bn;
  }
  return a.localeCompare(b);
}

export function groupSleeperByBay(sorted: ChartBerth[]): { key: string; berths: ChartBerth[] }[] {
  const allHaveCabin = sorted.length > 0 && sorted.every((berth) => berthCabinKey(berth) !== '');
  if (allHaveCabin) {
    const byCabin = new Map<string, ChartBerth[]>();
    for (const berth of sorted) {
      const key = berthCabinKey(berth);
      const bucket = byCabin.get(key);
      if (bucket) bucket.push(berth);
      else byCabin.set(key, [berth]);
    }
    return [...byCabin.entries()]
      .sort(([a], [b]) => sortCabinKeys(a, b))
      .map(([key, berths]) => ({ key, berths }));
  }

  const hasSideBerths = sorted.some((berth) => SIDE_BERTH_CODES.has(normalizedBerthCode(berth.berthCode)));
  if (!hasSideBerths) {
    const groups: { key: string; berths: ChartBerth[] }[] = [];
    for (let i = 0; i < sorted.length; i += 4) {
      groups.push({ key: String(groups.length + 1), berths: sorted.slice(i, i + 4) });
    }
    return groups;
  }

  // Fallback when cabin/coupe numbers are missing: close a bay after side berths.
  const groups: { key: string; berths: ChartBerth[] }[] = [];
  let current: ChartBerth[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const berth = sorted[i];
    current.push(berth);
    const next = sorted[i + 1];
    if (!next) {
      groups.push({ key: String(groups.length + 1), berths: current });
      current = [];
      break;
    }
    const isSide = SIDE_BERTH_CODES.has(normalizedBerthCode(berth.berthCode));
    const nextIsSide = SIDE_BERTH_CODES.has(normalizedBerthCode(next.berthCode));
    if (isSide && !nextIsSide) {
      groups.push({ key: String(groups.length + 1), berths: current });
      current = [];
    }
  }
  if (current.length > 0) groups.push({ key: String(groups.length + 1), berths: current });
  return groups;
}

export function groupChairRows(sorted: ChartBerth[]): { key: string; berths: ChartBerth[] }[] {
  const allHaveCabin = sorted.length > 0 && sorted.every((berth) => berthCabinKey(berth) !== '');
  if (allHaveCabin) {
    const byCabin = new Map<string, ChartBerth[]>();
    for (const berth of sorted) {
      const key = berthCabinKey(berth);
      const bucket = byCabin.get(key);
      if (bucket) bucket.push(berth);
      else byCabin.set(key, [berth]);
    }
    const sizes = [...byCabin.values()].map((bucket) => bucket.length);
    // Cabin numbers only for chair cars if they look like rows, not one giant cabin.
    if (byCabin.size > 1 && sizes.every((size) => size >= 2 && size <= 8)) {
      return [...byCabin.entries()]
        .sort(([a], [b]) => sortCabinKeys(a, b))
        .map(([key, berths]) => ({ key, berths }));
    }
  }
  const rows: { key: string; berths: ChartBerth[] }[] = [];
  for (let i = 0; i < sorted.length; i += 4) {
    rows.push({ key: String(rows.length + 1), berths: sorted.slice(i, i + 4) });
  }
  return rows;
}

export function buildCoachDiagram(berths: ChartBerth[], classCode: string): CoachDiagram {
  const sorted = sortByBerthNumber(berths);
  const codes = sorted.map((berth) => normalizedBerthCode(berth.berthCode));
  const sleeperCodes = codes.some(
    (code) => MAIN_BERTH_CODES.has(code) || SIDE_BERTH_CODES.has(code),
  );
  const chairCodes = codes.length > 0 && codes.every((code) => CHAIR_SEAT_CODES.has(code));
  const chairClass = ['CC', 'EC', 'FC', '2S'].includes(classCode.toUpperCase());
  const mode: CoachDiagramMode = chairCodes || (chairClass && !sleeperCodes) ? 'chair' : 'sleeper';

  if (mode === 'chair') {
    const groups = groupChairRows(sorted).map(({ key, berths: rowBerths }) => {
      const leftCount = Math.floor(rowBerths.length / 2);
      return {
        key,
        label: key,
        mainColumns: [],
        sideColumn: [],
        leftSeats: rowBerths.slice(0, leftCount),
        rightSeats: rowBerths.slice(leftCount),
      };
    });
    return { mode, groupWord: 'Row', groups };
  }

  const groups = groupSleeperByBay(sorted).map(({ key, berths: bayBerths }) => {
    const main = sortByBerthNumber(
      bayBerths.filter((berth) => !SIDE_BERTH_CODES.has(normalizedBerthCode(berth.berthCode))),
    );
    const side = sortByBerthNumber(
      bayBerths.filter((berth) => SIDE_BERTH_CODES.has(normalizedBerthCode(berth.berthCode))),
    );
    const mainColumns =
      main.length === 0
        ? []
        : main.length >= 4
          ? [main.slice(0, Math.ceil(main.length / 2)), main.slice(Math.ceil(main.length / 2))]
          : [main];
    return {
      key,
      label: key,
      mainColumns: mainColumns.map(sortColumnTopToBottom),
      sideColumn: sortColumnTopToBottom(side),
      leftSeats: [],
      rightSeats: [],
    };
  });
  return {
    mode,
    groupWord: classCode.toUpperCase() === '1A' ? 'Cabin' : 'Bay',
    groups,
  };
}
