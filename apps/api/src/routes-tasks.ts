import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  confirmDispatch,
  listReplacementCandidates,
  previewDispatch,
} from '../../../packages/application/src/assignments/dispatch.ts';
import { selectFormalExperts } from '../../../packages/application/src/assignments/select-experts.ts';
import {
  getTask,
  listTasks,
  setTaskProjects,
  updateTask,
} from '../../../packages/application/src/assignments/tasks.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 任务与分派。
 * 任务 = 分派给一位专家的若干项目（来源目前只有评审）。专家只看自己的任务；
 * 业务管理员看全部、生成分派预案、确认分派、调整未锁定的任务。
 * /tasks/dispatch/* 必须先于 /tasks/:taskId 注册，避免被参数路由吞掉。
 */
export function registerTasksRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.post('/tasks/dispatch/preview', requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.dispatchPreview);
      return sendOk(c, await previewDispatch(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/tasks/dispatch/confirm', requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.dispatchConfirm);
      return sendOk(c, await confirmDispatch(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/reviews/:reviewId/select-experts',
    requireAuth,
    requireCapability('TASK_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.selectExperts);
        return sendOk(
          c,
          await selectFormalExperts(useCaseContext(c, repos), {
            reviewId: pathId(c, 'reviewId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // 执行中更换专家的候选人（回避已过滤，按进行中任务的项目数从少到多）。
  app.get(
    '/activities/:activityId/expert-candidates',
    requireAuth,
    requireCapability('ACTIVITY_MANAGE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await listReplacementCandidates(useCaseContext(c, repos), {
            activityId: pathId(c, 'activityId'),
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/tasks', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.listTasks);
      return sendOk(c, await listTasks(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/tasks/:taskId', requireAuth, async (c) => {
    try {
      return sendOk(c, await getTask(useCaseContext(c, repos), { taskId: pathId(c, 'taskId') }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/tasks/:taskId', requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateTask);
      return sendOk(
        c,
        await updateTask(useCaseContext(c, repos), { taskId: pathId(c, 'taskId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/tasks/:taskId/projects', requireAuth, requireCapability('TASK_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setTaskProjects);
      return sendOk(
        c,
        await setTaskProjects(useCaseContext(c, repos), { taskId: pathId(c, 'taskId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });
}
