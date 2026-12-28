import * as THREE from 'three';
import type { PrimitiveType } from './types';

export interface SculptMeshData {
  geometry: THREE.BufferGeometry;
  adjacency: Int32Array[]; // per-vertex neighbor indices
  vertexCount: number;
  triangleCount: number;
  // Base albedo RGB per vertex (0..1), independent of mask darkening
  baseColors: Float32Array;
  // Mask weight per vertex (0 = unmasked, 1 = fully masked)
  masks: Float32Array;
  // Current display color buffer = mix(baseColor, maskTint, mask)
  name: string;
}

/**
 * Spatial hash vertex welding so imported STLs and built-in geometries
 * deform seamlessly without tearing along UV seams or duplicate triangle edges.
 */
export function weldGeometry(
  raw: THREE.BufferGeometry,
  tolerance = 1e-5
): THREE.BufferGeometry {
  const posAttr = raw.getAttribute('position');
  const uvAttr = raw.getAttribute('uv');
  const colorAttr = raw.getAttribute('color');
  if (!posAttr) return raw.clone();

  const srcIndex = raw.getIndex();
  const vertCount = srcIndex ? srcIndex.count : posAttr.count;
  const invTol = 1 / tolerance;

  const map = new Map<string, number>();
  const newPositions: number[] = [];
  const newUvs: number[] = [];
  const newColors: number[] = [];
  const newIndices: number[] = [];

  for (let i = 0; i < vertCount; i++) {
    const idx = srcIndex ? srcIndex.getX(i) : i;
    const x = posAttr.getX(idx);
    const y = posAttr.getY(idx);
    const z = posAttr.getZ(idx);

    const key = `${Math.round(x * invTol)}_${Math.round(y * invTol)}_${Math.round(z * invTol)}`;
    let mapped = map.get(key);
    if (mapped === undefined) {
      mapped = newPositions.length / 3;
      map.set(key, mapped);
      newPositions.push(x, y, z);

      if (uvAttr) {
        newUvs.push(uvAttr.getX(idx), uvAttr.getY(idx));
      } else {
        // Fallback spherical UV so custom textures always map cleanly
        const len = Math.hypot(x, y, z) || 1;
        const u = 0.5 + Math.atan2(z / len, x / len) / (2 * Math.PI);
        const v = 0.5 - Math.asin(THREE.MathUtils.clamp(y / len, -1, 1)) / Math.PI;
        newUvs.push(u, v);
      }

      if (colorAttr) {
        newColors.push(colorAttr.getX(idx), colorAttr.getY(idx), colorAttr.getZ(idx));
      } else {
        newColors.push(1, 1, 1);
      }
    }
    newIndices.push(mapped);
  }

  // Filter degenerate triangles
  const cleanIndices: number[] = [];
  for (let i = 0; i < newIndices.length; i += 3) {
    const a = newIndices[i];
    const b = newIndices[i + 1];
    const c = newIndices[i + 2];
    if (a !== b && b !== c && a !== c) {
      cleanIndices.push(a, b, c);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(newUvs, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(newColors, 3));
  out.setIndex(cleanIndices);
  out.computeVertexNormals();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/**
 * Generates clean spherical UV coordinates when missing or after heavy deformation.
 */
export function generateSphericalUVs(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const count = pos.count;
  const uvs = new Float32Array(count * 2);
  geo.computeBoundingBox();
  const center = new THREE.Vector3();
  if (geo.boundingBox) geo.boundingBox.getCenter(center);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i) - center.x;
    const y = pos.getY(i) - center.y;
    const z = pos.getZ(i) - center.z;
    const len = Math.hypot(x, y, z) || 1;
    uvs[i * 2] = 0.5 + Math.atan2(z / len, x / len) / (2 * Math.PI);
    uvs[i * 2 + 1] = 0.5 - Math.asin(THREE.MathUtils.clamp(y / len, -1, 1)) / Math.PI;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

/**
 * Builds vertex neighbor adjacency lists for smooth/pinch/mask-blur/cavity ops.
 */
export function buildAdjacency(geometry: THREE.BufferGeometry): Int32Array[] {
  const posAttr = geometry.getAttribute('position');
  const count = posAttr.count;
  const sets: Set<number>[] = new Array(count);
  for (let i = 0; i < count; i++) sets[i] = new Set();

  // Map coincident split-normal vertices (e.g. crisp clay cut seams) to one shared neighbor bucket
  const posGroups = new Map<string, number[]>();
  const groupIdMap = new Map<string, number>();
  const vertGroup = new Int32Array(count);
  let nextGroupId = 0;
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(posAttr.getX(i) * 4000)}_${Math.round(
      posAttr.getY(i) * 4000
    )}_${Math.round(posAttr.getZ(i) * 4000)}`;
    let grp = posGroups.get(key);
    let gid = groupIdMap.get(key);
    if (!grp || gid === undefined) {
      grp = [];
      gid = nextGroupId++;
      posGroups.set(key, grp);
      groupIdMap.set(key, gid);
    }
    grp.push(i);
    vertGroup[i] = gid;
  }

  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    sets[a].add(b);
    sets[b].add(a);
  };

  const index = geometry.getIndex();
  if (index) {
    const arr = index.array;
    for (let i = 0; i < arr.length; i += 3) {
      const a = arr[i];
      const b = arr[i + 1];
      const c = arr[i + 2];
      addEdge(a, b);
      addEdge(b, c);
      addEdge(c, a);
    }
  } else {
    for (let i = 0; i < count; i += 3) {
      addEdge(i, i + 1);
      addEdge(i + 1, i + 2);
      addEdge(i + 2, i);
    }
  }

  // Share neighbors across coincident seam vertices so smoothing never splits hard-edge cuts
  for (const grp of posGroups.values()) {
    if (grp.length <= 1) continue;
    const merged = new Set<number>();
    for (const v of grp) {
      for (const n of sets[v]) {
        if (vertGroup[n] !== vertGroup[v]) merged.add(n);
      }
    }
    for (const v of grp) {
      sets[v] = new Set(merged);
    }
  }

  return sets.map((s) => Int32Array.from(s));
}

/**
 * Refreshes vertex colors attribute by compositing baseColors and mask overlay.
 */
export function syncDisplayColors(meshData: SculptMeshData, showMask = true): void {
  const colorAttr = meshData.geometry.getAttribute('color') as THREE.BufferAttribute;
  if (!colorAttr) return;
  const dst = colorAttr.array as Float32Array;
  const base = meshData.baseColors;
  const masks = meshData.masks;
  const n = meshData.vertexCount;

  // Distinct cool charcoal-indigo mask tint so masked zones read crisply on clay, metal & porcelain
  const mr = 0.14;
  const mg = 0.18;
  const mb = 0.28;

  for (let i = 0; i < n; i++) {
    const m = showMask ? masks[i] : 0;
    const inv = 1 - m * 0.78;
    const i3 = i * 3;
    dst[i3] = base[i3] * inv + mr * (m * 0.78);
    dst[i3 + 1] = base[i3 + 1] * inv + mg * (m * 0.78);
    dst[i3 + 2] = base[i3 + 2] * inv + mb * (m * 0.78);
  }
  colorAttr.needsUpdate = true;
}

/**
 * Flips triangle winding (b <-> c) on closed meshes whose signed volume is negative
 * so imported inside-out .obj/.stl/.glb shells render as solid outward clay.
 */
function ensureOutwardWinding(geo: THREE.BufferGeometry): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count < 12) return;
  const pos = posAttr.array as Float32Array;
  const idx = geo.getIndex();
  const triCount = idx ? idx.count / 3 : posAttr.count / 3;
  if (triCount < 4) return;

  const checkClosed = triCount <= 60000;
  const edgeCounts = checkClosed ? new Map<string, number>() : null;
  const pk = (vi: number) =>
    `${Math.round(pos[vi * 3] * 2000)}_${Math.round(pos[vi * 3 + 1] * 2000)}_${Math.round(pos[vi * 3 + 2] * 2000)}`;

  let vol = 0;
  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    vol +=
      (ax * (by * cz - bz * cy) +
        ay * (bz * cx - bx * cz) +
        az * (bx * cy - by * cx)) /
      6;
    if (edgeCounts) {
      const ka = pk(a), kb = pk(b), kc = pk(c);
      const ek = (u: string, v: string) => (u < v ? `${u}|${v}` : `${v}|${u}`);
      const e1 = ek(ka, kb), e2 = ek(kb, kc), e3 = ek(kc, ka);
      edgeCounts.set(e1, (edgeCounts.get(e1) || 0) + 1);
      edgeCounts.set(e2, (edgeCounts.get(e2) || 0) + 1);
      edgeCounts.set(e3, (edgeCounts.get(e3) || 0) + 1);
    }
  }
  if (vol >= -1e-4) return;

  if (edgeCounts && edgeCounts.size > 0) {
    let open = 0;
    for (const cnt of edgeCounts.values()) if (cnt === 1) open++;
    if (open > edgeCounts.size * 0.05) return;
  }

  if (idx) {
    const arr = idx.array as Uint16Array | Uint32Array;
    for (let t = 0; t < triCount; t++) {
      const tmp = arr[t * 3 + 1];
      arr[t * 3 + 1] = arr[t * 3 + 2];
      arr[t * 3 + 2] = tmp;
    }
    idx.needsUpdate = true;
  } else {
    const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const colAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    for (let t = 0; t < triCount; t++) {
      const b = t * 3 + 1;
      const c = t * 3 + 2;
      for (let k = 0; k < 3; k++) {
        const tmp = pos[b * 3 + k];
        pos[b * 3 + k] = pos[c * 3 + k];
        pos[c * 3 + k] = tmp;
      }
      if (uvAttr) {
        const ua = uvAttr.array as Float32Array;
        for (let k = 0; k < 2; k++) {
          const tmp = ua[b * 2 + k];
          ua[b * 2 + k] = ua[c * 2 + k];
          ua[c * 2 + k] = tmp;
        }
      }
      if (colAttr) {
        const ca = colAttr.array as Float32Array;
        for (let k = 0; k < 3; k++) {
          const tmp = ca[b * 3 + k];
          ca[b * 3 + k] = ca[c * 3 + k];
          ca[c * 3 + k] = tmp;
        }
      }
    }
    posAttr.needsUpdate = true;
    if (uvAttr) uvAttr.needsUpdate = true;
    if (colAttr) colAttr.needsUpdate = true;
  }
}

/**
 * Wraps a welded BufferGeometry in SculptMeshData with normalized studio bounds.
 */
export function createSculptMeshData(
  weldedGeo: THREE.BufferGeometry,
  name: string,
  normalize = true,
  existingColors?: Float32Array,
  existingMasks?: Float32Array
): SculptMeshData {
  if (normalize) {
    weldedGeo.computeBoundingBox();
    const box = weldedGeo.boundingBox!;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const targetScale = 1.95 / maxDim;
    weldedGeo.translate(-center.x, -center.y, -center.z);
    weldedGeo.scale(targetScale, targetScale, targetScale);
  }

  // Ensure grounded gracefully above studio floor plane (centered around y = 1.05)
  if (normalize) {
    weldedGeo.computeBoundingBox();
    const minY = weldedGeo.boundingBox!.min.y;
    weldedGeo.translate(0, -minY + 0.08, 0);
  }

  ensureOutwardWinding(weldedGeo);
  weldedGeo.computeVertexNormals();
  weldedGeo.computeBoundingBox();
  weldedGeo.computeBoundingSphere();

  const vertexCount = weldedGeo.getAttribute('position').count;
  const idx = weldedGeo.getIndex();
  const triangleCount = idx ? idx.count / 3 : vertexCount / 3;

  const baseColors = new Float32Array(vertexCount * 3);
  if (existingColors && existingColors.length === vertexCount * 3) {
    baseColors.set(existingColors);
  } else {
    const colAttr = weldedGeo.getAttribute('color');
    if (colAttr) {
      for (let i = 0; i < vertexCount; i++) {
        baseColors[i * 3] = colAttr.getX(i);
        baseColors[i * 3 + 1] = colAttr.getY(i);
        baseColors[i * 3 + 2] = colAttr.getZ(i);
      }
    } else {
      baseColors.fill(1);
    }
  }

  const masks = new Float32Array(vertexCount);
  if (existingMasks && existingMasks.length === vertexCount) {
    masks.set(existingMasks);
  }

  weldedGeo.setAttribute(
    'color',
    new THREE.BufferAttribute(new Float32Array(baseColors), 3)
  );

  const adjacency = buildAdjacency(weldedGeo);

  const data: SculptMeshData = {
    geometry: weldedGeo,
    adjacency,
    vertexCount,
    triangleCount,
    baseColors,
    masks,
    name,
  };
  syncDisplayColors(data, true);
  return data;
}

/** Smooth Gaussian lobe helper for shaping the procedural Sculpted Bust. */
function gauss3(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number
): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dy * dy + dz * dz));
}

/**
 * Generates an evocative, studio-quality classical clay head form (single welded
 * icosahedral mesh) ready for immediate sculpting, masking, clipping, or painting.
 */
function buildBustGeometry(): THREE.BufferGeometry {
  // Icosahedron detail 38 gives ~14.4k evenly distributed isotropic triangles — ideal for sculpting!
  const raw = new THREE.IcosahedronGeometry(1.0, 26);
  const geo = weldGeometry(raw);
  raw.dispose();

  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Base cranium & jaw elongation
    const isLower = Math.max(0, -y);
    x *= 0.78 - isLower * 0.22 * (1 - Math.exp(-isLower * 2.2));
    y *= 1.06;
    z *= 0.88;

    // Slight forward shift at forehead, tuck back at chin/neck
    if (y > 0.15) {
      z *= 1.0 + 0.05 * Math.sin(Math.min(1, y) * Math.PI);
    }

    // Back of skull fullness (occiput)
    const backSkull = gauss3(x, y, z, 0, 0.28, -0.58, 0.55, 0.45, 0.48);
    z -= backSkull * 0.14;
    y += backSkull * 0.04;

    // Brow ridge & eye sockets
    const brow = gauss3(Math.abs(x), y, z, 0.24, 0.2, 0.76, 0.26, 0.09, 0.25);
    const socket = gauss3(Math.abs(x), y, z, 0.25, 0.04, 0.74, 0.16, 0.11, 0.24);
    z += brow * 0.07 - socket * 0.09;

    // Zygomatic arches (cheekbones)
    const cheek = gauss3(Math.abs(x), y, z, 0.42, -0.1, 0.52, 0.22, 0.16, 0.3);
    x += Math.sign(x) * cheek * 0.08;
    z += cheek * 0.05;

    // Temple planes (sculptural planar feel)
    const temple = gauss3(Math.abs(x), y, z, 0.56, 0.28, 0.36, 0.22, 0.28, 0.32);
    x -= Math.sign(x) * temple * 0.06;

    // Nose bridge & tip
    const noseBridge = gauss3(x, y, z, 0, 0.02, 0.82, 0.085, 0.22, 0.25);
    const noseTip = gauss3(x, y, z, 0, -0.14, 0.88, 0.095, 0.08, 0.22);
    z += noseBridge * 0.09 + noseTip * 0.12;

    // Lips / mouth mound
    const upperLip = gauss3(x, y, z, 0, -0.34, 0.76, 0.18, 0.055, 0.2);
    const lipCrease = gauss3(x, y, z, 0, -0.4, 0.76, 0.18, 0.025, 0.18);
    const lowerLip = gauss3(x, y, z, 0, -0.46, 0.72, 0.16, 0.055, 0.2);
    z += upperLip * 0.065 - lipCrease * 0.05 + lowerLip * 0.055;

    // Chin prominence & jaw taper
    const chin = gauss3(x, y, z, 0, -0.74, 0.55, 0.2, 0.18, 0.28);
    z += chin * 0.11;
    y -= chin * 0.06;

    // Subtle ear mass hints
    const ear = gauss3(Math.abs(x), y, z, 0.74, 0.0, -0.08, 0.14, 0.26, 0.16);
    x += Math.sign(x) * ear * 0.06;

    // Smooth neck column extending downward
    if (y < -0.58) {
      const t = Math.min(1, (-y - 0.58) / 0.48);
      const ease = t * t * (3 - 2 * t);
      const neckRadius = 0.42 + ease * 0.22;
      const angle = Math.atan2(z, x);
      const targetX = Math.cos(angle) * neckRadius;
      const targetZ = Math.sin(angle) * (neckRadius * 0.92) - 0.08;
      x = THREE.MathUtils.lerp(x, targetX, ease * 0.72);
      z = THREE.MathUtils.lerp(z, targetZ, ease * 0.72);
      // Slight flat cut at very bottom so it seats solidly like a studio bust
      if (y < -0.96) {
        y = THREE.MathUtils.lerp(y, -0.98, 0.85);
      }
    }

    pos.setXYZ(i, x, y, z);
  }

  generateSphericalUVs(geo);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a high-resolution welded primitive BufferGeometry ready for sculpting.
 */
export function buildPrimitive(type: PrimitiveType): SculptMeshData {
  let raw: THREE.BufferGeometry;
  let name = 'Sculpt Form';

  switch (type) {
    case 'bust': {
      const bustGeo = buildBustGeometry();
      return createSculptMeshData(bustGeo, 'Classical Bust', true);
    }
    case 'sphere':
      raw = new THREE.IcosahedronGeometry(0.95, 22);
      name = 'Clay Sphere';
      break;
    case 'cube': {
      raw = new THREE.BoxGeometry(1.4, 1.4, 1.4, 34, 34, 34);
      // Softly round corners like a sculpted block of clay
      const p = raw.getAttribute('position');
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.set(p.getX(i), p.getY(i), p.getZ(i));
        const unit = v.clone().normalize().multiplyScalar(0.88);
        v.lerp(unit, 0.28);
        p.setXYZ(i, v.x, v.y, v.z);
      }
      name = 'Sculpt Block';
      break;
    }
    case 'flatCube':
      raw = new THREE.BoxGeometry(1.4, 1.4, 1.4, 34, 34, 34);
      name = 'Plain Cube';
      break;
    case 'torus':
      raw = new THREE.TorusGeometry(0.68, 0.28, 48, 96);
      name = 'Clay Torus';
      break;
    case 'cylinder':
      raw = new THREE.CylinderGeometry(0.62, 0.62, 1.6, 64, 40, false);
      name = 'Clay Cylinder';
      break;
    case 'icosahedron':
      raw = new THREE.IcosahedronGeometry(0.96, 3);
      name = 'Low-Poly Core';
      break;
    default:
      raw = new THREE.IcosahedronGeometry(0.95, 22);
      name = 'Clay Sphere';
  }

  const welded = weldGeometry(raw);
  raw.dispose();
  return createSculptMeshData(welded, name, true);
}

/**
 * Uniformly subdivides every triangle into 4 child triangles with optional
 * smooth Laplacian vertex relaxation so sculpting resolution increases 4x.
 */
export function subdivideMeshData(
  meshData: SculptMeshData,
  maxTriangles = 180000
): SculptMeshData | null {
  if (meshData.triangleCount * 4 > maxTriangles) return null;

  const geo = meshData.geometry;
  const posAttr = geo.getAttribute('position');
  const uvAttr = geo.getAttribute('uv');
  const srcIndex = geo.getIndex();
  const baseColors = meshData.baseColors;
  const masks = meshData.masks;

  const vCount = posAttr.count;
  const newPos: number[] = Array.from(posAttr.array as Float32Array);
  const newUv: number[] = uvAttr
    ? Array.from(uvAttr.array as Float32Array)
    : new Array(vCount * 2).fill(0);
  const newBaseColors: number[] = Array.from(baseColors);
  const newMasks: number[] = Array.from(masks);
  const newIndices: number[] = [];

  const edgeCache = new Map<string, number>();

  const getMidpoint = (a: number, b: number): number => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const existing = edgeCache.get(key);
    if (existing !== undefined) return existing;

    const mid = newPos.length / 3;
    newPos.push(
      (newPos[a * 3] + newPos[b * 3]) * 0.5,
      (newPos[a * 3 + 1] + newPos[b * 3 + 1]) * 0.5,
      (newPos[a * 3 + 2] + newPos[b * 3 + 2]) * 0.5
    );
    newUv.push(
      (newUv[a * 2] + newUv[b * 2]) * 0.5,
      (newUv[a * 2 + 1] + newUv[b * 2 + 1]) * 0.5
    );
    newBaseColors.push(
      (newBaseColors[a * 3] + newBaseColors[b * 3]) * 0.5,
      (newBaseColors[a * 3 + 1] + newBaseColors[b * 3 + 1]) * 0.5,
      (newBaseColors[a * 3 + 2] + newBaseColors[b * 3 + 2]) * 0.5
    );
    newMasks.push((newMasks[a] + newMasks[b]) * 0.5);

    edgeCache.set(key, mid);
    return mid;
  };

  const triCount = srcIndex ? srcIndex.count / 3 : vCount / 3;
  for (let i = 0; i < triCount; i++) {
    const a = srcIndex ? srcIndex.getX(i * 3) : i * 3;
    const b = srcIndex ? srcIndex.getX(i * 3 + 1) : i * 3 + 1;
    const c = srcIndex ? srcIndex.getX(i * 3 + 2) : i * 3 + 2;

    const ab = getMidpoint(a, b);
    const bc = getMidpoint(b, c);
    const ca = getMidpoint(c, a);

    newIndices.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }

  const nextGeo = new THREE.BufferGeometry();
  nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  nextGeo.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
  nextGeo.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(new Float32Array(newBaseColors), 3)
  );
  nextGeo.setIndex(newIndices);

  const adjacency = buildAdjacency(nextGeo);

  // Subtle single-pass smoothing so subdivided silhouettes curve organically
  const p = nextGeo.getAttribute('position').array as Float32Array;
  const smoothed = new Float32Array(p.length);
  const weight = 0.24;
  for (let i = 0; i < adjacency.length; i++) {
    const nbrs = adjacency[i];
    if (nbrs.length === 0) {
      smoothed[i * 3] = p[i * 3];
      smoothed[i * 3 + 1] = p[i * 3 + 1];
      smoothed[i * 3 + 2] = p[i * 3 + 2];
      continue;
    }
    let sx = 0,
      sy = 0,
      sz = 0;
    for (let j = 0; j < nbrs.length; j++) {
      const ni = nbrs[j] * 3;
      sx += p[ni];
      sy += p[ni + 1];
      sz += p[ni + 2];
    }
    const inv = 1 / nbrs.length;
    smoothed[i * 3] = p[i * 3] + (sx * inv - p[i * 3]) * weight;
    smoothed[i * 3 + 1] = p[i * 3 + 1] + (sy * inv - p[i * 3 + 1]) * weight;
    smoothed[i * 3 + 2] = p[i * 3 + 2] + (sz * inv - p[i * 3 + 2]) * weight;
  }
  p.set(smoothed);
  nextGeo.getAttribute('position').needsUpdate = true;
  nextGeo.computeVertexNormals();
  nextGeo.computeBoundingBox();
  nextGeo.computeBoundingSphere();

  const result: SculptMeshData = {
    geometry: nextGeo,
    adjacency,
    vertexCount: nextGeo.getAttribute('position').count,
    triangleCount: newIndices.length / 3,
    baseColors: new Float32Array(newBaseColors),
    masks: new Float32Array(newMasks),
    name: meshData.name,
  };
  syncDisplayColors(result, true);
  return result;
}
