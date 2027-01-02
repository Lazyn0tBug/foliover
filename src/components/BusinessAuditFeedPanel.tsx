import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, History, RefreshCw } from 'lucide-react';
import {
  getBusinessAuditFeed,
  type BusinessAuditEvent,
  type BusinessAuditFeedResult,
} from '../api/views.ts';
import { formatDateTime } from '../lib/api.ts';
import { errorMessage } from '../lib/errors.ts';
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
 * 业务进展审计语义流面板（DOC-09 §5.6）：
 * 同源复用 `GET /audit/feed`，支持看板多粒度视图与项目集/项目页上下文履历嵌入。
 */
export function BusinessAuditFeedPanel({
  scope,
  projectSetId,
  projectId,
  title,
  defaultExpanded = false,
  pageSize = 20,
  onNavigate,
}: BusinessAuditFeedPanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [tier, setTier] = useState<AuditTierFilter>('');
  const [items, setItems] = useState<BusinessAuditEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openDetailId, setOpenDetailId] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const loadPage = useCallback(
    async (cursor?: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqSeq = ++seqRef.current;

      setLoading(true);
      setError(null);
      if (cursor === undefined) {
        setItems([]);
        setNextCursor(null);
        setOpenDetailId(null);
      }

      try {
        const res: BusinessAuditFeedResult = await getBusinessAuditFeed(
          {
            scope,
            projectSetId,
            projectId,
            tier: tier || undefined,
            cursor,
            pageSize,
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted || reqSeq !== seqRef.current) return;
        setItems((prev) => (cursor !== undefined ? mergeAuditEvents(prev, res.items) : res.items));
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (controller.signal.aborted || reqSeq !== seqRef.current) return;
        setError(errorMessage(err, '加载业务进展日志失败'));
      } finally {
        if (!controller.signal.aborted && reqSeq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [scope, projectSetId, projectId, tier, pageSize],
  );

  useEffect(() => {
    if (!expanded) {
      abortRef.current?.abort();
      return;
    }
    void loadPage();
    return () => {
      abortRef.current?.abort();
    };
  }, [expanded, loadPage]);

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
          {expanded && !loading && (
            <span className="text-[11px] font-normal text-slate-400">
              （已加载 {items.length} 条）
            </span>
          )}
        </button>

        {expanded && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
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
              disabled={loading}
              onClick={() => void loadPage()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <div className="border-t border-slate-100 px-5 py-3 space-y-2.5">
          {error && <Notice>{error}</Notice>}

          {!loading && items.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              {nextCursor !== null
                ? '当前批次暂无符合条件的记录，可继续加载更早动态'
                : '暂无符合条件的业务进展记录'}
            </div>
          ) : (
            <ol className="divide-y divide-slate-100">
              {items.map((item) => {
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

          {nextCursor !== null && (
            <div className="pt-2 text-center">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadPage(nextCursor)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                {loading ? '正在加载…' : '加载更早动态'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
