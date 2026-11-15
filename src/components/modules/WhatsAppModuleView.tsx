import React, { useState, useEffect, useRef } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Layout,
  MessageCircle,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  resolveSplitPaneVisibility,
  SplitPaneMobileMode,
} from '../../lib/uiComponents.ts';
import {
  Button,
  EmptyState,
  Input,
  StatusBadge,
  Tabs,
} from '../ui/index.ts';

type TabId = 'inbox' | 'templates' | 'config';

export const WhatsAppModuleView: React.FC = () => {
  const { activeOrg, apiRequest } = useWorkspace();
  const [activeTab, setActiveTab] = useState<TabId>('inbox');
  const [conversations, setConversations] = useState<any[]>([]);
  const [activeConv, setActiveConv] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [config, setConfig] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [mobileMode, setMobileMode] = useState<SplitPaneMobileMode>('list');
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (activeOrg) {
      fetchConfig();
      fetchConversations();
    }
  }, [activeOrg]);

  useEffect(() => {
    if (activeConv) {
      fetchMessages(activeConv.id);
    }
  }, [activeConv]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const fetchConfig = async () => {
    try {
      const res = await apiRequest(`/organizations/${activeOrg?.id}/whatsapp/config`);
      setConfig(res.config);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchConversations = async () => {
    setLoading(true);
    try {
      const res = await apiRequest(`/organizations/${activeOrg?.id}/conversations`);
      setConversations(res.conversations || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchMessages = async (convId: number) => {
    try {
      const res = await apiRequest(
        `/organizations/${activeOrg?.id}/conversations/${convId}/messages`
      );
      setMessages(res.messages || []);
    } catch (err) {
      console.error(err);
    }
  };

  const handleSelectConversation = (conv: any) => {
    setActiveConv(conv);
    setMobileMode('detail');
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || !activeConv || sending) return;

    setSending(true);
    try {
      const res = await apiRequest(
        `/organizations/${activeOrg?.id}/conversations/${activeConv.id}/messages`,
        {
          method: 'POST',
          body: { content: replyText },
        }
      );

      if (res.message) {
        setMessages((prev) => [...prev, res.message]);
        setReplyText('');
      }
    } catch (err) {
      console.error('Failed to send message:', err);
    } finally {
      setSending(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget as HTMLFormElement);
    const payload = {
      phoneNumberId: formData.get('phoneNumberId'),
      wabaId: formData.get('wabaId'),
      accessToken: formData.get('accessToken'),
      webhookVerificationToken: formData.get('webhookVerificationToken'),
      status: 'connected',
    };

    try {
      const res = await apiRequest(`/organizations/${activeOrg?.id}/whatsapp/config`, {
        method: 'POST',
        body: payload,
      });
      setConfig(res.config);
      setActiveTab('inbox');
    } catch (err) {
      console.error('Failed to save config:', err);
    }
  };

  const filteredConversations = conversations.filter((conv) => {
    if (!searchQuery.trim()) return true;
    const label = `Customer #${conv.customerId || 'Anon'} ${conv.status || ''}`.toLowerCase();
    return label.includes(searchQuery.trim().toLowerCase());
  });

  const splitState = resolveSplitPaneVisibility({
    viewportWidth,
    hasActiveSelection: Boolean(activeConv),
    mobileMode,
  });

  return (
    <div className="min-h-[calc(100vh-12rem)] flex flex-col space-y-4 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white truncate">
            WhatsApp Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Official Meta Business API integration & Unified Inbox
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <StatusBadge tone={config?.status === 'connected' ? 'success' : 'warning'}>
            {config?.status === 'connected' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5" />
            )}
            <span>
              {config?.status === 'connected' ? 'API Connected' : 'Configuration Pending'}
            </span>
          </StatusBadge>
        </div>
      </div>

      {/* Accessible Responsive Tabs */}
      <Tabs<TabId>
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="WhatsApp Hub sections"
        tabs={[
          {
            id: 'inbox',
            label: 'Unified Inbox',
            icon: <MessageCircle className="w-4 h-4" />,
            badge: conversations.length,
          },
          {
            id: 'templates',
            label: 'Message Templates',
            icon: <Layout className="w-4 h-4" />,
          },
          {
            id: 'config',
            label: 'API Configuration',
            icon: <Settings className="w-4 h-4" />,
          },
        ]}
      />

      <div className="flex-1 min-h-0">
        {activeTab === 'inbox' && (
          <div className="min-h-[28rem] md:h-[calc(100vh-16rem)] flex flex-col md:flex-row gap-4 min-w-0">
            {/* Conversations List Pane */}
            {splitState.showListPane && (
              <aside
                aria-label="WhatsApp conversations list"
                className="nx-surface w-full md:w-72 lg:w-80 shrink-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden min-h-[26rem] md:min-h-0"
              >
                <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      aria-label="Search WhatsApp conversations"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search conversations..."
                      className="nx-input min-h-[44px] sm:min-h-[38px] w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <Button
                    variant="icon"
                    size="sm"
                    onClick={fetchConversations}
                    aria-label="Refresh conversations"
                    title="Refresh conversations"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {loading ? (
                    <div className="p-12 flex justify-center">
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-violet-600" />
                    </div>
                  ) : filteredConversations.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      No conversations found.
                    </div>
                  ) : (
                    filteredConversations.map((conv) => (
                      <button
                        type="button"
                        key={conv.id}
                        onClick={() => handleSelectConversation(conv)}
                        className={`w-full min-h-[64px] p-3.5 sm:p-4 flex items-start gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer ${
                          activeConv?.id === conv.id
                            ? 'bg-violet-50 dark:bg-violet-900/15 ring-1 ring-inset ring-violet-500/20'
                            : ''
                        }`}
                      >
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 border border-slate-200 dark:border-slate-700">
                          <User className="w-5 h-5 text-slate-400" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              Customer #{conv.customerId || 'Anon'}
                            </span>
                            <span className="text-[10px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
                              {new Date(conv.lastMessageAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Open this conversation to view its message history.
                          </p>
                          <div className="mt-1 flex items-center gap-1.5">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                conv.status === 'open' ? 'bg-violet-600' : 'bg-slate-400'
                              }`}
                            />
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              {conv.status}
                            </span>
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </aside>
            )}

            {/* Chat Detail Pane */}
            {splitState.showDetailPane && (
              <section
                aria-label="WhatsApp conversation thread"
                className="nx-surface flex-1 min-w-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden relative min-h-[28rem] md:min-h-0"
              >
                {!activeConv ? (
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
                    <div className="w-14 h-14 rounded-2xl bg-violet-600/10 flex items-center justify-center mb-4 text-violet-600 dark:text-violet-400">
                      <MessageSquare className="w-7 h-7" />
                    </div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      Select a Conversation
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                      Pick a customer thread to view message history and send replies via WhatsApp Cloud API.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Chat Header */}
                    <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-950/50">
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
                            Customer #{activeConv.customerId || 'Unknown'}
                          </h4>
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            <span>WhatsApp conversation</span>
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge tone="info">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Encrypted Webhook</span>
                        </StatusBadge>
                      </div>
                    </div>

                    {/* Messages List */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/30 dark:bg-slate-950/20">
                      {messages.map((msg) => {
                        const isModel =
                          msg.senderRole === 'employee' || msg.senderRole === 'system';
                        return (
                          <div
                            key={msg.id}
                            className={`flex ${isModel ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[88%] sm:max-w-[75%] space-y-1 ${
                                isModel ? 'items-end' : 'items-start'
                              }`}
                            >
                              <div
                                className={`text-[10px] text-slate-400 font-semibold uppercase tracking-wider ${
                                  isModel ? 'text-right' : 'text-left'
                                }`}
                              >
                                {msg.senderRole} ·{' '}
                                {new Date(msg.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </div>
                              <div
                                className={`px-4 py-2.5 text-xs rounded-2xl leading-relaxed break-words ${
                                  isModel
                                    ? 'bg-violet-600 text-white rounded-tr-none'
                                    : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-none border border-slate-200 dark:border-slate-700'
                                }`}
                              >
                                {msg.content}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      <div ref={msgEndRef} />
                    </div>

                    {/* Reply Input */}
                    <div className="p-3 sm:p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
                      <form onSubmit={handleSendMessage} className="flex items-center gap-2.5">
                        <input
                          type="text"
                          aria-label="WhatsApp reply message"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Type a message (respects 24h window)..."
                          className="nx-input min-h-[44px] flex-1 px-3.5 sm:px-4 py-2.5 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white min-w-0"
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          size="md"
                          disabled={!replyText.trim() || sending}
                          loading={sending}
                          aria-label="Send WhatsApp message"
                          leftIcon={<Send className="w-4 h-4" />}
                        >
                          <span className="hidden sm:inline">Send</span>
                        </Button>
                      </form>
                      <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-[10px] font-medium text-slate-400 dark:text-slate-500">
                        <div className="flex items-center gap-1.5">
                          <ShieldCheck className="w-3 h-3" />
                          <span>Meta Cloud API</span>
                        </div>
                        <span aria-hidden="true">•</span>
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3 h-3" />
                          <span>24-hour messaging policy applies</span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}
          </div>
        )}

        {activeTab === 'config' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="nx-surface p-4 sm:p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                <Settings className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                Meta Cloud API Credentials
              </h3>
              <form onSubmit={handleSaveConfig} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    name="phoneNumberId"
                    label="Phone Number ID"
                    defaultValue={config?.phoneNumberId}
                    placeholder="e.g. 1092837465"
                    mono
                    required
                  />
                  <Input
                    name="wabaId"
                    label="Business Account ID"
                    defaultValue={config?.wabaId}
                    placeholder="e.g. 9876543210"
                    mono
                    required
                  />
                </div>
                <Input
                  name="accessToken"
                  type="password"
                  label="System User Access Token"
                  placeholder="EAAB..."
                  mono
                  required
                />
                <Input
                  name="webhookVerificationToken"
                  type="password"
                  label="Webhook Verify Token"
                  placeholder="Create a strong verification token"
                  mono
                  required
                />
                <Button type="submit" variant="primary" fullWidth>
                  Save Configuration
                </Button>
              </form>
            </div>

            <div className="p-4 sm:p-6 bg-emerald-500/5 border border-emerald-500/20 rounded-xl">
              <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 w-fit">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-bold text-emerald-800 dark:text-emerald-400 mb-1">
                    Webhook Configuration
                  </h4>
                  <p className="text-xs text-emerald-700/80 dark:text-emerald-400/80 leading-relaxed mb-3">
                    Configure your Meta Business App with the following callback URL to receive real-time messages and delivery events.
                  </p>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 bg-white dark:bg-slate-900 border border-emerald-500/20 rounded-lg font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="truncate flex-1">
                      {typeof window !== 'undefined' ? window.location.origin : ''}/api/webhooks/whatsapp/{activeOrg?.id}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        navigator.clipboard.writeText(
                          `${window.location.origin}/api/webhooks/whatsapp/${activeOrg?.id}`
                        )
                      }
                    >
                      Copy URL
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'templates' && (
          <EmptyState
            icon={<Layout className="w-6 h-6 text-violet-600 dark:text-violet-400" />}
            title="WhatsApp Message Templates"
            description="Configure your Meta Cloud API credentials to synchronize approved templates from your Meta Business Manager and initiate conversations outside the 24-hour customer care window."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setActiveTab('config')}
                leftIcon={<Settings className="w-4 h-4" />}
              >
                Review Meta API Configuration
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
};
