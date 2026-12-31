import type {
  LiveFeed,
  LiveSchedulesResponse,
  ReservationChartResponse,
  StationBoardResponse,
  TrainRunResponse,
} from './types';
import type { ExtraTrainInput, ExtraTrainsFile } from './extraTrains';

// VITE_API_BASE points the SPA at a separately hosted backend (e.g. https://api.example.com).
// Empty keeps same-origin relative /api/... requests for dev, preview and server.mjs.
const API_BASE = String(import.meta.env.VITE_API_BASE ?? '').trim().replace(/\/+$/, '');

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error below */
  }
  if (body && typeof body === 'object') {
    const typed = body as T & { ok?: boolean; error?: string };
    if (!res.ok && typed.ok === undefined) {
      return { ok: false, error: typed.error || `HTTP ${res.status}` } as unknown as T;
    }
    return typed;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  throw new Error('Empty response from server');
}

export function fetchLiveFeed(signal?: AbortSignal): Promise<LiveFeed> {
  return getJson<LiveFeed>(`${API_BASE}/api/live`, signal);
}

export function fetchSchedules(signal?: AbortSignal): Promise<LiveSchedulesResponse> {
  return getJson<LiveSchedulesResponse>(`${API_BASE}/api/schedules`, signal);
}

export function fetchTrainRun(
  trainNo: string,
  startDate: string | undefined,
  signal?: AbortSignal,
): Promise<TrainRunResponse> {
  const q = startDate ? `?startDate=${encodeURIComponent(startDate)}` : '';
  return getJson<TrainRunResponse>(`${API_BASE}/api/train/${encodeURIComponent(trainNo)}${q}`, signal);
}

export function fetchStationBoard(
  code: string,
  hours: number,
  name: string | undefined,
  signal?: AbortSignal,
): Promise<StationBoardResponse> {
  const q = new URLSearchParams({ hours: String(hours) });
  if (name) q.set('name', name);
  return getJson<StationBoardResponse>(`${API_BASE}/api/station/${encodeURIComponent(code)}?${q.toString()}`, signal);
}

export async function fetchExtraTrains(signal?: AbortSignal): Promise<ExtraTrainsFile | null> {
  // Prefer the server's auto-refreshed NTES supplement; fall back to the bundled
  // static seed file when the SPA is hosted without the backend.
  try {
    const res = await fetch(`${API_BASE}/api/extra-trains`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const body = (await res.json()) as (ExtraTrainsFile & { ok?: boolean }) | null;
      if (body && Array.isArray(body.trains) && body.trains.length > 0) return body;
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/extra-trains.json`, { signal });
    if (!res.ok) return null;
    return (await res.json()) as ExtraTrainsFile;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return null;
  }
}

export interface TrainScheduleResponse {
  ok: boolean;
  source?: string;
  fetchedAt?: number;
  schedule?: ExtraTrainInput;
  error?: string;
}

export async function fetchTrainSchedule(
  trainNo: string,
  signal?: AbortSignal,
): Promise<TrainScheduleResponse> {
  return getJson<TrainScheduleResponse>(
    `${API_BASE}/api/schedule/${encodeURIComponent(trainNo)}`,
    signal,
  );
}

export function fetchReservationChart(
  trainNo: string,
  date: string,
  boarding: string,
  signal?: AbortSignal,
  includeLayouts = false,
): Promise<ReservationChartResponse> {
  const q = new URLSearchParams({ date, boarding, layouts: includeLayouts ? '1' : '0' });
  return getJson<ReservationChartResponse>(
    `${API_BASE}/api/chart/${encodeURIComponent(trainNo)}?${q.toString()}`,
    signal,
  );
}

export function fetchCoachLayout(
  trainNo: string,
  date: string,
  boarding: string,
  coach: string,
  classCode: string | undefined,
  signal?: AbortSignal,
): Promise<ReservationChartResponse> {
  const q = new URLSearchParams({ date, boarding, coach });
  if (classCode) q.set('cls', classCode);
  return getJson<ReservationChartResponse>(
    `${API_BASE}/api/chart/${encodeURIComponent(trainNo)}?${q.toString()}`,
    signal,
  );
}
