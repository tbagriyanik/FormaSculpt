'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Box,
  Brush,
  ChevronDown,
  ChevronUp,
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

interface BottomDockProps {
  mode: StudioMode;
  collapsed: boolean;
  onToggleCollapse: () => void;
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
  label: string;
  keyHint: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'draw', label: 'Draw', keyHint: '1', icon: Brush },
  { id: 'clay', label: 'Clay', keyHint: '2', icon: Layers },
  { id: 'smooth', label: 'Smooth', keyHint: '3', icon: Waves },
  { id: 'inflate', label: 'Inflate', keyHint: '4', icon: Circle },
  { id: 'pinch', label: 'Pinch', keyHint: '5', icon: FoldVertical },
  { id: 'crease', label: 'Crease', keyHint: '6', icon: Minus },
  { id: 'flatten', label: 'Flatten', keyHint: '7', icon: ArrowDownToLine },
  { id: 'grab', label: 'Grab', keyHint: '8', icon: Hand },
];

const FALLOFFS: { id: FalloffType; label: string }[] = [
  { id: 'smooth', label: 'Smooth' },
  { id: 'sharp', label: 'Sharp' },
  { id: 'sphere', label: 'Round' },
  { id: 'flat', label: 'Flat' },
];

const BUMP_PATTERNS: { id: BumpPatternId; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'clay', label: 'Clay' },
  { id: 'chisel', label: 'Chisel' },
  { id: 'stone', label: 'Stone' },
  { id: 'brushed', label: 'Brushed' },
  { id: 'hammered', label: 'Hammered' },
];

const LIGHTING_PRESETS: { id: LightingPresetId; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'dramatic', label: 'Rim' },
];

export function BottomDock({
  mode,
  collapsed,
  onToggleCollapse,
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
  const dockRef = useRef<HTMLDivElement>(null);
  const tabHandleRef = useRef<HTMLDivElement>(null);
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
    const tabEl = tabHandleRef.current;
    const dockEl = dockRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tabW = tabEl ? tabEl.offsetWidth : 160;
    const tabH = tabEl ? tabEl.offsetHeight : 32;
    const dockH = dockEl && !collapsed ? dockEl.offsetHeight : tabH;
    // Default anchor: bottom 16px, centered horizontally
    const maxX = Math.max(0, vw * 0.5 - tabW * 0.5 - 8);
    const minY = Math.min(0, -(vh - 16 - dockH - 58));
    const maxY = Math.max(0, 16 - 4);
    return {
      x: Math.max(-maxX, Math.min(maxX, Math.round(x))),
      y: Math.max(minY, Math.min(maxY, Math.round(y))),
    };
  }, [collapsed]);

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
    if (mode === 'sculpt') {
      return 'Drag on mesh to sculpt · Shift smooth · Alt invert · Drag sky to orbit';
    }
    if (mode === 'mask') {
      return mask.tool === 'boxMask'
        ? 'Drag rectangle to mask · Alt drag to clear region'
        : 'Paint mask to protect vertices · Alt drag to erase';
    }
    if (mode === 'clip') {
      if (clipTool === 'clipLine') return 'Drag a straight line to flat-slice · Alt flips side';
      if (clipTool === 'clipSpline') return 'Draw a smooth spline curve to slice · Alt flips side';
      if (clipTool === 'clipBox') return 'Drag a rectangle to trim front surface depth';
      return 'Position plane and click Apply Slice to flatten mesh base';
    }
    return 'Paint color on unmasked regions · Adjust material finish & bump grain';
  };

  const collapseShiftY = collapsed && !hasMoved ? 'calc(100% - 34px)' : '0px';

  return (
    <div
      ref={dockRef}
      className="fixed bottom-4 left-1/2 z-30 flex flex-col items-center w-[min(960px,95vw)] pointer-events-none"
      style={{
        transform: `translate(calc(-50% + ${offset.x}px), calc(${collapseShiftY} + ${offset.y}px))`,
        transition: isDragging
          ? 'none'
          : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* Draggable Collapse / Expand tab header */}
      <div
        ref={tabHandleRef}
        onPointerDown={handleHeaderPointerDown}
        onDoubleClick={resetPosition}
        title="Drag to move window · Double-click to reset position"
        className={`flex items-center mb-1 pointer-events-auto rounded-t-md bg-[#1a1d24]/95 border border-white/[0.12] shadow-[0_6px_20px_rgba(0,0,0,0.35)] touch-none select-none ${
          collapsed && hasMoved ? 'rounded-b-md' : 'border-b-0'
        } ${isDragging ? 'cursor-grabbing border-[#e06c4d]/60' : 'cursor-grab'}`}
      >
        <span
          aria-hidden="true"
          className="flex items-center pl-2.5 pr-1 py-1.5 text-[#7c8390] hover:text-[#c5cad3]"
        >
          <GripHorizontal className="w-3.5 h-3.5" />
        </span>

        <button
          type="button"
          onClick={handleToggleClick}
          className="flex items-center gap-1.5 pr-3 pl-1 py-1 text-[11px] font-medium text-[#c5cad3] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          aria-expanded={!collapsed}
          title='Toggle controls (" or H) · Drag tab to move'
        >
          {collapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Hide Controls
            </>
          )}
        </button>

        {hasMoved && (
          <button
            type="button"
            data-dock-reset="true"
            onClick={resetPosition}
            title="Reset window position"
            aria-label="Reset controls position"
            className="flex items-center justify-center pr-2 pl-1.5 py-1 border-l border-white/[0.08] text-[#8d94a0] hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Main Dock Surface — solid translucent rgba (no backdrop-blur over WebGL) */}
      <div
        className={`w-full rounded-xl bg-[#181b21]/95 border border-white/[0.1] shadow-[0_14px_40px_rgba(0,0,0,0.48)] px-4 py-3 ${
          collapsed && hasMoved
            ? 'hidden pointer-events-none'
            : collapsed
              ? 'pointer-events-none'
              : 'pointer-events-auto'
        }`}
      >
        {/* === SCULPT MODE === */}
        {mode === 'sculpt' && (
          <div className="flex flex-col gap-2.5">
            {/* Row 1: Brushes + Symmetry */}
            <div className="flex items-center justify-between gap-3 overflow-x-auto studio-scroll pb-0.5">
              <div className="flex items-center gap-1">
                {SCULPT_BRUSHES.map((b) => {
                  const Icon = b.icon;
                  const active = brush.sculptBrush === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onBrushChange({ sculptBrush: b.id })}
                      title={`${b.label} (${b.keyHint})`}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-[#e06c4d] text-white'
                          : 'text-[#c2c7d0] hover:text-white hover:bg-white/[0.07]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{b.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="h-5 w-px bg-white/[0.08] shrink-0" />

              {/* Symmetry toggles */}
              <div className="flex items-center gap-1 shrink-0">
                <FlipHorizontal className="w-3.5 h-3.5 text-[#8a909b] mr-1" />
                {(['x', 'y', 'z'] as const).map((axis) => {
                  const on = brush.symmetry[axis];
                  return (
                    <button
                      key={axis}
                      type="button"
                      onClick={() => toggleSym(axis)}
                      title={`Mirror across ${axis.toUpperCase()} axis`}
                      className={`w-7 h-7 rounded-md text-[11px] font-mono font-semibold uppercase transition-colors cursor-pointer ${
                        on
                          ? 'bg-white/[0.16] text-white border border-white/[0.22]'
                          : 'text-[#7e8490] hover:text-[#d0d4dc] hover:bg-white/[0.05] border border-transparent'
                      }`}
                    >
                      {axis}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 2: Size, Strength, Add/Sub, Falloff */}
            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center gap-5 flex-1 min-w-[260px]">
                <label className="flex items-center gap-2.5 flex-1 max-w-[200px]">
                  <span className="text-[12px] text-[#9aa0ab] whitespace-nowrap">Size</span>
                  <input
                    type="range"
                    className="studio-slider flex-1"
                    min={0.05}
                    max={0.85}
                    step={0.01}
                    value={brush.radius}
                    onChange={(e) => onBrushChange({ radius: parseFloat(e.target.value) })}
                  />
                  <span className="font-mono tabular-nums text-[11px] text-[#d5d9e0] w-8 text-right">
                    {Math.round(brush.radius * 100)}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 flex-1 max-w-[200px]">
                  <span className="text-[12px] text-[#9aa0ab] whitespace-nowrap">Strength</span>
                  <input
                    type="range"
                    className="studio-slider flex-1"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={brush.strength}
                    onChange={(e) => onBrushChange({ strength: parseFloat(e.target.value) })}
                  />
                  <span className="font-mono tabular-nums text-[11px] text-[#d5d9e0] w-8 text-right">
                    {Math.round(brush.strength * 100)}%
                  </span>
                </label>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {/* Add / Subtract segmented toggle */}
                <div className="flex items-center p-0.5 rounded-md bg-white/[0.05] border border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => onBrushChange({ invert: false })}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      !brush.invert ? 'bg-white/[0.15] text-white' : 'text-[#8c929e] hover:text-white'
                    }`}
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                  <button
                    type="button"
                    onClick={() => onBrushChange({ invert: true })}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      brush.invert ? 'bg-white/[0.15] text-white' : 'text-[#8c929e] hover:text-white'
                    }`}
                  >
                    <Minus className="w-3 h-3" /> Carve
                  </button>
                </div>

                {/* Falloff selector */}
                <div className="flex items-center gap-1">
                  {FALLOFFS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onBrushChange({ falloff: f.id })}
                      className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                        brush.falloff === f.id
                          ? 'text-white bg-white/[0.12]'
                          : 'text-[#8c929e] hover:text-[#dfe3e8]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* === MASK MODE === */}
        {mode === 'mask' && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3 overflow-x-auto studio-scroll pb-0.5">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'maskBrush', label: 'Paint Mask', icon: Brush },
                    { id: 'unmaskBrush', label: 'Erase Mask', icon: Eraser },
                    { id: 'boxMask', label: 'Box Mask', icon: SquareDashed },
                  ] as {
                    id: MaskToolId;
                    label: string;
                    icon: React.ComponentType<{ className?: string }>;
                  }[]
                ).map((t) => {
                  const Icon = t.icon;
                  const active = mask.tool === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onMaskChange({ tool: t.id })}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#e06c4d] text-white'
                          : 'text-[#c2c7d0] hover:text-white hover:bg-white/[0.07]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="h-5 w-px bg-white/[0.08] shrink-0" />

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onMaskAction('invert')}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[12px] text-[#c2c7d0] hover:text-white hover:bg-white/[0.07] cursor-pointer whitespace-nowrap"
                >
                  <Contrast className="w-3.5 h-3.5" /> Invert
                </button>
                <button
                  type="button"
                  onClick={() => onMaskAction('clear')}
                  className="px-2.5 py-1.5 rounded-md text-[12px] text-[#c2c7d0] hover:text-white hover:bg-white/[0.07] cursor-pointer whitespace-nowrap"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => onMaskAction('fill')}
                  className="px-2.5 py-1.5 rounded-md text-[12px] text-[#c2c7d0] hover:text-white hover:bg-white/[0.07] cursor-pointer whitespace-nowrap"
                >
                  Fill
                </button>
                <button
                  type="button"
                  onClick={() => onMaskAction('blur')}
                  className="px-2.5 py-1.5 rounded-md text-[12px] text-[#c2c7d0] hover:text-white hover:bg-white/[0.07] cursor-pointer whitespace-nowrap"
                >
                  Blur
                </button>
                <button
                  type="button"
                  onClick={() => onMaskAction('sharpen')}
                  className="px-2.5 py-1.5 rounded-md text-[12px] text-[#c2c7d0] hover:text-white hover:bg-white/[0.07] cursor-pointer whitespace-nowrap"
                >
                  Sharpen
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center gap-5 flex-1 min-w-[240px]">
                <label className="flex items-center gap-2.5 flex-1 max-w-[190px]">
                  <span className="text-[12px] text-[#9aa0ab] whitespace-nowrap">Size</span>
                  <input
                    type="range"
                    className="studio-slider flex-1"
                    min={0.05}
                    max={0.85}
                    step={0.01}
                    value={brush.radius}
                    onChange={(e) => onBrushChange({ radius: parseFloat(e.target.value) })}
                  />
                  <span className="font-mono tabular-nums text-[11px] text-[#d5d9e0] w-8 text-right">
                    {Math.round(brush.radius * 100)}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 flex-1 max-w-[190px]">
                  <span className="text-[12px] text-[#9aa0ab] whitespace-nowrap">Opacity</span>
                  <input
                    type="range"
                    className="studio-slider flex-1"
                    min={0.1}
                    max={1}
                    step={0.01}
                    value={mask.strength}
                    onChange={(e) => onMaskChange({ strength: parseFloat(e.target.value) })}
                  />
                  <span className="font-mono tabular-nums text-[11px] text-[#d5d9e0] w-8 text-right">
                    {Math.round(mask.strength * 100)}%
                  </span>
                </label>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onMaskAction('cavity')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.06] text-[#d8dce3] hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
                >
                  Mask Creases
                </button>
                <button
                  type="button"
                  onClick={() => onMaskAction('height')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.06] text-[#d8dce3] hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
                >
                  Mask Base
                </button>
                <button
                  type="button"
                  onClick={() => onMaskAction('extrude')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.12] text-white hover:bg-white/[0.2] cursor-pointer whitespace-nowrap"
                >
                  Raise Relief
                </button>
                <button
                  type="button"
                  onClick={() => onMaskChange({ visible: !mask.visible })}
                  title={mask.visible ? 'Hide mask tint' : 'Show mask tint'}
                  className="flex items-center justify-center w-7 h-7 rounded-md bg-white/[0.06] text-[#c2c7d0] hover:text-white hover:bg-white/[0.12] cursor-pointer"
                >
                  {mask.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* === CLIP MODE === */}
        {mode === 'clip' && (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'clipLine', label: 'Flat Slice', icon: Scissors },
                    { id: 'clipSpline', label: 'Spline Slice', icon: Spline },
                    { id: 'clipBox', label: 'Trim Box', icon: Crop },
                    { id: 'clipPlane', label: 'Slice Plane', icon: SlidersHorizontal },
                  ] as {
                    id: ClipToolId;
                    label: string;
                    icon: React.ComponentType<{ className?: string }>;
                  }[]
                ).map((t) => {
                  const Icon = t.icon;
                  const active = clipTool === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onClipToolChange(t.id);
                        onClipPlaneChange({ enabled: t.id === 'clipPlane' });
                      }}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#e06c4d] text-white'
                          : 'text-[#c2c7d0] hover:text-white hover:bg-white/[0.07]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Symmetry toggles for Slice */}
                <div className="flex items-center gap-1 pr-2 border-r border-white/[0.08]">
                  <FlipHorizontal className="w-3.5 h-3.5 text-[#8a909b] mr-0.5" />
                  {(['x', 'y', 'z'] as const).map((axis) => {
                    const on = brush.symmetry[axis];
                    return (
                      <button
                        key={axis}
                        type="button"
                        onClick={() => toggleSym(axis)}
                        title={`Mirror slice across ${axis.toUpperCase()} axis`}
                        className={`w-6 h-6 rounded text-[11px] font-mono font-semibold uppercase transition-colors cursor-pointer ${
                          on
                            ? 'bg-white/[0.16] text-white border border-white/[0.22]'
                            : 'text-[#7e8490] hover:text-[#d0d4dc] hover:bg-white/[0.05] border border-transparent'
                        }`}
                      >
                        {axis}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onClipPlaneChange({
                      enabled: !clipPlane.enabled,
                      ...(clipTool !== 'clipPlane' ? {} : {}),
                    })
                  }
                  className={`px-2.5 py-1.5 rounded-md text-[12px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    clipPlane.enabled
                      ? 'bg-white/[0.15] text-white'
                      : 'text-[#9aa0ab] hover:text-white bg-white/[0.04]'
                  }`}
                >
                  {clipPlane.enabled ? 'Plane Visible' : 'Show Plane'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onClipPlaneChange({
                      enabled: true,
                      previewCutaway: !clipPlane.previewCutaway,
                    })
                  }
                  className={`px-2.5 py-1.5 rounded-md text-[12px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    clipPlane.previewCutaway
                      ? 'bg-white/[0.15] text-white'
                      : 'text-[#9aa0ab] hover:text-white bg-white/[0.04]'
                  }`}
                >
                  Cutaway Preview
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center gap-3">
                <span className="text-[12px] text-[#9aa0ab]">Axis</span>
                <div className="flex items-center p-0.5 rounded-md bg-white/[0.05] border border-white/[0.07]">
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
                      className={`px-3 py-1 rounded text-[11px] font-mono font-semibold uppercase cursor-pointer transition-colors ${
                        clipPlane.axis === axis
                          ? 'bg-white/[0.16] text-white'
                          : 'text-[#8a909b] hover:text-white'
                      }`}
                    >
                      {axis}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onClipPlaneChange({ invert: !clipPlane.invert, enabled: true })
                  }
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.06] text-[#d8dce3] hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" /> Flip Side
                </button>
              </div>

              <label className="flex items-center gap-2.5 flex-1 max-w-[260px]">
                <span className="text-[12px] text-[#9aa0ab] whitespace-nowrap">Offset</span>
                <input
                  type="range"
                  className="studio-slider flex-1"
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
                <span className="font-mono tabular-nums text-[11px] text-[#d5d9e0] w-10 text-right">
                  {clipPlane.offset.toFixed(2)}
                </span>
              </label>

              <button
                type="button"
                onClick={onApplyClipPlane}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#e06c4d] hover:bg-[#eb7e60] text-[12px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Box className="w-3.5 h-3.5" /> Apply Slice
              </button>
            </div>
          </div>
        )}

        {/* === TEXTURE & MATERIAL MODE === */}
        {mode === 'texture' && (
          <div className="flex flex-col gap-2.5">
            {/* Row 1: Material finishes + Lighting */}
            <div className="flex items-center justify-between gap-4 overflow-x-auto studio-scroll pb-0.5">
              <div className="flex items-center gap-1.5">
                {MATERIAL_PRESETS.map((m) => {
                  const active = texture.materialPreset === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onTextureChange({ materialPreset: m.id })}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-white/[0.15] text-white border border-white/[0.22]'
                          : 'text-[#b5bbc6] hover:text-white hover:bg-white/[0.06] border border-transparent'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full shrink-0 border border-white/25"
                        style={{ backgroundColor: m.swatch }}
                      />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="h-5 w-px bg-white/[0.08] shrink-0" />

              <div className="flex items-center gap-1 shrink-0">
                <Sun className="w-3.5 h-3.5 text-[#8a909b] mr-1" />
                {LIGHTING_PRESETS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => onLightingChange(l.id)}
                    className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                      lighting === l.id
                        ? 'bg-white/[0.14] text-white'
                        : 'text-[#8c929e] hover:text-white'
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Row 2: Vertex Paint + Surface Bump + Custom Texture Upload */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-2 border-t border-white/[0.07]">
              {/* Paint swatches */}
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="Custom paint color"
                  value={texture.paintColor}
                  onChange={(e) =>
                    onTextureChange({ paintColor: e.target.value, paintMode: 'brush' })
                  }
                  className="w-6 h-6 rounded cursor-pointer border border-white/20 bg-transparent p-0"
                />
                {PAINT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => onTextureChange({ paintColor: hex, paintMode: 'brush' })}
                    aria-label={`Select paint color ${hex}`}
                    className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${
                      texture.paintColor.toLowerCase() === hex.toLowerCase() &&
                      texture.paintMode === 'brush'
                        ? 'scale-115 ring-2 ring-[#e06c4d] ring-offset-1 ring-offset-[#181b21]'
                        : 'border border-white/20 hover:scale-110'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <button
                  type="button"
                  onClick={() =>
                    onTextureChange({
                      paintMode: texture.paintMode === 'erase' ? 'brush' : 'erase',
                    })
                  }
                  title="Erase paint back to base finish"
                  className={`ml-1 p-1.5 rounded-md cursor-pointer transition-colors ${
                    texture.paintMode === 'erase'
                      ? 'bg-[#e06c4d] text-white'
                      : 'text-[#9aa0ab] hover:text-white bg-white/[0.05]'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onFillPaint(texture.paintColor)}
                  title="Fill unmasked mesh with selected color"
                  className="p-1.5 rounded-md text-[#9aa0ab] hover:text-white bg-white/[0.05] cursor-pointer"
                >
                  <PaintBucket className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onClearPaint}
                  title="Clear painted colors"
                  className="p-1.5 rounded-md text-[#9aa0ab] hover:text-white bg-white/[0.05] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Bump pattern & scale */}
              <div className="flex items-center gap-2 shrink-0">
                <select
                  aria-label="Surface bump grain"
                  value={texture.bumpPattern}
                  onChange={(e) =>
                    onTextureChange({ bumpPattern: e.target.value as BumpPatternId })
                  }
                  className="bg-[#232730] border border-white/[0.1] rounded-md px-2 py-1 text-[11px] text-[#e6e9ee] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#e06c4d]"
                >
                  {BUMP_PATTERNS.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      Grain: {bp.label}
                    </option>
                  ))}
                </select>

                <label className="flex items-center gap-1.5 w-24">
                  <span className="text-[11px] text-[#9aa0ab]">Depth</span>
                  <input
                    type="range"
                    className="studio-slider flex-1"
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
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] bg-white/[0.1] text-white hover:bg-white/[0.18] cursor-pointer max-w-[140px]"
                    title="Remove custom image texture"
                  >
                    <span className="truncate">{texture.customTextureName || 'Texture'}</span>
                    <X className="w-3 h-3 shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => texInputRef.current?.click()}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/[0.06] text-[#d5d9e0] hover:bg-white/[0.14] cursor-pointer whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5" /> Image Map
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Quiet 1-line helper prose */}
        <p className="text-[11px] text-[#7c8390] mt-2 pt-1.5 border-t border-white/[0.05] text-center truncate">
          {renderModeHint()}
        </p>
      </div>
    </div>
  );
}
