import { z } from 'zod';
import type { V5RepositoryContext } from '../../domain/src/ports/v5-repositories.ts';
import type {
  ExcelExtractedMatrix,
  ExcelExtractedRow,
} from '../../infrastructure/src/doc-extract.ts';
import {
  HybridRubricSchema,
  removeSopAnchor,
  simulateRubricVerdict,
  upsertSopAnchor,
  type AggregationRule,
  type CompareOperator,
  type EvaluationMode,
  type HybridRubricDimensionDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type RubricItemType,
} from '../../rubric-core/src/index.ts';
import type { AgentTaskSpec, CoreMessage, HarnessContext, RegisteredTool } from './contracts.ts';
import { hasActiveAgentEndpoint } from './model-router.ts';
import { executeHarnessTask, type MockModelResponder } from './runner.ts';

export interface AiInferenceEntry {
  itemId: string;
  title: string;
  inferredType: RubricItemType;
  inferredRule: string;
  reason: string;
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
    const isGateExplicit = isVeto || /必过|门禁|红线/.test(vetoContextText || fullText);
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
        `检测到原表备注包含商务/酌情放行条款（「${vetoContextText.slice(0, 80)}」），已保留至 SOP 细则与判定备注中；如需将对应阈值项设为软提醒（非强制门禁），可在右侧工坊或对话中调整 isGate。`,
      );
    }

    let itemType: RubricItemType;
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
      const aggregationRule: AggregationRule =
        isVeto || /全票|全部|所有/.test(fullText)
          ? 'UNANIMOUS_PASS'
          : /过半|多数/.test(fullText)
            ? 'MAJORITY_PASS'
            : 'UNANIMOUS_PASS';
      dimEntry.items.push({
        itemId,
        title,
        itemType: 'PASS_FAIL',
        categoryTag: isVeto ? 'SECURITY' : 'COMPLIANCE',
        sopAnchor: itemId,
        isGate: true,
        isVeto,
        requireCommentWhenFailed: true,
        aggregationRule,
        majorityThresholdRatio: aggregationRule === 'MAJORITY_PASS' ? 0.5001 : undefined,
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'PASS_FAIL',
        inferredRule: aggregationRule,
        reason: isVeto
          ? '检测到「一票否决/红线/终验不通过」关键词（含备注与批注上下文），设为全票通过强制门禁。'
          : '检测到是非/合规判定表述，归类为 PASS_FAIL 门禁项。',
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（${isVeto ? '一票否决 / 全票通过' : '门禁核查'}）\n${buildStructuredSopLines()}`,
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
      const aggregationRule: AggregationRule = isVeto
        ? 'UNANIMOUS_PASS'
        : /过半|多数/.test(fullText)
          ? 'MAJORITY_PASS'
          : 'AVG_THEN_COMPARE';
      dimEntry.items.push({
        itemId,
        title,
        itemType: 'THRESHOLD',
        categoryTag: 'QUALITY',
        sopAnchor: itemId,
        isGate: true,
        isVeto,
        requireCommentWhenFailed: true,
        aggregationRule,
        majorityThresholdRatio: aggregationRule === 'MAJORITY_PASS' ? 0.5001 : undefined,
        operator,
        targetValue,
        unit,
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'THRESHOLD',
        inferredRule: `${operator} ${targetValue}${unit ?? ''} (${aggregationRule})`,
        reason: hasThresholdScoreLabel
          ? `识别到「${scoreCellText}」与定量阈值约束（${operator} ${targetValue}${unit ?? ''}），归类为 THRESHOLD 门禁项。`
          : '检测到定量比较算子或百分比阈值约束，推断为 THRESHOLD 阈值项。',
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（阈值 ${operator} ${targetValue}${unit ?? ''}）\n${buildStructuredSopLines()}`,
      });
    } else if (itemType === 'TEXT') {
      dimEntry.items.push({
        itemId,
        title,
        itemType: 'TEXT',
        categoryTag: 'COMMENT',
        sopAnchor: itemId,
        required: true,
        aggregationRule: 'COLLECT_COMMENTS',
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'TEXT',
        inferredRule: 'COLLECT_COMMENTS',
        reason: '检测到定性意见/风险建议关键词，归类为 TEXT 文本归集项。',
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（定性评审意见）\n${buildStructuredSopLines()}`,
      });
    } else {
      // SCORE item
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

      // If weight % + sub-scale (e.g. 权重 30%, 10分制) AND no direct score column numeric value, apply weighted contribution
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
      dimEntry.items.push({
        itemId,
        title,
        itemType: 'SCORE',
        categoryTag: 'SCORE',
        sopAnchor: itemId,
        isGate: isGateExplicit && false,
        aggregationRule: 'MEAN',
        maxScore,
        requireCommentBelowRatio: 0.8,
      });
      aiInferences.push({
        itemId,
        title,
        inferredType: 'SCORE',
        inferredRule: `MEAN (满分 ${maxScore})`,
        reason: weightMatch
          ? `识别到权重与分值标识，按权重折算满分 ${maxScore} 分（支持归一化）。`
          : `从分值列精确提取满分 ${maxScore} 分，采用专家算术平均 MEAN 聚合。`,
      });
      sopEntries.push({
        itemId,
        title,
        details: `### ${title}（满分 ${maxScore} 分）\n${buildStructuredSopLines()}`,
      });

      // Dual Score + Veto: if a numeric SCORE row ALSO carries an explicit veto clause in 备注/批注,
      // emit a companion PASS_FAIL veto gate so both quantitative scoring and mandatory one-vote veto are enforced!
      if (hasExplicitNumericScore && VETO_CLAUSE_RE.test(vetoContextText)) {
        const vetoItemId = `${itemId}_veto`;
        const vetoTitle = `${title}（一票否决核查）`.slice(0, 100);
        dimEntry.items.push({
          itemId: vetoItemId,
          title: vetoTitle,
          itemType: 'PASS_FAIL',
          categoryTag: 'COMPLIANCE',
          sopAnchor: vetoItemId,
          isGate: true,
          isVeto: true,
          requireCommentWhenFailed: true,
          aggregationRule: 'UNANIMOUS_PASS',
        });
        aiInferences.push({
          itemId: vetoItemId,
          title: vetoTitle,
          inferredType: 'PASS_FAIL',
          inferredRule: 'UNANIMOUS_PASS (一票否决)',
          reason: `该打分项备注包含强制否决条款（「${vetoContextText}」），已自动拆分出伴随一票否决门禁项，同时保留原 ${maxScore} 分数值打分。`,
        });
        sopEntries.push({
          itemId: vetoItemId,
          title: vetoTitle,
          details: `### ${vetoTitle}（一票否决 / 全票通过）\n- **否决触发条件**：${vetoContextText}\n- **说明**：由打分项「${title}」（满分 ${maxScore} 分）备注自动拆分，确保缺失必备材料时直接触发一票否决。`,
        });
      }
    }
  }

  let dimensions: HybridRubricDimensionDTO[] = Array.from(dimensionsMap.values()).map((d) => {
    const scoreSum = d.items
      .filter((it) => it.itemType === 'SCORE')
      .reduce((acc, it) => acc + (it.maxScore ?? 0), 0);
    return {
      dimensionId: d.dimensionId,
      title: d.title,
      maxScore: scoreSum > 0 ? Math.round(scoreSum * 100) / 100 : undefined,
      items: d.items,
    };
  });

  if (dimensions.length === 0) {
    warnings.push('未能从表格正文提取有效评估行，已生成默认混合评审骨架供人工补充。');
    dimensions = [
      {
        dimensionId: 'dim_default',
        title: nameHint?.trim() || '一、默认评审维度',
        maxScore: 100,
        items: [
          {
            itemId: 'item_01',
            title: '方案技术架构与可行性',
            itemType: 'SCORE',
            categoryTag: 'ARCHITECTURE',
            sopAnchor: 'item_01',
            aggregationRule: 'MEAN',
            maxScore: 60,
            requireCommentBelowRatio: 0.8,
          },
          {
            itemId: 'item_02',
            title: '实施计划与风险可控性',
            itemType: 'SCORE',
            categoryTag: 'DELIVERY',
            sopAnchor: 'item_02',
            aggregationRule: 'MEAN',
            maxScore: 40,
            requireCommentBelowRatio: 0.8,
          },
          {
            itemId: 'item_03',
            title: '安全与合规红线检查',
            itemType: 'PASS_FAIL',
            categoryTag: 'SECURITY',
            sopAnchor: 'item_03',
            isGate: true,
            isVeto: true,
            requireCommentWhenFailed: true,
            aggregationRule: 'UNANIMOUS_PASS',
          },
        ],
      },
    ];
  }

  const allItems = dimensions.flatMap((d) => d.items);
  const scoreItems = allItems.filter((it) => it.itemType === 'SCORE');
  const gateItems = allItems.filter(
    (it) => it.itemType === 'PASS_FAIL' || it.itemType === 'THRESHOLD',
  );
  const rawScoreSum = scoreItems.reduce((acc, it) => acc + (it.maxScore ?? 0), 0);

  const evaluationMode: EvaluationMode =
    scoreItems.length === 0 ? 'GATE_ONLY' : gateItems.length > 0 ? 'HYBRID' : 'SCORE_ONLY';

  const shouldNormalize =
    evaluationMode !== 'GATE_ONLY' &&
    rawScoreSum > 0 &&
    (Math.abs(rawScoreSum - 100) > 0.01 || hasWeightColumnOrSignal);

  const totalTargetScore = evaluationMode === 'GATE_ONLY' ? undefined : 100;
  const passScore =
    evaluationMode === 'GATE_ONLY'
      ? undefined
      : shouldNormalize
        ? 80
        : Math.round(rawScoreSum * 0.8 * 100) / 100;

  if (shouldNormalize && Math.abs(rawScoreSum - 100) > 0.01) {
    warnings.push(
      `各打分项原始满分合计为 ${rawScoreSum}，已自动开启 normalizeToTarget=true 折算至 100 分制（合格线 80 分）。`,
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
      '### 默认评分细则\n- 请核对各项分值与门禁条件后保存发布。',
    );
  }

  const baseSummaryNote =
    evaluationMode === 'HYBRID'
      ? '同时满足所有一票否决/阈值门禁，且折算总分达到合格线方可通过。'
      : evaluationMode === 'GATE_ONLY'
        ? '所有门禁与阈值项均需满足方可通过。'
        : '专家均分达到合格线方可通过。';

  const customSummaryNote = detectedCustomNoteSnippet
    ? `${baseSummaryNote} 补充说明：${detectedCustomNoteSnippet}`
    : baseSummaryNote;

  const candidate: HybridRubricSchemaDTO = {
    schemaVersion: '2.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      evaluationMode,
      requireAllGateItemsPass: true,
      totalTargetScore,
      passScore,
      normalizeToTarget: shouldNormalize,
      customSummaryNote,
    },
    defaultRetryPolicy: {
      allowRetry: true,
      maxAttempts: 2,
      attemptScoreCaps: evaluationMode === 'GATE_ONLY' ? [] : [100, 90],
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
    description: '冷启动生成或替换完整异构评分体系 HybridRubricSchemaDTO、SOP 说明及 AI 推断注解',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      schemaJson: z.record(z.string(), z.unknown()),
      sopMarkdown: z.string().default(''),
      aiInferences: z
        .array(
          z.object({
            itemId: z.string(),
            title: z.string(),
            inferredType: z.enum(['SCORE', 'PASS_FAIL', 'THRESHOLD', 'TEXT']),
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
    description: '新增或更新异构评估项（支持 SCORE / PASS_FAIL / THRESHOLD / TEXT）',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      dimensionId: z.string().min(1),
      itemId: z.string().regex(/^[a-z0-9_]+$/),
      title: z.string().min(1),
      itemType: z.enum(['SCORE', 'PASS_FAIL', 'THRESHOLD', 'TEXT']),
      aggregationRule: z.enum([
        'MEAN',
        'UNANIMOUS_PASS',
        'MAJORITY_PASS',
        'AVG_THEN_COMPARE',
        'COLLECT_COMMENTS',
      ]),
      categoryTag: z.string().optional(),
      isGate: z.boolean().optional(),
      isVeto: z.boolean().optional(),
      maxScore: z.number().positive().optional(),
      requireCommentBelowRatio: z.number().min(0).max(1).optional(),
      operator: z.enum(['>=', '>', '<=', '<', '==']).optional(),
      targetValue: z.number().optional(),
      unit: z.string().optional(),
      majorityThresholdRatio: z.number().positive().max(1).optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      const dim = draft.schemaJson.dimensions.find((d) => d.dimensionId === params.dimensionId);
      if (!dim) {
        return { error: `维度 ${params.dimensionId} 不存在` };
      }

      const nextItem: HybridRubricItemDTO = {
        itemId: params.itemId,
        title: params.title,
        itemType: params.itemType,
        aggregationRule: params.aggregationRule,
        categoryTag: params.categoryTag,
        sopAnchor: params.itemId,
        isGate: params.isGate ?? Boolean(params.isVeto),
        isVeto: params.isVeto ?? false,
        requireCommentWhenFailed: true,
        required: true,
        maxScore: params.itemType === 'SCORE' ? params.maxScore : undefined,
        requireCommentBelowRatio:
          params.itemType === 'SCORE' ? (params.requireCommentBelowRatio ?? 0.8) : undefined,
        operator: params.itemType === 'THRESHOLD' ? params.operator : undefined,
        targetValue: params.itemType === 'THRESHOLD' ? params.targetValue : undefined,
        unit: params.itemType === 'THRESHOLD' ? params.unit : undefined,
        majorityThresholdRatio: params.majorityThresholdRatio,
      };

      const idx = dim.items.findIndex((it) => it.itemId === params.itemId);
      if (idx >= 0) {
        dim.items[idx] = nextItem;
      } else {
        dim.items.push(nextItem);
      }

      const scoreSum = dim.items
        .filter((it) => it.itemType === 'SCORE')
        .reduce((acc, it) => acc + (it.maxScore ?? 0), 0);
      dim.maxScore = scoreSum > 0 ? Math.round(scoreSum * 100) / 100 : undefined;

      // Sync evaluationMode & score scale dynamically
      const allItems = draft.schemaJson.dimensions.flatMap((d) => d.items);
      const scoreItems = allItems.filter((it) => it.itemType === 'SCORE');
      const hasScore = scoreItems.length > 0;
      const hasGate = allItems.some(
        (it) => it.itemType === 'PASS_FAIL' || it.itemType === 'THRESHOLD',
      );
      if (hasScore && hasGate) draft.schemaJson.verdictRule.evaluationMode = 'HYBRID';
      else if (!hasScore && hasGate) draft.schemaJson.verdictRule.evaluationMode = 'GATE_ONLY';
      else if (hasScore && !hasGate) draft.schemaJson.verdictRule.evaluationMode = 'SCORE_ONLY';

      if (hasScore) {
        const totalRawScore = scoreItems.reduce((acc, it) => acc + (it.maxScore ?? 0), 0);
        if (!draft.schemaJson.verdictRule.totalTargetScore) {
          draft.schemaJson.verdictRule.totalTargetScore = 100;
        }
        if (!draft.schemaJson.verdictRule.passScore) {
          draft.schemaJson.verdictRule.passScore = 80;
        }
        if (
          !draft.schemaJson.verdictRule.normalizeToTarget &&
          draft.schemaJson.verdictRule.passScore > totalRawScore
        ) {
          draft.schemaJson.verdictRule.normalizeToTarget = true;
        }
      }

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
        const sum = dim.items
          .filter((it) => it.itemType === 'SCORE')
          .reduce((acc, it) => acc + (it.maxScore ?? 0), 0);
        dim.maxScore = sum > 0 ? Math.round(sum * 100) / 100 : undefined;
      }
      draft.schemaJson.dimensions = draft.schemaJson.dimensions.filter((d) => d.items.length > 0);
      draft.sopMarkdown = removeSopAnchor(draft.sopMarkdown, params.itemId);
      return { ok: true, removed: params.itemId };
    },
  };

  const setVerdictAndRetryRule: RegisteredTool = {
    name: 'set_verdict_and_retry_rule',
    description: '配置总体判定规则与再评策略，并立即执行一次确定性试算模拟',
    permissionLevel: 'DRAFT_WRITE',
    parameters: z.object({
      evaluationMode: z.enum(['SCORE_ONLY', 'HYBRID', 'GATE_ONLY']).optional(),
      requireAllGateItemsPass: z.boolean().optional(),
      totalTargetScore: z.number().positive().optional(),
      passScore: z.number().positive().optional(),
      normalizeToTarget: z.boolean().optional(),
      customSummaryNote: z.string().optional(),
      allowRetry: z.boolean().optional(),
      maxAttempts: z.number().int().min(1).max(20).nullable().optional(),
      attemptScoreCaps: z.array(z.number().positive()).optional(),
    }),
    async execute(params, ctx) {
      const draft = getDraft(ctx);
      draft.schemaJson.verdictRule = {
        ...draft.schemaJson.verdictRule,
        ...(params.evaluationMode !== undefined ? { evaluationMode: params.evaluationMode } : {}),
        ...(params.requireAllGateItemsPass !== undefined
          ? { requireAllGateItemsPass: params.requireAllGateItemsPass }
          : {}),
        ...(params.totalTargetScore !== undefined
          ? { totalTargetScore: params.totalTargetScore }
          : {}),
        ...(params.passScore !== undefined ? { passScore: params.passScore } : {}),
        ...(params.normalizeToTarget !== undefined
          ? { normalizeToTarget: params.normalizeToTarget }
          : {}),
        ...(params.customSummaryNote !== undefined
          ? { customSummaryNote: params.customSummaryNote }
          : {}),
      };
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
        content: `已完成 Excel 异构评分表智能编译，共生成 ${preCompiled.schemaJson.dimensions.length} 个维度、${preCompiled.aiInferences.length} 条评估项推断（含聚合规则与阈值解析），请核对草稿后发布。`,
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
      content: `已根据要求更新异构评分体系草稿并通过 HybridRubricSchema 校验，可在右侧编辑器继续微调或试算后发布。`,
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

  // Case 2: Modify maxScore of named SCORE item(s) (supports multiple items in one sentence)
  if (
    mentionedItems.some((h) => h.item.itemType === 'SCORE') &&
    /(改为|改成|调整为|调为|设为|满分|分值)/.test(lastUserMsg)
  ) {
    const scoreUpdates: Array<{ id: string; name: string; argumentsJson: string }> = [];
    for (const hit of mentionedItems) {
      if (hit.item.itemType !== 'SCORE') continue;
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
            itemType: 'SCORE',
            aggregationRule: hit.item.aggregationRule,
            categoryTag: hit.item.categoryTag,
            isGate: hit.item.isGate ?? false,
            isVeto: hit.item.isVeto ?? false,
            maxScore: nextMax,
            requireCommentBelowRatio: hit.item.requireCommentBelowRatio ?? 0.8,
          }),
        });
      }
    }
    if (scoreUpdates.length > 0) {
      return { content: '', toolCalls: scoreUpdates };
    }
  }

  // Case 3: Modify existing THRESHOLD target/operator (named item(s), named dimension, or all threshold items)
  const isUpdatingExistingThreshold =
    !/(新增|添加|增加|补充)/.test(lastUserMsg) &&
    /(阈值|完成率|达标率|覆盖率|不低于|不高于|>=|<=|%)/.test(lastUserMsg) &&
    /(改为|改成|调整为|调为|设为|提高到|降为|降低到)/.test(lastUserMsg);
  if (isUpdatingExistingThreshold) {
    const targetThresholds: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> =
      [];
    const namedThresholds = mentionedItems.filter((h) => h.item.itemType === 'THRESHOLD');
    if (namedThresholds.length > 0) {
      targetThresholds.push(...namedThresholds);
    } else if (mentionedDims.length > 0) {
      for (const d of mentionedDims) {
        for (const it of d.items) {
          if (it.itemType === 'THRESHOLD') targetThresholds.push({ dim: d, item: it });
        }
      }
    } else if (/所有|全部|统一/.test(lastUserMsg)) {
      for (const d of draft.schemaJson.dimensions) {
        for (const it of d.items) {
          if (it.itemType === 'THRESHOLD') targetThresholds.push({ dim: d, item: it });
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
        const explicitOp: CompareOperator | undefined = /(<=|≤|不高于|不超过|小于等于)/.test(
          lastUserMsg,
        )
          ? '<='
          : /(>=|≥|不低于|不少于|大于等于)/.test(lastUserMsg)
            ? '>='
            : undefined;
        return {
          content: '',
          toolCalls: targetThresholds.map((hit, idx) => ({
            id: `call_thr_upd_${idx}`,
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: hit.dim.dimensionId,
              itemId: hit.item.itemId,
              title: hit.item.title,
              itemType: 'THRESHOLD',
              aggregationRule: hit.item.aggregationRule,
              categoryTag: hit.item.categoryTag,
              isGate: hit.item.isGate ?? true,
              isVeto: hit.item.isVeto ?? false,
              operator: explicitOp ?? hit.item.operator ?? '>=',
              targetValue: nextValue,
              unit: valMatch?.[2] || detected.unit || hit.item.unit,
              majorityThresholdRatio: hit.item.majorityThresholdRatio,
            }),
          })),
        };
      }
    }
  }

  // Case 4: Modify gate / veto / aggregation rule on existing named item(s) or dimension
  const isUpdatingGateOrAgg =
    !/(新增|添加|增加|补充)/.test(lastUserMsg) &&
    (mentionedItems.length > 0 || mentionedDims.length > 0) &&
    /(非门禁|取消门禁|设为门禁|取消一票否决|取消否决|设为一票否决|多数通过|过半通过|全票通过|均值比较)/.test(
      lastUserMsg,
    );
  if (isUpdatingGateOrAgg) {
    const targets: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> =
      mentionedItems.length > 0
        ? mentionedItems.filter((h) => h.item.itemType !== 'TEXT')
        : mentionedDims.flatMap((d) =>
            d.items
              .filter((it) => it.itemType === 'PASS_FAIL' || it.itemType === 'THRESHOLD')
              .map((item) => ({ dim: d, item })),
          );

    if (targets.length > 0) {
      const disableGate = /非门禁|取消门禁|软提醒/.test(lastUserMsg);
      const enableGate = /设为门禁|开启门禁/.test(lastUserMsg);
      const disableVeto = /取消一票否决|取消否决|非否决/.test(lastUserMsg);
      const enableVeto = /设为一票否决|开启一票否决/.test(lastUserMsg);
      const toMajority = /多数通过|过半通过/.test(lastUserMsg);
      const toUnanimous = /全票通过/.test(lastUserMsg);
      const toAvgCompare = /均值比较/.test(lastUserMsg);

      return {
        content: '',
        toolCalls: targets.map((hit, idx) => {
          let nextAgg = hit.item.aggregationRule;
          if (hit.item.itemType === 'PASS_FAIL' || hit.item.itemType === 'THRESHOLD') {
            if (toMajority) nextAgg = 'MAJORITY_PASS';
            else if (toUnanimous) nextAgg = 'UNANIMOUS_PASS';
            else if (toAvgCompare && hit.item.itemType === 'THRESHOLD')
              nextAgg = 'AVG_THEN_COMPARE';
          }
          const nextIsVeto = disableVeto ? false : enableVeto ? true : (hit.item.isVeto ?? false);
          const nextIsGate = disableGate
            ? false
            : enableGate || nextIsVeto
              ? true
              : (hit.item.isGate ?? false);

          return {
            id: `call_gate_upd_${idx}`,
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: hit.dim.dimensionId,
              itemId: hit.item.itemId,
              title: hit.item.title,
              itemType: hit.item.itemType,
              aggregationRule: nextAgg,
              categoryTag: hit.item.categoryTag,
              isGate: nextIsGate,
              isVeto: nextIsVeto,
              maxScore: hit.item.maxScore,
              requireCommentBelowRatio: hit.item.requireCommentBelowRatio,
              operator: hit.item.operator,
              targetValue: hit.item.targetValue,
              unit: hit.item.unit,
              majorityThresholdRatio:
                nextAgg === 'MAJORITY_PASS'
                  ? (hit.item.majorityThresholdRatio ?? 0.5001)
                  : undefined,
            }),
          };
        }),
      };
    }
  }

  // Case 5: Adjust verdict rule or retry policy
  if (/合格线|封顶|再评|重评|次数|归一化|总分|所有门禁|全部门禁/.test(lastUserMsg)) {
    const passMatch = lastUserMsg.match(/合格线[^\d]*(\d+(?:\.\d+)?)/);
    const maxAttemptsMatch = lastUserMsg.match(/最多(?:允许|可|支持)?\s*(\d+)\s*次/);
    const allowRetry = /不允许再评|禁止再评|不可再评/.test(lastUserMsg)
      ? false
      : /允许再评|开启再评/.test(lastUserMsg)
        ? true
        : undefined;
    const secondCapMatch = lastUserMsg.match(/第[二2]次[^\d]*(\d+(?:\.\d+)?)/);
    const thirdCapMatch = lastUserMsg.match(/第[三3]次[^\d]*(\d+(?:\.\d+)?)/);
    const normalizeToTarget = /取消归一化|关闭归一化/.test(lastUserMsg)
      ? false
      : /归一化|折算/.test(lastUserMsg)
        ? true
        : undefined;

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
            ...(normalizeToTarget !== undefined
              ? { normalizeToTarget, totalTargetScore: 100 }
              : {}),
          }),
        },
      ],
    };
  }

  // Case 6: Add veto PASS_FAIL item
  if (/否决|红线|门禁/.test(lastUserMsg)) {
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
              title: customTitle || '新增安全红线一票否决检查',
              itemType: 'PASS_FAIL',
              aggregationRule: 'UNANIMOUS_PASS',
              categoryTag: 'SECURITY',
              isGate: true,
              isVeto: true,
            }),
          },
        ],
      };
    }
  }

  // Case 7: Add threshold item
  if (/阈值|覆盖率|耗时|>=|<=/.test(lastUserMsg)) {
    const targetDim = mentionedDims[0] ?? draft.schemaJson.dimensions[0];
    const targetMatch = lastUserMsg.match(/(\d+(?:\.\d+)?)\s*(%|ms|s)?/);
    const customTitle = extractQuotedName(lastUserMsg);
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
              title: customTitle || '新增量化指标阈值项',
              itemType: 'THRESHOLD',
              aggregationRule: 'AVG_THEN_COMPARE',
              categoryTag: 'QUALITY',
              isGate: true,
              operator: /<=|不高于|小于等于/.test(lastUserMsg) ? '<=' : '>=',
              targetValue: targetMatch ? Number(targetMatch[1]) : 80,
              unit: targetMatch?.[2] || '%',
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
              itemType: 'TEXT',
              aggregationRule: 'COLLECT_COMMENTS',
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
              itemType: 'SCORE',
              aggregationRule: 'MEAN',
              categoryTag: 'SCORE',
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
  repos: Pick<V5RepositoryContext, 'admin' | 'traces'>;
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
  const modelAvailable = await hasActiveAgentEndpoint(params.repos, 'RUBRIC_COPILOT', 'CHAT');

  if (!modelAvailable) {
    return {
      schemaJson: preCompiled.schemaJson,
      sopMarkdown: preCompiled.sopMarkdown,
      aiInferences: preCompiled.aiInferences,
      warnings: [
        '当前未配置活跃的 RUBRIC_COPILOT (CHAT) 模型端点，已自动降级使用确定性 Excel 解析器生成草稿（degraded=true）。',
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
    requiredCapability: 'CHAT',
    skillPackageId: params.rubricId,
    businessRefId: params.rubricId,
    maxSteps: 4,
    maxRepairRetries: 2,
    tools,
    async assembleContext(input) {
      return {
        systemPrompt: [
          '你是 foliover 异构评分规则编译器（RUBRIC_COPILOT）。',
          '请将上传的 Excel 评审表（含已展开合并单元格与批注上下文）编译为 HybridRubricSchemaDTO (schemaVersion="2.0")。',
          '必须识别 SCORE / PASS_FAIL / THRESHOLD / TEXT 四类评估项、isVeto 一票否决、比较算子与目标阈值、多专家聚合策略（MEAN/UNANIMOUS_PASS/MAJORITY_PASS/AVG_THEN_COMPARE/COLLECT_COMMENTS）及权重折算 normalizeToTarget。',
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
  repos: Pick<V5RepositoryContext, 'admin' | 'traces'>;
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
    requiredCapability: 'CHAT',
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
          '你是 foliover 异构评分体系工坊 AI 助手（RUBRIC_COPILOT）。',
          '请根据业务管理员的自然语言要求调用原子工具调整评估维度、异构评估项、门禁/一票否决、阈值规则、总体判定规则与再评策略。',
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
