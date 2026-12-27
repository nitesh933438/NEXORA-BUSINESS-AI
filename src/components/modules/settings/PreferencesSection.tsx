import React from 'react';
import { Bell, Globe, LayoutPanelLeft, Monitor, SlidersHorizontal } from 'lucide-react';
import { ModuleId, Organization } from '../../../types/nexora.ts';
import { ResolvedTheme, ThemePreference } from '../../../lib/theme.ts';
import {
  resolvePreferencesCatalog,
  ProfileSettingsPermissions,
} from '../../../lib/profileSettingsModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  StatusBadge,
  Switch,
  ThemeModeSelector,
  PWAInstallButton,
} from '../../ui/index.ts';

export interface PreferencesSectionProps {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onChangeTheme: (theme: ThemePreference) => void;
  sidebarCollapsed: boolean;
  onToggleSidebarCollapsed: (collapsed: boolean) => void;
  activeOrg: Organization | null;
  notificationPreferencesCount: number;
  permissions: ProfileSettingsPermissions;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const PreferencesSection: React.FC<PreferencesSectionProps> = ({
  theme,
  resolvedTheme,
  onChangeTheme,
  sidebarCollapsed,
  onToggleSidebarCollapsed,
  activeOrg,
  notificationPreferencesCount,
  permissions,
  onNavigateModule,
}) => {
  const catalog = resolvePreferencesCatalog({
    theme,
    resolvedTheme,
    sidebarCollapsed,
    activeOrg,
    notificationPreferencesCount,
  });

  const unavailableItems = catalog.filter((item) => item.scope === 'unavailable');

  return (
    <div className="space-y-5 min-w-0">
      {/* Local Device Preferences */}
      <Card>
        <CardHeader
          title="Device Display Preferences"
          subtitle="Applied immediately in this browser and stored locally on this device."
          icon={<Monitor className="w-4 h-4" />}
          actions={<StatusBadge tone="info">Saved on this device</StatusBadge>}
        />

        <div className="pt-4 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Appearance Theme
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Choose Light, Dark, or follow your operating system preference.
              </p>
            </div>
            <ThemeModeSelector
              theme={theme}
              resolvedTheme={resolvedTheme}
              onChange={onChangeTheme}
              showActiveStatus
            />
          </div>

          <div className="flex flex-col gap-2">
            <Switch
              checked={sidebarCollapsed}
              onChange={onToggleSidebarCollapsed}
              label="Compact Desktop Sidebar"
              description="Prefer a collapsed icon rail on desktop screens (stored in localStorage for this browser only)."
            />
          </div>

          <PWAInstallButton variant="card" />

          <AlertBanner tone="info">
            Device preferences are stored in browser local storage and do not synchronize across other browsers or devices.
          </AlertBanner>
        </div>
      </Card>

      {/* Cross-Module Read-Only Notification Preferences */}
      <Card>
        <CardHeader
          title="Notification Preferences"
          subtitle="Notification delivery rules are managed inside the Notification Center."
          icon={<Bell className="w-4 h-4" />}
          actions={<StatusBadge tone="neutral">Read-Only Summary</StatusBadge>}
        />

        <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Active Workspace Notification Rules
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {notificationPreferencesCount > 0
                ? `${notificationPreferencesCount} workspace notification preference rule${notificationPreferencesCount === 1 ? '' : 's'} loaded from PostgreSQL.`
                : 'Default workspace notification routing is active.'}
            </p>
          </div>

          {permissions.canViewNotifications && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Bell className="w-3.5 h-3.5" />}
              onClick={() => onNavigateModule('notifications')}
              className="shrink-0"
            >
              Open Notification Center
            </Button>
          )}
        </div>
      </Card>

      {/* Unavailable Personal Preferences (Honest Disclosure) */}
      <Card>
        <CardHeader
          title="Unsupported User Preferences"
          subtitle="Preferences listed below do not have backend persistence and are intentionally read-only."
          icon={<SlidersHorizontal className="w-4 h-4" />}
        />

        <div className="pt-4 divide-y divide-slate-200 dark:divide-slate-800">
          {unavailableItems.map((item) => (
            <div
              key={item.id}
              className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {item.id === 'language' ? (
                  <Globe className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                ) : (
                  <LayoutPanelLeft className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {item.label}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {item.description}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {item.currentValue}
                </span>
                <StatusBadge tone="neutral">Unavailable</StatusBadge>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};
