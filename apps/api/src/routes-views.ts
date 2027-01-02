/**
 * 本体语义聚合读模型接口（DOC-10 §6.1）：
 * GET /workspace/summary、/tasks/:taskId/context、/projects/:projectId/overview、/search/quick。
 */
import type { Hono } from 'hono';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { getBusinessAuditFeed } from '../../../packages/application/src/views/audit-feed.ts';
import { getProjectOverview } from '../../../packages/application/src/views/project-overview.ts';
import { quickSearch } from '../../../packages/application/src/views/quick-search.ts';
import { getTaskContext } from '../../../packages/application/src/views/task-context.ts';
import { getWorkspaceSummary } from '../../../packages/application/src/views/workspace-summary.ts';
import { Query } from '../../../packages/contracts/src/requests.ts';
import type { AppEnv } from './http/context.ts';
import { parseQuery, pathId } from './http/request.ts';
import { sendError, sendOk } from './http/responses.ts';
import { authSessionMiddleware } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

export function registerSemanticViewRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/workspace/summary', requireAuth, async (c) => {
    try {
      return sendOk(c, await getWorkspaceSummary(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/tasks/:taskId/context', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getTaskContext(useCaseContext(c, repos), { taskId: pathId(c, 'taskId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId/overview', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProjectOverview(useCaseContext(c, repos), { projectId: pathId(c, 'projectId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/search/quick', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.quickSearch);
      return sendOk(c, await quickSearch(useCaseContext(c, repos), query));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/audit/feed', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.auditFeed);
      return sendOk(c, await getBusinessAuditFeed(useCaseContext(c, repos), query));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
