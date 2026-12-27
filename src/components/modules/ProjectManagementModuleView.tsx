import React, { useCallback, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  FolderKanban,
  History,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  ShieldAlert,
  Target,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { getTodayIsoDate } from '../../lib/crmModule.ts';
import {
  buildProjectsCsv,
  buildTasksCsv,
  canTransitionTaskStatus,
  computeProjectsOverviewMetrics,
  enrichProjects,
  enrichTasks,
  filterAndSortProjects,
  filterAndSortTasks,
  formatPriorityLabel,
  formatProjectStatusLabel,
  formatTaskStatusLabel,
  KANBAN_PRIMARY_COLUMNS,
  PRIORITY_LEVELS,
  PROJECT_STATUSES,
  ProjectSortKey,
  ProjectsTabId,
  resolveProjectsPermissions,
  scopeProjectsData,
  TASK_STATUSES,
  TaskDueQuickFilter,
  TaskSortKey,
  TaskStatusId,
} from '../../lib/projectsModule.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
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
  formatEstimatedMinutes,
  formatProjDate,
  formatProjTimestamp,
  getPriorityTone,
  getProjectStatusTone,
  getTaskStatusTone,
} from './projects/ProjectStatusBadges.tsx';
import { CreateProjectModal } from './projects/CreateProjectModal.tsx';
import { CreateTaskModal } from './projects/CreateTaskModal.tsx';
import { ProjectDetailDrawer } from './projects/ProjectDetailDrawer.tsx';
import { TaskDetailDrawer } from './projects/TaskDetailDrawer.tsx';

const PAGE_SIZE = 10;

function triggerCsvDownload(filename: string, csvText: string) {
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

export const ProjectManagementModuleView: React.FC = () => {
  const {
    bundle,
    activeOrg,
    effectiveRole,
    userProfile,
    loading,
    error,
    refreshWorkspace,
    apiRequest,
    formatCurrency,
    setActiveModule,
  } = useWorkspace();

  const todayIso = useMemo(() => getTodayIsoDate(), []);

  const permissions = useMemo(
    () =>
      resolveProjectsPermissions(bundle, effectiveRole, userProfile, {
        isSuperAdmin: userProfile?.isSuperAdmin,
      }),
    [bundle, effectiveRole, userProfile]
  );

  const scopedData = useMemo(
    () => scopeProjectsData(bundle, permissions, activeOrg?.id ?? null),
    [bundle, permissions, activeOrg?.id]
  );

  const enrichedProjects = useMemo(
    () => enrichProjects(scopedData, todayIso),
    [scopedData, todayIso]
  );

  const enrichedTasks = useMemo(
    () => enrichTasks(scopedData, todayIso),
    [scopedData, todayIso]
  );

  const overviewMetrics = useMemo(
    () =>
      computeProjectsOverviewMetrics({
        projects: enrichedProjects,
        tasks: enrichedTasks,
        auditLogs: scopedData.auditLogs,
        todayIso,
      }),
    [enrichedProjects, enrichedTasks, scopedData.auditLogs, todayIso]
  );

  // Navigation & Drawer/Modal State
  const [activeTab, setActiveTab] = useState<ProjectsTabId>('overview');
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'warning' | 'info';
    message: string;
  } | null>(null);

  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [taskModalState, setTaskModalState] = useState<{
    open: boolean;
    projectId: number | null;
    status: TaskStatusId;
  }>({ open: false, projectId: null, status: 'todo' });

  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [movingTaskId, setMovingTaskId] = useState<number | null>(null);

  // Projects Tab Filter State
  const [projSearch, setProjSearch] = useState('');
  const [projStatus, setProjStatus] = useState('all');
  const [projPriority, setProjPriority] = useState('all');
  const [projOwnerId, setProjOwnerId] = useState('all');
  const [projSort, setProjSort] = useState<ProjectSortKey>('updated_desc');
  const [projView, setProjView] = useState<'table' | 'cards'>('table');
  const [projPage, setProjPage] = useState(1);

  // Tasks Tab Filter State
  const [taskSearch, setTaskSearch] = useState('');
  const [taskProjectId, setTaskProjectId] = useState('all');
  const [taskStatus, setTaskStatus] = useState('all');
  const [taskPriority, setTaskPriority] = useState('all');
  const [taskAssigneeId, setTaskAssigneeId] = useState('all');
  const [taskDueFilter, setTaskDueFilter] = useState<TaskDueQuickFilter>('all');
  const [taskSort, setTaskSort] = useState<TaskSortKey>('sequence_asc');
  const [taskView, setTaskView] = useState<'table' | 'cards'>('table');
  const [taskPage, setTaskPage] = useState(1);

  // Kanban Filter State
  const [kanbanProjectId, setKanbanProjectId] = useState('all');
  const [kanbanPriority, setKanbanPriority] = useState('all');
  const [kanbanAssigneeId, setKanbanAssigneeId] = useState('all');
  const [kanbanSearch, setKanbanSearch] = useState('');
  const [kanbanOverdueOnly, setKanbanOverdueOnly] = useState(false);

  const filteredProjects = useMemo(
    () =>
      filterAndSortProjects(enrichedProjects, {
        search: projSearch,
        status: projStatus,
        priority: projPriority,
        ownerId: projOwnerId,
        sortKey: projSort,
      }),
    [enrichedProjects, projSearch, projStatus, projPriority, projOwnerId, projSort]
  );

  const projPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredProjects.length,
        currentPage: projPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredProjects.length, projPage]
  );

  const pagedProjects = useMemo(
    () => filteredProjects.slice(projPagination.startIndex, projPagination.endIndex),
    [filteredProjects, projPagination.startIndex, projPagination.endIndex]
  );

  const filteredTasks = useMemo(
    () =>
      filterAndSortTasks(enrichedTasks, {
        search: taskSearch,
        projectId: taskProjectId,
        status: taskStatus,
        priority: taskPriority,
        assigneeId: taskAssigneeId,
        dueFilter: taskDueFilter,
        sortKey: taskSort,
      }),
    [
      enrichedTasks,
      taskSearch,
      taskProjectId,
      taskStatus,
      taskPriority,
      taskAssigneeId,
      taskDueFilter,
      taskSort,
    ]
  );

  const taskPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredTasks.length,
        currentPage: taskPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredTasks.length, taskPage]
  );

  const pagedTasks = useMemo(
    () => filteredTasks.slice(taskPagination.startIndex, taskPagination.endIndex),
    [filteredTasks, taskPagination.startIndex, taskPagination.endIndex]
  );

  const kanbanTasks = useMemo(
    () =>
      filterAndSortTasks(enrichedTasks, {
        search: kanbanSearch,
        projectId: kanbanProjectId,
        status: 'all',
        priority: kanbanPriority,
        assigneeId: kanbanAssigneeId,
        dueFilter: kanbanOverdueOnly ? 'overdue' : 'all',
        sortKey: 'sequence_asc',
      }),
    [
      enrichedTasks,
      kanbanSearch,
      kanbanProjectId,
      kanbanPriority,
      kanbanAssigneeId,
      kanbanOverdueOnly,
    ]
  );

  const selectedProject = useMemo(
    () => enrichedProjects.find((p) => p.id === selectedProjectId) || null,
    [enrichedProjects, selectedProjectId]
  );

  const selectedTask = useMemo(
    () => enrichedTasks.find((t) => t.id === selectedTaskId) || null,
    [enrichedTasks, selectedTaskId]
  );

  const activeEmployeesList = useMemo(
    () =>
      scopedData.employees.filter(
        (e) => String(e?.status || 'active').toLowerCase() !== 'terminated'
      ),
    [scopedData.employees]
  );

  const handleTransitionTaskStatus = useCallback(
    async (taskId: number, targetStatus: TaskStatusId) => {
      if (!activeOrg?.id || movingTaskId === taskId) return;
      const task = enrichedTasks.find((t) => t.id === taskId);
      const check = canTransitionTaskStatus(task?.status, targetStatus, permissions);
      if (!check.allowed) {
        setToast({ tone: 'warning', message: check.reason || 'Status change not allowed.' });
        return;
      }

      setMovingTaskId(taskId);
      try {
        await apiRequest(`/organizations/${activeOrg.id}/tasks/${taskId}/kanban`, {
          method: 'POST',
          body: { status: targetStatus, sequence: task?.sequence ?? 0 },
        });
        setToast({
          tone: 'success',
          message: `Moved "${task?.title || 'Task'}" to ${formatTaskStatusLabel(targetStatus)}.`,
        });
      } catch (err: any) {
        setToast({
          tone: 'error',
          message: err?.message || 'Failed to update task status.',
        });
      } finally {
        setMovingTaskId(null);
      }
    },
    [activeOrg?.id, movingTaskId, enrichedTasks, permissions, apiRequest]
  );

  const handleNavigateModule = useCallback(
    (mod: ModuleId) => {
      setSelectedProjectId(null);
      setSelectedTaskId(null);
      setActiveModule(mod);
    },
    [setActiveModule]
  );

  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <SkeletonLoader rows={3} />
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Projects & Tasks workspace"
        message={error}
        onRetry={() => void refreshWorkspace()}
      />
    );
  }

  if (!permissions.canView) {
    return (
      <Card className="max-w-2xl mx-auto my-8 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Projects &amp; Tasks Access Restricted
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your current workspace role ({String(effectiveRole || '').toUpperCase()}) lacks
              view permissions for Projects &amp; Tasks Management. Contact a workspace Owner or
              Admin to review role permissions.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    {
      id: 'projects',
      label: 'Projects',
      icon: <FolderKanban className="w-3.5 h-3.5" />,
      badge: enrichedProjects.length,
    },
    {
      id: 'tasks',
      label: 'Tasks',
      icon: <CheckSquare className="w-3.5 h-3.5" />,
      badge: overviewMetrics.pendingTasks > 0 ? overviewMetrics.pendingTasks : undefined,
    },
    { id: 'kanban', label: 'Kanban Board', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'activity', label: 'Deadlines & Activity', icon: <History className="w-3.5 h-3.5" /> },
  ];

  const hasProjectFilters =
    Boolean(projSearch.trim()) ||
    projStatus !== 'all' ||
    projPriority !== 'all' ||
    projOwnerId !== 'all';

  const hasTaskFilters =
    Boolean(taskSearch.trim()) ||
    taskProjectId !== 'all' ||
    taskStatus !== 'all' ||
    taskPriority !== 'all' ||
    taskAssigneeId !== 'all' ||
    taskDueFilter !== 'all';

  const extraStageTasks = kanbanTasks.filter(
    (t) => t.status === 'testing' || t.status === 'blocked'
  );

  return (
    <div className="space-y-6">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Module Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Projects &amp; Tasks Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Project delivery tracking, Kanban task execution, assignee accountability, and deadline alerts for{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {activeOrg?.name || 'your workspace'}
            </span>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void refreshWorkspace()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          {permissions.canCreate && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setTaskModalState({ open: true, projectId: null, status: 'todo' })
                }
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                New Task
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setCreateProjectOpen(true)}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                New Project
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Module Navigation */}
      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as ProjectsTabId)}
        ariaLabel="Projects and Tasks workspace sections"
      />

      {/* TAB 1: OVERVIEW DASHBOARD */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Project & Task Real-Data KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <KpiCard
              label="Total Projects"
              value={overviewMetrics.totalProjects}
              subtext={`${overviewMetrics.planningProjects} planning · ${overviewMetrics.onHoldProjects} on hold`}
              icon={<FolderKanban className="w-4 h-4" />}
            />
            <KpiCard
              label="Active Projects"
              value={overviewMetrics.activeProjects}
              subtext={`${overviewMetrics.upcomingProjects} upcoming deadline(s)`}
              icon={<Activity className="w-4 h-4" />}
            />
            <KpiCard
              label="Completed Projects"
              value={overviewMetrics.completedProjects}
              subtext={`${formatCurrency(overviewMetrics.totalBudget)} total budget`}
              icon={<CheckCircle2 className="w-4 h-4" />}
            />
            <KpiCard
              label="Overdue Projects"
              value={overviewMetrics.overdueProjects}
              subtext={
                overviewMetrics.overdueProjects > 0
                  ? 'Require immediate schedule review'
                  : 'All open projects on schedule'
              }
              icon={<AlertTriangle className="w-4 h-4" />}
            />
            <KpiCard
              label="Completion Rate"
              value={
                overviewMetrics.completionPercentage !== null
                  ? `${overviewMetrics.completionPercentage}%`
                  : 'No tasks'
              }
              subtext={`${overviewMetrics.completedTasks} of ${overviewMetrics.totalTasks} tasks done`}
              icon={<Target className="w-4 h-4" />}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <KpiCard
              label="Total Tasks"
              value={overviewMetrics.totalTasks}
              subtext={`${overviewMetrics.inProgressTasks} in progress · ${overviewMetrics.reviewTasks} review`}
              icon={<CheckSquare className="w-4 h-4" />}
            />
            <KpiCard
              label="Pending Tasks"
              value={overviewMetrics.pendingTasks}
              subtext={`${overviewMetrics.blockedTasks} blocked`}
              icon={<Clock className="w-4 h-4" />}
            />
            <KpiCard
              label="Completed Tasks"
              value={overviewMetrics.completedTasks}
              subtext="Marked Done in workflow"
              icon={<CheckCircle2 className="w-4 h-4" />}
            />
            <KpiCard
              label="Overdue Tasks"
              value={overviewMetrics.overdueTasks}
              subtext="Open tasks past due date"
              icon={<AlertTriangle className="w-4 h-4" />}
            />
            <KpiCard
              label="Tasks Due Today"
              value={overviewMetrics.tasksDueToday}
              subtext={`${overviewMetrics.upcomingTasks} upcoming scheduled`}
              icon={<Calendar className="w-4 h-4" />}
            />
          </div>

          {/* Distributions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <Card>
              <CardHeader
                title="Project Status Distribution"
                subtitle="Workspace projects grouped by lifecycle stage"
              />
              {overviewMetrics.projectStatusDistribution.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No projects created yet.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.projectStatusDistribution.map((row) => (
                    <div key={row.status} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <StatusBadge tone={getProjectStatusTone(row.status)}>
                          {row.label}
                        </StatusBadge>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {row.count} ({row.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-violet-600 dark:bg-violet-500"
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Task Status Distribution"
                subtitle="Kanban and workflow stage breakdown"
              />
              {overviewMetrics.taskStatusDistribution.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No tasks recorded yet.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.taskStatusDistribution.map((row) => (
                    <div key={row.status} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <StatusBadge tone={getTaskStatusTone(row.status)}>
                          {row.label}
                        </StatusBadge>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {row.count} ({row.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Task Priority Distribution"
                subtitle="Urgency profile across workspace deliverables"
              />
              {overviewMetrics.priorityDistribution.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No prioritized tasks available.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.priorityDistribution.map((row) => (
                    <div key={row.priority} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <StatusBadge tone={getPriorityTone(row.priority)}>
                          {row.label}
                        </StatusBadge>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {row.count} ({row.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Project Progress Summary */}
            <Card>
              <CardHeader
                title="Project Progress & Delivery"
                subtitle="Calculated dynamically from linked task completion"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab('projects')}>
                    View All ({enrichedProjects.length})
                  </Button>
                }
              />
              {enrichedProjects.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No projects created in this workspace yet.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {enrichedProjects.slice(0, 6).map((proj) => (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => setSelectedProjectId(proj.id)}
                      className="w-full text-left space-y-1.5 p-2.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {proj.name}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {proj.completedTasks}/{proj.totalTasks} tasks · {proj.progressPct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            proj.isOverdue
                              ? 'bg-red-500'
                              : proj.progressPct === 100
                                ? 'bg-emerald-500'
                                : 'bg-violet-600 dark:bg-violet-500'
                          }`}
                          style={{ width: `${Math.min(100, proj.progressPct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {proj.ownerName}
                          {proj.clientName ? ` · ${proj.clientName}` : ''}
                        </span>
                        <span className="tabular-nums">
                          {proj.isOverdue ? `Overdue (${formatProjDate(proj.dueDate)})` : `Due ${formatProjDate(proj.dueDate)}`}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>

            {/* Upcoming Deadlines & Overdue Queue */}
            <Card>
              <CardHeader
                title="Upcoming & Overdue Deadlines"
                subtitle="Open projects and tasks ordered by due date"
                actions={
                  permissions.canViewNotifications ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleNavigateModule('notifications')}
                      leftIcon={<Bell className="w-3.5 h-3.5" />}
                    >
                      Alerts Center
                    </Button>
                  ) : undefined
                }
              />
              {overviewMetrics.upcomingDeadlines.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No dated open deadlines right now.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {overviewMetrics.upcomingDeadlines.slice(0, 6).map((item) => (
                    <button
                      key={`${item.kind}-${item.id}`}
                      type="button"
                      onClick={() =>
                        item.kind === 'project'
                          ? setSelectedProjectId(item.id)
                          : setSelectedTaskId(item.id)
                      }
                      className="w-full text-left p-3 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {item.kind === 'project' ? 'Project: ' : ''}
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.subtitle}
                        </div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <StatusBadge
                          tone={
                            item.isOverdue ? 'error' : item.isDueToday ? 'warning' : 'neutral'
                          }
                        >
                          {item.isOverdue
                            ? 'Overdue'
                            : item.isDueToday
                              ? 'Due Today'
                              : formatProjDate(item.dueDate)}
                        </StatusBadge>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: PROJECTS DIRECTORY */}
      {activeTab === 'projects' && (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <SearchInput
                  label="Search Projects"
                  value={projSearch}
                  onChange={(e) => {
                    setProjSearch(e.target.value);
                    setProjPage(1);
                  }}
                  onClear={() => {
                    setProjSearch('');
                    setProjPage(1);
                  }}
                  placeholder="Name, client, manager, or tag..."
                />
              </div>
              <Select
                label="Status"
                value={projStatus}
                onChange={(e) => {
                  setProjStatus(e.target.value);
                  setProjPage(1);
                }}
              >
                <option value="all">All Statuses</option>
                <option value="overdue">Overdue Only</option>
                <option value="upcoming">Upcoming Deadlines</option>
                {PROJECT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {formatProjectStatusLabel(st)}
                  </option>
                ))}
              </Select>
              <Select
                label="Priority"
                value={projPriority}
                onChange={(e) => {
                  setProjPriority(e.target.value);
                  setProjPage(1);
                }}
              >
                <option value="all">All Priorities</option>
                {PRIORITY_LEVELS.map((pr) => (
                  <option key={pr} value={pr}>
                    {formatPriorityLabel(pr)}
                  </option>
                ))}
              </Select>
              <Select
                label="Manager"
                value={projOwnerId}
                onChange={(e) => {
                  setProjOwnerId(e.target.value);
                  setProjPage(1);
                }}
              >
                <option value="all">All Managers</option>
                <option value="unassigned">Unassigned</option>
                {activeEmployeesList.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName}
                  </option>
                ))}
              </Select>
              <Select
                label="Sort By"
                value={projSort}
                onChange={(e) => setProjSort(e.target.value as ProjectSortKey)}
              >
                <option value="updated_desc">Recently Updated</option>
                <option value="due_asc">Earliest Due Date</option>
                <option value="progress_desc">Highest Progress</option>
                <option value="tasks_desc">Most Tasks</option>
                <option value="budget_desc">Highest Budget</option>
                <option value="name_asc">Name (A-Z)</option>
              </Select>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Showing {filteredProjects.length} of {enrichedProjects.length} project(s)
              </div>
              <div className="flex items-center gap-2">
                {hasProjectFilters && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setProjSearch('');
                      setProjStatus('all');
                      setProjPriority('all');
                      setProjOwnerId('all');
                      setProjPage(1);
                    }}
                  >
                    Reset Filters
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    triggerCsvDownload(
                      `nexora-projects-${todayIso}.csv`,
                      buildProjectsCsv(filteredProjects)
                    )
                  }
                  disabled={filteredProjects.length === 0}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  Export Projects CSV
                </Button>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    aria-label="Projects table view"
                    onClick={() => setProjView('table')}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      projView === 'table'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Projects cards view"
                    onClick={() => setProjView('cards')}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      projView === 'cards'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {filteredProjects.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="w-6 h-6" />}
              title={hasProjectFilters ? 'No matching projects' : 'No projects created yet'}
              description={
                hasProjectFilters
                  ? 'Try adjusting search terms, status, or manager filters.'
                  : 'Create your first workspace project to track milestones, budgets, and team deliverables.'
              }
              action={
                permissions.canCreate ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setCreateProjectOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    New Project
                  </Button>
                ) : undefined
              }
            />
          ) : projView === 'table' ? (
            <TableContainer>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Project</th>
                    <th className="py-3 px-4">Manager</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Progress</th>
                    <th className="py-3 px-4 text-right">Budget</th>
                    <th className="py-3 px-4">Due Date</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pagedProjects.map((proj) => (
                    <tr
                      key={proj.id}
                      onClick={() => setSelectedProjectId(proj.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {proj.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {proj.clientName || 'Internal Workspace'} · {proj.teamMembers.length} member(s)
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {proj.ownerName}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={getProjectStatusTone(proj.status)}>
                          {formatProjectStatusLabel(proj.status)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={getPriorityTone(proj.priority)}>
                          {formatPriorityLabel(proj.priority)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4">
                        <div className="w-28 space-y-1">
                          <div className="flex justify-between text-[11px] tabular-nums">
                            <span>{proj.progressPct}%</span>
                            <span className="text-slate-400">
                              {proj.completedTasks}/{proj.totalTasks}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-violet-600 dark:bg-violet-500"
                              style={{ width: `${Math.min(100, proj.progressPct)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatCurrency(proj.budget)}
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <span
                          className={
                            proj.isOverdue
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {formatProjDate(proj.dueDate)}
                        </span>
                      </td>
                      <td
                        className="py-3 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setSelectedProjectId(proj.id)}
                        >
                          Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination
                currentPage={projPagination.currentPage}
                totalItems={filteredProjects.length}
                pageSize={PAGE_SIZE}
                onPageChange={setProjPage}
              />
            </TableContainer>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {pagedProjects.map((proj) => (
                  <Card
                    key={proj.id}
                    className="hover:border-violet-400/50 transition-colors cursor-pointer"
                    onClick={() => setSelectedProjectId(proj.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {proj.name}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {proj.clientName || 'Internal'} · PM: {proj.ownerName}
                        </p>
                      </div>
                      <StatusBadge tone={getProjectStatusTone(proj.status)}>
                        {formatProjectStatusLabel(proj.status)}
                      </StatusBadge>
                    </div>

                    <div className="mt-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-500 dark:text-slate-400">Progress</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {proj.progressPct}% ({proj.completedTasks}/{proj.totalTasks})
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-violet-600 dark:bg-violet-500"
                          style={{ width: `${Math.min(100, proj.progressPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] tabular-nums">
                      <StatusBadge tone={getPriorityTone(proj.priority)}>
                        {formatPriorityLabel(proj.priority)}
                      </StatusBadge>
                      <span
                        className={
                          proj.isOverdue
                            ? 'font-semibold text-red-600 dark:text-red-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        Due {formatProjDate(proj.dueDate)}
                      </span>
                    </div>
                  </Card>
                ))}
              </div>
              <TablePagination
                currentPage={projPagination.currentPage}
                totalItems={filteredProjects.length}
                pageSize={PAGE_SIZE}
                onPageChange={setProjPage}
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 3: TASKS DIRECTORY */}
      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    ['all', 'All'],
                    ['overdue', `Overdue (${overviewMetrics.overdueTasks})`],
                    ['due_today', `Due Today (${overviewMetrics.tasksDueToday})`],
                    ['upcoming', 'Upcoming'],
                    ['completed', 'Completed'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setTaskDueFilter(key);
                      setTaskPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                      taskDueFilter === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    triggerCsvDownload(
                      `nexora-tasks-${todayIso}.csv`,
                      buildTasksCsv(filteredTasks)
                    )
                  }
                  disabled={filteredTasks.length === 0}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  Export Tasks CSV
                </Button>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    aria-label="Tasks table view"
                    onClick={() => setTaskView('table')}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      taskView === 'table'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Tasks cards view"
                    onClick={() => setTaskView('cards')}
                    className={`p-1.5 rounded-md cursor-pointer ${
                      taskView === 'cards'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <SearchInput
                  label="Search Tasks"
                  value={taskSearch}
                  onChange={(e) => {
                    setTaskSearch(e.target.value);
                    setTaskPage(1);
                  }}
                  onClear={() => {
                    setTaskSearch('');
                    setTaskPage(1);
                  }}
                  placeholder="Title, description, project, assignee..."
                />
              </div>
              <Select
                label="Project"
                value={taskProjectId}
                onChange={(e) => {
                  setTaskProjectId(e.target.value);
                  setTaskPage(1);
                }}
              >
                <option value="all">All Projects</option>
                <option value="unassigned">General / Unassigned</option>
                {enrichedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Select
                label="Status"
                value={taskStatus}
                onChange={(e) => {
                  setTaskStatus(e.target.value);
                  setTaskPage(1);
                }}
              >
                <option value="all">All Statuses</option>
                <option value="pending">Open (Not Done)</option>
                {TASK_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {formatTaskStatusLabel(st)}
                  </option>
                ))}
              </Select>
              <Select
                label="Assignee"
                value={taskAssigneeId}
                onChange={(e) => {
                  setTaskAssigneeId(e.target.value);
                  setTaskPage(1);
                }}
              >
                <option value="all">All Assignees</option>
                <option value="unassigned">Unassigned</option>
                {activeEmployeesList.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName}
                  </option>
                ))}
              </Select>
              <Select
                label="Sort By"
                value={taskSort}
                onChange={(e) => setTaskSort(e.target.value as TaskSortKey)}
              >
                <option value="sequence_asc">Board Sequence</option>
                <option value="due_asc">Earliest Due Date</option>
                <option value="priority_desc">Highest Priority</option>
                <option value="updated_desc">Recently Updated</option>
                <option value="title_asc">Title (A-Z)</option>
              </Select>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="tabular-nums">
                Showing {filteredTasks.length} of {enrichedTasks.length} task(s)
              </span>
              {hasTaskFilters && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setTaskSearch('');
                    setTaskProjectId('all');
                    setTaskStatus('all');
                    setTaskPriority('all');
                    setTaskAssigneeId('all');
                    setTaskDueFilter('all');
                    setTaskPage(1);
                  }}
                >
                  Reset Filters
                </Button>
              )}
            </div>
          </Card>

          {filteredTasks.length === 0 ? (
            <EmptyState
              icon={<CheckSquare className="w-6 h-6" />}
              title={hasTaskFilters ? 'No matching tasks' : 'No tasks created yet'}
              description={
                hasTaskFilters
                  ? 'Adjust your due date, project, or assignee filters.'
                  : 'Create a task to assign deliverables and track workflow completion.'
              }
              action={
                permissions.canCreate ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      setTaskModalState({ open: true, projectId: null, status: 'todo' })
                    }
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    New Task
                  </Button>
                ) : undefined
              }
            />
          ) : taskView === 'table' ? (
            <TableContainer>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Task</th>
                    <th className="py-3 px-4">Project</th>
                    <th className="py-3 px-4">Assignee</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Due Date</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pagedTasks.map((task) => (
                    <tr
                      key={task.id}
                      onClick={() => setSelectedTaskId(task.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div
                          className={`font-semibold ${
                            task.isCompleted
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {task.title}
                        </div>
                        {task.estimatedMinutes > 0 && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            Est {formatEstimatedMinutes(task.estimatedMinutes)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {task.projectName}
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {task.assigneeName}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={getPriorityTone(task.priority)}>
                          {formatPriorityLabel(task.priority)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={getTaskStatusTone(task.status)}>
                          {formatTaskStatusLabel(task.status)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <span
                          className={
                            task.isOverdue
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : task.isDueToday
                                ? 'font-semibold text-amber-600 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {formatProjDate(task.dueDate)}
                          {task.isOverdue ? ' (Overdue)' : task.isDueToday ? ' (Today)' : ''}
                        </span>
                      </td>
                      <td
                        className="py-3 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {permissions.canEdit && !task.isCompleted && (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={movingTaskId === task.id}
                              onClick={() => void handleTransitionTaskStatus(task.id, 'done')}
                              leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                            >
                              Complete
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedTaskId(task.id)}
                          >
                            Details
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination
                currentPage={taskPagination.currentPage}
                totalItems={filteredTasks.length}
                pageSize={PAGE_SIZE}
                onPageChange={setTaskPage}
              />
            </TableContainer>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {pagedTasks.map((task) => (
                  <Card
                    key={task.id}
                    className="hover:border-violet-400/50 transition-colors cursor-pointer"
                    onClick={() => setSelectedTaskId(task.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3
                        className={`text-sm font-bold leading-snug ${
                          task.isCompleted
                            ? 'line-through text-slate-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {task.title}
                      </h3>
                      <StatusBadge tone={getTaskStatusTone(task.status)}>
                        {formatTaskStatusLabel(task.status)}
                      </StatusBadge>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {task.projectName} · {task.assigneeName}
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <StatusBadge tone={getPriorityTone(task.priority)}>
                        {formatPriorityLabel(task.priority)}
                      </StatusBadge>
                      <span
                        className={`text-[11px] tabular-nums ${
                          task.isOverdue
                            ? 'font-semibold text-red-600 dark:text-red-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        Due {formatProjDate(task.dueDate)}
                      </span>
                    </div>
                  </Card>
                ))}
              </div>
              <TablePagination
                currentPage={taskPagination.currentPage}
                totalItems={filteredTasks.length}
                pageSize={PAGE_SIZE}
                onPageChange={setTaskPage}
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 4: INTERACTIVE KANBAN BOARD */}
      {activeTab === 'kanban' && (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="lg:col-span-2">
                <SearchInput
                  label="Filter Board Tasks"
                  value={kanbanSearch}
                  onChange={(e) => setKanbanSearch(e.target.value)}
                  onClear={() => setKanbanSearch('')}
                  placeholder="Search task title or assignee..."
                />
              </div>
              <Select
                label="Project"
                value={kanbanProjectId}
                onChange={(e) => setKanbanProjectId(e.target.value)}
              >
                <option value="all">All Projects</option>
                {enrichedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Select
                label="Priority"
                value={kanbanPriority}
                onChange={(e) => setKanbanPriority(e.target.value)}
              >
                <option value="all">All Priorities</option>
                {PRIORITY_LEVELS.map((pr) => (
                  <option key={pr} value={pr}>
                    {formatPriorityLabel(pr)}
                  </option>
                ))}
              </Select>
              <Select
                label="Assignee"
                value={kanbanAssigneeId}
                onChange={(e) => setKanbanAssigneeId(e.target.value)}
              >
                <option value="all">All Assignees</option>
                {activeEmployeesList.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName}
                  </option>
                ))}
              </Select>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={kanbanOverdueOnly}
                  onChange={(e) => setKanbanOverdueOnly(e.target.checked)}
                  className="rounded border-slate-300 text-violet-600"
                />
                <span>Show Overdue Tasks Only</span>
              </label>
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {kanbanTasks.length} task(s) on board
              </span>
            </div>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {KANBAN_PRIMARY_COLUMNS.map((col) => {
              const colTasks = kanbanTasks.filter((t) => t.status === col.id);
              return (
                <div
                  key={col.id}
                  className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-3 flex flex-col gap-3 min-h-[380px]"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="flex items-center gap-2">
                        <StatusBadge tone={getTaskStatusTone(col.id)}>{col.label}</StatusBadge>
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                          {colTasks.length}
                        </span>
                      </div>
                    </div>
                    {permissions.canCreate && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setTaskModalState({
                            open: true,
                            projectId:
                              kanbanProjectId !== 'all' ? Number(kanbanProjectId) : null,
                            status: col.id,
                          })
                        }
                        leftIcon={<Plus className="w-3.5 h-3.5" />}
                      >
                        Add
                      </Button>
                    )}
                  </div>

                  {colTasks.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500 py-8 text-center">
                      No tasks in {col.label}.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {colTasks.map((task) => (
                        <div
                          key={task.id}
                          onClick={() => setSelectedTaskId(task.id)}
                          className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-400/60 transition-colors cursor-pointer space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h4
                              className={`text-xs font-bold leading-snug ${
                                task.isCompleted
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              {task.title}
                            </h4>
                            <StatusBadge tone={getPriorityTone(task.priority)}>
                              {formatPriorityLabel(task.priority)}
                            </StatusBadge>
                          </div>

                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {task.projectName} · {task.assigneeName}
                          </div>

                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span
                              className={
                                task.isOverdue
                                  ? 'font-semibold text-red-600 dark:text-red-400'
                                  : task.isDueToday
                                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              {task.dueDate
                                ? `${task.isOverdue ? 'Overdue · ' : task.isDueToday ? 'Today · ' : ''}${formatProjDate(task.dueDate)}`
                                : 'No due date'}
                            </span>
                            {task.comments.length > 0 && (
                              <span className="text-slate-400">
                                {task.comments.length} note(s)
                              </span>
                            )}
                          </div>

                          {permissions.canEdit && (
                            <div
                              className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <select
                                aria-label={`Change status for ${task.title}`}
                                value={task.status}
                                disabled={movingTaskId === task.id}
                                onChange={(e) =>
                                  void handleTransitionTaskStatus(
                                    task.id,
                                    e.target.value as TaskStatusId
                                  )
                                }
                                className="flex-1 px-2 py-1.5 text-[11px] font-medium rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
                              >
                                {TASK_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    Move: {formatTaskStatusLabel(st)}
                                  </option>
                                ))}
                              </select>
                              {!task.isCompleted && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  loading={movingTaskId === task.id}
                                  onClick={() => void handleTransitionTaskStatus(task.id, 'done')}
                                >
                                  Done
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {extraStageTasks.length > 0 && (
            <Card>
              <CardHeader
                title={`Testing & Blocked Tasks (${extraStageTasks.length})`}
                subtitle="Tasks currently flagged in Testing or Blocked workflow stages"
              />
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {extraStageTasks.map((task) => (
                  <div
                    key={task.id}
                    onClick={() => setSelectedTaskId(task.id)}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {task.title}
                      </span>
                      <StatusBadge tone={getTaskStatusTone(task.status)}>
                        {formatTaskStatusLabel(task.status)}
                      </StatusBadge>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {task.projectName} · {task.assigneeName}
                    </div>
                    {permissions.canEdit && (
                      <div
                        className="flex items-center gap-2 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={movingTaskId === task.id}
                          onClick={() => void handleTransitionTaskStatus(task.id, 'in_progress')}
                        >
                          Resume Progress
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={movingTaskId === task.id}
                          onClick={() => void handleTransitionTaskStatus(task.id, 'done')}
                        >
                          Done
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* TAB 5: DEADLINES & ACTIVITY */}
      {activeTab === 'activity' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card>
            <CardHeader
              title="Deadline Watchlist"
              subtitle="All open project and task deadlines sorted by urgency"
              actions={
                permissions.canViewNotifications ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleNavigateModule('notifications')}
                    leftIcon={<Bell className="w-3.5 h-3.5" />}
                  >
                    Notifications
                  </Button>
                ) : undefined
              }
            />
            {overviewMetrics.upcomingDeadlines.length === 0 ? (
              <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                No dated deadlines pending.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {overviewMetrics.upcomingDeadlines.map((d) => (
                  <button
                    key={`${d.kind}-${d.id}`}
                    type="button"
                    onClick={() =>
                      d.kind === 'project'
                        ? setSelectedProjectId(d.id)
                        : setSelectedTaskId(d.id)
                    }
                    className="w-full text-left p-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {d.kind === 'project' ? 'Project: ' : 'Task: '}
                        {d.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {d.subtitle} · {d.statusLabel}
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-2">
                      <StatusBadge tone={getPriorityTone(d.priority)}>
                        {formatPriorityLabel(d.priority)}
                      </StatusBadge>
                      <StatusBadge
                        tone={d.isOverdue ? 'error' : d.isDueToday ? 'warning' : 'neutral'}
                      >
                        {formatProjDate(d.dueDate)}
                      </StatusBadge>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Project & Task Audit Trail"
              subtitle="Verified workspace activity events for projects and Kanban tasks"
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setActiveTab('overview')}
                  leftIcon={<BarChart3 className="w-3.5 h-3.5" />}
                >
                  Overview
                </Button>
              }
            />
            {overviewMetrics.recentActivity.length === 0 ? (
              <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                No project or task activity recorded yet.
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {overviewMetrics.recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {formatProjTimestamp(item.timestamp)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {item.subtitle}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Modals & Detail Drawers */}
      <CreateProjectModal
        isOpen={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
        employees={scopedData.employees}
        customers={scopedData.customers}
        permissions={permissions}
        activeOrgId={activeOrg?.id ?? null}
        currencyCode={activeOrg?.currency || 'USD'}
        apiRequest={apiRequest}
        onCreated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <CreateTaskModal
        isOpen={taskModalState.open}
        onClose={() => setTaskModalState({ open: false, projectId: null, status: 'todo' })}
        projects={enrichedProjects}
        employees={scopedData.employees}
        initialProjectId={taskModalState.projectId}
        initialStatus={taskModalState.status}
        permissions={permissions}
        activeOrgId={activeOrg?.id ?? null}
        apiRequest={apiRequest}
        onCreated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <ProjectDetailDrawer
        project={selectedProject}
        tasks={enrichedTasks}
        auditLogs={scopedData.auditLogs}
        permissions={permissions}
        formatCurrency={formatCurrency}
        movingTaskId={movingTaskId}
        onClose={() => setSelectedProjectId(null)}
        onOpenTask={(tid) => setSelectedTaskId(tid)}
        onCreateTaskInProject={(pid) =>
          setTaskModalState({ open: true, projectId: pid, status: 'todo' })
        }
        onTransitionTaskStatus={handleTransitionTaskStatus}
        onNavigateModule={handleNavigateModule}
      />

      <TaskDetailDrawer
        task={selectedTask}
        auditLogs={scopedData.auditLogs}
        permissions={permissions}
        movingTaskId={movingTaskId}
        onClose={() => setSelectedTaskId(null)}
        onTransitionStatus={handleTransitionTaskStatus}
        onOpenProject={(pid) => {
          setSelectedTaskId(null);
          setSelectedProjectId(pid);
        }}
        onNavigateModule={handleNavigateModule}
      />
    </div>
  );
};
