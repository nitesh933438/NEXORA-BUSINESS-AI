import { Organization, RoleType, WorkspaceMembership } from '../types/nexora.ts';
import { ResolvedTheme, ThemePreference } from './theme.ts';

export type SettingsSectionId =
  | 'my-profile'
  | 'account-security'
  | 'preferences'
  | 'workspace-profile'
  | 'regional-tax'
  | 'inventory-operations';

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  group: 'Personal Account' | 'Workspace Configuration';
  title: string;
  shortTitle: string;
  description: string;
  keywords: readonly string[];
  requiresAdminToEdit?: boolean;
}

export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  {
    id: 'my-profile',
    group: 'Personal Account',
    title: 'My Profile',
    shortTitle: 'Profile',
    description: 'Verified account identity, profile completeness, and workspace memberships.',
    keywords: ['profile', 'name', 'email', 'avatar', 'account', 'membership', 'role', 'identity'],
  },
  {
    id: 'account-security',
    group: 'Personal Account',
    title: 'Account & Security',
    shortTitle: 'Security',
    description: 'Authentication providers, email verification, password reset, and sign-out controls.',
    keywords: ['security', 'password', 'google', 'oauth', 'firebase', 'verification', 'mfa', 'sessions', 'sign out', 'audit'],
  },
  {
    id: 'preferences',
    group: 'Personal Account',
    title: 'Preferences',
    shortTitle: 'Preferences',
    description: 'Device display preferences, theme mode, sidebar layout, and notification settings.',
    keywords: ['theme', 'dark', 'light', 'system', 'sidebar', 'language', 'date', 'notifications', 'preferences'],
  },
  {
    id: 'workspace-profile',
    group: 'Workspace Configuration',
    title: 'Workspace Profile & Branding',
    shortTitle: 'Workspace',
    description: 'Organization display name, industry, business address, tax ID, and logo storage.',
    keywords: ['workspace', 'organization', 'company', 'branding', 'logo', 'address', 'tax', 'gst', 'industry'],
    requiresAdminToEdit: true,
  },
  {
    id: 'regional-tax',
    group: 'Workspace Configuration',
    title: 'Regional & Tax Settings',
    shortTitle: 'Regional & Tax',
    description: 'Base reporting currency, operational timezone, and default tax/GST rate.',
    keywords: ['currency', 'timezone', 'tax', 'gst', 'regional', 'usd', 'inr', 'eur', 'gbp', 'rate'],
    requiresAdminToEdit: true,
  },
  {
    id: 'inventory-operations',
    group: 'Workspace Configuration',
    title: 'Inventory & Operational Rules',
    shortTitle: 'Operations',
    description: 'Inventory costing methodology and negative stock guardrail policies.',
    keywords: ['inventory', 'costing', 'fifo', 'weighted average', 'negative stock', 'operations', 'stock'],
    requiresAdminToEdit: true,
  },
] as const;

export const PROFILE_SETTINGS_CAPABILITIES = {
  profile: {
    readPostgreSqlUser: true,
    readFirebaseUser: true,
    editPostgreSqlProfile: false,
    uploadPersonalAvatar: false,
    editPhoneNumber: false,
    reasonProfileReadOnly:
      'User name and email are synchronized automatically from Firebase Authentication on sign-in. No backend endpoint exists to edit PostgreSQL user profile fields or upload a personal avatar.',
  },
  security: {
    showAuthProviders: true,
    showEmailVerificationStatus: true,
    sendEmailVerification: true,
    sendPasswordResetForPasswordProvider: true,
    signOutCurrentSession: true,
    manageMfa: false,
    manageActiveSessions: false,
    inAppPasswordChange: false,
    deleteAccount: false,
  },
  workspace: {
    readOrganizationSettings: true,
    updateOrganizationSettings: true,
    uploadWorkspaceLogoToR2: true,
    endpointSettingsPatch: '/api/organizations/:orgId/settings',
    endpointLogoUpload: '/api/organizations/:orgId/storage/upload?module=profile-settings',
    endpointLogoDownload: '/api/organizations/:orgId/storage/download/:fileId',
    editableFields: [
      'name',
      'industry',
      'currency',
      'timezone',
      'businessAddress',
      'taxId',
      'logoUrl',
      'defaultTaxRate',
      'allowNegativeStock',
      'costingMethod',
    ] as const,
    protectedReadOnlyFields: ['id', 'slug', 'tier', 'createdAt'] as const,
  },
  preferences: {
    themeLocalDevice: true,
    sidebarCollapsedLocalDevice: true,
    notificationPreferencesCrossModuleReadOnly: true,
    languagePersistence: false,
    dateFormatPersistence: false,
    dashboardLayoutPersistence: false,
  },
} as const;

export const ALLOWED_ORG_CURRENCIES = [
  { code: 'USD', label: 'USD — US Dollar ($)' },
  { code: 'INR', label: 'INR — Indian Rupee (₹)' },
  { code: 'EUR', label: 'EUR — Euro (€)' },
  { code: 'GBP', label: 'GBP — British Pound (£)' },
] as const;

export type AllowedOrgCurrency = (typeof ALLOWED_ORG_CURRENCIES)[number]['code'];

export const ALLOWED_CURRENCY_SET = new Set<string>(ALLOWED_ORG_CURRENCIES.map((c) => c.code));

export const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
] as const;

export const ALLOWED_COSTING_METHODS = [
  {
    value: 'WEIGHTED_AVERAGE',
    label: 'Weighted Average Cost',
    description: 'Smooths unit cost across incoming purchase batches using moving weighted averages.',
  },
  {
    value: 'FIFO',
    label: 'FIFO (First-In, First-Out)',
    description: 'Values stock movements assuming oldest inventory batches are consumed first.',
  },
  {
    value: 'STANDARD_COST',
    label: 'Standard Costing',
    description: 'Applies preset standard unit valuation for predictable gross margin tracking.',
  },
] as const;

export type AllowedCostingMethod = (typeof ALLOWED_COSTING_METHODS)[number]['value'];

export const ALLOWED_COSTING_METHOD_SET = new Set<string>(
  ALLOWED_COSTING_METHODS.map((m) => m.value)
);

export const ALLOWED_LOGO_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

export const MAX_LOGO_UPLOAD_BYTES = 10 * 1024 * 1024; // Matches server MAX_FILE_SIZE_BYTES (10 MB)

export interface SettingsPermissionRecord {
  role?: string | null;
  moduleKey?: string | null;
  canView?: boolean | null;
  canCreate?: boolean | null;
  canEdit?: boolean | null;
  canDelete?: boolean | null;
}

export interface ProfileSettingsPermissions {
  effectiveRole: RoleType;
  isSuperAdmin: boolean;
  canViewModule: boolean;
  canEditWorkspaceSettings: boolean;
  canUploadWorkspaceLogo: boolean;
  canViewBilling: boolean;
  canViewTeam: boolean;
  canViewNotifications: boolean;
  canViewSuperAdmin: boolean;
  workspaceEditRestrictionReason: string | null;
}

/**
 * Resolves fail-closed RBAC permissions for the Profile & Settings module.
 * - Viewing the module requires `profile-settings:view` (matching `roles_permissions`).
 * - Editing organization settings & uploading workspace logo requires BOTH:
 *   1. `profile-settings:edit === true`
 *   2. Active role is `owner` or `admin` (strictly matching `server.ts:907`).
 */
export function resolveProfileSettingsPermissions(
  effectiveRole: RoleType | string | null | undefined,
  permissions?: readonly SettingsPermissionRecord[] | null,
  isSuperAdmin = false
): ProfileSettingsPermissions {
  const normalizedRole: RoleType =
    effectiveRole === 'owner' ||
    effectiveRole === 'admin' ||
    effectiveRole === 'manager' ||
    effectiveRole === 'employee'
      ? effectiveRole
      : 'employee';

  const list = Array.isArray(permissions) ? permissions : [];
  const findRule = (moduleKey: string) =>
    list.find((p) => p && p.role === normalizedRole && p.moduleKey === moduleKey) || null;

  const settingsRule = findRule('profile-settings');
  const billingRule = findRule('subscription-billing');
  const teamRule = findRule('team');
  const notificationsRule = findRule('notifications');

  // Fail closed when permissions array is provided; if permissions table is populated, strictly honor canView/canEdit.
  // If permissions array is empty/absent (e.g., degraded bootstrap), still enforce role allowlist fail-closed for writes.
  const hasPermissionMatrix = list.length > 0;
  const canViewModule = hasPermissionMatrix
    ? Boolean(settingsRule && settingsRule.canView === true)
    : false;

  const isWorkspaceAdminRole = normalizedRole === 'owner' || normalizedRole === 'admin';
  const hasEditGrant = hasPermissionMatrix
    ? Boolean(settingsRule && settingsRule.canEdit === true)
    : false;

  const canEditWorkspaceSettings = canViewModule && isWorkspaceAdminRole && hasEditGrant;
  const canUploadWorkspaceLogo = canEditWorkspaceSettings;

  const canViewBilling = hasPermissionMatrix
    ? Boolean(billingRule && billingRule.canView === true)
    : false;
  const canViewTeam = hasPermissionMatrix
    ? Boolean(teamRule && teamRule.canView === true)
    : false;
  const canViewNotifications = hasPermissionMatrix
    ? Boolean(notificationsRule && notificationsRule.canView === true)
    : false;

  let workspaceEditRestrictionReason: string | null = null;
  if (!canViewModule) {
    workspaceEditRestrictionReason =
      'Your role does not have view permission for Profile & Settings.';
  } else if (!isWorkspaceAdminRole) {
    workspaceEditRestrictionReason = `Workspace configuration changes require Owner or Admin role. Your current workspace role is ${normalizedRole.toUpperCase()} (read-only).`;
  } else if (!hasEditGrant) {
    workspaceEditRestrictionReason =
      'Your workspace role does not currently have edit permission for Profile & Settings.';
  }

  return {
    effectiveRole: normalizedRole,
    isSuperAdmin: Boolean(isSuperAdmin),
    canViewModule,
    canEditWorkspaceSettings,
    canUploadWorkspaceLogo,
    canViewBilling,
    canViewTeam,
    canViewNotifications,
    canViewSuperAdmin: Boolean(isSuperAdmin),
    workspaceEditRestrictionReason,
  };
}

export interface FirebaseAuthSnapshot {
  uid?: string | null;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
  emailVerified?: boolean;
  providerData?: ReadonlyArray<{
    providerId?: string | null;
    email?: string | null;
    displayName?: string | null;
    photoURL?: string | null;
  }> | null;
  metadata?: {
    creationTime?: string | null;
    lastSignInTime?: string | null;
  } | null;
}

export interface DbUserSnapshot {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
}

export interface AuthProviderSummary {
  providerId: string;
  label: string;
  isGoogle: boolean;
  isPassword: boolean;
}

export interface ProfileCompletionItem {
  key: string;
  label: string;
  completed: boolean;
  detail: string;
}

export interface ParsedUserProfileSummary {
  userId: number | null;
  firebaseUid: string | null;
  fullName: string;
  email: string;
  phone: null;
  avatarUrl: string | null;
  initials: string;
  emailVerified: boolean | null;
  isSuperAdmin: boolean;
  providers: AuthProviderSummary[];
  hasPasswordProvider: boolean;
  hasGoogleProvider: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
  activeOrganizationName: string | null;
  activeOrganizationId: number | null;
  effectiveRole: RoleType;
  membershipStatus: string | null;
  membershipJoinedAt: string | null;
  workspaceCount: number;
  completionPercent: number;
  completionItems: ProfileCompletionItem[];
}

export function formatAuthProviderLabel(providerId: string): string {
  const normalized = String(providerId || '').trim().toLowerCase();
  switch (normalized) {
    case 'google.com':
      return 'Google Workspace / OAuth';
    case 'password':
      return 'Email & Password';
    case 'phone':
      return 'Phone Authentication';
    case 'apple.com':
      return 'Apple Sign-In';
    case 'microsoft.com':
      return 'Microsoft Account';
    case 'github.com':
      return 'GitHub OAuth';
    default:
      return normalized || 'Firebase Authentication';
  }
}

export function computeInitials(fullName?: string | null, email?: string | null): string {
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  if (cleanName.length > 0) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  if (cleanEmail.length > 0) {
    return cleanEmail.slice(0, 2).toUpperCase();
  }
  return 'NX';
}

/**
 * Validates that an external avatar/photo URL uses safe https:// scheme (never javascript:, data:, vbscript:).
 */
export function isSafeExternalHttpsUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates a workspace logo URL strictly against safe formats:
 * - Empty string (cleared/no logo)
 * - Authenticated same-tenant R2 download route: `/api/organizations/${activeOrgId}/storage/download/${fileId}`
 * - Public HTTPS URL (`https://...`)
 * Explicitly rejects `javascript:`, `data:`, `vbscript:`, `http://`, relative traversal, and cross-tenant org IDs.
 */
export function isSafeLogoUrl(rawUrl: unknown, activeOrgId: number | null | undefined): boolean {
  if (rawUrl === null || rawUrl === undefined) return true;
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (trimmed === '') return true;
  if (trimmed.length > 400) return false;

  // Reject dangerous schemes immediately
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.includes('\0') ||
    lower.includes('\n') ||
    lower.includes('\r')
  ) {
    return false;
  }

  // Same-tenant internal R2 storage download path
  const internalMatch = trimmed.match(/^\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/);
  if (internalMatch) {
    const refOrgId = Number(internalMatch[1]);
    const fileId = Number(internalMatch[2]);
    if (!activeOrgId || activeOrgId <= 0 || refOrgId !== activeOrgId || fileId <= 0) {
      return false;
    }
    return true;
  }

  // Reject any other relative path or http:// URL
  if (trimmed.startsWith('/')) {
    return false;
  }

  return isSafeExternalHttpsUrl(trimmed);
}

/**
 * Parses real user identity from PostgreSQL `userProfile`, Firebase Auth user, and active workspace membership.
 * Never fabricates phone numbers, login dates, or profile attributes.
 */
export function parseUserProfileSummary(params: {
  userProfile: DbUserSnapshot | null | undefined;
  firebaseUser: FirebaseAuthSnapshot | null | undefined;
  activeOrg: Organization | null | undefined;
  workspaces: readonly WorkspaceMembership[] | null | undefined;
  effectiveRole: RoleType;
}): ParsedUserProfileSummary {
  const { userProfile, firebaseUser, activeOrg, workspaces, effectiveRole } = params;
  const workspaceList = Array.isArray(workspaces) ? workspaces : [];

  const fullName =
    String(userProfile?.fullName || firebaseUser?.displayName || '').trim() ||
    String(userProfile?.email || firebaseUser?.email || '')
      .split('@')[0]
      .trim() ||
    'Workspace User';

  const email = String(userProfile?.email || firebaseUser?.email || '').trim();
  const rawPhotoUrl = firebaseUser?.photoURL || null;
  const avatarUrl = rawPhotoUrl && isSafeExternalHttpsUrl(rawPhotoUrl) ? rawPhotoUrl.trim() : null;

  const rawProviders = Array.isArray(firebaseUser?.providerData) ? firebaseUser!.providerData! : [];
  const seenProviders = new Set<string>();
  const providers: AuthProviderSummary[] = [];

  for (const p of rawProviders) {
    const id = String(p?.providerId || '').trim();
    if (!id || seenProviders.has(id)) continue;
    seenProviders.add(id);
    providers.push({
      providerId: id,
      label: formatAuthProviderLabel(id),
      isGoogle: id === 'google.com',
      isPassword: id === 'password',
    });
  }

  const hasPasswordProvider = providers.some((p) => p.isPassword);
  const hasGoogleProvider = providers.some((p) => p.isGoogle);

  const activeMembership =
    (activeOrg
      ? workspaceList.find((w) => w?.organization?.id === activeOrg.id)
      : workspaceList[0]) || null;

  const completionItems: ProfileCompletionItem[] = [
    {
      key: 'fullName',
      label: 'Full Name',
      completed: Boolean(
        (userProfile?.fullName || firebaseUser?.displayName || '').trim().length >= 2
      ),
      detail: fullName || 'Missing',
    },
    {
      key: 'email',
      label: 'Primary Email',
      completed: Boolean(email.includes('@')),
      detail: email || 'Not set',
    },
    {
      key: 'emailVerified',
      label: 'Email Verification',
      completed: firebaseUser?.emailVerified === true,
      detail:
        firebaseUser?.emailVerified === true
          ? 'Verified'
          : firebaseUser?.emailVerified === false
            ? 'Unverified'
            : 'Unknown',
    },
    {
      key: 'avatar',
      label: 'Account Photo',
      completed: Boolean(avatarUrl),
      detail: avatarUrl ? 'Linked from auth provider' : 'Initials fallback',
    },
    {
      key: 'workspace',
      label: 'Active Workspace Membership',
      completed: Boolean(activeOrg?.id && activeMembership),
      detail: activeOrg?.name || 'No active organization',
    },
  ];

  const completedCount = completionItems.filter((item) => item.completed).length;
  const completionPercent = Math.round((completedCount / completionItems.length) * 100);

  return {
    userId: typeof userProfile?.id === 'number' ? userProfile.id : null,
    firebaseUid: userProfile?.uid || firebaseUser?.uid || null,
    fullName,
    email,
    phone: null,
    avatarUrl,
    initials: computeInitials(fullName, email),
    emailVerified:
      typeof firebaseUser?.emailVerified === 'boolean' ? firebaseUser.emailVerified : null,
    isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
    providers,
    hasPasswordProvider,
    hasGoogleProvider,
    createdAt: firebaseUser?.metadata?.creationTime || null,
    lastSignInAt: firebaseUser?.metadata?.lastSignInTime || null,
    activeOrganizationName: activeOrg?.name || null,
    activeOrganizationId: activeOrg?.id ?? null,
    effectiveRole,
    membershipStatus: activeMembership?.status || null,
    membershipJoinedAt: activeMembership?.joinedAt || null,
    workspaceCount: workspaceList.length,
    completionPercent,
    completionItems,
  };
}

export interface OrganizationSettingsDraft {
  name: string;
  industry: string;
  currency: string;
  timezone: string;
  businessAddress: string;
  taxId: string;
  logoUrl: string;
  defaultTaxRate: string;
  allowNegativeStock: boolean;
  costingMethod: string;
}

export type OrganizationSettingsFieldErrors = Partial<
  Record<keyof OrganizationSettingsDraft, string>
>;

/**
 * Ensures the organization object belongs to the active tenant ID before binding to forms.
 */
export function scopeOrganizationForSettings(
  org: Organization | null | undefined,
  expectedOrgId: number | null | undefined
): Organization | null {
  if (!org || !org.id) return null;
  if (expectedOrgId !== undefined && expectedOrgId !== null && org.id !== expectedOrgId) {
    return null;
  }
  return org;
}

export function buildOrganizationSettingsDraft(
  org: Organization | null | undefined
): OrganizationSettingsDraft {
  const parsedTaxRate = Number(org?.defaultTaxRate ?? 0);
  const formattedTaxRate = Number.isFinite(parsedTaxRate) ? parsedTaxRate.toFixed(2) : '0.00';

  return {
    name: String(org?.name ?? '').trim(),
    industry: String(org?.industry ?? '').trim(),
    currency: String(org?.currency ?? 'USD').trim().toUpperCase(),
    timezone: String(org?.timezone ?? 'UTC').trim() || 'UTC',
    businessAddress: String(org?.businessAddress ?? ''),
    taxId: String(org?.taxId ?? ''),
    logoUrl: String(org?.logoUrl ?? ''),
    defaultTaxRate: formattedTaxRate,
    allowNegativeStock: Boolean(org?.allowNegativeStock),
    costingMethod: String(org?.costingMethod ?? 'WEIGHTED_AVERAGE')
      .trim()
      .toUpperCase(),
  };
}

export function validateOrganizationSettingsDraft(
  draft: OrganizationSettingsDraft,
  activeOrgId: number | null | undefined
): { valid: boolean; errors: OrganizationSettingsFieldErrors } {
  const errors: OrganizationSettingsFieldErrors = {};

  const cleanName = draft.name.trim();
  if (cleanName.length < 2) {
    errors.name = 'Organization name must be at least 2 characters.';
  } else if (cleanName.length > 100) {
    errors.name = 'Organization name cannot exceed 100 characters.';
  }

  const cleanIndustry = draft.industry.trim();
  if (cleanIndustry.length === 0) {
    errors.industry = 'Industry classification is required.';
  } else if (cleanIndustry.length > 100) {
    errors.industry = 'Industry classification cannot exceed 100 characters.';
  }

  const cleanCurrency = draft.currency.trim().toUpperCase();
  if (!ALLOWED_CURRENCY_SET.has(cleanCurrency)) {
    errors.currency = 'Currency must be one of USD, INR, EUR, or GBP.';
  }

  const cleanTimezone = draft.timezone.trim();
  if (!cleanTimezone) {
    errors.timezone = 'Operational timezone is required.';
  } else if (cleanTimezone.length > 64) {
    errors.timezone = 'Timezone cannot exceed 64 characters.';
  }

  if (draft.businessAddress.trim().length > 400) {
    errors.businessAddress = 'Business address cannot exceed 400 characters.';
  }

  if (draft.taxId.trim().length > 80) {
    errors.taxId = 'Tax / GST registration ID cannot exceed 80 characters.';
  }

  const cleanLogoUrl = draft.logoUrl.trim();
  if (cleanLogoUrl && !isSafeLogoUrl(cleanLogoUrl, activeOrgId)) {
    errors.logoUrl =
      'Logo must be uploaded via workspace storage or use a valid HTTPS URL (unsafe or cross-workspace URLs are blocked).';
  }

  const rawTax = String(draft.defaultTaxRate ?? '').trim();
  const taxNum = Number(rawTax);
  if (rawTax === '' || Number.isNaN(taxNum) || !Number.isFinite(taxNum) || taxNum < 0 || taxNum > 100) {
    errors.defaultTaxRate = 'Default tax rate must be a number between 0 and 100.';
  }

  const cleanCosting = draft.costingMethod.trim().toUpperCase();
  if (!ALLOWED_COSTING_METHOD_SET.has(cleanCosting)) {
    errors.costingMethod = 'Costing method must be WEIGHTED_AVERAGE, FIFO, or STANDARD_COST.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export const SENSITIVE_ORG_SETTING_KEYS: ReadonlyArray<keyof OrganizationSettingsDraft> = [
  'currency',
  'costingMethod',
  'allowNegativeStock',
];

export interface DirtySettingsSummary {
  isDirty: boolean;
  changedFields: Array<keyof OrganizationSettingsDraft>;
  hasSensitiveChanges: boolean;
  sensitiveFields: Array<keyof OrganizationSettingsDraft>;
}

export function detectDirtyOrganizationSettings(
  org: Organization | null | undefined,
  draft: OrganizationSettingsDraft
): DirtySettingsSummary {
  if (!org) {
    return {
      isDirty: false,
      changedFields: [],
      hasSensitiveChanges: false,
      sensitiveFields: [],
    };
  }

  const baseline = buildOrganizationSettingsDraft(org);
  const changedFields: Array<keyof OrganizationSettingsDraft> = [];

  if (draft.name.trim() !== baseline.name) changedFields.push('name');
  if (draft.industry.trim() !== baseline.industry) changedFields.push('industry');
  if (draft.currency.trim().toUpperCase() !== baseline.currency) changedFields.push('currency');
  if (draft.timezone.trim() !== baseline.timezone) changedFields.push('timezone');
  if (draft.businessAddress.trim() !== baseline.businessAddress.trim()) {
    changedFields.push('businessAddress');
  }
  if (draft.taxId.trim() !== baseline.taxId.trim()) changedFields.push('taxId');
  if (draft.logoUrl.trim() !== baseline.logoUrl.trim()) changedFields.push('logoUrl');

  const draftTax = Number(draft.defaultTaxRate);
  const baseTax = Number(baseline.defaultTaxRate);
  const normalizedDraftTax = Number.isFinite(draftTax) ? draftTax.toFixed(2) : draft.defaultTaxRate;
  const normalizedBaseTax = Number.isFinite(baseTax) ? baseTax.toFixed(2) : baseline.defaultTaxRate;
  if (normalizedDraftTax !== normalizedBaseTax) changedFields.push('defaultTaxRate');

  if (Boolean(draft.allowNegativeStock) !== Boolean(baseline.allowNegativeStock)) {
    changedFields.push('allowNegativeStock');
  }
  if (draft.costingMethod.trim().toUpperCase() !== baseline.costingMethod) {
    changedFields.push('costingMethod');
  }

  const sensitiveFields = changedFields.filter((f) => SENSITIVE_ORG_SETTING_KEYS.includes(f));

  return {
    isDirty: changedFields.length > 0,
    changedFields,
    hasSensitiveChanges: sensitiveFields.length > 0,
    sensitiveFields,
  };
}

export interface OrganizationSettingsPatchPayload {
  name?: string;
  industry?: string;
  currency?: string;
  timezone?: string;
  businessAddress?: string;
  taxId?: string;
  logoUrl?: string;
  defaultTaxRate?: string;
  allowNegativeStock?: boolean;
  costingMethod?: string;
}

/**
 * Builds a minimal, server-safe PATCH payload containing ONLY modified editable fields.
 * Never includes protected fields (`id`, `organizationId`, `slug`, `tier`, `isSuperAdmin`).
 */
export function buildOrganizationSettingsPatchPayload(
  org: Organization | null | undefined,
  draft: OrganizationSettingsDraft
): OrganizationSettingsPatchPayload {
  const dirty = detectDirtyOrganizationSettings(org, draft);
  const payload: OrganizationSettingsPatchPayload = {};

  for (const field of dirty.changedFields) {
    switch (field) {
      case 'name':
        payload.name = draft.name.trim();
        break;
      case 'industry':
        payload.industry = draft.industry.trim();
        break;
      case 'currency':
        payload.currency = draft.currency.trim().toUpperCase();
        break;
      case 'timezone':
        payload.timezone = draft.timezone.trim();
        break;
      case 'businessAddress':
        payload.businessAddress = draft.businessAddress.trim();
        break;
      case 'taxId':
        payload.taxId = draft.taxId.trim();
        break;
      case 'logoUrl':
        payload.logoUrl = draft.logoUrl.trim();
        break;
      case 'defaultTaxRate': {
        const parsed = Number(draft.defaultTaxRate);
        payload.defaultTaxRate = Number.isFinite(parsed) ? parsed.toFixed(2) : '0.00';
        break;
      }
      case 'allowNegativeStock':
        payload.allowNegativeStock = Boolean(draft.allowNegativeStock);
        break;
      case 'costingMethod':
        payload.costingMethod = draft.costingMethod.trim().toUpperCase();
        break;
    }
  }

  return payload;
}

export interface LogoFileValidationInput {
  name: string;
  type: string;
  size: number;
}

export interface LogoFileValidationResult {
  valid: boolean;
  error: string | null;
  sanitizedFilename: string;
}

/**
 * Validates an organization logo image prior to uploading to `/storage/upload?module=profile-settings`.
 * Explicitly blocks SVG/HTML/non-image files, empty files, and files exceeding 10 MB.
 */
export function validateLogoUploadFile(file: LogoFileValidationInput | null | undefined): LogoFileValidationResult {
  if (!file) {
    return { valid: false, error: 'Please select an image file to upload.', sanitizedFilename: '' };
  }

  const rawName = String(file.name || '').trim();
  const sanitizedFilename = (rawName || 'workspace-logo.png').replace(/[^a-zA-Z0-9_.-]/g, '_');
  const lowerName = rawName.toLowerCase();
  const mime = String(file.type || '').trim().toLowerCase();

  if (mime.includes('svg') || mime.includes('html') || lowerName.endsWith('.svg') || lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    return {
      valid: false,
      error: 'SVG and HTML files are blocked for security reasons. Please upload PNG, JPEG, WebP, or GIF.',
      sanitizedFilename,
    };
  }

  if (!ALLOWED_LOGO_IMAGE_MIME_TYPES.includes(mime as any)) {
    return {
      valid: false,
      error: 'Unsupported image format. Allowed formats: PNG, JPEG, WebP, or GIF.',
      sanitizedFilename,
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { valid: false, error: 'Selected image file is empty.', sanitizedFilename };
  }

  if (file.size > MAX_LOGO_UPLOAD_BYTES) {
    return {
      valid: false,
      error: 'Image file exceeds the 10 MB maximum upload limit.',
      sanitizedFilename,
    };
  }

  return { valid: true, error: null, sanitizedFilename };
}

export type PreferencePersistenceScope =
  | 'local_device'
  | 'workspace_server'
  | 'readonly_cross_module'
  | 'unavailable';

export interface PreferenceCatalogItem {
  id: string;
  label: string;
  currentValue: string;
  scope: PreferencePersistenceScope;
  scopeLabel: string;
  description: string;
}

/**
 * Produces an explicit, honest inventory of preference capabilities separating
 * browser-local storage, PostgreSQL organization settings, read-only cross-module settings,
 * and unavailable preferences.
 */
export function resolvePreferencesCatalog(params: {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  sidebarCollapsed: boolean;
  activeOrg: Organization | null | undefined;
  notificationPreferencesCount: number;
}): PreferenceCatalogItem[] {
  const { theme, resolvedTheme, sidebarCollapsed, activeOrg, notificationPreferencesCount } = params;

  return [
    {
      id: 'theme',
      label: 'Appearance Theme',
      currentValue:
        theme === 'system'
          ? `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`
          : theme === 'dark'
            ? 'Dark'
            : 'Light',
      scope: 'local_device',
      scopeLabel: 'Saved on this device',
      description: 'Stored in local browser storage and applied immediately across all modules.',
    },
    {
      id: 'sidebar-layout',
      label: 'Sidebar Navigation Mode',
      currentValue: sidebarCollapsed ? 'Compact rail' : 'Expanded sidebar',
      scope: 'local_device',
      scopeLabel: 'Saved on this device',
      description: 'Controls desktop sidebar density via browser local storage.',
    },
    {
      id: 'workspace-regional',
      label: 'Workspace Currency & Timezone',
      currentValue: activeOrg
        ? `${activeOrg.currency || 'USD'} · ${activeOrg.timezone || 'UTC'}`
        : 'Not loaded',
      scope: 'workspace_server',
      scopeLabel: 'Saved to workspace',
      description: 'Persisted in PostgreSQL organization settings and shared by all workspace members.',
    },
    {
      id: 'notification-preferences',
      label: 'Notification Delivery Preferences',
      currentValue:
        notificationPreferencesCount > 0
          ? `${notificationPreferencesCount} category rule${notificationPreferencesCount === 1 ? '' : 's'} configured`
          : 'Default workspace rules',
      scope: 'readonly_cross_module',
      scopeLabel: 'Managed in Notifications',
      description: 'Read-only summary from Notification Center (no backend update endpoint currently exists).',
    },
    {
      id: 'language',
      label: 'Interface Language',
      currentValue: 'English (Default)',
      scope: 'unavailable',
      scopeLabel: 'Unavailable',
      description: 'Multi-language localization and per-user language persistence are not enabled in the current backend.',
    },
    {
      id: 'date-time-format',
      label: 'Date & Time Display Format',
      currentValue: 'Browser locale default',
      scope: 'unavailable',
      scopeLabel: 'Unavailable',
      description: 'Custom per-user date/time formatting preferences are not stored by the backend.',
    },
    {
      id: 'dashboard-layout',
      label: 'Custom Dashboard Layout',
      currentValue: 'Standard workspace layout',
      scope: 'unavailable',
      scopeLabel: 'Unavailable',
      description: 'Server-synced dashboard widget layouts are not supported by the current API.',
    },
  ];
}

export interface SettingsAuditEntry {
  id: number;
  organizationId: number;
  actorUserId: number | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  metadataSummary: string;
  createdAt: string;
}

/**
 * Filters audit logs strictly to the active organization and settings/security-related actions.
 * Prevents any cross-tenant log leakage.
 */
export function filterSettingsAuditLogs(
  auditLogs: readonly any[] | null | undefined,
  activeOrgId: number | null | undefined,
  limit = 10
): SettingsAuditEntry[] {
  if (!Array.isArray(auditLogs) || !activeOrgId || activeOrgId <= 0) {
    return [];
  }

  const relevantActions = new Set([
    'ORGANIZATION_SETTINGS_UPDATED',
    'ORGANIZATION_CREATED',
    'MEMBER_INVITED',
    'MEMBER_ROLE_UPDATED',
    'MEMBER_REMOVED',
    'PERMISSIONS_UPDATED',
  ]);

  return auditLogs
    .filter((log) => {
      if (!log || Number(log.organizationId) !== activeOrgId) return false;
      const action = String(log.action || '').toUpperCase();
      return relevantActions.has(action) || action.includes('SETTING') || action.includes('ORG');
    })
    .sort((a, b) => {
      const timeA = new Date(a.createdAt || 0).getTime();
      const timeB = new Date(b.createdAt || 0).getTime();
      return timeB - timeA;
    })
    .slice(0, Math.max(1, limit))
    .map((log) => {
      let metadataSummary = '';
      if (typeof log.metadataJson === 'string' && log.metadataJson.trim()) {
        try {
          const parsed = JSON.parse(log.metadataJson);
          if (parsed && typeof parsed === 'object') {
            const keys = Object.keys(parsed).filter((k) => k !== 'password' && k !== 'token');
            metadataSummary = keys.length > 0 ? `Updated: ${keys.join(', ')}` : '';
          }
        } catch {
          metadataSummary = '';
        }
      }
      return {
        id: Number(log.id) || 0,
        organizationId: Number(log.organizationId),
        actorUserId: typeof log.actorUserId === 'number' ? log.actorUserId : null,
        actorEmail: String(log.actorEmail || 'Workspace Actor'),
        action: String(log.action || 'SETTINGS_EVENT'),
        entityType: String(log.entityType || 'organization'),
        entityId: String(log.entityId || ''),
        metadataSummary,
        createdAt: String(log.createdAt || ''),
      };
    });
}

/**
 * Filters settings sections by a search query across titles, descriptions, and keywords.
 */
export function filterSettingsSections(
  query: string,
  sections: readonly SettingsSectionMeta[] = SETTINGS_SECTIONS
): SettingsSectionMeta[] {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...sections];
  return sections.filter((section) => {
    return (
      section.title.toLowerCase().includes(q) ||
      section.shortTitle.toLowerCase().includes(q) ||
      section.description.toLowerCase().includes(q) ||
      section.group.toLowerCase().includes(q) ||
      section.keywords.some((kw) => kw.toLowerCase().includes(q))
    );
  });
}

export function formatSettingsTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildTimezoneOptions(currentTimezone?: string | null): string[] {
  const current = String(currentTimezone || '').trim();
  const base: string[] = [...COMMON_TIMEZONES];
  if (current && !base.includes(current)) {
    return [current, ...base];
  }
  return base;
}
