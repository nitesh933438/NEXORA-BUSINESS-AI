import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Clock,
  Edit3,
  MessageSquarePlus,
  Plus,
  Search,
  Target,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  canConvertLeadToCustomer,
  classifyFollowUpStatus,
  computeLeadPipelineMetrics,
  filterAndSortLeads,
  getFutureIsoDate,
  getTodayIsoDate,
  LEAD_PIPELINE_STAGES,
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

  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<LeadSortKey>('newest');
  const [currentPage, setCurrentPage] = useState(1);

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

  // Lead Timeline Drawer
  const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null);
  const [newTimelineNote, setNewTimelineNote] = useState('');
  const [timelineSubmitting, setTimelineSubmitting] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const allLeads = bundle?.leads || [];
  const employees = bundle?.employees || [];

  const selectedLead = useMemo(
    () => allLeads.find((l: any) => l.id === selectedLeadId) || null,
    [allLeads, selectedLeadId]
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
        searchQuery,
        sortBy,
      }),
    [allLeads, stageFilter, priorityFilter, assigneeFilter, searchQuery, sortBy]
  );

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

  const openCreateLead = () => {
    setEditingLead(null);
    setFormState({
      title: '',
      contactName: '',
      email: '',
      phone: '',
      company: '',
      source: 'Inbound Web',
      stage: 'qualified',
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

  const handleQuickStageUpdate = async (lead: any, nextStage: string) => {
    if (!canEdit || lead.stage === nextStage) return;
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
          stage: nextStage,
          priority: lead.priority || 'medium',
          estimatedValue: lead.estimatedValue,
          assignedEmployeeId: lead.assignedEmployeeId,
          followUpDate: lead.followUpDate,
          notes: lead.notes,
        },
      });
      setToast({
        tone: 'success',
        message: `Moved "${lead.title}" to ${formatStageLabel(nextStage)}.`,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to update lead stage.',
      });
    }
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
    setAssigneeFilter('all');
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
    assigneeFilter !== 'all';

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
            Track inbound deals, assign sales owners, manage follow-up schedules, and convert won opportunities into CRM customer accounts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
              onClick={openCreateLead}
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
          label="Open Pipeline Opportunities"
          value={pipelineStats.openCount}
          subtext={`${pipelineStats.totalCount} total · ${pipelineStats.lostCount} closed lost`}
          icon={<Target className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />

        <KpiCard
          label="Open Pipeline Value"
          value={formatCurrency(pipelineStats.openPipelineValue)}
          subtext={`Gross funnel: ${formatCurrency(pipelineStats.totalPipelineValue)}`}
          icon={<ArrowUpRight className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />

        <KpiCard
          label="Won & Converted Value"
          value={formatCurrency(pipelineStats.wonValue)}
          subtext={`${pipelineStats.wonCount} deal${pipelineStats.wonCount === 1 ? '' : 's'} won`}
          icon={<UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
        />

        <KpiCard
          label="Conversion Rate"
          value={`${pipelineStats.conversionRate}%`}
          subtext={
            pipelineStats.overdueFollowUpsCount > 0
              ? `${pipelineStats.overdueFollowUpsCount} overdue follow-up${pipelineStats.overdueFollowUpsCount === 1 ? '' : 's'}`
              : 'No overdue follow-ups'
          }
          badge={
            pipelineStats.overdueFollowUpsCount > 0 ? (
              <StatusBadge tone="warning">
                {pipelineStats.overdueFollowUpsCount} overdue
              </StatusBadge>
            ) : undefined
          }
          icon={<Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400" />}
        />
      </div>

      {/* Stage Filter, Search & Sort Container */}
      <Card padded={false} className="overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          {/* Stage Filter Strip */}
          <div
            className="flex items-center gap-1.5 overflow-x-auto pb-1"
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

          {/* Search & Secondary Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 sm:max-w-xs">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search leads by title, contact, email, company, or assignee"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search title, contact, company, owner..."
                className="nx-input min-h-[44px] sm:min-h-[38px] w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-violet-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                <option value="value_desc">Sort: Highest Value</option>
                <option value="priority">Sort: Priority</option>
                <option value="follow_up">Sort: Follow-Up Date</option>
              </Select>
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
                ? 'Clear or adjust your stage, priority, owner, or search filters to view matching deals.'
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
                  onClick={openCreateLead}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Capture First Lead
                </Button>
              ) : undefined
            }
          />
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
                    const followUpState = classifyFollowUpStatus(l.followUpDate, orgTodayIso);
                    const priority = String(l.priority || 'medium');
                    return (
                      <tr
                        key={l.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {l.title}
                          </div>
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
                              followUpState === 'overdue' && l.stage !== 'won' && l.stage !== 'lost'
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
                                    navigateToConvertedCustomer(Number(l.convertedCustomerId))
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
                const followUpState = classifyFollowUpStatus(l.followUpDate, orgTodayIso);
                return (
                  <div key={l.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {l.title}
                        </div>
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
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Owner / Follow-Up</div>
                        <div className="text-slate-700 dark:text-slate-300 truncate mt-0.5">
                          {l.assignedToName || 'Unassigned'}
                        </div>
                        <div
                          className={`font-mono tabular-nums text-[11px] ${
                            followUpState === 'overdue' && l.stage !== 'won' && l.stage !== 'lost'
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

        <TablePagination
          totalItems={filteredLeads.length}
          currentPage={pagination.currentPage}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
        />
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
            <Input
              label="Lead Source"
              value={formState.source}
              onChange={(e) => setFormState({ ...formState, source: e.target.value })}
              placeholder="Inbound Web"
            />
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

      {/* Lead Timeline & Conversion Drawer */}
      <Drawer
        isOpen={Boolean(selectedLead)}
        onClose={() => setSelectedLeadId(null)}
        ariaLabel="Lead Activity Timeline"
        closeLabel="Close lead timeline"
        eyebrow="Opportunity Timeline & Details"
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
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Contact</span>
                <span className="font-semibold text-slate-900 dark:text-white text-right break-all">
                  {selectedLead.contactName} ({selectedLead.email})
                </span>
              </div>
              {selectedLead.company && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Company</span>
                  <span className="text-slate-800 dark:text-slate-200">
                    {selectedLead.company}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Estimated Value</span>
                <span className="font-mono tabular-nums font-bold text-violet-600 dark:text-violet-400">
                  {formatCurrency(selectedLead.estimatedValue || 0)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Assigned Owner</span>
                <span className="text-slate-800 dark:text-slate-200">
                  {selectedLead.assignedToName || 'Unassigned'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Follow-Up Date</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {selectedLead.followUpDate || 'None scheduled'}
                </span>
              </div>
              {selectedLead.notes && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Qualification Notes
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {selectedLead.notes}
                  </p>
                </div>
              )}

              {selectedLead.convertedCustomerId ? (
                canViewCrm ? (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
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
                  </div>
                ) : null
              ) : (
                canConvert && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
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
                  </div>
                )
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
