import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MaterialPresetDef } from './types';
import type { SculptMeshData } from './primitives';

interface SdnaField {
  typeIdx: number;
  nameIdx: number;
  name: string;
  rawName: string;
  type: string;
  offset: number;
  size: number;
  isPointer: boolean;
  arrayCount: number;
}

interface SdnaStruct {
  typeIdx: number;
  type: string;
  size: number;
  fields: SdnaField[];
  fieldMap: Map<string, SdnaField>;
}

interface BlendBlock {
  code: string;
  size: number;
  oldPtr: string;
  sdnaIdx: number;
  count: number;
  dataOffset: number;
}

const ZERO_PTR = '0';

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const ch = bytes[offset + i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

function readCString(bytes: Uint8Array, offset: number): { str: string; next: number } {
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) end++;
  return { str: readAscii(bytes, offset, end - offset), next: end + 1 };
}

function readPtr(
  view: DataView,
  offset: number,
  ptrSize: number,
  littleEndian: boolean
): string {
  if (ptrSize === 8) {
    const a = view.getUint32(offset, littleEndian);
    const b = view.getUint32(offset + 4, littleEndian);
    if (a === 0 && b === 0) return ZERO_PTR;
    return `${littleEndian ? b.toString(16) : a.toString(16)}:${littleEndian ? a.toString(16) : b.toString(16)}`;
  }
  const v = view.getUint32(offset, littleEndian);
  return v === 0 ? ZERO_PTR : v.toString(16);
}

function parseFieldName(raw: string): { clean: string; isPointer: boolean; arrayCount: number } {
  const isPointer = raw.includes('*') || raw.includes('(*');
  let clean = raw.replace(/\*/g, '').replace(/[()]/g, '');
  let arrayCount = 1;
  const bracketIdx = clean.indexOf('[');
  if (bracketIdx !== -1) {
    const dims = clean.slice(bracketIdx).match(/\[(\d+)\]/g);
    if (dims) {
      for (const d of dims) {
        const n = parseInt(d.slice(1, -1), 10);
        if (n > 0) arrayCount *= n;
      }
    }
    clean = clean.slice(0, bracketIdx);
  }
  return { clean, isPointer, arrayCount };
}

/**
 * Decompresses gzip-compressed .blend buffers using browser-native DecompressionStream.
 * Throws a clear error if the file uses Zstandard (Blender 3.0+ optional compression).
 */
async function unwrapBlendCompression(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12) {
    throw new Error('File is too small to be a valid Blender (.blend) file.');
  }

  // Zstandard magic: 28 B5 2F FD
  if (
    bytes[0] === 0x28 &&
    bytes[1] === 0xb5 &&
    bytes[2] === 0x2f &&
    bytes[3] === 0xfd
  ) {
    throw new Error(
      'This .blend file uses Zstandard compression. In Blender, re-save with "Compress" unchecked (or export as .glb/.obj/.stl) to import.'
    );
  }

  // Gzip magic: 1F 8B
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error(
        'This .blend file is gzip-compressed and your browser does not support DecompressionStream. Save uncompressed in Blender or export as .glb/.obj.'
      );
    }
    const stream = new Blob([buffer])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer();
  }

  return buffer;
}

function parseDna1(
  bytes: Uint8Array,
  view: DataView,
  block: BlendBlock,
  ptrSize: number,
  littleEndian: boolean
): SdnaStruct[] {
  let off = block.dataOffset;
  if (readAscii(bytes, off, 4) !== 'SDNA') {
    throw new Error('Invalid .blend file: missing SDNA signature.');
  }
  off += 4;

  // NAME
  if (readAscii(bytes, off, 4) !== 'NAME') throw new Error('Invalid SDNA: missing NAME.');
  off += 4;
  const nameCount = view.getInt32(off, littleEndian);
  off += 4;
  const names: string[] = [];
  for (let i = 0; i < nameCount; i++) {
    const res = readCString(bytes, off);
    names.push(res.str);
    off = res.next;
  }
  off = (off + 3) & ~3;

  // TYPE
  if (readAscii(bytes, off, 4) !== 'TYPE') throw new Error('Invalid SDNA: missing TYPE.');
  off += 4;
  const typeCount = view.getInt32(off, littleEndian);
  off += 4;
  const types: string[] = [];
  for (let i = 0; i < typeCount; i++) {
    const res = readCString(bytes, off);
    types.push(res.str);
    off = res.next;
  }
  off = (off + 3) & ~3;

  // TLEN
  if (readAscii(bytes, off, 4) !== 'TLEN') throw new Error('Invalid SDNA: missing TLEN.');
  off += 4;
  const tlens: number[] = [];
  for (let i = 0; i < typeCount; i++) {
    tlens.push(view.getUint16(off, littleEndian));
    off += 2;
  }
  off = (off + 3) & ~3;

  // STRC
  if (readAscii(bytes, off, 4) !== 'STRC') throw new Error('Invalid SDNA: missing STRC.');
  off += 4;
  const structCount = view.getInt32(off, littleEndian);
  off += 4;

  const structs: SdnaStruct[] = [];
  for (let i = 0; i < structCount; i++) {
    const typeIdx = view.getUint16(off, littleEndian);
    const fieldCount = view.getUint16(off + 2, littleEndian);
    off += 4;

    const fields: SdnaField[] = [];
    const fieldMap = new Map<string, SdnaField>();
    let fieldOff = 0;

    for (let f = 0; f < fieldCount; f++) {
      const fTypeIdx = view.getUint16(off, littleEndian);
      const fNameIdx = view.getUint16(off + 2, littleEndian);
      off += 4;
      const rawName = names[fNameIdx] ?? '';
      const fType = types[fTypeIdx] ?? '';
      const parsed = parseFieldName(rawName);
      const baseSize = parsed.isPointer ? ptrSize : (tlens[fTypeIdx] ?? 0);
      const size = baseSize * parsed.arrayCount;

      const field: SdnaField = {
        typeIdx: fTypeIdx,
        nameIdx: fNameIdx,
        name: parsed.clean,
        rawName,
        type: fType,
        offset: fieldOff,
        size,
        isPointer: parsed.isPointer,
        arrayCount: parsed.arrayCount,
      };
      fields.push(field);
      if (!fieldMap.has(parsed.clean)) fieldMap.set(parsed.clean, field);
      fieldOff += size;
    }

    structs.push({
      typeIdx,
      type: types[typeIdx] ?? '',
      size: tlens[typeIdx] ?? fieldOff,
      fields,
      fieldMap,
    });
  }

  return structs;
}

/** Reads a signed int field from a Blender struct using SDNA layout. */
function readIntField(
  view: DataView,
  struct: SdnaStruct,
  baseOffset: number,
  fieldName: string,
  littleEndian: boolean
): number {
  const f = struct.fieldMap.get(fieldName);
  if (!f || f.isPointer) return 0;
  const off = baseOffset + f.offset;
  if (f.size === 2) return view.getInt16(off, littleEndian);
  if (f.size === 1) return view.getInt8(off);
  return view.getInt32(off, littleEndian);
}

/** Extracts CustomDataLayer entries inside a Blender CustomData struct. */
function readCustomDataLayers(
  bytes: Uint8Array,
  view: DataView,
  cdStruct: SdnaStruct,
  cdOffset: number,
  blockByPtr: Map<string, BlendBlock>,
  structByName: Map<string, SdnaStruct>,
  ptrSize: number,
  littleEndian: boolean
): { name: string; dataPtr: string; type: number }[] {
  const layersField = cdStruct.fieldMap.get('layers');
  const totLayer = readIntField(view, cdStruct, cdOffset, 'totlayer', littleEndian);
  if (!layersField || totLayer <= 0) return [];

  const layersPtr = readPtr(view, cdOffset + layersField.offset, ptrSize, littleEndian);
  const layersBlock = blockByPtr.get(layersPtr);
  const layerStruct = structByName.get('CustomDataLayer');
  if (!layersBlock || !layerStruct) return [];

  const out: { name: string; dataPtr: string; type: number }[] = [];
  const dataField = layerStruct.fieldMap.get('data');
  const nameField = layerStruct.fieldMap.get('name');
  if (!dataField || !nameField) return out;

  const count = Math.min(totLayer, Math.floor(layersBlock.size / Math.max(1, layerStruct.size)));
  for (let i = 0; i < count; i++) {
    const lOff = layersBlock.dataOffset + i * layerStruct.size;
    const type = readIntField(view, layerStruct, lOff, 'type', littleEndian);
    const name = readAscii(bytes, lOff + nameField.offset, nameField.size);
    const dataPtr = readPtr(view, lOff + dataField.offset, ptrSize, littleEndian);
    if (dataPtr !== ZERO_PTR) out.push({ name, dataPtr, type });
  }
  return out;
}

/**
 * Parses a Blender .blend file (uncompressed or gzip-compressed, Blender 2.6x – 4.x)
 * directly in the browser using its embedded SDNA schema and returns a normalized,
 * merged THREE.BufferGeometry converted from Blender Z-up to Three.js Y-up.
 */
export async function parseBlendToGeometry(
  rawBuffer: ArrayBuffer
): Promise<{ geometry: THREE.BufferGeometry; version: string; meshCount: number }> {
  const buffer = await unwrapBlendCompression(rawBuffer);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const magic = readAscii(bytes, 0, 7);
  if (magic !== 'BLENDER') {
    throw new Error('Invalid .blend file: missing BLENDER header.');
  }

  const ptrChar = String.fromCharCode(bytes[7]);
  const endianChar = String.fromCharCode(bytes[8]);
  const version = readAscii(bytes, 9, 3);
  const ptrSize = ptrChar === '-' ? 8 : 4;
  const littleEndian = endianChar === 'v';

  // Read all file blocks
  const blocks: BlendBlock[] = [];
  const blockByPtr = new Map<string, BlendBlock>();
  let dnaBlock: BlendBlock | null = null;
  let off = 12;

  while (off + 16 + ptrSize <= bytes.length) {
    const code = readAscii(bytes, off, 4);
    const size = view.getUint32(off + 4, littleEndian);
    const oldPtr = readPtr(view, off + 8, ptrSize, littleEndian);
    const sdnaIdx = view.getUint32(off + 8 + ptrSize, littleEndian);
    const count = view.getUint32(off + 12 + ptrSize, littleEndian);
    const dataOffset = off + 16 + ptrSize;

    const block: BlendBlock = { code, size, oldPtr, sdnaIdx, count, dataOffset };
    blocks.push(block);
    if (oldPtr !== ZERO_PTR) blockByPtr.set(oldPtr, block);
    if (code === 'DNA1') dnaBlock = block;
    if (code === 'ENDB') break;

    off = dataOffset + size;
  }

  if (!dnaBlock) {
    throw new Error('Invalid .blend file: missing DNA1 schema block.');
  }

  const structs = parseDna1(bytes, view, dnaBlock, ptrSize, littleEndian);
  const structByName = new Map<string, SdnaStruct>();
  for (const s of structs) structByName.set(s.type, s);

  const meshStruct = structByName.get('Mesh');
  const cdStruct = structByName.get('CustomData');
  const mvertStruct = structByName.get('MVert');
  const mpolyStruct = structByName.get('MPoly');
  const mloopStruct = structByName.get('MLoop');
  const mfaceStruct = structByName.get('MFace');
  const objStruct = structByName.get('Object');

  if (!meshStruct) {
    throw new Error('Could not find Mesh struct definition inside this .blend file.');
  }

  // Optional object world transforms keyed by mesh data pointer
  const meshTransformMap = new Map<string, THREE.Matrix4>();
  if (objStruct) {
    const obDataField = objStruct.fieldMap.get('data');
    const obMatField = objStruct.fieldMap.get('obmat');
    if (obDataField && obMatField) {
      for (const b of blocks) {
        if (b.code !== 'OB') continue;
        const dataPtr = readPtr(view, b.dataOffset + obDataField.offset, ptrSize, littleEndian);
        if (dataPtr === ZERO_PTR) continue;
        const mOff = b.dataOffset + obMatField.offset;
        if (mOff + 64 <= bytes.length) {
          const m = new Float32Array(16);
          for (let i = 0; i < 16; i++) m[i] = view.getFloat32(mOff + i * 4, littleEndian);
          const mat = new THREE.Matrix4().fromArray(m);
          meshTransformMap.set(dataPtr, mat);
        }
      }
    }
  }

  const geometries: THREE.BufferGeometry[] = [];

  for (const b of blocks) {
    if (b.code !== 'ME') continue;

    const meshOff = b.dataOffset;
    let vertices: Float32Array | null = null;
    let triPositions: number[] = [];

    // 1. Extract vertices: legacy mvert OR Blender 3.6–4.x CustomData "position"
    const mvertField = meshStruct.fieldMap.get('mvert');
    const totvert = readIntField(view, meshStruct, meshOff, 'totvert', littleEndian);

    if (mvertField && mvertStruct && totvert > 0) {
      const mvertPtr = readPtr(view, meshOff + mvertField.offset, ptrSize, littleEndian);
      const vb = blockByPtr.get(mvertPtr);
      const coField = mvertStruct.fieldMap.get('co');
      if (vb && coField) {
        vertices = new Float32Array(totvert * 3);
        for (let i = 0; i < totvert; i++) {
          const vo = vb.dataOffset + i * mvertStruct.size + coField.offset;
          vertices[i * 3] = view.getFloat32(vo, littleEndian);
          vertices[i * 3 + 1] = view.getFloat32(vo + 4, littleEndian);
          vertices[i * 3 + 2] = view.getFloat32(vo + 8, littleEndian);
        }
      }
    }

    const vdataField = meshStruct.fieldMap.get('vdata');
    if (!vertices && vdataField && cdStruct && totvert > 0) {
      const layers = readCustomDataLayers(
        bytes,
        view,
        cdStruct,
        meshOff + vdataField.offset,
        blockByPtr,
        structByName,
        ptrSize,
        littleEndian
      );
      const posLayer = layers.find((l) => l.name === 'position');
      if (posLayer) {
        const pb = blockByPtr.get(posLayer.dataPtr);
        if (pb && pb.size >= totvert * 12) {
          vertices = new Float32Array(totvert * 3);
          for (let i = 0; i < totvert * 3; i++) {
            vertices[i] = view.getFloat32(pb.dataOffset + i * 4, littleEndian);
          }
        }
      }
    }

    if (!vertices || totvert === 0) continue;

    // 2. Extract polygon/face indices
    const totpoly =
      readIntField(view, meshStruct, meshOff, 'totpoly', littleEndian) ||
      readIntField(view, meshStruct, meshOff, 'faces_num', littleEndian);
    const totloop =
      readIntField(view, meshStruct, meshOff, 'totloop', littleEndian) ||
      readIntField(view, meshStruct, meshOff, 'corners_num', littleEndian);

    // 2a. Legacy mpoly + mloop (Blender 2.63 – 3.5)
    const mpolyField = meshStruct.fieldMap.get('mpoly');
    const mloopField = meshStruct.fieldMap.get('mloop');
    if (mpolyField && mloopField && mpolyStruct && mloopStruct && totpoly > 0 && totloop > 0) {
      const mpPtr = readPtr(view, meshOff + mpolyField.offset, ptrSize, littleEndian);
      const mlPtr = readPtr(view, meshOff + mloopField.offset, ptrSize, littleEndian);
      const mpb = blockByPtr.get(mpPtr);
      const mlb = blockByPtr.get(mlPtr);
      if (mpb && mlb) {
        const lsField = mpolyStruct.fieldMap.get('loopstart');
        const tlField = mpolyStruct.fieldMap.get('totloop');
        const vField = mloopStruct.fieldMap.get('v');
        if (lsField && tlField && vField) {
          for (let p = 0; p < totpoly; p++) {
            const po = mpb.dataOffset + p * mpolyStruct.size;
            const start = view.getInt32(po + lsField.offset, littleEndian);
            const cnt = view.getInt32(po + tlField.offset, littleEndian);
            if (cnt < 3 || start + cnt > totloop) continue;
            const v0 = view.getUint32(mlb.dataOffset + start * mloopStruct.size + vField.offset, littleEndian);
            for (let k = 1; k < cnt - 1; k++) {
              const v1 = view.getUint32(mlb.dataOffset + (start + k) * mloopStruct.size + vField.offset, littleEndian);
              const v2 = view.getUint32(mlb.dataOffset + (start + k + 1) * mloopStruct.size + vField.offset, littleEndian);
              if (v0 < totvert && v1 < totvert && v2 < totvert) {
                triPositions.push(
                  vertices[v0 * 3], vertices[v0 * 3 + 1], vertices[v0 * 3 + 2],
                  vertices[v1 * 3], vertices[v1 * 3 + 1], vertices[v1 * 3 + 2],
                  vertices[v2 * 3], vertices[v2 * 3 + 1], vertices[v2 * 3 + 2]
                );
              }
            }
          }
        }
      }
    }

    // 2b. Modern Blender 3.6 – 4.x: poly_offset_indices + ldata ".corner_vert"
    if (triPositions.length === 0 && cdStruct && totpoly > 0 && totloop > 0) {
      const polyOffField =
        meshStruct.fieldMap.get('poly_offset_indices') ||
        meshStruct.fieldMap.get('face_offset_indices');
      const ldataField = meshStruct.fieldMap.get('ldata');
      if (polyOffField && ldataField) {
        const poPtr = readPtr(view, meshOff + polyOffField.offset, ptrSize, littleEndian);
        const pob = blockByPtr.get(poPtr);
        const lLayers = readCustomDataLayers(
          bytes,
          view,
          cdStruct,
          meshOff + ldataField.offset,
          blockByPtr,
          structByName,
          ptrSize,
          littleEndian
        );
        const cvLayer = lLayers.find((l) => l.name === '.corner_vert');
        const cvb = cvLayer ? blockByPtr.get(cvLayer.dataPtr) : undefined;
        if (pob && cvb && pob.size >= (totpoly + 1) * 4 && cvb.size >= totloop * 4) {
          for (let p = 0; p < totpoly; p++) {
            const start = view.getInt32(pob.dataOffset + p * 4, littleEndian);
            const end = view.getInt32(pob.dataOffset + (p + 1) * 4, littleEndian);
            const cnt = end - start;
            if (cnt < 3 || end > totloop) continue;
            const v0 = view.getInt32(cvb.dataOffset + start * 4, littleEndian);
            for (let k = 1; k < cnt - 1; k++) {
              const v1 = view.getInt32(cvb.dataOffset + (start + k) * 4, littleEndian);
              const v2 = view.getInt32(cvb.dataOffset + (start + k + 1) * 4, littleEndian);
              if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v0 < totvert && v1 < totvert && v2 < totvert) {
                triPositions.push(
                  vertices[v0 * 3], vertices[v0 * 3 + 1], vertices[v0 * 3 + 2],
                  vertices[v1 * 3], vertices[v1 * 3 + 1], vertices[v1 * 3 + 2],
                  vertices[v2 * 3], vertices[v2 * 3 + 1], vertices[v2 * 3 + 2]
                );
              }
            }
          }
        }
      }
    }

    // 2c. Very old Blender (<= 2.62) MFace fallback
    const mfaceField = meshStruct.fieldMap.get('mface');
    const totface = readIntField(view, meshStruct, meshOff, 'totface', littleEndian);
    if (triPositions.length === 0 && mfaceField && mfaceStruct && totface > 0) {
      const mfPtr = readPtr(view, meshOff + mfaceField.offset, ptrSize, littleEndian);
      const mfb = blockByPtr.get(mfPtr);
      const f1 = mfaceStruct.fieldMap.get('v1');
      const f2 = mfaceStruct.fieldMap.get('v2');
      const f3 = mfaceStruct.fieldMap.get('v3');
      const f4 = mfaceStruct.fieldMap.get('v4');
      if (mfb && f1 && f2 && f3 && f4) {
        for (let i = 0; i < totface; i++) {
          const fo = mfb.dataOffset + i * mfaceStruct.size;
          const v1 = view.getUint32(fo + f1.offset, littleEndian);
          const v2 = view.getUint32(fo + f2.offset, littleEndian);
          const v3 = view.getUint32(fo + f3.offset, littleEndian);
          const v4 = view.getUint32(fo + f4.offset, littleEndian);
          if (v1 < totvert && v2 < totvert && v3 < totvert) {
            triPositions.push(
              vertices[v1 * 3], vertices[v1 * 3 + 1], vertices[v1 * 3 + 2],
              vertices[v2 * 3], vertices[v2 * 3 + 1], vertices[v2 * 3 + 2],
              vertices[v3 * 3], vertices[v3 * 3 + 1], vertices[v3 * 3 + 2]
            );
            if (v4 !== 0 && v4 < totvert) {
              triPositions.push(
                vertices[v1 * 3], vertices[v1 * 3 + 1], vertices[v1 * 3 + 2],
                vertices[v3 * 3], vertices[v3 * 3 + 1], vertices[v3 * 3 + 2],
                vertices[v4 * 3], vertices[v4 * 3 + 1], vertices[v4 * 3 + 2]
              );
            }
          }
        }
      }
    }

    if (triPositions.length < 9) continue;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(triPositions, 3));

    const mat = meshTransformMap.get(b.oldPtr);
    if (mat) {
      geo.applyMatrix4(mat);
    }

    // Convert Blender Z-up coordinates to Three.js Y-up: (x, y, z) -> (x, z, -y)
    geo.rotateX(-Math.PI / 2);
    geometries.push(geo);
  }

  if (geometries.length === 0) {
    throw new Error(
      `No readable mesh geometry found inside this Blender ${version[0]}.${version.slice(1)} file. Try saving uncompressed or exporting as .glb/.obj.`
    );
  }

  const merged =
    geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
  if (!merged) {
    throw new Error('Could not merge meshes from .blend file.');
  }
  if (geometries.length > 1) geometries.forEach((g) => g.dispose());

  return { geometry: merged, version: `${version[0]}.${version.slice(1)}`, meshCount: geometries.length };
}

/**
 * Generates a self-contained Blender Python script (.py) that rebuilds the
 * sculpted mesh, painted vertex colors, UVs, and PBR material directly in
 * Blender 3.x / 4.x and saves a genuine native .blend file.
 */
export function buildBlenderPythonScript(
  meshData: SculptMeshData,
  materialPreset: MaterialPresetDef,
  filename: string,
  scale = 1
): string {
  const safeName = filename.replace(/\.(blend|py|obj|stl|glb)$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'forma_sculpt';
  const posAttr = meshData.geometry.getAttribute('position');
  const uvAttr = meshData.geometry.getAttribute('uv');
  const idx = meshData.geometry.getIndex();
  const base = meshData.baseColors;

  const verts: string[] = [];
  for (let i = 0; i < meshData.vertexCount; i++) {
    // Convert Three.js Y-up -> Blender Z-up: (x, y, z) -> (x, -z, y)
    const x = (posAttr.getX(i) * scale).toFixed(5);
    const y = (-posAttr.getZ(i) * scale).toFixed(5);
    const z = (posAttr.getY(i) * scale).toFixed(5);
    verts.push(`(${x},${y},${z})`);
  }

  const faces: string[] = [];
  const triCount = idx ? idx.count / 3 : meshData.vertexCount / 3;
  for (let i = 0; i < triCount; i++) {
    const a = idx ? idx.getX(i * 3) : i * 3;
    const b = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const c = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    faces.push(`(${a},${b},${c})`);
  }

  const colors: string[] = [];
  for (let i = 0; i < meshData.vertexCount; i++) {
    const i3 = i * 3;
    colors.push(
      `(${base[i3].toFixed(3)},${base[i3 + 1].toFixed(3)},${base[i3 + 2].toFixed(3)},1.0)`
    );
  }

  const uvs: string[] = [];
  if (uvAttr) {
    for (let i = 0; i < meshData.vertexCount; i++) {
      uvs.push(`(${uvAttr.getX(i).toFixed(4)},${uvAttr.getY(i).toFixed(4)})`);
    }
  }

  const presetCol = new THREE.Color(materialPreset.baseColor);

  return `"""
Forma Sculpt -> Native Blender (.blend) Generator
Run headlessly to produce ${safeName}.blend:
    blender --background --python ${safeName}_to_blend.py
Or open inside Blender's Scripting workspace and click Run Script.
"""
import os
import bpy

NAME = "${safeName}"
VERTS = [${verts.join(',')}]
FACES = [${faces.join(',')}]
VERTEX_COLORS = [${colors.join(',')}]
UVS = [${uvs.join(',')}]

bpy.ops.wm.read_factory_settings(use_empty=True)

mesh = bpy.data.meshes.new(NAME)
mesh.from_pydata(VERTS, [], FACES)
mesh.update()

# Smooth shading
mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

# Painted vertex color attribute (Blender 3.2+ / 4.x compatible)
if hasattr(mesh, "color_attributes"):
    col_attr = mesh.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="POINT")
    flat_cols = [c for rgba in VERTEX_COLORS for c in rgba]
    col_attr.data.foreach_set("color", flat_cols)

# UV coordinates
if UVS and len(UVS) == len(VERTS):
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v_idx = mesh.loops[loop_idx].vertex_index
            uv_layer.data[loop_idx].uv = UVS[v_idx]

obj = bpy.data.objects.new(NAME, mesh)
bpy.context.collection.objects.link(obj)
bpy.context.view_layer.objects.active = obj
obj.select_set(True)

# Material matching Forma Sculpt finish (${materialPreset.label})
mat = bpy.data.materials.new(name="${materialPreset.label}")
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
if bsdf:
    bsdf.inputs["Base Color"].default_value = (${presetCol.r.toFixed(4)}, ${presetCol.g.toFixed(4)}, ${presetCol.b.toFixed(4)}, 1.0)
    bsdf.inputs["Roughness"].default_value = ${materialPreset.roughness}
    bsdf.inputs["Metallic"].default_value = ${materialPreset.metalness}
    if hasattr(mesh, "color_attributes"):
        attr_node = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        attr_node.layer_name = "Color"
        mix = mat.node_tree.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1.0
        mix.inputs[6].default_value = (${presetCol.r.toFixed(4)}, ${presetCol.g.toFixed(4)}, ${presetCol.b.toFixed(4)}, 1.0)
        mat.node_tree.links.new(attr_node.outputs["Color"], mix.inputs[7])
        mat.node_tree.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

obj.data.materials.append(mat)

out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), f"{NAME}.blend")
bpy.ops.wm.save_as_mainfile(filepath=out_path)
print(f"Saved native Blender file: {out_path}")
`;
}
