import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Mail, RotateCcw, Save, Settings } from 'lucide-react';
import { Card, CardHeader, StatusBadge } from '../../ui/Card.tsx';
import { Button } from '../../ui/Button.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';
import {
  NOTIFICATION_BACKEND_CAPABILITIES,
  UNSUPPORTED_PREFERENCE_CONTROLS,
  type NotificationChannelKey,
  type RawNotificationPreferenceRecord,
  type ResolvedNotificationPreferenceRow,
} from '../../../lib/notificationsModule.ts';

export interface NotificationPreferenceUpdateItem {
  notificationType: string;
  channel: NotificationChannelKey;
  isEnabled: boolean;
}

interface NotificationPreferencesPanelProps {
  rows: ResolvedNotificationPreferenceRow[];
  persistedCount: number;
  unknownPersistedRows: RawNotificationPreferenceRecord[];
  workspaceName: string;
  userEmail: string;
  onSavePreferences?: (updates: NotificationPreferenceUpdateItem[]) => Promise<void>;
  saving?: boolean;
  saveError?: string | null;
  canSave?: boolean;
}

export const NotificationPreferencesPanel: React.FC<NotificationPreferencesPanelProps> = ({
  rows,
  persistedCount,
  unknownPersistedRows,
  workspaceName,
  userEmail,
  onSavePreferences,
  saving = false,
  saveError = null,
  canSave = true,
}) => {
  const [draftValues, setDraftValues] = useState<
    Record<string, { inAppEnabled: boolean; emailEnabled: boolean }>
  >(() => {
    const initial: Record<string, { inAppEnabled: boolean; emailEnabled: boolean }> = {};
    for (const row of rows) {
      initial[row.typeKey] = {
        inAppEnabled: row.inAppEnabled,
        emailEnabled: row.emailEnabled,
      };
    }
    return initial;
  });

  useEffect(() => {
    const next: Record<string, { inAppEnabled: boolean; emailEnabled: boolean }> = {};
    for (const row of rows) {
      next[row.typeKey] = {
        inAppEnabled: row.inAppEnabled,
        emailEnabled: row.emailEnabled,
      };
    }
    setDraftValues(next);
  }, [rows]);

  const dirtyUpdates = useMemo(() => {
    const changes: NotificationPreferenceUpdateItem[] = [];
    for (const row of rows) {
      const draft = draftValues[row.typeKey];
      if (!draft) continue;
      if (draft.inAppEnabled !== row.inAppEnabled) {
        changes.push({
          notificationType: row.typeKey,
          channel: 'in_app',
          isEnabled: draft.inAppEnabled,
        });
      }
      if (draft.emailEnabled !== row.emailEnabled) {
        changes.push({
          notificationType: row.typeKey,
          channel: 'email',
          isEnabled: draft.emailEnabled,
        });
      }
    }
    return changes;
  }, [rows, draftValues]);

  const hasUnsavedChanges = dirtyUpdates.length > 0;
  const interactiveEnabled = Boolean(onSavePreferences) && canSave;

  const toggleDraftChannel = (typeKey: string, channel: NotificationChannelKey) => {
    if (!interactiveEnabled || saving) return;
    setDraftValues((prev) => {
      const current = prev[typeKey] || { inAppEnabled: true, emailEnabled: false };
      return {
        ...prev,
        [typeKey]: {
          ...current,
          inAppEnabled: channel === 'in_app' ? !current.inAppEnabled : current.inAppEnabled,
          emailEnabled: channel === 'email' ? !current.emailEnabled : current.emailEnabled,
        },
      };
    });
  };

  const handleResetDraft = () => {
    if (saving) return;
    const reset: Record<string, { inAppEnabled: boolean; emailEnabled: boolean }> = {};
    for (const row of rows) {
      reset[row.typeKey] = {
        inAppEnabled: row.inAppEnabled,
        emailEnabled: row.emailEnabled,
      };
    }
    setDraftValues(reset);
  };

  const handleSave = async () => {
    if (!interactiveEnabled || saving || dirtyUpdates.length === 0 || !onSavePreferences) return;
    await onSavePreferences(dirtyUpdates);
  };

  return (
    <div className="space-y-6">
      <AlertBanner tone="info" title="Personal Notification Preferences">
        Preferences are scoped strictly to <span className="font-semibold">{userEmail}</span> in{' '}
        <span className="font-semibold">{workspaceName}</span> (
        <span className="font-mono tabular-nums">{persistedCount}</span> saved override
        {persistedCount === 1 ? '' : 's'}).{' '}
        {NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.emailDispatch}
      </AlertBanner>

      {saveError && (
        <AlertBanner tone="error" title="Unable to Save Preferences">
          {saveError}
        </AlertBanner>
      )}

      {/* Persisted Schema Channels Matrix (in_app & email) */}
      <Card className="space-y-4">
        <CardHeader
          title="Notification Types & Delivery Channels"
          subtitle="Verified notification_preferences schema channels (in_app and email). In-app preferences are evaluated immediately by workflow notifications."
          icon={<Settings className="w-4 h-4" />}
          actions={
            <StatusBadge tone={hasUnsavedChanges ? 'warning' : 'success'}>
              {hasUnsavedChanges ? `${dirtyUpdates.length} Unsaved` : 'Synced'}
            </StatusBadge>
          }
        />

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {rows.map((row) => {
            const draft = draftValues[row.typeKey] || {
              inAppEnabled: row.inAppEnabled,
              emailEnabled: row.emailEnabled,
            };

            return (
              <div
                key={row.typeKey}
                className="py-4 first:pt-1 last:pb-1 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {row.label}
                    </h3>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {row.typeKey}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {row.description}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {row.backendEnforcedInApp
                      ? 'Active in backend workflow notifications'
                      : 'Schema-supported key · persisted for upcoming workflow producers'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 shrink-0 lg:w-[360px]">
                  {/* In-App Channel Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.inAppEnabled}
                    aria-label={`${row.label} In-App notifications`}
                    disabled={!interactiveEnabled || saving}
                    onClick={() => toggleDraftChannel(row.typeKey, 'in_app')}
                    className={`p-3 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors ${
                      interactiveEnabled && !saving
                        ? 'cursor-pointer hover:border-violet-500/40'
                        : 'cursor-not-allowed opacity-70'
                    } ${
                      draft.inAppEnabled
                        ? 'bg-violet-500/[0.04] dark:bg-violet-500/[0.08] border-violet-300 dark:border-violet-800'
                        : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Bell className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          In-App
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {draft.inAppEnabled !== row.inAppEnabled
                            ? 'Modified'
                            : row.inAppPersisted
                            ? 'Saved'
                            : 'Default'}
                        </div>
                      </div>
                    </div>
                    <StatusBadge tone={draft.inAppEnabled ? 'success' : 'neutral'}>
                      {draft.inAppEnabled ? 'Enabled' : 'Disabled'}
                    </StatusBadge>
                  </button>

                  {/* Email Channel Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.emailEnabled}
                    aria-label={`${row.label} Email notifications`}
                    disabled={!interactiveEnabled || saving}
                    onClick={() => toggleDraftChannel(row.typeKey, 'email')}
                    className={`p-3 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors ${
                      interactiveEnabled && !saving
                        ? 'cursor-pointer hover:border-violet-500/40'
                        : 'cursor-not-allowed opacity-70'
                    } ${
                      draft.emailEnabled
                        ? 'bg-sky-500/[0.04] dark:bg-sky-500/[0.08] border-sky-300 dark:border-sky-800'
                        : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          Email
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {draft.emailEnabled !== row.emailEnabled
                            ? 'Modified'
                            : row.emailPersisted
                            ? 'Saved (no worker)'
                            : 'No dispatch worker'}
                        </div>
                      </div>
                    </div>
                    <StatusBadge tone={draft.emailEnabled ? 'info' : 'neutral'}>
                      {draft.emailEnabled ? 'Saved On' : 'Off'}
                    </StatusBadge>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {hasUnsavedChanges
              ? `You have ${dirtyUpdates.length} unsaved preference change${
                  dirtyUpdates.length === 1 ? '' : 's'
                }.`
              : 'All supported notification preferences are synchronized with PostgreSQL.'}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasUnsavedChanges && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleResetDraft}
                disabled={saving}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={handleSave}
              loading={saving}
              disabled={!interactiveEnabled || !hasUnsavedChanges || saving}
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Preferences</span>
            </Button>
          </div>
        </div>
      </Card>

      {/* Additional Custom Persisted Rows (if any unknown keys exist in DB) */}
      {unknownPersistedRows.length > 0 && (
        <Card className="space-y-3">
          <CardHeader
            title="Additional Persisted Preference Keys"
            subtitle="Custom or legacy preference rows stored for your account in PostgreSQL."
          />
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {unknownPersistedRows.map((pref, idx) => (
              <div
                key={`${pref.id ?? idx}-${pref.notificationType}-${pref.channel}`}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-medium text-slate-900 dark:text-white">
                    {String(pref.notificationType || 'unknown')}
                  </span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {String(pref.channel || 'unknown')}
                  </span>
                </div>
                <StatusBadge tone={pref.isEnabled ? 'success' : 'neutral'}>
                  {pref.isEnabled ? 'Enabled' : 'Disabled'}
                </StatusBadge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Unavailable Channels & Advanced Controls Disclosure */}
      <Card className="space-y-4">
        <CardHeader
          title="Unavailable Channel & Scheduling Controls"
          subtitle="These capabilities are not backed by current database columns or delivery workers and are not simulated locally."
        />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {UNSUPPORTED_PREFERENCE_CONTROLS.map((ctrl) => (
            <div
              key={ctrl.id}
              className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {ctrl.label}
                </span>
                <StatusBadge tone="neutral">Unavailable</StatusBadge>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {ctrl.reason}
              </p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};
