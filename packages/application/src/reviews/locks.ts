/**
 * 评审执行写操作前的加锁与查找：按评审项（活动）或执行节点锁住所在链，并找出评审项所属评审。
 */
import type { Review, ReviewExecution } from '../../../domain/src/activities/review/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import type { Activity } from '../../../domain/src/skeleton/types.ts';

/**
 * 审查第 1 项：加锁顺序统一为 评审 → 评审项 → 执行节点。评分模型的修改、改选、废弃与关闭评审
 * 都先锁评审再动评审项与执行节点；开评、出分、撤回等执行用例若先锁执行节点再锁评审，
 * 在 PostgreSQL 上会与它们互相等待。这里先不加锁读出归属，再按顺序加锁。
 */
export async function lockActivityChain(
  tx: RepositoryBundle,
  activityId: string,
): Promise<{ activity: Activity; review: Review | undefined }> {
  const peek = await tx.activities.findActivityById(activityId);
  if (!peek) throw new DomainError('NOT_FOUND', '活动不存在');
  const review = peek.reviewId
    ? await tx.reviews.findReviewByIdForUpdate(peek.reviewId)
    : undefined;
  const activity = await tx.activities.findActivityByIdForUpdate(activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');
  return { activity, review };
}

/** 同上，从执行节点出发：评审 → 评审项 → 执行节点。 */
export async function lockExecutionChain(
  tx: RepositoryBundle,
  execId: string,
): Promise<{ exec: ReviewExecution; activity: Activity; review: Review | undefined }> {
  const peek = await tx.executions.findExecutionById(execId);
  if (!peek) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
  const { activity, review } = await lockActivityChain(tx, peek.activityId);
  const exec = await tx.executions.findExecutionByIdForUpdate(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
  return { exec, activity, review };
}

/** 评审项所属的评审（执行相关用例用来检查评审是否已关闭、评分模型是否被改动）。 */
export async function findItemReview(
  repos: RepositoryBundle,
  activity: Activity,
): Promise<Review | undefined> {
  return activity.reviewId ? repos.reviews.findReviewById(activity.reviewId) : undefined;
}
