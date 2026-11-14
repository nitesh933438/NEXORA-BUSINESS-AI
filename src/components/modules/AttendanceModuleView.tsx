import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Coffee,
  Download,
  Filter,
  History,
  Info,
  LogIn,
  LogOut,
  MapPin,
  MoreVertical,
  Plus,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type SubTab = 'daily' | 'history' | 'shifts' | 'leave';

export const AttendanceModuleView: React.FC = () => {
  const { bundle, activeOrg, effectiveRole, apiRequest } = useWorkspace();
  
  const [activeTab, setActiveTab] = useState<SubTab>('daily');
  const [submitting, setSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const employees = bundle?.employees || [];
  const attendance = bundle?.attendance || [];
  const shifts = bundle?.shifts || [];
  const leaveApplications = bundle?.leaveApplications || [];
  const leaveTypes = bundle?.leaveTypes || [];

  const todayStr = new Date().toISOString().split('T')[0];
  const todayAttendance = useMemo(() => {
    return attendance.filter((a: any) => a.date === todayStr);
  }, [attendance, todayStr]);

  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    employeeId: '',
    leaveTypeId: '',
    startDate: new Date().toISOString().split('T')[0],
    endDate: new Date().toISOString().split('T')[0],
    reason: '',
  });

  const handleCheckIn = async (employeeId: number) => {
    setSubmitting(true);
    setFeedbackError(null);
    try {
      await apiRequest(`/organizations/${activeOrg?.id}/attendance/check-in`, {
        method: 'POST',
        body: { employeeId, location: 'Office · Main Entrance' },
      });
      setFeedbackSuccess('Check-in recorded successfully.');
    } catch (err: any) {
      setFeedbackError(err.message || 'Check-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckOut = async (employeeId: number) => {
    setSubmitting(true);
    setFeedbackError(null);
    try {
      await apiRequest(`/organizations/${activeOrg?.id}/attendance/check-out`, {
        method: 'POST',
        body: { employeeId, location: 'Office · Exit' },
      });
      setFeedbackSuccess('Check-out recorded successfully.');
    } catch (err: any) {
      setFeedbackError(err.message || 'Check-out failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm.employeeId) {
      setFeedbackError('Please select an employee.');
      return;
    }
    setSubmitting(true);
    setFeedbackError(null);
    try {
      await apiRequest(`/organizations/${activeOrg?.id}/leave-applications`, {
        method: 'POST',
        body: {
          employeeId: Number(leaveForm.employeeId),
          leaveTypeId: leaveForm.leaveTypeId ? Number(leaveForm.leaveTypeId) : undefined,
          startDate: leaveForm.startDate,
          endDate: leaveForm.endDate,
          reason: leaveForm.reason,
        },
      });
      setFeedbackSuccess('Leave application submitted successfully.');
      setShowLeaveModal(false);
      setLeaveForm({
        employeeId: '',
        leaveTypeId: '',
        startDate: todayStr,
        endDate: todayStr,
        reason: '',
      });
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to submit leave application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLeaveDecision = async (leaveId: number, status: 'approved' | 'rejected') => {
    setSubmitting(true);
    setFeedbackError(null);
    try {
      await apiRequest(`/organizations/${activeOrg?.id}/leave-applications/${leaveId}/decision`, {
        method: 'POST',
        body: { status },
      });
      setFeedbackSuccess(`Leave application ${status} successfully.`);
    } catch (err: any) {
      setFeedbackError(err.message || `Failed to ${status} leave application.`);
    } finally {
      setSubmitting(false);
    }
  };

  const approvedLeavesCount = useMemo(
    () => leaveApplications.filter((app: any) => app.status === 'approved').length,
    [leaveApplications]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400 mb-1">
            <CalendarCheck className="w-3.5 h-3.5" />
            <span>Phase 4 · Time & Attendance Governance</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Attendance & Shift Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Track daily attendance, manage employee shifts, and handle leave applications with server-side timestamp validation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-violet-600" />
            {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button
            onClick={() => setActiveTab('shifts')}
            className="p-2 rounded-lg nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-violet-600 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3 overflow-x-auto whitespace-nowrap scrollbar-hide">
        {[
          { id: 'daily', label: 'Daily Status', icon: Calendar },
          { id: 'history', label: 'Attendance Ledger', icon: History },
          { id: 'leave', label: 'Leave Management', icon: Coffee },
          { id: 'shifts', label: 'Shift Rosters', icon: Clock },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as SubTab)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'bg-violet-600 text-white'
                : 'nx-surface bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-violet-500/40'
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {feedbackError && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
          {feedbackError}
        </div>
      )}
      {feedbackSuccess && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400">
          {feedbackSuccess}
        </div>
      )}

      {/* Daily Status View */}
      {activeTab === 'daily' && (
        <div className="space-y-6">
          {/* Quick Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1">Total Workforce</div>
              <div className="text-xl font-display font-bold text-slate-900 dark:text-white">{employees.length} Employees</div>
            </div>
            <div className="p-4 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase mb-1">Present Today</div>
              <div className="text-xl font-display font-bold text-slate-900 dark:text-white">{todayAttendance.length} Checked-In</div>
            </div>
            <div className="p-4 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 uppercase mb-1">Absent / Late</div>
              <div className="text-xl font-display font-bold text-slate-900 dark:text-white">{Math.max(0, employees.length - todayAttendance.length)} Pending</div>
            </div>
            <div className="p-4 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-bold text-violet-600 dark:text-violet-400 uppercase mb-1">On Leave</div>
              <div className="text-xl font-display font-bold text-slate-900 dark:text-white">{approvedLeavesCount} Approved</div>
            </div>
          </div>

          <div className="nx-surface bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">Employee Check-in Ledger · {todayStr}</h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-50/50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-5">Employee</th>
                    <th className="py-3 px-5">Status</th>
                    <th className="py-3 px-5">Check-In</th>
                    <th className="py-3 px-5">Check-Out</th>
                    <th className="py-3 px-5">Location</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
                  {employees.map((emp: any) => {
                    const record = todayAttendance.find((a: any) => a.employeeId === emp.id);
                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 font-bold text-[10px]">
                              {emp.fullName[0]?.toUpperCase() || 'E'}
                            </div>
                            <div>
                              <div className="font-bold text-slate-900 dark:text-white">{emp.fullName}</div>
                              <div className="text-[10px] text-slate-500 font-mono">{emp.employeeCode}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-5">
                          {record ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 font-bold text-[10px] uppercase">
                              <CheckCircle2 className="w-3 h-3" />
                              {record.status || 'Present'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold text-[10px] uppercase">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-5 font-mono text-slate-600 dark:text-slate-400">
                          {record?.checkIn ? new Date(record.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '--:--'}
                        </td>
                        <td className="py-3 px-5 font-mono text-slate-600 dark:text-slate-400">
                          {record?.checkOut ? new Date(record.checkOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '--:--'}
                        </td>
                        <td className="py-3 px-5">
                          {record && (
                            <div className="flex items-center gap-1.5 text-slate-500 italic text-[11px]">
                              <MapPin className="w-3 h-3 text-violet-500" />
                              <span>{record.checkInLoc || 'Office'}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-5 text-right">
                          {!record ? (
                            <button
                              disabled={submitting}
                              onClick={() => handleCheckIn(emp.id)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shadow-sm shadow-emerald-600/10"
                            >
                              <LogIn className="w-3 h-3" />
                              Check-In
                            </button>
                          ) : !record.checkOut ? (
                            <button
                              disabled={submitting}
                              onClick={() => handleCheckOut(emp.id)}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shadow-sm shadow-rose-600/10"
                            >
                              <LogOut className="w-3 h-3" />
                              Check-Out
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400 font-medium italic">Shift Completed</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Attendance Ledger History View */}
      {activeTab === 'history' && (
        <div className="nx-surface bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">Historical Attendance Ledger ({attendance.length} Records)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-50/50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-3 px-5">Date</th>
                  <th className="py-3 px-5">Employee</th>
                  <th className="py-3 px-5">Status</th>
                  <th className="py-3 px-5">Check-In</th>
                  <th className="py-3 px-5">Check-Out</th>
                  <th className="py-3 px-5">Notes / Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
                {attendance.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">No historical attendance records found.</td>
                  </tr>
                ) : (
                  attendance.map((rec: any) => {
                    const emp = employees.find((e: any) => e.id === rec.employeeId);
                    return (
                      <tr key={rec.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-5 font-mono font-semibold text-slate-900 dark:text-white">{rec.date}</td>
                        <td className="py-3 px-5 font-bold text-slate-800 dark:text-slate-200">{emp?.fullName || `Emp #${rec.employeeId}`}</td>
                        <td className="py-3 px-5">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 font-bold text-[10px] uppercase">
                            {rec.status}
                          </span>
                        </td>
                        <td className="py-3 px-5 font-mono text-slate-500">
                          {rec.checkIn ? new Date(rec.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                        </td>
                        <td className="py-3 px-5 font-mono text-slate-500">
                          {rec.checkOut ? new Date(rec.checkOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}
                        </td>
                        <td className="py-3 px-5 text-slate-500">{rec.notes || rec.checkInLoc || 'Office'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Leave Management View */}
      {activeTab === 'leave' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Leave Applications</h2>
            <button
              onClick={() => setShowLeaveModal(!showLeaveModal)}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-all shadow-lg shadow-violet-600/20 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {showLeaveModal ? 'Cancel' : 'Apply for Leave'}
            </button>
          </div>

          {showLeaveModal && (
            <form
              onSubmit={handleApplyLeave}
              className="p-5 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-violet-500/30 shadow-sm space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">Submit Leave Application</h3>
                <button type="button" onClick={() => setShowLeaveModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Employee</label>
                  <select
                    required
                    value={leaveForm.employeeId}
                    onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">Select Employee</option>
                    {employees.map((emp: any) => (
                      <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Leave Type</label>
                  <select
                    value={leaveForm.leaveTypeId}
                    onChange={(e) => setLeaveForm({ ...leaveForm, leaveTypeId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">General Leave</option>
                    {leaveTypes.map((lt: any) => (
                      <option key={lt.id} value={lt.id}>{lt.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Start Date</label>
                  <input
                    type="date"
                    required
                    value={leaveForm.startDate}
                    onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">End Date</label>
                  <input
                    type="date"
                    required
                    value={leaveForm.endDate}
                    onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Reason for Leave</label>
                <input
                  type="text"
                  required
                  placeholder="Provide reason for leave..."
                  value={leaveForm.reason}
                  onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : 'Submit Application'}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              {leaveApplications.length === 0 ? (
                <div className="p-12 text-center nx-surface bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-800">
                  <Coffee className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-400">No active leave applications found.</p>
                </div>
              ) : (
                leaveApplications.map((app: any) => (
                  <div key={app.id} className="p-5 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center justify-between gap-4 hover:border-violet-500/20 transition-all">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                        <Calendar className="w-5 h-5 text-violet-500" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate">
                          {employees.find((e: any) => e.id === app.employeeId)?.fullName} · {app.totalDays} Day{app.totalDays !== 1 ? 's' : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                          <span className="font-medium text-violet-600">{leaveTypes.find((t: any) => t.id === app.leaveTypeId)?.name || 'General'}</span>
                          <span>•</span>
                          <span>{app.startDate} to {app.endDate}</span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 line-clamp-1 italic">"{app.reason}"</p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        app.status === 'approved' ? 'bg-emerald-500/10 text-emerald-600' : 
                        app.status === 'rejected' ? 'bg-rose-500/10 text-rose-600' : 'bg-amber-500/10 text-amber-600'
                      }`}>
                        {app.status}
                      </span>
                      {app.status === 'pending' && ['owner', 'admin', 'manager', 'hr'].includes(effectiveRole) && (
                        <div className="flex items-center gap-2 mt-1">
                          <button
                            disabled={submitting}
                            onClick={() => handleLeaveDecision(app.id, 'approved')}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Approve
                          </button>
                          <button
                            disabled={submitting}
                            onClick={() => handleLeaveDecision(app.id, 'rejected')}
                            className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-6">
              <div className="p-6 rounded-xl bg-violet-600 text-white shadow-xl shadow-violet-600/20">
                <h3 className="font-display text-sm font-bold mb-4 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4" />
                  Leave Entitlements
                </h3>
                <div className="space-y-4">
                  {leaveTypes.map((type: any) => (
                    <div key={type.id} className="space-y-1.5">
                      <div className="flex justify-between text-[11px] font-bold uppercase">
                        <span>{type.name}</span>
                        <span>{leaveApplications.filter((a: any) => a.leaveTypeId === type.id && a.status === 'approved').length} / {type.annualLimit}</span>
                      </div>
                      <div className="h-1.5 w-full bg-white/20 rounded-full overflow-hidden">
                        <div className="h-full bg-white w-[15%] rounded-full"></div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-5 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <h3 className="font-display text-xs font-bold text-slate-500 uppercase tracking-widest mb-4">Org Leave Policy</h3>
                <ul className="space-y-3">
                  <li className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                    <Info className="w-3.5 h-3.5 text-violet-500 shrink-0 mt-0.5" />
                    <span>Applications must be submitted 48h in advance.</span>
                  </li>
                  <li className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                    <Info className="w-3.5 h-3.5 text-violet-500 shrink-0 mt-0.5" />
                    <span>Emergency sick leave requires digital certificate.</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Shift Rosters View */}
      {activeTab === 'shifts' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {shifts.length === 0 ? (
            <div className="col-span-3 p-8 text-center nx-surface bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              Standard Corporate Shift (09:00 – 18:00) active across organization.
            </div>
          ) : (
            shifts.map((shift: any) => (
              <div key={shift.id} className="p-5 rounded-xl nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="font-display font-bold text-sm text-slate-900 dark:text-white">{shift.name}</div>
                <div className="text-xs font-mono text-violet-600 mt-1">{shift.startTime} – {shift.endTime}</div>
                <div className="text-[11px] text-slate-500 mt-2">Grace Period: {shift.gracePeriodMins || 15} mins</div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
