import React, { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import {
  EMPLOYEE_STATUS_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  formatEmployeeStatusLabel,
  formatEmploymentTypeLabel,
  generateSuggestedEmployeeCode,
  HrPermissions,
  validateEmployeeDraft,
} from '../../../lib/hrModule.ts';
import { AlertBanner, Button, Input, Modal, Select } from '../../ui/index.ts';

export interface EmployeeFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  departments: readonly any[];
  employees: readonly any[];
  shifts?: readonly any[];
  permissions: HrPermissions;
  currency: string;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  activeOrgId: number | null;
  onCreated: (message: string) => void;
}

export const EmployeeFormModal: React.FC<EmployeeFormModalProps> = ({
  isOpen,
  onClose,
  departments,
  employees,
  shifts = [],
  permissions,
  currency,
  apiRequest,
  activeOrgId,
  onCreated,
}) => {
  const [fullName, setFullName] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [designation, setDesignation] = useState('');
  const [reportingManagerId, setReportingManagerId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [employmentType, setEmploymentType] = useState('full_time');
  const [workLocation, setWorkLocation] = useState('');
  const [joiningDate, setJoiningDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState('active');
  const [salary, setSalary] = useState('0');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFullName('');
    setEmployeeCode(generateSuggestedEmployeeCode(employees));
    setEmail('');
    setPhone('');
    setDepartmentId(departments[0]?.id ? String(departments[0].id) : '');
    setDesignation('');
    setReportingManagerId('');
    setShiftId('');
    setEmploymentType('full_time');
    setWorkLocation('');
    setJoiningDate(new Date().toISOString().slice(0, 10));
    setStatus('active');
    setSalary('0');
    setFieldErrors({});
    setSubmitError(null);
  }, [isOpen, departments, employees]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canCreate) return;

    const validation = validateEmployeeDraft(
      {
        fullName,
        employeeCode,
        email,
        phone,
        departmentId: departmentId || null,
        designation,
        reportingManagerId: reportingManagerId || null,
        employmentType,
        workLocation,
        joiningDate,
        status,
        salary: permissions.canViewCompensation ? salary : '0',
      },
      employees
    );

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError('Please fix the highlighted fields before onboarding.');
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      await apiRequest(`/organizations/${activeOrgId}/records`, {
        method: 'POST',
        body: {
          entityType: 'employee',
          moduleKey: 'employees-hr',
          payload: {
            fullName: fullName.trim(),
            employeeCode: employeeCode.trim() || undefined,
            email: email.trim() || null,
            phone: phone.trim() || null,
            departmentId: departmentId ? Number(departmentId) : null,
            designation: designation.trim(),
            reportingManagerId: reportingManagerId ? Number(reportingManagerId) : null,
            shiftId: shiftId ? Number(shiftId) : null,
            employmentType,
            workLocation: workLocation.trim() || null,
            joiningDate,
            status,
            salary: permissions.canViewCompensation ? Number(salary || 0) : 0,
          },
        },
      });
      onCreated(`Onboarded ${fullName.trim()} to the HR directory.`);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to onboard employee.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Onboard Employee"
      subtitle="Add a tenant-isolated HR record. Job designations are separate from workspace RBAC roles."
      icon={<UserPlus className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
      size="xl"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="hr-employee-create-form"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Onboard Employee
          </Button>
        </div>
      }
    >
      <form id="hr-employee-create-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="Full Name"
            required
            autoFocus
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="e.g., Ananya Sharma"
            error={fieldErrors.fullName}
          />
          <Input
            label="Employee Code"
            mono
            value={employeeCode}
            onChange={(e) => setEmployeeCode(e.target.value)}
            placeholder="EMP-101"
            error={fieldErrors.employeeCode}
          />

          <Input
            label="Work Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ananya@company.com"
            error={fieldErrors.email}
          />
          <Input
            label="Phone Number"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+1 555 234 5678"
            error={fieldErrors.phone}
          />

          <Select
            label="Department"
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
          >
            <option value="">Unassigned / General</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>

          <Input
            label="HR Designation / Title"
            required
            value={designation}
            onChange={(e) => setDesignation(e.target.value)}
            placeholder="e.g., Senior Account Executive"
            error={fieldErrors.designation}
          />

          <Select
            label="Reporting Manager"
            value={reportingManagerId}
            onChange={(e) => setReportingManagerId(e.target.value)}
          >
            <option value="">No reporting manager</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} ({emp.designation})
              </option>
            ))}
          </Select>

          <Select
            label="Work Shift"
            value={shiftId}
            onChange={(e) => setShiftId(e.target.value)}
          >
            <option value="">Organization Default Schedule</option>
            {shifts.map((shift) => (
              <option key={shift.id} value={shift.id}>
                {shift.name} ({shift.startTime}–{shift.endTime})
              </option>
            ))}
          </Select>

          <Select
            label="Employment Type"
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value)}
          >
            {EMPLOYMENT_TYPE_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {formatEmploymentTypeLabel(opt)}
              </option>
            ))}
          </Select>

          <Input
            label="Work Location"
            value={workLocation}
            onChange={(e) => setWorkLocation(e.target.value)}
            placeholder="e.g., Bengaluru HQ / Remote"
          />

          <Input
            label="Joining Date"
            type="date"
            required
            mono
            value={joiningDate}
            onChange={(e) => setJoiningDate(e.target.value)}
            error={fieldErrors.joiningDate}
          />

          <Select
            label="Employment Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {EMPLOYEE_STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {formatEmployeeStatusLabel(opt)}
              </option>
            ))}
          </Select>

          {permissions.canViewCompensation && (
            <Input
              label={`Monthly Salary (${currency})`}
              type="number"
              min="0"
              step="0.01"
              mono
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
              error={fieldErrors.salary}
            />
          )}
        </div>
      </form>
    </Modal>
  );
};
