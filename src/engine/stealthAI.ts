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

export interface PortalTraversalRecord {
  portalId: string;
  fromFloor: FloorId;
  toFloor: FloorId;
  fromPos: Vec2;
  toPos: Vec2;
  timeSec: number;
}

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
  lastPortalTraversal?: PortalTraversalRecord | null;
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

function floorLabel(floorId: FloorId): string {
  if (floorId === 0) return 'B1';
  if (floorId === 4) return 'ROOF';
  return `${floorId}F`;
}

/**
 * Shared effective visual detection range for an enemy archetype given the player's
 * current light level and crouch stance. Used identically by AI perception & 3D cone rendering.
 */
export function getEffectiveVisionRange(
  archetype: EnemyArchetype,
  lightLevel: number,
  crouching: boolean
): number {
  const spec = ENEMY_SPECS[archetype];
  const light = clamp(lightLevel, 0, 1);
  // Shadow (0.15) cuts range ~38% (0.627x); bright light extends up to 1.12x
  const lightRangeMod = 0.54 + 0.58 * light;
  // Crouching cuts range ~22%
  const crouchRangeMod = crouching ? 0.78 : 1.0;
  return spec.visionRange * lightRangeMod * crouchRangeMod;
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

  if (Math.abs(delta.x) > 1e-7) {
    const targetX = clamp(curX + delta.x, minX, maxX);
    if (!checkObstacleCollision(floor, { x: targetX, z: curZ }, radius)) {
      curX = targetX;
    } else {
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

// ============================================================================
// PER-FLOOR 2D NAV-GRID & A* PATHFINDING (0.5m cells = 48x36)
// ============================================================================

const NAV_CELL = 0.5;
const NAV_W = Math.round(WORLD_WIDTH / NAV_CELL); // 48
const NAV_H = Math.round(WORLD_DEPTH / NAV_CELL); // 36
const NAV_SIZE = NAV_W * NAV_H;

const navGridCache = new WeakMap<FloorDef, Map<number, Uint8Array>>();

function getNavGrid(floor: FloorDef, radius: number): Uint8Array {
  let byRadius = navGridCache.get(floor);
  if (!byRadius) {
    byRadius = new Map<number, Uint8Array>();
    navGridCache.set(floor, byRadius);
  }
  const key = Math.round(radius * 100);
  let grid = byRadius.get(key);
  if (grid) return grid;

  grid = new Uint8Array(NAV_SIZE);
  const inflated = radius + 0.06;
  for (let gz = 0; gz < NAV_H; gz++) {
    const wz = (gz + 0.5) * NAV_CELL;
    for (let gx = 0; gx < NAV_W; gx++) {
      const wx = (gx + 0.5) * NAV_CELL;
      if (checkObstacleCollision(floor, { x: wx, z: wz }, inflated)) {
        grid[gz * NAV_W + gx] = 1;
      }
    }
  }
  byRadius.set(key, grid);
  return grid;
}

function worldToCell(p: Vec2): { gx: number; gz: number } {
  return {
    gx: clamp(Math.floor(p.x / NAV_CELL), 0, NAV_W - 1),
    gz: clamp(Math.floor(p.z / NAV_CELL), 0, NAV_H - 1),
  };
}

function cellToWorld(gx: number, gz: number): Vec2 {
  return {
    x: (gx + 0.5) * NAV_CELL,
    z: (gz + 0.5) * NAV_CELL,
  };
}

function findNearestWalkableCell(
  grid: Uint8Array,
  startGx: number,
  startGz: number,
  maxRadius = 6
): { gx: number; gz: number } | null {
  if (grid[startGz * NAV_W + startGx] === 0) {
    return { gx: startGx, gz: startGz };
  }
  let best: { gx: number; gz: number } | null = null;
  let bestDistSq = Infinity;
  for (let r = 1; r <= maxRadius; r++) {
    for (let dz = -r; dz <= r; dz++) {
      const gz = startGz + dz;
      if (gz < 0 || gz >= NAV_H) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const gx = startGx + dx;
        if (gx < 0 || gx >= NAV_W) continue;
        if (grid[gz * NAV_W + gx] === 0) {
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            best = { gx, gz };
          }
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * Checks whether an entity of given radius can walk directly from A to B without hitting obstacles.
 */
export function hasClearMovementSegment(
  floor: FloorDef,
  a: Vec2,
  b: Vec2,
  radius: number
): boolean {
  const d = dist2D(a, b);
  if (d < 1e-4) return true;
  const steps = Math.max(2, Math.ceil(d / 0.22));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = a.x + (b.x - a.x) * t;
    const pz = a.z + (b.z - a.z) * t;
    if (checkObstacleCollision(floor, { x: px, z: pz }, radius)) {
      return false;
    }
  }
  return true;
}

const DIRS_8: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/**
 * Fast 2D Grid A* pathfinder with LOS string-pulling smoothing.
 * Returns an ordered list of world waypoints ending near/at `to` (excluding `from`).
 */
export function findPath(
  floor: FloorDef,
  from: Vec2,
  to: Vec2,
  radius = ENEMY_RADIUS
): Vec2[] {
  const inflated = radius + 0.05;
  if (hasClearMovementSegment(floor, from, to, inflated)) {
    return [{ x: to.x, z: to.z }];
  }

  const grid = getNavGrid(floor, radius);
  const startRaw = worldToCell(from);
  const goalRaw = worldToCell(to);
  const start = findNearestWalkableCell(grid, startRaw.gx, startRaw.gz);
  const goal = findNearestWalkableCell(grid, goalRaw.gx, goalRaw.gz);
  if (!start || !goal) {
    return [{ x: to.x, z: to.z }];
  }

  const startIdx = start.gz * NAV_W + start.gx;
  const goalIdx = goal.gz * NAV_W + goal.gx;
  if (startIdx === goalIdx) {
    return [cellToWorld(goal.gx, goal.gz)];
  }

  const gScore = new Float32Array(NAV_SIZE);
  gScore.fill(Infinity);
  const fScore = new Float32Array(NAV_SIZE);
  fScore.fill(Infinity);
  const parent = new Int32Array(NAV_SIZE);
  parent.fill(-1);
  const closed = new Uint8Array(NAV_SIZE);
  const inOpen = new Uint8Array(NAV_SIZE);

  // Binary min-heap of cell indices keyed by fScore
  const heap: number[] = [];
  const heapPush = (idx: number) => {
    heap.push(idx);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fScore[heap[p]] <= fScore[heap[i]]) break;
      const tmp = heap[p];
      heap[p] = heap[i];
      heap[i] = tmp;
      i = p;
    }
  };
  const heapPop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && fScore[heap[l]] < fScore[heap[smallest]]) smallest = l;
        if (r < n && fScore[heap[r]] < fScore[heap[smallest]]) smallest = r;
        if (smallest === i) break;
        const tmp = heap[i];
        heap[i] = heap[smallest];
        heap[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  };

  const heuristic = (gx: number, gz: number): number => {
    const dx = Math.abs(gx - goal.gx);
    const dz = Math.abs(gz - goal.gz);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };

  gScore[startIdx] = 0;
  fScore[startIdx] = heuristic(start.gx, start.gz);
  inOpen[startIdx] = 1;
  heapPush(startIdx);

  let found = false;
  let closestIdx = startIdx;
  let closestH = heuristic(start.gx, start.gz);

  while (heap.length > 0) {
    const cur = heapPop();
    if (closed[cur]) continue;
    closed[cur] = 1;

    if (cur === goalIdx) {
      found = true;
      break;
    }

    const cx = cur % NAV_W;
    const cz = (cur - cx) / NAV_W;
    const curH = heuristic(cx, cz);
    if (curH < closestH) {
      closestH = curH;
      closestIdx = cur;
    }

    for (let d = 0; d < DIRS_8.length; d++) {
      const [ox, oz, cost] = DIRS_8[d];
      const nx = cx + ox;
      const nz = cz + oz;
      if (nx < 0 || nx >= NAV_W || nz < 0 || nz >= NAV_H) continue;
      const nIdx = nz * NAV_W + nx;
      if (closed[nIdx] || grid[nIdx] === 1) continue;

      // Prevent diagonal corner cutting through obstacle corners
      if (ox !== 0 && oz !== 0) {
        if (grid[cz * NAV_W + nx] === 1 || grid[nz * NAV_W + cx] === 1) {
          continue;
        }
      }

      const tentativeG = gScore[cur] + cost;
      if (tentativeG < gScore[nIdx]) {
        parent[nIdx] = cur;
        gScore[nIdx] = tentativeG;
        fScore[nIdx] = tentativeG + heuristic(nx, nz);
        inOpen[nIdx] = 1;
        heapPush(nIdx);
      }
    }
  }

  const endIdx = found ? goalIdx : closestIdx;
  const rawPoints: Vec2[] = [];
  let trace = endIdx;
  while (trace !== -1 && trace !== startIdx) {
    const gx = trace % NAV_W;
    const gz = (trace - gx) / NAV_W;
    rawPoints.push(cellToWorld(gx, gz));
    trace = parent[trace];
  }
  rawPoints.reverse();

  if (rawPoints.length === 0) {
    return [cellToWorld(goal.gx, goal.gz)];
  }

  // Append exact target if reachable cleanly from the final grid cell
  if (
    found &&
    !checkObstacleCollision(floor, to, radius) &&
    hasClearMovementSegment(floor, rawPoints[rawPoints.length - 1], to, inflated)
  ) {
    rawPoints.push({ x: to.x, z: to.z });
  }

  // LOS / movement-clearance string pulling to remove zigzag grid steps
  const smoothed: Vec2[] = [];
  let anchor: Vec2 = { x: from.x, z: from.z };
  let idx = 0;
  while (idx < rawPoints.length) {
    let farthest = idx;
    for (let j = rawPoints.length - 1; j > idx; j--) {
      if (hasClearMovementSegment(floor, anchor, rawPoints[j], inflated)) {
        farthest = j;
        break;
      }
    }
    smoothed.push(rawPoints[farthest]);
    anchor = rawPoints[farthest];
    idx = farthest + 1;
  }

  return smoothed;
}

// ============================================================================
// COORDINATION DELAY & BARKS
// ============================================================================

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
      ? '*metallic click* Ping...'
      : '*optic whirr* Motion.';
  }
  if (stimulus === 'coin') return 'A coin? Let me check...';
  if (stimulus === 'creak') return 'Floorboard groaned...';
  if (stimulus === 'mechanical') return 'What was that clank?!';
  if (archetype === 'signal_officer') return 'Hold on... who is there?';
  if (archetype === 'sentinel') return 'Did that shadow move?';
  return "Hold on... who's there?";
}

function alarmBark(archetype: EnemyArchetype, floor: FloorId, radioSabotaged: boolean): string {
  const floorTag = floorLabel(floor);
  switch (archetype) {
    case 'watchman':
      return 'Intruder! Convergence!';
    case 'signal_officer':
      return radioSabotaged
        ? `Contact on ${floorTag} — relay dead!`
        : `Contact on ${floorTag} — relaying!`;
    case 'clockwork_hound':
      return '*HARMONIC CHIME* Locked!';
    case 'sentinel':
      return 'Intruder! Seal the exits!';
  }
}

function returnBark(archetype: EnemyArchetype): string {
  switch (archetype) {
    case 'clockwork_hound':
      return '*chime fades* Resuming.';
    case 'sentinel':
      return 'Stay sharp. Watch shadows.';
    case 'signal_officer':
      return 'All clear... channel hot.';
    default:
      return 'Must be the tide... staying alert.';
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

function findPortalBetweenFloors(
  portals: PortalDef[],
  fromFloor: FloorId,
  toFloor: FloorId,
  nearPos: Vec2,
  flags: Record<string, boolean>
): { fromPos: Vec2; toPos: Vec2; portalId: string } | null {
  let best: { fromPos: Vec2; toPos: Vec2; portalId: string; dist: number } | null = null;
  for (let i = 0; i < portals.length; i++) {
    const p = portals[i];
    if (p.isEscape) continue;
    if (p.lockedByFlag && !flags[p.lockedByFlag]) continue;

    if (p.fromFloor === fromFloor && p.toFloor === toFloor) {
      const d = dist2D(nearPos, p.fromPos);
      if (!best || d < best.dist) {
        best = { fromPos: p.fromPos, toPos: p.toPos, portalId: p.id, dist: d };
      }
    } else if (p.bidirectional && p.toFloor === fromFloor && p.fromFloor === toFloor) {
      const d = dist2D(nearPos, p.toPos);
      if (!best || d < best.dist) {
        best = { fromPos: p.toPos, toPos: p.fromPos, portalId: p.id, dist: d };
      }
    }
  }
  return best
    ? { fromPos: best.fromPos, toPos: best.toPos, portalId: best.portalId }
    : null;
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
        : 'Sabotage the 3F Telegraph Relay Breaker to cut cross-floor radio, and break sightline before nearby guards finish relaying alerts.';
  } else if (dist2D(enemy.pos, player.pos) < 1.2) {
    triggerReason = 'Collided with a patrolling guard at close quarters.';
    tacticalTip =
      'Crouch [Shift] and keep wider spacing around patrol corners; use Portal Peek [F] or Aether Lens [X] before stepping into intersections.';
  } else if (enemy.lastStimulus === 'creak' || (player.onCreakyFloor && !player.crouching)) {
    triggerReason = 'Weathered creaky floorboards betrayed your footsteps.';
    tacticalTip =
      'Crouch [Shift] whenever crossing weathered creaky boards in the 2F Velvet Gallery to move silently.';
  } else if (enemy.lastStimulus === 'footstep') {
    triggerReason = 'Running footsteps alerted a nearby patrol.';
    tacticalTip =
      'Crouch [Shift] near guards and Clockwork Hounds so your footsteps stay silent.';
  } else if (enemy.lastStimulus === 'mechanical') {
    triggerReason = 'Drawn directly by the noise of an activated mechanism or jammed lock.';
    tacticalTip =
      'Valves, jammed locks, and clockwork mechanisms echo loudly. Reposition into cover or duck through a nearby portal right after triggering them.';
  } else if (player.lightLevel > 0.72) {
    triggerReason = 'Exposed in bright lamp or observatory beacon light.';
    tacticalTip =
      'Step into shadow alcoves and pillar cover — bright lamps and the sweeping roof beacon boost guard suspicion speed up to 1.45×.';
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

// ============================================================================
// PER-ENEMY PRIVATE NAVIGATION & PURSUIT RUNTIME (WeakMap keyed by EnemyState)
// ============================================================================

interface PortalChaseState {
  portalId: string;
  fromFloor: FloorId;
  toFloor: FloorId;
  fromPos: Vec2;
  toPos: Vec2;
  waitTimer: number;
  phase: 'moving_to_portal' | 'climbing';
  isReturningHome: boolean;
}

interface EnemyNavRuntime {
  homeFloor: FloorId;
  path: Vec2[];
  pathGoal: Vec2 | null;
  pathFloor: FloorId;
  investigateTimer: number;
  stuckTimer: number;
  totalStuckTimer: number;
  lastAnchorPos: Vec2;
  portalChase: PortalChaseState | null;
  lastProcessedTraversalTime: number;
}

const enemyRuntimeMap = new WeakMap<EnemyState, EnemyNavRuntime>();

function getEnemyRuntime(enemy: EnemyState): EnemyNavRuntime {
  let rt = enemyRuntimeMap.get(enemy);
  if (!rt) {
    rt = {
      homeFloor: enemy.floor,
      path: [],
      pathGoal: null,
      pathFloor: enemy.floor,
      investigateTimer: 0,
      stuckTimer: 0,
      totalStuckTimer: 0,
      lastAnchorPos: { x: enemy.pos.x, z: enemy.pos.z },
      portalChase: null,
      lastProcessedTraversalTime: -1,
    };
    enemyRuntimeMap.set(enemy, rt);
  }
  return rt;
}

/**
 * Advances every enemy's perception, alert state machine, A* navigation, portal pursuit,
 * and coordination pulses.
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
    clockTimeSec,
    stats,
    totalClues,
    lastPortalTraversal,
    nextId,
    onToast,
    onSoundEffect,
  } = ctx;

  if (dt <= 0) return { captureReport: null };

  const sawPlayerMap = new Map<string, boolean>();
  const directConeSightMap = new Map<string, boolean>();
  const heardStimulusMap = new Map<string, boolean>();
  const respawnProtected = (player.respawnGraceSec ?? 0) > 0;
  const MAX_SOUND_SUSPICION = 68;
  const PEEK_FACING_HALF_RAD = (105 * Math.PI) / 180;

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
    const rt = getEnemyRuntime(enemy);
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
    let sawInCone = false;
    let heardStimulus = false;

    // 2a. Visual & Short-Range Rear/Proximity Detection (same floor; active EVEN WHILE PEEKING! Only suppressed during respawnGraceSec)
    if (enemy.floor === player.floor && !respawnProtected) {
      const dx = player.pos.x - enemy.pos.x;
      const dz = player.pos.z - enemy.pos.z;
      const dist = Math.hypot(dx, dz);

      const light = clamp(player.lightLevel, 0, 1);
      const effectiveRange = getEffectiveVisionRange(
        enemy.archetype,
        light,
        player.crouching
      );
      const rearAwarenessRadius = player.crouching ? 1.55 : 2.15;

      if (dist <= effectiveRange || dist <= rearAwarenessRadius || dist < 2.4) {
        if (hasLineOfSight(floor, enemy.pos, player.pos)) {
          let fillPerSec = 0;
          let immediateCloseCapture = false;
          const angleToPlayer = Math.atan2(dz, dx);
          const angleDiff = Math.abs(
            normalizeAngle(angleToPlayer - enemy.facingRad)
          );

          // Close-quarters bump (or alarmed physical catch within 1.15m)
          if (dist < 0.95 || (enemy.suspicion >= 70 && dist < 1.15)) {
            fillPerSec = 140;
            immediateCloseCapture = true;
            sawInCone = true;
          }

          // Primary forward cone detection
          if (dist <= effectiveRange && angleDiff <= spec.peripheralHalfAngleRad) {
            sawInCone = true;
            const coneFactor =
              angleDiff <= spec.coreHalfAngleRad ? 1.0 : 0.45;
            const proxFactor =
              0.7 +
              0.9 * (1 - clamp(dist / Math.max(0.01, effectiveRange), 0, 1));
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
            let coneRate =
              spec.suspicionFillPerSec *
              coneFactor *
              proxFactor *
              crouchFillMod *
              lightFillMod *
              vigilanceMod;

            // Tactical Alarm Pursuit Window (70 -> 100 takes ~1.4-1.9s at mid-range unless guard closes < 1.15m)
            if (enemy.suspicion >= 70 && !immediateCloseCapture) {
              const pursuitCap =
                light > 0.72 && dist < effectiveRange * 0.55
                  ? 22
                  : light > 0.65
                    ? 19
                    : 16;
              coneRate = Math.min(coneRate, pursuitCap);
            }

            fillPerSec = Math.max(fillPerSec, coneRate);
          }

          // Short-range rear/side proximity awareness (eliminates infinite crouch-tailgating!)
          if (dist <= rearAwarenessRadius && !immediateCloseCapture) {
            const rearRate = player.crouching ? 15 : 24;
            fillPerSec = Math.max(fillPerSec, rearRate);
          }

          if (fillPerSec > 0) {
            sawPlayer = true;
            // If crossing from <70 to >=70 in one tick, don't overshoot deep into 70..100
            const nextSusp = enemy.suspicion + fillPerSec * dt;
            if (!immediateCloseCapture && enemy.suspicion < 70 && nextSusp > 72) {
              enemy.suspicion = 72;
            } else {
              enemy.suspicion = Math.min(100, nextSusp);
            }
            enemy.lastStimulus = 'vision';
            enemy.targetPos = { x: player.pos.x, z: player.pos.z };
            rt.investigateTimer = 0;

            // Shoulder-check / glance when suspicion reaches 12..29
            if (
              enemy.suspicion >= 12 &&
              enemy.suspicion < 30 &&
              (enemy.behavior === 'patrol' ||
                enemy.behavior === 'pause' ||
                enemy.behavior === 'returning')
            ) {
              enemy.behavior = 'turn_to_stimulus';
            }
          }

          // Interrupt Portal Peek when a guard on player.floor hits suspicion >= 22,
          // OR closes within 2.4m with LOS while facing within 105° or moving toward the player.
          if (player.peekingPortalId !== null) {
            let movingTowardPlayer = false;
            const moveTarget =
              enemy.targetPos ??
              (enemy.waypoints.length > 0
                ? enemy.waypoints[enemy.waypointIndex % enemy.waypoints.length]
                : null);
            if (moveTarget && enemy.behavior !== 'pause' && enemy.behavior !== 'sweep') {
              const mdx = moveTarget.x - enemy.pos.x;
              const mdz = moveTarget.z - enemy.pos.z;
              const mLen = Math.hypot(mdx, mdz);
              if (mLen > 0.05 && dist > 0.05) {
                const dot = (mdx * dx + mdz * dz) / (mLen * dist);
                movingTowardPlayer = dot > 0.25;
              }
            }

            const facingOrApproaching =
              angleDiff <= PEEK_FACING_HALF_RAD || movingTowardPlayer;

            if (enemy.suspicion >= 22 || (dist < 2.4 && facingOrApproaching)) {
              player.peekingPortalId = null;
              player.peekTargetFloor = null;
              player.peekTargetPos = null;
              onSoundEffect?.({ type: 'suspicion', stage: 'alarmed' });
              onToast?.(
                'Watch your back!',
                'A patrol spotted you while peeking!',
                'warning'
              );
            }
          }
        }
      }
    }

    // 2b. Auditory Detection (same floor sound events — capped at 68 so sound alone never pushes unseen guards into alarmed >= 70!)
    for (let s = 0; s < newSounds.length; s++) {
      const sound = newSounds[s];
      if (sound.floor !== enemy.floor) continue;

      if (sound.kind === 'coin') {
        const assigned = coinAssignments.get(enemy.id);
        if (!assigned || assigned.id !== sound.id || sawPlayer) continue;
        heardStimulus = true;
        enemy.suspicion = Math.max(enemy.suspicion, Math.min(MAX_SOUND_SUSPICION, 35));
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'coin';
        enemy.behavior = 'investigate';
        rt.investigateTimer = 0;
        rt.pathGoal = null;
        enemy.bark = { text: curiousBark(enemy.archetype, 'coin'), ttl: 2.6 };
        continue;
      }

      const hearRadius = sound.maxRadius * spec.hearingMultiplier;
      const d = dist2D(enemy.pos, sound.pos);
      if (d > hearRadius) continue;

      const prox = 1 - clamp(d / Math.max(0.01, hearRadius), 0, 1);
      heardStimulus = true;

      if (sound.kind === 'footstep') {
        const gain = 24 + 14 * prox;
        enemy.suspicion = Math.max(
          enemy.suspicion,
          Math.min(MAX_SOUND_SUSPICION, enemy.suspicion + gain)
        );
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'footstep';
        rt.investigateTimer = 0;
        if (enemy.suspicion >= 30 && enemy.behavior !== 'flank') {
          enemy.behavior = 'investigate';
        } else if (enemy.behavior === 'patrol' || enemy.behavior === 'pause') {
          enemy.behavior = 'turn_to_stimulus';
        }
      } else if (sound.kind === 'creak') {
        const gain = 36 + 16 * prox;
        enemy.suspicion = Math.max(
          enemy.suspicion,
          Math.min(MAX_SOUND_SUSPICION, Math.max(enemy.suspicion + gain, 38))
        );
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'creak';
        enemy.behavior = 'investigate';
        rt.investigateTimer = 0;
      } else if (sound.kind === 'mechanical' || sound.kind === 'gong') {
        const gain = sound.kind === 'gong' ? 48 + 20 * prox : 38 + 18 * prox;
        enemy.suspicion = Math.max(
          enemy.suspicion,
          Math.min(MAX_SOUND_SUSPICION, Math.max(enemy.suspicion + gain, 42))
        );
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'mechanical';
        enemy.behavior = 'investigate';
        rt.investigateTimer = 0;
      } else if (sound.kind === 'whistle') {
        enemy.suspicion = Math.max(
          enemy.suspicion,
          Math.min(MAX_SOUND_SUSPICION, Math.max(enemy.suspicion + 26, 40))
        );
        enemy.targetPos = { x: sound.pos.x, z: sound.pos.z };
        enemy.lastStimulus = 'comms';
        enemy.behavior = 'investigate';
        rt.investigateTimer = 0;
      }
    }

    sawPlayerMap.set(enemy.id, sawPlayer);
    directConeSightMap.set(enemy.id, sawInCone);
    heardStimulusMap.set(enemy.id, heardStimulus);

    // 2c. Suspicion Decay when no active stimulus
    if (!sawPlayer && !heardStimulus && enemy.suspicion > 0) {
      let decayMult = 1.0;
      let floorSuspicion = 0;
      if (enemy.behavior === 'investigate' || enemy.behavior === 'flank') {
        decayMult = 0.2;
        // Only hold floor while investigation is within its bounded timer (never traps indefinitely!)
        if (rt.investigateTimer < 8.5) {
          if (enemy.suspicion >= 70) floorSuspicion = 70;
          else if (enemy.suspicion >= 30) floorSuspicion = 30;
        }
      } else if (enemy.behavior === 'sweep') {
        decayMult = 0.52;
        if (enemy.suspicion >= 30 && enemy.sweepTimer > 0.1) {
          floorSuspicion = 30;
        }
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
        enemy.behavior === 'returning' ||
        enemy.behavior === 'turn_to_stimulus'
      ) {
        enemy.behavior = enemy.targetPos ? 'investigate' : 'sweep';
        rt.investigateTimer = 0;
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
        rt.investigateTimer = 0;
      }
    }
  }

  // 2e. Portal Pursuit Trigger: Alarmed guards within 8.5m of a traversed portal can follow through ONE floor!
  if (
    lastPortalTraversal &&
    clockTimeSec - lastPortalTraversal.timeSec <= 4.5
  ) {
    const travPortal = portals.find((p) => p.id === lastPortalTraversal.portalId);
    const portalUnlocked =
      travPortal &&
      !travPortal.isEscape &&
      (!travPortal.lockedByFlag || Boolean(player.flags[travPortal.lockedByFlag]));

    if (portalUnlocked) {
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        const rt = getEnemyRuntime(enemy);
        if (rt.lastProcessedTraversalTime === lastPortalTraversal.timeSec) continue;
        if (enemy.floor !== lastPortalTraversal.fromFloor) continue;
        if (enemy.alertStage !== 'alarmed' && enemy.suspicion < 65) continue;
        if (rt.portalChase && !rt.portalChase.isReturningHome) continue;
        // Guard only chases up to 1 floor away from its home floor
        if (Math.abs(lastPortalTraversal.toFloor - rt.homeFloor) > 1) continue;

        const dToPortal = dist2D(enemy.pos, lastPortalTraversal.fromPos);
        if (dToPortal <= 8.5) {
          rt.lastProcessedTraversalTime = lastPortalTraversal.timeSec;
          rt.portalChase = {
            portalId: lastPortalTraversal.portalId,
            fromFloor: lastPortalTraversal.fromFloor,
            toFloor: lastPortalTraversal.toFloor,
            fromPos: { ...lastPortalTraversal.fromPos },
            toPos: { ...lastPortalTraversal.toPos },
            waitTimer: 1.8,
            phase: 'moving_to_portal',
            isReturningHome: false,
          };
          rt.pathGoal = null;
          rt.investigateTimer = 0;
          enemy.targetPos = { ...lastPortalTraversal.fromPos };
          enemy.behavior = 'investigate';
          enemy.bark = { text: 'After them — through the passage!', ttl: 2.5 };
        }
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

      const alreadyInFlight = commsPulses.some(
        (p) =>
          !p.delivered &&
          !p.cancelled &&
          p.fromEnemyId === sender.id &&
          p.toEnemyId === receiver.id
      );
      if (alreadyInFlight) continue;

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
        onToast?.(
          'Shortwave Radio Relay!',
          `${sender.name} is transmitting your position to ${floorLabel(emittedCrossFloorTo)}.`,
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
        const toRt = getEnemyRuntime(toE);
        const minSusp = pulse.channel === 'voice' ? 62 : 75;
        toE.suspicion = Math.min(95, Math.max(toE.suspicion, minSusp));
        toE.alertStage = alertStageFromSuspicion(toE.suspicion);
        toE.lastCommsFrom = pulse.fromName;
        toE.lastStimulus = 'comms';
        toE.vigilanceTimer = Math.max(toE.vigilanceTimer, 18);
        toRt.investigateTimer = 0;
        toRt.pathGoal = null;

        if (pulse.assignFlank) {
          const portalPos = findNearestPortalPosOnFloor(
            portals,
            toE.floor,
            pulse.targetPos
          );
          toE.targetPos = portalPos ?? { x: pulse.targetPos.x, z: pulse.targetPos.z };
          toE.behavior = 'flank';
          toE.bark = { text: 'Copy — cutting off the exit!', ttl: 2.8 };
        } else if (pulse.toFloor !== pulse.targetFloor) {
          const portalPos = findNearestPortalPosOnFloor(
            portals,
            toE.floor,
            pulse.targetPos,
            pulse.targetFloor
          );
          toE.targetPos = portalPos ?? { x: pulse.targetPos.x, z: pulse.targetPos.z };
          toE.behavior = 'investigate';
          toE.bark = { text: 'Radio alert! Watching stairs!', ttl: 2.8 };
        } else {
          toE.targetPos = { x: pulse.targetPos.x, z: pulse.targetPos.z };
          toE.behavior = 'investigate';
          toE.bark = { text: 'Copy — moving to intercept!', ttl: 2.6 };
        }
      }
    }

    if (pulse.elapsed >= pulse.duration + 0.45 || pulse.cancelled) {
      commsPulses.splice(p, 1);
    }
  }

  // 5. Update Guard Movement, A* Navigation, Portal Pursuit & Behavior State Machines
  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    const rt = getEnemyRuntime(enemy);
    const spec = ENEMY_SPECS[enemy.archetype];
    const floor = floors[enemy.floor];
    const sawPlayer = sawPlayerMap.get(enemy.id) === true;
    const sawInCone = directConeSightMap.get(enemy.id) === true;

    const turnRate =
      enemy.alertStage === 'alarmed'
        ? 7.2
        : enemy.vigilanceTimer > 0
          ? 5.6
          : 4.2;

    if ((sawInCone || (sawPlayer && enemy.suspicion >= 12)) && enemy.targetPos) {
      const lookAngle = Math.atan2(
        enemy.targetPos.z - enemy.pos.z,
        enemy.targetPos.x - enemy.pos.x
      );
      enemy.facingRad = rotateToward(enemy.facingRad, lookAngle, turnRate * dt);
    }

    const followPathTo = (
      goal: Vec2,
      speed: number,
      arrivalRadius = 0.5
    ): { arrived: boolean; gaveUpStuck: boolean } => {
      if (dist2D(enemy.pos, goal) <= arrivalRadius) {
        rt.path = [];
        rt.pathGoal = null;
        rt.stuckTimer = 0;
        rt.totalStuckTimer = 0;
        return { arrived: true, gaveUpStuck: false };
      }

      // Recompute A* path if goal changed, floor changed, or path empty
      const needsRecompute =
        rt.path.length === 0 ||
        rt.pathFloor !== enemy.floor ||
        !rt.pathGoal ||
        dist2D(rt.pathGoal, goal) > 0.65;

      if (needsRecompute) {
        rt.path = findPath(floor, enemy.pos, goal, ENEMY_RADIUS);
        rt.pathGoal = { x: goal.x, z: goal.z };
        rt.pathFloor = enemy.floor;
      }

      // Advance past reached intermediate nodes
      while (rt.path.length > 1 && dist2D(enemy.pos, rt.path[0]) <= 0.34) {
        rt.path.shift();
      }

      const nextNode = rt.path[0] ?? goal;
      const dx = nextNode.x - enemy.pos.x;
      const dz = nextNode.z - enemy.pos.z;
      const d = Math.hypot(dx, dz);

      if (d <= 0.25 && rt.path.length <= 1) {
        rt.path = [];
        rt.pathGoal = null;
        rt.stuckTimer = 0;
        rt.totalStuckTimer = 0;
        return { arrived: true, gaveUpStuck: false };
      }

      const desiredAngle = Math.atan2(dz, dx);
      if (!sawPlayer) {
        enemy.facingRad = rotateToward(enemy.facingRad, desiredAngle, turnRate * dt);
      }

      const stepDist = Math.min(d, speed * dt);
      const vx = (dx / Math.max(d, 1e-5)) * stepDist;
      const vz = (dz / Math.max(d, 1e-5)) * stepDist;
      const nextPos = resolveMovement(floor, enemy.pos, { x: vx, z: vz }, ENEMY_RADIUS);
      const moved = dist2D(enemy.pos, nextPos);
      enemy.pos = nextPos;
      if (moved > 0.001) {
        enemy.walkPhase += moved * 2.4;
      }

      // Anti-stuck progress watchdog
      if (dist2D(enemy.pos, rt.lastAnchorPos) >= 0.1) {
        rt.lastAnchorPos = { x: enemy.pos.x, z: enemy.pos.z };
        rt.stuckTimer = 0;
        rt.totalStuckTimer = 0;
      } else {
        rt.stuckTimer += dt;
        rt.totalStuckTimer += dt;
        if (rt.stuckTimer >= 1.2) {
          // Force A* replan around obstacle
          rt.path = findPath(floor, enemy.pos, goal, ENEMY_RADIUS);
          rt.pathGoal = { x: goal.x, z: goal.z };
          rt.pathFloor = enemy.floor;
          rt.stuckTimer = 0;
        }
        if (rt.totalStuckTimer >= 2.5) {
          rt.path = [];
          rt.pathGoal = null;
          rt.stuckTimer = 0;
          rt.totalStuckTimer = 0;
          return { arrived: false, gaveUpStuck: true };
        }
      }

      const reachedFinal =
        dist2D(enemy.pos, goal) <= arrivalRadius ||
        (rt.path.length === 1 && dist2D(enemy.pos, rt.path[0]) <= 0.34);

      if (reachedFinal) {
        rt.path = [];
        rt.pathGoal = null;
      }
      return { arrived: reachedFinal, gaveUpStuck: false };
    };

    // 5a. Handle active Portal Pursuit / Return-to-Home-Floor transition
    if (rt.portalChase) {
      const chase = rt.portalChase;
      if (chase.phase === 'moving_to_portal') {
        const moveSpeed = chase.isReturningHome ? spec.patrolSpeed : spec.alarmSpeed;
        const res = followPathTo(chase.fromPos, moveSpeed, 0.78);
        if (res.arrived) {
          chase.phase = 'climbing';
          if (!chase.isReturningHome) {
            enemy.bark = { text: 'Following through!', ttl: 1.8 };
          }
        } else if (res.gaveUpStuck) {
          rt.portalChase = null;
          enemy.behavior = 'sweep';
          enemy.sweepTimer = 2.8;
          enemy.sweepOriginFacing = enemy.facingRad;
        }
        continue;
      } else {
        // Climbing / traversing stairs or shaft
        chase.waitTimer -= dt;
        if (chase.waitTimer <= 0) {
          enemy.floor = chase.toFloor;
          enemy.pos = { x: chase.toPos.x, z: chase.toPos.z };
          rt.path = [];
          rt.pathGoal = null;
          rt.pathFloor = chase.toFloor;
          rt.lastAnchorPos = { x: enemy.pos.x, z: enemy.pos.z };
          rt.stuckTimer = 0;
          rt.totalStuckTimer = 0;
          rt.portalChase = null;

          if (chase.isReturningHome) {
            enemy.targetPos = null;
            enemy.behavior = 'returning';
          } else {
            enemy.suspicion = Math.max(enemy.suspicion, 72);
            enemy.alertStage = alertStageFromSuspicion(enemy.suspicion);
            enemy.targetPos =
              player.floor === chase.toFloor
                ? { x: player.pos.x, z: player.pos.z }
                : { x: chase.toPos.x, z: chase.toPos.z };
            enemy.behavior = 'investigate';
            rt.investigateTimer = 0;
            enemy.bark = {
              text: `Entered ${floorLabel(chase.toFloor)} — searching!`,
              ttl: 2.8,
            };
            onSoundEffect?.({ type: 'suspicion', stage: 'alarmed' });
            onToast?.(
              'Pursuit Across Floors',
              `${enemy.name} followed you to ${floorLabel(chase.toFloor)}!`,
              'alert'
            );
          }
        }
        continue;
      }
    }

    // 5b. If away from home floor and fully calmed down, return home through a portal
    if (
      enemy.floor !== rt.homeFloor &&
      enemy.suspicion <= 0.1 &&
      (enemy.behavior === 'returning' || enemy.behavior === 'patrol')
    ) {
      const homePortal = findPortalBetweenFloors(
        portals,
        enemy.floor,
        rt.homeFloor,
        enemy.pos,
        player.flags
      );
      if (homePortal) {
        rt.portalChase = {
          portalId: homePortal.portalId,
          fromFloor: enemy.floor,
          toFloor: rt.homeFloor,
          fromPos: { ...homePortal.fromPos },
          toPos: { ...homePortal.toPos },
          waitTimer: 1.5,
          phase: 'moving_to_portal',
          isReturningHome: true,
        };
        continue;
      }
    }

    // 5c. Standard Behavior State Machine
    switch (enemy.behavior) {
      case 'patrol': {
        if (enemy.floor !== rt.homeFloor) {
          // Sweep briefly while away from home floor until suspicion drops to 0
          enemy.behavior = 'returning';
          break;
        }
        if (enemy.waypoints.length === 0) break;
        const wp = enemy.waypoints[enemy.waypointIndex % enemy.waypoints.length];
        const res = followPathTo(wp, spec.patrolSpeed, 0.42);
        if (res.arrived || res.gaveUpStuck) {
          enemy.waypointIndex = (enemy.waypointIndex + 1) % enemy.waypoints.length;
          if (res.arrived && enemy.pauseSec > 0) {
            enemy.behavior = 'pause';
            enemy.pauseTimer = enemy.pauseSec;
          }
        }
        break;
      }

      case 'pause': {
        enemy.pauseTimer -= dt;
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
        if (enemy.suspicion >= 30) {
          enemy.behavior = 'investigate';
          rt.investigateTimer = 0;
        } else if (!sawPlayer && enemy.suspicion < 10) {
          enemy.behavior = 'patrol';
        }
        break;
      }

      case 'investigate':
      case 'flank': {
        if (!sawPlayer) {
          rt.investigateTimer += dt;
        }
        if (!enemy.targetPos || rt.investigateTimer >= 9.0) {
          enemy.behavior = 'sweep';
          enemy.sweepTimer = 2.8;
          enemy.sweepOriginFacing = enemy.facingRad;
          rt.investigateTimer = 0;
          rt.path = [];
          rt.pathGoal = null;
          break;
        }

        const speed =
          enemy.alertStage === 'alarmed' ? spec.alarmSpeed : spec.investigateSpeed;
        const res = followPathTo(enemy.targetPos, speed, 0.58);
        if (res.arrived || (res.gaveUpStuck && !sawPlayer)) {
          enemy.behavior = 'sweep';
          enemy.sweepTimer = 2.8;
          enemy.sweepOriginFacing = enemy.facingRad;
          rt.investigateTimer = 0;
        }
        break;
      }

      case 'sweep': {
        enemy.sweepTimer -= dt;
        if (!sawPlayer) {
          const progress = 1 - clamp(enemy.sweepTimer / 2.8, 0, 1);
          const sweepOffset = Math.sin(progress * Math.PI * 2) * 0.92;
          enemy.facingRad = normalizeAngle(enemy.sweepOriginFacing + sweepOffset);
        } else if (enemy.targetPos) {
          enemy.behavior = 'investigate';
          rt.investigateTimer = 0;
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
          rt.path = [];
          rt.pathGoal = null;
        }
        break;
      }

      case 'returning': {
        if (enemy.floor !== rt.homeFloor) {
          // Wait for suspicion to decay to 0, then return-to-home-floor portal logic triggers
          break;
        }
        if (enemy.waypoints.length === 0) {
          enemy.behavior = 'patrol';
          break;
        }
        const wp = enemy.waypoints[enemy.waypointIndex % enemy.waypoints.length];
        const res = followPathTo(wp, spec.patrolSpeed, 0.45);
        if (res.arrived) {
          enemy.behavior = 'patrol';
        } else if (res.gaveUpStuck) {
          enemy.waypointIndex = (enemy.waypointIndex + 1) % enemy.waypoints.length;
          enemy.behavior = 'patrol';
        }
        break;
      }
    }
  }

  // 6. Lightweight soft guard-to-guard separation (minSep = 0.85m) so chasing guards never stack
  const MIN_GUARD_SEP = 0.85;
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i];
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j];
      if (a.floor !== b.floor) continue;
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d >= MIN_GUARD_SEP) continue;

      const nx = d > 1e-4 ? dx / d : 1;
      const nz = d > 1e-4 ? dz / d : 0;
      const push = Math.min((MIN_GUARD_SEP - d) * 0.5, 2.4 * dt);
      const fl = floors[a.floor];
      a.pos = resolveMovement(fl, a.pos, { x: -nx * push, z: -nz * push }, ENEMY_RADIUS);
      b.pos = resolveMovement(fl, b.pos, { x: nx * push, z: nz * push }, ENEMY_RADIUS);
    }
  }

  return { captureReport: null };
}
