import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Calendar,
  Clock,
  Columns3,
  Edit3,
  LayoutList,
  Mail,
  MessageSquarePlus,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Target,
  UserCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  canConvertLeadToCustomer,
  classifyFollowUpStatus,
  computeLeadPipelineMetrics,
  detectLeadEmailConflict,
  extractLeadSources,
  filterAndSortLeads,
  getFutureIsoDate,
  getTodayIsoDate,
  groupLeadsByPipelineStage,
  LEAD_PIPELINE_STAGES,
  LeadDateRangeFilter,
  LeadFollowUpFilter,
  LeadSortKey,
  parseLeadTimeline,
  requestCrmCustomerFocus,
  resolveCrmPermissions,
  validateLeadForm,
} from '../../lib/crmModule.ts';
import { BadgeTone, computePaginationState } from '../../lib/uiComponents.ts';
import {
  AlertBanner,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  Modal,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
  Textarea,
  ToastNotification,
} from '../ui/index.ts';

const PAGE_SIZE = 8;

const DEFAULT_LEAD_SOURCES = [
  'Inbound Web',
  'Outbound Sales',
  'Partner Referral',
  'Website Form',
  'LinkedIn',
  'Trade Event',
  'Paid Campaign',
];

function getStageTone(stage: string): BadgeTone {
  if (stage === 'won') return 'success';
  if (stage === 'lost') return 'error';
  if (stage === 'negotiation' || stage === 'proposal') return 'info';
  if (stage === 'qualified') return 'warning';
  return 'neutral';
}

function getPriorityTone(priority: string): BadgeTone {
  if (priority === 'urgent') return 'error';
  if (priority === 'high') return 'warning';
  if (priority === 'medium') return 'info';
  return 'neutral';
}

function formatStageLabel(stage: string): string {
  const found = LEAD_PIPELINE_STAGES.find((s) => s.id === stage);
  return found ? found.label : stage;
}

function formatTimestampLabel(value: unknown): string {
  if (!value) return '—';
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const LeadsModuleView: React.FC = () => {
  const {
    bundle,
    loading,
    error,
    refreshWorkspace,
    effectiveRole,
    userProfile,
    apiRequest,
    formatCurrency,
    setActiveModule,
  } = useWorkspace();

  const permissions = useMemo(
    () =>
      resolveCrmPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );
  const canViewLeads = permissions.leads.canView;
  const canViewCrm = permissions.crm.canView;
  const canCreate = permissions.leads.canCreate;
  const canEdit = permissions.leads.canEdit;
  const canConvert = canConvertLeadToCustomer(permissions);
  const orgTimezone = bundle?.organization?.timezone || 'UTC';
  const orgTodayIso = getTodayIsoDate(Date.now(), orgTimezone);

  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [followUpFilter, setFollowUpFilter] = useState<LeadFollowUpFilter>('all');
  const [dateRangeFilter, setDateRangeFilter] = useState<LeadDateRangeFilter>('all');
  const [sortBy, setSortBy] = useState<LeadSortKey>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [syncing, setSyncing] = useState(false);

  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    message: string;
  } | null>(null);

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<any | null>(null);
  const [formState, setFormState] = useState({
    title: '',
    contactName: '',
    email: '',
    phone: '',
    company: '',
    source: 'Inbound Web',
    stage: 'qualified',
    priority: 'medium',
    estimatedValue: '15000',
    assignedEmployeeId: '',
    followUpDate: '',
    notes: '',
    activityNote: '',
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Conversion Confirmation
  const [convertTarget, setConvertTarget] = useState<any | null>(null);
  const [convertingId, setConvertingId] = useState<number | null>(null);

  // Lead Detail & Timeline Drawer
  const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null);
  const [newTimelineNote, setNewTimelineNote] = useState('');
  const [timelineSubmitting, setTimelineSubmitting] = useState(false);
  const [inlineUpdatingId, setInlineUpdatingId] = useState<number | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const allLeads = bundle?.leads || [];
  const allCustomers = bundle?.customers || [];
  const employees = bundle?.employees || [];

  const availableSources = useMemo(() => extractLeadSources(allLeads), [allLeads]);
  const datalistSources = useMemo(() => {
    const merged = new Set<string>(DEFAULT_LEAD_SOURCES);
    for (const src of availableSources) merged.add(src);
    return Array.from(merged);
  }, [availableSources]);

  const selectedLead = useMemo(
    () => allLeads.find((l: any) => l.id === selectedLeadId) || null,
    [allLeads, selectedLeadId]
  );

  const linkedCustomer = useMemo(() => {
    if (!selectedLead?.convertedCustomerId || !canViewCrm) return null;
    return (
      allCustomers.find(
        (c: any) => Number(c.id) === Number(selectedLead.convertedCustomerId)
      ) || null
    );
  }, [selectedLead, allCustomers, canViewCrm]);

  const emailConflict = useMemo(
    () =>
      detectLeadEmailConflict(
        formState.email,
        allLeads,
        canViewCrm ? allCustomers : [],
        editingLead?.id ?? null
      ),
    [formState.email, allLeads, allCustomers, canViewCrm, editingLead?.id]
  );

  const pipelineStats = useMemo(
    () => computeLeadPipelineMetrics(allLeads, Date.now(), orgTimezone),
    [allLeads, orgTimezone]
  );

  const filteredLeads = useMemo(
    () =>
      filterAndSortLeads(allLeads, {
        stageFilter,
        priorityFilter,
        assigneeFilter,
        sourceFilter,
        dateRangeFilter,
        followUpFilter,
        todayIso: orgTodayIso,
        searchQuery,
        sortBy,
      }),
    [
      allLeads,
      stageFilter,
      priorityFilter,
      assigneeFilter,
      sourceFilter,
      dateRangeFilter,
      followUpFilter,
      orgTodayIso,
      searchQuery,
      sortBy,
    ]
  );

  const kanbanColumns = useMemo(() => {
    const grouped = groupLeadsByPipelineStage(filteredLeads);
    if (stageFilter !== 'all') {
      return grouped.filter((col) => col.id === stageFilter);
    }
    return grouped;
  }, [filteredLeads, stageFilter]);

  const pagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredLeads.length,
        currentPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredLeads.length, currentPage]
  );

  const paginatedLeads = useMemo(
    () => filteredLeads.slice(pagination.startIndex, pagination.endIndex),
    [filteredLeads, pagination.startIndex, pagination.endIndex]
  );

  const selectedTimelineEntries = useMemo(
    () => (selectedLead ? parseLeadTimeline(selectedLead.activityTimelineJson) : []),
    [selectedLead]
  );

  const handleSyncLeads = async () => {
    setSyncing(true);
    try {
      await refreshWorkspace();
      setToast({ tone: 'info', message: 'Lead pipeline synced with workspace database.' });
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Unable to refresh leads.' });
    } finally {
      setSyncing(false);
    }
  };

  const openCreateLead = (defaultStage = 'qualified') => {
    setEditingLead(null);
    setFormState({
      title: '',
      contactName: '',
      email: '',
      phone: '',
      company: '',
      source: 'Inbound Web',
      stage: defaultStage,
      priority: 'high',
      estimatedValue: '18500',
      assignedEmployeeId: employees[0]?.id ? String(employees[0].id) : '',
      followUpDate: getFutureIsoDate(3, Date.now(), orgTimezone),
      notes: '',
      activityNote: '',
    });
    setFormErrors({});
    setModalError(null);
    setModalOpen(true);
  };

  const openEditLead = (lead: any) => {
    setEditingLead(lead);
    setFormState({
      title: lead.title || '',
      contactName: lead.contactName || '',
      email: lead.email || '',
      phone: lead.phone || '',
      company: lead.company || '',
      source: lead.source || 'Inbound Web',
      stage: lead.stage || 'qualified',
      priority: lead.priority || 'medium',
      estimatedValue: String(lead.estimatedValue ?? '0'),
      assignedEmployeeId: lead.assignedEmployeeId ? String(lead.assignedEmployeeId) : '',
      followUpDate: lead.followUpDate || '',
      notes: lead.notes || '',
      activityNote: '',
    });
    setFormErrors({});
    setModalError(null);
    setModalOpen(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const validation = validateLeadForm(formState);
    if (!validation.isValid) {
      setFormErrors(validation.errors);
      return;
    }
    setFormErrors({});
    setSubmitting(true);

    try {
      const payload = {
        ...formState,
        assignedEmployeeId: formState.assignedEmployeeId
          ? Number(formState.assignedEmployeeId)
          : null,
      };
      if (editingLead) {
        await apiRequest(`/leads/${editingLead.id}`, {
          method: 'PUT',
          body: payload,
        });
        setToast({
          tone: 'success',
          message: `Updated opportunity "${formState.title.trim()}".`,
        });
      } else {
        await apiRequest('/leads', {
          method: 'POST',
          body: payload,
        });
        setToast({
          tone: 'success',
          message: `Created pipeline opportunity "${formState.title.trim()}".`,
        });
      }
      setModalOpen(false);
    } catch (err: any) {
      setModalError(err.message || 'Failed to save lead opportunity.');
    } finally {
      setSubmitting(false);
    }
  };

  const updateLeadFields = async (
    lead: any,
    overrides: Partial<{
      stage: string;
      priority: string;
      assignedEmployeeId: number | null;
      followUpDate: string | null;
      activityNote: string;
    }>,
    successMessage: string
  ) => {
    if (!canEdit) return;
    setInlineUpdatingId(lead.id);
    try {
      await apiRequest(`/leads/${lead.id}`, {
        method: 'PUT',
        body: {
          title: lead.title,
          contactName: lead.contactName,
          email: lead.email,
          phone: lead.phone,
          company: lead.company,
          source: lead.source,
          stage: overrides.stage !== undefined ? overrides.stage : lead.stage,
          priority:
            overrides.priority !== undefined
              ? overrides.priority
              : lead.priority || 'medium',
          estimatedValue: lead.estimatedValue,
          assignedEmployeeId:
            overrides.assignedEmployeeId !== undefined
              ? overrides.assignedEmployeeId
              : lead.assignedEmployeeId,
          followUpDate:
            overrides.followUpDate !== undefined
              ? overrides.followUpDate
              : lead.followUpDate,
          notes: lead.notes,
          ...(overrides.activityNote ? { activityNote: overrides.activityNote } : {}),
        },
      });
      setToast({
        tone: 'success',
        message: successMessage,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to update lead opportunity.',
      });
    } finally {
      setInlineUpdatingId(null);
    }
  };

  const handleQuickStageUpdate = async (lead: any, nextStage: string) => {
    if (!canEdit || lead.stage === nextStage) return;
    await updateLeadFields(
      lead,
      { stage: nextStage },
      `Moved "${lead.title}" to ${formatStageLabel(nextStage)}.`
    );
  };

  const handleConfirmConvertLead = async () => {
    if (!convertTarget) return;
    const lead = convertTarget;
    setConvertingId(lead.id);
    try {
      const res = await apiRequest(`/leads/${lead.id}/convert`, {
        method: 'POST',
      });
      setToast({
        tone: 'success',
        message: `Converted "${lead.title}" into Customer "${res.customer?.name}" (#${res.customer?.id}).`,
      });
      setConvertTarget(null);
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to convert lead to customer.',
      });
    } finally {
      setConvertingId(null);
    }
  };

  const handleAddTimelineActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !canEdit || !newTimelineNote.trim()) return;
    setTimelineSubmitting(true);
    try {
      await apiRequest(`/leads/${selectedLead.id}`, {
        method: 'PUT',
        body: {
          title: selectedLead.title,
          contactName: selectedLead.contactName,
          email: selectedLead.email,
          phone: selectedLead.phone,
          company: selectedLead.company,
          source: selectedLead.source,
          stage: selectedLead.stage,
          priority: selectedLead.priority,
          estimatedValue: selectedLead.estimatedValue,
          assignedEmployeeId: selectedLead.assignedEmployeeId,
          followUpDate: selectedLead.followUpDate,
          notes: selectedLead.notes,
          activityNote: newTimelineNote.trim(),
        },
      });
      setNewTimelineNote('');
      setToast({
        tone: 'success',
        message: 'Logged activity note to lead timeline.',
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to log timeline note.',
      });
    } finally {
      setTimelineSubmitting(false);
    }
  };

  const navigateToConvertedCustomer = (customerId: number) => {
    requestCrmCustomerFocus(customerId);
    setSelectedLeadId(null);
    setActiveModule('crm');
  };

  const resetFilters = () => {
    setSearchQuery('');
    setStageFilter('all');
    setPriorityFilter('all');
    setSourceFilter('all');
    setAssigneeFilter('all');
    setFollowUpFilter('all');
    setDateRangeFilter('all');
    setCurrentPage(1);
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Lead Pipeline">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded mb-4" />
              <div className="h-6 w-28 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Lead Pipeline"
        message={error}
        onRetry={() => refreshWorkspace()}
      />
    );
  }

  if (bundle && !canViewLeads) {
    return (
      <ErrorState
        title="Lead Pipeline Access Restricted"
        message={`Your active role (${effectiveRole.toUpperCase()}) does not have permission to view Lead Pipeline.`}
      />
    );
  }

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    stageFilter !== 'all' ||
    priorityFilter !== 'all' ||
    sourceFilter !== 'all' ||
    assigneeFilter !== 'all' ||
    followUpFilter !== 'all' ||
    dateRangeFilter !== 'all';

  return (
    <div className="space-y-6">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Lead Pipeline
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Manage sales inquiries, qualify active opportunities for{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {bundle?.organization?.name || 'your workspace'}
            </span>
            , schedule follow-ups, and convert won deals into CRM customer accounts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleSyncLeads}
            loading={syncing}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            className="whitespace-nowrap shrink-0"
          >
            Sync Leads
          </Button>
          {canViewCrm && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModule('crm')}
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              className="whitespace-nowrap shrink-0"
            >
              CRM &amp; Customers
            </Button>
          )}
          {canCreate && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => openCreateLead('qualified')}
              leftIcon={<Plus className="w-4 h-4" />}
              className="whitespace-nowrap shrink-0"
            >
              Capture Lead
            </Button>
          )}
        </div>
      </div>

      {!canCreate && !canEdit && (
        <AlertBanner tone="info" title="Read-only pipeline view">
          Your active role ({effectiveRole.toUpperCase()}) can view opportunities and activity timelines, but creating or modifying leads is restricted.
        </AlertBanner>
      )}

      {/* Pipeline KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Total Pipeline Leads"
          value={pipelineStats.totalCount}
          subtext={`${pipelineStats.stageCounts.new} new · ${pipelineStats.stageCounts.qualified} qualified · ${pipelineStats.openCount} open · ${pipelineStats.lostCount} lost`}
          badge={
            pipelineStats.stageCounts.new > 0 ? (
              <StatusBadge tone="info">{pipelineStats.stageCounts.new} new</StatusBadge>
            ) : undefined
          }
          icon={<Target className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
          onClick={() => {
            setStageFilter('all');
            setFollowUpFilter('all');
            setCurrentPage(1);
          }}
        />

        <KpiCard
          label="Open Pipeline Value"
          value={formatCurrency(pipelineStats.openPipelineValue)}
          subtext={`Gross funnel: ${formatCurrency(pipelineStats.totalPipelineValue)}`}
          icon={<ArrowUpRight className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />

        <KpiCard
          label="Converted & Won Deals"
          value={`${pipelineStats.wonCount} (${pipelineStats.conversionRate}%)`}
          subtext={`Won value: ${formatCurrency(pipelineStats.wonValue)} · ${pipelineStats.convertedCount} linked in CRM`}
          badge={
            pipelineStats.wonCount > 0 ? (
              <StatusBadge tone="success">{pipelineStats.wonCount} won</StatusBadge>
            ) : undefined
          }
          icon={<UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          onClick={() => {
            setStageFilter(stageFilter === 'won' ? 'all' : 'won');
            setCurrentPage(1);
          }}
        />

        <KpiCard
          label="Follow-Ups Due"
          value={pipelineStats.followUpsDueCount}
          subtext={
            pipelineStats.followUpsDueCount > 0
              ? `${pipelineStats.overdueFollowUpsCount} overdue · ${pipelineStats.dueTodayFollowUpsCount} due today`
              : 'All open leads on schedule'
          }
          badge={
            pipelineStats.overdueFollowUpsCount > 0 ? (
              <StatusBadge tone="warning">
                {pipelineStats.overdueFollowUpsCount} overdue
              </StatusBadge>
            ) : undefined
          }
          icon={<Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400" />}
          onClick={() => {
            setFollowUpFilter(followUpFilter === 'due_now' ? 'all' : 'due_now');
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Stage Filter, View Toggle, Search & Multi-Filters Container */}
      <Card padded={false} className="overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          {/* Top Strip: Stage Filters + List/Kanban View Toggle */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
            <div
              className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0"
              role="group"
              aria-label="Filter leads by pipeline stage"
            >
              <Button
                variant={stageFilter === 'all' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  setStageFilter('all');
                  setCurrentPage(1);
                }}
                className="whitespace-nowrap shrink-0"
              >
                All ({allLeads.length})
              </Button>
              {LEAD_PIPELINE_STAGES.map((st) => {
                const count = pipelineStats.stageCounts[st.id] || 0;
                const isSelected = stageFilter === st.id;
                return (
                  <Button
                    key={st.id}
                    variant={isSelected ? 'primary' : 'outline'}
                    size="sm"
                    onClick={() => {
                      setStageFilter(st.id);
                      setCurrentPage(1);
                    }}
                    className="whitespace-nowrap shrink-0"
                  >
                    {st.label} ({count})
                  </Button>
                );
              })}
            </div>

            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5 self-start lg:self-auto shrink-0"
              role="group"
              aria-label="Switch lead workspace view"
            >
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" aria-hidden="true" />
                List View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                aria-pressed={viewMode === 'kanban'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === 'kanban'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" aria-hidden="true" />
                Pipeline Board
              </button>
            </div>
          </div>

          {/* Search & Multi-Dimensional Filters */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="relative flex-1 xl:max-w-xs">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search leads by title, contact, email, company, source, or owner"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search deal, contact, email, source, owner..."
                className="nx-input min-h-[44px] sm:min-h-[38px] w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-violet-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Filter by lead source"
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Sources</option>
                {availableSources.map((src) => (
                  <option key={src} value={src}>
                    Source: {src}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by priority"
                value={priorityFilter}
                onChange={(e) => {
                  setPriorityFilter(e.target.value);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Priorities</option>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </Select>

              <Select
                aria-label="Filter by assigned owner"
                value={assigneeFilter}
                onChange={(e) => {
                  setAssigneeFilter(e.target.value);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Owners</option>
                <option value="unassigned">Unassigned</option>
                {employees.map((emp: any) => (
                  <option key={emp.id} value={String(emp.id)}>
                    {emp.fullName}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by follow-up status"
                value={followUpFilter}
                onChange={(e) => {
                  setFollowUpFilter(e.target.value as LeadFollowUpFilter);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Follow-Ups</option>
                <option value="due_now">Follow-Up: Due Now</option>
                <option value="overdue">Follow-Up: Overdue</option>
                <option value="today">Follow-Up: Today</option>
                <option value="upcoming">Follow-Up: Upcoming</option>
                <option value="none">Follow-Up: Unscheduled</option>
              </Select>

              <Select
                aria-label="Filter by created date range"
                value={dateRangeFilter}
                onChange={(e) => {
                  setDateRangeFilter(e.target.value as LeadDateRangeFilter);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">Created: All Time</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="90d">Last 90 Days</option>
              </Select>

              <Select
                aria-label="Sort leads"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as LeadSortKey);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="newest">Sort: Newest First</option>
                <option value="oldest">Sort: Oldest First</option>
                <option value="value_desc">Sort: Highest Value</option>
                <option value="value_asc">Sort: Lowest Value</option>
                <option value="priority">Sort: Priority</option>
                <option value="follow_up">Sort: Follow-Up Date</option>
                <option value="title">Sort: Title (A–Z)</option>
              </Select>

              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={resetFilters}
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                  className="whitespace-nowrap shrink-0"
                >
                  Reset
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Empty State or Records */}
        {filteredLeads.length === 0 ? (
          <EmptyState
            className="border-0 rounded-none"
            icon={<Target className="w-5 h-5" />}
            title={
              hasActiveFilters
                ? 'No leads match your current filters'
                : 'No leads in your pipeline yet'
            }
            description={
              hasActiveFilters
                ? 'Clear or adjust your stage, source, priority, owner, date range, or search filters to view matching deals.'
                : 'Capture your first sales opportunity to assign owners, track follow-ups, and convert qualified deals into CRM customers.'
            }
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Reset Filters
                </Button>
              ) : canCreate ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => openCreateLead('qualified')}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Capture First Lead
                </Button>
              ) : undefined
            }
          />
        ) : viewMode === 'kanban' ? (
          /* Pipeline / Kanban View */
          <div className="p-4 bg-slate-50/50 dark:bg-slate-950/30">
            <div className="flex gap-3.5 overflow-x-auto pb-2 snap-x">
              {kanbanColumns.map((col) => (
                <section
                  key={col.id}
                  aria-label={`${col.label} pipeline stage column`}
                  className="min-w-[270px] w-[285px] sm:w-[300px] shrink-0 snap-start rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col max-h-[680px]"
                >
                  <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-950/50 rounded-t-xl">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <StatusBadge tone={getStageTone(col.id)}>{col.label}</StatusBadge>
                        <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-400">
                          {col.count}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
                        {formatCurrency(col.totalValue)}
                      </div>
                    </div>
                    {canCreate && (
                      <Button
                        variant="icon"
                        size="sm"
                        onClick={() => openCreateLead(col.id)}
                        aria-label={`Add lead to ${col.label}`}
                        title={`Add lead to ${col.label}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>

                  <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                    {col.leads.length === 0 ? (
                      <div className="py-8 px-3 text-center text-[11px] text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                        No deals in {col.label}
                      </div>
                    ) : (
                      col.leads.map((l: any) => {
                        const priority = String(l.priority || 'medium');
                        const followUpState = classifyFollowUpStatus(
                          l.followUpDate,
                          orgTodayIso
                        );
                        const isOverdue =
                          followUpState === 'overdue' &&
                          l.stage !== 'won' &&
                          l.stage !== 'lost';
                        return (
                          <article
                            key={l.id}
                            className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 hover:border-violet-400/70 dark:hover:border-violet-500/50 transition-colors space-y-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedLeadId(l.id)}
                                className="text-left text-xs font-semibold text-slate-900 dark:text-white hover:text-violet-600 dark:hover:text-violet-400 transition-colors leading-snug cursor-pointer"
                              >
                                {l.title}
                              </button>
                              <StatusBadge tone={getPriorityTone(priority)}>
                                {priority}
                              </StatusBadge>
                            </div>

                            <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                              <div className="font-medium text-slate-700 dark:text-slate-300 truncate">
                                {l.contactName}
                                {l.company ? ` · ${l.company}` : ''}
                              </div>
                              <div className="font-mono truncate text-slate-500 dark:text-slate-400">
                                {l.email}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {l.source || 'Inbound Web'}
                              </span>
                              <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white shrink-0">
                                {formatCurrency(l.estimatedValue || 0)}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/80">
                              <span className="truncate text-slate-600 dark:text-slate-400">
                                {l.assignedToName || 'Unassigned'}
                              </span>
                              <span
                                className={`font-mono tabular-nums shrink-0 ${
                                  isOverdue
                                    ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {l.followUpDate || 'No date'}
                              </span>
                            </div>

                            {canEdit && (
                              <select
                                aria-label={`Move ${l.title} stage`}
                                value={l.stage}
                                disabled={inlineUpdatingId === l.id}
                                onChange={(e) => handleQuickStageUpdate(l, e.target.value)}
                                className="nx-select w-full min-h-[34px] rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                              >
                                {LEAD_PIPELINE_STAGES.map((st) => (
                                  <option key={st.id} value={st.id}>
                                    Stage: {st.label}
                                  </option>
                                ))}
                              </select>
                            )}

                            <div className="flex items-center justify-between gap-1.5 pt-0.5">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedLeadId(l.id)}
                                leftIcon={<Clock className="w-3 h-3" />}
                                className="!px-2 !py-1 !text-[11px]"
                              >
                                Details
                              </Button>

                              <div className="flex items-center gap-1">
                                {canEdit && (
                                  <Button
                                    variant="icon"
                                    size="sm"
                                    onClick={() => openEditLead(l)}
                                    aria-label={`Edit ${l.title}`}
                                    title={`Edit ${l.title}`}
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </Button>
                                )}

                                {l.convertedCustomerId ? (
                                  canViewCrm ? (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() =>
                                        navigateToConvertedCustomer(
                                          Number(l.convertedCustomerId)
                                        )
                                      }
                                      className="!px-2 !py-1 !text-[11px]"
                                    >
                                      CRM #{l.convertedCustomerId}
                                    </Button>
                                  ) : (
                                    <StatusBadge tone="success">
                                      CRM #{l.convertedCustomerId}
                                    </StatusBadge>
                                  )
                                ) : (
                                  canConvert && (
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      loading={convertingId === l.id}
                                      onClick={() => setConvertTarget(l)}
                                      className="!px-2.5 !py-1 !text-[11px]"
                                    >
                                      Convert
                                    </Button>
                                  )
                                )}
                              </div>
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto w-full">
              <table className="w-full text-left border-collapse">
                <caption className="sr-only">Lead pipeline opportunities table</caption>
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-3 px-4">
                      Deal &amp; Contact
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Source &amp; Priority
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Stage
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Owner &amp; Follow-Up
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Est. Value
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {paginatedLeads.map((l: any) => {
                    const followUpState = classifyFollowUpStatus(
                      l.followUpDate,
                      orgTodayIso
                    );
                    const priority = String(l.priority || 'medium');
                    return (
                      <tr
                        key={l.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => setSelectedLeadId(l.id)}
                            className="font-semibold text-left text-slate-900 dark:text-white hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer"
                          >
                            {l.title}
                          </button>
                          <div className="text-slate-500 dark:text-slate-400 text-[11px] mt-0.5">
                            {l.contactName}
                            {l.company ? ` · ${l.company}` : ''} ·{' '}
                            <span className="font-mono">{l.email}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-700 dark:text-slate-300 mb-1">
                            {l.source || 'Inbound Web'}
                          </div>
                          <StatusBadge tone={getPriorityTone(priority)}>
                            {priority} priority
                          </StatusBadge>
                        </td>
                        <td className="py-3.5 px-4">
                          {canEdit ? (
                            <select
                              aria-label={`Pipeline stage for ${l.title}`}
                              value={l.stage}
                              disabled={inlineUpdatingId === l.id}
                              onChange={(e) => handleQuickStageUpdate(l, e.target.value)}
                              className="nx-select min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                            >
                              {LEAD_PIPELINE_STAGES.map((st) => (
                                <option key={st.id} value={st.id}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <StatusBadge tone={getStageTone(l.stage)}>
                              {formatStageLabel(l.stage)}
                            </StatusBadge>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-800 dark:text-slate-200 font-medium">
                            {l.assignedToName || 'Unassigned'}
                          </div>
                          <div
                            className={`text-[11px] font-mono tabular-nums flex items-center gap-1.5 mt-0.5 ${
                              followUpState === 'overdue' &&
                              l.stage !== 'won' &&
                              l.stage !== 'lost'
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <Calendar className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{l.followUpDate || 'No follow-up'}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(l.estimatedValue || 0)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setSelectedLeadId(l.id)}
                              leftIcon={<Clock className="w-3.5 h-3.5" />}
                              aria-label={`Open timeline for ${l.title}`}
                            >
                              Timeline
                            </Button>

                            {canEdit && (
                              <Button
                                variant="icon"
                                size="sm"
                                onClick={() => openEditLead(l)}
                                aria-label={`Edit ${l.title}`}
                                title={`Edit ${l.title}`}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </Button>
                            )}

                            {l.convertedCustomerId ? (
                              canViewCrm ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    navigateToConvertedCustomer(
                                      Number(l.convertedCustomerId)
                                    )
                                  }
                                  leftIcon={
                                    <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                  }
                                  aria-label={`Open Customer #${l.convertedCustomerId} in CRM`}
                                >
                                  Customer #{l.convertedCustomerId}
                                </Button>
                              ) : (
                                <StatusBadge tone="success">
                                  Customer #{l.convertedCustomerId}
                                </StatusBadge>
                              )
                            ) : (
                              canConvert && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  loading={convertingId === l.id}
                                  onClick={() => setConvertTarget(l)}
                                  leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                                >
                                  Convert
                                </Button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards View (320px - 767px) */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {paginatedLeads.map((l: any) => {
                const priority = String(l.priority || 'medium');
                const followUpState = classifyFollowUpStatus(
                  l.followUpDate,
                  orgTodayIso
                );
                return (
                  <div key={l.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedLeadId(l.id)}
                          className="text-sm font-semibold text-left text-slate-900 dark:text-white hover:text-violet-600 dark:hover:text-violet-400 truncate block w-full cursor-pointer"
                        >
                          {l.title}
                        </button>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {l.contactName}
                          {l.company ? ` · ${l.company}` : ''}
                        </div>
                      </div>
                      <StatusBadge tone={getPriorityTone(priority)}>
                        {priority}
                      </StatusBadge>
                    </div>

                    <div className="text-xs font-mono text-slate-600 dark:text-slate-300 break-all">
                      {l.email}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-400">Est. Value</div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white mt-0.5">
                          {formatCurrency(l.estimatedValue || 0)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {l.source || 'Inbound Web'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Owner / Follow-Up</div>
                        <div className="text-slate-700 dark:text-slate-300 truncate mt-0.5">
                          {l.assignedToName || 'Unassigned'}
                        </div>
                        <div
                          className={`font-mono tabular-nums text-[11px] ${
                            followUpState === 'overdue' &&
                            l.stage !== 'won' &&
                            l.stage !== 'lost'
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {l.followUpDate || 'No follow-up'}
                        </div>
                      </div>
                    </div>

                    {canEdit ? (
                      <Select
                        aria-label={`Pipeline stage for ${l.title}`}
                        value={l.stage}
                        disabled={inlineUpdatingId === l.id}
                        onChange={(e) => handleQuickStageUpdate(l, e.target.value)}
                      >
                        {LEAD_PIPELINE_STAGES.map((st) => (
                          <option key={st.id} value={st.id}>
                            Stage: {st.label}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <div>
                        <StatusBadge tone={getStageTone(l.stage)}>
                          {formatStageLabel(l.stage)}
                        </StatusBadge>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedLeadId(l.id)}
                        leftIcon={<Clock className="w-3.5 h-3.5" />}
                        className="flex-1"
                      >
                        Timeline
                      </Button>

                      {canEdit && (
                        <Button
                          variant="icon"
                          size="sm"
                          onClick={() => openEditLead(l)}
                          aria-label={`Edit ${l.title}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </Button>
                      )}

                      {l.convertedCustomerId ? (
                        canViewCrm ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              navigateToConvertedCustomer(Number(l.convertedCustomerId))
                            }
                            leftIcon={
                              <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            }
                            className="flex-1"
                          >
                            Customer #{l.convertedCustomerId}
                          </Button>
                        ) : (
                          <StatusBadge tone="success">
                            Customer #{l.convertedCustomerId}
                          </StatusBadge>
                        )
                      ) : (
                        canConvert && (
                          <Button
                            variant="primary"
                            size="sm"
                            loading={convertingId === l.id}
                            onClick={() => setConvertTarget(l)}
                            leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                            className="flex-1"
                          >
                            Convert
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {viewMode === 'list' && (
          <TablePagination
            totalItems={filteredLeads.length}
            currentPage={pagination.currentPage}
            pageSize={PAGE_SIZE}
            onPageChange={setCurrentPage}
          />
        )}
      </Card>

      {/* Create / Edit Lead Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => !submitting && setModalOpen(false)}
        title={editingLead ? `Edit Lead — ${editingLead.title}` : 'Capture Sales Opportunity'}
        subtitle="Assign an owner, set estimated deal value, and schedule follow-up reminders."
        icon={<Target className="w-4 h-4" />}
        size="xl"
      >
        <form onSubmit={handleSaveLead} className="space-y-4" noValidate>
          {modalError && (
            <AlertBanner tone="error" onDismiss={() => setModalError(null)}>
              {modalError}
            </AlertBanner>
          )}

          {(emailConflict.duplicateLead || emailConflict.existingCustomer) && (
            <AlertBanner tone="warning" title="Existing record match detected">
              {emailConflict.duplicateLead && (
                <span>
                  Another pipeline lead (&ldquo;{emailConflict.duplicateLead.title}&rdquo;) already uses{' '}
                  <span className="font-mono">{formState.email.trim()}</span>.{' '}
                </span>
              )}
              {emailConflict.existingCustomer && (
                <span>
                  CRM Customer &ldquo;{emailConflict.existingCustomer.name}&rdquo; (#
                  {emailConflict.existingCustomer.id}) shares this email and will link automatically upon conversion.
                </span>
              )}
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Opportunity / Deal Title"
              required
              autoFocus
              value={formState.title}
              onChange={(e) => {
                setFormState({ ...formState, title: e.target.value });
                if (formErrors.title) setFormErrors({ ...formErrors, title: '' });
              }}
              error={formErrors.title}
              placeholder="e.g., Q4 Multi-Branch POS Rollout"
            />
            <Input
              label="Contact Person"
              required
              value={formState.contactName}
              onChange={(e) => {
                setFormState({ ...formState, contactName: e.target.value });
                if (formErrors.contactName) {
                  setFormErrors({ ...formErrors, contactName: '' });
                }
              }}
              error={formErrors.contactName}
              placeholder="e.g., Rohan Deshmukh"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Contact Email"
              type="email"
              required
              value={formState.email}
              onChange={(e) => {
                setFormState({ ...formState, email: e.target.value });
                if (formErrors.email) setFormErrors({ ...formErrors, email: '' });
              }}
              error={formErrors.email}
              placeholder="rohan@enterprise.co"
            />
            <Input
              label="Phone Number"
              type="tel"
              value={formState.phone}
              onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
              placeholder="+91 98200 11223"
            />
            <Input
              label="Company Name"
              value={formState.company}
              onChange={(e) => setFormState({ ...formState, company: e.target.value })}
              placeholder="Deshmukh Retail Group"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <Input
                label="Lead Source"
                list="nexora-lead-sources"
                value={formState.source}
                onChange={(e) => setFormState({ ...formState, source: e.target.value })}
                placeholder="Inbound Web"
              />
              <datalist id="nexora-lead-sources">
                {datalistSources.map((src) => (
                  <option key={src} value={src} />
                ))}
              </datalist>
            </div>
            <Select
              label="Pipeline Stage"
              value={formState.stage}
              onChange={(e) => setFormState({ ...formState, stage: e.target.value })}
            >
              {LEAD_PIPELINE_STAGES.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </Select>
            <Select
              label="Priority"
              value={formState.priority}
              onChange={(e) => setFormState({ ...formState, priority: e.target.value })}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
            <Input
              label="Est. Value"
              type="number"
              min="0"
              step="0.01"
              mono
              value={formState.estimatedValue}
              onChange={(e) => {
                setFormState({ ...formState, estimatedValue: e.target.value });
                if (formErrors.estimatedValue) {
                  setFormErrors({ ...formErrors, estimatedValue: '' });
                }
              }}
              error={formErrors.estimatedValue}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              label="Assigned Owner"
              value={formState.assignedEmployeeId}
              onChange={(e) =>
                setFormState({ ...formState, assignedEmployeeId: e.target.value })
              }
            >
              <option value="">Unassigned</option>
              {employees.map((emp: any) => (
                <option key={emp.id} value={emp.id}>
                  {emp.fullName} ({emp.designation})
                </option>
              ))}
            </Select>

            <div className="space-y-1.5">
              <Input
                label="Follow-Up Reminder Date"
                type="date"
                mono
                value={formState.followUpDate}
                onChange={(e) => {
                  setFormState({ ...formState, followUpDate: e.target.value });
                  if (formErrors.followUpDate) {
                    setFormErrors({ ...formErrors, followUpDate: '' });
                  }
                }}
                error={formErrors.followUpDate}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'Today', days: 0 },
                  { label: '+1d', days: 1 },
                  { label: '+3d', days: 3 },
                  { label: '+7d', days: 7 },
                  { label: '+14d', days: 14 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setFormState({
                        ...formState,
                        followUpDate: getFutureIsoDate(
                          preset.days,
                          Date.now(),
                          orgTimezone
                        ),
                      })
                    }
                    className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-violet-500 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
                {formState.followUpDate && (
                  <button
                    type="button"
                    onClick={() => setFormState({ ...formState, followUpDate: '' })}
                    className="px-2 py-0.5 rounded text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          <Textarea
            label="Qualification Notes"
            rows={3}
            value={formState.notes}
            onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
            placeholder="Budget confirmed, decision timeline, technical requirements..."
          />

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setModalOpen(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              {editingLead ? 'Save Changes' : 'Create Lead'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Lead-to-Customer Conversion Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(convertTarget)}
        onClose={() => !convertingId && setConvertTarget(null)}
        onConfirm={handleConfirmConvertLead}
        loading={Boolean(convertingId)}
        title={`Convert "${convertTarget?.title || 'lead'}" to CRM customer?`}
        description={
          convertTarget
            ? `This will create or link a CRM customer account for ${convertTarget.contactName} (${convertTarget.email}) with an initial lifetime value of ${formatCurrency(convertTarget.estimatedValue || 0)} and mark this lead as Won / Converted.`
            : ''
        }
        confirmLabel="Convert to Customer"
      />

      {/* Lead Details & Activity Timeline Drawer */}
      <Drawer
        isOpen={Boolean(selectedLead)}
        onClose={() => setSelectedLeadId(null)}
        ariaLabel="Lead Activity Timeline"
        closeLabel="Close lead timeline"
        eyebrow="Opportunity Details & Activity"
        title={selectedLead?.title || ''}
        size="lg"
        badge={
          selectedLead ? (
            <StatusBadge tone={getStageTone(selectedLead.stage)}>
              {formatStageLabel(selectedLead.stage)}
            </StatusBadge>
          ) : undefined
        }
        headerActions={
          canEdit && selectedLead ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openEditLead(selectedLead)}
              leftIcon={<Edit3 className="w-3.5 h-3.5" />}
            >
              Edit
            </Button>
          ) : undefined
        }
      >
        {selectedLead && (
          <>
            {/* Summary Overview Card */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Contact Person
                  </div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {selectedLead.contactName}
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-mono text-[11px] mt-1 break-all">
                    <Mail className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                    <span>{selectedLead.email}</span>
                  </div>
                  {selectedLead.phone && (
                    <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-mono text-[11px] mt-0.5">
                      <Phone className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                      <span>{selectedLead.phone}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Estimated Value</span>
                    <span className="font-mono tabular-nums font-bold text-violet-600 dark:text-violet-400 text-sm">
                      {formatCurrency(selectedLead.estimatedValue || 0)}
                    </span>
                  </div>
                  {selectedLead.company && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <Building2 className="w-3 h-3" aria-hidden="true" />
                        Company
                      </span>
                      <span className="text-slate-800 dark:text-slate-200 font-medium text-right">
                        {selectedLead.company}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Lead Source</span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {selectedLead.source || 'Inbound Web'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Inline Stage / Priority / Owner / Follow-Up Controls */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Pipeline Stage
                  </div>
                  {canEdit ? (
                    <Select
                      aria-label="Update lead stage in drawer"
                      value={selectedLead.stage}
                      disabled={inlineUpdatingId === selectedLead.id}
                      onChange={(e) => handleQuickStageUpdate(selectedLead, e.target.value)}
                      className="!min-h-[36px] !py-1 !text-xs"
                    >
                      {LEAD_PIPELINE_STAGES.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <StatusBadge tone={getStageTone(selectedLead.stage)}>
                      {formatStageLabel(selectedLead.stage)}
                    </StatusBadge>
                  )}
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Priority
                  </div>
                  {canEdit ? (
                    <Select
                      aria-label="Update lead priority in drawer"
                      value={selectedLead.priority || 'medium'}
                      disabled={inlineUpdatingId === selectedLead.id}
                      onChange={(e) =>
                        updateLeadFields(
                          selectedLead,
                          { priority: e.target.value },
                          `Updated priority for "${selectedLead.title}" to ${e.target.value}.`
                        )
                      }
                      className="!min-h-[36px] !py-1 !text-xs"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </Select>
                  ) : (
                    <StatusBadge tone={getPriorityTone(selectedLead.priority || 'medium')}>
                      {selectedLead.priority || 'medium'}
                    </StatusBadge>
                  )}
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Assigned Representative
                  </div>
                  {canEdit ? (
                    <Select
                      aria-label="Update assigned owner in drawer"
                      value={
                        selectedLead.assignedEmployeeId
                          ? String(selectedLead.assignedEmployeeId)
                          : ''
                      }
                      disabled={inlineUpdatingId === selectedLead.id}
                      onChange={(e) => {
                        const nextId = e.target.value ? Number(e.target.value) : null;
                        updateLeadFields(
                          selectedLead,
                          { assignedEmployeeId: nextId },
                          `Reassigned "${selectedLead.title}".`
                        );
                      }}
                      className="!min-h-[36px] !py-1 !text-xs"
                    >
                      <option value="">Unassigned</option>
                      {employees.map((emp: any) => (
                        <option key={emp.id} value={String(emp.id)}>
                          {emp.fullName}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <span className="text-slate-800 dark:text-slate-200 font-medium">
                      {selectedLead.assignedToName || 'Unassigned'}
                    </span>
                  )}
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Follow-Up Schedule
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {selectedLead.followUpDate || 'None scheduled'}
                    </span>
                    {canEdit && (
                      <div className="inline-flex items-center gap-1">
                        {[
                          { label: '+3d', days: 3 },
                          { label: '+7d', days: 7 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            disabled={inlineUpdatingId === selectedLead.id}
                            onClick={() =>
                              updateLeadFields(
                                selectedLead,
                                {
                                  followUpDate: getFutureIsoDate(
                                    preset.days,
                                    Date.now(),
                                    orgTimezone
                                  ),
                                  activityNote: `Rescheduled follow-up (${preset.label})`,
                                },
                                `Rescheduled follow-up for "${selectedLead.title}".`
                              )
                            }
                            className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:border-violet-500 cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Timestamps */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Created: {formatTimestampLabel(selectedLead.createdAt)}</span>
                <span>Last Updated: {formatTimestampLabel(selectedLead.updatedAt)}</span>
              </div>

              {selectedLead.notes && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Qualification Notes
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {selectedLead.notes}
                  </p>
                </div>
              )}

              {/* Conversion Status & Quick Actions */}
              {selectedLead.convertedCustomerId ? (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    <span className="font-semibold">
                      Converted to Customer #{selectedLead.convertedCustomerId}
                    </span>
                    {linkedCustomer ? ` (${linkedCustomer.name})` : ''}
                    {selectedLead.convertedAt
                      ? ` on ${formatTimestampLabel(selectedLead.convertedAt)}`
                      : ''}
                  </div>
                  {canViewCrm && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        navigateToConvertedCustomer(Number(selectedLead.convertedCustomerId))
                      }
                      leftIcon={
                        <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      }
                      rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    >
                      Open Customer #{selectedLead.convertedCustomerId} in CRM
                    </Button>
                  )}
                </div>
              ) : (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2">
                  {canEdit &&
                    selectedLead.stage !== 'lost' &&
                    selectedLead.stage !== 'won' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={inlineUpdatingId === selectedLead.id}
                        onClick={() => handleQuickStageUpdate(selectedLead, 'lost')}
                        leftIcon={<XCircle className="w-3.5 h-3.5 text-rose-500" />}
                      >
                        Mark Closed Lost
                      </Button>
                    )}
                  {canConvert && (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={convertingId === selectedLead.id}
                      onClick={() => setConvertTarget(selectedLead)}
                      leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                      rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    >
                      Convert Lead to Customer
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Log New Activity Note */}
            {canEdit && (
              <form onSubmit={handleAddTimelineActivity} className="space-y-2">
                <label
                  htmlFor="lead-timeline-note"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Log Call, Discovery, or Follow-Up Note
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="lead-timeline-note"
                    type="text"
                    value={newTimelineNote}
                    onChange={(e) => setNewTimelineNote(e.target.value)}
                    placeholder="e.g., Completed pricing walkthrough with procurement lead..."
                    className="nx-input min-h-[44px] sm:min-h-[38px] flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={timelineSubmitting}
                    disabled={!newTimelineNote.trim()}
                    leftIcon={<MessageSquarePlus className="w-3.5 h-3.5" />}
                    className="whitespace-nowrap shrink-0"
                  >
                    Log Activity
                  </Button>
                </div>
              </form>
            )}

            {/* Activity Entries */}
            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Activity History ({selectedTimelineEntries.length})
              </h4>
              {selectedTimelineEntries.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  No activity entries logged yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {selectedTimelineEntries.map((entry, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge tone="info">{entry.event}</StatusBadge>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400">
                          {entry.timestamp
                            ? new Date(entry.timestamp).toLocaleString()
                            : 'Recorded'}
                        </span>
                      </div>
                      {entry.detail && (
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                          {entry.detail}
                        </p>
                      )}
                      <div className="text-[11px] font-mono text-slate-400 break-all">
                        Actor: {entry.actorEmail}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>
    </div>
  );
};
