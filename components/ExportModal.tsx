'use client';

import React, { useState } from 'react';
import { Camera, Download, FileCode, FileImage, X } from 'lucide-react';
import { estimateFileSize } from '@/lib/sculpt/io';
import type { ExportOptions, MeshStats } from '@/lib/sculpt/types';
import type { I18nStrings } from '@/lib/sculpt/preferences';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  stats: MeshStats;
  t: I18nStrings;
  onExport: (options: ExportOptions) => void;
  onExportTexturePNG: (filename: string) => void;
  onCaptureScreenshot: (filename: string) => void;
}

type ModalTab = 'obj' | 'stl' | 'blender';

export function ExportModal({
  open,
  onClose,
  stats,
  t,
  onExport,
  onExportTexturePNG,
  onCaptureScreenshot,
}: ExportModalProps) {
  const defaultName =
    stats.meshName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'forma-sculpt';

  const [tab, setTab] = useState<ModalTab>('obj');
  const [blenderMode, setBlenderMode] = useState<'glb' | 'blendPy'>('glb');
  const [filename, setFilename] = useState(defaultName);
  const [scale, setScale] = useState(50);
  const [zUp, setZUp] = useState(true);
  const [placeOnPlate, setPlaceOnPlate] = useState(true);
  const [includeNormals, setIncludeNormals] = useState(true);
  const [includeUVs, setIncludeUVs] = useState(true);
  const [includeVertexColors, setIncludeVertexColors] = useState(true);
  const [includeMtl, setIncludeMtl] = useState(true);
  const [stlBinary, setStlBinary] = useState(true);

  if (!open) return null;

  const activeFormat: ExportOptions['format'] =
    tab === 'blender' ? blenderMode : tab;

  const estSize = estimateFileSize(
    stats.triangles,
    stats.vertices,
    activeFormat,
    stlBinary,
    includeNormals,
    includeUVs,
    includeVertexColors
  );

  const dimX = (stats.bounds.x * scale).toFixed(1);
  const dimY = ((tab === 'stl' && zUp ? stats.bounds.z : stats.bounds.y) * scale).toFixed(1);
  const dimZ = ((tab === 'stl' && zUp ? stats.bounds.y : stats.bounds.z) * scale).toFixed(1);

  const extLabel =
    activeFormat === 'blendPy' ? '_to_blend.py' : `.${activeFormat}`;

  const downloadLabel =
    activeFormat === 'blendPy'
      ? `${t.export} .blend (.py)`
      : `${t.export} .${activeFormat.toUpperCase()}`;

  const handleDownload = () => {
    onExport({
      format: activeFormat,
      filename: filename.trim() || defaultName,
      scale: tab === 'blender' && scale === 50 ? 1 : scale,
      zUp: tab === 'stl' ? zUp : false,
      placeOnPlate,
      includeNormals,
      includeUVs,
      includeVertexColors,
      includeMtl,
      stlBinary,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-xl ui-panel-solid border-t sm:border shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile sheet drag bar */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 sm:py-4 border-b ui-border shrink-0">
          <div className="min-w-0">
            <h2 id="export-modal-title" className="text-[15px] font-semibold ui-text truncate">
              {t.exportTitle}
            </h2>
            <p className="text-[11.5px] sm:text-[12px] ui-text-muted font-mono tabular-nums mt-0.5 truncate">
              {stats.triangles.toLocaleString()} {t.tris} · {stats.vertices.toLocaleString()} verts · ~{estSize}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 rounded-md ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer touch-manipulation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 flex flex-col gap-4 overflow-y-auto studio-scroll flex-1">
          {/* Format selector */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--bg-elevated)] border ui-border">
            {(
              [
                { id: 'obj', label: 'OBJ' },
                { id: 'stl', label: 'STL' },
                { id: 'blender', label: 'Blender' },
              ] as { id: ModalTab; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`py-2 text-[13px] font-semibold rounded-md cursor-pointer transition-colors ${
                  tab === item.id
                    ? 'ui-accent'
                    : 'ui-text-secondary hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Filename */}
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium ui-text-secondary">{t.fileName}</span>
            <div className="flex items-center rounded-md bg-[var(--bg-elevated)] border ui-border focus-within:border-[var(--accent)] px-3 py-2">
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="flex-1 bg-transparent text-[13px] ui-text outline-none font-mono"
                placeholder="forma-sculpt"
              />
              <span className="text-[12px] ui-text-muted font-mono ml-2 whitespace-nowrap">
                {extLabel}
              </span>
            </div>
          </label>

          {/* Scale & dimensions readout */}
          {tab !== 'blender' && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium ui-text-secondary">
                  {t.scaleMultiplier}
                </span>
                <span className="text-[11px] font-mono tabular-nums ui-text-muted">
                  {dimX} × {dimY} × {dimZ} mm
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {[1, 10, 25, 50, 100].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setScale(val)}
                    className={`flex-1 py-1.5 rounded-md border text-[12px] font-mono tabular-nums cursor-pointer transition-colors ${
                      scale === val ? 'ui-chip-active' : 'ui-chip border-transparent'
                    }`}
                  >
                    {val}×
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Format-specific options */}
          {tab === 'obj' && (
            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t ui-border">
              {[
                { label: 'Vertex normals', checked: includeNormals, onChange: setIncludeNormals },
                { label: 'UV coordinates', checked: includeUVs, onChange: setIncludeUVs },
                { label: 'Vertex colors', checked: includeVertexColors, onChange: setIncludeVertexColors },
                { label: 'Include .MTL file', checked: includeMtl, onChange: setIncludeMtl },
              ].map((opt) => (
                <label
                  key={opt.label}
                  className="flex items-center gap-2 text-[12px] ui-text-secondary cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={(e) => opt.onChange(e.target.checked)}
                    className="accent-[var(--accent)] w-3.5 h-3.5 rounded"
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          )}

          {tab === 'stl' && (
            <div className="flex flex-col gap-2.5 pt-2 border-t ui-border">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStlBinary(true)}
                  className={`flex-1 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer ${
                    stlBinary ? 'ui-chip-active' : 'ui-chip border-transparent'
                  }`}
                >
                  Binary (Compact)
                </button>
                <button
                  type="button"
                  onClick={() => setStlBinary(false)}
                  className={`flex-1 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer ${
                    !stlBinary ? 'ui-chip-active' : 'ui-chip border-transparent'
                  }`}
                >
                  ASCII (Readable)
                </button>
              </div>
              <label className="flex items-center gap-2 text-[12px] ui-text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={zUp}
                  onChange={(e) => setZUp(e.target.checked)}
                  className="accent-[var(--accent)] w-3.5 h-3.5 rounded"
                />
                Orient Z-up for slicers (PrusaSlicer / Cura / Bambu)
              </label>
              <label className="flex items-center gap-2 text-[12px] ui-text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={placeOnPlate}
                  onChange={(e) => setPlaceOnPlate(e.target.checked)}
                  className="accent-[var(--accent)] w-3.5 h-3.5 rounded"
                />
                Place base flat on build plate (Z = 0)
              </label>
            </div>
          )}

          {tab === 'blender' && (
            <div className="flex flex-col gap-2.5 pt-2 border-t ui-border">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setBlenderMode('glb')}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-md border text-[12px] font-medium cursor-pointer transition-colors ${
                    blenderMode === 'glb' ? 'ui-chip-active' : 'ui-chip border-transparent'
                  }`}
                >
                  GLB Binary
                </button>
                <button
                  type="button"
                  onClick={() => setBlenderMode('blendPy')}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-md border text-[12px] font-medium cursor-pointer transition-colors ${
                    blenderMode === 'blendPy' ? 'ui-chip-active' : 'ui-chip border-transparent'
                  }`}
                >
                  <FileCode className="w-3.5 h-3.5" /> .blend Script (.py)
                </button>
              </div>
              {blenderMode === 'glb' ? (
                <p className="text-[12px] leading-relaxed ui-text-muted">
                  Opens directly in Blender 2.8–4.x via File → Import → glTF 2.0 with geometry, normals, UVs, painted vertex colors, and PBR material intact.
                </p>
              ) : (
                <p className="text-[12px] leading-relaxed ui-text-muted">
                  Generates a native <span className="font-mono ui-text">.blend</span> file matching your exact Blender version. Run{' '}
                  <span className="font-mono ui-text">
                    blender --background --python {filename || defaultName}_to_blend.py
                  </span>{' '}
                  or open it in Blender’s Scripting workspace.
                </p>
              )}
            </div>
          )}

          {/* Secondary texture & snapshot exports */}
          <div className="flex items-center gap-2 pt-2 border-t ui-border">
            <button
              type="button"
              onClick={() => onExportTexturePNG(filename || defaultName)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md border ui-chip text-[12px] font-medium cursor-pointer"
            >
              <FileImage className="w-3.5 h-3.5" /> {t.texturePng}
            </button>
            <button
              type="button"
              onClick={() => onCaptureScreenshot(filename || defaultName)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md border ui-chip text-[12px] font-medium cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" /> {t.renderShot}
            </button>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 px-4 sm:px-5 py-3.5 border-t ui-border bg-[var(--bg-elevated)] shrink-0"
          style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom, 0px))' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] sm:min-h-0 px-4 py-2 text-[13px] font-medium ui-text-secondary hover:text-[var(--text-primary)] rounded-md cursor-pointer touch-manipulation"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="flex-1 sm:flex-none min-h-[42px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2 text-[13px] font-semibold ui-accent rounded-md cursor-pointer transition-colors touch-manipulation"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span className="truncate">{downloadLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
