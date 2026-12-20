import { cn } from '../../lib/utils.ts';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface TablePaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  className?: string;
}

export function TablePagination({
  page,
  pageSize,
  total,
  onPageChange,
  className,
}: TablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const canPrev = page > 1;
  const canNext = page < totalPages;

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-4 py-3',
        className,
      )}
      style={{ borderTop: '1px solid var(--color-border)' }}
    >
      <span className="text-[0.75rem]" style={{ color: 'var(--color-text-tertiary)' }}>
        第 {page} / {totalPages} 页 · 共 {total} 条
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={!canPrev}
          onClick={() => canPrev && onPageChange(page - 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs transition-colors disabled:opacity-40"
          style={{
            borderColor: 'var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          上一页
        </button>
        <button
          type="button"
          disabled={!canNext}
          onClick={() => canNext && onPageChange(page + 1)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs transition-colors disabled:opacity-40"
          style={{
            borderColor: 'var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
        >
          下一页
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
