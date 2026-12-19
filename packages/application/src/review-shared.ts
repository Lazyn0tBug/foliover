import type { Review, ReviewExecutionSummary } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { canViewSkeletonProject } from '../../domain/src/skeleton/actions.ts';
import type { SkeletonProject } from '../../domain/src/skeleton/types.ts';
import type { HybridRubricSchemaDTO, RetryPolicyDTO } from '../../rubric-core/src/index.ts';
import { isScoreBlind } from '../../domain/src/common/permissions.ts';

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

export function defaultRetryPolicy(): RetryPolicyDTO {
  return {
    allowRetry: true,
    maxAttempts: null,
    attemptScoreCaps: [],
  };
}

export function emptyPreparingSchema(): HybridRubricSchemaDTO {
  return {
    schemaVersion: '3.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      passScore: 80,
    },
    defaultRetryPolicy: defaultRetryPolicy(),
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
    platformRole: actor.platformRole,
    isMember: Boolean(memberRole),
    isAssignedExpert,
  });
  if (!ok) {
    throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  }
  return project;
}

export function sanitizeExecutionForRole<T extends ReviewExecutionSummary>(
  exec: T,
  actor: UserRecord,
): T {
  const hideScores =
    isScoreBlind(actor) || (!exec.isRevoked && exec.lifecycleStatus !== 'COMPLETED');
  if (!hideScores) {
    return exec;
  }
  return {
    ...exec,
    totalScore: null,
    finalScore: null,
    isCapped: null,
    overallScore: null,
    summaryComment: null,
  };
}
