import type { ExecutionOutcome } from '../../../rubric-core/src/index.ts';
import { DomainError } from '../common/errors.ts';
import type { ConfirmBasis, ReviewMode, ReviewModel, ReviewNature } from './review-models.ts';

/**
 * 评审规则：评审按所选评审模型进行。开评前评审跟着评审模型走（修改评审模型即生效）；
 * 评审第一次开评时记下当时的模型内容，之后不再改变，开评后加入的项目也照这一份进行。
 * 评审上不另改规则：要换就改选评审模型。建议性评审不限次数、不设上限，没有通过就可以再评。
 */
export interface ReviewRule {
  reviewModelId: string;
  /** 记下时评审模型的名称，便于查看 */
  reviewModelName: string;
  nature: ReviewNature;
  reviewMode: ReviewMode;
  /** 最多次数；建议性评审不限次数，为 null */
  maxRounds: number | null;
  /** 各次的分数上限，按次序；缺的或为空即满分 */
  scoreCaps: Array<number | null>;
  confirmBasis: ConfirmBasis;
}

/** 评审模型当前内容对应的评审规则。 */
export function ruleFromModel(model: ReviewModel): ReviewRule {
  return {
    reviewModelId: model.id,
    reviewModelName: model.name,
    nature: model.nature,
    reviewMode: model.reviewMode,
    maxRounds: model.maxRounds,
    scoreCaps: [...model.scoreCaps],
    confirmBasis: model.confirmBasis,
  };
}

/**
 * 不属于任何评审的评审项（只可能出现在很早的旧数据里）没有评审模型可依，
 * 按决定性、一次、满分处理。
 */
export const STANDALONE_ITEM_RULE: ReviewRule = {
  reviewModelId: '',
  reviewModelName: '',
  nature: 'DECISIVE',
  reviewMode: 'FORMAL_MEETING',
  maxRounds: 1,
  scoreCaps: [],
  confirmBasis: 'SCORE_RESULT',
};

/**
 * 评审现在适用的评审规则：已开评的用记下的那一份，否则取所选评审模型的当前内容；
 * 还没有选评审模型的为 null。
 */
export function effectiveReviewRule(
  review: { reviewRule: ReviewRule | null },
  model: ReviewModel | undefined | null,
): ReviewRule | null {
  if (review.reviewRule) return review.reviewRule;
  return model ? ruleFromModel(model) : null;
}

/** 开评前：评审须已选用评审模型，且模型仍在启用中（已记下规则的不再检查）。 */
export function assertReviewModelReady(
  review: { reviewRule: ReviewRule | null; reviewModelId: string | null },
  model: ReviewModel | undefined | null,
): ReviewRule {
  if (review.reviewRule) return review.reviewRule;
  if (!review.reviewModelId || !model) {
    throw new DomainError('EXECUTION_NOT_READY', '评审还没有选用评审模型，请先选用', 409);
  }
  if (!model.isActive) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      `评审模型「${model.name}」已停用，请改选其他评审模型`,
      409,
    );
  }
  return ruleFromModel(model);
}

/** 改选评审模型：评审须还没有开评（已记下规则即不能再改）。 */
export function assertReviewModelChangeable(review: { reviewRule: ReviewRule | null }): void {
  if (review.reviewRule) {
    throw new DomainError('REVIEW_RULE_LOCKED', '评审已开评，评审模型不能再改选');
  }
}

/** 第几次评审（从 1 起）的分数上限；没有给出的次数为满分（null）。 */
export function scoreCapOfRound(rule: Pick<ReviewRule, 'scoreCaps'>, round: number): number | null {
  return rule.scoreCaps[round - 1] ?? null;
}

/** 已出分 completedRounds 次之后，没有通过时还能不能再评；不限次数的总能再评。 */
export function canReviewAgain(
  rule: Pick<ReviewRule, 'maxRounds'>,
  completedRounds: number,
): boolean {
  return rule.maxRounds === null || completedRounds < rule.maxRounds;
}

/** 建议性评审：不决定项目的环节与结局。 */
export function isAdvisory(rule: Pick<ReviewRule, 'nature'> | null | undefined): boolean {
  return rule?.nature === 'ADVISORY';
}

/**
 * 一次评审的结果：通过与否由评分模型算出；没有通过时，按评审规则看这是第几次，
 * 还能再评即未通过可再评，次数用尽即未通过不可再评。
 */
export function outcomeOfRound(
  rule: Pick<ReviewRule, 'maxRounds'>,
  passed: boolean,
  round: number,
): ExecutionOutcome {
  if (passed) return 'PASSED';
  return canReviewAgain(rule, round) ? 'FAILED_RETRYABLE' : 'FAILED_FINAL';
}

const NATURES = new Set(['DECISIVE', 'ADVISORY']);
const MODES = new Set(['EXPERT_GROUP', 'FORMAL_MEETING']);
const BASES = new Set(['SIGNED_MATERIAL', 'SCORE_RESULT']);

/** 读取数据库里记下的评审规则；格式不对的按没有记下处理（null）。 */
export function parseReviewRule(raw: unknown): ReviewRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    !NATURES.has(String(r.nature)) ||
    !MODES.has(String(r.reviewMode)) ||
    !BASES.has(String(r.confirmBasis))
  ) {
    return null;
  }
  const advisory = r.nature === 'ADVISORY';
  const maxRounds = advisory ? null : Number(r.maxRounds);
  if (maxRounds !== null && (!Number.isInteger(maxRounds) || maxRounds < 1)) return null;
  const caps = !advisory && Array.isArray(r.scoreCaps) ? r.scoreCaps : [];
  return {
    reviewModelId: typeof r.reviewModelId === 'string' ? r.reviewModelId : '',
    reviewModelName: typeof r.reviewModelName === 'string' ? r.reviewModelName : '',
    nature: r.nature as ReviewNature,
    reviewMode: r.reviewMode as ReviewMode,
    maxRounds,
    scoreCaps: caps.map((c) => (typeof c === 'number' && Number.isFinite(c) && c > 0 ? c : null)),
    confirmBasis: r.confirmBasis as ConfirmBasis,
  };
}
