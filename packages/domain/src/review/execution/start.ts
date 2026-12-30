/**
 * 开始评审执行前的检查：执行状态、依赖活动、评分模型（此时严格校验公式）、专家人数与回避规则。
 */
import {
  HybridRubricSchema,
  type HybridRubricSchemaDTO,
} from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type { UserRecord } from '../../common/types.ts';
import { reasonsForReviewMode } from '../assignments/avoidance.ts';
import { assertExpertsSatisfyAvoidance } from '../experts.ts';
import { assertActivityDependencySatisfied } from '../../research/actions.ts';
import type { Activity, SkeletonProject } from '../../research/types.ts';
import type { ReviewMode } from '../review-models.ts';
import type { ReviewExecution } from '../types.ts';

export function assertCanStartExecution(params: {
  project: SkeletonProject;
  activity: Activity;
  dependencyActivity?: Activity;
  execution: ReviewExecution;
  experts: UserRecord[];
  projectMemberIds: ReadonlySet<string>;
  reviewMode?: ReviewMode;
  organizerId?: string | null;
}): HybridRubricSchemaDTO {
  const {
    project,
    activity,
    dependencyActivity,
    execution,
    experts,
    projectMemberIds,
    reviewMode,
    organizerId,
  } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'PREPARING') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '只有处于「筹备中」且未作废的评审执行记录才能发起专家打分',
    );
  }
  assertActivityDependencySatisfied(activity, dependencyActivity);

  const schemaCheck = HybridRubricSchema.safeParse(execution.rubricSnapshot);
  if (!schemaCheck.valid || !schemaCheck.data) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      `评分模型未就绪或校验未通过：${schemaCheck.errors.join('；')}`,
      409,
      schemaCheck.errors,
    );
  }

  if (experts.length < 1) {
    throw new DomainError('EXECUTION_NOT_READY', '发起专家评审前至少需要分配 1 位专家');
  }
  const uniqueIds = new Set(experts.map((e) => e.id));
  if (uniqueIds.size !== experts.length) {
    throw new DomainError('VALIDATION_ERROR', '专家名单中存在重复人员');
  }
  assertExpertsSatisfyAvoidance(
    experts,
    project,
    { projectMemberIds, organizerId },
    reasonsForReviewMode(reviewMode),
  );

  return schemaCheck.data;
}
