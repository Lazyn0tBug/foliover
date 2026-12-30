import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_BASELINE_INIT_ID, SEED_PROJECT_SET1_ID, SEED_USER_IDS } from './support/seed.ts';
import { dispatchReview, scheduleItem } from './support/review-steps.ts';
import { createDecisiveReviewModel, createReview } from './support/review-tasks.ts';

/**
 * 评审规则：评审选用评审模型（与评审任务同步），开评前跟着评审模型走，
 * 第一次开评时记下，之后改评审模型不再影响；开评后不能改选；分数上限按评审规则在开评时写入。
 */
describe('review rules', () => {
  let api: ApiHarness;
  let pmo: string;
  let seq = 0;

  const createProject = async () => {
    seq += 1;
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: `PRJ-RULE-${seq}`,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `评审规则测试项目 ${seq}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'PUBLIC_INTERNAL',
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const setupReview = async (reviewModelId?: string) => {
    const projectId = await createProject();
    const res = await createReview(api, pmo, {
      title: `评审规则测试评审 ${seq}`,
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [projectId],
      ...(reviewModelId ? { reviewModelId } : {}),
    });
    expect(res.status).toBe(200);
    const detail = res.json.data;
    return {
      reviewId: detail.review.id as string,
      taskId: detail.task.id as string,
      activityId: detail.items[0].activity.id as string,
    };
  };

  const getReview = async (reviewId: string) =>
    (await api.call(pmo, 'GET', `/reviews/${reviewId}`)).json.data;

  const startFirstRound = async (reviewId: string, activityId: string) => {
    await api.confirmReviewRubric(pmo, reviewId);
    await dispatchReview(
      api,
      pmo,
      reviewId,
      [SEED_USER_IDS.zhang_arch, SEED_USER_IDS.wang_qa, SEED_USER_IDS.li_sec],
      2,
    );
    await scheduleItem(api, pmo, { activityId: activityId });
    return api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
  };

  beforeAll(async () => {
    api = await createApiHarness('review-rules');
    pmo = await api.login('pmo');
  });

  afterAll(() => api.close());

  test('the review model is chosen on the review or the task and kept in sync', async () => {
    const { reviewId, taskId } = await setupReview();
    const before = await getReview(reviewId);
    expect(before.reviewRule).toMatchObject({ reviewModelName: '验收评审模型', frozen: false });

    // 在评审上改选，同步到评审任务
    const custom = await createDecisiveReviewModel(api, pmo, {
      name: '四次评审模型',
      maxRounds: 4,
      scoreCaps: [null, 90, 85, 80],
    });
    const patched = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      reviewModelId: custom,
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.reviewRule).toMatchObject({
      maxRounds: 4,
      scoreCaps: [null, 90, 85, 80],
    });
    const tree = await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`);
    const task = (tree.json.data.tasks as any[]).find((t) => t.id === taskId);
    expect(task.reviewModelId).toBe(custom);

    // 开评前修改评审模型即生效
    const edited = await api.call(pmo, 'PATCH', `/review-models/${custom}`, { maxRounds: 5 });
    expect(edited.status).toBe(200);
    expect((await getReview(reviewId)).reviewRule.maxRounds).toBe(5);

    // 在任务上改回，同步到评审
    const acceptance = before.reviewRule.reviewModelId as string;
    const back = await api.call(
      pmo,
      'PATCH',
      `/project-sets/${SEED_PROJECT_SET1_ID}/tasks/${taskId}`,
      { reviewModelId: acceptance },
    );
    expect(back.status).toBe(200);
    expect((await getReview(reviewId)).review.reviewModelId).toBe(acceptance);

    // 停用的评审模型不能选
    const off = await createDecisiveReviewModel(api, pmo, { name: '停用的模型', maxRounds: 1 });
    await api.call(pmo, 'PATCH', `/review-models/${off}`, { isActive: false });
    const refused = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, { reviewModelId: off });
    expect(refused.status).toBe(400);
  });

  test('the first start records the rule; later model edits do not reach the review', async () => {
    const model = await createDecisiveReviewModel(api, pmo, {
      name: '开评记下测试模型',
      maxRounds: 2,
      scoreCaps: [95, 85],
    });
    const { reviewId, taskId, activityId } = await setupReview(model);

    const started = await startFirstRound(reviewId, activityId);
    expect(started.status).toBe(200);
    expect(started.json.data.execution.scoreCap).toBe(95);

    const frozen = (await getReview(reviewId)).reviewRule;
    expect(frozen).toMatchObject({ maxRounds: 2, scoreCaps: [95, 85], frozen: true });

    // 改评审模型不影响已开评的评审
    await api.call(pmo, 'PATCH', `/review-models/${model}`, { maxRounds: 3, scoreCaps: [] });
    expect((await getReview(reviewId)).reviewRule).toMatchObject({
      maxRounds: 2,
      scoreCaps: [95, 85],
    });
    const branch = await api.call(pmo, 'GET', `/activities/${activityId}`);
    expect(branch.json.data.reviewRule).toMatchObject({ maxRounds: 2, frozen: true });

    // 开评后不能改选评审模型，评审上与任务上都不行
    const other = await createDecisiveReviewModel(api, pmo, { name: '另一个模型', maxRounds: 1 });
    const onReview = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, { reviewModelId: other });
    expect(onReview.status).toBe(409);
    expect(onReview.json.code).toBe('REVIEW_RULE_LOCKED');
    const onTask = await api.call(
      pmo,
      'PATCH',
      `/project-sets/${SEED_PROJECT_SET1_ID}/tasks/${taskId}`,
      { reviewModelId: other },
    );
    expect(onTask.status).toBe(409);
  });

  test('a review cannot start without an active review model', async () => {
    const model = await createDecisiveReviewModel(api, pmo, { name: '将停用的模型', maxRounds: 1 });
    const { reviewId, activityId } = await setupReview(model);
    await api.call(pmo, 'PATCH', `/review-models/${model}`, { isActive: false });
    const refused = await startFirstRound(reviewId, activityId);
    expect(refused.status).toBe(409);
    expect(refused.json.message).toContain('已停用');

    const cleared = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, { reviewModelId: null });
    expect(cleared.status).toBe(200);
    await scheduleItem(api, pmo, { activityId: activityId });
    const none = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(none.status).toBe(409);
    expect(none.json.message).toContain('还没有选用评审模型');
  });
});
