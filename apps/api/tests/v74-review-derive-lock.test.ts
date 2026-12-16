import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const PMO_ID = '11111111-1111-4111-8111-111111111102';
const CHEN_ID = '11111111-1111-4111-8111-111111111107';
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301'; // 立项评分模型 v1：最多 2 次，封顶 100/90
const RUBRIC_GATE_ID = '33333333-3333-4333-8333-333333333303'; // 准出评分模型 v1，有客观项
const SEED_REVIEW_INIT_ID = '77777777-7777-4777-8777-777777777701'; // 已开评，用 RUBRIC_INIT v1
const SEED_REVIEW_PRE_ACCEPT_ID = '77777777-7777-4777-8777-777777777703'; // 筹备中

/**
 * v7.4：评审派生、评分模型的修改锁、再评规则跟评分模型版本、废弃评审、评审编号计数。
 */
describe('v7.4 review derive, rubric edit lock and discard', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo: string;
  let pmoTab2: string;
  let admin2: string;
  let expert: string;

  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = (text.startsWith('{') ? JSON.parse(text) : { code: '', data: null }) as {
      code: string;
      data: any;
    };
    return { status: res.status, json };
  };

  const login = async (username: string, password = PASSWORD) => {
    const res = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { sessionToken: string } };
    return json.data.sessionToken;
  };

  const createReview = async (token: string, body: Record<string, unknown>) => {
    const res = await call(token, 'POST', '/reviews', body);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  const lock = (token: string, reviewId: string) =>
    call(token, 'POST', `/reviews/${reviewId}/rubric/lock`);

  const save = (token: string, reviewId: string, schemaJson: unknown) =>
    call(token, 'PUT', `/reviews/${reviewId}/rubric`, { schemaJson });

  const auditCount = async (action: string, targetId: string) => {
    const res = await call(pmo, 'GET', `/admin/audit-logs?action=${action}&targetId=${targetId}`);
    expect(res.status).toBe(200);
    const data = res.json.data;
    return (Array.isArray(data) ? data : data.items).length as number;
  };

  let projectSeq = 0;
  const createProject = async () => {
    projectSeq += 1;
    const res = await call(pmo, 'POST', '/projects', {
      projectCode: `PRJ-V74-${projectSeq}`,
      name: `v7.4 测试项目 ${projectSeq}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: CHEN_ID,
      currentStageCode: 'INITIATION',
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const dispatch = async (reviewId: string) => {
    const preview = await call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 10 },
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    const res = await call(pmo, 'POST', '/tasks/dispatch/confirm', {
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
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v74-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v74.sqlite'),
    });
    app = createApiApp(repos);
    pmo = await login('pmo');
    pmoTab2 = await login('pmo');
    expert = await login('zhang_arch');

    // 第二位业务管理员
    const sys = await login('admin');
    const created = await call(sys, 'POST', '/admin/users', {
      username: 'biz_admin_2',
      displayName: '周宁（第二位业务管理员）',
      empNo: 'E7402',
      deptCode: 'DEPT_PMO',
      industryCode: 'IND_GOV',
      platformRole: 'BIZ_ADMIN',
      isExpert: false,
      initPassword: 'InitPass@2026',
    });
    expect(created.status).toBe(200);
    admin2 = await login('biz_admin_2', 'InitPass@2026');
    const changed = await call(admin2, 'POST', '/auth/change-password', {
      oldPassword: 'InitPass@2026',
      newPassword: 'ChangedPass@2026',
    });
    expect(changed.status).toBe(200);
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('a review is derived from a started review, picks a version, or starts without one', async () => {
    const derived = await createReview(pmo, {
      title: '27 年第一批立项评审',
      kindCode: 'INIT_REVIEW',
      derivedFromReviewId: SEED_REVIEW_INIT_ID,
    });
    expect(derived.review.rubricId).toBe(RUBRIC_INIT_ID);
    expect(derived.review.derivedFromReviewId).toBe(SEED_REVIEW_INIT_ID);
    const detail = await call(pmo, 'GET', `/reviews/${derived.review.id}`);
    expect(detail.json.data.derivedFrom).toMatchObject({
      id: SEED_REVIEW_INIT_ID,
      reviewCode: 'RV-2026-001',
    });

    // 两种只能选一种
    const both = await call(pmo, 'POST', '/reviews', {
      title: 'x',
      kindCode: 'INIT_REVIEW',
      derivedFromReviewId: SEED_REVIEW_INIT_ID,
      rubricId: RUBRIC_INIT_ID,
    });
    expect(both.status).toBe(400);

    // 来源评审还没开评，所用版本未完成，不能派生
    const notStarted = await call(pmo, 'POST', '/reviews', {
      title: 'x',
      kindCode: 'PRE_ACCEPT_REVIEW',
      derivedFromReviewId: SEED_REVIEW_PRE_ACCEPT_ID,
    });
    expect(notStarted.status).toBe(422);
    expect(notStarted.json.code).toBe('RUBRIC_NOT_COMPLETED');

    // 都不选：没有评分模型，种类不再带默认值
    const bare = await createReview(pmo, { title: '稍后导入', kindCode: 'INIT_REVIEW' });
    expect(bare.review.rubricId).toBeNull();
    expect(bare.review.derivedFromReviewId).toBeNull();
  });

  test('only the lock holder edits; tabs of the same user share the lock', async () => {
    const { review } = await createReview(pmo, {
      title: '修改锁测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    const reviewId = review.id as string;

    const taken = await lock(pmo, reviewId);
    expect(taken.status).toBe(200);
    expect(taken.json.data.editLock).toMatchObject({
      heldByMe: true,
      holder: { userId: PMO_ID },
    });
    expect(await auditCount('REVIEW_RUBRIC_LOCK_TAKEN', reviewId)).toBe(1);

    // 同一个人的另一个页面：仍是持锁人，不重复记审计
    const tab2 = await lock(pmoTab2, reviewId);
    expect(tab2.json.data.editLock.heldByMe).toBe(true);
    expect(await auditCount('REVIEW_RUBRIC_LOCK_TAKEN', reviewId)).toBe(1);
    const schema = structuredClone(taken.json.data.rubric.schemaJson);
    schema.dimensions[0].items[0].title = '市场价值（页面二）';
    expect((await save(pmoTab2, reviewId, schema)).status).toBe(200);

    // 另一位业务管理员打开：只读，能看到谁在修改
    const other = await lock(admin2, reviewId);
    expect(other.status).toBe(200);
    expect(other.json.data.editLock.heldByMe).toBe(false);
    expect(other.json.data.editLock.holder.name).toContain('林敏');
    const expectLocked = (res: { status: number; json: { code: string } }) => {
      expect(res.status).toBe(409);
      expect(res.json.code).toBe('RUBRIC_EDIT_LOCK_REQUIRED');
    };
    expectLocked(await save(admin2, reviewId, schema));
    expectLocked(await call(admin2, 'POST', `/reviews/${reviewId}/rubric/confirm`));
    expectLocked(await call(admin2, 'PATCH', `/reviews/${reviewId}`, { rubricId: RUBRIC_GATE_ID }));
    const copilot = await app.request(
      `http://localhost:3000/api/v1/reviews/${reviewId}/rubric/copilot/chat`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '合格线改为 85 分' }),
      },
    );
    expect(copilot.status).toBe(409);
    const form = new FormData();
    form.set('name', 'x');
    form.set('file', new File([new Uint8Array([1, 2, 3])], 'x.xlsx'));
    const imported = await app.request(
      `http://localhost:3000/api/v1/reviews/${reviewId}/rubric/import-excel`,
      { method: 'POST', headers: { Authorization: `Bearer ${admin2}` }, body: form },
    );
    expect(imported.status).toBe(409);

    // 只改标题不需要锁；重复提交同一版本也不算改选
    expect((await call(admin2, 'PATCH', `/reviews/${reviewId}`, { title: '改名' })).status).toBe(
      200,
    );
    const current = (await call(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data.rubric.id;
    expect(
      (await call(admin2, 'PATCH', `/reviews/${reviewId}`, { rubricId: current })).status,
    ).toBe(200);

    // 不是持锁人，放锁不起作用
    expect((await call(admin2, 'DELETE', `/reviews/${reviewId}/rubric/lock`)).status).toBe(204);
    expect((await lock(admin2, reviewId)).json.data.editLock.heldByMe).toBe(false);

    // 持锁人离开即放锁，另一位接着取得
    expect((await call(pmo, 'DELETE', `/reviews/${reviewId}/rubric/lock`)).status).toBe(204);
    const handedOver = await lock(admin2, reviewId);
    expect(handedOver.json.data.editLock.heldByMe).toBe(true);
    expect(await auditCount('REVIEW_RUBRIC_LOCK_TAKEN', reviewId)).toBe(2);
    expectLocked(await save(pmo, reviewId, schema));
  });

  test('a lock expires 30 minutes after the last change', async () => {
    const { review } = await createReview(pmo, {
      title: '锁过期测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    const reviewId = review.id as string;
    expect((await lock(pmo, reviewId)).json.data.editLock.heldByMe).toBe(true);
    const expiresAt = new Date(
      (await call(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data.editLock.expiresAt,
    );
    const minutes = (expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);

    // 模拟过了 30 分钟没有修改
    await repos.reviews.updateReview(reviewId, {
      rubricLock: { userId: PMO_ID, expiresAt: new Date(Date.now() - 1000).toISOString() },
    });
    const view = (await call(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data;
    expect(view.editLock.heldByMe).toBe(false);
    const res = await save(pmo, reviewId, view.rubric.schemaJson);
    expect(res.status).toBe(409);
    expect(res.json.code).toBe('RUBRIC_EDIT_LOCK_REQUIRED');
    expect((await lock(admin2, reviewId)).json.data.editLock.heldByMe).toBe(true);
  });

  test('the retry rule lives in the rubric and follows into the review items', async () => {
    const projectId = await createProject();
    const created = await createReview(pmo, {
      title: '再评规则测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [projectId],
    });
    const reviewId = created.review.id as string;
    const activityId = created.items[0].activity.id as string;
    const specOf = async () =>
      (await call(pmo, 'GET', `/activities/${activityId}`)).json.data.reviewSpec.retryPolicy;
    expect(await specOf()).toEqual({
      allowRetry: true,
      maxAttempts: 2,
      attemptScoreCaps: [100, 90],
    });

    // 旧的再评约定字段不再接受（被忽略），规则仍来自评分模型
    await call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      retryPolicy: { allowRetry: false, maxAttempts: 1, attemptScoreCaps: [] },
    });
    expect((await specOf()).maxAttempts).toBe(2);

    const view = (await lock(pmo, reviewId)).json.data;
    const schema = structuredClone(view.rubric.schemaJson);
    schema.defaultRetryPolicy = {
      allowRetry: true,
      maxAttempts: 3,
      attemptScoreCaps: [100, 90, 80],
    };
    expect((await save(pmo, reviewId, schema)).status).toBe(200);
    expect(await specOf()).toEqual({
      allowRetry: true,
      maxAttempts: 3,
      attemptScoreCaps: [100, 90, 80],
    });

    // 确认时用样例求值：公式能解析、类型也对，但样例求值时除以零，不能确认
    const gate = await createReview(pmo, {
      title: '样例校验测试评审',
      kindCode: 'PRE_ACCEPT_REVIEW',
      rubricId: RUBRIC_GATE_ID,
    });
    const gateView = (await lock(pmo, gate.review.id)).json.data;
    const gateSchema = structuredClone(gateView.rubric.schemaJson);
    for (const dim of gateSchema.dimensions)
      for (const item of dim.items)
        if (item.itemId === 'rel_cov_threshold')
          item.scoring.formula = '=已完成 / (应完成 - 应完成) >= 1';
    const savedGate = await save(pmo, gate.review.id, gateSchema);
    expect(savedGate.status).toBe(200);
    expect(savedGate.json.data.formulaErrors).toEqual([]);
    const refused = await call(pmo, 'POST', `/reviews/${gate.review.id}/rubric/confirm`);
    expect(refused.status).toBe(422);
    expect(refused.json.code).toBe('RUBRIC_FORMULA_INVALID');
  });

  test('discarding a planning review deletes it, its items, tasks and own draft; codes are not reused', async () => {
    const projectId = await createProject();
    const created = await createReview(pmo, {
      title: '将被废弃的评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [projectId],
    });
    const reviewId = created.review.id as string;
    const code = created.review.reviewCode as string;
    const activityId = created.items[0].activity.id as string;
    await dispatch(reviewId);
    expect(
      (await repos.tasks.listTasks({ sourceType: 'REVIEW', sourceId: reviewId })).length,
    ).toBeGreaterThan(0);
    const view = (await lock(pmo, reviewId)).json.data;
    const schema = structuredClone(view.rubric.schemaJson);
    schema.dimensions[0].items[0].title = '市场价值（草稿）';
    const draft = await save(pmo, reviewId, schema);
    const draftId = draft.json.data.rubricId as string;
    expect(draftId).not.toBe(RUBRIC_INIT_ID);

    expect(
      (await call(expert, 'POST', `/reviews/${reviewId}/discard`, { reason: 'x' })).status,
    ).toBe(403);
    expect((await call(pmo, 'POST', `/reviews/${reviewId}/discard`, {})).status).toBe(400);
    expect(
      (await call(pmo, 'POST', `/reviews/${reviewId}/discard`, { reason: '立项计划取消' })).status,
    ).toBe(204);

    expect((await call(pmo, 'GET', `/reviews/${reviewId}`)).status).toBe(404);
    expect((await call(pmo, 'GET', `/activities/${activityId}`)).status).toBe(404);
    expect((await call(pmo, 'GET', `/rubrics/${draftId}`)).status).toBe(404);
    expect((await call(pmo, 'GET', `/rubrics/${RUBRIC_INIT_ID}`)).status).toBe(200);
    expect(await repos.tasks.listTasks({ sourceType: 'REVIEW', sourceId: reviewId })).toEqual([]);
    expect(await auditCount('REVIEW_DISCARDED', reviewId)).toBe(1);

    // 编号不复用
    const next = await createReview(pmo, { title: '下一个评审', kindCode: 'INIT_REVIEW' });
    const seqOf = (c: string) => Number(c.split('-')[2]);
    expect(seqOf(next.review.reviewCode)).toBe(seqOf(code) + 1);

    // 已开评的评审不能废弃
    const started = await call(pmo, 'POST', `/reviews/${SEED_REVIEW_INIT_ID}/discard`, {
      reason: '误操作',
    });
    expect(started.status).toBe(409);
    expect(started.json.code).toBe('INVALID_STATE_TRANSITION');
  });
});
