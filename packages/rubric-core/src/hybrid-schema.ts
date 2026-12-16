import {
  ACTUAL_VAR,
  FormulaError,
  MAX_SCORE_VAR,
  RATE_VAR,
  TARGET_VAR,
  collectVariables,
  parseFormula,
  typeCheckFormula,
  type FormulaValueType,
} from './formula.ts';
import type {
  ExpertScoreDTO,
  FormulaIssueDTO,
  HybridRubricDimensionDTO,
  HybridRubricItemDTO,
  HybridRubricSchemaDTO,
  HybridRubricValidationResult,
  ItemScoreDTO,
  ObjectiveMethodDTO,
  RetryPolicyDTO,
  ScoringMethodDTO,
  SubmissionValidationResult,
  ValidationIssue,
  VerdictRuleDTO,
} from './hybrid-types.ts';
import { itemSource, itemType } from './hybrid-types.ts';
import { isStepMultiple } from './numeric.ts';

const ITEM_ID_REGEX = /^[a-z0-9_]+$/;
const EPSILON = 1e-6;
const MAX_UNIT_LENGTH = 10;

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

function positiveScore(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
}

/** 客观项公式可用的变量：三个个数变量，计分项另有“满分” */
function objectiveVars(kind: 'SCORE' | 'PASS_FAIL'): Map<string, FormulaValueType> {
  const vars = new Map<string, FormulaValueType>([
    [TARGET_VAR, 'number'],
    [ACTUAL_VAR, 'number'],
    [RATE_VAR, 'number'],
  ]);
  if (kind === 'SCORE') vars.set(MAX_SCORE_VAR, 'number');
  return vars;
}

export type FormulaCheckResult =
  | { ok: true; usesCounts: boolean }
  | { ok: false; message: string; position?: number };

/**
 * 检查客观项公式（v7.3）：语法、名称、函数、参数个数与结果类型。
 * 编辑台即时检查、保存、确认与开评共用；出错时给出原公式中出错的字符位置。
 * usesCounts 为 false 表示公式没用到任何个数（结果与录入无关）。
 */
export function checkFormula(formula: string, kind: 'SCORE' | 'PASS_FAIL'): FormulaCheckResult {
  try {
    const ast = parseFormula(formula);
    const resultType = typeCheckFormula(ast, objectiveVars(kind));
    const want: FormulaValueType = kind === 'SCORE' ? 'number' : 'boolean';
    if (resultType !== want) {
      return {
        ok: false,
        message: `${kind === 'SCORE' ? '计分项' : '通过项'}的公式结果应为${want === 'number' ? '数值' : '是/否'}，实际是${resultType === 'number' ? '数值' : '是/否'}`,
      };
    }
    const used = collectVariables(ast);
    return {
      ok: true,
      usesCounts: used.has(TARGET_VAR) || used.has(ACTUAL_VAR) || used.has(RATE_VAR),
    };
  } catch (e) {
    if (e instanceof FormulaError) {
      return e.position === undefined
        ? { ok: false, message: e.message }
        : { ok: false, message: e.message, position: e.position };
    }
    return { ok: false, message: String(e) };
  }
}

/** 校验并规整一个评估项的计分方式；出错时写入 errors 并返回 undefined */
function parseScoring(
  raw: unknown,
  label: string,
  scoreStep: number,
  errors: string[],
  warnings: string[],
  onFormulaError: (message: string, position?: number) => void,
): ScoringMethodDTO | undefined {
  if (!raw || typeof raw !== 'object') {
    errors.push(`评估项「${label}」缺少计分方式 scoring`);
    return undefined;
  }
  const s = raw as Record<string, unknown>;
  switch (s.method) {
    case 'EXPERT_SCORE': {
      const maxScore = positiveScore(s.maxScore);
      if (maxScore === undefined) {
        errors.push(`计分项「${label}」必须设置大于 0 的满分 maxScore`);
        return undefined;
      }
      if (!isStepMultiple(maxScore, scoreStep)) {
        errors.push(`计分项「${label}」满分 (${maxScore}) 必须是打分步长 (${scoreStep}) 的整数倍`);
      }
      const ratio = s.requireCommentBelowRatio ?? 0.8;
      if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
        errors.push(`计分项「${label}」的低分说明比例必须在 [0, 1] 之间`);
        return undefined;
      }
      return { method: 'EXPERT_SCORE', maxScore, requireCommentBelowRatio: ratio };
    }
    case 'EXPERT_PASS': {
      if (s.voteRule !== 'UNANIMOUS' && s.voteRule !== 'MAJORITY') {
        errors.push(`通过项「${label}」的判定规则必须是全票（UNANIMOUS）或多数（MAJORITY）`);
        return undefined;
      }
      const out: ScoringMethodDTO = {
        method: 'EXPERT_PASS',
        voteRule: s.voteRule,
        requireCommentWhenFailed:
          typeof s.requireCommentWhenFailed === 'boolean' ? s.requireCommentWhenFailed : true,
      };
      if (s.voteRule === 'MAJORITY' && s.majorityRatio !== undefined) {
        const r = s.majorityRatio;
        if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0 || r > 1) {
          errors.push(`通过项「${label}」的多数比例必须在 (0, 1] 之间`);
          return undefined;
        }
        out.majorityRatio = r;
      }
      return out;
    }
    case 'EXPERT_COMMENT':
      return { method: 'EXPERT_COMMENT' };
    case 'OBJECTIVE': {
      if (s.kind !== 'SCORE' && s.kind !== 'PASS_FAIL') {
        errors.push(`客观项「${label}」只能是计分项（SCORE）或通过项（PASS_FAIL）`);
        return undefined;
      }
      let maxScore: number | undefined;
      if (s.kind === 'SCORE') {
        maxScore = positiveScore(s.maxScore);
        if (maxScore === undefined) {
          errors.push(`客观计分项「${label}」必须设置大于 0 的满分 maxScore`);
          return undefined;
        }
      }
      let unit: string | undefined;
      if (s.unit !== undefined && s.unit !== null) {
        if (typeof s.unit !== 'string') {
          errors.push(`客观项「${label}」的单位必须是文字`);
          return undefined;
        }
        unit = s.unit.trim() || undefined;
        if (unit && unit.length > MAX_UNIT_LENGTH) {
          errors.push(`客观项「${label}」的单位不能超过 ${MAX_UNIT_LENGTH} 个字`);
          return undefined;
        }
      }
      const allowNotApplicable = s.allowNotApplicable === true;
      let notApplicableScore: number | undefined;
      if (s.notApplicableScore !== undefined && s.notApplicableScore !== null) {
        if (s.kind !== 'SCORE' || !allowNotApplicable) {
          errors.push(`客观项「${label}」只有可不适用的计分项才能设置不适用时得分`);
          return undefined;
        }
        const v = s.notApplicableScore;
        if (
          typeof v !== 'number' ||
          !Number.isFinite(v) ||
          v < 0 ||
          v > (maxScore as number) + EPSILON
        ) {
          errors.push(`客观项「${label}」的不适用时得分必须在 0 ~ ${maxScore} 之间`);
          return undefined;
        }
        notApplicableScore = v;
      }
      const formula = typeof s.formula === 'string' ? s.formula.trim() : '';
      const check = checkFormula(formula, s.kind);
      if (!check.ok) {
        onFormulaError(check.message, check.position);
      } else if (!check.usesCounts) {
        warnings.push(
          `客观项「${label}」的公式没有用到${TARGET_VAR}、${ACTUAL_VAR}或${RATE_VAR}，结果与录入无关`,
        );
      }
      const out: ObjectiveMethodDTO = { method: 'OBJECTIVE', kind: s.kind, formula };
      if (maxScore !== undefined) out.maxScore = maxScore;
      if (unit) out.unit = unit;
      if (allowNotApplicable) out.allowNotApplicable = true;
      if (notApplicableScore !== undefined) out.notApplicableScore = notApplicableScore;
      return out;
    }
    default:
      errors.push(`评估项「${label}」的计分方式无效：${String(s.method)}`);
      return undefined;
  }
}

export interface HybridRubricParseOptions {
  /**
   * v7.3：保存评分模型时允许客观项公式有错误：错误列入 formulaErrors，不计入 errors，
   * 公式原样保留。缺省（开评、快照、录入、出分）公式有错误即校验失败。
   */
  allowFormulaErrors?: boolean;
}

export const HybridRubricSchema = {
  safeParse(raw: unknown, options: HybridRubricParseOptions = {}): HybridRubricValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const formulaErrors: FormulaIssueDTO[] = [];

    if (!raw || typeof raw !== 'object') {
      return {
        valid: false,
        errors: ['评分模型 schemaJson 必须为 JSON 对象'],
        warnings,
        formulaErrors,
      };
    }

    const obj = raw as Record<string, unknown>;
    if (obj.schemaVersion !== '3.0') {
      errors.push('schemaVersion 必须为 "3.0"（评分模型 3.0 不兼容旧版本）');
    }

    const scoreStep = typeof obj.scoreStep === 'number' ? obj.scoreStep : 0.5;
    if (!Number.isFinite(scoreStep) || scoreStep <= 0 || scoreStep > 10) {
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
    let passItemCount = 0;
    let maxCents = 0;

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

        let dimCents = 0;
        let dimHasScore = false;
        const validItems: HybridRubricItemDTO[] = [];

        d.items.forEach((itemRaw, iIdx) => {
          if (!itemRaw || typeof itemRaw !== 'object') {
            errors.push(`维度 ${title || dimensionId} 的第 ${iIdx + 1} 个评估项格式无效`);
            return;
          }
          const it = itemRaw as Record<string, unknown>;
          const itemId = typeof it.itemId === 'string' ? it.itemId.trim() : '';
          const itemTitle = typeof it.title === 'string' ? it.title.trim() : '';
          const label = itemTitle || itemId || `第 ${iIdx + 1} 项`;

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

          const scoring = parseScoring(
            it.scoring,
            label,
            scoreStep,
            errors,
            warnings,
            (message, position) => {
              const issue: FormulaIssueDTO = { itemId, title: itemTitle, message };
              if (position !== undefined) issue.position = position;
              formulaErrors.push(issue);
              if (!options.allowFormulaErrors) {
                errors.push(`客观项「${label}」公式有误：${message}`);
              }
            },
          );
          if (!scoring) return;

          const item: HybridRubricItemDTO = {
            itemId,
            title: itemTitle,
            sopAnchor:
              typeof it.sopAnchor === 'string' && it.sopAnchor.trim()
                ? it.sopAnchor.trim()
                : itemId,
            scoring,
          };
          if (typeof it.categoryTag === 'string' && it.categoryTag.trim()) {
            item.categoryTag = it.categoryTag.trim();
          }
          const type = itemType(item);
          if (it.bonus === true) {
            if (type !== 'SCORE') {
              errors.push(`「${label}」不是计分项，不能设为加分项`);
            } else {
              item.bonus = true;
            }
          }
          if (type === 'SCORE') {
            scoreItemCount += 1;
            dimHasScore = true;
            if (!item.bonus) {
              const m = (scoring as { maxScore: number }).maxScore;
              dimCents += Math.round(m * 100);
              maxCents += Math.round(m * 100);
            }
          } else if (type === 'PASS_FAIL') {
            passItemCount += 1;
          }
          validItems.push(item);
        });

        const dim: HybridRubricDimensionDTO = { dimensionId, title, items: validItems };
        if (dimHasScore) dim.maxScore = dimCents / 100;
        validDimensions.push(dim);
      });
    }

    const vr = (
      obj.verdictRule && typeof obj.verdictRule === 'object' ? obj.verdictRule : {}
    ) as Record<string, unknown>;
    const passScore =
      typeof vr.passScore === 'number' && Number.isFinite(vr.passScore) ? vr.passScore : undefined;
    if (vr.passScore !== undefined && vr.passScore !== null && passScore === undefined) {
      errors.push('verdictRule.passScore 必须是数字');
    }
    if (scoreItemCount > 0) {
      if (maxCents === 0) {
        errors.push('至少需要 1 个非加分的计分项（加分项不能单独构成总分）');
      } else if (passScore === undefined || passScore <= 0) {
        errors.push('有计分项时必须设置大于 0 的及格线 passScore');
      } else if (passScore > maxCents / 100 + EPSILON) {
        errors.push(`及格线 passScore (${passScore}) 不能超过总满分 (${maxCents / 100})`);
      }
    } else if (passScore !== undefined) {
      errors.push('没有计分项时不能设置及格线 passScore（只按通过项判定）');
    }
    if (Array.isArray(obj.dimensions) && scoreItemCount === 0 && passItemCount === 0) {
      errors.push('评分模型至少需要 1 个计分项或通过项');
    }
    const verdictRule: VerdictRuleDTO = {};
    if (scoreItemCount > 0 && passScore !== undefined) verdictRule.passScore = passScore;
    if (typeof vr.customSummaryNote === 'string' && vr.customSummaryNote.trim()) {
      verdictRule.customSummaryNote = vr.customSummaryNote.trim();
    }

    if (errors.length > 0 || !retryRes.data) {
      return { valid: false, errors, warnings, formulaErrors };
    }

    return {
      valid: true,
      data: {
        schemaVersion: '3.0',
        scoreStep,
        requireOverallComment,
        verdictRule,
        defaultRetryPolicy: retryRes.data,
        dimensions: validDimensions,
      },
      errors: [],
      warnings,
      formulaErrors,
    };
  },
};

/**
 * 专家评分校验：只含主观项。提交（含出分前重新提交）时检查必填、值域、步长，
 * 低分说明、不通过说明、意见必填与综合意见。
 */
export function buildHybridSubmissionValidator(schema: HybridRubricSchemaDTO) {
  const subjective = schema.dimensions.flatMap((d) =>
    d.items.filter((i) => itemSource(i) === 'SUBJECTIVE'),
  );
  const known = new Set(subjective.map((i) => i.itemId));

  return {
    validateSubmit(score: ExpertScoreDTO): SubmissionValidationResult {
      const issues: ValidationIssue[] = [];
      if (!score || !Array.isArray(score.items)) {
        return { valid: false, issues: [{ field: 'items', message: '评分格式无效' }] };
      }
      const provided = new Map<string, ItemScoreDTO>();
      for (const entry of score.items) {
        if (!entry || typeof entry.itemId !== 'string') continue;
        if (!known.has(entry.itemId)) {
          issues.push({
            field: `item.${entry.itemId}`,
            message: `未知或非主观评估项 ${entry.itemId}`,
          });
          continue;
        }
        if (provided.has(entry.itemId)) {
          issues.push({ field: `item.${entry.itemId}`, message: `评估项 ${entry.itemId} 重复` });
          continue;
        }
        provided.set(entry.itemId, entry);
      }

      for (const item of subjective) {
        const entry = provided.get(item.itemId);
        const comment = typeof entry?.comment === 'string' ? entry.comment.trim() : '';
        const s = item.scoring;
        if (s.method === 'EXPERT_SCORE') {
          const v = entry?.score;
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            issues.push({
              field: `item.${item.itemId}.score`,
              message: `请为「${item.title}」打分`,
            });
            continue;
          }
          if (v < 0 || v > s.maxScore + EPSILON) {
            issues.push({
              field: `item.${item.itemId}.score`,
              message: `「${item.title}」得分必须在 0 ~ ${s.maxScore} 之间`,
            });
            continue;
          }
          if (!isStepMultiple(v, schema.scoreStep)) {
            issues.push({
              field: `item.${item.itemId}.score`,
              message: `「${item.title}」得分必须是步长 ${schema.scoreStep} 的整数倍`,
            });
          }
          const ratio = s.requireCommentBelowRatio ?? 0.8;
          if (v + EPSILON < s.maxScore * ratio && comment.length === 0) {
            issues.push({
              field: `item.${item.itemId}.comment`,
              message: `「${item.title}」得分低于 ${Math.round(ratio * 100)}%，必须填写扣分理由`,
            });
          }
        } else if (s.method === 'EXPERT_PASS') {
          if (typeof entry?.passed !== 'boolean') {
            issues.push({
              field: `item.${item.itemId}.passed`,
              message: `请选择「${item.title}」是否通过`,
            });
            continue;
          }
          if (!entry.passed && s.requireCommentWhenFailed !== false && comment.length === 0) {
            issues.push({
              field: `item.${item.itemId}.comment`,
              message: `「${item.title}」判定不通过时必须填写说明`,
            });
          }
        } else if (s.method === 'EXPERT_COMMENT') {
          if (comment.length === 0) {
            issues.push({
              field: `item.${item.itemId}.comment`,
              message: `请填写「${item.title}」评审意见`,
            });
          }
        }
      }

      if (
        schema.requireOverallComment &&
        (typeof score.overallComment !== 'string' || score.overallComment.trim().length === 0)
      ) {
        issues.push({ field: 'overallComment', message: '提交评审时必须填写综合评审意见' });
      }

      return { valid: issues.length === 0, issues };
    },
  };
}

/** 文档中的名称 */
export const buildSubmissionValidator = buildHybridSubmissionValidator;

/** 把专家评分规整为只含主观项、按评分模型顺序、去掉多余字段的形式（存库前用） */
export function normalizeExpertScore(
  schema: HybridRubricSchemaDTO,
  score: ExpertScoreDTO,
): ExpertScoreDTO {
  const byId = new Map(score.items.map((i) => [i.itemId, i]));
  const items: ItemScoreDTO[] = [];
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      if (itemSource(item) !== 'SUBJECTIVE') continue;
      const e = byId.get(item.itemId);
      const out: ItemScoreDTO = {
        itemId: item.itemId,
        comment: typeof e?.comment === 'string' ? e.comment.trim() : '',
      };
      if (item.scoring.method === 'EXPERT_SCORE' && typeof e?.score === 'number') {
        out.score = e.score;
      }
      if (item.scoring.method === 'EXPERT_PASS' && typeof e?.passed === 'boolean') {
        out.passed = e.passed;
      }
      items.push(out);
    }
  }
  return {
    items,
    overallComment: typeof score.overallComment === 'string' ? score.overallComment.trim() : '',
  };
}

/** 主观计分项之和（专家打分台实时提示用；不含客观项） */
export function sumExpertScore(schema: HybridRubricSchemaDTO, score: ExpertScoreDTO): number {
  const byId = new Map(score.items.map((i) => [i.itemId, i]));
  let cents = 0;
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      if (item.scoring.method !== 'EXPERT_SCORE') continue;
      const v = byId.get(item.itemId)?.score;
      if (typeof v === 'number' && Number.isFinite(v)) cents += Math.round(v * 100);
    }
  }
  return cents / 100;
}
