import type { ExcelExtractedRow } from '../../../infrastructure/src/excel/rubric-types.ts';
import { COMPARISON_TEXT_RE, VETO_CLAUSE_RE } from '../../../infrastructure/src/excel/rule-text.ts';

// Excel 启发式编译的第一步：按表头找列，跳过合计、签字等非评估行，读出每行的文字并归类。

/** 导入时对一行的初步归类：阈值类（THRESHOLD）在 3.0 中编译为客观通过项 */
export type ImportKind = 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';

function findColumnIndexes(headers: string[]) {
  const lower = headers.map((h) => h.trim().toLowerCase());
  const findIdx = (patterns: RegExp[], excludeIdx = -1) =>
    lower.findIndex((h, idx) => idx !== excludeIdx && patterns.some((p) => p.test(h)));

  let dimIdx = findIdx([/维度|评审类别|类别|模块|分类|领域|阶段|大类/]);
  let titleIdx = findIdx([/评估项|评审项|评价内容|指标|条款|考核项/], dimIdx);
  if (titleIdx < 0) {
    titleIdx = findIdx([/评分项|项目名称|名称|要点/], dimIdx);
  }
  // Handle sheets with "评分项" (dimension) + "评价内容" (item)
  if (dimIdx < 0 && titleIdx >= 0) {
    const altDim = findIdx([/评分项/], titleIdx);
    if (altDim >= 0) dimIdx = altDim;
  }

  let scoreIdx = findIdx([/总分值|满分|分值|子分/]);
  if (scoreIdx < 0) {
    scoreIdx = findIdx([/评审结果|权重|占比|分数/]);
  }

  return {
    dimIdx,
    titleIdx,
    typeIdx: findIdx([/题型|评估类型|评价方式|判定方式/], dimIdx),
    scoreIdx,
    criteriaIdx: findIdx([/评分标准|评审标准|标准|阈值|条件|规则|要求|细则|说明|描述/]),
    contentIdx: findIdx([/评审内容|核查内容|检查内容/], titleIdx),
    sourceIdx: findIdx([/数据来源|佐证|材料来源|证明材料/]),
    vetoIdx: findIdx([/否决|门禁|必过|聚合|红线|备注/]),
  };
}

export function shouldSkipRow(row: ExcelExtractedRow): boolean {
  const nonEmptyCells = row.cells.map((c) => c.trim()).filter(Boolean);
  const firstNonEmpty = nonEmptyCells[0] ?? '';
  if (!firstNonEmpty && row.notes.length === 0) return true;
  if (
    /^(合计|总计|总分|小计|填表说明|注[:：]|说明[:：]|专家意见|评审意见|专家签字|签字|日期)/.test(
      firstNonEmpty,
    )
  ) {
    return true;
  }
  // Merged full-width footer/comment block
  const uniqueCells = new Set(nonEmptyCells);
  if (
    uniqueCells.size === 1 &&
    firstNonEmpty.length > 20 &&
    /(专家意见|评审意见|专家签字|签字|日期)/.test(firstNonEmpty)
  ) {
    return true;
  }
  return false;
}

/** 一行里归类与编译要用到的文字和判断 */
export interface RowFacts {
  dimTitle: string;
  title: string;
  fullText: string;
  scoreCellText: string;
  criteriaCellText: string;
  contentCellText: string;
  sourceCellText: string;
  vetoCellText: string;
  noteText: string;
  vetoContextText: string;
  /** 这一行或表头出现权重、占比 */
  weightSignal: boolean;
  hasExplicitNumericScore: boolean;
  hasThresholdScoreLabel: boolean;
  isVeto: boolean;
  itemHasPercent: boolean;
  kind: ImportKind;
  signals: ExcelExtractedRow['signals'];
}

const cellAt = (row: ExcelExtractedRow, idx: number) =>
  idx >= 0 ? (row.cells[idx] ?? '').trim() : '';

/** 读出一行的文字与判断；不是评估项的行（合计、序号等）返回 null。nextNo 是这一行若成为评估项时的序号。 */
export function readRow(
  row: ExcelExtractedRow,
  headers: string[],
  nextNo: number,
): RowFacts | null {
  const colsIdx = findColumnIndexes(headers);

  const nonEmptyCells = row.cells.map((c) => c.trim()).filter(Boolean);
  const dimTitle =
    (colsIdx.dimIdx >= 0 ? row.cells[colsIdx.dimIdx]?.trim() : '') ||
    (nonEmptyCells.length >= 2 ? nonEmptyCells[0] : '') ||
    row.sheetName ||
    '综合评审维度';

  const rawTitle =
    (colsIdx.titleIdx >= 0 ? row.cells[colsIdx.titleIdx]?.trim() : '') ||
    (nonEmptyCells.length >= 2 ? nonEmptyCells[1] : nonEmptyCells[0]) ||
    `评估项 ${nextNo}`;

  if (/^(合计|总计|总分|小计|序号|专家意见|评审意见)$/.test(rawTitle)) return null;

  const effectiveDimIdx = colsIdx.dimIdx >= 0 ? colsIdx.dimIdx : nonEmptyCells.length >= 3 ? 0 : -1;
  const itemOnlyText = [...row.cells.filter((_, idx) => idx !== effectiveDimIdx), ...row.notes]
    .filter(Boolean)
    .join(' | ');
  const fullText = itemOnlyText || row.joinedText;
  const explicitTypeCell =
    colsIdx.typeIdx >= 0 ? (row.cells[colsIdx.typeIdx] ?? '').toUpperCase() : '';
  const scoreCellText = cellAt(row, colsIdx.scoreIdx);
  const vetoCellText = cellAt(row, colsIdx.vetoIdx);
  const noteText = row.notes.join('；');
  const vetoContextText = [vetoCellText, noteText].filter(Boolean).join('；');

  const weightSignal =
    row.signals.hasWeightKeyword ||
    /权重|占比/.test(headers.join(' ')) ||
    /权重\s*\d+%/.test(fullText);

  const hasExplicitNumericScore = /^\d+(?:\.\d+)?(?:\s*分)?$/.test(scoreCellText);
  const hasThresholdScoreLabel = /(通过\/完成率|完成率|达标率|阈值)/.test(scoreCellText);
  const isVeto = VETO_CLAUSE_RE.test(vetoContextText) || VETO_CLAUSE_RE.test(fullText);
  const itemHasOperator = COMPARISON_TEXT_RE.test(vetoContextText || fullText);
  const itemHasPercent = /%|百分比/.test(vetoContextText || fullText);
  const itemHasPassFail = /(是否|通过\/不通过|通过与否|合规检查|定性判断|一票否决|达标与否)/.test(
    fullText,
  );
  const itemHasText = /(文本|简答|文字意见|建议|主要风险|定性意见|评语|开放意见|文字说明)/.test(
    fullText,
  );

  let kind: ImportKind;
  if (
    explicitTypeCell.includes('TEXT') ||
    /^(文本|定性|意见)$/.test(scoreCellText) ||
    (!hasExplicitNumericScore &&
      !isVeto &&
      !hasThresholdScoreLabel &&
      itemHasText &&
      !itemHasOperator)
  ) {
    kind = 'TEXT';
  } else if (
    explicitTypeCell.includes('THRESHOLD') ||
    hasThresholdScoreLabel ||
    (!hasExplicitNumericScore &&
      (itemHasOperator ||
        (itemHasPercent &&
          !/权重|占比/.test(fullText) &&
          row.signals.detectedTargetValue !== undefined)))
  ) {
    kind = 'THRESHOLD';
  } else if (
    explicitTypeCell.includes('PASS_FAIL') ||
    (!hasExplicitNumericScore && (isVeto || itemHasPassFail))
  ) {
    kind = 'PASS_FAIL';
  } else {
    kind = 'SCORE';
  }

  return {
    dimTitle,
    title: rawTitle.slice(0, 100),
    fullText,
    scoreCellText,
    criteriaCellText: cellAt(row, colsIdx.criteriaIdx),
    contentCellText: cellAt(row, colsIdx.contentIdx),
    sourceCellText: cellAt(row, colsIdx.sourceIdx),
    vetoCellText,
    noteText,
    vetoContextText,
    weightSignal,
    hasExplicitNumericScore,
    hasThresholdScoreLabel,
    isVeto,
    itemHasPercent,
    kind,
    signals: row.signals,
  };
}
