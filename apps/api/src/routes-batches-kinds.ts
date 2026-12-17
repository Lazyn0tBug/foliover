import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  createBatch,
  deleteBatch,
  listBatches,
  setProjectsBatch,
  updateBatch,
} from '../../../packages/application/src/batches.ts';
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
 * 项目批次与评审种类（业务管理员维护，所有登录用户可读）。
 * 批次是项目的属性：在项目列表里筛选、批量设置；没有项目的批次可删除。
 */
export function registerBatchesAndKindsRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/batches', requireAuth, async (c) => {
    try {
      return sendOk(c, await listBatches(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/batches', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createBatch);
      return sendOk(c, await createBatch(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/batches/:batchId', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateBatch);
      return sendOk(
        c,
        await updateBatch(useCaseContext(c, repos), { batchId: pathId(c, 'batchId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.delete('/batches/:batchId', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      return sendOk(
        c,
        await deleteBatch(useCaseContext(c, repos), { batchId: pathId(c, 'batchId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/projects/batch', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setProjectsBatch);
      return sendOk(c, await setProjectsBatch(useCaseContext(c, repos), { body }));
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
