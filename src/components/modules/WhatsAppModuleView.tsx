import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Bell,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Info,
  Layout,
  LayoutGrid,
  List,
  Megaphone,
  MessageCircle,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Phone,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { requestCrmCustomerFocus } from '../../lib/crmModule.ts';
import {
  computePaginationState,
  resolveSplitPaneVisibility,
  SplitPaneMobileMode,
} from '../../lib/uiComponents.ts';
import {
  buildConversationsCsv,
  buildTemplatesCsv,
  computeWhatsAppDashboardMetrics,
  CONVERSATION_STATUSES,
  ConversationSortKey,
  ConversationStatusId,
  EnrichedConversation,
  EnrichedWhatsAppMessage,
  EnrichedWhatsAppTemplate,
  enrichConversations,
  enrichMessages,
  enrichWhatsAppTemplates,
  filterAndSortConversations,
  filterWhatsAppTemplates,
  formatConversationStatusLabel,
  formatTemplateStatusLabel,
  getConversationSendReadiness,
  resolveWhatsAppPermissions,
  SafeWhatsAppAccount,
  sanitizeWhatsAppAccount,
  scopeWhatsAppData,
  TEMPLATE_STATUSES,
  validateWhatsAppConfigDraft,
  validateWhatsAppReply,
  WHATSAPP_TEXT_MAX_LENGTH,
  WhatsAppTabId,
} from '../../lib/whatsappModule.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
  Tabs,
  ToastNotification,
} from '../ui/index.ts';
import {
  ConversationStatusIcon,
  formatWhatsAppDate,
  formatWhatsAppTime,
  formatWhatsAppTimestamp,
  getAccountStatusTone,
  getConversationStatusTone,
  getTemplateStatusTone,
  TemplateStatusIcon,
} from './whatsapp/WhatsAppStatusBadges.tsx';
import { WhatsAppTemplateDetailModal } from './whatsapp/WhatsAppTemplateDetailModal.tsx';
import { WhatsAppConversationDetailsPanel } from './whatsapp/WhatsAppConversationDetailsPanel.tsx';

const CONVERSATION_PAGE_SIZE = 12;
const TEMPLATE_PAGE_SIZE = 10;
type TabId = WhatsAppTabId;

function triggerCsvDownload(filename: string, csvText: string) {
  if (typeof document === 'undefined' || !csvText) return;
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const WhatsAppModuleView: React.FC = () => {
  const {
    activeOrg,
    bundle,
    loading,
    error,
    effectiveRole,
    resolvedTheme,
    refreshWorkspace,
    setActiveModule,
    apiRequest,
  } = useWorkspace();

  const permissions = useMemo(
    () => resolveWhatsAppPermissions(effectiveRole, bundle?.permissions),
    [effectiveRole, bundle?.permissions]
  );

  const scopedData = useMemo(
    () => scopeWhatsAppData(bundle, activeOrg?.id || null, permissions),
    [bundle, activeOrg?.id, permissions]
  );

  const [activeTab, setActiveTab] = useState<WhatsAppTabId>('dashboard');
  const [liveConfig, setLiveConfig] = useState<SafeWhatsAppAccount | null>(null);
  const [liveConversations, setLiveConversations] = useState<any[] | null>(null);
  const [selectedConvId, setSelectedConvId] = useState<number | null>(null);
  const [threadMessages, setThreadMessages] = useState<EnrichedWhatsAppMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [refreshingInbox, setRefreshingInbox] = useState(false);

  // Inbox filters & pagination
  const [convSearch, setConvSearch] = useState('');
  const [convStatusFilter, setConvStatusFilter] = useState<'all' | ConversationStatusId>('all');
  const [awaitingReplyOnly, setAwaitingReplyOnly] = useState(false);
  const [convDateFrom, setConvDateFrom] = useState('');
  const [convDateTo, setConvDateTo] = useState('');
  const [convSortBy, setConvSortBy] = useState<ConversationSortKey>('last_activity_desc');
  const [convPage, setConvPage] = useState(1);
  const [showDetailsPane, setShowDetailsPane] = useState(false);
  const [mobileMode, setMobileMode] = useState<SplitPaneMobileMode>('list');
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  // Composer state
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const lastSendSignatureRef = useRef<string | null>(null);
  const msgEndRef = useRef<HTMLDivElement>(null);

  // Templates state
  const [tplSearch, setTplSearch] = useState('');
  const [tplCategoryFilter, setTplCategoryFilter] = useState('all');
  const [tplStatusFilter, setTplStatusFilter] = useState('all');
  const [tplLanguageFilter, setTplLanguageFilter] = useState('all');
  const [tplViewMode, setTplViewMode] = useState<'table' | 'cards'>('table');
  const [tplPage, setTplPage] = useState(1);
  const [previewTemplate, setPreviewTemplate] = useState<EnrichedWhatsAppTemplate | null>(null);

  // API config form state (write-only inputs; secrets are never pre-populated)
  const [phoneNumberIdDraft, setPhoneNumberIdDraft] = useState('');
  const [wabaIdDraft, setWabaIdDraft] = useState('');
  const [accessTokenDraft, setAccessTokenDraft] = useState('');
  const [verifyTokenDraft, setVerifyTokenDraft] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [configErrors, setConfigErrors] = useState<Record<string, string>>({});
  const [configFetchError, setConfigFetchError] = useState<string | null>(null);

  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Sync non-secret config fields from bundle account
  const effectiveAccount: SafeWhatsAppAccount | null = useMemo(() => {
    return liveConfig || scopedData.accounts[0] || null;
  }, [liveConfig, scopedData.accounts]);

  useEffect(() => {
    if (effectiveAccount) {
      setPhoneNumberIdDraft((prev) => prev || effectiveAccount.phoneNumberId || '');
      setWabaIdDraft((prev) => prev || effectiveAccount.wabaId || '');
    }
  }, [effectiveAccount]);

  const fetchConfig = useCallback(async () => {
    if (!activeOrg || !permissions.canView) return;
    setConfigFetchError(null);
    try {
      const res = await apiRequest(`/organizations/${activeOrg.id}/whatsapp/config`, {
        skipRefresh: true,
      });
      if (res?.config) {
        setLiveConfig(sanitizeWhatsAppAccount(res.config));
      } else {
        setLiveConfig(null);
      }
    } catch (err: any) {
      setConfigFetchError(
        err?.message || 'Unable to refresh live WhatsApp Cloud API configuration.'
      );
    }
  }, [activeOrg, permissions.canView, apiRequest]);

  const fetchConversations = useCallback(async () => {
    if (!activeOrg || !permissions.canView) return;
    setRefreshingInbox(true);
    try {
      const res = await apiRequest(`/organizations/${activeOrg.id}/conversations`, {
        skipRefresh: true,
      });
      if (Array.isArray(res?.conversations)) {
        setLiveConversations(res.conversations);
      }
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Unable to refresh WhatsApp conversations.',
      });
    } finally {
      setRefreshingInbox(false);
    }
  }, [activeOrg, permissions.canView, apiRequest]);

  useEffect(() => {
    if (!activeOrg || !permissions.canView) return;
    setLiveConfig(null);
    setLiveConversations(null);
    setSelectedConvId(null);
    setThreadMessages([]);
    fetchConfig();
  }, [activeOrg?.id, permissions.canView, fetchConfig]);

  // Combine live conversations (when fetched) with scoped bundle conversations
  const effectiveScopedData = useMemo(() => {
    if (!liveConversations || !permissions.canView) return scopedData;
    const filteredConvs = liveConversations
      .filter((conv) => !conv.channel || String(conv.channel).toLowerCase() === 'whatsapp')
      .map((conv) => ({
        ...conv,
        customerId: permissions.canViewCrm ? conv.customerId ?? null : null,
        leadId: permissions.canViewLeads ? conv.leadId ?? null : null,
      }));
    return {
      ...scopedData,
      conversations: filteredConvs,
    };
  }, [scopedData, liveConversations, permissions]);

  const enrichedConversations = useMemo(
    () => enrichConversations(effectiveScopedData),
    [effectiveScopedData]
  );

  const enrichedBundleMessages = useMemo(
    () => enrichMessages(effectiveScopedData.messages, null, effectiveScopedData.members),
    [effectiveScopedData.messages, effectiveScopedData.members]
  );

  const enrichedTemplates = useMemo(
    () => enrichWhatsAppTemplates(effectiveScopedData),
    [effectiveScopedData]
  );

  const dashboardMetrics = useMemo(
    () =>
      computeWhatsAppDashboardMetrics(
        enrichedConversations,
        enrichedBundleMessages,
        enrichedTemplates,
        effectiveScopedData.campaigns.length
      ),
    [
      enrichedConversations,
      enrichedBundleMessages,
      enrichedTemplates,
      effectiveScopedData.campaigns.length,
    ]
  );

  const activeConversation: EnrichedConversation | null = useMemo(() => {
    if (!selectedConvId) return null;
    return enrichedConversations.find((c) => c.id === selectedConvId) || null;
  }, [enrichedConversations, selectedConvId]);

  const fetchThreadMessages = useCallback(
    async (convId: number, contactName?: string | null) => {
      if (!activeOrg || !permissions.canView) return;
      setLoadingThread(true);
      setThreadError(null);
      try {
        const res = await apiRequest(
          `/organizations/${activeOrg.id}/conversations/${convId}/messages`,
          { skipRefresh: true }
        );
        const rawList = Array.isArray(res?.messages) ? res.messages : [];
        setThreadMessages(
          enrichMessages(rawList, contactName, effectiveScopedData.members)
        );
      } catch (err: any) {
        setThreadError(err?.message || 'Failed to load conversation messages.');
        const fallback = enrichedBundleMessages.filter((m) => m.conversationId === convId);
        setThreadMessages(fallback);
      } finally {
        setLoadingThread(false);
      }
    },
    [
      activeOrg,
      permissions.canView,
      apiRequest,
      effectiveScopedData.members,
      enrichedBundleMessages,
    ]
  );

  useEffect(() => {
    if (activeConversation) {
      fetchThreadMessages(activeConversation.id, activeConversation.contactName);
    } else {
      setThreadMessages([]);
      setThreadError(null);
    }
  }, [activeConversation?.id]);

  useEffect(() => {
    if (threadMessages.length > 0) {
      msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [threadMessages.length]);

  const filteredConversations = useMemo(
    () =>
      filterAndSortConversations(enrichedConversations, enrichedBundleMessages, {
        search: convSearch,
        status: convStatusFilter,
        awaitingReplyOnly,
        dateFrom: convDateFrom,
        dateTo: convDateTo,
        sortBy: convSortBy,
      }),
    [
      enrichedConversations,
      enrichedBundleMessages,
      convSearch,
      convStatusFilter,
      awaitingReplyOnly,
      convDateFrom,
      convDateTo,
      convSortBy,
    ]
  );

  const convPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredConversations.length,
        currentPage: convPage,
        pageSize: CONVERSATION_PAGE_SIZE,
      }),
    [filteredConversations.length, convPage]
  );

  const paginatedConversations = useMemo(
    () =>
      filteredConversations.slice(convPagination.startIndex, convPagination.endIndex),
    [filteredConversations, convPagination.startIndex, convPagination.endIndex]
  );

  const templateCategories = useMemo(() => {
    const set = new Set<string>();
    for (const tpl of enrichedTemplates) set.add(tpl.category);
    return Array.from(set).sort();
  }, [enrichedTemplates]);

  const templateLanguages = useMemo(() => {
    const set = new Set<string>();
    for (const tpl of enrichedTemplates) set.add(tpl.language);
    return Array.from(set).sort();
  }, [enrichedTemplates]);

  const filteredTemplates = useMemo(
    () =>
      filterWhatsAppTemplates(enrichedTemplates, {
        search: tplSearch,
        category: tplCategoryFilter,
        status: tplStatusFilter,
        language: tplLanguageFilter,
      }),
    [
      enrichedTemplates,
      tplSearch,
      tplCategoryFilter,
      tplStatusFilter,
      tplLanguageFilter,
    ]
  );

  const tplPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredTemplates.length,
        currentPage: tplPage,
        pageSize: TEMPLATE_PAGE_SIZE,
      }),
    [filteredTemplates.length, tplPage]
  );

  const paginatedTemplates = useMemo(
    () => filteredTemplates.slice(tplPagination.startIndex, tplPagination.endIndex),
    [filteredTemplates, tplPagination.startIndex, tplPagination.endIndex]
  );

  const sendReadiness = useMemo(
    () => getConversationSendReadiness(activeConversation, effectiveAccount, permissions),
    [activeConversation, effectiveAccount, permissions]
  );

  const splitState = resolveSplitPaneVisibility({
    viewportWidth,
    hasActiveSelection: Boolean(activeConversation),
    mobileMode,
  });

  const handleSelectConversation = (conv: EnrichedConversation) => {
    setSelectedConvId(conv.id);
    setSendError(null);
    setMobileMode('detail');
    if (activeTab !== 'inbox') {
      setActiveTab('inbox');
    }
  };

  const handleOpenCustomer360 = (customerId: number) => {
    if (!permissions.canViewCrm) return;
    requestCrmCustomerFocus(customerId);
    setActiveModule('crm');
  };

  const handleNavigateModule = (moduleId: ModuleId) => {
    setActiveModule(moduleId);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !activeConversation || sending) return;

    const validation = validateWhatsAppReply(replyText, sendReadiness);
    if (!validation.valid) {
      setSendError(validation.error);
      return;
    }

    const signature = `${activeOrg.id}:${activeConversation.id}:${validation.trimmed}`;
    if (lastSendSignatureRef.current === signature) {
      return;
    }

    lastSendSignatureRef.current = signature;
    setSending(true);
    setSendError(null);

    try {
      const res = await apiRequest(
        `/organizations/${activeOrg.id}/conversations/${activeConversation.id}/messages`,
        {
          method: 'POST',
          body: { content: validation.trimmed },
        }
      );

      setReplyText('');
      setToast({
        tone: 'success',
        message: res?.message?.providerMessageId
          ? `Sent via Meta Cloud API and saved (Provider ID: ${res.message.providerMessageId}).`
          : 'Message saved to conversation.',
      });

      await Promise.all([
        fetchThreadMessages(activeConversation.id, activeConversation.contactName),
        fetchConversations(),
      ]);
    } catch (err: any) {
      const msg =
        err?.message ||
        'Meta Cloud API delivery failed. No message was saved.';
      setSendError(msg);
      setToast({ tone: 'error', message: msg });
    } finally {
      lastSendSignatureRef.current = null;
      setSending(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !permissions.canEdit || savingConfig) return;

    const validation = validateWhatsAppConfigDraft({
      phoneNumberId: phoneNumberIdDraft,
      wabaId: wabaIdDraft,
      accessToken: accessTokenDraft,
      webhookVerificationToken: verifyTokenDraft,
    });
    if (!validation.valid) {
      setConfigErrors(validation.errors);
      return;
    }

    setConfigErrors({});
    setSavingConfig(true);
    try {
      const res = await apiRequest(`/organizations/${activeOrg.id}/whatsapp/config`, {
        method: 'POST',
        body: {
          phoneNumberId: phoneNumberIdDraft.trim(),
          wabaId: wabaIdDraft.trim(),
          accessToken: accessTokenDraft.trim(),
          webhookVerificationToken: verifyTokenDraft.trim(),
          status: 'connected',
        },
      });
      if (res?.config) {
        setLiveConfig(sanitizeWhatsAppAccount(res.config));
      }
      setConfigFetchError(null);
      setAccessTokenDraft('');
      setVerifyTokenDraft('');
      setToast({
        tone: 'success',
        message: 'WhatsApp Cloud API configuration saved securely.',
      });
      await refreshWorkspace();
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Failed to save WhatsApp configuration.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setToast({ tone: 'success', message: `${label} copied to clipboard.` });
      } else {
        setToast({
          tone: 'warning',
          message: 'Clipboard access is unavailable in this browser context.',
        });
      }
    } catch {
      setToast({
        tone: 'error',
        message: `Failed to copy ${label.toLowerCase()} to clipboard.`,
      });
    }
  };

  const handleExportConversationsCsv = () => {
    const csv = buildConversationsCsv(filteredConversations, permissions);
    if (!csv) return;
    triggerCsvDownload(`nexora-whatsapp-conversations-${activeOrg?.slug || 'workspace'}.csv`, csv);
    setToast({
      tone: 'success',
      message: `Exported ${filteredConversations.length} conversations.`,
    });
  };

  const handleExportTemplatesCsv = () => {
    const csv = buildTemplatesCsv(filteredTemplates, permissions);
    if (!csv) return;
    triggerCsvDownload(`nexora-whatsapp-templates-${activeOrg?.slug || 'workspace'}.csv`, csv);
    setToast({
      tone: 'success',
      message: `Exported ${filteredTemplates.length} templates.`,
    });
  };

  const isDark = resolvedTheme === 'dark';
  const chartGridStroke = isDark ? '#334155' : '#e2e8f0';
  const chartAxisTickColor = isDark ? '#94a3b8' : '#64748b';
  const chartTooltipStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#0f172a',
        border: '1px solid #1e293b',
        borderRadius: '8px',
        fontSize: '12px',
        color: '#f1f5f9',
      }
    : {
        backgroundColor: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '8px',
        fontSize: '12px',
        color: '#0f172a',
      };

  const webhookUrl =
    typeof window !== 'undefined' && activeOrg
      ? `${window.location.origin}/api/webhooks/whatsapp/${activeOrg.id}`
      : `/api/webhooks/whatsapp/${activeOrg?.id || ''}`;

  // Loading state
  if (loading && !bundle) {
    return (
      <div className="space-y-4">
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  // Error state
  if (error && !bundle) {
    return <ErrorState message={error} onRetry={refreshWorkspace} />;
  }

  // RBAC Fail-closed gate
  if (!permissions.canView) {
    return (
      <EmptyState
        icon={<ShieldAlert className="w-6 h-6 text-red-500" />}
        title="WhatsApp Hub Access Restricted"
        description={`Your current role (${effectiveRole.toUpperCase()}) does not have permission to view WhatsApp Business conversations, templates, or configuration for this workspace.`}
      />
    );
  }

  return (
    <div className="min-h-[calc(100vh-12rem)] flex flex-col space-y-5 min-w-0">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {configFetchError && (
        <AlertBanner
          tone="warning"
          title="WhatsApp Config Sync Warning"
          onDismiss={() => setConfigFetchError(null)}
        >
          {configFetchError}
        </AlertBanner>
      )}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white truncate">
            WhatsApp Business Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Unified customer messaging inbox, Meta Cloud API gateway, and template directory
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <StatusBadge tone={getAccountStatusTone(effectiveAccount?.status)}>
            {effectiveAccount?.status === 'connected' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5" />
            )}
            <span>
              {effectiveAccount?.status === 'connected'
                ? 'Meta API Connected'
                : 'Meta API Pending Setup'}
            </span>
          </StatusBadge>

          <Button
            size="sm"
            variant="secondary"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => {
              refreshWorkspace();
              fetchConversations();
              fetchConfig();
            }}
            loading={refreshingInbox}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs<TabId>
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="WhatsApp Management sections"
        tabs={[
          {
            id: 'dashboard',
            label: 'Overview',
            icon: <BarChart3 className="w-4 h-4" />,
          },
          {
            id: 'inbox',
            label: 'Inbox',
            icon: <MessageCircle className="w-4 h-4" />,
            badge: dashboardMetrics.totalConversations,
          },
          {
            id: 'templates',
            label: 'Templates',
            icon: <Layout className="w-4 h-4" />,
            badge: dashboardMetrics.totalTemplates,
          },
          {
            id: 'config',
            label: 'API & Channels',
            icon: <Settings className="w-4 h-4" />,
          },
        ]}
      />

      {/* TAB 1: DASHBOARD OVERVIEW */}
      {activeTab === 'dashboard' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Conversations"
              value={dashboardMetrics.totalConversations.toLocaleString()}
              subtext={`${dashboardMetrics.openConversations} open · ${dashboardMetrics.pendingConversations} pending`}
              onClick={() => {
                setConvStatusFilter('all');
                setAwaitingReplyOnly(false);
                setActiveTab('inbox');
              }}
            />
            <KpiCard
              label="Awaiting Reply"
              value={dashboardMetrics.awaitingReplyConversations.toLocaleString()}
              subtext="Latest message from customer"
              onClick={() => {
                setConvStatusFilter('all');
                setAwaitingReplyOnly(true);
                setActiveTab('inbox');
              }}
            />
            <KpiCard
              label="Total Messages"
              value={dashboardMetrics.totalMessages.toLocaleString()}
              subtext={`${dashboardMetrics.sentMessages} sent · ${dashboardMetrics.receivedMessages} received`}
              onClick={() => setActiveTab('inbox')}
            />
            <KpiCard
              label="WhatsApp Templates"
              value={dashboardMetrics.totalTemplates.toLocaleString()}
              subtext={`${dashboardMetrics.approvedTemplates} approved · ${dashboardMetrics.pendingTemplates} pending`}
              onClick={() => setActiveTab('templates')}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Active / Open Threads"
              value={dashboardMetrics.openConversations.toLocaleString()}
              subtext="Status = open"
              onClick={() => {
                setConvStatusFilter('open');
                setAwaitingReplyOnly(false);
                setActiveTab('inbox');
              }}
            />
            <KpiCard
              label="Pending Threads"
              value={dashboardMetrics.pendingConversations.toLocaleString()}
              subtext="Status = pending"
              onClick={() => {
                setConvStatusFilter('pending');
                setAwaitingReplyOnly(false);
                setActiveTab('inbox');
              }}
            />
            <KpiCard
              label="Outbound Messages Sent"
              value={dashboardMetrics.sentMessages.toLocaleString()}
              subtext="Agent, employee & system"
            />
            <KpiCard
              label="Inbound Messages Received"
              value={dashboardMetrics.receivedMessages.toLocaleString()}
              subtext="Customer messages"
            />
          </div>

          {/* Analytics Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Status Distribution */}
            <Card>
              <CardHeader
                title="Conversation Status Breakdown"
                subtitle="Real counts across workspace WhatsApp threads"
              />
              <div className="mt-4 space-y-3">
                {dashboardMetrics.totalConversations === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                    No WhatsApp conversations recorded yet.
                  </p>
                ) : (
                  dashboardMetrics.statusDistribution.map((row) => (
                    <div key={row.status} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {row.label}
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {row.count} ({row.pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            row.status === 'resolved'
                              ? 'bg-emerald-500'
                              : row.status === 'pending'
                              ? 'bg-amber-500'
                              : 'bg-violet-600'
                          }`}
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>

            {/* Inbound vs Outbound Activity Trend */}
            <Card className="lg:col-span-2">
              <CardHeader
                title="Message Activity Trend"
                subtitle="Daily inbound vs. outbound WhatsApp messages from persisted timestamps"
              />
              <div className="mt-4 h-56 w-full min-w-0 nx-chart-container">
                {dashboardMetrics.messageActivityTrend.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                    No timestamped WhatsApp messages available for trend chart.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dashboardMetrics.messageActivityTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartAxisTickColor }}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: chartAxisTickColor }}
                      />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Bar
                        dataKey="inbound"
                        name="Received (Inbound)"
                        fill="#7c3aed"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="outbound"
                        name="Sent (Outbound)"
                        fill="#10b981"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
          </div>

          {/* Recent Conversations & Recent Messages */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader
                title="Recent Conversations"
                subtitle="Sorted by latest message activity"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab('inbox')}>
                    Open Inbox
                  </Button>
                }
              />
              {dashboardMetrics.recentConversations.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  No WhatsApp conversations available.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                  {dashboardMetrics.recentConversations.map((conv) => (
                    <button
                      type="button"
                      key={conv.id}
                      onClick={() => handleSelectConversation(conv)}
                      className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {conv.contactName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {conv.contactPhone || 'No phone'}
                          {conv.lastMessagePreview ? ` · ${conv.lastMessagePreview}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge tone={getConversationStatusTone(conv.status)}>
                          <span>{formatConversationStatusLabel(conv.status)}</span>
                        </StatusBadge>
                        <span className="text-[11px] font-mono tabular-nums text-slate-400">
                          {formatWhatsAppTimestamp(conv.lastMessageAt)}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Recent Message Activity"
                subtitle="Latest inbound and outbound WhatsApp messages"
              />
              {dashboardMetrics.recentMessages.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  No WhatsApp messages recorded yet.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                  {dashboardMetrics.recentMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className="py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusBadge
                            tone={msg.direction === 'outbound' ? 'info' : 'neutral'}
                          >
                            <span>{msg.direction === 'outbound' ? 'Outbound' : 'Inbound'}</span>
                          </StatusBadge>
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {msg.senderLabel}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-600 dark:text-slate-300 truncate">
                          {msg.content}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {formatWhatsAppTimestamp(msg.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Marketing Integration Summary */}
          {permissions.canViewMarketing && (
            <Card>
              <CardHeader
                title="Marketing WhatsApp Campaigns"
                subtitle="Real WhatsApp-channel campaigns from Marketing Management"
                icon={<Megaphone className="w-4 h-4" />}
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleNavigateModule('marketing-campaigns')}
                    rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                  >
                    Open Marketing
                  </Button>
                }
              />
              {effectiveScopedData.campaigns.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  No WhatsApp-channel campaigns have been created yet.
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {effectiveScopedData.campaigns.slice(0, 6).map((camp: any) => (
                    <div
                      key={camp.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-xs space-y-1"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {camp.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Status: {camp.status}
                        {camp.scheduledAt
                          ? ` · Scheduled ${formatWhatsAppDate(camp.scheduledAt)}`
                          : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          <AlertBanner tone="info" title="Analytics & Telemetry Scope">
            <span className="inline-flex items-start gap-1">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                KPIs reflect persisted PostgreSQL records only. Per-template usage counts,
                persisted unread booleans, delivery receipt timelines (`message_delivery_events`),
                and campaign-to-conversation attribution (`campaignId`) are omitted because those
                fields/endpoints are not exposed in the current API.
              </span>
            </span>
          </AlertBanner>
        </div>
      )}

      {/* TAB 2: CONVERSATION INBOX */}
      {activeTab === 'inbox' && (
        <div className="space-y-3 flex-1 min-h-0 flex flex-col">
          {/* Inbox Filter Toolbar */}
          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 flex-1">
                <SearchInput
                  value={convSearch}
                  onChange={(e) => {
                    setConvSearch(e.target.value);
                    setConvPage(1);
                  }}
                  onClear={() => {
                    setConvSearch('');
                    setConvPage(1);
                  }}
                  placeholder="Search contact, phone, message..."
                  aria-label="Search WhatsApp conversations"
                />
                <Select
                  aria-label="Filter by conversation status"
                  value={convStatusFilter}
                  onChange={(e) => {
                    setConvStatusFilter(e.target.value as 'all' | ConversationStatusId);
                    setConvPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  {CONVERSATION_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {formatConversationStatusLabel(s)}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Sort conversations"
                  value={convSortBy}
                  onChange={(e) => setConvSortBy(e.target.value as ConversationSortKey)}
                >
                  <option value="last_activity_desc">Latest Activity</option>
                  <option value="last_activity_asc">Oldest Activity</option>
                  <option value="messages_desc">Most Messages</option>
                  <option value="name_asc">Contact Name (A–Z)</option>
                </Select>
                <Input
                  type="date"
                  aria-label="Filter conversations from date"
                  value={convDateFrom}
                  onChange={(e) => {
                    setConvDateFrom(e.target.value);
                    setConvPage(1);
                  }}
                />
                <Input
                  type="date"
                  aria-label="Filter conversations to date"
                  value={convDateTo}
                  onChange={(e) => {
                    setConvDateTo(e.target.value);
                    setConvPage(1);
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant={awaitingReplyOnly ? 'primary' : 'secondary'}
                  onClick={() => {
                    setAwaitingReplyOnly((prev) => !prev);
                    setConvPage(1);
                  }}
                >
                  Awaiting Reply ({dashboardMetrics.awaitingReplyConversations})
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={handleExportConversationsCsv}
                  disabled={filteredConversations.length === 0}
                >
                  Export CSV
                </Button>
              </div>
            </div>
          </Card>

          {/* Split-pane Inbox */}
          <div className="min-h-[30rem] md:h-[calc(100vh-20rem)] flex flex-col md:flex-row gap-4 min-w-0">
            {/* Left Pane: Conversations List */}
            {splitState.showListPane && (
              <aside
                aria-label="WhatsApp conversations list"
                className="nx-surface w-full md:w-80 lg:w-96 shrink-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden min-h-[26rem] md:min-h-0"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                    {filteredConversations.length} Conversations
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={fetchConversations}
                    loading={refreshingInbox}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                  >
                    Sync
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedConversations.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No conversations match the current filters.
                    </div>
                  ) : (
                    paginatedConversations.map((conv) => (
                      <button
                        type="button"
                        key={conv.id}
                        onClick={() => handleSelectConversation(conv)}
                        className={`w-full min-h-[68px] p-3.5 flex items-start gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer ${
                          activeConversation?.id === conv.id
                            ? 'bg-violet-50 dark:bg-violet-900/15 ring-1 ring-inset ring-violet-500/20'
                            : ''
                        }`}
                      >
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 border border-slate-200 dark:border-slate-700">
                          <User className="w-4 h-4 text-slate-400" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {conv.contactName}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {formatWhatsAppTime(conv.lastMessageAt)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                            {conv.contactPhone || 'No phone recorded'}
                            {conv.contactCompany ? ` · ${conv.contactCompany}` : ''}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-1">
                            {conv.lastMessagePreview || 'Open conversation to load thread'}
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <StatusBadge tone={getConversationStatusTone(conv.status)}>
                              <span>{formatConversationStatusLabel(conv.status)}</span>
                            </StatusBadge>
                            {conv.awaitingReply && (
                              <StatusBadge tone="warning">
                                <span>Awaiting Reply</span>
                              </StatusBadge>
                            )}
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>

                {filteredConversations.length > CONVERSATION_PAGE_SIZE && (
                  <div className="p-2 border-t border-slate-200 dark:border-slate-800">
                    <TablePagination
                      currentPage={convPagination.currentPage}
                      totalItems={convPagination.totalItems}
                      pageSize={CONVERSATION_PAGE_SIZE}
                      onPageChange={setConvPage}
                    />
                  </div>
                )}
              </aside>
            )}

            {/* Center Pane: Thread & Composer */}
            {splitState.showDetailPane && (
              <section
                aria-label="WhatsApp conversation thread"
                className="nx-surface flex-1 min-w-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden relative min-h-[28rem] md:min-h-0"
              >
                {!activeConversation ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-6 sm:p-12">
                    {splitState.showMobileBackButton && (
                      <div className="mb-4">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setMobileMode('list')}
                          leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                        >
                          Back to Conversations
                        </Button>
                      </div>
                    )}
                    <div className="w-12 h-12 rounded-2xl bg-violet-600/10 flex items-center justify-center mb-3 text-violet-600 dark:text-violet-400">
                      <MessageSquare className="w-6 h-6" />
                    </div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      Select a Conversation
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                      Choose a WhatsApp thread on the left to inspect its message history, CRM
                      context, and reply status.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Thread Header */}
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-950/50">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {splitState.showMobileBackButton && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setMobileMode('list')}
                            leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                            aria-label="Back to conversations list"
                          >
                            List
                          </Button>
                        )}
                        <div className="w-8 h-8 rounded-full bg-violet-600/10 flex items-center justify-center shrink-0">
                          <Phone className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {activeConversation.contactName}
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            {activeConversation.contactPhone || 'No phone'} · Thread #
                            {activeConversation.id}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge tone={getConversationStatusTone(activeConversation.status)}>
                          <ConversationStatusIcon status={activeConversation.status} />
                          <span>{formatConversationStatusLabel(activeConversation.status)}</span>
                        </StatusBadge>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            fetchThreadMessages(
                              activeConversation.id,
                              activeConversation.contactName
                            )
                          }
                          aria-label="Refresh thread messages"
                          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                        >
                          Reload
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setShowDetailsPane((prev) => !prev)}
                          leftIcon={
                            showDetailsPane ? (
                              <PanelRightClose className="w-3.5 h-3.5" />
                            ) : (
                              <PanelRightOpen className="w-3.5 h-3.5" />
                            )
                          }
                        >
                          Details
                        </Button>
                      </div>
                    </div>

                    {/* Message History */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-slate-50/30 dark:bg-slate-950/20">
                      {loadingThread ? (
                        <SkeletonLoader rows={4} />
                      ) : threadError ? (
                        <ErrorState
                          title="Failed to refresh live thread"
                          message={threadError}
                          onRetry={() =>
                            fetchThreadMessages(
                              activeConversation.id,
                              activeConversation.contactName
                            )
                          }
                        />
                      ) : threadMessages.length === 0 ? (
                        <EmptyState
                          icon={<MessageCircle className="w-5 h-5" />}
                          title="No Messages Yet"
                          description="This conversation does not contain any persisted inbound or outbound messages."
                        />
                      ) : (
                        threadMessages.map((msg) => {
                          const isOutbound = msg.direction === 'outbound';
                          return (
                            <div
                              key={msg.id}
                              className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                            >
                              <div className="max-w-[88%] sm:max-w-[75%] space-y-1">
                                <div
                                  className={`text-[11px] text-slate-500 dark:text-slate-400 tabular-nums ${
                                    isOutbound ? 'text-right' : 'text-left'
                                  }`}
                                >
                                  <span>{msg.senderLabel}</span>
                                  {' · '}
                                  <span>{formatWhatsAppTimestamp(msg.createdAt)}</span>
                                </div>
                                <div
                                  className={`px-3.5 py-2.5 text-xs rounded-2xl leading-relaxed break-words ${
                                    isOutbound
                                      ? 'bg-violet-600 text-white rounded-tr-none'
                                      : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-none border border-slate-200 dark:border-slate-700'
                                  }`}
                                >
                                  {msg.content}
                                </div>
                                {msg.providerMessageId && (
                                  <div
                                    className={`text-[10px] font-mono text-slate-400 truncate ${
                                      isOutbound ? 'text-right' : 'text-left'
                                    }`}
                                  >
                                    Provider ID: {msg.providerMessageId}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                      <div ref={msgEndRef} />
                    </div>

                    {/* Message Composer */}
                    <div className="p-3 sm:p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                      {!sendReadiness.ready && sendReadiness.message && (
                        <AlertBanner
                          tone={
                            sendReadiness.reasonCode === 'PERMISSION_DENIED'
                              ? 'warning'
                              : 'info'
                          }
                          action={
                            sendReadiness.reasonCode === 'ACCOUNT_NOT_CONFIGURED' &&
                            permissions.canEdit ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setActiveTab('config')}
                              >
                                Configure API
                              </Button>
                            ) : undefined
                          }
                        >
                          {sendReadiness.message}
                        </AlertBanner>
                      )}

                      {sendError && (
                        <AlertBanner tone="error" onDismiss={() => setSendError(null)}>
                          {sendError}
                        </AlertBanner>
                      )}

                      <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label="WhatsApp reply message"
                          value={replyText}
                          onChange={(e) => {
                            setReplyText(e.target.value);
                            if (sendError) setSendError(null);
                          }}
                          disabled={!sendReadiness.ready || sending}
                          maxLength={WHATSAPP_TEXT_MAX_LENGTH}
                          placeholder={
                            sendReadiness.ready
                              ? 'Type a WhatsApp reply (sent via Meta Cloud API)...'
                              : 'Sending unavailable — see notice above'
                          }
                          className="nx-input min-h-[44px] flex-1 px-3.5 py-2 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white disabled:opacity-60 min-w-0"
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          size="md"
                          disabled={!sendReadiness.ready || !replyText.trim() || sending}
                          loading={sending}
                          leftIcon={<Send className="w-4 h-4" />}
                        >
                          <span className="hidden sm:inline">Send</span>
                        </Button>
                      </form>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                        <span>
                          Messages are dispatched through Meta Cloud API (`graph.facebook.com`)
                          and persisted only after provider acceptance.
                        </span>
                        <span className="font-mono tabular-nums">
                          {replyText.length} / {WHATSAPP_TEXT_MAX_LENGTH}
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            {/* Right Pane: Conversation Details & CRM/Lead Links */}
            {showDetailsPane && activeConversation && (
              <aside
                aria-label="Conversation contact details"
                className="w-full lg:w-80 shrink-0 overflow-y-auto"
              >
                <WhatsAppConversationDetailsPanel
                  conversation={activeConversation}
                  auditLogs={effectiveScopedData.auditLogs}
                  permissions={permissions}
                  onOpenCustomer360={handleOpenCustomer360}
                  onNavigateModule={handleNavigateModule}
                />
              </aside>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: MESSAGE TEMPLATES */}
      {activeTab === 'templates' && (
        <div className="space-y-4">
          <AlertBanner tone="info" title="WhatsApp Templates Directory">
            Displays persisted records from `whatsapp_templates`. Meta template approval status is
            read-only here; creating, editing, deleting, or syncing templates from Meta Business
            Manager requires external Meta setup and is not exposed via workspace REST endpoints.
          </AlertBanner>

          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 flex-1">
                <SearchInput
                  value={tplSearch}
                  onChange={(e) => {
                    setTplSearch(e.target.value);
                    setTplPage(1);
                  }}
                  onClear={() => {
                    setTplSearch('');
                    setTplPage(1);
                  }}
                  placeholder="Search templates or variables..."
                  aria-label="Search WhatsApp templates"
                />
                <Select
                  aria-label="Filter templates by category"
                  value={tplCategoryFilter}
                  onChange={(e) => {
                    setTplCategoryFilter(e.target.value);
                    setTplPage(1);
                  }}
                >
                  <option value="all">All Categories</option>
                  {templateCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter templates by status"
                  value={tplStatusFilter}
                  onChange={(e) => {
                    setTplStatusFilter(e.target.value);
                    setTplPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  {TEMPLATE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {formatTemplateStatusLabel(s)}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter templates by language"
                  value={tplLanguageFilter}
                  onChange={(e) => {
                    setTplLanguageFilter(e.target.value);
                    setTplPage(1);
                  }}
                >
                  <option value="all">All Languages</option>
                  {templateLanguages.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant={tplViewMode === 'table' ? 'primary' : 'secondary'}
                  onClick={() => setTplViewMode('table')}
                  leftIcon={<List className="w-3.5 h-3.5" />}
                >
                  Table
                </Button>
                <Button
                  size="sm"
                  variant={tplViewMode === 'cards' ? 'primary' : 'secondary'}
                  onClick={() => setTplViewMode('cards')}
                  leftIcon={<LayoutGrid className="w-3.5 h-3.5" />}
                >
                  Cards
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={handleExportTemplatesCsv}
                  disabled={filteredTemplates.length === 0}
                >
                  Export CSV
                </Button>
              </div>
            </div>
          </Card>

          {filteredTemplates.length === 0 ? (
            <EmptyState
              icon={<Layout className="w-6 h-6 text-violet-600 dark:text-violet-400" />}
              title="No WhatsApp Templates Found"
              description={
                enrichedTemplates.length === 0
                  ? 'No template rows exist in `whatsapp_templates` for this organization yet. Configure your Meta Business Account in API & Channels once ready.'
                  : 'No templates match your current search or filters.'
              }
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setActiveTab('config')}
                  leftIcon={<Settings className="w-3.5 h-3.5" />}
                >
                  Review API &amp; Channels
                </Button>
              }
            />
          ) : tplViewMode === 'table' ? (
            <Card padded={false}>
              <TableContainer>
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                      <th className="py-3 px-4 font-semibold">Template Name</th>
                      <th className="py-3 px-4 font-semibold">Category</th>
                      <th className="py-3 px-4 font-semibold">Language</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold">Variables</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedTemplates.map((tpl) => (
                      <tr
                        key={tpl.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          <div>{tpl.templateName}</div>
                          <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 truncate max-w-xs">
                            {tpl.previewText}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {tpl.category}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">
                          {tpl.language}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getTemplateStatusTone(tpl.status)}>
                            <TemplateStatusIcon status={tpl.status} />
                            <span>{formatTemplateStatusLabel(tpl.status)}</span>
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {tpl.variables.length > 0 ? tpl.variables.join(', ') : 'None'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                              onClick={() => setPreviewTemplate(tpl)}
                            >
                              Preview
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              leftIcon={<Copy className="w-3.5 h-3.5" />}
                              onClick={() => handleCopyText(tpl.previewText, 'Template text')}
                            >
                              Copy
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
              <div className="p-3 border-t border-slate-200 dark:border-slate-800">
                <TablePagination
                  currentPage={tplPagination.currentPage}
                  totalItems={tplPagination.totalItems}
                  pageSize={TEMPLATE_PAGE_SIZE}
                  onPageChange={setTplPage}
                />
              </div>
            </Card>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {paginatedTemplates.map((tpl) => (
                  <Card key={tpl.id} className="flex flex-col justify-between space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                          {tpl.templateName}
                        </h4>
                        <StatusBadge tone={getTemplateStatusTone(tpl.status)}>
                          <span>{formatTemplateStatusLabel(tpl.status)}</span>
                        </StatusBadge>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {tpl.category} · {tpl.language} ·{' '}
                        <span className="tabular-nums">{tpl.variables.length} variables</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3 leading-relaxed">
                        {tpl.previewText}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                        onClick={() => setPreviewTemplate(tpl)}
                      >
                        Preview
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        leftIcon={<Copy className="w-3.5 h-3.5" />}
                        onClick={() => handleCopyText(tpl.previewText, 'Template text')}
                      >
                        Copy Text
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
              <TablePagination
                currentPage={tplPagination.currentPage}
                totalItems={tplPagination.totalItems}
                pageSize={TEMPLATE_PAGE_SIZE}
                onPageChange={setTplPage}
              />
            </div>
          )}

          <WhatsAppTemplateDetailModal
            template={previewTemplate}
            onClose={() => setPreviewTemplate(null)}
            onCopyTemplate={(tpl) => handleCopyText(tpl.previewText, 'Template text')}
          />
        </div>
      )}

      {/* TAB 4: API & CHANNELS CONFIGURATION */}
      {activeTab === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <Card>
              <CardHeader
                title="Meta Cloud API Gateway Status"
                subtitle="Organization-scoped account identifiers (secrets are never returned by API)"
                icon={<ShieldCheck className="w-4 h-4" />}
              />
              <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Connection Status</dt>
                  <dd className="mt-1">
                    <StatusBadge tone={getAccountStatusTone(effectiveAccount?.status)}>
                      <span>
                        {effectiveAccount?.status === 'connected' ? 'Connected' : 'Pending'}
                      </span>
                    </StatusBadge>
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Health Status</dt>
                  <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                    {effectiveAccount?.healthStatus || 'unknown'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Phone Number ID</dt>
                  <dd className="mt-1 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {effectiveAccount?.phoneNumberId || 'Not configured'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Business Account ID</dt>
                  <dd className="mt-1 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {effectiveAccount?.wabaId || 'Not configured'}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Meta Webhook Callback URL
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Register this URL in Meta Business Manager to verify inbound webhooks and delivery
                  status callbacks (`GET/POST /api/webhooks/whatsapp/:orgId`).
                </p>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="truncate flex-1">{webhookUrl}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleCopyText(webhookUrl, 'Webhook URL')}
                    leftIcon={<Copy className="w-3.5 h-3.5" />}
                  >
                    Copy URL
                  </Button>
                </div>
              </div>
            </Card>

            {permissions.canEdit ? (
              <Card>
                <CardHeader
                  title="Update Meta Cloud API Credentials"
                  subtitle="Write-only credential vault; existing tokens are encrypted server-side and never displayed"
                  icon={<Settings className="w-4 h-4" />}
                />
                <form onSubmit={handleSaveConfig} className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      name="phoneNumberId"
                      label="Phone Number ID"
                      value={phoneNumberIdDraft}
                      onChange={(e) => setPhoneNumberIdDraft(e.target.value)}
                      error={configErrors.phoneNumberId}
                      placeholder="e.g. 1092837465"
                      mono
                      required
                    />
                    <Input
                      name="wabaId"
                      label="Business Account ID (WABA)"
                      value={wabaIdDraft}
                      onChange={(e) => setWabaIdDraft(e.target.value)}
                      error={configErrors.wabaId}
                      placeholder="e.g. 9876543210"
                      mono
                      required
                    />
                  </div>
                  <Input
                    name="accessToken"
                    type="password"
                    label="System User Access Token"
                    value={accessTokenDraft}
                    onChange={(e) => setAccessTokenDraft(e.target.value)}
                    error={configErrors.accessToken}
                    placeholder="Enter Meta permanent token (write-only)"
                    mono
                    required
                  />
                  <Input
                    name="webhookVerificationToken"
                    type="password"
                    label="Webhook Verify Token"
                    value={verifyTokenDraft}
                    onChange={(e) => setVerifyTokenDraft(e.target.value)}
                    error={configErrors.webhookVerificationToken}
                    placeholder="Minimum 6 characters"
                    mono
                    required
                  />
                  <Button type="submit" variant="primary" fullWidth loading={savingConfig}>
                    Save Configuration
                  </Button>
                </form>
              </Card>
            ) : (
              <AlertBanner tone="warning" title="Read-Only Access">
                Your role has view-only access to WhatsApp Hub. `whatsapp:edit` permission is
                required to update Meta Cloud API configuration.
              </AlertBanner>
            )}
          </div>

          {/* Connected Workspace Integrations */}
          <div className="space-y-4">
            <Card>
              <CardHeader
                title="Connected Workspace Modules"
                subtitle="Permission-gated cross-module workflows"
              />
              <div className="mt-4 space-y-3 text-xs">
                {permissions.canViewCrm && (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        CRM Customer 360°
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {effectiveScopedData.customers.length} customers available for thread linking
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleNavigateModule('crm')}
                    >
                      Open CRM
                    </Button>
                  </div>
                )}

                {permissions.canViewLeads && (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        Leads Pipeline
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {effectiveScopedData.leads.length} sales leads visible in pipeline
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleNavigateModule('leads')}
                    >
                      Open Leads
                    </Button>
                  </div>
                )}

                {permissions.canViewMarketing && (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">
                        Marketing Campaigns
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {effectiveScopedData.campaigns.length} WhatsApp-channel campaigns
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleNavigateModule('marketing-campaigns')}
                    >
                      Open Marketing
                    </Button>
                  </div>
                )}

                {permissions.canViewNotifications && (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Bell className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                        <span>Notifications Center</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Review workspace alerts and notification preferences
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleNavigateModule('notifications')}
                    >
                      Notifications
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
