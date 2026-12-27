import { BadgeTone } from '../../../lib/uiComponents.ts';
import { FinanceTransactionSourceType } from '../../../lib/financialsModule.ts';

export function getFinanceStatusTone(status: string): BadgeTone {
  const st = String(status || '').trim().toLowerCase();
  if (st === 'paid' || st === 'settled' || st === 'reimbursed' || st === 'completed') {
    return 'success';
  }
  if (st === 'approved') {
    return 'info';
  }
  if (st === 'pending') {
    return 'warning';
  }
  if (st === 'overdue' || st === 'rejected') {
    return 'error';
  }
  return 'neutral';
}

export function formatFinanceStatusLabel(status: string): string {
  const st = String(status || '').trim().toLowerCase();
  switch (st) {
    case 'paid':
      return 'Paid';
    case 'settled':
      return 'Settled';
    case 'approved':
      return 'Approved';
    case 'reimbursed':
      return 'Reimbursed';
    case 'pending':
      return 'Pending';
    case 'overdue':
      return 'Overdue';
    case 'rejected':
      return 'Rejected';
    default:
      return st ? st.charAt(0).toUpperCase() + st.slice(1) : 'Recorded';
  }
}

export function formatSourceTypeLabel(sourceType: FinanceTransactionSourceType): string {
  switch (sourceType) {
    case 'direct_income':
      return 'Direct Income';
    case 'invoice_payment':
      return 'Invoice Payment';
    case 'expense':
      return 'Expense Voucher';
    case 'supplier_payment':
      return 'Supplier Payment';
    default:
      return 'Transaction';
  }
}

export function formatFinanceDate(raw: unknown): string {
  if (!raw) return '—';
  const str = String(raw).trim();
  if (!str) return '—';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const parsed = new Date(`${str.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(parsed.getTime())) {
      return parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  const dt = new Date(str);
  if (!Number.isFinite(dt.getTime())) return str;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatFinanceTimestamp(raw: unknown): string {
  if (!raw) return '—';
  const dt = new Date(String(raw));
  if (!Number.isFinite(dt.getTime())) return String(raw);
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
