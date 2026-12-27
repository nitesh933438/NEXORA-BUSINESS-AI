import React, { useId } from 'react';
import { Search, X } from 'lucide-react';
import { resolveFormFieldAria } from '../../lib/uiComponents.ts';

export interface BaseFieldProps {
  id?: string;
  label?: string;
  description?: string;
  error?: string | null;
  required?: boolean;
  containerClassName?: string;
}

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'>,
    BaseFieldProps {
  mono?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      id,
      label,
      description,
      error,
      required,
      mono = false,
      containerClassName = '',
      className = '',
      ...rest
    },
    ref
  ) => {
    const generatedId = useId();
    const aria = resolveFormFieldAria({
      id: id || generatedId,
      error,
      description,
      required,
    });

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <label
            id={aria.labelId}
            htmlFor={aria.inputId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {label}
            {required && <span className="text-red-500 ml-0.5">*</span>}
          </label>
        )}
        <input
          ref={ref}
          id={aria.inputId}
          required={required}
          aria-invalid={aria.ariaInvalid}
          aria-required={aria.ariaRequired}
          aria-describedby={aria.ariaDescribedBy}
          className={`nx-input min-h-[44px] sm:min-h-[40px] w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border ${
            aria.ariaInvalid
              ? 'border-red-500 focus:border-red-500'
              : 'border-slate-200 dark:border-slate-800 focus:border-violet-500'
          } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors ${
            mono ? 'font-mono tabular-nums' : ''
          } ${className}`}
          {...rest}
        />
        {description && (
          <p
            id={aria.descriptionId}
            className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed"
          >
            {description}
          </p>
        )}
        {error && (
          <p
            id={aria.errorId}
            role="alert"
            className="text-xs font-medium text-red-600 dark:text-red-400"
          >
            {error}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

export interface TextareaProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'>,
    BaseFieldProps {}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      id,
      label,
      description,
      error,
      required,
      containerClassName = '',
      className = '',
      ...rest
    },
    ref
  ) => {
    const generatedId = useId();
    const aria = resolveFormFieldAria({
      id: id || generatedId,
      error,
      description,
      required,
    });

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <label
            id={aria.labelId}
            htmlFor={aria.inputId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {label}
            {required && <span className="text-red-500 ml-0.5">*</span>}
          </label>
        )}
        <textarea
          ref={ref}
          id={aria.inputId}
          required={required}
          aria-invalid={aria.ariaInvalid}
          aria-required={aria.ariaRequired}
          aria-describedby={aria.ariaDescribedBy}
          className={`nx-input w-full px-3.5 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border ${
            aria.ariaInvalid
              ? 'border-red-500 focus:border-red-500'
              : 'border-slate-200 dark:border-slate-800 focus:border-violet-500'
          } text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors ${className}`}
          {...rest}
        />
        {description && (
          <p
            id={aria.descriptionId}
            className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed"
          >
            {description}
          </p>
        )}
        {error && (
          <p
            id={aria.errorId}
            role="alert"
            className="text-xs font-medium text-red-600 dark:text-red-400"
          >
            {error}
          </p>
        )}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'id'>,
    BaseFieldProps {}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      id,
      label,
      description,
      error,
      required,
      containerClassName = '',
      className = '',
      children,
      ...rest
    },
    ref
  ) => {
    const generatedId = useId();
    const aria = resolveFormFieldAria({
      id: id || generatedId,
      error,
      description,
      required,
    });

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <label
            id={aria.labelId}
            htmlFor={aria.inputId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {label}
            {required && <span className="text-red-500 ml-0.5">*</span>}
          </label>
        )}
        <select
          ref={ref}
          id={aria.inputId}
          required={required}
          aria-invalid={aria.ariaInvalid}
          aria-required={aria.ariaRequired}
          aria-describedby={aria.ariaDescribedBy}
          className={`nx-select min-h-[44px] sm:min-h-[40px] w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border ${
            aria.ariaInvalid
              ? 'border-red-500 focus:border-red-500'
              : 'border-slate-200 dark:border-slate-800 focus:border-violet-500'
          } text-slate-900 dark:text-white transition-colors cursor-pointer ${className}`}
          {...rest}
        >
          {children}
        </select>
        {description && (
          <p
            id={aria.descriptionId}
            className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed"
          >
            {description}
          </p>
        )}
        {error && (
          <p
            id={aria.errorId}
            role="alert"
            className="text-xs font-medium text-red-600 dark:text-red-400"
          >
            {error}
          </p>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {
  id?: string;
  label: string;
  description?: string;
}

export const Checkbox: React.FC<CheckboxProps> = ({
  id,
  label,
  description,
  className = '',
  ...rest
}) => {
  const generatedId = useId();
  const inputId = id || generatedId;

  return (
    <label
      htmlFor={inputId}
      className={`min-h-[44px] inline-flex items-start gap-3 py-1.5 cursor-pointer select-none ${className}`}
    >
      <input
        id={inputId}
        type="checkbox"
        className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-violet-600 focus:ring-violet-500 cursor-pointer"
        {...rest}
      />
      <span className="space-y-0.5">
        <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
          {label}
        </span>
        {description && (
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            {description}
          </span>
        )}
      </span>
    </label>
  );
};

export interface RadioProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {
  id?: string;
  label: string;
  description?: string;
}

export const Radio: React.FC<RadioProps> = ({
  id,
  label,
  description,
  className = '',
  ...rest
}) => {
  const generatedId = useId();
  const inputId = id || generatedId;

  return (
    <label
      htmlFor={inputId}
      className={`min-h-[44px] inline-flex items-start gap-3 py-1.5 cursor-pointer select-none ${className}`}
    >
      <input
        id={inputId}
        type="radio"
        className="mt-0.5 w-4 h-4 border-slate-300 dark:border-slate-700 text-violet-600 focus:ring-violet-500 cursor-pointer"
        {...rest}
      />
      <span className="space-y-0.5">
        <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
          {label}
        </span>
        {description && (
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            {description}
          </span>
        )}
      </span>
    </label>
  );
};

export interface SwitchProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

export const Switch: React.FC<SwitchProps> = ({
  id,
  checked,
  onChange,
  label,
  description,
  disabled = false,
}) => {
  const generatedId = useId();
  const switchId = id || generatedId;

  return (
    <div className="min-h-[44px] flex items-center justify-between gap-4 py-1.5">
      <div className="min-w-0">
        <label
          htmlFor={switchId}
          className="block text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
        >
          {label}
        </label>
        {description && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {description}
          </p>
        )}
      </div>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
          checked
            ? 'bg-violet-600'
            : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
};

export interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {
  id?: string;
  label?: string;
  onClear?: () => void;
  shortcutHint?: string;
  containerClassName?: string;
}

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      id,
      label,
      value,
      onClear,
      shortcutHint,
      containerClassName = '',
      className = '',
      placeholder = 'Search records...',
      ...rest
    },
    ref
  ) => {
    const generatedId = useId();
    const inputId = id || generatedId;
    const hasValue = value !== undefined && value !== null && String(value).length > 0;

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <label
            htmlFor={inputId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center w-full">
          <Search
            className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 pointer-events-none shrink-0"
            aria-hidden="true"
          />
          <input
            ref={ref}
            id={inputId}
            type="search"
            value={value}
            placeholder={placeholder}
            aria-label={rest['aria-label'] || label || placeholder}
            className={`nx-input min-h-[44px] sm:min-h-[40px] w-full pl-9 ${
              hasValue && onClear ? 'pr-9' : shortcutHint ? 'pr-14' : 'pr-3.5'
            } py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-violet-500 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors ${className}`}
            {...rest}
          />
          {hasValue && onClear ? (
            <button
              type="button"
              onClick={onClear}
              aria-label="Clear search"
              title="Clear search"
              className="absolute right-1.5 w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : shortcutHint ? (
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-500 dark:text-slate-400 bg-slate-200/70 dark:bg-slate-800 rounded border border-slate-300/60 dark:border-slate-700 absolute right-2.5 pointer-events-none">
              {shortcutHint}
            </kbd>
          ) : null}
        </div>
      </div>
    );
  }
);

SearchInput.displayName = 'SearchInput';

