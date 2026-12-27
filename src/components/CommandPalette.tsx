import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Building2, Command, Search, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { getVisibleModulesForRole, handleDialogKeyDown } from '../lib/appShell.ts';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenCreateOrg: () => void;
  onOpenQuickRecord: (entityType: string) => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onOpenCreateOrg,
  onOpenQuickRecord,
}) => {
  const {
    setActiveModule,
    workspaces,
    switchOrganization,
    toggleTheme,
    sampleMode,
    setSampleMode,
    effectiveRole,
    userProfile,
    bundle,
  } = useWorkspace();
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) onClose();
        return;
      }
      if (!isOpen) return;

      const focusableNodes = dialogRef.current
        ? Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        : [];
      handleDialogKeyDown(e, {
        isOpen: true,
        onClose,
        focusableElements: focusableNodes,
        activeElement: (document.activeElement as HTMLElement) || null,
      });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const permittedModules = getVisibleModulesForRole(
    effectiveRole,
    Boolean(userProfile?.isSuperAdmin),
    undefined,
    bundle?.permissions
  );

  const q = query.trim().toLowerCase();
  const matchedModules = permittedModules.filter(
    (m) =>
      m.title.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.number.includes(q)
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center pt-10 sm:pt-20 px-3 sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className="nx-surface relative z-10 w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xl"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search permitted modules, switch workspaces, or trigger quick actions..."
            aria-label="Search modules and actions"
            className="w-full bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-5">
          {/* Quick Workspace Actions */}
          <div>
            <div className="px-2 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
              Quick Workspace Actions
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenQuickRecord('customer');
                }}
                className="min-h-[40px] flex items-center justify-between px-3 py-2 rounded-lg text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span>+ Add Customer Record</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenQuickRecord('invoice');
                }}
                className="min-h-[40px] flex items-center justify-between px-3 py-2 rounded-lg text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span>+ Issue New Invoice</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCreateOrg();
                }}
                className="min-h-[40px] flex items-center justify-between px-3 py-2 rounded-lg text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span>+ Provision New Organization Workspace</span>
                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSampleMode(!sampleMode);
                  onClose();
                }}
                className="min-h-[40px] flex items-center justify-between px-3 py-2 rounded-lg text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span>
                  {sampleMode ? 'Disable Sample Data Preview' : 'Enable Sample Data Preview'}
                </span>
                <Command className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  toggleTheme();
                  onClose();
                }}
                className="min-h-[40px] flex items-center justify-between px-3 py-2 rounded-lg text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span>Toggle Light / Dark Theme</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
            </div>
          </div>

          {/* Multi-Tenant Workspaces */}
          {workspaces.length > 0 && (
            <div>
              <div className="px-2 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                Switch Organization Workspace
              </div>
              <div className="space-y-1">
                {workspaces.map((w) => (
                  <button
                    type="button"
                    key={w.organization.id}
                    onClick={() => {
                      switchOrganization(w.organization.id);
                      onClose();
                    }}
                    className="w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                  >
                    <span className="truncate">
                      {w.organization.name} · {w.organization.industry}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400 shrink-0">
                      {w.organization.currency} · {w.role}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Role-Permitted Platform Modules */}
          <div>
            <div className="px-2 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
              Permitted Modules ({matchedModules.length})
            </div>
            <div className="space-y-1">
              {matchedModules.map((mod) => (
                <button
                  type="button"
                  key={mod.id}
                  onClick={() => {
                    setActiveModule(mod.id);
                    onClose();
                  }}
                  className="w-full min-h-[40px] flex items-center justify-between px-3 py-2 rounded-lg text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <span className="font-mono tabular-nums text-slate-400">{mod.number}</span>
                    <span className="font-medium truncate">{mod.title}</span>
                    <span className="text-slate-400 hidden sm:inline">· {mod.category}</span>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0 ml-2">
                    {mod.phaseStatus.includes('Live') || mod.id === 'attendance' ? 'Live' : 'Blueprint'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
