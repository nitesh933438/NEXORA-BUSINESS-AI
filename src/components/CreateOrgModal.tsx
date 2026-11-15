import React, { useState } from 'react';
import { Building2 } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { AlertBanner, Button, Input, Modal, Select } from './ui/index.ts';

interface CreateOrgModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CreateOrgModal: React.FC<CreateOrgModalProps> = ({ isOpen, onClose }) => {
  const { createOrganization } = useWorkspace();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Retail & E-Commerce');
  const [currency, setCurrency] = useState('USD');
  const [timezone, setTimezone] = useState('UTC');
  const [tier, setTier] = useState('Growth OS');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || name.trim().length < 2) {
      setError('Organization name must be at least 2 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await createOrganization({
        name: name.trim(),
        industry,
        currency,
        timezone,
        tier,
      });
      setName('');
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to create organization');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Isolated Organization Workspace"
      icon={<Building2 className="w-4 h-4" />}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <AlertBanner tone="error" onDismiss={() => setError(null)}>
            {error}
          </AlertBanner>
        )}

        <Input
          label="Organization / Business Name"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Apex Coaching Institute or Horizon Retail"
        />

        <Select
          label="Industry Vertical"
          value={industry}
          onChange={(e) => setIndustry(e.target.value)}
        >
          <option>Retail & E-Commerce</option>
          <option>Technology & SaaS</option>
          <option>Coaching Institute & EdTech</option>
          <option>Agency & Professional Services</option>
          <option>Manufacturing & Distribution</option>
        </Select>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Base Currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          >
            <option value="USD">USD ($)</option>
            <option value="INR">INR (₹)</option>
            <option value="EUR">EUR (€)</option>
            <option value="GBP">GBP (£)</option>
          </Select>

          <Select
            label="Subscription Tier"
            value={tier}
            onChange={(e) => setTier(e.target.value)}
          >
            <option value="Growth OS">Growth OS ($79/mo)</option>
            <option value="Enterprise OS">Enterprise OS ($199/mo)</option>
          </Select>
        </div>

        <Select
          label="Workspace Timezone"
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
        >
          <option value="UTC">UTC (Coordinated Universal Time)</option>
          <option value="America/New_York">America/New_York (EST/EDT)</option>
          <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
          <option value="Europe/London">Europe/London (GMT/BST)</option>
          <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
        </Select>

        <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={submitting}>
            {submitting ? 'Provisioning...' : 'Provision Workspace'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
