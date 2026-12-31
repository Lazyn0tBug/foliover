/**
 * 独立的能力与成果库路由（与研发主线解耦，感知来源项目状态）。
 */
import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  addCapabilityRelation,
  createAchievementDirect,
  createCapabilityDirect,
  deleteCapabilityRelation,
  getCapabilityDetail,
  getCapabilitySettings,
  listAchievements,
  listCapabilities,
  updateAchievement,
  updateCapability,
  updateCapabilitySettings,
} from '../../../packages/application/src/capabilities/catalog.ts';
import type { AppEnv } from './http/context.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { sendError, sendOk } from './http/responses.ts';
import { authSessionMiddleware } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

export function registerCapabilityRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/capabilities/settings', requireAuth, async (c) => {
    try {
      return sendOk(c, await getCapabilitySettings(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/capabilities/settings', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateCapabilitySettings);
      return sendOk(c, await updateCapabilitySettings(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/capabilities', requireAuth, async (c) => {
    try {
      const q = parseQuery(c, Query.listCapabilities);
      return sendOk(
        c,
        await listCapabilities(useCaseContext(c, repos), {
          capabilityType: q.capabilityType || undefined,
          projectSetId: q.projectSetId || undefined,
          sourceProjectId: q.sourceProjectId || undefined,
          availability: q.availability || undefined,
          keyword: q.keyword || undefined,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/capabilities', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createCapability);
      return sendOk(c, await createCapabilityDirect(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/capabilities/:capabilityId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getCapabilityDetail(useCaseContext(c, repos), {
          capabilityId: pathId(c, 'capabilityId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/capabilities/:capabilityId', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateCapability);
      return sendOk(
        c,
        await updateCapability(useCaseContext(c, repos), {
          capabilityId: pathId(c, 'capabilityId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/capability-relations', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.addCapabilityRelation);
      return sendOk(c, await addCapabilityRelation(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.delete('/capability-relations/:relationId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await deleteCapabilityRelation(useCaseContext(c, repos), {
          relationId: pathId(c, 'relationId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/achievements', requireAuth, async (c) => {
    try {
      const q = parseQuery(c, Query.listAchievements);
      return sendOk(
        c,
        await listAchievements(useCaseContext(c, repos), {
          achievementType: q.achievementType || undefined,
          status: q.status || undefined,
          projectSetId: q.projectSetId || undefined,
          sourceProjectId: q.sourceProjectId || undefined,
          keyword: q.keyword || undefined,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/achievements', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createAchievement);
      return sendOk(c, await createAchievementDirect(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/achievements/:achievementId', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateAchievement);
      return sendOk(
        c,
        await updateAchievement(useCaseContext(c, repos), {
          achievementId: pathId(c, 'achievementId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });
}
