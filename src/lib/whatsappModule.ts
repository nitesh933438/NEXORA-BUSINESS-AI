import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';
import { parseRecordTimestamp } from './dashboardAnalytics.ts';

export type WhatsAppTabId = 'dashboard' | 'inbox' | 'templates' | 'config';

export type ConversationStatusId = 'open' | 'pending' | 'resolved';

export type ConversationSortKey =
  | 'last_activity_desc'
  | 'last_activity_asc'
  | 'messages_desc'
  | 'name_asc';

export type TemplateStatusId = 'approved' | 'pending' | 'rejected';

export const CONVERSATION_STATUSES: readonly ConversationStatusId[] = [
  'open',
  'pending',
  'resolved',
];

export const TEMPLATE_STATUSES: readonly TemplateStatusId[] = [
  'approved',
  'pending',
  'rejected',
];

export const WHATSAPP_TEXT_MAX_LENGTH = 4096;

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface WhatsAppPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewCrm: boolean;
  canViewLeads: boolean;
  canViewMarketing: boolean;
  canViewTeam: boolean;
  canViewNotifications: boolean;
  isManagementRole: boolean;
}

export interface SafeWhatsAppAccount {
  id: number;
  organizationId: number | null;
  phoneNumberId: string | null;
  wabaId: string | null;
  status: 'pending' | 'connected' | 'disconnected' | string;
  healthStatus: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface WhatsAppCustomerSummary {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  status: string;
}

export interface WhatsAppLeadSummary {
  id: number;
  title: string;
  contactName: string;
  email: string;
  phone: string | null;
  company: string | null;
  stage: string;
  source: string;
}

export interface EnrichedWhatsAppMessage {
  id: number;
  conversationId: number;
  senderRole: string;
  direction: 'inbound' | 'outbound';
  senderLabel: string;
  senderId: number | null;
  content: string;
  messageType: string;
  providerMessageId: string | null;
  metadata: Record<string, any>;
  createdAt: string | null;
  createdTimestamp: number;
}

export interface EnrichedConversation {
  id: number;
  organizationId: number | null;
  customerId: number | null;
  leadId: number | null;
  channel: string;
  status: ConversationStatusId;
  assignedToId: number | null;
  assignedToName: string | null;
  customer: WhatsAppCustomerSummary | null;
  lead: WhatsAppLeadSummary | null;
  contactName: string;
  contactPhone: string | null;
  contactCompany: string | null;
  consentStatus: 'opt_in' | 'opt_out' | null;
  phoneLookupCustomers: WhatsAppCustomerSummary[];
  phoneLookupLeads: WhatsAppLeadSummary[];
  messageCount: number;
  inboundCount: number;
  outboundCount: number;
  lastMessagePreview: string | null;
  lastMessageSenderRole: string | null;
  lastMessageAt: string | null;
  lastActivityTimestamp: number;
  lastActivityDateIso: string | null;
  awaitingReply: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TemplateComponentSummary {
  headerText: string | null;
  bodyText: string | null;
  footerText: string | null;
  buttons: string[];
  variables: string[];
  rawComponents: any[];
}

export interface EnrichedWhatsAppTemplate {
  id: number;
  whatsappAccountId: number;
  templateName: string;
  category: string;
  language: string;
  status: TemplateStatusId | string;
  components: TemplateComponentSummary;
  previewText: string;
  variables: string[];
  isAccountConnected: boolean;
  createdAt: string | null;
}

export interface ScopedWhatsAppData {
  accounts: SafeWhatsAppAccount[];
  conversations: any[];
  messages: any[];
  templates: any[];
  consents: any[];
  customers: WhatsAppCustomerSummary[];
  leads: WhatsAppLeadSummary[];
  campaigns: any[];
  members: Array<{
    userId: number;
    fullName: string;
    email: string;
    role: string;
  }>;
  auditLogs: any[];
}

export interface MessageActivityBucket {
  dateIso: string;
  label: string;
  inbound: number;
  outbound: number;
  total: number;
}

export interface WhatsAppDashboardMetrics {
  totalConversations: number;
  openConversations: number;
  pendingConversations: number;
  resolvedConversations: number;
  awaitingReplyConversations: number;
  totalMessages: number;
  sentMessages: number;
  receivedMessages: number;
  totalTemplates: number;
  approvedTemplates: number;
  pendingTemplates: number;
  rejectedTemplates: number;
  whatsappCampaignsCount: number;
  statusDistribution: Array<{
    status: ConversationStatusId;
    label: string;
    count: number;
    pct: number;
  }>;
  messageActivityTrend: MessageActivityBucket[];
  recentConversations: EnrichedConversation[];
  recentMessages: EnrichedWhatsAppMessage[];
  templateUsageSupported: false;
  readReceiptBooleanSupported: false;
  liveDeliveryEventsExposed: false;
  directCampaignAttributionSupported: false;
}

export interface ConversationFilterCriteria {
  search?: string;
  status?: 'all' | ConversationStatusId;
  awaitingReplyOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: ConversationSortKey;
}

export interface TemplateFilterCriteria {
  search?: string;
  category?: string;
  status?: string;
  language?: string;
}

export interface ConversationSendReadiness {
  ready: boolean;
  reasonCode:
    | 'READY'
    | 'PERMISSION_DENIED'
    | 'NO_CONVERSATION'
    | 'MISSING_CUSTOMER_LINK'
    | 'MISSING_CUSTOMER_PHONE'
    | 'ACCOUNT_NOT_CONFIGURED';
  message: string | null;
}

function safeParseJson<T = any>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toIsoString(raw: unknown): string | null {
  const ts = parseRecordTimestamp(raw);
  if (ts === null) return null;
  return new Date(ts).toISOString();
}

function toUtcDateIso(raw: unknown): string | null {
  const ts = parseRecordTimestamp(raw);
  if (ts === null) return null;
  return new Date(ts).toISOString().slice(0, 10);
}

function normalizePhoneDigits(phone: unknown): string {
  if (typeof phone !== 'string' && typeof phone !== 'number') return '';
  return String(phone).replace(/\D+/g, '');
}

function belongsToActiveOrg(row: any, activeOrgId: number | null): boolean {
  if (!row || typeof row !== 'object') return false;
  if (!activeOrgId) return true;
  if (row.organizationId !== undefined && row.organizationId !== null) {
    return Number(row.organizationId) === Number(activeOrgId);
  }
  if (row.organization_id !== undefined && row.organization_id !== null) {
    return Number(row.organization_id) === Number(activeOrgId);
  }
  return true;
}

function normalizePermissionEntry(
  permissions: readonly any[],
  role: RoleType,
  moduleKey: string
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  const match = permissions.find(
    (p) =>
      p &&
      String(p.moduleKey || '').toLowerCase() === moduleKey &&
      (!p.role || String(p.role).toLowerCase() === role)
  );
  if (match) {
    return {
      canView: match.canView === true,
      canCreate: match.canCreate === true,
      canEdit: match.canEdit === true,
      canDelete: match.canDelete === true,
    };
  }

  if (role === 'owner') {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }

  // Fail closed when permission rows are absent for non-owners.
  return { canView: false, canCreate: false, canEdit: false, canDelete: false };
}

export function resolveWhatsAppPermissions(
  effectiveRole: RoleType,
  permissions: readonly any[] | undefined | null
): WhatsAppPermissions {
  const list = Array.isArray(permissions) ? permissions : [];
  if (list.length === 0 && effectiveRole !== 'owner') {
    return {
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canViewCrm: false,
      canViewLeads: false,
      canViewMarketing: false,
      canViewTeam: false,
      canViewNotifications: false,
      isManagementRole: false,
    };
  }

  const wa = normalizePermissionEntry(list, effectiveRole, 'whatsapp');
  const crm = normalizePermissionEntry(list, effectiveRole, 'crm');
  const leads = normalizePermissionEntry(list, effectiveRole, 'leads');
  const marketing = normalizePermissionEntry(list, effectiveRole, 'marketing-campaigns');
  const team = normalizePermissionEntry(list, effectiveRole, 'team');
  const notifications = normalizePermissionEntry(list, effectiveRole, 'notifications');

  return {
    canView: wa.canView,
    canCreate: wa.canCreate,
    canEdit: wa.canEdit,
    canDelete: wa.canDelete,
    canViewCrm: crm.canView,
    canViewLeads: leads.canView,
    canViewMarketing: marketing.canView,
    canViewTeam: team.canView,
    canViewNotifications: notifications.canView,
    isManagementRole:
      effectiveRole === 'owner' || effectiveRole === 'admin' || effectiveRole === 'manager',
  };
}

export function sanitizeWhatsAppAccount(raw: any): SafeWhatsAppAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isFinite(id) || id <= 0) return null;
  return {
    id,
    organizationId:
      raw.organizationId !== undefined && raw.organizationId !== null
        ? Number(raw.organizationId)
        : null,
    phoneNumberId: raw.phoneNumberId ? String(raw.phoneNumberId) : null,
    wabaId: raw.wabaId ? String(raw.wabaId) : null,
    status: String(raw.status || 'pending').toLowerCase(),
    healthStatus: String(raw.healthStatus || 'unknown').toLowerCase(),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

export function unwrapBundleTemplateRow(row: any): {
  template: any;
  account: any;
} | null {
  if (!row || typeof row !== 'object') return null;
  if (row.whatsapp_templates && typeof row.whatsapp_templates === 'object') {
    return {
      template: row.whatsapp_templates,
      account: row.whatsapp_accounts || null,
    };
  }
  return {
    template: row,
    account: row.account || null,
  };
}

export function unwrapBundleMessageRow(row: any): {
  message: any;
  conversation: any;
} | null {
  if (!row || typeof row !== 'object') return null;
  if (row.conversation_messages && typeof row.conversation_messages === 'object') {
    return {
      message: row.conversation_messages,
      conversation: row.conversations || null,
    };
  }
  return {
    message: row,
    conversation: row.conversation || null,
  };
}

export function scopeWhatsAppData(
  bundle: WorkspaceBundle | null | undefined,
  activeOrgId: number | null,
  permissions: WhatsAppPermissions
): ScopedWhatsAppData {
  if (!bundle || !permissions.canView) {
    return {
      accounts: [],
      conversations: [],
      messages: [],
      templates: [],
      consents: [],
      customers: [],
      leads: [],
      campaigns: [],
      members: [],
      auditLogs: [],
    };
  }

  const accounts = (Array.isArray(bundle.whatsappAccounts) ? bundle.whatsappAccounts : [])
    .filter((acc) => belongsToActiveOrg(acc, activeOrgId))
    .map(sanitizeWhatsAppAccount)
    .filter((acc): acc is SafeWhatsAppAccount => acc !== null);

  const accountIds = new Set(accounts.map((a) => a.id));

  const conversations = (Array.isArray(bundle.conversations) ? bundle.conversations : [])
    .filter((conv) => belongsToActiveOrg(conv, activeOrgId))
    .filter((conv) => !conv.channel || String(conv.channel).toLowerCase() === 'whatsapp')
    .map((conv) => ({
      ...conv,
      customerId: permissions.canViewCrm ? conv.customerId ?? null : null,
      leadId: permissions.canViewLeads ? conv.leadId ?? null : null,
    }));

  const convIds = new Set(conversations.map((c) => Number(c.id)));

  const messages = (Array.isArray(bundle.messages) ? bundle.messages : [])
    .map(unwrapBundleMessageRow)
    .filter((item): item is { message: any; conversation: any } => item !== null)
    .filter(({ message, conversation }) => {
      if (conversation && !belongsToActiveOrg(conversation, activeOrgId)) return false;
      const cid = Number(message.conversationId);
      return convIds.size === 0 ? true : convIds.has(cid);
    })
    .map(({ message }) => message);

  const templates = (Array.isArray(bundle.whatsappTemplates) ? bundle.whatsappTemplates : [])
    .map(unwrapBundleTemplateRow)
    .filter((item): item is { template: any; account: any } => item !== null)
    .filter(({ template, account }) => {
      if (account && !belongsToActiveOrg(account, activeOrgId)) return false;
      if (accountIds.size > 0 && template.whatsappAccountId !== undefined) {
        return accountIds.has(Number(template.whatsappAccountId));
      }
      return true;
    })
    .map(({ template, account }) => ({
      template,
      account: account ? sanitizeWhatsAppAccount(account) : null,
    }));

  const consents = (Array.isArray(bundle.contactConsents) ? bundle.contactConsents : [])
    .filter((c) => belongsToActiveOrg(c, activeOrgId))
    .filter((c) => String(c.channel || '').toLowerCase() === 'whatsapp')
    .filter((c) => {
      if (c.customerId && !permissions.canViewCrm) return false;
      if (c.leadId && !permissions.canViewLeads) return false;
      return Boolean((c.customerId && permissions.canViewCrm) || (c.leadId && permissions.canViewLeads));
    });

  const customers: WhatsAppCustomerSummary[] = permissions.canViewCrm
    ? (Array.isArray(bundle.customers) ? bundle.customers : [])
        .filter((c) => belongsToActiveOrg(c, activeOrgId))
        .map((c) => ({
          id: Number(c.id),
          name: String(c.name || `Customer #${c.id}`),
          email: String(c.email || ''),
          phone: c.phone ? String(c.phone) : null,
          company: c.company ? String(c.company) : null,
          status: String(c.status || 'active'),
        }))
    : [];

  const leads: WhatsAppLeadSummary[] = permissions.canViewLeads
    ? (Array.isArray(bundle.leads) ? bundle.leads : [])
        .filter((l) => belongsToActiveOrg(l, activeOrgId))
        .map((l) => ({
          id: Number(l.id),
          title: String(l.title || l.contactName || `Lead #${l.id}`),
          contactName: String(l.contactName || l.title || `Lead #${l.id}`),
          email: String(l.email || ''),
          phone: l.phone ? String(l.phone) : null,
          company: l.company ? String(l.company) : null,
          stage: String(l.stage || 'new'),
          source: String(l.source || ''),
        }))
    : [];

  const campaigns = permissions.canViewMarketing
    ? (Array.isArray(bundle.campaigns) ? bundle.campaigns : [])
        .filter((c) => belongsToActiveOrg(c, activeOrgId))
        .filter((c) => String(c.channel || '').toLowerCase() === 'whatsapp')
    : [];

  const members = permissions.canViewTeam
    ? (Array.isArray(bundle.members) ? bundle.members : [])
        .filter((m) => belongsToActiveOrg(m, activeOrgId))
        .map((m) => ({
          userId: Number(m.userId ?? m.id),
          fullName: String(m.fullName || m.email || `Member #${m.userId ?? m.id}`),
          email: String(m.email || ''),
          role: String(m.role || 'employee'),
        }))
    : [];

  const auditLogs = (Array.isArray(bundle.auditLogs) ? bundle.auditLogs : []).filter((log) => {
    if (!belongsToActiveOrg(log, activeOrgId)) return false;
    const et = String(log?.entityType || '').toLowerCase();
    const action = String(log?.action || '').toLowerCase();
    return (
      et.includes('whatsapp') ||
      et.includes('conversation') ||
      et === 'contact_consent' ||
      action.includes('whatsapp')
    );
  });

  return {
    accounts,
    conversations,
    messages,
    templates,
    consents,
    customers,
    leads,
    campaigns,
    members,
    auditLogs,
  };
}

export function normalizeConversationStatus(raw: unknown): ConversationStatusId {
  const s = String(raw || 'open').toLowerCase().trim();
  if (s === 'pending' || s === 'resolved') return s;
  return 'open';
}

export function formatConversationStatusLabel(status: string): string {
  const s = String(status || 'open').toLowerCase();
  if (s === 'pending') return 'Pending';
  if (s === 'resolved') return 'Resolved';
  return 'Open';
}

export function formatTemplateStatusLabel(status: string): string {
  const s = String(status || 'pending').toLowerCase();
  if (s === 'approved') return 'Approved';
  if (s === 'rejected') return 'Rejected';
  return 'Pending';
}

export function formatConsentLabel(consent: 'opt_in' | 'opt_out' | null): string {
  if (consent === 'opt_in') return 'Opted In';
  if (consent === 'opt_out') return 'Opted Out';
  return 'Consent Not Recorded';
}

export function isOutboundSenderRole(senderRole: unknown): boolean {
  const role = String(senderRole || '').toLowerCase().trim();
  return role === 'agent' || role === 'employee' || role === 'system';
}

export function enrichMessages(
  rawMessages: readonly any[],
  customerName?: string | null,
  members: ReadonlyArray<{ userId: number; fullName: string; email: string }> = []
): EnrichedWhatsAppMessage[] {
  const memberById = new Map<number, string>();
  for (const m of members) {
    if (Number.isFinite(m.userId)) {
      memberById.set(m.userId, m.fullName);
    }
  }

  return rawMessages
    .map(unwrapBundleMessageRow)
    .filter((item): item is { message: any; conversation: any } => item !== null)
    .map(({ message }) => {
      const senderRole = String(message.senderRole || 'customer').toLowerCase();
      const outbound = isOutboundSenderRole(senderRole);
      const senderId =
        message.senderId !== undefined && message.senderId !== null
          ? Number(message.senderId)
          : null;
      const createdTimestamp = parseRecordTimestamp(message.createdAt) ?? 0;

      let senderLabel = customerName || 'Customer';
      if (outbound) {
        if (senderId && memberById.has(senderId)) {
          senderLabel = memberById.get(senderId)!;
        } else if (senderRole === 'system') {
          senderLabel = 'System';
        } else {
          senderLabel = 'Team Agent';
        }
      }

      return {
        id: Number(message.id),
        conversationId: Number(message.conversationId),
        senderRole,
        direction: outbound ? ('outbound' as const) : ('inbound' as const),
        senderLabel,
        senderId,
        content: String(message.content ?? ''),
        messageType: String(message.messageType || 'text').toLowerCase(),
        providerMessageId: message.providerMessageId ? String(message.providerMessageId) : null,
        metadata: safeParseJson<Record<string, any>>(message.metadataJson, {}),
        createdAt: toIsoString(message.createdAt),
        createdTimestamp,
      };
    })
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp || a.id - b.id);
}

export function enrichConversations(
  scoped: ScopedWhatsAppData
): EnrichedConversation[] {
  const customerById = new Map<number, WhatsAppCustomerSummary>();
  for (const c of scoped.customers) customerById.set(c.id, c);

  const leadById = new Map<number, WhatsAppLeadSummary>();
  for (const l of scoped.leads) leadById.set(l.id, l);

  const memberById = new Map<number, string>();
  for (const m of scoped.members) memberById.set(m.userId, m.fullName);

  const messagesByConv = new Map<number, EnrichedWhatsAppMessage[]>();
  const allMsgs = enrichMessages(scoped.messages, null, scoped.members);
  for (const msg of allMsgs) {
    const list = messagesByConv.get(msg.conversationId) || [];
    list.push(msg);
    messagesByConv.set(msg.conversationId, list);
  }

  return scoped.conversations
    .map((conv) => {
      const id = Number(conv.id);
      const customerId =
        conv.customerId !== undefined && conv.customerId !== null
          ? Number(conv.customerId)
          : null;
      const leadId =
        conv.leadId !== undefined && conv.leadId !== null ? Number(conv.leadId) : null;
      const assignedToId =
        conv.assignedToId !== undefined && conv.assignedToId !== null
          ? Number(conv.assignedToId)
          : null;

      const customer = customerId ? customerById.get(customerId) || null : null;
      const lead = leadId ? leadById.get(leadId) || null : null;
      const assignedToName = assignedToId ? memberById.get(assignedToId) || `Member #${assignedToId}` : null;

      const contactName =
        customer?.name ||
        lead?.contactName ||
        lead?.title ||
        (customerId
          ? `Customer #${customerId}`
          : leadId
          ? `Lead #${leadId}`
          : `Conversation #${id}`);

      const contactPhone = customer?.phone || lead?.phone || null;
      const contactCompany = customer?.company || lead?.company || null;

      const consentRow = scoped.consents.find(
        (c) =>
          (customerId && Number(c.customerId) === customerId) ||
          (leadId && Number(c.leadId) === leadId)
      );
      const consentStatus: 'opt_in' | 'opt_out' | null =
        consentRow?.status === 'opt_in' || consentRow?.status === 'opt_out'
          ? consentRow.status
          : null;

      // Phone-number matching strictly as a non-persisted lookup helper
      const digits = normalizePhoneDigits(contactPhone);
      const phoneLookupCustomers =
        digits.length >= 6
          ? scoped.customers.filter(
              (c) => c.id !== customerId && normalizePhoneDigits(c.phone) === digits
            )
          : [];
      const phoneLookupLeads =
        digits.length >= 6
          ? scoped.leads.filter(
              (l) => l.id !== leadId && normalizePhoneDigits(l.phone) === digits
            )
          : [];

      const threadMsgs = messagesByConv.get(id) || [];
      const inboundCount = threadMsgs.filter((m) => m.direction === 'inbound').length;
      const outboundCount = threadMsgs.filter((m) => m.direction === 'outbound').length;
      const lastMsg = threadMsgs.length > 0 ? threadMsgs[threadMsgs.length - 1] : null;
      const status = normalizeConversationStatus(conv.status);

      const lastActivityTimestamp =
        Math.max(
          parseRecordTimestamp(conv.lastMessageAt) ?? 0,
          lastMsg?.createdTimestamp ?? 0,
          parseRecordTimestamp(conv.createdAt) ?? 0
        ) || 0;

      const lastMessageAt =
        toIsoString(conv.lastMessageAt) || lastMsg?.createdAt || toIsoString(conv.createdAt);

      return {
        id,
        organizationId:
          conv.organizationId !== undefined && conv.organizationId !== null
            ? Number(conv.organizationId)
            : null,
        customerId,
        leadId,
        channel: String(conv.channel || 'whatsapp').toLowerCase(),
        status,
        assignedToId,
        assignedToName,
        customer,
        lead,
        contactName,
        contactPhone,
        contactCompany,
        consentStatus,
        phoneLookupCustomers,
        phoneLookupLeads,
        messageCount: threadMsgs.length,
        inboundCount,
        outboundCount,
        lastMessagePreview: lastMsg?.content || null,
        lastMessageSenderRole: lastMsg?.senderRole || null,
        lastMessageAt,
        lastActivityTimestamp,
        lastActivityDateIso: lastMessageAt ? toUtcDateIso(lastMessageAt) : null,
        awaitingReply: Boolean(lastMsg && lastMsg.direction === 'inbound' && status !== 'resolved'),
        createdAt: toIsoString(conv.createdAt),
        updatedAt: toIsoString(conv.updatedAt),
      };
    })
    .sort((a, b) => b.lastActivityTimestamp - a.lastActivityTimestamp || b.id - a.id);
}

export function extractTemplateVariables(text: string): string[] {
  if (!text) return [];
  const matches = new Set<string>();
  const regex = /\{\{\s*([^}]+?)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) matches.add(`{{${match[1].trim()}}}`);
  }
  return Array.from(matches);
}

export function parseTemplateComponents(rawJson: unknown): TemplateComponentSummary {
  const parsed = safeParseJson<any>(rawJson, []);
  const rawComponents = Array.isArray(parsed) ? parsed : [];

  let headerText: string | null = null;
  let bodyText: string | null = null;
  let footerText: string | null = null;
  const buttons: string[] = [];

  for (const comp of rawComponents) {
    if (!comp || typeof comp !== 'object') continue;
    const type = String(comp.type || '').toUpperCase();
    if (type === 'HEADER' && comp.text) {
      headerText = String(comp.text);
    } else if (type === 'BODY' && comp.text) {
      bodyText = String(comp.text);
    } else if (type === 'FOOTER' && comp.text) {
      footerText = String(comp.text);
    } else if (type === 'BUTTONS' && Array.isArray(comp.buttons)) {
      for (const btn of comp.buttons) {
        if (btn?.text) buttons.push(String(btn.text));
      }
    } else if (!bodyText && typeof comp.text === 'string') {
      bodyText = comp.text;
    }
  }

  const combined = [headerText, bodyText, footerText].filter(Boolean).join('\n');
  const variables = extractTemplateVariables(combined);

  return {
    headerText,
    bodyText,
    footerText,
    buttons,
    variables,
    rawComponents,
  };
}

export function enrichWhatsAppTemplates(
  scoped: ScopedWhatsAppData
): EnrichedWhatsAppTemplate[] {
  const accountById = new Map<number, SafeWhatsAppAccount>();
  for (const acc of scoped.accounts) {
    accountById.set(acc.id, acc);
  }

  return scoped.templates
    .map((entry: any) => {
      const tpl = entry?.template || entry;
      const joinedAccount = entry?.account ? sanitizeWhatsAppAccount(entry.account) : null;
      if (!tpl || typeof tpl !== 'object') return null;

      const whatsappAccountId = Number(tpl.whatsappAccountId || joinedAccount?.id || 0);
      const account = joinedAccount || accountById.get(whatsappAccountId) || null;
      const components = parseTemplateComponents(tpl.componentsJson);
      const previewParts = [
        components.headerText,
        components.bodyText,
        components.footerText,
      ].filter(Boolean);

      return {
        id: Number(tpl.id),
        whatsappAccountId,
        templateName: String(tpl.templateName || `template_${tpl.id}`),
        category: String(tpl.category || 'UTILITY').toUpperCase(),
        language: String(tpl.language || 'en_US'),
        status: String(tpl.status || 'pending').toLowerCase(),
        components,
        previewText: previewParts.join('\n\n') || 'No body text stored in componentsJson.',
        variables: components.variables,
        isAccountConnected: account?.status === 'connected',
        createdAt: toIsoString(tpl.createdAt),
      };
    })
    .filter((t): t is EnrichedWhatsAppTemplate => t !== null)
    .sort((a, b) => a.templateName.localeCompare(b.templateName));
}

export function computeWhatsAppDashboardMetrics(
  conversations: readonly EnrichedConversation[],
  messages: readonly EnrichedWhatsAppMessage[],
  templates: readonly EnrichedWhatsAppTemplate[],
  whatsappCampaignsCount: number
): WhatsAppDashboardMetrics {
  const totalConversations = conversations.length;
  const openConversations = conversations.filter((c) => c.status === 'open').length;
  const pendingConversations = conversations.filter((c) => c.status === 'pending').length;
  const resolvedConversations = conversations.filter((c) => c.status === 'resolved').length;
  const awaitingReplyConversations = conversations.filter((c) => c.awaitingReply).length;

  const sentMessages = messages.filter((m) => m.direction === 'outbound').length;
  const receivedMessages = messages.filter((m) => m.direction === 'inbound').length;
  const totalMessages = messages.length;

  const approvedTemplates = templates.filter((t) => t.status === 'approved').length;
  const pendingTemplates = templates.filter((t) => t.status === 'pending').length;
  const rejectedTemplates = templates.filter((t) => t.status === 'rejected').length;

  const statusDistribution = CONVERSATION_STATUSES.map((status) => {
    const count =
      status === 'open'
        ? openConversations
        : status === 'pending'
        ? pendingConversations
        : resolvedConversations;
    return {
      status,
      label: formatConversationStatusLabel(status),
      count,
      pct: totalConversations > 0 ? Math.round((count / totalConversations) * 100) : 0,
    };
  });

  // Daily trend computed only from real timestamped messages
  const dayMap = new Map<string, { inbound: number; outbound: number }>();
  for (const msg of messages) {
    const dayIso = toUtcDateIso(msg.createdAt);
    if (!dayIso) continue;
    const entry = dayMap.get(dayIso) || { inbound: 0, outbound: 0 };
    if (msg.direction === 'inbound') entry.inbound += 1;
    else entry.outbound += 1;
    dayMap.set(dayIso, entry);
  }

  const messageActivityTrend: MessageActivityBucket[] = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([dateIso, counts]) => ({
      dateIso,
      label: dateIso.slice(5),
      inbound: counts.inbound,
      outbound: counts.outbound,
      total: counts.inbound + counts.outbound,
    }));

  return {
    totalConversations,
    openConversations,
    pendingConversations,
    resolvedConversations,
    awaitingReplyConversations,
    totalMessages,
    sentMessages,
    receivedMessages,
    totalTemplates: templates.length,
    approvedTemplates,
    pendingTemplates,
    rejectedTemplates,
    whatsappCampaignsCount,
    statusDistribution,
    messageActivityTrend,
    recentConversations: conversations.slice(0, 5),
    recentMessages: [...messages]
      .sort((a, b) => b.createdTimestamp - a.createdTimestamp || b.id - a.id)
      .slice(0, 6),
    templateUsageSupported: false,
    readReceiptBooleanSupported: false,
    liveDeliveryEventsExposed: false,
    directCampaignAttributionSupported: false,
  };
}

export function filterAndSortConversations(
  conversations: readonly EnrichedConversation[],
  messages: readonly EnrichedWhatsAppMessage[],
  criteria: ConversationFilterCriteria
): EnrichedConversation[] {
  const q = (criteria.search || '').trim().toLowerCase();
  const qDigits = normalizePhoneDigits(q);
  const statusFilter = criteria.status || 'all';
  const awaitingOnly = Boolean(criteria.awaitingReplyOnly);
  const dateFrom =
    criteria.dateFrom && ISO_DATE_REGEX.test(criteria.dateFrom) ? criteria.dateFrom : null;
  const dateTo =
    criteria.dateTo && ISO_DATE_REGEX.test(criteria.dateTo) ? criteria.dateTo : null;

  const msgContentByConv = new Map<number, string>();
  if (q) {
    for (const msg of messages) {
      const prev = msgContentByConv.get(msg.conversationId) || '';
      msgContentByConv.set(msg.conversationId, `${prev} ${msg.content.toLowerCase()}`);
    }
  }

  const filtered = conversations.filter((conv) => {
    if (statusFilter !== 'all' && conv.status !== statusFilter) return false;
    if (awaitingOnly && !conv.awaitingReply) return false;

    if (dateFrom || dateTo) {
      const d = conv.lastActivityDateIso;
      if (!d) return false;
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
    }

    if (q) {
      const hay = [
        `#${conv.id}`,
        conv.contactName,
        conv.contactPhone || '',
        conv.contactCompany || '',
        conv.customer?.email || '',
        conv.lead?.email || '',
        conv.status,
        conv.lastMessagePreview || '',
        msgContentByConv.get(conv.id) || '',
      ]
        .join(' ')
        .toLowerCase();

      const phoneDigits = normalizePhoneDigits(conv.contactPhone);
      const digitMatch = qDigits.length >= 3 && phoneDigits.includes(qDigits);
      if (!hay.includes(q) && !digitMatch) return false;
    }

    return true;
  });

  const sortBy = criteria.sortBy || 'last_activity_desc';
  return [...filtered].sort((a, b) => {
    if (sortBy === 'last_activity_asc') {
      return a.lastActivityTimestamp - b.lastActivityTimestamp || a.id - b.id;
    }
    if (sortBy === 'messages_desc') {
      return b.messageCount - a.messageCount || b.lastActivityTimestamp - a.lastActivityTimestamp;
    }
    if (sortBy === 'name_asc') {
      return a.contactName.localeCompare(b.contactName) || b.id - a.id;
    }
    return b.lastActivityTimestamp - a.lastActivityTimestamp || b.id - a.id;
  });
}

export function filterWhatsAppTemplates(
  templates: readonly EnrichedWhatsAppTemplate[],
  criteria: TemplateFilterCriteria
): EnrichedWhatsAppTemplate[] {
  const q = (criteria.search || '').trim().toLowerCase();
  const category = (criteria.category || 'all').toUpperCase();
  const status = (criteria.status || 'all').toLowerCase();
  const language = (criteria.language || 'all').toLowerCase();

  return templates.filter((tpl) => {
    if (category !== 'ALL' && tpl.category.toUpperCase() !== category) return false;
    if (status !== 'all' && tpl.status.toLowerCase() !== status) return false;
    if (language !== 'all' && tpl.language.toLowerCase() !== language) return false;
    if (q) {
      const hay = [
        tpl.templateName,
        tpl.category,
        tpl.language,
        tpl.status,
        tpl.previewText,
        tpl.variables.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getConversationSendReadiness(
  conversation: EnrichedConversation | null,
  account: SafeWhatsAppAccount | null,
  permissions: WhatsAppPermissions
): ConversationSendReadiness {
  if (!permissions.canEdit) {
    return {
      ready: false,
      reasonCode: 'PERMISSION_DENIED',
      message: 'Your role does not have whatsapp:edit permission to send WhatsApp replies.',
    };
  }
  if (!conversation) {
    return {
      ready: false,
      reasonCode: 'NO_CONVERSATION',
      message: 'Select a conversation to compose a reply.',
    };
  }
  if (!conversation.customerId) {
    return {
      ready: false,
      reasonCode: 'MISSING_CUSTOMER_LINK',
      message:
        'Backend message sending requires this conversation to be linked to a CRM Customer record with a phone number.',
    };
  }
  if (!conversation.customer?.phone) {
    return {
      ready: false,
      reasonCode: 'MISSING_CUSTOMER_PHONE',
      message:
        'The linked CRM Customer does not have a WhatsApp phone number recorded. Add a phone number in CRM first.',
    };
  }
  if (!account || !account.phoneNumberId || account.status !== 'connected') {
    return {
      ready: false,
      reasonCode: 'ACCOUNT_NOT_CONFIGURED',
      message:
        'Meta WhatsApp Cloud API credentials are not connected yet. Sending requires an active Phone Number ID and Access Token in API Configuration.',
    };
  }
  return { ready: true, reasonCode: 'READY', message: null };
}

export function validateWhatsAppReply(
  content: string,
  readiness: ConversationSendReadiness
): { valid: boolean; trimmed: string; error: string | null } {
  if (!readiness.ready) {
    return {
      valid: false,
      trimmed: content.trim(),
      error: readiness.message || 'Sending is unavailable for this conversation.',
    };
  }
  const trimmed = content.trim();
  if (!trimmed) {
    return { valid: false, trimmed, error: 'Message text is required.' };
  }
  if (trimmed.length > WHATSAPP_TEXT_MAX_LENGTH) {
    return {
      valid: false,
      trimmed,
      error: `WhatsApp text messages cannot exceed ${WHATSAPP_TEXT_MAX_LENGTH} characters.`,
    };
  }
  return { valid: true, trimmed, error: null };
}

export function validateWhatsAppConfigDraft(draft: {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  webhookVerificationToken: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!draft.phoneNumberId.trim()) {
    errors.phoneNumberId = 'Phone Number ID is required.';
  }
  if (!draft.wabaId.trim()) {
    errors.wabaId = 'Business Account ID (WABA ID) is required.';
  }
  if (!draft.accessToken.trim()) {
    errors.accessToken = 'System User Access Token is required.';
  }
  if (!draft.webhookVerificationToken.trim() || draft.webhookVerificationToken.trim().length < 6) {
    errors.webhookVerificationToken =
      'Webhook Verify Token must be at least 6 characters.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function buildConversationsCsv(
  conversations: readonly EnrichedConversation[],
  permissions: WhatsAppPermissions
): string {
  if (!permissions.canView) return '';
  const headers = [
    'Conversation ID',
    'Contact Name',
    'Phone Number',
    'Company',
    'Status',
    'Awaiting Reply',
    'Messages',
    'Inbound',
    'Outbound',
    'Last Activity',
    'Linked Customer ID',
    'Linked Lead ID',
  ];
  const rows = conversations.map((c) => [
    c.id,
    c.contactName,
    c.contactPhone || '',
    c.contactCompany || '',
    formatConversationStatusLabel(c.status),
    c.awaitingReply ? 'Yes' : 'No',
    c.messageCount,
    c.inboundCount,
    c.outboundCount,
    c.lastMessageAt || '',
    permissions.canViewCrm && c.customerId ? c.customerId : '',
    permissions.canViewLeads && c.leadId ? c.leadId : '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildTemplatesCsv(
  templates: readonly EnrichedWhatsAppTemplate[],
  permissions: WhatsAppPermissions
): string {
  if (!permissions.canView) return '';
  const headers = [
    'Template ID',
    'Template Name',
    'Category',
    'Language',
    'Status',
    'Variables',
    'Preview Text',
    'Created At',
  ];
  const rows = templates.map((t) => [
    t.id,
    t.templateName,
    t.category,
    t.language,
    formatTemplateStatusLabel(t.status),
    t.variables.join(', '),
    t.previewText,
    t.createdAt || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function getWhatsAppTodayIsoDate(timezone?: string | null): string {
  return getTodayIsoDate(Date.now(), timezone || undefined);
}
