'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Download, Palette } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import type { StudioMode } from '@/lib/sculpt/types';
import {
  THEME_OPTIONS,
  type I18nStrings,
  type LangId,
  type ThemeId,
} from '@/lib/sculpt/preferences';

interface TopBarProps {
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  onOpenExport: () => void;
  theme: ThemeId;
  onThemeChange: (theme: ThemeId) => void;
  lang: LangId;
  onLangChange: (lang: LangId) => void;
  t: I18nStrings;
}

export function TopBar({
  mode,
  onModeChange,
  onOpenExport,
  theme,
  onThemeChange,
  lang,
  onLangChange,
  t,
}: TopBarProps) {
  const [themeOpen, setThemeOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!themeOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setThemeOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [themeOpen]);

  const modeLinks: { id: StudioMode; label: string; key: string }[] = [
    { id: 'sculpt', label: t.modeSculpt, key: 'S' },
    { id: 'mask', label: t.modeMask, key: 'M' },
    { id: 'clip', label: t.modeClip, key: 'C' },
    { id: 'texture', label: t.modeTexture, key: 'T' },
  ];

  return (
    <header
      className="fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-1.5 sm:gap-5 px-2.5 sm:px-5 md:px-6 ui-panel border-b"
      style={{
        paddingTop: 'env(safe-area-inset-top, 0px)',
        height: 'calc(52px + env(safe-area-inset-top, 0px))',
      }}
    >
      {/* Zone 1: Brand icon + wordmark */}
      <button
        type="button"
        onClick={() => onModeChange('sculpt')}
        aria-label={t.brandFull}
        className="flex items-center gap-2 min-h-[38px] text-[14px] sm:text-[15px] font-semibold tracking-tight ui-text whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-2 rounded-sm touch-manipulation"
      >
        <Image
          src="/pwa-192x192.png"
          alt="Forma Sculpt"
          width={24}
          height={24}
          priority
          className="rounded-md shrink-0"
          referrerPolicy="no-referrer"
        />
        <span className="hidden min-[440px]:inline sm:hidden">{t.brandShort}</span>
        <span className="hidden sm:inline">{t.brandFull}</span>
      </button>

      {/* Zone 2: 4 concise single-line mode links */}
      <nav
        aria-label="Studio modes"
        className="flex items-center gap-0.5 sm:gap-2 min-w-0 overflow-x-auto no-scrollbar"
      >
        {modeLinks.map((item) => {
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={
                item.id === 'texture'
                  ? `${item.label} (${item.key})`
                  : `${item.label} (${item.key}) · Tab / Q / E`
              }
              onClick={() => onModeChange(item.id)}
              className={`relative flex items-center gap-1.5 min-h-[38px] sm:min-h-0 px-2 sm:px-3 py-1.5 text-[12px] sm:text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer rounded-md touch-manipulation focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
                active
                  ? 'ui-text bg-[var(--bg-elevated-hover)]'
                  : 'ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`hidden md:inline-flex items-center justify-center text-[9px] font-mono leading-none px-1 py-0.5 rounded border ${
                  active
                    ? 'border-[var(--accent)]/40 text-[var(--accent)] bg-[var(--bg-surface)]/70'
                    : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {item.key}
              </span>
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0.5 left-2.5 right-2.5 h-[2px] rounded-full bg-[var(--accent)]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Theme picker, Language toggle, PWA Install & Export CTA */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        {/* Theme palette picker */}
        <div ref={pickerRef} className="relative">
          <button
            type="button"
            onClick={() => setThemeOpen((v) => !v)}
            title={t.theme}
            aria-label={t.theme}
            aria-expanded={themeOpen}
            className={`flex items-center justify-center gap-1 min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 px-2 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer transition-colors touch-manipulation ${
              themeOpen ? 'ui-chip-active' : 'ui-chip'
            }`}
          >
            <Palette className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden lg:inline">{t.themes[theme]}</span>
          </button>

          {themeOpen && (
            <div
              role="menu"
              aria-label={t.theme}
              className="absolute right-0 mt-1.5 w-44 rounded-xl ui-panel-solid border shadow-xl p-1.5 z-50 flex flex-col gap-0.5"
            >
              {THEME_OPTIONS.map((opt) => {
                const active = opt.id === theme;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onThemeChange(opt.id);
                      setThemeOpen(false);
                    }}
                    className={`flex items-center gap-2.5 min-h-[38px] sm:min-h-0 px-2.5 py-2 sm:py-1.5 rounded-md text-[12px] font-medium cursor-pointer transition-colors text-left touch-manipulation ${
                      active
                        ? 'bg-[var(--bg-elevated-hover)] ui-text'
                        : 'ui-text-secondary hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border shrink-0"
                      style={{
                        backgroundColor: opt.swatch,
                        borderColor: opt.isLight ? 'rgba(15,23,42,0.28)' : 'rgba(255,255,255,0.35)',
                      }}
                    />
                    <span className="flex-1">{t.themes[opt.id]}</span>
                    {active && (
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--accent)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Language toggle (EN / TR) */}
        <button
          type="button"
          onClick={() => onLangChange(lang === 'en' ? 'tr' : 'en')}
          title={t.language}
          aria-label={t.language}
          className="flex items-center justify-center min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 px-2 py-1.5 rounded-md border ui-chip text-[11px] font-mono font-semibold uppercase cursor-pointer transition-colors whitespace-nowrap touch-manipulation"
        >
          {lang === 'en' ? 'TR' : 'EN'}
        </button>

        <div className="hidden sm:flex">
          <PWAInstallButton />
        </div>

        <button
          type="button"
          onClick={onOpenExport}
          aria-label={t.export}
          title={t.export}
          className="flex items-center justify-center gap-1.5 min-w-[38px] min-h-[36px] sm:min-w-0 sm:min-h-0 px-2.5 sm:px-4 py-1.5 text-[12px] sm:text-[13px] font-semibold ui-accent rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2"
        >
          <Download className="w-3.5 h-3.5 sm:hidden shrink-0" />
          <span className="hidden min-[520px]:inline">{t.export}</span>
        </button>
      </div>
    </header>
  );
}
