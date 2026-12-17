import { Crosshair, LocateFixed, Minus, Moon, Plus, Sun } from 'lucide-react';
import type { BasemapKey, DeviceLocationStatus } from '../lib/types';

interface MapControlsProps {
  basemap: BasemapKey;
  locationStatus: DeviceLocationStatus;
  locationActive: boolean;
  onLocate: () => void;
  onToggleBasemap: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

function CtrlButton({
  label,
  onClick,
  active = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`grid h-8 w-8 place-items-center rounded-lg transition active:scale-95 ${
        active
          ? 'bg-sky-400/20 text-sky-200 shadow-[0_0_14px_-4px_rgba(56,189,248,0.8)]'
          : 'text-white/65 hover:bg-white/10 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

export function MapControls({
  basemap,
  locationStatus,
  locationActive,
  onLocate,
  onToggleBasemap,
  onZoomIn,
  onZoomOut,
  onReset,
}: MapControlsProps) {
  const day = basemap === 'light';
  return (
    <>
      <div className="glass pointer-events-auto fixed bottom-8 left-3 z-30 flex items-center gap-0.5 rounded-xl p-1 lg:bottom-9 lg:left-4">
        <CtrlButton label="Zoom in" onClick={onZoomIn}>
          <Plus className="h-4 w-4" />
        </CtrlButton>
        <CtrlButton label="Zoom out" onClick={onZoomOut}>
          <Minus className="h-4 w-4" />
        </CtrlButton>
        <div className="mx-0.5 h-5 w-px bg-white/10" />
        <CtrlButton label="Reset to India view" onClick={onReset}>
          <LocateFixed className="h-4 w-4" />
        </CtrlButton>
        <div className="mx-0.5 h-5 w-px bg-white/10" />
        <CtrlButton
          label={locationActive ? 'My location & nearby trains' : 'Show my location & nearby trains'}
          onClick={onLocate}
          active={locationActive || locationStatus === 'requesting'}
        >
          <Crosshair className={`h-4 w-4 ${locationStatus === 'requesting' ? 'animate-pulse' : ''}`} />
        </CtrlButton>
        <div className="mx-0.5 h-5 w-px bg-white/10" />
        <button
          type="button"
          onClick={onToggleBasemap}
          title={day ? 'Switch to night map' : 'Switch to day map'}
          aria-label={day ? 'Switch to night map' : 'Switch to day map'}
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-medium text-white/70 transition hover:bg-white/10 hover:text-white active:scale-95"
        >
          {day ? <Moon className="h-3.5 w-3.5 text-sky-300/80" /> : <Sun className="h-3.5 w-3.5 text-amber-300/85" />}
          <span className="hidden sm:inline">{day ? 'Night map' : 'Day map'}</span>
        </button>
      </div>

      <div className="pointer-events-none fixed bottom-1.5 left-3 z-20 max-w-[calc(100%-24px)] rounded-md bg-[#05070d]/65 px-1.5 py-0.5 text-[9px] leading-snug text-white/45 backdrop-blur-sm lg:left-4 lg:truncate">
        Use at your own risk · Not affiliated with Indian Railways · Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors · Timetable: Indian Railway Data / DataMeet
      </div>
    </>
  );
}
