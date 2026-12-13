import { DomainError } from '../../common/errors.ts';
import type { Activity, ActivityStatus } from '../../skeleton/types.ts';
import type { Review, ReviewExecution, ReviewKind } from './types.ts';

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

/** 评审编码：RV-年份-三位序号，序号取同年已有最大值加一。 */
export function nextReviewCode(existingCodes: readonly string[], year: number): string {
  const prefix = `RV-${year}-`;
  const maxSeq = existingCodes.reduce((acc, code) => {
    if (!code.startsWith(prefix)) return acc;
    const n = Number.parseInt(code.slice(prefix.length), 10);
    return Number.isFinite(n) ? Math.max(acc, n) : acc;
  }, 0);
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

/** 评审项是否已开评：有任何执行离开了筹备中。只在筹备中的执行可以随评审项一起删除。 */
export function hasReviewItemStarted(executions: readonly ReviewExecution[]): boolean {
  return executions.some((e) => e.lifecycleStatus !== 'PREPARING');
}

export function assertReviewNotClosed(review: Review): void {
  if (review.status === 'CLOSED') {
    throw new DomainError('INVALID_STATE_TRANSITION', `评审「${review.title}」已关闭`);
  }
}

/** 评分体系与再评约定只在所有评审项尚未开评时可改，保证同一评审内评分规则一致。 */
export function assertCanChangeReviewRules(review: Review): void {
  assertReviewNotClosed(review);
  if (review.status !== 'PLANNING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '评审已开评，评分体系与再评约定不能再修改');
  }
}

export interface ReviewProjectsPlan {
  addProjectIds: string[];
  removeItems: Activity[];
}

/**
 * 按目标项目清单得出要加入的项目与要移出的评审项。
 * - 已关闭的评审不能改项目；
 * - 评审开评后，只有允许中途加入的评审种类（默认仅立项评审）可加入项目；
 * - 已开评的评审项不能移出。
 */
export function planReviewProjects(params: {
  review: Review;
  kind: ReviewKind;
  items: readonly Activity[];
  executionsByItem: ReadonlyMap<string, readonly ReviewExecution[]>;
  targetProjectIds: readonly string[];
}): ReviewProjectsPlan {
  const { review, kind, items, executionsByItem, targetProjectIds } = params;
  assertReviewNotClosed(review);

  const target = new Set(targetProjectIds);
  const current = new Set(items.map((i) => i.projectId));
  const addProjectIds = [...target].filter((id) => !current.has(id));
  const removeItems = items.filter((i) => !target.has(i.projectId));

  if (addProjectIds.length > 0 && review.status !== 'PLANNING' && !kind.allowLateJoin) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `评审已开评，「${kind.name}」不允许中途加入项目`,
    );
  }
  for (const item of removeItems) {
    if (hasReviewItemStarted(executionsByItem.get(item.id) ?? [])) {
      throw new DomainError('INVALID_STATE_TRANSITION', `评审项「${item.title}」已开评，不能移出`);
    }
  }
  return { addProjectIds, removeItems };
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
 * 评审项的评分体系只在评审层设置：执行层不另选评分体系或快照。
 * 传入与评审相同的评分体系视为未改动。
 */
export function assertExecutionKeepsReviewRubric(
  review: Review,
  requested: { rubricId?: string | null; rubricSnapshot?: unknown },
): void {
  if (requested.rubricSnapshot !== undefined) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '评审项的评分体系在评审中统一设置，不能另传评分体系快照',
    );
  }
  if (requested.rubricId !== undefined && (requested.rubricId || null) !== review.rubricId) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '评审项的评分体系在评审中统一设置，不能在单次执行中改用其他评分体系',
    );
  }
}
