import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  MessageSquarePlus,
  Plus,
  Search,
  Sparkles,
  Target,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

const PIPELINE_STAGES = [
  { id: 'new', label: 'New Inquiry' },
  { id: 'qualified', label: 'Qualified' },
  { id: 'proposal', label: 'Proposal Sent' },
  { id: 'negotiation', label: 'Negotiation' },
  { id: 'won', label: 'Won / Converted' },
  { id: 'lost', label: 'Closed Lost' },
] as const;

export const LeadsModuleView: React.FC = () => {
  const { bundle, apiRequest, formatCurrency } = useWorkspace();

  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<any | null>(null);
  const [formState, setFormState] = useState({
    title: '',
    contactName: '',
    email: '',
    phone: '',
    company: '',
    source: 'Inbound Web',
    stage: 'qualified',
    priority: 'medium',
    estimatedValue: '15000',
    assignedEmployeeId: '',
    followUpDate: '',
    notes: '',
    activityNote: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [convertingId, setConvertingId] = useState<number | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  // Selected Lead Timeline Drawer
  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [newTimelineNote, setNewTimelineNote] = useState('');

  const allLeads = bundle?.leads || [];
  const employees = bundle?.employees || [];

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allLeads.filter((l: any) => {
      if (stageFilter !== 'all' && l.stage !== stageFilter) return false;
      if (priorityFilter !== 'all' && (l.priority || 'medium') !== priorityFilter) return false;
      if (!q) return true;
      return (
        (l.title || '').toLowerCase().includes(q) ||
        (l.contactName || '').toLowerCase().includes(q) ||
        (l.email || '').toLowerCase().includes(q) ||
        (l.company || '').toLowerCase().includes(q) ||
        (l.assignedToName || '').toLowerCase().includes(q)
      );
    });
  }, [allLeads, searchQuery, stageFilter, priorityFilter]);

  const pipelineStats = useMemo(() => {
    const totalValue = allLeads.reduce(
      (sum: number, l: any) => sum + Number(l.estimatedValue || 0),
      0
    );
    const wonLeads = allLeads.filter((l: any) => l.stage === 'won' || Boolean(l.convertedCustomerId));
    const wonValue = wonLeads.reduce(
      (sum: number, l: any) => sum + Number(l.estimatedValue || 0),
      0
    );
    const conversionRate =
      allLeads.length > 0 ? Math.round((wonLeads.length / allLeads.length) * 100) : 0;

    return {
      totalCount: allLeads.length,
      totalValue,
      wonCount: wonLeads.length,
      wonValue,
      conversionRate,
    };
  }, [allLeads]);

  const openCreateLead = () => {
    setEditingLead(null);
    setFormState({
      title: '',
      contactName: '',
      email: '',
      phone: '',
      company: '',
      source: 'Inbound Web',
      stage: 'qualified',
      priority: 'high',
      estimatedValue: '18500',
      assignedEmployeeId: employees[0]?.id ? String(employees[0].id) : '',
      followUpDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
      notes: '',
      activityNote: '',
    });
    setFeedbackError(null);
    setModalOpen(true);
  };

  const openEditLead = (lead: any) => {
    setEditingLead(lead);
    setFormState({
      title: lead.title || '',
      contactName: lead.contactName || '',
      email: lead.email || '',
      phone: lead.phone || '',
      company: lead.company || '',
      source: lead.source || 'Inbound Web',
      stage: lead.stage || 'qualified',
      priority: lead.priority || 'medium',
      estimatedValue: String(lead.estimatedValue || '0'),
      assignedEmployeeId: lead.assignedEmployeeId ? String(lead.assignedEmployeeId) : '',
      followUpDate: lead.followUpDate || '',
      notes: lead.notes || '',
      activityNote: '',
    });
    setFeedbackError(null);
    setModalOpen(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const payload = {
        ...formState,
        assignedEmployeeId: formState.assignedEmployeeId
          ? Number(formState.assignedEmployeeId)
          : null,
      };
      if (editingLead) {
        const res = await apiRequest(`/leads/${editingLead.id}`, {
          method: 'PUT',
          body: payload,
        });
        setFeedbackSuccess(`Updated lead "${formState.title}".`);
        if (selectedLead && selectedLead.id === editingLead.id) {
          setSelectedLead(res.lead);
        }
      } else {
        await apiRequest('/leads', {
          method: 'POST',
          body: payload,
        });
        setFeedbackSuccess(`Created pipeline opportunity "${formState.title}".`);
      }
      setModalOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to save lead.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickStageUpdate = async (lead: any, nextStage: string) => {
    setFeedbackError(null);
    try {
      const res = await apiRequest(`/leads/${lead.id}`, {
        method: 'PUT',
        body: {
          title: lead.title,
          contactName: lead.contactName,
          email: lead.email,
          phone: lead.phone,
          company: lead.company,
          source: lead.source,
          stage: nextStage,
          priority: lead.priority || 'medium',
          estimatedValue: lead.estimatedValue,
          assignedEmployeeId: lead.assignedEmployeeId,
          followUpDate: lead.followUpDate,
          notes: lead.notes,
          activityNote: `Moved stage from ${lead.stage} to ${nextStage}`,
        },
      });
      setFeedbackSuccess(`Moved "${lead.title}" to ${nextStage.toUpperCase()}.`);
      if (selectedLead?.id === lead.id) {
        setSelectedLead(res.lead);
      }
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to update lead stage.');
    }
  };

  const handleConvertLead = async (lead: any) => {
    setConvertingId(lead.id);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const res = await apiRequest(`/leads/${lead.id}/convert`, {
        method: 'POST',
      });
      setFeedbackSuccess(
        `Converted "${lead.title}" into Customer "${res.customer?.name}" (#${res.customer?.id}).`
      );
      if (selectedLead?.id === lead.id) {
        setSelectedLead(res.lead);
      }
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to convert lead.');
    } finally {
      setConvertingId(null);
    }
  };

  const handleAddTimelineActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !newTimelineNote.trim()) return;
    setSubmitting(true);
    try {
      const res = await apiRequest(`/leads/${selectedLead.id}`, {
        method: 'PUT',
        body: {
          title: selectedLead.title,
          contactName: selectedLead.contactName,
          email: selectedLead.email,
          phone: selectedLead.phone,
          company: selectedLead.company,
          source: selectedLead.source,
          stage: selectedLead.stage,
          priority: selectedLead.priority,
          estimatedValue: selectedLead.estimatedValue,
          assignedEmployeeId: selectedLead.assignedEmployeeId,
          followUpDate: selectedLead.followUpDate,
          notes: selectedLead.notes,
          activityNote: newTimelineNote.trim(),
        },
      });
      setSelectedLead(res.lead);
      setNewTimelineNote('');
      setFeedbackSuccess('Logged activity to lead timeline.');
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to add timeline note.');
    } finally {
      setSubmitting(false);
    }
  };

  const parseTimeline = (lead: any) => {
    try {
      return JSON.parse(lead?.activityTimelineJson || '[]');
    } catch {
      return [];
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 mb-1">
            <span>Module 04 · Lead &amp; Pipeline Velocity</span>
            <span>·</span>
            <span>Automated CRM Conversion Engine</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Lead Pipeline &amp; Qualification Matrix
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Capture inbound deals, assign owners, track follow-up dates, and atomically convert qualified leads into CRM customers.
          </p>
        </div>

        <button
          onClick={openCreateLead}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors shadow-sm cursor-pointer self-start lg:self-auto"
        >
          <Plus className="w-4 h-4" />
          Capture New Lead
        </button>
      </div>

      {feedbackError && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between">
          <span>{feedbackError}</span>
          <button onClick={() => setFeedbackError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {feedbackSuccess}
          </span>
          <button onClick={() => setFeedbackSuccess(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pipeline Conversion Reporting Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Total Pipeline Opportunities</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {pipelineStats.totalCount}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Across {PIPELINE_STAGES.length} configurable stages
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Gross Pipeline Value</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 mt-1">
            {formatCurrency(pipelineStats.totalValue)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Estimated deal value in active funnel
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Won &amp; Converted Value</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {formatCurrency(pipelineStats.wonValue)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {pipelineStats.wonCount} deals converted to CRM customers
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Lead-to-Customer Conversion Rate</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {pipelineStats.conversionRate}%
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Real-time conversion efficiency
          </div>
        </div>
      </div>

      {/* Stage Filter & Search */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setStageFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              stageFilter === 'all'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            All Stages ({allLeads.length})
          </button>
          {PIPELINE_STAGES.map((st) => {
            const count = allLeads.filter((l: any) => l.stage === st.id).length;
            return (
              <button
                key={st.id}
                onClick={() => setStageFilter(st.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-mono cursor-pointer ${
                  stageFilter === st.id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'bg-slate-100/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400'
                }`}
              >
                {st.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="all">All Priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search deal title, contact, assignee..."
              className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white w-60"
            />
          </div>
        </div>
      </div>

      {/* Lead Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 overflow-hidden">
        {filteredLeads.length === 0 ? (
          <div className="p-12 text-center">
            <Target className="w-8 h-8 text-indigo-500 mx-auto mb-3 opacity-80" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              No Leads Found in Selected Stage
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
              Create a new lead to assign sales representatives, schedule follow-ups, and convert won deals into CRM accounts.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-mono uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Deal &amp; Contact</th>
                  <th className="py-3 px-4">Source &amp; Priority</th>
                  <th className="py-3 px-4">Pipeline Stage</th>
                  <th className="py-3 px-4">Assigned To &amp; Follow-Up</th>
                  <th className="py-3 px-4 text-right">Est. Value</th>
                  <th className="py-3 px-4 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                {filteredLeads.map((l: any) => (
                  <tr
                    key={l.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{l.title}</div>
                      <div className="text-slate-500 text-[11px] mt-0.5">
                        {l.contactName} {l.company ? `· ${l.company}` : ''} ·{' '}
                        <span className="font-mono">{l.email}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-slate-700 dark:text-slate-300">{l.source}</div>
                      <span
                        className={`inline-block mt-0.5 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                          l.priority === 'urgent' || l.priority === 'high'
                            ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {l.priority || 'medium'} priority
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <select
                        value={l.stage}
                        onChange={(e) => handleQuickStageUpdate(l, e.target.value)}
                        className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono uppercase text-slate-800 dark:text-slate-200"
                      >
                        {PIPELINE_STAGES.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-slate-800 dark:text-slate-200 font-medium">
                        {l.assignedToName || 'Unassigned'}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1 mt-0.5">
                        <Calendar className="w-3 h-3 text-indigo-500" />
                        <span>{l.followUpDate || 'No follow-up'}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(l.estimatedValue || 0)}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => setSelectedLead(l)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] cursor-pointer"
                        >
                          <Clock className="w-3 h-3" />
                          Timeline
                        </button>
                        <button
                          onClick={() => openEditLead(l)}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {l.convertedCustomerId ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-mono text-[11px]">
                            <UserCheck className="w-3 h-3" />
                            Customer #{l.convertedCustomerId}
                          </span>
                        ) : (
                          <button
                            disabled={convertingId === l.id}
                            onClick={() => handleConvertLead(l)}
                            className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            {convertingId === l.id ? 'Converting...' : 'Convert to Customer'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Lead Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 mb-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingLead ? `Edit Lead — ${editingLead.title}` : 'Capture New Sales Opportunity'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Assign to an active workspace employee and set estimated value &amp; follow-up date.
                </p>
              </div>
              <button onClick={() => setModalOpen(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLead} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Opportunity / Deal Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.title}
                    onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                    placeholder="e.g., Q4 Multi-Branch POS Rollout"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Contact Person *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.contactName}
                    onChange={(e) => setFormState({ ...formState, contactName: e.target.value })}
                    placeholder="e.g., Rohan Deshmukh"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Contact Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={formState.email}
                    onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                    placeholder="rohan@enterprise.co"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={formState.phone}
                    onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                    placeholder="+91 98200 11223"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Company Name
                  </label>
                  <input
                    type="text"
                    value={formState.company}
                    onChange={(e) => setFormState({ ...formState, company: e.target.value })}
                    placeholder="Deshmukh Retail Group"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Lead Source
                  </label>
                  <input
                    type="text"
                    value={formState.source}
                    onChange={(e) => setFormState({ ...formState, source: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Pipeline Stage
                  </label>
                  <select
                    value={formState.stage}
                    onChange={(e) => setFormState({ ...formState, stage: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  >
                    {PIPELINE_STAGES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Priority
                  </label>
                  <select
                    value={formState.priority}
                    onChange={(e) => setFormState({ ...formState, priority: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Est. Value
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formState.estimatedValue}
                    onChange={(e) => setFormState({ ...formState, estimatedValue: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Assign to Workspace Employee
                  </label>
                  <select
                    value={formState.assignedEmployeeId}
                    onChange={(e) =>
                      setFormState({ ...formState, assignedEmployeeId: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="">Unassigned</option>
                    {employees.map((emp: any) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.designation})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Follow-Up Reminder Date
                  </label>
                  <input
                    type="date"
                    value={formState.followUpDate}
                    onChange={(e) => setFormState({ ...formState, followUpDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Qualification Notes
                </label>
                <textarea
                  rows={2}
                  value={formState.notes}
                  onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                  placeholder="Budget confirmed, decision timeline, technical requirements..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
                >
                  {submitting ? 'Saving...' : editingLead ? 'Save Lead' : 'Create Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lead Timeline & Conversion Drawer */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 p-6 overflow-y-auto space-y-6">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-widest text-indigo-500">
                  Lead Activity Timeline &amp; Conversion
                </span>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                  {selectedLead.title}
                </h2>
              </div>
              <button
                onClick={() => setSelectedLead(null)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Contact:</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {selectedLead.contactName} ({selectedLead.email})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Estimated Value:</span>
                <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                  {formatCurrency(selectedLead.estimatedValue || 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Assigned Owner:</span>
                <span className="text-slate-800 dark:text-slate-200">
                  {selectedLead.assignedToName || 'Unassigned'}
                </span>
              </div>
              {!selectedLead.convertedCustomerId && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
                  <button
                    onClick={() => handleConvertLead(selectedLead)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Convert Qualified Lead to Customer
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Log New Activity Note */}
            <form onSubmit={handleAddTimelineActivity} className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Log Call / Discovery / Follow-up Note
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newTimelineNote}
                  onChange={(e) => setNewTimelineNote(e.target.value)}
                  placeholder="e.g., Completed pricing walkthrough with procurement lead..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  Log
                </button>
              </div>
            </form>

            {/* Timeline Entries */}
            <div className="space-y-3">
              <h4 className="text-xs font-mono uppercase tracking-wider text-slate-500">
                Chronological Activity History
              </h4>
              {parseTimeline(selectedLead).length === 0 ? (
                <div className="text-xs text-slate-500 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  No timeline entries logged yet.
                </div>
              ) : (
                parseTimeline(selectedLead)
                  .slice()
                  .reverse()
                  .map((entry: any, i: number) => (
                    <div
                      key={i}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 uppercase text-[10px]">
                          {entry.action || 'ACTIVITY'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : ''}
                        </span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{entry.note}</p>
                      <div className="text-[11px] font-mono text-slate-400">
                        Actor: {entry.actor || 'Workspace Member'}
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
