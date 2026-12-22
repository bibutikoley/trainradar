import type { LocomotiveSpec, UpgradeKey, UpgradeLevels } from './types';

export const LOCOMOTIVES: LocomotiveSpec[] = [
  {
    id: 'wap4',
    name: 'Shakti WAP-4',
    series: 'WAP-4',
    role: 'All-Rounder',
    description: 'The iconic red workhorse of Indian Railways. Dependable, forgiving, and balanced for both passenger and mail runs.',
    price: 0,
    color: '#ef4444',
    accent: '#fca5a5',
    maxSpeedKmh: 115,
    accel: 16,
    brake: 28,
    fuelCapacity: 420,
    fuelPerKm: 0.9,
    payoutMult: 1.0,
    freightMult: 1.0,
    expressMult: 1.0,
    maxHull: 100,
  },
  {
    id: 'wdm3a',
    name: 'Tejas WDM-3A',
    series: 'WDM-3A',
    role: 'Long-Range Hauler',
    description: 'Built for rugged cross-country diesel routes. Massive fuel tank and generous freight contract bonuses.',
    price: 38000,
    color: '#f59e0b',
    accent: '#fde68a',
    maxSpeedKmh: 110,
    accel: 14,
    brake: 26,
    fuelCapacity: 720,
    fuelPerKm: 0.72,
    payoutMult: 1.08,
    freightMult: 1.45,
    expressMult: 1.0,
    maxHull: 130,
  },
  {
    id: 'wap7',
    name: 'Rajdhani WAP-7',
    series: 'WAP-7',
    role: 'Superfast Electric',
    description: 'Premier high-acceleration passenger locomotive. Slices through Express and Mail timetables with ease.',
    price: 95000,
    color: '#38bdf8',
    accent: '#bae6fd',
    maxSpeedKmh: 145,
    accel: 24,
    brake: 36,
    fuelCapacity: 560,
    fuelPerKm: 0.85,
    payoutMult: 1.2,
    freightMult: 1.05,
    expressMult: 1.45,
    maxHull: 120,
  },
  {
    id: 'wag12',
    name: 'Gajraj WAG-12B',
    series: 'WAG-12B',
    role: 'Twin-Cab Leviathan',
    description: '12,000 HP articulated freight titan. Unmatched armor, huge tank, and massive payouts on heavy cargo contracts.',
    price: 195000,
    color: '#34d399',
    accent: '#a7f3d0',
    maxSpeedKmh: 125,
    accel: 20,
    brake: 34,
    fuelCapacity: 980,
    fuelPerKm: 0.68,
    payoutMult: 1.35,
    freightMult: 1.85,
    expressMult: 1.15,
    maxHull: 180,
  },
  {
    id: 'vandebharat',
    name: 'Vande Bharat',
    series: 'EMU-180',
    role: 'High-Speed Flagship',
    description: 'Aerodynamic semi-high-speed trainset. Blistering 180 km/h cruise, crisp braking, and flagship contract multipliers.',
    price: 380000,
    color: '#e879f9',
    accent: '#f5d0fe',
    maxSpeedKmh: 180,
    accel: 32,
    brake: 48,
    fuelCapacity: 780,
    fuelPerKm: 0.78,
    payoutMult: 1.65,
    freightMult: 1.2,
    expressMult: 1.9,
    maxHull: 150,
  },
];

export const LOCO_BY_ID = new Map(LOCOMOTIVES.map((l) => [l.id, l]));

export const MAX_UPGRADE_LEVEL = 5;

export interface UpgradeMeta {
  key: UpgradeKey;
  label: string;
  effectLabel: string;
  baseCost: number;
  costMult: number;
}

export const UPGRADE_SPECS: UpgradeMeta[] = [
  {
    key: 'engine',
    label: 'Traction Motor',
    effectLabel: '+10% top speed & +12% accel',
    baseCost: 8500,
    costMult: 1.9,
  },
  {
    key: 'brakes',
    label: 'Air Brakes',
    effectLabel: '+16% braking power & gentler stops',
    baseCost: 7000,
    costMult: 1.8,
  },
  {
    key: 'tank',
    label: 'Fuel & Efficiency',
    effectLabel: '+20% capacity & −8% burn rate',
    baseCost: 7500,
    costMult: 1.85,
  },
  {
    key: 'radar',
    label: 'Kavach Signal Radar',
    effectLabel: '+28 km fog reveal & +10% rewards',
    baseCost: 9000,
    costMult: 1.95,
  },
];

export function getUpgradeCost(key: UpgradeKey, currentLevel: number): number {
  const spec = UPGRADE_SPECS.find((u) => u.key === key)!;
  return Math.round((spec.baseCost * spec.costMult ** currentLevel) / 100) * 100;
}

export function effectiveStats(loco: LocomotiveSpec, upgrades: UpgradeLevels) {
  return {
    maxSpeedKmh: Math.round(loco.maxSpeedKmh * (1 + upgrades.engine * 0.1)),
    accel: loco.accel * (1 + upgrades.engine * 0.12),
    brake: loco.brake * (1 + upgrades.brakes * 0.16),
    fuelCapacity: Math.round(loco.fuelCapacity * (1 + upgrades.tank * 0.2)),
    fuelPerKm: loco.fuelPerKm * Math.pow(0.92, upgrades.tank),
    radarRadiusKm: 82 + upgrades.radar * 28,
    rewardMult: loco.payoutMult * (1 + upgrades.radar * 0.1),
    maxHull: loco.maxHull + upgrades.brakes * 10,
  };
}

export function levelFromXp(xp: number): { level: number; levelProgress: number; xpForNextLevel: number } {
  let level = 1;
  let remaining = Math.max(0, Math.floor(xp));
  let needed = 250;
  while (remaining >= needed) {
    remaining -= needed;
    level += 1;
    needed = Math.round(250 * Math.pow(1.28, level - 1));
  }
  return {
    level,
    levelProgress: needed > 0 ? remaining / needed : 0,
    xpForNextLevel: needed,
  };
}
