import * as THREE from 'three';
import type { BumpPatternId } from './types';

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise(x * freq, y * freq);
    freq *= 2;
    amp *= 0.5;
  }
  return value;
}

/**
 * Generates zero-dependency procedural grayscale bump maps for surface finishing.
 * Data maps remain in linear color space (NoColorSpace).
 */
export function createBumpTexture(
  pattern: BumpPatternId,
  maxAnisotropy = 4
): THREE.CanvasTexture | null {
  if (pattern === 'none') return null;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      let val = 128;

      if (pattern === 'clay') {
        // Fine tactile sculptor's clay micro-grain with gentle directional smear
        const grain = fbm(u * 18, v * 18, 3);
        const streak = valueNoise(u * 8, v * 46) * 0.4;
        val = Math.round(70 + (grain * 0.68 + streak * 0.32) * 145);
      } else if (pattern === 'chisel') {
        // Rhythmic rake/chisel strokes
        const wave = Math.sin((u * 14 + fbm(u * 4, v * 4, 2) * 1.4) * Math.PI * 2);
        const micro = hash2D(x, y) * 0.18;
        val = Math.round(128 + wave * 75 + micro * 40);
      } else if (pattern === 'stone') {
        // Porous limestone / travertine pits
        const base = fbm(u * 12, v * 12, 4);
        const pit = valueNoise(u * 38, v * 38) < 0.22 ? -0.45 : 0;
        val = THREE.MathUtils.clamp(Math.round((base + pit) * 235), 10, 245);
      } else if (pattern === 'brushed') {
        // Fine anisotropic horizontal brushed grain
        const line = valueNoise(u * 3.5, v * 140);
        const shimmer = hash2D(Math.floor(u * 40), y) * 0.2;
        val = Math.round(65 + (line * 0.8 + shimmer * 0.2) * 165);
      } else if (pattern === 'hammered') {
        // Dimpled forged metal facets via cellular distance
        const gx = u * 10;
        const gy = v * 10;
        const cx = Math.floor(gx);
        const cy = Math.floor(gy);
        let minD = 9;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const px = cx + ox + hash2D(cx + ox, cy + oy) * 0.85;
            const py = cy + oy + hash2D((cx + ox) * 2.1, (cy + oy) * 1.7) * 0.85;
            const d = Math.hypot(gx - px, gy - py);
            if (d < minD) minD = d;
          }
        }
        val = THREE.MathUtils.clamp(Math.round(minD * 220), 0, 255);
      }

      const i = (y * size + x) * 4;
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft radial contact shadow plane texture to ground the sculpted model.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, half * 0.08, half, half, half);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(0.75, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
