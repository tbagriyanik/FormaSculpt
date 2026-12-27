import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createSculptMeshData,
  weldGeometry,
  type SculptMeshData,
} from './primitives';
import type { ExportOptions, MaterialPresetDef } from './types';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Prepares transformed positions & normals according to export scale, Z-up
 * rotation (for 3D printing slicers), and build-plate grounding.
 */
function prepareExportBuffers(
  meshData: SculptMeshData,
  scale: number,
  zUp: boolean,
  placeOnPlate: boolean
): { positions: Float32Array; normals: Float32Array; bounds: THREE.Box3 } {
  const posAttr = meshData.geometry.getAttribute('position');
  const normAttr = meshData.geometry.getAttribute('normal');
  const count = posAttr.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const bounds = new THREE.Box3();
  const v = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    let x = posAttr.getX(i) * scale;
    let y = posAttr.getY(i) * scale;
    let z = posAttr.getZ(i) * scale;

    let nx = normAttr ? normAttr.getX(i) : 0;
    let ny = normAttr ? normAttr.getY(i) : 1;
    let nz = normAttr ? normAttr.getZ(i) : 0;

    if (zUp) {
      // Rotate -90 deg around X: (x, y, z) -> (x, -z, y)
      const ty = y;
      y = -z;
      z = ty;
      const tny = ny;
      ny = -nz;
      nz = tny;
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;

    v.set(x, y, z);
    bounds.expandByPoint(v);
  }

  if (placeOnPlate && isFinite(bounds.min.y) && isFinite(bounds.min.z)) {
    const shift = zUp ? bounds.min.z : bounds.min.y;
    const axis = zUp ? 2 : 1;
    for (let i = 0; i < count; i++) {
      positions[i * 3 + axis] -= shift;
    }
    if (zUp) {
      bounds.min.z -= shift;
      bounds.max.z -= shift;
    } else {
      bounds.min.y -= shift;
      bounds.max.y -= shift;
    }
  }

  return { positions, normals, bounds };
}

/**
 * Generates a real Wavefront .OBJ file (and optional .MTL material definition)
 * with positions, vertex normals, UVs, and optional per-vertex RGB paint colors.
 */
export function exportOBJ(
  meshData: SculptMeshData,
  options: ExportOptions,
  materialPreset: MaterialPresetDef
): { bytes: number; filename: string } {
  const { positions, normals } = prepareExportBuffers(
    meshData,
    options.scale,
    options.zUp,
    options.placeOnPlate
  );
  const uvAttr = meshData.geometry.getAttribute('uv');
  const idx = meshData.geometry.getIndex();
  const baseColors = meshData.baseColors;
  const vCount = meshData.vertexCount;
  const baseName = options.filename.replace(/\.(obj|stl)$/i, '') || 'forma-sculpt';

  const lines: string[] = [
    `# Exported from Forma Sculpt`,
    `# Vertices: ${vCount} | Triangles: ${meshData.triangleCount}`,
    `# Scale: ${options.scale}x | Up-Axis: ${options.zUp ? 'Z-Up' : 'Y-Up'}`,
  ];

  if (options.includeMtl) {
    lines.push(`mtllib ${baseName}.mtl`);
  }
  lines.push(`o ${baseName.replace(/\s+/g, '_')}`);

  // Vertices (optionally with standard extended vertex color r g b)
  for (let i = 0; i < vCount; i++) {
    const i3 = i * 3;
    const vx = positions[i3].toFixed(5);
    const vy = positions[i3 + 1].toFixed(5);
    const vz = positions[i3 + 2].toFixed(5);
    if (options.includeVertexColors) {
      const r = baseColors[i3].toFixed(4);
      const g = baseColors[i3 + 1].toFixed(4);
      const b = baseColors[i3 + 2].toFixed(4);
      lines.push(`v ${vx} ${vy} ${vz} ${r} ${g} ${b}`);
    } else {
      lines.push(`v ${vx} ${vy} ${vz}`);
    }
  }

  const writeUvs = options.includeUVs && Boolean(uvAttr);
  if (writeUvs && uvAttr) {
    for (let i = 0; i < vCount; i++) {
      lines.push(`vt ${uvAttr.getX(i).toFixed(5)} ${uvAttr.getY(i).toFixed(5)}`);
    }
  }

  const writeNormals = options.includeNormals;
  if (writeNormals) {
    for (let i = 0; i < vCount; i++) {
      const i3 = i * 3;
      lines.push(
        `vn ${normals[i3].toFixed(5)} ${normals[i3 + 1].toFixed(5)} ${normals[i3 + 2].toFixed(5)}`
      );
    }
  }

  if (options.includeMtl) {
    lines.push(`usemtl ${materialPreset.id}`);
  }
  lines.push('s 1');

  const triCount = idx ? idx.count / 3 : vCount / 3;
  for (let i = 0; i < triCount; i++) {
    const a = (idx ? idx.getX(i * 3) : i * 3) + 1;
    const b = (idx ? idx.getX(i * 3 + 1) : i * 3 + 1) + 1;
    const c = (idx ? idx.getX(i * 3 + 2) : i * 3 + 2) + 1;
    if (writeUvs && writeNormals) {
      lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
    } else if (writeNormals) {
      lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    } else if (writeUvs) {
      lines.push(`f ${a}/${a} ${b}/${b} ${c}/${c}`);
    } else {
      lines.push(`f ${a} ${b} ${c}`);
    }
  }

  const objText = lines.join('\n');
  const objBlob = new Blob([objText], { type: 'text/plain;charset=utf-8' });
  triggerDownload(objBlob, `${baseName}.obj`);

  if (options.includeMtl) {
    const col = new THREE.Color(materialPreset.baseColor);
    const shininess = Math.round((1 - materialPreset.roughness) * 200);
    const mtlText = [
      `# Exported from Forma Sculpt`,
      `newmtl ${materialPreset.id}`,
      `Ka 0.15 0.15 0.15`,
      `Kd ${col.r.toFixed(4)} ${col.g.toFixed(4)} ${col.b.toFixed(4)}`,
      `Ks ${(0.25 + materialPreset.metalness * 0.65).toFixed(4)} ${(0.25 + materialPreset.metalness * 0.65).toFixed(4)} ${(0.25 + materialPreset.metalness * 0.65).toFixed(4)}`,
      `Ns ${Math.max(4, shininess)}`,
      `d 1.0`,
      `illum 2`,
    ].join('\n');
    window.setTimeout(() => {
      triggerDownload(new Blob([mtlText], { type: 'text/plain;charset=utf-8' }), `${baseName}.mtl`);
    }, 180);
  }

  return { bytes: objBlob.size, filename: `${baseName}.obj` };
}

/**
 * Generates a real STL file (Binary or ASCII) ready for PrusaSlicer, Cura,
 * Bambu Studio, and CAD tools.
 */
export function exportSTL(
  meshData: SculptMeshData,
  options: ExportOptions
): { bytes: number; filename: string } {
  const { positions } = prepareExportBuffers(
    meshData,
    options.scale,
    options.zUp,
    options.placeOnPlate
  );
  const idx = meshData.geometry.getIndex();
  const triCount = idx ? idx.count / 3 : meshData.vertexCount / 3;
  const baseName = options.filename.replace(/\.(obj|stl)$/i, '') || 'forma-sculpt';

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();

  if (options.stlBinary) {
    const bufferLength = 84 + triCount * 50;
    const arrayBuffer = new ArrayBuffer(bufferLength);
    const view = new DataView(arrayBuffer);

    // 80-byte ASCII header
    const header = `Forma Sculpt Binary STL (${options.zUp ? 'Z-Up' : 'Y-Up'}, ${options.scale}x)`;
    for (let i = 0; i < 80; i++) {
      view.setUint8(i, i < header.length ? header.charCodeAt(i) : 32);
    }
    view.setUint32(80, triCount, true);

    let offset = 84;
    for (let i = 0; i < triCount; i++) {
      const a = (idx ? idx.getX(i * 3) : i * 3) * 3;
      const b = (idx ? idx.getX(i * 3 + 1) : i * 3 + 1) * 3;
      const c = (idx ? idx.getX(i * 3 + 2) : i * 3 + 2) * 3;

      vA.set(positions[a], positions[a + 1], positions[a + 2]);
      vB.set(positions[b], positions[b + 1], positions[b + 2]);
      vC.set(positions[c], positions[c + 1], positions[c + 2]);
      cb.subVectors(vC, vB);
      ab.subVectors(vA, vB);
      cb.cross(ab).normalize();

      view.setFloat32(offset, cb.x, true); offset += 4;
      view.setFloat32(offset, cb.y, true); offset += 4;
      view.setFloat32(offset, cb.z, true); offset += 4;

      view.setFloat32(offset, vA.x, true); offset += 4;
      view.setFloat32(offset, vA.y, true); offset += 4;
      view.setFloat32(offset, vA.z, true); offset += 4;

      view.setFloat32(offset, vB.x, true); offset += 4;
      view.setFloat32(offset, vB.y, true); offset += 4;
      view.setFloat32(offset, vB.z, true); offset += 4;

      view.setFloat32(offset, vC.x, true); offset += 4;
      view.setFloat32(offset, vC.y, true); offset += 4;
      view.setFloat32(offset, vC.z, true); offset += 4;

      view.setUint16(offset, 0, true); offset += 2;
    }

    const blob = new Blob([arrayBuffer], { type: 'application/octet-stream' });
    triggerDownload(blob, `${baseName}.stl`);
    return { bytes: blob.size, filename: `${baseName}.stl` };
  }

  // ASCII STL
  const lines: string[] = [`solid ${baseName.replace(/\s+/g, '_')}`];
  for (let i = 0; i < triCount; i++) {
    const a = (idx ? idx.getX(i * 3) : i * 3) * 3;
    const b = (idx ? idx.getX(i * 3 + 1) : i * 3 + 1) * 3;
    const c = (idx ? idx.getX(i * 3 + 2) : i * 3 + 2) * 3;

    vA.set(positions[a], positions[a + 1], positions[a + 2]);
    vB.set(positions[b], positions[b + 1], positions[b + 2]);
    vC.set(positions[c], positions[c + 1], positions[c + 2]);
    cb.subVectors(vC, vB);
    ab.subVectors(vA, vB);
    cb.cross(ab).normalize();

    lines.push(
      `  facet normal ${cb.x.toExponential(6)} ${cb.y.toExponential(6)} ${cb.z.toExponential(6)}`,
      `    outer loop`,
      `      vertex ${vA.x.toExponential(6)} ${vA.y.toExponential(6)} ${vA.z.toExponential(6)}`,
      `      vertex ${vB.x.toExponential(6)} ${vB.y.toExponential(6)} ${vB.z.toExponential(6)}`,
      `      vertex ${vC.x.toExponential(6)} ${vC.y.toExponential(6)} ${vC.z.toExponential(6)}`,
      `    endloop`,
      `  endfacet`
    );
  }
  lines.push(`endsolid ${baseName.replace(/\s+/g, '_')}`);
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, `${baseName}.stl`);
  return { bytes: blob.size, filename: `${baseName}.stl` };
}

/**
 * Bakes the painted vertex colors onto a flat 1024x1024 UV texture PNG
 * (nearest-triangle rasterization via Canvas) so users can take painted textures
 * into external renderers or inspect UV layout.
 */
export function exportVertexColorTexturePNG(
  meshData: SculptMeshData,
  materialPreset: MaterialPresetDef,
  filename: string
): void {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = materialPreset.baseColor;
  ctx.fillRect(0, 0, size, size);

  const uvAttr = meshData.geometry.getAttribute('uv');
  const idx = meshData.geometry.getIndex();
  const base = meshData.baseColors;
  const presetCol = new THREE.Color(materialPreset.baseColor);

  if (uvAttr) {
    const triCount = idx ? idx.count / 3 : meshData.vertexCount / 3;
    for (let i = 0; i < triCount; i++) {
      const a = idx ? idx.getX(i * 3) : i * 3;
      const b = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
      const c = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;

      const r = Math.round(((base[a * 3] + base[b * 3] + base[c * 3]) / 3) * presetCol.r * 255);
      const g = Math.round(((base[a * 3 + 1] + base[b * 3 + 1] + base[c * 3 + 1]) / 3) * presetCol.g * 255);
      const bl = Math.round(((base[a * 3 + 2] + base[b * 3 + 2] + base[c * 3 + 2]) / 3) * presetCol.b * 255);

      const u0 = uvAttr.getX(a) * size;
      const v0 = (1 - uvAttr.getY(a)) * size;
      const u1 = uvAttr.getX(b) * size;
      const v1 = (1 - uvAttr.getY(b)) * size;
      const u2 = uvAttr.getX(c) * size;
      const v2 = (1 - uvAttr.getY(c)) * size;

      // Skip triangles that wrap across the UV seam
      if (
        Math.abs(u0 - u1) > size * 0.5 ||
        Math.abs(u1 - u2) > size * 0.5 ||
        Math.abs(u0 - u2) > size * 0.5
      ) {
        continue;
      }

      ctx.fillStyle = `rgb(${r},${g},${bl})`;
      ctx.beginPath();
      ctx.moveTo(u0, v0);
      ctx.lineTo(u1, v1);
      ctx.lineTo(u2, v2);
      ctx.closePath();
      ctx.fill();
    }
  }

  const baseName = filename.replace(/\.(obj|stl|png)$/i, '') || 'forma-sculpt';
  canvas.toBlob((blob) => {
    if (blob) triggerDownload(blob, `${baseName}-texture.png`);
  }, 'image/png');
}

/**
 * Imports an external .OBJ or .STL file into a clean, welded, sculpt-ready SculptMeshData.
 */
export async function importMeshFile(file: File): Promise<SculptMeshData> {
  const name = file.name.replace(/\.(obj|stl)$/i, '');
  const ext = file.name.split('.').pop()?.toLowerCase();

  if (ext === 'stl') {
    const buffer = await file.arrayBuffer();
    const loader = new STLLoader();
    const rawGeo = loader.parse(buffer);
    const welded = weldGeometry(rawGeo, 1e-4);
    rawGeo.dispose();
    return createSculptMeshData(welded, name || 'Imported STL', true);
  }

  if (ext === 'obj') {
    const text = await file.text();
    const loader = new OBJLoader();
    const group = loader.parse(text);
    const geos: THREE.BufferGeometry[] = [];

    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const g = mesh.geometry.clone();
        mesh.updateWorldMatrix(true, false);
        g.applyMatrix4(mesh.matrixWorld);
        const nonIdx = g.index ? g.toNonIndexed() : g;
        // Keep only consistent attributes before merging
        const clean = new THREE.BufferGeometry();
        clean.setAttribute('position', nonIdx.getAttribute('position').clone());
        if (nonIdx.getAttribute('uv')) {
          clean.setAttribute('uv', nonIdx.getAttribute('uv').clone());
        }
        if (nonIdx.getAttribute('color')) {
          clean.setAttribute('color', nonIdx.getAttribute('color').clone());
        }
        geos.push(clean);
        g.dispose();
      }
    });

    if (geos.length === 0) {
      throw new Error('No mesh geometry found in OBJ file.');
    }

    let merged: THREE.BufferGeometry;
    if (geos.length === 1) {
      merged = geos[0];
    } else {
      // Ensure UV presence matches across all merged meshes
      const allHaveUv = geos.every((g) => Boolean(g.getAttribute('uv')));
      const allHaveColor = geos.every((g) => Boolean(g.getAttribute('color')));
      for (const g of geos) {
        if (!allHaveUv && g.getAttribute('uv')) g.deleteAttribute('uv');
        if (!allHaveColor && g.getAttribute('color')) g.deleteAttribute('color');
      }
      const res = mergeGeometries(geos, false);
      if (!res) throw new Error('Could not merge OBJ sub-meshes.');
      merged = res;
      geos.forEach((g) => g.dispose());
    }

    const welded = weldGeometry(merged, 1e-4);
    merged.dispose();
    return createSculptMeshData(welded, name || 'Imported OBJ', true);
  }

  throw new Error('Unsupported file format. Please import an .OBJ or .STL file.');
}

/** Rough formatted byte size estimate for live export readout. */
export function estimateFileSize(
  triangleCount: number,
  vertexCount: number,
  format: 'obj' | 'stl',
  stlBinary: boolean,
  includeNormals: boolean,
  includeUVs: boolean,
  includeVertexColors: boolean
): string {
  let bytes = 0;
  if (format === 'stl') {
    bytes = stlBinary ? 84 + triangleCount * 50 : triangleCount * 240 + 48;
  } else {
    const perVert = 34 + (includeVertexColors ? 22 : 0) + (includeNormals ? 32 : 0) + (includeUVs ? 22 : 0);
    bytes = vertexCount * perVert + triangleCount * (includeNormals && includeUVs ? 38 : 22);
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
