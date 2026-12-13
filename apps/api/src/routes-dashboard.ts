import type { Hono } from 'hono';
import { Query } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  getDashboardOverview,
  getProjectDashboard,
} from '../../../packages/application/src/dashboard.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  parseQuery,
  requirePlatformRole,
  sendError,
  sendOk,
  useCaseContext,
} from './middleware.ts';

/**
 * v6：结果看板（只读）。整体视图仅业务管理员可看；单项目视图对业务管理员与项目成员开放，
 * 只含已出分结果。看板不提供按专家统计的打分，也没有期限与提醒字段。
 */
export function registerDashboardRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/dashboard/overview', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const query = parseQuery(c, Query.dashboardOverview);
      return sendOk(c, await getDashboardOverview(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/dashboard/projects/:projectId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProjectDashboard(useCaseContext(c, repos), {
          projectId: c.req.param('projectId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });
}
