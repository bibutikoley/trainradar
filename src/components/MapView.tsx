import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MlMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type MapGeoJSONFeature,
  type MapMouseEvent,
  type MapOptions,
  type PaddingOptions,
  type RasterTileSource,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { BASEMAPS } from '../lib/basemaps';
import { CATEGORIES } from '../lib/categories';
import {
  liveRouteCoordinates,
  routeCoordinates,
  travelledCoordinates,
  type RadarEngine,
  type Snapshot,
  type TrainRuntime,
} from '../lib/engine';
import { formatDelayMinutes, formatEta } from '../lib/format';
import { circlePolygon, round } from '../lib/geo';
import type { BasemapKey, DeviceLocationFix } from '../lib/types';

export interface MapApi {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
}

interface MapViewProps {
  engine: RadarEngine;
  snapshot: Snapshot | null;
  selectedTrain: TrainRuntime | null;
  selectedStationIdx: number | null;
  visibleCats: Set<number>;
  basemap: BasemapKey;
  follow: boolean;
  /** Opt-in device location fix (null when location sharing is off). */
  userFix: DeviceLocationFix | null;
  /** Increment to fly the camera to the user's device location. */
  centerUserNonce: number;
  apiRef: React.MutableRefObject<MapApi | null>;
  onSelectTrain: (id: string) => void;
  onMapDrag: () => void;
}

// MapLibre's default worker URL is resolved relative to its own module, which breaks
// inside Vite's dependency pre-bundle and hashed production chunks. Point it at the
// worker file Vite serves/emits for us instead.
setWorkerUrl(maplibreWorkerUrl);

const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [67.6, 6.2],
  [97.8, 35.9],
];
/** Closer follow camera used for the satellite basemap to show the train's surroundings. */
const SATELLITE_FOLLOW_ZOOM = 11.8;
const SATELLITE_FOLLOW_PITCH = 38;

const EMPTY_FC = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const EMPTY_LINE = (): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { color: '#e879f9', doneColor: '#ffffff' },
  geometry: { type: 'LineString', coordinates: [] },
});

/** Padding that keeps camera targets clear of the header, filters and drawer. */
function viewPadding(): PaddingOptions {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w >= 1024) return { top: 88, bottom: 56, left: 300, right: 456 };
  // Mobile: keep the selected train/station in the strip between the header + category
  // chips on top and the bottom sheet (max 68vh) below.
  const top = Math.min(156, Math.round(h * 0.22));
  const bottom = Math.round(h * 0.7);
  return { top, bottom, left: 14, right: 14 };
}

function initialPadding(): PaddingOptions {
  const w = window.innerWidth;
  if (w >= 1024) return { top: 86, bottom: 44, left: 308, right: 24 };
  return { top: 166, bottom: 28, left: 12, right: 12 };
}

/** Draws a north-pointing dart used for train markers; rotated on the map by bearing. */
function drawArrowIcon(color: string): ImageData {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(32, 4);
  ctx.quadraticCurveTo(41, 18, 55, 57);
  ctx.quadraticCurveTo(44, 52, 32, 46);
  ctx.quadraticCurveTo(20, 52, 9, 57);
  ctx.quadraticCurveTo(23, 18, 32, 4);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = 'rgba(3, 7, 18, 0.92)';
  ctx.stroke();
  // subtle spine highlight
  ctx.beginPath();
  ctx.moveTo(32, 13);
  ctx.lineTo(32, 37);
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

interface HoverState {
  id: string;
  x: number;
  y: number;
}

export function MapView({
  engine,
  snapshot,
  selectedTrain,
  selectedStationIdx,
  visibleCats,
  basemap,
  follow,
  userFix,
  centerUserNonce,
  apiRef,
  onSelectTrain,
  onMapDrag,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const markerElRef = useRef<HTMLDivElement | null>(null);
  const stationMarkerRef = useRef<Marker | null>(null);
  /** Timestamp (performance.now) until which per-tick follow eases must not interrupt a selection flyTo. */
  const flyHoldRef = useRef(0);
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<HoverState | null>(null);

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const onSelectTrainRef = useRef(onSelectTrain);
  onSelectTrainRef.current = onSelectTrain;
  const onMapDragRef = useRef(onMapDrag);
  onMapDragRef.current = onMapDrag;
  const userFixRef = useRef<DeviceLocationFix | null>(userFix);
  userFixRef.current = userFix;
  const hadUserFixRef = useRef(false);
  const basemapRef = useRef<BasemapKey>(basemap);
  basemapRef.current = basemap;

  const removeSelectedMarker = () => {
    markerRef.current?.remove();
    markerRef.current = null;
    markerElRef.current = null;
  };

  // ---- create the map once ----
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const base = BASEMAPS.dark;
    const style = {
      version: 8,
      sources: {
        base: {
          type: 'raster',
          tiles: base.tiles,
          tileSize: 256,
          maxzoom: base.maxzoom,
        },
        overlay: {
          type: 'raster',
          tiles: base.overlayTiles,
          tileSize: 256,
          maxzoom: base.maxzoom,
        },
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
            'raster-opacity': 1,
            'raster-brightness-max': base.overlayBrightnessMax,
          },
        },
      ],
    } as unknown as MapOptions['style'];

    const map = new MlMap({
      container,
      style,
      center: [79.0, 22.6],
      zoom: 4.5,
      minZoom: 3.4,
      maxZoom: 15,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      renderWorldCopies: false,
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();

    map.on('load', () => {
      // Arrow sprites per category.
      for (const cat of CATEGORIES) {
        try {
          map.addImage(`arrow-${cat.key}`, drawArrowIcon(cat.color));
        } catch {
          /* image already exists (hot reload) */
        }
      }

      // ---- selected route & stops (below train arrows) ----
      map.addSource('sel-glow', { type: 'geojson', data: EMPTY_LINE() });
      map.addLayer({
        id: 'sel-glow',
        type: 'line',
        source: 'sel-glow',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 3.5, 8, 8, 12, 12, 18],
          'line-opacity': BASEMAPS.dark.glowOpacity,
          'line-blur': 4,
        },
      });

      map.addSource('sel-route', { type: 'geojson', data: EMPTY_LINE() });
      map.addLayer({
        id: 'sel-route',
        type: 'line',
        source: 'sel-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 3.5, 1.4, 8, 2.2, 12, 3.2],
          'line-opacity': 0.62,
          'line-dasharray': [1.4, 1.7],
        },
      });

      map.addSource('sel-stops', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'sel-stops',
        type: 'circle',
        source: 'sel-stops',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 3.5, 1.5, 8, 2.3, 12, 3.6],
          'circle-color': ['get', 'color'],
          'circle-opacity': 0.95,
          'circle-stroke-width': 1.2,
          'circle-stroke-color': '#060a14',
        },
      });

      map.addSource('sel-done', { type: 'geojson', data: EMPTY_LINE() });
      map.addLayer({
        id: 'sel-done',
        type: 'line',
        source: 'sel-done',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'doneColor'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 3.5, 1.6, 8, 2.8, 12, 4.4],
          'line-opacity': 0.95,
        },
      });

      // ---- all running trains ----
      map.addSource('trains', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'trains-arrows',
        type: 'symbol',
        source: 'trains',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5, 0.15,
            5, 0.2,
            6.5, 0.275,
            8, 0.37,
            10, 0.49,
            12, 0.61,
            14, 0.72,
          ],
        },
        paint: {
          'icon-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 7, 1],
        },
      });

      // ---- opt-in device location (blue dot + accuracy circle) ----
      map.addSource('user-accuracy', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'user-accuracy-fill',
        type: 'fill',
        source: 'user-accuracy',
        paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0.1 },
      });
      map.addLayer({
        id: 'user-accuracy-line',
        type: 'line',
        source: 'user-accuracy',
        paint: { 'line-color': '#38bdf8', 'line-opacity': 0.4, 'line-width': 1.2 },
      });
      map.addSource('user-dot', { type: 'geojson', data: EMPTY_FC() });
      map.addLayer({
        id: 'user-dot-glow',
        type: 'circle',
        source: 'user-dot',
        paint: { 'circle-radius': 16, 'circle-color': '#38bdf8', 'circle-opacity': 0.18 },
      });
      map.addLayer({
        id: 'user-dot',
        type: 'circle',
        source: 'user-dot',
        paint: {
          'circle-radius': 6,
          'circle-color': '#38bdf8',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#ffffff',
        },
      });

      // ---- interactions ----
      map.on('click', 'trains-arrows', (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === 'string' && id) onSelectTrainRef.current(id);
      });
      map.on('mouseenter', 'trains-arrows', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'trains-arrows', () => {
        map.getCanvas().style.cursor = '';
        setHover(null);
      });
      map.on('mousemove', 'trains-arrows', (e: MapMouseEvent & { features?: MapGeoJSONFeature[] }) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id !== 'string') return;
        setHover({ id, x: e.point.x, y: e.point.y });
      });
      map.on('dragstart', () => onMapDragRef.current());

      map.fitBounds(INDIA_BOUNDS, { padding: initialPadding(), duration: 0, maxZoom: 6.2 });
      setReady(true);
    });

    return () => {
      removeSelectedMarker();
      stationMarkerRef.current?.remove();
      stationMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // ---- expose imperative map controls ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    apiRef.current = {
      zoomIn: () => map.zoomIn({ duration: 260 }),
      zoomOut: () => map.zoomOut({ duration: 260 }),
      resetView: () => {
        onMapDragRef.current();
        // Reset orientation first so leaving satellite follow doesn't keep the tilt.
        map.easeTo({ pitch: 0, bearing: 0, duration: 0 });
        map.fitBounds(INDIA_BOUNDS, { padding: initialPadding(), duration: 1100, maxZoom: 6.2 });
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [ready, apiRef]);

  // ---- per-second train positions ----
  useEffect(() => {
    if (!ready || !snapshot) return;
    const map = mapRef.current;
    if (!map) return;
    const source = map.getSource('trains') as GeoJSONSource | undefined;
    if (!source) return;

    const features: GeoJSON.Feature[] = [];
    for (const live of snapshot.live) {
      if (!visibleCats.has(live.train.cat)) continue;
      features.push({
        type: 'Feature',
        properties: {
          id: live.train.id,
          icon: `arrow-${live.train.catKey}`,
          bearing: Math.round(live.bearing * 10) / 10,
        },
        geometry: { type: 'Point', coordinates: [round(live.lon, 5), round(live.lat, 5)] },
      });
    }
    void source.setData({ type: 'FeatureCollection', features });
  }, [snapshot, visibleCats, ready]);

  // ---- opt-in device location layers + auto-center on first fix ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const accSrc = map.getSource('user-accuracy') as GeoJSONSource | undefined;
    const dotSrc = map.getSource('user-dot') as GeoJSONSource | undefined;
    if (!accSrc || !dotSrc) return;
    if (!userFix) {
      hadUserFixRef.current = false;
      void accSrc.setData(EMPTY_FC());
      void dotSrc.setData(EMPTY_FC());
      return;
    }
    const radiusKm = Math.max(0.02, Math.min(80, userFix.accuracyM / 1000));
    const ring = circlePolygon(userFix.lat, userFix.lon, radiusKm);
    void accSrc.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ring] },
    } as GeoJSON.Feature);
    void dotSrc.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [round(userFix.lon, 5), round(userFix.lat, 5)] },
    } as GeoJSON.Feature);
    if (!hadUserFixRef.current) {
      hadUserFixRef.current = true;
      map.flyTo({
        center: [userFix.lon, userFix.lat],
        zoom: Math.max(map.getZoom(), 9.8),
        padding: viewPadding(),
        duration: 1300,
        essential: true,
      });
    }
  }, [ready, userFix]);

  useEffect(() => {
    if (!ready || centerUserNonce === 0) return;
    const map = mapRef.current;
    const f = userFixRef.current;
    if (!map || !f) return;
    map.flyTo({
      center: [f.lon, f.lat],
      zoom: Math.max(map.getZoom(), 10),
      padding: viewPadding(),
      duration: 1100,
      essential: true,
    });
  }, [centerUserNonce, ready]);

  // ---- basemap switching ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const b = BASEMAPS[basemap];
    const source = map.getSource('base') as RasterTileSource | undefined;
    source?.setTiles(b.tiles);
    const overlay = map.getSource('overlay') as RasterTileSource | undefined;
    overlay?.setTiles(b.overlayTiles);
    map.setPaintProperty('base', 'raster-brightness-max', b.raster.brightnessMax);
    map.setPaintProperty('base', 'raster-contrast', b.raster.contrast);
    map.setPaintProperty('base', 'raster-saturation', b.raster.saturation);
    map.setPaintProperty('base', 'raster-hue-rotate', b.raster.hueRotate);
    map.setPaintProperty('base-overlay', 'raster-opacity', b.overlayTiles.length ? 1 : 0);
    map.setPaintProperty('base-overlay', 'raster-brightness-max', b.overlayBrightnessMax);
    if (map.getLayer('sel-glow')) {
      map.setPaintProperty('sel-glow', 'line-opacity', b.glowOpacity);
    }
  }, [basemap, ready]);

  const selectedLive = selectedTrain && snapshot ? snapshot.byId.get(selectedTrain.id) ?? null : null;
  const selectedLiveRoute = selectedLive?.route ?? null;

  // ---- selection: full route + fly to ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    setHover(null);
    removeSelectedMarker();

    if (!selectedTrain) return;

    const live = snapshotRef.current?.byId.get(selectedTrain.id);
    const satellite = basemapRef.current === 'satellite';
    flyHoldRef.current = performance.now() + 1550;
    if (live) {
      map.flyTo({
        center: [live.lon, live.lat],
        zoom: Math.max(map.getZoom(), satellite ? SATELLITE_FOLLOW_ZOOM : 7.3),
        pitch: satellite ? SATELLITE_FOLLOW_PITCH : 0,
        padding: viewPadding(),
        duration: 1400,
        essential: true,
      });
    } else {
      const origin = engine.stations[selectedTrain.sourceStation];
      map.flyTo({
        center: [origin[3], origin[2]],
        zoom: Math.max(map.getZoom(), satellite ? SATELLITE_FOLLOW_ZOOM : 6.4),
        pitch: satellite ? SATELLITE_FOLLOW_PITCH : 0,
        padding: viewPadding(),
        duration: 1400,
        essential: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTrain?.id, ready]);

  // ---- basemap switch: satellite follows close with tilt; other maps stay flat ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    if (basemap !== 'satellite') {
      if (map.getPitch() > 0) map.easeTo({ pitch: 0, duration: 600, essential: true });
      return;
    }
    const live = selectedTrain && snapshot ? (snapshot.byId.get(selectedTrain.id) ?? null) : null;
    if (!live || !follow) return;
    flyHoldRef.current = performance.now() + 1550;
    map.easeTo({
      center: [live.lon, live.lat],
      zoom: Math.max(map.getZoom(), SATELLITE_FOLLOW_ZOOM),
      pitch: SATELLITE_FOLLOW_PITCH,
      padding: viewPadding(),
      duration: 1100,
      essential: true,
    });
    // Re-run only on basemap/selection/follow changes, not every 1 s snapshot tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap, selectedTrain?.id, follow, ready]);

  // ---- selection: route & stop geometry ----
  // Re-runs when the selected train's route identity changes (e.g. timetable estimate
  // → live NTES route, or schedules arriving) without re-running the camera flyTo.
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const routeSrc = map.getSource('sel-route') as GeoJSONSource | undefined;
    const stopsSrc = map.getSource('sel-stops') as GeoJSONSource | undefined;
    const doneSrc = map.getSource('sel-done') as GeoJSONSource | undefined;
    const glowSrc = map.getSource('sel-glow') as GeoJSONSource | undefined;

    if (!selectedTrain) {
      void routeSrc?.setData(EMPTY_LINE());
      void glowSrc?.setData(EMPTY_LINE());
      void stopsSrc?.setData(EMPTY_FC());
      void doneSrc?.setData(EMPTY_LINE());
      return;
    }

    const color = selectedTrain.catColor;
    const coords = selectedLiveRoute
      ? liveRouteCoordinates(engine, selectedLiveRoute)
      : routeCoordinates(engine, selectedTrain);
    const line: GeoJSON.Feature = {
      type: 'Feature',
      properties: { color },
      geometry: { type: 'LineString', coordinates: coords },
    };
    void routeSrc?.setData(line);
    void glowSrc?.setData(line);
    void stopsSrc?.setData({
      type: 'FeatureCollection',
      features: coords.map((c) => ({
        type: 'Feature',
        properties: { color },
        geometry: { type: 'Point', coordinates: c },
      })),
    });
  }, [selectedTrain, selectedLiveRoute, engine, ready]);

  // ---- selection: station marker + fly to ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    stationMarkerRef.current?.remove();
    stationMarkerRef.current = null;
    if (selectedStationIdx === null) return;
    const station = engine.stations[selectedStationIdx];
    if (!station) return;
    const el = document.createElement('div');
    el.className = 'station-marker';
    stationMarkerRef.current = new Marker({ element: el, anchor: 'center' }).setLngLat([station[3], station[2]]).addTo(map);
    map.flyTo({
      center: [station[3], station[2]],
      zoom: Math.max(map.getZoom(), 8.2),
      padding: viewPadding(),
      duration: 1300,
      essential: true,
    });
  }, [selectedStationIdx, ready, engine]);

  // ---- per-tick: travelled line, selected marker, follow camera ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const doneSrc = map.getSource('sel-done') as GeoJSONSource | undefined;
    const live = selectedTrain && snapshot ? snapshot.byId.get(selectedTrain.id) ?? null : null;

    if (!selectedTrain || !live) {
      void doneSrc?.setData(EMPTY_LINE());
      removeSelectedMarker();
      return;
    }

    const coords = travelledCoordinates(engine, live);
    const safeCoords: [number, number][] = coords.length >= 2 ? coords : [[live.lon, live.lat], [live.lon, live.lat]];
    void doneSrc?.setData({
      type: 'Feature',
      properties: { doneColor: BASEMAPS[basemap].doneColor },
      geometry: { type: 'LineString', coordinates: safeCoords },
    });

    if (!markerRef.current) {
      const el = document.createElement('div');
      el.className = 'selected-marker';
      el.innerHTML =
        '<span class="sm-ring"></span><span class="sm-ring sm-ring-delay"></span>' +
        '<span class="sm-arrow"><svg viewBox="0 0 24 24"><path d="M12 1.8 L21.2 22 L12 17.4 L2.8 22 Z"/></svg></span>';
      markerElRef.current = el;
      markerRef.current = new Marker({ element: el, rotationAlignment: 'map', anchor: 'center' })
        .setLngLat([live.lon, live.lat])
        .addTo(map);
    }
    const marker = markerRef.current;
    marker.setLngLat([live.lon, live.lat]);
    marker.setRotation(live.bearing);
    markerElRef.current?.style.setProperty('--sm-color', selectedTrain.catColor);

    if (follow && performance.now() >= flyHoldRef.current) {
      map.easeTo({
        center: [live.lon, live.lat],
        padding: viewPadding(),
        pitch: basemap === 'satellite' ? SATELLITE_FOLLOW_PITCH : 0,
        duration: 940,
        essential: true,
      });
    }
  }, [snapshot, selectedTrain, follow, ready, basemap, engine]);

  const hoverLive = snapshot && hover ? snapshot.byId.get(hover.id) ?? null : null;
  const tooltip = useMemo(() => {
    if (!snapshot || !hover || !hoverLive) return null;
    const live = hoverLive;
    const train = live.train;
    const route = live.route;
    const delayMin = live.live?.delayMin ?? null;
    const delayText =
      live.live && delayMin != null ? (delayMin > 0 ? ` · ${formatDelayMinutes(delayMin)} late` : ' · on time') : '';
    if (live.phase === 'halted') {
      const code = route
        ? (route.stops[live.segIndex]?.code ?? '')
        : engine.stations[train.stationIds[live.segIndex]][0];
      const remain =
        live.haltDepAbsMin != null ? live.haltDepAbsMin - snapshot.nowMin : train.dep[live.segIndex] - live.progressMin;
      return `${remain > 0 ? `At ${code} · departs ${formatEta(remain)}` : `At ${code}`}${delayText}`;
    }
    const nextCode = route
      ? (route.stops[live.nextIdx]?.code ?? '')
      : engine.stations[train.stationIds[live.nextIdx]][0];
    return `${Math.round(live.speedKmh)} km/h · next ${nextCode} ${formatEta(live.etaMin)}${delayText}`;
  }, [hover, hoverLive, engine, snapshot]);

  // Keep the tooltip inside the map area not covered by the header, side panels or drawer.
  let tipLeft = 0;
  let tipTop = 0;
  if (hover) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tipW = 300;
    const tipH = 62;
    const leftBound = vw >= 1024 ? 300 : 8;
    const hasDrawer = vw >= 1024 && (selectedTrain !== null || selectedStationIdx !== null);
    const rightBound = hasDrawer ? vw - 450 : vw - 8;
    tipLeft = hover.x + 16;
    if (tipLeft + tipW > rightBound) tipLeft = hover.x - 16 - tipW;
    tipLeft = Math.max(leftBound, Math.min(tipLeft, rightBound - tipW));
    tipTop = hover.y + 18;
    if (tipTop + tipH > vh - 12) tipTop = hover.y - 16 - tipH;
    tipTop = Math.max(84, tipTop);
  }

  return (
    <div className="absolute inset-0">
      {/* MapLibre's own CSS sets position:relative on its container (unlayered, so it beats
          Tailwind utilities); size it via a plain parent instead. */}
      <div ref={containerRef} className="h-full w-full" />
      {basemap === 'dark' && <div className="map-vignette pointer-events-none absolute inset-0 z-[1]" />}
      {hover && hoverLive && tooltip && (
        <div
          className="map-tooltip animate-fade-in"
          style={{ left: tipLeft, top: tipTop }}
        >
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: hoverLive.train.catColor, boxShadow: `0 0 10px ${hoverLive.train.catColor}` }}
            />
            <span className="font-mono text-[11px] text-white/55">{hoverLive.train.id}</span>
            <span className="truncate text-xs font-semibold text-white">{hoverLive.route?.name ?? hoverLive.train.name}</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 pl-4 text-[11px] text-white/60">
            <span>{tooltip}</span>
            {hoverLive.live?.gps ? (
              <span className="shrink-0 rounded border border-sky-400/30 bg-sky-400/10 px-1 py-px text-[7.5px] font-bold uppercase tracking-[0.1em] text-sky-200">
                GPS · device
              </span>
            ) : hoverLive.live ? (
              <span className="shrink-0 rounded border border-emerald-400/25 bg-emerald-400/10 px-1 py-px text-[7.5px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                NTES
              </span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
