import type { CategoryKey } from './types';

export interface CategoryMeta {
  key: CategoryKey;
  label: string;
  short: string;
  color: string;
  rgb: [number, number, number];
  description: string;
}

/**
 * Index order matches `RawTrain.c` written by scripts/build-data.mjs.
 * Colours are chosen for the dark radar basemap (and stay legible on light).
 */
export const CATEGORIES: CategoryMeta[] = [
  {
    key: 'premium',
    label: 'Premium',
    short: 'Rajdhani · Shatabdi · Duronto',
    color: '#fbbf24',
    rgb: [251, 191, 36],
    description: 'Rajdhani, Shatabdi, Duronto, Jan Shatabdi & Garib Rath',
  },
  {
    key: 'superfast',
    label: 'Superfast',
    short: 'SF · Sampark Kranti',
    color: '#38bdf8',
    rgb: [56, 189, 248],
    description: 'Superfast and Sampark Kranti expresses',
  },
  {
    key: 'express',
    label: 'Express & Mail',
    short: 'Mail · Express',
    color: '#34d399',
    rgb: [52, 211, 153],
    description: 'Mail and Express trains',
  },
  {
    key: 'passenger',
    label: 'Passenger & Local',
    short: 'Passenger · MEMU · DEMU',
    color: '#a78bfa',
    rgb: [167, 139, 250],
    description: 'Passenger trains, MEMU/DEMU and suburban locals',
  },
];

export const CATEGORY_BY_KEY: Record<CategoryKey, CategoryMeta> = Object.fromEntries(
  CATEGORIES.map((c) => [c.key, c]),
) as Record<CategoryKey, CategoryMeta>;
