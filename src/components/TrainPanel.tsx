import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowRight, CalendarClock, ChevronDown, Compass, Crosshair, Info, Moon, Radio, RefreshCw, TrainFront, X } from 'lucide-react';
import { shiftIsoDate } from '../lib/chart';
import { fetchTrainSchedule } from '../lib/api';
import { CATEGORIES } from '../lib/categories';
import { TrainRuntime, type LiveRoute, type LiveTrain, type RadarEngine, type Snapshot } from '../lib/engine';
import type { ExtraTrainInput } from '../lib/extraTrains';
import {
  describeAbsMin,
  formatAbsMinClock,
  formatDelayMinutes,
  formatDuration,
  formatEta,
  formatMinutesAgo,
  fromIstInputValue,
  prettyStation,
  toIstInputValue,
  type AbsMinDateLabel,
} from '../lib/format';
import { useTrainRun } from '../lib/hooks';
import { NTES_TO_RADAR_STATION } from '../lib/live';
import type { DeviceLocationFix, DeviceLocationStatus, NtesRunStop, RawTrain } from '../lib/types';

interface TrainPanelProps {
  engine: RadarEngine;
  train: TrainRuntime;
  snapshot: Snapshot;
  simulated: boolean;
  follow: boolean;
  deviceLocation: { status: DeviceLocationStatus; fix: DeviceLocationFix | null; error: string | null };
  gpsActive: boolean;
  onToggleGps: () => void;
  onToggleFollow: () => void;
  onClose: () => void;
  onSelectStation: (stationIdx: number) => void;
}

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-IN');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function isoToNtesDate(iso: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return undefined;
  const mon = MONTHS[Number(m[2]) - 1];
  if (!mon) return undefined;
  return `${Number(m[3])}-${mon}-${m[1]}`;
}

/** Compact duration without the "in " prefix: 42m, 1h 05m, 2d 3h. */
function etaShort(minutes: number): string {
  return formatEta(minutes).replace('in ', '');
}

function dayChip(info: AbsMinDateLabel): string {
  if (info.dayOffset === 0) return 'Today';
  if (info.dayOffset === 1) return 'Tomorrow';
  if (info.dayOffset === -1) return 'Yesterday';
  return info.shortDate;
}

function lineClamp2(text: string, max = 150): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function TrainPanel({
  engine,
  train: baseTrain,
  snapshot: appSnapshot,
  simulated,
  follow,
  deviceLocation,
  gpsActive,
  onToggleGps,
  onToggleFollow,
  onClose,
  onSelectStation,
}: TrainPanelProps) {
  // Date picker is local to this train sheet only: it computes a small train-specific
  // snapshot for the chosen date without touching the app's clock/map, and fetches the
  // train's current NTES schedule so date changes use fresh data.
  const [dateOverride, setDateOverride] = useState<string | null>(null);
  const [freshSchedule, setFreshSchedule] = useState<ExtraTrainInput | null>(null);
  const [freshLoading, setFreshLoading] = useState(false);
  const [freshError, setFreshError] = useState<string | null>(null);
  const appDate = toIstInputValue(appSnapshot.nowMs).slice(0, 10);
  const selectedDate = dateOverride ?? appDate;
  const isFutureDate = dateOverride !== null && dateOverride > appDate;
  const changeDate = (dateIso: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
    setDateOverride(dateIso === appDate ? null : dateIso);
  };

  useEffect(() => {
    if (!dateOverride) {
      setFreshSchedule(null);
      setFreshLoading(false);
      setFreshError(null);
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    setFreshSchedule(null);
    setFreshError(null);
    setFreshLoading(true);
    fetchTrainSchedule(baseTrain.id, ctrl.signal)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.schedule) {
          setFreshSchedule(res.schedule);
          setFreshError(null);
        } else {
          setFreshError(res.error || 'Fresh NTES schedule unavailable');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if ((err as Error)?.name === 'AbortError') return;
        setFreshError(err instanceof Error ? err.message : 'Fresh NTES schedule unavailable');
      })
      .finally(() => {
        if (!cancelled) setFreshLoading(false);
      });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [dateOverride, baseTrain.id]);

  // Rebuild this train's runtime from the fresh NTES schedule when a date override is active.
  const freshTrain = useMemo(() => {
    if (!dateOverride || !freshSchedule) return null;
    const flat: number[] = [];
    for (const stop of freshSchedule.p) {
      const code = String(stop?.[0] || '').trim().toUpperCase();
      const idx = engine.stationIndexForCode(code);
      if (idx < 0) continue;
      const arr = Math.max(0, Math.round(Number(stop[1]) || 0));
      const dep = Math.max(arr, Math.round(Number(stop[2]) || arr));
      flat.push(idx, arr, dep);
    }
    if (flat.length < 6) return null;
    const raw: RawTrain = {
      n: baseTrain.id,
      m: freshSchedule.m || baseTrain.name,
      t: freshSchedule.t || baseTrain.type,
      c: freshSchedule.c ?? baseTrain.cat,
      s: flat[0],
      d: flat[flat.length - 3],
      o: freshSchedule.o ?? baseTrain.originTodMin,
      r: freshSchedule.r ?? baseTrain.days,
      k: freshSchedule.k ?? Math.max(1, Math.round(baseTrain.totalKm)),
      u: freshSchedule.u ?? flat[flat.length - 1],
      p: flat,
    };
    return new TrainRuntime(raw, baseTrain.index, engine.stations);
  }, [dateOverride, freshSchedule, baseTrain, engine]);

  const train = freshTrain ?? baseTrain;
  const snapshot = useMemo<Snapshot>(() => {
    if (!dateOverride) return appSnapshot;
    // Future dates show a scheduled/upcoming view (no journey has started yet),
    // evaluated at the start of that day rather than "today's clock time" on that day.
    const timePart = isFutureDate ? 'T00:00' : toIstInputValue(appSnapshot.nowMs).slice(10);
    const targetMs = fromIstInputValue(`${dateOverride}${timePart}`);
    if (targetMs === null) return appSnapshot;
    const liveTrain = isFutureDate ? null : engine.getLive(train, targetMs);
    const { dayIndex, nowMin } = engine.istNow(targetMs);
    const byId = new Map<string, LiveTrain>();
    if (liveTrain) byId.set(train.id, liveTrain);
    const counts = [0, 0, 0, 0];
    if (liveTrain) counts[liveTrain.train.cat] = 1;
    return {
      mode: 'timetable',
      nowMs: targetMs,
      nowMin,
      dayIndex,
      live: liveTrain ? [liveTrain] : [],
      byId,
      counts,
      total: liveTrain ? 1 : 0,
      movingCount: liveTrain?.phase === 'moving' ? 1 : 0,
      haltedCount: liveTrain?.phase === 'halted' ? 1 : 0,
      avgSpeedKmh: liveTrain ? liveTrain.speedKmh : 0,
    };
  }, [appSnapshot, dateOverride, engine, isFutureDate, train]);

  const live: LiveTrain | null = snapshot.byId.get(train.id) ?? null;
  const isGps = Boolean(live?.live?.gps);
  const gpsInfo = live?.live?.gps;
  const isLiveSnapshot = snapshot.mode === 'live';
  const isNtesLive = Boolean(live?.live);
  const route: LiveRoute | null = live?.route ?? null;
  const nextRun = live ? null : engine.nextRun(train, isFutureDate ? snapshot.nowMs - 1 : snapshot.nowMs);
  const meta = CATEGORIES[train.cat] ?? CATEGORIES[3];
  const origin = engine.stations[train.sourceStation];
  const dest = engine.stations[train.destStation];
  const refDay = snapshot.dayIndex;
  const depAbs = live ? live.originDepAbsMin : nextRun ? nextRun.depAbsMin : refDay * 1440 + train.originTodMin;

  // NTES stop-level detail (actual/expected times, platforms, coach order).
  const runStartDate = dateOverride ? isoToNtesDate(dateOverride) : live?.live?.startDate;
  const runEnabled = (isLiveSnapshot && live != null) || (Boolean(dateOverride) && !isFutureDate);
  const { data: runData, loading: runLoading, error: runError } = useTrainRun(
    train.id,
    runStartDate,
    runEnabled,
    30_000,
  );
  const run = runData?.ok && runData.run ? runData.run : null;
  const nextPlatform = run
    ? (run.stops.find((s) => s.code === run.nextStoppageCode && s.platform)?.platform ?? '')
    : '';

  // Header identity: NTES current route wins for live trains (the open timetable dataset
  // can pair some train numbers with stale/other routes).
  const headerName = route ? route.name : train.name;
  const headerSrcCode = route ? route.srcCode : origin[0];
  const headerSrcName = route ? route.srcName : origin[1];
  const headerDstCode = route ? route.dstCode : dest[0];
  const headerDstName = route ? route.dstName : dest[1];
  const headerSrcIdx = route ? engine.stationIndexForCode(route.srcCode) : train.sourceStation;
  const headerDstIdx = route ? engine.stationIndexForCode(route.dstCode) : train.destStation;

  const passedCount = live
    ? route
      ? live.phase === 'moving'
        ? live.segIndex + 1
        : live.segIndex
      : live.phase === 'moving'
        ? live.nextIdx
        : live.segIndex
    : 0;
  const haltedIdx = live && live.phase === 'halted' ? live.segIndex : null;
  const nextIdx = live ? live.nextIdx : -1;
  const [expandedSegments, setExpandedSegments] = useState<Set<number>>(() => new Set());
  const togglePassingSegment = (index: number) => {
    setExpandedSegments((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };
  const focusIdx = live ? (live.phase === 'halted' ? live.segIndex : live.nextIdx) : 0;

  // Scroll the timeline to the live position whenever the selected train or its next stop changes.
  const asideRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const targetRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const t = targetRef.current;
      if (!t) return;
      // On mobile the whole bottom sheet scrolls; on desktop only the timeline does.
      const desktop = window.matchMedia('(min-width: 1024px)').matches;
      const container = desktop ? scrollRef.current : asideRef.current;
      if (!container) return;
      const rect = t.getBoundingClientRect();
      const box = container.getBoundingClientRect();
      container.scrollTop += rect.top - box.top - container.clientHeight * 0.34;
    });
    return () => cancelAnimationFrame(raf);
  }, [train.id, focusIdx]);

  const radarNextStation = live && !route ? engine.stations[train.stationIds[live.nextIdx]] : null;
  const radarHaltStation = live && !route && live.phase === 'halted' ? engine.stations[train.stationIds[live.segIndex]] : null;
  const nextStopLabel = live
    ? route
      ? {
          name: prettyStation(route.stops[live.nextIdx]?.name ?? ''),
          code: route.stops[live.nextIdx]?.code ?? '',
        }
      : radarNextStation
        ? { name: prettyStation(radarNextStation[1]), code: radarNextStation[0] }
        : null
    : null;
  const haltStopLabel = live
    ? route
      ? live.phase === 'halted' && route.stops[live.segIndex]
        ? { name: prettyStation(route.stops[live.segIndex].name), code: route.stops[live.segIndex].code }
        : null
      : radarHaltStation
        ? { name: prettyStation(radarHaltStation[1]), code: radarHaltStation[0] }
        : null
    : null;
  const nextRunInfo = nextRun ? describeAbsMin(nextRun.depAbsMin, refDay) : null;

  const afterDeparture =
    live && live.dayOffset < 0
      ? `Departed ${-live.dayOffset === 1 ? 'yesterday' : `${-live.dayOffset}d ago`} · ${formatAbsMinClock(live.originDepAbsMin)} IST`
      : `Departed ${formatAbsMinClock(live?.originDepAbsMin ?? 0)} IST`;

  // Prefer NTES run-detail delay (LDEL, fresh & authoritative) over the fleet report text.
  const delayMin: number | null = live?.live
    ? (run?.delayMin ?? live.live.delayMin ?? null)
    : null;
  // Unknown fleet delay falls back to 0 for minor-stop shift until NTES LDEL is available.
  const currentDelayMin = delayMin ?? 0;

  // When NTES run detail is loaded, prefer its projection for the next stop's expected
  // arrival and the current halt's expected departure (the fleet interpolation only
  // knows the reported event time).
  const findRunStop = (code: string | undefined): NtesRunStop | null => {
    if (!run || !code) return null;
    for (const s of run.stops) {
      if (s.code === code || (NTES_TO_RADAR_STATION[s.code] ?? s.code) === code) return s;
    }
    return null;
  };
  const routeNextStop = live && route ? route.stops[live.nextIdx] : null;
  const runNextStop = findRunStop(routeNextStop?.code);
  let nextArrDisplayAbsMin = live ? live.nextArrAbsMin : 0;
  if (runNextStop) {
    const fromRun =
      runNextStop.etaAbs ?? (runNextStop.staAbs != null ? runNextStop.staAbs + (runNextStop.delayArrMin ?? 0) : null);
    if (fromRun != null) nextArrDisplayAbsMin = fromRun;
  }
  const etaDisplayMin = live ? Math.max(0, nextArrDisplayAbsMin - snapshot.nowMin) : 0;

  let haltDepDisplayAbsMin = live ? live.haltDepAbsMin : null;
  if (live && route && live.phase === 'halted') {
    const runHalt = findRunStop(route.stops[live.segIndex]?.code);
    const fromRun =
      runHalt?.etdAbs ??
      (runHalt?.stdAbs != null ? runHalt.stdAbs + (runHalt.delayDepMin ?? 0) : null);
    if (fromRun != null) haltDepDisplayAbsMin = fromRun;
  }

  const nextArrClock = live ? formatAbsMinClock(nextArrDisplayAbsMin) : '';
  const haltDepClock = live && haltDepDisplayAbsMin != null ? formatAbsMinClock(haltDepDisplayAbsMin) : '';
  const haltRemain = live && haltDepDisplayAbsMin != null ? haltDepDisplayAbsMin - snapshot.nowMin : 0;
  const reportStationName = live?.live
    ? live.live.eventStationName ||
      (route ? (route.stops[live.live.eventStopIdx]?.name ?? '') : '') ||
      (live ? (engine.stations[train.stationIds[live.segIndex]]?.[1] ?? '') : '')
    : '';

  const scheduledAvg = train.totalKm / (train.durationMin / 60);
  const progressTotalKm = live ? live.totalKm : train.totalKm;
  const progressPercent = live ? live.progress * 100 : 0;

  const srcStationButton = (idx: number, code: string, name: string, align: 'left' | 'right') => {
    const cls = align === 'left' ? 'text-left' : 'text-right';
    const inner = (
      <>
        <div className="font-mono text-[12px] font-semibold leading-none text-white/85 transition group-hover:text-fuchsia-200">
          {code}
        </div>
        <div className="mt-1 truncate text-[10.5px] text-white/45 transition group-hover:text-white/70">
          {prettyStation(name)}
        </div>
      </>
    );
    return idx >= 0 ? (
      <button
        type="button"
        onClick={() => onSelectStation(idx)}
        title={`Open ${prettyStation(name)} station board`}
        className={`group min-w-0 flex-1 ${cls}`}
      >
        {inner}
      </button>
    ) : (
      <div className={`min-w-0 flex-1 ${cls}`}>{inner}</div>
    );
  };

  return (
    <aside
      ref={asideRef}
      className="drawer-shell glass animate-panel-in pointer-events-auto fixed inset-x-0 bottom-0 z-40 flex max-h-[68vh] flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl lg:inset-x-auto lg:bottom-3 lg:right-4 lg:top-[80px] lg:max-h-none lg:w-[406px] lg:overflow-hidden lg:rounded-2xl"
      aria-label={`Train ${train.id} ${headerName}`}
    >
      <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/15 lg:hidden" />

      {/* ---------- Header ---------- */}
      <div className="shrink-0 px-4 pb-3 pt-3 lg:px-5 lg:pt-4">
        <div className="flex items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.12em]"
            style={{ borderColor: `${meta.color}45`, background: `${meta.color}14`, color: meta.color }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
            {meta.label}
          </span>
          {train.type && (
            <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-white/50">
              {train.type}
            </span>
          )}
          <span className="ml-auto flex items-center gap-1">
            {live && (
              <button
                type="button"
                onClick={onToggleFollow}
                aria-pressed={follow}
                title={follow ? 'Camera is following this train — click to stop' : 'Follow this train with the map camera'}
                className={`flex h-8 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold transition ${
                  follow
                    ? 'border-fuchsia-400/45 bg-fuchsia-400/15 text-fuchsia-100 shadow-[0_0_18px_-6px_rgba(232,121,249,0.8)]'
                    : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <Compass className={`h-3.5 w-3.5 ${follow ? 'animate-[spin_9s_linear_infinite]' : ''}`} />
                {follow ? 'Following' : 'Follow'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close train details"
              className="grid h-8 w-8 place-items-center rounded-lg text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>

        <div className="mt-2 flex items-baseline gap-2">
          <span className="shrink-0 font-mono text-[13px] font-semibold tracking-tight text-fuchsia-200/90">
            {train.id}
          </span>
          <h2 className="min-w-0 font-display text-[20px] font-semibold leading-tight tracking-tight text-white lg:text-[21px]">
            {headerName}
          </h2>
        </div>

        {/* Route: clickable source / destination */}
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
          {srcStationButton(headerSrcIdx, headerSrcCode, headerSrcName, 'left')}
          <div className="flex shrink-0 items-center gap-1 px-1 text-white/25">
            <span className="h-px w-4 bg-white/15 sm:w-6" />
            <TrainFront className="h-3.5 w-3.5" style={{ color: meta.color }} />
            <span className="h-px w-4 bg-white/15 sm:w-6" />
          </div>
          {srcStationButton(headerDstIdx, headerDstCode, headerDstName, 'right')}
        </div>

        {/* Date picker: replays the published timetable for the chosen day */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="flex shrink-0 items-center gap-1 text-[8.5px] font-semibold uppercase tracking-[0.14em] text-white/35">
            <CalendarClock className="h-3 w-3 text-fuchsia-300/70" />
            Date
          </span>
          <button
            type="button"
            onClick={() => changeDate(shiftIsoDate(selectedDate, -1))}
            aria-label="Previous day"
            title="Previous day"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-[13px] leading-none text-white/60 transition hover:bg-white/10 hover:text-white active:scale-95"
          >
            ‹
          </button>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => changeDate(e.target.value)}
            aria-label={`View train ${train.id} on date`}
            title="Changing the date replays the published timetable for that day"
            className="h-7 min-w-0 rounded-lg border border-white/10 bg-white/[0.05] px-1.5 font-mono text-[10.5px] text-white outline-none transition [color-scheme:dark] focus:border-fuchsia-400/50 focus:bg-white/[0.07]"
          />
          <button
            type="button"
            onClick={() => changeDate(shiftIsoDate(selectedDate, 1))}
            aria-label="Next day"
            title="Next day"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-[13px] leading-none text-white/60 transition hover:bg-white/10 hover:text-white active:scale-95"
          >
            ›
          </button>
          {dateOverride && (
            <>
              <span
                className="ml-auto flex items-center gap-1 text-[8.5px] font-medium text-white/40"
                title={freshError || (freshSchedule ? 'Fresh NTES schedule loaded for this date' : undefined)}
              >
                {freshLoading ? (
                  <>
                    <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                    Refreshing…
                  </>
                ) : freshError ? (
                  <span className="text-amber-200/65">Cached schedule</span>
                ) : freshSchedule ? (
                  <span className="text-emerald-300/75">Fresh schedule</span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => setDateOverride(null)}
                title="Return this train to the app's current date and live status"
                className="rounded-lg border border-amber-300/25 bg-amber-300/10 px-2 py-1 text-[8.5px] font-semibold uppercase tracking-wider text-amber-200/85 transition hover:bg-amber-300/20"
              >
                Reset date
              </button>
            </>
          )}
        </div>
      </div>

      {/* ---------- Live status + stats ---------- */}
      <div className="shrink-0 space-y-3 px-4 pb-3.5 lg:px-5">
        {live ? (
          <div
            className={`rounded-xl border p-3 ${
              isNtesLive ? 'border-emerald-400/20 bg-emerald-400/[0.06]' : 'border-amber-300/15 bg-amber-300/[0.04]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="relative flex h-2 w-2 shrink-0">
                <span
                  className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${
                    isNtesLive ? 'bg-emerald-400' : 'bg-amber-300'
                  }`}
                />
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${isNtesLive ? 'bg-emerald-400' : 'bg-amber-300'}`}
                />
              </span>
              <span
                className={`text-[9.5px] font-bold uppercase tracking-[0.16em] ${
                  isNtesLive ? 'text-emerald-300' : 'text-amber-200/85'
                }`}
              >
                {isNtesLive
                  ? live.phase === 'moving'
                    ? 'Running · en route'
                    : 'Running · halted'
                  : live.phase === 'moving'
                    ? simulated
                      ? 'Timetable simulation · en route'
                      : 'Timetable estimate · en route'
                    : simulated
                      ? 'Timetable simulation · halted'
                      : 'Timetable estimate · halted'}
              </span>
              {isNtesLive && (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-400/25 bg-emerald-400/10 px-1 py-px text-[8px] font-bold uppercase tracking-[0.1em] text-emerald-200">
                  <Radio className="h-2.5 w-2.5" />
                  NTES live
                </span>
              )}
              {isGps && (
                <span className="inline-flex items-center gap-1 rounded border border-sky-400/30 bg-sky-400/10 px-1 py-px text-[8px] font-bold uppercase tracking-[0.1em] text-sky-200">
                  <Crosshair className="h-2.5 w-2.5" />
                  GPS · your device
                </span>
              )}
              {isNtesLive && delayMin != null && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] ${
                    delayMin > 5
                      ? 'border-amber-300/30 bg-amber-300/10 text-amber-200'
                      : 'border-emerald-400/25 bg-emerald-400/10 text-emerald-200'
                  }`}
                >
                  {delayMin > 0 ? `${formatDelayMinutes(delayMin)} late` : 'On time'}
                </span>
              )}
              <span className="ml-auto shrink-0 font-mono text-[9.5px] text-white/40">{afterDeparture}</span>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-white/75">
              {live.phase === 'moving' && nextStopLabel ? (
                <>
                  Next stop{' '}
                  <span className="font-semibold text-white">{nextStopLabel.name}</span>{' '}
                  <span className="font-mono text-[11px] text-white/45">{nextStopLabel.code}</span> · arrives{' '}
                  <span className="font-mono text-[11.5px] text-white/85">{nextArrClock} IST</span>{' '}
                  <span className={`font-medium ${isNtesLive ? 'text-emerald-300' : 'text-amber-200/85'}`}>
                    ({formatEta(etaDisplayMin)})
                  </span>
                </>
              ) : haltStopLabel ? (
                <>
                  Standing at{' '}
                  <span className="font-semibold text-white">{haltStopLabel.name}</span>{' '}
                  <span className="font-mono text-[11px] text-white/45">{haltStopLabel.code}</span> ·{' '}
                  {isNtesLive ? 'expected departure' : 'departs'}{' '}
                  <span className="font-mono text-[11.5px] text-white/85">{haltDepClock} IST</span>{' '}
                  <span className={`font-medium ${isNtesLive ? 'text-emerald-300' : 'text-amber-200/85'}`}>
                    {haltRemain > 0.5 ? `(${formatEta(haltRemain)})` : '(any moment)'}
                  </span>
                </>
              ) : null}
            </p>
            {live.live && (
              <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-emerald-400/10 pt-2 text-[10px] leading-relaxed text-white/50">
                <Radio className="h-3 w-3 shrink-0 text-emerald-300/70" />
                <span>
                  NTES last report: {live.live.event === 'DR' ? 'departed' : 'arrived at'}{' '}
                  <span className="font-medium text-white/75">{prettyStation(reportStationName)}</span>{' '}
                  <span className="font-mono text-white/40">{live.live.eventCode}</span> at{' '}
                  <span className="font-mono text-white/75">{formatAbsMinClock(live.live.eventAbsMin)} IST</span> ·{' '}
                  {formatMinutesAgo(live.live.reportAgeMin)}
                </span>
              </div>
            )}
            {live.live?.excp && (
              <div className="mt-1.5 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-2 py-1.5 text-[10px] leading-snug text-amber-100/75">
                NTES note: {live.live.excp}
              </div>
            )}
          </div>
        ) : isFutureDate ? (
          <div className="rounded-xl border border-sky-400/20 bg-sky-400/[0.05] p-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-3.5 w-3.5 text-sky-300/80" />
              <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-sky-200/85">
                {nextRun && nextRunInfo?.dayOffset === 0
                  ? 'Scheduled on selected date'
                  : 'Not scheduled on selected date'}
              </span>
            </div>
            {nextRun && nextRunInfo ? (
              <p className="mt-2 text-[12.5px] leading-relaxed text-white/75">
                {nextRunInfo.dayOffset === 0 ? (
                  <>
                    Departs{' '}
                    <span className="font-medium text-white">{nextRunInfo.shortDate.toLowerCase()}</span> at{' '}
                  </>
                ) : (
                  <>
                    No run on this date. Next departure{' '}
                    <span className="font-medium text-white">{nextRunInfo.shortDate.toLowerCase()}</span> at{' '}
                  </>
                )}
                <span className="font-mono text-[11.5px] text-white/85">{nextRunInfo.clock} IST</span> from{' '}
                <span className="font-semibold text-white">{prettyStation(origin[1])}</span>{' '}
                {(() => {
                  const until = nextRun.depAbsMin - engine.istNow(appSnapshot.nowMs).nowMin;
                  return until > 0 ? (
                    <span className="font-medium text-sky-200/90">({formatEta(until)})</span>
                  ) : null;
                })()}
              </p>
            ) : (
              <p className="mt-2 text-[11.5px] leading-relaxed text-white/55">
                No scheduled departure found for this date.
              </p>
            )}
            <div className="mt-1 text-[10px] leading-snug text-white/40">
              Scheduled timetable view for the selected date — the journey has not started yet.
            </div>
          </div>
        ) : nextRun && nextRunInfo ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.035] p-3">
            <div className="flex items-center gap-2">
              <Moon className="h-3.5 w-3.5 text-amber-200/80" />
              <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-amber-200/85">
                Not running right now
              </span>
            </div>
            {isLiveSnapshot && (
              <div className="mt-1.5 text-[10.5px] leading-snug text-white/45">
                NTES does not report this train as running. The next departure below is from the published
                timetable dataset.
              </div>
            )}
            <p className="mt-2 text-[12.5px] leading-relaxed text-white/75">
              Next scheduled departure{' '}
              <span className="font-medium text-white">{nextRunInfo.dayLabel.toLowerCase()}</span> at{' '}
              <span className="font-mono text-[11.5px] text-white/85">{nextRunInfo.clock} IST</span> from{' '}
              <span className="font-semibold text-white">{prettyStation(origin[1])}</span>{' '}
              <span className="font-medium text-amber-200/90">({formatEta(nextRun.minutesUntil)})</span>
            </p>
          </div>
        ) : isLiveSnapshot ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.035] p-3">
            <div className="flex items-center gap-2">
              <Moon className="h-3.5 w-3.5 text-amber-200/80" />
              <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-amber-200/85">
                Not running right now
              </span>
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-white/55">
              NTES does not report this train as running, and no future timetable departure was found.
            </p>
          </div>
        ) : null}

        {live && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 ${
              isGps ? 'border-sky-400/25 bg-sky-400/[0.06]' : 'border-white/[0.07] bg-white/[0.025]'
            }`}
          >
            <Crosshair className={`h-4 w-4 shrink-0 ${isGps ? 'text-sky-300' : 'text-white/40'}`} />
            <div className="min-w-0 flex-1 text-[10px] leading-snug">
              <div
                className={`text-[9.5px] font-bold uppercase tracking-[0.12em] ${
                  isGps ? 'text-sky-200' : 'text-white/60'
                }`}
              >
                {isGps
                  ? 'Device GPS active'
                  : gpsActive && deviceLocation.status === 'requesting'
                    ? 'Waiting for device GPS…'
                    : gpsActive && deviceLocation.status === 'error'
                      ? 'Device GPS unavailable'
                      : 'Use device GPS for this train'}
              </div>
              <div
                className={`mt-0.5 ${
                  gpsActive && deviceLocation.error && !isGps ? 'text-amber-200/70' : 'text-white/45'
                }`}
              >
                {isGps && gpsInfo
                  ? `±${Math.round(gpsInfo.accuracyM)} m · ${
                      gpsInfo.offRouteKm < 1
                        ? `${Math.round(gpsInfo.offRouteKm * 1000)} m`
                        : `${gpsInfo.offRouteKm.toFixed(1)} km`
                    } from route · only visible on this device`
                  : gpsActive && deviceLocation.status === 'requesting'
                    ? 'Allow location access in your browser to use this device as the train’s live position.'
                    : gpsActive && deviceLocation.error
                      ? deviceLocation.error
                      : 'Only while travelling on this train. Coordinates are not sent to the TrainRadar server; map tiles come from Esri.'}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleGps}
              title={
                gpsActive
                  ? 'Stop using this device’s GPS for this train'
                  : 'Use this device’s GPS as the actual location of this train'
              }
              className={`h-7 shrink-0 rounded-lg border px-2.5 text-[10px] font-semibold transition ${
                gpsActive
                  ? 'border-sky-400/35 bg-sky-400/15 text-sky-100 hover:bg-sky-400/25'
                  : 'border-white/10 bg-white/[0.04] text-white/65 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {gpsActive ? 'Stop' : 'Use GPS'}
            </button>
          </div>
        )}

        {live ? (
          <>
            <div className="grid grid-cols-3 divide-x divide-white/[0.07] rounded-xl border border-white/[0.07] bg-white/[0.025] py-2.5">
              <Stat
                label="Speed"
                value={Math.round(live.speedKmh).toString()}
                unit="km/h"
                sub={
                  live.phase === 'halted'
                    ? 'at platform'
                    : isGps
                      ? 'device GPS'
                      : isNtesLive
                        ? 'avg leg speed'
                        : 'sched. avg'
                }
              />
              <Stat
                label="Next stop in"
                value={etaShort(etaDisplayMin)}
                sub={
                  live.phase === 'moving' && nextStopLabel
                    ? `${nextStopLabel.code} · ${nextArrClock}`
                    : haltStopLabel
                      ? `dep ${haltDepClock}`
                      : '—'
                }
              />
              <Stat
                label="Covered"
                value={fmtInt(live.coveredKm)}
                unit="km"
                sub={`of ${fmtInt(progressTotalKm)} km`}
              />
            </div>

            {(isNtesLive || dateOverride) && (run || runLoading || runError) && (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-[10px] leading-relaxed text-white/55">
                {run ? (
                  <div className="space-y-1">
                    {run.lastUpdateText && (
                      <div className="text-white/70" title={run.lastUpdateText}>
                        <span className="mr-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-white/35">
                          NTES
                        </span>
                        {lineClamp2(run.lastUpdateText)}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-white/45">
                      {nextPlatform && (
                        <span>
                          Next platform{' '}
                          <b className="font-mono text-[10.5px] text-white/85">PF {nextPlatform}</b>
                        </span>
                      )}
                      {run.isPtt && <span className="text-amber-200/75">Partial timetable run</span>}
                      {run.delayMin != null && run.delayMin > 0 && (
                        <span>
                          NTES delay{' '}
                          <b className="font-mono text-amber-200/90">{formatDelayMinutes(run.delayMin)}</b>
                        </span>
                      )}
                      {run.lastUpdateAbsMin != null && (
                        <span className="text-white/35">
                          Run data {formatMinutesAgo(Math.max(0, snapshot.nowMin - run.lastUpdateAbsMin))}
                        </span>
                      )}
                    </div>
                    {run.coachPosition && (
                      <div className="flex gap-1.5">
                        <span className="shrink-0 text-white/35">Coach order</span>
                        <span className="truncate font-mono text-[9.5px] text-white/60" title={run.coachPosition}>
                          {run.coachPosition}
                        </span>
                      </div>
                    )}
                  </div>
                ) : runLoading ? (
                  <div className="flex items-center gap-2 text-white/40">
                    <span className="h-3 w-3 animate-spin rounded-full border border-white/20 border-t-emerald-300" />
                    Fetching NTES run details (ETAs, platforms, coach order)…
                  </div>
                ) : runError ? (
                  <div className="text-amber-200/65">
                    {dateOverride
                      ? `No NTES run report for this date (${runError}); showing the current timetable schedule.`
                      : `NTES run details unavailable (${runError}).`}
                  </div>
                ) : null}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-[10px] text-white/40">
                <span>Journey progress</span>
                <span className="font-mono text-[11px] font-semibold text-white/80">
                  {Math.round(progressPercent)}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className="h-full rounded-full transition-[width] duration-1000 ease-linear"
                  style={{
                    width: `${Math.max(1.5, progressPercent)}%`,
                    background: `linear-gradient(90deg, ${meta.color}99, ${meta.color})`,
                    boxShadow: `0 0 12px ${meta.color}99`,
                  }}
                />
              </div>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-3 divide-x divide-white/[0.07] rounded-xl border border-white/[0.07] bg-white/[0.025] py-2.5">
            <Stat label="Duration" value={formatDuration(train.durationMin)} sub="scheduled journey" />
            <Stat label="Distance" value={fmtInt(train.totalKm)} unit="km" sub={`${train.stopCount} stops`} />
            <Stat label="Avg speed" value={Math.round(scheduledAvg).toString()} unit="km/h" sub="incl. halts" />
          </div>
        )}
      </div>

      {/* ---------- Scrollable timeline (mobile: whole sheet scrolls) ---------- */}
      <div
        ref={scrollRef}
        className="panel-scroll relative min-h-0 flex-none border-t border-white/[0.07] lg:flex-1 lg:overflow-y-auto"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0b101d]/92 px-4 py-2 backdrop-blur-md lg:px-5">
          <span className="flex min-w-0 items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-white/40">
            {isLiveSnapshot ? (
              <>
                <Radio className="h-3 w-3 shrink-0 text-emerald-300/80" />
                <span className="truncate">
                  {route?.source === 'radar'
                    ? `Live · ${route.stops.length} route stops · timetable fallback`
                    : `NTES live · ${route ? route.stops.length : train.stopCount} stops${
                        run ? ` · ${run.stops.length} halts` : runLoading ? ' · loading…' : ''
                      }`}
                </span>
              </>
            ) : (
              <span className="truncate">Timetable · {train.stopCount} stops</span>
            )}
          </span>
          <span className="shrink-0 text-[9px] uppercase tracking-[0.12em] text-white/30">
            {isLiveSnapshot ? 'Expected · IST' : 'Arr → Dep · IST'}
          </span>
        </div>

        {live && route ? (
          <LiveRouteTimeline
            route={route}
            originDepAbsMin={live.originDepAbsMin}
            referenceDayIndex={refDay}
            passedCount={passedCount}
            nextIdx={nextIdx}
            haltedIdx={haltedIdx}
            focusIdx={focusIdx}
            targetRef={targetRef}
            runStops={run?.stops ?? null}
            currentDelayMin={currentDelayMin}
            expandedSegments={expandedSegments}
            onTogglePassingSegment={togglePassingSegment}
            onSelectStation={onSelectStation}
          />
        ) : (
          <TrainTimeline
            engine={engine}
            train={train}
            depAbs={depAbs}
            referenceDayIndex={refDay}
            passedCount={passedCount}
            nextIdx={nextIdx}
            haltedIdx={haltedIdx}
            focusIdx={focusIdx}
            targetRef={targetRef}
            onSelectStation={onSelectStation}
          />
        )}

        <div
          className={`mx-4 my-4 flex gap-2 rounded-xl border p-2.5 text-[10px] leading-relaxed lg:mx-5 ${
            isLiveSnapshot
              ? 'border-emerald-400/15 bg-emerald-400/[0.04] text-emerald-100/60'
              : 'border-amber-300/15 bg-amber-300/[0.05] text-amber-100/55'
          }`}
        >
          <Info
            className={`mt-px h-3 w-3 shrink-0 ${isLiveSnapshot ? 'text-emerald-300/70' : 'text-amber-200/60'}`}
          />
          <span>
            {isLiveSnapshot
              ? `${isGps && gpsInfo ? `Marker position is using this device's GPS fix (±${Math.round(gpsInfo.accuracyM)} m, visible only to you). ` : ''}Verified live status from Indian Railways NTES (CRIS). Positions & speeds are interpolated from the last reported NTES station event along the train's current NTES timetable leg — NTES does not publish GPS. ${
                  run
                    ? 'NTES halts show NTES actuals/estimates; other route points show the NTES schedule shifted by the current delay.'
                    : runLoading
                      ? 'Loading NTES stop-level times…'
                      : 'Stop-level NTES times are unavailable right now; showing the current NTES schedule shifted by any reported delay.'
                }${route?.source === 'radar' ? ' NTES schedule unavailable for this train; using route-verified timetable fallback.' : ''}${runError ? ` Detail refresh failed (${runError}).` : ''}`
              : simulated
                ? 'Time-travel simulation: positions, speeds and ETAs are replayed from the published open timetable dataset — not live running status.'
                : 'Timetable estimate: live NTES data is not available right now. Positions, speeds and ETAs are interpolated from the open timetable dataset — real running may differ.'}
          </span>
        </div>
      </div>
    </aside>
  );
}

function Stat({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="min-w-0 px-3 first:pl-4 last:pr-4 lg:first:pl-4">
      <div className="truncate text-[8.5px] font-semibold uppercase tracking-[0.15em] text-white/35">
        {label}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className="font-mono text-[15px] font-semibold leading-none tracking-tight text-white">
          {value}
        </span>
        {unit && <span className="text-[9px] text-white/40">{unit}</span>}
      </div>
      {sub && <div className="mt-1 truncate text-[9px] text-white/35">{sub}</div>}
    </div>
  );
}

// ---------- Live route timeline (NTES current schedule + run detail overlay) ----------

interface LiveTimelineProps {
  route: LiveRoute;
  originDepAbsMin: number;
  referenceDayIndex: number;
  passedCount: number;
  nextIdx: number;
  haltedIdx: number | null;
  focusIdx: number;
  targetRef: RefObject<HTMLLIElement | null>;
  runStops: NtesRunStop[] | null;
  currentDelayMin: number;
  expandedSegments: Set<number>;
  onTogglePassingSegment: (index: number) => void;
  onSelectStation: (stationIdx: number) => void;
}

function pickRunStop(list: NtesRunStop[], schedArr: number, schedDep: number): NtesRunStop {
  if (list.length === 1) return list[0];
  let best = list[0];
  let bestDiff = Infinity;
  for (const s of list) {
    const ca = s.etaAbs ?? s.staAbs ?? s.etdAbs ?? s.stdAbs ?? 0;
    const cd = s.etdAbs ?? s.stdAbs ?? s.etaAbs ?? s.staAbs ?? ca;
    const diff = Math.abs(ca - schedArr) + Math.abs(cd - schedDep);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  return best;
}

/**
 * Timeline for a live train rendered from the official NTES current schedule
 * (all WTT stops). NTES run detail overlays actual/expected times, delays and
 * platforms on the halts it reports; other points show the NTES schedule shifted
 * by the train's current delay.
 */
const LiveRouteTimeline = memo(function LiveRouteTimeline({
  route,
  originDepAbsMin,
  referenceDayIndex,
  passedCount,
  nextIdx,
  haltedIdx,
  focusIdx,
  targetRef,
  runStops,
  currentDelayMin,
  expandedSegments,
  onTogglePassingSegment,
  onSelectStation,
}: LiveTimelineProps) {
  const catColor = route.source === 'ntes' ? '#34d399' : '#fbbf24';
  const last = route.stops.length - 1;
  const rows = [];
  let prevArrDayOffset: number | null = null;

  // Count the non-halting stops between each visible (halting) stop and the next one.
  const passingAfter: number[] = new Array(last + 1).fill(0);
  for (let i = 0; i <= last; i += 1) {
    if (!(i === 0 || i === last || route.stops[i].halt)) continue;
    let j = i + 1;
    while (j < last && !route.stops[j].halt) j += 1;
    passingAfter[i] = Math.max(0, j - i - 1);
  }
  let ownerHalt = -1;

  const runByCode = new Map<string, NtesRunStop[]>();
  if (runStops) {
    for (const s of runStops) {
      const alias = NTES_TO_RADAR_STATION[s.code];
      for (const code of alias ? [s.code, alias] : [s.code]) {
        const list = runByCode.get(code);
        if (list) list.push(s);
        else runByCode.set(code, [s]);
      }
    }
  }

  // Match NTES run-detail halts to schedule stops, then interpolate the delay for the
  // minor WTT points between them so the timeline stays realistic and monotonic.
  const hits: (NtesRunStop | null)[] = new Array(last + 1).fill(null);
  const hitDelay: number[] = new Array(last + 1).fill(0);
  for (let i = 0; i <= last; i++) {
    const stop = route.stops[i];
    const candidates = runByCode.get(stop.code);
    if (!candidates || candidates.length === 0) continue;
    const hit = pickRunStop(candidates, originDepAbsMin + stop.arrOff, originDepAbsMin + stop.depOff);
    hits[i] = hit;
    hitDelay[i] =
      i === 0
        ? (hit.delayDepMin ?? hit.delayArrMin ?? 0)
        : i === last
          ? (hit.delayArrMin ?? hit.delayDepMin ?? 0)
          : Math.max(hit.delayArrMin ?? 0, hit.delayDepMin ?? 0);
  }
  const prevHit = new Int32Array(last + 1).fill(-1);
  let lastHit = -1;
  for (let i = 0; i <= last; i++) {
    if (hits[i]) lastHit = i;
    prevHit[i] = lastHit;
  }
  const nextHit = new Int32Array(last + 1).fill(-1);
  let upcomingHit = -1;
  for (let i = last; i >= 0; i--) {
    if (hits[i]) upcomingHit = i;
    nextHit[i] = upcomingHit;
  }

  for (let i = 0; i <= last; i++) {
    const stop = route.stops[i];
    // Origin/destination are always shown; interior non-halting points collapse per segment.
    const isPassing = !stop.halt && i > 0 && i < last;
    if (!isPassing) ownerHalt = i;
    if (isPassing && !expandedSegments.has(ownerHalt)) continue;
    const schedArrAbs = originDepAbsMin + stop.arrOff;
    const schedDepAbs = originDepAbsMin + stop.depOff;
    const hit = hits[i];

    let shift = currentDelayMin;
    const p = prevHit[i];
    const q = nextHit[i];
    if (p >= 0 && q >= 0) {
      const frac = q > p ? (i - p) / (q - p) : 0;
      shift = hitDelay[p] + (hitDelay[q] - hitDelay[p]) * frac;
    } else if (p >= 0) {
      shift = hitDelay[p];
    } else if (q >= 0) {
      shift = hitDelay[q];
    }

    let arrAbs = schedArrAbs + shift;
    let depStopAbs = schedDepAbs + shift;
    let delayMin = 0;
    let platform = '';
    if (hit) {
      platform = hit.platform || '';
      if (i === 0) {
        const t0 = hit.etdAbs ?? hit.stdAbs ?? hit.etaAbs ?? hit.staAbs;
        const dep = t0 ?? schedDepAbs + (hit.delayDepMin ?? hit.delayArrMin ?? shift);
        arrAbs = dep;
        depStopAbs = dep;
        delayMin = hit.delayDepMin ?? hit.delayArrMin ?? 0;
      } else if (i === last) {
        const tl = hit.etaAbs ?? hit.staAbs ?? hit.etdAbs ?? hit.stdAbs;
        const arr = tl ?? schedArrAbs + (hit.delayArrMin ?? hit.delayDepMin ?? shift);
        arrAbs = arr;
        depStopAbs = arr;
        delayMin = hit.delayArrMin ?? hit.delayDepMin ?? 0;
      } else {
        const ta = hit.etaAbs ?? hit.staAbs;
        const td = hit.etdAbs ?? hit.stdAbs;
        const da = hit.delayArrMin ?? hit.delayDepMin ?? shift;
        const dd = hit.delayDepMin ?? hit.delayArrMin ?? shift;
        // NTES returns **UA** for many upcoming ETAs; fall back to schedule + NTES delay.
        arrAbs = ta ?? schedArrAbs + da;
        depStopAbs = td ?? schedDepAbs + dd;
        delayMin = Math.max(hit.delayArrMin ?? 0, hit.delayDepMin ?? 0);
      }
    }

    const arrInfo = describeAbsMin(arrAbs, referenceDayIndex);
    const depInfo = describeAbsMin(depStopAbs, referenceDayIndex);
    const isHere = haltedIdx === i;
    const isNext = nextIdx === i && !isHere;
    const isPassed = i < passedCount;
    const isLast = i === last;

    const arrChip = i === 0 || arrInfo.dayOffset !== prevArrDayOffset ? dayChip(arrInfo) : null;
    const depChip = depInfo.dayOffset !== arrInfo.dayOffset ? dayChip(depInfo) : null;
    prevArrDayOffset = arrInfo.dayOffset;

    const timeMain = isHere || isNext ? 'text-white' : isPassed ? 'text-white/30' : 'text-white/65';
    const topRailPassed = i > 0 && i <= passedCount;
    const bottomRailPassed = !isLast && i < passedCount;
    const stationIdx = stop.stationIdx;

    const inner = (
      <>
        <span className="relative flex w-3 shrink-0 justify-center self-stretch">
          {i > 0 && (
            <span
              className={`absolute left-1/2 top-0 h-[calc(50%-5px)] w-px -translate-x-1/2 ${
                topRailPassed ? 'bg-white/40' : 'bg-white/10'
              }`}
            />
          )}
          {!isLast && (
            <span
              className={`absolute bottom-0 left-1/2 h-[calc(50%-5px)] w-px -translate-x-1/2 ${
                bottomRailPassed ? 'bg-white/40' : 'bg-white/10'
              }`}
            />
          )}
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            {isHere ? (
              <span
                className="block h-3 w-3 rounded-full border-2 border-[#0a0f1c]"
                style={{ background: catColor, boxShadow: `0 0 12px ${catColor}` }}
              />
            ) : isNext ? (
              <span
                className="block h-3 w-3 rounded-full border-2 bg-[#0a0f1c]"
                style={{ borderColor: catColor, boxShadow: `0 0 10px ${catColor}80` }}
              />
            ) : isPassed ? (
              <span className="block h-1.5 w-1.5 rounded-full bg-white/40" />
            ) : (
              <span className="block h-1.5 w-1.5 rounded-full border border-white/30 bg-[#0a0f1c]" />
            )}
          </span>
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span
              className={`truncate text-[12.5px] leading-tight ${
                isHere || isNext
                  ? 'font-semibold text-white'
                  : isPassed
                    ? 'text-white/40'
                    : 'font-medium text-white/80'
              }`}
            >
              {prettyStation(stop.name)}
            </span>
            {isHere && (
              <span className="shrink-0 rounded bg-emerald-400/15 px-1 py-px text-[8px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                Now
              </span>
            )}
            {isNext && (
              <span
                className="shrink-0 rounded px-1 py-px text-[8px] font-bold uppercase tracking-[0.1em]"
                style={{ background: `${catColor}1f`, color: catColor }}
              >
                Next
              </span>
            )}
            {isPassing && (
              <span
                title="This train does not halt here"
                className="shrink-0 rounded border border-white/10 bg-white/[0.03] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/35"
              >
                Pass
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[9.5px] text-white/35">
            <span>{stop.code}</span>
            <span className="text-white/15">·</span>
            <span>{fmtInt(stop.distKm)} km</span>
            {platform && (
              <>
                <span className="text-white/15">·</span>
                <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/50">
                  PF {platform}
                </span>
              </>
            )}
          </span>
        </span>

        <span className="shrink-0 text-right">
          <span className="flex items-center justify-end gap-1 font-mono text-[11.5px] tabular-nums">
            <span className={timeMain}>{arrInfo.clock}</span>
            {depInfo.clock !== arrInfo.clock && (
              <>
                <ArrowRight
                  className={`h-2.5 w-2.5 ${isPassed && !isHere ? 'text-white/15' : 'text-white/25'}`}
                />
                <span className={timeMain}>{depInfo.clock}</span>
              </>
            )}
          </span>
          {(arrChip || depChip || (hit && delayMin > 1)) && (
            <span className="mt-1 flex items-center justify-end gap-1">
              {hit && delayMin > 1 && (
                <span className="rounded border border-amber-300/25 bg-amber-300/10 px-1 py-px font-mono text-[8px] font-semibold text-amber-200/90">
                  {formatDelayMinutes(delayMin)}
                </span>
              )}
              {arrChip && (
                <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/45">
                  {arrChip}
                </span>
              )}
              {depChip && depChip !== arrChip && (
                <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/45">
                  {depChip}
                </span>
              )}
            </span>
          )}
        </span>
      </>
    );

    const rowClass = `group flex w-full items-center gap-3 rounded-lg px-4 py-2 text-left transition lg:px-5 ${
      isHere ? 'bg-white/[0.045]' : 'hover:bg-white/[0.04]'
    }`;

    rows.push(
      <li key={`${stop.code}-${i}`} ref={i === focusIdx ? targetRef : undefined}>
        {stationIdx >= 0 ? (
          <button
            type="button"
            onClick={() => onSelectStation(stationIdx)}
            title={`Open station board for ${prettyStation(stop.name)} (${stop.code})`}
            className={rowClass}
          >
            {inner}
          </button>
        ) : (
          <div title={`${prettyStation(stop.name)} (${stop.code}) — no station coordinates in the dataset`} className={rowClass}>
            {inner}
          </div>
        )}
      </li>,
    );

    if (!isPassing && (passingAfter[i] ?? 0) > 0) {
      const count = passingAfter[i];
      const open = expandedSegments.has(i);
      rows.push(
        <li key={`passing-toggle-${i}`}>
          <div className="flex items-center gap-2 px-4 py-0.5 lg:px-5">
            <span className="h-px flex-1 bg-white/[0.07]" />
            <button
              type="button"
              onClick={() => onTogglePassingSegment(i)}
              aria-expanded={open}
              title={
                open
                  ? 'Hide stations where this train does not halt'
                  : 'Show stations where this train does not halt'
              }
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[8.5px] font-semibold uppercase tracking-wider text-white/45 transition hover:bg-white/10 hover:text-white/80"
            >
              <ChevronDown
                className={`h-2.5 w-2.5 transition-transform ${open ? 'rotate-180' : ''}`}
              />
              {open ? 'Hide' : 'Show'} {count} station{count === 1 ? '' : 's'} between
            </button>
            <span className="h-px flex-1 bg-white/[0.07]" />
          </div>
        </li>,
      );
    }
  }

  return <ul className="py-1.5">{rows}</ul>;
});

// ---------- Timetable timeline (offline / simulation / fallback) ----------

interface TimelineProps {
  engine: RadarEngine;
  train: TrainRuntime;
  depAbs: number;
  referenceDayIndex: number;
  passedCount: number;
  nextIdx: number;
  haltedIdx: number | null;
  focusIdx: number;
  targetRef: RefObject<HTMLLIElement | null>;
  onSelectStation: (stationIdx: number) => void;
}

/**
 * Memoised so the (up to ~600-row) stop list does not re-render on every 1-second tick —
 * only when the live stop index crosses a station.
 */
const TrainTimeline = memo(function TrainTimeline({
  engine,
  train,
  depAbs,
  referenceDayIndex,
  passedCount,
  nextIdx,
  haltedIdx,
  focusIdx,
  targetRef,
  onSelectStation,
}: TimelineProps) {
  const catColor = train.catColor;
  const last = train.stopCount - 1;
  const rows = [];

  for (let i = 0; i <= last; i++) {
    const stationIdx = train.stationIds[i];
    const st = engine.stations[stationIdx];
    const arrAbs = depAbs + train.arr[i];
    const depStopAbs = depAbs + train.dep[i];
    const arrInfo = describeAbsMin(arrAbs, referenceDayIndex);
    const depInfo = describeAbsMin(depStopAbs, referenceDayIndex);
    const isHere = haltedIdx === i;
    const isNext = nextIdx >= 0 && nextIdx === i && !isHere;
    const isPassed = i < passedCount;
    const isLast = i === last;

    // Show a day chip only at the first stop and wherever the calendar day changes.
    const prevDayOffset = i === 0 ? null : Math.floor((depAbs + train.arr[i - 1]) / 1440) - referenceDayIndex;
    const arrChip = i === 0 || arrInfo.dayOffset !== prevDayOffset ? dayChip(arrInfo) : null;
    const depChip = depInfo.dayOffset !== arrInfo.dayOffset ? dayChip(depInfo) : null;

    const timeMain = isHere || isNext ? 'text-white' : isPassed ? 'text-white/30' : 'text-white/65';
    const topRailPassed = i > 0 && i <= passedCount;
    const bottomRailPassed = !isLast && i < passedCount;

    rows.push(
      <li key={`${stationIdx}-${i}`} ref={i === focusIdx ? targetRef : undefined}>
        <button
          type="button"
          onClick={() => onSelectStation(stationIdx)}
          title={`Open station board for ${prettyStation(st[1])} (${st[0]})`}
          className={`group flex w-full items-center gap-3 rounded-lg px-4 py-2 text-left transition lg:px-5 ${
            isHere ? 'bg-white/[0.045]' : 'hover:bg-white/[0.04]'
          }`}
        >
          <span className="relative flex w-3 shrink-0 justify-center self-stretch">
            {i > 0 && (
              <span
                className={`absolute left-1/2 top-0 h-[calc(50%-5px)] w-px -translate-x-1/2 ${
                  topRailPassed ? 'bg-white/40' : 'bg-white/10'
                }`}
              />
            )}
            {!isLast && (
              <span
                className={`absolute bottom-0 left-1/2 h-[calc(50%-5px)] w-px -translate-x-1/2 ${
                  bottomRailPassed ? 'bg-white/40' : 'bg-white/10'
                }`}
              />
            )}
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              {isHere ? (
                <span
                  className="block h-3 w-3 rounded-full border-2 border-[#0a0f1c]"
                  style={{ background: catColor, boxShadow: `0 0 12px ${catColor}` }}
                />
              ) : isNext ? (
                <span
                  className="block h-3 w-3 rounded-full border-2 bg-[#0a0f1c]"
                  style={{ borderColor: catColor, boxShadow: `0 0 10px ${catColor}80` }}
                />
              ) : isPassed ? (
                <span className="block h-1.5 w-1.5 rounded-full bg-white/40" />
              ) : (
                <span className="block h-1.5 w-1.5 rounded-full border border-white/30 bg-[#0a0f1c]" />
              )}
            </span>
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span
                className={`truncate text-[12.5px] leading-tight ${
                  isHere || isNext
                    ? 'font-semibold text-white'
                    : isPassed
                      ? 'text-white/40'
                      : 'font-medium text-white/80'
                }`}
              >
                {prettyStation(st[1])}
              </span>
              {isHere && (
                <span className="shrink-0 rounded bg-emerald-400/15 px-1 py-px text-[8px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                  Now
                </span>
              )}
              {isNext && (
                <span
                  className="shrink-0 rounded px-1 py-px text-[8px] font-bold uppercase tracking-[0.1em]"
                  style={{ background: `${catColor}1f`, color: catColor }}
                >
                  Next
                </span>
              )}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[9.5px] text-white/35">
              <span>{st[0]}</span>
              <span className="text-white/15">·</span>
              <span>{fmtInt(train.cumKm[i])} km</span>
            </span>
          </span>

          <span className="shrink-0 text-right">
            <span className="flex items-center justify-end gap-1 font-mono text-[11.5px] tabular-nums">
              <span className={timeMain}>{arrInfo.clock}</span>
              {depInfo.clock !== arrInfo.clock && (
                <>
                  <ArrowRight
                    className={`h-2.5 w-2.5 ${isPassed && !isHere ? 'text-white/15' : 'text-white/25'}`}
                  />
                  <span className={timeMain}>{depInfo.clock}</span>
                </>
              )}
            </span>
            {(arrChip || depChip) && (
              <span className="mt-1 flex items-center justify-end gap-1">
                {arrChip && (
                  <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/45">
                    {arrChip}
                  </span>
                )}
                {depChip && depChip !== arrChip && (
                  <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/45">
                    {depChip}
                  </span>
                )}
              </span>
            )}
          </span>
        </button>
      </li>,
    );
  }

  return <ul className="py-1.5">{rows}</ul>;
});
