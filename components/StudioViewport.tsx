'use client';

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  buildPrimitive,
  createSculptMeshData,
  generateSphericalUVs,
  subdivideMeshData,
  syncDisplayColors,
  type SculptMeshData,
} from '@/lib/sculpt/primitives';
import { optimizeMeshData } from '@/lib/sculpt/optimize';
import {
  applyBoxClip,
  applyBoxMask,
  applyGrabStroke,
  applyLineClip,
  applyMaskStroke,
  applyPaintStroke,
  applyPlaneClip,
  applySculptStroke,
  applySplineClip,
  beginGrabStroke,
  blurMask,
  clearMask,
  computeMeshStats,
  extrudeMaskedRelief,
  fillMask,
  invertMask,
  maskByCavity,
  maskByHeight,
  sharpenMask,
  type DetachedChunk,
  type GrabCache,
} from '@/lib/sculpt/engine';
import {
  createBumpTexture,
  createContactShadowTexture,
} from '@/lib/sculpt/textures';
import {
  exportBlendScript,
  exportGLB,
  exportOBJ,
  exportSTL,
  exportVertexColorTexturePNG,
  importMeshFile,
} from '@/lib/sculpt/io';
import {
  MATERIAL_PRESETS,
  type BrushSettings,
  type CameraPresetId,
  type ClipPlaneState,
  type ClipToolId,
  type ExportOptions,
  type HistoryState,
  type LightingPresetId,
  type MaskSettings,
  type MeshStats,
  type PrimitiveType,
  type SculptMeshSnapshot,
  type StudioMode,
  type TextureSettings,
} from '@/lib/sculpt/types';
import { THEME_OPTIONS, type ThemeId } from '@/lib/sculpt/preferences';

export interface StudioViewportHandle {
  undo: () => void;
  redo: () => void;
  loadPrimitive: (type: PrimitiveType) => void;
  subdivide: () => boolean;
  optimize: (targetRatio: number, preserveMask?: boolean) => { beforeTris: number; afterTris: number } | null;
  maskAction: (
    action:
      | 'invert'
      | 'clear'
      | 'fill'
      | 'blur'
      | 'sharpen'
      | 'cavity'
      | 'height'
      | 'extrude'
  ) => void;
  applyClipPlaneNow: () => number;
  fillPaintColor: (hex: string) => void;
  clearPaintColors: () => void;
  loadCustomTexture: (file: File) => Promise<string>;
  clearCustomTexture: () => void;
  importFile: (file: File) => Promise<string>;
  exportModel: (options: ExportOptions) => Promise<{ bytes: number; filename: string } | null>;
  exportTexturePNG: (filename: string) => void;
  captureScreenshotPNG: (filename: string) => void;
  setCameraPreset: (preset: CameraPresetId) => void;
  resetSculptView: () => void;
}

interface StudioViewportProps {
  mode: StudioMode;
  brush: BrushSettings;
  mask: MaskSettings;
  clipTool: ClipToolId;
  clipPlane: ClipPlaneState;
  texture: TextureSettings;
  lighting: LightingPresetId;
  showWireframe: boolean;
  showGrid: boolean;
  ortho?: boolean;
  theme: ThemeId;
  onStatsChange: (stats: MeshStats) => void;
  onHistoryChange: (history: HistoryState) => void;
  onNotify: (message: string, kind?: 'info' | 'error') => void;
  onFileDrop: (file: File) => void;
}

interface OverlayDrag {
  kind: 'boxMask' | 'clipLine' | 'clipSpline' | 'clipBox';
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  points?: { x: number; y: number }[];
}

const MAX_HISTORY = 24;

// Pre-allocated math helpers (zero GC during frequent events / animation)
const _mouse = new THREE.Vector2();
const _hitNormalWorld = new THREE.Vector3();
const _hitLocal = new THREE.Vector3();
const _normalLocal = new THREE.Vector3();
const _normalMatrix = new THREE.Matrix3();
const _quat = new THREE.Quaternion();
const _upZ = new THREE.Vector3(0, 0, 1);
const _grabPlane = new THREE.Plane();
const _grabCur = new THREE.Vector3();
const _grabDelta = new THREE.Vector3();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

function snapshotMesh(
  meshData: SculptMeshData,
  includeTopology = false
): SculptMeshSnapshot {
  const pos = meshData.geometry.getAttribute('position').array as Float32Array;
  const snap: SculptMeshSnapshot = {
    positions: new Float32Array(pos),
    masks: new Float32Array(meshData.masks),
    colors: new Float32Array(meshData.baseColors),
  };
  if (includeTopology) {
    const idx = meshData.geometry.getIndex();
    const uv = meshData.geometry.getAttribute('uv');
    snap.indices = idx ? new Uint32Array(idx.array as ArrayLike<number>) : undefined;
    snap.uvs = uv ? new Float32Array(uv.array as Float32Array) : undefined;
    snap.name = meshData.name;
  }
  return snap;
}

function getCameraGoal(preset: CameraPresetId): {
  pos: [number, number, number];
  target: [number, number, number];
} {
  switch (preset) {
    case 'front':
      return { pos: [0, 1.15, 4.15], target: [0, 1.02, 0] };
    case 'right':
      return { pos: [4.15, 1.15, 0], target: [0, 1.02, 0] };
    case 'back':
      return { pos: [0, 1.15, -4.15], target: [0, 1.02, 0] };
    case 'top':
      return { pos: [0, 4.65, 0.25], target: [0, 1.0, 0] };
    case 'perspective':
    default:
      return { pos: [2.55, 1.85, 3.25], target: [0, 1.02, 0] };
  }
}

export const StudioViewport = forwardRef<
  StudioViewportHandle,
  StudioViewportProps
>(function StudioViewport(props, ref) {
  const mountRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const [overlayDrag, setOverlayDrag] = useState<OverlayDrag | null>(null);
  const [isDragOverFile, setIsDragOverFile] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  // Mutable Three.js & sculpt state stored in ref to avoid tearing down canvas
  const stateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.Camera;
    perspCamera: THREE.PerspectiveCamera;
    orthoCamera: THREE.OrthographicCamera;
    controls: OrbitControls;
    raycaster: THREE.Raycaster;
    sculptMesh: THREE.Mesh;
    wireOverlay: THREE.LineSegments | THREE.Mesh;
    material: THREE.MeshPhysicalMaterial;
    wireMaterial: THREE.MeshBasicMaterial;
    meshData: SculptMeshData;
    keyLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    rimLight: THREE.DirectionalLight;
    floorGroup: THREE.Group;
    grid: THREE.GridHelper;
    plinthRing: THREE.Mesh;
    clipGroup: THREE.Group;
    clipPlaneMesh: THREE.Mesh;
    clipBorder: THREE.LineSegments;
    clipThreePlane: THREE.Plane;
    stencilBackMesh: THREE.Mesh;
    stencilFrontMesh: THREE.Mesh;
    clipCapMesh: THREE.Mesh;
    clipCapMat: THREE.MeshStandardMaterial;
    cursorGroup: THREE.Group;
    cursorRings: THREE.LineLoop[];
    bumpTex: THREE.CanvasTexture | null;
    customTex: THREE.Texture | null;
    contactShadow: THREE.Mesh;
    isSoftwareGl: boolean;
    maxAnisotropy: number;
    // Render-on-demand scheduling
    frameId: number;
    renderBusy: boolean;
    renderDirty: boolean;
    requestRender: () => void;
    // Damped camera transition
    camAnimating: boolean;
    lastTime: number;
    // History stacks
    undoStack: SculptMeshSnapshot[];
    redoStack: SculptMeshSnapshot[];
    // Interaction state
    activeStroke: boolean;
    strokeModified: boolean;
    pendingSnap: SculptMeshSnapshot | null;
    grabCaches: GrabCache[] | null;
    grabStartPoint: THREE.Vector3;
    overlayStart: OverlayDrag | null;
    detachedChunks: {
      mesh: THREE.Mesh;
      vel: THREE.Vector3;
      rotVel: THREE.Vector3;
      age: number;
      maxAge: number;
      mat: THREE.MeshStandardMaterial;
    }[];
  } | null>(null);

  const emitStats = () => {
    const s = stateRef.current;
    if (!s) return;
    propsRef.current.onStatsChange(computeMeshStats(s.meshData, 1));
  };

  const emitHistory = () => {
    const s = stateRef.current;
    if (!s) return;
    propsRef.current.onHistoryChange({
      canUndo: s.undoStack.length > 0,
      canRedo: s.redoStack.length > 0,
      depth: s.undoStack.length,
    });
  };

  const pushUndoSnapshot = (snap: SculptMeshSnapshot) => {
    const s = stateRef.current;
    if (!s) return;
    s.undoStack.push(snap);
    if (s.undoStack.length > MAX_HISTORY) s.undoStack.shift();
    s.redoStack.length = 0;
    emitHistory();
  };

  const applyMeshDataToScene = (
    nextData: SculptMeshData,
    preserveTransform = false
  ) => {
    const s = stateRef.current;
    if (!s) return;

    const oldGeo = s.sculptMesh.geometry;
    s.meshData = nextData;
    s.sculptMesh.geometry = nextData.geometry;
    s.wireOverlay.geometry = nextData.geometry;
    s.stencilBackMesh.geometry = nextData.geometry;
    s.stencilFrontMesh.geometry = nextData.geometry;
    if (!preserveTransform) {
      s.sculptMesh.position.set(0, 0, 0);
      s.sculptMesh.rotation.set(0, 0, 0);
      s.sculptMesh.scale.set(1, 1, 1);
    }
    syncDisplayColors(s.meshData, propsRef.current.mask.visible);

    // Update contact shadow size to match model footprint
    nextData.geometry.computeBoundingBox();
    const size = new THREE.Vector3();
    nextData.geometry.boundingBox?.getSize(size);
    const footprint = Math.max(1.2, Math.max(size.x, size.z) * 1.45);
    s.contactShadow.scale.set(footprint, footprint, 1);

    if (oldGeo && oldGeo !== nextData.geometry) {
      oldGeo.dispose();
    }
    emitStats();
    s.requestRender();
  };

  const spawnDetachedChunks = (chunks?: DetachedChunk[]) => {
    const s = stateRef.current;
    if (!s || !chunks || chunks.length === 0) return;

    const worldQuat = new THREE.Quaternion();
    s.sculptMesh.getWorldQuaternion(worldQuat);

    for (const chunk of chunks) {
      chunk.geometry.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: s.material.color.clone().lerp(new THREE.Color('#e06c4d'), 0.32),
        roughness: 0.72,
        metalness: 0.08,
        transparent: true,
        opacity: 0.96,
      });
      const mesh = new THREE.Mesh(chunk.geometry, mat);
      mesh.position.copy(s.sculptMesh.position);
      mesh.quaternion.copy(s.sculptMesh.quaternion);
      mesh.scale.copy(s.sculptMesh.scale);
      mesh.castShadow = !s.isSoftwareGl;
      s.scene.add(mesh);

      const dir = chunk.direction.clone().applyQuaternion(worldQuat).normalize();
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      const vel = dir.multiplyScalar(1.35);
      vel.y += 0.45;

      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 2.1,
        (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 2.1
      );

      s.detachedChunks.push({
        mesh,
        vel,
        rotVel,
        age: 0,
        maxAge: 0.75,
        mat,
      });
    }
    s.requestRender();
  };

  const restoreSnapshot = (snap: SculptMeshSnapshot) => {
    const s = stateRef.current;
    if (!s) return;

    if (snap.indices && snap.uvs) {
      // Full topology restore (subdivide, import, primitive switch)
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(snap.positions), 3)
      );
      geo.setAttribute(
        'uv',
        new THREE.BufferAttribute(new Float32Array(snap.uvs), 2)
      );
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(snap.indices), 1));
      const data = createSculptMeshData(
        geo,
        snap.name || s.meshData.name,
        false,
        new Float32Array(snap.colors),
        new Float32Array(snap.masks)
      );
      applyMeshDataToScene(data, true);
    } else if (snap.positions.length === s.meshData.vertexCount * 3) {
      const posAttr = s.meshData.geometry.getAttribute(
        'position'
      ) as THREE.BufferAttribute;
      (posAttr.array as Float32Array).set(snap.positions);
      posAttr.needsUpdate = true;
      s.meshData.masks.set(snap.masks);
      s.meshData.baseColors.set(snap.colors);
      syncDisplayColors(s.meshData, propsRef.current.mask.visible);
      s.meshData.geometry.computeVertexNormals();
      s.meshData.geometry.computeBoundingBox();
      s.meshData.geometry.computeBoundingSphere();
      emitStats();
      s.requestRender();
    }
  };

  const updateClipVisuals = () => {
    const s = stateRef.current;
    if (!s) return;
    const { clipPlane, mode } = propsRef.current;
    const active = clipPlane.enabled || mode === 'clip';
    s.clipGroup.visible = clipPlane.enabled;

    if (clipPlane.axis === 'x') {
      s.clipPlaneMesh.rotation.set(0, Math.PI / 2, 0);
      s.clipBorder.rotation.set(0, Math.PI / 2, 0);
      s.clipGroup.position.set(clipPlane.offset, 1.05, 0);
      s.clipThreePlane.set(
        new THREE.Vector3(clipPlane.invert ? -1 : 1, 0, 0),
        clipPlane.invert ? clipPlane.offset : -clipPlane.offset
      );
    } else if (clipPlane.axis === 'y') {
      s.clipPlaneMesh.rotation.set(-Math.PI / 2, 0, 0);
      s.clipBorder.rotation.set(-Math.PI / 2, 0, 0);
      s.clipGroup.position.set(0, clipPlane.offset, 0);
      s.clipThreePlane.set(
        new THREE.Vector3(0, clipPlane.invert ? -1 : 1, 0),
        clipPlane.invert ? clipPlane.offset : -clipPlane.offset
      );
    } else {
      s.clipPlaneMesh.rotation.set(0, 0, 0);
      s.clipBorder.rotation.set(0, 0, 0);
      s.clipGroup.position.set(0, 1.05, clipPlane.offset);
      s.clipThreePlane.set(
        new THREE.Vector3(0, 0, clipPlane.invert ? -1 : 1),
        clipPlane.invert ? clipPlane.offset : -clipPlane.offset
      );
    }

    const showCap = Boolean(active && clipPlane.enabled && clipPlane.previewCutaway);
    if (showCap) {
      s.material.clippingPlanes = [s.clipThreePlane];
      s.wireMaterial.clippingPlanes = [s.clipThreePlane];
      s.material.side = THREE.FrontSide;
      const capNormal = s.clipThreePlane.normal.clone().negate();
      s.clipCapMesh.position
        .copy(s.clipGroup.position)
        .addScaledVector(s.clipThreePlane.normal, 0.0005);
      s.clipCapMesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        capNormal
      );
      s.clipCapMat.color
        .copy(s.customTex ? new THREE.Color('#cfc6bd') : s.material.color)
        .lerp(new THREE.Color('#d8cec4'), 0.14);
      s.clipCapMat.needsUpdate = true;
    } else {
      s.material.clippingPlanes = [];
      s.wireMaterial.clippingPlanes = [];
      s.material.side = THREE.FrontSide;
    }
    s.stencilBackMesh.visible = showCap;
    s.stencilFrontMesh.visible = showCap;
    s.clipCapMesh.visible = showCap;
    s.material.needsUpdate = true;
    s.requestRender();
  };

  // Expose imperative actions to parent studio
  useImperativeHandle(ref, () => ({
    undo() {
      const s = stateRef.current;
      if (!s || s.undoStack.length === 0) return;
      const curSnap = snapshotMesh(s.meshData, true);
      const prev = s.undoStack.pop()!;
      s.redoStack.push(curSnap);
      restoreSnapshot(prev);
      emitHistory();
    },
    redo() {
      const s = stateRef.current;
      if (!s || s.redoStack.length === 0) return;
      const curSnap = snapshotMesh(s.meshData, true);
      const next = s.redoStack.pop()!;
      s.undoStack.push(curSnap);
      restoreSnapshot(next);
      emitHistory();
    },
    loadPrimitive(type: PrimitiveType) {
      const s = stateRef.current;
      if (!s) return;
      pushUndoSnapshot(snapshotMesh(s.meshData, true));
      const data = buildPrimitive(type);
      applyMeshDataToScene(data);
      propsRef.current.onNotify(`Loaded ${data.name}`);
    },
    subdivide() {
      const s = stateRef.current;
      if (!s) return false;
      const next = subdivideMeshData(s.meshData, 180000);
      if (!next) {
        propsRef.current.onNotify(
          'Maximum subdivision density reached (180k tris).',
          'error'
        );
        return false;
      }
      pushUndoSnapshot(snapshotMesh(s.meshData, true));
      applyMeshDataToScene(next, true);
      propsRef.current.onNotify(
        `Subdivided to ${next.triangleCount.toLocaleString()} triangles`
      );
      return true;
    },
    optimize(targetRatio, preserveMask = true) {
      const s = stateRef.current;
      if (!s) return null;
      const res = optimizeMeshData(s.meshData, {
        targetRatio,
        preserveMask,
        preserveBorders: true,
        showMask: propsRef.current.mask.visible,
      });
      if (!res) {
        propsRef.current.onNotify(
          'Mesh is already minimal or cannot reduce further.',
          'error'
        );
        return null;
      }
      pushUndoSnapshot(snapshotMesh(s.meshData, true));
      applyMeshDataToScene(res.meshData, true);
      const pct = Math.round((1 - res.afterTris / res.beforeTris) * 100);
      propsRef.current.onNotify(
        `Optimized ${res.beforeTris.toLocaleString()} → ${res.afterTris.toLocaleString()} tris (−${pct}%)`
      );
      return { beforeTris: res.beforeTris, afterTris: res.afterTris };
    },
    maskAction(action) {
      const s = stateRef.current;
      if (!s) return;
      pushUndoSnapshot(snapshotMesh(s.meshData, false));
      const showMask = propsRef.current.mask.visible;
      switch (action) {
        case 'invert':
          invertMask(s.meshData, showMask);
          break;
        case 'clear':
          clearMask(s.meshData, showMask);
          break;
        case 'fill':
          fillMask(s.meshData, showMask);
          break;
        case 'blur':
          blurMask(s.meshData, showMask);
          break;
        case 'sharpen':
          sharpenMask(s.meshData, showMask);
          break;
        case 'cavity':
          maskByCavity(s.meshData, showMask);
          propsRef.current.onNotify('Masked concave creases');
          break;
        case 'height':
          maskByHeight(s.meshData, showMask);
          propsRef.current.onNotify('Masked lower base region');
          break;
        case 'extrude': {
          const moved = extrudeMaskedRelief(s.meshData, 0.085, true);
          if (!moved) {
            propsRef.current.onNotify('Paint a mask first to extract relief.');
          } else {
            propsRef.current.onNotify('Extracted masked relief');
          }
          break;
        }
      }
      emitStats();
      s.requestRender();
    },
    applyClipPlaneNow() {
      const s = stateRef.current;
      if (!s) return 0;
      const snap = snapshotMesh(s.meshData, true);
      const { axis, offset, invert } = propsRef.current.clipPlane;
      const res = applyPlaneClip(
        s.meshData,
        axis,
        offset,
        invert,
        propsRef.current.brush.symmetry
      );
      if (res) {
        pushUndoSnapshot(snap);
        s.material.clippingPlanes = [];
        s.wireMaterial.clippingPlanes = [];
        s.material.side = THREE.FrontSide;
        s.material.needsUpdate = true;
        applyMeshDataToScene(res.meshData, true);
        spawnDetachedChunks(res.detached);
        propsRef.current.onNotify(
          `Sliced off ${res.removedTriangles.toLocaleString()} tris along ${axis.toUpperCase()} plane`
        );
        return res.removedTriangles;
      }
      propsRef.current.onNotify('No unmasked geometry intersects the clip side.');
      return 0;
    },
    fillPaintColor(hex: string) {
      const s = stateRef.current;
      if (!s) return;
      pushUndoSnapshot(snapshotMesh(s.meshData, false));
      const c = new THREE.Color(hex);
      const base = s.meshData.baseColors;
      const masks = s.meshData.masks;
      for (let i = 0; i < s.meshData.vertexCount; i++) {
        const u = 1 - masks[i];
        const i3 = i * 3;
        base[i3] = THREE.MathUtils.lerp(base[i3], c.r, u);
        base[i3 + 1] = THREE.MathUtils.lerp(base[i3 + 1], c.g, u);
        base[i3 + 2] = THREE.MathUtils.lerp(base[i3 + 2], c.b, u);
      }
      syncDisplayColors(s.meshData, propsRef.current.mask.visible);
      s.requestRender();
      propsRef.current.onNotify('Filled unmasked surface');
    },
    clearPaintColors() {
      const s = stateRef.current;
      if (!s) return;
      pushUndoSnapshot(snapshotMesh(s.meshData, false));
      s.meshData.baseColors.fill(1);
      syncDisplayColors(s.meshData, propsRef.current.mask.visible);
      s.requestRender();
      propsRef.current.onNotify('Reset painted colors');
    },
    async loadCustomTexture(file: File) {
      const s = stateRef.current;
      if (!s) throw new Error('Viewport unavailable');
      const url = URL.createObjectURL(file);
      const loader = new THREE.TextureLoader();
      const tex = await new Promise<THREE.Texture>((resolve, reject) => {
        loader.load(url, resolve, undefined, reject);
      });
      URL.revokeObjectURL(url);

      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      const rep = propsRef.current.texture.textureScale;
      tex.repeat.set(rep, rep);
      tex.anisotropy = s.maxAnisotropy;

      if (!s.meshData.geometry.getAttribute('uv')) {
        generateSphericalUVs(s.meshData.geometry);
      }
      if (s.customTex) s.customTex.dispose();
      s.customTex = tex;
      s.material.map = tex;
      s.material.color.set('#ffffff');
      s.material.needsUpdate = true;
      s.requestRender();
      return file.name;
    },
    clearCustomTexture() {
      const s = stateRef.current;
      if (!s) return;
      if (s.customTex) {
        s.customTex.dispose();
        s.customTex = null;
      }
      s.material.map = null;
      const preset =
        MATERIAL_PRESETS.find(
          (p) => p.id === propsRef.current.texture.materialPreset
        ) || MATERIAL_PRESETS[0];
      s.material.color.set(preset.baseColor);
      s.material.needsUpdate = true;
      s.requestRender();
    },
    async importFile(file: File) {
      const s = stateRef.current;
      if (!s) throw new Error('Viewport unavailable');
      const data = await importMeshFile(file);
      pushUndoSnapshot(snapshotMesh(s.meshData, true));
      applyMeshDataToScene(data);
      const goal = getCameraGoal('perspective');
      _camGoalPos.set(...goal.pos);
      _camGoalTarget.set(...goal.target);
      s.camAnimating = true;
      s.requestRender();
      return `${data.name} (${data.triangleCount.toLocaleString()} tris)`;
    },
    async exportModel(options: ExportOptions) {
      const s = stateRef.current;
      if (!s) return null;
      const preset =
        MATERIAL_PRESETS.find(
          (p) => p.id === propsRef.current.texture.materialPreset
        ) || MATERIAL_PRESETS[0];
      if (options.format === 'obj') {
        return exportOBJ(s.meshData, options, preset);
      }
      if (options.format === 'glb') {
        return exportGLB(s.meshData, options, preset);
      }
      if (options.format === 'blendPy') {
        return exportBlendScript(s.meshData, options, preset);
      }
      return exportSTL(s.meshData, options);
    },
    exportTexturePNG(filename: string) {
      const s = stateRef.current;
      if (!s) return;
      const preset =
        MATERIAL_PRESETS.find(
          (p) => p.id === propsRef.current.texture.materialPreset
        ) || MATERIAL_PRESETS[0];
      exportVertexColorTexturePNG(s.meshData, preset, filename);
    },
    captureScreenshotPNG(filename: string) {
      const s = stateRef.current;
      if (!s) return;
      const prevCursor = s.cursorGroup.visible;
      const prevClip = s.clipGroup.visible;
      s.cursorGroup.visible = false;
      s.clipGroup.visible = false;
      // Render synchronously right before capturing canvas buffer
      s.renderer.render(s.scene, s.camera);
      s.renderer.domElement.toBlob((blob) => {
        s.cursorGroup.visible = prevCursor;
        s.clipGroup.visible = prevClip;
        s.requestRender();
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename.replace(/\.(png|obj|stl)$/i, '') || 'forma-sculpt'}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, 'image/png');
    },
    setCameraPreset(preset: CameraPresetId) {
      const s = stateRef.current;
      if (!s) return;
      const goal = getCameraGoal(preset);
      _camGoalPos.set(...goal.pos);
      _camGoalTarget.set(...goal.target);
      s.camAnimating = true;
      s.requestRender();
    },
    resetSculptView() {
      const s = stateRef.current;
      if (!s) return;
      const goal = getCameraGoal('perspective');
      _camGoalPos.set(...goal.pos);
      _camGoalTarget.set(...goal.target);
      s.camAnimating = true;
      s.requestRender();
    },
  }));

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: true,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.localClippingEnabled = true;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x16181d, 1);

    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#191c22');
    scene.fog = new THREE.Fog('#191c22', 9, 22);

    // Studio PMREM reflection environment for realistic metallic/ceramic finishes
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const aspect = width / Math.max(1, height);
    const perspCamera = new THREE.PerspectiveCamera(38, aspect, 0.05, 80);
    perspCamera.position.set(2.55, 1.85, 3.25);

    const initTarget = new THREE.Vector3(0, 1.02, 0);
    const initDist = perspCamera.position.distanceTo(initTarget);
    const initHalfH = initDist * Math.tan(THREE.MathUtils.degToRad(perspCamera.fov * 0.5));
    const orthoCamera = new THREE.OrthographicCamera(
      -initHalfH * aspect,
      initHalfH * aspect,
      initHalfH,
      -initHalfH,
      0.05,
      80
    );
    orthoCamera.position.copy(perspCamera.position);
    orthoCamera.lookAt(initTarget);

    const initialCamera: THREE.Camera = propsRef.current.ortho ? orthoCamera : perspCamera;

    const controls = new OrbitControls(initialCamera, renderer.domElement);
    controls.target.copy(initTarget);
    controls.minZoom = 0.35;
    controls.maxZoom = 4.5;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.25;
    controls.maxDistance = 10;
    controls.maxPolarAngle = Math.PI * 0.56;
    // Left button is reserved for sculpting on mesh; right/middle always orbit/pan
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    controls.update();

    // 3-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight('#c8daf5', '#4a4139', 0.96);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#ffeedb', 2.1);
    keyLight.position.set(4.5, 6.2, 4.8);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 18;
    const d = 2.6;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.025;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#9bc0f0', 0.95);
    rimLight.position.set(-4.2, 3.4, -4.5);
    scene.add(rimLight);

    // Subtle grounded studio floor, circular turntable ring & contact shadow
    const floorGroup = new THREE.Group();
    const grid = new THREE.GridHelper(12, 24, 0x3b4250, 0x242933);
    grid.position.y = 0;
    const gridMat = grid.material as THREE.Material | THREE.Material[];
    const mats = Array.isArray(gridMat) ? gridMat : [gridMat];
    mats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.55;
      m.depthWrite = false;
    });
    floorGroup.add(grid);

    const plinthRingGeo = new THREE.RingGeometry(1.18, 1.21, 96);
    plinthRingGeo.rotateX(-Math.PI / 2);
    const plinthRing = new THREE.Mesh(
      plinthRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      })
    );
    plinthRing.position.y = 0.008;
    floorGroup.add(plinthRing);
    scene.add(floorGroup);

    // Soft radial contact shadow plane directly beneath sculpt
    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.014;
    shadowPlane.scale.set(2.1, 2.1, 1);
    scene.add(shadowPlane);

    // Subtle matte studio shadow catcher floor
    const floorCatcher = new THREE.Mesh(
      new THREE.CircleGeometry(9, 48),
      new THREE.ShadowMaterial({ opacity: 0.25 })
    );
    floorCatcher.rotation.x = -Math.PI / 2;
    floorCatcher.position.y = 0.004;
    floorCatcher.receiveShadow = true;
    scene.add(floorCatcher);

    // Initial hero sculpt mesh (Classical Bust)
    const initialData = buildPrimitive('bust');
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const initialPreset = MATERIAL_PRESETS[0];
    const bumpTex = createBumpTexture('clay', maxAnisotropy);

    const material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(initialPreset.baseColor),
      vertexColors: true,
      roughness: initialPreset.roughness,
      metalness: initialPreset.metalness,
      clearcoat: initialPreset.clearcoat,
      clearcoatRoughness: initialPreset.clearcoatRoughness,
      envMapIntensity: initialPreset.envMapIntensity,
      bumpMap: bumpTex,
      bumpScale: 0.012,
    });

    const sculptMesh = new THREE.Mesh(initialData.geometry, material);
    sculptMesh.castShadow = !isSoftwareGl;
    sculptMesh.receiveShadow = !isSoftwareGl;
    scene.add(sculptMesh);

    // Wireframe overlay
    const wireMaterial = new THREE.MeshBasicMaterial({
      color: 0xe6eaf0,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const wireOverlay = new THREE.Mesh(initialData.geometry, wireMaterial);
    wireOverlay.visible = propsRef.current.showWireframe;
    scene.add(wireOverlay);

    const clipThreePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // 2-pass GPU stencil buffer solid cross-section cap so cutaway preview reads as solid dough
    const stencilBackMat = new THREE.MeshBasicMaterial({
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      side: THREE.BackSide,
      clippingPlanes: [clipThreePlane],
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.IncrementWrapStencilOp,
      stencilZFail: THREE.IncrementWrapStencilOp,
      stencilZPass: THREE.IncrementWrapStencilOp,
    });
    const stencilBackMesh = new THREE.Mesh(initialData.geometry, stencilBackMat);
    stencilBackMesh.renderOrder = 1;
    stencilBackMesh.visible = false;
    stencilBackMesh.frustumCulled = false;

    const stencilFrontMat = new THREE.MeshBasicMaterial({
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      side: THREE.FrontSide,
      clippingPlanes: [clipThreePlane],
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.DecrementWrapStencilOp,
      stencilZFail: THREE.DecrementWrapStencilOp,
      stencilZPass: THREE.DecrementWrapStencilOp,
    });
    const stencilFrontMesh = new THREE.Mesh(initialData.geometry, stencilFrontMat);
    stencilFrontMesh.renderOrder = 1;
    stencilFrontMesh.visible = false;
    stencilFrontMesh.frustumCulled = false;
    sculptMesh.add(stencilBackMesh, stencilFrontMesh);

    const clipCapMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialPreset.baseColor).lerp(new THREE.Color('#d8cec4'), 0.14),
      roughness: 0.88,
      metalness: 0.02,
      side: THREE.FrontSide,
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp,
      stencilZFail: THREE.ReplaceStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
    });
    const clipCapMesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), clipCapMat);
    clipCapMesh.renderOrder = 2;
    clipCapMesh.visible = false;
    clipCapMesh.receiveShadow = !isSoftwareGl;
    clipCapMesh.onAfterRender = (r) => {
      r.clearStencil();
    };
    scene.add(clipCapMesh);

    // Clip plane 3D visualizer
    const clipGroup = new THREE.Group();
    clipGroup.visible = false;
    const clipGeo = new THREE.PlaneGeometry(2.8, 2.8);
    const clipPlaneMesh = new THREE.Mesh(
      clipGeo,
      new THREE.MeshBasicMaterial({
        color: 0xe06c4d,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    clipPlaneMesh.renderOrder = 3;
    const clipBorder = new THREE.LineSegments(
      new THREE.EdgesGeometry(clipGeo),
      new THREE.LineBasicMaterial({ color: 0xe06c4d, transparent: true, opacity: 0.85 })
    );
    clipBorder.renderOrder = 3;
    clipGroup.add(clipPlaneMesh, clipBorder);
    scene.add(clipGroup);

    // 3D brush cursor rings (primary + up to 7 symmetry mirrors)
    const cursorGroup = new THREE.Group();
    cursorGroup.visible = false;
    const ringPts: THREE.Vector3[] = [];
    const segs = 48;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const cursorRings: THREE.LineLoop[] = [];
    for (let i = 0; i < 8; i++) {
      const loop = new THREE.LineLoop(
        ringGeo,
        new THREE.LineBasicMaterial({
          color: i === 0 ? 0xf5f7fa : 0xe06c4d,
          transparent: true,
          opacity: i === 0 ? 0.9 : 0.45,
          depthTest: false,
          depthWrite: false,
        })
      );
      loop.renderOrder = 20;
      loop.visible = false;
      cursorGroup.add(loop);
      cursorRings.push(loop);
    }
    scene.add(cursorGroup);

    if (!isSoftwareGl) {
      renderer.compile(scene, initialCamera);
    }

    // Coalesced on-demand renderer with software-WebGL afterDraw fence pacing
    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        state.frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          state.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          state.frameId = window.setTimeout(cb, 80);
        }
      };
      state.frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (state.renderBusy) {
        state.renderDirty = true;
        return;
      }
      state.renderBusy = true;
      state.frameId = requestAnimationFrame(() => {
        state.renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - state.lastTime) / 1000));
        state.lastTime = now;

        const activeCam = state.camera;
        let needsFollowup = false;
        if (state.camAnimating) {
          const lambda = 9;
          activeCam.position.x = THREE.MathUtils.damp(
            activeCam.position.x,
            _camGoalPos.x,
            lambda,
            dt
          );
          activeCam.position.y = THREE.MathUtils.damp(
            activeCam.position.y,
            _camGoalPos.y,
            lambda,
            dt
          );
          activeCam.position.z = THREE.MathUtils.damp(
            activeCam.position.z,
            _camGoalPos.z,
            lambda,
            dt
          );
          controls.target.x = THREE.MathUtils.damp(
            controls.target.x,
            _camGoalTarget.x,
            lambda,
            dt
          );
          controls.target.y = THREE.MathUtils.damp(
            controls.target.y,
            _camGoalTarget.y,
            lambda,
            dt
          );
          controls.target.z = THREE.MathUtils.damp(
            controls.target.z,
            _camGoalTarget.z,
            lambda,
            dt
          );
          if (
            activeCam.position.distanceTo(_camGoalPos) < 0.01 &&
            controls.target.distanceTo(_camGoalTarget) < 0.01
          ) {
            activeCam.position.copy(_camGoalPos);
            controls.target.copy(_camGoalTarget);
            state.camAnimating = false;
          } else {
            needsFollowup = true;
          }
        }

        if (state.detachedChunks.length > 0) {
          for (let i = state.detachedChunks.length - 1; i >= 0; i--) {
            const dc = state.detachedChunks[i];
            dc.age += dt;
            dc.vel.y -= 3.2 * dt;
            dc.mesh.position.addScaledVector(dc.vel, dt);
            dc.mesh.rotation.x += dc.rotVel.x * dt;
            dc.mesh.rotation.y += dc.rotVel.y * dt;
            dc.mesh.rotation.z += dc.rotVel.z * dt;
            const t = dc.age / dc.maxAge;
            dc.mat.opacity = Math.max(0, 1 - t * t);
            if (dc.age >= dc.maxAge) {
              scene.remove(dc.mesh);
              dc.mesh.geometry.dispose();
              dc.mat.dispose();
              state.detachedChunks.splice(i, 1);
            }
          }
          if (state.detachedChunks.length > 0) {
            needsFollowup = true;
          }
        }

        const changed = controls.update();
        if (changed && !isSoftwareGl && controls.enableDamping) {
          needsFollowup = true;
        }

        renderer.render(scene, activeCam);

        const done = () => {
          state.renderBusy = false;
          if (state.renderDirty || needsFollowup) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const state = {
      renderer,
      scene,
      camera: initialCamera,
      perspCamera,
      orthoCamera,
      controls,
      raycaster: new THREE.Raycaster(),
      sculptMesh,
      wireOverlay,
      material,
      wireMaterial,
      meshData: initialData,
      keyLight,
      hemiLight,
      rimLight,
      floorGroup,
      grid,
      plinthRing,
      clipGroup,
      clipPlaneMesh,
      clipBorder,
      clipThreePlane,
      stencilBackMesh,
      stencilFrontMesh,
      clipCapMesh,
      clipCapMat,
      cursorGroup,
      cursorRings,
      bumpTex,
      customTex: null as THREE.Texture | null,
      contactShadow: shadowPlane,
      isSoftwareGl,
      maxAnisotropy,
      frameId: 0,
      renderBusy: false,
      renderDirty: false,
      requestRender,
      camAnimating: false,
      lastTime: performance.now(),
      undoStack: [] as SculptMeshSnapshot[],
      redoStack: [] as SculptMeshSnapshot[],
      activeStroke: false,
      strokeModified: false,
      pendingSnap: null as SculptMeshSnapshot | null,
      grabCaches: null as GrabCache[] | null,
      grabStartPoint: new THREE.Vector3(),
      overlayStart: null as OverlayDrag | null,
      detachedChunks: [] as {
        mesh: THREE.Mesh;
        vel: THREE.Vector3;
        rotVel: THREE.Vector3;
        age: number;
        maxAge: number;
        mat: THREE.MeshStandardMaterial;
      }[],
    };

    stateRef.current = state;

    // Shift-hold orbit snap (snaps smoothly to nearest 45° azimuth / Top-3/4-Horizon view)
    const _snapSph = new THREE.Spherical();
    const _snapOffset = new THREE.Vector3();
    const PHI_SNAPS = [0.04, Math.PI * 0.25, Math.PI * 0.5];
    const AZ_STEP = Math.PI * 0.25;
    let isOrbiting = false;
    let shiftHeld = false;
    let snapActive = false;
    let snapRadius = 4;
    let snapRawTheta = 0;
    let snapRawPhi = Math.PI * 0.35;
    let lastPtrX = 0;
    let lastPtrY = 0;

    const applySnappedOrbit = () => {
      const snappedTheta = Math.round(snapRawTheta / AZ_STEP) * AZ_STEP;
      let snappedPhi = PHI_SNAPS[0];
      let bestDiff = Infinity;
      for (const p of PHI_SNAPS) {
        const diff = Math.abs(snapRawPhi - p);
        if (diff < bestDiff) {
          bestDiff = diff;
          snappedPhi = p;
        }
      }
      _snapSph.set(snapRadius, snappedPhi, snappedTheta);
      state.camera.position.setFromSpherical(_snapSph).add(controls.target);
      state.camera.lookAt(controls.target);
      requestRender();
    };

    const enterShiftSnap = () => {
      if (snapActive || state.activeStroke || state.overlayStart) return;
      _snapOffset.subVectors(state.camera.position, controls.target);
      _snapSph.setFromVector3(_snapOffset);
      snapRadius = Math.max(0.5, _snapSph.radius);
      snapRawTheta = _snapSph.theta;
      snapRawPhi = _snapSph.phi;
      snapActive = true;
      controls.enabled = false;
      applySnappedOrbit();
    };

    const exitShiftSnap = () => {
      if (!snapActive) return;
      snapActive = false;
      controls.enabled = true;
      controls.update();
      requestRender();
    };

    const onKeyDownShift = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        shiftHeld = true;
        if (isOrbiting) enterShiftSnap();
      }
    };
    const onKeyUpShift = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        shiftHeld = false;
        exitShiftSnap();
      }
    };
    const onWindowBlur = () => {
      shiftHeld = false;
      isOrbiting = false;
      exitShiftSnap();
    };

    const onControlStart = () => {
      state.camAnimating = false;
      isOrbiting = true;
      if (shiftHeld && !state.activeStroke && !state.overlayStart) {
        enterShiftSnap();
      }
    };
    const onControlEnd = () => {
      isOrbiting = false;
      exitShiftSnap();
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    // Update contact shadow size for initial bust
    initialData.geometry.computeBoundingBox();
    const initSize = new THREE.Vector3();
    initialData.geometry.boundingBox?.getSize(initSize);
    const footprint = Math.max(1.2, Math.max(initSize.x, initSize.z) * 1.45);
    shadowPlane.scale.set(footprint, footprint, 1);

    emitStats();
    emitHistory();
    requestRender();

    // Pointer helpers
    const updateNdc = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      return rect;
    };

    const hitSculpt = () => {
      state.raycaster.setFromCamera(_mouse, state.camera);
      const hits = state.raycaster.intersectObject(state.sculptMesh, false);
      if (hits.length === 0) return null;
      return hits[0];
    };

    const positionCursorRings = (hit: THREE.Intersection | null) => {
      const p = propsRef.current;
      const isBrushMode =
        p.mode === 'sculpt' ||
        (p.mode === 'mask' && p.mask.tool !== 'boxMask') ||
        p.mode === 'texture';

      if (!hit || !isBrushMode) {
        state.cursorGroup.visible = false;
        requestRender();
        return;
      }

      _hitLocal.copy(hit.point);
      state.sculptMesh.worldToLocal(_hitLocal);
      if (hit.face) {
        _normalLocal.copy(hit.face.normal).normalize();
      } else {
        _normalLocal.set(0, 1, 0);
      }

      const sym = p.brush.symmetry;
      const xs = sym.x ? [1, -1] : [1];
      const ys = sym.y ? [1, -1] : [1];
      const zs = sym.z ? [1, -1] : [1];

      let ringIdx = 0;
      const radius = p.brush.radius;
      const accentHex =
        p.mode === 'mask'
          ? 0x7c8cf8
          : p.mode === 'texture'
            ? new THREE.Color(p.texture.paintColor).getHex()
            : p.brush.invert
              ? 0x60a5fa
              : 0xe06c4d;

      for (const sx of xs) {
        for (const sy of ys) {
          for (const sz of zs) {
            if (ringIdx >= state.cursorRings.length) break;
            const ring = state.cursorRings[ringIdx];
            ring.visible = true;
            ring.position
              .set(_hitLocal.x * sx, _hitLocal.y * sy, _hitLocal.z * sz)
              .applyMatrix4(state.sculptMesh.matrixWorld);
            _hitNormalWorld
              .set(_normalLocal.x * sx, _normalLocal.y * sy, _normalLocal.z * sz)
              .normalize();
            _normalMatrix.getNormalMatrix(state.sculptMesh.matrixWorld);
            _hitNormalWorld.applyMatrix3(_normalMatrix).normalize();
            _quat.setFromUnitVectors(_upZ, _hitNormalWorld);
            ring.quaternion.copy(_quat);
            ring.position.addScaledVector(_hitNormalWorld, 0.008);
            ring.scale.setScalar(radius);
            const mat = ring.material as THREE.LineBasicMaterial;
            mat.color.setHex(ringIdx === 0 ? 0xffffff : accentHex);
            ringIdx++;
          }
        }
      }
      for (let i = ringIdx; i < state.cursorRings.length; i++) {
        state.cursorRings[i].visible = false;
      }
      state.cursorGroup.visible = true;
      requestRender();
    };

    const applyStrokeAtHit = (
      hit: THREE.Intersection,
      shiftKey: boolean,
      altKey: boolean
    ) => {
      const p = propsRef.current;
      _hitLocal.copy(hit.point);
      state.sculptMesh.worldToLocal(_hitLocal);
      if (hit.face) {
        _normalLocal.copy(hit.face.normal).normalize();
      } else {
        _normalLocal.set(0, 1, 0);
      }

      if (p.mode === 'sculpt') {
        const activeBrush = shiftKey ? 'smooth' : p.brush.sculptBrush;
        const inv = altKey ? !p.brush.invert : p.brush.invert;
        const did = applySculptStroke(
          state.meshData,
          activeBrush,
          _hitLocal,
          _normalLocal,
          p.brush.radius,
          p.brush.strength,
          inv,
          p.brush.falloff,
          p.brush.symmetry
        );
        if (did) state.strokeModified = true;
      } else if (p.mode === 'mask' && p.mask.tool !== 'boxMask') {
        const erase = p.mask.tool === 'unmaskBrush' ? !altKey : altKey;
        const did = applyMaskStroke(
          state.meshData,
          _hitLocal,
          p.brush.radius,
          p.mask.strength,
          erase,
          p.brush.falloff,
          p.brush.symmetry,
          p.mask.visible
        );
        if (did) state.strokeModified = true;
      } else if (p.mode === 'texture') {
        const erase = p.texture.paintMode === 'erase' ? !altKey : altKey;
        const did = applyPaintStroke(
          state.meshData,
          _hitLocal,
          p.brush.radius,
          p.texture.paintStrength,
          p.texture.paintColor,
          erase,
          p.brush.falloff,
          p.brush.symmetry,
          p.mask.visible
        );
        if (did) state.strokeModified = true;
      }

      if (state.strokeModified) requestRender();
    };

    const onPointerDown = (e: PointerEvent) => {
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
      shiftHeld = e.shiftKey;
      if (e.button !== 0) {
        isOrbiting = true;
        if (e.shiftKey) enterShiftSnap();
        return; // Right/Middle always orbit/pan
      }
      const rect = updateNdc(e);
      const p = propsRef.current;

      // Overlay drag modes (Box Mask, Clip Line, Clip Box)
      if (p.mode === 'mask' && p.mask.tool === 'boxMask') {
        controls.enabled = false;
        const drag: OverlayDrag = {
          kind: 'boxMask',
          startX: e.clientX - rect.left,
          startY: e.clientY - rect.top,
          curX: e.clientX - rect.left,
          curY: e.clientY - rect.top,
        };
        state.overlayStart = drag;
        setOverlayDrag(drag);
        return;
      }

      if (
        p.mode === 'clip' &&
        (p.clipTool === 'clipLine' ||
          p.clipTool === 'clipSpline' ||
          p.clipTool === 'clipBox')
      ) {
        controls.enabled = false;
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const drag: OverlayDrag = {
          kind: p.clipTool,
          startX: sx,
          startY: sy,
          curX: sx,
          curY: sy,
          points: p.clipTool === 'clipSpline' ? [{ x: sx, y: sy }] : undefined,
        };
        state.overlayStart = drag;
        setOverlayDrag(drag);
        return;
      }

      // Brush interaction on mesh
      const canBrush =
        p.mode === 'sculpt' ||
        (p.mode === 'mask' && p.mask.tool !== 'boxMask') ||
        p.mode === 'texture';

      if (!canBrush) return;
      const hit = hitSculpt();
      if (!hit) return; // Clicking empty studio orbits smoothly!

      controls.enabled = false;
      state.activeStroke = true;
      state.strokeModified = false;
      state.pendingSnap = snapshotMesh(state.meshData, false);
      state.sculptMesh.updateWorldMatrix(true, false);

      if (p.mode === 'sculpt' && p.brush.sculptBrush === 'grab' && !e.shiftKey) {
        _hitLocal.copy(hit.point);
        state.sculptMesh.worldToLocal(_hitLocal);
        state.grabCaches = beginGrabStroke(
          state.meshData,
          _hitLocal,
          p.brush.radius,
          p.brush.falloff,
          p.brush.symmetry
        );
        state.grabStartPoint.copy(hit.point);
        const camDir = new THREE.Vector3();
        state.camera.getWorldDirection(camDir);
        _grabPlane.setFromNormalAndCoplanarPoint(camDir.negate(), hit.point);
      } else {
        applyStrokeAtHit(hit, e.shiftKey, e.altKey);
      }

      positionCursorRings(hit);
    };

    const onPointerMove = (e: PointerEvent) => {
      const dxPtr = e.clientX - lastPtrX;
      const dyPtr = e.clientY - lastPtrY;
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
      shiftHeld = e.shiftKey;

      if (snapActive) {
        snapRawTheta -= dxPtr * 0.008;
        snapRawPhi = THREE.MathUtils.clamp(
          snapRawPhi - dyPtr * 0.008,
          0.04,
          controls.maxPolarAngle
        );
        applySnappedOrbit();
        return;
      }

      if (isOrbiting && e.shiftKey && !state.activeStroke && !state.overlayStart) {
        enterShiftSnap();
        return;
      }

      const rect = updateNdc(e);

      if (state.overlayStart) {
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        let nextPoints = state.overlayStart.points;
        if (state.overlayStart.kind === 'clipSpline' && nextPoints) {
          const last = nextPoints[nextPoints.length - 1];
          if (Math.hypot(cx - last.x, cy - last.y) >= 4) {
            nextPoints = [...nextPoints, { x: cx, y: cy }];
          }
        }
        const updated: OverlayDrag = {
          ...state.overlayStart,
          curX: cx,
          curY: cy,
          points: nextPoints,
        };
        state.overlayStart = updated;
        setOverlayDrag(updated);
        return;
      }

      if (state.activeStroke) {
        if (state.grabCaches) {
          state.raycaster.setFromCamera(_mouse, state.camera);
          if (state.raycaster.ray.intersectPlane(_grabPlane, _grabCur)) {
            _grabDelta.subVectors(_grabCur, state.grabStartPoint);
            state.grabStartPoint.copy(_grabCur);
            const moved = applyGrabStroke(
              state.meshData,
              state.grabCaches,
              _grabDelta,
              propsRef.current.brush.strength
            );
            if (moved) {
              state.strokeModified = true;
              requestRender();
            }
          }
          return;
        }
        const hit = hitSculpt();
        if (hit) {
          applyStrokeAtHit(hit, e.shiftKey, e.altKey);
          positionCursorRings(hit);
        } else {
          state.cursorGroup.visible = false;
          requestRender();
        }
        return;
      }

      // Passive cursor ring preview (only when not dragging orbit)
      if (e.buttons === 0) {
        const hit = hitSculpt();
        positionCursorRings(hit);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (isOrbiting || snapActive) {
        isOrbiting = false;
        exitShiftSnap();
      }
      const rect = renderer.domElement.getBoundingClientRect();

      if (state.overlayStart) {
        const drag = state.overlayStart;
        state.overlayStart = null;
        setOverlayDrag(null);
        controls.enabled = true;

        const sx = (drag.startX / rect.width) * 2 - 1;
        const sy = -(drag.startY / rect.height) * 2 + 1;
        const ex = (drag.curX / rect.width) * 2 - 1;
        const ey = -(drag.curY / rect.height) * 2 + 1;

        const dragDist = Math.hypot(drag.curX - drag.startX, drag.curY - drag.startY);
        if (dragDist < 8) return;

        state.sculptMesh.updateWorldMatrix(true, false);
        const isClipOp = drag.kind !== 'boxMask';
        const snap = snapshotMesh(state.meshData, isClipOp);

        if (drag.kind === 'boxMask') {
          const changed = applyBoxMask(
            state.meshData,
            state.camera,
            state.sculptMesh.matrixWorld,
            Math.min(sx, ex),
            Math.max(sx, ex),
            Math.min(sy, ey),
            Math.max(sy, ey),
            e.altKey,
            propsRef.current.mask.visible
          );
          if (changed) {
            pushUndoSnapshot(snap);
            emitStats();
            requestRender();
            propsRef.current.onNotify(
              e.altKey ? 'Cleared box selection mask' : 'Applied box mask'
            );
          }
        } else if (drag.kind === 'clipLine') {
          const invert = e.altKey || propsRef.current.clipPlane.invert;
          const res = applyLineClip(
            state.meshData,
            state.camera,
            state.sculptMesh.matrixWorld,
            { x: sx, y: sy },
            { x: ex, y: ey },
            invert,
            propsRef.current.brush.symmetry
          );
          if (res) {
            pushUndoSnapshot(snap);
            applyMeshDataToScene(res.meshData, true);
            spawnDetachedChunks(res.detached);
            propsRef.current.onNotify(
              `Sliced off ${res.removedTriangles.toLocaleString()} tris`
            );
          }
        } else if (drag.kind === 'clipSpline') {
          const invert = e.altKey || propsRef.current.clipPlane.invert;
          const rawPts = drag.points && drag.points.length >= 2 ? drag.points : [
            { x: drag.startX, y: drag.startY },
            { x: drag.curX, y: drag.curY },
          ];
          const ndcPts = rawPts.map((pt) => ({
            x: (pt.x / rect.width) * 2 - 1,
            y: -(pt.y / rect.height) * 2 + 1,
          }));
          const res = applySplineClip(
            state.meshData,
            state.camera,
            state.sculptMesh.matrixWorld,
            ndcPts,
            invert,
            propsRef.current.brush.symmetry
          );
          if (res) {
            pushUndoSnapshot(snap);
            applyMeshDataToScene(res.meshData, true);
            spawnDetachedChunks(res.detached);
            propsRef.current.onNotify(
              `Spline-sliced off ${res.removedTriangles.toLocaleString()} tris`
            );
          }
        } else if (drag.kind === 'clipBox') {
          const res = applyBoxClip(
            state.meshData,
            state.camera,
            state.sculptMesh.matrixWorld,
            Math.min(sx, ex),
            Math.max(sx, ex),
            Math.min(sy, ey),
            Math.max(sy, ey),
            propsRef.current.brush.symmetry
          );
          if (res) {
            pushUndoSnapshot(snap);
            applyMeshDataToScene(res.meshData, true);
            spawnDetachedChunks(res.detached);
            propsRef.current.onNotify(
              `Cut out ${res.removedTriangles.toLocaleString()} tris`
            );
          }
        }
        return;
      }

      if (state.activeStroke) {
        if (state.strokeModified && state.pendingSnap) {
          pushUndoSnapshot(state.pendingSnap);
          emitStats();
        }
        state.activeStroke = false;
        state.strokeModified = false;
        state.pendingSnap = null;
        state.grabCaches = null;
        controls.enabled = true;
      }
    };

    const onPointerLeave = () => {
      state.cursorGroup.visible = false;
      requestRender();
    };

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const asp = w / Math.max(1, h);
      perspCamera.aspect = asp;
      perspCamera.updateProjectionMatrix();
      const halfH = orthoCamera.top;
      orthoCamera.left = -halfH * asp;
      orthoCamera.right = halfH * asp;
      orthoCamera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDownShift);
    window.addEventListener('keyup', onKeyUpShift);
    window.addEventListener('blur', onWindowBlur);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(state.frameId);
      clearTimeout(state.frameId);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDownShift);
      window.removeEventListener('keyup', onKeyUpShift);
      window.removeEventListener('blur', onWindowBlur);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      for (const dc of state.detachedChunks) {
        scene.remove(dc.mesh);
        dc.mesh.geometry.dispose();
        dc.mat.dispose();
      }
      state.detachedChunks.length = 0;
      state.meshData.geometry.dispose();
      material.dispose();
      wireMaterial.dispose();
      ringGeo.dispose();
      clipGeo.dispose();
      shadowTex.dispose();
      if (state.bumpTex) state.bumpTex.dispose();
      if (state.customTex) state.customTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      stateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch between Perspective (3D) and Orthographic projection while matching framing
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    const target = s.controls.target;
    const container = mountRef.current;
    const w = container?.clientWidth || window.innerWidth;
    const h = container?.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    const halfFovRad = THREE.MathUtils.degToRad(s.perspCamera.fov * 0.5);

    if (props.ortho && s.camera !== s.orthoCamera) {
      const dist = Math.max(0.5, s.perspCamera.position.distanceTo(target));
      const halfH = dist * Math.tan(halfFovRad);
      s.orthoCamera.position.copy(s.perspCamera.position);
      s.orthoCamera.left = -halfH * aspect;
      s.orthoCamera.right = halfH * aspect;
      s.orthoCamera.top = halfH;
      s.orthoCamera.bottom = -halfH;
      s.orthoCamera.zoom = 1;
      s.orthoCamera.lookAt(target);
      s.orthoCamera.updateProjectionMatrix();
      s.camera = s.orthoCamera;
      s.controls.object = s.orthoCamera;
      s.controls.update();
      s.requestRender();
    } else if (!props.ortho && s.camera !== s.perspCamera) {
      const halfH = s.orthoCamera.top / Math.max(0.05, s.orthoCamera.zoom);
      const newDist = THREE.MathUtils.clamp(
        halfH / Math.tan(halfFovRad),
        s.controls.minDistance,
        s.controls.maxDistance
      );
      const dir = new THREE.Vector3().subVectors(s.orthoCamera.position, target);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      dir.normalize();
      s.perspCamera.position.copy(target).addScaledVector(dir, newDist);
      s.perspCamera.aspect = aspect;
      s.perspCamera.lookAt(target);
      s.perspCamera.updateProjectionMatrix();
      s.camera = s.perspCamera;
      s.controls.object = s.perspCamera;
      s.controls.update();
      s.requestRender();
    }
  }, [props.ortho]);

  // Sync material preset & bump pattern & texture scale
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    const preset =
      MATERIAL_PRESETS.find((p) => p.id === props.texture.materialPreset) ||
      MATERIAL_PRESETS[0];

    s.material.color.set(s.customTex ? '#ffffff' : preset.baseColor);
    s.material.roughness = preset.roughness;
    s.material.metalness = preset.metalness;
    s.material.clearcoat = preset.clearcoat;
    s.material.clearcoatRoughness = preset.clearcoatRoughness;
    s.material.envMapIntensity = preset.envMapIntensity;

    if (s.customTex) {
      s.customTex.repeat.set(props.texture.textureScale, props.texture.textureScale);
    }

    s.material.bumpScale = props.texture.bumpIntensity * 0.04;
    s.material.needsUpdate = true;
    s.clipCapMat.color
      .copy(s.customTex ? new THREE.Color('#cfc6bd') : s.material.color)
      .lerp(new THREE.Color('#d8cec4'), 0.14);
    s.clipCapMat.needsUpdate = true;
    s.requestRender();
  }, [
    props.texture.materialPreset,
    props.texture.bumpIntensity,
    props.texture.textureScale,
  ]);

  // Rebuild bump texture when pattern changes
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    if (s.bumpTex) {
      s.bumpTex.dispose();
      s.bumpTex = null;
    }
    const nextBump = createBumpTexture(props.texture.bumpPattern, s.maxAnisotropy);
    if (nextBump) {
      nextBump.repeat.set(props.texture.textureScale * 1.5, props.texture.textureScale * 1.5);
    }
    s.bumpTex = nextBump;
    s.material.bumpMap = nextBump;
    s.material.bumpScale = props.texture.bumpIntensity * 0.04;
    s.material.needsUpdate = true;
    s.requestRender();
  }, [props.texture.bumpPattern, props.texture.textureScale, props.texture.bumpIntensity]);

  // Sync wireframe & grid & mask visibility
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    s.wireOverlay.visible = props.showWireframe;
    s.floorGroup.visible = props.showGrid;
    s.requestRender();
  }, [props.showWireframe, props.showGrid]);

  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    syncDisplayColors(s.meshData, props.mask.visible);
    s.requestRender();
  }, [props.mask.visible]);

  // Sync lighting preset & active theme backdrop/grid
  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;
    const themeDef = THEME_OPTIONS.find((t) => t.id === props.theme) || THEME_OPTIONS[0];
    const baseBg = new THREE.Color(themeDef.sceneBg);
    s.scene.background = baseBg;
    (s.scene.fog as THREE.Fog).color.copy(baseBg);
    s.renderer.setClearColor(baseBg, 1);

    // Replace GridHelper so center/sub line colors reflect the active theme accurately
    s.floorGroup.remove(s.grid);
    s.grid.geometry.dispose();
    const oldMats = Array.isArray(s.grid.material) ? s.grid.material : [s.grid.material];
    oldMats.forEach((m) => m.dispose());
    const nextGrid = new THREE.GridHelper(
      12,
      24,
      new THREE.Color(themeDef.gridMain).getHex(),
      new THREE.Color(themeDef.gridSub).getHex()
    );
    nextGrid.position.y = 0;
    const nextGridMats = Array.isArray(nextGrid.material)
      ? nextGrid.material
      : [nextGrid.material];
    nextGridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = themeDef.isLight ? 0.65 : 0.55;
      m.depthWrite = false;
    });
    s.floorGroup.add(nextGrid);
    s.grid = nextGrid;

    const ringMat = s.plinthRing.material as THREE.MeshBasicMaterial;
    ringMat.color.set(themeDef.isLight ? '#0f172a' : '#ffffff');
    ringMat.opacity = themeDef.isLight ? 0.14 : 0.12;

    switch (props.lighting) {
      case 'warm':
        s.keyLight.color.set('#ffd9b3');
        s.keyLight.intensity = themeDef.isLight ? 2.1 : 2.4;
        s.keyLight.position.set(4.5, 6.2, 4.8);
        s.hemiLight.color.set('#f5e1c8');
        s.hemiLight.groundColor.set(themeDef.isLight ? '#cbd5e1' : '#382b23');
        s.hemiLight.intensity = themeDef.isLight ? 1.05 : 0.72;
        s.rimLight.color.set('#ffba82');
        s.rimLight.intensity = 0.85;
        break;
      case 'cool':
        s.keyLight.color.set('#eaf2ff');
        s.keyLight.intensity = themeDef.isLight ? 1.9 : 2.05;
        s.keyLight.position.set(4.5, 6.2, 4.8);
        s.hemiLight.color.set('#a8c7f0');
        s.hemiLight.groundColor.set(themeDef.isLight ? '#cbd5e1' : '#222833');
        s.hemiLight.intensity = themeDef.isLight ? 1.15 : 0.92;
        s.rimLight.color.set('#7fb2ff');
        s.rimLight.intensity = 1.1;
        break;
      case 'dramatic':
        s.keyLight.color.set('#fff0de');
        s.keyLight.intensity = 2.8;
        s.keyLight.position.set(5.2, 5.0, 2.5);
        s.hemiLight.color.set(themeDef.isLight ? '#94a3b8' : '#7a8da6');
        s.hemiLight.groundColor.set(themeDef.isLight ? '#94a3b8' : '#141416');
        s.hemiLight.intensity = themeDef.isLight ? 0.6 : 0.38;
        s.rimLight.color.set('#b8d4ff');
        s.rimLight.intensity = 1.5;
        break;
      case 'studio':
      default:
        s.keyLight.color.set('#ffeedb');
        s.keyLight.intensity = themeDef.isLight ? 1.95 : 2.1;
        s.keyLight.position.set(4.5, 6.2, 4.8);
        s.hemiLight.color.set(themeDef.isLight ? '#e2e8f0' : '#c8daf5');
        s.hemiLight.groundColor.set(themeDef.isLight ? '#cbd5e1' : '#4a4139');
        s.hemiLight.intensity = themeDef.isLight ? 1.1 : 0.96;
        s.rimLight.color.set('#9bc0f0');
        s.rimLight.intensity = 0.95;
        break;
    }
    s.requestRender();
  }, [props.lighting, props.theme]);

  // Sync clip plane visualizer and WebGL cutaway preview
  useEffect(() => {
    updateClipVisuals();
  }, [
    props.mode,
    props.clipPlane.enabled,
    props.clipPlane.axis,
    props.clipPlane.offset,
    props.clipPlane.invert,
    props.clipPlane.previewCutaway,
  ]);

  // Drag-and-drop OBJ/STL files onto viewport
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDragOverFile) setIsDragOverFile(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) setIsDragOverFile(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) propsRef.current.onFileDrop(file);
  };

  // Compute SVG overlay coordinates for active box mask / clip line / clip box
  const renderDragOverlay = () => {
    if (!overlayDrag) return null;
    if (overlayDrag.kind === 'clipLine') {
      const dx = overlayDrag.curX - overlayDrag.startX;
      const dy = overlayDrag.curY - overlayDrag.startY;
      const len = Math.hypot(dx, dy) || 1;
      const sign = props.clipPlane.invert ? -1 : 1;
      // Screen Y is down while NDC Y is up, so clipped normal maps to (+dy, -dx) * sign
      const sx = (dy / len) * sign;
      const sy = (-dx / len) * sign;
      const mx = (overlayDrag.startX + overlayDrag.curX) * 0.5;
      const my = (overlayDrag.startY + overlayDrag.curY) * 0.5;
      const arrowX = mx + sx * 28;
      const arrowY = my + sy * 28;

      return (
        <svg className="pointer-events-none fixed inset-0 w-full h-full z-20">
          <line
            x1={overlayDrag.startX}
            y1={overlayDrag.startY}
            x2={overlayDrag.curX}
            y2={overlayDrag.curY}
            stroke="#e06c4d"
            strokeWidth={2}
            strokeDasharray="6 4"
          />
          <line
            x1={mx}
            y1={my}
            x2={arrowX}
            y2={arrowY}
            stroke="#e06c4d"
            strokeWidth={2}
          />
          <circle cx={arrowX} cy={arrowY} r={3.5} fill="#e06c4d" />
          <circle
            cx={overlayDrag.startX}
            cy={overlayDrag.startY}
            r={3.5}
            fill="#ffffff"
          />
          <circle
            cx={overlayDrag.curX}
            cy={overlayDrag.curY}
            r={3.5}
            fill="#ffffff"
          />
        </svg>
      );
    }

    if (overlayDrag.kind === 'clipSpline') {
      const pts = overlayDrag.points || [
        { x: overlayDrag.startX, y: overlayDrag.startY },
        { x: overlayDrag.curX, y: overlayDrag.curY },
      ];
      let d = '';
      if (pts.length > 0) {
        d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
        if (pts.length === 2) {
          d += ` L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
        } else {
          for (let i = 1; i < pts.length - 1; i++) {
            const mx = (pts[i].x + pts[i + 1].x) * 0.5;
            const my = (pts[i].y + pts[i + 1].y) * 0.5;
            d += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
          }
          const last = pts[pts.length - 1];
          d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
        }
      }

      const sign = props.clipPlane.invert ? -1 : 1;
      const arrows: { x1: number; y1: number; x2: number; y2: number }[] = [];
      if (pts.length >= 2) {
        const indices =
          pts.length >= 8
            ? [
                Math.floor(pts.length * 0.25),
                Math.floor(pts.length * 0.5),
                Math.floor(pts.length * 0.75),
              ]
            : [Math.floor(pts.length * 0.5)];
        for (const idx of indices) {
          const prev = pts[Math.max(0, idx - 1)];
          const next = pts[Math.min(pts.length - 1, idx + 1)];
          const dx = next.x - prev.x;
          const dy = next.y - prev.y;
          const len = Math.hypot(dx, dy) || 1;
          const sx = (dy / len) * sign;
          const sy = (-dx / len) * sign;
          const px = pts[idx].x;
          const py = pts[idx].y;
          arrows.push({ x1: px, y1: py, x2: px + sx * 22, y2: py + sy * 22 });
        }
      }
      const endPt = pts[pts.length - 1] || { x: overlayDrag.curX, y: overlayDrag.curY };

      return (
        <svg className="pointer-events-none fixed inset-0 w-full h-full z-20">
          <path
            d={d}
            fill="none"
            stroke="#e06c4d"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="6 4"
          />
          {arrows.map((a, i) => (
            <g key={i}>
              <line
                x1={a.x1}
                y1={a.y1}
                x2={a.x2}
                y2={a.y2}
                stroke="#e06c4d"
                strokeWidth={2}
              />
              <circle cx={a.x2} cy={a.y2} r={3} fill="#e06c4d" />
            </g>
          ))}
          <circle
            cx={overlayDrag.startX}
            cy={overlayDrag.startY}
            r={3.5}
            fill="#ffffff"
          />
          <circle cx={endPt.x} cy={endPt.y} r={3.5} fill="#ffffff" />
        </svg>
      );
    }

    const left = Math.min(overlayDrag.startX, overlayDrag.curX);
    const top = Math.min(overlayDrag.startY, overlayDrag.curY);
    const w = Math.abs(overlayDrag.curX - overlayDrag.startX);
    const h = Math.abs(overlayDrag.curY - overlayDrag.startY);
    const isMask = overlayDrag.kind === 'boxMask';

    return (
      <div
        className={`pointer-events-none fixed z-20 border ${
          isMask
            ? 'border-[#7c8cf8] bg-[#7c8cf8]/15'
            : 'border-[#e06c4d] bg-[#e06c4d]/15'
        }`}
        style={{ left, top, width: w, height: h }}
      />
    );
  };

  return (
    <div
      className="fixed inset-0 w-full h-full overflow-hidden bg-[#191c22]"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Isolated WebGL mount container */}
      <div
        ref={mountRef}
        className={`w-full h-full ${
          props.mode === 'clip' && props.clipTool !== 'clipPlane'
            ? 'cursor-crosshair'
            : props.mode === 'mask' && props.mask.tool === 'boxMask'
              ? 'cursor-crosshair'
              : 'cursor-default'
        }`}
      />

      {renderDragOverlay()}

      {isDragOverFile && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#16181d]/80 border-2 border-dashed border-[#e06c4d]">
          <div className="text-center">
            <p className="text-lg font-semibold text-white">Drop OBJ, STL, BLEND, or GLB file to import</p>
            <p className="text-xs text-[#9aa0ab] mt-1">
              Vertices will be automatically welded and normalized for sculpting
            </p>
          </div>
        </div>
      )}

      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#16181d]">
          <div className="text-center max-w-sm px-6">
            <p className="text-base font-semibold text-white">WebGL context interrupted</p>
            <p className="text-sm text-[#9aa0ab] mt-2">
              Your graphics driver reset. Reload the page if the viewport does not recover automatically.
            </p>
          </div>
        </div>
      )}
    </div>
  );
});
