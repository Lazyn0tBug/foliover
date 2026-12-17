/**
 * 评审执行链的状态推导：从分支链表推出评审活动的状态（DOC-02 §2.4），找出主链上仍有效的最后一次执行。
 */
import type { RetryPolicyDTO } from '../../../../../rubric-core/src/index.ts';
import type { ActivityProjectionResult } from '../../../skeleton/types.ts';
import type { ReviewExecution } from '../types.ts';

/**
 * Pure deterministic projection of REVIEW Activity status from its branching linked list.
 * Matches DOC-02-ARCH §2.4 with canonical FAILED_FINAL terminal status.
 */
export function projectReviewActivityState(
  executions: ReviewExecution[],
  retryPolicy: RetryPolicyDTO,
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
  if (tail.outcome === 'FAILED_FINAL') {
    return { status: 'FAILED_FINAL', currentExecutionId: tail.id };
  }

  const canRetry =
    retryPolicy.allowRetry &&
    (retryPolicy.maxAttempts === null ||
      retryPolicy.maxAttempts === undefined ||
      activeCompleted.length < retryPolicy.maxAttempts);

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
