import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  History,
  Plus,
  Users,
} from 'lucide-react';
import {
  EnrichedProject,
  EnrichedTask,
  formatPriorityLabel,
  formatProjectStatusLabel,
  formatTaskStatusLabel,
  ProjectsPermissions,
  TaskStatusId,
} from '../../../lib/projectsModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import { AlertBanner, Button, Card, Drawer, Select, StatusBadge } from '../../ui/index.ts';
import {
  formatEstimatedMinutes,
  formatProjDate,
  formatProjTimestamp,
  getPriorityTone,
  getProjectStatusTone,
  getTaskStatusTone,
} from './ProjectStatusBadges.tsx';

export interface ProjectDetailDrawerProps {
  project: EnrichedProject | null;
  tasks: readonly EnrichedTask[];
  auditLogs: readonly any[];
  permissions: ProjectsPermissions;
  formatCurrency: (value: number | string) => string;
  movingTaskId: number | null;
  onClose: () => void;
  onOpenTask: (taskId: number) => void;
  onCreateTaskInProject: (projectId: number) => void;
  onTransitionTaskStatus: (taskId: number, targetStatus: TaskStatusId) => Promise<void>;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const ProjectDetailDrawer: React.FC<ProjectDetailDrawerProps> = ({
  project,
  tasks,
  auditLogs,
  permissions,
  formatCurrency,
  movingTaskId,
  onClose,
  onOpenTask,
  onCreateTaskInProject,
  onTransitionTaskStatus,
  onNavigateModule,
}) => {
  const [taskStatusFilter, setTaskStatusFilter] = useState<string>('all');

  const projectTasks = useMemo(() => {
    if (!project) return [];
    return tasks.filter((t) => t.projectId === project.id);
  }, [project, tasks]);

  const filteredTasks = useMemo(() => {
    if (taskStatusFilter === 'all') return projectTasks;
    if (taskStatusFilter === 'overdue') return projectTasks.filter((t) => t.isOverdue);
    if (taskStatusFilter === 'pending') return projectTasks.filter((t) => !t.isCompleted);
    return projectTasks.filter((t) => t.status === taskStatusFilter);
  }, [projectTasks, taskStatusFilter]);

  const projectActivity = useMemo(() => {
    if (!project) return [];
    const linkedTaskIds = new Set(projectTasks.map((t) => String(t.id)));
    return auditLogs
      .filter((log) => {
        const et = String(log?.entityType || '').toLowerCase();
        const eid = String(log?.entityId || '');
        if ((et === 'project' || et === 'project_member') && eid === String(project.id)) {
          return true;
        }
        if (et === 'task' && linkedTaskIds.has(eid)) {
          return true;
        }
        return false;
      })
      .slice(0, 12);
  }, [project, projectTasks, auditLogs]);

  return (
    <Drawer
      isOpen={Boolean(project)}
      onClose={onClose}
      ariaLabel={project ? `${project.name} project details` : 'Project details'}
      eyebrow={project ? `Project #${project.id}` : undefined}
      title={project?.name || 'Project Details'}
      badge={
        project ? (
          <StatusBadge tone={getProjectStatusTone(project.status)}>
            {formatProjectStatusLabel(project.status)}
          </StatusBadge>
        ) : undefined
      }
      size="xl"
    >
      {project && (
        <div className="space-y-5">
          {project.isOverdue && (
            <AlertBanner tone="error" title="Project Past Due Date">
              Target deadline ({formatProjDate(project.dueDate)}) has passed with{' '}
              {project.totalTasks - project.completedTasks} open task(s) remaining.
            </AlertBanner>
          )}

          {project.overdueTasks > 0 && !project.isOverdue && (
            <AlertBanner tone="warning" title="Overdue Tasks Attention">
              {project.overdueTasks} task(s) inside this project are past their due date.
            </AlertBanner>
          )}

          <Card>
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <StatusBadge tone={getPriorityTone(project.priority)}>
                    {formatPriorityLabel(project.priority)} Priority
                  </StatusBadge>
                  {project.clientName && <span>Client: {project.clientName}</span>}
                </div>
                {project.description && (
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed pt-2">
                    {project.description}
                  </p>
                )}
              </div>

              {permissions.canCreate && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => onCreateTaskInProject(project.id)}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Task to Project
                </Button>
              )}
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Completion Progress ({project.progressSource === 'tasks' ? 'Derived from linked tasks' : 'Initial baseline'})
                </span>
                <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {project.progressPct}% ({project.completedTasks}/{project.totalTasks} tasks done)
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-violet-600 dark:bg-violet-500 transition-all"
                  style={{ width: `${Math.min(100, project.progressPct)}%` }}
                />
              </div>
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Project Manager</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {project.ownerName}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Allocated Budget</dt>
                <dd className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {formatCurrency(project.budget)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Start Date</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums mt-0.5">
                  {formatProjDate(project.startDate)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Due Date</dt>
                <dd
                  className={`font-semibold tabular-nums mt-0.5 ${
                    project.isOverdue
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {formatProjDate(project.dueDate)}
                </dd>
              </div>
            </dl>
          </Card>

          {/* Project Team / Contributors */}
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Users className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Project Team &amp; Contributors ({project.teamMembers.length})</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {permissions.canViewHr && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onNavigateModule('employees-hr')}
                    rightIcon={<ExternalLink className="w-3 h-3" />}
                  >
                    Employees &amp; HR
                  </Button>
                )}
                {permissions.canViewTeam && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onNavigateModule('team')}
                    rightIcon={<ExternalLink className="w-3 h-3" />}
                  >
                    Team Roles
                  </Button>
                )}
              </div>
            </div>

            {project.teamMembers.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No employees assigned to this project or its tasks yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {project.teamMembers.map((m) => (
                  <div
                    key={m.employeeId}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-900 dark:text-white">
                        {m.fullName}{' '}
                        <span className="font-mono text-[11px] text-slate-500">
                          ({m.employeeCode})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {m.designation}
                      </div>
                    </div>
                    <StatusBadge tone={m.role === 'owner' || m.role === 'manager' ? 'info' : 'neutral'}>
                      {m.role.toUpperCase()}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Linked Tasks */}
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Calendar className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Linked Tasks ({filteredTasks.length} of {projectTasks.length})</span>
              </div>
              <div className="w-44">
                <Select
                  label=""
                  aria-label="Filter linked tasks"
                  value={taskStatusFilter}
                  onChange={(e) => setTaskStatusFilter(e.target.value)}
                >
                  <option value="all">All Linked Tasks</option>
                  <option value="pending">Open Tasks Only</option>
                  <option value="overdue">Overdue Only</option>
                  <option value="todo">To Do</option>
                  <option value="in_progress">In Progress</option>
                  <option value="review">Review</option>
                  <option value="done">Done</option>
                  <option value="blocked">Blocked</option>
                </Select>
              </div>
            </div>

            {filteredTasks.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                No matching tasks in this project.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {filteredTasks.map((task) => (
                  <div
                    key={task.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenTask(task.id)}
                      className="text-left min-w-0 cursor-pointer hover:text-violet-600 dark:hover:text-violet-400"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                        <span className={task.isCompleted ? 'line-through text-slate-400' : ''}>
                          {task.title}
                        </span>
                        {task.isOverdue && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                            <AlertTriangle className="w-3 h-3" />
                            Overdue
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {task.assigneeName} · Due {formatProjDate(task.dueDate)} · Est{' '}
                        {formatEstimatedMinutes(task.estimatedMinutes)}
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge tone={getTaskStatusTone(task.status)}>
                        {formatTaskStatusLabel(task.status)}
                      </StatusBadge>
                      {permissions.canEdit && !task.isCompleted && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={movingTaskId === task.id}
                          onClick={() => void onTransitionTaskStatus(task.id, 'done')}
                          leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                        >
                          Complete
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Project Activity */}
          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
              <History className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Project &amp; Task Activity Timeline ({projectActivity.length})</span>
            </div>
            {projectActivity.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No audit events recorded for this project yet.
              </div>
            ) : (
              <div className="space-y-2">
                {projectActivity.map((log: any) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900 dark:text-white">
                        {String(log.action || 'EVENT').replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatProjTimestamp(log.createdAt)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {log.actorEmail || 'system'} · {log.entityType} #{log.entityId}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <AlertBanner tone="info" title="Project Governance">
            Updating existing project metadata or managing project member rosters requires dedicated update/membership endpoints not yet exposed by the backend.
          </AlertBanner>
        </div>
      )}
    </Drawer>
  );
};
