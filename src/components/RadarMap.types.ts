import type { MutableRefObject } from 'react';
import type { RadarEngine, Snapshot, TrainRuntime } from '../core/engine';
import type { BasemapKey, DeviceLocationFix } from '../core/types';

export interface RadarMapHandle {
  zoomIn(): void;
  zoomOut(): void;
  resetView(): void;
}

export interface RadarMapProps {
  engine: RadarEngine;
  snapshot: Snapshot;
  selectedTrain: TrainRuntime | null;
  selectedStationIdx: number | null;
  visibleCats: Set<number>;
  basemap: BasemapKey;
  follow: boolean;
  userFix: DeviceLocationFix | null;
  centerUserNonce: number;
  mapRef: MutableRefObject<RadarMapHandle | null>;
  onSelectTrain: (id: string) => void;
  onMapDrag: () => void;
}
