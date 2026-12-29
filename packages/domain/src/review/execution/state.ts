/**
 * 评审执行链的状态推导：从分支链表推出评审活动的状态（DOC-04 §2.4），找出主链上仍有效的最后一次执行。
 */
import type { ActivityProjectionResult } from '../../research/types.ts';
import type { ReviewExecution } from '../types.ts';
import { canReviewAgain, type ReviewRule } from '../review-rules.ts';

/**
 * 评审项的状态：有筹备中或打分中的一次为评审中；否则看主链最后一次出分：通过即通过，
 * 未通过时按评审规则看次数，还能再评为本轮未通过（FAILED_RETRYABLE），否则为次数用尽
 * （FAILED_FINAL）。每一次只记通过或未通过，能不能再评不记在这一次上。
 */
export function projectReviewActivityState(
  executions: ReviewExecution[],
  rule: Pick<ReviewRule, 'maxRounds'>,
): ActivityProjectionResult {
  const inFlight = executions.find(
    (e) => !e.isRevoked && (e.lifecycleStatus === 'PREPARING' || e.lifecycleStatus === 'SCORING'),
  );
  if (inFlight) {
    return { status: 'IN_PROGRESS', currentExecutionId: inFlight.id };
  }

  const activeCompleted = executions
    .filter((e) => e.lifecycleStatus === 'COMPLETED' && !e.isRevoked)
    .sort((a, b) => b.depth - a.depth);
  const tail = activeCompleted[0] ?? null;

  if (!tail) {
    return { status: 'PENDING', currentExecutionId: null };
  }
  if (tail.outcome === 'PASSED') {
    return { status: 'PASSED', currentExecutionId: tail.id };
  }
  const canRetry = canReviewAgain(rule, activeCompleted.length);

  return {
    status: canRetry ? 'FAILED_RETRYABLE' : 'FAILED_FINAL',
    currentExecutionId: tail.id,
  };
}

export function findActiveMainChainTail(executions: ReviewExecution[]): ReviewExecution | null {
  const activeCompleted = executions
    .filter((e) => e.lifecycleStatus === 'COMPLETED' && !e.isRevoked)
    .sort((a, b) => b.depth - a.depth);
  return activeCompleted[0] ?? null;
}
