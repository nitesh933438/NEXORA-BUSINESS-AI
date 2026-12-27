import React, { useMemo } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderKanban,
  GitBranch,
  History,
  MessageSquare,
  Paperclip,
} from 'lucide-react';
import {
  canTransitionTaskStatus,
  EnrichedTask,
  formatPriorityLabel,
  formatTaskStatusLabel,
  ProjectsPermissions,
  TASK_STATUSES,
  TaskStatusId,
} from '../../../lib/projectsModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import { AlertBanner, Button, Card, Drawer, StatusBadge } from '../../ui/index.ts';
import {
  formatEstimatedMinutes,
  formatProjDate,
  formatProjTimestamp,
  getPriorityTone,
  getTaskStatusTone,
} from './ProjectStatusBadges.tsx';

export interface TaskDetailDrawerProps {
  task: EnrichedTask | null;
  auditLogs: readonly any[];
  permissions: ProjectsPermissions;
  movingTaskId: number | null;
  onClose: () => void;
  onTransitionStatus: (taskId: number, targetStatus: TaskStatusId) => Promise<void>;
  onOpenProject: (projectId: number) => void;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const TaskDetailDrawer: React.FC<TaskDetailDrawerProps> = ({
  task,
  auditLogs,
  permissions,
  movingTaskId,
  onClose,
  onTransitionStatus,
  onOpenProject,
  onNavigateModule,
}) => {
  const taskAuditLogs = useMemo(() => {
    if (!task) return [];
    return auditLogs
      .filter(
        (log) =>
          String(log?.entityType || '').toLowerCase() === 'task' &&
          String(log?.entityId || '') === String(task.id)
      )
      .slice(0, 12);
  }, [task, auditLogs]);

  return (
    <Drawer
      isOpen={Boolean(task)}
      onClose={onClose}
      ariaLabel={task ? `Task #${task.id}: ${task.title}` : 'Task details'}
      eyebrow={task ? `Task #${task.id}` : undefined}
      title={task?.title || 'Task Details'}
      badge={
        task ? (
          <StatusBadge tone={getTaskStatusTone(task.status)}>
            {formatTaskStatusLabel(task.status)}
          </StatusBadge>
        ) : undefined
      }
      size="lg"
    >
      {task && (
        <div className="space-y-5">
          {task.isOverdue && (
            <AlertBanner tone="error" title="Task Overdue">
              Due date ({formatProjDate(task.dueDate)}) has passed and the task is still in{' '}
              {formatTaskStatusLabel(task.status)}.
            </AlertBanner>
          )}

          {task.isDueToday && !task.isOverdue && (
            <AlertBanner tone="warning" title="Due Today">
              This deliverable is scheduled for completion today ({formatProjDate(task.dueDate)}).
            </AlertBanner>
          )}

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge tone={getPriorityTone(task.priority)}>
                  {formatPriorityLabel(task.priority)} Priority
                </StatusBadge>
                {task.subtasksCount > 0 && (
                  <span className="text-slate-500 dark:text-slate-400">
                    {task.subtasksCount} subtask(s)
                  </span>
                )}
              </div>

              {permissions.canEdit && !task.isCompleted && (
                <Button
                  size="sm"
                  variant="primary"
                  loading={movingTaskId === task.id}
                  onClick={() => void onTransitionStatus(task.id, 'done')}
                  leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                >
                  Mark as Done
                </Button>
              )}
            </div>

            {task.description ? (
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                {task.description}
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                No description recorded for this task.
              </p>
            )}

            <dl className="grid grid-cols-2 gap-3 text-xs mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Project</dt>
                <dd className="mt-0.5">
                  {task.projectId ? (
                    <button
                      type="button"
                      onClick={() => onOpenProject(task.projectId!)}
                      className="inline-flex items-center gap-1 font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      <FolderKanban className="w-3.5 h-3.5" />
                      <span>{task.projectName}</span>
                    </button>
                  ) : (
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {task.projectName}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Assignee</dt>
                <dd className="mt-0.5 flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {task.assigneeName}
                  </span>
                  {permissions.canViewHr && task.assigneeId && (
                    <button
                      type="button"
                      onClick={() => onNavigateModule('employees-hr')}
                      className="inline-flex items-center gap-0.5 text-[11px] text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      <span>HR Profile</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Due Date</dt>
                <dd
                  className={`font-semibold tabular-nums mt-0.5 ${
                    task.isOverdue
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {formatProjDate(task.dueDate)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Effort (Est / Actual)</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200 tabular-nums mt-0.5">
                  {formatEstimatedMinutes(task.estimatedMinutes)} /{' '}
                  {formatEstimatedMinutes(task.actualMinutes)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Created</dt>
                <dd className="text-slate-700 dark:text-slate-300 tabular-nums mt-0.5">
                  {formatProjTimestamp(task.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Last Updated</dt>
                <dd className="text-slate-700 dark:text-slate-300 tabular-nums mt-0.5">
                  {formatProjTimestamp(task.updatedAt)}
                </dd>
              </div>
            </dl>
          </Card>

          {/* Status Workflow Transition */}
          {permissions.canEdit && (
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
                <Clock className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Workflow Status Transition</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {TASK_STATUSES.map((st) => {
                  const check = canTransitionTaskStatus(task.status, st, permissions);
                  const isCurrent = task.status === st;
                  return (
                    <Button
                      key={st}
                      size="sm"
                      variant={isCurrent ? 'primary' : 'secondary'}
                      disabled={!check.allowed || movingTaskId === task.id}
                      loading={movingTaskId === task.id && !isCurrent}
                      onClick={() => void onTransitionStatus(task.id, st)}
                    >
                      {formatTaskStatusLabel(st)}
                    </Button>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Dependencies */}
          {task.dependencies.length > 0 && (
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                <GitBranch className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Task Dependencies ({task.dependencies.length})</span>
              </div>
              <div className="space-y-1.5 text-xs">
                {task.dependencies.map((dep) => (
                  <div
                    key={dep.id}
                    className="flex items-center justify-between py-1.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {dep.dependsOnTitle}
                    </span>
                    <StatusBadge tone={getTaskStatusTone(dep.dependsOnStatus)}>
                      {formatTaskStatusLabel(dep.dependsOnStatus)}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Comments & Attachments (Read-Only from Workspace Bundle) */}
          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
              <MessageSquare className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Task Comments ({task.comments.length})</span>
            </div>
            {task.comments.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No comments recorded on this task. Adding new task comments requires a dedicated comment submission API route.
              </div>
            ) : (
              <div className="space-y-2">
                {task.comments.map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {c.authorName}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatProjTimestamp(c.createdAt)}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 mt-1">{c.comment}</p>
                  </div>
                ))}
              </div>
            )}

            {task.attachments.length > 0 && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                  <Paperclip className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  <span>Attachments ({task.attachments.length})</span>
                </div>
                <div className="space-y-1 text-xs">
                  {task.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between text-slate-700 dark:text-slate-300"
                    >
                      <span className="truncate">{att.name}</span>
                      <span className="text-[11px] font-mono text-slate-500">#{att.id}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          {/* Audit History */}
          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
              <History className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Task Audit History ({taskAuditLogs.length})</span>
            </div>
            {taskAuditLogs.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No audit events logged for this task yet.
              </div>
            ) : (
              <div className="space-y-2">
                {taskAuditLogs.map((log: any) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900 dark:text-white">
                        {String(log.action || 'TASK_EVENT').replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatProjTimestamp(log.createdAt)}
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

          <AlertBanner tone="info" title="Task Field Editing">
            Task workflow status updates live via the Kanban transition API. Editing task title, assignee, priority, or due date after creation awaits a task update endpoint.
          </AlertBanner>
        </div>
      )}
    </Drawer>
  );
};
