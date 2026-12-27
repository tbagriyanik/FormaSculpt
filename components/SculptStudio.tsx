'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Box,
  Camera,
  Grid3x3,
  Minimize2,
  Minus,
  Plus,
  PlusSquare,
  Redo2,
  RotateCcw,
  Square,
  Undo2,
  Upload,
  Waves,
  Waypoints,
  X,
} from 'lucide-react';
import { TopBar } from './TopBar';
import { BottomDock } from './BottomDock';
import { ExportModal } from './ExportModal';
import {
  StudioViewport,
  type StudioViewportHandle,
} from './StudioViewport';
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
  type MaskToolId,
  type MeshStats,
  type PrimitiveType,
  type SculptBrushId,
  type StudioMode,
  type TextureSettings,
} from '@/lib/sculpt/types';

const PRIMITIVE_OPTIONS: { id: PrimitiveType; label: string }[] = [
  { id: 'bust', label: 'Classical Bust' },
  { id: 'sphere', label: 'Clay Sphere' },
  { id: 'cube', label: 'Sculpt Block' },
  { id: 'flatCube', label: 'Plain Cube' },
  { id: 'torus', label: 'Torus Ring' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'icosahedron', label: 'Low-Poly Core' },
];

export function SculptStudio() {
  const viewportRef = useRef<StudioViewportHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<StudioMode>('sculpt');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [optimizeOpen, setOptimizeOpen] = useState(false);
  const [optimizeRatio, setOptimizeRatio] = useState(0.5);
  const [optimizeProtectMask, setOptimizeProtectMask] = useState(true);
  const [camIndex, setCamIndex] = useState(0);
  const prevBrushRef = useRef<BrushSettings['sculptBrush']>('draw');
  const [showWireframe, setShowWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [isOrtho, setIsOrtho] = useState(false);
  const [lighting, setLighting] = useState<LightingPresetId>('studio');

  const [brush, setBrush] = useState<BrushSettings>({
    sculptBrush: 'draw',
    radius: 0.28,
    strength: 0.55,
    invert: false,
    falloff: 'smooth',
    symmetry: { x: true, y: false, z: false },
  });

  const [mask, setMask] = useState<MaskSettings>({
    tool: 'maskBrush',
    strength: 0.72,
    visible: true,
  });

  const [clipTool, setClipTool] = useState<ClipToolId>('clipLine');
  const [clipPlane, setClipPlane] = useState<ClipPlaneState>({
    enabled: false,
    axis: 'y',
    offset: 0.55,
    invert: false,
    previewCutaway: false,
  });

  const [texture, setTexture] = useState<TextureSettings>({
    paintColor: '#c86f54',
    paintStrength: 0.7,
    paintMode: 'brush',
    materialPreset: 'terracotta',
    bumpPattern: 'clay',
    bumpIntensity: 0.3,
    textureScale: 2,
    hasCustomTexture: false,
    customTextureName: null,
  });

  const [stats, setStats] = useState<MeshStats>({
    vertices: 0,
    triangles: 0,
    bounds: { x: 0, y: 0, z: 0 },
    maskedPercent: 0,
    meshName: 'Classical Bust',
  });

  const [history, setHistory] = useState<HistoryState>({
    canUndo: false,
    canRedo: false,
    depth: 0,
  });

  const [toast, setToast] = useState<{
    message: string;
    kind: 'info' | 'error';
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    setToast({ message, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(
      () => setToast(null),
      kind === 'error' ? 4200 : 2600
    );
  }, []);

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const label = await viewportRef.current?.importFile(file);
        if (label) notify(`Imported ${label}`);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Failed to import mesh file.',
          'error'
        );
      }
    },
    [notify]
  );

  const handleUploadTexture = useCallback(
    async (file: File) => {
      try {
        const name = await viewportRef.current?.loadCustomTexture(file);
        if (name) {
          setTexture((prev) => ({
            ...prev,
            hasCustomTexture: true,
            customTextureName: name,
          }));
          notify(`Applied texture ${name}`);
        }
      } catch {
        notify('Could not load image texture.', 'error');
      }
    },
    [notify]
  );

  const toggleOrtho = useCallback(() => {
    const next = !isOrtho;
    setIsOrtho(next);
    notify(next ? 'Orthographic view' : 'Perspective (3D) view');
  }, [isOrtho, notify]);

  const handleExport = useCallback(
    async (options: ExportOptions) => {
      try {
        const res = await viewportRef.current?.exportModel(options);
        if (res) {
          const kb = (res.bytes / 1024).toFixed(1);
          notify(`Exported ${res.filename} (${kb} KB)`);
        }
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Export failed.',
          'error'
        );
      }
    },
    [notify]
  );

  const handleModeChange = useCallback(
    (next: StudioMode) => {
      setMode(next);
      if (next !== 'clip') {
        setClipPlane((prev) => ({ ...prev, enabled: false, previewCutaway: false }));
      } else if (clipTool === 'clipPlane') {
        setClipPlane((prev) => ({ ...prev, enabled: true }));
      }
    },
    [clipTool]
  );

  // Keyboard shortcuts for fast studio sculpting
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) viewportRef.current?.redo();
        else viewportRef.current?.undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        viewportRef.current?.redo();
        return;
      }

      const key = e.key.toLowerCase();
      if (e.key === '"' || e.key === 'é' || e.code === 'Backquote' || key === 'h') {
        e.preventDefault();
        setDockCollapsed((v) => !v);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (key === 's') {
        handleModeChange('sculpt');
        notify('Mode: Sculpt');
      } else if (key === 'm') {
        handleModeChange('mask');
        notify('Mode: Mask');
      } else if (key === 'c') {
        handleModeChange('clip');
        notify('Mode: Clip');
      } else if (key === 't') {
        handleModeChange('texture');
        notify('Mode: Texture');
      } else if (key === '[') {
        setBrush((b) => ({ ...b, radius: Math.max(0.05, +(b.radius - 0.04).toFixed(2)) }));
      } else if (key === ']') {
        setBrush((b) => ({ ...b, radius: Math.min(0.85, +(b.radius + 0.04).toFixed(2)) }));
      } else if (key === 'w') {
        setShowWireframe((v) => !v);
      } else if (key === 'o') {
        toggleOrtho();
      } else if (key === 'f') {
        viewportRef.current?.resetSculptView();
      } else if (key >= '1' && key <= '8') {
        const idx = Number(key) - 1;
        if (mode === 'sculpt') {
          const brushes: { id: SculptBrushId; label: string }[] = [
            { id: 'draw', label: 'Draw' },
            { id: 'clay', label: 'Clay' },
            { id: 'smooth', label: 'Smooth' },
            { id: 'inflate', label: 'Inflate' },
            { id: 'pinch', label: 'Pinch' },
            { id: 'crease', label: 'Crease' },
            { id: 'flatten', label: 'Flatten' },
            { id: 'grab', label: 'Grab' },
          ];
          const choice = brushes[idx];
          if (choice) {
            setBrush((b) => ({ ...b, sculptBrush: choice.id }));
            notify(`Sculpt: ${choice.label}`);
          }
        } else if (mode === 'mask') {
          const maskTools: { id: MaskToolId; label: string }[] = [
            { id: 'maskBrush', label: 'Paint Mask' },
            { id: 'unmaskBrush', label: 'Erase Mask' },
            { id: 'boxMask', label: 'Box Mask' },
          ];
          const choice = maskTools[idx];
          if (choice) {
            setMask((m) => ({ ...m, tool: choice.id }));
            notify(`Mask: ${choice.label}`);
          }
        } else if (mode === 'clip') {
          const clipTools: { id: ClipToolId; label: string }[] = [
            { id: 'clipLine', label: 'Flat Slice' },
            { id: 'clipSpline', label: 'Spline Slice' },
            { id: 'clipBox', label: 'Trim Box' },
            { id: 'clipPlane', label: 'Slice Plane' },
          ];
          const choice = clipTools[idx];
          if (choice) {
            setClipTool(choice.id);
            setClipPlane((prev) => ({
              ...prev,
              enabled: choice.id === 'clipPlane',
              previewCutaway: choice.id === 'clipPlane' ? prev.previewCutaway : false,
            }));
            notify(`Clip: ${choice.label}`);
          }
        } else if (mode === 'texture') {
          const preset = MATERIAL_PRESETS[idx];
          if (preset) {
            setTexture((t) => ({ ...t, materialPreset: preset.id }));
            notify(`Material: ${preset.label}`);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, handleModeChange, notify, toggleOrtho]);

  const symLabel = [
    brush.symmetry.x && 'X',
    brush.symmetry.y && 'Y',
    brush.symmetry.z && 'Z',
  ]
    .filter(Boolean)
    .join('');

  return (
    <div className="relative w-full h-screen overflow-hidden bg-[#16181d]">
      {/* Isolated Full-Viewport 3D Canvas */}
      <StudioViewport
        ref={viewportRef}
        mode={mode}
        brush={brush}
        mask={mask}
        clipTool={clipTool}
        clipPlane={clipPlane}
        texture={texture}
        lighting={lighting}
        showWireframe={showWireframe}
        showGrid={showGrid}
        ortho={isOrtho}
        onStatsChange={setStats}
        onHistoryChange={setHistory}
        onNotify={notify}
        onFileDrop={handleImportFile}
      />

      {/* Minimal 3-Zone Top Bar */}
      <TopBar
        mode={mode}
        onModeChange={handleModeChange}
        onOpenExport={() => setExportOpen(true)}
      />

      {/* Discreet Top-Left Unboxed Mesh Readout & New/Import */}
      <div className="fixed top-16 left-5 z-20 flex flex-col gap-2 pointer-events-none">
        <div className="flex items-center gap-2 text-[12px] text-[#b8bec9] pointer-events-auto">
          <span className="font-medium text-[#e6e9ee]">{stats.meshName}</span>
          <span aria-hidden="true" className="text-[#5c6370]">·</span>
          <span className="font-mono tabular-nums">
            {stats.triangles.toLocaleString()} tris
          </span>
          {symLabel && (
            <>
              <span aria-hidden="true" className="text-[#5c6370]">·</span>
              <span>{symLabel} Sym</span>
            </>
          )}
          {stats.maskedPercent > 0 && (
            <>
              <span aria-hidden="true" className="text-[#5c6370]">·</span>
              <span>{stats.maskedPercent}% masked</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto flex-nowrap overflow-x-auto max-w-[calc(100vw-2.5rem)] studio-scroll">
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen((o) => !o);
                setOptimizeOpen(false);
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1a1d24]/92 border border-white/[0.1] text-[12px] font-medium text-[#d5d9e0] hover:text-white hover:bg-[#232730] cursor-pointer transition-colors touch-manipulation whitespace-nowrap"
            >
              <Box className="w-3.5 h-3.5" /> New
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".obj,.stl,.blend,.glb,.gltf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1a1d24]/92 border border-white/[0.1] text-[12px] font-medium text-[#d5d9e0] hover:text-white hover:bg-[#232730] cursor-pointer transition-colors touch-manipulation shrink-0 whitespace-nowrap"
            title="Import OBJ, STL, BLEND, or GLB mesh"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>

          <button
            type="button"
            onClick={() => viewportRef.current?.subdivide()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1a1d24]/92 border border-white/[0.1] text-[12px] font-medium text-[#d5d9e0] hover:text-white hover:bg-[#232730] cursor-pointer transition-colors touch-manipulation shrink-0 whitespace-nowrap"
            title="Subdivide mesh (4× resolution)"
          >
            <PlusSquare className="w-3.5 h-3.5" /> Subdivide
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setOptimizeOpen((o) => !o);
                setNewMenuOpen(false);
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer transition-colors touch-manipulation whitespace-nowrap ${
                optimizeOpen
                  ? 'bg-[#e06c4d] border-[#e06c4d] text-white'
                  : 'bg-[#1a1d24]/92 border-white/[0.1] text-[#d5d9e0] hover:text-white hover:bg-[#232730]'
              }`}
              title="Optimize polygons (QEM decimation)"
            >
              <Minimize2 className="w-3.5 h-3.5" /> Optimize
            </button>
          </div>
        </div>
      </div>

      {/* Top-level New Mesh Menu (outside pointer-events-none / overflow-x-auto) */}
      {newMenuOpen && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="fixed top-[124px] left-5 w-44 rounded-lg bg-[#1a1d24] border border-white/[0.12] shadow-xl py-1 z-40 pointer-events-auto"
        >
          {PRIMITIVE_OPTIONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                viewportRef.current?.loadPrimitive(p.id);
                setNewMenuOpen(false);
              }}
              className="w-full text-left px-3 py-2 text-[12px] text-[#cfd4dc] hover:text-white hover:bg-white/[0.08] cursor-pointer touch-manipulation"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {/* Top-level Optimize Polygons Popover (outside pointer-events-none / overflow-x-auto) */}
      {optimizeOpen && (
        <div
          role="dialog"
          aria-label="Optimize Polygons"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="fixed top-[124px] left-5 w-64 rounded-lg bg-[#1a1d24] border border-white/[0.14] shadow-2xl p-3.5 z-40 pointer-events-auto flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-white">Optimize Polygons</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono tabular-nums text-[#e06c4d]">
                {Math.round(optimizeRatio * 100)}% keep
              </span>
              <button
                type="button"
                onClick={() => setOptimizeOpen(false)}
                aria-label="Close optimize panel"
                className="p-0.5 rounded text-[#8d94a0] hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <input
            type="range"
            min={5}
            max={95}
            step={5}
            value={Math.round(optimizeRatio * 100)}
            onChange={(e) => setOptimizeRatio(Number(e.target.value) / 100)}
            className="w-full accent-[#e06c4d] cursor-pointer"
            aria-label="Target polygon percentage"
          />

          <div className="grid grid-cols-4 gap-1">
            {[0.75, 0.5, 0.25, 0.1].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setOptimizeRatio(val)}
                className={`py-1.5 rounded text-[11px] font-mono tabular-nums cursor-pointer touch-manipulation ${
                  Math.abs(optimizeRatio - val) < 0.01
                    ? 'bg-white/[0.16] text-white border border-white/[0.2]'
                    : 'bg-white/[0.04] text-[#9aa0ab] hover:text-white border border-transparent'
                }`}
              >
                {Math.round(val * 100)}%
              </button>
            ))}
          </div>

          <p className="text-[11px] font-mono tabular-nums text-[#9aa0ab]">
            {stats.triangles.toLocaleString()} → ~
            {Math.max(12, Math.floor(stats.triangles * optimizeRatio)).toLocaleString()} tris
          </p>

          <label className="flex items-center gap-2 text-[12px] text-[#cfd4dc] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={optimizeProtectMask}
              onChange={(e) => setOptimizeProtectMask(e.target.checked)}
              className="accent-[#e06c4d] w-3.5 h-3.5 cursor-pointer"
            />
            Preserve masked areas
          </label>

          <button
            type="button"
            onClick={() => {
              viewportRef.current?.optimize(optimizeRatio, optimizeProtectMask);
              setOptimizeOpen(false);
            }}
            className="w-full py-2 rounded-md bg-[#e06c4d] hover:bg-[#eb7e60] text-[12px] font-semibold text-white cursor-pointer transition-colors touch-manipulation"
          >
            Apply Optimization
          </button>
        </div>
      )}

      {/* Discreet Top-Right Utility Cluster (Undo/Redo, View, Wireframe, Grid) */}
      <div className="fixed top-16 right-5 z-20 flex flex-col items-end gap-2">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#1a1d24]/92 border border-white/[0.1]">
          <button
            type="button"
            disabled={!history.canUndo}
            onClick={() => viewportRef.current?.undo()}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded-md text-[#cfd4dc] hover:text-white hover:bg-white/[0.08] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!history.canRedo}
            onClick={() => viewportRef.current?.redo()}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded-md text-[#cfd4dc] hover:text-white hover:bg-white/[0.08] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-white/[0.1] mx-0.5" />

          <button
            type="button"
            onClick={() => setShowWireframe((v) => !v)}
            title="Toggle wireframe (W)"
            aria-label="Toggle wireframe"
            className={`p-1.5 rounded-md cursor-pointer transition-colors ${
              showWireframe
                ? 'bg-white/[0.16] text-white'
                : 'text-[#cfd4dc] hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            <Waypoints className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle studio grid"
            aria-label="Toggle studio grid"
            className={`p-1.5 rounded-md cursor-pointer transition-colors ${
              showGrid
                ? 'bg-white/[0.16] text-white'
                : 'text-[#cfd4dc] hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleOrtho}
            title="Toggle Orthographic / 3D projection (O)"
            aria-label="Toggle orthographic projection"
            aria-pressed={isOrtho}
            className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap touch-manipulation ${
              isOrtho
                ? 'bg-[#e06c4d] border-[#e06c4d] text-white'
                : 'bg-white/[0.04] border-white/[0.08] text-[#cfd4dc] hover:text-white hover:bg-white/[0.1]'
            }`}
          >
            {isOrtho ? (
              <Square className="w-3 h-3" />
            ) : (
              <Box className="w-3 h-3" />
            )}
            <span>{isOrtho ? 'Ortho' : '3D'}</span>
          </button>

          <button
            type="button"
            onClick={() => viewportRef.current?.resetSculptView()}
            title="Reset camera (F)"
            aria-label="Reset camera"
            className="p-1.5 rounded-md text-[#cfd4dc] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Compact camera presets + projection hint */}
        <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-md bg-[#1a1d24]/88 border border-white/[0.08]">
          {(
            [
              { id: 'front', label: 'Front' },
              { id: 'right', label: 'Side' },
              { id: 'top', label: 'Top' },
              { id: 'back', label: 'Back' },
              { id: 'perspective', label: 'Iso' },
            ] as { id: CameraPresetId; label: string }[]
          ).map((cam) => (
            <button
              key={cam.id}
              type="button"
              onClick={() => viewportRef.current?.setCameraPreset(cam.id)}
              className="px-2 py-1 rounded text-[11px] font-medium text-[#9aa0ab] hover:text-white hover:bg-white/[0.08] cursor-pointer whitespace-nowrap"
            >
              {cam.label}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Touch Shortcuts Rail (replacements for Shift, Alt, [, ], camera cycle) */}
      <div
        aria-label="Touch shortcuts"
        className={`md:hidden fixed right-3 z-20 flex flex-col gap-1.5 p-1 rounded-xl bg-[#1a1d24]/92 border border-white/[0.12] shadow-xl transition-all ${
          dockCollapsed ? 'bottom-16' : 'bottom-[178px]'
        }`}
      >
        <button
          type="button"
          onClick={() => setBrush((b) => ({ ...b, invert: !b.invert }))}
          aria-label="Toggle invert brush (Add / Carve)"
          title="Invert / Carve (Alt)"
          className={`w-10 h-10 rounded-lg flex flex-col items-center justify-center text-[9px] font-semibold cursor-pointer touch-manipulation ${
            brush.invert
              ? 'bg-[#e06c4d] text-white'
              : 'text-[#cfd4dc] hover:bg-white/[0.08]'
          }`}
        >
          <ArrowUpDown className="w-4 h-4" />
          <span>{brush.invert ? 'Carve' : 'Add'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('sculpt');
            setBrush((b) => {
              if (b.sculptBrush === 'smooth') {
                return { ...b, sculptBrush: prevBrushRef.current || 'draw' };
              }
              prevBrushRef.current = b.sculptBrush;
              return { ...b, sculptBrush: 'smooth' };
            });
          }}
          aria-label="Quick Smooth brush"
          title="Quick Smooth (Shift)"
          className={`w-10 h-10 rounded-lg flex flex-col items-center justify-center text-[9px] font-semibold cursor-pointer touch-manipulation ${
            mode === 'sculpt' && brush.sculptBrush === 'smooth'
              ? 'bg-[#e06c4d] text-white'
              : 'text-[#cfd4dc] hover:bg-white/[0.08]'
          }`}
        >
          <Waves className="w-4 h-4" />
          <span>Smooth</span>
        </button>

        <div className="h-px bg-white/[0.1] mx-1" />

        <button
          type="button"
          onClick={() =>
            setBrush((b) => ({
              ...b,
              radius: Math.min(0.85, +(b.radius + 0.05).toFixed(2)),
            }))
          }
          aria-label="Increase brush size"
          className="w-10 h-9 rounded-lg flex items-center justify-center text-[#d5d9e0] hover:bg-white/[0.08] active:bg-white/[0.14] cursor-pointer touch-manipulation"
        >
          <Plus className="w-4 h-4" />
        </button>
        <div className="text-[9px] font-mono text-center text-[#8d94a0] leading-none">
          {Math.round(brush.radius * 100)}
        </div>
        <button
          type="button"
          onClick={() =>
            setBrush((b) => ({
              ...b,
              radius: Math.max(0.05, +(b.radius - 0.05).toFixed(2)),
            }))
          }
          aria-label="Decrease brush size"
          className="w-10 h-9 rounded-lg flex items-center justify-center text-[#d5d9e0] hover:bg-white/[0.08] active:bg-white/[0.14] cursor-pointer touch-manipulation"
        >
          <Minus className="w-4 h-4" />
        </button>

        <div className="h-px bg-white/[0.1] mx-1" />

        <button
          type="button"
          onClick={() => {
            const presets: { id: CameraPresetId; label: string }[] = [
              { id: 'front', label: 'Front' },
              { id: 'right', label: 'Side' },
              { id: 'top', label: 'Top' },
              { id: 'back', label: 'Back' },
              { id: 'perspective', label: '3D' },
            ];
            const next = (camIndex + 1) % presets.length;
            setCamIndex(next);
            viewportRef.current?.setCameraPreset(presets[next].id);
            notify(`View: ${presets[next].label}`);
          }}
          aria-label="Cycle camera angle"
          className="w-10 h-10 rounded-lg flex flex-col items-center justify-center text-[9px] font-semibold text-[#cfd4dc] hover:bg-white/[0.08] cursor-pointer touch-manipulation"
        >
          <Camera className="w-4 h-4" />
          <span>View</span>
        </button>

        <button
          type="button"
          onClick={toggleOrtho}
          aria-label="Toggle orthographic projection"
          aria-pressed={isOrtho}
          title="Toggle Orthographic / 3D (O)"
          className={`w-10 h-10 rounded-lg flex flex-col items-center justify-center text-[9px] font-semibold cursor-pointer touch-manipulation ${
            isOrtho
              ? 'bg-[#e06c4d] text-white'
              : 'text-[#cfd4dc] hover:bg-white/[0.08]'
          }`}
        >
          {isOrtho ? <Square className="w-4 h-4" /> : <Box className="w-4 h-4" />}
          <span>{isOrtho ? 'Ortho' : '3D'}</span>
        </button>
      </div>

      {/* Collapsible Bottom Control Dock */}
      <BottomDock
        mode={mode}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((v) => !v)}
        brush={brush}
        onBrushChange={(patch) => setBrush((prev) => ({ ...prev, ...patch }))}
        mask={mask}
        onMaskChange={(patch) => setMask((prev) => ({ ...prev, ...patch }))}
        onMaskAction={(action) => viewportRef.current?.maskAction(action)}
        clipTool={clipTool}
        onClipToolChange={setClipTool}
        clipPlane={clipPlane}
        onClipPlaneChange={(patch) => setClipPlane((prev) => ({ ...prev, ...patch }))}
        onApplyClipPlane={() => viewportRef.current?.applyClipPlaneNow()}
        texture={texture}
        onTextureChange={(patch) => setTexture((prev) => ({ ...prev, ...patch }))}
        onFillPaint={(hex) => viewportRef.current?.fillPaintColor(hex)}
        onClearPaint={() => viewportRef.current?.clearPaintColors()}
        onUploadTexture={handleUploadTexture}
        onClearCustomTexture={() => {
          viewportRef.current?.clearCustomTexture();
          setTexture((prev) => ({
            ...prev,
            hasCustomTexture: false,
            customTextureName: null,
          }));
          notify('Removed custom texture map');
        }}
        lighting={lighting}
        onLightingChange={setLighting}
      />

      {/* Export OBJ / STL Modal */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        stats={stats}
        onExport={handleExport}
        onExportTexturePNG={(name) => {
          viewportRef.current?.exportTexturePNG(name);
          notify('Exported baked UV texture PNG');
        }}
        onCaptureScreenshot={(name) => {
          viewportRef.current?.captureScreenshotPNG(name);
          notify('Captured studio render PNG');
        }}
      />

      {/* Quiet transient feedback toast */}
      {toast && (
        <div
          role="status"
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-md text-[12px] font-medium border shadow-lg pointer-events-none ${
            toast.kind === 'error'
              ? 'bg-[#3b1e1c] border-[#e06c4d]/50 text-[#ffd7cf]'
              : 'bg-[#1a1d24] border-white/[0.14] text-[#f1f3f5]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
