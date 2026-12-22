import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RadarEngine, Snapshot } from '../lib/engine';
import type { BasemapKey } from '../lib/types';
import { RailAudio } from './audio';
import { CabCockpitOverlay } from './CabCockpitOverlay';
import { GameSimulation } from './engine';
import { FirstPersonTrackView } from './FirstPersonTrackView';
import { GameHud, type GamePanel } from './GameHud';
import { GameMapView, type GameMapApi } from './GameMapView';
import { RailGraph } from './graph';
import type { CameraViewMode, GameHudSnapshot, UpgradeKey } from './types';

const VIEW_CYCLE: CameraViewMode[] = ['map', 'chase', 'cockpit', 'fpv'];

interface GameModeProps {
  engine: RadarEngine;
  trafficSnapshot: Snapshot | null;
  basemap: BasemapKey;
  onToggleBasemap: () => void;
  onExit: () => void;
}

const INTRO_KEY = 'trainradar.railrunner.intro_seen';

export function GameMode({
  engine,
  trafficSnapshot,
  basemap,
  onToggleBasemap,
  onExit,
}: GameModeProps) {
  const audioRef = useRef<RailAudio | null>(null);
  if (!audioRef.current) audioRef.current = new RailAudio();

  const { sim } = useMemo(() => {
    const graph = new RailGraph(engine);
    const simulation = new GameSimulation(graph, {
      onHorn: () => audioRef.current?.playHorn(),
      onSwitch: () => audioRef.current?.playSwitch(),
      onDiscovery: (major) => audioRef.current?.playDiscovery(major),
      onContractComplete: () => audioRef.current?.playContractComplete(),
      onSignalAlert: () => audioRef.current?.playSignalAlert(),
      onIncident: () => audioRef.current?.playIncident(),
    });
    if (audioRef.current) audioRef.current.enabled = simulation.soundEnabled;
    return { sim: simulation };
  }, [engine]);

  const [hud, setHud] = useState<GameHudSnapshot>(() => sim.getHudSnapshot());
  const [viewMode, setViewMode] = useState<CameraViewMode>('map');
  const [wipersOn, setWipersOn] = useState(false);
  const [rain, setRain] = useState(false);
  const [follow, setFollow] = useState(true);
  const [openPanel, setOpenPanel] = useState<GamePanel>(null);
  const [showIntro, setShowIntro] = useState(() => {
    try {
      return !window.localStorage.getItem(INTRO_KEY);
    } catch {
      return true;
    }
  });

  const cycleViewMode = useCallback(() => {
    setViewMode((prev) => VIEW_CYCLE[(VIEW_CYCLE.indexOf(prev) + 1) % VIEW_CYCLE.length]);
    setFollow(true);
  }, []);

  const mapApiRef = useRef<GameMapApi | null>(null);
  const trafficRef = useRef<Snapshot | null>(trafficSnapshot);
  trafficRef.current = trafficSnapshot;

  // Keep audio enabled flag synced
  useEffect(() => {
    if (audioRef.current) audioRef.current.enabled = hud.soundEnabled;
  }, [hud.soundEnabled]);

  // 60fps simulation loop (React HUD updates throttled cleanly to ~20 Hz for silky FPS)
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let uiAccum = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      sim.step(dt, trafficRef.current);
      uiAccum += dt;
      if (uiAccum >= 0.05) {
        uiAccum = 0;
        setHud(sim.getHudSnapshot());
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      sim.persist();
    };
  }, [sim]);

  const pushHud = useCallback(() => setHud(sim.getHudSnapshot()), [sim]);

  const handleDismissIntro = useCallback(() => {
    setShowIntro(false);
    try {
      window.localStorage.setItem(INTRO_KEY, '1');
    } catch {
      /* ignore */
    }
  }, []);

  // Keyboard controls for driving
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'escape') {
        if (openPanel) setOpenPanel(null);
        else if (showIntro) handleDismissIntro();
        return;
      }
      if (showIntro) {
        if (k === 'enter' || k === ' ') {
          e.preventDefault();
          handleDismissIntro();
        }
        return;
      }
      if (k === 'w' || k === 'arrowup') {
        e.preventDefault();
        sim.nudgeNotch(1);
        pushHud();
      } else if (k === 's' || k === 'arrowdown') {
        e.preventDefault();
        sim.nudgeNotch(-1);
        pushHud();
      } else if (k === 'a' || k === 'arrowleft') {
        e.preventDefault();
        sim.cycleBranch(-1);
        pushHud();
      } else if (k === 'd' || k === 'arrowright') {
        e.preventDefault();
        sim.cycleBranch(1);
        pushHud();
      } else if (k === ' ') {
        e.preventDefault();
        sim.toggleEmergencyBrake();
        pushHud();
      } else if (k === 'h') {
        sim.honk();
        pushHud();
      } else if (k === 'f') {
        setFollow(true);
        mapApiRef.current?.focusPlayer();
      } else if (k === 'c') {
        setOpenPanel((p) => (p === 'contracts' ? null : 'contracts'));
      } else if (k === 'u') {
        setOpenPanel((p) => (p === 'depot' ? null : 'depot'));
      } else if (k === 'l') {
        setOpenPanel((p) => (p === 'atlas' ? null : 'atlas'));
      } else if (k === 'r') {
        sim.refuel(true);
        pushHud();
      } else if (k === 'm') {
        setViewMode('map');
        setFollow(false);
        mapApiRef.current?.viewWorld();
      } else if (k === 'v') {
        cycleViewMode();
      } else if (k === 'p') {
        setWipersOn((w) => !w);
      } else if (/^[1-9]$/.test(k)) {
        const idx = Number(k) - 1;
        sim.selectBranch(idx);
        pushHud();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sim, openPanel, showIntro, handleDismissIntro, pushHud, cycleViewMode]);

  const showCockpit = viewMode === 'cockpit' || viewMode === 'fpv';

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#05070d]">
      <GameMapView
        sim={sim}
        hud={hud}
        trafficSnapshot={trafficSnapshot}
        basemap={basemap}
        viewMode={viewMode}
        follow={follow}
        apiRef={mapApiRef}
        onMapDrag={() => setFollow(false)}
        onSelectBranch={(idx) => {
          sim.selectBranch(idx);
          pushHud();
        }}
      />
      {viewMode === 'fpv' && (
        <FirstPersonTrackView hud={hud} basemap={basemap} rain={rain} />
      )}
      {showCockpit && (
        <CabCockpitOverlay
          hud={hud}
          wipersOn={wipersOn}
          rain={rain}
          onToggleWipers={() => setWipersOn((w) => !w)}
          onToggleRain={() => setRain((r) => !r)}
          onNotch={(n) => {
            sim.setNotch(n);
            pushHud();
          }}
          onEmergencyBrake={() => {
            sim.toggleEmergencyBrake();
            pushHud();
          }}
          onHonk={() => {
            sim.honk();
            pushHud();
          }}
          onSelectBranch={(idx) => {
            sim.selectBranch(idx);
            pushHud();
          }}
          stationNameFor={(idx) => sim.graph.stations[idx]?.[0] ?? ''}
        />
      )}
      <GameHud
        sim={sim}
        hud={hud}
        basemap={basemap}
        viewMode={viewMode}
        follow={follow}
        openPanel={openPanel}
        showIntro={showIntro}
        onDismissIntro={handleDismissIntro}
        onExitGame={() => {
          sim.persist();
          onExit();
        }}
        onSetViewMode={(m) => {
          setViewMode(m);
          setFollow(true);
        }}
        onToggleBasemap={onToggleBasemap}
        onZoomIn={() => mapApiRef.current?.zoomIn()}
        onZoomOut={() => mapApiRef.current?.zoomOut()}
        onViewWorld={() => {
          setViewMode('map');
          setFollow(false);
          mapApiRef.current?.viewWorld();
        }}
        onFocusPlayer={() => {
          setFollow(true);
          mapApiRef.current?.focusPlayer();
        }}
        onSetPanel={setOpenPanel}
        onNotch={(n) => {
          sim.setNotch(n);
          pushHud();
        }}
        onEmergencyBrake={() => {
          sim.toggleEmergencyBrake();
          pushHud();
        }}
        onHonk={() => {
          sim.honk();
          pushHud();
        }}
        onSelectBranch={(idx) => {
          sim.selectBranch(idx);
          pushHud();
        }}
        onTimeScale={(s) => {
          sim.setTimeScale(s);
          pushHud();
        }}
        onAcceptContract={(id) => {
          sim.acceptContract(id);
          pushHud();
        }}
        onCancelContract={() => {
          sim.cancelContract();
          pushHud();
        }}
        onRefreshContracts={() => {
          sim.refreshContracts();
          pushHud();
        }}
        onRefuel={() => {
          sim.refuel(true);
          pushHud();
        }}
        onRepair={() => {
          sim.repair();
          pushHud();
        }}
        onEmergencyTow={() => {
          sim.emergencyTow();
          pushHud();
        }}
        onBuyOrEquipLoco={(id) => {
          sim.buyOrEquipLoco(id);
          pushHud();
        }}
        onBuyUpgrade={(k: UpgradeKey) => {
          sim.buyUpgrade(k);
          pushHud();
        }}
        onFastTravel={(stationIdx) => {
          sim.fastTravelTo(stationIdx);
          setFollow(true);
          mapApiRef.current?.focusPlayer();
          pushHud();
        }}
        onToggleSound={() => {
          sim.toggleSound();
          pushHud();
        }}
        onResetProgress={() => {
          sim.resetProgress();
          setFollow(true);
          mapApiRef.current?.focusPlayer();
          pushHud();
        }}
      />
    </div>
  );
}
