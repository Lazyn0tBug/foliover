/**
 * 通用游标流分页加载器（DOC-10 §5.5）：
 * 统一封装「按过采样批次读取（跳过无用 COUNT(*)）→ 业务/权限转换过滤 → 精准推进 nextCursor」，
 * 防止稀疏过滤场景下重复扫描（O(N^2)）或漏行。
 */
export interface CursorFeedOptions<TRaw extends { id: number }, TOut extends { id: number }> {
  pageSize: number;
  cursor?: number;
  /** 过滤缓冲倍率（默认 3，上限 150 条），抵消权限/级别精筛造成的空页 */
  overscanFactor?: number;
  maxBatchSize?: number;
  fetchBatch: (params: { beforeId?: number; batchSize: number }) => Promise<readonly TRaw[]>;
  transform: (rows: readonly TRaw[]) => Promise<TOut[]> | TOut[];
}

export interface CursorFeedPage<TOut> {
  items: TOut[];
  nextCursor: number | null;
}

export async function loadCursorFeed<TRaw extends { id: number }, TOut extends { id: number }>(
  opts: CursorFeedOptions<TRaw, TOut>,
): Promise<CursorFeedPage<TOut>> {
  const pageSize = Math.min(Math.max(opts.pageSize, 1), 100);
  const overscan = opts.overscanFactor ?? 3;
  const maxBatch = opts.maxBatchSize ?? 150;
  const batchSize = Math.min(pageSize * overscan, maxBatch);

  const rawRows = await opts.fetchBatch({ beforeId: opts.cursor, batchSize });
  if (rawRows.length === 0) {
    return { items: [], nextCursor: null };
  }

  const transformed = await opts.transform(rawRows);
  const items = transformed.slice(0, pageSize);

  const nextCursor =
    transformed.length > pageSize
      ? items[items.length - 1]!.id
      : rawRows.length === batchSize
        ? rawRows[rawRows.length - 1]!.id
        : null;

  return { items, nextCursor };
}
