/**
 * 专家评分的提交校验与整理：按评分模型检查主观项的必填、值域、步长与各类说明，
 * 存库前规整专家评分（normalizeExpertScore），以及主观计分项之和（打分台实时提示用，sumExpertScore）。
 */
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  ItemScoreDTO,
  SubmissionValidationResult,
  ValidationIssue,
} from './hybrid-types.ts';
import { itemSource } from './hybrid-types.ts';
import { isStepMultiple } from './numeric.ts';
import { EPSILON } from './tolerance.ts';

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
