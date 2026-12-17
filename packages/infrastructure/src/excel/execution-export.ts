/**
 * 导出一次评审执行的结果工作簿：总览、各评估项的规则与结论、每位专家的评分明细。
 */
import ExcelJS from 'exceljs';
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  ItemScoreDTO,
  OverallScoreDTO,
} from '../../../rubric-core/src/hybrid-types.ts';
import { itemSource, itemType } from '../../../rubric-core/src/hybrid-types.ts';
import { describeItemRule } from '../../../rubric-core/src/hybrid-verdict.ts';

function outcomeText(outcome: OverallScoreDTO['outcome']): string {
  return outcome === 'PASSED'
    ? '通过'
    : outcome === 'FAILED_RETRYABLE'
      ? '未通过（可再评）'
      : '未通过（终局）';
}

function itemScoreCell(score: ItemScoreDTO | undefined, type: string): string | number {
  if (!score) return '-';
  const comment = score.comment?.trim();
  if (type === 'SCORE') {
    return comment ? `${score.score ?? '-'}（${comment}）` : (score.score ?? '-');
  }
  if (type === 'PASS_FAIL') {
    const tag = score.passed === undefined ? '-' : score.passed ? '通过' : '不通过';
    return comment ? `${tag}（${comment}）` : tag;
  }
  return comment || '-';
}

/**
 * 打分记录表导出：每个评估项一行，专家 1~n 与总体并列（专家评分是总体评分的子列）。
 * 客观项的专家列留空，总体列给出录入值与算出结果。数字全部抄自出分时写入的结果，不重算。
 */
export async function buildHybridExecutionExportWorkbook(params: {
  projectName: string;
  projectCode: string;
  stageName: string;
  activityTitle: string;
  depth: number;
  sequenceNo: number;
  rubric: HybridRubricSchemaDTO;
  overallScore: OverallScoreDTO;
  experts: Array<{
    displayName: string;
    score: ExpertScoreDTO;
    submittedAt: string;
  }>;
}): Promise<Buffer> {
  const overall = params.overallScore;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('打分记录表');

  ws.addRow(['项目编号', params.projectCode, '项目名称', params.projectName]);
  ws.addRow([
    '所属阶段',
    params.stageName,
    '评审',
    `${params.activityTitle}（有效深度第 ${params.depth} 次 / 序号 #${params.sequenceNo}）`,
  ]);
  ws.addRow([
    '主观得分',
    overall.subjectiveScore,
    '客观得分',
    overall.objectiveScore,
    '加分',
    overall.bonusScore,
    '总分',
    overall.totalScore ?? '-',
    '总满分',
    overall.maxScoreSum ?? '-',
    '本轮上限',
    overall.scoreCap ?? '不封顶',
    '最终得分',
    overall.finalScore !== null
      ? `${overall.finalScore}${overall.capped ? '（已按上限截断）' : ''}`
      : '-',
    '及格线',
    overall.passScore ?? '-',
    '结论',
    outcomeText(overall.outcome),
  ]);
  if (overall.failedPassItemIds.length > 0) {
    ws.addRow(['未通过的通过项', overall.failedPassItemIds.join('、')]);
  }
  ws.addRow([]);

  const headerRow = ws.addRow([
    '维度',
    '评估项',
    '来源',
    '种类',
    '规则',
    ...params.experts.map((e) => e.displayName),
    '总体',
  ]);
  headerRow.font = { bold: true };

  const overallMap = new Map(overall.items.map((i) => [i.itemId, i] as const));
  const expertMaps = params.experts.map(
    (e) => new Map(e.score.items.map((i) => [i.itemId, i] as const)),
  );
  const typeLabel: Record<string, string> = {
    SCORE: '计分项',
    PASS_FAIL: '通过项',
    TEXT: '意见项',
  };

  for (const dim of params.rubric.dimensions) {
    for (const item of dim.items) {
      const source = itemSource(item);
      const type = itemType(item);
      const o = overallMap.get(item.itemId);
      let overallCell: string | number = '-';
      if (o) {
        if (o.notApplicable) {
          // 填了「/」的客观项：计分项按不适用时得分计，通过项不参与判定
          overallCell = type === 'SCORE' ? `${o.score ?? '-'}（不适用）` : '不适用';
        } else if (type === 'SCORE') overallCell = o.score ?? '-';
        else if (type === 'PASS_FAIL') {
          const tag = o.passed ? '通过' : '不通过';
          overallCell = o.votes ? `${tag}（${o.votes.passed}/${o.votes.total} 票）` : tag;
        } else overallCell = o.comment || '-';
        if (o.counts) {
          overallCell = `${overallCell}（应完成 ${o.counts.target}，已完成 ${o.counts.actual}）`;
        }
      }
      ws.addRow([
        dim.title,
        item.title,
        source === 'OBJECTIVE' ? '客观' : '主观',
        `${typeLabel[type] ?? type}${item.bonus ? '（加分）' : ''}`,
        describeItemRule(item),
        ...expertMaps.map((m) =>
          source === 'OBJECTIVE' ? '' : itemScoreCell(m.get(item.itemId), type),
        ),
        overallCell,
      ]);
    }
  }

  if (overall.totalScore !== null) {
    ws.addRow([
      '合计',
      '主观计分项合计（各专家）/ 最终得分（总体）',
      '-',
      '-',
      overall.passScore !== null ? `及格线 ${overall.passScore}` : '-',
      ...params.experts.map((e) =>
        e.score.items.reduce((sum, i) => sum + (typeof i.score === 'number' ? i.score : 0), 0),
      ),
      overall.finalScore ?? '-',
    ]);
  }

  ws.addRow([]);
  ws.addRow(['专家总体评语', '', '提交时间']);
  for (const e of params.experts) {
    ws.addRow([e.displayName, e.score.overallComment || '无', e.submittedAt]);
  }

  ws.columns.forEach((col) => {
    col.width = 22;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
