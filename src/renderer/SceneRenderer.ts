import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ENEMY_SPECS, FLOOR_HEIGHT, FLOOR_IDS, WORLD_DEPTH, WORLD_WIDTH } from '../engine/constants';
import { FLOORS, PORTALS, getBeaconAngle, getFloor, getPortalsOnFloor } from '../engine/worldData';
import type { EnemyState, FloorDef, FloorId, GameState, Vec2 } from '../types/game';
import { TextureLibrary } from './proceduralTextures';
import {
  MaterialLibrary,
  animateFloor,
  buildEnemyRig,
  buildFloor,
  buildPlayerRig,
  updateWallCutaway,
  type EnemyRig,
  type FloorVisual,
  type PlayerRig,
} from './meshBuilders';
import {
  AetherOverlay,
  BeaconSweep,
  CoinSystem,
  CommsPulseSystem,
  PeekAperture,
  SoundRipples,
  SuspicionGauges,
  VisionConeSystem,
  aetherFloorY,
  type EnemyVisibility,
} from './effects';

export interface OffscreenThreat {
  id: string;
  angleRad: number;
  stage: 'curious' | 'alarmed' | 'approaching';
  suspicion: number;
  dist: number;
}

const BASE_FOV = 32;
const BASE_DISTANCE = 22;
const BASE_ELEVATION = THREE.MathUtils.degToRad(44);
const PEEK_RADIUS = 7.5;
const FLOOR_LIGHT_SLOTS = 8;
const GUARD_LIGHT_SLOTS = 3;
const SENTINEL_SPOT_SLOTS = 2;

interface Mood {
  sky: THREE.Color;
  ground: THREE.Color;
  fog: THREE.Color;
  hemi: number;
  moon: number;
  moonColor: THREE.Color;
}

const MOODS: Record<FloorDef['skyMood'], Mood> = {
  cavern: { sky: new THREE.Color('#2a4a5e'), ground: new THREE.Color('#06080a'), fog: new THREE.Color('#05090d'), hemi: 1.0, moon: 0.45, moonColor: new THREE.Color('#7fb4d8') },
  courtyard_night: { sky: new THREE.Color('#4a6496'), ground: new THREE.Color('#10131c'), fog: new THREE.Color('#0a0f1a'), hemi: 1.05, moon: 1.25, moonColor: new THREE.Color('#bcd4ff') },
  gallery_warm: { sky: new THREE.Color('#7a5640'), ground: new THREE.Color('#150d08'), fog: new THREE.Color('#100a07'), hemi: 0.95, moon: 0.55, moonColor: new THREE.Color('#ffd8b0') },
  belfry_brass: { sky: new THREE.Color('#6a5434'), ground: new THREE.Color('#0d0b07'), fog: new THREE.Color('#0c0a07'), hemi: 0.95, moon: 0.6, moonColor: new THREE.Color('#ffe2b0') },
  dome_starlight: { sky: new THREE.Color('#40609e'), ground: new THREE.Color('#0a0e1a'), fog: new THREE.Color('#070b16'), hemi: 1.0, moon: 1.35, moonColor: new THREE.Color('#c8dcff') },
};

const CRIMSON = new THREE.Color('#ff2a3a');
const AETHER_SKY = new THREE.Color('#1a4a6a');
const AETHER_FOG = new THREE.Color('#04121c');

function damp(current: number, goal: number, tau: number, dt: number): number {
  return current + (goal - current) * (1 - Math.exp(-dt / Math.max(1e-4, tau)));
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly container: HTMLElement;
  private readonly textures: TextureLibrary;
  private readonly lib: MaterialLibrary;
  private readonly floors: FloorVisual[] = [];
  private readonly player: PlayerRig;
  private readonly enemyRigs = new Map<string, EnemyRig>();
  private readonly enemyLayer = new THREE.Group();
  private readonly cones: VisionConeSystem;
  private readonly gauges: SuspicionGauges;
  private readonly ripples: SoundRipples;
  private readonly pulses: CommsPulseSystem;
  private readonly coins: CoinSystem;
  private readonly aether: AetherOverlay;
  private readonly aperture: PeekAperture;
  private readonly beacon: BeaconSweep | null = null;
  private readonly hemi: THREE.HemisphereLight;
  private readonly moon: THREE.DirectionalLight;
  private readonly floorLights: THREE.PointLight[] = [];
  private readonly guardLights: THREE.PointLight[] = [];
  private readonly sentinelSpots: THREE.SpotLight[] = [];
  private readonly beaconSpot: THREE.SpotLight;
  private readonly peekSpot: THREE.SpotLight;
  private readonly caughtLight: THREE.PointLight;
  private readonly playerRimLight: THREE.PointLight;
  private readonly abyss: THREE.Mesh;
  private readonly vignette: THREE.Mesh;
  private readonly vignetteMat: THREE.MeshBasicMaterial;
  private readonly fog: THREE.FogExp2;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly mood: Mood;

  private time = 0;
  private initialized = false;
  private camTarget = new THREE.Vector3(12, 0, 9);
  private camAz = Math.PI / 4;
  private camDist = 36;
  private camElev = 0.62;
  private camFov = BASE_FOV;
  private userZoom = 1.0;
  private caughtMix = 0;
  private aetherMix = 0;
  private peekMix = 0;
  private disposed = false;
  private readonly threatProj = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('aria-label', 'Meridian House 3D view');
    container.appendChild(canvas);

    this.textures = new TextureLibrary(this.renderer.capabilities.getMaxAnisotropy());
    this.lib = new MaterialLibrary(this.textures);

    // Subtle image-based reflections for brass & marble, kept low for noir contrast.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(room, 0.04);
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((mm) => mm.dispose());
      }
    });
    pmrem.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.16;

    this.mood = {
      sky: MOODS.courtyard_night.sky.clone(),
      ground: MOODS.courtyard_night.ground.clone(),
      fog: MOODS.courtyard_night.fog.clone(),
      hemi: 1,
      moon: 1,
      moonColor: MOODS.courtyard_night.moonColor.clone(),
    };
    this.scene.background = this.mood.fog.clone();
    this.fog = new THREE.FogExp2(this.mood.fog.getHex(), 0.016);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.3, 260);
    this.scene.add(this.camera);

    // --- Lights (fixed counts → no shader recompiles when floors change) -------
    this.hemi = new THREE.HemisphereLight(this.mood.sky, this.mood.ground, 1);
    this.scene.add(this.hemi);
    this.moon = new THREE.DirectionalLight('#bcd4ff', 1);
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(2048, 2048);
    const sc = this.moon.shadow.camera;
    sc.left = -17;
    sc.right = 17;
    sc.top = 17;
    sc.bottom = -17;
    sc.near = 1;
    sc.far = 60;
    this.moon.shadow.bias = -0.0004;
    this.moon.shadow.normalBias = 0.03;
    this.moon.shadow.radius = 3;
    this.scene.add(this.moon, this.moon.target);
    for (let i = 0; i < FLOOR_LIGHT_SLOTS; i++) {
      const l = new THREE.PointLight('#ffffff', 0, 10, 1.6);
      this.floorLights.push(l);
      this.scene.add(l);
    }
    for (let i = 0; i < GUARD_LIGHT_SLOTS; i++) {
      const l = new THREE.PointLight('#ffa848', 0, 6, 1.6);
      this.guardLights.push(l);
      this.scene.add(l);
    }
    for (let i = 0; i < SENTINEL_SPOT_SLOTS; i++) {
      const s = new THREE.SpotLight('#e8f2ff', 0, 13, 0.36, 0.55, 1.4);
      this.sentinelSpots.push(s);
      this.scene.add(s, s.target);
    }
    this.beaconSpot = new THREE.SpotLight('#fff0c8', 0, 24, 0.26, 0.5, 1.2);
    this.peekSpot = new THREE.SpotLight('#ffe6b0', 0, 30, 0.7, 0.7, 1.0);
    this.caughtLight = new THREE.PointLight('#ff2a3a', 0, 9, 1.4);
    this.playerRimLight = new THREE.PointLight('#ffe2b8', 2.4, 3.8, 1.5);
    this.scene.add(this.beaconSpot, this.beaconSpot.target, this.peekSpot, this.peekSpot.target, this.caughtLight, this.playerRimLight);

    // --- Abyss beneath the active floor --------------------------------------------
    const abyssMat = this.lib.basic('abyss', { color: '#121822', map: this.textures.get('glow'), transparent: true, opacity: 0.9, depthWrite: false });
    this.abyss = new THREE.Mesh(this.lib.geo('abyssPlane', () => new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2)), abyssMat);
    this.abyss.renderOrder = -1;
    this.scene.add(this.abyss);

    // --- Floors ----------------------------------------------------------------
    const floorCodes: Record<number, string> = {};
    for (const f of FLOORS) floorCodes[f.id] = f.code;
    for (const id of FLOOR_IDS) {
      const def = getFloor(id);
      const fv = buildFloor(def, {
        lib: this.lib,
        portals: getPortalsOnFloor(id),
        floorHeight: FLOOR_HEIGHT,
        floorCodes,
        worldWidth: WORLD_WIDTH,
        worldDepth: WORLD_DEPTH,
      });
      fv.group.visible = false;
      this.floors[id] = fv;
      this.scene.add(fv.group);
      if (fv.beacon && !this.beacon) {
        this.beacon = new BeaconSweep(fv.group, fv.beacon.local, fv.beacon.length, fv.beacon.color, fv.beacon.halfAngle);
      }
    }

    this.player = buildPlayerRig(this.lib);
    this.scene.add(this.player.root);
    this.enemyLayer.name = 'enemies';
    this.scene.add(this.enemyLayer);

    this.cones = new VisionConeSystem(this.scene);
    this.gauges = new SuspicionGauges(this.scene);
    this.ripples = new SoundRipples(this.scene, this.textures);
    this.pulses = new CommsPulseSystem(this.scene, this.textures);
    this.coins = new CoinSystem(this.scene, this.textures);
    this.aperture = new PeekAperture(this.scene, this.textures, '#05070c');
    this.aether = new AetherOverlay(this.scene, FLOOR_IDS.map((id) => getFloor(id)), PORTALS, this.textures, floorCodes, WORLD_WIDTH, WORLD_DEPTH);

    // --- Camera-space vignette ----------------------------------------------------
    this.vignetteMat = new THREE.MeshBasicMaterial({
      color: '#04060c',
      map: this.textures.get('vignette'),
      transparent: true,
      opacity: 0.55,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    this.lib.own(this.vignetteMat);
    this.vignette = new THREE.Mesh(this.lib.geo('vignettePlane', () => new THREE.PlaneGeometry(1, 1)), this.vignetteMat);
    this.vignette.renderOrder = 1000;
    this.vignette.frustumCulled = false;
    this.vignette.position.z = -1;
    this.camera.add(this.vignette);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(container);
    }
    this.resize();
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.fitVignette();
  }

  adjustZoom(factorDelta: number): void {
    if (!Number.isFinite(factorDelta)) return;
    this.userZoom = THREE.MathUtils.clamp(this.userZoom + factorDelta, 0.72, 1.42);
  }

  getZoom(): number {
    return this.userZoom;
  }

  getOffscreenThreats(state: GameState): OffscreenThreat[] {
    if (this.disposed || state.phase !== 'playing' || state.player.aetherActive) return [];
    const p = state.player;
    const peeking = p.peekingPortalId != null && p.peekTargetFloor != null && p.peekTargetPos != null;
    this.camera.updateMatrixWorld();
    const out: OffscreenThreat[] = [];
    for (const e of state.enemies) {
      if (e.floor !== p.floor) continue;
      const dx = p.pos.x - e.pos.x;
      const dz = p.pos.z - e.pos.z;
      const dist = Math.hypot(dx, dz);
      const facingDot = dist > 0.01 ? (dx * Math.cos(e.facingRad) + dz * Math.sin(e.facingRad)) / dist : 1;
      const approaching =
        dist <= 9.5 && (facingDot > 0.25 || e.behavior === 'investigate' || e.behavior === 'flank' || dist <= 4.5);

      const v = this.threatProj.set(e.pos.x, e.floor * FLOOR_HEIGHT + 1.1, e.pos.z).project(this.camera);
      const behind = v.z > 1;
      const sx = behind ? -v.x : v.x;
      const sy = behind ? -v.y : v.y;
      const offscreen = behind || Math.abs(v.x) > 0.88 || Math.abs(v.y) > 0.88;

      const relevant = (offscreen && (e.suspicion >= 15 || approaching)) || (peeking && (e.suspicion >= 12 || dist <= 9.5));
      if (!relevant) continue;

      const stage: OffscreenThreat['stage'] =
        e.alertStage === 'alarmed' || e.alertStage === 'caught'
          ? 'alarmed'
          : e.alertStage === 'curious' || e.suspicion >= 25
            ? 'curious'
            : 'approaching';
      out.push({
        id: e.id,
        // CSS screen coordinates: 0 = right, +π/2 = down, -π/2 = up
        angleRad: Math.atan2(-sy, sx),
        stage,
        suspicion: e.suspicion,
        dist,
      });
    }
    out.sort((a, b) => b.suspicion - a.suspicion || a.dist - b.dist);
    return out;
  }

  screenToFloorPoint(clientX: number, clientY: number, floorId: FloorId): Vec2 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floorId * FLOOR_HEIGHT);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) return null;
    return {
      x: THREE.MathUtils.clamp(hit.x, 0.5, WORLD_WIDTH - 0.5),
      z: THREE.MathUtils.clamp(hit.z, 0.5, WORLD_DEPTH - 0.5),
    };
  }

  render(state: GameState, dtSec: number): void {
    if (this.disposed) return;
    const dt = THREE.MathUtils.clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, 0.1);
    this.time += dt;
    const t = this.time;
    const p = state.player;
    const pf = p.floor;
    const peeking = p.peekingPortalId != null && p.peekTargetFloor != null && p.peekTargetPos != null;
    const peekFloor = (peeking ? p.peekTargetFloor : pf) as FloorId;
    const peekPos = peeking ? p.peekTargetPos : null;
    const aetherOn = p.aetherActive && !peeking;
    const title = state.phase === 'title';
    const caught = state.phase === 'caught';
    const catcher = caught && state.captureReport ? state.enemies.find((e) => e.id === state.captureReport!.catcherId) ?? null : null;

    this.caughtMix = damp(this.caughtMix, caught ? 1 : 0, 0.35, dt);
    this.aetherMix = damp(this.aetherMix, aetherOn ? 1 : 0, 0.18, dt);
    this.peekMix = damp(this.peekMix, peeking ? 1 : 0, 0.18, dt);

    // --- Camera goals -----------------------------------------------------------
    const goalTarget = new THREE.Vector3();
    let goalAz = Math.PI / 4 + state.cameraQuarterTurn * (Math.PI / 2);
    const aspect = this.camera.aspect;
    const portraitPull = aspect < 0.92 ? Math.min(1.85, 0.92 / Math.max(0.45, aspect)) : 1.0;
    let goalDist = BASE_DISTANCE * portraitPull * this.userZoom;
    let goalElev = BASE_ELEVATION;
    let goalFov = BASE_FOV;
    const pfY = pf * FLOOR_HEIGHT;
    if (title) {
      goalTarget.set(WORLD_WIDTH / 2, pfY, WORLD_DEPTH / 2);
      goalAz = Math.PI / 4 + t * 0.07;
      goalDist = 37 * (aspect < 0.92 ? Math.min(1.5, 0.92 / Math.max(0.45, aspect)) : 1.0);
      goalElev = THREE.MathUtils.degToRad(38);
    } else if (peeking && peekPos) {
      goalTarget.set(peekPos.x, peekFloor * FLOOR_HEIGHT + 0.4, peekPos.z);
      goalDist = BASE_DISTANCE * 0.96 * portraitPull * this.userZoom;
    } else if (aetherOn) {
      const explodedMidY = aetherFloorY(2 as FloorId, pf, true) - 0.1 * FLOOR_HEIGHT;
      goalTarget.set(WORLD_WIDTH / 2, explodedMidY, WORLD_DEPTH / 2);
      const narrowBoost = aspect < 0.9 ? Math.min(1.45, 0.9 / Math.max(0.48, aspect)) : 1.0;
      goalDist = 70 * narrowBoost;
      goalFov = 38;
      goalElev = THREE.MathUtils.degToRad(24);
    } else if (caught && catcher) {
      goalTarget.set((p.pos.x + catcher.pos.x) / 2, pfY + 0.8, (p.pos.z + catcher.pos.z) / 2);
      goalDist = BASE_DISTANCE * 0.7 * portraitPull;
      goalElev = THREE.MathUtils.degToRad(40);
    } else {
      goalTarget.set(p.pos.x, pfY + 0.6, p.pos.z);
    }

    if (!this.initialized) {
      this.camTarget.copy(goalTarget);
      this.camAz = goalAz;
      this.camDist = goalDist;
      this.camElev = goalElev;
      this.camFov = goalFov;
      this.initialized = true;
    } else {
      const targetTau = title ? 0.6 : aetherOn ? 0.16 : 0.2;
      const zoomTau = aetherOn ? 0.16 : 0.26;
      const k = 1 - Math.exp(-dt / targetTau);
      this.camTarget.lerp(goalTarget, k);
      this.camAz += wrapAngle(goalAz - this.camAz) * (1 - Math.exp(-dt / (title ? 0.5 : 0.18)));
      this.camDist = damp(this.camDist, goalDist, zoomTau, dt);
      this.camElev = damp(this.camElev, goalElev, zoomTau, dt);
      this.camFov = damp(this.camFov, goalFov, zoomTau, dt);
    }
    const horiz = Math.cos(this.camElev) * this.camDist;
    this.camera.position.set(
      this.camTarget.x + Math.cos(this.camAz) * horiz,
      this.camTarget.y + Math.sin(this.camElev) * this.camDist,
      this.camTarget.z + Math.sin(this.camAz) * horiz,
    );
    this.camera.lookAt(this.camTarget);
    if (Math.abs(this.camera.fov - this.camFov) > 0.01) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
      this.fitVignette();
    }
    const camDir: Vec2 = { x: Math.cos(this.camAz), z: Math.sin(this.camAz) };

    // --- Mood (sky, fog, hemisphere, moon) -----------------------------------------
    const activeFloorDef = getFloor(peeking ? peekFloor : pf);
    const m = MOODS[activeFloorDef.skyMood];
    const mk = 1 - Math.exp(-dt / 0.45);
    this.mood.sky.lerp(m.sky, mk);
    this.mood.ground.lerp(m.ground, mk);
    this.mood.fog.lerp(m.fog, mk);
    this.mood.moonColor.lerp(m.moonColor, mk);
    this.mood.hemi = damp(this.mood.hemi, m.hemi * (0.55 + activeFloorDef.ambientLight * 0.9), 0.45, dt);
    this.mood.moon = damp(this.mood.moon, m.moon, 0.45, dt);
    const aetherDim = THREE.MathUtils.lerp(1, 0.13, this.aetherMix);
    const sky = this.mood.sky.clone().lerp(AETHER_SKY, this.aetherMix * 0.6).lerp(CRIMSON, this.caughtMix * 0.45);
    this.hemi.color.copy(sky);
    this.hemi.groundColor.copy(this.mood.ground);
    this.hemi.intensity = this.mood.hemi * (1 - this.peekMix * 0.15) * aetherDim;
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.16, 0.02, this.aetherMix);
    const fogCol = this.mood.fog.clone().lerp(AETHER_FOG, this.aetherMix).lerp(new THREE.Color('#1a0306'), this.caughtMix * 0.6);
    this.fog.color.copy(fogCol);
    this.fog.density = THREE.MathUtils.lerp(0.016, 0.0035, Math.max(this.aetherMix, title ? 0.7 : 0));
    (this.scene.background as THREE.Color).copy(fogCol);
    const focusY = (peeking ? peekFloor : pf) * FLOOR_HEIGHT;
    const focusX = title ? WORLD_WIDTH / 2 : peekPos?.x ?? p.pos.x;
    const focusZ = title ? WORLD_DEPTH / 2 : peekPos?.z ?? p.pos.z;
    this.moon.color.copy(this.mood.moonColor);
    this.moon.intensity = this.mood.moon * (1 - this.caughtMix * 0.5) * aetherDim;
    this.moon.target.position.set(focusX, focusY, focusZ);
    this.moon.position.set(focusX - 9, focusY + 16, focusZ - 7);
    this.moon.target.updateMatrixWorld();
    this.abyss.position.set(focusX, focusY - 1.4, focusZ);
    this.abyss.visible = this.aetherMix < 0.5;

    // --- Floor visibility -------------------------------------------------------------
    const flagSets = {
      flags: p.flags,
      used: new Set(p.usedInteractables),
      clues: new Set(p.discoveredClues),
      inventory: new Set(p.inventory),
    };
    for (const fv of this.floors) {
      if (!fv) continue;
      // Keep state.player.floor solid (and dimmed via lighting) during Aether X-Ray for grounded spatial clarity
      const show = peeking ? fv.id === peekFloor : fv.id === pf;
      fv.group.visible = show;
      if (!show) continue;
      animateFloor(fv, { time: t, dt, cameraAzimuth: this.camAz, isTitle: title, ...flagSets });
      const focus = title || aetherOn ? null : peeking && peekPos ? peekPos : p.pos;
      updateWallCutaway(fv, focus, camDir, this.camElev, dt);
    }
    const beaconFloor = this.floors.find((f) => f && f.beacon);
    if (this.beacon && beaconFloor) {
      this.beacon.update(getBeaconAngle(state.clockTimeSec), beaconFloor.group.visible);
    }

    // --- Player ----------------------------------------------------------------
    this.player.root.visible = !peeking;
    this.player.root.position.y = pfY;
    this.player.update(p, dt, t);

    // --- Enemies -------------------------------------------------------------------
    const visibility = (e: EnemyState): EnemyVisibility => {
      if (aetherOn) return 'xray';
      if (peeking && peekPos) {
        if (e.floor !== peekFloor) return 'hidden';
        return Math.hypot(e.pos.x - peekPos.x, e.pos.z - peekPos.z) <= PEEK_RADIUS + 0.6 ? 'full' : 'hidden';
      }
      return e.floor === pf ? 'full' : 'hidden';
    };
    const liveIds = new Set<string>();
    for (const e of state.enemies) {
      liveIds.add(e.id);
      let rig = this.enemyRigs.get(e.id);
      if (!rig || rig.archetype !== e.archetype) {
        if (rig) this.enemyLayer.remove(rig.root);
        rig = buildEnemyRig(e.archetype, this.lib);
        this.enemyRigs.set(e.id, rig);
        this.enemyLayer.add(rig.root);
      }
      const vis = visibility(e);
      rig.root.visible = vis === 'full';
      rig.root.position.y = e.floor * FLOOR_HEIGHT;
      if (rig.root.visible) rig.update(e, dt, t);
      else rig.lastPos = null;
    }
    for (const [id, rig] of this.enemyRigs) {
      if (!liveIds.has(id)) {
        this.enemyLayer.remove(rig.root);
        this.enemyRigs.delete(id);
      }
    }
    this.enemyLayer.updateMatrixWorld(true);

    const floorY = (id: FloorId) => aetherFloorY(id, pf, aetherOn);
    // Vision cones are matched to exact effective detection range (light + crouch).
    this.cones.update(state.enemies, visibility, getFloor, p.lightLevel, p.crouching, t, floorY);
    this.gauges.update(
      state.enemies,
      (e) => !title && visibility(e) === 'full',
      (e) => (this.enemyRigs.get(e.id)?.headHeight ?? 2) + 0.15,
      this.camera,
    );
    const nearPeek = (floor: FloorId, pos: Vec2) =>
      peeking && peekPos ? floor === peekFloor && Math.hypot(pos.x - peekPos.x, pos.z - peekPos.z) <= PEEK_RADIUS + 2 : floor === pf || aetherOn;
    this.ripples.update(state.soundEvents, nearPeek, floorY);
    this.pulses.update(
      state.commsPulses,
      (cp) => (aetherOn ? true : peeking ? cp.fromFloor === peekFloor || cp.toFloor === peekFloor : cp.fromFloor === pf || cp.toFloor === pf),
      t,
      floorY,
    );
    this.coins.update(state.coins, (floor) => (peeking ? floor === peekFloor : floor === pf), t);
    const peekMask = peeking && peekPos ? { center: peekPos, radius: PEEK_RADIUS } : null;
    this.aether.update(state, aetherOn ? 'aether' : peeking ? 'ghost' : 'off', pf, t, peekMask);

    // --- Peek aperture --------------------------------------------------------------
    const peekFv = this.floors[peekFloor];
    const peekMaskY = (peekFv ? peekFv.baseY + peekFv.maxObstacleHeight : peekFloor * FLOOR_HEIGHT + 3.6) + 0.55;
    this.aperture.update(peeking, peekPos, peekMaskY, PEEK_RADIUS, dt, fogCol, aetherOn);

    // --- Dynamic lights ------------------------------------------------------------
    this.assignLights(state, peeking ? peekFloor : pf, peekPos, catcher, t, aetherDim);

    // --- Vignette -------------------------------------------------------------------
    const vColor = new THREE.Color('#04060c').lerp(new THREE.Color('#0a3a4a'), this.aetherMix * 0.8).lerp(new THREE.Color('#7a0010'), this.caughtMix);
    this.vignetteMat.color.copy(vColor);
    this.vignetteMat.opacity = 0.5 + this.peekMix * 0.25 + this.caughtMix * (0.35 + 0.08 * Math.sin(t * 4)) + this.aetherMix * 0.1;

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.cones.dispose();
    this.gauges.dispose();
    this.ripples.dispose();
    this.pulses.dispose();
    this.coins.dispose();
    this.aether.dispose();
    this.aperture.dispose();
    this.beacon?.dispose();
    // Light shadow maps
    this.scene.traverse((o) => {
      const l = o as THREE.Light;
      if ((l as THREE.Light).isLight) l.dispose();
    });
    this.lib.dispose();
    this.envTarget.dispose();
    this.scene.clear();
    this.enemyRigs.clear();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private fitVignette(): void {
    const h = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * 1.0;
    this.vignette.scale.set(h * this.camera.aspect * 1.02, h * 1.02, 1);
  }

  private assignLights(state: GameState, floorId: FloorId, peekPos: Vec2 | null, catcher: EnemyState | null, t: number, aetherDim: number): void {
    const fv = this.floors[floorId];
    const baseY = floorId * FLOOR_HEIGHT;
    const focus = peekPos ?? state.player.pos;
    const slots = fv
      ? [...fv.lights]
          .filter((l) => !peekPos || Math.hypot(l.def.x - peekPos.x, l.def.z - peekPos.z) <= PEEK_RADIUS + l.def.radius)
          .sort((a, b) => Math.hypot(a.def.x - focus.x, a.def.z - focus.z) - Math.hypot(b.def.x - focus.x, b.def.z - focus.z))
      : [];
    for (let i = 0; i < this.floorLights.length; i++) {
      const light = this.floorLights[i];
      const s = slots[i];
      if (!s || s.def.kind === 'beacon') {
        light.intensity = 0;
        continue;
      }
      const flicker = 1 + Math.sin(t * s.flickerSpeed + s.phase) * s.flickerAmount * 0.6 + Math.sin(t * s.flickerSpeed * 2.3 + s.phase * 2) * s.flickerAmount * 0.4;
      light.color.copy(s.color);
      light.intensity = s.intensity * 16 * flicker * aetherDim;
      light.distance = s.distance;
      light.position.set(s.local.x, baseY + s.local.y, s.local.z);
    }

    // Subtle warm rim light near detective so player stands out cleanly against dark shadows
    if (this.player.root.visible) {
      this.playerRimLight.position.set(state.player.pos.x + 0.45, state.player.floor * FLOOR_HEIGHT + 2.1, state.player.pos.z + 0.45);
      this.playerRimLight.intensity = 2.4 * THREE.MathUtils.lerp(1, 0.7, this.aetherMix);
    } else {
      this.playerRimLight.intensity = 0;
    }

    // Guard lanterns & sentinel arc-lamps (only for rendered rigs)
    let g = 0;
    let sp = 0;
    const tmp = new THREE.Vector3();
    for (const e of state.enemies) {
      const rig = this.enemyRigs.get(e.id);
      if (!rig || !rig.root.visible) continue;
      if (rig.lightAnchor && g < this.guardLights.length) {
        const l = this.guardLights[g++];
        rig.lightAnchor.getWorldPosition(tmp);
        l.position.copy(tmp);
        l.color.copy(rig.lightColor);
        const alarmed = e.alertStage === 'alarmed' || e.alertStage === 'caught';
        l.intensity = (alarmed ? 7 : 5) * (1 + Math.sin(t * 9 + g) * 0.05);
      }
      if (rig.spotAnchor && sp < this.sentinelSpots.length) {
        const s = this.sentinelSpots[sp++];
        rig.spotAnchor.getWorldPosition(tmp);
        s.position.copy(tmp);
        const range = ENEMY_SPECS[e.archetype].visionRange;
        s.target.position.set(e.pos.x + Math.cos(e.facingRad) * range * 0.8, e.floor * FLOOR_HEIGHT, e.pos.z + Math.sin(e.facingRad) * range * 0.8);
        s.target.updateMatrixWorld();
        s.color.set(e.alertStage === 'unaware' ? '#eef4ff' : e.alertStage === 'curious' ? '#fff0a0' : '#ff8a6a');
        s.intensity = 40;
      }
    }
    for (; g < this.guardLights.length; g++) this.guardLights[g].intensity = 0;
    for (; sp < this.sentinelSpots.length; sp++) this.sentinelSpots[sp].intensity = 0;

    // Lighthouse beacon spotlight
    const bf = this.floors.find((f) => f && f.beacon);
    if (bf && bf.beacon && bf.group.visible) {
      const a = getBeaconAngle(state.clockTimeSec);
      const o = bf.beacon.local;
      this.beaconSpot.position.set(o.x, bf.baseY + o.y, o.z);
      this.beaconSpot.target.position.set(o.x + Math.cos(a) * 10, bf.baseY, o.z + Math.sin(a) * 10);
      this.beaconSpot.target.updateMatrixWorld();
      this.beaconSpot.intensity = 90;
    } else this.beaconSpot.intensity = 0;

    // Peek spotlight from above the aperture
    if (peekPos) {
      this.peekSpot.position.set(peekPos.x, baseY + 9, peekPos.z);
      this.peekSpot.target.position.set(peekPos.x, baseY, peekPos.z);
      this.peekSpot.target.updateMatrixWorld();
      this.peekSpot.intensity = 70 * this.peekMix;
    } else this.peekSpot.intensity = 0;

    // Crimson catch light
    if (catcher && this.caughtMix > 0.01) {
      this.caughtLight.position.set(catcher.pos.x, catcher.floor * FLOOR_HEIGHT + 2.4, catcher.pos.z);
      this.caughtLight.intensity = 18 * this.caughtMix * (0.85 + 0.15 * Math.sin(t * 6));
    } else this.caughtLight.intensity = 0;
  }
}
