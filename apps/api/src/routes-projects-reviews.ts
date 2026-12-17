import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';
import {
  createActivity,
  getActivity,
  updateActivity,
} from '../../../packages/application/src/activities.ts';
import { createExecution } from '../../../packages/application/src/executions/create.ts';
import {
  getExecutionObjective,
  saveExecutionObjective,
} from '../../../packages/application/src/objective.ts';
import {
  completeExecution,
  revokeExecution,
} from '../../../packages/application/src/executions/finish.ts';
import {
  exportExecutionWorkbook,
  getExecution,
  getExecutionProgress,
  getExecutionResult,
} from '../../../packages/application/src/executions/queries.ts';
import {
  getMySubmission,
  submitMySubmission,
} from '../../../packages/application/src/executions/submission.ts';
import { replaceExecutionExpert } from '../../../packages/application/src/executions/replace-expert.ts';
import {
  startExecution,
  updateExecution,
} from '../../../packages/application/src/executions/start.ts';
import {
  getTodoSummary,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../../packages/application/src/inbox.ts';
import {
  createProject,
  getProject,
  listProjects,
  setProjectMembers,
  updateProject,
} from '../../../packages/application/src/projects.ts';

export function registerProjectsAndReviewsRoutes(
  app: Hono<AppEnv>,
  repos: RepositoryContext,
): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.4 Projects ====================
  app.get('/projects', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.listProjects);
      return sendOk(c, await listProjects(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects', requireAuth, requireCapability('PROJECT_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createProject);
      return sendOk(c, await createProject(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProject(useCaseContext(c, repos), { projectId: pathId(c, 'projectId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/projects/:projectId', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateProject);
      return sendOk(
        c,
        await updateProject(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/projects/:projectId/members', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.setProjectMembers);
      return sendOk(
        c,
        await setProjectMembers(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.4 Activities ====================
  app.post(
    '/projects/:projectId/activities',
    requireAuth,
    requireCapability('ACTIVITY_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.createActivity);
        return sendOk(
          c,
          await createActivity(useCaseContext(c, repos), {
            projectId: pathId(c, 'projectId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/activities/:activityId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getActivity(useCaseContext(c, repos), { activityId: pathId(c, 'activityId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch(
    '/activities/:activityId',
    requireAuth,
    requireCapability('ACTIVITY_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateActivity);
        return sendOk(
          c,
          await updateActivity(useCaseContext(c, repos), {
            activityId: pathId(c, 'activityId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // ==================== 3.5 Branching Review Executions（专家来自评审任务） ====================
  app.post(
    '/activities/:activityId/executions',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.createExecution);
        return sendOk(
          c,
          await createExecution(useCaseContext(c, repos), {
            activityId: pathId(c, 'activityId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.patch(
    '/executions/:execId',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateExecution);
        return sendOk(
          c,
          await updateExecution(useCaseContext(c, repos), { execId: pathId(c, 'execId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/start',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await startExecution(useCaseContext(c, repos), { execId: pathId(c, 'execId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getExecution(useCaseContext(c, repos), { execId: pathId(c, 'execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Objective Data ====================
  app.get('/executions/:execId/objective', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getExecutionObjective(useCaseContext(c, repos), { execId: pathId(c, 'execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put(
    '/executions/:execId/objective',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.objectiveValues);
        return sendOk(
          c,
          await saveExecutionObjective(useCaseContext(c, repos), {
            execId: pathId(c, 'execId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  // ==================== 3.5 Expert Scoring Workspace ====================
  app.get('/executions/:execId/submissions/me', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getMySubmission(useCaseContext(c, repos), { execId: pathId(c, 'execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/executions/:execId/submissions/me/submit', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.submission);
      return sendOk(
        c,
        await submitMySubmission(useCaseContext(c, repos), { execId: pathId(c, 'execId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Admin Progress, Replace, Complete, Revoke ====================
  app.get(
    '/executions/:execId/progress',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await getExecutionProgress(useCaseContext(c, repos), { execId: pathId(c, 'execId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/experts/:userId/replace',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.replaceExpert);
        return sendOk(
          c,
          await replaceExecutionExpert(useCaseContext(c, repos), {
            execId: pathId(c, 'execId'),
            userId: pathId(c, 'userId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/complete',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.completeExecution);
        return sendOk(
          c,
          await completeExecution(useCaseContext(c, repos), {
            execId: pathId(c, 'execId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/revoke',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.reason);
        return sendOk(
          c,
          await revokeExecution(useCaseContext(c, repos), { execId: pathId(c, 'execId'), body }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId/result', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getExecutionResult(useCaseContext(c, repos), { execId: pathId(c, 'execId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/executions/:execId/export', requireAuth, async (c) => {
    try {
      const { fileName, workbook } = await exportExecutionWorkbook(useCaseContext(c, repos), {
        execId: pathId(c, 'execId'),
      });
      return new Response(workbook, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Content-Length': String(workbook.length),
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== Notifications & Todos ====================
  app.get('/notifications', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.notifications);
      return sendOk(c, await listNotifications(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/:id/read', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await markNotificationRead(useCaseContext(c, repos), { id: pathId(c, 'id') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/read-all', requireAuth, async (c) => {
    try {
      return sendOk(c, await markAllNotificationsRead(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/todos/summary', requireAuth, async (c) => {
    try {
      return sendOk(c, await getTodoSummary(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });
}
