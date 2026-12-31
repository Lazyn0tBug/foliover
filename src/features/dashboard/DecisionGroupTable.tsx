import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { DashboardOverview } from '../../api/dashboard.ts';

export type Bucket =
  | 'PASSED'
  | 'FAILED_RETRYABLE'
  | 'FAILED_FINAL'
  | 'IN_PROGRESS'
  | 'PENDING'
  | 'CLOSED';

export const BUCKETS: Array<{ key: Bucket; label: string; color: string }> = [
  { key: 'PASSED', label: '通过', color: 'var(--color-success)' },
  { key: 'FAILED_RETRYABLE', label: '待复评', color: 'var(--color-warning)' },
  { key: 'FAILED_FINAL', label: '次数用尽', color: 'var(--color-danger)' },
  { key: 'IN_PROGRESS', label: '评审中', color: 'var(--color-primary)' },
  { key: 'PENDING', label: '待评', color: 'var(--color-text-tertiary)' },
  { key: 'CLOSED', label: '已关闭', color: 'var(--color-text-secondary)' },
];

export type GroupStats = DashboardOverview['totals'];

export function progressText(stats: Pick<GroupStats, 'scoringAssigned' | 'scoringSubmitted'>) {
  return stats.scoringAssigned > 0 ? `${stats.scoringSubmitted}/${stats.scoringAssigned} 人` : '—';
}

export function passRateText(stats: Pick<GroupStats, 'itemCount' | 'distribution'>): string {
  if (stats.itemCount === 0) return '—';
  return `${Math.round((stats.distribution.PASSED / stats.itemCount) * 100)}%`;
}

export function advisoryText(stats: Pick<GroupStats, 'advisory'>): string | null {
  const a = stats.advisory;
  return a.itemCount > 0 ? `建议性 ${a.passedCount}/${a.itemCount}` : null;
}

export function DecisionGroupTable<T extends GroupStats>({
  title,
  rows,
  nameOf,
  onPick,
  defaultCollapsed = false,
}: {
  title: string;
  rows: T[];
  nameOf: (row: T) => string;
  onPick?: (row: T) => void;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="w-full px-5 py-3 flex items-center justify-between border-b border-slate-100 text-left hover:bg-slate-50/70"
      >
        <div className="flex items-center gap-2">
          {collapsed ? (
            <ChevronRight className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">{rows.length}</span>
        </div>
        <span className="text-xs text-slate-400">{collapsed ? '展开' : '收起'}</span>
      </button>
      {!collapsed && (
        <>
          {rows.length === 0 ? (
            <p className="px-5 py-6 text-xs text-slate-400">暂无数据</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 text-slate-500">
                  <tr className="text-left">
                    <th className="px-5 py-2 font-medium">名称</th>
                    <th className="px-4 py-2 font-medium w-1/3">结果分布</th>
                    <th className="px-4 py-2 font-medium">通过率</th>
                    <th className="px-4 py-2 font-medium">评审项 / 项目</th>
                    <th className="px-4 py-2 font-medium">再评</th>
                    <th className="px-4 py-2 font-medium">打分进度</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => {
                    const parts = BUCKETS.filter((b) => row.distribution[b.key] > 0).map(
                      (b) => `${b.label} ${row.distribution[b.key]}`,
                    );
                    return (
                      <tr key={nameOf(row)} className="hover:bg-slate-50/60">
                        <td className="px-5 py-2.5 font-medium text-slate-900">
                          {onPick ? (
                            <button
                              type="button"
                              onClick={() => onPick(row)}
                              className="text-blue-700 hover:underline text-left"
                            >
                              {nameOf(row)}
                            </button>
                          ) : (
                            nameOf(row)
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-1.5 rounded-full overflow-hidden flex bg-slate-100">
                              {row.itemCount > 0 &&
                                BUCKETS.map((b) =>
                                  row.distribution[b.key] ? (
                                    <div
                                      key={b.key}
                                      style={{
                                        width: `${(row.distribution[b.key] / row.itemCount) * 100}%`,
                                        backgroundColor: b.color,
                                      }}
                                      className="h-full"
                                    />
                                  ) : null,
                                )}
                            </div>
                            <span className="text-[11px] text-slate-400 whitespace-nowrap">
                              {parts.length ? parts.join(' · ') : '—'}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums font-semibold text-slate-800">
                          {passRateText(row)}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-700">
                          {row.itemCount} / {row.projectCount}
                          {advisoryText(row) && (
                            <div className="text-[11px] text-slate-400">{advisoryText(row)}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-600">
                          {row.retryCount > 0 ? `${row.retryCount} 次` : '—'}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-600">
                          {progressText(row)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
