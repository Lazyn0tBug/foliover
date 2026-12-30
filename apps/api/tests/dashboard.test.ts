import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_USER_IDS,
  SEED_EXPERT_IDS,
  SEED_USERNAME_BY_ID,
  SEED_BASELINE_INIT_ID,
  SEED_PROJ1_ID,
  SEED_PROJECT_SET1_ID,
  SEED_REVIEW_DESIGN_ID,
} from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';
import { scheduleItem } from './support/review-steps.ts';

const LOW_SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];

describe('results dashboard', () => {
  let api: ApiHarness;
  let pmo: string;
  const tokens = new Map<string, string>();

  const tokenOf = (userId: string) => tokens.get(SEED_USERNAME_BY_ID.get(userId)!)!;

  beforeAll(async () => {
    api = await createApiHarness('dashboard');
    pmo = await api.login('pmo');
    for (const name of [...Object.keys(SEED_EXPERT_IDS), 'chen_dev', 'admin']) {
      tokens.set(name, await api.login(name));
    }
  });

  afterAll(async () => {
    await api.close();
  });

  test('overview on seed data: distribution, groups and people-only progress', async () => {
    const res = await api.call(pmo, 'GET', '/dashboard/overview');
    expect(res.status).toBe(200);
    const data = res.json.data;
    // 筹备中的评审照常计入：初验评审与终验评审；立项技术、立项业务评审是建议性评审，另列
    expect(data.totals.itemCount).toBe(6);
    expect(data.totals.projectCount).toBe(2);
    expect(data.totals.distribution).toEqual({
      PASSED: 1,
      FAILED_RETRYABLE: 0,
      FAILED_FINAL: 0,
      IN_PROGRESS: 1,
      PENDING: 4,
      CLOSED: 0,
    });
    expect(data.totals.advisory).toEqual({ itemCount: 4, reviewedCount: 0, passedCount: 0 });
    // 设计评审正在打分：2 位专家，1 人已提交（只含人数）
    expect(data.totals.scoringItemCount).toBe(1);
    expect(data.totals.scoringAssigned).toBe(2);
    expect(data.totals.scoringSubmitted).toBe(1);
    expect(data.byProjectSet.map((b: any) => b.projectSetId)).toEqual([SEED_PROJECT_SET1_ID]);
    expect(data.byStage.map((s: any) => s.stageCode)).toEqual([
      'INITIATION',
      'DAILY',
      'INITIAL_ACCEPTANCE',
      'FINAL_ACCEPTANCE',
    ]);
    expect(data.byReview).toHaveLength(6);
    expect(data.items).toBeNull();

    // 按阶段、按评审筛选
    const design = await api.call(pmo, 'GET', '/dashboard/overview?stageCode=daily');
    expect(design.json.data.totals.itemCount).toBe(1);
    const one = await api.call(pmo, 'GET', `/dashboard/overview?reviewId=${SEED_REVIEW_DESIGN_ID}`);
    expect(one.status).toBe(200);
    expect(one.json.data.items).toHaveLength(1);
    expect(one.json.data.items[0].projectId).toBe(SEED_PROJ1_ID);
    expect(one.json.data.items[0].scoringSubmitted).toBe(1);

    // 看板不含任何分数或专家身份
    const text = JSON.stringify(data);
    for (const id of Object.values(SEED_EXPERT_IDS)) expect(text).not.toContain(id);
    expect(text).not.toContain('Score');
  });

  test('overview is for business admins only and checks its filters', async () => {
    expect((await api.call(tokens.get('chen_dev')!, 'GET', '/dashboard/overview')).status).toBe(
      403,
    );
    expect((await api.call(tokens.get('zhang_arch')!, 'GET', '/dashboard/overview')).status).toBe(
      403,
    );
    expect((await api.call(tokens.get('admin')!, 'GET', '/dashboard/overview')).status).toBe(403);
    // 编号格式不对在入口回 400；格式对但不存在回 404。
    expect((await api.call(pmo, 'GET', '/dashboard/overview?reviewId=nope')).status).toBe(400);
    expect(
      (
        await api.call(
          pmo,
          'GET',
          '/dashboard/overview?reviewId=99999999-9999-4999-8999-999999999999',
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await api.call(
          pmo,
          'GET',
          '/dashboard/overview?projectSetId=99999999-9999-4999-8999-999999999999',
        )
      ).status,
    ).toBe(404);
    expect((await api.call(pmo, 'GET', '/dashboard/overview?stageCode=NOPE')).status).toBe(404);
  });

  test('retry rounds, progress and the single-project view', async () => {
    const projectSet = await api.call(pmo, 'POST', '/project-sets', {
      code: 'B_DASH',
      name: '看板测试项目集',
    });
    expect(projectSet.status).toBe(200);
    const projectSetId = projectSet.json.data.id as string;

    const createProject = async (code: string) => {
      const res = await api.call(pmo, 'POST', '/projects', {
        projectCode: code,
        name: `看板测试项目 ${code}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: SEED_USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [SEED_USER_IDS.chen_dev],
        projectSetId,
      });
      expect(res.status).toBe(200);
      return res.json.data.id as string;
    };
    const pA = await createProject('PRJ-DASH-A');
    const pB = await createProject('PRJ-DASH-B');

    const created = await createReview(api, pmo, {
      title: '看板测试立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [pA, pB],
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    const itemA = (created.json.data.items as any[]).find((i) => i.project.id === pA);

    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 2 },
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    const confirm = await api.call(pmo, 'POST', '/tasks/dispatch/confirm', {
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
    expect(confirm.status).toBe(200);

    // 首评：两位专家都给低分并写意见，出分为未通过，可以再评
    await scheduleItem(api, pmo, { activityId: itemA.activity.id });
    const start1 = await api.call(pmo, 'POST', `/activities/${itemA.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(start1.status).toBe(200);
    const exec1 = start1.json.data.execution.id as string;
    const detail1 = await api.call(pmo, 'GET', `/executions/${exec1}`);
    const experts = (detail1.json.data.experts as any[])
      .filter((e) => e.status === 'ASSIGNED')
      .map((e) => e.userId as string);
    expect(experts).toHaveLength(2);

    const scoring = await api.call(pmo, 'GET', `/dashboard/overview?reviewId=${reviewId}`);
    const scoringA = (scoring.json.data.items as any[]).find((i) => i.projectId === pA);
    expect(scoringA.status).toBe('IN_PROGRESS');
    expect(scoringA.scoringAssigned).toBe(2);
    expect(scoringA.scoringSubmitted).toBe(0);

    for (const [i, uid] of experts.entries()) {
      const submit = await api.call(
        tokenOf(uid),
        'POST',
        `/executions/${exec1}/submissions/me/submit`,
        {
          overallComment: `意见${i + 1}：价值论证不足，需补充预算依据。`,
          items: LOW_SCORES,
        },
      );
      expect(submit.status).toBe(200);
    }
    const complete1 = await api.call(pmo, 'POST', `/executions/${exec1}/complete`, {});
    expect(complete1.status).toBe(200);
    expect(complete1.json.data.activityStatus).toBe('FAILED_RETRYABLE');

    // 再评开始，一人已提交
    await scheduleItem(api, pmo, { activityId: itemA.activity.id });
    const start2 = await api.call(pmo, 'POST', `/activities/${itemA.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(start2.status).toBe(200);
    const exec2 = start2.json.data.execution.id as string;
    const submit2 = await api.call(
      tokenOf(experts[0]!),
      'POST',
      `/executions/${exec2}/submissions/me/submit`,
      { overallComment: '再评意见：预算依据已补充一半。', items: LOW_SCORES },
    );
    expect(submit2.status).toBe(200);

    // 项目集里随评审任务建立的评审还在筹备中，这里只看本测试的评审
    const overview = await api.call(
      pmo,
      'GET',
      `/dashboard/overview?projectSetId=${projectSetId}&reviewId=${reviewId}`,
    );
    expect(overview.status).toBe(200);
    const totals = overview.json.data.totals;
    expect(totals.itemCount).toBe(2);
    expect(totals.distribution.IN_PROGRESS).toBe(1);
    expect(totals.distribution.PENDING).toBe(1);
    expect(totals.retriedItemCount).toBe(1);
    expect(totals.retryCount).toBe(1);
    expect(totals.scoringAssigned).toBe(2);
    expect(totals.scoringSubmitted).toBe(1);
    expect(overview.json.data.byReview.map((r: any) => r.reviewId)).toEqual([reviewId]);

    // 各环节的评审任务都随项目集建立了评审，这里看本测试的评审
    const itemOf = (data: any) =>
      (data.stages as any[])
        .flatMap((s) => s.items as any[])
        .find((i) => i.review?.id === reviewId);
    // 第一次还没有评审确认：项目成员看到等待确认，看不到结论与意见；业务管理员照常看到
    const before = await api.call(tokens.get('chen_dev')!, 'GET', `/dashboard/projects/${pA}`);
    const hidden = (itemOf(before.json.data).rounds as any[])[0];
    expect(hidden.awaitingConfirmation).toBe(true);
    expect(hidden.outcome).toBeNull();
    expect(hidden.finalScore).toBeNull();
    expect(hidden.opinions).toEqual([]);
    expect(JSON.stringify(before.json.data)).not.toContain('价值论证不足');
    const adminBefore = await api.call(pmo, 'GET', `/dashboard/projects/${pA}`);
    expect((itemOf(adminBefore.json.data).rounds as any[])[0].outcome).toBe('FAILED');
    // 业务管理员在打分中也看得到已提交专家的明细
    expect((itemOf(adminBefore.json.data).rounds as any[])[1].details).toHaveLength(1);
    // 这个评审按签字材料确认：先登记签字表，再选它确认
    const noSheet = await api.call(pmo, 'POST', `/executions/${exec1}/confirmation`, {});
    expect(noSheet.status).toBe(400);
    expect(noSheet.json.message).toContain('签字材料');
    const form = new FormData();
    form.set('materialKindCode', 'SIGNED_SHEET');
    form.set('form', 'LINK');
    form.set('url', 'https://docs.example/signed-sheet');
    const sheet = await api.app.request(`${API_BASE}/projects/${pA}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
    expect(sheet.status).toBe(200);
    const sheetId = ((await sheet.json()) as any).data.groups.find(
      (g: any) => g.kindCode === 'SIGNED_SHEET',
    ).copies[0].latest.id as string;
    const confirmed = await api.call(pmo, 'POST', `/executions/${exec1}/confirmation`, {
      materialIds: [sheetId],
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.data.confirmation).toMatchObject({
      result: 'FAILED',
      basis: 'SIGNED_MATERIAL',
    });

    // 单项目视图：项目成员可看；意见按轮次汇总；打分中的轮次只看到提交人数
    const view = await api.call(tokens.get('chen_dev')!, 'GET', `/dashboard/projects/${pA}`);
    expect(view.status).toBe(200);
    const mine = itemOf(view.json.data);
    const rounds = mine.rounds as any[];
    expect(rounds).toHaveLength(2);
    expect(rounds[0].outcome).toBe('FAILED');
    expect(typeof rounds[0].finalScore).toBe('number');
    expect(rounds[0].opinions).toHaveLength(2);
    expect(rounds[0].opinions[0]).toContain('价值论证不足');
    expect(rounds[0].details).toHaveLength(2);
    expect(rounds[0].progress).toBeNull();
    // 首轮意见不混入再评轮次
    expect(rounds[1].lifecycleStatus).toBe('SCORING');
    expect(rounds[1].finalScore).toBeNull();
    expect(rounds[1].outcome).toBeNull();
    expect(rounds[1].progress).toEqual({ assigned: 2, submitted: 1 });
    expect(rounds[1].details).toEqual([]);
    expect(rounds[1].opinions).toEqual([]);
    const viewText = JSON.stringify(view.json.data);
    for (const id of experts) expect(viewText).not.toContain(id);
    expect(viewText).not.toContain('张志远');
    expect(viewText).not.toContain('李雪梅');

    // 业务管理员可看；非成员专家看不到；系统管理员被拒绝
    expect((await api.call(pmo, 'GET', `/dashboard/projects/${pA}`)).status).toBe(200);
    expect((await api.call(tokenOf(experts[0]!), 'GET', `/dashboard/projects/${pA}`)).status).toBe(
      404,
    );
    expect((await api.call(tokens.get('admin')!, 'GET', `/dashboard/projects/${pA}`)).status).toBe(
      403,
    );
    expect((await api.call(pmo, 'GET', '/dashboard/projects/nope')).status).toBe(404);

    // 同组专家：本轮打分中的专家即使能看该项目，也看不到本轮明细，只看到提交人数；已出分的轮次照常可看
    const members = await api.call(pmo, 'PUT', `/projects/${pA}/members`, {
      members: [
        { userId: SEED_USER_IDS.chen_dev, role: 'OWNER' },
        { userId: experts[1]!, role: 'MEMBER' },
      ],
    });
    expect(members.status).toBe(200);
    const peerView = await api.call(tokenOf(experts[1]!), 'GET', `/dashboard/projects/${pA}`);
    expect(peerView.status).toBe(200);
    const peerRounds = itemOf(peerView.json.data).rounds as any[];
    expect(peerRounds[1].lifecycleStatus).toBe('SCORING');
    expect(peerRounds[1].details).toEqual([]);
    expect(peerRounds[1].opinions).toEqual([]);
    expect(peerRounds[1].progress).toEqual({ assigned: 2, submitted: 1 });
    expect(peerRounds[0].details).toHaveLength(2);
    expect(JSON.stringify(peerView.json.data)).not.toContain('再评意见');
    // 同组专家在业务管理员的视图里照常不署名
    const adminView = await api.call(pmo, 'GET', `/dashboard/projects/${pA}`);
    expect(itemOf(adminView.json.data).rounds[1].details[0].no).toBe(1);
    expect(typeof itemOf(adminView.json.data).rounds[1].details[0].totalScore).toBe('number');
  });
});
