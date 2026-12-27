import React, { useState } from 'react';
import { Eye, Layers, Lock, Pencil, Plus } from 'lucide-react';
import type { SaaSPlan } from '../../../types/billing.ts';
import {
  ALLOWED_PLAN_CURRENCIES,
  buildEmptyPlanDraft,
  buildPlanDraftFromExisting,
  buildPlanUpsertPayload,
  formatAdminCurrency,
  PlanDraft,
  PlanDraftErrors,
  SUPER_ADMIN_CAPABILITIES,
  validatePlanDraft,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Drawer,
  EmptyState,
  Input,
  Modal,
  Select,
  SkeletonLoader,
  StatusBadge,
  Switch,
  Textarea,
} from '../../ui/index.ts';

export interface SuperAdminPlansPanelProps {
  plans: SaaSPlan[];
  loading: boolean;
  onSavePlan: (payload: ReturnType<typeof buildPlanUpsertPayload>) => Promise<void>;
}

export const SuperAdminPlansPanel: React.FC<SuperAdminPlansPanelProps> = ({
  plans,
  loading,
  onSavePlan,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<SaaSPlan | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<PlanDraft>(() => buildEmptyPlanDraft());
  const [errors, setErrors] = useState<PlanDraftErrors>({});
  const [previewStep, setPreviewStep] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const openCreateModal = () => {
    setDraft(buildEmptyPlanDraft());
    setErrors({});
    setPreviewStep(false);
    setEditorOpen(true);
  };

  const openEditModal = (plan: SaaSPlan) => {
    setDraft(buildPlanDraftFromExisting(plan));
    setErrors({});
    setPreviewStep(false);
    setEditorOpen(true);
  };

  const handleDraftField = <K extends keyof PlanDraft>(key: K, value: PlanDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleProceedToPreview = (e: React.FormEvent) => {
    e.preventDefault();
    const res = validatePlanDraft(draft, plans);
    if (!res.valid) {
      setErrors(res.errors);
      return;
    }
    setErrors({});
    setPreviewStep(true);
  };

  const handleConfirmUpsert = async () => {
    if (saving) return;
    const res = validatePlanDraft(draft, plans);
    if (!res.valid) {
      setErrors(res.errors);
      setPreviewStep(false);
      setConfirmSaveOpen(false);
      return;
    }

    setSaving(true);
    try {
      await onSavePlan(buildPlanUpsertPayload(draft));
      setConfirmSaveOpen(false);
      setEditorOpen(false);
      setPreviewStep(false);
    } finally {
      setSaving(false);
    }
  };

  if (loading && plans.length === 0) {
    return <SkeletonLoader rows={5} />;
  }

  return (
    <div className="space-y-5 min-w-0">
      <Card>
        <CardHeader
          title="SaaS Plans & Pricing Catalog"
          subtitle="Backed by GET /api/super-admin/billing/analytics and POST /api/super-admin/plans."
          icon={<Layers className="w-4 h-4" />}
          actions={
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={openCreateModal}
            >
              Create Plan
            </Button>
          }
        />

        <div className="pt-4">
          <AlertBanner tone="info" title="Plan Lifecycle Capabilities">
            {SUPER_ADMIN_CAPABILITIES.unsupported.deletePlan} To retire a plan, toggle{' '}
            <strong>Active</strong> or <strong>Public</strong> off via Edit.
          </AlertBanner>
        </div>

        <div className="mt-4">
          {plans.length === 0 ? (
            <EmptyState
              icon={<Layers className="w-5 h-5" />}
              title="No SaaS Plans Loaded"
              description="No plan definitions were returned from /api/super-admin/billing/analytics."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {plans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-4 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                            {plan.name}
                          </h4>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            ({plan.key})
                          </span>
                        </div>
                        {plan.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {plan.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <StatusBadge tone={plan.isActive ? 'success' : 'neutral'}>
                          {plan.isActive ? 'Active' : 'Inactive'}
                        </StatusBadge>
                        {!plan.isPublic && <StatusBadge tone="warning">Private</StatusBadge>}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums pt-1">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5">
                        <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                          Monthly Price
                        </div>
                        <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                          {formatAdminCurrency(plan.monthlyPrice, plan.currency)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5">
                        <div className="font-sans text-[10px] text-slate-500 dark:text-slate-400">
                          Annual Price
                        </div>
                        <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                          {formatAdminCurrency(plan.annualPrice, plan.currency)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <div>Seats: {plan.maxUsers}</div>
                      <div>Trial: {plan.trialDays}d</div>
                      <div>AI: {plan.aiRequestsQuota}/mo</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      v{plan.version ?? 1} · Sort #{plan.sortOrder}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                        onClick={() => setSelectedPlan(plan)}
                      >
                        Details
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Pencil className="w-3.5 h-3.5" />}
                        onClick={() => openEditModal(plan)}
                      >
                        Edit
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* Plan Details Drawer */}
      <Drawer
        isOpen={selectedPlan !== null}
        onClose={() => setSelectedPlan(null)}
        ariaLabel="SaaS plan details"
        eyebrow={selectedPlan ? `PLAN KEY: ${selectedPlan.key.toUpperCase()}` : undefined}
        title={selectedPlan?.name || 'Plan Details'}
        badge={
          selectedPlan ? (
            <StatusBadge tone={selectedPlan.isActive ? 'success' : 'neutral'}>
              {selectedPlan.isActive ? 'Active' : 'Inactive'}
            </StatusBadge>
          ) : undefined
        }
        size="md"
      >
        {selectedPlan && (
          <div className="space-y-4 text-xs">
            {selectedPlan.description && (
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {selectedPlan.description}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Monthly</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatAdminCurrency(selectedPlan.monthlyPrice, selectedPlan.currency)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Annual</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatAdminCurrency(selectedPlan.annualPrice, selectedPlan.currency)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Max Users</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPlan.maxUsers}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Trial Days</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPlan.trialDays}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">AI Requests / mo</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPlan.aiRequestsQuota.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">AI Tokens / mo</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPlan.aiTokensQuota.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">WhatsApp Messages</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPlan.whatsappMessagesQuota.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Storage Quota</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedPlan.storageMbQuota.toLocaleString()} MB
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                Included Feature Flags ({selectedPlan.features.length})
              </div>
              {selectedPlan.features.length === 0 ? (
                <p className="text-slate-500">No explicit feature tags configured.</p>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {selectedPlan.features.map((feat, idx) => (
                    <li key={`${selectedPlan.id}-f-${idx}`}>{feat}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 flex items-center gap-2 text-[11px] text-slate-500">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Plan deletion is unsupported; deactivate the plan via Edit if needed.</span>
            </div>
          </div>
        )}
      </Drawer>

      {/* Create / Update Plan Modal with Preview Step */}
      <Modal
        isOpen={editorOpen}
        onClose={() => !saving && setEditorOpen(false)}
        title={
          previewStep
            ? `Review Plan Before ${draft.id ? 'Updating' : 'Creating'}`
            : draft.id
              ? `Edit SaaS Plan: ${draft.name}`
              : 'Create SaaS Plan'
        }
        subtitle="Persists directly via POST /api/super-admin/plans after validation and confirmation."
        size="lg"
        footer={
          previewStep ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPreviewStep(false)}
                disabled={saving}
              >
                Back to Form
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setConfirmSaveOpen(true)}
                disabled={saving}
              >
                Confirm &amp; Publish Plan
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="super-admin-plan-editor-form" variant="primary" size="sm">
                Preview Changes
              </Button>
            </>
          )
        }
      >
        {previewStep ? (
          <div className="space-y-4 text-xs">
            <AlertBanner tone="warning" title="Production Pricing Impact">
              Publishing this plan updates the live SaaS plan catalog in PostgreSQL immediately.
              Verify all pricing, quotas, and visibility flags carefully before confirming.
            </AlertBanner>
            <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Plan Key &amp; Name</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {draft.key.trim().toLowerCase()} · {draft.name.trim()}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Pricing</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {formatAdminCurrency(draft.monthlyPrice, draft.currency)}/mo ·{' '}
                  {formatAdminCurrency(draft.annualPrice, draft.currency)}/yr
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Trial &amp; Seats</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {draft.trialDays} trial days · {draft.maxUsers} max users
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-sans text-[11px] text-slate-500">Visibility</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {draft.isActive ? 'Active' : 'Inactive'} · {draft.isPublic ? 'Public' : 'Private'}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <form
            id="super-admin-plan-editor-form"
            onSubmit={handleProceedToPreview}
            className="space-y-4"
            noValidate
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Input
                label="Plan Key"
                required
                value={draft.key}
                disabled={Boolean(draft.id)}
                onChange={(e) => handleDraftField('key', e.target.value)}
                error={errors.key}
                placeholder="e.g. growth_plus"
                mono
              />
              <Input
                label="Plan Display Name"
                required
                value={draft.name}
                onChange={(e) => handleDraftField('name', e.target.value)}
                error={errors.name}
                placeholder="e.g. Growth Plus"
              />
            </div>

            <Textarea
              label="Description"
              rows={2}
              value={draft.description}
              onChange={(e) => handleDraftField('description', e.target.value)}
              error={errors.description}
              placeholder="Summary shown on pricing cards"
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <Input
                label="Monthly Price"
                type="number"
                min="0"
                step="0.01"
                required
                value={draft.monthlyPrice}
                onChange={(e) => handleDraftField('monthlyPrice', e.target.value)}
                error={errors.monthlyPrice}
                mono
              />
              <Input
                label="Annual Price"
                type="number"
                min="0"
                step="0.01"
                required
                value={draft.annualPrice}
                onChange={(e) => handleDraftField('annualPrice', e.target.value)}
                error={errors.annualPrice}
                mono
              />
              <Select
                label="Currency"
                value={draft.currency}
                onChange={(e) => handleDraftField('currency', e.target.value)}
                error={errors.currency}
              >
                {ALLOWED_PLAN_CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Input
                label="Trial Days"
                type="number"
                min="0"
                max="365"
                value={draft.trialDays}
                onChange={(e) => handleDraftField('trialDays', e.target.value)}
                error={errors.trialDays}
                mono
              />
              <Input
                label="Max Users"
                type="number"
                min="1"
                value={draft.maxUsers}
                onChange={(e) => handleDraftField('maxUsers', e.target.value)}
                error={errors.maxUsers}
                mono
              />
              <Input
                label="AI Requests"
                type="number"
                min="0"
                value={draft.aiRequestsQuota}
                onChange={(e) => handleDraftField('aiRequestsQuota', e.target.value)}
                error={errors.aiRequestsQuota}
                mono
              />
              <Input
                label="Storage (MB)"
                type="number"
                min="0"
                value={draft.storageMbQuota}
                onChange={(e) => handleDraftField('storageMbQuota', e.target.value)}
                error={errors.storageMbQuota}
                mono
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="WhatsApp Quota"
                type="number"
                min="0"
                value={draft.whatsappMessagesQuota}
                onChange={(e) => handleDraftField('whatsappMessagesQuota', e.target.value)}
                error={errors.whatsappMessagesQuota}
                mono
              />
              <Input
                label="Automation Quota"
                type="number"
                min="0"
                value={draft.automationExecutionsQuota}
                onChange={(e) => handleDraftField('automationExecutionsQuota', e.target.value)}
                error={errors.automationExecutionsQuota}
                mono
              />
              <Input
                label="Campaigns Quota"
                type="number"
                min="0"
                value={draft.campaignsQuota}
                onChange={(e) => handleDraftField('campaignsQuota', e.target.value)}
                error={errors.campaignsQuota}
                mono
              />
            </div>

            <Textarea
              label="Feature List (one per line)"
              rows={3}
              value={draft.featuresText}
              onChange={(e) => handleDraftField('featuresText', e.target.value)}
              placeholder="Priority support&#10;Automated workflows&#10;Custom billing exports"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <Switch
                checked={draft.isActive}
                onChange={(val) => handleDraftField('isActive', val)}
                label="Plan Active"
                description="Allow workspaces to remain on or subscribe to this plan."
              />
              <Switch
                checked={draft.isPublic}
                onChange={(val) => handleDraftField('isPublic', val)}
                label="Publicly Visible"
                description="Display in public self-serve upgrade catalogs."
              />
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={confirmSaveOpen}
        onClose={() => !saving && setConfirmSaveOpen(false)}
        onConfirm={() => void handleConfirmUpsert()}
        title={draft.id ? 'Confirm Plan Update?' : 'Confirm New SaaS Plan?'}
        description={`This writes plan "${draft.name.trim()}" (${draft.key.trim().toLowerCase()}) to PostgreSQL via POST /api/super-admin/plans.`}
        confirmLabel={draft.id ? 'Update Plan' : 'Create Plan'}
        cancelLabel="Review Again"
        loading={saving}
      />
    </div>
  );
};
