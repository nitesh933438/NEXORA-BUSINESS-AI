import React, { useEffect, useState } from 'react';
import { FolderPlus } from 'lucide-react';
import {
  formatPriorityLabel,
  formatProjectStatusLabel,
  PRIORITY_LEVELS,
  PROJECT_STATUSES,
  ProjectsPermissions,
  validateProjectDraft,
} from '../../../lib/projectsModule.ts';
import { AlertBanner, Button, Input, Modal, Select, Textarea } from '../../ui/index.ts';

export interface CreateProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: readonly any[];
  customers: readonly any[];
  permissions: ProjectsPermissions;
  activeOrgId: number | null;
  currencyCode: string;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onCreated: (message: string) => void;
}

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  isOpen,
  onClose,
  employees,
  customers,
  permissions,
  activeOrgId,
  currencyCode,
  apiRequest,
  onCreated,
}) => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [status, setStatus] = useState('planning');
  const [priority, setPriority] = useState('medium');
  const [budget, setBudget] = useState('0');
  const [startDate, setStartDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setClientName('');
    setOwnerId(permissions.linkedEmployeeId ? String(permissions.linkedEmployeeId) : '');
    setStatus('planning');
    setPriority('medium');
    setBudget('0');
    setStartDate(todayIso);
    setDueDate('');
    setDescription('');
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
  }, [isOpen, permissions.linkedEmployeeId, todayIso]);

  const activeEmployees = employees.filter(
    (e) => String(e?.status || 'active').toLowerCase() !== 'terminated'
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canCreate || submitting) return;

    const validation = validateProjectDraft({
      name,
      clientName,
      ownerId: ownerId || null,
      status,
      priority,
      budget,
      startDate,
      dueDate,
      description,
    });

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError('Please resolve the highlighted fields before creating the project.');
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      await apiRequest(`/organizations/${activeOrgId}/records`, {
        method: 'POST',
        body: {
          entityType: 'project',
          moduleKey: 'projects-tasks',
          payload: {
            name: name.trim(),
            clientName: clientName.trim() || null,
            ownerId: ownerId ? Number(ownerId) : null,
            status,
            priority,
            budget: Math.max(0, Number(budget) || 0),
            startDate: startDate || null,
            dueDate: dueDate || null,
            description: description.trim() || null,
          },
        },
      });
      onCreated(`Project '${name.trim()}' created.`);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to create project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create New Project"
      subtitle="Establish a workspace project with manager ownership, priority, budget, and timeline."
      icon={<FolderPlus className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="pt-create-project-form"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Create Project
          </Button>
        </div>
      }
    >
      <form id="pt-create-project-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        <Input
          label="Project Name"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Enterprise ERP Rollout Q4"
          error={fieldErrors.name}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {permissions.canViewCrm && customers.length > 0 ? (
            <div>
              <Input
                label="Client / Account Name"
                list="pt-crm-clients-list"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Type or select CRM customer..."
                error={fieldErrors.clientName}
              />
              <datalist id="pt-crm-clients-list">
                {customers.map((c) => (
                  <option
                    key={c.id}
                    value={c.company ? `${c.name} (${c.company})` : c.name}
                  />
                ))}
              </datalist>
            </div>
          ) : (
            <Input
              label="Client / Stakeholder (Optional)"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g., Internal Operations or Client Name"
              error={fieldErrors.clientName}
            />
          )}

          <Select
            label="Project Manager / Owner"
            value={ownerId}
            onChange={(e) => setOwnerId(e.target.value)}
          >
            <option value="">Unassigned</option>
            {activeEmployees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} {emp.designation ? `(${emp.designation})` : ''}
              </option>
            ))}
          </Select>

          <Select
            label="Initial Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            error={fieldErrors.status}
          >
            {PROJECT_STATUSES.map((st) => (
              <option key={st} value={st}>
                {formatProjectStatusLabel(st)}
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

          <Input
            label={`Allocated Budget (${currencyCode})`}
            type="number"
            min="0"
            step="0.01"
            mono
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            error={fieldErrors.budget}
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Date"
              type="date"
              mono
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              error={fieldErrors.startDate}
            />
            <Input
              label="Due Date"
              type="date"
              mono
              value={dueDate}
              min={startDate || undefined}
              onChange={(e) => setDueDate(e.target.value)}
              error={fieldErrors.dueDate}
            />
          </div>
        </div>

        <Textarea
          label="Project Scope & Description"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Key milestones, deliverables, and stakeholder goals..."
          error={fieldErrors.description}
        />
      </form>
    </Modal>
  );
};
