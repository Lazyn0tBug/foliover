import type { Hono } from 'hono';
import { Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  addSessionItems,
  cancelSessionItem,
  createReviewSession,
  updateReviewSession,
  updateSessionItem,
} from '../../../packages/application/src/review-sessions.ts';
import {
  listMySessions,
  listProjectSessions,
  listReviewSessions,
  sendSessionNotice,
} from '../../../packages/application/src/review-sessions-view.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 评审会与日程：业务管理员登记评审会、排日程、取消日程、发通知；
 * 项目人员看本项目的日程，专家看所分项目的日程。
 */
export function registerReviewSessionRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);
  const orchestrate = requireCapability('EXECUTION_ORCHESTRATE');
  const run = (fn: (c: any) => Promise<unknown>) => async (c: any) => {
    try {
      return sendOk(c, await fn(c));
    } catch (err) {
      return sendError(c, err);
    }
  };

  app.get(
    '/reviews/:reviewId/sessions',
    requireAuth,
    orchestrate,
    run((c) => listReviewSessions(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') })),
  );
  app.post(
    '/reviews/:reviewId/sessions',
    requireAuth,
    orchestrate,
    run(async (c) =>
      createReviewSession(useCaseContext(c, repos), {
        reviewId: pathId(c, 'reviewId'),
        body: await parseJsonBody(c, Req.createReviewSession),
      }),
    ),
  );
  app.patch(
    '/review-sessions/:id',
    requireAuth,
    orchestrate,
    run(async (c) =>
      updateReviewSession(useCaseContext(c, repos), {
        sessionId: pathId(c, 'id'),
        body: await parseJsonBody(c, Req.updateReviewSession),
      }),
    ),
  );
  app.post(
    '/review-sessions/:id/items',
    requireAuth,
    orchestrate,
    run(async (c) =>
      addSessionItems(useCaseContext(c, repos), {
        sessionId: pathId(c, 'id'),
        body: await parseJsonBody(c, Req.addSessionItems),
      }),
    ),
  );
  app.post(
    '/review-sessions/:id/notice',
    requireAuth,
    orchestrate,
    run((c) => sendSessionNotice(useCaseContext(c, repos), { sessionId: pathId(c, 'id') })),
  );
  app.patch(
    '/review-session-items/:id',
    requireAuth,
    orchestrate,
    run(async (c) =>
      updateSessionItem(useCaseContext(c, repos), {
        itemId: pathId(c, 'id'),
        body: await parseJsonBody(c, Req.updateSessionItem),
      }),
    ),
  );
  app.post(
    '/review-session-items/:id/cancel',
    requireAuth,
    orchestrate,
    run(async (c) =>
      cancelSessionItem(useCaseContext(c, repos), {
        itemId: pathId(c, 'id'),
        body: await parseJsonBody(c, Req.cancelSessionItem),
      }),
    ),
  );
  app.get(
    '/projects/:projectId/review-sessions',
    requireAuth,
    run((c) =>
      listProjectSessions(useCaseContext(c, repos), { projectId: pathId(c, 'projectId') }),
    ),
  );
  app.get(
    '/me/review-sessions',
    requireAuth,
    run((c) => listMySessions(useCaseContext(c, repos))),
  );
}
