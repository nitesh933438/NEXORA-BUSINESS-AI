import React from 'react';
import { ArrowUpRight, CheckCircle2, Clock, Lock, RotateCcw, Trash2 } from 'lucide-react';
import { Drawer } from '../../ui/Drawer.tsx';
import { Button } from '../../ui/Button.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';
import {
  formatNotificationFullTimestamp,
  formatNotificationRelativeTime,
  NotificationPriorityBadge,
  NotificationReadStatusBadge,
} from './NotificationHelpers.tsx';
import {
  NOTIFICATION_BACKEND_CAPABILITIES,
  validateNotificationDeepLink,
  type NotificationPermissions,
  type ParsedNotification,
} from '../../../lib/notificationsModule.ts';
import type { ModuleId } from '../../../types/nexora.ts';

interface NotificationDetailDrawerProps {
  notification: ParsedNotification | null;
  workspaceName: string;
  permissions: NotificationPermissions;
  onClose: () => void;
  onNavigateModule: (moduleId: ModuleId) => void;
  onToggleRead?: (notification: ParsedNotification) => Promise<void> | void;
  onDismiss?: (notification: ParsedNotification) => Promise<void> | void;
  isMutating?: boolean;
}

export const NotificationDetailDrawer: React.FC<NotificationDetailDrawerProps> = ({
  notification,
  workspaceName,
  permissions,
  onClose,
  onNavigateModule,
  onToggleRead,
  onDismiss,
  isMutating = false,
}) => {
  if (!notification) {
    return (
      <Drawer
        isOpen={false}
        onClose={onClose}
        ariaLabel="Notification details"
        title="Notification Details"
      >
        <div />
      </Drawer>
    );
  }

  const deepLink = validateNotificationDeepLink(notification, permissions);
  const isBroadcast = notification.scope === 'workspace';
  const canMutatePersonal =
    !isBroadcast && permissions.canView && Boolean(onToggleRead) && Boolean(onDismiss);

  return (
    <Drawer
      isOpen={Boolean(notification)}
      onClose={onClose}
      ariaLabel={`Notification details: ${notification.title}`}
      eyebrow={notification.categoryLabel}
      title={notification.title}
      badge={<NotificationReadStatusBadge isRead={notification.isRead} />}
      size="md"
    >
      <div className="space-y-6">
        {/* Full Message Body (rendered strictly as safe text, never raw HTML) */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Message</div>
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
            {notification.message}
          </div>
        </div>

        {/* Structured Metadata Grid */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Notification Metadata
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">Workspace</dt>
              <dd className="font-semibold text-slate-900 dark:text-white truncate">
                {workspaceName}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">Category</dt>
              <dd className="font-semibold text-slate-900 dark:text-white">
                {notification.categoryLabel}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">Recorded At</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                {formatNotificationFullTimestamp(notification.createdAt)}
              </dd>
              <dd className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{formatNotificationRelativeTime(notification.createdAt)}</span>
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">Recipient Scope</dt>
              <dd className="font-semibold text-slate-900 dark:text-white">
                {notification.scope === 'workspace'
                  ? 'Workspace-wide alert'
                  : 'Personal (your account)'}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">Priority</dt>
              <dd>
                {notification.priority ? (
                  <NotificationPriorityBadge priority={notification.priority} />
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">
                    Not stored in schema
                  </span>
                )}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1">
              <dt className="text-slate-500 dark:text-slate-400">Related Record</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-white truncate">
                {notification.relatedRecordLabel || 'Not linked'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Validated Deep-Link Navigation */}
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Related Destination
          </div>

          {deepLink.allowed && deepLink.targetModule ? (
            <Button
              variant="primary"
              fullWidth
              onClick={() => {
                onClose();
                onNavigateModule(deepLink.targetModule!);
              }}
            >
              <span>Open {deepLink.targetLabel}</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" />
            </Button>
          ) : (
            <AlertBanner tone="info" title="Navigation Unavailable">
              {deepLink.reason || 'No linked workspace module is available for this notification.'}
            </AlertBanner>
          )}
        </div>

        {/* Persisted Status Actions */}
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
            {isBroadcast ? (
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-violet-500 shrink-0" />
            )}
            <span>Notification State Actions</span>
          </div>

          {isBroadcast ? (
            <AlertBanner tone="info" title="Shared Workspace Broadcast">
              {NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.broadcastMutation}
            </AlertBanner>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Changes are persisted directly to your personal inbox in PostgreSQL.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Button
              variant="outline"
              disabled={!canMutatePersonal || isMutating}
              loading={isMutating}
              onClick={() => {
                if (canMutatePersonal && onToggleRead) {
                  void onToggleRead(notification);
                }
              }}
              title={
                isBroadcast
                  ? NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.broadcastMutation
                  : notification.isRead
                  ? 'Mark this personal notification as unread'
                  : 'Mark this personal notification as read'
              }
              fullWidth
            >
              {notification.isRead ? (
                <RotateCcw className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isBroadcast
                  ? 'Broadcast (Shared)'
                  : notification.isRead
                  ? 'Mark as Unread'
                  : 'Mark as Read'}
              </span>
            </Button>
            <Button
              variant="outline"
              disabled={!canMutatePersonal || isMutating}
              onClick={() => {
                if (canMutatePersonal && onDismiss) {
                  void onDismiss(notification);
                }
              }}
              title={
                isBroadcast
                  ? NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.broadcastMutation
                  : 'Dismiss and delete this personal notification'
              }
              fullWidth
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>{isBroadcast ? 'Dismiss (Shared)' : 'Dismiss Notification'}</span>
            </Button>
          </div>
        </div>
      </div>
    </Drawer>
  );
};
