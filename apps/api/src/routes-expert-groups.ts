import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  createExpertGroup,
  listExpertGroups,
  updateExpertGroup,
} from '../../../packages/application/src/expert-groups.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/** 专家组维护（业务管理员）：新建、修改成员、停用与启用。 */
export function registerExpertGroupRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/expert-groups', requireAuth, requireCapability('USER_VIEW'), async (c) => {
    try {
      const query = parseQuery(c, Query.includeInactive);
      return sendOk(c, await listExpertGroups(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/expert-groups', requireAuth, requireCapability('EXPERT_POOL_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createExpertGroup);
      return sendOk(c, await createExpertGroup(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/expert-groups/:groupId',
    requireAuth,
    requireCapability('EXPERT_POOL_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateExpertGroup);
        return sendOk(
          c,
          await updateExpertGroup(useCaseContext(c, repos), {
            groupId: pathId(c, 'groupId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
