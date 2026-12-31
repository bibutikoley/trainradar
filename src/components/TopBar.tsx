import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ClipboardList, Clock3, Gauge, History, RotateCcw, X } from 'lucide-react';
import type { RadarEngine, Snapshot } from '../lib/engine';
import {
  DAY_MS,
  IST_OFFSET_MS,
  describeAbsMin,
  formatEta,
  fromIstInputValue,
  istHeaderClock,
  toIstInputValue,
} from '../lib/format';
import type { TrackerStatus } from '../lib/live';
import { BrandMark } from './BrandMark';
import { SearchBox } from './SearchBox';

interface TopBarProps {
  engine: RadarEngine | null;
  snapshot: Snapshot | null;
  /** Live wall-clock (updates every second). */
  clockMs: number;
  /** Simulated instant when time-travelling, else null. */
  simTime: number | null;
  tracker: TrackerStatus;
  onSimTime: (ms: number | null) => void;
  onSelectTrain: (id: string) => void;
  onSelectStation: (idx: number) => void;
  onOpenChart: () => void;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function TopBar({
  engine,
  snapshot,
  clockMs,
  simTime,
  tracker,
  onSimTime,
  onSelectTrain,
  onSelectStation,
  onOpenChart,
}: TopBarProps) {
  const nowMs = simTime ?? clockMs;
  const head = istHeaderClock(nowMs);
  const simulated = simTime !== null;
  const isMdUp = useMediaQuery('(min-width: 768px)');

  const syncAgeSec =
    tracker.mode === 'live' && tracker.lastSyncAt != null
      ? Math.max(0, Math.round((clockMs - tracker.lastSyncAt) / 1000))
      : null;
  const syncAgeLabel =
    syncAgeSec == null ? null : syncAgeSec < 60 ? `${syncAgeSec}s ago` : `${Math.floor(syncAgeSec / 60)}m ago`;

  const liveStale = tracker.mode === 'live' && tracker.stale;
  const statusDot = tracker.mode === 'live' && !liveStale ? 'bg-emerald-400' : liveStale ? 'bg-amber-300' : tracker.mode === 'sim' ? 'bg-amber-300' : tracker.mode === 'syncing' ? 'bg-sky-300' : 'bg-amber-300';
  const statusPing = tracker.mode !== 'sim';
  const statusLabel =
    tracker.mode === 'live'
      ? liveStale
        ? 'NTES · STALE'
        : 'LIVE · NTES'
      : tracker.mode === 'sim'
        ? 'SIM · TIMETABLE'
        : tracker.mode === 'syncing'
          ? 'SYNCING NTES'
          : 'ESTIMATE';
  const statusTone =
    tracker.mode === 'live' && !liveStale
      ? 'text-emerald-300'
      : tracker.mode === 'syncing'
        ? 'text-sky-200'
        : 'text-amber-200';
  const statusTitle =
    tracker.mode === 'live'
      ? `Verified running status from Indian Railways NTES (CRIS). Last fleet sweep ${syncAgeLabel ?? 'recently'}${tracker.errors ? ` · ${tracker.errors} request errors` : ''}${liveStale ? ` · ${tracker.error || 'feed is stale'}` : ''}. Positions are interpolated between NTES station reports — not GPS.`
      : tracker.mode === 'sim'
        ? 'Time travel active: positions are replayed from the published timetable, not live NTES data.'
        : tracker.mode === 'syncing'
          ? `Syncing live NTES data (${tracker.totalQueried.toLocaleString('en-IN')} trains) and current NTES schedules. Showing a timetable estimate until ready.`
          : `Live NTES feed unavailable${tracker.error ? ` (${tracker.error})` : ''}. Showing a timetable estimate; schedules may be stale.`;

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col gap-2 p-2.5 sm:p-3 lg:p-4">
      <div className="flex items-center gap-2.5">
        {/* Brand */}
        <div className="glass pointer-events-auto flex h-12 shrink-0 items-center gap-2.5 rounded-2xl pl-2 pr-2.5 sm:pr-3.5">
          <BrandMark className="h-8 w-8" />
          <div className="leading-none">
            <div className="flex items-center gap-1.5">
              <span className="font-display text-[14px] font-bold tracking-tight text-white sm:text-[15px]">
                TrainRadar
              </span>
              <span className="hidden rounded-md border border-fuchsia-400/30 bg-fuchsia-400/10 px-1.5 py-[3px] text-[8px] font-bold tracking-[0.16em] text-fuchsia-200 sm:inline-block">
                INDIA
              </span>
            </div>
            <div className="mt-1 hidden text-[8.5px] font-medium uppercase tracking-[0.2em] text-white/35 xl:block">
              {tracker.mode === 'sim'
                ? 'Timetable simulation · India'
                : tracker.mode === 'live'
                  ? 'Live rail radar · NTES India'
                  : 'Rail radar · timetable estimate'}
            </div>
          </div>
        </div>

        {/* Search (inline from md up) */}
        {isMdUp && (
          <div className="glass pointer-events-auto flex h-12 min-w-0 flex-1 items-center rounded-2xl px-1.5 lg:max-w-[440px]">
            <SearchBox
              engine={engine}
              snapshot={snapshot}
              onSelectTrain={onSelectTrain}
              onSelectStation={onSelectStation}
            />
          </div>
        )}

        {/* Reservation chart */}
        {isMdUp && (
          <button
            type="button"
            onClick={onOpenChart}
            title="Reservation chart & vacant berths"
            aria-label="Open reservation chart and vacant berths"
            className="glass pointer-events-auto flex h-12 shrink-0 items-center gap-2 rounded-2xl px-3.5 text-[11.5px] font-medium text-white/70 transition hover:bg-white/[0.06] hover:text-white"
          >
            <ClipboardList className="h-4 w-4 text-fuchsia-300/85" />
            <span>Chart</span>
          </button>
        )}

        {/* Stats + clock */}
        <div className="glass pointer-events-auto ml-auto flex h-12 shrink-0 items-center rounded-2xl px-0.5 sm:px-1">
          <div className="flex items-center gap-2 px-2 sm:px-2.5" title={statusTitle}>
            <span className="relative flex h-2 w-2 shrink-0">
              {statusPing && (
                <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${statusDot} opacity-60`} />
              )}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${statusDot}`} />
            </span>
            <div className="leading-none">
              <div className="flex items-center gap-1 text-[8px] font-semibold uppercase tracking-[0.14em]">
                <span className={statusTone}>{statusLabel}</span>
                {syncAgeLabel && tracker.mode === 'live' && (
                  <span className="hidden text-white/30 xl:inline">· {syncAgeLabel}</span>
                )}
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="font-mono text-[12.5px] font-semibold leading-none text-white">
                  {(snapshot?.total ?? 0).toLocaleString('en-IN')}
                </span>
                <span className="hidden text-[8px] font-medium uppercase tracking-[0.12em] text-white/35 sm:inline">
                  {tracker.mode === 'live' ? 'running' : tracker.mode === 'sim' ? 'simulated' : 'est. running'}
                </span>
              </div>
            </div>
          </div>

          <div className="hidden h-6 w-px bg-white/10 xl:block" />
          <div className="hidden items-center gap-2 px-3 xl:flex">
            <Gauge className="h-3.5 w-3.5 text-sky-300/70" />
            <div className="leading-none">
              <div className="text-[8px] font-semibold uppercase tracking-[0.16em] text-white/40">
                Avg speed
              </div>
              <div className="mt-1 font-mono text-[12.5px] font-semibold leading-none text-white">
                {Math.round(snapshot?.avgSpeedKmh ?? 0)}
                <span className="ml-0.5 text-[9px] font-normal text-white/40">km/h</span>
              </div>
            </div>
          </div>

          <div className="h-6 w-px bg-white/10" />
          <ClockControl
            nowMs={nowMs}
            clockMs={clockMs}
            simTime={simTime}
            onSimTime={onSimTime}
            time={head.time}
            date={head.date}
            simulated={simulated}
          />
        </div>
      </div>

      {/* Search row on small screens */}
      {!isMdUp && (
        <div className="glass pointer-events-auto flex h-11 items-center gap-1 rounded-2xl px-1.5">
          <div className="min-w-0 flex-1">
            <SearchBox
              engine={engine}
              snapshot={snapshot}
              onSelectTrain={onSelectTrain}
              onSelectStation={onSelectStation}
            />
          </div>
          <button
            type="button"
            onClick={onOpenChart}
            title="Reservation chart & vacant berths"
            aria-label="Open reservation chart and vacant berths"
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-2.5 text-[10.5px] font-medium text-white/75 transition hover:bg-white/10 hover:text-white"
          >
            <ClipboardList className="h-3.5 w-3.5 text-fuchsia-300/85" />
            <span>Chart</span>
          </button>
        </div>
      )}
    </header>
  );
}

interface ClockControlProps {
  nowMs: number;
  /** Real wall-clock, even while simulating. */
  clockMs: number;
  simTime: number | null;
  onSimTime: (ms: number | null) => void;
  time: string;
  date: string;
  simulated: boolean;
}

function ClockControl({ nowMs, clockMs, simTime, onSimTime, time, date, simulated }: ClockControlProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);

  const openPopover = () => {
    setDraft(toIstInputValue(simTime ?? Date.now()));
    setOpen((o) => !o);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Capture phase: consume Escape so the app-level handler doesn't also close
      // the panel underneath while only the popover should close.
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const parsed = fromIstInputValue(draft);
  const valid = parsed !== null;
  const preview =
    parsed !== null
      ? describeAbsMin(parsed / 60000, Math.floor((parsed + IST_OFFSET_MS) / DAY_MS))
      : null;
  const offsetMin = simTime !== null ? Math.round((simTime - clockMs) / 60000) : 0;
  const offsetLabel =
    offsetMin === 0
      ? 'live time'
      : `${offsetMin > 0 ? '+' : '−'}${formatEta(Math.abs(offsetMin)).replace('in ', '')} from live`;

  const apply = () => {
    if (parsed === null) return;
    onSimTime(parsed);
    setOpen(false);
  };

  const backToLive = () => {
    onSimTime(null);
    setOpen(false);
  };

  const shift = (mins: number) => {
    const base = parsed ?? nowMs;
    onSimTime(base + mins * 60000);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={openPopover}
        aria-expanded={open}
        aria-label={simulated ? 'Simulated time — open time travel' : 'IST clock — open time travel'}
        className={`flex h-10 items-center gap-2 rounded-xl px-2 text-left transition hover:bg-white/[0.06] sm:gap-2.5 sm:px-2.5 ${
          open ? 'bg-white/[0.07]' : ''
        }`}
      >
        <Clock3 className={`hidden h-3.5 w-3.5 sm:block ${simulated ? 'text-amber-300' : 'text-fuchsia-300/80'}`} />
        <span className="flex flex-col leading-none">
          <span className="flex items-center gap-1 font-mono text-[12.5px] font-semibold tracking-tight">
            <span className={simulated ? 'text-amber-200' : 'text-white'}>{time}</span>
            <span className="text-[8px] font-medium tracking-[0.12em] text-white/35">IST</span>
            {simulated && (
              <span className="ml-0.5 hidden rounded bg-amber-400/15 px-1 py-0.5 text-[7.5px] font-bold tracking-[0.1em] text-amber-200 sm:inline">
                SIM
              </span>
            )}
          </span>
          <span className={`mt-1 hidden text-[9.5px] lg:block ${simulated ? 'text-amber-200/60' : 'text-white/40'}`}>
            {date}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-white/35 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="glass animate-pop-in absolute right-0 top-[calc(100%+12px)] z-50 w-[312px] rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-fuchsia-300" />
              <span className="font-display text-[14px] font-semibold text-white">Time travel</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close time travel"
              className="grid h-7 w-7 place-items-center rounded-lg text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-white/45">
            Jump to any IST date &amp; time. Positions, speeds and ETAs are replayed from the published
            timetable for that instant. Live NTES running data is shown only at the live instant.
          </p>

          <label className="mt-3.5 block text-[9px] font-semibold uppercase tracking-[0.18em] text-white/40">
            IST date &amp; time
          </label>
          <input
            type="datetime-local"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') apply();
            }}
            className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-white/[0.05] px-2.5 font-mono text-[12px] text-white outline-none transition [color-scheme:dark] focus:border-fuchsia-400/50 focus:bg-white/[0.07]"
          />
          {preview && parsed !== null && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-white/35">
              <span className="font-mono text-white/55">{preview.clock}</span>
              <span>·</span>
              <span>{preview.dayLabel}</span>
              <span>·</span>
              <span>IST</span>
            </div>
          )}

          <div className="mt-2.5 flex gap-1.5">
            {[
              { label: '−6h', mins: -360 },
              { label: '−1h', mins: -60 },
              { label: '+1h', mins: 60 },
              { label: '+6h', mins: 360 },
            ].map((q) => (
              <button
                key={q.label}
                type="button"
                aria-label={`Shift time by ${q.label}`}
                onClick={() => shift(q.mins)}
                className="h-7 flex-1 rounded-lg border border-white/10 bg-white/[0.03] font-mono text-[10.5px] text-white/60 transition hover:border-fuchsia-400/35 hover:bg-fuchsia-400/10 hover:text-white"
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={!valid}
              aria-label="View this moment"
              onClick={apply}
              className="h-9 flex-1 rounded-xl bg-fuchsia-500 text-[12px] font-semibold text-white shadow-[0_6px_20px_-6px_rgba(232,121,249,0.7)] transition hover:bg-fuchsia-400 disabled:opacity-40"
            >
              View this moment
            </button>
            {simulated && (
              <button
                type="button"
                aria-label="Back to live time"
                onClick={backToLive}
                className="flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3 text-[12px] font-medium text-white/75 transition hover:bg-white/[0.09] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Live
              </button>
            )}
          </div>

          {simulated && (
            <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-amber-400/20 bg-amber-400/[0.07] px-2.5 py-2 text-[10px] leading-snug text-amber-100/70">
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" />
              </span>
              Simulating {offsetLabel}. Timetable replay — not live NTES status.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
