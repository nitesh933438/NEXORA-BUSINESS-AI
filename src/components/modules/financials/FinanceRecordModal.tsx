import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  FileText,
  Paperclip,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  collectWorkspaceCategories,
  FINANCE_PAYMENT_METHODS,
  FinancialsPermissions,
  validateExpenseDraft,
  validateIncomeDraft,
} from '../../../lib/financialsModule.ts';
import { getTodayIsoDate } from '../../../lib/crmModule.ts';
import {
  AlertBanner,
  Button,
  Input,
  Modal,
  Select,
  Textarea,
} from '../../ui/index.ts';

export interface FinanceRecordModalProps {
  isOpen: boolean;
  initialMode: 'income' | 'expense';
  currency: string;
  timezone?: string | null;
  bundle: any;
  permissions: FinancialsPermissions;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const MAX_RECEIPT_RAW_BYTES = 5 * 1024 * 1024; // 5MB raw stays cleanly below 8MB JSON upload cap
const ACCEPTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);

export const FinanceRecordModal: React.FC<FinanceRecordModalProps> = ({
  isOpen,
  initialMode,
  currency,
  timezone,
  bundle,
  permissions,
  apiRequest,
  onClose,
  onSuccess,
}) => {
  const todayIso = useMemo(() => getTodayIsoDate(Date.now(), timezone), [timezone]);
  const categories = useMemo(() => collectWorkspaceCategories(bundle), [bundle]);
  const customers = useMemo(
    () => (permissions.canViewCrm && Array.isArray(bundle?.customers) ? bundle.customers : []),
    [bundle?.customers, permissions.canViewCrm]
  );
  const suppliers = useMemo(
    () => (permissions.canViewInventory && Array.isArray(bundle?.suppliers) ? bundle.suppliers : []),
    [bundle?.suppliers, permissions.canViewInventory]
  );

  const [mode, setMode] = useState<'income' | 'expense'>(initialMode);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [customCategory, setCustomCategory] = useState('');
  const [partyName, setPartyName] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [amount, setAmount] = useState('');
  const [taxAmount, setTaxAmount] = useState('0');
  const [status, setStatus] = useState('paid');
  const [recordDate, setRecordDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('Bank Transfer');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [description, setDescription] = useState('');

  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setSelectedCategory(
      initialMode === 'income'
        ? categories.incomeCategories[0] || 'Operating Revenue'
        : categories.expenseCategories[0] || 'Operations & Cloud'
    );
    setCustomCategory('');
    setPartyName('');
    setCustomerId('');
    setSupplierId('');
    setAmount('');
    setTaxAmount('0');
    setStatus(initialMode === 'income' ? 'paid' : 'pending');
    setRecordDate(todayIso);
    setDueDate('');
    setPaymentMethod('Bank Transfer');
    setReferenceNumber('');
    setDescription('');
    setAttachmentUrl(null);
    setAttachmentName(null);
    setFormError(null);
  }, [isOpen, initialMode, todayIso, categories.incomeCategories, categories.expenseCategories]);

  const handleModeSwitch = (nextMode: 'income' | 'expense') => {
    setMode(nextMode);
    setSelectedCategory(
      nextMode === 'income'
        ? categories.incomeCategories[0] || 'Operating Revenue'
        : categories.expenseCategories[0] || 'Operations & Cloud'
    );
    setCustomCategory('');
    setStatus(nextMode === 'income' ? 'paid' : 'pending');
    setFormError(null);
  };

  const handleCustomerPick = (val: string) => {
    setCustomerId(val);
    if (!val) return;
    const found = customers.find((c: any) => String(c.id) === val);
    if (found && !partyName.trim()) {
      setPartyName(String(found.company || found.name || ''));
    }
  };

  const handleSupplierPick = (val: string) => {
    setSupplierId(val);
    if (!val) return;
    const found = suppliers.find((s: any) => String(s.id) === val);
    if (found && !partyName.trim()) {
      setPartyName(String(found.name || found.company || ''));
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_RECEIPT_RAW_BYTES) {
      setFormError('Receipt / attachment file must be 5 MB or smaller.');
      return;
    }
    const mimeType = file.type || 'application/octet-stream';
    if (!ACCEPTED_MIME_TYPES.has(mimeType)) {
      setFormError('Supported attachment formats: PNG, JPG, WebP, GIF, PDF, CSV, or Excel.');
      return;
    }

    setUploadingFile(true);
    setFormError(null);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || '');
          const commaIdx = raw.indexOf(',');
          resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const res = await apiRequest('/storage/upload?module=income-expenses', {
        method: 'POST',
        body: {
          filename: file.name,
          mimeType,
          base64Data,
        },
        skipRefresh: true,
      });

      const resolvedUrl = res?.downloadUrl || res?.file?.downloadUrl;
      if (!resolvedUrl || typeof resolvedUrl !== 'string') {
        throw new Error('File upload completed without a valid download reference.');
      }
      setAttachmentUrl(resolvedUrl);
      setAttachmentName(file.name);
    } catch (err: any) {
      setFormError(err?.message || 'Failed to upload receipt attachment.');
    } finally {
      setUploadingFile(false);
    }
  };

  const resolvedCategory =
    selectedCategory === '__custom__' ? customCategory.trim() : selectedCategory.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (mode === 'income') {
      const check = validateIncomeDraft(
        {
          category: resolvedCategory,
          sourceName: partyName,
          amount,
          taxAmount,
          status,
          incomeDate: recordDate,
          dueDate,
          paymentMethod,
          referenceNumber,
          description,
          customerId: customerId ? Number(customerId) : null,
          supplierId: supplierId ? Number(supplierId) : null,
          attachmentUrl,
          attachmentName,
        },
        Array.isArray(bundle?.incomes) ? bundle.incomes : []
      );
      if (!check.valid) {
        setFormError(check.errors[0]);
        return;
      }

      setSubmitting(true);
      try {
        await apiRequest('/incomes', {
          method: 'POST',
          body: {
            category: resolvedCategory,
            sourceName: partyName.trim(),
            amount: Number(amount).toFixed(2),
            taxAmount: Number(taxAmount || 0).toFixed(2),
            status,
            incomeDate: recordDate,
            ...(dueDate.trim() ? { dueDate: dueDate.trim() } : {}),
            paymentMethod,
            ...(referenceNumber.trim() ? { referenceNumber: referenceNumber.trim() } : {}),
            ...(description.trim() ? { description: description.trim() } : {}),
            ...(customerId ? { customerId: Number(customerId) } : {}),
            ...(supplierId ? { supplierId: Number(supplierId) } : {}),
            ...(attachmentUrl ? { attachmentUrl, attachmentName } : {}),
          },
        });
        onSuccess('Income entry recorded successfully.');
        onClose();
      } catch (err: any) {
        setFormError(err?.message || 'Failed to save income entry.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const check = validateExpenseDraft(
      {
        category: resolvedCategory,
        vendor: partyName,
        amount,
        taxAmount,
        status,
        expenseDate: recordDate,
        dueDate,
        paymentMethod,
        referenceNumber,
        description,
        supplierId: supplierId ? Number(supplierId) : null,
        customerId: customerId ? Number(customerId) : null,
        receiptUrl: attachmentUrl,
        receiptName: attachmentName,
      },
      Array.isArray(bundle?.expenses) ? bundle.expenses : []
    );
    if (!check.valid) {
      setFormError(check.errors[0]);
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/expenses', {
        method: 'POST',
        body: {
          category: resolvedCategory,
          vendor: partyName.trim(),
          amount: Number(amount).toFixed(2),
          taxAmount: Number(taxAmount || 0).toFixed(2),
          status,
          expenseDate: recordDate,
          ...(dueDate.trim() ? { dueDate: dueDate.trim() } : {}),
          paymentMethod,
          ...(referenceNumber.trim() ? { referenceNumber: referenceNumber.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(supplierId ? { supplierId: Number(supplierId) } : {}),
          ...(customerId ? { customerId: Number(customerId) } : {}),
          ...(attachmentUrl ? { receiptUrl: attachmentUrl, receiptName: attachmentName } : {}),
        },
      });
      onSuccess(
        status === 'pending'
          ? 'Expense voucher submitted for approval.'
          : 'Expense recorded successfully.'
      );
      onClose();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save expense voucher.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeCategoryOptions =
    mode === 'income' ? categories.incomeCategories : categories.expenseCategories;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      icon={
        mode === 'income' ? (
          <ArrowUpCircle className="w-5 h-5 text-emerald-500" />
        ) : (
          <ArrowDownCircle className="w-5 h-5 text-rose-500" />
        )
      }
      title={mode === 'income' ? 'Record Income Entry' : 'Create Expense Voucher'}
      subtitle={
        mode === 'income'
          ? 'Log direct non-invoice income, retainers, rebates, or client receipts.'
          : 'Log an operational expense with vendor details, tax breakdown, and receipt proof.'
      }
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting || uploadingFile}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form="finance-record-form"
            loading={submitting}
            disabled={uploadingFile}
          >
            {mode === 'income' ? 'Save Income Entry' : 'Save Expense Voucher'}
          </Button>
        </>
      }
    >
      <form id="finance-record-form" onSubmit={handleSubmit} className="space-y-4">
        {/* Mode Switcher */}
        <div
          role="group"
          aria-label="Entry type"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        >
          <button
            type="button"
            onClick={() => handleModeSwitch('income')}
            className={`min-h-[38px] rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              mode === 'income'
                ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs border border-slate-200/80 dark:border-slate-800'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <ArrowUpCircle className="w-4 h-4 shrink-0" />
            <span>Income Entry</span>
          </button>
          <button
            type="button"
            onClick={() => handleModeSwitch('expense')}
            className={`min-h-[38px] rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              mode === 'expense'
                ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-xs border border-slate-200/80 dark:border-slate-800'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <ArrowDownCircle className="w-4 h-4 shrink-0" />
            <span>Expense Voucher</span>
          </button>
        </div>

        {formError && (
          <AlertBanner tone="error" onDismiss={() => setFormError(null)}>
            {formError}
          </AlertBanner>
        )}

        {/* Linked Counterparty Pickers (strictly gated by RBAC) */}
        {(mode === 'income' && customers.length > 0) ||
        (mode === 'expense' && suppliers.length > 0) ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {mode === 'income' && customers.length > 0 && (
              <Select
                label="Link CRM Customer (Optional)"
                value={customerId}
                onChange={(e) => handleCustomerPick(e.target.value)}
              >
                <option value="">No linked CRM customer</option>
                {customers
                  .filter((c: any) => !c.isArchived)
                  .map((c: any) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.company ? `${c.company} (${c.name})` : c.name}
                    </option>
                  ))}
              </Select>
            )}
            {mode === 'expense' && suppliers.length > 0 && (
              <Select
                label="Link Supplier (Optional)"
                value={supplierId}
                onChange={(e) => handleSupplierPick(e.target.value)}
              >
                <option value="">No linked supplier</option>
                {suppliers.map((s: any) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            <Input
              label={mode === 'income' ? 'Payer / Source Name' : 'Vendor / Payee'}
              required
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              placeholder={
                mode === 'income' ? 'e.g. Acme Holdings LLC' : 'e.g. Amazon Web Services'
              }
            />
          </div>
        ) : (
          <Input
            label={mode === 'income' ? 'Payer / Source Name' : 'Vendor / Payee'}
            required
            value={partyName}
            onChange={(e) => setPartyName(e.target.value)}
            placeholder={
              mode === 'income' ? 'e.g. Acme Holdings LLC' : 'e.g. Amazon Web Services'
            }
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Select
            label="Category"
            required
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
          >
            {activeCategoryOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
            <option value="__custom__">+ Custom Category...</option>
          </Select>

          <Select
            label="Status"
            required
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {mode === 'income' ? (
              <>
                <option value="paid">Paid (Settled Cash)</option>
                <option value="pending">Pending Receipt</option>
                <option value="overdue">Overdue</option>
              </>
            ) : (
              <>
                <option value="pending">Pending Approval</option>
                <option value="overdue">Overdue Payable</option>
                {permissions.canApproveExpenses && (
                  <>
                    <option value="approved">Approved (Unpaid)</option>
                    <option value="paid">Paid (Disbursed)</option>
                    <option value="reimbursed">Reimbursed (Disbursed)</option>
                  </>
                )}
              </>
            )}
          </Select>
        </div>

        {selectedCategory === '__custom__' && (
          <Input
            label="Custom Category Name"
            required
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            placeholder="e.g. Equipment Leasing, Advisory Retainer"
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label={`Gross Amount (${currency})`}
            type="number"
            step="0.01"
            min="0.01"
            mono
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
          <Input
            label={`Tax / GST Component (${currency})`}
            type="number"
            step="0.01"
            min="0"
            mono
            value={taxAmount}
            onChange={(e) => setTaxAmount(e.target.value)}
            placeholder="0.00"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label={mode === 'income' ? 'Income Date' : 'Expense Date'}
            type="date"
            mono
            required
            value={recordDate}
            onChange={(e) => setRecordDate(e.target.value)}
          />
          <Input
            label="Due Date (Optional)"
            type="date"
            mono
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Select
            label="Payment Method"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
          >
            {FINANCE_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>

          <Input
            label="Reference / Voucher # (Optional)"
            value={referenceNumber}
            onChange={(e) => setReferenceNumber(e.target.value)}
            placeholder="e.g. UTR-882910 or INV-REF"
          />
        </div>

        <Textarea
          label="Notes / Memo"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Document line summary, settlement notes, or cost center context..."
        />

        {/* Receipt / Attachment Upload */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            {mode === 'income' ? 'Supporting Attachment (Optional)' : 'Receipt / Bill Proof (Optional)'}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/csv,.xlsx,.xls"
            onChange={handleFileUpload}
            className="hidden"
          />
          {attachmentUrl ? (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
              <div className="flex items-center gap-2 min-w-0 text-emerald-700 dark:text-emerald-300">
                <Paperclip className="w-4 h-4 shrink-0" />
                <span className="truncate font-medium">{attachmentName || 'Uploaded Attachment'}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setAttachmentUrl(null);
                  setAttachmentName(null);
                }}
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
              >
                Remove
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                <FileText className="w-4 h-4 shrink-0" />
                <span>PNG, JPG, WebP, PDF, or CSV up to 5 MB</span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={uploadingFile}
                onClick={() => fileInputRef.current?.click()}
                leftIcon={<UploadCloud className="w-3.5 h-3.5" />}
              >
                {uploadingFile ? 'Uploading...' : 'Attach File'}
              </Button>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
};
