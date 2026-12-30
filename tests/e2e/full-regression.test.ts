import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import ExcelJS from 'exceljs';
import type { RepositoryContext } from '../../packages/domain/src/ports/repository-context.ts';
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
} from '../../packages/rubric-core/src/hybrid-types.ts';
import { runWorkerTick } from '../../apps/worker/src/worker.ts';
import type { ApiEnvelope, CookieHttpClient } from './support/http-client.ts';
import { SEEDED, USER_IDS, startE2eEnv, type E2eEnv } from './support/env.ts';
import { pollJobUntilDone, settleJobResponse } from '../../apps/api/tests/support/jobs.ts';
import {
  confirmReviewRubric,
  createReviewItem,
  createReviewViaTask,
  dispatchReviewTasks,
  openReviewRubric,
  useReviewRule,
  submitHybridScore,
  scheduleItem,
} from './support/review-steps.ts';
import { buildSampleHybridExcelBuffer } from './support/sample-excel.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../packages/infrastructure/tests/support/timeouts.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

// 评审全流程：场景 2–5 共用同一套环境，并按顺序依赖前面场景建出的评分模型、项目、评审项与执行节点
// （calBaselineId、projAId 等）；登录与账号安全（不依赖这些数据）在 auth-security.test.ts。
describe('full-chain regression and security', () => {
  let env: E2eEnv;
  let repos: RepositoryContext;

  let adminClient: CookieHttpClient;
  let pmoClient: CookieHttpClient;
  let zhangClient: CookieHttpClient;
  let liClient: CookieHttpClient;
  let wangClient: CookieHttpClient;
  let chenClient: CookieHttpClient;
  let zhaoClient: CookieHttpClient;

  // Shared entities across scenarios
  /** 场景 2 开评后冻结的评审基线，后续场景选用它 */
  let calBaselineId = '';
  let projAId = '';
  let projBId = '';
  let actA1Id = '';
  let actB1Id = '';
  let execB1Id = '';

  beforeAll(async () => {
    env = await startE2eEnv();
    repos = env.repos;
    adminClient = env.clients.admin;
    pmoClient = env.clients.pmo;
    zhangClient = env.clients.zhang;
    liClient = env.clients.li;
    wangClient = env.clients.wang;
    chenClient = env.clients.chen;
    zhaoClient = env.clients.zhao;
  });

  afterAll(async () => {
    await env.close();
  });

  test('Scenario 2: Fixed stages, Excel import into a review -> Copilot job -> calibration, confirm & start freezes the baseline', async () => {
    // 五个环节固定：能读，不能改
    const stageGet = await pmoClient.json<{
      stages: Array<{ stageCode: string; name: string; sortOrder: number }>;
    }>('/api/v1/stages');
    expect(stageGet.status).toBe(200);
    expect(stageGet.body.data.stages.map((s) => s.name)).toEqual([
      '立项',
      '日常管理',
      '初验',
      '终验',
      '交付',
    ]);
    const stagePut = await pmoClient.json('/api/v1/stages', {
      method: 'PUT',
      jsonBody: { stages: [] },
    });
    expect(stagePut.status).toBe(404);

    // 1. Excel 导入到一个评审里（评分模型的修改都在评审中进行）
    const calProject = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V73-CAL',
        projectSetId: SEEDED.projectSet1Id,
        name: 'E2E 评分模型校准项目',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      },
    });
    expect(calProject.status).toBe(200);
    const calReview = await createReviewViaTask(pmoClient, {
      title: 'E2E 评分模型校准评审',
      kindCode: 'INIT_REVIEW',
      projectIds: [calProject.body.data.id],
    });
    expect(calReview.status).toBe(200);
    const calReviewId = calReview.body.data.review.id as string;
    const calActivityId = calReview.body.data.items[0].activity.id as string;
    await dispatchReviewTasks(pmoClient, calReviewId, [USER_IDS.wang_qa]);

    // 建评审时选了“稍后导入”：还没有评审基线
    expect(calReview.body.data.rubricMeta).toBeNull();
    const xlBuffer = await buildSampleHybridExcelBuffer();
    const form = new FormData();
    form.set('name', 'E2E Excel 编译混合评分模型');
    form.set(
      'file',
      new File([new Uint8Array(xlBuffer)], 'e2e_hybrid.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );

    const compileRes = await pmoClient.requestRaw(
      `/api/v1/reviews/${calReviewId}/rubric/import-excel`,
      { method: 'POST', body: form },
    );
    expect(compileRes.status).toBe(200);
    // 导入是长任务：发起后轮询 GET /jobs/:jobId，取回的结果与原同步接口的 data 相同
    const fetchPmoJob = (jobId: string) => pmoClient.requestRaw(`/api/v1/jobs/${jobId}`);
    const compiledEnv = (await (
      await settleJobResponse(fetchPmoJob, compileRes)
    ).json()) as ApiEnvelope<{
      rubricId: string;
      baselineId: string;
      applied: boolean;
      aiInferences: string[];
      warnings: string[];
      degraded: boolean;
    }>;
    // 导入生成新的评分模型（绑定本评审），内容复制为本评审的临时基线
    expect(compiledEnv.data.applied).toBe(true);
    expect(compiledEnv.data.aiInferences.length).toBeGreaterThanOrEqual(1);
    const compiledId = compiledEnv.data.rubricId;
    const imported = await openReviewRubric(pmoClient, calReviewId);
    expect(imported.boundRubricId).toBe(compiledId);
    const importedBaseline = imported.baseline as {
      baselineId: string;
      revision: number;
      frozen: boolean;
      schemaJson: HybridRubricSchemaDTO;
      sopMarkdown: string;
    };
    expect(importedBaseline.baselineId).toBe(compiledEnv.data.baselineId);
    expect(importedBaseline.frozen).toBe(false);
    expect(importedBaseline.schemaJson.schemaVersion).toBe('3.0');

    // 2. Simulate verdict on the review baseline
    const simRes = await pmoClient.json<{ results: Array<{ caseName: string }> }>(
      `/api/v1/rubric-baselines/${importedBaseline.baselineId}/simulate`,
      { jsonBody: { schemaJson: importedBaseline.schemaJson } },
    );
    expect(simRes.status).toBe(200);
    expect(simRes.body.data.results.length).toBeGreaterThanOrEqual(2);

    // 3. Copilot：发起即返回执行中的任务，轮询取回建议
    const copilotRes = await pmoClient.requestRaw(
      `/api/v1/reviews/${calReviewId}/rubric/copilot/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '把合格线设为 85 分',
          currentSchemaJson: importedBaseline.schemaJson,
          currentSopMarkdown: importedBaseline.sopMarkdown,
        }),
      },
    );
    expect(copilotRes.status).toBe(200);
    const copilotStarted = ((await copilotRes.json()) as ApiEnvelope<{ job: { id: string } }>).data
      .job;
    const copilotJob = await pollJobUntilDone(fetchPmoJob, copilotStarted.id);
    expect(copilotJob.status).toBe('SUCCEEDED');
    expect(copilotJob.result.schemaJson).toBeTruthy();
    expect(copilotJob.result.baseRevision).toBe(importedBaseline.revision);

    // 4. Calibrate a clean 3.0 rubric: score items + bonus item + pass item + comment item,
    //    then confirm and start the review: starting freezes the review baseline.
    //    端到端流程使用纯主观评分模型；客观数据录入由 objective-data 测试覆盖。
    const calibratedSchema: HybridRubricSchemaDTO = {
      schemaVersion: '3.0',
      scoreStep: 0.5,
      requireOverallComment: true,
      verdictRule: { passScore: 80 },
      dimensions: [
        {
          dimensionId: 'dim_arch_e2e',
          title: '一、系统设计与代码质量',
          maxScore: 100,
          items: [
            {
              itemId: 'e2e_score_arch',
              title: '系统分层与事务锁设计',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'e2e_score_arch',
              scoring: { method: 'EXPERT_SCORE', maxScore: 60, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'e2e_score_del',
              title: '契约测试与灰度发布准备',
              categoryTag: 'DELIVERY',
              sopAnchor: 'e2e_score_del',
              scoring: { method: 'EXPERT_SCORE', maxScore: 40, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'e2e_bonus_innov',
              title: '技术创新加分',
              categoryTag: 'GENERAL',
              sopAnchor: 'e2e_bonus_innov',
              bonus: true,
              scoring: { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 },
            },
            {
              itemId: 'e2e_veto_sec',
              title: '安全漏洞与权限隔离红线',
              categoryTag: 'SECURITY',
              sopAnchor: 'e2e_veto_sec',
              scoring: {
                method: 'EXPERT_PASS',
                voteRule: 'UNANIMOUS',
                requireCommentWhenFailed: true,
              },
            },
            {
              itemId: 'e2e_text_risk',
              title: '专家关键风险提示',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'e2e_text_risk',
              scoring: { method: 'EXPERT_COMMENT' },
            },
          ],
        },
      ],
    };

    const putRubric = await pmoClient.json<{ baselineId: string; revision: number }>(
      `/api/v1/reviews/${calReviewId}/rubric`,
      {
        method: 'PUT',
        jsonBody: {
          revision: importedBaseline.revision,
          schemaJson: calibratedSchema,
          sopMarkdown: '<!-- item:e2e_score_arch -->\n### 架构口径\n- 清晰完整。\n',
        },
      },
    );
    expect(putRubric.status).toBe(200);
    // 保存在本评审的同一份基线上，修订号加一
    expect(putRubric.body.data.baselineId).toBe(importedBaseline.baselineId);
    expect(putRubric.body.data.revision).toBe(importedBaseline.revision + 1);

    // 没确认不能开评；确认后开评，评审基线冻结，其他评审才能选用
    await scheduleItem(pmoClient, { activityId: calActivityId });
    const unconfirmed = await pmoClient.json(`/api/v1/activities/${calActivityId}/executions`, {
      jsonBody: { startImmediately: true },
    });
    expect(unconfirmed.status).toBe(422);
    expect(unconfirmed.body.code).toBe('RUBRIC_NOT_CONFIRMED');
    await confirmReviewRubric(pmoClient, calReviewId);
    await scheduleItem(pmoClient, { activityId: calActivityId });
    const calStart = await pmoClient.json(`/api/v1/activities/${calActivityId}/executions`, {
      jsonBody: { startImmediately: true },
    });
    expect(calStart.status).toBe(200);
    const frozen = await pmoClient.json<{ frozen: boolean; frozenAt: string | null }>(
      `/api/v1/rubric-baselines/${importedBaseline.baselineId}`,
    );
    expect(frozen.body.data.frozen).toBe(true);
    expect(frozen.body.data.frozenAt).toBeTruthy();
    calBaselineId = importedBaseline.baselineId;

    // 下一次评审派生自这次评审 → 改再评规则 → 确认 → 开评
    const nextProject = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V74-DERIVE',
        projectSetId: SEEDED.projectSet1Id,
        name: 'E2E 派生评审项目',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      },
    });
    expect(nextProject.status).toBe(200);
    const derived = await createReviewViaTask(pmoClient, {
      title: 'E2E 派生的下一次评审',
      kindCode: 'INIT_REVIEW',
      derivedFromReviewId: calReviewId,
      projectIds: [nextProject.body.data.id],
    });
    expect(derived.status).toBe(200);
    const derivedId = derived.body.data.review.id as string;
    const derivedActivityId = derived.body.data.items[0].activity.id as string;
    // 派生：复制冻结的评审基线为新评审的临时基线
    expect(derived.body.data.rubricMeta).toMatchObject({ rubricId: compiledId, frozen: false });
    expect(derived.body.data.rubricMeta.baselineId).not.toBe(calBaselineId);
    expect(derived.body.data.review.derivedFromReviewId).toBe(calReviewId);
    await dispatchReviewTasks(pmoClient, derivedId, [USER_IDS.wang_qa]);
    // 派生评审按自己选的评审模型进行；评审基线里没有再评规则
    await useReviewRule(pmoClient, derivedId, { maxRounds: 3, scoreCaps: [100, 90, 80] });
    const derivedRubric = await pmoClient.json<any>(`/api/v1/reviews/${derivedId}/rubric`);
    expect(derivedRubric.body.data.baseline.copiedFromBaselineId).toBe(calBaselineId);
    expect(derivedRubric.body.data.baseline.schemaJson.defaultRetryPolicy).toBeUndefined();
    const derivedItem = await pmoClient.json<any>(`/api/v1/activities/${derivedActivityId}`);
    expect(derivedItem.body.data.reviewRule).toMatchObject({
      maxRounds: 3,
      scoreCaps: [100, 90, 80],
      frozen: false,
    });
    await confirmReviewRubric(pmoClient, derivedId);
    await scheduleItem(pmoClient, { activityId: derivedActivityId });
    const derivedStart = await pmoClient.json(
      `/api/v1/activities/${derivedActivityId}/executions`,
      { jsonBody: { startImmediately: true } },
    );
    expect(derivedStart.status).toBe(200);
    // 开评后评审基线冻结，不能再保存
    const afterStart = await openReviewRubric(pmoClient, derivedId);
    expect(afterStart.locked).toBe(true);
    const relock = await pmoClient.json<any>(`/api/v1/reviews/${derivedId}/rubric`, {
      method: 'PUT',
      jsonBody: {
        revision: afterStart.baseline.revision,
        schemaJson: afterStart.baseline.schemaJson,
      },
    });
    expect(relock.status).toBe(409);
    expect(relock.body.code).toBe('REVIEW_RUBRIC_LOCKED');
  });

  test('Scenario 3: Skeleton project visibility, SYS_ADMIN isolation, parallel PREPARING & soft dependency blocking', async () => {
    // Project A: RESTRICTED, IND_MFG, zhao_mfg is MEMBER (project members cannot review it)
    const createA = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V5-A',
        projectSetId: SEEDED.projectSet1Id,
        name: 'E2E 制造项目 A',
        deptCode: 'DEPT_BIZ',
        industryCode: 'IND_MFG',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [USER_IDS.zhao_mfg],
      },
    });
    expect(createA.status).toBe(200);
    projAId = createA.body.data.id;

    // Project B: DEPT_ONLY, IND_GOV, no zhao_mfg / zhang_arch initially
    const createB = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V5-B',
        projectSetId: SEEDED.projectSet1Id,
        name: 'E2E 政务项目 B',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_GOV',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'DEPT_ONLY',
        memberIds: [],
      },
    });
    expect(createB.status).toBe(200);
    projBId = createB.body.data.id;

    // Visibility checks
    expect((await zhaoClient.json(`/api/v1/projects/${projAId}`)).status).toBe(200);
    expect((await zhaoClient.json(`/api/v1/projects/${projBId}`)).status).toBe(404);
    expect((await zhangClient.json(`/api/v1/projects/${projAId}`)).status).toBe(404);
    expect((await zhangClient.json(`/api/v1/projects/${projBId}`)).status).toBe(404);
    expect((await liClient.json(`/api/v1/projects/${projAId}`)).status).toBe(404);

    // Create Activity A1 (INITIATION) and Activity A2 (DESIGN, dependsOn A1) with offline/online MaterialRefs
    actA1Id = await createReviewItem(pmoClient, {
      title: '立项评审活动 A1',
      kindCode: 'INIT_REVIEW',
      projectId: projAId,
      baselineId: SEEDED.baselineInitId,
      rule: { maxRounds: 2, scoreCaps: [100, 90] },
      materials: [
        {
          id: 'm_offline',
          title: '线下纸质立项材料包',
          description: '会议室现场分发',
          versionTag: 'v1.0',
          isOnline: false,
        },
        {
          id: 'm_online',
          title: '内网基准参考文档',
          versionTag: 'v1.1',
          isOnline: true,
          onlineUrl: 'https://intranet.foliover.local/docs/e2e-spec',
        },
      ],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    const actA2Id = await createReviewItem(pmoClient, {
      title: '设计评审活动 A2（依赖 A1）',
      kindCode: 'DESIGN_REVIEW',
      projectId: projAId,
      baselineId: calBaselineId,
      rule: { maxRounds: 2, scoreCaps: [100, 85] },
      dependsOnActivityId: actA1Id,
      materials: [{ id: 'm_design', title: '系统设计初稿说明', isOnline: false }],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    // Parallel preparation: create PREPARING execution on A2 while A1 is still PENDING!
    const prepA2 = await pmoClient.json<{ execution: { id: string; lifecycleStatus: string } }>(
      `/api/v1/activities/${actA2Id}/executions`,
      {
        jsonBody: {
          startImmediately: false,
        },
      },
    );
    expect(prepA2.status).toBe(200);
    expect(prepA2.body.data.execution.lifecycleStatus).toBe('PREPARING');
    const execA2Id = prepA2.body.data.execution.id;

    // 筹备节点的分数上限按评审规则（第一次最高 100 分），不能在节点上另设
    expect((prepA2.body.data.execution as any).scoreCap).toBe(100);

    // Attempting to start A2 while A1 is not PASSED -> 409 DEPENDENCY_NOT_SATISFIED
    await scheduleItem(pmoClient, { execId: execA2Id });
    const blockedStartA2 = await pmoClient.json(`/api/v1/executions/${execA2Id}/start`, {
      jsonBody: {},
    });
    expect(blockedStartA2.status).toBe(409);
    expect(blockedStartA2.body.code).toBe('DEPENDENCY_NOT_SATISFIED');

    // Create & complete Activity B1 on Project B to test SYS_ADMIN blind isolation & audit masking
    actB1Id = await createReviewItem(pmoClient, {
      title: 'B 项目立项评审',
      kindCode: 'INIT_REVIEW',
      projectId: projBId,
      baselineId: SEEDED.baselineInitId,
      rule: { maxRounds: 2, scoreCaps: [100, 90] },
      materials: [{ id: 'mb1', title: 'B 项目立项书', isOnline: false }],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    await scheduleItem(pmoClient, { activityId: actB1Id });
    const startB1 = await pmoClient.json<{ execution: { id: string } }>(
      `/api/v1/activities/${actB1Id}/executions`,
      {
        jsonBody: {
          startImmediately: true,
        },
      },
    );
    expect(startB1.status).toBe(200);
    execB1Id = startB1.body.data.execution.id;

    // Now zhang_arch can view Project B as assigned expert
    expect((await zhangClient.json(`/api/v1/projects/${projBId}`)).status).toBe(200);
    // chen_dev (project owner, non-expert) cannot score
    expect((await chenClient.json(`/api/v1/executions/${execB1Id}/submissions/me`)).status).toBe(
      403,
    );

    expect((await submitHybridScore(zhangClient, execB1Id, { targetTotal: 90 })).status).toBe(200);
    expect((await submitHybridScore(liClient, execB1Id, { targetTotal: 92 })).status).toBe(200);

    const compB1 = await pmoClient.json<{
      overallScore: { finalScore: number; subjectiveScore: number };
      activityStatus: string;
    }>(`/api/v1/executions/${execB1Id}/complete`, { jsonBody: { summaryComment: 'B1 立项通过' } });
    expect(compB1.status).toBe(200);
    expect(compB1.body.data.overallScore.subjectiveScore).toBe(91);
    expect(compB1.body.data.overallScore.finalScore).toBe(91);
    expect(compB1.body.data.activityStatus).toBe('PASSED');

    // SYS_ADMIN isolation on Project B activity/execution/result/export & audit masking
    const adminProjB = await adminClient.json<{
      activities: Array<{
        id: string;
        currentExecutionSummary: { finalScore: number | null } | null;
      }>;
    }>(`/api/v1/projects/${projBId}`);
    expect(adminProjB.status).toBe(200);
    // 项目也加入了项目集里其他评审任务的评审，这里看 B1 那一项
    const b1 = adminProjB.body.data.activities.find((a) => a.id === actB1Id)!;
    expect(b1.currentExecutionSummary?.finalScore).toBeNull();

    expect((await adminClient.json(`/api/v1/executions/${execB1Id}`)).status).toBe(403);
    expect((await adminClient.json(`/api/v1/executions/${execB1Id}/result`)).status).toBe(403);
    expect((await adminClient.requestRaw(`/api/v1/executions/${execB1Id}/export`)).status).toBe(
      403,
    );

    const adminAudit = await adminClient.json<{
      items: Array<{ diffSnapshot: Record<string, unknown> }>;
    }>(`/api/v1/admin/audit-logs?action=EXECUTION_COMPLETED&targetId=${execB1Id}`);
    expect(adminAudit.status).toBe(200);
    expect(adminAudit.body.data.items.length).toBe(1);
    expect(adminAudit.body.data.items[0].diffSnapshot.finalScore).toBe('[MASKED_FOR_SYS_ADMIN]');
    expect(adminAudit.body.data.items[0].diffSnapshot.failedPassItemIds).toBe(
      '[MASKED_FOR_SYS_ADMIN]',
    );

    const pmoAudit = await pmoClient.json<{
      items: Array<{ diffSnapshot: Record<string, unknown> }>;
    }>(`/api/v1/admin/audit-logs?action=EXECUTION_COMPLETED&targetId=${execB1Id}`);
    expect(pmoAudit.body.data.items[0].diffSnapshot.finalScore).toBe(91);

    // Complete A1 quickly so Scenario 5 can test A2 unblocked start
    await scheduleItem(pmoClient, { activityId: actA1Id });
    const startA1 = await pmoClient.json<{ execution: { id: string } }>(
      `/api/v1/activities/${actA1Id}/executions`,
      {
        jsonBody: {
          startImmediately: true,
        },
      },
    );
    expect(startA1.status).toBe(200);
    expect(
      (await submitHybridScore(zhangClient, startA1.body.data.execution.id, { targetTotal: 88 }))
        .status,
    ).toBe(200);
    expect(
      (await submitHybridScore(liClient, startA1.body.data.execution.id, { targetTotal: 90 }))
        .status,
    ).toBe(200);
    const compA1 = await pmoClient.json<{ activityStatus: string }>(
      `/api/v1/executions/${startA1.body.data.execution.id}/complete`,
      { jsonBody: {} },
    );
    expect(compA1.status).toBe(200);
    expect(compA1.body.data.activityStatus).toBe('PASSED');

    // Now A2's PREPARING execution starts cleanly!
    await scheduleItem(pmoClient, { execId: execA2Id });
    const startA2After = await pmoClient.json<{ lifecycleStatus: string }>(
      `/api/v1/executions/${execA2Id}/start`,
      {
        jsonBody: {},
      },
    );
    expect(startA2After.status).toBe(200);
    expect(startA2After.body.data.lifecycleStatus).toBe('SCORING');
  });

  test('Scenario 4: Industry avoidance, expert replacement, blind scoring isolation & resubmit', async () => {
    // Create a clean activity on Project A (IND_MFG) -> zhao_mfg (IND_MFG) must be excluded everywhere
    const actAvoidId = await createReviewItem(pmoClient, {
      title: '制造行业回避与盲评隔离测试评审',
      kindCode: 'DESIGN_REVIEW',
      projectId: projAId,
      baselineId: calBaselineId,
      rule: { maxRounds: 2, scoreCaps: [100, 85], reviewMode: 'EXPERT_GROUP' },
      materials: [{ id: 'm_avoid', title: '制造研发方案材料', isOnline: false }],
    });

    // 1. Candidates exclude zhao_mfg
    const candRes = await pmoClient.json<Array<{ userId: string }>>(
      `/api/v1/activities/${actAvoidId}/expert-candidates`,
    );
    expect(candRes.status).toBe(200);
    const candIds = candRes.body.data.map((c) => c.userId);
    expect(candIds).not.toContain(USER_IDS.zhao_mfg);
    expect(candIds).toContain(USER_IDS.zhang_arch);
    expect(candIds).toContain(USER_IDS.li_sec);
    expect(candIds).toContain(USER_IDS.wang_qa);

    // 2. The dispatch preview leaves zhao_mfg out and lists why
    const actAvoid = await pmoClient.json<any>(`/api/v1/activities/${actAvoidId}`);
    const avoidReviewId = actAvoid.body.data.activity.reviewId as string;
    const previewRes = await pmoClient.json<any>('/api/v1/tasks/dispatch/preview', {
      jsonBody: {
        sourceRef: { type: 'REVIEW', id: avoidReviewId },
        expertGroupId: '88888888-8888-4888-8888-888888888801',
        candidateUserIds: [USER_IDS.zhang_arch, USER_IDS.zhao_mfg, USER_IDS.wang_qa],
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
      },
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.tasks.map((t: any) => t.assigneeUserId)).not.toContain(
      USER_IDS.zhao_mfg,
    );
    const zhaoConflict = previewRes.body.data.conflicts.find(
      (c: any) => c.userId === USER_IDS.zhao_mfg,
    );
    // zhao_mfg is both same-industry and a project member of A
    expect(zhaoConflict.reasons).toContain('SAME_INDUSTRY');
    expect(zhaoConflict.reasons).toContain('PROJECT_MEMBER');

    // 3. Confirming a hand-edited plan with zhao_mfg is rejected with 409 AVOIDANCE_CONFLICT
    const badPlan = await pmoClient.json('/api/v1/tasks/dispatch/confirm', {
      jsonBody: {
        plan: {
          sourceRef: { type: 'REVIEW', id: avoidReviewId },
          expertGroupId: '88888888-8888-4888-8888-888888888801',
          params: { expertsPerProject: 2, maxProjectsPerExpert: null },
          projectIds: [projAId],
          tasks: [
            { assigneeUserId: USER_IDS.zhang_arch, projectIds: [projAId] },
            { assigneeUserId: USER_IDS.zhao_mfg, projectIds: [projAId] },
          ],
        },
      },
    });
    expect(badPlan.status).toBe(409);
    expect(badPlan.body.code).toBe('AVOIDANCE_CONFLICT');
    expect(badPlan.body.message).toContain('同行业');
    expect(badPlan.body.message).toContain('项目成员');

    // A manual expert list on the execution is no longer accepted
    await scheduleItem(pmoClient, { activityId: actAvoidId });
    const manualExperts = await pmoClient.json(`/api/v1/activities/${actAvoidId}/executions`, {
      jsonBody: {
        startImmediately: true,
        expertUserIds: [USER_IDS.zhang_arch, USER_IDS.wang_qa],
      },
    });
    expect(manualExperts.status).toBe(400);

    // 4. Dispatch zhang_arch + wang_qa, start, then test replace validation
    await dispatchReviewTasks(pmoClient, avoidReviewId, [USER_IDS.zhang_arch, USER_IDS.wang_qa]);
    await scheduleItem(pmoClient, { activityId: actAvoidId });
    const goodStart = await pmoClient.json<{ execution: { id: string } }>(
      `/api/v1/activities/${actAvoidId}/executions`,
      { jsonBody: { startImmediately: true } },
    );
    expect(goodStart.status).toBe(200);
    const execId = goodStart.body.data.execution.id;

    // Replacing wang_qa with zhao_mfg fails 422
    const badReplace = await pmoClient.json(
      `/api/v1/executions/${execId}/experts/${USER_IDS.wang_qa}/replace`,
      { jsonBody: { newUserId: USER_IDS.zhao_mfg, reason: '同业回避拦截测试' } },
    );
    expect(badReplace.status).toBe(422);
    expect(badReplace.body.code).toBe('EXPERT_AVOIDANCE_CONFLICT');

    // Replacing wang_qa with li_sec succeeds & wang_qa immediately gets 403
    const goodReplace = await pmoClient.json(
      `/api/v1/executions/${execId}/experts/${USER_IDS.wang_qa}/replace`,
      { jsonBody: { newUserId: USER_IDS.li_sec, reason: '王海涛出差，改派李雪梅' } },
    );
    expect(goodReplace.status).toBe(200);
    expect((await wangClient.json(`/api/v1/executions/${execId}/submissions/me`)).status).toBe(403);

    // 5. Submit -> resubmit before finalize (overwrites) -> Blind isolation checks while SCORING
    expect((await submitHybridScore(zhangClient, execId, { targetTotal: 86 })).status).toBe(200);
    expect((await submitHybridScore(zhangClient, execId, { targetTotal: 90 })).status).toBe(200);
    const mine = await zhangClient.json<{ submission: { score: ExpertScoreDTO } | null }>(
      `/api/v1/executions/${execId}/submissions/me`,
    );
    expect(mine.status).toBe(200);
    const mineTotal = mine.body.data
      .submission!.score.items.filter((i) => i.itemId !== 'e2e_bonus_innov')
      .reduce((sum, i) => sum + (i.score ?? 0), 0);
    expect(mineTotal).toBe(90);

    for (const cl of [pmoClient, zhangClient]) {
      const rRes = await cl.json(`/api/v1/executions/${execId}/result`);
      expect(rRes.status).toBe(403);
      expect(rRes.body.code).toBe('SCORING_IN_PROGRESS');

      const exRes = await cl.requestRaw(`/api/v1/executions/${execId}/export`);
      expect(exRes.status).toBe(403);
    }

    const prog = await pmoClient.json<{ experts: Array<Record<string, unknown>> }>(
      `/api/v1/executions/${execId}/progress`,
    );
    expect(prog.status).toBe(200);
    for (const exp of prog.body.data.experts) {
      expect('computedTotalScore' in exp).toBe(false);
      expect('score' in exp).toBe(false);
      expect('items' in exp).toBe(false);
    }

    // 打分不会中止：打分中的节点不能作废（409）；出分后作废，不占评审次数
    const voidWhileScoring = await pmoClient.json(`/api/v1/executions/${execId}/revoke`, {
      jsonBody: { reason: '材料变更，想作废打分中的节点' },
    });
    expect(voidWhileScoring.status).toBe(409);
    expect(voidWhileScoring.body.code).toBe('INVALID_STATE_TRANSITION');

    expect((await submitHybridScore(liClient, execId, { targetTotal: 88 })).status).toBe(200);
    const d1Done = await pmoClient.json(`/api/v1/executions/${execId}/complete`, { jsonBody: {} });
    expect(d1Done.status).toBe(200);
    const revokeRes = await pmoClient.json<{
      mode: string;
      execution: { isRevoked: boolean; lifecycleStatus: string };
    }>(`/api/v1/executions/${execId}/revoke`, {
      jsonBody: { reason: '材料变更，作废这一次' },
    });
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.mode).toBe('REVOKE_COMPLETED');
    expect(revokeRes.body.data.execution.isRevoked).toBe(true);

    const revokedResult = await pmoClient.json<{
      abortedBeforeCompletion: boolean;
      revokeReason: string;
    }>(`/api/v1/executions/${execId}/result`);
    expect(revokedResult.status).toBe(200);
    expect(revokedResult.body.data.abortedBeforeCompletion).toBe(false);

    // Since D1#1 was voided, a brand new root D1#2 still starts at depth = 1, scoreCap = 100!
    await scheduleItem(pmoClient, { activityId: actAvoidId });
    const root2 = await pmoClient.json<{
      execution: { depth: number; sequenceNo: number; scoreCap: number | null };
    }>(`/api/v1/activities/${actAvoidId}/executions`, {
      jsonBody: {
        startImmediately: true,
      },
    });
    expect(root2.status).toBe(200);
    expect(root2.body.data.execution.depth).toBe(1);
    expect(root2.body.data.execution.sequenceNo).toBe(2);
    expect(root2.body.data.execution.scoreCap).toBe(100);
  });

  test('Scenario 5: Resubmit, failed pass item, concurrent complete race, Leaf-only Revoke & Retry exhaustion, Export & Worker', async () => {
    const actId = await createReviewItem(pmoClient, {
      title: '全链路异构裁决、竞态与分支链表验证活动',
      kindCode: 'PRE_ACCEPT_REVIEW',
      projectId: projAId,
      baselineId: calBaselineId,
      rule: { maxRounds: 2, scoreCaps: [100, 85] },
      materials: [{ id: 'm_fin', title: '预验收评审包', isOnline: false }],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    // Start D1#1 (SCORING)
    await scheduleItem(pmoClient, { activityId: actId });
    const d1Start = await pmoClient.json<{ execution: { id: string; depth: number } }>(
      `/api/v1/activities/${actId}/executions`,
      {
        jsonBody: {
          startImmediately: true,
        },
      },
    );
    expect(d1Start.status).toBe(200);
    const d1Id = d1Start.body.data.execution.id;

    // Completing before all submit -> 409 NOT_ALL_SUBMITTED
    const earlyComp = await pmoClient.json(`/api/v1/executions/${d1Id}/complete`, { jsonBody: {} });
    expect(earlyComp.status).toBe(409);
    expect(earlyComp.body.code).toBe('NOT_ALL_SUBMITTED');

    // zhang_arch submits 95, then resubmits with the security pass item failed; audit leaks NO scores
    expect((await submitHybridScore(zhangClient, d1Id, { targetTotal: 95 })).status).toBe(200);
    const prog1 = await pmoClient.json<{
      experts: Array<{ userId: string; submissionId: string | null; submitted: boolean }>;
    }>(`/api/v1/executions/${d1Id}/progress`);
    const zhangProg = prog1.body.data.experts.find((e) => e.userId === USER_IDS.zhang_arch)!;
    expect(zhangProg.submitted).toBe(true);
    const zhangSubId = zhangProg.submissionId!;

    // Both give numerical score 95 >= 80, BUT zhang_arch fails e2e_veto_sec (UNANIMOUS) -> 未通过，评审项本轮未通过（FAILED_RETRYABLE）
    expect(
      (
        await submitHybridScore(zhangClient, d1Id, {
          targetTotal: 95,
          passFailOverrides: { e2e_veto_sec: false },
        })
      ).status,
    ).toBe(200);

    const resubLogs = await pmoClient.json<{
      items: Array<{ diffSnapshot: Record<string, unknown> }>;
    }>(`/api/v1/admin/audit-logs?action=SUBMISSION_RESUBMITTED&targetId=${zhangSubId}`);
    expect(resubLogs.status).toBe(200);
    expect(resubLogs.body.data.items.length).toBe(1);
    expect('score' in resubLogs.body.data.items[0].diffSnapshot).toBe(false);
    expect('items' in resubLogs.body.data.items[0].diffSnapshot).toBe(false);

    expect(
      (
        await submitHybridScore(liClient, d1Id, {
          targetTotal: 95,
          passFailOverrides: { e2e_veto_sec: true },
        })
      ).status,
    ).toBe(200);

    const d1Done = await pmoClient.json<{
      execution: { outcome: string };
      overallScore: {
        finalScore: number;
        outcome: string;
        failedPassItemIds: string[];
        items: Array<{ itemId: string; votes?: { passed: number; total: number } }>;
      };
      activityStatus: string;
    }>(`/api/v1/executions/${d1Id}/complete`, { jsonBody: {} });
    expect(d1Done.status).toBe(200);
    expect(d1Done.body.data.overallScore.finalScore).toBe(95);
    expect(d1Done.body.data.overallScore.outcome).toBe('FAILED');
    expect(d1Done.body.data.overallScore.failedPassItemIds).toEqual(['e2e_veto_sec']);
    expect(
      d1Done.body.data.overallScore.items.find((i) => i.itemId === 'e2e_veto_sec')?.votes,
    ).toEqual({ passed: 1, total: 2 });
    expect(d1Done.body.data.execution.outcome).toBe('FAILED');
    expect(d1Done.body.data.activityStatus).toBe('FAILED_RETRYABLE');

    // Start D2#1 (child of d1Id, depth = 2, scoreCap = 85)
    await scheduleItem(pmoClient, { activityId: actId });
    const d2Start = await pmoClient.json<{
      execution: { id: string; depth: number; scoreCap: number; parentExecutionId: string };
    }>(`/api/v1/activities/${actId}/executions`, {
      jsonBody: {
        startImmediately: true,
      },
    });
    expect(d2Start.status).toBe(200);
    expect(d2Start.body.data.execution.depth).toBe(2);
    expect(d2Start.body.data.execution.scoreCap).toBe(85);
    expect(d2Start.body.data.execution.parentExecutionId).toBe(d1Id);
    const d2Id = d2Start.body.data.execution.id;

    // Non-leaf D1 revoke MUST be blocked because D2 is a live child!
    const nonLeafRevoke = await pmoClient.json(`/api/v1/executions/${d1Id}/revoke`, {
      jsonBody: { reason: '试图直接撤回非末端父节点' },
    });
    expect(nonLeafRevoke.status).toBe(409);

    // First make D2 fail (maxAttempts = 2 -> 次数用尽, FAILED_FINAL)
    expect((await submitHybridScore(zhangClient, d2Id, { targetTotal: 72 })).status).toBe(200);
    expect((await submitHybridScore(liClient, d2Id, { targetTotal: 74 })).status).toBe(200);
    const d2FailComp = await pmoClient.json<{
      execution: { outcome: string };
      activityStatus: string;
    }>(`/api/v1/executions/${d2Id}/complete`, { jsonBody: {} });
    expect(d2FailComp.status).toBe(200);
    expect(d2FailComp.body.data.execution.outcome).toBe('FAILED');
    expect(d2FailComp.body.data.activityStatus).toBe('FAILED_FINAL');

    // Attempt 3rd execution blocked by MAX_ROUNDS_REACHED (409)
    await scheduleItem(pmoClient, { activityId: actId });
    const d3Blocked = await pmoClient.json(`/api/v1/activities/${actId}/executions`, {
      jsonBody: { startImmediately: true },
    });
    expect(d3Blocked.status).toBe(409);

    // Leaf-only Revoke on D2#1 -> restores Activity back to FAILED_RETRYABLE and points to D1!
    const leafRevoke = await pmoClient.json<{
      mode: string;
      projectedActivityState: { status: string; currentExecutionId: string | null };
    }>(`/api/v1/executions/${d2Id}/revoke`, {
      jsonBody: { reason: 'D2#1 材料版本错传，末端撤回重评' },
    });
    expect(leafRevoke.status).toBe(200);
    expect(leafRevoke.body.data.mode).toBe('REVOKE_COMPLETED');
    expect(leafRevoke.body.data.projectedActivityState.status).toBe('FAILED_RETRYABLE');
    expect(leafRevoke.body.data.projectedActivityState.currentExecutionId).toBe(d1Id);

    // Now start D2#2 (still depth = 2, sequenceNo = 2, scoreCap = 85)!
    await scheduleItem(pmoClient, { activityId: actId });
    const d2Second = await pmoClient.json<{
      execution: { id: string; depth: number; sequenceNo: number; scoreCap: number };
    }>(`/api/v1/activities/${actId}/executions`, {
      jsonBody: {
        startImmediately: true,
      },
    });
    expect(d2Second.status).toBe(200);
    expect(d2Second.body.data.execution.depth).toBe(2);
    expect(d2Second.body.data.execution.sequenceNo).toBe(3);
    expect(d2Second.body.data.execution.scoreCap).toBe(85);
    const d2_2Id = d2Second.body.data.execution.id;

    // Submit passing scores (total 94 >= 80, pass items pass) -> concurrent CompleteExecution race (3x -> 1x 200, 2x 409)
    expect((await submitHybridScore(zhangClient, d2_2Id, { targetTotal: 94 })).status).toBe(200);
    expect((await submitHybridScore(liClient, d2_2Id, { targetTotal: 94 })).status).toBe(200);

    const raceResults = await Promise.all([
      pmoClient.json(`/api/v1/executions/${d2_2Id}/complete`, {
        jsonBody: { summaryComment: '并发竞态 A' },
      }),
      pmoClient.json(`/api/v1/executions/${d2_2Id}/complete`, {
        jsonBody: { summaryComment: '并发竞态 B' },
      }),
      pmoClient.json(`/api/v1/executions/${d2_2Id}/complete`, {
        jsonBody: { summaryComment: '并发竞态 C' },
      }),
    ]);

    expect(raceResults.filter((r) => r.status === 200).length).toBe(1);
    expect(
      raceResults.filter((r) => r.status === 409 && r.body.code === 'INVALID_STATE_TRANSITION')
        .length,
    ).toBe(2);

    const winner = raceResults.find((r) => r.status === 200)!;
    expect(winner.body.data.overallScore.totalScore).toBe(94);
    expect(winner.body.data.overallScore.finalScore).toBe(85);
    expect(winner.body.data.overallScore.capped).toBe(true);
    expect(winner.body.data.overallScore.outcome).toBe('PASSED');
    expect(winner.body.data.activityStatus).toBe('PASSED');

    // Strictly 1 EXECUTION_COMPLETED audit log for d2_2Id
    const compLogs = await pmoClient.json<{ items: Array<{ targetId: string }> }>(
      `/api/v1/admin/audit-logs?action=EXECUTION_COMPLETED&targetId=${d2_2Id}`,
    );
    expect(compLogs.status).toBe(200);
    expect(compLogs.body.data.items.length).toBe(1);

    // Export .xlsx & parse via ExcelJS
    const xlsxRes = await pmoClient.requestRaw(`/api/v1/executions/${d2_2Id}/export`);
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    expect(xlsxBuf[0]).toBe(0x50);
    expect(xlsxBuf[1]).toBe(0x4b);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as any);
    expect(wb.worksheets.length).toBeGreaterThanOrEqual(1);
    expect(wb.worksheets[0].rowCount).toBeGreaterThanOrEqual(8);

    // Worker tick + manual backup + notifications verification
    await runWorkerTick(repos);
    // 手动备份是长任务：发起即返回任务，轮询到结束取备份文件名
    const backupStarted = await adminClient.json<{ job: { id: string; kind: string } }>(
      '/api/v1/admin/backups/trigger',
      {
        jsonBody: {},
      },
    );
    expect(backupStarted.status).toBe(200);
    expect(backupStarted.body.data.job.kind).toBe('SYSTEM_BACKUP');
    const backupJob = await pollJobUntilDone(
      (jobId: string) => adminClient.requestRaw(`/api/v1/jobs/${jobId}`),
      backupStarted.body.data.job.id,
    );
    expect(backupJob.status).toBe('SUCCEEDED');
    expect(backupJob.result.backupFile).toContain('foliover_');

    const zhangNotifs = await zhangClient.json<{ items: Array<{ refEntityId: string }> }>(
      '/api/v1/notifications?page=1&pageSize=30',
    );
    expect(zhangNotifs.status).toBe(200);
    expect(zhangNotifs.body.data.items.some((n) => n.refEntityId === d2_2Id)).toBe(true);
  });
});
