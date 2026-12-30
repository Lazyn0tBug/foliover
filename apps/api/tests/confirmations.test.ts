import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { dispatchReview, scheduleItem } from './support/review-steps.ts';
import { createDecisiveReviewModel, createReview } from './support/review-tasks.ts';
import {
  SEED_BASELINE_INIT_ID,
  SEED_PROJ1_ID,
  SEED_PROJ2_ID,
  SEED_PROJECT_SET1_ID,
  SEED_USER_IDS,
} from './support/seed.ts';

const FULL_SCORES = [
  { itemId: 'init_val_01', score: 25, comment: '' },
  { itemId: 'init_val_02', score: 15, comment: '' },
  { itemId: 'init_tech_01', score: 35, comment: '' },
  { itemId: 'init_del_01', score: 25, comment: '' },
  { itemId: 'init_bonus_01', score: 5, comment: '' },
];
const LOW_SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];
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

/**
 * 评审确认与研发中止：每一次出分后由业务管理员确认，项目人员确认后才看到结果；
 * 环节推进只认确认了的通过；研发中止在项目上登记，可以撤销。
 */
describe('review confirmations and research termination', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  const experts = new Map<string, string>();
  let seq = 0;

  beforeAll(async () => {
    api = await createApiHarness('confirmations');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
    for (const name of ['zhang_arch', 'li_sec'] as const) {
      experts.set(SEED_USER_IDS[name], await api.login(name));
    }
  });

  afterAll(async () => {
    await api.close();
  });

  const createProject = async () => {
    seq += 1;
    const res = await api.call(pmo, 'POST', '/projects', {
      projectCode: `PRJ-CONF-${seq}`,
      projectSetId: SEED_PROJECT_SET1_ID,
      name: `确认测试项目 ${seq}`,
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [SEED_USER_IDS.chen_dev],
    });
    expect(res.status).toBe(200);
    return res.json.data.id as string;
  };

  const scoreRound = async (activityId: string, scores: typeof FULL_SCORES) => {
    await scheduleItem(api, pmo, { activityId: activityId });
    const start = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(start.status).toBe(200);
    const execId = start.json.data.execution.id as string;
    for (const token of experts.values()) {
      const submit = await api.call(token, 'POST', `/executions/${execId}/submissions/me/submit`, {
        overallComment: '确认测试的总体意见',
        items: scores,
      });
      expect(submit.status).toBe(200);
    }
    const done = await api.call(pmo, 'POST', `/executions/${execId}/complete`, {});
    expect(done.status).toBe(200);
    return execId;
  };

  const confirmedNotices = async () =>
    ((await api.call(chen, 'GET', '/notifications?pageSize=50')).json.data.items as any[]).filter(
      (n) => String(n.title).startsWith('评审结果已确认'),
    );

  const taskItemOf = async (taskId: string, projectId: string) =>
    (
      (await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`)).json.data
        .taskItems as any[]
    ).find((i) => i.taskId === taskId && i.projectId === projectId);

  test('a scored round is confirmed before project members see it and before the stage moves', async () => {
    const model = await createDecisiveReviewModel(api, pmo, { name: '按分确认', maxRounds: 2 });
    const pA = await createProject();
    const pB = await createProject();
    const created = await createReview(api, pmo, {
      title: '确认测试立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [pA, pB],
      reviewModelId: model,
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    const taskId = created.json.data.task.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    await dispatchReview(api, pmo, reviewId, [...experts.keys()], 2);
    const itemOf = (pid: string) =>
      (created.json.data.items as any[]).find((i) => i.project.id === pid).activity.id as string;

    const execA = await scoreRound(itemOf(pA), FULL_SCORES);

    // 还没有确认：项目人员看不到结论，业务管理员看得到；环节不推进；没有通知
    const hidden = await api.call(chen, 'GET', `/executions/${execA}/result`);
    expect(hidden.status).toBe(403);
    expect(hidden.json.code).toBe('RESULT_NOT_CONFIRMED');
    expect((await api.call(chen, 'GET', `/executions/${execA}/export`)).status).toBe(403);
    const memberView = (await api.call(chen, 'GET', `/projects/${pA}`)).json.data;
    const memberItem = (memberView.activities as any[]).find((a) => a.reviewId === reviewId);
    expect(memberItem.status).toBe('IN_PROGRESS');
    expect(memberItem.currentExecutionSummary).toMatchObject({
      awaitingConfirmation: true,
      outcome: null,
      finalScore: null,
    });
    expect(
      (await api.call(chen, 'GET', `/activities/${itemOf(pA)}`)).json.data.activity.status,
    ).toBe('IN_PROGRESS');
    expect((await api.call(pmo, 'GET', `/executions/${execA}/result`)).status).toBe(200);
    const adminView = (await api.call(pmo, 'GET', `/projects/${pA}`)).json.data;
    expect(adminView.progress.stageCode).toBe('INITIATION');
    expect((adminView.activities as any[]).find((a) => a.reviewId === reviewId).status).toBe(
      'PASSED',
    );
    expect(await confirmedNotices()).toHaveLength(0);
    const review = (await api.call(pmo, 'GET', `/reviews/${reviewId}`)).json.data;
    expect(review.unconfirmedCount).toBe(1);

    // 确认：按评分结果，不要材料；项目人员收到通知，看到结果；环节推进；任务上本项目完成
    const confirmed = await api.call(pmo, 'POST', `/executions/${execA}/confirmation`, {});
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.data.confirmation).toMatchObject({
      result: 'PASSED',
      basis: 'SCORE_RESULT',
      supersedesId: null,
    });
    const firstId = confirmed.json.data.confirmation.id as string;
    expect(await confirmedNotices()).toHaveLength(1);
    const shown = await api.call(chen, 'GET', `/executions/${execA}/result`);
    expect(shown.status).toBe(200);
    expect(shown.json.data.confirmation.id).toBe(firstId);
    // 立项评审确认后任务项完成；项目进入日常管理以立项确认为准
    expect((await api.call(chen, 'GET', `/projects/${pA}`)).json.data.progress.stageCode).toBe(
      'INITIATION',
    );
    expect((await taskItemOf(taskId, pA)).completedAt).toBeTruthy();

    // 再确认一次要指明更正哪一条；更正不再通知
    const again = await api.call(pmo, 'POST', `/executions/${execA}/confirmation`, {});
    expect(again.status).toBe(409);
    const corrected = await api.call(pmo, 'POST', `/executions/${execA}/confirmation`, {
      supersedesId: firstId,
      note: '补写说明',
    });
    expect(corrected.status).toBe(200);
    expect(corrected.json.data.confirmation).toMatchObject({
      supersedesId: firstId,
      note: '补写说明',
    });
    expect(await confirmedNotices()).toHaveLength(1);

    // 一次确认整个评审：把还没有确认的那一项（本轮未通过）确认掉
    const execB = await scoreRound(itemOf(pB), LOW_SCORES);
    const all = await api.call(pmo, 'POST', `/reviews/${reviewId}/confirmations`, {});
    expect(all.status).toBe(200);
    expect(all.json.data.confirmedCount).toBe(1);
    expect(all.json.data.confirmations[0]).toMatchObject({ targetId: execB, result: 'FAILED' });
    // 本轮未通过还可以再评：评审项没有结论，任务上本项目不完成
    expect((await taskItemOf(taskId, pB)).completedAt).toBeNull();
    expect((await api.call(pmo, 'GET', `/reviews/${reviewId}`)).json.data.unconfirmedCount).toBe(0);

    // 项目人员不能确认；作废确认过的那一次后，确认不再算数，环节退回
    expect((await api.call(chen, 'POST', `/executions/${execA}/confirmation`, {})).status).toBe(
      403,
    );
    const revoked = await api.call(pmo, 'POST', `/executions/${execA}/revoke`, {
      reason: '计分有误',
    });
    expect(revoked.status).toBe(200);
    expect((await api.call(pmo, 'GET', `/projects/${pA}`)).json.data.progress.stageCode).toBe(
      'INITIATION',
    );
    const voided = await api.call(pmo, 'POST', `/executions/${execA}/confirmation`, {
      supersedesId: corrected.json.data.confirmation.id,
    });
    expect(voided.status).toBe(409);
  });

  test('research termination is registered on the project and can be revoked', async () => {
    const path = `/projects/${SEED_PROJ1_ID}/termination`;
    // 还在立项的项目不能登记
    const early = await api.call(pmo, 'POST', `/projects/${SEED_PROJ2_ID}/termination`, {
      reason: '不再投入',
    });
    expect(early.status).toBe(409);
    // 原因必填；项目人员不能登记
    expect((await api.call(pmo, 'POST', path, { reason: ' ' })).status).toBe(400);
    expect((await api.call(chen, 'POST', path, { reason: '不再投入' })).status).toBe(403);
    // 有一次正在打分时不能登记
    const busy = await api.call(pmo, 'POST', path, { reason: '不再投入' });
    expect(busy.status).toBe(409);
    expect(busy.json.message).toContain('打分');

    // 打分结束后可以登记
    const li = experts.get(SEED_USER_IDS.li_sec)!;
    const submit = await api.call(
      li,
      'POST',
      `/executions/${SEED_DESIGN_EXEC_ID}/submissions/me/submit`,
      {
        overallComment: DESIGN_SCORE.overallComment,
        items: DESIGN_SCORE.items,
      },
    );
    expect(submit.status).toBe(200);
    expect(
      (await api.call(pmo, 'POST', `/executions/${SEED_DESIGN_EXEC_ID}/complete`, {})).status,
    ).toBe(200);

    const before = (await api.call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`)).json.data;
    const open = (before.activities as any[]).filter((a) => a.status === 'PENDING');
    expect(open.length).toBeGreaterThan(0);

    const board = async () =>
      (await api.call(pmo, 'GET', `/project-sets/${SEED_PROJECT_SET1_ID}/tasks`)).json.data;
    const removedFor = (data: any) =>
      (data.taskItems as any[]).filter(
        (i) => i.projectId === SEED_PROJ1_ID && i.removedReason === '研发中止',
      );
    expect(removedFor(await board())).toEqual([]);

    const registered = await api.call(pmo, 'POST', path, { reason: '方向调整，不再投入' });
    expect(registered.status).toBe(200);
    expect(registered.json.data.confirmation).toMatchObject({
      kind: 'RESEARCH_TERMINATION',
      result: 'TERMINATED',
      note: '方向调整，不再投入',
    });
    const after = (await api.call(chen, 'GET', `/projects/${SEED_PROJ1_ID}`)).json.data;
    expect(after.progress).toMatchObject({ outcome: 'TERMINATED' });
    // 没有结论的评审项关闭；还没有开始的任务里的评审项随任务移出
    for (const a of open) {
      const left = (after.activities as any[]).find((x) => x.id === a.id);
      if (left) expect(left.status).toBe('CLOSED');
    }
    // 还没有开始的任务移出本项目
    const moved = removedFor(await board());
    expect(moved.length).toBeGreaterThan(0);
    const startedIds = new Set(
      ((await board()).tasks as any[]).filter((t) => t.startedAt).map((t) => t.id),
    );
    for (const item of moved) expect(startedIds.has(item.taskId)).toBe(false);
    // 再登记一次不行；项目人员看得到登记
    expect((await api.call(pmo, 'POST', path, { reason: '再来一次' })).status).toBe(409);
    const records = await api.call(chen, 'GET', `/projects/${SEED_PROJ1_ID}/terminations`);
    expect(records.status).toBe(200);
    expect(records.json.data.terminated).toBe(true);

    // 撤销：原因必填；没有结论的评审项按其轮次恢复
    expect((await api.call(pmo, 'POST', `${path}/revoke`, {})).status).toBe(400);
    const revoked = await api.call(pmo, 'POST', `${path}/revoke`, { reason: '登记错了项目' });
    expect(revoked.status).toBe(200);
    const restored = (await api.call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}`)).json.data;
    expect(restored.progress.outcome).toBe('ONGOING');
    // 关闭的评审项恢复，移出的任务把本项目放回（评审里重新有本项目的评审项）
    for (const a of open) {
      const back = (restored.activities as any[]).find((x) => x.reviewId === a.reviewId);
      expect(back.status).toBe('PENDING');
    }
    expect(removedFor(await board())).toEqual([]);
    const history = (await api.call(pmo, 'GET', `/projects/${SEED_PROJ1_ID}/terminations`)).json
      .data;
    expect(history.terminated).toBe(false);
    expect(history.records.map((r: any) => [r.result, r.superseded])).toEqual([
      ['TERMINATED', true],
      ['REVOKED', false],
    ]);
    expect((await api.call(pmo, 'POST', `${path}/revoke`, { reason: '又一次' })).status).toBe(409);
  });
});
