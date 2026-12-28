import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  createProjectSet,
  deleteProjectSet,
  listProjectSets,
  setProjectsProjectSet,
  updateProjectSet,
} from '../../../packages/application/src/project-sets.ts';
import {
  listReviewKinds,
  replaceReviewKinds,
} from '../../../packages/application/src/review-kinds.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 项目集与评审种类（业务管理员维护，所有登录用户可读）。
 * 项目集是项目的属性：在项目列表里筛选、批量设置；没有项目的项目集可删除。
 */
export function registerProjectSetsAndKindsRoutes(
  app: Hono<AppEnv>,
  repos: RepositoryContext,
): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/project-sets', requireAuth, async (c) => {
    try {
      return sendOk(c, await listProjectSets(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/project-sets', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createProjectSet);
      return sendOk(c, await createProjectSet(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/project-sets/:projectSetId',
    requireAuth,
    requireCapability('PROJECT_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateProjectSet);
        return sendOk(
          c,
          await updateProjectSet(useCaseContext(c, repos), {
            projectSetId: pathId(c, 'projectSetId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.delete(
    '/project-sets/:projectSetId',
    requireAuth,
    requireCapability('PROJECT_MANAGE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await deleteProjectSet(useCaseContext(c, repos), {
            projectSetId: pathId(c, 'projectSetId'),
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.put('/projects/project-set', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setProjectsProjectSet);
      return sendOk(c, await setProjectsProjectSet(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/review-kinds', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.includeInactive);
      return sendOk(c, await listReviewKinds(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/review-kinds', requireAuth, requireCapability('REVIEW_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.replaceReviewKinds);
      return sendOk(c, await replaceReviewKinds(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
