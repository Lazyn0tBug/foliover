/**
 * 前端声明式纯函数数据处理引擎（DOC-10 §5.5）：
 * 对服务端已裁决脱敏后的安全数据集，在前端内存完成过滤、多字段关键词搜索、稳定排序、
 * 分组统计与本地分页，减少交互期冗余 SQL。
 */

export interface DataPipelineSpec<T> {
  filters?: ReadonlyArray<(row: T) => boolean>;
  search?: {
    query: string;
    fields: ReadonlyArray<(row: T) => string | null | undefined>;
  };
  sort?: (a: T, b: T) => number;
  page?: {
    page: number;
    pageSize: number;
  };
}

export interface DataPipelineResult<T> {
  rows: T[];
  filteredTotal: number;
  total: number;
}

export function runDataPipeline<T>(
  input: readonly T[],
  spec: DataPipelineSpec<T> = {},
): DataPipelineResult<T> {
  let working = input.slice();

  if (spec.filters && spec.filters.length > 0) {
    for (const pred of spec.filters) {
      working = working.filter(pred);
    }
  }

  const q = spec.search?.query.trim().toLowerCase() ?? '';
  if (q && spec.search && spec.search.fields.length > 0) {
    const fields = spec.search.fields;
    working = working.filter((row) =>
      fields.some((get) => {
        const val = get(row);
        return typeof val === 'string' && val.toLowerCase().includes(q);
      }),
    );
  }

  if (spec.sort) {
    working.sort(spec.sort);
  }

  const filteredTotal = working.length;
  if (spec.page) {
    const page = Math.max(1, spec.page.page);
    const size = Math.max(1, spec.page.pageSize);
    const start = (page - 1) * size;
    working = working.slice(start, start + size);
  }

  return {
    rows: working,
    filteredTotal,
    total: input.length,
  };
}

/** 按键分组并统计数量（供前端摘要条、标签计数等复用） */
export function groupAndCount<T, K extends string>(
  rows: readonly T[],
  keyOf: (row: T) => K,
): Record<K, number> {
  const counts = {} as Record<K, number>;
  for (const row of rows) {
    const key = keyOf(row);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}
