import { buildCsvDocument } from './csv.ts';
import { ModuleId, RoleType, WorkspaceBundle } from '../types/nexora.ts';

export type ReportCategoryId = 'financial' | 'sales' | 'inventory' | 'hr';

export interface AnalyticsReportsPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface PurchaseOrderStatusAction {
  targetStatus: 'submitted' | 'cancelled';
  label: string;
  danger: boolean;
  confirmLabel: string;
}

export interface ParsedSavedReportConfig {
  category: ReportCategoryId;
  columns: string[];
  filters: {
    startDate?: string;
    endDate?: string;
  };
}

export interface ReportPreviewRow {
  id: string;
  date: string;
  reference: string;
  category: string;
  status: string;
  statusTone: 'success' | 'warning' | 'info' | 'neutral';
  amountDisplay: string;
  rawAmount: string;
}

export interface ReportPreviewResult {
  allowed: boolean;
  rows: ReportPreviewRow[];
  csvHeaders: string[];
  csvRows: Array<Array<string | number>>;
}

export type QuickRecordSubmissionPlan =
  | {
      mode: 'dedicated';
      entityType: string;
      path: string;
      method: 'POST';
      body: Record<string, any>;
    }
  | {
      mode: 'records';
      entityType: 'employee' | 'task';
      moduleKey: ModuleId;
      body: Record<string, any>;
    };

const VALID_REPORT_CATEGORIES: ReadonlySet<string> = new Set([
  'financial',
  'sales',
  'inventory',
  'hr',
]);

export function resolveAnalyticsReportsPermissions(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  effectiveRole: RoleType | string,
  options?: { isSuperAdmin?: boolean }
): AnalyticsReportsPermissions {
  if (options?.isSuperAdmin) {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }

  const normalizedRole = String(effectiveRole || 'employee').trim().toLowerCase();
  if (normalizedRole === 'owner') {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }

  const perms = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
  const match = perms.find(
    (p: any) =>
      p &&
      p.moduleKey === 'analytics-reports' &&
      (!p.role || String(p.role).trim().toLowerCase() === normalizedRole)
  );

  if (match) {
    return {
      canView: match.canView === true,
      canCreate: match.canCreate === true,
      canEdit: match.canEdit === true,
      canDelete: match.canDelete === true,
    };
  }

  if (normalizedRole === 'admin') {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }
  if (normalizedRole === 'manager') {
    return { canView: true, canCreate: true, canEdit: true, canDelete: false };
  }

  return { canView: false, canCreate: false, canEdit: false, canDelete: false };
}

export function buildFinancialReportsQueryPath(
  orgId: number | null | undefined,
  filters?: { startDate?: string | null; endDate?: string | null }
): string {
  const numericOrgId = Number(orgId);
  if (!Number.isInteger(numericOrgId) || numericOrgId <= 0) {
    throw new Error('No active organization selected.');
  }

  const params = new URLSearchParams();
  const startDate = typeof filters?.startDate === 'string' ? filters.startDate.trim() : '';
  const endDate = typeof filters?.endDate === 'string' ? filters.endDate.trim() : '';

  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    params.set('startDate', startDate);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    params.set('endDate', endDate);
  }

  const query = params.toString();
  return `/api/organizations/${numericOrgId}/financial-reports${query ? `?${query}` : ''}`;
}

export function getPurchaseOrderStatusActions(
  status: string | null | undefined,
  receivedQuantity: number = 0
): PurchaseOrderStatusAction[] {
  const normalizedStatus = String(status || '').trim().toLowerCase();
  const received = Number(receivedQuantity || 0);

  if (normalizedStatus === 'draft') {
    return [
      {
        targetStatus: 'submitted',
        label: 'Submit PO',
        danger: false,
        confirmLabel: 'Submit Purchase Order',
      },
      {
        targetStatus: 'cancelled',
        label: 'Cancel PO',
        danger: true,
        confirmLabel: 'Cancel Purchase Order',
      },
    ];
  }

  if (normalizedStatus === 'submitted' && received <= 0) {
    return [
      {
        targetStatus: 'cancelled',
        label: 'Cancel PO',
        danger: true,
        confirmLabel: 'Cancel Purchase Order',
      },
    ];
  }

  return [];
}

export function parseSavedReportConfig(
  configInput: string | Record<string, any> | null | undefined,
  fallbackCategory: string = 'financial'
): ParsedSavedReportConfig {
  const defaultCat: ReportCategoryId = VALID_REPORT_CATEGORIES.has(fallbackCategory)
    ? (fallbackCategory as ReportCategoryId)
    : 'financial';

  let parsed: Record<string, any> = {};
  if (typeof configInput === 'string' && configInput.trim()) {
    try {
      const obj = JSON.parse(configInput);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj;
      }
    } catch {
      parsed = {};
    }
  } else if (configInput && typeof configInput === 'object' && !Array.isArray(configInput)) {
    parsed = configInput;
  }

  const rawCategory = String(parsed.category || fallbackCategory || defaultCat)
    .trim()
    .toLowerCase();
  const category: ReportCategoryId = VALID_REPORT_CATEGORIES.has(rawCategory)
    ? (rawCategory as ReportCategoryId)
    : defaultCat;

  const columns = Array.isArray(parsed.columns)
    ? parsed.columns.filter((c: any) => typeof c === 'string' && c.trim())
    : ['date', 'amount', 'status'];

  const rawFilters =
    parsed.filters && typeof parsed.filters === 'object' && !Array.isArray(parsed.filters)
      ? parsed.filters
      : {};

  return {
    category,
    columns,
    filters: {
      ...(typeof rawFilters.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawFilters.startDate)
        ? { startDate: rawFilters.startDate }
        : {}),
      ...(typeof rawFilters.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawFilters.endDate)
        ? { endDate: rawFilters.endDate }
        : {}),
    },
  };
}

function formatDateLabel(rawDate: unknown): string {
  if (!rawDate) return '—';
  const parsed = new Date(String(rawDate));
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toISOString().slice(0, 10);
}

export function buildReportBuilderPreview(
  category: string,
  bundle: Partial<WorkspaceBundle> | null | undefined,
  formatCurrency: (val: number | string) => string,
  canViewAnalytics: boolean = true
): ReportPreviewResult {
  if (!canViewAnalytics) {
    return {
      allowed: false,
      rows: [],
      csvHeaders: ['Date', 'Reference', 'Category', 'Status', 'Amount'],
      csvRows: [],
    };
  }

  const safeCategory: ReportCategoryId = VALID_REPORT_CATEGORIES.has(category)
    ? (category as ReportCategoryId)
    : 'financial';

  let rows: ReportPreviewRow[] = [];

  if (safeCategory === 'financial') {
    rows = (bundle?.invoices || []).map((inv: any, idx: number) => {
      const status = String(inv.status || 'issued').toLowerCase();
      return {
        id: `inv-${inv.id ?? idx}`,
        date: formatDateLabel(inv.createdAt || inv.dueDate),
        reference: inv.invoiceNumber || `INV-${inv.id ?? idx + 1}`,
        category: inv.clientName ? `Invoice · ${inv.clientName}` : 'Sales Invoice',
        status,
        statusTone:
          status === 'paid'
            ? 'success'
            : status === 'cancelled'
              ? 'neutral'
              : 'warning',
        amountDisplay: formatCurrency(inv.totalAmount ?? 0),
        rawAmount: String(Number(inv.totalAmount || 0).toFixed(2)),
      };
    });
  } else if (safeCategory === 'sales') {
    rows = (bundle?.orders || []).map((ord: any, idx: number) => {
      const status = String(ord.status || 'confirmed').toLowerCase();
      return {
        id: `ord-${ord.id ?? idx}`,
        date: formatDateLabel(ord.createdAt),
        reference: ord.orderNumber || `ORD-${ord.id ?? idx + 1}`,
        category: ord.customerName ? `Order · ${ord.customerName}` : 'Sales Order',
        status,
        statusTone:
          status === 'completed' || status === 'confirmed'
            ? 'success'
            : status === 'cancelled'
              ? 'neutral'
              : 'info',
        amountDisplay: formatCurrency(ord.totalAmount ?? 0),
        rawAmount: String(Number(ord.totalAmount || 0).toFixed(2)),
      };
    });
  } else if (safeCategory === 'inventory') {
    rows = (bundle?.products || []).map((prod: any, idx: number) => {
      const stockQty = Number(prod.stockQuantity || 0);
      const unitCost = Number(prod.purchasePrice || prod.unitPrice || 0);
      const valuation = Math.max(0, stockQty) * unitCost;
      const status = prod.isArchived
        ? 'archived'
        : stockQty <= 0
          ? 'out_of_stock'
          : stockQty <= Number(prod.reorderLevel || 0)
            ? 'low_stock'
            : 'in_stock';
      return {
        id: `prod-${prod.id ?? idx}`,
        date: formatDateLabel(prod.updatedAt || prod.createdAt),
        reference: `${prod.sku || 'SKU'} · ${prod.name || 'Product'}`,
        category: `${prod.category || 'Inventory'} (${stockQty} units)`,
        status: status.replace(/_/g, ' '),
        statusTone:
          status === 'in_stock'
            ? 'success'
            : status === 'archived'
              ? 'neutral'
              : 'warning',
        amountDisplay: formatCurrency(valuation),
        rawAmount: String(valuation.toFixed(2)),
      };
    });
  } else if (safeCategory === 'hr') {
    rows = (bundle?.employees || []).map((emp: any, idx: number) => {
      const status = String(emp.status || 'active').toLowerCase();
      return {
        id: `emp-${emp.id ?? idx}`,
        date: formatDateLabel(emp.joiningDate || emp.createdAt),
        reference: `${emp.employeeCode || 'EMP'} · ${emp.fullName || 'Team Member'}`,
        category: emp.designation || 'Employee',
        status,
        statusTone: status === 'active' ? 'success' : 'neutral',
        amountDisplay: formatCurrency(emp.salary ?? 0),
        rawAmount: String(Number(emp.salary || 0).toFixed(2)),
      };
    });
  }

  const csvHeaders = ['Date', 'Reference', 'Category', 'Status', 'Value'];
  const csvRows = rows.map((r) => [r.date, r.reference, r.category, r.status, r.rawAmount]);

  return {
    allowed: true,
    rows,
    csvHeaders,
    csvRows,
  };
}

export function buildReportBuilderCsvExport(
  category: string,
  bundle: Partial<WorkspaceBundle> | null | undefined,
  formatCurrency: (val: number | string) => string,
  canViewAnalytics: boolean = true
): string {
  const preview = buildReportBuilderPreview(category, bundle, formatCurrency, canViewAnalytics);
  return buildCsvDocument(preview.csvHeaders, preview.csvRows);
}

export function resolveQuickRecordSubmission(
  orgId: number | null | undefined,
  entityType: string,
  formData: Record<string, any>
): QuickRecordSubmissionPlan {
  const normalizedType = String(entityType || '').trim().toLowerCase();
  const payload = formData && typeof formData === 'object' ? { ...formData } : {};

  if (normalizedType === 'employee') {
    return {
      mode: 'records',
      entityType: 'employee',
      moduleKey: 'employees-hr',
      body: payload,
    };
  }

  if (normalizedType === 'task') {
    return {
      mode: 'records',
      entityType: 'task',
      moduleKey: 'projects-tasks',
      body: payload,
    };
  }

  const numericOrgId = Number(orgId);
  if (!Number.isInteger(numericOrgId) || numericOrgId <= 0) {
    throw new Error('No active organization selected');
  }

  switch (normalizedType) {
    case 'customer':
      return {
        mode: 'dedicated',
        entityType: 'customer',
        path: `/organizations/${numericOrgId}/customers`,
        method: 'POST',
        body: payload,
      };
    case 'lead':
      return {
        mode: 'dedicated',
        entityType: 'lead',
        path: `/organizations/${numericOrgId}/leads`,
        method: 'POST',
        body: {
          ...payload,
          stage: payload.stage || 'qualified',
        },
      };
    case 'product':
      return {
        mode: 'dedicated',
        entityType: 'product',
        path: `/organizations/${numericOrgId}/products`,
        method: 'POST',
        body: payload,
      };
    case 'order':
      return {
        mode: 'dedicated',
        entityType: 'order',
        path: `/organizations/${numericOrgId}/orders`,
        method: 'POST',
        body: {
          ...payload,
          status: payload.status || 'confirmed',
        },
      };
    case 'invoice':
      return {
        mode: 'dedicated',
        entityType: 'invoice',
        path: `/organizations/${numericOrgId}/invoices`,
        method: 'POST',
        body: {
          ...payload,
          status: payload.status || 'paid',
          dueDate: payload.dueDate || '2026-12-01',
        },
      };
    case 'expense':
      return {
        mode: 'dedicated',
        entityType: 'expense',
        path: `/organizations/${numericOrgId}/expenses`,
        method: 'POST',
        body: {
          ...payload,
          status: payload.status || 'approved',
        },
      };
    case 'campaign':
      return {
        mode: 'dedicated',
        entityType: 'campaign',
        path: `/organizations/${numericOrgId}/campaigns`,
        method: 'POST',
        body: payload,
      };
    case 'segment':
      return {
        mode: 'dedicated',
        entityType: 'segment',
        path: `/organizations/${numericOrgId}/segments`,
        method: 'POST',
        body: payload,
      };
    default:
      throw new Error(`Unsupported record type '${entityType}'.`);
  }
}
