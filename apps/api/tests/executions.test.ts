import { SEED_PROJECT_SET1_ID } from './support/seed.ts';
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { dispatchReview } from './support/review-steps.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

describe('review stages, branching executions, export and blindness', () => {
  let api: ApiHarness;

  beforeAll(async () => {
    api = await createApiHarness('executions');
  });

  afterAll(() => api.close());

  test('Ordered Stages, Skeleton Activities, Branching Executions, Return/Replace, Complete, Revoke, Export & Blindness', async () => {
    const { token: adminToken } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');
    const { token: expFinToken, user: expFin } = await api.loginSession('zhang_arch');
    const { user: expEng } = await api.loginSession('li_sec');
    const { token: expGovToken, user: expGov } = await api.loginSession('wang_qa');
    const { user: expMfg } = await api.loginSession('zhao_mfg');

    // List ordered stages and perform safe update (append 1 optional stage)
    const stagesRes = await api.call<{ revision: number; stages: any[] }>(
      pmoToken,
      'GET',
      '/stages',
    );
    expect(stagesRes.status).toBe(200);
    const updatedStagesRes = await api.call<{ revision: number; stages: any[] }>(
      pmoToken,
      'PUT',
      '/stages',
      {
        stages: [
          ...stagesRes.json.data.stages.map((s) => ({
            stageCode: s.stageCode,
            name: s.name,
            sortOrder: s.sortOrder,
            isActive: s.isActive,
          })),
          { stageCode: 'POST_AUDIT', name: '后评价', sortOrder: 6, isActive: true },
        ],
      },
    );
    expect(updatedStagesRes.status).toBe(200);
    expect(updatedStagesRes.json.data.stages.length).toBe(6);

    // Create a manufacturing project (industry IND_MFG)
    const projRes = await api.call<any>(pmoToken, 'POST', '/projects', {
      projectCode: 'PRJ-V5-INT-01',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '全链路分支评审验证项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_MFG',
      visibilityScope: 'PUBLIC_INTERNAL',
    });
    expect(projRes.status).toBe(200);
    const projectId = projRes.json.data.id;

    // 种子里混合评分模型的初始基线（目录按评分模型列出，每个模型带它的初始基线）
    const rubricsRes = await api.call<{ items: any[] }>(
      pmoToken,
      'GET',
      '/rubrics?keyword=RUBRIC_DESIGN_HYBRID',
    );
    const hybridModel = rubricsRes.json.data.items.find((m) => m.code === 'RUBRIC_DESIGN_HYBRID');
    const hybridBaselineId = hybridModel?.initialBaseline?.baselineId as string;
    expect(hybridBaselineId).toBeTruthy();

    // 评审项只能经评审创建，项目下单独新建评审活动被拒绝
    const oldEntry = await api.call<any>(pmoToken, 'POST', `/projects/${projectId}/activities`, {
      title: '旧入口评审',
      stageCode: 'INITIATION',
      activityType: 'REVIEW',
    });
    expect(oldEntry.status).toBe(400);

    // 再评规则来自所选基线（种子混合模型：最多 3 次，封顶 100/90/85）
    // Review A (INITIATION) with this one project; the item carries offline materials (isOnline: false)
    const reviewARes = await api.call<any>(pmoToken, 'POST', '/reviews', {
      title: 'A 阶段架构设计评审',
      kindCode: 'INIT_REVIEW',
      baselineId: hybridBaselineId,
      projectIds: [projectId],
    });
    expect(reviewARes.status).toBe(200);
    await api.confirmReviewRubric(pmoToken, reviewARes.json.data.review.id);
    const actAId = reviewARes.json.data.items[0].activity.id;
    const matsA = await api.call<any>(pmoToken, 'PATCH', `/activities/${actAId}`, {
      materials: [
        {
          id: 'mat_offline_1',
          title: '纸质版技术方案合订本',
          description: '线下面对面发给评审专家，见档案柜 #402',
          isOnline: false,
        },
      ],
    });
    expect(matsA.status).toBe(200);

    // Review B (DESIGN); its item depends on review item A (soft dependency)
    const reviewBRes = await api.call<any>(pmoToken, 'POST', '/reviews', {
      title: 'B 阶段研发准出评审',
      kindCode: 'DESIGN_REVIEW',
      baselineId: hybridBaselineId,
      projectIds: [projectId],
    });
    expect(reviewBRes.status).toBe(200);
    await api.confirmReviewRubric(pmoToken, reviewBRes.json.data.review.id);
    const actBId = reviewBRes.json.data.items[0].activity.id;
    await dispatchReview(api, pmoToken, reviewBRes.json.data.review.id, [expFin.id], 1);
    const depB = await api.call<any>(pmoToken, 'PATCH', `/activities/${actBId}`, {
      dependsOnActivityId: actAId,
    });
    expect(depB.status).toBe(200);

    // Attempting to start execution on Activity B before A passes fails with 409 DEPENDENCY_NOT_SATISFIED
    const blockedStartB = await api.call(pmoToken, 'POST', `/activities/${actBId}/executions`, {
      startImmediately: true,
    });
    expect(blockedStartB.status).toBe(409);
    expect(blockedStartB.json.code).toBe('DEPENDENCY_NOT_SATISFIED');

    // Preparing Execution #1 on Activity A; experts come from the review's tasks
    const exec1Prep = await api.call<{ execution: any }>(
      pmoToken,
      'POST',
      `/activities/${actAId}/executions`,
      {
        startImmediately: false,
      },
    );
    expect(exec1Prep.status).toBe(200);
    const exec1Id = exec1Prep.json.data.execution.id;
    expect(exec1Prep.json.data.execution.lifecycleStatus).toBe('PREPARING');

    // Manual expert lists are rejected; starting without a dispatched task is not ready yet
    const manual = await api.call(pmoToken, 'PATCH', `/executions/${exec1Id}`, {
      expertUserIds: [expFin.id],
    });
    expect(manual.status).toBe(400);
    const notReady = await api.call(pmoToken, 'POST', `/executions/${exec1Id}/start`, {});
    expect(notReady.status).toBe(409);
    expect(notReady.json.code).toBe('EXECUTION_NOT_READY');

    // A dispatch plan that puts zhao_mfg (same industry IND_MFG) on the project is refused
    const reviewAId = reviewARes.json.data.review.id;
    const avoidanceErr = await api.call(pmoToken, 'POST', '/tasks/dispatch/confirm', {
      plan: {
        sourceRef: { type: 'REVIEW', id: reviewAId },
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
        projectIds: [projectId],
        tasks: [
          { assigneeUserId: expMfg.id, projectIds: [projectId] },
          { assigneeUserId: expFin.id, projectIds: [projectId] },
        ],
      },
    });
    expect(avoidanceErr.status).toBe(409);
    expect(avoidanceErr.json.code).toBe('AVOIDANCE_CONFLICT');

    // Dispatch non-conflicting experts (expFin, expEng); the preparing execution picks them up at start
    await dispatchReview(api, pmoToken, reviewAId, [expFin.id, expEng.id, expMfg.id], 2);

    const start1 = await api.call<any>(pmoToken, 'POST', `/executions/${exec1Id}/start`, {});
    expect(start1.status).toBe(200);
    expect(start1.json.data.lifecycleStatus).toBe('SCORING');

    // Blindness check during SCORING: PMO gets 403 SCORING_IN_PROGRESS on /result; /progress has NO scores
    const pmoBlockedRes = await api.call(pmoToken, 'GET', `/executions/${exec1Id}/result`);
    expect(pmoBlockedRes.status).toBe(403);
    expect(pmoBlockedRes.json.code).toBe('SCORING_IN_PROGRESS');

    const progressRes = await api.call<{ experts: any[] }>(
      pmoToken,
      'GET',
      `/executions/${exec1Id}/progress`,
    );
    expect(progressRes.status).toBe(200);
    expect(JSON.stringify(progressRes.json.data)).not.toContain('computedTotalScore');

    // expFin submits a failing pass item (sec_veto_01 = false), while the numerical score is high (92)
    const expFinSubmit = await api.call<any>(
      expFinToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      {
        overallComment: '存在高危未授权接口，安全项不通过。',
        items: [
          { itemId: 'arch_01', score: 28, comment: '' },
          { itemId: 'data_01', score: 28, comment: '' },
          { itemId: 'sec_veto_01', passed: false, comment: '接口 /debug/dump 未鉴权' },
          { itemId: 'del_score_01', score: 36, comment: '' },
          { itemId: 'design_risk_text', comment: '必须立即移除未鉴权调试接口。' },
        ],
      },
    );
    expect(expFinSubmit.status).toBe(200);

    // An expert who has already submitted cannot be replaced
    const replaceSubmitted = await api.call(
      pmoToken,
      'POST',
      `/executions/${exec1Id}/experts/${expFin.id}/replace`,
      { newUserId: expGov.id, reason: '尝试替换已提交的专家' },
    );
    expect(replaceSubmitted.status).toBe(409);

    // Replace unsubmitted expEng with expGov
    const replaceRes = await api.call(
      pmoToken,
      'POST',
      `/executions/${exec1Id}/experts/${expEng.id}/replace`,
      {
        newUserId: expGov.id,
        reason: '李雪梅临时出差，替换为王海涛专家',
      },
    );
    expect(replaceRes.status).toBe(200);

    const govItems = (riskComment: string) => [
      { itemId: 'arch_01', score: 27, comment: '' },
      { itemId: 'data_01', score: 27, comment: '' },
      { itemId: 'sec_veto_01', passed: true, comment: '' },
      { itemId: 'del_score_01', score: 36, comment: '' },
      { itemId: 'design_risk_text', comment: riskComment },
    ];
    const expGovSubmit = await api.call<any>(
      expGovToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      { overallComment: '架构规范良好。', items: govItems('监控面板待完善。') },
    );
    expect(expGovSubmit.status).toBe(200);

    // Before finalize, an expert may resubmit; the new score overwrites the old one
    const reSubmitGov = await api.call<any>(
      expGovToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      { overallComment: '已补充整改时限要求。', items: govItems('需在上线前 7 天补全监控面板。') },
    );
    expect(reSubmitGov.status).toBe(200);
    expect(reSubmitGov.json.data.id).toBe(expGovSubmit.json.data.id);
    expect(reSubmitGov.json.data.overallComment).toBe('已补充整改时限要求。');

    // Complete Execution #1 -> HYBRID fails due to veto -> FAILED_RETRYABLE
    const comp1 = await api.call<{ execution: any; overallScore: any; activityStatus: string }>(
      pmoToken,
      'POST',
      `/executions/${exec1Id}/complete`,
      {},
    );
    expect(comp1.status).toBe(200);
    expect(comp1.json.data.overallScore.failedPassItemIds).toContain('sec_veto_01');
    expect(comp1.json.data.overallScore.outcome).toBe('FAILED_RETRYABLE');
    expect(comp1.json.data.overallScore.expertCount).toBe(2);
    expect(comp1.json.data.execution.outcome).toBe('FAILED_RETRYABLE');
    expect(comp1.json.data.activityStatus).toBe('FAILED_RETRYABLE');

    // After finalize, resubmitting is refused
    const lateSubmit = await api.call(
      expGovToken,
      'POST',
      `/executions/${exec1Id}/submissions/me/submit`,
      { overallComment: '补交', items: govItems('补交') },
    );
    expect(lateSubmit.status).toBe(409);

    // Create & start Execution #2 (branch child with depth 2, scoreCap = 90), then abort/revoke in SCORING!
    const exec2Res = await api.call<{ execution: any }>(
      pmoToken,
      'POST',
      `/activities/${actAId}/executions`,
      {
        startImmediately: true,
      },
    );
    expect(exec2Res.status).toBe(200);
    const exec2Id = exec2Res.json.data.execution.id;
    expect(exec2Res.json.data.execution.parentExecutionId).toBe(exec1Id);
    expect(exec2Res.json.data.execution.depth).toBe(2);
    expect(exec2Res.json.data.execution.scoreCap).toBe(90);

    // Revoking non-leaf exec1 while exec2 is active must return 409 NOT_LEAF_EXECUTION
    const revokeNonLeaf = await api.call(pmoToken, 'POST', `/executions/${exec1Id}/revoke`, {
      reason: '尝试撤回非末端节点',
    });
    expect(revokeNonLeaf.status).toBe(409);
    expect(revokeNonLeaf.json.code).toBe('NOT_LEAF_EXECUTION');

    // Abort & revoke leaf exec2 while in SCORING -> Activity returns to FAILED_RETRYABLE & depth resets on next child
    const abort2 = await api.call<{ mode: string; projectedActivityState: any }>(
      pmoToken,
      'POST',
      `/executions/${exec2Id}/revoke`,
      { reason: '评审材料版本有误，作废重来' },
    );
    expect(abort2.status).toBe(200);
    expect(abort2.json.data.mode).toBe('ABORT_AND_REVOKE');
    expect(abort2.json.data.projectedActivityState.status).toBe('FAILED_RETRYABLE');

    // Create Execution #3 off active main-chain tail exec1 -> depth=2, sequenceNo=3, scoreCap=90!
    const exec3Res = await api.call<{ execution: any }>(
      pmoToken,
      'POST',
      `/activities/${actAId}/executions`,
      {
        startImmediately: true,
      },
    );
    expect(exec3Res.status).toBe(200);
    const exec3Id = exec3Res.json.data.execution.id;
    expect(exec3Res.json.data.execution.parentExecutionId).toBe(exec1Id);
    expect(exec3Res.json.data.execution.depth).toBe(2);
    expect(exec3Res.json.data.execution.sequenceNo).toBe(3);

    // Both experts submit passing responses (raw ~95 -> capped at 90!)
    for (const tk of [expFinToken, expGovToken]) {
      const subRes = await api.call(tk, 'POST', `/executions/${exec3Id}/submissions/me/submit`, {
        overallComment: '问题已整改完成，同意通过。',
        items: [
          { itemId: 'arch_01', score: 29, comment: '' },
          { itemId: 'data_01', score: 28, comment: '' },
          { itemId: 'sec_veto_01', passed: true, comment: '' },
          { itemId: 'del_score_01', score: 38, comment: '' },
          { itemId: 'design_risk_text', comment: '持续跟踪压测告警即可。' },
        ],
      });
      expect(subRes.status).toBe(200);
    }

    const comp3 = await api.call<{ execution: any; overallScore: any; activityStatus: string }>(
      pmoToken,
      'POST',
      `/executions/${exec3Id}/complete`,
      {},
    );
    expect(comp3.status).toBe(200);
    expect(comp3.json.data.overallScore.subjectiveScore).toBe(95);
    expect(comp3.json.data.overallScore.totalScore).toBe(95);
    expect(comp3.json.data.overallScore.finalScore).toBe(90);
    expect(comp3.json.data.overallScore.capped).toBe(true);
    expect(comp3.json.data.execution.totalScore).toBe(95);
    expect(comp3.json.data.execution.finalScore).toBe(90);
    expect(comp3.json.data.execution.isCapped).toBe(true);
    expect(comp3.json.data.execution.outcome).toBe('PASSED');
    expect(comp3.json.data.activityStatus).toBe('PASSED');

    // SYS_ADMIN must be blocked from viewing result & exporting xlsx, and audit logs must mask scores!
    const adminResultForbidden = await api.call(adminToken, 'GET', `/executions/${exec3Id}/result`);
    expect(adminResultForbidden.status).toBe(403);
    const adminExportForbidden = await api.call(adminToken, 'GET', `/executions/${exec3Id}/export`);
    expect(adminExportForbidden.status).toBe(403);

    const auditRes = await api.call<{ items: any[] }>(
      adminToken,
      'GET',
      `/admin/audit-logs?targetId=${exec3Id}`,
    );
    expect(auditRes.status).toBe(200);
    const compAudit = auditRes.json.data.items.find((a) => a.action === 'EXECUTION_COMPLETED');
    expect(compAudit).toBeTruthy();
    expect(compAudit.diffSnapshot.finalScore).toBe('[MASKED_FOR_SYS_ADMIN]');

    // PMO exports .xlsx workbook and verifies readable Excel content
    const exportHttp = await api.app.request(`${API_BASE}/executions/${exec3Id}/export`, {
      headers: { Authorization: `Bearer ${pmoToken}` },
    });
    expect(exportHttp.status).toBe(200);
    expect(exportHttp.headers.get('content-type')).toContain('spreadsheetml');
    const parsedWb = new ExcelJS.Workbook();
    await parsedWb.xlsx.load(await exportHttp.arrayBuffer());
    expect(parsedWb.worksheets.length).toBeGreaterThanOrEqual(1);

    // Dependency satisfied: now Activity B can start!
    const startBRes = await api.call(pmoToken, 'POST', `/activities/${actBId}/executions`, {
      startImmediately: true,
    });
    expect(startBRes.status).toBe(200);
  });
});
