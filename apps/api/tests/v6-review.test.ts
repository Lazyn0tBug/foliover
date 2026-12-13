import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const SEED_BATCH1_ID = '66666666-6666-4666-8666-666666666601';
const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
const SEED_PROJ2_ID = '44444444-4444-4444-8444-444444444402';
const SEED_REVIEW_INIT_ID = '77777777-7777-4777-8777-777777777701';
const SEED_REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301';
const RUBRIC_DESIGN_ID = '33333333-3333-4333-8333-333333333302';
const ZHANG_ID = '11111111-1111-4111-8111-111111111103';
const LI_ID = '11111111-1111-4111-8111-111111111104';
const CHEN_ID = '11111111-1111-4111-8111-111111111107';

describe('v6 step 3: cross-project reviews', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo: string;
  let chen: string;

  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as { code: string; data: any } };
  };

  const login = async (username: string) => {
    const res = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    const json = (await res.json()) as { data: { sessionToken: string } };
    return json.data.sessionToken;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v6-review-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v6.sqlite'),
    });
    app = createApiApp(repos);
    pmo = await login('pmo');
    chen = await login('chen_dev');
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('seed has three reviews with item counts, and the batch filter finds them', async () => {
    const list = await call(pmo, 'GET', '/reviews');
    expect(list.status).toBe(200);
    const reviews = list.json.data.reviews as any[];
    expect(reviews.map((r) => r.reviewCode).sort()).toEqual([
      'RV-2026-001',
      'RV-2026-002',
      'RV-2026-003',
    ]);
    const init = reviews.find((r) => r.id === SEED_REVIEW_INIT_ID);
    expect(init.itemCount).toBe(2);
    expect(init.passedCount).toBe(1);

    const byBatch = await call(pmo, 'GET', `/reviews?batchId=${SEED_BATCH1_ID}`);
    expect((byBatch.json.data.reviews as any[]).length).toBe(3);
    const byStatus = await call(pmo, 'GET', '/reviews?status=PLANNING');
    expect((byStatus.json.data.reviews as any[]).map((r) => r.reviewCode)).toEqual(['RV-2026-003']);
  });

  test('only business admins work with reviews', async () => {
    expect((await call(chen, 'GET', '/reviews')).status).toBe(403);
    expect(
      (await call(chen, 'POST', '/reviews', { title: 'x', kindCode: 'INIT_REVIEW' })).status,
    ).toBe(403);
  });

  test('the project page no longer creates review items', async () => {
    const res = await call(pmo, 'POST', `/projects/${SEED_PROJ2_ID}/activities`, {
      title: '旧入口评审',
      stageCode: 'INITIATION',
      activityType: 'REVIEW',
    });
    expect(res.status).toBe(400);
  });

  test('a new review takes defaults from its kind and plans freely until it starts', async () => {
    const created = await call(pmo, 'POST', '/reviews', {
      title: '第二批立项评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [SEED_PROJ2_ID],
    });
    expect(created.status).toBe(200);
    const data = created.json.data;
    expect(data.review.reviewCode).toMatch(/^RV-\d{4}-\d{3}$/);
    expect(data.review.status).toBe('PLANNING');
    expect(data.review.retryPolicy.maxAttempts).toBe(3);
    expect(data.items).toHaveLength(1);
    const itemId = data.items[0].activity.id as string;
    expect(data.items[0].activity.reviewId).toBe(data.review.id);
    expect(data.items[0].activity.title).toBe('第二批立项评审');
    const reviewId = data.review.id as string;

    // 标题同步到仍沿用旧标题的评审项；规则在筹备中可改
    const patched = await call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      title: '第二批立项评审（改）',
      retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.items[0].activity.title).toBe('第二批立项评审（改）');
    expect(patched.json.data.review.retryPolicy.maxAttempts).toBe(2);

    // 评分体系只在评审层设：评审项与单次执行都不能另改
    const itemRubric = await call(pmo, 'PATCH', `/activities/${itemId}`, {
      rubricId: RUBRIC_DESIGN_ID,
    });
    expect(itemRubric.status).toBe(409);
    const execOverride = await call(pmo, 'POST', `/activities/${itemId}/executions`, {
      startImmediately: false,
      rubricId: RUBRIC_DESIGN_ID,
    });
    expect(execOverride.status).toBe(409);
    // v6 P4.4：专家只来自评审任务，执行层不接受手工指定
    const manualExperts = await call(pmo, 'POST', `/activities/${itemId}/executions`, {
      startImmediately: false,
      expertUserIds: [ZHANG_ID, LI_ID],
    });
    expect(manualExperts.status).toBe(400);

    // 未开评的评审项可以移出，移出后活动随之删除
    const removed = await call(pmo, 'PUT', `/reviews/${reviewId}/projects`, { projectIds: [] });
    expect(removed.status).toBe(200);
    expect(removed.json.data.removed).toBe(1);
    expect(removed.json.data.items).toHaveLength(0);
    expect((await call(pmo, 'GET', `/activities/${itemId}`)).status).toBe(404);

    // 没有评审项时可以关闭；关闭后不能再改
    expect((await call(pmo, 'POST', `/reviews/${reviewId}/close`)).status).toBe(200);
    expect((await call(pmo, 'PATCH', `/reviews/${reviewId}`, { title: '再改' })).status).toBe(409);
    expect(
      (await call(pmo, 'PUT', `/reviews/${reviewId}/projects`, { projectIds: [SEED_PROJ2_ID] }))
        .status,
    ).toBe(409);
  });

  test('a started review locks its rules and its started items', async () => {
    const rules = await call(pmo, 'PATCH', `/reviews/${SEED_REVIEW_DESIGN_ID}`, {
      retryPolicy: { allowRetry: false, maxAttempts: 1, attemptScoreCaps: [] },
    });
    expect(rules.status).toBe(409);

    // 设计评审不允许中途加入项目
    const lateJoin = await call(pmo, 'PUT', `/reviews/${SEED_REVIEW_DESIGN_ID}/projects`, {
      projectIds: [SEED_PROJ1_ID, SEED_PROJ2_ID],
    });
    expect(lateJoin.status).toBe(409);

    // 已开评的评审项不能移出
    const remove = await call(pmo, 'PUT', `/reviews/${SEED_REVIEW_DESIGN_ID}/projects`, {
      projectIds: [],
    });
    expect(remove.status).toBe(409);

    // 标题仍可改
    const title = await call(pmo, 'PATCH', `/reviews/${SEED_REVIEW_DESIGN_ID}`, {
      title: '数字孪生底座系统设计评审（第二轮）',
    });
    expect(title.status).toBe(200);
  });

  test('an initiation review takes late projects and closes only when all items finish', async () => {
    const proj = await call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-V6-LATE',
      name: '中途加入的立项项目',
      deptCode: 'DEPT_BIZ',
      industryCode: 'IND_MFG',
      ownerId: CHEN_ID,
      currentStageCode: 'INITIATION',
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(proj.status).toBe(200);
    const lateProjectId = proj.json.data.id as string;

    const before = await call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    const currentIds = (before.json.data.items as any[]).map((i) => i.project.id);
    const join = await call(pmo, 'PUT', `/reviews/${SEED_REVIEW_INIT_ID}/projects`, {
      projectIds: [...currentIds, lateProjectId],
    });
    expect(join.status).toBe(200);
    expect(join.json.data.added).toBe(1);
    expect(join.json.data.items).toHaveLength(3);

    const close = await call(pmo, 'POST', `/reviews/${SEED_REVIEW_INIT_ID}/close`);
    expect(close.status).toBe(409);
  });

  test('a closed review stays closed unless an item result is voided', async () => {
    // 只留已通过的立项项目，移出尚未开评的项目后关闭
    const keep = await call(pmo, 'PUT', `/reviews/${SEED_REVIEW_INIT_ID}/projects`, {
      projectIds: [SEED_PROJ1_ID],
    });
    expect(keep.status).toBe(200);
    expect((await call(pmo, 'POST', `/reviews/${SEED_REVIEW_INIT_ID}/close`)).status).toBe(200);

    const closed = await call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    expect(closed.json.data.review.status).toBe('CLOSED');
    const passedExecId = closed.json.data.items[0].currentExecution.id as string;

    // 废止该项结果后，评审回到进行中，该项可继续评审
    const revoke = await call(pmo, 'POST', `/executions/${passedExecId}/revoke`, {
      reason: '立项材料与实际不符，结果废止',
    });
    expect(revoke.status).toBe(200);
    const resumed = await call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    expect(resumed.json.data.review.status).toBe('IN_PROGRESS');
    expect(resumed.json.data.items[0].activity.status).not.toBe('PASSED');
  });
});
