import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { openDashboardAnalysisDataSource } from '../../../packages/application/src/dashboard-analysis.ts';
import { createPlatformServices } from '../src/platform-services.ts';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { jobFetcher, pollJobUntilDone, type PolledJob } from './support/jobs.ts';
import {
  MISSING_ID,
  SEED_BASELINE_INIT_ID,
  SEED_EXPERT_IDS,
  SEED_PROJ1_ID,
  SEED_PROJECT_SET1_ID,
  SEED_REVIEW_DESIGN_ID,
  SEED_USERNAME_BY_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';
import { scheduleItem } from './support/review-steps.ts';

const EXPERT_IDS: string[] = Object.values(SEED_EXPERT_IDS);
const SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];

describe('dashboard AI analysis', () => {
  let api: ApiHarness;
  const tokens = new Map<string, string>();

  const request = (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return api.app.request(`${API_BASE}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };
  /** 发起分析：发起失败时给出响应；发起成功时轮询到任务结束，给出任务（started 是发起时的任务）。 */
  const generate = async (token: string, scope: unknown) => {
    const res = await request(token, 'POST', '/dashboard/analyses', { scope });
    const json = (await res.json()) as any;
    if (res.status !== 200) {
      return { status: res.status, json, started: null, job: null as PolledJob | null };
    }
    const started = json.data.job as PolledJob;
    const job = await pollJobUntilDone(jobFetcher(api, token), started.id);
    return { status: res.status, json, started, job };
  };

  const pmoCtx = async () => ({
    repos: api.repos,
    services: createPlatformServices(api.repos),
    actor: (await api.repos.users.findUserById(SEED_USER_IDS.pmo))!,
    traceId: 'test-trace',
    clientIp: null,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  });

  beforeAll(async () => {
    api = await createApiHarness('analysis');
    for (const name of ['pmo', 'chen_dev', 'admin', ...Object.keys(SEED_EXPERT_IDS)]) {
      tokens.set(name, await api.login(name));
    }
  });

  afterAll(async () => {
    await api.close();
  });

  test('overview analysis: generate as a long job, save, list and go stale when data changes', async () => {
    const pmo = tokens.get('pmo')!;
    const before = await api.call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(before.status).toBe(200);
    expect(before.json.data.modelAvailable).toBe(true);
    expect(before.json.data.latest).toBeNull();
    expect(before.json.data.stale).toBeNull();
    expect(before.json.data.history).toEqual([]);

    const run = await generate(pmo, { type: 'OVERVIEW' });
    expect(run.status).toBe(200);
    // 发起时即返回执行中的任务与第一条进度；范围键作为任务对象
    expect(run.started!.kind).toBe('DASHBOARD_ANALYSIS');
    expect(run.started!.status).toBe('RUNNING');
    expect(run.started!.progress?.stage).toBe('PREPARING');
    expect(run.job!.status).toBe('SUCCEEDED');
    const analysis = run.job!.result;
    expect(analysis.scopeType).toBe('OVERVIEW');
    expect(analysis.output.summary.length).toBeGreaterThan(0);
    expect(Array.isArray(analysis.output.findings)).toBe(true);
    expect(Array.isArray(analysis.output.watchItems)).toBe(true);
    expect(analysis.toolsUsed).toEqual(expect.arrayContaining(['get_overview', 'list_projects']));
    expect(analysis.modelName.length).toBeGreaterThan(0);

    // 每个要点都引用了范围内的项目或评审编号
    const { allowedRefs } = await openDashboardAnalysisDataSource(await pmoCtx(), {
      type: 'OVERVIEW',
    });
    for (const p of [...analysis.output.findings, ...analysis.output.watchItems]) {
      expect(p.refs.length).toBeGreaterThan(0);
      for (const ref of p.refs) expect(allowedRefs).toContain(ref);
    }

    const after = await api.call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(after.json.data.latest.id).toBe(analysis.id);
    expect(after.json.data.stale).toBe(false);
    expect(after.json.data.scopeKey).toBe('OVERVIEW:-:-:-');

    // 重新打开页面：按范围键找回自己最近一次分析任务；别人找不到
    const latest = await api.call(
      pmo,
      'GET',
      `/jobs/latest?kind=DASHBOARD_ANALYSIS&targetId=${encodeURIComponent(after.json.data.scopeKey)}`,
    );
    expect(latest.status).toBe(200);
    expect(latest.json.data.job.id).toBe(run.started!.id);
    expect(latest.json.data.job.result.id).toBe(analysis.id);
    const others = await api.call(
      tokens.get('admin')!,
      'GET',
      `/jobs/latest?kind=DASHBOARD_ANALYSIS&targetId=${encodeURIComponent(after.json.data.scopeKey)}`,
    );
    expect(others.json.data.job).toBeNull();
    expect(after.json.data.history).toHaveLength(1);
    const one = await api.call(pmo, 'GET', `/dashboard/analyses/${analysis.id}`);
    expect(one.status).toBe(200);
    expect(one.json.data.output).toEqual(analysis.output);

    // 其他筛选范围各自保存
    const byReview = await api.call(
      pmo,
      'GET',
      `/dashboard/analyses?scope=OVERVIEW&reviewId=${SEED_REVIEW_DESIGN_ID}`,
    );
    expect(byReview.json.data.latest).toBeNull();

    // 数据变动（新建一项评审）后，整体分析提示已过时
    const project = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-AI-A',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: 'AI 分析测试项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [SEED_USER_IDS.chen_dev],
    });
    expect(project.status).toBe(200);
    const review = await createReview(api, pmo, {
      title: 'AI 分析测试立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [project.json.data.id],
    });
    expect(review.status).toBe(200);
    const stale = await api.call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(stale.json.data.stale).toBe(true);
    expect(stale.json.data.scopeLabel).toContain('整体视图');
  });

  test('single-project analysis and its history', async () => {
    const pmo = tokens.get('pmo')!;
    const run = await generate(pmo, { type: 'PROJECT', projectId: SEED_PROJ1_ID });
    expect(run.job!.status).toBe('SUCCEEDED');
    const analysis = run.job!.result;
    expect(analysis.scopeType).toBe('PROJECT');
    expect(analysis.scopeLabel).toContain('项目');

    const list = await api.call(
      pmo,
      'GET',
      `/dashboard/analyses?scope=PROJECT&projectId=${SEED_PROJ1_ID}`,
    );
    expect(list.status).toBe(200);
    expect(list.json.data.latest.id).toBe(analysis.id);
    expect(list.json.data.scopeKey).toBe(`PROJECT:${SEED_PROJ1_ID}`);
    expect(list.json.data.stale).toBe(false);
  });

  test('the data source: released rounds in detail, scoring rounds as counts, no expert identity', async () => {
    const ctx = await pmoCtx();
    // 种子项目：立项已出分，设计评审打分中（2 人中 1 人已提交）
    const seed = await openDashboardAnalysisDataSource(ctx, {
      type: 'PROJECT',
      projectId: SEED_PROJ1_ID,
    });
    const seedProjects = (await seed.dataSource.listProjects()) as any;
    expect(seedProjects.projectCount).toBe(1);
    const seedDetail = (await seed.dataSource.getProjectDetail(
      seedProjects.projects[0].projectCode,
    )) as any;
    const seedRounds = (seedDetail.reviewItems as any[]).flatMap((i) => i.rounds as any[]);
    const seedReleased = seedRounds.find((r) => r.state === 'RELEASED');
    const seedScoring = seedRounds.find((r) => r.state === 'SCORING');
    expect(seedReleased.itemResults.length).toBeGreaterThan(0);
    expect(seedScoring.finalScore).toBeUndefined();
    expect(seedScoring.progress).toEqual({ assigned: 2, submitted: 1 });
    await expect(seed.dataSource.getRoundSubmissions(seedScoring.roundId)).rejects.toThrow(
      '已出分轮次',
    );
    await expect(seed.dataSource.getProjectDetail('NOT-IN-SCOPE')).rejects.toThrow(
      '不在本次分析范围内',
    );

    // 新项目走完一轮：两位专家提交后出分，分析可读到不署名的逐项填报
    const pmo = tokens.get('pmo')!;
    const project = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-AI-B',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: 'AI 分析明细项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'RESTRICTED',
      memberIds: [SEED_USER_IDS.chen_dev],
    });
    const projectId = project.json.data.id as string;
    const created = await createReview(api, pmo, {
      title: 'AI 分析明细评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [projectId],
    });
    const reviewId = created.json.data.review.id as string;
    await api.confirmReviewRubric(pmo, reviewId);
    const item = created.json.data.items[0];
    const preview = await api.call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 2 },
    });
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
    await scheduleItem(api, pmo, { activityId: item.activity.id });
    const start = await api.call(pmo, 'POST', `/activities/${item.activity.id}/executions`, {
      startImmediately: true,
    });
    const execId = start.json.data.execution.id as string;
    const detail = await api.call(pmo, 'GET', `/executions/${execId}`);
    const experts = (detail.json.data.experts as any[])
      .filter((e) => e.status === 'ASSIGNED')
      .map((e) => e.userId as string);
    expect(experts).toHaveLength(2);

    const scope = { type: 'PROJECT' as const, projectId };
    // 打分中：明细读不到
    const during = await openDashboardAnalysisDataSource(ctx, scope);
    await expect(during.dataSource.getRoundSubmissions(execId)).rejects.toThrow('已出分轮次');

    for (const [i, uid] of experts.entries()) {
      const submit = await api.call(
        tokens.get(SEED_USERNAME_BY_ID.get(uid)!)!,
        'POST',
        `/executions/${execId}/submissions/me/submit`,
        { overallComment: `意见${i + 1}：预算依据不足。`, items: SCORES },
      );
      expect(submit.status).toBe(200);
    }
    expect((await api.call(pmo, 'POST', `/executions/${execId}/complete`, {})).status).toBe(200);

    const { dataSource, allowedRefs } = await openDashboardAnalysisDataSource(ctx, scope);
    expect(allowedRefs).toContain('PRJ-AI-B');
    const projectDetail = (await dataSource.getProjectDetail('PRJ-AI-B')) as any;
    // 项目也加入了项目集里各评审任务的评审，这里看本测试的评审
    const mine = (projectDetail.reviewItems as any[]).find(
      (i) => i.reviewCode === created.json.data.review.reviewCode,
    );
    const round = mine.rounds[0];
    expect(round.state).toBe('RELEASED');
    expect(round.outcome).toBe('FAILED');
    expect(typeof round.finalScore).toBe('number');
    expect(projectDetail.reviewItems[0].materials).toBeDefined();
    const subs = (await dataSource.getRoundSubmissions(execId)) as any;
    expect(subs.experts.map((e: any) => e.no)).toEqual([1, 2]);
    expect(subs.experts[0].items).toHaveLength(5);
    // 主观得分 = 两位专家打分的平均（10 + 5 + 10 + 10 + 附加题 0）
    expect(subs.experts[0].subjectiveTotal).toBe(35);
    expect(subs.overall.subjectiveScore).toBe(35);
    expect(subs.experts[0].items[0].title.length).toBeGreaterThan(0);
    expect(subs.experts.map((e: any) => e.overallComment)).toContain('意见1：预算依据不足。');
    expect(subs.rubric.dimensions.length).toBeGreaterThan(0);
    // 范围外的轮次读不到
    await expect(seed.dataSource.getRoundSubmissions(execId)).rejects.toThrow('已出分轮次');

    const text = JSON.stringify({ seedProjects, seedDetail, projectDetail, subs });
    for (const id of EXPERT_IDS) expect(text).not.toContain(id);
    expect(text).not.toContain('张志远');
    expect(text).not.toContain('李雪梅');
    expect(text).not.toContain('expertId');
    expect(text).not.toContain('userId');
  });

  test('business admins only; bad scopes are 404', async () => {
    for (const name of ['chen_dev', 'admin', 'zhang_arch']) {
      const token = tokens.get(name)!;
      expect((await api.call(token, 'GET', '/dashboard/analyses?scope=OVERVIEW')).status).toBe(403);
      expect((await generate(token, { type: 'OVERVIEW' })).status).toBe(403);
    }
    const pmo = tokens.get('pmo')!;
    // 编号格式不对在入口回 400；格式对但不存在回 404。
    expect((await generate(pmo, { type: 'PROJECT', projectId: 'nope' })).status).toBe(400);
    expect((await generate(pmo, { type: 'PROJECT', projectId: MISSING_ID })).status).toBe(404);
    expect(
      (await api.call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW&reviewId=nope')).status,
    ).toBe(400);
    expect(
      (
        await api.call(
          pmo,
          'GET',
          '/dashboard/analyses?scope=OVERVIEW&reviewId=99999999-9999-4999-8999-999999999999',
        )
      ).status,
    ).toBe(404);
    expect((await api.call(pmo, 'GET', '/dashboard/analyses/nope')).status).toBe(404);
    expect((await generate(pmo, { type: 'OTHER' })).status).toBe(400);
  });

  test('without an active model the button has nothing to call: 409', async () => {
    const admin = tokens.get('admin')!;
    const models = await api.call(admin, 'GET', '/admin/models');
    expect(models.status).toBe(200);
    const list = (
      Array.isArray(models.json.data) ? models.json.data : models.json.data.items
    ) as any[];
    for (const m of list.filter((x) => x.isActive)) {
      const off = await api.call(admin, 'PATCH', `/admin/models/${m.id}`, { isActive: false });
      expect(off.status).toBe(200);
    }
    const pmo = tokens.get('pmo')!;
    const state = await api.call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(state.json.data.modelAvailable).toBe(false);
    // 之前保存的分析仍可查看
    expect(state.json.data.latest).not.toBeNull();
    const run = await generate(pmo, { type: 'OVERVIEW' });
    expect(run.status).toBe(409);
    expect(run.json.code).toBe('MODEL_GATEWAY_ERROR');
  });
});
