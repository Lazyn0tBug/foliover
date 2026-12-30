import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_BASELINE_DESIGN_ID,
  SEED_BASELINE_GATE_ID,
  SEED_BASELINE_INIT_ID,
  SEED_PROJECT_SET1_ID,
  SEED_REVIEW_BASELINE_DESIGN_ID,
  SEED_REVIEW_BASELINE_GATE_ID,
  SEED_REVIEW_BASELINE_INIT_ID,
  SEED_REVIEW_INIT_ID,
  SEED_RUBRIC_GATE_ID,
  SEED_RUBRIC_INIT_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { createReview as createReviewViaTask } from './support/review-tasks.ts';
import { scheduleItem } from './support/review-steps.ts';

/**
 * 评分模型以基线管理：每个评分模型一份初始基线，每个评审一份评审基线（选用或派生时复制而来）。
 * 覆盖：目录与权限、可选用的基线、修改只改本评审的基线、有错的公式可以保存但不能确认、
 * 确认在修改后失效、开评须确认、开评即冻结并只读、冻结的基线可被其他评审选用或派生、
 * 改选覆盖临时基线、删除评分模型。
 */
describe('review rubric baselines', () => {
  let api: ApiHarness;
  let pmo: string;
  let expert: string;

  const rubricOf = async (reviewId: string) => {
    const res = await api.call(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  const baselineOf = async (baselineId: string) => {
    const res = await api.call(pmo, 'GET', `/rubric-baselines/${baselineId}`);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  const createReview = async (body: Record<string, unknown>) => {
    const res = await createReviewViaTask(api, pmo, body as any);
    expect(res.status).toBe(200);
    return res.json.data.review.id as string;
  };

  /** 改一个评估项的名称，作为一次修改 */
  const renameFirstItem = (schema: any, title: string) => {
    const next = structuredClone(schema);
    next.dimensions[0].items[0].title = title;
    return next;
  };

  const save = (reviewId: string, revision: number, schemaJson: unknown) =>
    api.call(pmo, 'PUT', `/reviews/${reviewId}/rubric`, { revision, schemaJson });

  const confirm = (reviewId: string, revision: number) =>
    api.call(pmo, 'POST', `/reviews/${reviewId}/rubric/confirm`, { revision });

  beforeAll(async () => {
    api = await createApiHarness('review-rubric');
    pmo = await api.login('pmo');
    expert = await api.login('zhang_arch');
  });

  afterAll(async () => {
    await api.close();
  });

  test('the directory lists each model with its initial and review baselines; only BIZ_ADMIN changes', async () => {
    const list = await api.call(expert, 'GET', '/rubrics?pageSize=50');
    expect(list.status).toBe(200);
    const items = list.json.data.items as any[];
    const init = items.find((m) => m.code === 'RUBRIC_INIT_SCORE');
    expect(init).toMatchObject({
      id: SEED_RUBRIC_INIT_ID,
      initialBaseline: { baselineId: SEED_BASELINE_INIT_ID, revision: 1, confirmed: true },
      boundReview: null,
    });
    expect(init.reviewBaselines).toEqual([
      expect.objectContaining({
        baselineId: SEED_REVIEW_BASELINE_INIT_ID,
        reviewCode: 'RV-2026-001',
        frozen: true,
      }),
    ]);
    const gate = items.find((m) => m.code === 'RUBRIC_GATE_RELEASE');
    expect(gate.reviewBaselines[0]).toMatchObject({
      baselineId: SEED_REVIEW_BASELINE_GATE_ID,
      frozen: false,
    });
    // 专家能看模型与基线，不能看可选用列表（那是给业务管理员选用的）
    expect((await api.call(expert, 'GET', `/rubrics/${SEED_RUBRIC_INIT_ID}`)).status).toBe(200);
    expect(
      (await api.call(expert, 'GET', `/rubric-baselines/${SEED_REVIEW_BASELINE_INIT_ID}`)).status,
    ).toBe(200);
    expect((await api.call(expert, 'GET', '/rubric-baselines/selectable')).status).toBe(403);

    const reviewId = await createReview({
      title: '权限测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    expect((await api.call(expert, 'GET', `/reviews/${reviewId}/rubric`)).status).toBe(403);
    expect(
      (
        await api.call(expert, 'PUT', `/reviews/${reviewId}/rubric`, {
          revision: 1,
          schemaJson: {},
        })
      ).status,
    ).toBe(403);
    expect((await api.call(expert, 'DELETE', `/rubrics/${SEED_RUBRIC_INIT_ID}`)).status).toBe(403);
    // 修改锁与旧的增改接口已经取消
    expect((await api.call(pmo, 'POST', `/reviews/${reviewId}/rubric/lock`)).status).toBe(404);
    expect(
      (await api.call(pmo, 'POST', `/rubrics/${SEED_RUBRIC_INIT_ID}/publish`, {})).status,
    ).toBe(404);
  });

  test('selectable baselines are initial baselines and frozen review baselines, same kind first', async () => {
    const res = await api.call(pmo, 'GET', '/rubric-baselines/selectable?kindCode=DESIGN_REVIEW');
    expect(res.status).toBe(200);
    const ids = (res.json.data.items as any[]).map((b) => b.baselineId);
    expect(ids).toContain(SEED_BASELINE_INIT_ID);
    expect(ids).toContain(SEED_BASELINE_DESIGN_ID);
    expect(ids).toContain(SEED_BASELINE_GATE_ID);
    expect(ids).toContain(SEED_REVIEW_BASELINE_INIT_ID);
    // 筹备中评审的临时基线不能选用
    expect(ids).not.toContain(SEED_REVIEW_BASELINE_GATE_ID);
    // 同种类（设计评审）的评审基线排在最前，初始基线排在评审基线之后
    expect(ids[0]).toBe(SEED_REVIEW_BASELINE_DESIGN_ID);
    expect(ids.indexOf(SEED_REVIEW_BASELINE_INIT_ID)).toBeLessThan(
      ids.indexOf(SEED_BASELINE_INIT_ID),
    );
  });

  test('edits change only the review baseline; the source stays as it was', async () => {
    const reviewId = await createReview({
      title: '修改测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    const before = await rubricOf(reviewId);
    expect(before.locked).toBe(false);
    expect(before.boundRubricId).toBeNull();
    expect(before.baseline).toMatchObject({
      rubricId: SEED_RUBRIC_INIT_ID,
      kind: 'REVIEW',
      frozen: false,
      revision: 1,
      copiedFromBaselineId: SEED_BASELINE_INIT_ID,
    });
    const reviewBaselineId = before.baseline.baselineId as string;
    expect(reviewBaselineId).not.toBe(SEED_BASELINE_INIT_ID);

    const first = await save(
      reviewId,
      1,
      renameFirstItem(before.baseline.schemaJson, '市场价值（修改一）'),
    );
    expect(first.status).toBe(200);
    expect(first.json.data).toMatchObject({ baselineId: reviewBaselineId, revision: 2 });
    const second = await save(
      reviewId,
      2,
      renameFirstItem(before.baseline.schemaJson, '市场价值（修改二）'),
    );
    expect(second.json.data).toMatchObject({ baselineId: reviewBaselineId, revision: 3 });

    const after = await rubricOf(reviewId);
    expect(after.baseline.schemaJson.dimensions[0].items[0].title).toBe('市场价值（修改二）');
    // 初始基线不变
    const source = await baselineOf(SEED_BASELINE_INIT_ID);
    expect(source.revision).toBe(1);
    expect(source.schemaJson.dimensions[0].items[0].title).not.toBe('市场价值（修改二）');
  });

  test('a broken formula can be saved but not confirmed; confirmation lapses after an edit', async () => {
    const reviewId = await createReview({
      title: '公式确认测试评审',
      kindCode: 'PRE_ACCEPT_REVIEW',
      baselineId: SEED_BASELINE_GATE_ID,
    });
    const before = await rubricOf(reviewId);
    const broken = structuredClone(before.baseline.schemaJson);
    const items = broken.dimensions.flatMap((d: any) => d.items);
    const objective = items.find((i: any) => i.itemId === 'rel_cov_threshold');
    objective.scoring.formula = '完成率 >=';

    const saved = await save(reviewId, before.baseline.revision, broken);
    expect(saved.status).toBe(200);
    expect(saved.json.data.formulaErrors).toHaveLength(1);
    expect(saved.json.data.formulaErrors[0].itemId).toBe('rel_cov_threshold');

    // 试算：有错的公式时只列出错误，不给结果
    const sim = await api.call(
      pmo,
      'POST',
      `/rubric-baselines/${saved.json.data.baselineId}/simulate`,
      {},
    );
    expect(sim.status).toBe(200);
    expect(sim.json.data.formulaErrors).toHaveLength(1);
    expect(sim.json.data.results).toEqual([]);

    const refused = await confirm(reviewId, saved.json.data.revision);
    expect(refused.status).toBe(422);
    expect(refused.json.code).toBe('RUBRIC_FORMULA_INVALID');

    objective.scoring.formula = '=完成率 >= 90';
    const fixed = await save(reviewId, saved.json.data.revision, broken);
    expect(fixed.status).toBe(200);
    expect(fixed.json.data.formulaErrors).toEqual([]);
    expect(fixed.json.data.baselineId).toBe(saved.json.data.baselineId);

    const ok = await confirm(reviewId, fixed.json.data.revision);
    expect(ok.status).toBe(200);
    expect(ok.json.data.baseline.confirmation).toMatchObject({
      current: true,
      confirmedRevision: fixed.json.data.revision,
      confirmedBy: SEED_USER_IDS.pmo,
    });

    // 确认后再修改，须重新确认
    objective.scoring.formula = '完成率 >= 95';
    const edited = await save(reviewId, fixed.json.data.revision, broken);
    expect(edited.status).toBe(200);
    expect((await rubricOf(reviewId)).baseline.confirmation.current).toBe(false);
  });

  test('starting needs a confirmation, freezes the baseline and makes it read-only and selectable', async () => {
    const project = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-V73-A',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '评分模型冻结测试项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(project.status).toBe(200);
    const created = await createReviewViaTask(api, pmo, {
      title: '开评冻结测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [project.json.data.id],
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    const activityId = created.json.data.items[0].activity.id as string;
    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 10 },
    });
    const plan = preview.json.data;
    const dispatched = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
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

    // 本评审的临时基线（未冻结），其他评审不能选用
    const before = await rubricOf(reviewId);
    const saved = await save(
      reviewId,
      before.baseline.revision,
      renameFirstItem(before.baseline.schemaJson, '市场价值（开评版）'),
    );
    expect(saved.status).toBe(200);
    const ownId = saved.json.data.baselineId as string;
    const notSelectable = await createReviewViaTask(api, pmo, {
      title: '选用临时基线',
      kindCode: 'INIT_REVIEW',
      baselineId: ownId,
    });
    expect(notSelectable.status).toBe(422);
    expect(notSelectable.json.code).toBe('RUBRIC_NOT_COMPLETED');

    // 没确认不能开评，也不会建出节点
    await scheduleItem(api, pmo, { activityId: activityId });
    const blocked = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(blocked.status).toBe(422);
    expect(blocked.json.code).toBe('RUBRIC_NOT_CONFIRMED');
    expect(
      (await api.call(pmo, 'GET', `/activities/${activityId}`)).json.data.executions,
    ).toHaveLength(0);

    expect((await confirm(reviewId, saved.json.data.revision)).status).toBe(200);
    await scheduleItem(api, pmo, { activityId: activityId });
    const started = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(started.status).toBe(200);

    // 开评即冻结：基线有冻结时间，评审只读，改选也被拒绝
    const frozen = await baselineOf(ownId);
    expect(frozen.frozen).toBe(true);
    expect(frozen.frozenAt).toBeTruthy();
    const locked = await rubricOf(reviewId);
    expect(locked.locked).toBe(true);
    const lockedSave = await save(reviewId, frozen.revision, frozen.schemaJson);
    expect(lockedSave.status).toBe(409);
    expect(lockedSave.json.code).toBe('REVIEW_RUBRIC_LOCKED');
    const lockedSwitch = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      baselineId: SEED_BASELINE_DESIGN_ID,
    });
    expect(lockedSwitch.status).toBe(409);
    expect(lockedSwitch.json.code).toBe('REVIEW_RUBRIC_LOCKED');

    const audit = await api.call(
      pmo,
      'GET',
      `/admin/audit-logs?action=RUBRIC_BASELINE_FROZEN&targetId=${reviewId}`,
    );
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.json.data)).toContain(ownId);

    // 冻结的基线可被其他评审选用，也可以派生自这次评审；两者各复制一份，冻结的那份不变
    const reuse = await createReview({
      title: '选用冻结基线',
      kindCode: 'INIT_REVIEW',
      baselineId: ownId,
    });
    expect((await rubricOf(reuse)).baseline).toMatchObject({
      copiedFromBaselineId: ownId,
      frozen: false,
    });
    const derived = await createReview({
      title: '派生评审',
      kindCode: 'INIT_REVIEW',
      derivedFromReviewId: reviewId,
    });
    const derivedBaseline = (await rubricOf(derived)).baseline;
    expect(derivedBaseline.copiedFromBaselineId).toBe(ownId);
    expect(derivedBaseline.schemaJson.dimensions[0].items[0].title).toBe('市场价值（开评版）');
    expect((await baselineOf(ownId)).revision).toBe(frozen.revision);

    // 删除评分模型：还有评审基线时不能删
    const inUse = await api.call(pmo, 'DELETE', `/rubrics/${SEED_RUBRIC_INIT_ID}`);
    expect(inUse.status).toBe(409);
    expect(inUse.json.code).toBe('RUBRIC_IN_USE');
  });

  test('reselecting overwrites the temporary baseline; reviews edit their own copies in parallel', async () => {
    const reviewId = await createReview({
      title: '改选测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    const before = await rubricOf(reviewId);
    const saved = await save(
      reviewId,
      before.baseline.revision,
      renameFirstItem(before.baseline.schemaJson, '市场价值（将被覆盖）'),
    );
    expect(saved.status).toBe(200);
    expect((await confirm(reviewId, saved.json.data.revision)).status).toBe(200);

    const switched = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      baselineId: SEED_REVIEW_BASELINE_INIT_ID,
    });
    expect(switched.status).toBe(200);
    const after = await rubricOf(reviewId);
    // 还是本评审的同一份基线：内容被所选基线覆盖，修订号加一，确认失效
    expect(after.baseline).toMatchObject({
      baselineId: saved.json.data.baselineId,
      copiedFromBaselineId: SEED_REVIEW_BASELINE_INIT_ID,
      revision: saved.json.data.revision + 1,
    });
    expect(after.baseline.confirmation.current).toBe(false);
    expect(after.baseline.schemaJson.dimensions[0].items[0].title).not.toBe('市场价值（将被覆盖）');

    // 两个评审同时从同一份基线开始修改：各改各的副本，互不冲突
    const a = await createReview({
      title: '并发甲',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    const b = await createReview({
      title: '并发乙',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    const ra = await rubricOf(a);
    const rb = await rubricOf(b);
    expect(ra.baseline.baselineId).not.toBe(rb.baseline.baselineId);
    const [sa, sb] = await Promise.all([
      save(a, ra.baseline.revision, renameFirstItem(ra.baseline.schemaJson, '甲')),
      save(b, rb.baseline.revision, renameFirstItem(rb.baseline.schemaJson, '乙')),
    ]);
    expect(sa.status).toBe(200);
    expect(sb.status).toBe(200);

    // 种子评审仍用它冻结的基线
    expect((await rubricOf(SEED_REVIEW_INIT_ID)).baseline).toMatchObject({
      baselineId: SEED_REVIEW_BASELINE_INIT_ID,
      code: 'RUBRIC_INIT_SCORE',
      frozen: true,
    });
  });

  test('a model with only its initial baseline and no references can be deleted', async () => {
    const created = await api.call(pmo, 'POST', '/rubrics', { name: '待删除的评分模型' });
    expect(created.status).toBe(200);
    expect(created.json.data).toMatchObject({ kind: 'INITIAL', revision: 1 });
    const rubricId = created.json.data.rubricId as string;
    const removed = await api.call(pmo, 'DELETE', `/rubrics/${rubricId}`);
    expect(removed.status).toBe(200);
    expect(removed.json.data).toEqual({ deleted: true, rubricId });
    expect((await api.call(pmo, 'GET', `/rubrics/${rubricId}`)).status).toBe(404);
    expect((await api.call(pmo, 'DELETE', `/rubrics/${SEED_RUBRIC_GATE_ID}`)).json.code).toBe(
      'RUBRIC_IN_USE',
    );
  });
});
