import React, { useState, useEffect } from 'react';
import { 
  Mail, Layout, Code, Eye, Save, 
  Trash2, Plus, Copy, FileText, Settings, AlertCircle, CheckCircle2 
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

export const EmailTemplatesView: React.FC = () => {
  const { activeOrg, apiRequest } = useWorkspace();
  const [templates, setTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<'visual' | 'code'>('visual');
  const [isCreating, setIsCreating] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('transactional');
  const [bodyHtml, setBodyHtml] = useState('');
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (activeOrg) {
      fetchTemplates();
    }
  }, [activeOrg]);

  const fetchTemplates = async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const data = await apiRequest(`/organizations/${activeOrg.id}/email-templates`);
      setTemplates(data.templates || []);
      if (data.templates?.length > 0 && !selectedTemplate && !isCreating) {
        setSelectedTemplate(data.templates[0]);
        setName(data.templates[0].name);
        setSubject(data.templates[0].subject);
        setCategory(data.templates[0].category);
        setBodyHtml(data.templates[0].bodyHtml || '');
      }
    } catch (err: any) {
      console.error('Failed to load email templates', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectTemplate = (t: any) => {
    setIsCreating(false);
    setSelectedTemplate(t);
    setName(t.name);
    setSubject(t.subject);
    setCategory(t.category);
    setBodyHtml(t.bodyHtml || '');
    setSuccessMsg(null);
    setErrorMsg(null);
  };

  const handleNewTemplate = () => {
    setSelectedTemplate(null);
    setIsCreating(true);
    setName('');
    setSubject('');
    setCategory('transactional');
    setBodyHtml('<h1>Welcome to Nexora</h1>\n<p>Hello {{name}},</p>\n<p>Your workspace is ready.</p>');
    setSuccessMsg(null);
    setErrorMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (isCreating || !selectedTemplate) {
        const data = await apiRequest(`/organizations/${activeOrg.id}/email-templates`, {
          method: 'POST',
          body: { name, subject, bodyHtml, category },
        });
        setTemplates(prev => [data.template, ...prev]);
        setSelectedTemplate(data.template);
        setIsCreating(false);
        setSuccessMsg('Template created successfully.');
      } else {
        const data = await apiRequest(`/organizations/${activeOrg.id}/email-templates/${selectedTemplate.id}`, {
          method: 'PUT',
          body: { name, subject, bodyHtml, category },
        });
        setTemplates(prev => prev.map(t => t.id === data.template.id ? data.template : t));
        setSelectedTemplate(data.template);
        setSuccessMsg('Template updated successfully.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save template');
    }
  };

  const handleDelete = async (id: number) => {
    if (!activeOrg || !window.confirm('Are you sure you want to delete this email template?')) return;
    try {
      await apiRequest(`/organizations/${activeOrg.id}/email-templates/${id}`, {
        method: 'DELETE',
      });
      setTemplates(prev => prev.filter(t => t.id !== id));
      if (selectedTemplate?.id === id) {
        setSelectedTemplate(null);
        setName('');
        setSubject('');
        setBodyHtml('');
      }
      setSuccessMsg('Template deleted successfully.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete template');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Email Templates</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Manage branded transactional and campaign communications</p>
        </div>
        <button 
          onClick={handleNewTemplate}
          className="flex items-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Template</span>
        </button>
      </div>

      {successMsg && (
        <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 text-xs rounded-lg">
          <CheckCircle2 className="w-4 h-4" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs rounded-lg">
          <AlertCircle className="w-4 h-4" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar: Template List */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-center justify-between">
              <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Workspace Templates</h3>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-violet-100 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400">{templates.length}</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[500px] overflow-y-auto">
              {loading ? (
                <div className="py-8 flex justify-center">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-violet-600"></div>
                </div>
              ) : templates.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">No templates found. Create your first template.</div>
              ) : (
                templates.map(t => (
                  <button 
                    key={t.id} 
                    onClick={() => handleSelectTemplate(t)}
                    className={`w-full p-4 flex items-start gap-3 text-left transition-colors ${selectedTemplate?.id === t.id ? 'bg-violet-50 dark:bg-violet-950/20 border-l-2 border-violet-600' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}
                  >
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 text-violet-600">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">{t.name}</h4>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] text-slate-400 uppercase font-mono">{t.category}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-[10px] text-slate-400">{new Date(t.createdAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                    {selectedTemplate?.id === t.id && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); handleDelete(t.id); }}
                        className="text-slate-400 hover:text-rose-600 p-1"
                        title="Delete template"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Editor */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm flex flex-col min-h-[500px]">
          {(selectedTemplate || isCreating) ? (
            <form onSubmit={handleSave} className="flex flex-col flex-1">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Template Name</label>
                    <input 
                      type="text" 
                      value={name} 
                      onChange={e => setName(e.target.value)} 
                      required
                      placeholder="e.g. Welcome Email"
                      className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Category</label>
                    <select 
                      value={category} 
                      onChange={e => setCategory(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    >
                      <option value="transactional">Transactional</option>
                      <option value="campaign">Campaign</option>
                      <option value="financial">Financial</option>
                      <option value="security">Security</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Email Subject Line</label>
                  <input 
                    type="text" 
                    value={subject} 
                    onChange={e => setSubject(e.target.value)} 
                    required
                    placeholder="e.g. Welcome to Nexora, {{name}}!"
                    className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-950/50">
                <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                  <button 
                    type="button"
                    onClick={() => setActiveTab('visual')}
                    className={`flex items-center gap-2 px-3 py-1.5 text-[10px] font-bold rounded-md transition-all ${activeTab === 'visual' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
                  >
                    <Layout className="w-3.5 h-3.5" />
                    Preview
                  </button>
                  <button 
                    type="button"
                    onClick={() => setActiveTab('code')}
                    className={`flex items-center gap-2 px-3 py-1.5 text-[10px] font-bold rounded-md transition-all ${activeTab === 'code' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
                  >
                    <Code className="w-3.5 h-3.5" />
                    HTML Body
                  </button>
                </div>
                <button 
                  type="submit"
                  className="flex items-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isCreating ? 'Create Template' : 'Save Changes'}</span>
                </button>
              </div>

              <div className="flex-1 p-5 flex flex-col">
                {activeTab === 'code' ? (
                  <textarea 
                    value={bodyHtml} 
                    onChange={e => setBodyHtml(e.target.value)}
                    required
                    placeholder="Enter raw HTML email template code here..."
                    className="w-full flex-1 min-h-[350px] p-3 font-mono text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white resize-y"
                  />
                ) : (
                  <div className="w-full flex-1 min-h-[350px] p-6 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 prose dark:prose-invert max-w-none overflow-y-auto">
                    <div dangerouslySetInnerHTML={{ __html: bodyHtml || '<p class="text-slate-400 italic">Empty template preview</p>' }} />
                  </div>
                )}
              </div>
            </form>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
              <div className="w-20 h-20 rounded-full bg-slate-50 dark:bg-slate-800 flex items-center justify-center mb-4 border border-slate-100 dark:border-slate-700">
                <Mail className="w-10 h-10 text-slate-300" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">No Template Selected</h3>
              <p className="text-xs text-slate-500 mt-2 max-w-sm leading-relaxed">
                Choose an email template from the sidebar or click "New Template" to create one.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
