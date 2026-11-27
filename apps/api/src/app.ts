import { Hono } from 'hono';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repositories.ts';
import { type AppEnv, originCsrfGuard, sendError, sendOk, traceMiddleware } from './middleware.ts';
import { registerAuthAndAdminRoutes } from './routes-auth-admin.ts';
import { registerProcessAndReviewRoutes } from './routes-process-review.ts';
import { registerSkillsRoutes } from './routes-skills.ts';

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
  registerSkillsRoutes(app, repos);
  registerProcessAndReviewRoutes(app, repos);

  return app;
}
