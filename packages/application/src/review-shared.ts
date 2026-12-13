import type { ReviewExecution } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { canViewSkeletonProject } from '../../domain/src/skeleton/actions.ts';
import type { SkeletonProject } from '../../domain/src/skeleton/types.ts';
import type { HybridRubricSchemaDTO, RetryPolicyDTO } from '../../rubric-core/src/index.ts';

export function defaultRetryPolicy(): RetryPolicyDTO {
  return {
    allowRetry: true,
    maxAttempts: null,
    attemptScoreCaps: [],
  };
}

export function emptyPreparingSchema(): HybridRubricSchemaDTO {
  return {
    schemaVersion: '2.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      evaluationMode: 'HYBRID',
      requireAllGateItemsPass: true,
      totalTargetScore: 100,
      passScore: 80,
      normalizeToTarget: false,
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

export function sanitizeExecutionForRole(
  exec: ReviewExecution,
  actor: UserRecord,
): ReviewExecution {
  const hideScores =
    actor.platformRole === 'SYS_ADMIN' || (!exec.isRevoked && exec.lifecycleStatus !== 'COMPLETED');
  if (!hideScores) {
    return exec;
  }
  return {
    ...exec,
    avgScore: null,
    finalScore: null,
    isCapped: null,
    resultSummary: null,
    summaryComment: null,
  };
}
