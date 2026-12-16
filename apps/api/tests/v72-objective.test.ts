import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

const PASSWORD = 'Foliover@2026';
// 与种子数据一致（测试不直接引用 packages/db）。
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301'; // 无客观项
const RUBRIC_GATE_ID = '33333333-3333-4333-8333-333333333303'; // rel_cov_threshold / rel_open_bugs
const CHEN_ID = '11111111-1111-4111-8111-111111111107';
const EXPERTS = {
  zhang_arch: '11111111-1111-4111-8111-111111111103',
  li_sec: '11111111-1111-4111-8111-111111111104',
  wang_qa: '11111111-1111-4111-8111-111111111105',
  zhao_mfg: '11111111-1111-4111-8111-111111111106',
} as const;
const USERNAME_BY_ID = new Map(Object.entries(EXPERTS).map(([name, id]) => [id, name]));

describe('v7.2 objective data entry', () => {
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

  /** 建项目 + 评审 + 分派，返回评审与各项目的活动 id。 */
  const setupReview = async (prefix: string, count: number) => {
    const projectIds: string[] = [];
    for (let i = 0; i < count; i++) {
      const res = await call(pmo, 'POST', '/projects', {
        projectCode: `${prefix}-${i}`,
        name: `客观数据测试项目 ${prefix}-${i}`,
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: CHEN_ID,
        currentStageCode: 'INITIATION',
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      });
      expect(res.status).toBe(200);
      projectIds.push(res.json.data.id);
    }
    const created = await call(pmo, 'POST', '/reviews', {
      title: `客观数据评审 ${prefix}`,
      kindCode: 'PRE_ACCEPT_REVIEW',
      rubricId: RUBRIC_GATE_ID,
      projectIds,
    });
    expect(created.status).toBe(200);
    const reviewId = created.json.data.review.id as string;
    await confirmReviewRubric(pmo, reviewId);
    const preview = await call(pmo, 'POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: reviewId },
      params: { expertsPerProject: 2, maxProjectsPerExpert: 10 },
    });
    expect(preview.status).toBe(200);
    const plan = preview.json.data;
    const confirmed = await call(pmo, 'POST', '/tasks/dispatch/confirm', {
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
    expect(confirmed.status).toBe(200);
    const activityIds = projectIds.map(
      (pid) =>
        (created.json.data.items as any[]).find((i) => i.project.id === pid).activity.id as string,
    );
    return { reviewId, activityIds };
  };

  const prepare = async (activityId: string) => {
    const res = await call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: false,
    });
    expect(res.status).toBe(200);
    return {
      execId: res.json.data.execution.id as string,
      experts: (res.json.data.experts as any[])
        .filter((e) => e.status === 'ASSIGNED')
        .map((e) => e.userId as string),
    };
  };

  const put = (execId: string, values: unknown[], token = pmo) =>
    call(token, 'PUT', `/executions/${execId}/objective`, { values });

  const itemOf = (view: any, itemId: string) =>
    (view.items as any[]).find((i) => i.itemId === itemId);

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v72-objective-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'v72-objective.sqlite'),
    });
    app = createApiApp(repos);
    pmo = await login('pmo');
    for (const name of [...Object.keys(EXPERTS), 'chen_dev']) tokens.set(name, await login(name));
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('entry in PREPARING: permissions, validation, partial rows, "/", start gate', async () => {
    const { activityIds } = await setupReview('PRJ-OBJ-A', 1);
    const { execId, experts } = await prepare(activityIds[0]!);
    expect(experts.length).toBeGreaterThan(0);
    const expertToken = tokenOf(experts[0]!);

    // 筹备中：业务管理员可读可写；专家 403；无关人员 404
    const empty = await call(pmo, 'GET', `/executions/${execId}/objective`);
    expect(empty.status).toBe(200);
    expect(empty.json.data.editable).toBe(true);
    expect((empty.json.data.items as any[]).map((i) => i.itemId)).toEqual([
      'rel_cov_threshold',
      'rel_open_bugs',
    ]);
    expect((await call(expertToken, 'GET', `/executions/${execId}/objective`)).status).toBe(403);
    expect(
      (await call(tokens.get('chen_dev')!, 'GET', `/executions/${execId}/objective`)).status,
    ).toBe(404);
    const byExpert = await put(
      execId,
      [{ itemId: 'rel_cov_threshold', target: 10, actual: 9 }],
      expertToken,
    );
    expect(byExpert.status).toBe(403);

    // 校验：逐项指出错误，整批不写入
    const bad = await put(execId, [
      { itemId: 'rel_cov_threshold', notApplicable: true },
      { itemId: 'rel_open_bugs', target: 0, actual: 1 },
      { itemId: 'no_such_item', target: 1, actual: 1 },
    ]);
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('VALIDATION_ERROR');
    expect((bad.json.data.details as any[]).map((d) => d.itemId).sort()).toEqual([
      'no_such_item',
      'rel_cov_threshold',
      'rel_open_bugs',
    ]);
    const stillEmpty = await call(pmo, 'GET', `/executions/${execId}/objective`);
    expect((stillEmpty.json.data.items as any[]).every((i) => !i.value)).toBe(true);

    // 只填了一半的行可以保存，但没有结果；开评被挡并列出缺项
    const half = await put(execId, [{ itemId: 'rel_cov_threshold', target: 10 }]);
    expect(half.status).toBe(200);
    expect(itemOf(half.json.data, 'rel_cov_threshold').value.target).toBe(10);
    expect(itemOf(half.json.data, 'rel_cov_threshold').value.result ?? null).toBeNull();
    const gate = await call(pmo, 'POST', `/executions/${execId}/start`);
    expect(gate.status).toBe(422);
    expect(gate.json.code).toBe('OBJECTIVE_DATA_INCOMPLETE');
    expect(gate.json.data.details.missingItemIds.sort()).toEqual([
      'rel_cov_threshold',
      'rel_open_bugs',
    ]);

    // 补齐：完成率 90% 通过；严重缺陷项填「/」（不适用，不参与判定）
    const full = await put(execId, [
      { itemId: 'rel_cov_threshold', target: 10, actual: 9, comment: '按 12 月测试报告' },
      { itemId: 'rel_open_bugs', notApplicable: true },
    ]);
    expect(full.status).toBe(200);
    expect(itemOf(full.json.data, 'rel_cov_threshold').value.result.passed).toBe(true);
    expect(itemOf(full.json.data, 'rel_open_bugs').value.notApplicable).toBe(true);
    expect(full.json.data.progress).toEqual({ total: 2, entered: 2 });

    // 整行清空且无说明的会被删除
    const cleared = await put(execId, [{ itemId: 'rel_open_bugs' }]);
    expect(cleared.status).toBe(200);
    expect(itemOf(cleared.json.data, 'rel_open_bugs').value ?? null).toBeNull();
    await put(execId, [{ itemId: 'rel_open_bugs', target: 3, actual: 3 }]);

    const detail = await call(pmo, 'GET', `/executions/${execId}`);
    expect(detail.json.data.objectiveProgress).toEqual({ total: 2, entered: 2 });

    // 审计只记录项，不记录数值
    const audits = await call(
      pmo,
      'GET',
      `/admin/audit-logs?action=OBJECTIVE_DATA_SAVED&targetId=${execId}&pageSize=50`,
    );
    expect(audits.status).toBe(200);
    const saved = audits.json.data.items as any[];
    expect(saved.length).toBeGreaterThan(0);
    const snapshots = JSON.stringify(saved.map((a) => a.diffSnapshot));
    expect(snapshots).toContain('rel_cov_threshold');
    expect(snapshots).not.toContain('按 12 月');

    // 开评后：冻结；专家只读可见；submissions/me 带上客观项
    const started = await call(pmo, 'POST', `/executions/${execId}/start`);
    expect(started.status).toBe(200);
    const frozen = await put(execId, [{ itemId: 'rel_open_bugs', target: 3, actual: 2 }]);
    expect(frozen.status).toBe(409);
    const asExpert = await call(expertToken, 'GET', `/executions/${execId}/objective`);
    expect(asExpert.status).toBe(200);
    expect(asExpert.json.data.editable).toBe(false);
    expect(itemOf(asExpert.json.data, 'rel_cov_threshold').value.actual).toBe(9);
    const mine = await call(expertToken, 'GET', `/executions/${execId}/submissions/me`);
    expect(mine.status).toBe(200);
    expect((mine.json.data.objectiveItems as any[]).map((i) => i.itemId)).toEqual([
      'rel_cov_threshold',
      'rel_open_bugs',
    ]);
    const adminView = await call(pmo, 'GET', `/executions/${execId}/objective`);
    expect(adminView.json.data.editable).toBe(false);

    // 撤回后新开执行：沿用上一轮客观数据
    const revoked = await call(pmo, 'POST', `/executions/${execId}/revoke`, { reason: '材料补充' });
    expect(revoked.status).toBe(200);
    const next = await prepare(activityIds[0]!);
    expect(next.execId).not.toBe(execId);
    const carried = await call(pmo, 'GET', `/executions/${next.execId}/objective`);
    expect(carried.json.data.editable).toBe(true);
    expect(itemOf(carried.json.data, 'rel_cov_threshold').value).toMatchObject({
      target: 10,
      actual: 9,
      result: { passed: true },
    });
    expect(itemOf(carried.json.data, 'rel_open_bugs').value).toMatchObject({
      target: 3,
      actual: 3,
    });

    // 第二轮：严重缺陷项改填「/」后开评、打分、出分；客观项抄入总体评分
    expect(
      (await put(next.execId, [{ itemId: 'rel_open_bugs', notApplicable: true }])).status,
    ).toBe(200);
    expect((await call(pmo, 'POST', `/executions/${next.execId}/start`)).status).toBe(200);
    for (const userId of next.experts) {
      const sub = await call(
        tokenOf(userId),
        'POST',
        `/executions/${next.execId}/submissions/me/submit`,
        {
          overallComment: '同意准出。',
          items: [
            { itemId: 'rel_sec_gate', passed: true },
            { itemId: 'rel_notes', comment: '回滚预案已演练。' },
          ],
        },
      );
      expect(sub.status).toBe(200);
    }
    const done = await call(pmo, 'POST', `/executions/${next.execId}/complete`, {});
    expect(done.status).toBe(200);
    const overall = done.json.data.overallScore;
    expect(overall.outcome).toBe('PASSED');
    expect(overall.failedPassItemIds).toEqual([]);
    const cov = (overall.items as any[]).find((i) => i.itemId === 'rel_cov_threshold');
    expect(cov).toMatchObject({ passed: true, counts: { target: 10, actual: 9 } });
    const bugs = (overall.items as any[]).find((i) => i.itemId === 'rel_open_bugs');
    expect(bugs.notApplicable).toBe(true);
    expect(bugs.passed).toBeUndefined();
    expect(bugs.counts).toBeUndefined();
    const result = await call(pmo, 'GET', `/executions/${next.execId}/result`);
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.json.data)).toContain('"notApplicable":true');
  });

  test('startImmediately is blocked when data is missing and creates no node', async () => {
    const { activityIds } = await setupReview('PRJ-OBJ-B', 1);
    const res = await call(pmo, 'POST', `/activities/${activityIds[0]}/executions`, {
      startImmediately: true,
    });
    expect(res.status).toBe(422);
    expect(res.json.code).toBe('OBJECTIVE_DATA_INCOMPLETE');
    const activity = await call(pmo, 'GET', `/activities/${activityIds[0]}`);
    expect(activity.status).toBe(200);
    expect(activity.json.data.executions).toHaveLength(0);
    // 回滚后仍可正常建筹备节点
    await prepare(activityIds[0]!);
  });

  test('editing the review rubric syncs PREPARING nodes and clears entries that no longer fit', async () => {
    const { reviewId, activityIds } = await setupReview('PRJ-OBJ-D', 1);
    const { execId } = await prepare(activityIds[0]!);
    expect(
      (
        await put(execId, [
          { itemId: 'rel_cov_threshold', target: 10, actual: 9 },
          { itemId: 'rel_open_bugs', notApplicable: true },
        ])
      ).status,
    ).toBe(200);

    // v7.3：评审里修改评分模型（删掉一个客观项、改另一个的公式）
    const current = (await call(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data;
    const schema = structuredClone(current.rubric.schemaJson);
    for (const dim of schema.dimensions) {
      dim.items = dim.items.filter((i: any) => i.itemId !== 'rel_open_bugs');
      for (const i of dim.items)
        if (i.itemId === 'rel_cov_threshold') i.scoring.formula = '=完成率 >= 95';
    }
    const saved = await call(pmo, 'PUT', `/reviews/${reviewId}/rubric`, { schemaJson: schema });
    expect(saved.status).toBe(200);
    expect(saved.json.data.syncedExecutionCount).toBe(1);
    expect(saved.json.data.clearedObjectiveItemIds).toEqual([
      { executionId: execId, itemIds: ['rel_open_bugs'] },
    ]);
    // 节点快照跟着评审的新版本；保留的录入按新公式重算（90% < 95%，不达标）
    const exec = await call(pmo, 'GET', `/executions/${execId}`);
    expect(exec.json.data.execution.rubricId).toBe(saved.json.data.rubricId);
    const view = (await call(pmo, 'GET', `/executions/${execId}/objective`)).json.data;
    expect(view.items).toHaveLength(1);
    expect(itemOf(view, 'rel_cov_threshold').value.result.passed).toBe(false);
    // 修改后须重新确认才能开评
    expect((await call(pmo, 'POST', `/executions/${execId}/start`)).json.code).toBe(
      'RUBRIC_NOT_CONFIRMED',
    );
  });

  test('switching the review rubric in PREPARING clears entries that no longer fit', async () => {
    const { reviewId, activityIds } = await setupReview('PRJ-OBJ-C', 1);
    const { execId } = await prepare(activityIds[0]!);
    expect(
      (
        await put(execId, [
          { itemId: 'rel_cov_threshold', target: 10, actual: 9 },
          { itemId: 'rel_open_bugs', notApplicable: true },
        ])
      ).status,
    ).toBe(200);

    // 评审项的执行节点不能单独换评分模型
    const exec = await call(pmo, 'GET', `/executions/${execId}`);
    const own = await call(pmo, 'PATCH', `/executions/${execId}`, {
      rubricSnapshot: exec.json.data.execution.rubricSnapshot,
    });
    expect(own.status).toBe(409);

    // 评审整体换成没有客观项的评分模型 → 全部清掉
    const switched = await call(pmo, 'PATCH', `/reviews/${reviewId}`, { rubricId: RUBRIC_INIT_ID });
    expect(switched.status).toBe(200);
    expect(switched.json.data.clearedObjectiveItemIds).toEqual([
      { executionId: execId, itemIds: ['rel_cov_threshold', 'rel_open_bugs'] },
    ]);
    const none = await call(pmo, 'GET', `/executions/${execId}/objective`);
    expect(none.json.data.items).toHaveLength(0);
    // v7.3：换了评分模型须重新确认
    expect((await call(pmo, 'POST', `/executions/${execId}/start`)).json.code).toBe(
      'RUBRIC_NOT_CONFIRMED',
    );
    await confirmReviewRubric(pmo, reviewId);
    // 没有客观项时可直接开评
    expect((await call(pmo, 'POST', `/executions/${execId}/start`)).status).toBe(200);
  });
});
