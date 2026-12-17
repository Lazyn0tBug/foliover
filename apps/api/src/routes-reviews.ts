import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { closeReview } from '../../../packages/application/src/reviews/lifecycle.ts';
import {
  createReview,
  discardReview,
  setReviewProjects,
  updateReview,
} from '../../../packages/application/src/reviews/manage.ts';
import { getReview, listReviews } from '../../../packages/application/src/reviews/queries.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 跨项目评审（业务管理员维护）。评审项只能经评审创建，
 * 评分模型与再评约定在评审层统一设置。
 */
export function registerReviewsRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);
  const bizAdmin = requireCapability('REVIEW_MANAGE');

  app.get('/reviews', requireAuth, bizAdmin, async (c) => {
    try {
      const query = parseQuery(c, Query.listReviews);
      return sendOk(c, await listReviews(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/reviews', requireAuth, bizAdmin, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createReview);
      return sendOk(c, await createReview(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/reviews/:reviewId', requireAuth, bizAdmin, async (c) => {
    try {
      return sendOk(
        c,
        await getReview(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/reviews/:reviewId', requireAuth, bizAdmin, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateReview);
      return sendOk(
        c,
        await updateReview(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/reviews/:reviewId/projects', requireAuth, bizAdmin, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setReviewProjects);
      return sendOk(
        c,
        await setReviewProjects(useCaseContext(c, repos), {
          reviewId: pathId(c, 'reviewId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/reviews/:reviewId/close', requireAuth, bizAdmin, async (c) => {
    try {
      return sendOk(
        c,
        await closeReview(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  /** 废弃筹备中的评审（删除），响应 204。 */
  app.post('/reviews/:reviewId/discard', requireAuth, bizAdmin, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.discardReview);
      await discardReview(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId'), body });
      return c.body(null, 204);
    } catch (err) {
      return sendError(c, err);
    }
  });
}
