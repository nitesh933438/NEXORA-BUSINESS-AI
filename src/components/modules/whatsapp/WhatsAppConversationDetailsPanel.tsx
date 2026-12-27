import React from 'react';
import {
  Building2,
  ExternalLink,
  History,
  Info,
  Mail,
  Phone,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  EnrichedConversation,
  formatConsentLabel,
  formatConversationStatusLabel,
  WhatsAppPermissions,
} from '../../../lib/whatsappModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import { AlertBanner, Button, Card, StatusBadge } from '../../ui/index.ts';
import {
  ConversationStatusIcon,
  formatWhatsAppTimestamp,
  getConsentStatusTone,
  getConversationStatusTone,
} from './WhatsAppStatusBadges.tsx';

export interface WhatsAppConversationDetailsPanelProps {
  conversation: EnrichedConversation;
  auditLogs: readonly any[];
  permissions: WhatsAppPermissions;
  onOpenCustomer360: (customerId: number) => void;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const WhatsAppConversationDetailsPanel: React.FC<
  WhatsAppConversationDetailsPanelProps
> = ({
  conversation,
  auditLogs,
  permissions,
  onOpenCustomer360,
  onNavigateModule,
}) => {
  const relatedLogs = auditLogs
    .filter((log) => {
      const et = String(log?.entityType || '').toLowerCase();
      return (
        (et === 'conversation' || et === 'conversation_message') &&
        String(log?.entityId || '') === String(conversation.id)
      );
    })
    .slice(0, 8);

  return (
    <div className="space-y-4 text-xs">
      {/* Contact & Conversation Status */}
      <Card>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
              {conversation.contactName}
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              Thread #{conversation.id} · {conversation.messageCount} messages
            </p>
          </div>
          <StatusBadge tone={getConversationStatusTone(conversation.status)}>
            <ConversationStatusIcon status={conversation.status} />
            <span>{formatConversationStatusLabel(conversation.status)}</span>
          </StatusBadge>
        </div>

        <dl className="mt-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5" />
              <span>WhatsApp Number</span>
            </dt>
            <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
              {conversation.contactPhone || 'Not available'}
            </dd>
          </div>

          {conversation.contactCompany && (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5" />
                <span>Company</span>
              </dt>
              <dd className="font-medium text-slate-900 dark:text-white truncate">
                {conversation.contactCompany}
              </dd>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>WhatsApp Consent</span>
            </dt>
            <dd>
              <StatusBadge tone={getConsentStatusTone(conversation.consentStatus)}>
                <span>{formatConsentLabel(conversation.consentStatus)}</span>
              </StatusBadge>
            </dd>
          </div>

          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500 dark:text-slate-400">Assignee</dt>
            <dd className="font-medium text-slate-800 dark:text-slate-200">
              {conversation.assignedToName || 'Unassigned'}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500 dark:text-slate-400">Created</dt>
            <dd className="text-slate-700 dark:text-slate-300 tabular-nums">
              {formatWhatsAppTimestamp(conversation.createdAt)}
            </dd>
          </div>

          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500 dark:text-slate-400">Last Activity</dt>
            <dd className="text-slate-700 dark:text-slate-300 tabular-nums">
              {formatWhatsAppTimestamp(conversation.lastMessageAt)}
            </dd>
          </div>
        </dl>
      </Card>

      {/* Linked CRM Customer */}
      <Card>
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            <span>CRM Customer Link</span>
          </h4>
        </div>
        {!permissions.canViewCrm ? (
          <p className="text-slate-500 dark:text-slate-400">
            CRM Customer details are hidden (`crm:view` permission required).
          </p>
        ) : conversation.customer ? (
          <div className="space-y-2.5">
            <div className="text-slate-900 dark:text-white font-semibold">
              {conversation.customer.name}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
              {conversation.customer.email && (
                <div className="flex items-center gap-1.5 truncate">
                  <Mail className="w-3 h-3 shrink-0" />
                  <span className="truncate">{conversation.customer.email}</span>
                </div>
              )}
              {conversation.customer.company && (
                <div className="flex items-center gap-1.5 truncate">
                  <Building2 className="w-3 h-3 shrink-0" />
                  <span className="truncate">{conversation.customer.company}</span>
                </div>
              )}
            </div>
            <Button
              size="sm"
              variant="secondary"
              fullWidth
              onClick={() => onOpenCustomer360(conversation.customer!.id)}
              rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
            >
              Open Customer 360°
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-slate-500 dark:text-slate-400">
              No CRM customer linked to this conversation (`customerId` is null).
            </p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onNavigateModule('crm')}
              rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
            >
              Browse CRM Customers
            </Button>
          </div>
        )}
      </Card>

      {/* Linked Lead */}
      <Card>
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            <span>Sales Lead Link</span>
          </h4>
        </div>
        {!permissions.canViewLeads ? (
          <p className="text-slate-500 dark:text-slate-400">
            Sales Lead details are hidden (`leads:view` permission required).
          </p>
        ) : conversation.lead ? (
          <div className="space-y-2.5">
            <div className="font-semibold text-slate-900 dark:text-white">
              {conversation.lead.title}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {conversation.lead.contactName} · Stage: {conversation.lead.stage}
              {conversation.lead.source ? ` · ${conversation.lead.source}` : ''}
            </div>
            <Button
              size="sm"
              variant="secondary"
              fullWidth
              onClick={() => onNavigateModule('leads')}
              rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
            >
              Open Leads Pipeline
            </Button>
          </div>
        ) : (
          <p className="text-slate-500 dark:text-slate-400">
            No sales lead linked to this conversation.
          </p>
        )}
      </Card>

      {/* Phone-number Lookup Helper (Non-persisted) */}
      {(conversation.phoneLookupCustomers.length > 0 ||
        conversation.phoneLookupLeads.length > 0) && (
        <Card>
          <h4 className="font-bold text-slate-900 dark:text-white mb-1.5">
            Phone Number Lookup Helper
          </h4>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
            Other CRM/Lead records matching this phone number (read-only helper; not persisted as
            a conversation link).
          </p>
          <div className="space-y-1.5">
            {conversation.phoneLookupCustomers.map((c) => (
              <div
                key={`lookup-cust-${c.id}`}
                className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800 last:border-none"
              >
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  Customer: {c.name}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpenCustomer360(c.id)}
                >
                  Open
                </Button>
              </div>
            ))}
            {conversation.phoneLookupLeads.map((l) => (
              <div
                key={`lookup-lead-${l.id}`}
                className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800 last:border-none"
              >
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  Lead: {l.contactName}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onNavigateModule('leads')}
                >
                  Leads
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Audit History */}
      <Card>
        <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 mb-2">
          <History className="w-3.5 h-3.5 text-slate-400" />
          <span>Conversation Activity Logs</span>
        </h4>
        {relatedLogs.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">
            No audit log entries recorded for this conversation ID.
          </p>
        ) : (
          <div className="space-y-2">
            {relatedLogs.map((log) => (
              <div
                key={log.id}
                className="pb-2 border-b border-slate-100 dark:border-slate-800 last:border-none"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {String(log.action || 'EVENT').replace(/_/g, ' ')}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {formatWhatsAppTimestamp(log.createdAt)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {log.actorEmail || 'system'}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <AlertBanner tone="info" title="Conversation Actions Scope">
        <span className="inline-flex items-start gap-1">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            Status updates, agent reassignment, archiving, manual read/unread toggles, and
            conversation deletion are not exposed by the current backend API.
          </span>
        </span>
      </AlertBanner>
    </div>
  );
};
