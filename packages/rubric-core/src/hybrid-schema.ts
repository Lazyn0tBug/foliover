import type {
  AggregationRule,
  CompareOperator,
  EvaluationMode,
  HybridRubricDimensionDTO,
  HybridRubricItemDTO,
  HybridRubricSchemaDTO,
  HybridRubricValidationResult,
  RetryPolicyDTO,
  RubricItemType,
  SubmissionItemResponseDTO,
  SubmissionResponsesDTO,
  VerdictRuleDTO,
} from './hybrid-types.ts';
import type { SubmissionValidationResult, ValidationIssue } from './hybrid-types.ts';
import { isStepMultiple } from './numeric.ts';

const ITEM_ID_REGEX = /^[a-z0-9_]+$/;
const EPSILON = 1e-6;

const ALLOWED_AGGREGATIONS: Record<RubricItemType, ReadonlySet<AggregationRule>> = {
  SCORE: new Set<AggregationRule>(['MEAN']),
  PASS_FAIL: new Set<AggregationRule>(['UNANIMOUS_PASS', 'MAJORITY_PASS']),
  THRESHOLD: new Set<AggregationRule>(['AVG_THEN_COMPARE', 'UNANIMOUS_PASS', 'MAJORITY_PASS']),
  TEXT: new Set<AggregationRule>(['COLLECT_COMMENTS']),
};

const VALID_OPERATORS = new Set<CompareOperator>(['>=', '>', '<=', '<', '==']);
const VALID_MODES = new Set<EvaluationMode>(['SCORE_ONLY', 'HYBRID', 'GATE_ONLY']);

export function compareThresholdValue(
  value: number,
  operator: CompareOperator,
  target: number,
): boolean {
  switch (operator) {
    case '>=':
      return value + EPSILON >= target;
    case '>':
      return value > target + EPSILON;
    case '<=':
      return value - EPSILON <= target;
    case '<':
      return value < target - EPSILON;
    case '==':
      return Math.abs(value - target) <= EPSILON;
  }
}

export function validateRetryPolicy(raw: unknown): {
  valid: boolean;
  data?: RetryPolicyDTO;
  errors: string[];
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['retryPolicy 必须为对象'] };
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.allowRetry !== 'boolean') {
    errors.push('retryPolicy.allowRetry 必须为布尔值');
  }

  let maxAttempts: number | null = null;
  if (r.maxAttempts !== undefined && r.maxAttempts !== null) {
    if (
      typeof r.maxAttempts !== 'number' ||
      !Number.isInteger(r.maxAttempts) ||
      r.maxAttempts < 1 ||
      r.maxAttempts > 20
    ) {
      errors.push('retryPolicy.maxAttempts 必须为 null 或 1~20 的整数');
    } else {
      maxAttempts = r.maxAttempts;
    }
  }

  let attemptScoreCaps: number[] | undefined;
  if (r.attemptScoreCaps !== undefined) {
    if (!Array.isArray(r.attemptScoreCaps)) {
      errors.push('retryPolicy.attemptScoreCaps 必须为数组');
    } else {
      attemptScoreCaps = [];
      r.attemptScoreCaps.forEach((cap, idx) => {
        if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) {
          errors.push(`retryPolicy.attemptScoreCaps[${idx}] 必须为正数`);
        } else {
          attemptScoreCaps!.push(Math.round(cap * 100) / 100);
        }
      });
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      allowRetry: r.allowRetry as boolean,
      maxAttempts,
      attemptScoreCaps,
    },
    errors: [],
  };
}

export const HybridRubricSchema = {
  safeParse(raw: unknown): HybridRubricValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!raw || typeof raw !== 'object') {
      return { valid: false, errors: ['评分体系 schemaJson 必须为 JSON 对象'], warnings };
    }

    const obj = raw as Record<string, unknown>;
    if (obj.schemaVersion !== '2.0') {
      errors.push('schemaVersion 必须为 "2.0"');
    }

    const scoreStep = typeof obj.scoreStep === 'number' ? obj.scoreStep : 0.5;
    if (
      typeof obj.scoreStep !== 'number' ||
      !Number.isFinite(scoreStep) ||
      scoreStep <= 0 ||
      scoreStep > 10
    ) {
      errors.push('scoreStep 必须是 (0, 10] 范围内的正数');
    }

    const requireOverallComment =
      typeof obj.requireOverallComment === 'boolean' ? obj.requireOverallComment : true;

    const retryRes = validateRetryPolicy(obj.defaultRetryPolicy);
    if (!retryRes.valid) {
      errors.push(...retryRes.errors);
    }

    if (!Array.isArray(obj.dimensions) || obj.dimensions.length === 0) {
      errors.push('dimensions 至少包含 1 个评分维度');
    }

    const seenDimIds = new Set<string>();
    const seenItemIds = new Set<string>();
    const validDimensions: HybridRubricDimensionDTO[] = [];

    let scoreItemCount = 0;
    let rawMaxScoreSum = 0;
    let gateOrThresholdCount = 0;
    let explicitGateCount = 0;

    if (Array.isArray(obj.dimensions)) {
      obj.dimensions.forEach((dimRaw, dIdx) => {
        if (!dimRaw || typeof dimRaw !== 'object') {
          errors.push(`第 ${dIdx + 1} 个维度格式无效`);
          return;
        }
        const d = dimRaw as Record<string, unknown>;
        const dimensionId = typeof d.dimensionId === 'string' ? d.dimensionId.trim() : '';
        const title = typeof d.title === 'string' ? d.title.trim() : '';

        if (!dimensionId) {
          errors.push(`第 ${dIdx + 1} 个维度缺少 dimensionId`);
        } else if (seenDimIds.has(dimensionId)) {
          errors.push(`维度标识重复: ${dimensionId}`);
        } else {
          seenDimIds.add(dimensionId);
        }

        if (!title || title.length > 120) {
          errors.push(`维度 ${dimensionId || dIdx + 1} 名称长度必须在 1~120 字符之间`);
        }

        if (!Array.isArray(d.items) || d.items.length === 0) {
          errors.push(`维度 ${title || dimensionId} 至少包含 1 个评估项`);
          return;
        }

        let dimScoreItemsSum = 0;
        let dimHasScoreItems = false;
        const validItems: HybridRubricItemDTO[] = [];

        d.items.forEach((itemRaw, iIdx) => {
          if (!itemRaw || typeof itemRaw !== 'object') {
            errors.push(`维度 ${title || dimensionId} 的第 ${iIdx + 1} 个评估项格式无效`);
            return;
          }
          const it = itemRaw as Record<string, unknown>;
          const itemId = typeof it.itemId === 'string' ? it.itemId.trim() : '';
          const itemTitle = typeof it.title === 'string' ? it.title.trim() : '';
          const itemType = it.itemType as RubricItemType;
          const aggregationRule = it.aggregationRule as AggregationRule;
          const categoryTag =
            typeof it.categoryTag === 'string' && it.categoryTag.trim()
              ? it.categoryTag.trim()
              : undefined;
          const sopAnchor =
            typeof it.sopAnchor === 'string' && it.sopAnchor.trim() ? it.sopAnchor.trim() : itemId;

          if (!itemId || !ITEM_ID_REGEX.test(itemId)) {
            errors.push(`评估项 itemId "${itemId}" 必须符合 /^[a-z0-9_]+$/`);
          } else if (seenItemIds.has(itemId)) {
            errors.push(`评估项标识 itemId 全表重复: ${itemId}`);
          } else {
            seenItemIds.add(itemId);
          }

          if (!itemTitle || itemTitle.length > 120) {
            errors.push(`评估项 ${itemId || iIdx + 1} 标题长度必须在 1~120 字符之间`);
          }

          if (!itemType || !(itemType in ALLOWED_AGGREGATIONS)) {
            errors.push(`评估项 ${itemTitle || itemId} 类型无效: ${String(itemType)}`);
            return;
          }

          if (!aggregationRule || !ALLOWED_AGGREGATIONS[itemType].has(aggregationRule)) {
            errors.push(
              `评估项「${itemTitle || itemId}」(${itemType}) 不支持聚合策略 ${String(aggregationRule)}`,
            );
          }

          const isGate = typeof it.isGate === 'boolean' ? it.isGate : false;
          const isVeto = typeof it.isVeto === 'boolean' ? it.isVeto : false;
          const requireCommentWhenFailed =
            typeof it.requireCommentWhenFailed === 'boolean' ? it.requireCommentWhenFailed : true;
          const required = typeof it.required === 'boolean' ? it.required : true;

          if (itemType === 'TEXT' && (isGate || isVeto)) {
            errors.push(`定性意见项「${itemTitle || itemId}」(TEXT) 不能设为门禁或一票否决项`);
          }

          if (aggregationRule === 'MAJORITY_PASS' && it.majorityThresholdRatio !== undefined) {
            const ratio = it.majorityThresholdRatio;
            if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0 || ratio > 1) {
              errors.push(
                `评估项「${itemTitle || itemId}」majorityThresholdRatio 必须在 (0, 1] 范围内`,
              );
            }
          }

          let maxScore: number | undefined;
          let requireCommentBelowRatio: number | undefined;
          let operator: CompareOperator | undefined;
          let targetValue: number | undefined;
          let unit: string | undefined;

          if (itemType === 'SCORE') {
            scoreItemCount += 1;
            dimHasScoreItems = true;
            if (
              typeof it.maxScore !== 'number' ||
              !Number.isFinite(it.maxScore) ||
              it.maxScore <= 0
            ) {
              errors.push(`打分项「${itemTitle || itemId}」必须设置大于 0 的满分 maxScore`);
            } else {
              maxScore = it.maxScore;
              dimScoreItemsSum += maxScore;
              rawMaxScoreSum += maxScore;
              if (
                typeof obj.scoreStep === 'number' &&
                obj.scoreStep > 0 &&
                !isStepMultiple(maxScore, obj.scoreStep)
              ) {
                errors.push(
                  `打分项「${itemTitle || itemId}」满分 (${maxScore}) 必须是步长 (${obj.scoreStep}) 的整数倍`,
                );
              }
            }
            const ratio = it.requireCommentBelowRatio ?? 0.8;
            if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
              errors.push(`打分项「${itemTitle || itemId}」的低分理由比例必须在 [0, 1] 之间`);
            } else {
              requireCommentBelowRatio = ratio;
            }
          } else if (itemType === 'PASS_FAIL') {
            gateOrThresholdCount += 1;
            if (isGate || isVeto) explicitGateCount += 1;
          } else if (itemType === 'THRESHOLD') {
            gateOrThresholdCount += 1;
            if (isGate || isVeto) explicitGateCount += 1;
            if (
              typeof it.operator !== 'string' ||
              !VALID_OPERATORS.has(it.operator as CompareOperator)
            ) {
              errors.push(
                `阈值比较项「${itemTitle || itemId}」缺少合法比较算子 (>=, >, <=, <, ==)`,
              );
            } else {
              operator = it.operator as CompareOperator;
            }
            if (typeof it.targetValue !== 'number' || !Number.isFinite(it.targetValue)) {
              errors.push(`阈值比较项「${itemTitle || itemId}」缺少合法目标阈值 targetValue`);
            } else {
              targetValue = it.targetValue;
            }
            if (typeof it.unit === 'string' && it.unit.trim()) {
              unit = it.unit.trim();
            }
          }

          validItems.push({
            itemId,
            title: itemTitle,
            itemType,
            categoryTag,
            sopAnchor,
            isGate,
            isVeto,
            requireCommentWhenFailed,
            required,
            aggregationRule,
            majorityThresholdRatio:
              typeof it.majorityThresholdRatio === 'number' ? it.majorityThresholdRatio : undefined,
            maxScore,
            requireCommentBelowRatio,
            operator,
            targetValue,
            unit,
          });
        });

        let dimMaxScore: number | undefined;
        if (d.maxScore !== undefined && d.maxScore !== null) {
          if (typeof d.maxScore !== 'number' || !Number.isFinite(d.maxScore) || d.maxScore < 0) {
            errors.push(`维度「${title || dimensionId}」maxScore 必须为非负数`);
          } else if (dimHasScoreItems && Math.abs(d.maxScore - dimScoreItemsSum) > EPSILON) {
            errors.push(
              `维度「${title || dimensionId}」下打分项满分之和 (${dimScoreItemsSum}) 不等于维度满分 (${d.maxScore})`,
            );
          } else {
            dimMaxScore = d.maxScore;
          }
        } else if (dimHasScoreItems) {
          dimMaxScore = Math.round(dimScoreItemsSum * 100) / 100;
        }

        validDimensions.push({
          dimensionId,
          title,
          maxScore: dimMaxScore,
          items: validItems,
        });
      });
    }

    // Validate verdictRule
    let validVerdictRule: VerdictRuleDTO | undefined;
    if (!obj.verdictRule || typeof obj.verdictRule !== 'object') {
      errors.push('缺少总体判定规则 verdictRule');
    } else {
      const vr = obj.verdictRule as Record<string, unknown>;
      const mode = vr.evaluationMode as EvaluationMode;
      const requireAllGateItemsPass =
        typeof vr.requireAllGateItemsPass === 'boolean' ? vr.requireAllGateItemsPass : true;
      const normalizeToTarget =
        typeof vr.normalizeToTarget === 'boolean' ? vr.normalizeToTarget : false;
      const totalTargetScore =
        typeof vr.totalTargetScore === 'number' && Number.isFinite(vr.totalTargetScore)
          ? vr.totalTargetScore
          : undefined;
      const passScore =
        typeof vr.passScore === 'number' && Number.isFinite(vr.passScore)
          ? vr.passScore
          : undefined;
      const customSummaryNote =
        typeof vr.customSummaryNote === 'string' && vr.customSummaryNote.trim()
          ? vr.customSummaryNote.trim()
          : undefined;

      if (!mode || !VALID_MODES.has(mode)) {
        errors.push(`verdictRule.evaluationMode 必须是 SCORE_ONLY | HYBRID | GATE_ONLY 之一`);
      }

      if (
        vr.totalTargetScore !== undefined &&
        (totalTargetScore === undefined || totalTargetScore <= 0)
      ) {
        errors.push('verdictRule.totalTargetScore 必须为大于 0 的数值');
      }

      if (mode === 'SCORE_ONLY' || mode === 'HYBRID') {
        if (scoreItemCount === 0) {
          errors.push(`${mode} 模式下至少需要 1 个 SCORE 数值打分项`);
        }
        const effectiveMax =
          normalizeToTarget && totalTargetScore ? totalTargetScore : rawMaxScoreSum;
        if (passScore === undefined || passScore <= 0) {
          errors.push(`${mode} 模式下必须设置大于 0 的合格线 passScore`);
        } else if (effectiveMax > 0 && passScore > effectiveMax + EPSILON) {
          errors.push(`合格线 passScore (${passScore}) 不能超过总分标尺 (${effectiveMax})`);
        }
        if (mode === 'HYBRID' && gateOrThresholdCount === 0) {
          warnings.push('HYBRID 模式下尚未配置 PASS_FAIL 或 THRESHOLD 项，将按纯分值判定');
        }
      } else if (mode === 'GATE_ONLY') {
        if (gateOrThresholdCount === 0) {
          errors.push('GATE_ONLY 模式下至少需要 1 个 PASS_FAIL 或 THRESHOLD 判断项');
        } else if (explicitGateCount === 0) {
          warnings.push(
            'GATE_ONLY 模式下未显式勾选 isGate/isVeto，汇总时默认全部 PASS_FAIL/THRESHOLD 项均需达标',
          );
        }
      }

      validVerdictRule = {
        evaluationMode: mode,
        requireAllGateItemsPass,
        totalTargetScore,
        passScore,
        normalizeToTarget,
        customSummaryNote,
      };
    }

    if (errors.length > 0 || !retryRes.data || !validVerdictRule) {
      return { valid: false, errors, warnings };
    }

    return {
      valid: true,
      data: {
        schemaVersion: '2.0',
        scoreStep,
        requireOverallComment,
        verdictRule: validVerdictRule,
        defaultRetryPolicy: retryRes.data,
        dimensions: validDimensions,
      },
      errors: [],
      warnings,
    };
  },
};

export function buildHybridSubmissionValidator(schema: HybridRubricSchemaDTO) {
  const itemMap = new Map<string, HybridRubricItemDTO>();
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      itemMap.set(item.itemId, item);
    }
  }

  return {
    validateDraft(responses: SubmissionResponsesDTO): SubmissionValidationResult {
      const issues: ValidationIssue[] = [];
      if (!responses || !Array.isArray(responses.items)) {
        return { valid: false, issues: [{ field: 'responses', message: '评分填报格式无效' }] };
      }

      for (const entry of responses.items) {
        const item = itemMap.get(entry.itemId);
        if (!item) {
          issues.push({ field: `item.${entry.itemId}`, message: `未知评估项 ${entry.itemId}` });
          continue;
        }
        if (item.itemType === 'SCORE' && entry.scoreValue !== undefined) {
          const maxScore = item.maxScore ?? 0;
          if (typeof entry.scoreValue !== 'number' || !Number.isFinite(entry.scoreValue)) {
            issues.push({
              field: `item.${item.itemId}.scoreValue`,
              message: `「${item.title}」得分必须是数字`,
            });
          } else if (entry.scoreValue < 0 || entry.scoreValue > maxScore + EPSILON) {
            issues.push({
              field: `item.${item.itemId}.scoreValue`,
              message: `「${item.title}」得分必须在 0 ~ ${maxScore} 之间`,
            });
          } else if (!isStepMultiple(entry.scoreValue, schema.scoreStep)) {
            issues.push({
              field: `item.${item.itemId}.scoreValue`,
              message: `「${item.title}」得分必须是步长 ${schema.scoreStep} 的整数倍`,
            });
          }
        }
        if (
          item.itemType === 'PASS_FAIL' &&
          entry.passedValue !== undefined &&
          typeof entry.passedValue !== 'boolean'
        ) {
          issues.push({
            field: `item.${item.itemId}.passedValue`,
            message: `「${item.title}」必须选择通过或不通过`,
          });
        }
        if (
          item.itemType === 'THRESHOLD' &&
          entry.metricValue !== undefined &&
          (typeof entry.metricValue !== 'number' || !Number.isFinite(entry.metricValue))
        ) {
          issues.push({
            field: `item.${item.itemId}.metricValue`,
            message: `「${item.title}」实测值必须是有效数字`,
          });
        }
      }

      return { valid: issues.length === 0, issues };
    },

    validateSubmit(
      responses: SubmissionResponsesDTO,
      overallComment: string,
    ): SubmissionValidationResult {
      const issues: ValidationIssue[] = [];
      if (!responses || !Array.isArray(responses.items)) {
        return { valid: false, issues: [{ field: 'responses', message: '评分填报格式无效' }] };
      }

      const provided = new Map<string, SubmissionItemResponseDTO>();
      for (const entry of responses.items) {
        provided.set(entry.itemId, {
          ...entry,
          comment: typeof entry.comment === 'string' ? entry.comment : '',
        });
      }

      for (const dim of schema.dimensions) {
        for (const item of dim.items) {
          const entry = provided.get(item.itemId);
          const comment = entry?.comment?.trim() ?? '';

          if (item.itemType === 'SCORE') {
            const maxScore = item.maxScore ?? 0;
            if (
              !entry ||
              typeof entry.scoreValue !== 'number' ||
              !Number.isFinite(entry.scoreValue)
            ) {
              issues.push({
                field: `item.${item.itemId}.scoreValue`,
                message: `请为「${item.title}」打分`,
              });
              continue;
            }
            if (entry.scoreValue < 0 || entry.scoreValue > maxScore + EPSILON) {
              issues.push({
                field: `item.${item.itemId}.scoreValue`,
                message: `「${item.title}」得分必须在 0 ~ ${maxScore} 之间`,
              });
            } else if (!isStepMultiple(entry.scoreValue, schema.scoreStep)) {
              issues.push({
                field: `item.${item.itemId}.scoreValue`,
                message: `「${item.title}」得分必须是步长 ${schema.scoreStep} 的整数倍`,
              });
            }
            const belowRatio = item.requireCommentBelowRatio ?? 0.8;
            const thresholdScore = maxScore * belowRatio;
            if (entry.scoreValue + EPSILON < thresholdScore && comment.length === 0) {
              issues.push({
                field: `item.${item.itemId}.comment`,
                message: `「${item.title}」得分低于 ${Math.round(belowRatio * 100)}%，必须填写扣分理由`,
              });
            }
          } else if (item.itemType === 'PASS_FAIL') {
            if (!entry || typeof entry.passedValue !== 'boolean') {
              issues.push({
                field: `item.${item.itemId}.passedValue`,
                message: `请选择「${item.title}」是否通过`,
              });
              continue;
            }
            if (
              !entry.passedValue &&
              item.requireCommentWhenFailed !== false &&
              comment.length === 0
            ) {
              issues.push({
                field: `item.${item.itemId}.comment`,
                message: `「${item.title}」判定不通过时必须填写说明`,
              });
            }
          } else if (item.itemType === 'THRESHOLD') {
            if (
              !entry ||
              typeof entry.metricValue !== 'number' ||
              !Number.isFinite(entry.metricValue)
            ) {
              issues.push({
                field: `item.${item.itemId}.metricValue`,
                message: `请填报「${item.title}」实测数值`,
              });
              continue;
            }
            if (item.operator && typeof item.targetValue === 'number') {
              const ok = compareThresholdValue(entry.metricValue, item.operator, item.targetValue);
              if (!ok && item.requireCommentWhenFailed !== false && comment.length === 0) {
                issues.push({
                  field: `item.${item.itemId}.comment`,
                  message: `「${item.title}」未达目标阈值 (${item.operator} ${item.targetValue}${item.unit ?? ''})，必须填写说明`,
                });
              }
            }
          } else if (item.itemType === 'TEXT') {
            if (item.required !== false && comment.length === 0) {
              issues.push({
                field: `item.${item.itemId}.comment`,
                message: `请填写「${item.title}」评审意见`,
              });
            }
          }
        }
      }

      if (schema.requireOverallComment && (!overallComment || overallComment.trim().length === 0)) {
        issues.push({
          field: 'overallComment',
          message: '提交评审时必须填写综合评审意见',
        });
      }

      return { valid: issues.length === 0, issues };
    },
  };
}
