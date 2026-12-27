import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Layers } from 'lucide-react';
import {
  AttendancePermissions,
  validateHolidayDraft,
  validateLeaveTypeDraft,
  validateShiftDraft,
  WEEKDAY_NAMES,
} from '../../../lib/attendanceModule.ts';
import { AlertBanner, Button, Input, Modal, Textarea } from '../../ui/index.ts';

export type AttendanceConfigEntity = 'shift' | 'holiday' | 'leave_type';

export interface AttendanceConfigModalProps {
  isOpen: boolean;
  entityType: AttendanceConfigEntity;
  permissions: AttendancePermissions;
  activeOrgId: number | null;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onClose: () => void;
  onCreated: (message: string) => void;
}

export const AttendanceConfigModal: React.FC<AttendanceConfigModalProps> = ({
  isOpen,
  entityType,
  permissions,
  activeOrgId,
  apiRequest,
  onClose,
  onCreated,
}) => {
  const todayIso = new Date().toISOString().slice(0, 10);

  // Shift state
  const [shiftName, setShiftName] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('18:00');
  const [graceMinutes, setGraceMinutes] = useState('15');
  const [workDays, setWorkDays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

  // Holiday state
  const [holidayName, setHolidayName] = useState('');
  const [holidayDate, setHolidayDate] = useState(todayIso);
  const [isOptional, setIsOptional] = useState(false);

  // Leave Type state
  const [leaveTypeName, setLeaveTypeName] = useState('');
  const [leaveTypeDesc, setLeaveTypeDesc] = useState('');
  const [annualLimit, setAnnualLimit] = useState('12');
  const [isPaid, setIsPaid] = useState(true);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setShiftName('');
    setStartTime('09:00');
    setEndTime('18:00');
    setGraceMinutes('15');
    setWorkDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    setHolidayName('');
    setHolidayDate(todayIso);
    setIsOptional(false);
    setLeaveTypeName('');
    setLeaveTypeDesc('');
    setAnnualLimit('12');
    setIsPaid(true);
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
  }, [isOpen, entityType, todayIso]);

  const toggleWorkDay = (day: string) => {
    setWorkDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canConfigureAttendance) return;

    let payload: Record<string, any> = {};
    if (entityType === 'shift') {
      const v = validateShiftDraft({
        name: shiftName,
        startTime,
        endTime,
        gracePeriodMinutes: graceMinutes,
        workDays,
      });
      if (!v.valid) {
        setFieldErrors(v.errors);
        setSubmitError('Review shift settings before saving.');
        return;
      }
      payload = {
        name: shiftName.trim(),
        startTime: startTime.trim(),
        endTime: endTime.trim(),
        gracePeriodMinutes: Math.floor(Number(graceMinutes)),
        workDays,
      };
    } else if (entityType === 'holiday') {
      const v = validateHolidayDraft({
        name: holidayName,
        date: holidayDate,
        isOptional,
      });
      if (!v.valid) {
        setFieldErrors(v.errors);
        setSubmitError('Review holiday details before saving.');
        return;
      }
      payload = {
        name: holidayName.trim(),
        date: holidayDate.trim(),
        isOptional,
      };
    } else {
      const v = validateLeaveTypeDraft({
        name: leaveTypeName,
        description: leaveTypeDesc,
        annualLimit,
        isPaid,
      });
      if (!v.valid) {
        setFieldErrors(v.errors);
        setSubmitError('Review leave type policy details before saving.');
        return;
      }
      payload = {
        name: leaveTypeName.trim(),
        description: leaveTypeDesc.trim() || null,
        annualLimit: Math.floor(Number(annualLimit)),
        isPaid,
      };
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      await apiRequest(`/organizations/${activeOrgId}/records`, {
        method: 'POST',
        body: {
          entityType,
          moduleKey: 'attendance',
          payload,
        },
      });
      const label =
        entityType === 'shift'
          ? `Shift '${shiftName.trim()}' created.`
          : entityType === 'holiday'
            ? `Holiday '${holidayName.trim()}' added.`
            : `Leave type '${leaveTypeName.trim()}' created.`;
      onCreated(label);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to save record.');
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    entityType === 'shift'
      ? 'Create Work Shift'
      : entityType === 'holiday'
        ? 'Add Organization Holiday'
        : 'Create Leave Type';

  const subtitle =
    entityType === 'shift'
      ? 'Define working hours, late grace period, and weekly off schedule.'
      : entityType === 'holiday'
        ? 'Register an official or optional holiday on the workspace calendar.'
        : 'Configure an annual leave category and paid/unpaid entitlement limit.';

  const icon =
    entityType === 'shift' ? (
      <Clock className="w-4 h-4 text-violet-600 dark:text-violet-400" />
    ) : entityType === 'holiday' ? (
      <Calendar className="w-4 h-4 text-violet-600 dark:text-violet-400" />
    ) : (
      <Layers className="w-4 h-4 text-violet-600 dark:text-violet-400" />
    );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={icon}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="att-config-create-form"
            variant="primary"
            size="sm"
            loading={submitting}
          >
            Save
          </Button>
        </div>
      }
    >
      <form id="att-config-create-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        {entityType === 'shift' && (
          <>
            <Input
              label="Shift Name"
              required
              autoFocus
              value={shiftName}
              onChange={(e) => setShiftName(e.target.value)}
              placeholder="e.g., Core Day Shift"
              error={fieldErrors.name}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Start Time (24h)"
                type="time"
                required
                mono
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                error={fieldErrors.startTime}
              />
              <Input
                label="End Time (24h)"
                type="time"
                required
                mono
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                error={fieldErrors.endTime}
              />
            </div>
            <Input
              label="Grace Period (Minutes)"
              type="number"
              min="0"
              max="240"
              mono
              value={graceMinutes}
              onChange={(e) => setGraceMinutes(e.target.value)}
              error={fieldErrors.gracePeriodMinutes}
            />
            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Working Days (unselected days act as Weekly Offs)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_NAMES.map((day) => {
                  const selected = workDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleWorkDay(day)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                        selected
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
              {fieldErrors.workDays && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                  {fieldErrors.workDays}
                </p>
              )}
            </div>
          </>
        )}

        {entityType === 'holiday' && (
          <>
            <Input
              label="Holiday Name"
              required
              autoFocus
              value={holidayName}
              onChange={(e) => setHolidayName(e.target.value)}
              placeholder="e.g., Independence Day"
              error={fieldErrors.name}
            />
            <Input
              label="Date"
              type="date"
              required
              mono
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              error={fieldErrors.date}
            />
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isOptional}
                onChange={(e) => setIsOptional(e.target.checked)}
                className="rounded border-slate-300 text-violet-600"
              />
              <span>Optional / Floating Holiday</span>
            </label>
          </>
        )}

        {entityType === 'leave_type' && (
          <>
            <Input
              label="Leave Type Name"
              required
              autoFocus
              value={leaveTypeName}
              onChange={(e) => setLeaveTypeName(e.target.value)}
              placeholder="e.g., Sick Leave"
              error={fieldErrors.name}
            />
            <Input
              label="Annual Limit (Days)"
              type="number"
              min="0"
              max="365"
              required
              mono
              value={annualLimit}
              onChange={(e) => setAnnualLimit(e.target.value)}
              error={fieldErrors.annualLimit}
            />
            <Textarea
              label="Policy Description"
              rows={2}
              value={leaveTypeDesc}
              onChange={(e) => setLeaveTypeDesc(e.target.value)}
              placeholder="Eligibility and documentation policy..."
              error={fieldErrors.description}
            />
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isPaid}
                onChange={(e) => setIsPaid(e.target.checked)}
                className="rounded border-slate-300 text-violet-600"
              />
              <span>Paid Leave Category</span>
            </label>
          </>
        )}
      </form>
    </Modal>
  );
};
