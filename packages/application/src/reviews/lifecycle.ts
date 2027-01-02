/**
 * 评审状态随评审项推进：首个评审项开评时转为进行中，撤回后恢复，全部结束后由管理员关闭。
 */
import {
  assertCanCloseReview,
  isTerminalReviewItemStatus,
} from '../../../domain/src/review/reviews.ts';
import type { Review } from '../../../domain/src/review/types.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import type { Activity, ActivityStatus } from '../../../domain/src/research/types.ts';
import type { UseCaseContext } from '../context.ts';
import { freezeReviewRubric } from '../review-rubric.ts';
import { freezeReviewRule } from '../review-rule.ts';
import { loadReview } from '../review-shared.ts';
import { markReviewTaskStarted } from '../task-reviews.ts';
import { getReview } from './queries.ts';
import { emitWorkflowFact } from '../workflow-fact.ts';

/** 全部评审项进入终态（通过或次数用尽）后关闭评审。 */
export async function closeReview(ctx: UseCaseContext, input: { reviewId: string }) {
  const { repos } = ctx;
  const reviewId = String(input.reviewId);
  await loadReview(repos, reviewId);

  await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    const items = await tx.activities.listActivitiesByReview(reviewId);
    assertCanCloseReview(review, items);
    await tx.reviews.updateReview(reviewId, { status: 'CLOSED' });
    const reviewTask = review.taskId ? await tx.tasks.findTask(review.taskId) : undefined;
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'closeReview',
      objectType: 'Review',
      objectId: reviewId,
      action: 'REVIEW_CLOSED',
      targetType: 'REVIEW',
      coordinates: {
        projectSetId: reviewTask?.projectSetId ?? null,
        taskId: review.taskId ?? null,
      },
      publicFact: { itemCount: items.length },
    });
  });

  return getReview(ctx, { reviewId });
}

/**
 * 评审项开评时调用：评审由筹备中转为进行中，所属的评审任务记为已开始，
 * 评审基线冻结（之后不再修改，可被其他评审选用），绑定在本评审上的评分模型解除绑定，
 * 并记下评审规则（之后修改评审模型不再影响本评审）。
 */
export async function markReviewStarted(
  tx: RepositoryBundle,
  activity: Activity,
  ctx: Pick<UseCaseContext, 'actor' | 'traceId' | 'clientIp'>,
): Promise<void> {
  if (!activity.reviewId) return;
  const review = await tx.reviews.findReviewByIdForUpdate(activity.reviewId);
  if (!review) return;
  if (review.status === 'PLANNING') {
    await tx.reviews.updateReview(review.id, { status: 'IN_PROGRESS' });
  }
  await markReviewTaskStarted(tx, review);
  await freezeReviewRubric(tx, review, ctx);
  await freezeReviewRule(tx, review);
}

/**
 * 已关闭的评审不由业务管理员重新开放；废止（撤回）某个评审项的结果、使该项回到未结束状态时，
 * 评审随之回到进行中，以便该项继续评审（项目集加入新项目时同样回到进行中，见 task-reviews.ts）。
 * 返回评审是否因此恢复。
 */
export async function resumeReviewAfterRevoke(
  tx: RepositoryBundle,
  review: Review,
  itemStatus: ActivityStatus,
): Promise<boolean> {
  if (review.status !== 'CLOSED' || isTerminalReviewItemStatus(itemStatus)) return false;
  await tx.reviews.updateReview(review.id, { status: 'IN_PROGRESS' });
  return true;
}
