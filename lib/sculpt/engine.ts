import * as THREE from 'three';
import type {
  ClipAxis,
  FalloffType,
  SculptBrushId,
  SymmetryState,
} from './types';
import {
  createSculptMeshData,
  syncDisplayColors,
  type SculptMeshData,
} from './primitives';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _symCenter = new THREE.Vector3();
const _symNormal = new THREE.Vector3();
const _symDelta = new THREE.Vector3();
const _proj = new THREE.Vector3();

/** Evaluates brush radial falloff in [0..1] for normalized distance t in [0..1]. */
export function evaluateFalloff(t: number, type: FalloffType): number {
  if (t >= 1) return 0;
  if (t <= 0) return 1;
  switch (type) {
    case 'smooth': {
      // Smooth cubic hermite (cosine-like feel)
      const u = 1 - t * t;
      return u * u;
    }
    case 'sharp': {
      // Crisp pinch/crease falloff
      const u = 1 - t;
      return u * u * u;
    }
    case 'sphere':
      return Math.sqrt(Math.max(0, 1 - t * t));
    case 'flat':
      return t < 0.72 ? 1 : Math.pow(1 - (t - 0.72) / 0.28, 1.8);
    default: {
      const u = 1 - t * t;
      return u * u;
    }
  }
}

/** Generates mirrored symmetry sign tuples (always includes [1,1,1]). */
export function getSymmetrySigns(sym: SymmetryState): [number, number, number][] {
  const xs = sym.x ? [1, -1] : [1];
  const ys = sym.y ? [1, -1] : [1];
  const zs = sym.z ? [1, -1] : [1];
  const out: [number, number, number][] = [];
  for (const sx of xs) {
    for (const sy of ys) {
      for (const sz of zs) {
        out.push([sx, sy, sz]);
      }
    }
  }
  return out;
}

export interface GrabCache {
  indices: number[];
  weights: number[];
  sign: [number, number, number];
}

/** Captures vertices under the brush at drag start for responsive Grab/Move sculpting. */
export function beginGrabStroke(
  meshData: SculptMeshData,
  centerLocal: THREE.Vector3,
  radius: number,
  falloff: FalloffType,
  symmetry: SymmetryState
): GrabCache[] {
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;
  const masks = meshData.masks;
  const r2 = radius * radius;
  const signs = getSymmetrySigns(symmetry);
  const caches: GrabCache[] = [];

  for (const [sx, sy, sz] of signs) {
    const cx = centerLocal.x * sx;
    const cy = centerLocal.y * sy;
    const cz = centerLocal.z * sz;
    const indices: number[] = [];
    const weights: number[] = [];

    for (let i = 0; i < meshData.vertexCount; i++) {
      const unmasked = 1 - masks[i];
      if (unmasked <= 0.001) continue;
      const i3 = i * 3;
      const dx = pos[i3] - cx;
      const dy = pos[i3 + 1] - cy;
      const dz = pos[i3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const w = evaluateFalloff(Math.sqrt(d2) / radius, falloff) * unmasked;
      if (w > 0.001) {
        indices.push(i);
        weights.push(w);
      }
    }
    caches.push({ indices, weights, sign: [sx, sy, sz] });
  }
  return caches;
}

/** Applies a Grab stroke delta in local mesh space across captured symmetry clusters. */
export function applyGrabStroke(
  meshData: SculptMeshData,
  caches: GrabCache[],
  deltaLocal: THREE.Vector3,
  strength: number
): boolean {
  const posAttr = meshData.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  let moved = false;

  for (const cache of caches) {
    const [sx, sy, sz] = cache.sign;
    _symDelta.set(deltaLocal.x * sx * strength, deltaLocal.y * sy * strength, deltaLocal.z * sz * strength);
    for (let k = 0; k < cache.indices.length; k++) {
      const i3 = cache.indices[k] * 3;
      const w = cache.weights[k];
      pos[i3] += _symDelta.x * w;
      pos[i3 + 1] += _symDelta.y * w;
      pos[i3 + 2] += _symDelta.z * w;
      moved = true;
    }
  }

  if (moved) {
    posAttr.needsUpdate = true;
    meshData.geometry.computeVertexNormals();
  }
  return moved;
}

/**
 * Applies one dab of a sculpting brush directly onto welded BufferGeometry.
 * Respects masks, falloff curves, invert mode, and X/Y/Z symmetry mirroring.
 */
export function applySculptStroke(
  meshData: SculptMeshData,
  brush: SculptBrushId,
  centerLocal: THREE.Vector3,
  normalLocal: THREE.Vector3,
  radius: number,
  strength: number,
  invert: boolean,
  falloff: FalloffType,
  symmetry: SymmetryState
): boolean {
  if (brush === 'grab') return false;

  const posAttr = meshData.geometry.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = meshData.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const norm = normAttr.array as Float32Array;
  const masks = meshData.masks;
  const r2 = radius * radius;
  const dirSign = invert ? -1 : 1;
  const signs = getSymmetrySigns(symmetry);

  // Calibrate subtle, tactile stroke magnitude relative to brush radius
  const amp = radius * 0.085 * strength * dirSign;
  let modified = false;

  // Scratch copy for smooth brush to prevent directional sweep bias
  let smoothSnapshot: Float32Array | null = null;
  if (brush === 'smooth') {
    smoothSnapshot = new Float32Array(pos);
  }

  for (const [sx, sy, sz] of signs) {
    _symCenter.set(centerLocal.x * sx, centerLocal.y * sy, centerLocal.z * sz);
    _symNormal.set(normalLocal.x * sx, normalLocal.y * sy, normalLocal.z * sz).normalize();

    const affected: number[] = [];
    const weights: number[] = [];

    // Plane center & normal for flatten / clay brushes
    let planeDistSum = 0;
    let avgNx = 0,
      avgNy = 0,
      avgNz = 0;
    let wSum = 0;

    for (let i = 0; i < meshData.vertexCount; i++) {
      const unmasked = 1 - masks[i];
      if (unmasked <= 0.001) continue;
      const i3 = i * 3;
      const dx = pos[i3] - _symCenter.x;
      const dy = pos[i3 + 1] - _symCenter.y;
      const dz = pos[i3 + 2] - _symCenter.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;

      const t = Math.sqrt(d2) / radius;
      const w = evaluateFalloff(t, falloff) * unmasked;
      if (w <= 0.001) continue;

      affected.push(i);
      weights.push(w);

      if (brush === 'flatten' || brush === 'clay') {
        avgNx += norm[i3] * w;
        avgNy += norm[i3 + 1] * w;
        avgNz += norm[i3 + 2] * w;
        planeDistSum += (pos[i3] * _symNormal.x + pos[i3 + 1] * _symNormal.y + pos[i3 + 2] * _symNormal.z) * w;
        wSum += w;
      }
    }

    if (affected.length === 0) continue;
    modified = true;

    let planeD = 0;
    if ((brush === 'flatten' || brush === 'clay') && wSum > 0) {
      _n.set(avgNx, avgNy, avgNz);
      if (_n.lengthSq() > 1e-6) {
        _n.normalize();
      } else {
        _n.copy(_symNormal);
      }
      if (brush === 'flatten') {
        // Compute average projection along averaged normal
        let sum = 0;
        for (let k = 0; k < affected.length; k++) {
          const i3 = affected[k] * 3;
          sum += (pos[i3] * _n.x + pos[i3 + 1] * _n.y + pos[i3 + 2] * _n.z) * weights[k];
        }
        planeD = sum / wSum;
      } else {
        planeD = planeDistSum / wSum;
      }
    }

    for (let k = 0; k < affected.length; k++) {
      const idx = affected[k];
      const i3 = idx * 3;
      const w = weights[k];

      if (brush === 'draw') {
        pos[i3] += _symNormal.x * amp * w;
        pos[i3 + 1] += _symNormal.y * amp * w;
        pos[i3 + 2] += _symNormal.z * amp * w;
      } else if (brush === 'inflate') {
        pos[i3] += norm[i3] * amp * w;
        pos[i3 + 1] += norm[i3 + 1] * amp * w;
        pos[i3 + 2] += norm[i3 + 2] * amp * w;
      } else if (brush === 'clay') {
        // Clay buildup pushes along surface normal toward a gently offset plane
        const targetOffset = radius * 0.095 * dirSign;
        const px = pos[i3];
        const py = pos[i3 + 1];
        const pz = pos[i3 + 2];
        const currentD = px * _symNormal.x + py * _symNormal.y + pz * _symNormal.z;
        const desiredD = planeD + targetOffset;
        const diff = desiredD - currentD;
        // Build up or carve down smoothly without spiky runaway
        const move = Math.sign(dirSign) * Math.max(0, diff * dirSign) * Math.min(0.6, strength * 0.42) * w;
        const delta = Math.abs(move) > 0 ? move : amp * 0.45 * w;
        pos[i3] += _symNormal.x * delta;
        pos[i3 + 1] += _symNormal.y * delta;
        pos[i3 + 2] += _symNormal.z * delta;
      } else if (brush === 'flatten') {
        const px = pos[i3];
        const py = pos[i3 + 1];
        const pz = pos[i3 + 2];
        const d = px * _n.x + py * _n.y + pz * _n.z - planeD;
        const factor = Math.min(0.75, strength * 0.55) * w;
        pos[i3] -= _n.x * d * factor;
        pos[i3 + 1] -= _n.y * d * factor;
        pos[i3 + 2] -= _n.z * d * factor;
      } else if (brush === 'pinch') {
        const dx = _symCenter.x - pos[i3];
        const dy = _symCenter.y - pos[i3 + 1];
        const dz = _symCenter.z - pos[i3 + 2];
        const pf = 0.24 * strength * dirSign * w;
        pos[i3] += dx * pf;
        pos[i3 + 1] += dy * pf;
        pos[i3 + 2] += dz * pf;
      } else if (brush === 'crease') {
        // Combine gentle pinch + deep center groove
        const dx = _symCenter.x - pos[i3];
        const dy = _symCenter.y - pos[i3 + 1];
        const dz = _symCenter.z - pos[i3 + 2];
        const pf = 0.14 * strength * w;
        const groove = -amp * 1.15 * w * w;
        pos[i3] += dx * pf + _symNormal.x * groove;
        pos[i3 + 1] += dy * pf + _symNormal.y * groove;
        pos[i3 + 2] += dz * pf + _symNormal.z * groove;
      } else if (brush === 'smooth' && smoothSnapshot) {
        const nbrs = meshData.adjacency[idx];
        if (nbrs.length === 0) continue;
        let ax = 0,
          ay = 0,
          az = 0;
        for (let j = 0; j < nbrs.length; j++) {
          const ni = nbrs[j] * 3;
          ax += smoothSnapshot[ni];
          ay += smoothSnapshot[ni + 1];
          az += smoothSnapshot[ni + 2];
        }
        const inv = 1 / nbrs.length;
        const sf = Math.min(0.85, strength * 0.65) * w;
        pos[i3] = smoothSnapshot[i3] + (ax * inv - smoothSnapshot[i3]) * sf;
        pos[i3 + 1] = smoothSnapshot[i3 + 1] + (ay * inv - smoothSnapshot[i3 + 1]) * sf;
        pos[i3 + 2] = smoothSnapshot[i3 + 2] + (az * inv - smoothSnapshot[i3 + 2]) * sf;
      }
    }
  }

  if (modified) {
    posAttr.needsUpdate = true;
    meshData.geometry.computeVertexNormals();
  }
  return modified;
}

/** Paints or erases vertex mask weights across symmetry axes. */
export function applyMaskStroke(
  meshData: SculptMeshData,
  centerLocal: THREE.Vector3,
  radius: number,
  strength: number,
  erase: boolean,
  falloff: FalloffType,
  symmetry: SymmetryState,
  showMask: boolean
): boolean {
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;
  const masks = meshData.masks;
  const r2 = radius * radius;
  const signs = getSymmetrySigns(symmetry);
  let changed = false;

  for (const [sx, sy, sz] of signs) {
    const cx = centerLocal.x * sx;
    const cy = centerLocal.y * sy;
    const cz = centerLocal.z * sz;
    for (let i = 0; i < meshData.vertexCount; i++) {
      const i3 = i * 3;
      const dx = pos[i3] - cx;
      const dy = pos[i3 + 1] - cy;
      const dz = pos[i3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const w = evaluateFalloff(Math.sqrt(d2) / radius, falloff) * strength * 0.55;
      if (w <= 0.001) continue;
      const prev = masks[i];
      masks[i] = erase ? Math.max(0, prev - w) : Math.min(1, prev + w);
      if (masks[i] !== prev) changed = true;
    }
  }

  if (changed) {
    syncDisplayColors(meshData, showMask);
  }
  return changed;
}

/** Paints vertex albedo RGB directly onto the mesh (respects masks & symmetry). */
export function applyPaintStroke(
  meshData: SculptMeshData,
  centerLocal: THREE.Vector3,
  radius: number,
  strength: number,
  hexColor: string,
  eraseToWhite: boolean,
  falloff: FalloffType,
  symmetry: SymmetryState,
  showMask: boolean
): boolean {
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;
  const masks = meshData.masks;
  const base = meshData.baseColors;
  const col = new THREE.Color(eraseToWhite ? '#ffffff' : hexColor);
  const r2 = radius * radius;
  const signs = getSymmetrySigns(symmetry);
  let changed = false;

  for (const [sx, sy, sz] of signs) {
    const cx = centerLocal.x * sx;
    const cy = centerLocal.y * sy;
    const cz = centerLocal.z * sz;
    for (let i = 0; i < meshData.vertexCount; i++) {
      const unmasked = 1 - masks[i];
      if (unmasked <= 0.001) continue;
      const i3 = i * 3;
      const dx = pos[i3] - cx;
      const dy = pos[i3 + 1] - cy;
      const dz = pos[i3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const w = evaluateFalloff(Math.sqrt(d2) / radius, falloff) * strength * 0.45 * unmasked;
      if (w <= 0.001) continue;

      base[i3] = base[i3] + (col.r - base[i3]) * w;
      base[i3 + 1] = base[i3 + 1] + (col.g - base[i3 + 1]) * w;
      base[i3 + 2] = base[i3 + 2] + (col.b - base[i3 + 2]) * w;
      changed = true;
    }
  }

  if (changed) {
    syncDisplayColors(meshData, showMask);
  }
  return changed;
}

/** Projects vertices into screen NDC to apply a drag-rectangle mask. */
export function applyBoxMask(
  meshData: SculptMeshData,
  camera: THREE.Camera,
  worldMatrix: THREE.Matrix4,
  ndcMinX: number,
  ndcMaxX: number,
  ndcMinY: number,
  ndcMaxY: number,
  erase: boolean,
  showMask: boolean
): boolean {
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;
  const masks = meshData.masks;
  let changed = false;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const i3 = i * 3;
    _proj.set(pos[i3], pos[i3 + 1], pos[i3 + 2]).applyMatrix4(worldMatrix).project(camera);
    if (
      _proj.x >= ndcMinX &&
      _proj.x <= ndcMaxX &&
      _proj.y >= ndcMinY &&
      _proj.y <= ndcMaxY
    ) {
      const next = erase ? 0 : 1;
      if (masks[i] !== next) {
        masks[i] = next;
        changed = true;
      }
    }
  }

  if (changed) syncDisplayColors(meshData, showMask);
  return changed;
}

export function invertMask(meshData: SculptMeshData, showMask: boolean): void {
  for (let i = 0; i < meshData.vertexCount; i++) {
    meshData.masks[i] = 1 - meshData.masks[i];
  }
  syncDisplayColors(meshData, showMask);
}

export function clearMask(meshData: SculptMeshData, showMask: boolean): void {
  meshData.masks.fill(0);
  syncDisplayColors(meshData, showMask);
}

export function fillMask(meshData: SculptMeshData, showMask: boolean): void {
  meshData.masks.fill(1);
  syncDisplayColors(meshData, showMask);
}

export function blurMask(meshData: SculptMeshData, showMask: boolean): void {
  const masks = meshData.masks;
  const next = new Float32Array(masks.length);
  for (let i = 0; i < meshData.vertexCount; i++) {
    const nbrs = meshData.adjacency[i];
    if (nbrs.length === 0) {
      next[i] = masks[i];
      continue;
    }
    let sum = masks[i];
    for (let j = 0; j < nbrs.length; j++) sum += masks[nbrs[j]];
    next[i] = sum / (nbrs.length + 1);
  }
  masks.set(next);
  syncDisplayColors(meshData, showMask);
}

export function sharpenMask(meshData: SculptMeshData, showMask: boolean): void {
  const masks = meshData.masks;
  for (let i = 0; i < meshData.vertexCount; i++) {
    const m = masks[i];
    masks[i] = THREE.MathUtils.clamp((m - 0.5) * 2.2 + 0.5, 0, 1);
  }
  syncDisplayColors(meshData, showMask);
}

/** Auto-masks concave crevices based on vertex position vs neighbor centroid dot normal. */
export function maskByCavity(meshData: SculptMeshData, showMask: boolean): void {
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;
  const norm = meshData.geometry.getAttribute('normal').array as Float32Array;
  const masks = meshData.masks;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const nbrs = meshData.adjacency[i];
    if (nbrs.length === 0) continue;
    const i3 = i * 3;
    let ax = 0,
      ay = 0,
      az = 0;
    for (let j = 0; j < nbrs.length; j++) {
      const ni = nbrs[j] * 3;
      ax += pos[ni];
      ay += pos[ni + 1];
      az += pos[ni + 2];
    }
    const inv = 1 / nbrs.length;
    const dx = ax * inv - pos[i3];
    const dy = ay * inv - pos[i3 + 1];
    const dz = az * inv - pos[i3 + 2];
    // Positive dot means neighbors sit "in front of" vertex along normal => cavity/crease
    const dot = dx * norm[i3] + dy * norm[i3 + 1] + dz * norm[i3 + 2];
    masks[i] = THREE.MathUtils.clamp(dot * 28, 0, 1);
  }
  syncDisplayColors(meshData, showMask);
}

/** Auto-masks the lower portion of the model (handy for protecting bases). */
export function maskByHeight(meshData: SculptMeshData, showMask: boolean): void {
  meshData.geometry.computeBoundingBox();
  const box = meshData.geometry.boundingBox!;
  const minY = box.min.y;
  const span = Math.max(0.001, box.max.y - minY);
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const h = (pos[i * 3 + 1] - minY) / span;
    meshData.masks[i] = THREE.MathUtils.clamp(1 - (h - 0.15) / 0.28, 0, 1);
  }
  syncDisplayColors(meshData, showMask);
}

/** Pushes unmasked (or masked if extractMasked=true) surface outward as a crisp relief. */
export function extrudeMaskedRelief(
  meshData: SculptMeshData,
  amount = 0.08,
  useMasked = true
): boolean {
  const posAttr = meshData.geometry.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = meshData.geometry.getAttribute('normal') as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const norm = normAttr.array as Float32Array;
  const masks = meshData.masks;
  let moved = false;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const w = useMasked ? masks[i] : 1 - masks[i];
    if (w <= 0.01) continue;
    const i3 = i * 3;
    pos[i3] += norm[i3] * amount * w;
    pos[i3 + 1] += norm[i3 + 1] * amount * w;
    pos[i3 + 2] += norm[i3 + 2] * amount * w;
    moved = true;
  }

  if (moved) {
    posAttr.needsUpdate = true;
    meshData.geometry.computeVertexNormals();
  }
  return moved;
}

export interface SliceResult {
  meshData: SculptMeshData;
  removedVertices: number;
  removedTriangles: number;
}

/** 2D polygon signed area (positive = CCW). */
function signedArea2D(pts: { u: number; v: number }[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.u * q.v - q.u * p.v;
  }
  return a * 0.5;
}

/** Tests if 2D point p lies inside triangle (a, b, c) assumed CCW. */
function pointInTri2D(
  pu: number,
  pv: number,
  au: number,
  av: number,
  bu: number,
  bv: number,
  cu: number,
  cv: number
): boolean {
  const c1 = (bu - au) * (pv - av) - (bv - av) * (pu - au);
  const c2 = (cu - bu) * (pv - bv) - (cv - bv) * (pu - bu);
  const c3 = (au - cu) * (pv - cv) - (av - cv) * (pu - cu);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

/**
 * Triangulates a simple 2D polygon loop via ear-clipping.
 * Returns index triples into `loopVerts`, or null if the loop degenerates.
 */
function earClipLoop(
  pts: { u: number; v: number }[],
  loopVerts: number[]
): number[] | null {
  const n = loopVerts.length;
  if (n < 3) return null;
  const ccw = signedArea2D(pts) >= 0;
  const order: number[] = [];
  for (let i = 0; i < n; i++) order.push(ccw ? i : n - 1 - i);

  const tris: number[] = [];
  let guard = n * n + 64;
  while (order.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < order.length; i++) {
      const iPrev = order[(i - 1 + order.length) % order.length];
      const iCurr = order[i];
      const iNext = order[(i + 1) % order.length];
      const a = pts[iPrev];
      const b = pts[iCurr];
      const c = pts[iNext];
      const cross = (b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u);
      if (cross <= 1e-10) continue;

      let containsAny = false;
      for (let j = 0; j < order.length; j++) {
        const idx = order[j];
        if (idx === iPrev || idx === iCurr || idx === iNext) continue;
        const p = pts[idx];
        if (pointInTri2D(p.u, p.v, a.u, a.v, b.u, b.v, c.u, c.v)) {
          containsAny = true;
          break;
        }
      }
      if (!containsAny) {
        tris.push(loopVerts[iPrev], loopVerts[iCurr], loopVerts[iNext]);
        order.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) return null;
  }
  if (order.length === 3) {
    tris.push(loopVerts[order[0]], loopVerts[order[1]], loopVerts[order[2]]);
  }
  return tris;
}

/** Builds an orthonormal 2D basis (U, V) perpendicular to unit normal N such that U × V = N. */
function buildCapBasis(normal: THREE.Vector3): { u: THREE.Vector3; v: THREE.Vector3 } {
  const n = normal.clone().normalize();
  const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  return { u, v };
}

/** Ensures cap triangle (ia, ib, ic) faces along desiredNormal when provided. */
function pushOrientedTri(
  outIndices: number[],
  positions: number[],
  ia: number,
  ib: number,
  ic: number,
  desiredNormal?: THREE.Vector3
): void {
  if (ia === ib || ib === ic || ia === ic) return;
  if (desiredNormal) {
    const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
    const ex = positions[ib * 3] - ax, ey = positions[ib * 3 + 1] - ay, ez = positions[ib * 3 + 2] - az;
    const fx = positions[ic * 3] - ax, fy = positions[ic * 3 + 1] - ay, fz = positions[ic * 3 + 2] - az;
    const nx = ey * fz - ez * fy;
    const ny = ez * fx - ex * fz;
    const nz = ex * fy - ey * fx;
    if (nx * desiredNormal.x + ny * desiredNormal.y + nz * desiredNormal.z < 0) {
      outIndices.push(ia, ic, ib);
      return;
    }
  }
  outIndices.push(ia, ib, ic);
}

/**
 * Real geometric mesh slicer: removes every vertex/triangle where evalDist > 0,
 * inserts exact linearly interpolated edge vertices at the zero crossing, discards
 * the detached half completely, and closes every resulting cut loop with a cap.
 */
function sliceMeshBySignedDistance(
  meshData: SculptMeshData,
  evalDist: (x: number, y: number, z: number) => number,
  capNormalFn?: (cx: number, cy: number, cz: number) => THREE.Vector3 | null,
  customProject2D?: (x: number, y: number, z: number) => { u: number; v: number }
): SliceResult | null {
  const geo = meshData.geometry;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const srcIndex = geo.getIndex();
  const pos = posAttr.array as Float32Array;
  const uv = uvAttr ? (uvAttr.array as Float32Array) : null;
  const baseColors = meshData.baseColors;
  const masks = meshData.masks;
  const vCount = meshData.vertexCount;

  // Evaluate signed distance (d <= 0 kept, d > 0 detached/removed).
  // Masked vertices (> 0.5) are forced kept so masks shield regions from slicing.
  const dist = new Float32Array(vCount);
  let removedVertices = 0;
  let keptVertices = 0;
  for (let i = 0; i < vCount; i++) {
    const i3 = i * 3;
    let d = evalDist(pos[i3], pos[i3 + 1], pos[i3 + 2]);
    if (masks[i] > 0.5 && d > 0) d = -1e-4;
    dist[i] = d;
    if (d > 0) removedVertices++;
    else keptVertices++;
  }

  if (removedVertices === 0 || keptVertices === 0) return null;

  const newPos: number[] = [];
  const newUv: number[] = [];
  const newBaseColors: number[] = [];
  const newMasks: number[] = [];
  const remap = new Int32Array(vCount);
  remap.fill(-1);

  for (let i = 0; i < vCount; i++) {
    if (dist[i] <= 0) {
      const ni = newPos.length / 3;
      remap[i] = ni;
      const i3 = i * 3;
      newPos.push(pos[i3], pos[i3 + 1], pos[i3 + 2]);
      if (uv) newUv.push(uv[i * 2], uv[i * 2 + 1]);
      else newUv.push(0, 0);
      newBaseColors.push(baseColors[i3], baseColors[i3 + 1], baseColors[i3 + 2]);
      newMasks.push(masks[i]);
    }
  }

  const edgeMap = new Map<string, number>();
  const getEdgeVert = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}_${hi}`;
    const existing = edgeMap.get(key);
    if (existing !== undefined) return existing;

    const da = dist[a];
    const db = dist[b];
    const denom = da - db;
    const t = Math.abs(denom) > 1e-12 ? THREE.MathUtils.clamp(da / denom, 0, 1) : 0.5;
    const it = 1 - t;

    const a3 = a * 3;
    const b3 = b * 3;
    const idx = newPos.length / 3;
    newPos.push(
      pos[a3] * it + pos[b3] * t,
      pos[a3 + 1] * it + pos[b3 + 1] * t,
      pos[a3 + 2] * it + pos[b3 + 2] * t
    );
    if (uv) {
      newUv.push(
        uv[a * 2] * it + uv[b * 2] * t,
        uv[a * 2 + 1] * it + uv[b * 2 + 1] * t
      );
    } else {
      newUv.push(0, 0);
    }
    newBaseColors.push(
      baseColors[a3] * it + baseColors[b3] * t,
      baseColors[a3 + 1] * it + baseColors[b3 + 1] * t,
      baseColors[a3 + 2] * it + baseColors[b3 + 2] * t
    );
    newMasks.push(masks[a] * it + masks[b] * t);
    edgeMap.set(key, idx);
    return idx;
  };

  const newIndices: number[] = [];
  const capEdges: [number, number][] = [];
  const triCount = srcIndex ? srcIndex.count / 3 : vCount / 3;
  let removedTriangles = 0;

  for (let t = 0; t < triCount; t++) {
    const a = srcIndex ? srcIndex.getX(t * 3) : t * 3;
    const b = srcIndex ? srcIndex.getX(t * 3 + 1) : t * 3 + 1;
    const c = srcIndex ? srcIndex.getX(t * 3 + 2) : t * 3 + 2;

    const ka = dist[a] <= 0;
    const kb = dist[b] <= 0;
    const kc = dist[c] <= 0;
    const count = (ka ? 1 : 0) + (kb ? 1 : 0) + (kc ? 1 : 0);

    if (count === 3) {
      newIndices.push(remap[a], remap[b], remap[c]);
    } else if (count === 0) {
      removedTriangles++;
    } else if (count === 1) {
      // Rotate cyclically so v0 is the sole kept vertex
      let v0 = a, v1 = b, v2 = c;
      if (kb) { v0 = b; v1 = c; v2 = a; }
      else if (kc) { v0 = c; v1 = a; v2 = b; }
      const p01 = getEdgeVert(v0, v1);
      const p02 = getEdgeVert(v0, v2);
      const r0 = remap[v0];
      if (r0 !== p01 && p01 !== p02 && p02 !== r0) {
        newIndices.push(r0, p01, p02);
      }
      if (p02 !== p01) capEdges.push([p02, p01]);
      removedTriangles++;
    } else {
      // count === 2: rotate cyclically so v0 is the sole removed vertex
      let v0 = a, v1 = b, v2 = c;
      if (!kb) { v0 = b; v1 = c; v2 = a; }
      else if (!kc) { v0 = c; v1 = a; v2 = b; }
      const p01 = getEdgeVert(v0, v1);
      const p02 = getEdgeVert(v0, v2);
      const r1 = remap[v1];
      const r2 = remap[v2];
      if (r1 !== r2 && r2 !== p02 && p02 !== r1) newIndices.push(r1, r2, p02);
      if (r1 !== p02 && p02 !== p01 && p01 !== r1) newIndices.push(r1, p02, p01);
      if (p01 !== p02) capEdges.push([p01, p02]);
      removedTriangles++;
    }
  }

  if (newIndices.length === 0) return null;

  // Chain directed cut-boundary half-edges into closed loops and cap each solid cross-section
  if (capEdges.length >= 3) {
    const outMap = new Map<number, number[]>();
    for (let i = 0; i < capEdges.length; i++) {
      const [u, v] = capEdges[i];
      let arr = outMap.get(u);
      if (!arr) {
        arr = [];
        outMap.set(u, arr);
      }
      arr.push(v);
    }

    const loops: number[][] = [];
    for (const [start] of outMap) {
      while (true) {
        const startList = outMap.get(start);
        if (!startList || startList.length === 0) break;
        const loop: number[] = [start];
        let curr = start;
        let safety = capEdges.length + 4;
        while (safety-- > 0) {
          const nextList = outMap.get(curr);
          if (!nextList || nextList.length === 0) break;
          const next = nextList.pop()!;
          if (next === start) break;
          loop.push(next);
          curr = next;
        }
        if (loop.length >= 3) loops.push(loop);
      }
    }

    for (let l = 0; l < loops.length; l++) {
      const loop = loops[l];
      const ln = loop.length;
      let cx = 0, cy = 0, cz = 0;
      let cu = 0, cv = 0;
      let cr = 0, cg = 0, cb = 0;
      for (let i = 0; i < ln; i++) {
        const vi = loop[i];
        const v3 = vi * 3;
        cx += newPos[v3]; cy += newPos[v3 + 1]; cz += newPos[v3 + 2];
        cu += newUv[vi * 2]; cv += newUv[vi * 2 + 1];
        cr += newBaseColors[v3]; cg += newBaseColors[v3 + 1]; cb += newBaseColors[v3 + 2];
      }
      const inv = 1 / ln;
      cx *= inv; cy *= inv; cz *= inv;
      cu *= inv; cv *= inv;
      cr *= inv; cg *= inv; cb *= inv;

      const capNormal = capNormalFn ? capNormalFn(cx, cy, cz) || undefined : undefined;
      let capped = false;

      if (ln <= 420 && (capNormal || customProject2D)) {
        let pts2D: { u: number; v: number }[];
        if (customProject2D) {
          pts2D = loop.map((vi) =>
            customProject2D(newPos[vi * 3], newPos[vi * 3 + 1], newPos[vi * 3 + 2])
          );
        } else {
          const basis = buildCapBasis(capNormal!);
          pts2D = loop.map((vi) => {
            const dx = newPos[vi * 3] - cx;
            const dy = newPos[vi * 3 + 1] - cy;
            const dz = newPos[vi * 3 + 2] - cz;
            return {
              u: dx * basis.u.x + dy * basis.u.y + dz * basis.u.z,
              v: dx * basis.v.x + dy * basis.v.y + dz * basis.v.z,
            };
          });
        }

        const tris = earClipLoop(pts2D, loop);
        if (tris && tris.length >= 3) {
          for (let i = 0; i < tris.length; i += 3) {
            pushOrientedTri(newIndices, newPos, tris[i], tris[i + 1], tris[i + 2], capNormal);
          }
          capped = true;
        }
      }

      if (!capped) {
        const centroidIdx = newPos.length / 3;
        newPos.push(cx, cy, cz);
        newUv.push(cu, cv);
        newBaseColors.push(cr, cg, cb);
        newMasks.push(0);
        for (let i = 0; i < ln; i++) {
          const u = loop[i];
          const v = loop[(i + 1) % ln];
          pushOrientedTri(newIndices, newPos, u, v, centroidIdx, capNormal);
        }
      }
    }
  }

  const nextGeo = new THREE.BufferGeometry();
  nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  nextGeo.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
  nextGeo.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(new Float32Array(newBaseColors), 3)
  );
  nextGeo.setIndex(newIndices);

  const nextData = createSculptMeshData(
    nextGeo,
    meshData.name,
    false,
    new Float32Array(newBaseColors),
    new Float32Array(newMasks)
  );
  return { meshData: nextData, removedVertices, removedTriangles };
}

/**
 * Real 3D axis-aligned plane slice: genuinely detaches and removes everything
 * on the clipped side of the plane and closes the cross-section with a flat cap.
 */
export function applyPlaneClip(
  meshData: SculptMeshData,
  axis: ClipAxis,
  offset: number,
  invert: boolean,
  symmetry?: SymmetryState
): SliceResult | null {
  const mirrorSelf = Boolean(symmetry && symmetry[axis] && axis !== 'y');
  const absOff = Math.abs(offset);
  const pick = (x: number, y: number, z: number) =>
    axis === 'x' ? x : axis === 'y' ? y : z;
  const axisVec = (sign: number) =>
    new THREE.Vector3(
      axis === 'x' ? sign : 0,
      axis === 'y' ? sign : 0,
      axis === 'z' ? sign : 0
    );

  if (mirrorSelf) {
    if (!invert) {
      let current = meshData;
      let remV = 0;
      let remT = 0;
      const r1 = sliceMeshBySignedDistance(
        current,
        (x, y, z) => pick(x, y, z) - absOff,
        () => axisVec(1)
      );
      if (r1) {
        current = r1.meshData;
        remV += r1.removedVertices;
        remT += r1.removedTriangles;
      }
      const r2 = sliceMeshBySignedDistance(
        current,
        (x, y, z) => -absOff - pick(x, y, z),
        () => axisVec(-1)
      );
      if (r2) {
        current = r2.meshData;
        remV += r2.removedVertices;
        remT += r2.removedTriangles;
      }
      if (remV === 0) return null;
      return { meshData: current, removedVertices: remV, removedTriangles: remT };
    }

    // Inverted symmetry: genuinely splits the mesh down the center band into two capped halves
    return sliceMeshBySignedDistance(
      meshData,
      (x, y, z) => absOff - Math.abs(pick(x, y, z)),
      (cx, cy, cz) => axisVec(pick(cx, cy, cz) >= 0 ? -1 : 1)
    );
  }

  return sliceMeshBySignedDistance(
    meshData,
    (x, y, z) => (invert ? pick(x, y, z) - offset : offset - pick(x, y, z)),
    () => axisVec(invert ? 1 : -1)
  );
}

/**
 * Screen-space flat line slice: genuinely cuts off and removes the clipped half
 * along the viewport cutting line and caps the cross-section flat.
 */
export function applyLineClip(
  meshData: SculptMeshData,
  camera: THREE.Camera,
  worldMatrix: THREE.Matrix4,
  startNdc: { x: number; y: number },
  endNdc: { x: number; y: number },
  invert = false,
  symmetry?: SymmetryState
): SliceResult | null {
  const dx = endNdc.x - startNdc.x;
  const dy = endNdc.y - startNdc.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return null;

  const sign = invert ? -1 : 1;
  const nx = (-dy / len) * sign;
  const ny = (dx / len) * sign;
  const symSigns = symmetry ? getSymmetrySigns(symmetry) : [[1, 1, 1] as [number, number, number]];

  const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const worldCapN = new THREE.Vector3()
    .addScaledVector(camRight, nx)
    .addScaledVector(camUp, ny)
    .normalize();
  const invWorldRot = new THREE.Matrix3().setFromMatrix4(worldMatrix.clone().invert());
  const baseLocalN = worldCapN.clone().applyMatrix3(invWorldRot).normalize();

  let current = meshData;
  let remV = 0;
  let remT = 0;

  for (let k = 0; k < symSigns.length; k++) {
    const [sx, sy, sz] = symSigns[k];
    const localCapN = new THREE.Vector3(baseLocalN.x * sx, baseLocalN.y * sy, baseLocalN.z * sz).normalize();
    const res = sliceMeshBySignedDistance(
      current,
      (x, y, z) => {
        _v.set(x * sx, y * sy, z * sz).applyMatrix4(worldMatrix).project(camera);
        return (_v.x - startNdc.x) * nx + (_v.y - startNdc.y) * ny;
      },
      () => localCapN
    );
    if (res) {
      current = res.meshData;
      remV += res.removedVertices;
      remT += res.removedTriangles;
    }
  }

  if (remV === 0) return null;
  return { meshData: current, removedVertices: remV, removedTriangles: remT };
}

/**
 * Screen-space spline slice: fits a smooth Catmull-Rom curve through freehand
 * NDC control points, genuinely detaches the clipped piece along the curved
 * cut wall, and closes the cross-section with a watertight curved cap.
 */
export function applySplineClip(
  meshData: SculptMeshData,
  camera: THREE.Camera,
  worldMatrix: THREE.Matrix4,
  ndcPoints: { x: number; y: number }[],
  invert = false,
  symmetry?: SymmetryState
): SliceResult | null {
  if (ndcPoints.length < 2) return null;

  const filtered: THREE.Vector2[] = [new THREE.Vector2(ndcPoints[0].x, ndcPoints[0].y)];
  for (let i = 1; i < ndcPoints.length; i++) {
    const prev = filtered[filtered.length - 1];
    const px = ndcPoints[i].x;
    const py = ndcPoints[i].y;
    if (Math.hypot(px - prev.x, py - prev.y) >= 0.035) {
      filtered.push(new THREE.Vector2(px, py));
    }
  }
  const lastRaw = ndcPoints[ndcPoints.length - 1];
  const last = filtered[filtered.length - 1];
  if (Math.hypot(lastRaw.x - last.x, lastRaw.y - last.y) > 0.005) {
    filtered.push(new THREE.Vector2(lastRaw.x, lastRaw.y));
  }
  if (filtered.length < 2) return null;

  if (filtered.length === 2) {
    return applyLineClip(
      meshData,
      camera,
      worldMatrix,
      { x: filtered[0].x, y: filtered[0].y },
      { x: filtered[1].x, y: filtered[1].y },
      invert,
      symmetry
    );
  }

  const curve = new THREE.SplineCurve(filtered);
  const sampleCount = Math.min(80, Math.max(32, filtered.length * 6));
  const poly = curve.getPoints(sampleCount);

  const startTan = new THREE.Vector2().subVectors(poly[1], poly[0]);
  if (startTan.lengthSq() > 1e-8) {
    startTan.normalize();
    poly.unshift(poly[0].clone().addScaledVector(startTan, -3.5));
  }
  const endIdx = poly.length - 1;
  const endTan = new THREE.Vector2().subVectors(poly[endIdx], poly[endIdx - 1]);
  if (endTan.lengthSq() > 1e-8) {
    endTan.normalize();
    poly.push(poly[endIdx].clone().addScaledVector(endTan, 3.5));
  }

  const segCount = poly.length - 1;
  const segNx = new Float32Array(segCount);
  const segNy = new Float32Array(segCount);
  const segLenSq = new Float32Array(segCount);
  const segCumLen = new Float32Array(segCount + 1);
  const sign = invert ? -1 : 1;

  for (let s = 0; s < segCount; s++) {
    const dx = poly[s + 1].x - poly[s].x;
    const dy = poly[s + 1].y - poly[s].y;
    const l2 = dx * dx + dy * dy;
    const l = Math.sqrt(l2) || 1;
    segLenSq[s] = l2;
    segNx[s] = (-dy / l) * sign;
    segNy[s] = (dx / l) * sign;
    segCumLen[s + 1] = segCumLen[s] + l;
  }

  const symSigns = symmetry ? getSymmetrySigns(symmetry) : [[1, 1, 1] as [number, number, number]];
  const camInv = camera.matrixWorldInverse;
  const nearestOnSpline = (px: number, py: number) => {
    let bestD2 = Infinity;
    let bestDist = 0;
    let bestArc = 0;
    for (let s = 0; s < segCount; s++) {
      const l2 = segLenSq[s];
      if (l2 < 1e-10) continue;
      const ax = poly[s].x;
      const ay = poly[s].y;
      const dx = poly[s + 1].x - ax;
      const dy = poly[s + 1].y - ay;
      let t = ((px - ax) * dx + (py - ay) * dy) / l2;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const ddx = px - (ax + dx * t);
      const ddy = py - (ay + dy * t);
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 < bestD2) {
        bestD2 = d2;
        const side = ddx * segNx[s] + ddy * segNy[s];
        bestDist = side >= 0 ? Math.sqrt(d2) : -Math.sqrt(d2);
        bestArc = segCumLen[s] + Math.sqrt(l2) * t;
      }
    }
    return { dist: bestDist, arc: bestArc };
  };

  let current = meshData;
  let remV = 0;
  let remT = 0;

  for (let k = 0; k < symSigns.length; k++) {
    const [sx, sy, sz] = symSigns[k];
    const res = sliceMeshBySignedDistance(
      current,
      (x, y, z) => {
        _v.set(x * sx, y * sy, z * sz).applyMatrix4(worldMatrix).project(camera);
        return nearestOnSpline(_v.x, _v.y).dist;
      },
      undefined,
      (x, y, z) => {
        _v.set(x * sx, y * sy, z * sz).applyMatrix4(worldMatrix);
        const viewZ = _v.clone().applyMatrix4(camInv).z;
        _v.project(camera);
        return { u: nearestOnSpline(_v.x, _v.y).arc, v: -viewZ };
      }
    );
    if (res) {
      current = res.meshData;
      remV += res.removedVertices;
      remT += res.removedTriangles;
    }
  }

  if (remV === 0) return null;
  return { meshData: current, removedVertices: remV, removedTriangles: remT };
}

/**
 * Screen-space box clip: genuinely cuts out and removes all mesh geometry
 * inside the drawn rectangle and closes the boundary loops.
 */
export function applyBoxClip(
  meshData: SculptMeshData,
  camera: THREE.Camera,
  worldMatrix: THREE.Matrix4,
  ndcMinX: number,
  ndcMaxX: number,
  ndcMinY: number,
  ndcMaxY: number,
  symmetry?: SymmetryState
): SliceResult | null {
  const symSigns = symmetry ? getSymmetrySigns(symmetry) : [[1, 1, 1] as [number, number, number]];
  let current = meshData;
  let remV = 0;
  let remT = 0;

  for (let k = 0; k < symSigns.length; k++) {
    const [sx, sy, sz] = symSigns[k];
    const res = sliceMeshBySignedDistance(
      current,
      (x, y, z) => {
        _v.set(x * sx, y * sy, z * sz).applyMatrix4(worldMatrix).project(camera);
        const dx = Math.min(_v.x - ndcMinX, ndcMaxX - _v.x);
        const dy = Math.min(_v.y - ndcMinY, ndcMaxY - _v.y);
        return Math.min(dx, dy);
      }
    );
    if (res) {
      current = res.meshData;
      remV += res.removedVertices;
      remT += res.removedTriangles;
    }
  }

  if (remV === 0) return null;
  return { meshData: current, removedVertices: remV, removedTriangles: remT };
}

/** Computes summary stats for the active sculpt mesh. */
export function computeMeshStats(
  meshData: SculptMeshData,
  scaleFactor = 1
): {
  vertices: number;
  triangles: number;
  bounds: { x: number; y: number; z: number };
  maskedPercent: number;
  meshName: string;
} {
  meshData.geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  if (meshData.geometry.boundingBox) {
    meshData.geometry.boundingBox.getSize(size);
  }
  let maskedCount = 0;
  for (let i = 0; i < meshData.vertexCount; i++) {
    if (meshData.masks[i] > 0.15) maskedCount++;
  }
  return {
    vertices: meshData.vertexCount,
    triangles: meshData.triangleCount,
    bounds: {
      x: size.x * scaleFactor,
      y: size.y * scaleFactor,
      z: size.z * scaleFactor,
    },
    maskedPercent:
      meshData.vertexCount > 0
        ? Math.round((maskedCount / meshData.vertexCount) * 100)
        : 0,
    meshName: meshData.name,
  };
}
