import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Eye, Shield, Users } from 'lucide-react';
import type { PlatformUserSummary } from '../../../types/platform.ts';
import {
  computePlatformUserStats,
  filterAndSortPlatformUsers,
  formatAdminDate,
  formatAdminDateTime,
  maskUid,
  paginateItems,
  SortDirection,
  UserSortKey,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  Drawer,
  EmptyState,
  KpiCard,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
} from '../../ui/index.ts';

export interface SuperAdminUsersPanelProps {
  users: PlatformUserSummary[];
  totalFromServer: number;
  currentAdminUserId: number | null;
  loading: boolean;
  onRequestUserSuspensionToggle: (user: PlatformUserSummary) => void;
}

const PAGE_SIZE = 10;

export const SuperAdminUsersPanel: React.FC<SuperAdminUsersPanelProps> = ({
  users,
  totalFromServer,
  currentAdminUserId,
  loading,
  onRequestUserSuspensionToggle,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [authorityFilter, setAuthorityFilter] = useState<'all' | 'super_admin' | 'tenant_user'>(
    'all'
  );
  const [sortBy, setSortBy] = useState<UserSortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [selectedUser, setSelectedUser] = useState<PlatformUserSummary | null>(null);

  const stats = useMemo(() => computePlatformUserStats(users), [users]);

  const filtered = useMemo(
    () =>
      filterAndSortPlatformUsers(users, {
        search,
        status: statusFilter,
        authority: authorityFilter,
        sortBy,
        sortDir,
      }),
    [users, search, statusFilter, authorityFilter, sortBy, sortDir]
  );

  const paged = useMemo(() => paginateItems(filtered, page, PAGE_SIZE), [filtered, page]);

  const toggleSort = (key: UserSortKey) => {
    if (sortBy === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'fullName' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  if (loading && users.length === 0) {
    return <SkeletonLoader rows={5} />;
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Platform User Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Total Platform Users"
          value={totalFromServer}
          subtext={`${stats.activeCount} active · ${stats.suspendedCount} suspended (loaded)`}
          icon={<Users className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />
        <KpiCard
          label="Platform Super Admins"
          value={stats.superAdminCount}
          subtext="Server-verified users.is_super_admin"
          icon={<Shield className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
        />
        <KpiCard
          label="Multi-Workspace Users"
          value={stats.multiWorkspaceCount}
          subtext="Members of 2+ organizations"
          icon={<Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
        />
        <KpiCard
          label="Role Assignments"
          value={`${stats.roleCounts.owner || 0} / ${stats.roleCounts.admin || 0}`}
          subtext={`Owners / Admins · ${stats.roleCounts.manager || 0} mgr · ${stats.roleCounts.employee || 0} emp`}
        />
      </div>

      <Card>
        <CardHeader
          title="Platform User Directory"
          subtitle="Authorized Super Admin directory with masked authentication UIDs and zero credential exposure."
          icon={<Users className="w-4 h-4" />}
        />

        <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="sm:col-span-2 lg:col-span-6">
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
              placeholder="Search by name, email, user ID, or workspace..."
              aria-label="Search platform users"
            />
          </div>

          <div className="lg:col-span-3">
            <Select
              aria-label="Filter users by status"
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

          <div className="lg:col-span-3">
            <Select
              aria-label="Filter users by authority level"
              value={authorityFilter}
              onChange={(e) => {
                setAuthorityFilter(e.target.value as 'all' | 'super_admin' | 'tenant_user');
                setPage(1);
              }}
            >
              <option value="all">All Authorities</option>
              <option value="super_admin">Super Admins Only</option>
              <option value="tenant_user">Tenant Users Only</option>
            </Select>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          {paged.items.length === 0 ? (
            <EmptyState
              icon={<Users className="w-5 h-5" />}
              title="No matching users"
              description="Adjust your search or status filters to view registered platform users."
              className="border-0 rounded-none"
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('fullName')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      User
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="p-3 font-medium">Authority</th>
                  <th className="p-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('memberships')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      Workspaces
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
                      Registered
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {paged.items.map((u) => {
                  const isSelf = currentAdminUserId === u.id;
                  return (
                    <tr
                      key={u.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="p-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {u.fullName || 'Workspace User'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {u.email}
                        </div>
                      </td>
                      <td className="p-3">
                        {u.isSuperAdmin ? (
                          <StatusBadge tone="warning">Super Admin</StatusBadge>
                        ) : (
                          <StatusBadge tone="neutral">Tenant User</StatusBadge>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {u.memberships.length === 0 ? (
                            <span className="text-[11px] text-slate-400">None</span>
                          ) : (
                            u.memberships.slice(0, 3).map((m) => (
                              <span
                                key={`${u.id}-${m.organizationId}`}
                                className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                              >
                                {m.organizationName} ({m.role})
                              </span>
                            ))
                          )}
                          {u.memberships.length > 3 && (
                            <span className="text-[10px] text-slate-500 font-mono">
                              +{u.memberships.length - 3} more
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <StatusBadge tone={u.isSuspended ? 'error' : 'success'}>
                          {u.isSuspended ? 'Suspended' : 'Active'}
                        </StatusBadge>
                      </td>
                      <td className="p-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatAdminDate(u.createdAt)}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => setSelectedUser(u)}
                          >
                            View
                          </Button>
                          <Button
                            variant={u.isSuspended ? 'secondary' : 'danger'}
                            size="sm"
                            disabled={isSelf}
                            title={
                              isSelf
                                ? 'Self-suspension is blocked by server security policy'
                                : undefined
                            }
                            onClick={() => onRequestUserSuspensionToggle(u)}
                          >
                            {u.isSuspended ? 'Reactivate' : 'Suspend'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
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

      {/* User Detail Drawer */}
      <Drawer
        isOpen={selectedUser !== null}
        onClose={() => setSelectedUser(null)}
        ariaLabel="Platform user details"
        eyebrow={selectedUser ? `USER #${selectedUser.id}` : undefined}
        title={selectedUser?.fullName || selectedUser?.email || 'User Details'}
        badge={
          selectedUser ? (
            <StatusBadge tone={selectedUser.isSuspended ? 'error' : 'success'}>
              {selectedUser.isSuspended ? 'Suspended' : 'Active'}
            </StatusBadge>
          ) : undefined
        }
        size="md"
      >
        {selectedUser && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Email Address</div>
                <div className="font-mono text-slate-900 dark:text-white mt-0.5 break-all">
                  {selectedUser.email}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Firebase UID (Masked)
                </div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                  {maskUid(selectedUser.uid)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Last Login</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {formatAdminDateTime(selectedUser.lastLoginAt)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Registered At</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {formatAdminDateTime(selectedUser.createdAt)}
                </div>
              </div>
            </div>

            {selectedUser.isSuspended && (
              <AlertBanner tone="error" title="Account Suspended">
                Suspended at {formatAdminDateTime(selectedUser.suspendedAt)}. Reason:{' '}
                {selectedUser.suspendedReason || 'Suspended by Super Admin'}.
              </AlertBanner>
            )}

            <div className="space-y-2">
              <div className="font-semibold text-slate-900 dark:text-white">
                Workspace Memberships ({selectedUser.memberships.length})
              </div>
              {selectedUser.memberships.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">No workspace memberships.</p>
              ) : (
                <div className="space-y-2">
                  {selectedUser.memberships.map((m) => (
                    <div
                      key={`${selectedUser.id}-${m.organizationId}`}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {m.organizationName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          #{m.organizationId} · {m.organizationSlug}
                        </div>
                      </div>
                      <StatusBadge tone="neutral">{m.role.toUpperCase()}</StatusBadge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
};
