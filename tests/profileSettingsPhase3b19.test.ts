import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceContext, type WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { ProfileSettingsModuleView } from '../src/components/modules/ProfileSettingsModuleView.tsx';
import {
  buildOrganizationSettingsDraft,
  buildOrganizationSettingsPatchPayload,
  buildTimezoneOptions,
  computeInitials,
  detectDirtyOrganizationSettings,
  filterSettingsAuditLogs,
  filterSettingsSections,
  formatAuthProviderLabel,
  formatBytesCompact,
  isSafeExternalHttpsUrl,
  isSafeLogoUrl,
  MAX_LOGO_UPLOAD_BYTES,
  parseUserProfileSummary,
  PROFILE_SETTINGS_CAPABILITIES,
  resolvePreferencesCatalog,
  resolveProfileSettingsPermissions,
  scopeOrganizationForSettings,
  SETTINGS_SECTIONS,
  validateLogoUploadFile,
  validateOrganizationSettingsDraft,
  type SettingsPermissionRecord,
  type SettingsSectionId,
} from '../src/lib/profileSettingsModule.ts';
import type { Organization, RoleType, WorkspaceBundle, WorkspaceMembership } from '../src/types/nexora.ts';

function buildOrg(overrides: Partial<Organization> = {}): Organization {
  return {
    id: 42,
    name: 'Nexora Sovereign Labs',
    slug: 'nexora-sovereign-labs',
    industry: 'Enterprise SaaS & Retail',
    currency: 'USD',
    timezone: 'America/New_York',
    tier: 'Growth OS',
    businessAddress: 'One Financial Center, Tower B, Floor 18',
    taxId: '27AABCN1029F1Z8',
    logoUrl: '/api/organizations/42/storage/download/108',
    defaultTaxRate: '18.00',
    allowNegativeStock: false,
    costingMethod: 'WEIGHTED_AVERAGE',
    createdAt: '2026-01-15T09:00:00.000Z',
    ...overrides,
  };
}

function buildPermissionsMatrix(
  role: RoleType,
  overrides: Partial<{ canView: boolean; canEdit: boolean }> = {}
): SettingsPermissionRecord[] {
  const defaultCanView = true;
  const defaultCanEdit = role === 'owner' || role === 'admin' || role === 'manager';
  return [
    {
      role,
      moduleKey: 'profile-settings',
      canView: overrides.canView ?? defaultCanView,
      canCreate: role === 'owner' || role === 'admin',
      canEdit: overrides.canEdit ?? defaultCanEdit,
      canDelete: role === 'owner' || role === 'admin',
    },
    {
      role,
      moduleKey: 'subscription-billing',
      canView: role === 'owner' || role === 'admin',
      canCreate: false,
      canEdit: role === 'owner' || role === 'admin',
      canDelete: false,
    },
    {
      role,
      moduleKey: 'team',
      canView: role !== 'employee',
      canCreate: role === 'owner' || role === 'admin',
      canEdit: role === 'owner' || role === 'admin',
      canDelete: role === 'owner',
    },
    {
      role,
      moduleKey: 'notifications',
      canView: true,
      canCreate: false,
      canEdit: true,
      canDelete: false,
    },
  ];
}

function buildMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  const org = overrides.activeOrg !== undefined ? overrides.activeOrg : buildOrg();
  const effectiveRole: RoleType = overrides.effectiveRole ?? 'owner';
  const memberships: WorkspaceMembership[] = org
    ? [
        {
          membershipId: 7,
          role: effectiveRole,
          status: 'active',
          joinedAt: '2026-01-15T09:05:00.000Z',
          organization: org,
        },
        {
          membershipId: 8,
          role: 'admin',
          status: 'active',
          joinedAt: '2026-02-01T11:30:00.000Z',
          organization: buildOrg({
            id: 99,
            name: 'APAC Subsidiary Co',
            slug: 'apac-subsidiary-co',
            currency: 'INR',
            timezone: 'Asia/Kolkata',
          }),
        },
      ]
    : [];

  const bundle: WorkspaceBundle | null =
    overrides.bundle !== undefined
      ? overrides.bundle
      : ({
          organization: org,
          effectiveRole,
          customers: [],
          leads: [],
          products: [],
          inventoryTransactions: [],
          orders: [],
          orderItems: [],
          quotations: [],
          quotationItems: [],
          invoices: [],
          invoiceItems: [],
          payments: [],
          expenses: [],
          employees: [],
          departments: [],
          employeeDocuments: [],
          shifts: [],
          attendance: [],
          attendanceBreaks: [],
          leaveTypes: [],
          leaveApplications: [],
          holidays: [],
          projects: [],
          projectMembers: [],
          tasks: [],
          taskComments: [],
          taskAttachments: [],
          taskDependencies: [],
          campaigns: [],
          automationWorkflows: [],
          notifications: [],
          subscriptions: [],
          auditLogs: org
            ? [
                {
                  id: 501,
                  organizationId: org.id,
                  actorUserId: 10,
                  actorEmail: 'founder@nexora.io',
                  action: 'ORGANIZATION_SETTINGS_UPDATED',
                  entityType: 'organization',
                  entityId: String(org.id),
                  metadataJson: JSON.stringify({ currency: 'USD', defaultTaxRate: '18.00' }),
                  createdAt: '2026-03-10T10:15:00.000Z',
                },
                {
                  id: 502,
                  organizationId: 999, // Foreign tenant — must NEVER leak!
                  actorUserId: 88,
                  actorEmail: 'foreign@other-tenant.io',
                  action: 'ORGANIZATION_SETTINGS_UPDATED',
                  entityType: 'organization',
                  entityId: '999',
                  metadataJson: JSON.stringify({ name: 'Foreign Secret Corp' }),
                  createdAt: '2026-03-11T10:15:00.000Z',
                },
              ]
            : [],
          permissions: buildPermissionsMatrix(effectiveRole),
          members: [],
          invitations: [],
          notificationPreferences: [
            { id: 1, organizationId: org?.id ?? 42, category: 'system', inAppEnabled: true },
          ],
        } as WorkspaceBundle);

  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'profile-settings',
    setActiveModule: () => {},
    theme: 'dark',
    resolvedTheme: 'dark',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: {
      uid: 'fb-uid-100',
      email: 'founder@nexora.io',
      displayName: 'Aarav Mehta',
      photoURL: 'https://lh3.googleusercontent.com/a/example-photo',
      emailVerified: true,
      providerData: [{ providerId: 'google.com', email: 'founder@nexora.io' }],
      metadata: {
        creationTime: '2026-01-10T08:00:00.000Z',
        lastSignInTime: '2026-03-15T14:20:00.000Z',
      },
    } as any,
    userProfile: {
      id: 10,
      uid: 'fb-uid-100',
      email: 'founder@nexora.io',
      fullName: 'Aarav Mehta',
      isSuperAdmin: false,
    },
    workspaces: memberships,
    activeOrg: org,
    switchOrganization: () => {},
    actualRole: effectiveRole,
    effectiveRole,
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle,
    loading: false,
    error: null,
    syncState: 'ready',
    syncErrorDetails: null,
    sampleMode: false,
    setSampleMode: () => {},
    refreshWorkspace: async () => {},
    signInWithGoogle: async () => {},
    signInWithEmail: async () => {},
    registerWithEmail: async () => {},
    sendPasswordReset: async () => {},
    enterWorkspaceSandbox: async () => {},
    logoutWorkspace: async () => {},
    createOrganization: async () => {},
    createRecord: async () => {},
    updateOrgSettings: async () => {},
    apiRequest: async () => ({}) as any,
    joinWorkspaceWithToken: async () => {},
    formatCurrency: (val) => `$${Number(val || 0).toFixed(2)}`,
    ...overrides,
  };
}

function renderSettingsSsr(
  contextOverrides: Partial<WorkspaceContextValue> = {},
  initialSection: SettingsSectionId = 'my-profile'
): string {
  const ctx = buildMockWorkspaceContext(contextOverrides);
  return renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctx },
      React.createElement(ProfileSettingsModuleView, { initialSection })
    )
  );
}

// ============================================================================
// 1. VERIFIED BACKEND CAPABILITY MATRIX HONESTY
// ============================================================================
test('PROFILE_SETTINGS_CAPABILITIES accurately reflects verified server endpoints and limitations', () => {
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.profile.readPostgreSqlUser, true);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.profile.editPostgreSqlProfile, false);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.profile.uploadPersonalAvatar, false);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.profile.editPhoneNumber, false);

  assert.equal(PROFILE_SETTINGS_CAPABILITIES.security.manageMfa, false);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.security.manageActiveSessions, false);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.security.signOutCurrentSession, true);

  assert.equal(
    PROFILE_SETTINGS_CAPABILITIES.workspace.endpointSettingsPatch,
    '/api/organizations/:orgId/settings'
  );
  assert.equal(
    PROFILE_SETTINGS_CAPABILITIES.workspace.endpointLogoUpload,
    '/api/organizations/:orgId/storage/upload?module=profile-settings'
  );
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.preferences.themeLocalDevice, true);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.preferences.languagePersistence, false);
  assert.equal(PROFILE_SETTINGS_CAPABILITIES.preferences.dateFormatPersistence, false);
});

// ============================================================================
// 2. PROFILE PARSING & COMPLETION CALCULATION
// ============================================================================
test('parseUserProfileSummary computes real completion score and auth providers without fabricating fields', () => {
  const org = buildOrg();
  const summary = parseUserProfileSummary({
    userProfile: {
      id: 10,
      uid: 'fb-10',
      email: 'founder@nexora.io',
      fullName: 'Aarav Mehta',
      isSuperAdmin: true,
    },
    firebaseUser: {
      uid: 'fb-10',
      email: 'founder@nexora.io',
      displayName: 'Aarav Mehta',
      photoURL: 'https://lh3.googleusercontent.com/a/photo',
      emailVerified: true,
      providerData: [{ providerId: 'google.com' }],
      metadata: {
        creationTime: '2026-01-10T08:00:00.000Z',
        lastSignInTime: '2026-03-15T14:20:00.000Z',
      },
    },
    activeOrg: org,
    workspaces: [
      {
        membershipId: 1,
        role: 'owner',
        status: 'active',
        joinedAt: '2026-01-15T09:05:00.000Z',
        organization: org,
      },
    ],
    effectiveRole: 'owner',
  });

  assert.equal(summary.fullName, 'Aarav Mehta');
  assert.equal(summary.initials, 'AM');
  assert.equal(summary.phone, null);
  assert.equal(summary.emailVerified, true);
  assert.equal(summary.hasGoogleProvider, true);
  assert.equal(summary.hasPasswordProvider, false);
  assert.equal(summary.isSuperAdmin, true);
  assert.equal(summary.completionPercent, 100);
  assert.equal(summary.completionItems.length, 5);
});

test('parseUserProfileSummary blocks unsafe photoURL schemes and lowers completion when unverified/no avatar', () => {
  const summary = parseUserProfileSummary({
    userProfile: {
      id: 12,
      uid: 'fb-12',
      email: 'ops@nexora.io',
      fullName: 'Priya',
      isSuperAdmin: false,
    },
    firebaseUser: {
      uid: 'fb-12',
      email: 'ops@nexora.io',
      photoURL: 'javascript:alert(1)',
      emailVerified: false,
      providerData: [{ providerId: 'password' }],
    },
    activeOrg: null,
    workspaces: [],
    effectiveRole: 'employee',
  });

  assert.equal(summary.avatarUrl, null);
  assert.equal(summary.hasPasswordProvider, true);
  assert.equal(summary.hasGoogleProvider, false);
  assert.equal(summary.completionPercent, 40); // fullName + email only (2/5)
  assert.equal(computeInitials('', 'ops@nexora.io'), 'OP');
  assert.equal(formatAuthProviderLabel('google.com'), 'Google Workspace / OAuth');
  assert.equal(formatAuthProviderLabel('password'), 'Email & Password');
});

// ============================================================================
// 3. SAFE IMAGE URL & UPLOAD VALIDATION
// ============================================================================
test('isSafeLogoUrl allows empty, same-tenant R2 download path, and https:// URLs while blocking XSS and cross-tenant URLs', () => {
  assert.equal(isSafeLogoUrl('', 42), true);
  assert.equal(isSafeLogoUrl('/api/organizations/42/storage/download/108', 42), true);
  assert.equal(isSafeLogoUrl('https://cdn.nexora-os.io/brand/logo.png', 42), true);

  // Security rejections
  assert.equal(isSafeLogoUrl('javascript:alert(1)', 42), false);
  assert.equal(isSafeLogoUrl('data:image/svg+xml,<svg onload=alert(1)>', 42), false);
  assert.equal(isSafeLogoUrl('vbscript:msgbox(1)', 42), false);
  assert.equal(isSafeLogoUrl('http://insecure.example.com/logo.png', 42), false);
  assert.equal(isSafeLogoUrl('/api/organizations/99/storage/download/108', 42), false); // Cross-tenant
  assert.equal(isSafeLogoUrl('/etc/passwd', 42), false);
  assert.equal(isSafeExternalHttpsUrl('https://example.com/a.png'), true);
  assert.equal(isSafeExternalHttpsUrl('javascript:void(0)'), false);
});

test('validateLogoUploadFile enforces image MIME allowlist, size limits, and blocks SVG/HTML spoofing', () => {
  const validPng = validateLogoUploadFile({
    name: 'company logo (final).png',
    type: 'image/png',
    size: 512_000,
  });
  assert.equal(validPng.valid, true);
  assert.equal(validPng.sanitizedFilename, 'company_logo__final_.png');

  const svgBlocked = validateLogoUploadFile({
    name: 'evil.svg',
    type: 'image/svg+xml',
    size: 1024,
  });
  assert.equal(svgBlocked.valid, false);
  assert.match(svgBlocked.error || '', /SVG/i);

  const htmlBlocked = validateLogoUploadFile({
    name: 'index.html',
    type: 'text/html',
    size: 512,
  });
  assert.equal(htmlBlocked.valid, false);

  const pdfBlocked = validateLogoUploadFile({
    name: 'doc.pdf',
    type: 'application/pdf',
    size: 2048,
  });
  assert.equal(pdfBlocked.valid, false);

  const emptyBlocked = validateLogoUploadFile({
    name: 'zero.png',
    type: 'image/png',
    size: 0,
  });
  assert.equal(emptyBlocked.valid, false);

  const oversized = validateLogoUploadFile({
    name: 'huge.webp',
    type: 'image/webp',
    size: MAX_LOGO_UPLOAD_BYTES + 1,
  });
  assert.equal(oversized.valid, false);
  assert.match(oversized.error || '', /10 MB/i);
});

// ============================================================================
// 4. WORKSPACE SETTINGS VALIDATION, DIRTY DETECTION & PATCH PAYLOAD
// ============================================================================
test('validateOrganizationSettingsDraft validates all supported organization fields accurately', () => {
  const org = buildOrg();
  const validDraft = buildOrganizationSettingsDraft(org);
  const validRes = validateOrganizationSettingsDraft(validDraft, org.id);
  assert.equal(validRes.valid, true);
  assert.deepEqual(validRes.errors, {});

  const invalidRes = validateOrganizationSettingsDraft(
    {
      name: 'A',
      industry: '',
      currency: 'BTC',
      timezone: '',
      businessAddress: 'x'.repeat(401),
      taxId: 't'.repeat(81),
      logoUrl: 'javascript:alert(1)',
      defaultTaxRate: '150',
      allowNegativeStock: false,
      costingMethod: 'LIFO',
    },
    org.id
  );

  assert.equal(invalidRes.valid, false);
  assert.ok(invalidRes.errors.name);
  assert.ok(invalidRes.errors.industry);
  assert.ok(invalidRes.errors.currency);
  assert.ok(invalidRes.errors.timezone);
  assert.ok(invalidRes.errors.businessAddress);
  assert.ok(invalidRes.errors.taxId);
  assert.ok(invalidRes.errors.logoUrl);
  assert.ok(invalidRes.errors.defaultTaxRate);
  assert.ok(invalidRes.errors.costingMethod);
});

test('detectDirtyOrganizationSettings and buildOrganizationSettingsPatchPayload emit minimal safe diffs without protected fields', () => {
  const org = buildOrg();
  const baseDraft = buildOrganizationSettingsDraft(org);

  const clean = detectDirtyOrganizationSettings(org, baseDraft);
  assert.equal(clean.isDirty, false);
  assert.deepEqual(clean.changedFields, []);
  assert.equal(clean.hasSensitiveChanges, false);
  assert.deepEqual(buildOrganizationSettingsPatchPayload(org, baseDraft), {});

  const modifiedDraft = {
    ...baseDraft,
    name: 'Nexora Sovereign Global',
    currency: 'INR',
    defaultTaxRate: '12.5',
    allowNegativeStock: true,
  };

  const dirty = detectDirtyOrganizationSettings(org, modifiedDraft);
  assert.equal(dirty.isDirty, true);
  assert.equal(dirty.hasSensitiveChanges, true);
  assert.deepEqual(dirty.sensitiveFields.sort(), ['allowNegativeStock', 'currency']);

  const payload = buildOrganizationSettingsPatchPayload(org, modifiedDraft);
  assert.deepEqual(payload, {
    name: 'Nexora Sovereign Global',
    currency: 'INR',
    defaultTaxRate: '12.50',
    allowNegativeStock: true,
  });

  // Never include protected server fields
  assert.equal('id' in payload, false);
  assert.equal('slug' in payload, false);
  assert.equal('tier' in payload, false);
  assert.equal('organizationId' in payload, false);
  assert.equal('isSuperAdmin' in payload, false);
});

// ============================================================================
// 5. RBAC FAIL-CLOSED & TENANT ISOLATION
// ============================================================================
test('resolveProfileSettingsPermissions enforces owner/admin write restriction and fail-closed defaults', () => {
  const ownerPerms = resolveProfileSettingsPermissions('owner', buildPermissionsMatrix('owner'), false);
  assert.equal(ownerPerms.canViewModule, true);
  assert.equal(ownerPerms.canEditWorkspaceSettings, true);
  assert.equal(ownerPerms.canUploadWorkspaceLogo, true);
  assert.equal(ownerPerms.workspaceEditRestrictionReason, null);

  const adminPerms = resolveProfileSettingsPermissions('admin', buildPermissionsMatrix('admin'), false);
  assert.equal(adminPerms.canViewModule, true);
  assert.equal(adminPerms.canEditWorkspaceSettings, true);

  // Manager has canEdit=true in default roles_permissions, but server.ts:907 restricts org settings to owner/admin only!
  const managerPerms = resolveProfileSettingsPermissions(
    'manager',
    buildPermissionsMatrix('manager', { canEdit: true }),
    false
  );
  assert.equal(managerPerms.canViewModule, true);
  assert.equal(managerPerms.canEditWorkspaceSettings, false);
  assert.equal(managerPerms.canUploadWorkspaceLogo, false);
  assert.match(managerPerms.workspaceEditRestrictionReason || '', /Owner or Admin/i);

  const employeePerms = resolveProfileSettingsPermissions(
    'employee',
    buildPermissionsMatrix('employee'),
    false
  );
  assert.equal(employeePerms.canViewModule, true);
  assert.equal(employeePerms.canEditWorkspaceSettings, false);
  assert.equal(employeePerms.canViewBilling, false);
  assert.equal(employeePerms.canViewTeam, false);

  // Revoked view permission fails closed
  const revokedPerms = resolveProfileSettingsPermissions(
    'owner',
    buildPermissionsMatrix('owner', { canView: false }),
    false
  );
  assert.equal(revokedPerms.canViewModule, false);
  assert.equal(revokedPerms.canEditWorkspaceSettings, false);

  // Empty/missing permission matrix fails closed
  const emptyMatrixPerms = resolveProfileSettingsPermissions('owner', [], false);
  assert.equal(emptyMatrixPerms.canViewModule, false);
  assert.equal(emptyMatrixPerms.canEditWorkspaceSettings, false);
});

test('scopeOrganizationForSettings and filterSettingsAuditLogs strictly enforce tenant isolation', () => {
  const org = buildOrg({ id: 42 });
  assert.equal(scopeOrganizationForSettings(org, 42)?.id, 42);
  assert.equal(scopeOrganizationForSettings(org, 99), null);
  assert.equal(scopeOrganizationForSettings(null, 42), null);

  const logs = filterSettingsAuditLogs(
    [
      {
        id: 1,
        organizationId: 42,
        actorEmail: 'owner@tenant42.io',
        action: 'ORGANIZATION_SETTINGS_UPDATED',
        metadataJson: JSON.stringify({ currency: 'INR', token: 'secret-should-hide' }),
        createdAt: '2026-03-10T10:00:00.000Z',
      },
      {
        id: 2,
        organizationId: 99,
        actorEmail: 'owner@tenant99.io',
        action: 'ORGANIZATION_SETTINGS_UPDATED',
        metadataJson: JSON.stringify({ name: 'Other Org' }),
        createdAt: '2026-03-11T10:00:00.000Z',
      },
    ],
    42
  );

  assert.equal(logs.length, 1);
  assert.equal(logs[0].organizationId, 42);
  assert.equal(logs[0].metadataSummary, 'Updated: currency'); // token filtered out
});

// ============================================================================
// 6. PREFERENCES CATALOG & SEARCH FILTERING
// ============================================================================
test('resolvePreferencesCatalog cleanly separates local device, workspace server, read-only, and unavailable preferences', () => {
  const catalog = resolvePreferencesCatalog({
    theme: 'system',
    resolvedTheme: 'dark',
    sidebarCollapsed: true,
    activeOrg: buildOrg(),
    notificationPreferencesCount: 3,
  });

  const byId = new Map(catalog.map((item) => [item.id, item]));
  assert.equal(byId.get('theme')?.scope, 'local_device');
  assert.equal(byId.get('sidebar-layout')?.scope, 'local_device');
  assert.equal(byId.get('workspace-regional')?.scope, 'workspace_server');
  assert.equal(byId.get('notification-preferences')?.scope, 'readonly_cross_module');
  assert.equal(byId.get('language')?.scope, 'unavailable');
  assert.equal(byId.get('date-time-format')?.scope, 'unavailable');
  assert.equal(byId.get('dashboard-layout')?.scope, 'unavailable');

  assert.equal(filterSettingsSections('').length, SETTINGS_SECTIONS.length);
  assert.equal(filterSettingsSections('fifo').some((s) => s.id === 'inventory-operations'), true);
  assert.equal(filterSettingsSections('nonexistent-xyz').length, 0);
  assert.ok(buildTimezoneOptions('Pacific/Auckland').includes('Pacific/Auckland'));
  assert.equal(formatBytesCompact(1536), '1.5 KB');
});

// ============================================================================
// 7. SSR RENDERING ACROSS ROLES, SECTIONS, AND UI STATES
// ============================================================================
test('SSR renders Owner personal profile, completion, and workspace memberships accurately', () => {
  const html = renderSettingsSsr({ effectiveRole: 'owner' }, 'my-profile');
  assert.match(html, /Profile &amp; Settings/);
  assert.match(html, /Aarav Mehta/);
  assert.match(html, /founder@nexora\.io/);
  assert.match(html, /100%/);
  assert.match(html, /Read-Only Personal Profile/);
  assert.match(html, /APAC Subsidiary Co/);
  assert.match(html, /Admin Access/);
});

test('SSR renders Account & Security honestly for Google OAuth vs Email/Password vs Unverified users', () => {
  const googleHtml = renderSettingsSsr({ effectiveRole: 'owner' }, 'account-security');
  assert.match(googleHtml, /Google Workspace \/ OAuth/);
  assert.match(googleHtml, /Managed by Google/);
  assert.doesNotMatch(googleHtml, /Send Reset Email/);
  assert.match(googleHtml, /Multi-Factor Authentication/);
  assert.match(googleHtml, /Session Verification &amp; Security Controls/);
  assert.match(googleHtml, /ORGANIZATION_SETTINGS_UPDATED/);
  assert.doesNotMatch(googleHtml, /Foreign Secret Corp/);

  const passwordHtml = renderSettingsSsr(
    {
      effectiveRole: 'owner',
      firebaseUser: {
        uid: 'fb-pw-1',
        email: 'pw@nexora.io',
        emailVerified: false,
        providerData: [{ providerId: 'password', email: 'pw@nexora.io' }],
      } as any,
    },
    'account-security'
  );
  assert.match(passwordHtml, /Send Reset Email/);
  assert.match(passwordHtml, /Send Verification Email/);
});

test('SSR renders Preferences section with device theme selector and honest unavailable disclosures', () => {
  const html = renderSettingsSsr({ effectiveRole: 'employee' }, 'preferences');
  assert.match(html, /Saved on this device/);
  assert.match(html, /Compact Desktop Sidebar/);
  assert.match(html, /Open Notification Center/);
  assert.match(html, /Interface Language/);
  assert.match(html, /Date &amp; Time Display Format/);
});

test('SSR renders Workspace Settings editable for Owner/Admin and read-only for Manager/Employee', () => {
  const ownerWorkspaceHtml = renderSettingsSsr({ effectiveRole: 'owner' }, 'workspace-profile');
  assert.match(ownerWorkspaceHtml, /Upload Logo/);
  assert.match(ownerWorkspaceHtml, /Save Workspace Settings/);
  assert.match(ownerWorkspaceHtml, /nexora-sovereign-labs/);
  assert.doesNotMatch(ownerWorkspaceHtml, /Read-Only Workspace Configuration/);

  const managerWorkspaceHtml = renderSettingsSsr({ effectiveRole: 'manager' }, 'workspace-profile');
  assert.match(managerWorkspaceHtml, /Read-Only Workspace Configuration/);
  assert.doesNotMatch(managerWorkspaceHtml, /Save Workspace Settings/);
  assert.doesNotMatch(managerWorkspaceHtml, /Upload Logo/);

  const employeeRegionalHtml = renderSettingsSsr({ effectiveRole: 'employee' }, 'regional-tax');
  assert.match(employeeRegionalHtml, /Read-Only Workspace Configuration/);
  assert.match(employeeRegionalHtml, /Personal Access/);

  const ownerOpsHtml = renderSettingsSsr({ effectiveRole: 'admin' }, 'inventory-operations');
  assert.match(ownerOpsHtml, /Allow Negative Stock Balances/);
  assert.match(ownerOpsHtml, /Weighted Average Cost/);
  assert.match(ownerOpsHtml, /Save Workspace Settings/);
});

test('SSR renders loading skeleton, error retry state, fail-closed access restricted state, and empty workspace state', () => {
  const loadingHtml = renderSettingsSsr({ loading: true, bundle: null }, 'my-profile');
  assert.match(loadingHtml, /Loading account identity/);

  const errorHtml = renderSettingsSsr(
    { activeOrg: null, bundle: null, error: 'Database connection timeout' },
    'my-profile'
  );
  assert.match(errorHtml, /Unable to load Profile &amp; Settings/);
  assert.match(errorHtml, /Database connection timeout/);

  const restrictedHtml = renderSettingsSsr(
    {
      effectiveRole: 'employee',
      bundle: {
        ...buildMockWorkspaceContext({ effectiveRole: 'employee' }).bundle!,
        permissions: buildPermissionsMatrix('employee', { canView: false }),
      },
    },
    'my-profile'
  );
  assert.match(restrictedHtml, /Access Restricted/);
  assert.doesNotMatch(restrictedHtml, /Save Workspace Settings/);

  const noOrgHtml = renderSettingsSsr(
    {
      activeOrg: null,
      bundle: {
        ...buildMockWorkspaceContext({ effectiveRole: 'owner' }).bundle!,
        organization: null,
      },
    },
    'workspace-profile'
  );
  assert.match(noOrgHtml, /No Active Workspace Selected/);
});

// ============================================================================
// 8. APPSHELL MOUNTING & UI/SECURITY HYGIENE AUDIT
// ============================================================================
test('AppShell mounts ProfileSettingsModuleView for activeModule === profile-settings', () => {
  const appShellSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
    'utf8'
  );
  assert.match(
    appShellSource,
    /import\s+\{\s*ProfileSettingsModuleView\s*\}\s+from\s+'\.\/modules\/ProfileSettingsModuleView\.tsx'/
  );
  assert.match(
    appShellSource,
    /activeModule\s*===\s*'profile-settings'\s*\?\s*\(\s*<ProfileSettingsModuleView\s*\/>|activeModule\s*===\s*'profile-settings'\s*\?\s*<ProfileSettingsModuleView\s*\/>/
  );
});

test('Phase 3B-19 files comply with NEXORA UI and security hygiene rules', () => {
  const files = [
    'src/lib/profileSettingsModule.ts',
    'src/components/modules/ProfileSettingsModuleView.tsx',
    'src/components/modules/settings/WorkspaceLogoImage.tsx',
    'src/components/modules/settings/ProfileOverviewSection.tsx',
    'src/components/modules/settings/AccountSecuritySection.tsx',
    'src/components/modules/settings/PreferencesSection.tsx',
    'src/components/modules/settings/WorkspaceSettingsSections.tsx',
  ];

  for (const relPath of files) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.doesNotMatch(content, /Sparkles/, `${relPath} must not use Sparkles icon`);
    assert.doesNotMatch(content, /border-l-4/, `${relPath} must not use border-l-4 accent bars`);
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/, `${relPath} must not use dangerouslySetInnerHTML`);
    assert.doesNotMatch(content, /window\.alert\(|window\.confirm\(|window\.prompt\(/, `${relPath} must not use browser native alert/confirm/prompt`);
  }
});
