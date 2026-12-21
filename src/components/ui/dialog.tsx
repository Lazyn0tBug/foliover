import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../../lib/utils.ts';
import { X } from 'lucide-react';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

export function Dialog({ open, onClose, title, description, children, className }: DialogProps) {
  const [render, setRender] = useState(open);

  useEffect(() => {
    if (open) setRender(true);
    else {
      const t = setTimeout(() => setRender(false), 200);
      return () => clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!render) return null;

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4',
        open ? 'bg-black/50 backdrop-blur-sm' : 'pointer-events-none',
      )}
      onClick={onClose}
    >
      <div
        className={cn(
          'relative w-full max-w-lg rounded-xl bg-[var(--card)] text-[var(--card-foreground)] shadow-xl border border-[var(--border)]',
          open ? 'scale-100 opacity-100' : 'scale-95 opacity-0',
          'transition-all duration-200',
          className,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || description) && (
          <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] p-5">
            <div className="space-y-1">
              {title && <h2 className="text-[1.125rem] font-semibold">{title}</h2>}
              {description && (
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">{description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-[var(--color-text-tertiary)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
