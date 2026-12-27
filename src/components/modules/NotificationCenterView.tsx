import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  CheckCheck,
  CheckCircle2,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { Button } from '../ui/Button.tsx';
import { Card, KpiCard, StatusBadge } from '../ui/Card.tsx';
import { SearchInput, Select } from '../ui/FormControls.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { TablePagination } from '../ui/Table.tsx';
import {
  AlertBanner,
  EmptyState,
  ErrorState,
  SkeletonLoader,
  ToastNotification,
} from '../ui/Feedback.tsx';
import {
  buildNotificationsCsv,
  computeNotificationAnalytics,
  filterAndSortNotifications,
  NOTIFICATION_BACKEND_CAPABILITIES,
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_CATEGORY_ORDER,
  paginateNotifications,
  parseNotificationPreferences,
  resolveNotificationPermissions,
  scopeNotificationPreferencesForUserAndOrg,
  scopeNotificationsForUserAndOrg,
  validateNotificationDeepLink,
  type NotificationCategoryKey,
  type NotificationSortKey,
  type NotificationStatusFilter,
  type ParsedNotification,
} from '../../lib/notificationsModule.ts';
import {
  formatNotificationRelativeTime,
  getNotificationCategoryIcon,
  NotificationPriorityBadge,
  NotificationReadStatusBadge,
  triggerNotificationsCsvDownload,
} from './notifications/NotificationHelpers.tsx';
import { NotificationDetailDrawer } from './notifications/NotificationDetailDrawer.tsx';
import {
  NotificationPreferencesPanel,
  type NotificationPreferenceUpdateItem,
} from './notifications/NotificationPreferencesPanel.tsx';
import { NotificationAnalyticsPanel } from './notifications/NotificationAnalyticsPanel.tsx';
import type { ModuleId } from '../../types/nexora.ts';

type NotificationCenterTab = 'inbox' | 'analytics' | 'preferences';

const PAGE_SIZE = 10;

export const NotificationCenterView: React.FC = () => {
  const {
    activeOrg,
    userProfile,
    effectiveRole,
    bundle,
    loading,
    error,
    refreshWorkspace,
    apiRequest,
    setActiveModule,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<NotificationCenterTab>('inbox');
  const [statusFilter, setStatusFilter] = useState<NotificationStatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | NotificationCategoryKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<NotificationSortKey>('newest');
  const [page, setPage] = useState(1);
  const [selectedNotification, setSelectedNotification] = useState<ParsedNotification | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mutatingIds, setMutatingIds] = useState<Set<number>>(() => new Set());
  const [bulkActionInFlight, setBulkActionInFlight] = useState(false);
  const [selectedPersonalIds, setSelectedPersonalIds] = useState<Set<number>>(() => new Set());
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    tone: 'info' | 'success' | 'warning' | 'error';
  } | null>(null);

  const mutatingIdsRef = useRef<Set<number>>(new Set());
  const bulkInFlightRef = useRef<boolean>(false);

  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);

  // Fail-closed RBAC resolution
  const permissions = useMemo(
    () => resolveNotificationPermissions(bundle?.permissions, effectiveRole, isSuperAdmin),
    [bundle?.permissions, effectiveRole, isSuperAdmin]
  );

  // Strict tenant + user isolation (never leaks cross-org or User B private notifications)
  const scopedNotifications = useMemo(
    () =>
      permissions.canView
        ? scopeNotificationsForUserAndOrg(
            bundle?.notifications,
            activeOrg?.id,
            userProfile?.id
          )
        : [],
    [permissions.canView, bundle?.notifications, activeOrg?.id, userProfile?.id]
  );

  const scopedPreferences = useMemo(
    () =>
      permissions.canView
        ? scopeNotificationPreferencesForUserAndOrg(
            bundle?.notificationPreferences,
            activeOrg?.id,
            userProfile?.id
          )
        : [],
    [permissions.canView, bundle?.notificationPreferences, activeOrg?.id, userProfile?.id]
  );

  const parsedPreferences = useMemo(
    () => parseNotificationPreferences(scopedPreferences),
    [scopedPreferences]
  );

  const analytics = useMemo(
    () => computeNotificationAnalytics(scopedNotifications),
    [scopedNotifications]
  );

  const filteredNotifications = useMemo(
    () =>
      filterAndSortNotifications(scopedNotifications, {
        status: statusFilter,
        category: categoryFilter,
        search: searchQuery,
        sortBy,
      }),
    [scopedNotifications, statusFilter, categoryFilter, searchQuery, sortBy]
  );

  const paginated = useMemo(
    () => paginateNotifications(filteredNotifications, page, PAGE_SIZE),
    [filteredNotifications, page]
  );

  const personalUnreadCount = useMemo(
    () =>
      scopedNotifications.filter((n) => n.scope === 'personal' && !n.isRead).length,
    [scopedNotifications]
  );

  // Reset pagination, selections & drawer cleanly when workspace changes
  useEffect(() => {
    setSelectedNotification(null);
    setSelectedPersonalIds(new Set());
    setPrefsError(null);
    setPage(1);
  }, [activeOrg?.id]);

  // Keep open drawer notification synchronized with latest server state
  useEffect(() => {
    setSelectedNotification((prev) => {
      if (!prev) return null;
      return scopedNotifications.find((n) => n.id === prev.id) || null;
    });
    setSelectedPersonalIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(
        scopedNotifications.filter((n) => n.scope === 'personal').map((n) => n.id)
      );
      const next = new Set<number>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [scopedNotifications]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [statusFilter, categoryFilter, searchQuery, sortBy]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshWorkspace();
      setToast({
        tone: 'success',
        message: 'Notifications refreshed from workspace data.',
      });
    } catch {
      setToast({
        tone: 'error',
        message: 'Unable to refresh workspace notifications right now.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleNotificationRead = async (item: ParsedNotification) => {
    if (item.scope !== 'personal') {
      setToast({
        tone: 'info',
        message: NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.broadcastMutation,
      });
      return;
    }
    if (mutatingIdsRef.current.has(item.id) || bulkInFlightRef.current) return;

    mutatingIdsRef.current.add(item.id);
    setMutatingIds(new Set(mutatingIdsRef.current));

    try {
      const subPath = item.isRead
        ? `/notifications/${item.id}/unread`
        : `/notifications/${item.id}/read`;
      await apiRequest(subPath, {
        method: 'PATCH',
        body: {},
      });
      setToast({
        tone: 'success',
        message: item.isRead ? 'Marked notification as unread.' : 'Marked notification as read.',
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Failed to update notification read status.',
      });
    } finally {
      mutatingIdsRef.current.delete(item.id);
      setMutatingIds(new Set(mutatingIdsRef.current));
    }
  };

  const handleDismissNotification = async (item: ParsedNotification) => {
    if (item.scope !== 'personal') {
      setToast({
        tone: 'info',
        message: NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.broadcastMutation,
      });
      return;
    }
    if (mutatingIdsRef.current.has(item.id) || bulkInFlightRef.current) return;

    mutatingIdsRef.current.add(item.id);
    setMutatingIds(new Set(mutatingIdsRef.current));

    try {
      await apiRequest(`/notifications/${item.id}`, {
        method: 'DELETE',
      });
      setSelectedPersonalIds((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setSelectedNotification((prev) => (prev?.id === item.id ? null : prev));
      setToast({
        tone: 'success',
        message: 'Notification dismissed.',
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Failed to dismiss notification.',
      });
    } finally {
      mutatingIdsRef.current.delete(item.id);
      setMutatingIds(new Set(mutatingIdsRef.current));
    }
  };

  const handleMarkAllRead = async () => {
    if (bulkInFlightRef.current || personalUnreadCount === 0) return;
    bulkInFlightRef.current = true;
    setBulkActionInFlight(true);
    try {
      const result = await apiRequest<{ updatedCount?: number }>(
        '/notifications/mark-all-read',
        { method: 'POST', body: {} }
      );
      const count = Number(result?.updatedCount || 0);
      setToast({
        tone: 'success',
        message:
          count > 0
            ? `Marked ${count} personal notification${count === 1 ? '' : 's'} as read.`
            : 'All personal notifications are already marked read.',
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Unable to mark personal notifications as read.',
      });
    } finally {
      bulkInFlightRef.current = false;
      setBulkActionInFlight(false);
    }
  };

  const handleBulkDismiss = async () => {
    if (bulkInFlightRef.current || selectedPersonalIds.size === 0) return;
    const ids = Array.from(selectedPersonalIds);
    bulkInFlightRef.current = true;
    setBulkActionInFlight(true);
    try {
      const result = await apiRequest<{ dismissedCount?: number }>(
        '/notifications/bulk-dismiss',
        {
          method: 'POST',
          body: { notificationIds: ids },
        }
      );
      const count = Number(result?.dismissedCount ?? ids.length);
      setSelectedPersonalIds(new Set());
      setToast({
        tone: 'success',
        message: `Dismissed ${count} personal notification${count === 1 ? '' : 's'}.`,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Failed to dismiss selected notifications.',
      });
    } finally {
      bulkInFlightRef.current = false;
      setBulkActionInFlight(false);
    }
  };

  const toggleSelectPersonalNotification = (item: ParsedNotification) => {
    if (item.scope !== 'personal') return;
    setSelectedPersonalIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else if (next.size < 100) {
        next.add(item.id);
      }
      return next;
    });
  };

  const handleSavePreferences = async (updates: NotificationPreferenceUpdateItem[]) => {
    if (prefsSaving || updates.length === 0) return;
    setPrefsSaving(true);
    setPrefsError(null);
    try {
      await apiRequest('/notifications/preferences', {
        method: 'PUT',
        body: { preferences: updates },
      });
      setToast({
        tone: 'success',
        message: `Saved ${updates.length} notification preference${
          updates.length === 1 ? '' : 's'
        }.`,
      });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save notification preferences.';
      setPrefsError(msg);
      setToast({
        tone: 'error',
        message: msg,
      });
    } finally {
      setPrefsSaving(false);
    }
  };

  const handleExportCsv = () => {
    if (!permissions.canExport || filteredNotifications.length === 0) return;
    const csv = buildNotificationsCsv(
      filteredNotifications,
      activeOrg?.name || 'Workspace'
    );
    const slug = (activeOrg?.slug || 'workspace').replace(/[^a-z0-9-_]/gi, '-').toLowerCase();
    triggerNotificationsCsvDownload(`nexora-notifications-${slug}.csv`, csv);
    setToast({
      tone: 'success',
      message: `Exported ${filteredNotifications.length} notification${
        filteredNotifications.length === 1 ? '' : 's'
      } to CSV.`,
    });
  };

  const handleNavigateModule = (targetModule: ModuleId) => {
    if (!permissions.allowedModules.has(targetModule)) {
      setToast({
        tone: 'warning',
        message: 'Access restricted: you do not have permission to open that module.',
      });
      return;
    }
    setActiveModule(targetModule);
  };

  const hasActiveFilters =
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    searchQuery.trim().length > 0 ||
    sortBy !== 'newest';

  const clearFilters = () => {
    setStatusFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
    setSortBy('newest');
    setPage(1);
  };

  // Loading state before initial workspace bundle arrives
  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <SkeletonLoader className="h-7 w-56" />
          <SkeletonLoader className="h-4 w-80 max-w-full" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonLoader key={i} className="h-24 rounded-xl" />
          ))}
        </div>
        <SkeletonLoader className="h-64 rounded-xl" />
      </div>
    );
  }

  // Error state when workspace failed to load
  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to Load Notifications"
        message={error}
        onRetry={handleRefresh}
      />
    );
  }

  // Fail-closed RBAC gate
  if (!permissions.canView) {
    return (
      <Card>
        <EmptyState
          icon={<ShieldAlert className="w-6 h-6 text-amber-500" />}
          title="Access Restricted"
          description="Your current workspace role does not have permission to view the Notification Center. Contact a Workspace Owner or Administrator if you need access."
        />
      </Card>
    );
  }

  const categoryOptions = [
    { value: 'all', label: `All Categories (${scopedNotifications.length})` },
    ...NOTIFICATION_CATEGORY_ORDER.map((key) => {
      const count = analytics.categoryBreakdown.find((c) => c.category === key)?.total || 0;
      return {
        value: key,
        label: `${NOTIFICATION_CATEGORY_LABELS[key]} (${count})`,
      };
    }),
  ];

  const tabs = [
    {
      id: 'inbox' as const,
      label: 'Notifications',
      icon: <Bell className="w-4 h-4" />,
      badge: analytics.unread > 0 ? analytics.unread : undefined,
    },
    {
      id: 'analytics' as const,
      label: 'Analytics',
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: 'preferences' as const,
      label: 'Preferences',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Notification Center
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Workspace alerts scoped to{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {activeOrg?.name || 'Active Workspace'}
            </span>{' '}
            · Manual refresh sync
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            loading={refreshing}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={!permissions.canExport || filteredNotifications.length === 0}
            title={
              filteredNotifications.length === 0
                ? 'No notifications available to export'
                : 'Export filtered notifications as CSV'
            }
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </Button>
          {selectedPersonalIds.size > 0 && (
            <Button
              variant="danger"
              size="sm"
              loading={bulkActionInFlight}
              disabled={bulkActionInFlight}
              onClick={handleBulkDismiss}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Dismiss Selected ({selectedPersonalIds.size})</span>
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            loading={bulkActionInFlight}
            disabled={personalUnreadCount === 0 || bulkActionInFlight}
            onClick={handleMarkAllRead}
            title={
              personalUnreadCount === 0
                ? 'No unread personal notifications remaining'
                : NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.markAllRead
            }
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>
              Mark All Read{personalUnreadCount > 0 ? ` (${personalUnreadCount})` : ''}
            </span>
          </Button>
        </div>
      </div>

      {/* Real-time Sync Disclosure Banner */}
      <AlertBanner tone="info" title="Sync & Lifecycle Persistence Notice">
        {NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.realtime} Personal read/unread states,
        dismissals, and notification preferences persist directly in PostgreSQL; workspace-wide
        broadcasts remain shared across members.
      </AlertBanner>

      {/* Real-Data KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Total Notifications"
          value={analytics.total.toLocaleString()}
          subtext={`${analytics.activeCategoriesCount} active categor${
            analytics.activeCategoriesCount === 1 ? 'y' : 'ies'
          }`}
          icon={<Bell className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />
        <KpiCard
          label="Unread Alerts"
          value={analytics.unread.toLocaleString()}
          subtext={
            analytics.total > 0
              ? `${Math.round((analytics.unread / analytics.total) * 100)}% of inbox`
              : 'Inbox clear'
          }
          badge={
            <StatusBadge tone={analytics.unread > 0 ? 'warning' : 'success'}>
              {analytics.unread > 0 ? 'Attention' : 'Clear'}
            </StatusBadge>
          }
        />
        <KpiCard
          label="Read Notifications"
          value={analytics.read.toLocaleString()}
          subtext={`${analytics.readRatePercent}% read rate`}
          badge={<StatusBadge tone="neutral">Archived</StatusBadge>}
        />
        <KpiCard
          label="Last 7 Days"
          value={analytics.recent7dCount.toLocaleString()}
          subtext={`${analytics.recent24hCount} recorded in last 24h`}
          badge={<StatusBadge tone="info">Recent</StatusBadge>}
        />
      </div>

      {/* Primary Section Tabs */}
      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Notification Center sections"
      />

      {/* TAB 1: INBOX */}
      {activeTab === 'inbox' && (
        <div className="space-y-4">
          {/* Filters Toolbar */}
          <Card className="space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {/* Status Segmented Filter */}
              <div
                role="group"
                aria-label="Filter notifications by read status"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 self-start"
              >
                {(
                  [
                    { id: 'all', label: `All (${analytics.total})` },
                    { id: 'unread', label: `Unread (${analytics.unread})` },
                    { id: 'read', label: `Read (${analytics.read})` },
                  ] as const
                ).map((item) => {
                  const isActive = statusFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setStatusFilter(item.id)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold tabular-nums whitespace-nowrap transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Search, Category & Sort Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 lg:max-w-2xl">
                <SearchInput
                  aria-label="Search notifications"
                  placeholder="Search title, message, record..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onClear={() => setSearchQuery('')}
                />
                <Select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) =>
                    setCategoryFilter(e.target.value as 'all' | NotificationCategoryKey)
                  }
                >
                  {categoryOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Sort notifications"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as NotificationSortKey)}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="unread_first">Unread First</option>
                  <option value="title_asc">Title (A–Z)</option>
                </Select>
              </div>
            </div>

            {hasActiveFilters && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                  Showing <strong className="text-slate-900 dark:text-white">{filteredNotifications.length}</strong> of{' '}
                  {scopedNotifications.length} notifications
                </span>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-violet-600 dark:text-violet-400 font-semibold hover:underline cursor-pointer"
                >
                  Clear Filters
                </button>
              </div>
            )}
          </Card>

          {/* Notification Feed */}
          <Card padded={false} className="overflow-hidden">
            {paginated.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<CheckCircle2 className="w-6 h-6" />}
                  title={
                    scopedNotifications.length === 0
                      ? 'No notifications yet'
                      : 'No matching notifications'
                  }
                  description={
                    scopedNotifications.length === 0
                      ? 'Workflow alerts, order updates, leave notifications, and system events scoped to your account will appear here.'
                      : 'Adjust your status tab, category filter, or search query to view other notifications.'
                  }
                  action={
                    hasActiveFilters ? (
                      <Button variant="outline" size="sm" onClick={clearFilters}>
                        Reset Filters
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" onClick={handleRefresh}>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Check for Updates</span>
                      </Button>
                    )
                  }
                />
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginated.items.map((item) => {
                    const CategoryIcon = getNotificationCategoryIcon(item.category);
                    const deepLink = validateNotificationDeepLink(item, permissions);
                    const isPersonal = item.scope === 'personal';
                    const isRowMutating = mutatingIds.has(item.id) || bulkActionInFlight;
                    const isSelected = isPersonal && selectedPersonalIds.has(item.id);

                    return (
                      <div
                        key={item.id}
                        className={`p-4 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                          !item.isRead ? 'bg-violet-500/[0.03] dark:bg-violet-500/[0.05]' : ''
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            {isPersonal ? (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={isRowMutating}
                                onChange={() => toggleSelectPersonalNotification(item)}
                                aria-label={`Select notification: ${item.title}`}
                                className="mt-2 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-violet-600 focus:ring-violet-500 shrink-0 cursor-pointer"
                              />
                            ) : (
                              <span className="w-4 shrink-0" aria-hidden="true" />
                            )}

                            <div
                              className={`p-2 rounded-lg shrink-0 mt-0.5 ${
                                !item.isRead
                                  ? 'bg-violet-600/10 text-violet-600 dark:text-violet-400'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <CategoryIcon className="w-4 h-4" />
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <button
                                type="button"
                                onClick={() => setSelectedNotification(item)}
                                className="text-left group focus:outline-none cursor-pointer max-w-full"
                              >
                                <h3
                                  className={`text-sm leading-snug group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors break-words ${
                                    !item.isRead
                                      ? 'font-semibold text-slate-900 dark:text-white'
                                      : 'font-medium text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {item.title}
                                </h3>
                              </button>

                              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 break-words">
                                {item.message}
                              </p>

                              {/* Clean unboxed metadata row */}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                                <span>{item.categoryLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {formatNotificationRelativeTime(item.createdAt)}
                                </span>
                                {item.relatedRecordLabel && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono text-slate-700 dark:text-slate-300">
                                      {item.relatedRecordLabel}
                                    </span>
                                  </>
                                )}
                                <span aria-hidden="true">·</span>
                                <span>
                                  {item.scope === 'workspace' ? 'Workspace-wide' : 'Personal'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Status & Validated Actions */}
                          <div className="flex flex-wrap sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-2 shrink-0 pl-10 sm:pl-0">
                            <div className="flex items-center gap-1.5">
                              <NotificationPriorityBadge priority={item.priority} />
                              <NotificationReadStatusBadge isRead={item.isRead} />
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {isPersonal && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    loading={isRowMutating}
                                    disabled={isRowMutating}
                                    onClick={() => handleToggleNotificationRead(item)}
                                    title={item.isRead ? 'Mark Unread' : 'Mark Read'}
                                  >
                                    {item.isRead ? (
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    ) : (
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    )}
                                    <span>{item.isRead ? 'Mark Unread' : 'Mark Read'}</span>
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={isRowMutating}
                                    onClick={() => handleDismissNotification(item)}
                                    title="Dismiss personal notification"
                                    aria-label={`Dismiss notification: ${item.title}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                </>
                              )}

                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedNotification(item)}
                              >
                                Details
                              </Button>

                              {deepLink.allowed && deepLink.targetModule && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleNavigateModule(deepLink.targetModule!)}
                                  title={`Open ${deepLink.targetLabel}`}
                                >
                                  <span>{deepLink.targetLabel}</span>
                                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Pagination */}
                <TablePagination
                  totalItems={paginated.totalItems}
                  currentPage={paginated.currentPage}
                  pageSize={paginated.pageSize}
                  onPageChange={setPage}
                />
              </>
            )}
          </Card>

          {/* Compact Capability Footer Note */}
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              Delivery retry queues and live WebSocket/SSE push remain disabled in this release;
              workspace-wide broadcasts are shared and read-only.
            </span>
          </div>
        </div>
      )}

      {/* TAB 2: ANALYTICS */}
      {activeTab === 'analytics' && (
        <NotificationAnalyticsPanel
          analytics={analytics}
          recentNotifications={scopedNotifications}
          onSelectNotification={(n) => setSelectedNotification(n)}
        />
      )}

      {/* TAB 3: PREFERENCES */}
      {activeTab === 'preferences' && (
        <NotificationPreferencesPanel
          rows={parsedPreferences.rows}
          persistedCount={parsedPreferences.persistedCount}
          unknownPersistedRows={parsedPreferences.unknownPersistedRows}
          workspaceName={activeOrg?.name || 'Active Workspace'}
          userEmail={userProfile?.email || 'Authenticated User'}
          onSavePreferences={handleSavePreferences}
          saving={prefsSaving}
          saveError={prefsError}
          canSave={permissions.canSaveOwnPreferences}
        />
      )}

      {/* Detail Drawer */}
      <NotificationDetailDrawer
        notification={selectedNotification}
        workspaceName={activeOrg?.name || 'Active Workspace'}
        permissions={permissions}
        onClose={() => setSelectedNotification(null)}
        onNavigateModule={handleNavigateModule}
        onToggleRead={handleToggleNotificationRead}
        onDismiss={handleDismissNotification}
        isMutating={
          selectedNotification
            ? mutatingIds.has(selectedNotification.id) || bulkActionInFlight
            : false
        }
      />

      {/* Toast Feedback */}
      {toast && (
        <ToastNotification
          message={toast.message}
          tone={toast.tone}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
