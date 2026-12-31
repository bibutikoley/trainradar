import { useMemo } from 'react';
import { CalendarClock, Info, MapPin, Radio, X } from 'lucide-react';
import { CATEGORIES } from '../lib/categories';
import type { RadarEngine, Snapshot } from '../lib/engine';
import {
  DAY_MS,
  describeAbsMin,
  formatDelayMinutes,
  formatEta,
  formatMinutesAgo,
  prettyStation,
} from '../lib/format';
import { useStationBoard } from '../lib/hooks';
import type { StationBoardLiveEntry } from '../lib/types';

interface StationPanelProps {
  engine: RadarEngine;
  stationIdx: number;
  snapshot: Snapshot;
  simulated: boolean;
  onClose: () => void;
  onSelectTrain: (trainId: string) => void;
}

export function StationPanel({ engine, stationIdx, snapshot, simulated, onClose, onSelectTrain }: StationPanelProps) {
  const station = engine.stations[stationIdx];
  const refDay = snapshot.dayIndex;
  const isLiveMode = snapshot.mode === 'live';

  const { data: liveBoard, loading: liveLoading, error: liveError } = useStationBoard(
    station ? station[0] : null,
    station ? station[1] : undefined,
    4,
    isLiveMode,
    45_000,
  );

  const todayBoard = useMemo(
    () => engine.stationBoard(stationIdx, snapshot.nowMs, 30),
    [engine, stationIdx, snapshot.nowMs],
  );
  const tomorrowBoard = useMemo(
    () => (todayBoard.length === 0 ? engine.stationBoard(stationIdx, snapshot.nowMs + DAY_MS, 8) : []),
    [engine, stationIdx, snapshot.nowMs, todayBoard.length],
  );
  const tomorrowMode = todayBoard.length === 0 && tomorrowBoard.length > 0;
  const entries = todayBoard.length ? todayBoard : tomorrowBoard;

  if (!station) return null;

  const liveOk = isLiveMode && liveBoard?.ok === true && Array.isArray(liveBoard.entries);
  const livePending = isLiveMode && !liveOk && (liveLoading || (liveBoard === null && !liveError));
  const nowMin = snapshot.nowMin;

  let liveEntries: StationBoardLiveEntry[] = [];
  const liveTotal = liveOk && liveBoard?.entries ? liveBoard.entries.length : 0;
  if (liveOk && liveBoard?.entries) {
    liveEntries = liveBoard.entries.filter((e) => {
      if (e.departed) return false;
      if (e.cancelled) return (e.etaAbs ?? e.etdAbs ?? 0) >= nowMin - 30;
      if (e.isDest && e.arrived) return false;
      if (e.isDest && e.etaAbs != null && nowMin - e.etaAbs > 20) return false;
      const etd = e.etdAbs ?? e.etaAbs ?? 0;
      if (etd < nowMin - 10 && !(e.arrived && !e.departed)) return false;
      return true;
    });
    liveEntries = liveEntries.slice(0, 80);
  }

  const boardHours = liveBoard?.hours ?? 4;
  const liveUpdatedAgo =
    liveBoard?.fetchedAt != null
      ? formatMinutesAgo(Math.max(0, (snapshot.nowMs - liveBoard.fetchedAt) / 60_000))
      : null;
  const boardError = liveError || (liveBoard && !liveBoard.ok ? liveBoard.error : null) || null;

  return (
    <aside
      className="drawer-shell glass animate-panel-in pointer-events-auto fixed inset-x-0 bottom-0 z-40 flex max-h-[68vh] flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-3xl lg:inset-x-auto lg:bottom-3 lg:right-4 lg:top-[80px] lg:max-h-none lg:w-[406px] lg:overflow-hidden lg:rounded-2xl"
      aria-label={`Station ${prettyStation(station[1])} board`}
    >
      <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/15 lg:hidden" />

      {/* ---------- Header ---------- */}
      <div className="shrink-0 px-4 pb-3.5 pt-3 lg:px-5 lg:pt-4">
        <div className="flex items-center gap-1.5">
          <span className="flex items-center gap-1.5 rounded-md border border-fuchsia-400/30 bg-fuchsia-400/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.14em] text-fuchsia-200">
            <MapPin className="h-3 w-3" />
            Station board
          </span>
          {isLiveMode ? (
            liveOk ? (
              <span
                className="flex items-center gap-1 rounded-md border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-300"
                title="Live arrivals, expected times, delays and platforms from Indian Railways NTES (CRIS)"
              >
                <Radio className="h-2.5 w-2.5" />
                NTES live
              </span>
            ) : livePending ? (
              <span className="flex items-center gap-1 rounded-md border border-sky-400/25 bg-sky-400/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-sky-200">
                Syncing NTES
              </span>
            ) : (
              <span className="flex items-center gap-1 rounded-md border border-amber-300/25 bg-amber-300/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-amber-200">
                Timetable fallback
              </span>
            )
          ) : (
            <span className="flex items-center gap-1 rounded-md border border-amber-300/25 bg-amber-300/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-amber-200">
              {simulated ? 'Timetable sim' : 'Timetable estimate'}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close station board"
            className="ml-auto grid h-8 w-8 place-items-center rounded-lg text-white/45 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-2 flex items-baseline gap-2">
          <span className="shrink-0 rounded-lg border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[13px] font-semibold tracking-tight text-fuchsia-200/90">
            {station[0]}
          </span>
          <h2 className="min-w-0 font-display text-[21px] font-semibold leading-tight tracking-tight text-white lg:text-[22px]">
            {prettyStation(station[1])}
          </h2>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[10.5px] text-white/45">
          {station[4] && <span>{station[4]}</span>}
          {station[4] && station[5] && <span className="text-white/20">·</span>}
          {station[5] && (
            <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-px font-mono text-[9.5px] text-white/55">
              {station[5]}
            </span>
          )}
          {(station[4] || station[5]) && <span className="text-white/20">·</span>}
          <span>Indian Railways</span>
          <span className="ml-auto font-mono text-[10px] text-white/35">
            {liveOk
              ? `${liveEntries.length}${liveTotal > liveEntries.length ? ` of ${liveTotal}` : ''} shown`
              : `${entries.length} listed`}
          </span>
        </div>
      </div>

      {/* ---------- Board (mobile: whole sheet scrolls) ---------- */}
      <div className="panel-scroll relative min-h-0 flex-none border-t border-white/[0.07] lg:flex-1 lg:overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0b101d]/92 px-4 py-2 backdrop-blur-md lg:px-5">
          <span className="flex min-w-0 items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-white/40">
            {liveOk ? (
              <>
                <Radio className="h-3 w-3 shrink-0 text-emerald-300/80" />
                <span className="truncate">NTES live board · next {boardHours}h</span>
              </>
            ) : livePending ? (
              <>
                <Radio className="h-3 w-3 shrink-0 animate-pulse text-sky-300/80" />
                <span className="truncate">Fetching live NTES board…</span>
              </>
            ) : (
              <>
                <CalendarClock className="h-3 w-3 shrink-0 text-fuchsia-300/70" />
                <span className="truncate">
                  {isLiveMode
                    ? 'Timetable fallback'
                    : tomorrowMode
                      ? 'Nothing more today · first trains tomorrow'
                      : 'Upcoming arrivals & departures'}
                </span>
              </>
            )}
          </span>
          <span className="shrink-0 text-[9px] uppercase tracking-[0.12em] text-white/30">IST</span>
        </div>

        {livePending ? (
          <div className="px-5 py-10 text-center">
            <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-fuchsia-300" />
            <div className="mt-3 text-[13px] font-medium text-white/75">Fetching live NTES board…</div>
            <div className="mt-1 text-[11px] text-white/35">
              Asking Indian Railways for trains at {prettyStation(station[1])} in the next {boardHours} hours.
            </div>
          </div>
        ) : liveOk ? (
          liveEntries.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <div className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.03]">
                <CalendarClock className="h-4 w-4 text-white/35" />
              </div>
              <div className="mt-3 text-[13px] font-medium text-white/75">No upcoming trains reported</div>
              <div className="mt-1 text-[11px] text-white/35">
                NTES lists no further arrivals or departures at this station in the next {boardHours} hours.
              </div>
            </div>
          ) : (
            <ul className="py-1.5">
              {liveEntries.map((e) => {
                const radarTrain = engine.byId.get(e.trainNo) ?? null;
                const meta = radarTrain ? CATEGORIES[radarTrain.cat] ?? CATEGORIES[3] : null;
                const color = meta?.color ?? '#94a3b8';
                const mainAbs = e.etaAbs ?? e.etdAbs ?? 0;
                const mainInfo = describeAbsMin(mainAbs, refDay);
                const depInfo =
                  e.etdAbs != null && e.etaAbs != null && Math.round(e.etdAbs) !== Math.round(e.etaAbs)
                    ? describeAbsMin(e.etdAbs, refDay)
                    : null;
                const etaToArr = mainAbs - nowMin;
                const delayMin = e.isSource
                  ? e.delayDepMin
                  : e.isDest
                    ? e.delayArrMin
                    : Math.max(e.delayArrMin ?? 0, e.delayDepMin ?? 0);
                const delay = delayMin ?? 0;
                const atStation =
                  !e.cancelled &&
                  !e.departed &&
                  (e.arrived ||
                    (e.etaAbs != null &&
                      e.etdAbs != null &&
                      nowMin >= e.etaAbs &&
                      nowMin < e.etdAbs &&
                      !e.isSource));
                const arriving = !e.cancelled && !atStation && etaToArr > 0 && etaToArr <= 15;
                const due = !e.cancelled && !atStation && etaToArr <= 0;
                const routeLabel = meta?.label ?? (e.typeDesc || e.trainType || 'Train');

                const inner = (
                  <>
                    {/* Time */}
                    <span className="w-[48px] shrink-0 text-right">
                      <span
                        className={`block font-mono text-[12.5px] font-semibold leading-tight tabular-nums ${
                          e.cancelled ? 'text-white/35 line-through' : 'text-white/90'
                        }`}
                      >
                        {mainInfo.clock}
                      </span>
                      {mainInfo.dayOffset !== 0 ? (
                        <span className="mt-1 inline-block rounded border border-white/10 bg-white/[0.04] px-1 py-px font-mono text-[8px] font-semibold uppercase tracking-wide text-white/50">
                          {mainInfo.dayOffset === 1
                            ? 'Tomorrow'
                            : mainInfo.dayOffset === -1
                              ? 'Yesterday'
                              : `+${mainInfo.dayOffset}d`}
                        </span>
                      ) : atStation && depInfo ? (
                        <span className="mt-1 block font-mono text-[8.5px] text-white/40">dep {depInfo.clock}</span>
                      ) : (
                        <span
                          className={`mt-1 block font-mono text-[8.5px] ${
                            arriving ? 'text-emerald-300/80' : 'text-white/35'
                          }`}
                        >
                          {e.cancelled ? '—' : formatEta(etaToArr)}
                        </span>
                      )}
                    </span>

                    {/* Train */}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: color, boxShadow: `0 0 6px ${color}99` }}
                        />
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-fuchsia-200/85">
                          {e.trainNo}
                        </span>
                        <span
                          className={`truncate text-[12.5px] font-medium leading-tight ${
                            e.cancelled ? 'text-white/45 line-through' : 'text-white/90'
                          }`}
                        >
                          {e.trainName}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center gap-1.5 pl-3 text-[10px] text-white/40">
                        <span className="font-mono text-white/50">{e.source}</span>
                        <span className="text-white/20">→</span>
                        <span className="font-mono text-white/50">{e.dest}</span>
                        <span className="text-white/15">·</span>
                        <span className="truncate">{routeLabel}</span>
                        {e.diverted && (
                          <>
                            <span className="text-white/15">·</span>
                            <span className="text-amber-200/70">diverted</span>
                          </>
                        )}
                        {!radarTrain && (
                          <>
                            <span className="text-white/15">·</span>
                            <span className="text-white/30">NTES only</span>
                          </>
                        )}
                      </span>
                    </span>

                    {/* Status */}
                    <span className="shrink-0 text-right">
                      {e.cancelled ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-rose-400/30 bg-rose-400/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-rose-300">
                          Cancelled
                        </span>
                      ) : atStation ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-fuchsia-400/30 bg-fuchsia-400/12 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-fuchsia-200">
                          <span className="h-1 w-1 animate-pulse rounded-full bg-fuchsia-300" />
                          At platform
                        </span>
                      ) : arriving ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                          <span className="h-1 w-1 rounded-full bg-emerald-400" />
                          Arriving
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-white/45">
                          {due ? 'Due' : 'Upcoming'}
                        </span>
                      )}
                      <span className="mt-1 flex items-center justify-end gap-1">
                        {e.platform && (
                          <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px font-mono text-[8.5px] text-white/55">
                            PF {e.platform}
                          </span>
                        )}
                        {delay > 0 && !e.cancelled && (
                          <span className="rounded border border-amber-300/25 bg-amber-300/10 px-1 py-px font-mono text-[8.5px] font-semibold text-amber-200/90">
                            {formatDelayMinutes(delay)}
                          </span>
                        )}
                      </span>
                    </span>
                  </>
                );

                return (
                  <li key={`${e.trainNo}-${e.startDate}-${e.etaAbs ?? e.etdAbs}`}>
                    {radarTrain ? (
                      <button
                        type="button"
                        onClick={() => onSelectTrain(e.trainNo)}
                        title={`Track ${e.trainNo} ${e.trainName}`}
                        className="group flex w-full items-start gap-3 rounded-xl px-4 py-2.5 text-left transition hover:bg-white/[0.05] lg:px-5"
                      >
                        {inner}
                      </button>
                    ) : (
                      <div
                        title="NTES reports this train, but it is not in the timetable dataset — shown read-only."
                        className="flex w-full items-start gap-3 rounded-xl px-4 py-2.5 text-left opacity-90 lg:px-5"
                      >
                        {inner}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        ) : entries.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <div className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.03]">
              <CalendarClock className="h-4 w-4 text-white/35" />
            </div>
            <div className="mt-3 text-[13px] font-medium text-white/75">No trains scheduled here</div>
            <div className="mt-1 text-[11px] text-white/35">
              There is no timetable service at this station in the loaded data.
            </div>
          </div>
        ) : (
          <ul className="py-1.5">
            {entries.map((e) => {
              const arrInfo = describeAbsMin(e.arrivalAbsMin, refDay);
              const depInfo = describeAbsMin(e.departureAbsMin, refDay);
              const etaToArr = e.arrivalAbsMin - snapshot.nowMin;
              const depRemain = e.departureAbsMin - snapshot.nowMin;
              const meta = CATEGORIES[e.train.cat] ?? CATEGORIES[3];
              const srcCode = engine.stations[e.train.sourceStation][0];
              const dstCode = engine.stations[e.train.destStation][0];

              return (
                <li key={`${e.train.id}-${e.stopIdx}-${e.arrivalAbsMin}`}>
                  <button
                    type="button"
                    onClick={() => onSelectTrain(e.train.id)}
                    title={`Track ${e.train.id} ${e.train.name}`}
                    className="group flex w-full items-start gap-3 rounded-xl px-4 py-2.5 text-left transition hover:bg-white/[0.05] lg:px-5"
                  >
                    {/* Time */}
                    <span className="w-[44px] shrink-0 text-right">
                      <span className="block font-mono text-[12.5px] font-semibold leading-tight tabular-nums text-white/90">
                        {arrInfo.clock}
                      </span>
                      {arrInfo.dayOffset !== 0 ? (
                        <span className="mt-1 inline-block rounded border border-white/10 bg-white/[0.04] px-1 py-px font-mono text-[8px] font-semibold uppercase tracking-wide text-white/50">
                          {arrInfo.dayOffset === 1 ? 'Tomorrow' : `+${arrInfo.dayOffset}d`}
                        </span>
                      ) : e.state === 'at-station' ? (
                        <span className="mt-1 block font-mono text-[8.5px] text-white/35">dep {depInfo.clock}</span>
                      ) : (
                        <span className="mt-1 block font-mono text-[8.5px] text-white/35">{formatEta(etaToArr)}</span>
                      )}
                    </span>

                    {/* Train */}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: meta.color, boxShadow: `0 0 6px ${meta.color}99` }}
                        />
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-fuchsia-200/85">
                          {e.train.id}
                        </span>
                        <span className="truncate text-[12.5px] font-medium leading-tight text-white/90">
                          {e.train.name}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center gap-1.5 pl-3 text-[10px] text-white/40">
                        <span className="font-mono text-white/50">{srcCode}</span>
                        <span className="text-white/20">→</span>
                        <span className="font-mono text-white/50">{dstCode}</span>
                        <span className="text-white/15">·</span>
                        <span className="truncate">{meta.label}</span>
                      </span>
                    </span>

                    {/* Status */}
                    <span className="shrink-0 text-right">
                      {e.state === 'arriving' ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                          <span className="h-1 w-1 rounded-full bg-emerald-400" />
                          Arriving
                        </span>
                      ) : e.state === 'at-station' ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-fuchsia-400/30 bg-fuchsia-400/12 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-fuchsia-200">
                          <span className="h-1 w-1 animate-pulse rounded-full bg-fuchsia-300" />
                          At station
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-white/45">
                          Upcoming
                        </span>
                      )}
                      {e.state === 'at-station' && depRemain > 0.5 && (
                        <span className="mt-1 block font-mono text-[8.5px] text-white/35">
                          departs {formatEta(depRemain)}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {liveOk ? (
          <div className="mx-4 my-4 flex gap-2 rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] p-2.5 text-[10px] leading-relaxed text-emerald-100/60 lg:mx-5">
            <Radio className="mt-px h-3 w-3 shrink-0 text-emerald-300/70" />
            <span>
              Live board from Indian Railways NTES (CRIS) for the next {boardHours} hours. Expected times are
              computed from NTES delays; platforms and coach order are NTES values where available.
              {liveUpdatedAgo ? ` Updated ${liveUpdatedAgo}.` : ''} Trains marked “NTES only” are not in the
              timetable dataset and are shown read-only.
            </span>
          </div>
        ) : (
          <div className="mx-4 my-4 flex gap-2 rounded-xl border border-amber-300/15 bg-amber-300/[0.05] p-2.5 text-[10px] leading-relaxed text-amber-100/55 lg:mx-5">
            <Info className="mt-px h-3 w-3 shrink-0 text-amber-200/60" />
            <span>
              {isLiveMode
                ? `Live NTES board unavailable${boardError ? ` (${boardError})` : ''}. Showing a timetable estimate for today (IST) — schedules may be stale.`
                : tomorrowMode
                  ? 'No further scheduled services today (IST). Showing the first trains due tomorrow, estimated from the timetable.'
                  : `Next ${Math.min(30, entries.length)} scheduled movements for the rest of today (IST), estimated from the timetable.${
                      simulated ? ' Time travel is active, so this is a schedule replay.' : ''
                    }`}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
