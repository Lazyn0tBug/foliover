/**
 * 结束一次评审执行：完成时汇总评分得出结论；作废时决定评审项回到什么状态。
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
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中且未作废的评审才能执行汇总出分');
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
    overallScore = { ...verdict, outcome: outcomeOfRound(verdict.passed) };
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
      mode: 'VOID_PREPARING';
      lifecycleStatus: 'COMPLETED';
      outcome: 'FAILED';
      isRevoked: true;
      submittedExpertCount: 0;
      overallScore: AbortedExecutionSummary;
      projectedActivityState: ActivityProjectionResult;
    };

/**
 * 作废一次评审：只能作废主链最后一次，且须写原因；作废的不占评审次数，保留记录。
 * - 已出分的：保持已完成与原结果，标为作废；
 * - 筹备中、还没有开评的：直接作废，记为已完成、作废，没有评分结果；
 * - 打分中的不能作废：打分不会中止，专家有变动时更换专家，全部提交后出分。
 */
export function planRevokeOrAbortExecution(params: {
  target: ReviewExecution;
  allExecutions: ReviewExecution[];
  rule: ReviewRule;
  reason: string;
}): RevokePlan {
  const { target, allExecutions, rule, reason } = params;
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '作废评审必须填写原因');
  }
  if (target.isRevoked) {
    throw new DomainError('INVALID_STATE_TRANSITION', '这一次评审已作废，不能重复作废');
  }
  if (target.lifecycleStatus === 'SCORING') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '打分中的评审不能作废；专家有变动请更换专家，全部提交后出分，出分后可以作废',
    );
  }

  const activeChild = allExecutions.find((e) => e.parentExecutionId === target.id && !e.isRevoked);
  if (activeChild) {
    throw new DomainError('NOT_LEAF_EXECUTION', '只能作废主链最后一次评审，请先作废其后的评审');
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

  // 筹备中：直接作废
  const updatedExecutions = allExecutions.map((e) =>
    e.id === target.id
      ? {
          ...e,
          lifecycleStatus: 'COMPLETED' as const,
          outcome: 'FAILED' as const,
          isRevoked: true,
        }
      : e,
  );
  return {
    mode: 'VOID_PREPARING',
    lifecycleStatus: 'COMPLETED',
    outcome: 'FAILED',
    isRevoked: true,
    submittedExpertCount: 0,
    overallScore: { abortedBeforeCompletion: true, items: [] },
    projectedActivityState: projectReviewActivityState(updatedExecutions, rule),
  };
}
