import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  ArrowUpRight,
  Building2,
  Calendar,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Mail,
  MapPin,
  MessageSquarePlus,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Tag,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { NEXORA_MODULES } from '../../config/modules.ts';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { isModuleVisibleInNav } from '../../lib/appShell.ts';
import {
  buildCrmContactsDirectory,
  buildCustomerArchivePayload,
  buildCustomersCsvContent,
  classifyCustomerCategory,
  classifyFollowUpStatus,
  computeCustomer360Summary,
  computeCustomerOverviewMetrics,
  consumeCrmCustomerFocus,
  CrmContactEntry,
  CustomerCategoryFilter,
  CustomerFollowUpFilter,
  CustomerSortKey,
  extractCustomerNoteHashtags,
  extractCustomerTags,
  filterAndSortCustomers,
  filterContactsDirectory,
  getFutureIsoDate,
  getTodayIsoDate,
  parseCustomersCsvText,
  PRESET_CUSTOMER_TAGS,
  resolveCrmPermissions,
  toggleCustomerNoteTag,
  validateCustomerForm,
} from '../../lib/crmModule.ts';
import { BadgeTone, computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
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
type ProfileSectionFilter = 'all' | 'commercial' | 'billing' | 'activity';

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
    activeOrg,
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
  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);

  const permissions = useMemo(
    () =>
      resolveCrmPermissions(bundle, effectiveRole, {
        isSuperAdmin,
      }),
    [bundle, effectiveRole, isSuperAdmin]
  );
  const canViewCrm = permissions.crm.canView;
  const canViewLeads = permissions.leads.canView;
  const canCreate = permissions.crm.canCreate;
  const canEdit = permissions.crm.canEdit;
  const orgTimezone = bundle?.organization?.timezone || 'UTC';
  const orgTodayIso = getTodayIsoDate(Date.now(), orgTimezone);

  const canNavigateToModule = useCallback(
    (moduleId: ModuleId): boolean => {
      const mod = NEXORA_MODULES.find((m) => m.id === moduleId);
      if (!mod) return false;
      return isModuleVisibleInNav(mod, effectiveRole, isSuperAdmin, bundle?.permissions);
    },
    [effectiveRole, isSuperAdmin, bundle?.permissions]
  );

  const [activeTab, setActiveTab] = useState<CrmSubTab>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'onboarding' | 'churn_risk'>('all');
  const [categoryFilter, setCategoryFilter] = useState<CustomerCategoryFilter>('all');
  const [followUpFilter, setFollowUpFilter] = useState<CustomerFollowUpFilter>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [contactSourceFilter, setContactSourceFilter] = useState<'all' | 'customer' | 'lead'>('all');
  const [sortBy, setSortBy] = useState<CustomerSortKey>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);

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
  const [profileSection, setProfileSection] = useState<ProfileSectionFilter>('all');

  // Quick Note / Interaction & Follow-Up state inside 360 Drawer
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [quickFollowUpDate, setQuickFollowUpDate] = useState('');
  const [quickUpdating, setQuickUpdating] = useState(false);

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

  // Collect available tags across non-archived (or archived depending on tab) customers
  const availableTagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of allCustomers) {
      const archived = Boolean(c?.isArchived || c?.status === 'archived');
      if (activeTab === 'archived' && !archived) continue;
      if (activeTab !== 'archived' && archived) continue;
      for (const tag of extractCustomerTags(c, orgTodayIso)) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [allCustomers, activeTab, orgTodayIso]);

  const filteredCustomers = useMemo(
    () =>
      filterAndSortCustomers(allCustomers, {
        archiveTab: activeTab === 'archived' ? 'archived' : 'active',
        statusFilter,
        categoryFilter,
        followUpFilter,
        tagFilter,
        todayIso: orgTodayIso,
        searchQuery,
        sortBy,
      }),
    [
      allCustomers,
      activeTab,
      statusFilter,
      categoryFilter,
      followUpFilter,
      tagFilter,
      orgTodayIso,
      searchQuery,
      sortBy,
    ]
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

  const summary360 = useMemo(
    () => computeCustomer360Summary(customerProfile, orgTodayIso),
    [customerProfile, orgTodayIso]
  );

  const handleRefreshWorkspace = async () => {
    setRefreshing(true);
    try {
      await refreshWorkspace();
    } finally {
      setRefreshing(false);
    }
  };

  const handleOpenProfile = useCallback(
    async (customerId: number) => {
      setProfileCustomerId(customerId);
      setProfileOpen(true);
      setProfileLoading(true);
      setProfileError(null);
      setCustomerProfile(null);
      setProfileSection('all');
      setQuickNoteOpen(false);
      setQuickNoteText('');
      try {
        const data = await apiRequest(`/customers/${customerId}/profile`, {
          method: 'GET',
        });
        setCustomerProfile(data);
        setQuickFollowUpDate(data?.customer?.followUpDate || '');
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
        if (profileOpen && customerProfile?.customer?.id === editingCustomer.id) {
          if (res?.customer) {
            setCustomerProfile((prev: any) =>
              prev ? { ...prev, customer: res.customer } : prev
            );
          } else {
            await handleOpenProfile(editingCustomer.id);
          }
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

  const handleQuickStatusUpdate = async (nextStatus: 'active' | 'onboarding' | 'churn_risk') => {
    const cust = customerProfile?.customer;
    if (!cust || !canEdit || quickUpdating) return;
    if (cust.status === nextStatus && !cust.isArchived) return;

    setQuickUpdating(true);
    try {
      await apiRequest(`/customers/${cust.id}`, {
        method: 'PUT',
        body: {
          name: cust.name,
          email: cust.email,
          company: cust.company ?? '',
          phone: cust.phone ?? '',
          address: cust.address ?? '',
          taxId: cust.taxId ?? '',
          status: nextStatus,
          lifetimeValue: String(cust.lifetimeValue ?? '0'),
          followUpDate: cust.followUpDate ?? '',
          notes: cust.notes ?? '',
          isArchived: false,
        },
      });
      await handleOpenProfile(cust.id);
      setToast({
        tone: 'success',
        message: `Updated ${cust.name} status to ${formatCustomerStatusLabel(nextStatus)}.`,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to update customer status.',
      });
    } finally {
      setQuickUpdating(false);
    }
  };

  const handleQuickLogNoteAndFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cust = customerProfile?.customer;
    if (!cust || !canEdit || quickUpdating) return;

    const cleanNote = quickNoteText.trim();
    const nextFollowUp = quickFollowUpDate.trim();
    const existingNotes = typeof cust.notes === 'string' ? cust.notes.trim() : '';
    const appendedNotes = cleanNote
      ? existingNotes
        ? `${existingNotes}\n[${orgTodayIso}] ${cleanNote}`
        : `[${orgTodayIso}] ${cleanNote}`
      : existingNotes;

    setQuickUpdating(true);
    try {
      await apiRequest(`/customers/${cust.id}`, {
        method: 'PUT',
        body: {
          name: cust.name,
          email: cust.email,
          company: cust.company ?? '',
          phone: cust.phone ?? '',
          address: cust.address ?? '',
          taxId: cust.taxId ?? '',
          status: cust.status === 'archived' ? 'active' : cust.status || 'active',
          lifetimeValue: String(cust.lifetimeValue ?? '0'),
          followUpDate: nextFollowUp,
          notes: appendedNotes,
          isArchived: Boolean(cust.isArchived),
        },
      });
      setQuickNoteText('');
      setQuickNoteOpen(false);
      await handleOpenProfile(cust.id);
      setToast({
        tone: 'success',
        message: cleanNote
          ? `Logged interaction note for ${cust.name}.`
          : `Updated follow-up date for ${cust.name}.`,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to save customer interaction note.',
      });
    } finally {
      setQuickUpdating(false);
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

  const handleColumnSort = (column: 'name' | 'status' | 'follow_up' | 'ltv') => {
    setCurrentPage(1);
    if (column === 'name') {
      setSortBy((prev) => (prev === 'name' ? 'name_desc' : 'name'));
    } else if (column === 'ltv') {
      setSortBy((prev) => (prev === 'ltv' ? 'ltv_asc' : 'ltv'));
    } else if (column === 'follow_up') {
      setSortBy('follow_up');
    } else if (column === 'status') {
      setSortBy('status');
    }
  };

  const resetFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setFollowUpFilter('all');
    setTagFilter('all');
    setContactSourceFilter('all');
    setSortBy('newest');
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
    (activeTab !== 'contacts' && categoryFilter !== 'all') ||
    (activeTab !== 'contacts' && followUpFilter !== 'all') ||
    (activeTab !== 'contacts' && tagFilter !== 'all') ||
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

  const activeFormHashtags = extractCustomerNoteHashtags(formState.notes).map((t) =>
    t.toLowerCase()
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
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Workspace: {activeOrg?.name || bundle?.organization?.name || 'Organization'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{metrics.activeCount} Active Accounts</span>
            <span aria-hidden="true">·</span>
            <span>{contactsDirectory.length} Unified Contacts</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            CRM &amp; Customers
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Manage verified customer accounts, contacts directory, GST/Tax IDs, account categories, tags, scheduled follow-ups, and 360° commercial history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefreshWorkspace}
            loading={refreshing}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            title="Refresh live customer accounts from PostgreSQL"
            className="whitespace-nowrap shrink-0"
          >
            Sync CRM
          </Button>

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

          {canNavigateToModule('sales-orders') && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModule('sales-orders')}
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              className="whitespace-nowrap shrink-0"
            >
              Sales &amp; Orders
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

      {/* Overview KPIs (Clickable to filter table) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Active Customers"
          value={metrics.activeCount}
          subtext={`${metrics.businessAccountCount} business · ${metrics.individualAccountCount} individual · ${metrics.onboardingCount} onboarding`}
          icon={<UserCheck className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
          tooltip="Click to view all active customer accounts"
          onClick={() => {
            setActiveTab('active');
            setStatusFilter('all');
            setCategoryFilter('all');
            setFollowUpFilter('all');
            setCurrentPage(1);
          }}
        />

        <KpiCard
          label="Cumulative Customer LTV"
          value={formatCurrency(metrics.totalLifetimeValue)}
          subtext={`Avg LTV: ${formatCurrency(metrics.averageLifetimeValue)} · Updated on invoice settlements`}
          icon={<Building2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          tooltip="Click to sort customers by highest Lifetime Value"
          onClick={() => {
            setActiveTab('active');
            setSortBy('ltv');
            setCurrentPage(1);
          }}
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
          tooltip="Click to filter customers by follow-up schedule"
          onClick={() => {
            setActiveTab('active');
            setFollowUpFilter(metrics.overdueFollowUpsCount > 0 ? 'overdue' : 'upcoming');
            setSortBy('follow_up');
            setCurrentPage(1);
          }}
        />

        <KpiCard
          label="Tax / GST Verified"
          value={metrics.taxVerifiedCount}
          subtext={`${metrics.churnRiskCount} flagged churn risk · ${metrics.archivedCount} archived`}
          icon={<FileSpreadsheet className="w-4 h-4 text-slate-500 dark:text-slate-400" />}
          tooltip="Click to filter customers with registered GST / Tax IDs"
          onClick={() => {
            setActiveTab('active');
            setCategoryFilter((prev) => (prev === 'tax_verified' ? 'all' : 'tax_verified'));
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Navigation Tabs + Filters */}
      <Card padded={false} className="overflow-hidden">
        <div className="px-4 pt-2 flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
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

          <div className="flex flex-wrap items-center gap-2 pb-3 xl:pb-2">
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
                    : 'Search name, email, company, GST, notes...'
                }
                className="nx-input min-h-[44px] sm:min-h-[38px] w-full sm:w-60 pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-violet-500"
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

            {activeTab !== 'contacts' && (
              <>
                <Select
                  aria-label="Filter by customer type or category"
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value as CustomerCategoryFilter);
                    setCurrentPage(1);
                  }}
                  containerClassName="!w-auto"
                  className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
                >
                  <option value="all">All Account Types</option>
                  <option value="business">Business / Corporate</option>
                  <option value="individual">Individual Account</option>
                  <option value="tax_verified">Tax / GST Verified</option>
                </Select>

                <Select
                  aria-label="Filter by follow-up status"
                  value={followUpFilter}
                  onChange={(e) => {
                    setFollowUpFilter(e.target.value as CustomerFollowUpFilter);
                    setCurrentPage(1);
                  }}
                  containerClassName="!w-auto"
                  className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
                >
                  <option value="all">All Follow-Ups</option>
                  <option value="overdue">Overdue Follow-Up</option>
                  <option value="today">Due Today</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="none">No Follow-Up Scheduled</option>
                </Select>
              </>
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
                <option value="oldest">Sort: Oldest First</option>
                <option value="ltv">Sort: Highest LTV</option>
                <option value="ltv_asc">Sort: Lowest LTV</option>
                <option value="name">Sort: Name (A–Z)</option>
                <option value="name_desc">Sort: Name (Z–A)</option>
                <option value="company">Sort: Company Name</option>
                <option value="follow_up">Sort: Follow-Up Date</option>
                <option value="status">Sort: Status</option>
              </Select>
            )}

            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={resetFilters}>
                Reset
              </Button>
            )}
          </div>
        </div>

        {/* Dynamic Tag / Segment Filter Bar */}
        {activeTab !== 'contacts' && availableTagCounts.length > 0 && (
          <div
            role="group"
            aria-label="Filter customers by tag or segment"
            className="px-4 py-2 bg-slate-50/60 dark:bg-slate-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5"
          >
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
              <Tag className="w-3 h-3" />
              <span>Tags &amp; Segments:</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setTagFilter('all');
                setCurrentPage(1);
              }}
              aria-pressed={tagFilter === 'all'}
              className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                tagFilter === 'all'
                  ? 'bg-violet-600 text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:border-violet-400'
              }`}
            >
              All
            </button>
            {availableTagCounts.map(([tag, count]) => {
              const active = tagFilter.toLowerCase() === tag.toLowerCase();
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => {
                    setTagFilter(active ? 'all' : tag);
                    setCurrentPage(1);
                  }}
                  aria-pressed={active}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                    active
                      ? 'bg-violet-600 text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:border-violet-400'
                  }`}
                >
                  {tag}{' '}
                  <span className="font-mono opacity-75">({count})</span>
                </button>
              );
            })}
          </div>
        )}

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
                ? 'Adjust or reset your search query, category, tag, and status filters to see matching records.'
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
                      <button
                        type="button"
                        onClick={() => handleColumnSort('name')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        <span>Customer &amp; Company</span>
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Contact &amp; Tax ID
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Type &amp; Tags
                    </th>
                    <th scope="col" className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleColumnSort('status')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        <span>Status</span>
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleColumnSort('follow_up')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        <span>Follow-Up</span>
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </button>
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleColumnSort('ltv')}
                        className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ml-auto"
                      >
                        <span>Lifetime Value</span>
                        <ArrowUpDown className="w-3 h-3 opacity-60" />
                      </button>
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
                    const custTags = extractCustomerTags(c, orgTodayIso);
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => handleOpenProfile(c.id)}
                            className="font-semibold text-slate-900 dark:text-white hover:text-violet-600 dark:hover:text-violet-400 text-left cursor-pointer"
                          >
                            {c.name}
                          </button>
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
                          <div className="flex flex-wrap items-center gap-1 max-w-[200px]">
                            {custTags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                              >
                                {tag}
                              </span>
                            ))}
                            {custTags.length > 3 && (
                              <span className="text-[10px] text-slate-400 font-mono">
                                +{custTags.length - 3}
                              </span>
                            )}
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
                const custTags = extractCustomerTags(c, orgTodayIso);
                return (
                  <div key={c.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => handleOpenProfile(c.id)}
                          className="text-sm font-semibold text-slate-900 dark:text-white hover:text-violet-600 dark:hover:text-violet-400 text-left truncate block cursor-pointer"
                        >
                          {c.name}
                        </button>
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

                    {custTags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {custTags.slice(0, 4).map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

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
              placeholder="e.g., Apex Industrial Logistics Ltd (Leave blank for Individual)"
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
            <div>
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
              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                {(
                  [
                    { label: 'Today', days: 0 },
                    { label: '+3d', days: 3 },
                    { label: '+7d', days: 7 },
                    { label: '+30d', days: 30 },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setFormState({
                        ...formState,
                        followUpDate: getFutureIsoDate(preset.days, Date.now(), orgTimezone),
                      })
                    }
                    className="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-violet-100 dark:hover:bg-violet-950/60 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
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

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Quick Account Tags (stored in notes)
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {PRESET_CUSTOMER_TAGS.map((tag) => {
                  const isTagActive = activeFormHashtags.includes(tag.toLowerCase());
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setFormState((prev) => ({
                          ...prev,
                          notes: toggleCustomerNoteTag(prev.notes, tag),
                        }))
                      }
                      aria-pressed={isTagActive}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        isTagActive
                          ? 'bg-violet-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-violet-50 dark:hover:bg-violet-950/60'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
            <Textarea
              label="Account Notes & Commercial Terms"
              rows={3}
              value={formState.notes}
              onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
              placeholder="Key decision makers, Net-30 payment terms, delivery instructions, or #hashtags..."
            />
          </div>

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
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setQuickNoteOpen((prev) => !prev)}
                leftIcon={<MessageSquarePlus className="w-3.5 h-3.5" />}
              >
                Log Note
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openEditModal(customerProfile.customer)}
                leftIcon={<Edit3 className="w-3.5 h-3.5" />}
              >
                Edit
              </Button>
              <Button
                variant="icon"
                size="sm"
                onClick={() => setArchiveTarget(customerProfile.customer)}
                title={
                  customerProfile.customer.isArchived ||
                  customerProfile.customer.status === 'archived'
                    ? 'Restore Customer'
                    : 'Archive Customer'
                }
                aria-label={
                  customerProfile.customer.isArchived ||
                  customerProfile.customer.status === 'archived'
                    ? `Restore ${customerProfile.customer.name}`
                    : `Archive ${customerProfile.customer.name}`
                }
              >
                {customerProfile.customer.isArchived ||
                customerProfile.customer.status === 'archived' ? (
                  <RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                )}
              </Button>
            </div>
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
            {/* Quick Status Update & Cross-Module Workflow Bar */}
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {canEdit ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
                    Account Status:
                  </span>
                  {(['active', 'onboarding', 'churn_risk'] as const).map((st) => {
                    const isCurrent =
                      customerProfile.customer.status === st &&
                      !customerProfile.customer.isArchived;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={quickUpdating}
                        onClick={() => handleQuickStatusUpdate(st)}
                        aria-pressed={isCurrent}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-violet-600 text-white shadow-2xs'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-violet-400'
                        }`}
                      >
                        {formatCustomerStatusLabel(st)}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-slate-500">
                  Account Category:{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                    {classifyCustomerCategory(customerProfile.customer)}
                  </span>
                </div>
              )}

              {/* Connected Workflow Module Shortcuts */}
              <div className="flex flex-wrap items-center gap-1.5">
                {canNavigateToModule('sales-orders') && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setProfileOpen(false);
                      setActiveModule('sales-orders');
                    }}
                    rightIcon={<ArrowUpRight className="w-3 h-3" />}
                  >
                    Orders
                  </Button>
                )}
                {canNavigateToModule('quotations-invoices') && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setProfileOpen(false);
                      setActiveModule('quotations-invoices');
                    }}
                    rightIcon={<ArrowUpRight className="w-3 h-3" />}
                  >
                    Invoices &amp; Quotes
                  </Button>
                )}
                {canViewLeads && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setProfileOpen(false);
                      setActiveModule('leads');
                    }}
                    rightIcon={<ArrowUpRight className="w-3 h-3" />}
                  >
                    Leads
                  </Button>
                )}
              </div>
            </div>

            {/* Quick Note & Follow-Up Scheduler Form */}
            {canEdit && quickNoteOpen && (
              <form
                onSubmit={handleQuickLogNoteAndFollowUp}
                className="p-4 rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/40 dark:bg-violet-950/20 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    Log Customer Interaction Note &amp; Follow-Up
                  </h4>
                  <button
                    type="button"
                    onClick={() => setQuickNoteOpen(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <Input
                      label="Interaction / Follow-Up Note"
                      value={quickNoteText}
                      onChange={(e) => setQuickNoteText(e.target.value)}
                      placeholder="e.g., Discussed Q4 renewal terms and Net-30 credit limit..."
                    />
                  </div>
                  <div>
                    <Input
                      label="Next Follow-Up Date"
                      type="date"
                      mono
                      value={quickFollowUpDate}
                      onChange={(e) => setQuickFollowUpDate(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setQuickNoteOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={quickUpdating}
                  >
                    Save Note &amp; Follow-Up
                  </Button>
                </div>
              </form>
            )}

            {/* Contact, Company, Address, Owner & Tags Metadata */}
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
                {summary360.assignedOwnerName && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Account Rep: {summary360.assignedOwnerName}
                  </div>
                )}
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

            {/* Account Tags & Notes */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Account Tags &amp; Notes
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {extractCustomerTags(customerProfile.customer, orgTodayIso).map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              {customerProfile.customer.notes ? (
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {customerProfile.customer.notes}
                </p>
              ) : (
                <p className="text-slate-400 italic">
                  No account notes recorded yet.
                </p>
              )}
            </div>

            {/* Commercial Summary Counters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <KpiCard
                label="Lifetime Value"
                value={formatCurrency(customerProfile.customer.lifetimeValue || 0)}
                subtext={`Billed: ${formatCurrency(summary360.totalBilledAmount)}`}
              />
              <KpiCard
                label="Outstanding Balance"
                value={formatCurrency(summary360.outstandingBalance)}
                subtext={
                  summary360.overdueInvoicesCount > 0
                    ? `${summary360.overdueInvoicesCount} overdue invoice${summary360.overdueInvoicesCount === 1 ? '' : 's'}`
                    : 'No overdue balance'
                }
              />
              <KpiCard
                label="Sales Orders & Quotes"
                value={`${customerProfile.orders?.length || 0} / ${customerProfile.quotations?.length || 0}`}
                subtext={`Orders: ${formatCurrency(summary360.totalOrdersValue)}`}
              />
              <KpiCard
                label="Invoices & Payments"
                value={`${customerProfile.invoices?.length || 0} (${customerProfile.payments?.length || 0} paid)`}
                subtext={`Paid: ${formatCurrency(summary360.totalPaidAmount)}`}
              />
            </div>

            {/* 360° Section Filter Pills */}
            <div
              role="group"
              aria-label="Filter customer 360 sections"
              className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3"
            >
              {(
                [
                  { id: 'all', label: 'All 360° Sections' },
                  {
                    id: 'commercial',
                    label: `Orders (${customerProfile.orders?.length || 0}) & Quotes (${customerProfile.quotations?.length || 0})`,
                  },
                  {
                    id: 'billing',
                    label: `Invoices (${customerProfile.invoices?.length || 0}) & Payments (${customerProfile.payments?.length || 0})`,
                  },
                  {
                    id: 'activity',
                    label: `Leads & Activity (${customerProfile.activities?.length || 0})`,
                  },
                ] as const
              ).map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setProfileSection(sec.id)}
                  aria-pressed={profileSection === sec.id}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    profileSection === sec.id
                      ? 'bg-violet-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sec.label}
                </button>
              ))}
            </div>

            {/* Converted Lead Attribution */}
            {(profileSection === 'all' || profileSection === 'activity') &&
              canViewLeads &&
              customerProfile.convertedLeads?.length > 0 && (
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
                            {ld.assignedToName ? ` · Rep: ${ld.assignedToName}` : ''}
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
            {(profileSection === 'all' || profileSection === 'billing') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    <span>Customer Invoices ({customerProfile.invoices?.length || 0})</span>
                  </h4>
                  {canNavigateToModule('quotations-invoices') && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setActiveModule('quotations-invoices');
                      }}
                      className="text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      Open Invoices →
                    </button>
                  )}
                </div>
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
                              Due {inv.dueDate || '—'}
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
            )}

            {/* Customer Payments */}
            {(profileSection === 'all' || profileSection === 'billing') && (
              <div>
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Recorded Payments ({customerProfile.payments?.length || 0})</span>
                </h4>
                {!customerProfile.payments || customerProfile.payments.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                    No payment settlements recorded for this customer yet.
                  </div>
                ) : (
                  <TableContainer>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {customerProfile.payments.map((pay: any) => (
                        <div
                          key={pay.id}
                          className="p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {pay.paymentNumber || `PAY-${pay.id}`}
                            </span>
                            <span className="text-slate-400 mx-2">·</span>
                            <span className="text-slate-500 dark:text-slate-400 uppercase font-mono text-[11px]">
                              {pay.method || 'transfer'}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <StatusBadge tone="success">Settled</StatusBadge>
                            <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                              {formatCurrency(pay.amount)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </TableContainer>
                )}
              </div>
            )}

            {/* Customer Sales Orders */}
            {(profileSection === 'all' || profileSection === 'commercial') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <ShoppingBag className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    <span>Sales Orders ({customerProfile.orders?.length || 0})</span>
                  </h4>
                  {canNavigateToModule('sales-orders') && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setActiveModule('sales-orders');
                      }}
                      className="text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      Open Orders →
                    </button>
                  )}
                </div>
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
            )}

            {/* Customer Quotations */}
            {(profileSection === 'all' || profileSection === 'commercial') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Quotations ({customerProfile.quotations?.length || 0})</span>
                  </h4>
                  {canNavigateToModule('quotations-invoices') && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setActiveModule('quotations-invoices');
                      }}
                      className="text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      Open Quotations →
                    </button>
                  )}
                </div>
                {!customerProfile.quotations || customerProfile.quotations.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                    No commercial quotations issued for this customer yet.
                  </div>
                ) : (
                  <TableContainer>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {customerProfile.quotations.map((qt: any) => (
                        <div
                          key={qt.id}
                          className="p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {qt.quotationNumber || `QT-${qt.id}`}
                            </span>
                            {qt.validUntil && (
                              <>
                                <span className="text-slate-400 mx-2">·</span>
                                <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                  Valid until {qt.validUntil}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <StatusBadge
                              tone={
                                qt.status === 'accepted' || qt.status === 'converted'
                                  ? 'success'
                                  : qt.status === 'rejected'
                                    ? 'error'
                                    : 'info'
                              }
                            >
                              {qt.status || 'draft'}
                            </StatusBadge>
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {formatCurrency(qt.totalAmount)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </TableContainer>
                )}
              </div>
            )}

            {/* Activity Timeline */}
            {(profileSection === 'all' || profileSection === 'activity') && (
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
            )}
          </>
        )}
      </Drawer>
    </div>
  );
};
