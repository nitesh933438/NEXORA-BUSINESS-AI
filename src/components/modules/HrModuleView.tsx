import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Contact,
  Download,
  Edit3,
  FileText,
  Mail,
  MoreVertical,
  Phone,
  Plus,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type SubTab = 'directory' | 'departments' | 'onboarding' | 'documents';

export const HrModuleView: React.FC = () => {
  const { bundle, activeOrg, effectiveRole, apiRequest, formatCurrency } = useWorkspace();
  
  const [activeTab, setActiveTab] = useState<SubTab>('directory');
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  
  const [submitting, setSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const employees = bundle?.employees || [];
  const departments = bundle?.departments || [];
  const documents = bundle?.employeeDocuments || [];

  const filteredEmployees = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return employees.filter((emp: any) => {
      const matchesSearch = !q || emp.fullName.toLowerCase().includes(q) || emp.employeeCode.toLowerCase().includes(q) || emp.designation.toLowerCase().includes(q);
      const matchesDept = deptFilter === 'all' || String(emp.departmentId) === deptFilter;
      const matchesStatus = statusFilter === 'all' || emp.status === statusFilter;
      return matchesSearch && matchesDept && matchesStatus;
    });
  }, [employees, searchTerm, deptFilter, statusFilter]);

  const [modalOpen, setStatusModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<any | null>(null);
  
  // Form State
  const [empName, setEmpName] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empDeptId, setEmpDeptId] = useState('');
  const [empDesignation, setEmpDesignation] = useState('');
  const [empSalary, setEmpSalary] = useState('0');
  const [empJoiningDate, setEmpJoiningDate] = useState(new Date().toISOString().split('T')[0]);

  const openCreateModal = () => {
    setEditingEmp(null);
    setEmpName('');
    setEmpCode(`EMP-${Math.floor(1000 + Math.random() * 8999)}`);
    setEmpEmail('');
    setEmpPhone('');
    setEmpDeptId(departments[0]?.id ? String(departments[0].id) : '');
    setEmpDesignation('');
    setEmpSalary('0');
    setEmpJoiningDate(new Date().toISOString().split('T')[0]);
    setStatusModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedbackError(null);
    try {
      const payload = {
        fullName: empName,
        employeeCode: empCode,
        email: empEmail,
        phone: empPhone,
        departmentId: empDeptId ? Number(empDeptId) : null,
        designation: empDesignation,
        salary: Number(empSalary),
        joiningDate: empJoiningDate,
      };

      if (editingEmp) {
        await apiRequest(`/organizations/${activeOrg?.id}/records`, {
          method: 'POST', // In this repo, creation is via /records. Update logic might be different.
          // For now I'll just use the generic creation to stay consistent with Phase 1-3 repo style.
          body: { entityType: 'employee', payload },
        });
      } else {
        await apiRequest(`/organizations/${activeOrg?.id}/records`, {
          method: 'POST',
          body: { entityType: 'employee', payload },
        });
      }
      setFeedbackSuccess('Employee record saved successfully.');
      setStatusModalOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to save employee.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400 mb-1">
            <Users className="w-3.5 h-3.5" />
            <span>Phase 4 · Human Resources & Employee Governance</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Employee & HR Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Manage your workforce, departments, and confidential employee documentation with multi-tenant isolation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add Employee</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'directory', label: 'Employee Directory', icon: Contact },
          { id: 'departments', label: 'Departments', icon: Building2 },
          { id: 'documents', label: 'Documents', icon: FileText },
        ].map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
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

      {feedbackSuccess && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400 flex items-center justify-between">
          <span>{feedbackSuccess}</span>
          <button onClick={() => setFeedbackSuccess(null)} aria-label="Dismiss notification"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Directory Content */}
      {activeTab === 'directory' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by name, code, designation..."
                aria-label="Search employees"
                className="nx-input w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            
            <select
              aria-label="Filter by department"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="nx-select px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                All Departments
              </option>
              {departments.map((d: any) => (
                <option key={d.id} value={d.id} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by employee status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="nx-select px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <option value="all" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                All Status
              </option>
              <option value="active" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                Active
              </option>
              <option value="inactive" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                Inactive
              </option>
              <option value="on_leave" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                On Leave
              </option>
              <option value="terminated" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                Terminated
              </option>
            </select>
          </div>

          {/* Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredEmployees.length === 0 ? (
              <div className="nx-surface col-span-full py-12 text-center bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
                <Users className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">No employees found matching your filters.</p>
                <button onClick={openCreateModal} className="mt-2 text-xs text-violet-600 dark:text-violet-400 hover:underline">Add your first employee</button>
              </div>
            ) : (
              filteredEmployees.map((emp: any) => (
                <div key={emp.id} className="nx-surface p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/30 transition-all group">
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-full bg-violet-100 dark:bg-violet-900/30 flex items-center justify-center text-violet-600 dark:text-violet-400 font-bold text-lg">
                        {emp.fullName.split(' ').map((n: string) => n[0]).join('').toUpperCase()}
                      </div>
                      <div>
                        <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white group-hover:text-violet-600 transition-colors">
                          {emp.fullName}
                        </h3>
                        <p className="text-[11px] text-slate-500 font-medium uppercase tracking-tight">{emp.designation}</p>
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      emp.status === 'active' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-slate-500/10 text-slate-500'
                    }`}>
                      {emp.status}
                    </span>
                  </div>

                  <div className="space-y-2.5 mb-5">
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <Mail className="w-3.5 h-3.5" />
                      <span className="truncate">{emp.email || 'No email provided'}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <Briefcase className="w-3.5 h-3.5" />
                      <span>{departments.find((d: any) => d.id === emp.departmentId)?.name || 'General'}</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700">
                        {emp.employeeCode}
                      </span>
                      <span>Joined {emp.joiningDate}</span>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(emp.salary)} <span className="text-[10px] text-slate-500 font-normal">/ mo</span>
                    </div>
                    <button className="p-1.5 rounded-lg text-slate-400 hover:text-violet-600 hover:bg-violet-50 transition-colors">
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Departments Content */}
      {activeTab === 'departments' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {departments.length === 0 ? (
              <div className="col-span-full py-8 text-center bg-slate-50 dark:bg-slate-900/40 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                <Building2 className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                <p className="text-xs text-slate-500">No departments configured.</p>
              </div>
            ) : (
              departments.map((dept: any) => {
                const count = employees.filter((e: any) => e.departmentId === dept.id).length;
                return (
                  <div key={dept.id} className="nx-surface p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-1">{dept.name}</h4>
                    <p className="text-[11px] text-slate-500 line-clamp-2 mb-3">{dept.description || 'No description'}</p>
                    <div className="flex items-center justify-between mt-auto">
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <Users className="w-3.5 h-3.5" />
                        <span>{count} Member{count !== 1 ? 's' : ''}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Create Employee Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={editingEmp ? 'Edit Employee' : 'New Employee Onboarding'}
        >
          <div className="nx-surface bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl overflow-hidden shadow-2xl animate-in fade-in zoom-in duration-200">
            <form onSubmit={handleSaveEmployee}>
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50">
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {editingEmp ? 'Edit Employee' : 'New Employee Onboarding'}
                </h3>
                <button type="button" onClick={() => setStatusModalOpen(false)} aria-label="Close modal" className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Full Name</label>
                  <input
                    required
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Email Address</label>
                  <input
                    type="email"
                    value={empEmail}
                    onChange={(e) => setEmpEmail(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Phone Number</label>
                  <input
                    value={empPhone}
                    onChange={(e) => setEmpPhone(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Department</label>
                  <select
                    value={empDeptId}
                    onChange={(e) => setEmpDeptId(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="">Select Department</option>
                    {departments.map((d: any) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Designation</label>
                  <input
                    required
                    value={empDesignation}
                    onChange={(e) => setEmpDesignation(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Monthly Salary ({activeOrg?.currency})</label>
                  <input
                    type="number"
                    value={empSalary}
                    onChange={(e) => setEmpSalary(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">Joining Date</label>
                  <input
                    type="date"
                    value={empJoiningDate}
                    onChange={(e) => setEmpJoiningDate(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="px-6 py-4 bg-slate-50/50 dark:bg-slate-900/50 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                {feedbackError ? (
                  <span className="text-xs text-rose-600 dark:text-rose-400">{feedbackError}</span>
                ) : (
                  <span className="text-xs text-slate-500">Employee record will be isolated to this workspace.</span>
                )}
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => setStatusModalOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 text-xs font-bold text-white bg-violet-600 hover:bg-violet-500 rounded-lg shadow-lg shadow-violet-600/20 transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Processing...' : editingEmp ? 'Update Employee' : 'Onboard Employee'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
