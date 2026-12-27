import React, { useMemo, useState } from 'react';
import { Download, Eye, Printer, Receipt } from 'lucide-react';
import { Button } from '../../ui/Button.tsx';
import { Card } from '../../ui/Card.tsx';
import { AlertBanner, EmptyState } from '../../ui/Feedback.tsx';
import { SearchInput, Select } from '../../ui/FormControls.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { TableContainer, TablePagination } from '../../ui/Table.tsx';
import { computePaginationState } from '../../../lib/uiComponents.ts';
import {
  buildBillingInvoicesCsv,
  buildBillingTransactionsCsv,
  filterAndSortInvoices,
  filterAndSortTransactions,
  maskPaymentReference,
  safeParseNumber,
  type InvoiceSortKey,
  type TransactionSortKey,
} from '../../../lib/billingModule.ts';
import {
  formatBillingDate,
  formatBillingDateTime,
  formatMoneyAmount,
  InvoiceStatusBadge,
  TransactionStatusBadge,
  triggerBillingCsvDownload,
} from './BillingHelpers.tsx';
import type {
  BillingCycle,
  InvoiceStatus,
  PaymentProvider,
  PaymentTransactionStatus,
  SaaSBillingInvoice,
  SaaSPaymentTransaction,
} from '../../../types/billing.ts';

export interface BillingHistoryPanelProps {
  invoices: SaaSBillingInvoice[];
  transactions: SaaSPaymentTransaction[];
  organizationName: string;
  canViewSensitive: boolean;
  canExport: boolean;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

export const BillingHistoryPanel: React.FC<BillingHistoryPanelProps> = ({
  invoices,
  transactions,
  organizationName,
  canViewSensitive,
  canExport,
  onNotify,
}) => {
  const [subView, setSubView] = useState<'invoices' | 'transactions'>('invoices');

  // Invoice filters
  const [invSearch, setInvSearch] = useState('');
  const [invStatus, setInvStatus] = useState<'all' | InvoiceStatus>('all');
  const [invCycle, setInvCycle] = useState<'all' | BillingCycle>('all');
  const [invSort, setInvSort] = useState<InvoiceSortKey>('date_desc');
  const [invPage, setInvPage] = useState(1);

  // Transaction filters
  const [txSearch, setTxSearch] = useState('');
  const [txStatus, setTxStatus] = useState<'all' | PaymentTransactionStatus>('all');
  const [txProvider, setTxProvider] = useState<'all' | PaymentProvider>('all');
  const [txSort, setTxSort] = useState<TransactionSortKey>('date_desc');
  const [txPage, setTxPage] = useState(1);

  // Invoice detail preview modal
  const [selectedInvoice, setSelectedInvoice] = useState<SaaSBillingInvoice | null>(null);

  const filteredInvoices = useMemo(
    () =>
      filterAndSortInvoices(invoices, {
        search: invSearch,
        status: invStatus,
        billingCycle: invCycle,
        sortBy: invSort,
      }),
    [invoices, invSearch, invStatus, invCycle, invSort]
  );

  const filteredTransactions = useMemo(
    () =>
      filterAndSortTransactions(transactions, {
        search: txSearch,
        status: txStatus,
        provider: txProvider,
        sortBy: txSort,
      }),
    [transactions, txSearch, txStatus, txProvider, txSort]
  );

  const invPagination = computePaginationState({
    totalItems: filteredInvoices.length,
    currentPage: invPage,
    pageSize: 10,
  });
  const paginatedInvoices = filteredInvoices.slice(
    (invPagination.currentPage - 1) * 10,
    invPagination.currentPage * 10
  );

  const txPagination = computePaginationState({
    totalItems: filteredTransactions.length,
    currentPage: txPage,
    pageSize: 10,
  });
  const paginatedTransactions = filteredTransactions.slice(
    (txPagination.currentPage - 1) * 10,
    txPagination.currentPage * 10
  );

  const linkedTransactionForInvoice = useMemo(() => {
    if (!selectedInvoice) return null;
    return transactions.find((tx) => tx.invoiceId === selectedInvoice.id) || null;
  }, [selectedInvoice, transactions]);

  return (
    <div className="space-y-4">
      {/* Sub-view Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Billing history records view"
          className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700 self-start"
        >
          <button
            type="button"
            onClick={() => setSubView('invoices')}
            aria-pressed={subView === 'invoices'}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              subView === 'invoices'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Platform Invoices ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('transactions')}
            aria-pressed={subView === 'transactions'}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              subView === 'transactions'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Payment Transactions ({transactions.length})
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Showing up to the 20 most recent persisted platform billing records for this organization.
        </p>
      </div>

      {!canViewSensitive && (
        <AlertBanner tone="info" title="Sensitive Payment References Masked">
          Provider order IDs, payment IDs, and tax registration identifiers are masked for read-only roles.
        </AlertBanner>
      )}

      {subView === 'invoices' ? (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1">
                <SearchInput
                  value={invSearch}
                  onChange={(e) => {
                    setInvSearch(e.target.value);
                    setInvPage(1);
                  }}
                  onClear={() => {
                    setInvSearch('');
                    setInvPage(1);
                  }}
                  placeholder="Search invoice #, receipt, notes..."
                />
                <Select
                  label="Status"
                  value={invStatus}
                  onChange={(e) => {
                    setInvStatus(e.target.value as 'all' | InvoiceStatus);
                    setInvPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  <option value="paid">Paid</option>
                  <option value="issued">Issued (Unpaid)</option>
                  <option value="refunded">Refunded</option>
                  <option value="void">Void</option>
                  <option value="uncollectible">Uncollectible</option>
                  <option value="draft">Draft</option>
                </Select>
                <Select
                  label="Billing Cycle"
                  value={invCycle}
                  onChange={(e) => {
                    setInvCycle(e.target.value as 'all' | BillingCycle);
                    setInvPage(1);
                  }}
                >
                  <option value="all">All Cycles</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </Select>
                <Select
                  label="Sort By"
                  value={invSort}
                  onChange={(e) => setInvSort(e.target.value as InvoiceSortKey)}
                >
                  <option value="date_desc">Newest First</option>
                  <option value="date_asc">Oldest First</option>
                  <option value="amount_desc">Highest Amount</option>
                  <option value="amount_asc">Lowest Amount</option>
                </Select>
              </div>

              {canExport && (
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  disabled={filteredInvoices.length === 0}
                  onClick={() => {
                    triggerBillingCsvDownload(
                      'nexora-subscription-invoices.csv',
                      buildBillingInvoicesCsv(filteredInvoices, canViewSensitive)
                    );
                    onNotify('success', 'Exported subscription invoices CSV.');
                  }}
                >
                  Export CSV
                </Button>
              )}
            </div>
          </Card>

          {filteredInvoices.length === 0 ? (
            <EmptyState
              icon={<Receipt className="w-5 h-5" />}
              title="No subscription invoices found"
              description="Platform tax invoices appear here once a subscription checkout order is created for this organization."
            />
          ) : (
            <div className="space-y-3">
              <TableContainer>
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Invoice Number</th>
                      <th className="px-4 py-3 font-semibold">Issued Date</th>
                      <th className="px-4 py-3 font-semibold">Cycle</th>
                      <th className="px-4 py-3 font-semibold text-right">Subtotal</th>
                      <th className="px-4 py-3 font-semibold text-right">Tax</th>
                      <th className="px-4 py-3 font-semibold text-right">Total</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {paginatedInvoices.map((inv) => (
                      <tr
                        key={inv.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">
                            {inv.invoiceNumber}
                          </div>
                          {inv.status === 'paid' && inv.receiptNumber && (
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Receipt: {inv.receiptNumber}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatBillingDate(inv.issuedAt)}
                        </td>
                        <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-400">
                          {inv.billingCycle}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatMoneyAmount(inv.subtotal, inv.currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatMoneyAmount(inv.taxAmount, inv.currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatMoneyAmount(inv.totalAmount, inv.currency)}
                        </td>
                        <td className="px-4 py-3">
                          <InvoiceStatusBadge status={inv.status} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => setSelectedInvoice(inv)}
                          >
                            View
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                <TablePagination
                  currentPage={invPagination.currentPage}
                  totalItems={filteredInvoices.length}
                  pageSize={10}
                  onPageChange={setInvPage}
                />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1">
                <SearchInput
                  value={txSearch}
                  onChange={(e) => {
                    setTxSearch(e.target.value);
                    setTxPage(1);
                  }}
                  onClear={() => {
                    setTxSearch('');
                    setTxPage(1);
                  }}
                  placeholder="Search TX #, order, payment ref..."
                />
                <Select
                  label="Status"
                  value={txStatus}
                  onChange={(e) => {
                    setTxStatus(e.target.value as 'all' | PaymentTransactionStatus);
                    setTxPage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  <option value="captured">Captured</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="refunded">Refunded</option>
                </Select>
                <Select
                  label="Provider"
                  value={txProvider}
                  onChange={(e) => {
                    setTxProvider(e.target.value as 'all' | PaymentProvider);
                    setTxPage(1);
                  }}
                >
                  <option value="all">All Providers</option>
                  <option value="razorpay">Razorpay</option>
                  <option value="manual">Manual</option>
                  <option value="stripe">Stripe</option>
                </Select>
                <Select
                  label="Sort By"
                  value={txSort}
                  onChange={(e) => setTxSort(e.target.value as TransactionSortKey)}
                >
                  <option value="date_desc">Newest First</option>
                  <option value="date_asc">Oldest First</option>
                  <option value="amount_desc">Highest Amount</option>
                  <option value="amount_asc">Lowest Amount</option>
                </Select>
              </div>

              {canExport && (
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  disabled={filteredTransactions.length === 0}
                  onClick={() => {
                    triggerBillingCsvDownload(
                      'nexora-payment-transactions.csv',
                      buildBillingTransactionsCsv(filteredTransactions, canViewSensitive)
                    );
                    onNotify('success', 'Exported payment transactions CSV.');
                  }}
                >
                  Export CSV
                </Button>
              )}
            </div>
          </Card>

          {filteredTransactions.length === 0 ? (
            <EmptyState
              icon={<Receipt className="w-5 h-5" />}
              title="No payment transactions recorded"
              description="Server-recorded subscription payment attempts and verified captures will appear here."
            />
          ) : (
            <div className="space-y-3">
              <TableContainer>
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Transaction</th>
                      <th className="px-4 py-3 font-semibold">Provider</th>
                      <th className="px-4 py-3 font-semibold">Order / Payment Ref</th>
                      <th className="px-4 py-3 font-semibold text-right">Amount</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {paginatedTransactions.map((tx) => (
                      <tr
                        key={tx.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatBillingDateTime(tx.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">
                            TX-{tx.id}
                          </div>
                          {tx.paymentMethod && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                              {tx.paymentMethod}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 uppercase text-slate-600 dark:text-slate-400 font-medium">
                          {tx.provider}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            Order: {maskPaymentReference(tx.providerOrderId, canViewSensitive)}
                          </div>
                          {tx.providerPaymentId && (
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Payment: {maskPaymentReference(tx.providerPaymentId, canViewSensitive)}
                            </div>
                          )}
                          {tx.status === 'failed' && tx.errorDescription && (
                            <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                              {tx.errorDescription}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatMoneyAmount(tx.amount, tx.currency)}
                        </td>
                        <td className="px-4 py-3">
                          <TransactionStatusBadge status={tx.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
                <TablePagination
                  currentPage={txPagination.currentPage}
                  totalItems={filteredTransactions.length}
                  pageSize={10}
                  onPageChange={setTxPage}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Invoice / Receipt Detail Modal (Print Ready) */}
      <Modal
        isOpen={Boolean(selectedInvoice)}
        onClose={() => setSelectedInvoice(null)}
        title={selectedInvoice ? `Subscription Invoice ${selectedInvoice.invoiceNumber}` : 'Invoice'}
        subtitle={
          selectedInvoice?.status === 'paid'
            ? 'Paid Platform Tax Invoice & Receipt'
            : 'Platform Subscription Invoice Record'
        }
        size="xl"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Printer className="w-3.5 h-3.5" />}
              onClick={() => {
                if (typeof window !== 'undefined' && typeof window.print === 'function') {
                  window.print();
                }
              }}
            >
              Print / Save PDF
            </Button>
            <Button variant="primary" size="sm" onClick={() => setSelectedInvoice(null)}>
              Close
            </Button>
          </>
        }
      >
        {selectedInvoice && (
          <div className="space-y-5 text-xs">
            {selectedInvoice.status !== 'paid' && (
              <AlertBanner
                tone={selectedInvoice.status === 'refunded' ? 'info' : 'warning'}
                title={
                  selectedInvoice.status === 'refunded'
                    ? 'Invoice Refunded'
                    : 'Invoice Not Paid'
                }
              >
                {selectedInvoice.status === 'refunded'
                  ? 'This platform invoice has been marked as refunded.'
                  : 'Payment has not been verified for this invoice. Do not treat this document as a paid receipt.'}
              </AlertBanner>
            )}

            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-1">
                <div className="font-display text-base font-bold text-slate-900 dark:text-white">
                  NEXORA BUSINESS AI
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Platform SaaS Billing Statement (HSN/SAC: 998313)
                </div>
              </div>
              <div className="sm:text-right space-y-1">
                <div className="font-mono font-bold text-slate-900 dark:text-white">
                  {selectedInvoice.invoiceNumber}
                </div>
                <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Issued: {formatBillingDate(selectedInvoice.issuedAt)}
                </div>
                <div className="pt-0.5">
                  <InvoiceStatusBadge status={selectedInvoice.status} />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Billed To
                </div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {selectedInvoice.customerBillingName || organizationName}
                </div>
                {selectedInvoice.customerAddress && (
                  <div className="text-slate-600 dark:text-slate-400">
                    {selectedInvoice.customerAddress}
                  </div>
                )}
                <div className="text-slate-600 dark:text-slate-400">
                  {[selectedInvoice.customerState, selectedInvoice.customerCountry]
                    .filter(Boolean)
                    .join(', ') || '—'}
                </div>
                {selectedInvoice.customerGstin && (
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    GSTIN: {maskPaymentReference(selectedInvoice.customerGstin, canViewSensitive)}
                  </div>
                )}
              </div>

              <div className="sm:text-right space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Billing Period & Reference
                </div>
                <div className="text-slate-700 dark:text-slate-300 capitalize">
                  Cycle: {selectedInvoice.billingCycle}
                </div>
                <div className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  {selectedInvoice.periodStart && selectedInvoice.periodEnd
                    ? `${formatBillingDate(selectedInvoice.periodStart)} to ${formatBillingDate(selectedInvoice.periodEnd)}`
                    : 'Period not recorded'}
                </div>
                {selectedInvoice.status === 'paid' && selectedInvoice.receiptNumber && (
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    Receipt: {selectedInvoice.receiptNumber}
                  </div>
                )}
                {selectedInvoice.paidAt && (
                  <div className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    Paid On: {formatBillingDateTime(selectedInvoice.paidAt)}
                  </div>
                )}
                {linkedTransactionForInvoice && (
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    Ref: {maskPaymentReference(linkedTransactionForInvoice.providerPaymentId || linkedTransactionForInvoice.providerOrderId, canViewSensitive)}
                  </div>
                )}
              </div>
            </div>

            <TableContainer>
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Description</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  <tr>
                    <td className="px-4 py-3 text-slate-800 dark:text-slate-200">
                      {selectedInvoice.notes ||
                        `NEXORA Platform Subscription (${selectedInvoice.billingCycle})`}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatMoneyAmount(selectedInvoice.subtotal, selectedInvoice.currency)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </TableContainer>

            {/* Tax & Total Summary */}
            <div className="flex justify-end">
              <div className="w-full sm:w-72 space-y-2">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatMoneyAmount(selectedInvoice.subtotal, selectedInvoice.currency)}
                  </span>
                </div>
                {safeParseNumber(selectedInvoice.cgstAmount) > 0 && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>CGST (9%)</span>
                    <span className="font-mono tabular-nums">
                      {formatMoneyAmount(selectedInvoice.cgstAmount, selectedInvoice.currency)}
                    </span>
                  </div>
                )}
                {safeParseNumber(selectedInvoice.sgstAmount) > 0 && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>SGST (9%)</span>
                    <span className="font-mono tabular-nums">
                      {formatMoneyAmount(selectedInvoice.sgstAmount, selectedInvoice.currency)}
                    </span>
                  </div>
                )}
                {safeParseNumber(selectedInvoice.igstAmount) > 0 && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>IGST ({selectedInvoice.taxRate}%)</span>
                    <span className="font-mono tabular-nums">
                      {formatMoneyAmount(selectedInvoice.igstAmount, selectedInvoice.currency)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span>
                    {selectedInvoice.status === 'paid' ? 'Total Paid' : 'Total Invoice Amount'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatMoneyAmount(selectedInvoice.totalAmount, selectedInvoice.currency)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
