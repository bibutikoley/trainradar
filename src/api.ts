import { Platform } from 'react-native';
import type { LiveFeed, LiveSchedulesResponse, StationBoardResponse, TrainRunResponse } from './core/types';

/**
 * Base URL of the Node live backend.
 * - Web dev: `EXPO_PUBLIC_API_BASE` (defaults to the local api script on :4173)
 * - Web production served by `server.mjs`: same origin (empty base)
 * - Native: set EXPO_PUBLIC_API_BASE to your LAN/hosted backend URL; emulator
 *   defaults target the host machine (10.0.2.2 on Android, 127.0.0.1 on iOS).
 */
const configured = (process.env.EXPO_PUBLIC_API_BASE ?? '').trim().replace(/\/+$/, '');
const fallback =
  Platform.OS === 'web' ? '' : Platform.OS === 'android' ? 'http://10.0.2.2:4173' : 'http://127.0.0.1:4173';
export const API_BASE = configured || fallback;
export const DATASET_URL = `${API_BASE}/data/radar.json`;

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { signal, headers: { Accept: 'application/json' } });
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
  return getJson<LiveFeed>('/api/live', signal);
}

export function fetchSchedules(signal?: AbortSignal): Promise<LiveSchedulesResponse> {
  return getJson<LiveSchedulesResponse>('/api/schedules', signal);
}

export function fetchTrainRun(
  trainNo: string,
  startDate: string | undefined,
  signal?: AbortSignal,
): Promise<TrainRunResponse> {
  const q = startDate ? `?startDate=${encodeURIComponent(startDate)}` : '';
  return getJson<TrainRunResponse>(`/api/train/${encodeURIComponent(trainNo)}${q}`, signal);
}

export function fetchStationBoard(
  code: string,
  hours: number,
  name: string | undefined,
  signal?: AbortSignal,
): Promise<StationBoardResponse> {
  const q = new URLSearchParams({ hours: String(hours) });
  if (name) q.set('name', name);
  return getJson<StationBoardResponse>(`/api/station/${encodeURIComponent(code)}?${q.toString()}`, signal);
}
