import React from 'react';
import { RefreshCw, WifiOff, X } from 'lucide-react';
import { usePWA } from '../../hooks/usePWA.ts';

/**
 * Global PWA operational banners:
 * 1. Offline connectivity notice when the browser loses network access.
 * 2. Controlled app-update notification when a new Service Worker version is ready.
 */
export const PWABanners: React.FC = () => {
  const { isOnline, updateAvailable, updateDismissed, applyUpdate, dismissUpdate } = usePWA();

  const showOffline = !isOnline;
  const showUpdate = updateAvailable && !updateDismissed;

  if (!showOffline && !showUpdate) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 z-[90] flex flex-col gap-2.5 sm:max-w-sm pointer-events-none nx-safe-bottom nx-safe-x"
    >
      {showOffline && (
        <div
          role="status"
          className="nx-toast-enter pointer-events-auto rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-amber-500/40 shadow-2xl px-4 py-3 flex items-start gap-3"
        >
          <span className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-300 inline-flex items-center justify-center shrink-0 mt-0.5">
            <WifiOff className="w-4 h-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-xs font-semibold text-white">You are offline</div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Live database sync and authenticated actions are paused until your connection returns.
            </p>
          </div>
        </div>
      )}

      {showUpdate && (
        <div
          role="status"
          className="nx-toast-enter pointer-events-auto rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-violet-500/40 shadow-2xl px-4 py-3 flex items-start gap-3"
        >
          <span className="w-8 h-8 rounded-lg bg-violet-600/15 text-violet-600 dark:text-violet-400 inline-flex items-center justify-center shrink-0 mt-0.5">
            <RefreshCw className="w-4 h-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Update available
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                A newer version of NEXORA BUSINESS AI is ready. Reload to apply the latest improvements.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={applyUpdate}
                className="min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Reload to Update
              </button>
              <button
                type="button"
                onClick={dismissUpdate}
                className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissUpdate}
            aria-label="Dismiss update notification"
            className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] -mr-1.5 -mt-1.5 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
