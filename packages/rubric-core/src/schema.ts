import type {
  RubricDimensionDTO,
  RubricItemDTO,
  RubricValidationResult,
  ScoringRubricSchemaDTO,
  ScoringRuleDTO,
  SubmissionScoresDTO,
  SubmissionValidationResult,
  ValidationIssue,
} from './types.ts';

const ITEM_ID_REGEX = /^[a-z0-9_]+$/;
const EPSILON = 1e-6;

export function isStepMultiple(value: number, step: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) {
    return false;
  }
  const ratio = value / step;
  return Math.abs(ratio - Math.round(ratio)) < EPSILON;
}

export function validateScoringRule(raw: unknown): {
  valid: boolean;
  data?: ScoringRuleDTO;
  errors: string[];
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['scoringRule 必须为对象'] };
  }
  const r = raw as Record<string, unknown>;
  const allowedKeys = new Set(['maxRounds', 'roundScoreCaps', 'passScore']);
  for (const k of Object.keys(r)) {
    if (!allowedKeys.has(k)) {
      errors.push(`计分规则包含不支持的配置字段: ${k}`);
    }
  }

  const maxRounds = r.maxRounds;
  if (
    typeof maxRounds !== 'number' ||
    !Number.isInteger(maxRounds) ||
    maxRounds < 1 ||
    maxRounds > 10
  ) {
    errors.push('maxRounds 必须是 1 到 10 之间的整数');
  }

  const roundScoreCaps = r.roundScoreCaps;
  if (!Array.isArray(roundScoreCaps)) {
    errors.push('roundScoreCaps 必须是数组');
  } else {
    if (
      typeof maxRounds === 'number' &&
      Number.isInteger(maxRounds) &&
      roundScoreCaps.length !== maxRounds
    ) {
      errors.push(
        `roundScoreCaps 长度 (${roundScoreCaps.length}) 必须等于 maxRounds (${maxRounds})`,
      );
    }
    roundScoreCaps.forEach((cap, idx) => {
      if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0 || cap > 100) {
        errors.push(`第 ${idx + 1} 次评审的满分阈值必须在 (0, 100] 范围内`);
      }
    });
  }

  const passScore = r.passScore;
  if (
    typeof passScore !== 'number' ||
    !Number.isFinite(passScore) ||
    passScore <= 0 ||
    passScore > 100
  ) {
    errors.push('合格线 passScore 必须在 (0, 100] 范围内');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      maxRounds: maxRounds as number,
      roundScoreCaps: (roundScoreCaps as number[]).map((n) => Math.round(n * 100) / 100),
      passScore: Math.round((passScore as number) * 100) / 100,
    },
    errors: [],
  };
}

export const RubricSchema = {
  safeParse(raw: unknown): RubricValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!raw || typeof raw !== 'object') {
      return { valid: false, errors: ['评审模板 schemaJson 必须为 JSON 对象'], warnings };
    }

    const obj = raw as Record<string, unknown>;
    if (obj.schemaVersion !== '1.0') {
      errors.push('schemaVersion 必须为 "1.0"');
    }
    if (obj.maxTotalScore !== 100) {
      errors.push('maxTotalScore 必须固定为 100');
    }

    const scoreStep = obj.scoreStep;
    if (
      typeof scoreStep !== 'number' ||
      !Number.isFinite(scoreStep) ||
      scoreStep <= 0 ||
      scoreStep > 10
    ) {
      errors.push('scoreStep 必须是 (0, 10] 范围内的正数');
    }

    const requireOverallComment =
      typeof obj.requireOverallComment === 'boolean' ? obj.requireOverallComment : true;

    const ruleRes = validateScoringRule(obj.scoringRule);
    if (!ruleRes.valid) {
      errors.push(...ruleRes.errors);
    }

    if (!Array.isArray(obj.dimensions) || obj.dimensions.length === 0) {
      errors.push('dimensions 至少包含 1 个评分维度');
    }

    const seenDimIds = new Set<string>();
    const seenItemIds = new Set<string>();
    let dimTotal = 0;
    const validDimensions: RubricDimensionDTO[] = [];

    if (Array.isArray(obj.dimensions)) {
      obj.dimensions.forEach((dimRaw, dIdx) => {
        if (!dimRaw || typeof dimRaw !== 'object') {
          errors.push(`第 ${dIdx + 1} 个维度格式无效`);
          return;
        }
        const d = dimRaw as Record<string, unknown>;
        const dimensionId = typeof d.dimensionId === 'string' ? d.dimensionId.trim() : '';
        const title = typeof d.title === 'string' ? d.title.trim() : '';
        const dimMax = d.maxScore;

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

        if (typeof dimMax !== 'number' || !Number.isFinite(dimMax) || dimMax <= 0) {
          errors.push(`维度 ${title || dimensionId} 满分值必须大于 0`);
        } else {
          dimTotal += dimMax;
          if (
            typeof scoreStep === 'number' &&
            scoreStep > 0 &&
            !isStepMultiple(dimMax, scoreStep)
          ) {
            errors.push(
              `维度 ${title || dimensionId} 满分 (${dimMax}) 必须是打分步长 (${scoreStep}) 的整数倍`,
            );
          }
        }

        if (!Array.isArray(d.items) || d.items.length === 0) {
          errors.push(`维度 ${title || dimensionId} 至少包含 1 个评分项`);
          return;
        }

        let itemsTotal = 0;
        const validItems: RubricItemDTO[] = [];

        d.items.forEach((itemRaw, iIdx) => {
          if (!itemRaw || typeof itemRaw !== 'object') {
            errors.push(`维度 ${title || dimensionId} 的第 ${iIdx + 1} 个评分项格式无效`);
            return;
          }
          const it = itemRaw as Record<string, unknown>;
          const itemId = typeof it.itemId === 'string' ? it.itemId.trim() : '';
          const itemTitle = typeof it.title === 'string' ? it.title.trim() : '';
          const itemMax = it.maxScore;
          const ratio = it.requireCommentBelowRatio;
          const categoryTag =
            typeof it.categoryTag === 'string' && it.categoryTag.trim()
              ? it.categoryTag.trim()
              : undefined;
          const sopAnchor =
            typeof it.sopAnchor === 'string' && it.sopAnchor.trim() ? it.sopAnchor.trim() : itemId;

          if (!itemId || !ITEM_ID_REGEX.test(itemId)) {
            errors.push(`评分项 itemId "${itemId}" 必须符合 /^[a-z0-9_]+$/`);
          } else if (seenItemIds.has(itemId)) {
            errors.push(`评分项标识 itemId 全表重复: ${itemId}`);
          } else {
            seenItemIds.add(itemId);
          }

          if (!itemTitle || itemTitle.length > 120) {
            errors.push(`评分项 ${itemId || iIdx + 1} 标题长度必须在 1~120 字符之间`);
          }

          if (typeof itemMax !== 'number' || !Number.isFinite(itemMax) || itemMax <= 0) {
            errors.push(`评分项 ${itemTitle || itemId} 满分必须大于 0`);
          } else {
            itemsTotal += itemMax;
            if (
              typeof scoreStep === 'number' &&
              scoreStep > 0 &&
              !isStepMultiple(itemMax, scoreStep)
            ) {
              errors.push(
                `评分项 ${itemTitle || itemId} 满分 (${itemMax}) 必须是步长 (${scoreStep}) 的整数倍`,
              );
            }
          }

          if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
            errors.push(`评分项 ${itemTitle || itemId} 的低分理由比例必须在 [0, 1] 之间`);
          }

          if (!categoryTag) {
            warnings.push(
              `评分项「${itemTitle || itemId}」未设置统计分类 categoryTag，建议补充以便跨版本质量分析`,
            );
          }

          validItems.push({
            itemId,
            title: itemTitle,
            categoryTag,
            maxScore: itemMax as number,
            requireCommentBelowRatio: ratio as number,
            sopAnchor,
          });
        });

        if (typeof dimMax === 'number' && Math.abs(itemsTotal - dimMax) > EPSILON) {
          errors.push(
            `维度「${title || dimensionId}」下评分项满分之和 (${itemsTotal}) 不等于维度满分 (${dimMax})`,
          );
        }

        validDimensions.push({
          dimensionId,
          title,
          maxScore: dimMax as number,
          items: validItems,
        });
      });
    }

    if (Math.abs(dimTotal - 100) > EPSILON) {
      errors.push(`所有维度满分之和必须等于 100，当前为 ${Math.round(dimTotal * 100) / 100}`);
    }

    if (errors.length > 0 || !ruleRes.data) {
      return { valid: false, errors, warnings };
    }

    return {
      valid: true,
      data: {
        schemaVersion: '1.0',
        maxTotalScore: 100,
        scoreStep: scoreStep as number,
        requireOverallComment,
        scoringRule: ruleRes.data,
        dimensions: validDimensions,
      },
      errors: [],
      warnings,
    };
  },
};

export function buildSubmissionValidator(rubric: ScoringRubricSchemaDTO) {
  const itemMap = new Map<string, { dimensionId: string; item: RubricItemDTO }>();
  for (const dim of rubric.dimensions) {
    for (const item of dim.items) {
      itemMap.set(item.itemId, { dimensionId: dim.dimensionId, item });
    }
  }

  return {
    validateDraft(scores: SubmissionScoresDTO): SubmissionValidationResult {
      const issues: ValidationIssue[] = [];
      if (!scores || !Array.isArray(scores.dimensions)) {
        return { valid: false, issues: [{ field: 'scores', message: '评分数据格式无效' }] };
      }

      for (const dim of scores.dimensions) {
        if (!Array.isArray(dim.items)) continue;
        for (const entry of dim.items) {
          const ref = itemMap.get(entry.itemId);
          if (!ref) {
            issues.push({ field: `item.${entry.itemId}`, message: `未知评分项 ${entry.itemId}` });
            continue;
          }
          if (typeof entry.score !== 'number' || !Number.isFinite(entry.score)) {
            issues.push({
              field: `item.${entry.itemId}.score`,
              message: `${ref.item.title} 得分必须是数字`,
            });
            continue;
          }
          if (entry.score < 0 || entry.score > ref.item.maxScore + EPSILON) {
            issues.push({
              field: `item.${entry.itemId}.score`,
              message: `${ref.item.title} 得分必须在 0 ~ ${ref.item.maxScore} 之间`,
            });
          } else if (!isStepMultiple(entry.score, rubric.scoreStep)) {
            issues.push({
              field: `item.${entry.itemId}.score`,
              message: `${ref.item.title} 得分必须是步长 ${rubric.scoreStep} 的整数倍`,
            });
          }
        }
      }

      return { valid: issues.length === 0, issues };
    },

    validateSubmit(
      scores: SubmissionScoresDTO,
      overallComment: string,
    ): SubmissionValidationResult {
      const issues: ValidationIssue[] = [];
      if (!scores || !Array.isArray(scores.dimensions)) {
        return { valid: false, issues: [{ field: 'scores', message: '评分数据格式无效' }] };
      }

      const provided = new Map<string, { score: number; comment: string }>();
      for (const dim of scores.dimensions) {
        if (!Array.isArray(dim.items)) continue;
        for (const entry of dim.items) {
          provided.set(entry.itemId, {
            score: entry.score,
            comment: typeof entry.comment === 'string' ? entry.comment : '',
          });
        }
      }

      for (const dim of rubric.dimensions) {
        for (const item of dim.items) {
          const entry = provided.get(item.itemId);
          if (!entry || typeof entry.score !== 'number' || !Number.isFinite(entry.score)) {
            issues.push({
              field: `item.${item.itemId}.score`,
              message: `请为「${item.title}」打分`,
            });
            continue;
          }

          if (entry.score < 0 || entry.score > item.maxScore + EPSILON) {
            issues.push({
              field: `item.${item.itemId}.score`,
              message: `「${item.title}」得分必须在 0 ~ ${item.maxScore} 之间`,
            });
          } else if (!isStepMultiple(entry.score, rubric.scoreStep)) {
            issues.push({
              field: `item.${item.itemId}.score`,
              message: `「${item.title}」得分必须是步长 ${rubric.scoreStep} 的整数倍`,
            });
          }

          const thresholdScore = item.maxScore * item.requireCommentBelowRatio;
          if (entry.score + EPSILON < thresholdScore && entry.comment.trim().length === 0) {
            issues.push({
              field: `item.${item.itemId}.comment`,
              message: `「${item.title}」得分低于 ${Math.round(item.requireCommentBelowRatio * 100)}%（${Math.round(thresholdScore * 100) / 100} 分），必须填写扣分理由`,
            });
          }
        }
      }

      if (rubric.requireOverallComment && (!overallComment || overallComment.trim().length === 0)) {
        issues.push({
          field: 'overallComment',
          message: '提交评分时必须填写综合评审意见',
        });
      }

      return { valid: issues.length === 0, issues };
    },
  };
}
