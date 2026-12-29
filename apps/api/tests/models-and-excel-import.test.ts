import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { createApiHarness, type ApiEnvelope, type ApiHarness } from './support/api-harness.ts';
import { importReviewExcel } from './support/review-steps.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';
import { createReview } from './support/review-tasks.ts';

// 本文件的用例多次登录、改密，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

async function buildHybridRubricWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('架构设计评审表');

  ws.addRow(['评估维度', '评估项', '分值/权重', '评审细则与门槛说明', '备注']);
  ws.addRow([
    '一、技术方案与架构',
    '核心架构解耦与扩展性',
    '40分',
    '权重 40%，按 10分制 打分并折算；关注模块隔离。',
    '',
  ]);
  ws.addRow([
    '一、技术方案与架构',
    '部署与运维高可用设计',
    '40分',
    '满分 40 分，具备故障自动切换方案。',
    '',
  ]);
  // Merged dimension cell (A2:A3)
  ws.mergeCells('A2:A3');

  const row4 = ws.addRow([
    '二、红线与性能阈值',
    '高危安全漏洞与密钥明文检查',
    '红线',
    '必须全票通过，不允许存在任何高危风险。',
    '',
  ]);
  // Add cell comment/note indicating 一票否决
  row4.getCell(4).note = '一票否决：任意专家判不通过即本轮评审直接不通过。';

  ws.addRow([
    '二、红线与性能阈值',
    '核心链路自动化覆盖率',
    '阈值',
    '单元测试与集成测试覆盖率 >= 85%',
    '',
  ]);

  ws.addRow([
    '二、红线与性能阈值',
    '主要技术风险与整改建议',
    '文本',
    '请专家填写重点风险建议意见',
    '',
  ]);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

describe('AI model routes and Excel rubric import into a review', () => {
  let api: ApiHarness;

  beforeAll(async () => {
    api = await createApiHarness('models-import');
  });

  afterAll(() => api.close());

  test('AI Model Config, Route Hot-Switch, Excel Import into a Review (AI + Degraded Fallback), Simulation & Confirm', async () => {
    const { token: adminToken } = await api.loginSession('admin');
    const { token: pmoToken } = await api.loginSession('pmo');

    // Upload real Excel workbook with merged cells, cell note (veto), threshold %, weight & text item
    const excelBuffer = await buildHybridRubricWorkbook();
    const xlReview = await createReview(api, pmoToken, {
      title: 'Excel 导入评分模型测试',
      kindCode: 'INIT_REVIEW',
    });
    expect(xlReview.status).toBe(200);
    const xlReviewId = xlReview.json.data.review.id as string;

    const compileRes1 = await importReviewExcel(
      api,
      pmoToken,
      xlReviewId,
      '架构混合评审 Excel 编译测试',
      excelBuffer,
      'architecture_hybrid.xlsx',
    );
    expect(compileRes1.status).toBe(200);
    const c1Json = (await compileRes1.json()) as ApiEnvelope<{
      rubricId: string;
      baselineId: string;
      applied: boolean;
      aiInferences: Array<{ itemId: string; inferredType: string; inferredRule: string }>;
      degraded: boolean;
      traceRecordId: string | null;
    }>;
    expect(c1Json.data.degraded).toBe(false);
    expect(c1Json.data.traceRecordId).toBeTruthy();
    // 导入生成新的评分模型与它的初始基线（未确认），内容复制为本评审的临时基线，新模型绑定本评审
    expect(c1Json.data.applied).toBe(true);
    const compiledRubricId = c1Json.data.rubricId;
    const xlState = await api.call<any>(pmoToken, 'GET', `/reviews/${xlReviewId}/rubric`);
    expect(xlState.json.data.boundRubricId).toBe(compiledRubricId);
    const compiledRubric = xlState.json.data.baseline;
    expect(compiledRubric).toMatchObject({
      rubricId: compiledRubricId,
      kind: 'REVIEW',
      frozen: false,
      revision: 1,
      sourceType: 'EXCEL_AI_COMPILED',
    });
    expect(compiledRubric.confirmation.current).toBe(false);
    expect(compiledRubric.schemaJson.schemaVersion).toBe('3.0');
    expect(compiledRubric.schemaJson.verdictRule).not.toHaveProperty('evaluationMode');
    const initial = await api.call<any>(pmoToken, 'GET', `/rubrics/${compiledRubricId}`);
    expect(initial.json.data).toMatchObject({ kind: 'INITIAL', boundReviewId: xlReviewId });
    expect(initial.json.data.confirmation.current).toBe(false);

    const flatItems = compiledRubric.schemaJson.dimensions.flatMap((d: any) => d.items);
    // 原「否决」伴随项 → 主观通过项
    expect(flatItems.some((it: any) => it.scoring.method === 'EXPERT_PASS')).toBe(true);
    // 原百分比阈值行 → 客观「完成率达标」通过项（按应完成 / 已完成个数录入）
    expect(
      flatItems.some(
        (it: any) =>
          it.scoring.method === 'OBJECTIVE' &&
          it.scoring.kind === 'PASS_FAIL' &&
          !('template' in it.scoring) &&
          it.scoring.formula === '完成率 >= 85',
      ),
    ).toBe(true);
    expect(flatItems.some((it: any) => it.scoring.method === 'EXPERT_COMMENT')).toBe(true);
    expect(c1Json.data.aiInferences.length).toBeGreaterThanOrEqual(4);

    // Deterministic verdict simulation on the review baseline
    const simRes = await api.call<{
      results: Array<{ name: string; result: { passed: boolean } }>;
    }>(pmoToken, 'POST', `/rubric-baselines/${compiledRubric.baselineId}/simulate`, {});
    expect(simRes.status).toBe(200);
    expect(simRes.json.data.results.length).toBeGreaterThanOrEqual(3);

    // 业务管理员在评审里确认；绑定本评审的评分模型的初始基线同步为已确认。
    // 评审基线在开评前是临时基线，其他评审还不能选用
    await api.confirmReviewRubric(pmoToken, xlReviewId);
    const syncedInitial = await api.call<any>(pmoToken, 'GET', `/rubrics/${compiledRubricId}`);
    expect(syncedInitial.json.data.confirmation.current).toBe(true);
    const notYet = await createReview(api, pmoToken, {
      title: '选用临时基线',
      kindCode: 'INIT_REVIEW',
      baselineId: compiledRubric.baselineId,
    });
    expect(notYet.status).toBe(422);
    expect(notYet.json.code).toBe('RUBRIC_NOT_COMPLETED');

    // SYS_ADMIN disables the only model -> Excel compile gracefully degrades (degraded: true)
    const modelsRes = await api.call<any[]>(adminToken, 'GET', '/admin/models');
    expect(modelsRes.status).toBe(200);
    expect(modelsRes.json.data).toHaveLength(1);
    const seedModelId = modelsRes.json.data[0].id;
    expect(modelsRes.json.data[0].priority).toBe(1);
    const disableRes = await api.call(adminToken, 'PATCH', `/admin/models/${seedModelId}`, {
      isActive: false,
    });
    expect(disableRes.status).toBe(200);

    const compileRes2 = await importReviewExcel(
      api,
      pmoToken,
      xlReviewId,
      '降级兜底编译测试',
      excelBuffer,
      'degraded_test.xlsx',
    );
    expect(compileRes2.status).toBe(200);
    const c2Json = (await compileRes2.json()) as ApiEnvelope<{
      degraded: boolean;
      applied: boolean;
      rubricId: string;
      baselineId: string;
    }>;
    expect(c2Json.data.degraded).toBe(true);
    expect(c2Json.data.applied).toBe(true);
    // 再次导入：内容覆盖本评审的同一份基线（修订号加一，须重新确认），改绑新的评分模型；
    // 之前导入的评分模型解除绑定，仍保留在目录里
    const reImported = await api.call<any>(pmoToken, 'GET', `/reviews/${xlReviewId}/rubric`);
    expect(reImported.json.data.boundRubricId).toBe(c2Json.data.rubricId);
    expect(reImported.json.data.baseline).toMatchObject({
      baselineId: compiledRubric.baselineId,
      rubricId: c2Json.data.rubricId,
      revision: compiledRubric.revision + 1,
    });
    expect(reImported.json.data.baseline.schemaJson.schemaVersion).toBe('3.0');
    expect(reImported.json.data.baseline.confirmation.current).toBe(false);
    const previous = await api.call<any>(pmoToken, 'GET', `/rubrics/${compiledRubricId}`);
    expect(previous.status).toBe(200);
    expect(previous.json.data.boundReviewId).toBeNull();

    // Re-enable the seed model, then add models: new ones go to the end of the priority list
    await api.call(adminToken, 'PATCH', `/admin/models/${seedModelId}`, { isActive: true });

    const newModel = await api.call<any>(adminToken, 'POST', '/admin/models', {
      displayName: 'Mock Test Endpoint',
      baseUrl: 'mock://copilot-test',
      apiKey: 'sk-test-secret-12345',
      modelName: 'foliover-mock-v2',
    });
    expect(newModel.status).toBe(200);
    expect(newModel.json.data.apiKeyMask).not.toContain('secret-12345');
    expect(newModel.json.data.priority).toBe(2);

    const probeRes = await api.call<{ status: string; diagnosticMessage: string }>(
      adminToken,
      'POST',
      `/admin/models/${newModel.json.data.id}/test`,
      {},
    );
    expect(probeRes.status).toBe(200);
    expect(probeRes.json.data.status).toBe('OK');
    expect(probeRes.json.data.diagnosticMessage).toBeTruthy();

    // An unreachable model placed first: the run falls through to the next model in order
    const deadModel = await api.call<any>(adminToken, 'POST', '/admin/models', {
      displayName: 'Unreachable Primary',
      baseUrl: 'http://127.0.0.1:9/v1',
      apiKey: 'sk-dead-endpoint-0000',
      modelName: 'nowhere',
      timeoutMs: 2000,
    });
    expect(deadModel.status).toBe(200);
    const reorderRes = await api.call<any[]>(adminToken, 'PUT', '/admin/models/order', {
      orderedIds: [deadModel.json.data.id, seedModelId, newModel.json.data.id],
    });
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.json.data.map((m: any) => m.id)).toEqual([
      deadModel.json.data.id,
      seedModelId,
      newModel.json.data.id,
    ]);
    expect(reorderRes.json.data.map((m: any) => m.priority)).toEqual([1, 2, 3]);

    const badOrder = await api.call(adminToken, 'PUT', '/admin/models/order', {
      orderedIds: [seedModelId],
    });
    expect(badOrder.status).toBe(400);

    const compileRes3 = await importReviewExcel(
      api,
      pmoToken,
      xlReviewId,
      '主模型失效切换备用',
      excelBuffer,
      'fallback_test.xlsx',
    );
    expect(compileRes3.status).toBe(200);
    const c3Json = (await compileRes3.json()) as ApiEnvelope<{ degraded: boolean }>;
    expect(c3Json.data.degraded).toBe(false);

    // Deleting the primary closes the gap: the next model becomes priority 1
    const delRes = await api.call(adminToken, 'DELETE', `/admin/models/${deadModel.json.data.id}`);
    expect(delRes.status).toBe(200);
    const afterDelete = await api.call<any[]>(adminToken, 'GET', '/admin/models');
    expect(afterDelete.json.data.map((m: any) => [m.id, m.priority])).toEqual([
      [seedModelId, 1],
      [newModel.json.data.id, 2],
    ]);
  });
});
