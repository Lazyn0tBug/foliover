import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
const SEED_BATCH1_ID = '66666666-6666-4666-8666-666666666601';
const SEED_REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301';
const CHEN_ID = '11111111-1111-4111-8111-111111111107';
const EXPERTS = {
  zhang_arch: '11111111-1111-4111-8111-111111111103',
  li_sec: '11111111-1111-4111-8111-111111111104',
  wang_qa: '11111111-1111-4111-8111-111111111105',
  zhao_mfg: '11111111-1111-4111-8111-111111111106',
} as const;
const USERNAME_BY_ID = new Map(Object.entries(EXPERTS).map(([name, id]) => [id, name]));

const LOW_SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];

describe('v6 step 5: results dashboard', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo: string;
  const tokens = new Map<string, string>();

  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as { code: string; data: any } };
  };

  /** v7.3：开评前须由业务管理员确认评审当前的评分模型 */
  const confirmReviewRubric = async (token: string, reviewId: string) => {
    const current = await call(token, 'GET', `/reviews/${reviewId}/rubric`);
    expect(current.status).toBe(200);
    // v7.4：先取得修改锁，再确认（不带请求体）
    const lock = await call(token, 'POST', `/reviews/${reviewId}/rubric/lock`);
    expect(lock.status).toBe(200);
    const res = await call(token, 'POST', `/reviews/${reviewId}/rubric/confirm`);
    expect(res.status).toBe(200);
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

  const tokenOf = (userId: string) => tokens.get(USERNAME_BY_ID.get(userId)!)!;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v6-dashboard-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v6-dashboard.sqlite'),
    });
    app = createApiApp(repos);
    pmo = await login('pmo');
    for (const name of [...Object.keys(EXPERTS), 'chen_dev', 'admin']) {
      tokens.set(name, await login(name));
    }
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('overview on seed data: distribution, groups and people-only progress', async () => {
    const res = await call(pmo, 'GET', '/dashboard/overview');
    expect(res.status).toBe(200);
    const data = res.json.data;
    expect(data.totals.itemCount).toBe(4);
    expect(data.totals.projectCount).toBe(2);
    expect(data.totals.distribution).toEqual({
      PASSED: 1,
      FAILED_RETRYABLE: 0,
      FAILED_FINAL: 0,
      IN_PROGRESS: 1,
      PENDING: 2,
      CLOSED: 0,
    });
    // 设计评审正在打分：2 位专家，1 人已提交（只含人数）
    expect(data.totals.scoringItemCount).toBe(1);
    expect(data.totals.scoringAssigned).toBe(2);
    expect(data.totals.scoringSubmitted).toBe(1);
    expect(data.byBatch.map((b: any) => b.batchId)).toEqual([SEED_BATCH1_ID]);
    expect(data.byStage.map((s: any) => s.stageCode)).toEqual([
      'INITIATION',
      'DESIGN',
      'PRE_ACCEPTANCE',
    ]);
    expect(data.byReview).toHaveLength(3);
    expect(data.items).toBeNull();

    // 按阶段、按评审筛选
    const design = await call(pmo, 'GET', '/dashboard/overview?stageCode=design');
    expect(design.json.data.totals.itemCount).toBe(1);
    const one = await call(pmo, 'GET', `/dashboard/overview?reviewId=${SEED_REVIEW_DESIGN_ID}`);
    expect(one.status).toBe(200);
    expect(one.json.data.items).toHaveLength(1);
    expect(one.json.data.items[0].projectId).toBe(SEED_PROJ1_ID);
    expect(one.json.data.items[0].scoringSubmitted).toBe(1);

    // 看板不含任何分数或专家身份
    const text = JSON.stringify(data);
    for (const id of Object.values(EXPERTS)) expect(text).not.toContain(id);
    expect(text).not.toContain('Score');
  });

  test('overview is for business admins only and checks its filters', async () => {
    expect((await call(tokens.get('chen_dev')!, 'GET', '/dashboard/overview')).status).toBe(403);
    expect((await call(tokens.get('zhang_arch')!, 'GET', '/dashboard/overview')).status).toBe(403);
    expect((await call(tokens.get('admin')!, 'GET', '/dashboard/overview')).status).toBe(403);
    // 编号格式不对在入口回 400；格式对但不存在回 404。
    expect((await call(pmo, 'GET', '/dashboard/overview?reviewId=nope')).status).toBe(400);
    expect(
      (await call(pmo, 'GET', '/dashboard/overview?reviewId=99999999-9999-4999-8999-999999999999'))
        .status,
    ).toBe(404);
    expect(
      (await call(pmo, 'GET', '/dashboard/overview?batchId=99999999-9999-4999-8999-999999999999'))
        .status,
    ).toBe(404);
    expect((await call(pmo, 'GET', '/dashboard/overview?stageCode=NOPE')).status).toBe(404);
  });

  test('retry rounds, progress and the single-project view', async () => {
    const batch = await call(pmo, 'POST', '/batches', {
      batchCode: 'B_DASH',
      name: '看板测试批次',
    });
    expect(batch.status).toBe(200);
    const batchId = batch.json.data.id as string;

    const createProject = async (code: string) => {
      const res = await call(pmo, 'POST', '/projects', {
        projectCode: code,
        name: `看板测试项目 ${code}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: CHEN_ID,
        currentStageCode: 'INITIATION',
        visibilityScope: 'RESTRICTED',
        memberIds: [CHEN_ID],
        batchId,
      });
      expect(res.status).toBe(200);
      return res.json.data.id as string;
    };
    const pA = await createProject('PRJ-DASH-A');
    const pB = await createProject('PRJ-DASH-B');

    const created = await call(pmo, 'POST', '/reviews', {
      title: '看板测试立项评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [pA, pB],
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    await confirmReviewRubric(pmo, reviewId);
    const itemA = (created.json.data.items as any[]).find((i) => i.project.id === pA);

    const preview = await call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 2 },
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    const confirm = await call(pmo, 'POST', '/tasks/dispatch/confirm', {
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

    // 首评：两位专家都给低分并写意见，出分为“未通过可再评”
    const start1 = await call(pmo, 'POST', `/activities/${itemA.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(start1.status).toBe(200);
    const exec1 = start1.json.data.execution.id as string;
    const detail1 = await call(pmo, 'GET', `/executions/${exec1}`);
    const experts = (detail1.json.data.experts as any[])
      .filter((e) => e.status === 'ASSIGNED')
      .map((e) => e.userId as string);
    expect(experts).toHaveLength(2);

    const scoring = await call(pmo, 'GET', `/dashboard/overview?reviewId=${reviewId}`);
    const scoringA = (scoring.json.data.items as any[]).find((i) => i.projectId === pA);
    expect(scoringA.status).toBe('IN_PROGRESS');
    expect(scoringA.scoringAssigned).toBe(2);
    expect(scoringA.scoringSubmitted).toBe(0);

    for (const [i, uid] of experts.entries()) {
      const submit = await call(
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
    const complete1 = await call(pmo, 'POST', `/executions/${exec1}/complete`, {});
    expect(complete1.status).toBe(200);
    expect(complete1.json.data.activityStatus).toBe('FAILED_RETRYABLE');

    // 再评开始，一人已提交
    const start2 = await call(pmo, 'POST', `/activities/${itemA.activity.id}/executions`, {
      startImmediately: true,
    });
    expect(start2.status).toBe(200);
    const exec2 = start2.json.data.execution.id as string;
    const submit2 = await call(
      tokenOf(experts[0]!),
      'POST',
      `/executions/${exec2}/submissions/me/submit`,
      { overallComment: '再评意见：预算依据已补充一半。', items: LOW_SCORES },
    );
    expect(submit2.status).toBe(200);

    const overview = await call(pmo, 'GET', `/dashboard/overview?batchId=${batchId}`);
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

    // 单项目视图：项目成员可看；意见按轮次汇总；打分中的轮次可看已提交专家的明细（不署名）
    const view = await call(tokens.get('chen_dev')!, 'GET', `/dashboard/projects/${pA}`);
    expect(view.status).toBe(200);
    const stages = view.json.data.stages as any[];
    expect(stages.map((s) => s.stageCode)).toEqual(['INITIATION']);
    const rounds = stages[0].items[0].rounds as any[];
    expect(rounds).toHaveLength(2);
    expect(rounds[0].outcome).toBe('FAILED_RETRYABLE');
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
    expect(rounds[1].details).toHaveLength(1);
    expect(rounds[1].details[0].no).toBe(1);
    expect(typeof rounds[1].details[0].totalScore).toBe('number');
    expect(rounds[1].opinions).toEqual(['再评意见：预算依据已补充一半。']);
    const viewText = JSON.stringify(view.json.data);
    for (const id of experts) expect(viewText).not.toContain(id);
    expect(viewText).not.toContain('张志远');
    expect(viewText).not.toContain('李雪梅');

    // 业务管理员可看；非成员专家看不到；系统管理员被拒绝
    expect((await call(pmo, 'GET', `/dashboard/projects/${pA}`)).status).toBe(200);
    expect((await call(tokenOf(experts[0]!), 'GET', `/dashboard/projects/${pA}`)).status).toBe(404);
    expect((await call(tokens.get('admin')!, 'GET', `/dashboard/projects/${pA}`)).status).toBe(403);
    expect((await call(pmo, 'GET', '/dashboard/projects/nope')).status).toBe(404);

    // 同组专家：本轮打分中的专家即使能看该项目，也看不到本轮明细，只看到提交人数；已出分的轮次照常可看
    const members = await call(pmo, 'PUT', `/projects/${pA}/members`, {
      members: [
        { userId: CHEN_ID, role: 'OWNER' },
        { userId: experts[1]!, role: 'MEMBER' },
      ],
    });
    expect(members.status).toBe(200);
    const peerView = await call(tokenOf(experts[1]!), 'GET', `/dashboard/projects/${pA}`);
    expect(peerView.status).toBe(200);
    const peerRounds = peerView.json.data.stages[0].items[0].rounds as any[];
    expect(peerRounds[1].lifecycleStatus).toBe('SCORING');
    expect(peerRounds[1].details).toEqual([]);
    expect(peerRounds[1].opinions).toEqual([]);
    expect(peerRounds[1].progress).toEqual({ assigned: 2, submitted: 1 });
    expect(peerRounds[0].details).toHaveLength(2);
    expect(JSON.stringify(peerView.json.data)).not.toContain('再评意见');
    // 非同组的项目成员仍可看本轮已提交的明细
    const ownerView = await call(tokens.get('chen_dev')!, 'GET', `/dashboard/projects/${pA}`);
    expect(ownerView.json.data.stages[0].items[0].rounds[1].details).toHaveLength(1);
  });
});
