import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  Download,
  Eye,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import type { PlatformOrganizationSummary } from '../../../types/platform.ts';
import {
  filterAndSortOrganizations,
  formatAdminCurrency,
  formatAdminDate,
  formatAdminDateTime,
  OrgSortKey,
  paginateItems,
  SortDirection,
  SUPER_ADMIN_CAPABILITIES,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  Drawer,
  EmptyState,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
} from '../../ui/index.ts';

export interface SuperAdminOrganizationsPanelProps {
  organizations: PlatformOrganizationSummary[];
  totalFromServer: number;
  loading: boolean;
  onExportCsv: (rows: PlatformOrganizationSummary[]) => void;
  onRequestSuspensionToggle: (org: PlatformOrganizationSummary) => void;
}

const PAGE_SIZE = 10;

export const SuperAdminOrganizationsPanel: React.FC<SuperAdminOrganizationsPanelProps> = ({
  organizations,
  totalFromServer,
  loading,
  onExportCsv,
  onRequestSuspensionToggle,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [planFilter, setPlanFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<OrgSortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [selectedOrg, setSelectedOrg] = useState<PlatformOrganizationSummary | null>(null);

  const distinctPlans = useMemo(() => {
    const set = new Set<string>();
    for (const org of organizations) {
      if (org.subscriptionPlan) set.add(org.subscriptionPlan);
    }
    return Array.from(set).sort();
  }, [organizations]);

  const filtered = useMemo(
    () =>
      filterAndSortOrganizations(organizations, {
        search,
        status: statusFilter,
        plan: planFilter,
        sortBy,
        sortDir,
      }),
    [organizations, search, statusFilter, planFilter, sortBy, sortDir]
  );

  const paged = useMemo(() => paginateItems(filtered, page, PAGE_SIZE), [filtered, page]);

  const toggleSort = (key: OrgSortKey) => {
    if (sortBy === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  if (loading && organizations.length === 0) {
    return <SkeletonLoader rows={6} />;
  }

  return (
    <div className="space-y-5 min-w-0">
      <Card>
        <CardHeader
          title="Organizations Directory"
          subtitle={`Showing ${filtered.length} matching tenant${filtered.length === 1 ? '' : 's'} (${totalFromServer} total in PostgreSQL).`}
          icon={<Building2 className="w-4 h-4" />}
          actions={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              disabled={filtered.length === 0}
              onClick={() => onExportCsv(filtered)}
            >
              Export CSV
            </Button>
          }
        />

        {/* Filters Toolbar */}
        <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="sm:col-span-2 lg:col-span-5">
            <SearchInput
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              onClear={() => {
                setSearch('');
                setPage(1);
              }}
              placeholder="Search by business name, slug, industry, or ID..."
              aria-label="Search organizations"
            />
          </div>

          <div className="lg:col-span-3">
            <Select
              aria-label="Filter by organization status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | 'active' | 'suspended');
                setPage(1);
              }}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="suspended">Suspended Only</option>
            </Select>
          </div>

          <div className="lg:col-span-4">
            <Select
              aria-label="Filter by subscription plan"
              value={planFilter}
              onChange={(e) => {
                setPlanFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Plans</option>
              {distinctPlans.map((plan) => (
                <option key={plan} value={plan}>
                  {plan}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Directory Table */}
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          {paged.items.length === 0 ? (
            <EmptyState
              icon={<Building2 className="w-5 h-5" />}
              title="No matching organizations"
              description="Try clearing your search query or adjusting the status and plan filters."
              className="border-0 rounded-none"
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      Organization
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="p-3 font-medium">Plan &amp; Billing</th>
                  <th className="p-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('memberCount')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      Seats
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="p-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('aiRequestsUsed')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      AI Usage
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('createdAt')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      Created
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {paged.items.map((org) => (
                  <tr
                    key={org.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="p-3">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {org.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        #{org.id} · {org.slug}
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge tone="info">{org.subscriptionPlan}</StatusBadge>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatAdminCurrency(org.monthlySpend, org.currency)}
                        </span>
                      </div>
                    </td>
                    <td className="p-3 font-mono tabular-nums">{org.memberCount}</td>
                    <td className="p-3 font-mono tabular-nums">
                      {org.aiRequestsUsed} / {org.aiRequestsQuota}
                    </td>
                    <td className="p-3">
                      <StatusBadge tone={org.isSuspended ? 'error' : 'success'}>
                        {org.isSuspended ? 'Suspended' : 'Active'}
                      </StatusBadge>
                    </td>
                    <td className="p-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatAdminDate(org.createdAt)}
                    </td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          leftIcon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() => setSelectedOrg(org)}
                        >
                          Inspect
                        </Button>
                        <Button
                          variant={org.isSuspended ? 'secondary' : 'danger'}
                          size="sm"
                          onClick={() => onRequestSuspensionToggle(org)}
                        >
                          {org.isSuspended ? 'Reactivate' : 'Suspend'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {paged.totalItems > PAGE_SIZE && (
          <div className="pt-4">
            <TablePagination
              totalItems={paged.totalItems}
              currentPage={paged.currentPage}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>

      {/* Organization Detail Drawer */}
      <Drawer
        isOpen={selectedOrg !== null}
        onClose={() => setSelectedOrg(null)}
        ariaLabel="Organization details"
        eyebrow={selectedOrg ? `TENANT #${selectedOrg.id}` : undefined}
        title={selectedOrg?.name || 'Organization Details'}
        badge={
          selectedOrg ? (
            <StatusBadge tone={selectedOrg.isSuspended ? 'error' : 'success'}>
              {selectedOrg.isSuspended ? 'Suspended' : 'Active'}
            </StatusBadge>
          ) : undefined
        }
        size="lg"
      >
        {selectedOrg && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Workspace Slug</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                  {selectedOrg.slug}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Industry</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {selectedOrg.industry || 'Not specified'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Subscription Plan &amp; Status
                </div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {selectedOrg.subscriptionPlan} ({selectedOrg.subscriptionStatus})
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Active Seats &amp; Spend
                </div>
                <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {selectedOrg.memberCount} seats ·{' '}
                  {formatAdminCurrency(selectedOrg.monthlySpend, selectedOrg.currency)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Monthly AI Quota Usage
                </div>
                <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {selectedOrg.aiRequestsUsed} / {selectedOrg.aiRequestsQuota} requests
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Created At</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {formatAdminDateTime(selectedOrg.createdAt)}
                </div>
              </div>
            </div>

            {selectedOrg.isSuspended && (
              <AlertBanner tone="error" title="Tenant Currently Suspended">
                Suspended at {formatAdminDateTime(selectedOrg.suspendedAt)}. Reason:{' '}
                {selectedOrg.suspendedReason || 'Administrative hold'}.
              </AlertBanner>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <ShieldAlert className="w-4 h-4 text-amber-500" />
                Verified Administrative Action
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Suspending a tenant blocks workspace API access without deleting any tenant database
                records. All suspension changes are written to immutable security audit logs.
              </p>
              <Button
                variant={selectedOrg.isSuspended ? 'primary' : 'danger'}
                size="sm"
                onClick={() => {
                  const target = selectedOrg;
                  setSelectedOrg(null);
                  onRequestSuspensionToggle(target);
                }}
              >
                {selectedOrg.isSuspended ? 'Reactivate Organization' : 'Suspend Organization'}
              </Button>
            </div>

            {/* Explicitly Disabled Unsupported Destructive Operations */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                Unsupported Tenant Actions (Disabled by Policy)
              </div>
              <ul className="space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 list-disc pl-4">
                <li>Delete Organization: {SUPER_ADMIN_CAPABILITIES.unsupported.deleteOrganization}</li>
                <li>Impersonate Owner: {SUPER_ADMIN_CAPABILITIES.unsupported.impersonateUser}</li>
                <li>
                  Transfer Ownership:{' '}
                  {SUPER_ADMIN_CAPABILITIES.unsupported.transferOrganizationOwnership}
                </li>
                <li>
                  Direct Subscription Override:{' '}
                  {SUPER_ADMIN_CAPABILITIES.unsupported.overrideTenantSubscriptionDirectly}
                </li>
              </ul>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
};
