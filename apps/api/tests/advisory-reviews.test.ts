import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_BASELINE_INIT_ID,
  SEED_EXPERT_IDS,
  SEED_PROJECT_SET1_ID,
  SEED_USERNAME_BY_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { dispatchReview, scheduleItem } from './support/review-steps.ts';
import { createReview } from './support/review-tasks.ts';

/**
 * 建议性评审：不限次数、不设分数上限，每次照评分模型给出是否通过，没有通过就可以再评，
 * 通过即结束；不决定项目的环节与结局，看板另列。
 */
const LOW_SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];
const FULL_SCORES = [
  { itemId: 'init_val_01', score: 25, comment: '' },
  { itemId: 'init_val_02', score: 15, comment: '' },
  { itemId: 'init_tech_01', score: 35, comment: '' },
  { itemId: 'init_del_01', score: 25, comment: '' },
  { itemId: 'init_bonus_01', score: 5, comment: '' },
];

describe('advisory reviews', () => {
  let api: ApiHarness;
  let pmo: string;
  const tokens = new Map<string, string>();
  const tokenOf = (userId: string) => tokens.get(SEED_USERNAME_BY_ID.get(userId)!)!;

  beforeAll(async () => {
    api = await createApiHarness('advisory-reviews');
    pmo = await api.login('pmo');
    for (const name of Object.keys(SEED_EXPERT_IDS)) tokens.set(name, await api.login(name));
  });

  afterAll(() => api.close());

  test('an advisory review can be held again until it passes, uncapped, and decides no stage', async () => {
    const models = (await api.call(pmo, 'GET', '/review-models')).json.data.reviewModels as any[];
    const advisory = models.find((m) => m.code === 'ADVISORY_REVIEW');
    expect([advisory.maxRounds, advisory.scoreCaps]).toEqual([null, []]);

    const project = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-ADVISORY-1',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '建议性评审测试项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'PUBLIC_INTERNAL',
    });
    expect(project.status).toBe(200);
    const projectId = project.json.data.id as string;

    const created = await createReview(api, pmo, {
      title: '建议性立项技术评审',
      kindCode: 'INIT_REVIEW',
      reviewModelId: advisory.id,
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [projectId],
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    const activityId = created.json.data.items[0].activity.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    await dispatchReview(
      api,
      pmo,
      reviewId,
      [SEED_USER_IDS.zhang_arch, SEED_USER_IDS.wang_qa, SEED_USER_IDS.li_sec],
      2,
    );

    const holdRound = async (scores: typeof LOW_SCORES) => {
      await scheduleItem(api, pmo, { activityId: activityId });
      const start = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
        startImmediately: true,
      });
      expect(start.status).toBe(200);
      const exec = start.json.data.execution;
      expect(exec.scoreCap).toBeNull();
      const detail = await api.call(pmo, 'GET', `/executions/${exec.id}`);
      const experts = (detail.json.data.experts as any[])
        .filter((e) => e.status === 'ASSIGNED')
        .map((e) => e.userId as string);
      for (const uid of experts) {
        const submit = await api.call(
          tokenOf(uid),
          'POST',
          `/executions/${exec.id}/submissions/me/submit`,
          { overallComment: '建议补充论证。', items: scores },
        );
        expect(submit.status).toBe(200);
      }
      const complete = await api.call(pmo, 'POST', `/executions/${exec.id}/complete`, {});
      expect(complete.status).toBe(200);
      return complete.json.data;
    };

    // 三次都没有通过，仍可再评：不会因次数用尽而不可再评
    for (let round = 1; round <= 3; round += 1) {
      const result = await holdRound(LOW_SCORES);
      expect(result.execution.outcome).toBe('FAILED');
      expect(result.activityStatus).toBe('FAILED_RETRYABLE');
      expect(result.overallScore.passed).toBe(false);
    }
    // 第四次通过，满分加附加题不封顶
    const passed = await holdRound(FULL_SCORES);
    expect(passed.execution.outcome).toBe('PASSED');
    expect(passed.overallScore.finalScore).toBe(105);
    expect(passed.overallScore.capped).toBe(false);

    // 通过即结束，不再开新的一次
    await scheduleItem(api, pmo, { activityId: activityId });
    const again = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(again.status).toBe(409);

    // 建议性评审通过不算立项：项目仍在立项环节
    const detail = await api.call(pmo, 'GET', `/projects/${projectId}`);
    expect(detail.json.data.progress).toMatchObject({
      stageCode: 'INITIATION',
      outcome: 'ONGOING',
    });

    // 看板：结果分布只算决定性评审，建议性评审另列
    const overview = await api.call(pmo, 'GET', `/dashboard/overview?reviewId=${reviewId}`);
    expect(overview.json.data.totals.itemCount).toBe(0);
    expect(overview.json.data.totals.advisory).toEqual({
      itemCount: 1,
      reviewedCount: 1,
      passedCount: 1,
    });
    expect(overview.json.data.items[0].advisory).toBe(true);
  });
});
