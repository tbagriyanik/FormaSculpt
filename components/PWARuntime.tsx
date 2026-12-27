'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { WifiOff } from 'lucide-react';

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};
const getIsOnline = () => navigator.onLine;

export function PWARuntime() {
  const isOnline = useSyncExternalStore(subscribeOnline, getIsOnline, () => true);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') {
      return;
    }

    if (process.env.NODE_ENV !== 'production') {
      // Unregister stale SW & caches in dev so rebuilt non-hashed chunks never clash with SSR HTML
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      if ('caches' in window) {
        caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((k) => k.startsWith('forma-sculpt-'))
                .map((k) => caches.delete(k))
            )
          )
          .catch(() => {});
      }
      return;
    }

    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore SW registration failure in restricted preview frames
    });
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md bg-[#3b2914] border border-[#e0a24d]/40 px-3 py-1.5 text-[12px] font-medium text-[#ffe2b3] shadow-lg pointer-events-none"
    >
      <WifiOff className="w-3.5 h-3.5" />
      Offline Mode — Using cached studio
    </div>
  );
}
