import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../errors.ts';
import { runDataPipeline, type DataPipelineSpec } from './pipeline.ts';

export interface CursorPageResponse<TItem> {
  items: TItem[];
  nextCursor: number | null;
}

export interface UseDataViewOptions<TItem> {
  /** 为 false 时暂不发请求（适合折叠面板懒加载） */
  enabled: boolean;
  /** 决定何时重置数据集并重新加载的稳定键（如 scope + id） */
  loadKey: string;
  fetchPage: (params: {
    cursor?: number;
    bypassCache?: boolean;
    signal: AbortSignal;
  }) => Promise<CursorPageResponse<TItem>>;
  mergeItems: (prev: readonly TItem[], incoming: readonly TItem[]) => TItem[];
  pipeline?: DataPipelineSpec<TItem>;
  errorText?: string;
}

export interface DataViewState<TItem> {
  /** 经前端 DataPipeline 过滤/搜索/排序后的展示行 */
  rows: TItem[];
  /** 已加载的原始总条数（未经过本地筛选） */
  loadedTotal: number;
  /** 经本地筛选后的条数 */
  filteredTotal: number;
  nextCursor: number | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  loadMore: () => Promise<void>;
}

/**
 * 统一视图数据消费 Hook（DOC-10 §5.5）：
 * 整合 AbortController 防竞态、游标追加合并与前端 DataPipeline 本地内存筛选。
 */
export function useDataView<TItem>({
  enabled,
  loadKey,
  fetchPage,
  mergeItems,
  pipeline,
  errorText = '加载数据失败',
}: UseDataViewOptions<TItem>): DataViewState<TItem> {
  const [rawItems, setRawItems] = useState<TItem[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const mergeRef = useRef(mergeItems);
  mergeRef.current = mergeItems;

  const runLoad = useCallback(
    async (opts?: { cursor?: number; bypassCache?: boolean }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqSeq = ++seqRef.current;

      setLoading(true);
      setError(null);
      if (opts?.cursor === undefined) {
        setRawItems([]);
        setNextCursor(null);
      }

      try {
        const res = await fetchRef.current({
          cursor: opts?.cursor,
          bypassCache: opts?.bypassCache,
          signal: controller.signal,
        });
        if (controller.signal.aborted || reqSeq !== seqRef.current) return;
        setRawItems((prev) =>
          opts?.cursor !== undefined ? mergeRef.current(prev, res.items) : res.items,
        );
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (controller.signal.aborted || reqSeq !== seqRef.current) return;
        setError(errorMessage(err, errorText));
      } finally {
        if (!controller.signal.aborted && reqSeq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [errorText],
  );

  useEffect(() => {
    if (!enabled) {
      abortRef.current?.abort();
      setLoading(false);
      return;
    }
    void runLoad();
    return () => {
      abortRef.current?.abort();
    };
  }, [enabled, loadKey, runLoad]);

  const reload = useCallback(() => runLoad({ bypassCache: true }), [runLoad]);
  const loadMore = useCallback(async () => {
    if (nextCursor === null || loading) return;
    await runLoad({ cursor: nextCursor });
  }, [nextCursor, loading, runLoad]);

  const processed = useMemo(() => runDataPipeline(rawItems, pipeline), [rawItems, pipeline]);

  return {
    rows: processed.rows,
    loadedTotal: processed.total,
    filteredTotal: processed.filteredTotal,
    nextCursor,
    loading,
    error,
    reload,
    loadMore,
  };
}
