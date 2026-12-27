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

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  size?: ModalSize;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

const SIZE_MAP: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-2xl',
};

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  icon,
  size = 'md',
  footer,
  children,
  className = '',
}) => {
  const titleId = useId();
  const overlayId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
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
      if (isCancelled || !dialogRef.current || !isTopmostOverlay(overlayId)) return;
      const autoFocusEl = dialogRef.current.querySelector<HTMLElement>('[autofocus]');
      if (autoFocusEl) {
        autoFocusEl.focus();
        return;
      }
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusable.length > 0) {
        focusable[0].focus();
      }
    }, 10);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !isTopmostOverlay(overlayId)) return;
      const focusableNodes = dialogRef.current
        ? Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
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

  const modalNode = (
    <div
      className={`nx-backdrop-enter fixed inset-0 ${zClass} bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 nx-safe-top nx-safe-bottom`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-overlay-id={overlayId}
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className={`nx-surface nx-modal-enter relative z-10 w-full ${SIZE_MAP[size]} max-h-[90dvh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden ${className}`}
      >
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 shrink-0 gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && (
              <span className="text-violet-600 dark:text-violet-400 shrink-0">
                {icon}
              </span>
            )}
            <div className="min-w-0">
              <h3
                id={titleId}
                className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate"
              >
                {title}
              </h3>
              {subtitle && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            title="Close modal"
            className="nx-touch-target -mr-1 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto flex-1">{children}</div>

        {footer && (
          <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};
