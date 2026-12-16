import { z } from 'zod';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import type {
  ExcelExtractedMatrix,
  ExcelExtractedRow,
} from '../../infrastructure/src/doc-extract.ts';
import {
  FormulaError,
  HybridRubricSchema,
  itemMaxScore,
  removeSopAnchor,
  simulateRubricVerdict,
  templateToFormula,
  upsertSopAnchor,
  type FormulaTemplateKind,
  type HybridRubricDimensionDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type ObjectiveMethodDTO,
  type PassVoteRule,
  type ScoringMethodDTO,
  type ScoringMethodType,
} from '../../rubric-core/src/index.ts';
import type { AgentTaskSpec, CoreMessage, HarnessContext, RegisteredTool } from './contracts.ts';
import { hasActiveModel } from './model-router.ts';
import { executeHarnessTask, type MockModelResponder } from './runner.ts';

export interface AiInferenceEntry {
  itemId: string;
  title: string;
  /** v7：推断出的计分方式（主观计分 / 主观通过 / 主观意见 / 客观） */
  inferredType: ScoringMethodType;
  inferredRule: string;
  reason: string;
}

/** 从表格文字里识别出的比较符 */
type CompareOperator = '>=' | '>' | '<=' | '<' | '==';

/** 导入时对一行的初步归类：阈值类（THRESHOLD）在 3.0 中编译为客观通过项 */
type ImportKind = 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';

/** v7.2：可作为客观项录入单位的计数单位（百分比、时长等不是个数单位） */
const COUNT_UNITS = new Set(['个', '次', '项', '件', '篇', '台', '套']);

/** v7.2 客观范本：upsert_item 工具可用的范本种类 */
const OBJECTIVE_TEMPLATE_KINDS = [
  'RATE_TIERS',
  'COUNT_TIERS',
  'RATE_SCORE',
  'SHORTFALL_DEDUCTION',
  'RATE_PASS',
  'COUNT_PASS',
] as const;

function expertScoreMethod(maxScore: number, requireCommentBelowRatio = 0.8): ScoringMethodDTO {
  return { method: 'EXPERT_SCORE', maxScore, requireCommentBelowRatio };
}

function expertPassMethod(voteRule: PassVoteRule, majorityRatio?: number): ScoringMethodDTO {
  return {
    method: 'EXPERT_PASS',
    voteRule,
    ...(voteRule === 'MAJORITY' ? { majorityRatio: majorityRatio ?? 0.5001 } : {}),
    requireCommentWhenFailed: true,
  };
}

/**
 * v7.2：把表格里的阈值约束编译成客观通过项。客观数据按「应完成 / 已完成」个数录入：
 * 百分比下限用「完成率达标」范本，个数下限用「个数达标」范本；
 * 其余（上限、大于、等于、非整数个数）写成自定义公式，由业务管理员核对。
 */
function objectiveThresholdMethod(
  operator: CompareOperator,
  targetValue: number,
  unit?: string,
): { scoring: ObjectiveMethodDTO; rule: string } {
  const countUnit = unit && COUNT_UNITS.has(unit) ? unit : undefined;
  const base = { method: 'OBJECTIVE' as const, kind: 'PASS_FAIL' as const };
  if (unit === '%' && operator === '>=') {
    const params = { minRate: targetValue };
    return {
      scoring: {
        ...base,
        formula: templateToFormula('RATE_PASS', params).formula,
        template: { kind: 'RATE_PASS', params },
      },
      rule: `完成率 >= ${targetValue}%`,
    };
  }
  if (unit !== '%' && operator === '>=' && Number.isInteger(targetValue) && targetValue >= 0) {
    const params = { minCount: targetValue };
    return {
      scoring: {
        ...base,
        ...(countUnit ? { unit: countUnit } : {}),
        formula: templateToFormula('COUNT_PASS', params).formula,
        template: { kind: 'COUNT_PASS', params },
      },
      rule: `已完成 >= ${targetValue}${countUnit ?? ''}`,
    };
  }
  const variable = unit === '%' ? '完成率' : '已完成';
  const op = operator === '==' ? '=' : operator;
  return {
    scoring: {
      ...base,
      ...(countUnit ? { unit: countUnit } : {}),
      formula: `${variable} ${op} ${targetValue}`,
    },
    rule: `${variable} ${op} ${targetValue}${unit === '%' ? '%' : (countUnit ?? '')}（自定义公式，请核对）`,
  };
}

/** 维度满分 = 维度内非加分计分项满分之和 */
function dimensionScoreSum(items: HybridRubricItemDTO[]): number | undefined {
  const sum = items.filter((it) => !it.bonus).reduce((acc, it) => acc + (itemMaxScore(it) ?? 0), 0);
  return sum > 0 ? Math.round(sum * 100) / 100 : undefined;
}

function compareText(operator: string, targetValue: number, unit?: string): string {
  return `${operator} ${targetValue}${unit ?? ''}`;
}

export interface HybridCopilotDraftPayload {
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: AiInferenceEntry[];
  warnings: string[];
}

function getDraft(ctx: HarnessContext): HybridCopilotDraftPayload {
  return ctx.draftState as unknown as HybridCopilotDraftPayload;
}

function roundToHalf(val: number): number {
  const stepped = Math.round(val * 2) / 2;
  return Math.max(0.5, stepped);
}

const VETO_CLAUSE_RE =
  /(一票否决|红线|零容忍|必过|强否决|否决项|终验结果为[“"「]?不通过|评审结果为[“"「]?不通过|结果为[“"「]?不通过|直接不通过|不予通过|直接否决)/;

function detectThresholdFromText(text: string): {
  operator?: CompareOperator;
  targetValue?: number;
  unit?: string;
} {
  const symMatch = text.match(/(>=|<=|==|>|<|≥|≤)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i);
  if (symMatch) {
    const rawOp = symMatch[1];
    const op: CompareOperator =
      rawOp === '≥' ? '>=' : rawOp === '≤' ? '<=' : (rawOp as CompareOperator);
    return { operator: op, targetValue: Number(symMatch[2]), unit: symMatch[3] || undefined };
  }
  const cnMatch = text.match(
    /(不低于|不少于|大于等于|达到|不高于|不超过|小于等于)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i,
  );
  if (cnMatch) {
    const phrase = cnMatch[1];
    const op: CompareOperator =
      phrase === '不高于' || phrase === '不超过' || phrase === '小于等于' ? '<=' : '>=';
    return { operator: op, targetValue: Number(cnMatch[2]), unit: cnMatch[3] || undefined };
  }
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return { operator: '>=', targetValue: Number(pctMatch[1]), unit: '%' };
  }
  return {};
}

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

function shouldSkipRow(row: ExcelExtractedRow): boolean {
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

export function compileExcelHeuristically(
  extracted: ExcelExtractedMatrix,
  nameHint?: string,
): {
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: AiInferenceEntry[];
  warnings: string[];
} {
  const dimensionsMap = new Map<
    string,
    { dimensionId: string; title: string; items: HybridRubricItemDTO[] }
  >();
  const aiInferences: AiInferenceEntry[] = [];
  const warnings: string[] = [];
  const sopEntries: Array<{ itemId: string; title: string; details: string }> = [];

  const selectedSheetSet =
    extracted.selectedSheetNames && extracted.selectedSheetNames.length > 0
      ? new Set(extracted.selectedSheetNames)
      : null;

  if (extracted.sheetSummaries && extracted.sheetSummaries.length > 1) {
    const selectedNames = extracted.sheetSummaries
      .filter((s) => s.selected)
      .map((s) => `「${s.sheetName}」`);
    const skippedDescs = extracted.sheetSummaries
      .filter((s) => !s.selected)
      .map((s) => `「${s.sheetName}」(${s.skipReason ?? '已跳过'})`);
    if (selectedNames.length > 0) {
      warnings.push(
        `工作簿共含 ${extracted.sheetSummaries.length} 个工作表，已选用主评分表 ${selectedNames.join('、')} 进行规则编译${skippedDescs.length > 0 ? `；已自动跳过：${skippedDescs.join('；')}` : ''}。`,
      );
    }
  }

  let itemCounter = 0;
  let dimCounter = 0;
  let hasWeightColumnOrSignal = false;
  let notedBusinessClauseWarning = false;
  let detectedCustomNoteSnippet = '';

  const rowsToCompile = selectedSheetSet
    ? extracted.rows.filter((r) => selectedSheetSet.has(r.sheetName))
    : extracted.rows;

  for (const row of rowsToCompile) {
    if (shouldSkipRow(row)) continue;

    const headers = extracted.headersBySheet[row.sheetName] ?? [];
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
      `评估项 ${itemCounter + 1}`;

    if (/^(合计|总计|总分|小计|序号|专家意见|评审意见)$/.test(rawTitle)) continue;

    itemCounter += 1;
    const itemId = `item_${String(itemCounter).padStart(2, '0')}`;
    const effectiveDimIdx =
      colsIdx.dimIdx >= 0 ? colsIdx.dimIdx : nonEmptyCells.length >= 3 ? 0 : -1;
    const itemOnlyText = [...row.cells.filter((_, idx) => idx !== effectiveDimIdx), ...row.notes]
      .filter(Boolean)
      .join(' | ');
    const fullText = itemOnlyText || row.joinedText;
    const explicitTypeCell =
      colsIdx.typeIdx >= 0 ? (row.cells[colsIdx.typeIdx] ?? '').toUpperCase() : '';
    const scoreCellText = colsIdx.scoreIdx >= 0 ? (row.cells[colsIdx.scoreIdx] ?? '').trim() : '';
    const criteriaCellText =
      colsIdx.criteriaIdx >= 0 ? (row.cells[colsIdx.criteriaIdx] ?? '').trim() : '';
    const contentCellText =
      colsIdx.contentIdx >= 0 ? (row.cells[colsIdx.contentIdx] ?? '').trim() : '';
    const sourceCellText =
      colsIdx.sourceIdx >= 0 ? (row.cells[colsIdx.sourceIdx] ?? '').trim() : '';
    const vetoCellText = colsIdx.vetoIdx >= 0 ? (row.cells[colsIdx.vetoIdx] ?? '').trim() : '';
    const noteText = row.notes.join('；');
    const vetoContextText = [vetoCellText, noteText].filter(Boolean).join('；');

    if (
      row.signals.hasWeightKeyword ||
      /权重|占比/.test(headers.join(' ')) ||
      /权重\s*\d+%/.test(fullText)
    ) {
      hasWeightColumnOrSignal = true;
    }

    const hasExplicitNumericScore = /^\d+(?:\.\d+)?(?:\s*分)?$/.test(scoreCellText);
    const hasThresholdScoreLabel = /(通过\/完成率|完成率|达标率|阈值)/.test(scoreCellText);
    const isVeto = VETO_CLAUSE_RE.test(vetoContextText) || VETO_CLAUSE_RE.test(fullText);
    const itemHasOperator = /(>=|<=|==|>|<|≥|≤|不低于|不高于|不超过|大于等于|小于等于)/.test(
      vetoContextText || fullText,
    );
    const itemHasPercent = /%|百分比/.test(vetoContextText || fullText);
    const itemHasPassFail = /(是否|通过\/不通过|通过与否|合规检查|定性判断|一票否决|达标与否)/.test(
      fullText,
    );
    const itemHasText = /(文本|简答|文字意见|建议|主要风险|定性意见|评语|开放意见|文字说明)/.test(
      fullText,
    );

    if (
      !notedBusinessClauseWarning &&
      vetoContextText &&
      /(扣[除减].*万元|罚款|专家评估是否能够通过)/.test(vetoContextText)
    ) {
      notedBusinessClauseWarning = true;
      detectedCustomNoteSnippet = vetoContextText;
      warnings.push(
        `检测到原表备注包含商务/酌情放行条款（「${vetoContextText.slice(0, 80)}」），已保留至 SOP 细则与判定备注中；3.0 中通过项一律强制，如需酌情放行，请在工坊把对应项改为计分项或意见项。`,
      );
    }

    let itemType: ImportKind;
    if (
      explicitTypeCell.includes('TEXT') ||
      /^(文本|定性|意见)$/.test(scoreCellText) ||
      (!hasExplicitNumericScore &&
        !isVeto &&
        !hasThresholdScoreLabel &&
        itemHasText &&
        !itemHasOperator)
    ) {
      itemType = 'TEXT';
    } else if (
      explicitTypeCell.includes('THRESHOLD') ||
      hasThresholdScoreLabel ||
      (!hasExplicitNumericScore &&
        (itemHasOperator ||
          (itemHasPercent &&
            !/权重|占比/.test(fullText) &&
            row.signals.detectedTargetValue !== undefined)))
    ) {
      itemType = 'THRESHOLD';
    } else if (
      explicitTypeCell.includes('PASS_FAIL') ||
      (!hasExplicitNumericScore && (isVeto || itemHasPassFail))
    ) {
      itemType = 'PASS_FAIL';
    } else {
      itemType = 'SCORE';
    }

    let dimEntry = dimensionsMap.get(dimTitle);
    if (!dimEntry) {
      dimCounter += 1;
      dimEntry = {
        dimensionId: `dim_${dimCounter}`,
        title: dimTitle.slice(0, 100),
        items: [],
      };
      dimensionsMap.set(dimTitle, dimEntry);
    }

    const title = rawTitle.slice(0, 100);
    const buildStructuredSopLines = () => {
      const lines: string[] = [];
      if (contentCellText && contentCellText !== title)
        lines.push(`- **评审内容**：${contentCellText}`);
      if (criteriaCellText) lines.push(`- **评分标准**：${criteriaCellText}`);
      if (sourceCellText) lines.push(`- **数据来源**：${sourceCellText}`);
      if (vetoCellText) lines.push(`- **备注说明**：${vetoCellText}`);
      if (noteText) lines.push(`- **批注补充**：${noteText}`);
      if (lines.length === 0) lines.push(`- **原表描述**：${fullText}`);
      return lines.join('\n');
    };

    if (itemType === 'PASS_FAIL') {
      const voteRule: PassVoteRule =
        isVeto || /全票|全部|所有/.test(fullText)
          ? 'UNANIMOUS'
          : /过半|多数/.test(fullText)
            ? 'MAJORITY'
            : 'UNANIMOUS';
      dimEntry.items.push({
        itemId,
        title,
        categoryTag: isVeto ? 'SECURITY' : 'COMPLIANCE',
        sopAnchor: itemId,
        scoring: expertPassMethod(voteRule),
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'EXPERT_PASS',
        inferredRule: voteRule === 'UNANIMOUS' ? '主观通过项，全票通过' : '主观通过项，多数通过',
        reason: isVeto
          ? '检测到「一票否决/红线/终验不通过」关键词（含备注与批注上下文），设为全票通过的通过项：任一专家判不通过，本次评审即不通过。'
          : '检测到是非/合规判定表述，归类为主观通过项。',
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（通过项，${voteRule === 'UNANIMOUS' ? '全票' : '多数'}通过）\n${buildStructuredSopLines()}`,
      });
    } else if (itemType === 'THRESHOLD') {
      const detectedFromNote = detectThresholdFromText(vetoContextText);
      const detectedFromCriteria = detectThresholdFromText(criteriaCellText);
      const operator: CompareOperator =
        detectedFromNote.operator ??
        detectedFromCriteria.operator ??
        row.signals.detectedOperator ??
        '>=';
      const targetValue =
        detectedFromNote.targetValue ??
        detectedFromCriteria.targetValue ??
        row.signals.detectedTargetValue ??
        80;
      const unit =
        detectedFromNote.unit ??
        detectedFromCriteria.unit ??
        row.signals.detectedUnit ??
        (itemHasPercent || hasThresholdScoreLabel ? '%' : undefined);
      const cmp = compareText(operator, targetValue, unit);
      const compiled = objectiveThresholdMethod(operator, targetValue, unit);
      dimEntry.items.push({
        itemId,
        title,
        categoryTag: 'QUALITY',
        sopAnchor: itemId,
        scoring: compiled.scoring,
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'OBJECTIVE',
        inferredRule: `客观通过项：${compiled.rule}`,
        reason: hasThresholdScoreLabel
          ? `识别到「${scoreCellText}」与定量阈值约束（${cmp}），归类为客观通过项：业务管理员开评前录入应完成、已完成个数，按公式判定。`
          : `检测到定量比较或百分比阈值（${cmp}），归类为客观通过项：业务管理员开评前录入应完成、已完成个数，按公式判定。`,
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（客观通过项：${cmp}）\n${buildStructuredSopLines()}`,
      });
    } else if (itemType === 'TEXT') {
      dimEntry.items.push({
        itemId,
        title,
        categoryTag: 'COMMENT',
        sopAnchor: itemId,
        scoring: { method: 'EXPERT_COMMENT' },
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'EXPERT_COMMENT',
        inferredRule: '主观意见项，收集文字意见',
        reason: '检测到定性意见/风险建议关键词，归类为意见项。',
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（意见项）\n${buildStructuredSopLines()}`,
      });
    } else {
      // 计分项
      let detectedMax = 10;
      const scoreColNumMatch = scoreCellText.match(/(\d+(?:\.\d+)?)/);
      const explicitSubScale = fullText.match(/(\d+(?:\.\d+)?)\s*分制?/);
      if (scoreColNumMatch && !scoreCellText.includes('%')) {
        detectedMax = Number(scoreColNumMatch[1]);
      } else if (explicitSubScale) {
        detectedMax = Number(explicitSubScale[1]);
      } else {
        const candidates = row.signals.detectedNumericValues.filter((n) => n > 0 && n <= 100);
        if (candidates.length > 0) {
          detectedMax = candidates[0];
        }
      }

      // 3.0 不设权重：原表写「权重 30%、10 分制」的，把权重百分比直接作为该项满分。
      const weightMatch = fullText.match(
        /权重[^\d]*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%[^%]*权重/,
      );
      if (weightMatch && explicitSubScale) {
        const wPct = Number(weightMatch[1] ?? weightMatch[2]);
        if (wPct > 0 && wPct <= 100) {
          detectedMax = roundToHalf(wPct);
          hasWeightColumnOrSignal = true;
        }
      }

      const maxScore = roundToHalf(Math.min(100, Math.max(1, detectedMax)));
      const bonus = /附加题|附加分|加分项|加分/.test(title);
      dimEntry.items.push({
        itemId,
        title,
        categoryTag: 'SCORE',
        sopAnchor: itemId,
        ...(bonus ? { bonus: true } : {}),
        scoring: expertScoreMethod(maxScore, bonus ? 0 : 0.8),
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'EXPERT_SCORE',
        inferredRule: `主观计分项，满分 ${maxScore}${bonus ? '（加分项）' : ''}`,
        reason: bonus
          ? `标题含「加分/附加」，设为加分项：得分加进总分，满分 ${maxScore} 不计入总满分。`
          : weightMatch
            ? `识别到权重与分值标识；3.0 不设权重，按权重百分比把满分定为 ${maxScore} 分。`
            : `从分值列提取满分 ${maxScore} 分，主观得分取各专家打分的平均。`,
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（满分 ${maxScore} 分${bonus ? '，加分项' : ''}）\n${buildStructuredSopLines()}`,
      });

      // 打分项备注里同时带有否决条款时，另拆出一个全票通过的通过项，分数与否决两条都生效。
      if (hasExplicitNumericScore && VETO_CLAUSE_RE.test(vetoContextText)) {
        const vetoItemId = `${itemId}_veto`;
        const vetoTitle = `${title}（否决核查）`.slice(0, 100);
        dimEntry.items.push({
          itemId: vetoItemId,
          title: vetoTitle,
          categoryTag: 'COMPLIANCE',
          sopAnchor: vetoItemId,
          scoring: expertPassMethod('UNANIMOUS'),
        });
        aiInferences.push({
          itemId: vetoItemId,
          title: vetoTitle,
          inferredType: 'EXPERT_PASS',
          inferredRule: '主观通过项，全票通过',
          reason: `该打分项备注包含否决条款（「${vetoContextText}」），已拆出伴随的通过项，同时保留原 ${maxScore} 分的计分项。`,
        });
        sopEntries.push({
          itemId: vetoItemId,
          title: vetoTitle,
          details: `### ${vetoTitle}（通过项，全票通过）\n- **否决触发条件**：${vetoContextText}\n- **说明**：由打分项「${title}」（满分 ${maxScore} 分）备注自动拆分，缺少必备材料等情况判不通过即本次评审不通过。`,
        });
      }
    }
  }

  let dimensions: HybridRubricDimensionDTO[] = Array.from(dimensionsMap.values()).map((d) => ({
    dimensionId: d.dimensionId,
    title: d.title,
    maxScore: dimensionScoreSum(d.items),
    items: d.items,
  }));

  if (dimensions.length === 0) {
    warnings.push('未能从表格正文提取有效评估行，已生成默认评分体系骨架供人工补充。');
    dimensions = [
      {
        dimensionId: 'dim_default',
        title: nameHint?.trim() || '一、默认评审维度',
        maxScore: 100,
        items: [
          {
            itemId: 'item_01',
            title: '方案技术架构与可行性',
            categoryTag: 'ARCHITECTURE',
            sopAnchor: 'item_01',
            scoring: expertScoreMethod(60),
          },
          {
            itemId: 'item_02',
            title: '实施计划与风险可控性',
            categoryTag: 'DELIVERY',
            sopAnchor: 'item_02',
            scoring: expertScoreMethod(40),
          },
          {
            itemId: 'item_03',
            title: '安全与合规红线检查',
            categoryTag: 'SECURITY',
            sopAnchor: 'item_03',
            scoring: expertPassMethod('UNANIMOUS'),
          },
        ],
      },
    ];
  }

  const allItems = dimensions.flatMap((d) => d.items);
  const hasScoreItems = allItems.some((it) => itemMaxScore(it) !== undefined);
  const hasPassItems = allItems.some(
    (it) =>
      it.scoring.method === 'EXPERT_PASS' ||
      (it.scoring.method === 'OBJECTIVE' && it.scoring.kind === 'PASS_FAIL'),
  );
  // 总满分 = 非加分计分项满分直接相加；及格线先按总满分的 80% 预设，请按原表核对。
  const maxScoreSum = dimensions.reduce((acc, d) => acc + (dimensionScoreSum(d.items) ?? 0), 0);
  const passScore = maxScoreSum > 0 ? Math.round(maxScoreSum * 0.8 * 2) / 2 : undefined;

  if (passScore !== undefined) {
    warnings.push(
      `总满分为 ${maxScoreSum} 分（各计分项满分直接相加，不折算），及格线已按 80% 预设为 ${passScore} 分，请按原表核对。`,
    );
  }
  if (hasWeightColumnOrSignal) {
    warnings.push('原表含权重或占比：3.0 不设权重，已把权重百分比作为对应项的满分，请逐项核对。');
  }
  if (allItems.some((it) => it.scoring.method === 'OBJECTIVE')) {
    warnings.push(
      '含客观项：每次评审由业务管理员在开评前录入应完成、已完成个数（不适用的填「/」），按公式算出结果；请逐项核对客观项公式是否符合原表。',
    );
  }
  if (extracted.totalNotesCount > 0) {
    warnings.push(
      `已识别并提取 ${extracted.totalNotesCount} 条单元格批注合并至对应条目与 SOP 说明。`,
    );
  }

  let sopMarkdown = '';
  for (const s of sopEntries) {
    sopMarkdown = upsertSopAnchor(sopMarkdown, s.itemId, s.details);
  }
  if (!sopMarkdown) {
    sopMarkdown = upsertSopAnchor(
      '',
      'item_01',
      '### 默认评分细则\n- 请核对各项分值与通过条件后保存发布。',
    );
  }

  const baseSummaryNote =
    hasScoreItems && hasPassItems
      ? '所有通过项均通过，且总分达到及格线方可通过。'
      : hasPassItems
        ? '所有通过项均通过方可通过。'
        : '总分达到及格线方可通过。';

  const customSummaryNote = detectedCustomNoteSnippet
    ? `${baseSummaryNote} 补充说明：${detectedCustomNoteSnippet}`
    : baseSummaryNote;

  const candidate: HybridRubricSchemaDTO = {
    schemaVersion: '3.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      ...(passScore !== undefined ? { passScore } : {}),
      customSummaryNote,
    },
    defaultRetryPolicy: {
      allowRetry: true,
      maxAttempts: 2,
      attemptScoreCaps: hasScoreItems ? [100, 90] : [],
    },
    dimensions,
  };

  const validated = HybridRubricSchema.safeParse(candidate);
  if (validated.valid && validated.data) {
    return {
      schemaJson: validated.data,
      sopMarkdown,
      aiInferences,
      warnings: [...warnings, ...validated.warnings],
    };
  }

  warnings.push(...validated.errors);
  return {
    schemaJson: candidate,
    sopMarkdown,
    aiInferences,
    warnings,
  };
}

export function createHybridRubricCopilotTools(): RegisteredTool[] {
  const compileHybridRubric: RegisteredTool = {
    name: 'compile_hybrid_rubric',
    description: '冷启动生成或替换完整评分体系（3.0）、SOP 说明及 AI 推断注解',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      schemaJson: z.record(z.string(), z.unknown()),
      sopMarkdown: z.string().default(''),
      aiInferences: z
        .array(
          z.object({
            itemId: z.string(),
            title: z.string(),
            inferredType: z.enum(['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE']),
            inferredRule: z.string(),
            reason: z.string(),
          }),
        )
        .default([]),
      warnings: z.array(z.string()).default([]),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.schemaJson = params.schemaJson as unknown as HybridRubricSchemaDTO;
      if (params.sopMarkdown) draft.sopMarkdown = params.sopMarkdown;
      draft.aiInferences = params.aiInferences;
      draft.warnings = params.warnings;
      return { ok: true, dimensionCount: draft.schemaJson.dimensions?.length ?? 0 };
    },
  };

  const upsertDimension: RegisteredTool = {
    name: 'upsert_dimension',
    description: '新增或更新一级评分维度（dimensionId, title, maxScore?）',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      title: z.string().min(1),
      maxScore: z.number().nonnegative().optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const existing = draft.schemaJson.dimensions.find(
        (d) => d.dimensionId === params.dimensionId,
      );
      if (existing) {
        existing.title = params.title;
        if (params.maxScore !== undefined) existing.maxScore = params.maxScore;
      } else {
        draft.schemaJson.dimensions.push({
          dimensionId: params.dimensionId,
          title: params.title,
          maxScore: params.maxScore,
          items: [],
        });
      }
      return { ok: true, dimensionId: params.dimensionId };
    },
  };

  const upsertItem: RegisteredTool = {
    name: 'upsert_item',
    description:
      '新增或更新评估项（3.0）：method 取 EXPERT_SCORE 主观计分 / EXPERT_PASS 主观通过 / EXPERT_COMMENT 主观意见 / OBJECTIVE 客观；客观项按「应完成 / 已完成」个数录入，用公式范本 template 或自定义 formula（只能引用应完成、已完成、完成率，计分项另可用满分）',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      itemId: z.string().regex(/^[a-z0-9_]+$/),
      title: z.string().min(1),
      method: z.enum(['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE']),
      categoryTag: z.string().optional(),
      bonus: z.boolean().optional(),
      maxScore: z.number().positive().optional(),
      requireCommentBelowRatio: z.number().min(0).max(1).optional(),
      voteRule: z.enum(['UNANIMOUS', 'MAJORITY']).optional(),
      majorityRatio: z.number().positive().max(1).optional(),
      objectiveKind: z.enum(['SCORE', 'PASS_FAIL']).optional(),
      template: z
        .object({
          kind: z.enum(OBJECTIVE_TEMPLATE_KINDS),
          params: z.record(z.string(), z.unknown()),
        })
        .optional(),
      formula: z.string().min(1).optional(),
      unit: z.string().max(10).optional(),
      allowNotApplicable: z.boolean().optional(),
      notApplicableScore: z.number().min(0).optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const dim = draft.schemaJson.dimensions.find((d) => d.dimensionId === params.dimensionId);
      if (!dim) {
        return { error: `维度 ${params.dimensionId} 不存在` };
      }

      let scoring: ScoringMethodDTO;
      switch (params.method) {
        case 'EXPERT_SCORE':
          if (!params.maxScore) return { error: '主观计分项需要 maxScore' };
          scoring = expertScoreMethod(params.maxScore, params.requireCommentBelowRatio ?? 0.8);
          break;
        case 'EXPERT_PASS':
          scoring = expertPassMethod(params.voteRule ?? 'UNANIMOUS', params.majorityRatio);
          break;
        case 'EXPERT_COMMENT':
          scoring = { method: 'EXPERT_COMMENT' };
          break;
        default: {
          if (!params.template && !params.formula) {
            return { error: '客观项需要公式范本 template（kind 与 params）或自定义公式 formula' };
          }
          const kind = params.objectiveKind ?? 'PASS_FAIL';
          if (kind === 'SCORE' && !params.maxScore) {
            return { error: '客观计分项需要 maxScore' };
          }
          try {
            const formula = params.template
              ? templateToFormula(
                  params.template.kind as FormulaTemplateKind,
                  params.template.params,
                  kind === 'SCORE' ? params.maxScore : undefined,
                ).formula
              : params.formula!;
            scoring = {
              method: 'OBJECTIVE',
              kind,
              ...(kind === 'SCORE' ? { maxScore: params.maxScore } : {}),
              ...(params.unit ? { unit: params.unit } : {}),
              ...(params.allowNotApplicable ? { allowNotApplicable: true } : {}),
              ...(params.allowNotApplicable &&
              kind === 'SCORE' &&
              params.notApplicableScore !== undefined
                ? { notApplicableScore: params.notApplicableScore }
                : {}),
              formula,
              ...(params.template
                ? {
                    template: {
                      kind: params.template.kind as FormulaTemplateKind,
                      params: params.template.params,
                    },
                  }
                : {}),
            };
          } catch (err) {
            if (err instanceof FormulaError) return { error: err.message };
            throw err;
          }
        }
      }

      const isScoreItem =
        scoring.method === 'EXPERT_SCORE' ||
        (scoring.method === 'OBJECTIVE' && scoring.kind === 'SCORE');
      const nextItem: HybridRubricItemDTO = {
        itemId: params.itemId,
        title: params.title,
        categoryTag: params.categoryTag,
        sopAnchor: params.itemId,
        ...(params.bonus && isScoreItem ? { bonus: true } : {}),
        scoring,
      };

      const idx = dim.items.findIndex((it) => it.itemId === params.itemId);
      if (idx >= 0) {
        dim.items[idx] = nextItem;
      } else {
        dim.items.push(nextItem);
      }
      dim.maxScore = dimensionScoreSum(dim.items);

      return { ok: true, itemId: params.itemId };
    },
  };

  const removeItem: RegisteredTool = {
    name: 'remove_item',
    description: '移除指定评估项并清理 SOP 锚点',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      itemId: z.string().min(1),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      for (const dim of draft.schemaJson.dimensions) {
        dim.items = dim.items.filter((it) => it.itemId !== params.itemId);
        dim.maxScore = dimensionScoreSum(dim.items);
      }
      draft.schemaJson.dimensions = draft.schemaJson.dimensions.filter((d) => d.items.length > 0);
      draft.sopMarkdown = removeSopAnchor(draft.sopMarkdown, params.itemId);
      return { ok: true, removed: params.itemId };
    },
  };

  const setVerdictAndRetryRule: RegisteredTool = {
    name: 'set_verdict_and_retry_rule',
    description:
      '配置及格线（passScore，null 表示不设）、判定说明与再评策略（轮次总分上限），并立即执行一次确定性试算模拟',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      passScore: z.number().positive().nullable().optional(),
      customSummaryNote: z.string().optional(),
      allowRetry: z.boolean().optional(),
      maxAttempts: z.number().int().min(1).max(20).nullable().optional(),
      attemptScoreCaps: z.array(z.number().positive()).optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const nextRule = { ...draft.schemaJson.verdictRule };
      if (params.passScore === null) delete nextRule.passScore;
      else if (params.passScore !== undefined) nextRule.passScore = params.passScore;
      if (params.customSummaryNote !== undefined) {
        nextRule.customSummaryNote = params.customSummaryNote;
      }
      draft.schemaJson.verdictRule = nextRule;
      draft.schemaJson.defaultRetryPolicy = {
        ...draft.schemaJson.defaultRetryPolicy,
        ...(params.allowRetry !== undefined ? { allowRetry: params.allowRetry } : {}),
        ...(params.maxAttempts !== undefined ? { maxAttempts: params.maxAttempts } : {}),
        ...(params.attemptScoreCaps !== undefined
          ? { attemptScoreCaps: params.attemptScoreCaps }
          : {}),
      };

      const check = HybridRubricSchema.safeParse(draft.schemaJson);
      const samples = check.valid && check.data ? simulateRubricVerdict(check.data) : [];
      return {
        ok: true,
        verdictRule: draft.schemaJson.verdictRule,
        defaultRetryPolicy: draft.schemaJson.defaultRetryPolicy,
        sampleCount: samples.length,
      };
    },
  };

  const updateSopSection: RegisteredTool = {
    name: 'update_sop_section',
    description: '补充或修改某个评估项的 SOP 评审细则说明',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      itemId: z.string().min(1),
      markdownContent: z.string().min(1),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.sopMarkdown = upsertSopAnchor(draft.sopMarkdown, params.itemId, params.markdownContent);
      return { ok: true, itemId: params.itemId };
    },
  };

  return [
    compileHybridRubric,
    upsertDimension,
    upsertItem,
    removeItem,
    setVerdictAndRetryRule,
    updateSopSection,
  ];
}

function createExcelCompileMockResponder(
  preCompiled: ReturnType<typeof compileExcelHeuristically>,
): MockModelResponder {
  return async (messages) => {
    const alreadyCalledTools = messages.some((m) => m.role === 'tool');
    if (alreadyCalledTools) {
      return {
        content: `已完成 Excel 评分表编译，共生成 ${preCompiled.schemaJson.dimensions.length} 个维度、${preCompiled.aiInferences.length} 条评估项推断（含计分方式与客观项公式），请核对草稿后发布。`,
        toolCalls: [],
      };
    }

    return {
      content: '',
      toolCalls: [
        {
          id: 'call_compile_excel',
          name: 'compile_hybrid_rubric',
          argumentsJson: JSON.stringify(preCompiled),
        },
      ],
    };
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMentionedItems(
  draft: HybridCopilotDraftPayload,
  text: string,
): Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> {
  const hits: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> = [];
  for (const dim of draft.schemaJson.dimensions) {
    for (const item of dim.items) {
      if (item.title && text.includes(item.title)) {
        hits.push({ dim, item });
      }
    }
  }
  // Prefer longer titles first so "客户试运行（一票否决核查）" isn't shadowed by "客户试运行"
  return hits.sort((a, b) => b.item.title.length - a.item.title.length);
}

function findMentionedDimensions(
  draft: HybridCopilotDraftPayload,
  text: string,
): HybridRubricDimensionDTO[] {
  return draft.schemaJson.dimensions.filter((d) => d.title && text.includes(d.title));
}

function extractQuotedName(text: string): string | null {
  const m = text.match(/[「“"‘'《]([^」”"’'》]{2,40})[」”"’'》]/);
  return m ? m[1].trim() : null;
}

const copilotChatMockResponder: MockModelResponder = async (messages, _tools, ctx) => {
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const alreadyCalledTools = messages.some((m) => m.role === 'tool');
  const draft = getDraft(ctx);

  if (alreadyCalledTools && !lastUserMsg.includes('确定性校验未通过')) {
    return {
      content: `已根据要求更新评分体系草稿并通过结构校验，可在右侧编辑器继续微调或试算后发布。`,
      toolCalls: [],
    };
  }

  const mentionedItems = findMentionedItems(draft, lastUserMsg);
  const mentionedDims = findMentionedDimensions(draft, lastUserMsg);

  // Case 1: Remove named item(s)
  if (/删除|移除|去掉/.test(lastUserMsg) && mentionedItems.length > 0) {
    return {
      content: '',
      toolCalls: mentionedItems.map((hit, idx) => ({
        id: `call_remove_${idx}`,
        name: 'remove_item',
        argumentsJson: JSON.stringify({ itemId: hit.item.itemId }),
      })),
    };
  }

  // Case 2: 修改主观计分项满分（一句话可改多项）
  const isExpertScore = (it: HybridRubricItemDTO) => it.scoring.method === 'EXPERT_SCORE';
  if (
    mentionedItems.some((h) => isExpertScore(h.item)) &&
    /(改为|改成|调整为|调为|设为|满分|分值)/.test(lastUserMsg)
  ) {
    const scoreUpdates: Array<{ id: string; name: string; argumentsJson: string }> = [];
    for (const hit of mentionedItems) {
      if (hit.item.scoring.method !== 'EXPERT_SCORE') continue;
      const re = new RegExp(
        `${escapeRegex(hit.item.title)}[^，。；;\n]{0,16}?(?:改为|改成|调整为|调为|设为|满分[为是]?|分值[为是]?)\\s*(\\d+(?:\\.\\d+)?)\\s*分?`,
      );
      const match = lastUserMsg.match(re);
      if (match) {
        const nextMax = roundToHalf(Number(match[1]));
        scoreUpdates.push({
          id: `call_score_${scoreUpdates.length}`,
          name: 'upsert_item',
          argumentsJson: JSON.stringify({
            dimensionId: hit.dim.dimensionId,
            itemId: hit.item.itemId,
            title: hit.item.title,
            method: 'EXPERT_SCORE',
            categoryTag: hit.item.categoryTag,
            bonus: hit.item.bonus ?? false,
            maxScore: nextMax,
            requireCommentBelowRatio: hit.item.scoring.requireCommentBelowRatio ?? 0.8,
          }),
        });
      }
    }
    if (scoreUpdates.length > 0) {
      return { content: '', toolCalls: scoreUpdates };
    }
  }

  // Case 3: 修改客观达标项（完成率达标 / 个数达标）的阈值（点名的项、点名的维度，或全部）
  const isCompareItem = (it: HybridRubricItemDTO) =>
    it.scoring.method === 'OBJECTIVE' &&
    (it.scoring.template?.kind === 'RATE_PASS' || it.scoring.template?.kind === 'COUNT_PASS');
  const isUpdatingExistingThreshold =
    !/(新增|添加|增加|补充)/.test(lastUserMsg) &&
    /(阈值|完成率|达标率|覆盖率|不低于|不高于|>=|<=|%)/.test(lastUserMsg) &&
    /(改为|改成|调整为|调为|设为|提高到|降为|降低到)/.test(lastUserMsg);
  if (isUpdatingExistingThreshold) {
    const targetThresholds: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> =
      [];
    const namedThresholds = mentionedItems.filter((h) => isCompareItem(h.item));
    if (namedThresholds.length > 0) {
      targetThresholds.push(...namedThresholds);
    } else if (mentionedDims.length > 0) {
      for (const d of mentionedDims) {
        for (const it of d.items) {
          if (isCompareItem(it)) targetThresholds.push({ dim: d, item: it });
        }
      }
    } else if (/所有|全部|统一/.test(lastUserMsg)) {
      for (const d of draft.schemaJson.dimensions) {
        for (const it of d.items) {
          if (isCompareItem(it)) targetThresholds.push({ dim: d, item: it });
        }
      }
    }

    if (targetThresholds.length > 0) {
      const detected = detectThresholdFromText(lastUserMsg);
      const valMatch = lastUserMsg.match(
        /(?:改为|改成|调整为|调为|设为|提高到|降为|降低到)\s*(?:>=|<=|≥|≤|不低于|不高于)?\s*(\d+(?:\.\d+)?)\s*(%|ms|s|次|个)?/,
      );
      const nextValue = valMatch ? Number(valMatch[1]) : detected.targetValue;
      if (nextValue !== undefined) {
        return {
          content: '',
          toolCalls: targetThresholds.map((hit, idx) => {
            const scoring = hit.item.scoring.method === 'OBJECTIVE' ? hit.item.scoring : undefined;
            const isRate = scoring?.template?.kind === 'RATE_PASS';
            return {
              id: `call_thr_upd_${idx}`,
              name: 'upsert_item',
              argumentsJson: JSON.stringify({
                dimensionId: hit.dim.dimensionId,
                itemId: hit.item.itemId,
                title: hit.item.title,
                method: 'OBJECTIVE',
                objectiveKind: 'PASS_FAIL',
                categoryTag: hit.item.categoryTag,
                ...(scoring?.unit ? { unit: scoring.unit } : {}),
                ...(scoring?.allowNotApplicable ? { allowNotApplicable: true } : {}),
                template: isRate
                  ? { kind: 'RATE_PASS', params: { minRate: nextValue } }
                  : { kind: 'COUNT_PASS', params: { minCount: Math.round(nextValue) } },
              }),
            };
          }),
        };
      }
    }
  }

  // Case 4: 修改主观通过项的判定规则（全票 / 多数）
  const isUpdatingVoteRule =
    !/(新增|添加|增加|补充)/.test(lastUserMsg) &&
    (mentionedItems.length > 0 || mentionedDims.length > 0) &&
    /(多数通过|过半通过|全票通过)/.test(lastUserMsg);
  if (isUpdatingVoteRule) {
    const isExpertPass = (it: HybridRubricItemDTO) => it.scoring.method === 'EXPERT_PASS';
    const targets: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> =
      mentionedItems.length > 0
        ? mentionedItems.filter((h) => isExpertPass(h.item))
        : mentionedDims.flatMap((d) =>
            d.items.filter(isExpertPass).map((item) => ({ dim: d, item })),
          );
    if (targets.length > 0) {
      const voteRule: PassVoteRule = /多数通过|过半通过/.test(lastUserMsg)
        ? 'MAJORITY'
        : 'UNANIMOUS';
      return {
        content: '',
        toolCalls: targets.map((hit, idx) => ({
          id: `call_vote_upd_${idx}`,
          name: 'upsert_item',
          argumentsJson: JSON.stringify({
            dimensionId: hit.dim.dimensionId,
            itemId: hit.item.itemId,
            title: hit.item.title,
            method: 'EXPERT_PASS',
            categoryTag: hit.item.categoryTag,
            voteRule,
          }),
        })),
      };
    }
  }

  // Case 5: Adjust verdict rule or retry policy
  if (/合格线|及格线|封顶|上限|再评|重评|次数/.test(lastUserMsg)) {
    const passMatch = lastUserMsg.match(/(?:合格线|及格线)[^\d]*(\d+(?:\.\d+)?)/);
    const maxAttemptsMatch = lastUserMsg.match(/最多(?:允许|可|支持)?\s*(\d+)\s*次/);
    const allowRetry = /不允许再评|禁止再评|不可再评/.test(lastUserMsg)
      ? false
      : /允许再评|开启再评/.test(lastUserMsg)
        ? true
        : undefined;
    const secondCapMatch = lastUserMsg.match(/第[二2]次[^\d]*(\d+(?:\.\d+)?)/);
    const thirdCapMatch = lastUserMsg.match(/第[三3]次[^\d]*(\d+(?:\.\d+)?)/);

    const caps = [...(draft.schemaJson.defaultRetryPolicy.attemptScoreCaps ?? [100, 90])];
    if (secondCapMatch) {
      if (caps.length < 2) caps.push(Number(secondCapMatch[1]));
      else caps[1] = Number(secondCapMatch[1]);
    }
    if (thirdCapMatch) {
      while (caps.length < 2) caps.push(90);
      if (caps.length < 3) caps.push(Number(thirdCapMatch[1]));
      else caps[2] = Number(thirdCapMatch[1]);
    }

    return {
      content: '',
      toolCalls: [
        {
          id: 'call_set_verdict',
          name: 'set_verdict_and_retry_rule',
          argumentsJson: JSON.stringify({
            ...(passMatch ? { passScore: Number(passMatch[1]) } : {}),
            ...(allowRetry !== undefined ? { allowRetry } : {}),
            ...(maxAttemptsMatch ? { maxAttempts: Number(maxAttemptsMatch[1]) } : {}),
            ...(secondCapMatch || thirdCapMatch ? { attemptScoreCaps: caps } : {}),
          }),
        },
      ],
    };
  }

  // Case 6: 新增全票通过的主观通过项（原「一票否决」）
  if (/否决|红线|门禁|通过项/.test(lastUserMsg)) {
    const targetDim = mentionedDims[0] ?? draft.schemaJson.dimensions[0];
    const customTitle = extractQuotedName(lastUserMsg);
    if (targetDim) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_veto',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `veto_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '新增安全红线检查',
              method: 'EXPERT_PASS',
              voteRule: 'UNANIMOUS',
              categoryTag: 'SECURITY',
            }),
          },
        ],
      };
    }
  }

  // Case 7: 新增客观达标项（百分比按完成率，其余按个数）
  if (/阈值|覆盖率|完成率|达标|>=|<=/.test(lastUserMsg)) {
    const targetDim = mentionedDims[0] ?? draft.schemaJson.dimensions[0];
    const targetMatch = lastUserMsg.match(/(\d+(?:\.\d+)?)\s*(%|个|次|项|件|篇)?/);
    const customTitle = extractQuotedName(lastUserMsg);
    const threshold = objectiveThresholdMethod(
      /<=|不高于|小于等于/.test(lastUserMsg) ? '<=' : '>=',
      targetMatch ? Number(targetMatch[1]) : 80,
      targetMatch?.[2] || '%',
    );
    if (targetDim) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_threshold',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `thr_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '新增量化指标通过项',
              method: 'OBJECTIVE',
              objectiveKind: 'PASS_FAIL',
              categoryTag: 'QUALITY',
              ...(threshold.scoring.unit ? { unit: threshold.scoring.unit } : {}),
              ...(threshold.scoring.template
                ? { template: threshold.scoring.template }
                : { formula: threshold.scoring.formula }),
            }),
          },
        ],
      };
    }
  }

  // Case 8: Add TEXT or SCORE item
  if (/(新增|添加|增加)/.test(lastUserMsg) && /(文本|意见|评语|建议)/.test(lastUserMsg)) {
    const targetDim =
      mentionedDims[0] ?? draft.schemaJson.dimensions[draft.schemaJson.dimensions.length - 1];
    const customTitle = extractQuotedName(lastUserMsg);
    if (targetDim) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_text',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `txt_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '专家综合评审与整改意见',
              method: 'EXPERT_COMMENT',
              categoryTag: 'COMMENT',
            }),
          },
        ],
      };
    }
  }

  if (/(新增|添加|增加)/.test(lastUserMsg) && /(\d+(?:\.\d+)?)\s*分/.test(lastUserMsg)) {
    const targetDim =
      mentionedDims[0] ?? draft.schemaJson.dimensions[draft.schemaJson.dimensions.length - 1];
    const scoreMatch = lastUserMsg.match(/(\d+(?:\.\d+)?)\s*分/);
    const customTitle = extractQuotedName(lastUserMsg);
    if (targetDim && scoreMatch) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_score',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `scr_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '新增评分项',
              method: 'EXPERT_SCORE',
              categoryTag: 'SCORE',
              bonus: /加分|附加/.test(lastUserMsg),
              maxScore: roundToHalf(Number(scoreMatch[1])),
              requireCommentBelowRatio: 0.8,
            }),
          },
        ],
      };
    }
  }

  // Fallback SOP enrichment on mentioned item or first item
  const targetItem = mentionedItems[0]?.item ?? draft.schemaJson.dimensions[0]?.items[0];
  if (targetItem) {
    return {
      content: '',
      toolCalls: [
        {
          id: 'call_update_sop',
          name: 'update_sop_section',
          argumentsJson: JSON.stringify({
            itemId: targetItem.itemId,
            markdownContent: `### ${targetItem.title}\n- **AI 补充口径**：${lastUserMsg.slice(0, 120)}`,
          }),
        },
      ],
    };
  }

  return {
    content: '已完成结构检查，可在右侧直接微调或发起试算。',
    toolCalls: [],
  };
};

export async function compileExcelToRubric(params: {
  repos: Pick<RepositoryContext, 'admin' | 'traces'>;
  rubricId: string;
  traceId: string;
  actorId: string;
  fileName: string;
  extracted: ExcelExtractedMatrix;
  rubricName?: string;
}): Promise<{
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: AiInferenceEntry[];
  warnings: string[];
  degraded: boolean;
  traceRecordId: string | null;
}> {
  const preCompiled = compileExcelHeuristically(params.extracted, params.rubricName);
  const modelAvailable = await hasActiveModel(params.repos);

  if (!modelAvailable) {
    return {
      schemaJson: preCompiled.schemaJson,
      sopMarkdown: preCompiled.sopMarkdown,
      aiInferences: preCompiled.aiInferences,
      warnings: [
        '当前没有启用的模型，已自动降级使用确定性 Excel 解析器生成草稿（degraded=true）。',
        ...preCompiled.warnings,
      ],
      degraded: true,
      traceRecordId: null,
    };
  }

  const tools = createHybridRubricCopilotTools();
  const ctx: HarnessContext = {
    traceId: params.traceId,
    actorId: params.actorId,
    draftState: {
      schemaJson: structuredClone(preCompiled.schemaJson),
      sopMarkdown: preCompiled.sopMarkdown,
      aiInferences: preCompiled.aiInferences,
      warnings: preCompiled.warnings,
    },
  };

  const spec: AgentTaskSpec<
    { fileName: string; markdownSummary: string },
    HybridCopilotDraftPayload
  > = {
    agentType: 'RUBRIC_COPILOT',
    skillPackageId: params.rubricId,
    businessRefId: params.rubricId,
    maxSteps: 4,
    maxRepairRetries: 2,
    tools,
    async assembleContext(input) {
      return {
        systemPrompt: [
          '你是 foliover 评分规则编译器（RUBRIC_COPILOT）。',
          '请将上传的 Excel 评审表（含已展开合并单元格与批注上下文）编译为评分体系 3.0（schemaVersion="3.0"）。',
          '每个评估项用 scoring 对象表示计分方式：EXPERT_SCORE 主观计分（maxScore）、EXPERT_PASS 主观通过（voteRule 为 UNANIMOUS 全票或 MAJORITY 多数）、EXPERT_COMMENT 主观意见、OBJECTIVE 客观（kind 为 SCORE 或 PASS_FAIL；按「应完成 / 已完成」个数录入，公式只能引用应完成、已完成、完成率，计分项另可用满分；可设 unit、allowNotApplicable 与 notApplicableScore）。',
          '不设权重、不做归一化：总分为各计分项满分直接相加；加分项（附加题）标 bonus，满分不计入总满分；一票否决、门槛一律作为通过项；唯一的分数调整是 defaultRetryPolicy.attemptScoreCaps。',
          '请调用 compile_hybrid_rubric 工具一次性输出结构化结果与 aiInferences 解释说明。',
        ].join('\n'),
        messages: [
          {
            role: 'user',
            content: `文件名：${input.fileName}\n\n【Excel 展开内容】\n${input.markdownSummary.slice(0, 14000)}`,
          },
        ],
        inputSnapshot: {
          fileName: input.fileName,
          rowCount: params.extracted.rows.length,
          totalNotesCount: params.extracted.totalNotesCount,
        },
      };
    },
    async verifyOutput(_raw, c) {
      const draft = getDraft(c);
      const check = HybridRubricSchema.safeParse(draft.schemaJson);
      if (!check.valid || !check.data) {
        return { valid: false, errors: check.errors };
      }
      return {
        valid: true,
        data: {
          schemaJson: check.data,
          sopMarkdown: draft.sopMarkdown,
          aiInferences: draft.aiInferences,
          warnings: [...draft.warnings, ...check.warnings],
        },
        errors: [],
      };
    },
  };

  const res = await executeHarnessTask({
    repos: params.repos,
    spec,
    input: { fileName: params.fileName, markdownSummary: params.extracted.markdownSummary },
    ctx,
    mockResponder: createExcelCompileMockResponder(preCompiled),
  });

  if (res.status === 'SUCCEEDED' && res.output) {
    return {
      schemaJson: res.output.schemaJson,
      sopMarkdown: res.output.sopMarkdown,
      aiInferences: res.output.aiInferences,
      warnings: res.output.warnings,
      degraded: false,
      traceRecordId: res.traceRecordId,
    };
  }

  // Graceful fallback to deterministic heuristic result if live LLM gateway failed or exceeded repair retries
  return {
    schemaJson: preCompiled.schemaJson,
    sopMarkdown: preCompiled.sopMarkdown,
    aiInferences: preCompiled.aiInferences,
    warnings: [
      `AI 模型编译未通过校验或网关不可达（${res.errors.join('；') || '降级兜底'}），已回退确定性解析草稿（degraded=true）。`,
      ...preCompiled.warnings,
    ],
    degraded: true,
    traceRecordId: res.traceRecordId,
  };
}

export async function runHybridRubricCopilot(params: {
  repos: Pick<RepositoryContext, 'admin' | 'traces'>;
  rubricId: string;
  traceId: string;
  actorId: string;
  message: string;
  historyMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentSchemaJson: HybridRubricSchemaDTO;
  currentSopMarkdown: string;
  onStageProgress?: (stage: string, detail?: string) => void;
}) {
  const tools = createHybridRubricCopilotTools();
  const ctx: HarnessContext = {
    traceId: params.traceId,
    actorId: params.actorId,
    draftState: {
      schemaJson: structuredClone(params.currentSchemaJson),
      sopMarkdown: params.currentSopMarkdown,
      aiInferences: [],
      warnings: [],
    },
  };

  const spec: AgentTaskSpec<
    { message: string; history: Array<{ role: 'user' | 'assistant'; content: string }> },
    HybridCopilotDraftPayload
  > = {
    agentType: 'RUBRIC_COPILOT',
    skillPackageId: params.rubricId,
    businessRefId: params.rubricId,
    maxSteps: 6,
    maxRepairRetries: 2,
    tools,
    onStageProgress: params.onStageProgress,
    async assembleContext(input, c) {
      const draft = getDraft(c);
      const recentHistory: CoreMessage[] = input.history.slice(-12).map((h) => ({
        role: h.role,
        content: h.content,
      }));
      return {
        systemPrompt: [
          '你是 foliover 评分体系工坊 AI 助手（RUBRIC_COPILOT），评分体系为 3.0。',
          '请根据业务管理员的自然语言要求调用原子工具调整评估维度、评估项（主观计分/通过/意见，客观项用公式范本）、加分项、及格线与再评策略。',
          '3.0 不设权重与归一化，没有门禁/否决标记：任一通过项不通过即本次评审不通过。',
          `当前草稿 JSON：${JSON.stringify(draft.schemaJson)}`,
        ].join('\n'),
        messages: [...recentHistory, { role: 'user', content: input.message }],
        inputSnapshot: {
          message: input.message,
          historyLength: recentHistory.length,
        },
      };
    },
    async verifyOutput(_raw, c) {
      const draft = getDraft(c);
      const check = HybridRubricSchema.safeParse(draft.schemaJson);
      if (!check.valid || !check.data) {
        return { valid: false, errors: check.errors };
      }
      return {
        valid: true,
        data: {
          schemaJson: check.data,
          sopMarkdown: draft.sopMarkdown,
          aiInferences: draft.aiInferences,
          warnings: check.warnings,
        },
        errors: [],
      };
    },
  };

  return executeHarnessTask({
    repos: params.repos,
    spec,
    input: {
      message: params.message,
      history: params.historyMessages ?? [],
    },
    ctx,
    mockResponder: copilotChatMockResponder,
  });
}
