export type ContractKind = 'passenger' | 'freight' | 'mail' | 'medical';

export type SignalAspect = 'green' | 'yellow' | 'red';

export type CameraViewMode = 'map' | 'chase' | 'cockpit' | 'fpv';

export type UpgradeKey = 'engine' | 'brakes' | 'tank' | 'radar';

export interface UpgradeLevels {
  engine: number;
  brakes: number;
  tank: number;
  radar: number;
}

export interface LocomotiveSpec {
  id: string;
  name: string;
  series: string;
  role: string;
  description: string;
  price: number;
  color: string;
  accent: string;
  /** Top speed in km/h (base before engine upgrades) */
  maxSpeedKmh: number;
  /** Acceleration in km/h per game-second */
  accel: number;
  /** Braking deceleration in km/h per game-second */
  brake: number;
  /** Base fuel tank capacity in litres */
  fuelCapacity: number;
  /** Fuel burn rate (litres per km at cruise throttle) */
  fuelPerKm: number;
  /** Contract reward multiplier */
  payoutMult: number;
  /** Freight bonus multiplier */
  freightMult: number;
  /** Passenger/mail bonus multiplier */
  expressMult: number;
  /** Hull/armor strength */
  maxHull: number;
}

export interface GraphEdge {
  /** Index into graph.edges */
  id: number;
  from: number;
  to: number;
  distKm: number;
  /** Compass bearing from `from` to `to` (deg clockwise from north) */
  bearing: number;
  /** Track speed limit in km/h derived from train categories */
  speedLimitKmh: number;
  /** Number of trains in radar.json that traverse this direct segment */
  trainCount: number;
  /** Highest train priority class seen on this segment (0=premium..3=passenger) */
  bestCat: number;
}

export interface RailBranch {
  edge: GraphEdge;
  /** Relative turn angle from current heading in degrees (-180..180) */
  turnDeg: number;
  /** Friendly direction label: Straight, Left, Sharp Left, Right, Reverse */
  label: string;
  /** Cardinal compass label (N, NE, E, …) */
  compass: string;
  /** Whether this branch follows the active contract's shortest GPS path */
  onGpsPath: boolean;
}

export interface ActiveContract {
  id: string;
  kind: ContractKind;
  title: string;
  fromIdx: number;
  toIdx: number;
  fromCode: string;
  toCode: string;
  fromName: string;
  toName: string;
  distanceKm: number;
  /** Time allowed in real elapsed game-seconds (adjusted by timeScale) */
  timeLimitSec: number;
  remainingSec: number;
  baseReward: number;
  xpReward: number;
  difficulty: 'Easy' | 'Standard' | 'Hard' | 'Urgent';
  /** Ordered station indices for GPS path guidance */
  path: number[];
  /** Number of times player triggered an incident during this run */
  incidents: number;
}

export interface TrafficAlert {
  trainId: string;
  trainName: string;
  catKey: string;
  lat: number;
  lon: number;
  distKm: number;
  speedKmh: number;
  ahead: boolean;
  level: 'caution' | 'danger';
}

export interface GameToast {
  id: number;
  kind: 'discovery' | 'state' | 'zone' | 'contract' | 'signal' | 'upgrade' | 'warning' | 'info';
  title: string;
  subtitle?: string;
  rewardText?: string;
  createdAt: number;
}

export interface GameStats {
  distanceKm: number;
  contractsCompleted: number;
  contractsFailed: number;
  signalsPassedSafely: number;
  redSignalsViolated: number;
  collisions: number;
  topSpeedKmh: number;
}

export interface SavedGameState {
  version: number;
  money: number;
  xp: number;
  currentStationIdx: number;
  locoId: string;
  ownedLocos: string[];
  upgrades: UpgradeLevels;
  fuel: number;
  hull: number;
  discoveredStations: number[];
  discoveredStates: string[];
  discoveredZones: string[];
  stats: GameStats;
  soundEnabled: boolean;
}

export interface GameHudSnapshot {
  /** Player current world position */
  lat: number;
  lon: number;
  bearing: number;
  /** Speed in km/h (positive forward, negative reverse) */
  speedKmh: number;
  /** Speed limit on current track edge */
  speedLimitKmh: number;
  /** Effective max speed for current loco + upgrades */
  locoMaxSpeedKmh: number;
  /** Throttle notch: -1 (reverse/brake), 0 (coast), 1..4 (power) */
  notch: number;
  emergencyBrake: boolean;
  /** Whether player is currently stopped inside a station */
  atStation: boolean;
  /** Current station (when halted/inside) or last departed station */
  currentStationIdx: number;
  currentStationCode: string;
  currentStationName: string;
  currentStationState: string;
  currentStationZone: string;
  /** Next station ahead on current edge */
  nextStationIdx: number;
  nextStationCode: string;
  nextStationName: string;
  edgeDistKm: number;
  edgeProgress: number;
  distToNextKm: number;
  /** Upcoming junction branches at `nextStationIdx` (or outgoing from current station when stopped) */
  branches: RailBranch[];
  selectedBranchIndex: number;
  /** Signal aspect ahead */
  signal: SignalAspect;
  signalReason: string;
  nearbyTraffic: TrafficAlert[];
  /** Economy & vitals */
  money: number;
  xp: number;
  level: number;
  levelProgress: number;
  xpForNextLevel: number;
  fuel: number;
  fuelCapacity: number;
  hull: number;
  maxHull: number;
  loco: LocomotiveSpec;
  ownedLocos: string[];
  upgrades: UpgradeLevels;
  /** Progress */
  discoveredStationsCount: number;
  totalStationsCount: number;
  discoveredStatesCount: number;
  totalStatesCount: number;
  discoveredZonesCount: number;
  totalZonesCount: number;
  stats: GameStats;
  /** Active contract + available jobs at current station */
  activeContract: ActiveContract | null;
  availableContracts: ActiveContract[];
  /** Active path stations remaining from player to destination */
  remainingGpsPath: number[];
  remainingContractKm: number;
  /** Game meta */
  timeScale: 1 | 2 | 4;
  radarRadiusKm: number;
  refuelCostPerLiter: number;
  repairCostPerPoint: number;
  soundEnabled: boolean;
  screenShake: number;
  incidentFlash: number;
  toasts: GameToast[];
}
