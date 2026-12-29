import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  createReviewModel,
  listReviewModels,
  updateReviewModel,
} from '../../../packages/application/src/review-models.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/** 模板与目录（业务管理员维护，所有登录用户可读）：评审模型。 */
export function registerTemplatesRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/review-models', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.includeInactive);
      return sendOk(c, await listReviewModels(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/review-models', requireAuth, requireCapability('TEMPLATE_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createReviewModel);
      return sendOk(c, await createReviewModel(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/review-models/:reviewModelId',
    requireAuth,
    requireCapability('TEMPLATE_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateReviewModel);
        return sendOk(
          c,
          await updateReviewModel(useCaseContext(c, repos), {
            reviewModelId: pathId(c, 'reviewModelId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
