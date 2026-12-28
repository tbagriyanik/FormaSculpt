'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Download, Share, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const subscribeNoop = () => () => {};
const subscribeDisplayMode = (cb: () => void) => {
  const mql = window.matchMedia('(display-mode: standalone)');
  mql.addEventListener('change', cb);
  return () => mql.removeEventListener('change', cb);
};
const getIsStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (window.navigator as unknown as { standalone?: boolean }).standalone === true;
const getIsIOS = () => /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installedEvent, setInstalledEvent] = useState(false);

  const isStandalone = useSyncExternalStore(
    subscribeDisplayMode,
    getIsStandalone,
    () => false
  );
  const isIOS = useSyncExternalStore(subscribeNoop, getIsIOS, () => false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      setInstalledEvent(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstalledEvent(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled: isStandalone || installedEvent,
    isIOS,
    install,
  };
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="Install Forma Sculpt app"
        className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[12px] font-medium ui-chip border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
      >
        <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
        <span className="hidden sm:inline">Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Install on iPhone or iPad"
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium ui-chip border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
        >
          <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span className="hidden sm:inline">Install</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-xl ui-panel-solid border shadow-2xl p-5 flex flex-col gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2
                  id="ios-install-title"
                  className="text-[15px] font-semibold ui-text"
                >
                  Install Forma Sculpt
                </h2>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="p-1 rounded-md ui-text-muted hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] leading-relaxed ui-text-secondary">
                Add Forma Sculpt to your Home Screen for full-screen offline sculpting:
              </p>
              <ol className="text-[13px] leading-relaxed ui-text space-y-2 pl-4 list-decimal">
                <li>
                  Tap the <span className="inline-flex items-center gap-1 font-semibold"><Share className="w-3.5 h-3.5 inline text-[var(--accent)]" /> Share</span> button in Safari.
                </li>
                <li>
                  Scroll down and tap <span className="font-semibold">Add to Home Screen</span>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-1 w-full py-2 rounded-md ui-accent text-[13px] font-semibold cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
