export type StudioMode = 'sculpt' | 'mask' | 'clip' | 'texture';

export type SculptBrushId =
  | 'draw'
  | 'clay'
  | 'smooth'
  | 'inflate'
  | 'pinch'
  | 'crease'
  | 'flatten'
  | 'grab';

export type MaskToolId = 'maskBrush' | 'unmaskBrush' | 'boxMask';

export type ClipToolId = 'clipLine' | 'clipSpline' | 'clipBox' | 'clipPlane';

export type FalloffType = 'smooth' | 'sharp' | 'sphere' | 'flat';

export type PrimitiveType =
  | 'bust'
  | 'sphere'
  | 'cube'
  | 'flatCube'
  | 'torus'
  | 'cylinder'
  | 'icosahedron';

export type MaterialPresetId =
  | 'terracotta'
  | 'chavant'
  | 'plaster'
  | 'bronze'
  | 'titanium'
  | 'porcelain';

export type BumpPatternId =
  | 'none'
  | 'clay'
  | 'chisel'
  | 'stone'
  | 'brushed'
  | 'hammered';

export type LightingPresetId = 'studio' | 'warm' | 'cool' | 'dramatic';

export type CameraPresetId = 'perspective' | 'front' | 'right' | 'top' | 'back';

export type ClipAxis = 'x' | 'y' | 'z';

export interface SymmetryState {
  x: boolean;
  y: boolean;
  z: boolean;
}

export interface ClipPlaneState {
  enabled: boolean;
  axis: ClipAxis;
  offset: number; // -1.5 to 1.5
  invert: boolean;
  previewCutaway: boolean; // real-time WebGL clippingPlane cutaway preview
}

export interface BrushSettings {
  sculptBrush: SculptBrushId;
  radius: number; // world units (0.04 to 0.9)
  strength: number; // 0.05 to 1.0
  invert: boolean;
  falloff: FalloffType;
  symmetry: SymmetryState;
}

export interface MaskSettings {
  tool: MaskToolId;
  strength: number;
  visible: boolean;
}

export interface TextureSettings {
  paintColor: string;
  paintStrength: number;
  paintMode: 'brush' | 'erase';
  materialPreset: MaterialPresetId;
  bumpPattern: BumpPatternId;
  bumpIntensity: number;
  textureScale: number;
  hasCustomTexture: boolean;
  customTextureName: string | null;
}

export interface MeshStats {
  vertices: number;
  triangles: number;
  bounds: { x: number; y: number; z: number };
  maskedPercent: number;
  meshName: string;
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  depth: number;
}

export interface ExportOptions {
  format: 'obj' | 'stl' | 'glb' | 'blendPy';
  filename: string;
  scale: number; // multiplier (e.g. 50 for 50mm units)
  zUp: boolean; // rotate Y-up to Z-up for 3D printing slicers
  placeOnPlate: boolean; // shift min-Z (or min-Y) to 0
  // OBJ options
  includeNormals: boolean;
  includeUVs: boolean;
  includeVertexColors: boolean;
  includeMtl: boolean;
  // STL options
  stlBinary: boolean;
}

export interface SculptMeshSnapshot {
  positions: Float32Array;
  masks: Float32Array;
  colors: Float32Array;
  // Optional topology changes (subdivide / clip / import / primitive switch)
  indices?: Uint32Array;
  uvs?: Float32Array;
  name?: string;
}

export interface MaterialPresetDef {
  id: MaterialPresetId;
  label: string;
  swatch: string;
  baseColor: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  envMapIntensity: number;
}

export const MATERIAL_PRESETS: MaterialPresetDef[] = [
  {
    id: 'terracotta',
    label: 'Terracotta',
    swatch: '#b8765c',
    baseColor: '#c27e63',
    roughness: 0.78,
    metalness: 0.02,
    clearcoat: 0.0,
    clearcoatRoughness: 0.5,
    envMapIntensity: 0.65,
  },
  {
    id: 'chavant',
    label: 'Chavant',
    swatch: '#5a5f58',
    baseColor: '#626860',
    roughness: 0.62,
    metalness: 0.04,
    clearcoat: 0.08,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.75,
  },
  {
    id: 'plaster',
    label: 'Plaster',
    swatch: '#d6d4cf',
    baseColor: '#e2e0db',
    roughness: 0.88,
    metalness: 0.0,
    clearcoat: 0.0,
    clearcoatRoughness: 0.5,
    envMapIntensity: 0.55,
  },
  {
    id: 'bronze',
    label: 'Bronze',
    swatch: '#8f6c42',
    baseColor: '#b0824a',
    roughness: 0.32,
    metalness: 0.9,
    clearcoat: 0.15,
    clearcoatRoughness: 0.3,
    envMapIntensity: 1.25,
  },
  {
    id: 'titanium',
    label: 'Titanium',
    swatch: '#9ca3ad',
    baseColor: '#b8c0ca',
    roughness: 0.22,
    metalness: 0.94,
    clearcoat: 0.2,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.35,
  },
  {
    id: 'porcelain',
    label: 'Porcelain',
    swatch: '#e8eaed',
    baseColor: '#eef0f2',
    roughness: 0.18,
    metalness: 0.02,
    clearcoat: 0.95,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.0,
  },
];

export const PAINT_SWATCHES = [
  '#ffffff',
  '#d8c3a5',
  '#c86f54',
  '#9e3d34',
  '#4e6e81',
  '#3f5c4e',
  '#2d3138',
  '#d4a84f',
  '#7e638c',
  '#e8a598',
];
