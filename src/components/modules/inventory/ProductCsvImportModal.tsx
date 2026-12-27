import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_CSV_BYTES,
  parseProductsCsvText,
} from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Textarea } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface ProductCsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (csvText: string) => Promise<{
    importedCount: number;
    skippedDuplicates?: string[];
  }>;
}

const SAMPLE_CSV = `sku,barcode,name,category,purchasePrice,unitPrice,taxRate,stockQuantity,reorderLevel
SKU-RTR-9001,89011223301,Nexora Industrial Router Pro,Hardware,450.00,799.00,18,25,5
SKU-SNS-2042,89011223302,Smart Telemetry Sensor Node,IoT,85.00,149.00,18,60,15
SKU-SRV-4010,89011223303,Enterprise Rack Chassis 2U,Hardware,220.00,399.00,18,12,3`;

export const ProductCsvImportModal: React.FC<ProductCsvImportModalProps> = ({
  isOpen,
  onClose,
  onImport,
}) => {
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preParsed, setPreParsed] = useState<{
    rows: any[];
    errors: string[];
    skippedDuplicates: string[];
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_CSV_BYTES) {
      setError(`CSV file size (${file.size} bytes) exceeds the 512 KB maximum limit.`);
      return;
    }

    setFileName(file.name);
    setError(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = String(event.target?.result || '');
      setCsvText(text);
      const parsed = parseProductsCsvText(text);
      setPreParsed(parsed);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleTextChange = (text: string) => {
    setCsvText(text);
    setError(null);
    if (text.trim().length > 10) {
      const parsed = parseProductsCsvText(text);
      setPreParsed(parsed);
    } else {
      setPreParsed(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = parseProductsCsvText(csvText);
    if (parsed.errors.length > 0) {
      setError(parsed.errors[0]);
      return;
    }
    if (parsed.rows.length === 0) {
      setError('No valid product rows found to import.');
      return;
    }

    setSubmitting(true);
    try {
      await onImport(csvText);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to import products CSV.');
    } finally {
      setSubmitting(false);
    }
  };

  const downloadSampleTemplate = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'nexora_products_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Batch Import Products CSV"
      subtitle="Upload or paste RFC-4180 compliant CSV file with products catalog data (max 500 rows / 512 KB)"
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        {/* Upload Bar & Template Download */}
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900/50">
          <div>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              CSV File Upload (UTF-8)
            </p>
            <p className="text-[11px] text-slate-500">
              {fileName ? `Selected file: ${fileName}` : 'Choose a .csv file from your computer'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadSampleTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" /> Sample Template
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700">
              <Upload className="h-3.5 w-3.5" /> Choose CSV
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {/* Raw CSV Text Input */}
        <div>
          <label htmlFor="csv-text-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            CSV Content
          </label>
          <Textarea
            id="csv-text-input"
            value={csvText}
            onChange={(e) => handleTextChange(e.target.value)}
            rows={8}
            className="mt-1 font-mono text-xs"
            placeholder="sku,barcode,name,category,purchasePrice,unitPrice,taxRate,stockQuantity,reorderLevel..."
            required
          />
        </div>

        {/* Pre-Parse Summary */}
        {preParsed && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
              <span>Import Validation Preview:</span>
              <span className="text-emerald-600 dark:text-emerald-400">
                {preParsed.rows.length} valid product rows ready
              </span>
            </div>

            {preParsed.skippedDuplicates.length > 0 && (
              <p className="mt-1.5 text-amber-600 dark:text-amber-400">
                • {preParsed.skippedDuplicates.length} duplicate SKU(s) within batch will be skipped ({preParsed.skippedDuplicates.slice(0, 5).join(', ')})
              </p>
            )}

            {preParsed.errors.length > 0 && (
              <div className="mt-2 space-y-1 text-rose-600 dark:text-rose-400">
                {preParsed.errors.slice(0, 3).map((err, i) => (
                  <p key={i}>• {err}</p>
                ))}
                {preParsed.errors.length > 3 && (
                  <p>...and {preParsed.errors.length - 3} more validation error(s)</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={preParsed ? preParsed.rows.length === 0 : false}
            leftIcon={<FileSpreadsheet className="h-4 w-4" />}
          >
            Import Products
          </Button>
        </div>
      </form>
    </Modal>
  );
};
