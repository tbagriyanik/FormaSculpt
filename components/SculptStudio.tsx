'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
  SlidersHorizontal,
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
import {
  I18N,
  THEME_OPTIONS,
  type LangId,
  type ThemeId,
} from '@/lib/sculpt/preferences';

const PRIMITIVE_IDS: PrimitiveType[] = [
  'bust',
  'sphere',
  'cube',
  'flatCube',
  'torus',
  'cylinder',
  'icosahedron',
];

const THEME_STORAGE_KEY = 'forma-sculpt-theme';
const LANG_STORAGE_KEY = 'forma-sculpt-lang';
const PREF_EVENT = 'forma-sculpt-pref-change';

function subscribePrefs(onStoreChange: () => void) {
  window.addEventListener('storage', onStoreChange);
  window.addEventListener(PREF_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStoreChange);
    window.removeEventListener(PREF_EVENT, onStoreChange);
  };
}

function getThemeSnapshot(): ThemeId {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (saved && THEME_OPTIONS.some((opt) => opt.id === saved)) return saved;
  } catch {
    // Ignore storage errors in restricted iframes
  }
  return 'dark';
}

function getLangSnapshot(): LangId {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY) as LangId | null;
    if (saved === 'en' || saved === 'tr') return saved;
  } catch {
    // Ignore storage errors in restricted iframes
  }
  return 'en';
}

export function SculptStudio() {
  const viewportRef = useRef<StudioViewportHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hydration-safe external store: server always renders 'dark' / 'en'
  const theme = useSyncExternalStore(subscribePrefs, getThemeSnapshot, () => 'dark' as ThemeId);
  const lang = useSyncExternalStore(subscribePrefs, getLangSnapshot, () => 'en' as LangId);
  const t = I18N[lang];

  const setTheme = useCallback((next: ThemeId) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(PREF_EVENT));
  }, []);

  const setLang = useCallback((next: LangId) => {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(PREF_EVENT));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const themeDef = THEME_OPTIONS.find((opt) => opt.id === theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && themeDef) {
      meta.setAttribute('content', themeDef.sceneBg);
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const [mode, setMode] = useState<StudioMode>('sculpt');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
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

      const code = e.code;
      const key = e.key.toLowerCase();
      if (e.key === '"' || e.key === 'é' || code === 'Backquote' || key === 'h') {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setMobileSheetOpen((v) => !v);
        } else {
          setDockCollapsed((v) => !v);
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const quickModes: StudioMode[] = ['sculpt', 'mask', 'clip'];
      const quickLabel = (m: StudioMode) =>
        m === 'sculpt' ? t.modeSculpt : m === 'mask' ? t.modeMask : t.modeClip;

      if (e.key === 'Tab') {
        e.preventDefault();
        const curIdx = quickModes.indexOf(mode);
        const step = e.shiftKey ? -1 : 1;
        const nextMode =
          curIdx === -1
            ? 'sculpt'
            : quickModes[(curIdx + step + quickModes.length) % quickModes.length];
        handleModeChange(nextMode);
        notify(`${quickLabel(nextMode)} (Tab)`);
        return;
      }

      if (key === 'q' || code === 'KeyQ') {
        const curIdx = quickModes.indexOf(mode);
        const nextMode =
          curIdx === -1
            ? 'clip'
            : quickModes[(curIdx - 1 + quickModes.length) % quickModes.length];
        handleModeChange(nextMode);
        notify(`${quickLabel(nextMode)} (Q)`);
        return;
      }
      if (key === 'e' || code === 'KeyE') {
        const curIdx = quickModes.indexOf(mode);
        const nextMode =
          curIdx === -1 ? 'sculpt' : quickModes[(curIdx + 1) % quickModes.length];
        handleModeChange(nextMode);
        notify(`${quickLabel(nextMode)} (E)`);
        return;
      }

      if (key === 's' || code === 'KeyS') {
        handleModeChange('sculpt');
        notify(t.modeSculpt);
      } else if (key === 'm' || code === 'KeyM') {
        handleModeChange('mask');
        notify(t.modeMask);
      } else if (key === 'c' || code === 'KeyC') {
        handleModeChange('clip');
        notify(t.modeClip);
      } else if (key === 't' || code === 'KeyT') {
        handleModeChange('texture');
        notify(t.modeTexture);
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
          const brushIds: SculptBrushId[] = [
            'draw',
            'clay',
            'smooth',
            'inflate',
            'pinch',
            'crease',
            'flatten',
            'grab',
          ];
          const choice = brushIds[idx];
          if (choice) {
            setBrush((b) => ({ ...b, sculptBrush: choice }));
            notify(`${t.modeSculpt}: ${t.brushes[choice] || choice}`);
          }
        } else if (mode === 'mask') {
          const maskTools: MaskToolId[] = ['maskBrush', 'unmaskBrush', 'boxMask'];
          const choice = maskTools[idx];
          if (choice) {
            setMask((m) => ({ ...m, tool: choice }));
            notify(`${t.modeMask}: ${t.maskTools[choice] || choice}`);
          }
        } else if (mode === 'clip') {
          const clipTools: ClipToolId[] = ['clipLine', 'clipSpline', 'clipBox', 'clipPlane'];
          const choice = clipTools[idx];
          if (choice) {
            setClipTool(choice);
            setClipPlane((prev) => ({
              ...prev,
              enabled: choice === 'clipPlane',
              previewCutaway: choice === 'clipPlane' ? prev.previewCutaway : false,
            }));
            notify(`${t.modeClip}: ${t.clipTools[choice] || choice}`);
          }
        } else if (mode === 'texture') {
          const preset = MATERIAL_PRESETS[idx];
          if (preset) {
            setTexture((tx) => ({ ...tx, materialPreset: preset.id }));
            notify(`${t.modeTexture}: ${preset.label}`);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, handleModeChange, notify, toggleOrtho, t]);

  const symLabel = [
    brush.symmetry.x && 'X',
    brush.symmetry.y && 'Y',
    brush.symmetry.z && 'Z',
  ]
    .filter(Boolean)
    .join('');

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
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
        theme={theme}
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
        theme={theme}
        onThemeChange={setTheme}
        lang={lang}
        onLangChange={setLang}
        t={t}
      />

      {/* Top-Left Mesh Readout & Actions (stacked cleanly on mobile with zero overlap) */}
      <div
        className="fixed left-3 right-3 md:right-auto z-20 flex flex-col gap-1.5 pointer-events-none"
        style={{ top: 'calc(58px + env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center justify-between gap-2 pointer-events-auto">
          <div className="flex items-center gap-1.5 text-[11px] sm:text-[12px] ui-text-muted px-0.5 min-w-0 truncate">
            <span className="font-medium ui-text truncate">{stats.meshName}</span>
            <span aria-hidden="true" className="opacity-50 shrink-0">·</span>
            <span className="font-mono tabular-nums shrink-0">
              {stats.triangles.toLocaleString()} {t.tris}
            </span>
            <span aria-hidden="true" className="hidden sm:inline opacity-50 shrink-0">·</span>
            <span className="hidden sm:inline shrink-0">
              {symLabel ? `${symLabel} ${t.sym}` : t.noSym}
            </span>
            {stats.maskedPercent > 0 && (
              <>
                <span aria-hidden="true" className="hidden sm:inline opacity-50 shrink-0">·</span>
                <span className="hidden sm:inline shrink-0">{stats.maskedPercent}% {t.masked}</span>
              </>
            )}
          </div>

          {/* Mobile compact Undo/Redo/Reset cluster (no collision with action strip) */}
          <div className="flex md:hidden items-center gap-0.5 p-0.5 rounded-lg ui-panel border shrink-0">
            <button
              type="button"
              disabled={!history.canUndo}
              onClick={() => viewportRef.current?.undo()}
              aria-label="Undo"
              className="w-8 h-8 flex items-center justify-center rounded-md ui-text-secondary disabled:opacity-30 cursor-pointer touch-manipulation"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!history.canRedo}
              onClick={() => viewportRef.current?.redo()}
              aria-label="Redo"
              className="w-8 h-8 flex items-center justify-center rounded-md ui-text-secondary disabled:opacity-30 cursor-pointer touch-manipulation"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => viewportRef.current?.resetSculptView()}
              aria-label="Reset camera"
              className="w-8 h-8 flex items-center justify-center rounded-md ui-text-secondary cursor-pointer touch-manipulation"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto flex-nowrap overflow-x-auto no-scrollbar max-w-full">
          <button
            type="button"
            onClick={() => {
              setNewMenuOpen((o) => !o);
              setOptimizeOpen(false);
            }}
            className={`flex items-center gap-1.5 min-h-[34px] md:min-h-0 px-2.5 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer transition-colors touch-manipulation whitespace-nowrap shrink-0 ${
              newMenuOpen ? 'ui-accent' : 'ui-panel hover:bg-[var(--bg-elevated-hover)]'
            }`}
          >
            <Box className="w-3.5 h-3.5" /> {t.newBtn}
          </button>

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
            className="flex items-center gap-1.5 min-h-[34px] md:min-h-0 px-2.5 py-1.5 rounded-md border ui-panel hover:bg-[var(--bg-elevated-hover)] text-[12px] font-medium cursor-pointer transition-colors touch-manipulation shrink-0 whitespace-nowrap"
            title={t.importBtn}
          >
            <Upload className="w-3.5 h-3.5" /> {t.importBtn}
          </button>

          <button
            type="button"
            onClick={() => viewportRef.current?.subdivide()}
            className="flex items-center gap-1.5 min-h-[34px] md:min-h-0 px-2.5 py-1.5 rounded-md border ui-panel hover:bg-[var(--bg-elevated-hover)] text-[12px] font-medium cursor-pointer transition-colors touch-manipulation shrink-0 whitespace-nowrap"
            title={t.subdivideBtn}
          >
            <PlusSquare className="w-3.5 h-3.5" /> {t.subdivideBtn}
          </button>

          <button
            type="button"
            onClick={() => {
              setOptimizeOpen((o) => !o);
              setNewMenuOpen(false);
            }}
            className={`flex items-center gap-1.5 min-h-[34px] md:min-h-0 px-2.5 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer transition-colors touch-manipulation shrink-0 whitespace-nowrap ${
              optimizeOpen ? 'ui-accent' : 'ui-panel hover:bg-[var(--bg-elevated-hover)]'
            }`}
            title={t.optimizeTitle}
          >
            <Minimize2 className="w-3.5 h-3.5" /> {t.optimizeBtn}
          </button>

          {/* Mobile-only wireframe & grid quick toggles */}
          <button
            type="button"
            onClick={() => setShowWireframe((v) => !v)}
            aria-label="Toggle wireframe"
            className={`md:hidden flex items-center justify-center min-w-[34px] min-h-[34px] rounded-md border cursor-pointer shrink-0 touch-manipulation ${
              showWireframe ? 'ui-accent' : 'ui-panel'
            }`}
          >
            <Waypoints className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            aria-label="Toggle studio grid"
            className={`md:hidden flex items-center justify-center min-w-[34px] min-h-[34px] rounded-md border cursor-pointer shrink-0 touch-manipulation ${
              showGrid ? 'ui-chip-active' : 'ui-panel'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Top-level New Mesh Menu */}
      {newMenuOpen && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{ top: 'calc(132px + env(safe-area-inset-top, 0px))' }}
          className="fixed left-3 w-52 max-w-[calc(100vw-24px)] rounded-xl ui-panel-solid border shadow-xl py-1 z-50 pointer-events-auto"
        >
          {PRIMITIVE_IDS.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                viewportRef.current?.loadPrimitive(id);
                setNewMenuOpen(false);
              }}
              className="w-full text-left min-h-[40px] md:min-h-0 px-3.5 md:px-3 py-2 text-[13px] md:text-[12px] ui-text-secondary hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer touch-manipulation"
            >
              {t.primitives[id] || id}
            </button>
          ))}
        </div>
      )}

      {/* Top-level Optimize Polygons Popover */}
      {optimizeOpen && (
        <div
          role="dialog"
          aria-label={t.optimizeTitle}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{ top: 'calc(132px + env(safe-area-inset-top, 0px))' }}
          className="fixed left-3 w-72 max-w-[calc(100vw-24px)] rounded-xl ui-panel-solid border shadow-2xl p-4 md:p-3.5 z-50 pointer-events-auto flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold ui-text">{t.optimizeTitle}</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono tabular-nums text-[var(--accent)]">
                {Math.round(optimizeRatio * 100)}% {t.keep}
              </span>
              <button
                type="button"
                onClick={() => setOptimizeOpen(false)}
                aria-label={t.cancel}
                className="p-0.5 rounded ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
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
            className="studio-slider w-full"
            aria-label={t.optimizeTitle}
          />

          <div className="grid grid-cols-4 gap-1">
            {[0.75, 0.5, 0.25, 0.1].map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => setOptimizeRatio(val)}
                className={`py-1.5 rounded border text-[11px] font-mono tabular-nums cursor-pointer touch-manipulation ${
                  Math.abs(optimizeRatio - val) < 0.01
                    ? 'ui-chip-active'
                    : 'ui-chip border-transparent'
                }`}
              >
                {Math.round(val * 100)}%
              </button>
            ))}
          </div>

          <p className="text-[11px] font-mono tabular-nums ui-text-muted">
            {stats.triangles.toLocaleString()} → ~
            {Math.max(12, Math.floor(stats.triangles * optimizeRatio)).toLocaleString()} {t.tris}
          </p>

          <label className="flex items-center gap-2 text-[12px] ui-text-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={optimizeProtectMask}
              onChange={(e) => setOptimizeProtectMask(e.target.checked)}
              className="accent-[var(--accent)] w-3.5 h-3.5 cursor-pointer"
            />
            {t.preserveMask}
          </label>

          <button
            type="button"
            onClick={() => {
              viewportRef.current?.optimize(optimizeRatio, optimizeProtectMask);
              setOptimizeOpen(false);
            }}
            className="w-full py-2 rounded-md ui-accent text-[12px] font-semibold cursor-pointer transition-colors touch-manipulation"
          >
            {t.applyOptimize}
          </button>
        </div>
      )}

      {/* Desktop Top-Right Utility Cluster (Undo/Redo, Wireframe, Grid, Ortho, Reset) */}
      <div className="hidden md:flex fixed top-16 right-5 z-20 flex-col items-end gap-2">
        <div className="flex items-center gap-1 p-1 rounded-lg ui-panel border">
          <button
            type="button"
            disabled={!history.canUndo}
            onClick={() => viewportRef.current?.undo()}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded-md ui-text-secondary hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!history.canRedo}
            onClick={() => viewportRef.current?.redo()}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded-md ui-text-secondary hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 ui-divider mx-0.5" />

          <button
            type="button"
            onClick={() => setShowWireframe((v) => !v)}
            title="Toggle wireframe (W)"
            aria-label="Toggle wireframe"
            className={`p-1.5 rounded-md cursor-pointer transition-colors ${
              showWireframe
                ? 'bg-[var(--bg-elevated-hover)] ui-text'
                : 'ui-text-secondary hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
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
                ? 'bg-[var(--bg-elevated-hover)] ui-text'
                : 'ui-text-secondary hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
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
              isOrtho ? 'ui-accent' : 'ui-chip'
            }`}
          >
            {isOrtho ? <Square className="w-3 h-3" /> : <Box className="w-3 h-3" />}
            <span>{isOrtho ? 'Ortho' : '3D'}</span>
          </button>

          <button
            type="button"
            onClick={() => viewportRef.current?.resetSculptView()}
            title="Reset camera (F)"
            aria-label="Reset camera"
            className="p-1.5 rounded-md ui-text-secondary hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Compact camera presets */}
        <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-md ui-panel border">
          {(
            [
              { id: 'front', label: t.front },
              { id: 'right', label: t.side },
              { id: 'top', label: t.top },
              { id: 'back', label: t.back },
              { id: 'perspective', label: t.iso },
            ] as { id: CameraPresetId; label: string }[]
          ).map((cam) => (
            <button
              key={cam.id}
              type="button"
              onClick={() => viewportRef.current?.setCameraPreset(cam.id)}
              className="px-2 py-1 rounded text-[11px] font-medium ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer whitespace-nowrap"
            >
              {cam.label}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Bottom Thumb Bar (replaces side rail, natural thumb zone) */}
      {!mobileSheetOpen && (
        <div
          aria-label="Touch shortcuts"
          className="md:hidden fixed left-2.5 right-2.5 z-20 flex items-center justify-between gap-1 p-1.5 rounded-2xl ui-panel border shadow-xl"
          style={{ bottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
        >
          <button
            type="button"
            onClick={() => setMobileSheetOpen(true)}
            aria-label={t.controlsTitle}
            aria-expanded={mobileSheetOpen}
            className="flex-1 min-w-[44px] min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-semibold ui-accent cursor-pointer touch-manipulation"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="truncate max-w-full px-0.5">{t.tools}</span>
          </button>

          <button
            type="button"
            onClick={() => setBrush((b) => ({ ...b, invert: !b.invert }))}
            aria-label="Toggle invert brush (Add / Carve)"
            className={`flex-1 min-w-[42px] min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-semibold cursor-pointer touch-manipulation ${
              brush.invert
                ? 'ui-chip-active border'
                : 'ui-text-secondary hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <ArrowUpDown className="w-4 h-4" />
            <span>{brush.invert ? t.carve : t.add}</span>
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
            className={`flex-1 min-w-[42px] min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-semibold cursor-pointer touch-manipulation ${
              mode === 'sculpt' && brush.sculptBrush === 'smooth'
                ? 'ui-chip-active border'
                : 'ui-text-secondary hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Waves className="w-4 h-4" />
            <span>{t.smooth}</span>
          </button>

          {/* Compact brush size stepper */}
          <div className="flex items-center rounded-xl bg-[var(--bg-elevated)] border ui-border px-0.5 min-h-[44px] shrink-0">
            <button
              type="button"
              onClick={() =>
                setBrush((b) => ({
                  ...b,
                  radius: Math.max(0.05, +(b.radius - 0.05).toFixed(2)),
                }))
              }
              aria-label="Decrease brush size"
              className="w-8 h-10 flex items-center justify-center ui-text-secondary cursor-pointer touch-manipulation"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono tabular-nums w-6 text-center ui-text font-semibold">
              {Math.round(brush.radius * 100)}
            </span>
            <button
              type="button"
              onClick={() =>
                setBrush((b) => ({
                  ...b,
                  radius: Math.min(0.85, +(b.radius + 0.05).toFixed(2)),
                }))
              }
              aria-label="Increase brush size"
              className="w-8 h-10 flex items-center justify-center ui-text-secondary cursor-pointer touch-manipulation"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const presets: { id: CameraPresetId; label: string }[] = [
                { id: 'front', label: t.front },
                { id: 'right', label: t.side },
                { id: 'top', label: t.top },
                { id: 'back', label: t.back },
                { id: 'perspective', label: '3D' },
              ];
              const next = (camIndex + 1) % presets.length;
              setCamIndex(next);
              viewportRef.current?.setCameraPreset(presets[next].id);
              notify(`${t.view}: ${presets[next].label}`);
            }}
            aria-label="Cycle camera angle"
            className="flex-1 min-w-[40px] min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-semibold ui-text-secondary hover:bg-[var(--bg-elevated)] cursor-pointer touch-manipulation"
          >
            <Camera className="w-4 h-4" />
            <span>{t.view}</span>
          </button>

          <button
            type="button"
            onClick={toggleOrtho}
            aria-label="Toggle orthographic projection"
            aria-pressed={isOrtho}
            className={`flex-1 min-w-[40px] min-h-[44px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9.5px] font-semibold cursor-pointer touch-manipulation ${
              isOrtho
                ? 'ui-chip-active border'
                : 'ui-text-secondary hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {isOrtho ? <Square className="w-4 h-4" /> : <Box className="w-4 h-4" />}
            <span>{isOrtho ? 'Ortho' : '3D'}</span>
          </button>
        </div>
      )}

      {/* Collapsible Left-Side Control Pane (Desktop) / Bottom Sheet (Mobile) */}
      <BottomDock
        mode={mode}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((v) => !v)}
        mobileOpen={mobileSheetOpen}
        onMobileClose={() => setMobileSheetOpen(false)}
        t={t}
        brush={brush}
        onBrushChange={(patch) => setBrush((prev) => ({ ...prev, ...patch }))}
        mask={mask}
        onMaskChange={(patch) => setMask((prev) => ({ ...prev, ...patch }))}
        onMaskAction={(action) => viewportRef.current?.maskAction(action)}
        clipTool={clipTool}
        onClipToolChange={setClipTool}
        clipPlane={clipPlane}
        onClipPlaneChange={(patch) => setClipPlane((prev) => ({ ...prev, ...patch }))}
        onApplyClipPlane={() => {
          const removed = viewportRef.current?.applyClipPlaneNow() ?? 0;
          if (removed > 0) {
            setClipPlane((prev) => ({ ...prev, previewCutaway: false }));
          }
        }}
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
        t={t}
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
          className={`fixed bottom-[calc(76px+env(safe-area-inset-bottom,0px))] md:bottom-auto md:top-16 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-24px)] text-center px-3.5 py-1.5 rounded-md text-[12px] font-medium border shadow-lg pointer-events-none ${
            toast.kind === 'error'
              ? 'bg-[#3b1e1c] border-[#e06c4d]/50 text-[#ffd7cf]'
              : 'ui-panel-solid'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
