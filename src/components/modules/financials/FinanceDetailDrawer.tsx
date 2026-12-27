import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  Paperclip,
  Receipt,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  extractStorageFileIdFromDownloadUrl,
  FinancialsPermissions,
  UnifiedTransactionItem,
} from '../../../lib/financialsModule.ts';
import { requestCrmCustomerFocus } from '../../../lib/crmModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  Drawer,
  StatusBadge,
} from '../../ui/index.ts';
import {
  formatFinanceDate,
  formatFinanceStatusLabel,
  formatFinanceTimestamp,
  formatSourceTypeLabel,
  getFinanceStatusTone,
} from './FinanceStatusBadges.tsx';

export interface FinanceDetailDrawerProps {
  transaction: UnifiedTransactionItem | null;
  bundle: any;
  permissions: FinancialsPermissions;
  formatCurrency: (val: number) => string;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onClose: () => void;
  onNavigateModule: (moduleId: ModuleId) => void;
  onRequestIncomeStatusChange: (
    incomeId: number,
    nextStatus: 'paid' | 'pending' | 'overdue',
    docNumber: string
  ) => void;
  onRequestExpenseStatusChange: (
    expenseId: number,
    nextStatus: 'pending' | 'approved' | 'paid' | 'reimbursed' | 'rejected',
    vendorName: string
  ) => void;
}

export const FinanceDetailDrawer: React.FC<FinanceDetailDrawerProps> = ({
  transaction,
  bundle,
  permissions,
  formatCurrency,
  apiRequest,
  onClose,
  onNavigateModule,
  onRequestIncomeStatusChange,
  onRequestExpenseStatusChange,
}) => {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loadingAttachment, setLoadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setSignedUrl(null);
    setAttachmentError(null);
    setImageFailed(false);
    if (!transaction?.attachmentUrl) return;

    const rawUrl = transaction.attachmentUrl.trim();
    const fileId = extractStorageFileIdFromDownloadUrl(rawUrl);
    if (!fileId) {
      if (/^https?:\/\//i.test(rawUrl)) {
        setSignedUrl(rawUrl);
      }
      return;
    }

    let cancelled = false;
    setLoadingAttachment(true);
    apiRequest<{ signedUrl?: string }>(`/storage/download/${fileId}`, {
      method: 'GET',
      skipRefresh: true,
    })
      .then((res) => {
        if (cancelled) return;
        if (res?.signedUrl) {
          setSignedUrl(res.signedUrl);
        } else {
          setAttachmentError('Signed file link is unavailable.');
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setAttachmentError(err?.message || 'Unable to resolve attachment link.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAttachment(false);
      });

    return () => {
      cancelled = true;
    };
  }, [transaction?.uid, transaction?.attachmentUrl, apiRequest]);

  const relatedAuditLogs = useMemo(() => {
    if (!transaction || !Array.isArray(bundle?.auditLogs)) return [];
    const targetEntityType =
      transaction.sourceType === 'direct_income'
        ? 'income'
        : transaction.sourceType === 'expense'
          ? 'expense'
          : transaction.sourceType === 'invoice_payment'
            ? 'payment'
            : 'supplier_payment';
    const targetId = String(transaction.id);

    return bundle.auditLogs
      .filter((log: any) => {
        const et = String(log?.entityType || '').trim().toLowerCase();
        const eid = String(log?.entityId || '').trim();
        return et === targetEntityType && eid === targetId;
      })
      .slice(0, 12);
  }, [transaction, bundle?.auditLogs]);

  const linkedCustomer = useMemo(() => {
    if (!transaction?.customerId || !permissions.canViewCrm) return null;
    return (bundle?.customers || []).find(
      (c: any) => Number(c?.id) === Number(transaction.customerId)
    );
  }, [transaction?.customerId, permissions.canViewCrm, bundle?.customers]);

  const linkedSupplier = useMemo(() => {
    if (!transaction?.supplierId || !permissions.canViewInventory) return null;
    return (bundle?.suppliers || []).find(
      (s: any) => Number(s?.id) === Number(transaction.supplierId)
    );
  }, [transaction?.supplierId, permissions.canViewInventory, bundle?.suppliers]);

  const isImageAttachment = Boolean(
    transaction?.attachmentName &&
      /\.(png|jpe?g|webp|gif)$/i.test(transaction.attachmentName)
  );

  return (
    <Drawer
      isOpen={Boolean(transaction)}
      onClose={onClose}
      size="xl"
      ariaLabel={transaction ? `Financial record ${transaction.docNumber}` : 'Financial record details'}
      eyebrow={transaction ? formatSourceTypeLabel(transaction.sourceType) : undefined}
      title={transaction ? `${transaction.docNumber} · ${transaction.partyName}` : ''}
      badge={
        transaction ? (
          <StatusBadge tone={getFinanceStatusTone(transaction.status)}>
            {formatFinanceStatusLabel(transaction.status)}
          </StatusBadge>
        ) : undefined
      }
    >
      {transaction && (
        <div className="space-y-6">
          {/* Amount & Tax Summary Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card className="p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {transaction.direction === 'inflow' ? 'Gross Inflow' : 'Gross Outflow'}
              </div>
              <div
                className={`mt-1 text-xl font-mono font-bold tabular-nums ${
                  transaction.direction === 'inflow'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {transaction.direction === 'inflow' ? '+' : '-'}
                {formatCurrency(transaction.amount)}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Tax Component
              </div>
              <div className="mt-1 text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(transaction.taxAmount)}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Net Ex-Tax Amount
              </div>
              <div className="mt-1 text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCurrency(transaction.netAmount)}
              </div>
            </Card>
          </div>

          {/* Action Controls */}
          {transaction.sourceType === 'direct_income' && permissions.canEdit && (
            <Card className="p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Income Settlement Actions
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {transaction.status !== 'paid' && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<CheckCircle2 className="w-4 h-4" />}
                    onClick={() =>
                      onRequestIncomeStatusChange(
                        Number(transaction.id),
                        'paid',
                        transaction.docNumber
                      )
                    }
                  >
                    Mark Paid
                  </Button>
                )}
                {transaction.status !== 'pending' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Clock className="w-4 h-4" />}
                    onClick={() =>
                      onRequestIncomeStatusChange(
                        Number(transaction.id),
                        'pending',
                        transaction.docNumber
                      )
                    }
                  >
                    Mark Pending
                  </Button>
                )}
                {transaction.status !== 'overdue' && (
                  <Button
                    variant="danger"
                    size="sm"
                    leftIcon={<ShieldAlert className="w-4 h-4" />}
                    onClick={() =>
                      onRequestIncomeStatusChange(
                        Number(transaction.id),
                        'overdue',
                        transaction.docNumber
                      )
                    }
                  >
                    Mark Overdue
                  </Button>
                )}
              </div>
            </Card>
          )}

          {transaction.sourceType === 'expense' && (
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Expense Approval & Settlement Workflow
                </div>
                {transaction.approvedByEmail && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{transaction.approvedByEmail}</span>
                  </span>
                )}
              </div>
              {permissions.canApproveExpenses ? (
                <div className="flex flex-wrap items-center gap-2">
                  {transaction.status !== 'approved' && transaction.status !== 'paid' && transaction.status !== 'reimbursed' && (
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<CheckCircle2 className="w-4 h-4" />}
                      onClick={() =>
                        onRequestExpenseStatusChange(
                          Number(transaction.id),
                          'approved',
                          transaction.partyName
                        )
                      }
                    >
                      Approve Expense
                    </Button>
                  )}
                  {transaction.status !== 'paid' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Receipt className="w-4 h-4" />}
                      onClick={() =>
                        onRequestExpenseStatusChange(
                          Number(transaction.id),
                          'paid',
                          transaction.partyName
                        )
                      }
                    >
                      Mark Paid
                    </Button>
                  )}
                  {transaction.status !== 'reimbursed' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onRequestExpenseStatusChange(
                          Number(transaction.id),
                          'reimbursed',
                          transaction.partyName
                        )
                      }
                    >
                      Mark Reimbursed
                    </Button>
                  )}
                  {transaction.status !== 'rejected' && (
                    <Button
                      variant="danger"
                      size="sm"
                      leftIcon={<XCircle className="w-4 h-4" />}
                      onClick={() =>
                        onRequestExpenseStatusChange(
                          Number(transaction.id),
                          'rejected',
                          transaction.partyName
                        )
                      }
                    >
                      Reject
                    </Button>
                  )}
                </div>
              ) : (
                <AlertBanner tone="info">
                  Expense approvals and payout settlements require Owner, Admin, or Manager permissions.
                </AlertBanner>
              )}
            </Card>
          )}

          {/* Core Metadata */}
          <Card className="p-4 space-y-4">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
              {transaction.direction === 'inflow' ? (
                <ArrowUpCircle className="w-4 h-4 text-emerald-500" />
              ) : (
                <ArrowDownCircle className="w-4 h-4 text-rose-500" />
              )}
              <span>Transaction Details</span>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Category</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {transaction.category}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Counterparty</dt>
                <dd className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {transaction.partyName}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Transaction Date</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatFinanceDate(transaction.date)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Due Date</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                  {transaction.dueDate ? formatFinanceDate(transaction.dueDate) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Payment Method</dt>
                <dd className="text-slate-800 dark:text-slate-200 mt-0.5">
                  {transaction.paymentMethod}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Reference Number</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5">
                  {transaction.referenceNumber || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">P&amp;L Recognition</dt>
                <dd className="text-slate-800 dark:text-slate-200 mt-0.5">
                  {transaction.isRecognizedInPnl
                    ? 'Recognized in Operating P&L'
                    : transaction.sourceType === 'supplier_payment'
                      ? 'Balance-Sheet AP Settlement (Cashflow Only)'
                      : 'Excluded from Operating P&L'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Cash Basis Impact</dt>
                <dd className="text-slate-800 dark:text-slate-200 mt-0.5">
                  {transaction.isSettledCash
                    ? transaction.direction === 'inflow'
                      ? 'Settled Cash Inflow'
                      : 'Disbursed Cash Outflow'
                    : 'Not Yet Settled in Cash'}
                </dd>
              </div>
            </dl>

            {transaction.description && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Description / Memo
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {transaction.description}
                </p>
              </div>
            )}
          </Card>

          {/* Linked Records (CRM, Suppliers, Invoices) */}
          {(linkedCustomer || linkedSupplier || (transaction.invoiceId && permissions.canViewBilling)) && (
            <Card className="p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-violet-500" />
                <span>Linked Workspace Records</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {linkedCustomer && (
                  <Button
                    variant="secondary"
                    size="sm"
                    rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                    onClick={() => {
                      requestCrmCustomerFocus(Number(linkedCustomer.id));
                      onNavigateModule('crm');
                      onClose();
                    }}
                  >
                    CRM Customer: {linkedCustomer.company || linkedCustomer.name}
                  </Button>
                )}
                {linkedSupplier && (
                  <Button
                    variant="secondary"
                    size="sm"
                    rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onNavigateModule('products-inventory');
                      onClose();
                    }}
                  >
                    Supplier: {linkedSupplier.name}
                  </Button>
                )}
                {transaction.invoiceId && permissions.canViewBilling && (
                  <Button
                    variant="secondary"
                    size="sm"
                    rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onNavigateModule('quotations-invoices');
                      onClose();
                    }}
                  >
                    Invoice: {transaction.invoiceNumber || `#${transaction.invoiceId}`}
                  </Button>
                )}
              </div>
            </Card>
          )}

          {/* Receipt / Attachment Viewer */}
          {transaction.attachmentUrl && (
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Paperclip className="w-4 h-4 text-violet-500" />
                  <span>{transaction.attachmentName || 'Receipt / Supporting Document'}</span>
                </div>
                {signedUrl && (
                  <a
                    href={signedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                  >
                    <span>Open File</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {loadingAttachment && (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Verifying secure attachment access...
                </div>
              )}
              {attachmentError && (
                <AlertBanner tone="warning">{attachmentError}</AlertBanner>
              )}
              {signedUrl && isImageAttachment && !imageFailed && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950 p-2">
                  <img
                    src={signedUrl}
                    alt={transaction.attachmentName || 'Receipt attachment'}
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                    className="max-h-72 w-auto mx-auto rounded object-contain"
                  />
                </div>
              )}
              {signedUrl && isImageAttachment && imageFailed && (
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Preview could not be rendered inline. Use Open File above to view the receipt.</span>
                </div>
              )}
              {signedUrl && !isImageAttachment && (
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Document ready for viewing or download via the link above.</span>
                </div>
              )}
            </Card>
          )}

          {/* Audit Trail */}
          <Card className="p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
              <History className="w-4 h-4 text-violet-500" />
              <span>Audit Activity</span>
            </div>
            {relatedAuditLogs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No detailed audit log entries recorded for this item yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {relatedAuditLogs.map((log: any, idx: number) => (
                  <div
                    key={log.id ?? idx}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {String(log.action || '').replace(/_/g, ' ')}
                      </span>
                      {log.actorEmail && (
                        <span className="text-slate-500 dark:text-slate-400 ml-2">
                          by {log.actorEmail}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-slate-400">
                      {formatFinanceTimestamp(log.createdAt)}
                    </span>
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
