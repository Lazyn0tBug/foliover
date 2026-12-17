import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { openDashboardAnalysisDataSource } from '../../../packages/application/src/dashboard-analysis.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createTestRepositoryContext } from '../../../packages/infrastructure/tests/support/test-repos.ts';
import { createApiApp } from '../src/app.ts';
import { createPlatformServices } from '../src/platform-services.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
const SEED_REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301';
const PMO_ID = '11111111-1111-4111-8111-111111111102';
const CHEN_ID = '11111111-1111-4111-8111-111111111107';
const EXPERTS = {
  zhang_arch: '11111111-1111-4111-8111-111111111103',
  li_sec: '11111111-1111-4111-8111-111111111104',
  wang_qa: '11111111-1111-4111-8111-111111111105',
  zhao_mfg: '11111111-1111-4111-8111-111111111106',
} as const;
const EXPERT_IDS: string[] = Object.values(EXPERTS);
const USERNAME_BY_ID = new Map<string, string>(
  Object.entries(EXPERTS).map(([name, id]) => [id, name]),
);
const SCORES = [
  { itemId: 'init_val_01', score: 10, comment: '论证不足' },
  { itemId: 'init_val_02', score: 5, comment: '边界不清' },
  { itemId: 'init_tech_01', score: 10, comment: '基线缺失' },
  { itemId: 'init_del_01', score: 10, comment: '排期粗略' },
  { itemId: 'init_bonus_01', score: 0, comment: '' },
];

/** 读出 SSE 文本中各事件（event + data）。 */
function parseSse(text: string): { event: string; data: any }[] {
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const event =
        lines
          .find((l) => l.startsWith('event:'))
          ?.slice(6)
          .trim() ?? 'message';
      const data = lines
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n');
      return { event, data: data ? JSON.parse(data) : null };
    });
}

describe('v6 step 6: dashboard AI analysis', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  const tokens = new Map<string, string>();

  const request = (token: string, method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };
  const call = async (token: string, method: string, apiPath: string, body?: unknown) => {
    const res = await request(token, method, apiPath, body);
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
  const generate = async (token: string, scope: unknown) => {
    const res = await request(token, 'POST', '/dashboard/analyses', { scope });
    if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
      return { status: res.status, json: (await res.json()) as any, events: [] as any[] };
    }
    return { status: res.status, json: null, events: parseSse(await res.text()) };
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

  const pmoCtx = async () => ({
    repos,
    services: createPlatformServices(repos),
    actor: (await repos.admin.findUserById(PMO_ID))!,
    traceId: 'test-trace',
    clientIp: null,
    log: { info: () => {}, warn: () => {} },
  });

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v6-analysis-'));
    repos = await createTestRepositoryContext(path.join(tmpDir, 'v6-analysis.sqlite'));
    app = createApiApp(repos);
    for (const name of ['pmo', 'chen_dev', 'admin', ...Object.keys(EXPERTS)]) {
      tokens.set(name, await login(name));
    }
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('overview analysis: generate over SSE, save, list and go stale when data changes', async () => {
    const pmo = tokens.get('pmo')!;
    const before = await call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(before.status).toBe(200);
    expect(before.json.data.modelAvailable).toBe(true);
    expect(before.json.data.latest).toBeNull();
    expect(before.json.data.stale).toBeNull();
    expect(before.json.data.history).toEqual([]);

    const run = await generate(pmo, { type: 'OVERVIEW' });
    expect(run.status).toBe(200);
    expect(run.events.some((e) => e.event === 'progress')).toBe(true);
    const done = run.events.find((e) => e.event === 'done');
    expect(done).toBeTruthy();
    const analysis = done!.data.analysis;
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

    const after = await call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(after.json.data.latest.id).toBe(analysis.id);
    expect(after.json.data.stale).toBe(false);
    expect(after.json.data.history).toHaveLength(1);
    const one = await call(pmo, 'GET', `/dashboard/analyses/${analysis.id}`);
    expect(one.status).toBe(200);
    expect(one.json.data.output).toEqual(analysis.output);

    // 其他筛选范围各自保存
    const byReview = await call(
      pmo,
      'GET',
      `/dashboard/analyses?scope=OVERVIEW&reviewId=${SEED_REVIEW_DESIGN_ID}`,
    );
    expect(byReview.json.data.latest).toBeNull();

    // 数据变动（新建一项评审）后，整体分析提示已过时
    const project = await call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-AI-A',
      name: 'AI 分析测试项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: CHEN_ID,
      currentStageCode: 'INITIATION',
      visibilityScope: 'RESTRICTED',
      memberIds: [CHEN_ID],
    });
    expect(project.status).toBe(200);
    const review = await call(pmo, 'POST', '/reviews', {
      title: 'AI 分析测试立项评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [project.json.data.id],
    });
    expect(review.status).toBe(200);
    const stale = await call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(stale.json.data.stale).toBe(true);
    expect(stale.json.data.scopeLabel).toContain('整体视图');
  });

  test('single-project analysis and its history', async () => {
    const pmo = tokens.get('pmo')!;
    const run = await generate(pmo, { type: 'PROJECT', projectId: SEED_PROJ1_ID });
    const done = run.events.find((e) => e.event === 'done');
    expect(done).toBeTruthy();
    expect(done!.data.analysis.scopeType).toBe('PROJECT');
    expect(done!.data.analysis.scopeLabel).toContain('项目');

    const list = await call(
      pmo,
      'GET',
      `/dashboard/analyses?scope=PROJECT&projectId=${SEED_PROJ1_ID}`,
    );
    expect(list.status).toBe(200);
    expect(list.json.data.latest.id).toBe(done!.data.analysis.id);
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
    const project = await call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-AI-B',
      name: 'AI 分析明细项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: CHEN_ID,
      currentStageCode: 'INITIATION',
      visibilityScope: 'RESTRICTED',
      memberIds: [CHEN_ID],
    });
    const projectId = project.json.data.id as string;
    const created = await call(pmo, 'POST', '/reviews', {
      title: 'AI 分析明细评审',
      kindCode: 'INIT_REVIEW',
      rubricId: RUBRIC_INIT_ID,
      projectIds: [projectId],
    });
    const reviewId = created.json.data.review.id as string;
    await confirmReviewRubric(pmo, reviewId);
    const item = created.json.data.items[0];
    const preview = await call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 2 },
    });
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
    const start = await call(pmo, 'POST', `/activities/${item.activity.id}/executions`, {
      startImmediately: true,
    });
    const execId = start.json.data.execution.id as string;
    const detail = await call(pmo, 'GET', `/executions/${execId}`);
    const experts = (detail.json.data.experts as any[])
      .filter((e) => e.status === 'ASSIGNED')
      .map((e) => e.userId as string);
    expect(experts).toHaveLength(2);

    const scope = { type: 'PROJECT' as const, projectId };
    // 打分中：明细读不到
    const during = await openDashboardAnalysisDataSource(ctx, scope);
    await expect(during.dataSource.getRoundSubmissions(execId)).rejects.toThrow('已出分轮次');

    for (const [i, uid] of experts.entries()) {
      const submit = await call(
        tokens.get(USERNAME_BY_ID.get(uid)!)!,
        'POST',
        `/executions/${execId}/submissions/me/submit`,
        { overallComment: `意见${i + 1}：预算依据不足。`, items: SCORES },
      );
      expect(submit.status).toBe(200);
    }
    expect((await call(pmo, 'POST', `/executions/${execId}/complete`, {})).status).toBe(200);

    const { dataSource, allowedRefs } = await openDashboardAnalysisDataSource(ctx, scope);
    expect(allowedRefs).toContain('PRJ-AI-B');
    const projectDetail = (await dataSource.getProjectDetail('PRJ-AI-B')) as any;
    const round = projectDetail.reviewItems[0].rounds[0];
    expect(round.state).toBe('RELEASED');
    expect(round.outcome).toBe('FAILED_RETRYABLE');
    expect(typeof round.finalScore).toBe('number');
    expect(projectDetail.reviewItems[0].materials).toBeDefined();
    const subs = (await dataSource.getRoundSubmissions(execId)) as any;
    expect(subs.experts.map((e: any) => e.no)).toEqual([1, 2]);
    expect(subs.experts[0].items).toHaveLength(5);
    // v7：主观得分 = 两位专家打分的平均（10 + 5 + 10 + 10 + 附加题 0）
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
      expect((await call(token, 'GET', '/dashboard/analyses?scope=OVERVIEW')).status).toBe(403);
      expect((await generate(token, { type: 'OVERVIEW' })).status).toBe(403);
    }
    const pmo = tokens.get('pmo')!;
    // 编号格式不对在入口回 400；格式对但不存在回 404。
    expect((await generate(pmo, { type: 'PROJECT', projectId: 'nope' })).status).toBe(400);
    expect(
      (await generate(pmo, { type: 'PROJECT', projectId: '99999999-9999-4999-8999-999999999999' }))
        .status,
    ).toBe(404);
    expect(
      (await call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW&reviewId=nope')).status,
    ).toBe(400);
    expect(
      (
        await call(
          pmo,
          'GET',
          '/dashboard/analyses?scope=OVERVIEW&reviewId=99999999-9999-4999-8999-999999999999',
        )
      ).status,
    ).toBe(404);
    expect((await call(pmo, 'GET', '/dashboard/analyses/nope')).status).toBe(404);
    expect((await generate(pmo, { type: 'OTHER' })).status).toBe(400);
  });

  test('without an active model the button has nothing to call: 409', async () => {
    const admin = tokens.get('admin')!;
    const models = await call(admin, 'GET', '/admin/models');
    expect(models.status).toBe(200);
    const list = (
      Array.isArray(models.json.data) ? models.json.data : models.json.data.items
    ) as any[];
    for (const m of list.filter((x) => x.isActive)) {
      const off = await call(admin, 'PATCH', `/admin/models/${m.id}`, { isActive: false });
      expect(off.status).toBe(200);
    }
    const pmo = tokens.get('pmo')!;
    const state = await call(pmo, 'GET', '/dashboard/analyses?scope=OVERVIEW');
    expect(state.json.data.modelAvailable).toBe(false);
    // 之前保存的分析仍可查看
    expect(state.json.data.latest).not.toBeNull();
    const run = await generate(pmo, { type: 'OVERVIEW' });
    expect(run.status).toBe(409);
    expect(run.json.code).toBe('MODEL_GATEWAY_ERROR');
  });
});
