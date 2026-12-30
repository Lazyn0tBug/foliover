import type { Hono } from 'hono';
import { Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  confirmReviewAll,
  confirmReviewRound,
} from '../../../packages/application/src/review-confirmations.ts';
import {
  getProjectInitiation,
  registerInitiationConfirmation,
  returnInitiationProject,
  withdrawInitiationProject,
} from '../../../packages/application/src/initiation.ts';
import {
  listProjectTerminations,
  registerTermination,
  revokeTermination,
} from '../../../packages/application/src/termination.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 确认登记：评审确认（每一次出分后，业务管理员按评审规则的确认依据确认）与研发中止的登记、撤销。
 */
export function registerConfirmationRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);
  const orchestrate = requireCapability('EXECUTION_ORCHESTRATE');
  const manageProject = requireCapability('PROJECT_MANAGE');

  app.post('/executions/:execId/confirmation', requireAuth, orchestrate, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.confirmReviewRound);
      return sendOk(
        c,
        await confirmReviewRound(useCaseContext(c, repos), { execId: pathId(c, 'execId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/reviews/:reviewId/confirmations', requireAuth, orchestrate, async (c) => {
    try {
      return sendOk(
        c,
        await confirmReviewAll(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId/terminations', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await listProjectTerminations(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/termination', requireAuth, manageProject, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.registerTermination);
      return sendOk(
        c,
        await registerTermination(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/termination/revoke', requireAuth, manageProject, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.revokeTermination);
      return sendOk(
        c,
        await revokeTermination(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId/initiation', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProjectInitiation(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/initiation/confirm', requireAuth, manageProject, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.registerInitiationConfirmation);
      return sendOk(
        c,
        await registerInitiationConfirmation(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/initiation/return', requireAuth, manageProject, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.reason);
      return sendOk(
        c,
        await returnInitiationProject(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/initiation/withdraw', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.reason);
      return sendOk(
        c,
        await withdrawInitiationProject(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });
}
