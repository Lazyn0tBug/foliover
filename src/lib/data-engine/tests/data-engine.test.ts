import { describe, expect, test } from 'bun:test';
import {
  DataCache,
  groupAndCount,
  invalidateCacheForMutation,
  resolveCacheTtlMs,
  runDataPipeline,
} from '../index.ts';

describe('data-engine 前端数据处理与缓存独立组件', () => {
  test('DataCache：TTL 命中、过期、in-flight 并发合并与 bypassCache', async () => {
    let clock = 1000;
    const cache = new DataCache(() => clock);
    let calls = 0;
    const loader = async () => {
      calls++;
      await Promise.resolve();
      return { seq: calls };
    };

    // 并发同 key 请求只触发 1 次 loader
    const [a, b] = await Promise.all([
      cache.fetch('/stages', loader, { ttlMs: 5000 }),
      cache.fetch('/stages', loader, { ttlMs: 5000 }),
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual({ seq: 1 });
    expect(b).toEqual({ seq: 1 });

    // TTL 内直接命中缓存
    const c = await cache.fetch('/stages', loader, { ttlMs: 5000 });
    expect(calls).toBe(1);
    expect(c).toEqual({ seq: 1 });

    // bypassCache 强制绕过缓存并刷新
    const d = await cache.fetch('/stages', loader, { ttlMs: 5000, bypassCache: true });
    expect(calls).toBe(2);
    expect(d).toEqual({ seq: 2 });

    // 超过 TTL 后重新加载
    clock += 6000;
    const e = await cache.fetch('/stages', loader, { ttlMs: 5000 });
    expect(calls).toBe(3);
    expect(e).toEqual({ seq: 3 });
  });

  test('写后联动失效与登出/登录全量清空', () => {
    const cache = new DataCache();
    cache.set('/stages', ['INIT'], 60_000);
    cache.set('/project-sets', ['ps1'], 30_000);
    cache.set('/audit/feed?scope=global', ['e1'], 30_000);
    cache.set('/workspace/summary', { ok: true }, 30_000);

    // 写 /projects 只清关联前缀，保留 /stages
    invalidateCacheForMutation(cache, '/projects/p1');
    expect(cache.get('/stages')).toEqual(['INIT']);
    expect(cache.get('/project-sets')).toBeUndefined();
    expect(cache.get('/audit/feed?scope=global')).toBeUndefined();
    expect(cache.get('/workspace/summary')).toBeUndefined();

    // /auth/logout 全量清空，杜绝跨账号脏读
    invalidateCacheForMutation(cache, '/auth/logout');
    expect(cache.size).toBe(0);

    expect(resolveCacheTtlMs('/stages')).toBeGreaterThan(resolveCacheTtlMs('/audit/feed'));
    expect(resolveCacheTtlMs('/project-sets')).toBeGreaterThan(0);
    expect(resolveCacheTtlMs('/project-sets/ps1/tasks')).toBe(0);
    expect(resolveCacheTtlMs('/projects/123/overview')).toBe(0);
  });

  test('in-flight 请求期间发生 clear/invalidate 时，旧响应不回写缓存', async () => {
    const cache = new DataCache();
    let resolveSlow!: (v: string) => void;
    const slowPromise = cache.fetch(
      '/workspace/summary',
      () =>
        new Promise<string>((resolve) => {
          resolveSlow = resolve;
        }),
      { ttlMs: 30_000 },
    );

    // 请求未返回时发生登出或写操作失效
    cache.clear();
    resolveSlow('stale-user-data');
    await slowPromise;

    expect(cache.get('/workspace/summary')).toBeUndefined();
  });

  test('invalidatePrefixes 与 bypassCache 递增 epoch，阻止并发陈旧响应回写', async () => {
    const cache = new DataCache();
    let resolveA!: (v: string) => void;
    const reqA = cache.fetch(
      '/audit/feed?scope=global',
      () =>
        new Promise<string>((resolve) => {
          resolveA = resolve;
        }),
      { ttlMs: 30_000 },
    );

    // 写操作触发前缀失效后，较早发出的慢请求不得回写旧数据
    invalidateCacheForMutation(cache, '/executions/ex-1/complete');
    resolveA('stale-before-mutation');
    await reqA;
    expect(cache.get('/audit/feed?scope=global')).toBeUndefined();

    // bypassCache 强制刷新期间，旧 in-flight 请求同样不得覆盖新结果
    let resolveOld!: (v: string) => void;
    const oldReq = cache.fetch(
      '/dashboard/overview',
      () =>
        new Promise<string>((resolve) => {
          resolveOld = resolve;
        }),
      { ttlMs: 30_000 },
    );
    const fresh = await cache.fetch('/dashboard/overview', async () => 'fresh-data', {
      ttlMs: 30_000,
      bypassCache: true,
    });
    expect(fresh).toBe('fresh-data');
    resolveOld('stale-after-bypass');
    await oldReq;
    expect(cache.get('/dashboard/overview')).toBe('fresh-data');
  });

  test('runDataPipeline 与 groupAndCount：纯内存过滤、搜索、排序与分页', () => {
    const rows = [
      { id: 1, tier: 'MILESTONE', title: '数字孪生立项确认', score: 90 },
      { id: 2, tier: 'OPERATION', title: '提交系统设计材料', score: 70 },
      { id: 3, tier: 'MILESTONE', title: '核心账务初验确认', score: 95 },
      { id: 4, tier: 'GOVERNANCE', title: '更新评审模型', score: 80 },
    ];

    const res = runDataPipeline(rows, {
      filters: [(r) => r.tier === 'MILESTONE'],
      search: { query: '确认', fields: [(r) => r.title] },
      sort: (a, b) => b.score - a.score,
      page: { page: 1, pageSize: 1 },
    });

    expect(res.total).toBe(4);
    expect(res.filteredTotal).toBe(2);
    expect(res.rows.map((r) => r.id)).toEqual([3]);

    expect(groupAndCount(rows, (r) => r.tier)).toEqual({
      MILESTONE: 2,
      OPERATION: 1,
      GOVERNANCE: 1,
    });
  });
});
