import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import {
  SEED_BASELINE_INIT_ID,
  SEED_EXPERT_IDS,
  SEED_PROJECT_SET1_ID,
  SEED_USER_IDS,
} from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';
import { scheduleItem } from './support/review-steps.ts';

describe('offline unified score sheet export, atomic upload, and verdict parity', () => {
  let api: ApiHarness;
  let admin: string;
  let pmo: string;
  let lead: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('offline-score-sheet');
    admin = await api.login('admin');
    pmo = await api.login('pmo');
    lead = await api.login('zhou_lead');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  const uploadBuffer = async (
    token: string,
    execId: string,
    buf: Buffer,
    fileName = 'filled.xlsx',
  ) => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(buf)], fileName));
    const res = await api.app.request(`${API_BASE}/executions/${execId}/score-sheet/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    return { status: res.status, json: (await res.json()) as any };
  };

  test('exports unified template, rejects bad cells atomically, splits valid sheet, and matches online verdict', async () => {
    const projRes = await api.call(pmo, 'POST', '/projects', {
      projectCode: 'PRJ-OFFLINE-1',
      projectSetId: SEED_PROJECT_SET1_ID,
      name: '线下打分表验证项目',
      deptCode: 'DEPT_RD',
      industryCode: 'IND_HEALTH',
      ownerId: SEED_USER_IDS.chen_dev,
      visibilityScope: 'PUBLIC_INTERNAL',
      memberIds: [],
    });
    expect(projRes.status).toBe(200);
    const projectId = projRes.json.data.id as string;

    const rev = await createReview(api, pmo, {
      title: '线下打分表立项评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
      projectIds: [projectId],
    });
    expect(rev.status).toBe(200);
    const reviewId = rev.json.data.review.id as string;
    const activityId = rev.json.data.items[0].activity.id as string;
    await api.confirmReviewRubric(pmo, reviewId);

    // 正式评审会挑选两位专家
    const picked = await api.call(pmo, 'POST', `/reviews/${reviewId}/select-experts`, {
      expertIds: [SEED_EXPERT_IDS.zhang_arch, SEED_EXPERT_IDS.li_sec],
    });
    expect(picked.status).toBe(200);

    await scheduleItem(api, pmo, { activityId });
    const started = await api.call(pmo, 'POST', `/activities/${activityId}/executions`, {
      startImmediately: true,
    });
    expect(started.status).toBe(200);
    const execId = started.json.data.execution.id as string;

    // 1. 导出本轮统一线下打分表模板
    const tplRes = await api.app.request(`${API_BASE}/executions/${execId}/score-sheet/template`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${pmo}` },
    });
    expect(tplRes.status).toBe(200);
    const tplBuf = Buffer.from(await tplRes.arrayBuffer());

    // 解析模板元数据定位单元格
    const wbBad = new ExcelJS.Workbook();
    await wbBad.xlsx.load(tplBuf as any);
    const wsBad = wbBad.getWorksheet('打分表')!;
    const metaBad = wbBad.getWorksheet('_foliover_meta')!;
    expect(wsBad).toBeTruthy();
    expect(metaBad).toBeTruthy();

    const itemRows: Array<{ rowNo: number; type: string; source: string }> = [];
    const expertCols: number[] = [];
    let overallRow = 0;
    for (let r = 1; r <= metaBad.rowCount; r++) {
      const k = String(metaBad.getRow(r).getCell(1).value ?? '');
      if (k === 'ITEM') {
        itemRows.push({
          rowNo: Number(metaBad.getRow(r).getCell(2).value),
          type: String(metaBad.getRow(r).getCell(4).value),
          source: String(metaBad.getRow(r).getCell(5).value),
        });
      } else if (k === 'EXPERT') {
        expertCols.push(Number(metaBad.getRow(r).getCell(2).value));
      } else if (k === 'OVERALL_COMMENT_ROW') {
        overallRow = Number(metaBad.getRow(r).getCell(2).value);
      }
    }
    expect(expertCols).toHaveLength(2);
    const subjectiveRows = itemRows.filter((i) => i.source === 'SUBJECTIVE');
    expect(subjectiveRows.length).toBeGreaterThan(0);

    // 2. 故意写一个超满分的坏单元格：整表原子拒绝，不写入任何专家评分
    for (const col of expertCols) {
      for (const ir of subjectiveRows) {
        if (ir.type === 'SCORE') wsBad.getRow(ir.rowNo).getCell(col).value = 999;
        else if (ir.type === 'PASS_FAIL') wsBad.getRow(ir.rowNo).getCell(col).value = '通过';
        else wsBad.getRow(ir.rowNo).getCell(col).value = '建议意见';
      }
      wsBad.getRow(overallRow).getCell(col).value = '整体意见';
    }
    const badBuf = Buffer.from(await wbBad.xlsx.writeBuffer());
    const badUpload = await uploadBuffer(pmo, execId, badBuf, 'bad.xlsx');
    expect(badUpload.status).toBe(400);
    expect(badUpload.json.code).toBe('VALIDATION_ERROR');

    const progressAfterBad = await api.call(pmo, 'GET', `/executions/${execId}/progress`);
    expect((progressAfterBad.json.data.experts as any[]).filter((e) => e.submitted)).toHaveLength(
      0,
    );

    // 3. 正确填写两位专家的列（含「分数（说明）」与综合意见）并上传
    const wbOk = new ExcelJS.Workbook();
    await wbOk.xlsx.load(tplBuf as any);
    const wsOk = wbOk.getWorksheet('打分表')!;
    const rubric = started.json.data.execution.rubricSnapshot;
    const maxByIndex: number[] = [];
    for (const dim of rubric.dimensions) {
      for (const it of dim.items) {
        if (it.scoring.method === 'EXPERT_SCORE') maxByIndex.push(it.scoring.maxScore);
        else if (it.scoring.method !== 'OBJECTIVE') maxByIndex.push(0);
      }
    }
    for (const col of expertCols) {
      subjectiveRows.forEach((ir, idx) => {
        if (ir.type === 'SCORE') {
          const maxScore = maxByIndex[idx] ?? 10;
          wsOk.getRow(ir.rowNo).getCell(col).value = `${maxScore}（方案完整）`;
        } else if (ir.type === 'PASS_FAIL') {
          wsOk.getRow(ir.rowNo).getCell(col).value = '通过（满足要求）';
        } else {
          wsOk.getRow(ir.rowNo).getCell(col).value = '线下评审意见：同意立项。';
        }
      });
      wsOk.getRow(overallRow).getCell(col).value = '线下统一打分表综合意见：同意通过。';
    }
    const okBuf = Buffer.from(await wbOk.xlsx.writeBuffer());
    const uploaded = await uploadBuffer(pmo, execId, okBuf, 'offline-sheet.xlsx');
    expect(uploaded.status).toBe(200);
    expect(uploaded.json.data.uploadedCount).toBe(2);
    expect(uploaded.json.data.allSubmitted).toBe(true);
    expect(uploaded.json.data.sheetFile.checksum).toBeTruthy();

    // 4. 出分：与在线满分提交完全一致（通过、总分含加分项）
    const completed = await api.call(pmo, 'POST', `/executions/${execId}/complete`, {
      summaryComment: '线下评审会汇总出分',
    });
    expect(completed.status).toBe(200);
    expect(completed.json.data.execution.outcome).toBe('PASSED');
    expect(completed.json.data.execution.finalScore).toBe(
      completed.json.data.overallScore.maxScoreSum + completed.json.data.overallScore.bonusScore,
    );

    // 5. 原表下载权限：业务管理员与领导可下载，项目人员与系统管理员被拒（403）
    const pmoDl = await api.app.request(`${API_BASE}/executions/${execId}/score-sheet/file`, {
      headers: { Authorization: `Bearer ${pmo}` },
    });
    expect(pmoDl.status).toBe(200);
    const leadDl = await api.app.request(`${API_BASE}/executions/${execId}/score-sheet/file`, {
      headers: { Authorization: `Bearer ${lead}` },
    });
    expect(leadDl.status).toBe(200);
    const chenDl = await api.app.request(`${API_BASE}/executions/${execId}/score-sheet/file`, {
      headers: { Authorization: `Bearer ${chen}` },
    });
    expect(chenDl.status).toBe(403);
    const adminDl = await api.app.request(`${API_BASE}/executions/${execId}/score-sheet/file`, {
      headers: { Authorization: `Bearer ${admin}` },
    });
    expect(adminDl.status).toBe(403);
  });
});
