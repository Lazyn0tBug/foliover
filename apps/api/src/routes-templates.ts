import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  createMetaTaskTemplate,
  listCommonFlows,
  listMetaTaskTemplates,
  updateCommonFlow,
  updateMetaTaskTemplate,
} from '../../../packages/application/src/meta-task-templates.ts';
import {
  createTaskTemplate,
  listTaskTemplates,
  updateTaskTemplate,
} from '../../../packages/application/src/task-templates.ts';
import {
  createMaterialKind,
  createMaterialSet,
  listMaterialKinds,
  listMaterialSets,
  updateMaterialKind,
  updateMaterialSet,
} from '../../../packages/application/src/material-catalog.ts';
import {
  createReviewModel,
  listReviewModels,
  updateReviewModel,
} from '../../../packages/application/src/review-models.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId, pathText } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 模板与目录（业务管理员维护，所有登录用户可读）：任务模板、元任务模板、评审模型、
 * 材料名录与材料集。
 */
export function registerTemplatesRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/meta-task-templates', requireAuth, async (c) => {
    try {
      return sendOk(c, await listMetaTaskTemplates(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/meta-task-templates', requireAuth, requireCapability('TEMPLATE_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createMetaTaskTemplate);
      return sendOk(c, await createMetaTaskTemplate(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/meta-task-templates/:metaTaskCode',
    requireAuth,
    requireCapability('TEMPLATE_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateMetaTaskTemplate);
        return sendOk(
          c,
          await updateMetaTaskTemplate(useCaseContext(c, repos), {
            metaTaskCode: pathText(c, 'metaTaskCode'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/common-flows', requireAuth, async (c) => {
    try {
      return sendOk(c, await listCommonFlows(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put(
    '/common-flows/:taskKind',
    requireAuth,
    requireCapability('TEMPLATE_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateCommonFlow);
        return sendOk(
          c,
          await updateCommonFlow(useCaseContext(c, repos), {
            taskKind: pathText(c, 'taskKind'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/task-templates', requireAuth, async (c) => {
    try {
      return sendOk(c, await listTaskTemplates(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/task-templates', requireAuth, requireCapability('TEMPLATE_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createTaskTemplate);
      return sendOk(c, await createTaskTemplate(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/task-templates/:templateCode',
    requireAuth,
    requireCapability('TEMPLATE_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateTaskTemplate);
        return sendOk(
          c,
          await updateTaskTemplate(useCaseContext(c, repos), {
            templateCode: pathText(c, 'templateCode'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/material-kinds', requireAuth, async (c) => {
    try {
      return sendOk(c, await listMaterialKinds(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/material-kinds', requireAuth, requireCapability('TEMPLATE_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createMaterialKind);
      return sendOk(c, await createMaterialKind(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/material-kinds/:materialKindCode',
    requireAuth,
    requireCapability('TEMPLATE_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateMaterialKind);
        return sendOk(
          c,
          await updateMaterialKind(useCaseContext(c, repos), {
            materialKindCode: pathText(c, 'materialKindCode'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/material-sets', requireAuth, async (c) => {
    try {
      return sendOk(c, await listMaterialSets(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/material-sets', requireAuth, requireCapability('TEMPLATE_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createMaterialSet);
      return sendOk(c, await createMaterialSet(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/material-sets/:materialSetCode',
    requireAuth,
    requireCapability('TEMPLATE_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateMaterialSet);
        return sendOk(
          c,
          await updateMaterialSet(useCaseContext(c, repos), {
            materialSetCode: pathText(c, 'materialSetCode'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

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
