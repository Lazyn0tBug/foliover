/**
 * 新建一次评审执行（首次或重试）：检查活动状态、依赖活动、是否还能重试，校验材料与评分模型，
 * 检查专家名单与回避规则，算出父执行与分数上限。
 */
import {
  HybridRubricSchema,
  resolveAttemptScoreCap,
  type HybridRubricSchemaDTO,
  type RetryPolicyDTO,
} from '../../../../../rubric-core/src/index.ts';
import { DomainError } from '../../../common/errors.ts';
import type { UserRecord } from '../../../common/types.ts';
import { assertExpertsSatisfyAvoidance } from '../experts.ts';
import {
  assertActivityDependencySatisfied,
  validateMaterialRefs,
} from '../../../skeleton/actions.ts';
import type { Activity, MaterialRef, SkeletonProject } from '../../../skeleton/types.ts';
import type { ReviewExecution } from '../types.ts';
import { findActiveMainChainTail, projectReviewActivityState } from './state.ts';

/**
 * Prepares a brand-new ReviewExecution node appended to the active main-chain tail
 * (covers initial creation, re-review after FAILED_RETRYABLE, and restart after revoke/abort).
 * Never mutates or overwrites historical executions.
 */
export function prepareNewExecution(params: {
  project: SkeletonProject;
  activity: Activity;
  dependencyActivity?: Activity;
  retryPolicy: RetryPolicyDTO;
  existingExecutions: ReviewExecution[];
  rubricSnapshot: HybridRubricSchemaDTO;
  materialsSnapshot?: MaterialRef[];
  experts: UserRecord[];
  /** 项目成员（含负责人）的人员 id，用于“项目成员”回避规则。 */
  projectMemberIds: ReadonlySet<string>;
  requestedScoreCap?: number | null;
  startImmediately?: boolean;
}): {
  parentExecutionId: string | null;
  depth: number;
  sequenceNo: number;
  initialLifecycleStatus: 'PREPARING' | 'SCORING';
  scoreCap: number | null;
  validatedMaterials: MaterialRef[];
  validatedSchema: HybridRubricSchemaDTO;
} {
  const {
    project,
    activity,
    dependencyActivity,
    retryPolicy,
    existingExecutions,
    rubricSnapshot,
    materialsSnapshot,
    experts,
    projectMemberIds,
    requestedScoreCap,
    startImmediately = false,
  } = params;

  if (activity.activityType !== 'REVIEW') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有 REVIEW 类型活动才能发起专家评审');
  }
  if (activity.status === 'CLOSED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '该评审活动已关闭，不能发起新评审');
  }
  if (startImmediately) {
    assertActivityDependencySatisfied(activity, dependencyActivity);
  }

  const inFlight = existingExecutions.find(
    (e) => !e.isRevoked && (e.lifecycleStatus === 'PREPARING' || e.lifecycleStatus === 'SCORING'),
  );
  if (inFlight) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '当前已存在筹备中或打分中的评审执行记录，不能重复发起',
    );
  }

  const currentProjected = projectReviewActivityState(existingExecutions, retryPolicy);
  if (currentProjected.status === 'PASSED') {
    throw new DomainError('RETRY_NOT_ALLOWED', '该评审活动已通过，不能再次发起评审');
  }
  if (currentProjected.status === 'FAILED_FINAL') {
    throw new DomainError(
      'RETRY_NOT_ALLOWED',
      '该评审活动已处于「未通过不可再评」终态，需撤回末端节点后方可重新发起',
    );
  }

  const tail = findActiveMainChainTail(existingExecutions);
  const parentExecutionId = tail?.id ?? null;
  const depth = tail ? tail.depth + 1 : 1;
  const maxSeq = existingExecutions.reduce((acc, cur) => Math.max(acc, cur.sequenceNo), 0);
  const sequenceNo = maxSeq + 1;

  const validatedMaterials = validateMaterialRefs(materialsSnapshot ?? activity.materials);
  // 筹备中的节点允许带着有错误的公式（评审尚未确认），开评时再严格校验。
  const schemaCheck = HybridRubricSchema.safeParse(rubricSnapshot, {
    allowFormulaErrors: !startImmediately,
  });
  if (startImmediately && (!schemaCheck.valid || !schemaCheck.data)) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      `发起评审失败，评分模型未就绪：${schemaCheck.errors.join('；')}`,
      409,
      schemaCheck.errors,
    );
  }

  if (experts.length > 0) {
    const uniqueIds = new Set(experts.map((e) => e.id));
    if (uniqueIds.size !== experts.length) {
      throw new DomainError('VALIDATION_ERROR', '专家名单中存在重复人员');
    }
    assertExpertsSatisfyAvoidance(experts, project, { projectMemberIds });
  } else if (startImmediately) {
    throw new DomainError('EXECUTION_NOT_READY', '直接发起专家评审至少需要分配 1 位合规专家');
  }

  const scoreCap =
    requestedScoreCap !== undefined
      ? requestedScoreCap
      : resolveAttemptScoreCap(retryPolicy, depth);

  return {
    parentExecutionId,
    depth,
    sequenceNo,
    initialLifecycleStatus: startImmediately ? 'SCORING' : 'PREPARING',
    scoreCap,
    validatedMaterials,
    validatedSchema: schemaCheck.data ?? rubricSnapshot,
  };
}
