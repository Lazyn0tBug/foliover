import type { Review, ReviewExecutionSummary } from '../../domain/src/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { canViewSkeletonProject } from '../../domain/src/research/actions.ts';
import type { SkeletonProject } from '../../domain/src/research/types.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import { can, isScoreBlind } from '../../domain/src/common/permissions.ts';

/** 去重、去首尾空白并去掉空值的编号列表（请求里的项目、专家编号等）。 */
export function uniqueIds(ids: ReadonlyArray<string | number> | undefined): string[] {
  return [...new Set((ids ?? []).map((x) => String(x).trim()))].filter(Boolean);
}

/** 按编号取评审，不存在时报 404。 */
export async function loadReview(repos: RepositoryBundle, reviewId: string): Promise<Review> {
  const review = await repos.reviews.findReviewById(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  return review;
}

export function emptyPreparingSchema(): HybridRubricSchemaDTO {
  return {
    schemaVersion: '3.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      passScore: 80,
    },
    dimensions: [],
  };
}

export async function assertCanViewProject(
  repos: RepositoryBundle,
  actor: UserRecord,
  projectId: string,
): Promise<SkeletonProject> {
  const project = await repos.projects.findProjectById(projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  }
  const [memberRole, isAssignedExpert] = await Promise.all([
    repos.projects.getProjectMemberRole(projectId, actor.id),
    repos.projects.isExpertAssignedOnProject(projectId, actor.id),
  ]);
  const ok = canViewSkeletonProject({
    project,
    userId: actor.id,
    userDeptCode: actor.deptCode,
    viewer: actor,
    isMember: Boolean(memberRole),
    isAssignedExpert,
  });
  if (!ok) {
    throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  }
  return project;
}

/**
 * 能看到还没有评审确认的结果：组织评审的业务管理员与看全部项目的人（领导）。
 * 项目人员在评审确认后才看到这一次的结论与意见；打分的专家照常看本人打分的那一次（结果页）。
 */
export function seesUnconfirmedResults(actor: UserRecord): boolean {
  return can(actor, 'EXECUTION_ORCHESTRATE') || can(actor, 'PROJECT_VIEW_ALL');
}

/**
 * 执行节点给这个人看的样子：打分中与筹备中不给分数；已出分但还没有评审确认的，
 * 对看不到未确认结果的人连结果也不给（awaitingConfirmation 为是）。
 */
export function sanitizeExecutionForRole<T extends ReviewExecutionSummary>(
  exec: T,
  actor: UserRecord,
  opts: { confirmed: boolean },
): T & { awaitingConfirmation: boolean } {
  // 已出分还没有确认的（作废了的也一样）：项目人员看不到结论
  const unconfirmed = exec.lifecycleStatus === 'COMPLETED' && !opts.confirmed;
  const awaitingConfirmation = unconfirmed && !exec.isRevoked;
  const hideResult = unconfirmed && !seesUnconfirmedResults(actor);
  const hideScores =
    hideResult || isScoreBlind(actor) || (!exec.isRevoked && exec.lifecycleStatus !== 'COMPLETED');
  if (!hideScores) {
    return { ...exec, awaitingConfirmation };
  }
  return {
    ...exec,
    outcome: hideResult ? null : exec.outcome,
    totalScore: null,
    finalScore: null,
    isCapped: null,
    overallScore: null,
    summaryComment: null,
    awaitingConfirmation,
  };
}

/** 评审项状态给这个人看的样子：最后一次还没有确认时，看不到未确认结果的人看到的是评审中 */
export function itemStatusForRole<S extends string>(
  status: S,
  currentAwaitingConfirmation: boolean,
  actor: UserRecord,
): S | 'IN_PROGRESS' {
  if (!currentAwaitingConfirmation || seesUnconfirmedResults(actor)) return status;
  return status === 'PASSED' || status === 'FAILED_RETRYABLE' || status === 'FAILED_FINAL'
    ? 'IN_PROGRESS'
    : status;
}
