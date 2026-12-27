import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  FolderKanban,
  History,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  buildEmployee360Profile,
  formatEmployeeStatusLabel,
  formatEmploymentTypeLabel,
  HrPermissions,
  toNumericSalary,
} from '../../../lib/hrModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import { AlertBanner, Button, Card, Drawer, Select, StatusBadge } from '../../ui/index.ts';
import {
  EmployeeAvatar,
  formatHrDate,
  formatHrTenure,
  formatHrTimestamp,
  getDocumentExpiryLabel,
  getDocumentExpiryTone,
  getEmployeeStatusTone,
  getEmploymentTypeTone,
  getLeaveStatusTone,
} from './HrStatusBadges.tsx';

export interface EmployeeDetailDrawerProps {
  employee: any | null;
  bundle: any;
  permissions: HrPermissions;
  activeOrgId: number | null;
  formatCurrency: (val: number | string) => string;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onClose: () => void;
  onSelectEmployee: (employeeId: number) => void;
  onNavigateModule: (moduleId: ModuleId) => void;
  onRequestLeaveDecision: (
    leaveId: number,
    decision: 'approved' | 'rejected',
    employeeName: string
  ) => void;
  onDownloadDocument: (fileId: number, fallbackUrl?: string) => Promise<void>;
  onShiftUpdated?: (message: string) => void;
}

export const EmployeeDetailDrawer: React.FC<EmployeeDetailDrawerProps> = ({
  employee,
  bundle,
  permissions,
  activeOrgId,
  formatCurrency,
  apiRequest,
  onClose,
  onSelectEmployee,
  onNavigateModule,
  onRequestLeaveDecision,
  onDownloadDocument,
  onShiftUpdated,
}) => {
  const [downloadingDocId, setDownloadingDocId] = useState<number | null>(null);
  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [savingShift, setSavingShift] = useState(false);
  const [shiftError, setShiftError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedShiftId(employee?.shiftId ? String(employee.shiftId) : '');
    setShiftError(null);
  }, [employee?.id, employee?.shiftId]);

  const orgShifts = useMemo(
    () => (Array.isArray(bundle?.shifts) ? bundle.shifts : []),
    [bundle?.shifts]
  );

  const profile = useMemo(() => {
    if (!employee) return null;
    return buildEmployee360Profile({
      employee,
      bundle,
      permissions,
      activeOrgId,
    });
  }, [employee, bundle, permissions, activeOrgId]);

  const handleOpenDoc = async (docId: number, storageFileId: number | null, fileUrl: string) => {
    if (!storageFileId) return;
    setDownloadingDocId(docId);
    try {
      await onDownloadDocument(storageFileId, fileUrl);
    } finally {
      setDownloadingDocId(null);
    }
  };

  const handleSaveShift = async () => {
    if (!activeOrgId || !employee?.id || !permissions.canEdit) return;
    setSavingShift(true);
    setShiftError(null);
    try {
      const nextShiftId = selectedShiftId ? Number(selectedShiftId) : null;
      await apiRequest(`/organizations/${activeOrgId}/employees/${employee.id}/shift`, {
        method: 'PATCH',
        body: { shiftId: nextShiftId },
      });
      const targetShift = nextShiftId
        ? orgShifts.find((s: any) => Number(s?.id) === nextShiftId)
        : null;
      onShiftUpdated?.(
        targetShift
          ? `Assigned ${employee.fullName} to shift "${targetShift.name}".`
          : `Cleared custom shift override for ${employee.fullName} (using organization default schedule).`
      );
    } catch (err: any) {
      setShiftError(err?.message || 'Failed to update employee shift.');
    } finally {
      setSavingShift(false);
    }
  };

  return (
    <Drawer
      isOpen={Boolean(employee && profile)}
      onClose={onClose}
      ariaLabel={employee ? `${employee.fullName} Employee 360` : 'Employee Profile'}
      eyebrow={employee ? `${employee.employeeCode} · Employee 360` : undefined}
      title={employee?.fullName || 'Employee Profile'}
      badge={
        employee ? (
          <StatusBadge tone={getEmployeeStatusTone(employee.status)}>
            {formatEmployeeStatusLabel(employee.status)}
          </StatusBadge>
        ) : undefined
      }
      size="xl"
    >
      {profile && employee && (
        <div className="space-y-5">
          {/* Identity & Role Header Card */}
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <EmployeeAvatar
                  fullName={employee.fullName || 'Employee'}
                  profileImageUrl={employee.profileImageUrl}
                  activeOrgId={activeOrgId}
                  apiRequest={apiRequest}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {employee.designation || 'Team Member'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                    <span>{profile.department?.name || 'General / Unassigned'}</span>
                    <span>·</span>
                    <span>Joined {formatHrDate(employee.joiningDate)}</span>
                    <span>({formatHrTenure(employee.joiningDate)})</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge tone={getEmploymentTypeTone(employee.employmentType)}>
                      {formatEmploymentTypeLabel(employee.employmentType)}
                    </StatusBadge>
                    {profile.teamLink.permitted && profile.teamLink.member && (
                      <StatusBadge tone="info">
                        Team Role: {String(profile.teamLink.member.role || '').toUpperCase()}
                      </StatusBadge>
                    )}
                  </div>
                </div>
              </div>

              {permissions.canViewCompensation ? (
                <div className="sm:text-right shrink-0">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Monthly Salary
                  </div>
                  <div className="text-lg font-display font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                    {formatCurrency(toNumericSalary(employee.salary))}
                  </div>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Compensation Restricted</span>
                </div>
              )}
            </div>
          </Card>

          {/* Contact & Reporting Hierarchy */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
                <Mail className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Work Contact & Location</span>
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400">Work Email</dt>
                  <dd className="font-medium text-slate-900 dark:text-white truncate">
                    {employee.email || 'Not provided'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <Phone className="w-3 h-3" /> Phone
                  </dt>
                  <dd className="font-medium text-slate-900 dark:text-white font-mono">
                    {employee.phone || 'Not provided'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> Work Location
                  </dt>
                  <dd className="font-medium text-slate-900 dark:text-white">
                    {employee.workLocation || 'Not specified'}
                  </dd>
                </div>
                {permissions.canViewCompensation && profile.emergencyContact && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Emergency Contact
                    </div>
                    <div className="text-xs text-slate-800 dark:text-slate-200">
                      {profile.emergencyContact.raw ||
                        [
                          profile.emergencyContact.name,
                          profile.emergencyContact.relationship,
                          profile.emergencyContact.phone,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                    </div>
                  </div>
                )}
              </dl>
            </Card>

            <Card>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
                <Building2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Reporting Line</span>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Reporting Manager
                  </div>
                  {profile.reportingManager ? (
                    <button
                      type="button"
                      onClick={() => onSelectEmployee(Number(profile.reportingManager.id))}
                      className="w-full text-left px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-violet-500/40 bg-slate-50/70 dark:bg-slate-950/60 transition-colors cursor-pointer"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {profile.reportingManager.fullName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {profile.reportingManager.designation}
                      </div>
                    </button>
                  ) : (
                    <div className="text-slate-500 dark:text-slate-400">
                      Top-level / No manager assigned
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Direct Reports ({profile.directReports.length})
                  </div>
                  {profile.directReports.length === 0 ? (
                    <div className="text-slate-500 dark:text-slate-400">No direct reports</div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {profile.directReports.slice(0, 6).map((rep) => (
                        <button
                          key={rep.id}
                          type="button"
                          onClick={() => onSelectEmployee(Number(rep.id))}
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-800 hover:border-violet-500/40 text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {rep.fullName}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Assigned Work Shift
                    </span>
                    <StatusBadge tone={profile.assignedShift ? 'info' : 'neutral'}>
                      {profile.assignedShift
                        ? `${profile.assignedShift.name} (${profile.assignedShift.startTime}–${profile.assignedShift.endTime})`
                        : 'Organization Default'}
                    </StatusBadge>
                  </div>
                  {permissions.canEdit && activeOrgId && (
                    <div className="space-y-1.5">
                      {shiftError && <AlertBanner tone="error">{shiftError}</AlertBanner>}
                      <div className="flex items-end gap-2">
                        <div className="flex-1">
                          <Select
                            label="Reassign Shift"
                            value={selectedShiftId}
                            onChange={(e) => setSelectedShiftId(e.target.value)}
                          >
                            <option value="">Organization Default Schedule</option>
                            {orgShifts.map((shift: any) => (
                              <option key={shift.id} value={shift.id}>
                                {shift.name} ({shift.startTime}–{shift.endTime})
                              </option>
                            ))}
                          </Select>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={savingShift}
                          disabled={
                            savingShift ||
                            selectedShiftId === (employee?.shiftId ? String(employee.shiftId) : '')
                          }
                          onClick={() => void handleSaveShift()}
                        >
                          Save Shift
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          </div>

          {/* Attendance & Leave Integration */}
          <Card>
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Clock className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Attendance & Leave History</span>
              </div>
              {profile.attendanceSummary.permitted && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onNavigateModule('attendance')}
                  rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Open Attendance Module
                </Button>
              )}
            </div>

            {!profile.attendanceSummary.permitted ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Attendance & leave records require attendance view permissions.</span>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Logs Recorded</div>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {profile.attendanceSummary.totalLogs}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Present / Remote</div>
                    <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                      {profile.attendanceSummary.presentCount + profile.attendanceSummary.remoteCount}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Approved Leave Days</div>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {profile.leaveSummary.totalApprovedDays}d
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Requests</div>
                    <div className="font-bold text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                      {profile.leaveSummary.pendingCount}
                    </div>
                  </div>
                </div>

                {profile.leaveSummary.applications.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Recent Leave Applications
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {profile.leaveSummary.applications.slice(0, 5).map((leave: any) => (
                        <div
                          key={leave.id}
                          className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-white flex items-center gap-2">
                              <span>{leave.leaveTypeName}</span>
                              <StatusBadge tone={getLeaveStatusTone(leave.status)}>
                                {leave.status}
                              </StatusBadge>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {formatHrDate(leave.startDate)} → {formatHrDate(leave.endDate)} ({leave.totalDays}d) · {leave.reason}
                            </div>
                          </div>

                          {leave.status === 'pending' && permissions.canDecideLeave && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  onRequestLeaveDecision(
                                    Number(leave.id),
                                    'approved',
                                    employee.fullName
                                  )
                                }
                                leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  onRequestLeaveDecision(
                                    Number(leave.id),
                                    'rejected',
                                    employee.fullName
                                  )
                                }
                                leftIcon={<XCircle className="w-3.5 h-3.5 text-red-600" />}
                              >
                                Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {profile.attendanceSummary.recentLogs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Latest Attendance Logs
                    </div>
                    <div className="space-y-1">
                      {profile.attendanceSummary.recentLogs.slice(0, 4).map((att: any) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between text-xs py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950"
                        >
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {formatHrDate(att.date)}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {att.totalWorkingMinutes ? `${Math.round(att.totalWorkingMinutes / 60 * 10) / 10}h logged` : att.checkInLoc || 'Recorded'}
                          </span>
                          <StatusBadge tone={att.status === 'present' ? 'success' : 'neutral'}>
                            {att.status}
                          </StatusBadge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Employee Documents */}
          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <FileText className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Employee Documents ({profile.documents.length})</span>
              </div>
            </div>

            {profile.documents.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No document records linked to this employee in `employee_documents`.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {profile.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="p-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-white truncate">
                        {doc.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                        <span>{doc.fileType || 'Document'}</span>
                        <span>·</span>
                        <StatusBadge tone={getDocumentExpiryTone(doc.expiryState)}>
                          {getDocumentExpiryLabel(doc.expiryState, doc.expiryDate)}
                        </StatusBadge>
                      </div>
                    </div>
                    {doc.storageFileId ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={downloadingDocId === doc.id}
                        onClick={() => handleOpenDoc(doc.id, doc.storageFileId, doc.fileUrl)}
                        leftIcon={<Download className="w-3.5 h-3.5" />}
                      >
                        Download
                      </Button>
                    ) : (
                      <span className="text-[11px] text-slate-400">External / Unmanaged ref</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Projects & Tasks Integration */}
          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <FolderKanban className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Projects & Assigned Tasks</span>
              </div>
              {profile.projectsSummary.permitted && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onNavigateModule('projects-tasks')}
                  rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                >
                  Open Projects
                </Button>
              )}
            </div>

            {!profile.projectsSummary.permitted ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Project workload requires Projects & Tasks view permission.
              </div>
            ) : profile.projectsSummary.ownedProjects.length === 0 &&
              profile.projectsSummary.memberProjects.length === 0 &&
              profile.projectsSummary.assignedTasks.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No projects or tasks currently assigned to this employee.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-3 text-slate-600 dark:text-slate-300">
                  <span>
                    Owned Projects:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {profile.projectsSummary.ownedProjects.length}
                    </strong>
                  </span>
                  <span>
                    Team Projects:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {profile.projectsSummary.memberProjects.length}
                    </strong>
                  </span>
                  <span>
                    Open Tasks:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {profile.projectsSummary.openTaskCount}
                    </strong>
                  </span>
                </div>
                {profile.projectsSummary.assignedTasks.slice(0, 5).map((task: any) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950"
                  >
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {task.title}
                    </span>
                    <StatusBadge tone={task.status === 'done' ? 'success' : 'info'}>
                      {task.status}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* HR Audit History */}
          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-3">
              <History className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Employee Activity Trail</span>
            </div>
            {profile.auditTrail.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                No HR audit entries recorded for this employee yet.
              </div>
            ) : (
              <div className="space-y-2">
                {profile.auditTrail.slice(0, 8).map((entry) => (
                  <div
                    key={entry.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900 dark:text-white">
                        {entry.summary}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {formatHrTimestamp(entry.createdAt)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Actor: {entry.actorEmail}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <AlertBanner tone="info" title="Record Governance">
            Creating new employee records, approving leave requests, and managing HR vault storage are live. In-place employee profile edits and archival updates await a dedicated backend <code className="font-mono">PATCH /employees/:id</code> endpoint.
          </AlertBanner>
        </div>
      )}
    </Drawer>
  );
};
