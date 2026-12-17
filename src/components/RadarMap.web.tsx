import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Map as MlMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type MapOptions,
  type PaddingOptions,
  type RasterTileSource,
} from 'maplibre-gl';
import { BASEMAPS } from '../core/basemaps';
import { CATEGORIES } from '../core/categories';
import {
  liveRouteCoordinates,
  routeCoordinates,
  travelledCoordinates,
  type LiveTrain,
  type Snapshot,
} from '../core/engine';
import { circlePolygon, round } from '../core/geo';
import type { BasemapKey, DeviceLocationFix } from '../core/types';
import type { RadarMapHandle, RadarMapProps } from './RadarMap.types';

// The worker is copied to public/vendor so Metro doesn't have to resolve MapLibre's
// internal worker URL (same workaround the old Vite build needed).
setWorkerUrl('/vendor/maplibre-gl-worker.mjs');

const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [67.6, 6.2],
  [97.8, 35.9],
];

const EMPTY_FC = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const EMPTY_LINE = (): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { color: '#e879f9', doneColor: '#ffffff' },
  geometry: { type: 'LineString', coordinates: [] },
});

function viewPadding(): PaddingOptions {
  if (typeof window === 'undefined') return { top: 80, bottom: 40, left: 20, right: 20 };
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w >= 1024) return { top: 88, bottom: 56, left: 300, right: 456 };
  const top = Math.min(156, Math.round(h * 0.22));
  const bottom = Math.round(h * 0.7);
  return { top, bottom, left: 14, right: 14 };
}

function initialPadding(): PaddingOptions {
  if (typeof window === 'undefined') return { top: 80, bottom: 40, left: 20, right: 20 };
  const w = window.innerWidth;
  if (w >= 1024) return { top: 86, bottom: 44, left: 308, right: 24 };
  return { top: 166, bottom: 28, left: 12, right: 12 };
}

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
  ctx.beginPath();
  ctx.moveTo(32, 13);
  ctx.lineTo(32, 37);
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

export function RadarMap({
  engine,
  snapshot,
  selectedTrain,
  selectedStationIdx,
  visibleCats,
  basemap,
  follow,
  userFix,
  centerUserNonce,
  mapRef: handleRef,
  onSelectTrain,
  onMapDrag,
}: RadarMapProps) {
  const containerRef = useRef<ComponentRef<typeof View> | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const markerElRef = useRef<HTMLDivElement | null>(null);
  const stationMarkerRef = useRef<Marker | null>(null);
  const flyHoldRef = useRef(0);
  const hadUserFixRef = useRef(false);
  const userFixRef = useRef<DeviceLocationFix | null>(userFix);
  userFixRef.current = userFix;
  const snapshotRef = useRef<Snapshot>(snapshot);
  snapshotRef.current = snapshot;
  const onSelectTrainRef = useRef(onSelectTrain);
  onSelectTrainRef.current = onSelectTrain;
  const onMapDragRef = useRef(onMapDrag);
  onMapDragRef.current = onMapDrag;
  const [ready, setReady] = useState(false);

  const removeSelectedMarker = () => {
    markerRef.current?.remove();
    markerRef.current = null;
    markerElRef.current = null;
  };

  // ---- create the map once ----
  useEffect(() => {
    const raw = containerRef.current as unknown as HTMLElement | null;
    if (!raw) return;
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
      container: raw,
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
      for (const cat of CATEGORIES) {
        try {
          map.addImage(`arrow-${cat.key}`, drawArrowIcon(cat.color));
        } catch {
          /* already exists */
        }
      }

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

      map.on('click', 'trains-arrows', (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === 'string' && id) onSelectTrainRef.current(id);
      });
      map.on('mouseenter', 'trains-arrows', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'trains-arrows', () => {
        map.getCanvas().style.cursor = '';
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

  // ---- imperative handle ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const handle: RadarMapHandle = {
      zoomIn: () => map.zoomIn({ duration: 260 }),
      zoomOut: () => map.zoomOut({ duration: 260 }),
      resetView: () => {
        onMapDragRef.current();
        map.fitBounds(INDIA_BOUNDS, { padding: initialPadding(), duration: 1100, maxZoom: 6.2 });
      },
    };
    handleRef.current = handle;
    return () => {
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [ready, handleRef]);

  // ---- per-second train positions ----
  useEffect(() => {
    if (!ready) return;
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

  // ---- device location layers + first-fix centering ----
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
    const b = BASEMAPS[basemap as BasemapKey];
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
    if (map.getLayer('sel-glow')) map.setPaintProperty('sel-glow', 'line-opacity', b.glowOpacity);
  }, [basemap, ready]);

  // ---- selection: full route + fly to ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const routeSrc = map.getSource('sel-route') as GeoJSONSource | undefined;
    const stopsSrc = map.getSource('sel-stops') as GeoJSONSource | undefined;
    const doneSrc = map.getSource('sel-done') as GeoJSONSource | undefined;
    const glowSrc = map.getSource('sel-glow') as GeoJSONSource | undefined;
    removeSelectedMarker();

    if (!selectedTrain) {
      void routeSrc?.setData(EMPTY_LINE());
      void glowSrc?.setData(EMPTY_LINE());
      void stopsSrc?.setData(EMPTY_FC());
      void doneSrc?.setData(EMPTY_LINE());
      return;
    }

    const color = selectedTrain.catColor;
    const selLive = snapshotRef.current?.byId.get(selectedTrain.id);
    const coords = selLive?.route
      ? liveRouteCoordinates(engine, selLive.route)
      : routeCoordinates(engine, selectedTrain);
    const line: GeoJSON.Feature = {
      type: 'Feature',
      properties: { color },
      geometry: { type: 'LineString', coordinates: coords },
    };
    void routeSrc?.setData(line);
    void glowSrc?.setData(line);
    void doneSrc?.setData(EMPTY_LINE());
    void stopsSrc?.setData({
      type: 'FeatureCollection',
      features: coords.map((c) => ({
        type: 'Feature' as const,
        properties: { color },
        geometry: { type: 'Point' as const, coordinates: c },
      })),
    });

    const live = snapshotRef.current?.byId.get(selectedTrain.id);
    flyHoldRef.current = performance.now() + 1550;
    if (live) {
      map.flyTo({
        center: [live.lon, live.lat],
        zoom: Math.max(map.getZoom(), 7.3),
        padding: viewPadding(),
        duration: 1400,
        essential: true,
      });
    } else {
      const origin = engine.stations[selectedTrain.sourceStation];
      map.flyTo({
        center: [origin[3], origin[2]],
        zoom: Math.max(map.getZoom(), 6.4),
        padding: viewPadding(),
        duration: 1400,
        essential: true,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTrain?.id, ready]);

  // ---- station marker + fly to ----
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
    stationMarkerRef.current = new Marker({ element: el, anchor: 'center' })
      .setLngLat([station[3], station[2]])
      .addTo(map);
    map.flyTo({
      center: [station[3], station[2]],
      zoom: Math.max(map.getZoom(), 8.2),
      padding: viewPadding(),
      duration: 1300,
      essential: true,
    });
  }, [selectedStationIdx, ready, engine]);

  // ---- per tick: travelled line, selected marker, follow camera ----
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const doneSrc = map.getSource('sel-done') as GeoJSONSource | undefined;
    const live: LiveTrain | null = selectedTrain ? (snapshot.byId.get(selectedTrain.id) ?? null) : null;
    if (!selectedTrain || !live) {
      void doneSrc?.setData(EMPTY_LINE());
      removeSelectedMarker();
      return;
    }
    const coords = travelledCoordinates(engine, live);
    const safeCoords: [number, number][] =
      coords.length >= 2 ? coords : [[live.lon, live.lat], [live.lon, live.lat]];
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
    markerRef.current.setLngLat([live.lon, live.lat]);
    markerRef.current.setRotation(live.bearing);
    markerElRef.current?.style.setProperty('--sm-color', selectedTrain.catColor);
    if (follow && performance.now() >= flyHoldRef.current) {
      map.easeTo({ center: [live.lon, live.lat], padding: viewPadding(), duration: 940, essential: true });
    }
  }, [snapshot, selectedTrain, follow, ready, basemap, engine]);

  return <View ref={containerRef} style={styles.container} />;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#05070d' },
});
