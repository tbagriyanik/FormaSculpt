'use client';

import React, { useState } from 'react';
import { Camera, Download, FileCode, FileImage, X } from 'lucide-react';
import { estimateFileSize } from '@/lib/sculpt/io';
import type { ExportOptions, MeshStats } from '@/lib/sculpt/types';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  stats: MeshStats;
  onExport: (options: ExportOptions) => void;
  onExportTexturePNG: (filename: string) => void;
  onCaptureScreenshot: (filename: string) => void;
}

type ModalTab = 'obj' | 'stl' | 'blender';

export function ExportModal({
  open,
  onClose,
  stats,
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
      ? 'Download .blend Builder (.py)'
      : `Download .${activeFormat.toUpperCase()}`;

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[#1a1d24] border border-white/[0.12] shadow-[0_24px_64px_rgba(0,0,0,0.65)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div>
            <h2 id="export-modal-title" className="text-[15px] font-semibold text-white">
              Export 3D Model
            </h2>
            <p className="text-[12px] text-[#8d94a0] font-mono tabular-nums mt-0.5">
              {stats.triangles.toLocaleString()} tris · {stats.vertices.toLocaleString()} verts · ~{estSize}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1.5 rounded-md text-[#9aa0ab] hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex flex-col gap-4">
          {/* Format selector */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-white/[0.05] border border-white/[0.07]">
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
                    ? 'bg-[#e06c4d] text-white'
                    : 'text-[#a2a8b4] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Filename */}
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[#b8bec9]">File name</span>
            <div className="flex items-center rounded-md bg-[#121419] border border-white/[0.1] focus-within:border-[#e06c4d] px-3 py-2">
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="flex-1 bg-transparent text-[13px] text-white outline-none font-mono"
                placeholder="forma-sculpt"
              />
              <span className="text-[12px] text-[#7c8390] font-mono ml-2 whitespace-nowrap">
                {extLabel}
              </span>
            </div>
          </label>

          {/* Scale & dimensions readout */}
          {tab !== 'blender' && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#b8bec9]">Scale multiplier</span>
                <span className="text-[11px] font-mono tabular-nums text-[#8d94a0]">
                  {dimX} × {dimY} × {dimZ} mm
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {[1, 10, 25, 50, 100].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setScale(val)}
                    className={`flex-1 py-1.5 rounded-md text-[12px] font-mono tabular-nums cursor-pointer transition-colors ${
                      scale === val
                        ? 'bg-white/[0.16] text-white border border-white/[0.22]'
                        : 'bg-white/[0.04] text-[#9aa0ab] hover:text-white border border-transparent'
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
            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-white/[0.07]">
              {[
                { label: 'Vertex normals', checked: includeNormals, onChange: setIncludeNormals },
                { label: 'UV coordinates', checked: includeUVs, onChange: setIncludeUVs },
                { label: 'Vertex colors', checked: includeVertexColors, onChange: setIncludeVertexColors },
                { label: 'Include .MTL file', checked: includeMtl, onChange: setIncludeMtl },
              ].map((opt) => (
                <label
                  key={opt.label}
                  className="flex items-center gap-2 text-[12px] text-[#cfd4dc] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={(e) => opt.onChange(e.target.checked)}
                    className="accent-[#e06c4d] w-3.5 h-3.5 rounded"
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          )}

          {tab === 'stl' && (
            <div className="flex flex-col gap-2.5 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStlBinary(true)}
                  className={`flex-1 py-1.5 rounded-md text-[12px] font-medium cursor-pointer ${
                    stlBinary
                      ? 'bg-white/[0.14] text-white'
                      : 'bg-white/[0.04] text-[#9aa0ab] hover:text-white'
                  }`}
                >
                  Binary (Compact)
                </button>
                <button
                  type="button"
                  onClick={() => setStlBinary(false)}
                  className={`flex-1 py-1.5 rounded-md text-[12px] font-medium cursor-pointer ${
                    !stlBinary
                      ? 'bg-white/[0.14] text-white'
                      : 'bg-white/[0.04] text-[#9aa0ab] hover:text-white'
                  }`}
                >
                  ASCII (Readable)
                </button>
              </div>
              <label className="flex items-center gap-2 text-[12px] text-[#cfd4dc] cursor-pointer">
                <input
                  type="checkbox"
                  checked={zUp}
                  onChange={(e) => setZUp(e.target.checked)}
                  className="accent-[#e06c4d] w-3.5 h-3.5 rounded"
                />
                Orient Z-up for slicers (PrusaSlicer / Cura / Bambu)
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[#cfd4dc] cursor-pointer">
                <input
                  type="checkbox"
                  checked={placeOnPlate}
                  onChange={(e) => setPlaceOnPlate(e.target.checked)}
                  className="accent-[#e06c4d] w-3.5 h-3.5 rounded"
                />
                Place base flat on build plate (Z = 0)
              </label>
            </div>
          )}

          {tab === 'blender' && (
            <div className="flex flex-col gap-2.5 pt-2 border-t border-white/[0.07]">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setBlenderMode('glb')}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-[12px] font-medium cursor-pointer transition-colors ${
                    blenderMode === 'glb'
                      ? 'bg-white/[0.16] text-white border border-white/[0.22]'
                      : 'bg-white/[0.04] text-[#9aa0ab] hover:text-white border border-transparent'
                  }`}
                >
                  GLB Binary
                </button>
                <button
                  type="button"
                  onClick={() => setBlenderMode('blendPy')}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-[12px] font-medium cursor-pointer transition-colors ${
                    blenderMode === 'blendPy'
                      ? 'bg-white/[0.16] text-white border border-white/[0.22]'
                      : 'bg-white/[0.04] text-[#9aa0ab] hover:text-white border border-transparent'
                  }`}
                >
                  <FileCode className="w-3.5 h-3.5" /> .blend Script (.py)
                </button>
              </div>
              {blenderMode === 'glb' ? (
                <p className="text-[12px] leading-relaxed text-[#9aa0ab]">
                  Opens directly in Blender 2.8–4.x via File → Import → glTF 2.0 with geometry, normals, UVs, painted vertex colors, and PBR material intact.
                </p>
              ) : (
                <p className="text-[12px] leading-relaxed text-[#9aa0ab]">
                  Generates a native <span className="font-mono text-[#e6e9ee]">.blend</span> file matching your exact Blender version. Run{' '}
                  <span className="font-mono text-[#e6e9ee]">
                    blender --background --python {filename || defaultName}_to_blend.py
                  </span>{' '}
                  or open it in Blender’s Scripting workspace.
                </p>
              )}
            </div>
          )}

          {/* Secondary texture & snapshot exports */}
          <div className="flex items-center gap-2 pt-2 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={() => onExportTexturePNG(filename || defaultName)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] font-medium text-[#d5d9e0] cursor-pointer"
            >
              <FileImage className="w-3.5 h-3.5" /> Texture PNG
            </button>
            <button
              type="button"
              onClick={() => onCaptureScreenshot(filename || defaultName)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[12px] font-medium text-[#d5d9e0] cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" /> Render Shot
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-white/[0.08] bg-[#14171c]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[13px] font-medium text-[#b5bbc6] hover:text-white rounded-md cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white bg-[#e06c4d] hover:bg-[#eb7e60] rounded-md cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4" />
            {downloadLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
