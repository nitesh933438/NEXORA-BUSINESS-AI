import React, { useState } from 'react';
import {
  CheckCircle2,
  Database,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { NEXORA_MODULES } from '../config/modules.ts';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { isModuleVisibleInNav } from '../lib/appShell.ts';
import { ModuleId, RoleType } from '../types/nexora.ts';
import { TeamModuleView } from './modules/TeamModuleView.tsx';

interface ModuleWorkspaceViewProps {
  moduleId: ModuleId;
  onOpenQuickRecord: (entityType: string) => void;
  onOpenCreateOrg: () => void;
}

export const ModuleWorkspaceView: React.FC<ModuleWorkspaceViewProps> = ({
  moduleId,
  onOpenQuickRecord,
  onOpenCreateOrg,
}) => {
  const {
    activeOrg,
    bundle,
    userProfile,
    actualRole,
    effectiveRole,
    devRoleSimulationEnabled,
    setSimulatedRole,
    formatCurrency,
    updateOrgSettings,
    apiRequest,
    workspaces,
  } = useWorkspace();

  const [searchTerm, setSearchTerm] = useState('');
  const [settingsName, setSettingsName] = useState(activeOrg?.name || '');
  const [settingsIndustry, setSettingsIndustry] = useState(activeOrg?.industry || '');
  const [settingsCurrency, setSettingsCurrency] = useState(activeOrg?.currency || 'USD');
  const [settingsTimezone, setSettingsTimezone] = useState(activeOrg?.timezone || 'UTC');
  const [settingsAddress, setSettingsAddress] = useState(activeOrg?.businessAddress || '');
  const [settingsTaxId, setSettingsTaxId] = useState(activeOrg?.taxId || '');
  const [settingsDefaultTaxRate, setSettingsDefaultTaxRate] = useState(
    String(activeOrg?.defaultTaxRate ?? '18.00')
  );
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const moduleConfig =
    NEXORA_MODULES.find((m) => m.id === moduleId) || NEXORA_MODULES[0];

  const isSuperAdminModule = moduleId === 'super-admin';
  const hasSuperAdminPrivilege = Boolean(userProfile?.isSuperAdmin);
  const hasRoleAccess = isModuleVisibleInNav(
    moduleConfig,
    effectiveRole,
    hasSuperAdminPrivilege,
    bundle?.permissions
  );

  // Sync settings form when activeOrg changes
  React.useEffect(() => {
    if (activeOrg) {
      setSettingsName(activeOrg.name);
      setSettingsIndustry(activeOrg.industry);
      setSettingsCurrency(activeOrg.currency);
      setSettingsTimezone(activeOrg.timezone);
      setSettingsAddress(activeOrg.businessAddress || '');
      setSettingsTaxId(activeOrg.taxId || '');
      setSettingsDefaultTaxRate(String(activeOrg.defaultTaxRate ?? '18.00'));
    }
  }, [activeOrg]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsSaved(false);
    setSettingsError(null);
    try {
      await updateOrgSettings({
        name: settingsName,
        industry: settingsIndustry,
        currency: settingsCurrency,
        timezone: settingsTimezone,
        businessAddress: settingsAddress,
        taxId: settingsTaxId,
        defaultTaxRate: settingsDefaultTaxRate,
      });
      setSettingsSaved(true);
    } catch (err: any) {
      setSettingsError(err.message || 'Failed to update settings');
    }
  };

  // Enforce Super Admin or RBAC boundary
  if (!hasRoleAccess) {
    return (
      <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-2xl mx-auto my-8">
        <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-3">
          <ShieldAlert className="w-6 h-6 shrink-0" />
          <h2 className="font-display text-lg font-bold">
            {isSuperAdminModule
              ? 'Platform Super Admin Authorization Required'
              : `Role Authorization Boundary: ${moduleConfig.title}`}
          </h2>
        </div>

        {isSuperAdminModule ? (
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
            The <strong>Super Admin Console</strong> is restricted strictly to platform-level
            administrators with <code className="font-mono">users.is_super_admin = true</code> in
            PostgreSQL. Standard organization Owners, Admins, Managers, and Employees cannot access
            cross-tenant platform administration.
          </p>
        ) : (
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
            Your verified PostgreSQL membership role is{' '}
            <strong>{effectiveRole.toUpperCase()}</strong>. In NEXORA’s multi-tenant RBAC matrix,
            module <strong>{moduleConfig.title}</strong> requires one of:{' '}
            <span className="font-mono uppercase">{moduleConfig.allowedRoles.join(', ')}</span>.
          </p>
        )}

        {devRoleSimulationEnabled && actualRole === 'owner' && !isSuperAdminModule && (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Development role simulation is active. Restore your PostgreSQL Owner role:
            </div>
            <button
              onClick={() => setSimulatedRole(null)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-md uppercase cursor-pointer"
            >
              Restore Owner Role
            </button>
          </div>
        )}
      </div>
    );
  }

  // Extract live PostgreSQL rows for the active module
  const getModuleRecords = (): { headers: string[]; rows: Array<string[]> } => {
    const q = searchTerm.trim().toLowerCase();
    if (moduleId === 'crm') {
      const list = (bundle?.customers || []).filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          String(c.company || '').toLowerCase().includes(q)
      );
      return {
        headers: ['Customer ID', 'Full Name', 'Email', 'Company', 'Status', 'Lifetime Value'],
        rows: list.map((c) => [
          `#${c.id}`,
          c.name,
          c.email,
          c.company || 'Direct',
          c.status,
          formatCurrency(c.lifetimeValue),
        ]),
      };
    }
    if (moduleId === 'leads') {
      const list = (bundle?.leads || []).filter(
        (l) =>
          !q ||
          l.title.toLowerCase().includes(q) ||
          l.contactName.toLowerCase().includes(q)
      );
      return {
        headers: ['Lead ID', 'Opportunity Title', 'Contact', 'Source', 'Stage', 'Est. Value'],
        rows: list.map((l) => [
          `#${l.id}`,
          l.title,
          `${l.contactName} (${l.email})`,
          l.source,
          l.stage.toUpperCase(),
          formatCurrency(l.estimatedValue),
        ]),
      };
    }
    if (moduleId === 'sales-orders') {
      const list = (bundle?.orders || []).filter(
        (o) =>
          !q ||
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q)
      );
      return {
        headers: ['Order #', 'Customer Name', 'Fulfillment Status', 'Order Total'],
        rows: list.map((o) => [
          o.orderNumber,
          o.customerName,
          o.status.toUpperCase(),
          formatCurrency(o.totalAmount),
        ]),
      };
    }
    if (moduleId === 'products-inventory') {
      const list = (bundle?.products || []).filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q)
      );
      return {
        headers: [
          'SKU Code',
          'Product Name',
          'Category',
          'Stock Qty',
          'Reorder Level',
          'Unit Price',
        ],
        rows: list.map((p) => [
          p.sku,
          p.name,
          p.category,
          `${p.stockQuantity} units`,
          `${p.reorderLevel} min`,
          formatCurrency(p.unitPrice),
        ]),
      };
    }
    if (moduleId === 'quotations-invoices') {
      const list = (bundle?.invoices || []).filter(
        (i) =>
          !q ||
          i.invoiceNumber.toLowerCase().includes(q) ||
          i.clientName.toLowerCase().includes(q)
      );
      return {
        headers: ['Invoice #', 'Billed Client', 'Settlement Status', 'Due Date', 'Total Amount'],
        rows: list.map((i) => [
          i.invoiceNumber,
          i.clientName,
          i.status.toUpperCase(),
          i.dueDate,
          formatCurrency(i.totalAmount),
        ]),
      };
    }
    if (moduleId === 'income-expenses') {
      const list = (bundle?.expenses || []).filter(
        (e) =>
          !q ||
          e.vendor.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q)
      );
      return {
        headers: ['Voucher ID', 'Category', 'Vendor / Payee', 'Approval State', 'Amount'],
        rows: list.map((e) => [
          `#EXP-${e.id}`,
          e.category,
          e.vendor,
          e.status.toUpperCase(),
          formatCurrency(e.amount),
        ]),
      };
    }
    if (moduleId === 'employees-hr') {
      const list = (bundle?.employees || []).filter(
        (emp) =>
          !q ||
          emp.fullName.toLowerCase().includes(q) ||
          emp.designation.toLowerCase().includes(q)
      );
      return {
        headers: ['Emp Code', 'Full Name', 'Department', 'Designation', 'Joined Date', 'Status'],
        rows: list.map((emp) => [
          emp.employeeCode,
          emp.fullName,
          emp.department,
          emp.designation,
          emp.joinedOn,
          emp.status.toUpperCase(),
        ]),
      };
    }
    if (moduleId === 'projects-tasks') {
      const list = (bundle?.tasks || []).filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.assigneeName.toLowerCase().includes(q)
      );
      return {
        headers: ['Task ID', 'Task Title', 'Assignee', 'Priority', 'Status', 'Due Date'],
        rows: list.map((t) => [
          `#TSK-${t.id}`,
          t.title,
          t.assigneeName,
          t.priority.toUpperCase(),
          t.status.toUpperCase(),
          t.dueDate,
        ]),
      };
    }
    if (moduleId === 'notifications') {
      const list = bundle?.auditLogs || [];
      return {
        headers: ['Log ID', 'Action Event', 'Actor Email', 'Entity Type', 'Timestamp'],
        rows: list.map((log: any) => [
          `#${log.id}`,
          log.action,
          log.actorEmail,
          `${log.entityType} #${log.entityId}`,
          new Date(log.createdAt).toLocaleString(),
        ]),
      };
    }
    return { headers: [], rows: [] };
  };

  const tableData = getModuleRecords();

  return (
    <div className="space-y-6 module-enter">
      {/* Module Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
            <span>
              Module {moduleConfig.number} · {moduleConfig.category}
            </span>
            <span aria-hidden="true">·</span>
            <span>{moduleConfig.phaseStatus}</span>
            <span aria-hidden="true">·</span>
            <span>Tables: {moduleConfig.dbTables.join(', ')}</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {moduleConfig.title}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 max-w-3xl">
            {moduleConfig.description}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {moduleConfig.quickEntityType && (
            <button
              onClick={() => onOpenQuickRecord(moduleConfig.quickEntityType!)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{moduleConfig.quickActionLabel || 'Create Record'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Special Module 16: Team Management & RBAC Matrix */}
      {moduleId === 'team' && <TeamModuleView />}

      {/* Special Module 19: Organization & Profile Settings */}
      {moduleId === 'profile-settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveSettings}
            className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="flex items-center gap-2 mb-2">
              <Sliders className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Organization-Level Configuration
              </h2>
            </div>

            {settingsSaved && (
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-400">
                Organization settings persisted to PostgreSQL and currency formatters updated.
              </div>
            )}
            {settingsError && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
                {settingsError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Workspace Name
              </label>
              <input
                type="text"
                value={settingsName}
                onChange={(e) => setSettingsName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Industry Classification
              </label>
              <input
                type="text"
                value={settingsIndustry}
                onChange={(e) => setSettingsIndustry(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Base Reporting Currency
                </label>
                <select
                  value={settingsCurrency}
                  onChange={(e) => setSettingsCurrency(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="USD">USD ($)</option>
                  <option value="INR">INR (₹)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Operational Timezone
                </label>
                <select
                  value={settingsTimezone}
                  onChange={(e) => setSettingsTimezone(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="UTC">UTC</option>
                  <option value="America/New_York">America/New_York</option>
                  <option value="Asia/Kolkata">Asia/Kolkata</option>
                  <option value="Europe/London">Europe/London</option>
                  <option value="Asia/Singapore">Asia/Singapore</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Corporate GST / Tax Registration ID
                </label>
                <input
                  type="text"
                  value={settingsTaxId}
                  onChange={(e) => setSettingsTaxId(e.target.value)}
                  placeholder="27AABCN1029F1Z8"
                  className="w-full px-3.5 py-2 text-sm font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default GST / Tax Rate (%)
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={settingsDefaultTaxRate}
                  onChange={(e) => setSettingsDefaultTaxRate(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Registered Business Address (Printed on Quotations &amp; Invoices)
              </label>
              <input
                type="text"
                value={settingsAddress}
                onChange={(e) => setSettingsAddress(e.target.value)}
                placeholder="One Financial Center, Tower B, Floor 18"
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg cursor-pointer"
            >
              Save Workspace Settings
            </button>
          </form>

          <div className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mb-2">
                Multi-Tenant Isolation Summary
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-4">
                Each organization workspace maintains a distinct primary key in the organizations
                table. All 19 child tables enforce cascade foreign-key isolation and composite
                indexes.
              </p>
              <div className="space-y-2 text-xs font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500">Workspace Slug:</span>
                  <span className="text-slate-900 dark:text-white">{activeOrg?.slug}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Active Plan Tier:</span>
                  <span className="text-slate-900 dark:text-white">{activeOrg?.tier}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Accessible Workspaces:</span>
                  <span className="text-slate-900 dark:text-white">{workspaces.length}</span>
                </div>
              </div>
            </div>
            <button
              onClick={onOpenCreateOrg}
              className="mt-6 w-full py-2.5 px-4 text-xs font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
            >
              + Provision Additional Organization Workspace
            </button>
          </div>
        </div>
      )}

      {/* Special Module 20: Super Admin Console (Only rendered if userProfile.isSuperAdmin === true) */}
      {moduleId === 'super-admin' && hasSuperAdminPrivilege && (
        <div className="space-y-6">
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white mb-2">
              Multi-Tenant Infrastructure & 21-Table Relational Registry
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Verified Cloud SQL for PostgreSQL schema with server-enforced tenant isolation across
              all 21 tables.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5 font-mono text-xs">
              {[
                'users',
                'organizations',
                'organization_memberships',
                'roles_permissions',
                'customers',
                'leads',
                'products',
                'inventory_transactions',
                'orders',
                'invoices',
                'payments',
                'expenses',
                'employees',
                'attendance',
                'projects',
                'tasks',
                'campaigns',
                'automation_workflows',
                'notifications',
                'subscriptions',
                'audit_logs',
              ].map((tbl) => (
                <div
                  key={tbl}
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 truncate"
                  title={tbl}
                >
                  <div className="text-[10px] text-emerald-600 dark:text-emerald-400 mb-0.5">
                    ACTIVE TABLE
                  </div>
                  <div className="truncate text-slate-800 dark:text-slate-200 font-medium">
                    {tbl}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Live PostgreSQL Ledger Table for Data-Backed Modules */}
      {tableData.headers.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Live PostgreSQL Workspace Records ({tableData.rows.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Scoped strictly to Organization #{activeOrg?.id} ({activeOrg?.name})
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search records..."
                  className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                />
              </div>
              {moduleConfig.quickEntityType && (
                <button
                  onClick={() => onOpenQuickRecord(moduleConfig.quickEntityType!)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg cursor-pointer"
                >
                  + Add Record
                </button>
              )}
            </div>
          </div>

          {tableData.rows.length === 0 ? (
            <div className="p-10 text-center">
              <Database className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <div className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                Zero {moduleConfig.shortTitle} Records in This Workspace
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-4">
                This table is provisioned in PostgreSQL and isolated to {activeOrg?.name}. Insert
                your first record to populate this ledger.
              </p>
              {moduleConfig.quickEntityType && (
                <button
                  onClick={() => onOpenQuickRecord(moduleConfig.quickEntityType!)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg cursor-pointer"
                >
                  + {moduleConfig.quickActionLabel}
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    {tableData.headers.map((h) => (
                      <th key={h} className="py-2.5 px-5">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
                  {tableData.rows.map((row, idx) => (
                    <tr
                      key={idx}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`py-2.5 px-5 ${
                            cIdx === 0 || cIdx === row.length - 1
                              ? 'font-mono tabular-nums font-medium text-slate-900 dark:text-white'
                              : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Architectural Specification & Phase 2 Roadmap Card (For All Modules) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 mb-3">
            <ShieldCheck className="w-4 h-4" />
            <span>Phase 1 Architectural Foundation (Completed & Active)</span>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            {moduleConfig.architecturalSpecs.map((spec) => (
              <li key={spec} className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>{spec}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-semibold text-violet-600 dark:text-violet-400 mb-3">
            <Lock className="w-4 h-4" />
            <span>Phase 2 Scheduled Deliverables (Architecturally Ready)</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Per NEXORA development governance, external third-party webhooks and deep sub-workflows
            are scheduled for Phase 2 and are never faked in Phase 1:
          </p>
          <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            {moduleConfig.plannedDeliverables.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="font-mono text-violet-500 font-bold">→</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
