import { cn } from '../../lib/utils.ts';
import { type ReactNode } from 'react';

export interface PageHeaderAction {
  children: ReactNode;
  variant?: 'default' | 'secondary' | 'destructive' | 'outline';
  onClick?: () => void;
  disabled?: boolean;
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: PageHeaderAction[];
  /** 紧凑模式（详情页用）：无独立 H1，返回+标题一行 */
  compact?: boolean;
  /** 紧凑模式下的返回按钮文字 */
  backLabel?: string;
  onBack?: () => void;
  /** 紧凑模式下的副标题（编码·修订·状态） */
  subtitle?: string;
  className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  compact,
  backLabel,
  onBack,
  subtitle,
  className,
}: PageHeaderProps) {
  if (compact) {
    return (
      <div className={cn('flex items-center gap-3 mb-4', className)}>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 text-xs transition-colors shrink-0"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            ‹ {backLabel ?? '返回'}
          </button>
        )}
        <span style={{ color: 'var(--color-text-tertiary)' }}>|</span>
        <div className="min-w-0">
          <div className="text-base font-semibold truncate" style={{ color: 'var(--color-text)' }}>
            {title}
          </div>
          {subtitle && (
            <div
              className="font-mono text-[11px] mt-0.5"
              style={{ color: 'var(--color-text-tertiary)' }}
            >
              {subtitle}
            </div>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          {actions?.map((action, idx) => (
            <button
              key={idx}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                action.variant === 'destructive' &&
                  'text-[var(--destructive)] border border-[var(--destructive)]/30 hover:bg-[var(--destructive-subtle,var(--color-danger-subtle))]',
                action.variant === 'secondary' &&
                  'border border-[var(--border)] text-[var(--color-text-secondary)] hover:bg-[var(--accent)]',
                (!action.variant || action.variant === 'default') &&
                  'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90',
                action.variant === 'outline' &&
                  'border border-[var(--border)] text-[var(--color-text-secondary)] hover:bg-[var(--accent)]',
              )}
            >
              {action.children}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('mb-6', className)}>
      <h1
        className="text-[clamp(1.5rem,1.2rem+2.5vw,1.875rem)] font-bold leading-tight tracking-tight"
        style={{ color: 'var(--color-text)' }}
      >
        {title}
      </h1>
      {description && (
        <p
          className="text-[0.8125rem] mt-1 truncate"
          style={{ color: 'var(--color-text-tertiary)' }}
        >
          {description}
        </p>
      )}
      {actions && actions.length > 0 && (
        <div className="flex items-center gap-2 mt-3">
          {actions.map((action, idx) => (
            <button
              key={idx}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                action.variant === 'destructive' &&
                  'bg-[var(--destructive)] text-[var(--destructive-foreground)] hover:opacity-90',
                action.variant === 'secondary' &&
                  'bg-[var(--secondary)] text-[var(--secondary-foreground)] hover:bg-[var(--color-surface-alt)]',
                (!action.variant || action.variant === 'default') &&
                  'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90',
                action.variant === 'outline' &&
                  'border border-[var(--border)] bg-[var(--background)] text-[var(--color-text-secondary)] hover:bg-[var(--accent)]',
              )}
            >
              {action.children}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
