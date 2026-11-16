import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Calendar,
  Download,
  Filter,
  History,
  Lock,
  Package,
  Search,
  SlidersHorizontal,
  Unlock,
  Warehouse,
  X,
} from 'lucide-react';
import {
  filterAndSortTransactions,
  InventoryTransactionRecord,
  ProductRecord,
  WarehouseRecord,
} from '../../../lib/inventoryModule.ts';
import { Button } from '../../ui/Button.tsx';
import { Input, Select } from '../../ui/FormControls.tsx';
import { TablePagination } from '../../ui/Table.tsx';
import { EmptyState } from '../../ui/Feedback.tsx';
import { StatusBadge } from '../../ui/Card.tsx';

interface StockMovementsTabProps {
  transactions: InventoryTransactionRecord[];
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  formatCurrency: (amount: number | string) => string;
  onExportCsv: () => void;
  onOpenAdjustmentModal: () => void;
  canCreateAdjustment?: boolean;
}

export const StockMovementsTab: React.FC<StockMovementsTabProps> = ({
  transactions,
  products,
  warehouses,
  formatCurrency,
  onExportCsv,
  onOpenAdjustmentModal,
  canCreateAdjustment = false,
}) => {
  const [search, setSearch] = useState('');
  const [type, setType] = useState<
    'all' | 'in' | 'out' | 'adjustment' | 'transfer' | 'reserve' | 'release_reserve'
  >('all');
  const [productId, setProductId] = useState('all');
  const [warehouseId, setWarehouseId] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const warehouseMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w])), [warehouses]);

  const { filtered, totalCount, totalPages, currentPage } = useMemo(() => {
    return filterAndSortTransactions(transactions, products, warehouses, {
      searchQuery: search,
      type,
      productId,
      warehouseId,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      page,
      pageSize,
    });
  }, [transactions, products, warehouses, search, type, productId, warehouseId, startDate, endDate, page]);

  return (
    <div className="space-y-4">
      {/* Search & Actions Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 z-10" />
          <Input
            placeholder="Search movement history by product, SKU, reason, reference, actor..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-9 w-full"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {canCreateAdjustment && (
            <Button
              variant="primary"
              size="sm"
              onClick={onOpenAdjustmentModal}
              leftIcon={<SlidersHorizontal className="h-4 w-4" />}
            >
              Adjust Stock
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onExportCsv}
            disabled={transactions.length === 0}
            leftIcon={<Download className="h-4 w-4" />}
          >
            Export Ledger
          </Button>
        </div>
      </div>

      {/* Filter Strip */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60">
        {/* Type Filter */}
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-slate-500">Type:</span>
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value as any);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">All Movements</option>
            <option value="in">Stock In (+)</option>
            <option value="out">Stock Out (-)</option>
            <option value="adjustment">Adjustments</option>
            <option value="transfer">Transfers</option>
            <option value="reserve">Reservations</option>
            <option value="release_reserve">Released Reservations</option>
          </select>
        </div>

        {/* Product Filter */}
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-slate-500">Product:</span>
          <select
            value={productId}
            onChange={(e) => {
              setProductId(e.target.value);
              setPage(1);
            }}
            className="max-w-[200px] truncate rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">All Products</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} — {p.name}
              </option>
            ))}
          </select>
        </div>

        {/* Warehouse Filter */}
        {warehouses.length > 0 && (
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-500">Warehouse:</span>
            <select
              value={warehouseId}
              onChange={(e) => {
                setWarehouseId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="all">All Warehouses</option>
              {warehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name} ({wh.code})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" />

        {/* Date Range Inputs */}
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-slate-500">From:</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          />
          <span className="font-medium text-slate-500">To:</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          />
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setStartDate('');
                setEndDate('');
                setPage(1);
              }}
              className="text-xs text-indigo-600 hover:underline"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Movements Content */}
      {filtered.length === 0 ? (
        <EmptyState
          title="No stock movements match your filters"
          description={
            search || type !== 'all' || productId !== 'all'
              ? 'Try widening your date range or clearing your search filters.'
              : 'No stock movements recorded in the immutable transaction ledger yet.'
          }
          action={
            canCreateAdjustment ? (
              <Button variant="primary" size="sm" onClick={onOpenAdjustmentModal}>
                Record First Stock Movement
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Desktop Table View (>= 768px) */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:block dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Stock Movement Transactions Ledger</caption>
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-3.5">
                      Movement & Date
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Product SKU & Name
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Warehouse Route
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Units Delta
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Unit Cost
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Reason & Reference
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Authorized By
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((tx) => {
                    const prod = productMap.get(tx.productId);
                    const fromWh = tx.warehouseId ? warehouseMap.get(tx.warehouseId) : null;
                    const toWh = tx.toWarehouseId ? warehouseMap.get(tx.toWarehouseId) : null;

                    const isPositive = tx.type === 'in' || tx.type === 'release_reserve';
                    const isNegative = tx.type === 'out' || tx.type === 'reserve';

                    return (
                      <tr
                        key={tx.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        {/* Type & Timestamp */}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <div
                              className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold ${
                                isPositive
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                                  : isNegative
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-400'
                                  : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-400'
                              }`}
                            >
                              {isPositive ? (
                                <ArrowDownRight className="h-4 w-4" />
                              ) : isNegative ? (
                                <ArrowUpRight className="h-4 w-4" />
                              ) : (
                                <SlidersHorizontal className="h-3.5 w-3.5" />
                              )}
                            </div>
                            <div>
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {tx.type.toUpperCase()}
                              </span>
                              <span className="block text-xs text-slate-400">
                                {new Date(tx.createdAt).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Product SKU & Name */}
                        <td className="px-4 py-3.5">
                          <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                            {prod?.sku || `PROD-#${tx.productId}`}
                          </span>
                          <span className="block font-medium text-slate-900 dark:text-white">
                            {prod?.name || 'Unknown SKU'}
                          </span>
                        </td>

                        {/* Warehouse Location Route */}
                        <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                          {tx.type === 'transfer' ? (
                            <div className="flex items-center gap-1.5 font-medium">
                              <span>{fromWh?.code || 'WH-?'}</span>
                              <ArrowLeftRight className="h-3 w-3 text-slate-400" />
                              <span className="text-indigo-600 dark:text-indigo-400">
                                {toWh?.code || 'WH-?'}
                              </span>
                            </div>
                          ) : fromWh ? (
                            <span>
                              {fromWh.name} ({fromWh.code})
                            </span>
                          ) : (
                            <span className="text-slate-400">Central / Centralized</span>
                          )}
                        </td>

                        {/* Units Delta */}
                        <td className="px-4 py-3.5 text-right">
                          <span
                            className={`font-bold ${
                              isPositive
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isNegative
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {isPositive
                              ? `+${tx.quantity}`
                              : isNegative
                              ? `-${tx.quantity}`
                              : tx.quantity}{' '}
                            units
                          </span>
                        </td>

                        {/* Unit Cost */}
                        <td className="px-4 py-3.5 text-right text-xs text-slate-600 dark:text-slate-400">
                          {formatCurrency(Number(tx.unitCost) || 0)}
                        </td>

                        {/* Reason & Reference */}
                        <td className="max-w-xs truncate px-4 py-3.5 text-xs">
                          <p className="font-medium text-slate-800 dark:text-slate-200">
                            {tx.reason || 'Manual Adjustment'}
                          </p>
                          {(tx.referenceType || tx.referenceId) && (
                            <span className="text-slate-400">
                              {tx.referenceType} #{tx.referenceId}
                            </span>
                          )}
                        </td>

                        {/* Actor Email */}
                        <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                          {tx.actorEmail || 'System'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card View (< 768px) */}
          <div className="space-y-3 md:hidden">
            {filtered.map((tx) => {
              const prod = productMap.get(tx.productId);
              const fromWh = tx.warehouseId ? warehouseMap.get(tx.warehouseId) : null;
              const toWh = tx.toWarehouseId ? warehouseMap.get(tx.toWarehouseId) : null;

              const isPositive = tx.type === 'in' || tx.type === 'release_reserve';
              const isNegative = tx.type === 'out' || tx.type === 'reserve';

              return (
                <div
                  key={tx.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                        {prod?.sku || `PROD-#${tx.productId}`}
                      </span>
                      <h4 className="font-semibold text-slate-900 dark:text-white">
                        {prod?.name || 'Unknown Product'}
                      </h4>
                    </div>

                    <span
                      className={`text-sm font-bold ${
                        isPositive
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isNegative
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {isPositive ? `+${tx.quantity}` : isNegative ? `-${tx.quantity}` : tx.quantity} units
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                    {tx.reason || 'Stock Movement'}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-400 dark:border-slate-800">
                    <span>{new Date(tx.createdAt).toLocaleDateString()}</span>
                    <span>
                      {tx.type === 'transfer'
                        ? `${fromWh?.code || 'WH'} → ${toWh?.code || 'WH'}`
                        : fromWh?.name || 'Central'}
                    </span>
                    <span>By: {tx.actorEmail?.split('@')[0] || 'System'}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Table Pagination */}
          <TablePagination
            currentPage={currentPage}
            totalItems={totalCount}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
};
