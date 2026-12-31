import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowRight, ChevronDown, Info, RefreshCw, Search, TrainFront, X } from 'lucide-react';
import { fetchCoachLayout, fetchReservationChart, fetchTrainRun } from '../lib/api';
import type { RadarEngine } from '../lib/engine';
import { prettyStation } from '../lib/format';
import {
  applyCoachOrderToCoaches,
  berthType,
  buildBerthJourney,
  buildCoachDiagram,
  classLabel,
  shiftIsoDate,
  type BerthJourneyStep,
} from '../lib/chart';
import { radarToNtesStationCode } from '../lib/live';
import type {
  ChartBerth,
  ChartCoach,
  ChartCoachLayout,
  ChartVacantBerth,
  LiveScheduleWire,
  ReservationChartResponse,
} from '../lib/types';

interface ChartPanelProps {
  engine: RadarEngine;
  schedules?: Record<string, LiveScheduleWire> | null;
  defaultTrainNo?: string;
  defaultBoarding?: string;
  defaultStartDate?: string;
  onClose: () => void;
}

interface BoardingOption {
  code: string;
  name: string;
  isOrigin?: boolean;
  isDestination?: boolean;
}

interface TrainOption {
  id: string;
  name: string;
  source?: string;
  dest?: string;
}

function compactStationText(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Route stations for a train, preferring the current NTES schedule when loaded. */
function routeBoardingOptions(
  engine: RadarEngine,
  schedules: Record<string, LiveScheduleWire> | null | undefined,
  trainNo: string,
): BoardingOption[] {
  const t = trainNo.trim();
  if (!t) return [];
  const live = schedules?.[t];
  if (live && Array.isArray(live.st) && live.st.length > 0) {
    const out: BoardingOption[] = [];
    for (let i = 0; i < live.st.length; i += 1) {
      const stop = live.st[i];
      const code = String(stop[0] || '').trim().toUpperCase();
      if (!code) continue;
      out.push({
        code,
        name: prettyStation(String(stop[1] || code).trim()),
        isOrigin: i === 0,
        isDestination: i === live.st.length - 1,
      });
    }
    if (out.length > 0) return out;
  }
  const train = engine.byId.get(t);
  if (!train) return [];
  const out: BoardingOption[] = [];
  for (let i = 0; i < train.stopCount; i += 1) {
    const station = engine.stations[train.stationIds[i]];
    if (!station) continue;
    // The offline dataset uses older renamed station codes (e.g. CSTM); IRCTC/NTES
    // expect the current code (CSMT).
    const code = radarToNtesStationCode(String(station[0] || ''));
    if (!code) continue;
    out.push({
      code,
      name: prettyStation(String(station[1] || code)),
      isOrigin: i === 0,
      isDestination: i === train.stopCount - 1,
    });
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todayIstIso(): string {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

function ntesDateToIso(text?: string): string | null {
  if (!text) return null;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const mon = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mon < 0) return null;
  return `${m[3]}-${String(mon + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Convert IRCTC's ISO or DD-Mon-YYYY start date to the DD-Mon-YYYY NTES expects. */
function irctcStartDateToNtesDate(text?: string): string | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) {
    const mon = MONTHS[Number(iso[2]) - 1];
    return mon ? `${Number(iso[3])}-${mon}-${iso[1]}` : undefined;
  }
  return ntesDateToIso(trimmed) ? trimmed : undefined;
}

function statusPill(status: ChartBerth['status']): { label: string; cls: string } {
  switch (status) {
    case 'vacant':
      return { label: 'Vacant', cls: 'border-emerald-400/30 bg-emerald-400/12 text-emerald-200' };
    case 'partial':
      return { label: 'Partial vacancy', cls: 'border-amber-300/30 bg-amber-300/12 text-amber-100' };
    case 'disabled':
      return { label: 'Disabled / damaged', cls: 'border-white/10 bg-white/[0.04] text-white/40' };
    default:
      return { label: 'Occupied', cls: 'border-rose-400/25 bg-rose-400/10 text-rose-200/85' };
  }
}

function berthTileClass(status: ChartBerth['status'], active: boolean): string {
  const base = 'flex flex-col items-center justify-center rounded-lg border px-1 py-1 transition';
  const tone =
    status === 'vacant'
      ? 'border-emerald-400/35 bg-emerald-400/15 text-emerald-100 hover:bg-emerald-400/25'
      : status === 'partial'
        ? 'border-amber-300/35 bg-amber-300/12 text-amber-100 hover:bg-amber-300/20'
        : status === 'disabled'
          ? 'border-white/5 bg-white/[0.02] text-white/25'
          : 'border-white/10 bg-white/[0.04] text-white/45 hover:bg-white/[0.08]';
  return `${base} ${tone} ${active ? 'ring-2 ring-fuchsia-400/80' : ''}`;
}

export function ChartPanel({
  engine,
  schedules,
  defaultTrainNo = '',
  defaultBoarding = '',
  defaultStartDate,
  onClose,
}: ChartPanelProps) {
  const initialDate = ntesDateToIso(defaultStartDate) ?? todayIstIso();
  const [trainNo, setTrainNo] = useState(defaultTrainNo);
  const [trainOpen, setTrainOpen] = useState(false);
  const [trainActive, setTrainActive] = useState(0);
  const [date, setDate] = useState(initialDate);
  const [boarding, setBoarding] = useState(() => radarToNtesStationCode(defaultBoarding));
  const [boardingOpen, setBoardingOpen] = useState(false);
  const [boardingSearch, setBoardingSearch] = useState('');
  const [boardingActive, setBoardingActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [data, setData] = useState<ReservationChartResponse | null>(null);
  const [coachOrder, setCoachOrder] = useState('');
  const [layouts, setLayouts] = useState<ChartCoachLayout[]>([]);
  const [layoutLoading, setLayoutLoading] = useState<string | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [classFilter, setClassFilter] = useState('ALL');
  const [selectedCoach, setSelectedCoach] = useState<string | null>(null);
  const [selectedBerthNo, setSelectedBerthNo] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const layoutAbortRef = useRef<AbortController | null>(null);
  const trainBoxRef = useRef<HTMLDivElement | null>(null);
  const boardingBoxRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const berthDetailRef = useRef<HTMLDivElement | null>(null);
  const previousTrainRef = useRef(defaultTrainNo.trim());
  const autoBoardingRef = useRef<string | null>(null);

  const trainCatalog = useMemo<TrainOption[]>(() => {
    const map = new Map<string, TrainOption>();
    for (const train of engine.trains) {
      map.set(train.id, {
        id: train.id,
        name: train.name,
        source: engine.stations[train.sourceStation]?.[0] ?? '',
        dest: engine.stations[train.destStation]?.[0] ?? '',
      });
    }
    if (schedules) {
      for (const [id, wire] of Object.entries(schedules)) {
        if (!wire) continue;
        const existing = map.get(id);
        map.set(id, {
          id,
          name: String(wire.n || existing?.name || '').trim(),
          source: String(wire.s || existing?.source || '').trim(),
          dest: String(wire.d || existing?.dest || '').trim(),
        });
      }
    }
    return [...map.values()];
  }, [engine, schedules]);
  const trainQuery = trainNo.trim().toUpperCase();
  const filteredTrainOptions = useMemo<TrainOption[]>(() => {
    if (!trainQuery) return [];
    const compact = compactStationText(trainQuery);
    const scored: { option: TrainOption; score: number }[] = [];
    for (const option of trainCatalog) {
      const id = option.id.toUpperCase();
      const name = option.name.toUpperCase();
      let score = -1;
      if (id === trainQuery) score = 0;
      else if (id.startsWith(trainQuery)) score = 1;
      else if (name.startsWith(trainQuery)) score = 2;
      else if (id.includes(trainQuery)) score = 3;
      else if (name.includes(trainQuery)) score = 4;
      else if (compact && compactStationText(name).includes(compact)) score = 5;
      if (score >= 0) scored.push({ option, score });
    }
    scored.sort((a, b) => a.score - b.score || a.option.id.localeCompare(b.option.id));
    return scored.slice(0, 12).map((entry) => entry.option);
  }, [trainCatalog, trainQuery]);
  const selectedTrainOption = useMemo(
    () => trainCatalog.find((option) => option.id === trainQuery) ?? null,
    [trainCatalog, trainQuery],
  );

  const routeOptions = useMemo(
    () => routeBoardingOptions(engine, schedules, trainNo),
    [engine, schedules, trainNo],
  );
  const filteredRouteOptions = useMemo(() => {
    const q = compactStationText(boardingSearch);
    if (!q) return routeOptions;
    return routeOptions.filter(
      (option) =>
        compactStationText(option.code).includes(q) ||
        compactStationText(option.name).includes(q),
    );
  }, [routeOptions, boardingSearch]);
  const fallbackStationOptions = useMemo<BoardingOption[]>(() => {
    if (routeOptions.length > 0) return [];
    const q = compactStationText(boardingSearch);
    if (!q) return [];
    const out: BoardingOption[] = [];
    for (let i = 0; i < engine.stations.length && out.length < 14; i += 1) {
      const station = engine.stations[i];
      const rawCode = String(station[0] || '').trim().toUpperCase();
      const code = radarToNtesStationCode(rawCode);
      const name = prettyStation(String(station[1] || code));
      if (
        compactStationText(rawCode).includes(q) ||
        compactStationText(code).includes(q) ||
        compactStationText(name).includes(q)
      ) {
        out.push({ code, name });
      }
    }
    return out;
  }, [engine, routeOptions.length, boardingSearch]);
  const dropdownOptions = routeOptions.length > 0 ? filteredRouteOptions : fallbackStationOptions;

  // Prefill the boarding station with the origin when a train is entered and the
  // current boarding value is empty or was itself auto-filled for the previous train.
  useEffect(() => {
    const t = trainNo.trim();
    const changed = t !== previousTrainRef.current;
    if (changed) previousTrainRef.current = t;
    if (routeOptions.length === 0) return;
    const origin = routeOptions[0]?.code;
    if (!origin) return;
    const current = boarding.trim().toUpperCase();
    const auto = autoBoardingRef.current;
    const canReplace = current === '' || (changed && auto !== null && current === auto.toUpperCase());
    if (!canReplace) return;
    setBoarding(origin);
    autoBoardingRef.current = origin;
    setBoardingSearch('');
    setBoardingOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trainNo, routeOptions]);

  const load = useCallback(async (tNo: string, dt: string, bd: string) => {
    abortRef.current?.abort();
    layoutAbortRef.current?.abort();
    layoutAbortRef.current = null;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 120_000);
    setLoading(true);
    setError(null);
    setErrorCode(null);
    setCoachOrder('');
    setLayouts([]);
    setLayoutLoading(null);
    setLayoutError(null);
    try {
      // Coach layouts are fetched lazily per selected coach; the base chart is
      // just composition + vacancy counts/segments (much faster and gentler on IRCTC).
      const res = await fetchReservationChart(tNo, dt, bd, ctrl.signal, false);
      window.clearTimeout(timer);
      if (ctrl !== abortRef.current) return;
      if (res.ok) {
        setData(res);
        setLayouts(res.layouts ?? []);
        setClassFilter('ALL');
        setSelectedCoach((prev) => {
          const nextCoaches = res.coaches ?? [];
          const nextLayouts = res.layouts ?? [];
          if (prev && nextCoaches.some((c) => c.coachName === prev)) return prev;
          return nextLayouts[0]?.coachName ?? nextCoaches[0]?.coachName ?? null;
        });
        setSelectedBerthNo(null);
      } else {
        setData(null);
        setError(res.error || 'Could not load reservation chart');
        setErrorCode(res.code || null);
      }
    } catch (err) {
      window.clearTimeout(timer);
      if (ctrl !== abortRef.current) return;
      if ((err as Error)?.name === 'AbortError' && !timedOut) return;
      setData(null);
      setLayouts([]);
      setError(
        timedOut ? 'Chart request timed out' : err instanceof Error ? err.message : 'Could not load reservation chart',
      );
      setErrorCode(null);
    } finally {
      if (ctrl === abortRef.current) setLoading(false);
    }
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      layoutAbortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (boardingOpen || trainOpen) {
        if (boardingOpen) setBoardingOpen(false);
        if (trainOpen) setTrainOpen(false);
        return;
      }
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose, boardingOpen, trainOpen]);

  // Modal focus management: move focus into the drawer, trap Tab inside it, and
  // restore focus to the trigger element when the panel closes.
  useEffect(() => {
    const panel = panelRef.current;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel?.focus({ preventScroll: true });
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Tab' || !panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
      if (focusable.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panel.contains(active);
      if (e.shiftKey) {
        if (!inside || active === first || active === panel) {
          e.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last || active === panel) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    if (!boardingOpen && !trainOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (boardingOpen && !boardingBoxRef.current?.contains(target)) setBoardingOpen(false);
      if (trainOpen && !trainBoxRef.current?.contains(target)) setTrainOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [boardingOpen, trainOpen]);

  useEffect(() => {
    setBoardingActive(0);
  }, [boardingOpen, boardingSearch, trainNo]);

  useEffect(() => {
    setTrainActive(0);
  }, [trainOpen, trainQuery]);

  const chooseTrain = (option: TrainOption) => {
    setTrainNo(option.id);
    setTrainOpen(false);
    setTrainActive(0);
  };

  const onTrainKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!trainOpen) {
        setTrainOpen(true);
      } else if (filteredTrainOptions.length > 0) {
        setTrainActive((i) => (i + 1) % filteredTrainOptions.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (trainOpen && filteredTrainOptions.length > 0) {
        setTrainActive((i) => (i - 1 + filteredTrainOptions.length) % filteredTrainOptions.length);
      }
      return;
    }
    if (e.key === 'Enter' && trainOpen && filteredTrainOptions[trainActive]) {
      const option = filteredTrainOptions[trainActive];
      if (option.id !== trainQuery || !/^\d{4,6}$/.test(trainQuery)) {
        e.preventDefault();
        chooseTrain(option);
        return;
      }
    }
    if (e.key === 'Escape' && trainOpen) {
      e.preventDefault();
      setTrainOpen(false);
      return;
    }
    if (e.key === 'Tab') setTrainOpen(false);
  };

  const chooseBoarding = (option: BoardingOption) => {
    setBoarding(option.code);
    autoBoardingRef.current = null;
    setBoardingSearch('');
    setBoardingOpen(false);
    setBoardingActive(0);
  };

  const onBoardingKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!boardingOpen) {
        setBoardingOpen(true);
        setBoardingSearch('');
      } else if (dropdownOptions.length > 0) {
        setBoardingActive((i) => (i + 1) % dropdownOptions.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (boardingOpen && dropdownOptions.length > 0) {
        setBoardingActive((i) => (i - 1 + dropdownOptions.length) % dropdownOptions.length);
      }
      return;
    }
    if (e.key === 'Enter' && boardingOpen && dropdownOptions[boardingActive]) {
      e.preventDefault();
      chooseBoarding(dropdownOptions[boardingActive]);
      return;
    }
    if (e.key === 'Escape' && boardingOpen) {
      e.preventDefault();
      setBoardingOpen(false);
      return;
    }
    if (e.key === 'Tab') setBoardingOpen(false);
  };

  // If opened while a train/station is selected, prefill and load once.
  useEffect(() => {
    const t = defaultTrainNo.trim();
    const b = radarToNtesStationCode(defaultBoarding);
    if (/^\d{4,6}$/.test(t) && /^[A-Z0-9]{1,10}$/.test(b)) {
      void load(t, initialDate, b);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resolveBoardingCode = (input: string): string => {
    const rawBoarding = radarToNtesStationCode(input);
    const compact = compactStationText(rawBoarding);
    if (!rawBoarding) return '';
    const routeMatch = routeOptions.find(
      (option) =>
        option.code.toUpperCase() === rawBoarding ||
        compactStationText(option.code) === compact ||
        compactStationText(option.name) === compact,
    );
    if (routeMatch) return routeMatch.code;
    if (/^[A-Z0-9]{1,10}$/.test(rawBoarding)) return rawBoarding;
    if (compact) {
      for (const station of engine.stations) {
        const code = String(station[0] || '').trim().toUpperCase();
        if (
          compactStationText(code) === compact ||
          compactStationText(radarToNtesStationCode(code)) === compact ||
          compactStationText(String(station[1] || '')) === compact
        ) {
          return radarToNtesStationCode(code);
        }
      }
    }
    return '';
  };

  // Changing the journey date reloads the current train/boarding chart immediately.
  const changeJourneyDate = (nextDate: string) => {
    if (!nextDate) return;
    setDate(nextDate);
    const t = trainNo.trim();
    const b = resolveBoardingCode(boarding);
    if (/^\d{4,6}$/.test(t) && /^[A-Z0-9]{1,10}$/.test(b)) {
      void load(t, nextDate, b);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = trainNo.trim();
    const b = resolveBoardingCode(boarding);
    if (!/^\d{4,6}$/.test(t)) {
      setError('Pick a train from the list or enter a 4–6 digit train number (e.g. 12951).');
      setErrorCode('input');
      return;
    }
    if (!/^[A-Z0-9]{1,10}$/.test(b)) {
      setError('Pick a boarding station from the list or enter a valid station code (e.g. NDLS).');
      setErrorCode('input');
      return;
    }
    if (!date) {
      setError('Choose a journey date.');
      setErrorCode('input');
      return;
    }
    setBoarding(b);
    autoBoardingRef.current = null;
    setBoardingOpen(false);
    setBoardingSearch('');
    setTrainOpen(false);
    void load(t, date, b);
  };

  const rawCoaches = useMemo<ChartCoach[]>(() => data?.coaches ?? [], [data]);

  // When IRCTC omits engine-relative positions, use the live NTES coach order from
  // the selected train's run details to fill them in and sort the coaches.
  useEffect(() => {
    if (!data || rawCoaches.length === 0) return;
    const missingPositions = rawCoaches.some(
      (c) => c.positionFromEngine == null || c.positionFromEngine <= 0,
    );
    if (!missingPositions) return;
    const t = (data.trainNo || data.request?.trainNo || '').trim();
    if (!/^\d{4,6}$/.test(t)) return;
    const startDate = irctcStartDateToNtesDate(data.trainStartDate || data.request?.date);
    let cancelled = false;
    const ctrl = new AbortController();
    fetchTrainRun(t, startDate, ctrl.signal)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.run?.coachPosition) setCoachOrder(res.run.coachPosition);
      })
      .catch(() => {
        // NTES coach order is optional; IRCTC coach data still renders without it.
      });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [data, rawCoaches]);

  const coaches = useMemo(
    () => applyCoachOrderToCoaches(rawCoaches, coachOrder),
    [rawCoaches, coachOrder],
  );
  const vacantBerths = useMemo<ChartVacantBerth[]>(() => data?.vacantBerths ?? [], [data]);
  const classes = useMemo(() => [...new Set(coaches.map((c) => c.classCode).filter(Boolean))], [coaches]);
  const filteredCoaches = useMemo(
    () => (classFilter === 'ALL' ? coaches : coaches.filter((c) => c.classCode === classFilter)),
    [coaches, classFilter],
  );
  const filteredVacant = useMemo(
    () => (classFilter === 'ALL' ? vacantBerths : vacantBerths.filter((v) => v.classCode === classFilter)),
    [vacantBerths, classFilter],
  );
  const vacantByCoach = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of filteredVacant) map.set(v.coachName, (map.get(v.coachName) ?? 0) + 1);
    return map;
  }, [filteredVacant]);

  useEffect(() => {
    if (filteredCoaches.length === 0) return;
    const stillValid = selectedCoach && filteredCoaches.some((c) => c.coachName === selectedCoach);
    if (stillValid) return;
    const withLayout = filteredCoaches.find((c) => layouts.some((l) => l.coachName === c.coachName));
    setSelectedCoach((withLayout ?? filteredCoaches[0]).coachName);
    setSelectedBerthNo(null);
  }, [filteredCoaches, layouts, selectedCoach]);

  // Fetch the berth-level layout for the selected coach on demand, then merge it in.
  useEffect(() => {
    if (!data || !selectedCoach) return;
    if (layouts.some((l) => l.coachName === selectedCoach)) return;
    const coachRow = (data.coaches ?? []).find((c) => c.coachName === selectedCoach);
    if (!coachRow) return;
    const trainNoVal = data.trainNo || data.request?.trainNo || trainNo;
    const dateVal = data.request?.date || date;
    const boardingVal = data.boardingStation || boarding;
    const ctrl = new AbortController();
    layoutAbortRef.current?.abort();
    layoutAbortRef.current = ctrl;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 60_000);
    setLayoutLoading(selectedCoach);
    setLayoutError(null);
    fetchCoachLayout(trainNoVal, dateVal, boardingVal, selectedCoach, coachRow.classCode, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        window.clearTimeout(timer);
        if (res.ok && (res.layouts?.length ?? 0) > 0) {
          setLayouts((prev) => [
            ...prev.filter((l) => l.coachName !== selectedCoach),
            ...(res.layouts ?? []),
          ]);
        } else {
          const warning =
            res.warnings?.find((w) => w.scope === 'layout') ?? res.warnings?.[0] ?? null;
          setLayoutError(
            warning?.message || res.error || 'No berth-level layout is available for this coach',
          );
        }
      })
      .catch((err) => {
        if (layoutAbortRef.current !== ctrl) return;
        window.clearTimeout(timer);
        setLayoutError(
          timedOut
            ? 'Coach layout request timed out'
            : err instanceof Error
              ? err.message
              : 'Could not load coach layout',
        );
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (layoutAbortRef.current === ctrl) {
          layoutAbortRef.current = null;
          setLayoutLoading((cur) => (cur === selectedCoach ? null : cur));
        }
      });
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
      if (layoutAbortRef.current === ctrl) layoutAbortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, selectedCoach, layouts]);

  const selectedLayout = useMemo(
    () => layouts.find((l) => l.coachName === selectedCoach) ?? null,
    [layouts, selectedCoach],
  );
  const coachDiagram = useMemo(
    () => (selectedLayout ? buildCoachDiagram(selectedLayout.berths, selectedLayout.classCode) : null),
    [selectedLayout],
  );
  const activeBerth = useMemo<ChartBerth | null>(() => {
    if (!selectedLayout || selectedLayout.berths.length === 0) return null;
    const found = selectedBerthNo
      ? selectedLayout.berths.find((b) => String(b.berthNo) === selectedBerthNo)
      : undefined;
    return (
      found ??
      selectedLayout.berths.find((b) => b.status === 'vacant' || b.status === 'partial') ??
      selectedLayout.berths[0]
    );
  }, [selectedLayout, selectedBerthNo]);

  // Route station order (current NTES schedule first) for ordering berth segments and
  // filling in implicit vacant gaps between bookings.
  const routeStationOrder = useMemo(() => {
    const t = (data?.request?.trainNo || data?.trainNo || trainNo || '').trim();
    if (!t) return [];
    const live = schedules?.[t];
    if (live && Array.isArray(live.st) && live.st.length > 0) {
      return live.st.map((stop) => radarToNtesStationCode(String(stop[0] || '')));
    }
    const train = engine.byId.get(t);
    if (!train) return [];
    const out: string[] = [];
    for (let i = 0; i < train.stopCount; i += 1) {
      const station = engine.stations[train.stationIds[i]];
      if (station) out.push(radarToNtesStationCode(String(station[0] || '')));
    }
    return out;
  }, [engine, schedules, data?.request?.trainNo, data?.trainNo, trainNo]);

  const activeJourney = useMemo<BerthJourneyStep[]>(() => {
    if (!activeBerth || !data) return [];
    return buildBerthJourney(
      activeBerth,
      data.from,
      data.to || data.destinationStation,
      routeStationOrder,
    );
  }, [activeBerth, data, routeStationOrder]);
  const journeySummary = useMemo(() => {
    let booked = 0;
    let vacant = 0;
    let blocked = 0;
    for (const step of activeJourney) {
      if (step.kind === 'booked') booked += 1;
      else if (step.kind === 'vacant') vacant += 1;
      else blocked += 1;
    }
    return { booked, vacant, blocked };
  }, [activeJourney]);

  const statusCounts = useMemo(() => {
    const counts = { vacant: 0, partial: 0, occupied: 0, disabled: 0 };
    if (selectedLayout) for (const b of selectedLayout.berths) counts[b.status] += 1;
    return counts;
  }, [selectedLayout]);

  const stationName = useCallback(
    (code: string): string => {
      if (!code) return '';
      const idx = engine.stationIndexForCode(code);
      if (idx < 0) return code;
      const st = engine.stations[idx];
      const name = prettyStation(st[1]);
      return name && name.toUpperCase() !== code.toUpperCase() ? name : code;
    },
    [engine],
  );
  const totalWholeJourneyVacant = filteredCoaches.reduce((sum, c) => sum + (c.vacantBerths ?? 0), 0);
  const chartPrepared = data?.chartStatus?.chartPrepared !== false && coaches.length > 0;

  const journeyStepLine = (step: BerthJourneyStep, index: number) => {
    const fromName = stationName(step.from);
    const toName = stationName(step.to);
    const cls =
      step.kind === 'booked'
        ? 'border-rose-400/20 bg-rose-400/[0.06] text-rose-100/80'
        : step.kind === 'blocked'
          ? 'border-amber-300/20 bg-amber-300/[0.06] text-amber-100/75'
          : 'border-emerald-400/20 bg-emerald-400/[0.06] text-emerald-100/80';
    const label = step.kind === 'booked' ? 'Booked' : step.kind === 'blocked' ? 'Blocked' : 'Vacant';
    const description =
      step.kind === 'booked'
        ? `Occupied from ${fromName} (${step.from}) to ${toName} (${step.to})`
        : step.kind === 'blocked'
          ? `Reserved/blocked from ${fromName} (${step.from}) to ${toName} (${step.to})`
          : `Vacant from ${fromName} (${step.from}) to ${toName} (${step.to})`;
    return (
      <li
        key={`${step.kind}-${step.from}-${step.to}-${index}`}
        className={`rounded-lg border px-2 py-1.5 text-[10.5px] leading-snug ${cls}`}
      >
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-current/30 font-mono text-[8px] opacity-70">
            {index + 1}
          </span>
          <span className="font-semibold">{label}</span>
          <span className="font-mono text-white/85">{step.from}</span>
          <ArrowRight className="h-2.5 w-2.5 shrink-0 opacity-50" />
          <span className="font-mono text-white/85">{step.to}</span>
          {step.quota && (
            <span className="ml-auto shrink-0 rounded border border-current/25 px-1 py-px font-mono text-[8px] uppercase tracking-wider opacity-75">
              {step.quota}
            </span>
          )}
        </div>
        <div className="mt-0.5 pl-5 text-[10px] leading-snug text-white/55">{description}</div>
      </li>
    );
  };

  const renderBerthTile = (berth: ChartBerth) => {
    const active = activeBerth != null && String(activeBerth.berthNo) === String(berth.berthNo);
    return (
      <button
        key={`${berth.berthNo}-${berth.berthCode}`}
        type="button"
        onClick={() => {
          setSelectedBerthNo(String(berth.berthNo));
          window.setTimeout(() => {
            berthDetailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 40);
        }}
        title={`Berth ${berth.berthNo} · ${berthType(berth.berthCode)} · ${statusPill(berth.status).label}`}
        className={`${berthTileClass(berth.status, active)} min-h-[34px] w-full`}
      >
        <span className="font-mono text-[11px] font-semibold leading-none">{berth.berthNo}</span>
        <span className="mt-0.5 text-[7.5px] uppercase leading-none opacity-70">
          {berth.berthCode || '—'}
        </span>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <button
        type="button"
        aria-label="Close chart panel"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/55 backdrop-blur-[2px]"
      />
      <aside
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className="drawer-shell glass animate-panel-in relative z-10 flex h-full w-full max-w-[700px] flex-col overflow-hidden border-l border-white/10 outline-none"
        aria-label="Reservation chart and vacant berths"
      >
        <div className="shrink-0 border-b border-white/[0.07] px-4 pb-3 pt-3 lg:px-5 lg:pt-4">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-md border border-fuchsia-400/30 bg-fuchsia-400/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.14em] text-fuchsia-200">
              <TrainFront className="h-3 w-3" />
              Reservation chart
            </span>
            <span className="hidden text-[10px] text-white/35 sm:inline">
              IRCTC Online Charts · vacant berths · boarding / de-boarding segments
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close reservation chart"
              className="ml-auto grid h-8 w-8 place-items-center rounded-lg text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={submit} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1.25fr_1fr_auto]">
            <div ref={trainBoxRef} className="relative flex min-w-0 flex-col gap-1">
              <span className="text-[8.5px] font-semibold uppercase tracking-[0.16em] text-white/40">
                Train no. / name
              </span>
              <div className="relative">
                <input
                  value={trainNo}
                  onChange={(e) => {
                    const value = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 32);
                    setTrainNo(value);
                    setTrainOpen(true);
                  }}
                  onFocus={() => setTrainOpen(true)}
                  onClick={() => setTrainOpen(true)}
                  onKeyDown={onTrainKeyDown}
                  role="combobox"
                  aria-expanded={trainOpen}
                  aria-autocomplete="list"
                  aria-controls="train-options"
                  placeholder="12301 or Rajdhani"
                  aria-label="Train number or name"
                  title={selectedTrainOption ? `${selectedTrainOption.id} · ${selectedTrainOption.name}` : undefined}
                  autoComplete="off"
                  className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.05] pl-2.5 pr-14 font-mono text-[12.5px] uppercase text-white outline-none transition placeholder:text-white/25 focus:border-fuchsia-400/50 focus:bg-white/[0.07]"
                />
                {trainNo && (
                  <button
                    type="button"
                    aria-label="Clear train"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setTrainNo('');
                      setTrainOpen(true);
                      setTrainActive(0);
                    }}
                    className="absolute right-7 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-white/35 transition hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Toggle train list"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setTrainOpen((open) => !open)}
                  className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-white/40 transition hover:bg-white/10 hover:text-white"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${trainOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>
              {trainOpen && (
                <div
                  id="train-options"
                  role="listbox"
                  aria-label="Train options"
                  className="glass animate-pop-in absolute left-0 top-[calc(100%+5px)] z-50 w-[min(340px,calc(100vw-2.5rem))] overflow-hidden rounded-xl border border-white/10 shadow-2xl"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-2.5 py-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-white/35">
                    <span>Trains</span>
                    <span className="font-mono normal-case tracking-normal text-white/25">
                      {trainQuery
                        ? `${filteredTrainOptions.length} match${filteredTrainOptions.length === 1 ? '' : 'es'}`
                        : 'number or name'}
                    </span>
                  </div>
                  <div className="panel-scroll max-h-64 overflow-y-auto p-1">
                    {!trainQuery ? (
                      <div className="px-2.5 py-3 text-[10.5px] leading-relaxed text-white/35">
                        Type a train number (e.g. 12951) or a name (e.g. Rajdhani, Shatabdi, Duronto) to
                        search.
                      </div>
                    ) : filteredTrainOptions.length === 0 ? (
                      <div className="px-2.5 py-3 text-[10.5px] leading-relaxed text-white/35">
                        No trains match “{trainNo.trim()}”.{' '}
                        {/^\d{4,6}$/.test(trainQuery)
                          ? 'You can still press Load chart for this number.'
                          : 'Try a train number or part of the name.'}
                      </div>
                    ) : (
                      filteredTrainOptions.map((option, idx) => {
                        const active = idx === trainActive;
                        const selected = option.id === trainQuery;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setTrainActive(idx)}
                            onClick={() => chooseTrain(option)}
                            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                              active ? 'bg-fuchsia-400/12' : 'hover:bg-white/[0.05]'
                            }`}
                          >
                            <span
                              className={`w-12 shrink-0 font-mono text-[11px] ${
                                selected ? 'text-fuchsia-200' : 'text-white/75'
                              }`}
                            >
                              {option.id}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[11px] text-white/65">
                              {option.name}
                            </span>
                            {option.source && option.dest && (
                              <span className="hidden shrink-0 font-mono text-[9px] text-white/25 sm:inline">
                                {option.source}→{option.dest}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="flex items-center justify-between gap-2 text-[8.5px] font-semibold uppercase tracking-[0.16em] text-white/40">
                <span>Journey date</span>
                {date && date !== todayIstIso() && (
                  <button
                    type="button"
                    onClick={() => changeJourneyDate(todayIstIso())}
                    className="text-[8px] font-semibold uppercase tracking-wider text-fuchsia-300/70 transition hover:text-fuchsia-200"
                  >
                    Today
                  </button>
                )}
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => changeJourneyDate(shiftIsoDate(date, -1))}
                  aria-label="Previous day"
                  title="Previous day"
                  className="grid h-9 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.05] text-[14px] leading-none text-white/60 transition hover:bg-white/10 hover:text-white active:scale-95"
                >
                  ‹
                </button>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => changeJourneyDate(e.target.value)}
                  aria-label="Journey date"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.05] px-1.5 font-mono text-[11.5px] text-white outline-none transition [color-scheme:dark] focus:border-fuchsia-400/50 focus:bg-white/[0.07]"
                />
                <button
                  type="button"
                  onClick={() => changeJourneyDate(shiftIsoDate(date, 1))}
                  aria-label="Next day"
                  title="Next day"
                  className="grid h-9 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.05] text-[14px] leading-none text-white/60 transition hover:bg-white/10 hover:text-white active:scale-95"
                >
                  ›
                </button>
              </span>
            </label>
            <div ref={boardingBoxRef} className="relative flex min-w-0 flex-col gap-1">
              <span className="text-[8.5px] font-semibold uppercase tracking-[0.16em] text-white/40">
                Boarding station
              </span>
              <div className="relative">
                <input
                  value={boarding}
                  onChange={(e) => {
                    const value = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 24);
                    autoBoardingRef.current = null;
                    setBoarding(value);
                    setBoardingSearch(value);
                    setBoardingOpen(true);
                  }}
                  onFocus={() => {
                    setBoardingOpen(true);
                    setBoardingSearch('');
                  }}
                  onClick={() => {
                    if (!boardingOpen) {
                      setBoardingOpen(true);
                      setBoardingSearch('');
                    }
                  }}
                  onKeyDown={onBoardingKeyDown}
                  role="combobox"
                  aria-expanded={boardingOpen}
                  aria-autocomplete="list"
                  aria-controls="boarding-station-options"
                  placeholder="NDLS or station"
                  aria-label="Boarding station"
                  className="h-9 w-full rounded-lg border border-white/10 bg-white/[0.05] pl-2.5 pr-8 font-mono text-[12.5px] uppercase text-white outline-none transition placeholder:text-white/25 focus:border-fuchsia-400/50 focus:bg-white/[0.07]"
                />
                <button
                  type="button"
                  aria-label="Toggle boarding station list"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setBoardingOpen((open) => {
                      const next = !open;
                      if (next) setBoardingSearch('');
                      return next;
                    });
                  }}
                  className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-white/40 transition hover:bg-white/10 hover:text-white"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${boardingOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>
              {boardingOpen && (
                <div
                  id="boarding-station-options"
                  role="listbox"
                  aria-label="Boarding station options"
                  className="glass animate-pop-in absolute left-0 top-[calc(100%+5px)] z-50 w-[min(320px,calc(100vw-2.5rem))] overflow-hidden rounded-xl border border-white/10 shadow-2xl"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-2.5 py-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-white/35">
                    <span>{routeOptions.length > 0 ? `Stations on ${trainNo.trim()}` : 'Stations'}</span>
                    <span className="font-mono normal-case tracking-normal text-white/25">
                      {routeOptions.length > 0 ? `${routeOptions.length} stops` : 'type to search'}
                    </span>
                  </div>
                  <div className="panel-scroll max-h-64 overflow-y-auto p-1">
                    {dropdownOptions.length === 0 ? (
                      <div className="px-2.5 py-3 text-[10.5px] leading-relaxed text-white/35">
                        {routeOptions.length > 0
                          ? `No station on this route matches “${boardingSearch.trim()}”.`
                          : boardingSearch.trim()
                            ? `No station matches “${boardingSearch.trim()}”.`
                            : 'Enter a train number to see its route stations, or type a station code/name.'}
                      </div>
                    ) : (
                      dropdownOptions.map((option, idx) => {
                        const active = idx === boardingActive;
                        const selected = option.code.toUpperCase() === boarding.trim().toUpperCase();
                        return (
                          <button
                            key={`${option.code}-${idx}`}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setBoardingActive(idx)}
                            onClick={() => chooseBoarding(option)}
                            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                              active ? 'bg-fuchsia-400/12' : 'hover:bg-white/[0.05]'
                            }`}
                          >
                            <span
                              className={`w-11 shrink-0 font-mono text-[11px] ${
                                selected ? 'text-fuchsia-200' : 'text-white/75'
                              }`}
                            >
                              {option.code}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[11px] text-white/65">
                              {option.name}
                            </span>
                            {option.isOrigin && (
                              <span className="shrink-0 rounded border border-emerald-400/25 bg-emerald-400/10 px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-emerald-200/80">
                                Origin
                              </span>
                            )}
                            {option.isDestination && (
                              <span className="shrink-0 rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[8px] font-semibold uppercase tracking-wider text-white/40">
                                Dest
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="col-span-2 flex h-9 items-center justify-center gap-1.5 self-end rounded-lg bg-fuchsia-500 px-3.5 text-[11.5px] font-semibold text-white shadow-[0_6px_20px_-6px_rgba(232,121,249,0.7)] transition hover:bg-fuchsia-400 disabled:opacity-50 sm:col-span-1"
            >
              {loading ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              {loading ? 'Loading…' : 'Load chart'}
            </button>
          </form>

          <p className="mt-2 text-[9.5px] leading-snug text-white/30">
            {selectedTrainOption && (
              <span className="font-medium text-white/55">
                {selectedTrainOption.id} · {selectedTrainOption.name}
                {selectedTrainOption.source && selectedTrainOption.dest
                  ? ` · ${selectedTrainOption.source} → ${selectedTrainOption.dest}`
                  : ''}
                .{' '}
              </span>
            )}
            IRCTC publishes reservation charts a few hours before departure (final chart ~30 min before).
            Picking a train prefills its origin station — choose any stop from the boarding-station list.
          </p>
        </div>

        <div className="panel-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3.5 lg:px-5">
          {loading && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-8 text-center">
              <RefreshCw className="mx-auto h-5 w-5 animate-spin text-fuchsia-300" />
              <div className="mt-3 text-[12.5px] font-medium text-white/75">
                Fetching IRCTC reservation chart…
              </div>
              <div className="mt-1 text-[10.5px] leading-relaxed text-white/35">
                Loading coach composition and vacant berth segments. The selected coach’s berth layout loads
                when you open it. This can take up to a few seconds.
              </div>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-rose-400/25 bg-rose-400/[0.08] p-3 text-[11.5px] leading-relaxed text-rose-100/85">
              <div className="flex gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-rose-300/80" />
                <div className="min-w-0">
                  <div className="font-semibold">
                    {errorCode === 'not-prepared'
                      ? 'Chart not prepared yet'
                      : errorCode === 'blocked'
                        ? 'IRCTC blocked this request'
                        : 'Could not load chart'}
                  </div>
                  <div className="mt-1 text-rose-100/70">{error}</div>
                  {errorCode === 'not-prepared' && (
                    <div className="mt-1.5 text-[10.5px] text-rose-100/55">
                      Charts usually appear ~4–5 hours before the train leaves its source (final chart ~30
                      minutes before). Try a train departing soon, or adjust the date/boarding station.
                    </div>
                  )}
                  {errorCode === 'blocked' && (
                    <div className="mt-1.5 text-[10.5px] text-rose-100/55">
                      IRCTC rejects many cloud/datacenter IPs and holds plain HTTP clients. Run the backend
                      locally on a residential connection with dependencies installed (the Node
                      browser-fingerprint transport); cookies are fetched and refreshed automatically from the
                      public charts page. If it still fails, retry after a short pause.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {!loading && !error && !data && (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-8 text-center">
              <TrainFront className="mx-auto h-5 w-5 text-white/30" />
              <div className="mt-2 text-[12.5px] font-medium text-white/70">
                Enter a train, journey date and boarding station
              </div>
              <div className="mx-auto mt-1 max-w-sm text-[10.5px] leading-relaxed text-white/35">
                Load the IRCTC reservation chart to see coach-wise vacancy counts, segment-wise vacant berths
                (free from → to) and a berth-level map showing where passengers board and de-board.
              </div>
            </div>
          )}

          {!loading && !error && data && (
            <div className="space-y-4">
              {/* Train / chart header */}
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-mono text-[12px] font-semibold text-fuchsia-200/90">
                    {data.trainNo}
                  </span>
                  <span className="font-display text-[16px] font-semibold text-white">
                    {data.trainName || 'Train'}
                  </span>
                  <span
                    className={`ml-auto rounded-md border px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.12em] ${
                      chartPrepared
                        ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                        : 'border-amber-300/25 bg-amber-300/10 text-amber-200'
                    }`}
                  >
                    {chartPrepared ? 'Chart prepared' : 'Chart not prepared'}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-white/45">
                  <span className="font-mono text-white/65">{data.from}</span>
                  <ArrowRight className="h-3 w-3 opacity-40" />
                  <span className="font-mono text-white/65">{data.to || data.destinationStation}</span>
                  <span className="text-white/20">·</span>
                  <span>Journey {data.journeyDate}</span>
                  <span className="text-white/20">·</span>
                  <span>
                    Charting station <span className="font-mono text-white/60">{data.remote}</span>
                  </span>
                  {data.boardingStation && (
                    <>
                      <span className="text-white/20">·</span>
                      <span>
                        Boarding <span className="font-mono text-white/60">{data.boardingStation}</span>
                      </span>
                    </>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[9.5px] text-white/35">
                  <span>Chart 1: {data.chartOneDate || 'not prepared'}</span>
                  <span>Chart 2: {data.chartTwoDate || 'not prepared'}</span>
                  {data.nextRemote && <span>Next remote: {data.nextRemote}</span>}
                </div>
                {!chartPrepared && (
                  <div className="mt-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-2.5 py-2 text-[10.5px] leading-snug text-amber-100/75">
                    IRCTC has not published a chart for this train/date yet (charts usually appear ~4–5 hours
                    before source departure). Data below, if any, may be incomplete.
                  </div>
                )}
                {data.warnings && data.warnings.length > 0 && (
                  <div className="mt-2 rounded-lg border border-rose-400/25 bg-rose-400/[0.07] px-2.5 py-2 text-[10.5px] leading-snug text-rose-100/80">
                    <div className="font-semibold text-rose-100/90">
                      Some chart data could not be loaded
                    </div>
                    <div className="mt-0.5 text-rose-100/60">
                      Counts and vacancy lists below may be incomplete because IRCTC failed or blocked part
                      of this request.
                    </div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-rose-100/70">
                      {data.warnings.map((w, i) => (
                        <li key={`${w.scope}-${w.classCode ?? ''}-${w.coach ?? ''}-${i}`}>
                          {w.scope === 'vacant-berths'
                            ? `Vacant berths${w.classCode ? ` (${w.classCode})` : ''}`
                            : w.scope === 'layout'
                              ? `Berth layout${w.coach ? ` (${w.coach})` : ''}`
                              : w.scope}
                          : {w.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {coaches.length > 0 && (
                <>
                  {/* Class filter + summary */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setClassFilter('ALL')}
                      className={`rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition ${
                        classFilter === 'ALL'
                          ? 'border-fuchsia-400/45 bg-fuchsia-400/15 text-fuchsia-100'
                          : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                      }`}
                    >
                      All classes
                    </button>
                    {classes.map((cls) => (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => setClassFilter(cls)}
                        className={`rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition ${
                          classFilter === cls
                            ? 'border-fuchsia-400/45 bg-fuchsia-400/15 text-fuchsia-100'
                            : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white'
                        }`}
                      >
                        {cls}
                        <span className="ml-1 text-white/35">{classLabel(cls)}</span>
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                      <div className="text-[8.5px] font-semibold uppercase tracking-[0.14em] text-white/35">
                        Coaches
                      </div>
                      <div className="mt-1 font-mono text-[15px] font-semibold text-white">
                        {filteredCoaches.length}
                      </div>
                    </div>
                    <div className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] px-3 py-2">
                      <div className="text-[8.5px] font-semibold uppercase tracking-[0.14em] text-emerald-200/45">
                        Whole-journey vacant
                      </div>
                      <div className="mt-1 font-mono text-[15px] font-semibold text-emerald-200">
                        {totalWholeJourneyVacant}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2">
                      <div className="text-[8.5px] font-semibold uppercase tracking-[0.14em] text-white/35">
                        Vacant segments
                      </div>
                      <div className="mt-1 font-mono text-[15px] font-semibold text-white">
                        {filteredVacant.length}
                      </div>
                    </div>
                  </div>

                  <p className="text-[9.5px] leading-snug text-white/30">
                    “Whole-journey vacant” is the coach composition count for berths free start-to-end;
                    “vacant segments” counts berths free only for part of the journey (current-booking / TTE
                    allotment). Prepared charts are not live seat availability.
                  </p>

                  {/* Coach grid */}
                  <div>
                    <div className="mb-1.5 flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35">
                      <TrainFront className="h-3 w-3 text-fuchsia-300/70" />
                      Coaches (click to view berth layout)
                      {coachOrder && (
                        <span className="ml-auto font-mono text-[8px] font-normal normal-case tracking-normal text-white/25">
                          ordered by NTES coach order
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {filteredCoaches.map((c) => {
                        const segCount = vacantByCoach.get(c.coachName) ?? 0;
                        const active = selectedCoach === c.coachName;
                        const hasLayout = layouts.some((l) => l.coachName === c.coachName);
                        return (
                          <button
                            key={`${c.coachName}-${c.positionFromEngine ?? ''}`}
                            type="button"
                            onClick={() => {
                              setSelectedCoach(c.coachName);
                              setSelectedBerthNo(null);
                            }}
                            className={`rounded-xl border px-2.5 py-2 text-left transition ${
                              active
                                ? 'border-fuchsia-400/40 bg-fuchsia-400/[0.09]'
                                : 'border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[12px] font-semibold text-white/90">
                                {c.coachName}
                              </span>
                              <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px font-mono text-[8.5px] text-white/55">
                                {c.classCode || '—'}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[9.5px] text-white/40">
                              {c.positionFromEngine != null && (
                                <span>#{c.positionFromEngine} from engine</span>
                              )}
                              <span className="ml-auto font-mono text-emerald-200/80">
                                {c.vacantBerths ?? 0} vacant
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[9px] text-white/30">
                              {segCount > 0 && (
                                <span className="text-amber-200/70">{segCount} vacant segment{segCount === 1 ? '' : 's'}</span>
                              )}
                              {!hasLayout && <span>no berth layout</span>}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Coach layout */}
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-[11.5px] font-semibold text-white/85">
                        {selectedCoach ? `Coach ${selectedCoach}` : 'Berth layout'}
                        {selectedLayout && (
                          <span className="ml-1.5 font-mono text-[10px] font-normal text-white/40">
                            {selectedLayout.classCode} · {classLabel(selectedLayout.classCode)}
                          </span>
                        )}
                      </div>
                      {selectedLayout && (
                        <div className="ml-auto flex flex-wrap items-center gap-1.5 text-[8.5px] font-semibold uppercase tracking-wider">
                          <span className="rounded border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 text-emerald-200/85">
                            {statusCounts.vacant} vacant
                          </span>
                          <span className="rounded border border-amber-300/25 bg-amber-300/10 px-1.5 py-0.5 text-amber-100/80">
                            {statusCounts.partial} partial
                          </span>
                          <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-white/45">
                            {statusCounts.occupied} occupied
                          </span>
                          {statusCounts.disabled > 0 && (
                            <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-white/35">
                              {statusCounts.disabled} disabled
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {selectedLayout && coachDiagram ? (
                      <>
                        <div className="mt-3 rounded-2xl border border-white/[0.08] bg-[#060a12]/70 p-2 sm:p-2.5">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-1 px-1 text-[8.5px] font-semibold uppercase tracking-[0.16em] text-white/30">
                            <span className="flex items-center gap-1.5">
                              <TrainFront className="h-3 w-3 text-fuchsia-300/60" />
                              Coach {selectedLayout.coachName} ·{' '}
                              {coachDiagram.mode === 'chair' ? 'seat rows' : 'bay / coupe plan'}
                            </span>
                            <span className="font-mono normal-case tracking-normal text-white/25">
                              {coachDiagram.mode === 'chair'
                                ? `${coachDiagram.groups.length} rows`
                                : `${coachDiagram.groups.length} bays`}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {coachDiagram.groups.map((group) => (
                              <div
                                key={group.key}
                                className="flex items-stretch gap-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-1.5"
                              >
                                <div className="flex w-8 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-white/[0.05] bg-white/[0.025]">
                                  <span className="text-[6.5px] font-semibold uppercase tracking-wider text-white/25">
                                    {coachDiagram.groupWord}
                                  </span>
                                  <span className="font-mono text-[10px] font-semibold text-white/60">
                                    {group.label}
                                  </span>
                                </div>
                                {coachDiagram.mode === 'sleeper' ? (
                                  <>
                                    <div className="flex min-w-0 flex-1 justify-center rounded-lg border border-white/[0.06] bg-black/25 p-1">
                                      {group.mainColumns.length === 0 ? (
                                        <span className="m-auto text-[9px] text-white/20">
                                          No main berths
                                        </span>
                                      ) : (
                                        <div
                                          className={`grid w-full gap-1 ${
                                            group.mainColumns.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
                                          }`}
                                        >
                                          {group.mainColumns.map((column, columnIdx) => (
                                            <div
                                              key={columnIdx}
                                              className="flex min-w-0 flex-col gap-1"
                                            >
                                              {column.map((berth) => renderBerthTile(berth))}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    {group.sideColumn.length > 0 && (
                                      <>
                                        <div
                                          className="flex w-5 shrink-0 flex-col items-center justify-center rounded-md border border-dashed border-white/[0.08]"
                                          style={{
                                            backgroundImage:
                                              'repeating-linear-gradient(180deg, rgba(255,255,255,0.07) 0 4px, transparent 4px 8px)',
                                          }}
                                        >
                                          <span className="[writing-mode:vertical-rl] text-[6.5px] font-semibold uppercase tracking-[0.16em] text-white/25">
                                            Aisle
                                          </span>
                                        </div>
                                        <div className="flex w-11 shrink-0 flex-col justify-between gap-1 rounded-lg border border-white/[0.06] bg-black/25 p-1 sm:w-12">
                                          {group.sideColumn.map((berth) => renderBerthTile(berth))}
                                        </div>
                                      </>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <div
                                      className={`grid min-w-0 flex-1 gap-1 ${
                                        group.leftSeats.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'
                                      }`}
                                    >
                                      {group.leftSeats.map((berth) => renderBerthTile(berth))}
                                    </div>
                                    <div
                                      className="flex w-5 shrink-0 flex-col items-center justify-center rounded-md border border-dashed border-white/[0.08]"
                                      style={{
                                        backgroundImage:
                                          'repeating-linear-gradient(180deg, rgba(255,255,255,0.07) 0 4px, transparent 4px 8px)',
                                      }}
                                    >
                                      <span className="[writing-mode:vertical-rl] text-[6.5px] font-semibold uppercase tracking-[0.16em] text-white/25">
                                        Aisle
                                      </span>
                                    </div>
                                    <div
                                      className={`grid min-w-0 flex-1 gap-1 ${
                                        group.rightSeats.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'
                                      }`}
                                    >
                                      {group.rightSeats.map((berth) => renderBerthTile(berth))}
                                    </div>
                                  </>
                                )}
                              </div>
                            ))}
                          </div>
                          <div className="mt-2 px-1 text-[9px] leading-snug text-white/30">
                            {coachDiagram.mode === 'chair'
                              ? 'Chair-car seat rows with the aisle in the middle; outer seats are window seats.'
                              : 'Coach floor plan: main compartment on the left, aisle in the middle, side berths on the right. Upper berths sit at the top of each stack, lower berths at the bottom.'}
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-white/35">
                          <span className="flex items-center gap-1">
                            <span className="h-2 w-2 rounded-sm border border-emerald-400/40 bg-emerald-400/20" />
                            Vacant
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="h-2 w-2 rounded-sm border border-amber-300/40 bg-amber-300/20" />
                            Partial (vacant on some segments)
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="h-2 w-2 rounded-sm border border-white/15 bg-white/10" />
                            Occupied
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="h-2 w-2 rounded-sm border border-white/10 bg-white/[0.03]" />
                            Disabled / damaged
                          </span>
                        </div>

                        {activeBerth && (
                          <div
                            ref={berthDetailRef}
                            className="mt-3 scroll-mt-4 rounded-xl border border-white/[0.08] bg-[#0b101d]/70 p-2.5"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[12px] font-semibold text-white/90">
                                Berth {activeBerth.berthNo}
                              </span>
                              <span className="text-[10.5px] text-white/45">
                                {berthType(activeBerth.berthCode) || activeBerth.berthCode}
                              </span>
                              {activeBerth.cabinCoupeNo && (
                                <span className="text-[9.5px] text-white/30">
                                  Cabin/Coupe {activeBerth.cabinCoupeNo}
                                </span>
                              )}
                              <span
                                className={`ml-auto rounded border px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider ${statusPill(activeBerth.status).cls}`}
                              >
                                {statusPill(activeBerth.status).label}
                              </span>
                            </div>
                            {!activeBerth.enable || activeBerth.damaged ? (
                              <p className="mt-2 text-[10.5px] text-white/40">
                                This berth is disabled or marked damaged in the chart.
                              </p>
                            ) : activeJourney.length === 0 ? (
                              <p className="mt-2 text-[10.5px] text-white/40">
                                No berth segment details are available for this coach.
                              </p>
                            ) : activeBerth.segments.length === 0 ? (
                              <p className="mt-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-2 py-1.5 text-[10.5px] text-emerald-100/80">
                                Vacant for the full journey ({data.from} → {data.to || data.destinationStation}).
                              </p>
                            ) : (
                              <>
                                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9.5px] text-white/40">
                                  <span>
                                    Journey {data.from} → {data.to || data.destinationStation}
                                  </span>
                                  <span>
                                    {journeySummary.booked} booked segment
                                    {journeySummary.booked === 1 ? '' : 's'}
                                  </span>
                                  {journeySummary.vacant > 0 && (
                                    <span>
                                      {journeySummary.vacant} vacant gap
                                      {journeySummary.vacant === 1 ? '' : 's'}
                                    </span>
                                  )}
                                  {journeySummary.blocked > 0 && (
                                    <span>{journeySummary.blocked} blocked</span>
                                  )}
                                </div>
                                <ol className="mt-2 space-y-1">
                                  {activeJourney.map((step, i) => journeyStepLine(step, i))}
                                </ol>
                                <p className="mt-1.5 text-[9px] leading-snug text-white/30">
                                  Segments are shown in journey order. A berth can be booked again after a
                                  passenger de-boards; vacant gaps are free for that portion of the route.
                                  No passenger names are included.
                                </p>
                              </>
                            )}
                          </div>
                        )}
                      </>
                    ) : layoutLoading === selectedCoach ? (
                      <div className="mt-2 flex items-center gap-2 text-[10.5px] text-white/45">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-fuchsia-300/70" />
                        Loading berth layout for coach {selectedCoach}…
                      </div>
                    ) : layoutError ? (
                      <div className="mt-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.05] px-2.5 py-2 text-[10.5px] leading-relaxed text-amber-100/70">
                        {layoutError}
                      </div>
                    ) : (
                      <div className="mt-2 text-[10.5px] leading-relaxed text-white/35">
                        {selectedCoach
                          ? `No berth-level layout is available for coach ${selectedCoach} yet (IRCTC returns layouts only after chart preparation, and some coach types don't have berth layouts).`
                          : 'Select a coach to see its berth layout.'}
                      </div>
                    )}

                  </div>
                </>
              )}

              {coaches.length === 0 && (
                <div className="rounded-xl border border-amber-300/20 bg-amber-300/[0.05] p-3 text-[11px] leading-relaxed text-amber-100/70">
                  IRCTC returned no coach composition for this train/date/boarding station. This usually
                  means the chart has not been prepared yet, or the boarding station/date does not match the
                  train's route.
                </div>
              )}
            </div>
          )}

          <div className="mt-4 flex gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-2.5 text-[9.5px] leading-relaxed text-white/35">
            <Info className="mt-px h-3.5 w-3.5 shrink-0 text-fuchsia-300/60" />
            <span>
              Source: IRCTC Online Charts (public reservation chart, no auth). Prepared charts are not live
              booking availability and only show station codes, berth segments and quota codes — no passenger
              names or personal data. Charts are generally prepared a few hours before departure; final chart
              ~30 minutes before. Verify and book only through official IRCTC / Indian Railways channels.{' '}
              <a
                href="https://www.irctc.co.in/online-charts/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-fuchsia-200/80 underline decoration-fuchsia-300/30 underline-offset-2 transition hover:text-fuchsia-100"
              >
                Open official IRCTC online-charts page ↗
              </a>
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
