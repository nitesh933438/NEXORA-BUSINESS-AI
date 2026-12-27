import React, { useEffect, useMemo, useState } from 'react';
import { LogIn, LogOut } from 'lucide-react';
import { AttendancePermissions, DailyRosterRow } from '../../../lib/attendanceModule.ts';
import { AlertBanner, Button, Input, Modal, Select } from '../../ui/index.ts';

export interface CheckInActionModalProps {
  isOpen: boolean;
  mode: 'check_in' | 'check_out';
  initialEmployeeId?: number | null;
  roster: readonly DailyRosterRow[];
  permissions: AttendancePermissions;
  activeOrgId: number | null;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const PRESET_LOCATIONS = [
  'Office · Main Entrance',
  'Remote · Home Office',
  'Client Site / Field',
  'Office · Exit',
] as const;

export const CheckInActionModal: React.FC<CheckInActionModalProps> = ({
  isOpen,
  mode,
  initialEmployeeId,
  roster,
  permissions,
  activeOrgId,
  apiRequest,
  onClose,
  onSuccess,
}) => {
  const [employeeId, setEmployeeId] = useState('');
  const [locationPreset, setLocationPreset] = useState<string>(
    mode === 'check_in' ? PRESET_LOCATIONS[0] : PRESET_LOCATIONS[3]
  );
  const [customLocation, setCustomLocation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const eligibleRows = useMemo(
    () =>
      roster.filter((row) =>
        mode === 'check_in' ? row.canCheckIn : row.canCheckOut
      ),
    [roster, mode]
  );

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSubmitting(false);
    setLocationPreset(mode === 'check_in' ? PRESET_LOCATIONS[0] : PRESET_LOCATIONS[3]);
    setCustomLocation('');

    if (initialEmployeeId) {
      setEmployeeId(String(initialEmployeeId));
    } else if (permissions.scope === 'self' && permissions.linkedEmployeeId) {
      setEmployeeId(String(permissions.linkedEmployeeId));
    } else if (eligibleRows.length > 0) {
      setEmployeeId(String(eligibleRows[0].employee.id));
    } else {
      setEmployeeId('');
    }
  }, [isOpen, mode, initialEmployeeId, permissions.scope, permissions.linkedEmployeeId, eligibleRows]);

  const selectedRow = useMemo(
    () => roster.find((r) => String(r.employee.id) === employeeId) || null,
    [roster, employeeId]
  );

  const blockedReason = useMemo(() => {
    if (!selectedRow) return null;
    if (mode === 'check_in') {
      if (selectedRow.hasCheckedIn) {
        return `${selectedRow.employee.fullName} is already checked in today (duplicate check-in prevented).`;
      }
      if (selectedRow.effectiveStatus === 'on_leave') {
        return `${selectedRow.employee.fullName} is marked on approved leave today.`;
      }
    } else {
      if (!selectedRow.hasCheckedIn) {
        return `${selectedRow.employee.fullName} has not checked in today (check-out requires an active check-in).`;
      }
      if (selectedRow.hasCheckedOut) {
        return `${selectedRow.employee.fullName} has already checked out for today.`;
      }
    }
    return null;
  }, [selectedRow, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canRecordAttendance || !employeeId || blockedReason) {
      return;
    }

    const finalLocation =
      locationPreset === '__custom'
        ? customLocation.trim() || 'Office'
        : locationPreset;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const endpoint =
        mode === 'check_in'
          ? `/organizations/${activeOrgId}/attendance/check-in`
          : `/organizations/${activeOrgId}/attendance/check-out`;
      await apiRequest(endpoint, {
        method: 'POST',
        body: {
          employeeId: Number(employeeId),
          location: finalLocation,
        },
      });
      onSuccess(
        mode === 'check_in'
          ? `Recorded check-in for ${selectedRow?.employee.fullName || 'employee'}.`
          : `Recorded check-out for ${selectedRow?.employee.fullName || 'employee'}.`
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to record attendance action.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'check_in' ? 'Record Daily Check-In' : 'Record Daily Check-Out'}
      subtitle="Server-timestamped attendance recording for today's shift."
      icon={
        mode === 'check_in' ? (
          <LogIn className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <LogOut className="w-4 h-4 text-rose-600 dark:text-rose-400" />
        )
      }
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="att-checkin-modal-form"
            variant={mode === 'check_in' ? 'primary' : 'danger'}
            size="sm"
            loading={submitting}
            disabled={!employeeId || Boolean(blockedReason)}
          >
            {mode === 'check_in' ? 'Confirm Check-In' : 'Confirm Check-Out'}
          </Button>
        </div>
      }
    >
      <form id="att-checkin-modal-form" onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && <AlertBanner tone="error">{errorMsg}</AlertBanner>}
        {blockedReason && <AlertBanner tone="warning">{blockedReason}</AlertBanner>}

        <Select
          label="Employee"
          required
          value={employeeId}
          disabled={permissions.scope === 'self'}
          onChange={(e) => setEmployeeId(e.target.value)}
        >
          <option value="">Select employee...</option>
          {roster.map((row) => (
            <option key={row.employee.id} value={row.employee.id}>
              {row.employee.fullName} ({row.employee.employeeCode}) — {row.stateLabel}
            </option>
          ))}
        </Select>

        <Select
          label={mode === 'check_in' ? 'Check-In Location' : 'Check-Out Location'}
          value={locationPreset}
          onChange={(e) => setLocationPreset(e.target.value)}
        >
          {PRESET_LOCATIONS.map((loc) => (
            <option key={loc} value={loc}>
              {loc}
            </option>
          ))}
          <option value="__custom">Custom location...</option>
        </Select>

        {locationPreset === '__custom' && (
          <Input
            label="Custom Location"
            required
            value={customLocation}
            onChange={(e) => setCustomLocation(e.target.value)}
            placeholder="e.g., Floor 4 · Engineering Desk"
          />
        )}
      </form>
    </Modal>
  );
};
