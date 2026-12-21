import { cn } from '../../lib/utils.ts';
import { type ReactNode } from 'react';

export interface FilterItem {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}

export interface FilterBarProps {
  items: FilterItem[];
  search?: { value: string; onChange: (v: string) => void; placeholder?: string };
  count?: string | null;
  children?: ReactNode;
  className?: string;
}

export function FilterBar({ items, search, count, children, className }: FilterBarProps) {
  return (
    <div className={cn('card p-4', className)}>
      <div className="flex flex-wrap items-center gap-3">
        {search && (
          <div className="flex-1 min-w-[200px]">
            <input
              type="text"
              value={search.value}
              onChange={(e) => search.onChange(e.target.value)}
              placeholder={search.placeholder ?? '搜索...'}
              className="flex h-9 w-full rounded-md border border-[var(--input)] bg-[var(--background)] px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:border-[var(--primary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            />
          </div>
        )}
        {items.map((item, idx) => (
          <div key={item.label} className="flex items-center gap-1.5">
            {idx > 0 || search ? (
              <span className="text-[0.75rem] text-[var(--color-text-tertiary)]">|</span>
            ) : null}
            <span className="text-[0.75rem] text-[var(--color-text-secondary)] whitespace-nowrap">
              {item.label}
            </span>
            <select
              value={item.value}
              onChange={(e) => item.onChange(e.target.value)}
              className="flex h-8 rounded-md border border-[var(--input)] bg-[var(--background)] px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:border-[var(--primary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              <option value="">全部</option>
              {item.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        ))}
        {count && (
          <span className="ml-auto text-[0.75rem] text-[var(--color-text-tertiary)] font-mono tabular-nums">
            {count}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
