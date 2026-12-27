import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { ResolvedTheme, ThemePreference } from '../../lib/theme.ts';

export interface ThemeModeSelectorProps {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onChange: (theme: ThemePreference) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  showActiveStatus?: boolean;
  className?: string;
}

export const ThemeModeSelector: React.FC<ThemeModeSelectorProps> = ({
  theme,
  resolvedTheme,
  onChange,
  ariaLabel = 'Theme preference selector',
  size = 'md',
  showActiveStatus = false,
  className = '',
}) => {
  const buttonHeight = size === 'sm' ? 'min-h-[40px] sm:min-h-[32px] px-2.5 py-1' : 'min-h-[44px] sm:min-h-[36px] px-3 py-1.5';

  const displayClass = className.includes('hidden') ? '' : 'inline-flex';

  return (
    <div className={`${displayClass} flex-wrap items-center gap-2 ${className}`.trim()}>
      <div
        role="group"
        aria-label={ariaLabel}
        className="inline-flex items-center p-1 rounded-lg bg-slate-200/75 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700"
      >
        <button
          type="button"
          onClick={() => onChange('light')}
          aria-pressed={theme === 'light'}
          aria-label="Light theme"
          title="Light theme"
          className={`${buttonHeight} rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            theme === 'light'
              ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Sun className="w-3.5 h-3.5 shrink-0" />
          <span>Light</span>
        </button>

        <button
          type="button"
          onClick={() => onChange('dark')}
          aria-pressed={theme === 'dark'}
          aria-label="Dark theme"
          title="Dark theme"
          className={`${buttonHeight} rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            theme === 'dark'
              ? 'bg-white dark:bg-slate-900 text-violet-600 dark:text-violet-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Moon className="w-3.5 h-3.5 shrink-0" />
          <span>Dark</span>
        </button>

        <button
          type="button"
          onClick={() => onChange('system')}
          aria-pressed={theme === 'system'}
          aria-label={`System theme (currently ${resolvedTheme})`}
          title={`System theme (currently ${resolvedTheme})`}
          className={`${buttonHeight} rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            theme === 'system'
              ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Monitor className="w-3.5 h-3.5 shrink-0" />
          <span>System</span>
        </button>
      </div>

      {showActiveStatus && (
        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
          {theme === 'system' ? `Auto (${resolvedTheme})` : `${theme === 'dark' ? 'Dark' : 'Light'} mode`}
        </span>
      )}
    </div>
  );
};
