import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301'; // RUBRIC_INIT_SCORE v1，无客观项
const RUBRIC_GATE_ID = '33333333-3333-4333-8333-333333333303'; // RUBRIC_GATE_RELEASE v1，有客观项
const SEED_REVIEW_INIT_ID = '77777777-7777-4777-8777-777777777701';
const CHEN_ID = '11111111-1111-4111-8111-111111111107';

/**
 * v7.3/v7.4：评分模型只有内容与版本号；修改、确认与锁定都在评审上，修改须先取得修改锁。
 * 覆盖：第一次修改复制为同一模型的新版本、之后原地修改、没取锁不能改、
 * 有错的公式可以保存但不能确认、确认在修改后失效、开评须确认、开评即完成并锁定、
 * 完成的版本可被其他评审选用或派生、改选时删除没用过的修改版本、
 * 并发修改时版本号不重复、删除接口与权限。
 */
describe('v7.3 review rubric', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo: string;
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

  const login = async (username: string) => {
    const res = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD }),
    });
    const json = (await res.json()) as { data: { sessionToken: string } };
    return json.data.sessionToken;
  };

  const rubricOf = async (reviewId: string) => {
    const res = await call(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  const createReview = async (body: Record<string, unknown>) => {
    const res = await call(pmo, 'POST', '/reviews', body);
    expect(res.status).toBe(200);
    return res.json.data.review.id as string;
  };

  /** 改一个评估项的名称，作为一次修改 */
  const renameFirstItem = (schema: any, title: string) => {
    const next = structuredClone(schema);
    next.dimensions[0].items[0].title = title;
    return next;
  };

  const save = (reviewId: string, schemaJson: unknown) =>
    call(pmo, 'PUT', `/reviews/${reviewId}/rubric`, { schemaJson });

  const confirm = (reviewId: string) => call(pmo, 'POST', `/reviews/${reviewId}/rubric/confirm`);

  /** v7.4：业务管理员打开评审的评分模型即取得修改锁 */
  const openRubric = async (reviewId: string) => {
    const res = await call(pmo, 'POST', `/reviews/${reviewId}/rubric/lock`);
    expect(res.status).toBe(200);
    expect(res.json.data.editLock.heldByMe).toBe(true);
    return res.json.data;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v73-rubric-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v73-rubric.sqlite'),
    });
    app = createApiApp(repos);
    pmo = await login('pmo');
    expert = await login('zhang_arch');
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('the directory groups versions by model; experts can read, only BIZ_ADMIN changes', async () => {
    const list = await call(expert, 'GET', '/rubrics?pageSize=50');
    expect(list.status).toBe(200);
    const init = (list.json.data.items as any[]).find((m) => m.code === 'RUBRIC_INIT_SCORE');
    expect(init.versions).toHaveLength(1);
    expect(init.versions[0]).toMatchObject({ id: RUBRIC_INIT_ID, version: 1, completed: true });

    const reviewId = await createReview({
      title: '权限测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    expect((await call(expert, 'GET', `/reviews/${reviewId}/rubric`)).status).toBe(403);
    expect((await call(expert, 'POST', `/reviews/${reviewId}/rubric/lock`)).status).toBe(403);
    expect(
      (await call(expert, 'PUT', `/reviews/${reviewId}/rubric`, { schemaJson: {} })).status,
    ).toBe(403);
    expect((await call(expert, 'DELETE', `/rubrics/${RUBRIC_INIT_ID}`)).status).toBe(403);
    // 旧的评分模型增改接口已经取消
    expect((await call(pmo, 'POST', `/rubrics/${RUBRIC_INIT_ID}/publish`, {})).status).toBe(404);
  });

  test('first edit copies to the next version of the same model; later edits are in place', async () => {
    const reviewId = await createReview({
      title: '修改测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    const before = await rubricOf(reviewId);
    expect(before.rubric.id).toBe(RUBRIC_INIT_ID);
    expect(before.owned).toBe(false);
    expect(before.locked).toBe(false);
    // 只读取（GET）不持有锁；没取锁不能改
    expect(before.editLock.heldByMe).toBe(false);
    const noLock = await save(reviewId, renameFirstItem(before.rubric.schemaJson, 'x'));
    expect(noLock.status).toBe(409);
    expect(noLock.json.code).toBe('RUBRIC_EDIT_LOCK_REQUIRED');
    await openRubric(reviewId);

    const first = await save(
      reviewId,
      renameFirstItem(before.rubric.schemaJson, '市场价值（修改一）'),
    );
    expect(first.status).toBe(200);
    expect(first.json.data.rubricId).not.toBe(RUBRIC_INIT_ID);
    expect(first.json.data.version).toBeGreaterThan(1);
    const copy = (await call(pmo, 'GET', `/rubrics/${first.json.data.rubricId}`)).json.data;
    expect(copy.code).toBe('RUBRIC_INIT_SCORE');
    expect(copy.completedAt).toBeNull();
    expect(copy.sourceType).toBe('CLONE');
    // 原版本不变
    const original = (await call(pmo, 'GET', `/rubrics/${RUBRIC_INIT_ID}`)).json.data;
    expect(original.schemaJson.dimensions[0].items[0].title).not.toBe('市场价值（修改一）');

    const second = await save(reviewId, renameFirstItem(copy.schemaJson, '市场价值（修改二）'));
    expect(second.status).toBe(200);
    expect(second.json.data.rubricId).toBe(first.json.data.rubricId);
    expect(second.json.data.version).toBe(first.json.data.version);
    expect(second.json.data.revision).toBeUndefined();

    const after = await rubricOf(reviewId);
    expect(after.owned).toBe(true);
    expect(after.rubric.version).toBe(first.json.data.version);
  });

  test('a broken formula can be saved but not confirmed; confirmation lapses after an edit', async () => {
    const reviewId = await createReview({
      title: '公式确认测试评审',
      kindCode: 'PRE_ACCEPT_REVIEW',
      rubricId: RUBRIC_GATE_ID,
    });
    const before = await openRubric(reviewId);
    const broken = structuredClone(before.rubric.schemaJson);
    const items = broken.dimensions.flatMap((d: any) => d.items);
    const objective = items.find((i: any) => i.itemId === 'rel_cov_threshold');
    objective.scoring.formula = '完成率 >=';

    const saved = await save(reviewId, broken);
    expect(saved.status).toBe(200);
    expect(saved.json.data.formulaErrors).toHaveLength(1);
    expect(saved.json.data.formulaErrors[0].itemId).toBe('rel_cov_threshold');

    // 试算：有错的公式时只列出错误，不给结果
    const sim = await call(pmo, 'POST', `/rubrics/${saved.json.data.rubricId}/simulate`, {});
    expect(sim.status).toBe(200);
    expect(sim.json.data.formulaErrors).toHaveLength(1);
    expect(sim.json.data.results).toEqual([]);

    const refused = await confirm(reviewId);
    expect(refused.status).toBe(422);
    expect(refused.json.code).toBe('RUBRIC_FORMULA_INVALID');

    objective.scoring.formula = '=完成率 >= 90';
    const fixed = await save(reviewId, broken);
    expect(fixed.status).toBe(200);
    expect(fixed.json.data.formulaErrors).toEqual([]);
    expect(fixed.json.data.rubricId).toBe(saved.json.data.rubricId);

    const ok = await confirm(reviewId);
    expect(ok.status).toBe(200);
    expect(ok.json.data.confirmation.current).toBe(true);
    expect(ok.json.data.confirmation.confirmedRevision).toBeUndefined();

    // 确认后再修改，须重新确认
    objective.scoring.formula = '完成率 >= 95';
    const edited = await save(reviewId, broken);
    expect(edited.status).toBe(200);
    expect((await rubricOf(reviewId)).confirmation.current).toBe(false);
  });

  test('starting needs a confirmation, completes the version and locks it', async () => {
    const project = await call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-V73-A',
      name: '评分模型锁定测试项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: CHEN_ID,
      currentStageCode: 'INITIATION',
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(project.status).toBe(200);
    const created = await call(pmo, 'POST', '/reviews', {
      title: '开评锁定测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [project.json.data.id],
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    const activityId = created.json.data.items[0].activity.id as string;
    const preview = await call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 10 },
    });
    const plan = preview.json.data;
    const dispatched = await call(pmo, 'POST', '/tasks/dispatch/confirm', {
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
    expect(dispatched.status).toBe(200);

    // 修改出本评审的版本（编辑中），其他评审不能选用
    const before = await openRubric(reviewId);
    const saved = await save(
      reviewId,
      renameFirstItem(before.rubric.schemaJson, '市场价值（开评版）'),
    );
    expect(saved.status).toBe(200);
    const ownedId = saved.json.data.rubricId as string;
    const notSelectable = await call(pmo, 'POST', '/reviews', {
      title: '选用编辑中版本',
      kindCode: 'INIT_REVIEW',
      rubricId: ownedId,
    });
    expect(notSelectable.status).toBe(422);
    expect(notSelectable.json.code).toBe('RUBRIC_NOT_COMPLETED');

    // 没确认不能开评，也不会建出节点
    const blocked = await call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(blocked.status).toBe(422);
    expect(blocked.json.code).toBe('RUBRIC_NOT_CONFIRMED');
    expect((await call(pmo, 'GET', `/activities/${activityId}`)).json.data.executions).toHaveLength(
      0,
    );

    expect((await confirm(reviewId)).status).toBe(200);
    const started = await call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(started.status).toBe(200);

    // 开评即完成：版本有完成时间，评审只读
    const completed = (await call(pmo, 'GET', `/rubrics/${ownedId}`)).json.data;
    expect(completed.completedAt).toBeTruthy();
    const locked = await rubricOf(reviewId);
    expect(locked.locked).toBe(true);
    // 开评即释放修改锁，也不能再取
    expect(locked.editLock.heldByMe).toBe(false);
    expect((await call(pmo, 'POST', `/reviews/${reviewId}/rubric/lock`)).status).toBe(409);
    const lockedSave = await save(reviewId, completed.schemaJson);
    expect(lockedSave.status).toBe(409);
    expect(lockedSave.json.code).toBe('REVIEW_RUBRIC_LOCKED');
    const lockedSwitch = await call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      rubricId: RUBRIC_INIT_ID,
    });
    expect(lockedSwitch.status).toBe(409);
    expect(lockedSwitch.json.code).toBe('REVIEW_RUBRIC_LOCKED');

    const audit = await call(
      pmo,
      'GET',
      `/admin/audit-logs?action=RUBRIC_COMPLETED&targetId=${ownedId}`,
    );
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.json.data)).toContain('RUBRIC_COMPLETED');

    // 完成的版本可被其他评审选用，也可以派生自这次评审
    const reuse = await createReview({
      title: '选用完成版本',
      kindCode: 'INIT_REVIEW',
      rubricId: ownedId,
    });
    expect((await rubricOf(reuse)).rubric.id).toBe(ownedId);
    const derived = await createReview({
      title: '派生评审',
      kindCode: 'INIT_REVIEW',
      derivedFromReviewId: reviewId,
    });
    expect((await rubricOf(derived)).rubric.id).toBe(ownedId);

    // 删除接口：在用的版本不能删
    const inUse = await call(pmo, 'DELETE', `/rubrics/${ownedId}`);
    expect(inUse.status).toBe(409);
    expect(inUse.json.code).toBe('RUBRIC_IN_USE');
  });

  test('reselecting drops an unused edited version; parallel edits get distinct versions', async () => {
    const reviewId = await createReview({
      title: '改选测试评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    const before = await openRubric(reviewId);
    const saved = await save(
      reviewId,
      renameFirstItem(before.rubric.schemaJson, '市场价值（将被丢弃）'),
    );
    expect(saved.status).toBe(200);
    const draftId = saved.json.data.rubricId as string;
    expect((await confirm(reviewId)).status).toBe(200);

    const switched = await call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      rubricId: RUBRIC_INIT_ID,
    });
    expect(switched.status).toBe(200);
    const after = await rubricOf(reviewId);
    expect(after.rubric.id).toBe(RUBRIC_INIT_ID);
    expect(after.owned).toBe(false);
    expect(after.confirmation.current).toBe(false);
    expect((await call(pmo, 'GET', `/rubrics/${draftId}`)).status).toBe(404);

    // 两个评审同时从同一版本开始修改，各得一个不重复的新版本号
    const a = await createReview({
      title: '并发甲',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    const b = await createReview({
      title: '并发乙',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
    });
    const ra = await openRubric(a);
    const rb = await openRubric(b);
    const [sa, sb] = await Promise.all([
      save(a, renameFirstItem(ra.rubric.schemaJson, '甲')),
      save(b, renameFirstItem(rb.rubric.schemaJson, '乙')),
    ]);
    expect(sa.status).toBe(200);
    expect(sb.status).toBe(200);
    expect(sa.json.data.version).not.toBe(sb.json.data.version);

    // 种子评审仍在用最初版本
    expect((await call(pmo, 'DELETE', `/rubrics/${RUBRIC_INIT_ID}`)).json.code).toBe(
      'RUBRIC_IN_USE',
    );
    expect((await rubricOf(SEED_REVIEW_INIT_ID)).rubric.code).toBe('RUBRIC_INIT_SCORE');
  });
});
