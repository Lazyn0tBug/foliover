import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_BASELINE_GATE_ID,
  SEED_BASELINE_INIT_ID,
  SEED_PROJECT_SET1_ID,
  SEED_REVIEW_BASELINE_GATE_ID,
  SEED_REVIEW_BASELINE_INIT_ID,
  SEED_REVIEW_INIT_ID,
  SEED_REVIEW_PRE_ACCEPT_ID,
  SEED_RUBRIC_INIT_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { createReview as createReviewViaTask, discardReview } from './support/review-tasks.ts';

/**
 * 评审派生与选用基线、多人修改评审基线（修订号冲突）、多次确认、再评规则跟随基线、
 * 废弃评审、评审编号计数。
 */
describe('review derive, review baseline edits and discard', () => {
  let api: ApiHarness;
  let pmo: string;
  let admin2: string;
  let expert: string;

  const createReview = async (token: string, body: Record<string, unknown>) => {
    const res = await createReviewViaTask(api, token, body as any);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  const view = async (token: string, reviewId: string) => {
    const res = await api.call(token, 'GET', `/reviews/${reviewId}/rubric`);
    expect(res.status).toBe(200);
    return res.json.data;
  };

  const save = (token: string, reviewId: string, revision: number, schemaJson: unknown) =>
    api.call(token, 'PUT', `/reviews/${reviewId}/rubric`, { revision, schemaJson });

  const confirm = (token: string, reviewId: string, revision: number) =>
    api.call(token, 'POST', `/reviews/${reviewId}/rubric/confirm`, { revision });

  const auditCount = async (action: string, targetId: string) => {
    const res = await api.call(
      pmo,
      'GET',
      `/admin/audit-logs?action=${action}&targetId=${targetId}`,
    );
    expect(res.status).toBe(200);
    const data = res.json.data;
    return (Array.isArray(data) ? data : data.items).length as number;
  };

  let projectSeq = 0;
  const createProject = async () => {
    projectSeq += 1;
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: `PRJ-V74-${projectSeq}`,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `v7.4 测试项目 ${projectSeq}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const dispatch = async (reviewId: string) => {
    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 10 },
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    const res = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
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
    api = await createApiHarness('derive-baseline');
    pmo = await api.login('pmo');
    expert = await api.login('zhang_arch');

    // 第二位业务管理员：业务管理员新增人员，系统管理员授权
    const sys = await api.login('admin');
    const created = await api.call<{ id: string }>(pmo, 'POST', '/admin/users', {
      username: 'biz_admin_2',
      displayName: '周宁（第二位业务管理员）',
      empNo: 'E7402',
      deptCode: 'DEPT_PMO',
      industryCode: 'IND_GOV',
      isExpert: false,
      initPassword: 'InitPass@2026',
    });
    expect(created.status).toBe(200);
    const granted = await api.call(sys, 'PUT', `/admin/users/${created.json.data.id}/biz-admin`, {
      granted: true,
    });
    expect(granted.status).toBe(200);
    admin2 = await api.login('biz_admin_2', 'InitPass@2026');
    const changed = await api.call(admin2, 'POST', '/auth/change-password', {
      oldPassword: 'InitPass@2026',
      newPassword: 'ChangedPass@2026',
    });
    expect(changed.status).toBe(200);
  });

  afterAll(async () => {
    await api.close();
  });

  test('a review is derived from a started review, picks a baseline, or starts without one', async () => {
    const derived = await createReview(pmo, {
      title: '27 年第一批立项评审',
      kindCode: 'INIT_REVIEW',
      derivedFromReviewId: SEED_REVIEW_INIT_ID,
    });
    expect(derived.review.derivedFromReviewId).toBe(SEED_REVIEW_INIT_ID);
    // 派生：复制来源评审已冻结的基线，成为本评审的临时基线，同一个评分模型
    expect(derived.rubricMeta).toMatchObject({
      rubricId: SEED_RUBRIC_INIT_ID,
      revision: 1,
      frozen: false,
      confirmed: false,
    });
    expect(derived.rubricMeta.baselineId).not.toBe(SEED_REVIEW_BASELINE_INIT_ID);
    const derivedRubric = await view(pmo, derived.review.id);
    expect(derivedRubric.baseline).toMatchObject({
      kind: 'REVIEW',
      reviewId: derived.review.id,
      copiedFromBaselineId: SEED_REVIEW_BASELINE_INIT_ID,
      sourceType: 'CLONE',
    });
    expect(derivedRubric.baseline.sourceMetaJson).toMatchObject({
      copiedFromBaselineId: SEED_REVIEW_BASELINE_INIT_ID,
      copiedFromKind: 'REVIEW',
    });
    const detail = await api.call(pmo, 'GET', `/reviews/${derived.review.id}`);
    expect(detail.json.data.derivedFrom).toMatchObject({
      id: SEED_REVIEW_INIT_ID,
      reviewCode: 'RV-2026-001',
    });
    // 复制不改动来源：来源评审的基线仍是冻结的那一份
    const source = await api.call(pmo, 'GET', `/rubric-baselines/${SEED_REVIEW_BASELINE_INIT_ID}`);
    expect(source.json.data).toMatchObject({ frozen: true, revision: 1 });

    // 选用初始基线
    const picked = await createReview(pmo, {
      title: '选用初始基线',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    expect(picked.rubricMeta.rubricId).toBe(SEED_RUBRIC_INIT_ID);
    expect((await view(pmo, picked.review.id)).baseline.copiedFromBaselineId).toBe(
      SEED_BASELINE_INIT_ID,
    );

    // 来源评审还没开评，基线未冻结，不能派生；它的临时基线也不能直接选用
    const notStarted = await createReviewViaTask(api, pmo, {
      title: 'x',
      kindCode: 'PRE_ACCEPT_REVIEW',
      derivedFromReviewId: SEED_REVIEW_PRE_ACCEPT_ID,
    });
    expect(notStarted.status).toBe(422);
    expect(notStarted.json.code).toBe('RUBRIC_NOT_COMPLETED');
    const temporary = await createReviewViaTask(api, pmo, {
      title: 'x',
      kindCode: 'PRE_ACCEPT_REVIEW',
      baselineId: SEED_REVIEW_BASELINE_GATE_ID,
    });
    expect(temporary.status).toBe(422);
    expect(temporary.json.code).toBe('RUBRIC_NOT_COMPLETED');

    // 都不选：评分模型取评审任务上的，模板没有默认评分模型时就没有
    const bare = await createReview(pmo, { title: '稍后导入', kindCode: 'INIT_REVIEW' });
    expect(bare.rubricMeta).toBeNull();
    expect(bare.review.derivedFromReviewId).toBeNull();
    expect((await view(pmo, bare.review.id)).baseline).toBeNull();
  });

  test('two admins edit the same temporary baseline: the later stale save gets a version conflict', async () => {
    const { review } = await createReview(pmo, {
      title: '多人修改测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    const reviewId = review.id as string;
    const mine = await view(pmo, reviewId);
    const theirs = await view(admin2, reviewId);
    expect(mine.locked).toBe(false);
    expect(theirs.baseline.revision).toBe(mine.baseline.revision);
    const base = mine.baseline.revision as number;

    const schema = structuredClone(mine.baseline.schemaJson);
    schema.dimensions[0].items[0].title = '市场价值（业务管理员一）';
    const first = await save(pmo, reviewId, base, schema);
    expect(first.status).toBe(200);
    expect(first.json.data.revision).toBe(base + 1);

    // 第二位按打开时的修订号保存：被拒绝，内容不变
    const stale = await save(admin2, reviewId, base, theirs.baseline.schemaJson);
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe('VERSION_CONFLICT');
    expect((await view(pmo, reviewId)).baseline.schemaJson.dimensions[0].items[0].title).toBe(
      '市场价值（业务管理员一）',
    );

    // 确认也按修订号：旧修订号被拒绝，当前修订号可以确认
    const staleConfirm = await confirm(admin2, reviewId, base);
    expect(staleConfirm.status).toBe(409);
    expect(staleConfirm.json.code).toBe('VERSION_CONFLICT');
    const confirmed = await confirm(admin2, reviewId, base + 1);
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.data.baseline.confirmation).toMatchObject({
      confirmedRevision: base + 1,
      current: true,
    });
    expect(await auditCount('RUBRIC_BASELINE_CONFIRMED', reviewId)).toBe(1);

    // 确认后仍可修改；修改后确认失效，可以再次确认
    schema.dimensions[0].items[0].title = '市场价值（确认后再改）';
    const again = await save(pmo, reviewId, base + 1, schema);
    expect(again.status).toBe(200);
    expect((await view(pmo, reviewId)).baseline.confirmation.current).toBe(false);
    expect((await confirm(pmo, reviewId, base + 2)).status).toBe(200);
    expect(await auditCount('RUBRIC_BASELINE_CONFIRMED', reviewId)).toBe(2);

    // 重复提交同一份来源基线不算改选；改选另一份基线时内容被覆盖、修订号加一、确认失效
    expect(
      (
        await api.call(admin2, 'PATCH', `/reviews/${reviewId}`, {
          baselineId: SEED_BASELINE_INIT_ID,
        })
      ).status,
    ).toBe(200);
    expect((await view(pmo, reviewId)).baseline.revision).toBe(base + 2);
    const reselected = await api.call(admin2, 'PATCH', `/reviews/${reviewId}`, {
      baselineId: SEED_REVIEW_BASELINE_INIT_ID,
    });
    expect(reselected.status).toBe(200);
    const after = await view(pmo, reviewId);
    expect(after.baseline).toMatchObject({
      revision: base + 3,
      copiedFromBaselineId: SEED_REVIEW_BASELINE_INIT_ID,
    });
    expect(after.baseline.confirmation.current).toBe(false);

    // 已有基线时不能清空
    const cleared = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, { baselineId: null });
    expect(cleared.status).toBe(400);

    // 只改标题与评分模型无关
    expect(
      (await api.call(admin2, 'PATCH', `/reviews/${reviewId}`, { title: '改名' })).status,
    ).toBe(200);
    expect((await view(pmo, reviewId)).baseline.revision).toBe(base + 3);
  });

  test('the review rule follows the selected review model; the baseline carries no retry rule', async () => {
    const projectId = await createProject();
    const created = await createReview(pmo, {
      title: '评审规则测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [projectId],
    });
    const reviewId = created.review.id as string;
    const activityId = created.items[0].activity.id as string;
    const ruleOf = async () =>
      (await api.call(pmo, 'GET', `/activities/${activityId}`)).json.data.reviewRule;
    // 立项评审默认用验收评审模型：最多两次，第二次最高 80 分，不能撤回
    expect(created.reviewRule).toMatchObject({
      reviewModelName: '验收评审模型',
      maxRounds: 2,
      scoreCaps: [null, 80],
      allowRevoke: false,
      frozen: false,
    });
    expect(await ruleOf()).toMatchObject({ maxRounds: 2, scoreCaps: [null, 80] });

    // 旧的再评约定字段不再接受（被忽略）；评分模型里写的再评规则保存时去掉
    await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      retryPolicy: { allowRetry: false, maxAttempts: 1, attemptScoreCaps: [] },
    });
    expect((await ruleOf()).maxRounds).toBe(2);
    const current = await view(pmo, reviewId);
    expect(current.baseline.schemaJson.defaultRetryPolicy).toBeUndefined();
    const schema = structuredClone(current.baseline.schemaJson);
    schema.defaultRetryPolicy = { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] };
    const saved = await save(pmo, reviewId, current.baseline.revision, schema);
    expect(saved.status).toBe(200);
    expect((await view(pmo, reviewId)).baseline.schemaJson.defaultRetryPolicy).toBeUndefined();
    expect((await ruleOf()).maxRounds).toBe(2);

    // 确认时用样例求值：公式能解析、类型也对，但样例求值时除以零，不能确认
    const gate = await createReview(pmo, {
      title: '样例校验测试评审',
      kindCode: 'PRE_ACCEPT_REVIEW',
      baselineId: SEED_BASELINE_GATE_ID,
    });
    const gateView = await view(pmo, gate.review.id);
    const gateSchema = structuredClone(gateView.baseline.schemaJson);
    for (const dim of gateSchema.dimensions)
      for (const item of dim.items)
        if (item.itemId === 'rel_cov_threshold')
          item.scoring.formula = '=已完成 / (应完成 - 应完成) >= 1';
    const savedGate = await save(pmo, gate.review.id, gateView.baseline.revision, gateSchema);
    expect(savedGate.status).toBe(200);
    expect(savedGate.json.data.formulaErrors).toEqual([]);
    const refused = await confirm(pmo, gate.review.id, savedGate.json.data.revision);
    expect(refused.status).toBe(422);
    expect(refused.json.code).toBe('RUBRIC_FORMULA_INVALID');
  });

  test('discarding a planning review deletes it, its items, tasks and its baseline; codes are not reused', async () => {
    const projectId = await createProject();
    const created = await createReview(pmo, {
      title: '将被废弃的评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [projectId],
    });
    const reviewId = created.review.id as string;
    const code = created.review.reviewCode as string;
    const activityId = created.items[0].activity.id as string;
    await dispatch(reviewId);
    expect(
      (await api.repos.reviewAssignments.listTasks({ sourceType: 'REVIEW', sourceId: reviewId }))
        .length,
    ).toBeGreaterThan(0);
    const current = await view(pmo, reviewId);
    const schema = structuredClone(current.baseline.schemaJson);
    schema.dimensions[0].items[0].title = '市场价值（草稿）';
    const draft = await save(pmo, reviewId, current.baseline.revision, schema);
    const draftId = draft.json.data.baselineId as string;
    expect(draftId).not.toBe(SEED_BASELINE_INIT_ID);

    // 评审随评审任务废弃：须填原因
    const taskId = created.task.id as string;
    expect((await discardReview(api, expert, reviewId, 'x')).status).toBe(403);
    expect((await discardReview(api, pmo, reviewId, '')).status).toBe(400);
    expect((await discardReview(api, pmo, reviewId, '立项计划取消')).status).toBe(200);

    expect((await api.call(pmo, 'GET', `/reviews/${reviewId}`)).status).toBe(404);
    expect((await api.call(pmo, 'GET', `/activities/${activityId}`)).status).toBe(404);
    // 评审基线随评审删除；来源的初始基线与评分模型不受影响
    expect((await api.call(pmo, 'GET', `/rubric-baselines/${draftId}`)).status).toBe(404);
    expect((await api.call(pmo, 'GET', `/rubric-baselines/${SEED_BASELINE_INIT_ID}`)).status).toBe(
      200,
    );
    expect((await api.call(pmo, 'GET', `/rubrics/${SEED_RUBRIC_INIT_ID}`)).status).toBe(200);
    expect(
      await api.repos.reviewAssignments.listTasks({ sourceType: 'REVIEW', sourceId: reviewId }),
    ).toEqual([]);
    expect(await auditCount('PROJECT_SET_TASK_DISCARDED', taskId)).toBe(1);

    // 编号不复用
    const next = await createReview(pmo, { title: '下一个评审', kindCode: 'INIT_REVIEW' });
    const seqOf = (c: string) => Number(c.split('-')[2]);
    expect(seqOf(next.review.reviewCode)).toBe(seqOf(code) + 1);

    // 已开评的评审，评审任务已经开始，不能废弃
    const started = await discardReview(api, pmo, SEED_REVIEW_INIT_ID, '误操作');
    expect(started.status).toBe(400);
    expect(started.json.message).toContain('任务已经开始');
  });
});
