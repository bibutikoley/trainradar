import { CloudRain, Megaphone, OctagonAlert, Wind } from 'lucide-react';
import type { GameHudSnapshot } from './types';

interface CabCockpitOverlayProps {
  hud: GameHudSnapshot;
  wipersOn: boolean;
  rain: boolean;
  onToggleWipers: () => void;
  onToggleRain: () => void;
  onNotch: (notch: number) => void;
  onEmergencyBrake: () => void;
  onHonk: () => void;
  onSelectBranch: (idx: number) => void;
  stationNameFor: (idx: number) => string;
}

/**
 * Stylized locomotive cab windshield frame + overhead Kavach LED repeater +
 * interactive analog/digital driver desk adapted to the player's equipped locomotive livery.
 */
export function CabCockpitOverlay({
  hud,
  wipersOn,
  rain,
  onToggleWipers,
  onToggleRain,
  onNotch,
  onEmergencyBrake,
  onHonk,
  onSelectBranch,
  stationNameFor,
}: CabCockpitOverlayProps) {
  const speedAbs = Math.round(Math.abs(hud.speedKmh));
  const maxGauge = Math.max(160, Math.ceil(hud.locoMaxSpeedKmh / 20) * 20);
  const needleDeg = -125 + (Math.min(speedAbs, maxGauge) / maxGauge) * 250;
  const fuelPct = Math.round((hud.fuel / Math.max(1, hud.fuelCapacity)) * 100);
  const nextLabel = hud.atStation
    ? `AT ${hud.currentStationName} (${hud.currentStationCode})`
    : `NEXT ${hud.nextStationName} (${hud.nextStationCode}) · ${hud.distToNextKm.toFixed(1)} KM`;

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between overflow-hidden">
      {/* Subtle tinted windshield glare */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 35%, transparent 56%, rgba(3, 6, 14, 0.42) 100%)',
        }}
      />

      {/* Side cab window pillars */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 w-3 sm:w-6"
        style={{
          background: `linear-gradient(90deg, #070a12 65%, ${hud.loco.color}40 100%)`,
          boxShadow: '6px 0 24px rgba(0,0,0,0.7)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-y-0 right-0 w-3 sm:w-6"
        style={{
          background: `linear-gradient(270deg, #070a12 65%, ${hud.loco.color}40 100%)`,
          boxShadow: '-6px 0 24px rgba(0,0,0,0.7)',
        }}
      />

      {/* Working animated windshield wipers */}
      {wipersOn && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[132px] top-0 overflow-hidden sm:bottom-[142px]">
          <div className="rr-wiper rr-wiper-left" />
          <div className="rr-wiper rr-wiper-right" />
        </div>
      )}

      {/* ---------------- OVERHEAD CAB VISOR & KAVACH LED BOARD ---------------- */}
      <div className="relative flex flex-col items-center pt-12 sm:pt-14">
        <div
          className="pointer-events-auto flex flex-wrap items-center justify-center gap-3 rounded-b-2xl border border-t-0 border-white/15 px-4 py-1.5 shadow-2xl"
          style={{
            background: 'linear-gradient(180deg, #070a12 0%, rgba(11,16,30,0.94) 100%)',
          }}
        >
          {/* Kavach signal repeater lamps */}
          <div className="flex items-center gap-1.5">
            <span
              className={`h-3 w-3 rounded-full border border-black ${
                hud.signal === 'red' ? 'bg-red-500 shadow-[0_0_14px_#ef4444]' : 'bg-red-950'
              }`}
            />
            <span
              className={`h-3 w-3 rounded-full border border-black ${
                hud.signal === 'yellow' ? 'bg-amber-400 shadow-[0_0_14px_#fbbf24]' : 'bg-amber-950'
              }`}
            />
            <span
              className={`h-3 w-3 rounded-full border border-black ${
                hud.signal === 'green' ? 'bg-emerald-400 shadow-[0_0_14px_#34d399]' : 'bg-emerald-950'
              }`}
            />
          </div>

          <span className="h-4 w-px bg-white/15" />

          {/* Amber LED destination board */}
          <div className="font-mono text-[11px] font-bold tracking-[0.12em] text-amber-300">
            {nextLabel}
          </div>

          <span className="hidden h-4 w-px bg-white/15 sm:inline-block" />

          <div className="hidden font-mono text-[10px] text-white/60 sm:block">
            LIM <strong className="text-sky-300">{hud.speedLimitKmh}</strong> · {hud.loco.series}
          </div>
        </div>
      </div>

      {/* ---------------- LOWER LOCOMOTIVE DRIVER DESK ---------------- */}
      <div className="relative mt-auto w-full">
        {/* Metallic cowl rim matching loco livery */}
        <div
          className="h-2 w-full"
          style={{
            background: `linear-gradient(90deg, #0b0f1a 0%, ${hud.loco.color} 50%, #0b0f1a 100%)`,
          }}
        />
        <div
          className="pointer-events-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-2.5 sm:px-6 sm:py-3"
          style={{
            background: 'linear-gradient(180deg, #111827 0%, #070b14 60%, #04060c 100%)',
            boxShadow: 'inset 0 2px 14px rgba(255,255,255,0.05), 0 -18px 40px rgba(0,0,0,0.75)',
          }}
        >
          {/* Analog + Digital Speedometer Dial */}
          <div className="flex items-center gap-3">
            <div className="relative h-20 w-24 shrink-0 sm:h-24 sm:w-28">
              <svg viewBox="0 0 120 100" className="h-full w-full">
                {/* Outer arc */}
                <path
                  d="M 18 74 A 46 46 0 1 1 102 74"
                  fill="none"
                  stroke="rgba(148,163,184,0.2)"
                  strokeWidth="8"
                  strokeLinecap="round"
                />
                {/* Active speed arc */}
                <path
                  d="M 18 74 A 46 46 0 1 1 102 74"
                  fill="none"
                  stroke={speedAbs > hud.speedLimitKmh ? '#f87171' : hud.loco.accent}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray="205"
                  strokeDashoffset={205 - (Math.min(speedAbs, maxGauge) / maxGauge) * 205}
                />
                {/* Needle */}
                <g transform={`translate(60, 50) rotate(${needleDeg})`}>
                  <line x1="0" y1="5" x2="0" y2="-33" stroke="#fef08a" strokeWidth="2.8" strokeLinecap="round" />
                  <circle cx="0" cy="0" r="4.5" fill="#e2e8f0" stroke="#05070d" strokeWidth="2" />
                </g>
              </svg>
              <div className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center">
                <div className="font-mono text-base font-bold leading-none text-white sm:text-lg">{speedAbs}</div>
                <div className="text-[7.5px] font-semibold uppercase tracking-widest text-white/45">km/h</div>
              </div>
            </div>

            <div className="hidden flex-col gap-1.5 text-[10px] font-mono sm:flex">
              <div className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1">
                <span className="text-white/45">FUEL </span>
                <span className={fuelPct < 22 ? 'font-bold text-rose-400' : 'font-bold text-amber-300'}>
                  {fuelPct}%
                </span>
              </div>
              <div className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1">
                <span className="text-white/45">PIPE </span>
                <span className="font-bold text-emerald-300">
                  {hud.emergencyBrake ? '0.0' : (5.0 - Math.max(0, 1 - hud.hull / hud.maxHull) * 1.2).toFixed(1)} BAR
                </span>
              </div>
            </div>
          </div>

          {/* Throttle Quadrant + Junction Switch Lamps */}
          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-1 rounded-2xl border border-white/10 bg-black/45 p-1">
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
                    className={`rounded-xl px-2.5 py-2 font-mono text-[11px] font-bold transition ${
                      active
                        ? n === -1
                          ? 'bg-amber-500/35 text-amber-100 ring-1 ring-amber-300/70'
                          : n === 0
                            ? 'bg-white/20 text-white ring-1 ring-white/50'
                            : 'bg-emerald-500/35 text-emerald-100 ring-1 ring-emerald-300/80 shadow-[0_0_12px_rgba(52,211,153,0.3)]'
                        : 'text-white/55 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>

            {hud.branches.length > 1 && (
              <div className="flex max-w-[460px] flex-wrap items-center justify-center gap-1">
                {hud.branches.slice(0, 5).map((b, i) => {
                  const selected = i === hud.selectedBranchIndex;
                  return (
                    <button
                      key={b.edge.id}
                      type="button"
                      onClick={() => onSelectBranch(i)}
                      className={`shrink-0 rounded-lg border px-2 py-0.5 font-mono text-[9.5px] font-bold transition ${
                        selected
                          ? 'border-amber-300/80 bg-amber-400/20 text-amber-100'
                          : b.onGpsPath
                            ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                            : 'border-white/10 bg-white/[0.04] text-white/60 hover:text-white'
                      }`}
                    >
                      [{i + 1}] {b.label} {stationNameFor(b.edge.to)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Physical Cab Switches: E-Brake, Horn, Wipers, Rain */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleWipers}
              className={`flex flex-col items-center justify-center rounded-xl border px-2.5 py-1.5 text-[9px] font-bold transition ${
                wipersOn
                  ? 'border-sky-300/70 bg-sky-400/20 text-sky-100'
                  : 'border-white/10 bg-black/40 text-white/55 hover:text-white'
              }`}
              title="Toggle windshield wipers (P)"
            >
              <Wind className="h-4 w-4" />
              <span className="mt-0.5">WIPER</span>
            </button>
            <button
              type="button"
              onClick={onToggleRain}
              className={`flex flex-col items-center justify-center rounded-xl border px-2.5 py-1.5 text-[9px] font-bold transition ${
                rain
                  ? 'border-sky-300/70 bg-sky-400/20 text-sky-100'
                  : 'border-white/10 bg-black/40 text-white/55 hover:text-white'
              }`}
              title="Toggle rain weather"
            >
              <CloudRain className="h-4 w-4" />
              <span className="mt-0.5">RAIN</span>
            </button>
            <button
              type="button"
              onClick={onHonk}
              className="flex flex-col items-center justify-center rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-1.5 text-[9px] font-bold text-amber-100 transition hover:bg-amber-400/25 active:scale-95"
              title="Horn (H)"
            >
              <Megaphone className="h-4 w-4" />
              <span className="mt-0.5">HORN</span>
            </button>
            <button
              type="button"
              onClick={onEmergencyBrake}
              className={`flex flex-col items-center justify-center rounded-full border-2 px-3 py-2 text-[9px] font-bold transition ${
                hud.emergencyBrake
                  ? 'border-red-300 bg-red-600 text-white shadow-[0_0_22px_rgba(239,68,68,0.65)]'
                  : 'border-red-500/60 bg-red-900/60 text-red-100 hover:bg-red-700/70'
              }`}
              title="Emergency Brake (Space)"
            >
              <OctagonAlert className="h-4 w-4" />
              <span>STOP</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
