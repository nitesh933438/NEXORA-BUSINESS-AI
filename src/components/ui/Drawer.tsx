import React, { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { handleDialogKeyDown } from '../../lib/appShell.ts';
import {
  getOverlayServerSnapshot,
  getOverlaySnapshot,
  getOverlayZIndexClass,
  isTopmostOverlay,
  registerOverlay,
  subscribeOverlayStack,
  updateOverlayHandler,
} from '../../lib/overlayManager.ts';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type DrawerSize = 'md' | 'lg' | 'xl';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel: string;
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  badge?: React.ReactNode;
  headerActions?: React.ReactNode;
  closeLabel?: string;
  size?: DrawerSize;
  children: React.ReactNode;
}

const DRAWER_SIZE_MAP: Record<DrawerSize, string> = {
  md: 'max-w-lg',
  lg: 'max-w-xl',
  xl: 'max-w-3xl',
};

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  ariaLabel,
  eyebrow,
  title,
  badge,
  headerActions,
  closeLabel = 'Close drawer',
  size = 'lg',
  children,
}) => {
  const titleId = useId();
  const overlayId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useSyncExternalStore(
    subscribeOverlayStack,
    getOverlaySnapshot,
    getOverlayServerSnapshot
  );

  useEffect(() => {
    if (!isOpen) return;

    if (typeof document !== 'undefined') {
      previousActiveElementRef.current = (document.activeElement as HTMLElement) || null;
    }

    const stableClose = () => onCloseRef.current();
    const unregister = registerOverlay(overlayId, stableClose);

    let isCancelled = false;
    const focusTimer = window.setTimeout(() => {
      if (isCancelled || !panelRef.current || !isTopmostOverlay(overlayId)) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusable.length > 0) {
        focusable[0].focus();
      }
    }, 10);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !isTopmostOverlay(overlayId)) return;
      const focusableNodes = panelRef.current
        ? Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        : [];
      handleDialogKeyDown(event, {
        isOpen: true,
        onClose: stableClose,
        focusableElements: focusableNodes,
        activeElement: (document.activeElement as HTMLElement) || null,
      });
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      isCancelled = true;
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      unregister();
      const prevEl = previousActiveElementRef.current;
      if (prevEl && typeof prevEl.focus === 'function' && prevEl.isConnected) {
        prevEl.focus();
      }
    };
  }, [isOpen, overlayId]);

  useEffect(() => {
    if (!isOpen) return;
    updateOverlayHandler(overlayId, () => onCloseRef.current());
  }, [isOpen, overlayId, onClose]);

  if (!isOpen) return null;

  const zClass = getOverlayZIndexClass(overlayId);

  const drawerNode = (
    <div
      className={`nx-backdrop-enter fixed inset-0 ${zClass} flex items-center justify-end bg-black/60 backdrop-blur-xs`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={titleId}
      data-overlay-id={overlayId}
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        className={`nx-surface nx-drawer-right-enter nx-safe-top nx-safe-bottom relative z-10 w-full ${DRAWER_SIZE_MAP[size]} h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl`}
      >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            {eyebrow && (
              <div className="text-xs font-medium text-violet-600 dark:text-violet-400">
                {eyebrow}
              </div>
            )}
            <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
              <h2
                id={titleId}
                className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white truncate"
              >
                {title}
              </h2>
              {badge}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              title={closeLabel}
              className="nx-touch-target inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-6">{children}</div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(drawerNode, document.body);
  }
  return drawerNode;
};
