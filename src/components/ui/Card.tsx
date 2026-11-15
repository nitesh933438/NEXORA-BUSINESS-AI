import React from 'react';
import { BadgeTone, resolveStatusBadgeClasses } from '../../lib/uiComponents.ts';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
}

export const Card: React.FC<CardProps> = ({
  padded = true,
  className = '',
  children,
  ...rest
}) => {
  return (
    <div
      className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 min-w-0 ${
        padded ? 'p-4 sm:p-5' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

export interface CardHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const CardHeader: React.FC<CardHeaderProps> = ({
  title,
  subtitle,
  icon,
  actions,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-4 border-b border-slate-200 dark:border-slate-800 ${className}`}
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        {icon && (
          <span className="text-violet-600 dark:text-violet-400 shrink-0 mt-0.5 sm:mt-0">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
};

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  monoValue?: boolean;
  className?: string;
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  subtext,
  icon,
  badge,
  monoValue = true,
  className = '',
}) => {
  return (
    <div
      className={`nx-surface rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col justify-between min-w-0 ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
          {label}
        </span>
        {icon && <span className="shrink-0">{icon}</span>}
      </div>
      <div
        className={`text-xl sm:text-2xl font-bold text-slate-900 dark:text-white truncate ${
          monoValue ? 'font-mono tabular-nums' : 'font-display'
        }`}
      >
        {value}
      </div>
      {(subtext || badge) && (
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          {subtext && <span className="truncate">{subtext}</span>}
          {badge && <span className="shrink-0">{badge}</span>}
        </div>
      )}
    </div>
  );
};

export interface StatusBadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone = 'neutral',
  children,
  className = '',
}) => {
  return (
    <span className={`${resolveStatusBadgeClasses(tone)} ${className}`}>
      {children}
    </span>
  );
};
