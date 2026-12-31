/**
 * 交付环节路由：成果归集确认（决定项目已交付）与可选的能力入库清单流转。
 */
import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  confirmOutcomeCollection,
  getProjectCapabilityList,
  listDeliveryProjects,
  registerCapabilities,
  resolveEntry,
  uploadCapabilityList,
} from '../../../packages/application/src/delivery/delivery.ts';
import type { AppEnv } from './http/context.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { sendError, sendOk } from './http/responses.ts';
import { authSessionMiddleware } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

export function registerDeliveryRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/delivery/projects', requireAuth, async (c) => {
    try {
      const q = parseQuery(c, Query.listDelivery);
      return sendOk(
        c,
        await listDeliveryProjects(useCaseContext(c, repos), {
          projectSetId: q.projectSetId || undefined,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/delivery/outcome-collection/confirm', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.confirmOutcomeCollection);
      return sendOk(
        c,
        await confirmOutcomeCollection(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId/capability-list', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProjectCapabilityList(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/projects/:projectId/capability-list', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.uploadCapabilityList);
      return sendOk(
        c,
        await uploadCapabilityList(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/capability-list-entries/:entryId/resolution', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.resolveCapabilityEntry);
      return sendOk(
        c,
        await resolveEntry(useCaseContext(c, repos), {
          entryId: pathId(c, 'entryId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/capability-lists/:listId/register', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.registerCapabilityList);
      return sendOk(
        c,
        await registerCapabilities(useCaseContext(c, repos), {
          listId: pathId(c, 'listId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });
}
