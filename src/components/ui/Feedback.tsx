import React from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Inbox,
  Info,
  X,
} from 'lucide-react';
import { AlertTone } from '../../lib/uiComponents.ts';
import { Button } from './Button.tsx';
import { Modal } from './Modal.tsx';

export interface AlertBannerProps {
  tone?: AlertTone;
  title?: React.ReactNode;
  children: React.ReactNode;
  onDismiss?: () => void;
  action?: React.ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<
  AlertTone,
  { wrapper: string; icon: React.FC<{ className?: string }> }
> = {
  info: {
    wrapper:
      'bg-violet-500/10 border-violet-500/30 text-violet-800 dark:text-violet-300',
    icon: Info,
  },
  success: {
    wrapper:
      'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300',
    icon: CheckCircle2,
  },
  warning: {
    wrapper:
      'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300',
    icon: AlertTriangle,
  },
  error: {
    wrapper:
      'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300',
    icon: AlertCircle,
  },
};

export const AlertBanner: React.FC<AlertBannerProps> = ({
  tone = 'info',
  title,
  children,
  onDismiss,
  action,
  className = '',
}) => {
  const config = ALERT_STYLES[tone];
  const Icon = config.icon;

  return (
    <div
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 ${config.wrapper} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-0.5 min-w-0">
          {title && <div className="font-semibold">{title}</div>}
          <div className="leading-relaxed break-words">{children}</div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {action}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="nx-touch-target min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded-lg opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};

export interface ToastNotificationProps {
  tone?: AlertTone;
  message: React.ReactNode;
  onClose?: () => void;
}

export const ToastNotification: React.FC<ToastNotificationProps> = ({
  tone = 'info',
  message,
  onClose,
}) => {
  const toastNode = (
    <div
      data-toast-portal="true"
      className="nx-toast-enter nx-safe-bottom fixed bottom-4 right-4 z-[100] max-w-sm w-[calc(100vw-2rem)] shadow-xl pointer-events-auto"
    >
      <AlertBanner tone={tone} onDismiss={onClose}>
        {message}
      </AlertBanner>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(toastNode, document.body);
  }
  return toastNode;
};

export interface SkeletonLoaderProps {
  rows?: number;
  className?: string;
}

export const SkeletonLoader: React.FC<SkeletonLoaderProps> = ({
  rows = 3,
  className = '',
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading content"
      className={`space-y-3 ${className}`}
    >
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="nx-skeleton h-12 w-full rounded-xl"
        />
      ))}
    </div>
  );
};

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
}) => {
  return (
    <div
      className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 text-center flex flex-col items-center justify-center space-y-3 ${className}`}
    >
      <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 dark:text-slate-500">
        {icon || <Inbox className="w-5 h-5" />}
      </div>
      <div className="space-y-1 max-w-md">
        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
          {title}
        </h4>
        {description && (
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
};

export interface ErrorStateProps {
  title?: React.ReactNode;
  message: React.ReactNode;
  onRetry?: () => void;
  className?: string;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Unable to load workspace data',
  message,
  onRetry,
  className = '',
}) => {
  return (
    <div
      role="alert"
      className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-red-500/30 p-6 text-center flex flex-col items-center justify-center space-y-3 ${className}`}
    >
      <AlertCircle className="w-8 h-8 text-red-500" />
      <div className="space-y-1 max-w-md">
        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
          {title}
        </h4>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {message}
        </p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
};

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: React.ReactNode;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        {description}
      </p>
    </Modal>
  );
};

export interface TooltipProps {
  content: React.ReactNode;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  children: React.ReactNode;
  className?: string;
}

const TOOLTIP_PLACEMENT_CLASSES: Record<NonNullable<TooltipProps['placement']>, string> = {
  top: 'bottom-full left-1/2 -translate-x-1/2 mb-1.5',
  bottom: 'top-full left-1/2 -translate-x-1/2 mt-1.5',
  left: 'right-full top-1/2 -translate-y-1/2 mr-1.5',
  right: 'left-full top-1/2 -translate-y-1/2 ml-1.5',
};

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  placement = 'top',
  children,
  className = '',
}) => {
  return (
    <span className={`relative inline-flex items-center group/nx-tooltip ${className}`}>
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none invisible opacity-0 group-hover/nx-tooltip:visible group-hover/nx-tooltip:opacity-100 group-focus-within/nx-tooltip:visible group-focus-within/nx-tooltip:opacity-100 transition-opacity duration-150 absolute z-50 ${TOOLTIP_PLACEMENT_CLASSES[placement]} px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap bg-slate-900 dark:bg-slate-800 text-white border border-slate-700/80 shadow-lg`}
      >
        {content}
      </span>
    </span>
  );
};

