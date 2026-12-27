import React, { useRef, useState } from 'react';
import { Building2 } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { getLaunchLegalConfig } from '../config/launchConfig.ts';
import { AlertBanner, Button, Input, Modal, Select } from './ui/index.ts';

interface CreateOrgModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CreateOrgModal: React.FC<CreateOrgModalProps> = ({ isOpen, onClose }) => {
  const { createOrganization, userProfile } = useWorkspace();
  const launchConfig = getLaunchLegalConfig();
  const submissionKeyRef = useRef<string | null>(null);

  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Retail & E-Commerce');
  const [contactEmail, setContactEmail] = useState(userProfile?.email || '');
  const [contactPhone, setContactPhone] = useState('');
  const [businessAddress, setBusinessAddress] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [startTrial, setStartTrial] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      setError('Business name must be at least 2 characters.');
      return;
    }

    const trimmedEmail = contactEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid business contact email address.');
      return;
    }

    if (!submissionKeyRef.current) {
      submissionKeyRef.current = `org-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
    }

    setSubmitting(true);
    try {
      await createOrganization({
        name: trimmedName,
        industry,
        currency,
        timezone,
        tier: startTrial ? 'Beta Trial' : 'Free',
        contactEmail: trimmedEmail || undefined,
        contactPhone: contactPhone.trim() || undefined,
        businessAddress: businessAddress.trim() || undefined,
        startTrial,
        idempotencyKey: submissionKeyRef.current,
      });
      submissionKeyRef.current = null;
      setName('');
      setContactPhone('');
      setBusinessAddress('');
      onClose();
    } catch (err: any) {
      submissionKeyRef.current = null;
      setError(err?.message || 'Failed to create organization workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Set Up Business Organization Workspace"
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
          label="Business / Organization Name"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Apex Retail Ventures Pvt Ltd"
        />

        <Select
          label="Business Type / Industry"
          value={industry}
          onChange={(e) => setIndustry(e.target.value)}
        >
          <option value="Retail & E-Commerce">Retail &amp; E-Commerce</option>
          <option value="Technology & SaaS">Technology &amp; SaaS</option>
          <option value="Coaching Institute & EdTech">Coaching Institute &amp; EdTech</option>
          <option value="Agency & Professional Services">Agency &amp; Professional Services</option>
          <option value="Manufacturing & Distribution">Manufacturing &amp; Distribution</option>
          <option value="Healthcare & Clinics">Healthcare &amp; Clinics</option>
        </Select>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Business Contact Email"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="billing@yourcompany.com"
          />
          <Input
            label="Business Phone (Optional)"
            type="tel"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
            placeholder="+91 98765 43210"
          />
        </div>

        <Input
          label="Registered Business Address (Optional)"
          value={businessAddress}
          onChange={(e) => setBusinessAddress(e.target.value)}
          placeholder="Street address, city, state, postal code"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Base Currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          >
            <option value="INR">INR (₹)</option>
            <option value="USD">USD ($)</option>
            <option value="EUR">EUR (€)</option>
            <option value="GBP">GBP (£)</option>
          </Select>

          <Select
            label="Workspace Timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          >
            <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
            <option value="UTC">UTC (Coordinated Universal Time)</option>
            <option value="America/New_York">America/New_York (EST/EDT)</option>
            <option value="Europe/London">Europe/London (GMT/BST)</option>
            <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
          </Select>
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={startTrial}
            onChange={(e) => setStartTrial(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
          />
          <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <span className="font-semibold text-slate-900 dark:text-white">
              Start with {launchConfig.defaultTrialDays}-day Free Beta Trial
            </span>{' '}
            (no payment card required; uncheck to provision directly on the Free Starter tier).
          </span>
        </label>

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
