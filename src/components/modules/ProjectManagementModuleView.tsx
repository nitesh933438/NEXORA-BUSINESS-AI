import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Filter,
  FolderKanban,
  GripVertical,
  Layout,
  List,
  MessageSquare,
  MoreVertical,
  Plus,
  Search,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type ViewMode = 'kanban' | 'list';

const KANBAN_STAGES = [
  { id: 'todo', label: 'To Do', color: 'bg-slate-500' },
  { id: 'in_progress', label: 'In Progress', color: 'bg-blue-500' },
  { id: 'review', label: 'Review', color: 'bg-amber-500' },
  { id: 'done', label: 'Done', color: 'bg-emerald-500' },
];

export const ProjectManagementModuleView: React.FC = () => {
  const { bundle, activeOrg, effectiveRole, apiRequest } = useWorkspace();
  
  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [activeProjectId, setActiveProjectId] = useState<number | 'all'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newPriority, setNewPriority] = useState('medium');
  const [newBudget, setNewBudget] = useState('5000');
  const [newDueDate, setNewDueDate] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setErrorMsg(null);
    try {
      await apiRequest(`/organizations/${activeOrg.id}/projects`, {
        method: 'POST',
        body: {
          name: newProjectName,
          description: newProjectDesc,
          clientName: newClientName,
          priority: newPriority,
          budget: newBudget,
          dueDate: newDueDate || undefined,
        },
      });
      setShowCreateModal(false);
      setNewProjectName('');
      setNewProjectDesc('');
      setNewClientName('');
      setNewDueDate('');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create project');
    }
  };

  const projects = bundle?.projects || [];
  const tasks = bundle?.tasks || [];
  const employees = bundle?.employees || [];

  const filteredTasks = useMemo(() => {
    return tasks.filter((t: any) => {
      const matchesProject = activeProjectId === 'all' || t.projectId === activeProjectId;
      const matchesSearch = !searchTerm || t.title.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesProject && matchesSearch;
    });
  }, [tasks, activeProjectId, searchTerm]);

  const handleMoveTask = async (taskId: number, newStatus: string) => {
    try {
      await apiRequest(`/organizations/${activeOrg?.id}/tasks/${taskId}/kanban`, {
        method: 'POST',
        body: { status: newStatus, sequence: 0 },
      });
    } catch (err: any) {
      console.error('Failed to move task:', err);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400 mb-1">
            <FolderKanban className="w-3.5 h-3.5" />
            <span>Phase 4 · Collaborative Project Operations</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Projects & Task Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Orchestrate business workflows with Kanban boards, cross-functional teams, and real-time status tracking.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              onClick={() => setViewMode('kanban')}
              className={`p-1.5 rounded-md transition-all ${viewMode === 'kanban' ? 'bg-white dark:bg-slate-800 text-violet-600 shadow-sm' : 'text-slate-500'}`}
            >
              <Layout className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-md transition-all ${viewMode === 'list' ? 'bg-white dark:bg-slate-800 text-violet-600 shadow-sm' : 'text-slate-500'}`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
          <button 
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Project</span>
          </button>
        </div>
      </div>

      {/* Project Selector & Search */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={String(activeProjectId)}
          onChange={(e) => setActiveProjectId(e.target.value === 'all' ? 'all' : Number(e.target.value))}
          className="px-3 py-2 text-xs font-bold rounded-lg nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white min-w-[200px]"
        >
          <option value="all">All Active Projects ({projects.length})</option>
          {projects.map((p: any) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>

        <div className="relative flex-1 max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search tasks by title..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
          />
        </div>
      </div>

      {/* Kanban View */}
      {viewMode === 'kanban' && (
        <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-hide">
          {KANBAN_STAGES.map((stage) => {
            const stageTasks = filteredTasks.filter((t: any) => t.status === stage.id);
            return (
              <div key={stage.id} className="flex-shrink-0 w-80 flex flex-col gap-3">
                <div className="flex items-center justify-between px-2">
                  <div className="flex items-center gap-2">
                    <div className={`w-2 h-2 rounded-full ${stage.color}`} />
                    <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">{stage.label}</h3>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                      {stageTasks.length}
                    </span>
                  </div>
                  <button className="text-slate-400 hover:text-slate-600"><MoreVertical className="w-4 h-4" /></button>
                </div>

                <div className="flex-1 flex flex-col gap-3 min-h-[400px]">
                  {stageTasks.map((task: any) => (
                    <div
                      key={task.id}
                      className="p-4 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:border-violet-500/30 transition-all group cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2 mb-2">
                         <h4 className="text-xs font-bold text-slate-900 dark:text-white leading-tight group-hover:text-violet-600">{task.title}</h4>
                         <button className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800"><GripVertical className="w-3 h-3 text-slate-400" /></button>
                      </div>
                      
                      <div className="flex items-center gap-2 mb-4">
                        <span className={`px-1.5 py-0.5 rounded-[4px] text-[9px] font-bold uppercase ${
                          task.priority === 'urgent' ? 'bg-rose-500/10 text-rose-600' :
                          task.priority === 'high' ? 'bg-amber-500/10 text-amber-600' :
                          'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}>
                          {task.priority}
                        </span>
                        {task.dueDate && (
                          <span className="flex items-center gap-1 text-[9px] text-slate-500 font-medium">
                            <Clock className="w-2.5 h-2.5" />
                            {task.dueDate}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between mt-auto">
                        <div className="flex -space-x-2">
                           <div className="w-6 h-6 rounded-full border-2 border-white dark:border-slate-900 bg-violet-100 dark:bg-violet-900/40 flex items-center justify-center text-[8px] font-bold text-violet-600">
                             {task.assigneeName?.[0]?.toUpperCase() || '?'}
                           </div>
                        </div>
                        <div className="flex items-center gap-2 text-slate-400">
                          <div className="flex items-center gap-1 text-[10px]">
                            <MessageSquare className="w-2.5 h-2.5" />
                            <span>0</span>
                          </div>
                          <div className="flex items-center gap-1 text-[10px]">
                            <Tag className="w-2.5 h-2.5" />
                            <span>0</span>
                          </div>
                        </div>
                      </div>

                      {/* Rapid Status Switcher for Simplicity (Real drag-drop would need a library like dnd-kit) */}
                      <div className="mt-4 pt-3 border-t border-slate-50 dark:border-slate-800 flex items-center gap-1">
                        {KANBAN_STAGES.filter(s => s.id !== task.status).map(s => (
                          <button
                            key={s.id}
                            onClick={(e) => { e.stopPropagation(); handleMoveTask(task.id, s.id); }}
                            className="flex-1 py-1 rounded text-[8px] font-bold bg-slate-50 dark:bg-slate-900 text-slate-500 hover:bg-violet-50 dark:hover:bg-violet-900/20 hover:text-violet-600"
                          >
                            To {s.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <button disabled title="Task creation is not connected in this release" className="w-full py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-[10px] font-bold text-slate-400 cursor-not-allowed">
                    Task creation unavailable
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* List View Placeholder */}
      {viewMode === 'list' && (
        <div className="nx-surface bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
           <table className="w-full text-left border-collapse text-xs">
             <thead>
               <tr className="bg-slate-50/50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                 <th className="py-3 px-5">Task Title</th>
                 <th className="py-3 px-5">Status</th>
                 <th className="py-3 px-5">Priority</th>
                 <th className="py-3 px-5">Assignee</th>
                 <th className="py-3 px-5">Due Date</th>
                 <th className="py-3 px-5 text-right">Actions</th>
               </tr>
             </thead>
             <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
               {filteredTasks.length === 0 ? (
                 <tr><td colSpan={6} className="py-12 text-center text-slate-500 italic">No tasks found.</td></tr>
               ) : (
                 filteredTasks.map((task: any) => (
                   <tr key={task.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                     <td className="py-3 px-5 font-bold text-slate-900 dark:text-white">{task.title}</td>
                     <td className="py-3 px-5">
                       <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] font-bold uppercase">{task.status}</span>
                     </td>
                     <td className="py-3 px-5">
                       <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] font-bold uppercase">{task.priority}</span>
                     </td>
                     <td className="py-3 px-5">{task.assigneeName}</td>
                     <td className="py-3 px-5">{task.dueDate}</td>
                     <td className="py-3 px-5 text-right"><MoreVertical className="w-4 h-4 text-slate-400 inline" /></td>
                   </tr>
                 ))
               )}
             </tbody>
           </table>
        </div>
      )}

      {/* Create Project Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create New Project"
        >
          <div className="nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Create New Project</h3>
              <button onClick={() => setShowCreateModal(false)} aria-label="Close modal" className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"><X className="w-5 h-5" /></button>
            </div>

            {errorMsg && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs rounded-lg">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Project Name *</label>
                <input 
                  type="text"
                  value={newProjectName}
                  onChange={e => setNewProjectName(e.target.value)}
                  required
                  placeholder="e.g. Q4 Brand Redesign"
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Client Name</label>
                  <input 
                    type="text"
                    value={newClientName}
                    onChange={e => setNewClientName(e.target.value)}
                    placeholder="e.g. Acme Corp"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Priority</label>
                  <select 
                    value={newPriority}
                    onChange={e => setNewPriority(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Budget ($)</label>
                  <input 
                    type="number"
                    value={newBudget}
                    onChange={e => setNewBudget(e.target.value)}
                    placeholder="5000"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Due Date</label>
                  <input 
                    type="date"
                    value={newDueDate}
                    onChange={e => setNewDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Description</label>
                <textarea 
                  value={newProjectDesc}
                  onChange={e => setNewProjectDesc(e.target.value)}
                  rows={3}
                  placeholder="Project scope and objectives..."
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button 
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg shadow-sm"
                >
                  Create Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
