/**
 * 前端分级查询缓存与写后失效引擎（DOC-10 §5.5）：
 * - In-flight 并发请求合并（同一 URL 同时只发 1 次 HTTP）；
 * - 分级 TTL（静态目录 5 分钟、聚合视图 30 秒）；
 * - 写操作按声明式前缀映射自动失效，登出/登录全量清空，杜绝跨账号或写后脏读。
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface CacheFetchOptions {
  ttlMs: number;
  bypassCache?: boolean;
  signal?: AbortSignal;
}

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export class DataCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly now: () => number;
  private epoch = 0;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  get<T>(key: string): T | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (this.now() >= hit.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    if (ttlMs <= 0) return;
    this.store.set(key, { value, expiresAt: this.now() + ttlMs });
  }

  async fetch<T>(key: string, loader: () => Promise<T>, opts: CacheFetchOptions): Promise<T> {
    if (!opts.bypassCache && opts.ttlMs > 0) {
      const cached = this.get<T>(key);
      if (cached !== undefined) return cached;
      const pending = this.inflight.get(key) as Promise<T> | undefined;
      if (pending) return withAbort(pending, opts.signal);
    }

    if (opts.bypassCache) {
      this.epoch += 1;
      this.inflight.delete(key);
    }
    const startEpoch = this.epoch;

    const req = loader()
      .then((value) => {
        if (opts.ttlMs > 0 && this.epoch === startEpoch) {
          this.set(key, value, opts.ttlMs);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === req) {
          this.inflight.delete(key);
        }
      });

    if (opts.ttlMs > 0) {
      this.inflight.set(key, req);
    }
    return withAbort(req, opts.signal);
  }

  invalidatePrefixes(prefixes: readonly string[]): void {
    this.epoch += 1;
    for (const key of this.store.keys()) {
      if (prefixes.some((p) => key.startsWith(p))) {
        this.store.delete(key);
      }
    }
    for (const key of this.inflight.keys()) {
      if (prefixes.some((p) => key.startsWith(p))) {
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    this.epoch += 1;
    this.store.clear();
    this.inflight.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

const FIVE_MINUTES = 5 * 60 * 1000;
const THIRTY_SECONDS = 30 * 1000;

/** 声明式只读路由缓存 TTL 规则（按路径前缀匹配；未命中则不缓存） */
const CACHE_TTL_RULES: ReadonlyArray<{ prefix: string; exact?: boolean; ttlMs: number }> = [
  { prefix: '/stages', ttlMs: FIVE_MINUTES },
  { prefix: '/dicts/', ttlMs: FIVE_MINUTES },
  { prefix: '/review-kinds', ttlMs: FIVE_MINUTES },
  { prefix: '/task-templates', ttlMs: FIVE_MINUTES },
  { prefix: '/meta-task-templates', ttlMs: FIVE_MINUTES },
  { prefix: '/common-flows', ttlMs: FIVE_MINUTES },
  { prefix: '/review-models', ttlMs: FIVE_MINUTES },
  { prefix: '/material-kinds', ttlMs: FIVE_MINUTES },
  { prefix: '/material-sets', ttlMs: FIVE_MINUTES },
  // 只缓存项目集列表本身，不缓存 /project-sets/:id/tasks 任务树
  { prefix: '/project-sets', exact: true, ttlMs: THIRTY_SECONDS },
  { prefix: '/workspace/summary', ttlMs: THIRTY_SECONDS },
  { prefix: '/audit/feed', ttlMs: THIRTY_SECONDS },
  { prefix: '/dashboard/overview', ttlMs: THIRTY_SECONDS },
];

export function resolveCacheTtlMs(path: string): number {
  const basePath = path.split('?')[0] ?? path;
  for (const rule of CACHE_TTL_RULES) {
    if (rule.exact ? basePath === rule.prefix : path.startsWith(rule.prefix)) {
      return rule.ttlMs;
    }
  }
  return 0;
}

/** 写操作路径前缀 → 需要联动失效的缓存前缀 */
const INVALIDATION_RULES: ReadonlyArray<{ match: string; invalidate: readonly string[] }> = [
  {
    match: '/project-sets',
    invalidate: ['/project-sets', '/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/projects',
    invalidate: ['/project-sets', '/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/reviews',
    invalidate: ['/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/review-session',
    invalidate: ['/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/executions',
    invalidate: ['/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/checks',
    invalidate: ['/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/check-rounds',
    invalidate: ['/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/check-records',
    invalidate: ['/workspace/summary', '/dashboard/overview', '/audit/feed'],
  },
  {
    match: '/evaluation-items',
    invalidate: ['/workspace/summary', '/audit/feed'],
  },
  {
    match: '/tasks',
    invalidate: ['/project-sets', '/workspace/summary', '/audit/feed'],
  },
  {
    match: '/materials',
    invalidate: ['/project-sets', '/workspace/summary', '/audit/feed'],
  },
  {
    match: '/capabilities',
    invalidate: ['/workspace/summary', '/audit/feed'],
  },
  {
    match: '/capability-list',
    invalidate: ['/workspace/summary', '/audit/feed'],
  },
  {
    match: '/capability-relations',
    invalidate: ['/workspace/summary', '/audit/feed'],
  },
  {
    match: '/achievements',
    invalidate: ['/workspace/summary', '/audit/feed'],
  },
  {
    match: '/task-templates',
    invalidate: ['/task-templates', '/audit/feed'],
  },
  {
    match: '/meta-task-templates',
    invalidate: ['/meta-task-templates', '/task-templates', '/audit/feed'],
  },
  {
    match: '/common-flows',
    invalidate: ['/common-flows', '/task-templates', '/audit/feed'],
  },
  {
    match: '/review-models',
    invalidate: ['/review-models', '/audit/feed'],
  },
  {
    match: '/material-kinds',
    invalidate: ['/material-kinds', '/material-sets', '/audit/feed'],
  },
  {
    match: '/material-sets',
    invalidate: ['/material-sets', '/audit/feed'],
  },
  {
    match: '/admin/dicts',
    invalidate: ['/dicts/', '/audit/feed'],
  },
];

export function invalidateCacheForMutation(cache: DataCache, path: string): void {
  if (path.startsWith('/auth/')) {
    cache.clear();
    return;
  }
  const toInvalidate = new Set<string>(['/audit/feed']);
  for (const rule of INVALIDATION_RULES) {
    if (path.startsWith(rule.match)) {
      for (const prefix of rule.invalidate) toInvalidate.add(prefix);
    }
  }
  cache.invalidatePrefixes([...toInvalidate]);
}

export const appDataCache = new DataCache();
