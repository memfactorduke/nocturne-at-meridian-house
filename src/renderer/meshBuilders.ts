import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {
  EnemyArchetype,
  EnemyState,
  FloorDef,
  FloorId,
  FloorZoneDef,
  InteractableDef,
  LightSourceDef,
  ObstacleDef,
  PlayerState,
  PortalDef,
  PortalKind,
  Vec2,
} from '../types/game';
import { TEXTURE_TILE_METERS, TextureLibrary, makeLabelTexture, type TextureKey } from './proceduralTextures';

// ---------------------------------------------------------------------------
// Conventions
//   World (x, z) maps 1:1 to Three.js (x, z); floors stack along +Y.
//   facingRad = atan2(dz, dx); a rig's local +Z is its "front".
// ---------------------------------------------------------------------------

export const facingToYaw = (facingRad: number): number => Math.PI / 2 - facingRad;

const MAP_CENTER: Vec2 = { x: 12, z: 9 };

/** Yaw that turns local +Z toward the map center, snapped to the nearest axis. */
function yawTowardCenter(x: number, z: number): number {
  const dx = MAP_CENTER.x - x;
  const dz = MAP_CENTER.z - z;
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? Math.PI / 2 : -Math.PI / 2;
  return dz > 0 ? 0 : Math.PI;
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function mtx(x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

/** Scales BoxGeometry UVs so every face maps texture at `tile` meters per repeat. */
function boxWorldUV(geo: THREE.BufferGeometry, w: number, h: number, d: number, tile: number): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // Face order: +x, -x, +y, -y, +z, -z (4 verts each for 1-segment boxes)
  const dims: Array<[number, number]> = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f];
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * (su / tile), uv.getY(i) * (sv / tile));
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function planeWorldUV(geo: THREE.BufferGeometry, w: number, d: number, tile: number): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / tile), uv.getY(i) * (d / tile));
  uv.needsUpdate = true;
  return geo;
}

// ---------------------------------------------------------------------------
// Material & geometry library (shared, disposed once)
// ---------------------------------------------------------------------------

export class MaterialLibrary {
  readonly textures: TextureLibrary;
  private readonly mats = new Map<string, THREE.Material>();
  private readonly geos = new Map<string, THREE.BufferGeometry>();
  private readonly owned: Array<THREE.Material | THREE.BufferGeometry | THREE.Texture> = [];

  constructor(textures: TextureLibrary) {
    this.textures = textures;
  }

  std(name: string, params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    let m = this.mats.get(name) as THREE.MeshStandardMaterial | undefined;
    if (!m) {
      m = new THREE.MeshStandardMaterial(params);
      this.mats.set(name, m);
    }
    return m;
  }

  basic(name: string, params: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
    let m = this.mats.get(name) as THREE.MeshBasicMaterial | undefined;
    if (!m) {
      m = new THREE.MeshBasicMaterial(params);
      this.mats.set(name, m);
    }
    return m;
  }

  /** Textured standard material, with a derived bump map where meaningful. */
  surface(key: TextureKey, tint: string, params: THREE.MeshStandardMaterialParameters = {}, bumpScale = 1.2): THREE.MeshStandardMaterial {
    const name = `surf:${key}:${tint}:${JSON.stringify(params)}`;
    let m = this.mats.get(name) as THREE.MeshStandardMaterial | undefined;
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: tint, map: this.textures.get(key), ...params });
      if (this.textures.hasBump(key)) {
        m.bumpMap = this.textures.getBump(key);
        m.bumpScale = bumpScale;
      }
      this.mats.set(name, m);
    }
    return m;
  }

  geo<T extends THREE.BufferGeometry>(name: string, factory: () => T): T {
    let g = this.geos.get(name) as T | undefined;
    if (!g) {
      g = factory();
      this.geos.set(name, g);
    }
    return g;
  }

  /** Registers a per-instance resource so it's disposed with the library. */
  own<T extends THREE.Material | THREE.BufferGeometry | THREE.Texture>(r: T): T {
    this.owned.push(r);
    return r;
  }

  dispose(): void {
    for (const m of this.mats.values()) m.dispose();
    for (const g of this.geos.values()) g.dispose();
    for (const r of this.owned) r.dispose();
    this.mats.clear();
    this.geos.clear();
    this.owned.length = 0;
    this.textures.dispose();
  }
}

// Palette -------------------------------------------------------------------

export const PALETTE = {
  brass: '#c9a04a',
  gold: '#e3b860',
  copper: '#b5653a',
  iron: '#2a2d33',
  mahogany: '#5a2618',
  ivory: '#e8e0cc',
  ink: '#090d16',
  amber: '#ffb347',
  cyan: '#48d6e8',
  emerald: '#3ee08f',
  crimson: '#e5484d',
};

function commonMats(lib: MaterialLibrary) {
  return {
    brass: lib.surface('brass', '#e0b860', { metalness: 0.88, roughness: 0.32 }),
    gold: lib.std('gold', { color: PALETTE.gold, metalness: 0.95, roughness: 0.25, emissive: '#4a3208', emissiveIntensity: 0.6 }),
    copper: lib.surface('brass', '#d07a4a', { metalness: 0.85, roughness: 0.38 }),
    iron: lib.surface('iron', '#ffffff', { metalness: 0.6, roughness: 0.62 }),
    ironDark: lib.std('ironDark', { color: '#1a1c21', metalness: 0.7, roughness: 0.5 }),
    wood: lib.surface('wood_dark', '#ffffff', { roughness: 0.62 }),
    woodLight: lib.surface('wood_dark', '#d8a878', { roughness: 0.7 }),
    stone: lib.surface('masonry', '#bdb6aa', { roughness: 0.85 }),
    stoneLight: lib.surface('dome_stone', '#ffffff', { roughness: 0.6 }),
    marble: lib.surface('foyer_marble', '#ffffff', { roughness: 0.2 }),
    hedge: lib.surface('hedge', '#ffffff', { roughness: 0.92 }, 2.0),
    hedgeDark: lib.surface('hedge', '#5c7a5c', { roughness: 0.95 }, 2.0),
    glass: lib.std('glass', {
      color: '#a8d8ff',
      metalness: 0.1,
      roughness: 0.05,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    }),
    paper: lib.std('paper', { color: '#efe4c6', roughness: 0.9, emissive: '#3a3020', emissiveIntensity: 0.25 }),
    pagesGlow: lib.std('pagesGlow', { color: '#fff2cf', roughness: 0.9, emissive: '#ffd890', emissiveIntensity: 0.8 }),
    dark: lib.std('darkMatte', { color: '#0c0d10', roughness: 0.95 }),
    velvet: lib.std('velvet', { color: '#4a0c18', roughness: 1 }),
    water: lib.std('waterSurface', {
      color: '#0d2a36',
      map: lib.textures.get('water'),
      emissive: '#2a7fa0',
      emissiveMap: lib.textures.get('water'),
      emissiveIntensity: 0.55,
      metalness: 0.4,
      roughness: 0.1,
    }),
    furnace: lib.std('furnaceGlow', { color: '#ff7a1a', emissive: '#ff5a10', emissiveIntensity: 2.4, roughness: 0.6 }),
    coil: lib.std('telegraphCoil', { color: '#48d6e8', emissive: '#2ab8d0', emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.4 }),
    tubeGlow: lib.std('tubeGlow', { color: '#ffb070', emissive: '#ff9040', emissiveIntensity: 1.8, transparent: true, opacity: 0.85 }),
    lampGlow: lib.std('lampGlowWarm', { color: '#ffe0a0', emissive: '#ffc070', emissiveIntensity: 2.6 }),
    moonGlow: lib.std('moonGlow', { color: '#d8ecff', emissive: '#a8d4ff', emissiveIntensity: 2.2 }),
    skin: lib.std('skin', { color: '#c49a78', roughness: 0.75 }),
  };
}

type CommonMats = ReturnType<typeof commonMats>;

// ---------------------------------------------------------------------------
// Static batching: merges many small static parts into one draw call per material
// ---------------------------------------------------------------------------

class StaticBatcher {
  private readonly buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();

  add(source: THREE.BufferGeometry, mat: THREE.Material, matrix: THREE.Matrix4, cast = true, receive = true): void {
    const g = source.clone();
    g.applyMatrix4(matrix);
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    for (const name of Object.keys(flat.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') flat.deleteAttribute(name);
    }
    flat.clearGroups();
    const key = `${mat.uuid}|${cast}|${receive}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { mat, geos: [], cast, receive };
      this.buckets.set(key, b);
    }
    b.geos.push(flat);
  }

  /** Box of size w×h×d whose base sits at y (center x,z). */
  box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, worldTile = 0): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (worldTile > 0) boxWorldUV(geo, w, h, d, worldTile);
    this.add(geo, mat, mtx(x, y + h / 2, z, ry));
    geo.dispose();
  }

  flush(target: THREE.Object3D, lib: MaterialLibrary): void {
    for (const b of this.buckets.values()) {
      if (b.geos.length === 0) continue;
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (b.geos.length > 1) for (const g of b.geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      lib.own(merged);
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      target.add(mesh);
    }
    this.buckets.clear();
  }
}

// ---------------------------------------------------------------------------
// Procedural geometry helpers
// ---------------------------------------------------------------------------

function gearGeometry(radius: number, teeth: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const toothDepth = THREE.MathUtils.clamp(radius * 0.13, 0.06, 0.24);
  const rRoot = radius - toothDepth;
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const pts: Array<[number, number]> = [
      [rRoot, a],
      [radius, a + step * 0.16],
      [radius, a + step * 0.44],
      [rRoot, a + step * 0.6],
    ];
    pts.forEach(([r, ang], k) => {
      const x = Math.cos(ang) * r;
      const y = Math.sin(ang) * r;
      if (i === 0 && k === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
  }
  shape.closePath();
  const hub = new THREE.Path();
  hub.absarc(0, 0, radius * 0.12, 0, Math.PI * 2, true);
  shape.holes.push(hub);
  const windows = radius > 0.5 ? 6 : 4;
  for (let i = 0; i < windows; i++) {
    const a = (i / windows) * Math.PI * 2;
    const h = new THREE.Path();
    h.absarc(Math.cos(a) * radius * 0.52, Math.sin(a) * radius * 0.52, radius * 0.17, 0, Math.PI * 2, true);
    shape.holes.push(h);
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: Math.min(0.03, depth * 0.2),
    bevelSize: Math.min(0.03, depth * 0.2),
    bevelSegments: 1,
    curveSegments: 10,
  });
  geo.translate(0, 0, -depth / 2);
  return geo;
}

function chevronGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0.26);
  s.lineTo(0.3, -0.12);
  s.lineTo(0.14, -0.12);
  s.lineTo(0, 0.06);
  s.lineTo(-0.14, -0.12);
  s.lineTo(-0.3, -0.12);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 1 });
  g.translate(0, 0, -0.035);
  return g;
}

function boatHullGeometry(length: number, beam: number, depth: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const L = length / 2;
  const B = beam / 2;
  s.moveTo(-L, -B * 0.75);
  s.quadraticCurveTo(-L * 0.1, -B * 1.08, L * 0.55, -B * 0.62);
  s.quadraticCurveTo(L * 0.92, -B * 0.25, L, 0);
  s.quadraticCurveTo(L * 0.92, B * 0.25, L * 0.55, B * 0.62);
  s.quadraticCurveTo(-L * 0.1, B * 1.08, -L, B * 0.75);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.05, bevelSegments: 2, curveSegments: 12 });
  g.rotateX(Math.PI / 2); // extrude axis → -Y; shape Y → +Z
  g.translate(0, depth, 0);
  return g;
}

export function dashedRingGeometry(rIn: number, rOut: number, dashes: number, fill = 0.58): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const step = (Math.PI * 2) / dashes;
  for (let i = 0; i < dashes; i++) {
    const g = new THREE.RingGeometry(rIn, rOut, 6, 1, i * step, step * fill);
    parts.push(g.toNonIndexed());
    g.dispose();
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.rotateX(-Math.PI / 2);
  return merged;
}

function flatRing(rIn: number, rOut: number, seg = 64): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(rIn, rOut, seg);
  g.rotateX(-Math.PI / 2);
  return g;
}

function flatPlane(w: number, d: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Vertical beam shader material with a soft upward fade (additive). */
export function makeBeamMaterial(color: string, opacity = 0.5): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity }, uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uTime; varying vec2 vUv;
      void main(){
        float fade = pow(1.0 - vUv.y, 1.6);
        float bands = 0.75 + 0.25 * sin(vUv.y * 18.0 - uTime * 3.0);
        gl_FragColor = vec4(uColor, uOpacity * fade * bands);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// ---------------------------------------------------------------------------
// Floor visual types
// ---------------------------------------------------------------------------

export interface WallPiece {
  pivot: THREE.Object3D;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  outer: boolean;
  cut: number;
}

export interface FloorLightSlot {
  def: LightSourceDef;
  local: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
  flickerSpeed: number;
  flickerAmount: number;
  phase: number;
}

export interface PortalVisual {
  def: PortalDef;
  pos: Vec2;
  targetFloor: FloorId;
  group: THREE.Group;
  beam: THREE.Mesh;
  beamMat: THREE.ShaderMaterial;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  chevron: THREE.Object3D;
  chevronMat: THREE.MeshStandardMaterial;
  padlock: THREE.Group;
  label: THREE.Sprite;
  labelMat: THREE.SpriteMaterial;
  lockedLabelTex?: THREE.CanvasTexture;
  unlockedLabelTex: THREE.CanvasTexture;
  baseColor: THREE.Color;
  phase: number;
}

export interface InteractableVisual {
  def: InteractableDef;
  group: THREE.Group;
  glint: THREE.Mesh;
  glintY: number;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  pickup?: THREE.Object3D;
  spinner?: THREE.Object3D;
  valveWheel?: THREE.Object3D;
  safeDoor?: THREE.Object3D;
  lever?: THREE.Object3D;
  sparks?: THREE.Sprite[];
  statusMat?: THREE.MeshStandardMaterial;
  slotGear?: THREE.Object3D;
  dial?: THREE.Object3D;
  phase: number;
}

interface Spinner {
  obj: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  speed: number;
}

interface Bobber {
  obj: THREE.Object3D;
  baseY: number;
  amp: number;
  speed: number;
  phase: number;
  roll?: number;
}

export interface FloorVisual {
  id: FloorId;
  def: FloorDef;
  group: THREE.Group;
  baseY: number;
  walls: WallPiece[];
  spinners: Spinner[];
  pendulums: Array<{ pivot: THREE.Object3D; period: number; amp: number; phase: number }>;
  telescopes: Array<{ pivot: THREE.Object3D; lens: THREE.MeshStandardMaterial; phase: number }>;
  telegraphMats: Array<{ coil: THREE.MeshStandardMaterial; tube: THREE.MeshStandardMaterial }>;
  bobbers: Bobber[];
  lights: FloorLightSlot[];
  portals: PortalVisual[];
  interactables: InteractableVisual[];
  maxObstacleHeight: number;
  beacon: { local: THREE.Vector3; length: number; color: string; halfAngle: number } | null;
}

export interface FloorBuildContext {
  lib: MaterialLibrary;
  portals: PortalDef[];
  floorHeight: number;
  floorCodes: Record<number, string>;
  worldWidth: number;
  worldDepth: number;
}

// ---------------------------------------------------------------------------
// Floor construction
// ---------------------------------------------------------------------------

const ZONE_PARAMS: Record<FloorZoneDef['kind'], { params: THREE.MeshStandardMaterialParameters; tint: string; bump: number }> = {
  cobble_exterior: { params: { roughness: 0.32, metalness: 0.15 }, tint: '#ffffff', bump: 2.2 },
  water: { params: {}, tint: '#ffffff', bump: 0 },
  cistern_stone: { params: { roughness: 0.55, metalness: 0.1 }, tint: '#ffffff', bump: 2.0 },
  foyer_marble: { params: { roughness: 0.16, metalness: 0.05 }, tint: '#ffffff', bump: 0 },
  wood_parquet: { params: { roughness: 0.42 }, tint: '#ffffff', bump: 1.0 },
  creaky_boards: { params: { roughness: 0.86 }, tint: '#ffffff', bump: 3.0 },
  brass_catwalk: { params: { roughness: 0.38, metalness: 0.75 }, tint: '#ffffff', bump: 2.2 },
  dome_stone: { params: { roughness: 0.62 }, tint: '#ffffff', bump: 1.0 },
  shadow_alcove: { params: {}, tint: '#ffffff', bump: 0 },
  carpet_runner: { params: { roughness: 0.96 }, tint: '#ffffff', bump: 1.2 },
};

function zoneMaterial(lib: MaterialLibrary, cm: CommonMats, kind: FloorZoneDef['kind']): THREE.Material {
  if (kind === 'water') return cm.water;
  if (kind === 'shadow_alcove') {
    return lib.basic('zone:shadow_alcove', {
      map: lib.textures.get('shadow_alcove'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  }
  const p = ZONE_PARAMS[kind];
  return lib.surface(kind, p.tint, p.params, p.bump);
}

function slabTextureFor(floor: FloorDef): TextureKey {
  switch (floor.skyMood) {
    case 'cavern':
      return 'cistern_stone';
    case 'courtyard_night':
      return 'cobble_exterior';
    case 'gallery_warm':
      return 'wood_parquet';
    case 'belfry_brass':
      return 'slab';
    case 'dome_starlight':
      return 'dome_stone';
    default:
      return 'slab';
  }
}

export function buildFloor(floor: FloorDef, ctx: FloorBuildContext): FloorVisual {
  const { lib } = ctx;
  const cm = commonMats(lib);
  const group = new THREE.Group();
  group.name = `floor-${floor.id}`;
  const baseY = floor.id * ctx.floorHeight;
  group.position.y = baseY;
  const batch = new StaticBatcher();

  const fv: FloorVisual = {
    id: floor.id,
    def: floor,
    group,
    baseY,
    walls: [],
    spinners: [],
    pendulums: [],
    telescopes: [],
    telegraphMats: [],
    bobbers: [],
    lights: [],
    portals: [],
    interactables: [],
    maxObstacleHeight: 1,
    beacon: null,
  };

  // --- Slab with diorama cut edge and brass trim -------------------------------
  const W = ctx.worldWidth;
  const D = ctx.worldDepth;
  const slabKey = slabTextureFor(floor);
  const slabTop = lib.surface(slabKey, floor.floorColor, { roughness: 0.7 }, 1.2);
  const slabTopGeo = planeWorldUV(flatPlane(W, D), W, D, TEXTURE_TILE_METERS[slabKey]);
  batch.add(slabTopGeo, slabTop, mtx(W / 2, 0, D / 2), false, true);
  slabTopGeo.dispose();
  const slabSide = lib.std('slabSide', { color: '#151820', roughness: 0.9 });
  batch.box(slabSide, W, 0.7, D, W / 2, -0.72, D / 2);
  const trim = lib.std('slabTrim', { color: PALETTE.brass, metalness: 0.9, roughness: 0.3, emissive: '#5a3c10', emissiveIntensity: 0.5 });
  batch.box(trim, W + 0.08, 0.06, 0.08, W / 2, -0.06, -0.02);
  batch.box(trim, W + 0.08, 0.06, 0.08, W / 2, -0.06, D + 0.02);
  batch.box(trim, 0.08, 0.06, D + 0.08, -0.02, -0.06, D / 2);
  batch.box(trim, 0.08, 0.06, D + 0.08, W + 0.02, -0.06, D / 2);

  // --- Zones -----------------------------------------------------------------
  const creakyEdge = lib.basic('creakyEdge', { color: '#e09a3a', transparent: true, opacity: 0.6, depthWrite: false });
  const carpetTrim = lib.std('carpetTrim', { color: PALETTE.gold, metalness: 0.9, roughness: 0.3, emissive: '#3a2808', emissiveIntensity: 0.4 });
  floor.zones.forEach((zone, i) => {
    const kind = zone.kind;
    const y = kind === 'shadow_alcove' ? 0.035 : 0.006 + Math.min(i, 12) * 0.0016;
    const tile = TEXTURE_TILE_METERS[kind];
    const geo = planeWorldUV(flatPlane(zone.w, zone.d), zone.w, zone.d, tile);
    const cx = zone.x + zone.w / 2;
    const cz = zone.z + zone.d / 2;
    if (kind === 'water') {
      // Slightly sunken, glassy water with a dark lip
      const mesh = new THREE.Mesh(lib.own(geo), cm.water);
      mesh.position.set(cx, y + 0.002, cz);
      mesh.receiveShadow = true;
      group.add(mesh);
      fv.bobbers.push({ obj: mesh, baseY: y + 0.002, amp: 0.008, speed: 1.3, phase: i });
    } else if (kind === 'shadow_alcove') {
      const mesh = new THREE.Mesh(lib.own(geo), zoneMaterial(lib, cm, kind));
      mesh.position.set(cx, y, cz);
      mesh.renderOrder = 2;
      group.add(mesh);
    } else {
      batch.add(geo, zoneMaterial(lib, cm, kind), mtx(cx, y, cz), false, true);
      geo.dispose();
    }
    if (zone.creaky || kind === 'creaky_boards') {
      // Dashed amber chalk border so creaky boards read at a glance
      const dash = 0.32;
      const gap = 0.2;
      const addEdge = (len: number, horizontal: boolean, fixed: number) => {
        for (let t = 0.1; t + dash <= len; t += dash + gap) {
          const g = flatPlane(horizontal ? dash : 0.07, horizontal ? 0.07 : dash);
          const px = horizontal ? zone.x + t + dash / 2 : fixed;
          const pz = horizontal ? fixed : zone.z + t + dash / 2;
          batch.add(g, creakyEdge, mtx(px, 0.04, pz), false, false);
          g.dispose();
        }
      };
      addEdge(zone.w, true, zone.z + 0.08);
      addEdge(zone.w, true, zone.z + zone.d - 0.08);
      addEdge(zone.d, false, zone.x + 0.08);
      addEdge(zone.d, false, zone.x + zone.w - 0.08);
    }
    if (kind === 'carpet_runner') {
      batch.box(carpetTrim, zone.w, 0.02, 0.06, cx, 0.02, zone.z + 0.03);
      batch.box(carpetTrim, zone.w, 0.02, 0.06, cx, 0.02, zone.z + zone.d - 0.03);
      batch.box(carpetTrim, 0.06, 0.02, zone.d, zone.x + 0.03, 0.02, cz);
      batch.box(carpetTrim, 0.06, 0.02, zone.d, zone.x + zone.w - 0.03, 0.02, cz);
    }
  });

  // --- Obstacles -------------------------------------------------------------
  for (const ob of floor.obstacles) {
    fv.maxObstacleHeight = Math.max(fv.maxObstacleHeight, ob.height);
    buildObstacle(ob, floor, fv, batch, ctx, cm);
  }

  // --- Lights: fixtures, floor glow decals, light slots -----------------------
  for (const light of floor.lights) buildLightFixture(light, floor, fv, batch, ctx, cm);

  // --- Portals ---------------------------------------------------------------
  for (const p of ctx.portals) {
    const onFrom = p.fromFloor === floor.id;
    const pos = onFrom ? p.fromPos : p.toPos;
    const target = onFrom ? p.toFloor : p.fromFloor;
    fv.portals.push(buildPortal(p, pos, target, floor, fv, batch, ctx, cm));
  }

  // --- Interactables ---------------------------------------------------------
  for (const it of floor.interactables) fv.interactables.push(buildInteractable(it, fv, ctx, cm));

  batch.flush(group, lib);
  return fv;
}

// ---------------------------------------------------------------------------
// Obstacles
// ---------------------------------------------------------------------------

function buildObstacle(ob: ObstacleDef, floor: FloorDef, fv: FloorVisual, batch: StaticBatcher, ctx: FloorBuildContext, cm: CommonMats): void {
  const { lib } = ctx;
  const cx = ob.x + ob.w / 2;
  const cz = ob.z + ob.d / 2;
  const w = Math.max(ob.w, 0.05);
  const d = Math.max(ob.d, 0.05);
  const h = Math.max(ob.height, 0.2);
  const alongX = w >= d;
  const long = Math.max(w, d);
  const short = Math.min(w, d);

  switch (ob.propType) {
    case 'wall':
    case 'outer_wall':
    case 'arch_wall': {
      const pivot = new THREE.Group();
      pivot.position.set(cx, 0, cz);
      const wb = new StaticBatcher();
      const wallMat = lib.surface('masonry', floor.wallColor, { roughness: 0.88 }, 1.4);
      wb.box(wallMat, w, h, d, 0, 0, 0, 0, TEXTURE_TILE_METERS.masonry);
      const base = lib.std(`baseboard:${floor.id}`, { color: '#141210', roughness: 0.6 });
      wb.box(base, w + 0.05, 0.2, d + 0.05, 0, 0, 0);
      // Art Deco stepped gold cornice
      const cap = lib.std(`wallCap:${floor.id}`, { color: new THREE.Color(floor.wallColor).multiplyScalar(0.55).getStyle(), roughness: 0.7, metalness: 0.1 });
      wb.box(cm.gold, w + 0.14, 0.07, d + 0.14, 0, h - 0.05, 0);
      wb.box(cap, w + 0.04, 0.05, d + 0.04, 0, h + 0.01, 0);
      wb.box(cm.brass, w + 0.07, 0.04, d + 0.07, 0, h - 0.24, 0);
      // Pilasters with gilt capitals along long faces
      if (long > 2.4 && ob.propType !== 'outer_wall') {
        const n = Math.max(1, Math.floor(long / 3));
        for (let k = 1; k <= n; k++) {
          const t = -long / 2 + (k * long) / (n + 1);
          const px = alongX ? t : 0;
          const pz = alongX ? 0 : t;
          const pw = alongX ? 0.32 : short + 0.12;
          const pd = alongX ? short + 0.12 : 0.32;
          wb.box(wallMat, pw, h - 0.25, pd, px, 0, pz);
          wb.box(cm.gold, pw + 0.06, 0.08, pd + 0.06, px, h - 0.34, pz);
        }
      }
      if (ob.propType === 'arch_wall') {
        // Gilded arch relief on both faces
        const archR = Math.min(long * 0.32, h * 0.42);
        const torus = new THREE.TorusGeometry(archR, 0.06, 6, 24, Math.PI);
        const off = short / 2 + 0.03;
        for (const side of [-1, 1]) {
          const ry = alongX ? 0 : Math.PI / 2;
          const ox = alongX ? 0 : side * off;
          const oz = alongX ? side * off : 0;
          wb.add(torus, cm.gold, mtx(ox, h * 0.45, oz, ry));
          const inset = new THREE.PlaneGeometry(archR * 1.8, h * 0.45);
          wb.add(inset, cm.dark, mtx(ox * 1.01, h * 0.225, oz * 1.01, ry + (side < 0 ? Math.PI : 0)), false, false);
          inset.dispose();
        }
        torus.dispose();
      }
      wb.flush(pivot, lib);
      fv.group.add(pivot);
      fv.walls.push({ pivot, minX: ob.x, maxX: ob.x + ob.w, minZ: ob.z, maxZ: ob.z + ob.d, height: h, outer: ob.propType === 'outer_wall', cut: 0 });
      break;
    }
    case 'hedge': {
      batch.box(cm.hedgeDark, w * 0.96, h * 0.4, d * 0.96, cx, 0, cz, 0, 1.4);
      batch.box(cm.hedge, w * 0.9, h * 0.82, d * 0.9, cx, 0.02, cz, 0, 1.4);
      const blob = lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9));
      const n = Math.max(1, Math.round(long / 0.62));
      const rnd = seeded(ob.id);
      for (let k = 0; k < n; k++) {
        const t = -long / 2 + (k + 0.5) * (long / n);
        const bx = cx + (alongX ? t : (rnd() - 0.5) * short * 0.2);
        const bz = cz + (alongX ? (rnd() - 0.5) * short * 0.2 : t);
        const r = short * (0.42 + rnd() * 0.12);
        batch.add(blob, cm.hedge, mtx(bx, h * 0.8, bz, rnd() * 3, r, h * 0.26, r));
        // side lobes for sculpted topiary depth
        const sx = alongX ? 0 : short * 0.42;
        const sz = alongX ? short * 0.42 : 0;
        batch.add(blob, cm.hedge, mtx(bx + sx, h * 0.45, bz + sz, 0, r * 0.55, h * 0.3, r * 0.55));
        batch.add(blob, cm.hedge, mtx(bx - sx, h * 0.45, bz - sz, 0, r * 0.55, h * 0.3, r * 0.55));
      }
      break;
    }
    case 'fountain': {
      const R = short / 2;
      const oct = lib.geo('cyl8', () => new THREE.CylinderGeometry(1, 1, 1, 8));
      const round = lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24));
      batch.add(oct, cm.stoneLight, mtx(cx, 0.28, cz, Math.PI / 8, R, 0.56, R));
      batch.add(lib.geo('rim8', () => new THREE.TorusGeometry(1, 0.06, 6, 8).rotateX(Math.PI / 2)), cm.gold, mtx(cx, 0.58, cz, Math.PI / 8, R * 0.96, 1, R * 0.96));
      const pool = new THREE.Mesh(lib.geo('disc32', () => new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2)), cm.water);
      pool.position.set(cx, 0.575, cz);
      pool.scale.setScalar(R * 0.86);
      fv.group.add(pool);
      batch.add(round, cm.stoneLight, mtx(cx, 0.9, cz, 0, 0.2, 1.0, 0.2));
      const bowl = lib.geo('bowl', () => new THREE.CylinderGeometry(1, 0.35, 0.3, 20));
      batch.add(bowl, cm.stoneLight, mtx(cx, 1.45, cz, 0, R * 0.42, 1, R * 0.42));
      const upper = new THREE.Mesh(lib.geo('disc32', () => new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2)), cm.water);
      upper.position.set(cx, 1.61, cz);
      upper.scale.setScalar(R * 0.38);
      fv.group.add(upper);
      batch.add(lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9)), cm.gold, mtx(cx, 1.85, cz, 0, 0.12, 0.18, 0.12));
      // Moonlit glow above the pool
      const glow = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), glowDecalMat(lib, '#7fd4ff', 0.35));
      glow.position.set(cx, 0.6, cz);
      glow.scale.setScalar(R * 2.2);
      glow.renderOrder = 3;
      fv.group.add(glow);
      // Falling water streams
      const streamMat = lib.std('stream', { color: '#bfe8ff', emissive: '#6fc8f0', emissiveIntensity: 0.8, transparent: true, opacity: 0.35, depthWrite: false });
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        const s = new THREE.Mesh(lib.geo('stream', () => new THREE.CylinderGeometry(0.025, 0.04, 1, 6, 1, true)), streamMat);
        s.position.set(cx + Math.cos(a) * R * 0.4, 1.0, cz + Math.sin(a) * R * 0.4);
        s.scale.y = 1.0;
        fv.group.add(s);
      }
      break;
    }
    case 'crate': {
      const cw = w * 0.96;
      const cd = d * 0.96;
      batch.box(cm.woodLight, cw, h, cd, cx, 0, cz, 0, 1.0);
      const fr = 0.07;
      const frame = cm.wood;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) batch.box(frame, fr, h, fr, cx + sx * (cw / 2 - fr / 2 + 0.01), 0, cz + sz * (cd / 2 - fr / 2 + 0.01));
      batch.box(frame, cw + 0.02, fr, cd + 0.02, cx, 0, cz);
      batch.box(frame, cw + 0.02, fr, cd + 0.02, cx, h - fr, cz);
      // diagonal braces
      const diag = Math.hypot(cw, h);
      const angX = Math.atan2(h, cw);
      batch.add(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), frame, mtx(cx, h / 2, cz + cd / 2 + 0.01, 0, diag * 0.92, 0.07, 0.03, 0, angX));
      batch.add(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), frame, mtx(cx, h / 2, cz - cd / 2 - 0.01, 0, diag * 0.92, 0.07, 0.03, 0, -angX));
      if (h > 1.2 && long > 1.4) {
        // stacked smaller crate on top for silhouette
        batch.box(cm.woodLight, short * 0.6, 0.5, short * 0.6, cx + (alongX ? long * 0.18 : 0), h, cz + (alongX ? 0 : long * 0.18), 0.3, 1.0);
      }
      break;
    }
    case 'boiler': {
      const R = short * 0.42;
      const cyl = lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24));
      const bh = h * 0.8;
      batch.add(cyl, cm.iron, mtx(cx, bh / 2, cz, 0, R, bh, R));
      batch.add(lib.geo('hemi', () => new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2)), cm.iron, mtx(cx, bh, cz, 0, R, R * 0.55, R));
      const band = lib.geo('torusBand', () => new THREE.TorusGeometry(1, 0.03, 6, 32).rotateX(Math.PI / 2));
      for (const t of [0.15, 0.5, 0.85]) batch.add(band, cm.brass, mtx(cx, bh * t, cz, 0, R * 1.01, 1, R * 1.01));
      // Rivets
      const rivet = lib.geo('sphere6', () => new THREE.SphereGeometry(1, 6, 4));
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        for (const t of [0.32, 0.68]) batch.add(rivet, cm.brass, mtx(cx + Math.cos(a) * R * 1.01, bh * t, cz + Math.sin(a) * R * 1.01, 0, 0.035, 0.035, 0.035));
      }
      // Firebox facing the room
      const yaw = yawTowardCenter(cx, cz);
      const fx = cx + Math.sin(yaw) * R * 0.95;
      const fz = cz + Math.cos(yaw) * R * 0.95;
      batch.box(cm.ironDark, R * 1.1, 0.7, 0.3, fx, 0.15, fz, yaw);
      const grate = new THREE.Mesh(lib.geo('plane1', () => new THREE.PlaneGeometry(1, 1)), cm.furnace);
      grate.position.set(fx + Math.sin(yaw) * 0.16, 0.5, fz + Math.cos(yaw) * 0.16);
      grate.rotation.y = yaw;
      grate.scale.set(R * 0.8, 0.4, 1);
      fv.group.add(grate);
      for (let k = 0; k < 4; k++) {
        const bx = (k - 1.5) * R * 0.2;
        batch.add(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), cm.ironDark, mtx(fx + Math.cos(yaw) * bx + Math.sin(yaw) * 0.17, 0.5, fz - Math.sin(yaw) * bx + Math.cos(yaw) * 0.17, yaw, 0.04, 0.42, 0.03));
      }
      const fg = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), glowDecalMat(lib, '#ff7a20', 0.55));
      fg.position.set(fx + Math.sin(yaw) * 0.9, 0.03, fz + Math.cos(yaw) * 0.9);
      fg.scale.setScalar(2.6);
      fg.renderOrder = 3;
      fv.group.add(fg);
      // Copper pipes rising
      const pipe = lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10));
      for (let k = 0; k < 3; k++) {
        const a = yaw + Math.PI + (k - 1) * 0.6;
        const px = cx + Math.sin(a) * R * 0.7;
        const pz = cz + Math.cos(a) * R * 0.7;
        const ph = h + 0.6 + k * 0.3;
        batch.add(pipe, cm.copper, mtx(px, ph / 2 + bh * 0.4, pz, 0, 0.07, ph - bh * 0.4, 0.07));
        batch.add(band, cm.brass, mtx(px, bh * 0.9 + k * 0.2, pz, 0, 0.1, 1, 0.1));
      }
      // Pressure gauge
      batch.add(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), cm.paper, mtx(cx + Math.sin(yaw) * R * 1.02, bh * 0.7, cz + Math.cos(yaw) * R * 1.02, yaw, 0.12, 0.04, 0.12, Math.PI / 2));
      break;
    }
    case 'pillar': {
      const s = short;
      batch.box(cm.stone, s * 1.15, 0.25, s * 1.15, cx, 0, cz);
      batch.box(floor.id === 1 ? cm.marble : cm.stone, s * 0.9, h - 0.5, s * 0.9, cx, 0.25, cz, 0, 2);
      batch.box(cm.gold, s * 1.0, 0.07, s * 1.0, cx, h - 0.32, cz);
      batch.box(cm.stone, s * 1.15, 0.25, s * 1.15, cx, h - 0.25, cz);
      // Fluting strips
      for (const sx of [-1, 1]) {
        for (const off of [-0.18, 0.18]) {
          batch.box(cm.gold, 0.02, h - 1.0, 0.025, cx + sx * s * 0.455, 0.5, cz + off * s);
          batch.box(cm.gold, 0.025, h - 1.0, 0.02, cx + off * s, 0.5, cz + sx * s * 0.455);
        }
      }
      break;
    }
    case 'column': {
      const R = short / 2;
      const fluted = lib.geo('cyl16', () => new THREE.CylinderGeometry(1, 1, 1, 16));
      batch.add(fluted, cm.stoneLight, mtx(cx, h / 2, cz, 0, R * 0.82, h - 0.4, R * 0.82));
      const torus = lib.geo('torusCol', () => new THREE.TorusGeometry(1, 0.12, 8, 24).rotateX(Math.PI / 2));
      batch.add(torus, cm.stoneLight, mtx(cx, 0.18, cz, 0, R * 0.9, 1.3, R * 0.9));
      batch.add(torus, cm.gold, mtx(cx, h - 0.28, cz, 0, R * 0.88, 0.6, R * 0.88));
      batch.box(cm.stoneLight, R * 2.1, 0.16, R * 2.1, cx, 0, cz);
      batch.box(cm.stoneLight, R * 2.0, 0.2, R * 2.0, cx, h - 0.2, cz);
      break;
    }
    case 'bookshelf': {
      const yaw = alongX ? 0 : Math.PI / 2;
      const L = long;
      const T = short;
      const local = (lx: number, lz: number): [number, number] =>
        alongX ? [cx + lx, cz + lz] : [cx + lz, cz + lx];
      const sideW = 0.08;
      const [l1x, l1z] = local(-L / 2 + sideW / 2, 0);
      const [l2x, l2z] = local(L / 2 - sideW / 2, 0);
      batch.box(cm.wood, sideW, h, T, l1x, 0, l1z, yaw);
      batch.box(cm.wood, sideW, h, T, l2x, 0, l2z, yaw);
      batch.box(cm.wood, L, 0.1, T + 0.04, cx, h - 0.1, cz, yaw);
      batch.box(cm.wood, L, 0.12, T, cx, 0, cz, yaw);
      batch.box(cm.wood, L - 0.1, h - 0.2, T * 0.3, cx, 0.1, cz, yaw);
      batch.box(cm.gold, L + 0.04, 0.03, T + 0.06, cx, h - 0.02, cz, yaw);
      batch.box(cm.wood, L - 0.06, 0.04, T - 0.04, cx, h, cz, yaw);
      const booksMat = lib.surface('books', '#ffffff', { roughness: 0.8 });
      const front = new THREE.PlaneGeometry(L - 0.16, h - 0.24);
      planeWorldUV(front, L - 0.16, h - 0.24, 1.6);
      for (const side of [-1, 1]) {
        const [fx, fz] = local(0, side * (T / 2 + 0.005));
        batch.add(front, booksMat, mtx(fx, 0.12 + (h - 0.24) / 2, fz, yaw + (side > 0 ? 0 : Math.PI)), false, true);
      }
      front.dispose();
      break;
    }
    case 'display_case': {
      const s = short;
      batch.box(cm.wood, s * 0.9, h * 0.45, s * 0.9, cx, 0, cz);
      batch.box(cm.gold, s * 0.96, 0.05, s * 0.96, cx, h * 0.45, cz);
      const gh = h * 0.5;
      const glassGeo = lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1));
      const glass = new THREE.Mesh(glassGeo, cm.glass);
      glass.position.set(cx, h * 0.45 + gh / 2 + 0.03, cz);
      glass.scale.set(s * 0.82, gh, s * 0.82);
      glass.renderOrder = 4;
      fv.group.add(glass);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) batch.box(cm.brass, 0.03, gh, 0.03, cx + sx * s * 0.41, h * 0.45 + 0.03, cz + sz * s * 0.41);
      batch.box(cm.brass, s * 0.86, 0.03, s * 0.86, cx, h * 0.95, cz);
      const artifact = new THREE.Mesh(lib.geo('artifact', () => new THREE.TorusKnotGeometry(0.1, 0.035, 48, 6)), cm.gold);
      artifact.position.set(cx, h * 0.45 + gh * 0.5, cz);
      artifact.castShadow = true;
      fv.group.add(artifact);
      fv.spinners.push({ obj: artifact, axis: 'y', speed: 0.6 });
      break;
    }
    case 'desk': {
      const yaw = alongX ? 0 : Math.PI / 2;
      const L = long;
      const T = short;
      batch.box(cm.wood, L, 0.06, T, cx, h - 0.06, cz, yaw);
      batch.box(cm.gold, L + 0.02, 0.02, T + 0.02, cx, h - 0.08, cz, yaw);
      const off = L / 2 - 0.25;
      for (const side of [-1, 1]) {
        const px = alongX ? cx + side * off : cx;
        const pz = alongX ? cz : cz + side * off;
        batch.box(cm.wood, 0.42, h - 0.06, T * 0.9, px, 0, pz, yaw);
      }
      // Papers & banker's lamp
      batch.box(cm.paper, 0.32, 0.01, 0.24, cx - (alongX ? L * 0.2 : 0), h, cz - (alongX ? 0 : L * 0.2), 0.2 + yaw);
      const lampX = cx + (alongX ? L * 0.3 : 0);
      const lampZ = cz + (alongX ? 0 : L * 0.3);
      batch.add(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.brass, mtx(lampX, h + 0.15, lampZ, 0, 0.015, 0.3, 0.015));
      const shade = new THREE.Mesh(
        lib.geo('lampShade', () => new THREE.CylinderGeometry(0.05, 0.1, 0.1, 12, 1, true)),
        lib.std('bankerGreen', { color: '#1e6a3a', emissive: '#2aa060', emissiveIntensity: 0.9, side: THREE.DoubleSide }),
      );
      shade.position.set(lampX, h + 0.32, lampZ);
      fv.group.add(shade);
      break;
    }
    case 'clock_gear': {
      const yaw = alongX ? 0 : Math.PI / 2;
      const R = Math.max(0.4, Math.min(h * 0.48, long * 0.48));
      const thick = Math.min(0.22, short * 0.6);
      const big = new THREE.Mesh(lib.geo(`gear:${R.toFixed(2)}:${thick.toFixed(2)}`, () => gearGeometry(R, Math.max(12, Math.round(R * 18)), thick)), cm.brass);
      const pivot = new THREE.Group();
      pivot.position.set(cx, R + 0.05, cz);
      pivot.rotation.y = yaw;
      big.castShadow = true;
      pivot.add(big);
      fv.group.add(pivot);
      fv.spinners.push({ obj: big, axis: 'z', speed: 0.28 });
      // Meshing pinion gear
      const r2 = R * 0.45;
      const small = new THREE.Mesh(lib.geo(`gear:${r2.toFixed(2)}:${thick.toFixed(2)}`, () => gearGeometry(r2, Math.max(8, Math.round(r2 * 18)), thick)), cm.copper);
      small.position.set(R + r2 - R * 0.1, -R + r2 + 0.02, thick * 1.05);
      small.castShadow = true;
      pivot.add(small);
      fv.spinners.push({ obj: small, axis: 'z', speed: -0.28 * (R / r2) });
      // Axle & iron mounts
      const axle = new THREE.Mesh(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.ironDark);
      axle.rotation.x = Math.PI / 2;
      axle.scale.set(R * 0.14, thick * 3.2, R * 0.14);
      pivot.add(axle);
      batch.box(cm.ironDark, alongX ? 0.18 : short + 0.3, R + 0.05, alongX ? short + 0.3 : 0.18, cx, 0, cz);
      batch.box(cm.iron, alongX ? long * 0.8 : short + 0.4, 0.15, alongX ? short + 0.4 : long * 0.8, cx, 0, cz);
      break;
    }
    case 'pendulum_housing': {
      const yaw = alongX ? 0 : Math.PI / 2;
      const L = long;
      const off = L / 2 - 0.12;
      const posts: Array<[number, number]> = alongX ? [[cx - off, cz], [cx + off, cz]] : [[cx, cz - off], [cx, cz + off]];
      for (const [px, pz] of posts) {
        batch.box(cm.brass, 0.18, h, 0.18, px, 0, pz);
        batch.box(cm.gold, 0.28, 0.12, 0.28, px, h - 0.12, pz);
        batch.box(cm.stone, 0.4, 0.3, 0.4, px, 0, pz);
      }
      batch.box(cm.brass, alongX ? L : 0.2, 0.2, alongX ? 0.2 : L, cx, h - 0.2, cz);
      batch.box(cm.dark, alongX ? L * 0.9 : short, 0.06, alongX ? short : L * 0.9, cx, 0, cz);
      // Clock face above the frame
      const face = lib.std('clockFace', { color: '#efe4c6', emissive: '#6a5a30', emissiveIntensity: 0.6, roughness: 0.6 });
      batch.add(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), face, mtx(cx, h + 0.45, cz, yaw, 0.42, 0.06, 0.42, Math.PI / 2));
      batch.add(lib.geo('torusBand', () => new THREE.TorusGeometry(1, 0.03, 6, 32).rotateX(Math.PI / 2)), cm.gold, mtx(cx, h + 0.45, cz, yaw, 0.44, 2.2, 0.44, Math.PI / 2));
      const pivot = new THREE.Group();
      pivot.position.set(cx, h - 0.25, cz);
      pivot.rotation.y = yaw;
      const swing = new THREE.Group();
      pivot.add(swing);
      const rodLen = h * 0.72;
      const rod = new THREE.Mesh(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.brass);
      rod.scale.set(0.03, rodLen, 0.03);
      rod.position.y = -rodLen / 2;
      swing.add(rod);
      const bob = new THREE.Mesh(lib.geo('bobDisc', () => new THREE.CylinderGeometry(0.34, 0.34, 0.08, 28).rotateX(Math.PI / 2)), cm.gold);
      bob.position.y = -rodLen;
      bob.castShadow = true;
      swing.add(bob);
      fv.group.add(pivot);
      fv.pendulums.push({ pivot: swing, period: 2.6, amp: 0.42, phase: 0 });
      break;
    }
    case 'telegraph_rack': {
      const yaw = alongX ? 0 : Math.PI / 2;
      const L = long;
      batch.box(cm.ironDark, w, h, d, cx, 0, cz, 0);
      batch.box(cm.brass, w + 0.04, 0.05, d + 0.04, cx, h, cz);
      const shelves = Math.max(2, Math.floor(h / 0.55));
      const tube = lib.geo('vacTube', () => new THREE.CapsuleGeometry(0.05, 0.14, 4, 8));
      const coil = lib.geo('coil', () => new THREE.TorusGeometry(0.07, 0.03, 6, 14));
      const n = Math.max(2, Math.floor(L / 0.32));
      const coilMat = lib.own(new THREE.MeshStandardMaterial({ color: '#48d6e8', emissive: '#2ab8d0', emissiveIntensity: 1.5, roughness: 0.3, metalness: 0.4 }));
      const tubeMat = lib.own(new THREE.MeshStandardMaterial({ color: '#ffb070', emissive: '#ff9040', emissiveIntensity: 1.6, transparent: true, opacity: 0.85 }));
      fv.telegraphMats.push({ coil: coilMat, tube: tubeMat });
      for (let sIdx = 0; sIdx < shelves; sIdx++) {
        const y = 0.35 + sIdx * ((h - 0.5) / shelves);
        for (const side of [-1, 1]) {
          for (let k = 0; k < n; k++) {
            const t = -L / 2 + (k + 0.5) * (L / n);
            const lx = alongX ? t : side * (short / 2 + 0.04);
            const lz = alongX ? side * (short / 2 + 0.04) : t;
            if ((k + sIdx) % 2 === 0) {
              const m = new THREE.Mesh(tube, tubeMat);
              m.position.set(cx + lx, y + 0.12, cz + lz);
              fv.group.add(m);
            } else {
              const m = new THREE.Mesh(coil, coilMat);
              m.position.set(cx + lx, y + 0.1, cz + lz);
              m.rotation.y = yaw;
              fv.group.add(m);
            }
          }
        }
      }
      break;
    }
    case 'telescope_base': {
      const R = short * 0.45;
      const cyl24 = lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24));
      batch.add(cyl24, cm.stoneLight, mtx(cx, 0.2, cz, 0, R, 0.4, R));
      batch.add(cyl24, cm.gold, mtx(cx, 0.41, cz, 0, R * 1.02, 0.04, R * 1.02));
      const pivot = new THREE.Group();
      pivot.position.set(cx, 0.42, cz);
      const fork = new THREE.Mesh(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), cm.brass);
      fork.scale.set(R * 0.9, 1.2, 0.18);
      fork.position.y = 0.6;
      pivot.add(fork);
      const tubeLen = Math.max(2.4, long * 1.1);
      const tubeG = new THREE.Group();
      tubeG.position.y = 1.2;
      tubeG.rotation.x = -0.62;
      const tube = new THREE.Mesh(lib.geo('telTube', () => new THREE.CylinderGeometry(0.2, 0.3, 1, 20).rotateX(Math.PI / 2)), cm.brass);
      tube.scale.z = tubeLen;
      tube.castShadow = true;
      tubeG.add(tube);
      const ringG = lib.geo('torusTel', () => new THREE.TorusGeometry(0.3, 0.04, 6, 24));
      for (const t of [-0.35, 0, 0.35]) {
        const r = new THREE.Mesh(ringG, cm.gold);
        r.position.z = t * tubeLen;
        r.scale.setScalar(1 - t * 0.3);
        tubeG.add(r);
      }
      const lensMat = lib.own(new THREE.MeshStandardMaterial({ color: '#9fe6ff', emissive: '#48d6e8', emissiveIntensity: 1.2 }));
      const lens = new THREE.Mesh(lib.geo('lensDisc', () => new THREE.CircleGeometry(0.19, 24)), lensMat);
      lens.position.z = tubeLen / 2 + 0.01;
      tubeG.add(lens);
      pivot.add(tubeG);
      fv.group.add(pivot);
      fv.telescopes.push({ pivot, lens: lensMat, phase: 0 });
      break;
    }
    case 'astrolabe_pedestal': {
      const R = short * 0.42;
      batch.box(cm.stoneLight, R * 2.2, 0.25, R * 2.2, cx, 0, cz);
      batch.box(cm.stoneLight, R * 1.6, 0.9, R * 1.6, cx, 0.25, cz);
      batch.box(cm.gold, R * 1.7, 0.06, R * 1.7, cx, 1.15, cz);
      const plinthGlow = new THREE.Mesh(lib.geo('plane1', () => new THREE.PlaneGeometry(1, 1)), lib.std('ledgerPlinth', { color: '#ffe6a8', emissive: '#ffcf70', emissiveIntensity: 1.6 }));
      plinthGlow.rotation.x = -Math.PI / 2;
      plinthGlow.position.set(cx, 1.22, cz);
      plinthGlow.scale.set(R * 1.3, R * 1.3, 1);
      fv.group.add(plinthGlow);
      const center = new THREE.Group();
      center.position.set(cx, 1.9, cz);
      const ringGeo = lib.geo('armRing', () => new THREE.TorusGeometry(1, 0.035, 8, 48));
      const radii = [0.62, 0.5, 0.38];
      radii.forEach((r, k) => {
        const holder = new THREE.Group();
        holder.rotation.set(k * 0.6, k * 0.9, k * 0.4);
        const ring = new THREE.Mesh(ringGeo, cm.gold);
        ring.scale.setScalar(r);
        holder.add(ring);
        center.add(holder);
        fv.spinners.push({ obj: holder, axis: k === 1 ? 'x' : 'y', speed: 0.3 + k * 0.25 });
      });
      const core = new THREE.Mesh(lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9)), lib.std('astroCore', { color: '#fff0c0', emissive: '#ffc860', emissiveIntensity: 2.4 }));
      core.scale.setScalar(0.13);
      center.add(core);
      fv.group.add(center);
      break;
    }
    case 'iron_fence':
    case 'railing': {
      const isFence = ob.propType === 'iron_fence';
      const mat = isFence ? cm.ironDark : cm.brass;
      const n = Math.max(2, Math.round(long / (isFence ? 0.32 : 0.8)) + 1);
      const post = lib.geo('cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6));
      const tip = lib.geo('cone6', () => new THREE.ConeGeometry(1, 1, 6));
      for (let k = 0; k < n; k++) {
        const t = -long / 2 + (k / (n - 1)) * long;
        const px = alongX ? cx + t : cx;
        const pz = alongX ? cz : cz + t;
        const r = isFence ? 0.025 : (k % 3 === 0 ? 0.04 : 0.02);
        batch.add(post, mat, mtx(px, h / 2, pz, 0, r, h, r));
        if (isFence) batch.add(tip, cm.gold, mtx(px, h + 0.06, pz, 0, 0.045, 0.14, 0.045));
      }
      const railGeo = lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1));
      for (const y of isFence ? [0.15, h - 0.12] : [h - 0.03, h * 0.5]) {
        batch.add(railGeo, mat, mtx(cx, y, cz, 0, alongX ? long : 0.05, 0.05, alongX ? 0.05 : long));
      }
      if (isFence) {
        // Deco medallions
        const ring = lib.geo('torusMed', () => new THREE.TorusGeometry(0.12, 0.018, 6, 16));
        for (let k = 1; k < n - 1; k += 4) {
          const t = -long / 2 + (k / (n - 1)) * long;
          batch.add(ring, cm.gold, mtx(alongX ? cx + t : cx, h * 0.55, alongX ? cz : cz + t, alongX ? 0 : Math.PI / 2));
        }
      }
      break;
    }
    case 'pipe_cluster': {
      const pipe = lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10));
      const flange = lib.geo('torusBand', () => new THREE.TorusGeometry(1, 0.03, 6, 32).rotateX(Math.PI / 2));
      const rnd = seeded(ob.id);
      const n = Math.max(2, Math.round(long / 0.45));
      for (let k = 0; k < n; k++) {
        const t = -long / 2 + (k + 0.5) * (long / n);
        const px = alongX ? cx + t : cx + (rnd() - 0.5) * short * 0.4;
        const pz = alongX ? cz + (rnd() - 0.5) * short * 0.4 : cz + t;
        const r = 0.06 + rnd() * 0.07;
        const ph = h * (0.75 + rnd() * 0.35);
        const mat = rnd() > 0.4 ? cm.copper : cm.iron;
        batch.add(pipe, mat, mtx(px, ph / 2, pz, 0, r, ph, r));
        batch.add(flange, cm.brass, mtx(px, ph * 0.3, pz, 0, r * 1.25, 1, r * 1.25));
        batch.add(flange, cm.brass, mtx(px, ph * 0.85, pz, 0, r * 1.25, 1, r * 1.25));
      }
      // Horizontal manifold
      batch.add(pipe, cm.copper, mtx(cx, h * 0.6, cz, 0, 0.08, long, 0.08, alongX ? 0 : Math.PI / 2, alongX ? Math.PI / 2 : 0));
      // Little valve wheel
      const wheel = lib.geo('wheelSmall', () => new THREE.TorusGeometry(0.16, 0.025, 6, 16));
      batch.add(wheel, lib.std('valveRed', { color: '#a02020', roughness: 0.5, metalness: 0.4 }), mtx(cx, h * 0.6, cz + (alongX ? short / 2 + 0.05 : 0), alongX ? 0 : Math.PI / 2));
      break;
    }
    case 'boat_dock': {
      // Wooden pier on the landward side + moored wooden skiff floating cleanly in the water channel
      const plankMat = lib.surface('creaky_boards', '#c8b090', { roughness: 0.85 }, 1.5);
      const pierW = alongX ? w : Math.min(w * 0.48, 0.72);
      const pierD = alongX ? Math.min(d * 0.48, 0.72) : d;
      const landDir = alongX ? (cz < MAP_CENTER.z ? 1 : -1) : (cx < MAP_CENTER.x ? 1 : -1);
      const pierX = alongX ? cx : cx + landDir * (w / 2 - pierW / 2 + 0.14);
      const pierZ = alongX ? cz + landDir * (d / 2 - pierD / 2 + 0.14) : cz;
      batch.box(plankMat, pierW, 0.14, pierD, pierX, 0.08, pierZ, 0, 2.6);
      const post = lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10));
      const step = 1.1;
      for (let t = -long / 2 + 0.2; t <= long / 2 - 0.15; t += step) {
        const px = alongX ? pierX + t : pierX - landDir * (pierW / 2 - 0.08);
        const pz = alongX ? pierZ - landDir * (pierD / 2 - 0.08) : pierZ + t;
        batch.add(post, cm.wood, mtx(px, 0.22, pz, 0, 0.08, 0.85, 0.08));
      }
      // Moored skiff floating beside the pier inside the water zone
      const boat = new THREE.Group();
      const bx = alongX ? cx : Math.max(1.18, cx - landDir * 0.26);
      const bz = alongX ? Math.max(1.18, cz - landDir * 0.26) : cz;
      boat.position.set(bx, 0.03, bz);
      boat.rotation.y = alongX ? 0 : Math.PI / 2;
      const hullLen = Math.min(2.75, long * 0.84);
      const hull = new THREE.Mesh(lib.geo(`hull:${hullLen.toFixed(2)}`, () => boatHullGeometry(hullLen, 0.92, 0.34)), cm.wood);
      hull.castShadow = true;
      boat.add(hull);
      const inner = new THREE.Mesh(lib.geo(`hullIn:${hullLen.toFixed(2)}`, () => boatHullGeometry(hullLen * 0.84, 0.72, 0.02)), lib.std('hullInner', { color: '#2a160c', roughness: 0.9 }));
      inner.position.y = 0.35;
      boat.add(inner);
      for (const t of [-0.24, 0.14]) {
        const bench = new THREE.Mesh(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), cm.woodLight);
        bench.scale.set(0.16, 0.05, 0.72);
        bench.position.set(t * hullLen, 0.42, 0);
        boat.add(bench);
      }
      const oar = new THREE.Mesh(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), cm.woodLight);
      oar.scale.set(1.5, 0.03, 0.06);
      oar.position.set(0, 0.47, 0.18);
      oar.rotation.y = 0.2;
      boat.add(oar);
      const lantern = new THREE.Mesh(lib.geo('lanternGlass', () => new THREE.CylinderGeometry(0.08, 0.08, 0.18, 8)), cm.lampGlow);
      lantern.position.set(hullLen * 0.38, 0.64, 0);
      boat.add(lantern);
      fv.group.add(boat);
      fv.bobbers.push({ obj: boat, baseY: 0.03, amp: 0.05, speed: 1.1, phase: 0.7, roll: 0.05 });
      break;
    }
    default: {
      batch.box(cm.stone, w, h, d, cx, 0, cz, 0, 2);
    }
  }
}

function seeded(id: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function glowDecalMat(lib: MaterialLibrary, color: string, opacity: number): THREE.MeshBasicMaterial {
  return lib.basic(`glowDecal:${color}:${opacity.toFixed(2)}`, {
    color,
    map: lib.textures.get('glow'),
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------------------
// Light fixtures
// ---------------------------------------------------------------------------

const LIGHT_HEIGHT: Record<LightSourceDef['kind'], number> = {
  lamp: 2.5,
  furnace: 0.9,
  chandelier: 3.5,
  beacon: 4.4,
  skylight: 4.6,
  console: 1.3,
};

function buildLightFixture(light: LightSourceDef, floor: FloorDef, fv: FloorVisual, batch: StaticBatcher, ctx: FloorBuildContext, cm: CommonMats): void {
  const { lib } = ctx;
  const y = LIGHT_HEIGHT[light.kind];
  const x = light.x;
  const z = light.z;
  const exterior = floor.skyMood === 'courtyard_night' || floor.skyMood === 'dome_starlight' || floor.skyMood === 'cavern';
  const color = new THREE.Color(light.color);
  fv.lights.push({
    def: light,
    local: new THREE.Vector3(x, y, z),
    color,
    intensity: light.intensity,
    distance: light.radius * 1.9,
    flickerSpeed: light.kind === 'furnace' ? 9 : light.kind === 'lamp' ? 3 : 1.5,
    flickerAmount: light.kind === 'furnace' ? 0.22 : light.kind === 'lamp' && exterior ? 0.07 : 0.03,
    phase: (x * 3.1 + z * 1.7) % 6.28,
  });

  // Ground light pool decal
  if (light.kind !== 'beacon') {
    const pool = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), glowDecalMat(lib, light.color, 0.12 + light.intensity * 0.22));
    pool.position.set(x, 0.045, z);
    pool.scale.setScalar(light.radius * 1.5);
    pool.renderOrder = 3;
    fv.group.add(pool);
  }

  const glowMat = lib.std(`fixtureGlow:${light.color}`, { color: light.color, emissive: light.color, emissiveIntensity: 2.4 });
  const cyl = lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10));
  switch (light.kind) {
    case 'lamp': {
      if (exterior) {
        batch.add(cyl, cm.ironDark, mtx(x, 0.08, z, 0, 0.16, 0.16, 0.16));
        batch.add(cyl, cm.ironDark, mtx(x, y / 2, z, 0, 0.04, y, 0.04));
        batch.add(lib.geo('cone6', () => new THREE.ConeGeometry(1, 1, 6)), cm.ironDark, mtx(x, y + 0.42, z, 0, 0.2, 0.18, 0.2));
        const glass = new THREE.Mesh(lib.geo('lampHead', () => new THREE.CylinderGeometry(0.13, 0.1, 0.34, 6)), glowMat);
        glass.position.set(x, y + 0.17, z);
        fv.group.add(glass);
      } else {
        batch.add(cyl, cm.brass, mtx(x, 0.05, z, 0, 0.18, 0.1, 0.18));
        batch.add(cyl, cm.brass, mtx(x, y / 2, z, 0, 0.025, y, 0.025));
        const shade = new THREE.Mesh(lib.geo('decoShade', () => new THREE.CylinderGeometry(0.12, 0.28, 0.32, 8, 1, true)), lib.std(`decoShade:${light.color}`, { color: light.color, emissive: light.color, emissiveIntensity: 1.4, side: THREE.DoubleSide }));
        shade.position.set(x, y, z);
        fv.group.add(shade);
      }
      break;
    }
    case 'chandelier': {
      const ring = new THREE.Mesh(lib.geo('chanRing', () => new THREE.TorusGeometry(0.5, 0.03, 6, 32).rotateX(Math.PI / 2)), cm.gold);
      ring.position.set(x, y, z);
      fv.group.add(ring);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const b = new THREE.Mesh(lib.geo('bulb', () => new THREE.SphereGeometry(0.06, 8, 6)), glowMat);
        b.position.set(x + Math.cos(a) * 0.5, y + 0.06, z + Math.sin(a) * 0.5);
        fv.group.add(b);
      }
      const drop = new THREE.Mesh(lib.geo('crystal', () => new THREE.OctahedronGeometry(0.14)), glowMat);
      drop.position.set(x, y - 0.18, z);
      fv.group.add(drop);
      break;
    }
    case 'skylight': {
      const shaft = new THREE.Mesh(lib.geo('shaft', () => new THREE.CylinderGeometry(0.9, 1.6, 1, 20, 1, true)), lib.own(makeBeamMaterial('#a8c8ff', 0.09)));
      // The beam shader fades by uv.y; flip so it fades toward the floor.
      shaft.rotation.x = Math.PI;
      shaft.position.set(x, y / 2, z);
      shaft.scale.set(light.radius * 0.45, y, light.radius * 0.45);
      shaft.renderOrder = 5;
      fv.group.add(shaft);
      break;
    }
    case 'console': {
      batch.box(cm.brass, 0.5, 0.9, 0.36, x, 0, z);
      const screen = new THREE.Mesh(lib.geo('plane1', () => new THREE.PlaneGeometry(1, 1)), glowMat);
      screen.position.set(x, 1.0, z);
      screen.rotation.x = -0.8;
      screen.scale.set(0.42, 0.26, 1);
      fv.group.add(screen);
      break;
    }
    case 'furnace':
      break;
    case 'beacon': {
      // Lantern crown on four gilded struts, floating above whatever sits beneath it
      const crownY = 4.4;
      const strut = lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1));
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        const bx = x + Math.cos(a) * 1.75;
        const bz = z + Math.sin(a) * 1.75;
        const mx = (bx + x) / 2;
        const mz = (bz + z) / 2;
        const len = Math.hypot(1.75, crownY - 0.3);
        const tilt = Math.atan2(1.75, crownY - 0.3);
        batch.add(strut, cm.brass, mtx(mx, (crownY + 0.3) / 2, mz, Math.PI - a, 0.07, len, 0.07, 0, -tilt));
        batch.add(cyl, cm.stoneLight, mtx(bx, 0.15, bz, 0, 0.18, 0.3, 0.18));
      }
      batch.add(lib.geo('torusBand', () => new THREE.TorusGeometry(1, 0.03, 6, 32).rotateX(Math.PI / 2)), cm.gold, mtx(x, crownY - 0.35, z, 0, 0.5, 2, 0.5));
      const lantern = new THREE.Mesh(lib.geo('beaconLamp', () => new THREE.CylinderGeometry(0.42, 0.42, 0.6, 12)), lib.std('beaconGlass', { color: '#fff4d0', emissive: '#ffe6a0', emissiveIntensity: 3.0, transparent: true, opacity: 0.92 }));
      lantern.position.set(x, crownY, z);
      fv.group.add(lantern);
      batch.add(lib.geo('cone6', () => new THREE.ConeGeometry(1, 1, 6)), cm.brass, mtx(x, crownY + 0.55, z, 0, 0.55, 0.5, 0.55));
      fv.beacon = {
        local: new THREE.Vector3(x, crownY, z),
        length: Math.max(8, light.radius),
        color: light.color,
        halfAngle: ((light.sweepArcDeg ?? 34) * Math.PI) / 360,
      };
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Portals
// ---------------------------------------------------------------------------

const PORTAL_COLORS: Record<PortalKind, string> = {
  grate: '#4fd9c8',
  ladder: '#e6b85c',
  lift: '#3ee08f',
  stairs: '#f2d49a',
  dumbwaiter: '#d4a853',
  hatch: '#e6b85c',
  skiff: '#7fd4ff',
};

function buildPortal(p: PortalDef, pos: Vec2, target: FloorId, floor: FloorDef, fv: FloorVisual, batch: StaticBatcher, ctx: FloorBuildContext, cm: CommonMats): PortalVisual {
  const { lib } = ctx;
  const up = target > floor.id;
  const x = pos.x;
  const z = pos.z;
  const yaw = yawTowardCenter(x, z);
  const cyl = lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10));
  const box = lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1));
  switch (p.kind) {
    case 'grate': {
      batch.add(box, cm.dark, mtx(x, 0.01, z, yaw, 1.3, 0.02, 1.3), false, true);
      batch.box(cm.ironDark, 1.4, 0.06, 0.1, x, 0, z - 0.65, 0);
      batch.box(cm.ironDark, 1.4, 0.06, 0.1, x, 0, z + 0.65, 0);
      batch.box(cm.ironDark, 0.1, 0.06, 1.4, x - 0.65, 0, z, 0);
      batch.box(cm.ironDark, 0.1, 0.06, 1.4, x + 0.65, 0, z, 0);
      for (let k = -4; k <= 4; k++) batch.box(cm.iron, 0.05, 0.05, 1.25, x + k * 0.14, 0, z, 0);
      break;
    }
    case 'ladder': {
      const lh = up ? 3.4 : 1.1;
      for (const s of [-1, 1]) {
        batch.add(cyl, cm.brass, mtx(x + Math.cos(yaw) * s * 0.28, lh / 2, z - Math.sin(yaw) * s * 0.28, 0, 0.035, lh, 0.035));
      }
      for (let k = 0.3; k < lh; k += 0.32) batch.add(cyl, cm.brass, mtx(x, k, z, yaw, 0.025, 0.56, 0.025, 0, Math.PI / 2));
      if (!up) batch.add(box, cm.dark, mtx(x, 0.012, z, yaw, 1.0, 0.02, 1.0), false, true);
      break;
    }
    case 'lift': {
      const lh = 2.8;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) batch.add(box, cm.brass, mtx(x + sx * 0.7, lh / 2, z + sz * 0.7, 0, 0.08, lh, 0.08));
      batch.add(box, cm.gold, mtx(x, lh, z, 0, 1.56, 0.12, 1.56));
      batch.add(box, cm.ironDark, mtx(x, 0.02, z, 0, 1.4, 0.04, 1.4));
      // Accordion gate bars on three sides
      for (let k = -3; k <= 3; k++) {
        batch.add(box, cm.brass, mtx(x + k * 0.2, lh / 2, z - 0.7, 0, 0.025, lh * 0.95, 0.025));
        batch.add(box, cm.brass, mtx(x - 0.7, lh / 2, z + k * 0.2, 0, 0.025, lh * 0.95, 0.025));
        batch.add(box, cm.brass, mtx(x + 0.7, lh / 2, z + k * 0.2, 0, 0.025, lh * 0.95, 0.025));
      }
      // Deco fan crest
      batch.add(lib.geo('fan', () => new THREE.CylinderGeometry(0.5, 0.5, 0.05, 16, 1, false, 0, Math.PI)), cm.gold, mtx(x, lh + 0.06, z, yaw, 1, 1, 1, Math.PI / 2));
      break;
    }
    case 'stairs': {
      const steps = 6;
      const stepMat = floor.id === 1 ? lib.std('stairIvory', { color: '#cfc4ad', roughness: 0.35 }) : cm.ironDark;
      for (let k = 0; k < steps; k++) {
        const along = (k - steps / 2) * 0.3;
        const sx = x + Math.sin(yaw) * -along;
        const sz = z + Math.cos(yaw) * -along;
        const sh = up ? 0.22 * (k + 1) : 0.03;
        const mat = up ? stepMat : lib.std(`stairDown:${k}`, { color: new THREE.Color('#2a2622').multiplyScalar(1 - k * 0.13), roughness: 0.9 });
        batch.add(box, mat, mtx(sx, sh / 2, sz, yaw, 1.4, sh, 0.3));
        if (up) batch.add(box, cm.gold, mtx(sx, sh + 0.01, sz, yaw, 1.42, 0.025, 0.05));
      }
      if (up) {
        for (const s of [-1, 1]) {
          const ox = Math.cos(yaw) * s * 0.74;
          const oz = -Math.sin(yaw) * s * 0.74;
          batch.add(cyl, cm.brass, mtx(x + ox, 1.2, z + oz, yaw, 0.03, 1.9, 0.03, 0.55));
        }
      }
      break;
    }
    case 'dumbwaiter': {
      batch.add(box, cm.wood, mtx(x, 1.0, z, yaw, 0.95, 2.0, 0.6));
      batch.add(box, cm.dark, mtx(x + Math.sin(yaw) * 0.31, 1.05, z + Math.cos(yaw) * 0.31, yaw, 0.7, 0.6, 0.02));
      batch.add(box, cm.gold, mtx(x + Math.sin(yaw) * 0.32, 1.05, z + Math.cos(yaw) * 0.32, yaw, 0.78, 0.04, 0.03));
      batch.add(box, cm.gold, mtx(x + Math.sin(yaw) * 0.32, 1.38, z + Math.cos(yaw) * 0.32, yaw, 0.78, 0.04, 0.03));
      batch.add(cyl, cm.brass, mtx(x, 2.3, z, 0, 0.12, 0.6, 0.12));
      break;
    }
    case 'hatch': {
      if (up) {
        batch.add(box, cm.wood, mtx(x, 3.3, z, yaw, 1.1, 0.08, 1.1));
        batch.add(box, cm.brass, mtx(x, 3.25, z, yaw, 1.2, 0.05, 1.2));
        for (const s of [-1, 1]) batch.add(cyl, cm.brass, mtx(x + Math.cos(yaw) * s * 0.24, 1.65, z - Math.sin(yaw) * s * 0.24, 0, 0.03, 3.3, 0.03));
        for (let k = 0.3; k < 3.2; k += 0.32) batch.add(cyl, cm.brass, mtx(x, k, z, yaw, 0.022, 0.48, 0.022, 0, Math.PI / 2));
      } else {
        batch.add(box, cm.wood, mtx(x, 0.03, z, yaw, 1.1, 0.06, 1.1));
        batch.add(box, cm.brass, mtx(x, 0.07, z, yaw, 0.9, 0.02, 0.06));
        batch.add(lib.geo('torusMed', () => new THREE.TorusGeometry(0.12, 0.018, 6, 16)), cm.gold, mtx(x, 0.08, z, yaw, 1, 1, 1, Math.PI / 2));
      }
      break;
    }
    case 'skiff': {
      batch.add(cyl, cm.wood, mtx(x, 0.5, z, 0, 0.12, 1.0, 0.12));
      batch.add(lib.geo('torusBand', () => new THREE.TorusGeometry(1, 0.03, 6, 32).rotateX(Math.PI / 2)), cm.brass, mtx(x, 0.85, z, 0, 0.14, 1.5, 0.14));
      const lantern = new THREE.Mesh(lib.geo('lanternGlass', () => new THREE.CylinderGeometry(0.07, 0.07, 0.16, 8)), cm.moonGlow);
      lantern.position.set(x, 1.12, z);
      fv.group.add(lantern);
      break;
    }
  }

  const colorHex = p.isEscape ? '#ffd27a' : PORTAL_COLORS[p.kind];
  const baseColor = new THREE.Color(colorHex);
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const beamMat = lib.own(makeBeamMaterial(colorHex, 0.42));
  const beam = new THREE.Mesh(lib.geo('portalBeam', () => new THREE.CylinderGeometry(0.62, 0.7, 1, 28, 1, true)), beamMat);
  beam.scale.y = 2.8;
  beam.position.y = 1.4;
  beam.renderOrder = 6;
  group.add(beam);
  const haloMat = lib.own(new THREE.MeshBasicMaterial({ color: colorHex, map: lib.textures.get('ring_soft'), transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
  const halo = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), haloMat);
  halo.scale.setScalar(2.0);
  halo.position.y = 0.05;
  halo.renderOrder = 6;
  group.add(halo);
  const chevronMat = lib.own(new THREE.MeshStandardMaterial({ color: colorHex, emissive: colorHex, emissiveIntensity: 1.8, metalness: 0.5, roughness: 0.3 }));
  const chevron = new THREE.Mesh(lib.geo('chevron', chevronGeometry), chevronMat);
  chevron.position.y = 2.25;
  if (!up && !p.isEscape) chevron.rotation.z = Math.PI;
  const chevHolder = new THREE.Group();
  chevHolder.add(chevron);
  group.add(chevHolder);
  // Padlock
  const padlock = new THREE.Group();
  const lockMat = lib.std('padlock', { color: '#ffb347', emissive: '#ff9a20', emissiveIntensity: 1.8, metalness: 0.6, roughness: 0.35 });
  const body = new THREE.Mesh(lib.geo('lockBody', () => new THREE.BoxGeometry(0.3, 0.24, 0.1)), lockMat);
  const shackle = new THREE.Mesh(lib.geo('lockShackle', () => new THREE.TorusGeometry(0.1, 0.028, 6, 16, Math.PI)), lockMat);
  shackle.position.y = 0.12;
  padlock.add(body, shackle);
  padlock.position.y = 1.55;
  group.add(padlock);
  // Destination label sprite
  const code = ctx.floorCodes[target] ?? `${target}F`;
  const labelText = p.isEscape ? '✦ ESCAPE' : target === floor.id ? code : `${up ? '▲' : '▼'} ${code}`;
  const unlockedLabelTex = lib.own(makeLabelTexture(labelText, { color: colorHex, glow: colorHex, font: '700 52px Cinzel, Georgia, serif', width: 384, height: 96 }));
  const lockedLabelTex = p.isEscape
    ? lib.own(
        makeLabelTexture(p.id === 'escape_skiff' || floor.id === 0 ? 'MOORED SKIFF' : 'OUTER GATE', {
          color: '#c4a46a',
          glow: '#6a5228',
          font: '600 42px Cinzel, Georgia, serif',
          width: 384,
          height: 96,
        }),
      )
    : undefined;
  const labelMat = lib.own(new THREE.SpriteMaterial({ map: lockedLabelTex ?? unlockedLabelTex, transparent: true, depthWrite: false, depthTest: false }));
  const label = new THREE.Sprite(labelMat);
  label.scale.set(1.95, 0.49, 1);
  label.position.y = 2.85;
  label.renderOrder = 20;
  group.add(label);
  fv.group.add(group);
  return {
    def: p,
    pos,
    targetFloor: target,
    group,
    beam,
    beamMat,
    halo,
    haloMat,
    chevron: chevHolder,
    chevronMat,
    padlock,
    label,
    labelMat,
    lockedLabelTex,
    unlockedLabelTex,
    baseColor,
    phase: (x + z) * 0.7,
  };
}

// ---------------------------------------------------------------------------
// Interactables
// ---------------------------------------------------------------------------

const INTERACT_COLORS: Record<InteractableDef['kind'], string> = {
  clue: '#ffd27a',
  item: '#ffb347',
  valve: '#ff9a5a',
  breaker: '#48d6e8',
  safe: '#ffd27a',
  clockwork: '#e6b85c',
  telescope: '#7fe8ff',
  door_latch: '#3ee08f',
  coin_stash: '#ffd75e',
};

function buildInteractable(it: InteractableDef, fv: FloorVisual, ctx: FloorBuildContext, cm: CommonMats): InteractableVisual {
  const { lib } = ctx;
  const group = new THREE.Group();
  group.position.set(it.pos.x, 0, it.pos.z);
  group.rotation.y = yawTowardCenter(it.pos.x, it.pos.z);
  const color = INTERACT_COLORS[it.kind];
  const box = lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1));
  const cyl = lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24));
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    group.add(m);
    return m;
  };
  const vis: InteractableVisual = {
    def: it,
    group,
    glint: null as unknown as THREE.Mesh,
    glintY: 1.6,
    halo: null as unknown as THREE.Mesh,
    haloMat: null as unknown as THREE.MeshBasicMaterial,
    phase: (it.pos.x * 1.3 + it.pos.z) % 6.28,
  };
  let glintY = 1.6;

  switch (it.propStyle) {
    case 'plaque': {
      add(box, cm.stoneLight, 0, 0.55, 0, 0.6, 1.1, 0.22);
      add(box, cm.gold, 0, 0.75, 0.115, 0.44, 0.32, 0.02);
      add(box, cm.stoneLight, 0, 0.06, 0, 0.8, 0.12, 0.4);
      glintY = 1.55;
      break;
    }
    case 'ledger': {
      add(box, cm.wood, 0, 0.5, 0, 0.5, 1.0, 0.4);
      add(box, cm.gold, 0, 1.0, 0, 0.56, 0.04, 0.46);
      add(box, cm.pagesGlow, -0.14, 1.06, 0, 0.26, 0.03, 0.36, 0, 0, 0.12);
      add(box, cm.pagesGlow, 0.14, 1.06, 0, 0.26, 0.03, 0.36, 0, 0, -0.12);
      add(box, cm.velvet, 0, 1.03, 0, 0.6, 0.02, 0.4);
      glintY = 1.7;
      break;
    }
    case 'memo': {
      add(box, cm.wood, 0, 0.9, 0, 0.8, 0.9, 0.06);
      add(box, cm.wood, 0, 0.25, 0, 0.06, 0.5, 0.06);
      add(box, cm.paper, -0.12, 0.95, 0.04, 0.26, 0.34, 0.01, 0, 0, 0.08);
      add(box, cm.pagesGlow, 0.16, 0.88, 0.04, 0.24, 0.3, 0.01, 0, 0, -0.1);
      add(lib.geo('sphere6', () => new THREE.SphereGeometry(1, 6, 4)), lib.std('pinRed', { color: '#c0302a' }), 0.16, 1.02, 0.05, 0.025, 0.025, 0.025);
      glintY = 1.7;
      break;
    }
    case 'valve_wheel': {
      add(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.copper, 0, 0.55, 0, 0.1, 1.1, 0.1);
      add(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.copper, 0, 1.0, -0.4, 0.08, 0.8, 0.08, Math.PI / 2);
      const wheel = new THREE.Group();
      wheel.position.set(0, 1.0, 0.1);
      const rim = new THREE.Mesh(lib.geo('valveRim', () => new THREE.TorusGeometry(0.3, 0.035, 8, 24)), lib.std('valveRed', { color: '#a02020', roughness: 0.5, metalness: 0.4 }));
      wheel.add(rim);
      for (let k = 0; k < 4; k++) {
        const sp = new THREE.Mesh(box, cm.brass);
        sp.scale.set(0.58, 0.03, 0.03);
        sp.rotation.z = (k * Math.PI) / 4;
        wheel.add(sp);
      }
      group.add(wheel);
      vis.valveWheel = wheel;
      vis.statusMat = lib.own(new THREE.MeshStandardMaterial({ color: '#ff5a3a', emissive: '#ff5a3a', emissiveIntensity: 1.6 }));
      add(lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9)), vis.statusMat, 0, 1.45, -0.1, 0.07, 0.07, 0.07);
      glintY = 1.85;
      break;
    }
    case 'key_pickup': {
      add(cyl, cm.stoneLight, 0, 0.45, 0, 0.22, 0.9, 0.22);
      add(cyl, cm.gold, 0, 0.91, 0, 0.25, 0.03, 0.25);
      const key = new THREE.Group();
      key.position.y = 1.2;
      const ring = new THREE.Mesh(lib.geo('keyRing', () => new THREE.TorusGeometry(0.08, 0.022, 6, 16)), cm.gold);
      ring.position.x = -0.14;
      const shaft = new THREE.Mesh(box, cm.gold);
      shaft.scale.set(0.26, 0.03, 0.03);
      shaft.position.x = 0.06;
      const tooth = new THREE.Mesh(box, cm.gold);
      tooth.scale.set(0.04, 0.07, 0.03);
      tooth.position.set(0.16, -0.04, 0);
      key.add(ring, shaft, tooth);
      group.add(key);
      vis.pickup = key;
      vis.spinner = key;
      glintY = 1.6;
      break;
    }
    case 'brass_safe': {
      add(box, cm.brass, 0, 0.5, 0, 0.8, 1.0, 0.7);
      add(box, cm.gold, 0, 1.02, 0, 0.86, 0.05, 0.76);
      const door = new THREE.Group();
      door.position.set(-0.34, 0.5, 0.36);
      const panel = new THREE.Mesh(box, lib.std('safeDoor', { color: '#8a6a2a', metalness: 0.85, roughness: 0.3 }));
      panel.scale.set(0.66, 0.84, 0.05);
      panel.position.x = 0.34;
      const dial = new THREE.Mesh(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), cm.gold);
      dial.scale.set(0.12, 0.04, 0.12);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(0.34, 0.08, 0.04);
      const handle = new THREE.Mesh(box, cm.ironDark);
      handle.scale.set(0.04, 0.18, 0.04);
      handle.position.set(0.56, -0.12, 0.05);
      door.add(panel, dial, handle);
      group.add(door);
      vis.safeDoor = door;
      add(box, cm.dark, 0, 0.5, 0.33, 0.6, 0.76, 0.02);
      glintY = 1.55;
      break;
    }
    case 'portrait_trio': {
      add(box, cm.wood, 0, 1.2, 0, 2.2, 1.5, 0.1);
      add(box, cm.gold, 0, 1.97, 0, 2.3, 0.06, 0.14);
      add(box, cm.wood, -0.9, 0.3, 0, 0.08, 0.6, 0.3);
      add(box, cm.wood, 0.9, 0.3, 0, 0.08, 0.6, 0.3);
      const keys: TextureKey[] = ['portrait_luna', 'portrait_comet', 'portrait_sol'];
      keys.forEach((k, i) => {
        const mat = lib.std(`portrait:${k}`, { map: lib.textures.get(k), emissive: '#ffffff', emissiveMap: lib.textures.get(k), emissiveIntensity: 0.35, roughness: 0.6 });
        add(lib.geo('plane1', () => new THREE.PlaneGeometry(1, 1)), mat, (i - 1) * 0.7, 1.2, 0.056, 0.56, 0.7, 1);
      });
      glintY = 2.35;
      break;
    }
    case 'globe': {
      add(cyl, cm.wood, 0, 0.05, 0, 0.3, 0.1, 0.3);
      add(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.brass, 0, 0.5, 0, 0.03, 0.9, 0.03);
      const holder = new THREE.Group();
      holder.position.y = 1.1;
      holder.rotation.z = 0.41;
      const globe = new THREE.Mesh(lib.geo('globeSphere', () => new THREE.SphereGeometry(0.3, 28, 18)), lib.std('globe', { map: lib.textures.get('globe'), roughness: 0.55, emissive: '#3a2a10', emissiveIntensity: 0.3 }));
      holder.add(globe);
      const meridian = new THREE.Mesh(lib.geo('meridian', () => new THREE.TorusGeometry(0.34, 0.015, 6, 40)), cm.gold);
      holder.add(meridian);
      group.add(holder);
      vis.spinner = globe;
      glintY = 1.75;
      break;
    }
    case 'breaker_panel': {
      add(box, cm.ironDark, 0, 1.0, 0, 0.7, 1.0, 0.25);
      add(box, cm.brass, 0, 1.52, 0, 0.76, 0.05, 0.3);
      add(box, cm.ironDark, 0, 0.25, 0, 0.12, 0.5, 0.12);
      const lever = new THREE.Group();
      lever.position.set(0, 1.0, 0.14);
      const arm = new THREE.Mesh(box, cm.brass);
      arm.scale.set(0.05, 0.36, 0.05);
      arm.position.y = 0.18;
      const knob = new THREE.Mesh(lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9)), lib.std('knobBlack', { color: '#111', roughness: 0.3 }));
      knob.scale.setScalar(0.06);
      knob.position.y = 0.36;
      lever.add(arm, knob);
      group.add(lever);
      vis.lever = lever;
      vis.statusMat = lib.own(new THREE.MeshStandardMaterial({ color: '#48d6e8', emissive: '#48d6e8', emissiveIntensity: 2 }));
      add(lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9)), vis.statusMat, 0.24, 1.36, 0.14, 0.05, 0.05, 0.05);
      const sparks: THREE.Sprite[] = [];
      for (let k = 0; k < 4; k++) {
        const sm = lib.own(new THREE.SpriteMaterial({ map: lib.textures.get('glow'), color: '#9ff4ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
        const sp = new THREE.Sprite(sm);
        sp.scale.setScalar(0.25);
        sp.position.set(-0.2 + k * 0.13, 1.25, 0.16);
        group.add(sp);
        sparks.push(sp);
      }
      vis.sparks = sparks;
      glintY = 1.95;
      break;
    }
    case 'clockwork_slot': {
      add(box, cm.brass, 0, 0.8, 0, 0.9, 1.6, 0.3);
      add(box, cm.gold, 0, 1.62, 0, 1.0, 0.06, 0.36);
      add(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), cm.dark, 0, 1.0, 0.15, 0.26, 0.04, 0.26, Math.PI / 2);
      vis.statusMat = lib.own(new THREE.MeshStandardMaterial({ color: '#e6b85c', emissive: '#e6b85c', emissiveIntensity: 0.9 }));
      add(lib.geo('torusMed', () => new THREE.TorusGeometry(0.12, 0.018, 6, 16)), vis.statusMat, 0, 1.0, 0.17, 2.4, 2.4, 2.4);
      const g = new THREE.Mesh(lib.geo('gear:slot', () => gearGeometry(0.22, 12, 0.06)), cm.gold);
      g.position.set(0, 1.0, 0.2);
      group.add(g);
      vis.slotGear = g;
      glintY = 2.0;
      break;
    }
    case 'telescope_dial': {
      add(cyl, cm.stoneLight, 0, 0.45, 0, 0.3, 0.9, 0.3);
      const dial = new THREE.Group();
      dial.position.y = 0.95;
      dial.rotation.x = -0.6;
      const face = new THREE.Mesh(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), lib.std('dialFace', { color: '#efe4c6', emissive: '#4a6a7a', emissiveIntensity: 0.4 }));
      face.scale.set(0.34, 0.04, 0.34);
      const needle = new THREE.Mesh(box, cm.gold);
      needle.scale.set(0.04, 0.02, 0.3);
      needle.position.set(0, 0.03, 0.1);
      dial.add(face, needle);
      group.add(dial);
      vis.dial = needle;
      vis.statusMat = lib.own(new THREE.MeshStandardMaterial({ color: '#7fe8ff', emissive: '#48d6e8', emissiveIntensity: 1.2 }));
      add(lib.geo('torusMed', () => new THREE.TorusGeometry(0.12, 0.018, 6, 16)), vis.statusMat, 0, 0.93, 0, 3, 3, 3, Math.PI / 2 - 0.6);
      glintY = 1.6;
      break;
    }
    case 'coin_pouch': {
      add(cyl, cm.wood, 0, 0.35, 0, 0.3, 0.7, 0.3);
      const pouch = new THREE.Group();
      pouch.position.y = 0.72;
      const sack = new THREE.Mesh(lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9)), lib.std('pouchLeather', { color: '#6a3a1a', roughness: 0.85 }));
      sack.scale.set(0.17, 0.14, 0.17);
      sack.position.y = 0.12;
      const tie = new THREE.Mesh(lib.geo('keyRing', () => new THREE.TorusGeometry(0.08, 0.022, 6, 16)), cm.gold);
      tie.rotation.x = Math.PI / 2;
      tie.scale.setScalar(0.6);
      tie.position.y = 0.25;
      pouch.add(sack, tie);
      const coinGeo = lib.geo('coinSmall', () => new THREE.CylinderGeometry(0.05, 0.05, 0.012, 14));
      for (let k = 0; k < 4; k++) {
        const c = new THREE.Mesh(coinGeo, cm.gold);
        c.position.set(Math.cos(k * 1.7) * 0.2, 0.01 + k * 0.012, Math.sin(k * 1.7) * 0.2);
        pouch.add(c);
      }
      group.add(pouch);
      vis.pickup = pouch;
      glintY = 1.35;
      break;
    }
    case 'sluice_plate': {
      add(box, cm.ironDark, 0, 0.6, 0, 0.1, 1.2, 0.1);
      add(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), lib.std('bronzePlate', { color: '#8a6030', metalness: 0.85, roughness: 0.4, emissive: '#2a1a08', emissiveIntensity: 0.4 }), 0, 1.25, 0.06, 0.38, 0.05, 0.38, Math.PI / 2);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        add(box, cm.gold, Math.cos(a) * 0.16, 1.25 + Math.sin(a) * 0.16, 0.09, k % 2 ? 0.02 : 0.03, k % 2 ? 0.1 : 0.2, 0.01, 0, 0, a + Math.PI / 2);
      }
      glintY = 1.9;
      break;
    }
    case 'blueprint': {
      add(box, cm.wood, 0, 0.85, 0, 1.0, 0.05, 0.7, -0.25);
      add(box, cm.wood, -0.4, 0.42, 0, 0.06, 0.84, 0.06);
      add(box, cm.wood, 0.4, 0.42, 0, 0.06, 0.84, 0.06);
      add(box, lib.std('blueprintSheet', { color: '#2a5aa0', emissive: '#3a7ad0', emissiveIntensity: 0.5 }), 0, 0.885, 0, 0.84, 0.01, 0.56, -0.25);
      add(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), lib.std('blueprintRoll', { color: '#e8e0f0' }), 0.3, 0.92, -0.18, 0.04, 0.5, 0.04, 0, 0, Math.PI / 2);
      glintY = 1.6;
      break;
    }
    case 'astrolabe_core': {
      const core = new THREE.Group();
      core.position.y = 1.55;
      const ringGeo = lib.geo('armRing', () => new THREE.TorusGeometry(1, 0.035, 8, 48));
      for (let k = 0; k < 3; k++) {
        const r = new THREE.Mesh(ringGeo, cm.gold);
        r.scale.setScalar(0.3 - k * 0.06);
        r.rotation.set(k * 1.1, k * 0.7, 0);
        core.add(r);
      }
      const ledger = new THREE.Mesh(box, lib.std('ledgerGlow', { color: '#3a1a10', emissive: '#ffb050', emissiveIntensity: 0.9 }));
      ledger.scale.set(0.18, 0.05, 0.24);
      core.add(ledger);
      group.add(core);
      vis.pickup = core;
      vis.spinner = core;
      glintY = 2.1;
      break;
    }
  }

  const glintMat = lib.std(`glint:${color}`, { color, emissive: color, emissiveIntensity: 2.6, metalness: 0.3, roughness: 0.2 });
  const glint = new THREE.Mesh(lib.geo('glintOct', () => new THREE.OctahedronGeometry(0.12)), glintMat);
  glint.position.y = glintY;
  glint.scale.set(1, 1.6, 1);
  group.add(glint);
  vis.glint = glint;
  vis.glintY = glintY;
  const haloMat = lib.own(new THREE.MeshBasicMaterial({ color, map: lib.textures.get('ring_soft'), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  const halo = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), haloMat);
  halo.position.y = 0.05;
  halo.scale.setScalar(Math.max(1.2, it.radius * 1.4));
  halo.renderOrder = 6;
  group.add(halo);
  vis.halo = halo;
  vis.haloMat = haloMat;
  fv.group.add(group);
  return vis;
}

// ---------------------------------------------------------------------------
// Per-frame floor animation
// ---------------------------------------------------------------------------

export interface FloorAnimContext {
  time: number;
  dt: number;
  flags: Record<string, boolean>;
  used: ReadonlySet<string>;
  clues: ReadonlySet<string>;
  inventory: ReadonlySet<string>;
  cameraAzimuth: number;
  isTitle?: boolean;
}

export function isInteractableSpent(it: InteractableDef, ctx: Pick<FloorAnimContext, 'flags' | 'used' | 'clues' | 'inventory'>): boolean {
  if (ctx.used.has(it.id)) return true;
  if (it.clueId && ctx.clues.has(it.clueId)) return true;
  if (it.itemId && ctx.inventory.has(it.itemId)) return true;
  if (it.setsFlag && ctx.flags[it.setsFlag]) return true;
  return false;
}

const _amber = new THREE.Color('#ffb347');
const _emerald = new THREE.Color('#3ee08f');
const _tmpC = new THREE.Color();

export function animateFloor(fv: FloorVisual, ctx: FloorAnimContext): void {
  const t = ctx.time;
  for (const s of fv.spinners) s.obj.rotation[s.axis] += s.speed * ctx.dt;
  for (const p of fv.pendulums) p.pivot.rotation.z = Math.sin((t / p.period) * Math.PI * 2 + p.phase) * p.amp;
  const solvedTelescope = !!ctx.flags.astrolabe_unlocked;
  for (const tel of fv.telescopes) {
    const goal = solvedTelescope ? -Math.PI * 0.75 : Math.sin(t * 0.12 + tel.phase) * 1.4;
    tel.pivot.rotation.y += (goal - tel.pivot.rotation.y) * (1 - Math.exp(-ctx.dt * 1.5));
    tel.lens.emissiveIntensity = solvedTelescope ? 2.6 : 1.0 + Math.sin(t * 2) * 0.25;
    tel.lens.emissive.set(solvedTelescope ? '#ffd27a' : '#48d6e8');
  }
  const radioCut = !!ctx.flags.radio_sabotaged;
  for (const tm of fv.telegraphMats) {
    const k = 1 - Math.exp(-ctx.dt * 4);
    const coilGoal = radioCut ? 0.06 : 1.35 + Math.sin(t * 4.5) * 0.25;
    const tubeGoal = radioCut ? 0.08 : 1.5 + Math.sin(t * 3.1) * 0.2;
    tm.coil.emissiveIntensity += (coilGoal - tm.coil.emissiveIntensity) * k;
    tm.tube.emissiveIntensity += (tubeGoal - tm.tube.emissiveIntensity) * k;
    tm.coil.color.set(radioCut ? '#26343c' : '#48d6e8');
    tm.tube.color.set(radioCut ? '#3a3028' : '#ffb070');
  }
  for (const b of fv.bobbers) {
    b.obj.position.y = b.baseY + Math.sin(t * b.speed + b.phase) * b.amp;
    if (b.roll) b.obj.rotation.z = Math.sin(t * b.speed * 0.8 + b.phase) * b.roll;
  }

  // Portals: lock state, pulse, billboarded chevrons
  const billboardYaw = Math.PI / 2 - ctx.cameraAzimuth;
  const mutedBrass = _tmpC.set('#a88850');
  for (const pv of fv.portals) {
    const locked = !!pv.def.lockedByFlag && !ctx.flags[pv.def.lockedByFlag];
    const subduedGate = locked && !!pv.lockedLabelTex;
    const desiredTex = subduedGate ? pv.lockedLabelTex! : pv.unlockedLabelTex;
    if (pv.labelMat.map !== desiredTex) {
      pv.labelMat.map = desiredTex;
      pv.labelMat.needsUpdate = true;
    }
    pv.label.visible = !ctx.isTitle;
    pv.labelMat.opacity = subduedGate ? 0.72 : 1.0;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + pv.phase);
    pv.padlock.visible = !ctx.isTitle && locked && !subduedGate;
    pv.padlock.rotation.y = billboardYaw;
    pv.padlock.position.y = 1.55 + Math.sin(t * 1.6 + pv.phase) * 0.05;
    const beamColor = subduedGate ? mutedBrass : locked ? _amber : pv.baseColor;
    (pv.beamMat.uniforms.uColor.value as THREE.Color).copy(beamColor).multiplyScalar(locked ? 0.7 : 1);
    pv.beamMat.uniforms.uOpacity.value = ctx.isTitle ? 0.1 : subduedGate ? 0.08 : locked ? 0.18 : 0.34 + pulse * 0.16;
    pv.beamMat.uniforms.uTime.value = t;
    pv.haloMat.color.copy(subduedGate ? mutedBrass : locked ? _amber : pv.def.isEscape ? pv.baseColor : _emerald);
    pv.haloMat.opacity = subduedGate ? 0.28 + pulse * 0.08 : locked ? 0.45 + pulse * 0.2 : 0.65 + pulse * 0.35;
    pv.halo.scale.setScalar(1.9 + pulse * 0.25);
    pv.chevron.visible = !ctx.isTitle && !subduedGate;
    pv.chevron.rotation.y = billboardYaw;
    pv.chevron.position.y = Math.sin(t * 2.0 + pv.phase) * 0.12;
    pv.chevronMat.emissive.copy(locked ? _amber : pv.baseColor);
    pv.chevronMat.color.copy(locked ? _amber : pv.baseColor);
    pv.chevronMat.emissiveIntensity = locked ? 0.9 : 1.6 + pulse * 0.8;
  }

  // Interactables
  for (const iv of fv.interactables) {
    const spent = isInteractableSpent(iv.def, ctx);
    iv.glint.visible = !spent;
    iv.glint.rotation.y = t * 1.8 + iv.phase;
    iv.glint.position.y = iv.glintY + Math.sin(t * 2.2 + iv.phase) * 0.08;
    iv.haloMat.opacity = spent ? 0.12 : 0.4 + 0.25 * Math.sin(t * 2.6 + iv.phase);
    if (iv.spinner) iv.spinner.rotation.y += ctx.dt * (iv.def.propStyle === 'globe' ? 0.35 : 1.1);
    if (iv.pickup) {
      const taken = (iv.def.itemId && ctx.inventory.has(iv.def.itemId)) || (iv.def.kind === 'coin_stash' && ctx.used.has(iv.def.id)) || (iv.def.propStyle === 'astrolabe_core' && !!ctx.flags.has_ledger);
      iv.pickup.visible = !taken;
      if (iv.def.propStyle === 'key_pickup') iv.pickup.position.y = 1.2 + Math.sin(t * 2 + iv.phase) * 0.06;
      if (iv.def.propStyle === 'astrolabe_core') {
        const unlocked = !!ctx.flags.astrolabe_unlocked;
        iv.pickup.position.y = 1.55 + (unlocked ? Math.sin(t * 1.5) * 0.08 : 0);
      }
    }
    if (iv.valveWheel) {
      const goal = spent ? Math.PI * 3 : 0;
      iv.valveWheel.rotation.z += (goal - iv.valveWheel.rotation.z) * (1 - Math.exp(-ctx.dt * 1.4));
      iv.statusMat?.emissive.set(spent ? '#3ee08f' : '#ff5a3a');
      iv.statusMat?.color.set(spent ? '#3ee08f' : '#ff5a3a');
    }
    if (iv.safeDoor) {
      const open = !!ctx.flags.safe_opened;
      const goal = open ? -1.9 : 0;
      iv.safeDoor.rotation.y += (goal - iv.safeDoor.rotation.y) * (1 - Math.exp(-ctx.dt * 2));
    }
    if (iv.lever) {
      const cut = !!ctx.flags.radio_sabotaged || spent;
      const goal = cut ? Math.PI * 0.8 : 0.15;
      iv.lever.rotation.x += (goal - iv.lever.rotation.x) * (1 - Math.exp(-ctx.dt * 4));
      if (iv.statusMat) {
        iv.statusMat.emissive.set(cut ? '#e5484d' : '#48d6e8');
        iv.statusMat.color.set(cut ? '#e5484d' : '#48d6e8');
        iv.statusMat.emissiveIntensity = cut ? 1.2 + Math.sin(t * 3) * 0.4 : 2.0;
      }
      iv.sparks?.forEach((sp, k) => {
        const flick = Math.max(0, Math.sin(t * (17 + k * 5.3) + k * 2.1) * Math.sin(t * (7.1 + k)));
        sp.visible = !cut && flick > 0.35;
        sp.scale.setScalar(0.12 + flick * 0.3);
      });
    }
    if (iv.slotGear) {
      const filled = spent || !!ctx.flags.belfry_hatch_open;
      iv.slotGear.visible = filled;
      if (filled) iv.slotGear.rotation.z += ctx.dt * 1.2;
      if (iv.statusMat) {
        iv.statusMat.emissiveIntensity = filled ? 2.2 : 0.6 + 0.5 * Math.sin(t * 3);
      }
    }
    if (iv.dial) {
      const solved = !!ctx.flags.astrolabe_unlocked;
      iv.dial.parent!.rotation.y = solved ? (240 * Math.PI) / 180 : Math.sin(t * 0.3) * 0.6;
      if (iv.statusMat) {
        iv.statusMat.emissive.set(solved ? '#3ee08f' : '#48d6e8');
        iv.statusMat.emissiveIntensity = solved ? 2.2 : 1.0 + Math.sin(t * 2.4) * 0.3;
      }
    }
  }
}

/**
 * Lowers walls that would hide the focus point (iso cutaway), and keeps camera-facing
 * outer walls permanently trimmed so the diorama reads clearly.
 */
export function updateWallCutaway(
  fv: FloorVisual,
  focus: Vec2 | null,
  camDir: Vec2,
  elevationRad: number,
  dt: number,
  instant = false,
): void {
  const tanE = Math.tan(elevationRad);
  const k = instant ? 1 : 1 - Math.exp(-dt / 0.12);
  for (const wall of fv.walls) {
    let goal = 0;
    const wcx = (wall.minX + wall.maxX) / 2;
    const wcz = (wall.minZ + wall.maxZ) / 2;
    if (wall.outer && (wcx - MAP_CENTER.x) * camDir.x + (wcz - MAP_CENTER.z) * camDir.z > 2) goal = 0.62;
    if (focus && wall.height > 0.9) {
      const L = (wall.height + 0.4) / Math.max(0.2, tanE) + 0.8;
      outer: for (let s = 0; s <= L; s += 0.35) {
        for (const lat of [-1.5, -0.75, 0, 0.75, 1.5]) {
          const px = focus.x + camDir.x * s - camDir.z * lat;
          const pz = focus.z + camDir.z * s + camDir.x * lat;
          if (px >= wall.minX - 0.15 && px <= wall.maxX + 0.15 && pz >= wall.minZ - 0.15 && pz <= wall.maxZ + 0.15) {
            goal = 1;
            break outer;
          }
        }
      }
    }
    wall.cut += (goal - wall.cut) * k;
    const minH = Math.min(wall.height, 0.5);
    const hScale = 1 - wall.cut * (1 - minH / wall.height);
    wall.pivot.scale.y = hScale;
  }
}

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------

function coatLathe(points: Array<[number, number]>, segments = 18): THREE.LatheGeometry {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

export interface PlayerRig {
  root: THREE.Group;
  body: THREE.Group;
  legL: THREE.Object3D;
  legR: THREE.Object3D;
  armL: THREE.Object3D;
  armR: THREE.Object3D;
  ringSolid: THREE.Mesh;
  ringDashed: THREE.Mesh;
  ringNoise: THREE.Mesh;
  ringSolidMat: THREE.MeshBasicMaterial;
  ringDashedMat: THREE.MeshBasicMaterial;
  ringNoiseMat: THREE.MeshBasicMaterial;
  crouch: number;
  update(player: PlayerState, dt: number, time: number): void;
}

function limb(geo: THREE.BufferGeometry, mat: THREE.Material, length: number, radius: number): THREE.Group {
  const pivot = new THREE.Group();
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(radius, length, radius);
  m.position.y = -length / 2;
  m.castShadow = true;
  pivot.add(m);
  return pivot;
}

export function buildPlayerRig(lib: MaterialLibrary): PlayerRig {
  const cm = commonMats(lib);
  const root = new THREE.Group();
  root.name = 'player';
  const body = new THREE.Group();
  root.add(body);
  const trenchTan = lib.std('playerCoat', { color: '#c9b28a', roughness: 0.72, metalness: 0.04, emissive: '#3a2d1b', emissiveIntensity: 0.28 });
  const trousersDark = lib.std('playerCoatDark', { color: '#2b211a', roughness: 0.82 });
  const beltLeather = lib.std('playerBelt', { color: '#3b2618', roughness: 0.65 });
  const amber = lib.std('playerScarf', { color: '#e88b2d', roughness: 0.55, emissive: '#944a0c', emissiveIntensity: 0.6 });
  const hatMat = lib.std('playerHat', { color: '#2a221d', roughness: 0.68, emissive: '#14100d', emissiveIntensity: 0.2 });
  const ivoryBand = lib.std('playerHatBand', { color: '#f4ebd6', roughness: 0.45, emissive: '#786c52', emissiveIntensity: 0.42 });
  const limbGeo = lib.geo('limbCyl', () => new THREE.CylinderGeometry(1, 0.85, 1, 8));

  const legL = limb(limbGeo, trousersDark, 0.5, 0.075);
  legL.position.set(-0.1, 0.5, 0);
  const legR = limb(limbGeo, trousersDark, 0.5, 0.075);
  legR.position.set(0.1, 0.5, 0);
  body.add(legL, legR);
  const coat = new THREE.Mesh(
    lib.geo('playerCoatLathe', () =>
      coatLathe([
        [0.0, 0.42],
        [0.31, 0.42],
        [0.28, 0.66],
        [0.23, 0.98],
        [0.25, 1.22],
        [0.27, 1.36],
        [0.15, 1.46],
        [0.0, 1.47],
      ]),
    ),
    trenchTan,
  );
  coat.castShadow = true;
  body.add(coat);
  // Coat front split and belt
  const belt = new THREE.Mesh(lib.geo('beltTorus', () => new THREE.TorusGeometry(0.235, 0.03, 6, 20).rotateX(Math.PI / 2)), beltLeather);
  belt.position.y = 0.98;
  body.add(belt);
  const buckle = new THREE.Mesh(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), cm.gold);
  buckle.scale.set(0.07, 0.05, 0.02);
  buckle.position.set(0, 0.98, 0.25);
  body.add(buckle);
  // Popped collar
  const collar = new THREE.Mesh(lib.geo('collar', () => new THREE.CylinderGeometry(0.19, 0.15, 0.16, 14, 1, true)), lib.std('playerCollar', { color: '#dcc8a4', roughness: 0.72, emissive: '#3a2d1b', emissiveIntensity: 0.25, side: THREE.DoubleSide }));
  collar.position.y = 1.5;
  body.add(collar);
  // Burnt-amber scarf: wrap + trailing tail on the chest
  const scarf = new THREE.Mesh(lib.geo('scarfTorus', () => new THREE.TorusGeometry(0.13, 0.05, 8, 18).rotateX(Math.PI / 2)), amber);
  scarf.position.y = 1.46;
  body.add(scarf);
  const tail = new THREE.Mesh(lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1)), amber);
  tail.scale.set(0.09, 0.34, 0.03);
  tail.position.set(0.07, 1.27, 0.24);
  tail.rotation.set(0.12, 0, 0.1);
  body.add(tail);
  // Head & fedora
  const head = new THREE.Mesh(lib.geo('head', () => new THREE.SphereGeometry(0.13, 16, 12)), cm.skin);
  head.position.y = 1.62;
  head.castShadow = true;
  body.add(head);
  const brim = new THREE.Mesh(lib.geo('fedoraBrim', () => new THREE.CylinderGeometry(0.31, 0.31, 0.022, 28)), hatMat);
  brim.position.y = 1.7;
  brim.rotation.x = 0.06;
  brim.castShadow = true;
  body.add(brim);
  const crown = new THREE.Mesh(lib.geo('fedoraCrown', () => new THREE.CylinderGeometry(0.12, 0.165, 0.12, 18)), hatMat);
  crown.position.y = 1.77;
  body.add(crown);
  const band = new THREE.Mesh(lib.geo('fedoraBand', () => new THREE.CylinderGeometry(0.162, 0.168, 0.04, 18, 1, true)), ivoryBand);
  band.position.y = 1.73;
  body.add(band);
  // Arms
  const armL = limb(limbGeo, trenchTan, 0.56, 0.07);
  armL.position.set(-0.28, 1.36, 0);
  armL.rotation.z = -0.12;
  const armR = limb(limbGeo, trenchTan, 0.56, 0.07);
  armR.position.set(0.28, 1.36, 0);
  armR.rotation.z = 0.12;
  body.add(armL, armR);

  // Subtle luminous warm ground halo so player stands out unmistakably in deep shadows
  const playerHaloMat = lib.own(new THREE.MeshBasicMaterial({
    color: '#ffe2b0',
    map: lib.textures.get('glow'),
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  const playerHalo = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), playerHaloMat);
  playerHalo.position.y = 0.055;
  playerHalo.scale.setScalar(1.45);
  playerHalo.renderOrder = 7;
  root.add(playerHalo);

  // Stealth rings
  const ringSolidMat = lib.own(new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.8, depthWrite: false }));
  const ringDashedMat = lib.own(new THREE.MeshBasicMaterial({ color: '#6b7cff', transparent: true, opacity: 0.85, depthWrite: false }));
  const ringNoiseMat = lib.own(new THREE.MeshBasicMaterial({ color: '#f2ead8', map: lib.textures.get('ring_soft'), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  const ringSolid = new THREE.Mesh(lib.geo('playerRingSolid', () => flatRing(0.54, 0.6, 64)), ringSolidMat);
  ringSolid.position.y = 0.07;
  ringSolid.renderOrder = 8;
  const ringDashed = new THREE.Mesh(lib.geo('playerRingDashed', () => dashedRingGeometry(0.42, 0.47, 14)), ringDashedMat);
  ringDashed.position.y = 0.07;
  ringDashed.renderOrder = 8;
  const ringNoise = new THREE.Mesh(lib.geo('flatUnit', () => flatPlane(1, 1)), ringNoiseMat);
  ringNoise.position.y = 0.06;
  ringNoise.renderOrder = 7;
  root.add(ringSolid, ringDashed, ringNoise);

  const shadowCol = new THREE.Color('#5b6cff');
  const litCol = new THREE.Color('#ffb347');
  const rig: PlayerRig = {
    root,
    body,
    legL,
    legR,
    armL,
    armR,
    ringSolid,
    ringDashed,
    ringNoise,
    ringSolidMat,
    ringDashedMat,
    ringNoiseMat,
    crouch: 0,
    update(player, dt, time) {
      const k = 1 - Math.exp(-dt / 0.09);
      rig.crouch += ((player.crouching ? 1 : 0) - rig.crouch) * k;
      const c = rig.crouch;
      root.position.x = player.pos.x;
      root.position.z = player.pos.z;
      root.rotation.y = facingToYaw(player.facingRad);
      body.scale.set(1 + c * 0.06, 1 - c * 0.28, 1 + c * 0.06);
      body.rotation.x = c * 0.26;
      const move = player.moving ? 1 : 0;
      const ph = player.walkPhase;
      const swing = Math.sin(ph) * 0.55 * move * (1 - c * 0.4);
      legL.rotation.x = swing;
      legR.rotation.x = -swing;
      armL.rotation.x = -swing * 0.8;
      armR.rotation.x = swing * 0.8;
      body.position.y = Math.abs(Math.sin(ph)) * 0.035 * move;
      // Exposure tint: shadow → indigo, lit → amber
      const lit = THREE.MathUtils.clamp((player.lightLevel - 0.2) / 0.6, 0, 1);
      ringSolidMat.color.copy(shadowCol).lerp(litCol, lit);
      ringDashedMat.color.copy(shadowCol).lerp(litCol, lit);
      ringSolid.visible = c < 0.5;
      ringDashed.visible = c >= 0.5;
      ringSolidMat.opacity = 0.55 + lit * 0.35;
      ringDashedMat.opacity = 0.6 + lit * 0.3;
      ringDashed.rotation.y = time * 0.6;
      const noise = THREE.MathUtils.clamp(player.noiseLevel, 0, 1);
      const pulse = (time * 1.6) % 1;
      ringNoise.scale.setScalar(1.2 + pulse * (1.5 + noise * 4));
      ringNoiseMat.opacity = noise * (1 - pulse) * 0.55;
      ringNoiseMat.color.set(player.onCreakyFloor ? '#ffb347' : '#f2ead8');
    },
  };
  return rig;
}

export interface EnemyRig {
  archetype: EnemyArchetype;
  root: THREE.Group;
  body: THREE.Group;
  legs: THREE.Object3D[];
  knees: THREE.Object3D[];
  arms: THREE.Object3D[];
  lantern?: THREE.Object3D;
  lightAnchor: THREE.Object3D | null;
  lightColor: THREE.Color;
  lightIntensity: number;
  spotAnchor: THREE.Object3D | null;
  glowMat: THREE.MeshStandardMaterial | null;
  chime?: THREE.Object3D;
  headHeight: number;
  lastPos: Vec2 | null;
  speed: number;
  update(enemy: EnemyState, dt: number, time: number): void;
}

export function buildEnemyRig(archetype: EnemyArchetype, lib: MaterialLibrary): EnemyRig {
  const cm = commonMats(lib);
  const root = new THREE.Group();
  root.name = `enemy-${archetype}`;
  const body = new THREE.Group();
  root.add(body);
  const limbGeo = lib.geo('limbCyl', () => new THREE.CylinderGeometry(1, 0.85, 1, 8));
  const box = lib.geo('box1', () => new THREE.BoxGeometry(1, 1, 1));
  const sphere = lib.geo('sphere12', () => new THREE.SphereGeometry(1, 12, 9));
  const legs: THREE.Object3D[] = [];
  const knees: THREE.Object3D[] = [];
  const arms: THREE.Object3D[] = [];
  const rig: EnemyRig = {
    archetype,
    root,
    body,
    legs,
    knees,
    arms,
    lightAnchor: null,
    lightColor: new THREE.Color('#ffb04a'),
    lightIntensity: 0,
    spotAnchor: null,
    glowMat: null,
    headHeight: 1.9,
    lastPos: null,
    speed: 0,
    update: () => undefined,
  };
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  const humanoid = (coatColor: string, coatPts: Array<[number, number]>, key: string, scale = 1) => {
    const coatMat = lib.std(`coat:${key}`, { color: coatColor, roughness: 0.8 });
    const legMat = lib.std(`legs:${key}`, { color: new THREE.Color(coatColor).multiplyScalar(0.55).getStyle(), roughness: 0.85 });
    const legL = limb(limbGeo, legMat, 0.5, 0.075);
    legL.position.set(-0.1, 0.5, 0);
    const legR = limb(limbGeo, legMat, 0.5, 0.075);
    legR.position.set(0.1, 0.5, 0);
    body.add(legL, legR);
    legs.push(legL, legR);
    mesh(lib.geo(`coatLathe:${key}`, () => coatLathe(coatPts)), coatMat, body, 0, 0, 0);
    const head = mesh(lib.geo('head', () => new THREE.SphereGeometry(0.13, 16, 12)), cm.skin, body, 0, 1.62, 0);
    head.castShadow = true;
    const armL = limb(limbGeo, coatMat, 0.56, 0.07);
    armL.position.set(-0.28, 1.36, 0);
    armL.rotation.z = -0.1;
    const armR = limb(limbGeo, coatMat, 0.56, 0.07);
    armR.position.set(0.28, 1.36, 0);
    armR.rotation.z = 0.1;
    body.add(armL, armR);
    arms.push(armL, armR);
    body.scale.setScalar(scale);
    return { coatMat, armL, armR };
  };

  switch (archetype) {
    case 'watchman': {
      const { armR } = humanoid('#3a3128', [
        [0, 0.36],
        [0.32, 0.36],
        [0.29, 0.62],
        [0.25, 0.98],
        [0.27, 1.25],
        [0.28, 1.36],
        [0.14, 1.47],
        [0, 1.48],
      ], 'watchman');
      for (let k = 0; k < 3; k++) mesh(sphere, cm.brass, body, 0, 1.2 - k * 0.16, 0.25 + k * 0.004, 0.022, 0.022, 0.022);
      const capMat = lib.std('watchCap', { color: '#1a2238', roughness: 0.6 });
      mesh(lib.geo('capCrown', () => new THREE.CylinderGeometry(0.16, 0.14, 0.11, 16)), capMat, body, 0, 1.76, 0);
      mesh(box, lib.std('visorBlack', { color: '#0a0a0c', roughness: 0.3 }), body, 0, 1.71, 0.14, 0.24, 0.02, 0.14, 0.25);
      mesh(lib.geo('capBand', () => new THREE.CylinderGeometry(0.162, 0.162, 0.03, 16, 1, true)), cm.gold, body, 0, 1.725, 0);
      // Arm held forward with a swinging oil lantern
      armR.rotation.x = -1.05;
      const lanternPivot = new THREE.Group();
      lanternPivot.position.set(0, -0.56, 0);
      armR.add(lanternPivot);
      const lantern = new THREE.Group();
      lanternPivot.add(lantern);
      mesh(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.ironDark, lantern, 0, -0.06, 0, 0.008, 0.12, 0.008);
      mesh(lib.geo('cone6', () => new THREE.ConeGeometry(1, 1, 6)), cm.brass, lantern, 0, -0.15, 0, 0.09, 0.08, 0.09);
      const glass = mesh(lib.geo('lanternGlassW', () => new THREE.CylinderGeometry(0.075, 0.075, 0.18, 8)), lib.std('watchLantern', { color: '#ffd28a', emissive: '#ffa040', emissiveIntensity: 3.2 }), lantern, 0, -0.28, 0);
      glass.castShadow = false;
      mesh(lib.geo('cyl10', () => new THREE.CylinderGeometry(1, 1, 1, 10)), cm.brass, lantern, 0, -0.39, 0, 0.09, 0.03, 0.09);
      rig.lantern = lanternPivot;
      rig.lightAnchor = glass;
      rig.lightColor.set('#ffa848');
      rig.lightIntensity = 1;
      rig.headHeight = 1.95;
      break;
    }
    case 'signal_officer': {
      humanoid('#3a4a63', [
        [0, 0.4],
        [0.29, 0.4],
        [0.26, 0.66],
        [0.23, 0.98],
        [0.26, 1.25],
        [0.27, 1.36],
        [0.14, 1.47],
        [0, 1.48],
      ], 'signal');
      const kepiMat = lib.std('kepi', { color: '#3e5274', roughness: 0.55 });
      mesh(lib.geo('kepi', () => new THREE.CylinderGeometry(0.12, 0.145, 0.26, 16)), kepiMat, body, 0, 1.84, -0.01, 1, 1, 1, -0.12);
      mesh(box, lib.std('visorBlack', { color: '#0a0a0c', roughness: 0.3 }), body, 0, 1.72, 0.13, 0.22, 0.02, 0.12, 0.3);
      mesh(box, cm.gold, body, 0, 1.84, 0.135, 0.06, 0.07, 0.01, -0.12);
      // Transceiver backpack
      mesh(box, lib.std('packLeather', { color: '#3a2a1a', roughness: 0.8 }), body, 0, 1.12, -0.3, 0.38, 0.46, 0.2);
      mesh(box, cm.brass, body, 0, 1.36, -0.3, 0.4, 0.04, 0.22);
      mesh(lib.geo('cyl24', () => new THREE.CylinderGeometry(1, 1, 1, 24)), cm.paper, body, 0.1, 1.18, -0.405, 0.06, 0.02, 0.06, Math.PI / 2);
      const coilMat = lib.std('packCoil', { color: '#48d6e8', emissive: '#48d6e8', emissiveIntensity: 2.2 });
      for (const s of [-1, 1]) mesh(lib.geo('coil', () => new THREE.TorusGeometry(0.07, 0.03, 6, 14)), coilMat, body, s * 0.21, 1.05, -0.3, 0.9, 0.9, 0.9, 0, Math.PI / 2);
      mesh(lib.geo('cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6)), cm.brass, body, 0.12, 1.85, -0.34, 0.012, 1.0, 0.012);
      const tipMat = lib.own(new THREE.MeshStandardMaterial({ color: '#9ff4ff', emissive: '#48d6e8', emissiveIntensity: 3 }));
      mesh(sphere, tipMat, body, 0.12, 2.37, -0.34, 0.05, 0.05, 0.05);
      rig.glowMat = tipMat;
      rig.headHeight = 2.15;
      break;
    }
    case 'clockwork_hound': {
      const brass = cm.brass;
      const copper = cm.copper;
      const iceRim = lib.std('houndIceRim', {
        color: '#b8f3ff',
        emissive: '#6ad8f0',
        emissiveIntensity: 1.5,
        metalness: 0.75,
        roughness: 0.22,
      });
      mesh(lib.geo('houndBody', () => new THREE.CapsuleGeometry(0.2, 0.55, 6, 12).rotateX(Math.PI / 2)), brass, body, 0, 0.62, 0);
      for (const t of [-0.22, 0, 0.22]) mesh(lib.geo('houndBand', () => new THREE.TorusGeometry(0.205, 0.022, 6, 20)), t === 0 ? iceRim : copper, body, 0, 0.62, t);
      // Cool ice-cyan metallic spine rim & flank accent strips for high contrast on warm B1 boiler grates
      mesh(box, iceRim, body, 0, 0.825, 0, 0.055, 0.032, 0.58);
      for (let k = 0; k < 8; k++) mesh(sphere, cm.ironDark, body, Math.cos((k / 8) * Math.PI) * 0.2 * (k % 2 ? 1 : -1), 0.7, -0.3 + k * 0.08, 0.018, 0.018, 0.018);
      // Head + snout
      const head = new THREE.Group();
      head.position.set(0, 0.8, 0.45);
      body.add(head);
      mesh(box, brass, head, 0, 0, 0, 0.26, 0.22, 0.26);
      mesh(box, iceRim, head, 0, 0.115, 0, 0.275, 0.024, 0.275);
      mesh(box, copper, head, 0, -0.04, 0.17, 0.16, 0.12, 0.16);
      mesh(lib.geo('cone6', () => new THREE.ConeGeometry(1, 1, 6)), copper, head, -0.09, 0.16, -0.04, 0.05, 0.14, 0.05);
      mesh(lib.geo('cone6', () => new THREE.ConeGeometry(1, 1, 6)), copper, head, 0.09, 0.16, -0.04, 0.05, 0.14, 0.05);
      const eyeMat = lib.own(new THREE.MeshStandardMaterial({ color: '#ff4a4a', emissive: '#ff2020', emissiveIntensity: 3.2 }));
      const opticRingGeo = lib.geo('houndOpticRing', () => new THREE.TorusGeometry(0.052, 0.013, 8, 18));
      for (const sx of [-0.07, 0.07]) {
        mesh(sphere, eyeMat, head, sx, 0.04, 0.135, 0.035, 0.035, 0.035);
        mesh(opticRingGeo, iceRim, head, sx, 0.04, 0.138);
      }
      rig.glowMat = eyeMat;
      // Articulated legs
      const upper = lib.geo('limbCyl', () => new THREE.CylinderGeometry(1, 0.85, 1, 8));
      for (const [lx, lz] of [[-0.16, 0.28], [0.16, 0.28], [-0.16, -0.28], [0.16, -0.28]] as Array<[number, number]>) {
        const hip = new THREE.Group();
        hip.position.set(lx, 0.6, lz);
        const thigh = new THREE.Mesh(upper, brass);
        thigh.scale.set(0.045, 0.3, 0.045);
        thigh.position.y = -0.15;
        thigh.castShadow = true;
        hip.add(thigh);
        const knee = new THREE.Group();
        knee.position.y = -0.3;
        hip.add(knee);
        mesh(sphere, copper, knee, 0, 0, 0, 0.05, 0.05, 0.05);
        const shin = new THREE.Mesh(upper, cm.ironDark);
        shin.scale.set(0.035, 0.28, 0.035);
        shin.position.y = -0.14;
        knee.add(shin);
        mesh(box, copper, knee, 0, -0.28, 0.03, 0.07, 0.03, 0.1);
        body.add(hip);
        legs.push(hip);
        knees.push(knee);
      }
      // Copper chime ring on the back
      const chime = new THREE.Group();
      chime.position.set(0, 0.95, -0.08);
      mesh(lib.geo('cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6)), copper, chime, 0, -0.08, 0, 0.015, 0.16, 0.015);
      mesh(lib.geo('chime', () => new THREE.TorusGeometry(0.13, 0.022, 8, 24)), copper, chime, 0, 0.08, 0);
      body.add(chime);
      rig.chime = chime;
      // Tail
      mesh(lib.geo('cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6)), brass, body, 0, 0.78, -0.5, 0.02, 0.3, 0.02, -0.8);
      mesh(sphere, copper, body, 0, 0.9, -0.62, 0.04, 0.04, 0.04);
      rig.headHeight = 1.25;
      break;
    }
    case 'sentinel': {
      const { armR } = humanoid('#121216', [
        [0, 0.18],
        [0.36, 0.18],
        [0.32, 0.5],
        [0.26, 0.96],
        [0.29, 1.24],
        [0.31, 1.38],
        [0.15, 1.48],
        [0, 1.49],
      ], 'sentinel', 1.14);
      // Gilded epaulettes with fringe
      for (const s of [-1, 1]) {
        mesh(box, cm.gold, body, s * 0.25, 1.4, 0, 0.16, 0.04, 0.16);
        for (let k = 0; k < 4; k++) mesh(lib.geo('cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6)), cm.gold, body, s * (0.3 + 0.0), 1.34, -0.06 + k * 0.04, 0.01, 0.08, 0.01);
      }
      for (let k = 0; k < 4; k++) {
        mesh(sphere, cm.gold, body, -0.07, 1.22 - k * 0.14, 0.255, 0.02, 0.02, 0.02);
        mesh(sphere, cm.gold, body, 0.07, 1.22 - k * 0.14, 0.255, 0.02, 0.02, 0.02);
      }
      mesh(lib.geo('beltTorus', () => new THREE.TorusGeometry(0.235, 0.03, 6, 20).rotateX(Math.PI / 2)), lib.std('sentBelt', { color: '#2a1a10' }), body, 0, 0.96, 0, 1.12, 1, 1.12);
      mesh(box, cm.gold, body, 0, 0.96, 0.27, 0.08, 0.06, 0.02);
      const capMat = lib.std('sentCap', { color: '#0e0e12', roughness: 0.45 });
      mesh(lib.geo('sentCapCrown', () => new THREE.CylinderGeometry(0.2, 0.15, 0.13, 18)), capMat, body, 0, 1.8, 0);
      mesh(lib.geo('sentBrim', () => new THREE.CylinderGeometry(0.27, 0.27, 0.02, 20)), capMat, body, 0, 1.73, 0.03);
      mesh(lib.geo('capBand', () => new THREE.CylinderGeometry(0.162, 0.162, 0.03, 16, 1, true)), cm.gold, body, 0, 1.76, 0, 1.0, 1, 1.0);
      mesh(box, cm.gold, body, 0, 1.8, 0.18, 0.07, 0.06, 0.01);
      // Brass arc-spotlight held forward
      armR.rotation.x = -1.35;
      const lamp = new THREE.Group();
      lamp.position.set(0, -0.56, 0.02);
      lamp.rotation.x = 1.35;
      armR.add(lamp);
      mesh(lib.geo('arcLamp', () => new THREE.CylinderGeometry(0.11, 0.08, 0.3, 14).rotateX(Math.PI / 2)), cm.brass, lamp, 0, 0, 0.08);
      const lens = mesh(lib.geo('lensDisc', () => new THREE.CircleGeometry(0.19, 24)), lib.std('arcLens', { color: '#ffffff', emissive: '#e8f4ff', emissiveIntensity: 4 }), lamp, 0, 0, 0.235, 0.55, 0.55, 1);
      lens.castShadow = false;
      const anchor = new THREE.Object3D();
      anchor.position.z = 0.3;
      lamp.add(anchor);
      rig.spotAnchor = anchor;
      rig.lightColor.set('#e8f2ff');
      rig.headHeight = 2.35;
      break;
    }
  }

  const baseArmZ = arms.map((a) => a.rotation.x);
  rig.update = (enemy, dt, time) => {
    root.position.set(enemy.pos.x, root.position.y, enemy.pos.z);
    root.rotation.y = facingToYaw(enemy.facingRad);
    if (rig.lastPos && dt > 0) {
      const v = Math.hypot(enemy.pos.x - rig.lastPos.x, enemy.pos.z - rig.lastPos.z) / dt;
      rig.speed += (Math.min(v, 5) - rig.speed) * (1 - Math.exp(-dt / 0.15));
    }
    rig.lastPos = { x: enemy.pos.x, z: enemy.pos.z };
    const move = THREE.MathUtils.clamp(rig.speed / 1.6, 0, 1);
    const ph = enemy.walkPhase;
    const alarmed = enemy.alertStage === 'alarmed' || enemy.alertStage === 'caught';
    if (archetype === 'clockwork_hound') {
      const offsets = [0, Math.PI, Math.PI, 0];
      legs.forEach((leg, i) => {
        const s = Math.sin(ph * 1.2 + offsets[i]);
        leg.rotation.x = s * 0.55 * move;
        knees[i].rotation.x = Math.max(0, -s) * 0.7 * move + 0.08;
      });
      body.position.y = Math.abs(Math.sin(ph * 1.2)) * 0.03 * move;
      if (rig.chime) rig.chime.rotation.z = Math.sin(time * (alarmed ? 22 : 3)) * (alarmed ? 0.35 : 0.08);
      if (rig.glowMat) rig.glowMat.emissiveIntensity = alarmed ? 4 + Math.sin(time * 18) * 1.5 : 2.6 + Math.sin(time * 2) * 0.4;
    } else {
      const swing = Math.sin(ph) * 0.5 * move;
      if (legs[0]) legs[0].rotation.x = swing;
      if (legs[1]) legs[1].rotation.x = -swing;
      if (arms[0]) arms[0].rotation.x = baseArmZ[0] - swing * 0.7;
      if (arms[1] && archetype !== 'watchman' && archetype !== 'sentinel') arms[1].rotation.x = baseArmZ[1] + swing * 0.7;
      body.position.y = Math.abs(Math.sin(ph)) * 0.03 * move;
      if (rig.lantern) {
        rig.lantern.rotation.x = 1.05 + Math.sin(ph * 2 + 0.6) * 0.22 * move + Math.sin(time * 1.3) * 0.05;
        rig.lantern.rotation.z = Math.sin(time * 0.9) * 0.06;
      }
      if (archetype === 'signal_officer' && rig.glowMat) {
        const rate = alarmed ? 12 : 3;
        rig.glowMat.emissiveIntensity = 1.8 + (0.5 + 0.5 * Math.sin(time * rate)) * 3;
      }
    }
  };
  return rig;
}
