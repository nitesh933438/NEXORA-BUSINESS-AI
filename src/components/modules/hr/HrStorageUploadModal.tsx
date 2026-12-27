import React, { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import {
  ALLOWED_HR_STORAGE_MIME_TYPES,
  HrPermissions,
  MAX_HR_UPLOAD_BYTES,
} from '../../../lib/hrModule.ts';
import { AlertBanner, Button, Modal } from '../../ui/index.ts';
import { formatFileSize } from './HrStatusBadges.tsx';

export interface HrStorageUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  permissions: HrPermissions;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onUploaded: (message: string) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export const HrStorageUploadModal: React.FC<HrStorageUploadModalProps> = ({
  isOpen,
  onClose,
  permissions,
  apiRequest,
  onUploaded,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedFile(null);
    setErrorMsg(null);
    setUploading(false);
  }, [isOpen]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0] || null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size <= 0) {
      setErrorMsg('Selected file is empty.');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_HR_UPLOAD_BYTES) {
      setErrorMsg('File exceeds the 10 MB upload limit.');
      setSelectedFile(null);
      return;
    }
    if (!ALLOWED_HR_STORAGE_MIME_TYPES.includes(file.type as any)) {
      setErrorMsg(
        'Unsupported file type. Allowed formats: PDF, PNG, JPEG, WebP, GIF, CSV, or Excel.'
      );
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !permissions.canManageDocuments) return;

    setUploading(true);
    setErrorMsg(null);
    try {
      const base64Data = await readFileAsBase64(selectedFile);
      await apiRequest('/storage/upload?module=employees-hr', {
        method: 'POST',
        skipRefresh: true,
        body: {
          filename: selectedFile.name,
          mimeType: selectedFile.type,
          base64Data,
        },
      });
      onUploaded(`Uploaded '${selectedFile.name}' to the HR Storage Vault.`);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to upload HR file.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Upload to HR Storage Vault"
      subtitle="Files are encrypted, signature-verified, and strictly isolated to the employees-hr module."
      icon={<Upload className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={uploading}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="hr-storage-upload-form"
            variant="primary"
            size="sm"
            loading={uploading}
            disabled={!selectedFile}
          >
            Upload File
          </Button>
        </div>
      }
    >
      <form id="hr-storage-upload-form" onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && <AlertBanner tone="error">{errorMsg}</AlertBanner>}

        <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-5 text-center cursor-pointer hover:border-violet-500/60 transition-colors bg-slate-50/70 dark:bg-slate-950/60">
          <Upload className="w-6 h-6 text-violet-600 dark:text-violet-400 mx-auto mb-2" />
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            {selectedFile ? selectedFile.name : 'Choose a PDF, image, CSV, or spreadsheet'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {selectedFile
              ? `${selectedFile.type} · ${formatFileSize(selectedFile.size)}`
              : 'Max 10 MB · Magic-byte validated on server'}
          </div>
          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.csv,.xlsx,.xls"
            onChange={handleFileChange}
            className="sr-only"
          />
        </label>
      </form>
    </Modal>
  );
};
