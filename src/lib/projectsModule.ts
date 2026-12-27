import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';
import { parseRecordTimestamp } from './dashboardAnalytics.ts';

export type ProjectsTabId = 'overview' | 'projects' | 'tasks' | 'kanban' | 'activity';

export type ProjectStatusId = 'planning' | 'active' | 'completed' | 'on_hold' | 'archived';
export type TaskStatusId = 'todo' | 'in_progress' | 'review' | 'testing' | 'done' | 'blocked';
export type PriorityLevel = 'low' | 'medium' | 'high' | 'urgent';

export type ProjectSortKey =
  | 'updated_desc'
  | 'due_asc'
  | 'progress_desc'
  | 'name_asc'
  | 'budget_desc'
  | 'tasks_desc';

export type TaskSortKey =
  | 'sequence_asc'
  | 'due_asc'
  | 'priority_desc'
  | 'updated_desc'
  | 'title_asc';

export type TaskDueQuickFilter =
  | 'all'
  | 'overdue'
  | 'due_today'
  | 'upcoming'
  | 'no_due_date'
  | 'completed';

export const PROJECT_STATUSES: readonly ProjectStatusId[] = [
  'planning',
  'active',
  'completed',
  'on_hold',
  'archived',
];

export const TASK_STATUSES: readonly TaskStatusId[] = [
  'todo',
  'in_progress',
  'review',
  'testing',
  'done',
  'blocked',
];

export const KANBAN_PRIMARY_COLUMNS: ReadonlyArray<{
  id: TaskStatusId;
  label: string;
  description: string;
}> = [
  { id: 'todo', label: 'To Do', description: 'Planned and queued deliverables' },
  { id: 'in_progress', label: 'In Progress', description: 'Actively being executed' },
  { id: 'review', label: 'Review', description: 'Awaiting stakeholder or peer review' },
  { id: 'done', label: 'Done', description: 'Completed and verified tasks' },
];

export const PRIORITY_LEVELS: readonly PriorityLevel[] = ['low', 'medium', 'high', 'urgent'];

const PRIORITY_RANK: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface ProjectsPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewHr: boolean;
  canViewTeam: boolean;
  canViewCrm: boolean;
  canViewNotifications: boolean;
  isManagementRole: boolean;
  linkedEmployeeId: number | null;
  currentUserEmail: string;
}

export interface ScopedProjectsData {
  projects: any[];
  projectMembers: any[];
  tasks: any[];
  taskComments: any[];
  taskAttachments: any[];
  taskDependencies: any[];
  employees: any[];
  members: any[];
  customers: any[];
  auditLogs: any[];
}

export interface ProjectTeamMemberInfo {
  employeeId: number;
  fullName: string;
  employeeCode: string;
  designation: string;
  role: 'owner' | 'manager' | 'member' | 'viewer' | 'assignee';
}

export interface EnrichedProject {
  id: number;
  organizationId: number | null;
  name: string;
  description: string | null;
  clientName: string | null;
  ownerId: number | null;
  ownerName: string;
  ownerCode: string | null;
  status: ProjectStatusId;
  priority: PriorityLevel;
  budget: number;
  startDate: string | null;
  dueDate: string | null;
  storedProgress: number;
  progressPct: number;
  progressSource: 'tasks' | 'stored';
  totalTasks: number;
  completedTasks: number;
  inProgressTasks: number;
  overdueTasks: number;
  blockedTasks: number;
  totalEstimatedMinutes: number;
  totalActualMinutes: number;
  isOverdue: boolean;
  isUpcoming: boolean;
  isCompleted: boolean;
  teamMembers: ProjectTeamMemberInfo[];
  tags: string[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface EnrichedTaskComment {
  id: number;
  taskId: number;
  employeeId: number | null;
  authorName: string;
  comment: string;
  createdAt: string | null;
}

export interface EnrichedTaskDependency {
  id: number;
  dependsOnTaskId: number;
  dependsOnTitle: string;
  dependsOnStatus: TaskStatusId;
  type: string;
}

export interface EnrichedTask {
  id: number;
  organizationId: number | null;
  projectId: number | null;
  projectName: string;
  projectStatus: ProjectStatusId | null;
  title: string;
  description: string | null;
  assigneeId: number | null;
  assigneeName: string;
  assigneeCode: string | null;
  priority: PriorityLevel;
  status: TaskStatusId;
  dueDate: string | null;
  estimatedMinutes: number;
  actualMinutes: number;
  sequence: number;
  parentTaskId: number | null;
  subtasksCount: number;
  isOverdue: boolean;
  isDueToday: boolean;
  isUpcoming: boolean;
  isCompleted: boolean;
  tags: string[];
  comments: EnrichedTaskComment[];
  attachments: Array<{ id: number; name: string; fileUrl: string }>;
  dependencies: EnrichedTaskDependency[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ProjectsOverviewMetrics {
  todayIso: string;
  totalProjects: number;
  activeProjects: number;
  planningProjects: number;
  completedProjects: number;
  onHoldProjects: number;
  archivedProjects: number;
  overdueProjects: number;
  upcomingProjects: number;
  totalBudget: number;
  totalTasks: number;
  pendingTasks: number;
  inProgressTasks: number;
  reviewTasks: number;
  blockedTasks: number;
  completedTasks: number;
  overdueTasks: number;
  tasksDueToday: number;
  upcomingTasks: number;
  completionPercentage: number | null;
  projectStatusDistribution: Array<{ status: ProjectStatusId; label: string; count: number; pct: number }>;
  taskStatusDistribution: Array<{ status: TaskStatusId; label: string; count: number; pct: number }>;
  priorityDistribution: Array<{ priority: PriorityLevel; label: string; count: number; pct: number }>;
  upcomingDeadlines: Array<{
    kind: 'project' | 'task';
    id: number;
    title: string;
    subtitle: string;
    dueDate: string;
    isOverdue: boolean;
    isDueToday: boolean;
    priority: PriorityLevel;
    statusLabel: string;
  }>;
  recentActivity: Array<{
    id: string;
    timestamp: string | null;
    title: string;
    subtitle: string;
    entityType: 'project' | 'task';
    entityId: number | null;
  }>;
}

export interface ProjectDraftInput {
  name: string;
  description?: string;
  clientName?: string;
  ownerId?: string | number | null;
  status?: string;
  priority?: string;
  budget?: string | number;
  startDate?: string;
  dueDate?: string;
}

export interface TaskDraftInput {
  title: string;
  description?: string;
  projectId?: string | number | null;
  assigneeId?: string | number | null;
  assigneeName?: string;
  priority?: string;
  status?: string;
  dueDate?: string;
  estimatedMinutes?: string | number;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

function resolveModuleRow(
  permsList: readonly any[],
  effectiveRole: RoleType,
  moduleKey: string,
  isSuperAdmin: boolean
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  if (isSuperAdmin) {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }
  if (!Array.isArray(permsList) || permsList.length === 0) {
    const isOwner = effectiveRole === 'owner';
    return { canView: isOwner, canCreate: isOwner, canEdit: isOwner, canDelete: isOwner };
  }
  const row = permsList.find(
    (p: any) =>
      p &&
      typeof p === 'object' &&
      p.role === effectiveRole &&
      p.moduleKey === moduleKey
  );
  if (!row || typeof row.canView !== 'boolean') {
    const isOwner = effectiveRole === 'owner';
    return { canView: isOwner, canCreate: isOwner, canEdit: isOwner, canDelete: isOwner };
  }
  return {
    canView: row.canView === true,
    canCreate: row.canCreate === true,
    canEdit: row.canEdit === true,
    canDelete: row.canDelete === true,
  };
}

/**
 * Resolves strict, fail-closed permissions for Projects & Tasks Management.
 */
export function resolveProjectsPermissions(
  bundle: Pick<WorkspaceBundle, 'permissions' | 'employees'> | null | undefined,
  effectiveRole: RoleType,
  userProfile?: { id?: number | null; email?: string | null; isSuperAdmin?: boolean } | null,
  options?: { isSuperAdmin?: boolean }
): ProjectsPermissions {
  const isSuperAdmin = Boolean(options?.isSuperAdmin ?? userProfile?.isSuperAdmin);
  const permsList = Array.isArray(bundle?.permissions) ? bundle!.permissions : [];
  const employees = Array.isArray(bundle?.employees) ? bundle!.employees : [];

  const projRow = resolveModuleRow(permsList, effectiveRole, 'projects-tasks', isSuperAdmin);
  const hrRow = resolveModuleRow(permsList, effectiveRole, 'employees-hr', isSuperAdmin);
  const teamRow = resolveModuleRow(permsList, effectiveRole, 'team', isSuperAdmin);
  const crmRow = resolveModuleRow(permsList, effectiveRole, 'crm', isSuperAdmin);
  const notifRow = resolveModuleRow(permsList, effectiveRole, 'notifications', isSuperAdmin);

  const currentUserEmail = String(userProfile?.email || '').trim().toLowerCase();
  const currentUserId = userProfile?.id ? Number(userProfile.id) : null;

  const linkedEmployee =
    employees.find((emp: any) => {
      if (!emp) return false;
      if (currentUserId && Number(emp.userId) === currentUserId) return true;
      if (currentUserEmail && String(emp.email || '').trim().toLowerCase() === currentUserEmail) {
        return true;
      }
      return false;
    }) || null;

  const isManagementRole =
    isSuperAdmin ||
    effectiveRole === 'owner' ||
    effectiveRole === 'admin' ||
    effectiveRole === 'manager';

  return {
    canView: projRow.canView,
    canCreate: projRow.canView && projRow.canCreate,
    canEdit: projRow.canView && projRow.canEdit,
    canDelete: projRow.canView && projRow.canDelete,
    canViewHr: hrRow.canView,
    canViewTeam: teamRow.canView,
    canViewCrm: crmRow.canView,
    canViewNotifications: notifRow.canView,
    isManagementRole,
    linkedEmployeeId: linkedEmployee?.id ? Number(linkedEmployee.id) : null,
    currentUserEmail,
  };
}

function belongsToActiveOrg(record: any, activeOrgId?: number | null): boolean {
  if (!record || typeof record !== 'object') return false;
  if (!activeOrgId) return true;
  if (record.organizationId === undefined || record.organizationId === null) return true;
  return Number(record.organizationId) === Number(activeOrgId);
}

/**
 * Enforces fail-closed tenant and RBAC isolation for Projects & Tasks data.
 * Strips sensitive employee compensation / emergency contact fields cleanly.
 */
export function scopeProjectsData(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  permissions: ProjectsPermissions,
  activeOrgId?: number | null
): ScopedProjectsData {
  if (!permissions.canView) {
    return {
      projects: [],
      projectMembers: [],
      tasks: [],
      taskComments: [],
      taskAttachments: [],
      taskDependencies: [],
      employees: [],
      members: [],
      customers: [],
      auditLogs: [],
    };
  }

  const projects = (Array.isArray(bundle?.projects) ? bundle!.projects : []).filter((p) =>
    belongsToActiveOrg(p, activeOrgId)
  );
  const projectIds = new Set(projects.map((p: any) => Number(p.id)));

  const projectMembers = (Array.isArray(bundle?.projectMembers) ? bundle!.projectMembers : []).filter(
    (pm: any) => pm && projectIds.has(Number(pm.projectId))
  );

  const tasks = (Array.isArray(bundle?.tasks) ? bundle!.tasks : []).filter((t) =>
    belongsToActiveOrg(t, activeOrgId)
  );
  const taskIds = new Set(tasks.map((t: any) => Number(t.id)));

  const taskComments = (Array.isArray(bundle?.taskComments) ? bundle!.taskComments : []).filter(
    (c: any) => c && taskIds.has(Number(c.taskId))
  );
  const taskAttachments = (
    Array.isArray(bundle?.taskAttachments) ? bundle!.taskAttachments : []
  ).filter((a: any) => a && taskIds.has(Number(a.taskId)));
  const taskDependencies = (
    Array.isArray(bundle?.taskDependencies) ? bundle!.taskDependencies : []
  ).filter((d: any) => d && taskIds.has(Number(d.taskId)));

  // Strip sensitive HR fields (salary, emergencyContactJson) so Projects & Tasks never exposes compensation
  const employees = (Array.isArray(bundle?.employees) ? bundle!.employees : [])
    .filter((e) => belongsToActiveOrg(e, activeOrgId))
    .map((e: any) => ({
      id: e.id,
      userId: e.userId ?? null,
      employeeCode: e.employeeCode ?? '',
      fullName: e.fullName ?? '',
      email: e.email ?? null,
      departmentId: e.departmentId ?? null,
      designation: e.designation ?? null,
      status: e.status ?? 'active',
    }));

  const members = permissions.canViewTeam
    ? (Array.isArray(bundle?.members) ? bundle!.members : []).filter((m) =>
        belongsToActiveOrg(m, activeOrgId)
      )
    : [];

  const customers = permissions.canViewCrm
    ? (Array.isArray(bundle?.customers) ? bundle!.customers : [])
        .filter((c) => belongsToActiveOrg(c, activeOrgId))
        .map((c: any) => ({
          id: c.id,
          name: c.name ?? '',
          company: c.company ?? null,
        }))
    : [];

  const auditLogs = (Array.isArray(bundle?.auditLogs) ? bundle!.auditLogs : []).filter(
    (log: any) => {
      if (!belongsToActiveOrg(log, activeOrgId)) return false;
      const et = String(log?.entityType || '').toLowerCase();
      return ['project', 'task', 'project_member', 'task_comment'].includes(et);
    }
  );

  return {
    projects,
    projectMembers,
    tasks,
    taskComments,
    taskAttachments,
    taskDependencies,
    employees,
    members,
    customers,
    auditLogs,
  };
}

export function isValidProjDate(iso: string): boolean {
  if (!ISO_DATE_REGEX.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function normalizeProjDateIso(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const candidate = str.slice(0, 10);
    return isValidProjDate(candidate) ? candidate : null;
  }
  const ts = parseRecordTimestamp(str);
  return ts !== null ? new Date(ts).toISOString().slice(0, 10) : null;
}

export function normalizeProjectStatus(raw: unknown): ProjectStatusId {
  const clean = String(raw || 'planning').trim().toLowerCase();
  if (PROJECT_STATUSES.includes(clean as ProjectStatusId)) {
    return clean as ProjectStatusId;
  }
  return 'planning';
}

export function normalizeTaskStatus(raw: unknown): TaskStatusId {
  const clean = String(raw || 'todo').trim().toLowerCase();
  if (TASK_STATUSES.includes(clean as TaskStatusId)) {
    return clean as TaskStatusId;
  }
  return 'todo';
}

export function normalizePriority(raw: unknown): PriorityLevel {
  const clean = String(raw || 'medium').trim().toLowerCase();
  if (PRIORITY_LEVELS.includes(clean as PriorityLevel)) {
    return clean as PriorityLevel;
  }
  return 'medium';
}

export function formatProjectStatusLabel(status: string): string {
  switch (normalizeProjectStatus(status)) {
    case 'planning':
      return 'Planning';
    case 'active':
      return 'Active';
    case 'completed':
      return 'Completed';
    case 'on_hold':
      return 'On Hold';
    case 'archived':
      return 'Archived';
  }
}

export function formatTaskStatusLabel(status: string): string {
  switch (normalizeTaskStatus(status)) {
    case 'todo':
      return 'To Do';
    case 'in_progress':
      return 'In Progress';
    case 'review':
      return 'Review';
    case 'testing':
      return 'Testing';
    case 'done':
      return 'Done';
    case 'blocked':
      return 'Blocked';
  }
}

export function formatPriorityLabel(priority: string): string {
  switch (normalizePriority(priority)) {
    case 'urgent':
      return 'Urgent';
    case 'high':
      return 'High';
    case 'medium':
      return 'Medium';
    case 'low':
      return 'Low';
  }
}

export function parseTagsJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((t) => String(t).trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

/**
 * Validates whether a Kanban / workflow status transition is permitted and valid.
 */
export function canTransitionTaskStatus(
  currentStatus: unknown,
  targetStatus: unknown,
  permissions: Pick<ProjectsPermissions, 'canEdit'>
): { allowed: boolean; reason?: string } {
  if (!permissions.canEdit) {
    return {
      allowed: false,
      reason: 'Role lacks projects-tasks:edit permission to transition task status.',
    };
  }
  const cleanTarget = String(targetStatus || '').trim().toLowerCase();
  if (!TASK_STATUSES.includes(cleanTarget as TaskStatusId)) {
    return { allowed: false, reason: `Invalid target task status '${targetStatus}'.` };
  }
  const cleanCurrent = normalizeTaskStatus(currentStatus);
  if (cleanCurrent === cleanTarget) {
    return { allowed: false, reason: `Task is already in ${formatTaskStatusLabel(cleanCurrent)}.` };
  }
  return { allowed: true };
}

export function enrichProjects(
  data: ScopedProjectsData,
  todayIso = getTodayIsoDate()
): EnrichedProject[] {
  const empMap = new Map<number, any>();
  for (const e of data.employees) {
    if (e?.id) empMap.set(Number(e.id), e);
  }

  const tasksByProject = new Map<number, any[]>();
  for (const t of data.tasks) {
    if (!t?.projectId) continue;
    const pid = Number(t.projectId);
    const list = tasksByProject.get(pid) || [];
    list.push(t);
    tasksByProject.set(pid, list);
  }

  const membersByProject = new Map<number, any[]>();
  for (const pm of data.projectMembers) {
    if (!pm?.projectId) continue;
    const pid = Number(pm.projectId);
    const list = membersByProject.get(pid) || [];
    list.push(pm);
    membersByProject.set(pid, list);
  }

  return data.projects
    .filter((p) => p && p.id)
    .map((proj) => {
      const pid = Number(proj.id);
      const status = normalizeProjectStatus(proj.status);
      const priority = normalizePriority(proj.priority);
      const ownerId = proj.ownerId ? Number(proj.ownerId) : null;
      const ownerEmp = ownerId ? empMap.get(ownerId) : null;

      const linkedTasks = tasksByProject.get(pid) || [];
      const totalTasks = linkedTasks.length;
      const completedTasks = linkedTasks.filter(
        (t) => normalizeTaskStatus(t.status) === 'done'
      ).length;
      const inProgressTasks = linkedTasks.filter((t) =>
        ['in_progress', 'review', 'testing'].includes(normalizeTaskStatus(t.status))
      ).length;
      const blockedTasks = linkedTasks.filter(
        (t) => normalizeTaskStatus(t.status) === 'blocked'
      ).length;
      const overdueTasks = linkedTasks.filter((t) => {
        if (normalizeTaskStatus(t.status) === 'done') return false;
        const d = normalizeProjDateIso(t.dueDate);
        return Boolean(d && d < todayIso);
      }).length;

      const storedProgress = Math.max(0, Math.min(100, Math.round(Number(proj.progress || 0))));
      const progressPct =
        totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : storedProgress;
      const progressSource: 'tasks' | 'stored' = totalTasks > 0 ? 'tasks' : 'stored';

      const startDate = normalizeProjDateIso(proj.startDate);
      const dueDate = normalizeProjDateIso(proj.dueDate);
      const isCompleted = status === 'completed';
      const isOverdue = Boolean(
        dueDate && dueDate < todayIso && !['completed', 'archived'].includes(status)
      );
      const isUpcoming = Boolean(
        dueDate && dueDate >= todayIso && !['completed', 'archived'].includes(status)
      );

      // Deduplicated project team list from ownerId + projectMembers + task assignees
      const memberMap = new Map<number, ProjectTeamMemberInfo>();
      if (ownerEmp) {
        memberMap.set(Number(ownerEmp.id), {
          employeeId: Number(ownerEmp.id),
          fullName: String(ownerEmp.fullName || `Employee #${ownerEmp.id}`),
          employeeCode: String(ownerEmp.employeeCode || '—'),
          designation: String(ownerEmp.designation || 'Project Lead'),
          role: 'owner',
        });
      }
      for (const pm of membersByProject.get(pid) || []) {
        const empId = Number(pm.employeeId);
        if (!empId || memberMap.has(empId)) continue;
        const emp = empMap.get(empId);
        if (!emp) continue;
        const pmRole = ['manager', 'member', 'viewer'].includes(String(pm.role))
          ? (String(pm.role) as 'manager' | 'member' | 'viewer')
          : 'member';
        memberMap.set(empId, {
          employeeId: empId,
          fullName: String(emp.fullName || `Employee #${empId}`),
          employeeCode: String(emp.employeeCode || '—'),
          designation: String(emp.designation || 'Team Member'),
          role: pmRole,
        });
      }
      for (const t of linkedTasks) {
        const empId = t.assigneeId ? Number(t.assigneeId) : null;
        if (!empId || memberMap.has(empId)) continue;
        const emp = empMap.get(empId);
        if (!emp) continue;
        memberMap.set(empId, {
          employeeId: empId,
          fullName: String(emp.fullName || `Employee #${empId}`),
          employeeCode: String(emp.employeeCode || '—'),
          designation: String(emp.designation || 'Contributor'),
          role: 'assignee',
        });
      }

      const totalEstimatedMinutes = linkedTasks.reduce(
        (s, t) => s + Math.max(0, Number(t.estimatedMinutes || 0)),
        0
      );
      const totalActualMinutes = linkedTasks.reduce(
        (s, t) => s + Math.max(0, Number(t.actualMinutes || 0)),
        0
      );

      return {
        id: pid,
        organizationId: proj.organizationId ? Number(proj.organizationId) : null,
        name: String(proj.name || `Project #${pid}`),
        description: proj.description ? String(proj.description) : null,
        clientName: proj.clientName ? String(proj.clientName) : null,
        ownerId,
        ownerName: ownerEmp ? String(ownerEmp.fullName || 'Project Owner') : 'Unassigned',
        ownerCode: ownerEmp?.employeeCode ? String(ownerEmp.employeeCode) : null,
        status,
        priority,
        budget: Math.max(0, Number(proj.budget || 0)),
        startDate,
        dueDate,
        storedProgress,
        progressPct,
        progressSource,
        totalTasks,
        completedTasks,
        inProgressTasks,
        overdueTasks,
        blockedTasks,
        totalEstimatedMinutes,
        totalActualMinutes,
        isOverdue,
        isUpcoming,
        isCompleted,
        teamMembers: Array.from(memberMap.values()),
        tags: parseTagsJson(proj.tagsJson),
        createdAt: proj.createdAt ? String(proj.createdAt) : null,
        updatedAt: proj.updatedAt ? String(proj.updatedAt) : null,
      };
    });
}

export function enrichTasks(
  data: ScopedProjectsData,
  todayIso = getTodayIsoDate()
): EnrichedTask[] {
  const empMap = new Map<number, any>();
  for (const e of data.employees) {
    if (e?.id) empMap.set(Number(e.id), e);
  }
  const projMap = new Map<number, any>();
  for (const p of data.projects) {
    if (p?.id) projMap.set(Number(p.id), p);
  }
  const taskRawMap = new Map<number, any>();
  const subtaskCounts = new Map<number, number>();
  for (const t of data.tasks) {
    if (!t?.id) continue;
    taskRawMap.set(Number(t.id), t);
    if (t.parentTaskId) {
      const parentId = Number(t.parentTaskId);
      subtaskCounts.set(parentId, (subtaskCounts.get(parentId) || 0) + 1);
    }
  }

  const commentsByTask = new Map<number, EnrichedTaskComment[]>();
  for (const c of data.taskComments) {
    if (!c?.taskId) continue;
    const tid = Number(c.taskId);
    const emp = c.employeeId ? empMap.get(Number(c.employeeId)) : null;
    const list = commentsByTask.get(tid) || [];
    list.push({
      id: Number(c.id),
      taskId: tid,
      employeeId: c.employeeId ? Number(c.employeeId) : null,
      authorName: emp ? String(emp.fullName) : 'Workspace Member',
      comment: String(c.comment || ''),
      createdAt: c.createdAt ? String(c.createdAt) : null,
    });
    commentsByTask.set(tid, list);
  }

  const attachmentsByTask = new Map<
    number,
    Array<{ id: number; name: string; fileUrl: string }>
  >();
  for (const a of data.taskAttachments) {
    if (!a?.taskId) continue;
    const tid = Number(a.taskId);
    const list = attachmentsByTask.get(tid) || [];
    list.push({
      id: Number(a.id),
      name: String(a.name || 'Attachment'),
      fileUrl: String(a.fileUrl || ''),
    });
    attachmentsByTask.set(tid, list);
  }

  const depsByTask = new Map<number, EnrichedTaskDependency[]>();
  for (const d of data.taskDependencies) {
    if (!d?.taskId || !d?.dependsOnTaskId) continue;
    const tid = Number(d.taskId);
    const depTask = taskRawMap.get(Number(d.dependsOnTaskId));
    const list = depsByTask.get(tid) || [];
    list.push({
      id: Number(d.id),
      dependsOnTaskId: Number(d.dependsOnTaskId),
      dependsOnTitle: depTask ? String(depTask.title) : `Task #${d.dependsOnTaskId}`,
      dependsOnStatus: normalizeTaskStatus(depTask?.status),
      type: String(d.type || 'finish_to_start'),
    });
    depsByTask.set(tid, list);
  }

  return data.tasks
    .filter((t) => t && t.id)
    .map((task) => {
      const tid = Number(task.id);
      const pid = task.projectId ? Number(task.projectId) : null;
      const proj = pid ? projMap.get(pid) : null;
      const assigneeId = task.assigneeId ? Number(task.assigneeId) : null;
      const emp = assigneeId ? empMap.get(assigneeId) : null;
      const status = normalizeTaskStatus(task.status);
      const priority = normalizePriority(task.priority);
      const dueDate = normalizeProjDateIso(task.dueDate);
      const isCompleted = status === 'done';
      const isOverdue = Boolean(!isCompleted && dueDate && dueDate < todayIso);
      const isDueToday = Boolean(!isCompleted && dueDate && dueDate === todayIso);
      const isUpcoming = Boolean(!isCompleted && dueDate && dueDate > todayIso);

      return {
        id: tid,
        organizationId: task.organizationId ? Number(task.organizationId) : null,
        projectId: pid,
        projectName: proj ? String(proj.name) : 'General / Unassigned Project',
        projectStatus: proj ? normalizeProjectStatus(proj.status) : null,
        title: String(task.title || `Task #${tid}`),
        description: task.description ? String(task.description) : null,
        assigneeId,
        assigneeName: emp
          ? String(emp.fullName)
          : task.assigneeName
            ? String(task.assigneeName)
            : 'Unassigned',
        assigneeCode: emp?.employeeCode ? String(emp.employeeCode) : null,
        priority,
        status,
        dueDate,
        estimatedMinutes: Math.max(0, Number(task.estimatedMinutes || 0)),
        actualMinutes: Math.max(0, Number(task.actualMinutes || 0)),
        sequence: Number(task.sequence || 0),
        parentTaskId: task.parentTaskId ? Number(task.parentTaskId) : null,
        subtasksCount: subtaskCounts.get(tid) || 0,
        isOverdue,
        isDueToday,
        isUpcoming,
        isCompleted,
        tags: parseTagsJson(task.tagsJson),
        comments: (commentsByTask.get(tid) || []).sort((a, b) =>
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        ),
        attachments: attachmentsByTask.get(tid) || [],
        dependencies: depsByTask.get(tid) || [],
        createdAt: task.createdAt ? String(task.createdAt) : null,
        updatedAt: task.updatedAt ? String(task.updatedAt) : null,
      };
    });
}

export function computeProjectsOverviewMetrics(params: {
  projects: readonly EnrichedProject[];
  tasks: readonly EnrichedTask[];
  auditLogs: readonly any[];
  todayIso?: string;
}): ProjectsOverviewMetrics {
  const todayIso = params.todayIso || getTodayIsoDate();
  const projects = params.projects;
  const tasks = params.tasks;

  const totalProjects = projects.length;
  const activeProjects = projects.filter((p) => p.status === 'active').length;
  const planningProjects = projects.filter((p) => p.status === 'planning').length;
  const completedProjects = projects.filter((p) => p.status === 'completed').length;
  const onHoldProjects = projects.filter((p) => p.status === 'on_hold').length;
  const archivedProjects = projects.filter((p) => p.status === 'archived').length;
  const overdueProjects = projects.filter((p) => p.isOverdue).length;
  const upcomingProjects = projects.filter((p) => p.isUpcoming).length;
  const totalBudget = projects.reduce((s, p) => s + p.budget, 0);

  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => t.status === 'done').length;
  const pendingTasks = totalTasks - completedTasks;
  const inProgressTasks = tasks.filter((t) => t.status === 'in_progress').length;
  const reviewTasks = tasks.filter((t) => t.status === 'review' || t.status === 'testing').length;
  const blockedTasks = tasks.filter((t) => t.status === 'blocked').length;
  const overdueTasks = tasks.filter((t) => t.isOverdue).length;
  const tasksDueToday = tasks.filter((t) => t.isDueToday).length;
  const upcomingTasks = tasks.filter((t) => t.isUpcoming).length;
  const completionPercentage =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 1000) / 10 : null;

  const projectStatusDistribution = PROJECT_STATUSES.map((status) => {
    const count = projects.filter((p) => p.status === status).length;
    return {
      status,
      label: formatProjectStatusLabel(status),
      count,
      pct: totalProjects > 0 ? Math.round((count / totalProjects) * 100) : 0,
    };
  }).filter((row) => row.count > 0);

  const taskStatusDistribution = TASK_STATUSES.map((status) => {
    const count = tasks.filter((t) => t.status === status).length;
    return {
      status,
      label: formatTaskStatusLabel(status),
      count,
      pct: totalTasks > 0 ? Math.round((count / totalTasks) * 100) : 0,
    };
  }).filter((row) => row.count > 0);

  const priorityDistribution = PRIORITY_LEVELS.map((priority) => {
    const count = tasks.filter((t) => t.priority === priority).length;
    return {
      priority,
      label: formatPriorityLabel(priority),
      count,
      pct: totalTasks > 0 ? Math.round((count / totalTasks) * 100) : 0,
    };
  }).filter((row) => row.count > 0);

  const upcomingDeadlines = [
    ...projects
      .filter((p) => p.dueDate && !['completed', 'archived'].includes(p.status))
      .map((p) => ({
        kind: 'project' as const,
        id: p.id,
        title: p.name,
        subtitle: `${p.clientName || p.ownerName} · ${p.progressPct}% done`,
        dueDate: p.dueDate!,
        isOverdue: p.isOverdue,
        isDueToday: p.dueDate === todayIso,
        priority: p.priority,
        statusLabel: formatProjectStatusLabel(p.status),
      })),
    ...tasks
      .filter((t) => t.dueDate && t.status !== 'done')
      .map((t) => ({
        kind: 'task' as const,
        id: t.id,
        title: t.title,
        subtitle: `${t.projectName} · ${t.assigneeName}`,
        dueDate: t.dueDate!,
        isOverdue: t.isOverdue,
        isDueToday: t.isDueToday,
        priority: t.priority,
        statusLabel: formatTaskStatusLabel(t.status),
      })),
  ]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0))
    .slice(0, 12);

  const activityItems: ProjectsOverviewMetrics['recentActivity'] = [];
  for (const log of params.auditLogs) {
    const et = String(log?.entityType || '').toLowerCase();
    if (!['project', 'task', 'project_member', 'task_comment'].includes(et)) continue;
    let details = '';
    try {
      const meta =
        typeof log?.metadataJson === 'string'
          ? JSON.parse(log.metadataJson)
          : log?.metadataJson;
      if (meta?.newStatus) {
        details = ` · Moved ${formatTaskStatusLabel(meta.oldStatus || 'todo')} -> ${formatTaskStatusLabel(meta.newStatus)}`;
      } else if (meta?.title) {
        details = ` · ${meta.title}`;
      } else if (meta?.name) {
        details = ` · ${meta.name}`;
      }
    } catch {
      details = '';
    }
    activityItems.push({
      id: `audit-${log.id}`,
      timestamp: log.createdAt ? String(log.createdAt) : null,
      title: `${String(log.action || 'PROJECT_EVENT').replace(/_/g, ' ')}${details}`,
      subtitle: `${log.actorEmail || 'system'}`,
      entityType: et === 'project' || et === 'project_member' ? 'project' : 'task',
      entityId: log.entityId ? Number(log.entityId) : null,
    });
  }

  // Supplement with recently updated/created projects & tasks if audit logs are sparse
  if (activityItems.length < 6) {
    for (const p of [...projects]
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
      .slice(0, 4)) {
      activityItems.push({
        id: `proj-${p.id}`,
        timestamp: p.updatedAt || p.createdAt,
        title: `Project: ${p.name}`,
        subtitle: `${formatProjectStatusLabel(p.status)} · ${p.progressPct}% complete`,
        entityType: 'project',
        entityId: p.id,
      });
    }
    for (const t of [...tasks]
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
      .slice(0, 4)) {
      activityItems.push({
        id: `task-${t.id}`,
        timestamp: t.updatedAt || t.createdAt,
        title: `Task: ${t.title}`,
        subtitle: `${formatTaskStatusLabel(t.status)} · ${t.assigneeName}`,
        entityType: 'task',
        entityId: t.id,
      });
    }
  }

  const recentActivity = activityItems
    .sort((a, b) => {
      const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
      const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
      return tb - ta;
    })
    .slice(0, 10);

  return {
    todayIso,
    totalProjects,
    activeProjects,
    planningProjects,
    completedProjects,
    onHoldProjects,
    archivedProjects,
    overdueProjects,
    upcomingProjects,
    totalBudget,
    totalTasks,
    pendingTasks,
    inProgressTasks,
    reviewTasks,
    blockedTasks,
    completedTasks,
    overdueTasks,
    tasksDueToday,
    upcomingTasks,
    completionPercentage,
    projectStatusDistribution,
    taskStatusDistribution,
    priorityDistribution,
    upcomingDeadlines,
    recentActivity,
  };
}

export function filterAndSortProjects(
  projects: readonly EnrichedProject[],
  filters: {
    search: string;
    status: string;
    priority: string;
    ownerId: string;
    dueFilter?: string;
    sortKey: ProjectSortKey;
  }
): EnrichedProject[] {
  const q = filters.search.trim().toLowerCase();
  const filtered = projects.filter((p) => {
    if (filters.status !== 'all') {
      if (filters.status === 'overdue') {
        if (!p.isOverdue) return false;
      } else if (filters.status === 'upcoming') {
        if (!p.isUpcoming) return false;
      } else if (p.status !== filters.status) {
        return false;
      }
    }
    if (filters.priority !== 'all' && p.priority !== filters.priority) return false;
    if (filters.ownerId !== 'all') {
      if (filters.ownerId === 'unassigned') {
        if (p.ownerId !== null) return false;
      } else if (String(p.ownerId ?? '') !== String(filters.ownerId)) {
        return false;
      }
    }
    if (filters.dueFilter === 'overdue' && !p.isOverdue) return false;
    if (filters.dueFilter === 'upcoming' && !p.isUpcoming) return false;
    if (filters.dueFilter === 'no_due_date' && p.dueDate !== null) return false;

    if (q) {
      const hay = [
        p.name,
        p.description,
        p.clientName,
        p.ownerName,
        ...p.tags,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sortKey) {
      case 'due_asc':
        return (
          String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31')) ||
          a.name.localeCompare(b.name)
        );
      case 'progress_desc':
        return b.progressPct - a.progressPct || b.totalTasks - a.totalTasks;
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'budget_desc':
        return b.budget - a.budget || a.name.localeCompare(b.name);
      case 'tasks_desc':
        return b.totalTasks - a.totalTasks || a.name.localeCompare(b.name);
      case 'updated_desc':
      default:
        return (
          String(b.updatedAt || b.createdAt || '').localeCompare(
            String(a.updatedAt || a.createdAt || '')
          ) || b.id - a.id
        );
    }
  });
}

export function filterAndSortTasks(
  tasks: readonly EnrichedTask[],
  filters: {
    search: string;
    projectId: string;
    status: string;
    priority: string;
    assigneeId: string;
    dueFilter: TaskDueQuickFilter;
    sortKey: TaskSortKey;
  }
): EnrichedTask[] {
  const q = filters.search.trim().toLowerCase();
  const filtered = tasks.filter((t) => {
    if (filters.projectId !== 'all') {
      if (filters.projectId === 'unassigned') {
        if (t.projectId !== null) return false;
      } else if (String(t.projectId ?? '') !== String(filters.projectId)) {
        return false;
      }
    }
    if (filters.status !== 'all') {
      if (filters.status === 'pending') {
        if (t.status === 'done') return false;
      } else if (t.status !== filters.status) {
        return false;
      }
    }
    if (filters.priority !== 'all' && t.priority !== filters.priority) return false;
    if (filters.assigneeId !== 'all') {
      if (filters.assigneeId === 'unassigned') {
        if (t.assigneeId !== null) return false;
      } else if (String(t.assigneeId ?? '') !== String(filters.assigneeId)) {
        return false;
      }
    }
    switch (filters.dueFilter) {
      case 'overdue':
        if (!t.isOverdue) return false;
        break;
      case 'due_today':
        if (!t.isDueToday) return false;
        break;
      case 'upcoming':
        if (!t.isUpcoming) return false;
        break;
      case 'no_due_date':
        if (t.dueDate !== null) return false;
        break;
      case 'completed':
        if (!t.isCompleted) return false;
        break;
      case 'all':
      default:
        break;
    }
    if (q) {
      const hay = [
        t.title,
        t.description,
        t.projectName,
        t.assigneeName,
        t.assigneeCode,
        ...t.tags,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sortKey) {
      case 'due_asc':
        return (
          String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31')) ||
          (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0)
        );
      case 'priority_desc':
        return (
          (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0) ||
          String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31'))
        );
      case 'title_asc':
        return a.title.localeCompare(b.title);
      case 'updated_desc':
        return (
          String(b.updatedAt || b.createdAt || '').localeCompare(
            String(a.updatedAt || a.createdAt || '')
          ) || b.id - a.id
        );
      case 'sequence_asc':
      default:
        return a.sequence - b.sequence || b.id - a.id;
    }
  });
}

export function validateProjectDraft(draft: ProjectDraftInput): ValidationResult {
  const errors: Record<string, string> = {};
  const name = String(draft.name || '').trim();
  if (name.length < 2) {
    errors.name = 'Project name must be at least 2 characters.';
  } else if (name.length > 150) {
    errors.name = 'Project name cannot exceed 150 characters.';
  }

  if (draft.clientName && String(draft.clientName).trim().length > 140) {
    errors.clientName = 'Client name cannot exceed 140 characters.';
  }
  if (draft.description && String(draft.description).trim().length > 2000) {
    errors.description = 'Description cannot exceed 2000 characters.';
  }

  if (draft.budget !== undefined && draft.budget !== '') {
    const budgetNum = Number(draft.budget);
    if (!Number.isFinite(budgetNum) || budgetNum < 0) {
      errors.budget = 'Budget must be 0 or greater.';
    }
  }

  const startDate = String(draft.startDate || '').trim();
  const dueDate = String(draft.dueDate || '').trim();
  if (startDate && !isValidProjDate(startDate)) {
    errors.startDate = 'Enter a valid start date (YYYY-MM-DD).';
  }
  if (dueDate && !isValidProjDate(dueDate)) {
    errors.dueDate = 'Enter a valid due date (YYYY-MM-DD).';
  }
  if (startDate && dueDate && isValidProjDate(startDate) && isValidProjDate(dueDate) && dueDate < startDate) {
    errors.dueDate = 'Due date cannot be earlier than start date.';
  }

  if (draft.status && !PROJECT_STATUSES.includes(String(draft.status) as ProjectStatusId)) {
    errors.status = 'Select a valid project status.';
  }
  if (draft.priority && !PRIORITY_LEVELS.includes(String(draft.priority) as PriorityLevel)) {
    errors.priority = 'Select a valid project priority.';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateTaskDraft(
  draft: TaskDraftInput,
  validProjectIds?: ReadonlySet<number>
): ValidationResult {
  const errors: Record<string, string> = {};
  const title = String(draft.title || '').trim();
  if (title.length < 2) {
    errors.title = 'Task title must be at least 2 characters.';
  } else if (title.length > 160) {
    errors.title = 'Task title cannot exceed 160 characters.';
  }

  if (draft.description && String(draft.description).trim().length > 1000) {
    errors.description = 'Description cannot exceed 1000 characters.';
  }

  if (draft.projectId !== undefined && draft.projectId !== null && draft.projectId !== '') {
    const pid = Number(draft.projectId);
    if (!Number.isFinite(pid) || pid <= 0) {
      errors.projectId = 'Select a valid project.';
    } else if (validProjectIds && !validProjectIds.has(pid)) {
      errors.projectId = 'Selected project is not accessible in this organization.';
    }
  }

  const dueDate = String(draft.dueDate || '').trim();
  if (dueDate && !isValidProjDate(dueDate)) {
    errors.dueDate = 'Enter a valid due date (YYYY-MM-DD).';
  }

  if (draft.estimatedMinutes !== undefined && draft.estimatedMinutes !== '') {
    const est = Number(draft.estimatedMinutes);
    if (!Number.isFinite(est) || est < 0 || est > 100000) {
      errors.estimatedMinutes = 'Estimated minutes must be between 0 and 100,000.';
    }
  }

  if (draft.priority && !PRIORITY_LEVELS.includes(String(draft.priority) as PriorityLevel)) {
    errors.priority = 'Select a valid task priority.';
  }
  if (draft.status && !['todo', 'in_progress', 'review', 'done'].includes(String(draft.status))) {
    errors.status = 'Initial status must be To Do, In Progress, Review, or Done.';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function buildProjectsCsv(projects: readonly EnrichedProject[]): string {
  const headers = [
    'Project ID',
    'Project Name',
    'Client',
    'Project Manager',
    'Status',
    'Priority',
    'Progress (%)',
    'Linked Tasks',
    'Completed Tasks',
    'Overdue Tasks',
    'Budget',
    'Start Date',
    'Due Date',
    'Overdue Flag',
  ];
  const rows = projects.map((p) => [
    p.id,
    p.name,
    p.clientName || '',
    p.ownerName,
    formatProjectStatusLabel(p.status),
    formatPriorityLabel(p.priority),
    p.progressPct,
    p.totalTasks,
    p.completedTasks,
    p.overdueTasks,
    p.budget.toFixed(2),
    p.startDate || '',
    p.dueDate || '',
    p.isOverdue ? 'Overdue' : 'On Track',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildTasksCsv(tasks: readonly EnrichedTask[]): string {
  const headers = [
    'Task ID',
    'Task Title',
    'Project',
    'Assignee',
    'Status',
    'Priority',
    'Due Date',
    'Overdue',
    'Estimated Minutes',
    'Actual Minutes',
    'Description',
  ];
  const rows = tasks.map((t) => [
    t.id,
    t.title,
    t.projectName,
    t.assigneeName,
    formatTaskStatusLabel(t.status),
    formatPriorityLabel(t.priority),
    t.dueDate || '',
    t.isOverdue ? 'Yes' : 'No',
    t.estimatedMinutes,
    t.actualMinutes,
    t.description || '',
  ]);
  return buildCsvDocument(headers, rows);
}
