import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, History, RefreshCw, Search } from 'lucide-react';
import { getBusinessAuditFeed, type BusinessAuditEvent } from '../api/views.ts';
import { formatDateTime } from '../lib/api.ts';
import { useDataView, type DataPipelineSpec } from '../lib/data-engine/index.ts';
import { Notice } from './Notice.tsx';

export type AuditTierFilter = '' | 'MILESTONE' | 'OPERATION' | 'GOVERNANCE';

export const AUDIT_TIER_META: Record<
  BusinessAuditEvent['tier'],
  { label: string; badgeClass: string }
> = {
  MILESTONE: {
    label: '里程碑',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  OPERATION: {
    label: '日常推进',
    badgeClass: 'bg-slate-50 text-slate-600 border-slate-200',
  },
  GOVERNANCE: {
    label: '治理变更',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  },
};

export function mergeAuditEvents(
  prev: readonly BusinessAuditEvent[],
  incoming: readonly BusinessAuditEvent[],
): BusinessAuditEvent[] {
  const seen = new Set(prev.map((x) => x.id));
  const merged = [...prev];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export interface BusinessAuditFeedPanelProps {
  scope: 'global' | 'project_set' | 'project';
  projectSetId?: string;
  projectId?: string;
  title: string;
  defaultExpanded?: boolean;
  pageSize?: number;
  onNavigate?: (route: string) => void;
}

/**
 * 业务进展审计语义流面板（DOC-09 §5.6、DOC-10 §5.5）：
 * 基于 `useDataView` + `DataPipeline`：服务端按 scope 一次返回脱敏批次并自动缓存，
 * 事件级别（tier）与关键词筛选均在前端内存 0ms 完成，切换筛选不触发任何额外 SQL。
 */
export function BusinessAuditFeedPanel({
  scope,
  projectSetId,
  projectId,
  title,
  defaultExpanded = false,
  pageSize = 30,
  onNavigate,
}: BusinessAuditFeedPanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [tier, setTier] = useState<AuditTierFilter>('');
  const [keyword, setKeyword] = useState('');
  const [openDetailId, setOpenDetailId] = useState<number | null>(null);

  const loadKey = `${scope}:${projectSetId ?? ''}:${projectId ?? ''}:${pageSize}`;

  useEffect(() => {
    setOpenDetailId(null);
  }, [loadKey, tier, keyword]);

  const pipeline = useMemo<DataPipelineSpec<BusinessAuditEvent>>(
    () => ({
      filters: tier ? [(row) => row.tier === tier] : undefined,
      search: keyword.trim()
        ? {
            query: keyword,
            fields: [
              (r) => r.headline,
              (r) => r.summary,
              (r) => r.actorLabel,
              (r) => r.target?.label,
            ],
          }
        : undefined,
    }),
    [tier, keyword],
  );

  const view = useDataView<BusinessAuditEvent>({
    enabled: expanded,
    loadKey,
    fetchPage: ({ cursor, bypassCache, signal }) =>
      getBusinessAuditFeed(
        { scope, projectSetId, projectId, cursor, pageSize },
        { bypassCache, signal },
      ),
    mergeItems: mergeAuditEvents,
    pipeline,
    errorText: '加载业务进展日志失败',
  });

  const tierTabs: Array<{ value: AuditTierFilter; label: string }> = [
    { value: '', label: '全部' },
    { value: 'MILESTONE', label: '里程碑' },
    { value: 'OPERATION', label: '日常推进' },
    { value: 'GOVERNANCE', label: '治理变更' },
  ];

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 hover:text-slate-950"
        >
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400" />
          )}
          <History className="w-4 h-4 text-slate-500" />
          <span>{title}</span>
          {expanded && !view.loading && (
            <span className="text-[11px] font-normal text-slate-400">
              （{view.filteredTotal}/{view.loadedTotal} 条）
            </span>
          )}
        </button>

        {expanded && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="筛选当前动态…"
                className="pl-7 pr-2.5 py-1 w-36 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-400"
              />
            </div>
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {tierTabs.map((t) => (
                <button
                  key={t.value || 'ALL'}
                  type="button"
                  aria-pressed={tier === t.value}
                  onClick={() => setTier(t.value)}
                  className={`px-2.5 py-1 rounded-md text-[11px] transition-colors ${
                    tier === t.value
                      ? 'bg-white text-slate-900 font-medium shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={view.loading}
              onClick={() => void view.reload()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${view.loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <div className="border-t border-slate-100 px-5 py-3 space-y-2.5">
          {view.error && <Notice>{view.error}</Notice>}

          {!view.loading && view.rows.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              {view.nextCursor !== null
                ? '当前已加载批次暂无符合条件的记录，可继续加载更早动态'
                : '暂无符合条件的业务进展记录'}
            </div>
          ) : (
            <ol className="divide-y divide-slate-100">
              {view.rows.map((item) => {
                const meta = AUDIT_TIER_META[item.tier];
                const showDetail = openDetailId === item.id;
                return (
                  <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          <span className="font-medium text-slate-800">{item.headline}</span>
                        </div>
                        {item.summary && (
                          <p className="text-[11px] text-slate-500 pl-0.5">{item.summary}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                          <span>{item.actorLabel}</span>
                          <span>{formatDateTime(item.createdAt)}</span>
                          {item.target && onNavigate && (
                            <button
                              type="button"
                              onClick={() => onNavigate(item.target!.route)}
                              className="text-blue-600 hover:underline"
                            >
                              {item.target.label}
                            </button>
                          )}
                          {item.rawDetail !== undefined && (
                            <button
                              type="button"
                              aria-expanded={showDetail}
                              onClick={() => setOpenDetailId(showDetail ? null : item.id)}
                              className="text-slate-500 hover:text-slate-800 hover:underline"
                            >
                              {showDetail ? '收起明细' : '查看明细'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    {showDetail && item.rawDetail !== undefined && (
                      <pre className="mt-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 overflow-x-auto">
                        {JSON.stringify(item.rawDetail, null, 2)}
                      </pre>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          {view.nextCursor !== null && (
            <div className="pt-2 text-center">
              <button
                type="button"
                disabled={view.loading}
                onClick={() => void view.loadMore()}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                {view.loading ? '正在加载…' : '加载更早动态'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
