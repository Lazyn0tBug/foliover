/**
 * 结束一次评审执行：完成时汇总评分得出结论；撤回或中止时决定撤哪些执行、是否回到上一版。
 */
import {
  ObjectiveDataIncompleteError,
  evaluateExecutionVerdict,
  type ExecutionOutcome,
  type OverallScoreDTO,
} from '../../../../rubric-core/src/index.ts';
import { toStoredObjectiveValues } from '../objective.ts';
import { DomainError } from '../../common/errors.ts';
import type { ActivityProjectionResult } from '../../research/types.ts';
import type {
  AbortedExecutionSummary,
  ExecutionExpertAssignment,
  ExecutionObjectiveValue,
  ExecutionSubmission,
  ReviewExecution,
} from '../types.ts';
import { projectReviewActivityState } from './state.ts';
import { outcomeOfRound, type ReviewRule } from '../review-rules.ts';

/**
 * 汇总出分。全部有效专家都已提交后，算出总体评分（一次写入）。
 * 只算有效分配专家的评分；客观项直接抄录保存时算出的结果，不重算
 * （客观数据在开评前已录完并冻结，缺失时的 422 只作兜底）。
 */
export function completeReviewExecution(params: {
  execution: ReviewExecution;
  allExecutions: ReviewExecution[];
  rule: ReviewRule;
  assignments: ExecutionExpertAssignment[];
  submissions: ExecutionSubmission[];
  objectiveValues: ExecutionObjectiveValue[];
}): {
  overallScore: OverallScoreDTO;
  submittedExpertCount: number;
  outcome: ExecutionOutcome;
  projectedActivityState: ActivityProjectionResult;
} {
  const { execution, allExecutions, rule, assignments, submissions, objectiveValues } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中且未撤回的评审才能执行汇总出分');
  }

  const activeExperts = assignments.filter((a) => a.status === 'ASSIGNED');
  if (activeExperts.length === 0) {
    throw new DomainError('EXECUTION_NOT_READY', '本次评审没有有效分配专家');
  }

  const subMap = new Map(submissions.map((sub) => [sub.expertId, sub] as const));
  const expertScores = activeExperts.map((exp) => {
    const sub = subMap.get(exp.userId);
    if (!sub) {
      throw new DomainError(
        'NOT_ALL_SUBMITTED',
        '仍有分配的专家尚未提交评分，全部提交后才能汇总出分',
      );
    }
    return sub.score;
  });

  let overallScore: OverallScoreDTO;
  try {
    const verdict = evaluateExecutionVerdict({
      schema: execution.rubricSnapshot,
      scoreCap: execution.scoreCap ?? null,
      expertScores,
      objectiveValues: toStoredObjectiveValues(objectiveValues),
    });
    overallScore = { ...verdict, outcome: outcomeOfRound(rule, verdict.passed, execution.depth) };
  } catch (err) {
    if (err instanceof ObjectiveDataIncompleteError) {
      throw new DomainError(
        'OBJECTIVE_DATA_INCOMPLETE',
        `仍有客观项未录完（${err.missingItemIds.join('、')}），无法汇总出分`,
        422,
        { missingItemIds: err.missingItemIds },
      );
    }
    throw err;
  }

  const updatedExecutions = allExecutions.map((e) =>
    e.id === execution.id
      ? {
          ...e,
          lifecycleStatus: 'COMPLETED' as const,
          outcome: overallScore.outcome,
          isRevoked: false,
        }
      : e,
  );
  const projectedActivityState = projectReviewActivityState(updatedExecutions, rule);

  return {
    overallScore,
    submittedExpertCount: expertScores.length,
    outcome: overallScore.outcome,
    projectedActivityState,
  };
}

export type RevokePlan =
  | {
      mode: 'REVOKE_COMPLETED';
      lifecycleStatus: 'COMPLETED';
      outcome: ExecutionOutcome;
      isRevoked: true;
      projectedActivityState: ActivityProjectionResult;
    }
  | {
      mode: 'ABORT_AND_REVOKE';
      lifecycleStatus: 'COMPLETED';
      outcome: 'FAILED_RETRYABLE';
      isRevoked: true;
      submittedExpertCount: 0;
      overallScore: AbortedExecutionSummary;
      projectedActivityState: ActivityProjectionResult;
    };

/**
 * Branching linked-list revocation & mid-scoring abnormal termination.
 * - Completed nodes MUST be the active main-chain leaf (no non-revoked children, including in-flight children).
 * - Revoking keeps lifecycleStatus = COMPLETED intact and sets isRevoked = true without consuming retry quota.
 * - In-flight (PREPARING / SCORING) abort settles into COMPLETED + isRevoked = true + abortedBeforeCompletion marker.
 */
export function planRevokeOrAbortExecution(params: {
  target: ReviewExecution;
  allExecutions: ReviewExecution[];
  rule: ReviewRule;
  reason: string;
}): RevokePlan {
  const { target, allExecutions, rule, reason } = params;
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '撤回或异常中止评审必须填写原因');
  }
  if (target.isRevoked) {
    throw new DomainError('INVALID_STATE_TRANSITION', '该评审执行节点已被撤回，不能重复撤回');
  }

  const activeChild = allExecutions.find((e) => e.parentExecutionId === target.id && !e.isRevoked);
  if (activeChild) {
    throw new DomainError(
      'NOT_LEAF_EXECUTION',
      '仅允许撤回当前有效主链最末端的评审节点，请先撤回其后续有效节点',
    );
  }

  if (target.lifecycleStatus === 'COMPLETED') {
    if (!target.outcome) {
      throw new DomainError('INVALID_STATE_TRANSITION', '已完成节点缺少结果状态');
    }
    const updatedExecutions = allExecutions.map((e) =>
      e.id === target.id ? { ...e, isRevoked: true } : e,
    );
    return {
      mode: 'REVOKE_COMPLETED',
      lifecycleStatus: 'COMPLETED',
      outcome: target.outcome,
      isRevoked: true,
      projectedActivityState: projectReviewActivityState(updatedExecutions, rule),
    };
  }

  // PREPARING or SCORING -> AbortAndRevokeExecution
  const updatedExecutions = allExecutions.map((e) =>
    e.id === target.id
      ? {
          ...e,
          lifecycleStatus: 'COMPLETED' as const,
          outcome: 'FAILED_RETRYABLE' as const,
          isRevoked: true,
        }
      : e,
  );
  return {
    mode: 'ABORT_AND_REVOKE',
    lifecycleStatus: 'COMPLETED',
    outcome: 'FAILED_RETRYABLE',
    isRevoked: true,
    submittedExpertCount: 0,
    overallScore: { abortedBeforeCompletion: true, items: [] },
    projectedActivityState: projectReviewActivityState(updatedExecutions, rule),
  };
}
