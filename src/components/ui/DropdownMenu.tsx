import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { resolveNextMenuIndex } from '../../lib/uiComponents.ts';

export interface DropdownMenuItem {
  id: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface DropdownMenuProps {
  triggerLabel: React.ReactNode;
  triggerIcon?: React.ReactNode;
  items: readonly DropdownMenuItem[];
  align?: 'left' | 'right';
  ariaLabel?: string;
  className?: string;
}

export const DropdownMenu: React.FC<DropdownMenuProps> = ({
  triggerLabel,
  triggerIcon,
  items,
  align = 'right',
  ariaLabel,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleMenuKeyDown = (e: React.KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const nextIdx = resolveNextMenuIndex(items, focusedIndex, e.key);
      if (nextIdx >= 0) {
        setFocusedIndex(nextIdx);
        itemRefs.current[nextIdx]?.focus();
      }
    }
  };

  return (
    <div ref={containerRef} className={`relative inline-flex min-w-0 max-w-full text-left ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        onClick={() => {
          const nextOpen = !isOpen;
          setIsOpen(nextOpen);
          if (nextOpen) {
            const firstIdx = resolveNextMenuIndex(items, -1, 'ArrowDown');
            setFocusedIndex(firstIdx);
            window.setTimeout(() => {
              if (firstIdx >= 0) itemRefs.current[firstIdx]?.focus();
            }, 10);
          }
        }}
        className="min-h-[44px] sm:min-h-[38px] max-w-full min-w-0 px-2.5 sm:px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 sm:gap-2 transition-colors cursor-pointer"
      >
        {triggerIcon && <span className="shrink-0">{triggerIcon}</span>}
        <span className="truncate min-w-0">{triggerLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="menu"
          onKeyDown={handleMenuKeyDown}
          className={`nx-elevated nx-popover-enter absolute top-full z-50 mt-1.5 w-60 max-w-[calc(100vw-1.5rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-1.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {items.map((item, idx) => (
            <button
              key={item.id}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                item.onSelect();
                setIsOpen(false);
                triggerRef.current?.focus();
              }}
              className={`w-full min-h-[44px] sm:min-h-[36px] px-3.5 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50 ${
                item.danger
                  ? 'text-red-600 dark:text-red-400 hover:bg-red-500/10'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {item.icon && <span className="shrink-0">{item.icon}</span>}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
