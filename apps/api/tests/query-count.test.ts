import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import type {
  RepositoryBundle,
  RepositoryContext,
} from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

/**
 * B 组回归：列表与详情接口的数据库往返次数不随项目数增长（防止逐个查询的写法回来）。
 * 两个评审除项目数外完全相同，比较同一接口调用仓储方法的次数是否一致。
 * 计数包在仓储外层（每个仓储方法基本对应一次查询），不依赖具体数据库驱动，SQLite 与 PostgreSQL 都适用。
 */

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301';
const CHEN_ID = '11111111-1111-4111-8111-111111111107';

/** 把仓储的每个方法包一层计数；事务内拿到的仓储同样计数。 */
function countingRepositories(repos: RepositoryContext, onCall: () => void): RepositoryContext {
  const wrapRepo = <T extends object>(repo: T): T =>
    new Proxy(repo, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          onCall();
          return Reflect.apply(value, target, args);
        };
      },
    });
  const wrapBundle = <T extends RepositoryBundle>(bundle: T): T =>
    new Proxy(bundle, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === 'runInTx') {
          return <R>(fn: (tx: RepositoryBundle) => Promise<R>) =>
            repos.runInTx((tx) => fn(wrapBundle(tx)));
        }
        if (prop === 'maintenance' || value === null || typeof value !== 'object') return value;
        return wrapRepo(value as object);
      },
    });
  return wrapBundle(repos);
}

describe('B 组：查询次数不随项目数增长', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo: string;
  let counting = false;
  let count = 0;

  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as { code: string; data: any };
    expect(res.status).toBe(200);
    return json.data;
  };

  const login = async (username: string) => {
    const res = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    return ((await res.json()) as { data: { sessionToken: string } }).data.sessionToken;
  };

  /** 建一个含 n 个项目的评审，确认评分模型、每项目分派 2 名专家，并开评一半评审项。 */
  const setupReview = async (prefix: string, n: number) => {
    const projectIds: string[] = [];
    for (let i = 0; i < n; i++) {
      const data = await call(pmo, 'POST', '/projects', {
        projectCode: `${prefix}-${i}`,
        name: `查询计数 ${prefix} ${i}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: CHEN_ID,
        currentStageCode: 'INITIATION',
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      });
      projectIds.push(data.id);
    }
    const created = await call(pmo, 'POST', '/reviews', {
      title: `查询计数 ${prefix}`,
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds,
    });
    const reviewId = created.review.id as string;
    await call(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    await call(pmo, 'POST', `/reviews/${reviewId}/rubric/lock`);
    await call(pmo, 'POST', `/reviews/${reviewId}/rubric/confirm`);
    const plan = await call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: n },
    });
    await call(pmo, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        sourceRef: plan.sourceRef,
        params: plan.params,
        projectIds: plan.projectIds,
        tasks: plan.tasks.map((t: any) => ({
          assigneeUserId: t.assigneeUserId,
          projectIds: t.projectIds,
        })),
      },
    });
    const items = created.items as any[];
    const startedProjectIds = new Set<string>();
    for (const item of items.slice(0, Math.ceil(n / 2))) {
      await call(pmo, 'POST', `/activities/${item.activity.id}/executions`, {
        startImmediately: true,
      });
      startedProjectIds.add(item.activity.projectId);
    }
    return { reviewId, startedProjectIds };
  };

  const countQueries = async (token: string, apiPath: string) => {
    count = 0;
    counting = true;
    try {
      const data = await call(token, 'GET', apiPath);
      return { count, data };
    } finally {
      counting = false;
    }
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-query-count-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'query-count.sqlite'),
    });
    app = createApiApp(
      countingRepositories(repos, () => {
        if (counting) count += 1;
      }),
    );
    pmo = await login('pmo');
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('任务列表、评审详情：3 个项目与 9 个项目的仓储调用次数相同，视图内容正确', async () => {
    const small = await setupReview('QC-S', 3);
    const large = await setupReview('QC-L', 9);

    const tasksSmall = await countQueries(
      pmo,
      `/tasks?sourceType=REVIEW&sourceId=${small.reviewId}`,
    );
    const tasksLarge = await countQueries(
      pmo,
      `/tasks?sourceType=REVIEW&sourceId=${large.reviewId}`,
    );
    expect(tasksSmall.count).toBeGreaterThan(0);
    expect(tasksLarge.count).toBe(tasksSmall.count);

    const detailSmall = await countQueries(pmo, `/reviews/${small.reviewId}`);
    const detailLarge = await countQueries(pmo, `/reviews/${large.reviewId}`);
    expect(detailLarge.count).toBe(detailSmall.count);

    // 批量组装后视图内容不变：每个项目都有名称；已开评的项目有当前执行，承办人在其中。
    const views = tasksLarge.data.tasks as any[];
    const projectViews = views.flatMap((v) => v.projects as any[]);
    expect(projectViews).toHaveLength(9 * 2);
    for (const pv of projectViews) {
      expect(pv.projectCode).toMatch(/^QC-L-\d$/);
      const started = large.startedProjectIds.has(pv.projectId);
      expect(pv.started).toBe(started);
      expect(pv.currentExecution !== null).toBe(started);
      expect(pv.assigneeInCurrentExecution).toBe(started);
      expect(pv.assigneeSubmissionStatus).toBeNull();
    }
    for (const v of views) expect(v.assignee?.displayName).toBeTruthy();

    const items = detailLarge.data.items as any[];
    expect(items).toHaveLength(9);
    for (const item of items) {
      expect(item.project?.projectCode).toMatch(/^QC-L-\d$/);
      expect(item.assignees).toHaveLength(2);
      expect(item.executionCount).toBe(
        large.startedProjectIds.has(item.activity.projectId) ? 1 : 0,
      );
    }
  });
});
