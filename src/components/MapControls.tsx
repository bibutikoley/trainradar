import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Crosshair, LocateFixed, Minus, Moon, Plus, Satellite, Sun } from 'lucide-react';
import type { BasemapKey, DeviceLocationStatus } from '../lib/types';

interface MapControlsProps {
  basemap: BasemapKey;
  locationStatus: DeviceLocationStatus;
  locationActive: boolean;
  onLocate: () => void;
  onSelectBasemap: (basemap: BasemapKey) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

const BASEMAP_OPTIONS: {
  key: BasemapKey;
  label: string;
  iconClass: string;
  Icon: typeof Moon;
}[] = [
  { key: 'dark', label: 'Night map', iconClass: 'text-sky-300/85', Icon: Moon },
  { key: 'light', label: 'Day map', iconClass: 'text-amber-300/90', Icon: Sun },
  { key: 'satellite', label: 'Satellite', iconClass: 'text-emerald-300/85', Icon: Satellite },
];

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

function BasemapPicker({
  basemap,
  onSelect,
}: {
  basemap: BasemapKey;
  onSelect: (basemap: BasemapKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = BASEMAP_OPTIONS.find((o) => o.key === basemap) ?? BASEMAP_OPTIONS[0];
  const CurrentIcon = current.Icon;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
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

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Change base map"
        aria-label={`Change base map (currently ${current.label})`}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-medium transition active:scale-95 ${
          open ? 'bg-white/10 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'
        }`}
      >
        <CurrentIcon className={`h-3.5 w-3.5 ${current.iconClass}`} />
        <span className="hidden sm:inline">{current.label}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-white/40 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Base map"
          className="glass animate-pop-in absolute bottom-[calc(100%+8px)] left-0 z-40 w-40 overflow-hidden rounded-xl p-1.5"
        >
          {BASEMAP_OPTIONS.map(({ key, label, iconClass, Icon }) => {
            const active = key === basemap;
            return (
              <button
                key={key}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onSelect(key);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11.5px] transition ${
                  active ? 'bg-white/[0.09] font-semibold text-white' : 'text-white/65 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClass}`} />
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MapControls({
  basemap,
  locationStatus,
  locationActive,
  onLocate,
  onSelectBasemap,
  onZoomIn,
  onZoomOut,
  onReset,
}: MapControlsProps) {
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
        <BasemapPicker basemap={basemap} onSelect={onSelectBasemap} />
      </div>

      <div className="pointer-events-none fixed bottom-1.5 left-3 z-20 max-w-[calc(100%-24px)] rounded-md bg-[#05070d]/65 px-1.5 py-0.5 text-[9px] leading-snug text-white/45 backdrop-blur-sm lg:left-4 lg:truncate">
        Use at your own risk · Not affiliated with Indian Railways · Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors · Imagery © Esri, Maxar, Earthstar Geographics · Timetable: Indian Railway Data / DataMeet
      </div>
    </>
  );
}
