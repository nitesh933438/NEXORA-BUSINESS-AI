import React, { useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import {
  CAMPAIGN_CHANNELS,
  CAMPAIGN_OBJECTIVES,
  CAMPAIGN_STATUSES,
  EnrichedSegment,
  formatCampaignStatusLabel,
  formatChannelLabel,
  formatObjectiveLabel,
  MarketingPermissions,
  validateCampaignDraft,
} from '../../../lib/marketingModule.ts';
import { AlertBanner, Button, Input, Modal, Select, Textarea } from '../../ui/index.ts';

export interface CreateCampaignModalProps {
  isOpen: boolean;
  onClose: () => void;
  segments: readonly EnrichedSegment[];
  permissions: MarketingPermissions;
  activeOrgId: number | null;
  currencyCode: string;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onCreated: (message: string) => void;
}

export const CreateCampaignModal: React.FC<CreateCampaignModalProps> = ({
  isOpen,
  onClose,
  segments,
  permissions,
  activeOrgId,
  currencyCode,
  apiRequest,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [channel, setChannel] = useState('whatsapp');
  const [status, setStatus] = useState('draft');
  const [objective, setObjective] = useState('conversion');
  const [budget, setBudget] = useState('0');
  const [scheduledAt, setScheduledAt] = useState('');
  const [segmentId, setSegmentId] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setChannel('whatsapp');
    setStatus('draft');
    setObjective('conversion');
    setBudget('0');
    setScheduledAt('');
    setSegmentId('');
    setDescription('');
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canCreate || submitting) return;

    const selectedSeg = segments.find((s) => String(s.id) === String(segmentId));
    const validation = validateCampaignDraft({
      name,
      channel,
      status,
      objective,
      budget,
      scheduledAt,
      description,
      segmentId: selectedSeg?.id ?? null,
      segmentName: selectedSeg?.name ?? '',
    });

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError('Please resolve the highlighted validation errors before saving.');
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    try {
      const metadata: Record<string, any> = {};
      if (selectedSeg) {
        metadata.segmentId = selectedSeg.id;
        metadata.segmentName = selectedSeg.name;
        metadata.segmentEstimatedSize = selectedSeg.estimatedSize;
      }

      await apiRequest(`/organizations/${activeOrgId}/campaigns`, {
        method: 'POST',
        body: {
          name: name.trim(),
          channel,
          status,
          objective: objective.trim() || null,
          budget: Math.max(0, Number(budget) || 0),
          scheduledAt: scheduledAt ? scheduledAt : null,
          description: description.trim() || null,
          metadata,
        },
      });
      onCreated(`Campaign '${name.trim()}' created.`);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to create campaign.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Marketing Campaign"
      subtitle="Creates a real campaign record in PostgreSQL via /campaigns"
      size="lg"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="nx-create-campaign-form"
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!permissions.canCreate}
            leftIcon={<Megaphone className="w-3.5 h-3.5" />}
          >
            Create Campaign
          </Button>
        </>
      }
    >
      <form id="nx-create-campaign-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        <Input
          label="Campaign Name *"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Q4 Customer Retention Outreach"
          error={fieldErrors.name}
          required
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Select
            label="Marketing Channel *"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            error={fieldErrors.channel}
          >
            {CAMPAIGN_CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {formatChannelLabel(ch)}
              </option>
            ))}
          </Select>

          <Select
            label="Lifecycle Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            error={fieldErrors.status}
          >
            {CAMPAIGN_STATUSES.map((st) => (
              <option key={st} value={st}>
                {formatCampaignStatusLabel(st)}
              </option>
            ))}
          </Select>

          <Select
            label="Primary Objective"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            error={fieldErrors.objective}
          >
            {CAMPAIGN_OBJECTIVES.map((obj) => (
              <option key={obj} value={obj}>
                {formatObjectiveLabel(obj)}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            label={`Allocated Budget (${currencyCode})`}
            type="number"
            min="0"
            step="0.01"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            error={fieldErrors.budget}
          />
          <Input
            label="Scheduled Launch Date"
            type="date"
            value={scheduledAt}
            onChange={(e) => setScheduledAt(e.target.value)}
            error={fieldErrors.scheduledAt}
          />
          <Select
            label="Target Segment (Optional)"
            value={segmentId}
            onChange={(e) => setSegmentId(e.target.value)}
          >
            <option value="">All Workspace Contacts</option>
            {segments.map((seg) => (
              <option key={seg.id} value={seg.id}>
                {seg.name} ({seg.estimatedSize.toLocaleString()})
              </option>
            ))}
          </Select>
        </div>

        <Textarea
          label="Campaign Brief / Messaging Notes"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Outline offer details, audience intent, and messaging summary..."
          error={fieldErrors.description}
        />

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Owner is automatically assigned by the server to your signed-in workspace user account.
        </p>
      </form>
    </Modal>
  );
};
