import React, { useMemo } from 'react';
import {
  Calendar,
  ExternalLink,
  History,
  Info,
  Target,
  Users,
} from 'lucide-react';
import {
  EnrichedCampaign,
  formatCampaignStatusLabel,
  formatChannelLabel,
  formatObjectiveLabel,
  MarketingPermissions,
  matchLeadSourceToChannel,
  ScopedMarketingData,
} from '../../../lib/marketingModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import { AlertBanner, Button, Card, Drawer, StatusBadge } from '../../ui/index.ts';
import {
  ChannelIcon,
  formatMarketingDate,
  formatMarketingTimestamp,
  getCampaignStatusTone,
  getChannelTone,
} from './MarketingStatusBadges.tsx';

export interface CampaignDetailDrawerProps {
  campaign: EnrichedCampaign | null;
  leads: ScopedMarketingData['leads'];
  auditLogs: readonly any[];
  permissions: MarketingPermissions;
  formatCurrency: (value: number | string) => string;
  onClose: () => void;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const CampaignDetailDrawer: React.FC<CampaignDetailDrawerProps> = ({
  campaign,
  leads,
  auditLogs,
  permissions,
  formatCurrency,
  onClose,
  onNavigateModule,
}) => {
  const campaignAuditLogs = useMemo(() => {
    if (!campaign) return [];
    return auditLogs
      .filter((log) => {
        const et = String(log?.entityType || '').toLowerCase();
        return et === 'campaign' && String(log?.entityId || '') === String(campaign.id);
      })
      .slice(0, 12);
  }, [campaign, auditLogs]);

  const sourceMatchedLeads = useMemo(() => {
    if (!campaign || !permissions.canViewLeads) return [];
    return leads
      .filter((l) => matchLeadSourceToChannel(l.source) === campaign.channel)
      .slice(0, 6);
  }, [campaign, leads, permissions.canViewLeads]);

  return (
    <Drawer
      isOpen={Boolean(campaign)}
      onClose={onClose}
      ariaLabel={campaign ? `${campaign.name} campaign details` : 'Campaign details'}
      eyebrow={campaign ? `Campaign #${campaign.id}` : undefined}
      title={campaign?.name || 'Campaign Details'}
      badge={
        campaign ? (
          <StatusBadge tone={getCampaignStatusTone(campaign.status)}>
            {formatCampaignStatusLabel(campaign.status)}
          </StatusBadge>
        ) : undefined
      }
      size="lg"
    >
      {campaign && (
        <div className="space-y-6">
          {campaign.isPastScheduled && (
            <AlertBanner tone="warning" title="Scheduled launch date passed">
              This campaign was scheduled for {formatMarketingDate(campaign.scheduledDateIso)} and
              remains in {formatCampaignStatusLabel(campaign.status)} status.
            </AlertBanner>
          )}

          {/* Core Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Channel</div>
              <div className="mt-1.5">
                <StatusBadge tone={getChannelTone(campaign.channel)}>
                  <ChannelIcon channel={campaign.channel} className="w-3 h-3" />
                  <span>{formatChannelLabel(campaign.channel)}</span>
                </StatusBadge>
              </div>
            </Card>
            <Card>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Allocated Budget</div>
              <div className="mt-1 text-sm font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {formatCurrency(campaign.budget)}
              </div>
            </Card>
            <Card>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Conversions</div>
              <div className="mt-1 text-sm font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {campaign.conversions.toLocaleString()}
              </div>
            </Card>
            <Card>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Actual Spend</div>
              <div className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                Not tracked in schema
              </div>
            </Card>
          </div>

          {/* Campaign Metadata */}
          <Card>
            <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Target className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Campaign Configuration &amp; Timeline</span>
            </h3>
            <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Objective</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {formatObjectiveLabel(campaign.objective)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Campaign Owner</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {campaign.ownerName}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Scheduled Launch Date</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>{formatMarketingDate(campaign.scheduledAt)}</span>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Linked Audience Segment</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-400" />
                  <span>{campaign.segmentName || 'No segment linked'}</span>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Created At</dt>
                <dd className="text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {formatMarketingTimestamp(campaign.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Last Updated</dt>
                <dd className="text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {formatMarketingTimestamp(campaign.updatedAt)}
                </dd>
              </div>
            </dl>
            {campaign.description && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {campaign.description}
              </div>
            )}
          </Card>

          {/* CRM Lead Source Context (Honest Disclosure) */}
          <Card>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                CRM Leads Matching {formatChannelLabel(campaign.channel)} Source
              </h3>
              {permissions.canViewCrm && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onNavigateModule('crm')}
                >
                  View CRM
                </Button>
              )}
            </div>
            {!permissions.canViewLeads ? (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Your role does not have permission to view CRM Leads.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Direct per-campaign recipient attribution (`campaign_recipients`) is not exposed in
                  the workspace bundle API. Below are real CRM leads whose source text references{' '}
                  {formatChannelLabel(campaign.channel)} (source-level correlation only).
                </p>
                {sourceMatchedLeads.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No CRM leads with a {formatChannelLabel(campaign.channel)} source recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {sourceMatchedLeads.map((lead) => (
                      <div
                        key={lead.id}
                        className="p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {lead.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {lead.contactName} · {lead.source} · {lead.stage}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                          {formatCurrency(lead.estimatedValue)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Audit & Activity Timeline */}
          <Card>
            <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <History className="w-3.5 h-3.5 text-slate-400" />
              <span>Campaign Audit History</span>
            </h3>
            {campaignAuditLogs.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                No audit log rows recorded for this campaign ID.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {campaignAuditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="pb-2.5 border-b border-slate-100 dark:border-slate-800 last:border-none text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {String(log.action || 'CAMPAIGN_EVENT').replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {formatMarketingTimestamp(log.createdAt)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {log.actorEmail || 'system'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <AlertBanner tone="info" title="Backend Persistence Scope">
            <span className="inline-flex items-start gap-1">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                The backend provides creation (`POST /campaigns`) and read listing (`GET /campaigns`)
                only. In-place campaign editing, deletion, spend ledger tracking, and recipient event
                endpoints are not exposed in the current API.
              </span>
            </span>
          </AlertBanner>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {permissions.canViewWhatsApp && campaign.channel === 'whatsapp' && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onNavigateModule('whatsapp')}
                  rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Open WhatsApp Hub
                </Button>
              )}
              {permissions.canViewLeads && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onNavigateModule('leads')}
                  rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Open Leads Pipeline
                </Button>
              )}
            </div>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
};
