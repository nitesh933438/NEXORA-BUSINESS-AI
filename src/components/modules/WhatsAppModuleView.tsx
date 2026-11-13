import React, { useState, useEffect, useRef } from 'react';
import { 
  MessageSquare, Send, ShieldCheck, MoreVertical, 
  Search, Filter, Plus, Phone, Settings, 
  CheckCircle2, AlertCircle, Clock, User, 
  Layout, MessageCircle, Paperclip, Smile
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type TabId = 'inbox' | 'config' | 'templates';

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
  const msgEndRef = useRef<HTMLDivElement>(null);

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
    } catch (err) { console.error(err); }
  };

  const fetchConversations = async () => {
    setLoading(true);
    try {
      const res = await apiRequest(`/organizations/${activeOrg?.id}/conversations`);
      setConversations(res.conversations || []);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  };

  const fetchMessages = async (convId: number) => {
    try {
      const res = await apiRequest(`/organizations/${activeOrg?.id}/conversations/${convId}/messages`);
      setMessages(res.messages || []);
    } catch (err) { console.error(err); }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || !activeConv || sending) return;

    setSending(true);
    try {
      const res = await apiRequest(`/organizations/${activeOrg?.id}/conversations/${activeConv.id}/messages`, {
        method: 'POST',
        body: { content: replyText }
      });
      
      if (res.message) {
        setMessages(prev => [...prev, res.message]);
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
        body: payload
      });
      setConfig(res.config);
      setActiveTab('inbox');
    } catch (err) {
      console.error('Failed to save config:', err);
    }
  };

  return (
    <div className="h-[calc(100vh-12rem)] flex flex-col space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">WhatsApp Hub</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Official Meta Business API integration & Unified Inbox</p>
        </div>
        <div className="flex items-center gap-2">
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium ${
            config?.status === 'connected' 
              ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' 
              : 'bg-amber-500/10 text-amber-600 border-amber-500/20'
          }`}>
            {config?.status === 'connected' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{config?.status === 'connected' ? 'API Connected' : 'Configuration Pending'}</span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'inbox', label: 'Unified Inbox', icon: MessageCircle },
          { id: 'templates', label: 'Message Templates', icon: Layout },
          { id: 'config', label: 'API Configuration', icon: Settings },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as TabId)}
            className={`flex items-center gap-2 px-6 py-3 text-xs font-bold transition-all border-b-2 ${
              activeTab === tab.id
                ? 'border-violet-600 text-violet-600'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <tab.icon className="w-4 h-4" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0">
        {activeTab === 'inbox' && (
          <div className="h-full flex gap-4">
            {/* Conversations Sidebar */}
            <div className="w-80 shrink-0 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input type="text" placeholder="Search conversations..." className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white" />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <div className="p-12 flex justify-center"><div className="animate-spin rounded-full h-5 w-5 border-b-2 border-violet-600"></div></div>
                ) : conversations.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 italic">No messages yet</div>
                ) : (
                  conversations.map(conv => (
                    <button 
                      key={conv.id} 
                      onClick={() => setActiveConv(conv)}
                      className={`w-full p-4 flex items-start gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${activeConv?.id === conv.id ? 'bg-violet-50 dark:bg-violet-900/10 ring-1 ring-inset ring-violet-500/20' : ''}`}
                    >
                      <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 border border-slate-200 dark:border-slate-700">
                        <User className="w-5 h-5 text-slate-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">Customer #{conv.customerId || 'Anon'}</span>
                          <span className="text-[10px] text-slate-400 whitespace-nowrap">{new Date(conv.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">Open this conversation to view its message history.</p>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className={`w-1.5 h-1.5 rounded-full ${conv.status === 'open' ? 'bg-violet-600' : 'bg-slate-400'}`}></span>
                          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{conv.status}</span>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Chat Area */}
            <div className="flex-1 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden relative shadow-sm">
              {!activeConv ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-12">
                  <div className="w-16 h-16 rounded-3xl bg-violet-600/10 flex items-center justify-center mb-4 text-violet-600">
                    <MessageSquare className="w-8 h-8" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Select a Conversation</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-xs">Pick a customer from the left to view history and send replies via WhatsApp Cloud API.</p>
                </div>
              ) : (
                <>
                  {/* Chat Header */}
                  <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-violet-600/10 flex items-center justify-center">
                        <Phone className="w-4 h-4 text-violet-600" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white">Customer #{activeConv.customerId || 'Unknown'}</h4>
                        <p className="text-[10px] text-emerald-600 font-medium flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                          WhatsApp conversation
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-400"><ShieldCheck className="w-4 h-4" /></button>
                      <button className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-400"><MoreVertical className="w-4 h-4" /></button>
                    </div>
                  </div>

                  {/* Messages List */}
                  <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-slate-50/30 dark:bg-slate-950/20">
                    {messages.map(msg => {
                      const isModel = msg.senderRole === 'employee' || msg.senderRole === 'system';
                      return (
                        <div key={msg.id} className={`flex ${isModel ? 'justify-end' : 'justify-start'}`}>
                          <div className={`max-w-[75%] space-y-1 ${isModel ? 'items-end' : 'items-start'}`}>
                            <div className={`text-[9px] text-slate-400 font-bold uppercase tracking-widest ${isModel ? 'text-right' : 'text-left'}`}>
                              {msg.senderRole} · {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </div>
                            <div className={`px-4 py-2.5 text-xs rounded-2xl shadow-sm leading-relaxed ${
                              isModel ? 'bg-violet-600 text-white rounded-tr-none' : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-none border border-slate-200 dark:border-slate-700'
                            }`}>
                              {msg.content}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    <div ref={msgEndRef} />
                  </div>

                  {/* Reply Input */}
                  <div className="p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
                    <form onSubmit={handleSendMessage} className="flex items-center gap-3">
                      <button type="button" className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"><Paperclip className="w-5 h-5" /></button>
                      <div className="flex-1 relative">
                        <input 
                          type="text" 
                          value={replyText}
                          onChange={e => setReplyText(e.target.value)}
                          placeholder="Type a message (respects 24h window)..." 
                          className="w-full pl-4 pr-10 py-2.5 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500"
                        />
                        <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><Smile className="w-4 h-4" /></button>
                      </div>
                      <button 
                        type="submit" 
                        disabled={!replyText.trim() || sending}
                        className="p-2.5 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white rounded-xl shadow-md shadow-violet-500/20 transition-all"
                      >
                        <Send className="w-5 h-5" />
                      </button>
                    </form>
                    <div className="mt-2 flex items-center justify-center gap-4 text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                      <div className="flex items-center gap-1.5"><ShieldCheck className="w-3 h-3" /><span>Meta Cloud API</span></div>
                      <span>•</span>
                      <div className="flex items-center gap-1.5"><Clock className="w-3 h-3" /><span>24-hour messaging policy applies</span></div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === 'config' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
                <Settings className="w-4 h-4 text-violet-600" />
                Meta Cloud API Credentials
              </h3>
              <form onSubmit={handleSaveConfig} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1.5 tracking-wider">Phone Number ID</label>
                    <input name="phoneNumberId" type="text" defaultValue={config?.phoneNumberId} placeholder="e.g. 1092837465" className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono" required />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1.5 tracking-wider">Business Account ID</label>
                    <input name="wabaId" type="text" defaultValue={config?.wabaId} placeholder="e.g. 9876543210" className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono" required />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1.5 tracking-wider">System User Access Token</label>
                  <input name="accessToken" type="password" placeholder="EAAB..." className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono" required />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1.5 tracking-wider">Webhook Verify Token</label>
                  <input name="webhookVerificationToken" type="password" placeholder="Create a strong verification token" className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono" required />
                </div>
                <button type="submit" className="w-full py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-lg transition-colors">Save Configuration</button>
              </form>
            </div>

            <div className="p-6 bg-emerald-500/5 border border-emerald-500/20 rounded-xl">
              <div className="flex items-start gap-4">
                <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-emerald-800 dark:text-emerald-400 mb-1">Webhook Configuration</h4>
                  <p className="text-[11px] text-emerald-700/70 dark:text-emerald-500/70 leading-relaxed mb-3">
                    Configure your Meta Business App with the following callback URL to receive real-time messages and delivery events.
                  </p>
                  <div className="flex items-center gap-2 p-2 bg-white dark:bg-slate-900 border border-emerald-500/20 rounded-lg font-mono text-[10px] text-slate-600 dark:text-slate-400">
                    <span className="truncate">{window.location.origin}/api/webhooks/whatsapp/{activeOrg?.id}</span>
                    <button type="button" onClick={() => navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/whatsapp/${activeOrg?.id}`)} className="ml-auto text-violet-600 font-bold uppercase">Copy</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'templates' && (
          <div className="py-20 flex flex-col items-center justify-center text-center bg-slate-50/50 dark:bg-slate-900/30 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl">
            <div className="p-4 rounded-full bg-violet-600/10 text-violet-600 mb-4">
              <Layout className="w-8 h-8" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">WhatsApp Message Templates</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm px-6 leading-relaxed">
              Synchronize approved templates from your Meta Business Manager. Use these to initiate conversations outside the 24-hour window.
            </p>
            <button className="mt-6 px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-bold rounded-lg transition-colors">
              Sync from Meta
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
