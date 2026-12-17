import type { ExcelExtractedMatrix } from '../../../infrastructure/src/excel/rubric-types.ts';
import {
  HybridRubricSchema,
  itemMaxScore,
  upsertSopAnchor,
  type HybridRubricDimensionDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type PassVoteRule,
} from '../../../rubric-core/src/index.ts';
import type { AiInferenceEntry } from './draft.ts';
import { readRow, shouldSkipRow, type ImportKind, type RowFacts } from './excel-rows.ts';
import type { CompareOperator } from '../../../infrastructure/src/excel/rubric-types.ts';
import {
  VETO_CLAUSE_RE,
  detectThresholdFromText,
} from '../../../infrastructure/src/excel/rule-text.ts';
import {
  compareText,
  dimensionScoreSum,
  expertPassMethod,
  expertScoreMethod,
  objectiveThresholdMethod,
  roundToHalf,
} from './scoring-methods.ts';

export interface HeuristicCompileResult {
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  aiInferences: AiInferenceEntry[];
  warnings: string[];
}

interface SopEntry {
  itemId: string;
  title: string;
  details: string;
}

/** 一行编出的评估项：计分项备注带否决条款时，多一个伴随的通过项 */
interface CompiledRow {
  items: HybridRubricItemDTO[];
  inferences: AiInferenceEntry[];
  sops: SopEntry[];
  /** 计分项按权重百分比定了满分 */
  weightUsed: boolean;
}

/** SOP 细则：把原表的评审内容、评分标准、数据来源、备注与批注按条列出 */
function sopLines(f: RowFacts): string {
  const lines: string[] = [];
  if (f.contentCellText && f.contentCellText !== f.title)
    lines.push(`- **评审内容**：${f.contentCellText}`);
  if (f.criteriaCellText) lines.push(`- **评分标准**：${f.criteriaCellText}`);
  if (f.sourceCellText) lines.push(`- **数据来源**：${f.sourceCellText}`);
  if (f.vetoCellText) lines.push(`- **备注说明**：${f.vetoCellText}`);
  if (f.noteText) lines.push(`- **批注补充**：${f.noteText}`);
  if (lines.length === 0) lines.push(`- **原表描述**：${f.fullText}`);
  return lines.join('\n');
}

function compilePassItem(f: RowFacts, itemId: string): CompiledRow {
  const voteRule: PassVoteRule =
    f.isVeto || /全票|全部|所有/.test(f.fullText)
      ? 'UNANIMOUS'
      : /过半|多数/.test(f.fullText)
        ? 'MAJORITY'
        : 'UNANIMOUS';
  const { title } = f;
  return {
    items: [
      {
        itemId,
        title,
        categoryTag: f.isVeto ? 'SECURITY' : 'COMPLIANCE',
        sopAnchor: itemId,
        scoring: expertPassMethod(voteRule),
      },
    ],
    inferences: [
      {
        itemId,
        title,
        inferredType: 'EXPERT_PASS',
        inferredRule: voteRule === 'UNANIMOUS' ? '主观通过项，全票通过' : '主观通过项，多数通过',
        reason: f.isVeto
          ? '检测到「一票否决/红线/终验不通过」关键词（含备注与批注上下文），设为全票通过的通过项：任一专家判不通过，本次评审即不通过。'
          : '检测到是非/合规判定表述，归类为主观通过项。',
      },
    ],
    sops: [
      {
        itemId,
        title,
        details: `### ${title}（通过项，${voteRule === 'UNANIMOUS' ? '全票' : '多数'}通过）\n${sopLines(f)}`,
      },
    ],
    weightUsed: false,
  };
}

/** 阈值依次取备注、评分标准里的写法，再取解析器的信号；都没有时按 >= 80 起步 */
function compileThresholdItem(f: RowFacts, itemId: string): CompiledRow {
  const fromNote = detectThresholdFromText(f.vetoContextText);
  const fromCriteria = detectThresholdFromText(f.criteriaCellText);
  const operator: CompareOperator =
    fromNote.operator ?? fromCriteria.operator ?? f.signals.detectedOperator ?? '>=';
  const targetValue =
    fromNote.targetValue ?? fromCriteria.targetValue ?? f.signals.detectedTargetValue ?? 80;
  const unit =
    fromNote.unit ??
    fromCriteria.unit ??
    f.signals.detectedUnit ??
    (f.itemHasPercent || f.hasThresholdScoreLabel ? '%' : undefined);
  const cmp = compareText(operator, targetValue, unit);
  const compiled = objectiveThresholdMethod(operator, targetValue, unit);
  const { title } = f;
  return {
    items: [
      { itemId, title, categoryTag: 'QUALITY', sopAnchor: itemId, scoring: compiled.scoring },
    ],
    inferences: [
      {
        itemId,
        title,
        inferredType: 'OBJECTIVE',
        inferredRule: `客观通过项：${compiled.rule}`,
        reason: f.hasThresholdScoreLabel
          ? `识别到「${f.scoreCellText}」与定量阈值约束（${cmp}），归类为客观通过项：业务管理员开评前录入应完成、已完成个数，按公式判定。`
          : `检测到定量比较或百分比阈值（${cmp}），归类为客观通过项：业务管理员开评前录入应完成、已完成个数，按公式判定。`,
      },
    ],
    sops: [{ itemId, title, details: `### ${title}（客观通过项：${cmp}）\n${sopLines(f)}` }],
    weightUsed: false,
  };
}

function compileCommentItem(f: RowFacts, itemId: string): CompiledRow {
  const { title } = f;
  return {
    items: [
      {
        itemId,
        title,
        categoryTag: 'COMMENT',
        sopAnchor: itemId,
        scoring: { method: 'EXPERT_COMMENT' },
      },
    ],
    inferences: [
      {
        itemId,
        title,
        inferredType: 'EXPERT_COMMENT',
        inferredRule: '主观意见项，收集文字意见',
        reason: '检测到定性意见/风险建议关键词，归类为意见项。',
      },
    ],
    sops: [{ itemId, title, details: `### ${title}（意见项）\n${sopLines(f)}` }],
    weightUsed: false,
  };
}

/**
 * 计分项：满分依次取分值列、「N 分制」、行里第一个 0–100 的数，默认 10。
 * 3.0 不设权重：原表写「权重 30%、10 分制」的，把权重百分比直接作为该项满分。
 * 备注里同时带否决条款时，另拆出一个全票通过的通过项，分数与否决两条都生效。
 */
function compileScoreItem(f: RowFacts, itemId: string): CompiledRow {
  let detectedMax = 10;
  let weightUsed = false;
  const scoreColNumMatch = f.scoreCellText.match(/(\d+(?:\.\d+)?)/);
  const explicitSubScale = f.fullText.match(/(\d+(?:\.\d+)?)\s*分制?/);
  if (scoreColNumMatch && !f.scoreCellText.includes('%')) {
    detectedMax = Number(scoreColNumMatch[1]);
  } else if (explicitSubScale) {
    detectedMax = Number(explicitSubScale[1]);
  } else {
    const candidates = f.signals.detectedNumericValues.filter((n) => n > 0 && n <= 100);
    if (candidates.length > 0) {
      detectedMax = candidates[0];
    }
  }

  const weightMatch = f.fullText.match(
    /权重[^\d]*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%[^%]*权重/,
  );
  if (weightMatch && explicitSubScale) {
    const wPct = Number(weightMatch[1] ?? weightMatch[2]);
    if (wPct > 0 && wPct <= 100) {
      detectedMax = roundToHalf(wPct);
      weightUsed = true;
    }
  }

  const maxScore = roundToHalf(Math.min(100, Math.max(1, detectedMax)));
  const { title } = f;
  const bonus = /附加题|附加分|加分项|加分/.test(title);
  const out: CompiledRow = {
    items: [
      {
        itemId,
        title,
        categoryTag: 'SCORE',
        sopAnchor: itemId,
        ...(bonus ? { bonus: true } : {}),
        scoring: expertScoreMethod(maxScore, bonus ? 0 : 0.8),
      },
    ],
    inferences: [
      {
        itemId,
        title,
        inferredType: 'EXPERT_SCORE',
        inferredRule: `主观计分项，满分 ${maxScore}${bonus ? '（加分项）' : ''}`,
        reason: bonus
          ? `标题含「加分/附加」，设为加分项：得分加进总分，满分 ${maxScore} 不计入总满分。`
          : weightMatch
            ? `识别到权重与分值标识；3.0 不设权重，按权重百分比把满分定为 ${maxScore} 分。`
            : `从分值列提取满分 ${maxScore} 分，主观得分取各专家打分的平均。`,
      },
    ],
    sops: [
      {
        itemId,
        title,
        details: `### ${title}（满分 ${maxScore} 分${bonus ? '，加分项' : ''}）\n${sopLines(f)}`,
      },
    ],
    weightUsed,
  };

  if (f.hasExplicitNumericScore && VETO_CLAUSE_RE.test(f.vetoContextText)) {
    const vetoItemId = `${itemId}_veto`;
    const vetoTitle = `${title}（否决核查）`.slice(0, 100);
    out.items.push({
      itemId: vetoItemId,
      title: vetoTitle,
      categoryTag: 'COMPLIANCE',
      sopAnchor: vetoItemId,
      scoring: expertPassMethod('UNANIMOUS'),
    });
    out.inferences.push({
      itemId: vetoItemId,
      title: vetoTitle,
      inferredType: 'EXPERT_PASS',
      inferredRule: '主观通过项，全票通过',
      reason: `该打分项备注包含否决条款（「${f.vetoContextText}」），已拆出伴随的通过项，同时保留原 ${maxScore} 分的计分项。`,
    });
    out.sops.push({
      itemId: vetoItemId,
      title: vetoTitle,
      details: `### ${vetoTitle}（通过项，全票通过）\n- **否决触发条件**：${f.vetoContextText}\n- **说明**：由打分项「${title}」（满分 ${maxScore} 分）备注自动拆分，缺少必备材料等情况判不通过即本次评审不通过。`,
    });
  }
  return out;
}

const COMPILE_BY_KIND: Record<ImportKind, (f: RowFacts, itemId: string) => CompiledRow> = {
  PASS_FAIL: compilePassItem,
  THRESHOLD: compileThresholdItem,
  TEXT: compileCommentItem,
  SCORE: compileScoreItem,
};

/** 多个工作表时说明选用了哪些、跳过了哪些 */
function sheetSelectionWarning(extracted: ExcelExtractedMatrix): string | null {
  if (!extracted.sheetSummaries || extracted.sheetSummaries.length <= 1) return null;
  const selectedNames = extracted.sheetSummaries
    .filter((s) => s.selected)
    .map((s) => `「${s.sheetName}」`);
  const skippedDescs = extracted.sheetSummaries
    .filter((s) => !s.selected)
    .map((s) => `「${s.sheetName}」(${s.skipReason ?? '已跳过'})`);
  if (selectedNames.length === 0) return null;
  return `工作簿共含 ${extracted.sheetSummaries.length} 个工作表，已选用主评分表 ${selectedNames.join('、')} 进行规则编译${skippedDescs.length > 0 ? `；已自动跳过：${skippedDescs.join('；')}` : ''}。`;
}

/** 一行也没编出来时给的骨架，供人工补充 */
function defaultDimensions(nameHint?: string): HybridRubricDimensionDTO[] {
  return [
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

/**
 * 不用模型，按表头与文字把 Excel 评分表编译成评分模型草稿。
 * 没有启用的模型时直接用这份结果；有模型时它是 AI 的起点，AI 失败时也回退到它。
 * 步骤：选工作表 → 逐行读出文字与归类（readRow）→ 按类编成评估项（COMPILE_BY_KIND）
 * → 汇总维度、及格线、提示与 SOP → 结构校验（公式错误留给业务管理员在评审里改）。
 */
export function compileExcelHeuristically(
  extracted: ExcelExtractedMatrix,
  nameHint?: string,
): HeuristicCompileResult {
  const dimensionsMap = new Map<
    string,
    { dimensionId: string; title: string; items: HybridRubricItemDTO[] }
  >();
  const aiInferences: AiInferenceEntry[] = [];
  const sopEntries: SopEntry[] = [];
  const warnings: string[] = [];
  const sheetWarning = sheetSelectionWarning(extracted);
  if (sheetWarning) warnings.push(sheetWarning);

  let itemCounter = 0;
  let hasWeightColumnOrSignal = false;
  let detectedCustomNoteSnippet = '';

  const selectedSheetSet =
    extracted.selectedSheetNames && extracted.selectedSheetNames.length > 0
      ? new Set(extracted.selectedSheetNames)
      : null;
  const rowsToCompile = selectedSheetSet
    ? extracted.rows.filter((r) => selectedSheetSet.has(r.sheetName))
    : extracted.rows;

  for (const row of rowsToCompile) {
    if (shouldSkipRow(row)) continue;
    const facts = readRow(row, extracted.headersBySheet[row.sheetName] ?? [], itemCounter + 1);
    if (!facts) continue;

    itemCounter += 1;
    const itemId = `item_${String(itemCounter).padStart(2, '0')}`;
    if (facts.weightSignal) hasWeightColumnOrSignal = true;

    // 原表备注里的商务/酌情放行条款：只提示一次，并写进判定备注
    if (
      !detectedCustomNoteSnippet &&
      facts.vetoContextText &&
      /(扣[除减].*万元|罚款|专家评估是否能够通过)/.test(facts.vetoContextText)
    ) {
      detectedCustomNoteSnippet = facts.vetoContextText;
      warnings.push(
        `检测到原表备注包含商务/酌情放行条款（「${facts.vetoContextText.slice(0, 80)}」），已保留至 SOP 细则与判定备注中；3.0 中通过项一律强制，如需酌情放行，请在工坊把对应项改为计分项或意见项。`,
      );
    }

    const compiled = COMPILE_BY_KIND[facts.kind](facts, itemId);
    if (compiled.weightUsed) hasWeightColumnOrSignal = true;

    let dimEntry = dimensionsMap.get(facts.dimTitle);
    if (!dimEntry) {
      dimEntry = {
        dimensionId: `dim_${dimensionsMap.size + 1}`,
        title: facts.dimTitle.slice(0, 100),
        items: [],
      };
      dimensionsMap.set(facts.dimTitle, dimEntry);
    }
    dimEntry.items.push(...compiled.items);
    aiInferences.push(...compiled.inferences);
    sopEntries.push(...compiled.sops);
  }

  let dimensions: HybridRubricDimensionDTO[] = Array.from(dimensionsMap.values()).map((d) => ({
    dimensionId: d.dimensionId,
    title: d.title,
    maxScore: dimensionScoreSum(d.items),
    items: d.items,
  }));

  if (dimensions.length === 0) {
    warnings.push('未能从表格正文提取有效评估行，已生成默认评分模型骨架供人工补充。');
    dimensions = defaultDimensions(nameHint);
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
      '### 默认评分细则\n- 请在评审里检查各项分值、通过条件与公式后确认。',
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

  // 公式不在这里检查，错误由业务管理员在评审里检查修正。
  const validated = HybridRubricSchema.safeParse(candidate, { allowFormulaErrors: true });
  if (validated.valid && validated.data) {
    return {
      schemaJson: validated.data,
      sopMarkdown,
      aiInferences,
      warnings: [...warnings, ...validated.warnings],
    };
  }

  warnings.push(...validated.errors);
  return { schemaJson: candidate, sopMarkdown, aiInferences, warnings };
}
