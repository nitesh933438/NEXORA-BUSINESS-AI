import React, { useMemo } from 'react';
import { Clock, Coffee, ExternalLink } from 'lucide-react';
import {
  AttendancePermissions,
  computeLeaveTypeEntitlements,
  EnrichedAttendanceRecord,
  EnrichedLeaveApplication,
  formatAttendanceStatusLabel,
  formatMinutesToHours,
} from '../../../lib/attendanceModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import { Button, Card, Drawer, StatusBadge } from '../../ui/index.ts';
import {
  formatAttDate,
  formatAttTime,
  getAttendanceStatusTone,
  getLeaveStatusTone,
} from './AttendanceStatusBadges.tsx';

export interface EmployeeAttendanceQuickDrawerProps {
  employee: any | null;
  departmentName: string;
  records: readonly EnrichedAttendanceRecord[];
  leaves: readonly EnrichedLeaveApplication[];
  leaveTypes: readonly any[];
  permissions: AttendancePermissions;
  onClose: () => void;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const EmployeeAttendanceQuickDrawer: React.FC<EmployeeAttendanceQuickDrawerProps> = ({
  employee,
  departmentName,
  records,
  leaves,
  leaveTypes,
  permissions,
  onClose,
  onNavigateModule,
}) => {
  const empRecords = useMemo(() => {
    if (!employee) return [];
    return records
      .filter((r) => r.employeeId === Number(employee.id))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [employee, records]);

  const empLeaves = useMemo(() => {
    if (!employee) return [];
    return leaves.filter((l) => l.employeeId === Number(employee.id));
  }, [employee, leaves]);

  const entitlements = useMemo(() => {
    if (!employee) return [];
    return computeLeaveTypeEntitlements({
      leaveTypes,
      leaveApplications: leaves,
      employeeId: Number(employee.id),
    });
  }, [employee, leaveTypes, leaves]);

  const stats = useMemo(() => {
    const present = empRecords.filter((r) =>
      ['present', 'remote', 'half_day', 'late'].includes(r.effectiveStatus)
    ).length;
    const late = empRecords.filter((r) => r.isLate).length;
    const totalMinutes = empRecords.reduce((s, r) => s + r.totalWorkingMinutes, 0);
    const approvedDays = empLeaves
      .filter((l) => l.status === 'approved')
      .reduce((s, l) => s + l.totalDays, 0);
    return { present, late, totalMinutes, approvedDays };
  }, [empRecords, empLeaves]);

  return (
    <Drawer
      isOpen={Boolean(employee)}
      onClose={onClose}
      ariaLabel={employee ? `${employee.fullName} attendance profile` : 'Employee Attendance'}
      eyebrow={employee ? `${employee.employeeCode} · Attendance Summary` : undefined}
      title={employee?.fullName || 'Employee Attendance'}
      size="lg"
    >
      {employee && (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {employee.designation || 'Team Member'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {departmentName} {employee.workLocation ? `· ${employee.workLocation}` : ''}
                </div>
              </div>
              {permissions.canViewHrProfiles && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onNavigateModule('employees-hr')}
                  rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Open in Employees & HR
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Days Attended</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {stats.present}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Late Arrivals</div>
                <div className="font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                  {stats.late}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Hours Logged</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {formatMinutesToHours(stats.totalMinutes)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Approved Leave</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {stats.approvedDays}d
                </div>
              </div>
            </div>
          </Card>

          {entitlements.length > 0 && (
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
                <Coffee className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Leave Limits & Usage</span>
              </div>
              <div className="space-y-2 text-xs">
                {entitlements.map((e) => (
                  <div
                    key={e.leaveTypeId}
                    className="flex items-center justify-between py-1.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200">{e.name}</span>
                    <span className="tabular-nums text-slate-600 dark:text-slate-300">
                      {e.approvedDaysUsed} used / {e.annualLimit}d ({e.remainingDays ?? 0}d left)
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
              <Clock className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Recent Attendance Logs ({empRecords.length})</span>
            </div>
            {empRecords.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No attendance logs recorded yet.
              </div>
            ) : (
              <div className="space-y-2">
                {empRecords.slice(0, 8).map((rec) => (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between gap-2 text-xs py-1.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                  >
                    <div>
                      <div className="font-mono font-medium text-slate-900 dark:text-white">
                        {formatAttDate(rec.date)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatAttTime(rec.checkIn)} – {formatAttTime(rec.checkOut)}
                        {rec.totalWorkingMinutes > 0
                          ? ` · ${formatMinutesToHours(rec.totalWorkingMinutes)}`
                          : ''}
                      </div>
                    </div>
                    <StatusBadge tone={getAttendanceStatusTone(rec.effectiveStatus)}>
                      {formatAttendanceStatusLabel(rec.effectiveStatus)}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <div className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
              Leave History ({empLeaves.length})
            </div>
            {empLeaves.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No leave applications submitted.
              </div>
            ) : (
              <div className="space-y-2">
                {empLeaves.slice(0, 6).map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between gap-2 text-xs py-1.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-white truncate">
                        {l.leaveTypeName} ({l.totalDays}d)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatAttDate(l.startDate)} → {formatAttDate(l.endDate)}
                      </div>
                    </div>
                    <StatusBadge tone={getLeaveStatusTone(l.status)}>
                      {l.status}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </Drawer>
  );
};
