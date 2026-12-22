import { describe, expect, it } from 'vitest';
import { RadarEngine } from '../lib/engine';
import type { RadarData } from '../lib/types';
import { generateContracts } from './contracts';
import { GameSimulation } from './engine';
import { RailGraph, angleDiffDeg, compassLabel, turnDirectionLabel } from './graph';
import { effectiveStats, getUpgradeCost, levelFromXp, LOCOMOTIVES } from './locomotives';

function makeMockRadar(): RadarEngine {
  // Small connected Indian corridor: NDLS -> GZB -> ALJN -> TDL -> AGC -> GWL -> JHS
  // plus a branch from GZB -> CNB-alt -> MB
  const data: RadarData = {
    meta: {
      generatedAt: '2026-12-22T00:00:00Z',
      timezone: 'Asia/Kolkata',
      trainCount: 2,
      stationCount: 7,
      categoryCounts: [1, 1, 0, 0],
      attribution: 'test',
    },
    categories: ['premium', 'superfast', 'express', 'passenger'],
    stations: [
      ['NDLS', 'New Delhi', 28.6419, 77.2194, 'Delhi', 'NR'],
      ['GZB', 'Ghaziabad', 28.6499, 77.429, 'Uttar Pradesh', 'NR'],
      ['ALJN', 'Aligarh Jn', 27.8974, 78.088, 'Uttar Pradesh', 'NCR'],
      ['AGC', 'Agra Cantt', 27.1592, 77.9912, 'Uttar Pradesh', 'NCR'],
      ['GWL', 'Gwalior', 26.2183, 78.1828, 'Madhya Pradesh', 'NCR'],
      ['JHS', 'Jhansi', 25.4484, 78.5685, 'Uttar Pradesh', 'NCR'],
      ['MB', 'Moradabad', 28.8386, 78.7733, 'Uttar Pradesh', 'NR'],
    ],
    trains: [
      {
        n: '12002',
        m: 'Shatabdi Exp',
        t: 'Shat',
        c: 0,
        s: 0,
        d: 5,
        o: 360,
        r: 127,
        k: 410,
        u: 280,
        p: [0, 0, 0, 1, 20, 22, 2, 70, 72, 3, 125, 128, 4, 195, 198, 5, 280, 280],
      },
      {
        n: '14206',
        m: 'Delhi Moradabad Exp',
        t: 'SF',
        c: 1,
        s: 0,
        d: 6,
        o: 400,
        r: 127,
        k: 165,
        u: 180,
        p: [0, 0, 0, 1, 25, 27, 6, 180, 180],
      },
    ],
  };
  return new RadarEngine(data);
}

describe('RailGraph', () => {
  it('builds a connected graph, hubs, and shortest path with A*', () => {
    const graph = new RailGraph(makeMockRadar());
    expect(graph.mainComponent.size).toBe(7);
    expect(graph.defaultStartStation()).toBe(1);
    expect(graph.states).toContain('Delhi');
    expect(graph.states).toContain('Uttar Pradesh');
    expect(graph.states).toContain('Madhya Pradesh');

    const routed = graph.findPath(0, 5);
    expect(routed).not.toBeNull();
    expect(routed!.path).toEqual([0, 1, 2, 3, 4, 5]);
    expect(routed!.distKm).toBeGreaterThan(300);

    const branch = graph.findPath(0, 6);
    expect(branch!.path).toEqual([0, 1, 6]);
  });

  it('sorts outgoing junction branches and computes compass/turn labels', () => {
    const graph = new RailGraph(makeMockRadar());
    // Arriving at GZB (1) heading east (~85 deg), outgoing are NDLS (west), ALJN (SE), MB (east)
    const branches = graph.getBranches(1, 85, 2);
    expect(branches.length).toBe(3);
    expect(branches.some((b) => b.onGpsPath && b.edge.to === 2)).toBe(true);
    expect(compassLabel(0)).toBe('N');
    expect(compassLabel(90)).toBe('E');
    expect(angleDiffDeg(10, 350)).toBe(-20);
    expect(turnDirectionLabel(5)).toBe('Straight');
    expect(turnDirectionLabel(-45)).toBe('Left');
    expect(turnDirectionLabel(45)).toBe('Right');
  });
});

describe('Contracts & progression', () => {
  it('generates valid reachable contracts with positive rewards', () => {
    const graph = new RailGraph(makeMockRadar());
    const jobs = generateContracts(graph, 0, LOCOMOTIVES[0], { engine: 0, brakes: 0, tank: 0, radar: 0 }, 3);
    expect(jobs.length).toBeGreaterThan(0);
    for (const j of jobs) {
      expect(j.fromIdx).toBe(0);
      expect(j.toIdx).not.toBe(0);
      expect(j.path.length).toBeGreaterThanOrEqual(2);
      expect(j.baseReward).toBeGreaterThan(0);
      expect(j.timeLimitSec).toBeGreaterThan(0);
    }
  });

  it('scales locomotive stats and XP levels properly', () => {
    const base = effectiveStats(LOCOMOTIVES[0], { engine: 0, brakes: 0, tank: 0, radar: 0 });
    const maxed = effectiveStats(LOCOMOTIVES[0], { engine: 5, brakes: 5, tank: 5, radar: 5 });
    expect(maxed.maxSpeedKmh).toBeGreaterThan(base.maxSpeedKmh);
    expect(maxed.fuelCapacity).toBeGreaterThan(base.fuelCapacity);
    expect(maxed.fuelPerKm).toBeLessThan(base.fuelPerKm);
    expect(maxed.radarRadiusKm).toBeGreaterThan(base.radarRadiusKm);
    expect(getUpgradeCost('engine', 2)).toBeGreaterThan(getUpgradeCost('engine', 0));
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(900).level).toBeGreaterThan(1);
  });
});

describe('GameSimulation', () => {
  it('accelerates, departs station, burns fuel, and completes a contract', () => {
    const graph = new RailGraph(makeMockRadar());
    const sim = new GameSimulation(graph, {}, false);
    const startMoney = sim.money;
    const job = sim.availableContracts[0];
    expect(job).toBeDefined();
    expect(sim.acceptContract(job.id)).toBe(true);

    sim.setNotch(4);
    const startFuel = sim.fuel;
    // Step simulation until arrival or reasonable timeout
    for (let i = 0; i < 6000; i++) {
      sim.step(0.05, null);
      if (!sim.activeContract) break;
    }

    expect(sim.stats.distanceKm).toBeGreaterThan(20);
    expect(sim.fuel).toBeLessThan(startFuel);
    expect(sim.stats.contractsCompleted).toBe(1);
    expect(sim.money).toBeGreaterThan(startMoney);
    expect(sim.xp).toBeGreaterThan(0);
    expect(sim.discoveredStations.size).toBeGreaterThan(1);
  });

  it('handles emergency brake, upgrades, and refueling cleanly', () => {
    const graph = new RailGraph(makeMockRadar());
    const sim = new GameSimulation(graph, {}, false);
    sim.money = 100000;
    expect(sim.buyUpgrade('engine')).toBe(true);
    expect(sim.upgrades.engine).toBe(1);

    sim.setNotch(4);
    for (let i = 0; i < 80; i++) sim.step(0.05, null);
    expect(sim.speedKmh).toBeGreaterThan(15);

    sim.setEmergencyBrake(true);
    for (let i = 0; i < 200; i++) sim.step(0.05, null);
    expect(sim.speedKmh).toBe(0);

    sim.fuel = 100;
    expect(sim.refuel(true)).toBe(true);
    expect(sim.fuel).toBeCloseTo(sim.getEffective().fuelCapacity, 0);
  });

  it('raises yellow/red signal when live AI traffic is directly ahead', () => {
    const engine = makeMockRadar();
    const graph = new RailGraph(engine);
    const sim = new GameSimulation(graph, {}, false);
    const pos = sim.getPosition();
    const train = engine.trains[0];

    // Place a mock live train ~6 km directly east of NDLS
    sim.headingDeg = 90;
    sim.step(0.05, {
      mode: 'timetable',
      nowMs: Date.now(),
      nowMin: 0,
      dayIndex: 0,
      byId: new Map(),
      counts: [1, 0, 0, 0],
      total: 1,
      movingCount: 1,
      haltedCount: 0,
      avgSpeedKmh: 90,
      live: [
        {
          train,
          lat: pos.lat,
          lon: pos.lon + 0.06,
          bearing: 270,
          speedKmh: 90,
          phase: 'moving',
          segIndex: 0,
          progressMin: 5,
          coveredKm: 5,
          totalKm: 100,
          progress: 0.05,
          nextIdx: 1,
          etaMin: 5,
          originDepAbsMin: 0,
          dayOffset: 0,
          nextArrAbsMin: 10,
          haltDepAbsMin: null,
        },
      ],
    });
    // Force another traffic tick past 0.2s throttle
    sim.step(0.1, {
      mode: 'timetable',
      nowMs: Date.now(),
      nowMin: 0,
      dayIndex: 0,
      byId: new Map(),
      counts: [1, 0, 0, 0],
      total: 1,
      movingCount: 1,
      haltedCount: 0,
      avgSpeedKmh: 90,
      live: [
        {
          train,
          lat: pos.lat,
          lon: pos.lon + 0.06,
          bearing: 270,
          speedKmh: 90,
          phase: 'moving',
          segIndex: 0,
          progressMin: 5,
          coveredKm: 5,
          totalKm: 100,
          progress: 0.05,
          nextIdx: 1,
          etaMin: 5,
          originDepAbsMin: 0,
          dayOffset: 0,
          nextArrAbsMin: 10,
          haltDepAbsMin: null,
        },
      ],
    });

    // Advance one more small frame to cross 0.2s scan timer
    sim.step(0.1, {
      mode: 'timetable',
      nowMs: Date.now(),
      nowMin: 0,
      dayIndex: 0,
      byId: new Map(),
      counts: [1, 0, 0, 0],
      total: 1,
      movingCount: 1,
      haltedCount: 0,
      avgSpeedKmh: 90,
      live: [
        {
          train,
          lat: pos.lat,
          lon: pos.lon + 0.06,
          bearing: 270,
          speedKmh: 90,
          phase: 'moving',
          segIndex: 0,
          progressMin: 5,
          coveredKm: 5,
          totalKm: 100,
          progress: 0.05,
          nextIdx: 1,
          etaMin: 5,
          originDepAbsMin: 0,
          dayOffset: 0,
          nextArrAbsMin: 10,
          haltDepAbsMin: null,
        },
      ],
    });

    const hud = sim.getHudSnapshot();
    expect(hud.signal).toBe('red');
    expect(hud.nearbyTraffic.length).toBeGreaterThan(0);
  });
});
