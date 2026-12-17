import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CategoryStrip, FiltersPanel } from '../src/components/FiltersPanel';
import { LoadingScreen } from '../src/components/LoadingScreen';
import { MapControls } from '../src/components/MapControls';
import { NearbyPanel } from '../src/components/NearbyPanel';
import { RadarMap } from '../src/components/RadarMap';
import type { RadarMapHandle } from '../src/components/RadarMap.types';
import { SearchOverlay } from '../src/components/SearchOverlay';
import { StationPanel } from '../src/components/StationPanel';
import { TimeTravelModal } from '../src/components/TimeTravelModal';
import { TopBar } from '../src/components/TopBar';
import { TrainPanel } from '../src/components/TrainPanel';
import { DATASET_URL } from '../src/api';
import { RadarEngine, type Snapshot } from '../src/core/engine';
import { deriveTracker, feedIsReady } from '../src/core/live';
import type { BasemapKey, RadarData } from '../src/core/types';
import { useDeviceLocation, useLiveFeed, useLiveSchedules } from '../src/hooks';
import { C, F } from '../src/theme';

const ALL_CATS = [0, 1, 2, 3];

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

function isWeb() {
  return Platform.OS === 'web' && typeof window !== 'undefined';
}

export default function HomeScreen() {
  const { width } = useWindowDimensions();
  const desktop = width >= 1024;
  const insets = useSafeAreaInsets();

  const [engine, setEngine] = useState<RadarEngine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadStage, setLoadStage] = useState('Downloading the national timetable…');
  const [loadNonce, setLoadNonce] = useState(0);

  const [clockMs, setClockMs] = useState(() => Date.now());
  const [simTime, setSimTime] = useState<number | null>(null);
  const [basemap, setBasemap] = useState<BasemapKey>('dark');
  const [visibleCats, setVisibleCats] = useState<Set<number>>(() => new Set(ALL_CATS));
  const [selectedTrainId, setSelectedTrainId] = useState<string | null>(null);
  const [selectedStationIdx, setSelectedStationIdx] = useState<number | null>(null);
  const [follow, setFollow] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [clockOpen, setClockOpen] = useState(false);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [gpsTrainId, setGpsTrainId] = useState<string | null>(null);
  const [centerUserNonce, setCenterUserNonce] = useState(0);

  const mapHandleRef = useRef<RadarMapHandle | null>(null);
  const engineRef = useRef<RadarEngine | null>(null);
  engineRef.current = engine;
  const nowMs = simTime ?? clockMs;
  const nowMsRef = useRef(nowMs);
  nowMsRef.current = nowMs;
  const snapshotRef = useRef<Snapshot | null>(null);

  // ---------- opt-in device location (local only) ----------
  const deviceLocation = useDeviceLocation();
  const {
    status: locStatus,
    fix: userFix,
    error: locError,
    supported: locSupported,
    start: startLocation,
    stop: stopLocation,
  } = deviceLocation;

  // ---------- live feed (polled independently of the map clock) ----------
  const { feed: liveFeed, receivedAt: liveReceivedAt, error: liveError } = useLiveFeed(10_000);
  const schedulesState = useLiveSchedules(
    liveFeed && liveFeed.ok && liveFeed.scheduleVersion != null ? liveFeed.scheduleVersion : null,
  );
  const scheduleMap = schedulesState.schedules;
  const scheduleCount = scheduleMap ? Object.keys(scheduleMap).length : 0;
  const feedTrainCount = liveFeed?.trains.length ?? 0;
  const schedulesReady = feedTrainCount === 0 || scheduleCount > 0 || schedulesState.error !== null;
  const liveFeedError = liveError ?? schedulesState.error;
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

  // ---------- clock ----------
  useEffect(() => {
    const id = setInterval(() => setClockMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // ---------- load dataset + build engine ----------
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    setError(null);
    setLoadStage('Downloading the national timetable…');
    (async () => {
      try {
        const res = await fetch(DATASET_URL, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status} while fetching timetable data`);
        const data = (await res.json()) as RadarData;
        if (cancelled) return;
        setLoadStage(
          `Plotting ${data.trains.length.toLocaleString('en-IN')} trains across ${data.stations.length.toLocaleString('en-IN')} stations…`,
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 40));
        if (cancelled) return;
        setEngine(new RadarEngine(data));
      } catch (err) {
        if (cancelled || ctrl.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Unknown error';
        setError(`Could not load the timetable dataset (${msg}). Make sure the live backend is running and reachable.`);
      }
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [loadNonce]);

  // ---------- snapshots ----------
  const snapshot = useMemo(() => {
    if (!engine) return null;
    if (simTime === null && feedIsReady(liveFeed) && schedulesReady) {
      return engine.liveSnapshot(liveFeed, nowMs, scheduleCount > 0 ? scheduleMap : null);
    }
    return engine.snapshot(nowMs);
  }, [engine, nowMs, simTime, liveFeed, schedulesReady, scheduleMap, scheduleCount]);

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

  // ---------- deep link on web ----------
  useEffect(() => {
    if (!engine || !isWeb()) return;
    const params = new URLSearchParams(window.location.search);
    const t = params.get('train');
    const st = params.get('station');
    if (t && engine.byId.has(t)) {
      const live = snapshotRef.current?.byId.has(t) || engine.getLive(engine.byId.get(t)!, nowMsRef.current) !== null;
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

  useEffect(() => {
    if (!engine || !isWeb()) return;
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
    const cur = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== cur) window.history.replaceState(null, '', next);
  }, [engine, selectedTrainId, selectedStationIdx]);

  // ---------- actions ----------
  const handleSelectTrain = useCallback((id: string) => {
    const eng = engineRef.current;
    if (!eng) return;
    const train = eng.byId.get(id);
    if (!train) return;
    const live = snapshotRef.current?.byId.has(id) || eng.getLive(train, nowMsRef.current) !== null;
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
  const handleToggleBasemap = useCallback(() => setBasemap((b) => (b === 'dark' ? 'light' : 'dark')), []);
  const handleZoomIn = useCallback(() => mapHandleRef.current?.zoomIn(), []);
  const handleZoomOut = useCallback(() => mapHandleRef.current?.zoomOut(), []);
  const handleResetView = useCallback(() => mapHandleRef.current?.resetView(), []);
  const handleRetry = useCallback(() => {
    setEngine(null);
    setError(null);
    setLoadStage('Downloading the national timetable…');
    setLoadNonce((n) => n + 1);
  }, []);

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
  const handleCloseNearby = useCallback(() => setNearbyOpen(false), []);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const openClock = useCallback(() => setClockOpen(true), []);

  // Stop following if selection becomes inactive.
  useEffect(() => {
    if (!viewSnapshot || !selectedTrainId) return;
    if (follow && !viewSnapshot.byId.has(selectedTrainId)) setFollow(false);
  }, [viewSnapshot, selectedTrainId, follow]);

  // Clear onboard GPS tracking when that train stops being live (or in SIM mode).
  useEffect(() => {
    if (!gpsTrainId || !viewSnapshot) return;
    if (viewSnapshot.mode !== 'live' || !viewSnapshot.byId.has(gpsTrainId)) setGpsTrainId(null);
  }, [gpsTrainId, viewSnapshot]);

  // Web keyboard shortcuts: ⌘K / Ctrl+K search, Esc closes overlays.
  useEffect(() => {
    if (!isWeb()) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        if (selectedTrainId || selectedStationIdx !== null) handleClosePanels();
        else if (nearbyOpen) setNearbyOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTrainId, selectedStationIdx, nearbyOpen, handleClosePanels]);

  if (!engine || !viewSnapshot) {
    return <LoadingScreen stage={loadStage} error={error} onRetry={handleRetry} />;
  }

  const liveSnapshotReady = viewSnapshot.mode === 'live';

  return (
    <View style={styles.root}>
      <RadarMap
        engine={engine}
        snapshot={viewSnapshot}
        selectedTrain={selectedTrain}
        selectedStationIdx={selectedStationIdx}
        visibleCats={visibleCats}
        basemap={basemap}
        follow={follow}
        userFix={userFix}
        centerUserNonce={centerUserNonce}
        mapRef={mapHandleRef}
        onSelectTrain={handleSelectTrain}
        onMapDrag={handleMapDrag}
      />

      <TopBar
        snapshot={viewSnapshot}
        clockMs={clockMs}
        simTime={simTime}
        tracker={tracker}
        onOpenSearch={openSearch}
        onOpenClock={openClock}
      />

      {desktop && (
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
      )}
      {!desktop && <CategoryStrip visible={visibleCats} counts={viewSnapshot.counts} onToggle={handleToggleCat} />}

      <MapControls
        basemap={basemap}
        locationStatus={locStatus}
        locationActive={Boolean(userFix)}
        desktop={desktop}
        onLocate={handleLocate}
        onToggleBasemap={handleToggleBasemap}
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
          desktop={desktop}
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
          desktop={desktop}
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
          desktop={desktop}
          onClose={handleClosePanels}
          onSelectTrain={handleSelectTrain}
        />
      )}

      {liveSnapshotReady ? null : (
        <View pointerEvents="none" style={[styles.fallbackBanner, { top: insets.top + 90 }]}>
          <Text style={styles.fallbackBannerText}>
            {tracker.mode === 'sim'
              ? 'SIM · timetable replay'
              : tracker.mode === 'syncing'
                ? 'Syncing NTES live data…'
                : 'Timetable estimate'}
          </Text>
        </View>
      )}

      <SearchOverlay
        visible={searchOpen}
        engine={engine}
        snapshot={viewSnapshot}
        onClose={() => setSearchOpen(false)}
        onSelectTrain={handleSelectTrain}
        onSelectStation={handleSelectStation}
      />
      <TimeTravelModal
        visible={clockOpen}
        clockMs={clockMs}
        simTime={simTime}
        onApply={handleSimTime}
        onClose={() => setClockOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  fallbackBanner: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.25)',
    backgroundColor: 'rgba(8,12,22,0.86)',
    zIndex: 25,
  },
  fallbackBannerText: { fontFamily: F.bodySemi, fontSize: 9.5, letterSpacing: 0.8, color: 'rgba(253,230,138,0.85)' },
});
