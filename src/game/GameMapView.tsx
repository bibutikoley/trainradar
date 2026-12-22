import { useEffect, useRef } from 'react';
import {
  Map as MlMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type MapOptions,
  type RasterTileSource,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { BASEMAPS } from '../lib/basemaps';
import { CATEGORIES } from '../lib/categories';
import type { Snapshot } from '../lib/engine';
import type { BasemapKey } from '../lib/types';
import type { GameSimulation } from './engine';
import type { CameraViewMode, GameHudSnapshot } from './types';

setWorkerUrl(maplibreWorkerUrl);

export interface GameMapApi {
  zoomIn: () => void;
  zoomOut: () => void;
  focusPlayer: () => void;
  viewWorld: () => void;
}

interface GameMapViewProps {
  sim: GameSimulation;
  hud: GameHudSnapshot;
  trafficSnapshot: Snapshot | null;
  basemap: BasemapKey;
  viewMode: CameraViewMode;
  follow: boolean;
  apiRef: React.MutableRefObject<GameMapApi | null>;
  onMapDrag: () => void;
  onSelectBranch: (idx: number) => void;
}

const EMPTY_FC = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });

function drawArrowIcon(color: string): ImageData {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(24, 4);
  ctx.quadraticCurveTo(31, 14, 41, 42);
  ctx.quadraticCurveTo(33, 38, 24, 34);
  ctx.quadraticCurveTo(15, 38, 7, 42);
  ctx.quadraticCurveTo(17, 14, 24, 4);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = 'rgba(3, 7, 18, 0.9)';
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

/** Downsamples discovered station coords into ~0.4° spatial cells for fast 60fps fog cutouts. */
function buildFogCells(sim: GameSimulation): Array<{ lat: number; lon: number }> {
  const cells = new Map<string, { lat: number; lon: number }>();
  for (const idx of sim.discoveredStations) {
    const st = sim.graph.stations[idx];
    if (!st) continue;
    const key = `${Math.round(st[2] * 2.5)}:${Math.round(st[3] * 2.5)}`;
    if (!cells.has(key)) cells.set(key, { lat: st[2], lon: st[3] });
  }
  return Array.from(cells.values());
}

/** Build the crisp SVG HTML for the player's locomotive marker + headlight cone. */
function locoMarkerHtml(color: string, accent: string, signal: 'green' | 'yellow' | 'red', speedKmh: number): string {
  const ringColor = signal === 'red' ? '#f87171' : signal === 'yellow' ? '#fbbf24' : accent;
  const beamOpacity = Math.min(0.42, 0.16 + Math.abs(speedKmh) / 360);
  return `
    <div class="rr-loco-wrap">
      <div class="rr-loco-pulse" style="border-color:${ringColor}"></div>
      <div class="rr-loco-rot" data-rot>
        <div class="rr-headlight" style="opacity:${beamOpacity.toFixed(2)}"></div>
        <svg viewBox="0 0 36 48" width="32" height="42" class="rr-loco-svg" aria-hidden="true">
          <defs>
            <linearGradient id="rrBody" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="${color}"/>
              <stop offset="50%" stop-color="${accent}"/>
              <stop offset="100%" stop-color="${color}"/>
            </linearGradient>
          </defs>
          <!-- Outer shadow / chassis -->
          <rect x="6" y="4" width="24" height="40" rx="8" fill="#05070d" opacity="0.9"/>
          <!-- Locomotive body -->
          <rect x="8.5" y="6.5" width="19" height="35" rx="6.5" fill="url(#rrBody)" stroke="#05070d" stroke-width="1.6"/>
          <!-- Windshield visor -->
          <path d="M11.5 14 Q18 9.5 24.5 14 L23 19 Q18 16.5 13 19 Z" fill="#0f172a" opacity="0.92"/>
          <!-- Center livery stripe -->
          <rect x="15.5" y="21" width="5" height="14" rx="2" fill="rgba(255,255,255,0.45)"/>
          <!-- Twin headlamps -->
          <circle cx="13.5" cy="9.5" r="2" fill="#fef08a"/>
          <circle cx="22.5" cy="9.5" r="2" fill="#fef08a"/>
          <!-- Pantograph bar -->
          <rect x="11.5" y="26" width="13" height="2" rx="1" fill="#0b1020" opacity="0.8"/>
        </svg>
      </div>
    </div>
  `;
}

export function GameMapView({
  sim,
  hud,
  trafficSnapshot,
  basemap,
  viewMode,
  follow,
  apiRef,
  onMapDrag,
  onSelectBranch,
}: GameMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const locoMarkerRef = useRef<Marker | null>(null);
  const destMarkerRef = useRef<Marker | null>(null);
  const locoStyleKeyRef = useRef('');
  const fogCellsRef = useRef<Array<{ lat: number; lon: number }>>([]);
  const fogVersionRef = useRef(-1);
  const readyRef = useRef(false);
  const prevViewModeRef = useRef<CameraViewMode>(viewMode);
  const smoothedBearingRef = useRef<number>(hud.bearing);

  const followRef = useRef(follow);
  followRef.current = follow;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const onMapDragRef = useRef(onMapDrag);
  onMapDragRef.current = onMapDrag;
  const onSelectBranchRef = useRef(onSelectBranch);
  onSelectBranchRef.current = onSelectBranch;
  const simRef = useRef(sim);
  simRef.current = sim;
  const hudRef = useRef(hud);
  hudRef.current = hud;

  // Draw feathered Fog-of-War overlay directly onto the synchronized overlay canvas (2D map only).
  const drawFog = () => {
    const map = mapRef.current;
    const canvas = fogCanvasRef.current;
    if (!map || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (viewModeRef.current !== 'map') {
      ctx.restore();
      return;
    }

    const currentSim = simRef.current;
    if (fogVersionRef.current !== currentSim.discoveryVersion) {
      fogCellsRef.current = buildFogCells(currentSim);
      fogVersionRef.current = currentSim.discoveryVersion;
    }

    // Soft atmospheric shroud over unexplored India
    ctx.fillStyle = basemapRef.current === 'dark' ? 'rgba(3, 6, 15, 0.56)' : 'rgba(15, 23, 42, 0.30)';
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Convert km radius into approximate CSS pixels at current latitude/zoom
    const centerLat = map.getCenter().lat;
    const metersPerPx =
      (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, map.getZoom());
    const pxPerKm = 1000 / Math.max(1, metersPerPx);

    ctx.globalCompositeOperation = 'destination-out';

    // Punch feathered cutouts for every discovered spatial cell
    const cellRadiusPx = Math.max(18, Math.min(240, 74 * pxPerKm));
    for (const c of fogCellsRef.current) {
      const p = map.project([c.lon, c.lat]);
      if (p.x < -cellRadiusPx || p.x > rect.width + cellRadiusPx || p.y < -cellRadiusPx || p.y > rect.height + cellRadiusPx) {
        continue;
      }
      const g = ctx.createRadialGradient(p.x, p.y, cellRadiusPx * 0.25, p.x, p.y, cellRadiusPx);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.62, 'rgba(0,0,0,0.85)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, cellRadiusPx, 0, Math.PI * 2);
      ctx.fill();
    }

    // Punch bright live vision cutout around the player locomotive
    const hNow = hudRef.current;
    const pp = map.project([hNow.lon, hNow.lat]);
    const liveR = Math.max(54, Math.min(360, hNow.radarRadiusKm * 1.15 * pxPerKm));
    const pg = ctx.createRadialGradient(pp.x, pp.y, liveR * 0.28, pp.x, pp.y, liveR);
    pg.addColorStop(0, 'rgba(0,0,0,1)');
    pg.addColorStop(0.7, 'rgba(0,0,0,0.92)');
    pg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(pp.x, pp.y, liveR, 0, Math.PI * 2);
    ctx.fill();

    // Also peek destination beacon if a contract is active
    if (hNow.activeContract) {
      const dst = currentSim.graph.stations[hNow.activeContract.toIdx];
      if (dst) {
        const dp = map.project([dst[3], dst[2]]);
        const dr = Math.max(36, Math.min(180, 56 * pxPerKm));
        const dg = ctx.createRadialGradient(dp.x, dp.y, dr * 0.2, dp.x, dp.y, dr);
        dg.addColorStop(0, 'rgba(0,0,0,0.95)');
        dg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = dg;
        ctx.beginPath();
        ctx.arc(dp.x, dp.y, dr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  };

  // ---- Initialize MapLibre once ----
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const base = BASEMAPS[basemapRef.current];
    const startPos = simRef.current.getPosition();

    const style = {
      version: 8,
      sources: {
        base: { type: 'raster', tiles: base.tiles, tileSize: 256, maxzoom: base.maxzoom },
        overlay: { type: 'raster', tiles: base.overlayTiles, tileSize: 256, maxzoom: base.maxzoom },
      },
      layers: [
        {
          id: 'base',
          type: 'raster',
          source: 'base',
          paint: {
            'raster-brightness-max': base.raster.brightnessMax,
            'raster-contrast': base.raster.contrast,
            'raster-saturation': base.raster.saturation,
            'raster-hue-rotate': base.raster.hueRotate,
          },
        },
        {
          id: 'base-overlay',
          type: 'raster',
          source: 'overlay',
          paint: {
            'raster-opacity': 0.9,
            'raster-brightness-max': base.overlayBrightnessMax,
          },
        },
      ],
    } as unknown as MapOptions['style'];

    const map = new MlMap({
      container,
      style,
      center: [startPos.lon, startPos.lat],
      zoom: 7.9,
      minZoom: 3.6,
      maxZoom: 13.5,
      maxPitch: 76,
      attributionControl: false,
      dragRotate: true,
      pitchWithRotate: true,
      touchPitch: false,
      renderWorldCopies: false,
    });
    mapRef.current = map;

    map.on('dragstart', () => onMapDragRef.current());
    map.on('move', drawFog);
    map.on('resize', drawFog);

    map.on('load', () => {
      for (const cat of CATEGORIES) {
        try {
          map.addImage(`rr-arrow-${cat.key}`, drawArrowIcon(cat.color));
        } catch {
          /* ignore duplicate */
        }
      }

      // Full Indian Railways track network
      map.addSource('rr-tracks', { type: 'geojson', data: simRef.current.graph.trackGeoJson });
      map.addLayer({
        id: 'rr-tracks',
        type: 'line',
        source: 'rr-tracks',
        paint: {
          'line-color': basemapRef.current === 'dark' ? '#38bdf8' : '#0f766e',
          'line-opacity': [
            'match',
            ['get', 'w'],
            2, 0.34,
            1, 0.22,
            0.13,
          ],
          'line-width': [
            'interpolate', ['linear'], ['zoom'],
            4, ['match', ['get', 'w'], 2, 1.0, 0.55],
            9, ['match', ['get', 'w'], 2, 2.2, 1, 1.4, 0.9],
          ],
        },
      });

      // Active contract GPS path
      map.addSource('rr-gps', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'rr-gps-glow',
        type: 'line',
        source: 'rr-gps',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#34d399',
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 8, 9, 14],
          'line-opacity': 0.24,
          'line-blur': 4,
        },
      });
      map.addLayer({
        id: 'rr-gps-line',
        type: 'line',
        source: 'rr-gps',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#34d399',
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2.4, 9, 3.8],
          'line-dasharray': [2.2, 1.6],
          'line-opacity': 0.95,
        },
      });

      // Upcoming junction branches (clickable!)
      map.addSource('rr-branches', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'rr-branches-line',
        type: 'line',
        source: 'rr-branches',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['case', ['get', 'selected'], '#fbbf24', ['get', 'onGps'], '#34d399', '#94a3b8'],
          'line-width': ['case', ['get', 'selected'], 5.2, 3.0],
          'line-opacity': ['case', ['get', 'selected'], 0.96, 0.5],
        },
      });

      // Clickable branch endpoint markers
      map.addSource('rr-branch-pts', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'rr-branch-pts',
        type: 'circle',
        source: 'rr-branch-pts',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 7, 5],
          'circle-color': ['case', ['get', 'selected'], '#fbbf24', '#1e293b'],
          'circle-stroke-color': ['case', ['get', 'selected'], '#05070d', '#94a3b8'],
          'circle-stroke-width': 2,
          'circle-opacity': 0.95,
        },
      });

      // Station nodes
      map.addSource('rr-stations', { type: 'geojson', data: simRef.current.graph.stationGeoJson });
      map.addLayer({
        id: 'rr-stations-hubs',
        type: 'circle',
        source: 'rr-stations',
        minzoom: 4.5,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            4.5, ['match', ['get', 'hub'], 2, 3.2, 1, 1.4, 0],
            8, ['match', ['get', 'hub'], 2, 5.5, 1, 3.0, 1.5],
            11, ['match', ['get', 'hub'], 2, 7.0, 1, 4.2, 2.4],
          ],
          'circle-color': ['match', ['get', 'hub'], 2, '#f8fafc', 1, '#7dd3fc', '#64748b'],
          'circle-stroke-color': '#05070d',
          'circle-stroke-width': 1.2,
          'circle-opacity': ['match', ['get', 'hub'], 2, 0.92, 1, 0.65, 0.42],
        },
      });

      // AI traffic trains from radar.json
      map.addSource('rr-traffic', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'rr-traffic-layer',
        type: 'symbol',
        source: 'rr-traffic',
        layout: {
          'icon-image': ['concat', 'rr-arrow-', ['get', 'cat']],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.28, 7, 0.42, 10, 0.56],
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-opacity': 0.85,
        },
      });

      // Traffic hazard rings
      map.addSource('rr-hazards', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'rr-hazards-ring',
        type: 'circle',
        source: 'rr-hazards',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 10, 10, 22],
          'circle-color': 'rgba(239,68,68,0.16)',
          'circle-stroke-color': ['case', ['==', ['get', 'level'], 'danger'], '#ef4444', '#fbbf24'],
          'circle-stroke-width': 2.2,
        },
      });

      // Interactive branch clicking
      map.on('click', 'rr-branch-pts', (e) => {
        const feat = e.features?.[0];
        if (!feat) return;
        const idx = Number(feat.properties?.idx);
        if (Number.isFinite(idx)) onSelectBranchRef.current(idx);
      });
      map.on('mouseenter', 'rr-branch-pts', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'rr-branch-pts', () => { map.getCanvas().style.cursor = ''; });

      // Player locomotive DOM marker
      const el = document.createElement('div');
      el.innerHTML = locoMarkerHtml(
        hudRef.current.loco.color,
        hudRef.current.loco.accent,
        hudRef.current.signal,
        hudRef.current.speedKmh,
      );
      locoStyleKeyRef.current = `${hudRef.current.loco.id}:${hudRef.current.signal}`;
      const marker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([startPos.lon, startPos.lat])
        .addTo(map);
      locoMarkerRef.current = marker;

      readyRef.current = true;
      drawFog();
    });

    apiRef.current = {
      zoomIn: () => map.zoomIn({ duration: 240 }),
      zoomOut: () => map.zoomOut({ duration: 240 }),
      focusPlayer: () => {
        const p = simRef.current.getPosition();
        const mode = viewModeRef.current;
        if (mode === 'chase' || mode === 'cockpit') {
          map.flyTo({
            center: [p.lon, p.lat],
            zoom: mode === 'cockpit' ? 10.9 : 10.0,
            pitch: mode === 'cockpit' ? 74 : 66,
            bearing: hudRef.current.bearing,
            duration: 650,
          });
        } else {
          map.flyTo({
            center: [p.lon, p.lat],
            zoom: Math.max(map.getZoom(), 8.0),
            pitch: 0,
            bearing: 0,
            duration: 650,
          });
        }
      },
      viewWorld: () => {
        map.easeTo({ pitch: 0, bearing: 0, duration: 300 });
        map.fitBounds(
          [
            [67.8, 6.8],
            [97.4, 35.5],
          ],
          { padding: { top: 80, bottom: 130, left: 40, right: 40 }, duration: 750 },
        );
      },
    };

    return () => {
      readyRef.current = false;
      apiRef.current = null;
      locoMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ---- Switch basemap skin dynamically ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const base = BASEMAPS[basemap];
    try {
      (map.getSource('base') as RasterTileSource | undefined)?.setTiles(base.tiles);
      (map.getSource('overlay') as RasterTileSource | undefined)?.setTiles(base.overlayTiles);
      map.setPaintProperty('base', 'raster-brightness-max', base.raster.brightnessMax);
      map.setPaintProperty('base', 'raster-contrast', base.raster.contrast);
      map.setPaintProperty('base', 'raster-saturation', base.raster.saturation);
      map.setPaintProperty('base-overlay', 'raster-brightness-max', base.overlayBrightnessMax);
      map.setPaintProperty('rr-tracks', 'line-color', basemap === 'dark' ? '#38bdf8' : '#0f766e');
    } catch {
      /* ignore before style ready */
    }
    drawFog();
  }, [basemap]);

  // ---- Update player marker, junction branches, GPS route & camera ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const modeChanged = prevViewModeRef.current !== viewMode;
    prevViewModeRef.current = viewMode;

    // Shortest-angle bearing smoothing for silky 3D camera rotation
    const rawDiff = ((hud.bearing - smoothedBearingRef.current + 540) % 360) - 180;
    smoothedBearingRef.current += modeChanged ? rawDiff : rawDiff * 0.25;

    // Update locomotive marker position & screen-relative rotation
    const marker = locoMarkerRef.current;
    if (marker) {
      marker.setLngLat([hud.lon, hud.lat]);
      const el = marker.getElement();
      el.style.opacity = viewMode === 'cockpit' || viewMode === 'fpv' ? '0' : '1';
      const key = `${hud.loco.id}:${hud.signal}`;
      if (locoStyleKeyRef.current !== key) {
        el.innerHTML = locoMarkerHtml(hud.loco.color, hud.loco.accent, hud.signal, hud.speedKmh);
        locoStyleKeyRef.current = key;
      }
      const rot = el.querySelector<HTMLElement>('[data-rot]');
      const screenRot = viewMode === 'chase' || viewMode === 'cockpit' ? hud.bearing - map.getBearing() : hud.bearing;
      if (rot) rot.style.transform = `rotate(${screenRot}deg)`;
      const hl = el.querySelector<HTMLElement>('.rr-headlight');
      if (hl) hl.style.opacity = String(Math.min(0.45, 0.16 + Math.abs(hud.speedKmh) / 300).toFixed(2));
    }

    // Smooth camera follow / view mode transition
    if (viewMode !== 'fpv' && (followRef.current || modeChanged)) {
      if (viewMode === 'chase' || viewMode === 'cockpit') {
        const rad = (smoothedBearingRef.current * Math.PI) / 180;
        // Look ahead along the track so you see the corridor and oncoming AI trains
        const lookKm = viewMode === 'cockpit' ? 3.2 : 4.2;
        const dLat = (Math.cos(rad) * lookKm) / 111;
        const dLon = (Math.sin(rad) * lookKm) / (Math.max(0.4, Math.cos((hud.lat * Math.PI) / 180)) * 111);
        map.easeTo({
          center: [hud.lon + dLon, hud.lat + dLat],
          zoom: modeChanged ? (viewMode === 'cockpit' ? 10.9 : 10.0) : map.getZoom(),
          pitch: viewMode === 'cockpit' ? 74 : 66,
          bearing: smoothedBearingRef.current,
          duration: modeChanged ? 650 : 120,
          easing: (t) => t,
        });
      } else {
        map.easeTo({
          center: [hud.lon, hud.lat],
          zoom: modeChanged ? Math.min(Math.max(map.getZoom(), 7.4), 9.0) : map.getZoom(),
          pitch: 0,
          bearing: 0,
          duration: modeChanged ? 550 : 110,
          easing: (t) => t,
        });
      }
    }

    // Update active contract GPS route
    const gpsSrc = map.getSource('rr-gps') as GeoJSONSource | undefined;
    if (gpsSrc) {
      if (hud.activeContract && hud.remainingGpsPath.length >= 2) {
        const coords: [number, number][] = [[hud.lon, hud.lat]];
        const rest = sim.graph.pathCoords(hud.remainingGpsPath);
        for (const c of rest) coords.push(c);
        gpsSrc.setData({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }],
        });
      } else {
        gpsSrc.setData(EMPTY_FC());
      }
    }

    // Destination beacon marker
    if (hud.activeContract) {
      const dst = sim.graph.stations[hud.activeContract.toIdx];
      if (dst) {
        if (!destMarkerRef.current) {
          const dEl = document.createElement('div');
          dEl.className = 'rr-dest-marker';
          dEl.innerHTML = `<div class="rr-dest-ring"></div><div class="rr-dest-dot"></div><span class="rr-dest-label">${dst[0]}</span>`;
          destMarkerRef.current = new Marker({ element: dEl, anchor: 'center' })
            .setLngLat([dst[3], dst[2]])
            .addTo(map);
        } else {
          destMarkerRef.current.setLngLat([dst[3], dst[2]]);
          const lbl = destMarkerRef.current.getElement().querySelector('.rr-dest-label');
          if (lbl && lbl.textContent !== dst[0]) lbl.textContent = dst[0];
        }
      }
    } else if (destMarkerRef.current) {
      destMarkerRef.current.remove();
      destMarkerRef.current = null;
    }

    // Update upcoming junction branches
    const branchSrc = map.getSource('rr-branches') as GeoJSONSource | undefined;
    const branchPtSrc = map.getSource('rr-branch-pts') as GeoJSONSource | undefined;
    if (branchSrc && branchPtSrc) {
      const lineFeats: GeoJSON.Feature[] = [];
      const ptFeats: GeoJSON.Feature[] = [];
      hud.branches.forEach((b, idx) => {
        const a = sim.graph.stations[b.edge.from];
        const c = sim.graph.stations[b.edge.to];
        if (!a || !c) return;
        const selected = idx === hud.selectedBranchIndex;
        lineFeats.push({
          type: 'Feature',
          properties: { idx, selected, onGps: b.onGpsPath },
          geometry: { type: 'LineString', coordinates: [[a[3], a[2]], [c[3], c[2]]] },
        });
        ptFeats.push({
          type: 'Feature',
          properties: { idx, selected, onGps: b.onGpsPath },
          geometry: { type: 'Point', coordinates: [c[3], c[2]] },
        });
      });
      branchSrc.setData({ type: 'FeatureCollection', features: lineFeats });
      branchPtSrc.setData({ type: 'FeatureCollection', features: ptFeats });
    }

    // Update traffic hazard rings
    const hzSrc = map.getSource('rr-hazards') as GeoJSONSource | undefined;
    if (hzSrc) {
      hzSrc.setData({
        type: 'FeatureCollection',
        features: hud.nearbyTraffic.map((t) => ({
          type: 'Feature',
          properties: { level: t.level },
          geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
        })),
      });
    }

    drawFog();
  }, [hud, sim, viewMode]);

  // ---- Update live AI traffic trains from RadarEngine ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !trafficSnapshot) return;
    const src = map.getSource('rr-traffic') as GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = [];
    for (let i = 0; i < trafficSnapshot.live.length; i++) {
      const t = trafficSnapshot.live[i];
      features.push({
        type: 'Feature',
        properties: { cat: t.train.catKey, bearing: t.bearing },
        geometry: { type: 'Point', coordinates: [t.lon, t.lat] },
      });
    }
    src.setData({ type: 'FeatureCollection', features });
  }, [trafficSnapshot]);

  const shakeX = hud.screenShake > 0 ? (Math.sin(hud.screenShake * 45) * 6 * hud.screenShake).toFixed(1) : '0';
  const shakeY = hud.screenShake > 0 ? (Math.cos(hud.screenShake * 52) * 5 * hud.screenShake).toFixed(1) : '0';

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{
        opacity: viewMode === 'fpv' ? 0 : 1,
        pointerEvents: viewMode === 'fpv' ? 'none' : 'auto',
        transform: hud.screenShake > 0 ? `translate(${shakeX}px, ${shakeY}px)` : undefined,
      }}
    >
      <div ref={containerRef} className="h-full w-full" />
      <canvas
        ref={fogCanvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
        style={{ opacity: viewMode === 'fpv' ? 0 : 1 }}
      />
      <div className="map-vignette pointer-events-none absolute inset-0" />
      {hud.incidentFlash > 0 && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: 'radial-gradient(ellipse at center, transparent 40%, rgba(239,68,68,0.5) 100%)',
            opacity: hud.incidentFlash,
          }}
        />
      )}
    </div>
  );
}
