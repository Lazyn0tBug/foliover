import type { Hono } from 'hono';
import { Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  addTask,
  discardTask,
  listProjectSetTasks,
  updateTask,
} from '../../../packages/application/src/tasks.ts';
import {
  addMetaTask,
  completeMetaTask,
  completeTaskItem,
  deleteMetaTask,
  removeProjectFromTask,
  restoreProjectToTask,
  undoMetaTask,
  undoTaskItem,
  updateMetaTask,
} from '../../../packages/application/src/task-progress.ts';
import { listMyTaskTodos } from '../../../packages/application/src/task-todos.ts';
import {
  publishMaterialList,
  updateMaterialList,
} from '../../../packages/application/src/material-lists.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 项目集的任务树与执行：登录即可读；业务管理员增加、修改、废弃任务，调整元任务，移出与放回项目；
 * 能派发任务的人完成与撤回元任务、标记与撤回任务项的完成；项目人员完成本项目的元任务。
 * 业务管理员维护材料清单，能派发任务的人直接发布（没有「发布材料清单」元任务的任务）。
 */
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

  const T = '/project-sets/:projectSetId/tasks/:taskId';
  const M = `${T}/meta-tasks/:metaTaskId`;
  const P = `${T}/projects/:projectId`;
  const ids = (c: Parameters<typeof pathId>[0]) => ({
    projectSetId: pathId(c, 'projectSetId'),
    taskId: pathId(c, 'taskId'),
  });

  app.post(`${T}/meta-tasks`, requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.addMetaTask);
      return sendOk(c, await addMetaTask(useCaseContext(c, repos), { ...ids(c), body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(M, requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateMetaTask);
      const metaTaskId = pathId(c, 'metaTaskId');
      return sendOk(
        c,
        await updateMetaTask(useCaseContext(c, repos), { ...ids(c), metaTaskId, body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.delete(M, requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const metaTaskId = pathId(c, 'metaTaskId');
      return sendOk(c, await deleteMetaTask(useCaseContext(c, repos), { ...ids(c), metaTaskId }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  // 项目人员也能完成本项目的元任务，权限在用例里按元任务的执行人员判断
  app.post(`${M}/complete`, requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.completeMetaTask);
      const metaTaskId = pathId(c, 'metaTaskId');
      return sendOk(
        c,
        await completeMetaTask(useCaseContext(c, repos), { ...ids(c), metaTaskId, body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(`${M}/undo`, requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.undoMetaTask);
      const metaTaskId = pathId(c, 'metaTaskId');
      return sendOk(
        c,
        await undoMetaTask(useCaseContext(c, repos), { ...ids(c), metaTaskId, body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(`${P}/complete`, requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const projectId = pathId(c, 'projectId');
      return sendOk(c, await completeTaskItem(useCaseContext(c, repos), { ...ids(c), projectId }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(`${P}/undo`, requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.undoTaskItem);
      const projectId = pathId(c, 'projectId');
      return sendOk(
        c,
        await undoTaskItem(useCaseContext(c, repos), { ...ids(c), projectId, body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(`${P}/remove`, requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.removeProjectFromTask);
      const projectId = pathId(c, 'projectId');
      return sendOk(
        c,
        await removeProjectFromTask(useCaseContext(c, repos), { ...ids(c), projectId, body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(`${P}/restore`, requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const projectId = pathId(c, 'projectId');
      return sendOk(
        c,
        await restoreProjectToTask(useCaseContext(c, repos), { ...ids(c), projectId }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put(`${T}/material-list`, requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateMaterialList);
      return sendOk(c, await updateMaterialList(useCaseContext(c, repos), { ...ids(c), body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    `${T}/material-list/publish`,
    requireAuth,
    requireCapability('TASK_MANAGE'),
    async (c) => {
      try {
        return sendOk(c, await publishMaterialList(useCaseContext(c, repos), ids(c)));
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/todos/tasks', requireAuth, async (c) => {
    try {
      return sendOk(c, await listMyTaskTodos(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
