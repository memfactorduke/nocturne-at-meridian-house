import { describe, expect, it } from 'vitest';
import {
  AETHER_DEPLETION_LOCKOUT_SEC,
  AETHER_MAX_DURATION_SEC,
  AETHER_RECHARGE_PER_SEC,
  ENEMY_SPECS,
  PLAYER_RADIUS,
} from '../constants';
import {
  checkObstacleCollision,
  computeCommsDelay,
  computeVisionPolygon,
  findPath,
  getEffectiveVisionRange,
  hasLineOfSight,
  normalizeAngle,
  resolveMovement,
  stepEnemies,
} from '../stealthAI';
import { GameSimulation } from '../simulation';
import {
  FLOORS,
  PORTALS,
  getFloor,
  getInteractableById,
  getLightLevelAt,
  getPortalById,
} from '../worldData';
import type {
  CommsPulse,
  EnemyState,
  FloorDef,
  FloorId,
  InputSnapshot,
  PlayerState,
  RunStats,
  SoundEvent,
} from '../../types/game';

const IDLE_INPUT: InputSnapshot = {
  up: false,
  down: false,
  left: false,
  right: false,
  crouch: false,
};

function makeOpenFloor(obstacles: FloorDef['obstacles'] = []): FloorDef {
  return {
    id: 1,
    code: '1F',
    name: 'Test Courtyard',
    subtitle: 'Unit Test Floor',
    environmentTag: 'TEST',
    width: 24,
    depth: 18,
    ambientLight: 0.4,
    skyMood: 'courtyard_night',
    floorColor: '#111',
    wallColor: '#222',
    accentColor: '#d4a853',
    zones: [],
    obstacles,
    lights: [],
    interactables: [],
  };
}

function makeFloorMap(overrideFloor1?: FloorDef): Record<FloorId, FloorDef> {
  return {
    0: getFloor(0),
    1: overrideFloor1 ?? getFloor(1),
    2: getFloor(2),
    3: getFloor(3),
    4: getFloor(4),
  };
}

function makeTestPlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    floor: 1,
    pos: { x: 10, z: 9 },
    facingRad: 0,
    velocity: { x: 0, z: 0 },
    crouching: false,
    moving: false,
    lightLevel: 0.6,
    noiseLevel: 0,
    onCreakyFloor: false,
    coins: 5,
    aetherCharge: 1,
    aetherActive: false,
    aetherLockout: 0,
    peekingPortalId: null,
    peekTargetFloor: null,
    peekTargetPos: null,
    visitedFloors: [1],
    inventory: [],
    discoveredClues: ['torn_telegram'],
    unreadClues: 0,
    flags: {},
    usedInteractables: [],
    walkPhase: 0,
    ...overrides,
  };
}

function makeTestEnemy(overrides: Partial<EnemyState> = {}): EnemyState {
  return {
    id: 'e_test',
    name: 'Test Watchman',
    archetype: 'watchman',
    floor: 1,
    pos: { x: 6, z: 9 },
    facingRad: 0,
    suspicion: 0,
    alertStage: 'unaware',
    behavior: 'patrol',
    vigilanceTimer: 0,
    targetPos: null,
    waypointIndex: 0,
    pauseTimer: 0,
    sweepTimer: 0,
    sweepOriginFacing: 0,
    commsCooldown: 0,
    lastStimulus: null,
    lastCommsFrom: null,
    bark: null,
    waypoints: [
      { x: 6, z: 9 },
      { x: 6, z: 12 },
    ],
    pauseSec: 0.5,
    walkPhase: 0,
    ...overrides,
  };
}

function makeStats(): RunStats {
  return {
    elapsedSec: 0,
    curiousTriggered: 0,
    alarmsTriggered: 0,
    commsRelaysCompleted: 0,
    radioSabotaged: false,
    peeksUsed: 0,
    aetherUses: 0,
    coinsTossed: 0,
  };
}

describe('Stealth AI, Coordination, & Simulation Engine', () => {
  // -------------------------------------------------------------------------
  // 1. Raycasted LOS & Vision Polygon Clipping + Collision
  // -------------------------------------------------------------------------
  it('1. blocks line of sight across walls/hedges, clears open space, and clips vision polygons', () => {
    const wallFloor = makeOpenFloor([
      {
        id: 'hedge_block',
        x: 9.0,
        z: 7.0,
        w: 1.5,
        d: 4.0,
        height: 2.2,
        propType: 'hedge',
        blocksMovement: true,
        blocksVision: true,
      },
      {
        id: 'low_railing',
        x: 9.0,
        z: 1.5,
        w: 1.5,
        d: 2.0,
        height: 1.0,
        propType: 'railing',
        blocksMovement: true,
        blocksVision: false,
      },
    ]);

    // Blocked by tall hedge
    expect(hasLineOfSight(wallFloor, { x: 6, z: 9 }, { x: 13, z: 9 })).toBe(false);
    // Clear around hedge
    expect(hasLineOfSight(wallFloor, { x: 6, z: 5 }, { x: 13, z: 5 })).toBe(true);
    // Vision-transparent railing does NOT block sight
    expect(hasLineOfSight(wallFloor, { x: 6, z: 2.5 }, { x: 13, z: 2.5 })).toBe(true);

    // Vision polygon clips rays hitting the hedge at x = 9.0
    const poly = computeVisionPolygon(wallFloor, { x: 6, z: 9 }, 0, Math.PI / 6, 8, 28);
    expect(poly.length).toBe(30); // origin + 29 ray endpoints
    expect(poly[0]).toEqual({ x: 6, z: 9 });
    const centerRay = poly[15]; // straight along +X (facingRad = 0)
    expect(centerRay.x).toBeCloseTo(9.0, 2);
    expect(centerRay.z).toBeCloseTo(9.0, 2);

    // Collision & sliding prevents entering obstacle
    expect(checkObstacleCollision(wallFloor, { x: 9.5, z: 9 }, PLAYER_RADIUS)).toBe(true);
    const slid = resolveMovement(wallFloor, { x: 8.4, z: 9.0 }, { x: 1.5, z: 1.0 }, PLAYER_RADIUS);
    expect(slid.x).toBeLessThanOrEqual(9.0 - PLAYER_RADIUS + 0.02);
    expect(slid.z).toBeGreaterThan(9.5);
  });

  // -------------------------------------------------------------------------
  // 2. Continuous Suspicion Buildup Physics
  // -------------------------------------------------------------------------
  it('2. fills suspicion continuously (not instant), faster in bright core than shadowed peripheral, and faster standing than crouched', () => {
    const floor = makeOpenFloor();
    const floors = makeFloorMap(floor);
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    const measureFill = (
      playerOpts: Partial<PlayerState>,
      enemyFacingRad: number,
      steps = 8
    ): number => {
      const enemy = makeTestEnemy({
        pos: { x: 6, z: 9 },
        facingRad: enemyFacingRad,
        waypoints: [{ x: 6, z: 9 }],
      });
      const player = makeTestPlayer({
        pos: { x: 9.2, z: 9 }, // 3.2m directly east of guard
        ...playerOpts,
      });
      const stats = makeStats();
      for (let i = 0; i < steps; i++) {
        stepEnemies({
          dt: 0.05,
          enemies: [enemy],
          commsPulses: [],
          newSounds: [],
          player,
          floors,
          portals: PORTALS,
          clockTimeSec: i * 0.05,
          stats,
          totalClues: 10,
          nextId,
        });
      }
      return enemy.suspicion;
    };

    const brightCoreStanding = measureFill({ lightLevel: 0.9, crouching: false }, 0);
    const brightCoreCrouched = measureFill({ lightLevel: 0.9, crouching: true }, 0);
    const shadowCoreStanding = measureFill({ lightLevel: 0.15, crouching: false }, 0);
    // Peripheral angle (~35 deg off facing; watchman core is 22 deg, peripheral is 48 deg)
    const shadowPeripheralCrouched = measureFill(
      { lightLevel: 0.15, crouching: true },
      (35 * Math.PI) / 180
    );

    // Must be continuous & finite (after 0.4s, well above 0 and strictly below 100)
    expect(brightCoreStanding).toBeGreaterThan(15);
    expect(brightCoreStanding).toBeLessThan(85);

    // Standing > Crouched in same conditions
    expect(brightCoreStanding).toBeGreaterThan(brightCoreCrouched * 1.25);
    // Bright > Shadow in same conditions
    expect(brightCoreStanding).toBeGreaterThan(shadowCoreStanding * 1.4);
    // Bright core standing dramatically faster than shadowed peripheral crouched
    expect(brightCoreStanding).toBeGreaterThan(shadowPeripheralCrouched * 3.0);
  });

  // -------------------------------------------------------------------------
  // 3. Slightly Alerted (Curious) -> Investigate -> Sweep -> Patrol + Vigilance
  // -------------------------------------------------------------------------
  it('3. transitions a slightly alerted (curious) guard to investigate targetPos, sweep, and return to patrol with heightened vigilance', () => {
    const floor = makeOpenFloor();
    const floors = makeFloorMap(floor);
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    const enemy = makeTestEnemy({
      pos: { x: 6, z: 9 },
      facingRad: 0,
      waypoints: [
        { x: 6, z: 9 },
        { x: 6, z: 12 },
      ],
      pauseSec: 0,
    });
    // Player is far away on another floor so only the creak stimulus drives the guard
    const player = makeTestPlayer({ floor: 2, pos: { x: 20, z: 16 } });
    const stats = makeStats();

    const creakSound: SoundEvent = {
      id: 'snd_creak',
      floor: 1,
      pos: { x: 9.5, z: 9.0 },
      maxRadius: 6.2,
      kind: 'creak',
      age: 0,
      duration: 0.9,
    };

    stepEnemies({
      dt: 0.05,
      enemies: [enemy],
      commsPulses: [],
      newSounds: [creakSound],
      player,
      floors,
      portals: PORTALS,
      clockTimeSec: 0,
      stats,
      totalClues: 10,
      nextId,
    });

    expect(enemy.alertStage).toBe('curious');
    expect(enemy.behavior).toBe('investigate');
    expect(enemy.targetPos).toEqual({ x: 9.5, z: 9.0 });
    expect(stats.curiousTriggered).toBe(1);

    let sawSweep = false;
    let sawReturningOrPatrol = false;

    // Simulate up to 14 seconds for guard to walk 3.5m, sweep for 2.8s, and return
    for (let step = 0; step < 280; step++) {
      stepEnemies({
        dt: 0.05,
        enemies: [enemy],
        commsPulses: [],
        newSounds: [],
        player,
        floors,
        portals: PORTALS,
        clockTimeSec: step * 0.05,
        stats,
        totalClues: 10,
        nextId,
      });

      if (enemy.behavior === 'sweep') {
        sawSweep = true;
        // Guard should have walked close to the stimulus location
        expect(Math.hypot(enemy.pos.x - 9.5, enemy.pos.z - 9.0)).toBeLessThan(0.75);
      }
      if (sawSweep && (enemy.behavior === 'returning' || enemy.behavior === 'patrol')) {
        sawReturningOrPatrol = true;
        break;
      }
    }

    expect(sawSweep).toBe(true);
    expect(sawReturningOrPatrol).toBe(true);
    expect(enemy.alertStage).toBe('unaware');
    expect(enemy.vigilanceTimer).toBeGreaterThan(10);
  });

  // -------------------------------------------------------------------------
  // 4. Archetype- & Distance-Dependent Coordination Delays
  // -------------------------------------------------------------------------
  it('4. scales coordination delay strictly by unit archetype, cross-species link, distance, and cross-floor hops', () => {
    const watchmanToWatchman = computeCommsDelay('watchman', 'watchman', 8, false);
    const signalToWatchman = computeCommsDelay('signal_officer', 'watchman', 8, false);
    const signalToSignal = computeCommsDelay('signal_officer', 'signal_officer', 8, false);
    const houndToHound = computeCommsDelay('clockwork_hound', 'clockwork_hound', 6, false);
    const houndToWatchman = computeCommsDelay('clockwork_hound', 'watchman', 6, false);

    // Watchman whistle is strictly slower than Signal Officer radio
    expect(watchmanToWatchman).toBeGreaterThan(signalToWatchman);
    // Same-type radio-to-radio is faster than radio-to-watchman
    expect(signalToSignal).toBeLessThan(signalToWatchman);
    // Hound-to-Hound harmonic link is dramatically faster than Hound-to-Watchman
    expect(houndToHound).toBeLessThan(houndToWatchman);
    expect(houndToWatchman - houndToHound).toBeGreaterThan(1.3);

    // Distance scaling: farther distance -> strictly longer delay
    const nearDelay = computeCommsDelay('watchman', 'watchman', 3, false);
    const farDelay = computeCommsDelay('watchman', 'watchman', 10, false);
    expect(farDelay).toBeGreaterThan(nearDelay);

    // Cross-floor relay hop adds +0.55s
    const sameFloorRadio = computeCommsDelay('signal_officer', 'signal_officer', 8, false);
    const crossFloorRadio = computeCommsDelay('signal_officer', 'signal_officer', 8, true);
    expect(crossFloorRadio - sameFloorRadio).toBeCloseTo(0.55, 5);
  });

  // -------------------------------------------------------------------------
  // 5. Cross-Floor Signal Officer Radio Relay vs Sabotage
  // -------------------------------------------------------------------------
  it('5. relays Signal Officer alerts across adjacent floors before sabotage and blocks cross-floor radio once flags.radio_sabotaged is true', () => {
    const floors = makeFloorMap();
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    const runScenario = (radioSabotaged: boolean) => {
      const sender = makeTestEnemy({
        id: 'sig_f1',
        name: 'Signal Officer Halstead',
        archetype: 'signal_officer',
        floor: 1,
        pos: { x: 20, z: 8 },
        suspicion: 82,
        alertStage: 'alarmed',
        behavior: 'investigate',
        targetPos: { x: 18, z: 8 },
        commsCooldown: 0,
      });
      const receiverF2 = makeTestEnemy({
        id: 'sig_f2',
        name: 'Signal Officer Cross',
        archetype: 'signal_officer',
        floor: 2,
        pos: { x: 20, z: 9 },
        suspicion: 0,
        alertStage: 'unaware',
      });

      const pulses: CommsPulse[] = [];
      const player = makeTestPlayer({
        floor: 1,
        pos: { x: 2.2, z: 15.8 }, // out of sight so only comms drive receiver
        flags: radioSabotaged ? { radio_sabotaged: true } : {},
      });
      const stats = makeStats();

      let peakSuspicion = 0;
      let reachedAlarmed = false;

      // Step 2.0 seconds (radio cross-floor delay is ~0.87s)
      for (let i = 0; i < 40; i++) {
        stepEnemies({
          dt: 0.05,
          enemies: [sender, receiverF2],
          commsPulses: pulses,
          newSounds: [],
          player,
          floors,
          portals: PORTALS,
          clockTimeSec: i * 0.05,
          stats,
          totalClues: 10,
          nextId,
        });
        peakSuspicion = Math.max(peakSuspicion, receiverF2.suspicion);
        if (receiverF2.alertStage === 'alarmed') {
          reachedAlarmed = true;
        }
      }

      return { receiverF2, stats, peakSuspicion, reachedAlarmed };
    };

    const unsabotaged = runScenario(false);
    expect(unsabotaged.stats.commsRelaysCompleted).toBeGreaterThanOrEqual(1);
    expect(unsabotaged.peakSuspicion).toBeGreaterThanOrEqual(75);
    expect(unsabotaged.reachedAlarmed).toBe(true);
    expect(unsabotaged.receiverF2.lastCommsFrom).toBe('Signal Officer Halstead');

    const sabotaged = runScenario(true);
    expect(sabotaged.stats.commsRelaysCompleted).toBe(0);
    expect(sabotaged.peakSuspicion).toBe(0);
    expect(sabotaged.reachedAlarmed).toBe(false);
    expect(sabotaged.receiverF2.lastCommsFrom).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 6. Reaching 100% Suspicion Triggers 'caught' with Populated CaptureReport
  // -------------------------------------------------------------------------
  it('6. transitions simulation to phase="caught" with a detailed captureReport when suspicion hits 100%', () => {
    const sim = new GameSimulation();
    sim.startGame();

    const state = sim.getState();
    // Place player right in front of the courtyard watchman in plain sight
    const watchman = state.enemies.find((e) => e.id === 'watchman_courtyard')!;
    expect(watchman).toBeDefined();

    watchman.pos = { x: 8.5, z: 11.6 };
    watchman.facingRad = 0;
    watchman.suspicion = 0;
    state.player.floor = 1;
    state.player.pos = { x: 10.0, z: 11.6 }; // 1.5m directly in front of watchman

    // Advance up to 4 seconds until caught
    for (let i = 0; i < 80; i++) {
      sim.step(0.05, IDLE_INPUT);
      if (sim.getState().phase === 'caught') break;
    }

    const finalState = sim.getState();
    expect(finalState.phase).toBe('caught');
    expect(finalState.captureReport).not.toBeNull();
    expect(finalState.captureReport?.catcherId).toBe(watchman.id);
    expect(finalState.captureReport?.catcherName).toBe(watchman.name);
    expect(finalState.captureReport?.catcherArchetype).toBe('watchman');
    expect(finalState.captureReport?.triggerReason.length).toBeGreaterThan(10);
    expect(finalState.captureReport?.tacticalTip.length).toBeGreaterThan(10);

    // Retry checkpoint restores playing phase cleanly
    sim.retryCheckpoint();
    expect(sim.getState().phase).toBe('playing');
    expect(sim.getState().captureReport).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 7. Aether Lens (X-Ray) Drain, Lockout, & Full Recharge
  // -------------------------------------------------------------------------
  it('7. drains Aether Lens over AETHER_MAX_DURATION_SEC, enforces depletion lockout, and recharges back to 100%', () => {
    const sim = new GameSimulation();
    sim.startGame();

    expect(sim.getState().player.aetherCharge).toBe(1);
    expect(sim.getState().player.aetherActive).toBe(false);

    sim.toggleAetherLens();
    expect(sim.getState().player.aetherActive).toBe(true);
    expect(sim.getState().stats.aetherUses).toBe(1);

    // Halfway through AETHER_MAX_DURATION_SEC
    const halfSteps = Math.round((AETHER_MAX_DURATION_SEC / 2) / 0.1);
    for (let i = 0; i < halfSteps; i++) {
      sim.step(0.1, IDLE_INPUT);
    }
    expect(sim.getState().player.aetherActive).toBe(true);
    expect(sim.getState().player.aetherCharge).toBeCloseTo(0.5, 1);

    // Drain to empty
    for (let i = 0; i < halfSteps + 2; i++) {
      sim.step(0.1, IDLE_INPUT);
    }
    expect(sim.getState().player.aetherActive).toBe(false);
    expect(sim.getState().player.aetherCharge).toBe(0);
    expect(sim.getState().player.aetherLockout).toBeGreaterThan(0);

    // Attempting to re-enable during lockout must be refused
    sim.toggleAetherLens();
    expect(sim.getState().player.aetherActive).toBe(false);

    // Wait through lockout + full recharge time
    const waitTotalSec =
      AETHER_DEPLETION_LOCKOUT_SEC + 1 / AETHER_RECHARGE_PER_SEC + 0.5;
    const waitSteps = Math.ceil(waitTotalSec / 0.1);
    for (let i = 0; i < waitSteps; i++) {
      sim.step(0.1, IDLE_INPUT);
    }
    expect(sim.getState().player.aetherLockout).toBe(0);
    expect(sim.getState().player.aetherCharge).toBeCloseTo(1.0, 2);
  });

  // -------------------------------------------------------------------------
  // 8. End-to-End Mystery Progression (Valve -> Lift -> Cryptex -> Gear -> Clockwork -> Telescope -> Astrolabe -> Escape)
  // -------------------------------------------------------------------------
  it('8. completes the full vertical mystery progression from B1 Steam Valve to Roof Astrolabe and Escape Victory', () => {
    const sim = new GameSimulation();
    sim.startGame();

    const teleportTo = (floor: FloorId, x: number, z: number) => {
      const s = sim.getState();
      s.player.floor = floor;
      s.player.pos = { x, z };
      // Keep guards neutral so this test exercises the full puzzle/portal chain deterministically
      for (const e of s.enemies) {
        e.suspicion = 0;
        e.alertStage = 'unaware';
      }
    };

    // 1) Drop through 1F Storm Drain Grate to B1
    const grate = getPortalById('grate_courtyard_cistern')!;
    teleportTo(1, grate.fromPos.x, grate.fromPos.z);
    // Peek B1 first to verify live portal peek
    sim.togglePeek();
    expect(sim.getState().player.peekingPortalId).toBe(grate.id);
    expect(sim.getState().player.peekTargetFloor).toBe(0);
    // Traverse into B1
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(0);
    expect(sim.getState().player.peekingPortalId).toBeNull();

    // 2) Turn B1 Brass Steam Valve -> powers Freight Lift
    const valve = getInteractableById('boiler_steam_valve')!;
    teleportTo(0, valve.pos.x, valve.pos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.lift_powered).toBe(true);

    // 3) Ride Freight Lift B1 -> 1F -> 2F
    const lift01 = getPortalById('lift_b1_1f')!;
    teleportTo(0, lift01.fromPos.x, lift01.fromPos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(1);

    const lift12 = getPortalById('lift_1f_2f')!;
    teleportTo(1, lift12.fromPos.x, lift12.fromPos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(2);

    // 4) Open 2F Curator's Brass Safe with wrong combo first, then '739'
    const safe = getInteractableById('curator_safe')!;
    teleportTo(2, safe.pos.x, safe.pos.z);
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('puzzle');
    expect(sim.getState().activePuzzle?.type).toBe('cryptex');

    const badSafe = sim.submitPuzzleSolution('cryptex', '123');
    expect(badSafe.solved).toBe(false);
    expect(sim.getState().player.flags.safe_opened).toBeFalsy();

    const goodSafe = sim.submitPuzzleSolution('cryptex', '739');
    expect(goodSafe.solved).toBe(true);
    expect(sim.getState().phase).toBe('playing');
    expect(sim.getState().player.flags.safe_opened).toBe(true);
    expect(sim.getState().player.inventory).toContain('escapement_gear');
    expect(sim.getState().player.discoveredClues).toContain('burned_blueprint');

    // 5) Ride Freight Lift 2F -> 3F, sabotage Telegraph Relay Breaker, and wind Master Clockwork
    const lift23 = getPortalById('lift_2f_3f')!;
    teleportTo(2, lift23.fromPos.x, lift23.fromPos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(3);

    const breaker = getInteractableById('belfry_breaker')!;
    teleportTo(3, breaker.pos.x, breaker.pos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.radio_sabotaged).toBe(true);
    expect(sim.getState().stats.radioSabotaged).toBe(true);

    const clockwork = getInteractableById('master_clockwork')!;
    teleportTo(3, clockwork.pos.x, clockwork.pos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.belfry_hatch_open).toBe(true);

    // 6) Climb Skylight Hatch 3F -> 4F Roof Observatory
    const hatch = getPortalById('hatch_3f_4f')!;
    teleportTo(3, hatch.fromPos.x, hatch.fromPos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(4);

    // 7) Align Great Meridian Telescope to 240° (Sector IV)
    const telescope = getInteractableById('meridian_telescope')!;
    teleportTo(4, telescope.pos.x, telescope.pos.z);
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('puzzle');
    expect(sim.getState().activePuzzle?.type).toBe('telescope');

    expect(sim.submitPuzzleSolution('telescope', 120).solved).toBe(false);
    expect(sim.submitPuzzleSolution('telescope', 240).solved).toBe(true);
    expect(sim.getState().player.flags.astrolabe_unlocked).toBe(true);

    // 8) Claim Meridian Ledger from Astrolabe Core
    const astrolabe = getInteractableById('astrolabe_core')!;
    teleportTo(4, astrolabe.pos.x, astrolabe.pos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.has_ledger).toBe(true);
    expect(sim.getState().player.inventory).toContain('meridian_ledger');
    expect(sim.getState().player.discoveredClues).toContain('syndicate_dossier');

    // 9) Drop down Emergency Rope Chute 4F -> 1F and escape via Courtyard Outer Gate
    const chute = getPortalById('roof_chute_down')!;
    teleportTo(4, chute.fromPos.x, chute.fromPos.z);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(1);

    const escapeGate = getPortalById('escape_gate')!;
    teleportTo(1, escapeGate.fromPos.x, escapeGate.fromPos.z);
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('victory');
    expect(FLOORS.length).toBe(5);
  });

  // -------------------------------------------------------------------------
  // 9. Bonus: Verify World Geometry Integrity (all portals, interactables, waypoints are collision-free!)
  // -------------------------------------------------------------------------
  it('9. verifies all enemy specs and world portals/interactables sit in walkable space', () => {
    expect(Object.keys(ENEMY_SPECS).sort()).toEqual([
      'clockwork_hound',
      'sentinel',
      'signal_officer',
      'watchman',
    ]);

    for (const floor of FLOORS) {
      for (const inter of floor.interactables) {
        expect(
          checkObstacleCollision(floor, inter.pos, 0.25),
          `Interactable ${inter.id} on floor ${floor.id} collides with obstacle`
        ).toBe(false);
      }
    }

    for (const portal of PORTALS) {
      const fromFloor = getFloor(portal.fromFloor);
      const toFloor = getFloor(portal.toFloor);
      expect(
        checkObstacleCollision(fromFloor, portal.fromPos, PLAYER_RADIUS),
        `Portal ${portal.id} fromPos collides`
      ).toBe(false);
      expect(
        checkObstacleCollision(toFloor, portal.toPos, PLAYER_RADIUS),
        `Portal ${portal.id} toPos collides`
      ).toBe(false);
    }
  });

  // -------------------------------------------------------------------------
  // 10. Coin Toss Decoy, Sentinel Flanking Command, & 90° Camera-Relative Movement
  // -------------------------------------------------------------------------
  it('10. supports coin decoy attraction, sentinel portal flanking, and camera-relative 90° movement', () => {
    // 10a. Camera-relative W movement rotates 90° per cameraQuarterTurn
    const sim = new GameSimulation();
    sim.startGame();
    const s = sim.getState();
    s.player.floor = 1;
    s.player.pos = { x: 8.5, z: 11.6 }; // open spot in courtyard

    const measureUpVector = () => {
      const before = { ...sim.getState().player.pos };
      sim.step(0.05, { ...IDLE_INPUT, up: true });
      const after = sim.getState().player.pos;
      return { dx: after.x - before.x, dz: after.z - before.z };
    };

    // Quarter turn 0: azimuth = π/4 -> W moves (-cos, -sin) = (-, -)
    const v0 = measureUpVector();
    expect(v0.dx).toBeLessThan(-0.05);
    expect(v0.dz).toBeLessThan(-0.05);

    // Quarter turn 1: azimuth = 3π/4 -> W moves (+, -)
    sim.rotateCamera(1);
    s.player.pos = { x: 8.5, z: 11.6 };
    const v1 = measureUpVector();
    expect(v1.dx).toBeGreaterThan(0.05);
    expect(v1.dz).toBeLessThan(-0.05);

    // 10b. Coin toss lands off-axis and draws nearby guard away from player into curious investigation
    const watchman = sim.getState().enemies.find((e) => e.id === 'watchman_courtyard')!;
    watchman.pos = { x: 11.4, z: 11.6 };
    watchman.facingRad = Math.PI / 2; // facing south
    watchman.suspicion = 0;
    watchman.alertStage = 'unaware';
    sim.getState().player.pos = { x: 8.4, z: 14.8 }; // south of courtyard hedge, out of watchman's northern view

    const coinsBefore = sim.getState().player.coins;
    sim.tossCoin({ x: 11.4, z: 10.0 });
    expect(sim.getState().player.coins).toBe(coinsBefore - 1);

    for (let i = 0; i < 12; i++) {
      sim.step(0.05, IDLE_INPUT);
    }
    expect(watchman.alertStage).toBe('curious');
    expect(['investigate', 'sweep']).toContain(watchman.behavior);
    expect(watchman.lastStimulus).toBe('coin');

    // 10c. Master Sentinel command pulse assigns flanking behavior toward nearest portal
    const floors = makeFloorMap();
    let seq = 1;
    const sentinel = makeTestEnemy({
      id: 'sent_3',
      name: 'Captain Blackwood',
      archetype: 'sentinel',
      floor: 3,
      pos: { x: 14.6, z: 6.0 },
      suspicion: 85,
      alertStage: 'alarmed',
      targetPos: { x: 12.0, z: 4.5 },
      commsCooldown: 0,
    });
    const ally = makeTestEnemy({
      id: 'sig_3',
      name: 'Signal Officer Sterling',
      archetype: 'signal_officer',
      floor: 3,
      pos: { x: 9.4, z: 6.0 },
      suspicion: 0,
      alertStage: 'unaware',
    });
    const pulses: CommsPulse[] = [];
    const player = makeTestPlayer({ floor: 0, pos: { x: 3.5, z: 3.5 } });
    const stats = makeStats();

    for (let i = 0; i < 40; i++) {
      stepEnemies({
        dt: 0.05,
        enemies: [sentinel, ally],
        commsPulses: pulses,
        newSounds: [],
        player,
        floors,
        portals: PORTALS,
        clockTimeSec: i * 0.05,
        stats,
        totalClues: 10,
        nextId: (p) => `${p}_${seq++}`,
      });
    }

    expect(ally.behavior).toBe('flank');
    expect(ally.lastCommsFrom).toBe('Captain Blackwood');
    expect(ally.targetPos).not.toBeNull();
  });

  // -------------------------------------------------------------------------
  // 11. Regression (Blocker #1): Portal Peek is NOT invincibility; guard spots player & cancels peek
  // -------------------------------------------------------------------------
  it('11. keeps own-floor detection active during Portal Peek and auto-cancels peek when spotted', () => {
    const sim = new GameSimulation();
    sim.startGame();
    const s = sim.getState();

    const grate = getPortalById('grate_courtyard_cistern')!;
    const watchman = s.enemies.find((e) => e.id === 'watchman_courtyard')!;

    // Position player right at the Storm Drain Grate and begin peeking B1
    s.player.floor = 1;
    s.player.pos = { x: grate.fromPos.x, z: grate.fromPos.z };
    sim.togglePeek();
    expect(sim.getState().player.peekingPortalId).toBe(grate.id);
    expect(sim.getState().player.peekTargetFloor).toBe(0);

    // Place Watchman Mercer directly east looking straight at the player at the grate
    watchman.pos = { x: grate.fromPos.x + 2.8, z: grate.fromPos.z };
    watchman.facingRad = Math.PI; // facing west toward grate
    watchman.suspicion = 0;
    watchman.alertStage = 'unaware';

    let peekCancelled = false;
    let sawWarningToast = false;
    for (let i = 0; i < 30; i++) {
      sim.step(0.05, IDLE_INPUT);
      const cur = sim.getState();
      if (cur.player.peekingPortalId === null) {
        peekCancelled = true;
      }
      if (cur.toasts.some((t) => t.title === 'Watch your back!')) {
        sawWarningToast = true;
      }
      if (peekCancelled && sawWarningToast) break;
    }

    expect(peekCancelled).toBe(true);
    expect(sawWarningToast).toBe(true);
    expect(watchman.suspicion).toBeGreaterThanOrEqual(22);
  });

  // -------------------------------------------------------------------------
  // 12. Regression (Blocker #2): A* Pathfinding Around 1F Courtyard Hedge + Clean Sweep & Return
  // -------------------------------------------------------------------------
  it('12. pathfinds Watchman cleanly around the 1F courtyard hedge to investigate a coin, sweep, and return to patrol', () => {
    const floor1 = getFloor(1);
    const floors = makeFloorMap(floor1);
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    // Courtyard watchman starts directly north of f1_hedge_ne (x: 8.0..10.4, z: 4.4..5.5)
    const watchman = makeTestEnemy({
      id: 'watchman_courtyard',
      name: 'Watchman Mercer',
      archetype: 'watchman',
      floor: 1,
      pos: { x: 9.2, z: 2.8 },
      facingRad: Math.PI,
      waypoints: [
        { x: 11.4, z: 2.8 },
        { x: 5.2, z: 2.8 },
        { x: 5.2, z: 11.6 },
        { x: 11.4, z: 11.6 },
      ],
      pauseSec: 0.5,
    });

    // Coin lands directly south behind f1_hedge_ne (straight LOS blocked by hedge!)
    const coinPos = { x: 9.2, z: 6.4 };
    expect(hasLineOfSight(floor1, watchman.pos, coinPos)).toBe(false);

    // Verify A* computes a multi-waypoint obstacle-free path around the hedge
    const planned = findPath(floor1, watchman.pos, coinPos);
    expect(planned.length).toBeGreaterThan(1);

    const player = makeTestPlayer({ floor: 0, pos: { x: 3.5, z: 3.5 } });
    const stats = makeStats();
    const coinSound: SoundEvent = {
      id: 'snd_coin_hedge',
      floor: 1,
      pos: coinPos,
      maxRadius: 10.0,
      kind: 'coin',
      age: 0,
      duration: 1.0,
    };

    stepEnemies({
      dt: 0.05,
      enemies: [watchman],
      commsPulses: [],
      newSounds: [coinSound],
      player,
      floors,
      portals: PORTALS,
      clockTimeSec: 0,
      stats,
      totalClues: 10,
      nextId,
    });

    expect(watchman.behavior).toBe('investigate');

    let enteredSweep = false;
    let returnedToPatrol = false;
    let closestToCoin = Infinity;

    // Simulate up to 30 seconds — must never get permanently stuck!
    for (let step = 0; step < 600; step++) {
      stepEnemies({
        dt: 0.05,
        enemies: [watchman],
        commsPulses: [],
        newSounds: [],
        player,
        floors,
        portals: PORTALS,
        clockTimeSec: step * 0.05,
        stats,
        totalClues: 10,
        nextId,
      });

      const d = Math.hypot(watchman.pos.x - coinPos.x, watchman.pos.z - coinPos.z);
      closestToCoin = Math.min(closestToCoin, d);

      if (watchman.behavior === 'sweep') {
        enteredSweep = true;
      }
      if (enteredSweep && (watchman.behavior === 'patrol' || watchman.behavior === 'pause')) {
        returnedToPatrol = true;
        break;
      }
    }

    expect(closestToCoin).toBeLessThan(1.0);
    expect(enteredSweep).toBe(true);
    expect(returnedToPatrol).toBe(true);
    expect(watchman.alertStage).toBe('unaware');
  });

  // -------------------------------------------------------------------------
  // 13. Regression (Blocker #3): Tactical Alarm Pursuit Window + Portal Pursuit Across Floors
  // -------------------------------------------------------------------------
  it('13. sustains a >=1.2s tactical alarm pursuit window for comms delivery and chases across unlocked portals', () => {
    // 13a. Tactical alarm pursuit window allows Signal Officer radio relay to complete BEFORE capture
    const openFloor = makeOpenFloor();
    const floors = makeFloorMap(openFloor);
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    const sender = makeTestEnemy({
      id: 'sig_sender',
      name: 'Signal Officer Halstead',
      archetype: 'signal_officer',
      floor: 1,
      pos: { x: 6.0, z: 9.0 },
      facingRad: 0,
      suspicion: 71,
      alertStage: 'alarmed',
      behavior: 'investigate',
      targetPos: { x: 10.6, z: 9.0 },
      commsCooldown: 0,
    });
    const ally = makeTestEnemy({
      id: 'watch_ally',
      name: 'Watchman Graves',
      archetype: 'watchman',
      floor: 1,
      pos: { x: 14.0, z: 12.0 },
      facingRad: Math.PI,
      suspicion: 0,
      alertStage: 'unaware',
    });
    const player = makeTestPlayer({
      floor: 1,
      pos: { x: 10.6, z: 9.0 }, // 4.6m away so sender runs toward player while radioing
      lightLevel: 0.6,
    });
    const pulses: CommsPulse[] = [];
    const stats = makeStats();

    let relayDeliveredBeforeCapture = false;
    let timeToCaptureSec = 0;

    for (let step = 1; step <= 80; step++) {
      // Player backs away slowly to keep mid-range distance > 1.2m while staying in sightline
      player.pos.x = Math.min(18, sender.pos.x + 3.6);
      const res = stepEnemies({
        dt: 0.05,
        enemies: [sender, ally],
        commsPulses: pulses,
        newSounds: [],
        player,
        floors,
        portals: PORTALS,
        clockTimeSec: step * 0.05,
        stats,
        totalClues: 10,
        nextId,
      });
      if (stats.commsRelaysCompleted >= 1 && !res.captureReport) {
        relayDeliveredBeforeCapture = true;
      }
      if (res.captureReport) {
        timeToCaptureSec = step * 0.05;
        break;
      }
    }

    expect(relayDeliveredBeforeCapture).toBe(true);
    expect(timeToCaptureSec).toBeGreaterThanOrEqual(1.2);
    expect(ally.lastCommsFrom).toBe('Signal Officer Halstead');

    // 13b. Alarmed guard within 8.5m of a traversed portal follows player through ONE floor
    const sim = new GameSimulation();
    sim.startGame();
    const s = sim.getState();

    const grate = getPortalById('grate_courtyard_cistern')!;
    const mercer = s.enemies.find((e) => e.id === 'watchman_courtyard')!;
    mercer.floor = 1;
    mercer.pos = { x: grate.fromPos.x + 2.5, z: grate.fromPos.z };
    mercer.facingRad = Math.PI;
    mercer.suspicion = 82;
    mercer.alertStage = 'alarmed';
    mercer.behavior = 'investigate';
    mercer.targetPos = { ...grate.fromPos };

    // Player ducks down Storm Drain Grate from 1F -> B1
    s.player.floor = 1;
    s.player.pos = { x: grate.fromPos.x, z: grate.fromPos.z };
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(0);

    // Move player safely away on B1 so they don't get instantly bumped upon Mercer's arrival
    sim.getState().player.pos = { x: 11.2, z: 14.5 };

    let sawPursuitToast = false;
    // Step ~4.5 seconds: Mercer runs 2.5m (~0.8s) + climbs 1.8s -> arrives on B1!
    for (let i = 0; i < 100; i++) {
      sim.step(0.05, IDLE_INPUT);
      const curState = sim.getState();
      if (curState.toasts.some((t) => t.title === 'Pursuit Across Floors')) {
        sawPursuitToast = true;
      }
      const curMercer = curState.enemies.find((e) => e.id === 'watchman_courtyard')!;
      if (curMercer.floor === 0) break;
    }

    const finalMercer = sim.getState().enemies.find((e) => e.id === 'watchman_courtyard')!;
    expect(finalMercer.floor).toBe(0);
    expect(sawPursuitToast).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 14. Checkpoint Respawn Grace, Wrong-Puzzle Sound Penalty, & Auto-Dismiss Tutorial
  // -------------------------------------------------------------------------
  it('14. grants respawn grace on checkpoint retry, emits noise on wrong puzzle guesses, and auto-dismisses tutorial', () => {
    const sim = new GameSimulation();
    sim.startGame();
    expect(sim.getState().tutorialText).not.toBeNull();

    // Auto-dismiss tutorial on camera rotation
    sim.rotateCamera(1);
    expect(sim.getState().tutorialText).toBeNull();

    // Wrong cryptex attempt emits loud 6.2m mechanical sound event
    const safe = getInteractableById('curator_safe')!;
    sim.getState().player.floor = 2;
    sim.getState().player.pos = { x: safe.pos.x, z: safe.pos.z };
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('puzzle');

    const bad = sim.submitPuzzleSolution('cryptex', '000');
    expect(bad.solved).toBe(false);
    expect(
      sim
        .getState()
        .soundEvents.some((e) => e.kind === 'mechanical' && e.maxRadius >= 6.0 && e.floor === 2)
    ).toBe(true);

    // Checkpoint retry sets 2.5s respawn grace and blocks visual suspicion gain during grace
    sim.closePuzzle();
    sim.retryCheckpoint();
    expect(sim.getState().player.respawnGraceSec).toBeCloseTo(2.5, 2);

    const watchman = sim.getState().enemies.find((e) => e.id === 'watchman_courtyard')!;
    watchman.pos = { x: sim.getState().player.pos.x + 2.0, z: sim.getState().player.pos.z };
    watchman.facingRad = Math.PI;
    watchman.suspicion = 0;

    // Step 1.0s during grace — suspicion stays 0!
    for (let i = 0; i < 20; i++) {
      sim.step(0.05, IDLE_INPUT);
    }
    expect(watchman.suspicion).toBe(0);
    expect(sim.getState().player.respawnGraceSec).toBeCloseTo(1.5, 1);

    // Effective vision range helper scales with shadow & crouch
    const brightStand = getEffectiveVisionRange('watchman', 0.9, false);
    const shadowCrouch = getEffectiveVisionRange('watchman', 0.15, true);
    expect(shadowCrouch).toBeLessThan(brightStand * 0.6);
  });

  // -------------------------------------------------------------------------
  // 15. Real Input-Only End-to-End Playthrough (ZERO teleports, ZERO suspicion zeroing!)
  // -------------------------------------------------------------------------
  it('15. completes the entire game from 1F spawn to Victory using ONLY genuine WASD/crouch/interact/puzzle inputs', () => {
    const sim = new GameSimulation();
    sim.startGame();

    const isSpotDangerous = (floorId: FloorId, candidate: { x: number; z: number }): boolean => {
      const state = sim.getState();
      const floor = getFloor(floorId);
      for (const e of state.enemies) {
        if (e.floor !== floorId) continue;
        const d = Math.hypot(candidate.x - e.pos.x, candidate.z - e.pos.z);
        if (d < 2.3) return true;
        const aheadX = e.pos.x + Math.cos(e.facingRad) * 1.5;
        const aheadZ = e.pos.z + Math.sin(e.facingRad) * 1.5;
        if (Math.hypot(candidate.x - aheadX, candidate.z - aheadZ) < 1.9) return true;
        const spec = ENEMY_SPECS[e.archetype];
        const effRange = getEffectiveVisionRange(e.archetype, 0.75, true) + 1.2;
        if (d <= effRange && hasLineOfSight(floor, e.pos, candidate)) {
          const ang = Math.atan2(candidate.z - e.pos.z, candidate.x - e.pos.x);
          const diff = Math.abs(normalizeAngle(ang - e.facingRad));
          if (diff <= spec.peripheralHalfAngleRad + 0.25) {
            return true;
          }
        }
      }
      return false;
    };

    const dirToWASD = (dx: number, dz: number, quarterTurn: number, crouch: boolean): InputSnapshot => {
      const az = Math.PI / 4 + quarterTurn * (Math.PI / 2);
      const fwdX = -Math.cos(az);
      const fwdZ = -Math.sin(az);
      const rightX = Math.sin(az);
      const rightZ = -Math.cos(az);
      const dotF = dx * fwdX + dz * fwdZ;
      const dotR = dx * rightX + dz * rightZ;
      const len = Math.hypot(dx, dz) || 1;
      const thresh = 0.25 * len;
      return {
        up: dotF > thresh,
        down: dotF < -thresh,
        right: dotR > thresh,
        left: dotR < -thresh,
        crouch,
      };
    };

    const findSafePath = (
      floor: FloorDef,
      from: { x: number; z: number },
      to: { x: number; z: number }
    ): { x: number; z: number }[] => {
      const state = sim.getState();
      const enemiesOnFloor = state.enemies.filter((e) => e.floor === floor.id);
      // Treat each guard's immediate danger bubble as a temporary obstacle for A* planning!
      const augmentedObstacles = [...floor.obstacles];
      for (const e of enemiesOnFloor) {
        const spots = [
          { x: e.pos.x, z: e.pos.z, r: 1.5 },
          {
            x: e.pos.x + Math.cos(e.facingRad) * 1.8,
            z: e.pos.z + Math.sin(e.facingRad) * 1.8,
            r: 1.3,
          },
          {
            x: e.pos.x + Math.cos(e.facingRad) * 3.4,
            z: e.pos.z + Math.sin(e.facingRad) * 3.4,
            r: 1.3,
          },
        ];
        for (let k = 0; k < spots.length; k++) {
          const sp = spots[k];
          if (
            Math.hypot(from.x - sp.x, from.z - sp.z) > sp.r + 0.6 &&
            Math.hypot(to.x - sp.x, to.z - sp.z) > sp.r + 0.5
          ) {
            augmentedObstacles.push({
              id: `dyn_guard_${e.id}_${k}`,
              x: sp.x - sp.r,
              z: sp.z - sp.r,
              w: sp.r * 2,
              d: sp.r * 2,
              height: 2,
              propType: 'pillar',
              blocksMovement: true,
              blocksVision: false,
            });
          }
        }
      }
      const virtualFloor: FloorDef = { ...floor, obstacles: augmentedObstacles };
      return findPath(virtualFloor, from, to, PLAYER_RADIUS);
    };

    const walkStealthilyTo = (
      target: { x: number; z: number },
      opts: { arriveDist?: number; maxSteps?: number; sprint?: boolean } = {}
    ) => {
      const arriveDist = opts.arriveDist ?? 1.18;
      const maxSteps = opts.maxSteps ?? 2000;
      const sprintMode = opts.sprint ?? false;
      let path: { x: number; z: number }[] = [];
      let replanCooldown = 0;

      for (let step = 0; step < maxSteps; step++) {
        const s = sim.getState();
        if (s.phase === 'caught') {
          throw new Error(
            `Caught on floor ${s.player.floor} at (${s.player.pos.x.toFixed(1)}, ${s.player.pos.z.toFixed(1)}) while navigating to (${target.x}, ${target.z}): ${s.captureReport?.triggerReason}`
          );
        }

        const distGoal = Math.hypot(target.x - s.player.pos.x, target.z - s.player.pos.z);
        if (distGoal <= arriveDist) {
          return;
        }

        const floor = getFloor(s.player.floor);

        // If a guard gets dangerously close with LOS OR is actively building suspicion on us, duck out of LOS!
        let nearestThreat: { x: number; z: number; dist: number } | null = null;
        if (!sprintMode) {
          for (const e of s.enemies) {
            if (e.floor !== s.player.floor) continue;
            const ed = Math.hypot(s.player.pos.x - e.pos.x, s.player.pos.z - e.pos.z);
            const hasLos = hasLineOfSight(floor, e.pos, s.player.pos);
            if ((ed < 2.8 && hasLos) || ed < 1.5 || (e.suspicion >= 18 && hasLos)) {
              if (!nearestThreat || ed < nearestThreat.dist) {
                nearestThreat = { x: e.pos.x, z: e.pos.z, dist: ed };
              }
            }
          }
        }

        if (nearestThreat) {
          let bestDir: { dx: number; dz: number; score: number } | null = null;
          for (let a = 0; a < 8; a++) {
            const ang = (a * Math.PI) / 4;
            const candX = s.player.pos.x + Math.cos(ang) * 0.9;
            const candZ = s.player.pos.z + Math.sin(ang) * 0.9;
            if (checkObstacleCollision(floor, { x: candX, z: candZ }, PLAYER_RADIUS + 0.05)) {
              continue;
            }
            const away = Math.hypot(candX - nearestThreat.x, candZ - nearestThreat.z);
            const losBonus = hasLineOfSight(floor, nearestThreat, { x: candX, z: candZ }) ? 0 : 4.5;
            const conePenalty = isSpotDangerous(s.player.floor, { x: candX, z: candZ }) ? -4.5 : 0;
            const cornerPenalty =
              candX < 2.0 || candX > 22.0 || candZ < 2.0 || candZ > 16.0 ? -2.5 : 0;
            const goalBias = -Math.hypot(candX - target.x, candZ - target.z) * 0.15;
            const score = away + losBonus + conePenalty + cornerPenalty + goalBias;
            if (!bestDir || score > bestDir.score) {
              bestDir = { dx: Math.cos(ang), dz: Math.sin(ang), score };
            }
          }
          if (bestDir) {
            replanCooldown = 0;
            // Stay crouched while evading so we never emit loud footsteps to Hounds!
            sim.step(0.05, dirToWASD(bestDir.dx, bestDir.dz, s.cameraQuarterTurn, true));
            continue;
          }
        }

        if (replanCooldown <= 0 || path.length === 0) {
          path = findSafePath(floor, s.player.pos, target);
          replanCooldown = 8;
        }
        replanCooldown -= 1;

        while (path.length > 1 && Math.hypot(path[0].x - s.player.pos.x, path[0].z - s.player.pos.z) < 0.35) {
          path.shift();
        }
        const wp = path[0] ?? target;
        const dx = wp.x - s.player.pos.x;
        const dz = wp.z - s.player.pos.z;
        const d = Math.hypot(dx, dz) || 1;

        if (!sprintMode) {
          const probe = {
            x: s.player.pos.x + (dx / d) * Math.min(1.4, d),
            z: s.player.pos.z + (dz / d) * Math.min(1.4, d),
          };
          const currentlySafe = !isSpotDangerous(s.player.floor, s.player.pos);
          const probeDangerous = isSpotDangerous(s.player.floor, probe);

          if (currentlySafe && probeDangerous && step % 100 < 80) {
            sim.step(0.05, { ...IDLE_INPUT, crouch: true });
            continue;
          }
        }

        const input = dirToWASD(dx, dz, s.cameraQuarterTurn, !sprintMode);
        sim.step(0.05, input);
      }

      const s = sim.getState();
      throw new Error(
        `Timed out walking to (${target.x}, ${target.z}) on floor ${s.player.floor}; stopped at (${s.player.pos.x.toFixed(2)}, ${s.player.pos.z.toFixed(2)})`
      );
    };

    // 1. 1F Spawn -> Foyer Ledger (clue) -> Storm Drain Grate -> B1
    const foyerLedger = getInteractableById('foyer_ledger')!;
    walkStealthilyTo(foyerLedger.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.discoveredClues).toContain('foyer_ledger');

    const grate = getPortalById('grate_courtyard_cistern')!;
    walkStealthilyTo(grate.fromPos);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(0);

    // 2. B1 -> Tide-Sluice Plate (clue) -> south wall -> Brass Steam Valve -> Freight Lift B1->1F->2F
    const sluice = getInteractableById('sluice_plate')!;
    walkStealthilyTo(sluice.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.discoveredClues).toContain('sluice_plate');

    walkStealthilyTo({ x: 7.5, z: 14.5 }, { arriveDist: 1.5 });
    const valve = getInteractableById('boiler_steam_valve')!;
    walkStealthilyTo(valve.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.lift_powered).toBe(true);

    // Slip back west around Boiler #2 to the Storm Drain Grate while Hound II checks the steam valve, then ride Freight Lift from 1F->2F!
    walkStealthilyTo({ x: 14.0, z: 15.2 }, { arriveDist: 1.5 });
    walkStealthilyTo(grate.toPos);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(1);

    const lift12 = getPortalById('lift_1f_2f')!;
    walkStealthilyTo(lift12.fromPos);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(2);

    // 4. 2F -> Portrait Trio -> Curator's Safe ('739') -> Cartographer's Globe -> Spiral Stairs 2F->3F
    const portraits = getInteractableById('portrait_trio')!;
    walkStealthilyTo(portraits.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.discoveredClues).toContain('portrait_trio');

    // Approach Curator's Safe via the south gallery corridor so we don't enter the northeast lift dead-end
    walkStealthilyTo({ x: 17.5, z: 13.0 }, { arriveDist: 1.5 });
    const safe = getInteractableById('curator_safe')!;
    walkStealthilyTo(safe.pos);
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('puzzle');
    expect(sim.submitPuzzleSolution('cryptex', '739').solved).toBe(true);
    expect(sim.getState().player.inventory).toContain('escapement_gear');

    const globe = getInteractableById('cartographer_globe')!;
    walkStealthilyTo(globe.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.discoveredClues).toContain('cartographer_globe');

    const spiralStairs = getPortalById('stairs_2f_3f')!;
    walkStealthilyTo(spiralStairs.fromPos);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(3);

    // 5. 3F -> Telegraph Relay Breaker -> Master Clockwork -> Dash to Skylight Hatch 3F->ROOF
    const breaker = getInteractableById('belfry_breaker')!;
    walkStealthilyTo(breaker.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.radio_sabotaged).toBe(true);

    // Wait briefly in the shadowed spiral stair vestibule until both guards patrol north & breaker noise clears
    walkStealthilyTo(spiralStairs.toPos, { arriveDist: 0.7 });
    for (let w = 0; w < 300; w++) {
      const f3 = sim.getState().enemies.filter((e) => e.floor === 3);
      const bw = f3.find((e) => e.id === 'sentinel_belfry_east')!;
      const st = f3.find((e) => e.id === 'signal_belfry_west')!;
      if (bw.pos.z < 6.5 && st.pos.z < 8.0 && f3.every((e) => e.suspicion < 25)) break;
      sim.step(0.05, { ...IDLE_INPUT, crouch: true });
    }

    const clockwork = getInteractableById('master_clockwork')!;
    walkStealthilyTo(clockwork.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.belfry_hatch_open).toBe(true);

    // Sprint straight back into the shadowed spiral stair vestibule while the gong draws both guards south, wait for sweep to end, then climb!
    walkStealthilyTo(spiralStairs.toPos, { sprint: true, arriveDist: 0.7 });
    for (let w = 0; w < 360; w++) {
      const f3 = sim.getState().enemies.filter((e) => e.floor === 3);
      if (f3.every((e) => e.suspicion < 25)) break;
      sim.step(0.05, { ...IDLE_INPUT, crouch: true });
    }

    const hatch = getPortalById('hatch_3f_4f')!;
    walkStealthilyTo({ x: 4.0, z: 2.2 }, { arriveDist: 1.5 });
    walkStealthilyTo(hatch.fromPos);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(4);

    // 6. ROOF -> Slip away from the hatch toward whichever parapet corner is clear of Wren -> Telescope (240°) -> Astrolabe Core -> Rope Chute -> Escape!
    const wren = sim.getState().enemies.find((e) => e.id === 'signal_roof')!;
    const roofCorner = wren.pos.x < 12 ? { x: 21.5, z: 2.2 } : { x: 2.5, z: 2.2 };
    walkStealthilyTo(roofCorner, { arriveDist: 1.5 });
    const telescope = getInteractableById('meridian_telescope')!;
    walkStealthilyTo(telescope.pos);
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('puzzle');
    expect(sim.submitPuzzleSolution('telescope', 240).solved).toBe(true);

    const astrolabe = getInteractableById('astrolabe_core')!;
    walkStealthilyTo(astrolabe.pos);
    sim.interactOrTraverse();
    expect(sim.getState().player.flags.has_ledger).toBe(true);

    // Slip through the center dome walk, toss a coin south-east to pull Vane away from the chute, and take the Emergency Rope Chute
    walkStealthilyTo({ x: 12.0, z: 12.2 }, { arriveDist: 1.4 });
    sim.tossCoin({ x: 10.5, z: 15.2 });
    walkStealthilyTo({ x: 1.8, z: 10.5 }, { arriveDist: 1.4 });
    const chute = getPortalById('roof_chute_down')!;
    walkStealthilyTo(chute.fromPos);
    sim.interactOrTraverse();
    expect(sim.getState().player.floor).toBe(1);

    const escapeGate = getPortalById('escape_gate')!;
    walkStealthilyTo(escapeGate.fromPos);
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('victory');
    expect(sim.getState().player.visitedFloors.sort()).toEqual([0, 1, 2, 3, 4]);
  });

  // -------------------------------------------------------------------------
  // 16. Round 3 Regression (Fable #4): Sound-Only Suspicion Caps at <= 68 & Preserves >= 1.2s First-Sight Pursuit Window
  // -------------------------------------------------------------------------
  it('16. caps sound-only stimulation behind a wall at <= 68 (curious) and preserves >= 1.2s pursuit window on first visual sight', () => {
    const wallFloor = makeOpenFloor([
      {
        id: 'divider_wall',
        x: 9.0,
        z: 4.0,
        w: 0.6,
        d: 10.0,
        height: 3.5,
        propType: 'wall',
        blocksMovement: true,
        blocksVision: true,
      },
    ]);
    const floors = makeFloorMap(wallFloor);
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    const guard = makeTestEnemy({
      id: 'sig_wall',
      name: 'Signal Officer Halstead',
      archetype: 'signal_officer',
      floor: 1,
      pos: { x: 7.0, z: 9.0 },
      facingRad: 0,
      waypoints: [{ x: 7.0, z: 9.0 }],
    });
    const player = makeTestPlayer({
      floor: 1,
      pos: { x: 11.0, z: 9.0 }, // completely behind the divider wall
      lightLevel: 0.65,
    });
    const stats = makeStats();

    expect(hasLineOfSight(wallFloor, guard.pos, player.pos)).toBe(false);

    // Bombard guard with loud footsteps, creaks, and a mechanical gong through the wall
    const loudBurst: SoundEvent[] = [
      { id: 's1', floor: 1, pos: { x: 10.2, z: 9.0 }, maxRadius: 8.0, kind: 'footstep', age: 0, duration: 1 },
      { id: 's2', floor: 1, pos: { x: 10.2, z: 9.0 }, maxRadius: 8.0, kind: 'creak', age: 0, duration: 1 },
      { id: 's3', floor: 1, pos: { x: 10.2, z: 9.0 }, maxRadius: 9.0, kind: 'gong', age: 0, duration: 1 },
      { id: 's4', floor: 1, pos: { x: 10.2, z: 9.0 }, maxRadius: 9.0, kind: 'mechanical', age: 0, duration: 1 },
    ];

    stepEnemies({
      dt: 0.05,
      enemies: [guard],
      commsPulses: [],
      newSounds: loudBurst,
      player,
      floors,
      portals: PORTALS,
      clockTimeSec: 0,
      stats,
      totalClues: 10,
      nextId,
    });

    // Sound alone MUST cap at <= 68 (curious, NEVER alarmed >= 70 through walls!)
    expect(guard.suspicion).toBeLessThanOrEqual(68);
    expect(guard.alertStage).toBe('curious');

    // Now put guard and player in clear open sight at mid-range (4.2m): first sight must still give >= 1.2s pursuit window!
    const openFloor = makeOpenFloor();
    const openFloors = makeFloorMap(openFloor);
    guard.pos = { x: 7.0, z: 9.0 };
    guard.facingRad = 0;
    player.pos = { x: 11.2, z: 9.0 };

    let timeToCapture = 0;
    for (let step = 1; step <= 80; step++) {
      // Keep mid-range separation while staying in direct sight
      player.pos.x = Math.min(20, guard.pos.x + 3.8);
      const res = stepEnemies({
        dt: 0.05,
        enemies: [guard],
        commsPulses: [],
        newSounds: [],
        player,
        floors: openFloors,
        portals: PORTALS,
        clockTimeSec: step * 0.05,
        stats,
        totalClues: 10,
        nextId,
      });
      if (res.captureReport) {
        timeToCapture = step * 0.05;
        break;
      }
    }

    expect(timeToCapture).toBeGreaterThanOrEqual(1.2);
  });

  // -------------------------------------------------------------------------
  // 17. Round 3 Regression (Fable #5 + Nits): Crouch-Tailgating Rear Awareness, Peek Facing Check, Soft Guard Separation & Puzzle Clank Cap
  // -------------------------------------------------------------------------
  it('17. detects crouch-tailgating behind a guard within 3s, respects facing on Peek cancel, separates stacked guards, and caps puzzle clanks', () => {
    const openFloor = makeOpenFloor();
    const floors = makeFloorMap(openFloor);
    let seq = 1;
    const nextId = (p: string) => `${p}_${seq++}`;

    // 17a. Crouch-tailgating 1.4m directly behind a guard raises suspicion and turns them around within 3s!
    const guard = makeTestEnemy({
      id: 'tail_guard',
      name: 'Watchman Mercer',
      archetype: 'watchman',
      floor: 1,
      pos: { x: 10.0, z: 9.0 },
      facingRad: 0, // facing east (+X)
      waypoints: [{ x: 10.0, z: 9.0 }],
      pauseSec: 5.0,
      behavior: 'pause',
      pauseTimer: 5.0,
    });
    const tailgater = makeTestPlayer({
      floor: 1,
      pos: { x: 8.6, z: 9.0 }, // 1.4m directly BEHIND guard (-X)
      crouching: true,
      lightLevel: 0.25,
    });
    const stats = makeStats();

    let turnedAround = false;
    let timeTurned = Infinity;
    for (let step = 1; step <= 60; step++) {
      stepEnemies({
        dt: 0.05,
        enemies: [guard],
        commsPulses: [],
        newSounds: [],
        player: tailgater,
        floors,
        portals: PORTALS,
        clockTimeSec: step * 0.05,
        stats,
        totalClues: 10,
        nextId,
      });
      // Facing west (toward player at -X, angle ~ ±π)
      const angleToPlayer = Math.atan2(
        tailgater.pos.z - guard.pos.z,
        tailgater.pos.x - guard.pos.x
      );
      if (Math.abs(normalizeAngle(guard.facingRad - angleToPlayer)) < 0.4) {
        turnedAround = true;
        timeTurned = step * 0.05;
        break;
      }
    }

    expect(turnedAround).toBe(true);
    expect(timeTurned).toBeLessThanOrEqual(3.0);
    expect(guard.suspicion).toBeGreaterThanOrEqual(12);

    // 17b. Portal Peek proximity cancel respects facing/approach (a guard 2.1m away facing strictly away and paused does NOT insta-cancel at 0 suspicion)
    const awayGuard = makeTestEnemy({
      id: 'away_guard',
      floor: 1,
      pos: { x: 10.0, z: 9.0 },
      facingRad: 0, // facing east, away from player at x=7.9
      behavior: 'pause',
      pauseTimer: 5.0,
      waypoints: [{ x: 14.0, z: 9.0 }],
    });
    const peekingPlayer = makeTestPlayer({
      floor: 1,
      pos: { x: 7.9, z: 9.0 }, // 2.1m behind guard (outside 1.55m crouch rear awareness, inside 2.4m)
      crouching: true,
      peekingPortalId: 'grate_courtyard_cistern',
      peekTargetFloor: 0,
      peekTargetPos: { x: 7.5, z: 11.2 },
    });

    stepEnemies({
      dt: 0.05,
      enemies: [awayGuard],
      commsPulses: [],
      newSounds: [],
      player: peekingPlayer,
      floors,
      portals: PORTALS,
      clockTimeSec: 0,
      stats,
      totalClues: 10,
      nextId,
    });
    expect(peekingPlayer.peekingPortalId).toBe('grate_courtyard_cistern');

    // 17c. Guard-to-guard soft separation pushes two co-located guards apart
    const gA = makeTestEnemy({
      id: 'gA',
      floor: 1,
      pos: { x: 10.0, z: 9.0 },
      behavior: 'pause',
      pauseTimer: 5.0,
    });
    const gB = makeTestEnemy({
      id: 'gB',
      floor: 1,
      pos: { x: 10.05, z: 9.0 },
      behavior: 'pause',
      pauseTimer: 5.0,
    });
    const farPlayer = makeTestPlayer({ floor: 2, pos: { x: 2, z: 2 } });
    for (let i = 0; i < 15; i++) {
      stepEnemies({
        dt: 0.05,
        enemies: [gA, gB],
        commsPulses: [],
        newSounds: [],
        player: farPlayer,
        floors,
        portals: PORTALS,
        clockTimeSec: i * 0.05,
        stats,
        totalClues: 10,
        nextId,
      });
    }
    expect(Math.hypot(gB.pos.x - gA.pos.x, gB.pos.z - gA.pos.z)).toBeGreaterThanOrEqual(0.75);

    // 17d. Wrong puzzle guesses cap queued mechanical clanks to at most 1 per puzzle session
    const sim = new GameSimulation();
    sim.startGame();
    const safe = getInteractableById('curator_safe')!;
    sim.getState().player.floor = 2;
    sim.getState().player.pos = { x: safe.pos.x, z: safe.pos.z };
    sim.interactOrTraverse();
    expect(sim.getState().phase).toBe('puzzle');

    sim.submitPuzzleSolution('cryptex', '111');
    sim.submitPuzzleSolution('cryptex', '222');
    sim.submitPuzzleSolution('cryptex', '333');
    const mechEvents = sim.getState().soundEvents.filter((e) => e.kind === 'mechanical');
    expect(mechEvents.length).toBe(1);
  });

  // -------------------------------------------------------------------------
  // 18. Round 3 Regression (Fable #5): All 20 Portal Endpoints Stay Safe & Clear of Patrols Over Full 60s Cycle
  // -------------------------------------------------------------------------
  it('18. verifies all 20 portal endpoints stay clear of unalerted patrols (>= 2.0m clearance & 0 suspicion) over a full 60s cycle', () => {
    const endpoints: Array<{ label: string; floor: FloorId; pos: { x: number; z: number } }> = [];
    for (const p of PORTALS) {
      endpoints.push({ label: `${p.id}:from(F${p.fromFloor})`, floor: p.fromFloor, pos: p.fromPos });
      if (p.bidirectional || p.toFloor !== p.fromFloor) {
        endpoints.push({ label: `${p.id}:to(F${p.toFloor})`, floor: p.toFloor, pos: p.toPos });
      }
    }

    // Run ONE 60-second unalerted patrol simulation across all 5 floors (player parked out of sight on dummy state)
    const sim = new GameSimulation();
    sim.startGame();

    const violations: string[] = [];
    const floorMap = makeFloorMap();

    // Record every guard's trajectory over 60 seconds (dt = 0.1s -> 600 steps)
    // Park player on floor 1 safe alcove so guards patrol completely unalerted
    for (let step = 0; step < 600; step++) {
      const s = sim.getState();
      // Keep player safely behind arrival hedge so all 12 guards execute pure unalerted patrol cycles
      s.player.floor = 1;
      s.player.pos = { x: 2.2, z: 15.8 };
      sim.step(0.1, { ...IDLE_INPUT, crouch: true });

      const cur = sim.getState();
      for (const ep of endpoints) {
        const fl = floorMap[ep.floor];
        for (const e of cur.enemies) {
          if (e.floor !== ep.floor) continue;
          const d = Math.hypot(ep.pos.x - e.pos.x, ep.pos.z - e.pos.z);
          if (d < 2.0) {
            violations.push(
              `${ep.label} brushed by ${e.id} at t=${(step * 0.1).toFixed(1)}s (dist=${d.toFixed(2)}m)`
            );
            continue;
          }
          // Also check if guard's unalerted vision cone can see a stationary crouched player on the portal tile
          const spec = ENEMY_SPECS[e.archetype];
          const light = getLightLevelAt(ep.floor, ep.pos, cur.clockTimeSec);
          const effRange = getEffectiveVisionRange(e.archetype, light, true);
          if (d <= effRange && hasLineOfSight(fl, e.pos, ep.pos)) {
            const ang = Math.atan2(ep.pos.z - e.pos.z, ep.pos.x - e.pos.x);
            const diff = Math.abs(normalizeAngle(ang - e.facingRad));
            if (diff <= spec.peripheralHalfAngleRad) {
              violations.push(
                `${ep.label} seen by ${e.id} at t=${(step * 0.1).toFixed(1)}s (dist=${d.toFixed(2)}m)`
              );
            }
          }
        }
      }
      if (violations.length >= 10) break;
    }

    expect(violations, `Portal 60s patrol violations:\n${violations.join('\n')}`).toEqual([]);
  });
});
