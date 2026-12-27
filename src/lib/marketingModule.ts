import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';
import { parseRecordTimestamp } from './dashboardAnalytics.ts';

export type MarketingTabId =
  | 'overview'
  | 'campaigns'
  | 'segments'
  | 'calendar'
  | 'channels'
  | 'email-templates';

export type CampaignStatusId =
  | 'draft'
  | 'scheduled'
  | 'running'
  | 'completed'
  | 'paused'
  | 'failed';

export type CampaignChannelId = 'email' | 'whatsapp' | 'sms';

export type CampaignSortKey =
  | 'created_desc'
  | 'scheduled_asc'
  | 'budget_desc'
  | 'conversions_desc'
  | 'name_asc';

export type CampaignQuickFilter =
  | 'all'
  | 'active'
  | 'upcoming'
  | 'draft'
  | 'completed';

export const CAMPAIGN_STATUSES: readonly CampaignStatusId[] = [
  'draft',
  'scheduled',
  'running',
  'paused',
  'completed',
  'failed',
];

export const CAMPAIGN_CHANNELS: readonly CampaignChannelId[] = [
  'email',
  'whatsapp',
  'sms',
];

export const CAMPAIGN_OBJECTIVES: readonly string[] = [
  'awareness',
  'conversion',
  'retention',
];

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface MarketingPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewLeads: boolean;
  canViewCrm: boolean;
  canViewTeam: boolean;
  canViewWhatsApp: boolean;
  canViewNotifications: boolean;
  isManagementRole: boolean;
}

export interface ScopedMarketingData {
  campaigns: any[];
  segments: any[];
  emailTemplates: any[];
  leads: Array<{
    id: number;
    title: string;
    contactName: string;
    email: string;
    company: string | null;
    source: string;
    stage: string;
    priority: string;
    estimatedValue: number;
    convertedCustomerId: number | null;
    createdAt: string | null;
  }>;
  customers: Array<{
    id: number;
    name: string;
    company: string | null;
    status: string;
    lifetimeValue: number;
    createdAt: string | null;
  }>;
  members: Array<{
    userId: number;
    fullName: string;
    email: string;
    role: string;
  }>;
  auditLogs: any[];
}

export interface EnrichedCampaign {
  id: number;
  organizationId: number | null;
  name: string;
  description: string | null;
  channel: string;
  objective: string | null;
  status: CampaignStatusId;
  budget: number;
  scheduledAt: string | null;
  scheduledDateIso: string | null;
  assignedToId: number | null;
  ownerName: string;
  ownerEmail: string | null;
  conversions: number;
  metadata: Record<string, any>;
  segmentId: number | null;
  segmentName: string | null;
  isActive: boolean;
  isUpcoming: boolean;
  isPastScheduled: boolean;
  createdDateIso: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface EnrichedSegment {
  id: number;
  organizationId: number | null;
  name: string;
  description: string | null;
  filters: Record<string, any>;
  filterSummary: string;
  estimatedSize: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface MarketingChannelMetric {
  channel: string;
  label: string;
  campaignCount: number;
  activeCount: number;
  scheduledCount: number;
  completedCount: number;
  totalBudget: number;
  totalConversions: number;
  sharePct: number;
  crmLeadCount: number | null;
}

export interface CrmLeadSourceMetric {
  source: string;
  leadCount: number;
  wonCount: number;
  convertedCount: number;
  totalEstimatedValue: number;
  matchedChannel: string | null;
}

export interface MarketingOverviewMetrics {
  todayIso: string;
  totalCampaigns: number;
  activeCampaigns: number;
  draftCampaigns: number;
  scheduledCampaigns: number;
  pausedCampaigns: number;
  completedCampaigns: number;
  failedCampaigns: number;
  upcomingCampaigns: number;
  totalBudget: number;
  totalConversions: number;
  totalSegments: number;
  totalSegmentEstimatedReach: number;
  campaignEmailTemplatesCount: number;
  // Explicit null capabilities when schema/API does not persist spend or direct recipient attribution
  actualSpendSupported: false;
  directLeadAttributionSupported: false;
  conversionRateSupported: false;
  statusDistribution: Array<{ status: CampaignStatusId; label: string; count: number; pct: number }>;
  channelDistribution: MarketingChannelMetric[];
  upcomingDeadlines: Array<{
    id: number;
    name: string;
    channel: string;
    status: CampaignStatusId;
    scheduledDateIso: string;
    scheduledAt: string | null;
    budget: number;
    isPastScheduled: boolean;
    isToday: boolean;
  }>;
  recentActivity: Array<{
    id: string;
    timestamp: string | null;
    title: string;
    subtitle: string;
    entityType: 'campaign' | 'segment' | 'email_template';
    entityId: number | null;
  }>;
}

export interface CalendarDayCell {
  isoDate: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  campaigns: EnrichedCampaign[];
}

export interface CampaignCalendarMonth {
  yearMonth: string; // YYYY-MM
  monthLabel: string;
  cells: CalendarDayCell[];
  scheduledCountInMonth: number;
  unscheduledCampaigns: EnrichedCampaign[];
}

export interface CampaignDraftInput {
  name: string;
  description?: string;
  channel?: string;
  objective?: string;
  status?: string;
  budget?: string | number;
  scheduledAt?: string;
  segmentId?: string | number | null;
  segmentName?: string;
}

export interface SegmentDraftInput {
  name: string;
  description?: string;
  estimatedSize?: string | number;
  filtersJson?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

function resolveModuleRow(
  permsList: readonly any[],
  effectiveRole: RoleType,
  moduleKey: string,
  isSuperAdmin: boolean
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  if (isSuperAdmin) {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }
  if (!Array.isArray(permsList) || permsList.length === 0) {
    const isOwner = effectiveRole === 'owner';
    return { canView: isOwner, canCreate: isOwner, canEdit: isOwner, canDelete: isOwner };
  }
  const row = permsList.find(
    (p: any) =>
      p &&
      typeof p === 'object' &&
      p.role === effectiveRole &&
      p.moduleKey === moduleKey
  );
  if (!row || typeof row.canView !== 'boolean') {
    const isOwner = effectiveRole === 'owner';
    return { canView: isOwner, canCreate: isOwner, canEdit: isOwner, canDelete: isOwner };
  }
  return {
    canView: row.canView === true,
    canCreate: row.canCreate === true,
    canEdit: row.canEdit === true,
    canDelete: row.canDelete === true,
  };
}

/**
 * Resolves strict, fail-closed permissions for Marketing Management.
 */
export function resolveMarketingPermissions(
  bundle: Pick<WorkspaceBundle, 'permissions'> | null | undefined,
  effectiveRole: RoleType,
  userProfile?: { isSuperAdmin?: boolean } | null,
  options?: { isSuperAdmin?: boolean }
): MarketingPermissions {
  const isSuperAdmin = Boolean(options?.isSuperAdmin ?? userProfile?.isSuperAdmin);
  const permsList = Array.isArray(bundle?.permissions) ? bundle!.permissions : [];

  const mktRow = resolveModuleRow(permsList, effectiveRole, 'marketing-campaigns', isSuperAdmin);
  const leadsRow = resolveModuleRow(permsList, effectiveRole, 'leads', isSuperAdmin);
  const crmRow = resolveModuleRow(permsList, effectiveRole, 'crm', isSuperAdmin);
  const teamRow = resolveModuleRow(permsList, effectiveRole, 'team', isSuperAdmin);
  const waRow = resolveModuleRow(permsList, effectiveRole, 'whatsapp', isSuperAdmin);
  const notifRow = resolveModuleRow(permsList, effectiveRole, 'notifications', isSuperAdmin);

  return {
    canView: mktRow.canView,
    canCreate: mktRow.canView && mktRow.canCreate,
    canEdit: mktRow.canView && mktRow.canEdit,
    canDelete: mktRow.canView && mktRow.canDelete,
    canViewLeads: leadsRow.canView,
    canViewCrm: crmRow.canView,
    canViewTeam: teamRow.canView,
    canViewWhatsApp: waRow.canView,
    canViewNotifications: notifRow.canView,
    isManagementRole:
      isSuperAdmin ||
      effectiveRole === 'owner' ||
      effectiveRole === 'admin' ||
      effectiveRole === 'manager',
  };
}

function belongsToActiveOrg(record: any, activeOrgId?: number | null): boolean {
  if (!record || typeof record !== 'object') return false;
  if (!activeOrgId) return true;
  if (record.organizationId === undefined || record.organizationId === null) return true;
  return Number(record.organizationId) === Number(activeOrgId);
}

/**
 * Enforces fail-closed tenant and RBAC isolation for Marketing data.
 * Never leaks HR compensation, unrelated module records, or cross-tenant rows.
 */
export function scopeMarketingData(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  permissions: MarketingPermissions,
  activeOrgId?: number | null,
  overrides?: {
    campaigns?: any[];
    segments?: any[];
    emailTemplates?: any[];
  }
): ScopedMarketingData {
  if (!permissions.canView) {
    return {
      campaigns: [],
      segments: [],
      emailTemplates: [],
      leads: [],
      customers: [],
      members: [],
      auditLogs: [],
    };
  }

  const rawCampaigns = overrides?.campaigns ?? bundle?.campaigns;
  const rawSegments = overrides?.segments ?? bundle?.marketingSegments;
  const rawTemplates = overrides?.emailTemplates ?? bundle?.emailTemplates;

  const campaigns = (Array.isArray(rawCampaigns) ? rawCampaigns : []).filter((c) =>
    belongsToActiveOrg(c, activeOrgId)
  );
  const segments = (Array.isArray(rawSegments) ? rawSegments : []).filter((s) =>
    belongsToActiveOrg(s, activeOrgId)
  );
  const emailTemplates = (Array.isArray(rawTemplates) ? rawTemplates : []).filter((t) =>
    belongsToActiveOrg(t, activeOrgId)
  );

  const leads = permissions.canViewLeads
    ? (Array.isArray(bundle?.leads) ? bundle!.leads : [])
        .filter((l) => belongsToActiveOrg(l, activeOrgId))
        .map((l: any) => ({
          id: Number(l.id),
          title: String(l.title || `Lead #${l.id}`),
          contactName: String(l.contactName || ''),
          email: String(l.email || ''),
          company: l.company ? String(l.company) : null,
          source: String(l.source || 'Inbound Web'),
          stage: String(l.stage || 'qualified'),
          priority: String(l.priority || 'medium'),
          estimatedValue: Math.max(0, Number(l.estimatedValue || 0)),
          convertedCustomerId: l.convertedCustomerId ? Number(l.convertedCustomerId) : null,
          createdAt: l.createdAt ? String(l.createdAt) : null,
        }))
    : [];

  const customers = permissions.canViewCrm
    ? (Array.isArray(bundle?.customers) ? bundle!.customers : [])
        .filter((c) => belongsToActiveOrg(c, activeOrgId))
        .map((c: any) => ({
          id: Number(c.id),
          name: String(c.name || ''),
          company: c.company ? String(c.company) : null,
          status: String(c.status || 'active'),
          lifetimeValue: Math.max(0, Number(c.lifetimeValue || 0)),
          createdAt: c.createdAt ? String(c.createdAt) : null,
        }))
    : [];

  const members = permissions.canViewTeam
    ? (Array.isArray(bundle?.members) ? bundle!.members : [])
        .filter((m) => belongsToActiveOrg(m, activeOrgId))
        .map((m: any) => ({
          userId: Number(m.userId),
          fullName: String(m.fullName || m.email || `User #${m.userId}`),
          email: String(m.email || ''),
          role: String(m.role || 'member'),
        }))
    : [];

  const auditLogs = (Array.isArray(bundle?.auditLogs) ? bundle!.auditLogs : []).filter(
    (log: any) => {
      if (!belongsToActiveOrg(log, activeOrgId)) return false;
      const et = String(log?.entityType || '').toLowerCase();
      return ['campaign', 'marketing_segment', 'segment', 'email_template'].includes(et);
    }
  );

  return {
    campaigns,
    segments,
    emailTemplates,
    leads,
    customers,
    members,
    auditLogs,
  };
}

export function isValidMarketingDate(iso: string): boolean {
  if (!ISO_DATE_REGEX.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function normalizeMarketingDateIso(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const candidate = str.slice(0, 10);
    return isValidMarketingDate(candidate) ? candidate : null;
  }
  const ts = parseRecordTimestamp(str);
  return ts !== null ? new Date(ts).toISOString().slice(0, 10) : null;
}

export function normalizeCampaignStatus(raw: unknown): CampaignStatusId {
  const clean = String(raw || 'draft').trim().toLowerCase();
  if (CAMPAIGN_STATUSES.includes(clean as CampaignStatusId)) {
    return clean as CampaignStatusId;
  }
  return 'draft';
}

export function formatCampaignStatusLabel(status: string): string {
  switch (normalizeCampaignStatus(status)) {
    case 'draft':
      return 'Draft';
    case 'scheduled':
      return 'Scheduled';
    case 'running':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'paused':
      return 'Paused';
    case 'failed':
      return 'Failed';
  }
}

export function formatChannelLabel(channel: string): string {
  const clean = String(channel || '').trim().toLowerCase();
  switch (clean) {
    case 'email':
      return 'Email';
    case 'whatsapp':
      return 'WhatsApp';
    case 'sms':
      return 'SMS';
    case 'social':
    case 'social_media':
      return 'Social Media';
    case 'paid':
    case 'paid_ads':
      return 'Paid Ads';
    case 'organic':
      return 'Organic';
    case 'referral':
      return 'Referral';
    default:
      return clean ? clean.charAt(0).toUpperCase() + clean.slice(1).replace(/_/g, ' ') : 'Unspecified';
  }
}

export function formatObjectiveLabel(objective: string | null | undefined): string {
  const clean = String(objective || '').trim();
  if (!clean) return 'General Outreach';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function parseSafeJsonObject(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export function enrichCampaigns(
  data: ScopedMarketingData,
  todayIso = getTodayIsoDate()
): EnrichedCampaign[] {
  const memberMap = new Map<number, { fullName: string; email: string }>();
  for (const m of data.members) {
    if (m?.userId) memberMap.set(Number(m.userId), { fullName: m.fullName, email: m.email });
  }
  const segMap = new Map<number, string>();
  for (const s of data.segments) {
    if (s?.id) segMap.set(Number(s.id), String(s.name || ''));
  }

  return data.campaigns
    .filter((c) => c && c.id)
    .map((camp) => {
      const id = Number(camp.id);
      const status = normalizeCampaignStatus(camp.status);
      const channel = String(camp.channel || 'whatsapp').trim().toLowerCase() || 'whatsapp';
      const scheduledDateIso = normalizeMarketingDateIso(camp.scheduledAt);
      const createdDateIso = normalizeMarketingDateIso(camp.createdAt);
      const assignedToId = camp.assignedToId ? Number(camp.assignedToId) : null;
      const member = assignedToId ? memberMap.get(assignedToId) : null;
      const metadata = parseSafeJsonObject(camp.metadataJson);

      const metaSegId = metadata.segmentId ? Number(metadata.segmentId) : null;
      const segmentName =
        (metaSegId && segMap.get(metaSegId)) ||
        (metadata.segmentName ? String(metadata.segmentName) : null);

      const isActive = status === 'running';
      const isUpcoming = Boolean(
        scheduledDateIso &&
          scheduledDateIso >= todayIso &&
          !['completed', 'failed'].includes(status)
      );
      const isPastScheduled = Boolean(
        scheduledDateIso &&
          scheduledDateIso < todayIso &&
          ['draft', 'scheduled'].includes(status)
      );

      return {
        id,
        organizationId: camp.organizationId ? Number(camp.organizationId) : null,
        name: String(camp.name || `Campaign #${id}`),
        description: camp.description ? String(camp.description) : null,
        channel,
        objective: camp.objective ? String(camp.objective) : null,
        status,
        budget: Math.max(0, Number(camp.budget || 0)),
        scheduledAt: camp.scheduledAt ? String(camp.scheduledAt) : null,
        scheduledDateIso,
        assignedToId,
        ownerName: member
          ? member.fullName
          : assignedToId
            ? `Member #${assignedToId}`
            : 'Unassigned',
        ownerEmail: member?.email || null,
        conversions: Math.max(0, Math.floor(Number(camp.conversions || 0))),
        metadata,
        segmentId: metaSegId,
        segmentName,
        isActive,
        isUpcoming,
        isPastScheduled,
        createdDateIso,
        createdAt: camp.createdAt ? String(camp.createdAt) : null,
        updatedAt: camp.updatedAt ? String(camp.updatedAt) : null,
      };
    });
}

export function enrichSegments(data: ScopedMarketingData): EnrichedSegment[] {
  return data.segments
    .filter((s) => s && s.id)
    .map((seg) => {
      const filters = parseSafeJsonObject(seg.filtersJson);
      const entries = Object.entries(filters).filter(
        ([, val]) => val !== undefined && val !== null && String(val).trim() !== ''
      );
      const filterSummary =
        entries.length > 0
          ? entries.map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(' · ')
          : 'All contacts (no custom filter rules)';

      return {
        id: Number(seg.id),
        organizationId: seg.organizationId ? Number(seg.organizationId) : null,
        name: String(seg.name || `Segment #${seg.id}`),
        description: seg.description ? String(seg.description) : null,
        filters,
        filterSummary,
        estimatedSize: Math.max(0, Math.floor(Number(seg.estimatedSize || 0))),
        createdAt: seg.createdAt ? String(seg.createdAt) : null,
        updatedAt: seg.updatedAt ? String(seg.updatedAt) : null,
      };
    });
}

export function matchLeadSourceToChannel(source: string): string | null {
  const s = String(source || '').toLowerCase();
  if (s.includes('whatsapp')) return 'whatsapp';
  if (s.includes('email') || s.includes('newsletter')) return 'email';
  if (s.includes('sms') || s.includes('text')) return 'sms';
  return null;
}

export function buildCrmLeadSourceSummary(
  leads: ScopedMarketingData['leads']
): CrmLeadSourceMetric[] {
  const map = new Map<string, CrmLeadSourceMetric>();
  for (const lead of leads) {
    const source = String(lead.source || 'Inbound Web').trim() || 'Inbound Web';
    const existing = map.get(source) || {
      source,
      leadCount: 0,
      wonCount: 0,
      convertedCount: 0,
      totalEstimatedValue: 0,
      matchedChannel: matchLeadSourceToChannel(source),
    };
    existing.leadCount += 1;
    if (String(lead.stage || '').toLowerCase() === 'won') {
      existing.wonCount += 1;
    }
    if (lead.convertedCustomerId) {
      existing.convertedCount += 1;
    }
    existing.totalEstimatedValue += Math.max(0, Number(lead.estimatedValue || 0));
    map.set(source, existing);
  }
  return Array.from(map.values()).sort(
    (a, b) => b.leadCount - a.leadCount || a.source.localeCompare(b.source)
  );
}

export function buildChannelAnalytics(
  campaigns: readonly EnrichedCampaign[],
  leads: ScopedMarketingData['leads'],
  canViewLeads: boolean
): MarketingChannelMetric[] {
  const channels = new Set<string>(CAMPAIGN_CHANNELS);
  for (const c of campaigns) {
    if (c.channel) channels.add(c.channel);
  }
  const totalCampaigns = campaigns.length;

  const crmLeadCountsByChannel = new Map<string, number>();
  if (canViewLeads) {
    for (const l of leads) {
      const ch = matchLeadSourceToChannel(l.source);
      if (ch) {
        crmLeadCountsByChannel.set(ch, (crmLeadCountsByChannel.get(ch) || 0) + 1);
      }
    }
  }

  const rows: MarketingChannelMetric[] = [];
  for (const ch of channels) {
    const matching = campaigns.filter((c) => c.channel === ch);
    if (matching.length === 0 && !CAMPAIGN_CHANNELS.includes(ch as CampaignChannelId)) {
      continue;
    }
    rows.push({
      channel: ch,
      label: formatChannelLabel(ch),
      campaignCount: matching.length,
      activeCount: matching.filter((c) => c.status === 'running').length,
      scheduledCount: matching.filter((c) => c.status === 'scheduled').length,
      completedCount: matching.filter((c) => c.status === 'completed').length,
      totalBudget: matching.reduce((s, c) => s + c.budget, 0),
      totalConversions: matching.reduce((s, c) => s + c.conversions, 0),
      sharePct: totalCampaigns > 0 ? Math.round((matching.length / totalCampaigns) * 100) : 0,
      crmLeadCount: canViewLeads ? crmLeadCountsByChannel.get(ch) || 0 : null,
    });
  }

  return rows.sort((a, b) => b.campaignCount - a.campaignCount || b.totalBudget - a.totalBudget);
}

export function computeMarketingOverviewMetrics(params: {
  campaigns: readonly EnrichedCampaign[];
  segments: readonly EnrichedSegment[];
  emailTemplates: readonly any[];
  leads: ScopedMarketingData['leads'];
  canViewLeads: boolean;
  auditLogs: readonly any[];
  todayIso?: string;
}): MarketingOverviewMetrics {
  const todayIso = params.todayIso || getTodayIsoDate();
  const campaigns = params.campaigns;
  const segments = params.segments;

  const totalCampaigns = campaigns.length;
  const activeCampaigns = campaigns.filter((c) => c.status === 'running').length;
  const draftCampaigns = campaigns.filter((c) => c.status === 'draft').length;
  const scheduledCampaigns = campaigns.filter((c) => c.status === 'scheduled').length;
  const pausedCampaigns = campaigns.filter((c) => c.status === 'paused').length;
  const completedCampaigns = campaigns.filter((c) => c.status === 'completed').length;
  const failedCampaigns = campaigns.filter((c) => c.status === 'failed').length;
  const upcomingCampaigns = campaigns.filter((c) => c.isUpcoming).length;
  const totalBudget = campaigns.reduce((s, c) => s + c.budget, 0);
  const totalConversions = campaigns.reduce((s, c) => s + c.conversions, 0);
  const totalSegments = segments.length;
  const totalSegmentEstimatedReach = segments.reduce((s, seg) => s + seg.estimatedSize, 0);
  const campaignEmailTemplatesCount = params.emailTemplates.filter(
    (t) => String(t?.category || '').toLowerCase() === 'campaign'
  ).length;

  const statusDistribution = CAMPAIGN_STATUSES.map((status) => {
    const count = campaigns.filter((c) => c.status === status).length;
    return {
      status,
      label: formatCampaignStatusLabel(status),
      count,
      pct: totalCampaigns > 0 ? Math.round((count / totalCampaigns) * 100) : 0,
    };
  }).filter((row) => row.count > 0);

  const channelDistribution = buildChannelAnalytics(
    campaigns,
    params.leads,
    params.canViewLeads
  ).filter((row) => row.campaignCount > 0 || totalCampaigns === 0);

  const upcomingDeadlines = campaigns
    .filter((c) => c.scheduledDateIso && !['completed', 'failed'].includes(c.status))
    .map((c) => ({
      id: c.id,
      name: c.name,
      channel: c.channel,
      status: c.status,
      scheduledDateIso: c.scheduledDateIso!,
      scheduledAt: c.scheduledAt,
      budget: c.budget,
      isPastScheduled: c.isPastScheduled,
      isToday: c.scheduledDateIso === todayIso,
    }))
    .sort((a, b) => a.scheduledDateIso.localeCompare(b.scheduledDateIso))
    .slice(0, 10);

  const activityItems: MarketingOverviewMetrics['recentActivity'] = [];
  for (const log of params.auditLogs) {
    const et = String(log?.entityType || '').toLowerCase();
    let entityType: 'campaign' | 'segment' | 'email_template' = 'campaign';
    if (et.includes('segment')) entityType = 'segment';
    else if (et.includes('template')) entityType = 'email_template';

    const meta = parseSafeJsonObject(log?.metadataJson);
    const nameSuffix = meta?.name ? ` · ${meta.name}` : '';
    activityItems.push({
      id: `audit-${log.id}`,
      timestamp: log.createdAt ? String(log.createdAt) : null,
      title: `${String(log.action || 'MARKETING_EVENT').replace(/_/g, ' ')}${nameSuffix}`,
      subtitle: `${log.actorEmail || 'system'}`,
      entityType,
      entityId: log.entityId ? Number(log.entityId) : null,
    });
  }

  // Supplement with recently created campaigns/segments (since upsertCampaignWorkflow does not write auditLogs)
  for (const c of [...campaigns]
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    .slice(0, 6)) {
    activityItems.push({
      id: `camp-${c.id}`,
      timestamp: c.updatedAt || c.createdAt,
      title: `Campaign: ${c.name}`,
      subtitle: `${formatChannelLabel(c.channel)} · ${formatCampaignStatusLabel(c.status)}`,
      entityType: 'campaign',
      entityId: c.id,
    });
  }
  for (const s of [...segments]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 4)) {
    activityItems.push({
      id: `seg-${s.id}`,
      timestamp: s.createdAt,
      title: `Segment: ${s.name}`,
      subtitle: `Estimated size: ${s.estimatedSize.toLocaleString()} contacts`,
      entityType: 'segment',
      entityId: s.id,
    });
  }

  const recentActivity = activityItems
    .sort((a, b) => {
      const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
      const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
      return tb - ta;
    })
    .slice(0, 10);

  return {
    todayIso,
    totalCampaigns,
    activeCampaigns,
    draftCampaigns,
    scheduledCampaigns,
    pausedCampaigns,
    completedCampaigns,
    failedCampaigns,
    upcomingCampaigns,
    totalBudget,
    totalConversions,
    totalSegments,
    totalSegmentEstimatedReach,
    campaignEmailTemplatesCount,
    actualSpendSupported: false,
    directLeadAttributionSupported: false,
    conversionRateSupported: false,
    statusDistribution,
    channelDistribution,
    upcomingDeadlines,
    recentActivity,
  };
}

export function filterAndSortCampaigns(
  campaigns: readonly EnrichedCampaign[],
  filters: {
    search: string;
    status: string;
    channel: string;
    ownerId: string;
    dateFrom?: string;
    dateTo?: string;
    quickFilter: CampaignQuickFilter;
    sortKey: CampaignSortKey;
  }
): EnrichedCampaign[] {
  const q = filters.search.trim().toLowerCase();
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();

  const filtered = campaigns.filter((c) => {
    switch (filters.quickFilter) {
      case 'active':
        if (c.status !== 'running') return false;
        break;
      case 'upcoming':
        if (!c.isUpcoming) return false;
        break;
      case 'draft':
        if (c.status !== 'draft') return false;
        break;
      case 'completed':
        if (c.status !== 'completed') return false;
        break;
      case 'all':
      default:
        break;
    }

    if (filters.status !== 'all') {
      if (filters.status === 'upcoming') {
        if (!c.isUpcoming) return false;
      } else if (c.status !== filters.status) {
        return false;
      }
    }

    if (filters.channel !== 'all' && c.channel !== filters.channel) {
      return false;
    }

    if (filters.ownerId !== 'all') {
      if (filters.ownerId === 'unassigned') {
        if (c.assignedToId !== null) return false;
      } else if (String(c.assignedToId ?? '') !== String(filters.ownerId)) {
        return false;
      }
    }

    const effectiveDate = c.scheduledDateIso || c.createdDateIso;
    if (dateFrom && isValidMarketingDate(dateFrom)) {
      if (!effectiveDate || effectiveDate < dateFrom) return false;
    }
    if (dateTo && isValidMarketingDate(dateTo)) {
      if (!effectiveDate || effectiveDate > dateTo) return false;
    }

    if (q) {
      const hay = [
        c.name,
        c.description,
        c.channel,
        c.objective,
        c.ownerName,
        c.segmentName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sortKey) {
      case 'scheduled_asc':
        return (
          String(a.scheduledDateIso || '9999-12-31').localeCompare(
            String(b.scheduledDateIso || '9999-12-31')
          ) || a.name.localeCompare(b.name)
        );
      case 'budget_desc':
        return b.budget - a.budget || a.name.localeCompare(b.name);
      case 'conversions_desc':
        return b.conversions - a.conversions || b.budget - a.budget;
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'created_desc':
      default:
        return (
          String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || b.id - a.id
        );
    }
  });
}

export function filterSegments(
  segments: readonly EnrichedSegment[],
  search: string
): EnrichedSegment[] {
  const q = search.trim().toLowerCase();
  if (!q) return [...segments];
  return segments.filter((s) => {
    const hay = [s.name, s.description, s.filterSummary].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });
}

export function shiftCalendarMonth(yearMonth: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  const baseYear = match ? Number(match[1]) : Number(getTodayIsoDate().slice(0, 4));
  const baseMonthIdx = match ? Number(match[2]) - 1 : Number(getTodayIsoDate().slice(5, 7)) - 1;
  const dt = new Date(Date.UTC(baseYear, baseMonthIdx + deltaMonths, 1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function buildCampaignCalendarMonth(
  campaigns: readonly EnrichedCampaign[],
  yearMonth: string,
  todayIso = getTodayIsoDate()
): CampaignCalendarMonth {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  const year = match ? Number(match[1]) : Number(todayIso.slice(0, 4));
  const monthIdx = match ? Number(match[2]) - 1 : Number(todayIso.slice(5, 7)) - 1;

  const firstDay = new Date(Date.UTC(year, monthIdx, 1));
  const monthLabel = firstDay.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  // Start grid on Sunday
  const startOffset = firstDay.getUTCDay();
  const gridStart = new Date(Date.UTC(year, monthIdx, 1 - startOffset));

  const byDate = new Map<string, EnrichedCampaign[]>();
  const unscheduledCampaigns: EnrichedCampaign[] = [];
  for (const camp of campaigns) {
    if (!camp.scheduledDateIso) {
      unscheduledCampaigns.push(camp);
      continue;
    }
    const list = byDate.get(camp.scheduledDateIso) || [];
    list.push(camp);
    byDate.set(camp.scheduledDateIso, list);
  }

  const cells: CalendarDayCell[] = [];
  let scheduledCountInMonth = 0;

  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(gridStart.getTime() + i * 86400000);
    const isoDate = cellDate.toISOString().slice(0, 10);
    const inCurrentMonth =
      cellDate.getUTCFullYear() === year && cellDate.getUTCMonth() === monthIdx;
    const dayCampaigns = byDate.get(isoDate) || [];
    if (inCurrentMonth) {
      scheduledCountInMonth += dayCampaigns.length;
    }
    cells.push({
      isoDate,
      dayNumber: cellDate.getUTCDate(),
      inCurrentMonth,
      isToday: isoDate === todayIso,
      campaigns: dayCampaigns,
    });
  }

  return {
    yearMonth: `${year}-${String(monthIdx + 1).padStart(2, '0')}`,
    monthLabel,
    cells,
    scheduledCountInMonth,
    unscheduledCampaigns,
  };
}

export function validateCampaignDraft(draft: CampaignDraftInput): ValidationResult {
  const errors: Record<string, string> = {};
  const name = String(draft.name || '').trim();
  if (name.length < 2) {
    errors.name = 'Campaign name must be at least 2 characters.';
  } else if (name.length > 200) {
    errors.name = 'Campaign name cannot exceed 200 characters.';
  }

  const channel = String(draft.channel || 'whatsapp').trim().toLowerCase();
  if (!CAMPAIGN_CHANNELS.includes(channel as CampaignChannelId)) {
    errors.channel = 'Channel must be Email, WhatsApp, or SMS.';
  }

  const status = String(draft.status || 'draft').trim().toLowerCase();
  if (!CAMPAIGN_STATUSES.includes(status as CampaignStatusId)) {
    errors.status = 'Select a valid campaign status.';
  }

  if (draft.objective && String(draft.objective).trim().length > 200) {
    errors.objective = 'Objective cannot exceed 200 characters.';
  }

  if (draft.description && String(draft.description).trim().length > 2000) {
    errors.description = 'Description cannot exceed 2000 characters.';
  }

  if (draft.budget !== undefined && draft.budget !== '') {
    const num = Number(draft.budget);
    if (!Number.isFinite(num) || num < 0 || num > 999999999.99) {
      errors.budget = 'Budget must be a valid non-negative amount.';
    }
  }

  const scheduledAt = String(draft.scheduledAt || '').trim();
  if (scheduledAt) {
    if (ISO_DATE_REGEX.test(scheduledAt)) {
      if (!isValidMarketingDate(scheduledAt)) {
        errors.scheduledAt = 'Enter a valid schedule date (YYYY-MM-DD).';
      }
    } else {
      const ts = Date.parse(scheduledAt);
      if (Number.isNaN(ts)) {
        errors.scheduledAt = 'Enter a valid schedule date or timestamp.';
      }
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateSegmentDraft(draft: SegmentDraftInput): ValidationResult {
  const errors: Record<string, string> = {};
  const name = String(draft.name || '').trim();
  if (name.length < 2) {
    errors.name = 'Segment name must be at least 2 characters.';
  } else if (name.length > 200) {
    errors.name = 'Segment name cannot exceed 200 characters.';
  }

  if (draft.description && String(draft.description).trim().length > 2000) {
    errors.description = 'Description cannot exceed 2000 characters.';
  }

  if (draft.estimatedSize !== undefined && draft.estimatedSize !== '') {
    const size = Number(draft.estimatedSize);
    if (!Number.isFinite(size) || size < 0 || !Number.isInteger(size)) {
      errors.estimatedSize = 'Estimated audience size must be a whole number >= 0.';
    }
  }

  const filtersRaw = String(draft.filtersJson || '').trim();
  if (filtersRaw) {
    try {
      const parsed = JSON.parse(filtersRaw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.filtersJson = 'Filter rules must be a valid JSON object.';
      }
    } catch {
      errors.filtersJson = 'Filter rules must be valid JSON syntax.';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function buildCampaignsCsv(campaigns: readonly EnrichedCampaign[]): string {
  const headers = [
    'Campaign ID',
    'Campaign Name',
    'Channel',
    'Status',
    'Objective',
    'Budget',
    'Scheduled Date',
    'Audience Segment',
    'Owner',
    'Conversions',
    'Description',
    'Created Date',
  ];
  const rows = campaigns.map((c) => [
    c.id,
    c.name,
    formatChannelLabel(c.channel),
    formatCampaignStatusLabel(c.status),
    c.objective || '',
    c.budget.toFixed(2),
    c.scheduledDateIso || '',
    c.segmentName || '',
    c.ownerName,
    c.conversions,
    c.description || '',
    c.createdDateIso || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildSegmentsCsv(segments: readonly EnrichedSegment[]): string {
  const headers = [
    'Segment ID',
    'Segment Name',
    'Estimated Size',
    'Filter Rules',
    'Description',
    'Created Date',
  ];
  const rows = segments.map((s) => [
    s.id,
    s.name,
    s.estimatedSize,
    s.filterSummary,
    s.description || '',
    normalizeMarketingDateIso(s.createdAt) || '',
  ]);
  return buildCsvDocument(headers, rows);
}
