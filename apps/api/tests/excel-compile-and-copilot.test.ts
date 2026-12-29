import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import {
  API_BASE,
  createApiHarness,
  type ApiEnvelope,
  type ApiHarness,
} from './support/api-harness.ts';
import { importReviewExcel } from './support/review-steps.ts';
import { jobFetcher, settleJobResponse } from './support/jobs.ts';
import { createReview } from './support/review-tasks.ts';

describe('multi-sheet Excel compile and copilot rule edits', () => {
  let api: ApiHarness;

  beforeAll(async () => {
    api = await createApiHarness('excel-compile');
  });

  afterAll(() => api.close());

  test('Multi-Sheet Enterprise Excel Compile (Banner Header, Sheet Deduplication, Dual Score+Veto) & Copilot Natural-Language Rule Edits', async () => {
    const { token: pmoToken } = await api.loginSession('pmo');

    // Build a realistic 4-sheet enterprise workbook (definition + roster + duplicate template + scored instance)
    const wb = new ExcelJS.Workbook();

    const wsRef = wb.addWorksheet('专家打分参考依据');
    wsRef.addRow(['行业数字平台研发项目评分参考']);
    wsRef.mergeCells('A1:H1');
    wsRef.addRow([
      '序号',
      '评审类别',
      '评审项',
      '评审内容',
      '评分标准',
      '总分值',
      '数据来源',
      '备注',
    ]);
    wsRef.addRow([
      1,
      '成果输出',
      '专利数量',
      '项目产出专利',
      '按立项要求达成',
      '通过/完成率',
      '成果清单',
      '完成率不低于85%，未完成项由专家评估是否能够通过终验评审。',
    ]);
    wsRef.addRow([
      2,
      '成果输出',
      '软著发表',
      '软件著作权',
      '按立项要求达成',
      '通过/完成率',
      '成果清单',
      '',
    ]);
    wsRef.addRow([
      3,
      '成果输出',
      '其他成果',
      '其他约定义务',
      '按立项要求达成',
      '通过/完成率',
      '成果清单',
      '',
    ]);
    wsRef.mergeCells('B3:B5');
    wsRef.mergeCells('H3:H5');
    wsRef.addRow([
      4,
      '专家评审',
      '客户试运行',
      '客户试运行验证',
      '运行稳定得12-15分',
      15,
      '试运行报告',
      '未提供客户试运行报告，则终验结果为“不通过”',
    ]);
    wsRef.addRow([
      5,
      '专家评审',
      '关键技术指标',
      '核心架构与性能',
      '指标全部达成得30-35分',
      35,
      '测试报告',
      '',
    ]);
    wsRef.addRow([
      6,
      '专家评审',
      '市场价值',
      '商业化前景',
      '得15-20分，每达成1项加1分',
      25,
      '合同清单',
      '',
    ]);
    wsRef.addRow([
      7,
      '专家评审',
      '交付及运营推广',
      '交付与推广',
      '全面落地得20-25分',
      25,
      '运维手册',
      '',
    ]);
    wsRef.mergeCells('B6:B9');
    wsRef.addRow(['小计：', '', '', '', '', 100, '', '']);

    const wsRoster = wb.addWorksheet('专家信息');
    wsRoster.addRow(['2025年研发项目终验评审专家']);
    wsRoster.mergeCells('A1:D1');
    wsRoster.addRow(['序号', '专家', '单位', '邮箱']);
    wsRoster.addRow([1, '专家A', '架构部', 'a@example.com']);
    wsRoster.addRow([2, '专家B', '安全部', 'b@example.com']);

    const wsDup = wb.addWorksheet('评分细则');
    wsDup.addRow(['行业数字平台研发项目终验评审表']);
    wsDup.mergeCells('A1:F1');
    wsDup.addRow(['序号', '评审类别', '评审项', '评审标准', '评审结果', '备注']);
    wsDup.addRow([1, '成果输出', '专利数量', '按立项要求达成', '通过/完成率', '完成率不低于85%']);
    wsDup.addRow([2, '成果输出', '软著发表', '按立项要求达成', '通过/完成率', '']);
    wsDup.addRow([3, '成果输出', '其他成果', '按立项要求达成', '通过/完成率', '']);
    wsDup.addRow([
      4,
      '专家评审',
      '客户试运行',
      '运行稳定得12-15分',
      15,
      '未提供客户试运行报告，则终验结果为“不通过”',
    ]);
    wsDup.addRow([5, '专家评审', '关键技术指标', '指标全部达成得30-35分', 35, '']);
    wsDup.addRow([6, '专家评审', '市场价值', '得15-20分', 25, '']);
    wsDup.addRow([7, '专家评审', '交付及运营推广', '全面落地得20-25分', 25, '']);

    const wsInst = wb.addWorksheet('14.产数平台');
    wsInst.addRow(['产数平台验收评分表（第一次终验）']);
    wsInst.mergeCells('A1:I1');
    wsInst.addRow([
      '序号',
      '评分项',
      '评价内容',
      '分值',
      '项目目标',
      '完成值',
      '专家A',
      '专家B',
      '最终得分',
    ]);
    wsInst.addRow([
      1,
      '成果输出',
      { formula: '评分细则!C3', result: '专利数量' },
      '通过/完成率',
      2,
      2,
      '',
      '',
      '通过',
    ]);
    wsInst.addRow(['专家意见：建议通过。专家签字：张三 日期：2026年12月10日']);
    wsInst.mergeCells('A4:I4');

    const wbBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const entReview = await createReview(api, pmoToken, {
      title: '企业多表终验评审',
      kindCode: 'INIT_REVIEW',
    });
    expect(entReview.status).toBe(200);
    const reviewId = entReview.json.data.review.id as string;

    const compileRes = await importReviewExcel(
      api,
      pmoToken,
      reviewId,
      '企业多表终验评分模型',
      wbBuf,
      'enterprise_final_review.xlsx',
    );
    expect(compileRes.status).toBe(200);
    const compJson = (await compileRes.json()) as ApiEnvelope<{
      rubricId: string;
      baselineId: string;
      applied: boolean;
      warnings: string[];
    }>;
    expect(compJson.data.applied).toBe(true);
    // 导入的内容复制为本评审的临时基线；以下都在这份基线上调整
    const rubric = (await api.call<any>(pmoToken, 'GET', `/reviews/${reviewId}/rubric`)).json.data
      .baseline;
    expect(rubric.baselineId).toBe(compJson.data.baselineId);

    // Non-xlsx upload returns 400 VALIDATION_ERROR cleanly instead of 500
    const badRes = await importReviewExcel(
      api,
      pmoToken,
      reviewId,
      '不是 Excel',
      Buffer.from('not a workbook'),
      'notes.txt',
    );
    expect(badRes.status).toBe(400);

    // Exactly 2 dimensions, 0 roster items, 0 duplicated sheets, score sum = 100, companion veto item created
    expect(rubric.schemaJson.dimensions.length).toBe(2);
    expect(rubric.schemaJson.dimensions[0].title).toBe('成果输出');
    expect(rubric.schemaJson.dimensions[0].items.length).toBe(3);
    expect(
      rubric.schemaJson.dimensions[0].items.every(
        (it: any) => it.scoring.method === 'OBJECTIVE' && it.scoring.formula === '完成率 >= 85',
      ),
    ).toBe(true);

    const expertDim = rubric.schemaJson.dimensions[1];
    expect(expertDim.title).toBe('专家评审');
    expect(expertDim.maxScore).toBe(100);
    expect(expertDim.items.find((it: any) => it.title === '市场价值')?.scoring.maxScore).toBe(25);
    expect(
      expertDim.items.some(
        (it: any) => it.scoring.method === 'EXPERT_PASS' && it.title.includes('客户试运行'),
      ),
    ).toBe(true);
    expect(rubric.schemaJson.schemaVersion).toBe('3.0');

    // Helper for Copilot chat（长任务，轮询取结果）+ persist：助手只给方案，页面经 PUT 保存到评审
    let currentSchema = rubric.schemaJson;
    let currentSop = rubric.sopMarkdown;
    let lastSaved = rubric.schemaJson;
    let revision = rubric.revision as number;
    const runCopilot = async (message: string) => {
      const started = await api.app.request(`${API_BASE}/reviews/${reviewId}/rubric/copilot/chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pmoToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message,
          currentSchemaJson: currentSchema,
          currentSopMarkdown: currentSop,
        }),
      });
      const settled = await settleJobResponse(jobFetcher(api, pmoToken), started);
      expect(settled.status).toBe(200);
      const done = ((await settled.json()) as { data: any }).data;
      expect(done.status).toBe('SUCCEEDED');
      expect(done.baseRevision).toBe(revision);
      currentSchema = done.schemaJson;
      currentSop = done.sopMarkdown;
      // 助手没有写入
      const untouched = await api.call<any>(pmoToken, 'GET', `/reviews/${reviewId}/rubric`);
      expect(untouched.json.data.baseline.schemaJson).toEqual(lastSaved);
      expect(untouched.json.data.baseline.revision).toBe(revision);
      // 采纳：带发起时的修订号保存到同一份评审基线，修订号加一
      const saveRes = await api.call<any>(pmoToken, 'PUT', `/reviews/${reviewId}/rubric`, {
        revision: done.baseRevision,
        schemaJson: currentSchema,
        sopMarkdown: currentSop,
      });
      expect(saveRes.status).toBe(200);
      expect(saveRes.json.data.baselineId).toBe(rubric.baselineId);
      expect(saveRes.json.data.revision).toBe(revision + 1);
      revision = saveRes.json.data.revision;
      const saved = await api.call<any>(pmoToken, 'GET', `/reviews/${reviewId}/rubric`);
      lastSaved = saved.json.data.baseline.schemaJson;
      return saved.json.data.baseline;
    };

    // Modify item scores, compare-item target, delete item, verdict/retry policy
    let updated = await runCopilot('把市场价值改为30分，交付及运营推广改为20分');
    expect(updated.schemaJson.dimensions[1].maxScore).toBe(100);
    expect(
      updated.schemaJson.dimensions[1].items.find((i: any) => i.title === '市场价值')?.scoring
        .maxScore,
    ).toBe(30);
    expect(
      updated.schemaJson.dimensions[1].items.find((i: any) => i.title === '交付及运营推广')?.scoring
        .maxScore,
    ).toBe(20);

    updated = await runCopilot('把成果输出的完成率阈值改为90%');
    expect(
      updated.schemaJson.dimensions[0].items.every(
        (i: any) => i.scoring.formula === '完成率 >= 90',
      ),
    ).toBe(true);

    updated = await runCopilot('删除其他成果');
    expect(updated.schemaJson.dimensions[0].items.length).toBe(2);

    updated = await runCopilot('合格线改为85分，最多允许3次评审，第二次封顶90分，第三次封顶85分');
    expect(updated.schemaJson.verdictRule.passScore).toBe(85);
    expect(updated.schemaJson.defaultRetryPolicy.maxAttempts).toBe(3);
    expect(updated.schemaJson.defaultRetryPolicy.attemptScoreCaps).toEqual([100, 90, 85]);

    // 业务管理员确认当前修订
    const confirmed = await api.confirmReviewRubric(pmoToken, reviewId);
    expect(confirmed.baseline.revision).toBe(revision);
    expect(confirmed.baseline.schemaJson.defaultRetryPolicy.maxAttempts).toBe(3);
  });
});
