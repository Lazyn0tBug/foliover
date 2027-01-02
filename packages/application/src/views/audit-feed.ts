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
import { createEntityLoader, loadCursorFeed } from '../data-access/index.ts';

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
 * 业务进展审计语义流（DOC-05 §3.6d、DOC-09 §5.6、DOC-10 §5.5）：
 * 借助 `data-access` 独立组件（`CursorFeedLoader` + `EntityLoader`）：
 * 1. SQL 游标分页跳过无用 COUNT(*)，对项目人员下推本人项目范围；
 * 2. 仅按本批次实际出现的 ID 批量反查名称（无全表拉取）；
 * 3. 仅在 PROJECT_MEMBER / LEADER 视角下批量查一次已确认执行 ID（零 N+1）；
 * 4. 经领域层统一 Filter 管道脱敏与业务人话翻译。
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

  const loader = createEntityLoader(repos);
  let projectId = scope === 'project' ? query.projectId : undefined;
  let projectSetId = scope === 'project_set' ? query.projectSetId : undefined;
  let projectIds: string[] | undefined;

  if (viewerMode === 'PROJECT_MEMBER') {
    const memberIds = await repos.projects.listMemberProjectIds(actor.id);
    const memberProjectIds = new Set<string>(memberIds);
    // 兼顾项目负责人（ownerId）可能未单独写入 member 表的边界
    const memberProjects =
      memberProjectIds.size > 0 ? await loader.loadProjects([...memberProjectIds]) : new Map();
    if (projectId) {
      if (!memberProjectIds.has(projectId)) {
        const targetProj = (await loader.loadProjects([projectId])).get(projectId);
        if (!targetProj || targetProj.ownerId !== actor.id) {
          throw new DomainError('FORBIDDEN_ROLE', '无权查看该项目的进展日志', 403);
        }
      }
    } else if (projectSetId) {
      const inSet: string[] = [];
      for (const [id, proj] of memberProjects) {
        if (proj.projectSetId === projectSetId) inSet.push(id);
      }
      projectIds = inSet;
      projectSetId = undefined;
    } else {
      projectIds = [...memberProjectIds];
    }
  }

  const needsConfirmationCheck = viewerMode === 'PROJECT_MEMBER' || viewerMode === 'LEADER';

  const page = await loadCursorFeed({
    pageSize,
    cursor: query.cursor,
    fetchBatch: async ({ beforeId, batchSize }) => {
      const raw = await repos.audit.listAuditLogs({
        projectSetId,
        projectId,
        projectIds,
        beforeId,
        skipCount: true,
        page: 1,
        pageSize: batchSize,
      });
      return raw.items;
    },
    transform: async (rows) => {
      const neededProjectIds: string[] = [];
      const neededProjectSetIds: string[] = [];
      const neededReviewIds: string[] = [];
      const neededExecIds: string[] = [];

      for (const row of rows) {
        if (row.projectId) neededProjectIds.push(row.projectId);
        if (row.projectSetId) neededProjectSetIds.push(row.projectSetId);
        const pub = row.fact?.public;
        const reviewId =
          row.targetType === 'REVIEW' || row.objectType === 'Review'
            ? row.targetId
            : typeof pub?.reviewId === 'string' && pub.reviewId
              ? pub.reviewId
              : typeof row.diffSnapshot.reviewId === 'string' && row.diffSnapshot.reviewId
                ? row.diffSnapshot.reviewId
                : null;
        if (reviewId) neededReviewIds.push(reviewId);
        if (needsConfirmationCheck) {
          const execId =
            row.objectType === 'ReviewRound' ||
            row.targetType === 'REVIEW_EXECUTION' ||
            row.targetType === 'REVIEW_ROUND'
              ? row.targetId
              : typeof pub?.executionId === 'string' && pub.executionId
                ? pub.executionId
                : typeof row.diffSnapshot.executionId === 'string' && row.diffSnapshot.executionId
                  ? row.diffSnapshot.executionId
                  : null;
          if (execId) neededExecIds.push(execId);
        }
      }

      const [projectsMap, projectSetsMap, reviewsMap, confirmedExecutionIds] = await Promise.all([
        loader.loadProjects(neededProjectIds),
        loader.loadProjectSets(neededProjectSetIds),
        loader.loadReviews(neededReviewIds),
        needsConfirmationCheck
          ? loader.loadConfirmedExecutionIds(neededExecIds)
          : Promise.resolve(new Set<string>()),
      ]);

      const lookup: AuditEntityLookup = {
        projects: new Map(
          [...projectsMap.entries()].map(([id, p]) => [id, { name: p.name, code: p.projectCode }]),
        ),
        projectSets: new Map(
          [...projectSetsMap.entries()].map(([id, ps]) => [id, { name: ps.name }]),
        ),
        reviews: new Map(
          [...reviewsMap.entries()].map(([id, r]) => [
            id,
            { title: r.title, code: r.reviewCode ?? undefined },
          ]),
        ),
        tasks: new Map(),
        confirmedExecutionIds,
      };

      return filterAndTranslateAuditLogs(rows, viewerMode, lookup, {
        tier: query.tier,
        redactScoreDetail: (detail) => maskScoresRecursively(detail) as Record<string, unknown>,
      });
    },
  });

  return {
    scope,
    viewerMode,
    items: page.items,
    nextCursor: page.nextCursor,
  };
}
