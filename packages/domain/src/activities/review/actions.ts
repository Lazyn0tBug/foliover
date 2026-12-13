import {
  HybridRubricSchema,
  buildHybridSubmissionValidator,
  calculateHybridSubmissionTotal,
  evaluateExecutionVerdict,
  resolveAttemptScoreCap,
  type ExecutionOutcome,
  type HybridRubricSchemaDTO,
  type HybridVerdictResultDTO,
  type RetryPolicyDTO,
  type SubmissionResponsesDTO,
} from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type { PlatformRole, UserRecord } from '../../common/types.ts';
import type { AvoidanceProject } from '../../tasks/avoidance.ts';
import { assertExpertsSatisfyAvoidance } from './experts.ts';
import { assertActivityDependencySatisfied, validateMaterialRefs } from '../../skeleton/actions.ts';
import type {
  Activity,
  ActivityProjectionResult,
  MaterialRef,
  SkeletonProject,
} from '../../skeleton/types.ts';
import type {
  AbortedExecutionSummary,
  ExecutionExpertAssignment,
  ExecutionSubmission,
  ReviewExecution,
  RubricRecord,
} from './types.ts';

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

export function assertCanPublishHybridRubric(rubric: RubricRecord): HybridRubricSchemaDTO {
  if (rubric.status !== 'DRAFT') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有草稿状态的评分体系才能发布');
  }
  const check = HybridRubricSchema.safeParse(rubric.schemaJson);
  if (!check.valid || !check.data) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `评分体系校验未通过：${check.errors.join('；')}`,
      400,
      check.errors,
    );
  }
  return check.data;
}

export function findActiveMainChainTail(executions: ReviewExecution[]): ReviewExecution | null {
  const activeCompleted = executions
    .filter((e) => e.lifecycleStatus === 'COMPLETED' && !e.isRevoked)
    .sort((a, b) => b.depth - a.depth);
  return activeCompleted[0] ?? null;
}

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
  if (project.status === 'ARCHIVED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '已归档项目不能发起新评审');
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
  const schemaCheck = HybridRubricSchema.safeParse(rubricSnapshot);
  if (startImmediately && (!schemaCheck.valid || !schemaCheck.data)) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      `发起评审失败，评分体系未就绪：${schemaCheck.errors.join('；')}`,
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

export function assertCanStartExecution(params: {
  project: SkeletonProject;
  activity: Activity;
  dependencyActivity?: Activity;
  execution: ReviewExecution;
  experts: UserRecord[];
  projectMemberIds: ReadonlySet<string>;
}): HybridRubricSchemaDTO {
  const { project, activity, dependencyActivity, execution, experts, projectMemberIds } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'PREPARING') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '只有处于「筹备中」且未撤回的评审执行记录才能发起专家打分',
    );
  }
  assertActivityDependencySatisfied(activity, dependencyActivity);

  const schemaCheck = HybridRubricSchema.safeParse(execution.rubricSnapshot);
  if (!schemaCheck.valid || !schemaCheck.data) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      `评分体系未就绪或校验未通过：${schemaCheck.errors.join('；')}`,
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
  assertExpertsSatisfyAvoidance(experts, project, { projectMemberIds });

  return schemaCheck.data;
}

export function validateHybridDraftSubmission(params: {
  execution: ReviewExecution;
  assignment: ExecutionExpertAssignment | undefined;
  submission: ExecutionSubmission | undefined;
  responses: SubmissionResponsesDTO;
}): { rawScoreSum: number | null; normalizedScore: number | null } {
  const { execution, assignment, submission, responses } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '当前评审不在打分中，不能保存草稿');
  }
  if (!assignment || assignment.status !== 'ASSIGNED') {
    throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
  }
  if (submission && submission.status !== 'DRAFT') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '您的评审已提交，如需修改请联系评审组织者退回',
    );
  }

  const validator = buildHybridSubmissionValidator(execution.rubricSnapshot);
  const draftCheck = validator.validateDraft(responses);
  if (!draftCheck.valid) {
    throw new DomainError(
      'VALIDATION_ERROR',
      draftCheck.issues[0]?.message ?? '草稿数据格式不合法',
      400,
      draftCheck.issues,
    );
  }

  return calculateHybridSubmissionTotal(execution.rubricSnapshot, responses);
}

export function validateAndScoreHybridSubmission(params: {
  execution: ReviewExecution;
  assignment: ExecutionExpertAssignment | undefined;
  submission: ExecutionSubmission | undefined;
  responses: SubmissionResponsesDTO;
  overallComment: string;
}): { rawScoreSum: number | null; normalizedScore: number | null } {
  const { execution, assignment, submission, responses, overallComment } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '本次评审已出分或已撤回，不能再提交评分');
  }
  if (!assignment || assignment.status !== 'ASSIGNED') {
    throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
  }
  if (submission && submission.status !== 'DRAFT') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '您的评分已提交，如需修改请联系评审组织者退回',
    );
  }

  const validator = buildHybridSubmissionValidator(execution.rubricSnapshot);
  const res = validator.validateSubmit(responses, overallComment);
  if (!res.valid) {
    throw new DomainError(
      'VALIDATION_ERROR',
      res.issues[0]?.message ?? '评分填报校验未通过',
      400,
      res.issues,
    );
  }

  return calculateHybridSubmissionTotal(execution.rubricSnapshot, responses);
}

export function assertCanReturnExecutionSubmission(
  execution: ReviewExecution,
  submission: ExecutionSubmission | undefined,
  reason: string,
): void {
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能退回专家填报');
  }
  if (!submission || submission.status !== 'SUBMITTED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只能退回处于「已提交」状态的专家填报');
  }
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '退回专家修改必须填写原因');
  }
}

export function assertCanReplaceExecutionExpert(params: {
  execution: ReviewExecution;
  oldAssignment: ExecutionExpertAssignment | undefined;
  oldSubmission: ExecutionSubmission | undefined;
  newExpert: UserRecord | undefined;
  project: AvoidanceProject;
  projectMemberIds: ReadonlySet<string>;
  activeExpertIds: Set<string>;
  reason: string;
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
  } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能更换专家');
  }
  if (!oldAssignment || oldAssignment.status !== 'ASSIGNED') {
    throw new DomainError('NOT_FOUND', '未找到待更换的有效专家分配记录');
  }
  if (oldSubmission && oldSubmission.status === 'SUBMITTED') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '该专家已提交评审，如需调整请先「退回修改」，不能直接更换',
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
  assertExpertsSatisfyAvoidance([newExpert], project, { projectMemberIds });
}

export function completeReviewExecution(params: {
  execution: ReviewExecution;
  allExecutions: ReviewExecution[];
  retryPolicy: RetryPolicyDTO;
  assignments: ExecutionExpertAssignment[];
  submissions: ExecutionSubmission[];
}): {
  verdict: HybridVerdictResultDTO;
  submittedExpertCount: number;
  outcome: ExecutionOutcome;
  projectedActivityState: ActivityProjectionResult;
} {
  const { execution, allExecutions, retryPolicy, assignments, submissions } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中且未撤回的评审才能执行汇总出分');
  }

  const activeExperts = assignments.filter((a) => a.status === 'ASSIGNED');
  if (activeExperts.length === 0) {
    throw new DomainError('EXECUTION_NOT_READY', '本次评审没有有效分配专家');
  }

  const subMap = new Map<string, ExecutionSubmission>();
  for (const sub of submissions) {
    if (sub.status !== 'DISCARDED') {
      subMap.set(sub.expertId, sub);
    }
  }

  const submittedInputs = activeExperts.map((exp) => {
    const sub = subMap.get(exp.userId);
    if (!sub || sub.status !== 'SUBMITTED') {
      throw new DomainError(
        'NOT_ALL_SUBMITTED',
        '仍有分配的专家尚未提交填报，全部提交后才能汇总出分',
      );
    }
    return {
      expertId: exp.userId,
      responses: sub.responses,
      overallComment: sub.overallComment,
    };
  });

  const verdict = evaluateExecutionVerdict({
    schema: execution.rubricSnapshot,
    retryPolicy,
    depth: execution.depth,
    activeAttemptCap: execution.scoreCap,
    submissions: submittedInputs,
  });

  const updatedExecutions = allExecutions.map((e) =>
    e.id === execution.id
      ? { ...e, lifecycleStatus: 'COMPLETED' as const, outcome: verdict.outcome, isRevoked: false }
      : e,
  );
  const projectedActivityState = projectReviewActivityState(updatedExecutions, retryPolicy);

  return {
    verdict,
    submittedExpertCount: submittedInputs.length,
    outcome: verdict.outcome,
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
      resultSummary: AbortedExecutionSummary;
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
  retryPolicy: RetryPolicyDTO;
  reason: string;
}): RevokePlan {
  const { target, allExecutions, retryPolicy, reason } = params;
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
      projectedActivityState: projectReviewActivityState(updatedExecutions, retryPolicy),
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
    resultSummary: { abortedBeforeCompletion: true, items: [] },
    projectedActivityState: projectReviewActivityState(updatedExecutions, retryPolicy),
  };
}

export function assertCanViewExecutionScores(
  platformRole: PlatformRole,
  execution: ReviewExecution,
): void {
  if (platformRole === 'SYS_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看任何评审分值与专家意见明细');
  }
  if (!execution.isRevoked && execution.lifecycleStatus === 'SCORING') {
    throw new DomainError(
      'SCORING_IN_PROGRESS',
      '专家正在评审打分中，出分前禁止查看汇总结果或导出',
    );
  }
  if (!execution.isRevoked && execution.lifecycleStatus === 'PREPARING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '评审尚未发起，暂无评审结果');
  }
}
