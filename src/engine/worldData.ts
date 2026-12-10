import type {
  FloorDef,
  FloorId,
  InteractableDef,
  MysteryHintTier,
  ObstacleDef,
  PortalDef,
  Vec2,
} from '../types/game';
import { FLOORS, INITIAL_ENEMIES, PLAYER_START, PORTALS } from '../data/floors';
import { CLUES, ITEMS, MYSTERY_HINTS } from '../data/mystery';

export { FLOORS, PORTALS, INITIAL_ENEMIES, PLAYER_START };
export { CLUES, ITEMS, MYSTERY_HINTS };

const FLOOR_MAP = new Map<FloorId, FloorDef>(FLOORS.map((f) => [f.id, f]));
const PORTAL_MAP = new Map<string, PortalDef>(PORTALS.map((p) => [p.id, p]));
const INTERACTABLE_MAP = new Map<string, InteractableDef>(
  FLOORS.flatMap((f) => f.interactables).map((item) => [item.id, item])
);

const DEFAULT_BEACON_SPEED = 0.42;

function getRoofBeaconSpec() {
  const roof = FLOOR_MAP.get(4);
  return roof?.lights.find((l) => l.sweeping);
}

export function getFloor(floorId: FloorId): FloorDef {
  const floor = FLOOR_MAP.get(floorId);
  if (!floor) {
    throw new Error(`Unknown floorId: ${floorId}`);
  }
  return floor;
}

export function getPortalsOnFloor(floorId: FloorId): PortalDef[] {
  return PORTALS.filter(
    (p) => p.fromFloor === floorId || (p.bidirectional && p.toFloor === floorId)
  );
}

export function getPortalById(id: string): PortalDef | undefined {
  return PORTAL_MAP.get(id);
}

export function getInteractablesOnFloor(floorId: FloorId): InteractableDef[] {
  return getFloor(floorId).interactables;
}

export function getInteractableById(id: string): InteractableDef | undefined {
  return INTERACTABLE_MAP.get(id);
}

export function getBeaconAngle(clockTimeSec: number): number {
  const beacon = getRoofBeaconSpec();
  const base = beacon?.baseAngleRad ?? 0;
  const speed = beacon?.sweepSpeed ?? DEFAULT_BEACON_SPEED;
  const twoPi = Math.PI * 2;
  return (((base + clockTimeSec * speed) % twoPi) + twoPi) % twoPi;
}

function pointInBox(p: Vec2, box: { x: number; z: number; w: number; d: number }): boolean {
  return p.x >= box.x && p.x <= box.x + box.w && p.z >= box.z && p.z <= box.z + box.d;
}

function segmentIntersectsAABB(a: Vec2, b: Vec2, box: ObstacleDef): boolean {
  const minX = box.x;
  const maxX = box.x + box.w;
  const minZ = box.z;
  const maxZ = box.z + box.d;
  const dx = b.x - a.x;
  const dz = b.z - a.z;

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (a.x < minX || a.x > maxX) return false;
  } else {
    const invDx = 1 / dx;
    let t1 = (minX - a.x) * invDx;
    let t2 = (maxX - a.x) * invDx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (a.z < minZ || a.z > maxZ) return false;
  } else {
    const invDz = 1 / dz;
    let t1 = (minZ - a.z) * invDz;
    let t2 = (maxZ - a.z) * invDz;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMax >= 0 && tMin <= 1;
}

function isLightOccluded(floor: FloorDef, lightPos: Vec2, targetPos: Vec2): boolean {
  for (const obs of floor.obstacles) {
    if (!obs.blocksVision) continue;
    // Skip housing that directly encloses the light emitter (e.g., lighthouse dome tower)
    if (pointInBox(lightPos, obs)) continue;
    if (segmentIntersectsAABB(lightPos, targetPos, obs)) {
      return true;
    }
  }
  return false;
}

export function getLightLevelAt(
  floorId: FloorId,
  pos: Vec2,
  clockTimeSec: number
): number {
  const floor = getFloor(floorId);
  let light = floor.ambientLight;

  for (const src of floor.lights) {
    const dx = pos.x - src.x;
    const dz = pos.z - src.z;
    const dist = Math.hypot(dx, dz);
    if (dist >= src.radius) continue;

    const falloff = Math.pow(1 - dist / src.radius, 1.35);

    if (src.sweeping) {
      const twoPi = Math.PI * 2;
      const beamAngle =
        ((((src.baseAngleRad ?? 0) + clockTimeSec * (src.sweepSpeed ?? DEFAULT_BEACON_SPEED)) %
          twoPi) +
          twoPi) %
        twoPi;
      const pointAngle = Math.atan2(dz, dx);
      const angleDiff = Math.abs(
        Math.atan2(Math.sin(pointAngle - beamAngle), Math.cos(pointAngle - beamAngle))
      );
      const halfArcRad = ((src.sweepArcDeg ?? 34) * Math.PI) / 360;

      if (angleDiff <= halfArcRad && !isLightOccluded(floor, src, pos)) {
        const angularSoftness = 1 - (angleDiff / halfArcRad) * 0.45;
        light += src.intensity * falloff * angularSoftness;
      }
    } else if (!isLightOccluded(floor, src, pos)) {
      light += src.intensity * falloff * 0.82;
    }
  }

  for (const zone of floor.zones) {
    if (zone.shadowBonus && pointInBox(pos, zone)) {
      light -= zone.shadowBonus;
    }
  }

  return Math.max(0.08, Math.min(1, light));
}

export function isCreakyAt(floorId: FloorId, pos: Vec2): boolean {
  const floor = getFloor(floorId);
  for (const zone of floor.zones) {
    if (zone.creaky && pointInBox(pos, zone)) {
      return true;
    }
  }
  return false;
}

export function getActiveMysteryHint(flags: Record<string, boolean>): MysteryHintTier {
  for (const hint of MYSTERY_HINTS) {
    const reqMet = !hint.requiresFlag || Boolean(flags[hint.requiresFlag]);
    const condMet = !hint.conditionFlag || !flags[hint.conditionFlag];
    if (reqMet && condMet) {
      return hint;
    }
  }
  return MYSTERY_HINTS[MYSTERY_HINTS.length - 1];
}
