import * as THREE from 'three';
import { ENEMY_SPECS, FLOOR_HEIGHT } from '../engine/constants';
import { computeVisionPolygon, getEffectiveVisionRange } from '../engine/stealthAI';
import type {
  AlertStage,
  CoinToss,
  CommsChannel,
  CommsPulse,
  EnemyArchetype,
  EnemyState,
  FloorDef,
  FloorId,
  GameState,
  InteractableDef,
  PortalDef,
  SoundEvent,
  Vec2,
} from '../types/game';
import { makeLabelTexture, type TextureLibrary } from './proceduralTextures';
import { isInteractableSpent } from './meshBuilders';

/**
 * Dynamic gameplay effects: vision cones, suspicion gauges, sound ripples, comms pulses,
 * coins, the Aether Lens X-ray overlay, the lighthouse sweep and the portal-peek aperture.
 * Every system pools its meshes and buffers and owns (and disposes) its own GPU resources.
 */

type Disposable = { dispose(): void };

class ResourceBag {
  private readonly items: Disposable[] = [];
  track<T extends Disposable>(r: T): T {
    this.items.push(r);
    return r;
  }
  dispose(): void {
    for (const r of this.items) r.dispose();
    this.items.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Color language
// ---------------------------------------------------------------------------

export const CHANNEL_COLORS: Record<CommsChannel, string> = {
  voice: '#ffcf5a',
  radio: '#3fe6ff',
  acoustic_link: '#ff4a3a',
  command: '#a46bff',
};

const STAGE_COLORS: Record<AlertStage, string> = {
  unaware: '#ffd9a0',
  curious: '#ffd21f',
  alarmed: '#ff5a1f',
  caught: '#ff1f3a',
};

function coneColors(arch: EnemyArchetype, stage: AlertStage): { core: string; peri: string; outline: string } {
  if (stage !== 'unaware') return { core: STAGE_COLORS[stage], peri: STAGE_COLORS[stage], outline: arch === 'clockwork_hound' ? '#ffb4a2' : STAGE_COLORS[stage] };
  switch (arch) {
    case 'clockwork_hound':
      return { core: '#ff5252', peri: '#d8384a', outline: '#ffb4a2' };
    case 'signal_officer':
      return { core: '#ffcf7a', peri: '#5fd8ea', outline: '#7be8ff' };
    case 'sentinel':
      return { core: '#fff2d6', peri: '#ffd9a0', outline: '#fff4d6' };
    default:
      return { core: '#ffd38a', peri: '#ffe2b8', outline: '#ffdf9e' };
  }
}

const SOUND_COLORS: Record<SoundEvent['kind'], string> = {
  footstep: '#f2ead8',
  creak: '#ffb347',
  coin: '#ffd75e',
  mechanical: '#ff6b3d',
  gong: '#ff5a2a',
  whistle: '#ffe08a',
};

// ---------------------------------------------------------------------------
// Vision cones
// ---------------------------------------------------------------------------

const CONE_VERT = /* glsl */ `
  attribute float aEdge;
  attribute float aDist;
  varying float vEdge;
  varying float vDist;
  void main() {
    vEdge = aEdge;
    vDist = aDist;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CONE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uPulse;
  varying float vEdge;
  varying float vDist;
  void main() {
    float fade = 1.0 - smoothstep(0.3, 1.0, vDist);
    float rim = smoothstep(0.9, 1.0, vEdge);
    float scan = 0.82 + 0.18 * sin(vDist * 24.0 - uTime * 5.0);
    float pulse = 1.0 + uPulse * 0.55 * sin(uTime * 10.0);
    float a = uOpacity * (0.3 + 0.7 * fade) * scan * pulse + rim * uOpacity * 0.9;
    gl_FragColor = vec4(uColor * (1.0 + rim * 0.5), clamp(a, 0.0, 1.0));
  }
`;

interface FanMesh {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
  capacity: number;
}

function makeFan(capacity: number, bag: ResourceBag): FanMesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aEdge', new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aDist', new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage));
  const idx: number[] = [];
  for (let i = 1; i < capacity - 1; i++) idx.push(0, i, i + 1);
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(12, 0, 9), 200);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#ffd38a') },
      uOpacity: { value: 0.2 },
      uTime: { value: 0 },
      uPulse: { value: 0 },
    },
    vertexShader: CONE_VERT,
    fragmentShader: CONE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  bag.track(geo);
  bag.track(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  return { mesh, geo, mat, capacity };
}

function fillFan(fan: FanMesh, poly: Vec2[], y: number, range: number): void {
  const n = Math.min(poly.length, fan.capacity);
  const pos = fan.geo.getAttribute('position') as THREE.BufferAttribute;
  const edge = fan.geo.getAttribute('aEdge') as THREE.BufferAttribute;
  const dist = fan.geo.getAttribute('aDist') as THREE.BufferAttribute;
  const o = poly[0];
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    pos.setXYZ(i, p.x, y, p.z);
    edge.setX(i, i === 0 ? 0 : 1);
    dist.setX(i, i === 0 ? 0 : Math.min(1, Math.hypot(p.x - o.x, p.z - o.z) / Math.max(0.01, range)));
  }
  pos.needsUpdate = true;
  edge.needsUpdate = true;
  dist.needsUpdate = true;
  fan.geo.setDrawRange(0, Math.max(0, n - 2) * 3);
}

interface ConeLine {
  line: THREE.Line;
  geo: THREE.BufferGeometry;
  mat: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
  capacity: number;
}

function makeOutline(capacity: number, bag: ResourceBag, dashed = false): ConeLine {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
  if (dashed) {
    geo.setAttribute('lineDistance', new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage));
  }
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(12, 0, 9), 200);
  const mat = dashed
    ? new THREE.LineDashedMaterial({ color: '#ffe4b0', dashSize: 0.28, gapSize: 0.24, transparent: true, opacity: 0.24, depthWrite: false, blending: THREE.AdditiveBlending })
    : new THREE.LineBasicMaterial({ color: '#ffd38a', transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending });
  bag.track(geo);
  bag.track(mat);
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  line.renderOrder = 10;
  return { line, geo, mat, capacity };
}

function fillClosedOutline(cl: ConeLine, poly: Vec2[], y: number): void {
  const n = Math.min(poly.length, cl.capacity - 1);
  if (n < 3) {
    cl.geo.setDrawRange(0, 0);
    return;
  }
  const pos = cl.geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < n; i++) pos.setXYZ(i, poly[i].x, y, poly[i].z);
  pos.setXYZ(n, poly[0].x, y, poly[0].z);
  pos.needsUpdate = true;
  cl.geo.setDrawRange(0, n + 1);
}

function fillArcOutline(cl: ConeLine, poly: Vec2[], y: number): void {
  // Trace only the outer arc hit_0..hit_N (poly[1..n-1])
  const count = Math.min(Math.max(0, poly.length - 1), cl.capacity);
  if (count < 2) {
    cl.geo.setDrawRange(0, 0);
    return;
  }
  const pos = cl.geo.getAttribute('position') as THREE.BufferAttribute;
  const dist = cl.geo.getAttribute('lineDistance') as THREE.BufferAttribute | undefined;
  let accum = 0;
  for (let i = 0; i < count; i++) {
    const p = poly[i + 1];
    pos.setXYZ(i, p.x, y, p.z);
    if (dist) {
      if (i > 0) {
        const prev = poly[i];
        accum += Math.hypot(p.x - prev.x, p.z - prev.z);
      }
      dist.setX(i, accum);
    }
  }
  pos.needsUpdate = true;
  if (dist) dist.needsUpdate = true;
  cl.geo.setDrawRange(0, count);
}

export type EnemyVisibility = 'full' | 'xray' | 'hidden';

export class VisionConeSystem {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly cones = new Map<string, { core: FanMesh; peri: FanMesh; outline: ConeLine; maxArc: ConeLine }>();
  private static readonly PERI_RAYS = 36;
  private static readonly CORE_RAYS = 18;

  constructor(parent: THREE.Object3D) {
    this.group.name = 'vision-cones';
    parent.add(this.group);
  }

  update(
    enemies: EnemyState[],
    visibility: (e: EnemyState) => EnemyVisibility,
    getFloor: (id: FloorId) => FloorDef,
    playerLightLevel: number,
    playerCrouching: boolean,
    time: number,
    floorY: (id: FloorId) => number = (id) => id * FLOOR_HEIGHT,
  ): void {
    const seen = new Set<string>();
    for (const e of enemies) {
      const vis = visibility(e);
      let entry = this.cones.get(e.id);
      if (vis === 'hidden') {
        if (entry) {
          entry.core.mesh.visible = false;
          entry.peri.mesh.visible = false;
          entry.outline.line.visible = false;
          entry.maxArc.line.visible = false;
        }
        continue;
      }
      if (!entry) {
        entry = {
          core: makeFan(VisionConeSystem.CORE_RAYS + 2, this.bag),
          peri: makeFan(VisionConeSystem.PERI_RAYS + 2, this.bag),
          outline: makeOutline(VisionConeSystem.PERI_RAYS + 3, this.bag, false),
          maxArc: makeOutline(VisionConeSystem.PERI_RAYS + 2, this.bag, true),
        };
        this.group.add(entry.peri.mesh, entry.core.mesh, entry.outline.line, entry.maxArc.line);
        this.cones.set(e.id, entry);
      }
      seen.add(e.id);
      const spec = ENEMY_SPECS[e.archetype];
      const floor = getFloor(e.floor);
      const y = floorY(e.floor);
      const xray = vis === 'xray';
      const effectiveRange = xray ? spec.visionRange : getEffectiveVisionRange(e.archetype, playerLightLevel, playerCrouching);
      const periPoly = computeVisionPolygon(floor, e.pos, e.facingRad, spec.peripheralHalfAngleRad, effectiveRange, VisionConeSystem.PERI_RAYS);
      const corePoly = computeVisionPolygon(floor, e.pos, e.facingRad, spec.coreHalfAngleRad, effectiveRange, VisionConeSystem.CORE_RAYS);
      fillFan(entry.peri, periPoly, y + 0.07, effectiveRange);
      fillFan(entry.core, corePoly, y + 0.078, effectiveRange);
      fillClosedOutline(entry.outline, periPoly, y + 0.088);

      const colors = coneColors(e.archetype, e.alertStage);
      const stageBoost = e.alertStage === 'unaware' ? 1 : e.alertStage === 'curious' ? 1.35 : 1.7;
      const susp = THREE.MathUtils.clamp(e.suspicion / 100, 0, 1);
      for (const [fan, color, base] of [
        [entry.peri, colors.peri, 0.16],
        [entry.core, colors.core, 0.32],
      ] as Array<[FanMesh, string, number]>) {
        fan.mesh.visible = true;
        const u = fan.mat.uniforms;
        (u.uColor.value as THREE.Color).set(color);
        u.uOpacity.value = base * stageBoost * (1 + susp * 0.5) * (xray ? 0.48 : 1);
        u.uTime.value = time;
        u.uPulse.value = e.alertStage === 'alarmed' || e.alertStage === 'caught' ? 1 : 0;
        fan.mat.depthTest = !xray;
        fan.mesh.renderOrder = xray ? 60 : 9;
      }

      // Crisp perimeter outline so cones read on bright cobblestone, pale roof stone, & warm B1 boiler grates
      entry.outline.line.visible = true;
      entry.outline.mat.color.set(colors.outline);
      entry.outline.mat.opacity = (xray ? 0.36 : e.archetype === 'clockwork_hound' ? 0.92 : 0.78) * Math.min(1.25, stageBoost);
      entry.outline.mat.depthTest = !xray;
      entry.outline.line.renderOrder = xray ? 61 : 10;

      // Subtle dashed max-lit outer arc when shadow/crouch shrinks effective range
      const showMaxArc = !xray && effectiveRange < spec.visionRange * 0.96;
      entry.maxArc.line.visible = showMaxArc;
      if (showMaxArc) {
        const maxLitRange = spec.visionRange * 1.12;
        const maxPoly = computeVisionPolygon(floor, e.pos, e.facingRad, spec.peripheralHalfAngleRad, maxLitRange, VisionConeSystem.PERI_RAYS);
        fillArcOutline(entry.maxArc, maxPoly, y + 0.084);
        entry.maxArc.mat.color.set(colors.peri);
        entry.maxArc.mat.opacity = 0.24;
      }
    }
    for (const [id, entry] of this.cones) {
      if (!seen.has(id)) {
        entry.core.mesh.visible = false;
        entry.peri.mesh.visible = false;
        entry.outline.line.visible = false;
        entry.maxArc.line.visible = false;
      }
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
    this.cones.clear();
  }
}

// ---------------------------------------------------------------------------
// Diegetic suspicion gauges & bark bubbles
// ---------------------------------------------------------------------------

const GAUGE_W = 310;
const GAUGE_H = 236;

const _proj = new THREE.Vector3();

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) break;
    } else line = test;
  }
  const consumed = lines.join(' ').split(/\s+/).filter(Boolean).length + (line ? line.split(/\s+/).length : 0);
  if (line) {
    let last = line;
    if (consumed < words.length) {
      while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) last = last.slice(0, -1);
      last = `${last}…`;
    }
    lines.push(last);
  }
  return lines.slice(0, maxLines);
}

interface GaugeEntry {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  tex: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  key: string;
}

export class SuspicionGauges {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly entries = new Map<string, GaugeEntry>();

  constructor(parent: THREE.Object3D) {
    this.group.name = 'suspicion-gauges';
    parent.add(this.group);
  }

  private create(): GaugeEntry {
    const canvas = document.createElement('canvas');
    canvas.width = GAUGE_W;
    canvas.height = GAUGE_H;
    const ctx = canvas.getContext('2d')!;
    const tex = this.bag.track(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const mat = this.bag.track(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    const sprite = new THREE.Sprite(mat);
    sprite.center.set(0.5, 0);
    sprite.scale.set(2.9, 2.28, 1);
    sprite.renderOrder = 100;
    this.group.add(sprite);
    return { sprite, mat, tex, canvas, ctx, key: '' };
  }

  private draw(g: GaugeEntry, e: EnemyState): void {
    const { ctx } = g;
    ctx.clearRect(0, 0, GAUGE_W, GAUGE_H);
    const stage = e.alertStage;
    const color = STAGE_COLORS[stage === 'unaware' ? 'unaware' : stage];
    const gx = GAUGE_W / 2;
    const gy = GAUGE_H - 44;
    const r = 30;
    // Bark bubble
    if (e.bark) {
      ctx.font = '600 18px Inter, system-ui, sans-serif';
      const lines = wrapText(ctx, e.bark.text, 266, 3);
      const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const bw = Math.min(GAUGE_W - 8, tw + 26);
      const bh = 18 + lines.length * 22;
      const bx = gx - bw / 2;
      const by = gy - r - 16 - bh;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = 'rgba(242, 234, 216, 0.96)';
      ctx.beginPath();
      ctx.moveTo(bx + 10, by);
      ctx.lineTo(bx + bw - 10, by);
      ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + 10);
      ctx.lineTo(bx + bw, by + bh - 10);
      ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - 10, by + bh);
      ctx.lineTo(gx + 10, by + bh);
      ctx.lineTo(gx, by + bh + 12);
      ctx.lineTo(gx - 10, by + bh);
      ctx.lineTo(bx + 10, by + bh);
      ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - 10);
      ctx.lineTo(bx, by + 10);
      ctx.quadraticCurveTo(bx, by, bx + 10, by);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = stage === 'unaware' ? '#b8913f' : color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#17110a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      lines.forEach((l, i) => ctx.fillText(l, gx, by + 9 + 11 + i * 22));
    }
    // Gauge
    if (e.suspicion > 4 || stage !== 'unaware') {
      const frac = THREE.MathUtils.clamp(e.suspicion / 100, 0, 1);
      ctx.fillStyle = 'rgba(9, 13, 22, 0.88)';
      ctx.beginPath();
      ctx.arc(gx, gy, r + 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(gx, gy, r - 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.strokeStyle = color;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(gx, gy, r - 2, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      const icon = stage === 'caught' ? '!!' : stage === 'alarmed' ? '!' : '?';
      ctx.fillStyle = stage === 'unaware' ? 'rgba(255, 217, 160, 0.75)' : color;
      ctx.font = `700 ${stage === 'caught' ? 30 : 34}px Cinzel, Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon, gx, gy + 2);
    }
    g.tex.needsUpdate = true;
  }

  update(enemies: EnemyState[], visible: (e: EnemyState) => boolean, headHeight: (e: EnemyState) => number, camera?: THREE.Camera): void {
    const seen = new Set<string>();
    for (const e of enemies) {
      const show = visible(e) && (e.suspicion > 4 || e.bark != null || e.alertStage !== 'unaware');
      let g = this.entries.get(e.id);
      if (!show) {
        if (g) g.sprite.visible = false;
        continue;
      }
      if (!g) {
        g = this.create();
        this.entries.set(e.id, g);
      }
      seen.add(e.id);
      const key = `${Math.round(e.suspicion / 2)}|${e.alertStage}|${e.bark?.text ?? ''}`;
      if (key !== g.key) {
        this.draw(g, e);
        g.key = key;
      }
      g.sprite.visible = true;
      _proj.set(e.pos.x, e.floor * FLOOR_HEIGHT + headHeight(e), e.pos.z);
      // Pull bark/gauge sprites gently inward when projected near screen edges so speech never clips
      if (camera) {
        _proj.project(camera);
        if (_proj.z >= -1 && _proj.z <= 1) {
          const maxX = e.bark ? 0.72 : 0.86;
          const maxY = e.bark ? 0.62 : 0.82;
          const minY = -0.78;
          const cx = THREE.MathUtils.clamp(_proj.x, -maxX, maxX);
          const cy = THREE.MathUtils.clamp(_proj.y, minY, maxY);
          if (cx !== _proj.x || cy !== _proj.y) {
            _proj.set(cx, cy, _proj.z).unproject(camera);
            g.sprite.position.copy(_proj);
          } else {
            g.sprite.position.set(e.pos.x, e.floor * FLOOR_HEIGHT + headHeight(e), e.pos.z);
          }
        } else {
          g.sprite.position.set(e.pos.x, e.floor * FLOOR_HEIGHT + headHeight(e), e.pos.z);
        }
      } else {
        g.sprite.position.set(e.pos.x, e.floor * FLOOR_HEIGHT + headHeight(e), e.pos.z);
      }
      const barkFade = e.bark ? THREE.MathUtils.clamp(e.bark.ttl / 0.4, 0, 1) : 1;
      g.mat.opacity = e.bark && e.suspicion <= 4 ? barkFade : 1;
    }
    for (const [id, g] of this.entries) if (!seen.has(id)) g.sprite.visible = false;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
    this.entries.clear();
  }
}

// ---------------------------------------------------------------------------
// Sound ripples
// ---------------------------------------------------------------------------

interface RippleEntry {
  lead: THREE.Mesh;
  echo: THREE.Mesh;
  leadMat: THREE.MeshBasicMaterial;
  echoMat: THREE.MeshBasicMaterial;
}

export class SoundRipples {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly pool: RippleEntry[] = [];
  private readonly ringGeo: THREE.BufferGeometry;
  private readonly softGeo: THREE.BufferGeometry;
  private readonly textures: TextureLibrary;

  constructor(parent: THREE.Object3D, textures: TextureLibrary) {
    this.group.name = 'sound-ripples';
    parent.add(this.group);
    this.textures = textures;
    this.ringGeo = this.bag.track(new THREE.RingGeometry(0.93, 1, 72).rotateX(-Math.PI / 2));
    this.softGeo = this.bag.track(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2));
  }

  private get(i: number): RippleEntry {
    while (this.pool.length <= i) {
      const leadMat = this.bag.track(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      const echoMat = this.bag.track(
        new THREE.MeshBasicMaterial({ map: this.textures.get('ring_soft'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      const lead = new THREE.Mesh(this.ringGeo, leadMat);
      const echo = new THREE.Mesh(this.softGeo, echoMat);
      lead.renderOrder = 11;
      echo.renderOrder = 11;
      this.group.add(lead, echo);
      this.pool.push({ lead, echo, leadMat, echoMat });
    }
    return this.pool[i];
  }

  update(events: SoundEvent[], visible: (floor: FloorId, pos: Vec2) => boolean, floorY: (id: FloorId) => number = (id) => id * FLOOR_HEIGHT): void {
    let n = 0;
    for (const ev of events) {
      if (!visible(ev.floor, ev.pos)) continue;
      const p = THREE.MathUtils.clamp(ev.age / Math.max(0.01, ev.duration), 0, 1);
      if (p >= 1) continue;
      const r = this.get(n++);
      const ease = 1 - Math.pow(1 - p, 2.4);
      const radius = Math.max(0.05, ev.maxRadius * ease);
      const y = floorY(ev.floor) + 0.09;
      const color = SOUND_COLORS[ev.kind];
      const strength = ev.kind === 'footstep' ? 0.55 : 0.9;
      r.lead.visible = r.echo.visible = true;
      r.lead.position.set(ev.pos.x, y, ev.pos.z);
      r.lead.scale.setScalar(radius);
      r.leadMat.color.set(color);
      r.leadMat.opacity = Math.pow(1 - p, 1.4) * strength;
      const echoR = Math.max(0.05, ev.maxRadius * Math.max(0, ease - 0.12));
      r.echo.position.set(ev.pos.x, y - 0.005, ev.pos.z);
      r.echo.scale.setScalar(echoR);
      r.echoMat.color.set(color);
      r.echoMat.opacity = Math.pow(1 - p, 2) * strength * 0.6;
    }
    for (let i = n; i < this.pool.length; i++) {
      this.pool[i].lead.visible = false;
      this.pool[i].echo.visible = false;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
    this.pool.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Travelling comms pulses
// ---------------------------------------------------------------------------

const ARC_POINTS = 48;

interface PulseEntry {
  arc: THREE.Line;
  arcGeo: THREE.BufferGeometry;
  arcMat: THREE.LineBasicMaterial;
  trail: THREE.Line;
  trailGeo: THREE.BufferGeometry;
  trailMat: THREE.LineBasicMaterial;
  orb: THREE.Mesh;
  orbMat: THREE.MeshBasicMaterial;
  glow: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  target: THREE.Mesh;
  targetMat: THREE.MeshBasicMaterial;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

function bezier(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t;
  return out.set(
    u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    u * u * a.z + 2 * u * t * c.z + t * t * b.z,
  );
}

export class CommsPulseSystem {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly pool: PulseEntry[] = [];
  private readonly orbGeo: THREE.BufferGeometry;
  private readonly targetGeo: THREE.BufferGeometry;
  private readonly textures: TextureLibrary;

  constructor(parent: THREE.Object3D, textures: TextureLibrary) {
    this.group.name = 'comms-pulses';
    parent.add(this.group);
    this.textures = textures;
    this.orbGeo = this.bag.track(new THREE.SphereGeometry(0.13, 16, 12));
    this.targetGeo = this.bag.track(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2));
  }

  private get(i: number): PulseEntry {
    while (this.pool.length <= i) {
      const mk = () => {
        const g = this.bag.track(new THREE.BufferGeometry());
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ARC_POINTS + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(12, 10, 9), 200);
        return g;
      };
      const arcGeo = mk();
      const trailGeo = mk();
      const arcMat = this.bag.track(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      const trailMat = this.bag.track(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      const orbMat = this.bag.track(new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }));
      const glowMat = this.bag.track(new THREE.SpriteMaterial({ map: this.textures.get('glow'), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      const targetMat = this.bag.track(new THREE.MeshBasicMaterial({ map: this.textures.get('ring_soft'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      const arc = new THREE.Line(arcGeo, arcMat);
      const trail = new THREE.Line(trailGeo, trailMat);
      const orb = new THREE.Mesh(this.orbGeo, orbMat);
      const glow = new THREE.Sprite(glowMat);
      glow.scale.setScalar(1.3);
      const target = new THREE.Mesh(this.targetGeo, targetMat);
      for (const o of [arc, trail, orb, glow]) {
        o.renderOrder = 70;
        o.frustumCulled = false;
      }
      target.renderOrder = 12;
      this.group.add(arc, trail, orb, glow, target);
      this.pool.push({ arc, arcGeo, arcMat, trail, trailGeo, trailMat, orb, orbMat, glow, glowMat, target, targetMat });
    }
    return this.pool[i];
  }

  update(pulses: CommsPulse[], visible: (p: CommsPulse) => boolean, time: number, floorY: (id: FloorId) => number = (id) => id * FLOOR_HEIGHT): void {
    let n = 0;
    for (const p of pulses) {
      if (p.cancelled || p.delivered || !visible(p)) continue;
      const e = this.get(n++);
      const frac = THREE.MathUtils.clamp(p.elapsed / Math.max(0.01, p.duration), 0, 1);
      _a.set(p.fromPos.x, floorY(p.fromFloor) + 1.4, p.fromPos.z);
      _b.set(p.toPos.x, floorY(p.toFloor) + 1.4, p.toPos.z);
      const dist = _a.distanceTo(_b);
      _c.addVectors(_a, _b).multiplyScalar(0.5);
      _c.y = Math.max(_a.y, _b.y) + 1.0 + dist * 0.16;
      const arcPos = e.arcGeo.getAttribute('position') as THREE.BufferAttribute;
      const trailPos = e.trailGeo.getAttribute('position') as THREE.BufferAttribute;
      const v = new THREE.Vector3();
      for (let i = 0; i <= ARC_POINTS; i++) {
        const t = i / ARC_POINTS;
        bezier(_a, _c, _b, t, v);
        arcPos.setXYZ(i, v.x, v.y, v.z);
        // Trail: from max(0, frac - 0.35) to frac
        const tt = Math.max(0, frac - 0.35) + (frac - Math.max(0, frac - 0.35)) * t;
        bezier(_a, _c, _b, tt, v);
        trailPos.setXYZ(i, v.x, v.y, v.z);
      }
      arcPos.needsUpdate = true;
      trailPos.needsUpdate = true;
      const color = CHANNEL_COLORS[p.channel];
      e.arcMat.color.set(color);
      e.trailMat.color.set(color);
      e.arcMat.opacity = 0.28 + 0.1 * Math.sin(time * 6);
      bezier(_a, _c, _b, frac, v);
      e.orb.position.copy(v);
      e.orbMat.color.set(color).lerp(new THREE.Color('#ffffff'), 0.45);
      e.glow.position.copy(v);
      e.glowMat.color.set(color);
      e.glow.scale.setScalar(1.1 + Math.sin(time * 14) * 0.15);
      e.target.position.set(p.toPos.x, floorY(p.toFloor) + 0.1, p.toPos.z);
      const tp = (time * 1.5) % 1;
      e.target.scale.setScalar(0.6 + tp * 1.2);
      e.targetMat.color.set(color);
      e.targetMat.opacity = (1 - tp) * (0.5 + frac * 0.5);
      e.arc.visible = e.trail.visible = e.orb.visible = e.glow.visible = e.target.visible = true;
    }
    for (let i = n; i < this.pool.length; i++) {
      const e = this.pool[i];
      e.arc.visible = e.trail.visible = e.orb.visible = e.glow.visible = e.target.visible = false;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
    this.pool.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Tossed coins
// ---------------------------------------------------------------------------

export class CoinSystem {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly pool: Array<{ coin: THREE.Mesh; glow: THREE.Sprite }> = [];
  private readonly coinGeo: THREE.BufferGeometry;
  private readonly coinMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.SpriteMaterial;

  constructor(parent: THREE.Object3D, textures: TextureLibrary) {
    this.group.name = 'coins';
    parent.add(this.group);
    this.coinGeo = this.bag.track(new THREE.CylinderGeometry(0.1, 0.1, 0.025, 24));
    this.coinMat = this.bag.track(new THREE.MeshStandardMaterial({ color: '#ffd75e', emissive: '#b88a20', emissiveIntensity: 0.9, metalness: 0.95, roughness: 0.2 }));
    this.glowMat = this.bag.track(new THREE.SpriteMaterial({ map: textures.get('glow'), color: '#ffd75e', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  }

  update(coins: CoinToss[], visible: (floor: FloorId) => boolean, time: number): void {
    let n = 0;
    for (const c of coins) {
      if (!visible(c.floor)) continue;
      while (this.pool.length <= n) {
        const coin = new THREE.Mesh(this.coinGeo, this.coinMat);
        coin.castShadow = true;
        const glow = new THREE.Sprite(this.glowMat);
        glow.scale.setScalar(0.6);
        this.group.add(coin, glow);
        this.pool.push({ coin, glow });
      }
      const e = this.pool[n++];
      const p = THREE.MathUtils.clamp(c.progress, 0, 1);
      const base = c.floor * FLOOR_HEIGHT;
      const x = c.startPos.x + (c.endPos.x - c.startPos.x) * p;
      const z = c.startPos.z + (c.endPos.z - c.startPos.z) * p;
      const span = Math.hypot(c.endPos.x - c.startPos.x, c.endPos.z - c.startPos.z);
      const apex = 1.0 + span * 0.22;
      if (c.landed || p >= 1) {
        e.coin.position.set(c.endPos.x, base + 0.03, c.endPos.z);
        e.coin.rotation.set(0, time, 0);
        e.glow.position.set(c.endPos.x, base + 0.12, c.endPos.z);
        e.glow.scale.setScalar(0.45 + Math.sin(time * 6) * 0.1);
      } else {
        const y = base + 1.1 + (0.03 - 1.1) * p + 4 * apex * p * (1 - p);
        e.coin.position.set(x, y, z);
        e.coin.rotation.set(p * 26, 0, p * 9);
        e.glow.position.set(x, y, z);
        e.glow.scale.setScalar(0.7);
      }
      e.coin.visible = e.glow.visible = true;
    }
    for (let i = n; i < this.pool.length; i++) this.pool[i].coin.visible = this.pool[i].glow.visible = false;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
    this.pool.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Aether Lens X-ray overlay
// ---------------------------------------------------------------------------

const FLOOR_XRAY_COLORS: Record<FloorId, string> = {
  0: '#2dd4bf', // B1 teal
  1: '#38bdf8', // 1F sky cyan
  2: '#fbbf24', // 2F amber gold
  3: '#fb923c', // 3F copper
  4: '#c084fc', // ROOF violet
};

const FLOOR_SHORT_CODES: Record<FloorId, string> = {
  0: 'B1',
  1: '1F',
  2: '2F',
  3: '3F',
  4: 'RF',
};

const XRAY_LINE_VERT = /* glsl */ `
  attribute vec3 color;
  varying vec3 vColor;
  varying vec3 vWorld;
  void main() {
    vColor = color;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const XRAY_LINE_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uPeekMask;
  uniform vec2 uPeekCenter;
  uniform float uPeekRadius;
  varying vec3 vColor;
  varying vec3 vWorld;
  void main() {
    float mask = 1.0;
    if (uPeekMask > 0.5) {
      float d = distance(vWorld.xz, uPeekCenter);
      mask = smoothstep(uPeekRadius * 0.92, uPeekRadius * 1.18, d);
    }
    float a = uOpacity * mask;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

interface XrayFloor {
  group: THREE.Group;
  lineMat: THREE.ShaderMaterial;
  planeMat: THREE.MeshBasicMaterial;
  labelMat: THREE.SpriteMaterial;
  hue: THREE.Color;
}

interface Conduit {
  def: InteractableDef;
  floor: FloorId;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  nodes: THREE.Sprite[];
}

const CONDUIT_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uActive;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float flow = fract(vUv.x * 7.0 - uTime * (0.6 + uActive * 0.9));
    float pulse = smoothstep(0.0, 0.15, flow) * (1.0 - smoothstep(0.25, 0.6, flow));
    float core = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float a = uOpacity * (0.35 + 0.65 * pulse + uActive * 0.35) * (0.6 + 0.4 * core);
    gl_FragColor = vec4(uColor * (1.0 + pulse * 0.8), a);
  }
`;

/** Flat 2D floor-plane footprint rectangle (clean architectural blueprint lines, zero 3D box clutter). */
function pushFlatRect(out: number[], colors: number[], c: THREE.Color, x0: number, x1: number, y: number, z0: number, z1: number): void {
  out.push(
    x0, y, z0, x1, y, z0,
    x1, y, z0, x1, y, z1,
    x1, y, z1, x0, y, z1,
    x0, y, z1, x0, y, z0,
  );
  for (let k = 0; k < 8; k++) colors.push(c.r, c.g, c.b);
}

export const AETHER_EXPLODE_SCALE = 1.18;

export function aetherFloorY(floorId: FloorId, playerFloor: FloorId, aetherOn: boolean): number {
  return aetherOn
    ? playerFloor * FLOOR_HEIGHT + (floorId - playerFloor) * FLOOR_HEIGHT * AETHER_EXPLODE_SCALE
    : floorId * FLOOR_HEIGHT;
}

export class AetherOverlay {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly explodedGroup = new THREE.Group();
  private readonly floors: XrayFloor[] = [];
  private readonly conduits: Conduit[] = [];
  private readonly shafts: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial }> = [];
  private readonly heat: Array<{
    body: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    glow: THREE.Sprite;
    glowMat: THREE.SpriteMaterial;
    tag: THREE.Sprite;
    tagMat: THREE.SpriteMaterial;
  }> = [];
  private readonly dropLines: THREE.LineSegments;
  private readonly dropGeo: THREE.BufferGeometry;
  private readonly floorTagTextures: Record<FloorId, THREE.CanvasTexture>;
  private readonly clues: Array<{ mesh: THREE.Mesh; glow: THREE.Sprite }> = [];
  private readonly comms: THREE.LineSegments;
  private readonly commsGeo: THREE.BufferGeometry;
  private readonly commsMat: THREE.LineDashedMaterial;
  private readonly playerMarker: THREE.Sprite;
  private readonly textures: TextureLibrary;
  private readonly heatGeo: THREE.BufferGeometry;
  private readonly houndHeatGeo: THREE.BufferGeometry;
  private readonly clueGeo: THREE.BufferGeometry;
  private readonly clueMat: THREE.MeshBasicMaterial;
  private readonly clueGlowMat: THREE.SpriteMaterial;
  private readonly itemGlowMat: THREE.SpriteMaterial;
  private readonly allInteractables: InteractableDef[] = [];
  private static readonly MAX_LINKS = 96;
  private static readonly MAX_DROPS = 32;

  constructor(parent: THREE.Object3D, floorDefs: FloorDef[], portals: PortalDef[], textures: TextureLibrary, floorCodes: Record<number, string>, worldW: number, worldD: number) {
    this.group.name = 'aether-overlay';
    this.group.visible = false;
    parent.add(this.group);
    this.group.add(this.explodedGroup);
    this.textures = textures;

    // Pre-build 5 crisp floor code tag textures for enemy X-Ray silhouettes
    this.floorTagTextures = {
      0: this.bag.track(makeLabelTexture(FLOOR_SHORT_CODES[0], { color: FLOOR_XRAY_COLORS[0], glow: FLOOR_XRAY_COLORS[0], width: 128, height: 64, font: '700 42px JetBrains Mono, monospace' })),
      1: this.bag.track(makeLabelTexture(FLOOR_SHORT_CODES[1], { color: FLOOR_XRAY_COLORS[1], glow: FLOOR_XRAY_COLORS[1], width: 128, height: 64, font: '700 42px JetBrains Mono, monospace' })),
      2: this.bag.track(makeLabelTexture(FLOOR_SHORT_CODES[2], { color: FLOOR_XRAY_COLORS[2], glow: FLOOR_XRAY_COLORS[2], width: 128, height: 64, font: '700 42px JetBrains Mono, monospace' })),
      3: this.bag.track(makeLabelTexture(FLOOR_SHORT_CODES[3], { color: FLOOR_XRAY_COLORS[3], glow: FLOOR_XRAY_COLORS[3], width: 128, height: 64, font: '700 42px JetBrains Mono, monospace' })),
      4: this.bag.track(makeLabelTexture(FLOOR_SHORT_CODES[4], { color: FLOOR_XRAY_COLORS[4], glow: FLOOR_XRAY_COLORS[4], width: 128, height: 64, font: '700 42px JetBrains Mono, monospace' })),
    };

    for (const floor of floorDefs) {
      const g = new THREE.Group();
      g.position.y = floor.id * FLOOR_HEIGHT;
      const hue = new THREE.Color(FLOOR_XRAY_COLORS[floor.id]);
      const outlineC = hue.clone().lerp(new THREE.Color('#ffffff'), 0.3);
      const wallC = hue.clone();

      // Flat 2D floor-plane slab perimeter + major interior walls ('wall', 'arch_wall') ONLY — zero 3D prop clutter!
      const pos: number[] = [];
      const col: number[] = [];
      pushFlatRect(pos, col, outlineC, 0, worldW, 0.02, 0, worldD);
      for (const ob of floor.obstacles) {
        if (ob.propType !== 'wall' && ob.propType !== 'arch_wall') continue;
        pushFlatRect(pos, col, wallC, ob.x, ob.x + ob.w, 0.03, ob.z, ob.z + ob.d);
      }
      const geo = this.bag.track(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const lineMat = this.bag.track(
        new THREE.ShaderMaterial({
          uniforms: {
            uOpacity: { value: 0.44 },
            uPeekMask: { value: 0 },
            uPeekCenter: { value: new THREE.Vector2() },
            uPeekRadius: { value: 7.5 },
          },
          vertexShader: XRAY_LINE_VERT,
          fragmentShader: XRAY_LINE_FRAG,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      const lines = new THREE.LineSegments(geo, lineMat);
      lines.renderOrder = 55;
      g.add(lines);
      const grid = textures.get('xray_grid').clone();
      this.bag.track(grid);
      grid.repeat.set(worldW / 2, worldD / 2);
      grid.wrapS = grid.wrapT = THREE.RepeatWrapping;
      grid.needsUpdate = true;
      const planeMat = this.bag.track(
        new THREE.MeshBasicMaterial({ color: hue, map: grid, transparent: true, opacity: 0.08, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
      );
      const planeGeo = this.bag.track(new THREE.PlaneGeometry(worldW, worldD).rotateX(-Math.PI / 2));
      const plane = new THREE.Mesh(planeGeo, planeMat);
      plane.position.set(worldW / 2, 0.01, worldD / 2);
      plane.renderOrder = 50;
      g.add(plane);
      // Single clean vertical spine of floor badges along the left exterior edge
      const labelTex = this.bag.track(
        makeLabelTexture(`${floorCodes[floor.id] ?? floor.id}`, { color: FLOOR_XRAY_COLORS[floor.id], glow: FLOOR_XRAY_COLORS[floor.id], width: 256, height: 96, font: '700 54px Cinzel, Georgia, serif' }),
      );
      const labelMat = this.bag.track(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false, depthWrite: false }));
      const label = new THREE.Sprite(labelMat);
      label.center.set(0.5, 0.5);
      label.scale.set(3.0, 1.12, 1);
      label.position.set(-2.2, 0.6, worldD * 0.52);
      label.renderOrder = 58;
      g.add(label);
      this.group.add(g);
      this.floors[floor.id] = { group: g, lineMat, planeMat, labelMat, hue };
      this.allInteractables.push(...floor.interactables);

      // Conduits from puzzle switches (clean glowing lines + endpoint nodes, zero text label clutter)
      for (const it of floor.interactables) {
        if (!it.conduitTo) continue;
        const fy = floor.id * FLOOR_HEIGHT;
        const ty = it.conduitTo.floor * FLOOR_HEIGHT;
        const a = new THREE.Vector3(it.pos.x, fy + 0.28, it.pos.z);
        const b = new THREE.Vector3(it.conduitTo.pos.x, ty + 0.28, it.conduitTo.pos.z);
        const riseY = Math.max(fy, ty) + 2.2;
        const pts = [
          a,
          new THREE.Vector3(a.x, fy === ty ? riseY : (fy + ty) / 2 + 1.0, a.z),
          new THREE.Vector3((a.x + b.x) / 2, fy === ty ? riseY : (fy + ty) / 2 + 1.3, (a.z + b.z) / 2),
          new THREE.Vector3(b.x, fy === ty ? riseY : (fy + ty) / 2 + 1.0, b.z),
          b,
        ];
        const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
        const tube = this.bag.track(new THREE.TubeGeometry(curve, 72, 0.065, 8, false));
        const mat = this.bag.track(
          new THREE.ShaderMaterial({
            uniforms: {
              uColor: { value: new THREE.Color(it.conduitTo.color || '#48d6e8') },
              uTime: { value: 0 },
              uActive: { value: 0 },
              uOpacity: { value: 0.78 },
            },
            vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
            fragmentShader: CONDUIT_FRAG,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          }),
        );
        const mesh = new THREE.Mesh(tube, mat);
        mesh.renderOrder = 57;
        const nodes: THREE.Sprite[] = [];
        for (const p of [a, b]) {
          const nm = this.bag.track(new THREE.SpriteMaterial({ map: textures.get('glow'), color: it.conduitTo.color || '#48d6e8', transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
          const s = new THREE.Sprite(nm);
          s.position.copy(p);
          s.scale.setScalar(0.9);
          s.renderOrder = 58;
          nodes.push(s);
        }
        this.explodedGroup.add(mesh, ...nodes);
        this.conduits.push({ def: it, floor: floor.id, mesh, mat, nodes });
      }
    }

    // Thin vertical luminous portal shaft columns connecting paired portals across floors
    for (const p of portals) {
      if (p.isEscape || p.fromFloor === p.toFloor) continue;
      const a = new THREE.Vector3(p.fromPos.x, p.fromFloor * FLOOR_HEIGHT + 0.08, p.fromPos.z);
      const b = new THREE.Vector3(p.toPos.x, p.toFloor * FLOOR_HEIGHT + 0.08, p.toPos.z);
      const mid = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      const curve = new THREE.CatmullRomCurve3([a, mid, b]);
      const tube = this.bag.track(new THREE.TubeGeometry(curve, 20, p.kind === 'lift' ? 0.14 : 0.09, 8, false));
      const shaftColor = p.kind === 'lift' ? '#3ee08f' : p.kind === 'grate' ? '#2dd4bf' : p.kind === 'hatch' ? '#c084fc' : '#f2d49a';
      const mat = this.bag.track(
        new THREE.ShaderMaterial({
          uniforms: {
            uColor: { value: new THREE.Color(shaftColor) },
            uTime: { value: 0 },
            uActive: { value: 0.35 },
            uOpacity: { value: 0.44 },
          },
          vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
          fragmentShader: CONDUIT_FRAG,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      const mesh = new THREE.Mesh(tube, mat);
      mesh.renderOrder = 56;
      this.explodedGroup.add(mesh);
      this.shafts.push({ mesh, mat });
    }

    this.heatGeo = this.bag.track(new THREE.CapsuleGeometry(0.24, 1.0, 4, 10));
    this.houndHeatGeo = this.bag.track(new THREE.CapsuleGeometry(0.2, 0.55, 4, 10).rotateX(Math.PI / 2));
    this.clueGeo = this.bag.track(new THREE.OctahedronGeometry(0.2));
    this.clueMat = this.bag.track(new THREE.MeshBasicMaterial({ color: '#ffe08a', transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.clueGlowMat = this.bag.track(new THREE.SpriteMaterial({ map: textures.get('glow'), color: '#ffd27a', transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.itemGlowMat = this.bag.track(new THREE.SpriteMaterial({ map: textures.get('glow'), color: '#ff9a3a', transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));

    // Vertical drop-lines anchoring each enemy glow marker directly down onto its floor slab
    this.dropGeo = this.bag.track(new THREE.BufferGeometry());
    this.dropGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(AetherOverlay.MAX_DROPS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.dropGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(AetherOverlay.MAX_DROPS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.dropGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(12, 12, 9), 200);
    const dropMat = this.bag.track(
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.dropLines = new THREE.LineSegments(this.dropGeo, dropMat);
    this.dropLines.renderOrder = 62;
    this.dropLines.frustumCulled = false;
    this.group.add(this.dropLines);

    this.commsGeo = this.bag.track(new THREE.BufferGeometry());
    this.commsGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(AetherOverlay.MAX_LINKS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.commsGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(AetherOverlay.MAX_LINKS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.commsGeo.setAttribute('lineDistance', new THREE.BufferAttribute(new Float32Array(AetherOverlay.MAX_LINKS * 2), 1).setUsage(THREE.DynamicDrawUsage));
    this.commsGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(12, 12, 9), 200);
    this.commsMat = this.bag.track(
      new THREE.LineDashedMaterial({ vertexColors: true, dashSize: 0.35, gapSize: 0.25, transparent: true, opacity: 0.88, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.comms = new THREE.LineSegments(this.commsGeo, this.commsMat);
    this.comms.renderOrder = 61;
    this.comms.frustumCulled = false;
    this.group.add(this.comms);

    const pm = this.bag.track(new THREE.SpriteMaterial({ map: textures.get('glow'), color: '#ffb347', transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.playerMarker = new THREE.Sprite(pm);
    this.playerMarker.scale.setScalar(1.6);
    this.playerMarker.renderOrder = 62;
    this.group.add(this.playerMarker);
  }

  /**
   * mode 'aether': exploded 5-layer footprint stack + portal shafts + conduits + enemy heat + drop-lines + floor tags + clues + comms network.
   * mode 'ghost':  only `ghostFloor` outline (masked outside peek aperture) + dim warning silhouettes for own-floor guards.
   */
  update(
    state: GameState,
    mode: 'off' | 'aether' | 'ghost',
    ghostFloor: FloorId,
    time: number,
    peekMask?: { center: Vec2; radius: number } | null,
  ): void {
    this.group.visible = mode !== 'off';
    if (mode === 'off') return;
    const aether = mode === 'aether';
    const ghost = mode === 'ghost';
    const pf = state.player.floor;
    const yOf = (id: FloorId) => aetherFloorY(id, pf, aether);
    const shimmer = 0.92 + 0.08 * Math.sin(time * 3.0);

    // Explode conduits & shafts smoothly to match exploded floor heights relative to playerFloor
    this.explodedGroup.visible = aether;
    if (aether) {
      this.explodedGroup.scale.y = AETHER_EXPLODE_SCALE;
      this.explodedGroup.position.y = -pf * FLOOR_HEIGHT * (AETHER_EXPLODE_SCALE - 1);
    }

    this.floors.forEach((f, id) => {
      if (!f) return;
      const fid = id as FloorId;
      const show = aether || fid === ghostFloor;
      f.group.visible = show;
      f.group.position.y = yOf(fid);
      const own = fid === pf;
      // Clean 0.44 opacity on non-active footprint slabs, slightly crisper on active floor
      f.lineMat.uniforms.uOpacity.value = aether ? (own ? 0.68 : 0.44) * shimmer : 0.22;
      f.lineMat.uniforms.uPeekMask.value = ghost && peekMask ? 1 : 0;
      if (peekMask) {
        (f.lineMat.uniforms.uPeekCenter.value as THREE.Vector2).set(peekMask.center.x, peekMask.center.z);
        f.lineMat.uniforms.uPeekRadius.value = peekMask.radius;
      }
      f.planeMat.color.copy(f.hue);
      f.planeMat.opacity = aether ? (own ? 0.03 : 0.07) : 0.0;
      f.labelMat.opacity = aether ? (own ? 1.0 : 0.85) : 0.0;
    });
    const flags = state.player.flags;
    for (const c of this.conduits) {
      c.mesh.visible = aether;
      c.nodes.forEach((n) => (n.visible = aether));
      c.mat.uniforms.uTime.value = time;
      c.mat.uniforms.uActive.value = c.def.setsFlag && flags[c.def.setsFlag] ? 1 : 0;
    }
    for (const s of this.shafts) {
      s.mesh.visible = aether;
      s.mat.uniforms.uTime.value = time;
    }

    // Heat silhouettes + drop-lines: all floors in Aether mode; dim red-amber warning silhouettes for own-floor guards during Peek!
    let h = 0;
    let drops = 0;
    const dropPos = this.dropGeo.getAttribute('position') as THREE.BufferAttribute;
    const dropCol = this.dropGeo.getAttribute('color') as THREE.BufferAttribute;
    const tmpDrop = new THREE.Color();
    const enemiesForHeat = aether
      ? state.enemies
      : ghost
        ? state.enemies.filter((e) => e.floor === pf)
        : [];
    for (const e of enemiesForHeat) {
      while (this.heat.length <= h) {
        const mat = this.bag.track(new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
        const body = new THREE.Mesh(this.heatGeo, mat);
        body.renderOrder = 63;
        const glowMat = this.bag.track(new THREE.SpriteMaterial({ map: this.textures.get('glow'), transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
        const glow = new THREE.Sprite(glowMat);
        glow.renderOrder = 62;
        const tagMat = this.bag.track(new THREE.SpriteMaterial({ map: this.floorTagTextures[0], transparent: true, depthTest: false, depthWrite: false }));
        const tag = new THREE.Sprite(tagMat);
        tag.scale.set(1.15, 0.58, 1);
        tag.renderOrder = 65;
        this.group.add(body, glow, tag);
        this.heat.push({ body, mat, glow, glowMat, tag, tagMat });
      }
      const slot = this.heat[h++];
      const y = yOf(e.floor);
      const hound = e.archetype === 'clockwork_hound';
      const bodyY = y + (hound ? 0.65 : 1.0);
      slot.body.geometry = hound ? this.houndHeatGeo : this.heatGeo;
      slot.body.position.set(e.pos.x, bodyY, e.pos.z);
      slot.body.rotation.y = Math.PI / 2 - e.facingRad;
      if (aether) {
        const col = e.alertStage === 'unaware' ? '#ff8a3a' : STAGE_COLORS[e.alertStage];
        slot.mat.color.set(col);
        slot.mat.opacity = 0.68 + 0.2 * Math.sin(time * 5 + h);
        slot.glow.position.set(e.pos.x, bodyY, e.pos.z);
        slot.glow.scale.setScalar(1.45);
        slot.glowMat.color.set(ENEMY_SPECS[e.archetype].accentColor);
        slot.glowMat.opacity = 0.68;
        const tex = this.floorTagTextures[e.floor];
        if (slot.tagMat.map !== tex) {
          slot.tagMat.map = tex;
          slot.tagMat.needsUpdate = true;
        }
        slot.tagMat.opacity = 0.95;
        slot.tag.position.set(e.pos.x, y + (hound ? 1.55 : 2.15), e.pos.z);
        slot.tag.visible = true;
        if (drops < AetherOverlay.MAX_DROPS) {
          dropPos.setXYZ(drops * 2, e.pos.x, y + 0.03, e.pos.z);
          dropPos.setXYZ(drops * 2 + 1, e.pos.x, bodyY, e.pos.z);
          tmpDrop.set(FLOOR_XRAY_COLORS[e.floor]);
          dropCol.setXYZ(drops * 2, tmpDrop.r, tmpDrop.g, tmpDrop.b);
          dropCol.setXYZ(drops * 2 + 1, 1, 0.92, 0.78);
          drops++;
        }
      } else {
        // Peek own-floor guard danger silhouette (red-amber pulsing warning)
        const nearDist = Math.hypot(e.pos.x - state.player.pos.x, e.pos.z - state.player.pos.z);
        const danger = THREE.MathUtils.clamp(1 - nearDist / 10, 0.25, 1);
        slot.mat.color.set(e.alertStage === 'unaware' ? '#ff7a33' : '#ff2a3a');
        slot.mat.opacity = (0.28 + danger * 0.34) * (0.78 + 0.22 * Math.sin(time * (4 + danger * 6) + h));
        slot.glow.position.set(e.pos.x, y + 1.0, e.pos.z);
        slot.glow.scale.setScalar(1.45 + danger * 0.65);
        slot.glowMat.color.set('#ff4a2a');
        slot.glowMat.opacity = 0.26 + danger * 0.32;
        slot.tag.visible = false;
      }
      slot.body.visible = slot.glow.visible = true;
    }
    for (let i = h; i < this.heat.length; i++) {
      this.heat[i].body.visible = false;
      this.heat[i].glow.visible = false;
      this.heat[i].tag.visible = false;
    }
    if (drops > 0) {
      dropPos.needsUpdate = true;
      dropCol.needsUpdate = true;
    }
    this.dropGeo.setDrawRange(0, drops * 2);
    this.dropLines.visible = aether && drops > 0;

    // Uncollected clues & items on every floor
    let c = 0;
    if (aether) {
      const ctx = {
        flags,
        used: new Set(state.player.usedInteractables),
        clues: new Set(state.player.discoveredClues),
        inventory: new Set(state.player.inventory),
      };
      for (const it of this.allInteractables) {
        const isClue = !!it.clueId;
        const isItem = !!it.itemId || it.kind === 'coin_stash';
        if (!isClue && !isItem) continue;
        if (isInteractableSpent(it, ctx)) continue;
        while (this.clues.length <= c) {
          const mesh = new THREE.Mesh(this.clueGeo, this.clueMat);
          mesh.renderOrder = 64;
          const glow = new THREE.Sprite(this.clueGlowMat);
          glow.renderOrder = 63;
          this.group.add(mesh, glow);
          this.clues.push({ mesh, glow });
        }
        const slot = this.clues[c++];
        const y = yOf(it.floor) + 1.15 + Math.sin(time * 2 + c) * 0.1;
        slot.mesh.position.set(it.pos.x, y, it.pos.z);
        slot.mesh.rotation.y = time * 1.5 + c;
        slot.mesh.scale.set(1, 1.4, 1);
        slot.glow.material = isClue ? this.clueGlowMat : this.itemGlowMat;
        slot.glow.position.set(it.pos.x, y, it.pos.z);
        slot.glow.scale.setScalar(1.35 + Math.sin(time * 3 + c) * 0.22);
        slot.mesh.visible = slot.glow.visible = true;
      }
    }
    for (let i = c; i < this.clues.length; i++) this.clues[i].mesh.visible = this.clues[i].glow.visible = false;

    // Comms network preview: which guards can alert which
    let links = 0;
    if (aether) {
      const pos = this.commsGeo.getAttribute('position') as THREE.BufferAttribute;
      const col = this.commsGeo.getAttribute('color') as THREE.BufferAttribute;
      const dist = this.commsGeo.getAttribute('lineDistance') as THREE.BufferAttribute;
      const seen = new Set<string>();
      const tmp = new THREE.Color();
      const sabotaged = !!flags.radio_sabotaged;
      for (const a of state.enemies) {
        const spec = ENEMY_SPECS[a.archetype];
        for (const b of state.enemies) {
          if (a === b || links >= AetherOverlay.MAX_LINKS) continue;
          const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          if (seen.has(key)) continue;
          const d = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
          const same = a.floor === b.floor;
          const reach = same
            ? d <= spec.commsRange
            : spec.canRelayCrossFloor && !sabotaged && Math.abs(a.floor - b.floor) === 1 && d <= spec.commsRange;
          if (!reach) continue;
          seen.add(key);
          const ay = yOf(a.floor) + 1.3;
          const by = yOf(b.floor) + 1.3;
          pos.setXYZ(links * 2, a.pos.x, ay, a.pos.z);
          pos.setXYZ(links * 2 + 1, b.pos.x, by, b.pos.z);
          tmp.set(CHANNEL_COLORS[spec.commsChannel]);
          col.setXYZ(links * 2, tmp.r, tmp.g, tmp.b);
          col.setXYZ(links * 2 + 1, tmp.r, tmp.g, tmp.b);
          const len = Math.hypot(a.pos.x - b.pos.x, ay - by, a.pos.z - b.pos.z);
          const offset = (time * 1.2) % 0.6;
          dist.setX(links * 2, offset);
          dist.setX(links * 2 + 1, offset + len);
          links++;
        }
      }
      pos.needsUpdate = true;
      col.needsUpdate = true;
      dist.needsUpdate = true;
    }
    this.commsGeo.setDrawRange(0, links * 2);
    this.comms.visible = aether && links > 0;

    this.playerMarker.visible = true;
    this.playerMarker.position.set(state.player.pos.x, yOf(pf) + 0.9, state.player.pos.z);
    this.playerMarker.scale.setScalar((aether ? 1.8 : 1.3) + Math.sin(time * 4) * 0.16);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
    this.floors.length = 0;
    this.conduits.length = 0;
    this.shafts.length = 0;
    this.heat.length = 0;
    this.clues.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Lighthouse beacon sweep (Floor 4)
// ---------------------------------------------------------------------------

const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uLength;
  varying vec3 vLocal;
  void main() {
    float d = clamp(length(vLocal) / uLength, 0.0, 1.0);
    float a = uOpacity * pow(1.0 - d, 1.4) * smoothstep(0.0, 0.04, d);
    gl_FragColor = vec4(uColor, a);
  }
`;

export class BeaconSweep {
  readonly pivot = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly groundMat: THREE.ShaderMaterial;

  constructor(parent: THREE.Object3D, local: THREE.Vector3, length: number, color: string, half = (17 * Math.PI) / 180) {
    this.pivot.position.copy(local);
    parent.add(this.pivot);
    const radius = Math.tan(half) * length;
    const cone = this.bag.track(new THREE.ConeGeometry(radius, length, 32, 1, true));
    cone.translate(0, -length / 2, 0);
    cone.rotateZ(Math.PI / 2);
    const mk = (opacity: number) =>
      this.bag.track(
        new THREE.ShaderMaterial({
          uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity }, uLength: { value: length } },
          vertexShader: `varying vec3 vLocal; void main(){ vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
          fragmentShader: BEAM_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      );
    this.beamMat = mk(0.32);
    const beam = new THREE.Mesh(cone, this.beamMat);
    beam.rotation.z = -Math.atan2(local.y * 0.75, length); // tilt down toward the walk
    beam.renderOrder = 14;
    this.pivot.add(beam);
    // Ground wash wedge
    const wedge = new THREE.Shape();
    wedge.moveTo(0, 0);
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const a = -half + (i / steps) * half * 2;
      wedge.lineTo(Math.cos(a) * length, Math.sin(a) * length);
    }
    wedge.closePath();
    const wedgeGeo = this.bag.track(new THREE.ShapeGeometry(wedge).rotateX(Math.PI / 2));
    this.groundMat = mk(0.22);
    const ground = new THREE.Mesh(wedgeGeo, this.groundMat);
    ground.position.y = -local.y + 0.1;
    ground.renderOrder = 13;
    this.pivot.add(ground);
  }

  update(angle: number, visible: boolean): void {
    this.pivot.visible = visible;
    this.pivot.rotation.y = -angle;
  }

  dispose(): void {
    this.pivot.removeFromParent();
    this.bag.dispose();
  }
}

// ---------------------------------------------------------------------------
// Portal peek aperture (circular cutaway over the target floor)
// ---------------------------------------------------------------------------

const APERTURE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec2 uCenter;
  uniform float uRadius;
  uniform float uOpacity;
  varying vec3 vWorld;
  void main() {
    float d = distance(vWorld.xz, uCenter);
    float a = smoothstep(uRadius * 0.78, uRadius * 1.06, d) * uOpacity;
    gl_FragColor = vec4(uColor, a);
  }
`;

export class PeekAperture {
  readonly group = new THREE.Group();
  private readonly bag = new ResourceBag();
  private readonly maskMat: THREE.ShaderMaterial;
  private readonly maskMesh: THREE.Mesh;
  private openness = 0;
  private lastCenter: Vec2 | null = null;
  private lastMaskY = 1;

  constructor(parent: THREE.Object3D, _textures: TextureLibrary, color: string) {
    this.group.name = 'peek-aperture';
    this.group.visible = false;
    parent.add(this.group);
    const maskGeo = this.bag.track(new THREE.PlaneGeometry(240, 240).rotateX(-Math.PI / 2));
    this.maskMat = this.bag.track(
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(color) }, uCenter: { value: new THREE.Vector2() }, uRadius: { value: 7.5 }, uOpacity: { value: 0 } },
        vertexShader: `varying vec3 vWorld; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: APERTURE_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.maskMesh = new THREE.Mesh(maskGeo, this.maskMat);
    this.maskMesh.renderOrder = 40;
    this.maskMesh.frustumCulled = false;
    this.group.add(this.maskMesh);
  }

  /** `maskY` sits above the tallest geometry of the target floor so tall pillars never poke through. */
  update(active: boolean, center: Vec2 | null, maskY: number, radius: number, dt: number, bg: THREE.Color, forceHide = false): void {
    if (forceHide) {
      this.openness = 0;
      this.group.visible = false;
      this.maskMat.uniforms.uOpacity.value = 0;
      return;
    }
    if (active && center) {
      this.lastCenter = { x: center.x, z: center.z };
      this.lastMaskY = maskY;
    }
    const goal = active && center ? 1 : 0;
    this.openness += (goal - this.openness) * (1 - Math.exp(-dt / 0.16));
    if (this.openness <= 0.01 || !this.lastCenter) {
      this.group.visible = false;
      this.maskMat.uniforms.uOpacity.value = 0;
      if (this.openness <= 0.01) this.openness = 0;
      return;
    }
    this.group.visible = true;
    const r = radius * (0.55 + 0.45 * this.openness);
    const u = this.maskMat.uniforms;
    (u.uCenter.value as THREE.Vector2).set(this.lastCenter.x, this.lastCenter.z);
    u.uRadius.value = r;
    u.uOpacity.value = 0.95 * this.openness;
    (u.uColor.value as THREE.Color).copy(bg);
    this.maskMesh.position.y = this.lastMaskY;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bag.dispose();
  }
}
