import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare } from 'lucide-react';
import {
  EnrichedProject,
  formatPriorityLabel,
  formatTaskStatusLabel,
  PRIORITY_LEVELS,
  ProjectsPermissions,
  TaskStatusId,
  validateTaskDraft,
} from '../../../lib/projectsModule.ts';
import { AlertBanner, Button, Input, Modal, Select, Textarea } from '../../ui/index.ts';

export interface CreateTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: readonly EnrichedProject[];
  employees: readonly any[];
  initialProjectId?: number | null;
  initialStatus?: TaskStatusId;
  permissions: ProjectsPermissions;
  activeOrgId: number | null;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onCreated: (message: string) => void;
}

const INITIAL_TASK_STATUSES: readonly TaskStatusId[] = ['todo', 'in_progress', 'review', 'done'];

export const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
  isOpen,
  onClose,
  projects,
  employees,
  initialProjectId,
  initialStatus = 'todo',
  permissions,
  activeOrgId,
  apiRequest,
  onCreated,
}) => {
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [priority, setPriority] = useState('medium');
  const [status, setStatus] = useState<string>('todo');
  const [dueDate, setDueDate] = useState('');
  const [estimatedMinutes, setEstimatedMinutes] = useState('60');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const validProjectIds = useMemo(
    () => new Set(projects.map((p) => Number(p.id))),
    [projects]
  );

  const activeEmployees = useMemo(
    () =>
      employees.filter(
        (e) => String(e?.status || 'active').toLowerCase() !== 'terminated'
      ),
    [employees]
  );

  useEffect(() => {
    if (!isOpen) return;
    setTitle('');
    setProjectId(initialProjectId ? String(initialProjectId) : '');
    setAssigneeId(permissions.linkedEmployeeId ? String(permissions.linkedEmployeeId) : '');
    setPriority('medium');
    setStatus(INITIAL_TASK_STATUSES.includes(initialStatus) ? initialStatus : 'todo');
    setDueDate('');
    setEstimatedMinutes('60');
    setDescription('');
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
  }, [isOpen, initialProjectId, initialStatus, permissions.linkedEmployeeId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canCreate || submitting) return;

    const validation = validateTaskDraft(
      {
        title,
        projectId: projectId || null,
        assigneeId: assigneeId || null,
        priority,
        status,
        dueDate,
        estimatedMinutes,
        description,
      },
      validProjectIds
    );

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError('Please fix the highlighted fields before creating the task.');
      return;
    }

    const chosenEmp = assigneeId
      ? activeEmployees.find((emp) => String(emp.id) === String(assigneeId))
      : null;

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      await apiRequest(`/organizations/${activeOrgId}/records`, {
        method: 'POST',
        body: {
          entityType: 'task',
          moduleKey: 'projects-tasks',
          payload: {
            projectId: projectId ? Number(projectId) : null,
            title: title.trim(),
            description: description.trim() || null,
            assigneeId: chosenEmp ? Number(chosenEmp.id) : null,
            assigneeName: chosenEmp ? String(chosenEmp.fullName) : 'Unassigned',
            priority,
            status,
            dueDate: dueDate || null,
            estimatedMinutes: Math.max(0, Math.floor(Number(estimatedMinutes) || 0)),
          },
        },
      });
      onCreated(`Task '${title.trim()}' created.`);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to create task.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Project Task"
      subtitle="Assign a deliverable to a project and team member with priority and deadline tracking."
      icon={<CheckSquare className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="pt-create-task-form"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Create Task
          </Button>
        </div>
      }
    >
      <form id="pt-create-task-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        <Input
          label="Task Title"
          required
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g., Finalize customer onboarding checklist"
          error={fieldErrors.title}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Select
            label="Project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            error={fieldErrors.projectId}
          >
            <option value="">General / No Project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>

          <Select
            label="Assignee"
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="">Unassigned</option>
            {activeEmployees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} {emp.designation ? `· ${emp.designation}` : ''}
              </option>
            ))}
          </Select>

          <Select
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            error={fieldErrors.priority}
          >
            {PRIORITY_LEVELS.map((pr) => (
              <option key={pr} value={pr}>
                {formatPriorityLabel(pr)}
              </option>
            ))}
          </Select>

          <Select
            label="Initial Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            error={fieldErrors.status}
          >
            {INITIAL_TASK_STATUSES.map((st) => (
              <option key={st} value={st}>
                {formatTaskStatusLabel(st)}
              </option>
            ))}
          </Select>

          <Input
            label="Due Date"
            type="date"
            mono
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            error={fieldErrors.dueDate}
          />

          <Input
            label="Estimated Effort (Minutes)"
            type="number"
            min="0"
            max="100000"
            mono
            value={estimatedMinutes}
            onChange={(e) => setEstimatedMinutes(e.target.value)}
            error={fieldErrors.estimatedMinutes}
          />
        </div>

        <Textarea
          label="Task Description & Acceptance Criteria"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe deliverables, handoff expectations, or dependencies..."
          error={fieldErrors.description}
        />
      </form>
    </Modal>
  );
};
