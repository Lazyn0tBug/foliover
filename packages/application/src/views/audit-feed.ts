import {
  filterAndTranslateAuditLogs,
  type AuditEntityLookup,
  type AuditEventTier,
  type AuditViewerMode,
  type BusinessAuditEvent,
} from '../../../domain/src/common/audit-translator.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { can, isScoreBlind } from '../../../domain/src/common/permissions.ts';
import { maskScoresRecursively } from '../admin-shared.ts';
import type { UseCaseContext } from '../context.ts';

export type AuditFeedScope = 'global' | 'project_set' | 'project';

export interface AuditFeedQuery {
  scope?: AuditFeedScope;
  projectSetId?: string;
  projectId?: string;
  tier?: AuditEventTier;
  cursor?: number;
  pageSize?: number;
}

export interface AuditFeedResponse {
  scope: AuditFeedScope;
  viewerMode: AuditViewerMode;
  items: BusinessAuditEvent[];
  nextCursor: number | null;
}

function viewerModeOf(ctx: UseCaseContext): AuditViewerMode {
  if (isScoreBlind(ctx.actor)) return 'SYS_ADMIN';
  if (can(ctx.actor, 'PROJECT_MANAGE')) return 'BIZ_ADMIN';
  if (can(ctx.actor, 'DASHBOARD_VIEW')) return 'LEADER';
  return 'PROJECT_MEMBER';
}

/**
 * 业务进展审计语义流（DOC-05 §3.6d、DOC-09 §5.6）：
 * 1. 按角色与粒度在 SQL 层粗筛归属范围（防项目人员分页空洞）；
 * 2. 批量查出关联实体名称与已确认评审轮次（零 N+1）；
 * 3. 经领域层统一 Filter 管道脱敏、过滤未确认评审、匿名化专家并翻译为业务人话。
 */
export async function getBusinessAuditFeed(
  ctx: UseCaseContext,
  query: AuditFeedQuery,
): Promise<AuditFeedResponse> {
  const { repos, actor } = ctx;
  const viewerMode = viewerModeOf(ctx);
  const pageSize = Math.min(Math.max(query.pageSize ?? 30, 1), 100);
  const scope: AuditFeedScope =
    query.scope ?? (query.projectId ? 'project' : query.projectSetId ? 'project_set' : 'global');

  if (scope === 'project' && !query.projectId) {
    throw new DomainError('VALIDATION_ERROR', '按单项目查看进展日志时必须指定 projectId');
  }
  if (scope === 'project_set' && !query.projectSetId) {
    throw new DomainError('VALIDATION_ERROR', '按项目集查看进展日志时必须指定 projectSetId');
  }

  let projectId = scope === 'project' ? query.projectId : undefined;
  let projectSetId = scope === 'project_set' ? query.projectSetId : undefined;
  let projectIds: string[] | undefined;

  // 预先拉取所有项目与项目集用于权限判定与批量名称映射
  const [allProjects, allProjectSets, allReviews] = await Promise.all([
    repos.projects.listProjects({}),
    repos.projectSets.listProjectSets(),
    repos.reviews.listReviews({}),
  ]);

  if (viewerMode === 'PROJECT_MEMBER') {
    const memberIds = await repos.projects.listMemberProjectIds(actor.id);
    const memberProjectIds = new Set<string>(memberIds);
    for (const item of allProjects) {
      if (item.project.ownerId === actor.id) memberProjectIds.add(item.project.id);
    }
    if (projectId) {
      if (!memberProjectIds.has(projectId)) {
        throw new DomainError('FORBIDDEN_ROLE', '无权查看该项目的进展日志', 403);
      }
    } else if (projectSetId) {
      const inSet = allProjects
        .filter(
          (item) =>
            item.project.projectSetId === projectSetId && memberProjectIds.has(item.project.id),
        )
        .map((item) => item.project.id);
      projectIds = inSet;
      projectSetId = undefined;
    } else {
      projectIds = [...memberProjectIds];
    }
  }

  // 多取一倍缓冲行以抵消 tier / visibility 精筛，避免频繁翻空页
  const batchSize = Math.min(pageSize * 3, 150);
  const raw = await repos.audit.listAuditLogs({
    projectSetId,
    projectId,
    projectIds,
    beforeId: query.cursor,
    page: 1,
    pageSize: batchSize,
  });

  // 批量检查涉及的评审执行轮次是否已确认（供 AFTER_CONFIRMATION 策略使用）
  const execIds = new Set<string>();
  for (const row of raw.items) {
    if (row.targetType === 'REVIEW_EXECUTION' || row.targetType === 'REVIEW_ROUND') {
      execIds.add(row.targetId);
    } else if (typeof row.diffSnapshot.executionId === 'string' && row.diffSnapshot.executionId) {
      execIds.add(row.diffSnapshot.executionId);
    }
  }
  const confirmedExecutionIds = new Set<string>();
  if (execIds.size > 0) {
    const execs = await Promise.all(
      [...execIds].map((id) => repos.executions.findExecutionById(id)),
    );
    for (const ex of execs) {
      if (ex?.confirmedAt) confirmedExecutionIds.add(ex.id);
    }
  }

  const lookup: AuditEntityLookup = {
    projects: new Map(
      allProjects.map((p) => [p.project.id, { name: p.project.name, code: p.project.projectCode }]),
    ),
    projectSets: new Map(allProjectSets.map((ps) => [ps.id, { name: ps.name }])),
    reviews: new Map(
      allReviews.map((r) => [r.id, { title: r.title, code: r.reviewCode ?? undefined }]),
    ),
    tasks: new Map(),
    confirmedExecutionIds,
  };

  const translated = filterAndTranslateAuditLogs(raw.items, viewerMode, lookup, {
    tier: query.tier,
    redactScoreDetail: (detail) => maskScoresRecursively(detail) as Record<string, unknown>,
  });

  const sliced = translated.slice(0, pageSize);
  const nextCursor =
    translated.length > pageSize
      ? sliced[sliced.length - 1]!.id
      : raw.items.length === batchSize && raw.items.length > 0
        ? raw.items[raw.items.length - 1]!.id
        : null;

  return {
    scope,
    viewerMode,
    items: sliced,
    nextCursor,
  };
}
