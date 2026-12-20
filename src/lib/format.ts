/**
 * All schedule maths is done in "IST pseudo-time": real UTC milliseconds + 5h30m.
 * Reading that instant with UTC getters yields Indian Standard Time regardless of
 * the viewer's browser timezone.
 */
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;
export const MINUTES_PER_DAY = 1440;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export interface IstParts {
  /** IST calendar day index since 1970-01-01 (used for running-day lookups) */
  dayIndex: number;
  /** weekday, 0 = Sunday */
  weekday: number;
  year: number;
  month: number; // 0-11
  date: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export function istPartsFromMs(nowMs: number): IstParts {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return {
    dayIndex: Math.floor((nowMs + IST_OFFSET_MS) / DAY_MS),
    weekday: ist.getUTCDay(),
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    date: ist.getUTCDate(),
    hours: ist.getUTCHours(),
    minutes: ist.getUTCMinutes(),
    seconds: ist.getUTCSeconds(),
  };
}

/** Weekday (0 = Sunday) of an IST calendar-day index. 1970-01-01 was a Thursday (4). */
export function weekdayOfDayIndex(dayIndex: number): number {
  return (((dayIndex + 4) % 7) + 7) % 7;
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** "18:42" from minutes after IST midnight (wraps around 24h). */
export function formatClockFromTod(todMin: number): string {
  const m = ((Math.round(todMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

/**
 * "18:42" from absolute IST-pseudo minutes (minutes since 1970-01-01 00:00 IST).
 */
export function formatAbsMinClock(absMin: number): string {
  const m = Math.round(absMin);
  const tod = ((m % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${pad2(Math.floor(tod / 60))}:${pad2(tod % 60)}`;
}

export interface AbsMinDateLabel {
  clock: string;
  dayOffset: number; // days after reference dayIndex (0 = same day, 1 = next day…)
  weekday: number;
  date: number;
  month: number;
  dayLabel: string; // "Today" | "Tomorrow" | "Yesterday" | "Thu, 18 Dec"
  shortDate: string; // "Thu, 18 Dec"
}

export function describeAbsMin(absMin: number, referenceDayIndex: number): AbsMinDateLabel {
  const m = Math.round(absMin);
  const dayIndex = Math.floor(m / MINUTES_PER_DAY);
  const d = new Date(dayIndex * DAY_MS);
  const dayOffset = dayIndex - referenceDayIndex;
  const weekday = d.getUTCDay();
  const date = d.getUTCDate();
  const month = d.getUTCMonth();
  const shortDate = `${WEEKDAY_SHORT[weekday]}, ${date} ${MONTH_SHORT[month]}`;
  let dayLabel: string;
  if (dayOffset === 0) dayLabel = 'Today';
  else if (dayOffset === 1) dayLabel = 'Tomorrow';
  else if (dayOffset === -1) dayLabel = 'Yesterday';
  else dayLabel = shortDate;
  return {
    clock: formatAbsMinClock(m),
    dayOffset,
    weekday,
    date,
    month,
    dayLabel,
    shortDate,
  };
}

/** Short human duration like "15h 50m" or "42m". */
export function formatDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return rh ? `${d}d ${rh}h` : `${d}d`;
  }
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "+12m", "+1h 05m", "On time" — NTES delays are in minutes. */
export function formatDelayMinutes(delayMin: number): string {
  const m = Math.max(0, Math.round(delayMin));
  if (m < 1) return 'On time';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `+${rem}m`;
  return rem ? `+${h}h ${pad2(rem)}m` : `+${h}h`;
}

/** "just now", "12 min ago", "2h 05m ago" for report ages in minutes. */
export function formatMinutesAgo(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return `${formatDuration(m)} ago`;
}

/** "in 12 min", "in 1h 05m", "due", "in 2d 3h". */
export function formatEta(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m <= 0) return 'due';
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h < 24) return rem ? `in ${h}h ${pad2(rem)}m` : `in ${h}h`;
  const d = Math.floor(h / 24);
  return `in ${d}d ${h % 24}h`;
}

const STATION_KEEP_UPPER = new Set(['CST', 'CSMT', 'LTT', 'NDLS', 'IGR', 'MG', 'MMTS', 'MEMU', 'DEMU', 'SF', 'GR']);

/** Stations in the source data are often ALL CAPS; render them as readable Title Case. */
export function prettyStation(name: string): string {
  if (!name) return name;
  if (name !== name.toUpperCase()) return name;
  return name
    .split(/(\s+|\/|-)/)
    .map((tok) => {
      if (!tok || /^\s+$/.test(tok) || tok === '/' || tok === '-') return tok;
      if (STATION_KEEP_UPPER.has(tok)) return tok;
      return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
    })
    .join('');
}

/** "Thu, 17 Dec · 18:42:07 IST" pieces for the header. */
export function istHeaderClock(nowMs: number): { date: string; time: string; weekdayLong: string } {
  const p = istPartsFromMs(nowMs);
  return {
    date: `${WEEKDAY_SHORT[p.weekday]}, ${p.date} ${MONTH_SHORT[p.month]}`,
    time: `${pad2(p.hours)}:${pad2(p.minutes)}:${pad2(p.seconds)}`,
    weekdayLong: WEEKDAY_SHORT[p.weekday],
  };
}

/** Value for <input type="datetime-local"> representing an instant in IST. */
export function toIstInputValue(nowMs: number): string {
  const p = istPartsFromMs(nowMs);
  return `${p.year}-${pad2(p.month + 1)}-${pad2(p.date)}T${pad2(p.hours)}:${pad2(p.minutes)}`;
}

/** Parse a datetime-local value as IST wall time → real UTC ms. */
export function fromIstInputValue(value: string): number | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  if (year < 1000) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  // "YYYY-MM-DDTHH:mm[:ss]" treated as if UTC, then shifted back by IST offset.
  // Reject rollovers such as 2026-02-31 or 2024-02-31 by round-tripping the parts.
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(asUtc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }
  return asUtc - IST_OFFSET_MS;
}

export function maskHasDay(mask: number, weekday: number): boolean {
  return (mask & (1 << weekday)) !== 0;
}

/** Human summary of a running-days bitmask. */
export function describeRunningDays(mask: number): string {
  if (mask === 0b1111111) return 'Runs daily';
  const days: number[] = [];
  for (let i = 0; i < 7; i++) if (mask & (1 << i)) days.push(i);
  if (days.length === 0) return 'No running days';
  return `Runs ${days.map((d) => WEEKDAY_SHORT[d]).join(', ')}`;
}
