import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { dispatchReview } from './support/review-steps.ts';
import { createDecisiveReviewModel, createReview } from './support/review-tasks.ts';
import {
  SEED_BASELINE_INIT_ID,
  SEED_PROJ1_ID,
  SEED_PROJECT_SET1_ID,
  SEED_USER_IDS,
} from './support/seed.ts';

const SEED_DESIGN_EXEC_ID = '88888888-8888-4888-8888-888888888802';
/** 种子设计评审的一份评分（与张专家已提交的那份相同） */
const DESIGN_SCORE = {
  items: [
    { itemId: 'arch_01', score: 27.5, comment: '' },
    { itemId: 'data_01', score: 26, comment: '' },
    { itemId: 'sec_veto_01', passed: true, comment: '' },
    { itemId: 'del_score_01', score: 35, comment: '' },
    { itemId: 'design_risk_text', comment: '补充连接池告警' },
  ],
  overallComment: '同意进入下一阶段',
};
const LOW_SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];

/**
 * 评审会与日程：项目排进一场评审会才能开评；日程的状态由那一次评审推出，
 * 取消日程只做标记；通知发给日程里的项目人员与专家，发出后再改标出须重发；再评另记一场。
 */
describe('review sessions and schedules', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  const experts = new Map<string, string>();
  let seq = 0;

  beforeAll(async () => {
    api = await createApiHarness('review-sessions');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
    for (const name of ['zhang_arch', 'li_sec'] as const) {
      experts.set(SEED_USER_IDS[name], await api.login(name));
    }
  });

  afterAll(async () => {
    await api.close();
  });

  const createProject = async (memberIds: string[]) => {
    seq += 1;
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: `PRJ-SESS-${seq}`,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `评审会测试项目 ${seq}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds,
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const sessions = async (reviewId: string) =>
    (await api.call(pmo, 'GET', `/reviews/${reviewId}/sessions`)).json.data;

  const start = (activityId: string) =>
    api.call(pmo, 'POST', `/activities/${activityId}/executions`, { startImmediately: true });

  const score = async (execId: string) => {
    for (const token of experts.values()) {
      const submit = await api.call(token, 'POST', `/executions/${execId}/submissions/me/submit`, {
        overallComment: '评审会测试的总体意见',
        items: LOW_SCORES,
      });
      expect(submit.status).toBe(200);
    }
    expect((await api.call(pmo, 'POST', `/executions/${execId}/complete`, {})).status).toBe(200);
  };

  const notices = async (token: string) =>
    ((await api.call(token, 'GET', '/notifications?pageSize=50')).json.data.items as any[]).filter(
      (n) => String(n.title).startsWith('评审会通知'),
    );

  test('a project is scheduled before it starts; the entry follows its round', async () => {
    const model = await createDecisiveReviewModel(api, pmo, { name: '评审会两次', maxRounds: 2 });
    const pA = await createProject([SEED_USER_IDS.chen_dev]);
    const pB = await createProject([]);
    const pC = await createProject([]);
    const created = await createReview(api, pmo, {
      title: '评审会测试立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [pA, pB, pC],
      reviewModelId: model,
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    const itemOf = (pid: string) =>
      (created.json.data.items as any[]).find((i) => i.project.id === pid).activity.id as string;
    await api.confirmReviewRubric(pmo, reviewId);

    // 分派前没有专家：建一场后能看出这一场还缺专家
    const early = await api.call(pmo, 'POST', `/reviews/${reviewId}/sessions`, {
      title: '首场',
      scheduledAt: '2027-01-10T01:00:00.000Z',
      mode: 'OFFLINE',
      location: '3 号会议室',
      items: [{ activityId: itemOf(pA), plannedAt: '2027-01-10T01:30:00.000Z' }],
    });
    expect(early.status).toBe(200);
    const s1 = early.json.data.session.id as string;
    let view = await sessions(reviewId);
    expect(view.sessions[0]).toMatchObject({ seq: 1, title: '首场', missingExpertCount: 1 });

    await dispatchReview(api, pmo, reviewId, [...experts.keys()], 2, { schedule: false });
    view = await sessions(reviewId);
    expect(view.sessions[0].missingExpertCount).toBe(0);
    expect(view.sessions[0].items[0]).toMatchObject({
      activityId: itemOf(pA),
      status: 'SCHEDULED',
      plannedAt: '2027-01-10T01:30:00.000Z',
      expertCount: 2,
    });
    // 没排进评审会的项目为未开始，不能开评
    const rowB = (view.activities as any[]).find((a) => a.activityId === itemOf(pB));
    expect(rowB).toMatchObject({ notStarted: true, schedulable: true });
    const blocked = await start(itemOf(pB));
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe('EXECUTION_NOT_READY');
    expect(blocked.json.message).toContain('评审会');

    // 同一个项目不能同时排在两场里等开评
    const s2 = (
      await api.call(pmo, 'POST', `/reviews/${reviewId}/sessions`, {
        items: [{ activityId: itemOf(pB) }, { activityId: itemOf(pC) }],
      })
    ).json.data.session;
    expect(s2.title).toBe('第 2 场');
    const twice = await api.call(pmo, 'POST', `/review-sessions/${s2.id}/items`, {
      items: [{ activityId: itemOf(pA) }],
    });
    expect(twice.status).toBe(409);

    // 发通知：项目人员与专家；项目人员的通知写本项目的计划时间
    const sent = await api.call(pmo, 'POST', `/review-sessions/${s1}/notice`, {});
    expect(sent.status).toBe(200);
    expect(sent.json.data.recipientCount).toBe(3);
    const chenNotice = (await notices(chen))[0];
    expect(chenNotice.title).toContain('首场');
    expect(chenNotice.content).toContain('3 号会议室');
    expect((await notices([...experts.values()][0]!)).length).toBe(1);

    // 发出后改时间：标出须重发；重发后清掉
    const moved = await api.call(pmo, 'PATCH', `/review-sessions/${s1}`, {
      scheduledAt: '2027-01-11T01:00:00.000Z',
    });
    expect(moved.status).toBe(200);
    expect((await sessions(reviewId)).sessions[0].noticeStale).toBe(true);
    await api.call(pmo, 'POST', `/review-sessions/${s1}/notice`, {});
    expect((await sessions(reviewId)).sessions[0].noticeStale).toBe(false);
    expect((await notices(chen)).some((n) => String(n.title).includes('（更新）'))).toBe(true);

    // 取消日程：原因必填；取消的留着，项目重新成为未开始
    const itemC = (await sessions(reviewId)).sessions[1].items.find(
      (i: any) => i.activityId === itemOf(pC),
    );
    expect(
      (await api.call(pmo, 'POST', `/review-session-items/${itemC.id}/cancel`, {})).status,
    ).toBe(400);
    const cancelled = await api.call(pmo, 'POST', `/review-session-items/${itemC.id}/cancel`, {
      reason: '材料未齐，改下一场',
    });
    expect(cancelled.status).toBe(200);
    view = await sessions(reviewId);
    expect(view.sessions[1].items.find((i: any) => i.id === itemC.id)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: '材料未齐，改下一场',
    });
    expect((view.activities as any[]).find((a) => a.activityId === itemOf(pC)).notStarted).toBe(
      true,
    );

    // 开评：这一次记到日程上，日程与这一场进行中；已开评的日程不能取消
    const started = await start(itemOf(pA));
    expect(started.status).toBe(200);
    const execA = started.json.data.execution.id as string;
    view = await sessions(reviewId);
    const entryA = view.sessions[0].items[0];
    expect(entryA).toMatchObject({ status: 'IN_PROGRESS', executionId: execA, roundNo: 1 });
    expect(entryA.startedAt).toBeTruthy();
    expect(view.sessions[0].status).toBe('IN_PROGRESS');
    expect(
      (
        await api.call(pmo, 'POST', `/review-session-items/${entryA.id}/cancel`, {
          reason: '误排',
        })
      ).status,
    ).toBe(409);

    // 出分后日程已完成（不等确认），全部日程完成这一场即已完成，不能再排
    await score(execA);
    // 执行详情、结果页与时间线均带出该轮所属的评审会场次信息
    const execDetail = (await api.call(pmo, 'GET', `/executions/${execA}`)).json.data;
    expect(execDetail.session).toMatchObject({
      id: s1,
      seq: 1,
      title: '首场',
      mode: 'OFFLINE',
      location: '3 号会议室',
    });
    const resultDetail = (await api.call(pmo, 'GET', `/executions/${execA}/result`)).json.data;
    expect(resultDetail.session).toMatchObject({
      id: s1,
      seq: 1,
      title: '首场',
      mode: 'OFFLINE',
      location: '3 号会议室',
    });
    const timelineDetail = (await api.call(pmo, 'GET', `/activities/${itemOf(pA)}`)).json.data;
    expect(timelineDetail.executions[0].session).toMatchObject({
      id: s1,
      seq: 1,
      title: '首场',
      mode: 'OFFLINE',
      location: '3 号会议室',
    });

    view = await sessions(reviewId);
    expect(view.sessions[0].items[0]).toMatchObject({ status: 'DONE' });
    expect(view.sessions[0].items[0].scoredAt).toBeTruthy();
    expect(view.sessions[0].status).toBe('DONE');
    const late = await api.call(pmo, 'POST', `/review-sessions/${s1}/items`, {
      items: [{ activityId: itemOf(pC) }],
    });
    expect(late.status).toBe(409);

    // 再评另记一场：没有新的日程不能开第二次
    const confirm = await api.call(pmo, 'POST', `/executions/${execA}/confirmation`, {});
    expect(confirm.status).toBe(200);
    expect((await start(itemOf(pA))).status).toBe(409);
    const s3 = await api.call(pmo, 'POST', `/reviews/${reviewId}/sessions`, {
      title: '复评',
      items: [{ activityId: itemOf(pA) }],
    });
    expect(s3.status).toBe(200);
    const second = await start(itemOf(pA));
    expect(second.status).toBe(200);
    view = await sessions(reviewId);
    expect(view.sessions.map((s: any) => s.title)).toEqual(['首场', '第 2 场', '复评']);
    expect(view.sessions[2].items[0]).toMatchObject({ status: 'IN_PROGRESS', roundNo: 2 });

    // 项目人员只看到本项目的日程；专家看到所分项目的日程
    const mine = (await api.call(chen, 'GET', `/projects/${pA}/review-sessions`)).json.data;
    expect(mine.sessions.map((s: any) => s.title)).toEqual(['首场', '复评']);
    expect(mine.sessions.every((s: any) => s.items.every((i: any) => i.projectId === pA))).toBe(
      true,
    );
    const expertView = (await api.call([...experts.values()][0]!, 'GET', '/me/review-sessions'))
      .json.data;
    expect(expertView.sessions.length).toBeGreaterThanOrEqual(3);
    expect((await api.call(chen, 'GET', `/reviews/${reviewId}/sessions`)).status).toBe(403);
  });

  test('the notice meta task is derived per project from the sessions it is scheduled in', async () => {
    const board = async () =>
      (await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`)).json.data as any;
    const pA = await createProject([]);
    const pB = await createProject([]);
    const created = await createReview(api, pmo, {
      title: '通知推出测试',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [pA, pB],
    });
    const taskId = created.json.data.task.id as string;
    const reviewId = created.json.data.review.id as string;
    const itemA = (created.json.data.items as any[]).find((i) => i.project.id === pA).activity.id;
    const done = async () => {
      const b = await board();
      const meta = b.metaTasks.find(
        (m: any) => m.taskId === taskId && m.templateCode === 'SCHEDULE_NOTICE',
      );
      return (b.progress as any[])
        .filter((p) => p.metaTaskId === meta.id)
        .map((p) => p.projectId)
        .sort();
    };
    const s = await api.call(pmo, 'POST', `/reviews/${reviewId}/sessions`, {
      items: [{ activityId: itemA }],
    });
    expect(await done()).toEqual([]);
    await api.call(pmo, 'POST', `/review-sessions/${s.json.data.session.id}/notice`, {});
    expect(await done()).toEqual([pA]);
  });

  test('registering research termination cancels the entries still waiting to start', async () => {
    // 种子项目一已过立项；先让种子设计评审出分（打分中不能登记研发中止）
    const li = experts.get(SEED_USER_IDS.li_sec)!;
    expect(
      (
        await api.call(li, 'POST', `/executions/${SEED_DESIGN_EXEC_ID}/submissions/me/submit`, {
          overallComment: DESIGN_SCORE.overallComment,
          items: DESIGN_SCORE.items,
        })
      ).status,
    ).toBe(200);
    expect(
      (await api.call(pmo, 'POST', `/executions/${SEED_DESIGN_EXEC_ID}/complete`, {})).status,
    ).toBe(200);
    // 项目一再参加一个评审：第一次未通过，第二次已排进下一场等开评
    const model = await createDecisiveReviewModel(api, pmo, { name: '中止测试', maxRounds: 2 });
    const created = await createReview(api, pmo, {
      title: '中止取消日程测试',
      kindCode: 'DESIGN_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [SEED_PROJ1_ID],
      reviewModelId: model,
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    const itemA = (created.json.data.items as any[])[0].activity.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    await dispatchReview(api, pmo, reviewId, [...experts.keys()], 2);
    const first = await start(itemA);
    expect(first.status).toBe(200);
    await score(first.json.data.execution.id);
    await api.call(pmo, 'POST', `/executions/${first.json.data.execution.id}/confirmation`, {});
    const next = await api.call(pmo, 'POST', `/reviews/${reviewId}/sessions`, {
      title: '复评',
      items: [{ activityId: itemA }],
    });
    expect(next.status).toBe(200);

    const term = await api.call(pmo, 'POST', `/projects/${SEED_PROJ1_ID}/termination`, {
      reason: '方向调整',
    });
    expect(term.status).toBe(200);
    const view = await sessions(reviewId);
    expect(view.sessions.map((s: any) => s.items[0].status)).toEqual(['DONE', 'CANCELLED']);
    expect(view.sessions[1].items[0].cancelReason).toBe('研发中止');
  });
});
