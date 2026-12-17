import type { Review, ReviewStatus } from '../activities/review/types.ts';
import type { DispatchParams } from '../tasks/types.ts';

// 评审的仓储接口。

/** v6：评审列表行，附评审项数量与结果分布。 */
export interface ReviewListItem extends Review {
  kindName: string | null;
  stageName: string | null;
  itemCount: number;
  passedCount: number;
  failedCount: number;
  inProgressCount: number;
}

/** v6：跨项目评审。评审项是 activity（review_id 指向评审）。 */
export interface ReviewRepository {
  listReviews(filter: {
    stageCode?: string;
    kindCode?: string;
    status?: ReviewStatus;
    batchId?: string;
  }): Promise<ReviewListItem[]>;
  /**
   * v7.4：分配评审编码序号（按年份计数，行锁内加一，并发新建不重号；
   * 某年第一次分配时从该年已有编码的最大序号接着编）。废弃评审后序号不回收。
   */
  allocateReviewCodeSeq(year: number): Promise<number>;
  findReviewById(reviewId: string): Promise<Review | undefined>;
  findReviewByIdForUpdate(reviewId: string): Promise<Review | undefined>;
  createReview(
    input: Omit<
      Review,
      | 'status'
      | 'dispatchParams'
      | 'rubricOwned'
      | 'rubricConfirmedBy'
      | 'rubricConfirmedAt'
      | 'rubricLockUserId'
      | 'rubricLockExpiresAt'
      | 'createdAt'
      | 'updatedAt'
    >,
  ): Promise<void>;
  updateReview(
    reviewId: string,
    patch: {
      title?: string;
      materials?: Review['materials'];
      rubricId?: string | null;
      /** v7.3：所选版本是否由本评审产生 */
      rubricOwned?: boolean;
      /** v7.3：记下确认（时间取当前）；null 清除确认 */
      rubricConfirmation?: { confirmedBy: string } | null;
      /** v7.4：评分模型修改锁；null 释放 */
      rubricLock?: { userId: string; expiresAt: string } | null;
      status?: ReviewStatus;
      dispatchParams?: DispatchParams | null;
    },
  ): Promise<void>;
  /** v7.4：删除评审行（废弃评审时，调用方已先删除评审项与任务）。 */
  deleteReview(reviewId: string): Promise<void>;
}
