import type { Review, ReviewStatus } from '../review/types.ts';
import type { DispatchParams } from '../review/assignments/types.ts';

// 评审的仓储接口。

/** 评审列表行，附评审项数量与结果分布。 */
export interface ReviewListItem extends Review {
  kindName: string | null;
  stageName: string | null;
  itemCount: number;
  passedCount: number;
  failedCount: number;
  inProgressCount: number;
}

/** 跨项目评审。评审项是 activity（review_id 指向评审）。 */
export interface ReviewRepository {
  listReviews(filter: {
    stageCode?: string;
    kindCode?: string;
    status?: ReviewStatus;
    projectSetId?: string;
  }): Promise<ReviewListItem[]>;
  /**
   * 分配评审编码序号（按年份计数，行锁内加一，并发新建不重号；
   * 某年第一次分配时从该年已有编码的最大序号接着编）。废弃评审后序号不回收。
   */
  allocateReviewCodeSeq(year: number): Promise<number>;
  findReviewById(reviewId: string): Promise<Review | undefined>;
  /** 批量按 id 取评审（列表视图用，避免逐个查询）；不存在的 id 直接略过，顺序不保证。 */
  findReviewsByIds(reviewIds: readonly string[]): Promise<Review[]>;
  findReviewByIdForUpdate(reviewId: string): Promise<Review | undefined>;
  /** 评审任务的评审 */
  findReviewByTaskId(taskId: string): Promise<Review | undefined>;
  /** 一个项目集里各评审任务的评审 */
  listReviewsByProjectSet(projectSetId: string): Promise<Review[]>;
  createReview(
    input: Omit<
      Review,
      'status' | 'dispatchParams' | 'reviewRule' | 'expertGroupId' | 'createdAt' | 'updatedAt'
    >,
  ): Promise<void>;
  updateReview(
    reviewId: string,
    patch: {
      title?: string;
      taskId?: string | null;
      derivedFromReviewId?: string | null;
      materials?: Review['materials'];
      status?: ReviewStatus;
      dispatchParams?: DispatchParams | null;
      reviewModelId?: string | null;
      /** 第一次开评时记下评审规则 */
      reviewRule?: Review['reviewRule'];
      /** 专家组评审选用的专家组 */
      expertGroupId?: string | null;
    },
  ): Promise<void>;
  /** 删除评审行（废弃评审时，调用方已先删除评审项与任务）。 */
  deleteReview(reviewId: string): Promise<void>;
}
