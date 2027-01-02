import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_USER_IDS,
  SEED_RUBRIC_INIT_ID,
  SEED_BASELINE_INIT_ID,
  SEED_BASELINE_DESIGN_ID,
  SEED_PROJ1_ID,
  SEED_PROJ2_ID,
  SEED_PROJECT_SET1_ID,
  SEED_REVIEW_INIT_ID,
  SEED_REVIEW_DESIGN_ID,
} from './support/seed.ts';
import { createReview, setReviewProjects } from './support/review-tasks.ts';

describe('cross-project reviews', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('reviews');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('seed has a review for each review task, with item counts, and the projectSet filter finds them', async () => {
    const list = await api.call(pmo, 'GET', '/reviews');
    expect(list.status).toBe(200);
    const reviews = list.json.data.reviews as any[];
    // 三个种子评审接在同种的评审任务上，其余三个评审任务建立时按当年年份自动建了评审
    const year = new Date().getFullYear();
    const autoCodes =
      year === 2026
        ? ['RV-2026-004', 'RV-2026-005', 'RV-2026-006']
        : [`RV-${year}-001`, `RV-${year}-002`, `RV-${year}-003`];
    expect(reviews.map((r) => r.reviewCode).sort()).toEqual(
      ['RV-2026-001', 'RV-2026-002', 'RV-2026-003', ...autoCodes].sort(),
    );
    expect(reviews.every((r) => r.taskId)).toBe(true);
    const init = reviews.find((r) => r.id === SEED_REVIEW_INIT_ID);
    expect(init.itemCount).toBe(2);
    expect(init.passedCount).toBe(1);

    const byProjectSet = await api.call(
      pmo,
      'GET',
      `/reviews?projectSetId=${SEED_PROJECT_SET1_ID}`,
    );
    expect((byProjectSet.json.data.reviews as any[]).length).toBe(6);
    const byStatus = await api.call(pmo, 'GET', '/reviews?status=PLANNING');
    expect((byStatus.json.data.reviews as any[]).map((r) => r.reviewCode).sort()).toEqual(
      ['RV-2026-003', ...autoCodes].sort(),
    );
  });

  test('only business admins work with reviews', async () => {
    expect((await api.call(chen, 'GET', '/reviews')).status).toBe(403);
    expect((await createReview(api, chen, { title: 'x', kindCode: 'INIT_REVIEW' })).status).toBe(
      403,
    );
  });

  test('the project page no longer creates review items', async () => {
    const res = await api.call(pmo, 'POST', `/projects/${SEED_PROJ2_ID}/activities`, {
      title: '旧入口评审',
      stageCode: 'INITIATION',
      activityType: 'REVIEW',
    });
    expect(res.status).toBe(404);
  });

  test('a new review copies the chosen baseline and plans freely until it starts', async () => {
    const created = await createReview(api, pmo, {
      title: '第二批立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [SEED_PROJ2_ID],
    });
    expect(created.status).toBe(200);
    const data = created.json.data;
    expect(data.review.reviewCode).toMatch(/^RV-\d{4}-\d{3}$/);
    expect(data.review.status).toBe('PLANNING');
    // 选用的基线复制为本评审的临时基线：编号不同，指回所选基线
    expect(data.rubricMeta).toMatchObject({
      rubricId: SEED_RUBRIC_INIT_ID,
      revision: 1,
      frozen: false,
      confirmed: false,
    });
    expect(data.rubricMeta.baselineId).not.toBe(SEED_BASELINE_INIT_ID);
    expect(data.review.derivedFromReviewId).toBeNull();
    expect(data.items).toHaveLength(1);
    const itemId = data.items[0].activity.id as string;
    expect(data.items[0].activity.reviewId).toBe(data.review.id);
    expect(data.items[0].activity.title).toBe('第二批立项评审');
    const reviewId = data.review.id as string;

    // 标题同步到仍沿用旧标题的评审项
    const patched = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      title: '第二批立项评审（改）',
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.items[0].activity.title).toBe('第二批立项评审（改）');

    // 评分模型只在评审层设：旧的评审项修改入口已下线，单次执行也不能另改
    const itemRubric = await api.call(pmo, 'PATCH', `/activities/${itemId}`, {
      baselineId: SEED_BASELINE_DESIGN_ID,
    });
    expect(itemRubric.status).toBe(404);
    const execOverride = await api.call(pmo, 'POST', `/activities/${itemId}/executions`, {
      startImmediately: false,
      baselineId: SEED_BASELINE_DESIGN_ID,
    });
    expect(execOverride.status).toBe(409);
    // 专家只来自评审任务，执行层不接受手工指定
    const manualExperts = await api.call(pmo, 'POST', `/activities/${itemId}/executions`, {
      startImmediately: false,
      expertUserIds: [SEED_USER_IDS.zhang_arch, SEED_USER_IDS.li_sec],
    });
    expect(manualExperts.status).toBe(400);

    // 未开评的评审项可以移出，移出后活动随之删除
    const removed = await setReviewProjects(api, pmo, reviewId, []);
    expect(removed.status).toBe(200);
    expect(removed.json.data.removed).toBe(1);
    expect(removed.json.data.items).toHaveLength(0);
    expect((await api.call(pmo, 'GET', `/activities/${itemId}`)).status).toBe(404);

    // 没有评审项时可以关闭；关闭后不能再改
    expect((await api.call(pmo, 'POST', `/reviews/${reviewId}/close`)).status).toBe(200);
    expect((await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, { title: '再改' })).status).toBe(
      409,
    );
    // 放回项目时，已关闭的评审回到进行中
    expect((await setReviewProjects(api, pmo, reviewId, [SEED_PROJ2_ID])).status).toBe(200);
    const back = await api.call(pmo, 'GET', `/reviews/${reviewId}`);
    expect(back.json.data.review.status).toBe('IN_PROGRESS');
  });

  test('a started review locks its rules and its started items', async () => {
    // 已开评：评审基线已冻结，评分模型（含再评规则）不能再改
    const current = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_DESIGN_ID}/rubric`);
    expect(current.json.data.locked).toBe(true);
    const rules = await api.call(pmo, 'PUT', `/reviews/${SEED_REVIEW_DESIGN_ID}/rubric`, {
      revision: current.json.data.baseline.revision,
      schemaJson: current.json.data.baseline.schemaJson,
    });
    expect(rules.status).toBe(409);
    expect(rules.json.code).toBe('REVIEW_RUBRIC_LOCKED');

    // 评审开评后放回的项目照常加入，待分派
    const lateJoin = await setReviewProjects(api, pmo, SEED_REVIEW_DESIGN_ID, [
      SEED_PROJ1_ID,
      SEED_PROJ2_ID,
    ]);
    expect(lateJoin.status).toBe(200);
    const joinedDesign = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_DESIGN_ID}`);
    const p2Item = (joinedDesign.json.data.items as any[]).find(
      (i) => i.project.id === SEED_PROJ2_ID,
    );
    expect(p2Item.needsDispatch).toBe(true);

    // 已开评的评审项不能移出
    const remove = await setReviewProjects(api, pmo, SEED_REVIEW_DESIGN_ID, []);
    expect(remove.status).toBe(409);

    // 标题仍可改
    const title = await api.call(pmo, 'PATCH', `/reviews/${SEED_REVIEW_DESIGN_ID}`, {
      title: '数字孪生底座系统设计评审（第二轮）',
    });
    expect(title.status).toBe(200);
  });

  test('an initiation review takes late projects and closes only when all items finish', async () => {
    const proj = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-V6-LATE',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '中途加入的立项项目',
      deptCode: 'DEPT_BIZ',
      industryCode: 'IND_MFG',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(proj.status).toBe(200);
    const lateProjectId = proj.json.data.id as string;

    // 新项目加入项目集里还没有完成的任务，评审任务也一样，评审随之加评审项（开评后也照加）
    const joined = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    expect(joined.json.data.items).toHaveLength(3);
    expect((joined.json.data.items as any[]).map((i) => i.project.id)).toContain(lateProjectId);
    const design = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_DESIGN_ID}`);
    expect((design.json.data.items as any[]).map((i) => i.project.id)).toContain(lateProjectId);
    const tree = await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`);
    const designRow = (tree.json.data.taskItems as any[]).find(
      (r) => r.taskId === design.json.data.task.id && r.projectId === lateProjectId,
    );
    expect(designRow.removedAt).toBeNull();

    const close = await api.call(pmo, 'POST', `/reviews/${SEED_REVIEW_INIT_ID}/close`);
    expect(close.status).toBe(409);
  });

  test('a closed review stays closed unless an item result is voided', async () => {
    // 只留已通过的立项项目，移出尚未开评的项目后关闭
    const keep = await setReviewProjects(api, pmo, SEED_REVIEW_INIT_ID, [SEED_PROJ1_ID]);
    expect(keep.status).toBe(200);
    expect((await api.call(pmo, 'POST', `/reviews/${SEED_REVIEW_INIT_ID}/close`)).status).toBe(200);

    const closed = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    expect(closed.json.data.review.status).toBe('CLOSED');
    const passedExecId = closed.json.data.items[0].currentExecution.id as string;

    // 项目集加入新项目：已关闭的评审回到进行中，新项目待分派
    const late = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-V6-AFTER-CLOSE',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '关闭后加入的项目',
      deptCode: 'DEPT_BIZ',
      industryCode: 'IND_MFG',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [],
    });
    expect(late.status).toBe(200);
    const reopened = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    expect(reopened.json.data.review.status).toBe('IN_PROGRESS');
    expect((reopened.json.data.items as any[]).map((i) => i.project.id)).toContain(
      late.json.data.id,
    );

    // 废止该项结果后，评审回到进行中，该项可继续评审
    const revoke = await api.call(pmo, 'POST', `/executions/${passedExecId}/revoke`, {
      reason: '立项材料与实际不符，结果废止',
    });
    expect(revoke.status).toBe(200);
    const resumed = await api.call(pmo, 'GET', `/reviews/${SEED_REVIEW_INIT_ID}`);
    expect(resumed.json.data.review.status).toBe('IN_PROGRESS');
    const voided = (resumed.json.data.items as any[]).find((i) => i.project.id === SEED_PROJ1_ID);
    expect(voided.activity.status).not.toBe('PASSED');
  });
});
