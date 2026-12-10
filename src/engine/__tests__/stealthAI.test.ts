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
  hasLineOfSight,
  resolveMovement,
  stepEnemies,
} from '../stealthAI';
import { GameSimulation } from '../simulation';
import {
  FLOORS,
  PORTALS,
  getFloor,
  getInteractableById,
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
});
