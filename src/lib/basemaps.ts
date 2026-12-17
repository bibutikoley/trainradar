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

/**
 * Esri "Canvas" gray basemaps: free, keyless raster tiles that work without an API key
 * under the Esri basemap attribution, tuned into night/day radar skins with raster paint props.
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
};
