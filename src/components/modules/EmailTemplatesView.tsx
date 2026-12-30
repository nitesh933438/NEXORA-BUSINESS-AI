import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Code,
  Eye,
  FileText,
  Mail,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  EMAIL_TEMPLATE_CATEGORIES,
  EmailTemplateCategory,
  extractTemplateVariables,
  getDefaultEmailSampleVariables,
  interpolateSafeEmailTemplate,
  MAX_EMAIL_TEMPLATE_NAME_LENGTH,
  MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH,
  sanitizeEmailTemplateHtml,
  sanitizeEmailTemplateText,
  SUPPORTED_EMAIL_TEMPLATE_VARIABLES,
  validateEmailTemplateVariables,
} from '../../lib/emailTemplates.ts';
import { resolveMarketingPermissions } from '../../lib/marketingModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  EmptyState,
  Input,
  SearchInput,
  Select,
  StatusBadge,
} from '../ui/index.ts';

export interface EmailTemplateItem {
  id: number;
  organizationId: number;
  name: string;
  subject: string;
  bodyHtml: string;
  category: EmailTemplateCategory;
  variables?: string[];
  createdAt?: string | Date | null;
}

export interface EmailTemplatesViewProps {
  embedded?: boolean;
  onTemplatesChanged?: () => void;
}

const DEFAULT_TEMPLATE_HTML =
  '<h2>Welcome to {{organizationName}}</h2>\n<p>Hello {{name}},</p>\n<p>Your workspace for <strong>{{company}}</strong> is ready.</p>\n<p><a href="{{portalUrl}}">Open Workspace</a></p>';

function getCategoryTone(category: string): 'info' | 'success' | 'warning' | 'neutral' {
  switch (category) {
    case 'campaign':
      return 'info';
    case 'financial':
      return 'success';
    case 'security':
      return 'warning';
    default:
      return 'neutral';
  }
}

function formatTemplateDate(value: unknown): string {
  if (!value) return 'Recently';
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return 'Recently';
  return parsed.toLocaleDateString();
}

function hydrateClientTemplate(raw: any, activeOrgId: number | null): EmailTemplateItem {
  const safeName = sanitizeEmailTemplateText(raw?.name || '', MAX_EMAIL_TEMPLATE_NAME_LENGTH);
  const safeSubject = sanitizeEmailTemplateText(
    raw?.subject || '',
    MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH
  );
  const safeBody = sanitizeEmailTemplateHtml(raw?.bodyHtml || '', {
    allowVariablesInUrls: true,
  });
  const rawCategory = String(raw?.category || '').toLowerCase();
  const category: EmailTemplateCategory = (EMAIL_TEMPLATE_CATEGORIES as readonly string[]).includes(
    rawCategory
  )
    ? (rawCategory as EmailTemplateCategory)
    : 'transactional';

  return {
    id: Number(raw?.id || 0),
    organizationId: Number(raw?.organizationId ?? activeOrgId ?? 0),
    name: safeName,
    subject: safeSubject,
    bodyHtml: safeBody,
    category,
    variables: extractTemplateVariables(safeSubject, safeBody),
    createdAt: raw?.createdAt ?? null,
  };
}

export const EmailTemplatesView: React.FC<EmailTemplatesViewProps> = ({
  embedded = false,
  onTemplatesChanged,
}) => {
  const { bundle, activeOrg, effectiveRole, userProfile, apiRequest, refreshWorkspace } =
    useWorkspace();

  const permissions = useMemo(
    () =>
      resolveMarketingPermissions(bundle, effectiveRole, userProfile, {
        isSuperAdmin: userProfile?.isSuperAdmin,
      }),
    [bundle, effectiveRole, userProfile]
  );

  const initialBundledTemplates = useMemo(() => {
    if (!permissions.canView || !activeOrg?.id || !Array.isArray(bundle?.emailTemplates)) {
      return [] as EmailTemplateItem[];
    }
    return bundle.emailTemplates
      .filter((t: any) => Number(t?.organizationId) === Number(activeOrg.id))
      .map((t: any) => hydrateClientTemplate(t, activeOrg.id));
  }, [bundle?.emailTemplates, activeOrg?.id, permissions.canView]);

  const [templates, setTemplates] = useState<EmailTemplateItem[]>(initialBundledTemplates);
  const [loading, setLoading] = useState<boolean>(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(
    initialBundledTemplates[0]?.id ?? null
  );
  const [activeTab, setActiveTab] = useState<'visual' | 'code'>('visual');
  const [isCreating, setIsCreating] = useState<boolean>(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | EmailTemplateCategory>('all');

  // Form state
  const [name, setName] = useState<string>(initialBundledTemplates[0]?.name || '');
  const [subject, setSubject] = useState<string>(initialBundledTemplates[0]?.subject || '');
  const [category, setCategory] = useState<EmailTemplateCategory>(
    initialBundledTemplates[0]?.category || 'transactional'
  );
  const [bodyHtml, setBodyHtml] = useState<string>(initialBundledTemplates[0]?.bodyHtml || '');

  // Action states & feedback
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState<boolean>(false);
  const [testEmailRecipient, setTestEmailRecipient] = useState<string>(userProfile?.email || '');
  const [isSendingTestEmail, setIsSendingTestEmail] = useState<boolean>(false);
  const [confirmTestEmail, setConfirmTestEmail] = useState<boolean>(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sanitizationNotice, setSanitizationNotice] = useState<string | null>(null);

  // Sample variables state for safe preview testing
  const [sampleValues, setSampleValues] = useState<Record<string, string>>(() =>
    getDefaultEmailSampleVariables({
      organizationName: activeOrg?.name || 'Acme Workspace',
      name: userProfile?.fullName || 'Alex Morgan',
      userEmail: userProfile?.email || 'operator@nexora.example',
    })
  );
  const [serverPreviewResult, setServerPreviewResult] = useState<ReturnType<
    typeof interpolateSafeEmailTemplate
  > | null>(null);

  const saveLockRef = useRef(false);
  const deleteLockRef = useRef(false);

  useEffect(() => {
    setSampleValues((prev) => ({
      ...prev,
      organizationName: activeOrg?.name || prev.organizationName || 'Acme Workspace',
    }));
  }, [activeOrg?.name]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );

  const applyTemplateToEditor = useCallback((tpl: EmailTemplateItem) => {
    setIsCreating(false);
    setConfirmDeleteId(null);
    setSelectedTemplateId(tpl.id);
    setName(tpl.name);
    setSubject(tpl.subject);
    setCategory(tpl.category);
    setBodyHtml(tpl.bodyHtml);
    setServerPreviewResult(null);
    setSuccessMsg(null);
    setErrorMsg(null);
    setSanitizationNotice(null);
  }, []);

  const fetchTemplates = useCallback(async () => {
    if (!activeOrg?.id || !permissions.canView) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiRequest(
        `/organizations/${activeOrg.id}/email-templates?limit=100`
      );
      const list = Array.isArray(data?.templates)
        ? data.templates.map((item: any) => hydrateClientTemplate(item, activeOrg.id))
        : [];
      setTemplates(list);
      if (list.length > 0 && !isCreating) {
        const match = list.find((item: EmailTemplateItem) => item.id === selectedTemplateId) || list[0];
        setSelectedTemplateId(match.id);
        setName(match.name);
        setSubject(match.subject);
        setCategory(match.category);
        setBodyHtml(match.bodyHtml);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load email templates.');
    } finally {
      setLoading(false);
    }
  }, [activeOrg?.id, permissions.canView, apiRequest, isCreating, selectedTemplateId]);

  useEffect(() => {
    if (activeOrg?.id && permissions.canView) {
      void fetchTemplates();
    }
  }, [activeOrg?.id, permissions.canView]);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return templates.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${t.name} ${t.subject} ${t.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [templates, searchQuery, categoryFilter]);

  const variableValidation = useMemo(
    () => validateEmailTemplateVariables(subject, bodyHtml),
    [subject, bodyHtml]
  );

  const localPreviewResult = useMemo(
    () =>
      interpolateSafeEmailTemplate({
        subject,
        bodyHtml,
        variables: sampleValues,
        fallbackToSamples: true,
      }),
    [subject, bodyHtml, sampleValues]
  );

  const activePreview = serverPreviewResult ?? localPreviewResult;

  const handleNewTemplate = () => {
    if (!permissions.canCreate) return;
    setSelectedTemplateId(null);
    setIsCreating(true);
    setConfirmDeleteId(null);
    setName('');
    setSubject('Welcome to {{organizationName}}, {{name}}!');
    setCategory('transactional');
    setBodyHtml(DEFAULT_TEMPLATE_HTML);
    setServerPreviewResult(null);
    setSuccessMsg(null);
    setErrorMsg(null);
    setSanitizationNotice(null);
  };

  const handleInsertVariable = (varKey: string) => {
    if ((isCreating && !permissions.canCreate) || (!isCreating && !permissions.canEdit)) {
      return;
    }
    const token = `{{${varKey}}}`;
    setBodyHtml((prev) => (prev ? `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}` : token));
    setServerPreviewResult(null);
  };

  const handleRunServerPreview = async () => {
    if (!activeOrg?.id || !permissions.canView) return;
    setIsPreviewLoading(true);
    setErrorMsg(null);
    try {
      const endpoint =
        !isCreating && selectedTemplate
          ? `/organizations/${activeOrg.id}/email-templates/${selectedTemplate.id}/preview`
          : `/organizations/${activeOrg.id}/email-templates/preview`;
      const data = await apiRequest(endpoint, {
        method: 'POST',
        body: {
          subject,
          bodyHtml,
          variables: sampleValues,
          fallbackToSamples: true,
        },
      });
      if (data?.preview) {
        setServerPreviewResult(data.preview);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to generate safe server preview.');
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleSendTestEmail = async () => {
    if (!activeOrg?.id || !selectedTemplate || !permissions.canEdit || isSendingTestEmail) return;
    const recipient = testEmailRecipient.trim();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      setErrorMsg('Enter a valid recipient email address.');
      return;
    }
    if (!confirmTestEmail) {
      setConfirmTestEmail(true);
      return;
    }

    setConfirmTestEmail(false);
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsSendingTestEmail(true);
    try {
      const data = await apiRequest(
        `/organizations/${activeOrg.id}/email-templates/${selectedTemplate.id}/send-test`,
        { method: 'POST', body: { to: recipient } }
      );
      setSuccessMsg(`Test email accepted by ${data?.provider || 'email provider'} for ${recipient}. Message ID: ${data?.messageId || 'unavailable'}.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to send test email.');
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg?.id || saveLockRef.current) return;

    const creatingNow = isCreating || !selectedTemplate;
    if (creatingNow && !permissions.canCreate) {
      setErrorMsg('Your current workspace role cannot create email templates.');
      return;
    }
    if (!creatingNow && !permissions.canEdit) {
      setErrorMsg('Your current workspace role cannot edit email templates.');
      return;
    }

    if (!variableValidation.valid) {
      setErrorMsg(
        `Unsupported or invalid template variable(s): ${variableValidation.invalidExpressions.join(', ')}`
      );
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setSanitizationNotice(null);
    saveLockRef.current = true;
    setIsSaving(true);

    try {
      const payload = {
        name: sanitizeEmailTemplateText(name, MAX_EMAIL_TEMPLATE_NAME_LENGTH),
        subject: sanitizeEmailTemplateText(subject, MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH),
        bodyHtml,
        category,
      };

      if (creatingNow) {
        const data = await apiRequest(`/organizations/${activeOrg.id}/email-templates`, {
          method: 'POST',
          body: payload,
        });
        const saved = hydrateClientTemplate(data?.template, activeOrg.id);
        setTemplates((prev) => [saved, ...prev]);
        setSelectedTemplateId(saved.id);
        setIsCreating(false);
        setName(saved.name);
        setSubject(saved.subject);
        setCategory(saved.category);
        setBodyHtml(saved.bodyHtml);
        setServerPreviewResult(null);
        setSuccessMsg('Email template created successfully.');
        if (data?.sanitizedChanged) {
          setSanitizationNotice(
            'Unsafe HTML elements, event handlers, or disallowed URLs were removed during sanitization.'
          );
        }
      } else {
        const data = await apiRequest(
          `/organizations/${activeOrg.id}/email-templates/${selectedTemplate.id}`,
          {
            method: 'PUT',
            body: payload,
          }
        );
        const saved = hydrateClientTemplate(data?.template, activeOrg.id);
        setTemplates((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
        setSelectedTemplateId(saved.id);
        setName(saved.name);
        setSubject(saved.subject);
        setCategory(saved.category);
        setBodyHtml(saved.bodyHtml);
        setServerPreviewResult(null);
        setSuccessMsg('Email template updated successfully.');
        if (data?.sanitizedChanged) {
          setSanitizationNotice(
            'Unsafe HTML elements, event handlers, or disallowed URLs were removed during sanitization.'
          );
        }
      }

      onTemplatesChanged?.();
      void refreshWorkspace();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save email template.');
    } finally {
      saveLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async (id: number) => {
    if (!activeOrg?.id || !permissions.canDelete || deleteLockRef.current) return;
    deleteLockRef.current = true;
    setIsDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      await apiRequest(`/organizations/${activeOrg.id}/email-templates/${id}`, {
        method: 'DELETE',
      });
      const remaining = templates.filter((t) => t.id !== id);
      setTemplates(remaining);
      setConfirmDeleteId(null);
      if (selectedTemplateId === id) {
        if (remaining.length > 0) {
          applyTemplateToEditor(remaining[0]);
        } else {
          setSelectedTemplateId(null);
          setName('');
          setSubject('');
          setCategory('transactional');
          setBodyHtml('');
        }
      }
      setSuccessMsg('Email template deleted successfully.');
      onTemplatesChanged?.();
      void refreshWorkspace();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete email template.');
    } finally {
      deleteLockRef.current = false;
      setIsDeleting(false);
    }
  };

  if (!permissions.canView) {
    return (
      <Card className="max-w-2xl mx-auto my-6 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Email Templates Access Restricted
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your current workspace role ({String(effectiveRole || '').toUpperCase()}) lacks view
              permissions for Marketing &amp; Email Templates. Contact an Owner or Admin to grant
              access.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  const canModifyCurrent = isCreating ? permissions.canCreate : permissions.canEdit;
  const pendingDeleteTemplate =
    confirmDeleteId !== null ? templates.find((t) => t.id === confirmDeleteId) || null : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          {embedded ? (
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Email Templates
            </h2>
          ) : (
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Email Templates
            </h1>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Sanitized transactional, campaign, financial, and security email templates for{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {activeOrg?.name || 'this workspace'}
            </span>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void fetchTemplates()}
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          {permissions.canCreate && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleNewTemplate}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              New Template
            </Button>
          )}
        </div>
      </div>

      {/* Feedback & Inline Delete Confirmation */}
      {successMsg && (
        <AlertBanner tone="success" title="Saved">
          {successMsg}
        </AlertBanner>
      )}

      {sanitizationNotice && (
        <AlertBanner tone="warning" title="Security Sanitization Applied">
          {sanitizationNotice}
        </AlertBanner>
      )}

      {errorMsg && (
        <AlertBanner tone="error" title="Action Could Not Complete">
          {errorMsg}
        </AlertBanner>
      )}

      {pendingDeleteTemplate && permissions.canDelete && (
        <AlertBanner tone="error" title={`Delete "${pendingDeleteTemplate.name}"?`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-1">
            <span>
              This permanently removes the template from your workspace. Existing audit history is
              preserved.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteId(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={isDeleting}
                onClick={() => void handleConfirmDelete(pendingDeleteTemplate.id)}
              >
                Confirm Delete
              </Button>
            </div>
          </div>
        </AlertBanner>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Search, Filter & Template List */}
        <Card padded={false} className="lg:col-span-4 overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Workspace Templates
              </span>
              <StatusBadge tone="info">{filteredTemplates.length}</StatusBadge>
            </div>
            <SearchInput
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onClear={() => setSearchQuery('')}
              placeholder="Search name or subject..."
              aria-label="Search email templates"
            />
            <Select
              label="Category Filter"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | EmailTemplateCategory)}
            >
              <option value="all">All Categories</option>
              {EMAIL_TEMPLATE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat.charAt(0).toUpperCase() + cat.slice(1)}
                </option>
              ))}
            </Select>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto flex-1">
            {loading && templates.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading templates...</div>
            ) : filteredTemplates.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Mail className="w-5 h-5" />}
                  title="No matching templates"
                  description={
                    templates.length === 0
                      ? 'Create your first sanitized email template to reuse in campaigns and alerts.'
                      : 'Adjust your search query or category filter.'
                  }
                  action={
                    permissions.canCreate && templates.length === 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        onClick={handleNewTemplate}
                        leftIcon={<Plus className="w-3.5 h-3.5" />}
                      >
                        Create Template
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = !isCreating && selectedTemplateId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className={`p-3.5 transition-colors flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-violet-50/90 dark:bg-violet-950/30 ring-1 ring-inset ring-violet-500/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applyTemplateToEditor(tpl)}
                      className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer"
                    >
                      <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-violet-600 dark:text-violet-400 shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {tpl.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {tpl.subject}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                          <StatusBadge tone={getCategoryTone(tpl.category)}>
                            {tpl.category}
                          </StatusBadge>
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {formatTemplateDate(tpl.createdAt)}
                          </span>
                        </div>
                      </div>
                    </button>

                    {permissions.canDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(tpl.id)}
                        aria-label={`Delete ${tpl.name}`}
                        title="Delete template"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Card>

        {/* Right Column: Editor + Safe Sandboxed Preview */}
        <Card padded={false} className="lg:col-span-8 overflow-hidden flex flex-col min-h-[540px]">
          {selectedTemplate || isCreating ? (
            <form onSubmit={(e) => void handleSave(e)} className="flex flex-col flex-1">
              {/* Metadata Inputs */}
              <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 space-y-3">
                {!canModifyCurrent && (
                  <AlertBanner tone="info" title="Read-Only Access">
                    Your workspace role can view and safely preview templates, but saving changes
                    requires Marketing edit permissions.
                  </AlertBanner>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Template Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={!canModifyCurrent}
                    required
                    maxLength={MAX_EMAIL_TEMPLATE_NAME_LENGTH}
                    placeholder="e.g. Welcome Email"
                  />
                  <Select
                    label="Category"
                    value={category}
                    disabled={!canModifyCurrent}
                    onChange={(e) => setCategory(e.target.value as EmailTemplateCategory)}
                  >
                    <option value="transactional">Transactional</option>
                    <option value="campaign">Campaign</option>
                    <option value="financial">Financial</option>
                    <option value="security">Security</option>
                  </Select>
                </div>

                <Input
                  label="Email Subject Line"
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setServerPreviewResult(null);
                  }}
                  disabled={!canModifyCurrent}
                  required
                  maxLength={MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH}
                  placeholder="e.g. Welcome to {{organizationName}}, {{name}}!"
                />

                {/* Supported Variables Bar */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Supported Placeholders (click to insert into body)</span>
                    {!variableValidation.valid && (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        Unsupported expression: {variableValidation.invalidExpressions.join(', ')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SUPPORTED_EMAIL_TEMPLATE_VARIABLES.slice(0, 12).map((spec) => (
                      <button
                        key={spec.key}
                        type="button"
                        disabled={!canModifyCurrent}
                        onClick={() => handleInsertVariable(spec.key)}
                        className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-violet-500/10 hover:text-violet-700 dark:hover:text-violet-300 disabled:opacity-50 cursor-pointer transition-colors"
                        title={`${spec.label} (sample: ${spec.exampleValue})`}
                      >
                        {`{{${spec.key}}}`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Editor Mode Toolbar */}
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
                <div className="flex bg-slate-200/70 dark:bg-slate-800 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setActiveTab('visual')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      activeTab === 'visual'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Safe Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('code')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      activeTab === 'code'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Code className="w-3.5 h-3.5" />
                    <span>HTML Body</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeTab === 'visual' && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={isPreviewLoading}
                      onClick={() => void handleRunServerPreview()}
                      leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                    >
                      Verify Server Preview
                    </Button>
                  )}
                  {canModifyCurrent && (
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={isSaving}
                      leftIcon={<Save className="w-3.5 h-3.5" />}
                    >
                      {isCreating ? 'Create Template' : 'Save Changes'}
                    </Button>
                  )}
                  {!isCreating && selectedTemplate && permissions.canEdit && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="email"
                        value={testEmailRecipient}
                        onChange={(e) => setTestEmailRecipient(e.target.value)}
                        maxLength={254}
                        placeholder="Test recipient email"
                        aria-label="Test email recipient"
                        className="w-48 max-w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={isSendingTestEmail}
                        disabled={!testEmailRecipient.trim()}
                        onClick={() => void handleSendTestEmail()}
                        leftIcon={<Mail className="w-3.5 h-3.5" />}
                      >
                        Send Test Email
                      </Button>
                      {confirmTestEmail && (
                        <div className="w-full flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
                          <span>Send this test email to {testEmailRecipient.trim()}?</span>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={isSendingTestEmail}
                            onClick={() => void handleSendTestEmail()}
                          >
                            Confirm Send
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isSendingTestEmail}
                            onClick={() => setConfirmTestEmail(false)}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Editor / Sandboxed Preview Pane */}
              <div className="flex-1 p-4 sm:p-5 flex flex-col gap-4">
                {activeTab === 'code' ? (
                  <>
                    <textarea
                      value={bodyHtml}
                      onChange={(e) => {
                        setBodyHtml(e.target.value);
                        setServerPreviewResult(null);
                      }}
                      disabled={!canModifyCurrent}
                      required
                      aria-label="Email HTML Body"
                      placeholder="Enter safe email HTML body (scripts, event handlers, and unsafe URLs are stripped on save)..."
                      className="w-full flex-1 min-h-[340px] p-3 font-mono text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white resize-y focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                    />
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Allowed markup: headings, paragraphs, lists, tables, safe links (https/http/mailto),
                        and https/http images. Scripts, inline handlers, forms, SVG, and data URLs are blocked.
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col gap-3 flex-1">
                    {/* Preview Metadata Bar */}
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                            Rendered Subject:
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white break-words">
                            {activePreview.subject || '(No subject)'}
                          </span>
                        </div>
                        <StatusBadge tone="success">Sandboxed Preview</StatusBadge>
                      </div>

                      {activePreview.variablesUsed.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                          {activePreview.variablesUsed.map((varKey) => (
                            <Input
                              key={varKey}
                              label={`Sample {{${varKey}}}`}
                              value={sampleValues[varKey] ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSampleValues((prev) => ({ ...prev, [varKey]: val }));
                                setServerPreviewResult(null);
                              }}
                              placeholder={`Value for ${varKey}`}
                            />
                          ))}
                        </div>
                      )}

                      {activePreview.blockedExpressions.length > 0 && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                          Blocked unsafe expressions: {activePreview.blockedExpressions.join(', ')}
                        </div>
                      )}
                    </div>

                    {/* Locked-down empty-sandbox iframe preview */}
                    <iframe
                      title="Email template safe preview"
                      sandbox=""
                      srcDoc={activePreview.previewDocumentHtml}
                      className="w-full flex-1 min-h-[340px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
                    />
                  </div>
                )}
              </div>
            </form>
          ) : (
            <div className="flex-1 flex items-center justify-center p-10">
              <EmptyState
                icon={<Mail className="w-7 h-7" />}
                title="No Template Selected"
                description="Choose an email template from the workspace list or create a new sanitized template."
                action={
                  permissions.canCreate ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={handleNewTemplate}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      New Template
                    </Button>
                  ) : undefined
                }
              />
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
