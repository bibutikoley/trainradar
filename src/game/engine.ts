import type { LiveTrain, Snapshot } from '../lib/engine';
import { clamp, haversineKm, lerp } from '../lib/geo';
import { BASE_DISTANCE_SCALE, generateContracts } from './contracts';
import type { RailGraph } from './graph';
import {
  LOCO_BY_ID,
  LOCOMOTIVES,
  MAX_UPGRADE_LEVEL,
  effectiveStats,
  getUpgradeCost,
  levelFromXp,
} from './locomotives';
import type {
  ActiveContract,
  GameHudSnapshot,
  GameStats,
  GameToast,
  GraphEdge,
  LocomotiveSpec,
  RailBranch,
  SavedGameState,
  SignalAspect,
  TrafficAlert,
  UpgradeKey,
  UpgradeLevels,
} from './types';

export const SAVE_KEY = 'trainradar.railrunner.v1';
const SAVE_VERSION = 1;
export const REFUEL_COST_PER_LITER = 6;
export const REPAIR_COST_PER_POINT = 140;
export const TOW_COST = 1500;

export interface GameEvents {
  onHorn?: () => void;
  onSwitch?: () => void;
  onDiscovery?: (major: boolean) => void;
  onContractComplete?: () => void;
  onSignalAlert?: () => void;
  onIncident?: () => void;
}

const DEFAULT_UPGRADES = (): UpgradeLevels => ({ engine: 0, brakes: 0, tank: 0, radar: 0 });
const DEFAULT_STATS = (): GameStats => ({
  distanceKm: 0,
  contractsCompleted: 0,
  contractsFailed: 0,
  signalsPassedSafely: 0,
  redSignalsViolated: 0,
  collisions: 0,
  topSpeedKmh: 0,
});

function loadSave(): SavedGameState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedGameState;
    if (!parsed || parsed.version !== SAVE_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

export class GameSimulation {
  readonly graph: RailGraph;
  private events: GameEvents;

  // Player economy & progression
  money = 12000;
  xp = 0;
  locoId = 'wap4';
  ownedLocos = new Set<string>(['wap4']);
  upgrades: UpgradeLevels = DEFAULT_UPGRADES();
  fuel = 420;
  hull = 100;
  stats: GameStats = DEFAULT_STATS();
  soundEnabled = true;

  // Discovery / Fog of War
  discoveredStations = new Set<number>();
  discoveredStates = new Set<string>();
  discoveredZones = new Set<string>();
  discoveryVersion = 0;

  // World position & movement
  currentStationIdx: number;
  currentEdge: GraphEdge | null = null;
  edgeProgressKm = 0;
  atStation = true;
  headingDeg = 90;
  speedKmh = 0;
  notch = 0; // -1..4
  emergencyBrake = false;
  timeScale: 1 | 2 | 4 = 1;

  // Junction state
  selectedBranchIndex = 0;
  manualBranchOverride = false;
  cachedBranches: RailBranch[] = [];

  // Signals & traffic
  signal: SignalAspect = 'green';
  signalReason = 'Clear track ahead';
  nearbyTraffic: TrafficAlert[] = [];
  private signalCooldownSec = 0;
  private incidentCooldownSec = 6;
  private lastAlertSignal: SignalAspect = 'green';
  private yieldedForEdgeId = -1;

  // Contracts
  activeContract: ActiveContract | null = null;
  availableContracts: ActiveContract[] = [];
  private remainingGpsPath: number[] = [];
  private remainingContractKm = 0;

  // Visual juice & notifications
  screenShake = 0;
  incidentFlash = 0;
  toasts: GameToast[] = [];
  private toastSeq = 1;
  private saveTimer = 0;
  private elapsedSec = 0;
  private trafficScanTimer = 0;

  constructor(graph: RailGraph, events: GameEvents = {}, restoreFromStorage = true) {
    this.graph = graph;
    this.events = events;
    const saved = restoreFromStorage ? loadSave() : null;

    if (saved && graph.mainComponent.has(saved.currentStationIdx)) {
      this.money = Math.max(0, Math.round(saved.money));
      this.xp = Math.max(0, Math.round(saved.xp));
      this.currentStationIdx = saved.currentStationIdx;
      this.locoId = LOCO_BY_ID.has(saved.locoId) ? saved.locoId : 'wap4';
      this.ownedLocos = new Set(
        Array.isArray(saved.ownedLocos) && saved.ownedLocos.length > 0
          ? saved.ownedLocos.filter((id) => LOCO_BY_ID.has(id))
          : ['wap4'],
      );
      this.ownedLocos.add('wap4');
      this.upgrades = {
        engine: clamp(saved.upgrades?.engine ?? 0, 0, MAX_UPGRADE_LEVEL),
        brakes: clamp(saved.upgrades?.brakes ?? 0, 0, MAX_UPGRADE_LEVEL),
        tank: clamp(saved.upgrades?.tank ?? 0, 0, MAX_UPGRADE_LEVEL),
        radar: clamp(saved.upgrades?.radar ?? 0, 0, MAX_UPGRADE_LEVEL),
      };
      const st = this.getEffective();
      this.fuel = clamp(saved.fuel ?? st.fuelCapacity, 0, st.fuelCapacity);
      this.hull = clamp(saved.hull ?? st.maxHull, 10, st.maxHull);
      this.discoveredStations = new Set((saved.discoveredStations ?? []).filter((i) => graph.stations[i]));
      this.discoveredStates = new Set(saved.discoveredStates ?? []);
      this.discoveredZones = new Set(saved.discoveredZones ?? []);
      this.stats = { ...DEFAULT_STATS(), ...(saved.stats ?? {}) };
      this.soundEnabled = saved.soundEnabled !== false;
    } else {
      this.currentStationIdx = graph.defaultStartStation();
      const st = this.getEffective();
      this.fuel = st.fuelCapacity;
      this.hull = st.maxHull;
    }

    const startEdges = graph.adj[this.currentStationIdx] ?? [];
    if (startEdges.length > 0) {
      this.headingDeg = startEdges[0].bearing;
    }

    this.revealAround(this.currentStationIdx, true);
    this.refreshContracts();
    this.updateBranches();
    this.persist();
  }

  getLoco(): LocomotiveSpec {
    return LOCO_BY_ID.get(this.locoId) ?? LOCOMOTIVES[0];
  }

  getEffective() {
    return effectiveStats(this.getLoco(), this.upgrades);
  }

  /** World coordinates (lat, lon) of the player's locomotive right now. */
  getPosition(): { lat: number; lon: number } {
    if (this.atStation || !this.currentEdge) {
      const st = this.graph.stations[this.currentStationIdx];
      return { lat: st[2], lon: st[3] };
    }
    const a = this.graph.stations[this.currentEdge.from];
    const b = this.graph.stations[this.currentEdge.to];
    const t = this.currentEdge.distKm > 0 ? clamp(this.edgeProgressKm / this.currentEdge.distKm, 0, 1) : 0;
    return {
      lat: lerp(a[2], b[2], t),
      lon: lerp(a[3], b[3], t),
    };
  }

  private pushToast(
    kind: GameToast['kind'],
    title: string,
    subtitle?: string,
    rewardText?: string,
  ) {
    this.toasts.unshift({
      id: this.toastSeq++,
      kind,
      title,
      subtitle,
      rewardText,
      createdAt: this.elapsedSec,
    });
    if (this.toasts.length > 4) this.toasts.length = 4;
  }

  /** Reveal all stations inside the locomotive's Kavach radar radius. */
  private revealAround(centerIdx: number, silent = false) {
    const center = this.graph.stations[centerIdx];
    if (!center) return;
    const radiusKm = this.getEffective().radarRadiusKm;
    const latTol = radiusKm / 105;
    const lonTol = radiusKm / (Math.max(0.4, Math.cos((center[2] * Math.PI) / 180)) * 105);

    let newStations = 0;
    const newStates: string[] = [];
    const newZones: string[] = [];

    for (const idx of this.graph.mainComponent) {
      const st = this.graph.stations[idx];
      if (Math.abs(st[2] - center[2]) > latTol || Math.abs(st[3] - center[3]) > lonTol) continue;
      if (haversineKm(center[2], center[3], st[2], st[3]) > radiusKm) continue;
      if (!this.discoveredStations.has(idx)) {
        this.discoveredStations.add(idx);
        newStations += 1;
        this.discoveryVersion += 1;
      }
      if (st[4] && !this.discoveredStates.has(st[4])) {
        this.discoveredStates.add(st[4]);
        newStates.push(st[4]);
      }
      if (st[5] && !this.discoveredZones.has(st[5])) {
        this.discoveredZones.add(st[5]);
        newZones.push(st[5]);
      }
    }

    if (silent) return;

    if (newStates.length > 0) {
      const reward = 2500 * newStates.length;
      const xpBonus = 150 * newStates.length;
      this.money += reward;
      this.xp += xpBonus;
      this.pushToast(
        'state',
        `New State: ${newStates[0]}`,
        `${this.discoveredStates.size} / ${this.graph.states.length} states explored`,
        `+₹${reward.toLocaleString('en-IN')} · +${xpBonus} XP`,
      );
      this.events.onDiscovery?.(true);
    } else if (newZones.length > 0) {
      const reward = 1800 * newZones.length;
      this.money += reward;
      this.xp += 100 * newZones.length;
      this.pushToast(
        'zone',
        `Railway Zone: ${newZones[0]}`,
        `${this.discoveredZones.size} / ${this.graph.zones.length} zones mapped`,
        `+₹${reward.toLocaleString('en-IN')}`,
      );
      this.events.onDiscovery?.(true);
    } else if (newStations >= 3) {
      const reward = newStations * 90;
      const xpBonus = newStations * 12;
      this.money += reward;
      this.xp += xpBonus;
      this.pushToast(
        'discovery',
        `Mapped ${newStations} new stations`,
        `${center[1]} (${center[0]}) corridor`,
        `+₹${reward.toLocaleString('en-IN')} · +${xpBonus} XP`,
      );
      this.events.onDiscovery?.(false);
    }
  }

  private getNextGpsStationFor(stationIdx: number): number | null {
    if (!this.activeContract) return null;
    const p = this.remainingGpsPath;
    if (p.length >= 2 && p[0] === stationIdx) return p[1];
    const idx = p.indexOf(stationIdx);
    if (idx >= 0 && idx < p.length - 1) return p[idx + 1];
    return null;
  }

  private recomputeGpsPath() {
    if (!this.activeContract) {
      this.remainingGpsPath = [];
      this.remainingContractKm = 0;
      return;
    }
    const anchor = this.atStation || !this.currentEdge ? this.currentStationIdx : this.currentEdge.to;
    if (anchor === this.activeContract.toIdx && this.atStation) {
      this.remainingGpsPath = [anchor];
      this.remainingContractKm = 0;
      return;
    }
    const routed = this.graph.findPath(anchor, this.activeContract.toIdx);
    if (!routed) {
      this.remainingGpsPath = [];
      this.remainingContractKm = 0;
      return;
    }
    const extraKm = !this.atStation && this.currentEdge ? Math.max(0, this.currentEdge.distKm - this.edgeProgressKm) : 0;
    this.remainingGpsPath = routed.path;
    this.remainingContractKm = Math.round(routed.distKm + extraKm);
  }

  private updateBranches() {
    const junctionStation = this.atStation || !this.currentEdge ? this.currentStationIdx : this.currentEdge.to;
    const heading = this.currentEdge ? this.currentEdge.bearing : this.headingDeg;
    const nextGps = this.getNextGpsStationFor(junctionStation);
    const branches = this.graph.getBranches(junctionStation, heading, nextGps);
    this.cachedBranches = branches;

    if (branches.length === 0) {
      this.selectedBranchIndex = 0;
      return;
    }

    if (this.manualBranchOverride && this.selectedBranchIndex >= 0 && this.selectedBranchIndex < branches.length) {
      return;
    }

    // Smart default: follow active contract GPS path if present, else straightest non-U-turn branch
    const gpsIdx = branches.findIndex((b) => b.onGpsPath);
    if (gpsIdx >= 0) {
      this.selectedBranchIndex = gpsIdx;
      return;
    }
    let bestIdx = 0;
    let bestAbs = Infinity;
    for (let i = 0; i < branches.length; i++) {
      const a = Math.abs(branches[i].turnDeg);
      if (a < bestAbs) {
        bestAbs = a;
        bestIdx = i;
      }
    }
    this.selectedBranchIndex = bestIdx;
  }

  // ---------- Player controls ----------

  setNotch(notch: number) {
    const next = clamp(Math.round(notch), -1, 4);
    if (next !== this.notch) {
      this.notch = next;
      if (next !== 0) this.emergencyBrake = false;
    }
  }

  nudgeNotch(delta: number) {
    this.setNotch(this.notch + delta);
  }

  toggleEmergencyBrake() {
    this.emergencyBrake = !this.emergencyBrake;
    if (this.emergencyBrake) this.notch = 0;
  }

  setEmergencyBrake(on: boolean) {
    this.emergencyBrake = on;
    if (on) this.notch = 0;
  }

  selectBranch(index: number) {
    if (index < 0 || index >= this.cachedBranches.length) return;
    if (index !== this.selectedBranchIndex) {
      this.selectedBranchIndex = index;
      this.manualBranchOverride = true;
      this.events.onSwitch?.();
    }
  }

  cycleBranch(delta: number) {
    const len = this.cachedBranches.length;
    if (len <= 1) return;
    const next = (this.selectedBranchIndex + delta + len) % len;
    this.selectBranch(next);
  }

  setTimeScale(scale: 1 | 2 | 4) {
    this.timeScale = scale;
  }

  honk() {
    this.events.onHorn?.();
    this.pushToast('info', 'HOOOONK! 📯', 'Cleared track whistle sounded');
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    this.persist();
  }

  // ---------- Station actions ----------

  refreshContracts() {
    const anchor = this.atStation ? this.currentStationIdx : this.currentEdge?.to ?? this.currentStationIdx;
    this.availableContracts = generateContracts(this.graph, anchor, this.getLoco(), this.upgrades, 4);
  }

  acceptContract(contractId: string): boolean {
    const found = this.availableContracts.find((c) => c.id === contractId);
    if (!found) return false;
    this.activeContract = { ...found };
    this.manualBranchOverride = false;
    this.recomputeGpsPath();
    this.updateBranches();
    this.pushToast(
      'contract',
      `Contract Accepted: ${found.toName}`,
      `${found.title} · ${found.distanceKm} km`,
      `₹${found.baseReward.toLocaleString('en-IN')}`,
    );
    this.events.onSwitch?.();
    return true;
  }

  cancelContract() {
    if (!this.activeContract) return;
    this.pushToast('warning', 'Contract cancelled', `${this.activeContract.fromCode} → ${this.activeContract.toCode}`);
    this.activeContract = null;
    this.remainingGpsPath = [];
    this.remainingContractKm = 0;
    this.manualBranchOverride = false;
    this.updateBranches();
  }

  refuel(full = true): boolean {
    const st = this.getEffective();
    const missing = Math.max(0, st.fuelCapacity - this.fuel);
    if (missing < 1) return false;
    const costPerL = REFUEL_COST_PER_LITER;
    const affordableL = Math.floor(this.money / costPerL);
    const amount = full ? Math.min(missing, affordableL) : Math.min(missing, 100, affordableL);
    if (amount < 1) {
      this.pushToast('warning', 'Insufficient ₹ for fuel', 'Take a contract or use Emergency Tow');
      return false;
    }
    const cost = Math.round(amount * costPerL);
    this.money -= cost;
    this.fuel = Math.min(st.fuelCapacity, this.fuel + amount);
    this.pushToast('info', `Refuelled +${Math.round(amount)} L`, undefined, `−₹${cost.toLocaleString('en-IN')}`);
    this.persist();
    return true;
  }

  repair(): boolean {
    const st = this.getEffective();
    const missing = Math.max(0, st.maxHull - this.hull);
    if (missing < 1) return false;
    const affordable = Math.floor(this.money / REPAIR_COST_PER_POINT);
    const amount = Math.min(missing, affordable);
    if (amount < 1) {
      this.pushToast('warning', 'Insufficient ₹ for repairs');
      return false;
    }
    const cost = Math.round(amount * REPAIR_COST_PER_POINT);
    this.money -= cost;
    this.hull = Math.min(st.maxHull, this.hull + amount);
    this.pushToast('info', `Repaired +${Math.round(amount)} hull`, undefined, `−₹${cost.toLocaleString('en-IN')}`);
    this.persist();
    return true;
  }

  emergencyTow() {
    const st = this.getEffective();
    const fee = Math.min(this.money, TOW_COST);
    this.money -= fee;
    this.fuel = Math.max(this.fuel, st.fuelCapacity * 0.45);
    this.hull = Math.max(this.hull, st.maxHull * 0.5);
    this.speedKmh = 0;
    this.notch = 0;
    this.emergencyBrake = false;
    this.atStation = true;
    this.currentEdge = null;
    this.edgeProgressKm = 0;
    this.recomputeGpsPath();
    this.updateBranches();
    this.pushToast('warning', 'Emergency Rail Tow', `Towed to ${this.graph.stations[this.currentStationIdx][1]}`, fee > 0 ? `−₹${fee.toLocaleString('en-IN')}` : 'Free');
    this.persist();
  }

  buyOrEquipLoco(locoId: string): boolean {
    const spec = LOCO_BY_ID.get(locoId);
    if (!spec) return false;
    if (this.ownedLocos.has(locoId)) {
      this.locoId = locoId;
      const st = this.getEffective();
      this.fuel = Math.min(st.fuelCapacity, Math.max(this.fuel, st.fuelCapacity * 0.5));
      this.hull = st.maxHull;
      this.pushToast('upgrade', `Equipped ${spec.name}`, spec.role);
      this.events.onSwitch?.();
      this.persist();
      return true;
    }
    if (this.money < spec.price) {
      this.pushToast('warning', `Need ₹${spec.price.toLocaleString('en-IN')}`, `Short by ₹${(spec.price - this.money).toLocaleString('en-IN')}`);
      return false;
    }
    this.money -= spec.price;
    this.ownedLocos.add(locoId);
    this.locoId = locoId;
    const st = this.getEffective();
    this.fuel = st.fuelCapacity;
    this.hull = st.maxHull;
    this.xp += 250;
    this.pushToast('upgrade', `Purchased ${spec.name}!`, spec.role, '+250 XP');
    this.events.onContractComplete?.();
    this.persist();
    return true;
  }

  buyUpgrade(key: UpgradeKey): boolean {
    const cur = this.upgrades[key];
    if (cur >= MAX_UPGRADE_LEVEL) return false;
    const cost = getUpgradeCost(key, cur);
    if (this.money < cost) {
      this.pushToast('warning', `Need ₹${cost.toLocaleString('en-IN')} for upgrade`);
      return false;
    }
    this.money -= cost;
    this.upgrades[key] = cur + 1;
    const st = this.getEffective();
    if (key === 'tank') this.fuel = st.fuelCapacity;
    if (key === 'brakes') this.hull = st.maxHull;
    this.xp += 120;
    this.pushToast('upgrade', `${key.toUpperCase()} upgraded to Lv.${cur + 1}`, undefined, '+120 XP');
    this.events.onDiscovery?.(true);
    this.persist();
    return true;
  }

  /** Fast-jump to any discovered hub (convenient for open-world exploration). */
  fastTravelTo(stationIdx: number): boolean {
    if (!this.discoveredStations.has(stationIdx) || !this.graph.mainComponent.has(stationIdx)) return false;
    this.currentStationIdx = stationIdx;
    this.currentEdge = null;
    this.edgeProgressKm = 0;
    this.atStation = true;
    this.speedKmh = 0;
    this.notch = 0;
    this.emergencyBrake = false;
    this.manualBranchOverride = false;
    const edges = this.graph.adj[stationIdx] ?? [];
    if (edges.length > 0) this.headingDeg = edges[0].bearing;
    this.revealAround(stationIdx);
    this.refreshContracts();
    this.recomputeGpsPath();
    this.updateBranches();
    this.pushToast('info', `Teleported to ${this.graph.stations[stationIdx][1]}`, this.graph.stations[stationIdx][0]);
    this.persist();
    return true;
  }

  resetProgress() {
    this.money = 12000;
    this.xp = 0;
    this.locoId = 'wap4';
    this.ownedLocos = new Set(['wap4']);
    this.upgrades = DEFAULT_UPGRADES();
    this.stats = DEFAULT_STATS();
    this.discoveredStations.clear();
    this.discoveredStates.clear();
    this.discoveredZones.clear();
    this.discoveryVersion += 1;
    this.currentStationIdx = this.graph.defaultStartStation();
    this.currentEdge = null;
    this.edgeProgressKm = 0;
    this.atStation = true;
    this.speedKmh = 0;
    this.notch = 0;
    this.emergencyBrake = false;
    this.activeContract = null;
    this.remainingGpsPath = [];
    this.remainingContractKm = 0;
    const st = this.getEffective();
    this.fuel = st.fuelCapacity;
    this.hull = st.maxHull;
    this.revealAround(this.currentStationIdx, true);
    this.refreshContracts();
    this.updateBranches();
    this.toasts = [];
    this.pushToast('info', 'New career started', `Departing from ${this.graph.stations[this.currentStationIdx][1]}`);
    this.persist();
  }

  // ---------- Main Simulation Tick ----------

  step(rawDtSec: number, trafficSnapshot: Snapshot | null) {
    const dt = clamp(rawDtSec, 0, 0.1);
    const simDt = dt * this.timeScale;
    this.elapsedSec += dt;

    // Fade screen FX & expire old toasts
    this.screenShake = Math.max(0, this.screenShake - dt * 2.8);
    this.incidentFlash = Math.max(0, this.incidentFlash - dt * 2.2);
    this.signalCooldownSec = Math.max(0, this.signalCooldownSec - dt);
    this.incidentCooldownSec = Math.max(0, this.incidentCooldownSec - dt);
    if (this.toasts.length > 0) {
      this.toasts = this.toasts.filter((t) => this.elapsedSec - t.createdAt < 5.5);
    }

    const eff = this.getEffective();
    const edgeLimit = this.currentEdge ? Math.min(eff.maxSpeedKmh, this.currentEdge.speedLimitKmh + 22) : eff.maxSpeedKmh;

    // Handle contract countdown while driving
    if (this.activeContract) {
      this.activeContract.remainingSec -= simDt * 0.85;
      if (this.activeContract.remainingSec <= 0) {
        this.stats.contractsFailed += 1;
        this.pushToast('warning', 'Contract expired!', `${this.activeContract.fromCode} → ${this.activeContract.toCode} ran out of time`);
        this.activeContract = null;
        this.remainingGpsPath = [];
        this.remainingContractKm = 0;
        this.events.onIncident?.();
      }
    }

    // ---- Physics & Throttle ----
    let targetAccel = 0;
    const hasFuel = this.fuel > 0;

    if (this.emergencyBrake) {
      const decel = eff.brake * 1.9;
      if (Math.abs(this.speedKmh) <= decel * simDt) this.speedKmh = 0;
      else this.speedKmh -= Math.sign(this.speedKmh) * decel * simDt;
    } else if (this.notch === -1) {
      if (this.speedKmh > 1) {
        targetAccel = -eff.brake;
      } else if (hasFuel && !this.atStation) {
        const revMax = -28;
        targetAccel = this.speedKmh > revMax ? -eff.accel * 0.55 : 0;
      } else {
        this.speedKmh = 0;
      }
      this.speedKmh += targetAccel * simDt;
    } else if (this.notch === 0) {
      // Gentle rolling friction / coasting
      const drag = 5.5;
      if (Math.abs(this.speedKmh) <= drag * simDt) this.speedKmh = 0;
      else this.speedKmh -= Math.sign(this.speedKmh) * drag * simDt;
    } else if (hasFuel) {
      const frac = this.notch / 4;
      const desiredSpeed = edgeLimit * frac;
      if (this.speedKmh < desiredSpeed) {
        targetAccel = eff.accel * (0.45 + 0.65 * frac);
        this.speedKmh = Math.min(desiredSpeed, this.speedKmh + targetAccel * simDt);
      } else {
        // Gentle engine braking down toward notch target speed
        this.speedKmh = Math.max(desiredSpeed, this.speedKmh - eff.brake * 0.35 * simDt);
      }
    } else {
      // Out of fuel: coast to halt
      const drag = 9.0;
      if (Math.abs(this.speedKmh) <= drag * simDt) this.speedKmh = 0;
      else this.speedKmh -= Math.sign(this.speedKmh) * drag * simDt;
    }

    this.speedKmh = clamp(this.speedKmh, -30, eff.maxSpeedKmh);
    if (this.speedKmh > this.stats.topSpeedKmh) this.stats.topSpeedKmh = Math.round(this.speedKmh);

    // ---- Departing a station ----
    if (this.atStation && this.speedKmh > 0.5 && this.cachedBranches.length > 0) {
      const chosen = this.cachedBranches[clamp(this.selectedBranchIndex, 0, this.cachedBranches.length - 1)];
      this.currentEdge = chosen.edge;
      this.edgeProgressKm = 0;
      this.atStation = false;
      this.headingDeg = chosen.edge.bearing;
      this.manualBranchOverride = false;
      this.recomputeGpsPath();
      this.updateBranches();
    }

    // ---- Advance along track edge ----
    if (!this.atStation && this.currentEdge && Math.abs(this.speedKmh) > 0.05) {
      const distStepKm = (this.speedKmh / 3600) * simDt * BASE_DISTANCE_SCALE;
      const absKm = Math.abs(distStepKm);
      this.edgeProgressKm += distStepKm;
      this.stats.distanceKm += absKm;

      // Fuel burn scales with throttle notch & locomotive efficiency
      if (this.notch > 0) {
        const burnMult = 0.55 + (this.notch / 4) * 0.75;
        this.fuel = Math.max(0, this.fuel - absKm * eff.fuelPerKm * burnMult * 0.22);
      }

      if (this.activeContract) {
        this.remainingContractKm = Math.max(0, Math.round(this.remainingContractKm - distStepKm));
      }

      // Check reverse back into origin station
      if (this.edgeProgressKm <= 0) {
        this.arriveAtStation(this.currentEdge.from, true);
      } else if (this.edgeProgressKm >= this.currentEdge.distKm) {
        const overshot = this.edgeProgressKm - this.currentEdge.distKm;
        const arrivedIdx = this.currentEdge.to;

        // Check red signal violation when flying into a blocked junction
        if (this.signal === 'red' && this.speedKmh > 25 && this.incidentCooldownSec <= 0) {
          this.handleIncident('Ran a RED signal!', 900, 12, 'red');
        } else if (this.signal === 'yellow' && this.speedKmh <= 65 && this.yieldedForEdgeId !== this.currentEdge.id) {
          this.yieldedForEdgeId = this.currentEdge.id;
          this.stats.signalsPassedSafely += 1;
          this.money += 180;
          this.xp += 18;
        }

        const isContractDest = this.activeContract?.toIdx === arrivedIdx;
        if (isContractDest) {
          // Smooth arrival into contract destination
          this.arriveAtStation(arrivedIdx, false);
          this.completeContract();
        } else {
          // Continue through junction seamlessly onto selected branch!
          this.currentStationIdx = arrivedIdx;
          this.revealAround(arrivedIdx);
          const nextBranches = this.cachedBranches;
          if (nextBranches.length === 0) {
            this.arriveAtStation(arrivedIdx, false);
          } else {
            const pick = nextBranches[clamp(this.selectedBranchIndex, 0, nextBranches.length - 1)];
            this.currentEdge = pick.edge;
            this.edgeProgressKm = Math.min(overshot, pick.edge.distKm * 0.4);
            this.headingDeg = pick.edge.bearing;
            this.manualBranchOverride = false;
            this.recomputeGpsPath();
            this.updateBranches();
          }
        }
      }
    }

    // ---- Traffic & Kavach Signal Scanning (throttled ~5x/sec) ----
    this.trafficScanTimer -= dt;
    if (this.trafficScanTimer <= 0) {
      this.trafficScanTimer = 0.2;
      this.updateTrafficAndSignal(trafficSnapshot);
    }

    // ---- Periodic auto-save ----
    this.saveTimer += dt;
    if (this.saveTimer >= 6) {
      this.saveTimer = 0;
      this.persist();
    }
  }

  private arriveAtStation(stationIdx: number, reversed: boolean) {
    this.currentStationIdx = stationIdx;
    this.currentEdge = null;
    this.edgeProgressKm = 0;
    this.atStation = true;
    if (reversed || this.speedKmh < 0) this.speedKmh = 0;
    if (this.speedKmh < 20) this.speedKmh = 0;
    this.manualBranchOverride = false;
    this.revealAround(stationIdx);
    this.refreshContracts();
    this.recomputeGpsPath();
    this.updateBranches();
    this.persist();
  }

  private completeContract() {
    const job = this.activeContract;
    if (!job) return;
    this.activeContract = null;
    this.remainingGpsPath = [];
    this.remainingContractKm = 0;

    const timeRatio = clamp(job.remainingSec / Math.max(1, job.timeLimitSec), 0, 1);
    const speedBonus = Math.round((job.baseReward * 0.35 * timeRatio) / 50) * 50;
    const cleanBonus = job.incidents === 0 ? Math.round((job.baseReward * 0.2) / 50) * 50 : 0;
    const totalPay = job.baseReward + speedBonus + cleanBonus;
    const xpGain = job.xpReward + (job.incidents === 0 ? 45 : 0);

    this.money += totalPay;
    this.xp += xpGain;
    this.stats.contractsCompleted += 1;
    this.speedKmh = 0;
    this.notch = 0;

    this.pushToast(
      'contract',
      `Delivered at ${job.toName}!`,
      cleanBonus > 0 ? `On-time +₹${speedBonus.toLocaleString('en-IN')} · Clean run +₹${cleanBonus.toLocaleString('en-IN')}` : `Time bonus +₹${speedBonus.toLocaleString('en-IN')}`,
      `+₹${totalPay.toLocaleString('en-IN')} · +${xpGain} XP`,
    );
    this.events.onContractComplete?.();
    this.refreshContracts();
    this.persist();
  }

  private handleIncident(message: string, fine: number, hullDmg: number, kind: 'red' | 'collision') {
    this.incidentCooldownSec = 4.0;
    this.screenShake = 1;
    this.incidentFlash = 1;
    const actualFine = Math.min(this.money, fine);
    this.money -= actualFine;
    this.hull = Math.max(10, this.hull - hullDmg);
    this.speedKmh = Math.min(this.speedKmh, 22);
    this.notch = 0;
    if (this.activeContract) this.activeContract.incidents += 1;
    if (kind === 'red') this.stats.redSignalsViolated += 1;
    else this.stats.collisions += 1;
    this.pushToast('warning', message, `Safety fine applied`, actualFine > 0 ? `−₹${actualFine.toLocaleString('en-IN')}` : undefined);
    this.events.onIncident?.();
  }

  private updateTrafficAndSignal(snapshot: Snapshot | null) {
    const pos = this.getPosition();
    const eff = this.getEffective();
    const alerts: TrafficAlert[] = [];
    let worstSignal: SignalAspect = 'green';
    let reason = 'Clear track ahead';

    if (snapshot && snapshot.live.length > 0) {
      const scanKm = Math.max(45, eff.radarRadiusKm * 0.72);
      const latTol = scanKm / 105;
      const lonTol = scanKm / (Math.max(0.4, Math.cos((pos.lat * Math.PI) / 180)) * 105);

      for (let i = 0; i < snapshot.live.length; i++) {
        const t: LiveTrain = snapshot.live[i];
        if (Math.abs(t.lat - pos.lat) > latTol || Math.abs(t.lon - pos.lon) > lonTol) continue;
        const d = haversineKm(pos.lat, pos.lon, t.lat, t.lon);
        if (d > scanKm) continue;

        // Check if train is roughly ahead in the player's heading cone (±55°)
        const brgTo = Math.atan2(t.lon - pos.lon, t.lat - pos.lat) * (180 / Math.PI);
        const rel = Math.abs((((brgTo - this.headingDeg) + 540) % 360) - 180);
        const ahead = rel <= 58;

        const level: TrafficAlert['level'] = ahead && d < 12 ? 'danger' : ahead && d < 26 ? 'caution' : 'caution';
        if (ahead && d < 28) {
          alerts.push({
            trainId: t.train.id,
            trainName: t.train.name,
            catKey: t.train.catKey,
            lat: t.lat,
            lon: t.lon,
            distKm: d,
            speedKmh: t.speedKmh,
            ahead,
            level,
          });
        }

        // Physical collision check while moving fast right on top of another active train
        if (!this.atStation && this.speedKmh > 25 && ahead && d < 1.6 && this.incidentCooldownSec <= 0) {
          this.handleIncident(`Near-miss with ${t.train.id}!`, 1400, 18, 'collision');
        }
      }
    }

    alerts.sort((a, b) => a.distKm - b.distKm);
    this.nearbyTraffic = alerts.slice(0, 4);

    if (alerts.length > 0) {
      const closest = alerts[0];
      if (closest.distKm < 7.5) {
        worstSignal = 'red';
        reason = `${closest.trainId} crossing ${closest.distKm.toFixed(1)} km ahead`;
      } else if (closest.distKm < 20) {
        worstSignal = 'yellow';
        reason = `Traffic ahead: ${closest.trainId} (${closest.distKm.toFixed(0)} km)`;
      }
    }

    // Junction caution when approaching a major multi-track station at very high speed
    if (worstSignal === 'green' && this.currentEdge && this.cachedBranches.length >= 3) {
      const distNext = Math.max(0, this.currentEdge.distKm - this.edgeProgressKm);
      if (distNext < 12 && this.speedKmh > 125) {
        worstSignal = 'yellow';
        reason = `High speed into junction (${distNext.toFixed(0)} km)`;
      }
    }

    if (worstSignal === 'red' && this.lastAlertSignal !== 'red' && this.signalCooldownSec <= 0 && this.speedKmh > 15) {
      this.events.onSignalAlert?.();
      this.signalCooldownSec = 6;
    }

    this.lastAlertSignal = worstSignal;
    this.signal = worstSignal;
    this.signalReason = reason;
  }

  persist() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const payload: SavedGameState = {
        version: SAVE_VERSION,
        money: Math.round(this.money),
        xp: Math.round(this.xp),
        currentStationIdx: this.atStation ? this.currentStationIdx : this.currentEdge?.from ?? this.currentStationIdx,
        locoId: this.locoId,
        ownedLocos: Array.from(this.ownedLocos),
        upgrades: this.upgrades,
        fuel: Math.round(this.fuel * 10) / 10,
        hull: Math.round(this.hull),
        discoveredStations: Array.from(this.discoveredStations),
        discoveredStates: Array.from(this.discoveredStates),
        discoveredZones: Array.from(this.discoveredZones),
        stats: this.stats,
        soundEnabled: this.soundEnabled,
      };
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    } catch {
      /* ignore quota / private-browsing errors */
    }
  }

  getHudSnapshot(): GameHudSnapshot {
    const pos = this.getPosition();
    const loco = this.getLoco();
    const eff = this.getEffective();
    const lvl = levelFromXp(this.xp);
    const curSt = this.graph.stations[this.currentStationIdx];
    const nextIdx = this.currentEdge ? this.currentEdge.to : this.currentStationIdx;
    const nextSt = this.graph.stations[nextIdx];
    const edgeDistKm = this.currentEdge ? this.currentEdge.distKm : 0;
    const edgeProgress = edgeDistKm > 0 ? clamp(this.edgeProgressKm / edgeDistKm, 0, 1) : 0;
    const distToNextKm = this.currentEdge ? Math.max(0, edgeDistKm - this.edgeProgressKm) : 0;

    return {
      lat: pos.lat,
      lon: pos.lon,
      bearing: this.headingDeg,
      speedKmh: this.speedKmh,
      speedLimitKmh: this.currentEdge ? this.currentEdge.speedLimitKmh : eff.maxSpeedKmh,
      locoMaxSpeedKmh: eff.maxSpeedKmh,
      notch: this.notch,
      emergencyBrake: this.emergencyBrake,
      atStation: this.atStation,
      currentStationIdx: this.currentStationIdx,
      currentStationCode: curSt[0],
      currentStationName: curSt[1],
      currentStationState: curSt[4],
      currentStationZone: curSt[5],
      nextStationIdx: nextIdx,
      nextStationCode: nextSt[0],
      nextStationName: nextSt[1],
      edgeDistKm,
      edgeProgress,
      distToNextKm,
      branches: this.cachedBranches,
      selectedBranchIndex: this.selectedBranchIndex,
      signal: this.signal,
      signalReason: this.signalReason,
      nearbyTraffic: this.nearbyTraffic,
      money: Math.round(this.money),
      xp: Math.round(this.xp),
      level: lvl.level,
      levelProgress: lvl.levelProgress,
      xpForNextLevel: lvl.xpForNextLevel,
      fuel: this.fuel,
      fuelCapacity: eff.fuelCapacity,
      hull: this.hull,
      maxHull: eff.maxHull,
      loco,
      ownedLocos: Array.from(this.ownedLocos),
      upgrades: { ...this.upgrades },
      discoveredStationsCount: this.discoveredStations.size,
      totalStationsCount: this.graph.mainComponent.size,
      discoveredStatesCount: this.discoveredStates.size,
      totalStatesCount: this.graph.states.length,
      discoveredZonesCount: this.discoveredZones.size,
      totalZonesCount: this.graph.zones.length,
      stats: { ...this.stats },
      activeContract: this.activeContract ? { ...this.activeContract } : null,
      availableContracts: this.availableContracts,
      remainingGpsPath: this.remainingGpsPath,
      remainingContractKm: this.remainingContractKm,
      timeScale: this.timeScale,
      radarRadiusKm: eff.radarRadiusKm,
      refuelCostPerLiter: REFUEL_COST_PER_LITER,
      repairCostPerPoint: REPAIR_COST_PER_POINT,
      soundEnabled: this.soundEnabled,
      screenShake: this.screenShake,
      incidentFlash: this.incidentFlash,
      toasts: this.toasts,
    };
  }
}
