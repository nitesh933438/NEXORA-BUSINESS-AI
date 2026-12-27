import React, { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { HrPermissions, validateDepartmentDraft } from '../../../lib/hrModule.ts';
import { AlertBanner, Button, Input, Modal, Select, Textarea } from '../../ui/index.ts';

export interface DepartmentFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  departments: readonly any[];
  employees: readonly any[];
  permissions: HrPermissions;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  activeOrgId: number | null;
  onCreated: (message: string) => void;
}

export const DepartmentFormModal: React.FC<DepartmentFormModalProps> = ({
  isOpen,
  onClose,
  departments,
  employees,
  permissions,
  apiRequest,
  activeOrgId,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [managerId, setManagerId] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setDescription('');
    setManagerId('');
    setFieldErrors({});
    setSubmitError(null);
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canManageDepartments) return;

    const validation = validateDepartmentDraft(
      { name, description, managerId: managerId || null },
      departments
    );
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError('Please review the department details before saving.');
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      await apiRequest(`/organizations/${activeOrgId}/records`, {
        method: 'POST',
        body: {
          entityType: 'department',
          moduleKey: 'employees-hr',
          payload: {
            name: name.trim(),
            description: description.trim() || null,
            managerId: managerId ? Number(managerId) : null,
          },
        },
      });
      onCreated(`Department '${name.trim()}' created.`);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to create department.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Department"
      subtitle="Organize workforce reporting structure and assign a department head."
      icon={<Building2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="hr-department-create-form"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Create Department
          </Button>
        </div>
      }
    >
      <form id="hr-department-create-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        <Input
          label="Department Name"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Revenue Operations"
          error={fieldErrors.name}
        />

        <Select
          label="Department Head (Optional)"
          value={managerId}
          onChange={(e) => setManagerId(e.target.value)}
        >
          <option value="">No department head assigned</option>
          {employees.map((emp) => (
            <option key={emp.id} value={emp.id}>
              {emp.fullName} — {emp.designation}
            </option>
          ))}
        </Select>

        <Textarea
          label="Description"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Scope, core responsibilities, and cost-center purpose..."
          error={fieldErrors.description}
        />
      </form>
    </Modal>
  );
};
