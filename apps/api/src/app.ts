import { Hono } from 'hono';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { type AppEnv, originCsrfGuard, sendError, sendOk, traceMiddleware } from './middleware.ts';
import { registerAuthAndAdminRoutes } from './routes-auth-admin.ts';
import { registerBatchesAndKindsRoutes } from './routes-batches-kinds.ts';
import { registerDashboardRoutes } from './routes-dashboard.ts';
import { registerProjectsAndReviewsRoutes } from './routes-projects-reviews.ts';
import { registerReviewsRoutes } from './routes-reviews.ts';
import { registerStagesAndRubricsRoutes } from './routes-stages-rubrics.ts';
import { registerTasksRoutes } from './routes-tasks.ts';

export function createApiApp(repos: RepositoryContext): Hono<AppEnv> {
  const app = new Hono<AppEnv>().basePath('/api/v1');

  app.use('*', traceMiddleware);
  app.use('*', originCsrfGuard);

  app.onError((err, c) => sendError(c, err));

  app.get('/healthz', (c) => {
    const runtime = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' ? 'bun' : 'node';
    return sendOk(c, { status: 'UP', runtime });
  });

  registerAuthAndAdminRoutes(app, repos);
  registerStagesAndRubricsRoutes(app, repos);
  registerBatchesAndKindsRoutes(app, repos);
  registerProjectsAndReviewsRoutes(app, repos);
  registerReviewsRoutes(app, repos);
  registerTasksRoutes(app, repos);
  registerDashboardRoutes(app, repos);

  return app;
}
