import React, { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import {
  MarketingPermissions,
  validateSegmentDraft,
} from '../../../lib/marketingModule.ts';
import { AlertBanner, Button, Input, Modal, Textarea } from '../../ui/index.ts';

export interface CreateSegmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  permissions: MarketingPermissions;
  activeOrgId: number | null;
  apiRequest: <T = any>(path: string, options?: any) => Promise<T>;
  onCreated: (message: string) => void;
}

export const CreateSegmentModal: React.FC<CreateSegmentModalProps> = ({
  isOpen,
  onClose,
  permissions,
  activeOrgId,
  apiRequest,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [estimatedSize, setEstimatedSize] = useState('0');
  const [description, setDescription] = useState('');
  const [filtersJson, setFiltersJson] = useState('{}');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setEstimatedSize('0');
    setDescription('');
    setFiltersJson('{}');
    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(false);
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !permissions.canCreate || submitting) return;

    const validation = validateSegmentDraft({
      name,
      description,
      estimatedSize,
      filtersJson,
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
      await apiRequest(`/organizations/${activeOrgId}/segments`, {
        method: 'POST',
        body: {
          name: name.trim(),
          description: description.trim() || null,
          estimatedSize: Math.max(0, Math.floor(Number(estimatedSize) || 0)),
          filtersJson: filtersJson.trim() || '{}',
        },
      });
      onCreated(`Audience segment '${name.trim()}' created.`);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to create audience segment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Audience Segment"
      subtitle="Creates a reusable targeting segment via /segments"
      size="md"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="nx-create-segment-form"
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!permissions.canCreate}
            leftIcon={<Users className="w-3.5 h-3.5" />}
          >
            Create Segment
          </Button>
        </>
      }
    >
      <form id="nx-create-segment-form" onSubmit={handleSubmit} className="space-y-4">
        {submitError && <AlertBanner tone="error">{submitError}</AlertBanner>}

        <Input
          label="Segment Name *"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Enterprise Renewals — Q4"
          error={fieldErrors.name}
          required
        />

        <Input
          label="Estimated Audience Size"
          type="number"
          min="0"
          step="1"
          value={estimatedSize}
          onChange={(e) => setEstimatedSize(e.target.value)}
          error={fieldErrors.estimatedSize}
        />

        <Textarea
          label="Description"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe targeting criteria, customer lifecycle, or regional scope..."
          error={fieldErrors.description}
        />

        <Textarea
          label="Filter Rules (JSON)"
          rows={3}
          value={filtersJson}
          onChange={(e) => setFiltersJson(e.target.value)}
          placeholder='{"status": "active", "minLtv": 5000}'
          error={fieldErrors.filtersJson}
        />
      </form>
    </Modal>
  );
};
