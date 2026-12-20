import { cn } from '../../lib/utils.ts';
import { type ReactNode } from 'react';

export interface FieldProps {
  label?: string;
  helperText?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
}

export function Field({ label, helperText, error, children, className }: FieldProps) {
  return (
    <div className={cn('space-y-1.5', className)}>
      {label && (
        <label className="block text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
          {label}
        </label>
      )}
      {children}
      {helperText && !error && (
        <p className="text-[0.75rem] text-[var(--color-text-tertiary)]">{helperText}</p>
      )}
      {error && <p className="text-[0.75rem] text-[var(--destructive)]">{error}</p>}
    </div>
  );
}
