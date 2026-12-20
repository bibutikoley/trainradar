import { useMemo } from 'react';
import { Crosshair, MapPin, Navigation, TrainFront, X } from 'lucide-react';
import { CATEGORIES } from '../lib/categories';
import type { RadarEngine, Snapshot } from '../lib/engine';
import { formatDelayMinutes, prettyStation } from '../lib/format';
import { haversineKm } from '../lib/geo';
import type { DeviceLocationFix, DeviceLocationStatus } from '../lib/types';

interface NearbyPanelProps {
  engine: RadarEngine;
  snapshot: Snapshot;
  status: DeviceLocationStatus;
  fix: DeviceLocationFix | null;
  error: string | null;
  supported: boolean;
  gpsTrainId: string | null;
  onRetry: () => void;
  onStop: () => void;
  onCenter: () => void;
  onClose: () => void;
  onSelectTrain: (id: string) => void;
  onSelectStation: (idx: number) => void;
  onStopGps: () => void;
}

function fmtDist(km: number): string {
  if (!Number.isFinite(km)) return '—';
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toFixed(1)} km`;
}

export function NearbyPanel({
  engine,
  snapshot,
  status,
  fix,
  error,
  supported,
  gpsTrainId,
  onRetry,
  onStop,
  onCenter,
  onClose,
  onSelectTrain,
  onSelectStation,
  onStopGps,
}: NearbyPanelProps) {
  const fixLat = fix?.lat;
  const fixLon = fix?.lon;

  const nearestStations = useMemo(() => {
    if (fixLat == null || fixLon == null) return [];
    const out: { idx: number; code: string; name: string; km: number }[] = [];
    for (let i = 0; i < engine.stations.length; i++) {
      const st = engine.stations[i];
      out.push({ idx: i, code: st[0], name: st[1], km: haversineKm(fixLat, fixLon, st[2], st[3]) });
    }
    out.sort((a, b) => a.km - b.km);
    return out.slice(0, 4);
  }, [engine, fixLat, fixLon]);

  const nearestTrains = useMemo(() => {
    if (fixLat == null || fixLon == null) return [];
    return snapshot.live
      .map((live) => ({
        live,
        km: haversineKm(fixLat, fixLon, live.lat, live.lon),
      }))
      .sort((a, b) => a.km - b.km)
      .slice(0, 5);
  }, [snapshot, fixLat, fixLon]);

  const gpsLive = gpsTrainId ? snapshot.byId.get(gpsTrainId) : null;
  const gpsLabel = gpsTrainId
    ? `${gpsTrainId}${gpsLive ? ` · ${gpsLive.route?.name ?? gpsLive.train.name}` : ''}`
    : '';

  return (
    <aside
      className="glass animate-panel-in pointer-events-auto fixed bottom-20 left-3 z-30 flex max-h-[58vh] w-[310px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl lg:left-[286px]"
      aria-label="Nearby trains and stations"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.07] px-3.5 py-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-sky-400/25 bg-sky-400/10 text-sky-300">
          <Crosshair className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[8.5px] font-semibold uppercase tracking-[0.18em] text-white/40">
            Device location
          </div>
          <div className="font-display text-[14px] font-semibold text-white">Near you</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close nearby panel"
          className="grid h-7 w-7 place-items-center rounded-lg text-white/45 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="panel-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!fix ? (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            {status === 'requesting' ? (
              <>
                <div className="flex items-center gap-2 text-[12px] font-medium text-white/80">
                  <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-sky-300" />
                  Waiting for your device location…
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/45">
                  Allow location access in your browser prompt. Your coordinates are not sent to the TrainRadar
                  server; map tiles are still requested from Esri and may reveal your approximate area to that
                  provider.
                </p>
                <button
                  type="button"
                  onClick={onStop}
                  className="mt-2.5 h-7 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[10.5px] text-white/60 transition hover:bg-white/10 hover:text-white"
                >
                  Cancel
                </button>
              </>
            ) : !supported ? (
              <>
                <div className="text-[12px] font-medium text-white/80">Device location unavailable</div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/45">
                  Your browser does not expose geolocation here. Device location requires HTTPS (or localhost)
                  and a browser with location support.
                </p>
              </>
            ) : (
              <>
                <div className="text-[12px] font-medium text-white/80">
                  {status === 'denied'
                    ? 'Location permission denied'
                    : status === 'error' && error
                      ? 'Location unavailable'
                      : 'Location sharing is off'}
                </div>
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/45">
                  {error ||
                    'Share this device’s location to see your blue dot on the map, nearby running trains and stations, and optionally use it as the live position of the train you are on.'}
                </p>
                <div className="mt-2.5 flex gap-1.5">
                  <button
                    type="button"
                    onClick={onRetry}
                    className="h-7 flex-1 rounded-lg border border-sky-400/30 bg-sky-400/12 text-[10.5px] font-medium text-sky-100 transition hover:bg-sky-400/20"
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-7 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[10.5px] text-white/60 transition hover:bg-white/10 hover:text-white"
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-sky-400/20 bg-sky-400/[0.05] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10px] font-semibold text-sky-200">
                  <span className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_10px_#38bdf8]" />
                  Device location active
                </span>
                <span className="font-mono text-[9.5px] text-white/45">±{Math.round(fix.accuracyM)} m</span>
              </div>
              <div className="mt-1 font-mono text-[9.5px] text-white/35">
                {fix.lat.toFixed(5)}, {fix.lon.toFixed(5)}
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onCenter}
                  className="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg border border-sky-400/25 bg-sky-400/10 text-[10.5px] font-medium text-sky-100 transition hover:bg-sky-400/20"
                >
                  <Navigation className="h-3 w-3" />
                  Center map
                </button>
                <button
                  type="button"
                  onClick={onStop}
                  className="flex h-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[10.5px] text-white/60 transition hover:bg-white/10 hover:text-white"
                >
                  Stop
                </button>
              </div>
              <div className="mt-1.5 text-[9px] leading-snug text-white/30">
                Not sent to the TrainRadar server. Basemap tiles are fetched from Esri and may reveal your
                approximate area to that provider. Closing this panel stops location sharing.
              </div>
            </div>

            {gpsTrainId && (
              <div className="flex items-center gap-2 rounded-xl border border-sky-400/25 bg-sky-400/[0.06] px-2.5 py-2">
                <Crosshair className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                <div className="min-w-0 flex-1 text-[10px] leading-snug">
                  <div className="truncate font-medium text-sky-100">Onboard GPS → {gpsLabel}</div>
                  <div className="text-white/35">Only visible on this device</div>
                </div>
                <button
                  type="button"
                  onClick={onStopGps}
                  className="shrink-0 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[9.5px] text-white/60 transition hover:bg-white/10 hover:text-white"
                >
                  Stop
                </button>
              </div>
            )}

            <div>
              <div className="flex items-center gap-1.5 px-1 pb-1 text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35">
                <TrainFront className="h-3 w-3 text-fuchsia-300/70" />
                Nearest running trains
              </div>
              <div className="space-y-0.5">
                {nearestTrains.length === 0 ? (
                  <div className="px-2 py-1.5 text-[10.5px] text-white/35">No running trains right now.</div>
                ) : (
                  nearestTrains.map(({ live, km }) => {
                    const meta = CATEGORIES[live.train.cat] ?? CATEGORIES[3];
                    const delay = live.live?.delayMin;
                    return (
                      <button
                        key={live.train.id}
                        type="button"
                        onClick={() => {
                          onSelectTrain(live.train.id);
                          onClose();
                        }}
                        title={`Track ${live.train.id} ${live.route?.name ?? live.train.name}`}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06]"
                      >
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: meta.color, boxShadow: `0 0 6px ${meta.color}99` }}
                        />
                        <span className="w-[36px] shrink-0 font-mono text-[10.5px] font-semibold text-fuchsia-200/85">
                          {live.train.id}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-white/85">
                          {live.route?.name ?? live.train.name}
                        </span>
                        {live.live?.gps ? (
                          <span className="shrink-0 rounded border border-sky-400/30 bg-sky-400/10 px-1 py-px text-[7.5px] font-bold uppercase tracking-[0.08em] text-sky-200">
                            GPS
                          </span>
                        ) : delay != null && delay > 5 ? (
                          <span className="shrink-0 rounded border border-amber-300/25 bg-amber-300/10 px-1 py-px font-mono text-[8px] font-semibold text-amber-200/90">
                            {formatDelayMinutes(delay)}
                          </span>
                        ) : null}
                        <span className="w-[48px] shrink-0 text-right font-mono text-[9.5px] text-white/45">
                          {live.live?.gps ? 'your GPS' : fmtDist(km)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center gap-1.5 px-1 pb-1 text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35">
                <MapPin className="h-3 w-3 text-fuchsia-300/70" />
                Nearest stations
              </div>
              <div className="space-y-0.5">
                {nearestStations.map(({ idx, code, name, km }) => (
                  <button
                    key={`${code}-${idx}`}
                    type="button"
                    onClick={() => {
                      onSelectStation(idx);
                      onClose();
                    }}
                    title={`Open ${prettyStation(name)} station board`}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06]"
                  >
                    <span className="font-mono text-[10px] font-semibold text-white/55">{code}</span>
                    <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-white/85">
                      {prettyStation(name)}
                    </span>
                    <span className="shrink-0 font-mono text-[9.5px] text-white/45">{fmtDist(km)}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="px-1 text-[9px] leading-relaxed text-white/30">
              Distances are straight-line from your device. Onboard GPS replaces a train’s estimated position
              only while you are actually travelling on it.
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
