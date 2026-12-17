import { useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  Marker,
  type CameraRef,
  type StyleSpecification,
} from '@maplibre/maplibre-react-native';
import { BASEMAPS } from '../core/basemaps';
import {
  liveRouteCoordinates,
  routeCoordinates,
  travelledCoordinates,
  type LiveTrain,
} from '../core/engine';
import { circlePolygon, round } from '../core/geo';
import type { BasemapKey } from '../core/types';
import type { RadarMapHandle, RadarMapProps } from './RadarMap.types';

const EMPTY_FC = (): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features: [] });
const EMPTY_LINE = (): GeoJSON.Feature<GeoJSON.LineString> => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'LineString', coordinates: [] },
});

const INDIA_BOUNDS: [number, number, number, number] = [67.6, 6.2, 97.8, 35.9];

const ARROW_IMAGES = {
  'arrow-premium': require('../../assets/map-arrows/arrow-premium.png'),
  'arrow-superfast': require('../../assets/map-arrows/arrow-superfast.png'),
  'arrow-express': require('../../assets/map-arrows/arrow-express.png'),
  'arrow-passenger': require('../../assets/map-arrows/arrow-passenger.png'),
};

function buildStyle(basemap: BasemapKey): StyleSpecification {
  const b = BASEMAPS[basemap];
  const sources: StyleSpecification['sources'] = {
    base: {
      type: 'raster',
      tiles: b.tiles,
      tileSize: 256,
      maxzoom: b.maxzoom,
    },
  };
  const layers: StyleSpecification['layers'] = [
    {
      id: 'base',
      type: 'raster',
      source: 'base',
      paint: {
        'raster-brightness-max': b.raster.brightnessMax,
        'raster-contrast': b.raster.contrast,
        'raster-saturation': b.raster.saturation,
        'raster-hue-rotate': b.raster.hueRotate,
      },
    },
  ];
  if (b.overlayTiles.length > 0) {
    sources.overlay = {
      type: 'raster',
      tiles: b.overlayTiles,
      tileSize: 256,
      maxzoom: b.maxzoom,
    };
    layers.push({
      id: 'base-overlay',
      type: 'raster',
      source: 'overlay',
      paint: {
        'raster-opacity': 1,
        'raster-brightness-max': b.overlayBrightnessMax,
      },
    });
  }
  return { version: 8, sources, layers };
}

function cameraPadding(desktop: boolean) {
  return desktop ? { top: 96, bottom: 64, left: 320, right: 440 } : { top: 130, bottom: 180, left: 20, right: 20 };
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
  const cameraRef = useRef<CameraRef | null>(null);
  const zoomRef = useRef(4.2);
  const flyHoldRef = useRef(0);
  const hadUserFixRef = useRef(false);
  const userFixRef = useRef(userFix);
  userFixRef.current = userFix;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const onSelectTrainRef = useRef(onSelectTrain);
  onSelectTrainRef.current = onSelectTrain;
  const onMapDragRef = useRef(onMapDrag);
  onMapDragRef.current = onMapDrag;
  const { width } = useWindowDimensions();
  const desktop = width >= (Platform.OS === 'web' ? 1024 : 768);

  const mapStyle = useMemo(() => buildStyle(basemap), [basemap]);

  // ---- imperative handle ----
  useEffect(() => {
    const handle: RadarMapHandle = {
      zoomIn: () => {
        zoomRef.current = Math.min(15, zoomRef.current + 1);
        cameraRef.current?.zoomTo(zoomRef.current, { duration: 260 });
      },
      zoomOut: () => {
        zoomRef.current = Math.max(3.4, zoomRef.current - 1);
        cameraRef.current?.zoomTo(zoomRef.current, { duration: 260 });
      },
      resetView: () => {
        onMapDragRef.current();
        zoomRef.current = 4.6;
        cameraRef.current?.fitBounds(INDIA_BOUNDS, {
          padding: cameraPadding(desktop),
          duration: 900,
        });
      },
    };
    handleRef.current = handle;
    return () => {
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [handleRef, desktop]);

  // ---- selection: fly to selected train ----
  useEffect(() => {
    if (!selectedTrain) return;
    const live = snapshotRef.current?.byId.get(selectedTrain.id);
    flyHoldRef.current = Date.now() + 1500;
    if (live) {
      zoomRef.current = Math.max(zoomRef.current, 7.3);
      cameraRef.current?.flyTo({
        center: [live.lon, live.lat],
        zoom: zoomRef.current,
        padding: cameraPadding(desktop),
        duration: 1100,
      });
    } else {
      const origin = engine.stations[selectedTrain.sourceStation];
      zoomRef.current = Math.max(zoomRef.current, 6.2);
      cameraRef.current?.flyTo({
        center: [origin[3], origin[2]],
        zoom: zoomRef.current,
        padding: cameraPadding(desktop),
        duration: 1100,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTrain?.id]);

  // ---- station selection fly to ----
  useEffect(() => {
    if (selectedStationIdx === null) return;
    const station = engine.stations[selectedStationIdx];
    if (!station) return;
    zoomRef.current = Math.max(zoomRef.current, 8);
    cameraRef.current?.flyTo({
      center: [station[3], station[2]],
      zoom: zoomRef.current,
      padding: cameraPadding(desktop),
      duration: 1000,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStationIdx]);

  // ---- follow selected live train ----
  useEffect(() => {
    if (!follow || !selectedTrain) return;
    const live = snapshot.byId.get(selectedTrain.id);
    if (!live) return;
    if (Date.now() < flyHoldRef.current) return;
    cameraRef.current?.easeTo({
      center: [live.lon, live.lat],
      padding: cameraPadding(desktop),
      duration: 900,
    });
  }, [snapshot, selectedTrain, follow, desktop]);

  // ---- device location: auto-center on first fix / nonce ----
  useEffect(() => {
    if (!userFix) {
      hadUserFixRef.current = false;
      return;
    }
    if (!hadUserFixRef.current) {
      hadUserFixRef.current = true;
      zoomRef.current = Math.max(zoomRef.current, 9.6);
      cameraRef.current?.flyTo({
        center: [userFix.lon, userFix.lat],
        zoom: zoomRef.current,
        padding: cameraPadding(desktop),
        duration: 1000,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userFix?.lat, userFix?.lon]);

  useEffect(() => {
    if (centerUserNonce === 0) return;
    const f = userFixRef.current;
    if (!f) return;
    zoomRef.current = Math.max(zoomRef.current, 10);
    cameraRef.current?.flyTo({
      center: [f.lon, f.lat],
      zoom: zoomRef.current,
      padding: cameraPadding(desktop),
      duration: 900,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerUserNonce]);

  // ---- GeoJSON layers ----
  const trainsFC = useMemo(() => {
    const features: GeoJSON.Feature[] = [];
    for (const live of snapshot.live) {
      if (!visibleCats.has(live.train.cat)) continue;
      features.push({
        type: 'Feature',
        properties: {
          id: live.train.id,
          icon: `arrow-${live.train.catKey}`,
          bearing: Math.round(live.bearing * 10) / 10,
          gps: live.live?.gps ? 1 : 0,
        },
        geometry: { type: 'Point', coordinates: [round(live.lon, 5), round(live.lat, 5)] },
      });
    }
    return { type: 'FeatureCollection', features } as GeoJSON.FeatureCollection;
  }, [snapshot, visibleCats]);

  const selectedLive: LiveTrain | null = selectedTrain ? (snapshot.byId.get(selectedTrain.id) ?? null) : null;
  const routeCoords = useMemo(() => {
    if (!selectedTrain) return [];
    return selectedLive?.route
      ? liveRouteCoordinates(engine, selectedLive.route)
      : routeCoordinates(engine, selectedTrain);
  }, [selectedTrain, selectedLive?.route, engine]);

  const routeLine = useMemo<GeoJSON.Feature<GeoJSON.LineString>>(() => {
    if (!selectedTrain || routeCoords.length < 2) return EMPTY_LINE();
    return {
      type: 'Feature',
      properties: { color: selectedTrain.catColor },
      geometry: { type: 'LineString', coordinates: routeCoords },
    };
  }, [selectedTrain, routeCoords]);

  const routeStops = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!selectedTrain) return EMPTY_FC();
    return {
      type: 'FeatureCollection',
      features: routeCoords.map((c) => ({
        type: 'Feature' as const,
        properties: { color: selectedTrain.catColor },
        geometry: { type: 'Point' as const, coordinates: c },
      })),
    };
  }, [selectedTrain, routeCoords]);

  const doneLine = useMemo<GeoJSON.Feature<GeoJSON.LineString>>(() => {
    if (!selectedLive) return EMPTY_LINE();
    const coords = travelledCoordinates(engine, selectedLive);
    const safe = coords.length >= 2 ? coords : [[selectedLive.lon, selectedLive.lat], [selectedLive.lon, selectedLive.lat]] as [number, number][];
    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: safe },
    };
  }, [selectedLive, engine]);

  const userAccuracyFC = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!userFix) return EMPTY_FC();
    const radiusKm = Math.max(0.02, Math.min(80, userFix.accuracyM / 1000));
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [circlePolygon(userFix.lat, userFix.lon, radiusKm)] },
        },
      ],
    };
  }, [userFix]);

  const userDotFC = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!userFix) return EMPTY_FC();
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [round(userFix.lon, 5), round(userFix.lat, 5)] },
        },
      ],
    };
  }, [userFix]);

  const station = selectedStationIdx !== null ? engine.stations[selectedStationIdx] : null;

  return (
    <View style={styles.container}>
      <Map
        mapStyle={mapStyle}
        style={styles.map}
        logo={false}
        attribution={false}
        compass={false}
        scaleBar={false}
        onRegionDidChange={(e) => {
          const native = e.nativeEvent as unknown as { zoom?: number };
          if (typeof native.zoom === 'number') zoomRef.current = native.zoom;
        }}
        onRegionWillChange={(e) => {
          const native = e.nativeEvent as unknown as { userInteraction?: boolean };
          if (native.userInteraction) onMapDragRef.current();
        }}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{ center: [79.0, 22.6], zoom: 4.2 }}
          minZoom={3.4}
          maxZoom={15}
        />

        <Images images={ARROW_IMAGES} />

        {/* Selected route */}
        {selectedTrain && routeCoords.length >= 2 && (
          <GeoJSONSource id="sel-route" data={routeLine}>
            <Layer
              id="sel-route-glow"
              type="line"
              paint={{
                'line-color': ['get', 'color'],
                'line-width': 9,
                'line-opacity': 0.18,
                'line-blur': 4,
              }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
            <Layer
              id="sel-route-line"
              type="line"
              paint={{
                'line-color': ['get', 'color'],
                'line-width': 2,
                'line-opacity': 0.62,
                'line-dasharray': [1.4, 1.7],
              }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
          </GeoJSONSource>
        )}

        {selectedTrain && routeCoords.length > 0 && (
          <GeoJSONSource id="sel-stops" data={routeStops}>
            <Layer
              id="sel-stops-layer"
              type="circle"
              paint={{
                'circle-radius': 2.4,
                'circle-color': ['get', 'color'],
                'circle-opacity': 0.95,
                'circle-stroke-width': 1,
                'circle-stroke-color': '#060a14',
              }}
            />
          </GeoJSONSource>
        )}

        {selectedLive && (
          <GeoJSONSource id="sel-done" data={doneLine}>
            <Layer
              id="sel-done-line"
              type="line"
              paint={{
                'line-color': BASEMAPS[basemap].doneColor,
                'line-width': 3,
                'line-opacity': 0.95,
              }}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            />
          </GeoJSONSource>
        )}

        {/* Fleet */}
        <GeoJSONSource
          id="trains"
          data={trainsFC}
          hitbox={{ top: 16, right: 16, bottom: 16, left: 16 }}
          onPress={(e) => {
            const feature = e.nativeEvent.features?.[0];
            const id = feature?.properties?.id;
            if (typeof id === 'string' && id) {
              e.stopPropagation();
              onSelectTrainRef.current(id);
            }
          }}
        >
          <Layer
            id="trains-arrows"
            type="symbol"
            layout={{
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
                3.5, 0.22,
                5, 0.3,
                6.5, 0.4,
                8, 0.52,
                10, 0.66,
                12, 0.8,
                14, 0.95,
              ],
            }}
            paint={{
              'icon-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.85, 7, 1],
            }}
          />
        </GeoJSONSource>

        {/* Opt-in device location */}
        {userFix && (
          <GeoJSONSource id="user-accuracy" data={userAccuracyFC}>
            <Layer
              id="user-accuracy-fill"
              type="fill"
              paint={{ 'fill-color': '#38bdf8', 'fill-opacity': 0.1 }}
            />
            <Layer
              id="user-accuracy-line"
              type="line"
              paint={{ 'line-color': '#38bdf8', 'line-opacity': 0.4, 'line-width': 1.2 }}
            />
          </GeoJSONSource>
        )}
        {userFix && (
          <GeoJSONSource id="user-dot" data={userDotFC}>
            <Layer
              id="user-dot-glow"
              type="circle"
              paint={{ 'circle-radius': 16, 'circle-color': '#38bdf8', 'circle-opacity': 0.18 }}
            />
            <Layer
              id="user-dot-layer"
              type="circle"
              paint={{
                'circle-radius': 6,
                'circle-color': '#38bdf8',
                'circle-stroke-width': 2.5,
                'circle-stroke-color': '#ffffff',
              }}
            />
          </GeoJSONSource>
        )}

        {/* Selected station marker */}
        {station && (
          <Marker id="station-marker" lngLat={[station[3], station[2]]} anchor="center">
            <View style={styles.stationRing}>
              <View style={styles.stationDot} />
            </View>
          </Marker>
        )}

        {/* Selected live train marker */}
        {selectedTrain && selectedLive && (
          <Marker id="selected-train" lngLat={[selectedLive.lon, selectedLive.lat]} anchor="center">
            <View style={styles.selWrap}>
              <View style={[styles.selRing, { borderColor: selectedTrain.catColor }]} />
              <View style={styles.selArrowShadow}>
                <View style={{ transform: [{ rotate: `${selectedLive.bearing}deg` }] }}>
                  <Svg width={26} height={26} viewBox="0 0 24 24">
                    <Path
                      d="M12 1.8 L21.2 22 L12 17.4 L2.8 22 Z"
                      fill="#ffffff"
                      stroke="#05070d"
                      strokeWidth={1.7}
                      strokeLinejoin="round"
                    />
                  </Svg>
                </View>
              </View>
            </View>
          </Marker>
        )}
      </Map>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#05070d' },
  map: { flex: 1 },
  stationRing: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: 'rgba(232, 121, 249, 0.65)',
    backgroundColor: 'rgba(232, 121, 249, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#e879f9',
    borderWidth: 2,
    borderColor: '#0b1020',
  },
  selWrap: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  selRing: {
    position: 'absolute',
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1.5,
    opacity: 0.55,
  },
  selArrowShadow: { alignItems: 'center', justifyContent: 'center' },
});
