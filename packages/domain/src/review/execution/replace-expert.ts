/**
 * 打分中更换专家前的检查：执行须在打分中、原专家的分配有效、须写原因、新专家不在名单中且满足回避规则。
 */
import { DomainError } from '../../common/errors.ts';
import type { UserRecord } from '../../common/types.ts';
import { reasonsForReviewMode, type AvoidanceProject } from '../assignments/avoidance.ts';
import { assertExpertsSatisfyAvoidance } from '../experts.ts';
import type { ReviewMode } from '../review-models.ts';
import type { ExecutionExpertAssignment, ExecutionSubmission, ReviewExecution } from '../types.ts';

export function assertCanReplaceExecutionExpert(params: {
  execution: ReviewExecution;
  oldAssignment: ExecutionExpertAssignment | undefined;
  oldSubmission: ExecutionSubmission | undefined;
  newExpert: UserRecord | undefined;
  project: AvoidanceProject;
  projectMemberIds: ReadonlySet<string>;
  activeExpertIds: Set<string>;
  reason: string;
  reviewMode?: ReviewMode;
  organizerId?: string | null;
}): void {
  const {
    execution,
    oldAssignment,
    oldSubmission,
    newExpert,
    project,
    projectMemberIds,
    activeExpertIds,
    reason,
    reviewMode,
    organizerId,
  } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能更换专家');
  }
  if (!oldAssignment || oldAssignment.status !== 'ASSIGNED') {
    throw new DomainError('NOT_FOUND', '未找到待更换的有效专家分配记录');
  }
  if (oldSubmission) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '该专家已提交评分，不能更换；出分前可请专家本人重新提交',
    );
  }
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '更换专家必须填写原因');
  }
  if (!newExpert) {
    throw new DomainError('NOT_FOUND', '未找到拟替换的新专家');
  }
  if (activeExpertIds.has(newExpert.id)) {
    throw new DomainError('VALIDATION_ERROR', '新专家已在本次评审名单中');
  }
  assertExpertsSatisfyAvoidance(
    [newExpert],
    project,
    { projectMemberIds, organizerId },
    reasonsForReviewMode(reviewMode),
  );
}
