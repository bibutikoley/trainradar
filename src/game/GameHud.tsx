import { useMemo } from 'react';
import {
  ArrowLeft,
  Compass,
  Crosshair,
  Flame,
  Fuel,
  Globe2,
  MapPin,
  Megaphone,
  Minus,
  OctagonAlert,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Sun,
  Moon,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { GameSimulation } from './engine';
import { LOCOMOTIVES, MAX_UPGRADE_LEVEL, UPGRADE_SPECS, effectiveStats, getUpgradeCost } from './locomotives';
import type { BasemapKey } from '../lib/types';
import type { ActiveContract, CameraViewMode, GameHudSnapshot, UpgradeKey } from './types';

export type GamePanel = null | 'contracts' | 'depot' | 'atlas';

interface GameHudProps {
  sim: GameSimulation;
  hud: GameHudSnapshot;
  basemap: BasemapKey;
  viewMode: CameraViewMode;
  follow: boolean;
  openPanel: GamePanel;
  showIntro: boolean;
  onDismissIntro: () => void;
  onExitGame: () => void;
  onSetViewMode: (mode: CameraViewMode) => void;
  onToggleBasemap: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onViewWorld: () => void;
  onFocusPlayer: () => void;
  onSetPanel: (panel: GamePanel) => void;
  onNotch: (notch: number) => void;
  onEmergencyBrake: () => void;
  onHonk: () => void;
  onSelectBranch: (idx: number) => void;
  onTimeScale: (scale: 1 | 2 | 4) => void;
  onAcceptContract: (id: string) => void;
  onCancelContract: () => void;
  onRefreshContracts: () => void;
  onRefuel: () => void;
  onRepair: () => void;
  onEmergencyTow: () => void;
  onBuyOrEquipLoco: (id: string) => void;
  onBuyUpgrade: (key: UpgradeKey) => void;
  onFastTravel: (stationIdx: number) => void;
  onToggleSound: () => void;
  onResetProgress: () => void;
}

function fmtMoney(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function fmtTimer(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function kindBadge(kind: ActiveContract['kind']) {
  switch (kind) {
    case 'medical':
      return { label: 'URGENT', cls: 'bg-rose-500/20 text-rose-300 border-rose-400/35' };
    case 'freight':
      return { label: 'FREIGHT', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/35' };
    case 'mail':
      return { label: 'MAIL', cls: 'bg-sky-500/20 text-sky-200 border-sky-400/35' };
    default:
      return { label: 'PASSENGER', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35' };
  }
}

export function GameHud({
  sim,
  hud,
  basemap,
  viewMode,
  follow,
  openPanel,
  showIntro,
  onDismissIntro,
  onExitGame,
  onSetViewMode,
  onToggleBasemap,
  onZoomIn,
  onZoomOut,
  onViewWorld,
  onFocusPlayer,
  onSetPanel,
  onNotch,
  onEmergencyBrake,
  onHonk,
  onSelectBranch,
  onTimeScale,
  onAcceptContract,
  onCancelContract,
  onRefreshContracts,
  onRefuel,
  onRepair,
  onEmergencyTow,
  onBuyOrEquipLoco,
  onBuyUpgrade,
  onFastTravel,
  onToggleSound,
  onResetProgress,
}: GameHudProps) {
  const fuelPct = Math.round((hud.fuel / Math.max(1, hud.fuelCapacity)) * 100);
  const hullPct = Math.round((hud.hull / Math.max(1, hud.maxHull)) * 100);
  const speedAbs = Math.round(Math.abs(hud.speedKmh));
  const speedPct = Math.min(100, (speedAbs / Math.max(1, hud.locoMaxSpeedKmh)) * 100);
  const outOfFuel = hud.fuel < 1 && speedAbs < 5;
  const visibleBranches = hud.branches.slice(0, 6);
  const inCockpit = viewMode === 'cockpit' || viewMode === 'fpv';

  const refuelNeeded = Math.max(0, hud.fuelCapacity - hud.fuel);
  const repairNeeded = Math.max(0, hud.maxHull - hud.hull);

  const discoveredHubs = useMemo(() => {
    return sim.graph.hubs
      .filter((idx) => sim.discoveredStations.has(idx))
      .slice(0, 18)
      .map((idx) => ({ idx, st: sim.graph.stations[idx] }));
  }, [sim, hud.discoveredStationsCount]);

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex flex-col justify-between p-2.5 sm:p-3.5">
      {/* ---------------- TOP BAR ---------------- */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onExitGame}
          className="glass pointer-events-auto flex h-11 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold text-white/90 transition hover:border-white/30 hover:text-white"
          title="Return to Live TrainRadar"
        >
          <ArrowLeft className="h-4 w-4 text-fuchsia-300" />
          <span className="hidden sm:inline">Radar</span>
        </button>

        {/* Brand + Level */}
        <div className="glass pointer-events-auto flex h-11 items-center gap-3 rounded-2xl px-3">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full shadow-sm"
              style={{ backgroundColor: hud.loco.color, boxShadow: `0 0 10px ${hud.loco.color}` }}
            />
            <span className="font-display text-sm font-bold tracking-tight text-white">RailRunner</span>
          </div>
          <div className="h-5 w-px bg-white/10" />
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
              LV {hud.level}
            </span>
            <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-white/10 sm:block">
              <div
                className="h-full rounded-full bg-amber-300 transition-all duration-300"
                style={{ width: `${Math.round(hud.levelProgress * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Camera / View Mode Switcher (V to cycle) */}
        <div
          className="glass pointer-events-auto flex h-11 items-center gap-0.5 rounded-2xl p-1"
          title="Camera view (V to cycle)"
        >
          {(
            [
              { id: 'map', label: '2D' },
              { id: 'chase', label: '3D' },
              { id: 'cockpit', label: 'CAB' },
              { id: 'fpv', label: 'FPV' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onSetViewMode(m.id)}
              className={`rounded-xl px-2.5 py-1.5 font-mono text-[10.5px] font-bold transition ${
                viewMode === m.id
                  ? 'bg-emerald-400/25 text-emerald-200 ring-1 ring-emerald-400/50'
                  : 'text-white/55 hover:bg-white/10 hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Money + Discovery */}
        <div className="glass pointer-events-auto ml-auto flex h-11 items-center gap-2.5 rounded-2xl px-3">
          {inCockpit && (
            <>
              <button
                type="button"
                onClick={() => onSetPanel(openPanel === 'contracts' ? null : 'contracts')}
                className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-200 transition hover:bg-emerald-500/25"
                title="Dispatch Jobs (C)"
              >
                Jobs
              </button>
              <button
                type="button"
                onClick={() => onSetPanel(openPanel === 'depot' ? null : 'depot')}
                className="rounded-lg bg-fuchsia-500/15 px-2 py-1 text-[10px] font-bold text-fuchsia-200 transition hover:bg-fuchsia-500/25"
                title="Loco Shed & Upgrades (U)"
              >
                Depot
              </button>
              <div className="h-5 w-px bg-white/10" />
            </>
          )}
          <div className="font-mono text-sm font-bold text-emerald-300">{fmtMoney(hud.money)}</div>
          <div className="h-5 w-px bg-white/10" />
          <button
            type="button"
            onClick={() => onSetPanel(openPanel === 'atlas' ? null : 'atlas')}
            className="flex items-center gap-1.5 text-xs font-medium text-sky-200 transition hover:text-white"
            title="Discovered stations & states (L)"
          >
            <Compass className="h-3.5 w-3.5" />
            <span className="font-mono">{hud.discoveredStatesCount}/{hud.totalStatesCount}</span>
            <span className="hidden text-white/45 md:inline">states</span>
            <span className="hidden font-mono text-white/60 xl:inline">
              · {hud.discoveredStationsCount.toLocaleString('en-IN')} stn
            </span>
          </button>
          <div className="hidden h-5 w-px bg-white/10 sm:block" />
          <button
            type="button"
            onClick={onViewWorld}
            className="hidden items-center gap-1 text-xs font-medium text-white/75 transition hover:text-white sm:flex"
            title="Zoom out to India Fog-of-War map"
          >
            <Globe2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleSound}
            className="text-white/70 transition hover:text-white"
            title={hud.soundEnabled ? 'Mute sound' : 'Unmute sound'}
          >
            {hud.soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-rose-300" />}
          </button>
          <button
            type="button"
            onClick={onToggleBasemap}
            className="text-white/70 transition hover:text-white"
            title={basemap === 'dark' ? 'Switch to Day map' : 'Switch to Night map'}
          >
            {basemap === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* ---------------- MIDDLE CONTEXT LAYER ---------------- */}
      <div className={`relative my-2 flex flex-1 flex-col justify-between ${inCockpit ? 'pb-[132px] sm:pb-[148px]' : ''}`}>
        {/* Top middle: Signal & Junction Switcher (shown in 2D & 3D chase; cockpit has its own LED visor) */}
        <div className={`flex flex-col items-center gap-2 ${inCockpit ? 'opacity-0 pointer-events-none' : ''}`}>
          <div className="glass pointer-events-auto flex flex-wrap items-center justify-center gap-3 rounded-2xl px-3.5 py-2">
            {/* Kavach Signal Aspect */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-full border border-white/10 bg-black/50 px-2 py-1">
                <span
                  className={`h-2.5 w-2.5 rounded-full transition ${
                    hud.signal === 'red' ? 'bg-red-500 shadow-[0_0_10px_#ef4444]' : 'bg-red-950'
                  }`}
                />
                <span
                  className={`h-2.5 w-2.5 rounded-full transition ${
                    hud.signal === 'yellow' ? 'bg-amber-400 shadow-[0_0_10px_#fbbf24]' : 'bg-amber-950'
                  }`}
                />
                <span
                  className={`h-2.5 w-2.5 rounded-full transition ${
                    hud.signal === 'green' ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]' : 'bg-emerald-950'
                  }`}
                />
              </div>
              <div className="leading-tight">
                <div
                  className={`text-[10px] font-bold uppercase tracking-wider ${
                    hud.signal === 'red'
                      ? 'text-red-300'
                      : hud.signal === 'yellow'
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                  }`}
                >
                  {hud.signal === 'red' ? 'HOLD · RED' : hud.signal === 'yellow' ? 'CAUTION' : 'CLEAR'}
                </div>
                <div className="max-w-[190px] truncate text-[10px] text-white/60">{hud.signalReason}</div>
              </div>
            </div>

            <div className="hidden h-6 w-px bg-white/10 sm:block" />

            {/* Next Station Readout */}
            <div className="flex items-center gap-2 text-xs">
              <MapPin className="h-3.5 w-3.5 text-sky-300" />
              {hud.atStation ? (
                <div>
                  <span className="font-semibold text-white">{hud.currentStationName}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-sky-300">{hud.currentStationCode}</span>
                  {(hud.currentStationState || hud.currentStationZone) && (
                    <span className="ml-1.5 hidden text-[10px] text-white/45 sm:inline">
                      · {hud.currentStationState || hud.currentStationZone}
                    </span>
                  )}
                </div>
              ) : (
                <div>
                  <span className="text-white/55">Next </span>
                  <span className="font-semibold text-white">{hud.nextStationName}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-amber-300">
                    {hud.distToNextKm.toFixed(1)} km
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Clickable Junction Track Switcher */}
          {visibleBranches.length > 1 && (
            <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto px-2 pb-1">
              {visibleBranches.map((b, i) => {
                const st = sim.graph.stations[b.edge.to];
                const selected = i === hud.selectedBranchIndex;
                return (
                  <button
                    key={b.edge.id}
                    type="button"
                    onClick={() => onSelectBranch(i)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium backdrop-blur-md transition ${
                      selected
                        ? 'border-amber-300/80 bg-amber-400/20 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.22)]'
                        : b.onGpsPath
                          ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-100'
                          : 'border-white/15 bg-[#090d1a]/80 text-white/75 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    <kbd className="rounded bg-black/40 px-1 font-mono text-[9px] text-white/60">{i + 1}</kbd>
                    <span className="font-semibold">{b.label}</span>
                    <span className="font-mono text-[10px] opacity-80">{st ? st[0] : ''}</span>
                    <span className="text-[10px] opacity-55">{Math.round(b.edge.distKm)}km</span>
                    {b.onGpsPath && (
                      <span className="rounded bg-emerald-400/25 px-1 text-[8px] font-bold tracking-wider text-emerald-200">
                        GPS
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Left & Right floating widgets */}
        <div className="pointer-events-none flex items-end justify-between gap-2">
          {/* Active Contract card */}
          <div className="flex flex-col gap-2">
            {hud.activeContract ? (
              <div className="glass pointer-events-auto w-[250px] rounded-2xl p-3 sm:w-[272px]">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span
                      className={`inline-block rounded border px-1.5 py-0.5 text-[8.5px] font-bold tracking-wider ${
                        kindBadge(hud.activeContract.kind).cls
                      }`}
                    >
                      {kindBadge(hud.activeContract.kind).label}
                    </span>
                    <div className="mt-1 text-xs font-semibold text-white">{hud.activeContract.title}</div>
                  </div>
                  <button
                    type="button"
                    onClick={onCancelContract}
                    className="rounded-lg p-1 text-white/40 transition hover:bg-white/10 hover:text-white"
                    title="Cancel contract"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-2 flex items-baseline justify-between font-mono text-xs">
                  <span className="text-emerald-300">
                    → {hud.activeContract.toName}{' '}
                    <span className="text-white/50">({hud.activeContract.toCode})</span>
                  </span>
                  <span className={hud.activeContract.remainingSec < 25 ? 'font-bold text-rose-300' : 'text-amber-200'}>
                    {fmtTimer(hud.activeContract.remainingSec)}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                    style={{
                      width: `${Math.max(
                        4,
                        Math.min(100, (1 - hud.remainingContractKm / Math.max(1, hud.activeContract.distanceKm)) * 100),
                      )}%`,
                    }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-white/60">
                  <span className="font-mono">{hud.remainingContractKm} km left</span>
                  <span className="font-mono font-semibold text-emerald-300">
                    {fmtMoney(hud.activeContract.baseReward)}
                  </span>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onSetPanel('contracts')}
                className="glass pointer-events-auto flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-left text-xs font-medium text-white/85 transition hover:border-emerald-400/50 hover:text-white"
              >
                <Package className="h-4 w-4 text-emerald-300" />
                <div>
                  <div className="font-semibold text-white">No active job</div>
                  <div className="text-[10px] text-emerald-300/90">Pick a contract (C)</div>
                </div>
              </button>
            )}

            {outOfFuel && (
              <button
                type="button"
                onClick={onEmergencyTow}
                className="pointer-events-auto flex items-center gap-2 rounded-xl border border-rose-400/60 bg-rose-500/25 px-3 py-2 text-xs font-semibold text-rose-100 backdrop-blur-md transition hover:bg-rose-500/35"
              >
                <Flame className="h-4 w-4" />
                Out of Fuel · Emergency Tow (₹1,500)
              </button>
            )}
          </div>

          {/* Right: Toasts + Map Zoom stack */}
          <div className="flex flex-col items-end gap-2">
            <div className="flex flex-col items-end gap-1.5">
              {hud.toasts.map((t) => (
                <div
                  key={t.id}
                  className={`pointer-events-auto flex max-w-[260px] flex-col rounded-xl border px-3 py-2 backdrop-blur-md transition ${
                    t.kind === 'warning'
                      ? 'border-rose-400/50 bg-rose-950/85 text-rose-100'
                      : t.kind === 'state' || t.kind === 'zone'
                        ? 'border-amber-300/60 bg-[#1a1406]/90 text-amber-100'
                        : t.kind === 'contract' || t.kind === 'upgrade'
                          ? 'border-emerald-400/50 bg-[#051a14]/90 text-emerald-100'
                          : 'border-white/15 bg-[#090d1a]/88 text-slate-100'
                  }`}
                >
                  <div className="text-xs font-bold leading-snug">{t.title}</div>
                  {t.subtitle && <div className="text-[10px] opacity-75">{t.subtitle}</div>}
                  {t.rewardText && <div className="mt-0.5 font-mono text-[10px] font-bold text-emerald-300">{t.rewardText}</div>}
                </div>
              ))}
            </div>

            {viewMode !== 'fpv' && (
              <div className="glass pointer-events-auto flex flex-col gap-0.5 rounded-2xl p-1">
                <button
                  type="button"
                  onClick={onFocusPlayer}
                  className={`rounded-xl p-2 transition ${
                    follow ? 'bg-sky-400/20 text-sky-200' : 'text-white/70 hover:bg-white/10 hover:text-white'
                  }`}
                  title="Follow locomotive (F)"
                >
                  <Crosshair className="h-4 w-4" />
                </button>
                <button type="button" onClick={onZoomIn} className="rounded-xl p-2 text-white/70 hover:bg-white/10 hover:text-white" title="Zoom in">
                  <Plus className="h-4 w-4" />
                </button>
                <button type="button" onClick={onZoomOut} className="rounded-xl p-2 text-white/70 hover:bg-white/10 hover:text-white" title="Zoom out">
                  <Minus className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ---------------- BOTTOM DRIVER CAB CONSOLE (2D & 3D Chase only) ---------------- */}
      {!inCockpit && (
      <div className="glass pointer-events-auto mx-auto flex w-full max-w-[980px] flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3 py-2.5 sm:px-4">
        {/* Speedometer & Vitals */}
        <div className="flex items-center gap-3">
          <div className="min-w-[82px]">
            <div className="flex items-baseline gap-1">
              <span className="font-mono text-2xl font-bold leading-none text-white">{speedAbs}</span>
              <span className="text-[10px] font-medium uppercase text-white/45">km/h</span>
            </div>
            <div className="mt-1.5 h-1.5 w-20 overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full transition-all ${
                  hud.speedKmh > hud.speedLimitKmh ? 'bg-rose-400' : 'bg-sky-400'
                }`}
                style={{ width: `${speedPct}%` }}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1 text-[10px]">
            <div className="flex items-center gap-1.5">
              <Fuel className={`h-3.5 w-3.5 ${fuelPct < 22 ? 'text-rose-400' : 'text-amber-300'}`} />
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full ${fuelPct < 22 ? 'bg-rose-400' : 'bg-amber-300'}`}
                  style={{ width: `${fuelPct}%` }}
                />
              </div>
              <span className="font-mono text-white/70">{fuelPct}%</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Shield className={`h-3.5 w-3.5 ${hullPct < 35 ? 'text-rose-400' : 'text-emerald-300'}`} />
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-300'}`}
                  style={{ width: `${hullPct}%` }}
                />
              </div>
              <span className="font-mono text-white/70">{hullPct}%</span>
            </div>
          </div>
        </div>

        {/* Throttle Notches */}
        <div className="flex items-center gap-1">
          {[
            { n: -1, lbl: 'REV' },
            { n: 0, lbl: 'STOP' },
            { n: 1, lbl: 'N1' },
            { n: 2, lbl: 'N2' },
            { n: 3, lbl: 'N3' },
            { n: 4, lbl: 'MAX' },
          ].map(({ n, lbl }) => {
            const active = hud.notch === n && !hud.emergencyBrake;
            return (
              <button
                key={n}
                type="button"
                onClick={() => onNotch(n)}
                className={`rounded-xl border px-2.5 py-2 font-mono text-[11px] font-bold transition ${
                  active
                    ? n === -1
                      ? 'border-amber-300/70 bg-amber-500/30 text-amber-100'
                      : n === 0
                        ? 'border-white/50 bg-white/20 text-white'
                        : 'border-emerald-300/70 bg-emerald-500/30 text-emerald-100 shadow-[0_0_12px_rgba(52,211,153,0.28)]'
                    : 'border-white/10 bg-white/[0.04] text-white/60 hover:bg-white/10 hover:text-white'
                }`}
              >
                {lbl}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onEmergencyBrake}
            className={`ml-1 rounded-xl border px-2.5 py-2 text-[11px] font-bold transition ${
              hud.emergencyBrake
                ? 'border-red-400 bg-red-500/40 text-white shadow-[0_0_16px_rgba(239,68,68,0.45)]'
                : 'border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20'
            }`}
            title="Emergency Brake (Space)"
          >
            <OctagonAlert className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onHonk}
            className="rounded-xl border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-amber-200 transition hover:bg-amber-400/25 hover:text-amber-100"
            title="Horn (H)"
          >
            <Megaphone className="h-4 w-4" />
          </button>
        </div>

        {/* Utility / Panels */}
        <div className="flex items-center gap-1.5">
          {/* Speed multiplier */}
          <div className="flex items-center rounded-xl border border-white/10 bg-black/30 p-0.5">
            {([1, 2, 4] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onTimeScale(s)}
                className={`rounded-lg px-2 py-1 font-mono text-[10px] font-bold transition ${
                  hud.timeScale === s ? 'bg-sky-400/25 text-sky-200' : 'text-white/45 hover:text-white'
                }`}
              >
                {s}×
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onSetPanel(openPanel === 'contracts' ? null : 'contracts')}
            className={`flex items-center gap-1 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
              openPanel === 'contracts'
                ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-100'
                : 'border-white/10 bg-white/[0.05] text-white/80 hover:bg-white/10'
            }`}
            title="Dispatch Jobs (C)"
          >
            <Package className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Jobs</span>
          </button>

          <button
            type="button"
            onClick={() => onSetPanel(openPanel === 'depot' ? null : 'depot')}
            className={`flex items-center gap-1 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${
              openPanel === 'depot'
                ? 'border-fuchsia-400/60 bg-fuchsia-500/25 text-fuchsia-100'
                : 'border-white/10 bg-white/[0.05] text-white/80 hover:bg-white/10'
            }`}
            title="Locomotives & Upgrades (U)"
          >
            <Zap className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Depot</span>
          </button>

          {refuelNeeded >= 5 && (
            <button
              type="button"
              onClick={onRefuel}
              className="flex items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/15 px-2.5 py-2 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
              title="Refuel tank (R)"
            >
              <Fuel className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Refuel</span>
            </button>
          )}

          {repairNeeded >= 5 && (
            <button
              type="button"
              onClick={onRepair}
              className="flex items-center gap-1 rounded-xl border border-sky-400/40 bg-sky-500/15 px-2.5 py-2 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25"
              title="Repair hull"
            >
              <Wrench className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      )}

      {/* ---------------- MODAL PANELS ---------------- */}
      {openPanel === 'contracts' && (
        <ModalShell title={`Dispatch Board · ${hud.currentStationName}`} onClose={() => onSetPanel(null)}>
          <div className="mb-3 flex items-center justify-between text-xs text-white/60">
            <span>Pick a job to lock GPS routing across real Indian Railways tracks.</span>
            <button
              type="button"
              onClick={onRefreshContracts}
              className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-white/80 hover:bg-white/10"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {hud.availableContracts.map((job) => {
              const badge = kindBadge(job.kind);
              const isActive = hud.activeContract?.id === job.id;
              return (
                <div
                  key={job.id}
                  className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.03] p-3.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-[10px] text-white/50">{job.difficulty}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-bold text-white">{job.title}</div>
                    <div className="mt-0.5 text-xs text-sky-200">
                      {job.fromCode} → <span className="font-semibold text-white">{job.toName}</span> ({job.toCode})
                    </div>
                    <div className="mt-2 flex items-center gap-3 font-mono text-[11px] text-white/65">
                      <span>{job.distanceKm} km</span>
                      <span>· {fmtTimer(job.timeLimitSec)} limit</span>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-2.5">
                    <div>
                      <div className="font-mono text-sm font-bold text-emerald-300">{fmtMoney(job.baseReward)}</div>
                      <div className="text-[10px] text-amber-200/80">+{job.xpReward} XP + bonuses</div>
                    </div>
                    <button
                      type="button"
                      disabled={isActive}
                      onClick={() => {
                        onAcceptContract(job.id);
                        onSetPanel(null);
                      }}
                      className="rounded-xl bg-emerald-500/85 px-3.5 py-1.5 text-xs font-bold text-[#03150f] transition hover:bg-emerald-400 disabled:opacity-40"
                    >
                      {isActive ? 'Active' : 'Accept'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </ModalShell>
      )}

      {openPanel === 'depot' && (
        <ModalShell title="Loco Shed & Upgrades" onClose={() => onSetPanel(null)}>
          <div className="mb-3 flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
            <span className="text-white/70">Balance: <strong className="font-mono text-emerald-300">{fmtMoney(hud.money)}</strong></span>
            <span className="text-white/60">Active: <strong className="text-white">{hud.loco.name}</strong></span>
          </div>

          <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-white/50">Locomotive Upgrades</h3>
          <div className="mb-4 grid gap-2 sm:grid-cols-2">
            {UPGRADE_SPECS.map((u) => {
              const lv = hud.upgrades[u.key];
              const maxed = lv >= MAX_UPGRADE_LEVEL;
              const cost = maxed ? 0 : getUpgradeCost(u.key, lv);
              return (
                <div key={u.key} className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <div>
                    <div className="text-xs font-bold text-white">
                      {u.label} <span className="ml-1 font-mono text-amber-300">Lv.{lv}/{MAX_UPGRADE_LEVEL}</span>
                    </div>
                    <div className="text-[10px] text-white/55">{u.effectLabel}</div>
                    <div className="mt-1.5 flex gap-1">
                      {Array.from({ length: MAX_UPGRADE_LEVEL }).map((_, i) => (
                        <span
                          key={i}
                          className={`h-1.5 w-4 rounded-full ${i < lv ? 'bg-amber-300' : 'bg-white/10'}`}
                        />
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={maxed || hud.money < cost}
                    onClick={() => onBuyUpgrade(u.key)}
                    className="shrink-0 rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-1.5 font-mono text-[11px] font-bold text-amber-100 transition hover:bg-amber-400/25 disabled:opacity-35"
                  >
                    {maxed ? 'MAX' : fmtMoney(cost)}
                  </button>
                </div>
              );
            })}
          </div>

          <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-white/50">Locomotive Fleet</h3>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {LOCOMOTIVES.map((l) => {
              const owned = hud.ownedLocos.includes(l.id);
              const equipped = hud.loco.id === l.id;
              const st = effectiveStats(l, hud.upgrades);
              return (
                <div
                  key={l.id}
                  className={`flex flex-col justify-between rounded-2xl border p-3.5 ${
                    equipped ? 'border-white/40 bg-white/[0.08]' : 'border-white/10 bg-white/[0.03]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: l.color }} />
                        <span className="text-sm font-bold text-white">{l.name}</span>
                      </div>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-white/70">
                        {l.role}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-white/55">{l.description}</p>
                    <div className="mt-2 grid grid-cols-3 gap-1 font-mono text-[10px] text-white/75">
                      <span>{st.maxSpeedKmh} km/h</span>
                      <span>{st.fuelCapacity} L</span>
                      <span className="text-emerald-300">×{l.payoutMult.toFixed(2)} ₹</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={equipped || (!owned && hud.money < l.price)}
                    onClick={() => onBuyOrEquipLoco(l.id)}
                    className={`mt-3 w-full rounded-xl py-1.5 text-xs font-bold transition ${
                      equipped
                        ? 'bg-white/15 text-white/60'
                        : owned
                          ? 'bg-sky-500/80 text-[#031018] hover:bg-sky-400'
                          : 'bg-emerald-500/85 text-[#03150f] hover:bg-emerald-400 disabled:border disabled:border-white/10 disabled:bg-white/[0.06] disabled:text-white/45'
                    }`}
                  >
                    {equipped ? 'Equipped' : owned ? 'Equip' : `Buy · ${fmtMoney(l.price)}`}
                  </button>
                </div>
              );
            })}
          </div>
        </ModalShell>
      )}

      {openPanel === 'atlas' && (
        <ModalShell title="India Rail Atlas & Progress" onClose={() => onSetPanel(null)}>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatBox label="Stations" value={`${hud.discoveredStationsCount.toLocaleString('en-IN')} / ${hud.totalStationsCount.toLocaleString('en-IN')}`} />
            <StatBox label="States" value={`${hud.discoveredStatesCount} / ${hud.totalStatesCount}`} />
            <StatBox label="Zones" value={`${hud.discoveredZonesCount} / ${hud.totalZonesCount}`} />
            <StatBox label="Driven" value={`${Math.round(hud.stats.distanceKm).toLocaleString('en-IN')} km`} />
            <StatBox label="Jobs Done" value={String(hud.stats.contractsCompleted)} />
            <StatBox label="Top Speed" value={`${hud.stats.topSpeedKmh} km/h`} />
            <StatBox label="Safe Signals" value={String(hud.stats.signalsPassedSafely)} />
            <StatBox label="Incidents" value={String(hud.stats.redSignalsViolated + hud.stats.collisions)} />
          </div>

          <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-white/50">
            Fast Travel (Discovered Hubs)
          </h3>
          <div className="mb-4 flex flex-wrap gap-1.5">
            {discoveredHubs.map(({ idx, st }) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  onFastTravel(idx);
                  onSetPanel(null);
                }}
                className={`rounded-xl border px-2.5 py-1.5 text-xs transition ${
                  idx === hud.currentStationIdx
                    ? 'border-sky-300/60 bg-sky-400/20 text-sky-100'
                    : 'border-white/10 bg-white/[0.04] text-white/80 hover:border-white/30 hover:text-white'
                }`}
              >
                <span className="font-mono font-bold">{st[0]}</span> · {st[1]}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-white/10 pt-3">
            <span className="text-[11px] text-white/45">Progress saves automatically in your browser.</span>
            <button
              type="button"
              onClick={onResetProgress}
              className="flex items-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Career
            </button>
          </div>
        </ModalShell>
      )}

      {/* ---------------- FIRST-LAUNCH WELCOME ---------------- */}
      {showIntro && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div className="glass w-full max-w-lg rounded-3xl p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-400/15 text-emerald-300">
              <Sparkles className="h-6 w-6" />
            </div>
            <h2 className="mt-3 font-display text-2xl font-bold tracking-tight text-white">
              RailRunner: Open India
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-white/65">
              Drive across <strong>{hud.totalStationsCount.toLocaleString('en-IN')} real Indian Railways stations</strong>.
              Clear the fog of war, dodge moving timetable trains, switch tracks at junctions, and upgrade from a WAP-4 to Vande Bharat.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2 text-left text-[11px]">
              <KeyHint keys="W / S" desc="Throttle / Brake" />
              <KeyHint keys="A / D · 1-6" desc="Switch track" />
              <KeyHint keys="V" desc="2D / 3D / CAB / FPV" />
              <KeyHint keys="Space" desc="Emergency brake" />
              <KeyHint keys="H / P" desc="Horn · Wipers" />
              <KeyHint keys="C / U / L" desc="Jobs · Depot · Atlas" />
            </div>
            <button
              type="button"
              onClick={onDismissIntro}
              className="mt-5 w-full rounded-2xl bg-emerald-400 py-2.5 text-sm font-bold text-[#041b13] transition hover:bg-emerald-300"
            >
              Depart from {hud.currentStationName} ({hud.currentStationCode})
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-xs sm:p-5">
      <div className="glass flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <h2 className="font-display text-base font-bold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-white/60 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="rr-scroll overflow-y-auto p-4 sm:p-5">{children}</div>
      </div>
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
      <div className="text-[9.5px] font-semibold uppercase tracking-wider text-white/45">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-bold text-white">{value}</div>
    </div>
  );
}

function KeyHint({ keys, desc }: { keys: string; desc: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
      <kbd className="shrink-0 rounded bg-black/50 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-amber-200">
        {keys}
      </kbd>
      <span className="truncate text-white/70">{desc}</span>
    </div>
  );
}
