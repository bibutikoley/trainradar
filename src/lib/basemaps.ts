import type { BasemapKey } from './types';

export interface BasemapConfig {
  key: BasemapKey;
  label: string;
  isDark: boolean;
  /** Base raster tiles ({z}/{y}/{x} for Esri). */
  tiles: string[];
  /** Transparent label/place-name overlay tiles drawn above the base. */
  overlayTiles: string[];
  maxzoom: number;
  raster: {
    brightnessMax: number;
    contrast: number;
    saturation: number;
    hueRotate: number;
  };
  /** Brightness cap for the label overlay (kept brighter than the darkened base). */
  overlayBrightnessMax: number;
  /** Colour for the travelled portion of the selected route. */
  doneColor: string;
  glowOpacity: number;
}

const esri = (service: string) => [
  `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${service}/MapServer/tile/{z}/{y}/{x}`,
];
const esriService = (servicePath: string) => [
  `https://server.arcgisonline.com/ArcGIS/rest/services/${servicePath}/MapServer/tile/{z}/{y}/{x}`,
];

/**
 * Esri raster basemaps: free, keyless tiles that work without an API key under the Esri
 * basemap attribution. Night/day use Canvas gray tiles tuned with raster paint props;
 * satellite uses World Imagery plus the boundaries/places reference overlay so the
 * surroundings are visible when following a train.
 */
export const BASEMAPS: Record<BasemapKey, BasemapConfig> = {
  dark: {
    key: 'dark',
    label: 'Night',
    isDark: true,
    tiles: esri('World_Dark_Gray_Base'),
    overlayTiles: esri('World_Dark_Gray_Reference'),
    maxzoom: 16,
    raster: { brightnessMax: 0.62, contrast: 0.08, saturation: -0.2, hueRotate: 0 },
    overlayBrightnessMax: 0.82,
    doneColor: '#ffffff',
    glowOpacity: 0.18,
  },
  light: {
    key: 'light',
    label: 'Day',
    isDark: false,
    tiles: esri('World_Light_Gray_Base'),
    overlayTiles: esri('World_Light_Gray_Reference'),
    maxzoom: 16,
    raster: { brightnessMax: 1, contrast: 0.03, saturation: -0.12, hueRotate: 0 },
    overlayBrightnessMax: 0.9,
    doneColor: '#0b1220',
    glowOpacity: 0.12,
  },
  satellite: {
    key: 'satellite',
    label: 'Satellite',
    isDark: true,
    tiles: esriService('World_Imagery'),
    overlayTiles: esriService('Reference/World_Boundaries_and_Places'),
    maxzoom: 19,
    raster: { brightnessMax: 1, contrast: 0.02, saturation: 0, hueRotate: 0 },
    overlayBrightnessMax: 1,
    doneColor: '#ffffff',
    glowOpacity: 0.22,
  },
};
