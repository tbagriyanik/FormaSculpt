'use client';

import React from 'react';
import Image from 'next/image';
import { PWAInstallButton } from './PWAInstallButton';
import type { StudioMode } from '@/lib/sculpt/types';

interface TopBarProps {
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  onOpenExport: () => void;
}

const MODE_LINKS: { id: StudioMode; label: string; key: string }[] = [
  { id: 'sculpt', label: 'Sculpt', key: 'S' },
  { id: 'mask', label: 'Mask', key: 'M' },
  { id: 'clip', label: 'Clip', key: 'C' },
  { id: 'texture', label: 'Texture', key: 'T' },
];

export function TopBar({ mode, onModeChange, onOpenExport }: TopBarProps) {
  return (
    <header className="fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-2 sm:gap-8 h-13 px-3 sm:px-5 md:px-6 bg-[#181b21]/92 border-b border-white/[0.08]">
      {/* Zone 1: Brand icon + wordmark */}
      <button
        type="button"
        onClick={() => onModeChange('sculpt')}
        className="flex items-center gap-2 text-[14px] sm:text-[15px] font-semibold tracking-tight text-[#f3f5f7] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#e06c4d] focus-visible:outline-offset-4 rounded-sm touch-manipulation"
      >
        <Image
          src="/pwa-192x192.png"
          alt="Forma Sculpt"
          width={22}
          height={22}
          priority
          className="rounded-md shrink-0"
          referrerPolicy="no-referrer"
        />
        <span className="sm:hidden">Forma</span>
        <span className="hidden sm:inline">Forma Sculpt</span>
      </button>

      {/* Zone 2: 4 concise single-line mode links */}
      <nav
        aria-label="Studio modes"
        className="flex items-center gap-0.5 sm:gap-2 overflow-x-auto studio-scroll"
      >
        {MODE_LINKS.map((item) => {
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={`${item.label} mode (${item.key})`}
              onClick={() => onModeChange(item.id)}
              className={`relative px-2.5 sm:px-3 py-1.5 text-[12px] sm:text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer rounded-md touch-manipulation focus-visible:outline-2 focus-visible:outline-[#e06c4d] ${
                active
                  ? 'text-white bg-white/[0.09]'
                  : 'text-[#9aa0ab] hover:text-[#e6e9ee] hover:bg-white/[0.04]'
              }`}
            >
              {item.label}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-[#e06c4d]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Optional PWA Install + primary Export CTA */}
      <div className="flex items-center gap-1.5 shrink-0">
        <PWAInstallButton />
        <button
          type="button"
          onClick={onOpenExport}
          className="px-3.5 sm:px-4 py-1.5 text-[13px] font-semibold text-white bg-[#e06c4d] hover:bg-[#eb7e60] active:bg-[#d25e40] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
        >
          Export
        </button>
      </div>
    </header>
  );
}
