import type { ReactNode } from 'react';
import { StatusBadge } from './StatusBadge.tsx';

export interface FlowBlockerItem {
  code: string;
  label: string;
  actionHint?: string;
  onAction?: () => void;
}

/** 流程进展总览条：清晰呈现前置依据、当前进展、待处理阻塞项与完成后流转。 */
export function FlowSummaryBar({
  predecessor,
  progress,
  blockers,
  downstream,
}: {
  predecessor: ReactNode;
  progress: ReactNode;
  blockers: FlowBlockerItem[];
  downstream: ReactNode;
}) {
  return (
    <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
      <div className="p-3.5 border-b lg:border-b-0 lg:border-r border-slate-200 space-y-1">
        <div className="text-[11px] font-semibold text-slate-400">前置依据</div>
        <div className="text-xs text-slate-700">{predecessor}</div>
      </div>

      <div className="p-3.5 border-b lg:border-b-0 lg:border-r border-slate-200 space-y-1">
        <div className="text-[11px] font-semibold text-slate-400">当前进展</div>
        <div className="text-xs font-medium text-slate-900">{progress}</div>
      </div>

      <div
        className={`p-3.5 border-b md:border-b-0 lg:border-r border-slate-200 space-y-1.5 ${
          blockers.length > 0 ? 'bg-amber-50/40' : ''
        }`}
      >
        <div className="text-[11px] font-semibold text-slate-400">待处理 ({blockers.length})</div>
        {blockers.length === 0 ? (
          <StatusBadge tone="success">当前已就绪</StatusBadge>
        ) : (
          <div className="space-y-1">
            {blockers.slice(0, 2).map((b) => (
              <div
                key={b.code}
                className="flex items-center justify-between gap-2 text-xs text-amber-900"
              >
                <span className="truncate">{b.label}</span>
                {b.onAction && b.actionHint && (
                  <button
                    type="button"
                    onClick={b.onAction}
                    className="text-[11px] font-medium text-blue-600 hover:underline shrink-0"
                  >
                    {b.actionHint}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="p-3.5 space-y-1">
        <div className="text-[11px] font-semibold text-slate-400">完成后流转</div>
        <div className="text-xs text-slate-600">{downstream}</div>
      </div>
    </section>
  );
}
