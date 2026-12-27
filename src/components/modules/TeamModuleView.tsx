import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Lock,
  Mail,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { NEXORA_MODULES } from '../../config/modules.ts';
import {
  AssignableTeamRole,
  canActorManageTargetMember,
  computeEffectiveInvitationStatus,
  computeTeamOverviewMetrics,
  resolveTeamPermissions,
  TeamInvitationRecord,
  TeamMemberRecord,
  TeamMemberStatus,
  TeamRole,
} from '../../lib/teamModule.ts';

type ActiveTab = 'members' | 'invitations' | 'permissions';
type MatrixRoleTab = TeamRole;

const ROLE_CONTROL_META: Record<
  MatrixRoleTab,
  {
    label: string;
    badge: string;
    summary: string;
    editableByOwner: boolean;
  }
> = {
  admin: {
    label: 'Admin',
    badge: 'WORKSPACE ADMIN',
    summary:
      'High-trust operational administrators. Can manage daily operations, members, and records across enabled modules.',
    editableByOwner: true,
  },
  manager: {
    label: 'Manager',
    badge: 'DEPT MANAGER',
    summary:
      'Department & team leads. Can create and edit operational workflows while destructive actions remain restricted unless granted.',
    editableByOwner: true,
  },
  employee: {
    label: 'Employee',
    badge: 'STAFF / OPERATOR',
    summary:
      'Frontline team members. Scoped to day-to-day execution modules; administrative & governance modules remain restricted by default.',
    editableByOwner: true,
  },
  owner: {
    label: 'Owner',
    badge: 'SOVEREIGN OWNER',
    summary:
      'Full immutable control across all 19 workspace modules (View, Create, Edit, Delete). Protected against self-lockout.',
    editableByOwner: false,
  },
};

export const TeamModuleView: React.FC = () => {
  const {
    activeOrg,
    effectiveRole: ctxEffectiveRole,
    actualRole: ctxActualRole,
    bundle,
    userProfile,
    apiRequest,
    refreshWorkspace,
  } = useWorkspace();

  const orgId = activeOrg?.id;
  const effectiveRole = ctxEffectiveRole || ctxActualRole || 'employee';
  const verifiedActualRole = ctxActualRole || effectiveRole;

  const permissions = useMemo(
    () => resolveTeamPermissions(bundle, effectiveRole, verifiedActualRole),
    [bundle, effectiveRole, verifiedActualRole]
  );

  // Locate current actor's internal userId from userProfile or bundle.members
  const currentActorUserId = useMemo(() => {
    if (userProfile?.id) return String(userProfile.id);
    const email = userProfile?.email?.trim().toLowerCase();
    if (!email || !Array.isArray(bundle?.members)) return null;
    const match = bundle.members.find(
      (m: any) => String(m.email || '').trim().toLowerCase() === email
    );
    return match?.userId ? String(match.userId) : null;
  }, [userProfile?.id, userProfile?.email, bundle?.members]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('members');

  // Members list state
  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [membersTotal, setMembersTotal] = useState(0);
  const [membersPage, setMembersPage] = useState(1);
  const [membersTotalPages, setMembersTotalPages] = useState(1);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersSearch, setMembersSearch] = useState('');
  const [membersRoleFilter, setMembersRoleFilter] = useState<string>('all');
  const [membersStatusFilter, setMembersStatusFilter] = useState<string>('all');
  const [membersDeptFilter, setMembersDeptFilter] = useState<string>('all');

  // Invitations list state
  const [invitations, setInvitations] = useState<TeamInvitationRecord[]>([]);
  const [invitationsTotal, setInvitationsTotal] = useState(0);
  const [invitationsPage, setInvitationsPage] = useState(1);
  const [invitationsTotalPages, setInvitationsTotalPages] = useState(1);
  const [invitationsLoading, setInvitationsLoading] = useState(false);
  const [invitationsSearch, setInvitationsSearch] = useState('');
  const [invitationsStatusFilter, setInvitationsStatusFilter] = useState<string>('all');

  // Feedback banner state
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Action busy state
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Invite modal state
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<AssignableTeamRole>('employee');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);

  // Member detail drawer state
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [memberDetail, setMemberDetail] = useState<any | null>(null);
  const [memberDetailLoading, setMemberDetailLoading] = useState(false);
  const [deptAssignSubmitting, setDeptAssignSubmitting] = useState(false);

  // Member removal confirmation modal
  const [memberToRemove, setMemberToRemove] = useState<TeamMemberRecord | null>(null);

  // All-Role Permission Control Matrix state
  const [selectedMatrixRole, setSelectedMatrixRole] = useState<MatrixRoleTab>('admin');
  const [permissionBusyKey, setPermissionBusyKey] = useState<string | null>(null);

  const canControlAllRoles = useMemo(
    () =>
      Boolean(userProfile?.isSuperAdmin) ||
      (effectiveRole === 'owner' && verifiedActualRole === 'owner'),
    [userProfile?.isSuperAdmin, effectiveRole, verifiedActualRole]
  );

  const configurableWorkspaceModules = useMemo(
    () => NEXORA_MODULES.filter((m) => m.id !== 'super-admin'),
    []
  );

  const departmentsList = useMemo(
    () => (Array.isArray(bundle?.departments) ? bundle.departments : []),
    [bundle?.departments]
  );

  const loadMembers = useCallback(async () => {
    if (!orgId || !permissions.canView) return;
    setMembersLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(membersPage));
      params.set('limit', '15');
      if (membersRoleFilter !== 'all') params.set('role', membersRoleFilter);
      if (membersStatusFilter !== 'all') params.set('status', membersStatusFilter);
      if (membersDeptFilter !== 'all') params.set('departmentId', membersDeptFilter);
      if (membersSearch.trim()) params.set('search', membersSearch.trim());

      const res = await apiRequest<{
        members: TeamMemberRecord[];
        total: number;
        page: number;
        totalPages: number;
      }>(`/api/organizations/${orgId}/team/members?${params.toString()}`, {
        method: 'GET',
        skipRefresh: true,
      });

      setMembers(Array.isArray(res.members) ? res.members : []);
      setMembersTotal(typeof res.total === 'number' ? res.total : 0);
      setMembersTotalPages(typeof res.totalPages === 'number' ? res.totalPages : 1);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to load team members.',
      });
    } finally {
      setMembersLoading(false);
    }
  }, [
    orgId,
    permissions.canView,
    membersPage,
    membersRoleFilter,
    membersStatusFilter,
    membersDeptFilter,
    membersSearch,
    apiRequest,
  ]);

  const loadInvitations = useCallback(async () => {
    if (!orgId || !permissions.canView) return;
    setInvitationsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(invitationsPage));
      params.set('limit', '15');
      if (invitationsStatusFilter !== 'all') params.set('status', invitationsStatusFilter);
      if (invitationsSearch.trim()) params.set('search', invitationsSearch.trim());

      const res = await apiRequest<{
        invitations: TeamInvitationRecord[];
        total: number;
        page: number;
        totalPages: number;
      }>(`/api/organizations/${orgId}/team/invitations?${params.toString()}`, {
        method: 'GET',
        skipRefresh: true,
      });

      setInvitations(Array.isArray(res.invitations) ? res.invitations : []);
      setInvitationsTotal(typeof res.total === 'number' ? res.total : 0);
      setInvitationsTotalPages(typeof res.totalPages === 'number' ? res.totalPages : 1);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to load team invitations.',
      });
    } finally {
      setInvitationsLoading(false);
    }
  }, [
    orgId,
    permissions.canView,
    invitationsPage,
    invitationsStatusFilter,
    invitationsSearch,
    apiRequest,
  ]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    loadInvitations();
  }, [loadInvitations]);

  const loadMemberDetail = useCallback(
    async (memberId: string) => {
      if (!orgId || !permissions.canView) return;
      setSelectedMemberId(memberId);
      setMemberDetailLoading(true);
      try {
        const res = await apiRequest<{ member: any }>(
          `/api/organizations/${orgId}/team/members/${memberId}`,
          { method: 'GET', skipRefresh: true }
        );
        setMemberDetail(res.member || null);
      } catch (err: any) {
        setFeedback({
          type: 'error',
          message: err?.message || 'Failed to load member details.',
        });
        setSelectedMemberId(null);
      } finally {
        setMemberDetailLoading(false);
      }
    },
    [orgId, permissions.canView, apiRequest]
  );

  const overviewMetrics = useMemo(() => {
    const sourceMembers =
      members.length > 0
        ? members
        : Array.isArray(bundle?.members)
        ? bundle.members
        : [];
    const sourceInvitations =
      invitations.length > 0
        ? invitations
        : Array.isArray(bundle?.invitations)
        ? bundle.invitations
        : [];
    return computeTeamOverviewMetrics(
      sourceMembers,
      sourceInvitations,
      departmentsList.length
    );
  }, [members, invitations, bundle?.members, bundle?.invitations, departmentsList.length]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !permissions.canInvite || inviteSubmitting) return;

    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setFeedback({ type: 'error', message: 'Please enter a valid email address.' });
      return;
    }

    setInviteSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/team/invitations`, {
        method: 'POST',
        body: {
          email: cleanEmail,
          role: inviteRole,
        },
        skipRefresh: true,
      });
      setInviteEmail('');
      setInviteRole('employee');
      setIsInviteModalOpen(false);
      setFeedback({
        type: 'success',
        message: `Invitation created for ${cleanEmail} as ${inviteRole}.`,
      });
      await Promise.all([loadInvitations(), refreshWorkspace()]);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to create team invitation.',
      });
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleRevokeInvitation = async (invitation: TeamInvitationRecord) => {
    if (!orgId || !permissions.canRevokeInvitations || busyActionId) return;
    const actionKey = `revoke-${invitation.id}`;
    setBusyActionId(actionKey);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/organizations/${orgId}/team/invitations/${invitation.id}/revoke`,
        { method: 'POST', body: {}, skipRefresh: true }
      );
      setFeedback({
        type: 'success',
        message: `Revoked pending invitation for ${invitation.email}.`,
      });
      await Promise.all([loadInvitations(), refreshWorkspace()]);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to revoke invitation.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRoleUpdate = async (member: TeamMemberRecord, newRole: AssignableTeamRole) => {
    if (!orgId || !permissions.canManageRoles || busyActionId || member.role === newRole) return;
    const actionKey = `role-${member.id}`;
    setBusyActionId(actionKey);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/team/members/${member.id}/role`, {
        method: 'PATCH',
        body: { role: newRole },
        skipRefresh: true,
      });
      setFeedback({
        type: 'success',
        message: `Updated ${member.fullName}'s role to ${newRole}.`,
      });
      await Promise.all([loadMembers(), refreshWorkspace()]);
      if (selectedMemberId === member.id) {
        await loadMemberDetail(member.id);
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to update member role.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleStatusUpdate = async (
    member: TeamMemberRecord,
    newStatus: TeamMemberStatus
  ) => {
    if (!orgId || !permissions.canManageStatus || busyActionId || member.status === newStatus) {
      return;
    }
    const actionKey = `status-${member.id}`;
    setBusyActionId(actionKey);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/team/members/${member.id}/status`, {
        method: 'PATCH',
        body: { status: newStatus },
        skipRefresh: true,
      });
      setFeedback({
        type: 'success',
        message: `Updated ${member.fullName}'s membership status to ${newStatus}.`,
      });
      await Promise.all([loadMembers(), refreshWorkspace()]);
      if (selectedMemberId === member.id) {
        await loadMemberDetail(member.id);
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to update member status.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!orgId || !memberToRemove || !permissions.canRemoveMembers || busyActionId) return;
    const target = memberToRemove;
    const actionKey = `remove-${target.id}`;
    setBusyActionId(actionKey);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/team/members/${target.id}`, {
        method: 'DELETE',
        skipRefresh: true,
      });
      setMemberToRemove(null);
      if (selectedMemberId === target.id) {
        setSelectedMemberId(null);
        setMemberDetail(null);
      }
      setFeedback({
        type: 'success',
        message: `Removed ${target.fullName} (${target.email}) from the workspace.`,
      });
      await Promise.all([loadMembers(), refreshWorkspace()]);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to remove team member.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleAssignDepartment = async (memberId: string, departmentIdValue: string) => {
    if (!orgId || !permissions.canAssignDepartments || deptAssignSubmitting) return;
    setDeptAssignSubmitting(true);
    setFeedback(null);
    try {
      const payload = {
        departmentId: departmentIdValue === '' ? null : Number(departmentIdValue),
      };
      await apiRequest(
        `/api/organizations/${orgId}/team/members/${memberId}/department`,
        {
          method: 'PATCH',
          body: payload,
          skipRefresh: true,
        }
      );
      setFeedback({
        type: 'success',
        message: 'Updated team member department assignment.',
      });
      await Promise.all([loadMembers(), loadMemberDetail(memberId), refreshWorkspace()]);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to assign department.',
      });
    } finally {
      setDeptAssignSubmitting(false);
    }
  };

  const handleUpdateRoleModulePermission = async (
    role: MatrixRoleTab,
    moduleKey: string,
    moduleTitle: string,
    updates: {
      canView?: boolean;
      canCreate?: boolean;
      canEdit?: boolean;
      canDelete?: boolean;
    }
  ) => {
    if (!orgId || !canControlAllRoles || role === 'owner' || permissionBusyKey) return;
    const busyId = `${role}:${moduleKey}`;
    setPermissionBusyKey(busyId);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/team/role-permissions`, {
        method: 'PATCH',
        body: {
          role,
          moduleKey,
          ...updates,
        },
        skipRefresh: true,
      });
      setFeedback({
        type: 'success',
        message: `Updated ${role.toUpperCase()} permissions for ${moduleTitle}.`,
      });
      await refreshWorkspace();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to update role module permissions.',
      });
    } finally {
      setPermissionBusyKey(null);
    }
  };

  const handleResetRoleModulePermissions = async (targetRole?: MatrixRoleTab) => {
    if (!orgId || !canControlAllRoles || permissionBusyKey) return;
    const busyId = `reset:${targetRole || 'all'}`;
    setPermissionBusyKey(busyId);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/team/role-permissions/reset`, {
        method: 'POST',
        body: targetRole && targetRole !== 'owner' ? { role: targetRole } : {},
        skipRefresh: true,
      });
      setFeedback({
        type: 'success',
        message: targetRole
          ? `Reset ${targetRole.toUpperCase()} permissions back to default policy.`
          : 'Reset all workspace roles (Admin, Manager, Employee) back to default policy.',
      });
      await refreshWorkspace();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to reset role permissions.',
      });
    } finally {
      setPermissionBusyKey(null);
    }
  };

  if (!permissions.canView) {
    return (
      <div className="p-8">
        <div className="max-w-xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
            Team Module Access Restricted
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Your workspace role does not currently have permission to view team memberships and invitations.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Team & Workspace Access
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage tenant memberships, role hierarchy, access status, and workspace invitations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              loadMembers();
              loadInvitations();
              refreshWorkspace();
            }}
            disabled={membersLoading || invitationsLoading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                membersLoading || invitationsLoading ? 'animate-spin' : ''
              }`}
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('permissions')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
              activeTab === 'permissions'
                ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Shield className="w-3.5 h-3.5 text-indigo-500" />
            <span>Control All Roles</span>
          </button>

          {permissions.canInvite && (
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setIsInviteModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>Invite Member</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Alert */}
      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Active Members
            </span>
            <Users className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {overviewMetrics.activeMembers}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {overviewMetrics.totalMembers} total workspace memberships
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Pending Invitations
            </span>
            <Mail className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {overviewMetrics.pendingInvitations}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {overviewMetrics.acceptedInvitations} accepted · {overviewMetrics.revokedInvitations} revoked
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Owners & Admins
            </span>
            <Shield className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {overviewMetrics.ownersAndAdmins}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {overviewMetrics.managers} managers · {overviewMetrics.employees} employees
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Suspended / Inactive
            </span>
            <UserMinus className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {overviewMetrics.suspendedMembers + overviewMetrics.inactiveMembers}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {overviewMetrics.departmentsCount} linked HR departments
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('members')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
            activeTab === 'members'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 dark:border-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Team Members ({membersTotal})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('invitations')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
            activeTab === 'invitations'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 dark:border-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Invitations ({invitationsTotal})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('permissions')}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
            activeTab === 'permissions'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 dark:border-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Role Permissions Matrix
        </button>
      </div>

      {/* TAB 1: MEMBERS DIRECTORY */}
      {activeTab === 'members' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {/* Filter Bar */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={membersSearch}
                onChange={(e) => {
                  setMembersSearch(e.target.value);
                  setMembersPage(1);
                }}
                placeholder="Search by name, email, role, or designation..."
                className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={membersRoleFilter}
                onChange={(e) => {
                  setMembersRoleFilter(e.target.value);
                  setMembersPage(1);
                }}
                aria-label="Filter by role"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Roles</option>
                <option value="owner">Owner</option>
                <option value="admin">Admin</option>
                <option value="manager">Manager</option>
                <option value="employee">Employee</option>
              </select>

              <select
                value={membersStatusFilter}
                onChange={(e) => {
                  setMembersStatusFilter(e.target.value);
                  setMembersPage(1);
                }}
                aria-label="Filter by status"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="inactive">Inactive</option>
              </select>

              {departmentsList.length > 0 && (
                <select
                  value={membersDeptFilter}
                  onChange={(e) => {
                    setMembersDeptFilter(e.target.value);
                    setMembersPage(1);
                  }}
                  aria-label="Filter by department"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value="all">All Departments</option>
                  {departmentsList.map((d: any) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Members Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-3.5 px-4">Member</th>
                  <th className="py-3.5 px-4">Role</th>
                  <th className="py-3.5 px-4">Department / HR Profile</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Joined</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {membersLoading && members.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      Loading team members...
                    </td>
                  </tr>
                ) : members.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      No team members match the current filter criteria.
                    </td>
                  </tr>
                ) : (
                  members.map((member) => {
                    const policy = canActorManageTargetMember(
                      effectiveRole,
                      verifiedActualRole,
                      currentActorUserId,
                      {
                        userId: member.userId,
                        role: member.role,
                        status: member.status,
                        isSuperAdmin: member.isSuperAdmin,
                        hasLinkedEmployee: Boolean(member.employeeProfile),
                      },
                      permissions
                    );

                    const isRoleBusy = busyActionId === `role-${member.id}`;
                    const isStatusBusy = busyActionId === `status-${member.id}`;

                    return (
                      <tr
                        key={member.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold flex items-center justify-center shrink-0">
                              {(member.fullName || member.email || 'U')
                                .slice(0, 2)
                                .toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                <span>{member.fullName}</span>
                                {currentActorUserId === member.userId && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="text-slate-500 dark:text-slate-400 truncate">
                                {member.email}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          {policy.canChangeRole && policy.assignableRoles.length > 0 ? (
                            <select
                              value={member.role}
                              disabled={isRoleBusy}
                              onChange={(e) =>
                                handleRoleUpdate(
                                  member,
                                  e.target.value as AssignableTeamRole
                                )
                              }
                              aria-label={`Change role for ${member.fullName}`}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
                            >
                              {policy.assignableRoles.map((r) => (
                                <option key={r} value={r}>
                                  {r.charAt(0).toUpperCase() + r.slice(1)}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold uppercase tracking-wider ${
                                member.role === 'owner'
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : member.role === 'admin'
                                  ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                                  : member.role === 'manager'
                                  ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {member.role === 'owner' && <Lock className="w-3 h-3" />}
                              <span>{member.role}</span>
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          {member.employeeProfile ? (
                            <div>
                              <div className="font-medium text-slate-800 dark:text-slate-200">
                                {member.employeeProfile.departmentName || 'Unassigned Dept'}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {member.employeeProfile.designation} ·{' '}
                                <span className="tabular-nums">
                                  {member.employeeProfile.employeeCode}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">No linked HR record</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold uppercase tracking-wider ${
                              member.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : member.status === 'suspended'
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {member.status}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums">
                          {member.joinedAt
                            ? new Date(member.joinedAt).toLocaleDateString()
                            : '—'}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => loadMemberDetail(member.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium transition-colors"
                              title="View member details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Details</span>
                            </button>

                            {policy.canChangeStatus && (
                              <>
                                {member.status !== 'active' ? (
                                  <button
                                    type="button"
                                    disabled={isStatusBusy}
                                    onClick={() => handleStatusUpdate(member, 'active')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-semibold transition-colors disabled:opacity-50"
                                    title="Activate member"
                                  >
                                    <UserCheck className="w-3.5 h-3.5" />
                                    <span>Activate</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isStatusBusy}
                                    onClick={() => handleStatusUpdate(member, 'suspended')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 font-semibold transition-colors disabled:opacity-50"
                                    title="Suspend member"
                                  >
                                    <UserMinus className="w-3.5 h-3.5" />
                                    <span>Suspend</span>
                                  </button>
                                )}
                              </>
                            )}

                            {policy.canRemove && (
                              <button
                                type="button"
                                onClick={() => setMemberToRemove(member)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 font-semibold transition-colors"
                                title="Remove member from workspace"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Remove</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <div className="tabular-nums">
              Showing page {membersPage} of {membersTotalPages} ({membersTotal} total members)
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={membersPage <= 1 || membersLoading}
                onClick={() => setMembersPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={membersPage >= membersTotalPages || membersLoading}
                onClick={() => setMembersPage((p) => Math.min(membersTotalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INVITATIONS */}
      {activeTab === 'invitations' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={invitationsSearch}
                onChange={(e) => {
                  setInvitationsSearch(e.target.value);
                  setInvitationsPage(1);
                }}
                placeholder="Search invitations by email or role..."
                className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={invitationsStatusFilter}
                onChange={(e) => {
                  setInvitationsStatusFilter(e.target.value);
                  setInvitationsPage(1);
                }}
                aria-label="Filter invitations by status"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="accepted">Accepted</option>
                <option value="expired">Expired</option>
                <option value="revoked">Revoked</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-3.5 px-4">Invited Email</th>
                  <th className="py-3.5 px-4">Assigned Role</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Invited By</th>
                  <th className="py-3.5 px-4">Expires</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {invitationsLoading && invitations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      Loading workspace invitations...
                    </td>
                  </tr>
                ) : invitations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      No invitations found for this workspace.
                    </td>
                  </tr>
                ) : (
                  invitations.map((inv) => {
                    const effectiveStatus =
                      inv.effectiveStatus || computeEffectiveInvitationStatus(inv);
                    const isRevokeBusy = busyActionId === `revoke-${inv.id}`;

                    return (
                      <tr
                        key={inv.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-white">
                          {inv.email}
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {inv.role}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold uppercase tracking-wider ${
                              effectiveStatus === 'pending'
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : effectiveStatus === 'accepted'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : effectiveStatus === 'revoked'
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            <span>{effectiveStatus}</span>
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-slate-500 dark:text-slate-400">
                          {inv.invitedByEmail || 'System'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums">
                          {inv.expiresAt
                            ? new Date(inv.expiresAt).toLocaleDateString()
                            : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {permissions.canRevokeInvitations &&
                          effectiveStatus === 'pending' ? (
                            <button
                              type="button"
                              disabled={isRevokeBusy}
                              onClick={() => handleRevokeInvitation(inv)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 font-semibold transition-colors disabled:opacity-50"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{isRevokeBusy ? 'Revoking...' : 'Revoke'}</span>
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <div className="tabular-nums">
              Showing page {invitationsPage} of {invitationsTotalPages} ({invitationsTotal} total invitations)
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={invitationsPage <= 1 || invitationsLoading}
                onClick={() => setInvitationsPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={invitationsPage >= invitationsTotalPages || invitationsLoading}
                onClick={() =>
                  setInvitationsPage((p) => Math.min(invitationsTotalPages, p + 1))
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ROLE PERMISSIONS MATRIX */}
      {activeTab === 'permissions' && (
        <div className="space-y-4">
          {/* Role Control Header & Role Switcher Pills */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    All-Role Access & Module Permission Control System
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                      canControlAllRoles
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Shield className="w-3 h-3" />
                    {canControlAllRoles
                      ? userProfile?.isSuperAdmin
                        ? 'Super Admin Full Control Active'
                        : 'Owner Full Control Active'
                      : `Read-Only Matrix (${effectiveRole.toUpperCase()})`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Select any workspace role below to inspect or toggle exactly which of the 19 business modules that role can View, Create, Edit, or Delete. Changes apply immediately in PostgreSQL.
                </p>
              </div>

              {canControlAllRoles && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {selectedMatrixRole !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => handleResetRoleModulePermissions(selectedMatrixRole)}
                      disabled={Boolean(permissionBusyKey)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          permissionBusyKey === `reset:${selectedMatrixRole}` ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Reset {ROLE_CONTROL_META[selectedMatrixRole].label} to Default</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleResetRoleModulePermissions()}
                    disabled={Boolean(permissionBusyKey)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/15 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        permissionBusyKey === 'reset:all' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Reset All Roles</span>
                  </button>
                </div>
              )}
            </div>

            {/* Role Selector Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              {(['admin', 'manager', 'employee', 'owner'] as const).map((roleKey) => {
                const meta = ROLE_CONTROL_META[roleKey];
                const isSelected = selectedMatrixRole === roleKey;
                const rawPerms = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
                const roleRows = rawPerms.filter(
                  (p: any) => String(p.role || '').trim().toLowerCase() === roleKey
                );
                const viewCount =
                  roleKey === 'owner'
                    ? configurableWorkspaceModules.length
                    : roleRows.filter((r: any) => Boolean(r.canView)).length;
                const editCount =
                  roleKey === 'owner'
                    ? configurableWorkspaceModules.length
                    : roleRows.filter((r: any) => Boolean(r.canEdit)).length;
                const deleteCount =
                  roleKey === 'owner'
                    ? configurableWorkspaceModules.length
                    : roleRows.filter((r: any) => Boolean(r.canDelete)).length;

                return (
                  <button
                    key={roleKey}
                    type="button"
                    onClick={() => setSelectedMatrixRole(roleKey)}
                    className={`text-left p-3.5 rounded-xl border transition-all ${
                      isSelected
                        ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-500/[0.07] dark:bg-indigo-500/[0.12] ring-2 ring-indigo-500/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {meta.label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          isSelected
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {meta.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 line-clamp-2 leading-snug">
                      {meta.summary}
                    </p>
                    <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>View: {viewCount}/19</span>
                      <span>Edit: {editCount}/19</span>
                      <span>Delete: {deleteCount}/19</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 19-Module Interactive Matrix Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  {ROLE_CONTROL_META[selectedMatrixRole].label} Role — 19 Module Capability Matrix
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedMatrixRole === 'owner'
                    ? 'Workspace Owner has locked full access across all 19 modules to prevent accidental lockout.'
                    : canControlAllRoles
                      ? `Click any capability button (View, Create, Edit, Delete) or preset below to live-update ${ROLE_CONTROL_META[selectedMatrixRole].label} access.`
                      : `Viewing server-enforced permissions for ${ROLE_CONTROL_META[selectedMatrixRole].label}. Only Workspace Owner or Super Admin can modify role permissions.`}
                </p>
              </div>
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Note: Super Admin (#20) is strictly reserved for verified platform governance.
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-4">Module</th>
                    <th className="py-3 px-4 text-center">View</th>
                    <th className="py-3 px-4 text-center">Create</th>
                    <th className="py-3 px-4 text-center">Edit</th>
                    <th className="py-3 px-4 text-center">Delete</th>
                    {canControlAllRoles && selectedMatrixRole !== 'owner' && (
                      <th className="py-3 px-4 text-right">Quick Control</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {configurableWorkspaceModules.map((mod) => {
                    const rawPerms = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
                    const permRow =
                      rawPerms.find(
                        (p: any) =>
                          (p.moduleKey === mod.id || p.moduleId === mod.id) &&
                          (!p.role ||
                            String(p.role).trim().toLowerCase() === selectedMatrixRole)
                      ) || null;

                    const effectivePerm =
                      selectedMatrixRole === 'owner'
                        ? { canView: true, canCreate: true, canEdit: true, canDelete: true }
                        : {
                            canView: Boolean(permRow?.canView),
                            canCreate: Boolean(permRow?.canCreate),
                            canEdit: Boolean(permRow?.canEdit),
                            canDelete: Boolean(permRow?.canDelete),
                          };

                    const isRowBusy =
                      permissionBusyKey === `${selectedMatrixRole}:${mod.id}`;
                    const isRowEditable =
                      canControlAllRoles && selectedMatrixRole !== 'owner';

                    return (
                      <tr
                        key={mod.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 shrink-0">
                              {String(mod.number).padStart(2, '0')}
                            </span>
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {mod.title}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {mod.category} · <span className="font-mono">{mod.id}</span>
                              </div>
                            </div>
                          </div>
                        </td>

                        {(['canView', 'canCreate', 'canEdit', 'canDelete'] as const).map(
                          (capKey) => {
                            const allowed = effectivePerm[capKey];
                            const capLabel =
                              capKey === 'canView'
                                ? 'View'
                                : capKey === 'canCreate'
                                  ? 'Create'
                                  : capKey === 'canEdit'
                                    ? 'Edit'
                                    : 'Delete';

                            return (
                              <td key={capKey} className="py-3 px-4 text-center">
                                {isRowEditable ? (
                                  <button
                                    type="button"
                                    disabled={Boolean(permissionBusyKey)}
                                    onClick={() =>
                                      handleUpdateRoleModulePermission(
                                        selectedMatrixRole,
                                        mod.id,
                                        mod.title,
                                        { [capKey]: !allowed }
                                      )
                                    }
                                    title={`Toggle ${capLabel} permission for ${ROLE_CONTROL_META[selectedMatrixRole].label} on ${mod.title}`}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all disabled:opacity-50 ${
                                      allowed
                                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                                        : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        allowed ? 'bg-emerald-500' : 'bg-slate-400'
                                      }`}
                                    />
                                    <span>{allowed ? 'Allowed' : 'Restricted'}</span>
                                  </button>
                                ) : (
                                  <span
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                                      allowed
                                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        allowed ? 'bg-emerald-500' : 'bg-slate-400'
                                      }`}
                                    />
                                    <span>{allowed ? 'Allowed' : 'Restricted'}</span>
                                  </span>
                                )}
                              </td>
                            );
                          }
                        )}

                        {canControlAllRoles && selectedMatrixRole !== 'owner' && (
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={Boolean(permissionBusyKey)}
                                onClick={() =>
                                  handleUpdateRoleModulePermission(
                                    selectedMatrixRole,
                                    mod.id,
                                    mod.title,
                                    {
                                      canView: true,
                                      canCreate: true,
                                      canEdit: true,
                                      canDelete: true,
                                    }
                                  )
                                }
                                className="px-2 py-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 transition-colors disabled:opacity-50"
                              >
                                Full Access
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(permissionBusyKey)}
                                onClick={() =>
                                  handleUpdateRoleModulePermission(
                                    selectedMatrixRole,
                                    mod.id,
                                    mod.title,
                                    {
                                      canView: true,
                                      canCreate: false,
                                      canEdit: false,
                                      canDelete: false,
                                    }
                                  )
                                }
                                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 transition-colors disabled:opacity-50"
                              >
                                View Only
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(permissionBusyKey)}
                                onClick={() =>
                                  handleUpdateRoleModulePermission(
                                    selectedMatrixRole,
                                    mod.id,
                                    mod.title,
                                    {
                                      canView: false,
                                      canCreate: false,
                                      canEdit: false,
                                      canDelete: false,
                                    }
                                  )
                                }
                                className="px-2 py-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-semibold text-rose-700 dark:text-rose-300 transition-colors disabled:opacity-50"
                              >
                                {isRowBusy ? 'Saving...' : 'Block'}
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* INVITE TEAM MEMBER MODAL */}
      {isInviteModalOpen && permissions.canInvite && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Invite Team Member
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Send a tenant-isolated workspace invitation.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsInviteModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleInviteSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Work Email Address
                </label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="colleague@company.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Workspace Role
                </label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as AssignableTeamRole)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="employee">Employee (Standard module operations)</option>
                  <option value="manager">Manager (Operational oversight & approvals)</option>
                  <option value="admin">Admin (Full workspace management)</option>
                </select>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsInviteModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviteSubmitting}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {inviteSubmitting ? 'Sending Invitation...' : 'Send Invitation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MEMBER REMOVAL CONFIRMATION MODAL */}
      {memberToRemove && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Remove Team Member
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Are you sure you want to remove{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {memberToRemove.fullName}
                  </span>{' '}
                  ({memberToRemove.email}) from this organization? Their workspace access will be revoked immediately.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMemberToRemove(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyActionId === `remove-${memberToRemove.id}`}
                onClick={handleConfirmRemoveMember}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyActionId === `remove-${memberToRemove.id}`
                  ? 'Removing...'
                  : 'Confirm Removal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MEMBER DETAIL DRAWER / MODAL */}
      {selectedMemberId && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col justify-between overflow-y-auto">
            <div>
              <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Team Member Profile
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tenant-verified membership & HR directory association
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMemberId(null);
                    setMemberDetail(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {memberDetailLoading || !memberDetail ? (
                <div className="p-12 text-center text-xs text-slate-400">
                  Loading member profile...
                </div>
              ) : (
                <div className="p-6 space-y-6">
                  {/* Identity header */}
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold text-base flex items-center justify-center">
                      {(memberDetail.fullName || memberDetail.email || 'U')
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                    <div>
                      <h4 className="text-base font-bold text-slate-900 dark:text-white">
                        {memberDetail.fullName}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {memberDetail.email}
                      </p>
                    </div>
                  </div>

                  {/* Core Membership Metadata */}
                  <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                    <div>
                      <span className="text-slate-400 block mb-0.5">Workspace Role</span>
                      <span className="font-bold uppercase text-slate-900 dark:text-white">
                        {memberDetail.role}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block mb-0.5">Access Status</span>
                      <span className="font-bold uppercase text-slate-900 dark:text-white">
                        {memberDetail.status}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block mb-0.5">Joined Workspace</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                        {memberDetail.joinedAt
                          ? new Date(memberDetail.joinedAt).toLocaleDateString()
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block mb-0.5">Phone</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                        {memberDetail.phone || 'Not provided'}
                      </span>
                    </div>
                  </div>

                  {/* Linked HR Profile & Department Assignment */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Linked HR Employee Profile</span>
                    </div>

                    {memberDetail.employeeProfile ? (
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <span className="text-slate-400 block mb-0.5">Employee Code</span>
                            <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                              {memberDetail.employeeProfile.employeeCode}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Designation</span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {memberDetail.employeeProfile.designation}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Employment Type</span>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {memberDetail.employeeProfile.employmentType}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Work Location</span>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {memberDetail.employeeProfile.workLocation || 'Default'}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Assigned Department
                          </label>
                          {permissions.canAssignDepartments ? (
                            <select
                              value={memberDetail.employeeProfile.departmentId || ''}
                              disabled={deptAssignSubmitting}
                              onChange={(e) =>
                                handleAssignDepartment(memberDetail.id, e.target.value)
                              }
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-white"
                            >
                              <option value="">Unassigned</option>
                              {departmentsList.map((d: any) => (
                                <option key={d.id} value={String(d.id)}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {memberDetail.employeeProfile.departmentName || 'Unassigned'}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        This workspace user does not currently have a linked HR employee profile in Employees & HR.
                      </div>
                    )}
                  </div>

                  {/* Recent Audit Activity */}
                  <div className="space-y-2.5">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400 block">
                      Recent Membership Audit Trail
                    </span>
                    {Array.isArray(memberDetail.recentActivity) &&
                    memberDetail.recentActivity.length > 0 ? (
                      <div className="space-y-2">
                        {memberDetail.recentActivity.map((act: any) => (
                          <div
                            key={act.id}
                            className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between"
                          >
                            <div>
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {act.action}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                By {act.actorEmail}
                              </div>
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {act.createdAt
                                ? new Date(act.createdAt).toLocaleDateString()
                                : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400">
                        No recent membership modifications recorded.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setSelectedMemberId(null);
                  setMemberDetail(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
