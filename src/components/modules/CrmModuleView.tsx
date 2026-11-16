import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  Building2,
  Calendar,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Mail,
  MapPin,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  buildCrmContactsDirectory,
  buildCustomerArchivePayload,
  buildCustomersCsvContent,
  classifyFollowUpStatus,
  computeCustomerOverviewMetrics,
  consumeCrmCustomerFocus,
  CrmContactEntry,
  CustomerSortKey,
  filterAndSortCustomers,
  filterContactsDirectory,
  getFutureIsoDate,
  getTodayIsoDate,
  parseCustomersCsvText,
  resolveCrmPermissions,
  validateCustomerForm,
} from '../../lib/crmModule.ts';
import { computePaginationState, BadgeTone } from '../../lib/uiComponents.ts';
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
  TableContainer,
  TablePagination,
  Tabs,
  Textarea,
  ToastNotification,
} from '../ui/index.ts';

type CrmSubTab = 'active' | 'contacts' | 'archived';

const PAGE_SIZE = 8;

const DEFAULT_CSV_TEMPLATE =
  'name,email,company,phone,taxId,address,lifetimeValue\n' +
  'Aarav Mehta,aarav@solaris-tech.in,Solaris Tech Pvt Ltd,+91 98201 44110,27AABCS1429B1Z,"Bandra Kurla Complex, Mumbai",42000\n' +
  'Elena Rostova,elena@nordiccloud.io,Nordic Cloud AB,+46 8 501 22 90,SE556703748501,"Sveavagen 44, Stockholm",68500';

function getCustomerStatusTone(status: string): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'onboarding') return 'info';
  if (status === 'churn_risk') return 'warning';
  return 'neutral';
}

function formatCustomerStatusLabel(status: string): string {
  if (status === 'churn_risk') return 'Churn Risk';
  if (status === 'onboarding') return 'Onboarding';
  if (status === 'archived') return 'Archived';
  return 'Active';
}

export const CrmModuleView: React.FC = () => {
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
  const canViewCrm = permissions.crm.canView;
  const canViewLeads = permissions.leads.canView;
  const canCreate = permissions.crm.canCreate;
  const canEdit = permissions.crm.canEdit;
  const orgTimezone = bundle?.organization?.timezone || 'UTC';
  const orgTodayIso = getTodayIsoDate(Date.now(), orgTimezone);

  const [activeTab, setActiveTab] = useState<CrmSubTab>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'onboarding' | 'churn_risk'>('all');
  const [contactSourceFilter, setContactSourceFilter] = useState<'all' | 'customer' | 'lead'>('all');
  const [sortBy, setSortBy] = useState<CustomerSortKey>('newest');
  const [currentPage, setCurrentPage] = useState(1);

  // Toast feedback state
  const [toast, setToast] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; message: string } | null>(null);

  // Create / Edit Customer Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<any | null>(null);
  const [formState, setFormState] = useState({
    name: '',
    company: '',
    email: '',
    phone: '',
    address: '',
    taxId: '',
    status: 'active',
    lifetimeValue: '0',
    followUpDate: '',
    notes: '',
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Archive / Restore ConfirmDialog state
  const [archiveTarget, setArchiveTarget] = useState<any | null>(null);
  const [archiveSubmitting, setArchiveSubmitting] = useState(false);

  // CSV Import Modal state
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvRawText, setCsvRawText] = useState(DEFAULT_CSV_TEMPLATE);
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvResult, setCsvResult] = useState<any | null>(null);

  // Customer 360 Drawer state
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileCustomerId, setProfileCustomerId] = useState<number | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [customerProfile, setCustomerProfile] = useState<any | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const allCustomers = bundle?.customers || [];
  const allLeads = bundle?.leads || [];
  const allConsents = bundle?.contactConsents || [];

  const metrics = useMemo(
    () => computeCustomerOverviewMetrics(allCustomers, Date.now(), orgTimezone),
    [allCustomers, orgTimezone]
  );

  const filteredCustomers = useMemo(
    () =>
      filterAndSortCustomers(allCustomers, {
        archiveTab: activeTab === 'archived' ? 'archived' : 'active',
        statusFilter,
        searchQuery,
        sortBy,
      }),
    [allCustomers, activeTab, statusFilter, searchQuery, sortBy]
  );

  const contactsDirectory = useMemo(
    () => buildCrmContactsDirectory(allCustomers, allLeads, allConsents),
    [allCustomers, allLeads, allConsents]
  );

  const filteredContacts = useMemo(
    () =>
      filterContactsDirectory(contactsDirectory, {
        sourceFilter: contactSourceFilter,
        searchQuery,
      }),
    [contactsDirectory, contactSourceFilter, searchQuery]
  );

  const activeCollectionLength =
    activeTab === 'contacts' ? filteredContacts.length : filteredCustomers.length;

  const pagination = useMemo(
    () =>
      computePaginationState({
        totalItems: activeCollectionLength,
        currentPage,
        pageSize: PAGE_SIZE,
      }),
    [activeCollectionLength, currentPage]
  );

  const paginatedCustomers = useMemo(
    () => filteredCustomers.slice(pagination.startIndex, pagination.endIndex),
    [filteredCustomers, pagination.startIndex, pagination.endIndex]
  );

  const paginatedContacts = useMemo(
    () => filteredContacts.slice(pagination.startIndex, pagination.endIndex),
    [filteredContacts, pagination.startIndex, pagination.endIndex]
  );

  const handleOpenProfile = useCallback(
    async (customerId: number) => {
      setProfileCustomerId(customerId);
      setProfileOpen(true);
      setProfileLoading(true);
      setProfileError(null);
      setCustomerProfile(null);
      try {
        const data = await apiRequest(`/customers/${customerId}/profile`, {
          method: 'GET',
        });
        setCustomerProfile(data);
      } catch (err: any) {
        setProfileError(err.message || 'Unable to load customer 360 profile.');
      } finally {
        setProfileLoading(false);
      }
    },
    [apiRequest]
  );

  // Support cross-navigation from Leads ("View Customer #ID")
  useEffect(() => {
    if (!canViewCrm) return;
    const focusCustomerId = consumeCrmCustomerFocus();
    if (focusCustomerId && bundle) {
      handleOpenProfile(focusCustomerId);
    }
  }, [bundle, canViewCrm, handleOpenProfile]);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setFormState({
      name: '',
      company: '',
      email: '',
      phone: '',
      address: '',
      taxId: '',
      status: 'active',
      lifetimeValue: '0',
      followUpDate: getFutureIsoDate(7, Date.now(), orgTimezone),
      notes: '',
    });
    setFormErrors({});
    setModalError(null);
    setEditorOpen(true);
  };

  const openEditModal = (cust: any) => {
    setEditingCustomer(cust);
    setFormState({
      name: cust.name || '',
      company: cust.company || '',
      email: cust.email || '',
      phone: cust.phone || '',
      address: cust.address || '',
      taxId: cust.taxId || '',
      status: cust.status === 'archived' ? 'active' : cust.status || 'active',
      lifetimeValue: String(cust.lifetimeValue ?? '0'),
      followUpDate: cust.followUpDate || '',
      notes: cust.notes || '',
    });
    setFormErrors({});
    setModalError(null);
    setEditorOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const validation = validateCustomerForm(formState);
    if (!validation.isValid) {
      setFormErrors(validation.errors);
      return;
    }
    setFormErrors({});
    setSubmitting(true);

    try {
      if (editingCustomer) {
        const res = await apiRequest(`/customers/${editingCustomer.id}`, {
          method: 'PUT',
          body: formState,
        });
        if (profileOpen && customerProfile?.customer?.id === editingCustomer.id && res?.customer) {
          setCustomerProfile((prev: any) =>
            prev ? { ...prev, customer: res.customer } : prev
          );
        }
        setToast({
          tone: 'success',
          message: `Updated customer account for ${formState.name.trim()}.`,
        });
      } else {
        await apiRequest('/customers', {
          method: 'POST',
          body: formState,
        });
        setToast({
          tone: 'success',
          message: `Added customer account for ${formState.name.trim()}.`,
        });
      }
      setEditorOpen(false);
    } catch (err: any) {
      setModalError(err.message || 'Failed to save customer account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmArchiveToggle = async () => {
    if (!archiveTarget) return;
    const willArchive = !Boolean(archiveTarget.isArchived || archiveTarget.status === 'archived');
    setArchiveSubmitting(true);
    try {
      const payload = buildCustomerArchivePayload(archiveTarget, willArchive);
      await apiRequest(`/customers/${archiveTarget.id}`, {
        method: 'PUT',
        body: payload,
      });
      setToast({
        tone: 'success',
        message: willArchive
          ? `Archived ${archiveTarget.name}.`
          : `Restored ${archiveTarget.name} to Active Customers.`,
      });
      if (profileOpen && customerProfile?.customer?.id === archiveTarget.id) {
        handleOpenProfile(archiveTarget.id);
      }
      setArchiveTarget(null);
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Unable to update customer archive state.',
      });
    } finally {
      setArchiveSubmitting(false);
    }
  };

  const handleExportCsv = () => {
    if (filteredCustomers.length === 0) {
      setToast({
        tone: 'info',
        message: 'No customers match the current filter to export.',
      });
      return;
    }
    const csvContent = buildCustomersCsvContent(filteredCustomers);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexora-customers-${orgTodayIso}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setToast({
      tone: 'success',
      message: `Exported ${filteredCustomers.length} customer record${filteredCustomers.length === 1 ? '' : 's'} to CSV.`,
    });
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        setCsvRawText(ev.target.result);
        setCsvError(null);
      }
    };
    reader.readAsText(file);
    input.value = '';
  };

  const handleImportCsvSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvError(null);
    setCsvResult(null);

    const parsed = parseCustomersCsvText(csvRawText);
    if (parsed.error) {
      setCsvError(parsed.error);
      return;
    }

    setCsvImporting(true);
    try {
      const res = await apiRequest('/customers/import-csv', {
        method: 'POST',
        body: { csvText: csvRawText },
      });
      setCsvResult(res);
      setToast({
        tone: 'success',
        message: `CSV import complete: ${res.importedCount} created, ${res.skippedDuplicates?.length || 0} duplicates skipped.`,
      });
    } catch (err: any) {
      setCsvError(err.message || 'CSV import failed.');
    } finally {
      setCsvImporting(false);
    }
  };

  const handleContactAction = (entry: CrmContactEntry) => {
    if (entry.sourceType === 'customer') {
      handleOpenProfile(entry.sourceId);
      return;
    }
    if (entry.convertedCustomerId) {
      handleOpenProfile(entry.convertedCustomerId);
      return;
    }
    if (canViewLeads) {
      setActiveModule('leads');
    }
  };

  const resetFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setContactSourceFilter('all');
    setCurrentPage(1);
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading CRM & Customers">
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
        title="Unable to load CRM workspace"
        message={error}
        onRetry={() => refreshWorkspace()}
      />
    );
  }

  if (bundle && !canViewCrm) {
    return (
      <ErrorState
        title="CRM Access Restricted"
        message={`Your active role (${effectiveRole.toUpperCase()}) does not have permission to view CRM & Customers.`}
      />
    );
  }

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    (activeTab === 'active' && statusFilter !== 'all') ||
    (activeTab === 'contacts' && contactSourceFilter !== 'all');

  const crmTabs = [
    {
      id: 'active' as const,
      label: 'Customers',
      icon: <UserCheck className="w-3.5 h-3.5" />,
      badge: metrics.activeCount,
    },
    {
      id: 'contacts' as const,
      label: 'Contacts',
      icon: <Users className="w-3.5 h-3.5" />,
      badge: contactsDirectory.length,
    },
    {
      id: 'archived' as const,
      label: 'Archived',
      icon: <Archive className="w-3.5 h-3.5" />,
      badge: metrics.archivedCount,
    },
  ];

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
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            CRM &amp; Customers
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Manage verified customer accounts, contacts directory, GST/Tax IDs, scheduled follow-ups, and 360° commercial history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canViewLeads && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModule('leads')}
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              className="whitespace-nowrap shrink-0"
            >
              Lead Pipeline
            </Button>
          )}

          {activeTab !== 'contacts' && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              className="whitespace-nowrap shrink-0"
            >
              Export CSV
            </Button>
          )}

          {canCreate && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCsvResult(null);
                  setCsvError(null);
                  setCsvModalOpen(true);
                }}
                leftIcon={<Upload className="w-3.5 h-3.5" />}
                className="whitespace-nowrap shrink-0"
              >
                Import CSV
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={openCreateModal}
                leftIcon={<Plus className="w-4 h-4" />}
                className="whitespace-nowrap shrink-0"
              >
                Add Customer
              </Button>
            </>
          )}
        </div>
      </div>

      {!canCreate && !canEdit && (
        <AlertBanner tone="info" title="Read-only CRM access">
          Your active role ({effectiveRole.toUpperCase()}) can view customer 360° profiles and contacts, while creating or editing customer accounts requires Manager, Admin, or Owner permissions.
        </AlertBanner>
      )}

      {/* Overview KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Active Customers"
          value={metrics.activeCount}
          subtext={`${metrics.archivedCount} archived · ${metrics.onboardingCount} onboarding`}
          icon={<UserCheck className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />

        <KpiCard
          label="Cumulative Customer LTV"
          value={formatCurrency(metrics.totalLifetimeValue)}
          subtext="Updated on invoice settlements"
          icon={<Building2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
        />

        <KpiCard
          label="Scheduled Follow-Ups"
          value={metrics.followUpsDueCount}
          subtext={
            metrics.overdueFollowUpsCount > 0
              ? `${metrics.overdueFollowUpsCount} overdue reminder${metrics.overdueFollowUpsCount === 1 ? '' : 's'}`
              : 'All reminders on schedule'
          }
          badge={
            metrics.overdueFollowUpsCount > 0 ? (
              <StatusBadge tone="warning">
                {metrics.overdueFollowUpsCount} overdue
              </StatusBadge>
            ) : undefined
          }
          icon={<Calendar className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />

        <KpiCard
          label="Tax / GST Verified"
          value={metrics.taxVerifiedCount}
          subtext={`${metrics.churnRiskCount} flagged churn risk`}
          icon={<FileSpreadsheet className="w-4 h-4 text-slate-500 dark:text-slate-400" />}
        />
      </div>

      {/* Navigation Tabs + Filters */}
      <Card padded={false} className="overflow-hidden">
        <div className="px-4 pt-2 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
          <Tabs
            tabs={crmTabs}
            activeTab={activeTab}
            onChange={(nextTab) => {
              setActiveTab(nextTab);
              setCurrentPage(1);
            }}
            ariaLabel="CRM views"
            className="border-b-0"
          />

          <div className="flex flex-wrap items-center gap-2.5 pb-3 lg:pb-2">
            <div className="relative flex-1 sm:flex-initial min-w-[200px]">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label={
                  activeTab === 'contacts'
                    ? 'Search contacts by name, email, phone, or company'
                    : 'Search customers by name, email, company, phone, or GST ID'
                }
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder={
                  activeTab === 'contacts'
                    ? 'Search contacts, email, company...'
                    : 'Search name, email, company, GST...'
                }
                className="nx-input min-h-[44px] sm:min-h-[38px] w-full sm:w-64 pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-violet-500"
              />
            </div>

            {activeTab === 'active' && (
              <Select
                aria-label="Filter by customer status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as any);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="onboarding">Onboarding</option>
                <option value="churn_risk">Churn Risk</option>
              </Select>
            )}

            {activeTab === 'contacts' && (
              <Select
                aria-label="Filter contacts by source"
                value={contactSourceFilter}
                onChange={(e) => {
                  setContactSourceFilter(e.target.value as any);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Sources</option>
                <option value="customer">Customer Contacts</option>
                <option value="lead">Lead Contacts</option>
              </Select>
            )}

            {activeTab !== 'contacts' && (
              <Select
                aria-label="Sort customers"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as CustomerSortKey);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="newest">Sort: Newest First</option>
                <option value="ltv">Sort: Highest LTV</option>
                <option value="name">Sort: Alphabetical</option>
                <option value="follow_up">Sort: Follow-Up Date</option>
              </Select>
            )}
          </div>
        </div>

        {/* Tab Panel Content */}
        {activeTab === 'contacts' ? (
          filteredContacts.length === 0 ? (
            <EmptyState
              className="border-0 rounded-none"
              icon={<Users className="w-5 h-5" />}
              title={
                hasActiveFilters
                  ? 'No contacts match your current filter'
                  : 'No contacts recorded yet'
              }
              description={
                hasActiveFilters
                  ? 'Clear your search or source filter to view all customer and lead contacts.'
                  : 'Contacts appear here automatically from your CRM customer accounts and lead pipeline.'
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
                    onClick={openCreateModal}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add Customer Contact
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop Contacts Table */}
              <div className="hidden md:block overflow-x-auto w-full">
                <table className="w-full text-left border-collapse">
                  <caption className="sr-only">
                    Unified CRM contacts directory from customers and leads
                  </caption>
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th scope="col" className="py-3 px-4">
                        Contact
                      </th>
                      <th scope="col" className="py-3 px-4">
                        Account / Company
                      </th>
                      <th scope="col" className="py-3 px-4">
                        Email &amp; Phone
                      </th>
                      <th scope="col" className="py-3 px-4">
                        Origin &amp; State
                      </th>
                      <th scope="col" className="py-3 px-4 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {paginatedContacts.map((entry) => (
                      <tr
                        key={entry.key}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {entry.name}
                          </div>
                          {entry.followUpDate && (
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                              Follow-up: {entry.followUpDate}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {entry.company || 'Independent Contact'}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {entry.email}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {entry.phone || 'No phone on file'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              tone={entry.sourceType === 'customer' ? 'info' : 'neutral'}
                            >
                              {entry.sourceType === 'customer' ? 'Customer' : 'Lead'}
                            </StatusBadge>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                              {entry.roleOrStage.replace('_', ' ')}
                            </span>
                            {entry.whatsappConsent && (
                              <StatusBadge
                                tone={
                                  entry.whatsappConsent === 'opt_in' ? 'success' : 'warning'
                                }
                              >
                                WA {entry.whatsappConsent === 'opt_in' ? 'Opt-In' : 'Opt-Out'}
                              </StatusBadge>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {entry.sourceType === 'customer' || entry.convertedCustomerId || canViewLeads ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleContactAction(entry)}
                              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                              aria-label={`Open ${entry.name} record`}
                            >
                              {entry.sourceType === 'customer' || entry.convertedCustomerId
                                ? 'Customer 360°'
                                : 'View in Leads'}
                            </Button>
                          ) : (
                            <span className="text-[11px] text-slate-400">Restricted</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Contacts Cards */}
              <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                {paginatedContacts.map((entry) => (
                  <div key={entry.key} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {entry.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {entry.company || 'Independent Contact'}
                        </div>
                      </div>
                      <StatusBadge tone={entry.sourceType === 'customer' ? 'info' : 'neutral'}>
                        {entry.sourceType === 'customer' ? 'Customer' : 'Lead'}
                      </StatusBadge>
                    </div>
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-300 space-y-1 break-all">
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{entry.email}</span>
                      </div>
                      {entry.phone && (
                        <div className="flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{entry.phone}</span>
                        </div>
                      )}
                    </div>
                    {(entry.sourceType === 'customer' || entry.convertedCustomerId || canViewLeads) && (
                      <Button
                        variant="secondary"
                        size="sm"
                        fullWidth
                        onClick={() => handleContactAction(entry)}
                        rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                      >
                        {entry.sourceType === 'customer' || entry.convertedCustomerId
                          ? 'Open Customer 360°'
                          : 'Open in Lead Pipeline'}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )
        ) : filteredCustomers.length === 0 ? (
          <EmptyState
            className="border-0 rounded-none"
            icon={
              activeTab === 'archived' ? (
                <Archive className="w-5 h-5" />
              ) : (
                <UserCheck className="w-5 h-5" />
              )
            }
            title={
              hasActiveFilters
                ? 'No customers match your current filters'
                : activeTab === 'archived'
                  ? 'No archived customer accounts'
                  : 'No customers in this workspace yet'
            }
            description={
              hasActiveFilters
                ? 'Adjust or reset your search query and status filters to see matching records.'
                : activeTab === 'archived'
                  ? 'Archived accounts appear here and can be restored to active service anytime.'
                  : 'Create your first customer account or import a CSV batch to track orders, quotations, and invoices.'
            }
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Reset Filters
                </Button>
              ) : activeTab === 'active' && canCreate ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setCsvResult(null);
                      setCsvError(null);
                      setCsvModalOpen(true);
                    }}
                    leftIcon={<Upload className="w-3.5 h-3.5" />}
                  >
                    Import CSV
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={openCreateModal}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add First Customer
                  </Button>
                </div>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Desktop Customers Table */}
            <div className="hidden md:block overflow-x-auto w-full">
              <table className="w-full text-left border-collapse">
                <caption className="sr-only">
                  Customer directory table
                </caption>
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-3 px-4">
                      Customer &amp; Company
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Contact &amp; Tax ID
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Status
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Follow-Up
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Lifetime Value
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {paginatedCustomers.map((c: any) => {
                    const followUpState = classifyFollowUpStatus(c.followUpDate, orgTodayIso);
                    const isCustArchived = Boolean(c.isArchived || c.status === 'archived');
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {c.name}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                            <Building2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{c.company || 'Independent Account'}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-700 dark:text-slate-300 font-mono text-[11px]">
                            {c.email}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 text-[11px] font-mono mt-0.5">
                            {c.phone || 'No phone'}
                            {c.taxId ? ` · GST: ${c.taxId}` : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge tone={getCustomerStatusTone(c.status)}>
                            {formatCustomerStatusLabel(c.status)}
                          </StatusBadge>
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums text-[11px]">
                          {c.followUpDate ? (
                            <span
                              className={`inline-flex items-center gap-1.5 ${
                                followUpState === 'overdue'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : followUpState === 'today'
                                    ? 'text-violet-600 dark:text-violet-400 font-semibold'
                                    : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              <Calendar className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>{c.followUpDate}</span>
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(c.lifetimeValue || 0)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenProfile(c.id)}
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                              aria-label={`View 360 profile for ${c.name}`}
                            >
                              360°
                            </Button>
                            {canEdit && (
                              <>
                                <Button
                                  variant="icon"
                                  size="sm"
                                  onClick={() => openEditModal(c)}
                                  aria-label={`Edit ${c.name}`}
                                  title={`Edit ${c.name}`}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  variant="icon"
                                  size="sm"
                                  onClick={() => setArchiveTarget(c)}
                                  aria-label={
                                    isCustArchived
                                      ? `Restore ${c.name}`
                                      : `Archive ${c.name}`
                                  }
                                  title={
                                    isCustArchived ? 'Restore Customer' : 'Archive Customer'
                                  }
                                >
                                  {isCustArchived ? (
                                    <RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                                  )}
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Customer Cards (320px - 767px) */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {paginatedCustomers.map((c: any) => {
                const isCustArchived = Boolean(c.isArchived || c.status === 'archived');
                const followUpState = classifyFollowUpStatus(c.followUpDate, orgTodayIso);
                return (
                  <div key={c.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {c.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                          <Building2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {c.company || 'Independent Account'}
                          </span>
                        </div>
                      </div>
                      <StatusBadge tone={getCustomerStatusTone(c.status)}>
                        {formatCustomerStatusLabel(c.status)}
                      </StatusBadge>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-400">Lifetime Value</div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white mt-0.5">
                          {formatCurrency(c.lifetimeValue || 0)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-400">Follow-Up</div>
                        <div
                          className={`font-mono tabular-nums mt-0.5 ${
                            followUpState === 'overdue'
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {c.followUpDate || '—'}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs font-mono text-slate-600 dark:text-slate-300 space-y-0.5 break-all">
                      <div>{c.email}</div>
                      {(c.phone || c.taxId) && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {c.phone || 'No phone'}
                          {c.taxId ? ` · GST: ${c.taxId}` : ''}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        fullWidth
                        onClick={() => handleOpenProfile(c.id)}
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                      >
                        360° View
                      </Button>
                      {canEdit && (
                        <>
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={() => openEditModal(c)}
                            aria-label={`Edit ${c.name}`}
                          >
                            <Edit3 className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={() => setArchiveTarget(c)}
                            aria-label={
                              isCustArchived
                                ? `Restore ${c.name}`
                                : `Archive ${c.name}`
                            }
                          >
                            {isCustArchived ? (
                              <RotateCcw className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            )}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <TablePagination
          totalItems={activeCollectionLength}
          currentPage={pagination.currentPage}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
        />
      </Card>

      {/* Create / Edit Customer Modal */}
      <Modal
        isOpen={editorOpen}
        onClose={() => !submitting && setEditorOpen(false)}
        title={
          editingCustomer
            ? `Edit Customer — ${editingCustomer.name}`
            : 'Add Customer Account'
        }
        subtitle="Workspace duplicate email validation is automatically enforced."
        icon={<UserCheck className="w-4 h-4" />}
        size="xl"
      >
        <form onSubmit={handleSaveCustomer} className="space-y-4" noValidate>
          {modalError && (
            <AlertBanner
              tone="error"
              onDismiss={() => setModalError(null)}
            >
              {modalError}
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Full Name / Primary Contact"
              required
              autoFocus
              value={formState.name}
              onChange={(e) => {
                setFormState({ ...formState, name: e.target.value });
                if (formErrors.name) setFormErrors({ ...formErrors, name: '' });
              }}
              error={formErrors.name}
              placeholder="e.g., Vikramaditya Rao"
            />
            <Input
              label="Company / Legal Entity"
              value={formState.company}
              onChange={(e) => setFormState({ ...formState, company: e.target.value })}
              placeholder="e.g., Apex Industrial Logistics Ltd"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Email Address"
              type="email"
              required
              value={formState.email}
              onChange={(e) => {
                setFormState({ ...formState, email: e.target.value });
                if (formErrors.email) setFormErrors({ ...formErrors, email: '' });
              }}
              error={formErrors.email}
              placeholder="billing@company.com"
            />
            <Input
              label="Phone / WhatsApp Number"
              type="tel"
              value={formState.phone}
              onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
              placeholder="+1 (555) 234-5678"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="GST / Tax ID"
              mono
              value={formState.taxId}
              onChange={(e) => setFormState({ ...formState, taxId: e.target.value })}
              placeholder="27AAACN1234F1Z5"
            />
            <Select
              label="Account Status"
              value={formState.status}
              onChange={(e) => setFormState({ ...formState, status: e.target.value })}
            >
              <option value="active">Active</option>
              <option value="onboarding">Onboarding</option>
              <option value="churn_risk">Churn Risk</option>
            </Select>
            <Input
              label="Next Follow-Up Date"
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Lifetime Value"
              type="number"
              min="0"
              step="0.01"
              mono
              value={formState.lifetimeValue}
              onChange={(e) => {
                setFormState({ ...formState, lifetimeValue: e.target.value });
                if (formErrors.lifetimeValue) {
                  setFormErrors({ ...formErrors, lifetimeValue: '' });
                }
              }}
              error={formErrors.lifetimeValue}
            />
            <div className="sm:col-span-2">
              <Input
                label="Billing & Shipping Address"
                value={formState.address}
                onChange={(e) => setFormState({ ...formState, address: e.target.value })}
                placeholder="Street address, Suite, City, State, Postal Code, Country"
              />
            </div>
          </div>

          <Textarea
            label="Account Notes & Commercial Terms"
            rows={3}
            value={formState.notes}
            onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
            placeholder="Key decision makers, Net-30 payment terms, delivery instructions..."
          />

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditorOpen(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={submitting}>
              {editingCustomer ? 'Save Changes' : 'Create Customer'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Archive / Restore Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(archiveTarget)}
        onClose={() => !archiveSubmitting && setArchiveTarget(null)}
        onConfirm={handleConfirmArchiveToggle}
        loading={archiveSubmitting}
        danger={
          archiveTarget
            ? !Boolean(archiveTarget.isArchived || archiveTarget.status === 'archived')
            : false
        }
        title={
          archiveTarget &&
          Boolean(archiveTarget.isArchived || archiveTarget.status === 'archived')
            ? `Restore ${archiveTarget.name}?`
            : `Archive ${archiveTarget?.name || 'customer'}?`
        }
        description={
          archiveTarget &&
          Boolean(archiveTarget.isArchived || archiveTarget.status === 'archived')
            ? 'This customer account will return to your Active Customers directory and be selectable on new orders and invoices.'
            : 'Archiving removes this customer from your active directory while preserving their full 360° ledger, invoices, and audit trail. You can restore them anytime from the Archived tab.'
        }
        confirmLabel={
          archiveTarget &&
          Boolean(archiveTarget.isArchived || archiveTarget.status === 'archived')
            ? 'Restore Account'
            : 'Archive Account'
        }
      />

      {/* Batch CSV Import Modal */}
      <Modal
        isOpen={csvModalOpen}
        onClose={() => !csvImporting && setCsvModalOpen(false)}
        title="Import Customers from CSV"
        subtitle="Upload a CSV file or paste rows below. Existing workspace emails are automatically skipped."
        icon={<FileSpreadsheet className="w-4 h-4" />}
        size="xl"
      >
        <form onSubmit={handleImportCsvSubmit} className="space-y-4">
          {csvError && (
            <AlertBanner tone="error" onDismiss={() => setCsvError(null)}>
              {csvError}
            </AlertBanner>
          )}

          <div>
            <label
              htmlFor="crm-csv-file-upload"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Upload CSV File (optional)
            </label>
            <input
              id="crm-csv-file-upload"
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileUpload}
              className="block w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-violet-600 file:text-white hover:file:bg-violet-500 file:cursor-pointer"
            />
          </div>

          <Textarea
            label="CSV Payload (Required headers: name, email)"
            rows={6}
            value={csvRawText}
            onChange={(e) => setCsvRawText(e.target.value)}
            className="font-mono text-xs"
          />

          {csvResult && (
            <AlertBanner
              tone={csvResult.validationErrors?.length ? 'warning' : 'success'}
              title={`Import complete: ${csvResult.importedCount} customer${csvResult.importedCount === 1 ? '' : 's'} created`}
            >
              <div className="space-y-1">
                {csvResult.skippedDuplicates?.length > 0 && (
                  <div className="font-mono text-[11px]">
                    Skipped duplicates: {csvResult.skippedDuplicates.join(', ')}
                  </div>
                )}
                {csvResult.validationErrors?.length > 0 && (
                  <div className="font-mono text-[11px]">
                    Validation errors: {csvResult.validationErrors.join(' | ')}
                  </div>
                )}
              </div>
            </AlertBanner>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCsvModalOpen(false)}
              disabled={csvImporting}
            >
              Close
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={csvImporting}
              leftIcon={<Upload className="w-3.5 h-3.5" />}
            >
              Validate &amp; Import CSV
            </Button>
          </div>
        </form>
      </Modal>

      {/* Customer 360° Commercial Dossier Slide-Over Drawer */}
      <Drawer
        isOpen={profileOpen}
        onClose={() => setProfileOpen(false)}
        ariaLabel="Customer 360 Profile"
        closeLabel="Close customer profile"
        eyebrow="Customer 360° Profile"
        title={customerProfile?.customer?.name || 'Customer Account'}
        size="xl"
        badge={
          customerProfile?.customer ? (
            <StatusBadge tone={getCustomerStatusTone(customerProfile.customer.status)}>
              {formatCustomerStatusLabel(customerProfile.customer.status)}
            </StatusBadge>
          ) : undefined
        }
        headerActions={
          canEdit && customerProfile?.customer ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openEditModal(customerProfile.customer)}
              leftIcon={<Edit3 className="w-3.5 h-3.5" />}
            >
              Edit
            </Button>
          ) : undefined
        }
      >
        {profileLoading ? (
          <SkeletonLoader rows={5} />
        ) : profileError ? (
          <ErrorState
            title="Unable to load customer 360° profile"
            message={profileError}
            onRetry={
              profileCustomerId
                ? () => handleOpenProfile(profileCustomerId)
                : undefined
            }
          />
        ) : !customerProfile?.customer ? null : (
          <>
            {/* Contact & Tax Metadata */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5 text-xs">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Primary Contact
                </div>
                <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 break-all">
                  <Mail className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                  <span>{customerProfile.customer.email}</span>
                </div>
                <div className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{customerProfile.customer.phone || 'Not provided'}</span>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5 text-xs">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Company &amp; Tax ID
                </div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {customerProfile.customer.company || 'Independent Account'}
                </div>
                <div className="font-mono text-slate-600 dark:text-slate-400">
                  Tax ID: {customerProfile.customer.taxId || 'Unregistered'}
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5 text-xs">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Address &amp; Follow-Up
                </div>
                <div className="text-slate-700 dark:text-slate-300 flex items-start gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span>
                    {customerProfile.customer.address || 'No billing address on file'}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-violet-600 dark:text-violet-400 text-[11px]">
                  Follow-up: {customerProfile.customer.followUpDate || 'None scheduled'}
                </div>
              </div>
            </div>

            {customerProfile.customer.notes && (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Account Notes
                </div>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {customerProfile.customer.notes}
                </p>
              </div>
            )}

            {/* Commercial Summary Counters */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <KpiCard
                label="Lifetime Value"
                value={formatCurrency(customerProfile.customer.lifetimeValue || 0)}
              />
              <KpiCard
                label="Sales Orders & Quotes"
                value={`${customerProfile.orders?.length || 0} / ${customerProfile.quotations?.length || 0}`}
              />
              <KpiCard
                label="Invoices & Payments"
                value={`${customerProfile.invoices?.length || 0} (${customerProfile.payments?.length || 0} paid)`}
              />
            </div>

            {/* Converted Lead Attribution */}
            {canViewLeads && customerProfile.convertedLeads?.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Converted Lead Attribution ({customerProfile.convertedLeads.length})
                </h4>
                <div className="space-y-2">
                  {customerProfile.convertedLeads.map((ld: any) => (
                    <div
                      key={ld.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {ld.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Source: {ld.source} · Est.{' '}
                          <span className="font-mono tabular-nums">
                            {formatCurrency(ld.estimatedValue || 0)}
                          </span>
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setProfileOpen(false);
                          setActiveModule('leads');
                        }}
                        rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                      >
                        Leads
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Customer Invoices */}
            <div>
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Customer Invoices ({customerProfile.invoices?.length || 0})
              </h4>
              {customerProfile.invoices?.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  No invoices issued for this customer yet.
                </div>
              ) : (
                <TableContainer>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {customerProfile.invoices.map((inv: any) => (
                      <div
                        key={inv.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {inv.invoiceNumber}
                          </span>
                          <span className="text-slate-400 mx-2">·</span>
                          <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            Due {inv.dueDate}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <StatusBadge
                            tone={
                              inv.status === 'paid'
                                ? 'success'
                                : inv.status === 'overdue'
                                  ? 'error'
                                  : 'info'
                            }
                          >
                            {inv.status}
                          </StatusBadge>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(inv.totalAmount)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </TableContainer>
              )}
            </div>

            {/* Customer Orders */}
            <div>
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Sales Orders ({customerProfile.orders?.length || 0})
              </h4>
              {customerProfile.orders?.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  No sales orders recorded for this customer yet.
                </div>
              ) : (
                <TableContainer>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {customerProfile.orders.map((ord: any) => (
                      <div
                        key={ord.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {ord.orderNumber}
                          </span>
                          <StatusBadge tone="neutral">{ord.status}</StatusBadge>
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                          {formatCurrency(ord.totalAmount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </TableContainer>
              )}
            </div>

            {/* Activity Timeline */}
            <div>
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Activity Timeline ({customerProfile.activities?.length || 0})
              </h4>
              {(customerProfile.activities || []).length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  No activity log entries recorded yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {(customerProfile.activities || []).map((act: any) => (
                    <div
                      key={act.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-violet-600 dark:text-violet-400">
                          {act.action}
                        </span>
                        <span className="text-slate-400 mx-2">·</span>
                        <span className="text-slate-600 dark:text-slate-300 break-all">
                          {act.actorEmail}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                        {new Date(act.createdAt).toLocaleString()}
                      </span>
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
