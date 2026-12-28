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

export interface DetachedChunk {
  geometry: THREE.BufferGeometry;
  direction: THREE.Vector3;
}

export interface SliceResult {
  meshData: SculptMeshData;
  removedVertices: number;
  removedTriangles: number;
  detached?: DetachedChunk[];
}

interface Pt2D {
  u: number;
  v: number;
}

interface PolyVert {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
  r: number;
  g: number;
  b: number;
  m: number;
  onPlane?: number;
}

/** 2D polygon signed area (positive = CCW). */
function signedArea2D(pts: Pt2D[]): number {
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

/** Ray-casting point-in-polygon test in 2D. */
function pointInPoly2D(pu: number, pv: number, poly: Pt2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].u;
    const yi = poly[i].v;
    const xj = poly[j].u;
    const yj = poly[j].v;
    const intersect =
      yi > pv !== yj > pv &&
      pu < ((xj - xi) * (pv - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Removes consecutive nearly-identical 2D vertices from a loop. */
function cleanLoop2D(
  pts: Pt2D[],
  loopVerts: number[]
): { pts: Pt2D[]; verts: number[] } {
  const outPts: Pt2D[] = [];
  const outVerts: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const v = loopVerts[i];
    if (outPts.length > 0) {
      const prev = outPts[outPts.length - 1];
      if (Math.hypot(p.u - prev.u, p.v - prev.v) < 1e-6) continue;
    }
    outPts.push(p);
    outVerts.push(v);
  }
  while (outPts.length > 2) {
    const first = outPts[0];
    const last = outPts[outPts.length - 1];
    if (Math.hypot(first.u - last.u, first.v - last.v) < 1e-6) {
      outPts.pop();
      outVerts.pop();
    } else {
      break;
    }
  }
  return { pts: outPts, verts: outVerts };
}

/**
 * Triangulates a simple 2D polygon loop via ear-clipping.
 * Returns index triples into `loopVerts`, or null if the loop degenerates.
 */
function earClipLoop(ptsRaw: Pt2D[], loopVertsRaw: number[]): number[] | null {
  const { pts, verts: loopVerts } = cleanLoop2D(ptsRaw, loopVertsRaw);
  const n = loopVerts.length;
  if (n < 3) return null;
  if (n === 3) return [loopVerts[0], loopVerts[1], loopVerts[2]];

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
        // Skip coincident hole-bridge duplicates so bridges do not block valid ears
        if (
          (Math.abs(p.u - a.u) < 1e-8 && Math.abs(p.v - a.v) < 1e-8) ||
          (Math.abs(p.u - b.u) < 1e-8 && Math.abs(p.v - b.v) < 1e-8) ||
          (Math.abs(p.u - c.u) < 1e-8 && Math.abs(p.v - c.v) < 1e-8)
        ) {
          continue;
        }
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
    if (!clipped) {
      // Relax collinear/micro-sliver threshold before giving up
      for (let i = 0; i < order.length; i++) {
        const iPrev = order[(i - 1 + order.length) % order.length];
        const iCurr = order[i];
        const iNext = order[(i + 1) % order.length];
        const a = pts[iPrev];
        const b = pts[iCurr];
        const c = pts[iNext];
        const cross = (b.u - a.u) * (c.v - a.v) - (b.v - a.v) * (c.u - a.u);
        if (cross >= -1e-6 && cross <= 1e-10) {
          tris.push(loopVerts[iPrev], loopVerts[iCurr], loopVerts[iNext]);
          order.splice(i, 1);
          clipped = true;
          break;
        }
      }
      if (!clipped) return null;
    }
  }
  if (order.length === 3) {
    tris.push(loopVerts[order[0]], loopVerts[order[1]], loopVerts[order[2]]);
  }
  return tris;
}

/**
 * Triangulates a set of 2D loops that may include nested holes (opposite winding).
 * Bridges holes into their enclosing outer contours before ear-clipping.
 */
function triangulateLoopsWithHoles(
  loopPtsList: Pt2D[][],
  loopVertsList: number[][]
): number[][] {
  interface LoopEntry {
    pts: Pt2D[];
    verts: number[];
    area: number;
    absArea: number;
  }
  const entries: LoopEntry[] = [];
  for (let i = 0; i < loopPtsList.length; i++) {
    const cleaned = cleanLoop2D(loopPtsList[i], loopVertsList[i]);
    if (cleaned.verts.length < 3) continue;
    const area = signedArea2D(cleaned.pts);
    entries.push({
      pts: cleaned.pts,
      verts: cleaned.verts,
      area,
      absArea: Math.abs(area),
    });
  }
  if (entries.length === 0) return [];

  // Sort largest first so outer contours precede holes
  entries.sort((a, b) => b.absArea - a.absArea);
  const dominantSign = entries[0].area >= 0 ? 1 : -1;

  const outers: LoopEntry[] = [];
  const holes: LoopEntry[] = [];
  for (const e of entries) {
    const sameSign = (e.area >= 0 ? 1 : -1) === dominantSign;
    if (sameSign) {
      outers.push(e);
    } else {
      holes.push(e);
    }
  }

  // Ensure outers are CCW and holes are CW in the 2D projection
  for (const o of outers) {
    if (o.area < 0) {
      o.pts.reverse();
      o.verts.reverse();
      o.area = -o.area;
    }
  }
  for (const h of holes) {
    if (h.area > 0) {
      h.pts.reverse();
      h.verts.reverse();
      h.area = -h.area;
    }
  }

  // Bridge each hole into the smallest outer contour that encloses it
  const standaloneLoops: LoopEntry[] = [];
  for (const h of holes) {
    let bestOuter: LoopEntry | null = null;
    const sample = h.pts[0];
    for (let i = outers.length - 1; i >= 0; i--) {
      if (pointInPoly2D(sample.u, sample.v, outers[i].pts)) {
        bestOuter = outers[i];
        break;
      }
    }
    if (!bestOuter) {
      standaloneLoops.push(h);
      continue;
    }

    // Find closest vertex pair between hole and outer contour
    let bestH = 0;
    let bestO = 0;
    let bestD2 = Infinity;
    for (let hi = 0; hi < h.pts.length; hi++) {
      const hp = h.pts[hi];
      for (let oi = 0; oi < bestOuter.pts.length; oi++) {
        const op = bestOuter.pts[oi];
        const d2 = (hp.u - op.u) * (hp.u - op.u) + (hp.v - op.v) * (hp.v - op.v);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestH = hi;
          bestO = oi;
        }
      }
    }

    const mergedPts: Pt2D[] = [];
    const mergedVerts: number[] = [];
    for (let i = 0; i <= bestO; i++) {
      mergedPts.push(bestOuter.pts[i]);
      mergedVerts.push(bestOuter.verts[i]);
    }
    for (let i = 0; i <= h.pts.length; i++) {
      const idx = (bestH + i) % h.pts.length;
      mergedPts.push(h.pts[idx]);
      mergedVerts.push(h.verts[idx]);
    }
    for (let i = bestO; i < bestOuter.pts.length; i++) {
      mergedPts.push(bestOuter.pts[i]);
      mergedVerts.push(bestOuter.verts[i]);
    }
    bestOuter.pts = mergedPts;
    bestOuter.verts = mergedVerts;
  }

  const results: number[][] = [];
  for (const o of [...outers, ...standaloneLoops]) {
    const tris = earClipLoop(o.pts, o.verts);
    if (tris && tris.length >= 3) results.push(tris);
    else results.push([]);
  }
  return results;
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

/** Spatial quantization key for welding split UV/hard-edge vertices during loop chaining. */
function posKey(positions: number[], vi: number, scale = 2000): string {
  return `${Math.round(positions[vi * 3] * scale)}_${Math.round(
    positions[vi * 3 + 1] * scale
  )}_${Math.round(positions[vi * 3 + 2] * scale)}`;
}

/** Chains directed half-edges into closed loops, falling back to welded 3D position keys for UV seams. */
function chainCapEdges(
  capEdges: [number, number][],
  positions: number[]
): number[][] {
  const outByVert = new Map<number, number[]>();
  const outByPos = new Map<string, [number, number][]>();

  for (let i = 0; i < capEdges.length; i++) {
    const edge = capEdges[i];
    const [u, v] = edge;
    let arr = outByVert.get(u);
    if (!arr) {
      arr = [];
      outByVert.set(u, arr);
    }
    arr.push(v);

    const pk = posKey(positions, u);
    let parr = outByPos.get(pk);
    if (!parr) {
      parr = [];
      outByPos.set(pk, parr);
    }
    parr.push([u, v]);
  }

  const usedEdges = new Set<string>();
  const edgeUsedKey = (u: number, v: number) => `${u}_${v}`;
  const takeNext = (curr: number): number | null => {
    const list = outByVert.get(curr);
    if (list) {
      while (list.length > 0) {
        const nxt = list.pop()!;
        const k = edgeUsedKey(curr, nxt);
        if (!usedEdges.has(k)) {
          usedEdges.add(k);
          return nxt;
        }
      }
    }
    const pk = posKey(positions, curr);
    const plist = outByPos.get(pk);
    if (plist) {
      while (plist.length > 0) {
        const [pu, pv] = plist.pop()!;
        const k = edgeUsedKey(pu, pv);
        if (!usedEdges.has(k)) {
          usedEdges.add(k);
          return pv;
        }
      }
    }
    return null;
  };

  const loops: number[][] = [];
  for (let i = 0; i < capEdges.length; i++) {
    const [start, firstNext] = capEdges[i];
    const firstKey = edgeUsedKey(start, firstNext);
    if (usedEdges.has(firstKey)) continue;
    usedEdges.add(firstKey);

    const startKey = posKey(positions, start);
    const loop: number[] = [start];
    let curr = firstNext;
    let safety = capEdges.length + 8;

    while (safety-- > 0) {
      if (curr === start || posKey(positions, curr) === startKey) break;
      loop.push(curr);
      const nxt = takeNext(curr);
      if (nxt === null) break;
      curr = nxt;
    }

    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

interface RibbonCapConfig {
  /** Monotonic arc-length stations matching the spline vertices. */
  stations: Float32Array;
  /** Projects a 3D local mesh vertex to ribbon (u = arc, v = viewZ). */
  toUV: (x: number, y: number, z: number) => Pt2D;
  /** Unprojects ribbon (u, viewZ) strictly onto the 3D curved spline surface in local space. */
  unprojectAt: (u: number, viewZ: number) => THREE.Vector3;
  /** Returns the exact unit cut-wall normal at ribbon station u (local space). */
  normalAt: (u: number) => THREE.Vector3;
  /** Bisects cut edge zero-crossings to snap tightly onto curved SDFs. */
  bisectCrossings?: boolean;
  /** True for orthographic camera (linear viewZ), false for perspective (1/viewZ). */
  isOrtho?: boolean;
}

/**
 * Real geometric mesh slicer: removes every vertex/triangle where evalDist > 0,
 * inserts exact edge vertices at the zero crossing, discards the detached half
 * completely, and closes every resulting cut loop with a watertight solid cap.
 */
function sliceMeshBySignedDistance(
  meshData: SculptMeshData,
  evalDist: (x: number, y: number, z: number) => number,
  capNormalFn?: (cx: number, cy: number, cz: number) => THREE.Vector3 | null,
  customProject2D?: (x: number, y: number, z: number) => Pt2D,
  allowHoleBridging = true,
  ribbonConfig?: RibbonCapConfig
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
    if (Math.abs(d) < 1e-5) d = -1e-5;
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

  const doBisect = Boolean(ribbonConfig?.bisectCrossings);
  const edgeMap = new Map<string, number>();
  const getEdgeVert = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}_${hi}`;
    const existing = edgeMap.get(key);
    if (existing !== undefined) return existing;

    const a3 = a * 3;
    const b3 = b * 3;
    const da = dist[a];
    const db = dist[b];
    const denom = da - db;
    let t = Math.abs(denom) > 1e-12 ? THREE.MathUtils.clamp(da / denom, 0, 1) : 0.5;

    // For curved spline cuts, bisect the edge so every rim vertex sits strictly on the curve
    if (doBisect && da * db < 0) {
      let tLo = 0;
      let tHi = 1;
      const dLoNeg = da < 0;
      for (let iters = 0; iters < 6; iters++) {
        const tMid = (tLo + tHi) * 0.5;
        const itMid = 1 - tMid;
        const dm = evalDist(
          pos[a3] * itMid + pos[b3] * tMid,
          pos[a3 + 1] * itMid + pos[b3 + 1] * tMid,
          pos[a3 + 2] * itMid + pos[b3 + 2] * tMid
        );
        if ((dm < 0) === dLoNeg) tLo = tMid;
        else tHi = tMid;
      }
      t = (tLo + tHi) * 0.5;
    }

    const it = 1 - t;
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

  // Chain directed cut-boundary half-edges into closed loops and cap each solid cross-section.
  // Each cap loop clones its boundary vertices so flat/curved clay cross-sections keep razor-sharp
  // hard edges while the outer sculpted shell retains silky-smooth normals.
  if (capEdges.length >= 3) {
    const loops = chainCapEdges(capEdges, newPos);
    const capRemap = new Map<number, number>();
    const getCapVert = (vi: number): number => {
      const existing = capRemap.get(vi);
      if (existing !== undefined) return existing;
      const v3 = vi * 3;
      const id = newPos.length / 3;
      newPos.push(newPos[v3], newPos[v3 + 1], newPos[v3 + 2]);
      newUv.push(newUv[vi * 2], newUv[vi * 2 + 1]);
      newBaseColors.push(newBaseColors[v3], newBaseColors[v3 + 1], newBaseColors[v3 + 2]);
      newMasks.push(0);
      capRemap.set(vi, id);
      return id;
    };
    const capLoops = loops.map((lp) => lp.map((vi) => getCapVert(vi)));

    if (ribbonConfig) {
      const { stations, toUV, unprojectAt, normalAt } = ribbonConfig;
      const uvCache = new Map<number, Pt2D>();
      const getUV = (vi: number): Pt2D => {
        const cached = uvCache.get(vi);
        if (cached) return cached;
        const v3 = vi * 3;
        const p = toUV(newPos[v3], newPos[v3 + 1], newPos[v3 + 2]);
        uvCache.set(vi, p);
        return p;
      };

      // Mark outer cut-rim edges so they are NEVER split (guarantees zero T-junctions / 100% watertight)
      const boundaryEdges = new Set<string>();
      const edgeKey2 = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
      for (const lp of capLoops) {
        for (let i = 0; i < lp.length; i++) {
          boundaryEdges.add(edgeKey2(lp[i], lp[(i + 1) % lp.length]));
        }
      }

      const usePerspInterp = !ribbonConfig.isOrtho;
      const interpViewZ = (va: number, vb: number, t: number): number => {
        const it = 1 - t;
        if (usePerspInterp && va < -1e-4 && vb < -1e-4) {
          return 1 / (it / va + t / vb);
        }
        return va * it + vb * t;
      };

      // Split ONLY shared interior cap diagonals at spline stations; both adjacent triangles share exact IDs
      const diagSplitCache = new Map<string, number[]>();
      const getDiagSplits = (a: number, b: number): number[] => {
        const key = edgeKey2(a, b);
        if (boundaryEdges.has(key)) return [];
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        let mids = diagSplitCache.get(key);
        if (!mids) {
          mids = [];
          const pLo = getUV(lo);
          const pHi = getUV(hi);
          const du = pHi.u - pLo.u;
          const uMin = Math.min(pLo.u, pHi.u);
          const uMax = Math.max(pLo.u, pHi.u);
          if (Math.abs(du) > 1e-4) {
            const hits: number[] = [];
            for (let s = 1; s < stations.length - 1; s++) {
              const su = stations[s];
              if (su > uMin + 1e-4 && su < uMax - 1e-4) hits.push(su);
              else if (su >= uMax) break;
            }
            if (pHi.u < pLo.u) hits.reverse();
            for (let h = 0; h < hits.length; h++) {
              const su = hits[h];
              const t = THREE.MathUtils.clamp((su - pLo.u) / du, 0, 1);
              const it = 1 - t;
              const vz = interpViewZ(pLo.v, pHi.v, t);
              const p3 = unprojectAt(su, vz);
              const id = newPos.length / 3;
              newPos.push(p3.x, p3.y, p3.z);
              newUv.push(newUv[lo * 2] * it + newUv[hi * 2] * t, newUv[lo * 2 + 1] * it + newUv[hi * 2 + 1] * t);
              newBaseColors.push(
                newBaseColors[lo * 3] * it + newBaseColors[hi * 3] * t,
                newBaseColors[lo * 3 + 1] * it + newBaseColors[hi * 3 + 1] * t,
                newBaseColors[lo * 3 + 2] * it + newBaseColors[hi * 3 + 2] * t
              );
              newMasks.push(0);
              uvCache.set(id, { u: su, v: vz });
              mids.push(id);
            }
          }
          diagSplitCache.set(key, mids);
        }
        if (mids.length === 0) return mids;
        return a < b ? mids : mids.slice().reverse();
      };

      const emitRibbonTri = (ia: number, ib: number, ic: number) => {
        const pa = getUV(ia);
        const pb = getUV(ib);
        const pc = getUV(ic);
        const nRef = normalAt((pa.u + pb.u + pc.u) / 3);
        const sAB = getDiagSplits(ia, ib);
        const sBC = getDiagSplits(ib, ic);
        const sCA = getDiagSplits(ic, ia);
        if (sAB.length === 0 && sBC.length === 0 && sCA.length === 0) {
          pushOrientedTri(newIndices, newPos, ia, ib, ic, nRef);
          return;
        }
        const ring: number[] = [ia, ...sAB, ib, ...sBC, ic, ...sCA];
        // Orient the entire parent triangle ring ONCE so sub-triangles never fold over each other
        const a3 = ia * 3, b3 = ib * 3, c3 = ic * 3;
        const ex = newPos[b3] - newPos[a3], ey = newPos[b3 + 1] - newPos[a3 + 1], ez = newPos[b3 + 2] - newPos[a3 + 2];
        const fx = newPos[c3] - newPos[a3], fy = newPos[c3 + 1] - newPos[a3 + 1], fz = newPos[c3 + 2] - newPos[a3 + 2];
        const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
        const uvCross = (pb.u - pa.u) * (pc.v - pa.v) - (pb.v - pa.v) * (pc.u - pa.u);
        const dotN = nx * nRef.x + ny * nRef.y + nz * nRef.z;
        const shouldFlip = Math.abs(dotN) > 1e-10 ? dotN < 0 : uvCross < 0;
        if (shouldFlip) ring.reverse();

        // Strict-interior centroid using perspective-correct viewZ snapped onto the curved spline surface
        const cU = (pa.u + pb.u + pc.u) / 3;
        const cV =
          usePerspInterp && pa.v < -1e-4 && pb.v < -1e-4 && pc.v < -1e-4
            ? 3 / (1 / pa.v + 1 / pb.v + 1 / pc.v)
            : (pa.v + pb.v + pc.v) / 3;
        const cp = unprojectAt(cU, cV);
        const cId = newPos.length / 3;
        newPos.push(cp.x, cp.y, cp.z);
        newUv.push(
          (newUv[ia * 2] + newUv[ib * 2] + newUv[ic * 2]) / 3,
          (newUv[ia * 2 + 1] + newUv[ib * 2 + 1] + newUv[ic * 2 + 1]) / 3
        );
        newBaseColors.push(
          (newBaseColors[ia * 3] + newBaseColors[ib * 3] + newBaseColors[ic * 3]) / 3,
          (newBaseColors[ia * 3 + 1] + newBaseColors[ib * 3 + 1] + newBaseColors[ic * 3 + 1]) / 3,
          (newBaseColors[ia * 3 + 2] + newBaseColors[ib * 3 + 2] + newBaseColors[ic * 3 + 2]) / 3
        );
        newMasks.push(0);
        uvCache.set(cId, { u: cU, v: cV });
        const rn = ring.length;
        for (let i = 0; i < rn; i++) {
          const u = ring[i];
          const v = ring[(i + 1) % rn];
          if (u !== v) newIndices.push(u, v, cId);
        }
      };

      const ptsList = capLoops.map((lp) => lp.map(getUV));
      const triSets =
        capLoops.length > 1
          ? triangulateLoopsWithHoles(ptsList, capLoops)
          : [earClipLoop(ptsList[0], capLoops[0]) || []];

      for (let tIdx = 0; tIdx < triSets.length; tIdx++) {
        const ts = triSets[tIdx];
        if (ts.length >= 3) {
          for (let i = 0; i < ts.length; i += 3) {
            emitRibbonTri(ts[i], ts[i + 1], ts[i + 2]);
          }
        } else if (tIdx < capLoops.length) {
          const loop = capLoops[tIdx];
          const ln = loop.length;
          if (ln < 3) continue;
          let uAvg = 0;
          let vzAvg = 0;
          let cr = 0, cg = 0, cb = 0, cu = 0, cv = 0;
          for (let i = 0; i < ln; i++) {
            const p = getUV(loop[i]);
            uAvg += p.u;
            vzAvg += p.v;
            const v3 = loop[i] * 3;
            cu += newUv[loop[i] * 2];
            cv += newUv[loop[i] * 2 + 1];
            cr += newBaseColors[v3];
            cg += newBaseColors[v3 + 1];
            cb += newBaseColors[v3 + 2];
          }
          const inv = 1 / ln;
          uAvg *= inv;
          vzAvg *= inv;
          const cp = unprojectAt(uAvg, vzAvg);
          const cId = newPos.length / 3;
          newPos.push(cp.x, cp.y, cp.z);
          newUv.push(cu * inv, cv * inv);
          newBaseColors.push(cr * inv, cg * inv, cb * inv);
          newMasks.push(0);
          for (let i = 0; i < ln; i++) {
            const ua = loop[i];
            const ub = loop[(i + 1) % ln];
            const uMid = (getUV(ua).u + getUV(ub).u + uAvg) / 3;
            pushOrientedTri(newIndices, newPos, ua, ub, cId, normalAt(uMid));
          }
        }
      }
    } else {
      let sharedNormal: THREE.Vector3 | undefined;
      let canBridgeAll = false;
      if (allowHoleBridging && capLoops.length > 1 && capNormalFn && !customProject2D) {
        const sampleLoop = capLoops[0];
        const sv = sampleLoop[0] * 3;
        const n0 = capNormalFn(newPos[sv], newPos[sv + 1], newPos[sv + 2]);
        if (n0) {
          sharedNormal = n0.clone().normalize();
          canBridgeAll = true;
        }
      }

      if (canBridgeAll && sharedNormal) {
        const basis = buildCapBasis(sharedNormal);
        const ptsList = capLoops.map((loop) =>
          loop.map((vi) => {
            const v3 = vi * 3;
            return {
              u:
                newPos[v3] * basis.u.x +
                newPos[v3 + 1] * basis.u.y +
                newPos[v3 + 2] * basis.u.z,
              v:
                newPos[v3] * basis.v.x +
                newPos[v3 + 1] * basis.v.y +
                newPos[v3 + 2] * basis.v.z,
            };
          })
        );
        const triSets = triangulateLoopsWithHoles(ptsList, capLoops);
        let allOk = triSets.length > 0;
        for (const ts of triSets) {
          if (ts.length < 3) {
            allOk = false;
            continue;
          }
          for (let i = 0; i < ts.length; i += 3) {
            pushOrientedTri(newIndices, newPos, ts[i], ts[i + 1], ts[i + 2], sharedNormal);
          }
        }
        if (!allOk) {
          for (let l = 0; l < capLoops.length; l++) {
            const loop = capLoops[l];
            const ln = loop.length;
            let cx = 0, cy = 0, cz = 0, cu = 0, cv = 0, cr = 0, cg = 0, cb = 0;
            for (let i = 0; i < ln; i++) {
              const vi = loop[i];
              const v3 = vi * 3;
              cx += newPos[v3]; cy += newPos[v3 + 1]; cz += newPos[v3 + 2];
              cu += newUv[vi * 2]; cv += newUv[vi * 2 + 1];
              cr += newBaseColors[v3]; cg += newBaseColors[v3 + 1]; cb += newBaseColors[v3 + 2];
            }
            const inv = 1 / ln;
            const centroidIdx = newPos.length / 3;
            newPos.push(cx * inv, cy * inv, cz * inv);
            newUv.push(cu * inv, cv * inv);
            newBaseColors.push(cr * inv, cg * inv, cb * inv);
            newMasks.push(0);
            for (let i = 0; i < ln; i++) {
              pushOrientedTri(
                newIndices,
                newPos,
                loop[i],
                loop[(i + 1) % ln],
                centroidIdx,
                sharedNormal
              );
            }
          }
        }
      } else {
        for (let l = 0; l < capLoops.length; l++) {
          const loop = capLoops[l];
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

          if (ln <= 1600 && (capNormal || customProject2D)) {
            let pts2D: Pt2D[];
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
 * Watertight local edge refinement along the cut boundary (no T-junctions).
 * Ensures smooth curved Spline slices and razor-straight Flat slices even on coarse meshes.
 */
function refineMeshNearSDF(
  meshData: SculptMeshData,
  evalDist: (x: number, y: number, z: number) => number,
  maxEdgeLen: number,
  band: number,
  maxPasses = 2,
  maxTotalVerts = 55000
): SculptMeshData {
  let current = meshData;
  const maxLenSq = maxEdgeLen * maxEdgeLen;

  for (let pass = 0; pass < maxPasses; pass++) {
    if (current.vertexCount >= maxTotalVerts) break;
    const geo = current.geometry;
    const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const uv = uvAttr ? (uvAttr.array as Float32Array) : null;
    const bc = current.baseColors;
    const mk = current.masks;
    const idx = geo.getIndex();
    const vCount = current.vertexCount;
    const triCount = idx ? idx.count / 3 : vCount / 3;

    const dist = new Float32Array(vCount);
    for (let i = 0; i < vCount; i++) {
      dist[i] = evalDist(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    }

    const splitEdges = new Set<string>();
    const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
    const edgeLenSq = (a: number, b: number) => {
      const dx = pos[b * 3] - pos[a * 3];
      const dy = pos[b * 3 + 1] - pos[a * 3 + 1];
      const dz = pos[b * 3 + 2] - pos[a * 3 + 2];
      return dx * dx + dy * dy + dz * dz;
    };

    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx.getX(t * 3) : t * 3;
      const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const minD = Math.min(dist[a], dist[b], dist[c]);
      const maxD = Math.max(dist[a], dist[b], dist[c]);
      if (minD > band || maxD < -band) continue;
      if (edgeLenSq(a, b) > maxLenSq) splitEdges.add(edgeKey(a, b));
      if (edgeLenSq(b, c) > maxLenSq) splitEdges.add(edgeKey(b, c));
      if (edgeLenSq(c, a) > maxLenSq) splitEdges.add(edgeKey(c, a));
    }

    if (splitEdges.size === 0) break;

    const newPos = Array.from(pos);
    const newUv = uv ? Array.from(uv) : new Array(vCount * 2).fill(0);
    const newBC = Array.from(bc);
    const newMk = Array.from(mk);
    const midMap = new Map<string, number>();

    const getMid = (a: number, b: number): number => {
      const k = edgeKey(a, b);
      const ex = midMap.get(k);
      if (ex !== undefined) return ex;
      const id = newPos.length / 3;
      const a3 = a * 3;
      const b3 = b * 3;
      newPos.push(
        (pos[a3] + pos[b3]) * 0.5,
        (pos[a3 + 1] + pos[b3 + 1]) * 0.5,
        (pos[a3 + 2] + pos[b3 + 2]) * 0.5
      );
      if (uv) {
        newUv.push(
          (uv[a * 2] + uv[b * 2]) * 0.5,
          (uv[a * 2 + 1] + uv[b * 2 + 1]) * 0.5
        );
      } else {
        newUv.push(0, 0);
      }
      newBC.push(
        (bc[a3] + bc[b3]) * 0.5,
        (bc[a3 + 1] + bc[b3 + 1]) * 0.5,
        (bc[a3 + 2] + bc[b3 + 2]) * 0.5
      );
      newMk.push((mk[a] + mk[b]) * 0.5);
      midMap.set(k, id);
      return id;
    };

    const newIdx: number[] = [];
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx.getX(t * 3) : t * 3;
      const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const sAB = splitEdges.has(edgeKey(a, b));
      const sBC = splitEdges.has(edgeKey(b, c));
      const sCA = splitEdges.has(edgeKey(c, a));
      const cnt = (sAB ? 1 : 0) + (sBC ? 1 : 0) + (sCA ? 1 : 0);

      if (cnt === 0) {
        newIdx.push(a, b, c);
      } else if (cnt === 3) {
        const ab = getMid(a, b);
        const bcM = getMid(b, c);
        const ca = getMid(c, a);
        newIdx.push(a, ab, ca, b, bcM, ab, c, ca, bcM, ab, bcM, ca);
      } else if (cnt === 1) {
        let v0 = a, v1 = b, v2 = c;
        if (sBC) { v0 = b; v1 = c; v2 = a; }
        else if (sCA) { v0 = c; v1 = a; v2 = b; }
        const m = getMid(v0, v1);
        newIdx.push(v0, m, v2, m, v1, v2);
      } else {
        // Rotate so the sole unsplit edge is (v1, v2)
        let v0 = a, v1 = b, v2 = c;
        if (!sCA) { v0 = b; v1 = c; v2 = a; }
        else if (!sAB) { v0 = c; v1 = a; v2 = b; }
        const m01 = getMid(v0, v1);
        const m02 = getMid(v0, v2);
        newIdx.push(v0, m01, m02, m01, v1, v2, m01, v2, m02);
      }
    }

    const nextGeo = new THREE.BufferGeometry();
    nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
    nextGeo.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
    nextGeo.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(new Float32Array(newBC), 3)
    );
    nextGeo.setIndex(newIdx);
    const prev = current;
    current = createSculptMeshData(
      nextGeo,
      current.name,
      false,
      new Float32Array(newBC),
      new Float32Array(newMk)
    );
    if (prev !== meshData) {
      prev.geometry.dispose();
    }
  }
  return current;
}

/** Builds an exact world-space cutting plane from two NDC endpoints and the active camera. */
function buildWorldCutPlaneFromNdc(
  camera: THREE.Camera,
  startNdc: { x: number; y: number },
  endNdc: { x: number; y: number },
  invert: boolean
): THREE.Plane | null {
  const dx = endNdc.x - startNdc.x;
  const dy = endNdc.y - startNdc.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return null;

  const p0Near = new THREE.Vector3(startNdc.x, startNdc.y, -1).unproject(camera);
  const p1Near = new THREE.Vector3(endNdc.x, endNdc.y, -1).unproject(camera);
  const p0Far = new THREE.Vector3(startNdc.x, startNdc.y, 1).unproject(camera);

  const lineDir = p1Near.clone().sub(p0Near);
  const viewDir = p0Far.clone().sub(p0Near);
  if (lineDir.lengthSq() < 1e-12 || viewDir.lengthSq() < 1e-12) return null;

  const normal = new THREE.Vector3().crossVectors(lineDir, viewDir).normalize();
  if (normal.lengthSq() < 1e-8) return null;

  const sign = invert ? -1 : 1;
  const nx = (-dy / len) * sign;
  const ny = (dx / len) * sign;
  const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const arrowWorld = new THREE.Vector3()
    .addScaledVector(camRight, nx)
    .addScaledVector(camUp, ny);
  if (normal.dot(arrowWorld) < 0) normal.negate();

  return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, p0Near);
}

/** Extracts a solid capped chunk for the discarded side so the cut visibly breaks off and falls away. */
function extractDetachedChunk(
  source: SculptMeshData,
  evalDistKeep: (x: number, y: number, z: number) => number,
  throwDir: THREE.Vector3,
  capNormalFn?: (cx: number, cy: number, cz: number) => THREE.Vector3 | null,
  customProject2D?: (x: number, y: number, z: number) => Pt2D,
  allowHoleBridging = true,
  ribbonConfig?: RibbonCapConfig
): DetachedChunk | null {
  const res = sliceMeshBySignedDistance(
    source,
    (x, y, z) => -evalDistKeep(x, y, z),
    capNormalFn
      ? (cx, cy, cz) => {
          const n = capNormalFn(cx, cy, cz);
          return n ? n.clone().negate() : null;
        }
      : undefined,
    customProject2D,
    allowHoleBridging,
    ribbonConfig
  );
  if (!res) return null;
  return {
    geometry: res.meshData.geometry,
    direction: throwDir.clone().normalize(),
  };
}

/**
 * Real 3D axis-aligned plane slice: genuinely detaches and removes everything
 * on the clipped side of the plane and closes the cross-section with a flat watertight cap.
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
      const detached: DetachedChunk[] = [];

      const eval1 = (x: number, y: number, z: number) => pick(x, y, z) - absOff;
      const chunk1 = extractDetachedChunk(current, eval1, axisVec(1), () => axisVec(1));
      const r1 = sliceMeshBySignedDistance(current, eval1, () => axisVec(1));
      if (r1) {
        current = r1.meshData;
        remV += r1.removedVertices;
        remT += r1.removedTriangles;
        if (chunk1) detached.push(chunk1);
      } else if (chunk1) {
        chunk1.geometry.dispose();
      }

      const eval2 = (x: number, y: number, z: number) => -absOff - pick(x, y, z);
      const chunk2 = extractDetachedChunk(current, eval2, axisVec(-1), () => axisVec(-1));
      const r2 = sliceMeshBySignedDistance(current, eval2, () => axisVec(-1));
      if (r2) {
        current = r2.meshData;
        remV += r2.removedVertices;
        remT += r2.removedTriangles;
        if (chunk2) detached.push(chunk2);
      } else if (chunk2) {
        chunk2.geometry.dispose();
      }

      if (remV === 0) {
        detached.forEach((c) => c.geometry.dispose());
        return null;
      }
      return { meshData: current, removedVertices: remV, removedTriangles: remT, detached };
    }

    const evalBand = (x: number, y: number, z: number) =>
      absOff - Math.abs(pick(x, y, z));
    const chunk = extractDetachedChunk(
      meshData,
      evalBand,
      axisVec(1),
      (cx, cy, cz) => axisVec(pick(cx, cy, cz) >= 0 ? -1 : 1),
      undefined,
      false
    );
    const res = sliceMeshBySignedDistance(
      meshData,
      evalBand,
      (cx, cy, cz) => axisVec(pick(cx, cy, cz) >= 0 ? -1 : 1),
      undefined,
      false
    );
    if (!res) {
      chunk?.geometry.dispose();
      return null;
    }
    if (chunk) res.detached = [chunk];
    return res;
  }

  const evalDist = (x: number, y: number, z: number) =>
    invert ? pick(x, y, z) - offset : offset - pick(x, y, z);
  const capN = axisVec(invert ? 1 : -1);
  const chunk = extractDetachedChunk(meshData, evalDist, capN, () => capN);
  const res = sliceMeshBySignedDistance(meshData, evalDist, () => capN);
  if (!res) {
    chunk?.geometry.dispose();
    return null;
  }
  if (chunk) res.detached = [chunk];
  return res;
}

/**
 * Exact 3D flat line slice: builds the true camera-space cutting plane in mesh
 * local coordinates (zero perspective warp), genuinely detaches and removes the
 * clipped half, caps it watertightly, and returns the discarded solid chunk.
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
  const worldPlane = buildWorldCutPlaneFromNdc(camera, startNdc, endNdc, invert);
  if (!worldPlane) return null;

  const invWorld = worldMatrix.clone().invert();
  const baseLocalPlane = worldPlane.clone().applyMatrix4(invWorld);
  const symSigns = symmetry ? getSymmetrySigns(symmetry) : [[1, 1, 1] as [number, number, number]];

  let current = meshData;
  let remV = 0;
  let remT = 0;
  const detached: DetachedChunk[] = [];

  for (let k = 0; k < symSigns.length; k++) {
    const [sx, sy, sz] = symSigns[k];
    const n = new THREE.Vector3(
      baseLocalPlane.normal.x * sx,
      baseLocalPlane.normal.y * sy,
      baseLocalPlane.normal.z * sz
    );
    const nLen = n.length() || 1;
    n.divideScalar(nLen);
    const c = baseLocalPlane.constant / nLen;

    const evalDist = (x: number, y: number, z: number) =>
      n.x * x + n.y * y + n.z * z + c;

    const refined = refineMeshNearSDF(current, evalDist, 0.14, 0.16, 1, 50000);
    const chunk = extractDetachedChunk(refined, evalDist, n, () => n);
    const res = sliceMeshBySignedDistance(refined, evalDist, () => n);
    if (res) {
      current = res.meshData;
      remV += res.removedVertices;
      remT += res.removedTriangles;
      if (chunk) detached.push(chunk);
    } else if (chunk) {
      chunk.geometry.dispose();
    }
  }

  if (remV === 0) {
    detached.forEach((c) => c.geometry.dispose());
    return null;
  }
  return { meshData: current, removedVertices: remV, removedTriangles: remT, detached };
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
    if (Math.hypot(px - prev.x, py - prev.y) >= 0.02) {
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

  // Lightly smooth interior freehand tremor so the spline ribbon stays silky and kink-free
  const smoothed = filtered.map((p) => p.clone());
  for (let pass = 0; pass < 2; pass++) {
    const copy = smoothed.map((p) => p.clone());
    for (let i = 1; i < smoothed.length - 1; i++) {
      smoothed[i].set(
        copy[i - 1].x * 0.25 + copy[i].x * 0.5 + copy[i + 1].x * 0.25,
        copy[i - 1].y * 0.25 + copy[i].y * 0.5 + copy[i + 1].y * 0.25
      );
    }
  }

  const curve = new THREE.SplineCurve(smoothed);
  const sampleCount = Math.min(84, Math.max(36, smoothed.length * 4));
  // Uniform arc-length resampling eliminates clustering and flat chords on tight curves
  const poly = curve.getSpacedPoints(sampleCount);

  const startTan = new THREE.Vector2().subVectors(poly[1], poly[0]);
  if (startTan.lengthSq() > 1e-8) {
    startTan.normalize();
    poly.unshift(poly[0].clone().addScaledVector(startTan, -2.2));
  }
  const endIdx = poly.length - 1;
  const endTan = new THREE.Vector2().subVectors(poly[endIdx], poly[endIdx - 1]);
  if (endTan.lengthSq() > 1e-8) {
    endTan.normalize();
    poly.push(poly[endIdx].clone().addScaledVector(endTan, 2.2));
  }

  const segCount = poly.length - 1;
  const segNx = new Float32Array(segCount);
  const segNy = new Float32Array(segCount);
  const segLenSq = new Float32Array(segCount);
  const segLen = new Float32Array(segCount);
  const segCumLen = new Float32Array(segCount + 1);
  const sign = invert ? -1 : 1;

  let avgNx = 0;
  let avgNy = 0;
  for (let s = 0; s < segCount; s++) {
    const dx = poly[s + 1].x - poly[s].x;
    const dy = poly[s + 1].y - poly[s].y;
    const l2 = dx * dx + dy * dy;
    const l = Math.sqrt(l2) || 1;
    segLenSq[s] = l2;
    segLen[s] = l;
    segNx[s] = (-dy / l) * sign;
    segNy[s] = (dx / l) * sign;
    segCumLen[s + 1] = segCumLen[s] + l;
    avgNx += segNx[s];
    avgNy += segNy[s];
  }

  // Smooth vertex pseudo-normals remove Voronoi sign flips at sharp convex/concave bends
  const vertNx = new Float32Array(poly.length);
  const vertNy = new Float32Array(poly.length);
  for (let i = 0; i < poly.length; i++) {
    let nx = 0;
    let ny = 0;
    if (i > 0) {
      nx += segNx[i - 1];
      ny += segNy[i - 1];
    }
    if (i < segCount) {
      nx += segNx[i];
      ny += segNy[i];
    }
    const nl = Math.hypot(nx, ny) || 1;
    vertNx[i] = nx / nl;
    vertNy[i] = ny / nl;
  }

  const invWorld = worldMatrix.clone().invert();
  const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const invWorldRot = new THREE.Matrix3().setFromMatrix4(invWorld);
  const baseThrowDir = new THREE.Vector3()
    .addScaledVector(camRight, avgNx)
    .addScaledVector(camUp, avgNy);
  if (baseThrowDir.lengthSq() < 1e-8) baseThrowDir.copy(camUp);
  baseThrowDir.applyMatrix3(invWorldRot).normalize();

  const symSigns = symmetry ? getSymmetrySigns(symmetry) : [[1, 1, 1] as [number, number, number]];
  const camInv = camera.matrixWorldInverse;
  const _pNearCam = new THREE.Vector3();
  const _pFarCam = new THREE.Vector3();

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
        const pnx = t <= 1e-5 ? vertNx[s] : t >= 1 - 1e-5 ? vertNx[s + 1] : segNx[s];
        const pny = t <= 1e-5 ? vertNy[s] : t >= 1 - 1e-5 ? vertNy[s + 1] : segNy[s];
        const side = ddx * pnx + ddy * pny;
        bestDist = side >= 0 ? Math.sqrt(d2) : -Math.sqrt(d2);
        bestArc = segCumLen[s] + segLen[s] * t;
      }
    }
    return { dist: bestDist, arc: bestArc };
  };

  const samplePolyAtU = (u: number): { x: number; y: number; seg: number } => {
    const total = segCumLen[segCount];
    const cu = THREE.MathUtils.clamp(u, 0, total);
    let lo = 0;
    let hi = segCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segCumLen[mid + 1] < cu) lo = mid + 1;
      else hi = mid;
    }
    const len = segLen[lo] || 1;
    const t = THREE.MathUtils.clamp((cu - segCumLen[lo]) / len, 0, 1);
    return {
      x: poly[lo].x + (poly[lo + 1].x - poly[lo].x) * t,
      y: poly[lo].y + (poly[lo + 1].y - poly[lo].y) * t,
      seg: lo,
    };
  };

  // Size local refinement relative to mesh radius so zoom level never breaks precision
  meshData.geometry.computeBoundingSphere();
  const bsRadius = meshData.geometry.boundingSphere?.radius || 1.2;
  const maxRefEdge = Math.max(0.038, bsRadius * 0.055);

  let current = meshData;
  let remV = 0;
  let remT = 0;
  const detached: DetachedChunk[] = [];

  for (let k = 0; k < symSigns.length; k++) {
    const [sx, sy, sz] = symSigns[k];
    const evalDist = (x: number, y: number, z: number) => {
      _v.set(x * sx, y * sy, z * sz).applyMatrix4(worldMatrix).project(camera);
      return nearestOnSpline(_v.x, _v.y).dist;
    };
    const toUV = (x: number, y: number, z: number): Pt2D => {
      _v.set(x * sx, y * sy, z * sz).applyMatrix4(worldMatrix);
      const viewZ = _v.clone().applyMatrix4(camInv).z;
      _v.project(camera);
      return { u: nearestOnSpline(_v.x, _v.y).arc, v: viewZ };
    };
    const unprojectAt = (u: number, viewZ: number): THREE.Vector3 => {
      const pt = samplePolyAtU(u);
      _pNearCam.set(pt.x, pt.y, -1).unproject(camera).applyMatrix4(camInv);
      _pFarCam.set(pt.x, pt.y, 1).unproject(camera).applyMatrix4(camInv);
      const dz = _pFarCam.z - _pNearCam.z;
      const t = Math.abs(dz) > 1e-8 ? (viewZ - _pNearCam.z) / dz : 0;
      const out = _pNearCam.clone().lerp(_pFarCam, t).applyMatrix4(camera.matrixWorld).applyMatrix4(invWorld);
      out.set(out.x * sx, out.y * sy, out.z * sz);
      return out;
    };
    const makeNormalAt = (flip: number) => (u: number): THREE.Vector3 => {
      const { seg } = samplePolyAtU(u);
      const wn = new THREE.Vector3()
        .addScaledVector(camRight, segNx[seg] * flip)
        .addScaledVector(camUp, segNy[seg] * flip)
        .normalize()
        .applyMatrix3(invWorldRot);
      return new THREE.Vector3(wn.x * sx, wn.y * sy, wn.z * sz).normalize();
    };
    const isOrtho = Boolean((camera as THREE.OrthographicCamera).isOrthographicCamera);
    const keepRibbon: RibbonCapConfig = {
      stations: segCumLen,
      toUV,
      unprojectAt,
      normalAt: makeNormalAt(1),
      bisectCrossings: true,
      isOrtho,
    };
    const cutRibbon: RibbonCapConfig = {
      stations: segCumLen,
      toUV,
      unprojectAt,
      normalAt: makeNormalAt(-1),
      bisectCrossings: true,
      isOrtho,
    };
    const throwDir = new THREE.Vector3(
      baseThrowDir.x * sx,
      baseThrowDir.y * sy,
      baseThrowDir.z * sz
    ).normalize();

    const refined = refineMeshNearSDF(current, evalDist, maxRefEdge, 0.055, 2, 60000);
    const chunk = extractDetachedChunk(
      refined,
      evalDist,
      throwDir,
      undefined,
      undefined,
      true,
      cutRibbon
    );
    const res = sliceMeshBySignedDistance(
      refined,
      evalDist,
      undefined,
      undefined,
      true,
      keepRibbon
    );
    if (refined !== current && refined !== meshData) {
      refined.geometry.dispose();
    }
    if (res) {
      current = res.meshData;
      remV += res.removedVertices;
      remT += res.removedTriangles;
      if (chunk) detached.push(chunk);
    } else if (chunk) {
      chunk.geometry.dispose();
    }
  }

  if (remV === 0) {
    detached.forEach((c) => c.geometry.dispose());
    return null;
  }
  return { meshData: current, removedVertices: remV, removedTriangles: remT, detached };
}

/** Linearly interpolates all attributes of two PolyVerts. */
function lerpPolyVert(a: PolyVert, b: PolyVert, t: number): PolyVert {
  const it = 1 - t;
  return {
    x: a.x * it + b.x * t,
    y: a.y * it + b.y * t,
    z: a.z * it + b.z * t,
    u: a.u * it + b.u * t,
    v: a.v * it + b.v * t,
    r: a.r * it + b.r * t,
    g: a.g * it + b.g * t,
    b: a.b * it + b.b * t,
    m: a.m * it + b.m * t,
  };
}

/** Splits a convex polygon against plane p (inside: dist >= 0, outside: dist < 0). */
function splitPolygonByPlane(
  poly: PolyVert[],
  plane: THREE.Plane,
  planeBit = 0
): { inside: PolyVert[]; outside: PolyVert[] } {
  const n = poly.length;
  if (n < 3) return { inside: [], outside: [] };

  const EPS = 1e-6;
  const dists = new Float32Array(n);
  let hasIn = false;
  let hasOut = false;
  let hasOn = false;
  for (let i = 0; i < n; i++) {
    const pv = poly[i];
    const d = plane.normal.x * pv.x + plane.normal.y * pv.y + plane.normal.z * pv.z + plane.constant;
    dists[i] = d;
    if (d > EPS) hasIn = true;
    else if (d < -EPS) hasOut = true;
    else hasOn = true;
  }

  if (!hasOut) {
    if (planeBit && hasOn) {
      return {
        inside: poly.map((pv, i) =>
          Math.abs(dists[i]) <= EPS ? { ...pv, onPlane: (pv.onPlane || 0) | planeBit } : pv
        ),
        outside: [],
      };
    }
    return { inside: poly, outside: [] };
  }
  if (!hasIn) return { inside: [], outside: poly };

  const inside: PolyVert[] = [];
  const outside: PolyVert[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = poly[i];
    const b = poly[j];
    const da = dists[i];
    const db = dists[j];
    const aOn = Math.abs(da) <= EPS;
    const aTagged = planeBit && aOn ? { ...a, onPlane: (a.onPlane || 0) | planeBit } : a;

    if (da >= -EPS) inside.push(aTagged);
    if (da <= EPS) outside.push(aTagged);

    if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) {
      const t = THREE.MathUtils.clamp(da / (da - db), 0, 1);
      const mid = lerpPolyVert(a, b, t);
      if (planeBit) mid.onPlane = ((a.onPlane || 0) & (b.onPlane || 0)) | planeBit;
      inside.push(mid);
      outside.push(mid);
    }
  }
  return { inside, outside };
}

/** Emits fan triangles from a convex polygon into a flat PolyVert triangle list. */
function emitPolyFanTris(out: PolyVert[][], poly: PolyVert[], desiredNormal?: THREE.Vector3): void {
  if (poly.length < 3) return;
  const v0 = poly[0];
  for (let i = 1; i < poly.length - 1; i++) {
    const v1 = poly[i];
    const v2 = poly[i + 1];
    const ex = v1.x - v0.x, ey = v1.y - v0.y, ez = v1.z - v0.z;
    const fx = v2.x - v0.x, fy = v2.y - v0.y, fz = v2.z - v0.z;
    const nx = ey * fz - ez * fy;
    const ny = ez * fx - ex * fz;
    const nz = ex * fy - ey * fx;
    if (nx * nx + ny * ny + nz * nz < 1e-14) continue;
    if (desiredNormal && nx * desiredNormal.x + ny * desiredNormal.y + nz * desiredNormal.z < 0) {
      out.push([v0, v2, v1]);
    } else {
      out.push([v0, v1, v2]);
    }
  }
}

/**
 * Computes exact triangulated 2D cross-section polygons of solid meshData
 * intersected with `plane` (facing along `+plane.normal`).
 */
function buildPlaneCrossSectionTris(
  meshData: SculptMeshData,
  plane: THREE.Plane
): PolyVert[][] {
  const geo = meshData.geometry;
  const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const uv = uvAttr ? (uvAttr.array as Float32Array) : null;
  const bc = meshData.baseColors;
  const mk = meshData.masks;
  const idx = geo.getIndex();
  const vCount = meshData.vertexCount;

  // evalDist <= 0 means INSIDE the prism half-space (plane.distanceToPoint >= 0)
  const dist = new Float32Array(vCount);
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < vCount; i++) {
    const i3 = i * 3;
    let d = -(
      plane.normal.x * pos[i3] +
      plane.normal.y * pos[i3 + 1] +
      plane.normal.z * pos[i3 + 2] +
      plane.constant
    );
    if (Math.abs(d) < 1e-5) d = -1e-5;
    dist[i] = d;
    if (d > 0) hasPos = true;
    else hasNeg = true;
  }
  if (!hasPos || !hasNeg) return [];

  const secPos: number[] = [];
  const secVerts: PolyVert[] = [];
  const edgeMap = new Map<string, number>();

  const getEdgeVert = (a: number, b: number): number => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const existing = edgeMap.get(key);
    if (existing !== undefined) return existing;
    const da = dist[a];
    const db = dist[b];
    const denom = da - db;
    const t = Math.abs(denom) > 1e-12 ? THREE.MathUtils.clamp(da / denom, 0, 1) : 0.5;
    const it = 1 - t;
    const a3 = a * 3;
    const b3 = b * 3;
    const pv: PolyVert = {
      x: pos[a3] * it + pos[b3] * t,
      y: pos[a3 + 1] * it + pos[b3 + 1] * t,
      z: pos[a3 + 2] * it + pos[b3 + 2] * t,
      u: uv ? uv[a * 2] * it + uv[b * 2] * t : 0,
      v: uv ? uv[a * 2 + 1] * it + uv[b * 2 + 1] * t : 0,
      r: bc[a3] * it + bc[b3] * t,
      g: bc[a3 + 1] * it + bc[b3 + 1] * t,
      b: bc[a3 + 2] * it + bc[b3 + 2] * t,
      m: mk[a] * it + mk[b] * t,
    };
    const id = secVerts.length;
    secVerts.push(pv);
    secPos.push(pv.x, pv.y, pv.z);
    edgeMap.set(key, id);
    return id;
  };

  const capEdges: [number, number][] = [];
  const triCount = idx ? idx.count / 3 : vCount / 3;
  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const ka = dist[a] <= 0;
    const kb = dist[b] <= 0;
    const kc = dist[c] <= 0;
    const cnt = (ka ? 1 : 0) + (kb ? 1 : 0) + (kc ? 1 : 0);
    if (cnt === 1) {
      let v0 = a, v1 = b, v2 = c;
      if (kb) { v0 = b; v1 = c; v2 = a; }
      else if (kc) { v0 = c; v1 = a; v2 = b; }
      const p01 = getEdgeVert(v0, v1);
      const p02 = getEdgeVert(v0, v2);
      if (p02 !== p01) capEdges.push([p02, p01]);
    } else if (cnt === 2) {
      let v0 = a, v1 = b, v2 = c;
      if (!kb) { v0 = b; v1 = c; v2 = a; }
      else if (!kc) { v0 = c; v1 = a; v2 = b; }
      const p01 = getEdgeVert(v0, v1);
      const p02 = getEdgeVert(v0, v2);
      if (p01 !== p02) capEdges.push([p01, p02]);
    }
  }

  if (capEdges.length < 3) return [];
  const loops = chainCapEdges(capEdges, secPos);
  if (loops.length === 0) return [];

  const basis = buildCapBasis(plane.normal);
  const ptsList = loops.map((loop) =>
    loop.map((vi) => {
      const pv = secVerts[vi];
      return {
        u: pv.x * basis.u.x + pv.y * basis.u.y + pv.z * basis.u.z,
        v: pv.x * basis.v.x + pv.y * basis.v.y + pv.z * basis.v.z,
      };
    })
  );

  const triSets = triangulateLoopsWithHoles(ptsList, loops);
  const out: PolyVert[][] = [];
  for (const ts of triSets) {
    for (let i = 0; i < ts.length; i += 3) {
      const v0 = secVerts[ts[i]];
      const v1 = secVerts[ts[i + 1]];
      const v2 = secVerts[ts[i + 2]];
      emitPolyFanTris(out, [v0, v1, v2], plane.normal);
    }
  }
  return out;
}

interface GroupedTri {
  tri: PolyVert[];
  group: number; // 0 = outer clay shell, 1..4 = razor-sharp flat inner cut walls
}

/** Converts grouped triangles into a SculptMeshData keeping hard creases between flat walls and outer shell. */
function buildWeldedMeshFromGroupedTris(
  tris: GroupedTri[],
  name: string
): SculptMeshData | null {
  if (tris.length === 0) return null;
  const pos: number[] = [];
  const uv: number[] = [];
  const bc: number[] = [];
  const mk: number[] = [];
  const idx: number[] = [];
  const weldMap = new Map<string, number>();

  const getVert = (pv: PolyVert, group: number): number => {
    const key = `${group}_${Math.round(pv.x * 5000)}_${Math.round(pv.y * 5000)}_${Math.round(pv.z * 5000)}`;
    const existing = weldMap.get(key);
    if (existing !== undefined) return existing;
    const id = pos.length / 3;
    pos.push(pv.x, pv.y, pv.z);
    uv.push(pv.u, pv.v);
    bc.push(pv.r, pv.g, pv.b);
    mk.push(group === 0 ? pv.m : 0);
    weldMap.set(key, id);
    return id;
  };

  for (let i = 0; i < tris.length; i++) {
    const { tri: t, group } = tris[i];
    const ia = getVert(t[0], group);
    const ib = getVert(t[1], group);
    const ic = getVert(t[2], group);
    if (ia !== ib && ib !== ic && ia !== ic) {
      idx.push(ia, ib, ic);
    }
  }
  if (idx.length === 0) return null;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(bc), 3));
  geo.setIndex(idx);
  return createSculptMeshData(geo, name, false, new Float32Array(bc), new Float32Array(mk));
}

/**
 * Exact CSG difference subtracting a 4-plane infinite rectangular prism volume
 * from meshData: ∂(A \ B) = (∂A \ int(B)) ∪ (flip(∂B) ∩ int(A)).
 */
function subtractPrismFromMesh(
  meshData: SculptMeshData,
  planes: THREE.Plane[],
  throwDir: THREE.Vector3
): SliceResult | null {
  const geo = meshData.geometry;
  const pos = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const uv = uvAttr ? (uvAttr.array as Float32Array) : null;
  const bc = meshData.baseColors;
  const mk = meshData.masks;
  const idx = geo.getIndex();
  const vCount = meshData.vertexCount;
  const triCount = idx ? idx.count / 3 : vCount / 3;

  const readVert = (i: number): PolyVert => {
    const i3 = i * 3;
    return {
      x: pos[i3],
      y: pos[i3 + 1],
      z: pos[i3 + 2],
      u: uv ? uv[i * 2] : 0,
      v: uv ? uv[i * 2 + 1] : 0,
      r: bc[i3],
      g: bc[i3 + 1],
      b: bc[i3 + 2],
      m: mk[i],
    };
  };

  // Step A: Split ∂A against the 4 inward-facing prism planes (group 0 = smooth outer clay shell)
  const keptTris: GroupedTri[] = [];
  const removedTris: GroupedTri[] = [];
  const tmpPolyTris: PolyVert[][] = [];
  let removedTriangles = 0;
  let removedVertices = 0;

  for (let i = 0; i < vCount; i++) {
    const i3 = i * 3;
    if (mk[i] > 0.5) continue;
    let insideAll = true;
    for (let p = 0; p < 4; p++) {
      const pl = planes[p];
      if (pl.normal.x * pos[i3] + pl.normal.y * pos[i3 + 1] + pl.normal.z * pos[i3 + 2] + pl.constant < 0) {
        insideAll = false;
        break;
      }
    }
    if (insideAll) removedVertices++;
  }

  const wallRawEdges: [PolyVert, PolyVert][][] = [[], [], [], []];

  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const va = readVert(a);
    const vb = readVert(b);
    const vc = readVert(c);

    // Fully masked triangles are shielded from clipping
    if (va.m > 0.5 && vb.m > 0.5 && vc.m > 0.5) {
      keptTris.push({ tri: [va, vb, vc], group: 0 });
      continue;
    }

    let rem: PolyVert[] = [va, vb, vc];
    for (let p = 0; p < 4; p++) {
      const { inside, outside } = splitPolygonByPlane(rem, planes[p], 1 << p);
      if (outside.length >= 3) {
        tmpPolyTris.length = 0;
        emitPolyFanTris(tmpPolyTris, outside);
        for (let m = 0; m < tmpPolyTris.length; m++) {
          keptTris.push({ tri: tmpPolyTris[m], group: 0 });
        }
      }
      rem = inside;
      if (rem.length < 3) break;
    }
    if (rem.length >= 3) {
      // Capture exact boundary edges created on each prism plane so walls match Step A bit-for-bit
      const rn = rem.length;
      for (let i = 0; i < rn; i++) {
        const ea = rem[i];
        const eb = rem[(i + 1) % rn];
        const shared = (ea.onPlane || 0) & (eb.onPlane || 0);
        if (!shared) continue;
        const dx = eb.x - ea.x, dy = eb.y - ea.y, dz = eb.z - ea.z;
        if (dx * dx + dy * dy + dz * dz < 1e-12) continue;
        for (let p = 0; p < 4; p++) {
          if (shared & (1 << p)) {
            wallRawEdges[p].push([ea, eb]);
          }
        }
      }
      tmpPolyTris.length = 0;
      emitPolyFanTris(tmpPolyTris, rem);
      for (let m = 0; m < tmpPolyTris.length; m++) {
        removedTris.push({ tri: tmpPolyTris[m], group: 0 });
      }
      removedTriangles++;
    }
  }

  if (removedTriangles === 0 || keptTris.length === 0) return null;

  // Step B: Construct exact flat watertight inner cut walls (groups 1..4) from Step A's bit-exact
  // boundary edges plus matched corner-line seams between adjacent prism planes.
  const pk5 = (pv: PolyVert) =>
    `${Math.round(pv.x * 5000)}_${Math.round(pv.y * 5000)}_${Math.round(pv.z * 5000)}`;

  for (let p = 0; p < 4; p++) {
    const wallGroup = p + 1;
    const negN = planes[p].normal.clone().negate();

    // Cancel opposite coincident edge pairs (handles coplanar slivers cleanly)
    const dirCount = new Map<string, { count: number; a: PolyVert; b: PolyVert }>();
    for (let i = 0; i < wallRawEdges[p].length; i++) {
      const [ea, eb] = wallRawEdges[p][i];
      const ka = pk5(ea);
      const kb = pk5(eb);
      if (ka === kb) continue;
      const revKey = `${kb}->${ka}`;
      const rev = dirCount.get(revKey);
      if (rev && rev.count > 0) {
        rev.count--;
      } else {
        const fwdKey = `${ka}->${kb}`;
        const existing = dirCount.get(fwdKey);
        if (existing) existing.count++;
        else dirCount.set(fwdKey, { count: 1, a: ea, b: eb });
      }
    }

    const wallVerts: PolyVert[] = [];
    const wallPos: number[] = [];
    const vertIdMap = new Map<string, number>();
    const addWallVert = (pv: PolyVert): number => {
      const k = pk5(pv);
      const ex = vertIdMap.get(k);
      if (ex !== undefined) return ex;
      const id = wallVerts.length;
      wallVerts.push({ ...pv, m: 0 });
      wallPos.push(pv.x, pv.y, pv.z);
      vertIdMap.set(k, id);
      return id;
    };

    const capEdges: [number, number][] = [];
    const inDeg = new Map<number, number>();
    const outDeg = new Map<number, number>();
    for (const entry of dirCount.values()) {
      for (let c = 0; c < entry.count; c++) {
        const ia = addWallVert(entry.a);
        const ib = addWallVert(entry.b);
        capEdges.push([ia, ib]);
        outDeg.set(ia, (outDeg.get(ia) || 0) + 1);
        inDeg.set(ib, (inDeg.get(ib) || 0) + 1);
      }
    }

    // Close interior prism corner seams where wall p meets adjacent planes q
    if (capEdges.length > 0) {
      const openVerts: { id: number; imbalance: number }[] = [];
      for (let id = 0; id < wallVerts.length; id++) {
        const imb = (inDeg.get(id) || 0) - (outDeg.get(id) || 0); // >0 needs OUT, <0 needs IN
        if (imb !== 0) openVerts.push({ id, imbalance: imb });
      }
      if (openVerts.length > 0) {
        for (let q = 0; q < 4; q++) {
          if (q === p) continue;
          if (Math.abs(planes[p].normal.dot(planes[q].normal)) > 0.99) continue;
          const lineDir = new THREE.Vector3().crossVectors(planes[p].normal, planes[q].normal).normalize();
          const onCorner: { id: number; s: number; imbalance: number }[] = [];
          for (const ov of openVerts) {
            if (ov.imbalance === 0) continue;
            const pv = wallVerts[ov.id];
            const distQ =
              planes[q].normal.x * pv.x +
              planes[q].normal.y * pv.y +
              planes[q].normal.z * pv.z +
              planes[q].constant;
            if (Math.abs(distQ) < 2e-3) {
              const s = pv.x * lineDir.x + pv.y * lineDir.y + pv.z * lineDir.z;
              const times = Math.abs(ov.imbalance);
              for (let k = 0; k < times; k++) {
                onCorner.push({ id: ov.id, s, imbalance: ov.imbalance > 0 ? 1 : -1 });
              }
            }
          }
          onCorner.sort((x, y) => x.s - y.s);
          for (let i = 0; i + 1 < onCorner.length; i += 2) {
            const c0 = onCorner[i];
            const c1 = onCorner[i + 1];
            if (c0.id === c1.id) continue;
            if (c0.imbalance > 0 && c1.imbalance < 0) capEdges.push([c0.id, c1.id]);
            else if (c0.imbalance < 0 && c1.imbalance > 0) capEdges.push([c1.id, c0.id]);
            else capEdges.push([c0.id, c1.id]);
          }
        }
      }
    }

    let builtExact = false;
    if (capEdges.length >= 3) {
      const loops = chainCapEdges(capEdges, wallPos);
      if (loops.length > 0) {
        const basis = buildCapBasis(planes[p].normal);
        const ptsList = loops.map((lp) =>
          lp.map((vi) => {
            const pv = wallVerts[vi];
            return {
              u: pv.x * basis.u.x + pv.y * basis.u.y + pv.z * basis.u.z,
              v: pv.x * basis.v.x + pv.y * basis.v.y + pv.z * basis.v.z,
            };
          })
        );
        const triSets = triangulateLoopsWithHoles(ptsList, loops);
        let emitted = 0;
        for (const ts of triSets) {
          for (let i = 0; i < ts.length; i += 3) {
            const v0 = wallVerts[ts[i]];
            const v1 = wallVerts[ts[i + 1]];
            const v2 = wallVerts[ts[i + 2]];
            tmpPolyTris.length = 0;
            emitPolyFanTris(tmpPolyTris, [v0, v1, v2], planes[p].normal);
            for (let m = 0; m < tmpPolyTris.length; m++) {
              keptTris.push({ tri: tmpPolyTris[m], group: wallGroup });
              emitted++;
            }
            tmpPolyTris.length = 0;
            emitPolyFanTris(tmpPolyTris, [v0, v1, v2], negN);
            for (let m = 0; m < tmpPolyTris.length; m++) {
              removedTris.push({ tri: tmpPolyTris[m], group: wallGroup });
            }
          }
        }
        builtExact = emitted > 0;
      }
    }

    // Fallback to full cross-section re-clipping only if exact chaining returned nothing
    if (!builtExact) {
      const secTris = buildPlaneCrossSectionTris(meshData, planes[p]);
      for (let s = 0; s < secTris.length; s++) {
        let poly: PolyVert[] = secTris[s];
        for (let q = 0; q < 4; q++) {
          if (q === p) continue;
          const { inside } = splitPolygonByPlane(poly, planes[q]);
          poly = inside;
          if (poly.length < 3) break;
        }
        if (poly.length >= 3) {
          tmpPolyTris.length = 0;
          emitPolyFanTris(tmpPolyTris, poly, planes[p].normal);
          for (let m = 0; m < tmpPolyTris.length; m++) {
            keptTris.push({ tri: tmpPolyTris[m], group: wallGroup });
          }
          tmpPolyTris.length = 0;
          emitPolyFanTris(tmpPolyTris, poly, negN);
          for (let m = 0; m < tmpPolyTris.length; m++) {
            removedTris.push({ tri: tmpPolyTris[m], group: wallGroup });
          }
        }
      }
    }
  }

  const nextMesh = buildWeldedMeshFromGroupedTris(keptTris, meshData.name);
  if (!nextMesh) return null;

  const detached: DetachedChunk[] = [];
  const detachedMesh = buildWeldedMeshFromGroupedTris(removedTris, `${meshData.name}_cut`);
  if (detachedMesh) {
    detached.push({
      geometry: detachedMesh.geometry,
      direction: throwDir.clone().normalize(),
    });
  }

  return {
    meshData: nextMesh,
    removedVertices: Math.max(removedVertices, 1),
    removedTriangles,
    detached,
  };
}

/**
 * Exact CSG volumetric box cut: builds the 4 frustum planes of the drawn screen
 * rectangle in mesh local space and truly subtracts the 3D rectangular prism
 * volume, closing all 4 interior walls seamlessly and watertightly.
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
  if (ndcMaxX - ndcMinX < 0.01 || ndcMaxY - ndcMinY < 0.01) return null;

  const centerWorld = new THREE.Vector3(
    (ndcMinX + ndcMaxX) * 0.5,
    (ndcMinY + ndcMaxY) * 0.5,
    0.0
  ).unproject(camera);

  const edgePairs: [{ x: number; y: number }, { x: number; y: number }][] = [
    [{ x: ndcMinX, y: ndcMinY }, { x: ndcMinX, y: ndcMaxY }], // left
    [{ x: ndcMaxX, y: ndcMaxY }, { x: ndcMaxX, y: ndcMinY }], // right
    [{ x: ndcMaxX, y: ndcMinY }, { x: ndcMinX, y: ndcMinY }], // bottom
    [{ x: ndcMinX, y: ndcMaxY }, { x: ndcMaxX, y: ndcMaxY }], // top
  ];

  const invWorld = worldMatrix.clone().invert();
  const baseLocalPlanes: THREE.Plane[] = [];
  for (const [a, b] of edgePairs) {
    const wp = buildWorldCutPlaneFromNdc(camera, a, b, false);
    if (!wp) return null;
    if (wp.distanceToPoint(centerWorld) < 0) wp.negate();
    baseLocalPlanes.push(wp.applyMatrix4(invWorld));
  }

  const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const invWorldRot = new THREE.Matrix3().setFromMatrix4(invWorld);
  const baseThrow = camForward.clone().negate().applyMatrix3(invWorldRot).normalize();

  const symSigns = symmetry ? getSymmetrySigns(symmetry) : [[1, 1, 1] as [number, number, number]];
  let current = meshData;
  let remV = 0;
  let remT = 0;
  const detached: DetachedChunk[] = [];

  for (let k = 0; k < symSigns.length; k++) {
    const [sx, sy, sz] = symSigns[k];
    const symPlanes = baseLocalPlanes.map((bp) => {
      const n = new THREE.Vector3(bp.normal.x * sx, bp.normal.y * sy, bp.normal.z * sz);
      const len = n.length() || 1;
      n.divideScalar(len);
      return new THREE.Plane(n, bp.constant / len);
    });
    const throwDir = new THREE.Vector3(
      baseThrow.x * sx,
      baseThrow.y * sy,
      baseThrow.z * sz
    ).normalize();

    const res = subtractPrismFromMesh(current, symPlanes, throwDir);
    if (res) {
      current = res.meshData;
      remV += res.removedVertices;
      remT += res.removedTriangles;
      if (res.detached) detached.push(...res.detached);
    }
  }

  if (remT === 0) {
    detached.forEach((c) => c.geometry.dispose());
    return null;
  }
  return { meshData: current, removedVertices: remV, removedTriangles: remT, detached };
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
