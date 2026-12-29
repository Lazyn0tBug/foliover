/**
 * 评审规则的读取、开评前的检查与开评时的记下（DOC-02 §4.3）。
 * 评审开评前跟着所选评审模型的当前内容；第一次开评时记下，之后照记下的进行。
 */
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { ReviewModel } from '../../domain/src/review/review-models.ts';
import {
  STANDALONE_ITEM_RULE,
  assertReviewModelReady,
  effectiveReviewRule,
  type ReviewRule,
} from '../../domain/src/review/review-rules.ts';
import type { Review } from '../../domain/src/review/types.ts';

type Repos = Pick<RepositoryBundle, 'reviewModels'>;

async function modelOf(repos: Repos, review: Pick<Review, 'reviewModelId'>) {
  return review.reviewModelId
    ? await repos.reviewModels.findReviewModelById(review.reviewModelId)
    : undefined;
}

/**
 * 评审项现在适用的评审规则。不属于评审的评审项（很早的旧数据）与还没有选评审模型的评审，
 * 按决定性、一次、满分处理；后者开评前会被拦下（requireReviewRuleForStart）。
 */
export async function loadItemRule(repos: Repos, review: Review | undefined): Promise<ReviewRule> {
  if (!review) return STANDALONE_ITEM_RULE;
  return effectiveReviewRule(review, await modelOf(repos, review)) ?? STANDALONE_ITEM_RULE;
}

/** 开评前：评审须已选用启用中的评审模型（已记下规则的照记下的）。返回开评要用的规则。 */
export async function requireReviewRuleForStart(
  repos: Repos,
  review: Review | undefined,
): Promise<ReviewRule> {
  if (!review) return STANDALONE_ITEM_RULE;
  return assertReviewModelReady(review, await modelOf(repos, review));
}

/** 第一次开评时记下评审规则（已记下的不再改）。 */
export async function freezeReviewRule(
  tx: Pick<RepositoryBundle, 'reviews' | 'reviewModels'>,
  review: Review,
): Promise<void> {
  if (review.reviewRule) return;
  const rule = await requireReviewRuleForStart(tx, review);
  await tx.reviews.updateReview(review.id, { reviewRule: rule });
}

/** 改选评审模型前的检查：模型存在且启用。 */
export async function requireSelectableReviewModel(
  repos: Repos,
  reviewModelId: string,
): Promise<ReviewModel> {
  const model = await repos.reviewModels.findReviewModelById(reviewModelId);
  if (!model) throw new DomainError('VALIDATION_ERROR', '评审模型不存在');
  if (!model.isActive) {
    throw new DomainError('VALIDATION_ERROR', `评审模型「${model.name}」已停用`);
  }
  return model;
}
