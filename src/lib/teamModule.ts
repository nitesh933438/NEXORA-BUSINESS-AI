export const TEAM_ROLES = ['owner', 'admin', 'manager', 'employee'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const ASSIGNABLE_TEAM_ROLES = ['admin', 'manager', 'employee'] as const;
export type AssignableTeamRole = (typeof ASSIGNABLE_TEAM_ROLES)[number];

export const TEAM_MEMBER_STATUSES = ['active', 'inactive', 'suspended'] as const;
export type TeamMemberStatus = (typeof TEAM_MEMBER_STATUSES)[number];

export const TEAM_INVITATION_STATUSES = ['pending', 'accepted', 'expired', 'revoked'] as const;
export type TeamInvitationStatus = (typeof TEAM_INVITATION_STATUSES)[number];

export interface TeamModulePermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canInvite: boolean;
  canManageRoles: boolean;
  canManageStatus: boolean;
  canRemoveMembers: boolean;
  canRevokeInvitations: boolean;
  canAssignDepartments: boolean;
}

export interface TeamMemberRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: TeamRole;
  status: TeamMemberStatus;
  joinedAt: string;
  fullName: string;
  email: string;
  phone?: string | null;
  avatarUrl?: string | null;
  isSuperAdmin?: boolean;
  employeeProfile?: {
    id: string;
    employeeCode: string;
    designation: string;
    departmentId: string | null;
    departmentName: string | null;
    employmentType: string;
    workLocation: string | null;
    status: string;
  } | null;
}

export interface TeamInvitationRecord {
  id: string;
  organizationId: string;
  email: string;
  role: AssignableTeamRole;
  status: TeamInvitationStatus;
  effectiveStatus: TeamInvitationStatus;
  invitedByEmail: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface TargetMemberActionPolicy {
  canChangeRole: boolean;
  canChangeStatus: boolean;
  canRemove: boolean;
  canAssignDepartment: boolean;
  assignableRoles: AssignableTeamRole[];
  lockReason: string | null;
}

export function isValidTeamRole(role: unknown): role is TeamRole {
  return typeof role === 'string' && (TEAM_ROLES as readonly string[]).includes(role);
}

export function isValidAssignableTeamRole(role: unknown): role is AssignableTeamRole {
  return typeof role === 'string' && (ASSIGNABLE_TEAM_ROLES as readonly string[]).includes(role);
}

export function isValidTeamMemberStatus(status: unknown): status is TeamMemberStatus {
  return typeof status === 'string' && (TEAM_MEMBER_STATUSES as readonly string[]).includes(status);
}

export function isValidTeamInvitationStatus(status: unknown): status is TeamInvitationStatus {
  return typeof status === 'string' && (TEAM_INVITATION_STATUSES as readonly string[]).includes(status);
}

/**
 * Fail-closed server-backed permission resolver for the Team module.
 * Requires both the workspace bundle permission flag AND an authoritative owner/admin role
 * for privileged team mutations (inviting, role changes, suspension, revocation, removal).
 */
export function resolveTeamPermissions(
  bundle:
    | {
        permissions?: Array<{
          moduleId?: string;
          moduleKey?: string;
          role?: string;
          canView?: boolean;
          canCreate?: boolean;
          canEdit?: boolean;
          canDelete?: boolean;
        }>;
      }
    | null
    | undefined,
  effectiveRole?: string | null,
  actualRole?: string | null
): TeamModulePermissions {
  const normalizedEffective = String(effectiveRole || '').trim().toLowerCase();
  const normalizedActual = String(actualRole || normalizedEffective).trim().toLowerCase();

  const isPrivilegedRole =
    (normalizedEffective === 'owner' || normalizedEffective === 'admin') &&
    (normalizedActual === 'owner' || normalizedActual === 'admin');

  const permList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
  const teamPerm =
    permList.find(
      (p) =>
        (p.moduleId === 'team' || p.moduleKey === 'team') &&
        (!p.role || String(p.role).trim().toLowerCase() === normalizedEffective)
    ) ||
    permList.find((p) => p.moduleId === 'team' || !p.role && p.moduleKey === 'team');

  // If the bundle explicitly contains team permissions, use them; otherwise fail-closed except for owner/admin.
  const canView = teamPerm ? Boolean(teamPerm.canView) : isPrivilegedRole;
  const canCreate = teamPerm ? Boolean(teamPerm.canCreate) : isPrivilegedRole;
  const canEdit = teamPerm ? Boolean(teamPerm.canEdit) : isPrivilegedRole;
  const canDelete = teamPerm ? Boolean(teamPerm.canDelete) : isPrivilegedRole;

  return {
    canView,
    canCreate,
    canEdit,
    canDelete,
    canInvite: Boolean(canView && canCreate && isPrivilegedRole),
    canManageRoles: Boolean(canView && canEdit && isPrivilegedRole),
    canManageStatus: Boolean(canView && canEdit && isPrivilegedRole),
    canRevokeInvitations: Boolean(canView && (canEdit || canDelete) && isPrivilegedRole),
    canRemoveMembers: Boolean(canView && canDelete && isPrivilegedRole),
    canAssignDepartments: Boolean(canView && canEdit && isPrivilegedRole),
  };
}

/**
 * Evaluates whether an actor can mutate a specific target member's role, status, department, or membership.
 * Enforces self-modification prevention, owner protection, super-admin protection, and role-hierarchy rules.
 */
export function canActorManageTargetMember(
  actorEffectiveRole: string | null | undefined,
  actorActualRole: string | null | undefined,
  actorUserId: string | null | undefined,
  targetMember: {
    userId: string;
    role: string;
    status?: string;
    isSuperAdmin?: boolean;
    hasLinkedEmployee?: boolean;
  },
  modulePermissions?: TeamModulePermissions
): TargetMemberActionPolicy {
  const normalizedEffective = String(actorEffectiveRole || '').trim().toLowerCase();
  const normalizedActual = String(actorActualRole || normalizedEffective).trim().toLowerCase();
  const targetRole = String(targetMember.role || '').trim().toLowerCase();

  const isOwnerActor = normalizedEffective === 'owner' && normalizedActual === 'owner';
  const isAdminActor =
    (normalizedEffective === 'admin' || normalizedEffective === 'owner') &&
    (normalizedActual === 'admin' || normalizedActual === 'owner');

  if (!isAdminActor) {
    return {
      canChangeRole: false,
      canChangeStatus: false,
      canRemove: false,
      canAssignDepartment: false,
      assignableRoles: [],
      lockReason: 'Only workspace owners and administrators can manage team members.',
    };
  }

  if (targetRole === 'owner') {
    return {
      canChangeRole: false,
      canChangeStatus: false,
      canRemove: false,
      canAssignDepartment: Boolean(isOwnerActor && (modulePermissions ? modulePermissions.canAssignDepartments : true)),
      assignableRoles: [],
      lockReason: 'Workspace owner account is protected from role demotion, suspension, or removal.',
    };
  }

  if (targetMember.isSuperAdmin) {
    return {
      canChangeRole: false,
      canChangeStatus: false,
      canRemove: false,
      canAssignDepartment: false,
      assignableRoles: [],
      lockReason: 'Platform super-admin membership is protected.',
    };
  }

  if (actorUserId && targetMember.userId === actorUserId) {
    return {
      canChangeRole: false,
      canChangeStatus: false,
      canRemove: false,
      canAssignDepartment: Boolean(modulePermissions ? modulePermissions.canAssignDepartments : true),
      assignableRoles: [],
      lockReason: 'You cannot modify your own role, status, or membership.',
    };
  }

  if (!isOwnerActor && targetRole === 'admin') {
    return {
      canChangeRole: false,
      canChangeStatus: false,
      canRemove: false,
      canAssignDepartment: false,
      assignableRoles: [],
      lockReason: 'Only the workspace owner can modify or remove another administrator.',
    };
  }

  const assignableRoles: AssignableTeamRole[] = isOwnerActor
    ? ['admin', 'manager', 'employee']
    : ['manager', 'employee'];

  return {
    canChangeRole: modulePermissions ? modulePermissions.canManageRoles : true,
    canChangeStatus: modulePermissions ? modulePermissions.canManageStatus : true,
    canRemove: modulePermissions ? modulePermissions.canRemoveMembers : true,
    canAssignDepartment: modulePermissions ? modulePermissions.canAssignDepartments : true,
    assignableRoles,
    lockReason: null,
  };
}

export function computeEffectiveInvitationStatus(
  invitation: { status?: string | null; expiresAt?: string | Date | null },
  now: Date = new Date()
): TeamInvitationStatus {
  const rawStatus = String(invitation.status || 'pending').trim().toLowerCase();
  if (rawStatus === 'accepted') return 'accepted';
  if (rawStatus === 'revoked') return 'revoked';
  if (rawStatus === 'expired') return 'expired';

  if (invitation.expiresAt) {
    const expiryTime =
      invitation.expiresAt instanceof Date
        ? invitation.expiresAt.getTime()
        : new Date(invitation.expiresAt).getTime();
    if (!Number.isNaN(expiryTime) && expiryTime < now.getTime()) {
      return 'expired';
    }
  }

  return 'pending';
}

export function computeTeamOverviewMetrics(
  members: Array<{ role?: string; status?: string }>,
  invitations: Array<{ status?: string; expiresAt?: string | Date | null }>,
  departmentsCount = 0,
  now: Date = new Date()
) {
  let activeMembers = 0;
  let suspendedMembers = 0;
  let inactiveMembers = 0;
  let ownersAndAdmins = 0;
  let managers = 0;
  let employees = 0;

  for (const m of members) {
    const status = String(m.status || 'active').toLowerCase();
    const role = String(m.role || 'employee').toLowerCase();
    if (status === 'active') activeMembers++;
    else if (status === 'suspended') suspendedMembers++;
    else if (status === 'inactive') inactiveMembers++;

    if (role === 'owner' || role === 'admin') ownersAndAdmins++;
    else if (role === 'manager') managers++;
    else employees++;
  }

  let pendingInvitations = 0;
  let expiredInvitations = 0;
  let revokedInvitations = 0;
  let acceptedInvitations = 0;

  for (const inv of invitations) {
    const eff = computeEffectiveInvitationStatus(inv, now);
    if (eff === 'pending') pendingInvitations++;
    else if (eff === 'expired') expiredInvitations++;
    else if (eff === 'revoked') revokedInvitations++;
    else if (eff === 'accepted') acceptedInvitations++;
  }

  return {
    totalMembers: members.length,
    activeMembers,
    suspendedMembers,
    inactiveMembers,
    ownersAndAdmins,
    managers,
    employees,
    pendingInvitations,
    expiredInvitations,
    revokedInvitations,
    acceptedInvitations,
    departmentsCount,
  };
}
