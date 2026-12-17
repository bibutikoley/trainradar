import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { fetchLiveFeed, fetchSchedules, fetchStationBoard, fetchTrainRun } from './api';
import type {
  DeviceLocationFix,
  DeviceLocationStatus,
  LiveFeed,
  LiveSchedulesResponse,
  StationBoardResponse,
  TrainRunResponse,
} from './core/types';

/** Polls /api/live. Keeps the last good feed on transient errors and marks it stale. */
export function useLiveFeed(intervalMs = 10_000) {
  const [feed, setFeed] = useState<LiveFeed | null>(null);
  const [receivedAt, setReceivedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | null = null;

    const poll = async () => {
      ctrl = new AbortController();
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        ctrl?.abort();
      }, 8000);
      try {
        const data = await fetchLiveFeed(ctrl.signal);
        clearTimeout(timeout);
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
        clearTimeout(timeout);
        if (cancelled) return;
        if ((err as Error)?.name === 'AbortError' && !timedOut) return;
        setError(timedOut ? 'Live feed timed out' : err instanceof Error ? err.message : 'Live feed request failed');
        setFeed((prev) => (prev && prev.ok ? { ...prev, stale: true } : prev));
      } finally {
        if (!cancelled) timer = setTimeout(() => void poll(), intervalMs);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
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
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (version == null || version === state.version) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctrl = new AbortController();

    const load = async () => {
      try {
        const res = await fetchSchedules(ctrl.signal);
        if (cancelled) return;
        if (res.ok && res.schedules) {
          setState({ version: res.version ?? version, schedules: res.schedules, error: null });
        } else {
          setState((prev) => ({ ...prev, error: res.error || 'NTES schedules unavailable' }));
          timer = setTimeout(() => setAttempt((a) => a + 1), 5000);
        }
      } catch (err) {
        if (cancelled || (err as Error)?.name === 'AbortError') return;
        setState((prev) => ({
          ...prev,
          error: err instanceof Error ? err.message : 'NTES schedules unavailable',
        }));
        timer = setTimeout(() => setAttempt((a) => a + 1), 5000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      ctrl.abort();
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | null = null;
    setLoading(true);

    const load = async () => {
      ctrl = new AbortController();
      try {
        const res = await fetchTrainRun(trainNo, startDate, ctrl.signal);
        if (cancelled) return;
        setData(res);
        if (res.ok) setError(null);
        else setError(res.error || 'NTES run details unavailable');
      } catch (err) {
        if (cancelled || (err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'NTES run details unavailable');
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = setTimeout(() => void load(), intervalMs);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | null = null;
    setLoading(true);

    const load = async () => {
      ctrl = new AbortController();
      let nextMs = intervalMs;
      try {
        const res = await fetchStationBoard(code, hours, name, ctrl.signal);
        if (cancelled) return;
        setData(res);
        if (res.ok) setError(null);
        else {
          setError(res.error || 'NTES station board unavailable');
          nextMs = 15_000;
        }
      } catch (err) {
        if (cancelled || (err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'NTES station board unavailable');
        nextMs = 15_000;
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = setTimeout(() => void load(), nextMs);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      ctrl?.abort();
    };
  }, [code, name, hours, enabled, intervalMs]);

  return { data, loading, error };
}

/**
 * Opt-in device location via expo-location (works on iOS, Android and web).
 * Nothing is uploaded; fixes stay in memory for this session only.
 */
export function useDeviceLocation() {
  const [status, setStatus] = useState<DeviceLocationStatus>('idle');
  const [fix, setFix] = useState<DeviceLocationFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subRef = useRef<Location.LocationSubscription | null>(null);
  const webWatchRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const supported =
    Platform.OS !== 'web' || (typeof navigator !== 'undefined' && 'geolocation' in navigator);

  const applyCoords = useCallback(
    (c: {
      latitude: number;
      longitude: number;
      accuracy?: number | null;
      heading?: number | null;
      speed?: number | null;
    }, timestamp: number) => {
      if (!activeRef.current) return;
      const heading =
        typeof c.heading === 'number' && Number.isFinite(c.heading) && c.heading >= 0 ? c.heading : null;
      const speed =
        typeof c.speed === 'number' && Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null;
      setFix({
        lat: c.latitude,
        lon: c.longitude,
        accuracyM:
          typeof c.accuracy === 'number' && Number.isFinite(c.accuracy) ? Math.max(0, c.accuracy) : 0,
        heading,
        speedMps: speed,
        timestamp: timestamp || Date.now(),
      });
      setStatus('active');
      setError(null);
    },
    [],
  );

  const stop = useCallback(() => {
    activeRef.current = false;
    subRef.current?.remove();
    subRef.current = null;
    if (webWatchRef.current != null && Platform.OS === 'web' && typeof navigator !== 'undefined') {
      navigator.geolocation.clearWatch(webWatchRef.current);
    }
    webWatchRef.current = null;
    setStatus('idle');
    setFix(null);
    setError(null);
  }, []);

  const start = useCallback(() => {
    if (!supported) {
      setStatus('error');
      setError('Geolocation is not supported here. Device location requires HTTPS (or localhost) on web.');
      return;
    }
    if (activeRef.current) return;
    activeRef.current = true;
    setStatus('requesting');
    setError(null);

    // On web we talk to the browser Geolocation API directly (it does not require the
    // Permissions API, unlike expo-location's web permission helper).
    if (Platform.OS === 'web') {
      webWatchRef.current = navigator.geolocation.watchPosition(
        (pos) => applyCoords(pos.coords, pos.timestamp),
        (err) => {
          if (!activeRef.current) return;
          activeRef.current = false;
          if (webWatchRef.current != null) navigator.geolocation.clearWatch(webWatchRef.current);
          webWatchRef.current = null;
          setStatus(err.code === 1 ? 'denied' : 'error');
          setError(
            err.code === 1
              ? 'Location permission was denied. Allow location access in your browser settings to share device GPS.'
              : err.code === 3
                ? 'Timed out while waiting for a device location fix.'
                : 'Device location is unavailable right now.',
          );
        },
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
      );
      return;
    }

    void (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!activeRef.current) return;
        if (perm.status !== 'granted') {
          activeRef.current = false;
          setStatus('denied');
          setError(
            'Location permission was denied. Allow location access in your device/browser settings to share device GPS.',
          );
          return;
        }
        const sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 3000,
            distanceInterval: 2,
          },
          (loc) => applyCoords(loc.coords, loc.timestamp || Date.now()),
        );
        if (!activeRef.current) {
          sub.remove();
          return;
        }
        subRef.current = sub;
      } catch (err) {
        if (!activeRef.current) return;
        activeRef.current = false;
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Could not read device location.');
      }
    })();
  }, [supported, applyCoords]);

  useEffect(
    () => () => {
      activeRef.current = false;
      subRef.current?.remove();
      subRef.current = null;
      if (webWatchRef.current != null && Platform.OS === 'web' && typeof navigator !== 'undefined') {
        navigator.geolocation.clearWatch(webWatchRef.current);
      }
      webWatchRef.current = null;
    },
    [],
  );

  return { status, fix, error, supported, start, stop };
}
