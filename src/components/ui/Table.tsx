import React from 'react';
import { ChevronLeft, ChevronRight, AlertCircle, Inbox } from 'lucide-react';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { Button } from './Button.tsx';

export interface TableColumn<T> {
  key: string;
  header: React.ReactNode;
  align?: 'left' | 'right' | 'center';
  mono?: boolean;
  className?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export interface ResponsiveTableProps<T> {
  columns: TableColumn<T>[];
  data: T[];
  rowKey: (row: T, index: number) => string | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  caption?: string;
  className?: string;
}

export function ResponsiveTable<T>({
  columns,
  data,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'There are no records matching the current view or filter criteria.',
  emptyAction,
  caption,
  className = '',
}: ResponsiveTableProps<T>): React.ReactElement {
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3 ${className}`}
      >
        <div className="h-4 w-1/3 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-10 w-full rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
        <div className="h-10 w-full rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
        <div className="h-10 w-full rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-red-500/30 p-6 text-center space-y-3 ${className}`}
      >
        <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
        <div className="text-sm font-semibold text-slate-900 dark:text-white">
          Unable to load table records
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          {error}
        </p>
        {onRetry && (
          <div className="pt-1">
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry Loading
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div
        className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3 ${className}`}
      >
        <Inbox className="w-8 h-8 text-slate-400 dark:text-slate-500 mx-auto" />
        <div className="text-sm font-semibold text-slate-900 dark:text-white">
          {emptyTitle}
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          {emptyDescription}
        </p>
        {emptyAction && <div className="pt-2 flex justify-center">{emptyAction}</div>}
      </div>
    );
  }

  return (
    <div
      className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden ${className}`}
    >
      <div className="overflow-x-auto w-full">
        <table className="w-full text-left border-collapse">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={`py-3 px-4 whitespace-nowrap ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  } ${col.className || ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {data.map((row, idx) => (
              <tr
                key={rowKey(row, idx)}
                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`py-3 px-4 text-slate-700 dark:text-slate-200 ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                    } ${col.mono ? 'font-mono tabular-nums' : ''} ${col.className || ''}`}
                  >
                    {col.render(row, idx)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface TableContainerProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Wraps any standard <table> in a theme-aware, horizontally scrollable container
 * so critical business columns are never silently hidden or clipped on narrow screens.
 */
export const TableContainer: React.FC<TableContainerProps> = ({
  children,
  className = '',
}) => {
  return (
    <div
      className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden ${className}`}
    >
      <div className="overflow-x-auto w-full">{children}</div>
    </div>
  );
};

export interface TablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  className?: string;
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  className = '',
}) => {
  const state = computePaginationState({ totalItems, currentPage, pageSize });

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 text-xs text-slate-600 dark:text-slate-400 ${className}`}
    >
      <div className="font-mono tabular-nums">
        Showing <span className="font-semibold text-slate-900 dark:text-white">{state.visibleRangeLabel}</span>
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!state.hasPrev}
          onClick={() => onPageChange(state.currentPage - 1)}
          leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
          aria-label="Previous page"
        >
          Prev
        </Button>
        <span className="px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
          Page {state.currentPage} / {state.totalPages}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={!state.hasNext}
          onClick={() => onPageChange(state.currentPage + 1)}
          rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
          aria-label="Next page"
        >
          Next
        </Button>
      </div>
    </div>
  );
};
