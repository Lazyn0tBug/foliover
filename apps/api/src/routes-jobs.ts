import type { Hono } from 'hono';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { getLongJob } from '../../../packages/application/src/long-jobs.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { pathId } from './http/request.ts';
import { authSessionMiddleware } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 长任务查询：页面发起长任务（评分模型 AI 调整、Excel 导入）后轮询这里取进度与结果。
 * 只有发起人能查到自己的任务；能发起任务的人已经过对应权限检查，所以这里只要求登录。
 */
export function registerJobsRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/jobs/:jobId', requireAuth, async (c) => {
    try {
      const ctx = useCaseContext(c, repos);
      return sendOk(c, await getLongJob(ctx, { jobId: pathId(c, 'jobId') }));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
