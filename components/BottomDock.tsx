'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Box,
  Brush,
  ChevronLeft,
  ChevronRight,
  Circle,
  Contrast,
  Crop,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal,
  FoldVertical,
  GripHorizontal,
  Hand,
  ImagePlus,
  Layers,
  Minus,
  PaintBucket,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Spline,
  SquareDashed,
  Sun,
  Trash2,
  Waves,
  X,
} from 'lucide-react';
import {
  MATERIAL_PRESETS,
  PAINT_SWATCHES,
  type BrushSettings,
  type BumpPatternId,
  type ClipAxis,
  type ClipPlaneState,
  type ClipToolId,
  type FalloffType,
  type LightingPresetId,
  type MaskSettings,
  type MaskToolId,
  type SculptBrushId,
  type StudioMode,
  type TextureSettings,
} from '@/lib/sculpt/types';
import type { I18nStrings } from '@/lib/sculpt/preferences';

interface BottomDockProps {
  mode: StudioMode;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
  t: I18nStrings;
  brush: BrushSettings;
  onBrushChange: (patch: Partial<BrushSettings>) => void;
  mask: MaskSettings;
  onMaskChange: (patch: Partial<MaskSettings>) => void;
  onMaskAction: (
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
  clipTool: ClipToolId;
  onClipToolChange: (tool: ClipToolId) => void;
  clipPlane: ClipPlaneState;
  onClipPlaneChange: (patch: Partial<ClipPlaneState>) => void;
  onApplyClipPlane: () => void;
  texture: TextureSettings;
  onTextureChange: (patch: Partial<TextureSettings>) => void;
  onFillPaint: (hex: string) => void;
  onClearPaint: () => void;
  onUploadTexture: (file: File) => void;
  onClearCustomTexture: () => void;
  lighting: LightingPresetId;
  onLightingChange: (preset: LightingPresetId) => void;
}

const SCULPT_BRUSHES: {
  id: SculptBrushId;
  keyHint: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'draw', keyHint: '1', icon: Brush },
  { id: 'clay', keyHint: '2', icon: Layers },
  { id: 'smooth', keyHint: '3', icon: Waves },
  { id: 'inflate', keyHint: '4', icon: Circle },
  { id: 'pinch', keyHint: '5', icon: FoldVertical },
  { id: 'crease', keyHint: '6', icon: Minus },
  { id: 'flatten', keyHint: '7', icon: ArrowDownToLine },
  { id: 'grab', keyHint: '8', icon: Hand },
];

const FALLOFF_IDS: FalloffType[] = ['smooth', 'sharp', 'sphere', 'flat'];

const BUMP_PATTERNS: { id: BumpPatternId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'clay', label: 'Clay' },
  { id: 'chisel', label: 'Chisel' },
  { id: 'stone', label: 'Stone' },
  { id: 'brushed', label: 'Brushed' },
  { id: 'hammered', label: 'Hammered' },
];

const LIGHTING_IDS: LightingPresetId[] = ['studio', 'warm', 'cool', 'dramatic'];

export function BottomDock({
  mode,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onMobileClose,
  t,
  brush,
  onBrushChange,
  mask,
  onMaskChange,
  onMaskAction,
  clipTool,
  onClipToolChange,
  clipPlane,
  onClipPlaneChange,
  onApplyClipPlane,
  texture,
  onTextureChange,
  onFillPaint,
  onClearPaint,
  onUploadTexture,
  onClearCustomTexture,
  lighting,
  onLightingChange,
}: BottomDockProps) {
  const texInputRef = useRef<HTMLInputElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const hasMoved = Math.abs(offset.x) > 1 || Math.abs(offset.y) > 1;

  const clampOffset = useCallback((x: number, y: number) => {
    const paneEl = paneRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const paneW = paneEl ? paneEl.offsetWidth : 256;
    const minX = -4;
    const maxX = Math.max(0, vw - paneW - 24);
    const minY = -72;
    const maxY = Math.max(0, vh - 190);
    return {
      x: Math.max(minX, Math.min(maxX, Math.round(x))),
      y: Math.max(minY, Math.min(maxY, Math.round(y))),
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      setOffset((prev) => {
        if (prev.x === 0 && prev.y === 0) return prev;
        return clampOffset(prev.x, prev.y);
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampOffset]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('[data-dock-reset]')) return;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
      moved: false,
    };
    suppressClickRef.current = false;

    const onMove = (ev: PointerEvent) => {
      const d = dragStateRef.current;
      if (!d || d.pointerId !== ev.pointerId) return;
      const dx = ev.clientX - d.startX;
      const dy = ev.clientY - d.startY;
      if (!d.moved && Math.hypot(dx, dy) >= 5) {
        d.moved = true;
        suppressClickRef.current = true;
        setIsDragging(true);
      }
      if (d.moved) {
        setOffset(clampOffset(d.originX + dx, d.originY + dy));
      }
    };

    const onUp = (ev: PointerEvent) => {
      const d = dragStateRef.current;
      if (!d || d.pointerId !== ev.pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragStateRef.current = null;
      if (d.moved) {
        setIsDragging(false);
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleToggleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onToggleCollapse();
  };

  const resetPosition = () => {
    setOffset({ x: 0, y: 0 });
  };

  const toggleSym = (axis: 'x' | 'y' | 'z') => {
    onBrushChange({
      symmetry: { ...brush.symmetry, [axis]: !brush.symmetry[axis] },
    });
  };

  const renderModeHint = () => {
    if (mode === 'sculpt') return t.hintSculpt;
    if (mode === 'mask') return mask.tool === 'boxMask' ? t.hintBoxMask : t.hintMask;
    if (mode === 'clip') {
      if (clipTool === 'clipLine') return t.hintClipLine;
      if (clipTool === 'clipSpline') return t.hintClipSpline;
      if (clipTool === 'clipBox') return t.hintClipBox;
      return t.hintClipPlane;
    }
    return t.hintTexture;
  };

  const handleDesktopOrMobileToggle = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      onMobileClose();
      return;
    }
    handleToggleClick();
  };

  return (
    <>
      {/* Desktop collapsed left-edge tab */}
      {collapsed && !hasMoved && (
        <div className="hidden md:block fixed left-3 top-[128px] z-30">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={false}
            title={`${t.showControls} (" / H)`}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg ui-panel border text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-elevated-hover)] touch-manipulation"
          >
            <ChevronRight className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>{t.showControls}</span>
          </button>
        </div>
      )}

      <aside
        ref={paneRef}
        aria-label={t.controlsTitle}
        className={`fixed z-30 flex flex-col ui-panel border overflow-hidden transition-transform duration-200 ${
          mobileOpen
            ? 'bottom-0 left-0 right-0 w-full max-h-[56dvh] rounded-t-2xl border-b-0'
            : 'hidden'
        } ${
          collapsed && !hasMoved
            ? 'md:hidden'
            : collapsed
              ? 'md:flex md:left-3 md:right-auto md:top-[128px] md:bottom-auto md:w-auto md:rounded-xl md:border-b'
              : 'md:flex md:left-3 md:right-auto md:top-[128px] md:bottom-3 md:w-[256px] md:max-h-[calc(100dvh-140px)] md:rounded-xl md:border-b'
        }`}
        style={{
          transform: hasMoved ? `translate(${offset.x}px, ${offset.y}px)` : undefined,
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          transition: isDragging
            ? 'none'
            : 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* Mobile drag indicator pill */}
        <div
          onClick={onMobileClose}
          className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 cursor-pointer"
          aria-hidden="true"
        >
          <span className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Draggable Header Bar (desktop drag, mobile tap to close) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onDoubleClick={resetPosition}
          title={`${t.controlsTitle} (" / H)`}
          className={`flex items-center justify-between gap-1 px-3.5 md:px-2 py-2 shrink-0 select-none ${
            collapsed ? 'md:border-b-0 border-b ui-border' : 'border-b ui-border'
          } ${isDragging ? 'md:cursor-grabbing' : 'md:cursor-grab'}`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <GripHorizontal className="hidden md:block w-3.5 h-3.5 ui-text-muted shrink-0" />
            <span className="text-[13px] md:text-[12px] font-semibold tracking-tight ui-text truncate">
              {t.controlsTitle}
            </span>
          </div>

          <div className="flex items-center gap-1 md:gap-0.5 shrink-0">
            {hasMoved && (
              <button
                type="button"
                data-dock-reset="true"
                onClick={resetPosition}
                aria-label="Reset controls position"
                title="Reset"
                className="hidden md:inline-flex p-1 rounded ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={handleDesktopOrMobileToggle}
              aria-expanded={mobileOpen || !collapsed}
              title={`${collapsed ? t.showControls : t.hideControls} (" / H)`}
              className="flex items-center gap-1 min-h-[34px] md:min-h-0 px-2.5 md:px-1.5 py-1 rounded-md text-[12px] md:text-[11px] font-medium ui-chip md:bg-transparent md:border-transparent md:ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer whitespace-nowrap touch-manipulation"
            >
              <X className="md:hidden w-3.5 h-3.5" />
              <span className="md:hidden">{t.hideControls}</span>
              {collapsed ? (
                <span className="hidden md:inline-flex items-center gap-1">
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{t.showControls}</span>
                </span>
              ) : (
                <span className="hidden md:inline-flex items-center gap-1">
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{t.hideControls}</span>
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Vertical Body */}
        <div
          className={`flex-1 overflow-y-auto overscroll-contain studio-scroll p-3.5 md:p-3 flex flex-col gap-3 ${
            collapsed ? 'md:hidden' : ''
          }`}
        >
          {/* === SCULPT MODE === */}
          {mode === 'sculpt' && (
            <>
              <div className="grid grid-cols-2 gap-1">
                {SCULPT_BRUSHES.map((b) => {
                  const Icon = b.icon;
                  const active = brush.sculptBrush === b.id;
                  const label = t.brushes[b.id] || b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onBrushChange({ sculptBrush: b.id })}
                      title={`${label} (${b.keyHint})`}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer transition-colors whitespace-nowrap truncate ${
                        active
                          ? 'ui-accent'
                          : 'border-transparent ui-text-secondary hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate flex-1 text-left">{label}</span>
                      <span
                        className={`text-[10px] font-mono ${
                          active ? 'text-white/75' : 'ui-text-muted opacity-70'
                        }`}
                      >
                        {b.keyHint}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="h-px ui-divider" />

              {/* Symmetry */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium ui-text-muted">
                  <FlipHorizontal className="w-3.5 h-3.5" />
                  <span>{t.symmetry}</span>
                </div>
                <div className="flex items-center gap-1">
                  {(['x', 'y', 'z'] as const).map((axis) => {
                    const on = brush.symmetry[axis];
                    return (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => toggleSym(axis)}
                        title={`${t.symmetry} ${axis.toUpperCase()}`}
                        className={`w-7 h-7 rounded-md border text-[11px] font-mono font-semibold uppercase transition-colors cursor-pointer ${
                          on
                            ? 'ui-chip-active'
                            : 'border-transparent ui-text-muted hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {axis}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="h-px ui-divider" />

              {/* Size & Strength */}
              <div className="flex flex-col gap-2.5">
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="ui-text-muted font-medium">{t.size}</span>
                    <span className="font-mono tabular-nums ui-text-secondary">
                      {Math.round(brush.radius * 100)}
                    </span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider w-full"
                    min={0.05}
                    max={0.85}
                    step={0.01}
                    value={brush.radius}
                    onChange={(e) => onBrushChange({ radius: parseFloat(e.target.value) })}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="ui-text-muted font-medium">{t.strength}</span>
                    <span className="font-mono tabular-nums ui-text-secondary">
                      {Math.round(brush.strength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider w-full"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={brush.strength}
                    onChange={(e) => onBrushChange({ strength: parseFloat(e.target.value) })}
                  />
                </label>
              </div>

              {/* Add / Carve segmented toggle */}
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md border ui-border bg-[var(--bg-elevated)]">
                <button
                  type="button"
                  onClick={() => onBrushChange({ invert: false })}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                    !brush.invert
                      ? 'ui-chip-active shadow-sm'
                      : 'ui-text-muted hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Plus className="w-3 h-3" /> {t.add}
                </button>
                <button
                  type="button"
                  onClick={() => onBrushChange({ invert: true })}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                    brush.invert
                      ? 'ui-chip-active shadow-sm'
                      : 'ui-text-muted hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Minus className="w-3 h-3" /> {t.carve}
                </button>
              </div>

              {/* Falloff */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium ui-text-muted">{t.falloff}</span>
                <div className="grid grid-cols-2 gap-1">
                  {FALLOFF_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onBrushChange({ falloff: id })}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                        brush.falloff === id
                          ? 'ui-chip-active'
                          : 'border-transparent ui-text-muted hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t.falloffs[id] || id}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* === MASK MODE === */}
          {mode === 'mask' && (
            <>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-medium ui-text-muted">{t.tools}</span>
                {(
                  [
                    { id: 'maskBrush', keyHint: '1', icon: Brush },
                    { id: 'unmaskBrush', keyHint: '2', icon: Eraser },
                    { id: 'boxMask', keyHint: '3', icon: SquareDashed },
                  ] as {
                    id: MaskToolId;
                    keyHint: string;
                    icon: React.ComponentType<{ className?: string }>;
                  }[]
                ).map((item) => {
                  const Icon = item.icon;
                  const active = mask.tool === item.id;
                  const label = t.maskTools[item.id] || item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onMaskChange({ tool: item.id })}
                      title={`${label} (${item.keyHint})`}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-md border text-[12px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'ui-accent'
                          : 'border-transparent ui-text-secondary hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="flex-1 text-left truncate">{label}</span>
                      <span
                        className={`text-[10px] font-mono ${
                          active ? 'text-white/75' : 'ui-text-muted opacity-70'
                        }`}
                      >
                        {item.keyHint}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="h-px ui-divider" />

              {/* Sliders */}
              <div className="flex flex-col gap-2.5">
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="ui-text-muted font-medium">{t.size}</span>
                    <span className="font-mono tabular-nums ui-text-secondary">
                      {Math.round(brush.radius * 100)}
                    </span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider w-full"
                    min={0.05}
                    max={0.85}
                    step={0.01}
                    value={brush.radius}
                    onChange={(e) => onBrushChange({ radius: parseFloat(e.target.value) })}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="ui-text-muted font-medium">{t.opacity}</span>
                    <span className="font-mono tabular-nums ui-text-secondary">
                      {Math.round(mask.strength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider w-full"
                    min={0.1}
                    max={1}
                    step={0.01}
                    value={mask.strength}
                    onChange={(e) => onMaskChange({ strength: parseFloat(e.target.value) })}
                  />
                </label>
              </div>

              <div className="h-px ui-divider" />

              {/* Mask Actions */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium ui-text-muted">{t.actions}</span>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => onMaskAction('invert')}
                    className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    <Contrast className="w-3 h-3" /> {t.invert}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('clear')}
                    className="px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    {t.clear}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('fill')}
                    className="px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    {t.fill}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('blur')}
                    className="px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    {t.blur}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('sharpen')}
                    className="col-span-2 px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    {t.sharpen}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('cavity')}
                    className="col-span-2 px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    {t.maskCreases}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('height')}
                    className="col-span-2 px-2 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    {t.maskBase}
                  </button>
                  <button
                    type="button"
                    onClick={() => onMaskAction('extrude')}
                    className="col-span-2 px-2 py-1.5 rounded-md border ui-chip-active text-[11px] font-semibold cursor-pointer"
                  >
                    {t.raiseRelief}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onMaskChange({ visible: !mask.visible })}
                  className="mt-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                >
                  {mask.visible ? (
                    <>
                      <Eye className="w-3.5 h-3.5" /> {t.hideMask}
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5" /> {t.showMask}
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {/* === CLIP MODE === */}
          {mode === 'clip' && (
            <>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-medium ui-text-muted">{t.tools}</span>
                {(
                  [
                    { id: 'clipLine', keyHint: '1', icon: Scissors },
                    { id: 'clipSpline', keyHint: '2', icon: Spline },
                    { id: 'clipBox', keyHint: '3', icon: Crop },
                    { id: 'clipPlane', keyHint: '4', icon: SlidersHorizontal },
                  ] as {
                    id: ClipToolId;
                    keyHint: string;
                    icon: React.ComponentType<{ className?: string }>;
                  }[]
                ).map((item) => {
                  const Icon = item.icon;
                  const active = clipTool === item.id;
                  const label = t.clipTools[item.id] || item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onClipToolChange(item.id);
                        onClipPlaneChange({ enabled: item.id === 'clipPlane' });
                      }}
                      title={`${label} (${item.keyHint})`}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-md border text-[12px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'ui-accent'
                          : 'border-transparent ui-text-secondary hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="flex-1 text-left truncate">{label}</span>
                      <span
                        className={`text-[10px] font-mono ${
                          active ? 'text-white/75' : 'ui-text-muted opacity-70'
                        }`}
                      >
                        {item.keyHint}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="h-px ui-divider" />

              {/* Symmetry toggles for Slice */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium ui-text-muted">
                  <FlipHorizontal className="w-3.5 h-3.5" />
                  <span>{t.symmetry}</span>
                </div>
                <div className="flex items-center gap-1">
                  {(['x', 'y', 'z'] as const).map((axis) => {
                    const on = brush.symmetry[axis];
                    return (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => toggleSym(axis)}
                        title={`${t.symmetry} ${axis.toUpperCase()}`}
                        className={`w-7 h-7 rounded-md border text-[11px] font-mono font-semibold uppercase transition-colors cursor-pointer ${
                          on
                            ? 'ui-chip-active'
                            : 'border-transparent ui-text-muted hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {axis}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="h-px ui-divider" />

              {/* Plane visibility & cutaway */}
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onClipPlaneChange({ enabled: !clipPlane.enabled })}
                  className={`px-2 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    clipPlane.enabled ? 'ui-chip-active' : 'ui-chip'
                  }`}
                >
                  {clipPlane.enabled ? t.planeVisible : t.showPlane}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onClipPlaneChange({
                      enabled: true,
                      previewCutaway: !clipPlane.previewCutaway,
                    })
                  }
                  className={`px-2 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    clipPlane.previewCutaway ? 'ui-chip-active' : 'ui-chip'
                  }`}
                >
                  {t.cutawayPreview}
                </button>
              </div>

              {/* Axis & Flip */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium ui-text-muted">{t.axis}</span>
                <div className="flex items-center p-0.5 rounded-md border ui-border bg-[var(--bg-elevated)]">
                  {(['x', 'y', 'z'] as ClipAxis[]).map((axis) => (
                    <button
                      key={axis}
                      type="button"
                      onClick={() =>
                        onClipPlaneChange({
                          axis,
                          enabled: true,
                          offset: axis === 'y' ? 0.55 : 0,
                        })
                      }
                      className={`px-2.5 py-1 rounded text-[11px] font-mono font-semibold uppercase cursor-pointer transition-colors ${
                        clipPlane.axis === axis
                          ? 'ui-chip-active'
                          : 'ui-text-muted hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {axis}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  onClipPlaneChange({ invert: !clipPlane.invert, enabled: true })
                }
                className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> {t.flipSide}
              </button>

              {/* Offset slider */}
              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="ui-text-muted font-medium">{t.offset}</span>
                  <span className="font-mono tabular-nums ui-text-secondary">
                    {clipPlane.offset.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider w-full"
                  min={clipPlane.axis === 'y' ? 0.05 : -1.2}
                  max={clipPlane.axis === 'y' ? 2.15 : 1.2}
                  step={0.01}
                  value={clipPlane.offset}
                  onChange={(e) =>
                    onClipPlaneChange({
                      enabled: true,
                      offset: parseFloat(e.target.value),
                    })
                  }
                />
              </label>

              <button
                type="button"
                onClick={onApplyClipPlane}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md ui-accent text-[12px] font-semibold cursor-pointer transition-colors"
              >
                <Box className="w-3.5 h-3.5" /> {t.applySlice}
              </button>
            </>
          )}

          {/* === TEXTURE & MATERIAL MODE === */}
          {mode === 'texture' && (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium ui-text-muted">{t.materials}</span>
                <div className="grid grid-cols-2 gap-1">
                  {MATERIAL_PRESETS.map((m, idx) => {
                    const active = texture.materialPreset === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onTextureChange({ materialPreset: m.id })}
                        title={`${m.label} (${idx + 1})`}
                        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors truncate ${
                          active
                            ? 'ui-chip-active'
                            : 'border-transparent ui-text-secondary hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0 border border-black/25"
                          style={{ backgroundColor: m.swatch }}
                        />
                        <span className="truncate">{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="h-px ui-divider" />

              {/* Lighting */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium ui-text-muted">
                  <Sun className="w-3.5 h-3.5" />
                  <span>{t.lighting}</span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {LIGHTING_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onLightingChange(id)}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                        lighting === id
                          ? 'ui-chip-active'
                          : 'border-transparent ui-text-muted hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t.lights[id] || id}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-px ui-divider" />

              {/* Vertex Paint */}
              <div className="flex flex-col gap-2">
                <span className="text-[11px] font-medium ui-text-muted">{t.paint}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="color"
                    aria-label={t.paint}
                    value={texture.paintColor}
                    onChange={(e) =>
                      onTextureChange({ paintColor: e.target.value, paintMode: 'brush' })
                    }
                    className="w-6 h-6 rounded cursor-pointer border ui-border bg-transparent p-0"
                  />
                  {PAINT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => onTextureChange({ paintColor: hex, paintMode: 'brush' })}
                      aria-label={hex}
                      className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${
                        texture.paintColor.toLowerCase() === hex.toLowerCase() &&
                        texture.paintMode === 'brush'
                          ? 'scale-110 ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-panel-solid)]'
                          : 'border border-black/25 hover:scale-110'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onTextureChange({
                        paintMode: texture.paintMode === 'erase' ? 'brush' : 'erase',
                      })
                    }
                    title={t.clear}
                    className={`flex items-center justify-center py-1.5 rounded-md border cursor-pointer transition-colors ${
                      texture.paintMode === 'erase' ? 'ui-accent' : 'ui-chip'
                    }`}
                  >
                    <Eraser className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onFillPaint(texture.paintColor)}
                    title={t.fill}
                    className="flex items-center justify-center py-1.5 rounded-md border ui-chip cursor-pointer"
                  >
                    <PaintBucket className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onClearPaint}
                    title={t.clear}
                    className="flex items-center justify-center py-1.5 rounded-md border ui-chip cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="h-px ui-divider" />

              {/* Surface grain & depth */}
              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium ui-text-muted">{t.bumpGrain}</span>
                  <select
                    aria-label={t.bumpGrain}
                    value={texture.bumpPattern}
                    onChange={(e) =>
                      onTextureChange({ bumpPattern: e.target.value as BumpPatternId })
                    }
                    className="rounded-md border ui-panel-solid px-2 py-1.5 text-[11px] ui-text cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                  >
                    {BUMP_PATTERNS.map((bp) => (
                      <option key={bp.id} value={bp.id}>
                        {bp.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="ui-text-muted font-medium">{t.depth}</span>
                    <span className="font-mono tabular-nums ui-text-secondary">
                      {Math.round(texture.bumpIntensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider w-full"
                    min={0}
                    max={1}
                    step={0.05}
                    value={texture.bumpIntensity}
                    onChange={(e) =>
                      onTextureChange({ bumpIntensity: parseFloat(e.target.value) })
                    }
                  />
                </label>

                <input
                  ref={texInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadTexture(f);
                    e.target.value = '';
                  }}
                />
                {texture.hasCustomTexture ? (
                  <button
                    type="button"
                    onClick={onClearCustomTexture}
                    className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border ui-chip-active text-[11px] cursor-pointer"
                  >
                    <span className="truncate">{texture.customTextureName || t.imageMap}</span>
                    <X className="w-3 h-3 shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => texInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border ui-chip text-[11px] font-medium cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" /> {t.imageMap}
                  </button>
                )}
              </div>
            </>
          )}

          {/* Mode hint footer */}
          <p className="mt-auto pt-2.5 border-t ui-border text-[10.5px] leading-relaxed ui-text-muted">
            {renderModeHint()}
          </p>
        </div>
      </aside>
    </>
  );
}
