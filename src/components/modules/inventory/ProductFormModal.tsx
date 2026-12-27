import React, { useEffect, useMemo, useState } from 'react';
import { Image as ImageIcon, RefreshCw, Upload, X } from 'lucide-react';
import {
  ProductRecord,
  validateProductClientPayload,
  WarehouseRecord,
} from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Select, Textarea } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';
import { ProductImage } from '../../ui/ProductImage.tsx';

interface ProductFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  product?: ProductRecord | null;
  existingProducts: ProductRecord[];
  warehouses: WarehouseRecord[];
  defaultTaxRate?: string | number;
  onSave: (payload: Record<string, any>, productId?: number) => Promise<void>;
  onUploadImage?: (file: File) => Promise<string>;
}

const COMMON_CATEGORIES = [
  'General',
  'Hardware & Devices',
  'Electronics & IoT',
  'Raw Materials',
  'Finished Goods',
  'Packaging Supplies',
  'Office & Operations',
  'Consumer Goods',
  'Services & Digital',
];

export const ProductFormModal: React.FC<ProductFormModalProps> = ({
  isOpen,
  onClose,
  product,
  existingProducts,
  warehouses,
  defaultTaxRate = '18',
  onSave,
  onUploadImage,
}) => {
  const isEditing = Boolean(product);

  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('General');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('0.00');
  const [unitPrice, setUnitPrice] = useState('0.00');
  const [taxRate, setTaxRate] = useState(String(defaultTaxRate));
  const [reorderLevel, setReorderLevel] = useState('10');
  const [initialStock, setInitialStock] = useState('0');
  const [warehouseId, setWarehouseId] = useState('');

  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const categoryOptions = useMemo(() => {
    const set = new Set(COMMON_CATEGORIES);
    existingProducts.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    if (category) set.add(category);
    return Array.from(set);
  }, [existingProducts, category]);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      return;
    }

    if (product) {
      setName(product.name || '');
      setSku(product.sku || '');
      setBarcode(product.barcode || '');
      setCategory(product.category || 'General');
      setDescription(product.description || '');
      setImageUrl(product.imageUrl || '');
      setPurchasePrice(String(product.purchasePrice || '0.00'));
      setUnitPrice(String(product.unitPrice || '0.00'));
      setTaxRate(String(product.taxRate ?? defaultTaxRate));
      setReorderLevel(String(product.reorderLevel ?? 10));
      setInitialStock(String(product.stockQuantity || 0));
      setWarehouseId('');
    } else {
      setName('');
      setSku(`SKU-${Math.floor(10000 + Math.random() * 90000)}`);
      setBarcode('');
      setCategory('General');
      setDescription('');
      setImageUrl('');
      setPurchasePrice('0.00');
      setUnitPrice('0.00');
      setTaxRate(String(defaultTaxRate));
      setReorderLevel('10');
      setInitialStock('0');
      const activeWarehouses = warehouses.filter((w) => w.status === 'active');
      const defaultWh = activeWarehouses.find((w) => w.isDefault);
      setWarehouseId(defaultWh ? String(defaultWh.id) : activeWarehouses[0] ? String(activeWarehouses[0].id) : '');
    }
    setError(null);
  }, [isOpen, product, warehouses, defaultTaxRate]);

  if (!isOpen) return null;

  const activeWarehouses = warehouses.filter((w) => w.status === 'active');
  const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

  const costNum = Math.max(0, Number(purchasePrice) || 0);
  const sellNum = Math.max(0, Number(unitPrice) || 0);
  const unitMarginPct = sellNum > 0 ? Math.round(((sellNum - costNum) / sellNum) * 100) : 0;

  const handleGenerateSku = () => {
    const prefix = category ? category.substring(0, 3).toUpperCase() : 'SKU';
    setSku(`${prefix}-${Math.floor(10000 + Math.random() * 90000)}`);
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUploadImage) return;

    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase())) {
      setError('Please select a valid raster image file (PNG, JPG, WebP, or GIF).');
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Product image size cannot exceed 5 MB.');
      e.target.value = '';
      return;
    }

    setUploadingImage(true);
    setError(null);
    try {
      const downloadUrl = await onUploadImage(file);
      setImageUrl(downloadUrl);
    } catch (err: any) {
      setError(err.message || 'Failed to upload product image to secure storage.');
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const payload: Record<string, any> = {
      name,
      sku,
      barcode,
      category,
      description,
      imageUrl,
      purchasePrice,
      unitPrice,
      taxRate,
      reorderLevel,
      ...(!isEditing
        ? {
            stockQuantity: initialStock,
            warehouseId: warehouseId ? Number(warehouseId) : null,
          }
        : {}),
    };

    const validation = validateProductClientPayload(payload, existingProducts, product?.id);
    if (!validation.valid) {
      setError(validation.error || 'Please correct product form values.');
      return;
    }

    setSubmitting(true);
    try {
      await onSave(validation.sanitized || payload, product?.id);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save product.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? `Edit Product: ${product?.name}` : 'Register New Product SKU'}
      subtitle={
        isEditing
          ? `Editing SKU ${product?.sku} in product catalog`
          : 'Define product details, commercial prices, and opening warehouse inventory'
      }
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* SKU Field with Auto-Generator */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="prod-sku" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                SKU Code <span className="text-rose-500">*</span>
              </label>
              {!isEditing && (
                <button
                  type="button"
                  onClick={handleGenerateSku}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" /> Auto-generate
                </button>
              )}
            </div>
            <Input
              id="prod-sku"
              value={sku}
              onChange={(e) => setSku(e.target.value.toUpperCase())}
              placeholder="e.g. SKU-10023"
              required
              className="mt-1 font-mono uppercase"
            />
          </div>

          {/* Barcode Field */}
          <div>
            <label htmlFor="prod-barcode" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Barcode / UPC / EAN
            </label>
            <Input
              id="prod-barcode"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="e.g. 8901234567890"
              className="mt-1"
            />
          </div>
        </div>

        {/* Product Name */}
        <div>
          <label htmlFor="prod-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Product Name <span className="text-rose-500">*</span>
          </label>
          <Input
            id="prod-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Nexora Edge Router Pro"
            required
            className="mt-1"
          />
        </div>

        {/* Category & Reorder Level */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="prod-category" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Category
            </label>
            <Select
              id="prod-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1"
            >
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="prod-reorder" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Low-Stock Alert Reorder Level (Units)
            </label>
            <Input
              id="prod-reorder"
              type="number"
              min="0"
              value={reorderLevel}
              onChange={(e) => setReorderLevel(e.target.value)}
              placeholder="10"
              className="mt-1 font-mono tabular-nums"
            />
          </div>
        </div>

        {/* Pricing & Tax */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Commercial Pricing & Taxes
            </h4>
            <span
              className={`font-mono tabular-nums text-xs font-semibold ${
                unitMarginPct < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              Gross Margin: {unitMarginPct}%
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="prod-purchase-price" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Purchase Cost (Unit) <span className="text-rose-500">*</span>
              </label>
              <Input
                id="prod-purchase-price"
                type="number"
                step="0.01"
                min="0"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                placeholder="0.00"
                required
                className="mt-1 font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="prod-unit-price" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Selling Price (Unit) <span className="text-rose-500">*</span>
              </label>
              <Input
                id="prod-unit-price"
                type="number"
                step="0.01"
                min="0"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="0.00"
                required
                className="mt-1 font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="prod-tax-rate" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Applicable Tax / GST (%)
              </label>
              <Input
                id="prod-tax-rate"
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                placeholder="18"
                className="mt-1 font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Opening Inventory for NEW Products */}
        {!isEditing && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/40">
            <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Opening Stock Allocation
            </h4>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="prod-initial-stock" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Initial Stock Quantity (Units)
                </label>
                <Input
                  id="prod-initial-stock"
                  type="number"
                  min="0"
                  value={initialStock}
                  onChange={(e) => setInitialStock(e.target.value)}
                  placeholder="0"
                  className="mt-1 font-mono tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="prod-warehouse" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Destination Warehouse
                </label>
                <Select
                  id="prod-warehouse"
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="mt-1"
                >
                  <option value="">Central / Unallocated</option>
                  {activeWarehouses.map((wh) => (
                    <option key={wh.id} value={wh.id}>
                      {wh.name} ({wh.code}) {wh.isDefault ? '· Default' : ''}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>
        )}

        {/* Product Image */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Product Image
          </label>
          <div className="mt-1.5 flex flex-col gap-3 sm:flex-row sm:items-center">
            {imageUrl ? (
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
                <ProductImage
                  src={imageUrl}
                  alt={name || 'Product Preview'}
                  className="h-full w-full object-cover"
                  fallbackClassName="flex h-full w-full items-center justify-center bg-slate-100 text-slate-400 dark:bg-slate-800"
                  iconClassName="h-6 w-6"
                />
                <button
                  type="button"
                  onClick={() => setImageUrl('')}
                  className="absolute right-0.5 top-0.5 rounded-full bg-slate-900/70 p-0.5 text-white hover:bg-slate-900"
                  aria-label="Remove image"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-slate-400 dark:border-slate-700 dark:bg-slate-800">
                <ImageIcon className="h-6 w-6" />
              </div>
            )}

            <div className="flex-1 space-y-2">
              {onUploadImage && (
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploadingImage ? 'Uploading to storage...' : 'Upload Image File'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleImageFileChange}
                    disabled={uploadingImage}
                    className="sr-only"
                  />
                </label>
              )}
              <Input
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Or paste image URL (e.g. https://...)"
                className="text-xs"
              />
            </div>
          </div>
        </div>

        {/* Description */}
        <div>
          <label htmlFor="prod-desc" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Description / Specifications
          </label>
          <Textarea
            id="prod-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Technical specifications, dimensions, notes, warranty..."
            rows={3}
            className="mt-1"
          />
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={submitting} disabled={uploadingImage}>
            {isEditing ? 'Save Product Changes' : 'Register Product SKU'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
