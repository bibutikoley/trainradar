import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { MapPin, Search, TrainFront, X } from 'lucide-react';
import type { RadarEngine, Snapshot, TrainRuntime } from '../lib/engine';
import { prettyStation } from '../lib/format';
import { searchAll } from '../lib/search';
import type { StationTuple } from '../lib/types';

interface SearchBoxProps {
  engine: RadarEngine | null;
  snapshot: Snapshot | null;
  onSelectTrain: (id: string) => void;
  onSelectStation: (idx: number) => void;
}

type ResultItem =
  | { kind: 'train'; train: TrainRuntime }
  | { kind: 'station'; idx: number; station: StationTuple };

const QUICK_STATION_CODES = ['NDLS', 'CSMT', 'HWH', 'SBC', 'MAS', 'ADI'];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-white/35">{children}</div>;
}

export function SearchBox({ engine, snapshot, onSelectTrain, onSelectStation }: SearchBoxProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const liveCount = snapshot?.live.length ?? 0;
  const results = useMemo(() => {
    if (!engine || !query.trim()) return { trains: [], stations: [], query: '' };
    return searchAll(
      engine,
      query,
      7,
      5,
      (id) => snapshotRef.current?.byId.has(id) ?? false,
      (id) => snapshotRef.current?.byId.get(id)?.route?.name,
    );
    // Re-run when the live fleet set changes so NTES official names become searchable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, query, liveCount, snapshot?.mode]);

  const items: ResultItem[] = useMemo(() => {
    if (!query.trim()) return [];
    return [
      ...results.trains.map((h) => ({ kind: 'train' as const, train: h.train })),
      ...results.stations.map((h) => ({ kind: 'station' as const, idx: h.idx, station: h.station })),
    ];
  }, [results, query]);

  const trimmed = query.trim();

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // ⌘K / Ctrl+K focuses search.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Click outside closes the dropdown.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    inputRef.current?.blur();
  };

  const choose = (item: ResultItem) => {
    if (item.kind === 'train') onSelectTrain(item.train.id);
    else onSelectStation(item.idx);
    close();
  };

  const quickStations = useMemo(() => {
    if (!engine) return [];
    const out: { idx: number; station: StationTuple }[] = [];
    for (const code of QUICK_STATION_CODES) {
      const idx = engine.stations.findIndex((s) => s[0] === code);
      if (idx >= 0) out.push({ idx, station: engine.stations[idx] });
    }
    return out;
  }, [engine]);

  const highlights = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.live.filter((l) => l.train.cat === 0).slice(0, 4);
  }, [snapshot]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      inputRef.current?.blur();
      setOpen(false);
      return;
    }
    if (!open) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) setActiveIndex((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) setActiveIndex((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (items[activeIndex]) choose(items[activeIndex]);
    }
  };

  return (
    <div ref={rootRef} className="relative w-full">
      <div
        className={`flex h-10 items-center gap-2 rounded-xl border px-3 transition-all duration-200 ${
          open
            ? 'border-fuchsia-400/45 bg-white/[0.07] shadow-[0_0_0_4px_rgba(232,121,249,0.09)]'
            : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.06]'
        }`}
      >
        <Search className="h-4 w-4 shrink-0 text-white/40" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          type="text"
          inputMode="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Search trains, numbers or stations…"
          aria-label="Search trains or stations"
          className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-white outline-none placeholder:text-white/35 md:text-[13px]"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="grid h-5 w-5 place-items-center rounded-md text-white/40 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="hidden shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-white/35 md:inline-block">
            ⌘K
          </kbd>
        )}
      </div>

      {open && (
        <div className="glass animate-pop-in absolute inset-x-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-2xl">
          {!trimmed ? (
            <div className="p-3">
              {highlights.length > 0 && (
                <>
                  <div className="px-1.5 pb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-white/35">
                    Premium trains running now
                  </div>
                  <div className="grid grid-cols-1 gap-0.5">
                    {highlights.map((l) => (
                      <button
                        key={l.train.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onSelectTrain(l.train.id);
                          close();
                        }}
                        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition hover:bg-white/[0.06]"
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: l.train.catColor }} />
                        <span className="shrink-0 font-mono text-[11px] text-white/55">{l.train.id}</span>
                        <span className="min-w-0 flex-1 truncate text-[12px] text-white/80">
                          {l.route?.name ?? l.train.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-emerald-300/80">
                          {Math.round(l.speedKmh)} km/h
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className={`px-1.5 pb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-white/35 ${highlights.length ? 'mt-2 border-t border-white/[0.06] pt-2.5' : ''}`}>
                Jump to a station
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickStations.map(({ idx, station }) => (
                  <button
                    key={station[0]}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onSelectStation(idx);
                      close();
                    }}
                    className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white/70 transition hover:border-fuchsia-400/40 hover:bg-fuchsia-400/10 hover:text-white"
                  >
                    <MapPin className="h-3 w-3 text-fuchsia-300/70" />
                    {prettyStation(station[1])}
                    <span className="font-mono text-[9px] text-white/35">{station[0]}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2 border-t border-white/[0.06] px-1.5 pt-2.5 text-[10.5px] text-white/35">
                <TrainFront className="h-3.5 w-3.5" />
                Search by train number, train name, station or code
              </div>
            </div>
          ) : items.length === 0 ? (
            <div className="px-4 py-5 text-center">
              <div className="text-[13px] text-white/70">
                No matches for <span className="text-white">“{trimmed}”</span>
              </div>
              <div className="mt-1 text-[11px] text-white/35">
                Try a 5-digit train number like 12951, or a station code like NDLS.
              </div>
            </div>
          ) : (
            <div className="panel-scroll max-h-[62vh] overflow-y-auto p-1.5">
              {results.trains.length > 0 && (
                <>
                  <SectionLabel>Trains</SectionLabel>
                  {results.trains.map((hit, i) => {
                    const train = hit.train;
                    const isLive = snapshot?.byId.has(train.id) ?? false;
                    const active = activeIndex === i;
                    return (
                      <button
                        key={train.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveIndex(i)}
                        onClick={() => choose({ kind: 'train', train })}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                          active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'
                        }`}
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: train.catColor, boxShadow: `0 0 8px ${train.catColor}80` }}
                        />
                        <span className="w-[42px] shrink-0 font-mono text-[12px] text-fuchsia-200/85">{train.id}</span>
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-white/90">
                          {snapshot?.byId.get(train.id)?.route?.name ?? train.name}
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[9.5px] uppercase tracking-wider ${
                            isLive ? 'text-emerald-300/85' : 'text-white/25'
                          }`}
                        >
                          {isLive ? '● running' : snapshot?.mode === 'live' ? 'not running' : 'idle'}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
              {results.stations.length > 0 && (
                <>
                  <SectionLabel>Stations</SectionLabel>
                  {results.stations.map((hit, j) => {
                    const i = results.trains.length + j;
                    const active = activeIndex === i;
                    return (
                      <button
                        key={`${hit.station[0]}-${hit.idx}`}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveIndex(i)}
                        onClick={() => choose({ kind: 'station', idx: hit.idx, station: hit.station })}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                          active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'
                        }`}
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-fuchsia-300/70" />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-white/90">
                          {prettyStation(hit.station[1])}
                        </span>
                        <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-white/50">
                          {hit.station[0]}
                        </span>
                        <span className="hidden w-[86px] shrink-0 truncate text-right text-[10.5px] text-white/35 sm:block">
                          {hit.station[4] || hit.station[5]}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
              <div className="mt-1 flex items-center gap-3 border-t border-white/[0.06] px-2.5 py-2 text-[10px] text-white/30">
                <span>↑↓ navigate</span>
                <span>↵ select</span>
                <span>esc close</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
