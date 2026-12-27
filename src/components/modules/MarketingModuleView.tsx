import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileEdit,
  LayoutGrid,
  List,
  Mail,
  Megaphone,
  Plus,
  RefreshCw,
  ShieldAlert,
  Target,
  Users,
  Wallet,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { getTodayIsoDate } from '../../lib/crmModule.ts';
import {
  buildCampaignCalendarMonth,
  buildCampaignsCsv,
  buildChannelAnalytics,
  buildCrmLeadSourceSummary,
  buildSegmentsCsv,
  CAMPAIGN_CHANNELS,
  CAMPAIGN_STATUSES,
  CampaignQuickFilter,
  CampaignSortKey,
  computeMarketingOverviewMetrics,
  enrichCampaigns,
  enrichSegments,
  filterAndSortCampaigns,
  filterSegments,
  formatCampaignStatusLabel,
  formatChannelLabel,
  formatObjectiveLabel,
  MarketingTabId,
  resolveMarketingPermissions,
  scopeMarketingData,
  shiftCalendarMonth,
} from '../../lib/marketingModule.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
  Tabs,
  ToastNotification,
} from '../ui/index.ts';
import {
  ChannelIcon,
  formatMarketingDate,
  formatMarketingTimestamp,
  getCampaignStatusTone,
  getChannelTone,
} from './marketing/MarketingStatusBadges.tsx';
import { CreateCampaignModal } from './marketing/CreateCampaignModal.tsx';
import { CreateSegmentModal } from './marketing/CreateSegmentModal.tsx';
import { CampaignDetailDrawer } from './marketing/CampaignDetailDrawer.tsx';
import { EmailTemplatesView } from './EmailTemplatesView.tsx';

const PAGE_SIZE = 10;

function triggerCsvDownload(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const MarketingModuleView: React.FC<{
  onOpenQuickRecord?: (type: string) => void;
}> = () => {
  const {
    bundle,
    activeOrg,
    effectiveRole,
    userProfile,
    loading,
    error,
    refreshWorkspace,
    apiRequest,
    formatCurrency,
    setActiveModule,
  } = useWorkspace();

  const todayIso = useMemo(() => getTodayIsoDate(), []);

  const permissions = useMemo(
    () =>
      resolveMarketingPermissions(bundle, effectiveRole, userProfile, {
        isSuperAdmin: userProfile?.isSuperAdmin,
      }),
    [bundle, effectiveRole, userProfile]
  );

  const scopedData = useMemo(
    () => scopeMarketingData(bundle, permissions, activeOrg?.id ?? null),
    [bundle, permissions, activeOrg?.id]
  );

  const enrichedCampaigns = useMemo(
    () => enrichCampaigns(scopedData, todayIso),
    [scopedData, todayIso]
  );

  const enrichedSegments = useMemo(() => enrichSegments(scopedData), [scopedData]);

  const overviewMetrics = useMemo(
    () =>
      computeMarketingOverviewMetrics({
        campaigns: enrichedCampaigns,
        segments: enrichedSegments,
        emailTemplates: scopedData.emailTemplates,
        leads: scopedData.leads,
        canViewLeads: permissions.canViewLeads,
        auditLogs: scopedData.auditLogs,
        todayIso,
      }),
    [
      enrichedCampaigns,
      enrichedSegments,
      scopedData.emailTemplates,
      scopedData.leads,
      permissions.canViewLeads,
      scopedData.auditLogs,
      todayIso,
    ]
  );

  const channelAnalytics = useMemo(
    () => buildChannelAnalytics(enrichedCampaigns, scopedData.leads, permissions.canViewLeads),
    [enrichedCampaigns, scopedData.leads, permissions.canViewLeads]
  );

  const crmLeadSources = useMemo(
    () => (permissions.canViewLeads ? buildCrmLeadSourceSummary(scopedData.leads) : []),
    [scopedData.leads, permissions.canViewLeads]
  );

  // Navigation & Modal/Drawer state
  const [activeTab, setActiveTab] = useState<MarketingTabId>('overview');
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'warning' | 'info';
    message: string;
  } | null>(null);
  const [createCampaignOpen, setCreateCampaignOpen] = useState(false);
  const [createSegmentOpen, setCreateSegmentOpen] = useState(false);
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(null);

  // Campaigns tab filter state
  const [campSearch, setCampSearch] = useState('');
  const [campStatus, setCampStatus] = useState('all');
  const [campChannel, setCampChannel] = useState('all');
  const [campOwnerId, setCampOwnerId] = useState('all');
  const [campDateFrom, setCampDateFrom] = useState('');
  const [campDateTo, setCampDateTo] = useState('');
  const [campQuickFilter, setCampQuickFilter] = useState<CampaignQuickFilter>('all');
  const [campSort, setCampSort] = useState<CampaignSortKey>('created_desc');
  const [campView, setCampView] = useState<'table' | 'cards'>('table');
  const [campPage, setCampPage] = useState(1);

  // Segments tab filter state
  const [segSearch, setSegSearch] = useState('');

  // Calendar tab state
  const [calendarMonth, setCalendarMonth] = useState(() => todayIso.slice(0, 7));
  const [calChannelFilter, setCalChannelFilter] = useState('all');
  const [calStatusFilter, setCalStatusFilter] = useState('all');

  const filteredCampaigns = useMemo(
    () =>
      filterAndSortCampaigns(enrichedCampaigns, {
        search: campSearch,
        status: campStatus,
        channel: campChannel,
        ownerId: campOwnerId,
        dateFrom: campDateFrom,
        dateTo: campDateTo,
        quickFilter: campQuickFilter,
        sortKey: campSort,
      }),
    [
      enrichedCampaigns,
      campSearch,
      campStatus,
      campChannel,
      campOwnerId,
      campDateFrom,
      campDateTo,
      campQuickFilter,
      campSort,
    ]
  );

  const campPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredCampaigns.length,
        currentPage: campPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredCampaigns.length, campPage]
  );

  const pagedCampaigns = useMemo(
    () => filteredCampaigns.slice(campPagination.startIndex, campPagination.endIndex),
    [filteredCampaigns, campPagination.startIndex, campPagination.endIndex]
  );

  const filteredSegments = useMemo(
    () => filterSegments(enrichedSegments, segSearch),
    [enrichedSegments, segSearch]
  );

  const calendarCampaigns = useMemo(
    () =>
      filterAndSortCampaigns(enrichedCampaigns, {
        search: '',
        status: calStatusFilter,
        channel: calChannelFilter,
        ownerId: 'all',
        quickFilter: 'all',
        sortKey: 'scheduled_asc',
      }),
    [enrichedCampaigns, calStatusFilter, calChannelFilter]
  );

  const calendarModel = useMemo(
    () => buildCampaignCalendarMonth(calendarCampaigns, calendarMonth, todayIso),
    [calendarCampaigns, calendarMonth, todayIso]
  );

  const selectedCampaign = useMemo(
    () => enrichedCampaigns.find((c) => c.id === selectedCampaignId) || null,
    [enrichedCampaigns, selectedCampaignId]
  );

  const handleNavigateModule = (mod: ModuleId) => {
    setSelectedCampaignId(null);
    setActiveModule(mod);
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <SkeletonLoader rows={3} />
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Marketing workspace"
        message={error}
        onRetry={() => void refreshWorkspace()}
      />
    );
  }

  if (!permissions.canView) {
    return (
      <Card className="max-w-2xl mx-auto my-8 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Marketing Access Restricted
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your current workspace role ({String(effectiveRole || '').toUpperCase()}) lacks
              view permissions for Marketing Management. Contact a workspace Owner or Admin to
              update role permissions.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    {
      id: 'campaigns',
      label: 'Campaigns',
      icon: <Megaphone className="w-3.5 h-3.5" />,
      badge: enrichedCampaigns.length,
    },
    {
      id: 'segments',
      label: 'Audience Segments',
      icon: <Users className="w-3.5 h-3.5" />,
      badge: enrichedSegments.length,
    },
    { id: 'calendar', label: 'Calendar', icon: <CalendarIcon className="w-3.5 h-3.5" /> },
    { id: 'channels', label: 'Channels & CRM', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    {
      id: 'email-templates',
      label: 'Email Templates',
      icon: <Mail className="w-3.5 h-3.5" />,
      badge: scopedData.emailTemplates.length,
    },
  ];

  const hasCampaignFilters =
    Boolean(campSearch.trim()) ||
    campStatus !== 'all' ||
    campChannel !== 'all' ||
    campOwnerId !== 'all' ||
    Boolean(campDateFrom) ||
    Boolean(campDateTo) ||
    campQuickFilter !== 'all';

  const campaignEmailTemplates = scopedData.emailTemplates.filter(
    (t) => String(t?.category || '').toLowerCase() === 'campaign'
  );

  return (
    <div className="space-y-6">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Module Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Marketing Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Multi-channel campaign planning, audience segmentation, launch scheduling, and CRM
            acquisition insights for{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {activeOrg?.name || 'your workspace'}
            </span>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void refreshWorkspace()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          {permissions.canCreate && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setCreateSegmentOpen(true)}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                New Segment
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setCreateCampaignOpen(true)}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                New Campaign
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as MarketingTabId)}
        ariaLabel="Marketing management sections"
      />

      {/* TAB 1: MARKETING DASHBOARD OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Real-Data KPI Strip 1 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Campaigns"
              value={overviewMetrics.totalCampaigns}
              subtext={`${overviewMetrics.pausedCampaigns} paused · ${overviewMetrics.failedCampaigns} failed`}
              icon={<Megaphone className="w-4 h-4" />}
            />
            <KpiCard
              label="Active Campaigns"
              value={overviewMetrics.activeCampaigns}
              subtext="Currently in Running status"
              icon={<Activity className="w-4 h-4" />}
            />
            <KpiCard
              label="Draft Campaigns"
              value={overviewMetrics.draftCampaigns}
              subtext="Awaiting schedule or launch"
              icon={<FileEdit className="w-4 h-4" />}
            />
            <KpiCard
              label="Completed Campaigns"
              value={overviewMetrics.completedCampaigns}
              subtext={`${overviewMetrics.upcomingCampaigns} scheduled upcoming`}
              icon={<CheckCircle2 className="w-4 h-4" />}
            />
          </div>

          {/* Real-Data KPI Strip 2 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Scheduled / Upcoming"
              value={overviewMetrics.upcomingCampaigns}
              subtext={`${overviewMetrics.scheduledCampaigns} in Scheduled status`}
              icon={<CalendarIcon className="w-4 h-4" />}
            />
            <KpiCard
              label="Total Campaign Budget"
              value={formatCurrency(overviewMetrics.totalBudget)}
              subtext="Sum of persisted campaign budgets"
              icon={<Wallet className="w-4 h-4" />}
            />
            <KpiCard
              label="Recorded Conversions"
              value={overviewMetrics.totalConversions.toLocaleString()}
              subtext="Persisted campaign conversion count"
              icon={<Target className="w-4 h-4" />}
            />
            <KpiCard
              label="Audience Segments"
              value={overviewMetrics.totalSegments}
              subtext={`${overviewMetrics.totalSegmentEstimatedReach.toLocaleString()} est. reach`}
              icon={<Users className="w-4 h-4" />}
            />
          </div>

          <AlertBanner tone="info" title="Persisted Analytics Scope">
            Metrics above reflect live PostgreSQL records (`campaigns` and `marketing_segments`).
            Actual spend, per-campaign lead attribution, and conversion rate percentages are omitted
            because spend ledgers and `campaign_recipients` / `campaign_events` endpoints are not
            exposed in the current workspace bundle.
          </AlertBanner>

          {/* Status & Channel Distributions */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader
                title="Campaign Status Distribution"
                subtitle="Breakdown across lifecycle stages"
              />
              {overviewMetrics.statusDistribution.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No campaigns recorded yet.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.statusDistribution.map((row) => (
                    <div key={row.status} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <StatusBadge tone={getCampaignStatusTone(row.status)}>
                          {row.label}
                        </StatusBadge>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {row.count} ({row.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-violet-600 dark:bg-violet-500"
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Channel Distribution"
                subtitle="Campaign volume and budget share by channel"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab('channels')}>
                    Channel Analytics
                  </Button>
                }
              />
              {overviewMetrics.channelDistribution.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No channel distribution available until campaigns are created.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.channelDistribution.map((ch) => (
                    <div key={ch.channel} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge tone={getChannelTone(ch.channel)}>
                          <ChannelIcon channel={ch.channel} className="w-3 h-3" />
                          <span>{ch.label}</span>
                        </StatusBadge>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {ch.campaignCount} ({ch.sharePct}%) · {formatCurrency(ch.totalBudget)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                          style={{ width: `${ch.sharePct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Upcoming Deadlines & Recent Marketing Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader
                title="Upcoming Campaign Schedule"
                subtitle="Dated campaigns ordered by scheduled launch"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab('calendar')}>
                    Open Calendar
                  </Button>
                }
              />
              {overviewMetrics.upcomingDeadlines.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No scheduled launch dates configured on open campaigns.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {overviewMetrics.upcomingDeadlines.slice(0, 6).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedCampaignId(item.id)}
                      className="w-full text-left p-3 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatChannelLabel(item.channel)} · {formatCurrency(item.budget)}
                        </div>
                      </div>
                      <StatusBadge
                        tone={
                          item.isPastScheduled
                            ? 'warning'
                            : item.isToday
                              ? 'info'
                              : getCampaignStatusTone(item.status)
                        }
                      >
                        {item.isPastScheduled
                          ? `Past (${formatMarketingDate(item.scheduledDateIso)})`
                          : item.isToday
                            ? 'Scheduled Today'
                            : formatMarketingDate(item.scheduledDateIso)}
                      </StatusBadge>
                    </button>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Recent Marketing Activity"
                subtitle="Audit events and latest campaign/segment records"
                actions={
                  permissions.canViewNotifications ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleNavigateModule('notifications')}
                      leftIcon={<Bell className="w-3.5 h-3.5" />}
                    >
                      Notifications
                    </Button>
                  ) : undefined
                }
              />
              {overviewMetrics.recentActivity.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No marketing activity recorded yet.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {overviewMetrics.recentActivity.slice(0, 6).map((act) => (
                    <div
                      key={act.id}
                      className="p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {act.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {act.subtitle}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatMarketingTimestamp(act.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: CAMPAIGN MANAGEMENT */}
      {activeTab === 'campaigns' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'all', label: 'All Campaigns' },
                    { id: 'active', label: `Active (${overviewMetrics.activeCampaigns})` },
                    { id: 'upcoming', label: `Upcoming (${overviewMetrics.upcomingCampaigns})` },
                    { id: 'draft', label: `Draft (${overviewMetrics.draftCampaigns})` },
                    { id: 'completed', label: `Completed (${overviewMetrics.completedCampaigns})` },
                  ] as const
                ).map((qf) => (
                  <button
                    key={qf.id}
                    type="button"
                    onClick={() => {
                      setCampQuickFilter(qf.id);
                      setCampPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      campQuickFilter === qf.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {qf.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    triggerCsvDownload(
                      `nexora-campaigns-${todayIso}.csv`,
                      buildCampaignsCsv(filteredCampaigns)
                    )
                  }
                  disabled={filteredCampaigns.length === 0}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  Export CSV
                </Button>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    aria-label="Campaigns table view"
                    onClick={() => setCampView('table')}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      campView === 'table'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Campaigns cards view"
                    onClick={() => setCampView('cards')}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      campView === 'cards'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <SearchInput
                  label="Search Campaigns"
                  value={campSearch}
                  onChange={(e) => {
                    setCampSearch(e.target.value);
                    setCampPage(1);
                  }}
                  onClear={() => {
                    setCampSearch('');
                    setCampPage(1);
                  }}
                  placeholder="Name, objective, segment, or owner..."
                />
              </div>

              <Select
                label="Status"
                value={campStatus}
                onChange={(e) => {
                  setCampStatus(e.target.value);
                  setCampPage(1);
                }}
              >
                <option value="all">All Statuses</option>
                <option value="upcoming">Upcoming</option>
                {CAMPAIGN_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {formatCampaignStatusLabel(st)}
                  </option>
                ))}
              </Select>

              <Select
                label="Channel"
                value={campChannel}
                onChange={(e) => {
                  setCampChannel(e.target.value);
                  setCampPage(1);
                }}
              >
                <option value="all">All Channels</option>
                {CAMPAIGN_CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    {formatChannelLabel(ch)}
                  </option>
                ))}
              </Select>

              <Select
                label="Owner"
                value={campOwnerId}
                onChange={(e) => {
                  setCampOwnerId(e.target.value);
                  setCampPage(1);
                }}
              >
                <option value="all">All Owners</option>
                <option value="unassigned">Unassigned</option>
                {scopedData.members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.fullName}
                  </option>
                ))}
              </Select>

              <Select
                label="Sort By"
                value={campSort}
                onChange={(e) => setCampSort(e.target.value as CampaignSortKey)}
              >
                <option value="created_desc">Newest First</option>
                <option value="scheduled_asc">Earliest Scheduled</option>
                <option value="budget_desc">Highest Budget</option>
                <option value="conversions_desc">Most Conversions</option>
                <option value="name_asc">Name (A-Z)</option>
              </Select>
            </div>

            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <Input
                label="Date From"
                type="date"
                value={campDateFrom}
                onChange={(e) => {
                  setCampDateFrom(e.target.value);
                  setCampPage(1);
                }}
              />
              <Input
                label="Date To"
                type="date"
                value={campDateTo}
                onChange={(e) => {
                  setCampDateTo(e.target.value);
                  setCampPage(1);
                }}
              />
              <div className="lg:col-span-2 flex items-center justify-between gap-2 pb-1">
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Showing {filteredCampaigns.length} of {enrichedCampaigns.length} campaign(s)
                </span>
                {hasCampaignFilters && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCampSearch('');
                      setCampStatus('all');
                      setCampChannel('all');
                      setCampOwnerId('all');
                      setCampDateFrom('');
                      setCampDateTo('');
                      setCampQuickFilter('all');
                      setCampPage(1);
                    }}
                  >
                    Reset Filters
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {filteredCampaigns.length === 0 ? (
            <EmptyState
              icon={<Megaphone className="w-6 h-6" />}
              title={hasCampaignFilters ? 'No matching campaigns' : 'No campaigns created yet'}
              description={
                hasCampaignFilters
                  ? 'Try adjusting search terms, channel, status, or date filters.'
                  : 'Create your first campaign to coordinate WhatsApp, Email, or SMS outreach.'
              }
              action={
                permissions.canCreate ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setCreateCampaignOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    New Campaign
                  </Button>
                ) : undefined
              }
            />
          ) : campView === 'table' ? (
            <TableContainer>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Campaign</th>
                    <th className="py-3 px-4">Channel</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Objective</th>
                    <th className="py-3 px-4 text-right">Budget</th>
                    <th className="py-3 px-4 text-right">Conversions</th>
                    <th className="py-3 px-4">Scheduled</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pagedCampaigns.map((camp) => (
                    <tr
                      key={camp.id}
                      onClick={() => setSelectedCampaignId(camp.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {camp.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {camp.ownerName}
                          {camp.segmentName ? ` · ${camp.segmentName}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={getChannelTone(camp.channel)}>
                          <ChannelIcon channel={camp.channel} className="w-3 h-3" />
                          <span>{formatChannelLabel(camp.channel)}</span>
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={getCampaignStatusTone(camp.status)}>
                          {formatCampaignStatusLabel(camp.status)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {formatObjectiveLabel(camp.objective)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatCurrency(camp.budget)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {camp.conversions.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-slate-600 dark:text-slate-300">
                        {formatMarketingDate(camp.scheduledAt)}
                      </td>
                      <td
                        className="py-3 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setSelectedCampaignId(camp.id)}
                        >
                          Details
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination
                currentPage={campPagination.currentPage}
                totalItems={filteredCampaigns.length}
                pageSize={PAGE_SIZE}
                onPageChange={setCampPage}
              />
            </TableContainer>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {pagedCampaigns.map((camp) => (
                  <Card
                    key={camp.id}
                    className="hover:border-violet-400/50 transition-colors cursor-pointer"
                    onClick={() => setSelectedCampaignId(camp.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {camp.name}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {formatObjectiveLabel(camp.objective)} · {camp.ownerName}
                        </p>
                      </div>
                      <StatusBadge tone={getCampaignStatusTone(camp.status)}>
                        {formatCampaignStatusLabel(camp.status)}
                      </StatusBadge>
                    </div>

                    <div className="mt-4 flex items-center justify-between text-xs tabular-nums">
                      <StatusBadge tone={getChannelTone(camp.channel)}>
                        <ChannelIcon channel={camp.channel} className="w-3 h-3" />
                        <span>{formatChannelLabel(camp.channel)}</span>
                      </StatusBadge>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(camp.budget)}
                      </span>
                    </div>

                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{camp.conversions} conversions</span>
                      <span>{formatMarketingDate(camp.scheduledAt)}</span>
                    </div>
                  </Card>
                ))}
              </div>
              <TablePagination
                currentPage={campPagination.currentPage}
                totalItems={filteredCampaigns.length}
                pageSize={PAGE_SIZE}
                onPageChange={setCampPage}
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AUDIENCE SEGMENTS */}
      {activeTab === 'segments' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="w-full sm:max-w-sm">
                <SearchInput
                  label="Search Audience Segments"
                  value={segSearch}
                  onChange={(e) => setSegSearch(e.target.value)}
                  onClear={() => setSegSearch('')}
                  placeholder="Segment name, criteria, or notes..."
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    triggerCsvDownload(
                      `nexora-segments-${todayIso}.csv`,
                      buildSegmentsCsv(filteredSegments)
                    )
                  }
                  disabled={filteredSegments.length === 0}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  Export Segments CSV
                </Button>
                {permissions.canCreate && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setCreateSegmentOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    New Segment
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {filteredSegments.length === 0 ? (
            <EmptyState
              icon={<Users className="w-6 h-6" />}
              title={segSearch.trim() ? 'No matching segments' : 'No audience segments created yet'}
              description="Define reusable audience segments to organize target cohorts for campaigns."
              action={
                permissions.canCreate ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setCreateSegmentOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Create First Segment
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredSegments.map((seg) => (
                <Card key={seg.id}>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {seg.name}
                    </h3>
                    <span className="text-xs font-mono font-semibold text-violet-600 dark:text-violet-400 tabular-nums shrink-0">
                      {seg.estimatedSize.toLocaleString()} contacts
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {seg.description || 'No description provided.'}
                  </p>
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                    <div className="truncate">Criteria: {seg.filterSummary}</div>
                    <div className="tabular-nums">
                      Created: {formatMarketingDate(seg.createdAt)}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: CAMPAIGN CALENDAR */}
      {activeTab === 'calendar' && (
        <div className="space-y-4">
          <AlertBanner tone="info" title="Campaign Schedule Schema Note">
            PostgreSQL persists one `scheduledAt` launch timestamp per campaign (there is no
            separate `endDate` column). Dated campaigns are plotted on their scheduled launch date;
            unscheduled drafts appear in the Unscheduled Queue beside the calendar.
          </AlertBanner>

          <Card>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Previous month"
                  onClick={() => setCalendarMonth((m) => shiftCalendarMonth(m, -1))}
                  leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
                >
                  Prev
                </Button>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white px-2 min-w-[160px] text-center">
                  {calendarModel.monthLabel}
                </h2>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Next month"
                  onClick={() => setCalendarMonth((m) => shiftCalendarMonth(m, 1))}
                  rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
                >
                  Next
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCalendarMonth(todayIso.slice(0, 7))}
                >
                  Today
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Select
                  label="Channel"
                  value={calChannelFilter}
                  onChange={(e) => setCalChannelFilter(e.target.value)}
                >
                  <option value="all">All Channels</option>
                  {CAMPAIGN_CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      {formatChannelLabel(ch)}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Status"
                  value={calStatusFilter}
                  onChange={(e) => setCalStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  {CAMPAIGN_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {formatCampaignStatusLabel(st)}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </Card>

          {enrichedCampaigns.length === 0 ? (
            <EmptyState
              icon={<CalendarIcon className="w-6 h-6" />}
              title="No campaigns to schedule yet"
              description="Create a campaign with a Scheduled Launch Date to see it plotted on the monthly calendar."
              action={
                permissions.canCreate ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setCreateCampaignOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    New Campaign
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-4 gap-5">
              {/* Monthly Grid */}
              <Card padded={false} className="xl:col-span-3 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="tabular-nums">
                    {calendarModel.scheduledCountInMonth} scheduled campaign(s) in{' '}
                    {calendarModel.monthLabel}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="success">Running</StatusBadge>
                    <StatusBadge tone="info">Scheduled</StatusBadge>
                    <StatusBadge tone="warning">Paused</StatusBadge>
                    <StatusBadge tone="neutral">Draft / Completed</StatusBadge>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <div className="min-w-[640px]">
                    <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                        <div key={d} className="py-2 px-2.5 text-center">
                          {d}
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-800">
                      {calendarModel.cells.map((cell) => (
                        <div
                          key={cell.isoDate}
                          className={`min-h-[96px] p-2 space-y-1 ${
                            cell.inCurrentMonth
                              ? 'bg-white dark:bg-slate-900'
                              : 'bg-slate-50/70 dark:bg-slate-950/50 text-slate-400'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span
                              className={
                                cell.isToday
                                  ? 'px-1.5 py-0.5 rounded bg-violet-600 text-white font-bold'
                                  : cell.inCurrentMonth
                                    ? 'font-semibold text-slate-700 dark:text-slate-200'
                                    : 'text-slate-400 dark:text-slate-600'
                              }
                            >
                              {cell.dayNumber}
                            </span>
                            {cell.campaigns.length > 0 && (
                              <span className="text-[10px] text-slate-400">
                                {cell.campaigns.length}
                              </span>
                            )}
                          </div>
                          <div className="space-y-1">
                            {cell.campaigns.slice(0, 3).map((camp) => (
                              <button
                                key={camp.id}
                                type="button"
                                onClick={() => setSelectedCampaignId(camp.id)}
                                className="w-full text-left px-1.5 py-1 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-violet-500/10 text-slate-800 dark:text-slate-100 truncate cursor-pointer block"
                                title={`${camp.name} (${formatCampaignStatusLabel(camp.status)})`}
                              >
                                {camp.name}
                              </button>
                            ))}
                            {cell.campaigns.length > 3 && (
                              <div className="text-[10px] text-slate-500 px-1">
                                +{cell.campaigns.length - 3} more
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </Card>

              {/* Upcoming & Unscheduled Sidebar */}
              <div className="space-y-4">
                <Card>
                  <CardHeader
                    title="Upcoming Launches"
                    subtitle="Chronological scheduled list"
                  />
                  {overviewMetrics.upcomingDeadlines.length === 0 ? (
                    <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                      No upcoming scheduled campaigns.
                    </div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {overviewMetrics.upcomingDeadlines.slice(0, 6).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedCampaignId(item.id)}
                          className="w-full text-left p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-violet-400/50 text-xs cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            {formatMarketingDate(item.scheduledDateIso)} ·{' '}
                            {formatChannelLabel(item.channel)}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </Card>

                <Card>
                  <CardHeader
                    title="Unscheduled Queue"
                    subtitle={`${calendarModel.unscheduledCampaigns.length} without launch date`}
                  />
                  {calendarModel.unscheduledCampaigns.length === 0 ? (
                    <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                      All filtered campaigns have scheduled dates.
                    </div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {calendarModel.unscheduledCampaigns.slice(0, 6).map((camp) => (
                        <button
                          key={camp.id}
                          type="button"
                          onClick={() => setSelectedCampaignId(camp.id)}
                          className="w-full text-left p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-violet-400/50 text-xs cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {camp.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {formatCampaignStatusLabel(camp.status)} ·{' '}
                            {formatChannelLabel(camp.channel)}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: CHANNELS & CRM INTEGRATION */}
      {activeTab === 'channels' && (
        <div className="space-y-6">
          {/* Schema-Backed Channel Analytics */}
          <Card>
            <CardHeader
              title="Marketing Channel Performance"
              subtitle="Aggregated from persisted campaigns across schema-supported channels (Email, WhatsApp, SMS)"
            />
            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              {channelAnalytics.map((ch) => (
                <Card key={ch.channel}>
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge tone={getChannelTone(ch.channel)}>
                      <ChannelIcon channel={ch.channel} className="w-3.5 h-3.5" />
                      <span>{ch.label}</span>
                    </StatusBadge>
                    <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                      {ch.sharePct}% share
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Campaigns
                      </div>
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {ch.campaignCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Active / Completed
                      </div>
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {ch.activeCount} / {ch.completedCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Allocated Budget
                      </div>
                      <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(ch.totalBudget)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Conversions
                      </div>
                      <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
                        {ch.totalConversions.toLocaleString()}
                      </div>
                    </div>
                  </div>
                  {ch.crmLeadCount !== null && (
                    <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      CRM leads with matching source text: {ch.crmLeadCount}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          </Card>

          {/* CRM & Leads Integration */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader
                title="CRM Leads by Acquisition Source"
                subtitle="Real leads grouped by source field (no fabricated campaign attribution)"
                actions={
                  permissions.canViewLeads ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleNavigateModule('leads')}
                      rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                    >
                      Open Leads
                    </Button>
                  ) : undefined
                }
              />
              {!permissions.canViewLeads ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  Your current role lacks `leads:view` permission. Leads summary is hidden.
                </div>
              ) : crmLeadSources.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No CRM leads recorded in this organization yet.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {crmLeadSources.map((src) => (
                    <div
                      key={src.source}
                      className="p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {src.source}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {src.leadCount} lead(s) · {src.wonCount} won · {src.convertedCount}{' '}
                          converted
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                        {formatCurrency(src.totalEstimatedValue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="CRM Customers & Email Templates"
                subtitle="Permission-gated customer directory and campaign templates"
                actions={
                  <div className="flex items-center gap-2">
                    {permissions.canViewCrm && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleNavigateModule('crm')}
                        rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                      >
                        Open CRM
                      </Button>
                    )}
                    {permissions.canViewWhatsApp && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleNavigateModule('whatsapp')}
                        rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                      >
                        WhatsApp
                      </Button>
                    )}
                  </div>
                }
              />
              <div className="mt-4 space-y-4 text-xs">
                {permissions.canViewCrm ? (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        CRM Customer Base
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Available for segmentation &amp; retention campaigns
                      </div>
                    </div>
                    <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {scopedData.customers.length}
                    </span>
                  </div>
                ) : (
                  <div className="text-slate-500 dark:text-slate-400">
                    CRM customer counts require `crm:view` permission.
                  </div>
                )}

                <div className="space-y-2">
                  <div className="font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                      <span>Campaign Email Templates ({campaignEmailTemplates.length})</span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setActiveTab('email-templates')}
                    >
                      Manage Templates
                    </Button>
                  </div>
                  {campaignEmailTemplates.length === 0 ? (
                    <p className="text-slate-500 dark:text-slate-400">
                      No email templates categorized under `campaign` yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                      {campaignEmailTemplates.slice(0, 4).map((tpl: any) => (
                        <div key={tpl.id} className="p-2.5">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {tpl.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Subject: {tpl.subject}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 6: EMAIL TEMPLATES (F-022) */}
      {activeTab === 'email-templates' && (
        <EmailTemplatesView
          embedded
          onTemplatesChanged={() => {
            setToast({ tone: 'success', message: 'Email templates synchronized.' });
          }}
        />
      )}

      {/* Modals & Detail Drawer */}
      <CreateCampaignModal
        isOpen={createCampaignOpen}
        onClose={() => setCreateCampaignOpen(false)}
        segments={enrichedSegments}
        permissions={permissions}
        activeOrgId={activeOrg?.id ?? null}
        currencyCode={activeOrg?.currency || 'USD'}
        apiRequest={apiRequest}
        onCreated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <CreateSegmentModal
        isOpen={createSegmentOpen}
        onClose={() => setCreateSegmentOpen(false)}
        permissions={permissions}
        activeOrgId={activeOrg?.id ?? null}
        apiRequest={apiRequest}
        onCreated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <CampaignDetailDrawer
        campaign={selectedCampaign}
        leads={scopedData.leads}
        auditLogs={scopedData.auditLogs}
        permissions={permissions}
        formatCurrency={formatCurrency}
        onClose={() => setSelectedCampaignId(null)}
        onNavigateModule={handleNavigateModule}
      />
    </div>
  );
};
