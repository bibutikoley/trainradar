import { Info, Radio, SlidersHorizontal } from 'lucide-react';
import { CATEGORIES } from '../lib/categories';
import type { TrackerStatus } from '../lib/live';

interface FiltersPanelProps {
  visible: Set<number>;
  counts: number[];
  total: number;
  movingCount: number;
  haltedCount: number;
  tracker: TrackerStatus;
  clockMs: number;
  onToggle: (catIdx: number) => void;
  onShowAll: () => void;
}

/** Desktop fleet-layer + legend card (left side). */
export function FiltersPanel({
  visible,
  counts,
  total,
  movingCount,
  haltedCount,
  tracker,
  clockMs,
  onToggle,
  onShowAll,
}: FiltersPanelProps) {
  const allOn = visible.size === CATEGORIES.length;
  const syncAgeSec =
    tracker.lastSyncAt != null ? Math.max(0, Math.round((clockMs - tracker.lastSyncAt) / 1000)) : null;
  const syncAgeLabel =
    syncAgeSec == null
      ? null
      : syncAgeSec < 60
        ? `${syncAgeSec}s ago`
        : `${Math.floor(syncAgeSec / 60)}m ${syncAgeSec % 60}s ago`;

  return (
    <aside className="glass pointer-events-auto fixed left-4 top-[80px] z-30 hidden w-[266px] overflow-hidden rounded-2xl lg:block">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-4 pb-3 pt-3.5">
        <div>
          <div className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.2em] text-white/40">
            <SlidersHorizontal className="h-3 w-3 text-fuchsia-300/70" />
            Fleet layers
          </div>
          <div className="mt-1 font-display text-[15px] font-semibold leading-none text-white">
            Running categories
          </div>
        </div>
        <button
          type="button"
          onClick={onShowAll}
          disabled={allOn}
          className="shrink-0 rounded-lg border border-fuchsia-400/25 bg-fuchsia-400/10 px-2 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-fuchsia-200 transition hover:bg-fuchsia-400/20 disabled:cursor-default disabled:border-white/[0.07] disabled:bg-transparent disabled:text-white/25"
        >
          {allOn ? 'All on' : 'Show all'}
        </button>
      </div>

      <div className="space-y-1 p-2">
        {CATEGORIES.map((cat, i) => {
          const on = visible.has(i);
          const count = counts[i] ?? 0;
          return (
            <button
              key={cat.key}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(i)}
              className={`flex w-full items-center gap-3 rounded-xl border px-2.5 py-2.5 text-left transition ${
                on
                  ? 'border-white/[0.08] bg-white/[0.045] hover:bg-white/[0.08]'
                  : 'border-transparent bg-transparent opacity-40 hover:opacity-70'
              }`}
            >
              <span className="grid h-4 w-4 shrink-0 place-items-center">
                {on ? (
                  <span
                    className="h-2.5 w-2.5 rounded-[4px]"
                    style={{ background: cat.color, boxShadow: `0 0 10px ${cat.color}99` }}
                  />
                ) : (
                  <span
                    className="h-2.5 w-2.5 rounded-[4px] border-[1.5px]"
                    style={{ borderColor: cat.color }}
                  />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-semibold leading-tight text-white/90">
                  {cat.label}
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-white/40">{cat.description}</span>
              </span>
              <span
                className="shrink-0 font-mono text-[12px] font-semibold tabular-nums"
                style={{ color: on ? cat.color : 'rgba(255,255,255,0.35)' }}
              >
                {count.toLocaleString('en-IN')}
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-white/[0.07] px-4 py-3">
        <div className="flex items-center justify-between text-[10.5px] text-white/45">
          <span>{tracker.live ? 'Confirmed running' : 'Total running'}</span>
          <span className="font-mono text-[11.5px] font-semibold text-white">
            {total.toLocaleString('en-IN')}
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between text-[10.5px] text-white/45">
          <span>Moving · halted</span>
          <span className="font-mono text-[11px] text-white/65">
            {movingCount.toLocaleString('en-IN')} · {haltedCount.toLocaleString('en-IN')}
          </span>
        </div>

        {tracker.live ? (
          <>
            <div className="mt-3 flex items-start gap-1.5 rounded-lg border border-emerald-400/15 bg-emerald-400/[0.05] p-2 text-[10px] leading-relaxed text-emerald-100/65">
              <Radio className="mt-px h-3 w-3 shrink-0 text-emerald-300/80" />
              <span>
                NTES-verified fleet: only trains Indian Railways reports running now. Positions are
                anchored to the last reported station event and interpolated along the train&apos;s current
                NTES timetable leg to the next halt — not GPS.
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[9px] uppercase tracking-[0.1em] text-white/35">
              <span className={tracker.stale ? 'text-amber-200/80' : ''}>
                {tracker.stale ? 'Reconnecting · last sync' : 'Synced'} {syncAgeLabel ?? '—'}
              </span>
              <span className="text-right">
                {tracker.activeSent.toLocaleString('en-IN')} reported
                {tracker.activeSent > total ? ` · ${tracker.activeSent - total} off-route` : ''}
                {tracker.errors > 0 ? ` · ${tracker.errors} err` : ''}
              </span>
            </div>
          </>
        ) : (
          <p className="mt-3 flex gap-1.5 rounded-lg border border-amber-300/15 bg-amber-300/[0.05] p-2 text-[10px] leading-relaxed text-amber-100/60">
            <Info className="mt-px h-3 w-3 shrink-0 text-amber-200/70" />
            <span>
              {tracker.mode === 'sim'
                ? 'Timetable simulation: positions, speeds and ETAs are replayed from the published schedule — not live running status.'
                : tracker.mode === 'syncing'
                  ? `Syncing the live NTES fleet and current NTES schedules (${tracker.totalQueried.toLocaleString('en-IN')} trains queried on startup). Showing a timetable estimate meanwhile.`
                  : `Live NTES feed unavailable${tracker.error ? ` (${tracker.error})` : ''}. Showing a timetable estimate — schedules may be stale.`}
            </span>
          </p>
        )}
      </div>
    </aside>
  );
}

/** Compact horizontally scrollable category chips for narrow screens. */
export function CategoryStrip({ visible, counts, onToggle }: Pick<FiltersPanelProps, 'visible' | 'counts' | 'onToggle'>) {
  return (
    <div className="no-scrollbar pointer-events-auto fixed inset-x-2.5 top-[114px] z-30 flex gap-1.5 overflow-x-auto pb-1 md:inset-x-3 md:top-[72px] lg:hidden">
      {CATEGORIES.map((cat, i) => {
        const on = visible.has(i);
        return (
          <button
            key={cat.key}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(i)}
            className={`glass-soft flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[10.5px] font-medium transition ${
              on ? 'text-white shadow-[0_6px_18px_-8px_rgba(0,0,0,0.8)]' : 'text-white/40 opacity-70'
            }`}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={
                on
                  ? { background: cat.color, boxShadow: `0 0 8px ${cat.color}80` }
                  : { border: `1.5px solid ${cat.color}` }
              }
            />
            <span>{cat.label}</span>
            <span className="font-mono text-[10px] tabular-nums text-white/50">{(counts[i] ?? 0).toLocaleString('en-IN')}</span>
          </button>
        );
      })}
    </div>
  );
}
