import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  Building2,
  Calendar,
  CheckCircle2,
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
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

export const CrmModuleView: React.FC = () => {
  const { bundle, effectiveRole, apiRequest, formatCurrency } = useWorkspace();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'onboarding' | 'churn_risk'>('all');
  const [archiveTab, setArchiveTab] = useState<'active' | 'archived'>('active');
  const [sortBy, setSortBy] = useState<'newest' | 'name' | 'ltv'>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  // Create / Edit Modal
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
  const [submitting, setSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  // CSV Import Modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvRawText, setCsvRawText] = useState(
    'name,email,company,phone,taxId,address,lifetimeValue\nAarav Mehta,aarav@solaris-tech.in,Solaris Tech Pvt Ltd,+91 98201 44110,27AABCS1429B1Z,Bandra Kurla Complex Mumbai,42000\nElena Rostova,elena@nordiccloud.io,Nordic Cloud AB,+46 8 501 22 90,SE556703748501,Sveavagen 44 Stockholm,68500'
  );
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResult, setCsvResult] = useState<any | null>(null);

  // Customer 360 Drawer
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [customerProfile, setCustomerProfile] = useState<any | null>(null);

  const canCreate = ['owner', 'admin', 'manager'].includes(effectiveRole);
  const canEdit = ['owner', 'admin', 'manager'].includes(effectiveRole);

  const allCustomers = bundle?.customers || [];

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allCustomers.filter((c: any) => {
      const archived = Boolean(c.isArchived);
      if (archiveTab === 'active' && archived) return false;
      if (archiveTab === 'archived' && !archived) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (c.name || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.company || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.taxId || '').toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a: any, b: any) => {
      if (sortBy === 'name') {
        return String(a.name || '').localeCompare(String(b.name || ''));
      }
      if (sortBy === 'ltv') {
        return Number(b.lifetimeValue || 0) - Number(a.lifetimeValue || 0);
      }
      return Number(b.id || 0) - Number(a.id || 0);
    });
  }, [allCustomers, searchQuery, statusFilter, archiveTab, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / pageSize));
  const paginatedCustomers = filteredCustomers.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const totalLtv = useMemo(
    () =>
      allCustomers
        .filter((c: any) => !c.isArchived)
        .reduce((sum: number, c: any) => sum + Number(c.lifetimeValue || 0), 0),
    [allCustomers]
  );

  const followUpsDueCount = useMemo(
    () =>
      allCustomers.filter((c: any) => !c.isArchived && Boolean(c.followUpDate)).length,
    [allCustomers]
  );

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
      followUpDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      notes: '',
    });
    setFeedbackError(null);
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
      status: cust.status || 'active',
      lifetimeValue: String(cust.lifetimeValue || '0'),
      followUpDate: cust.followUpDate || '',
      notes: cust.notes || '',
    });
    setFeedbackError(null);
    setEditorOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      if (editingCustomer) {
        await apiRequest(`/customers/${editingCustomer.id}`, {
          method: 'PUT',
          body: formState,
        });
        setFeedbackSuccess(`Updated customer record for ${formState.name}.`);
      } else {
        await apiRequest('/customers', {
          method: 'POST',
          body: formState,
        });
        setFeedbackSuccess(`Created customer profile for ${formState.name}.`);
      }
      setEditorOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to save customer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchive = async (cust: any) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      await apiRequest(`/customers/${cust.id}`, {
        method: 'PUT',
        body: {
          name: cust.name,
          email: cust.email,
          company: cust.company,
          phone: cust.phone,
          address: cust.address,
          taxId: cust.taxId,
          status: cust.status,
          lifetimeValue: cust.lifetimeValue,
          followUpDate: cust.followUpDate,
          notes: cust.notes,
          isArchived: !cust.isArchived,
        },
      });
      setFeedbackSuccess(
        cust.isArchived
          ? `Restored ${cust.name} to active CRM directory.`
          : `Archived ${cust.name}.`
      );
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to change archive state.');
    }
  };

  const handleOpenProfile = async (customerId: number) => {
    setProfileOpen(true);
    setProfileLoading(true);
    setCustomerProfile(null);
    try {
      const data = await apiRequest(`/customers/${customerId}/profile`, {
        method: 'GET',
      });
      setCustomerProfile(data);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to load customer 360 profile.');
      setProfileOpen(false);
    } finally {
      setProfileLoading(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'id',
      'name',
      'email',
      'company',
      'phone',
      'taxId',
      'address',
      'status',
      'lifetimeValue',
      'followUpDate',
    ];
    const rows = filteredCustomers.map((c: any) =>
      headers
        .map((h) => {
          const val = String(c[h] ?? '').replace(/"/g, '""');
          return `"${val}"`;
        })
        .join(',')
    );
    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexora-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        setCsvRawText(ev.target.result);
      }
    };
    reader.readAsText(file);
  };

  const handleImportCsvSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvImporting(true);
    setCsvResult(null);
    setFeedbackError(null);
    try {
      const lines = csvRawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        throw new Error('CSV must include a header row and at least one customer row.');
      }
      const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
      const parsedRows = lines.slice(1).map((line) => {
        const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
          obj[h] = cols[i] ?? '';
        });
        return obj;
      });

      const res = await apiRequest('/customers/import-csv', {
        method: 'POST',
        body: { rows: parsedRows },
      });
      setCsvResult(res);
      setFeedbackSuccess(
        `CSV Import finished: ${res.importedCount} imported, ${res.skippedDuplicates?.length || 0} duplicates skipped.`
      );
    } catch (err: any) {
      setFeedbackError(err.message || 'CSV import failed.');
    } finally {
      setCsvImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 mb-1">
            <span>Module 03 · Customer Relationship Management</span>
            <span>·</span>
            <span>PostgreSQL Multi-Tenant CRM</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            CRM &amp; Customer 360 Directory
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Manage verified customer accounts, GST/Tax IDs, follow-up schedules, duplicate prevention, and 360° commercial ledgers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          {canCreate && (
            <>
              <button
                onClick={() => {
                  setCsvResult(null);
                  setCsvModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import CSV
              </button>
              <button
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Customer
              </button>
            </>
          )}
        </div>
      </div>

      {feedbackError && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between">
          <span>{feedbackError}</span>
          <button onClick={() => setFeedbackError(null)} className="text-rose-400 hover:text-rose-200">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {feedbackSuccess}
          </span>
          <button onClick={() => setFeedbackSuccess(null)} className="text-emerald-400">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Customers</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {allCustomers.filter((c: any) => !c.isArchived).length}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {allCustomers.filter((c: any) => c.isArchived).length} archived records
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Cumulative Customer LTV</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {formatCurrency(totalLtv)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Updated automatically on invoice settlements
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Scheduled Follow-Ups</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 mt-1">
            {followUpsDueCount}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Accounts with active reminder dates
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Tax / GST Verified Accounts</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {allCustomers.filter((c: any) => Boolean(c.taxId)).length}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Ready for B2B tax-compliant invoicing
          </div>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setArchiveTab('active');
              setCurrentPage(1);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              archiveTab === 'active'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Active Directory ({allCustomers.filter((c: any) => !c.isArchived).length})
          </button>
          <button
            onClick={() => {
              setArchiveTab('archived');
              setCurrentPage(1);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              archiveTab === 'archived'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Archived ({allCustomers.filter((c: any) => c.isArchived).length})
          </button>

          <span className="text-slate-300 dark:text-slate-700 mx-1">|</span>

          {(['all', 'active', 'onboarding', 'churn_risk'] as const).map((st) => (
            <button
              key={st}
              onClick={() => {
                setStatusFilter(st);
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-mono uppercase transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {st.replace('_', ' ')}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search name, email, company, GST..."
              className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 w-64"
            />
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <ArrowUpDown className="w-3.5 h-3.5" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="newest">Sort: Newest First</option>
              <option value="ltv">Sort: Highest LTV</option>
              <option value="name">Sort: Alphabetical</option>
            </select>
          </div>
        </div>
      </div>

      {/* Customer Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 overflow-hidden">
        {paginatedCustomers.length === 0 ? (
          <div className="p-12 text-center">
            <UserCheck className="w-8 h-8 text-indigo-500 mx-auto mb-3 opacity-80" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              No Customer Records Match Current Filter
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
              Add your first customer account or import a batch CSV file to start tracking orders, quotations, and invoices.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-mono uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Customer &amp; Company</th>
                  <th className="py-3 px-4">Contact &amp; GST / Tax ID</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Follow-Up</th>
                  <th className="py-3 px-4 text-right">Lifetime Value</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                {paginatedCustomers.map((c: any) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                      <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <Building2 className="w-3 h-3" />
                        <span>{c.company || 'Independent Account'}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-slate-700 dark:text-slate-300 font-mono text-[11px]">
                        {c.email}
                      </div>
                      <div className="text-slate-500 text-[11px] font-mono mt-0.5">
                        {c.phone || 'No phone'} {c.taxId ? `· GST: ${c.taxId}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono uppercase ${
                          c.status === 'active'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : c.status === 'onboarding'
                            ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {c.followUpDate ? (
                        <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                          <Calendar className="w-3 h-3" />
                          {c.followUpDate}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(c.lifetimeValue || 0)}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => handleOpenProfile(c.id)}
                          title="View 360 Profile"
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          360° View
                        </button>
                        {canEdit && (
                          <>
                            <button
                              onClick={() => openEditModal(c)}
                              title="Edit Customer"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleToggleArchive(c)}
                              title={c.isArchived ? 'Restore Customer' : 'Archive Customer'}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              {c.isArchived ? (
                                <RotateCcw className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Archive className="w-3.5 h-3.5 text-amber-500" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <span>
            Showing {paginatedCustomers.length} of {filteredCustomers.length} customers
          </span>
          <div className="flex items-center gap-2">
            <button
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <span className="font-mono">
              Page {currentPage} / {totalPages}
            </span>
            <button
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 mb-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingCustomer ? `Edit Customer — ${editingCustomer.name}` : 'New CRM Customer Account'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Duplicate email detection is enforced automatically per workspace.
                </p>
              </div>
              <button
                onClick={() => setEditorOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full Name / Primary Contact *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.name}
                    onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                    placeholder="e.g., Vikramaditya Rao"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Company / Legal Entity
                  </label>
                  <input
                    type="text"
                    value={formState.company}
                    onChange={(e) => setFormState({ ...formState, company: e.target.value })}
                    placeholder="e.g., Apex Industrial Logistics Ltd"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={formState.email}
                    onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                    placeholder="billing@company.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Phone / WhatsApp Number
                  </label>
                  <input
                    type="text"
                    value={formState.phone}
                    onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                    placeholder="+1 (555) 234-5678"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    GST / Tax ID
                  </label>
                  <input
                    type="text"
                    value={formState.taxId}
                    onChange={(e) => setFormState({ ...formState, taxId: e.target.value })}
                    placeholder="27AAACN1234F1Z5"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Account Status
                  </label>
                  <select
                    value={formState.status}
                    onChange={(e) => setFormState({ ...formState, status: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="active">Active</option>
                    <option value="onboarding">Onboarding</option>
                    <option value="churn_risk">Churn Risk</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Next Follow-Up Date
                  </label>
                  <input
                    type="date"
                    value={formState.followUpDate}
                    onChange={(e) => setFormState({ ...formState, followUpDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Billing &amp; Shipping Address
                </label>
                <input
                  type="text"
                  value={formState.address}
                  onChange={(e) => setFormState({ ...formState, address: e.target.value })}
                  placeholder="Street address, Suite, City, State, Postal Code, Country"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Notes &amp; Commercial Terms
                </label>
                <textarea
                  rows={3}
                  value={formState.notes}
                  onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                  placeholder="Key decision makers, Net-30 payment terms, special delivery requirements..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
                >
                  {submitting
                    ? 'Saving...'
                    : editingCustomer
                    ? 'Save Customer Changes'
                    : 'Create Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 mb-4">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-indigo-500" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Batch CSV Customer Import &amp; Duplicate Validation
                  </h3>
                  <p className="text-xs text-slate-500">
                    Upload a CSV file or paste CSV rows below. Existing emails are automatically skipped.
                  </p>
                </div>
              </div>
              <button onClick={() => setCsvModalOpen(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleImportCsvSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Upload CSV File (optional)
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFileUpload}
                  className="block w-full text-xs text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-indigo-600 file:text-white hover:file:bg-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  CSV Payload (Header: name,email,company,phone,taxId,address,lifetimeValue)
                </label>
                <textarea
                  rows={6}
                  value={csvRawText}
                  onChange={(e) => setCsvRawText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-white"
                />
              </div>

              {csvResult && (
                <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-xs space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Import Summary: {csvResult.importedCount} created
                  </div>
                  {csvResult.skippedDuplicates?.length > 0 && (
                    <div className="text-amber-600 dark:text-amber-400 font-mono text-[11px]">
                      Skipped Duplicate Emails: {csvResult.skippedDuplicates.join(', ')}
                    </div>
                  )}
                  {csvResult.validationErrors?.length > 0 && (
                    <div className="text-rose-600 dark:text-rose-400 font-mono text-[11px]">
                      Validation Errors: {csvResult.validationErrors.join(' | ')}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCsvModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={csvImporting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
                >
                  {csvImporting ? 'Validating & Importing...' : 'Validate & Import CSV'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer 360 Profile Modal / Drawer */}
      {profileOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-3xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 p-6 overflow-y-auto space-y-6">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-widest text-indigo-500">
                  Customer 360° Commercial Dossier
                </span>
                <h2 className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
                  {customerProfile?.customer?.name || 'Loading Customer...'}
                </h2>
              </div>
              <button
                onClick={() => setProfileOpen(false)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {profileLoading || !customerProfile ? (
              <div className="py-16 text-center text-xs font-mono text-slate-500">
                QUERYING CUSTOMER ORDERS, QUOTATIONS, INVOICES &amp; ACTIVITY LOGS...
              </div>
            ) : (
              <>
                {/* Contact Metadata */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1.5 text-xs">
                    <div className="text-slate-400 font-mono uppercase text-[10px]">
                      Primary Contact
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-indigo-500" />
                      {customerProfile.customer.email}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {customerProfile.customer.phone || 'Not provided'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1.5 text-xs">
                    <div className="text-slate-400 font-mono uppercase text-[10px]">
                      Corporate &amp; Tax ID
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {customerProfile.customer.company || 'Individual Account'}
                    </div>
                    <div className="font-mono text-slate-600 dark:text-slate-400">
                      GST/Tax: {customerProfile.customer.taxId || 'Unregistered'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1.5 text-xs">
                    <div className="text-slate-400 font-mono uppercase text-[10px]">
                      Address &amp; Follow-up
                    </div>
                    <div className="text-slate-700 dark:text-slate-300 flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span>{customerProfile.customer.address || 'No billing address on file'}</span>
                    </div>
                    <div className="font-mono text-indigo-500 text-[11px]">
                      Follow-Up: {customerProfile.customer.followUpDate || 'None scheduled'}
                    </div>
                  </div>
                </div>

                {customerProfile.customer.notes && (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs">
                    <div className="text-[10px] font-mono uppercase text-slate-400 mb-1">
                      Account Notes
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      {customerProfile.customer.notes}
                    </p>
                  </div>
                )}

                {/* Customer Orders, Quotations, Invoices */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div className="text-xs text-slate-500">Sales Orders</div>
                    <div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-1">
                      {customerProfile.orders?.length || 0}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div className="text-xs text-slate-500">Quotations</div>
                    <div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-1">
                      {customerProfile.quotations?.length || 0}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div className="text-xs text-slate-500">Invoices &amp; Payments</div>
                    <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                      {customerProfile.invoices?.length || 0} ({customerProfile.payments?.length || 0}{' '}
                      paid)
                    </div>
                  </div>
                </div>

                {/* Invoices List */}
                <div>
                  <h4 className="text-xs font-mono uppercase tracking-wider text-slate-500 mb-2">
                    Customer Invoices ({customerProfile.invoices?.length || 0})
                  </h4>
                  {customerProfile.invoices?.length === 0 ? (
                    <div className="text-xs text-slate-500 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                      No invoices issued for this customer yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {customerProfile.invoices.map((inv: any) => (
                        <div
                          key={inv.id}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {inv.invoiceNumber}
                            </span>
                            <span className="text-slate-400 mx-2">·</span>
                            <span className="text-slate-500">Due {inv.dueDate}</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono uppercase text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                              {inv.status}
                            </span>
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {formatCurrency(inv.totalAmount)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Orders List */}
                <div>
                  <h4 className="text-xs font-mono uppercase tracking-wider text-slate-500 mb-2">
                    Customer Sales Orders ({customerProfile.orders?.length || 0})
                  </h4>
                  {customerProfile.orders?.length === 0 ? (
                    <div className="text-xs text-slate-500 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                      No sales orders recorded for this customer yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {customerProfile.orders.map((ord: any) => (
                        <div
                          key={ord.id}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {ord.orderNumber}
                            </span>
                            <span className="text-slate-400 mx-2">·</span>
                            <span className="font-mono uppercase text-[11px] text-indigo-500">
                              {ord.status}
                            </span>
                          </div>
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(ord.totalAmount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Activity History */}
                <div>
                  <h4 className="text-xs font-mono uppercase tracking-wider text-slate-500 mb-2">
                    Complete Customer Activity Timeline
                  </h4>
                  <div className="space-y-2">
                    {(customerProfile.activities || []).map((act: any) => (
                      <div
                        key={act.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/40 text-xs flex items-center justify-between"
                      >
                        <div>
                          <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                            {act.action}
                          </span>
                          <span className="text-slate-400 mx-2">·</span>
                          <span className="text-slate-600 dark:text-slate-300">
                            by {act.actorEmail}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-400">
                          {new Date(act.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
