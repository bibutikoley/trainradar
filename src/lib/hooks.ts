import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLiveFeed, fetchSchedules, fetchStationBoard, fetchTrainRun } from './api';
import type {
  DeviceLocationFix,
  DeviceLocationStatus,
  LiveFeed,
  LiveSchedulesResponse,
  StationBoardResponse,
  TrainRunResponse,
} from './types';

/** Polls /api/live. Keeps the last good feed on transient errors and marks it stale. */
export function useLiveFeed(intervalMs = 10_000) {
  const [feed, setFeed] = useState<LiveFeed | null>(null);
  const [receivedAt, setReceivedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let ctrl: AbortController | null = null;

    const poll = async () => {
      ctrl = new AbortController();
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        ctrl?.abort();
      }, 8000);
      try {
        const data = await fetchLiveFeed(ctrl.signal);
        window.clearTimeout(timeout);
        if (cancelled) return;
        if (!data.ok) {
          setFeed(data);
          setError(data.error || 'Live feed unavailable');
        } else {
          setFeed(data);
          setReceivedAt(Date.now());
          setError(null);
        }
      } catch (err) {
        window.clearTimeout(timeout);
        if (cancelled) return;
        if ((err as Error)?.name === 'AbortError' && !timedOut) return;
        setError(timedOut ? 'Live feed timed out' : err instanceof Error ? err.message : 'Live feed request failed');
        setFeed((prev) => (prev && prev.ok ? { ...prev, stale: true } : prev));
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void poll(), intervalMs);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl?.abort();
    };
  }, [intervalMs]);

  return { feed, receivedAt, error };
}

/**
 * Fetches the compact NTES live schedule set whenever the server's scheduleVersion
 * changes. Keeps the previously loaded schedules while a newer version downloads.
 */
export function useLiveSchedules(version: number | null | undefined) {
  const [state, setState] = useState<{
    version: number | null;
    schedules: LiveSchedulesResponse['schedules'] | null;
    error: string | null;
  }>({ version: null, schedules: null, error: null });
  // Retry counter lets a failed schedule fetch try again without waiting for version changes.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (version == null || version === state.version) return;
    let cancelled = false;
    let timer = 0;
    let ctrl: AbortController | null = null;

    const load = async () => {
      const reqCtrl = new AbortController();
      ctrl = reqCtrl;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        reqCtrl.abort();
      }, 20_000);
      try {
        const res = await fetchSchedules(reqCtrl.signal);
        window.clearTimeout(timeout);
        if (cancelled) return;
        if (res.ok && res.schedules) {
          setState({ version: res.version ?? version, schedules: res.schedules, error: null });
        } else {
          setState((prev) => ({ ...prev, error: res.error || 'NTES schedules unavailable' }));
          timer = window.setTimeout(() => setAttempt((a) => a + 1), 5000);
        }
      } catch (err) {
        window.clearTimeout(timeout);
        if (cancelled) return;
        if ((err as Error)?.name === 'AbortError' && !timedOut) return;
        setState((prev) => ({
          ...prev,
          error: timedOut ? 'NTES schedules timed out' : err instanceof Error ? err.message : 'NTES schedules unavailable',
        }));
        timer = window.setTimeout(() => setAttempt((a) => a + 1), 5000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl?.abort();
    };
    // attempt is an intentional retry trigger; state.version is checked above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, state.version, attempt]);

  return state;
}

/** Fetches NTES full-run detail for the selected train while it is live. */
export function useTrainRun(
  trainNo: string,
  startDate: string | undefined,
  enabled: boolean,
  intervalMs = 30_000,
) {
  const [data, setData] = useState<TrainRunResponse | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!enabled) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let timer = 0;
    let ctrl: AbortController | null = null;
    setLoading(true);

    const load = async () => {
      const reqCtrl = new AbortController();
      ctrl = reqCtrl;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        reqCtrl.abort();
      }, 15_000);
      try {
        const res = await fetchTrainRun(trainNo, startDate, reqCtrl.signal);
        window.clearTimeout(timeout);
        if (cancelled) return;
        setData(res);
        if (res.ok) setError(null);
        else setError(res.error || 'NTES run details unavailable');
      } catch (err) {
        window.clearTimeout(timeout);
        if (cancelled) return;
        if ((err as Error)?.name === 'AbortError' && !timedOut) return;
        setError(
          timedOut
            ? 'NTES run details timed out'
            : err instanceof Error
              ? err.message
              : 'NTES run details unavailable',
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = window.setTimeout(() => void load(), intervalMs);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl?.abort();
    };
  }, [trainNo, startDate, enabled, intervalMs]);

  return { data, loading, error };
}

/** Fetches the NTES live station board (next `hours`) for a station code. */
export function useStationBoard(
  code: string | null,
  name: string | undefined,
  hours: number,
  enabled: boolean,
  intervalMs = 45_000,
) {
  const [data, setData] = useState<StationBoardResponse | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!enabled || !code) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let timer = 0;
    let ctrl: AbortController | null = null;
    setLoading(true);

    const load = async () => {
      const reqCtrl = new AbortController();
      ctrl = reqCtrl;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        reqCtrl.abort();
      }, 20_000);
      let nextMs = intervalMs;
      try {
        const res = await fetchStationBoard(code, hours, name, reqCtrl.signal);
        window.clearTimeout(timeout);
        if (cancelled) return;
        setData(res);
        if (res.ok) setError(null);
        else {
          setError(res.error || 'NTES station board unavailable');
          nextMs = 15_000;
        }
      } catch (err) {
        window.clearTimeout(timeout);
        if (cancelled) return;
        if ((err as Error)?.name === 'AbortError' && !timedOut) return;
        setError(
          timedOut
            ? 'NTES station board timed out'
            : err instanceof Error
              ? err.message
              : 'NTES station board unavailable',
        );
        nextMs = 15_000;
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = window.setTimeout(() => void load(), nextMs);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl?.abort();
    };
  }, [code, name, hours, enabled, intervalMs]);

  return { data, loading, error };
}

function geoErrorMessage(err: GeolocationPositionError): { status: DeviceLocationStatus; message: string } {
  if (err.code === 1) {
    return {
      status: 'denied',
      message: 'Location permission was denied. Allow location access in your browser settings to share device GPS.',
    };
  }
  if (err.code === 2) {
    return { status: 'error', message: 'Device location is unavailable right now.' };
  }
  if (err.code === 3) {
    return { status: 'error', message: 'Timed out while waiting for a device location fix.' };
  }
  return { status: 'error', message: err.message || 'Could not read device location.' };
}

/**
 * Opt-in browser geolocation (user's own device). Nothing is uploaded to any server;
 * fix updates stay in React state for this session only.
 */
export function useDeviceLocation() {
  const [status, setStatus] = useState<DeviceLocationStatus>('idle');
  const [fix, setFix] = useState<DeviceLocationFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watchId = useRef<number | null>(null);
  const statusRef = useRef<DeviceLocationStatus>('idle');
  statusRef.current = status;
  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator;

  const stop = useCallback(() => {
    if (watchId.current != null && supported) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setStatus('idle');
    setFix(null);
    setError(null);
  }, [supported]);

  const start = useCallback(() => {
    if (!supported) {
      setStatus('error');
      setError('Geolocation is not supported by this browser. Device location requires HTTPS or localhost.');
      return;
    }
    if (watchId.current != null) {
      if (statusRef.current !== 'error') return;
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
    setStatus('requesting');
    setError(null);
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        const heading = typeof c.heading === 'number' && Number.isFinite(c.heading) ? c.heading : null;
        const speed = typeof c.speed === 'number' && Number.isFinite(c.speed) ? c.speed : null;
        setFix({
          lat: c.latitude,
          lon: c.longitude,
          accuracyM: Number.isFinite(c.accuracy) ? Math.max(0, c.accuracy) : 0,
          heading,
          speedMps: speed,
          timestamp: pos.timestamp || Date.now(),
        });
        setStatus('active');
        setError(null);
      },
      (err) => {
        const info = geoErrorMessage(err);
        setError(info.message);
        setStatus(info.status);
        // Drop any previous coordinates so stale GPS isn't kept active after an error.
        setFix(null);
        if (info.status === 'denied' && watchId.current != null) {
          navigator.geolocation.clearWatch(watchId.current);
          watchId.current = null;
        }
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
    );
  }, [supported]);

  useEffect(
    () => () => {
      if (watchId.current != null && supported) navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    },
    [supported],
  );

  return { status, fix, error, supported, start, stop };
}
