import { DomainError } from '../common/errors.ts';
import type { Activity, ActivityStatus } from '../research/types.ts';
import type { Review, ReviewExecution } from './types.ts';

/** 评审项的终态：通过、未通过不可再评、已关闭。未通过可再评不算终态。 */
const TERMINAL_ITEM_STATUSES: ReadonlySet<ActivityStatus> = new Set([
  'PASSED',
  'FAILED_FINAL',
  'CLOSED',
]);

export function isTerminalReviewItemStatus(status: ActivityStatus): boolean {
  return TERMINAL_ITEM_STATUSES.has(status);
}

/** 评审标题 1~100 字。 */
export function normalizeReviewTitle(title: unknown): string {
  const t = String(title ?? '').trim();
  if (!t || t.length > 100) {
    throw new DomainError('VALIDATION_ERROR', '评审标题长度必须在 1~100 字符之间');
  }
  return t;
}

/**
 * 评审编码：RV-年份-三位序号（超过 999 时按实际位数）。
 * 序号由按年份计数的表分配（并发新建不重号；废弃评审后序号不回收），这里只负责格式。
 */
export function formatReviewCode(year: number, seq: number): string {
  if (!Number.isInteger(year) || !Number.isInteger(seq) || seq < 1) {
    throw new DomainError('VALIDATION_ERROR', `评审编码序号无效：${year}-${seq}`);
  }
  return `RV-${year}-${String(seq).padStart(3, '0')}`;
}

/** 评审项是否已开评：有任何执行离开了筹备中。只在筹备中的执行可以随评审项一起删除。 */
export function hasReviewItemStarted(
  executions: readonly Pick<ReviewExecution, 'lifecycleStatus'>[],
): boolean {
  return executions.some((e) => e.lifecycleStatus !== 'PREPARING');
}

export function assertReviewNotClosed(review: Review): void {
  if (review.status === 'CLOSED') {
    throw new DomainError('INVALID_STATE_TRANSITION', `评审「${review.title}」已关闭`);
  }
}

/** 全部评审项进入终态后才能关闭评审。 */
export function assertCanCloseReview(review: Review, items: readonly Activity[]): void {
  assertReviewNotClosed(review);
  const open = items.filter((i) => !isTerminalReviewItemStatus(i.status));
  if (open.length > 0) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `还有 ${open.length} 个评审项未结束，不能关闭评审`,
    );
  }
}

/**
 * 评审项的评分模型只在评审层设置：执行层不另选基线或快照。
 * 传入与评审相同的基线视为未改动。
 */
export function assertExecutionKeepsReviewRubric(
  reviewBaselineId: string | null,
  requested: { baselineId?: string | null; rubricSnapshot?: unknown },
): void {
  if (requested.rubricSnapshot !== undefined) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '评审项的评分模型在评审中统一设置，不能另传评分模型快照',
    );
  }
  if (requested.baselineId !== undefined && (requested.baselineId || null) !== reviewBaselineId) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '评审项的评分模型在评审中统一设置，不能在单次执行中改用其他评分模型',
    );
  }
}
