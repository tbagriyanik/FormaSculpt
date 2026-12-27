'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Grid3x3,
  PlusSquare,
  Redo2,
  RotateCcw,
  Undo2,
  Upload,
  Waypoints,
} from 'lucide-react';
import { TopBar } from './TopBar';
import { BottomDock } from './BottomDock';
import { ExportModal } from './ExportModal';
import {
  StudioViewport,
  type StudioViewportHandle,
} from './StudioViewport';
import type {
  BrushSettings,
  CameraPresetId,
  ClipPlaneState,
  ClipToolId,
  ExportOptions,
  HistoryState,
  LightingPresetId,
  MaskSettings,
  MeshStats,
  PrimitiveType,
  StudioMode,
  TextureSettings,
} from '@/lib/sculpt/types';

const PRIMITIVE_OPTIONS: { id: PrimitiveType; label: string }[] = [
  { id: 'bust', label: 'Classical Bust' },
  { id: 'sphere', label: 'Clay Sphere' },
  { id: 'cube', label: 'Sculpt Block' },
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
  const [showWireframe, setShowWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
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
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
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

  const handleExport = useCallback(
    (options: ExportOptions) => {
      const res = viewportRef.current?.exportModel(options);
      if (res) {
        const kb = (res.bytes / 1024).toFixed(1);
        notify(`Exported ${res.filename} (${kb} KB)`);
      }
    },
    [notify]
  );

  const handleModeChange = (next: StudioMode) => {
    setMode(next);
    if (next !== 'clip') {
      setClipPlane((prev) => ({ ...prev, enabled: false, previewCutaway: false }));
    } else if (clipTool === 'clipPlane') {
      setClipPlane((prev) => ({ ...prev, enabled: true }));
    }
  };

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
      if (key === 'h') {
        setDockCollapsed((v) => !v);
      } else if (key === '[') {
        setBrush((b) => ({ ...b, radius: Math.max(0.05, +(b.radius - 0.04).toFixed(2)) }));
      } else if (key === ']') {
        setBrush((b) => ({ ...b, radius: Math.min(0.85, +(b.radius + 0.04).toFixed(2)) }));
      } else if (key === 'w') {
        setShowWireframe((v) => !v);
      } else if (key === 'f') {
        viewportRef.current?.resetSculptView();
      } else if (key === '1') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'draw' }));
      } else if (key === '2') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'clay' }));
      } else if (key === '3') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'smooth' }));
      } else if (key === '4') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'inflate' }));
      } else if (key === '5') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'pinch' }));
      } else if (key === '6') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'crease' }));
      } else if (key === '7') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'flatten' }));
      } else if (key === '8') {
        setMode('sculpt');
        setBrush((b) => ({ ...b, sculptBrush: 'grab' }));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <div className="relative">
            <button
              type="button"
              onClick={() => setNewMenuOpen((o) => !o)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1a1d24]/92 border border-white/[0.1] text-[12px] font-medium text-[#d5d9e0] hover:text-white hover:bg-[#232730] cursor-pointer transition-colors"
            >
              <Box className="w-3.5 h-3.5" /> New
            </button>

            {newMenuOpen && (
              <div className="absolute top-full left-0 mt-1.5 w-44 rounded-lg bg-[#1a1d24] border border-white/[0.12] shadow-xl py-1 z-40">
                {PRIMITIVE_OPTIONS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      viewportRef.current?.loadPrimitive(p.id);
                      setNewMenuOpen(false);
                    }}
                    className="w-full text-left px-3 py-1.5 text-[12px] text-[#cfd4dc] hover:text-white hover:bg-white/[0.08] cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".obj,.stl"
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
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1a1d24]/92 border border-white/[0.1] text-[12px] font-medium text-[#d5d9e0] hover:text-white hover:bg-[#232730] cursor-pointer transition-colors"
            title="Import OBJ or STL mesh"
          >
            <Upload className="w-3.5 h-3.5" /> Import
          </button>

          <button
            type="button"
            onClick={() => viewportRef.current?.subdivide()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1a1d24]/92 border border-white/[0.1] text-[12px] font-medium text-[#d5d9e0] hover:text-white hover:bg-[#232730] cursor-pointer transition-colors"
            title="Subdivide mesh (4× resolution)"
          >
            <PlusSquare className="w-3.5 h-3.5" /> Subdivide
          </button>
        </div>
      </div>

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
            onClick={() => viewportRef.current?.resetSculptView()}
            title="Reset camera (F)"
            aria-label="Reset camera"
            className="p-1.5 rounded-md text-[#cfd4dc] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Compact camera presets */}
        <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-md bg-[#1a1d24]/88 border border-white/[0.08]">
          {(
            [
              { id: 'front', label: 'Front' },
              { id: 'right', label: 'Side' },
              { id: 'top', label: 'Top' },
              { id: 'back', label: 'Back' },
              { id: 'perspective', label: '3D' },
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
