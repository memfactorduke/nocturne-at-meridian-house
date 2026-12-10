import {
  ENEMY_RADIUS,
  ENEMY_SPECS,
  WORLD_DEPTH,
  WORLD_WIDTH,
} from './constants';
import type {
  AlertStage,
  CaptureReport,
  CommsChannel,
  CommsPulse,
  EnemyArchetype,
  EnemyState,
  FloorDef,
  FloorId,
  ObstacleDef,
  PlayerState,
  PortalDef,
  RunStats,
  SoundEvent,
  ToastMessage,
  Vec2,
} from '../types/game';

export interface StepEnemiesContext {
  dt: number;
  enemies: EnemyState[];
  commsPulses: CommsPulse[];
  newSounds: SoundEvent[];
  player: PlayerState;
  floors: Record<FloorId, FloorDef>;
  portals: PortalDef[];
  clockTimeSec: number;
  stats: RunStats;
  totalClues: number;
  nextId: (prefix: string) => string;
  onToast?: (title: string, body: string, tone: ToastMessage['tone']) => void;
  onSoundEffect?: (
    effect:
      | { type: 'suspicion'; stage: 'curious' | 'alarmed' }
      | { type: 'comms'; channel: CommsChannel }
  ) => void;
}

export interface StepEnemiesResult {
  captureReport: CaptureReport | null;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function dist2D(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function rotateToward(current: number, target: number, maxDelta: number): number {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return normalizeAngle(target);
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

export function alertStageFromSuspicion(suspicion: number): AlertStage {
  if (suspicion >= 100) return 'caught';
  if (suspicion >= 70) return 'alarmed';
  if (suspicion >= 30) return 'curious';
  return 'unaware';
}

function getObstacleBounds(obs: ObstacleDef): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} {
  return {
    minX: obs.x,
    maxX: obs.x + obs.w,
    minZ: obs.z,
    maxZ: obs.z + obs.d,
  };
}

/**
 * Exact 2D slab-method segment vs AABB intersection.
 * Returns the earliest t in [0, 1] where segment A -> B enters/touches the AABB, or null.
 */
function segmentIntersectsAABB(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number
): number | null {
  const dx = bx - ax;
  const dz = bz - az;

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-9) {
    if (ax < minX || ax > maxX) return null;
  } else {
    const invDx = 1 / dx;
    let t1 = (minX - ax) * invDx;
    let t2 = (maxX - ax) * invDx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-9) {
    if (az < minZ || az > maxZ) return null;
  } else {
    const invDz = 1 / dz;
    let t1 = (minZ - az) * invDz;
    let t2 = (maxZ - az) * invDz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMax < 0 || tMin > 1) return null;
  return Math.max(0, tMin);
}

/**
 * Exact segment-vs-AABB line-of-sight check against all vision-blocking obstacles on a floor.
 */
export function hasLineOfSight(floor: FloorDef, from: Vec2, to: Vec2): boolean {
  for (let i = 0; i < floor.obstacles.length; i++) {
    const obs = floor.obstacles[i];
    if (!obs.blocksVision) continue;
    const { minX, maxX, minZ, maxZ } = getObstacleBounds(obs);
    const t = segmentIntersectsAABB(
      from.x,
      from.z,
      to.x,
      to.z,
      minX,
      maxX,
      minZ,
      maxZ
    );
    if (t !== null) {
      return false;
    }
  }
  return true;
}

/**
 * Casts rays across [facingRad - halfAngleRad, facingRad + halfAngleRad], clipping each ray
 * against the nearest vision-blocking obstacle AABB and world bounds.
 * Returns [origin, hit_0, hit_1, ..., hit_rayCount] ready for fan triangulation.
 */
export function computeVisionPolygon(
  floor: FloorDef,
  origin: Vec2,
  facingRad: number,
  halfAngleRad: number,
  maxRange: number,
  rayCount = 28
): Vec2[] {
  const count = Math.max(2, Math.floor(rayCount));
  const points: Vec2[] = [{ x: origin.x, z: origin.z }];
  const visionObstacles: ObstacleDef[] = [];
  for (let i = 0; i < floor.obstacles.length; i++) {
    if (floor.obstacles[i].blocksVision) {
      visionObstacles.push(floor.obstacles[i]);
    }
  }

  const startAngle = facingRad - halfAngleRad;
  const stepAngle = (halfAngleRad * 2) / count;

  for (let r = 0; r <= count; r++) {
    const angle = startAngle + stepAngle * r;
    const dx = Math.cos(angle) * maxRange;
    const dz = Math.sin(angle) * maxRange;
    const endX = origin.x + dx;
    const endZ = origin.z + dz;

    let bestT = 1.0;

    // Clip to outer world bounds [0, WORLD_WIDTH] x [0, WORLD_DEPTH]
    if (endX < 0 && Math.abs(dx) > 1e-9) {
      bestT = Math.min(bestT, (0 - origin.x) / dx);
    } else if (endX > WORLD_WIDTH && Math.abs(dx) > 1e-9) {
      bestT = Math.min(bestT, (WORLD_WIDTH - origin.x) / dx);
    }
    if (endZ < 0 && Math.abs(dz) > 1e-9) {
      bestT = Math.min(bestT, (0 - origin.z) / dz);
    } else if (endZ > WORLD_DEPTH && Math.abs(dz) > 1e-9) {
      bestT = Math.min(bestT, (WORLD_DEPTH - origin.z) / dz);
    }

    for (let i = 0; i < visionObstacles.length; i++) {
      const { minX, maxX, minZ, maxZ } = getObstacleBounds(visionObstacles[i]);
      const t = segmentIntersectsAABB(
        origin.x,
        origin.z,
        endX,
        endZ,
        minX,
        maxX,
        minZ,
        maxZ
      );
      if (t !== null && t < bestT) {
        bestT = t;
      }
    }

    bestT = clamp(bestT, 0, 1);
    points.push({
      x: origin.x + dx * bestT,
      z: origin.z + dz * bestT,
    });
  }

  return points;
}

/**
 * Circle-vs-AABB collision test against movement-blocking obstacles and outer bounds.
 */
export function checkObstacleCollision(
  floor: FloorDef,
  pos: Vec2,
  radius: number
): boolean {
  if (
    pos.x < 0.5 ||
    pos.x > WORLD_WIDTH - 0.5 ||
    pos.z < 0.5 ||
    pos.z > WORLD_DEPTH - 0.5
  ) {
    return true;
  }

  const rSq = radius * radius;
  for (let i = 0; i < floor.obstacles.length; i++) {
    const obs = floor.obstacles[i];
    if (!obs.blocksMovement) continue;
    const { minX, maxX, minZ, maxZ } = getObstacleBounds(obs);
    const closestX = clamp(pos.x, minX, maxX);
    const closestZ = clamp(pos.z, minZ, maxZ);
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    if (dx * dx + dz * dz < rSq) {
      return true;
    }
  }
  return false;
}

/**
 * Smooth axis-separated circle-vs-AABB sliding collision with world bounds clamping.
 */
export function resolveMovement(
  floor: FloorDef,
  pos: Vec2,
  delta: Vec2,
  radius: number
): Vec2 {
  const minX = 0.5;
  const maxX = WORLD_WIDTH - 0.5;
  const minZ = 0.5;
  const maxZ = WORLD_DEPTH - 0.5;

  let curX = clamp(pos.x, minX, maxX);
  let curZ = clamp(pos.z, minZ, maxZ);

  // Axis X
  if (Math.abs(delta.x) > 1e-7) {
    const targetX = clamp(curX + delta.x, minX, maxX);
    if (!checkObstacleCollision(floor, { x: targetX, z: curZ }, radius)) {
      curX = targetX;
    } else {
      // Binary search for flush wall contact
      let lo = 0;
      let hi = 1;
      for (let iter = 0; iter < 6; iter++) {
        const mid = (lo + hi) * 0.5;
        const testX = clamp(curX + delta.x * mid, minX, maxX);
        if (!checkObstacleCollision(floor, { x: testX, z: curZ }, radius)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      curX = clamp(curX + delta.x * lo, minX, maxX);
    }
  }

  // Axis Z
  if (Math.abs(delta.z) > 1e-7) {
    const targetZ = clamp(curZ + delta.z, minZ, maxZ);
    if (!checkObstacleCollision(floor, { x: curX, z: targetZ }, radius)) {
      curZ = targetZ;
    } else {
      let lo = 0;
      let hi = 1;
      for (let iter = 0; iter < 6; iter++) {
        const mid = (lo + hi) * 0.5;
        const testZ = clamp(curZ + delta.z * mid, minZ, maxZ);
        if (!checkObstacleCollision(floor, { x: curX, z: testZ }, radius)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      curZ = clamp(curZ + delta.z * lo, minZ, maxZ);
    }
  }

  return {
    x: clamp(curX, minX, maxX),
    z: clamp(curZ, minZ, maxZ),
  };
}

/**
 * Computes realistic archetype- and distance-dependent alert coordination delay.
 */
export function computeCommsDelay(
  sender: EnemyArchetype,
  receiver: EnemyArchetype,
  distanceMeters: number,
  crossFloor: boolean
): number {
  const spec = ENEMY_SPECS[sender];
  let delay =
    spec.commsBaseDelaySec +
    Math.max(0, distanceMeters) * spec.commsDelayPerMeterSec;

  if (sender === receiver) {
    delay *= spec.sameTypeSpeedBonus;
  }

  if (sender === 'clockwork_hound' && receiver !== 'clockwork_hound') {
    delay += 1.35;
  }

  if (crossFloor) {
    delay += 0.55;
  }

  return Math.max(0.2, delay);
}

function curiousBark(archetype: EnemyArchetype, stimulus: EnemyState['lastStimulus']): string {
  if (archetype === 'clockwork_hound') {
    return stimulus === 'coin' || stimulus === 'creak' || stimulus === 'footstep'
      ? '*metallic click* Acoustic ping...'
      : '*optic whirr* Silhouette detected.';
  }
  if (stimulus === 'coin') return 'Clink of brass? Let me check...';
  if (stimulus === 'creak') return 'Floorboard groaned... who is there?';
  if (stimulus === 'mechanical') return 'What was that mechanism?!';
  if (archetype === 'signal_officer') return 'Static on the line... hold on, who is there?';
  if (archetype === 'sentinel') return 'Hold on... did that shadow move?';
  return "Hold on... who's there?";
}

function alarmBark(archetype: EnemyArchetype, floor: FloorId, radioSabotaged: boolean): string {
  const floorTag = floor === 0 ? 'B1' : floor === 4 ? 'ROOF' : `${floor}F`;
  switch (archetype) {
    case 'watchman':
      return 'Intruder! Convergence!';
    case 'signal_officer':
      return radioSabotaged
        ? `Contact on ${floorTag} — relay dead, local alert!`
        : `Contact on ${floorTag} — relaying across floors!`;
    case 'clockwork_hound':
      return '*HARMONIC CHIME* Target locked!';
    case 'sentinel':
      return 'Intruder sighted! Seal the portals!';
  }
}

function returnBark(archetype: EnemyArchetype): string {
  switch (archetype) {
    case 'clockwork_hound':
      return '*chime fades* Resuming sweep.';
    case 'sentinel':
      return 'Stay sharp. Eyes on the shadows.';
    case 'signal_officer':
      return 'All clear... keeping channel hot.';
    default:
      return 'Must have been the tide... staying alert.';
  }
}

function findNearestPortalPosOnFloor(
  portals: PortalDef[],
  floorId: FloorId,
  nearPos: Vec2,
  preferredTargetFloor?: FloorId
): Vec2 | null {
  let bestPos: Vec2 | null = null;
  let bestDist = Infinity;

  const consider = (pos: Vec2, matchesTarget: boolean) => {
    const d = dist2D(pos, nearPos) - (matchesTarget ? 100 : 0);
    if (d < bestDist) {
      bestDist = d;
      bestPos = { x: pos.x, z: pos.z };
    }
  };

  for (let i = 0; i < portals.length; i++) {
    const p = portals[i];
    if (p.fromFloor === floorId && !p.isEscape) {
      consider(
        p.fromPos,
        preferredTargetFloor !== undefined && p.toFloor === preferredTargetFloor
      );
    }
    if (p.bidirectional && p.toFloor === floorId && !p.isEscape) {
      consider(
        p.toPos,
        preferredTargetFloor !== undefined && p.fromFloor === preferredTargetFloor
      );
    }
  }
  return bestPos;
}

function buildCaptureReport(
  enemy: EnemyState,
  player: PlayerState,
  stats: RunStats,
  totalClues: number
): CaptureReport {
  const spec = ENEMY_SPECS[enemy.archetype];
  let triggerReason = `Caught in ${spec.displayName}'s direct sightline.`;
  let tacticalTip =
    'Use crouch [Shift] and shadow alcoves to shrink enemy detection range, or toss a coin [C] to pull guards off-axis.';

  if (enemy.lastCommsFrom) {
    triggerReason = `Intercepted after ${enemy.lastCommsFrom} coordinated an alert.`;
    tacticalTip =
      enemy.archetype === 'signal_officer' || enemy.lastCommsFrom.toLowerCase().includes('signal')
        ? 'Sabotage the Telegraph Relay Breaker on 3F (Belfry) to sever cross-floor Signal Officer radio relays.'
        : 'Break sightline quickly before alarmed guards finish relaying their alert pulse to nearby allies.';
  } else if (enemy.lastStimulus === 'creak' || player.onCreakyFloor) {
    triggerReason = 'Weathered creaky floorboards betrayed your footsteps.';
    tacticalTip =
      'Crouch [Shift] whenever crossing weathered wooden planks in the 2F Velvet Gallery to move silently.';
  } else if (player.lightLevel > 0.72) {
    triggerReason = 'Exposed in bright lamp or observatory beacon light.';
    tacticalTip =
      'Bright lighting boosts guard suspicion speed up to 1.45×. Time your dashes between lamps and the sweeping roof beacon.';
  } else if (enemy.lastStimulus === 'mechanical') {
    triggerReason = 'Drawn directly by the noise of an activated mechanism.';
    tacticalTip =
      'Valves and clockwork mechanisms echo loudly. Reposition into cover or duck through a nearby portal right after activating them.';
  } else if (dist2D(enemy.pos, player.pos) < 1.1) {
    triggerReason = 'Collided with a patrolling guard at close quarters.';
    tacticalTip =
      'Use Portal Peek [F] before entering a new floor and Aether Lens [X] to anticipate patrol intersections.';
  }

  return {
    catcherId: enemy.id,
    catcherName: enemy.name,
    catcherArchetype: enemy.archetype,
    floor: enemy.floor,
    triggerReason,
    coordinatedBy: enemy.lastCommsFrom,
    tacticalTip,
    elapsedSec: stats.elapsedSec,
    cluesFound: player.discoveredClues.length,
    totalClues,
  };
}

/**
 * Advances every enemy's perception, alert state machine, movement, and coordination pulses.
 */
export function stepEnemies(ctx: StepEnemiesContext): StepEnemiesResult {
  const {
    dt,
    enemies,
    commsPulses,
    newSounds,
    player,
    floors,
    portals,
    stats,
    totalClues,
    nextId,
    onToast,
    onSoundEffect,
  } = ctx;

  if (dt <= 0) return { captureReport: null };

  const sawPlayerMap = new Map<string, boolean>();
  const heardStimulusMap = new Map<string, boolean>();

  // 1. Pre-assign coin sounds to up to 2 nearest eligible guards on that floor
  const coinAssignments = new Map<string, SoundEvent>();
  for (let s = 0; s < newSounds.length; s++) {
    const sound = newSounds[s];
    if (sound.kind !== 'coin') continue;

    const candidates: { enemy: EnemyState; dist: number }[] = [];
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.floor !== sound.floor) continue;
      const spec = ENEMY_SPECS[e.archetype];
      const hearRadius = sound.maxRadius * spec.hearingMultiplier;
      const d = dist2D(e.pos, sound.pos);
      if (d <= hearRadius && e.suspicion < 75) {
        candidates.push({ enemy: e, dist: d });
      }
    }
    candidates.sort((a, b) => a.dist - b.dist);
    const maxAttracted = Math.min(2, candidates.length);
    for (let k = 0; k < maxAttracted; k++) {
      coinAssignments.set(candidates[k].enemy.id, sound);
    }
  }

  // 2. Visual & Auditory perception for every enemy
  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    const spec = ENEMY_SPECS[enemy.archetype];
    const floor = floors[enemy.floor];
    const prevStage = enemy.alertStage;

    enemy.vigilanceTimer = Math.max(0, enemy.vigilanceTimer - dt);
    enemy.commsCooldown = Math.max(0, enemy.commsCooldown - dt);
    if (enemy.bark) {
      enemy.bark.ttl -= dt;
      if (enemy.bark.ttl <= 0) {
        enemy.bark = null;
      }
    }

    let sawPlayer = false;
    let heardStimulus = false;

    // 2a. Visual Detection (same floor only, hidden while peeking)
    if (enemy.floor === player.floor && player.peekingPortalId === null) {
      const dx = player.pos.x - enemy.pos.x;
      const dz = player.pos.z - enemy.pos.z;
      const dist = Math.hypot(dx, dz);

      const light = clamp(player.lightLevel, 0, 1);
      // Shadow (0.15) cuts range ~38% (0.627x); bright light extends slightly up to 1.12x
      const lightRangeMod = 0.54 + 0.58 * light;
      // Crouching cuts range ~22%
      const crouchRangeMod = player.crouching ? 0.78 : 1.0;
      const effectiveRange = spec.visionRange * lightRangeMod * crouchRangeMod;

      if (dist <= effectiveRange || dist < 0.95) {
        if (hasLineOfSight(floor, enemy.pos, player.pos)) {
          let fillPerSec = 0;

          // Close-quarters bump prevents clipping past guards
          if (dist < 0.95) {
            fillPerSec = 140;
          }

          if (dist <= effectiveRange) {
            const angleToPlayer = Math.atan2(dz, dx);
            const angleDiff = Math.abs(
              normalizeAngle(angleToPlayer - enemy.facingRad)
            );
            if (angleDiff <= spec.peripheralHalfAngleRad) {
              const coneFactor =
                angleDiff <= spec.coreHalfAngleRad ? 1.0 : 0.45;
              const proxFactor =
                0.7 + 0.9 * (1 - clamp(dist / Math.max(0.01, effectiveRange), 0, 1));
              const crouchFillMod = player.crouching ? 0.65 : 1.0;

              let lightFillMod: number;
              if (light <= 0.25) {
                lightFillMod = 0.62 + 0.8 * light;
              } else if (light <= 0.75) {
                lightFillMod = 0.82 + 0.64 * (light - 0.25);
              } else {
                lightFillMod = 1.14 + 1.24 * (light - 0.75); // up to 1.45x at light=1
              }

              const vigilanceMod = enemy.vigilanceTimer > 0 ? 1.28 : 1.0;
              const coneRate =
                spec.suspicionFillPerSec *
                coneFactor *
                proxFactor *
                crouchFillMod *
                lightFillMod *
                vigilanceMod;
              fillPerSec = Math.max(fillPerSec, coneRate);
            }
          }

          if (fillPerSec > 0) {
            sawPlayer = true;
            enemy.suspicion = Math.min(100, enemy.suspicion + fillPerSec * dt);
            enemy.lastStimulus = 'vision';
            enemy.targetPos = { x: player.pos.x, z: player.pos.z };
          }
        }
      }
    }

    // 2b. Auditory Detection (same floor sound events)
    for (let s = 0; s < newSounds.length; s++) {
      const sound = newSounds[s];
      if (sound.floor !== enemy.floor) continue;

      if (sound.kind === 'coin') {
        const assigned = coinAssignments.get(enemy.id);
        if (!assigned || assigned.id !== sound.id || sawPlayer) continue;
        heardStimulus = true;
        enemy.suspicion = Math.max(enemy.suspicion, 35);
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'coin';
        enemy.behavior = 'investigate';
        enemy.bark = { text: curiousBark(enemy.archetype, 'coin'), ttl: 2.6 };
        continue;
      }

      const hearRadius = sound.maxRadius * spec.hearingMultiplier;
      const d = dist2D(enemy.pos, sound.pos);
      if (d > hearRadius) continue;

      const prox = 1 - clamp(d / Math.max(0.01, hearRadius), 0, 1);
      heardStimulus = true;

      if (sound.kind === 'footstep') {
        const gain = 24 + 14 * prox; // +24..38
        enemy.suspicion = Math.min(95, enemy.suspicion + gain);
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'footstep';
        if (enemy.suspicion >= 30 && enemy.behavior !== 'flank') {
          enemy.behavior = 'investigate';
        } else if (enemy.behavior === 'patrol' || enemy.behavior === 'pause') {
          enemy.behavior = 'turn_to_stimulus';
        }
      } else if (sound.kind === 'creak') {
        const gain = 36 + 16 * prox; // +36..52
        enemy.suspicion = Math.min(95, Math.max(enemy.suspicion + gain, 38));
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'creak';
        enemy.behavior = 'investigate';
      } else if (sound.kind === 'mechanical' || sound.kind === 'gong') {
        const gain = sound.kind === 'gong' ? 48 + 20 * prox : 38 + 18 * prox;
        enemy.suspicion = Math.min(94, Math.max(enemy.suspicion + gain, 42));
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'mechanical';
        enemy.behavior = 'investigate';
      } else if (sound.kind === 'whistle') {
        enemy.suspicion = Math.min(94, Math.max(enemy.suspicion + 26, 40));
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'comms';
        enemy.behavior = 'investigate';
      }
    }

    sawPlayerMap.set(enemy.id, sawPlayer);
    heardStimulusMap.set(enemy.id, heardStimulus);

    // 2c. Suspicion Decay when no active stimulus
    if (!sawPlayer && !heardStimulus && enemy.suspicion > 0) {
      let decayMult = 1.0;
      let floorSuspicion = 0;
      if (enemy.behavior === 'investigate' || enemy.behavior === 'flank') {
        decayMult = 0.2;
        if (enemy.suspicion >= 70) floorSuspicion = 70;
        else if (enemy.suspicion >= 30) floorSuspicion = 30;
      } else if (enemy.behavior === 'sweep') {
        decayMult = 0.52;
        if (enemy.suspicion >= 30) floorSuspicion = 30;
      }
      enemy.suspicion = Math.max(
        floorSuspicion,
        enemy.suspicion - spec.suspicionDecayPerSec * decayMult * dt
      );
    }

    // 2d. Stage Transitions, Barks, & Capture Check
    const nextStage = alertStageFromSuspicion(enemy.suspicion);
    enemy.alertStage = nextStage;

    if (nextStage === 'caught') {
      return {
        captureReport: buildCaptureReport(enemy, player, stats, totalClues),
      };
    }

    if (prevStage === 'unaware' && nextStage === 'curious') {
      stats.curiousTriggered += 1;
      onSoundEffect?.({ type: 'suspicion', stage: 'curious' });
      if (!enemy.bark) {
        enemy.bark = {
          text: curiousBark(enemy.archetype, enemy.lastStimulus),
          ttl: 2.6,
        };
      }
      if (
        enemy.behavior === 'patrol' ||
        enemy.behavior === 'pause' ||
        enemy.behavior === 'returning'
      ) {
        enemy.behavior = enemy.targetPos ? 'investigate' : 'sweep';
        if (enemy.behavior === 'sweep') {
          enemy.sweepTimer = 2.8;
          enemy.sweepOriginFacing = enemy.facingRad;
        }
      }
    } else if (
      (prevStage === 'unaware' || prevStage === 'curious') &&
      nextStage === 'alarmed'
    ) {
      stats.alarmsTriggered += 1;
      onSoundEffect?.({ type: 'suspicion', stage: 'alarmed' });
      enemy.bark = {
        text: alarmBark(enemy.archetype, enemy.floor, !!player.flags.radio_sabotaged),
        ttl: 3.0,
      };
      if (enemy.targetPos) {
        enemy.behavior = 'investigate';
      }
    }
  }

  // 3. Initiate Coordination Pulses from Alarmed Enemies
  for (let i = 0; i < enemies.length; i++) {
    const sender = enemies[i];
    if (sender.alertStage !== 'alarmed' || sender.commsCooldown > 0 || !sender.targetPos) {
      continue;
    }

    const spec = ENEMY_SPECS[sender.archetype];
    let emittedCount = 0;
    let emittedCrossFloorTo: FloorId | null = null;

    for (let j = 0; j < enemies.length; j++) {
      const receiver = enemies[j];
      if (receiver.id === sender.id) continue;

      const floorDelta = Math.abs(receiver.floor - sender.floor);
      const crossFloor = floorDelta > 0;
      if (floorDelta > 1) continue;
      if (crossFloor) {
        if (!spec.canRelayCrossFloor || player.flags.radio_sabotaged) continue;
      }

      const d = dist2D(sender.pos, receiver.pos);
      if (d > spec.commsRange) continue;

      // Avoid duplicating an in-flight pulse to the same ally
      const alreadyInFlight = commsPulses.some(
        (p) =>
          !p.delivered &&
          !p.cancelled &&
          p.fromEnemyId === sender.id &&
          p.toEnemyId === receiver.id
      );
      if (alreadyInFlight) continue;

      // Avoid spamming an ally already actively alarmed on the exact same spot
      if (
        receiver.alertStage === 'alarmed' &&
        receiver.targetPos &&
        dist2D(receiver.targetPos, sender.targetPos) < 2.2
      ) {
        continue;
      }

      const duration = computeCommsDelay(
        sender.archetype,
        receiver.archetype,
        d,
        crossFloor
      );

      const assignFlank = sender.archetype === 'sentinel' && !crossFloor;

      commsPulses.push({
        id: nextId('pulse'),
        fromEnemyId: sender.id,
        toEnemyId: receiver.id,
        fromName: sender.name,
        toName: receiver.name,
        fromFloor: sender.floor,
        toFloor: receiver.floor,
        fromPos: { x: sender.pos.x, z: sender.pos.z },
        toPos: { x: receiver.pos.x, z: receiver.pos.z },
        channel: spec.commsChannel,
        elapsed: 0,
        duration,
        targetPos: { x: sender.targetPos.x, z: sender.targetPos.z },
        targetFloor: sender.floor,
        assignFlank,
        delivered: false,
        cancelled: false,
      });
      emittedCount += 1;
      if (crossFloor) {
        emittedCrossFloorTo = receiver.floor;
      }
    }

    if (emittedCount > 0) {
      sender.commsCooldown = sender.archetype === 'signal_officer' ? 5.5 : 6.5;
      onSoundEffect?.({ type: 'comms', channel: spec.commsChannel });
      if (emittedCrossFloorTo !== null) {
        const floorCode =
          emittedCrossFloorTo === 0
            ? 'B1'
            : emittedCrossFloorTo === 4
              ? 'ROOF'
              : `${emittedCrossFloorTo}F`;
        onToast?.(
          'Shortwave Radio Relay!',
          `${sender.name} is transmitting your position to ${floorCode}.`,
          'alert'
        );
      }
    }
  }

  // 4. Advance & Deliver Coordination Pulses
  const enemyById = new Map<string, EnemyState>();
  for (let i = 0; i < enemies.length; i++) {
    enemyById.set(enemies[i].id, enemies[i]);
  }

  for (let p = commsPulses.length - 1; p >= 0; p--) {
    const pulse = commsPulses[p];
    const fromE = enemyById.get(pulse.fromEnemyId);
    const toE = enemyById.get(pulse.toEnemyId);
    if (fromE) {
      pulse.fromPos = { x: fromE.pos.x, z: fromE.pos.z };
    }
    if (toE) {
      pulse.toPos = { x: toE.pos.x, z: toE.pos.z };
    }

    pulse.elapsed += dt;

    if (!pulse.delivered && !pulse.cancelled && pulse.elapsed >= pulse.duration) {
      pulse.delivered = true;
      stats.commsRelaysCompleted += 1;

      if (toE) {
        const minSusp = pulse.channel === 'voice' ? 62 : 75;
        toE.suspicion = Math.min(95, Math.max(toE.suspicion, minSusp));
        toE.alertStage = alertStageFromSuspicion(toE.suspicion);
        toE.lastCommsFrom = pulse.fromName;
        toE.lastStimulus = 'comms';
        toE.vigilanceTimer = Math.max(toE.vigilanceTimer, 18);

        if (pulse.assignFlank) {
          const portalPos = findNearestPortalPosOnFloor(
            portals,
            toE.floor,
            pulse.targetPos
          );
          toE.targetPos = portalPos ?? { x: pulse.targetPos.x, z: pulse.targetPos.z };
          toE.behavior = 'flank';
          toE.bark = { text: 'Copy — cutting off the portal!', ttl: 2.8 };
        } else if (pulse.toFloor !== pulse.targetFloor) {
          const portalPos = findNearestPortalPosOnFloor(
            portals,
            toE.floor,
            pulse.targetPos,
            pulse.targetFloor
          );
          toE.targetPos = portalPos ?? { x: pulse.targetPos.x, z: pulse.targetPos.z };
          toE.behavior = 'investigate';
          toE.bark = { text: 'Radio alert! Watching the stairs!', ttl: 2.8 };
        } else {
          toE.targetPos = { x: pulse.targetPos.x, z: pulse.targetPos.z };
          toE.behavior = 'investigate';
          toE.bark = { text: 'Acknowledged — moving to intercept!', ttl: 2.6 };
        }
      }
    }

    // Remove finished pulses after a brief arrival glow window
    if (pulse.elapsed >= pulse.duration + 0.45 || pulse.cancelled) {
      commsPulses.splice(p, 1);
    }
  }

  // 5. Update Guard Movement & Behavior State Machines
  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    const spec = ENEMY_SPECS[enemy.archetype];
    const floor = floors[enemy.floor];
    const sawPlayer = sawPlayerMap.get(enemy.id) === true;

    const turnRate =
      enemy.alertStage === 'alarmed'
        ? 7.2
        : enemy.vigilanceTimer > 0
          ? 5.6
          : 4.2;

    if (sawPlayer && enemy.targetPos) {
      const lookAngle = Math.atan2(
        enemy.targetPos.z - enemy.pos.z,
        enemy.targetPos.x - enemy.pos.x
      );
      enemy.facingRad = rotateToward(enemy.facingRad, lookAngle, turnRate * dt);
    }

    const moveTowardTarget = (target: Vec2, speed: number): { arrived: boolean; stuck: boolean } => {
      const dx = target.x - enemy.pos.x;
      const dz = target.z - enemy.pos.z;
      const d = Math.hypot(dx, dz);
      if (d <= 0.35) {
        return { arrived: true, stuck: false };
      }

      const desiredAngle = Math.atan2(dz, dx);
      enemy.facingRad = rotateToward(enemy.facingRad, desiredAngle, turnRate * dt);

      const stepDist = Math.min(d, speed * dt);
      const vx = (dx / d) * stepDist;
      const vz = (dz / d) * stepDist;
      const nextPos = resolveMovement(floor, enemy.pos, { x: vx, z: vz }, ENEMY_RADIUS);
      let moved = dist2D(enemy.pos, nextPos);

      // Gentle obstacle avoidance steering if snagged on a corner
      if (moved < stepDist * 0.2 && stepDist > 0.005) {
        const perpA = resolveMovement(
          floor,
          enemy.pos,
          { x: -vz * 0.9, z: vx * 0.9 },
          ENEMY_RADIUS
        );
        const perpB = resolveMovement(
          floor,
          enemy.pos,
          { x: vz * 0.9, z: -vx * 0.9 },
          ENEMY_RADIUS
        );
        const distA = dist2D(perpA, target);
        const distB = dist2D(perpB, target);
        const better = distA < distB ? perpA : perpB;
        const altMoved = dist2D(enemy.pos, better);
        if (altMoved > moved) {
          enemy.pos = better;
          moved = altMoved;
        } else {
          enemy.pos = nextPos;
        }
      } else {
        enemy.pos = nextPos;
      }

      if (moved > 0.001) {
        enemy.walkPhase += moved * 2.4;
      }
      return {
        arrived: dist2D(enemy.pos, target) <= 0.48,
        stuck: moved < stepDist * 0.12 && stepDist > 0.01,
      };
    };

    switch (enemy.behavior) {
      case 'patrol': {
        if (enemy.waypoints.length === 0) break;
        const wp = enemy.waypoints[enemy.waypointIndex % enemy.waypoints.length];
        const res = moveTowardTarget(wp, spec.patrolSpeed);
        if (res.arrived) {
          enemy.waypointIndex = (enemy.waypointIndex + 1) % enemy.waypoints.length;
          if (enemy.pauseSec > 0) {
            enemy.behavior = 'pause';
            enemy.pauseTimer = enemy.pauseSec;
          }
        }
        break;
      }

      case 'pause': {
        enemy.pauseTimer -= dt;
        // Subtle idle look toward next waypoint
        if (enemy.waypoints.length > 0 && !sawPlayer) {
          const nextWp = enemy.waypoints[enemy.waypointIndex % enemy.waypoints.length];
          const lookAngle = Math.atan2(
            nextWp.z - enemy.pos.z,
            nextWp.x - enemy.pos.x
          );
          enemy.facingRad = rotateToward(enemy.facingRad, lookAngle, turnRate * 0.45 * dt);
        }
        if (enemy.pauseTimer <= 0) {
          enemy.behavior = 'patrol';
        }
        break;
      }

      case 'turn_to_stimulus': {
        if (!enemy.targetPos) {
          enemy.behavior = 'patrol';
          break;
        }
        const targetAngle = Math.atan2(
          enemy.targetPos.z - enemy.pos.z,
          enemy.targetPos.x - enemy.pos.x
        );
        enemy.facingRad = rotateToward(enemy.facingRad, targetAngle, turnRate * dt);
        const angleErr = Math.abs(normalizeAngle(targetAngle - enemy.facingRad));
        if (enemy.suspicion >= 30) {
          enemy.behavior = 'investigate';
        } else if (angleErr < 0.18 && enemy.suspicion < 10) {
          enemy.behavior = 'patrol';
        }
        break;
      }

      case 'investigate':
      case 'flank': {
        if (!enemy.targetPos) {
          enemy.behavior = 'sweep';
          enemy.sweepTimer = 2.8;
          enemy.sweepOriginFacing = enemy.facingRad;
          break;
        }
        const speed =
          enemy.alertStage === 'alarmed' ? spec.alarmSpeed : spec.investigateSpeed;
        const res = moveTowardTarget(enemy.targetPos, speed);
        if (res.arrived || (res.stuck && !sawPlayer)) {
          enemy.behavior = 'sweep';
          enemy.sweepTimer = 2.8;
          enemy.sweepOriginFacing = enemy.facingRad;
        }
        break;
      }

      case 'sweep': {
        enemy.sweepTimer -= dt;
        if (!sawPlayer) {
          // Smooth left-right lantern sweep over 2.8s
          const progress = 1 - clamp(enemy.sweepTimer / 2.8, 0, 1);
          const sweepOffset = Math.sin(progress * Math.PI * 2) * 0.92;
          enemy.facingRad = normalizeAngle(enemy.sweepOriginFacing + sweepOffset);
        } else if (enemy.targetPos) {
          // Re-spotted player while sweeping!
          enemy.behavior = 'investigate';
          break;
        }

        if (enemy.sweepTimer <= 0) {
          enemy.vigilanceTimer = 16.0;
          enemy.suspicion = Math.min(enemy.suspicion, 24);
          enemy.alertStage = alertStageFromSuspicion(enemy.suspicion);
          enemy.targetPos = null;
          enemy.lastCommsFrom = null;
          enemy.behavior = 'returning';
          enemy.bark = { text: returnBark(enemy.archetype), ttl: 2.2 };
        }
        break;
      }

      case 'returning': {
        if (enemy.waypoints.length === 0) {
          enemy.behavior = 'patrol';
          break;
        }
        const wp = enemy.waypoints[enemy.waypointIndex % enemy.waypoints.length];
        const res = moveTowardTarget(wp, spec.patrolSpeed);
        if (res.arrived) {
          enemy.behavior = 'patrol';
        }
        break;
      }
    }
  }

  return { captureReport: null };
}
