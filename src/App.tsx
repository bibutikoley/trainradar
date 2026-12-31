import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CategoryStrip, FiltersPanel } from './components/FiltersPanel';
import { ChartPanel } from './components/ChartPanel';
import { LoadingScreen } from './components/LoadingScreen';
import { MapControls } from './components/MapControls';
import type { MapApi } from './components/MapView';
import { NearbyPanel } from './components/NearbyPanel';
import { StationPanel } from './components/StationPanel';
import { TopBar } from './components/TopBar';
import { TrainPanel } from './components/TrainPanel';
import { RadarEngine } from './lib/engine';
import { mergeExtraTrains } from './lib/extraTrains';
import { fetchExtraTrains } from './lib/api';
import { useDeviceLocation, useLiveFeed, useLiveSchedules } from './lib/hooks';
import { deriveTracker, feedIsReady, radarToNtesStationCode } from './lib/live';
import type { BasemapKey, RadarData } from './lib/types';

const ALL_CATS = [0, 1, 2, 3];
// MapLibre GL JS is the largest dependency; keep it in its own lazy chunk.
const MapView = lazy(() => import('./components/MapView').then((m) => ({ default: m.MapView })));
const DATA_URL = `${import.meta.env.BASE_URL}data/radar.json`;

function resolveStation(engine: RadarEngine, value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  const upper = v.toUpperCase();
  const byCode = engine.stations.findIndex((s) => s[0].toUpperCase() === upper);
  if (byCode >= 0) return byCode;
  if (/^\d+$/.test(v)) {
    const idx = Number(v);
    if (idx >= 0 && idx < engine.stations.length) return idx;
  }
  const lower = v.toLowerCase();
  const byName = engine.stations.findIndex((s) => s[1].toLowerCase() === lower);
  return byName >= 0 ? byName : null;
}

export default function App() {
  const [engine, setEngine] = useState<RadarEngine | null>(null);
  const [loadStage, setLoadStage] = useState('Downloading the national timetable…');
  const [error, setError] = useState<string | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);

  const [clockMs, setClockMs] = useState(() => Date.now());
  const [simTime, setSimTime] = useState<number | null>(null);
  const [basemap, setBasemap] = useState<BasemapKey>('dark');
  const [visibleCats, setVisibleCats] = useState<Set<number>>(() => new Set(ALL_CATS));
  const [selectedTrainId, setSelectedTrainId] = useState<string | null>(null);
  const [selectedStationIdx, setSelectedStationIdx] = useState<number | null>(null);
  const [chartOpen, setChartOpen] = useState(false);
  const [follow, setFollow] = useState(true);

  const mapApiRef = useRef<MapApi | null>(null);
  const engineRef = useRef<RadarEngine | null>(null);
  engineRef.current = engine;
  const nowMs = simTime ?? clockMs;
  const nowMsRef = useRef(nowMs);
  nowMsRef.current = nowMs;
  const snapshotRef = useRef<ReturnType<RadarEngine['snapshot']> | null>(null);

  // ---------- opt-in device location (user's own device; local only) ----------
  const deviceLocation = useDeviceLocation();
  const {
    status: locStatus,
    fix: userFix,
    error: locError,
    supported: locSupported,
    start: startLocation,
    stop: stopLocation,
  } = deviceLocation;
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [gpsTrainId, setGpsTrainId] = useState<string | null>(null);
  const [centerUserNonce, setCenterUserNonce] = useState(0);

  // ---------- live NTES feed (polled independently of the map clock) ----------
  const { feed: liveFeed, receivedAt: liveReceivedAt, error: liveError } = useLiveFeed(10_000);
  const schedulesState = useLiveSchedules(
    liveFeed && liveFeed.ok && liveFeed.scheduleVersion != null ? liveFeed.scheduleVersion : null,
  );
  const scheduleMap = schedulesState.schedules;
  const scheduleCount = scheduleMap ? Object.keys(scheduleMap).length : 0;
  const feedTrainCount = liveFeed?.trains.length ?? 0;
  const liveFeedReady = feedIsReady(liveFeed);
  const hasLiveTrains = liveFeedReady && feedTrainCount > 0;
  const hasSchedules = scheduleCount > 0;
  const schedulesErrored = schedulesState.error !== null;

  // If the live fleet is ready but the server's schedule prefetch produced nothing
  // (its failures are hidden in a retry map, returning an empty schedule map), don't
  // stay in "Syncing NTES" forever: fall back to the radar timetable routes after a
  // bounded wait. Schedules arriving/erroring or the feed dropping out resets this.
  const [schedulesTimedOut, setSchedulesTimedOut] = useState(false);
  useEffect(() => {
    if (!hasLiveTrains || hasSchedules || schedulesErrored) {
      setSchedulesTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setSchedulesTimedOut(true), 12_000);
    return () => window.clearTimeout(timer);
  }, [hasLiveTrains, hasSchedules, schedulesErrored]);

  const schedulesReady =
    feedTrainCount === 0 || hasSchedules || schedulesErrored || schedulesTimedOut;
  // Schedule failures use the radar route fallback; don't mark the fleet feed itself stale.
  const liveFeedError = liveError;
  const tracker = useMemo(
    () =>
      deriveTracker({
        simTime,
        feed: liveFeed,
        receivedAt: liveReceivedAt,
        error: liveFeedError,
        schedulesReady,
      }),
    [simTime, liveFeed, liveReceivedAt, liveFeedError, schedulesReady],
  );

  // ---------- live clock ----------
  useEffect(() => {
    const id = window.setInterval(() => setClockMs(Date.now()), 1000);
    const onVis = () => {
      if (!document.hidden) setClockMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // ---------- load + build engine ----------
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    setError(null);
    setLoadStage('Downloading the national timetable…');

    (async () => {
      try {
        const [res, extra] = await Promise.all([
          fetch(DATA_URL, { signal: ctrl.signal }),
          fetchExtraTrains(ctrl.signal).catch((err) => {
            if ((err as Error)?.name === 'AbortError') throw err;
            return null;
          }),
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status} while fetching ${DATA_URL}`);
        const rawData = (await res.json()) as RadarData;
        const data = mergeExtraTrains(rawData, extra);
        if (cancelled) return;
        setLoadStage(
          `Plotting ${data.trains.length.toLocaleString('en-IN')} trains across ${data.stations.length.toLocaleString('en-IN')} stations…`,
        );
        // Let the browser paint the stage text before the synchronous build.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 60));
        if (cancelled) return;
        const built = new RadarEngine(data);
        if (cancelled) return;
        setEngine(built);
      } catch (err) {
        if (cancelled || ctrl.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Unknown error';
        setError(`Could not load the timetable dataset (${msg}). Make sure public/data/radar.json is being served.`);
      }
    })();

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [loadNonce]);

  // ---------- derive snapshot for the current instant ----------
  // Live mode: verified NTES running set + interpolation. Time-travel (sim) and the
  // pre-first-sweep / API-failure fallback replay the published timetable instead.
  const snapshot = useMemo(() => {
    if (!engine) return null;
    if (simTime === null && feedIsReady(liveFeed) && schedulesReady) {
      return engine.liveSnapshot(liveFeed, nowMs, scheduleCount > 0 ? scheduleMap : null);
    }
    return engine.snapshot(nowMs);
  }, [engine, nowMs, simTime, liveFeed, schedulesReady, scheduleMap, scheduleCount]);

  // Optional onboard GPS override: when the user opts in for a live train, use their
  // device's actual coordinates for that train's marker (snapped progress along its route).
  const viewSnapshot = useMemo(() => {
    if (
      !engine ||
      !snapshot ||
      simTime !== null ||
      !gpsTrainId ||
      !userFix ||
      snapshot.mode !== 'live' ||
      !snapshot.byId.has(gpsTrainId)
    ) {
      return snapshot;
    }
    return engine.withDeviceGps(snapshot, gpsTrainId, userFix);
  }, [engine, snapshot, simTime, gpsTrainId, userFix]);
  snapshotRef.current = viewSnapshot;
  const selectedTrain = useMemo(
    () => (engine && selectedTrainId ? (engine.byId.get(selectedTrainId) ?? null) : null),
    [engine, selectedTrainId],
  );

  // ---------- deep link on first load ----------
  useEffect(() => {
    if (!engine) return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('train');
    const st = params.get('station');
    if (t && engine.byId.has(t)) {
      const live =
        snapshotRef.current?.byId.has(t) ?? engine.getLive(engine.byId.get(t)!, nowMsRef.current) !== null;
      setSelectedTrainId(t);
      setSelectedStationIdx(null);
      setFollow(live);
    } else if (st) {
      const idx = resolveStation(engine, st);
      if (idx !== null) {
        setSelectedStationIdx(idx);
        setSelectedTrainId(null);
        setFollow(false);
      }
    }
  }, [engine]);

  // ---------- keep URL shareable ----------
  useEffect(() => {
    if (!engine) return;
    const url = new URL(window.location.href);
    if (selectedTrainId) {
      url.searchParams.set('train', selectedTrainId);
      url.searchParams.delete('station');
    } else if (selectedStationIdx !== null) {
      const station = engine.stations[selectedStationIdx];
      url.searchParams.set('station', station ? station[0] : String(selectedStationIdx));
      url.searchParams.delete('train');
    } else {
      url.searchParams.delete('train');
      url.searchParams.delete('station');
    }
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(null, '', next);
    }
  }, [engine, selectedTrainId, selectedStationIdx]);

  // ---------- actions ----------
  const handleSelectTrain = useCallback((id: string) => {
    const eng = engineRef.current;
    if (!eng) return;
    const train = eng.byId.get(id);
    if (!train) return;
    const live = snapshotRef.current?.byId.has(id) ?? engineRef.current?.getLive(train, nowMsRef.current) !== null;
    setSelectedTrainId(id);
    setSelectedStationIdx(null);
    setFollow(live);
  }, []);

  const handleSelectStation = useCallback((idx: number) => {
    setSelectedStationIdx(idx);
    setSelectedTrainId(null);
    setFollow(false);
  }, []);

  const handleClosePanels = useCallback(() => {
    setSelectedTrainId(null);
    setSelectedStationIdx(null);
    setFollow(false);
  }, []);

  const handleToggleFollow = useCallback(() => setFollow((f) => !f), []);
  const handleMapDrag = useCallback(() => setFollow(false), []);

  const handleToggleCat = useCallback((idx: number) => {
    setVisibleCats((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }, []);
  const handleShowAllCats = useCallback(() => setVisibleCats(new Set(ALL_CATS)), []);
  const handleSimTime = useCallback((ms: number | null) => setSimTime(ms), []);
  const handleSelectBasemap = useCallback((next: BasemapKey) => setBasemap(next), []);

  const handleZoomIn = useCallback(() => mapApiRef.current?.zoomIn(), []);
  const handleZoomOut = useCallback(() => mapApiRef.current?.zoomOut(), []);
  const handleResetView = useCallback(() => mapApiRef.current?.resetView(), []);

  const handleLocate = useCallback(() => {
    setNearbyOpen(true);
    setCenterUserNonce((n) => n + 1);
    if (locStatus !== 'active' && locStatus !== 'requesting') startLocation();
  }, [locStatus, startLocation]);

  const handleStopLocation = useCallback(() => {
    stopLocation();
    setGpsTrainId(null);
    setNearbyOpen(false);
  }, [stopLocation]);

  const handleToggleGps = useCallback(
    (trainId: string) => {
      if (gpsTrainId === trainId) {
        setGpsTrainId(null);
        return;
      }
      setGpsTrainId(trainId);
      if (locStatus !== 'active' && locStatus !== 'requesting') startLocation();
    },
    [gpsTrainId, locStatus, startLocation],
  );

  const handleStopGps = useCallback(() => setGpsTrainId(null), []);
  const handleCenterUser = useCallback(() => setCenterUserNonce((n) => n + 1), []);
  const handleCloseNearby = useCallback(() => {
    // Closing the nearby panel also ends location sharing / onboard GPS override.
    stopLocation();
    setGpsTrainId(null);
    setNearbyOpen(false);
  }, [stopLocation]);
  const openChart = useCallback(() => setChartOpen(true), []);
  const closeChart = useCallback(() => setChartOpen(false), []);
  const chartDefaults = useMemo(() => {
    let boarding = '';
    if (selectedTrainId && engine) {
      const t = engine.byId.get(selectedTrainId);
      if (t) boarding = radarToNtesStationCode(engine.stations[t.sourceStation]?.[0] ?? '');
    } else if (selectedStationIdx !== null && engine) {
      boarding = radarToNtesStationCode(engine.stations[selectedStationIdx]?.[0] ?? '');
    }
    const startDate =
      selectedTrainId && viewSnapshot ? viewSnapshot.byId.get(selectedTrainId)?.live?.startDate : undefined;
    return { trainNo: selectedTrainId ?? '', boarding, startDate };
  }, [selectedTrainId, selectedStationIdx, engine, viewSnapshot]);

  const handleRetry = useCallback(() => {
    setEngine(null);
    setError(null);
    setLoadStage('Downloading the national timetable…');
    setLoadNonce((n) => n + 1);
  }, []);

  // Stop following if time-travel makes the selected train inactive.
  useEffect(() => {
    if (!viewSnapshot || !selectedTrainId) return;
    if (follow && !viewSnapshot.byId.has(selectedTrainId)) setFollow(false);
  }, [viewSnapshot, selectedTrainId, follow]);

  // Clear onboard GPS tracking when that train stops being live (or in SIM mode).
  useEffect(() => {
    if (!gpsTrainId || !viewSnapshot) return;
    if (viewSnapshot.mode !== 'live' || !viewSnapshot.byId.has(gpsTrainId)) setGpsTrainId(null);
  }, [gpsTrainId, viewSnapshot]);

  // Esc closes the overlay panels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (selectedTrainId || selectedStationIdx !== null) handleClosePanels();
      else if (nearbyOpen) setNearbyOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTrainId, selectedStationIdx, nearbyOpen, handleClosePanels]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#05070d] text-slate-100">
      {engine && viewSnapshot ? (
        <>
          <Suspense fallback={<div className="absolute inset-0 bg-[#05070d]" />}>
            <MapView
              engine={engine}
              snapshot={viewSnapshot}
              selectedTrain={selectedTrain}
              selectedStationIdx={selectedStationIdx}
              visibleCats={visibleCats}
              basemap={basemap}
              follow={follow}
              userFix={userFix}
              centerUserNonce={centerUserNonce}
              apiRef={mapApiRef}
              onSelectTrain={handleSelectTrain}
              onMapDrag={handleMapDrag}
            />
          </Suspense>

          <TopBar
            engine={engine}
            snapshot={viewSnapshot}
            clockMs={clockMs}
            simTime={simTime}
            tracker={tracker}
            onSimTime={handleSimTime}
            onSelectTrain={handleSelectTrain}
            onSelectStation={handleSelectStation}
            onOpenChart={openChart}
          />

          <FiltersPanel
            visible={visibleCats}
            counts={viewSnapshot.counts}
            total={viewSnapshot.total}
            movingCount={viewSnapshot.movingCount}
            haltedCount={viewSnapshot.haltedCount}
            tracker={tracker}
            clockMs={clockMs}
            onToggle={handleToggleCat}
            onShowAll={handleShowAllCats}
          />
          <CategoryStrip visible={visibleCats} counts={viewSnapshot.counts} onToggle={handleToggleCat} />

          <MapControls
            basemap={basemap}
            locationStatus={locStatus}
            locationActive={Boolean(userFix)}
            onLocate={handleLocate}
            onSelectBasemap={handleSelectBasemap}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onReset={handleResetView}
          />

          {nearbyOpen && (
            <NearbyPanel
              engine={engine}
              snapshot={viewSnapshot}
              status={locStatus}
              fix={userFix}
              error={locError}
              supported={locSupported}
              gpsTrainId={gpsTrainId}
              onRetry={startLocation}
              onStop={handleStopLocation}
              onCenter={handleCenterUser}
              onClose={handleCloseNearby}
              onSelectTrain={handleSelectTrain}
              onSelectStation={handleSelectStation}
              onStopGps={handleStopGps}
            />
          )}

          {selectedTrain && (
            <TrainPanel
              key={selectedTrain.id}
              engine={engine}
              train={selectedTrain}
              snapshot={viewSnapshot}
              simulated={simTime !== null}
              follow={follow}
              deviceLocation={{ status: locStatus, fix: userFix, error: locError }}
              gpsActive={gpsTrainId === selectedTrain.id}
              onToggleGps={() => handleToggleGps(selectedTrain.id)}
              onToggleFollow={handleToggleFollow}
              onClose={handleClosePanels}
              onSelectStation={handleSelectStation}
            />
          )}

          {selectedStationIdx !== null && engine.stations[selectedStationIdx] && (
            <StationPanel
              key={selectedStationIdx}
              engine={engine}
              stationIdx={selectedStationIdx}
              snapshot={viewSnapshot}
              simulated={simTime !== null}
              onClose={handleClosePanels}
              onSelectTrain={handleSelectTrain}
            />
          )}

          {chartOpen && (
            <ChartPanel
              engine={engine}
              schedules={scheduleMap}
              defaultTrainNo={chartDefaults.trainNo}
              defaultBoarding={chartDefaults.boarding}
              defaultStartDate={chartDefaults.startDate}
              onClose={closeChart}
            />
          )}
        </>
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 70% 55% at 50% 42%, rgba(168,85,247,0.12), transparent 65%), #05070d',
          }}
        />
      )}

      {!engine && <LoadingScreen stage={loadStage} error={error} onRetry={handleRetry} />}
    </div>
  );
}
