import type { ReviewSession, ReviewSessionItem } from '../review/sessions.ts';

/** 评审会与日程。评审会不删除；日程取消只做标记。 */
export interface ReviewSessionRepository {
  listSessionsByReview(reviewId: string): Promise<ReviewSession[]>;
  listSessionsByIds(ids: readonly string[]): Promise<ReviewSession[]>;
  findSessionById(id: string): Promise<ReviewSession | undefined>;
  /** 下一场的序号（这个评审已有的最大序号加一） */
  nextSessionSeq(reviewId: string): Promise<number>;
  insertSession(session: ReviewSession): Promise<void>;
  updateSession(
    id: string,
    patch: Partial<
      Pick<
        ReviewSession,
        'title' | 'scheduledAt' | 'mode' | 'location' | 'note' | 'noticeSentAt' | 'noticeStale'
      >
    >,
  ): Promise<void>;
  listItemsBySessions(sessionIds: readonly string[]): Promise<ReviewSessionItem[]>;
  listItemsByActivities(activityIds: readonly string[]): Promise<ReviewSessionItem[]>;
  findItemByExecution(executionId: string): Promise<ReviewSessionItem | undefined>;
  findItemById(id: string): Promise<ReviewSessionItem | undefined>;
  insertItem(item: ReviewSessionItem): Promise<void>;
  updateItem(
    id: string,
    patch: Partial<
      Pick<
        ReviewSessionItem,
        'plannedAt' | 'executionId' | 'startedAt' | 'cancelledAt' | 'cancelledBy' | 'cancelReason'
      >
    >,
  ): Promise<void>;
}
