import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Save, Settings, ShieldCheck } from 'lucide-react';
import type {
  LaunchChecklistCategory,
  PlatformSettingsPayload,
  SystemHealthStatus,
} from '../../../types/platform.ts';
import {
  formatAdminDateTime,
  normalizeSystemHealthDiagnostics,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Input,
  SkeletonLoader,
  StatusBadge,
  Switch,
} from '../../ui/index.ts';

export interface SuperAdminDiagnosticsPanelProps {
  health: SystemHealthStatus | null;
  settings: PlatformSettingsPayload | null;
  checklist: LaunchChecklistCategory[];
  loading: boolean;
  onSaveSettings: (nextSettings: PlatformSettingsPayload) => Promise<void>;
}

export const SuperAdminDiagnosticsPanel: React.FC<SuperAdminDiagnosticsPanelProps> = ({
  health,
  settings,
  checklist,
  loading,
  onSaveSettings,
}) => {
  const [subView, setSubView] = useState<'health' | 'settings' | 'checklist'>('health');
  const [draftSettings, setDraftSettings] = useState<PlatformSettingsPayload | null>(settings);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

  const services = normalizeSystemHealthDiagnostics(health);

  const handleConfirmSettingsSave = async () => {
    if (!draftSettings || saving) return;
    setSaving(true);
    try {
      await onSaveSettings(draftSettings);
      setConfirmSaveOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={subView === 'health' ? 'primary' : 'secondary'}
          size="sm"
          leftIcon={<Cpu className="w-3.5 h-3.5" />}
          onClick={() => setSubView('health')}
        >
          Live Service Diagnostics
        </Button>
        <Button
          variant={subView === 'settings' ? 'primary' : 'secondary'}
          size="sm"
          leftIcon={<Settings className="w-3.5 h-3.5" />}
          onClick={() => setSubView('settings')}
        >
          Platform Settings
        </Button>
        <Button
          variant={subView === 'checklist' ? 'primary' : 'secondary'}
          size="sm"
          leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
          onClick={() => setSubView('checklist')}
        >
          Launch Readiness Checklist
        </Button>
      </div>

      {/* 1. LIVE DIAGNOSTICS */}
      {subView === 'health' && (
        <div className="space-y-5">
          {loading && !health ? (
            <SkeletonLoader rows={4} />
          ) : !health ? (
            <EmptyState
              icon={<Cpu className="w-5 h-5" />}
              title="System Diagnostics Unavailable"
              description="Unable to load /api/super-admin/platform/health. No synthetic status is displayed."
            />
          ) : (
            <>
              <Card>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        Backend Diagnostics Snapshot
                      </h3>
                      <StatusBadge
                        tone={
                          health.status === 'healthy'
                            ? 'success'
                            : health.status === 'degraded'
                              ? 'warning'
                              : 'error'
                        }
                      >
                        {health.status.toUpperCase()}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Captured: {formatAdminDateTime(health.timestamp)} · Env: {health.environment}{' '}
                      · Engine: {health.version}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Source: GET /api/super-admin/platform/health
                  </span>
                </div>
              </Card>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {services.map((svc) => (
                  <Card key={svc.id} className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {svc.label}
                      </span>
                      <StatusBadge tone={svc.tone}>{svc.statusLabel}</StatusBadge>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      {svc.metrics.map((m) => (
                        <div
                          key={`${svc.id}-${m.label}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="text-slate-500 dark:text-slate-400">{m.label}</span>
                          <span className="font-mono text-slate-900 dark:text-white tabular-nums text-right">
                            {m.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. PLATFORM SETTINGS */}
      {subView === 'settings' && (
        <div className="space-y-5">
          {loading && !draftSettings ? (
            <SkeletonLoader rows={5} />
          ) : !draftSettings ? (
            <EmptyState
              icon={<Settings className="w-5 h-5" />}
              title="Platform Settings Unavailable"
              description="Unable to load /api/super-admin/platform/settings."
            />
          ) : (
            <>
              <Card>
                <CardHeader
                  title="General Platform Defaults"
                  subtitle="Persisted in platform_settings via POST /api/super-admin/platform/settings."
                  icon={<Settings className="w-4 h-4" />}
                />
                <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Platform Name"
                    value={draftSettings.general.platformName}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        general: { ...draftSettings.general, platformName: e.target.value },
                      })
                    }
                  />
                  <Input
                    label="Support Email"
                    type="email"
                    value={draftSettings.general.supportEmail}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        general: { ...draftSettings.general, supportEmail: e.target.value },
                      })
                    }
                  />
                  <Input
                    label="Default Trial Days"
                    type="number"
                    min="0"
                    max="365"
                    value={String(draftSettings.general.defaultTrialDays)}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        general: {
                          ...draftSettings.general,
                          defaultTrialDays: Math.max(0, parseInt(e.target.value, 10) || 0),
                        },
                      })
                    }
                    mono
                  />
                  <Input
                    label="Default Base Currency"
                    value={draftSettings.general.defaultCurrency}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        general: {
                          ...draftSettings.general,
                          defaultCurrency: e.target.value.toUpperCase().slice(0, 6),
                        },
                      })
                    }
                    mono
                  />
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Platform Feature Flags & Billing Defaults"
                  subtitle="Changes affect all tenants after confirmation and are logged to security audit logs."
                  icon={<ShieldCheck className="w-4 h-4" />}
                />
                <div className="pt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Switch
                    checked={draftSettings.featureFlags.enableAiAssistant}
                    onChange={(checked) =>
                      setDraftSettings({
                        ...draftSettings,
                        featureFlags: {
                          ...draftSettings.featureFlags,
                          enableAiAssistant: checked,
                        },
                      })
                    }
                    label="Gemini AI Assistant"
                    description="Enable AI assistant workflows across eligible workspaces."
                  />
                  <Switch
                    checked={draftSettings.featureFlags.enableVisualAutomations}
                    onChange={(checked) =>
                      setDraftSettings({
                        ...draftSettings,
                        featureFlags: {
                          ...draftSettings.featureFlags,
                          enableVisualAutomations: checked,
                        },
                      })
                    }
                    label="Visual Automation Engine"
                    description="Enable trigger queue and background workflow execution."
                  />
                  <Switch
                    checked={draftSettings.featureFlags.enableWhatsAppMarketing}
                    onChange={(checked) =>
                      setDraftSettings({
                        ...draftSettings,
                        featureFlags: {
                          ...draftSettings.featureFlags,
                          enableWhatsAppMarketing: checked,
                        },
                      })
                    }
                    label="WhatsApp Cloud Messaging"
                    description="Enable Meta Cloud API messaging workflows."
                  />
                  <Switch
                    checked={draftSettings.featureFlags.enableSelfServeUpgrade}
                    onChange={(checked) =>
                      setDraftSettings({
                        ...draftSettings,
                        featureFlags: {
                          ...draftSettings.featureFlags,
                          enableSelfServeUpgrade: checked,
                        },
                      })
                    }
                    label="Self-Serve Plan Checkout"
                    description="Allow workspace owners to initiate subscription upgrades."
                  />
                </div>

                <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Overdue Grace Period (Days)"
                    type="number"
                    min="0"
                    max="90"
                    value={String(draftSettings.subscriptions.gracePeriodDays)}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        subscriptions: {
                          ...draftSettings.subscriptions,
                          gracePeriodDays: Math.max(0, parseInt(e.target.value, 10) || 0),
                        },
                      })
                    }
                    mono
                  />
                  <Input
                    label="Standard SaaS GST Rate (%)"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={String(draftSettings.subscriptions.defaultGstRate)}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        subscriptions: {
                          ...draftSettings.subscriptions,
                          defaultGstRate: Math.max(0, parseFloat(e.target.value) || 0),
                        },
                      })
                    }
                    mono
                  />
                </div>

                <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Save className="w-3.5 h-3.5" />}
                    onClick={() => setConfirmSaveOpen(true)}
                    loading={saving}
                  >
                    Save Platform Settings
                  </Button>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {/* 3. LAUNCH READINESS CHECKLIST */}
      {subView === 'checklist' && (
        <div className="space-y-4">
          <AlertBanner tone="info" title="Server-Evaluated Readiness Checks">
            Generated dynamically from GET /api/super-admin/platform/launch-checklist without exposing
            environment secrets or credentials.
          </AlertBanner>

          {loading && checklist.length === 0 ? (
            <SkeletonLoader rows={4} />
          ) : checklist.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="w-5 h-5" />}
              title="No Checklist Data Loaded"
              description="Use Refresh to fetch server readiness evaluation categories."
            />
          ) : (
            checklist.map((category) => (
              <Card key={category.category}>
                <CardHeader title={category.category} icon={<ShieldCheck className="w-4 h-4" />} />
                <div className="pt-3 divide-y divide-slate-200 dark:divide-slate-800">
                  {category.items.map((item) => {
                    const tone =
                      item.status === 'passed'
                        ? 'success'
                        : item.status === 'failed'
                          ? 'error'
                          : item.status === 'pending'
                            ? 'warning'
                            : 'neutral';
                    return (
                      <div
                        key={item.id}
                        className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {item.description}
                          </div>
                          {item.details && (
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {item.details}
                            </div>
                          )}
                          {item.actionRequired && (
                            <div className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                              Action Required: {item.actionRequired}
                            </div>
                          )}
                        </div>
                        <StatusBadge tone={tone} className="shrink-0">
                          {item.status.replace('_', ' ').toUpperCase()}
                        </StatusBadge>
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmSaveOpen}
        onClose={() => !saving && setConfirmSaveOpen(false)}
        onConfirm={() => void handleConfirmSettingsSave()}
        title="Publish Platform Settings?"
        description="These global platform settings apply across all NEXORA tenants and are recorded in the immutable security audit log."
        confirmLabel="Publish Settings"
        cancelLabel="Cancel"
        loading={saving}
      />
    </div>
  );
};
