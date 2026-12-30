import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type {
  RepositoryBundle,
  RepositoryContext,
} from '../../../packages/domain/src/ports/repository-context.ts';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_BASELINE_INIT_ID, SEED_PROJECT_SET1_ID, SEED_USER_IDS } from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';

/**
 * B 组回归：列表与详情接口的数据库往返次数不随项目数增长（防止逐个查询的写法回来）。
 * 两个评审除项目数外完全相同，比较同一接口调用仓储方法的次数是否一致。
 * 计数包在仓储外层（每个仓储方法基本对应一次查询），不依赖具体数据库驱动，SQLite 与 PostgreSQL 都适用。
 */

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
  let api: ApiHarness;
  let pmo: string;
  let counting = false;
  let count = 0;

  /** 发请求并要求成功，返回响应里的 data。 */
  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const res = await api.call(token, method, apiPath, body);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  /**
   * 在新的项目集里建 n 个项目与一个评审（评审任务建立时同时建立），确认评分模型、
   * 每项目分派 2 名专家，并开评一半评审项。
   */
  const setupReview = async (prefix: string, n: number) => {
    const set = await call(pmo, 'POST', '/project-sets', {
      code: prefix,
      name: `查询计数 ${prefix}`,
    });
    const projectIds: string[] = [];
    for (let i = 0; i < n; i++) {
      const data = await call(pmo, 'POST', '/projects', {
        projectCode: `${prefix}-${i}`,
        projectSetId: set.id,
        name: `查询计数 ${prefix} ${i}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: SEED_USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      });
      projectIds.push(data.id);
    }
    const res = await createReview(api, pmo, {
      title: `查询计数 ${prefix}`,
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds,
    });
    expect(res.status).toBe(200);
    const created = res.json.data;
    const reviewId = created.review.id as string;
    const rubric = await call(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    await call(pmo, 'POST', `/reviews/${reviewId}/rubric/confirm`, {
      revision: rubric.baseline.revision,
    });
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
    await call(pmo, 'POST', `/reviews/${reviewId}/sessions`, {});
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
    api = await createApiHarness('query-count', {
      wrapRepos: (repos) =>
        countingRepositories(repos, () => {
          if (counting) count += 1;
        }),
    });
    pmo = await api.login('pmo');
  });

  afterAll(() => api.close());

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

  test('项目详情与项目看板：查询次数不随活动数增长；且活动依赖禁止形成环', async () => {
    const makeProject = async (code: string, extraActivities: number) => {
      const p = await call(pmo, 'POST', '/projects', {
        projectCode: code,
        projectSetId: SEED_PROJECT_SET1_ID,
        name: `项目查询计数 ${code}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: SEED_USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      });
      const activityIds: string[] = [];
      for (let i = 0; i < extraActivities; i++) {
        const act = await call(pmo, 'POST', `/projects/${p.id}/activities`, {
          title: `检查点 ${i}`,
          stageCode: 'INITIATION',
          activityType: 'CHECKPOINT',
        });
        activityIds.push(act.id);
      }
      return { projectId: p.id as string, activityIds };
    };

    const pFew = await makeProject('QC-ACT-S', 2);
    const pMany = await makeProject('QC-ACT-L', 6);

    const projFew = await countQueries(pmo, `/projects/${pFew.projectId}`);
    const projMany = await countQueries(pmo, `/projects/${pMany.projectId}`);
    expect(projMany.count).toBe(projFew.count);
    // 项目加入了项目集里评审任务的评审，这里只数手工建的检查点
    expect(
      (projMany.data.activities as any[]).filter((a) => a.activityType === 'CHECKPOINT'),
    ).toHaveLength(6);

    const dashFew = await countQueries(pmo, `/dashboard/projects/${pFew.projectId}`);
    const dashMany = await countQueries(pmo, `/dashboard/projects/${pMany.projectId}`);
    expect(dashMany.count).toBe(dashFew.count);

    // 活动循环依赖校验：A -> B -> C 后禁止 C -> A
    const [a, b, c] = pMany.activityIds;
    await call(pmo, 'PATCH', `/activities/${b}`, { dependsOnActivityId: a });
    await call(pmo, 'PATCH', `/activities/${c}`, { dependsOnActivityId: b });
    const cycleRes = await api.call(pmo, 'PATCH', `/activities/${a}`, {
      dependsOnActivityId: c,
    });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.json.message).toContain('循环依赖');
  });
});
