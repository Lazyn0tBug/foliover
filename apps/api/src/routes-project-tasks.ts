import type { Hono } from 'hono';
import { Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  addTask,
  discardTask,
  listProjectSetTasks,
  updateTask,
} from '../../../packages/application/src/tasks.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/** 项目集的任务树：登录即可读，业务管理员增加、修改与废弃任务。 */
export function registerProjectTaskRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/project-sets/:projectSetId/tasks', requireAuth, async (c) => {
    try {
      const projectSetId = pathId(c, 'projectSetId');
      return sendOk(c, await listProjectSetTasks(useCaseContext(c, repos), { projectSetId }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/project-sets/:projectSetId/tasks',
    requireAuth,
    requireCapability('PROJECT_MANAGE'),
    async (c) => {
      try {
        const projectSetId = pathId(c, 'projectSetId');
        const body = await parseJsonBody(c, Req.addProjectSetTask);
        return sendOk(c, await addTask(useCaseContext(c, repos), { projectSetId, body }));
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.patch(
    '/project-sets/:projectSetId/tasks/:taskId',
    requireAuth,
    requireCapability('PROJECT_MANAGE'),
    async (c) => {
      try {
        const projectSetId = pathId(c, 'projectSetId');
        const taskId = pathId(c, 'taskId');
        const body = await parseJsonBody(c, Req.updateProjectSetTask);
        return sendOk(
          c,
          await updateTask(useCaseContext(c, repos), { projectSetId, taskId, body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/project-sets/:projectSetId/tasks/:taskId/discard',
    requireAuth,
    requireCapability('PROJECT_MANAGE'),
    async (c) => {
      try {
        const projectSetId = pathId(c, 'projectSetId');
        const taskId = pathId(c, 'taskId');
        const body = await parseJsonBody(c, Req.discardProjectSetTask);
        return sendOk(
          c,
          await discardTask(useCaseContext(c, repos), { projectSetId, taskId, body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
