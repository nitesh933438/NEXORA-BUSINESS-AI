import React, { useRef, useState } from 'react';
import {
  Building2,
  Globe,
  Layers,
  Lock,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { Organization } from '../../../types/nexora.ts';
import {
  ALLOWED_COSTING_METHODS,
  ALLOWED_ORG_CURRENCIES,
  buildTimezoneOptions,
  DirtySettingsSummary,
  formatBytesCompact,
  formatSettingsTimestamp,
  OrganizationSettingsDraft,
  OrganizationSettingsFieldErrors,
  ProfileSettingsPermissions,
  SettingsSectionId,
  validateLogoUploadFile,
} from '../../../lib/profileSettingsModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  Input,
  Select,
  StatusBadge,
  Switch,
  Textarea,
} from '../../ui/index.ts';
import { WorkspaceLogoImage } from './WorkspaceLogoImage.tsx';

export interface WorkspaceSettingsSectionsProps {
  activeSection: Extract<
    SettingsSectionId,
    'workspace-profile' | 'regional-tax' | 'inventory-operations'
  >;
  organization: Organization;
  draft: OrganizationSettingsDraft;
  fieldErrors: OrganizationSettingsFieldErrors;
  dirtySummary: DirtySettingsSummary;
  permissions: ProfileSettingsPermissions;
  saving: boolean;
  onChangeField: <K extends keyof OrganizationSettingsDraft>(
    key: K,
    value: OrganizationSettingsDraft[K]
  ) => void;
  onRequestSave: () => void;
  onDiscardChanges: () => void;
  apiRequest: <T = any>(
    subPath: string,
    options?: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: Record<string, any>;
      skipRefresh?: boolean;
      signal?: AbortSignal;
    }
  ) => Promise<T>;
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

export const WorkspaceSettingsSections: React.FC<WorkspaceSettingsSectionsProps> = ({
  activeSection,
  organization,
  draft,
  fieldErrors,
  dirtySummary,
  permissions,
  saving,
  onChangeField,
  onRequestSave,
  onDiscardChanges,
  apiRequest,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const [lastUploadedMeta, setLastUploadedMeta] = useState<{
    filename: string;
    size: number;
  } | null>(null);

  const canEdit = permissions.canEditWorkspaceSettings;
  const timezoneOptions = buildTimezoneOptions(draft.timezone);

  const handleLogoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setLogoUploadError(null);
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;

    if (!permissions.canUploadWorkspaceLogo) {
      setLogoUploadError('Only Workspace Owners and Admins can upload organization branding assets.');
      return;
    }

    const validation = validateLogoUploadFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!validation.valid) {
      setLogoUploadError(validation.error);
      return;
    }

    setLogoUploading(true);
    try {
      const base64Data = await readFileAsBase64(file);
      const response = await apiRequest<{
        downloadUrl?: string;
        file?: { downloadUrl?: string; originalFilename?: string; fileSize?: number };
      }>('/storage/upload?module=profile-settings', {
        method: 'POST',
        skipRefresh: true,
        body: {
          filename: validation.sanitizedFilename,
          mimeType: file.type,
          base64Data,
        },
      });

      const downloadUrl = response?.downloadUrl || response?.file?.downloadUrl || '';
      if (!downloadUrl) {
        throw new Error('Upload completed without a valid storage reference URL.');
      }

      onChangeField('logoUrl', downloadUrl);
      setLastUploadedMeta({
        filename: validation.sanitizedFilename,
        size: file.size,
      });
      onNotify(
        'info',
        'Logo uploaded to workspace storage. Click "Save Workspace Settings" to persist it on your organization profile.'
      );
    } catch (err: any) {
      const message = err?.message || 'Failed to upload workspace logo.';
      setLogoUploadError(message);
      onNotify('error', message);
    } finally {
      setLogoUploading(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving || !dirtySummary.isDirty) return;
    onRequestSave();
  };

  const renderActionFooter = () => {
    if (!canEdit) return null;
    return (
      <div className="pt-4 mt-5 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {dirtySummary.isDirty ? (
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {dirtySummary.changedFields.length} unsaved workspace setting
              {dirtySummary.changedFields.length === 1 ? '' : 's'}
            </span>
          ) : (
            <span>All workspace settings are synced with PostgreSQL.</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            disabled={!dirtySummary.isDirty || saving || logoUploading}
            onClick={onDiscardChanges}
          >
            Discard Changes
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            leftIcon={<Save className="w-3.5 h-3.5" />}
            loading={saving}
            disabled={!dirtySummary.isDirty || logoUploading}
          >
            Save Workspace Settings
          </Button>
        </div>
      </div>
    );
  };

  return (
    <form onSubmit={handleFormSubmit} className="space-y-5 min-w-0" noValidate>
      {!canEdit && permissions.workspaceEditRestrictionReason && (
        <AlertBanner tone="warning" title="Read-Only Workspace Configuration">
          {permissions.workspaceEditRestrictionReason}
        </AlertBanner>
      )}

      {activeSection === 'workspace-profile' && (
        <>
          <Card>
            <CardHeader
              title="Workspace Profile & Branding"
              subtitle="Persisted in PostgreSQL and printed on quotations, invoices, and workspace headers."
              icon={<Building2 className="w-4 h-4" />}
              actions={
                <StatusBadge tone={canEdit ? 'success' : 'neutral'}>
                  {canEdit ? 'Saved to Workspace' : 'Read-Only'}
                </StatusBadge>
              }
            />

            <div className="pt-5 space-y-5">
              {/* Organization Logo Upload (Cloudflare R2 via verified profile-settings module) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <WorkspaceLogoImage
                    src={draft.logoUrl}
                    orgId={organization.id}
                    orgName={draft.name || organization.name}
                    apiRequest={apiRequest}
                  />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      Organization Logo
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Upload PNG, JPEG, WebP, or GIF (max 10 MB). Files are magic-byte verified and stored in isolated tenant object storage.
                    </p>

                    {lastUploadedMeta && (
                      <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                        Uploaded: {lastUploadedMeta.filename} ({formatBytesCompact(lastUploadedMeta.size)})
                      </p>
                    )}

                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          onChange={handleLogoFileSelected}
                          className="sr-only"
                          aria-label="Upload workspace logo image"
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={logoUploading}
                          leftIcon={<Upload className="w-3.5 h-3.5" />}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {logoUploading ? 'Uploading Logo...' : 'Upload Logo'}
                        </Button>
                        {draft.logoUrl.trim() !== '' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                            disabled={logoUploading || saving}
                            onClick={() => {
                              onChangeField('logoUrl', '');
                              setLastUploadedMeta(null);
                              setLogoUploadError(null);
                            }}
                          >
                            Remove Logo
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {logoUploadError && <AlertBanner tone="error">{logoUploadError}</AlertBanner>}

                <Input
                  label="Logo Reference URL"
                  value={draft.logoUrl}
                  onChange={(e) => onChangeField('logoUrl', e.target.value)}
                  disabled={!canEdit || saving || logoUploading}
                  error={fieldErrors.logoUrl}
                  placeholder="Uploaded storage URL or https://cdn.example.com/logo.png"
                  description="Automatically populated after uploading, or enter a verified HTTPS image URL."
                  mono
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Organization / Workspace Name"
                  required
                  value={draft.name}
                  onChange={(e) => onChangeField('name', e.target.value)}
                  disabled={!canEdit || saving}
                  error={fieldErrors.name}
                  placeholder="Acme Enterprise Systems"
                  maxLength={100}
                />

                <Input
                  label="Industry Classification"
                  required
                  value={draft.industry}
                  onChange={(e) => onChangeField('industry', e.target.value)}
                  disabled={!canEdit || saving}
                  error={fieldErrors.industry}
                  placeholder="Enterprise SaaS & Retail"
                  maxLength={100}
                />
              </div>

              <Input
                label="Corporate Tax / GST Registration ID"
                value={draft.taxId}
                onChange={(e) => onChangeField('taxId', e.target.value)}
                disabled={!canEdit || saving}
                error={fieldErrors.taxId}
                placeholder="e.g. 27AABCN1029F1Z8 or EIN 12-3456789"
                description="Printed on tax invoices and quotations generated from this workspace."
                maxLength={80}
                mono
              />

              <Textarea
                label="Registered Business Address"
                rows={3}
                value={draft.businessAddress}
                onChange={(e) => onChangeField('businessAddress', e.target.value)}
                disabled={!canEdit || saving}
                error={fieldErrors.businessAddress}
                placeholder="One Financial Center, Tower B, Floor 18"
                description="Included on formal PDF quotations and tax invoices."
                maxLength={400}
              />

              {renderActionFooter()}
            </div>
          </Card>

          {/* Protected Read-Only Organization Identity */}
          <Card>
            <CardHeader
              title="Protected Workspace Metadata"
              subtitle="Server-owned tenant identifiers cannot be modified through workspace settings."
              icon={<Lock className="w-4 h-4" />}
            />

            <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Tenant ID</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                  #{organization.id}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Workspace Slug</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-white mt-1 truncate">
                  {organization.slug}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Subscription Tier</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-1 truncate">
                  {organization.tier}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Created</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
                  {formatSettingsTimestamp(organization.createdAt)}
                </div>
              </div>
            </div>
          </Card>
        </>
      )}

      {activeSection === 'regional-tax' && (
        <Card>
          <CardHeader
            title="Regional & Tax Configuration"
            subtitle="Controls currency formatting, operational timezone, and default invoice tax rate across the workspace."
            icon={<Globe className="w-4 h-4" />}
            actions={
              <StatusBadge tone={canEdit ? 'success' : 'neutral'}>
                {canEdit ? 'Saved to Workspace' : 'Read-Only'}
              </StatusBadge>
            }
          />

          <div className="pt-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Select
                label="Base Reporting Currency"
                required
                value={draft.currency}
                onChange={(e) => onChangeField('currency', e.target.value)}
                disabled={!canEdit || saving}
                error={fieldErrors.currency}
                description="Used by financial dashboards, orders, and invoices."
              >
                {ALLOWED_ORG_CURRENCIES.map((curr) => (
                  <option key={curr.code} value={curr.code}>
                    {curr.label}
                  </option>
                ))}
              </Select>

              <Select
                label="Operational Timezone"
                required
                value={draft.timezone}
                onChange={(e) => onChangeField('timezone', e.target.value)}
                disabled={!canEdit || saving}
                error={fieldErrors.timezone}
                description="Used as the default timezone for workspace operations."
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </Select>
            </div>

            <div className="max-w-sm">
              <Input
                label="Default GST / Tax Rate (%)"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={draft.defaultTaxRate}
                onChange={(e) => onChangeField('defaultTaxRate', e.target.value)}
                disabled={!canEdit || saving}
                error={fieldErrors.defaultTaxRate}
                description="Applied as the starting tax percentage on new quotations and invoices (0.00% – 100.00%)."
                mono
              />
            </div>

            {renderActionFooter()}
          </div>
        </Card>
      )}

      {activeSection === 'inventory-operations' && (
        <Card>
          <CardHeader
            title="Inventory & Operational Policies"
            subtitle="Server-enforced stock movement guardrails and inventory valuation strategy."
            icon={<Layers className="w-4 h-4" />}
            actions={
              <StatusBadge tone={canEdit ? 'success' : 'neutral'}>
                {canEdit ? 'Saved to Workspace' : 'Read-Only'}
              </StatusBadge>
            }
          />

          <div className="pt-5 space-y-5">
            <Select
              label="Inventory Costing Method"
              required
              value={draft.costingMethod}
              onChange={(e) => onChangeField('costingMethod', e.target.value)}
              disabled={!canEdit || saving}
              error={fieldErrors.costingMethod}
              description="Determines how unit cost is calculated across purchase receipts and stock dispatches."
            >
              {ALLOWED_COSTING_METHODS.map((method) => (
                <option key={method.value} value={method.value}>
                  {method.label}
                </option>
              ))}
            </Select>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {ALLOWED_COSTING_METHODS.map((method) => {
                const selected = draft.costingMethod === method.value;
                return (
                  <div
                    key={method.value}
                    className={`rounded-lg border p-3.5 transition-colors ${
                      selected
                        ? 'border-violet-500/60 bg-violet-500/5 dark:bg-violet-500/10'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {method.label}
                      </span>
                      {selected && <StatusBadge tone="info">Selected</StatusBadge>}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                      {method.description}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
              <Switch
                checked={draft.allowNegativeStock}
                onChange={(checked) => onChangeField('allowNegativeStock', checked)}
                disabled={!canEdit || saving}
                label="Allow Negative Stock Balances"
                description="When disabled (recommended), sales orders and dispatches cannot push SKU stock below zero."
              />
            </div>

            {renderActionFooter()}
          </div>
        </Card>
      )}
    </form>
  );
};
