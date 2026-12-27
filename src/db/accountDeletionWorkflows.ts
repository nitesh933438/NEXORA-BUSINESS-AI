import crypto from 'node:crypto';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accountDeletionRequests,
  auditLogs,
  notifications,
  organizationMemberships,
  organizations,
  storageFiles,
  users,
} from './schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { deleteOrganizationFile } from '../services/storage.ts';
import { getLaunchLegalConfig } from '../config/launchConfig.ts';
import { logSecurityEvent, redactSensitiveText } from '../lib/securityLogger.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';

export type AccountDeletionScope = 'account_and_personal_data' | 'organization_and_account';
export type AccountDeletionStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'failed';

export interface AccountDeletionRequestRecord {
  requestId: string;
  userId: number;
  userEmail: string;
  organizationId: number | null;
  status: AccountDeletionStatus;
  reason: string;
  scope: AccountDeletionScope;
  estimatedReviewDays: number;
  retentionNotice: string;
  requestedAt: string;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  executedAt?: string | null;
  firebaseDeletionStatus?: string;
}

export interface SuperAdminAccountDeletionRecord extends AccountDeletionRequestRecord {
  id: number;
  targetUid: string;
  confirmationPhrase: string;
  ownershipTransferToUserId: number | null;
  closeOrganization: boolean;
  reviewedByEmail: string | null;
  executedByEmail: string | null;
  firebaseDeletionError: string | null;
  storageDeletionSummary: Record<string, unknown> | null;
  executionResult: Record<string, unknown> | null;
}

export interface AccountDeletionDryRunResult {
  dryRun: true;
  requestId: string;
  status: AccountDeletionStatus;
  canExecute: boolean;
  requiresApproval: boolean;
  confirmationPhrase: string;
  blockers: string[];
  impact: {
    targetUserId: number;
    targetUid: string;
    activeMembershipCount: number;
    ownedOrganizations: Array<{
      organizationId: number;
      organizationName: string;
      otherActiveOwnersCount: number;
      otherActiveMembersCount: number;
      actionPlanned: 'leave_to_existing_owner' | 'transfer_ownership' | 'close_organization' | 'blocked_sole_owner';
    }>;
    storageFilesToDeleteCount: number;
    auditLogsToPreserveAndAnonymizeCount: number;
    firebaseAuthDeletionPlanned: boolean;
  };
}

export interface AccountDeletionExecutionResult {
  dryRun: false;
  requestId: string;
  status: 'executed';
  executedAt: string;
  firebaseDeletionStatus: 'deleted' | 'already_missing';
  ownershipTransfers: Array<{ organizationId: number; newOwnerUserId: number }>;
  closedOrganizationIds: number[];
  deactivatedMembershipCount: number;
  storageCleanup: {
    attempted: number;
    deleted: number;
    failed: number;
    errors: string[];
  };
  auditLogsPreservedAndAnonymized: number;
  userAnonymizedEmail: string;
}

export interface AccountDeletionExternalAdapters {
  deleteFirebaseUser?: (uid: string) => Promise<void>;
  deleteStoredFile?: (organizationId: number, fileId: number) => Promise<void>;
}

let testExternalAdapters: AccountDeletionExternalAdapters | null = null;

export function setAccountDeletionAdaptersForTesting(
  adapters: AccountDeletionExternalAdapters | null
): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setAccountDeletionAdaptersForTesting can only run in NODE_ENV=test');
  }
  testExternalAdapters = adapters;
}

async function assertSuperAdminOperator(operatorUserId: number) {
  const [operator] = await db
    .select()
    .from(users)
    .where(eq(users.id, operatorUserId))
    .limit(1);

  if (!operator || operator.isSuspended || !operator.isSuperAdmin) {
    logSecurityEvent({
      event: 'SUPER_ADMIN_ACCESS_DENIED',
      actorUid: operator?.uid,
      actorEmail: operator?.email,
      details: `Unauthorized attempt to access account deletion operator workflow by userId=${operatorUserId}.`,
    });
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Forbidden: Super Admin privileges are required to review or execute account deletion requests.'
    );
  }
  return operator;
}

function mapUserFacingRecord(
  row: typeof accountDeletionRequests.$inferSelect
): AccountDeletionRequestRecord {
  return {
    requestId: row.requestId,
    userId: row.targetUserId,
    userEmail: row.targetEmail,
    organizationId: row.targetOrganizationId ?? null,
    status: row.status as AccountDeletionStatus,
    reason: row.reason,
    scope:
      row.scope === 'organization_and_account'
        ? 'organization_and_account'
        : 'account_and_personal_data',
    estimatedReviewDays: row.estimatedReviewDays,
    retentionNotice: row.retentionNotice,
    requestedAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    reviewNotes: row.reviewNotes ?? null,
    executedAt: row.executedAt ? row.executedAt.toISOString() : null,
    firebaseDeletionStatus: row.firebaseDeletionStatus,
  };
}

function parseJsonSafe(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function mapSuperAdminRecord(
  row: typeof accountDeletionRequests.$inferSelect
): SuperAdminAccountDeletionRecord {
  return {
    ...mapUserFacingRecord(row),
    id: row.id,
    targetUid: row.targetUid,
    confirmationPhrase: row.confirmationPhrase,
    ownershipTransferToUserId: row.ownershipTransferToUserId ?? null,
    closeOrganization: row.closeOrganization,
    reviewedByEmail: row.reviewedByEmail ?? null,
    executedByEmail: row.executedByEmail ?? null,
    firebaseDeletionError: row.firebaseDeletionError ?? null,
    storageDeletionSummary: parseJsonSafe(row.storageDeletionSummaryJson),
    executionResult: parseJsonSafe(row.executionResultJson),
  };
}

/**
 * Creates a durable, audited account deletion request.
 * Never auto-purges accounts or organizations; requires explicit Super Admin approval & confirmation.
 */
export async function createAccountDeletionRequestWorkflow(
  userId: number,
  userEmail: string,
  params: {
    reason?: string;
    scope?: AccountDeletionScope;
    organizationId?: number | null;
  } = {}
): Promise<AccountDeletionRequestRecord> {
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) {
    throw new AppSecurityError(404, 'USER_NOT_FOUND', 'Authenticated user record not found.');
  }

  const sanitizedReason = sanitizeText(params.reason || 'User requested account deletion.', 500);
  const scope: AccountDeletionScope =
    params.scope === 'organization_and_account'
      ? 'organization_and_account'
      : 'account_and_personal_data';

  const legalConfig = getLaunchLegalConfig();

  const memberships = await db
    .select({
      organizationId: organizationMemberships.organizationId,
      role: organizationMemberships.role,
    })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    );

  let targetOrgId: number | null = null;
  if (params.organizationId && Number.isSafeInteger(params.organizationId)) {
    const matched = memberships.find((m) => m.organizationId === params.organizationId);
    if (!matched) {
      throw new AppSecurityError(
        403,
        'TENANT_ACCESS_DENIED',
        'Access denied: you can only reference an organization workspace you belong to.'
      );
    }
    if (scope === 'organization_and_account' && matched.role !== 'owner') {
      throw new AppSecurityError(
        403,
        'OWNER_REQUIRED',
        'Only an organization Owner can request full organization data deletion.'
      );
    }
    targetOrgId = matched.organizationId;
  } else if (scope === 'organization_and_account') {
    const owned = memberships.find((m) => m.role === 'owner');
    if (!owned) {
      throw new AppSecurityError(
        403,
        'OWNER_REQUIRED',
        'Only an organization Owner can request full organization data deletion.'
      );
    }
    targetOrgId = owned.organizationId;
  } else if (memberships.length > 0) {
    targetOrgId = memberships[0].organizationId;
  }

  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const requestId = `DEL-${userId}-${Date.now().toString(36).toUpperCase()}-${suffix}`;
  const confirmationPhrase = `CONFIRM-DELETE-${requestId}`;
  const requestedAt = new Date();
  const retentionNotice = `Recorded for manual compliance review within ${legalConfig.deletionReviewDays} days. Shared organization financial ledgers and statutory audit trails are subject to the ${legalConfig.dataRetentionDays}-day retention policy before permanent purge.`;

  const [inserted] = await db.transaction(async (tx) => {
    const createdRows = await tx
      .insert(accountDeletionRequests)
      .values({
        requestId,
        targetUserId: userId,
        targetUid: userRow.uid,
        targetEmail: userEmail,
        targetOrganizationId: targetOrgId,
        scope,
        status: 'pending_review',
        reason: sanitizedReason,
        confirmationPhrase,
        closeOrganization: scope === 'organization_and_account',
        estimatedReviewDays: legalConfig.deletionReviewDays,
        retentionNotice,
        createdAt: requestedAt,
        updatedAt: requestedAt,
      })
      .returning();

    if (targetOrgId) {
      await tx.insert(auditLogs).values({
        organizationId: targetOrgId,
        actorUserId: userId,
        actorEmail: userEmail,
        action: 'ACCOUNT_DELETION_REQUESTED',
        actionCategory: 'security',
        entityType: 'user_account',
        entityId: requestId,
        description: `User submitted ${scope} deletion request (${requestId}).`,
        metadataJson: JSON.stringify({
          requestId,
          scope,
          reason: sanitizedReason,
          estimatedReviewDays: legalConfig.deletionReviewDays,
          requestedAt: requestedAt.toISOString(),
        }),
      });

      await tx.insert(notifications).values({
        organizationId: targetOrgId,
        userId,
        title: 'Account / Data Deletion Request Recorded',
        message: `Request ${requestId} has been logged for review within ${legalConfig.deletionReviewDays} days.`,
        isRead: false,
      });
    }

    return createdRows;
  });

  logSecurityEvent({
    event: 'ACCOUNT_DELETION_REQUESTED',
    actorUid: userRow.uid,
    actorEmail: userEmail,
    organizationId: targetOrgId ?? undefined,
    details: `Account deletion request ${requestId} recorded (scope=${scope}, userId=${userId}).`,
  });

  return mapUserFacingRecord(inserted);
}

/**
 * Lists deletion requests belonging strictly to the authenticated user.
 */
export async function listUserAccountDeletionRequestsWorkflow(
  userId: number
): Promise<AccountDeletionRequestRecord[]> {
  const rows = await db
    .select()
    .from(accountDeletionRequests)
    .where(eq(accountDeletionRequests.targetUserId, userId))
    .orderBy(desc(accountDeletionRequests.createdAt))
    .limit(20);

  return rows.map(mapUserFacingRecord);
}

/**
 * Super Admin operator listing of all account deletion requests.
 */
export async function listAllAccountDeletionRequestsWorkflow(
  operatorUserId: number,
  filters?: { status?: string; limit?: number }
): Promise<SuperAdminAccountDeletionRecord[]> {
  await assertSuperAdminOperator(operatorUserId);
  const limit = Math.max(1, Math.min(Number(filters?.limit) || 50, 200));
  const statusFilter = filters?.status?.trim().toLowerCase();

  const validStatuses = new Set(['pending_review', 'approved', 'rejected', 'executed', 'failed']);
  const rows =
    statusFilter && validStatuses.has(statusFilter)
      ? await db
          .select()
          .from(accountDeletionRequests)
          .where(eq(accountDeletionRequests.status, statusFilter))
          .orderBy(desc(accountDeletionRequests.createdAt))
          .limit(limit)
      : await db
          .select()
          .from(accountDeletionRequests)
          .orderBy(desc(accountDeletionRequests.createdAt))
          .limit(limit);

  return rows.map(mapSuperAdminRecord);
}

/**
 * Super Admin operator approval or rejection of a deletion request.
 * Does NOT execute destructive deletion.
 */
export async function reviewAccountDeletionRequestWorkflow(
  operatorUserId: number,
  requestId: string,
  params: {
    decision: 'approve' | 'reject';
    notes?: string;
    ownershipTransferToUserId?: number | null;
    closeOrganization?: boolean;
  }
): Promise<SuperAdminAccountDeletionRecord> {
  const operator = await assertSuperAdminOperator(operatorUserId);
  const normalizedReqId = sanitizeText(requestId, 128);
  const [existing] = await db
    .select()
    .from(accountDeletionRequests)
    .where(eq(accountDeletionRequests.requestId, normalizedReqId))
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(
      404,
      'DELETION_REQUEST_NOT_FOUND',
      `Account deletion request '${normalizedReqId}' was not found.`
    );
  }

  if (existing.status === 'executed') {
    throw new AppSecurityError(
      409,
      'DELETION_ALREADY_EXECUTED',
      'This account deletion request has already been executed.'
    );
  }

  if (existing.targetUserId === operator.id) {
    throw new AppSecurityError(
      409,
      'SELF_APPROVAL_BLOCKED',
      'An operator cannot approve or execute deletion of their own Super Admin account.'
    );
  }

  const nextStatus: AccountDeletionStatus =
    params.decision === 'approve' ? 'approved' : 'rejected';
  const safeNotes = sanitizeText(
    params.notes || (nextStatus === 'approved' ? 'Approved by Super Admin after identity verification.' : 'Rejected by Super Admin.'),
    500
  );
  const reviewedAt = new Date();

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(accountDeletionRequests)
      .set({
        status: nextStatus,
        reviewedByUserId: operator.id,
        reviewedByEmail: operator.email,
        reviewedAt,
        reviewNotes: safeNotes,
        ...(params.ownershipTransferToUserId !== undefined
          ? { ownershipTransferToUserId: params.ownershipTransferToUserId }
          : {}),
        ...(params.closeOrganization !== undefined
          ? { closeOrganization: Boolean(params.closeOrganization) }
          : {}),
        updatedAt: reviewedAt,
      })
      .where(eq(accountDeletionRequests.id, existing.id))
      .returning();

    if (existing.targetOrganizationId) {
      await tx.insert(auditLogs).values({
        organizationId: existing.targetOrganizationId,
        actorUserId: operator.id,
        actorEmail: operator.email,
        action: 'ACCOUNT_DELETION_REVIEWED',
        actionCategory: 'security',
        entityType: 'user_account',
        entityId: existing.requestId,
        description: `Super Admin ${nextStatus} deletion request ${existing.requestId}.`,
        metadataJson: JSON.stringify({
          requestId: existing.requestId,
          decision: nextStatus,
          notes: safeNotes,
          reviewedAt: reviewedAt.toISOString(),
        }),
      });
    }

    return rows;
  });

  logSecurityEvent({
    event: 'ACCOUNT_DELETION_REVIEWED',
    actorUid: operator.uid,
    actorEmail: operator.email,
    organizationId: existing.targetOrganizationId ?? undefined,
    details: `Deletion request ${existing.requestId} marked '${nextStatus}' by Super Admin userId=${operator.id}.`,
  });

  return mapSuperAdminRecord(updated);
}

/**
 * Evaluates and (when dryRun=false + approved + confirmed) executes an operator-reviewed
 * account deletion with ownership transfer/closure protection, R2 file cleanup, Firebase Auth
 * user deletion with graceful error handling, and legally required audit log preservation.
 */
export async function executeAccountDeletionWorkflow(
  operatorUserId: number,
  requestId: string,
  params: {
    dryRun?: boolean;
    confirmPhrase?: string;
    transferOwnershipToUserId?: number | null;
    closeOrganization?: boolean;
  } = {}
): Promise<AccountDeletionDryRunResult | AccountDeletionExecutionResult> {
  const operator = await assertSuperAdminOperator(operatorUserId);
  const dryRun = params.dryRun !== false; // Safe default: dryRun=true unless explicitly false

  const normalizedReqId = sanitizeText(requestId, 128);
  const [reqRow] = await db
    .select()
    .from(accountDeletionRequests)
    .where(eq(accountDeletionRequests.requestId, normalizedReqId))
    .limit(1);

  if (!reqRow) {
    throw new AppSecurityError(
      404,
      'DELETION_REQUEST_NOT_FOUND',
      `Account deletion request '${normalizedReqId}' was not found.`
    );
  }

  if (reqRow.status === 'executed') {
    throw new AppSecurityError(
      409,
      'DELETION_ALREADY_EXECUTED',
      'This account deletion request has already been executed.'
    );
  }

  if (reqRow.targetUserId === operator.id) {
    throw new AppSecurityError(
      409,
      'SELF_DELETION_BLOCKED',
      'An operator cannot execute deletion of their own Super Admin account.'
    );
  }

  const [targetUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, reqRow.targetUserId))
    .limit(1);

  if (!targetUser) {
    throw new AppSecurityError(
      404,
      'TARGET_USER_NOT_FOUND',
      'Target user account no longer exists.'
    );
  }

  const effectiveTransferUserId =
    params.transferOwnershipToUserId !== undefined
      ? params.transferOwnershipToUserId
      : reqRow.ownershipTransferToUserId;
  const effectiveCloseOrg =
    params.closeOrganization !== undefined
      ? Boolean(params.closeOrganization)
      : Boolean(reqRow.closeOrganization);

  // Inspect all active memberships of the target user
  const userMemberships = await db
    .select({
      membershipId: organizationMemberships.id,
      organizationId: organizationMemberships.organizationId,
      role: organizationMemberships.role,
      organizationName: organizations.name,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMemberships.userId, targetUser.id),
        eq(organizationMemberships.status, 'active')
      )
    );

  // Verify org-deletion authorization if request specifies organization_and_account
  if (reqRow.scope === 'organization_and_account' && reqRow.targetOrganizationId) {
    const ownedTarget = userMemberships.find(
      (m) => m.organizationId === reqRow.targetOrganizationId && m.role === 'owner'
    );
    if (!ownedTarget) {
      throw new AppSecurityError(
        403,
        'ORGANIZATION_OWNERSHIP_VERIFICATION_FAILED',
        'Target user is no longer an active Owner of the referenced organization; refusing organization deletion.'
      );
    }
  }

  const blockers: string[] = [];
  const ownedOrganizations: AccountDeletionDryRunResult['impact']['ownedOrganizations'] = [];
  const ownershipTransfers: Array<{ organizationId: number; newOwnerUserId: number }> = [];
  const closedOrganizationIds: number[] = [];

  for (const membership of userMemberships) {
    if (membership.role !== 'owner') continue;

    const otherMembers = await db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, membership.organizationId),
          eq(organizationMemberships.status, 'active'),
          ne(organizationMemberships.userId, targetUser.id)
        )
      );

    const otherOwners = otherMembers.filter((m) => m.role === 'owner');
    const isTargetOrg =
      reqRow.targetOrganizationId !== null &&
      membership.organizationId === reqRow.targetOrganizationId;

    if (otherOwners.length > 0 && !(effectiveCloseOrg && isTargetOrg)) {
      ownedOrganizations.push({
        organizationId: membership.organizationId,
        organizationName: membership.organizationName,
        otherActiveOwnersCount: otherOwners.length,
        otherActiveMembersCount: otherMembers.length,
        actionPlanned: 'leave_to_existing_owner',
      });
      continue;
    }

    // Target user is sole owner (or explicitly requested org closure)
    if (effectiveTransferUserId && Number.isSafeInteger(effectiveTransferUserId)) {
      const candidate = otherMembers.find((m) => m.userId === effectiveTransferUserId);
      if (candidate) {
        ownedOrganizations.push({
          organizationId: membership.organizationId,
          organizationName: membership.organizationName,
          otherActiveOwnersCount: otherOwners.length,
          otherActiveMembersCount: otherMembers.length,
          actionPlanned: 'transfer_ownership',
        });
        ownershipTransfers.push({
          organizationId: membership.organizationId,
          newOwnerUserId: candidate.userId,
        });
        continue;
      }
      // If this secondary workspace has zero other active members (e.g. initial personal workspace),
      // close it cleanly rather than demanding transfer to a user who does not belong to it.
      if (otherMembers.length === 0 && !isTargetOrg) {
        ownedOrganizations.push({
          organizationId: membership.organizationId,
          organizationName: membership.organizationName,
          otherActiveOwnersCount: 0,
          otherActiveMembersCount: 0,
          actionPlanned: 'close_organization',
        });
        closedOrganizationIds.push(membership.organizationId);
        continue;
      }
      blockers.push(
        `Organization #${membership.organizationId} (${membership.organizationName}): transferOwnershipToUserId=${effectiveTransferUserId} is not an active member of this organization.`
      );
      ownedOrganizations.push({
        organizationId: membership.organizationId,
        organizationName: membership.organizationName,
        otherActiveOwnersCount: otherOwners.length,
        otherActiveMembersCount: otherMembers.length,
        actionPlanned: 'blocked_sole_owner',
      });
      continue;
    }

    if (effectiveCloseOrg && (isTargetOrg || otherMembers.length === 0)) {
      ownedOrganizations.push({
        organizationId: membership.organizationId,
        organizationName: membership.organizationName,
        otherActiveOwnersCount: otherOwners.length,
        otherActiveMembersCount: otherMembers.length,
        actionPlanned: 'close_organization',
      });
      closedOrganizationIds.push(membership.organizationId);
      continue;
    }

    blockers.push(
      `Organization #${membership.organizationId} (${membership.organizationName}) has no other active Owner. Supply transferOwnershipToUserId (an active member) or explicitly set closeOrganization=true.`
    );
    ownedOrganizations.push({
      organizationId: membership.organizationId,
      organizationName: membership.organizationName,
      otherActiveOwnersCount: otherOwners.length,
      otherActiveMembersCount: otherMembers.length,
      actionPlanned: 'blocked_sole_owner',
    });
  }

  // Collect scoped R2 storage files to delete
  const filesToDeleteMap = new Map<number, { id: number; organizationId: number }>();
  const userUploadedFiles = await db
    .select({ id: storageFiles.id, organizationId: storageFiles.organizationId })
    .from(storageFiles)
    .where(and(eq(storageFiles.uploadedByUserId, targetUser.id), isNull(storageFiles.deletedAt)));
  for (const f of userUploadedFiles) {
    filesToDeleteMap.set(f.id, f);
  }
  for (const closedOrgId of closedOrganizationIds) {
    const orgFiles = await db
      .select({ id: storageFiles.id, organizationId: storageFiles.organizationId })
      .from(storageFiles)
      .where(and(eq(storageFiles.organizationId, closedOrgId), isNull(storageFiles.deletedAt)));
    for (const f of orgFiles) {
      filesToDeleteMap.set(f.id, f);
    }
  }

  const userAuditLogs = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(eq(auditLogs.actorUserId, targetUser.id));

  const requiresApproval = reqRow.status !== 'approved' && reqRow.status !== 'failed';
  if (requiresApproval) {
    blockers.push(
      `Request status is '${reqRow.status}'. Super Admin approval is required before destructive execution.`
    );
  }

  if (dryRun) {
    return {
      dryRun: true,
      requestId: reqRow.requestId,
      status: reqRow.status as AccountDeletionStatus,
      canExecute: blockers.length === 0,
      requiresApproval,
      confirmationPhrase: reqRow.confirmationPhrase,
      blockers,
      impact: {
        targetUserId: targetUser.id,
        targetUid: targetUser.uid,
        activeMembershipCount: userMemberships.length,
        ownedOrganizations,
        storageFilesToDeleteCount: filesToDeleteMap.size,
        auditLogsToPreserveAndAnonymizeCount: userAuditLogs.length,
        firebaseAuthDeletionPlanned: true,
      },
    };
  }

  // ---- DESTRUCTIVE EXECUTION GUARDS ----
  if (reqRow.status !== 'approved' && reqRow.status !== 'failed') {
    throw new AppSecurityError(
      409,
      'APPROVAL_REQUIRED',
      `Cannot execute deletion request in status '${reqRow.status}'. Super Admin approval is required first.`
    );
  }

  if (reqRow.status === 'failed' && !reqRow.reviewedAt) {
    throw new AppSecurityError(
      409,
      'APPROVAL_REQUIRED',
      'Cannot retry failed deletion request without recorded Super Admin review approval.'
    );
  }

  if (typeof params.confirmPhrase !== 'string' || params.confirmPhrase.trim() !== reqRow.confirmationPhrase) {
    throw new AppSecurityError(
      400,
      'CONFIRMATION_PHRASE_MISMATCH',
      `Explicit confirmation phrase '${reqRow.confirmationPhrase}' is required to execute destructive account deletion.`
    );
  }

  if (blockers.length > 0) {
    throw new AppSecurityError(
      409,
      'OWNERSHIP_TRANSFER_REQUIRED',
      blockers.join(' ')
    );
  }

  // Step 1: Delete Firebase Authentication user via Admin SDK (graceful failure handling)
  let firebaseDeletionStatus: 'deleted' | 'already_missing' = 'deleted';
  const firebaseDeleter =
    process.env.NODE_ENV === 'test' && testExternalAdapters?.deleteFirebaseUser
      ? testExternalAdapters.deleteFirebaseUser
      : (uid: string) => adminAuth.deleteUser(uid);

  try {
    await firebaseDeleter(targetUser.uid);
    firebaseDeletionStatus = 'deleted';
  } catch (err: any) {
    const code = typeof err?.code === 'string' ? err.code : '';
    const msg = err instanceof Error ? err.message : String(err);
    if (code === 'auth/user-not-found') {
      firebaseDeletionStatus = 'already_missing';
    } else {
      const safeError = redactSensitiveText(
        `Firebase Auth user deletion failed (${code || 'UNKNOWN'}): ${msg}`
      ).slice(0, 400);

      await db
        .update(accountDeletionRequests)
        .set({
          status: 'failed',
          firebaseDeletionStatus: 'failed',
          firebaseDeletionError: safeError,
          updatedAt: new Date(),
        })
        .where(eq(accountDeletionRequests.id, reqRow.id));

      if (reqRow.targetOrganizationId) {
        await db.insert(auditLogs).values({
          organizationId: reqRow.targetOrganizationId,
          actorUserId: operator.id,
          actorEmail: operator.email,
          action: 'ACCOUNT_DELETION_FAILED',
          actionCategory: 'security',
          entityType: 'user_account',
          entityId: reqRow.requestId,
          description: `Account deletion execution halted because Firebase Auth deletion failed for ${reqRow.requestId}.`,
          status: 'failure',
          metadataJson: JSON.stringify({
            requestId: reqRow.requestId,
            firebaseDeletionStatus: 'failed',
            error: safeError,
          }),
        });
      }

      logSecurityEvent({
        event: 'ACCOUNT_DELETION_FAILED',
        actorUid: operator.uid,
        actorEmail: operator.email,
        organizationId: reqRow.targetOrganizationId ?? undefined,
        details: `Account deletion ${reqRow.requestId} halted due to Firebase Auth deletion error: ${safeError}`,
      });

      throw new AppSecurityError(
        502,
        'FIREBASE_DELETION_FAILED',
        `Firebase Authentication account deletion failed. Database records and audit logs were left intact so the operator can resolve Firebase Admin permissions and retry. Detail: ${safeError}`
      );
    }
  }

  // Step 2: Delete scoped stored files from Cloudflare R2 (when configured)
  const storageCleanup = {
    attempted: filesToDeleteMap.size,
    deleted: 0,
    failed: 0,
    errors: [] as string[],
  };
  const hasR2Configured = Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY
  );
  const fileDeleter =
    process.env.NODE_ENV === 'test' && testExternalAdapters?.deleteStoredFile
      ? testExternalAdapters.deleteStoredFile
      : hasR2Configured || process.env.NODE_ENV === 'test'
        ? deleteOrganizationFile
        : null;

  for (const fileItem of filesToDeleteMap.values()) {
    if (!fileDeleter) {
      // Soft-delete metadata row even if R2 credentials are not configured in this environment
      await db
        .update(storageFiles)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(storageFiles.id, fileItem.id));
      storageCleanup.deleted += 1;
      continue;
    }
    try {
      await fileDeleter(fileItem.organizationId, fileItem.id);
      storageCleanup.deleted += 1;
    } catch (fileErr) {
      storageCleanup.failed += 1;
      storageCleanup.errors.push(
        redactSensitiveText(
          `file#${fileItem.id}: ${fileErr instanceof Error ? fileErr.message : String(fileErr)}`
        ).slice(0, 160)
      );
    }
  }

  // Step 3: Transactional PostgreSQL ownership transfers, org closures, user anonymization & audit log preservation
  const executedAt = new Date();
  const anonymizedEmail = `deleted-user-${targetUser.id}@redacted.nexora.invalid`;
  const anonymizedUid = `deleted-uid-${targetUser.id}-${executedAt.getTime().toString(36)}`;

  const executionResult: AccountDeletionExecutionResult = {
    dryRun: false,
    requestId: reqRow.requestId,
    status: 'executed',
    executedAt: executedAt.toISOString(),
    firebaseDeletionStatus,
    ownershipTransfers,
    closedOrganizationIds,
    deactivatedMembershipCount: userMemberships.length,
    storageCleanup,
    auditLogsPreservedAndAnonymized: userAuditLogs.length,
    userAnonymizedEmail: anonymizedEmail,
  };

  await db.transaction(async (tx) => {
    // 3a. Execute ownership transfers first
    for (const transfer of ownershipTransfers) {
      await tx
        .update(organizationMemberships)
        .set({ role: 'owner' })
        .where(
          and(
            eq(organizationMemberships.organizationId, transfer.organizationId),
            eq(organizationMemberships.userId, transfer.newOwnerUserId),
            eq(organizationMemberships.status, 'active')
          )
        );
    }

    // 3b. Controlled organization closure (preserve statutory records, suspend workspace & deactivate memberships)
    for (const orgId of closedOrganizationIds) {
      await tx
        .update(organizations)
        .set({
          isSuspended: true,
          suspendedAt: executedAt,
          suspendedReason: `Organization closed per approved deletion request ${reqRow.requestId}.`,
        })
        .where(eq(organizations.id, orgId));

      await tx
        .update(organizationMemberships)
        .set({ status: 'inactive' })
        .where(eq(organizationMemberships.organizationId, orgId));
    }

    // 3c. Deactivate all remaining memberships of the deleted user
    await tx
      .update(organizationMemberships)
      .set({ status: 'inactive' })
      .where(eq(organizationMemberships.userId, targetUser.id));

    // 3d. Anonymize PII on users row while preserving FK integrity for statutory ledgers & audit logs
    await tx
      .update(users)
      .set({
        uid: anonymizedUid,
        email: anonymizedEmail,
        fullName: 'Deleted User',
        avatarUrl: null,
        isSuperAdmin: false,
        isSuspended: true,
        suspendedAt: executedAt,
        suspendedReason: `Account deleted under approved request ${reqRow.requestId}.`,
      })
      .where(eq(users.id, targetUser.id));

    // 3e. Preserve legally required audit logs while redacting personal email & display name
    await tx
      .update(auditLogs)
      .set({
        actorEmail: anonymizedEmail,
        actorName: 'Deleted User',
      })
      .where(eq(auditLogs.actorUserId, targetUser.id));

    // 3f. Write immutable completion audit records for each affected organization
    const affectedOrgIds = Array.from(
      new Set<number>([
        ...(reqRow.targetOrganizationId ? [reqRow.targetOrganizationId] : []),
        ...userMemberships.map((m) => m.organizationId),
      ])
    );
    for (const orgId of affectedOrgIds) {
      await tx.insert(auditLogs).values({
        organizationId: orgId,
        actorUserId: operator.id,
        actorEmail: operator.email,
        action: 'ACCOUNT_DELETION_EXECUTED',
        actionCategory: 'security',
        entityType: 'user_account',
        entityId: reqRow.requestId,
        description: `Super Admin executed approved account deletion request ${reqRow.requestId}. Personal data anonymized and statutory audit logs preserved.`,
        metadataJson: JSON.stringify({
          requestId: reqRow.requestId,
          targetUserId: targetUser.id,
          firebaseDeletionStatus,
          ownershipTransfers,
          closedOrganizationIds,
          storageCleanup,
          auditLogsPreservedAndAnonymized: userAuditLogs.length,
          executedAt: executedAt.toISOString(),
        }),
      });
    }

    // 3g. Mark deletion request executed & redact stored target email
    await tx
      .update(accountDeletionRequests)
      .set({
        status: 'executed',
        targetEmail: anonymizedEmail,
        ownershipTransferToUserId: effectiveTransferUserId ?? null,
        closeOrganization: effectiveCloseOrg,
        executedByUserId: operator.id,
        executedByEmail: operator.email,
        executedAt,
        firebaseDeletionStatus,
        firebaseDeletionError: null,
        storageDeletionSummaryJson: JSON.stringify(storageCleanup),
        executionResultJson: JSON.stringify(executionResult),
        updatedAt: executedAt,
      })
      .where(eq(accountDeletionRequests.id, reqRow.id));
  });

  logSecurityEvent({
    event: 'ACCOUNT_DELETION_EXECUTED',
    actorUid: operator.uid,
    actorEmail: operator.email,
    organizationId: reqRow.targetOrganizationId ?? undefined,
    details: `Executed approved account deletion ${reqRow.requestId} (targetUserId=${targetUser.id}, firebase=${firebaseDeletionStatus}, storageDeleted=${storageCleanup.deleted}/${storageCleanup.attempted}, auditLogsPreserved=${userAuditLogs.length}).`,
  });

  return executionResult;
}
