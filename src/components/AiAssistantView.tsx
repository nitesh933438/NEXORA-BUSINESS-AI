import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Bot,
  History,
  MessageSquare,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import {
  resolveSplitPaneVisibility,
  SplitPaneMobileMode,
} from '../lib/uiComponents.ts';
import { AlertBanner, Button, StatusBadge } from './ui/index.ts';

interface Message {
  id: number;
  role: 'user' | 'model';
  content: string;
  createdAt: string;
}

interface Conversation {
  id: number;
  title: string;
  updatedAt: string;
}

export const AiAssistantView: React.FC = () => {
  const { activeOrg, apiRequest } = useWorkspace();
  const [prompt, setPrompt] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [convLoading, setConvLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [mobileMode, setMobileMode] = useState<SplitPaneMobileMode>('detail');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (activeOrg) {
      fetchConversations();
    }
  }, [activeOrg]);

  useEffect(() => {
    if (activeConvId) {
      fetchMessages(activeConvId);
    } else {
      setMessages([]);
    }
  }, [activeConvId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const fetchConversations = async () => {
    if (!activeOrg) return;
    setConvLoading(true);
    try {
      const data = await apiRequest(`/organizations/${activeOrg.id}/ai/conversations`);
      setConversations(data.conversations || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load AI conversation history.');
    } finally {
      setConvLoading(false);
    }
  };

  const fetchMessages = async (id: number) => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const data = await apiRequest(
        `/organizations/${activeOrg.id}/ai/conversations/${id}/messages`
      );
      setMessages(data.messages || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load messages for this conversation.');
    } finally {
      setLoading(false);
    }
  };

  const handleStartNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setError(null);
    setMobileMode('detail');
  };

  const handleSelectConversation = (id: number) => {
    setActiveConvId(id);
    setError(null);
    setMobileMode('detail');
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanMsg = prompt.trim();
    if (!cleanMsg || !activeOrg || loading) return;

    setPrompt('');
    setLoading(true);
    setError(null);
    setMobileMode('detail');

    const tempMsgId = Date.now();
    const tempMsg: Message = {
      id: tempMsgId,
      role: 'user',
      content: cleanMsg,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempMsg]);

    try {
      const data = await apiRequest(`/organizations/${activeOrg.id}/ai/chat`, {
        method: 'POST',
        body: {
          message: cleanMsg,
          conversationId: activeConvId || undefined,
        },
      });

      if (!activeConvId && data.conversationId) {
        setActiveConvId(data.conversationId);
        void fetchConversations();
      }

      const assistantMsg: Message = {
        id: Date.now() + 1,
        role: 'model',
        content: data.response,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempMsgId));
      setPrompt((prev) => (prev ? prev : cleanMsg));
      setError(err?.message || 'Failed to communicate with AI Assistant');
    } finally {
      setLoading(false);
    }
  };

  const splitState = resolveSplitPaneVisibility({
    viewportWidth,
    hasActiveSelection: Boolean(activeConvId),
    mobileMode,
  });

  return (
    <div className="min-h-[calc(100vh-12rem)] md:h-[calc(100vh-11rem)] flex flex-col md:flex-row gap-4 lg:gap-6 min-w-0">
      {/* Conversation History Pane (Persistent on md+ 768px+, full-width on mobile when mobileMode === 'list') */}
      {splitState.showListPane && (
        <aside
          aria-label="AI conversation history"
          className="nx-surface w-full md:w-64 lg:w-72 shrink-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden min-h-[26rem] md:min-h-0"
        >
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            {!splitState.isSideBySide && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setMobileMode('detail')}
                leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
              >
                Back to Chat
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              fullWidth={splitState.isSideBySide}
              onClick={handleStartNewChat}
              leftIcon={<Plus className="w-4 h-4" />}
            >
              New Chat
            </Button>
          </div>

          <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800/80 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Conversation Threads</span>
            <span className="font-mono tabular-nums">{conversations.length}</span>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {convLoading ? (
              <div className="text-center py-6">
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-violet-600 mx-auto" />
              </div>
            ) : conversations.length === 0 ? (
              <div className="text-center py-8 px-4 text-xs text-slate-500 dark:text-slate-400">
                No saved conversations yet. Start a prompt to create your first thread.
              </div>
            ) : (
              conversations.map((conv) => (
                <button
                  type="button"
                  key={conv.id}
                  onClick={() => handleSelectConversation(conv.id)}
                  className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-left rounded-lg transition-colors cursor-pointer ${
                    activeConvId === conv.id
                      ? 'bg-violet-600/10 text-violet-600 dark:text-violet-400 border border-violet-600/20'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-xs font-medium truncate">{conv.title}</span>
                </button>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Main Chat Pane */}
      {splitState.showDetailPane && (
        <section
          aria-label="AI Analyst conversation"
          className="nx-surface flex-1 min-w-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden min-h-[30rem] md:min-h-0"
        >
          {/* Chat Header */}
          <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Bot className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                  AI Business Analyst
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Connected to configured Gemini model
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!splitState.isSideBySide && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setMobileMode('list')}
                    leftIcon={<History className="w-3.5 h-3.5" />}
                    aria-label="View conversation history"
                  >
                    History ({conversations.length})
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleStartNewChat}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                    aria-label="Start new chat"
                  >
                    New
                  </Button>
                </>
              )}
              <div className="hidden sm:inline-flex">
                <StatusBadge tone="success">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Isolated Workspace Access</span>
                </StatusBadge>
              </div>
            </div>
          </div>

          {/* Messages Stream */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
          >
            {messages.length === 0 && !loading && (
              <div className="h-full flex flex-col items-center justify-center text-center space-y-4 py-6">
                <div className="w-12 h-12 rounded-2xl bg-violet-600/10 flex items-center justify-center">
                  <Sparkles className="w-6 h-6 text-violet-600 dark:text-violet-400" />
                </div>
                <div className="px-2">
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    How can I help analyze {activeOrg?.name || 'your workspace'} today?
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mt-1">
                    Ask me about your revenue metrics, low-stock SKUs, unpaid invoices, or operational tasks.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-lg">
                  {[
                    "What's my total revenue this month?",
                    'Show me low stock products',
                    'Summarize business performance',
                    "Who hasn't paid their invoices?",
                  ].map((q) => (
                    <button
                      type="button"
                      key={q}
                      onClick={() => setPrompt(q)}
                      className="min-h-[44px] p-3 text-left text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[90%] sm:max-w-[80%] space-y-1.5 ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`text-[10px] text-slate-500 dark:text-slate-400 ${
                      msg.role === 'user' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {msg.role === 'user' ? 'You' : 'NEXORA AI'} ·{' '}
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                  <div
                    className={`rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                      msg.role === 'user'
                        ? 'bg-violet-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start" role="status" aria-live="polite">
                <div className="space-y-1.5">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    NEXORA AI is thinking...
                  </div>
                  <div className="bg-slate-100 dark:bg-slate-800 rounded-2xl px-4 py-3 border border-slate-200 dark:border-slate-700">
                    <div className="flex gap-1">
                      <div className="w-1.5 h-1.5 rounded-full bg-violet-600 animate-bounce [animation-delay:-0.3s]" />
                      <div className="w-1.5 h-1.5 rounded-full bg-violet-600 animate-bounce [animation-delay:-0.15s]" />
                      <div className="w-1.5 h-1.5 rounded-full bg-violet-600 animate-bounce" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {error && (
              <AlertBanner tone="error" onDismiss={() => setError(null)}>
                {error}
              </AlertBanner>
            )}
          </div>

          {/* Prompt Composer */}
          <div className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
            <form onSubmit={handleSendMessage} className="flex items-center gap-2.5">
              <input
                type="text"
                aria-label="Business question prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={loading}
                placeholder="Type your business question..."
                className="nx-input min-h-[44px] flex-1 px-3.5 sm:px-4 py-2.5 text-xs sm:text-sm rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-violet-500 transition-colors min-w-0"
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={loading || !prompt.trim()}
                aria-label="Send prompt"
                leftIcon={<Send className="w-4 h-4" />}
              >
                <span className="hidden sm:inline">Send</span>
              </Button>
            </form>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-[10px] text-slate-400 dark:text-slate-500">
              <div className="flex items-center gap-1.5">
                <Terminal className="w-3 h-3" />
                <span>Multi-turn tool calling enabled</span>
              </div>
              <span aria-hidden="true">•</span>
              <span>Real-time DB synthesis</span>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
