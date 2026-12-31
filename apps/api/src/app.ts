import { Hono } from 'hono';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { traceMiddleware } from './http/trace.ts';
import { originCsrfGuard, securityHeaders } from './http/security.ts';
import { createBodyLimit } from './body-limits.ts';
import { registerAuthAndAdminRoutes } from './routes-auth-admin.ts';
import { registerExpertGroupRoutes } from './routes-expert-groups.ts';
import { registerProjectSetsAndKindsRoutes } from './routes-project-sets-kinds.ts';
import { registerClientErrorRoutes } from './routes-client-errors.ts';
import { registerConfirmationRoutes } from './routes-confirmations.ts';
import { registerCheckRoutes } from './routes-checks.ts';
import { registerDeliveryRoutes } from './routes-delivery.ts';
import { registerCapabilityRoutes } from './routes-capabilities.ts';
import { registerReviewSessionRoutes } from './routes-review-sessions.ts';
import { registerScoreSheetRoutes } from './routes-score-sheets.ts';
import { registerDashboardRoutes } from './routes-dashboard.ts';
import { registerJobsRoutes } from './routes-jobs.ts';
import { registerMaterialRoutes } from './routes-materials.ts';
import { registerProjectsAndReviewsRoutes } from './routes-projects-reviews.ts';
import { registerReviewsRoutes } from './routes-reviews.ts';
import { registerStagesAndRubricsRoutes } from './routes-stages-rubrics.ts';
import { registerTasksRoutes } from './routes-tasks.ts';
import { registerTemplatesRoutes } from './routes-templates.ts';
import { registerProjectTaskRoutes } from './routes-project-tasks.ts';
import { registerSemanticViewRoutes } from './routes-views.ts';

export function createApiApp(repos: RepositoryContext): Hono<AppEnv> {
  const app = new Hono<AppEnv>().basePath('/api/v1');

  app.use('*', securityHeaders);
  app.use('*', traceMiddleware);
  app.use('*', originCsrfGuard);
  app.use('*', createBodyLimit());

  app.onError((err, c) => sendError(c, err));
  app.notFound((c) => sendError(c, new DomainError('NOT_FOUND', '接口不存在', 404)));

  app.get('/healthz', (c) => {
    const runtime = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' ? 'bun' : 'node';
    return sendOk(c, { status: 'UP', runtime });
  });

  registerAuthAndAdminRoutes(app, repos);
  registerExpertGroupRoutes(app, repos);
  registerStagesAndRubricsRoutes(app, repos);
  registerProjectSetsAndKindsRoutes(app, repos);
  registerTemplatesRoutes(app, repos);
  registerProjectTaskRoutes(app, repos);
  registerProjectsAndReviewsRoutes(app, repos);
  registerMaterialRoutes(app, repos);
  registerReviewsRoutes(app, repos);
  registerConfirmationRoutes(app, repos);
  registerCheckRoutes(app, repos);
  registerDeliveryRoutes(app, repos);
  registerCapabilityRoutes(app, repos);
  registerReviewSessionRoutes(app, repos);
  registerScoreSheetRoutes(app, repos);
  registerTasksRoutes(app, repos);
  registerDashboardRoutes(app, repos);
  registerJobsRoutes(app, repos);
  registerSemanticViewRoutes(app, repos);
  registerClientErrorRoutes(app, repos);

  return app;
}
