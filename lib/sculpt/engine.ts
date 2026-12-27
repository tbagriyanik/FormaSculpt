import * as THREE from 'three';
import type {
  ClipAxis,
  FalloffType,
  SculptBrushId,
  SymmetryState,
} from './types';
import {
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

/**
 * Permanently clips/flattens all unmasked vertices on the clipped side of a
 * 3D axis-aligned plane — ideal for slicing flat 3D-printing bases and crisp facets.
 */
export function applyPlaneClip(
  meshData: SculptMeshData,
  axis: ClipAxis,
  offset: number,
  invert: boolean
): number {
  const posAttr = meshData.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const masks = meshData.masks;
  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  let affected = 0;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const unmasked = 1 - masks[i];
    if (unmasked <= 0.01) continue;
    const i3 = i * 3 + axisIdx;
    const val = pos[i3];
    const shouldClip = invert ? val > offset : val < offset;
    if (shouldClip) {
      pos[i3] = THREE.MathUtils.lerp(val, offset, unmasked);
      affected++;
    }
  }

  if (affected > 0) {
    posAttr.needsUpdate = true;
    meshData.geometry.computeVertexNormals();
    meshData.geometry.computeBoundingBox();
    meshData.geometry.computeBoundingSphere();
  }
  return affected;
}

/**
 * Screen-space line clip: projects every unmasked vertex onto the viewport plane
 * and flattens vertices on the clipped half-space cleanly onto the cutting plane.
 */
export function applyLineClip(
  meshData: SculptMeshData,
  camera: THREE.PerspectiveCamera,
  worldMatrix: THREE.Matrix4,
  startNdc: { x: number; y: number },
  endNdc: { x: number; y: number }
): number {
  const dx = endNdc.x - startNdc.x;
  const dy = endNdc.y - startNdc.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return 0;

  // Normal pointing to the left-hand side of drag vector (clipped region)
  const nx = -dy / len;
  const ny = dx / len;

  const posAttr = meshData.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const masks = meshData.masks;
  const invWorld = worldMatrix.clone().invert();
  let affected = 0;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const unmasked = 1 - masks[i];
    if (unmasked <= 0.01) continue;

    const i3 = i * 3;
    _v.set(pos[i3], pos[i3 + 1], pos[i3 + 2]).applyMatrix4(worldMatrix).project(camera);

    const side = (_v.x - startNdc.x) * nx + (_v.y - startNdc.y) * ny;
    if (side > 0) {
      // Project point back onto the clip line in NDC space preserving depth
      _v.x -= nx * side * unmasked;
      _v.y -= ny * side * unmasked;
      _v.unproject(camera).applyMatrix4(invWorld);
      pos[i3] = _v.x;
      pos[i3 + 1] = _v.y;
      pos[i3 + 2] = _v.z;
      affected++;
    }
  }

  if (affected > 0) {
    posAttr.needsUpdate = true;
    meshData.geometry.computeVertexNormals();
    meshData.geometry.computeBoundingBox();
    meshData.geometry.computeBoundingSphere();
  }
  return affected;
}

/**
 * Screen-space box clip/trim: flattens unmasked vertices inside the drawn
 * rectangle back toward the average surface depth behind them.
 */
export function applyBoxClip(
  meshData: SculptMeshData,
  camera: THREE.PerspectiveCamera,
  worldMatrix: THREE.Matrix4,
  ndcMinX: number,
  ndcMaxX: number,
  ndcMinY: number,
  ndcMaxY: number
): number {
  const posAttr = meshData.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const masks = meshData.masks;
  const invWorld = worldMatrix.clone().invert();

  // First pass: collect vertices inside box and find median depth
  const hits: { idx: number; nx: number; ny: number; nz: number; w: number }[] = [];
  let zMin = Infinity;
  let zMax = -Infinity;

  for (let i = 0; i < meshData.vertexCount; i++) {
    const unmasked = 1 - masks[i];
    if (unmasked <= 0.01) continue;
    const i3 = i * 3;
    _v.set(pos[i3], pos[i3 + 1], pos[i3 + 2]).applyMatrix4(worldMatrix).project(camera);
    if (_v.x >= ndcMinX && _v.x <= ndcMaxX && _v.y >= ndcMinY && _v.y <= ndcMaxY) {
      hits.push({ idx: i, nx: _v.x, ny: _v.y, nz: _v.z, w: unmasked });
      if (_v.z < zMin) zMin = _v.z;
      if (_v.z > zMax) zMax = _v.z;
    }
  }

  if (hits.length === 0) return 0;
  const targetZ = zMin + (zMax - zMin) * 0.42;
  let affected = 0;

  for (const h of hits) {
    if (h.nz < targetZ) {
      const nextZ = THREE.MathUtils.lerp(h.nz, targetZ, h.w);
      _v.set(h.nx, h.ny, nextZ).unproject(camera).applyMatrix4(invWorld);
      const i3 = h.idx * 3;
      pos[i3] = _v.x;
      pos[i3 + 1] = _v.y;
      pos[i3 + 2] = _v.z;
      affected++;
    }
  }

  if (affected > 0) {
    posAttr.needsUpdate = true;
    meshData.geometry.computeVertexNormals();
    meshData.geometry.computeBoundingBox();
    meshData.geometry.computeBoundingSphere();
  }
  return affected;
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
