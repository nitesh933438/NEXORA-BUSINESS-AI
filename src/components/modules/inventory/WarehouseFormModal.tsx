import React, { useEffect, useState } from 'react';
import { Building, MapPin, Tag, UserCheck, Warehouse } from 'lucide-react';
import { WarehouseRecord } from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Select } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface WarehouseFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  warehouse?: WarehouseRecord | null;
  onSave: (payload: Record<string, any>, warehouseId?: number) => Promise<void>;
}

export const WarehouseFormModal: React.FC<WarehouseFormModalProps> = ({
  isOpen,
  onClose,
  warehouse,
  onSave,
}) => {
  const isEditing = Boolean(warehouse);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [managerName, setManagerName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [status, setStatus] = useState<'active' | 'inactive' | 'archived'>('active');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      return;
    }

    if (warehouse) {
      setCode(warehouse.code || '');
      setName(warehouse.name || '');
      setLocation(warehouse.location || '');
      setManagerName(warehouse.managerName || '');
      setIsDefault(Boolean(warehouse.isDefault));
      setStatus(warehouse.status || 'active');
    } else {
      setCode(`WH-${Math.floor(100 + Math.random() * 900)}`);
      setName('');
      setLocation('');
      setManagerName('');
      setIsDefault(false);
      setStatus('active');
    }
    setError(null);
  }, [isOpen, warehouse]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();
    const cleanLocation = location.trim();

    if (cleanName.length < 2) {
      setError('Warehouse name must be at least 2 characters.');
      return;
    }
    if (cleanLocation.length < 2) {
      setError('Warehouse location/address must be at least 2 characters.');
      return;
    }

    const payload = {
      code: cleanCode || undefined,
      name: cleanName,
      location: cleanLocation,
      managerName: managerName.trim() || null,
      isDefault,
      status,
    };

    setSubmitting(true);
    try {
      await onSave(payload, warehouse?.id);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save warehouse.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? `Edit Warehouse: ${warehouse?.name}` : 'Create New Warehouse'}
      subtitle={
        isEditing
          ? `Updating details for location ${warehouse?.code}`
          : 'Define a physical or regional storage facility for multi-location inventory'
      }
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Warehouse Code */}
          <div>
            <label htmlFor="wh-code" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Warehouse Code <span className="text-rose-500">*</span>
            </label>
            <Input
              id="wh-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. WH-BOM-01"
              required
              className="mt-1 font-mono uppercase"
            />
          </div>

          {/* Status */}
          <div>
            <label htmlFor="wh-status" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Operational Status
            </label>
            <Select
              id="wh-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'active' | 'inactive' | 'archived')}
              className="mt-1"
            >
              <option value="active">Active Facility</option>
              <option value="inactive">Inactive / Temporarily Paused</option>
              <option value="archived">Archived / Closed</option>
            </Select>
          </div>
        </div>

        {/* Warehouse Name */}
        <div>
          <label htmlFor="wh-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Facility Name <span className="text-rose-500">*</span>
          </label>
          <Input
            id="wh-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Mumbai Western Regional Hub"
            required
            className="mt-1"
          />
        </div>

        {/* Location */}
        <div>
          <label htmlFor="wh-location" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Physical Address / City / Region <span className="text-rose-500">*</span>
          </label>
          <Input
            id="wh-location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Sector 18, Vashi, Navi Mumbai, Maharashtra 400703"
            required
            className="mt-1"
          />
        </div>

        {/* Manager Name */}
        <div>
          <label htmlFor="wh-manager" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Warehouse Manager / Facility Lead
          </label>
          <Input
            id="wh-manager"
            value={managerName}
            onChange={(e) => setManagerName(e.target.value)}
            placeholder="e.g. Rajesh Sharma"
            className="mt-1"
          />
        </div>

        {/* Default Warehouse Checkbox */}
        <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
          <input
            type="checkbox"
            id="wh-default"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-800"
          />
          <label htmlFor="wh-default" className="text-xs text-slate-700 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-white">
              Set as Default Workspace Warehouse
            </span>
            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
              New products and purchase order goods receipts will automatically target this location unless another is specified.
            </p>
          </label>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={submitting}>
            {isEditing ? 'Save Warehouse' : 'Create Warehouse'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
