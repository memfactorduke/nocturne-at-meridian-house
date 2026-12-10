import * as THREE from 'three';
import type { FloorZoneKind } from '../types/game';

/**
 * Procedural canvas textures for Meridian House.
 * Every texture is seamlessly tileable, generated deterministically from a seed,
 * cached once per library, and disposed with the library.
 * Geometry UVs are authored in world meters (see `TEXTURE_TILE_METERS`), so a texture
 * always keeps its real-world scale regardless of the surface it covers.
 */

export type TextureKey =
  | FloorZoneKind
  | 'hedge'
  | 'masonry'
  | 'brass'
  | 'wood_dark'
  | 'iron'
  | 'books'
  | 'slab'
  | 'portrait_sol'
  | 'portrait_luna'
  | 'portrait_comet'
  | 'globe'
  | 'xray_grid'
  | 'glow'
  | 'vignette'
  | 'ring_soft';

/** World size (meters) covered by one repeat of each tileable texture. */
export const TEXTURE_TILE_METERS: Record<TextureKey, number> = {
  cobble_exterior: 3.2,
  water: 4.0,
  cistern_stone: 4.0,
  foyer_marble: 4.0,
  wood_parquet: 2.4,
  creaky_boards: 2.6,
  brass_catwalk: 1.6,
  dome_stone: 4.0,
  shadow_alcove: 1.6,
  carpet_runner: 1.6,
  hedge: 1.4,
  masonry: 2.8,
  brass: 1.2,
  wood_dark: 1.4,
  iron: 1.6,
  books: 1.0,
  slab: 4.0,
  portrait_sol: 1,
  portrait_luna: 1,
  portrait_comet: 1,
  globe: 1,
  xray_grid: 2.0,
  glow: 1,
  vignette: 1,
  ring_soft: 1,
};

type Ctx = CanvasRenderingContext2D;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h = w): { canvas: HTMLCanvasElement; ctx: Ctx } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return { canvas, ctx };
}

/** Tileable multi-octave value noise in [0,1]. */
function tileNoise(size: number, cells: number, seed: number, octaves = 4): Float32Array {
  const out = new Float32Array(size * size);
  const rand = mulberry32(seed);
  let amp = 1;
  let total = 0;
  let c = cells;
  for (let o = 0; o < octaves; o++) {
    const grid = new Float32Array(c * c);
    for (let i = 0; i < grid.length; i++) grid[i] = rand();
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * c;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      const ya = y0 % c;
      const yb = (y0 + 1) % c;
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * c;
        const x0 = Math.floor(gx);
        const fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const xa = x0 % c;
        const xb = (x0 + 1) % c;
        const v00 = grid[ya * c + xa];
        const v10 = grid[ya * c + xb];
        const v01 = grid[yb * c + xa];
        const v11 = grid[yb * c + xb];
        const v = (v00 * (1 - sx) + v10 * sx) * (1 - sy) + (v01 * (1 - sx) + v11 * sx) * sy;
        out[y * size + x] += v * amp;
      }
    }
    total += amp;
    amp *= 0.5;
    c *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Multiply canvas brightness by noise: factor = 1 + (n - 0.5) * strength. */
function applyNoise(ctx: Ctx, size: number, noise: Float32Array, strength: number): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < noise.length; i++) {
    const f = 1 + (noise[i] - 0.5) * strength;
    d[i * 4] = Math.min(255, d[i * 4] * f);
    d[i * 4 + 1] = Math.min(255, d[i * 4 + 1] * f);
    d[i * 4 + 2] = Math.min(255, d[i * 4 + 2] * f);
  }
  ctx.putImageData(img, 0, 0);
}

/** Calls `draw` at every wrap offset so shapes crossing an edge reappear on the other side. */
function wrapDraw(size: number, draw: (ox: number, oy: number) => void): void {
  for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) draw(ox, oy);
}

function hsl(h: number, s: number, l: number, a = 1): string {
  return `hsla(${h.toFixed(1)}, ${(s * 100).toFixed(1)}%, ${(l * 100).toFixed(1)}%, ${a})`;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  if (w <= 0 || h <= 0) return;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

function genCobble(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(101);
  ctx.fillStyle = '#12151b';
  ctx.fillRect(0, 0, S, S);
  const rows = 8;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    let x = rand() * 40;
    const start = x;
    const y = r * rh;
    while (x < start + S) {
      let w = Math.min(46 + rand() * 38, start + S - x);
      if (start + S - x - w < 24) w = start + S - x;
      const light = 0.2 + rand() * 0.1;
      const hue = 212 + rand() * 18;
      wrapDraw(S, (ox, oy) => {
        const px = x + ox + 3;
        const py = y + oy + 3;
        if (px > S || py > S || px + w < 0 || py + rh < 0) return;
        roundRect(ctx, px, py, w - 6, rh - 6, 14);
        const g = ctx.createRadialGradient(px + w * 0.35, py + rh * 0.3, 2, px + w * 0.5, py + rh * 0.5, w * 0.75);
        g.addColorStop(0, hsl(hue, 0.14, light + 0.12));
        g.addColorStop(0.6, hsl(hue, 0.12, light));
        g.addColorStop(1, hsl(hue, 0.12, light - 0.08));
        ctx.fillStyle = g;
        ctx.fill();
        // Wet moonlit rim highlight
        ctx.strokeStyle = 'rgba(170, 200, 235, 0.16)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px + w * 0.38, py + rh * 0.34, Math.min(w, rh) * 0.28, Math.PI * 1.05, Math.PI * 1.6);
        ctx.stroke();
      });
      x += w;
    }
  }
  // Puddles with moon reflections
  for (let i = 0; i < 7; i++) {
    const px = rand() * S;
    const py = rand() * S;
    const rx = 30 + rand() * 50;
    const ry = 12 + rand() * 18;
    wrapDraw(S, (ox, oy) => {
      const g = ctx.createRadialGradient(px + ox, py + oy, 1, px + ox, py + oy, rx);
      g.addColorStop(0, 'rgba(10, 18, 30, 0.55)');
      g.addColorStop(0.75, 'rgba(14, 24, 38, 0.35)');
      g.addColorStop(1, 'rgba(14, 24, 38, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(px + ox, py + oy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(190, 215, 255, 0.22)';
      ctx.lineWidth = 1;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(px + ox - rx * 0.5 + k * 6, py + oy - ry * 0.2 + k * 4);
        ctx.lineTo(px + ox + rx * 0.3 + k * 6, py + oy - ry * 0.2 + k * 4);
        ctx.stroke();
      }
    });
  }
  applyNoise(ctx, S, tileNoise(S, 16, 102, 4), 0.35);
  return canvas;
}

function genWater(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  const n1 = tileNoise(S, 4, 201, 3);
  const n2 = tileNoise(S, 8, 202, 3);
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const ridge = 1 - Math.abs(2 * n2[i] - 1);
    const ridge2 = 1 - Math.abs(2 * n1[i] - 1);
    const caustic = Math.pow(ridge, 7) * 0.9 + Math.pow(ridge2, 10) * 0.5;
    const base = 0.4 + n1[i] * 0.6;
    img.data[i * 4] = 6 + base * 10 + caustic * 90;
    img.data[i * 4 + 1] = 22 + base * 30 + caustic * 150;
    img.data[i * 4 + 2] = 32 + base * 38 + caustic * 170;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function genCisternStone(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(301);
  ctx.fillStyle = '#0c0e10';
  ctx.fillRect(0, 0, S, S);
  const rows = 4;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 === 0 ? 0 : 64;
    const cols = 4;
    for (let c = 0; c < cols; c++) {
      const l = 0.12 + rand() * 0.07;
      wrapDraw(S, (ox, oy) => {
        const x = c * 128 + off + ox;
        const y = r * rh + oy;
        if (x > S || y > S || x + 128 < 0 || y + rh < 0) return;
        roundRect(ctx, x + 3, y + 3, 122, rh - 6, 6);
        ctx.fillStyle = hsl(195, 0.1, l);
        ctx.fill();
      });
    }
  }
  // Damp streaks & moss
  for (let i = 0; i < 26; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const h = 40 + rand() * 120;
    wrapDraw(S, (ox, oy) => {
      const g = ctx.createLinearGradient(0, y + oy, 0, y + oy + h);
      g.addColorStop(0, 'rgba(5, 10, 12, 0.5)');
      g.addColorStop(1, 'rgba(5, 10, 12, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + ox, y + oy, 4 + rand() * 6, h);
    });
  }
  for (let i = 0; i < 14; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rr = 10 + rand() * 26;
    wrapDraw(S, (ox, oy) => {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr);
      g.addColorStop(0, 'rgba(48, 82, 52, 0.4)');
      g.addColorStop(1, 'rgba(48, 82, 52, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - rr, y + oy - rr, rr * 2, rr * 2);
    });
  }
  applyNoise(ctx, S, tileNoise(S, 32, 302, 4), 0.55);
  return canvas;
}

function genMarble(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const veins = tileNoise(S, 4, 401, 5);
  const veins2 = tileNoise(S, 8, 402, 4);
  const T = 128;
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const dark = (Math.floor(x / T) + Math.floor(y / T)) % 2 === 0;
      const ridge = Math.pow(1 - Math.abs(2 * veins[i] - 1), 14);
      const ridgeB = Math.pow(1 - Math.abs(2 * veins2[i] - 1), 20);
      let r: number;
      let g: number;
      let b: number;
      if (dark) {
        const base = 14 + veins2[i] * 10;
        r = base + ridge * 120 + ridgeB * 40;
        g = base + ridge * 96 + ridgeB * 34;
        b = base + 2 + ridge * 52 + ridgeB * 20;
      } else {
        const base = 220 + veins2[i] * 18;
        r = base - ridge * 90 - ridgeB * 40;
        g = base - 6 - ridge * 92 - ridgeB * 40;
        b = base - 22 - ridge * 90 - ridgeB * 38;
      }
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = g;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Gold inlay borders + deco diamonds at intersections
  ctx.strokeStyle = '#c99b45';
  ctx.lineWidth = 3;
  for (let k = 0; k <= S; k += T) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k, S);
    ctx.moveTo(0, k);
    ctx.lineTo(S, k);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(201, 155, 69, 0.55)';
  ctx.lineWidth = 1;
  for (let k = 0; k <= S; k += T) {
    ctx.beginPath();
    ctx.moveTo(k + 7, 0);
    ctx.lineTo(k + 7, S);
    ctx.moveTo(k - 7, 0);
    ctx.lineTo(k - 7, S);
    ctx.moveTo(0, k + 7);
    ctx.lineTo(S, k + 7);
    ctx.moveTo(0, k - 7);
    ctx.lineTo(S, k - 7);
    ctx.stroke();
  }
  for (let y = 0; y <= S; y += T) {
    for (let x = 0; x <= S; x += T) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#d8ac55';
      ctx.fillRect(-11, -11, 22, 22);
      ctx.fillStyle = '#0d0e11';
      ctx.fillRect(-6, -6, 12, 12);
      ctx.fillStyle = '#e8c070';
      ctx.fillRect(-2.5, -2.5, 5, 5);
      ctx.restore();
    }
  }
  return canvas;
}

function genParquet(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(501);
  const W = 32;
  ctx.fillStyle = '#1e0f07';
  ctx.fillRect(0, 0, S, S);
  const drawPlank = (x: number, y: number, w: number, h: number, horizontal: boolean) => {
    const l = 0.26 + rand() * 0.12;
    const hue = 22 + rand() * 8;
    ctx.fillStyle = hsl(hue, 0.55, l);
    ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
    ctx.strokeStyle = hsl(hue, 0.5, l - 0.08, 0.6);
    ctx.lineWidth = 1;
    const lines = 4;
    for (let k = 0; k < lines; k++) {
      ctx.beginPath();
      const phase = rand() * 6;
      if (horizontal) {
        const yy = y + 4 + (k / lines) * (h - 6) + rand() * 3;
        for (let t = 0; t <= w; t += 4) ctx.lineTo(x + t, yy + Math.sin(t * 0.08 + phase) * 1.4);
      } else {
        const xx = x + 4 + (k / lines) * (w - 6) + rand() * 3;
        for (let t = 0; t <= h; t += 4) ctx.lineTo(xx + Math.sin(t * 0.08 + phase) * 1.4, y + t);
      }
      ctx.stroke();
    }
    // bevel highlight
    ctx.fillStyle = 'rgba(255, 210, 160, 0.08)';
    if (horizontal) ctx.fillRect(x + 1, y + 1, w - 2, 2);
    else ctx.fillRect(x + 1, y + 1, 2, h - 2);
  };
  // Herringbone: staircases H_k at (k,k), V_k at (k,k+1), translated by (2,-2)·s; period 4W.
  for (let s = -12; s <= 12; s++) {
    for (let k = -24; k <= 40; k++) {
      const cx = k + 2 * s;
      const cy = k - 2 * s;
      const hx = cx * W;
      const hy = cy * W;
      if (hx < S + W && hy < S + W && hx + 2 * W > -W && hy + 2 * W > -W) {
        drawPlank(hx, hy, 2 * W, W, true);
        drawPlank(cx * W, (cy + 1) * W, W, 2 * W, false);
      }
    }
  }
  applyNoise(ctx, S, tileNoise(S, 32, 502, 3), 0.25);
  return canvas;
}

function genCreakyBoards(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(601);
  ctx.fillStyle = '#0b0805';
  ctx.fillRect(0, 0, S, S);
  const rows = [56, 72, 60, 68, 52, 76, 64, 64];
  let y = 0;
  for (const rh of rows) {
    let x = rand() * 120;
    const start = x;
    while (x < start + S) {
      const w = Math.min(120 + rand() * 160, start + S - x);
      const l = 0.27 + rand() * 0.13;
      const hue = 28 + rand() * 10;
      const lifted = rand() < 0.3;
      const nails: Array<[number, number]> = [];
      const cracks: Array<[number, number, number]> = [];
      for (let k = 0; k < 2; k++) nails.push([6 + rand() * 4, 10 + k * (rh - 26)]);
      for (let k = 0; k < 2; k++) nails.push([w - 12 + rand() * 4, 10 + k * (rh - 26)]);
      const crackCount = rand() < 0.65 ? 1 + Math.floor(rand() * 2) : 0;
      for (let k = 0; k < crackCount; k++) cracks.push([20 + rand() * (w - 40), 6 + rand() * (rh - 12), 30 + rand() * 60]);
      const grainPhase = rand() * 10;
      const xx = x;
      const yy = y;
      wrapDraw(S, (ox, oy) => {
        const px = xx + ox;
        const py = yy + oy;
        if (px > S || py > S || px + w < 0 || py + rh < 0) return;
        // Wide gaps between boards
        ctx.fillStyle = hsl(hue, 0.22, l);
        ctx.fillRect(px + 3, py + 3, w - 6, rh - 6);
        // Weathered grain
        ctx.strokeStyle = hsl(hue, 0.2, l - 0.1, 0.55);
        ctx.lineWidth = 1;
        for (let g = 0; g < 7; g++) {
          ctx.beginPath();
          const gy = py + 6 + (g / 7) * (rh - 10);
          for (let t = 0; t <= w - 6; t += 5) ctx.lineTo(px + 3 + t, gy + Math.sin(t * 0.05 + grainPhase + g) * 2.2);
          ctx.stroke();
        }
        // Lifted / warped board: dark shadow along one edge, pale worn top
        if (lifted) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
          ctx.fillRect(px + 3, py + rh - 9, w - 6, 6);
          ctx.fillStyle = 'rgba(255, 225, 180, 0.12)';
          ctx.fillRect(px + 3, py + 3, w - 6, 5);
        }
        // Splitting cracks
        ctx.strokeStyle = 'rgba(8, 5, 2, 0.9)';
        ctx.lineWidth = 2;
        for (const [cx, cy, len] of cracks) {
          ctx.beginPath();
          ctx.moveTo(px + cx, py + cy);
          let qx = px + cx;
          let qy = py + cy;
          for (let s2 = 0; s2 < 6; s2++) {
            qx += len / 6;
            qy += (Math.sin(s2 * 2.3 + cx) * 3);
            ctx.lineTo(qx, Math.max(py + 4, Math.min(py + rh - 4, qy)));
          }
          ctx.stroke();
        }
        // Loose nail heads
        for (const [nx, ny] of nails) {
          ctx.fillStyle = '#1a1612';
          ctx.beginPath();
          ctx.arc(px + nx, py + ny + 4, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(220, 200, 170, 0.5)';
          ctx.beginPath();
          ctx.arc(px + nx - 0.8, py + ny + 3.2, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      x += w;
    }
    y += rh;
  }
  applyNoise(ctx, S, tileNoise(S, 24, 602, 4), 0.45);
  return canvas;
}

function genBrassCatwalk(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  ctx.fillStyle = '#050403';
  ctx.fillRect(0, 0, S, S);
  const cell = 32;
  // Holes: dark void with slight depth gradient
  for (let y = 0; y < S; y += cell) {
    for (let x = 0; x < S; x += cell) {
      const g = ctx.createLinearGradient(x, y, x, y + cell);
      g.addColorStop(0, '#020202');
      g.addColorStop(1, '#14100a');
      ctx.fillStyle = g;
      ctx.fillRect(x + 6, y + 6, cell - 12, cell - 12);
    }
  }
  // Brass bars
  const barGrad = (vertical: boolean, p: number) => {
    const g = vertical ? ctx.createLinearGradient(p - 4, 0, p + 4, 0) : ctx.createLinearGradient(0, p - 4, 0, p + 4);
    g.addColorStop(0, '#6e5220');
    g.addColorStop(0.5, '#e0b860');
    g.addColorStop(1, '#5c4318');
    return g;
  };
  for (let p = 0; p <= S; p += cell) {
    ctx.fillStyle = barGrad(false, p);
    ctx.fillRect(0, p - 5, S, 10);
    ctx.fillStyle = barGrad(true, p);
    ctx.fillRect(p - 5, 0, 10, S);
  }
  // Rivets at intersections
  for (let y = 0; y <= S; y += cell) {
    for (let x = 0; x <= S; x += cell) {
      const g = ctx.createRadialGradient(x - 1.5, y - 1.5, 0.5, x, y, 5);
      g.addColorStop(0, '#fff0c0');
      g.addColorStop(0.5, '#b88a3a');
      g.addColorStop(1, '#3a2a10');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  applyNoise(ctx, S, tileNoise(S, 16, 701, 3), 0.3);
  return canvas;
}

function genDomeStone(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(801);
  ctx.fillStyle = '#3a4150';
  ctx.fillRect(0, 0, S, S);
  for (let r = 0; r < 8; r++) {
    const off = r % 2 === 0 ? 0 : 64;
    for (let c = 0; c < 4; c++) {
      const l = 0.5 + rand() * 0.1;
      wrapDraw(S, (ox, oy) => {
        const x = c * 128 + off + ox;
        const y = r * 64 + oy;
        if (x > S || y > S || x + 128 < 0 || y + 64 < 0) return;
        ctx.fillStyle = hsl(218, 0.13, l);
        ctx.fillRect(x + 2, y + 2, 124, 60);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(x + 2, y + 2, 124, 3);
      });
    }
  }
  applyNoise(ctx, S, tileNoise(S, 32, 802, 5), 0.3);
  // Starlit mica sparkles
  for (let i = 0; i < 90; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rr = 0.6 + rand() * 1.6;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rr * 3);
    g.addColorStop(0, 'rgba(235, 245, 255, 0.95)');
    g.addColorStop(1, 'rgba(200, 220, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - rr * 3, y - rr * 3, rr * 6, rr * 6);
  }
  return canvas;
}

function genCarpet(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  ctx.fillStyle = '#4a0c18';
  ctx.fillRect(0, 0, S, S);
  applyNoise(ctx, S, tileNoise(S, 64, 901, 3), 0.45);
  // Deco diamond lattice + sunburst fans
  ctx.strokeStyle = 'rgba(214, 168, 83, 0.7)';
  ctx.lineWidth = 2;
  for (let k = -S; k <= 2 * S; k += 128) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + S, S);
    ctx.moveTo(k + S, 0);
    ctx.lineTo(k, S);
    ctx.stroke();
  }
  const fan = (cx: number, cy: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = 'rgba(214, 168, 83, 0.85)';
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(14, 0);
    ctx.lineTo(0, 14);
    ctx.lineTo(-14, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4a0c18';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(7, 0);
    ctx.lineTo(0, 7);
    ctx.lineTo(-7, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(214, 168, 83, 0.45)';
    ctx.lineWidth = 1;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * 18, Math.sin(ang) * 18);
      ctx.lineTo(Math.cos(ang) * 30, Math.sin(ang) * 30);
      ctx.stroke();
    }
    ctx.restore();
  };
  wrapDraw(S, (ox, oy) => {
    fan(64 + ox, 0 + oy);
    fan(192 + ox, 128 + oy);
    fan(64 + ox, 256 + oy);
    fan(0 + ox, 64 + oy);
    fan(128 + ox, 192 + oy);
  });
  return canvas;
}

function genShadowAlcove(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  ctx.fillStyle = 'rgba(3, 4, 12, 0.62)';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(70, 90, 160, 0.32)';
  ctx.lineWidth = 2;
  for (let k = -S; k <= 2 * S; k += 16) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + S, S);
    ctx.stroke();
  }
  return canvas;
}

function genHedge(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(1001);
  ctx.fillStyle = '#0b1a10';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 1400; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const rx = 3 + rand() * 5;
    const ry = 1.8 + rand() * 2.5;
    const ang = rand() * Math.PI;
    const l = 0.12 + rand() * 0.22;
    const hue = 105 + rand() * 30;
    wrapDraw(S, (ox, oy) => {
      if (x + ox < -10 || x + ox > S + 10 || y + oy < -10 || y + oy > S + 10) return;
      ctx.fillStyle = hsl(hue, 0.45, l);
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, rx, ry, ang, 0, Math.PI * 2);
      ctx.fill();
      if (l > 0.25) {
        ctx.fillStyle = 'rgba(190, 230, 170, 0.18)';
        ctx.beginPath();
        ctx.ellipse(x + ox - 1, y + oy - 0.6, rx * 0.5, ry * 0.4, ang, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }
  return canvas;
}

function genMasonry(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(1101);
  ctx.fillStyle = '#6f6a62';
  ctx.fillRect(0, 0, S, S);
  const rh = 64;
  for (let r = 0; r < S / rh; r++) {
    const off = r % 2 === 0 ? 0 : 64;
    for (let c = 0; c < 4; c++) {
      const l = 0.72 + rand() * 0.12;
      wrapDraw(S, (ox, oy) => {
        const x = c * 128 + off + ox;
        const y = r * rh + oy;
        if (x > S || y > S || x + 128 < 0 || y + rh < 0) return;
        ctx.fillStyle = hsl(36, 0.08, l);
        ctx.fillRect(x + 3, y + 3, 122, rh - 6);
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(x + 3, y + 3, 122, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(x + 3, y + rh - 6, 122, 3);
      });
    }
  }
  applyNoise(ctx, S, tileNoise(S, 32, 1102, 5), 0.35);
  return canvas;
}

function genBrass(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(1201);
  ctx.fillStyle = '#c49a48';
  ctx.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y++) {
    const l = 0.5 + (rand() - 0.5) * 0.18;
    ctx.fillStyle = hsl(40, 0.52, l, 0.5);
    ctx.fillRect(0, y, S, 1);
  }
  applyNoise(ctx, S, tileNoise(S, 8, 1202, 3), 0.18);
  return canvas;
}

function genWoodDark(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  const n = tileNoise(S, 4, 1301, 4);
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const ring = Math.sin((y / S) * Math.PI * 2 * 9 + n[i] * 9) * 0.5 + 0.5;
      const v = 0.6 + ring * 0.4;
      img.data[i * 4] = 92 * v;
      img.data[i * 4 + 1] = 38 * v;
      img.data[i * 4 + 2] = 24 * v;
      img.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function genIron(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  ctx.fillStyle = '#2b2e34';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#15171b';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, S, S);
  ctx.strokeRect(0, 0, S / 2, S);
  for (let k = 12; k < S; k += 24) {
    for (const x of [8, S / 2 - 8, S / 2 + 8, S - 8]) {
      const g = ctx.createRadialGradient(x - 1, k - 1, 0.5, x, k, 4);
      g.addColorStop(0, '#9aa0aa');
      g.addColorStop(1, '#1a1c20');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, k, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const rust = tileNoise(S, 8, 1401, 4);
  const img = ctx.getImageData(0, 0, S, S);
  for (let i = 0; i < rust.length; i++) {
    const r = Math.max(0, rust[i] - 0.58) * 2.4;
    img.data[i * 4] = img.data[i * 4] * (1 - r) + 110 * r;
    img.data[i * 4 + 1] = img.data[i * 4 + 1] * (1 - r) + 52 * r;
    img.data[i * 4 + 2] = img.data[i * 4 + 2] * (1 - r) + 24 * r;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function genBooks(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const rand = mulberry32(1501);
  ctx.fillStyle = '#2a120a';
  ctx.fillRect(0, 0, S, S);
  const shelves = 4;
  const sh = S / shelves;
  const palette = [
    [350, 0.55, 0.28],
    [210, 0.45, 0.25],
    [140, 0.35, 0.22],
    [40, 0.6, 0.35],
    [20, 0.5, 0.3],
    [270, 0.3, 0.25],
    [190, 0.4, 0.3],
    [0, 0.0, 0.12],
  ];
  for (let s = 0; s < shelves; s++) {
    const y0 = s * sh;
    ctx.fillStyle = '#120804';
    ctx.fillRect(0, y0, S, sh);
    let x = 4;
    while (x < S - 4) {
      const w = Math.min(10 + rand() * 16, S - 4 - x);
      if (rand() < 0.06) {
        // leaning gap
        x += w;
        continue;
      }
      const hgt = sh * (0.66 + rand() * 0.26);
      const [h, sat, l] = palette[Math.floor(rand() * palette.length)];
      const top = y0 + sh - 12 - hgt;
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, hsl(h, sat, l * 0.7));
      g.addColorStop(0.4, hsl(h, sat, l * 1.15));
      g.addColorStop(1, hsl(h, sat, l * 0.6));
      ctx.fillStyle = g;
      ctx.fillRect(x, top, w - 1, hgt);
      ctx.fillStyle = 'rgba(222, 180, 90, 0.8)';
      ctx.fillRect(x + 1, top + hgt * 0.18, w - 3, 2);
      ctx.fillRect(x + 1, top + hgt * 0.78, w - 3, 2);
      if (w > 14) ctx.fillRect(x + w / 2 - 2, top + hgt * 0.42, 3, 8);
      x += w;
    }
    // shelf board
    const sg = ctx.createLinearGradient(0, y0 + sh - 12, 0, y0 + sh);
    sg.addColorStop(0, '#6a3218');
    sg.addColorStop(1, '#2a1208');
    ctx.fillStyle = sg;
    ctx.fillRect(0, y0 + sh - 12, S, 12);
  }
  return canvas;
}

function genSlab(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  ctx.fillStyle = '#8a8680';
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(30, 28, 26, 0.55)';
  ctx.lineWidth = 2;
  for (let k = 0; k <= S; k += 128) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k, S);
    ctx.moveTo(0, k);
    ctx.lineTo(S, k);
    ctx.stroke();
  }
  applyNoise(ctx, S, tileNoise(S, 16, 1601, 5), 0.4);
  return canvas;
}

function genPortrait(kind: 'sol' | 'luna' | 'comet'): HTMLCanvasElement {
  const W = 160;
  const H = 200;
  const { canvas, ctx } = makeCanvas(W, H);
  const bg = kind === 'sol' ? ['#5a1410', '#2a0806'] : kind === 'luna' ? ['#14203e', '#070b18'] : ['#123222', '#06140c'];
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, bg[0]);
  g.addColorStop(1, bg[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2;
  const cy = H * 0.42;
  ctx.save();
  if (kind === 'sol') {
    ctx.strokeStyle = '#f0c060';
    ctx.lineWidth = 3;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 26, cy + Math.sin(a) * 26);
      ctx.lineTo(cx + Math.cos(a) * (i % 2 ? 44 : 56), cy + Math.sin(a) * (i % 2 ? 44 : 56));
      ctx.stroke();
    }
    const sg = ctx.createRadialGradient(cx, cy, 2, cx, cy, 24);
    sg.addColorStop(0, '#fff2c0');
    sg.addColorStop(1, '#e09a30');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'luna') {
    const mg = ctx.createRadialGradient(cx - 6, cy - 6, 2, cx, cy, 36);
    mg.addColorStop(0, '#f4f2ea');
    mg.addColorStop(1, '#a8b0c8');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = bg[0];
    ctx.beginPath();
    ctx.arc(cx + 16, cy - 8, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8e4d8';
    for (let i = 0; i < 12; i++) {
      ctx.fillRect(14 + ((i * 47) % (W - 28)), 16 + ((i * 31) % 70), 2, 2);
    }
  } else {
    const tg = ctx.createLinearGradient(cx + 40, cy - 40, cx - 30, cy + 30);
    tg.addColorStop(0, 'rgba(160, 255, 210, 0)');
    tg.addColorStop(1, 'rgba(200, 255, 230, 0.9)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(cx + 54, cy - 50);
    ctx.lineTo(cx - 20, cy + 12);
    ctx.lineTo(cx - 32, cy + 26);
    ctx.lineTo(cx - 10, cy + 22);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f6fff8';
    ctx.beginPath();
    ctx.arc(cx - 24, cy + 22, 9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // Title cartouche (purely narrative — no raw numerals)
  const title = kind === 'sol' ? 'HIGH MERIDIAN' : kind === 'luna' ? 'LOW TIDE' : 'HARBINGER';
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(16, H - 56, W - 32, 26);
  ctx.fillStyle = '#e8c070';
  ctx.font = 'bold 12px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, cx, H - 43);
  // Gilt frame
  ctx.strokeStyle = '#b8862e';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, W - 14, H - 14);
  ctx.strokeStyle = '#f2cd72';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, W - 6, H - 6);
  ctx.strokeRect(15, 15, W - 30, H - 30);
  return canvas;
}

function genGlobe(): HTMLCanvasElement {
  const W = 256;
  const H = 128;
  const { canvas, ctx } = makeCanvas(W, H);
  const n = tileNoise(W, 6, 1701, 5);
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = n[(y * 2) * W + x];
      const land = v > 0.53;
      const i = (y * W + x) * 4;
      if (land) {
        img.data[i] = 176;
        img.data[i + 1] = 140;
        img.data[i + 2] = 86;
      } else {
        img.data[i] = 40;
        img.data[i + 1] = 70;
        img.data[i + 2] = 78;
      }
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = 'rgba(236, 200, 120, 0.55)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += 21) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  return canvas;
}

function genXrayGrid(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  ctx.clearRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(110, 230, 255, 0.35)';
  ctx.lineWidth = 1;
  for (let k = 0; k <= S; k += 32) {
    ctx.beginPath();
    ctx.moveTo(k + 0.5, 0);
    ctx.lineTo(k + 0.5, S);
    ctx.moveTo(0, k + 0.5);
    ctx.lineTo(S, k + 0.5);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(150, 245, 255, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.lineTo(1, S);
  ctx.moveTo(0, 1);
  ctx.lineTo(S, 1);
  ctx.stroke();
  return canvas;
}

function genGlow(): HTMLCanvasElement {
  const S = 128;
  const { canvas, ctx } = makeCanvas(S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return canvas;
}

function genVignette(): HTMLCanvasElement {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S);
  const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.18, S / 2, S / 2, S * 0.72);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return canvas;
}

function genRingSoft(): HTMLCanvasElement {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.9, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.96, 'rgba(255,255,255,0.4)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return canvas;
}

const GENERATORS: Record<TextureKey, () => HTMLCanvasElement> = {
  cobble_exterior: genCobble,
  water: genWater,
  cistern_stone: genCisternStone,
  foyer_marble: genMarble,
  wood_parquet: genParquet,
  creaky_boards: genCreakyBoards,
  brass_catwalk: genBrassCatwalk,
  dome_stone: genDomeStone,
  shadow_alcove: genShadowAlcove,
  carpet_runner: genCarpet,
  hedge: genHedge,
  masonry: genMasonry,
  brass: genBrass,
  wood_dark: genWoodDark,
  iron: genIron,
  books: genBooks,
  slab: genSlab,
  portrait_sol: () => genPortrait('sol'),
  portrait_luna: () => genPortrait('luna'),
  portrait_comet: () => genPortrait('comet'),
  globe: genGlobe,
  xray_grid: genXrayGrid,
  glow: genGlow,
  vignette: genVignette,
  ring_soft: genRingSoft,
};

const NON_REPEATING: ReadonlySet<TextureKey> = new Set<TextureKey>([
  'portrait_sol',
  'portrait_luna',
  'portrait_comet',
  'glow',
  'vignette',
  'ring_soft',
]);

/** Keys that have a meaningful height field and receive a derived bump map. */
const BUMPED: ReadonlySet<TextureKey> = new Set<TextureKey>([
  'cobble_exterior',
  'cistern_stone',
  'creaky_boards',
  'wood_parquet',
  'brass_catwalk',
  'dome_stone',
  'masonry',
  'hedge',
  'iron',
  'slab',
  'carpet_runner',
]);

export class TextureLibrary {
  private readonly colorCache = new Map<TextureKey, THREE.CanvasTexture>();
  private readonly bumpCache = new Map<TextureKey, THREE.CanvasTexture>();
  private readonly canvases = new Map<TextureKey, HTMLCanvasElement>();
  private readonly anisotropy: number;

  constructor(maxAnisotropy = 8) {
    this.anisotropy = Math.max(1, Math.min(16, maxAnisotropy));
  }

  private canvasFor(key: TextureKey): HTMLCanvasElement {
    let c = this.canvases.get(key);
    if (!c) {
      c = GENERATORS[key]();
      this.canvases.set(key, c);
    }
    return c;
  }

  private configure(tex: THREE.CanvasTexture, key: TextureKey): void {
    if (NON_REPEATING.has(key)) {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    } else {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    tex.anisotropy = this.anisotropy;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
  }

  get(key: TextureKey): THREE.CanvasTexture {
    let tex = this.colorCache.get(key);
    if (!tex) {
      tex = new THREE.CanvasTexture(this.canvasFor(key));
      tex.colorSpace = THREE.SRGBColorSpace;
      this.configure(tex, key);
      this.colorCache.set(key, tex);
    }
    return tex;
  }

  hasBump(key: TextureKey): boolean {
    return BUMPED.has(key);
  }

  /** Grayscale height map derived from the color canvas luminance. */
  getBump(key: TextureKey): THREE.CanvasTexture {
    let tex = this.bumpCache.get(key);
    if (!tex) {
      const src = this.canvasFor(key);
      const { canvas, ctx } = makeCanvas(src.width, src.height);
      ctx.drawImage(src, 0, 0);
      const img = ctx.getImageData(0, 0, src.width, src.height);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        d[i] = d[i + 1] = d[i + 2] = l;
      }
      ctx.putImageData(img, 0, 0);
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.NoColorSpace;
      this.configure(tex, key);
      this.bumpCache.set(key, tex);
    }
    return tex;
  }

  dispose(): void {
    for (const t of this.colorCache.values()) t.dispose();
    for (const t of this.bumpCache.values()) t.dispose();
    this.colorCache.clear();
    this.bumpCache.clear();
    this.canvases.clear();
  }
}

/** Renders a short label to a transparent canvas texture (used for X-ray floor tags). */
export function makeLabelTexture(
  text: string,
  options: { color?: string; font?: string; width?: number; height?: number; glow?: string } = {},
): THREE.CanvasTexture {
  const width = options.width ?? 512;
  const height = options.height ?? 96;
  const { canvas, ctx } = makeCanvas(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.font = options.font ?? '600 44px Cinzel, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (options.glow) {
    ctx.shadowColor = options.glow;
    ctx.shadowBlur = 14;
  }
  ctx.fillStyle = options.color ?? '#bff4ff';
  ctx.fillText(text, width / 2, height / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}
