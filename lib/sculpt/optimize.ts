import * as THREE from 'three';
import {
  buildAdjacency,
  syncDisplayColors,
  type SculptMeshData,
} from './primitives';

export interface OptimizeOptions {
  /** Fraction of triangles to keep (0.05 to 0.95). Default 0.5 (50% reduction). */
  targetRatio: number;
  /** Protects masked regions from losing vertex detail. */
  preserveMask?: boolean;
  /** Preserves open mesh rim edges from collapsing inward. */
  preserveBorders?: boolean;
  /** Recompute smooth normals and sync mask tint display. */
  showMask?: boolean;
}

export interface OptimizeResult {
  meshData: SculptMeshData;
  beforeTris: number;
  afterTris: number;
  beforeVerts: number;
  afterVerts: number;
  removedDegenerate: number;
}

/**
 * Min-heap of candidate edge collapses ordered by QEM error cost.
 * Uses flat parallel arrays to avoid GC churn during large mesh decimation.
 */
class EdgeMinHeap {
  costs: number[] = [];
  a: number[] = [];
  b: number[] = [];
  va: number[] = [];
  vb: number[] = [];

  get size(): number {
    return this.costs.length;
  }

  push(cost: number, u: number, v: number, verU: number, verV: number): void {
    const i = this.costs.length;
    this.costs.push(cost);
    this.a.push(u);
    this.b.push(v);
    this.va.push(verU);
    this.vb.push(verV);
    this.siftUp(i);
  }

  pop(): { cost: number; a: number; b: number; va: number; vb: number } | null {
    const n = this.costs.length;
    if (n === 0) return null;
    const out = {
      cost: this.costs[0],
      a: this.a[0],
      b: this.b[0],
      va: this.va[0],
      vb: this.vb[0],
    };
    const last = n - 1;
    if (last > 0) {
      this.costs[0] = this.costs[last];
      this.a[0] = this.a[last];
      this.b[0] = this.b[last];
      this.va[0] = this.va[last];
      this.vb[0] = this.vb[last];
    }
    this.costs.pop();
    this.a.pop();
    this.b.pop();
    this.va.pop();
    this.vb.pop();
    if (this.costs.length > 0) this.siftDown(0);
    return out;
  }

  private siftUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.costs[i] >= this.costs[p]) break;
      this.swap(i, p);
      i = p;
    }
  }

  private siftDown(i: number): void {
    const n = this.costs.length;
    while (true) {
      const l = (i << 1) + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.costs[l] < this.costs[m]) m = l;
      if (r < n && this.costs[r] < this.costs[m]) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
  }

  private swap(i: number, j: number): void {
    let t = this.costs[i]; this.costs[i] = this.costs[j]; this.costs[j] = t;
    t = this.a[i]; this.a[i] = this.a[j]; this.a[j] = t;
    t = this.b[i]; this.b[i] = this.b[j]; this.b[j] = t;
    t = this.va[i]; this.va[i] = this.va[j]; this.va[j] = t;
    t = this.vb[i]; this.vb[i] = this.vb[j]; this.vb[j] = t;
  }
}

/** Adds plane quadric (a, b, c, d) * weight into vertex quadric array Q (10 doubles/vert). */
function addPlaneQuadric(
  Q: Float64Array,
  v: number,
  a: number,
  b: number,
  c: number,
  d: number,
  w: number
): void {
  const o = v * 10;
  Q[o] += a * a * w;
  Q[o + 1] += a * b * w;
  Q[o + 2] += a * c * w;
  Q[o + 3] += a * d * w;
  Q[o + 4] += b * b * w;
  Q[o + 5] += b * c * w;
  Q[o + 6] += b * d * w;
  Q[o + 7] += c * c * w;
  Q[o + 8] += c * d * w;
  Q[o + 9] += d * d * w;
}

function evalQuadric(
  q0: number, q1: number, q2: number, q3: number,
  q4: number, q5: number, q6: number,
  q7: number, q8: number, q9: number,
  x: number, y: number, z: number
): number {
  return (
    q0 * x * x + 2 * q1 * x * y + 2 * q2 * x * z + 2 * q3 * x +
    q4 * y * y + 2 * q5 * y * z + 2 * q6 * y +
    q7 * z * z + 2 * q8 * z +
    q9
  );
}

/**
 * Computes optimal collapse position and QEM error for edge (u, v).
 * Returns [cost, px, py, pz, tBlend] where tBlend in [0,1] interpolates attributes from u->v.
 */
function computeEdgeCollapse(
  Q: Float64Array,
  pos: Float64Array,
  masks: Float32Array,
  isBorder: Uint8Array,
  u: number,
  v: number,
  preserveMask: boolean,
  preserveBorders: boolean
): [number, number, number, number, number] {
  const ou = u * 10;
  const ov = v * 10;
  const q0 = Q[ou] + Q[ov];
  const q1 = Q[ou + 1] + Q[ov + 1];
  const q2 = Q[ou + 2] + Q[ov + 2];
  const q3 = Q[ou + 3] + Q[ov + 3];
  const q4 = Q[ou + 4] + Q[ov + 4];
  const q5 = Q[ou + 5] + Q[ov + 5];
  const q6 = Q[ou + 6] + Q[ov + 6];
  const q7 = Q[ou + 7] + Q[ov + 7];
  const q8 = Q[ou + 8] + Q[ov + 8];
  const q9 = Q[ou + 9] + Q[ov + 9];

  const ux = pos[u * 3], uy = pos[u * 3 + 1], uz = pos[u * 3 + 2];
  const vx = pos[v * 3], vy = pos[v * 3 + 1], vz = pos[v * 3 + 2];
  const mx = (ux + vx) * 0.5, my = (uy + vy) * 0.5, mz = (uz + vz) * 0.5;

  const cu = evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, ux, uy, uz);
  const cv = evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, vx, vy, vz);
  const cm = evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, mx, my, mz);

  let bestCost = cm;
  let bx = mx, by = my, bz = mz, bt = 0.5;
  if (cu < bestCost) { bestCost = cu; bx = ux; by = uy; bz = uz; bt = 0; }
  if (cv < bestCost) { bestCost = cv; bx = vx; by = vy; bz = vz; bt = 1; }

  // Attempt closed-form 3x3 solve for optimal QEM position
  const det =
    q0 * (q4 * q7 - q5 * q5) -
    q1 * (q1 * q7 - q5 * q2) +
    q2 * (q1 * q5 - q4 * q2);

  const edgeLenSq = (vx - ux) * (vx - ux) + (vy - uy) * (vy - uy) + (vz - uz) * (vz - uz);
  if (Math.abs(det) > 1e-10) {
    const invDet = 1 / det;
    const sx =
      -invDet *
      (q3 * (q4 * q7 - q5 * q5) -
        q1 * (q6 * q7 - q5 * q8) +
        q2 * (q6 * q5 - q4 * q8));
    const sy =
      -invDet *
      (q0 * (q6 * q7 - q5 * q8) -
        q3 * (q1 * q7 - q5 * q2) +
        q2 * (q1 * q8 - q6 * q2));
    const sz =
      -invDet *
      (q0 * (q4 * q8 - q5 * q6) -
        q1 * (q1 * q8 - q2 * q6) +
        q3 * (q1 * q5 - q2 * q4));

    if (isFinite(sx) && isFinite(sy) && isFinite(sz)) {
      const distSq = (sx - mx) * (sx - mx) + (sy - my) * (sy - my) + (sz - mz) * (sz - mz);
      // Guard against wildly extrapolated points far from the collapsed edge
      if (distSq <= edgeLenSq * 0.75 + 1e-8) {
        const cs = evalQuadric(q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, sx, sy, sz);
        if (cs < bestCost) {
          bestCost = cs;
          bx = sx;
          by = sy;
          bz = sz;
          if (edgeLenSq > 1e-12) {
            const proj = ((sx - ux) * (vx - ux) + (sy - uy) * (vy - uy) + (sz - uz) * (vz - uz)) / edgeLenSq;
            bt = Math.max(0, Math.min(1, proj));
          }
        }
      }
    }
  }

  let penalty = 1;
  if (preserveBorders && (isBorder[u] || isBorder[v])) {
    penalty *= 40;
    // Keep border vertex anchored to preserve silhouettes
    if (isBorder[u] && !isBorder[v]) {
      bx = ux; by = uy; bz = uz; bt = 0;
    } else if (isBorder[v] && !isBorder[u]) {
      bx = vx; by = vy; bz = vz; bt = 1;
    }
  }

  if (preserveMask) {
    const maxMask = Math.max(masks[u], masks[v]);
    if (maxMask > 0.02) {
      penalty *= 1 + maxMask * 60;
      if (masks[u] > masks[v] + 0.1) {
        bx = ux; by = uy; bz = uz; bt = 0;
      } else if (masks[v] > masks[u] + 0.1) {
        bx = vx; by = vy; bz = vz; bt = 1;
      }
    }
  }

  const finalCost = Math.max(0, bestCost) * penalty + edgeLenSq * 1e-7;
  return [finalCost, bx, by, bz, bt];
}

/**
 * Optimizes (decimates) a SculptMeshData using Garland-Heckbert Quadric Error Metrics
 * while preserving painted vertex colors, UVs, masks, silhouettes, and sculptability.
 */
export function optimizeMeshData(
  source: SculptMeshData,
  options: OptimizeOptions
): OptimizeResult | null {
  const ratio = Math.max(0.05, Math.min(0.95, options.targetRatio));
  const preserveMask = options.preserveMask ?? true;
  const preserveBorders = options.preserveBorders ?? true;
  const showMask = options.showMask ?? true;

  const srcPosAttr = source.geometry.getAttribute('position');
  const srcUvAttr = source.geometry.getAttribute('uv');
  const srcIdxAttr = source.geometry.getIndex();
  if (!srcPosAttr) return null;

  const vCount = source.vertexCount;
  const tCount = srcIdxAttr ? Math.floor(srcIdxAttr.count / 3) : Math.floor(vCount / 3);
  if (tCount < 16) return null;

  const targetTris = Math.max(12, Math.floor(tCount * ratio));
  if (targetTris >= tCount - 2) return null;

  // Copy mutable working arrays (Float64 positions for numerical stability during QEM solves)
  const pos = new Float64Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const colors = new Float32Array(source.baseColors);
  const masks = new Float32Array(source.masks);
  for (let i = 0; i < vCount; i++) {
    pos[i * 3] = srcPosAttr.getX(i);
    pos[i * 3 + 1] = srcPosAttr.getY(i);
    pos[i * 3 + 2] = srcPosAttr.getZ(i);
    if (srcUvAttr) {
      uv[i * 2] = srcUvAttr.getX(i);
      uv[i * 2 + 1] = srcUvAttr.getY(i);
    }
  }

  const tris = new Int32Array(tCount * 3);
  for (let i = 0; i < tCount * 3; i++) {
    tris[i] = srcIdxAttr ? srcIdxAttr.getX(i) : i;
  }

  const triAlive = new Uint8Array(tCount);
  const vertAlive = new Uint8Array(vCount);
  vertAlive.fill(1);
  const vertVer = new Int32Array(vCount);
  const vertTris: number[][] = Array.from({ length: vCount }, () => []);
  const Q = new Float64Array(vCount * 10);
  const edgeUseCount = new Map<string, { u: number; v: number; count: number; tri: number }>();

  let aliveTris = 0;
  let removedDegenerate = 0;

  for (let t = 0; t < tCount; t++) {
    const a = tris[t * 3];
    const b = tris[t * 3 + 1];
    const c = tris[t * 3 + 2];
    if (a === b || b === c || a === c) {
      removedDegenerate++;
      continue;
    }

    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const e1x = pos[b * 3] - ax, e1y = pos[b * 3 + 1] - ay, e1z = pos[b * 3 + 2] - az;
    const e2x = pos[c * 3] - ax, e2y = pos[c * 3 + 1] - ay, e2z = pos[c * 3 + 2] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const doubleArea = Math.hypot(nx, ny, nz);
    if (doubleArea < 1e-12) {
      removedDegenerate++;
      continue;
    }

    triAlive[t] = 1;
    aliveTris++;
    vertTris[a].push(t);
    vertTris[b].push(t);
    vertTris[c].push(t);

    const invLen = 1 / doubleArea;
    const pa = nx * invLen, pb = ny * invLen, pc = nz * invLen;
    const pd = -(pa * ax + pb * ay + pc * az);
    const weight = Math.max(doubleArea * 0.5, 1e-8);

    addPlaneQuadric(Q, a, pa, pb, pc, pd, weight);
    addPlaneQuadric(Q, b, pa, pb, pc, pd, weight);
    addPlaneQuadric(Q, c, pa, pb, pc, pd, weight);

    // Track edges for initial heap seeding and border detection
    const pairs: [number, number][] = [[a, b], [b, c], [c, a]];
    for (let k = 0; k < 3; k++) {
      const u = Math.min(pairs[k][0], pairs[k][1]);
      const v = Math.max(pairs[k][0], pairs[k][1]);
      const key = `${u}_${v}`;
      const existing = edgeUseCount.get(key);
      if (existing) {
        existing.count++;
      } else {
        edgeUseCount.set(key, { u, v, count: 1, tri: t });
      }
    }
  }

  // Flag border vertices and add boundary penalty planes
  const isBorder = new Uint8Array(vCount);
  const heap = new EdgeMinHeap();

  edgeUseCount.forEach((edge) => {
    if (edge.count === 1) {
      isBorder[edge.u] = 1;
      isBorder[edge.v] = 1;
      if (preserveBorders) {
        const t = edge.tri;
        const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
        const e1x = pos[b * 3] - pos[a * 3], e1y = pos[b * 3 + 1] - pos[a * 3 + 1], e1z = pos[b * 3 + 2] - pos[a * 3 + 2];
        const e2x = pos[c * 3] - pos[a * 3], e2y = pos[c * 3 + 1] - pos[a * 3 + 1], e2z = pos[c * 3 + 2] - pos[a * 3 + 2];
        const tnx = e1y * e2z - e1z * e2y;
        const tny = e1z * e2x - e1x * e2z;
        const tnz = e1x * e2y - e1y * e2x;

        const ex = pos[edge.v * 3] - pos[edge.u * 3];
        const ey = pos[edge.v * 3 + 1] - pos[edge.u * 3 + 1];
        const ez = pos[edge.v * 3 + 2] - pos[edge.u * 3 + 2];
        const bnx = ey * tnz - ez * tny;
        const bny = ez * tnx - ex * tnz;
        const bnz = ex * tny - ey * tnx;
        const blen = Math.hypot(bnx, bny, bnz);
        if (blen > 1e-10) {
          const pa = bnx / blen, pb = bny / blen, pc = bnz / blen;
          const pd = -(pa * pos[edge.u * 3] + pb * pos[edge.u * 3 + 1] + pc * pos[edge.u * 3 + 2]);
          const bw = Math.hypot(ex, ey, ez) * 10;
          addPlaneQuadric(Q, edge.u, pa, pb, pc, pd, bw);
          addPlaneQuadric(Q, edge.v, pa, pb, pc, pd, bw);
        }
      }
    }
  });

  // Seed initial min-heap
  edgeUseCount.forEach((edge) => {
    const [cost] = computeEdgeCollapse(
      Q, pos, masks, isBorder, edge.u, edge.v, preserveMask, preserveBorders
    );
    heap.push(cost, edge.u, edge.v, 0, 0);
  });

  const neighborScratch = new Set<number>();
  const neighborA = new Set<number>();
  const neighborB = new Set<number>();
  const checkTris: number[] = [];

  // Iterative QEM edge collapse loop
  const maxIter = tCount * 6;
  let iter = 0;

  while (aliveTris > targetTris && heap.size > 0 && iter < maxIter) {
    iter++;
    const item = heap.pop();
    if (!item) break;
    const { a: u, b: v, va, vb } = item;

    if (!vertAlive[u] || !vertAlive[v] || u === v) continue;
    if (vertVer[u] !== va || vertVer[v] !== vb) continue;

    // Collect surviving incident triangles
    const uTris = vertTris[u];
    const vTris = vertTris[v];
    if (uTris.length === 0 || vTris.length === 0) continue;

    // Basic link condition check: shared neighbors must match endpoints of shared faces
    neighborA.clear();
    neighborB.clear();
    let sharedFaceCount = 0;
    for (let i = 0; i < uTris.length; i++) {
      const t = uTris[i];
      if (!triAlive[t]) continue;
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      if (i0 === v || i1 === v || i2 === v) {
        sharedFaceCount++;
        continue;
      }
      if (i0 !== u) neighborA.add(i0);
      if (i1 !== u) neighborA.add(i1);
      if (i2 !== u) neighborA.add(i2);
    }
    if (sharedFaceCount === 0 || sharedFaceCount > 2) continue;

    let sharedNeighborCount = 0;
    for (let i = 0; i < vTris.length; i++) {
      const t = vTris[i];
      if (!triAlive[t]) continue;
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      if (i0 === u || i1 === u || i2 === u) continue;
      if (i0 !== v && !neighborB.has(i0)) {
        neighborB.add(i0);
        if (neighborA.has(i0)) sharedNeighborCount++;
      }
      if (i1 !== v && !neighborB.has(i1)) {
        neighborB.add(i1);
        if (neighborA.has(i1)) sharedNeighborCount++;
      }
      if (i2 !== v && !neighborB.has(i2)) {
        neighborB.add(i2);
        if (neighborA.has(i2)) sharedNeighborCount++;
      }
    }
    // Reject pinch/non-manifold collapses
    if (sharedNeighborCount !== sharedFaceCount && sharedFaceCount === 2) continue;
    if (sharedFaceCount === 1 && sharedNeighborCount > 0) continue;

    const [, nx, ny, nz, bt] = computeEdgeCollapse(
      Q, pos, masks, isBorder, u, v, preserveMask, preserveBorders
    );

    // Normal flip guard for every surviving triangle adjacent to u or v
    checkTris.length = 0;
    for (let i = 0; i < uTris.length; i++) {
      const t = uTris[i];
      if (triAlive[t]) checkTris.push(t);
    }
    for (let i = 0; i < vTris.length; i++) {
      const t = vTris[i];
      if (triAlive[t]) {
        const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
        if (i0 !== u && i1 !== u && i2 !== u) checkTris.push(t);
      }
    }

    let flipped = false;
    for (let i = 0; i < checkTris.length; i++) {
      const t = checkTris[i];
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      // Skip faces that will be removed by collapsing u-v
      if ((i0 === u || i1 === u || i2 === u) && (i0 === v || i1 === v || i2 === v)) continue;

      const ox0 = pos[i0 * 3], oy0 = pos[i0 * 3 + 1], oz0 = pos[i0 * 3 + 2];
      const ox1 = pos[i1 * 3], oy1 = pos[i1 * 3 + 1], oz1 = pos[i1 * 3 + 2];
      const ox2 = pos[i2 * 3], oy2 = pos[i2 * 3 + 1], oz2 = pos[i2 * 3 + 2];

      const oe1x = ox1 - ox0, oe1y = oy1 - oy0, oe1z = oz1 - oz0;
      const oe2x = ox2 - ox0, oe2y = oy2 - oy0, oe2z = oz2 - oz0;
      const onx = oe1y * oe2z - oe1z * oe2y;
      const ony = oe1z * oe2x - oe1x * oe2z;
      const onz = oe1x * oe2y - oe1y * oe2x;
      const olen = Math.hypot(onx, ony, onz);
      if (olen < 1e-12) continue;

      const px0 = (i0 === u || i0 === v) ? nx : ox0;
      const py0 = (i0 === u || i0 === v) ? ny : oy0;
      const pz0 = (i0 === u || i0 === v) ? nz : oz0;
      const px1 = (i1 === u || i1 === v) ? nx : ox1;
      const py1 = (i1 === u || i1 === v) ? ny : oy1;
      const pz1 = (i1 === u || i1 === v) ? nz : oz1;
      const px2 = (i2 === u || i2 === v) ? nx : ox2;
      const py2 = (i2 === u || i2 === v) ? ny : oy2;
      const pz2 = (i2 === u || i2 === v) ? nz : oz2;

      const ne1x = px1 - px0, ne1y = py1 - py0, ne1z = pz1 - pz0;
      const ne2x = px2 - px0, ne2y = py2 - py0, ne2z = pz2 - pz0;
      const nnx = ne1y * ne2z - ne1z * ne2y;
      const nny = ne1z * ne2x - ne1x * ne2z;
      const nnz = ne1x * ne2y - ne1y * ne2x;
      const nlen = Math.hypot(nnx, nny, nnz);
      if (nlen < 1e-12) {
        flipped = true;
        break;
      }

      const dot = (onx * nnx + ony * nny + onz * nnz) / (olen * nlen);
      if (dot < 0.2) {
        flipped = true;
        break;
      }
    }
    if (flipped) continue;

    // Commit collapse: merge v into u
    pos[u * 3] = nx;
    pos[u * 3 + 1] = ny;
    pos[u * 3 + 2] = nz;

    const wA = 1 - bt;
    uv[u * 2] = uv[u * 2] * wA + uv[v * 2] * bt;
    uv[u * 2 + 1] = uv[u * 2 + 1] * wA + uv[v * 2 + 1] * bt;
    colors[u * 3] = colors[u * 3] * wA + colors[v * 3] * bt;
    colors[u * 3 + 1] = colors[u * 3 + 1] * wA + colors[v * 3 + 1] * bt;
    colors[u * 3 + 2] = colors[u * 3 + 2] * wA + colors[v * 3 + 2] * bt;
    masks[u] = masks[u] * wA + masks[v] * bt;
    if (isBorder[v]) isBorder[u] = 1;

    // Sum quadrics
    const ou = u * 10, ov = v * 10;
    for (let k = 0; k < 10; k++) Q[ou + k] += Q[ov + k];

    vertAlive[v] = 0;
    vertVer[u]++;
    vertVer[v]++;

    // Rewire triangles incident to v onto u and kill collapsed faces
    const mergedTris: number[] = [];
    for (let i = 0; i < uTris.length; i++) {
      const t = uTris[i];
      if (!triAlive[t]) continue;
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      if (i0 === v || i1 === v || i2 === v) {
        triAlive[t] = 0;
        aliveTris--;
      } else {
        mergedTris.push(t);
      }
    }
    for (let i = 0; i < vTris.length; i++) {
      const t = vTris[i];
      if (!triAlive[t]) continue;
      if (tris[t * 3] === v) tris[t * 3] = u;
      if (tris[t * 3 + 1] === v) tris[t * 3 + 1] = u;
      if (tris[t * 3 + 2] === v) tris[t * 3 + 2] = u;
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      if (i0 === i1 || i1 === i2 || i0 === i2) {
        triAlive[t] = 0;
        aliveTris--;
      } else {
        mergedTris.push(t);
      }
    }
    vertTris[u] = mergedTris;
    vertTris[v] = [];

    // Re-evaluate edges incident to u
    neighborScratch.clear();
    for (let i = 0; i < mergedTris.length; i++) {
      const t = mergedTris[i];
      const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
      if (i0 !== u && vertAlive[i0]) neighborScratch.add(i0);
      if (i1 !== u && vertAlive[i1]) neighborScratch.add(i1);
      if (i2 !== u && vertAlive[i2]) neighborScratch.add(i2);
    }

    neighborScratch.forEach((nb) => {
      const a = Math.min(u, nb);
      const b = Math.max(u, nb);
      const [cost] = computeEdgeCollapse(
        Q, pos, masks, isBorder, a, b, preserveMask, preserveBorders
      );
      heap.push(cost, a, b, vertVer[a], vertVer[b]);
    });
  }

  // Compact surviving vertices & triangles
  const remap = new Int32Array(vCount);
  remap.fill(-1);
  const newPositions: number[] = [];
  const newUvs: number[] = [];
  const newColors: number[] = [];
  const newMasks: number[] = [];
  const newIndices: number[] = [];

  for (let t = 0; t < tCount; t++) {
    if (!triAlive[t]) continue;
    const raw = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
    if (raw[0] === raw[1] || raw[1] === raw[2] || raw[0] === raw[2]) {
      removedDegenerate++;
      continue;
    }
    for (let k = 0; k < 3; k++) {
      const oldV = raw[k];
      let nv = remap[oldV];
      if (nv === -1) {
        nv = newPositions.length / 3;
        remap[oldV] = nv;
        newPositions.push(pos[oldV * 3], pos[oldV * 3 + 1], pos[oldV * 3 + 2]);
        newUvs.push(uv[oldV * 2], uv[oldV * 2 + 1]);
        newColors.push(colors[oldV * 3], colors[oldV * 3 + 1], colors[oldV * 3 + 2]);
        newMasks.push(masks[oldV]);
      }
      newIndices.push(nv);
    }
  }

  const afterVerts = newPositions.length / 3;
  const afterTris = newIndices.length / 3;
  if (afterTris < 4 || afterVerts < 4) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(newUvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(newColors, 3));
  geometry.setIndex(newIndices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const meshData: SculptMeshData = {
    geometry,
    adjacency: buildAdjacency(geometry),
    vertexCount: afterVerts,
    triangleCount: afterTris,
    baseColors: new Float32Array(newColors),
    masks: new Float32Array(newMasks),
    name: source.name,
  };
  syncDisplayColors(meshData, showMask);

  return {
    meshData,
    beforeTris: tCount,
    afterTris,
    beforeVerts: vCount,
    afterVerts,
    removedDegenerate,
  };
}
