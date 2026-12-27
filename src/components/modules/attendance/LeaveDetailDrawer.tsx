import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, FileText, ShieldAlert, UserCheck, XCircle } from 'lucide-react';
import {
  AttendancePermissions,
  canDecideLeaveApplication,
  computeLeaveTypeEntitlements,
  detectOverlappingLeaves,
  EnrichedLeaveApplication,
} from '../../../lib/attendanceModule.ts';
import { AlertBanner, Button, Card, Drawer, StatusBadge, Textarea } from '../../ui/index.ts';
import { formatAttDate, formatAttTimestamp, getLeaveStatusTone } from './AttendanceStatusBadges.tsx';

export interface LeaveDetailDrawerProps {
  leave: EnrichedLeaveApplication | null;
  leaveTypes: readonly any[];
  leaveApplications: readonly any[];
  employees: readonly any[];
  permissions: AttendancePermissions;
  submittingDecision: boolean;
  onClose: () => void;
  onDecideLeave: (
    leaveId: number,
    decision: 'approved' | 'rejected',
    rejectionReason?: string
  ) => Promise<void>;
  onCancelLeave?: (leaveId: number, cancelReason?: string) => Promise<void>;
  onOpenEmployeeStats?: (employeeId: number) => void;
}

export const LeaveDetailDrawer: React.FC<LeaveDetailDrawerProps> = ({
  leave,
  leaveTypes,
  leaveApplications,
  employees,
  permissions,
  submittingDecision,
  onClose,
  onDecideLeave,
  onCancelLeave,
  onOpenEmployeeStats,
}) => {
  const [rejectionReason, setRejectionReason] = useState('');
  const [confirmDecision, setConfirmDecision] = useState<'approved' | 'rejected' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  useEffect(() => {
    setRejectionReason('');
    setConfirmDecision(null);
    setConfirmCancel(false);
    setCancelReason('');
  }, [leave?.id]);

  const decisionEligibility = useMemo(() => {
    if (!leave) return { allowed: false, reason: '' };
    return canDecideLeaveApplication(leave, employees, permissions);
  }, [leave, employees, permissions]);

  const overlaps = useMemo(() => {
    if (!leave) return [];
    return detectOverlappingLeaves(
      leaveApplications.filter((l: any) => Number(l?.id) !== leave.id),
      leave.employeeId,
      leave.startDate,
      leave.endDate
    );
  }, [leave, leaveApplications]);

  const entitlement = useMemo(() => {
    if (!leave) return null;
    const rows = computeLeaveTypeEntitlements({
      leaveTypes,
      leaveApplications,
      employeeId: leave.employeeId,
    });
    return rows.find((r) => r.leaveTypeId === leave.leaveTypeId) || null;
  }, [leave, leaveTypes, leaveApplications]);

  const handleConfirm = async () => {
    if (!leave || !confirmDecision) return;
    await onDecideLeave(
      leave.id,
      confirmDecision,
      confirmDecision === 'rejected' ? rejectionReason.trim() || undefined : undefined
    );
    setConfirmDecision(null);
  };

  return (
    <Drawer
      isOpen={Boolean(leave)}
      onClose={onClose}
      ariaLabel={leave ? `Leave request #${leave.id}` : 'Leave details'}
      eyebrow={leave ? `Leave Request #${leave.id}` : undefined}
      title={leave ? `${leave.employeeName} · ${leave.leaveTypeName}` : 'Leave Request'}
      badge={
        leave ? (
          <StatusBadge tone={getLeaveStatusTone(leave.status)}>
            {leave.status.toUpperCase()}
          </StatusBadge>
        ) : undefined
      }
      size="lg"
    >
      {leave && (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {leave.employeeName}{' '}
                  <span className="font-mono text-xs text-slate-500">
                    ({leave.employeeCode})
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {leave.designation} · {leave.departmentName}
                </div>
              </div>
              {onOpenEmployeeStats && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpenEmployeeStats(leave.employeeId)}
                >
                  Employee Attendance Stats
                </Button>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs pt-3 border-t border-slate-100 dark:border-slate-800">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">From Date</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {formatAttDate(leave.startDate)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">To Date</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {formatAttDate(leave.endDate)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Duration</dt>
                <dd className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {leave.totalDays} day{leave.totalDays !== 1 ? 's' : ''} ({leave.isPaid ? 'Paid' : 'Unpaid'})
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Applied On</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatAttTimestamp(leave.appliedAt)}
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
              <FileText className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Submitted Reason</span>
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
              {leave.reason || 'No reason provided.'}
            </p>
          </Card>

          {entitlement && (
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                <Calendar className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Leave Type Annual Limit ({entitlement.name})</span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Annual Limit</div>
                  <div className="font-semibold text-slate-900 dark:text-white tabular-nums">
                    {entitlement.annualLimit}d
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Approved Used</div>
                  <div className="font-semibold text-slate-900 dark:text-white tabular-nums">
                    {entitlement.approvedDaysUsed}d
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Remaining</div>
                  <div className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {entitlement.remainingDays ?? 0}d
                  </div>
                </div>
              </div>
            </Card>
          )}

          {overlaps.length > 0 && (
            <AlertBanner tone="warning" title="Overlapping Leave Warning">
              {overlaps.length} other pending/approved leave request(s) for {leave.employeeName} overlap this date window.
            </AlertBanner>
          )}

          {(leave.approvedByEmail || leave.rejectionReason) && (
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2">
                <UserCheck className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Review Decision</span>
              </div>
              <div className="space-y-1.5 text-xs">
                {leave.approvedByEmail && (
                  <div className="text-slate-600 dark:text-slate-300">
                    Reviewed by: <span className="font-medium text-slate-900 dark:text-white">{leave.approvedByEmail}</span>
                  </div>
                )}
                {leave.rejectionReason && (
                  <div className="text-rose-600 dark:text-rose-400">
                    Rejection reason: {leave.rejectionReason}
                  </div>
                )}
              </div>
            </Card>
          )}

          {leave.status === 'pending' && (
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
                <ShieldAlert className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Approval Decision</span>
              </div>

              {!decisionEligibility.allowed ? (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {decisionEligibility.reason}
                </div>
              ) : confirmDecision ? (
                <div className="space-y-3">
                  <AlertBanner tone={confirmDecision === 'rejected' ? 'warning' : 'info'}>
                    Confirm {confirmDecision === 'approved' ? 'approval' : 'rejection'} of {leave.employeeName}&apos;s {leave.totalDays}-day leave request?
                  </AlertBanner>
                  {confirmDecision === 'rejected' && (
                    <Textarea
                      label="Rejection Reason (Optional)"
                      rows={2}
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      placeholder="Explain why this leave request cannot be accommodated..."
                    />
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmDecision(null)}
                      disabled={submittingDecision}
                    >
                      Back
                    </Button>
                    <Button
                      size="sm"
                      variant={confirmDecision === 'approved' ? 'primary' : 'danger'}
                      loading={submittingDecision}
                      onClick={() => void handleConfirm()}
                    >
                      Confirm {confirmDecision === 'approved' ? 'Approval' : 'Rejection'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setConfirmDecision('approved')}
                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  >
                    Approve Leave
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmDecision('rejected')}
                    leftIcon={<XCircle className="w-3.5 h-3.5" />}
                  >
                    Reject Leave
                  </Button>
                </div>
              )}
            </Card>
          )}

          {onCancelLeave && (leave.status === 'pending' || leave.status === 'approved') && (
            <Card>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Leave Withdrawal / Cancellation
                </span>
              </div>
              {confirmCancel ? (
                <div className="space-y-3">
                  <AlertBanner tone="warning">
                    Cancelling this {leave.status} leave will mark it cancelled and remove or revert leave attendance records created for {leave.employeeName}.
                  </AlertBanner>
                  <Textarea
                    label="Cancellation Reason (Optional)"
                    rows={2}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Provide reason for withdrawing or cancelling this leave..."
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmCancel(false)}
                      disabled={submittingDecision}
                    >
                      Back
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={submittingDecision}
                      onClick={async () => {
                        await onCancelLeave(leave.id, cancelReason.trim() || undefined);
                        setConfirmCancel(false);
                      }}
                    >
                      Confirm Cancellation
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Need to withdraw or revoke this leave request?
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmCancel(true)}
                  >
                    Cancel Leave
                  </Button>
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </Drawer>
  );
};
