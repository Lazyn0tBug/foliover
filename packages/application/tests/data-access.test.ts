import { describe, expect, test } from 'bun:test';
import { createEntityLoader, loadCursorFeed } from '../src/data-access/index.ts';

describe('data-access 独立组件（EntityLoader & CursorFeedLoader）', () => {
  test('EntityLoader：批量去重、请求内缓存、零重复 SQL', async () => {
    let projectCalls = 0;
    let confirmedCalls = 0;
    let activitiesCalls = 0;

    const loader = createEntityLoader({
      projects: {
        findProjectsByIds: async (ids: readonly string[]) => {
          projectCalls++;
          return ids.map((id) => ({ id, name: `P-${id}` }) as any);
        },
      } as any,
      projectSets: {
        listProjectSets: async () => [{ id: 'ps1', name: '项目集1' }] as any,
      } as any,
      reviews: {
        listReviews: async () => [{ id: 'r1', title: '立项评审' }] as any,
      } as any,
      executions: {
        listConfirmedExecutionIds: async (ids: readonly string[]) => {
          confirmedCalls++;
          return ids.filter((id) => id.startsWith('ok-'));
        },
      } as any,
      activities: {
        listActivitiesByReviews: async (reviewIds: readonly string[]) => {
          activitiesCalls++;
          return reviewIds.map((rid) => ({ id: `a-${rid}`, reviewId: rid }) as any);
        },
      } as any,
    });

    // 重复 ID 只查一次，第二次命中请求内缓存
    const p1 = await loader.loadProjects(['1', '1', '2']);
    const p2 = await loader.loadProjects(['2', '1']);
    expect(projectCalls).toBe(1);
    expect(p1.size).toBe(2);
    expect(p2.get('1')?.name).toBe('P-1');

    // 批量确认态查询与缓存
    const c1 = await loader.loadConfirmedExecutionIds(['ok-1', 'no-1', 'ok-1']);
    const c2 = await loader.loadConfirmedExecutionIds(['ok-1', 'no-1']);
    expect(confirmedCalls).toBe(1);
    expect([...c1]).toEqual(['ok-1']);
    expect([...c2]).toEqual(['ok-1']);

    // 批量评审项查询消除 N+1
    const acts = await loader.loadActivitiesByReviews(['r1', 'r2']);
    expect(activitiesCalls).toBe(1);
    expect(acts.get('r1')?.length).toBe(1);
    expect(acts.get('r2')?.length).toBe(1);

    // 空 ID 列表不触发任何查询
    expect((await loader.loadReviews([])).size).toBe(0);
    expect((await loader.loadProjectSets([])).size).toBe(0);
  });

  test('loadCursorFeed：精准推进 nextCursor，不重扫也不丢行', async () => {
    // 1. 转换后多于 pageSize：cursor 落在最后一条可见项上
    const page1 = await loadCursorFeed({
      pageSize: 2,
      overscanFactor: 2,
      fetchBatch: async () => [{ id: 10 }, { id: 9 }, { id: 8 }, { id: 7 }],
      transform: (rows) => rows.filter((r) => r.id !== 9),
    });
    expect(page1.items.map((x) => x.id)).toEqual([10, 8]);
    expect(page1.nextCursor).toBe(8);

    // 2. 稀疏过滤后不足 pageSize 但原始批次满载：cursor 推进到原始批次末位，防止 O(N^2) 重扫
    const page2 = await loadCursorFeed({
      pageSize: 2,
      overscanFactor: 2,
      fetchBatch: async () => [{ id: 10 }, { id: 9 }, { id: 8 }, { id: 7 }],
      transform: (rows) => rows.filter((r) => r.id === 10),
    });
    expect(page2.items.map((x) => x.id)).toEqual([10]);
    expect(page2.nextCursor).toBe(7);

    // 3. 原始批次未满载（到达末尾）：nextCursor 为 null
    const page3 = await loadCursorFeed({
      pageSize: 2,
      overscanFactor: 2,
      fetchBatch: async () => [{ id: 3 }, { id: 2 }],
      transform: (rows) => [...rows],
    });
    expect(page3.items.map((x) => x.id)).toEqual([3, 2]);
    expect(page3.nextCursor).toBeNull();
  });
});
