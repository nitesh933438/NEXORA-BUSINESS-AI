import React, { useEffect, useMemo, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import {
  AttendancePermissions,
  calculateInclusiveLeaveDays,
  computeLeaveTypeEntitlements,
  deriveWeeklyOffDays,
  detectOverlappingLeaves,
  resolveEmployeeWorkingDays,
  validateLeaveApplicationDraft,
} from '../../../lib/attendanceModule.ts';
import { getTodayIsoDate } from '../../../lib/crmModule.ts';
import { resolveSafeTimezone } from '../../../lib/dashboardAnalytics.ts';
import { AlertBanner, Button, Input, Modal, Select, Textarea } from '../../ui/index.ts';

export interface LeaveApplicationModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: readonly any[];
  leaveTypes: readonly any[];
  leaveApplications: readonly any[];
  shifts?: readonly any[];
  permissions: AttendancePermissions;
  activeOrgId: number | null;
  orgTimezone?: string | null;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onSubmitted: (message: string) => void;
}

export const LeaveApplicationModal: React.FC<LeaveApplicationModalProps> = ({
  isOpen,
  onClose,
  employees,
  leaveTypes,
  leaveApplications,
  shifts = [],
  permissions,
  activeOrgId,
  orgTimezone,
  apiRequest,
  onSubmitted,
}) => {
  const todayIso = getTodayIsoDate(Date.now(), resolveSafeTimezone(orgTimezone ?? 'UTC'));
  const [employeeId, setEmployeeId] = useState('');
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [totalDays, setTotalDays] = useState('1');
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
    setStartDate(todayIso);
    setEndDate(todayIso);
    setTotalDays('1');
    setReason('');

    if (permissions.scope === 'self' && permissions.linkedEmployeeId) {
      setEmployeeId(String(permissions.linkedEmployeeId));
    } else if (permissions.linkedEmployeeId) {
      setEmployeeId(String(permissions.linkedEmployeeId));
    } else if (employees[0]?.id) {
      setEmployeeId(String(employees[0].id));
    } else {
      setEmployeeId('');
    }
    setLeaveTypeId(leaveTypes[0]?.id ? String(leaveTypes[0].id) : '');
  }, [isOpen, todayIso, permissions.scope, permissions.linkedEmployeeId, employees, leaveTypes]);

  useEffect(() => {
    const calculated = calculateInclusiveLeaveDays(startDate, endDate);
    if (calculated > 0) {
      setTotalDays(String(calculated));
    }
  }, [startDate, endDate]);

  const overlappingLeaves = useMemo(() => {
    if (!employeeId) return [];
    return detectOverlappingLeaves(
      leaveApplications,
      Number(employeeId),
      startDate,
      endDate
    );
  }, [leaveApplications, employeeId, startDate, endDate]);

  const selectedEntitlement = useMemo(() => {
    if (!employeeId || !leaveTypeId) return null;
    const summary = computeLeaveTypeEntitlements({
      leaveTypes,
      leaveApplications,
      employeeId: Number(employeeId),
    });
    return summary.find((s) => String(s.leaveTypeId) === String(leaveTypeId)) || null;
  }, [employeeId, leaveTypeId, leaveTypes, leaveApplications]);

  const selectedShiftResolution = useMemo(() => {
    if (!employeeId || !Array.isArray(shifts) || shifts.length === 0) return null;
    const emp = employees.find((e) => String(e?.id) === String(employeeId)) || null;
    if (!emp) return null;
    const resolved = resolveEmployeeWorkingDays({ employee: emp, shifts });
    const workDays = Array.from(resolved.workingDays);
    return {
      shiftName: resolved.shift?.name || 'Organization Default Schedule',
      source: resolved.source,
      workDays,
      weeklyOffDays: deriveWeeklyOffDays(workDays),
    };
  }, [employeeId, employees, shifts]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canApplyLeave) return;

    const validation = validateLeaveApplicationDraft({
      employeeId,
      leaveTypeId: leaveTypeId || null,
      startDate,
      endDate,
      totalDays,
      reason,
    });

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError('Please fix the highlighted fields before submitting.');
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      await apiRequest(`/organizations/${activeOrgId}/leave-applications`, {
        method: 'POST',
        body: {
          employeeId: Number(employeeId),
          leaveTypeId: leaveTypeId ? Number(leaveTypeId) : undefined,
          startDate,
          endDate,
          totalDays: Math.max(1, Number(totalDays) || 1),
          reason: reason.trim(),
        },
      });
      onSubmitted('Leave application submitted for approval.');
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to submit leave application.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Apply for Leave"
      subtitle="Submit a date-validated leave application. Pending and approved overlaps are flagged automatically."
      icon={<CalendarPlus className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="att-leave-apply-form"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Submit Leave Request
          </Button>
        </div>
      }
    >
      <form id="att-leave-apply-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        {overlappingLeaves.length > 0 && (
          <AlertBanner tone="warning" title="Overlapping Leave Detected">
            This employee already has {overlappingLeaves.length} pending or approved leave request(s) overlapping {startDate} to {endDate}.
          </AlertBanner>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Select
            label="Employee"
            required
            value={employeeId}
            disabled={permissions.scope === 'self'}
            onChange={(e) => setEmployeeId(e.target.value)}
            error={fieldErrors.employeeId}
          >
            <option value="">Select employee...</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} ({emp.employeeCode})
              </option>
            ))}
          </Select>

          <Select
            label="Leave Type"
            value={leaveTypeId}
            onChange={(e) => setLeaveTypeId(e.target.value)}
          >
            <option value="">Default Organization Leave Type</option>
            {leaveTypes.map((lt) => (
              <option key={lt.id} value={lt.id}>
                {lt.name} ({lt.isPaid ? 'Paid' : 'Unpaid'} · {lt.annualLimit}d/yr limit)
              </option>
            ))}
          </Select>

          <Input
            label="From Date"
            type="date"
            required
            mono
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            error={fieldErrors.startDate}
          />

          <Input
            label="To Date"
            type="date"
            required
            mono
            value={endDate}
            min={startDate}
            onChange={(e) => setEndDate(e.target.value)}
            error={fieldErrors.endDate}
          />

          <Input
            label="Total Leave Days"
            type="number"
            min="1"
            max="365"
            required
            mono
            value={totalDays}
            onChange={(e) => setTotalDays(e.target.value)}
            error={fieldErrors.totalDays}
          />

          {selectedEntitlement && (
            <div className="flex flex-col justify-end pb-1 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Annual Limit Tracking</span>
              <span className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {selectedEntitlement.remainingDays ?? 0}d remaining of {selectedEntitlement.annualLimit}d ({selectedEntitlement.approvedDaysUsed}d approved, {selectedEntitlement.pendingDaysRequested}d pending)
              </span>
            </div>
          )}
        </div>

        {selectedShiftResolution && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-white">
              Shift Schedule: {selectedShiftResolution.shiftName}
            </span>
            {' · '}Working days: {selectedShiftResolution.workDays.join(', ')}
            {' · '}Weekly offs skipped automatically:{' '}
            {selectedShiftResolution.weeklyOffDays.length > 0
              ? selectedShiftResolution.weeklyOffDays.join(', ')
              : 'None'}
          </div>
        )}

        <Textarea
          label="Reason for Leave"
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Provide context for your manager or HR reviewer (minimum 5 characters)..."
          error={fieldErrors.reason}
        />
      </form>
    </Modal>
  );
};
