import { useState, Children, type ReactNode, type ReactElement } from 'react';
import { cn } from '../../lib/utils.ts';

export interface TabsProps {
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  children: ReactNode;
  className?: string;
}

type TabChild = ReactElement<{ value: string; children: ReactNode; className?: string }>;

export function Tabs({ defaultValue, value, onValueChange, children, className }: TabsProps) {
  const [internal, setInternal] = useState<string | undefined>(defaultValue);
  const current = value ?? internal;
  const set = (v: string) => {
    setInternal(v);
    onValueChange?.(v);
  };

  const tabs = (Children.toArray(children) as TabChild[]).filter(
    (c) => c && typeof c === 'object' && 'value' in c.props,
  );

  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <div className="inline-flex h-9 items-center justify-start gap-1 rounded-lg bg-[var(--muted)] p-1 text-muted-foreground">
        {tabs.map((tab) => {
          const active = tab.props.value === current;
          return (
            <button
              key={tab.props.value}
              type="button"
              onClick={() => set(tab.props.value)}
              className={cn(
                'whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-colors',
                active
                  ? 'bg-[var(--background)] text-[var(--foreground)] shadow-sm'
                  : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]',
              )}
            >
              {tab.props.children}
            </button>
          );
        })}
      </div>
      {tabs
        .filter((t) => t.props.value === current)
        .map((tab) => (
          <div key={tab.props.value}>{tab.props.children}</div>
        ))}
    </div>
  );
}
